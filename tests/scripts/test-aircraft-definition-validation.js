'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { validateAircraftDefinitions } = require('../../scripts/validate-aircraft-definitions');

const ROOT = path.resolve(__dirname, '../..');
const validator = path.join(ROOT, 'scripts/validate-aircraft-definitions.js');
const sourceDirectory = path.join(ROOT, 'backend/aircraft/aircraft-definitions');
function yamlFiles(root) {
  return fs.readdirSync(root, { recursive: true }).filter(file => file.endsWith('.yaml'))
    .map(file => file.split(path.sep).join('/')).sort();
}
const sourceFiles = yamlFiles(sourceDirectory);

test('built aircraft assets are canonical JSON-compatible YAML with unchanged authored data', () => {
  const runtimeDirectory = path.join(ROOT, 'dist/backend/aircraft/aircraft-definitions');
  assert.equal(fs.existsSync(path.join(ROOT, 'dist/backend/aircraft/profiles/examples')), false);
  assert.deepEqual(yamlFiles(runtimeDirectory), sourceFiles);
  const { parse } = require('yaml');
  for (const file of sourceFiles) {
    const authored = parse(fs.readFileSync(path.join(sourceDirectory, file), 'utf8'));
    const runtime = fs.readFileSync(path.join(runtimeDirectory, file), 'utf8');
    assert.equal(runtime, JSON.stringify(authored), file);
  }
});

function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'ff-yaml-validation-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), parent);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const directory = path.join(root, 'aircraft-definitions');
  fs.mkdirSync(path.join(directory, 'integrations'), { recursive: true });
  fs.mkdirSync(path.join(directory, 'profiles'));
  // The PMDG 737 command bindings refer to the shared command vocabulary.
  for (const file of ['integrations/pmdg-737.yaml', 'shared-commands.yaml']) fs.copyFileSync(path.join(sourceDirectory, file), path.join(directory, file));
  const profileFile = path.join(directory, 'profiles/test.yaml');
  const profile = 'schemaVersion: 1\nprofiles:\n  bundled/msfs/test-aircraft:\n    id: test-aircraft\n';
  fs.writeFileSync(profileFile, profile);
  return { root, directory, profileFile, profile };
}

test('source and compiled preflight validate the complete catalogue without historical snapshot files', () => {
  const source = validateAircraftDefinitions();
  const compiled = validateAircraftDefinitions({ compiled: true });
  assert.deepEqual(compiled, source);
  const baseline = require('../fixtures/aircraft-yaml-catalogue-baseline.json');
  const { reviewedProfileFingerprints } = require('../helpers/pre-execution-catalogue-projection');
  // Preserve the frozen migration baseline and count the separately reviewed
  // profiles and controls covered by the catalogue parity tests.
  const expected = { ...baseline.totals, profiles: Object.keys(reviewedProfileFingerprints).length };
  for (const addition of [...Object.values(require('../fixtures/requested-aircraft-controls-20261017.json')),
    require('../fixtures/pmdg-777-heading-select-20261116.json')]) {
    for (const key of ['fields', 'actions']) expected[key] += Object.keys(addition[key]).length;
  }
  // Cabin pressurization was removed on 2026-12-13: cabin altitude, its rate
  // and the pressure differential, in each of eleven integrations.
  const cabinRemoval = require('../fixtures/cabin-pressurization-removal-20261213.json');
  expected.fields -= cabinRemoval.integrations.length * Object.keys(cabinRemoval.fields).length;
  // Independent captain and FO returns from STD on Fenix, A32NX and A380X.
  expected.actions += 2 * 3;
  // Independent Fenix speed, heading and vertical window dash flags.
  expected.fields += 3;
  // Independent iniBuilds A350 AP1 / AP2 feedback and off/on intents.
  expected.fields += 2;
  expected.actions += 4;
  // Both A380s. FlyByWire uses separate V/S and FPA readings.
  expected.fields += 12 + 9;
  expected.actions += 24 + 15;
  // Integrations written directly in YAML after the conversion, whose
  // behaviour their own integration tests check.
  const { parse } = require('yaml');
  for (const file of ['toliss-a320-family.yaml', 'zibo-737-800.yaml', 'laminar-737-800.yaml', 'laminar-a330-300.yaml']) {
    const { integration } = parse(fs.readFileSync(path.join(sourceDirectory, 'integrations', file), 'utf8'));
    expected.integrations += 1;
    expected.fields += Object.keys(integration.fields).length;
    for (const entry of Object.values(integration.actions)) expected.actions += entry.settings?.length ?? 1;
  }
  for (const key of ['integrations', 'profiles', 'fields', 'actions']) assert.equal(source[key], expected[key], key);
  assert.equal(source.documents, sourceFiles.length);
  assert.ok(source.routes >= source.actions);
});

test('source and compiled checks report both sides of a release filename mismatch', t => {
  const read = fs.readFileSync;
  const releaseFile = path.join(ROOT, 'release-profiles/user.json');
  const release = JSON.parse(read(releaseFile, 'utf8'));
  const index = release.include.backend.indexOf('aircraft/aircraft-definitions/integrations/pmdg-737.yaml');
  assert.notEqual(index, -1);
  release.include.backend[index] = 'aircraft/aircraft-definitions/integrations/old-name.yaml';
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    file === releaseFile ? JSON.stringify(release) : read(file, ...args));
  for (const compiled of [false, true]) {
    assert.throws(() => validateAircraftDefinitions({ compiled }),
      /release-profiles\/user\.json.*missing files: integrations\/old-name\.yaml.*missing release entries: integrations\/pmdg-737\.yaml/);
  }
  release.include.backend[index] = 'aircraft/aircraft-definitions/integrations/pmdg-737.yaml';
  release.include.backend.push(release.include.backend[index]);
  assert.throws(() => validateAircraftDefinitions({ compiled: true }), /Duplicate aircraft definition.*pmdg-737\.yaml/);
});

test('discovery uses a stable filename order even when directory entries are reversed', t => {
  const { readAircraftDefinitionFiles } = require('../../dist/backend/aircraft/integration-engine/definition-discovery');
  const read = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (...args) => read(...args).reverse());
  assert.deepEqual(readAircraftDefinitionFiles(sourceDirectory), sourceFiles);
});

test('build normalization preserves YAML values that JSON cannot represent losslessly', context => {
  const { root, directory, profileFile } = fixture(context);
  const source = 'schemaVersion: 1\nprofiles:\n  bundled/msfs/test-aircraft:\n    id: test-aircraft\n    threshold: -0\n';
  fs.writeFileSync(profileFile, source);
  const destination = path.join(root, 'copied-definitions');
  fs.cpSync(directory, destination, { recursive: true });
  require('../../scripts/build-backend-runtime').normalizeAircraftDefinitionAssets(directory, destination);
  assert.equal(fs.readFileSync(path.join(destination, 'profiles/test.yaml'), 'utf8'), source);
  const { loadYamlDocument } = require('../../dist/backend/aircraft/integration-engine/yaml-reader');
  const loaded = loadYamlDocument(path.join(destination, 'profiles/test.yaml'), () => true);
  assert(Object.is(loaded.profiles['bundled/msfs/test-aircraft'].threshold, -0));
  const integration = fs.readFileSync(path.join(destination, 'integrations/pmdg-737.yaml'), 'utf8');
  assert.equal(integration, JSON.stringify(JSON.parse(integration)));
});

test('preflight re-reads profile-only YAML after a successful check and recovers after correction', t => {
  const { directory, profileFile, profile } = fixture(t);
  for (const compiled of [false, true]) {
    const expected = validateAircraftDefinitions({ directory, compiled });
    fs.writeFileSync(profileFile, 'schemaVersion: 1\nprofiles: [');
    assert.throws(() => validateAircraftDefinitions({ directory, compiled }), /Invalid aircraft definition.*profiles[\\/]test\.yaml/);
    fs.writeFileSync(profileFile, profile);
    assert.deepEqual(validateAircraftDefinitions({ directory, compiled }), expected);
  }
});

test('validation CLI rejects malformed profile-only assets with a nonzero exit and file diagnostic', t => {
  const { directory, profileFile } = fixture(t);
  fs.writeFileSync(profileFile, 'schemaVersion: 1\nprofiles: [');
  const result = spawnSync(process.execPath, [validator, '--directory', directory], { encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Aircraft definition validation failed:.*profiles[\\/]test\.yaml/);
  assert.doesNotMatch(result.stdout, /Aircraft definitions valid/);
});

test('backend build rejects invalid YAML before deleting an existing runtime', t => {
  const { root, directory, profileFile } = fixture(t);
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.copyFileSync(path.join(ROOT, 'scripts/build-backend-runtime.js'), path.join(scripts, 'build-backend-runtime.js'));
  fs.copyFileSync(path.join(ROOT, 'scripts/build-owner.js'), path.join(scripts, 'build-owner.js'));
  fs.mkdirSync(path.join(root, 'electron', 'backend-process'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'electron/backend-process/runtime-owner-lock.js'), path.join(root, 'electron/backend-process/runtime-owner-lock.js'));
  // Only toolchain/scratch location lookup is stubbed. The build invokes the
  // real validator with the real parser and malformed fixture; no Cargo/tsc runs.
  fs.writeFileSync(path.join(scripts, 'rust-toolchain.js'), 'exports.resolveCargo = () => { throw new Error("Unexpected Cargo invocation"); };\n');
  fs.writeFileSync(path.join(scripts, 'repo-scratch.js'),
    'const path = require("node:path"); exports.getRepoScratchPath = (...parts) => path.join(__dirname, "../.tmp", ...parts);\n'
    + 'exports.resetRepoScratchDirectory = () => { throw new Error("Unexpected scratch reset"); };\n');
  fs.writeFileSync(path.join(scripts, 'validate-aircraft-definitions.js'),
    `require(${JSON.stringify(validator)}).main(['--directory', ${JSON.stringify(directory)}]);\n`);
  const existingRuntime = path.join(root, 'dist/backend');
  fs.mkdirSync(existingRuntime, { recursive: true });
  const sentinel = path.join(existingRuntime, 'existing-runtime.txt');
  fs.writeFileSync(sentinel, 'Existing usable runtime');
  fs.writeFileSync(profileFile, 'schemaVersion: 1\nprofiles: [');
  const result = spawnSync(process.execPath, [path.join(scripts, 'build-backend-runtime.js')],
    { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /profiles[\\/]test\.yaml/);
  assert.doesNotMatch(result.stderr, /Unexpected Cargo|Unexpected scratch/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'Existing usable runtime');
  assert.doesNotMatch(result.stdout, /Backend runtime build complete/);
});
