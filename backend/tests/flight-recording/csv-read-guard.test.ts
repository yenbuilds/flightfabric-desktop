const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs') as typeof import('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
import { createLandingSummaryReader, readFlightSummary } from '../../flight-recording/analysis/read-flight-summary';

const {
  flushActiveCsvBeforeDirectoryRead,
  flushActiveCsvBeforeRead,
  getActiveCsvPath,
  getFinalizingCsvPath,
  isActiveCsvPath,
  isFinalizingCsvPath,
} = require('../../flight-recording/csv/csv-read-guard.js');

function buildWriter(filePath, overrides = {}) {
  return {
    isRecording() {
      return true;
    },
    getStats() {
      return { filePath };
    },
    async flush() {
      return true;
    },
    ...overrides,
  };
}

test('csv-read-guard identifies active CSV paths using platform path semantics', () => {
  const activePath = path.join('C:\\Flight Fabric', 'Flight Logs', 'active.csv');
  const writer = buildWriter(activePath);
  const requestedPath = process.platform === 'win32' ? activePath.toUpperCase() : activePath;

  assert.equal(getActiveCsvPath(writer), path.resolve(activePath));
  assert.equal(isActiveCsvPath(writer, requestedPath), true);
  assert.equal(isActiveCsvPath(writer, path.join(path.dirname(activePath), 'other.csv')), false);
});

test('flushActiveCsvBeforeRead flushes only when the requested CSV is active', async () => {
  const activePath = path.join('C:\\Flight Fabric', 'Flight Logs', 'active.csv');
  let flushCount = 0;
  const writer = buildWriter(activePath, {
    async flush() {
      flushCount += 1;
      return true;
    },
  });

  assert.equal(await flushActiveCsvBeforeRead(writer, path.join(path.dirname(activePath), 'other.csv')), true);
  assert.equal(flushCount, 0);

  assert.equal(await flushActiveCsvBeforeRead(writer, activePath), true);
  assert.equal(flushCount, 1);
});

test('flushActiveCsvBeforeRead fails closed if active writer cannot flush', async () => {
  const activePath = path.join('C:\\Flight Fabric', 'Flight Logs', 'active.csv');
  const writer = buildWriter(activePath, {
    async flush() {
      return false;
    },
  });

  assert.equal(await flushActiveCsvBeforeRead(writer, activePath), false);
});

test('flushActiveCsvBeforeDirectoryRead returns active path and readiness', async () => {
  const activePath = path.join('C:\\Flight Fabric', 'Flight Logs', 'active.csv');
  let flushCount = 0;
  const writer = buildWriter(activePath, {
    async flush() {
      flushCount += 1;
      return true;
    },
  });

  const ready = await flushActiveCsvBeforeDirectoryRead(writer);
  assert.equal(ready.ready, true);
  assert.equal(ready.activeCsvPath, path.resolve(activePath));
  assert.equal(flushCount, 1);

  const inactive = await flushActiveCsvBeforeDirectoryRead(buildWriter(activePath, {
    isRecording() {
      return false;
    },
  }));
  assert.equal(inactive.ready, true);
  assert.equal(inactive.activeCsvPath, null);
});

test('csv-read-guard fails closed while a requested CSV is finalizing', async () => {
  const finalizingPath = path.join('C:\\Flight Fabric', 'Flight Logs', 'finalizing.csv');
  const writer = buildWriter(finalizingPath, {
    isRecording() {
      return false;
    },
    isFinalizing() {
      return true;
    },
    getFinalizingStats() {
      return { filePath: finalizingPath };
    },
  });

  assert.equal(getFinalizingCsvPath(writer), path.resolve(finalizingPath));
  assert.equal(isFinalizingCsvPath(writer, finalizingPath), true);
  assert.equal(await flushActiveCsvBeforeRead(writer, finalizingPath), false);
  const directory = await flushActiveCsvBeforeDirectoryRead(writer);
  assert.equal(directory.ready, false);
  assert.equal(directory.activeCsvPath, path.resolve(finalizingPath));
});

function landingSummaryFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-active-landing-summary-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'telemetry.csv');
  const recordingSessionId = 'circuit-a';
  // A projection of the writer's manifest and circuit rows, with one quoted event label.
  const rows = [
    'record_type,recording_session_id,ts,alt_msl_ft,ias_kts,rule_id,label,severity,duration_ms',
    'RECORDING_MANIFEST,circuit-a,1700000000000,,,,,,',
    'SAMPLE,,1700000000000,60,10,,,,',
    'SAMPLE,,1700000220000,1500,105,,,,',
    'FLIGHT_VIOLATION_START,,1700000330000,,,unstable_bank,"Bank angle, on final",warning,',
    'FLIGHT_VIOLATION_END,,1700000334500,,,unstable_bank,,,4500',
    'SAMPLE,,1700000400000,65,56,,,,',
    'LANDING,,1700000420000,,,,,,',
  ];
  fs.writeFileSync(filePath, rows.join('\r\n') + '\r\n');
  const stat = fs.statSync(filePath);
  return { filePath, recordingSessionId, fileSizeBytes: stat.size, creationIdentity: { dev: stat.dev, ino: stat.ino } };
}

test('the isolated landing summary matches the flushed recording while the writer keeps appending', async (t) => {
  const recording = landingSummaryFixture(t);
  const expected = readFlightSummary(recording.filePath);
  const reader = createLandingSummaryReader({
    flushActiveBundle: async () => true,
    getStats() {
      fs.appendFileSync(recording.filePath, 'GO_AROUND,,1700000500000,,,,,,\r\n');
      return recording;
    },
  });
  const spawned = once(process, 'worker');
  let received;
  await reader.publish(recording, (summary) => { received = summary; });
  const [worker] = await spawned;
  assert.ok(worker.resourceLimits);
  assert.deepEqual(received, expected);
  assert.equal(received.go_around_count, 0);
  assert.equal(received.violations[0].duration_ms, 4500);
  assert.equal(readFlightSummary(recording.filePath).go_around_count, 1);
});

test('a superseded landing settles before its old flush and a new landing receives its own summary', async (t) => {
  const recording = landingSummaryFixture(t);
  let rejectOldFlush: (error: Error) => void;
  const pendingFlush = new Promise<boolean>((_, reject) => { rejectOldFlush = reject; });
  let flush = () => pendingFlush;
  const reader = createLandingSummaryReader({ flushActiveBundle: () => flush(), getStats: () => recording });
  const received: string[] = [];
  const first = reader.publish(recording, () => received.push('old'));
  flush = async () => true;
  const second = reader.publish(recording, () => received.push('new'));
  await first;
  rejectOldFlush(new Error('previous recorder stopped'));
  await second;
  assert.deepEqual(received, ['new']);
});

test('cancelling or losing a running worker settles the landing and allows a fresh summary', async (t) => {
  const recording = landingSummaryFixture(t);
  const reader = createLandingSummaryReader({ flushActiveBundle: async () => true, getStats: () => recording });
  const received: string[] = [];
  const spawned = once(process, 'worker');
  const first = reader.publish(recording, () => received.push('cancelled'));
  const [worker] = await spawned;
  const exited = once(worker, 'exit');
  reader.cancel();
  await first;
  await exited;
  const nextSpawn = once(process, 'worker');
  const failed = assert.rejects(reader.publish(recording, () => received.push('terminated')), /exited/);
  const [nextWorker] = await nextSpawn;
  await nextWorker.terminate();
  await failed;
  await reader.publish(recording, () => received.push('fresh'));
  assert.deepEqual(received, ['fresh']);
});

test('flush failure, writer changes and mismatched disk identity never publish a summary', async (t) => {
  const recording = landingSummaryFixture(t);
  let flushed = false;
  let stats = recording;
  const reader = createLandingSummaryReader({ flushActiveBundle: async () => flushed, getStats: () => stats });
  const unexpected = () => assert.fail('unexpected landing summary');
  await reader.publish(recording, unexpected);
  flushed = true;
  stats = { ...recording, filePath: path.join(path.dirname(recording.filePath), 'next.csv') };
  await reader.publish(recording, unexpected);
  stats = { ...recording, recordingSessionId: 'circuit-b' };
  await reader.publish(recording, unexpected);
  await assert.rejects(reader.publish(stats, unexpected), /recording identity changed/);
  stats = recording;
  await assert.rejects(reader.publish({ ...recording, creationIdentity: { dev: -1, ino: -1 } }, unexpected), /file was replaced/);
  let summaryReceived = false;
  await reader.publish(recording, () => { summaryReceived = true; });
  assert.equal(summaryReceived, true);
});

test('the landing deadline also covers a stalled flush and ignores its late result', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let completeFlush: (ok: boolean) => void;
  const reader = createLandingSummaryReader({
    flushActiveBundle: () => new Promise<boolean>((resolve) => { completeFlush = resolve; }),
    getStats: () => assert.fail('expired flush cannot open a recording'),
  });
  const expired = assert.rejects(reader.publish(
    { filePath: 'unopened.csv', recordingSessionId: 'expired' }, () => assert.fail('expired summary'),
  ), /timed out/);
  t.mock.timers.tick(3 * 60_000);
  await expired;
  completeFlush(true);
  await Promise.resolve();
});

test('Stop during a landing flush publishes only after the same recording is certified complete', async (t) => {
  const recording = landingSummaryFixture(t);
  let rejectFlush: (failure: Error) => void;
  const reader = createLandingSummaryReader({
    flushActiveBundle: () => new Promise<boolean>((_, reject) => { rejectFlush = reject; }),
    getStats: () => null,
    isFinalizing: id => id === recording.recordingSessionId,
  });
  const received: string[] = [];
  const clean = reader.publish(recording, () => received.push('certified'));
  reader.recordingFinalized('another-flight', recording);
  assert.deepEqual(received, []);
  reader.recordingFinalized(recording.recordingSessionId, recording);
  rejectFlush(new Error('writer already closed'));
  await clean;
  assert.deepEqual(received, ['certified']);

  const degraded = reader.publish(recording, () => received.push('degraded'));
  rejectFlush(new Error('recorder closing'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  reader.recordingFinalized(recording.recordingSessionId, null);
  await degraded;
  assert.deepEqual(received, ['certified']);
});

export {};
