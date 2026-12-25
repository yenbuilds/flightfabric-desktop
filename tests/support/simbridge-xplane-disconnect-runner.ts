/** Exercise X-Plane connection loss with the desktop and the real recorders still running. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = (...parts: string[]) => path.join(__dirname, '../../backend', ...parts);
const clock = require(runtime('core/time-source.js')).createFixedSource(1_800_000_000_000);
const eventBus = require(runtime('core/event-bus.js'));
const writer = require(runtime('flight-recording/csv/flight-csv-writer.js'));
const { verifyRecordingBundleStatusWithCsvBuffer } = require(runtime('flight-recording/bundle/recording-bundle-status.js'));
const { XPlaneTelemetryProvider } = require(runtime('telemetry-provider/xplane-telemetry-provider.js'));
const telemetry = new XPlaneTelemetryProvider();
const shutdown = new AbortController();

let tick = -1;
let recording;
let rowsAtClose;
const ended = [];
const terminal = [];
const saved = new Promise<void>(resolve => {
  eventBus.on('telemetry:flightRecording', message => {
    if (!message.endReason) return;
    terminal.push(message.status);
    if (message.status === 'stopped' || message.status === 'error') resolve();
  });
});
eventBus.on('flight:ended', ({ flightId, reason }) => ended.push({ tick, flightId, reason }));

// Level at FL350 over the sea, 450 kt north.
const cruise = {
  aircraftDescription: 'Boeing 737-800',
  aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
  paused: 0, inReplay: 0, headingTrueDeg: 0, verticalVelocityMs: 0, lonDeg: 3,
  altMslM: 10668, altIndicatedFt: 35000, raFt: 35000, wow: 0, iasKts: 260, gsMs: 231.5,
  engineCount: 2, engineN1: [86, 86], engineRunning: [1, 1],
};
const { runSimbridgeCore } = require(runtime('core/simbridge-core.js'));
runSimbridgeCore({
  provider: {
    capabilities: { isMock: false, enableLandingRunner: false },
    start: async () => {}, stop: async () => telemetry.stop(),
    nextFrame: async () => {
      tick++;
      clock.advance(200);
      // Use the provider's socket-close reset twice. The first outage lasts
      // two seconds, the second outlasts the five-second grace period.
      if (tick === 40) {
        recording = writer.getStats();
        assert.ok(recording?.rowCount > 1);
      }
      if (tick === 70) {
        assert.equal(writer.getStats().recordingSessionId, recording.recordingSessionId);
        rowsAtClose = writer.getStats().rowCount;
        assert.ok(rowsAtClose > recording.rowCount, 'sampling resumed in the same recording');
      }
      if (tick === 40 || tick === 70) telemetry._resetConnectionState();
      if (tick === 0 || tick === 50) telemetry._connected = telemetry._available = true;
      if (telemetry._connected && tick !== 50) {
        telemetry._data = { ...cruise, latDeg: 38 + tick * 0.2 * 450 / 216000 };
      }
      // The last live frame was tick 69. Tick 94 is exactly five seconds later.
      if (tick === 94) assert.equal(writer.getStats().rowCount, rowsAtClose, 'no offline samples');
      if (tick === 95) {
        assert.deepEqual(ended, [{ tick: 94, flightId: recording.flightId, reason: 'simconnect_disconnect:5s' }]);
        assert.equal(writer.isRecording(), false);
        await saved;
        assert.deepEqual(terminal, ['finalizing', 'stopped']);
        const verified = await verifyRecordingBundleStatusWithCsvBuffer(recording.filePath, fs.readFileSync(recording.filePath));
        assert.equal(verified.required, true);
        assert.equal(verified.healthy, true, verified.error);
        assert.equal(verified.certificate.recordingSessionId, recording.recordingSessionId);
        assert.equal(verified.certificate.endReason, ended[0].reason);
        shutdown.abort('test_complete');
        return new Promise(() => {});
      }
      return telemetry.nextFrame();
    },
  },
  pollRateMs: 1, wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
}).then(() => {
  console.log('TEST:recording_sampling_pass:xplane-close:');
}).catch(error => { console.error(error); process.exitCode = 1; });
export {};
