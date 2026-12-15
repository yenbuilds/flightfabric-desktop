// Lightweight, centralized debug logging to the console, on when DEBUG_ENABLE=1.
//
// SECURITY NOTE: in packaged mode, paths in messages and data objects are
// redacted to prevent PII exposure.

const config = require('./config.js') as {
  debug: { enable: boolean };
  env?: { isPackaged?: boolean };
  osPaths?: {
    appData?: string | null;
    home?: string | null;
    userProfile?: string | null;
    xdgConfigHome?: string | null;
  };
};
const timeSource = require('./time-source.js') as typeof import('./time-source');

type DebugEntry = {
  ts: number;
  section: string;
  message: string;
  data: unknown;
};

const enabled = config.debug.enable;
const isPackaged = config.env?.isPackaged ?? false;

function redactPathString(str: string): string {
  let redacted = str;
  for (const root of [
    config.osPaths?.appData,
    config.osPaths?.home,
    config.osPaths?.userProfile,
    config.osPaths?.xdgConfigHome,
  ]) {
    if (root && root.length > 1) {
      redacted = redacted.split(root).join('<HOME>');
    }
  }

  return redacted
    .replace(/[A-Za-z]:\\Users\\[^\\]+/gi, '<HOME>')
    .replace(/\/Users\/[^\/]+/g, '<HOME>')
    .replace(/\/home\/[^\/]+/g, '<HOME>');
}

function redactPaths(obj: unknown, seen = new WeakSet<object>()): unknown {
  if (!isPackaged) return obj;
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    return redactPathString(obj);
  }

  if (Array.isArray(obj)) {
    if (seen.has(obj)) return '[Circular]';
    seen.add(obj);
    return obj.map((value) => redactPaths(value, seen));
  }

  if (typeof obj === 'object') {
    if (seen.has(obj)) return '[Circular]';
    seen.add(obj);
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (/path|dir|file|location|root/i.test(key) && typeof value === 'string') {
        result[key] = redactPathString(value);
      } else {
        result[key] = redactPaths(value, seen);
      }
    }
    return result;
  }

  return obj;
}

export function log(section: string, message: string, data?: unknown): void {
  if (!enabled) return;

  let safeData: unknown = null;
  try {
    safeData = data === undefined ? null : redactPaths(data);
  } catch (error) {
    const err = error as { message?: string };
    safeData = {
      redactionError: err?.message || String(err),
    };
  }
  const safeMessage = isPackaged ? redactPathString(message) : message;

  const entry: DebugEntry = {
    ts: timeSource.now(),
    section: section || 'general',
    message: safeMessage || '',
    data: safeData,
  };

  try {
    const zulu = new Date(entry.ts).toISOString().slice(11, 23) + 'Z';
    const prefix = `[${zulu}][DEBUG:${entry.section}]`;
    if (entry.data !== null) {
      console.log(prefix, entry.message, entry.data);
    } else {
      console.log(prefix, entry.message);
    }
  } catch {}
}

function zuluNow(): string {
  return new Date(timeSource.now()).toISOString().slice(11, 23) + 'Z';
}

export function twarn(prefix: string, ...args: unknown[]): void {
  const ts = zuluNow();
  console.warn(`[${ts}]${prefix}`, ...args);
}
