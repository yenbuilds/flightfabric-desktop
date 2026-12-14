'use strict';
import type { RecordingReadResult } from '../../events/timeline-generator';
// Source-relative fixtures and runtime paths retain their original base after relocation.
const ORIGINAL_SOURCE_DIR = require('node:path').resolve(__dirname, '../../events');


const assert = require('node:assert/strict');
const fs = require('node:fs') as typeof import('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test') as typeof import('node:test');
const { streamTimelineCsvRows } = require('../../events/timeline-csv-helpers');
const timelineGenerator = require('../../events/timeline-generator') as {
  parseCSV: (
    path: string, options: { sparseRows: boolean },
  ) => Promise<{ rows: Record<string, unknown>[]; error?: string }>;
  _generateTimelineFromRows: (
    path: string, rows: Record<string, unknown>[], options: Record<string, unknown>,
  ) => RecordingReadResult;
  _generateFromCSVIsolated: (
    _csvPath: string,
    _options?: Record<string, any>,
  ) => Promise<RecordingReadResult>;
  _generateFromCSVInProcess: (
    _csvPath: string,
    _options?: Record<string, any>,
  ) => Promise<RecordingReadResult>;
};

test('isolated timeline worker returns a controlled failure without affecting the caller', async () => {
  const result = await timelineGenerator._generateFromCSVIsolated(
    path.join(ORIGINAL_SOURCE_DIR, 'missing-timeline-worker-fixture.csv'),
  );
  assert.equal(result.success, false);
  assert.match('error' in result ? result.error : '', /CSV read failed|could not start|safe/i);
});

test('isolated timeline generation bounds concurrent work and its queue', async () => {
  const missingPath = path.join(ORIGINAL_SOURCE_DIR, 'missing-concurrent-timeline-fixture.csv');
  const results = await Promise.all([
    timelineGenerator._generateFromCSVIsolated(missingPath),
    timelineGenerator._generateFromCSVIsolated(missingPath),
    timelineGenerator._generateFromCSVIsolated(missingPath),
  ]);

  assert.equal(results.filter((result) => /already busy/i.test('error' in result ? result.error : '')).length, 1);
  assert.equal(results.every((result) => result.success === false), true);
});

test('streamed worker and in-process replay match full rows in recorded and preview modes after failures', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-worker-replay-'));
  const csvPath = path.join(directory, 'worker-landing.csv');
  try {
    const startMs = 1700000000000;
    const headers = ['flight_id', 'ts', 'flight_elapsed_ms', 'record_type', 'phase',
      'lat_deg', 'lon_deg', 'ra_ft', 'alt_msl_ft', 'alt_plane_ft', 'on_ground',
      'ias_kts', 'gs_kts', 'vs_fpm', 'hdg_true_deg', 'g_force', 'aircraft',
      'fuelTotalGal', 'sim_date_utc', 'sim_time_zulu_hms', 'ap_master', 'surface_on_runway'];
    // A 140 kt approach covers 4,726 ft while descending 240 ft in 20 seconds,
    // followed by twelve seconds of straight rollout. No runway is fabricated.
    let distanceFt = 0;
    const rows = Array.from({ length: 33 }, (_, second) => {
      const speed = second <= 20 ? 140 : 140 - (second - 20) * 8;
      if (second > 0) distanceFt += speed * 6076.12 / 3600;
      const heightFt = Math.max(0, 240 - second * 12);
      return ['worker-landing', startMs + second * 1000, second * 1000, 'SAMPLE',
        second < 20 ? 'FINAL' : 'LANDING', 37 + distanceFt / (60 * 6076.12), -122,
        heightFt, 700 + heightFt, 700 + heightFt, second >= 20,
        speed, speed, second <= 20 ? -720 : 0, 360, second === 20 ? 1.2 : 1, 'Generic aircraft',
        500 - second * 0.03, '2023-11-14', new Date(startMs + second * 1000).toISOString().slice(11, 19),
        false, second >= 20];
    });
    // A recorded half-second warning pulse is preserved in historical replay
    // and suppressed when reconstructing under the current rules.
    const warningRows = ['STALL', 'STALL_END'].map((type, index) => {
      const elapsed = 10250 + index * 500;
      const fields: Record<string, string | number> = {
        flight_id: 'worker-landing', ts: startMs + elapsed, flight_elapsed_ms: elapsed,
        record_type: type, phase: type,
      };
      return headers.map(header => fields[header] ?? '');
    });
    rows.splice(11, 0, ...warningRows);
    fs.writeFileSync(csvPath, [headers.join(','), ...rows.map(row => row.join(',')), ''].join('\n'));
    const modes = ['recorded', 'current-preview'];
    const full = await timelineGenerator.parseCSV(csvPath, { sparseRows: true });
    assert.equal(full.error, undefined);
    const direct = await Promise.all(modes.map(scoringMode =>
      timelineGenerator._generateFromCSVInProcess(csvPath, { scoringMode })));
    const isolated = await Promise.all(modes.map(scoringMode =>
      timelineGenerator._generateFromCSVIsolated(csvPath, { scoringMode })));
    for (let index = 0; index < modes.length; index++) {
      const expected = direct[index];
      const actual = isolated[index];
      assert.equal(expected.success, true);
      assert.equal(actual.success, true);
      if (!expected.success || !actual.success) continue;
      assert.equal(actual.timeline.events.filter(event => event.type === 'landing').length, 1);
      assert.equal(actual.timeline.events.filter(event => event.ruleId === 'STALL').length, index === 0 ? 2 : 0);
      const comparable = (result: RecordingReadResult) => {
        assert.equal(result.success, true);
        return result.success ? {
          ...result, timeline: { ...result.timeline, generatedAt: null },
        } : result;
      };
      assert.deepEqual(comparable(actual), comparable(expected), modes[index]);
      const reference = timelineGenerator._generateTimelineFromRows(csvPath, full.rows, { scoringMode: modes[index] });
      assert.deepEqual(comparable(actual), comparable(reference), modes[index]);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a recording revised between validation and replay is rejected and can be opened again', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-replay-revision-'));
  const csvPath = path.join(directory, 'taxi.csv');
  const original = 'record_type,ts,phase,gs_kts,on_ground\nSAMPLE,1700000000000,TAXI,12,true\n';
  try {
    fs.writeFileSync(csvPath, original);
    const open = fs.promises.open.bind(fs.promises);
    let csvOpens = 0;
    t.mock.method(fs.promises, 'open', (...args: Parameters<typeof fs.promises.open>) => {
      if (args[0] === csvPath && ++csvOpens === 2) {
        fs.writeFileSync(csvPath, original.replace(',12,true', ',13,true'));
      }
      return open(...args);
    });
    const mixed = await timelineGenerator._generateFromCSVInProcess(csvPath);
    assert.deepEqual(mixed, { success: false, error: 'CSV changed between Timeline validation and replay.' });
    const retry = await timelineGenerator._generateFromCSVInProcess(csvPath);
    assert.equal(retry.success, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('streamed CSV rows are delivered in order and a failed consumer can reopen the recording', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-replay-consumer-'));
  const csvPath = path.join(directory, 'taxi.csv');
  try {
    fs.writeFileSync(csvPath, 'record_type,ts,gs_kts\nSAMPLE,1700000000000,12\nSAMPLE,1700000001000,13\n');
    const failure = new Error('consumer stopped');
    await assert.rejects(streamTimelineCsvRows(csvPath, { sparseRows: true }, () => { throw failure; }),
      (error: unknown) => error === failure);
    const speeds: number[] = [];
    const metadata = await streamTimelineCsvRows(csvPath, { sparseRows: true }, (row: { gs_kts: number }) => {
      speeds.push(row.gs_kts);
    });
    assert.deepEqual(speeds, [12, 13]);
    assert.equal(metadata.error, undefined);
    assert.match(metadata.sha256, /^[a-f0-9]{64}$/);
    assert.equal(Object.hasOwn(metadata, 'rows'), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

export {};
