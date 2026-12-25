/**
 * CSV Read Guard - synchronizes read paths with the active append-only writer.
 *
 * Timeline/logbook reads are often requested while a flight is still recording.
 * The writer may have rows buffered in-process or in the worker thread, so
 * consumers must flush the active CSV before treating it as complete enough to
 * read. This module keeps that active-file comparison and fail-closed flush
 * behavior in one place for the store and websocket handlers. Both JSONL readers
 * use the same bounded CSV identity check before accepting companion data.
 */
'use strict';

import * as fs from 'node:fs';
const { parseCsvLine, splitCsvLines } = require('../../utils/csv') as {
  parseCsvLine: (_line: string, _options?: { trimValues?: boolean }) => string[];
  splitCsvLines: (_content: string, _options?: { trimAndDropEmpty?: boolean }) => string[];
};

const path = require('path') as typeof import('path');

type CsvRecordingIdentity = {
  flightId: string;
  flightStartIso: string;
  recordingSessionId: string | null;
  strictBundle: boolean;
};

async function readCsvRecordingIdentity(csvPath: string): Promise<CsvRecordingIdentity> {
  const handle = await fs.promises.open(csvPath, 'r');
  try {
    const buffer = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const lines = splitCsvLines(buffer.toString('utf8', 0, bytesRead), { trimAndDropEmpty: true });
    if (lines.length < 2) throw new Error('CSV has no data row for recording identity validation');
    const headers = parseCsvLine(lines[0], { trimValues: true });
    const values = parseCsvLine(lines[1], { trimValues: true });
    const value = (name: string): string => {
      const index = headers.indexOf(name);
      return index >= 0 ? String(values[index] || '').trim() : '';
    };
    const flightId = value('flight_id');
    const flightStartIso = value('flight_start_iso');
    const recordingSessionId = value('recording_session_id') || null;
    const firstRowIsManifest = value('record_type') === 'RECORDING_MANIFEST';
    const strictBundle = headers.includes('recording_session_id') || firstRowIsManifest;
    if (!flightId || !flightStartIso || !Number.isFinite(Date.parse(flightStartIso))) {
      throw new Error('CSV recording identity is missing or invalid');
    }
    if (strictBundle && !recordingSessionId) {
      throw new Error('Current CSV recording identity is missing recording_session_id');
    }
    if (strictBundle && !firstRowIsManifest) {
      throw new Error('Current CSV must begin with a RECORDING_MANIFEST row');
    }
    return { flightId, flightStartIso, recordingSessionId, strictBundle };
  } finally {
    await handle.close();
  }
}

type AnyRecord = Record<string, any>;
type DebugLike = { log?: (_scope: string, _event: string, _payload?: AnyRecord) => void } | null | undefined;
type RecordingBundleGuard = {
  isOwnedCsvPath?: (_csvPath: unknown) => boolean;
  isFinalizing?: () => boolean;
  isBusy?: () => boolean;
  getActiveCsvPath?: () => string | null;
  flushActiveBundle?: () => Promise<boolean>;
} | null | undefined;

function resolveCsvPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    return path.resolve(value);
  } catch {
    return null;
  }
}

function compareCsvPath(value: unknown): string | null {
  const resolved = resolveCsvPath(value);
  if (!resolved) return null;
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getActiveCsvPath(flightCsvWriter: AnyRecord | null | undefined): string | null {
  try {
    if (!flightCsvWriter || typeof flightCsvWriter.isRecording !== 'function' || !flightCsvWriter.isRecording()) {
      return null;
    }
    const stats = typeof flightCsvWriter.getStats === 'function' ? flightCsvWriter.getStats() : null;
    return resolveCsvPath(stats?.filePath);
  } catch {
    return null;
  }
}

function getFinalizingCsvPath(flightCsvWriter: AnyRecord | null | undefined): string | null {
  try {
    if (!flightCsvWriter || typeof flightCsvWriter.isFinalizing !== 'function' || !flightCsvWriter.isFinalizing()) {
      return null;
    }
    const stats = typeof flightCsvWriter.getFinalizingStats === 'function'
      ? flightCsvWriter.getFinalizingStats()
      : null;
    return resolveCsvPath(stats?.filePath);
  } catch {
    return null;
  }
}

function isActiveCsvPath(flightCsvWriter: AnyRecord | null | undefined, csvPath: unknown): boolean {
  const activePath = compareCsvPath(getActiveCsvPath(flightCsvWriter));
  const requestedPath = compareCsvPath(csvPath);
  return Boolean(activePath && requestedPath && activePath === requestedPath);
}

function isFinalizingCsvPath(flightCsvWriter: AnyRecord | null | undefined, csvPath: unknown): boolean {
  const finalizingPath = compareCsvPath(getFinalizingCsvPath(flightCsvWriter));
  const requestedPath = compareCsvPath(csvPath);
  return Boolean(finalizingPath && requestedPath && finalizingPath === requestedPath);
}

function debugLog(Debug: DebugLike, event: string, payload?: AnyRecord): void {
  try {
    if (Debug && typeof Debug.log === 'function') {
      Debug.log('csv', event, payload);
    }
  } catch {
    // Diagnostics must never break a CSV read decision.
  }
}

async function flushActiveCsvBeforeRead(
  flightCsvWriter: AnyRecord | null | undefined,
  csvPath: unknown,
  Debug?: DebugLike,
  recordingBundleGuard?: RecordingBundleGuard,
): Promise<boolean> {
  if (recordingBundleGuard?.isOwnedCsvPath?.(csvPath)) {
    if (recordingBundleGuard.isFinalizing?.() || recordingBundleGuard.isBusy?.()) return false;
    if (typeof recordingBundleGuard.flushActiveBundle !== 'function') return false;
    try {
      return await recordingBundleGuard.flushActiveBundle();
    } catch {
      return false;
    }
  }
  if (isFinalizingCsvPath(flightCsvWriter, csvPath)) return false;
  if (!isActiveCsvPath(flightCsvWriter, csvPath)) return true;
  if (!flightCsvWriter || typeof flightCsvWriter.flush !== 'function') return false;

  try {
    const ok = await flightCsvWriter.flush();
    if (!ok) {
      debugLog(Debug, 'active_csv_flush_before_read_failed', { filePath: resolveCsvPath(csvPath) });
    }
    return ok !== false;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    debugLog(Debug, 'active_csv_flush_before_read_error', {
      error: errorMessage,
    });
    return false;
  }
}

async function flushActiveCsvBeforeDirectoryRead(
  flightCsvWriter: AnyRecord | null | undefined,
  Debug?: DebugLike,
  recordingBundleGuard?: RecordingBundleGuard,
): Promise<{ ready: boolean; activeCsvPath: string | null }> {
  const bundleActivePath = resolveCsvPath(recordingBundleGuard?.getActiveCsvPath?.());
  if (recordingBundleGuard?.isFinalizing?.() || recordingBundleGuard?.isBusy?.()) {
    return { ready: false, activeCsvPath: bundleActivePath };
  }
  if (bundleActivePath) {
    if (typeof recordingBundleGuard?.flushActiveBundle !== 'function') {
      return { ready: false, activeCsvPath: bundleActivePath };
    }
    try {
      const ready = await recordingBundleGuard.flushActiveBundle();
      return { ready, activeCsvPath: bundleActivePath };
    } catch {
      return { ready: false, activeCsvPath: bundleActivePath };
    }
  }
  const finalizingCsvPath = getFinalizingCsvPath(flightCsvWriter);
  if (finalizingCsvPath) return { ready: false, activeCsvPath: finalizingCsvPath };
  const activeCsvPath = getActiveCsvPath(flightCsvWriter);
  if (!activeCsvPath) return { ready: true, activeCsvPath: null };
  if (!flightCsvWriter || typeof flightCsvWriter.flush !== 'function') {
    return { ready: false, activeCsvPath };
  }

  try {
    const ok = await flightCsvWriter.flush();
    if (!ok) debugLog(Debug, 'active_csv_flush_before_directory_read_failed', { filePath: activeCsvPath });
    return { ready: ok !== false, activeCsvPath };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    debugLog(Debug, 'active_csv_flush_before_directory_read_error', {
      error: errorMessage,
      filePath: activeCsvPath,
    });
    return { ready: false, activeCsvPath };
  }
}

export {
  type CsvRecordingIdentity,
  readCsvRecordingIdentity,
  compareCsvPath,
  flushActiveCsvBeforeDirectoryRead,
  flushActiveCsvBeforeRead,
  getActiveCsvPath,
  getFinalizingCsvPath,
  isActiveCsvPath,
  isFinalizingCsvPath,
};
