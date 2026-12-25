/**
 * Stock 737 at a stand. `parked`: cold parked footage and a paused shutdown.
 * `pushback`: a 30 s tow with engines off, two minutes stopped while the crew
 * prepares the start, 40 s at idle, then a shutdown.
 * `tow`: the same tow, after which the engines are never started.
 */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const runtime = (...parts: string[]) => path.join(__dirname, '../../backend', ...parts);
const clock = require(runtime('core/time-source.js')).createFixedSource(1_800_000_000_000);
const eventBus = require(runtime('core/event-bus.js'));
const writer = require(runtime('flight-recording/csv/flight-csv-writer.js'));
const { XPlaneTelemetryProvider } = require(runtime('telemetry-provider/xplane-telemetry-provider.js'));
const { runSimbridgeCore } = require(runtime('core/simbridge-core.js'));
const telemetry = new XPlaneTelemetryProvider();
telemetry._connected = true;
telemetry._available = true;
const mode = (['pushback', 'tow'].includes(process.argv[2]) ? process.argv[2] : 'parked') as 'parked' | 'pushback' | 'tow';
const lastSecond = { parked: 264, pushback: 254, tow: 640 }[mode];
let second = -1;
let activeBeforeReplay = false;
let activeBeforeStart = false;
const ended: Array<{ second: number; reason: string }> = [];
eventBus.on('flight:ended', ({ reason }) => ended.push({ second, reason }));
const shutdown = new AbortController();
runSimbridgeCore({
  provider: {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {}, stop: async () => {},
    nextFrame: async () => {
      second++;
      clock.advance(1000);
      if (second === 40) activeBeforeReplay = writer.isRecording();
      if (second === 149) activeBeforeStart = writer.isRecording() && ended.length === 0;
      if (second === lastSecond) {
        shutdown.abort('test_complete');
        return new Promise(() => {});
      }
      if (mode !== 'parked') {
        const towing = second < 30;
        const running = mode === 'pushback' && second >= 150 && second < 190 ? 1 : 0;
        const n1 = mode === 'tow' || second < 150 ? 0 : running ? 20 : Math.max(0, 20 - (second - 190));
        telemetry._data = {
          aircraftDescription: 'Boeing 737-800',
          aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
          // Pushed tail-first at 1.3 m/s (2.5 kt), about 39 m, then held.
          latDeg: -33.933 + 0.0000117 * Math.min(second, 30), lonDeg: 151.181,
          altMslM: 6, altIndicatedFt: 20, raFt: 0, wow: 1,
          iasKts: 0, gsMs: towing ? 1.3 : 0, verticalVelocityMs: 0, headingTrueDeg: 155,
          gearHandleDown: 1, gearDeploy: [1, 1, 1], parkingBrakeRatio: towing ? 0 : 1,
          gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
          gForce: 1, engineCount: 2, engineN1: [n1, n1], engineRunning: [running, running],
          inReplay: 0, paused: 0,
        };
        return telemetry.nextFrame();
      }
      // Twenty live seconds of shutdown, 70 s of parked replay, 20 s live,
      // and 70 s paused. The final uninterrupted live period starts at 200 s.
      const running = second < 20 ? 1 : 0;
      const n1 = running ? 20 : Math.max(0, 20 - (second - 20));
      telemetry._data = {
        aircraftDescription: 'Boeing 737-800',
        aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
        latDeg: -33.933, lonDeg: 151.181, altMslM: 6, altIndicatedFt: 20, raFt: 0, wow: 1,
        iasKts: 0, gsMs: 0, verticalVelocityMs: 0, headingTrueDeg: 155,
        gearHandleDown: 1, gearDeploy: [1, 1, 1], parkingBrakeRatio: 1,
        gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
        gForce: 1, engineCount: 2, engineN1: [n1, n1], engineRunning: [running, running],
        inReplay: second >= 40 && second < 110 ? 1 : 0,
        paused: second >= 130 && second < 200 ? 1 : 0,
      };
      return telemetry.nextFrame();
    },
  },
  pollRateMs: 1, wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
}).then(() => {
  if (mode === 'pushback') {
    assert.ok(activeBeforeStart, 'a pushback with engines off must not end the flight before an engine runs');
    assert.deepEqual(ended, [{ second: 250, reason: 'parked_engines_off:60s' }]);
    console.log('TEST:recording_sampling_pass:pushback:');
    return;
  }
  if (mode === 'tow') {
    // Stopped from 32 s (the phase settles to PARKED two frames after the tow):
    // without an engine start the longer never-run dwell closes the session.
    assert.ok(activeBeforeStart, 'a tow with engines off must not end the flight after only a minute');
    assert.deepEqual(ended, [{ second: 632, reason: 'parked_engines_off:600s' }]);
    console.log('TEST:recording_sampling_pass:tow:');
    return;
  }
  assert.ok(activeBeforeReplay, 'the recorder must already be active at the stand');
  assert.deepEqual(ended, [{ second: 260, reason: 'parked_engines_off:60s' }]);
  console.log('TEST:recording_sampling_pass:parked:');
}).catch(error => { console.error(error); process.exitCode = 1; });
export {};
