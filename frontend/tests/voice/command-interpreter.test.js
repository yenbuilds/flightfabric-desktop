import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVoiceText, parseAviationNumber } from '../../src/voice/language/aviation-number-parser.js';
import {
  incompleteVoiceCommandPrompt,
  hasVoiceCommands,
  interpretAircraftVoiceCommand,
} from '../../src/voice/command-interpreter.js';

test('complete overrides use the active target and preserve questions, navigation and incomplete requests', () => {
  const fan = { id: 'user.cabinFan.set', label: 'Cabin fan', input: { kind: 'boolean' } };
  const heading = { id: 'flightGuidance.heading.set', input: { kind: 'number', min: 0, max: 359, step: 1, units: 'degrees', minimumSpokenDigits: 3 },
    speech: { patterns: ['set heading {value}'] } };
  const apu = { id: 'configuration.apu.start', input: { kind: 'none' }, speech: { patterns: ['start the apu'] } };
  const alias = { command: fan.id, value: true };
  const catalogue = {
    commands: { [fan.id]: fan }, inventory: [fan, heading, apu],
    personalAliases: {
      'cabin fan on': alias, 'cabin fan off': { ...alias, value: false }, 'bad fan': { ...alias, value: 2 },
      'start the apu': alias, 'start the': alias, 'set heading': alias, 'set heading ninety': alias,
      'set heading five hundred': alias, 'set heading two seven': alias,
      'what is the departure': alias, 'open approach panel': alias,
    },
  };
  assert.equal(hasVoiceCommands(catalogue), true);
  for (const value of [true, false]) {
    const match = interpretAircraftVoiceCommand(value ? 'Cabin fan ON' : 'Cabin fan off', catalogue);
    assert.equal(match.commandId, fan.id);
    assert.deepEqual(match.input, { value });
  }
  for (const phrase of ['bad fan', 'start the', 'set heading', 'set heading five hundred', 'set heading two seven',
    'what is the departure', 'open approach panel', 'uh what is the departure', 'uh open approach panel']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, catalogue).ok, false, phrase);
  }
  for (const phrase of ['start the apu', 'set heading ninety']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, catalogue).commandId, fan.id, phrase);
  }
  assert.equal(interpretAircraftVoiceCommand('cabin fan on', { ...catalogue, commands: [] }).ok, false);
  assert.equal(interpretAircraftVoiceCommand('start the apu', { ...catalogue, commands: [apu, fan] }).commandId, fan.id);
  assert.equal(interpretAircraftVoiceCommand('start the apu', { ...catalogue, commands: [apu] }).ok, false);
});

test('local command names need an explicit alias and unavailable targets keep blocking fallback', () => {
  const preset = { id: 'user.preset.nightCockpit', label: 'Night cockpit', kind: 'preset', input: { kind: 'none' } };
  const catalogue = { commands: [], localCommands: [preset] };
  assert.equal(hasVoiceCommands(catalogue), false);
  assert.equal(interpretAircraftVoiceCommand('night cockpit', catalogue).ok, false);
  const alias = { command: preset.id, priority: 2 };
  catalogue.personalAliases = { 'going dark': alias, 'dim the cockpit': alias, 'bad value': { ...alias, value: 20 } };
  assert.equal(hasVoiceCommands(catalogue), true);
  for (const phrase of ['going dark', 'dim the cockpit']) {
    const match = interpretAircraftVoiceCommand(phrase, catalogue);
    assert.equal(match.commandId, preset.id);
    assert.equal(match.label, preset.label);
    assert.deepEqual(match.input, {});
  }
  assert.equal(interpretAircraftVoiceCommand('bad value', catalogue).reason, 'invalid-value');
  catalogue.localCommands = [];
  assert.equal(hasVoiceCommands(catalogue), false);
  catalogue.personalAliases['takeoff lights'] = { command: 'user.preset.departureLights', priority: 2 };
  catalogue.commands = [{ id: 'configuration.lights.takeoff', input: { kind: 'none' }, speech: { patterns: ['takeoff lights'] } }];
  assert.equal(interpretAircraftVoiceCommand('takeoff lights', catalogue).reason, 'unavailable');
});

test('numeric overrides follow the matched pattern through corrections without taking neighbouring commands', () => {
  const percent = { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' };
  const all = { id: 'configuration.lighting.all', input: percent, speech: { patterns: [
    'set all cockpit lights {value}', 'all cockpit lights {value}',
  ] } };
  const panel = { id: 'user.panel.set', input: { ...percent, step: 5 } };
  const lamp = { id: 'user.lamp.set', input: { kind: 'boolean' }, speech: { patterns: ['set all cockpit lights auto'],
    fixedInputs: { 'set all cockpit lights auto': { value: true } } } };
  const active = { commands: [all, panel, lamp], personalAliases: {
    'set all cockpit lights {value}': { command: panel.id },
    'set all cockpit lights fifty': { command: lamp.id, value: false, priority: 2 },
  } };
  const match = text => interpretAircraftVoiceCommand(text, active);
  assert.equal(match('set all cockpit lights fifty').commandId, lamp.id);
  assert.equal(match('set all cockpit lights sixty').commandId, panel.id);
  assert.equal(match('all cockpit lights sixty').commandId, all.id);
  assert.equal(match('set all cockpit lights auto').commandId, lamp.id);
  const corrected = match('said all cockpit lights two t');
  assert.equal(corrected.commandId, panel.id);
  assert.equal(corrected.interpretedTranscript, 'set all cockpit lights twenty');
  assert.deepEqual(corrected.input, { value: 20 });
  for (const phrase of ['set all cockpit lights', 'set all cockpit lights fifty one', 'set all cockpit lights 110']) {
    assert.equal(match(phrase).ok, false, phrase);
  }
  active.commands = [all];
  assert.equal(match('set all cockpit lights sixty').ok, false);
  assert.equal(match('said all cockpit lights two t').ok, false);
  assert.equal(match('set all cockpit lights fifty').ok, false);
});

test('a numeric alias leaves non-numeric shortcuts alone and blocks fallback for invalid numbers', () => {
  const all = { id: 'configuration.lighting.all', input: { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' } };
  const cabin = { id: 'user.cabin.set', input: { ...all.input, step: 5 } };
  const active = { commands: [all, cabin], personalAliases: {
    'cabin brightness {value}': { command: cabin.id, priority: 2 },
    'cabin brightness full': { command: all.id, value: 100, priority: 1 },
    'cabin brightness fifty percent': { command: all.id, value: 50, priority: 1 },
    'cabin brightness fifty one': { command: all.id, value: 51, priority: 1 },
  } };
  const match = target => interpretAircraftVoiceCommand('cabin brightness ' + target, active);
  assert.equal(match('full').commandId, all.id);
  assert.equal(match('fifty percent').commandId, cabin.id);
  assert.equal(match('fifty one').reason, 'invalid-value');
  active.inventory = active.commands;
  active.commands = [all];
  assert.equal(match('full').commandId, all.id);
  assert.equal(match('fifty percent').reason, 'unavailable');
});

test('all phrase sources compete on the original words before any speech correction', () => {
  const input = { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' };
  const panel = { id: 'configuration.lighting.cockpit', input,
    speech: { patterns: ['panel lights {value}', 'set panel lights {value}'] } };
  const all = { id: 'configuration.lighting.all', input };
  const flood = { id: 'configuration.lighting.flood', input };
  const catalogue = { commands: [panel, all, flood], personalAliases: {
    'panel lights {value}': { command: flood.id, priority: 1 },
    'panel lights to {value}': { command: all.id, priority: 2 },
    'panel lights back to full': { command: panel.id, value: 100, priority: 1 },
    'panel lights for cruise {value}': { command: panel.id, priority: 1 },
    'set cabin brightness {value}': { command: all.id, priority: 1 },
    'set cabin brightness twenty': { command: panel.id, value: 20, priority: 2 },
    'said panel lights fifty': { command: flood.id, value: 50, priority: 1 },
  } };
  const match = phrase => interpretAircraftVoiceCommand(phrase, catalogue);
  for (const phrase of ['panel lights to fifty', 'panel lights to 50 percent']) {
    const result = match(phrase);
    assert.equal(result.commandId, all.id, phrase);
    assert.deepEqual(result.input, { value: 50 });
    assert.equal(result.interpretedTranscript, undefined);
  }
  assert.equal(match('panel lights fifty').commandId, flood.id);
  assert.equal(match('panel lights back to full').commandId, panel.id);
  assert.deepEqual(match('panel lights for cruise sixty').input, { value: 60 });
  assert.equal(match('said panel lights fifty').commandId, flood.id);
  const corrected = match('said cabin brightness two t');
  assert.equal(corrected.interpretedTranscript, 'set cabin brightness twenty');
  assert.equal(corrected.commandId, panel.id);
  assert.equal(match('said cabin brightness fifty').commandId, all.id);
  assert.equal(match('panel lights to 110').ok, false);
  catalogue.personalAliases['panel lights {value}'] = { command: null, priority: 2 };
  assert.equal(match('panel lights to fifty').commandId, all.id, 'a disabled shorter pattern cannot claim extra words');
  assert.equal(match('panel lights fifty').reason, 'unavailable');
  catalogue.commands = [panel, flood];
  assert.equal(match('panel lights to fifty').reason, 'unavailable');
  catalogue.personalAliases['panel lights to {value}'] = { command: null, priority: 2 };
  assert.equal(match('panel lights to 50 percent').reason, 'unavailable');
  assert.equal(match('panel lights to two t').reason, 'unavailable');
  assert.equal(match('panel lights back to full').commandId, panel.id);
  delete catalogue.personalAliases;
  assert.equal(match('panel lights to fifty').commandId, panel.id);
  assert.equal(match('panel lights back to full').ok, false);
});

test('repairs preserve the spoken phrase before a shorter pattern can compete', () => {
  const input = { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' };
  const panel = { id: 'configuration.lighting.cockpit', input, speech: { patterns: ['panel lights {value}'] } };
  const all = { id: 'configuration.lighting.all', input };
  const flood = { id: 'configuration.lighting.flood', input };
  const catalogue = { commands: [panel, all, flood], personalAliases: {
    'panel lights {value}': { command: flood.id, priority: 2 },
    'panel lights to {value}': { command: all.id, priority: 1 },
  } };
  const match = phrase => interpretAircraftVoiceCommand(phrase, catalogue);
  for (const priority of [1, 2]) {
    catalogue.personalAliases['panel lights to {value}'].priority = priority;
    for (const text of ['uh panel lights to twenty', 'panel lights to two t', 'um panel lights to two t']) {
      const result = match(text);
      assert.equal(result.commandId, all.id, text);
      assert.deepEqual(result.input, { value: 20 });
      assert.equal(result.interpretedTranscript, 'panel lights to twenty');
    }
  }
  catalogue.personalAliases['panel lights to twenty'] = { command: panel.id, value: 20, priority: 2 };
  assert.equal(match('panel lights to two t').reason, 'ambiguous');
  delete catalogue.personalAliases['panel lights to {value}'];
  assert.equal(match('panel lights to two t').commandId, panel.id, 'a repaired number can match a fixed phrase');
  assert.equal(match('uh panel lights to fifty').commandId, flood.id, 'allow the shorter form when needed');
  assert.equal(match('panel lights two t').commandId, flood.id);
});

test('a percentage repair cannot supply a number to an incompatible override or fall through', () => {
  const input = { kind: 'number', min: 0, max: 100, step: 5, units: 'percent' };
  const panel = { id: 'configuration.lighting.cockpit', input, speech: { patterns: ['set panel lights {value}'] } };
  const dial = { id: 'user.flood.set', input: { ...input, units: 'number' } };
  const catalogue = { commands: [panel, dial], personalAliases: {
    'set panel lights to {value}': { command: dial.id, priority: 2 },
  } };
  const match = phrase => interpretAircraftVoiceCommand(phrase, catalogue);
  assert.equal(match('set panel lights to twenty').commandId, dial.id);
  for (const text of ['set panel lights to two t', 'said panel lights to two t percent', 'uh set panel lights to 22']) {
    assert.equal(match(text).reason, 'invalid-value', text);
  }
  assert.equal(match('set panel lights two t').commandId, panel.id);
});

test('an exact personal phrase supplies its own switch or selector value', () => {
  const landing = { id: 'lights.landing.set', input: { kind: 'boolean' },
    speech: { patterns: ['landing lights {value}', 'turn {value} landing lights'] } };
  const flaps = { id: 'surfaces.flaps.set', input: { kind: 'enum', values: ['up', '1', '2', '3', 'full'] },
    speech: { patterns: ['flaps {value}'] } };
  const off = { command: landing.id, value: false, priority: 1 };
  const clean = { command: flaps.id, value: 'up', priority: 2 };
  const catalogue = { commands: [landing, flaps], personalAliases: {
    'landing lights out': off, 'turn out landing lights': off, 'flaps clean': clean,
    'landing lights': off, 'turn landing lights': off, 'flaps ten': clean,
  } };
  const match = text => interpretAircraftVoiceCommand(text, catalogue);
  for (const phrase of ['landing lights out', 'turn out landing lights']) {
    assert.equal(match(phrase).commandId, landing.id);
    assert.deepEqual(match(phrase).input, { value: false });
  }
  assert.equal(match('flaps clean').commandId, flaps.id);
  assert.deepEqual(match('flaps clean').input, { value: 'up' });
  assert.deepEqual(match('flaps full').input, { value: 'full' });
  for (const phrase of ['landing lights', 'turn landing lights', 'flaps ten', 'flaps clean please']) {
    assert.equal(match(phrase).ok, false, phrase);
  }
  catalogue.personalAliases['flaps clean'] = { ...clean, value: 'invalid' };
  assert.equal(match('flaps clean').reason, 'invalid-value');
  delete catalogue.personalAliases;
  assert.equal(match('flaps clean').ok, false);
  assert.equal(match('landing lights out').ok, false);
});

test('an explicit shortcut can share a built-in number prefix without rescuing bad numbers', () => {
  const panel = { id: 'configuration.lighting.cockpit', input: { kind: 'number', min: 0, max: 100, step: 5, units: 'percent' },
    speech: { patterns: ['panel lights {value}'] } };
  const all = { id: 'configuration.lighting.all', input: { ...panel.input, step: 1 } };
  const fixed = { command: all.id, value: 100 };
  const catalogue = { commands: [panel, all], personalAliases: {
    'panel lights full': fixed, 'panel lights to full': fixed, 'panel lights': fixed, 'panel lights 101': fixed,
    'panel lights to 101': fixed, 'panel lights to': fixed,
    'panel lights fifty one': fixed, 'panel lights fifty point': fixed, 'panel lights percent': fixed,
  } };
  const match = phrase => interpretAircraftVoiceCommand(phrase, catalogue);
  assert.equal(match('panel lights full').commandId, all.id);
  assert.equal(match('panel lights to full').commandId, all.id);
  assert.equal(match('panel lights bright').ok, false);
  assert.equal(match('panel lights fifty').commandId, panel.id);
  catalogue.personalAliases['panel lights {value}'] = { command: all.id };
  assert.deepEqual(match('panel lights full').input, { value: 100 });
  assert.deepEqual(match('panel lights to full').input, { value: 100 });
  assert.deepEqual(match('panel lights fifty').input, { value: 50 });
  for (const text of ['panel lights', 'panel lights 101', 'panel lights fifty one', 'panel lights fifty point',
    'panel lights percent', 'panel lights to 101', 'panel lights to', 'panel lights one hundred ten']) {
    assert.equal(match(text).ok, false, text);
  }
  catalogue.commands = [panel];
  assert.equal(match('panel lights to full').reason, 'unavailable');
  assert.equal(match('panel lights full').ok, false);
  assert.equal(match('panel lights fifty').ok, false);
  delete catalogue.personalAliases;
  assert.equal(match('panel lights full').ok, false);
  assert.equal(match('panel lights fifty').commandId, panel.id);
});

test('personal numeric phrases use the active range and spoken number parser alongside fixed and button aliases', () => {
  const flood = { id: 'user.flood.set', input: { kind: 'number', min: 0, max: 100, step: 5, units: 'percent' } };
  const call = { id: 'user.call.press', input: { kind: 'none' } };
  const trim = { id: 'user.trim.turn', input: { kind: 'enum', values: ['decrease', 'increase'] } };
  const catalogue = { commands: [flood, call, trim], personalAliases: {
    'set cabin flood {value}': { command: flood.id },
    'call cabin': { command: call.id }, 'trim down': { command: trim.id, value: 'decrease' },
  } };
  const match = phrase => interpretAircraftVoiceCommand(phrase, catalogue);
  assert.deepEqual(match('set cabin flood twenty five').input, { value: 25 });
  assert.deepEqual(match('set cabin flood zero').input, { value: 0 });
  assert.deepEqual(match('call cabin').input, {});
  assert.deepEqual(match('trim down').input, { value: 'decrease' });
  for (const phrase of ['set cabin flood', 'set cabin flood twenty two', 'set cabin flood 110',
    'set cabin flood 50 and call cabin', 'call cabin one']) assert.equal(match(phrase).ok, false, phrase);
  catalogue.personalAliases['set cabin flood fifty'] = { command: call.id };
  assert.equal(match('set cabin flood fifty').reason, 'ambiguous');
  catalogue.commands = [call, trim];
  assert.equal(match('set cabin flood twenty five').ok, false);
});

test('complete spoken letter names work in command names, modes and units without changing numbers', () => {
  const commands = [
    { id: 'warnings.ecamClear.press', input: { kind: 'none' }, speech: { patterns: ['press ECAM clear'] } },
    { id: 'test.qnh', input: { kind: 'number', min: 948, max: 1084, step: 1, units: 'hpa' }, speech: { patterns: ['captain qnh {value}'] } },
    { id: 'test.ls', input: { kind: 'boolean' }, speech: { patterns: ['captain ls {value}'] } },
    { id: 'test.fpa', input: { kind: 'number', min: -10, max: 10, step: 0.1 }, speech: { patterns: ['set fpa {value}'] } },
    { id: 'test.mode', input: { kind: 'enum', values: ['hdg', 'trk', 'vs', 'fpa', 'rto'] }, speech: { patterns: ['mode {value}'] } },
    ...['lnav', 'vnav', 'flch'].map(name => ({ id: `test.${name}`, input: { kind: 'none' }, speech: { patterns: [`engage ${name}`] } })),
  ];
  for (const [phrase, commandId, input] of [
    ['captain cue en aitch one zero one six', 'test.qnh', { value: 1016 }],
    ['captain queue n haitch one zero one six aitch pee ay', 'test.qnh', { value: 1016 }],
    ['captain Q.N.H. 1016 H.P.A.', 'test.qnh', { value: 1016 }],
    ['captain ell ess on', 'test.ls', { value: true }],
    ['captain L. S. off', 'test.ls', { value: false }],
    ['set eff pee ay minus three point two', 'test.fpa', { value: -3.2 }],
    ['mode aitch dee gee', 'test.mode', { value: 'hdg' }],
    ['mode tee are kay', 'test.mode', { value: 'trk' }],
    ['mode vee ess', 'test.mode', { value: 'vs' }],
    ['mode are tee oh', 'test.mode', { value: 'rto' }],
    ['engage ell nav', 'test.lnav', {}],
    ['engage vee nav', 'test.vnav', {}],
    ['engage eff ell see aitch', 'test.flch', {}],
    ['press E C A M clear', 'warnings.ecamClear.press', {}],
    ['press E C AM clear', 'warnings.ecamClear.press', {}],
    ['engage LN AV', 'test.lnav', {}],
  ]) {
    const result = interpretAircraftVoiceCommand(phrase, { commands });
    assert.equal(result.ok, true, `${phrase}: ${JSON.stringify(result)}`);
    assert.equal(result.commandId, commandId);
    assert.deepEqual(result.input, input);
  }
  for (const phrase of ['captain cue en 1016', 'captain ell on', 'set eff pee minus three',
    'captain cue en aitch one zero one you', 'captain cue en aitch 9999',
    'do not engage vee nav', 'engage vee nav then engage ell nav', 'press E C A clear',
    'do not press E C AM clear', 'press ECAM clear climb', 'press E came clear']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, { commands }).ok, false, phrase);
  }
});

test('spoken selector names stay with their command and require an available value', () => {
  const command = (id, values, pattern, valueAliases) => ({
    id, input: { kind: 'enum', values }, speech: { patterns: [pattern], valueAliases },
  });
  const aliases = { 'dial a flap': 'takeoff' };
  const commands = [command('flaps', ['up', '0', 'takeoff', '28', '35', '50'], 'flaps {value}', aliases),
    command('nose', ['off', 'taxi', 'takeoff'], 'nose light {value}'),
    command('spoilers', ['retracted', 'one-third', 'two-thirds', 'full'], 'spoilers {value}')];
  for (const [phrase, expected] of [['flaps dial a flap', 'takeoff'], ['flaps zero', '0'],
    ['flaps twenty eight', '28'], ['spoilers one third', 'one-third'], ['spoilers two thirds', 'two-thirds']]) {
    assert.deepEqual(interpretAircraftVoiceCommand(phrase, { commands }).input, { value: expected });
  }
  for (const phrase of ['flaps dial a flap', 'spoilers one third', 'spoilers two thirds']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, { commands: [
      command('flaps', ['up', '1', '2', '3', 'full'], 'flaps {value}', aliases),
      command('spoilers', ['retracted', 'full'], 'spoilers {value}'),
    ] }).ok, false, phrase);
  }
  for (const phrase of ['nose light dial a flap', 'do not set flaps dial a flap', 'spoilers one third then full']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, { commands }).ok, false, phrase);
  }
});

test('acronym repair preserves exact command precedence and rejects ambiguous repairs', () => {
  const command = (id, pattern) => ({ id, input: { kind: 'none' }, speech: { patterns: [pattern] } });
  const apuCommand = command('test.apu', 'start apu');
  const literal = command('test.literal', 'start ay pee you');
  assert.equal(interpretAircraftVoiceCommand('start ay pee you', { commands: [apuCommand, literal] }).commandId, literal.id);
  assert.equal(interpretAircraftVoiceCommand('start aye pea ewe', {
    commands: [apuCommand, command('test.different', 'start a p u')],
  }).reason, 'ambiguous');
  assert.equal(interpretAircraftVoiceCommand('start ay pee you', { commands: [] }).ok, false);
});

test('numeric minus signs survive normalization and aircraft voice command matching', () => {
  for (const sign of ['-', '\u2212']) {
    for (const gap of ['', ' ']) {
      assert.equal(parseAviationNumber(`${sign}${gap}1500`), -1500);
      for (const [text, commandId, value] of [
        [`vertical speed ${sign}${gap}1500`, 'flightGuidance.verticalSpeed.set', -1500],
        [`set vertical speed ${sign}${gap}500 feet per minute`, 'flightGuidance.verticalSpeed.set', -500],
        [`set fpa ${sign}${gap}3.2`, 'flightGuidance.flightPathAngle.set', -3.2],
      ]) {
        const result = interpretAircraftVoiceCommand(text, fbwA32nxCatalogue);
        assert.equal(result.ok, true, `${text}: ${JSON.stringify(result)}`);
        assert.equal(result.commandId, commandId);
        assert.deepEqual(result.input, { value });
      }
      for (const text of [`heading ${sign}${gap}270`, `speed ${sign}${gap}250`]) {
        assert.equal(interpretAircraftVoiceCommand(text, fbwA32nxCatalogue).ok, false, text);
      }
    }
  }
  assert.equal(normalizeVoiceText('vertical-speed minus twenty-five'), 'vertical speed minus twenty five');
  assert.equal(interpretAircraftVoiceCommand('vertical speed 1000-2000', fbwA32nxCatalogue).ok, false);
});

const catalogue = Object.freeze({
  configurationId: 'test-aircraft',
  commands: Object.freeze({
    heading: Object.freeze({
      id: 'flightGuidance.heading.set', label: 'Selected heading',
      input: { kind: 'number', min: 0, max: 359, step: 1, units: 'degrees', minimumSpokenDigits: 3 },
      speech: { patterns: ['set heading {value}', 'heading {value}'], hints: ['HEADING'] },
    }),
    courses: Object.freeze({
      id: 'flightGuidance.course.setBoth', label: 'Captain + FO course windows',
      input: { kind: 'number', min: 0, max: 359, step: 1, units: 'degrees', minimumSpokenDigits: 3 },
      speech: {
        patterns: [
          'set course {value}',
          'set courses {value}',
          'set both course {value}',
          'set both courses {value}',
          'set course windows {value}',
          'set both course windows {value}',
        ],
        hints: ['SET COURSE', 'SET COURSES', 'COURSE WINDOWS'],
      },
    }),
    altitude: Object.freeze({
      id: 'flightGuidance.altitude.set', label: 'Selected altitude',
      input: { kind: 'number', min: 0, max: 60000, step: 100, units: 'feet' },
      speech: {
        patterns: ['set altitude {value}', 'altitude {value}', 'set flight level {value}', 'flight level {value}'],
        hints: ['ALTITUDE', 'FLIGHT LEVEL'],
      },
    }),
    speed: Object.freeze({
      id: 'flightGuidance.speed.set', label: 'Selected speed',
      input: { kind: 'number', min: 0, max: 999, step: 1, units: 'knots' },
      speech: { patterns: ['set speed {value}', 'speed {value}'], hints: ['SPEED'] },
    }),
    mach: Object.freeze({
      id: 'flightGuidance.mach.set', label: 'Selected Mach',
      input: { kind: 'number', min: 0.4, max: 0.99, step: 0.01, units: 'mach' },
      speech: { patterns: ['set mach {value}', 'mach {value}'], hints: ['MACH'] },
    }),
    parkingBrake: Object.freeze({
      id: 'surfaces.parkingBrake.set', label: 'Parking brake',
      input: { kind: 'boolean' },
      speech: {
        patterns: ['parking brake {value}', '{value} parking brake'],
        hints: ['PARKING BRAKE'],
      },
    }),
    spoilersArmed: Object.freeze({
      id: 'surfaces.spoilersArmed.set', label: 'Ground spoilers',
      input: { kind: 'boolean' },
      speech: {
        patterns: [
          'ground spoilers {value}',
          '{value} ground spoilers',
          '{value} spoilers',
          'speed brake {value}',
          '{value} speed brake',
        ],
        hints: ['GROUND SPOILERS', 'SPOILERS', 'SPEED BRAKE'],
      },
    }),
    navRadios: Object.freeze({
      id: 'radios.nav.setBothActive', label: 'NAV 1 + NAV 2 active frequency',
      input: { kind: 'number', min: 108, max: 117.95, step: 0.05, units: 'megahertz' },
      speech: {
        patterns: ['set nav radios {value}', 'set both nav radios {value}', 'tune nav radios {value}'],
        hints: ['SET NAV RADIOS', 'NAV RADIOS'],
      },
    }),
    cockpitLighting: Object.freeze({
      id: 'configuration.lighting.cockpit', label: 'Cockpit lighting',
      input: { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' },
      speech: {
        patterns: [
          'set cockpit lighting {value}',
          'set cockpit lights {value}',
          'set all cockpit lights {value}',
        ],
        hints: ['SET COCKPIT LIGHTING', 'COCKPIT LIGHTS'],
      },
    }),
    flaps: Object.freeze({
      id: 'surfaces.flaps.set', label: 'Flaps',
      input: { kind: 'enum', values: ['up', '1', '5', '25', '30'] },
      speech: { patterns: ['flaps {value}'], hints: ['FLAPS'] },
    }),
    takeoffLights: Object.freeze({
      id: 'configuration.lights.takeoff', label: 'Takeoff lights',
      input: { kind: 'none' },
      speech: {
        patterns: [
          'set lights for takeoff', 'set lights for take off',
          'set lights for a takeoff', 'set lights for a take off',
          'set takeoff lights', 'set take off lights',
          'takeoff lights', 'take off lights',
        ],
        hints: ['TAKEOFF LIGHTS', 'LIGHTS FOR TAKEOFF'],
      },
    }),
  }),
});

const fenixCatalogue = Object.freeze({
  configurationId: 'fenix-a32x',
  commands: Object.freeze([
    {
      id: 'flightGuidance.autopilot1.set', label: 'Autopilot 1', input: { kind: 'boolean' },
      speech: { patterns: ['autopilot one {value}', '{value} autopilot one'] },
    },
    {
      id: 'flightGuidance.speedMode.set', label: 'Speed guidance mode',
      input: { kind: 'enum', values: ['selected', 'managed'] },
      speech: { patterns: ['set speed mode {value}', 'speed mode {value}'] },
    },
    {
      id: 'flightGuidance.altitudeHundred.set', label: 'Selected altitude (100-foot mode)',
      input: { kind: 'number', min: 0, max: 49000, step: 100, units: 'feet' },
      speech: {
        patterns: [
          'set altitude {value} in hundreds',
          'altitude {value} in hundreds',
          'set flight level {value} in hundreds',
          'flight level {value} in hundreds',
        ],
      },
    },
    {
      id: 'flightGuidance.altitudeThousand.set', label: 'Selected altitude (1,000-foot mode)',
      input: { kind: 'number', min: 0, max: 49000, step: 1000, units: 'feet' },
      speech: {
        patterns: [
          'set altitude {value} in thousands',
          'altitude {value} in thousands',
          'set flight level {value} in thousands',
          'flight level {value} in thousands',
        ],
      },
    },
    {
      id: 'propulsion.throttleDetent.set', label: 'Throttle detent',
      input: { kind: 'enum', values: ['idle', 'climb', 'flex', 'toga'] },
      speech: { patterns: ['set throttles {value}', 'throttles {value}', 'set throttle detent {value}'],
        valueAliases: { clb: 'climb', 'flex mct': 'flex' } },
    },
    {
      id: 'lights.noseMode.set', label: 'Nose light',
      input: { kind: 'enum', values: ['off', 'taxi', 'takeoff'] },
      speech: { patterns: ['nose light {value}', 'nose lights {value}'], valueAliases: { 'take off': 'takeoff' } },
    },
  ]),
});

const fbwA32nxCatalogue = Object.freeze({
  configurationId: 'fbw-a32nx',
  commands: Object.freeze([
    {
      id: 'flightGuidance.speed.set', label: 'Selected speed',
      input: { kind: 'number', min: 100, max: 399, step: 1, units: 'knots' },
      speech: { patterns: ['set speed {value}', 'speed {value}'] },
    },
    {
      id: 'flightGuidance.mach.set', label: 'Selected Mach',
      input: { kind: 'number', min: 0.4, max: 0.99, step: 0.01, units: 'mach' },
      speech: { patterns: ['set mach {value}', 'mach {value}'] },
    },
    {
      id: 'flightGuidance.heading.set', label: 'Selected heading',
      input: { kind: 'number', min: 0, max: 359, step: 1, units: 'degrees', minimumSpokenDigits: 3 },
      speech: { patterns: ['set heading {value}', 'heading {value}'] },
    },
    {
      id: 'flightGuidance.altitude.set', label: 'Selected altitude',
      input: { kind: 'number', min: 100, max: 49000, step: 100, units: 'feet' },
      speech: {
        patterns: ['set altitude {value}', 'altitude {value}', 'set flight level {value}', 'flight level {value}'],
      },
    },
    {
      id: 'flightGuidance.verticalSpeed.set', label: 'Selected vertical speed',
      input: { kind: 'number', min: -6000, max: 6000, step: 100, units: 'feet-per-minute' },
      speech: { patterns: ['set vertical speed {value}', 'vertical speed {value}'] },
    },
    {
      id: 'flightGuidance.flightPathAngle.set', label: 'Selected flight path angle',
      input: { kind: 'number', min: -9.9, max: 9.9, step: 0.1, units: 'degrees' },
      speech: { patterns: ['set flight path angle {value}', 'flight path angle {value}', 'set fpa {value}', 'fpa {value}'] },
    },
    {
      id: 'flightGuidance.autopilot1.set', label: 'Autopilot 1', input: { kind: 'boolean' },
      speech: {
        patterns: [
          'autopilot one {value}', '{value} autopilot one',
          'ap one {value}', '{value} ap one',
        ],
      },
    },
    {
      id: 'flightGuidance.autopilot2.set', label: 'Autopilot 2', input: { kind: 'boolean' },
      speech: { patterns: ['autopilot two {value}', '{value} autopilot two', 'ap two {value}', '{value} ap two'] },
    },
    {
      id: 'flightGuidance.autothrust.set', label: 'Autothrust', input: { kind: 'boolean' },
      speech: {
        patterns: [
          'autothrust {value}', '{value} autothrust',
          'a thrust {value}', '{value} a thrust',
        ],
      },
    },
    {
      id: 'flightGuidance.localizer.set', label: 'Localizer mode', input: { kind: 'boolean' },
      speech: { patterns: ['localizer {value}', 'loc {value}'] },
    },
    {
      id: 'flightGuidance.approach.set', label: 'Approach mode', input: { kind: 'boolean' },
      speech: { patterns: ['approach mode {value}', 'approach {value}', 'app {value}'] },
    },
    ...[
      ['speed', 'Speed guidance mode'],
      ['heading', 'Heading guidance mode'],
      ['altitude', 'Altitude guidance mode'],
    ].map(([selector, label]) => ({
      id: `flightGuidance.${selector}Mode.set`, label,
      input: { kind: 'enum', values: ['selected', 'managed'] },
      speech: { patterns: [`set ${selector} mode {value}`, `${selector} mode {value}`] },
    })),
    {
      id: 'propulsion.throttleDetent.set', label: 'Throttle detent',
      input: { kind: 'enum', values: ['idle', 'climb', 'flex', 'toga'] },
      speech: { patterns: ['set throttles {value}', 'throttles {value}', 'set throttle detent {value}'],
        valueAliases: { clb: 'climb', 'flex mct': 'flex' } },
    },
    {
      id: 'surfaces.spoilersArmed.set', label: 'Ground spoilers', input: { kind: 'boolean' },
      speech: {
        patterns: [
          'ground spoilers {value}', '{value} ground spoilers',
          '{value} spoilers', 'speed brake {value}', '{value} speed brake',
        ],
      },
    },
    {
      id: 'lights.strobeMode.set', label: 'Strobe lights',
      input: { kind: 'enum', values: ['off', 'auto', 'on'] },
      speech: { patterns: ['strobe lights {value}', 'strobe light {value}'] },
    },
    {
      id: 'lights.noseMode.set', label: 'Nose light',
      input: { kind: 'enum', values: ['off', 'taxi', 'takeoff'] },
      speech: { patterns: ['nose light {value}', 'nose lights {value}'], valueAliases: { 'take off': 'takeoff' } },
    },
  ]),
});

const pmdg777Catalogue = Object.freeze({
  configurationId: 'pmdg-777',
  commands: Object.freeze([
    {
      id: 'flightGuidance.altitude.set', label: 'Selected altitude',
      input: { kind: 'number', min: 0, max: 50000, step: 100, units: 'feet' },
      speech: {
        patterns: ['set altitude {value}', 'altitude {value}', 'set flight level {value}', 'flight level {value}'],
      },
    },
    {
      id: 'flightGuidance.flightPathAngle.set', label: 'Selected flight path angle',
      input: { kind: 'number', min: -9.9, max: 9.9, step: 0.1, units: 'degrees' },
      speech: {
        patterns: [
          'set flight path angle {value}', 'flight path angle {value}',
          'set fpa {value}', 'fpa {value}', 'set f p a {value}', 'f p a {value}',
        ],
      },
    },
    {
      id: 'flightGuidance.autopilot1.engage', label: 'Autopilot 1', input: { kind: 'none' },
      speech: {
        patterns: [
          'engage autopilot one', 'engage auto pilot one',
          'engage autopilot left', 'engage auto pilot left',
          'engage left autopilot', 'engage left auto pilot', 'command a',
        ],
      },
    },
    {
      id: 'flightGuidance.autopilot2.engage', label: 'Autopilot 2', input: { kind: 'none' },
      speech: {
        patterns: [
          'engage autopilot two', 'engage auto pilot two',
          'engage autopilot right', 'engage auto pilot right',
          'engage right autopilot', 'engage right auto pilot',
        ],
      },
    },
    {
      id: 'flightGuidance.flightDirectorCaptain.set', label: 'Captain flight director', input: { kind: 'boolean' },
      speech: {
        patterns: [
          'captain flight director {value}', '{value} captain flight director',
          'left flight director {value}', '{value} left flight director', 'flight director left {value}',
        ],
      },
    },
    {
      id: 'flightGuidance.autothrottleArmLeft.set', label: 'Left autothrottle arm', input: { kind: 'boolean' },
      speech: {
        patterns: [
          'left autothrottle arm {value}', '{value} left autothrottle arm',
          'left auto throttle arm {value}', '{value} left auto throttle arm',
        ],
      },
    },
    {
      id: 'flightGuidance.lnav.engage', label: 'LNAV', input: { kind: 'none' },
      speech: { patterns: ['engage lnav', 'lnav', 'engage l nav', 'l nav', 'engage l n a b', 'l n a b'] },
    },
    {
      id: 'flightGuidance.vnav.engage', label: 'VNAV', input: { kind: 'none' },
      speech: { patterns: ['engage vnav', 'vnav', 'engage v nav', 'v nav'] },
    },
    {
      id: 'flightGuidance.flightLevelChange.engage', label: 'Level change', input: { kind: 'none' },
      speech: { patterns: ['engage level change', 'engage flch', 'flch', 'engage f l c h', 'f l c h'] },
    },
    {
      id: 'flightGuidance.localizer.engage', label: 'VOR/LOC', input: { kind: 'none' },
      speech: { patterns: ['engage vor loc', 'engage localizer', 'engage loc', 'loc'] },
    },
    {
      id: 'flightGuidance.approach.engage', label: 'Approach mode', input: { kind: 'none' },
      speech: { patterns: ['engage approach mode', 'engage approach', 'approach', 'engage app', 'app'] },
    },
    {
      id: 'flightGuidance.headingReference.set', label: 'Heading reference',
      input: { kind: 'enum', values: ['hdg', 'trk'] },
      speech: { patterns: ['set heading reference {value}', 'heading reference {value}'] },
    },
    {
      id: 'flightGuidance.verticalReference.set', label: 'Vertical reference',
      input: { kind: 'enum', values: ['vs', 'fpa'] },
      speech: { patterns: ['set vertical reference {value}', 'vertical reference {value}'] },
    },
    {
      id: 'surfaces.flaps.set', label: 'Flap detent',
      input: { kind: 'enum', values: ['up', '1', '5', '15', '20', '25', '30'] },
      speech: { patterns: ['set flaps {value}', 'flaps {value}'] },
    },
    {
      id: 'surfaces.autobrake.set', label: 'Autobrake',
      input: { kind: 'enum', values: ['rto', 'off', 'disarm', '1', '2', 'max'] },
      speech: {
        valueAliases: { 'r t o': 'rto', 'are t o': 'rto', 'our ta': 'rto' },
        patterns: [
          'set autobrake {value}', 'autobrake {value}',
          'set auto brake {value}', 'auto brake {value}',
          'set otto brake {value}', 'otto brake {value}',
        ],
      },
    },
  ]),
});

test('aviation number parser accepts digit sequences, cardinal values, flight levels, and decimals', () => {
  assert.equal(parseAviationNumber('two seven zero'), 270);
  assert.equal(parseAviationNumber('zero niner zero'), 90);
  assert.equal(parseAviationNumber('tree fife zero'), 350);
  assert.equal(parseAviationNumber('one twenty'), 120);
  assert.equal(parseAviationNumber('one twenty five'), 125);
  assert.equal(parseAviationNumber('two fifty'), 250);
  assert.equal(parseAviationNumber('two seventy'), 270);
  assert.equal(parseAviationNumber('1 20'), 120);
  assert.equal(parseAviationNumber('2 50'), 250);
  assert.equal(parseAviationNumber('1 2 5'), 125);
  assert.equal(parseAviationNumber('one hundred twenty'), 120);
  assert.equal(parseAviationNumber('ten thousand five hundred'), 10500);
  assert.equal(parseAviationNumber('one two thousand'), 12000);
  assert.equal(parseAviationNumber('flight level two five zero'), 25000);
  assert.equal(parseAviationNumber('minus one thousand'), -1000);
  assert.equal(parseAviationNumber('point seven eight', { units: 'mach' }), 0.78);
  assert.equal(parseAviationNumber('one twenty degrees', { units: 'degrees' }), 120);
  assert.equal(parseAviationNumber('two fifty knots', { units: 'knots' }), 250);
  assert.equal(parseAviationNumber('one one zero decimal three megahertz', { units: 'megahertz' }), 110.3);
  assert.equal(parseAviationNumber('five thousand feet', { units: 'feet' }), 5000);
  assert.equal(parseAviationNumber('minus five hundred feet per minute', { units: 'feet-per-minute' }), -500);
  assert.equal(parseAviationNumber('fifty percent', { units: 'percent' }), 50);
  assert.equal(parseAviationNumber('seventy five per cent', { units: 'percent' }), 75);
  assert.equal(parseAviationNumber('one twenty feet', { units: 'degrees' }), null);
});

test('ambiguous leading to cannot remove a spoken digit from numeric targets', () => {
  const explicitConnective = { commands: [{
    ...catalogue.commands.altitude,
    speech: { patterns: ['set altitude to {value}'] },
  }] };
  for (const active of [catalogue, explicitConnective]) {
    for (const phrase of [
      'set altitude to zero zero zero',
      'set altitude to one zero zero zero',
      'set altitude to one zero zero zero feet',
      'set altitude to one zero zer',
      'set altitude to one zero nearer',
      "set altitude to one's zero zero",
      'set altitude to one zero zer feet',
    ]) assert.equal(interpretAircraftVoiceCommand(phrase, active).ok, false, phrase);
  }
  for (const phrase of ['set speed to eight zero', 'said altitude to zero zero zero']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, catalogue).ok, false, phrase);
  }
  for (const [phrase, value] of [
    ['set altitude two zero zero zero', 2000],
    ['set altitude to ten thousand', 10000],
    ['set altitude to 10000', 10000],
    ['set heading to zero seven zero', 70],
    ['set heading to two seven zero', 270],
    ['set speed to one eight zero', 180],
    ['set speed to one zero zer', 100],
  ]) assert.deepEqual(interpretAircraftVoiceCommand(phrase, catalogue).input, { value }, phrase);
});

test('interpreter resolves only exact active-catalogue patterns', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('Set heading two seven zero', catalogue), {
    ok: true, transcript: 'set heading two seven zero', commandId: 'flightGuidance.heading.set',
    input: { value: 270 }, label: 'Selected heading',
  });
  assert.equal(interpretAircraftVoiceCommand('could you set heading two seven zero please', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('turn on a random thing', catalogue).reason, 'unmatched');
  assert.deepEqual(interpretAircraftVoiceCommand('heading one twenty', catalogue).input, { value: 120 });
  assert.deepEqual(interpretAircraftVoiceCommand('heading 1 20', catalogue).input, { value: 120 });
  assert.deepEqual(interpretAircraftVoiceCommand('heading one twenty degrees', catalogue).input, { value: 120 });
  assert.deepEqual(interpretAircraftVoiceCommand('set courses two seven zero', catalogue), {
    ok: true,
    transcript: 'set courses two seven zero',
    commandId: 'flightGuidance.course.setBoth',
    input: { value: 270 },
    label: 'Captain + FO course windows',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('set course one two zero', catalogue), {
    ok: true,
    transcript: 'set course one two zero',
    commandId: 'flightGuidance.course.setBoth',
    input: { value: 120 },
    label: 'Captain + FO course windows',
  });
  assert.deepEqual(
    interpretAircraftVoiceCommand('set both course windows three five niner degrees', catalogue).input,
    { value: 359 },
  );
  assert.equal(interpretAircraftVoiceCommand('set courses three six zero', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('set courses two seven zero point five', catalogue).ok, false);
  assert.deepEqual(interpretAircraftVoiceCommand('set nav radios one one zero decimal three', catalogue), {
    ok: true,
    transcript: 'set nav radios one one zero decimal three',
    commandId: 'radios.nav.setBothActive',
    input: { value: 110.3 },
    label: 'NAV 1 + NAV 2 active frequency',
  });
  assert.deepEqual(
    interpretAircraftVoiceCommand('tune nav radios one seventeen decimal niner five megahertz', catalogue).input,
    { value: 117.95 },
  );
  assert.equal(interpretAircraftVoiceCommand('set nav radios one zero seven decimal niner five', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('set nav radios one one zero decimal three two', catalogue).ok, false);
  assert.deepEqual(interpretAircraftVoiceCommand('set cockpit lighting fifty percent', catalogue), {
    ok: true,
    transcript: 'set cockpit lighting fifty percent',
    commandId: 'configuration.lighting.cockpit',
    input: { value: 50 },
    label: 'Cockpit lighting',
  });
  assert.deepEqual(
    interpretAircraftVoiceCommand('set all cockpit lights to seventy five percent', catalogue).input,
    { value: 75 },
  );
  assert.equal(interpretAircraftVoiceCommand('set cockpit lights one hundred one percent', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('set cockpit lights forty point five percent', catalogue).ok, false);
});

test('reported TWO T recognition recovers twenty only in a complete percentage slot', () => {
  for (const suffix of ['', ' percent', ' per cent']) {
    const transcript = `set cockpit lighting two t${suffix}`;
    assert.deepEqual(interpretAircraftVoiceCommand(transcript, catalogue), {
      ok: true, transcript, interpretedTranscript: `set cockpit lighting twenty${suffix}`,
      commandId: 'configuration.lighting.cockpit', input: { value: 20 }, label: 'Cockpit lighting',
    });
  }
  assert.deepEqual(interpretAircraftVoiceCommand('set cockpit lighting to two t percent', catalogue).input, { value: 20 });
  for (const [spoken, expected] of [['two', 2], ['twenty', 20], ['twenty five', 25], ['two zero', 20]]) {
    const result = interpretAircraftVoiceCommand(`set cockpit lighting ${spoken} percent`, catalogue);
    assert.deepEqual(result.input, { value: expected });
    assert.equal(result.interpretedTranscript, undefined, 'valid literal values stay literal');
  }
  for (const phrase of ['two t', 'set cockpit lighting t', 'set cockpit lighting two t five',
    'set cockpit lighting one two t', 'set cockpit lighting minus two t',
    'set cockpit lighting two t feet', 'set heading two t', 'set altitude two t',
    'set nav radios two t', 'flaps two t']) {
    assert.equal(interpretAircraftVoiceCommand(phrase, catalogue).ok, false, phrase);
  }
  const command = catalogue.commands.cockpitLighting;
  for (const input of [{ ...command.input, max: 10 }, { ...command.input, step: 3 }]) {
    assert.equal(interpretAircraftVoiceCommand('set cockpit lighting two t', {
      commands: [{ ...command, input }],
    }).ok, false, 'correction cannot bypass target validation');
  }
  assert.equal(parseAviationNumber('two t', { units: 'percent' }), null,
    'raw number parsing does not reinterpret the transcript outside a matched command');
});

test('interpreter applies only bounded command-word corrections after exact matching fails', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('seth mak zero point eight five', catalogue), {
    ok: true,
    transcript: 'seth mak zero point eight five',
    interpretedTranscript: 'set mach zero point eight five',
    commandId: 'flightGuidance.mach.set',
    input: { value: 0.85 },
    label: 'Selected Mach',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('said heading two seven zero', catalogue), {
    ok: true,
    transcript: 'said heading two seven zero',
    interpretedTranscript: 'set heading two seven zero',
    commandId: 'flightGuidance.heading.set',
    input: { value: 270 },
    label: 'Selected heading',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('SET HEADING TWO EIGHTY ZER', catalogue), {
    ok: true,
    transcript: 'set heading two eighty zer',
    interpretedTranscript: 'set heading two eighty zero',
    commandId: 'flightGuidance.heading.set',
    input: { value: 280 },
    label: 'Selected heading',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('SET HEADING TWO EIGHTY ZER DEGREES', catalogue), {
    ok: true,
    transcript: 'set heading two eighty zer degrees',
    interpretedTranscript: 'set heading two eighty zero degrees',
    commandId: 'flightGuidance.heading.set',
    input: { value: 280 },
    label: 'Selected heading',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('set heading eighty', catalogue).input, { value: 80 });
  assert.deepEqual(interpretAircraftVoiceCommand('said course one two zero', catalogue), {
    ok: true,
    transcript: 'said course one two zero',
    interpretedTranscript: 'set course one two zero',
    commandId: 'flightGuidance.course.setBoth',
    input: { value: 120 },
    label: 'Captain + FO course windows',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('o set heading to one eight zero', catalogue), {
    ok: true,
    transcript: 'o set heading to one eight zero',
    interpretedTranscript: 'set heading one eight zero',
    commandId: 'flightGuidance.heading.set',
    input: { value: 180 },
    label: 'Selected heading',
  });
  assert.deepEqual(interpretAircraftVoiceCommand("SET SPEED TWO ONE'S NEARER", catalogue), {
    ok: true,
    transcript: 'set speed two ones nearer',
    interpretedTranscript: 'set speed two one zero',
    commandId: 'flightGuidance.speed.set',
    input: { value: 210 },
    label: 'Selected speed',
  });
  assert.deepEqual(interpretAircraftVoiceCommand("SET ALTITUDE TWO ONE'S NEARER", catalogue), {
    ok: true,
    transcript: 'set altitude two ones nearer',
    interpretedTranscript: 'set altitude two one zero',
    commandId: 'flightGuidance.altitude.set',
    input: { value: 21000 },
    label: 'Selected altitude',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('SAID ALTITUDE ONE TO ZERO', catalogue), {
    ok: true,
    transcript: 'said altitude one to zero',
    interpretedTranscript: 'set altitude one two zero',
    commandId: 'flightGuidance.altitude.set',
    input: { value: 12000 },
    label: 'Selected altitude',
  });
  assert.deepEqual(interpretAircraftVoiceCommand('SAID ALTITUDE ONE TO ZERO FEET', catalogue), {
    ok: false,
    reason: 'invalid-value',
    transcript: 'said altitude one to zero feet',
    interpretedTranscript: 'set altitude one two zero feet',
  });
  assert.equal(interpretAircraftVoiceCommand('random set heading two seven zero', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('seth random zero point eight five', catalogue).reason, 'unmatched');
});

test('valid numeric and enum values win before any recognition alias', () => {
  for (const [word, value] of [
    ['ten', 10], ['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50],
    ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90],
  ]) {
    assert.deepEqual(
      interpretAircraftVoiceCommand(`set heading ${word}`, catalogue).input,
      { value },
      `${word} must retain its literal numeric meaning`,
    );
  }

  const exactEnumCatalogue = {
    commands: [{
      id: 'test.mode.set',
      label: 'Test mode',
      input: { kind: 'enum', values: ['one', '1'] },
      speech: { patterns: ['mode {value}'] },
    }],
  };
  assert.deepEqual(
    interpretAircraftVoiceCommand('mode one', exactEnumCatalogue).input,
    { value: 'one' },
    'a valid enum value must not be replaced by its fallback alias',
  );

  const exactLiteralCatalogue = {
    commands: [
      {
        id: 'test.literal-said',
        label: 'Literal said phrase',
        input: { kind: 'none' },
        speech: { patterns: ['said heading two seven zero'] },
      },
      catalogue.commands.heading,
    ],
  };
  assert.equal(
    interpretAircraftVoiceCommand('said heading two seven zero', exactLiteralCatalogue).commandId,
    'test.literal-said',
    'an exact catalogue phrase must win before a literal command-word alias',
  );
});

test('interpreter rejects incomplete or invalid corrected values without guessing digits', () => {
  assert.equal(interpretAircraftVoiceCommand('set heading two seven', catalogue).reason, 'unmatched');
  assert.deepEqual(interpretAircraftVoiceCommand('set heading twenty seven', catalogue).input, { value: 27 });
  assert.deepEqual(interpretAircraftVoiceCommand('set heading 27', catalogue).input, { value: 27 });
  assert.equal(interpretAircraftVoiceCommand('seth mak zero point', catalogue).reason, 'invalid-value');
  assert.equal(interpretAircraftVoiceCommand('seth mak zero point nine nine nine', catalogue).reason, 'invalid-value');
  assert.equal(interpretAircraftVoiceCommand('set altitude nearer', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('set altitude two nearer', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('set altitude two nearer one', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('set altitude two hundred nearer', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('set heading zer eight zero', catalogue).reason, 'unmatched');
});

test('numeric aliases preserve signs and decimals included in their wording', () => {
  const rate = 'flightGuidance.verticalSpeed.set';
  const angle = 'flightGuidance.flightPathAngle.set';
  const mach = 'flightGuidance.mach.set';
  const active = { ...fbwA32nxCatalogue, personalAliases: {
    'vertical speed minus {value}': { command: rate, priority: 2 },
    'select rate negative {value}': { command: rate, priority: 1 },
    'fpa minus {value}': { command: angle, priority: 2 },
    'fpa minus point {value}': { command: angle, priority: 2 },
    'fpa minus zero point {value}': { command: angle, priority: 2 },
    'fpa minus three point {value}': { command: angle, priority: 2 },
    'mach point {value}': { command: mach, priority: 1 },
    'target mach decimal {value}': { command: mach, priority: 2 },
  } };
  for (const [text, command, value] of [
    ['vertical speed minus one thousand', rate, -1000],
    ['vertical speed -1500', rate, -1500],
    ['select rate negative five hundred feet per minute', rate, -500],
    ['fpa minus two point five', angle, -2.5],
    ['fpa minus three point two', angle, -3.2],
    ['fpa minus point five', angle, -0.5],
    ['fpa minus zero point five', angle, -0.5],
    ['mach point seven eight', mach, 0.78],
    ['target mach decimal seven eight', mach, 0.78],
    ['mach 0.78', mach, 0.78],
  ]) {
    const match = interpretAircraftVoiceCommand(text, active);
    assert.equal(match.commandId, command, text);
    assert.deepEqual(match.input, { value }, text);
  }
  for (const text of ['vertical speed minus minus one thousand', 'select rate negative seven thousand',
    'mach point', 'mach point point seven eight', 'target mach decimal nine nine nine']) {
    assert.equal(interpretAircraftVoiceCommand(text, active).ok, false, text);
  }
});

test('flight level aliases use the same units as built-in altitude commands', () => {
  const command = 'flightGuidance.altitude.set';
  const active = { ...fbwA32nxCatalogue, personalAliases: {
    'climb to flight level {value}': { command, priority: 1 },
    'descend to flight level {value}': { command, priority: 2 },
    'change flight level to {value}': { command, priority: 2 },
  } };
  for (const [text, value] of [
    ['climb to flight level two hundred', 20000],
    ['climb to flight level two zero zero', 20000],
    ['climb to flight level 200', 20000],
    ['descend to flight level eight zero', 8000],
    ['change flight level to three hundred', 30000],
    ['set altitude 300', 30000],
    ['set altitude three hundred', 300],
    ['set altitude 300 feet', 300],
  ]) {
    const match = interpretAircraftVoiceCommand(text, active);
    assert.equal(match.commandId, command, text);
    assert.deepEqual(match.input, { value }, text);
  }
  assert.equal(interpretAircraftVoiceCommand('climb to flight level five hundred', active).ok, false);
  assert.equal(interpretAircraftVoiceCommand('climb to flight level two hundred', fbwA32nxCatalogue).ok, false);
});

test('interpreter validates typed boolean, enum, altitude, and Mach inputs', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('parking brake set', catalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('parking brake released', catalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('set parking brake', catalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('release parking brake', catalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('arm spoilers', catalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('disarm spoilers', catalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('speed brake armed', catalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('flaps twenty five', catalogue).input, { value: '25' });
  assert.deepEqual(interpretAircraftVoiceCommand('altitude flight level two five zero', catalogue).input, { value: 25000 });
  assert.deepEqual(interpretAircraftVoiceCommand('flight level three five zero', catalogue).input, { value: 35000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set flight level two fifty', catalogue).input, { value: 25000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude one two zero', catalogue).input, { value: 12000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude 150', catalogue).input, { value: 15000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude one fifty', catalogue).input, { value: 15000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude one twenty five', catalogue).input, { value: 12500 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude two eighty zero', catalogue).input, { value: 28000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude three zero zero', catalogue).input, { value: 30000 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude three hundred', catalogue).input, { value: 300 });
  assert.deepEqual(interpretAircraftVoiceCommand('set altitude 300 feet', catalogue).input, { value: 300 });
  assert.equal(interpretAircraftVoiceCommand('set altitude one hundred fifty', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('set altitude 150 feet', catalogue).ok, false);
  assert.deepEqual(interpretAircraftVoiceCommand('mach point seven eight', catalogue).input, { value: 0.78 });
  assert.equal(interpretAircraftVoiceCommand('heading three six zero', catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('altitude one thousand fifty', catalogue).ok, false);
});

test('interpreter routes a no-input aircraft preset through its canonical command', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('set lights for takeoff', catalogue), {
    ok: true,
    transcript: 'set lights for takeoff',
    commandId: 'configuration.lights.takeoff',
    input: {},
    label: 'Takeoff lights',
  });
  assert.equal(interpretAircraftVoiceCommand('set takeoff lights', catalogue).commandId, 'configuration.lights.takeoff');
  assert.equal(interpretAircraftVoiceCommand('set take off lights', catalogue).commandId, 'configuration.lights.takeoff');
  assert.equal(interpretAircraftVoiceCommand('takeoff lights', catalogue).commandId, 'configuration.lights.takeoff');
  assert.equal(
    interpretAircraftVoiceCommand('set lights for a take off', catalogue).commandId,
    'configuration.lights.takeoff',
  );
});

test('interpreter resolves Fenix FCU, managed-mode, throttle, and selector-aware altitude phrases', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('engage autopilot one', fenixCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('disengage autopilot one', fenixCatalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('set speed mode managed', fenixCatalogue).input, { value: 'managed' });
  assert.deepEqual(
    interpretAircraftVoiceCommand('set altitude one two thousand five hundred in hundreds', fenixCatalogue),
    {
      ok: true,
      transcript: 'set altitude one two thousand five hundred in hundreds',
      commandId: 'flightGuidance.altitudeHundred.set',
      input: { value: 12500 },
      label: 'Selected altitude (100-foot mode)',
    },
  );
  assert.equal(
    interpretAircraftVoiceCommand('set altitude one two thousand five hundred in thousands', fenixCatalogue).ok,
    false,
    'the thousand-foot command must reject an off-step target',
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('flight level two five zero in thousands', fenixCatalogue).input,
    { value: 25000 },
  );
  assert.deepEqual(interpretAircraftVoiceCommand('set throttles flex mct', fenixCatalogue).input, { value: 'flex' });
  assert.deepEqual(interpretAircraftVoiceCommand('throttles clb', fenixCatalogue).input, { value: 'climb' });
  assert.deepEqual(interpretAircraftVoiceCommand('nose light take off', fenixCatalogue).input, { value: 'takeoff' });
  assert.equal(
    interpretAircraftVoiceCommand('set altitude one two thousand five hundred', fenixCatalogue).reason,
    'unmatched',
    'Fenix altitude voice must name the live hundred/thousand selector mode',
  );
});

test('interpreter resolves FlyByWire A32NX FCU targets and flight-deck phrases', () => {
  assert.deepEqual(interpretAircraftVoiceCommand('engage ap one', fbwA32nxCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('disengage ap one', fbwA32nxCatalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('engage ap two', fbwA32nxCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('a thrust on', fbwA32nxCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('loc on', fbwA32nxCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('app off', fbwA32nxCatalogue).input, { value: false });
  assert.deepEqual(interpretAircraftVoiceCommand('throttles clb', fbwA32nxCatalogue).input, { value: 'climb' });
  assert.deepEqual(interpretAircraftVoiceCommand('set throttles flex mct', fbwA32nxCatalogue).input, { value: 'flex' });
  assert.deepEqual(interpretAircraftVoiceCommand('arm spoilers', fbwA32nxCatalogue).input, { value: true });
  assert.deepEqual(interpretAircraftVoiceCommand('strobe lights auto', fbwA32nxCatalogue).input, { value: 'auto' });
  assert.deepEqual(interpretAircraftVoiceCommand('nose lights take off', fbwA32nxCatalogue).input, { value: 'takeoff' });
  assert.deepEqual(interpretAircraftVoiceCommand('set speed two five zero', fbwA32nxCatalogue).input, { value: 250 });
  assert.deepEqual(interpretAircraftVoiceCommand('set mach point seven eight', fbwA32nxCatalogue).input, { value: 0.78 });
  assert.deepEqual(interpretAircraftVoiceCommand('set heading two seven zero', fbwA32nxCatalogue).input, { value: 270 });
  assert.deepEqual(interpretAircraftVoiceCommand('flight level two five zero', fbwA32nxCatalogue).input, { value: 25000 });
  assert.deepEqual(interpretAircraftVoiceCommand('vertical speed minus one thousand', fbwA32nxCatalogue).input, { value: -1000 });
  assert.deepEqual(interpretAircraftVoiceCommand('fpa minus two point five', fbwA32nxCatalogue).input, { value: -2.5 });
  assert.deepEqual(interpretAircraftVoiceCommand('heading mode managed', fbwA32nxCatalogue).input, { value: 'managed' });
  assert.equal(interpretAircraftVoiceCommand('disconnect parking brake', catalogue).reason, 'unmatched');
  assert.equal(interpretAircraftVoiceCommand('beacon lights disconnect', catalogue).reason, 'unmatched');
});

test('interpreter resolves PMDG 777 MCP, AFDS, selector, and configuration phrases', () => {
  assert.deepEqual(
    interpretAircraftVoiceCommand('said altitude one to zero', pmdg777Catalogue),
    {
      ok: true,
      transcript: 'said altitude one to zero',
      interpretedTranscript: 'set altitude one two zero',
      commandId: 'flightGuidance.altitude.set',
      input: { value: 12000 },
      label: 'Selected altitude',
    },
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage autopilot left', pmdg777Catalogue).commandId,
    'flightGuidance.autopilot1.engage',
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage autopilot one', pmdg777Catalogue).commandId,
    'flightGuidance.autopilot1.engage',
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage auto pilot left', pmdg777Catalogue).commandId,
    'flightGuidance.autopilot1.engage',
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage right autopilot', pmdg777Catalogue).commandId,
    'flightGuidance.autopilot2.engage',
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage autopilot two', pmdg777Catalogue).commandId,
    'flightGuidance.autopilot2.engage',
  );
  assert.equal(
    interpretAircraftVoiceCommand('engage autopilot', pmdg777Catalogue).reason,
    'unmatched',
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('captain flight director on', pmdg777Catalogue).input,
    { value: true },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('left flight director on', pmdg777Catalogue).input,
    { value: true },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('disarm left autothrottle arm', pmdg777Catalogue).input,
    { value: false },
  );
  assert.equal(interpretAircraftVoiceCommand('lnav', pmdg777Catalogue).commandId, 'flightGuidance.lnav.engage');
  assert.equal(interpretAircraftVoiceCommand('l nav', pmdg777Catalogue).commandId, 'flightGuidance.lnav.engage');
  assert.equal(interpretAircraftVoiceCommand('l n a b', pmdg777Catalogue).commandId, 'flightGuidance.lnav.engage');
  assert.equal(interpretAircraftVoiceCommand('engage vnav', pmdg777Catalogue).commandId, 'flightGuidance.vnav.engage');
  assert.equal(interpretAircraftVoiceCommand('f l c h', pmdg777Catalogue).commandId, 'flightGuidance.flightLevelChange.engage');
  assert.equal(interpretAircraftVoiceCommand('loc', pmdg777Catalogue).commandId, 'flightGuidance.localizer.engage');
  assert.equal(interpretAircraftVoiceCommand('app', pmdg777Catalogue).commandId, 'flightGuidance.approach.engage');
  assert.deepEqual(
    interpretAircraftVoiceCommand('set heading reference trk', pmdg777Catalogue).input,
    { value: 'trk' },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('set heading reference t r k', pmdg777Catalogue).input,
    { value: 'trk' },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('vertical reference fpa', pmdg777Catalogue).input,
    { value: 'fpa' },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('set fpa minus two point five', pmdg777Catalogue).input,
    { value: -2.5 },
  );
  assert.deepEqual(
    interpretAircraftVoiceCommand('set f p a minus two point five', pmdg777Catalogue).input,
    { value: -2.5 },
  );
  assert.deepEqual(interpretAircraftVoiceCommand('flaps twenty', pmdg777Catalogue).input, { value: '20' });
  assert.deepEqual(interpretAircraftVoiceCommand('autobrake one', pmdg777Catalogue).input, { value: '1' });
  assert.deepEqual(interpretAircraftVoiceCommand('set autobrake rto', pmdg777Catalogue).input, { value: 'rto' });
  assert.deepEqual(interpretAircraftVoiceCommand('set autobrake r t o', pmdg777Catalogue).input, { value: 'rto' });
  assert.deepEqual(
    interpretAircraftVoiceCommand('said otto brake our ta', pmdg777Catalogue),
    {
      ok: true,
      transcript: 'said otto brake our ta',
      interpretedTranscript: 'set otto brake our ta',
      commandId: 'surfaces.autobrake.set',
      input: { value: 'rto' },
      label: 'Autobrake',
    },
  );
  assert.equal(interpretAircraftVoiceCommand('flaps ten', pmdg777Catalogue).ok, false);
  assert.equal(interpretAircraftVoiceCommand('fpa minus ten', pmdg777Catalogue).ok, false);
});

test('interpreter fails closed when multiple commands expose the same phrase', () => {
  const ambiguous = {
    commands: [
      ...Object.values(catalogue.commands),
      {
        id: 'other.heading.set',
        label: 'Other heading',
        input: catalogue.commands.heading.input,
        speech: { patterns: ['set heading {value}', 'heading {value}'] },
      },
    ],
  };
  assert.equal(interpretAircraftVoiceCommand('heading two seven zero', ambiguous).reason, 'ambiguous');
  assert.equal(interpretAircraftVoiceCommand('said heading two seven zero', ambiguous).reason, 'ambiguous');
});

test('incomplete literal commands get bounded retry guidance without guessing', () => {
  assert.equal(
    incompleteVoiceCommandPrompt('engage autopilot', pmdg777Catalogue),
    'Finish with “one”, “left”, “two”, or “right”.',
  );
  assert.equal(incompleteVoiceCommandPrompt('engage', pmdg777Catalogue), '');
  assert.equal(incompleteVoiceCommandPrompt('engage autopilot one', pmdg777Catalogue), '');
  assert.equal(incompleteVoiceCommandPrompt('set heading two eight', catalogue), '');
  assert.equal(incompleteVoiceCommandPrompt('unrelated speech', pmdg777Catalogue), '');
});
