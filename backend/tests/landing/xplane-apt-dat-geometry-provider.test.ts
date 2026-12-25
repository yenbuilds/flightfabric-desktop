'use strict';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { createXplaneAptDatGeometryProvider } from '../../landing/xplane-apt-dat-geometry-provider';

// Seattle's three parallel runways are 11,901, 9,426 and 8,500 ft long and 150 ft wide.
// The endpoints, blast pads and other scenery fields below are synthetic apt.dat 1200 data.
// https://www.faa.gov/sites/faa.gov/files/airports/planning_capacity/profiles/SEA-Airport-Capacity-Profile-2018.pdf
const KSEA_16L_ENDS = '16L 47.46400 -122.30800 0 90 3 0 0 0 34R 47.43138 -122.30825 0 120 3 0 0 0';
const KSEA_ROWS = [
  '1 432 0 0 KSEA Seattle Tacoma Intl',
  '1302 city Seattle',
  '1302 country USA',
  '1302 region_code K1',
  '1302 datum_lat 47.450012345',
  '1302 datum_lon -122.312034567',
  '1302 faa_code SEA',
  '1302 iata_code SEA',
  '1302 icao_code KSEA',
  `100 45.72 51 0 0.25 0 2 1 ${KSEA_16L_ENDS}`,
  '100 45.72 50 0 0.25 0 2 1 16C 47.46400 -122.31100 0 0 3 0 0 0 34C 47.43816 -122.31120 0 0 3 0 0 0',
  '100 45.72 2 0 0.25 0 2 1 16R 47.46400 -122.31800 0 0 3 0 0 0 34L 47.44070 -122.31818 0 0 3 0 0 0',
  '14 47.4560 -122.3020 245 0',
];

// A displaced-threshold fixture: a 2500 m asphalt runway 09/27 near Barra with a
// 300 m displaced threshold on 09 (synthetic geometry, labelled as such).
const TEST_FIELD_ROWS = [
  '1      6 0 0 XTST Test Field',
  '1302 icao_code XTST',
  '100 45.00 1 0 0.25 0 2 1 09 57.0200000 -7.4600000 300.00 0.00 1 0 0 0 27 57.0200000 -7.4188000 0.00 0.00 1 0 0 0',
];

const HELIPORT_ROWS = [
  '17      0 0 0 XHEL [H] Test Heliport',
  '1302 icao_code XHEL',
  '102 H1 57.1 -7.5 0 20 20 1 0 0 0 0',
];

function aptDat(rows: string[]): string {
  return ['A', '1200 FlightFabric test scenery', '', ...rows, '', '99', ''].join('\r\n');
}

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-xplane-apt-'));
  fs.mkdirSync(path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Custom Scenery'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat'),
    aptDat([...KSEA_ROWS, ...HELIPORT_ROWS, ...TEST_FIELD_ROWS]),
  );
  return root;
}

function addCustomPack(root: string, name: string, rows: string[]): void {
  const dir = path.join(root, 'Custom Scenery', name, 'Earth nav data');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'apt.dat'), aptDat(rows));
}

function writeSceneryPacks(root: string, lines: string[]): void {
  fs.writeFileSync(
    path.join(root, 'Custom Scenery', 'scenery_packs.ini'),
    ['I', '1000 Version', 'SCENERY', '', ...lines, ''].join('\r\n'),
  );
}

const silentLogger = { log() {}, warn() {} };

test('runway geometry derives heading, length, width, displaced threshold and surface from the runway ends', async () => {
  const root = makeRoot();
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.isAvailable(), true);

  const rwy16L = provider.getRunway('KSEA', '16L');
  assert.ok(rwy16L);
  assert.equal(rwy16L.source, 'xplane-airports');
  assert.equal(rwy16L.icao, 'KSEA');
  assert.equal(rwy16L.airportName, 'Seattle Tacoma Intl');
  assert.equal(rwy16L.elevation_ft, 432);
  assert.equal(rwy16L.surface, 'concrete');
  assert.equal(rwy16L.oppositeRunway, '34R');
  // The synthetic endpoints yield about 180.3° true and the published runway length.
  assert.ok(Math.abs(rwy16L.lengthFt - 11901) < 60, `length ${rwy16L.lengthFt}`);
  assert.ok(Math.abs(provider.getRunway('KSEA', '16C').lengthFt - 9426) < 60);
  assert.ok(Math.abs(provider.getRunway('KSEA', '16R').lengthFt - 8500) < 60);
  assert.equal(rwy16L.widthFt, 150);
  assert.ok(Math.abs(rwy16L.headingTrueDeg - 180.3) < 0.5, `heading ${rwy16L.headingTrueDeg}`);
  assert.equal(rwy16L.displacedThresholdFt, 0);
  assert.deepEqual(rwy16L.threshold, rwy16L.physicalThreshold);
  assert.equal(rwy16L.threshold.lat, 47.464);

  const rwy34R = provider.getRunway('KSEA', '34R');
  assert.ok(Math.abs(rwy34R.headingTrueDeg - 0.3) < 0.5, `reciprocal heading ${rwy34R.headingTrueDeg}`);

  // Leading zeros are optional in lookups, as with the other geometry providers.
  const rwy09 = provider.getRunway('XTST', '09');
  assert.ok(rwy09);
  // The record keeps the published designator, as the OurAirports and MSFS records do.
  assert.equal(provider.getRunway('XTST', '9').runway, '09');
  assert.equal(rwy09.oppositeRunway, '27');
  assert.deepEqual(Object.keys(provider.getAirport('XTST').runways).sort(), ['09', '27']);
  assert.equal(rwy09.surface, 'asphalt');
  assert.equal(rwy09.displacedThresholdFt, Math.round(300 * 3.28084));
  // The landing threshold is moved 300 m along the runway heading (east), the pavement end is not.
  assert.ok(rwy09.threshold.lon > rwy09.physicalThreshold.lon + 0.004, 'threshold displaced east');
  assert.ok(Math.abs(rwy09.threshold.lat - 57.02) < 1e-4);
  assert.ok(Math.abs(rwy09.headingTrueDeg - 90) < 1.5, `heading ${rwy09.headingTrueDeg}`);
  // lengthFt is measured from the displaced threshold (the touchdown reference);
  // physicalLengthFt is the full 2500 m of pavement.
  assert.ok(Math.abs(rwy09.physicalLengthFt - 2500 * 3.28084) < 40, `physical length ${rwy09.physicalLengthFt}`);
  assert.ok(Math.abs(rwy09.lengthFt - 2200 * 3.28084) < 40, `length ${rwy09.lengthFt}`);
  assert.equal(rwy09.length_ft, rwy09.lengthFt);
  assert.equal(rwy09.physical_length_ft, rwy09.physicalLengthFt);
  const rwy27 = provider.getRunway('XTST', '27');
  assert.equal(rwy27.lengthFt, rwy27.physicalLengthFt, 'no displacement on the reciprocal end');

  const airport = provider.getAirport('ksea');
  assert.equal(airport.name, 'Seattle Tacoma Intl');
  assert.equal(airport.lat, 47.4500123);
  assert.equal(airport.lon, -122.3120346);
  assert.equal(rwy34R.blastpadFt, 394);
  assert.deepEqual(Object.keys(airport.runways).sort(), ['16C', '16L', '16R', '34C', '34L', '34R']);
  assert.equal(provider.getAirport('XHEL'), null, 'heliports are not indexed');
  fs.rmSync(root, { recursive: true, force: true });
});

test('findRunwayByPosition identifies the runway from a touchdown point and heading', async () => {
  const root = makeRoot();
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();

  // ~1,500 ft past the 16L threshold, heading south.
  const touchdown = provider.findRunwayByPosition(47.4597, -122.30795, 2, 181);
  assert.ok(touchdown && 'alongTrackFt' in touchdown);
  assert.equal(touchdown.runway, '16L');
  assert.ok(touchdown.alongTrackFt > 1200 && touchdown.alongTrackFt < 1800, `along ${touchdown.alongTrackFt}`);
  assert.ok(touchdown.crossTrackFt < 150, `cross ${touchdown.crossTrackFt}`);

  // Same point heading north belongs to the reciprocal 34R.
  assert.equal(provider.findRunwayByPosition(47.4597, -122.30795, 2, 1).runway, '34R');

  // The parallel 16R is ~2,500 ft west; a point on its centreline must not match 16L.
  assert.equal(provider.findRunwayByPosition(47.4597, -122.3179, 2, 180).runway, '16R');

  // Far away points return nothing instead of a distant airport.
  assert.equal(provider.findRunwayByPosition(48.5, -122.3, 2, 180), null);

  const nearby = provider.findNearbyAirport(47.455, -122.31, 5);
  assert.equal(nearby.icao, 'KSEA');
  assert.equal(nearby.source, 'xplane-airports');
  assert.equal(provider.findNearbyAirport(40, -100, 5), null);
  fs.rmSync(root, { recursive: true, force: true });
});

test('date-line airport proximity, touchdown distance and route longitude use the short arc', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Date line', [
    '1 18 0 0 NFFR Rabi',
    '100 24.08 4 0 1 0 0 0 13 -16.5319135 179.9737401 0 0 0 0 0 0 31 -16.5355209 179.9776461 0 0 0 0 0 0',
    // Synthetic 1.1 km strip crossing the meridian at the equator.
    '1 15 0 0 XDAT Date Line Field',
    '100 30 1 0 0 0 0 0 09 0 179.995 0 0 0 0 0 0 27 0 -179.995 0 0 0 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Date line/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.findNearbyAirport(-16.5337172, -179.99, 5)?.icao, 'NFFR');
  const touchdown = provider.findRunwayByPosition(0, -179.999, 2, 90);
  assert.equal(touchdown?.runway, '09');
  assert.ok(Math.abs(touchdown.alongTrackFt - 2187) < 5);
  assert.ok(Math.abs(provider.getAirport('XDAT').lon) > 179.99);
  const geometry = require('../../landing/airport-geometry-service');
  geometry.registerAirportGeometryProvider(provider);
  t.after(() => geometry.resetAirportGeometryProviders());
  const { handleClientMessage } = require('../../core/messages/client-message-handler');
  let target;
  await handleClientMessage({ send: raw => { target = JSON.parse(raw); } }, { type: 'requestAirportLookup', icao: 'XDAT' },
    { getAirportGeometryLookupContext: () => ({ dataSource: 'xplane' }), Debug: { log() {} } });
  assert.equal(target.success, true);
  assert.ok(Math.abs(target.lon) > 179.99);
});

test('Stafford runway 19 is found by its physical location despite the misplaced scenery datum', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Stafford', [
    '1 980 0 0 4MO1 Stafford', '1302 datum_lat 39.012638889', '1302 datum_lon -91.419472222',
    '100 24.38 3 0 0.25 0 0 0 01 38.9208196 -94.2581610 0 0 1 0 0 0 19 38.9314176 -94.2545107 0 0 1 0 0 0',
    '1 990 0 0 MO18 Clevenger',
    '100 60.96 3 0 0.25 0 0 0 18 38.9505085 -94.2487448 0 0 1 0 0 0 36 38.9439504 -94.2494825 0 0 1 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Stafford/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  const result = provider.findRunwayByPosition(38.929722, -94.255095, 2, 195);
  assert.equal(result?.icao, '4MO1');
  assert.equal(result.runway, '19');
  assert.ok(Math.abs(result.alongTrackFt - 640) < 5);
});

test('Riesa touchdown on paved 12 takes precedence over the extension of grass 12C', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Riesa', [
    '1 319 0 0 EDAU Riesa-Goehlis',
    '100 23.00 1 0 0.50 0 0 0 12 51.2953754 13.3509921 0 0 2 0 0 0 30 51.2908762 13.3634538 0 0 2 0 0 0',
    '100 30.00 3 0 0.30 0 0 0 12C 51.2983990 13.3427712 0 0 0 0 0 0 30C 51.2953961 13.3510131 0 0 0 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Riesa/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  // 525 ft onto the paved runway, 12 ft left of centre.
  const touchdown = provider.findRunwayByPosition(51.294684, 13.353013, 2, 120);
  assert.equal(touchdown?.runway, '12');
  assert.ok(Math.abs(touchdown.alongTrackFt - 525) < 5);
  const beyond = provider.findRunwayByPosition(51.290476, 13.36456, 2, 120);
  assert.equal(beyond?.runway, '12');
  assert.ok(beyond.alongTrackFt > beyond.lengthFt, 'retain a genuine overrun distance');
});

test('scenery_packs.ini order decides which apt.dat wins, and disabled packs are skipped', async () => {
  const root = makeRoot();
  // A custom KSEA with a narrower 16L (rest of the airport unchanged).
  addCustomPack(root, 'Custom KSEA', [
    '1    433 0 0 KSEA Seattle Tacoma Intl (custom)',
    '1302 icao_code KSEA',
    `100 30 1 0 0.25 0 2 1 ${KSEA_16L_ENDS}`,
  ]);
  addCustomPack(root, 'Disabled KSEA', [
    '1    433 0 0 KSEA Seattle Tacoma Intl (disabled)',
    '1302 icao_code KSEA',
    `100 20 1 0 0.25 0 2 1 ${KSEA_16L_ENDS}`,
  ]);
  addCustomPack(root, 'Below Global', [
    '1    433 0 0 KSEA Seattle Tacoma Intl (below global)',
    '1302 icao_code KSEA',
    `100 10 1 0 0.25 0 2 1 ${KSEA_16L_ENDS}`,
  ]);
  writeSceneryPacks(root, [
    'SCENERY_PACK_DISABLED Custom Scenery/Disabled KSEA/',
    'SCENERY_PACK Custom Scenery/Custom KSEA/',
    'SCENERY_PACK *GLOBAL_AIRPORTS*',
    'SCENERY_PACK Custom Scenery/Below Global/',
    'SCENERY_PACK Custom Scenery/Missing Pack/',
  ]);

  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.getDiagnosticSnapshot().sourceFileCount, 3);
  const rwy16L = provider.getRunway('KSEA', '16L');
  assert.equal(rwy16L.widthFt, Math.round(30 * 3.28084), 'the highest-priority pack supplies the airport');
  assert.equal(rwy16L.airportName, 'Seattle Tacoma Intl (custom)');
  assert.equal(provider.getAirport('KSEA').pack, 'Custom KSEA');
  // Airports absent from the custom pack still come from Global Airports.
  assert.ok(provider.getRunway('XTST', '09'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a disabled Global Airports entry and a higher-priority heliport cannot supply obsolete runways', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Replacement', ['17 6 0 0 XTST Replacement heliport']);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Replacement/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  provider.ensureLoadedSync();
  assert.ok(provider.getRunway('KSEA', '16L'));
  assert.equal(provider.getRunway('XTST', '09'), null);
  const unchanged = provider.ensureLoaded(true);
  assert.equal(provider.getDatabaseStats().state, 'ready', 'reconnecting to the same scenery reuses the index');
  await unchanged;

  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Replacement/', 'SCENERY_PACK_DISABLED *GLOBAL_AIRPORTS*']);
  await provider.ensureLoaded();
  assert.ok(provider.getRunway('KSEA', '16L'), 'ordinary live lookups keep the scenery loaded by this simulator session');
  const changed = provider.ensureLoaded(true);
  assert.equal(provider.getDatabaseStats().state, 'loading');
  assert.equal(provider.getDatabaseStats().airportCount, 0);
  assert.equal(provider.getRunway('KSEA', '16L'), null);
  assert.equal(provider.ensureLoaded(true), changed, 'the same scenery shares its in-flight parse');
  await changed;
  assert.equal(provider.getRunway('KSEA', '16L'), null);
  const disabled = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  disabled.ensureLoadedSync();
  assert.equal(disabled.getRunway('KSEA', '16L'), null);
});

test('the parsed index is cached and reused while the source files are unchanged', async () => {
  const root = makeRoot();
  const cacheDir = path.join(root, 'cache');
  const first = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  await first.ensureLoaded();
  assert.equal(first.getDiagnosticSnapshot().loadedFrom, 'parse');
  assert.ok(fs.existsSync(path.join(cacheDir, 'xplane-airports-index.json')));

  const second = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  await second.ensureLoaded();
  assert.equal(second.getDiagnosticSnapshot().loadedFrom, 'cache');
  assert.equal(second.getRunway('KSEA', '16C').widthFt, 150);

  // Touching the source invalidates the cache.
  const globalPath = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  fs.writeFileSync(globalPath, aptDat([...KSEA_ROWS, ...TEST_FIELD_ROWS]) + '\r\n');
  const third = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  await third.ensureLoaded();
  assert.equal(third.getDiagnosticSnapshot().loadedFrom, 'parse');
  const stats = third.getDatabaseStats();
  assert.equal(stats.airportCount, 2);
  assert.equal(stats.runwayCount, 8);
  fs.rmSync(root, { recursive: true, force: true });
});

test('ensureLoadedSync parses inline for offline consumers and matches the streaming parser', async () => {
  const root = makeRoot();
  const cacheDir = path.join(root, 'cache');
  const provider = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  assert.equal(provider.isAvailable(), false);
  provider.ensureLoadedSync();
  assert.equal(provider.isAvailable(), true);
  assert.equal(provider.getDiagnosticSnapshot().loadedFrom, 'parse');
  assert.equal(provider.getRunway('KSEA', '16L').widthFt, 150);
  assert.ok(fs.existsSync(path.join(cacheDir, 'xplane-airports-index.json')), 'the synchronous parse also writes the cache');
  assert.equal(provider.getDatabaseStats().runwayCount, 8);

  // Split the ü in the airport name across the 1 MiB offline read boundary.
  const aptPath = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  const header = 'I\n1200 Version\n';
  const beforeName = '1 1416 0 0 LSZH Z';
  const padding = (1 << 20) - Buffer.byteLength(header + beforeName) - 1;
  const filler = '0 comment\n'.repeat(Math.floor(padding / 10)) + '\n'.repeat(padding % 10);
  fs.writeFileSync(aptPath, header + filler + [
    beforeName + 'ürich Kloten',
    '1302 icao_code LSZH',
    '100 60.00 1 1 0.00 1 3 0 14 47.4749300 8.5361700 0 0 3 0 0 0 32 47.4514200 8.5649000 0 0 3 0 0 0',
    ...KSEA_ROWS,
  ].join('\n'));
  const offline = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  const streaming = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  offline.ensureLoadedSync();
  await streaming.ensureLoaded();
  assert.equal(offline.getAirport('LSZH').name, 'Zürich Kloten');
  assert.deepEqual(offline.getAirport('LSZH'), streaming.getAirport('LSZH'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a cold offline index can read more scenery than fits in the worker heap', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  // Scale down the installed Global Airports case. Each one-word name must survive
  // indexing without retaining the surrounding megabyte of synthetic taxiway nodes.
  const node = '111 47.4557260 -122.3013930\n';
  const taxiData = node.repeat(Math.ceil((1 << 20) / node.length));
  const runway = KSEA_ROWS.find(line => line.startsWith('100 '));
  fs.writeFileSync(file, 'I\n1200 Version\n');
  for (let index = 0; index < 48; index++) {
    fs.appendFileSync(file, `1 433 0 0 X${index} SceneryRetentionField${index}\n${runway}\n`);
    fs.appendFileSync(file, taxiData);
  }
  fs.appendFileSync(file, '99\n');

  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { createXplaneAptDatGeometryProvider } = require(workerData.provider);
    const scenery = createXplaneAptDatGeometryProvider({ root: workerData.root, logger: {} });
    scenery.ensureLoadedSync();
    parentPort.postMessage(scenery.getDatabaseStats());
  `, {
    eval: true,
    workerData: { root, provider: require.resolve('../../landing/xplane-apt-dat-geometry-provider') },
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8 },
  });
  t.after(() => worker.terminate());
  const [stats] = await once(worker, 'message');
  assert.equal(stats.state, 'ready');
  assert.equal(stats.airportCount, 48);
  assert.equal(stats.runwayCount, 96);
});

test('scenery precedence follows the row-1 ident and lookups accept the ident as well as the ICAO code', async () => {
  const root = makeRoot();
  // Global Airports: ident 7FL6 with icao_code KXYZ. The custom pack ships the
  // same ident without metadata, exactly as X-Plane would override it.
  fs.writeFileSync(path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat'), aptDat([
    '1     12 0 0 7FL6 Spruce Creek (global)',
    '1302 icao_code KXYZ',
    '100 30.00 1 0 0.25 0 2 0 06 29.0800000 -81.0500000 0 0 1 0 0 0 24 29.0870000 -81.0380000 0 0 1 0 0 0',
    ...KSEA_ROWS,
  ]));
  addCustomPack(root, 'Spruce Creek Custom', [
    '1     12 0 0 7FL6 Spruce Creek (custom)',
    '100 45.00 1 0 0.25 0 2 0 06 29.0800000 -81.0500000 0 0 1 0 0 0 24 29.0870000 -81.0380000 0 0 1 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Spruce Creek Custom/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  const byIdent = provider.getAirport('7FL6');
  assert.ok(byIdent, 'the ident resolves the airport');
  assert.equal(byIdent.name, 'Spruce Creek (custom)', 'the custom pack wins on the shared ident');
  assert.equal(provider.getRunway('7FL6', '06').widthFt, Math.round(45 * 3.28084));
  assert.equal(provider.getAirport('KXYZ'), null, 'the overridden global entry does not survive under its ICAO code');
  assert.equal(provider.getAirport('KSEA').name, 'Seattle Tacoma Intl');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a synchronous load supersedes a streaming background parse without adopting twice', async () => {
  const root = makeRoot();
  const cacheDir = path.join(root, 'cache');
  const logs: string[] = [];
  const logger = { log: (message: string) => logs.push(message), warn: (message: string) => logs.push(message) };
  const provider = createXplaneAptDatGeometryProvider({ root, cacheDir, logger });
  const pending = provider.ensureLoaded();
  assert.equal(provider.getDiagnosticSnapshot().state, 'loading');
  // An offline consumer cannot wait for the stream: it loads inline and wins.
  provider.ensureLoadedSync();
  assert.equal(provider.isAvailable(), true, 'the offline consumer gets the index immediately');
  await pending;
  assert.equal(provider.isAvailable(), true);
  assert.equal(provider.getDiagnosticSnapshot().loadedFrom, 'parse');
  assert.equal(logs.filter((message) => message.includes('ready')).length, 1, 'the superseded background parse does not re-adopt');
  assert.equal(provider.getRunway('KSEA', '16L').widthFt, 150);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a failed parse is not repeated on every lookup until the apt.dat sources change', async () => {
  const root = makeRoot();
  const aptPath = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  const content = fs.readFileSync(aptPath);
  const stat = fs.statSync(aptPath);
  const warnings: string[] = [];
  const provider = createXplaneAptDatGeometryProvider({ root, logger: { log() {}, warn: (message: string) => warnings.push(message) } });
  // The background parse opens the file asynchronously, so removing it right
  // after the sources were resolved fails the streaming read the way a locked
  // or vanished file in a real installation would.
  const pending = provider.ensureLoaded();
  fs.rmSync(aptPath);
  await pending;
  assert.equal(provider.getDiagnosticSnapshot().state, 'error');
  assert.equal(warnings.length, 1);
  assert.match(provider.getDatabaseStats().statusMessage, /could not be loaded/);

  // The same file back with the same size and modification time is an
  // unchanged source: offline lookups do not parse it again.
  fs.writeFileSync(aptPath, content);
  fs.utimesSync(aptPath, stat.atime, stat.mtime);
  provider.ensureLoadedSync();
  provider.ensureLoadedSync();
  await provider.ensureLoaded(true);
  assert.equal(provider.isAvailable(), false, 'an unchanged failed source is not retried');
  assert.equal(warnings.length, 1, 'the failure is reported once');

  // A modified file is a new source and loads.
  fs.utimesSync(aptPath, new Date(), new Date(stat.mtimeMs + 5000));
  provider.ensureLoadedSync();
  assert.equal(provider.isAvailable(), true, 'changed sources are parsed again');
  fs.rmSync(root, { recursive: true, force: true });
});

test('local airport codes survive scenery lookup, saved map targets and panel projection', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const geometry = require('../../landing/airport-geometry-service');
  const { handleClientMessage } = require('../../core/messages/client-message-handler');
  const { sanitizeTarget } = require('../../core/flight-plan/destination-target-store');
  const { projectServerMessageForClient } = require('../../core/messages/server-message-projection');
  const { sanitizeFlightPlanFields } = require('../../core/flight-plan/flight-plan-relay');
  assert.deepEqual(sanitizeFlightPlanFields({ origin: 'xbi0003', destination: 'BI0003', alternate: 'XBI00030' }),
    { origin: 'XBI0003', destination: 'BI0003', alternate: null });
  t.after(() => geometry.resetAirportGeometryProviders());
  addCustomPack(root, 'Local fields', [
    '1 973 0 0 XK1A2 Arthur', '1302 faa_code 1A2',
    '100 25.91 3 0 0 0 0 0 17 47.1167513 -97.2081663 0 0 0 0 0 0 35 47.1082482 -97.2081468 0 0 0 0 0 0',
    '1 2080 0 0 AD5 Merritt', '1302 local_code CAD5',
    '100 22.25 1 0 0 0 0 0 03 50.1191760 -120.7516193 0 61 2 0 0 0 21 50.1263838 -120.7387377 0 61 2 0 0 0',
    '1 81 0 0 XBI0003 Karastada', '1302 local_code BI0003',
    '100 18.00 35 0 0.30 0 0 0 04 64.5696039 -21.9020272 0 0 0 0 0 0 22 64.5759474 -21.8940561 0 0 0 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Local fields/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const options = { root, cacheDir: path.join(root, 'Cache'), logger: silentLogger };
  for (const source of ['parse', 'cache']) {
    const provider = createXplaneAptDatGeometryProvider(options);
    await provider.ensureLoaded();
    assert.equal(provider.getDiagnosticSnapshot().loadedFrom, source);
    assert.equal(provider.getAirport('1a2')?.name, 'Arthur');
    assert.equal(provider.getRunway('cad5', '03')?.airportName, 'Merritt');
    assert.equal(provider.getAirport('AD5')?.name, 'Merritt');
    geometry.registerAirportGeometryProvider(provider);
    for (const icao of ['BI0003', 'XBI0003']) {
      let lookup;
      await handleClientMessage({ send: raw => { lookup = JSON.parse(raw); } }, { type: 'requestAirportLookup', icao },
        { getAirportGeometryLookupContext: () => ({ dataSource: 'xplane' }), Debug: silentLogger });
      assert.equal(lookup.success, true, lookup.error);
      assert.equal(lookup.name, 'Karastada');
      const target = sanitizeTarget(lookup);
      assert.equal(target?.icao, icao);
      for (const type of ['originTarget', 'destinationTarget']) {
        assert.deepEqual(projectServerMessageForClient({}, { type, target }), { type, target });
      }
    }
  }
});

test('an icao_code shared by two idents resolves to the higher-priority pack and aliases do not inflate the count', async () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat'), aptDat([
    ...KSEA_ROWS,
    ...TEST_FIELD_ROWS,
    '1    100 0 0 7WA3 Alias Field',
    '1302 icao_code KFAK',
    '100 30.00 1 0 0.25 0 2 0 09 48.0000000 -122.0000000 0 0 1 0 0 0 27 48.0000000 -121.9800000 0 0 1 0 0 0',
  ]));
  // A custom pack south of KSEA publishes ident XKSE with icao_code KSEA. It is
  // first in scenery order, so the shared ICAO code must resolve to it even
  // though a latitude walk would visit the global KSEA last.
  addCustomPack(root, 'Seattle Custom', [
    '1    433 0 0 XKSE Seattle Custom',
    '1302 icao_code KSEA',
    '100 45.72 51 0 0.25 0 2 1 16L 47.0640 -122.3080 0 0 3 0 0 0 34R 47.03138 -122.30825 0 0 3 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Seattle Custom/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.getAirport('KSEA').name, 'Seattle Custom', 'the custom pack is first in scenery order');
  assert.equal(provider.getAirport('XKSE').name, 'Seattle Custom');
  assert.equal(provider.getAirport('KFAK').name, 'Alias Field');
  assert.equal(provider.getAirport('7WA3').name, 'Alias Field', 'the ident is an alias for the ICAO code');
  assert.equal(provider.getDatabaseStats().airportCount, 4, 'alias keys do not inflate the airport count');
  assert.equal(provider.getDiagnosticSnapshot().airportCount, 4);
  const rwy = provider.getRunway('KFAK', '9');
  assert.equal(rwy.heading_true_deg, rwy.headingTrueDeg, 'lookups carry both heading spellings');
  assert.equal(rwy.width_ft, rwy.widthFt);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a malformed scenery line cannot publish a partial index, and corrected scenery recovers', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  const valid = fs.readFileSync(source);
  fs.appendFileSync(source, 'X'.repeat(256 * 1024));
  const cacheDir = path.join(root, 'cache');
  const indexPath = path.join(cacheDir, 'xplane-airports-index.json');
  const provider = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.isAvailable(), false);
  assert.equal(provider.getRunway('KSEA', '16L'), null);
  assert.equal(fs.existsSync(indexPath), false);
  assert.ok(!JSON.stringify(provider.getDatabaseStats()).includes(root));

  fs.writeFileSync(source, valid);
  provider.ensureLoadedSync();
  assert.equal(provider.getRunway('KSEA', '16L').widthFt, 150);
  const cacheLines = fs.readFileSync(indexPath, 'utf8').split('\n');
  fs.writeFileSync(indexPath, cacheLines.slice(0, 2).join('\n')); // valid header and Seattle, missing the remainder
  const recovered = createXplaneAptDatGeometryProvider({ root, cacheDir, logger: silentLogger });
  recovered.ensureLoadedSync();
  assert.equal(recovered.getDatabaseStats().loadedFrom, 'parse');
  assert.deepEqual(recovered.getRunway('KSEA', '16L'), provider.getRunway('KSEA', '16L'));
  assert.deepEqual(recovered.getRunway('XTST', '09'), provider.getRunway('XTST', '09'));
});

test('the complete scenery selection must fit the budget on cold and cached loads', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cacheDir = path.join(root, 'cache');
  const options = { root, cacheDir, logger: silentLogger };
  const source = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  const cache = path.join(cacheDir, 'xplane-airports-index.json');
  const strict = createXplaneAptDatGeometryProvider({ ...options, maxIndexBytes: 7500 });
  await strict.ensureLoaded();
  assert.match(strict.getDatabaseStats().statusMessage!, /exceeds the indexing limit/);
  assert.equal(strict.getDatabaseStats().airportCount, 0);
  assert.equal(fs.existsSync(cache), false);

  const standard = createXplaneAptDatGeometryProvider(options);
  standard.ensureLoadedSync();
  const original = fs.readFileSync(cache);
  assert.equal(JSON.parse(original.toString()).airports.length, 2);
  const cached = createXplaneAptDatGeometryProvider({ ...options, maxIndexBytes: 7500 });
  cached.ensureLoadedSync();
  assert.match(cached.getDatabaseStats().statusMessage!, /exceeds the indexing limit/);
  assert.equal(cached.getRunway('KSEA', '16L'), null);
  assert.deepEqual(fs.readFileSync(cache), original);

  fs.writeFileSync(source, aptDat(KSEA_ROWS));
  await strict.ensureLoaded();
  assert.equal(strict.getDatabaseStats().runwayCount, 6);
  assert.deepEqual(strict.getRunway('SEA', '16L'), standard.getRunway('SEA', '16L'));
  const warm = createXplaneAptDatGeometryProvider({ ...options, maxIndexBytes: 7500 });
  warm.ensureLoadedSync();
  assert.equal(warm.getDatabaseStats().loadedFrom, 'cache');
  assert.deepEqual(warm.getAirport('KSEA'), strict.getAirport('KSEA'));
});

test('source budgets include runwayless idents, aliases and runway rows before deduplication', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat');
  const limited = (maxIndexBytes: number) => createXplaneAptDatGeometryProvider({ root, maxIndexBytes, logger: silentLogger });
  // Small test budgets exercise the guards with ordinary, short scenery records.
  const headers = Array.from({ length: 12 }, (_, index) => `17 0 0 0 XH${index} Test heliport`);
  const aliases = Array.from({ length: 12 }, (_, index) => `1302 local_code H${index}`);
  for (const rows of [headers, [HELIPORT_ROWS[0], ...aliases]]) {
    fs.writeFileSync(source, aptDat(rows));
    const provider = limited(1000);
    await provider.ensureLoaded();
    assert.match(provider.getDatabaseStats().statusMessage!, /exceeds the indexing limit/);
  }
  fs.writeFileSync(source, aptDat([...TEST_FIELD_ROWS, ...Array(5).fill(TEST_FIELD_ROWS[2])]));
  const runways = limited(3200);
  runways.ensureLoadedSync();
  assert.match(runways.getDatabaseStats().statusMessage!, /exceeds the indexing limit/);
  fs.writeFileSync(source, aptDat(TEST_FIELD_ROWS));
  runways.ensureLoadedSync();
  assert.equal(runways.getDatabaseStats().runwayCount, 2);

  fs.writeFileSync(source, aptDat([HELIPORT_ROWS[0], ...Array(20).fill('1302 local_code H1'), ...Array(20).fill(HELIPORT_ROWS[0])]));
  const duplicates = limited(1000);
  await duplicates.ensureLoaded();
  assert.equal(duplicates.getDatabaseStats().state, 'ready');
});

test('disposing a loaded or loading scenery provider releases its index and permits a fresh load', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  const pending = provider.ensureLoaded();
  provider.dispose();
  await pending;
  assert.equal(provider.getDatabaseStats().state, 'idle');
  assert.equal(provider.getDatabaseStats().sourceFileCount, 0);
  provider.ensureLoadedSync();
  assert.ok(provider.getRunway('SEA', '16L'));
  provider.dispose();
  assert.equal(provider.getDatabaseStats().runwayCount, 0);
  assert.equal(provider.getAirport('KSEA'), null);
  await provider.ensureLoaded();
  assert.ok(provider.getRunway('SEA', '16L'));
});

test('an unreadable custom pack keeps lower-priority runway geometry out of the debrief', async (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Seattle Custom', KSEA_ROWS);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Seattle Custom/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const customPath = path.join(root, 'Custom Scenery', 'Seattle Custom', 'Earth nav data', 'apt.dat');
  // File ACLs differ on Windows. Simulate access denial on just the selected pack.
  const originalStat = fs.statSync;
  t.mock.method(fs, 'statSync', (file: fs.PathLike, ...args: unknown[]) => {
    if (file === customPath) throw Object.assign(new Error(customPath), { code: 'EACCES' });
    return Reflect.apply(originalStat, fs, [file, ...args]);
  });
  const provider = createXplaneAptDatGeometryProvider({ root, logger: silentLogger });
  await provider.ensureLoaded();
  assert.equal(provider.getDatabaseStats().state, 'error');
  assert.ok(!provider.getDatabaseStats().statusMessage.includes(root));
  assert.equal(provider.getRunway('KSEA', '16L'), null);
});

test('a missing installation reports unavailable instead of throwing', async () => {
  const provider = createXplaneAptDatGeometryProvider({
    root: path.join(os.tmpdir(), 'ff-xplane-does-not-exist'),
    installListPath: path.join(os.tmpdir(), 'ff-xplane-no-install-list.txt'),
    logger: silentLogger,
  });
  await provider.ensureLoaded();
  assert.equal(provider.isAvailable(), false);
  assert.equal(provider.getDiagnosticSnapshot().state, 'error');
  assert.match(provider.getDiagnosticSnapshot().loadError, /X-Plane installation not found/);
  const stats = provider.getDatabaseStats();
  assert.equal(stats.state, 'error');
  assert.match(stats.statusMessage, /X-Plane installation not found/);
  assert.equal(provider.getRunway('KSEA', '16L'), null);
  assert.equal(provider.findRunwayByPosition(47.46, -122.31, 2, 180), null);
});

test('resolveXplaneRoot honours an explicit root and falls back to the installer list', () => {
  const root = makeRoot();
  const listPath = path.join(root, 'x-plane_install_12.txt');
  fs.writeFileSync(listPath, `${path.join(root, 'missing')}\\\r\n${root}\\\r\n`);
  const discovered = createXplaneAptDatGeometryProvider({ installListPath: listPath, logger: silentLogger });
  discovered.ensureLoadedSync();
  assert.equal(discovered.getRunway('KSEA', '16L').widthFt, 150);
  const explicit = createXplaneAptDatGeometryProvider({ root: path.join(root, 'nope'), installListPath: listPath, logger: silentLogger });
  explicit.ensureLoadedSync();
  assert.equal(explicit.isAvailable(), false);
  const secondRoot = makeRoot();
  try {
    fs.appendFileSync(listPath, secondRoot + '\n');
    const ambiguous = createXplaneAptDatGeometryProvider({ installListPath: listPath, logger: silentLogger });
    ambiguous.ensureLoadedSync();
    assert.equal(ambiguous.isAvailable(), false);
    assert.match(ambiguous.getDatabaseStats().statusMessage, /Multiple X-Plane installations/);
    const selected = createXplaneAptDatGeometryProvider({ root, installListPath: listPath, logger: silentLogger });
    selected.ensureLoadedSync();
    assert.equal(selected.getRunway('KSEA', '16L').widthFt, 150);
  } finally {
    fs.rmSync(secondRoot, { recursive: true, force: true });
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('Moorabbin takeoff replay uses the same runway with cold and cached X-Plane scenery', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addCustomPack(root, 'Moorabbin', [
    '1 55 0 0 YMMB Moorabbin',
    '100 18.29 33 529 0.00 0 0 0 17R -37.9719882 145.0968908 195 0 2 0 0 0 35L -37.9831339 145.0978603 155 0 2 0 0 0',
  ]);
  writeSceneryPacks(root, ['SCENERY_PACK Custom Scenery/Moorabbin/', 'SCENERY_PACK *GLOBAL_AIRPORTS*']);
  const env = { ...process.env, XPLANE_ROOT: root, XPLANE_AIRPORTS_CACHE_DIR: path.join(root, 'cache') };
  // Selected samples from the 21 May X-Plane recording, from the roll into the climb.
  const args = ['tests/scripts/replay-takeoff-csv.js', 'tests/fixtures/takeoff/xplane-moorabbin.csv'];
  const run = () => {
    const output = execFileSync(process.execPath, args, { env, encoding: 'utf8' });
    const record = JSON.parse(output.split(/\r?\n/).find(line => line.startsWith('{"file":')));
    assert.equal(record.results.length, 1);
    assert.equal(record.results[0].geometrySource, 'xplane-airports');
    assert.match(output, /icao=YMMB, runway=17R/);
    assert.ok(record.results[0].screen.remainingFt > 0);
    return record.results;
  };
  const cold = run();
  assert.ok(fs.existsSync(path.join(env.XPLANE_AIRPORTS_CACHE_DIR, 'xplane-airports-index.json')));
  assert.deepEqual(run(), cold);
});

test('737 touchdown uses the displaced threshold through recording, Timeline and Logbook', async (t) => {
  const root = makeRoot();
  const configPath = require.resolve('../../core/config');
  const previousConfig = require.cache[configPath];
  const previousRoot = process.env.XPLANE_ROOT;
  const previousCache = process.env.XPLANE_AIRPORTS_CACHE_DIR;
  process.env.XPLANE_ROOT = root;
  process.env.XPLANE_AIRPORTS_CACHE_DIR = path.join(root, 'cache');
  delete require.cache[configPath];
  const geometry = require('../../landing/airport-geometry-service');
  t.after(() => {
    geometry.resetAirportGeometryProviders();
    if (previousRoot === undefined) delete process.env.XPLANE_ROOT;
    else process.env.XPLANE_ROOT = previousRoot;
    if (previousCache === undefined) delete process.env.XPLANE_AIRPORTS_CACHE_DIR;
    else process.env.XPLANE_AIRPORTS_CACHE_DIR = previousCache;
    delete require.cache[configPath];
    if (previousConfig) require.cache[configPath] = previousConfig;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const { XPlaneTelemetryProvider } = require('../../telemetry-provider/xplane-telemetry-provider');
  const { handleClientMessage } = require('../../core/messages/client-message-handler');
  const { createLandingRunner } = require('../../landing/landing-runner');
  const { buildLandingCsvEventData } = require('../../flight-recording/csv/landing-csv-contract');
  const { getV1Columns, buildRow } = require('../../flight-recording/csv/schema-field-map');
  const { generateFromCSV, _generateFromCSVIsolated } = require('../../events/timeline-generator');
  const { getLandingsFromCsvFile } = require('../../landing/flight-logbook');
  const bus = require('../../core/event-bus');
  const telemetry = new XPlaneTelemetryProvider();
  // Feed synthetic Web API values for a 737 on final. Startup and normalization
  // use the production provider, without connecting to a user's simulator.
  t.mock.method(telemetry, '_scheduleReconnect', () => {});
  await telemetry.start();
  t.after(() => telemetry.stop());
  assert.equal(telemetry.getSecondaryDataSources()[0].status, 'loading');
  await geometry.prepareXplaneAirportGeometry().ensureLoaded();
  assert.equal(telemetry.getSecondaryDataSources()[0].connected, true);
  const lookupReplies: Record<string, any>[] = [];
  await handleClientMessage(
    { send: (text: string) => lookupReplies.push(JSON.parse(text)) },
    { type: 'requestAirportLookup', icao: 'XTST' },
    { getAirportGeometryLookupContext: () => ({ dataSource: 'xplane' }), Debug: silentLogger },
  );
  assert.equal(lookupReplies.length, 1);
  assert.equal(lookupReplies[0].success, true);
  assert.equal(lookupReplies[0].name, 'Test Field');
  assert.equal(lookupReplies[0].runwayCount, 2);
  telemetry._connected = true;

  const runner = createLandingRunner();
  const context = { phase: 'LANDING', dataSource: 'xplane', aircraftProfileId: 'laminar-737-800' };
  let landing: Record<string, any> | undefined;
  let frameAtMs = 0;
  let landingAtMs = 0;
  const capture = (payload: Record<string, any>) => { landing = payload; landingAtMs = frameAtMs; };
  bus.on('landing:final', capture);
  t.after(() => bus.off('landing:final', capture));
  const start = Date.UTC(2026, 10, 19, 2);
  const samples = [];
  // Time (s), distance from pavement start (m), radio height (ft), groundspeed (kt).
  // Touchdown is 450 m past the landing threshold. The rollout ends on the 2,500 m runway.
  for (const [sec, metres, raFt, speed] of [
    [0, 30, 100, 140], [6, 462, 37, 140], [10, 750, 0, 140],
    [30, 1830, 0, 70], [45, 2177, 0, 20], [58, 2244, 0, 0], [100, 2244, 0, 0],
  ]) {
    const grounded = sec >= 10;
    const ts = start + sec * 1000;
    frameAtMs = ts;
    telemetry._data = {
      latDeg: 57.02, lonDeg: -7.46 + metres / (111195 * Math.cos(57.02 * Math.PI / 180)),
      headingTrueDeg: 90, headingMagDeg: 90, raFt, altMslM: (6 + raFt) * 0.3048,
      wow: grounded ? 1 : 0, gsMs: speed * 1852 / 3600, iasKts: speed,
      verticalVelocityMs: (sec < 10 ? -630 : sec === 10 ? -150 : 0) * 0.3048 / 60,
      gearDeploy: [1, 1, 1], flapsRatio: 0.875, gForce: sec === 10 ? 1.12 : 1,
      aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
    };
    const frame = await telemetry.nextFrame();
    const nowIso = new Date(ts).toISOString();
    runner.update(frame, () => {}, { nowEpochMs: ts, nowIso, flightStartEpochMs: start,
      flightStartIso: new Date(start).toISOString() }, context);
    samples.push(buildRow({ _recordType: 'SAMPLE', timestampMs: ts, timestampIso: nowIso,
      flightId: 'xp-scenery', flightElapsedMs: sec * 1000, phase: grounded ? 'LANDING' : 'APPROACH',
      aircraftProfileId: context.aircraftProfileId, dataSource: 'xplane', lat: frame.lat, lon: frame.lon,
      onGround: frame.wow, hdgTrue: frame.heading, ias: frame.display.iasKts, gs: frame.gs,
      vs: frame.display.vsFpm, ra: frame.display.raFt, altMslFt: frame.alt_msl }));
  }
  assert.ok(landing, 'the landing runner finalized the touchdown');
  assert.equal(landing.runway_geometry_source, 'xplane-airports');
  assert.equal(landing.runway_displaced_threshold_ft, 984);
  assert.ok(Math.abs(landing.touchdown_distance_ft - 1476) < 8, String(landing.touchdown_distance_ft));

  // A SAMPLE-only legacy recording reconstructs against its own simulator, even
  // in a fresh replay process. Then add the canonical LANDING row and remove scenery.
  const columns = getV1Columns().filter((column: string) => column !== 'recording_session_id');
  const csvPath = path.join(root, 'telemetry.csv');
  const escape = (value: unknown) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
  function writeCsv(rows: Record<string, unknown>[]) {
    fs.writeFileSync(csvPath, [columns.join(','), ...rows.map(row =>
      columns.map((column: string) => escape(row[column])).join(','))].join('\n') + '\n');
  }
  writeCsv(samples);
  geometry.resetAirportGeometryProviders();
  fs.unlinkSync(path.join(root, 'cache', 'xplane-airports-index.json'));
  const reconstruction = await _generateFromCSVIsolated(csvPath);
  assert.equal(reconstruction.success, true, reconstruction.error);
  const rebuilt = reconstruction.timeline.events.find((event: any) => event.type === 'landing');
  assert.equal(rebuilt.runway.runway_id, '09');
  assert.equal(rebuilt.touchdownDistance.runwayGeometrySource, 'xplane-airports');
  assert.ok(Math.abs(rebuilt.touchdownDistance.distanceFt - landing.touchdown_distance_ft) <= 1);

  // The recording writer stamps the row's clock; this test builds the row itself.
  samples.push(buildRow({ ...buildLandingCsvEventData(landing, 'xp-scenery'), _recordType: 'LANDING',
    flightId: 'xp-scenery', flightElapsedMs: 100000,
    timestampMs: landingAtMs, timestampIso: new Date(landingAtMs).toISOString() }));
  writeCsv(samples);
  fs.unlinkSync(path.join(root, 'Global Scenery', 'Global Airports', 'Earth nav data', 'apt.dat'));
  geometry.resetAirportGeometryProviders();
  const replay = await generateFromCSV(csvPath);
  assert.equal(replay.success, true, replay.error);
  const saved = replay.timeline.events.find((event: any) => event.type === 'landing');
  const [logbook] = await getLandingsFromCsvFile(csvPath);
  assert.equal(saved.runway.runway_id, '09');
  assert.equal(saved.runway.threshold.lon, Number(landing.runway_threshold_lon.toFixed(6)));
  assert.equal(saved.touchdownDistance.distanceFt, landing.touchdown_distance_ft);
  assert.equal(logbook.touchdownDistanceFt, landing.touchdown_distance_ft);
  for (const entry of [saved.touchdownDistance, logbook]) {
    assert.equal(entry.runwayGeometrySource, 'xplane-airports');
    assert.equal(entry.runwayDisplacedThresholdFt, 984);
  }
});
