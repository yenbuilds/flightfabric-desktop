'use strict';

import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { streamUtf8Records } from '../../utils/bounded-utf8-record-reader';
const fs = require('fs') as typeof import('fs');
const { parseCsvLine, iterateCsvLines } = require('../../utils/csv.js') as {
  parseCsvLine: (line: string, options?: { trimValues?: boolean }) => string[];
  iterateCsvLines: (content: Buffer, options?: { trimAndDropEmpty?: boolean }) => Generator<string>;
};
const { VIOLATION_RULE } = require('../../../shared/violation-rules.js') as {
  VIOLATION_RULE: { CONVECTIVE_EXPOSURE: string };
};
const { detectHoldingPatternSummary } = require('./holding-pattern-summary.js') as {
  detectHoldingPatternSummary: (rows: SummaryRow[]) => { end_ts?: unknown } | null;
};
const { computePostFlightInsights } = require('./post-flight-insights-summary.js') as {
  computePostFlightInsights: (
    rows: SummaryRow[],
    options?: { goAroundCount?: number; lastHoldingEndTs?: number | null },
  ) => unknown | null;
};

// Recognition only: retired diagnostics in old CSVs must stay out of summaries.
const CONVECTIVE_EXPOSURE_RULE_ID = VIOLATION_RULE.CONVECTIVE_EXPOSURE;
const MAX_SUMMARY_CSV_BYTES = 200 * 1024 * 1024;

type ViolationSummary = {
  rule_id: string;
  label: string;
  severity: string | null;
  duration_ms: number | null;
};

type FlightSummary = {
  departure_time_ms: number | null;
  departure_time_utc: string | null;
  max_alt_ft: number | null;
  max_ias_kts: number | null;
  go_around_count: number;
  overspeed_count: number;
  violations: ViolationSummary[];
  holding: unknown | null;
  insights: unknown | null;
};

type ViolationStart = {
  label: string | null;
  severity: string | null;
};

export type SummaryRow = {
  record_type?: unknown;
  ts?: unknown;
  alt_msl_ft?: unknown;
  ias_kts?: unknown;
  rule_id?: unknown;
  label?: unknown;
  severity?: unknown;
  duration_ms?: unknown;
  timestamp_ms?: unknown;
  phase?: unknown;
  on_ground?: unknown;
  sim_paused?: unknown;
  sim_in_menu?: unknown;
  gs_kts?: unknown;
  ra_ft?: unknown;
  bank_deg?: unknown;
  roll_rate_rad_s?: unknown;
  hdg_true_deg?: unknown;
  track_true_deg?: unknown;
  lat_deg?: unknown;
  lon_deg?: unknown;
  g_force?: unknown;
  fuel_total_gal?: unknown;
  fuel_total_weight_lbs?: unknown;
  fuel_weight_per_gal?: unknown;
  ap_master?: unknown;
  ap_reliable?: unknown;
  wind_speed_kts?: unknown;
  gear_down_locked?: unknown;
  flaps_notch?: unknown;
  flaps_pct?: unknown;
};

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function shouldSuppressSummaryViolation(ruleId: string | null): boolean {
  return ruleId === CONVECTIVE_EXPOSURE_RULE_ID;
}

function buildSummary(
  firstSampleTs: number | null,
  maxAltFt: number | null,
  maxIasKts: number | null,
  goAroundCount: number,
  overspeedCount: number,
  violationsFinished: ViolationSummary[],
  holding: unknown | null,
  insights: unknown | null,
): FlightSummary {
  return {
    departure_time_ms: firstSampleTs,
    departure_time_utc: firstSampleTs ? new Date(firstSampleTs).toISOString() : null,
    max_alt_ft: maxAltFt !== null ? Math.round(maxAltFt) : null,
    max_ias_kts: maxIasKts !== null ? Math.round(maxIasKts) : null,
    go_around_count: goAroundCount,
    overspeed_count: overspeedCount,
    violations: violationsFinished,
    holding,
    insights,
  };
}

function finalizeOpenViolations(
  violationStarts: Map<string, ViolationStart>,
  violationsFinished: ViolationSummary[],
): void {
  for (const [ruleId, violation] of violationStarts) {
    violationsFinished.push({
      rule_id: ruleId,
      label: violation.label || ruleId,
      severity: violation.severity || null,
      duration_ms: null,
    });
  }
}

export function readFlightSummary(filePath: string): FlightSummary | null {
  let content: Buffer;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SUMMARY_CSV_BYTES) return null;
    content = fs.readFileSync(filePath);
  } catch {
    return null;
  }

  const lines = iterateCsvLines(content, { trimAndDropEmpty: true });
  const header = lines.next();
  if (header.done) return null;
  const csv = createSummaryCsvReader(header.value);
  if (!csv) return null;
  for (const line of lines) csv.consume(line);
  return csv.finish();
}

function createSummaryCsvReader(header: string, recordingSessionId?: string | null) {
  const headers = header.split(',').map((name) => name.trim());
  const col = (name: string): number => headers.indexOf(name);

  const rtIdx = col('record_type');
  if (rtIdx === -1) return null;
  const sessionIdx = col('recording_session_id');

  const tsIdx = col('ts');
  const altIdx = col('alt_msl_ft');
  const iasIdx = col('ias_kts');
  const gsIdx = col('gs_kts');
  const phaseIdx = col('phase');
  const onGroundIdx = col('on_ground');
  const simPausedIdx = col('sim_paused');
  const simInMenuIdx = col('sim_in_menu');
  const raIdx = col('ra_ft');
  const bankIdx = col('bank_deg');
  const rollRateIdx = col('roll_rate_rad_s');
  const headingIdx = col('hdg_true_deg');
  const trackIdx = col('track_true_deg');
  const latIdx = col('lat_deg');
  const lonIdx = col('lon_deg');
  const gForceIdx = col('g_force');
  const fuelTotalIdx = col('fuel_total_gal');
  const fuelTotalWeightIdx = col('fuel_total_weight_lbs');
  const fuelWeightPerGalIdx = col('fuel_weight_per_gal');
  const apMasterIdx = col('ap_master');
  const apReliableIdx = col('ap_reliable');
  const windSpeedIdx = col('wind_speed_kts');
  const gearDownLockedIdx = col('gear_down_locked');
  const flapsNotchIdx = col('flaps_notch');
  const flapsPctIdx = col('flaps_pct');
  const ruleIdx = col('rule_id');
  const labelIdx = col('label');
  const severityIdx = col('severity');
  const durationIdx = col('duration_ms');
  const tsMsIdx = col('timestamp_ms');

  let firstSampleTs: number | null = null;
  let maxAltFt: number | null = null;
  let maxIasKts: number | null = null;
  let goAroundCount = 0;
  let overspeedCount = 0;

  const violationStarts = new Map<string, ViolationStart>();
  const violationsFinished: ViolationSummary[] = [];
  const sampleRows: SummaryRow[] = [];

  let hasRows = false;
  function consume(line: string): void {
    if (!hasRows && recordingSessionId != null) {
      const manifest = parseCsvLine(line, { trimValues: true });
      if (manifest[rtIdx] !== 'RECORDING_MANIFEST' || manifest[sessionIdx] !== recordingSessionId) {
        throw new Error('Landing summary recording identity changed.');
      }
    }
    hasRows = true;
    if (
      !line.includes('SAMPLE') &&
      !line.includes('FLIGHT_VIOLATION') &&
      !line.includes('GO_AROUND') &&
      !line.includes('OVERSPEED')
    ) {
      return;
    }

    const values = parseCsvLine(line, { trimValues: true });
    if (values.length <= rtIdx) return;

    const recordType = values[rtIdx];
    if (!recordType) return;

    if (recordType === 'SAMPLE') {
      const sampleTs = tsIdx >= 0 ? toFiniteNumber(values[tsIdx]) : null;
      if (firstSampleTs === null && sampleTs !== null && sampleTs > 0) {
        firstSampleTs = sampleTs;
      }

      const alt = altIdx >= 0 ? toFiniteNumber(values[altIdx]) : null;
      if (alt !== null && (maxAltFt === null || alt > maxAltFt)) maxAltFt = alt;

      const ias = iasIdx >= 0 ? toFiniteNumber(values[iasIdx]) : null;
      if (ias !== null && ias > 0 && (maxIasKts === null || ias > maxIasKts)) maxIasKts = ias;
      sampleRows.push({
        record_type: recordType,
        ts: sampleTs,
        timestamp_ms: tsMsIdx >= 0 ? toFiniteNumber(values[tsMsIdx]) : sampleTs,
        alt_msl_ft: alt,
        ias_kts: ias,
        gs_kts: gsIdx >= 0 ? toFiniteNumber(values[gsIdx]) : null,
        phase: phaseIdx >= 0 ? values[phaseIdx] : null,
        on_ground: onGroundIdx >= 0 ? values[onGroundIdx] : null,
        sim_paused: simPausedIdx >= 0 ? values[simPausedIdx] : null,
        sim_in_menu: simInMenuIdx >= 0 ? values[simInMenuIdx] : null,
        ra_ft: raIdx >= 0 ? toFiniteNumber(values[raIdx]) : null,
        bank_deg: bankIdx >= 0 ? toFiniteNumber(values[bankIdx]) : null,
        roll_rate_rad_s: rollRateIdx >= 0 ? toFiniteNumber(values[rollRateIdx]) : null,
        hdg_true_deg: headingIdx >= 0 ? toFiniteNumber(values[headingIdx]) : null,
        track_true_deg: trackIdx >= 0 ? toFiniteNumber(values[trackIdx]) : null,
        lat_deg: latIdx >= 0 ? toFiniteNumber(values[latIdx]) : null,
        lon_deg: lonIdx >= 0 ? toFiniteNumber(values[lonIdx]) : null,
        g_force: gForceIdx >= 0 ? toFiniteNumber(values[gForceIdx]) : null,
        fuel_total_gal: fuelTotalIdx >= 0 ? toFiniteNumber(values[fuelTotalIdx]) : null,
        fuel_total_weight_lbs: fuelTotalWeightIdx >= 0 ? toFiniteNumber(values[fuelTotalWeightIdx]) : null,
        fuel_weight_per_gal: fuelWeightPerGalIdx >= 0 ? toFiniteNumber(values[fuelWeightPerGalIdx]) : null,
        ap_master: apMasterIdx >= 0 ? values[apMasterIdx] : null,
        ap_reliable: apReliableIdx >= 0 ? values[apReliableIdx] : null,
        wind_speed_kts: windSpeedIdx >= 0 ? toFiniteNumber(values[windSpeedIdx]) : null,
        gear_down_locked: gearDownLockedIdx >= 0 ? values[gearDownLockedIdx] : null,
        flaps_notch: flapsNotchIdx >= 0 ? values[flapsNotchIdx] : null,
        flaps_pct: flapsPctIdx >= 0 ? toFiniteNumber(values[flapsPctIdx]) : null,
      });
      return;
    }

    if (recordType === 'FLIGHT_VIOLATION_START') {
      const ruleId = ruleIdx >= 0 ? toNonEmptyString(values[ruleIdx]) : null;
      if (shouldSuppressSummaryViolation(ruleId)) {
        return;
      }
      if (ruleId) {
        violationStarts.set(ruleId, {
          label: labelIdx >= 0 ? toNonEmptyString(values[labelIdx]) : null,
          severity: severityIdx >= 0 ? toNonEmptyString(values[severityIdx]) : null,
        });
      }
      return;
    }

    if (recordType === 'FLIGHT_VIOLATION_END') {
      const ruleId = ruleIdx >= 0 ? toNonEmptyString(values[ruleIdx]) : null;
      if (shouldSuppressSummaryViolation(ruleId)) {
        if (ruleId) violationStarts.delete(ruleId);
        return;
      }
      if (ruleId) {
        const start = violationStarts.get(ruleId);
        violationsFinished.push({
          rule_id: ruleId,
          label: (labelIdx >= 0 ? toNonEmptyString(values[labelIdx]) : null) || start?.label || ruleId,
          severity: (severityIdx >= 0 ? toNonEmptyString(values[severityIdx]) : null) || start?.severity || null,
          duration_ms: durationIdx >= 0 ? toFiniteNumber(values[durationIdx])?.valueOf() ?? null : null,
        });
        const last = violationsFinished[violationsFinished.length - 1];
        if (last.duration_ms !== null) {
          last.duration_ms = Math.round(last.duration_ms);
        }
        violationStarts.delete(ruleId);
      }
      return;
    }

    if (recordType === 'GO_AROUND') {
      goAroundCount += 1;
      return;
    }

    if (recordType === 'OVERSPEED') {
      overspeedCount += 1;
    }
  }

  function finish(): FlightSummary | null {
    if (!hasRows) return null;
    finalizeOpenViolations(violationStarts, violationsFinished);
    const holding = detectHoldingPatternSummary(sampleRows);
    return buildSummary(
      firstSampleTs,
      maxAltFt,
      maxIasKts,
      goAroundCount,
      overspeedCount,
      violationsFinished,
      holding,
      computePostFlightInsights(sampleRows, {
        goAroundCount,
        lastHoldingEndTs: toFiniteNumber(holding?.end_ts),
      }),
    );
  }
  return { consume, finish };
}

export function computeFlightSummaryFromRows(rows: SummaryRow[]): FlightSummary | null {
  if (!rows.length) return null;

  let firstSampleTs: number | null = null;
  let maxAltFt: number | null = null;
  let maxIasKts: number | null = null;
  let goAroundCount = 0;
  let overspeedCount = 0;

  const violationStarts = new Map<string, ViolationStart>();
  const violationsFinished: ViolationSummary[] = [];
  const sampleRows: SummaryRow[] = [];

  for (const row of rows) {
    const recordType = toNonEmptyString(row.record_type);
    if (!recordType) continue;

    if (recordType === 'SAMPLE') {
      const sampleTs = toFiniteNumber(row.ts);
      if (firstSampleTs === null && sampleTs !== null && sampleTs > 0) {
        firstSampleTs = sampleTs;
      }

      const alt = toFiniteNumber(row.alt_msl_ft);
      if (alt !== null && (maxAltFt === null || alt > maxAltFt)) maxAltFt = alt;

      const ias = toFiniteNumber(row.ias_kts);
      if (ias !== null && ias > 0 && (maxIasKts === null || ias > maxIasKts)) maxIasKts = ias;
      sampleRows.push(row);
      continue;
    }

    if (recordType === 'FLIGHT_VIOLATION_START') {
      const ruleId = toNonEmptyString(row.rule_id);
      if (shouldSuppressSummaryViolation(ruleId)) {
        continue;
      }
      if (ruleId) {
        violationStarts.set(ruleId, {
          label: toNonEmptyString(row.label),
          severity: toNonEmptyString(row.severity),
        });
      }
      continue;
    }

    if (recordType === 'FLIGHT_VIOLATION_END') {
      const ruleId = toNonEmptyString(row.rule_id);
      if (shouldSuppressSummaryViolation(ruleId)) {
        if (ruleId) violationStarts.delete(ruleId);
        continue;
      }
      if (ruleId) {
        const start = violationStarts.get(ruleId);
        const duration = toFiniteNumber(row.duration_ms);
        violationsFinished.push({
          rule_id: ruleId,
          label: toNonEmptyString(row.label) || start?.label || ruleId,
          severity: toNonEmptyString(row.severity) || start?.severity || null,
          duration_ms: duration !== null ? Math.round(duration) : null,
        });
        violationStarts.delete(ruleId);
      }
      continue;
    }

    if (recordType === 'GO_AROUND') {
      goAroundCount += 1;
      continue;
    }

    if (recordType === 'OVERSPEED') {
      overspeedCount += 1;
    }
  }

  finalizeOpenViolations(violationStarts, violationsFinished);

  const holding = detectHoldingPatternSummary(sampleRows);

  return buildSummary(
    firstSampleTs,
    maxAltFt,
    maxIasKts,
    goAroundCount,
    overspeedCount,
    violationsFinished,
    holding,
    computePostFlightInsights(sampleRows, {
      goAroundCount,
      lastHoldingEndTs: toFiniteNumber(holding?.end_ts),
    }),
  );
}

type RecordingSnapshot = {
  filePath: string;
  recordingSessionId: string | null;
  fileSizeBytes: number;
  creationIdentity?: { dev: number; ino: number } | null;
};
type SummaryWorkerResult = { summary: FlightSummary | null } | { error: string };

async function readFlushedSnapshot(snapshot: RecordingSnapshot): Promise<FlightSummary | null> {
  if (!Number.isSafeInteger(snapshot.fileSizeBytes) || snapshot.fileSizeBytes <= 0) return null;
  const expectedStat = await fs.promises.lstat(snapshot.filePath, { bigint: true });
  if (!expectedStat.isFile()) return null;
  const identity = snapshot.creationIdentity;
  if (identity && (identity.dev !== Number(expectedStat.dev) || identity.ino !== Number(expectedStat.ino))) {
    throw new Error('Landing summary recording file was replaced.');
  }
  let csv: ReturnType<typeof createSummaryCsvReader> | undefined;
  await streamUtf8Records({
    expectedStat,
    filePath: snapshot.filePath,
    label: 'Landing summary CSV',
    maxBytes: MAX_SUMMARY_CSV_BYTES,
    maxRecordChars: 2 * 1024 * 1024,
    mode: 'csv',
    appendOnlyPrefixBytes: snapshot.fileSizeBytes,
    onRecord(record) {
      if (!record.trim()) return;
      if (csv === undefined) csv = createSummaryCsvReader(record, snapshot.recordingSessionId);
      else csv?.consume(record);
    },
  });
  return csv?.finish() ?? null;
}

if (!isMainThread && require.main === module && workerData?.kind === 'landing-summary') {
  void readFlushedSnapshot(workerData.snapshot).then(
    (summary) => parentPort!.postMessage({ summary }),
    (error) => parentPort!.postMessage({ error: error instanceof Error ? error.message : 'Landing summary read failed.' }),
  );
}

export function createLandingSummaryReader(source: {
  flushActiveBundle: () => Promise<boolean>;
  getStats: () => RecordingSnapshot | null;
  isFinalizing?: (recordingSessionId: string | null) => boolean;
}) {
  let pending: {
    cancel: () => void;
    finalized: (sessionId: string, stats: RecordingSnapshot | null) => void;
  } | null = null;
  function cancel(): void {
    pending?.cancel();
  }
  function recordingFinalized(sessionId: string, stats: RecordingSnapshot | null): void {
    pending?.finalized(sessionId, stats);
  }

  // One landing owns the flush, worker and final publication. Cancellation
  // settles immediately even when the recorder is still finishing its flush.
  function publish(
    recording: Pick<RecordingSnapshot, 'filePath' | 'recordingSessionId' | 'creationIdentity'> | null,
    onSummary: (summary: FlightSummary) => void,
  ): Promise<void> {
    cancel();
    if (!recording) return Promise.resolve();
    const { filePath, recordingSessionId, creationIdentity } = recording;
    return new Promise<void>((resolve, reject) => {
      let worker: Worker | null = null;
      const owner = {
        cancel: () => finish(),
        finalized(sessionId: string, stats: RecordingSnapshot | null) {
          if (sessionId === recordingSessionId) readSnapshot(stats);
        },
      };
      const timeout = setTimeout(() => finish(new Error('Landing summary timed out.')), 3 * 60_000);
      pending = owner;

      function finish(error?: unknown, summary?: FlightSummary | null): void {
        if (pending !== owner) return;
        pending = null;
        clearTimeout(timeout);
        if (worker) void worker.terminate().catch(() => {});
        try {
          if (error) throw error;
          if (summary) onSummary(summary);
          resolve();
        } catch (failure) {
          reject(failure);
        }
      }

      function readSnapshot(stats: RecordingSnapshot | null): void {
        if (!stats || stats.filePath !== filePath || stats.recordingSessionId !== recordingSessionId) {
          finish();
          return;
        }
        if (worker) return;
        try {
          worker = new Worker(__filename, {
            workerData: {
              kind: 'landing-summary',
              snapshot: { filePath, recordingSessionId, creationIdentity, fileSizeBytes: stats.fileSizeBytes },
            },
            resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
          });
        } catch (error) {
          finish(error);
          return;
        }
        worker.once('message', (reply: SummaryWorkerResult) => {
          if ('error' in reply) finish(new Error(reply.error));
          else finish(undefined, reply.summary);
        });
        worker.once('error', (error) => finish(error));
        worker.once('exit', () => finish(new Error('Landing summary worker exited before returning a result.')));
      }
      async function flush(): Promise<void> {
        const flushed = await source.flushActiveBundle();
        if (pending !== owner || worker) return;
        const stats = flushed ? source.getStats() : null;
        // A normal Stop can claim the writer during the flush. Its completion
        // certificate then owns the snapshot and calls recordingFinalized.
        if (!stats && source.isFinalizing?.(recordingSessionId)) return;
        readSnapshot(stats);
      }
      void flush().catch((error) => {
        if (pending === owner && !worker && !source.isFinalizing?.(recordingSessionId)) finish(error);
      });
    });
  }
  return { cancel, publish, recordingFinalized };
}
