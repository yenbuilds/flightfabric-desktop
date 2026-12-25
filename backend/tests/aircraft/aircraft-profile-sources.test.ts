import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearBundledProfileSourceCache, getBundledProfileSource,
  listBundledProfileSources, readBundledProfile,
} from '../../aircraft/profiles/aircraft-profile-sources.js';

function withDefinitions(documents: Record<string, unknown>, run: (directory: string) => void): void {
  const scratch = path.resolve('.tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'profile-sources-'));
  const directory = path.join(root, 'aircraft-definitions');
  fs.mkdirSync(directory);
  for (const [name, document] of Object.entries(documents)) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), typeof document === 'string' ? document : JSON.stringify(document));
  }
  try { run(directory); } finally {
    clearBundledProfileSourceCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const documentFor = (key: string, profile: Record<string, unknown>) => ({ schemaVersion: 1, profiles: { [key]: profile } });

test('bundled YAML profiles retain logical identity, discovery order, raw exports and isolated reads', () => {
  withDefinitions({
    'integrations/family.yaml': { schemaVersion: 1, integration: { id: 'family' }, profiles: {
      'bundled/xplane/generic': { id: 'generic', simulator: 'xplane', name: 'X-Plane generic' },
      'bundled/msfs/family': { id: 'family', simulator: 'msfs' },
      'bundled/msfs/family-variant': { id: 'family-variant', simulator: 'msfs' },
      'bundled/msfs/variant': { id: 'variant', simulator: 'msfs', extends: 'bundled/msfs/base', aircraft: { flaps: { notches: [] } } },
      'bundled/msfs/with_underscore': { id: 'with_underscore', simulator: 'msfs' },
    } },
    'profiles/base.yaml': documentFor('bundled/msfs/base', { id: 'base', namespace: 'bundled', simulator: 'msfs', abstract: true }),
  }, directory => {
    assert.deepEqual(listBundledProfileSources(directory).map(entry => entry.profileKey), [
      'bundled/msfs/base', 'bundled/msfs/family-variant', 'bundled/msfs/family',
      'bundled/msfs/variant', 'bundled/msfs/with_underscore', 'bundled/xplane/generic',
    ]);
    const source = getBundledProfileSource('bundled/msfs/variant', directory)!;
    assert.equal(source.filePath, path.join(directory, 'integrations/family.yaml'));
    assert.equal(source.rawProfile.extends, 'bundled/msfs/base');
    assert.equal(Object.isFrozen(source.rawProfile.aircraft.flaps.notches), true);
    const first = readBundledProfile(source.profileKey, directory)!;
    first.aircraft.flaps.notches.push({ value: 1 });
    assert.deepEqual(readBundledProfile(source.profileKey, directory)!.aircraft.flaps.notches, []);
    assert.equal(readBundledProfile('local/msfs/variant', directory), null);
    assert.equal(readBundledProfile('bundled/msfs/missing', directory), null);
  });
});

test('bundled YAML profiles reject duplicate keys and mismatched document identity', () => {
  withDefinitions({
    'profiles/first.yaml': documentFor('bundled/msfs/example', { id: 'example' }),
    'profiles/second.yaml': documentFor('bundled/msfs/example', { id: 'example' }),
  }, directory => assert.throws(() => listBundledProfileSources(directory), /Duplicate bundled aircraft profile/));
  for (const profile of [
    { id: 'other' }, { id: 'example', namespace: 'local' }, { id: 'example', simulator: 'xplane' },
  ]) {
    withDefinitions({ 'profiles/example.yaml': documentFor('bundled/msfs/example', profile) }, directory => {
      assert.throws(() => listBundledProfileSources(directory), /identity does not match/);
    });
  }
  withDefinitions({ 'profiles/example.yaml': documentFor('local/msfs/example', { id: 'example' }) }, directory => {
    assert.throws(() => listBundledProfileSources(directory), /Invalid aircraft definition/);
  });
});

test('discovery rejects misplaced aircraft definitions', () => {
  const profile = documentFor('bundled/msfs/one', { id: 'one' });
  withDefinitions({ 'one.yaml': profile }, directory => {
    assert.throws(() => listBundledProfileSources(directory), /Invalid aircraft definition file/);
  });
  withDefinitions({ 'integrations/one.yaml': profile }, directory => {
    assert.throws(() => listBundledProfileSources(directory), /standalone profiles/);
  });
  withDefinitions({ 'profiles/one.yaml': { ...profile, integration: { id: 'one' } } }, directory => {
    assert.throws(() => listBundledProfileSources(directory), /integration documents/);
  });
});

test('discovery ignores unrelated files and rejects empty, invalid or non-file YAML entries', () => {
  withDefinitions({ 'profiles/notes.txt': 'not YAML' }, directory => {
    assert.throws(() => listBundledProfileSources(directory), /No aircraft definitions/);
    const invalid = path.join(directory, 'profiles/invalid name.yaml');
    fs.writeFileSync(invalid, '{}');
    assert.throws(() => listBundledProfileSources(directory), /Invalid aircraft definition file.*invalid name\.yaml/);
    fs.unlinkSync(invalid);
    fs.mkdirSync(path.join(directory, 'profiles/nested.yaml'));
    assert.throws(() => listBundledProfileSources(directory), /Invalid aircraft definition file.*nested\.yaml/);
  });
});

test('discovery picks up new profile files on refresh without recursing into subdirectories', () => {
  withDefinitions({ 'profiles/one.yaml': documentFor('bundled/msfs/one', { id: 'one' }), 'notes.txt': 'not YAML' }, directory => {
    fs.mkdirSync(path.join(directory, 'drafts'));
    fs.writeFileSync(path.join(directory, 'drafts', 'invalid.yaml'), '{broken');
    assert.deepEqual(listBundledProfileSources(directory).map(source => source.id), ['one']);
    fs.writeFileSync(path.join(directory, 'profiles/two.yaml'), JSON.stringify(documentFor('bundled/msfs/two', { id: 'two' })));
    clearBundledProfileSourceCache();
    assert.deepEqual(listBundledProfileSources(directory).map(source => source.id), ['one', 'two']);
  });
});

for (const failure of ['malformed', 'missing'] as const) {
  test(`a later ${failure} profile source cannot publish a partial cache and recovers after repair`, t => {
    withDefinitions({
      'profiles/first.yaml': documentFor('bundled/msfs/first', { id: 'first', name: 'Before failed load' }),
      'profiles/second.yaml': documentFor('bundled/msfs/second', { id: 'second', name: 'Second' }),
    }, directory => {
      const firstPath = path.join(directory, 'profiles/first.yaml');
      const secondPath = path.join(directory, 'profiles/second.yaml');
      if (failure === 'malformed') fs.writeFileSync(secondPath, '{broken');
      else {
        // The directory scan succeeded, but a file vanished before it could be read.
        const rootEntries = fs.readdirSync(directory, { withFileTypes: true });
        const entries = fs.readdirSync(path.dirname(secondPath), { withFileTypes: true });
        fs.unlinkSync(secondPath);
        t.mock.method(fs, 'readdirSync', (folder: fs.PathLike) => folder === directory ? rootEntries : entries, { times: 2 });
      }
      assert.throws(() => listBundledProfileSources(directory), /Invalid aircraft definition.*second\.yaml/);

      // Updating the earlier valid entry proves a retry does not retain data
      // parsed before the later failure. Repair needs no explicit cache clear.
      fs.writeFileSync(firstPath, JSON.stringify(documentFor('bundled/msfs/first', { id: 'first', name: 'After repair' })));
      fs.writeFileSync(secondPath, JSON.stringify(documentFor('bundled/msfs/second', { id: 'second', name: 'Repaired' })));
      const scans = t.mock.method(fs, 'readdirSync');
      const opens = t.mock.method(fs, 'openSync');
      assert.deepEqual(listBundledProfileSources(directory).map(source => [source.id, source.rawProfile.name]), [
        ['first', 'After repair'], ['second', 'Repaired'],
      ]);
      assert.equal(scans.mock.callCount(), 2);
      assert.equal(opens.mock.callCount(), 2, 'each definition is read once to rebuild the complete index');

      listBundledProfileSources(directory);
      assert.equal(getBundledProfileSource('bundled/msfs/first', directory)!.rawProfile.name, 'After repair');
      assert.equal(readBundledProfile('bundled/msfs/second', directory)!.name, 'Repaired');
      assert.equal(scans.mock.callCount(), 2, 'successful source snapshots avoid repeated directory scans');
      assert.equal(opens.mock.callCount(), 2, 'successful source snapshots avoid repeated file reads');
    });
  });
}

test('oversized definition sets are rejected before opening YAML files', t => {
  withDefinitions(Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`profiles/file-${i}.yaml`, '{}'])), directory => {
    const open = t.mock.method(fs, 'openSync');
    assert.throws(() => listBundledProfileSources(directory), /More than 256 aircraft definitions/);
    assert.equal(open.mock.callCount(), 0);
  });
});

test('bundled YAML profile reads reject non-finite authoring values instead of silently copying them as null', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'backend/aircraft/aircraft-definitions/profiles/msfs-ga-base.yaml'), 'utf8');
  const threshold = 'hardMinFpm: -500';
  assert.ok(source.includes(threshold), 'the real GA profile supplies the finite threshold used by this regression');

  withDefinitions({ 'profiles/ga.yaml': source }, directory => {
    const raw = getBundledProfileSource('bundled/msfs/ga-base', directory)!.rawProfile;
    const copied = readBundledProfile('bundled/msfs/ga-base', directory)!;
    assert.equal(copied.aircraft.landing.grades.hardMinFpm, -500);
    assert.deepEqual(copied, raw, 'finite profile data survives the JSON-copy boundary unchanged');
  });

  // Deliberately malformed authoring fixtures, not actual aircraft telemetry or
  // shipped thresholds. All parse as non-finite JavaScript numbers, which JSON
  // copying would replace with null.
  for (const scalar of ['.inf', '-.inf', '.nan', '1e309']) {
    withDefinitions({ 'profiles/ga.yaml': source.replace(threshold, `hardMinFpm: ${scalar}`) }, directory => {
      assert.throws(() => readBundledProfile('bundled/msfs/ga-base', directory), /numeric values must be finite/);
    });
  }
});

test('bundled YAML source cache refreshes only when explicitly cleared', () => {
  withDefinitions({ 'profiles/example.yaml': documentFor('bundled/msfs/example', { id: 'example', name: 'Original' }) }, directory => {
    assert.equal(readBundledProfile('bundled/msfs/example', directory)!.name, 'Original');
    fs.writeFileSync(path.join(directory, 'profiles/example.yaml'), JSON.stringify(documentFor('bundled/msfs/example', { id: 'example', name: 'Updated' })));
    assert.equal(readBundledProfile('bundled/msfs/example', directory)!.name, 'Original');
    clearBundledProfileSourceCache();
    assert.equal(readBundledProfile('bundled/msfs/example', directory)!.name, 'Updated');
  });
});
