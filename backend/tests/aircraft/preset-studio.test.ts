import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, test } from 'node:test';

// The profile loader can initialize settings at import time. Keep its
// process-local settings and every simulated user folder inside this fixture.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-preset-studio-'));
const previous = { ...process.env };
Object.assign(process.env, { APPDATA: sandbox, HOME: sandbox, USERPROFILE: sandbox, XDG_CONFIG_HOME: sandbox,
  FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS: '1' });
after(() => {
  process.env = previous;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const { readPresetStudio: read, savePresetStudio: save, PresetStudioError } =
  require('../../aircraft/control/preset-studio') as typeof import('../../aircraft/control/preset-studio');
const { userAircraft } = require('../../aircraft/control/user-aircraft') as typeof import('../../aircraft/control/user-aircraft');
const { loadUserAircraft } = require('../../aircraft/control/aircraft-command-catalogue');
const loader = require('../../aircraft/profiles/aircraft-profile-loader');
const { readUserYaml } = require('../../aircraft/integration-engine/yaml-reader');
const key = 'bundled/msfs/pmdg-737';
const preset = { id: 'user.preset.ramp', label: 'Ramp lights',
  steps: [{ command: 'lights.wing.set', value: true }, { command: 'lights.taxi.set', value: false }],
  phrases: ['Ramp lights', 'on the ramp'] };
const create = { type: 'create', preset };

function fixture() {
  const root = fs.mkdtempSync(path.join(sandbox, 'aircraft-'));
  const folder = path.join(root, 'Custom', 'Aircraft');
  const file = path.join(folder, 'my-airplane.YAML');
  fs.mkdirSync(folder, { recursive: true });
  return { root, folder, file };
}

test('create, edit and remove a preset without changing active profiles or global voice commands', () => {
  const root = fs.mkdtempSync(path.join(sandbox, 'fresh-'));
  const folder = path.join(root, 'Custom', 'Aircraft');
  const file = path.join(folder, 'pmdg-737.yaml');
  const initial = read(root, key);
  assert.deepEqual(initial.presets, []);
  assert.equal(fs.existsSync(folder), false);
  const added = save(root, key, initial.revision, create);
  assert.deepEqual(added.presets, [preset]);
  assert.deepEqual(read(root, key).presets, [preset]);
  assert.equal(read(root, key).revision, added.revision);
  assert.throws(() => save(root, key, initial.revision, create), /changed/);
  assert.throws(() => save(root, key, added.revision, create), /already in use/);
  assert.equal(readUserYaml(file).override, key);
  const voice = path.join(root, 'Custom', 'voice.yaml');
  assert.equal(fs.existsSync(voice), false);
  const global = 'schemaVersion: 1\naliases:\n  my taxi light: { command: lights.taxi.set, value: true }\n';
  fs.writeFileSync(voice, global);
  try {
    loadUserAircraft(root, loader.loadUserAircraftBase);
    assert.deepEqual(userAircraft.issues, []);
    const live = userAircraft.studio(key);
    const edit = { ...preset, label: 'Parked', steps: [preset.steps[1]], phrases: ['now parked'] };
    const saved = save(root, key, added.revision, { type: 'update', preset: edit });
    assert.deepEqual(saved.presets, [edit]);
    assert.deepEqual(readUserYaml(file).aliases, { 'now parked': { command: preset.id } });
    assert.notEqual(saved.profile, live);
    assert.equal(userAircraft.studio(key), live);
    assert.deepEqual(userAircraft.get(live).configuration.presets.get(preset.id), preset.steps);
    assert.equal(userAircraft.get(live).aliases['ramp lights'].command, preset.id);
    const removed = save(root, key, saved.revision, { type: 'delete', id: preset.id });
    assert.deepEqual(removed.presets, []);
    assert.deepEqual(readUserYaml(file), { schemaVersion: 1, override: key, presets: {} });
    loadUserAircraft(root, loader.loadUserAircraftBase);
    assert.deepEqual(userAircraft.issues, []);
    assert.equal(userAircraft.get(userAircraft.studio(key)).configuration.presets, undefined);
    assert.equal(fs.readFileSync(voice, 'utf8'), global);
  } finally {
    loadUserAircraft(path.join(sandbox, 'empty'), loader.loadUserAircraftBase);
  }
});

test('Studio previews the same targets as its shipped presets and saves only independent copies', () => {
  const { root, folder } = fixture();
  const { buildPresetDesignCatalogue } = require('../../aircraft/control/aircraft-control-service');
  const { resolveAircraftCommandRequest } = require('../../aircraft/control/aircraft-command-catalogue');
  for (const profileKey of ['bundled/msfs/fbw-a32nx', key, 'bundled/xplane/laminar-737-800']) {
    const { profile } = read(root, profileKey);
    const { defaults } = buildPresetDesignCatalogue(profile);
    const night = defaults.find(item => item.id === 'configuration.cockpit.night');
    if (profileKey.includes('xplane')) assert.equal(night, undefined, 'no brightness scene without matching bindings');
    else assert.deepEqual(night.steps.map(step => step.value), profileKey === key ? [25, 45] : [25, 5, 45]);
    assert.deepEqual(defaults.find(item => item.id === 'configuration.lights.takeoff').steps,
      [{ command: 'configuration.lights.takeoff' }], 'keep the reviewed procedure intact');
    for (const { id, steps } of defaults) {
      const source = resolveAircraftCommandRequest({ commandId: id }, profile);
      assert.ok(source.ok, id);
      const expanded = steps.flatMap(({ command, value }) => resolveAircraftCommandRequest({
        commandId: command, input: value === undefined ? {} : { value },
      }, profile).controlSteps);
      assert.deepEqual(source.controlSteps, expanded, id);
    }
  }
  assert.deepEqual(fs.readdirSync(folder), []);
  const initial = read(root, key);
  const original = buildPresetDesignCatalogue(initial.profile).defaults;
  const steps = original.find(item => item.id === 'configuration.cockpit.day').steps;
  const custom = { ...preset, steps: [{ ...steps[0], value: 20 }, steps[1]], phrases: [] };
  const saved = save(root, key, initial.revision, { type: 'create', preset: custom });
  assert.deepEqual(saved.presets, [custom]);
  assert.deepEqual(buildPresetDesignCatalogue(saved.profile).defaults, original);
});

test('direct light defaults use only the original reviewed percentage controls and retire on replacement', async () => {
  const { root, file } = fixture();
  const { buildPresetDesignCatalogue, buildPanelDesignCatalogue, executeAircraftCommand,
    buildAircraftControlCapabilities } = require('../../aircraft/control/aircraft-control-service');
  const { resolveAircraftCommandRequest } = require('../../aircraft/control/aircraft-command-catalogue');
  const commandId = 'configuration.cockpit.night';
  const capabilities = { simulator: 'msfs', actionTypes: ['input-event'] };
  for (const id of ['asobo-787', 'workingtitle-747-8', 'inibuilds-a330']) {
    const override = 'bundled/msfs/' + id;
    const { profile } = read(root, override);
    const { defaults } = buildPresetDesignCatalogue(profile);
    const steps = defaults.find(item => item.id === commandId).steps;
    assert.deepEqual(steps.map(step => step.value), id === 'inibuilds-a330'
      ? [25, 25, 5, 5, 45, 45, 45, 45] : [25, 25, 25, 25, 25]);
    const direct = resolveAircraftCommandRequest({ commandId }, profile);
    assert.deepEqual(direct.controlSteps, steps.flatMap(({ command, value }) =>
      resolveAircraftCommandRequest({ commandId: command, input: { value } }, profile).controlSteps));
    const panels = buildPanelDesignCatalogue(profile);
    assert(panels.commands.some(item => item.id === commandId));
    assert(!JSON.stringify(panels).includes('presetTargets'));
    const unavailable = buildAircraftControlCapabilities(profile, { capabilities: { actionTypes: ['key-event'] } });
    assert(!unavailable.aircraftCommands.commands.some(item => item.id === commandId));
    const sent: number[] = [];
    const provider = { aircraftControlCapabilities: capabilities, async executeAircraftControlAction(action) {
      assert.equal(action.type, 'input-event');
      sent.push(action.value);
      return { ok: true, code: 'sent_unconfirmed', transportAcknowledged: true };
    } };
    const result = await executeAircraftCommand(provider, { commandId }, { profile, capabilities, presetsOnly: true });
    assert.deepEqual(sent, steps.map(step => step.value));
    assert.equal(result.code, 'sent_unconfirmed');
    assert.equal(result.confirmed, null);
    assert(!JSON.stringify(result).includes('input-event'));
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, override,
      replace: { [steps[0].command]: { label: 'My light', input: 'number', min: 0, max: 100, inputEvent: 'TEST_ONLY' } } }));
    const edited = read(root, override).profile;
    assert.equal(resolveAircraftCommandRequest({ commandId }, edited).ok, false);
    assert(!buildPresetDesignCatalogue(edited).defaults.some(item => item.id === commandId));
    assert.equal((await executeAircraftCommand(provider, { commandId }, { profile: edited, capabilities, presetsOnly: true })).ok, false);
    assert.equal(sent.length, steps.length, 'the toolbar cannot acquire a local override');
  }
});

test('Studio retains the original bundled and global voice commands after a preset overrides them', () => {
  const { root } = fixture();
  const { buildPresetDesignCatalogue, buildPanelDesignCatalogue } = require('../../aircraft/control/aircraft-control-service');
  const { buildAircraftCommandCatalogue } = require('../../aircraft/control/aircraft-command-catalogue');
  const key = 'bundled/msfs/asobo-787';
  const voice = path.join(root, 'Custom', 'voice.yaml');
  fs.writeFileSync(voice, 'schemaVersion: 1\naliases:\n  ramp lights: { command: lights.taxi.set, value: true }\n');
  const lights = { ...preset, phrases: ['Red beacon on', 'ramp lights', 'my arrival lights'],
    steps: [{ command: 'lights.nav.set', value: true }] };
  try {
    loadUserAircraft(root, loader.loadUserAircraftBase);
    const saved = save(root, key, read(root, key).revision, { type: 'create', preset: lights });
    loadUserAircraft(root, loader.loadUserAircraftBase);
    assert.deepEqual(userAircraft.issues, []);
    const reopened = read(root, key);
    for (const { profile } of [saved, reopened]) {
      const { personalAliases } = buildPresetDesignCatalogue(profile);
      assert.equal(personalAliases['red beacon on'].command, 'lights.beacon.set');
      assert.equal(personalAliases['ramp lights'].command, 'lights.taxi.set');
      assert.equal(personalAliases['my arrival lights'], undefined);
      assert.equal(buildPanelDesignCatalogue(profile).personalAliases, undefined);
    }
    const active = buildAircraftCommandCatalogue(userAircraft.studio(key), { resolveControl: () => ({ ok: true }) });
    for (const phrase of lights.phrases) assert.equal(active.personalAliases[phrase.toLowerCase()].command, lights.id);
  } finally {
    loadUserAircraft(path.join(sandbox, 'empty'), loader.loadUserAircraftBase);
  }
});

test('X-Plane presets use only bundled commands, distinct files and exact aircraft identities', () => {
  const { root, folder } = fixture();
  const ids = ['laminar-737-800', 'laminar-a330-300', 'toliss-a320-family', 'zibo-737-800'];
  const lights = { ...preset, steps: [
    { command: 'lights.beacon.set', value: true }, { command: 'lights.nav.set', value: true },
  ] };
  save(root, key, read(root, key).revision, create);
  for (const id of ids) {
    const xp = 'bundled/xplane/' + id;
    const original = read(root, xp);
    assert.throws(() => save(root, xp, original.revision, { type: 'create',
      preset: { ...lights, steps: [{ command: 'user.flood.set', value: 50 }] } }), /unavailable/);
    const added = save(root, xp, original.revision, { type: 'create', preset: lights });
    assert.deepEqual(read(root, xp).presets, [lights]);
    assert.equal(readUserYaml(path.join(folder, 'xplane-' + id + '.yaml')).override, xp);
    assert.throws(() => save(root, key, added.revision, { type: 'delete', id: preset.id }), /changed/);
  }
  assert.deepEqual(read(root, key).presets, [preset]);
  assert.equal(fs.existsSync(path.join(root, 'Custom', 'voice.yaml')), false);
  try {
    loadUserAircraft(root, loader.loadUserAircraftBase);
    assert.deepEqual(userAircraft.issues, []);
    for (const id of ids) {
      const xp = 'bundled/xplane/' + id;
      const plane = userAircraft.get(userAircraft.studio(xp));
      assert.equal(plane?.key, xp);
      assert.deepEqual(plane?.configuration.presets?.get(lights.id), lights.steps);
      assert.equal(plane?.aliases['ramp lights'].command, lights.id);
      assert.equal(plane?.controls.size, 0);
    }
  } finally {
    loadUserAircraft(path.join(sandbox, 'empty'), loader.loadUserAircraftBase);
  }
});

test('X-Plane files reject personal aircraft mappings and raw simulator targets', () => {
  const { root, file } = fixture();
  const override = 'bundled/xplane/zibo-737-800';
  const base = { schemaVersion: 1, override, presets: {} };
  for (const input of [{ ...base, add: { 'user.lamp.set': { input: 'boolean', label: 'Lamp', lvar: 'L:LIGHT' } } },
    { ...base, replace: { 'lights.nav.set': { standard: true } } }, { ...base, match: { msfsTitles: ['Test'] } },
    { ...base, dataref: 'sim/test' }, { integration: { controlDefaults: base } }]) {
    const source = JSON.stringify(input);
    fs.writeFileSync(file, source);
    assert.throws(() => read(root, override), PresetStudioError);
    assert.equal(fs.readFileSync(file, 'utf8'), source);
  }
});

test('family presets recompile against the sibling and never copy custom writes or override a variant file', () => {
  const { root, folder, file } = fixture();
  const { label, steps, id } = preset;
  fs.writeFileSync(file, JSON.stringify({
    schemaVersion: 1, override: key,
    add: { 'user.lamp.set': { label: 'Lamp', input: 'boolean', lvar: 'L:TEST' } },
    presets: {
      [id]: { label, steps },
      'user.preset.radio': { label: 'Swap', steps: [{ command: 'radios.com1.swap' }] },
      'user.preset.lamp': { label: 'Lamp', steps: [{ command: 'user.lamp.set', value: true }] },
    },
    aliases: { 'ramp lights': { command: id }, 'our lamp': { command: 'user.preset.lamp' },
      'our wing lights': { command: 'lights.wing.set', value: true } },
  }));
  const own = key + '-900';
  fs.writeFileSync(path.join(folder, 'variant.yaml'), JSON.stringify({ schemaVersion: 1, override: own, presets: {} }));
  try {
    loadUserAircraft(root, loader.loadUserAircraftBase);
    assert.deepEqual(userAircraft.issues, []);
    assert.equal(userAircraft.get(userAircraft.studio(key))?.configuration.presets?.size, 3);
    for (const variant of [key + '-600', key + '-700']) {
      const sibling = userAircraft.get(userAircraft.studio(variant));
      assert.equal(sibling?.profile, loader.loadProfile(variant));
      assert.equal(sibling?.key, variant);
      assert.deepEqual([...(sibling?.configuration.presets ?? [])], [[id, steps]]);
      assert.deepEqual({ ...sibling?.aliases }, { 'ramp lights': { command: id } });
      assert.equal(sibling?.controls.size, 0);
    }
    assert.equal(userAircraft.get(userAircraft.studio(own))?.configuration.presets, undefined);
    assert.equal(userAircraft.studio('bundled/msfs/pmdg-777'), undefined);
    assert.equal(userAircraft.profiles.length, 2);
    assert.equal(fs.readdirSync(folder).length, 2);
    // A malformed model-specific mapping must not enable the family's voice command.
    for (const invalid of [{ schemaVersion: 1, override: own, replace: { 'user.missing': { standard: true } } },
      { schemaVersion: 1, integration: { controlDefaults: { override: own, schemaVersion: 1, presets: [] } } }]) {
      fs.writeFileSync(path.join(folder, 'variant.yaml'), JSON.stringify(invalid));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.equal(userAircraft.issues.length, 1);
      assert.equal(userAircraft.studio(own), undefined);
      assert.equal(userAircraft.get(userAircraft.studio(key + '-700'))?.aliases['ramp lights'].command, id);
    }
  } finally {
    loadUserAircraft(path.join(sandbox, 'empty'), loader.loadUserAircraftBase);
  }
});

test('preserve unrelated aliases, controls, preset comments and UTF-8 while rejecting conflicting edits', () => {
  const { root, folder, file } = fixture();
  const source = `\uFEFF# My 737
schemaVersion: 1
override: ${key}
add:
  user.lamp.set: { input: number, label: Éclairage, min: 0, max: 9, inputEvent: TEST_LAMP } # stay
presets:
  user.preset.cabin:
    label: Cabin # keep label
    steps:
      - { command: user.lamp.set, value: 3 } # keep step
aliases:
  Cabin low: { command: user.preset.cabin }
  other lamp: { command: user.lamp.set, value: 7 } # unrelated
`.replace(/\n/g, '\r\n');
  fs.writeFileSync(file, source);
  const { revision, presets } = read(root, key);
  const cabin = presets[0];
  assert.deepEqual(cabin.phrases, ['Cabin low']);
  for (const invalid of [
    { ...create, targetPath: 'untrusted' },
    { type: 'update', preset: { ...cabin, steps: [{ command: 'user.lamp.set', value: 10 }] } },
    ...[
      { phrases: ['OTHER LAMP'] }, { phrases: ['cabin low'] }, { phrases: ['One two', 'one TWO'] },
      { phrases: ['open my panel'] }, { phrases: ['invalid'] }, { id: 'lights.wing.set' },
      { steps: [{ command: cabin.id }] }, { steps: [{ command: 'lights.taxi.set', value: 0 }] },
      { steps: [{ command: 'lights.taxi.set', value: true, actionId: 'hidden' }] },
      { steps: [] }, { steps: Array(13).fill(preset.steps[0]) },
    ].map(change => ({ type: 'create', preset: { ...preset, ...change } })),
  ]) assert.throws(() => save(root, key, revision, invalid), PresetStudioError);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
  const updated = save(root, key, revision, { type: 'update', preset: {
    ...cabin, label: 'Cabin dim', steps: [{ command: 'user.lamp.set', value: 1 }, preset.steps[0]],
  } });
  const added = save(root, key, updated.revision, create);
  const result = save(root, key, added.revision, { type: 'delete', id: preset.id });
  assert.deepEqual(result.presets, updated.presets);
  assert.deepEqual(fs.readdirSync(folder), ['my-airplane.YAML']);
  const text = fs.readFileSync(file, 'utf8');
  assert(text.startsWith('\uFEFF# My 737\r\n'));
  assert(!/(?<!\r)\n/.test(text));
  for (const part of ['Éclairage', '# stay', '# keep label', '# keep step', '# unrelated']) assert(text.includes(part), part);
  const data = readUserYaml(file);
  assert.equal(data.add['user.lamp.set'].inputEvent, 'TEST_LAMP');
  assert.deepEqual(data.aliases['other lamp'], { command: 'user.lamp.set', value: 7 });
  fs.appendFileSync(file, '# external edit\r\n');
  assert.throws(() => save(root, key, result.revision, create), /changed/);
  assert(fs.readFileSync(file, 'utf8').endsWith('# external edit\r\n'));
});

test('move YAML step comments with identical commands, preserve value notes and drop only removed steps', () => {
  const { root, file } = fixture();
  fs.writeFileSync(file, `schemaVersion: 1
override: ${key}
presets:
  user.preset.ramp:
    label: Ramp
    steps: # sequence heading
      # first wing
      - command: lights.wing.set # wing switch
        value: true # wing target
      # remove taxi
      - { command: lights.taxi.set, value: false } # remove taxi target
      # second wing
      - { command: lights.wing.set, value: true } # second target
      # sequence tail
`);
  const { revision, presets: [current] } = read(root, key);
  const [wing, taxi, duplicate] = current.steps;
  const steps = [duplicate, taxi, { ...wing, value: false }, wing];
  const updated = save(root, key, revision, {
    type: 'update', preset: { ...current, steps }, stepOrigins: [2, null, 0, null],
  });
  assert.deepEqual(readUserYaml(file).presets[current.id], { label: current.label, steps });
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /stepOrigins|remove taxi/);
  assert.match(text, /# second wing\s+- \{ command: lights\.wing\.set, value: true \} # second target/);
  assert.match(text, /# first wing\s+- command: lights\.wing\.set # wing switch\s+value: false # wing target/);
  assert(text.indexOf('# second wing') < text.indexOf('lights.taxi.set'));
  assert(text.indexOf('lights.taxi.set') < text.indexOf('# first wing'));
  save(root, key, updated.revision, {
    type: 'update', preset: { ...current, steps: [steps[2]] }, stepOrigins: [2],
  });
  const single = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(single, /second wing|second target/);
  assert.match(single, /# sequence heading\s+# first wing\s+- command: lights\.wing\.set # wing switch\s+value: false # wing target\s+# sequence tail/);
});

test('repeated saves and reorders keep a steps heading separate without accumulating blank lines', () => {
  const { root, file } = fixture();
  fs.writeFileSync(file, `schemaVersion: 1
override: ${key}
presets:
  user.preset.ramp:
    label: Ramp
    steps: # ramp lights
      - { command: lights.wing.set, value: true } # wing switch
      - { command: lights.taxi.set, value: false } # taxi switch
`);
  let state = read(root, key);
  function update(stepOrigins: number[]) {
    const current = state.presets[0];
    const steps = stepOrigins.map(i => current.steps[i]);
    state = save(root, key, state.revision, { type: 'update', preset: { ...current, steps }, stepOrigins });
    return fs.readFileSync(file, 'utf8');
  }
  const original = update([0, 1]);
  assert.equal(update([0, 1]), original);
  const reversed = update([1, 0]);
  assert.match(reversed, /# ramp lights\s+- \{ command: lights\.taxi\.set, value: false \} # taxi switch\s+- \{ command: lights\.wing\.set, value: true \} # wing switch/);
  assert.equal(update([0, 1]), reversed);
  assert.equal(update([1, 0]), original);
  assert.equal(update([1, 0]), reversed);
});

test('Windows line endings stay stable between a steps heading and the first annotated step', () => {
  const { root, file } = fixture();
  fs.writeFileSync(file, `\uFEFFschemaVersion: 1
override: ${key}
presets:
  user.preset.ramp:
    label: Ramp
    steps: # lighting
      # wing
      - { command: lights.wing.set, value: true }
      # taxi
      - { command: lights.taxi.set, value: false }
`.replace(/\n/g, '\r\n'));
  let state = read(root, key);
  const versions = new Map<number, string>();
  for (let pass = 0; pass < 6; pass++) {
    const current = state.presets[0];
    state = save(root, key, state.revision, { type: 'update',
      preset: { ...current, steps: [...current.steps].reverse() }, stepOrigins: [1, 0] });
    const text = fs.readFileSync(file, 'utf8');
    assert(text.startsWith('\uFEFF'));
    assert.doesNotMatch(text, /\r(?!\n)|(?<!\r)\n/);
    assert.match(text, /# wing\s+- \{ command: lights\.wing\.set/);
    assert.match(text, /# taxi\s+- \{ command: lights\.taxi\.set/);
    if (pass >= 2) assert.equal(text, versions.get(pass % 2));
    versions.set(pass % 2, text);
  }
});

test('older updates match unchanged targets before reusing comments for changed values of the same command', () => {
  const { root, file } = fixture();
  fs.writeFileSync(file, `schemaVersion: 1
override: ${key}
add:
  user.lamp.set: { input: number, label: Lamp, min: 0, max: 9, inputEvent: TEST_LAMP }
presets:
  user.preset.ramp:
    label: Ramp
    steps:
      # low setting
      - { command: user.lamp.set, value: 3 } # low
      # medium setting
      - { command: user.lamp.set, value: 6 } # medium
      - { command: lights.taxi.set, value: true } # taxi
`);
  const { revision, presets: [current] } = read(root, key);
  const steps = [{ ...current.steps[1], value: 5 }, current.steps[0], preset.steps[0]];
  save(root, key, revision, { type: 'update', preset: { ...current, steps } });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /# medium setting\s+- \{ command: user\.lamp\.set, value: 5 \} # medium/);
  assert.match(text, /# low setting\s+- \{ command: user\.lamp\.set, value: 3 \} # low/);
  assert.doesNotMatch(text, /# taxi/);
});

test('reject invalid step origins and metadata on create or delete without rewriting YAML', () => {
  const { root, file } = fixture();
  const steps = [...preset.steps, preset.steps[0]];
  const source = JSON.stringify({ schemaVersion: 1, override: key, presets: { [preset.id]: { label: preset.label, steps } } });
  fs.writeFileSync(file, source);
  const { revision, presets: [current] } = read(root, key);
  for (const edit of [
    { ...create, preset: { ...preset, id: 'user.preset.another' }, stepOrigins: [null, null] },
    { type: 'delete', id: current.id, stepOrigins: [] },
    ...[null, '0', [], [0, 1], [0, 1, 2, null], [0, 1, 0], [1, 0, 2], [0, 1, 3],
      [0, 1, -1], [0, 1, 0.5], [0, 1, '2']].map(stepOrigins => ({ type: 'update', preset: current, stepOrigins })),
  ]) {
    assert.throws(() => save(root, key, revision, edit), PresetStudioError);
    assert.equal(fs.readFileSync(file, 'utf8'), source);
  }
});

test('edit full local aircraft in controlDefaults and compile against effective controls freshly on disk', () => {
  const { root, folder, file } = fixture();
  const local = 'local/msfs/twin';
  const profile = { version: 2, namespace: 'local', simulator: 'msfs', id: 'twin', name: 'My Twin',
    aircraft: { category: 'B' }, integration: { matching: { titleEquals: ['Example Twin Classic'] } } };
  const base = { schemaVersion: 1, profiles: { [local]: profile } };
  fs.writeFileSync(file, JSON.stringify(base));
  const heading = { ...preset, steps: [{ command: 'flightGuidance.heading.set', value: 120 }], phrases: [] };
  const result = save(root, local, read(root, local).revision, { type: 'create', preset: heading });
  const data = readUserYaml(file);
  assert.deepEqual(data.profiles, base.profiles);
  assert.equal(data.integration.controlDefaults.override, local);
  assert.deepEqual(result.presets, [heading]);
  data.integration.controlDefaults.add = { 'user.cabinFan.set': { label: 'Cabin fan', input: 'boolean', inputEvent: 'TEST_FAN' } };
  fs.writeFileSync(file, JSON.stringify(data));
  const changed = { ...preset, steps: [{ command: 'user.cabinFan.set', value: true }], phrases: ['twin fan on'] };
  const fresh = read(root, local);
  assert.notEqual(result.revision, fresh.revision);
  assert.deepEqual(save(root, local, fresh.revision, { type: 'update', preset: changed }).presets, [changed]);
  const other = path.join(folder, 'different.yaml');
  fs.writeFileSync(other, JSON.stringify({ schemaVersion: 1, id: 'another', name: 'Other',
    match: { msfsTitles: ['example twin classic'] }, presets: {} }));
  assert.throws(() => read(root, local), /same MSFS title/);
});

test('refuse ambiguous, invalid, oversized and linked aircraft files without disclosing paths', () => {
  const { root, folder, file } = fixture();
  for (const invalid of ['local/msfs/missing', 'bundled/xplane/b738', 'bundled/msfs/generic',
    'bundled/xplane/generic', 'local/xplane/zibo-737-800', 'bundled/xplane/../pmdg-737',
    'bundled/msfs/unknown', 'bundled/msfs/../pmdg-737', 'bundled/msfs/pmdg-737.yaml']) {
    assert.throws(() => read(root, invalid), PresetStudioError);
  }
  const revision = read(root, key).revision;
  const valid = `schemaVersion: 1\noverride: ${key}\npresets: {}\n`;
  for (const source of ['schemaVersion: 1\noverride: ' + key, valid + 'presets: {}', valid + '---\n' + valid,
    valid + 'aliases: { example light: { command: user.missing } }', Buffer.from([0xff, 0xff]), '#'.repeat(65537)]) {
    fs.writeFileSync(file, source);
    assert.throws(() => read(root, key), error => error instanceof PresetStudioError && !error.message.includes(root));
    assert.throws(() => save(root, key, revision, create), PresetStudioError);
    assert.deepEqual(fs.readFileSync(file), Buffer.from(source));
  }
  const duplicate = path.join(folder, 'collision.yaml');
  fs.writeFileSync(file, valid);
  fs.writeFileSync(duplicate, valid);
  assert.throws(() => read(root, key), /More than one/);
  fs.unlinkSync(duplicate);
  const outside = path.join(root, 'outside.yaml');
  fs.linkSync(file, outside);
  assert.throws(() => read(root, key), /regular file/);
  const linked = fs.mkdtempSync(path.join(sandbox, 'linked-'));
  fs.symlinkSync(path.join(root, 'Custom'), path.join(linked, 'Custom'), 'junction');
  assert.throws(() => save(linked, key, revision, create), /without links/);
  assert.equal(fs.readFileSync(outside, 'utf8'), valid);
});

test('honor the preset limit, filename ownership and bundled controls without a running aircraft', () => {
  const { root, folder } = fixture();
  const file = path.join(folder, 'pmdg-737.yaml');
  const other = 'bundled/msfs/asobo-787';
  const panel = { command: 'user.panel1.set', value: 42 };
  const entries = Object.fromEntries(Array.from({ length: 16 }, (_, i) =>
    ['user.preset.lights' + i, { label: 'Panel ' + i, steps: [panel] }]));
  const source = JSON.stringify({ schemaVersion: 1, override: other, presets: entries });
  fs.writeFileSync(file, source);
  assert.throws(() => read(root, key), /filename/);
  const full = read(root, other);
  assert.equal(full.presets.length, 16);
  assert.throws(() => save(root, other, full.revision, create), /16 personal presets/);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
  const edit = { ...full.presets[0], steps: [{ ...panel, value: 25 }] };
  const updated = save(root, other, full.revision, { type: 'update', preset: edit });
  assert.deepEqual(updated.presets[0], edit);
  assert.deepEqual(updated.presets.slice(1), full.presets.slice(1));
});
