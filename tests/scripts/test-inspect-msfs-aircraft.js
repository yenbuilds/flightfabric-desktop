'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ROOT, getRepoScratchPath } = require('../../scripts/repo-scratch');

const cli = path.join(ROOT, 'scripts/dev/inspect-msfs-aircraft.js');
const title = 'Example Twin Passenger';
const cfg = 'SimObjects/Airplanes/ExampleTwin/Passenger/config/aircraft.CFG';
const profile = `schemaVersion: 1
id: example-twin
name: Example Twin
match: { msfsTitles: ["${title}"] }
replace:
  lights.beacon.set: { standard: true }
add:
  user.display.set: { label: Display, input: number, inputEvent: DISPLAY_BRT, min: 0, max: 1, step: 0.01 }
  user.flood.set: { label: Flood, input: boolean, inputEvent: PANEL_FLOOD }
  user.range.turn:
    label: Range
    input: rotary
    increase: { inputEvent: RANGE_UP, value: 1, release: 0 }
    decrease: { inputEvent: RANGE_DOWN, value: 1, release: 0 }
`;

function fixture(t) {
  const scratch = getRepoScratchPath();
  fs.mkdirSync(scratch, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(scratch, 'inspect-aircraft-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  function run(...args) {
    const child = spawnSync(process.execPath, [cli, '--json', ...args], { cwd, encoding: 'utf8', windowsHide: true });
    assert.ifError(child.error);
    return child;
  }
  return {
    cwd,
    write: (name, data) => fs.writeFileSync(path.join(cwd, name), data),
    inspect(...args) {
      const result = run(...args);
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    },
    reject(...args) {
      const result = run(...args);
      assert.ok(result.status > 0, result.stdout);
      assert.ok(result.stderr.trim());
    },
  };
}

test('projected animation tooltip duplicates do not relax XML validation for control definitions', t => {
  const { write, inspect, reject } = fixture(t);
  const xml = `<ModelBehaviors>
    <AnimTooltip Percent="0.25" Percent="Example">Label</AnimTooltip>
    <InputEvent OwnerID="PANEL" ID="DISPLAY_BRT"><Value><Units>percent</Units></Value><Set/></InputEvent>
  </ModelBehaviors>`;
  write('interior.behavior.xml', xml);
  write('loose.xml', xml);
  write('invalid.behavior.xml', xml.replace('ID="DISPLAY_BRT"', 'ID="DISPLAY_BRT" ID="OTHER"'));
  const { source, warnings } = inspect('--source', 'interior.behavior.xml');
  assert.deepEqual(source.presets.map(p => [p.id, p.line, p.units]), [['DISPLAY_BRT', 3, 'percent']]);
  assert.ok(warnings.some(w => w.includes('repeated Percent')));
  reject('--source', 'loose.xml');
  reject('--source', 'invalid.behavior.xml');
});

test('Set parameter types and direct Value code are separate evidence and keep expressions private', t => {
  const { write, inspect } = fixture(t);
  write('controls.behavior.xml', `<ModelBehaviors>
    <InputEvent OwnerID="PANEL" ID="KNOB">
      <Value/><Inc><Parameters><Param Type="Float"/></Parameters></Inc>
      <Set><Code StringID="private_set"/><Parameters><Param Type="Float"/><Param Type="#TYPE#"/></Parameters></Set>
    </InputEvent>
    <InputEvent OwnerID="PANEL" ID="DISPLAY">
      <Value><Code StringID="private_value"/><Units>percent</Units></Value>
      <Set><Parameters><Param Type="String"/></Parameters></Set>
    </InputEvent>
    <InputEvent ID="GROUP"><Presets>
      <Preset ID="DIRECT"><Value><Code><![CDATA[private_expression]]></Code></Value></Preset>
      <Preset ID="EMPTY"><Value><Code> </Code></Value><Tooltip><Value><Code>label</Code></Value></Tooltip></Preset>
    </Presets></InputEvent>
  </ModelBehaviors>`);
  const { source } = inspect('--source', 'controls.behavior.xml');
  assert.deepEqual(source.presets.map(p => [p.id, p.hasValueCode, p.setParameterTypes]), [
    ['KNOB', false, ['Float', null]], ['DISPLAY', true, ['String']], ['DIRECT', true, []], ['EMPTY', false, []],
  ]);
  assert.doesNotMatch(JSON.stringify(source), /private_/);
});

test('a snapshot preserves zero and flags scale discrepancies without treating unsampled directions as absent', t => {
  const { write, inspect } = fixture(t);
  write('profile.yaml', profile);
  write('snapshot.json', Buffer.from('\uFEFF' + JSON.stringify({
    title, cfg, observed: { DISPLAY_BRT: 55, PANEL_FLOOD: 0, RANGE_UP: 0 },
  }), 'utf16le'));
  write('aircraft.cfg', `[FLTSIM.0]\r\ntitle = "${title}"\r\n`);
  write('cockpit.xml', `<ModelBehaviors><InputEvent ID="PANEL"><Presets>
    <Preset ID="DISPLAY_BRT"><Value><Units>percent</Units></Value><Set/><Inc/></Preset>
    <Preset ID="RANGE_DOWN"><Set/></Preset>
    <Preset ID="LIGHT_#INDEX#"><Set/></Preset>
  </Presets></InputEvent></ModelBehaviors>`);
  const { source, capture, comparison } = inspect('--source', '.', '--profile', 'profile.yaml', '--capture', 'snapshot.json');
  assert.equal(capture.kind, 'snapshot');
  assert.deepEqual(source.titles, [title]);
  assert.deepEqual(source.presets.map(p => p.id).sort(), ['DISPLAY_BRT', 'RANGE_DOWN']);
  const preset = source.presets.find(p => p.id === 'DISPLAY_BRT');
  assert.deepEqual(preset.operations.slice().sort(), ['Inc', 'Set']);
  assert.equal(preset.units, 'percent');
  assert.deepEqual(comparison.standard, ['lights.beacon.set']);
  const byEvent = Object.fromEntries(comparison.bindings.map(b => [b.event, b]));
  assert.equal(byEvent.DISPLAY_BRT.command, 'user.display.set');
  assert.equal(byEvent.DISPLAY_BRT.reviewScale, true);
  assert.equal(byEvent.DISPLAY_BRT.observed, 55);
  assert.equal(byEvent.PANEL_FLOOD.status, 'observed');
  assert.equal(byEvent.PANEL_FLOOD.observed, 0);
  assert.equal(byEvent.RANGE_UP.status, 'observed');
  assert.equal(byEvent.RANGE_DOWN.status, 'not-sampled');
  assert.equal(byEvent.RANGE_DOWN.observed, undefined);
  assert.equal(byEvent.RANGE_DOWN.xmlMatches, 1);
});

test('native event inventory distinguishes duplicates, text, numeric and unavailable names', t => {
  const { write, inspect } = fixture(t);
  write('override.yaml', 'schemaVersion: 1\noverride: bundled/msfs/asobo-787\n' + profile.slice(profile.indexOf('replace:')));
  write('inventory.json', JSON.stringify({
    type: 'inputEventInventory', ok: true, complete: true, aircraft: 'b787_10/config/aircraft.CFG',
    events: [['DISPLAY_BRT', '16498173721400254772', 0], ['PANEL_FLOOD', '16498173721400254773', 1],
      ['RANGE_UP', '101', 0], ['RANGE_UP', '102', 0]],
  }));
  const { capture, comparison } = inspect('--profile', 'override.yaml', '--capture', 'inventory.json');
  assert.equal(capture.kind, 'inventory');
  assert.deepEqual(Object.fromEntries(comparison.bindings.map(b => [b.event, b.status])), {
    DISPLAY_BRT: 'listed', PANEL_FLOOD: 'non-numeric', RANGE_UP: 'ambiguous', RANGE_DOWN: 'not-listed',
  });
});

test('visible archive references do not imply readable cockpit definitions or modify the package', t => {
  const { write, inspect, cwd } = fixture(t);
  const archive = Buffer.from('RASA\x02\0\0\0Cockpit.xml\0<Preset ID="NOT_A_BINDING"><Set/></Preset>\0');
  write('minimal.fsarchive', archive);
  const { source } = inspect('--source', 'minimal.fsarchive');
  assert.equal(source.archives[0].header, 'RASA');
  assert.ok(source.archives[0].references.includes('Cockpit.xml'));
  assert.deepEqual(source.presets, []);
  assert.doesNotMatch(JSON.stringify(source), /NOT_A_BINDING/);
  assert.deepEqual(fs.readdirSync(cwd), ['minimal.fsarchive']);
  assert.deepEqual(fs.readFileSync(path.join(cwd, 'minimal.fsarchive')), archive);
});

test('malformed XML and DTDs contribute warnings but no partial presets', t => {
  const { write, inspect } = fixture(t);
  const xml = '<InputEvent ID="TEST"><Presets><Preset ID="DISPLAY_BRT"><Set/></Preset></Presets></InputEvent>';
  write('broken.xml', '<ModelBehaviors>' + xml);
  write('doctype.xml', '<!DOCTYPE InputEvent [<!ENTITY label "test">]>' + xml);
  const { source, warnings } = inspect('--source', '.');
  assert.deepEqual(source.presets, []);
  assert.ok(warnings.some(w => w.includes('broken.xml')));
  assert.ok(warnings.some(w => w.includes('doctype.xml')));
});

test('an incomplete inventory, malformed snapshot or different variant cannot supply comparison evidence', t => {
  const { write, reject, inspect } = fixture(t);
  write('profile.yaml', profile);
  const { comparison } = inspect('--profile', 'profile.yaml');
  assert.equal(comparison.bindings.length, 4);
  assert.ok(comparison.bindings.every(b => b.status === 'no-capture'));
  write('partial.json', JSON.stringify({
    type: 'inputEventInventory', ok: true, complete: false, aircraft: cfg, events: [['PANEL_FLOOD', '101', 0]],
  }));
  write('invalid.json', JSON.stringify({ title, cfg, observed: { PANEL_FLOOD: null } }));
  write('cargo.json', JSON.stringify({ title: 'Example Twin Cargo', cfg, observed: { PANEL_FLOOD: 0 } }));
  reject('--capture', 'partial.json');
  reject('--capture', 'invalid.json');
  reject('--capture', 'cargo.json', '--profile', 'profile.yaml');
});

test('MSFS template tags stay inert and do not turn a reference or an extension into a declared preset', t => {
  const { write, inspect } = fixture(t);
  write('selector.xml', `<ModelBehaviors>
    <InputEvent ID="PANEL"><Presets><Extend Target="BASE">
      <Parameters><LIGHT_#ID#>(B:PANEL_FLOOD, Bool)</LIGHT_#ID#><1_SCALE>1</1_SCALE></Parameters>
    </Extend></Presets></InputEvent>
    <UseInputEvent ID="PANEL"/>
    <Display>(L:1:DISPLAY_BRT, Number) &deg;</Display>
    <!-- <InputEvent ID="COMMENT"><Presets><Preset ID="FAKE"/></Presets></InputEvent> -->
  </ModelBehaviors>`);
  const { source } = inspect('--source', 'selector.xml');
  assert.equal(source.dynamic, 1);
  assert.deepEqual(source.presets, []);
  assert.deepEqual(source.files[0].groups, ['PANEL']);
  assert.deepEqual(source.files[0].references, ['B:PANEL_FLOOD', 'L:1:DISPLAY_BRT', 'UseInputEvent:PANEL']);
});

test('split wide names are counted once and archive mentions never produce a capture match', t => {
  const { write, inspect } = fixture(t);
  write('profile.yaml', profile);
  write('aircraft.fsarchive', Buffer.concat([
    Buffer.alloc(1024 * 1024 - 5), Buffer.from('Interior.xml\0DISPLAY_BRT\0Interior.xml\0', 'utf16le'),
  ]));
  const { source, comparison } = inspect('--source', 'aircraft.fsarchive', '--profile', 'profile.yaml');
  assert.deepEqual(source.archives[0].references, ['Interior.xml']);
  assert.deepEqual(source.archives[0].mentions, ['DISPLAY_BRT']);
  assert.equal(comparison.bindings.find(b => b.event === 'DISPLAY_BRT').status, 'no-capture');
});

test('inventory hashes must be lossless, unique by event and tied to the expected configuration', t => {
  const { write, reject, inspect } = fixture(t);
  const inventory = { type: 'inputEventInventory', ok: true, complete: true, aircraft: cfg };
  write('lossy.json', JSON.stringify({ ...inventory, events: [['ONE', 123, 0]] }));
  reject('--capture', 'lossy.json');
  write('shared.json', JSON.stringify({ ...inventory, events: [['ONE', '734', 0], ['TWO', '734', 0]] }));
  reject('--capture', 'shared.json', '--expect-config', 'Cargo/aircraft.cfg');
  const { capture } = inspect('--capture', 'shared.json', '--expect-config', cfg.toUpperCase().replaceAll('/', '\\'));
  assert.deepEqual(capture.events.map(e => e.status), ['ambiguous', 'ambiguous']);
  assert.doesNotMatch(JSON.stringify(capture), /734/);
});

test('an override cannot treat a different profile as evidence or silently assume its identity', t => {
  const { write, reject, inspect } = fixture(t);
  write('profile.yaml', 'schemaVersion: 1\noverride: bundled/msfs/asobo-787\n' + profile.slice(profile.indexOf('replace:')));
  const snapshot = { title, cfg, observed: { PANEL_FLOOD: 0 } };
  const args = ['--profile', 'profile.yaml', '--capture', 'capture.json'];
  write('capture.json', JSON.stringify(snapshot));
  assert.equal(inspect(...args).comparison.identity, 'unchecked');
  write('capture.json', JSON.stringify({ ...snapshot, profileKey: 'bundled/msfs/workingtitle-747-8' }));
  reject(...args);
  write('capture.json', JSON.stringify({ ...snapshot, profileKey: 'bundled/msfs/asobo-787' }));
  assert.equal(inspect(...args).comparison.identity, 'profile-key-match');
});

test('inventory identity uses recorded selection metadata without assuming it for a bare sidecar response', t => {
  const { write, inspect, reject } = fixture(t);
  write('profile.yaml', profile);
  const args = ['--profile', 'profile.yaml', '--capture', 'inventory.json'];
  const inventory = { type: 'inputEventInventory', ok: true, complete: true, aircraft: cfg, events: [['PANEL_FLOOD', '101', 0]] };
  const save = fields => write('inventory.json', JSON.stringify({ ...inventory, ...fields }));
  save({});
  assert.equal(inspect(...args).comparison.identity, 'unchecked');
  save({ context: { title, camera: 12 }, profileKey: 'local/msfs/example-twin' });
  const { capture, comparison } = inspect(...args);
  assert.equal(capture.title, title);
  assert.equal(capture.profileKey, 'local/msfs/example-twin');
  assert.equal(comparison.identity, 'title-match');
  save({ context: { title: 'Example Twin Cargo' } });
  reject(...args);
  save({ title, context: { title: 'Example Twin Cargo' } });
  reject('--capture', 'inventory.json');
  save({ title, profileKey: 'local/msfs/other' });
  reject(...args);
  save({ context: { title: 12 } });
  reject('--capture', 'inventory.json');
});

test('a profile-key match needs evidence from every reading, including restoration', t => {
  const { write, inspect, reject } = fixture(t);
  const profileKey = 'bundled/msfs/asobo-787';
  write('profile.yaml', 'schemaVersion: 1\noverride: ' + profileKey + '\n' + profile.slice(profile.indexOf('replace:')));
  const sample = { title: '787-10', cfg: 'b787_10/config/aircraft.CFG', observed: { PANEL_FLOOD: 0 } };
  write('before.json', JSON.stringify({ ...sample, profileKey }));
  write('after.json', JSON.stringify({ ...sample, context: { profileKey }, observed: { PANEL_FLOOD: 1 } }));
  write('unkeyed.json', JSON.stringify(sample));
  const args = ['--profile', 'profile.yaml', '--capture', 'before.json', '--after'];
  assert.equal(inspect(...args, 'after.json').comparison.identity, 'profile-key-match');
  assert.equal(inspect(...args, 'unkeyed.json').comparison.identity, 'unchecked');
  assert.equal(inspect(...args, 'after.json', '--restored', 'unkeyed.json').comparison.identity, 'unchecked');
  write('wrong.json', JSON.stringify({ ...sample, profileKey, context: { profileKey: 'bundled/msfs/workingtitle-747-8' } }));
  reject(...args, 'wrong.json');
});

test('installed package discovery uses an exact folder and refuses ambiguous matches', t => {
  const { cwd } = fixture(t);
  const appData = path.join(cwd, 'Microsoft Flight Simulator 2024');
  const aircraft = path.join(cwd, 'Community', 'aircraft-twin');
  fs.mkdirSync(appData);
  fs.mkdirSync(aircraft, { recursive: true });
  fs.writeFileSync(path.join(appData, 'UserCfg.opt'), 'InstalledPackagesPath "' + cwd + '"');
  fs.writeFileSync(path.join(aircraft, 'aircraft.cfg'), '[fltsim.0]\ntitle = Example Twin');
  const run = name => spawnSync(process.execPath, [cli, '--installed', name, '--find', 'aircraft.cfg'], {
    env: { ...process.env, APPDATA: cwd, LOCALAPPDATA: cwd }, cwd, windowsHide: true, encoding: 'utf8',
  });
  const result = run('aircraft-twin');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Example Twin/);
  assert.match(result.stdout, /1 search result/);
  assert.ok(run('../Community/aircraft-twin').status > 0);
  fs.mkdirSync(path.join(cwd, 'StreamedPackages', 'aircraft-twin'), { recursive: true });
  assert.match(run('aircraft-twin').stderr, /2 matching packages/);
});

test('paired snapshots preserve incomplete readings, missing timestamps and an unsuccessful restoration', t => {
  const { write, inspect, reject } = fixture(t);
  write('before.json', JSON.stringify({ title, cfg, observed: { DIM: 60, SWITCH: 0, LAMP: 1, BARO: 0 } }));
  write('after.json', JSON.stringify({ title, cfg, observed: { DIM: 55, SWITCH: 1, LAMP: 1, BARO: 0 } }));
  write('last.json', JSON.stringify({ title, cfg, observed: { DIM: 60, SWITCH: 1, BARO: 0 } }));
  const args = ['--capture', 'before.json', '--after', 'after.json'];
  const pair = inspect(...args);
  assert.equal(pair.readings.unchanged, 2);
  assert.equal(pair.readings.changes[0].restored, undefined);
  assert.ok(pair.warnings.some(w => /timestamp/i.test(w)));
  const { readings } = inspect(...args, '--restored', 'last.json');
  assert.deepEqual(readings.changes, [
    { name: 'DIM', before: 60, after: 55, restored: 60 },
    { name: 'SWITCH', before: 0, after: 1, restored: 1 },
  ]);
  assert.deepEqual(readings.incomplete, [{ name: 'LAMP', before: 1, after: 1, restored: null }]);
  assert.equal(readings.unchanged, 1);
  reject('--capture', 'before.json', '--restored', 'last.json');
});

test('snapshot comparisons reject mixed configurations and out-of-order times', t => {
  const { write, reject } = fixture(t);
  const sample = { title, cfg, time: '2026-12-25T10:15:00Z', observed: { DIM: 55 } };
  write('before.json', JSON.stringify(sample));
  write('old.json', JSON.stringify({ ...sample, time: '2026-12-25T10:12:00Z' }));
  write('other.json', JSON.stringify({ ...sample, cfg: 'Cargo/aircraft.cfg', time: '2026-12-25T10:16:00Z' }));
  reject('--capture', 'before.json', '--after', 'old.json');
  reject('--capture', 'before.json', '--after', 'other.json');
});

test('bundled fixed actions compare to direct XML operations independently of group IDs', t => {
  const { write, inspect, reject } = fixture(t);
  write('controls.xml', `<ModelBehaviors>
    <InputEvent ID="AIRLINER_FCU_AP_1"><Presets/></InputEvent>
    <InputEvent OwnerID="BRAKES" ID="AIRLINER_LDG_AUTO_BRK"><Value/><Set><Code/></Set></InputEvent>
  </ModelBehaviors>`);
  const { comparison, source } = inspect('--integration', 'inibuilds-a350', '--source', 'controls.xml');
  assert.deepEqual(source.presets[0].operations, ['Set']);
  assert.equal(source.presets[0].element, 'InputEvent');
  const brakes = comparison.bindings.filter(b => b.event === 'AIRLINER_LDG_AUTO_BRK');
  assert.deepEqual(brakes.map(b => b.declared.value).sort(), [0, 1]);
  assert.ok(brakes.every(b => b.xmlMatches === 1 && b.status === 'no-capture'));
  assert.equal(comparison.bindings.find(b => b.event === 'AIRLINER_FCU_AP_1').xmlMatches, 0);
  reject('--integration', '../inibuilds-a350');
});

test('personal aircraft documents preserve title, readback and indication evidence per command', t => {
  const { write, inspect, reject } = fixture(t);
  const document = `schemaVersion: 1
profiles:
  local/msfs/example-twin:
    version: 2
    namespace: local
    simulator: msfs
    id: example-twin
    name: Example Twin
    aircraft: {}
    integration:
      matching: { titleEquals: ["${title}", "Example Twin Blue"] }
integration:
  id: example-twin
  fields:
    cabin.fan:
      sources:
        - route: { type: lvar, name: "L:TWIN_FAN", unit: Number }
          decode: { type: boolean, falseValues: [0], trueValues: [2] }
  controlDefaults:
    schemaVersion: 1
    override: local/msfs/example-twin
    add:
      user.fan.set:
        label: Fan
        input: boolean
        inputEvent: FAN_SET
        readback: { fieldId: cabin.fan, expectedInput: true, freshness: field, timeoutMs: 2000 }
      user.vent.set: { label: Vent, input: boolean, lvar: "L:VENT", readField: cabin.fan }
`;
  const args = ['--profile', 'twin.yaml', '--capture', 'before.json'];
  write('twin.yaml', document);
  write('before.json', JSON.stringify({ title, cfg, observed: { FAN_SET: 0 } }));
  const { comparison } = inspect(...args);
  assert.equal(comparison.profile, 'local/msfs/example-twin');
  assert.equal(comparison.identity, 'title-match');
  assert.equal(comparison.bindings[0].observed, 0);
  assert.deepEqual(comparison.lvars.filter(item => item.read), [
    { command: 'user.fan.set', read: 'L:TWIN_FAN', fieldId: 'cabin.fan', role: 'readback' },
    { command: 'user.vent.set', read: 'L:TWIN_FAN', fieldId: 'cabin.fan', role: 'indication' },
  ]);
  assert.equal(comparison.lvars.find(item => item.write)?.write, 'L:VENT');
  write('twin.yaml', document.replace('readField: cabin.fan', 'readField: cabin.missing'));
  reject(...args);
  write('twin.yaml', document.replace('override: local/msfs/example-twin', 'override: local/msfs/other'));
  reject(...args);
  write('twin.yaml', document);
  write('before.json', JSON.stringify({ title: 'Example Twin Cargo', cfg, observed: {} }));
  reject(...args);
});

test('bundled direct controls count as mappings and retain ranges, standard commands and aliases', t => {
  const { inspect, write } = fixture(t);
  const profileKey = 'bundled/msfs/asobo-787';
  write('before.json', JSON.stringify({ title: '787-10', cfg: 'b787_10/config/aircraft.CFG', profileKey,
    observed: { LIGHTING_PANEL_1: 50, OTHER: 0 } }));
  const { comparison } = inspect('--integration', 'asobo-787', '--capture', 'before.json');
  assert.equal(comparison.bindings.length, 24);
  assert.equal(comparison.standard.length, 5);
  assert.equal(comparison.aliases, 34);
  assert.equal(comparison.defaultsProfileKey, profileKey);
  assert.deepEqual(comparison.candidates.map(row => row.event), ['OTHER']);
  assert.deepEqual(comparison.bindings.find(row => row.command === 'user.panel1.set').declaredRange, [0, 100]);
});

test('shared integration defaults require their own profile key on every supplied sample', t => {
  const { inspect, write } = fixture(t);
  function save(name, profileKey, title) {
    write(name, JSON.stringify({ title, profileKey, cfg: title + '/aircraft.cfg', observed: { AIRLINER_LT_FCU_BRT: 95 } }));
  }
  const target = 'bundled/msfs/inibuilds-a320neo-v2';
  save('a320.json', target, 'A320neo V2');
  save('a321.json', 'bundled/msfs/inibuilds-a321lr', 'A321LR');
  save('unknown.json', undefined, 'A320neo V2');
  const compare = (...args) => inspect('--integration', 'microsoft-inibuilds-a32x', '--capture', ...args).comparison;
  const scoped = compare('a320.json');
  assert.equal(scoped.defaultsProfileKey, target);
  assert.equal(scoped.bindings.length, 21);
  for (const result of [compare('a321.json'), compare('unknown.json'), compare('a320.json', '--after', 'unknown.json')]) {
    assert.equal(result.defaultsProfileKey, undefined);
    assert.equal(result.bindings.length, 0);
    assert.equal(result.aliases, 0);
  }
});

test('paired MAX landing lights retain both names, values and the owning route', t => {
  const { inspect } = fixture(t);
  const { comparison } = inspect('--integration', 'microsoft-737-max-8');
  assert.equal(new Set(comparison.bindings.map(b => b.action).filter(Boolean)).size, 10);
  assert.equal(comparison.bindings.filter(b => b.command).length, 14);
  for (const [setting, value] of [['on', 0], ['off', 1]]) {
    const action = 'lights.landing.' + setting;
    const lights = comparison.bindings.filter(b => b.action === action);
    assert.deepEqual(lights.map(b => b.event), ['LIGHTING_LANDING_LIGHT_FIXED_L', 'LIGHTING_LANDING_LIGHT_FIXED_R']);
    assert.ok(lights.every(b => b.route === 'microsoft737Max8.' + action + '.native' && b.declared.value === value));
  }
});
