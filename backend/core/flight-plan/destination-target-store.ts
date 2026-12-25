import { normalizeRouteAirportCode } from './flight-plan-relay';

const {
  DESTINATION_TARGET_FILE_NAME,
  getAppDataRoot,
  ORIGIN_TARGET_FILE_NAME,
  resolveDestinationTargetFilePath,
  resolveOriginTargetFilePath,
} = require('../../utils/storage-paths.js') as {
  DESTINATION_TARGET_FILE_NAME: string;
  getAppDataRoot: () => string;
  ORIGIN_TARGET_FILE_NAME: string;
  resolveDestinationTargetFilePath: () => string;
  resolveOriginTargetFilePath: () => string;
};
const { safeUnlinkSync } = require('../../utils/safe-fs.js') as {
  safeUnlinkSync: (_options: {
    allowedBasenames?: string[];
    allowedExtensions?: string[];
    allowMissing?: boolean;
    operation: string;
    rootDir: string;
    targetPath: string;
  }) => boolean;
};

export type TargetLocation = {
  icao: string;
  name: string;
  lat: number;
  lon: number;
  initialDistanceNm: number | null;
};

type TargetInput = {
  icao?: unknown;
  name?: unknown;
  lat?: unknown;
  lon?: unknown;
  initialDistanceNm?: unknown;
} | null | undefined;

const APP_DATA_DIR = getAppDataRoot();
const DESTINATION_TARGET_FILE = resolveDestinationTargetFilePath();
const ORIGIN_TARGET_FILE = resolveOriginTargetFilePath();

const MAX_TARGET_NAME_LEN = 200;

export function sanitizeTarget(input: TargetInput): TargetLocation | null {
  if (!input || typeof input !== 'object') return null;

  const icao = normalizeRouteAirportCode(String(input.icao || ''));
  const name = String(input.name || icao || '').trim().slice(0, MAX_TARGET_NAME_LEN);
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  const initialDistanceNm = Number(input.initialDistanceNm);

  if (!icao) return null;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (!Number.isFinite(lon) || Math.abs(lon) > 180) return null;

  return {
    icao,
    name: name || icao,
    lat,
    lon,
    initialDistanceNm: Number.isFinite(initialDistanceNm) && initialDistanceNm > 0
      ? initialDistanceNm
      : null,
  };
}

export function clearLegacyRouteTargetFiles(onError: (error: Error) => void): void {
  for (const filePath of [DESTINATION_TARGET_FILE, ORIGIN_TARGET_FILE]) {
    try {
      safeUnlinkSync({
        allowedBasenames: [DESTINATION_TARGET_FILE_NAME, ORIGIN_TARGET_FILE_NAME],
        allowedExtensions: ['.json'],
        allowMissing: true,
        operation: 'clearRouteTarget',
        rootDir: APP_DATA_DIR,
        targetPath: filePath,
      });
    } catch (error) {
      onError(error as Error);
    }
  }
}

export {
  DESTINATION_TARGET_FILE,
  ORIGIN_TARGET_FILE,
};
