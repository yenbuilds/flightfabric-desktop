#!/usr/bin/env node
// test-package-drift.js
// Release consistency guards for the app's package manifests and version sources.
//
//  1. VERSION SOURCE GUARDS: app manifests, lockfiles, the recovery launcher
//     and the published update manifest agree with the root package version,
//     and the app lockfiles keep their security patch floors.
//
//  2. PACKAGED FRONTEND GUARDS: packaged HTML loads no fonts from a CDN, and
//     the update checker keeps its version source and desktop-only start.
//
// WebSocket messages are not checked here. Message identifiers are checked by
// backend/tests/core/ws-bootstrap.test.ts. Some payloads have exact-output
// tests, such as those in backend/tests/events/broadcasters.test.ts; others
// have none.

'use strict';

const { readRepoSource } = require('./backend-source-paths');
const { resolveBackendRuntimeFile } = require('./backend-runtime-paths');

let passed = 0;
let failed = 0;

function fail(message) {
  failed++;
  console.error(`  FAIL ${message}`);
}

function pass(message) {
  passed++;
  console.log(`  PASS ${message}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function test(name, fn) {
  try {
    fn();
    pass(name);
  } catch (err) {
    fail(`${name}: ${err.message}`);
  }
}

function read(relativePath) {
  return readRepoSource(relativePath, 'utf8');
}

// ─── Cached sources ────────────────────────────────────────────────────────

const SIMBRIDGE_CORE_JS = read('backend/core/simbridge-core.js');
const ROOT_PACKAGE_JSON = JSON.parse(read('package.json'));
const ROOT_VERSION = ROOT_PACKAGE_JSON.version;
const ELECTRON_LAUNCHER_HTML = read('electron/launcher/index.html');
const UPDATE_MANIFEST_JSON = readJson('update-manifest.json');
const APP_VERSION_TARGETS = [
  {
    label: 'backend',
    manifest: 'backend/package.json',
    lockfile: 'backend/package-lock.json',
  },
  {
    label: 'frontend',
    manifest: 'frontend/package.json',
    lockfile: 'frontend/package-lock.json',
  },
  {
    label: 'electron',
    manifest: 'electron/package.json',
    lockfile: 'electron/package-lock.json',
  },
];

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

function compareAppVersions(left, right) {
  const parse = (value, label) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
    assert(match, `${label} is not a supported app version: ${JSON.stringify(value)}`);
    return match.slice(1).map(Number);
  };
  const leftParts = parse(left, 'left version');
  const rightParts = parse(right, 'right version');
  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) {
      return leftParts[index] < rightParts[index] ? -1 : 1;
    }
  }
  return 0;
}

function getFrontendHtmlEntrypoints() {
  return [
    'frontend/index.html',
  ];
}

// ─── Version source guards ─────────────────────────────────────────────────

console.log('\n--- Version source guards ---');

test('app-version helper resolves to the root package version', () => {
  const { getAppVersion, getDisplayAppVersion } = require(resolveBackendRuntimeFile('core', 'updates', 'app-version.js'));
  const expectedDisplay = `${ROOT_VERSION} Alpha`;
  assert(getDisplayAppVersion() === expectedDisplay, `Expected display version ${expectedDisplay}`);
  assert(ROOT_VERSION, 'root package.json version missing');
  assert(
    getAppVersion() === ROOT_VERSION,
    `getAppVersion() returned ${JSON.stringify(getAppVersion())}; expected ${JSON.stringify(ROOT_VERSION)}`,
  );
});

test('app-owned manifests match the root package version', () => {
  assert(ROOT_VERSION, 'root package.json version missing');
  const mismatches = [];

  for (const target of APP_VERSION_TARGETS) {
    const manifest = readJson(target.manifest);
    if (manifest.version !== ROOT_VERSION) {
      mismatches.push(`${target.manifest}=${JSON.stringify(manifest.version)}`);
    }
  }

  assert(
    mismatches.length === 0,
    `App manifests do not match root package.json version ${JSON.stringify(ROOT_VERSION)}: ${mismatches.join(', ')}`,
  );
});

test('app-owned lockfiles match the root package version', () => {
  assert(ROOT_VERSION, 'root package.json version missing');
  const mismatches = [];

  for (const target of APP_VERSION_TARGETS) {
    const lockfile = readJson(target.lockfile);
    if (lockfile.version !== ROOT_VERSION) {
      mismatches.push(`${target.lockfile} version=${JSON.stringify(lockfile.version)}`);
    }
    const rootPkgVersion = lockfile.packages && lockfile.packages[''] ? lockfile.packages[''].version : null;
    if (rootPkgVersion !== ROOT_VERSION) {
      mismatches.push(`${target.lockfile} packages[""].version=${JSON.stringify(rootPkgVersion)}`);
    }
  }

  assert(
    mismatches.length === 0,
    `App lockfiles do not match root package.json version ${JSON.stringify(ROOT_VERSION)}: ${mismatches.join(', ')}`,
  );
});

test('app-owned dependency locks retain the security patch floors', () => {
  const wsFloor = '8.23.4';
  const tarFloor = '8.2.1';
  const patchFloors = [
    ['package-lock.json', 'node_modules/brace-expansion', '5.0.8'],
    ['package-lock.json', 'node_modules/fast-uri', '3.1.5'],
    ['package-lock.json', 'node_modules/cross-spawn', '7.1.1'],
    ['package-lock.json', 'node_modules/ws', wsFloor],
    ['package-lock.json', 'node_modules/postcss', '8.5.18'],
    ['backend/package-lock.json', 'node_modules/fast-uri', '3.1.5'],
    ['backend/package-lock.json', 'node_modules/ws', wsFloor],
    ['frontend/package-lock.json', 'node_modules/postcss', '8.5.18'],
    ['frontend/package-lock.json', 'node_modules/vite', '6.4.5'],
    ['electron/package-lock.json', 'node_modules/@electron/asar', '4.3.1'],
    ['electron/package-lock.json', 'node_modules/@electron/rebuild', '4.0.4'],
    ['electron/package-lock.json', 'node_modules/electron-builder', '26.15.0'],
    ['electron/package-lock.json', 'node_modules/brace-expansion', '5.0.8'],
    ['electron/package-lock.json', 'node_modules/cross-spawn', '7.1.1'],
    ['electron/package-lock.json', 'node_modules/tar', tarFloor],
    ['electron/package-lock.json', 'node_modules/postcss', '8.5.18'],
  ];

  for (const [lockfilePath, packagePath, minimumVersion] of patchFloors) {
    const lockfile = readJson(lockfilePath);
    const lockedVersion = lockfile.packages?.[packagePath]?.version;
    assert(
      lockedVersion,
      `${lockfilePath} is missing ${packagePath}`,
    );
    assert(
      compareAppVersions(lockedVersion, minimumVersion) >= 0,
      `${lockfilePath} locks ${packagePath} at ${lockedVersion}; expected at least ${minimumVersion}`,
    );
  }

  // Include nested copies, not just hoisted locks. semver has a patched release per major line.
  const semverFloors = { 5: '5.7.3', 6: '6.3.2', 7: '7.8.6' };
  const minimumVersions = new Map([
    ['ws', wsFloor],
    ['tar', tarFloor],
    ['minimatch', '11.0.25'],
    ['@isaacs/nonrecursive-glob-match', '1.1.11'],
    ['glob', '15.0.14'],
    ['js-yaml', '4.3.3'],
    ['http-cache-semantics', '4.3.0'],
    ['plist', '5.0.1'],
  ]);
  for (const lockfilePath of ['package-lock.json', ...APP_VERSION_TARGETS.map(target => target.lockfile)]) {
    for (const [packagePath, entry] of Object.entries(readJson(lockfilePath).packages || {})) {
      const name = packagePath.split('node_modules/').pop();
      const minimumVersion = name === 'semver' ? semverFloors[entry.version.split('.')[0]] : minimumVersions.get(name);
      if (minimumVersion) {
        assert(compareAppVersions(entry.version, minimumVersion) >= 0,
          `${lockfilePath} retains vulnerable ${packagePath}@${entry.version}; expected at least ${minimumVersion}`);
      }
    }
  }
});

test('recovery launcher display matches the root package version', () => {
  const match = ELECTRON_LAUNCHER_HTML.match(/<span id="version">v([^<]+)<\/span>/);
  assert(match, 'electron launcher version marker missing');
  assert(
    match[1] === ROOT_VERSION,
    `electron launcher displays ${JSON.stringify(match[1])}; expected ${JSON.stringify(ROOT_VERSION)}`,
  );
});

test('published update manifest is self-consistent and not newer than the root candidate', () => {
  const publishedVersion = UPDATE_MANIFEST_JSON.version;
  const expectedDownloadUrl = require('../../scripts/release-names.js').publishedInstallerUrl(publishedVersion);
  assert(
    compareAppVersions(publishedVersion, ROOT_VERSION) <= 0,
    `update-manifest.json version ${JSON.stringify(publishedVersion)} is newer than root candidate ${JSON.stringify(ROOT_VERSION)}`,
  );
  assert(
    UPDATE_MANIFEST_JSON.downloadUrl === expectedDownloadUrl,
    `update-manifest.json downloadUrl is ${JSON.stringify(UPDATE_MANIFEST_JSON.downloadUrl)}; expected ${JSON.stringify(expectedDownloadUrl)}`,
  );
});

test('root Node requirement satisfies the locked Electron installer requirement', () => {
  const electronLock = readJson('electron/package-lock.json');
  const electronEngine = electronLock.packages?.['node_modules/electron']?.engines?.node;
  const rootEngine = ROOT_PACKAGE_JSON.engines?.node;
  const parseMinimum = (value) => {
    const match = String(value || '').match(/^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    assert(match, `unsupported minimum Node engine range: ${JSON.stringify(value)}`);
    return match.slice(1, 4).map((part) => Number(part || 0));
  };
  const compareVersions = (left, right) => {
    for (let index = 0; index < 3; index += 1) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
  };

  assert(electronEngine, 'locked Electron package is missing its Node engine requirement');
  assert(
    compareVersions(parseMinimum(rootEngine), parseMinimum(electronEngine)) >= 0,
    `root Node requirement ${JSON.stringify(rootEngine)} is below Electron's ${JSON.stringify(electronEngine)}`,
  );
});

console.log('\n--- Packaged frontend guards ---');

test('frontend HTML entrypoints do not depend on Google Fonts CDN', () => {
  const offenders = [];
  for (const relativePath of getFrontendHtmlEntrypoints()) {
    const src = read(relativePath);
    if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(src)) {
      offenders.push(relativePath);
    }
  }

  assert(
    offenders.length === 0,
    `Google Fonts CDN references remain in: ${offenders.join(', ')}`,
  );
});

test('simbridge-core does not use backend/package.json as the app update version source', () => {
  assert(
    !SIMBRIDGE_CORE_JS.includes("require('../package.json').version"),
    'simbridge-core.js must not read backend/package.json for update checks',
  );
});

test('update checker only starts in desktop launch modes', () => {
  assert(
    SIMBRIDGE_CORE_JS.includes('const updateChecksAllowed = config.env.isPackaged') &&
      SIMBRIDGE_CORE_JS.includes('|| config.env.isElectronBackend;') &&
      SIMBRIDGE_CORE_JS.includes('if (APP_VERSION && updateChecksAllowed) {'),
    'simbridge-core.js must gate update checker startup on packaged or Electron desktop mode',
  );
});

// ─── Summary ───────────────────────────────────────────────────────────────

console.log(`\nPackage drift tests: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
