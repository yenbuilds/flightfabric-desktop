'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createHistoryIndexCoordinator } = require('../../history-index/history-index-coordinator.js');
const timelineGenerator = require('../../events/timeline-generator.js');
const { getFlightRecordsFromCsvFile } = require('../../landing/flight-logbook.js');

// Synthetic 60-second cruise bundle; see the fixture folder's provenance.json.
const CRUISE_BUNDLE_FIXTURE = path.resolve(
  'tests', 'fixtures', 'update-data-compatibility', 'v0.10.0-recording', '2026-09-24_03-00-00Z--e77136e2',
);
const SCAN_TIMEOUT_MS = 3 * 60 * 1000;

async function waitForCompletion(coordinator, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = coordinator.getStatus();
    if (!status.busy) return status;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('history coordinator did not finish');
}

function createMemoryStore() {
  const sources = new Map();
  const calls = [];
  let clearCount = 0;
  return {
    calls,
    get clearCount() { return clearCount; },
    close() {},
    clearDerivedHistoryIndex() {
      clearCount += 1;
      sources.clear();
    },
    getCounts() {
      return {
        sources: sources.size,
        flights: calls.reduce((total, call) => total + call.flights.length, 0),
        landings: calls.reduce((total, call) => total + call.landings.length, 0),
      };
    },
    getFlightsSourceByPath(filePath) { return sources.get(filePath) || null; },
    getLandingsSourceByPath(filePath) { return sources.get(filePath) || null; },
    pruneMissingSources() { return 0; },
    pruneMissingLandingSources() { return 0; },
    replaceSourceIndex(input) {
      calls.push(input);
      sources.set(input.source.filePath, {
        ...input.source,
        csvPath: input.source.filePath,
      });
    },
  };
}

// Files listed newest first, so the coordinator scans them in the given order.
function writeSources(root, names) {
  return names.map((name, index) => {
    const filePath = path.join(root, name);
    fs.writeFileSync(filePath, name);
    const modified = new Date(Date.UTC(2026, 9, 1) - index * 60_000);
    fs.utimesSync(filePath, modified, modified);
    const stat = fs.statSync(filePath);
    return { filePath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
  });
}

// Stands in for worker_threads.Worker. Like a real worker, it emits 'exit'
// once after terminate(); tests emit late or stale events explicitly.
function createFakeScanWorkers() {
  const workers = [];
  const spawnFailures = [];
  return {
    workers,
    failNextSpawn() { spawnFailures.push(new Error('worker unavailable')); },
    spawn() {
      if (spawnFailures.length > 0) throw spawnFailures.shift();
      const listeners = { message: [], error: [], exit: [] };
      let exited = false;
      const worker = {
        requests: [],
        terminateCalls: 0,
        on(event, listener) { listeners[event].push(listener); return worker; },
        postMessage(message) { worker.requests.push(message); },
        terminate() {
          worker.terminateCalls += 1;
          if (!exited) {
            exited = true;
            setImmediate(() => worker.emit('exit', 1));
          }
          return Promise.resolve(1);
        },
        emit(event, value) { for (const listener of listeners[event]) listener(value); },
        reply(result = {}) {
          worker.emit('message', { ok: true, flight: null, landings: [], takeoffs: [], ...result });
        },
      };
      workers.push(worker);
      return worker;
    },
  };
}

// Polls with setImmediate so it keeps working while setTimeout is mocked.
async function waitUntil(predicate, label) {
  for (let turn = 0; turn < 10_000; turn += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function settleTurns(count = 5) {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

test('history coordinator checkpoints newest-first and prefers summaries over deep scans', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-indexer-'));
  try {
    const olderPath = path.join(root, 'older.csv');
    const newerPath = path.join(root, 'newer.csv');
    fs.writeFileSync(olderPath, 'old');
    fs.writeFileSync(newerPath, 'new');
    const olderStat = fs.statSync(olderPath);
    const initialNewerStat = fs.statSync(newerPath);
    fs.utimesSync(newerPath, new Date(initialNewerStat.atimeMs), new Date(initialNewerStat.mtimeMs + 1000));
    const newerStat = fs.statSync(newerPath);
    const store = createMemoryStore();
    const deepScanned = [];
    const written = [];
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      readHistorySummary(source) {
        return source.filePath === newerPath
          ? { flight: { filePath: newerPath, flightId: 'newer', timestamp: new Date(20).toISOString() }, landings: [] }
          : null;
      },
      writeHistorySummary(source) { written.push(source.filePath); return true; },
      buildListedCsvFlightFromPath(filePath) {
        deepScanned.push(filePath);
        return { filePath, flightId: 'older', timestamp: new Date(10).toISOString() };
      },
      async getLandingsFromCsvFile() {
        return [{ id: 'landing', timestamp: new Date(11).toISOString(), timestampMs: 11, vsFpm: -200 }];
      },
    });

    const started = coordinator.start([
      { filePath: olderPath, mtimeMs: olderStat.mtimeMs, sizeBytes: olderStat.size },
      { filePath: newerPath, mtimeMs: newerStat.mtimeMs, sizeBytes: newerStat.size },
    ]);
    assert.equal(started.busy, true, 'start must return before source analysis completes');
    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.summaryHits, 1);
    assert.equal(complete.deepScans, 1);
    assert.equal(complete.indexedFiles, 2);
    assert.deepEqual(store.calls.map((call) => path.basename(call.source.filePath)), ['newer.csv', 'older.csv']);
    assert.deepEqual(deepScanned, [olderPath]);
    assert.deepEqual(written, [olderPath]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history coordinator does not commit a source when landing parsing fails', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-landing-failure-'));
  try {
    const csvPath = path.join(root, 'flight.csv');
    fs.writeFileSync(csvPath, 'flight');
    const stat = fs.statSync(csvPath);
    const store = createMemoryStore();
    let summariesWritten = 0;
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      readHistorySummary: () => null,
      writeHistorySummary() { summariesWritten += 1; return true; },
      buildListedCsvFlightFromPath: () => ({
        filePath: csvPath,
        flightId: 'flight',
        timestamp: new Date(1).toISOString(),
      }),
      async getLandingsFromCsvFile() {
        throw new Error('malformed landing CSV');
      },
    });

    coordinator.start([{ filePath: csvPath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size }]);
    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.failures, 1);
    assert.equal(complete.indexedFiles, 0);
    assert.equal(summariesWritten, 0);
    assert.equal(store.calls.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history coordinator rebuild clears only the derived store and reuses summaries', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-rebuild-'));
  try {
    const csvPath = path.join(root, 'flight.csv');
    fs.writeFileSync(csvPath, 'flight');
    const stat = fs.statSync(csvPath);
    const store = createMemoryStore();
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      readHistorySummary: () => ({
        flight: { filePath: csvPath, flightId: 'flight', timestamp: new Date(1).toISOString() },
        landings: [],
      }),
      writeHistorySummary: () => true,
      buildListedCsvFlightFromPath() { throw new Error('deep scan should not run'); },
      async getLandingsFromCsvFile() { throw new Error('deep scan should not run'); },
    });

    coordinator.start([{ filePath: csvPath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size }], { rebuild: true });
    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.summaryHits, 1);
    assert.equal(complete.deepScans, 0);
    assert.equal(store.clearCount, 1);
    assert.equal(fs.existsSync(csvPath), true, 'rebuild must never remove the authoritative CSV');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history coordinator persists the authoritative catalog identity when a migrated summary embeds an old fingerprint', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-migrated-summary-'));
  try {
    const csvPath = path.join(root, 'telemetry.csv');
    fs.writeFileSync(csvPath, 'flight');
    const stat = fs.statSync(csvPath);
    const source = {
      filePath: csvPath,
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      bundleCatalogRevision: 200,
      bundleSizeBytes: 999,
    };
    const store = createMemoryStore();
    const options = {
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      readHistorySummary: () => ({
        flight: {
          filePath: csvPath,
          flightId: 'migrated-flight',
          timestamp: new Date(1).toISOString(),
          recordingBundleCatalogRevision: 100,
          recordingBundleSizeBytes: 999,
        },
        landings: [],
      }),
      writeHistorySummary: () => true,
      buildListedCsvFlightFromPath() { throw new Error('valid summary should avoid a deep scan'); },
      async getLandingsFromCsvFile() { throw new Error('valid summary should avoid a deep scan'); },
    };

    const firstCoordinator = createHistoryIndexCoordinator(options);
    firstCoordinator.start([source]);
    const first = await waitForCompletion(firstCoordinator);
    assert.equal(first.indexedFiles, 1);
    assert.equal(store.calls[0].source.mtimeMs, source.bundleCatalogRevision);

    // Model an app restart: coordinator memory is new, while SQLite state is
    // retained. The unchanged source must be recognized without re-indexing.
    const restartedCoordinator = createHistoryIndexCoordinator(options);
    restartedCoordinator.start([source]);
    const restarted = await waitForCompletion(restartedCoordinator);
    assert.equal(restarted.indexedFiles, 0);
    assert.equal(store.calls.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history coordinator cancellation stops between bundles without committing an in-flight scan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-cancel-'));
  try {
    const firstPath = path.join(root, 'first.csv');
    const secondPath = path.join(root, 'second.csv');
    fs.writeFileSync(firstPath, 'first');
    fs.writeFileSync(secondPath, 'second');
    const firstStat = fs.statSync(firstPath);
    const secondStat = fs.statSync(secondPath);
    let releaseScan;
    let signalScanStarted;
    const scanStarted = new Promise((resolve) => { signalScanStarted = resolve; });
    const scanGate = new Promise((resolve) => { releaseScan = resolve; });
    const scanned = [];
    const store = createMemoryStore();
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      readHistorySummary: () => null,
      writeHistorySummary: () => true,
      buildListedCsvFlightFromPath(filePath) {
        scanned.push(filePath);
        return { filePath, flightId: path.basename(filePath), timestamp: new Date(1).toISOString() };
      },
      async getLandingsFromCsvFile() {
        signalScanStarted();
        await scanGate;
        return [];
      },
    });

    coordinator.start([
      { filePath: firstPath, mtimeMs: firstStat.mtimeMs, sizeBytes: firstStat.size },
      { filePath: secondPath, mtimeMs: secondStat.mtimeMs, sizeBytes: secondStat.size },
    ]);
    await scanStarted;
    const cancelling = coordinator.cancel();
    releaseScan();
    const cancelled = await cancelling;

    assert.equal(cancelled.phase, 'cancelled');
    assert.equal(cancelled.busy, false);
    assert.equal(store.calls.length, 0);
    assert.equal(scanned.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('coordinator carries both debriefs through one reader, summary and source transaction', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-debriefs-'));
  try {
    const csvPath = path.join(root, 'both.csv');
    fs.writeFileSync(csvPath, 'both');
    const stat = fs.statSync(csvPath);
    const source = { filePath: csvPath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
    const store = createMemoryStore();
    let reads = 0;
    let summary = null;
    const takeoff = { id: 'departure', timestampMs: 10, analysis: { schemaVersion: 3 } };
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      buildListedCsvFlightFromPath: () => ({ filePath: csvPath, flightId: 'flight', timestamp: new Date(1).toISOString() }),
      readHistorySummary: () => summary,
      writeHistorySummary(_source, value) { summary = value; return true; },
      async getFlightRecordsFromCsvFile() {
        reads += 1;
        return { landings: [{ id: 'arrival', timestampMs: 20 }], takeoffs: [takeoff] };
      },
    });
    coordinator.start([source]);
    await waitForCompletion(coordinator);
    assert.equal(reads, 1);
    assert.deepEqual(store.calls[0].takeoffs, [takeoff]);
    assert.deepEqual(summary.takeoffs, [takeoff]);
    coordinator.start([source], { rebuild: true });
    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.summaryHits, 1);
    assert.equal(reads, 1, 'a rebuild reuses the validated portable summary without another CSV scan');
    assert.deepEqual(store.calls[1].takeoffs, [takeoff]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('production deep scans run in the scan worker and index exactly what the inline readers index', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-scan-worker-'));
  const mainThreadBuild = timelineGenerator.buildListedCsvFlightFromPath;
  try {
    const bundleDir = path.join(root, path.basename(CRUISE_BUNDLE_FIXTURE));
    fs.cpSync(CRUISE_BUNDLE_FIXTURE, bundleDir, { recursive: true });
    const csvPath = path.join(bundleDir, 'telemetry.csv');
    const stat = fs.statSync(csvPath);
    const source = { filePath: csvPath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
    async function indexWith(readers) {
      const store = createMemoryStore();
      const summaries = [];
      const coordinator = createHistoryIndexCoordinator({
        ...readers,
        openHistoryIndexStore: () => ({ success: true, store }),
        getFlightLogsDir: () => root,
        acquireBundleReadLease: () => ({ acquired: true, release() {} }),
        readHistorySummary: () => null,
        writeHistorySummary(_source, value) { summaries.push(value); return true; },
      });
      coordinator.start([source]);
      return { status: await waitForCompletion(coordinator, 30_000), calls: store.calls, summaries };
    }

    const inline = await indexWith({
      buildListedCsvFlightFromPath: mainThreadBuild,
      getFlightRecordsFromCsvFile,
    });
    // The production path must not parse on the backend thread.
    timelineGenerator.buildListedCsvFlightFromPath = () => {
      throw new Error('deep scan ran on the backend thread');
    };
    const worker = await indexWith({});

    assert.equal(worker.status.phase, 'complete');
    assert.equal(worker.status.failures, 0, worker.status.lastFailedFile);
    assert.equal(worker.status.deepScans, 1);
    assert.equal(worker.calls.length, 1);
    assert.equal(worker.calls[0].flights.length, 1, 'the cruise bundle is a listed flight');
    assert.deepEqual(worker.calls, inline.calls);
    assert.deepEqual(worker.summaries, inline.summaries);
  } finally {
    timelineGenerator.buildListedCsvFlightFromPath = mainThreadBuild;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('one scan worker serves a run, an invalid reply fails only its recording, and the worker stops with the run', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-scan-replies-'));
  try {
    const [cached, first, second] = writeSources(root, ['cached.csv', 'first.csv', 'second.csv']);
    const fake = createFakeScanWorkers();
    const store = createMemoryStore();
    const written = [];
    let summariesAvailable = false;
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      createScanWorker: fake.spawn,
      readHistorySummary: (source) => (summariesAvailable || source.filePath === cached.filePath
        ? { flight: null, landings: [] }
        : null),
      writeHistorySummary(source) { written.push(path.basename(source.filePath)); return true; },
    });

    coordinator.start([cached, first, second]);
    await waitUntil(() => fake.workers[0]?.requests.length === 1, 'first scan request');
    const [worker] = fake.workers;
    assert.deepEqual(worker.requests[0], { filePath: first.filePath, bypassCache: false, mtimeMs: first.mtimeMs });
    assert.equal(coordinator.getStatus().summaryHits, 1, 'the cached recording needed no worker');

    worker.reply({ landings: [{ id: 'arrival', timestampMs: 20 }] });
    await waitUntil(() => worker.requests.length === 2, 'second scan request');
    assert.equal(fake.workers.length, 1, 'one worker serves the whole run');
    worker.emit('message', { ok: true, flight: null, landings: 'not-a-list', takeoffs: [] });

    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.indexedFiles, 2);
    assert.equal(complete.deepScans, 1);
    assert.equal(complete.failures, 1);
    assert.equal(complete.lastFailedFile, 'second.csv');
    assert.deepEqual(store.calls.map((call) => call.landings.length), [0, 1]);
    assert.deepEqual(written, ['first.csv']);
    assert.ok(worker.terminateCalls >= 1, 'the worker is stopped when the run ends');

    summariesAvailable = true;
    coordinator.start([cached, first, second], { rebuild: true });
    const rebuilt = await waitForCompletion(coordinator);
    assert.equal(rebuilt.summaryHits, 3);
    assert.equal(fake.workers.length, 1, 'a run served entirely from summaries starts no worker');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cancelling a deep scan stops its worker at once without a failure or a late commit', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-scan-cancel-'));
  try {
    const sources = writeSources(root, ['first.csv', 'second.csv']);
    const fake = createFakeScanWorkers();
    const store = createMemoryStore();
    let summariesWritten = 0;
    const coordinator = createHistoryIndexCoordinator({
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      createScanWorker: fake.spawn,
      readHistorySummary: () => null,
      writeHistorySummary() { summariesWritten += 1; return true; },
    });

    coordinator.start(sources);
    await waitUntil(() => fake.workers[0]?.requests.length === 1, 'first scan request');
    // The worker never replies: cancellation must not wait for the parse.
    const cancelled = await coordinator.cancel();
    assert.equal(cancelled.phase, 'cancelled');
    assert.equal(cancelled.busy, false);
    assert.equal(cancelled.failures, 0);
    assert.equal(cancelled.lastFailedFile, '');
    assert.ok(fake.workers[0].terminateCalls >= 1);

    fake.workers[0].reply({ landings: [{ id: 'late' }] });
    await settleTurns();
    assert.equal(store.calls.length, 0);
    assert.equal(summariesWritten, 0);
    assert.equal(fake.workers[0].requests.length, 1, 'no further recording is sent after cancellation');

    coordinator.start(sources);
    await waitUntil(() => fake.workers[1]?.requests.length === 1, 'restarted scan request');
    fake.workers[1].reply();
    await waitUntil(() => fake.workers[1].requests.length === 2, 'restarted second request');
    fake.workers[1].reply();
    const complete = await waitForCompletion(coordinator);
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.indexedFiles, 2);
    assert.equal(complete.failures, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a stalled, crashed, exited or unstartable scan worker fails only its recording', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-history-scan-recovery-'));
  try {
    const sources = writeSources(root, ['stalled.csv', 'crashed.csv', 'exited.csv', 'unstartable.csv', 'healthy.csv']);
    const fake = createFakeScanWorkers();
    const store = createMemoryStore();
    const failures = [];
    const coordinator = createHistoryIndexCoordinator({
      Debug: { log: (_scope, event, payload) => { if (event === 'source_index_failed') failures.push(payload); } },
      openHistoryIndexStore: () => ({ success: true, store }),
      getFlightLogsDir: () => root,
      acquireBundleReadLease: () => ({ acquired: true, release() {} }),
      createScanWorker: fake.spawn,
      readHistorySummary: () => null,
      writeHistorySummary: () => true,
    });

    coordinator.start(sources);
    await waitUntil(() => fake.workers[0]?.requests.length === 1, 'stalled request');
    t.mock.timers.tick(SCAN_TIMEOUT_MS - 1);
    await settleTurns();
    assert.equal(coordinator.getStatus().failures, 0, 'the deadline has not passed yet');
    t.mock.timers.tick(1);
    await waitUntil(() => fake.workers[1]?.requests.length === 1, 'crashed request');
    const [stalled, crashed] = fake.workers;
    assert.ok(stalled.terminateCalls >= 1, 'the stalled worker is stopped');

    // Late events from the retired worker must not settle the newer scan.
    stalled.emit('message', { ok: true, flight: null, landings: [{ id: 'late' }], takeoffs: [] });
    stalled.emit('error', new Error('late failure'));
    stalled.emit('exit', 1);
    await settleTurns();
    assert.equal(coordinator.getStatus().currentFile, 'crashed.csv');
    assert.equal(coordinator.getStatus().failures, 1);

    crashed.emit('error', Object.assign(new Error('heap limit'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }));
    await waitUntil(() => fake.workers[2]?.requests.length === 1, 'exited request');
    fake.failNextSpawn();
    fake.workers[2].emit('exit', 1);
    await waitUntil(() => fake.workers[3]?.requests.length === 1, 'healthy request');
    fake.workers[3].reply({ landings: [{ id: 'arrival', timestampMs: 20 }] });
    await waitUntil(() => !coordinator.getStatus().busy, 'run completion');

    const complete = coordinator.getStatus();
    assert.equal(complete.phase, 'complete');
    assert.equal(complete.failures, 4);
    assert.equal(complete.indexedFiles, 1);
    assert.equal(complete.lastFailedFile, 'unstartable.csv');
    assert.deepEqual(store.calls.map((call) => path.basename(call.source.filePath)), ['healthy.csv']);
    assert.deepEqual(failures, [
      { file: 'stalled.csv', error: 'History scan exceeded its time limit' },
      { file: 'crashed.csv', error: 'History scan exceeded its memory limit' },
      { file: 'exited.csv', error: 'History scan worker exited before replying' },
      { file: 'unstartable.csv', error: 'History index could not start its scan worker' },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

export {};
