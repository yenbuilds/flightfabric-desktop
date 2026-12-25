'use strict';

const fs = require('fs') as typeof import('fs');
const path = require('path') as typeof import('path');
import { deserialize, serialize } from 'node:v8';
import type { TakeoffLogEntry } from '../takeoff/takeoff-record';
const { extractRecordedTakeoff } = require('../takeoff/takeoff-record') as typeof import('../takeoff/takeoff-record');
const { getBundleFromCsvPath, listBundleCsvPaths } = require('../flight-recording/bundle/recording-bundle-layout') as {
  getBundleFromCsvPath: (_csvPath: unknown) => { bundleName: string } | null;
  listBundleCsvPaths: (_outputDir: string) => string[];
};
const {
  readFlightAnalysisRescoreSidecar,
} = require('../flight-recording/analysis/flight-analysis-rescore-sidecar.js') as {
  readFlightAnalysisRescoreSidecar: (_csvPath: unknown) => {
    valid: boolean;
    document: GenericRecord | null;
  };
};
const { getCsvRowWidthError, isTextCsvColumn } = require('../utils/csv.js') as {
  getCsvRowWidthError: (_headers: unknown[], _values: unknown[], _rowNumber: number) => string | null;
  isTextCsvColumn: (_column: string) => boolean;
};
const { normalizeRetiredSpoilerStability } = require('../stability/retired-spoiler-compat.js') as {
  normalizeRetiredSpoilerStability: (value: unknown) => GenericRecord | null;
};
const { classifyApproachStability } = require('../stability/stability-runner.js') as {
  classifyApproachStability: (_value: GenericRecord | null | undefined) => string;
};
const {
  assessRecordedBounceEvidence,
  isLegacyRunwayExcursionGrade,
  resolveLandingRateHeadline,
} = require('./landing-replay-analysis.js') as {
  assessRecordedBounceEvidence: (_evidence: {
    airborneDurationMs?: number | null;
    altitudeLiftFt?: number | null;
    impactLoadG?: number | null;
    maxUpwardVsFpm?: number | null;
    radioHeightLiftFt?: number | null;
    recontactVsFpm?: number | null;
  }, _gradeFromVs: (_vsFpm: number) => string | null) => { confirmed: boolean };
  isLegacyRunwayExcursionGrade: (_value: unknown) => boolean;
  resolveLandingRateHeadline: (
    _row: GenericRecord | null | undefined,
    _gradeFromVs: (_vsFpm: number) => string | null,
    _fallback?: GenericRecord | null,
  ) => { vsFpm: number | null; grade: string | null };
};
const {
  inspectCsvBundleForCatalogSync,
  verifyRecordingBundleStatusWithCsvBuffer,
} = require('../flight-recording/bundle/recording-bundle-status') as {
  inspectCsvBundleForCatalogSync: (_csvPath: string) => {
    allowed: boolean;
    required: boolean;
    state: string;
    catalogRevision?: number;
    bundleSizeBytes?: number;
    recordingSessionId?: string;
    recordingFlightId?: string;
  };
  verifyRecordingBundleStatusWithCsvBuffer: (_csvPath: string, _buffer: Buffer) => Promise<{
    healthy: boolean;
    required: boolean;
    strictBundle: boolean;
    state: string;
  }>;
};

type GenericRecord = Record<string, any>;
const MSFS_TOUCHDOWN_ATTITUDE_NORMALIZED_SCHEMA_VERSION = 3;

type LandingEntry = {
  aircraft: string | null;
  aircraftProfileId: string | null;
  approachType: string | null;
  assists: GenericRecord | null;
  bankDeg: number | null;
  bounceCount: number | null;
  bounceCountSource?: 'recorded' | 'reconstructed' | 'unavailable';
  bounceGrade: string | null;
  bounceScore?: number | null;
  gateStable: boolean | null;
  stabilityGateFailures: string[];
  gforce: number | null;
  grade: string | null;
  iasKts: number | null;
  icao: string | null;
  id: string;
  lateralOffsetFt: number | null;
  lateralOffsetGrade: string | null;
  lateralOffsetScore: number | null;
  lateralOffsetSide: string | null;
  landingKey?: string | null;
  recordedGrade?: string | null;
  gradeSource?: 'recorded' | 'applied-rescore';
  analysisRescore?: GenericRecord | null;
  landingRateContext: GenericRecord | null;
  pitchDeg: number | null;
  runway: string | null;
  runwayCondition: string | null;
  runwayConditionConfident: boolean | null;
  runwayConditionSource: string | null;
  runwayExcursion: boolean | null;
  rolloutAnalysis: GenericRecord | null;
  runwayDisplacedThresholdFt: number | null;
  runwayGeometrySource: string | null;
  runwayGeometryProviderChain: string | null;
  runwayGeometryFallbackReason: string | null;
  runwayGeometryDiagnostics: GenericRecord | null;
  runwayHeadingTrueDeg: number | null;
  runwayLengthFt: number | null;
  runwayPhysicalLengthFt: number | null;
  runwayPhysicalThresholdLat: number | null;
  runwayPhysicalThresholdLon: number | null;
  runwayThresholdLat: number | null;
  runwayThresholdLon: number | null;
  runwayWidthFt: number | null;
  shortLanding: boolean | null;
  stabilityBreakdown: GenericRecord | null;
  stabilityContext: GenericRecord | null;
  stabilityScore: number | null;
  stabilityVerdict: 'stable' | 'marginal' | 'unstable' | 'no_verdict';
  surfaceName: string | null;
  touchdownDistanceFt: number | null;
  touchdownDistanceGrade: string | null;
  touchdownDistanceScore: number | null;
  touchdownDistanceZone?: string | null;
  /** Touchdown zone end the distance grade was scored against; null for legacy entries (fixed 3,000 ft). */
  tdzEndFt?: number | null;
  timestamp: string;
  timestampMs: number;
  vsFpm: number | null;
  windDirDeg: number | null;
  windSpeedKts: number | null;
  xwindKts: number | null;
  gsKts: number | null;
};

type GroupTrendSummary = {
  key: string;
  label: string;
  count: number;
  avgVsFpm: number | null;
  avgStabilityScore: number | null;
  stableRatePct: number | null;
  marginalRatePct: number | null;
  trendVs: 'improving' | 'regressing' | 'stable' | null;
  trendStability: 'improving' | 'regressing' | 'stable' | null;
  latestTimestampMs: number | null;
};

type FlightRecords = { landings: LandingEntry[]; takeoffs: TakeoffLogEntry[] };
type FileLandingCacheEntry = {
  records: Buffer;
  mtimeMs: number;
  sizeBytes: number;
  strictBundle: boolean;
  bundleFingerprint: string | null;
};

type CsvLogbookOptions = {
  bypassCachePaths?: string[];
  allowedCsvPaths?: string[];
};
type CsvLogbookListOptions = {
  allowedCsvPaths?: string[];
};
type CsvFileIdentity = {
  filePath: string;
  mtimeMs: number;
  sizeBytes: number;
  bundleStatusRequired: boolean;
  bundleCatalogRevision?: number;
  bundleSizeBytes?: number;
  recordingSessionId?: string;
  recordingFlightId?: string;
};
type CsvFileReadOptions = {
  bypassCache?: boolean;
  ignoreAnalysisRescore?: boolean;
  mtimeMs?: number;
};

type HistoryBounceCandidate = {
  baselineAltitudeFt: number | null;
  baselineRadioHeightFt: number | null;
  lastAirborneVsFpm: number | null;
  maxUpwardVsFpm: number | null;
  peakAltitudeFt: number | null;
  peakRadioHeightFt: number | null;
  startedElapsedMs: number;
};

type HistoryBounceState = {
  candidate: HistoryBounceCandidate | null;
  landingActive: boolean;
  lastGroundAltitudeFt: number | null;
  lastGroundRadioHeightFt: number | null;
  lastOnGround: boolean | null;
  pendingConfirmation: {
    airborneDurationMs: number;
    candidate: HistoryBounceCandidate;
    impactLoadG: number | null;
    impactVsFpm: number | null;
    touchdownElapsedMs: number;
  } | null;
  recoveredCount: number;
};

const LOGBOOK_CSV_READ_CONCURRENCY = 3;
const MAX_LANDINGS_FILE_CACHE_ENTRIES = 200;
const MAX_CACHED_RECORD_BYTES = 256 * 1024;
const MAX_LOGBOOK_CSV_BYTES = 200 * 1024 * 1024;
const HISTORY_TOUCHDOWN_REARM_MS = 6000;
const HISTORY_BOUNCE_POST_IMPACT_CONFIRMATION_MS = 1000;
const COMPACT_REPEAT_COLUMNS = [
  'aircraft',
  'aircraft_profile_id',
];

const landingsFileCache = new Map<string, FileLandingCacheEntry>();

function landingKeyFromSampleIndex(value: unknown): string | null {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? String(numeric) : null;
}

function getBundleFingerprint(filePath: string): string | null {
  const inspected = inspectCsvBundleForCatalogSync(filePath);
  if (
    !inspected.allowed
    || !Number.isSafeInteger(inspected.catalogRevision)
    || !Number.isSafeInteger(inspected.bundleSizeBytes)
  ) return null;
  return `${inspected.catalogRevision}:${inspected.bundleSizeBytes}`;
}

function canReuseLandingCache(
  entry: FileLandingCacheEntry | undefined,
  filePath: string,
  mtimeMs: number,
  sizeBytes: number,
): boolean {
  if (!entry || entry.mtimeMs !== mtimeMs || entry.sizeBytes !== sizeBytes) return false;
  if (!entry.strictBundle) return true;
  const fingerprint = getBundleFingerprint(filePath);
  return fingerprint !== null && fingerprint === entry.bundleFingerprint;
}

function normalizeCachePath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function pruneStaleLandingsFileCache(activeFilePaths: string[]): void {
  const activeKeys = new Set(activeFilePaths.map(normalizeCachePath));
  for (const cacheKey of landingsFileCache.keys()) {
    if (!activeKeys.has(cacheKey)) {
      landingsFileCache.delete(cacheKey);
    }
  }
}

// A projection can contain variable-size rollout or rescore data. Check its
// shape before encoding, so an unusually large result costs no second copy.
function encodeCachedRecords(records: FlightRecords): Buffer | null {
  let remaining = MAX_CACHED_RECORD_BYTES;
  function fits(value: unknown, depth: number): boolean {
    remaining -= 16 + (typeof value === 'string' ? 2 * value.length : 0);
    if (remaining < 0 || depth > 32) return false;
    if (!value || typeof value !== 'object') return true;
    for (const key in value) {
      remaining -= 2 * key.length;
      if (!fits((value as GenericRecord)[key], depth + 1)) return false;
    }
    return true;
  }
  if (!fits(records, 0)) return null;
  const encoded = serialize(records);
  return encoded.length <= MAX_CACHED_RECORD_BYTES ? encoded : null;
}

function cacheFlightRecords(key: string, records: FlightRecords, metadata: Omit<FileLandingCacheEntry, 'records'>): void {
  // The history index reads files independently. Keep the newest recordings
  // regardless of which caller inserts them or which concurrent read finishes first.
  let oldestKey: string | null = null;
  if (!landingsFileCache.has(key) && landingsFileCache.size >= MAX_LANDINGS_FILE_CACHE_ENTRIES) {
    let oldestMtime = metadata.mtimeMs;
    for (const [candidate, cached] of landingsFileCache) {
      if (cached.mtimeMs < oldestMtime) {
        oldestKey = candidate;
        oldestMtime = cached.mtimeMs;
      }
    }
    if (oldestKey === null) return;
  }
  const encoded = encodeCachedRecords(records);
  if (!encoded) {
    landingsFileCache.delete(key);
    return;
  }
  if (oldestKey !== null) landingsFileCache.delete(oldestKey);
  landingsFileCache.set(key, { ...metadata, records: encoded });
}

function toNum(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function isDescendingLandingRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value < 0;
}

function descendingLandingRateOrNull(value: unknown): number | null {
  return isDescendingLandingRate(value) ? value : null;
}

function toBool(value: unknown): boolean | null {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}

function toText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function createHistoryBounceState(): HistoryBounceState {
  return {
    candidate: null,
    landingActive: false,
    lastGroundAltitudeFt: null,
    lastGroundRadioHeightFt: null,
    lastOnGround: null,
    pendingConfirmation: null,
    recoveredCount: 0,
  };
}

function updateHistoryBounceCandidate(
  candidate: HistoryBounceCandidate,
  row: GenericRecord,
): void {
  const altitudeFt = toNum(row.alt_plane_ft);
  const radioHeightFt = toNum(row.ra_ft);
  const vsFpm = toNum(row.vs_fpm);
  if (altitudeFt !== null && (candidate.peakAltitudeFt === null || altitudeFt > candidate.peakAltitudeFt)) {
    candidate.peakAltitudeFt = altitudeFt;
  }
  if (
    radioHeightFt !== null
    && (candidate.peakRadioHeightFt === null || radioHeightFt > candidate.peakRadioHeightFt)
  ) {
    candidate.peakRadioHeightFt = radioHeightFt;
  }
  if (vsFpm !== null && (candidate.maxUpwardVsFpm === null || vsFpm > candidate.maxUpwardVsFpm)) {
    candidate.maxUpwardVsFpm = vsFpm;
  }
  if (vsFpm !== null) candidate.lastAirborneVsFpm = vsFpm;
}

function assessHistoryBounceCandidate(
  candidate: HistoryBounceCandidate,
  gradeFromVs: (vsFpm: number) => string | null,
  evidence: {
    airborneDurationMs: number;
    impactLoadG: number | null;
    impactVsFpm: number | null;
  },
): { confirmed: boolean } {
  const altitudeLiftFt = candidate.baselineAltitudeFt !== null && candidate.peakAltitudeFt !== null
    ? candidate.peakAltitudeFt - candidate.baselineAltitudeFt
    : null;
  const radioHeightLiftFt = (
    candidate.baselineRadioHeightFt !== null
    && candidate.peakRadioHeightFt !== null
  )
    ? candidate.peakRadioHeightFt - candidate.baselineRadioHeightFt
    : null;
  return assessRecordedBounceEvidence({
    airborneDurationMs: evidence.airborneDurationMs,
    altitudeLiftFt,
    impactLoadG: evidence.impactLoadG,
    maxUpwardVsFpm: candidate.maxUpwardVsFpm,
    radioHeightLiftFt,
    recontactVsFpm: evidence.impactVsFpm,
  }, gradeFromVs);
}

function isPlausibleHistoryTouchdown(row: GenericRecord): boolean {
  const iasKts = toNum(row.ias_kts);
  const vsFpm = toNum(row.vs_fpm);
  const radioHeightFt = toNum(row.ra_ft);
  const phase = toText(row.phase)?.toUpperCase() || null;
  const isKnownNonLandingPhase = phase !== null && (
    phase.includes('TAKEOFF')
    || phase.includes('TAXI')
    || phase.includes('PARK')
  );
  return !isKnownNonLandingPhase
    && iasKts !== null
    && iasKts > 50
    && iasKts < 250
    && (radioHeightFt === null || radioHeightFt <= 50)
    && vsFpm !== null
    && vsFpm < 0;
}

function observeHistoryBounceSample(
  state: HistoryBounceState,
  row: GenericRecord,
  gradeFromVs: (vsFpm: number) => string | null,
): void {
  const onGround = toBool(row.on_ground);
  const elapsedMs = toNum(row.flight_elapsed_ms) ?? toNum(row.ts);
  if (onGround === null || elapsedMs === null) return;

  if (state.pendingConfirmation) {
    const pending = state.pendingConfirmation;
    const confirmationAgeMs = elapsedMs - pending.touchdownElapsedMs;
    if (onGround === false) {
      state.pendingConfirmation = null;
    } else if (confirmationAgeMs >= 0) {
      const measuredLoadG = toNum(row.g_force);
      if (
        measuredLoadG !== null
        && measuredLoadG > 0
        && measuredLoadG <= 10
        && (pending.impactLoadG === null || measuredLoadG > pending.impactLoadG)
      ) {
        pending.impactLoadG = measuredLoadG;
      }
      const delayedAssessment = assessHistoryBounceCandidate(pending.candidate, gradeFromVs, {
        airborneDurationMs: pending.airborneDurationMs,
        impactLoadG: pending.impactLoadG,
        impactVsFpm: pending.impactVsFpm,
      });
      if (
        confirmationAgeMs <= HISTORY_BOUNCE_POST_IMPACT_CONFIRMATION_MS
        && delayedAssessment.confirmed
      ) {
        state.recoveredCount += 1;
        state.pendingConfirmation = null;
      } else if (confirmationAgeMs >= HISTORY_BOUNCE_POST_IMPACT_CONFIRMATION_MS) {
        state.pendingConfirmation = null;
      }
    }
  }

  if (state.candidate && onGround === false) {
    updateHistoryBounceCandidate(state.candidate, row);
    if (elapsedMs - state.candidate.startedElapsedMs >= HISTORY_TOUCHDOWN_REARM_MS) {
      // A sustained airborne segment is a go-around/new approach, not a bounce
      // belonging to the previous landing row.
      state.candidate = null;
      state.pendingConfirmation = null;
      state.landingActive = false;
      state.recoveredCount = 0;
    }
  }

  if (state.lastOnGround === true && onGround === false && state.landingActive) {
    state.candidate = {
      baselineAltitudeFt: state.lastGroundAltitudeFt,
      baselineRadioHeightFt: state.lastGroundRadioHeightFt,
      lastAirborneVsFpm: null,
      maxUpwardVsFpm: null,
      peakAltitudeFt: null,
      peakRadioHeightFt: null,
      startedElapsedMs: elapsedMs,
    };
    updateHistoryBounceCandidate(state.candidate, row);
  } else if (state.lastOnGround === false && onGround === true) {
    if (state.landingActive && state.candidate) {
      const candidate = state.candidate;
      const recontactVsFpm = toNum(row.vs_fpm);
      const impactVsFpm = recontactVsFpm !== null && candidate.lastAirborneVsFpm !== null
        ? Math.min(recontactVsFpm, candidate.lastAirborneVsFpm)
        : (recontactVsFpm ?? candidate.lastAirborneVsFpm);
      const airborneDurationMs = Math.max(0, elapsedMs - candidate.startedElapsedMs);
      const impactLoadG = toNum(row.g_force);
      const assessment = assessHistoryBounceCandidate(candidate, gradeFromVs, {
        airborneDurationMs,
        impactLoadG,
        impactVsFpm,
      });
      if (assessment.confirmed) {
        state.recoveredCount += 1;
      } else {
        state.pendingConfirmation = {
          airborneDurationMs,
          candidate,
          impactLoadG,
          impactVsFpm,
          touchdownElapsedMs: elapsedMs,
        };
      }
      state.candidate = null;
    } else if (!state.landingActive && isPlausibleHistoryTouchdown(row)) {
      state.landingActive = true;
      state.recoveredCount = 0;
    }
  }

  if (onGround) {
    state.lastGroundAltitudeFt = toNum(row.alt_plane_ft);
    state.lastGroundRadioHeightFt = toNum(row.ra_ft);
  }
  state.lastOnGround = onGround;
}

function consumeHistoryBounceCount(state: HistoryBounceState): number {
  const recoveredCount = state.recoveredCount;
  state.candidate = null;
  state.landingActive = false;
  state.pendingConfirmation = null;
  state.recoveredCount = 0;
  return recoveredCount;
}

function isLegacyMsfsTouchdownAttitude(record: GenericRecord | null | undefined): boolean {
  if (!record) return false;
  const schemaVersion = toNum(record.schema_version ?? record.schemaVersion) ?? 2;
  const source = toText(
    record.touchdown_capture_source ??
    record.touchdownCaptureSource ??
    record.td_sim_source ??
    record.tdSimSource,
  );
  return schemaVersion < MSFS_TOUCHDOWN_ATTITUDE_NORMALIZED_SCHEMA_VERSION && source === 'msfs_last_touchdown';
}

function normalizeLandingAttitudeDeg(record: GenericRecord, value: unknown): number | null {
  const numeric = toNum(value);
  if (numeric == null) return null;
  return isLegacyMsfsTouchdownAttitude(record) ? -numeric : numeric;
}

const STABILITY_BREAKDOWN_FIELDS = [
  ['gear_ok', 'ultimate_stability_gear_ok_pct'],
  ['flaps_ok', 'ultimate_stability_flaps_ok_pct'],
  ['spoilers_ok', 'ultimate_stability_spoilers_ok_pct'],
  ['config_ok', 'ultimate_stability_config_ok_pct'],
  ['speed_ok', 'ultimate_stability_speed_ok_pct'],
  ['speed_trend_ok', 'ultimate_stability_speed_trend_ok_pct'],
  ['vs_ok', 'ultimate_stability_vs_ok_pct'],
  ['glidepath_ok', 'ultimate_stability_glidepath_ok_pct'],
  ['glidepath_below_ok', 'ultimate_stability_glidepath_below_ok_pct'],
  ['glidepath_above_ok', 'ultimate_stability_glidepath_above_ok_pct'],
  ['thrust_ok', 'ultimate_stability_thrust_ok_pct'],
  ['thrust_not_idle_ok', 'ultimate_stability_thrust_not_idle_ok_pct'],
  ['thrust_stable_ok', 'ultimate_stability_thrust_stable_ok_pct'],
  ['pitch_ok', 'ultimate_stability_pitch_ok_pct'],
  ['bank_ok', 'ultimate_stability_bank_ok_pct'],
  ['lateral_offset_ok', 'ultimate_stability_lateral_offset_ok_pct'],
] as const;

const LOGBOOK_GRADE_SEVERITY: Record<string, number> = {
  PERFECT: 0,
  BUTTER: 0,
  SMOOTH: 0,
  GOOD: 0,
  FIRM: 1,
  HARD: 2,
  'VERY HARD': 3,
  'RUNWAY EXCURSION': 3,
  SEVERE: 3,
  Outstanding: 0,
  Good: 0,
  Acceptable: 1,
  Marginal: 1,
  'Near Threshold': 1,
  'Long Landing': 2,
  Poor: 2,
  Dangerous: 3,
  'Short Landing': 3,
};

function parseBreakdownObject(value: unknown): GenericRecord | null {
  if (!value) return null;
  if (typeof value === 'object' && !Array.isArray(value)) return value as GenericRecord;
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as GenericRecord : null;
  } catch {
    return null;
  }
}

function buildStabilityBreakdown(source: GenericRecord): GenericRecord | null {
  const breakdown = parseBreakdownObject(source.ultimate_stability_breakdown) || {};
  for (const [key, sourceKey] of STABILITY_BREAKDOWN_FIELDS) {
    const numeric = toNum(source[sourceKey]);
    if (numeric !== null) breakdown[key] = numeric;
  }
  return Object.keys(breakdown).length > 0 ? breakdown : null;
}

function normalizeGateFailures(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String).map((failure) => failure.trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split('|').map((failure) => failure.trim()).filter(Boolean);
  }
  return [];
}

function buildStabilityResult(source: GenericRecord): GenericRecord {
  // The normalizer returns an object for this plain-object input.
  return normalizeRetiredSpoilerStability({
    score: toNum(source.ultimate_stability_score),
    verdict: toText(
      source.ultimate_stability_verdict
      ?? source.ultimateStabilityVerdict
      ?? source.ultimateStability?.verdict,
    ),
    gateStable: toBool(source.ultimate_stability_gate_stable),
    gateFailures: normalizeGateFailures(
      source.ultimate_stability_gate_failures ?? source.ultimate_stability_gateFailures,
    ),
    breakdown: buildStabilityBreakdown(source),
  })!;
}

function logbookGradeSeverity(grade: unknown): number {
  if (!grade || typeof grade !== 'string') return -1;
  return LOGBOOK_GRADE_SEVERITY[grade] ?? -1;
}

function hasExplicitlyCleanLogbookBounce(entry: Partial<LandingEntry>): boolean {
  const rawCount: unknown = entry.bounceCount;
  const hasCount = rawCount !== null
    && rawCount !== undefined
    && rawCount !== ''
    && Number.isFinite(Number(rawCount));
  const bounceGrade = typeof entry.bounceGrade === 'string' ? entry.bounceGrade.trim() : '';
  if (!hasCount && !bounceGrade) return false;
  const normalizedCount = hasCount ? Math.max(0, Math.round(Number(rawCount))) : 0;
  return normalizedCount === 0 && (!bounceGrade || bounceGrade.toLowerCase() === 'clean');
}

/**
 * PERFECT requires the touchdown to sit in the Ideal band of the distance
 * scorer, which the recorded distance grade carries. Entries recorded before
 * a distance grade existed fall back to the first 1,000 ft.
 */
function isVerifiedPerfectLogbookEntry(entry: Partial<LandingEntry>): boolean {
  const touchdownDistanceFt = Number(entry.touchdownDistanceFt);
  const distanceGrade = typeof entry.touchdownDistanceGrade === 'string'
    ? entry.touchdownDistanceGrade.trim()
    : '';
  const idealPlacement = distanceGrade
    ? distanceGrade === 'Outstanding'
    : touchdownDistanceFt <= 1000;
  return entry.gateStable === true
    && entry.touchdownDistanceFt !== null
    && entry.touchdownDistanceFt !== undefined
    && Number.isFinite(touchdownDistanceFt)
    && touchdownDistanceFt >= 0
    && idealPlacement
    && hasExplicitlyCleanLogbookBounce(entry);
}

function logbookOutcomeGrade(entry: Partial<LandingEntry>): string | null {
  if (entry.runwayExcursion === true) return 'RUNWAY EXCURSION';
  const touchdownGrade = entry.shortLanding === true
    ? 'Short Landing'
    : (typeof entry.touchdownDistanceGrade === 'string' && entry.touchdownDistanceGrade.trim()
      ? entry.touchdownDistanceGrade.trim()
      : null);
  const hasKnownInvalidRate = entry.vsFpm !== null
    && entry.vsFpm !== undefined
    && !isDescendingLandingRate(entry.vsFpm);
  const vsGrade = !hasKnownInvalidRate && typeof entry.grade === 'string' && entry.grade.trim()
    ? entry.grade.trim()
    : null;
  const touchdownSeverity = logbookGradeSeverity(touchdownGrade);
  const vsSeverity = logbookGradeSeverity(vsGrade);
  const outcomeGrade = touchdownSeverity > vsSeverity ? touchdownGrade : (vsGrade || touchdownGrade);
  return outcomeGrade?.toUpperCase() === 'PERFECT' && !isVerifiedPerfectLogbookEntry(entry)
    ? 'SMOOTH'
    : outcomeGrade;
}

function nestedAssistValue(source: GenericRecord, key: string): unknown {
  const assists = source.assists;
  return assists && typeof assists === 'object' ? assists[key] : undefined;
}

function buildAssistSummary(source: GenericRecord): GenericRecord | null {
  const summary = {
    unlimitedFuel: toBool(source.assist_unlimited_fuel ?? nestedAssistValue(source, 'unlimitedFuel')),
    landingAssist: toBool(source.assist_landing_enabled ?? nestedAssistValue(source, 'landingAssist')),
    takeoffAssist: toBool(source.assist_takeoff_enabled ?? nestedAssistValue(source, 'takeoffAssist')),
    aiControls: toBool(source.assist_ai_controls ?? nestedAssistValue(source, 'aiControls')),
    aiAutotrim: toBool(source.assist_ai_autotrim ?? nestedAssistValue(source, 'aiAutotrim')),
    aiDelegated: toBool(source.assist_ai_delegated ?? nestedAssistValue(source, 'aiDelegated')),
    aiAntistall: toNum(source.assist_ai_antistall_state ?? nestedAssistValue(source, 'aiAntistall')),
    aiAntistallActive: toBool(source.assist_ai_antistall_active ?? nestedAssistValue(source, 'aiAntistallActive')),
    realismPercent: toNum(source.assist_realism_pct ?? nestedAssistValue(source, 'realismPercent')),
    fullRealism: toBool(source.assist_full_realism ?? nestedAssistValue(source, 'fullRealism')),
    slewActive: toBool(source.assist_slew_active ?? nestedAssistValue(source, 'slewActive')),
    anyAssistActive: toBool(source.assist_any_active ?? nestedAssistValue(source, 'anyAssistActive')),
  };
  return Object.values(summary).some((value) => value !== null) ? summary : null;
}

function linearSlope(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((value): value is number => value !== null && value !== undefined && Number.isFinite(value));
  const length = valid.length;
  if (length < 3) return null;
  const xMean = (length - 1) / 2;
  const yMean = valid.reduce((left, right) => left + right, 0) / length;
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < length; index += 1) {
    numerator += (index - xMean) * (valid[index] - yMean);
    denominator += (index - xMean) * (index - xMean);
  }
  const raw = numerator / denominator;
  // Express the fitted slope across the full window so sample count does not change the label.
  const windowChange = raw * (length - 1);
  const magnitude = Math.abs(yMean);
  return magnitude > 0.001 ? windowChange / magnitude : windowChange;
}

function linearTrend(values: Array<number | null | undefined>): 'improving' | 'regressing' | 'stable' | null {
  const slope = linearSlope(values);
  if (slope === null) return null;
  const threshold = 0.03;
  return slope > threshold ? 'improving' : slope < -threshold ? 'regressing' : 'stable';
}

function averageRounded(values: Array<number | null | undefined>): number | null {
  const finite = values.filter((value): value is number => Number.isFinite(value));
  if (finite.length === 0) return null;
  return Math.round(finite.reduce((sum, value) => sum + value, 0) / finite.length);
}

function resolveLandingEntryStabilityVerdict(entry: Partial<LandingEntry>): string {
  if (
    entry.stabilityVerdict === 'stable'
    || entry.stabilityVerdict === 'marginal'
    || entry.stabilityVerdict === 'unstable'
    || entry.stabilityVerdict === 'no_verdict'
  ) return entry.stabilityVerdict;
  return classifyApproachStability({
    score: entry.stabilityScore,
    gateStable: entry.gateStable,
    gateFailures: entry.stabilityGateFailures,
    breakdown: entry.stabilityBreakdown,
  });
}

function computeGroupTrendRows(
  entries: LandingEntry[],
  getKey: (entry: LandingEntry) => string | null,
  getLabel: (entry: LandingEntry) => string | null,
  limit = 5,
): GroupTrendSummary[] {
  const groups = new Map<string, LandingEntry[]>();
  const labels = new Map<string, string>();

  for (const entry of entries) {
    const key = getKey(entry);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(entry);
    if (!labels.has(key)) labels.set(key, getLabel(entry) || key);
  }

  return [...groups.entries()]
    .map(([key, groupEntries]) => {
      const chronological = groupEntries
        .slice()
        .sort((left, right) => (left.timestampMs ?? 0) - (right.timestampMs ?? 0));
      const verdictValues = groupEntries
        .map(resolveLandingEntryStabilityVerdict)
        .filter((verdict) => verdict !== 'no_verdict');
      const stableCount = verdictValues.filter((verdict) => verdict === 'stable').length;
      const marginalCount = verdictValues.filter((verdict) => verdict === 'marginal').length;
      const latestTimestampMs = groupEntries.reduce((latest, entry) => (
        Number.isFinite(entry.timestampMs) ? Math.max(latest, entry.timestampMs) : latest
      ), Number.NEGATIVE_INFINITY);

      return {
        key,
        label: labels.get(key) || key,
        count: groupEntries.length,
        avgVsFpm: averageRounded(groupEntries.map((entry) => descendingLandingRateOrNull(entry.vsFpm))),
        avgStabilityScore: averageRounded(groupEntries.map((entry) => entry.stabilityScore)),
        stableRatePct: verdictValues.length > 0 ? Math.round((stableCount / verdictValues.length) * 100) : null,
        marginalRatePct: verdictValues.length > 0 ? Math.round((marginalCount / verdictValues.length) * 100) : null,
        trendVs: linearTrend(chronological.map((entry) => descendingLandingRateOrNull(entry.vsFpm))),
        trendStability: linearTrend(chronological.map((entry) => entry.stabilityScore)),
        latestTimestampMs: Number.isFinite(latestTimestampMs) ? latestTimestampMs : null,
      };
    })
    .sort((left, right) => {
      if (right.count !== left.count) return right.count - left.count;
      return (right.latestTimestampMs ?? 0) - (left.latestTimestampMs ?? 0);
    })
    .slice(0, limit);
}

function parseLandingsFromContent<T extends string | Buffer>(
  content: T,
  filePath: string,
  parseCsvLine: (line: string, options?: { trimValues?: boolean }) => string[],
  gradeLandingForRecordedProfile: (vsFpm: number, profileId: unknown) => GenericRecord | null,
  splitCsvLines: (content: T, options?: { trimAndDropEmpty?: boolean }) => Iterable<string>,
  gradeLandingForImpactProfile: (vsFpm: number, profileId: unknown) => GenericRecord | null
    = gradeLandingForRecordedProfile,
  takeoffs?: TakeoffLogEntry[],
): LandingEntry[] {
  const lines = splitCsvLines(content, { trimAndDropEmpty: true })[Symbol.iterator]();
  const header = lines.next();
  let next = lines.next();
  if (header.done || next.done) return [];

  const headers = (header.value as string).split(',').map((field) => field.trim());
  const recordTypeIndex = headers.indexOf('record_type');
  if (recordTypeIndex === -1) {
    throw new Error('Logbook CSV is missing the record_type column');
  }

  const landings: LandingEntry[] = [];
  const compactDefaults: GenericRecord = {};
  const bounceState = createHistoryBounceState();
  const recording: { bundleName: string; recordingSessionId?: string; flightId?: string; rowIndex?: number } = {
    bundleName: getBundleFromCsvPath(filePath)?.bundleName || path.basename(filePath),
  };

  for (let index = 1; !next.done; index += 1, next = lines.next()) {
    const line = next.value;
    const values = parseCsvLine(line, { trimValues: true });
    if (!values) {
      throw new Error(`Logbook CSV row ${index + 1} could not be parsed`);
    }
    const rowWidthError = getCsvRowWidthError(headers, values, index + 1);
    if (rowWidthError) {
      throw new Error(rowWidthError);
    }

    const row: GenericRecord = {};
    for (let valueIndex = 0; valueIndex < headers.length && valueIndex < values.length; valueIndex += 1) {
      const value = values[valueIndex];
      if (value === '' || value === undefined) {
        row[headers[valueIndex]] = null;
        continue;
      }
      if (isTextCsvColumn(headers[valueIndex])) {
        row[headers[valueIndex]] = value;
        continue;
      }
      if (value === 'true') {
        row[headers[valueIndex]] = true;
        continue;
      }
      if (value === 'false') {
        row[headers[valueIndex]] = false;
        continue;
      }
      const numeric = Number(value);
      row[headers[valueIndex]] = !Number.isNaN(numeric) && value.trim() !== '' ? numeric : value;
    }

    for (const column of COMPACT_REPEAT_COLUMNS) {
      const value = row[column];
      if (value !== null && value !== undefined && value !== '') {
        compactDefaults[column] = value;
      } else if (compactDefaults[column] !== null && compactDefaults[column] !== undefined && compactDefaults[column] !== '') {
        row[column] = compactDefaults[column];
      }
    }

    const headlineGradeFromVs = (landingVsFpm: number): string | null => toText(
      gradeLandingForRecordedProfile(landingVsFpm, row.aircraft_profile_id)?.grade,
    );
    const impactGradeFromVs = (landingVsFpm: number): string | null => toText(
      gradeLandingForImpactProfile(landingVsFpm, row.aircraft_profile_id)?.grade,
    );

    const recordType = toText(row.record_type) || values[recordTypeIndex];
    if (recordType === 'RECORDING_MANIFEST') {
      recording.recordingSessionId = toText(row.recording_session_id) || undefined;
      recording.flightId = toText(row.flight_id) || undefined;
    }
    if (recordType === 'TAKEOFF' && takeoffs) {
      const takeoff = extractRecordedTakeoff(row, { ...recording, rowIndex: index - 1 });
      if (takeoff) takeoffs.push(takeoff);
      continue;
    }
    if (recordType === 'SAMPLE') {
      observeHistoryBounceSample(bounceState, row, impactGradeFromVs);
      continue;
    }
    if (recordType !== 'LANDING') continue;

    const recoveredBounceCount = consumeHistoryBounceCount(bounceState);
    const headline = resolveLandingRateHeadline(row, headlineGradeFromVs);
    const vsFpm = headline.vsFpm;
    const grade = headline.grade;
    const persistedBounceCount = toNum(row.bounce_count);
    const bounceCount = persistedBounceCount ?? (recoveredBounceCount > 0 ? recoveredBounceCount : null);
    const bounceCountSource = persistedBounceCount !== null
      ? 'recorded'
      : (recoveredBounceCount > 0 ? 'reconstructed' : 'unavailable');

    const stability = buildStabilityResult(row);

    const timestampMs = typeof row.ts === 'number' ? row.ts : null;
    const timestamp =
      typeof row.timestamp_utc === 'string' && row.timestamp_utc
        ? row.timestamp_utc
        : (timestampMs !== null ? new Date(timestampMs).toISOString() : null);

    landings.push({
      id: `${getBundleFromCsvPath(filePath)?.bundleName || path.basename(filePath)}-${index}`,
      timestamp: timestamp || new Date().toISOString(),
      timestampMs: timestampMs ?? 0,
      aircraft: typeof row.aircraft === 'string' && row.aircraft.trim() ? row.aircraft.trim() : null,
      aircraftProfileId: toText(row.aircraft_profile_id),
      assists: buildAssistSummary(row),
      icao: typeof row.icao === 'string' && row.icao.trim() ? row.icao.trim() : null,
      runway: toText(row.runway),
      approachType:
        typeof row.approach_type === 'string' && row.approach_type.trim() ? row.approach_type.trim() : null,
      vsFpm,
      grade,
      landingKey: landingKeyFromSampleIndex(row.sample_index),
      recordedGrade: grade,
      gradeSource: 'recorded',
      analysisRescore: null,
      landingRateContext: parseBreakdownObject(row.landing_rate_context),
      gforce: typeof row.g_force === 'number' ? row.g_force : null,
      iasKts: typeof row.ias_kts === 'number' ? row.ias_kts : null,
      xwindKts: typeof row.xwind_kts === 'number' ? row.xwind_kts : null,
      gsKts: typeof row.gs_kts === 'number' ? row.gs_kts : null,
      pitchDeg: normalizeLandingAttitudeDeg(row, row.pitch_deg),
      bankDeg: normalizeLandingAttitudeDeg(row, row.bank_deg),
      windSpeedKts: typeof row.wind_speed_kts === 'number' ? row.wind_speed_kts : null,
      windDirDeg: typeof row.wind_dir_deg === 'number' ? row.wind_dir_deg : null,
      touchdownDistanceFt: typeof row.touchdown_distance_ft === 'number' ? row.touchdown_distance_ft : null,
      touchdownDistanceGrade:
        typeof row.touchdown_distance_grade === 'string' && row.touchdown_distance_grade.trim()
          ? row.touchdown_distance_grade.trim()
          : null,
      touchdownDistanceScore:
        typeof row.touchdown_distance_score === 'number' ? row.touchdown_distance_score : null,
      tdzEndFt: typeof row.touchdown_zone_end_ft === 'number' ? row.touchdown_zone_end_ft : null,
      lateralOffsetFt: typeof row.lateral_offset_ft === 'number' ? row.lateral_offset_ft : null,
      lateralOffsetGrade:
        typeof row.lateral_offset_grade === 'string' && row.lateral_offset_grade.trim()
          ? row.lateral_offset_grade.trim()
          : null,
      lateralOffsetScore: typeof row.lateral_offset_score === 'number' ? row.lateral_offset_score : null,
      lateralOffsetSide:
        typeof row.lateral_offset_side === 'string' && row.lateral_offset_side.trim()
          ? row.lateral_offset_side.trim()
          : null,
      stabilityScore: stability.score,
      stabilityVerdict: stability.verdict,
      stabilityGateFailures: stability.gateFailures,
      stabilityBreakdown: stability.breakdown,
      stabilityContext: parseBreakdownObject(row.ultimate_stability_context),
      gateStable: stability.gateStable,
      bounceCount,
      bounceCountSource,
      bounceGrade: typeof row.bounce_grade === 'string' && row.bounce_grade.trim() ? row.bounce_grade.trim() : null,
      runwayExcursion: toBool(row.runway_excursion) === true
        || isLegacyRunwayExcursionGrade(row.grade),
      rolloutAnalysis: parseBreakdownObject(row.rollout_analysis),
      shortLanding: toBool(row.short_landing) ?? false,
      runwayCondition:
        typeof row.runway_condition === 'string' && row.runway_condition.trim() ? row.runway_condition.trim() : null,
      runwayConditionSource:
        typeof row.runway_condition_source === 'string' && row.runway_condition_source.trim()
          ? row.runway_condition_source.trim()
          : null,
      runwayConditionConfident: toBool(row.runway_condition_confident),
      runwayGeometrySource:
        typeof row.runway_geometry_source === 'string' && row.runway_geometry_source.trim()
          ? row.runway_geometry_source.trim()
          : null,
      runwayGeometryProviderChain:
        typeof row.runway_geometry_provider_chain === 'string' && row.runway_geometry_provider_chain.trim()
          ? row.runway_geometry_provider_chain.trim()
          : null,
      runwayGeometryFallbackReason:
        typeof row.runway_geometry_fallback_reason === 'string' && row.runway_geometry_fallback_reason.trim()
          ? row.runway_geometry_fallback_reason.trim()
          : null,
      runwayGeometryDiagnostics: parseBreakdownObject(row.runway_geometry_diagnostics),
      runwayHeadingTrueDeg: typeof row.runway_heading_true_deg === 'number' ? row.runway_heading_true_deg : null,
      runwayLengthFt: typeof row.runway_length_ft === 'number' ? row.runway_length_ft : null,
      runwayPhysicalLengthFt:
        typeof row.runway_physical_length_ft === 'number' ? row.runway_physical_length_ft : null,
      runwayThresholdLat: typeof row.runway_threshold_lat === 'number' ? row.runway_threshold_lat : null,
      runwayThresholdLon: typeof row.runway_threshold_lon === 'number' ? row.runway_threshold_lon : null,
      runwayPhysicalThresholdLat:
        typeof row.runway_physical_threshold_lat === 'number' ? row.runway_physical_threshold_lat : null,
      runwayPhysicalThresholdLon:
        typeof row.runway_physical_threshold_lon === 'number' ? row.runway_physical_threshold_lon : null,
      runwayDisplacedThresholdFt:
        typeof row.runway_displaced_threshold_ft === 'number' ? row.runway_displaced_threshold_ft : null,
      runwayWidthFt: typeof row.runway_width_ft === 'number' ? row.runway_width_ft : null,
      surfaceName: typeof row.surface_name === 'string' && row.surface_name.trim() ? row.surface_name.trim() : null,
    });
  }

  return landings;
}

function listLogbookCsvFiles(options: CsvLogbookListOptions = {}): CsvFileIdentity[] {
  const { resolveFlightLogsDir } = require('../utils/flight-logs-dir.js') as {
    resolveFlightLogsDir: () => string;
  };

  const logsDir = resolveFlightLogsDir();
  if (!fs.existsSync(logsDir)) return [];
  const allowedPaths = Array.isArray(options.allowedCsvPaths)
    ? new Set(options.allowedCsvPaths
        .filter((filePath): filePath is string => typeof filePath === 'string' && filePath.length > 0)
        .map(normalizeCachePath))
    : null;

  try {
    return listBundleCsvPaths(logsDir)
      .filter((filePath) => (
        allowedPaths ? allowedPaths.has(normalizeCachePath(filePath)) : true
      ))
      .map((filePath) => {
        const stat = fs.lstatSync(filePath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          throw new Error('Logbook CSV is not a regular file');
        }
        if (stat.size > MAX_LOGBOOK_CSV_BYTES) return null;
        const bundle = inspectCsvBundleForCatalogSync(filePath);
        if (!bundle.allowed) return null;
        return {
          filePath,
          mtimeMs: stat.mtimeMs,
          sizeBytes: stat.size,
          bundleStatusRequired: bundle.required,
          ...(bundle.recordingSessionId ? { recordingSessionId: bundle.recordingSessionId } : {}),
          ...(bundle.recordingFlightId ? { recordingFlightId: bundle.recordingFlightId } : {}),
          ...(Number.isSafeInteger(bundle.catalogRevision)
            ? {
                bundleCatalogRevision: bundle.catalogRevision,
                bundleSizeBytes: bundle.bundleSizeBytes,
              }
            : {}),
        };
      })
      .filter((entry): entry is CsvFileIdentity => Boolean(entry))
      .sort((left, right) => right.mtimeMs - left.mtimeMs);
  } catch (error) {
    // An empty array is a valid, authoritative result only when the directory
    // is genuinely empty. Converting an I/O failure into [] lets downstream
    // reconciliation prune healthy SQLite rows as though every flight had
    // been deleted.
    throw new Error(
      `Flight history catalog scan failed: ${error instanceof Error ? error.message : String(error || 'unknown error')}`,
      { cause: error },
    );
  }
}

function materializeFlightAnalysisLandings(
  timeline: GenericRecord | null | undefined,
  recordedEntries: LandingEntry[],
): { success: true; landings: LandingEntry[] } | { success: false; error: string } {
  const landingEvents = Array.isArray(timeline?.events)
    ? timeline.events.filter((event) => event?.type === 'landing')
    : [];
  const eventByKey = new Map<string, GenericRecord>();
  for (const event of landingEvents) {
    const landingKey = typeof event?.landingKey === 'string' && /^(0|[1-9]\d*)$/.test(event.landingKey)
      ? event.landingKey
      : null;
    if (!landingKey) {
      return { success: false, error: 'A landing has no durable recording key.' };
    }
    if (eventByKey.has(landingKey)) {
      return { success: false, error: 'A landing recording key is duplicated.' };
    }
    eventByKey.set(landingKey, event);
  }

  if (eventByKey.size !== recordedEntries.length) {
    return { success: false, error: 'The rescored Timeline does not match every recorded landing.' };
  }

  const landings: LandingEntry[] = [];
  for (const entry of recordedEntries) {
    const event = entry.landingKey ? eventByKey.get(entry.landingKey) : null;
    if (!event) {
      return { success: false, error: 'A recorded landing could not be matched to its rescored analysis.' };
    }
    const touchdownDistance = event.touchdownDistance && typeof event.touchdownDistance === 'object'
      ? event.touchdownDistance
      : {};
    const stability = event.ultimateStability && typeof event.ultimateStability === 'object'
      ? event.ultimateStability
      : {};
    const gateFailures = Array.isArray(stability.gateFailures)
      ? stability.gateFailures.filter((value) => typeof value === 'string')
      : [];
    landings.push({
      ...entry,
      grade: toText(event.grade),
      recordedGrade: entry.recordedGrade ?? entry.grade,
      gradeSource: 'applied-rescore',
      landingRateContext: parseBreakdownObject(event.landingRateContext),
      touchdownDistanceFt: toNum(touchdownDistance.distanceFt),
      touchdownDistanceGrade: toText(touchdownDistance.grade),
      touchdownDistanceScore: toNum(touchdownDistance.score),
      touchdownDistanceZone: toText(touchdownDistance.zone),
      tdzEndFt: toNum(touchdownDistance.tdzEndFt),
      lateralOffsetFt: toNum(touchdownDistance.lateralOffsetFt),
      lateralOffsetGrade: toText(touchdownDistance.lateralOffsetGrade),
      lateralOffsetScore: toNum(touchdownDistance.lateralOffsetScore),
      lateralOffsetSide: toText(touchdownDistance.lateralOffsetSide),
      bounceCount: toNum(touchdownDistance.bounceCount ?? event.bounceCount),
      bounceGrade: toText(touchdownDistance.bounceGrade),
      bounceScore: toNum(touchdownDistance.bounceScore),
      stabilityScore: toNum(stability.score),
      stabilityVerdict:
        stability.verdict === 'stable'
        || stability.verdict === 'marginal'
        || stability.verdict === 'unstable'
        || stability.verdict === 'no_verdict'
          ? stability.verdict
          : classifyApproachStability({
            score: stability.score,
            gateStable: stability.gateStable,
            gateFailures,
            breakdown: stability.breakdown,
          }),
      stabilityGateFailures: gateFailures,
      stabilityBreakdown: parseBreakdownObject(stability.breakdown),
      stabilityContext: parseBreakdownObject(stability.scoringContext),
      gateStable: toBool(stability.gateStable),
      runwayExcursion: toBool(event.runwayExcursion),
      // Preserve unknown geometry just as Timeline does. Replacing null with
      // false makes the two saved projections disagree and blocks rescore.
      shortLanding: toBool(event.shortLanding ?? touchdownDistance.shortLanding),
      rolloutAnalysis: parseBreakdownObject(event.rolloutAnalysis),
      analysisRescore: {
        applied: true,
        scope: 'full-landing-analysis',
      },
    });
  }
  return { success: true, landings };
}

function applySavedFlightAnalysis(
  filePath: string,
  entries: LandingEntry[],
): LandingEntry[] {
  const read = readFlightAnalysisRescoreSidecar(filePath);
  const savedLandings = read.valid && Array.isArray(read.document?.landings)
    ? read.document.landings
    : null;
  if (!savedLandings) return entries;
  return savedLandings.map((entry) => ({ ...entry })) as LandingEntry[];
}

async function getFlightRecordsFromCsvFile(filePath: string, options: CsvFileReadOptions = {}): Promise<FlightRecords> {
  const { parseCsvLine, iterateCsvLines } = require('../utils/csv.js') as {
    parseCsvLine: (line: string, options?: { trimValues?: boolean }) => string[];
    iterateCsvLines: (content: Buffer, options?: { trimAndDropEmpty?: boolean }) => Iterable<string>;
  };
  const { gradeLandingForProfile, gradeLandingForRecordedProfile } = require('./landing.js') as {
    gradeLandingForProfile: (vsFpm: number, profileId: unknown) => GenericRecord | null;
    gradeLandingForRecordedProfile: (vsFpm: number, profileId: unknown) => GenericRecord | null;
  };

  let fileHandle: import('fs/promises').FileHandle | null = null;
  try {
    const before = fs.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_LOGBOOK_CSV_BYTES) return { landings: [], takeoffs: [] };
    fileHandle = await fs.promises.open(filePath, 'r');
    const stat = await fileHandle.stat();
    const after = fs.lstatSync(filePath);
    if (
      !stat.isFile()
      || !after.isFile()
      || after.isSymbolicLink()
      || stat.dev !== before.dev
      || stat.ino !== before.ino
      || after.dev !== before.dev
      || after.ino !== before.ino
      || stat.size > MAX_LOGBOOK_CSV_BYTES
    ) return { landings: [], takeoffs: [] };
    const mtimeMs = Number.isFinite(Number(options.mtimeMs)) ? Number(options.mtimeMs) : stat.mtimeMs;
    const cacheKey = normalizeCachePath(filePath);
    const cached = landingsFileCache.get(cacheKey);
    if (!options.bypassCache && !options.ignoreAnalysisRescore && canReuseLandingCache(cached, filePath, mtimeMs, stat.size)) {
      return deserialize(cached.records) as FlightRecords;
    }

    // Verify and parse the same bytes from the pinned file. Size the allocation
    // from the checked snapshot even if the recorder appends during the read.
    const fileBuffer = Buffer.allocUnsafe(stat.size);
    for (let offset = 0; offset < fileBuffer.length;) {
      const length = Math.min(1024 * 1024, fileBuffer.length - offset);
      const { bytesRead } = await fileHandle.read(fileBuffer, offset, length, offset);
      if (!bytesRead) throw new Error('Logbook CSV changed while being read');
      offset += bytesRead;
    }
    const completion = await verifyRecordingBundleStatusWithCsvBuffer(filePath, fileBuffer);
    if (completion.required && !completion.healthy) {
      landingsFileCache.delete(cacheKey);
      return { landings: [], takeoffs: [] };
    }
    const bundleFingerprint = completion.strictBundle ? getBundleFingerprint(filePath) : null;
    if (completion.strictBundle && bundleFingerprint === null) {
      landingsFileCache.delete(cacheKey);
      return { landings: [], takeoffs: [] };
    }
    const takeoffs: TakeoffLogEntry[] = [];
    const recordedLandings = parseLandingsFromContent(
      fileBuffer,
      filePath,
      parseCsvLine,
      gradeLandingForRecordedProfile,
      iterateCsvLines,
      gradeLandingForProfile,
      takeoffs,
    );
    const fileLandings = options.ignoreAnalysisRescore
      ? recordedLandings
      : applySavedFlightAnalysis(filePath, recordedLandings);
    if (!options.ignoreAnalysisRescore) {
      cacheFlightRecords(cacheKey, { landings: fileLandings, takeoffs }, {
        mtimeMs,
        sizeBytes: stat.size,
        strictBundle: completion.strictBundle,
        bundleFingerprint,
      });
    }
    return { landings: fileLandings.slice(), takeoffs: takeoffs.slice() };
  } finally {
    try { await fileHandle?.close(); } catch {}
  }
}

async function getLandingsFromCsvFile(filePath: string, options: CsvFileReadOptions = {}): Promise<LandingEntry[]> {
  return (await getFlightRecordsFromCsvFile(filePath, options)).landings;
}

async function getFlightRecordsFromCSVs(options: CsvLogbookOptions = {}): Promise<FlightRecords> {
  const bypassCachePaths = new Set(
    Array.isArray(options.bypassCachePaths)
      ? options.bypassCachePaths
        .filter((filePath): filePath is string => typeof filePath === 'string' && filePath.length > 0)
        .map(normalizeCachePath)
      : [],
  );

  const csvFiles = listLogbookCsvFiles({ allowedCsvPaths: options.allowedCsvPaths });
  const allLandings: LandingEntry[] = [];
  const allTakeoffs: TakeoffLogEntry[] = [];
  const misses: Array<{ filePath: string; mtimeMs: number }> = [];
  const csvFilePaths = csvFiles.map(({ filePath }) => filePath);
  pruneStaleLandingsFileCache(csvFilePaths);

  for (const { filePath, mtimeMs, sizeBytes } of csvFiles) {
    const cacheKey = normalizeCachePath(filePath);
    const cached = landingsFileCache.get(cacheKey);
    const shouldBypassCache = bypassCachePaths.has(cacheKey);
    if (!shouldBypassCache && canReuseLandingCache(cached, filePath, mtimeMs, sizeBytes)) {
      const records = deserialize(cached.records) as FlightRecords;
      allLandings.push(...records.landings);
      allTakeoffs.push(...records.takeoffs);
    } else {
      misses.push({ filePath, mtimeMs });
    }
  }

  if (misses.length > 0) {
    let nextMissIndex = 0;
    const workerCount = Math.min(LOGBOOK_CSV_READ_CONCURRENCY, misses.length);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        const missIndex = nextMissIndex++;
        if (missIndex >= misses.length) return;
        const { filePath, mtimeMs } = misses[missIndex];
        try {
          const records = await getFlightRecordsFromCsvFile(filePath, { bypassCache: true, mtimeMs });
          allLandings.push(...records.landings);
          allTakeoffs.push(...records.takeoffs);
        } catch {
          landingsFileCache.delete(normalizeCachePath(filePath));
        }
      }
    });
    await Promise.all(workers);
  }

  allLandings.sort((left, right) => (right.timestampMs ?? 0) - (left.timestampMs ?? 0));
  allTakeoffs.sort((left, right) => (right.timestampMs ?? 0) - (left.timestampMs ?? 0));
  return { landings: allLandings, takeoffs: allTakeoffs };
}

async function getLandingsFromCSVs(options: CsvLogbookOptions = {}): Promise<LandingEntry[]> {
  return (await getFlightRecordsFromCSVs(options)).landings;
}

function computeStatsFromEntries(entries: LandingEntry[]): GenericRecord {
  if (!entries || entries.length === 0) {
    return {
      total: 0,
      grades: {},
      outcomeGrades: {},
      longLandingCount: 0,
      avgVsFpm: null,
      bestVsFpm: null,
      airports: 0,
      aircraft: 0,
      trends: { aircraft: [], airports: [], runways: [] },
    };
  }

  const grades: Record<string, number> = {};
  const outcomeGrades: Record<string, number> = {};
  let longLandingCount = 0;
  let vsSum = 0;
  let vsCount = 0;
  let bestVs = -Infinity;
  const airports = new Set<string>();
  const aircraftSet = new Set<string>();

  for (const entry of entries) {
    const landingRate = descendingLandingRateOrNull(entry.vsFpm);
    const hasKnownInvalidRate = entry.vsFpm !== null
      && entry.vsFpm !== undefined
      && landingRate === null;
    if (!hasKnownInvalidRate && entry.grade) grades[entry.grade] = (grades[entry.grade] || 0) + 1;
    const outcomeGrade = logbookOutcomeGrade(entry);
    if (outcomeGrade) outcomeGrades[outcomeGrade] = (outcomeGrades[outcomeGrade] || 0) + 1;
    if (entry.touchdownDistanceGrade === 'Long Landing' || outcomeGrade === 'Long Landing') {
      longLandingCount += 1;
    }
    if (landingRate !== null) {
      vsSum += landingRate;
      vsCount += 1;
      if (landingRate > bestVs) bestVs = landingRate;
    }
    if (entry.icao) airports.add(entry.icao);
    if (entry.aircraft) aircraftSet.add(entry.aircraft);
  }

  const groupedTrends = {
    aircraft: computeGroupTrendRows(
      entries,
      (entry) => entry.aircraft || null,
      (entry) => entry.aircraft || null,
    ),
    airports: computeGroupTrendRows(
      entries,
      (entry) => entry.icao || null,
      (entry) => entry.icao || null,
    ),
    runways: computeGroupTrendRows(
      entries,
      (entry) => (entry.icao && entry.runway ? `${entry.icao}:${entry.runway}` : null),
      (entry) => (entry.icao && entry.runway ? `${entry.icao} ${entry.runway}` : null),
    ),
  };

  return {
    total: entries.length,
    grades,
    outcomeGrades,
    longLandingCount,
    avgVsFpm: vsCount > 0 ? Math.round(vsSum / vsCount) : null,
    bestVsFpm: Number.isFinite(bestVs) ? Math.round(bestVs) : null,
    airports: airports.size,
    aircraft: aircraftSet.size,
    trends: groupedTrends,
  };
}

const flightLogbookApi = {
  getFlightRecordsFromCsvFile,
  getFlightRecordsFromCSVs,
  computeStatsFromEntries,
  getLandingsFromCsvFile,
  getLandingsFromCSVs,
  listLogbookCsvFiles,
  logbookOutcomeGrade,
  materializeFlightAnalysisLandings,
  parseLandingsFromContent,
};

module.exports = flightLogbookApi;

export {};
