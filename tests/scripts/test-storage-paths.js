#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveBackendRuntimeFile } = require('./backend-runtime-paths');
const storagePaths = require(resolveBackendRuntimeFile('utils', 'storage-paths.js'));
const { resolveFlightLogsDir } = require(resolveBackendRuntimeFile('utils', 'flight-logs-dir.js'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}: ${err.message}`);
  }
}

function assertTrue(value, message) {
  if (!value) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected=${expected} actual=${actual}`);
  }
}


function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-fabric-storage-paths-'));
  const env = {
    HOME: tmpRoot,
    USERPROFILE: tmpRoot,
    APPDATA: path.join(tmpRoot, 'AppData', 'Roaming'),
    XDG_CONFIG_HOME: path.join(tmpRoot, '.config'),
    FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS: '1',
  };

  try {
    console.log('\nStorage Path Tests\n');

    test('the preview opens the existing FlightFabric settings and recording bundle', () => {
      const stableRoot = path.join(storagePaths.getAppDataBaseDir(env), 'Flight Fabric');
      const settings = path.join(stableRoot, 'Settings', 'settings.json');
      const logs = path.join(tmpRoot, 'Documents', 'Flight Fabric', 'Flight Logs');
      const bundle = '2026-05-21_17-11-36Z--01234567';
      fs.mkdirSync(path.dirname(settings), { recursive: true });
      fs.mkdirSync(path.join(logs, bundle), { recursive: true });
      fs.writeFileSync(settings, JSON.stringify({ simulator: { protocol: 'KittyHawk' } }));
      const csv = 'timestamp,latitude,longitude\n2026-05-21T17:11:36Z,-37.9747,145.0918\n';
      fs.writeFileSync(path.join(logs, bundle, 'telemetry.csv'), csv);

      assertEqual(storagePaths.resolveSettingsFilePath({ env }), settings, 'existing settings path');
      assertEqual(JSON.parse(fs.readFileSync(settings, 'utf8')).simulator.protocol, 'KittyHawk', 'saved simulator');
      const resolved = resolveFlightLogsDir({ env, createIfMissing: true });
      assertEqual(resolved, logs, 'existing recording directory');
      assertEqual(fs.readFileSync(path.join(resolved, bundle, 'telemetry.csv'), 'utf8'), csv, 'existing flight data');
    });

    test('retired aircraft profile directory APIs are not exposed', () => {
      const retiredProfilePathApis = [
        'PROFILES_DIR_NAME',
        'AIRCRAFT_PROFILES_DIR_NAME',
        'BUNDLED_PROFILES_DIR_NAME',
        'LOCAL_PROFILES_DIR_NAME',
        'getProfilesRootDir',
        'getAircraftProfilesDir',
        'resolveAircraftProfilesDir',
        'getBundledProfilesDir',
        'resolveBundledProfilesDir',
        'getLocalProfilesDir',
        'resolveLocalProfilesDir',
        'getAircraftProfilesNamespaceDir',
        'getAircraftProfilesSimulatorDir',
      ];
      assertTrue(
        retiredProfilePathApis.every((apiName) => storagePaths[apiName] === undefined),
        'storage path API should not advertise retired aircraft profile directories'
      );
    });

    test('retired cabin audio directory is not part of the storage path API', () => {
      assertEqual(typeof storagePaths.getCabinAnnouncementAudioDir, 'undefined', 'cabin announcement audio dir helper is retired');
      assertEqual(typeof storagePaths.getAudioAssetsRootDir, 'undefined', 'audio assets root helper is retired');
    });

    test('retired user identity and logbook files are not part of the storage path API', () => {
      assertEqual(typeof storagePaths.getUserIdFilePath, 'undefined', 'user identity path helper is retired');
      assertEqual(typeof storagePaths.USER_ID_FILE_NAME, 'undefined', 'user identity file name is retired');
      assertEqual(typeof storagePaths.getLogbookFilePath, 'undefined', 'logbook path helper is retired');
      assertEqual(typeof storagePaths.LOGBOOK_FILE_NAME, 'undefined', 'logbook file name is retired');
    });

    test('app-data marker file uses the app-data root', () => {
      const markerPath = storagePaths.getAppDataMarkerFilePath(env);
      const expectedPath = path.join(storagePaths.getAppDataRoot(env), storagePaths.APP_DATA_MARKER_FILE_NAME);
      assertEqual(markerPath, expectedPath, 'app-data marker path');
    });

    test('documents candidates include a home Documents fallback', () => {
      const docsDir = path.join(tmpRoot, 'Documents');
      const candidates = storagePaths.getDocumentsDirCandidates(env);
      assertTrue(candidates.includes(docsDir), 'documents candidates should include the home Documents path');
    });

  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`\nStorage path tests: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run();
