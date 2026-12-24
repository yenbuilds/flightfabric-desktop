/**
 * MSFS Install Detection Utility
 *
 * Scans a hardcoded set of well-known Windows paths for MSFS 2020 / 2024
 * installations. This is a read-only, non-recursive probe — it only checks
 * specific paths known to exist for each install variant and reads one
 * config file (UserCfg.opt) per candidate.
 *
 * Safety guarantees:
 *  - Only checks a fixed list of known paths. No filesystem traversal.
 *  - Reads a single known config file per candidate; all errors are swallowed.
 *  - Any path extracted from UserCfg.opt is validated (absolute, normalized,
 *    no path-traversal sequences) before use.
 *  - No writes, no spawned processes, no network calls.
 *  - Returns gracefully if env vars or paths are absent.
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Known MSFS install candidates.
 * Each entry describes one edition and provides a function that resolves the
 * expected LocalCache directory using environment variables.  The functions
 * are lazy so callers can unit-test with injected env.
 */
const INSTALL_CANDIDATES = [
  {
    id: 'msfs2020-store',
    label: 'MSFS 2020 — Microsoft Store',
    localCache: (env) =>
      env.LOCALAPPDATA
        ? path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe', 'LocalCache')
        : null,
  },
  {
    id: 'msfs2020-steam',
    label: 'MSFS 2020 — Steam',
    localCache: (env) =>
      env.APPDATA
        ? path.join(env.APPDATA, 'Microsoft Flight Simulator')
        : null,
  },
  {
    id: 'msfs2024-store',
    label: 'MSFS 2024 — Microsoft Store',
    localCache: (env) =>
      env.LOCALAPPDATA
        ? path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache')
        : null,
  },
  {
    id: 'msfs2024-steam',
    label: 'MSFS 2024 — Steam',
    localCache: (env) =>
      env.APPDATA
        ? path.join(env.APPDATA, 'Microsoft Flight Simulator 2024')
        : null,
  },
];

/**
 * Safely parse InstalledPackagesPath out of UserCfg.opt.
 * Null means no packages path was configured. An unreadable or ambiguous
 * setting cannot authorize a toolbar change at the default location.
 *
 * @param {string} localCachePath
 * @returns {string|null}
 */
function parseUserCfgPackagesPath(localCachePath) {
  const cfgPath = path.join(localCachePath, 'UserCfg.opt');
  if (!fs.lstatSync(cfgPath, { throwIfNoEntry: false })) return null;
  const fd = fs.openSync(cfgPath, 'r');
  try {
    // Preserve the 64 KiB limit without mistaking a truncated read for an
    // absent setting. InstalledPackagesPath is usually near the end.
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 65536) throw new Error('Invalid UserCfg.opt');
    const buf = Buffer.alloc(stat.size);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead !== stat.size) throw new Error('Incomplete UserCfg.opt');
    const settings = buf.toString('utf8').split(/\r?\n/).filter(line => /^\s*InstalledPackagesPath\b/i.test(line));
    if (!settings.length) return null;
    const raw = /^\s*InstalledPackagesPath\s+"([^"]+)"\s*$/i.exec(settings[0])?.[1].trim();
    if (settings.length !== 1 || !raw || !path.isAbsolute(raw) || raw.split(/[\\/]/).includes('..')) {
      throw new Error('Invalid InstalledPackagesPath');
    }
    const normalized = path.normalize(raw);
    if (normalized === path.parse(normalized).root) throw new Error('Invalid packages root');
    return normalized;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Keep inaccessible Community entries visible to the installer. A denied
 * probe cannot establish that a folder is absent and safe to fall back from.
 *
 * @param {string} p
 * @param {{followLinks?: boolean}} [options]
 * @returns {boolean}
 */
function safeExists(p, { followLinks = true } = {}) {
  try {
    return followLinks ? fs.existsSync(p) : Boolean(fs.lstatSync(p, { throwIfNoEntry: false }));
  } catch (error) {
    return !followLinks && ['EACCES', 'EPERM'].includes(error.code);
  }
}

/**
 * Detect all MSFS installs present on this machine.
 *
 * @param {NodeJS.ProcessEnv} [env]  — defaults to process.env; injectable for testing
 * @returns {Array<{
 *   id: string,
 *   label: string,
 *   found: boolean,
 *   localCache: string|null,
 *   packagesFolder: string|null,
 *   packagesError?: string,
 *   communityFolder: string|null,
 *   community2024Folder: string|null,
 *   preferredCommunityFolder: string|null,
 *   officialFolder: string|null,
 * }>}
 */
function detectMsfsInstalls(env) {
  const resolvedEnv = env || process.env;
  const results = [];

  for (const candidate of INSTALL_CANDIDATES) {
    const localCache = candidate.localCache(resolvedEnv);

    if (!localCache) {
      results.push({
        id: candidate.id,
        label: candidate.label,
        found: false,
        localCache: null,
        packagesFolder: null,
        communityFolder: null,
        community2024Folder: null,
        preferredCommunityFolder: null,
        officialFolder: null,
      });
      continue;
    }

    const found = safeExists(localCache);

    let packagesFolder = null;
    let packagesError = '';
    let communityFolder = null;
    let community2024Folder = null;
    let preferredCommunityFolder = null;
    let officialFolder = null;

    if (found) {
      const is2024 = candidate.id.startsWith('msfs2024-');
      try {
        const configured = parseUserCfgPackagesPath(localCache);
        if (configured && safeExists(configured)) {
          packagesFolder = configured;
        } else if (configured && is2024) {
          packagesError = 'The configured MSFS packages folder is unavailable. Reconnect the drive and choose Check again.';
        }
      } catch {
        if (is2024) packagesError = 'Cannot verify the packages location in UserCfg.opt. Check the MSFS folder settings and choose Check again.';
      }
      // Keep 2020 discovery compatible. For 2024 an old default folder can
      // contain a different toolbar copy and must never stand in for an offline drive.
      if (!packagesFolder && !packagesError) {
        const defaultPackages = path.join(localCache, 'Packages');
        if (safeExists(defaultPackages)) {
          packagesFolder = defaultPackages;
        }
      }

      if (packagesFolder) {
        // A disconnected Community junction still occupies this location.
        // Let the toolbar installer inspect it instead of silently falling
        // back to the other Community folder and changing the wrong copy.
        const probe = { followLinks: !is2024 };
        const community = path.join(packagesFolder, 'Community');
        if (safeExists(community, probe)) communityFolder = community;

        const community2024 = path.join(packagesFolder, 'Community2024');
        if (safeExists(community2024, probe)) community2024Folder = community2024;

        // Native MSFS 2024 packages belong in Community2024. Retain Community
        // as a compatibility fallback for older 2024 folder layouts.
        preferredCommunityFolder = is2024
          ? (community2024Folder || communityFolder)
          : communityFolder;

        const official = path.join(packagesFolder, 'Official');
        if (safeExists(official)) officialFolder = official;
      }
    }

    results.push({
      id: candidate.id,
      label: candidate.label,
      found,
      localCache,
      packagesFolder,
      ...(packagesError ? { packagesError } : {}),
      communityFolder,
      community2024Folder,
      preferredCommunityFolder,
      officialFolder,
    });
  }

  return results;
}

module.exports = { detectMsfsInstalls, INSTALL_CANDIDATES };
