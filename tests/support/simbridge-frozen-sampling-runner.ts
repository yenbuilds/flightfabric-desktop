/**
 * Real core and recorder on a short final that freezes for a minute at 38 ft.
 * xplane-pause: X-Plane reports sim/time/paused while the values hold.
 * msfs-menu: MSFS keeps SIM DISABLED clear and only raises its menu state,
 * as in a recorded 5 July 2026 flight that sat in a menu with frozen values.
 */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const mode = process.argv[2];
assert(['xplane-pause', 'msfs-menu'].includes(mode));
const runtime = (...parts: string[]) => path.join(__dirname, '../../backend', ...parts);
const clock = require(runtime('core/time-source.js')).createFixedSource(1_800_000_000_000);
const writer = require(runtime('flight-recording/flight-csv-writer.js'));
const tickFrames = require(runtime('lifecycle/tick-frame.js'));
const originalFactory = tickFrames.createTickFrameFactory;
tickFrames.createTickFrameFactory = options => originalFactory({ ...options, monotonicTimeSource: { now: clock.get } });
const { runSimbridgeCore } = require(runtime('core/simbridge-core.js'));

// 100 ms ticks. Ticks 0-310 descend from 400 ft to 38 ft radio altitude;
// ticks 311-910 repeat tick 310 for 60 s; ticks 911-930 resume the descent.
const FREEZE_START = 311;
const FREEZE_END = 910;
const FIELD_ELEVATION_FT = 20;
const writesByTick = new Map<number, number>();
let tick = -1;
let recordingBy10s = false;
const writeSample = writer.writeSample;
writer.writeSample = sample => {
  writesByTick.set(tick, (writesByTick.get(tick) || 0) + 1);
  return writeSample(sample);
};
const writesBetween = (first: number, last: number) => {
  let total = 0;
  for (let t = first; t <= last; t++) total += writesByTick.get(t) || 0;
  return total;
};

// 140 kt groundspeed heading north and a 700 fpm descent: each tick moves
// about 0.0000648 deg of latitude and 1.17 ft down.
function approach(flightTick: number) {
  const raFt = 400 - flightTick * (700 / 600);
  return { raFt, altFt: FIELD_ELEVATION_FT + raFt, lat: -26.65 + flightTick * (140 / 36000 / 60), lon: 153.09 };
}

const frozen = (t: number) => t >= FREEZE_START && t <= FREEZE_END;
const flightTickFor = (t: number) => (t < FREEZE_START ? t : (frozen(t) ? FREEZE_START - 1 : t - (FREEZE_END - FREEZE_START + 1)));

let provider;
if (mode === 'xplane-pause') {
  const { XPlaneTelemetryProvider } = require(runtime('telemetry-provider/xplane-telemetry-provider.js'));
  const telemetry = new XPlaneTelemetryProvider();
  telemetry._connected = true;
  telemetry._available = true;
  provider = {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {}, stop: async () => {},
    frame: (t: number) => {
      const { raFt, altFt, lat, lon } = approach(flightTickFor(t));
      telemetry._data = {
        aircraftDescription: 'Boeing 737-800',
        aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
        latDeg: lat, lonDeg: lon, altMslM: altFt * 0.3048, raFt, wow: 0,
        iasKts: 138, gsMs: 140 * 0.514444, verticalVelocityMs: -700 * 0.3048 / 60,
        headingTrueDeg: 0.4, pitchDeg: 2.5, bankDeg: 0.2, gForce: 1,
        gearHandleDown: 1, gearDeploy: [1, 1, 1], gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
        flapsHandleRatio: 1, spoilersRatio: 0,
        engineCount: 2, engineN1: [55, 55], engineRunning: [1, 1],
        inReplay: 0, paused: frozen(t) ? 1 : 0,
      };
      return telemetry.nextFrame();
    },
  };
} else {
  const { SimConnectTelemetryProvider, RUST_AIRCRAFT_TITLE_KEY } = require(runtime('telemetry-provider/simconnect-telemetry-provider.js'));
  const telemetry = new SimConnectTelemetryProvider();
  provider = {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {
      telemetry._handleRustSimvarStatus({ status: 'running' });
      telemetry._handleRustSystemState({ name: 'Sim', integer: 1 });
      telemetry._handleRustSystemEvent({ name: 'SimStart' });
    },
    stop: async () => {},
    frame: (t: number) => {
      const { raFt, altFt, lat, lon } = approach(flightTickFor(t));
      telemetry._handleRustSimvarSnapshot({
        values: {
          [RUST_AIRCRAFT_TITLE_KEY]: 'Boeing 737-800',
          lat, lon, altMsl: altFt, ra: raFt, wow: 0, ias: 138, gs: 140, vs: -700 / 60,
          heading: 0.4, pitch: -2.5, bank: 0.2, gearHandle: 1, flaps: 100, flapsIndex: 4,
          eng1Combustion: 1, eng2Combustion: 1, parkingBrake: 0,
          // SIM DISABLED stays clear; only the camera state reports a menu.
          paused: 0, cameraState: frozen(t) ? 12 : 2,
        },
        updatedAt: new Date(clock.get()).toISOString(),
      });
      return telemetry.nextFrame();
    },
  };
}

const shutdown = new AbortController();
runSimbridgeCore({
  provider: {
    capabilities: provider.capabilities,
    start: provider.start,
    stop: provider.stop,
    nextFrame: async () => {
      tick++;
      clock.advance(100);
      if (tick === 100) recordingBy10s = writer.isRecording();
      if (tick === 931) {
        shutdown.abort('test_complete');
        return new Promise(() => {});
      }
      return provider.frame(tick);
    },
  },
  pollRateMs: 1, wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
}).then(() => {
  assert.ok(recordingBy10s, 'the approach must be recording before the freeze');
  const flare = writesBetween(301, 310);
  const firstSecond = writesBetween(FREEZE_START, FREEZE_START + 9);
  const secondsTwoAndThree = writesBetween(FREEZE_START + 10, FREEZE_START + 29);
  const steady = writesBetween(FREEZE_START + 30, FREEZE_END);
  const resumed = writesBetween(FREEZE_END + 1, FREEZE_END + 20);
  const counts = { flare, firstSecond, secondsTwoAndThree, steady, resumed };
  assert.ok(flare >= 9, `below 50 ft the live approach records at 10 Hz: ${JSON.stringify(counts)}`);
  if (mode === 'xplane-pause') {
    assert.ok(firstSecond <= 2, `the X-Plane pause report holds 1 Hz at once: ${JSON.stringify(counts)}`);
  }
  // Without the menu report the values alone would need 3 s.
  assert.ok(secondsTwoAndThree <= 3, `the freeze is held at 1 Hz within a second: ${JSON.stringify(counts)}`);
  assert.ok(steady >= 54 && steady <= 58, `57 frozen seconds write about one row a second: ${JSON.stringify(counts)}`);
  assert.ok(resumed >= 18, `the resumed flare returns to 10 Hz: ${JSON.stringify(counts)}`);
  console.log('TEST:recording_sampling_pass:' + mode + ':' + JSON.stringify(counts));
}).catch(error => { console.error(error); process.exitCode = 1; });
export {};
