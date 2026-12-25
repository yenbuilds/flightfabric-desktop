/** Parked recording with independent SimConnect AircraftLoaded and TITLE updates. */
import assert from 'node:assert/strict';
const { SimConnectTelemetryProvider, RUST_AIRCRAFT_TITLE_KEY } = require('../../backend/telemetry-provider/simconnect-telemetry-provider.js');
const { runSimbridgeCore } = require('../../backend/core/simbridge-core.js');
const bus = require('../../backend/core/event-bus.js');
const writer = require('../../backend/flight-recording/csv/flight-csv-writer.js');

const scenario = process.argv[2];
const pathFirst = scenario === 'msfs-path-first';
const original = { name: '737-800 PAX SSW TC', file: 'SimObjects/Airplanes/PMDG 737-800SSW/aircraft.cfg' };
const aircraft = {
  'msfs-same': original,
  'msfs-path-first': original,
  'msfs-change': { name: 'FenixA320 CFM WF', file: 'SimObjects/Airplanes/Fenix_A320/aircraft.cfg' },
  'msfs-livery': { name: 'Airbus A321LR - Microsoft / iniBuilds', file: 'SimObjects/Airplanes/microsoft-a321/aircraft.cfg' },
}[scenario];
assert.ok(aircraft, 'expected an MSFS aircraft-change scenario');
const changed = aircraft !== original;
const telemetry = new SimConnectTelemetryProvider();
const shutdown = new AbortController();
const pathReported = new Promise<void>(resolve => {
  bus.on('simconnect:aircraftChanged', event => {
    if (event.aircraftConfigPath === aircraft.file && !event.displayName) resolve();
  });
});
const reportPath = () => telemetry._handleRustSystemState({ name: 'AircraftLoaded', string: aircraft.file });
const reportName = (name: string) => telemetry._handleRustSimvarSnapshot({
  values: { [RUST_AIRCRAFT_TITLE_KEY]: name }, updatedAt: new Date().toISOString(),
});
const recordingId = (): string | null => writer.isRecording() ? writer.getStats().flightId : null;
let step = 0;
let startedWith: string;
let originalId: string | null;
let afterFile: string | null;
let afterName: string | null;
let endedForChange: string | undefined;
bus.on('flight:started', event => { startedWith = event.aircraftTitle; });
bus.on('flight:ended', event => {
  if (event.reason.startsWith('aircraft_change:')) endedForChange = event.flightId;
});

runSimbridgeCore({
  provider: {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {
      telemetry._handleRustSimvarStatus({ status: 'running' });
      telemetry._handleRustSystemState({ name: 'Sim', integer: 1 });
      telemetry._handleRustSystemEvent({ name: 'SimStart' });
    },
    stop: async () => {},
    nextFrame: async () => {
      switch (step++) {
        case 0:
          if (pathFirst) reportPath();
          else reportName(original.name);
          break;
        case 1:
          originalId = recordingId();
          if (!pathFirst) reportPath();
          await pathReported;
          break;
        case 2:
          afterFile = recordingId();
          reportName(aircraft.name);
          break;
        case 3:
          afterName = recordingId();
          shutdown.abort('test_complete');
          return new Promise(() => {});
      }
      telemetry._handleRustSimvarSnapshot({
        values: { lat: -33.933, lon: 151.181, altMsl: 20, ra: 0, wow: 1, ias: 0, gs: 0,
          vs: 0, parkingBrake: 1, eng1Combustion: 0, eng2Combustion: 0, cameraState: 2 },
        updatedAt: new Date().toISOString(),
      });
      return telemetry.nextFrame();
    },
  },
  pollRateMs: 10, wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
}).then(() => {
  assert.equal(startedWith, pathFirst ? aircraft.file : original.name);
  assert.ok(originalId, 'the original aircraft must have an active recorder');
  assert.equal(afterFile, originalId, 'a first file alone can belong to the aircraft already recording');
  assert.equal(afterName, changed ? null : originalId, 'the confirmed aircraft determines the recording boundary');
  assert.equal(endedForChange, changed ? originalId : undefined);
  console.log('TEST:recording_sampling_pass:' + scenario + ':');
}).catch(error => { console.error(error); process.exitCode = 1; });
