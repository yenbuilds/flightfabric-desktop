/**
 * X-Plane airport geometry provider (apt.dat)
 *
 * Reads runway geometry from the scenery installed for X-Plane 12.
 *
 * Source precedence follows X-Plane: `Custom Scenery/scenery_packs.ini` is read
 * top to bottom, the first scenery pack whose apt.dat contains an airport wins,
 * `*GLOBAL_AIRPORTS*` stands for the bundled Global Airports package, and
 * disabled packs are skipped. The Global Airports file is several hundred
 * megabytes, so the parsed index is cached as JSON keyed by the source files'
 * sizes and modification times.
 *
 * Specification: APT.DAT 1200 (X-Plane 12), row codes 1/16/17 (airport header),
 * 100 (land runway), 1302 (metadata) and 99 (end of file).
 */

'use strict';

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { deriveTrueBearingFromCoordinates, finiteNumberOrNull, headingDifferenceDegrees, meanLongitudeDegrees, normalizeLongitudeDelta } from '../utils/aviation-frames';
import { M_TO_FT } from '../utils/units';
const { safeReplaceTextFileSync } = require('../utils/safe-fs') as {
  safeReplaceTextFileSync: (options: {
    rootDir: string;
    targetPath: string;
    operation: string;
    data: Iterable<string>;
    encoding?: BufferEncoding;
    allowedExtensions?: string[];
    allowedBasenames?: string[];
  }) => string;
};

type Coordinate = { lat: number; lon: number };

type Logger = {
  log?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
};

type AptRunwayEnd = {
  designator: string;
  lat: number;
  lon: number;
  displacedM: number;
  blastpadM: number;
};

type AptRunway = {
  widthM: number;
  surfaceCode: number;
  ends: [AptRunwayEnd, AptRunwayEnd];
};

type AptAirport = {
  ident: string;
  icao: string;
  aliases: Set<string>;
  name: string;
  elevationFt: number | null;
  datum: Coordinate | null;
  runways: AptRunway[];
};

// One spelling per field: the index is cached on disk and held in the timeline
// worker, so cloneRunway adds the snake_case aliases consumers read on lookup.
type IndexedRunway = {
  icao: string;
  runway: string;
  airportName: string;
  source: 'xplane-airports';
  threshold: Coordinate;
  physicalThreshold: Coordinate;
  headingTrueDeg: number;
  lengthFt: number;
  physicalLengthFt: number;
  widthFt: number;
  displacedThresholdFt: number;
  blastpadFt: number;
  elevation_ft: number | null;
  elevationReference: 'airport';
  surface: string;
  surfaceCode: number;
  oppositeRunway: string;
};

type IndexedAirport = {
  icao: string;
  ident: string;
  aliases?: string[];
  name: string;
  elevation_ft: number | null;
  lat: number;
  lon: number;
  pack: string;
  runways: Record<string, IndexedRunway>;
};

type RunwayGeometry = IndexedRunway & {
  heading_true_deg: number;
  heading: number;
  length_ft: number;
  physical_length_ft: number;
  width_ft: number;
  displaced_threshold_ft: number;
};

type AirportGeometry = Omit<IndexedAirport, 'ident' | 'runways'> & {
  source: 'xplane-airports';
  runways: Record<string, RunwayGeometry>;
};

type RunwayMatch = RunwayGeometry & {
  distanceFromThreshold: number;
  alongTrackFt?: number;
  crossTrackFt?: number;
};

type NearbyAirport = Pick<IndexedAirport, 'icao' | 'name' | 'elevation_ft'> & {
  source: 'xplane-airports';
  distanceNm: number;
};

type AptDatSource = {
  path: string;
  pack: string;
  sizeBytes: number;
  mtimeMs: number;
};

type IndexFile = {
  version: number;
  signature: string;
  generatedAt: string;
  airports: IndexedAirport[];
};

type ProviderOptions = {
  root?: string | null;
  installListPath?: string | null;
  cacheDir?: string | null;
  logger?: Logger | null;
  maxIndexBytes?: number;
};

type ProviderState = 'idle' | 'loading' | 'ready' | 'error';
type IndexStatus = {
  state: ProviderState;
  loadedFrom: 'cache' | 'parse' | null;
  loadError: string | null;
  parseMs: number | null;
  generatedAt: string | null;
  statusMessage: string | null;
  airportCount: number;
  runwayCount: number;
  sourceFileCount: number;
};

// Bump when the indexed record shape changes so stale caches are rebuilt.
const INDEX_VERSION = 7;
const INDEX_FILE_NAME = 'xplane-airports-index.json';
const GLOBAL_AIRPORTS_TOKEN = '*GLOBAL_AIRPORTS*';
const GLOBAL_AIRPORTS_RELATIVE = path.join('Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
const DEFAULT_APT_DAT_RELATIVE = path.join('Resources', 'default scenery', 'default apt dat', 'Earth nav data', 'apt.dat');
const CUSTOM_SCENERY_DIR = 'Custom Scenery';
const SCENERY_PACKS_INI = 'scenery_packs.ini';
const EARTH_NAV_DATA = 'Earth nav data';

const FT_PER_NM = 6076.12;
const EARTH_RADIUS_M = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const HEADING_TOLERANCE_DEG = 45;
const FT_PER_DEG_LAT = 364567;
// A failed load is retried once the apt.dat sources change or this much time passed.
const ERROR_RETRY_MS = 60_000;
const INSTALL_NOT_FOUND_MESSAGE = 'X-Plane installation not found. Set XPLANE_ROOT to the simulator’s scenery installation.';
const MULTIPLE_INSTALLS_MESSAGE = 'Multiple X-Plane installations found. Set XPLANE_ROOT to the one used for this flight.';
const MAX_SCENERY_LIST_BYTES = 4 * 1024 * 1024;
const MAX_CACHE_BYTES = 128 * 1024 * 1024;
const MAX_APT_LINE_BYTES = 128 * 1024;
const MAX_INDEX_BYTES = 128 * 1024 * 1024;
const MAX_AIRPORT_BYTES = 1024 * 1024;
const INDEX_LIMIT_MESSAGE = 'X-Plane airport scenery exceeds the indexing limit.';

// -----------------------------------------------------------------------------
// Install discovery
// -----------------------------------------------------------------------------

function statIfPresent(candidate: string): fs.Stats | null {
  try {
    return fs.statSync(candidate);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

// Bound the small installer and scenery pack lists before allocating.
function readText(filePath: string, limit: number): string {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid X-Plane scenery file size');
    const bytes = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error('X-Plane scenery file changed during read');
      offset += count;
    }
    return bytes.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function stripTrailingSeparators(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '');
  const root = path.parse(value).root;
  return trimmed.length < root.length ? root : trimmed;
}

/**
 * Resolve the X-Plane installation directory. An explicit root wins; otherwise
 * the installer's `x-plane_install_12.txt` (one install path per line) is used.
 */
function resolveXplaneRoot(options: { root?: string | null; installListPath?: string | null } = {}): string | null {
  const explicitRoot = typeof options.root === 'string' ? stripTrailingSeparators(options.root.trim()) : '';
  if (explicitRoot) {
    return statIfPresent(explicitRoot)?.isDirectory() ? explicitRoot : null;
  }
  const installListPath = typeof options.installListPath === 'string' ? options.installListPath.trim() : '';
  if (!installListPath || !statIfPresent(installListPath)?.isFile()) return null;
  const text = readText(installListPath, MAX_SCENERY_LIST_BYTES);
  let selected: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripTrailingSeparators(rawLine.trim());
    if (!line || !statIfPresent(line)?.isDirectory()) continue;
    const candidate = path.resolve(line);
    if (selected && path.relative(selected, candidate) !== '') throw new Error(MULTIPLE_INSTALLS_MESSAGE);
    selected = candidate;
  }
  return selected;
}

/**
 * List apt.dat files in X-Plane load priority (highest first), mirroring the
 * simulator's own scenery_packs.ini handling.
 */
function listAptDatSources(root: string): AptDatSource[] {
  const sources: AptDatSource[] = [];
  const seen = new Set<string>();
  let pathBytes = 0;
  const push = (filePath: string, pack: string): void => {
    const normalized = path.normalize(filePath);
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    const stat = statIfPresent(normalized);
    if (!stat?.isFile()) return;
    pathBytes += 128 + 2 * (normalized.length + key.length + pack.length);
    if (pathBytes > MAX_SCENERY_LIST_BYTES) throw new Error(INDEX_LIMIT_MESSAGE);
    seen.add(key);
    sources.push({ path: normalized, pack, sizeBytes: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
  };

  const globalAirportsPath = path.join(root, GLOBAL_AIRPORTS_RELATIVE);
  const iniPath = path.join(root, CUSTOM_SCENERY_DIR, SCENERY_PACKS_INI);
  let globalListed = false;

  if (statIfPresent(iniPath)?.isFile()) {
    const iniText = readText(iniPath, MAX_SCENERY_LIST_BYTES);
    for (const rawLine of iniText.split(/\r?\n/)) {
      const line = rawLine.trim();
      const match = /^(SCENERY_PACK|SCENERY_PACK_DISABLED)\s+(.+)$/.exec(line);
      if (!match) continue;
      const [, directive, value] = match;
      if (value === GLOBAL_AIRPORTS_TOKEN) {
        globalListed = true;
        if (directive === 'SCENERY_PACK') push(globalAirportsPath, 'Global Airports');
      } else if (directive === 'SCENERY_PACK') {
        const packDir = path.isAbsolute(value) ? value : path.join(root, value);
        push(path.join(packDir, EARTH_NAV_DATA, 'apt.dat'), path.basename(stripTrailingSeparators(value)));
      }
    }
  } else {
    const customDir = path.join(root, CUSTOM_SCENERY_DIR);
    if (statIfPresent(customDir)?.isDirectory()) {
      const dir = fs.opendirSync(customDir);
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          push(path.join(customDir, entry.name, EARTH_NAV_DATA, 'apt.dat'), entry.name);
        }
      } finally {
        dir.closeSync();
      }
      sources.sort((left, right) => left.pack.localeCompare(right.pack));
    }
  }

  if (!globalListed) push(globalAirportsPath, 'Global Airports');
  push(path.join(root, DEFAULT_APT_DAT_RELATIVE), 'Default apt dat');
  return sources;
}

// -----------------------------------------------------------------------------
// apt.dat parsing
// -----------------------------------------------------------------------------

type ParseState = {
  current: AptAirport | null;
  currentBytes: number;
  currentIcaoBytes: number;
  airportLimit: number;
  claimIdent: (ident: string, headerBytes: number) => boolean;
  onAirport: (airport: AptAirport, workingBytes: number) => void;
};

function flushAirport(state: ParseState): void {
  const airport = state.current;
  state.current = null;
  if (airport) state.onAirport(airport, state.currentBytes);
  state.currentBytes = 0;
  state.currentIcaoBytes = 0;
}

function retainAirportRow(state: ParseState, bytes: number): void {
  if (state.currentBytes + bytes > state.airportLimit) throw new Error(INDEX_LIMIT_MESSAGE);
  state.currentBytes += bytes;
}

function parseRunwayRow(tokens: string[]): AptRunway | null {
  // 100 width surface shoulder smoothness centerline edge signs + 2 × (designator lat lon displaced blastpad markings approach tdz reil)
  if (tokens.length < 26) return null;
  const widthM = finiteNumberOrNull(tokens[1]);
  const surfaceCode = finiteNumberOrNull(tokens[2]);
  if (widthM == null || widthM <= 0 || surfaceCode == null) return null;
  const ends: AptRunwayEnd[] = [];
  for (const offset of [8, 17]) {
    const designator = String(tokens[offset] || '').trim().toUpperCase();
    const lat = finiteNumberOrNull(tokens[offset + 1]);
    const lon = finiteNumberOrNull(tokens[offset + 2]);
    const displacedM = finiteNumberOrNull(tokens[offset + 3]);
    const blastpadM = finiteNumberOrNull(tokens[offset + 4]);
    if (!designator || lat == null || lon == null || displacedM == null || blastpadM == null) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    ends.push({ designator, lat, lon, displacedM: Math.max(0, displacedM), blastpadM: Math.max(0, blastpadM) });
  }
  return { widthM, surfaceCode: Math.round(surfaceCode), ends: [ends[0], ends[1]] };
}

function consumeAptDatLine(rawLine: string, state: ParseState): void {
  const line = rawLine.trim();
  // Most of Global Airports describes taxiways and scenery objects.
  if (!/^(?:1|16|17|99|100|1302)(?:\s|$)/.test(line)) return;
  const tokens = line.split(/\s+/);
  const code = tokens[0];
  switch (code) {
    case '1':
    case '16':
    case '17': {
      flushAirport(state);
      const elevationFt = finiteNumberOrNull(tokens[1]);
      const ident = String(tokens[4] || '').trim().toUpperCase();
      // A higher-priority airport also replaces a lower one when it has no land runways.
      if (!ident || !state.claimIdent(ident, rawLine.length * 2)) return;
      retainAirportRow(state, 256 + rawLine.length * 2);
      const name = tokens.slice(5).join(' ').trim();
      state.current = { ident, icao: ident, aliases: new Set(), name: name || ident, elevationFt, datum: null, runways: [] };
      return;
    }
    case '1302': {
      const airport = state.current;
      if (!airport) return;
      const key = String(tokens[1] || '').trim().toLowerCase();
      const value = tokens.slice(2).join(' ').trim();
      if (key === 'icao_code' && value) {
        const bytes = rawLine.length * 2;
        retainAirportRow(state, bytes - state.currentIcaoBytes);
        state.currentIcaoBytes = bytes;
        airport.icao = value.toUpperCase();
      } else if ((key === 'faa_code' || key === 'local_code') && value) {
        const alias = value.toUpperCase();
        if (!airport.aliases.has(alias)) {
          retainAirportRow(state, 96 + rawLine.length * 2);
          airport.aliases.add(alias);
        }
      } else if (key === 'datum_lat' || key === 'datum_lon') {
        const parsed = finiteNumberOrNull(value);
        if (parsed == null || Math.abs(parsed) > (key === 'datum_lat' ? 90 : 180)) return;
        const datum = airport.datum || { lat: Number.NaN, lon: Number.NaN };
        if (key === 'datum_lat') datum.lat = parsed;
        else datum.lon = parsed;
        airport.datum = datum;
      }
      return;
    }
    case '100': {
      const airport = state.current;
      if (!airport) return;
      const runway = parseRunwayRow(tokens);
      if (runway) {
        retainAirportRow(state, 512 + rawLine.length * 2);
        airport.runways.push(runway);
      }
      return;
    }
    case '99':
      flushAirport(state);
      return;
    default:
      return;
  }
}

function createLineReader(maxLineBytes: number, onLine: (line: string) => void) {
  let pending: Buffer | null = null;
  function joinLine(part: Buffer): Buffer {
    const length = (pending?.length ?? 0) + part.length;
    if (length > maxLineBytes) throw new Error('X-Plane airport data line exceeds the read limit');
    return pending ? Buffer.concat([pending, part], length) : part;
  }
  return {
    push(chunk: Buffer): void {
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        // Decode one complete line. A retained airport name can otherwise keep
        // an entire decoded scenery chunk alive in the isolated timeline worker.
        const line = joinLine(chunk.subarray(start, end));
        onLine(line.toString('utf8'));
        pending = null;
        start = end + 1;
      }
      // The synchronous reader reuses its input buffer on the next read.
      if (start < chunk.length) pending = Buffer.from(joinLine(chunk.subarray(start)));
    },
    finish(): void {
      if (pending) onLine(pending.toString('utf8'));
    },
  };
}

/**
 * Synchronous bounded-chunk parse for consumers that cannot await (the timeline
 * worker and offline replay look geometry up synchronously). The line reader
 * joins split UTF-8 bytes before decoding. Only the cache has a file-size cap.
 */
function readLinesSync(filePath: string, reader: ReturnType<typeof createLineReader>, maxFileBytes = Infinity): void {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maxFileBytes) throw new Error('Invalid X-Plane scenery file size');
    const chunk = Buffer.allocUnsafe(1 << 20);
    let total = 0;
    for (;;) {
      const bytesRead = fs.readSync(descriptor, chunk, 0, chunk.length, null);
      if (bytesRead <= 0) break;
      total += bytesRead;
      if (total > maxFileBytes) throw new Error('Invalid X-Plane scenery file size');
      reader.push(chunk.subarray(0, bytesRead));
    }
    reader.finish();
  } finally {
    fs.closeSync(descriptor);
  }
}

/** Stream-parse an apt.dat file without holding it in memory. */
async function parseAptDatFile(
  filePath: string,
  reader: ReturnType<typeof createLineReader>,
  signal: AbortSignal,
): Promise<void> {
  const stream = fs.createReadStream(filePath, { signal });
  try {
    for await (const chunk of stream) reader.push(chunk);
    reader.finish();
  } finally {
    stream.destroy();
  }
}

// -----------------------------------------------------------------------------
// Geometry
// -----------------------------------------------------------------------------

function haversineDistanceM(from: Coordinate, to: Coordinate): number {
  const dLat = (to.lat - from.lat) * DEG_TO_RAD;
  const dLon = (to.lon - from.lon) * DEG_TO_RAD;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(from.lat * DEG_TO_RAD) * Math.cos(to.lat * DEG_TO_RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function destinationPoint(from: Coordinate, bearingDeg: number, distanceM: number): Coordinate {
  if (!(distanceM > 0)) return { lat: from.lat, lon: from.lon };
  const angular = distanceM / EARTH_RADIUS_M;
  const bearing = bearingDeg * DEG_TO_RAD;
  const lat1 = from.lat * DEG_TO_RAD;
  const lon1 = from.lon * DEG_TO_RAD;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
  const lon2 = lon1 + Math.atan2(
    Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
    Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
  );
  return { lat: lat2 * RAD_TO_DEG, lon: normalizeLongitudeDelta(lon2 * RAD_TO_DEG) };
}

function computeAlongTrack(threshold: Coordinate, point: Coordinate, headingDeg: number): { alongTrackFt: number; crossTrackFt: number } {
  const cosLat = Math.cos(threshold.lat * DEG_TO_RAD);
  const northFt = (point.lat - threshold.lat) * FT_PER_DEG_LAT;
  const eastFt = normalizeLongitudeDelta(point.lon - threshold.lon) * FT_PER_DEG_LAT * cosLat;
  const headingRad = headingDeg * DEG_TO_RAD;
  const alongTrackFt = northFt * Math.cos(headingRad) + eastFt * Math.sin(headingRad);
  const crossTrackFt = Math.abs(-northFt * Math.sin(headingRad) + eastFt * Math.cos(headingRad));
  return { alongTrackFt, crossTrackFt };
}

function surfaceLabel(code: number): string {
  if (code === 1 || (code >= 20 && code <= 38)) return 'asphalt';
  if (code === 2 || (code >= 50 && code <= 57)) return 'concrete';
  if (code === 3) return 'grass';
  if (code === 4) return 'dirt';
  if (code === 5) return 'gravel';
  if (code === 12) return 'dry lakebed';
  if (code === 13) return 'water';
  if (code === 14) return 'snow';
  if (code === 15) return 'transparent';
  return 'unknown';
}

/** The designator as X-Plane publishes it ("09", "16L"), the form the other providers record. */
function publishedDesignator(value: unknown): string {
  return String(value || '').trim().toUpperCase();
}

/** Lookup key: leading zeros are optional, as with the other geometry providers. */
function normalizeRunwayKey(value: unknown): string {
  return publishedDesignator(value).replace(/^0+(?=\d)/, '');
}

function roundCoordinate(value: number): number {
  return Math.round(value * 1e7) / 1e7;
}

function buildRunwayGeometry(airport: AptAirport, runway: AptRunway, endIndex: 0 | 1): IndexedRunway | null {
  const end = runway.ends[endIndex];
  const opposite = runway.ends[endIndex === 0 ? 1 : 0];
  const physicalThreshold = { lat: end.lat, lon: end.lon };
  const heading = deriveTrueBearingFromCoordinates(end.lat, end.lon, opposite.lat, opposite.lon);
  if (heading === null) return null;
  const lengthM = haversineDistanceM(end, opposite);
  const threshold = destinationPoint(physicalThreshold, heading, end.displacedM);
  const physicalLengthFt = lengthM * M_TO_FT;
  const widthFt = runway.widthM * M_TO_FT;
  const displacedThresholdFt = end.displacedM * M_TO_FT;
  // Same convention as the OurAirports and MSFS records: lengthFt is the runway
  // available from the (displaced) landing threshold, which touchdown-zone and
  // remaining-runway scoring measure from; physicalLengthFt is the full pavement.
  const lengthFt = Math.max(0, physicalLengthFt - displacedThresholdFt);
  const roundedHeading = Math.round(heading * 100) / 100;
  return {
    icao: airport.icao,
    runway: publishedDesignator(end.designator),
    airportName: airport.name,
    source: 'xplane-airports',
    threshold: { lat: roundCoordinate(threshold.lat), lon: roundCoordinate(threshold.lon) },
    physicalThreshold: { lat: roundCoordinate(physicalThreshold.lat), lon: roundCoordinate(physicalThreshold.lon) },
    headingTrueDeg: roundedHeading,
    lengthFt: Math.round(lengthFt),
    physicalLengthFt: Math.round(physicalLengthFt),
    widthFt: Math.round(widthFt),
    displacedThresholdFt: Math.round(displacedThresholdFt),
    blastpadFt: Math.round(end.blastpadM * M_TO_FT),
    elevation_ft: airport.elevationFt,
    elevationReference: 'airport',
    surface: surfaceLabel(runway.surfaceCode),
    surfaceCode: runway.surfaceCode,
    oppositeRunway: publishedDesignator(opposite.designator),
  };
}

function indexAirport(airport: AptAirport, pack: string): IndexedAirport | null {
  // Keyed by the published designator, as the other providers key their
  // airports; lookups normalise leading zeros on both sides.
  const runways: Record<string, IndexedRunway> = {};
  const seenKeys = new Set<string>();
  for (const runway of airport.runways) {
    for (const endIndex of [0, 1] as const) {
      const geometry = buildRunwayGeometry(airport, runway, endIndex);
      if (!geometry || !(geometry.lengthFt > 0) || !(geometry.widthFt > 0)) continue;
      const key = normalizeRunwayKey(geometry.runway);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      runways[geometry.runway] = geometry;
    }
  }
  const runwayList = Object.values(runways);
  if (runwayList.length === 0) return null;
  let lat = airport.datum && Number.isFinite(airport.datum.lat) ? airport.datum.lat : Number.NaN;
  let lon = airport.datum && Number.isFinite(airport.datum.lon) ? airport.datum.lon : Number.NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    lat = runwayList.reduce((sum, entry) => sum + entry.physicalThreshold.lat, 0) / runwayList.length;
    lon = meanLongitudeDegrees(runwayList.map(entry => entry.physicalThreshold.lon));
  }
  return {
    icao: airport.icao,
    ident: airport.ident,
    aliases: [...airport.aliases].filter(code => code !== airport.icao && code !== airport.ident),
    name: airport.name,
    elevation_ft: airport.elevationFt,
    lat: roundCoordinate(lat),
    lon: roundCoordinate(lon),
    pack,
    runways,
  };
}

// -----------------------------------------------------------------------------
// Index building and cache
// -----------------------------------------------------------------------------

function computeSignature(root: string, sources: AptDatSource[]): string {
  const hash = createHash('sha256');
  hash.update(`v${INDEX_VERSION}|${root}`);
  for (const source of sources) {
    hash.update(`|${source.path}|${source.sizeBytes}|${source.mtimeMs}`);
  }
  return hash.digest('hex');
}

// Charge the lookup entries, geometry and retained text. These are admission
// weights, not V8 heap measurements. Count repeated runway labels before
// serializing an airport; JSON escaping can use six bytes per UTF-16 code unit.
function indexedAirportBytes(airport: IndexedAirport): number {
  let bytes = 384 + 6 * (airport.icao.length + airport.ident.length + airport.name.length + airport.pack.length);
  for (const alias of airport.aliases || []) bytes += 96 + 6 * alias.length;
  for (const [key, runway] of Object.entries(airport.runways)) {
    const labelChars = key.length + runway.runway.length + runway.oppositeRunway.length
      + runway.icao.length + runway.airportName.length;
    bytes += 768 + 6 * labelChars;
  }
  return bytes;
}

function createIndexCollector(maxIndexBytes: number) {
  const airportLimit = Math.min(maxIndexBytes, MAX_AIRPORT_BYTES);
  const seen = new Set<string>();
  const airports: IndexedAirport[] = [];
  let used = 0;
  function reserve(bytes: number): void {
    if (!Number.isFinite(bytes) || used + bytes > maxIndexBytes) throw new Error(INDEX_LIMIT_MESSAGE);
    used += bytes;
  }
  function addAirport(airport: IndexedAirport, inputBytes: number): void {
    const bytes = Math.max(inputBytes, indexedAirportBytes(airport));
    if (bytes > airportLimit) throw new Error(INDEX_LIMIT_MESSAGE);
    reserve(bytes);
    airports.push(airport);
  }
  function readerFor(pack: string) {
    const state: ParseState = {
      current: null, currentBytes: 0, currentIcaoBytes: 0, airportLimit,
      claimIdent(ident, headerBytes) {
        // Runwayless airports also shadow lower-priority scenery. Their idents
        // survive the current record, even when no airport geometry is retained.
        if (seen.has(ident)) return false;
        reserve(96 + headerBytes);
        seen.add(ident);
        return true;
      },
      onAirport(airport, workingBytes) {
        const indexed = indexAirport(airport, pack);
        if (indexed) addAirport(indexed, workingBytes);
      },
    };
    const lines = createLineReader(MAX_APT_LINE_BYTES, line => consumeAptDatLine(line, state));
    return {
      push: lines.push,
      finish() {
        lines.finish();
        flushAirport(state);
      },
    };
  }
  return { airports, addAirport, readerFor };
}

// Count container and entry overhead even for unexpected fields in a damaged
// cache. Scan the bounded line before JSON.parse allocates the record.
function cacheRecordBytes(line: string): number {
  let structureBytes = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted) {
      if (char === '{' || char === '[') structureBytes += 80;
      else if (char === ',') structureBytes += 16;
    }
  }
  return Math.max(structureBytes, Buffer.byteLength(line));
}

// One airport per line keeps the cache valid JSON while bounding both decoding
// and encoding. An incomplete, obsolete or over-budget cache is disposable.
function readIndexFile(cachePath: string, signature: string, maxIndexBytes: number): IndexFile | null {
  try {
    if (!statIfPresent(cachePath)?.isFile()) return null;
    const collector = createIndexCollector(maxIndexBytes);
    const recordLimit = Math.min(MAX_AIRPORT_BYTES, maxIndexBytes);
    let generatedAt: string | null = null;
    let complete = false;
    const reader = createLineReader(recordLimit + 1, line => {
      if (generatedAt === null) {
        if (line.length > 1024 || !line.endsWith('"airports":[')) throw new Error('Invalid airport cache header');
        const header = JSON.parse(line + ']}');
        if (header.version !== INDEX_VERSION || header.signature !== signature || typeof header.generatedAt !== 'string') {
          throw new Error('Stale airport cache');
        }
        generatedAt = header.generatedAt;
      } else if (complete) {
        throw new Error('Unexpected data after airport cache');
      } else if (line === ']}') {
        complete = true;
      } else {
        const hasComma = line.startsWith(',');
        if (hasComma !== (collector.airports.length > 0)) throw new Error('Invalid airport cache record');
        const record = hasComma ? line.slice(1) : line;
        const size = cacheRecordBytes(record);
        if (size > recordLimit) throw new Error(INDEX_LIMIT_MESSAGE);
        const airport = JSON.parse(record) as IndexedAirport;
        if (!Array.isArray(airport.aliases) || !airport.runways || Array.isArray(airport.runways)) {
          throw new Error('Invalid airport cache record');
        }
        collector.addAirport(airport, size);
      }
    });
    readLinesSync(cachePath, reader, MAX_CACHE_BYTES);
    return complete && generatedAt !== null ? { version: INDEX_VERSION, signature, generatedAt, airports: collector.airports } : null;
  } catch {
    return null;
  }
}

function* indexFileChunks({ version, signature, generatedAt, airports }: IndexFile): Generator<string> {
  let chunk = JSON.stringify({ version, signature, generatedAt, airports: [] }).slice(0, -2) + '\n';
  let bytes = Buffer.byteLength(chunk) + 3; // closing bracket, brace and newline
  for (const [index, airport] of airports.entries()) {
    const record = JSON.stringify(airport);
    const size = Buffer.byteLength(record);
    bytes += size + (index ? 2 : 1);
    if (size > MAX_AIRPORT_BYTES || bytes > MAX_CACHE_BYTES) throw new Error('Index exceeds the on-disk cache limit');
    chunk += (index ? ',' : '') + record + '\n';
    if (chunk.length >= 64 * 1024) {
      yield chunk;
      chunk = '';
    }
  }
  yield chunk + ']}\n';
}

function writeIndexFile(cacheDir: string, index: IndexFile): void {
  safeReplaceTextFileSync({
    rootDir: cacheDir,
    targetPath: path.join(cacheDir, INDEX_FILE_NAME),
    operation: 'xplane-airports-index-write',
    data: indexFileChunks(index),
    allowedExtensions: ['.json'],
    allowedBasenames: [INDEX_FILE_NAME],
  });
}

async function buildIndex(
  sources: AptDatSource[],
  signal: AbortSignal,
  maxIndexBytes: number,
): Promise<IndexedAirport[]> {
  const collector = createIndexCollector(maxIndexBytes);
  for (const source of sources) {
    signal.throwIfAborted();
    await parseAptDatFile(source.path, collector.readerFor(source.pack), signal);
  }
  return collector.airports;
}

function buildIndexSync(sources: AptDatSource[], maxIndexBytes: number): IndexedAirport[] {
  const collector = createIndexCollector(maxIndexBytes);
  for (const source of sources) {
    readLinesSync(source.path, collector.readerFor(source.pack));
  }
  return collector.airports;
}

// -----------------------------------------------------------------------------
// Provider
// -----------------------------------------------------------------------------

export function createXplaneAptDatGeometryProvider(options: ProviderOptions = {}) {
  const requestedBytes = options.maxIndexBytes ?? MAX_INDEX_BYTES;
  const maxIndexBytes = Number.isSafeInteger(requestedBytes) && requestedBytes > 0
    ? Math.min(MAX_INDEX_BYTES, requestedBytes) : MAX_INDEX_BYTES;
  const logger: Logger = options.logger || console;
  const log = (message: string): void => { logger.log?.(`[XPlaneAirports] ${message}`); };
  const warn = (message: string): void => { logger.warn?.(`[XPlaneAirports] ${message}`); };

  let state: ProviderState = 'idle';
  let loadPromise: Promise<void> | null = null;
  let background: AbortController | null = null;
  let activeSignature: string | null = null;
  let lastFailure: { at: number; signature: string | null; message: string } | null = null;
  let root: string | null = null;
  let sources: AptDatSource[] = [];
  let airportsByIcao = new Map<string, IndexedAirport>();
  let airportsByLatitude: IndexedAirport[] = [];
  let runwaysByLatitude: IndexedRunway[] = [];
  let longestRunwayNm = 0;
  let loadedFrom: IndexStatus['loadedFrom'] = null;
  let loadError: string | null = null;
  let parseMs: number | null = null;
  let generatedAt: string | null = null;
  const cachePath = options.cacheDir ? path.join(options.cacheDir, INDEX_FILE_NAME) : null;

  function adopt(airports: IndexedAirport[]): void {
    // `airports` is in scenery priority order (the cache preserves it), so the
    // first airport to claim a key wins, as it would in the simulator.
    const byIcao = new Map<string, IndexedAirport>();
    const runways: IndexedRunway[] = [];
    let longestFt = 0;
    for (const airport of airports) {
      if (!byIcao.has(airport.icao)) byIcao.set(airport.icao, airport);
      for (const runway of Object.values(airport.runways)) {
        runways.push(runway);
        longestFt = Math.max(longestFt, runway.physicalLengthFt);
      }
    }
    // The ident is a second lookup key when it differs from the ICAO code and
    // no other airport already owns it as an ICAO code.
    for (const airport of airports) {
      const ident = String(airport.ident || '').toUpperCase();
      if (ident && !byIcao.has(ident)) byIcao.set(ident, airport);
    }
    for (const airport of airports) {
      for (const alias of airport.aliases || []) {
        if (!byIcao.has(alias)) byIcao.set(alias, airport);
      }
    }
    airportsByLatitude = airports.slice().sort((left, right) => left.lat - right.lat);
    airportsByIcao = byIcao;
    runwaysByLatitude = runways.sort((a, b) => a.physicalThreshold.lat - b.physicalThreshold.lat);
    longestRunwayNm = longestFt / FT_PER_NM;
  }

  function resolveSources(): string {
    sources = [];
    root = resolveXplaneRoot(options);
    if (!root) throw new Error(INSTALL_NOT_FOUND_MESSAGE);
    sources = listAptDatSources(root);
    if (sources.length === 0) {
      throw new Error(`No apt.dat files found under ${root}`);
    }
    return computeSignature(root, sources);
  }

  function adoptCache(signature: string): boolean {
    const cached = cachePath ? readIndexFile(cachePath, signature, maxIndexBytes) : null;
    if (!cached) return false;
    try {
      adopt(cached.airports);
    } catch {
      // An incomplete index is disposable. Rebuild from the installed scenery.
      return false;
    }
    loadedFrom = 'cache';
    generatedAt = cached.generatedAt || null;
    return true;
  }

  function adoptParsed(signature: string, airports: IndexedAirport[]): void {
    adopt(airports);
    loadedFrom = 'parse';
    generatedAt = new Date().toISOString();
    if (cachePath && options.cacheDir && root) {
      try {
        writeIndexFile(options.cacheDir, { version: INDEX_VERSION, signature, generatedAt, airports });
      } catch (error) {
        warn(`could not write airport index cache: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  function finishLoad(startedAt: number): void {
    parseMs = Date.now() - startedAt;
    state = 'ready';
    log(`${airportsByLatitude.length} airports with runways ready (${loadedFrom}, ${parseMs} ms)`);
  }

  function failLoad(error: unknown, signature: string | null): void {
    state = 'error';
    loadError = error instanceof Error ? error.message : String(error);
    const repeated = lastFailure !== null && lastFailure.message === loadError;
    lastFailure = { at: Date.now(), signature, message: loadError };
    if (!repeated) warn(`airport data unavailable: ${loadError}`);
  }

  /**
   * After a failed load, retry only when the apt.dat sources changed or the
   * backoff elapsed: offline consumers call ensureLoadedSync before every
   * lookup, and repeating a multi-second parse that just failed would stall
   * the timeline worker once per touchdown event.
   */
  function retryAllowed(currentSignature?: string): boolean {
    if (state !== 'error' || !lastFailure) return true;
    if (Date.now() - lastFailure.at >= ERROR_RETRY_MS) return true;
    if (currentSignature !== undefined) return currentSignature !== lastFailure.signature;
    if (!lastFailure.signature) return false;
    try {
      return resolveSources() !== lastFailure.signature;
    } catch {
      return true;
    }
  }

  /** Raw filesystem errors stay in the backend log. */
  function statusMessage(): string | null {
    if (state === 'ready') return null;
    if (state === 'error') {
      return loadError === INSTALL_NOT_FOUND_MESSAGE || loadError === MULTIPLE_INSTALLS_MESSAGE || loadError === INDEX_LIMIT_MESSAGE
        ? loadError
        : 'X-Plane airport data could not be loaded (details in the backend log)';
    }
    return 'The X-Plane airport index is still loading';
  }

  async function load(signature: string, signal: AbortSignal): Promise<void> {
    state = 'loading';
    loadError = null;
    const startedAt = Date.now();
    try {
      if (!adoptCache(signature)) {
        log(`parsing ${sources.length} apt.dat file(s) from ${root}`);
        const airports = await buildIndex(sources, signal, maxIndexBytes);
        if (signal.aborted) return;
        adoptParsed(signature, airports);
      }
      finishLoad(startedAt);
    } catch (error) {
      if (signal.aborted) return;
      failLoad(error, signature);
    }
  }

  function loadSync(): void {
    cancelBackground();
    state = 'loading';
    loadError = null;
    const startedAt = Date.now();
    let signature: string | null = null;
    try {
      signature = resolveSources();
      activeSignature = signature;
      if (!adoptCache(signature)) {
        log(`parsing ${sources.length} apt.dat file(s) from ${root} (synchronous)`);
        adoptParsed(signature, buildIndexSync(sources, maxIndexBytes));
      }
      finishLoad(startedAt);
    } catch (error) {
      failLoad(error, signature);
    }
  }

  function ensureLoaded(recheckSources = false): Promise<void> {
    const active = state === 'ready' || (state === 'loading' && loadPromise !== null);
    if (!recheckSources && (active || !retryAllowed())) return loadPromise ?? Promise.resolve();

    let signature: string;
    try {
      signature = resolveSources();
    } catch (error) {
      discardIndex();
      failLoad(error, null);
      return Promise.resolve();
    }
    if ((active && signature === activeSignature) || !retryAllowed(signature)) return loadPromise ?? Promise.resolve();
    discardIndex();
    activeSignature = signature;
    const owner = new AbortController();
    background = owner;
    loadPromise = load(signature, owner.signal).finally(() => {
      if (background === owner) {
        loadPromise = null;
        background = null;
      }
    });
    return loadPromise;
  }

  function cancelBackground(): void {
    background?.abort();
    background = null;
    loadPromise = null;
  }

  function discardIndex(): void {
    cancelBackground();
    activeSignature = null;
    if (loadedFrom) adopt([]);
    loadedFrom = null;
    generatedAt = null;
    parseMs = null;
  }

  function dispose(): void {
    discardIndex();
    sources = [];
    root = null;
    lastFailure = null;
    loadError = null;
    state = 'idle';
  }

  /**
   * Block until the index is ready. Used by offline consumers (timeline worker,
   * logbook replay) whose lookups are synchronous and whose processes may end
   * before a background parse could finish. A background parse still streaming
   * is superseded rather than duplicated.
   */
  function ensureLoadedSync(): void {
    if (state === 'ready') return;
    if (!retryAllowed()) return;
    loadSync();
  }

  function cloneRunway(runway: IndexedRunway): RunwayGeometry {
    // The shared runway record carries both spellings; they are added here so
    // the cached index stores each value once.
    return {
      ...runway,
      threshold: { ...runway.threshold },
      physicalThreshold: { ...runway.physicalThreshold },
      heading_true_deg: runway.headingTrueDeg,
      heading: runway.headingTrueDeg,
      length_ft: runway.lengthFt,
      physical_length_ft: runway.physicalLengthFt,
      width_ft: runway.widthFt,
      displaced_threshold_ft: runway.displacedThresholdFt,
    };
  }

  function* nearby<T>(entries: T[], location: (entry: T) => Coordinate, lat: number, lon: number, radiusNm: number) {
    const latWindow = radiusNm / 60 + 0.05;
    const outerLatitude = Math.min(90, Math.abs(lat) + latWindow);
    const lonWindow = Math.min(180, latWindow / Math.cos(outerLatitude * DEG_TO_RAD));
    // Both indexes are sorted by their own physical coordinates.
    let low = 0;
    let high = entries.length;
    const minLat = lat - latWindow;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (location(entries[mid]).lat < minLat) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < entries.length; index += 1) {
      const point = location(entries[index]);
      if (point.lat > lat + latWindow) break;
      if (Math.abs(normalizeLongitudeDelta(point.lon - lon)) <= lonWindow) yield entries[index];
    }
  }

  function findRunwayByPosition(
    lat: number | null | undefined,
    lon: number | null | undefined,
    maxDistanceNm = 2,
    aircraftTrueHeadingDeg: number | null = null,
  ): RunwayMatch | null {
    if (state !== 'ready') return null;
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const point = { lat, lon };
    const maxCrossTrackFt = Math.min(maxDistanceNm * FT_PER_NM, 1500);
    let bestAligned: { runway: IndexedRunway; alongTrackFt: number; crossTrackFt: number; onSurface: boolean } | null = null;
    let nearestThreshold: IndexedRunway | null = null;
    let bestDistanceNm = Infinity;

    // An airport datum can be far from its runways. Search the actual strip
    // ends, including the far end of a long runway and the overrun allowance.
    const searchNm = maxDistanceNm + longestRunwayNm + 2000 / FT_PER_NM;
    for (const runway of nearby(runwaysByLatitude, r => r.physicalThreshold, lat, lon, searchNm)) {
      const headingDelta = headingDifferenceDegrees(aircraftTrueHeadingDeg, runway.headingTrueDeg);
      if (headingDelta != null && Math.abs(headingDelta) > HEADING_TOLERANCE_DEG) continue;
      const { alongTrackFt, crossTrackFt } = computeAlongTrack(runway.threshold, point, runway.headingTrueDeg);
      if (crossTrackFt > maxCrossTrackFt) continue;
      const nearRunway = alongTrackFt >= -(runway.displacedThresholdFt + 500)
        && alongTrackFt <= (runway.lengthFt + 2000);
      if (nearRunway) {
        const onSurface = alongTrackFt >= -runway.displacedThresholdFt && alongTrackFt <= runway.lengthFt
          && crossTrackFt <= runway.widthFt / 2;
        if (bestAligned?.onSurface && !onSurface) continue;
        if (!bestAligned || onSurface !== bestAligned.onSurface || crossTrackFt < bestAligned.crossTrackFt ||
          (crossTrackFt === bestAligned.crossTrackFt && alongTrackFt >= 0 && bestAligned.alongTrackFt < 0)) {
          bestAligned = { runway, alongTrackFt, crossTrackFt, onSurface };
        }
        continue;
      }
      const distanceNm = haversineDistanceM(runway.threshold, point) / 1852;
      if (distanceNm < bestDistanceNm) {
        bestDistanceNm = distanceNm;
        nearestThreshold = runway;
      }
    }

    if (bestAligned) {
      const { runway, alongTrackFt, crossTrackFt } = bestAligned;
      return { ...cloneRunway(runway), alongTrackFt, crossTrackFt, distanceFromThreshold: alongTrackFt / FT_PER_NM };
    }
    if (nearestThreshold && bestDistanceNm <= maxDistanceNm) {
      return { ...cloneRunway(nearestThreshold), distanceFromThreshold: bestDistanceNm };
    }
    return null;
  }

  function getAirport(icao: string): AirportGeometry | null {
    if (state !== 'ready') return null;
    const airport = airportsByIcao.get(String(icao || '').trim().toUpperCase());
    if (!airport) return null;
    const runways: Record<string, RunwayGeometry> = {};
    for (const [key, runway] of Object.entries(airport.runways)) runways[key] = cloneRunway(runway);
    return {
      icao: airport.icao,
      name: airport.name,
      elevation_ft: airport.elevation_ft,
      lat: airport.lat,
      lon: airport.lon,
      source: 'xplane-airports',
      pack: airport.pack,
      runways,
    };
  }

  function findRunwayByDesignator(airport: IndexedAirport, designator: unknown): IndexedRunway | null {
    const key = normalizeRunwayKey(designator);
    if (!key) return null;
    if (Object.hasOwn(airport.runways, key)) return airport.runways[key];
    for (const candidate of Object.values(airport.runways)) {
      if (normalizeRunwayKey(candidate.runway) === key) return candidate;
    }
    return null;
  }

  function getRunway(icao: string, runway: string): RunwayGeometry | null {
    if (state !== 'ready') return null;
    const airport = airportsByIcao.get(String(icao || '').trim().toUpperCase());
    if (!airport) return null;
    const match = findRunwayByDesignator(airport, runway);
    return match ? cloneRunway(match) : null;
  }

  function findNearbyAirport(lat: number, lon: number, radiusNm = 5): NearbyAirport | null {
    if (state !== 'ready') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    let best: IndexedAirport | null = null;
    let bestDistanceNm = Infinity;
    for (const airport of nearby(airportsByLatitude, airport => airport, lat, lon, radiusNm)) {
      const distanceNm = haversineDistanceM({ lat: airport.lat, lon: airport.lon }, { lat, lon }) / 1852;
      if (distanceNm < bestDistanceNm) {
        bestDistanceNm = distanceNm;
        best = airport;
      }
    }
    if (!best || bestDistanceNm > radiusNm) return null;
    return {
      icao: best.icao,
      name: best.name,
      elevation_ft: best.elevation_ft,
      distanceNm: Math.round(bestDistanceNm * 100) / 100,
      source: 'xplane-airports',
    };
  }

  function getDiagnosticSnapshot(): IndexStatus {
    return {
      state,
      loadedFrom,
      loadError: state === 'error' ? statusMessage() : null,
      parseMs,
      generatedAt,
      statusMessage: statusMessage(),
      airportCount: airportsByLatitude.length,
      runwayCount: runwaysByLatitude.length,
      sourceFileCount: sources.length,
    };
  }

  function getDatabaseStats() {
    return {
      ...getDiagnosticSnapshot(),
      coverage: 'X-Plane apt.dat in scenery priority order',
      dataQuality: state === 'ready' ? `from X-Plane apt.dat (${loadedFrom})` : state,
      lastUpdated: generatedAt,
    };
  }

  return {
    id: 'xplane-airports' as const,
    simulator: 'xplane' as const,
    isAvailable: () => state === 'ready',
    ensureLoaded,
    ensureLoadedSync,
    dispose,
    getDiagnosticSnapshot,
    getDatabaseStats,
    getAirport,
    getRunway,
    findRunwayByPosition,
    findNearbyAirport,
  };
}
