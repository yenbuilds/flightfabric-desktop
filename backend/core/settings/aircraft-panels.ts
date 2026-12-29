import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AircraftIntegrationDefinition } from '../../aircraft/integration-engine/integration-types';

const { defaultAircraftIntegrationRegistry } = require('../../aircraft/integration-engine') as {
  defaultAircraftIntegrationRegistry: { resolveForProfile: (key: string) => AircraftIntegrationDefinition | null };
};

const { getAppDataRoot, getSettingsDir } = require('../../utils/storage-paths.js') as {
  getAppDataRoot: () => string;
  getSettingsDir: () => string;
};
type FileTarget = { rootDir: string; targetPath: string; operation: string; allowedBasenames: string[] };
const { assertSafeFileTarget, safeReplaceTextFileSync } = require('../../utils/safe-fs.js') as {
  assertSafeFileTarget: (options: FileTarget) => string;
  safeReplaceTextFileSync: (options: FileTarget & { data: string }) => string;
};

type Face = 'simple' | 'cockpit';
type Box = [number, number, number, number];
type Layout = { style: Face; items: { face: Face | 'auto'; phone: Box; tablet: Box; hold?: boolean }[] };
type Panel = { id: string; name: string; commandIds: string[]; layout?: Layout };
const LIBRARY_VERSION = 2;
type Library = { version: typeof LIBRARY_VERSION; profileKey: string; revision: number; panels: Panel[] };
// Allow all 16 panels with 64 maximum-length command IDs and both grids.
const MAX_BYTES = 256 * 1024;

const { limits, panelNameConflict, parsePanelJson, parsePanelContents } = require('../../../shared/aircraft-panel.js') as {
  limits: { panels: number };
  panelNameConflict: (panels: Panel[], candidate: Panel, saved: Panel[]) => boolean;
  parsePanelJson: (source: Uint8Array) => unknown;
  parsePanelContents: (value: unknown) => Omit<Panel, 'id'> | null;
};

// Reads and paired projection retain the original v2 identity rules. Saves
// also check new and renamed panels against NFC-equivalent names.
// Imported panels acquire an ID only when the PC editor creates a new draft.
export function parseAircraftPanels(value: unknown): Panel[] | null {
  if (!Array.isArray(value) || value.length > limits.panels) return null;
  const panels: Panel[] = [];
  for (const entry of value) {
    const id = entry?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return null;
    const panel = parsePanelContents(entry);
    if (!panel || panels.some(p => p.id === id || p.name.toLowerCase() === panel.name.toLowerCase())) return null;
    panels.push({ id, ...panel });
  }
  return panels;
}

// Hash the server-selected qualified key so no profile identifier becomes a
// path. A damaged file for one profile cannot replace or block another.
function panelFile(profileKey: string): FileTarget {
  const filename = createHash('sha256').update(profileKey).digest('hex') + '.json';
  return { rootDir: getAppDataRoot(), targetPath: path.join(getSettingsDir(), 'Panels', filename),
    allowedBasenames: [filename], operation: 'aircraftPanels' };
}

function loadLibrary(file: FileTarget, profileKey: string): Library {
  const target = assertSafeFileTarget(file);
  let raw: unknown;
  try {
    if (fs.statSync(target).size > MAX_BYTES) throw new Error('Oversized panel library');
    raw = parsePanelJson(fs.readFileSync(target));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: LIBRARY_VERSION, profileKey, revision: 0, panels: [] };
    throw error;
  }
  if (!raw || typeof raw !== 'object' || !('version' in raw) || raw.version !== LIBRARY_VERSION) {
    throw new Error('Unsupported panel library version');
  }
  const panels = parseAircraftPanels('panels' in raw ? raw.panels : null);
  if (!panels || !('profileKey' in raw) || raw.profileKey !== profileKey
    || !('revision' in raw) || typeof raw.revision !== 'number'
    || !Number.isSafeInteger(raw.revision) || raw.revision < 0) throw new Error('Invalid panel library');
  return { version: LIBRARY_VERSION, profileKey, revision: raw.revision, panels };
}

// Keep a pre-existing variant library and its revision independent.
// Bind once per session so deleting its last panel cannot redirect
// a pending save to a different file. An empty variant rejoins on next startup.
const variantLibraries = new Map<string, boolean>();
export function panelLibraryKey(key: string): string {
  const family = defaultAircraftIntegrationRegistry.resolveForProfile(key)?.presentation.studioProfileKey;
  if (!family || key === family) return key;
  const file = panelFile(key);
  if (!variantLibraries.has(file.targetPath)) {
    try {
      variantLibraries.set(file.targetPath, loadLibrary(file, key).panels.length > 0);
    } catch {
      // Surface a damaged file through the normal read error. Never treat it as empty.
      variantLibraries.set(file.targetPath, true);
    }
  }
  return variantLibraries.get(file.targetPath) ? key : family;
}

// Revision check and atomic replacement run in the same event-loop turn.
// A read failure must never turn into permission to overwrite existing data.
export function aircraftPanelLibrary(profileKey: string, edit?: { revision: unknown; panels: unknown }) {
  const file = panelFile(profileKey);
  const library = loadLibrary(file, profileKey);
  if (!edit) return { library };
  if (edit.revision !== library.revision) return { library, error: 'conflict' };
  const panels = parseAircraftPanels(edit.panels);
  if (!panels || panels.some(panel => panelNameConflict(panels, panel, library.panels))
    || !Number.isSafeInteger(library.revision + 1)) return { error: 'invalid' };
  const next = { ...library, revision: library.revision + 1, panels };
  const data = JSON.stringify(next);
  if (Buffer.byteLength(data) > MAX_BYTES) return { error: 'invalid' };
  safeReplaceTextFileSync({ ...file, data });
  return { library: next };
}
