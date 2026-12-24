'use strict';

/**
 * Installs, updates and removes the FlightFabric MSFS 2024 toolbar package
 * in a simulator Community folder.
 *
 * Runs in the Electron main process only. The renderer supplies a detected
 * installation id; every path is resolved again here from the read-only MSFS
 * detector, so the renderer can never name a destination. Rules:
 *
 *  - only `msfs2024-store` / `msfs2024-steam` ids; MSFS 2020 is unsupported;
 *  - only the detected Community roots may redirect, with native confirmation;
 *  - the target is exactly the flightfabric-toolbar child of the resolved root;
 *  - nothing is replaced or removed unless its manifest carries the
 *    FlightFabric package identity; links and junctions are refused;
 *  - the new copy is staged in a mkdtemp directory inside the Community
 *    folder with the user's ports substituted and layout/manifest
 *    regenerated, the old copy is moved aside, and the staged copy is
 *    renamed into place; a failed commit restores the old copy;
 *  - the simulator must be restarted after any change.
 */

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const contract = require('./msfs-toolbar-panel-package');
const { packageVersion, needsUpdate } = require('../../shared/msfs-toolbar-version');
const { safeRemoveRootChildDirectorySync } = require('../safe-directory-removal');

const SUPPORTED_INSTALL_ID = /^msfs2024-(store|steam)$/;
const STAGING_PREFIX = '.flightfabric-toolbar-staging-';
const STAGED_PACKAGE_DIR = 'package';
const ROLLBACK_DIR = 'rollback';

const STATUS = Object.freeze({
  NOT_INSTALLED: 'not_installed',
  INSTALLED: 'installed',
  UPDATE_AVAILABLE: 'update_available',
  DUPLICATE: 'duplicate',
  SECONDARY_ONLY: 'secondary_only',
  BLOCKED: 'blocked',
  CONFIGURATION_UPDATE_REQUIRED: 'configuration_update_required',
  REPAIR_REQUIRED: 'repair_required',
  FOREIGN_PACKAGE: 'foreign_package',
});

class InstallerError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'InstallerError';
    this.code = code || 'toolbar_installer_error';
  }
}

function normalizedPathKey(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isExactChild(parentDir, childPath) {
  return normalizedPathKey(path.dirname(childPath)) === normalizedPathKey(parentDir);
}

function lstatOrNull(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function assertRegularDirectory(dirPath, label) {
  const stat = lstatOrNull(dirPath);
  if (!stat) throw new InstallerError(`${label} does not exist: ${dirPath}`, 'missing_directory');
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new InstallerError(`${label} is not a regular directory: ${dirPath}`, 'unsafe_directory');
  }
  let real;
  try {
    real = fs.realpathSync(dirPath);
  } catch {
    throw new InstallerError(`${label} could not be resolved: ${dirPath}`, 'unsafe_directory');
  }
  if (normalizedPathKey(real) !== normalizedPathKey(dirPath)) {
    throw new InstallerError(`${label} is a link, junction or reparse point: ${dirPath}`, 'unsafe_directory');
  }
}

// Only the detector's Community paths get this exception. Walk directory
// links one hop at a time so a UNC or device target is not followed here.
function requireLocalPath(value) {
  if (!path.isAbsolute(value) || /^[\\/]{2}/.test(value) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
    || (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(':')))) {
    throw new InstallerError('Choose a local Community folder in MSFS.', 'unsafe_directory');
  }
}

function directoryId(dir) {
  const stat = fs.lstatSync(dir, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || !stat.ino) {
    throw new InstallerError('FlightFabric could not verify the toolbar location.', 'unsafe_directory');
  }
  return String(stat.dev) + ':' + String(stat.ino);
}

function resolveCommunityRoot(source) {
  requireLocalPath(source);
  let candidate = path.resolve(source);
  for (let hops = 0; hops <= 8; hops++) {
    let current = path.parse(candidate).root;
    const parts = candidate.slice(current.length).split(path.sep);
    let redirected = false;
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      const stat = lstatOrNull(current);
      if (!stat) {
        throw new InstallerError('The Community folder is unavailable. Check the link and drive, then choose Check again.', 'missing_directory');
      }
      if (!stat.isSymbolicLink()) continue;
      const link = fs.readlinkSync(current);
      const destination = path.isAbsolute(link) ? link : path.resolve(path.dirname(current), link);
      requireLocalPath(destination);
      candidate = path.join(destination, ...parts.slice(index + 1));
      redirected = true;
      break;
    }
    if (redirected) continue;
    const dir = fs.realpathSync.native(source);
    requireLocalPath(dir);
    if (dir === path.parse(dir).root || dir.toLowerCase().split(path.sep).includes(contract.PACKAGE_DIRECTORY_NAME)) {
      throw new InstallerError('A Community folder cannot be a drive root or inside the toolbar package.', 'unsafe_directory');
    }
    assertRegularDirectory(dir, 'Community folder');
    const id = directoryId(dir);
    if (id !== directoryId(current)) throw locationChanged();
    return { source, dir, id, redirected: hops > 0 || normalizedPathKey(source) !== normalizedPathKey(dir) };
  }
  throw new InstallerError('Too many links in the Community folder path.', 'unsafe_directory');
}

function locationChanged() {
  return new InstallerError('The toolbar location changed. Check the folders and try again.', 'community_changed');
}

// Only traverse the fixed package tree. Missing files can be repaired, but
// replacing a directory containing an extra file would discard someone's data.
const PACKAGE_FILES = new Set([...contract.PACKAGE_PAYLOAD_FILES, contract.MANIFEST_FILE, contract.LAYOUT_FILE]);
const PACKAGE_DIRS = new Set();
for (const file of PACKAGE_FILES) {
  for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) PACKAGE_DIRS.add(dir);
}

// A case-sensitive directory can hold two distinct files. Only accept another
// spelling when the normal manifest lookup already identifies this exact file.
function sameManifest(dir, actual) {
  const expected = fs.lstatSync(path.join(dir, contract.MANIFEST_FILE), { bigint: true, throwIfNoEntry: false });
  return expected?.isFile() && expected.nlink === 1n && expected.ino !== 0n
    && expected.dev === actual.dev && expected.ino === actual.ino;
}

function checkPackageTree(dir, prefix = '', desktopFiles = null) {
  const handle = fs.opendirSync(dir);
  try {
    let entry;
    while ((entry = handle.readSync())) {
      const name = prefix + entry.name;
      const file = path.join(dir, entry.name);
      const stat = fs.lstatSync(file, { bigint: true });
      if (stat.isFile() && stat.nlink === 1n) {
        if (PACKAGE_FILES.has(name)) continue;
        if (name.toLowerCase() === contract.MANIFEST_FILE && sameManifest(dir, stat)) continue;
        // Only the owned-package inspection collects metadata. Bundled files
        // and trees about to be deleted still have the strict allowlist.
        if (desktopFiles && stat.ino && entry.name.toLowerCase() === 'desktop.ini') {
          desktopFiles.push({ name, id: String(stat.dev) + ':' + String(stat.ino) });
          continue;
        }
      }
      if (stat.isDirectory() && PACKAGE_DIRS.has(name)) {
        assertRegularDirectory(file, 'Toolbar subfolder');
        checkPackageTree(file, name + '/', desktopFiles);
        continue;
      }
      throw new InstallerError(`Move the unexpected file, folder or link outside the toolbar folder first: ${name}`, 'unsafe_package');
    }
  } finally {
    handle.closeSync();
  }
}

function readJsonOrNull(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readTextOrNull(filePath, maxBytes = 65536) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function payloadPath(rootDir, relativePath) {
  return path.join(rootDir, ...relativePath.split('/'));
}

/**
 * A recognisable manifest alone does not authorise replacing a folder.
 */
function inspectPackageDirectory(dir) {
  const stat = lstatOrNull(dir);
  if (!stat) return { present: false, owned: false, safe: false, problems: [], manifest: null, config: null };
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return { present: true, owned: false, safe: false, problems: ['target is not a regular directory'], manifest: null, config: null };
  }
  const manifest = readJsonOrNull(path.join(dir, contract.MANIFEST_FILE));
  const owned = contract.isOwnedManifest(manifest);
  const problems = [];
  if (!owned) {
    return { present: true, owned: false, safe: false, problems: ['manifest does not identify the FlightFabric toolbar package'], manifest, config: null };
  }
  const desktopFiles = [];
  try {
    assertRegularDirectory(dir, 'Toolbar folder');
    checkPackageTree(dir, '', desktopFiles);
  } catch (error) {
    return { present: true, owned, safe: false, problems: [error.message], manifest, config: null };
  }
  const layout = readJsonOrNull(path.join(dir, contract.LAYOUT_FILE));
  const sizes = new Map();
  if (Array.isArray(layout?.content) && layout.content.length === contract.PACKAGE_PAYLOAD_FILES.length) {
    for (const entry of layout.content) sizes.set(entry?.path, entry?.size);
  }
  // Paths in layout.json are untrusted. Only stat files from the contract.
  for (const relativePath of contract.PACKAGE_PAYLOAD_FILES) {
    const fileStat = lstatOrNull(payloadPath(dir, relativePath));
    if (!fileStat || !fileStat.isFile()) problems.push(`missing ${relativePath}`);
    else if (sizes.get(relativePath) !== fileStat.size) problems.push(`Invalid layout.json entry for ${relativePath}`);
  }
  const config = contract.parseConfigSource(readTextOrNull(payloadPath(dir, contract.CONFIG_FILE)));
  if (!config) problems.push('configuration script is missing or invalid');
  else if (!contract.isValidPackageVersion(config.packageVersion) || config.packageVersion !== manifest.package_version) {
    problems.push('The installed toolbar files have inconsistent versions.');
  }
  return {
    present: true,
    owned: true,
    safe: true,
    desktopFiles,
    problems,
    manifest,
    config,
  };
}

function classifyInstalled(inspection, ports) {
  if (!inspection.present) return STATUS.NOT_INSTALLED;
  if (!inspection.owned) return STATUS.FOREIGN_PACKAGE;
  if (!inspection.safe) return STATUS.BLOCKED;
  if (inspection.problems.length > 0) return STATUS.REPAIR_REQUIRED;
  if (needsUpdate(inspection.config.packageVersion)) return STATUS.UPDATE_AVAILABLE;
  if (inspection.config.httpPort !== ports.httpPort || inspection.config.wsPort !== ports.wsPort) {
    return STATUS.CONFIGURATION_UPDATE_REQUIRED;
  }
  return STATUS.INSTALLED;
}

function verifySource(sourceDir) {
  assertRegularDirectory(sourceDir, 'Toolbar package source');
  checkPackageTree(sourceDir);
  const problems = [];
  for (const relativePath of contract.PACKAGE_PAYLOAD_FILES) {
    const stat = lstatOrNull(payloadPath(sourceDir, relativePath));
    if (!stat || !stat.isFile() || stat.size > 1024 * 1024) problems.push(`missing or oversized ${relativePath}`);
  }
  const manifest = readJsonOrNull(path.join(sourceDir, contract.MANIFEST_FILE));
  if (!contract.isOwnedManifest(manifest)) problems.push('manifest identity is wrong');
  else if (manifest.package_version !== packageVersion) problems.push(`expected toolbar package ${packageVersion}`);
  const configTemplate = readTextOrNull(payloadPath(sourceDir, contract.CONFIG_FILE));
  if (configTemplate !== contract.renderConfigTemplate(packageVersion)) {
    problems.push('configuration template does not match this toolbar package');
  }
  if (problems.length > 0) {
    throw new InstallerError(`Toolbar package source is incomplete: ${problems.join('; ')}`, 'source_invalid');
  }
  return { manifest, configTemplate };
}

/**
 * Write a configured copy of the source package into `stageDir`.
 * Only the contract payload files are copied; layout and manifest are
 * regenerated from what was actually written.
 */
function stagePackage(sourceDir, stageDir, { ports, configTemplate }) {
  fs.mkdirSync(stageDir, { recursive: false });
  const digest = createHash('sha256');
  for (const relativePath of contract.PACKAGE_PAYLOAD_FILES) {
    const destination = payloadPath(stageDir, relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const config = relativePath === contract.CONFIG_FILE;
    const bytes = config ? configTemplate : fs.readFileSync(payloadPath(sourceDir, relativePath));
    digest.update(relativePath).update(bytes);
    fs.writeFileSync(destination, config ? contract.substituteConfigPorts(bytes, ports) : bytes, { flag: 'wx' });
  }
  if (digest.digest('hex') !== contract.PACKAGE_PAYLOAD_SHA256) {
    throw new InstallerError('The bundled toolbar files have changed. Reinstall FlightFabric before trying again.', 'source_invalid');
  }
  const entries = contract.PACKAGE_PAYLOAD_FILES.map((relativePath) => {
    const stat = fs.statSync(payloadPath(stageDir, relativePath));
    return { path: relativePath, size: stat.size, mtimeMs: stat.mtimeMs };
  });
  const layout = contract.buildLayout(entries);
  const totalPackageSize = entries.reduce((sum, entry) => sum + entry.size, 0);
  const manifest = contract.buildManifest({ packageVersion, totalPackageSize });
  fs.writeFileSync(path.join(stageDir, contract.LAYOUT_FILE), contract.serializeLayout(layout), 'utf8');
  fs.writeFileSync(path.join(stageDir, contract.MANIFEST_FILE), contract.serializeManifest(manifest), 'utf8');
  verifyConfiguredPackage(stageDir, ports);
}

function verifyConfiguredPackage(dir, ports) {
  const check = inspectPackageDirectory(dir);
  if (check.desktopFiles?.length) {
    throw new InstallerError('Unexpected folder settings appeared in the new toolbar package.', 'staging_invalid');
  }
  if (classifyInstalled(check, ports) !== STATUS.INSTALLED || check.config.packageVersion !== packageVersion) {
    throw new InstallerError(`Toolbar package failed verification: ${check.problems.join(', ') || 'unexpected version or ports'}`, 'staging_invalid');
  }
}

/**
 * @param {object} options
 * @param {() => Array<object>} options.detectInstalls  read-only MSFS detector
 * @param {(changes: {install: string|null, remove: string[]}) => Promise<boolean>} [options.confirmRedirect]
 * @param {() => string} options.resolveSourceDir        bundled package location
 * @param {() => { httpPort: number, wsPort: number }} options.getPorts
 * @param {(...args: unknown[]) => void} [options.logger]
 * @param {(from: string, to: string) => void} [options.rename]  fs.renameSync override for tests
 */
function createToolbarPanelInstaller(options) {
  const {
    detectInstalls,
    confirmRedirect,
    resolveSourceDir,
    getPorts,
    logger = () => {},
    rename = (from, to) => fs.renameSync(from, to),
  } = options || {};
  if (typeof detectInstalls !== 'function') throw new TypeError('detectInstalls is required');
  if (typeof resolveSourceDir !== 'function') throw new TypeError('resolveSourceDir is required');
  if (typeof getPorts !== 'function') throw new TypeError('getPorts is required');

  function currentPorts() {
    return contract.assertPorts(getPorts());
  }

  function resolveInstall(installId) {
    if (typeof installId !== 'string' || !SUPPORTED_INSTALL_ID.test(installId)) {
      throw new InstallerError('Only MSFS 2024 Microsoft Store or Steam installations are supported.', 'unsupported_install');
    }
    const entry = (detectInstalls() || []).find((candidate) => candidate && candidate.id === installId);
    if (!entry || entry.found !== true) {
      throw new InstallerError('That MSFS 2024 installation was not found on this PC.', 'install_not_found');
    }
    if (entry.packagesError) throw new InstallerError(entry.packagesError, 'packages_unavailable');
    return entry;
  }

  /**
   * Community folders for an install: the legacy `Community` folder first
   * (where MSFS 2024 mounts html_ui toolbar packages), then `Community2024`
   * as a fallback and as a place stray copies are cleaned up from.
   */
  function communityCandidates(entry) {
    return [entry.communityFolder, entry.community2024Folder].filter(value => typeof value === 'string' && value);
  }

  function communityLocations(candidates) {
    const roots = [];
    let secondaryUnavailable = false;
    for (const [index, source] of candidates.entries()) {
      try {
        const root = resolveCommunityRoot(source);
        // Community2024 is a cleanup destination only if it holds a separate
        // copy. Its link does not authorise (or require a prompt for) changes.
        if (index && (root.id === roots[0].id || !lstatOrNull(targetIn(root.dir)))) continue;
        roots.push(root);
      } catch (error) {
        // Only a secondary location that cannot be reached may be skipped.
        // Unsafe roots and package ownership failures still stop the operation.
        if (!index || !['missing_directory', 'ENOENT', 'ENODEV', 'EACCES', 'EPERM'].includes(error.code)) throw error;
        secondaryUnavailable = true;
      }
    }
    const redirected = roots.some(root => root.redirected);
    if (redirected && typeof confirmRedirect !== 'function') {
      throw new InstallerError('The linked Community folder needs confirmation in FlightFabric.', 'unsafe_directory');
    }
    return { roots, redirected, folders: roots.map(root => root.dir), secondaryUnavailable };
  }

  function targetIn(communityDir) {
    assertRegularDirectory(communityDir, 'Community folder');
    const target = path.resolve(communityDir, contract.PACKAGE_DIRECTORY_NAME);
    if (path.basename(target) !== contract.PACKAGE_DIRECTORY_NAME || !isExactChild(communityDir, target)) {
      throw new InstallerError('Toolbar package target resolved outside the Community folder.', 'unsafe_target');
    }
    return target;
  }

  function describeInstall(entry, ports) {
    const candidates = communityCandidates(entry);
    const primary = candidates[0] || null;
    let locations;
    let status = STATUS.NOT_INSTALLED;
    let inspection = null;
    let problems = [];
    const strayCopies = [];
    if (entry.packagesError || !primary) {
      return {
        installId: entry.id,
        label: entry.label,
        found: true,
        communityFolder: null,
        status: entry.packagesError ? STATUS.BLOCKED : STATUS.NOT_INSTALLED,
        installedVersion: null,
        installedPorts: null,
        problems: [entry.packagesError || 'No Community folder was found for this installation.'],
        canInstall: false,
        strayCopies,
      };
    }
    try {
      locations = communityLocations(candidates);
      const target = targetIn(locations.folders[0]);
      inspection = inspectPackageDirectory(target);
      status = classifyInstalled(inspection, ports);
      problems = inspection.problems.slice();
    } catch (error) {
      status = STATUS.BLOCKED;
      problems = [error.message];
    }
    for (const folder of locations?.folders.slice(1) || []) {
      try {
        const stray = inspectPackageDirectory(targetIn(folder));
        if (stray.present) {
          strayCopies.push({ folder, owned: stray.owned });
          if (!stray.owned || !stray.safe) {
            status = STATUS.BLOCKED;
            problems.push(`Check the other toolbar folder in ${folder}. ${stray.problems[0]}`);
          }
        }
      } catch (error) {
        status = STATUS.BLOCKED;
        problems.push(error.message);
      }
    }
    // Only expose a remaining copy after the ownership and tree checks above.
    if (strayCopies.length) {
      if (status === STATUS.INSTALLED) status = STATUS.DUPLICATE;
      else if (status === STATUS.NOT_INSTALLED) status = STATUS.SECONDARY_ONLY;
    }
    return {
      installId: entry.id,
      label: entry.label,
      found: true,
      communityFolder: primary,
      secondaryUnavailable: locations?.secondaryUnavailable === true,
      status,
      installedVersion: contract.isValidPackageVersion(inspection?.manifest?.package_version) ? inspection.manifest.package_version : null,
      installedPorts: inspection && inspection.config ? { httpPort: inspection.config.httpPort, wsPort: inspection.config.wsPort } : null,
      problems,
      canInstall: status !== STATUS.FOREIGN_PACKAGE && status !== STATUS.BLOCKED,
      strayCopies,
    };
  }

  function getStatus() {
    let ports = null;
    let portsError = '';
    try {
      ports = currentPorts();
    } catch (error) {
      portsError = error.message;
    }
    let sourceError = '';
    try {
      verifySource(resolveSourceDir());
    } catch (error) {
      sourceError = error.message;
    }
    const installs = [];
    for (const entry of detectInstalls() || []) {
      if (!entry || typeof entry.id !== 'string' || !SUPPORTED_INSTALL_ID.test(entry.id)) continue;
      if (entry.found !== true) {
        installs.push({
          installId: entry.id,
          label: entry.label,
          found: false,
          communityFolder: null,
          status: STATUS.NOT_INSTALLED,
          installedVersion: null,
          installedPorts: null,
          problems: [],
          canInstall: false,
          strayCopies: [],
        });
        continue;
      }
      installs.push(describeInstall(entry, ports || { httpPort: null, wsPort: null }));
    }
    return {
      ok: !portsError && !sourceError,
      packageVersion,
      ports,
      error: portsError || sourceError || '',
      installs,
    };
  }

  function replaceablePackage(target) {
    const inspection = inspectPackageDirectory(target);
    if (!inspection.present) return null;
    if (!inspection.owned) {
      throw new InstallerError(`A different package already uses ${target}. It was left untouched.`, 'foreign_package');
    }
    if (!inspection.safe) {
      throw new InstallerError(inspection.problems[0], 'unsafe_package');
    }
    return { id: directoryId(target), desktopFiles: inspection.desktopFiles.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  // Never interpret desktop.ini, copy it into the new package, or let the
  // recursive removal consume it. Move it to an inactive name on the same
  // volume. If preservation fails the old files stay available for recovery.
  function preserveFolderSettings(communityDir, dir, expected, backups) {
    if (!isDeepStrictEqual(replaceablePackage(dir), expected)) throw locationChanged();
    if (!expected.desktopFiles.length) return;
    assertRegularDirectory(communityDir, 'Community folder');
    const backup = fs.mkdtempSync(path.join(communityDir, '.flightfabric-toolbar-backup-'));
    const backupId = directoryId(backup);
    backups.push(backup);
    for (const { name, id } of expected.desktopFiles) {
      const file = payloadPath(dir, name);
      const saved = path.join(backup, name.replaceAll('/', '-') + '.bak');
      assertRegularDirectory(path.dirname(file), 'Toolbar folder');
      assertRegularDirectory(backup, 'Backup folder');
      const stat = fs.lstatSync(file, { bigint: true });
      if (directoryId(backup) !== backupId || directoryId(dir) !== expected.id
        || !stat.isFile() || stat.nlink !== 1n || String(stat.dev) + ':' + String(stat.ino) !== id
        || !isExactChild(backup, saved) || lstatOrNull(saved)) throw locationChanged();
      fs.renameSync(file, saved);
    }
    const remaining = replaceablePackage(dir);
    if (remaining?.id !== expected.id || remaining.desktopFiles.length) throw locationChanged();
  }

  function removeOwnedPackage(communityDir, expected, operation, backups) {
    preserveFolderSettings(communityDir, targetIn(communityDir), expected, backups);
    return safeRemoveRootChildDirectorySync({
      rootDir: communityDir,
      childName: contract.PACKAGE_DIRECTORY_NAME,
      allowedChildNames: [contract.PACKAGE_DIRECTORY_NAME],
      operation,
    });
  }

  function removeStagingDir(communityDir, stagingDir) {
    // Preserve anything unexpected, including files added during the swap.
    assertRegularDirectory(stagingDir, 'Temporary toolbar folder');
    for (const child of fs.readdirSync(stagingDir)) {
      if (child !== STAGED_PACKAGE_DIR && child !== ROLLBACK_DIR) {
        throw new InstallerError('An unexpected item was added to the staging directory.', 'unsafe_package');
      }
      const dir = path.join(stagingDir, child);
      assertRegularDirectory(dir, 'Temporary package');
      checkPackageTree(dir);
    }
    safeRemoveRootChildDirectorySync({
      rootDir: communityDir,
      childName: path.basename(stagingDir),
      allowedChildNames: [path.basename(stagingDir)],
      operation: 'removeToolbarStaging',
    });
  }

  function prepareChange(installId) {
    const locations = communityLocations(communityCandidates(resolveInstall(installId)));
    const { folders } = locations;
    if (!folders.length) {
      throw new InstallerError('No Community folder was found for this installation.', 'community_missing');
    }
    // Preflight both locations before asking, including any automatic removal.
    return { ...locations, existing: folders.map(folder => replaceablePackage(targetIn(folder))) };
  }

  function applyChange(operation, plan) {
    const backups = [];
    let result;
    try {
      result = operation(plan, backups);
    } catch (error) {
      result = failure(error);
    }
    if (backups.length) {
      result.metadataBackups = backups;
      if (!result.ok) result.error += ' Check the folder settings backup at ' + backups.join(', ') + '.';
    }
    if (plan.secondaryUnavailable) result.secondaryUnavailable = true;
    return result;
  }

  let confirming = false;
  async function confirmChange(installId, operation, plan) {
    confirming = true;
    try {
      const targets = plan.folders.map(folder => path.join(folder, contract.PACKAGE_DIRECTORY_NAME));
      const install = operation === installPackage ? targets[0] : null;
      const remove = targets.filter((target, i) => target !== install && plan.existing[i]);
      if (await confirmRedirect({ install, remove }) !== true) {
        return { ok: false, code: 'cancelled' };
      }
      // Approval only covers the displayed destinations and the same directory
      // identities. Re-detect and validate the entire package trees after the wait.
      const current = prepareChange(installId);
      if (!isDeepStrictEqual(plan, current)) throw locationChanged();
      return applyChange(operation, current);
    } catch (error) {
      return failure(error);
    } finally {
      confirming = false;
    }
  }

  function change(installId, operation) {
    if (confirming) throw new InstallerError('Finish the current toolbar confirmation first.', 'busy');
    const plan = prepareChange(installId);
    if (plan.redirected && (operation === installPackage || plan.existing.some(Boolean))) {
      return confirmChange(installId, operation, plan);
    }
    return applyChange(operation, plan);
  }

  function installPackage({ folders, existing }, backups) {
    const ports = currentPorts();
    const sourceDir = resolveSourceDir();
    const { configTemplate } = verifySource(sourceDir);
    const communityDir = folders[0];
    const target = targetIn(communityDir);

    const stagingDir = fs.mkdtempSync(path.join(communityDir, STAGING_PREFIX));
    const stagedPackage = path.join(stagingDir, STAGED_PACKAGE_DIR);
    const rollbackCopy = path.join(stagingDir, ROLLBACK_DIR);
    let movedAside = false;
    let committed = false;
    try {
      stagePackage(sourceDir, stagedPackage, { ports, configTemplate });
      if (!isDeepStrictEqual(replaceablePackage(targetIn(communityDir)), existing[0])) throw locationChanged();
      if (existing[0]) {
        rename(target, rollbackCopy);
        movedAside = true;
        // Check what actually moved before committing or deleting the old copy.
        const previous = inspectPackageDirectory(rollbackCopy);
        if (!previous.owned || !previous.safe) throw new InstallerError('The toolbar folder changed during installation. Check its contents and try again.', 'unsafe_package');
      }
      try {
        rename(stagedPackage, target);
      } catch (error) {
        // Windows can briefly hold a just-written package. Retry only this
        // rename once, after rechecking the package and destination.
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        assertRegularDirectory(stagingDir, 'Temporary toolbar folder');
        verifyConfiguredPackage(stagedPackage, ports);
        if (lstatOrNull(targetIn(communityDir))) throw error;
        rename(stagedPackage, target);
      }
      try {
        verifyConfiguredPackage(target, ports);
      } catch (error) {
        rename(target, stagedPackage);
        throw error;
      }
      committed = true;
    } catch (error) {
      if (movedAside && !committed) {
        try {
          rename(rollbackCopy, target);
          movedAside = false;
        } catch (restoreError) {
          logger('Toolbar package rollback failed:', restoreError && restoreError.message);
          throw new InstallerError(
            `Installing failed and the previous copy could not be restored. It is kept at ${rollbackCopy}. ${error.message}`,
            'rollback_failed',
          );
        }
      }
      try {
        removeStagingDir(communityDir, stagingDir);
      } catch (cleanupError) {
        logger('Toolbar staging cleanup failed:', cleanupError && cleanupError.message);
        throw new InstallerError(`Installation stopped. Check the temporary folder at ${stagingDir}. ${error.message}`, 'cleanup_incomplete');
      }
      throw error instanceof InstallerError ? error : new InstallerError(`Installing the toolbar package failed: ${error.message}`, 'install_failed');
    }

    const cleanupErrors = [];
    let savingSettings = movedAside && existing[0].desktopFiles.length > 0;
    try {
      if (movedAside) preserveFolderSettings(communityDir, rollbackCopy, existing[0], backups);
      savingSettings = false;
      removeStagingDir(communityDir, stagingDir);
    } catch (cleanupError) {
      logger('Toolbar staging cleanup failed after commit:', cleanupError && cleanupError.message);
      cleanupErrors.push(savingSettings
        ? `Keep the previous folder at ${rollbackCopy} until you recover its desktop.ini files. ${cleanupError.message || ''}`
        : `Temporary toolbar files remain at ${stagingDir}. Close MSFS before removing that temporary folder. ${cleanupError.message || ''}`);
    }
    for (const [index, folder] of folders.entries()) {
      if (!index || !existing[index]) continue;
      try {
        removeOwnedPackage(folder, existing[index], 'removeToolbarStrayCopy', backups);
      } catch (strayError) {
        logger('Toolbar stray copy cleanup failed:', strayError && strayError.message);
        cleanupErrors.push(`An old toolbar copy could not be removed. Close MSFS and retry the installation. ${strayError.message || ''}`);
      }
    }
    if (cleanupErrors.length) {
      // The primary copy is already committed. Keep it and surface the partial
      // result so the UI does not announce success while old files remain.
      return {
        ok: false,
        code: 'cleanup_incomplete',
        error: `Toolbar files were installed, but cleanup did not finish. ${cleanupErrors.join(' ')}`,
        installedPath: target,
        restartRequired: true,
      };
    }
    return {
      ok: true,
      status: STATUS.INSTALLED,
      installedPath: target,
      restartRequired: true,
    };
  }

  function uninstallPackage({ folders, existing }, backups) {
    let removed = false;
    for (const [index, folder] of folders.entries()) {
      if (!existing[index]) continue;
      if (removeOwnedPackage(folder, existing[index], 'removeToolbarPackage', backups)) removed = true;
    }
    return { ok: true, removed, restartRequired: removed };
  }

  function failure(error) {
    logger('Toolbar installer error:', error && error.message);
    return {
      ok: false,
      error: error && error.message ? error.message : 'Toolbar installer failed.',
      code: error && error.code ? error.code : 'toolbar_installer_error',
    };
  }

  function guarded(operation) {
    return (...args) => {
      try {
        return operation(...args);
      } catch (error) {
        return failure(error);
      }
    };
  }

  return {
    getStatus: guarded(getStatus),
    install: guarded(installId => change(installId, installPackage)),
    uninstall: guarded(installId => change(installId, uninstallPackage)),
  };
}

module.exports = {
  STATUS,
  SUPPORTED_INSTALL_ID,
  createToolbarPanelInstaller,
  inspectPackageDirectory,
};
