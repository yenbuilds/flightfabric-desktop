/** Real core/recorders with steady airborne telemetry and UI recording commands. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const mode = process.argv[2];
assert(['automatic', 'manual'].includes(mode));
const runtime = (...parts: string[]) => path.join(__dirname, '../../backend', ...parts);
const clock = require(runtime('core/time-source.js')).createFixedSource(1_800_000_000_000);
const eventBus = require(runtime('core/event-bus.js'));
const writer = require(runtime('flight-recording/csv/flight-csv-writer.js'));
const utils = require(runtime('core/runtime/simbridge-core-utils.js'));
const tickFrames = require(runtime('lifecycle/tick-frame.js'));
const originalFactory = tickFrames.createTickFrameFactory;
tickFrames.createTickFrameFactory = options => originalFactory({ ...options, monotonicTimeSource: { now: clock.get } });
const counts = { inactiveBuilds: 0, initialWrites: 0, restartedWrites: 0, inactiveEvaluations: 0, inactivePositions: 0 };
let tick = -1;
// A reconnect acknowledges the subscription before publishing its first mode values.
// Review eight seconds of playback after manually stopping the airborne flight.
const replayState = () => tick >= 55 && tick < 58 ? null
  : tick < 20 || (tick >= 68 && tick < 74) || (tick >= 120 && tick < 160);
const pauseState = () => tick >= 55 && tick < 60 ? null : false;
let recordedReplay = false;
let recordedBeforeModeUpdate = false;
let replayReported = false;
eventBus.on('telemetry:simState', state => {
  if (state.inReplay === true && state.inMenu === true && state.inFlightContext === false) replayReported = true;
});
const buildSample = utils.buildVreEnrichedFrame;
utils.buildVreEnrichedFrame = args => {
  if (!writer.isRecording()) counts.inactiveBuilds++;
  return buildSample(args);
};
const buildEvaluation = utils.buildVreEvaluationFrame;
utils.buildVreEvaluationFrame = args => {
  if (!writer.isRecording()) counts.inactiveEvaluations++;
  return buildEvaluation(args);
};
const writeSample = writer.writeSample;
writer.writeSample = sample => {
  if (replayState() === true) recordedReplay = true;
  if (replayState() === null || pauseState() === null) recordedBeforeModeUpdate = true;
  assert.equal(writer.isRecording(), true);
  assert.equal(sample.onGround, false);
  assert.equal(sample.ias, 210);
  assert.equal(sample.altMsl, 10000);
  const accepted = writeSample(sample);
  assert.equal(accepted, true);
  if (tick < 80) counts.initialWrites++;
  else counts.restartedWrites++;
  return accepted;
};
eventBus.on('telemetry:position', () => { if (!writer.isRecording()) counts.inactivePositions++; });
let latestFlightTime: any = null;
let latestRecordingStatus: any = null;
eventBus.on('telemetry:flightTime', message => { latestFlightTime = message; });
eventBus.on('telemetry:flightRecording', message => { latestRecordingStatus = message; });
// Use the same authorized message callback and handlers as the UI. The fake
// client avoids network timing; server and recording lifecycle remain real.
const bootstrap = require(runtime('core/connections/ws-bootstrap.js'));
const createWsServer = bootstrap.createWsServer;
let dispatch;
bootstrap.createWsServer = options => { dispatch = options.onClientMessage; return createWsServer(options); };
const replies: any[] = [];
const client = { __ffPrivilegedClient: true, send: value => replies.push(JSON.parse(value)) };
async function command(type: string) {
  const before = replies.length;
  await dispatch(client, { type });
  assert.ok(replies.slice(before).some(reply => reply.success === true), JSON.stringify(replies.slice(before)));
}
const shutdown = new AbortController();
const aircraft = 'Boeing 737-800';
const aircraftConfigPath = 'Aircraft/Laminar Research/Boeing 737-800/b738.acf';
const variantPath = 'Aircraft/B737-800X/b738.acf';
const { XPlaneTelemetryProvider } = require(runtime('telemetry-provider/xplane-telemetry-provider.js'));
const identityProvider = new XPlaneTelemetryProvider();
let originalFlightId: string;
let reconnectedFlightId: string;
let restartedFlightId: string;
let changedAircraftFlightId: string;
eventBus.on('flight:ended', ({ flightId, reason }) => {
  if (reason?.startsWith('aircraft_change:')) changedAircraftFlightId = flightId;
});
const { runSimbridgeCore } = require(runtime('core/simbridge-core.js'));
runSimbridgeCore({
  provider: {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {}, stop: async () => {},
    nextFrame: async () => {
      tick++;
      clock.advance(200);
      // These two subscribed datarefs can arrive in either order on each socket.
      if (tick === 45) await identityProvider.stop();
      if (tick === 0 || tick === 55) {
        const pathFirst = tick === 0 ? mode === 'automatic' : mode === 'manual';
        identityProvider._data = pathFirst
          ? { aircraftAcfRelativePath: aircraftConfigPath }
          : { aircraftDescription: aircraft };
      }
      if (mode === 'manual' && tick === 278) identityProvider._data = { aircraftDescription: aircraft };
      if (mode === 'manual' && tick === 285) {
        // The restarted flight sees the stock file before the same-name variant
        // loads, even if the stock description never returns on this socket.
        await identityProvider.stop();
        identityProvider._data = { aircraftAcfRelativePath: aircraftConfigPath };
      }
      if (tick === 60 || (mode === 'automatic' && tick === 475)) {
        identityProvider._data = { aircraftDescription: aircraft, aircraftAcfRelativePath: aircraftConfigPath };
      }
      if (tick === (mode === 'manual' ? 315 : 455)) {
        identityProvider._data = { aircraftDescription: aircraft, aircraftAcfRelativePath: variantPath };
      }
      const { aircraftLoadedName } = (await identityProvider.nextFrame()).simconnect;
      if (tick === 40) {
        if (mode === 'manual') {
          assert.equal(writer.isRecording(), false);
          assert.equal(latestRecordingStatus?.status, 'stopped', 'automatic recording off must report a stopped recorder');
          assert.ok(latestFlightTime?.elapsedSec > 0, 'live flight time must advance independently of recording');
          assert.equal(counts.initialWrites, 0, 'the advancing flight timer must not save samples before manual start');
          await command('startRecording');
        }
        assert.equal(writer.isRecording(), true, 'automatic or manual start must activate the real recorder');
        originalFlightId = writer.getStats().flightId;
      }
      if (tick === 65) reconnectedFlightId = writer.getStats()?.flightId;
      if (tick === 80) {
        assert.ok(counts.initialWrites > 0, 'starting mid-flight must produce samples');
        await command('endFlightManual');
        assert.equal(writer.isRecording(), false);
      }
      if (tick === 280) {
        assert.equal(writer.isRecording(), false, 'manual end must still suppress the same aircraft after the 30-second startup cooldown');
        await command('startRecording');
        assert.equal(writer.isRecording(), true);
        restartedFlightId = writer.getStats().flightId;
      }
      if (mode === 'automatic' && tick === 295) await command('endFlightManual');
      if (mode === 'automatic' && tick === 455) assert.equal(writer.isRecording(), false);
      if (mode === 'automatic' && tick === 465) {
        assert.equal(writer.isRecording(), true, 'loading a different file with the same name re-arms automatic recording');
        restartedFlightId = writer.getStats().flightId;
      }
      if (tick === (mode === 'manual' ? 320 : 480)) {
        assert.ok(counts.restartedWrites > 0, 'a later start must resume sample preparation');
        shutdown.abort('test_complete');
        return new Promise(() => {});
      }
      // Level flight at 210 kt, 10,000 ft MSL / 9,500 ft AGL. Advance north
      // at the declared groundspeed; no synthetic touchdown or scoring event.
      const lat = 49 + tick * 0.2 * 210 * 1.687809857 / 364000;
      const connected = tick < 45 || tick >= 55;
      const inFlightContext = connected && replayState() === false && pauseState() === false;
      return {
        paused: pauseState(), inMenu: !inFlightContext, inReplay: replayState(), assists: { slewActive: false },
        wow: false, lat, lon: 2.55, alt_msl: 10000,
        pitch: 0.035, bank: 0, heading: 0, attitudeValid: true,
        ias: 210, gs: 210, ra: 9500 / 3.280839895, vs: 0,
        display: { iasKts: 210, gsKts: 210, raFt: 9500, vsFpm: 0 },
        simconnect: { connected, inFlightContext,
          simRunning: true, aircraftLoadedName, lat, lon: 2.55, hdgTrueDeg: 0 },
        fdm: { anyEngineRunning: true, eng1N1: 60, eng2N1: 60 },
        surface: { valid: true, onGround: false, onRunway: false, runwayLike: false },
      };
    },
  },
  pollRateMs: 1, wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
}).then(() => {
  assert.ok(originalFlightId);
  assert.equal(recordedReplay, false, 'native playback must never add samples, including during an active flight');
  assert.equal(recordedBeforeModeUpdate, false, 'a subscription acknowledgement alone cannot resume recording live samples');
  assert.ok(replayReported, 'the desktop receives the reason that cockpit controls are unavailable');
  assert.equal(reconnectedFlightId, originalFlightId, 'two seconds offline in the same aircraft must preserve the recording');
  assert.ok(restartedFlightId);
  assert.equal(changedAircraftFlightId, restartedFlightId, 'a different aircraft file with the same title ends the flight');
  assert.equal(counts.inactiveBuilds, 0, 'no recording sample may be prepared while the recorder is inactive');
  assert.ok(counts.inactivePositions > 0, 'live position updates must continue without recording');
  if (mode === 'manual') assert.ok(counts.inactiveEvaluations > 0, 'sampling evaluation must continue before a manual start');
  console.log('TEST:recording_sampling_pass:' + mode + ':' + JSON.stringify(counts));
}).catch(error => { console.error(error); process.exitCode = 1; });
export {};
