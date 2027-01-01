const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');
const loader = require(runtime('aircraft/profiles/aircraft-profile-loader.js'));
const {
  buildAircraftControlCapabilities, buildAircraftSpecificCapabilities, buildPanelDesignCatalogue,
  executeAircraftCommand, resolveAircraftCommand, resolveAircraftControl,
} = require(runtime('aircraft/control/aircraft-control-service.js'));

const msfsCapabilities = {
  simulator: 'msfs',
  actionTypes: ['aircraft-integration', 'key-event', 'simvar', 'lvar', 'input-event'],
  integrationTransports: ['sdk', 'simconnect-sequence', 'lvar', 'mobiflight-calculator', 'input-event'],
};
const xp = { simulator: 'xplane', actionTypes: ['command', 'dataref', 'aircraft-integration'],
  integrationTransports: ['xplane-command', 'xplane-dataref'] };
const liveState = { simconnectConnected: true, inMenu: false };

const gearVoiceProfiles = new Set([
  'pmdg-737', 'pmdg-737-600', 'pmdg-737-700', 'pmdg-737-900',
  'pmdg-777', 'pmdg-777-200er', 'pmdg-777-200lr', 'pmdg-777f',
  'fenix-a319', 'fenix-a320', 'fenix-a321', 'fbw-a32nx',
  'inibuilds-a350-900', 'inibuilds-a350-1000', 'tfdi-md-11', 'inibuilds-a380-800-rr',
]);

// Explicit coverage expectations prevent a missing binding from passing merely
// because the command disappeared from the advertised catalogue.
const takeoffLightsProfiles = new Set([
  'generic', 'widebody-base', 'ga-base', 'regional-jet', 'turboprop-base', 'synaptic-a220',
  'fbw-a32nx', 'fbw-a380x', 'fenix-a319', 'fenix-a320', 'fenix-a321',
  'pmdg-737', 'pmdg-737-600', 'pmdg-737-700', 'pmdg-737-900',
  'pmdg-777', 'pmdg-777-200er', 'pmdg-777-200lr', 'pmdg-777f',
  'inibuilds-a350-900', 'inibuilds-a350-1000',
  'inibuilds-a380-800-rr',
  'tfdi-md-11',
  'microsoft-737-max-8', 'inibuilds-a320neo-v2', 'inibuilds-a321lr', 'inibuilds-tristar',
]);

test('default preset grids keep mapped controls offline without advertising unmapped procedures', async () => {
  const { createDefaultSystemPanels } = await import('../../frontend/src/aircraft/panels/panel-layout.js');
  function presets(descriptors) {
    const catalogue = Object.fromEntries(descriptors.map(command => [command.id, command]));
    const { systems } = createDefaultSystemPanels(id => catalogue[id], null, catalogue);
    return systems.find(panel => panel.defaultPanelKey === 'presets')?.commandIds || [];
  }
  for (const { qualifiedId, simulator, abstract } of loader.listProfiles()) {
    if (abstract) continue;
    const profile = loader.loadProfile(qualifiedId);
    const expected = presets(buildPanelDesignCatalogue(profile).commands);
    const capabilities = { simulator, actionTypes: [], integrationTransports: [] };
    const { inventory } = buildAircraftControlCapabilities(profile, { capabilities }).aircraftCommands;
    assert.deepEqual(presets(inventory), expected, qualifiedId);
  }
});

test('live aircraft state follows transport loss and recovery without a profile change', () => {
  for (const [key, connected] of [['bundled/msfs/fenix-a320', msfsCapabilities], ['bundled/xplane/zibo-737-800', xp]]) {
    const profile = loader.loadProfile(key);
    const offline = { simulator: connected.simulator, actionTypes: [], integrationTransports: [] };
    const read = capabilities => {
      const options = { capabilities, profileRevision: 7 };
      const state = buildAircraftSpecificCapabilities(profile, options);
      const full = buildAircraftControlCapabilities(profile, options);
      assert.deepEqual(state, { actions: full.aircraftSpecific, dependencies: full.aircraftSpecificDependencies }, key);
      return state;
    };
    const ready = read(connected);
    assert.ok(Object.values(ready.actions).some(Boolean), key);
    const lost = read(offline);
    assert.equal(Object.values(lost.actions).some(Boolean), false, key);
    if (connected === msfsCapabilities) assert.equal(lost.dependencies.mobiflightEventModule.connected, false);
    assert.deepEqual(read(connected), ready, key);
  }
});

test('Panel Studio and connected devices agree on complete radio pairs for each supported aircraft', async () => {
  const { defaultAircraftIntegrationRegistry: registry } = require(runtime('aircraft/integration-engine/index.js'));
  const { createDefaultSystemPanels, isGridCommand } = await import('../../frontend/src/aircraft/panels/panel-layout.js');
  for (const [capabilities, names, pairs] of [
    [msfsCapabilities, ['pmdg-737', 'pmdg-777', 'fenix-a319', 'fenix-a320', 'fenix-a321',
      'inibuilds-a350-900', 'inibuilds-a350-1000'], ['com', 'nav']],
    [msfsCapabilities, ['fbw-a32nx', 'inibuilds-a380-800-rr'], ['com']],
    [msfsCapabilities, ['pmdg-737-600', 'pmdg-737-700', 'pmdg-737-900'], ['nav']],
    [msfsCapabilities, ['tfdi-md-11', 'pmdg-777-200lr', 'pmdg-777-200er', 'pmdg-777f'], []],
    [xp, ['laminar-737-800', 'zibo-737-800'], ['com', 'nav']],
    [xp, ['laminar-a330-300', 'toliss-a320-family'], ['com']],
  ]) for (const name of names) {
    const profileKey = 'bundled/' + capabilities.simulator + '/' + name;
    const profile = loader.loadProfile(profileKey);
    assert.equal(profile._profileKey, profileKey);
    const live = buildAircraftControlCapabilities(profile, { capabilities }).aircraftCommands;
    const expected = pairs.flatMap(pair => [pair + '1', pair + '2']);
    for (const catalogue of [buildPanelDesignCatalogue(profile), live]) {
      const commands = new Map(catalogue.commands.map(command => [command.id, command]));
      const { systems } = createDefaultSystemPanels(id => isGridCommand(commands.get(id)) ? commands.get(id) : null);
      const radios = systems.find(panel => panel.defaultPanelKey === 'radios');
      const ids = radios?.commandIds || [];
      assert.deepEqual(ids.filter(id => id.endsWith('.swap')).map(id => id.split('.')[1]), expected, name);
      for (const receiver of expected) {
        const stepped = name.startsWith('pmdg-737') && receiver.startsWith('nav');
        for (const op of stepped ? ['mhzUp', 'mhzDown', 'khzUp', 'khzDown'] : ['setStandby']) {
          assert.ok(ids.includes('radios.' + receiver + '.' + op), name + ' ' + receiver);
        }
        const simulator = capabilities === msfsCapabilities && pairs.length === 2 && !stepped;
        assert.equal(!!commands.get('radios.' + receiver + '.swap').msfsRadio, simulator, name);
      }
    }
    if (capabilities !== msfsCapabilities) continue;
    const adapterId = profile.integration.aircraftSpecific.adapter;
    for (const index of [1, 2]) {
      const id = 'radios.com' + index + '.setStandby';
      const route = registry.resolveAction({ profileKey, adapterId, actionId: id })?.routes[0];
      assert.equal(route?.comRadio?.index, pairs.includes('com') ? index : undefined, name);
      if (!route) continue;
      assert.equal(route.operations[0].name, index === 1 ? 'COM_STBY_RADIO_SET_HZ' : 'COM2_STBY_RADIO_SET_HZ');
      assert.equal(route.readback.fieldId, 'radios.com' + index + '.standbyMhz');
    }
  }
});

function candidateValues(input) {
  if (input.kind === 'none') return [undefined];
  if (input.kind === 'boolean') return [false, true];
  if (input.kind === 'enum') return input.values;
  return [...new Set([input.min, input.max, +(input.min + input.step).toFixed(8), 0, 100, 1000])]
    .filter(value => value >= input.min && value <= input.max
      && Math.abs((value - input.min) / input.step - Math.round((value - input.min) / input.step)) < 1e-7);
}

function spokenValue(pattern, input, value) {
  let spoken = typeof value === 'boolean' ? value ? 'on' : 'off' : String(value);
  spoken = spoken.padStart(input.units === 'squawk' ? 4 : input.minimumSpokenDigits ?? 0, '0');
  if (input.units === 'feet') {
    if (pattern.includes('flight level')) {
      if (value % 100) return null;
      spoken = String(value / 100);
    } else spoken += ' feet';
  }
  return pattern.replace('{value}', spoken);
}

test('a saved beacon switch and voice resolve the same Fenix actions and indication', async () => {
  const { parsePanelContents, parsePanelJson } = require('../../shared/aircraft-panel.js');
  const { interpretAircraftVoiceCommand } = await import('../../frontend/src/voice/command-interpreter.js');
  const panel = parsePanelContents(parsePanelJson('{"name":"Overhead","commandIds":["lights.beacon.set"]}'));
  const [commandId] = panel.commandIds;
  for (const variant of ['fenix-a319', 'fenix-a320', 'fenix-a321']) {
    const profile = loader.loadProfile(`bundled/msfs/${variant}`);
    const options = { profile, capabilities: msfsCapabilities, profileRevision: 1 };
    const catalogue = buildAircraftControlCapabilities(profile, options).aircraftCommands;
    assert.deepEqual(catalogue.commands.find(command => command.id === commandId).indication.fields, ['lights.beacon']);
    for (const [name, value] of [['off', false], ['on', true]]) {
      const intent = interpretAircraftVoiceCommand(`beacon lights ${name}`, catalogue);
      const request = { commandId, input: { value } };
      assert.deepEqual({ commandId: intent.commandId, input: intent.input }, request);
      const resolved = resolveAircraftCommand(request, options);
      assert.equal(resolved.controlRequest.actionId, `lights.beacon.${name}`, variant);
      assert.equal(resolved.action.verification, 'untested');
    }
  }
});

test('whole flight path angles work without relaxing heading or course digit checks', async () => {
  const { interpretAircraftVoiceCommand: interpret } = await import('../../frontend/src/voice/command-interpreter.js');
  const angle = 'flightGuidance.flightPathAngle.set';
  for (const id of ['fbw-a32nx', 'fenix-a320', 'pmdg-777']) {
    const profile = loader.loadProfile(`bundled/msfs/${id}`);
    const options = { profile, capabilities: msfsCapabilities, profileRevision: 1 };
    const catalogue = buildAircraftControlCapabilities(profile, options).aircraftCommands;
    catalogue.personalAliases = { 'select angle {value}': { command: angle, priority: 1 } };
    for (const [text, value] of [
      ['fpa minus three', -3], ['set flight path angle -3', -3], ['fpa zero', 0],
      ['select angle negative three degrees', -3], ['fpa minus three point two', -3.2],
    ]) {
      const match = interpret(text, catalogue);
      assert.equal(match.commandId, angle, `${id}: ${text}`);
      assert.deepEqual(match.input, { value });
      assert.equal(resolveAircraftCommand(match, options).ok, true, text);
    }
    assert.equal(interpret('fpa minus ten', catalogue).ok, false);
  }

  const profile = loader.loadProfile('bundled/msfs/pmdg-737');
  const catalogue = buildAircraftControlCapabilities(profile, { capabilities: msfsCapabilities }).aircraftCommands;
  for (const [prefix, command] of [
    ['set heading', 'flightGuidance.heading.set'], ['set courses', 'flightGuidance.course.setBoth'],
    ['captain course', 'flightGuidance.course.captain'], ['first officer course', 'flightGuidance.course.firstOfficer'],
  ]) {
    catalogue.personalAliases = { 'dial target {value}': { command, priority: 2 } };
    for (const phrase of [prefix, 'dial target']) {
      assert.equal(interpret(phrase + ' two seven', catalogue).ok, false, prefix);
      const match = interpret(phrase + ' two seven zero', catalogue);
      assert.equal(match.commandId, command, prefix);
      assert.deepEqual(match.input, { value: 270 });
    }
  }
});

test('A32NX personal brightness phrases take precedence over the built-in speech correction', async () => {
  const { interpretAircraftVoiceCommand } = await import('../../frontend/src/voice/command-interpreter.js');
  const profile = loader.loadProfile('bundled/msfs/fbw-a32nx');
  const options = { profile, capabilities: msfsCapabilities, profileRevision: 1 };
  const catalogue = buildAircraftControlCapabilities(profile, options).aircraftCommands;
  const phrase = 'panel lights to {value}';
  const all = 'configuration.lighting.all';
  const panel = 'configuration.lighting.cockpit';
  const interpret = (text, personalAliases) => interpretAircraftVoiceCommand(text, { ...catalogue, personalAliases });
  for (const priority of [1, 2]) {
    const aliases = { [phrase]: { command: all, priority }, 'panel lights back to full': { command: all, value: 100, priority } };
    for (const [text, value] of [['panel lights to fifty', 50], ['panel lights back to full', 100]]) {
      const intent = interpret(text, aliases);
      assert.equal(intent.commandId, all);
      assert.deepEqual(intent.input, { value });
      assert.equal(resolveAircraftCommand(intent, options).ok, true);
    }
    assert.equal(interpret('panel lights fifty', aliases).commandId, panel);
    assert.equal(interpret('panel lights to fifty', { [phrase]: { command: null, priority } }).reason, 'unavailable');
  }
  assert.equal(interpret('panel lights to fifty').commandId, panel);
});

test('an A32NX QNH override with incompatible units cannot fall through to a different altimeter', async () => {
  const { interpretAircraftVoiceCommand } = await import('../../frontend/src/voice/command-interpreter.js');
  const profile = loader.loadProfile('bundled/msfs/fbw-a32nx');
  const { aircraftCommands } = buildAircraftControlCapabilities(profile, { capabilities: msfsCapabilities });
  const command = 'baro.firstOfficer.qnhHpa';
  const personalAliases = { 'captain qnh {value}': { command, priority: 2 } };
  const match = text => interpretAircraftVoiceCommand(text, { ...aircraftCommands, personalAliases });
  assert.equal(match('captain qnh 1013 hpa').commandId, command);
  assert.equal(match('captain q n h 1013 hpa').commandId, command);
  for (const text of ['captain qnh to 1013', 'captain q n h to 1013', 'uh captain qnh to 1013']) {
    assert.equal(match(text).commandId, 'baro.captain.qnhHpa', text);
  }
  assert.equal(match('captain q n h to 29.92 inches').commandId, 'baro.captain.qnhInHg');
  assert.equal(match('captain qnh 29.92 inches').reason, 'invalid-value');
  assert.equal(interpretAircraftVoiceCommand('captain qnh 29.92 inches', aircraftCommands).commandId, 'baro.captain.qnhInHg');
});

test('Synaptic A220 exposes six absolute flap positions through the catalogue and voice', async () => {
  const { interpretAircraftVoiceCommand } = await import('../../frontend/src/voice/command-interpreter.js');
  const { flapResultText } = await import('../../frontend/src/aircraft/controls/command-result-presentation.js');
  const profile = loader.loadProfile('bundled/msfs/synaptic-a220');
  const capabilities = { simulator: 'msfs', actionTypes: ['key-event'] };
  const options = { profile, profileRevision: 1, capabilities };
  const catalogue = buildAircraftControlCapabilities(profile, options).aircraftCommands;
  const positions = ['up', '1', '2', '3', '4', '5'];
  assert.deepEqual(catalogue.commands.find(command => command.id === 'surfaces.flaps.set').input.values, positions);

  const writes = [];
  const provider = {
    aircraftControlCapabilities: capabilities,
    async executeAircraftControlAction(action) { writes.push(action); return { ok: true }; },
  };
  for (const [index, spoken] of ['up', 'one', 'two', 'three', 'four', 'five'].entries()) {
    const intent = interpretAircraftVoiceCommand(`set flaps ${spoken}`, catalogue);
    assert.equal(intent.commandId, 'surfaces.flaps.set', spoken);
    assert.deepEqual(intent.input, { value: positions[index] });
    const result = await executeAircraftCommand(provider, intent, options);
    assert.equal(result.ok, true);
    assert.equal(writes.length, index + 1, 'one absolute write per selection');
    assert.equal(writes[index].name, 'FLAPS_SET');
    assert.equal(writes[index].value, Math.round(index * 16383 / 5));
    assert.equal(flapResultText(result, intent).outcome, 'sent', 'delivery alone cannot confirm cockpit motion');
  }
  assert.equal(interpretAircraftVoiceCommand('set flaps ten', catalogue).ok, false);
  assert.equal(resolveAircraftControl({ control: 'flaps', operation: 'set', value: 6 }, options).ok, false);
  const heading = resolveAircraftCommand({ commandId: 'flightGuidance.heading.set', input: { value: 275 } }, options);
  assert.equal(heading.action.name, 'HEADING_BUG_SET');
  assert.equal(heading.action.value, 275);
});

// Exercise the contract between bundled profiles, backend resolution and the
// frontend interpreter. This intentionally does not simulate cockpit readback.
for (const entry of loader.listProfiles()) {
  const profileKey = `bundled/${entry.simulator}/${entry.id}`;
  test(`${profileKey}: advertised commands, voice values and lifecycle gates agree`, async (t) => {
    const [{ interpretAircraftVoiceCommand: interpret }, { parseComRadioFrequency },
      { parseNavRadioFrequency }, { parseSquawk }] = await Promise.all([
      import('../../frontend/src/voice/command-interpreter.js'),
      import('../../frontend/src/aircraft/avionics/com-radio.js'),
      import('../../frontend/src/aircraft/avionics/nav-radio.js'),
      import('../../frontend/src/aircraft/avionics/transponder.js'),
    ]);
    const profile = loader.loadProfile(profileKey);
    assert.equal(profile._profileKey, profileKey);
    const options = {
      profile, profileRevision: 7,
      capabilities: entry.simulator === 'msfs' ? msfsCapabilities
        : { simulator: 'xplane', actionTypes: [], integrationTransports: [] },
    };
    const catalogue = buildAircraftControlCapabilities(profile, options).aircraftCommands;
    assert.ok(catalogue.configurationId, `${profileKey}: the desktop needs a configuration ID to route catalogue commands`);
    for (const question of ['are spoilers armed', 'what is selected altitude', 'what are the flaps', 'what is the squawk',
      'com one active', 'what is captain qnh', 'is captain on standard pressure', 'captain minimums', 'what is autobrake']) {
      assert.equal(interpret(question, catalogue).ok, false, `${profileKey}: retired question must not operate a control: ${question}`);
    }
    for (const command of catalogue.commands) {
      for (const pattern of command.speech?.patterns || []) {
        if (pattern.startsWith('set ') && pattern.includes('{value}')) {
          assert.ok(command.speech.patterns.includes(pattern.slice(4)), `${command.id}: SET is optional with an explicit value`);
        }
      }
    }
    for (const [commandId, names] of [
      ['lights.runwayTurnoff.set', ['turnoff', 'turn off', 'runway']],
      ['lights.turnoffLeft.set', ['left turnoff', 'left turn off']],
      ['lights.turnoffRight.set', ['right turnoff', 'right turn off']],
    ]) {
      const supported = catalogue.commands.some(command => command.id === commandId);
      for (const name of names) for (const state of ['on', 'off']) {
        for (const phrase of [`${name} lights ${state}`, `set ${name} lights ${state}`, `${name} light ${state}`]) {
          const match = interpret(phrase, catalogue);
          assert.equal(match.ok, supported, `${profileKey}: ${phrase} coverage`);
          if (supported) {
            assert.equal(match.commandId, commandId, phrase);
            assert.deepEqual(match.input, { value: state === 'on' });
            assert.equal(resolveAircraftCommand(match, options).ok, true);
          }
        }
      }
    }
    for (const phrase of ['runway lights', 'turnoff lights', 'set runway lights', 'set turnoff lights',
      'cockpit lighting', 'cockpit lights', 'panel lights', 'displays', 'screens',
      'do not runway lights on', 'runway lights on and taxi lights off']) {
      assert.equal(interpret(phrase, catalogue).ok, false, `${profileKey}: incomplete/compound ${phrase}`);
    }
    const shortLighting = interpret('cockpit lights two t percent', catalogue);
    assert.equal(shortLighting.ok, catalogue.commands.some(command => command.id === 'configuration.lighting.cockpit'));
    if (shortLighting.ok) assert.deepEqual(shortLighting.input, { value: 20 }, 'short form retains the bounded percentage correction');
    if (entry.simulator === 'msfs' && gearVoiceProfiles.has(entry.id)) {
      const gear = catalogue.commands.find(command => command.id === 'surfaces.gear.set');
      assert.ok(gear, `${profileKey}: declared gear voice support must not disappear`);
      assert.deepEqual(gear.input, { kind: 'enum', values: ['up', 'down'] });
      for (const value of ['up', 'down']) for (const phrase of [`gear ${value}`, `landing gear ${value}`]) {
        const voice = interpret(phrase, catalogue);
        assert.equal(voice.ok, true, `${profileKey}: ${phrase}`);
        assert.equal(voice.commandId, gear.id);
        assert.deepEqual(voice.input, { value });
        assert.equal(resolveAircraftCommand(voice, options).ok, true);
      }
      for (const phrase of ['gear', 'gear toggle', 'gear maybe up', 'do not gear up', 'gear up and gear down']) {
        assert.equal(interpret(phrase, catalogue).ok, false, `${profileKey}: ${phrase}`);
      }
    }
    if (['inibuilds-a320neo-v2', 'inibuilds-a321lr'].includes(entry.id)) {
      for (const target of ['speed', 'heading', 'altitude', 'verticalSpeed']) {
        assert.ok(catalogue.commands.some(command => command.id === `flightGuidance.${target}.set`),
          `${profileKey}: native ${target} must remain available to page and voice`);
      }
      const altitude = catalogue.commands.find(command => command.id === 'flightGuidance.altitude.set');
      assert.deepEqual(altitude.input, { kind: 'number', min: 100, max: 49000, step: 100, units: 'feet' });
      assert.equal(interpret('set altitude one hundred feet', catalogue).ok, true);
      assert.equal(resolveAircraftCommand({ commandId: altitude.id, input: { value: 0 } }, options).ok, false,
        'voice/library bounds must reject the unsupported zero-foot native target');
    }
    const mainLights = entry.simulator === 'msfs' && (takeoffLightsProfiles.has(entry.id)
      || ['headwind-a330', 'inibuilds-a380-800-rr', 'tfdi-md-11', 'asobo-787', 'workingtitle-747-8'].includes(entry.id));
    // The A330 has a strobe switch and an individual landing circuit only.
    const hasStrobe = mainLights || profileKey === 'bundled/msfs/inibuilds-a330';
    const strobeMode = ['fenix-a319', 'fenix-a320', 'fenix-a321', 'fbw-a32nx', 'headwind-a330',
      'inibuilds-a350-900', 'inibuilds-a350-1000', 'inibuilds-a380-800-rr'].includes(entry.id);
    for (const state of ['on', 'off']) {
      for (const phrase of [`set strobe lights ${state}`, `set strobe light ${state}`,
        `strobe lights ${state}`, `turn ${state} strobe lights`, `switch strobe lights ${state}`]) {
        const voice = interpret(phrase, catalogue);
        assert.equal(voice.ok, hasStrobe, `${profileKey}: ${phrase}`);
        if (hasStrobe) {
          const commandId = strobeMode ? 'lights.strobeMode.set' : 'lights.strobe.set';
          const input = { value: strobeMode ? state : state === 'on' };
          assert.equal(voice.commandId, commandId, `${profileKey}: ${phrase} route`);
          assert.deepEqual(voice.input, input);
          assert.equal(resolveAircraftCommand({ commandId, input }, options).ok, true);
        }
      }
    }
    assert.equal(interpret('set strobe lights auto', catalogue).ok, strobeMode, `${profileKey}: strobe AUTO coverage`);
    for (const phrase of ['set strobe lights', 'strobe lights maybe on', 'do not set strobe lights off',
      'set strobe lights on and start apu']) assert.equal(interpret(phrase, catalogue).ok, false, phrase);
    const supportsApuStart = entry.simulator === 'msfs' &&
      /^(?:pmdg-(?:737|777)(?:-.+|f)?|fenix-a3(?:19|20|21)|fbw-a(?:32nx|380x)|inibuilds-a350-(?:900|1000)|inibuilds-a380-800-rr)$/.test(entry.id);
    for (const phrase of ['start apu', 'start the A P U', 'start auxiliary power unit']) {
      const voice = interpret(phrase, catalogue);
      assert.equal(voice.ok, supportsApuStart, `${profileKey}: ${phrase}`);
      if (supportsApuStart) {
        assert.equal(voice.commandId, 'configuration.apu.start');
        assert.deepEqual(voice.input, {});
        assert.equal(resolveAircraftCommand({ commandId: voice.commandId, input: voice.input }, options).ok, true);
      }
    }
    const turnoffLights = entry.simulator === 'msfs'
      && /^(?:pmdg-(?:737|777)(?:-.+|f)?|fenix-a3(?:19|20|21)|fbw-a(?:32nx|380x)|headwind-a330|inibuilds-a380-800-rr|tfdi-md-11)$/.test(entry.id);
    for (const [target, names] of [['landing', ['landing']], ['taxi', ['taxi']],
      ['runwayTurnoff', ['runway turnoff', 'runway turn off']]]) {
      const available = target === 'runwayTurnoff' ? turnoffLights : mainLights;
      for (const name of names) for (const [phrase, value] of [[`set ${name} lights`, true],
        [`${name} lights on`, true], [`set ${name} lights off`, false], [`turn off ${name} lights`, false]]) {
        const voice = interpret(phrase, catalogue);
        assert.equal(voice.ok, available, `${profileKey}: ${phrase}`);
        const resolved = resolveAircraftCommand({ commandId: `lights.${target}.set`, input: { value } }, options);
        assert.equal(resolved.ok, available, `${profileKey}: individual ${target} coverage`);
        if (available) { assert.equal(voice.commandId, `lights.${target}.set`); assert.deepEqual(voice.input, { value }); }
      }
    }
    for (const phrase of ['landing', 'set landing', 'runway turn off', 'taxi lights almost off',
      "don't let's hit it", "let's hit it off", "let's hit it then gear up", 'hit it']) {
      assert.equal(interpret(phrase, catalogue).ok, false, phrase);
    }
    const supportsBrightness = /^(?:pmdg-(?:737|777)(?:-.+|f)?|fenix-a3(?:19|20|21)|fbw-a(?:32nx|380x)|headwind-a330|inibuilds-a350-(?:900|1000))$/.test(entry.id)
      && entry.simulator === 'msfs';
    for (const [target, phrases] of [
      ['cockpit', ['set cockpit lighting fifty percent', 'cockpit lighting fifty percent', 'cockpit lights fifty']],
      ['all', ['set all cockpit lights fifty percent', 'set all cockpit lighting fifty percent', 'all cockpit lights fifty']],
      ['flood', ['set flood lights fifty percent', 'set flood lighting fifty percent', 'flood lights fifty']],
      ['displays', ['set display brightness fifty percent', 'set all screens fifty percent',
        'set all PFDs fifty percent', 'set all pee eff dees fifty percent', 'set p f d brightness fifty percent',
        'display brightness fifty percent', 'displays fifty', 'screens fifty percent']],
    ]) {
      const supported = supportsBrightness && (target !== 'flood' || !entry.id.startsWith('pmdg-'));
      for (const phrase of phrases) {
        const voice = interpret(phrase, catalogue);
        assert.equal(voice.ok, supported, `${profileKey}: ${phrase} coverage`);
        assert.equal(resolveAircraftCommand({ commandId: `configuration.lighting.${target}`, input: { value: 50 } }, options).ok,
          supported, `${profileKey}: brightness route coverage`);
        if (supported) {
          assert.equal(voice.commandId, `configuration.lighting.${target}`);
          assert.deepEqual(voice.input, { value: 50 });
          const descriptor = catalogue.commands.find(command => command.id === voice.commandId);
          if (entry.id.startsWith('inibuilds-a350-')) assert.equal(descriptor.brightnessFields.length, ({ cockpit: 3, flood: 8, displays: 4, all: 11 })[target]);
          else assert.ok(descriptor.brightnessFields.length >= 2);
        }
      }
    }
    for (const phrase of ['set all pee eff fifty percent', 'set all screens one hundred one percent',
      'set display brightness minus five percent']) assert.equal(interpret(phrase, catalogue).ok, false, phrase);
    for (const phrase of ['set panel backlighting fifty percent', 'set panel lighting fifty percent', 'set panel lights fifty percent',
      'panel backlighting fifty percent', 'panel lighting fifty', 'panel lights fifty']) {
      const voice = interpret(phrase, catalogue);
      assert.equal(voice.ok, supportsBrightness && !entry.id.startsWith('pmdg-'), `${profileKey}: ${phrase}`);
      if (voice.ok) assert.equal(voice.commandId, 'configuration.lighting.cockpit');
    }
    const supportsTakeoffLights = entry.simulator === 'msfs' && takeoffLightsProfiles.has(entry.id);
    for (const phrase of ['set takeoff lights', 'set take off lights', 'set lights for takeoff',
      "Let's hit it", 'Let’s hit it!', 'lets hit it']) {
      const voice = interpret(phrase, catalogue);
      assert.equal(voice.ok, supportsTakeoffLights, `${profileKey}: ${phrase} coverage`);
      const resolved = resolveAircraftCommand(voice.ok
        ? { commandId: voice.commandId, input: voice.input }
        : { commandId: 'configuration.lights.takeoff', input: {} }, options);
      assert.equal(resolved.ok, supportsTakeoffLights, `${profileKey}: direct preset coverage`);
      if (supportsTakeoffLights) {
        assert.equal(voice.commandId, 'configuration.lights.takeoff');
        assert.deepEqual(voice.input, {});
        assert.ok(resolved.stepCount >= 3);
      }
    }
    assert.equal(catalogue.inventory.find(command => command.id === 'configuration.lights.takeoff')?.supported,
      supportsTakeoffLights, `${profileKey}: inventory preserves declared presets`);
    // The other phase presets are composed from the same reviewed light actions,
    // so they are available exactly where the takeoff preset is.
    for (const [preset, phrase, minimumSteps] of [
      ['afterTakeoff', 'set lights after takeoff', 2],
      ['landing', 'set lights for landing', 3],
      ['afterLanding', 'set lights after landing', 3],
    ]) {
      const voice = interpret(phrase, catalogue);
      assert.equal(voice.ok, supportsTakeoffLights, `${profileKey}: ${phrase} coverage`);
      const resolved = resolveAircraftCommand({ commandId: `configuration.lights.${preset}`, input: {} }, options);
      assert.equal(resolved.ok, supportsTakeoffLights, `${profileKey}: ${preset} preset coverage`);
      if (supportsTakeoffLights) {
        assert.equal(voice.commandId, `configuration.lights.${preset}`);
        assert.ok(resolved.stepCount >= minimumSteps, `${profileKey}: ${preset} steps`);
      }
      assert.equal(catalogue.inventory.find(command => command.id === `configuration.lights.${preset}`)?.supported,
        supportsTakeoffLights, `${profileKey}: ${preset} inventory`);
    }
    const supportsStd = ['fbw-a32nx', 'fbw-a380x', 'fenix-a319', 'fenix-a320', 'fenix-a321'].includes(entry.id);
    for (const [phrase, target] of [['set baro standard', 'both'], ['set captain baro standard', 'captain'],
      ['set first officer baro standard', 'firstOfficer']]) {
      const voice = interpret(phrase, catalogue);
      assert.equal(voice.ok, supportsStd, `${profileKey}: ${phrase} coverage`);
      if (supportsStd) {
        assert.equal(voice.commandId, `baro.${target}.std`);
        assert.deepEqual(voice.input, {});
        assert.equal(resolveAircraftCommand({ commandId: voice.commandId, input: voice.input }, options).ok, true);
      }
    }
    if (/^(?:pmdg-(?:737|777)|fenix-a3(?:19|20|21)$|fbw-a(?:32nx|380x)$)/.test(entry.id)) {
      for (const target of ['speed', 'mach', 'heading', 'altitude', 'verticalSpeed']) {
        assert.ok(catalogue.commands.some(command => command.id === `flightGuidance.${target}.set`),
          `${entry.id} must expose the main ${target} target to both page and voice`);
      }
      const { submitMcpDraft } = await import('../../frontend/src/vue/components/aircraft-specific/mcp-input.js');
      for (const [target, value, phrase] of [
        ['speed', 250, 'set speed two five zero'],
        ['mach', 0.78, 'set mach decimal seven eight'],
        ['heading', 270, 'set heading two seven zero'],
        ['altitude', 12000, 'set altitude twelve thousand feet'],
        ['verticalSpeed', -1800, 'set vertical speed minus one thousand eight hundred'],
      ]) {
        const commandId = `flightGuidance.${target}.set`;
        const voice = interpret(phrase, catalogue);
        assert.equal(voice.ok, true, `${entry.id}: ${phrase}`);
        assert.equal(voice.commandId, commandId);
        assert.deepEqual(voice.input, { value });
        const descriptor = catalogue.commands.find(command => command.id === commandId);
        let page;
        submitMcpDraft({ config: { ...descriptor.input, commandId }, disabled: false,
          rawValue: String(value), groupId: target,
          requestCommand: (id, _group, input) => { page = { commandId: id, input }; return true; } });
        assert.deepEqual(page, { commandId: voice.commandId, input: voice.input });
        assert.equal(resolveAircraftCommand(page, options).ok, true);
      }
    }
    if (entry.simulator === 'xplane') assert.equal(catalogue.commands.length, 0, 'the read-only provider advertises no writes');
    let requestCount = 0, phraseCount = 0;
    for (const [phrase, alias] of Object.entries(catalogue.personalAliases || {})) {
      const spoken = phrase.replace('{value}', 'ten');
      const voice = interpret(spoken, catalogue);
      assert.equal(voice.commandId, alias.command, `${profileKey}: ${spoken}`);
      assert.deepEqual(voice.input, { value: alias.value ?? 10 }, spoken);
      assert.equal(resolveAircraftCommand(voice, options).ok, true, spoken);
      phraseCount++;
    }
    for (const command of catalogue.commands) {
      const input = command.input;
      const values = candidateValues(input).filter(value => {
        if (input.units === 'squawk') return parseSquawk(String(value).padStart(4, '0')) !== null;
        if (input.units === 'com-megahertz') return parseComRadioFrequency(value) !== null;
        if (input.units === 'megahertz') return parseNavRadioFrequency(value) !== null;
        return true;
      });
      assert.ok(values.length, `${command.id} has an executable sample`);
      for (const value of values) {
        const request = { commandId: command.id, input: value === undefined ? {} : { value },
          profileKey, profileRevision: options.profileRevision };
        const guarded = { ...options, requireProfileToken: true, requireStableSimState: true, simState: liveState };
        const resolved = resolveAircraftCommand(request, guarded);
        assert.equal(resolved.ok, true, `${command.id} ${JSON.stringify(request.input)}: ${JSON.stringify(resolved)}`);
        requestCount++;
        for (const pattern of command.speech?.patterns || []) {
          if (command.speech?.fixedInputs?.[pattern] && command.speech.fixedInputs[pattern].value !== value) continue;
          const phrase = spokenValue(pattern, input, value);
          if (phrase === null) continue;
          const result = interpret(phrase, catalogue);
          assert.equal(result.ok, true, `${phrase}: ${JSON.stringify(result)}`);
          assert.equal(result.commandId, command.id, phrase);
          assert.deepEqual(result.input, request.input, phrase);
          phraseCount++;
        }
        // Repeat at the facade used by both page and voice, including presets.
        for (const token of [{ profileKey: 'local/msfs/obsolete' }, { profileRevision: 6 }]) {
          assert.equal(resolveAircraftCommand({ ...request, ...token }, guarded).code, 'stale_profile', command.id);
        }
        for (const [simState, code] of [
          [{ simconnectConnected: false }, 'sim_disconnected'],
          [{ ...liveState, inMenu: true }, 'sim_state_blocked'],
          [{ ...liveState, lifecycleState: 'loading' }, 'sim_state_blocked'],
        ]) {
          assert.equal(resolveAircraftCommand(request, { ...guarded, simState }).code, code, command.id);
        }
      }
      if (input.kind === 'number') {
        for (const value of [input.min - input.step, input.max + input.step]) {
          assert.equal(resolveAircraftCommand({ commandId: command.id, input: { value } }, options).ok, false,
            `${command.id} rejects out-of-range ${value}`);
        }
      }
    }
    t.diagnostic(`${catalogue.commands.length} commands; ${requestCount} valid inputs; ${phraseCount} voice phrases`);
  });
}

test('new gear voice bindings retain profile and transport restrictions', () => {
  for (const id of ['fenix-a319', 'fenix-a320', 'fenix-a321', 'tfdi-md-11', 'inibuilds-a380-800-rr']) {
    const profile = loader.loadProfile(`bundled/msfs/${id}`);
    const blockedProfiles = id === 'inibuilds-a380-800-rr' ? [
      { ...profile, _profileKey: `local/msfs/${id}` },
    ] : [
      { ...profile, integration: { ...profile.integration,
        controls: { ...profile.integration.controls, standardSurfaceFallback: false } } },
    ];
    const options = [
      ...blockedProfiles.map(profile => ({ profile, capabilities: msfsCapabilities })),
      { profile, capabilities: { ...msfsCapabilities, actionTypes: [] } },
      ...(id === 'inibuilds-a380-800-rr' ? [{ profile, capabilities: {
        ...msfsCapabilities, integrationTransports: ['simconnect-sequence'],
      } }] : []),
    ];
    for (const blocked of options) {
      const catalogue = buildAircraftControlCapabilities(blocked.profile, blocked).aircraftCommands;
      assert.equal(catalogue.commands.some(command => command.id === 'surfaces.gear.set'), false, id);
      for (const value of ['up', 'down']) {
        assert.equal(resolveAircraftCommand({ commandId: 'surfaces.gear.set', input: { value } }, blocked).ok, false, id);
      }
    }
  }
});
