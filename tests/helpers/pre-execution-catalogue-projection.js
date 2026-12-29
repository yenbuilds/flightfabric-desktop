'use strict';

// The frozen catalogue predates these reviewed execution and metadata additions.
// Assert them independently before projecting only the declared additions and
// mode rename. Preserve all original values/order and every unreviewed extra.
// The isolated packaging probe embeds this function and passes expectedData.
function projectPreExecutionCatalogue(definition, expectedData = module.exports.executionBaseline) {
  const assert = require('node:assert/strict');
  const expected = {
    'baro.captain.std': { freshnessMs: 2000, targets: [
      { id: 'captain', operationIndex: 0, prerequisiteFieldIds: ['baro.captain.active'], readbackFieldId: 'baro.captain.std' },
    ] },
    'baro.firstOfficer.std': { freshnessMs: 2000, targets: [
      { id: 'firstOfficer', operationIndex: 0, prerequisiteFieldIds: ['baro.firstOfficer.active'], readbackFieldId: 'baro.firstOfficer.std' },
    ] },
    'baro.both.std': { freshnessMs: 2000, targets: [
      { id: 'captain', operationIndex: 0, prerequisiteFieldIds: ['baro.captain.active'], readbackFieldId: 'baro.captain.std' },
      { id: 'firstOfficer', operationIndex: 1, prerequisiteFieldIds: ['baro.firstOfficer.active'], readbackFieldId: 'baro.firstOfficer.std' },
    ] },
  };
  const projected = structuredClone(definition);
  // Each addition has its own independently captured/transcribed oracle. Do not
  // erase unreviewed metadata or regenerate the original catalogue fingerprint.
  const assertAndRemove = (object, key, expected, label) => {
    assert.deepStrictEqual(object[key], expected, label);
    delete object[key];
  };
  assertAndRemove(projected, 'catalogue', { order: expectedData.catalogue[definition.id].order }, 'reviewed catalogue order');
  const studioProfiles = {
    'fenix-a32x': 'bundled/msfs/fenix-a320',
    'inibuilds-a350': 'bundled/msfs/inibuilds-a350-900',
    'microsoft-inibuilds-a32x': 'bundled/msfs/inibuilds-a320neo-v2',
    'pmdg-737': 'bundled/msfs/pmdg-737',
    'pmdg-777': 'bundled/msfs/pmdg-777',
  };
  assertAndRemove(projected.presentation, 'studioProfileKey', studioProfiles[definition.id], 'reviewed Studio profile');
  const panelLights = { cockpit: ['user.panel1.set', 'user.panel2.set', 'user.panel3.set', 'user.panel4.set', 'user.panel5.set'] };
  const directLighting = {
    'asobo-787': panelLights,
    'workingtitle-747-8': panelLights,
    'inibuilds-a330': { cockpit: ['user.integral.set', 'user.mcu.set'], flood: ['user.mainFlood.set', 'user.pedestal.set'],
      displays: ['user.captPfd.set', 'user.foPfd.set', 'user.captNd.set', 'user.foNd.set'] },
  };
  assertAndRemove(projected.presentation, 'directLighting', directLighting[definition.id], 'Day and Night lighting groups');
  // Only these existing events complete a pressed switch. Keep their original
  // payloads, order and delays in the frozen catalogue comparison.
  const releases = {
    'pmdg-737': [
      ['systems.apu.start', 4, 11804],
      ['systems.electrical.groundPower.connect', 1, 1704],
      ['systems.electrical.groundPower.disconnect', 1, 1704],
      ['systems.electrical.apuGenerators.connect', 1, 2804],
      ['systems.electrical.apuGenerators.connect', 3, 2904],
      ['surveillance.ident.activate', 1, 80604],
    ],
    'pmdg-777': [['systems.apuSelector.start', 4, 304], ['surveillance.ident.activate', 1, 74604]],
  };
  for (const [action, index, value] of releases[definition.id] || []) {
    const event = projected.actions[action].routes[0].operations[index];
    assert.deepStrictEqual(event, { type: 'event', name: 'ROTOR_BRAKE', value, release: true });
    delete event.release;
  }
  // Standard simulator receivers added after the conversion. Only these
  // exact variants can gain the additional write contracts.
  const radioBanks = {
    'pmdg-737': { profiles: ['bundled/msfs/pmdg-737'], com: true, nav: false },
    'pmdg-777': { profiles: ['bundled/msfs/pmdg-777'], com: true, nav: true },
    'fenix-a32x': { profiles: ['bundled/msfs/fenix-a319', 'bundled/msfs/fenix-a320', 'bundled/msfs/fenix-a321'], com: true, nav: true },
    'inibuilds-a350': { profiles: ['bundled/msfs/inibuilds-a350-900', 'bundled/msfs/inibuilds-a350-1000'], com: true, nav: true },
  };
  assertAndRemove(projected, 'msfsRadioBanks', radioBanks[definition.id], 'reviewed MSFS radio bank authority');
  assertAndRemove(projected, 'controlDefaults', expectedData.lightingDefaults[definition.id],
    'bundled lighting must match the previously exercised personal file');
  // Command bindings moved here from aircraft-command-catalogue.ts on
  // 12 December 2026; the command matrix and parity tests cover them.
  delete projected.commands;
  if (definition.id === 'fbw-a380x') {
    const flapLever = projected.fields['controls.flapsIndex'].sources[0];
    assert.deepEqual(flapLever.decode, { type: 'enum', values: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 } });
    // Before exact selections, the relative commands read a rounded handle index.
    flapLever.decode = { type: 'number', precision: 0 };
    // Stable v2024.1.0. Check the unit, indication and exact button for
    // each change before comparing the rest with the migration snapshot.
    for (const id of expectedData.fbw380Parked) {
      assert.equal(projected.actions[id].verification, 'partial', id);
      projected.actions[id].verification = 'untested';
    }
    for (const [key, name, unit, old] of [
      ['speedValue', 'L:A32NX_AUTOPILOT_SPEED_SELECTED', 'Number', 'SPD_MACH_VALUE'],
      ['headingDeg', 'L:A32NX_FCU_HEADING_SELECTED', 'Degrees', 'HDG_TRK_VALUE'],
      ['altitudeFt', 'A:AUTOPILOT ALTITUDE LOCK VAR:3', 'Feet', 'ALT_VALUE'],
      ['verticalValue', 'L:A32NX_AUTOPILOT_VS_SELECTED', 'Feet per minute', 'VS_FPA_VALUE'],
      ['machMode', 'A:AUTOPILOT MANAGED SPEED IN MACH', 'Bool', 'MACH_MODE'],
      ['trkFpaMode', 'L:A32NX_TRK_FPA_MODE_ACTIVE', 'Number', 'TRK_FPA_MODE'],
    ]) {
      const source = projected.fields['flightGuidance.' + key].sources[0];
      assert.deepEqual(source.route, { type:'lvar', name, unit });
      source.route = { type:'lvar', name:'L:A32NX_FCU_AFS_DISPLAY_' + old, unit:'Number' };
    }
    for (const [key, name, unit = 'Number'] of [
      ['speedDashes', 'L:A32NX_FCU_SPD_MANAGED_DASHES'], ['headingDashes', 'L:A32NX_FCU_HDG_MANAGED_DASHES'],
      ['verticalDashes', 'L:A32NX_FCU_VS_MANAGED'], ['speedManaged', 'L:A32NX_FCU_SPD_MANAGED_DOT'],
      ['altitudeManaged', 'L:A32NX_FCU_ALT_MANAGED'], ['metricAltitude', 'L:A32NX_METRIC_ALT_TOGGLE'],
      ['fd1', 'A:AUTOPILOT FLIGHT DIRECTOR ACTIVE:1', 'Bool'], ['fd2', 'A:AUTOPILOT FLIGHT DIRECTOR ACTIVE:2', 'Bool'],
      ['fpaDeg', 'L:A32NX_AUTOPILOT_FPA_SELECTED', 'Degrees'],
    ]) {
      const id = 'flightGuidance.' + key;
      assertAndRemove(projected.fields, id, { id, sources: [{ route: { type:'lvar', name, unit },
        decode: key === 'fpaDeg' ? { type:'number', precision:1 } : { type:'boolean', trueValues:[1], falseValues:[0] } }] }, id);
    }
    const angle = projected.actions['flightGuidance.flightPathAngle.set'].routes[0].readback;
    assert.equal(angle.fieldId, 'flightGuidance.fpaDeg');
    angle.fieldId = 'flightGuidance.verticalValue';
    const checkAction = (group, suffix, operation, fieldId, expectedValue) => {
      const id = group + '.' + suffix;
      assertAndRemove(projected.actions, id, { id, verification:'untested',
        guard: { cooldownMs: group === 'controls.flaps' ? 300 : 750, retry:'never', groupId:'fbwA380x.' + group },
        routes: [{ id:'fbwA380x.' + id + '.simconnectSequence', transport:'simconnect-sequence', operations:[operation],
          readback: { fieldId, expectedValue, timeoutMs:3000, freshness:'field' } }] }, id);
    };
    for (const [field, event, value] of [
      ['ap2', 'A32NX.FCU_AP_2_PUSH', 0], ['fd1', 'TOGGLE_FLIGHT_DIRECTOR', 1], ['fd2', 'TOGGLE_FLIGHT_DIRECTOR', 2],
      ['trkFpaMode', 'A32NX.FCU_TRK_FPA_TOGGLE_PUSH', 0], ['metricAltitude', null],
    ]) for (const on of [false, true]) {
      const id = 'flightGuidance.' + field;
      checkAction(id, on ? 'on' : 'off', event ? { type:'event', name:event, value }
        : { type:'lvar', name:'L:A32NX_METRIC_ALT_TOGGLE', unit:'Number', value:Number(on) }, id, on);
    }
    ['up', 'one', 'two', 'three', 'full'].forEach((suffix, i) => checkAction('controls.flaps', suffix,
      { type:'event', name:['FLAPS_UP', 'FLAPS_1', 'FLAPS_2', 'FLAPS_3', 'FLAPS_DOWN'][i], value:0 }, 'controls.flapsIndex', i));
  }
  if (definition.id === 'inibuilds-a380') {
    assert.equal(projected.aircraft.family, 'A380-800');
    projected.aircraft.family = 'A380-800 RR';
    // RR Basic cockpit pushbuttons added after the YAML conversion.
    for (const [name, lamp, button, group, states] of [
      ['ap1','FCU_AP1_TOP_LIGHT','FCU_AP_1','autopilot'],
      ['ap2','FCU_AP2_TOP_LIGHT','FCU_AP_2','autopilot'],
      ['localizer','FCU_LOC_TOP_LIGHT','FCU_LOC','approach'],
      ['approach','FCU_APPR_TOP_LIGHT','FCU_APPR','approach'],
      ['altitudeHold','FCU_ALT_TOP_LIGHT','FCU_ALT','fcu',['engage']],
      ['autothrust','INI_ATHR_LIGHT','FCU_ATHR','autothrust',['press']],
      ['metricAltitude','INI_FCU_METRIC_STATE','FCU_METER'],
      ['lsCaptain','INI_LS_CAPTAIN','EFIS_LS_LEFT'],
      ['lsFirstOfficer','INI_LS_FO','EFIS_LS_RIGHT'],
      ['verticalViewCaptain','INI_VV_LEFT','EFIS_VV_LEFT'],
      ['verticalViewFirstOfficer','INI_VV_RIGHT','EFIS_VV_RIGHT'],
      ['trackFpa',null,'FCU_TRK_FPA','fcu',['hdg','trk']],
      ['autobrake','INI_AUTOBRAKE_LEVEL','MIP_LG_ABRK_RTO',null,['off','rto']],
    ]) {
      const rto = name === 'autobrake';
      const field = (rto ? 'controls.' : 'flightGuidance.') + name;
      if (lamp) assertAndRemove(projected.fields, field, { id: field, sources: [{
        route: { type:'lvar', name:'L:' + lamp, unit:'Number' },
        decode: rto ? { type:'enum', values:{ 0:'off', 4:'rto' } } : { type:'boolean', trueValues:[1], falseValues:[0] },
      }] }, field);
      for (const state of states || ['on', 'off']) {
        const id = field + '.' + state;
        const expectation = state === 'press' ? { confirmation:'changed' }
          : { expectedValue: rto ? state : ['on', 'engage', 'trk'].includes(state) };
        assertAndRemove(projected.actions, id, {
          id, verification: id === 'flightGuidance.localizer.off' ? 'untested' : 'partial',
          guard: { groupId: group === 'fcu' ? 'flightGuidance.fcu' : 'iniA380.' + (group || name),
            cooldownMs:750, retry:'never', requires:[{
              fieldId: rto ? 'controls.onGround' : 'flightGuidance.powered', expectedValue:true, freshness:'field',
            }] },
          routes: [{ id:'iniA380.' + id + '.native', transport:'input-event', inputEvent:'AIRLINER_' + button, value:1,
            readback: { fieldId:field, ...expectation, timeoutMs:3000, freshness:'field' } }],
        }, id);
      }
    }
  }
  if (definition.id === 'inibuilds-a350') {
    // Only undo the reviewed 2.0.0 selector directions and pedestal routes.
    for (const [id, top, middle] of [['lights.strobe', 'on', 'auto'], ['lights.nav', 'nav1', 'nav2'],
      ['lights.logo', 'on', 'auto'], ['lights.nose', 'takeoff', 'taxi'], ['cabin.seatBelts', 'on', 'auto'],
      ['cabin.noSmoking', 'on', 'auto'], ['cabin.noMobile', 'on', 'auto'], ['cabin.emergencyExit', 'on', 'arm']]) {
      const source = projected.fields[id + 'Mode'].sources[0];
      assert.deepEqual(source.decode.values, { 0: top, 1: middle, 2: 'off' });
      source.decode.values = { 0: 'off', 1: middle, 2: top };
      for (const [position, value] of [[top, 0], ['off', 2]]) {
        const [calculator, direct] = projected.actions[id + '.' + position].routes;
        const write = ' (>' + source.route.name + ', Number)';
        assert.equal(calculator.code, value + write);
        assert.equal(direct.value, value);
        calculator.code = (2 - value) + write;
        direct.value = 2 - value;
      }
    }
    const arm = projected.fields['controls.spoilersArmed'].sources[0];
    assert.deepEqual(arm, { route: { type: 'lvar', name: 'L:INI_SPOILERS_ARMED', unit: 'Number' },
      decode: { type: 'boolean', trueValues: [1], falseValues: [0] } });
    arm.route = { type: 'simvar', name: 'SPOILERS ARMED', unit: 'Bool' };
    arm.decode.trueValues.unshift(true);
    arm.decode.falseValues.unshift(false);
    const handle = projected.fields['controls.speedbrakePercent'].sources[0];
    assert.deepEqual(handle.route, { type: 'lvar', name: 'L:INI_SPOILERS_HANDLE_POSITION', unit: 'Number' });
    assertAndRemove(handle.decode, 'scale', 100, 'A350 normalized handle');
    handle.route = { type: 'lvar', name: 'A:SPOILERS HANDLE POSITION', unit: 'Percent' };
    for (const state of ['on', 'off']) {
      const action = projected.actions['controls.spoilersArmed.' + state];
      assert.equal(action.guard.groupId, 'iniA350.controls.speedbrake');
      action.guard.groupId = 'iniA350.controls.spoilersArmed';
      const route = action.routes[0];
      const event = 'SPOILERS_ARM_' + state.toUpperCase();
      assert.equal(route.operations[0].name, 'INI.' + event);
      route.operations[0].name = event;
      assertAndRemove(route.readback, 'freshness', 'field', 'A350 pedestal freshness');
    }
    const deploy = projected.actions['controls.speedbrake.set'].routes[0].operations[0];
    assert.equal(deploy.name, 'INI.SPOILERS_SET');
    assert.equal(deploy.inputValue.scale, 163.84);
    deploy.name = 'SPOILERS_SET';
    deploy.inputValue.scale = 163.83;
    for (const channel of [1,2]) {
      const field = 'flightGuidance.ap' + channel;
      assertAndRemove(projected.fields, field, { id: field, sources: [{
        route: { type: 'lvar', name: 'L:INI_AP' + channel + '_ON', unit: 'Number' },
        decode: { type: 'boolean', trueValues: [1], falseValues: [0] },
      }] }, field);
      for (const state of ['on','off']) {
        const id = field + '.' + state;
        assertAndRemove(projected.actions, id, { id, verification: 'untested',
          guard: { groupId: 'iniA350.flightGuidance.autopilot', cooldownMs: 750, retry: 'never' },
          routes: [{ id: 'iniA350.' + id + '.native', transport: 'input-event',
            inputEvent: 'AIRLINER_FCU_AP_' + channel, value: 1,
            readback: { fieldId: field, expectedValue: state === 'on', timeoutMs: 3000, freshness: 'field' } }],
        }, id);
      }
    }
  }
  if (definition.id === 'fenix-a32x') {
    for (const [window, source] of [['speed', 'SPEED'], ['heading', 'HEADING'], ['vertical', 'VERTICALSPEED']]) {
      const id = 'flightGuidance.' + window + 'Dashes';
      assertAndRemove(projected.fields, id, { id, sources: [{
        route: { type: 'lvar', name: 'L:B_FCU_' + source + '_DASHED', unit: 'Number' },
        decode: { type: 'boolean', trueValues: [1], falseValues: [0] },
      }] }, id);
    }
  }
  // The two panel returns from STD are single, readback-confirmed actions.
  // Assert each full contract independently before comparing the older catalogue.
  const family = { 'fbw-a32nx': 'fbwA32nx', 'fbw-a380x': 'fbwA380x', 'fenix-a32x': 'fenixA32x' }[definition.id];
  if (family) for (const [side, letter, panel] of [['captain', 'L', 1], ['firstOfficer', 'R', 2]]) {
    const base = `baro.${side}`, id = base + '.exitStd';
    const power = { fieldId: family === 'fbwA380x' ? base + '.active' : 'baro.healthy', expectedValue: true, freshness: 'field' };
    const route = { id: family + '.' + id, readbacks: [{ ...power, timeoutMs: 2500 }] };
    if (family === 'fenixA32x') {
      route.transport = 'mobiflight-calculator';
      route.code = `(L:S_FCU_EFIS${panel}_BARO_STD, Number) -- (>L:S_FCU_EFIS${panel}_BARO_STD, Number)`;
      route.readbacks.push({ fieldId: base + '.qnh', expectedValue: true, freshness: 'field', timeoutMs: 2500 });
    } else {
      route.transport = 'simconnect-sequence';
      const event = `A32NX.FCU_EFIS_${letter}_BARO_${family === 'fbwA380x' ? 'PULL' : 'PUSH'}`;
      route.operations = [{ type: 'event', name: event, value: 0 }];
      if (family === 'fbwA380x') {
        route.readbacks.push({ fieldId: base + '.std', expectedValue: false, freshness: 'field', timeoutMs: 2500 });
      } else {
        route.precondition = { fieldId: base + '.mode', expectedValue: 0, freshness: 'field' };
        for (const field of ['mode', 'valueMode']) route.readbacks.push({
          fieldId: base + '.' + field, confirmation: 'changed', freshness: 'field', timeoutMs: 2500,
        });
      }
    }
    assertAndRemove(projected.actions, id, { id, verification: 'untested', routes: [route],
      guard: { groupId: family + '.baro', cooldownMs: 750, retry: 'never', requires: [power] } }, family + '.' + id);
  }
  if (definition.id === 'tfdi-md-11') {
    const autoFlight = projected.actions['flightGuidance.autoflight.request'];
    assert.equal(autoFlight.verification, 'partial', 'airborne PW4462 AUTO FLIGHT to AP1');
    autoFlight.verification = 'untested';
    assertAndRemove(projected.behavior, 'spoilerLever', {
      armedField: 'controls.spoilersArmed', positionField: 'controls.spoilersPosition', fullDetent: 3, freshnessMs: 2000,
    }, 'reviewed MD-11 spoiler lever readback');
  }
  assertAndRemove(projected, 'behavior', expectedData.behavior[definition.id], 'reviewed execution behavior');
  assertAndRemove(projected.presentation, 'cockpitLightingGroups', expectedData.lighting[definition.id], 'reviewed lighting groups');
  assertAndRemove(projected.presentation, 'cockpitLightingSwitches', expectedData.lightingSwitches[definition.id], 'reviewed lighting switches');
  for (const additions of [expectedData.requestedControls[definition.id],
    definition.id === 'pmdg-777' ? expectedData.headingSelect777 : null]) {
    if (!additions) continue;
    for (const section of ['fields', 'actions']) {
      for (const [key, value] of Object.entries(additions[section])) {
        assertAndRemove(projected[section], key, value, `${definition.id}/${key}: reviewed control addition`);
      }
    }
  }
  // 2026-12-13: cabin pressurization readings were removed from eleven
  // integrations. Assert they are gone, then put them back where the frozen
  // catalogue had them, so the original fingerprints stay unchanged.
  const cabinRemoval = expectedData.cabinPressurizationRemoval;
  if (cabinRemoval.integrations.includes(definition.id)) {
    const fields = {};
    for (const [key, value] of Object.entries(projected.fields)) {
      assert.equal(Object.hasOwn(cabinRemoval.fields, key), false, `${definition.id}/${key}: reviewed cabin pressurization removal`);
      fields[key] = value;
      if (key === cabinRemoval.after) Object.assign(fields, structuredClone(cabinRemoval.fields));
    }
    projected.fields = fields;
  }
  for (const action of Object.values(projected.actions)) {
    for (const route of action.routes) {
      // Keep the original mapping fingerprints. Independently verify the compact
      // barometer settings before projecting the historical target and operation.
      if (route.baro && ['fenix-a32x', 'fbw-a32nx'].includes(definition.id)) {
        const { target, operation, ...settings } = route.baro;
        const std = operation === 'std';
        if (definition.id === 'fenix-a32x') {
          assert.deepStrictEqual(settings, { adjustment: 'detents', freshnessMs: 2000, totalTimeoutMs: 25000,
            ...(!std && { maxSteps: 403 }) });
          assert.equal(route.mode, 'barometer');
          route.mode = 'fenix-baro';
        } else {
          assert.deepStrictEqual(settings, { adjustment: 'absolute', freshnessMs: 2000,
            modes: { std: 0, qnh: 1, qfe: 2 }, display: { std: 0, hpa: 1, inhg: 2 }, ...(!std && { maxPushes: 2 }) });
        }
        route.baro = { target, operation };
      }
      const mcduMinimums = expectedData.mcduMinimums[route.id];
      if (mcduMinimums) {
        // The executor now owns feedback. Keep the original recipe fixture intact.
        const expectedRecipe = { ...mcduMinimums };
        delete expectedRecipe.messages;
        assertAndRemove(route, 'mcduMinimums', expectedRecipe, `${route.id}: reviewed A32NX MCDU minimums`);
      }
    }
  }
  for (const [actionId, descriptor] of Object.entries(definition.id === 'fbw-a380x' ? expected : {})) {
    const action = projected.actions[actionId];
    assert.equal(action.routes.length, 1, `${actionId}: one reviewed route`);
    const route = action.routes[0];
    assert.equal(route.id, `fbwA380x.${actionId}`);
    assert.deepStrictEqual(route.efisStdSelection, descriptor, `${actionId}: reviewed EFIS STD selection`);
    delete route.efisStdSelection;
  }
  // 2026-10-17 -300ER live correction. Assert only the reviewed changes before
  // comparing everything else with the frozen pre-migration catalogue.
  if (definition.id === 'pmdg-777') {
    for (const suffix of ['up', 'one', 'five', 'fifteen', 'twenty', 'twentyFive', 'thirty']) {
      const readback = projected.actions[`controls.flaps.${suffix}`].routes[0].readback;
      assert.equal(readback.timeoutMs, 5000, 'reviewed 777 flap selection window');
      readback.timeoutMs = 2500;
    }
    const half = projected.actions['controls.speedbrake.half'].routes[0].readback;
    assert.equal(half.expectedValue, 75, 'reviewed 777 HALF lever readback');
    half.expectedValue = 50;
  }
  // 2026-10-27 NG3 SDK mode prerequisite; retain the original event/readback oracle.
  if (definition.id === 'pmdg-737') {
    const lever = projected.fields['flightControls.speedbrakePercent'];
    assert.deepStrictEqual(lever.sources, [{
      route: { type: 'lvar', name: 'L:switch_679_73X', unit: 'Number' },
      decode: { type: 'number', scale: 0.25 },
    }], 'reviewed 737 cockpit speedbrake lever');
    lever.sources = [{
      route: { type: 'lvar', name: 'A:SPOILERS HANDLE POSITION', unit: 'Percent' },
      decode: { type: 'number', precision: 0 },
    }];
    const half = projected.actions['flightControls.speedbrake.half'].routes[0].readback;
    assert.equal(half.expectedValue, 62.5, 'reviewed 737 HALF lever readback');
    half.expectedValue = 50;
    assertAndRemove(projected.actions['mcp.mach.set'].guard, 'requires', [{
      fieldId: 'mcp.speed', freshness: 'field', min: 0, max: 9.99,
      failureHint: 'Select Mach mode in the MCP speed window before setting a Mach target.',
    }], 'reviewed 737 Mach mode prerequisite');
  }
  return projected;
}

function projectPreSurfaceCorrectionProfile(profile, expectedData = module.exports.executionBaseline) {
  const projected = structuredClone(profile);
  if (profile.id === 'tfdi-md-11') {
    const check = require('node:assert/strict');
    const telemetry = projected.integration.telemetry;
    check.deepEqual(telemetry.autopilot, { engagementLvars: { freshnessMs: 2000, autopilot: 'afs.apMaster' } });
    check.equal(Object.hasOwn(telemetry.lvars, 'autothrottle'), false);
    delete telemetry.autopilot;
    telemetry.lvars = { autopilot: telemetry.lvars.autopilot, autothrottle: 'MD11_ATS_STATE', ...telemetry.lvars };
    const limitations = projected.provenance.verification.knownIssues;
    check.ok(limitations[0].includes('other variants and ATS engagement remain unverified.'));
    limitations[0] = limitations[0].replace('and ATS engagement remain', 'and airborne behavior remain');
    const flight = 'Airborne verification covers one PW4462 AUTO FLIGHT press and AP1 indication only.';
    check.ok(projected.meta.notes.includes(flight));
    projected.meta.notes = projected.meta.notes.replace(flight, 'Other variants and airborne operation remain unverified.');
    check.equal(projected.meta.updated, '2026-12-23');
    check.equal(projected.provenance.verification.lastVerified, '2026-12-23');
    projected.meta.updated = projected.provenance.verification.lastVerified = '2026-09-25';
    const scope = '34 guarded aircraft-specific actions: IAS/heading/altitude targets, mode requests, surface controls, exterior lights,';
    check.ok(projected.meta.notes.includes(scope), 'reviewed MD-11 surface and mode actions');
    projected.meta.notes = projected.meta.notes.replace(scope,
      '24 guarded aircraft-specific actions: IAS/heading/altitude targets, exterior-light buttons and detents,');
    const source = projected.provenance.sources.find(item => item.name === expectedData.requestedControls['tfdi-md-11'].provenance.name);
    const live = 'On 2026-12-23 the parked PW4462 confirmed both directions through UP and all four light presets.';
    const ap = 'engagement. One airborne AUTO FLIGHT request on 2026-12-23 engaged AP1 on the PW4462, confirmed in the cockpit and by MD11_AP_STATE. Other mode requests remain untested.';
    check.ok(source.notes.includes(ap));
    source.notes = source.notes.replace(ap, 'engagement; live FMA acceptance remains pending.')
      .replace('Automatic braking remains unverified.', 'These are selector checks, not airborne or automatic-braking qualification.');
    check.ok(source.notes.includes(live), 'reviewed MD-11 flap and lighting evidence');
    source.notes = source.notes.replace(live,
      'UP was observed as the initial no-op baseline; its transition after the settled-readback correction remains untested.');
  }
  if (profile.id === 'inibuilds-a380-800-rr') {
    const check = require('node:assert/strict');
    const verification = projected.provenance.verification;
    check.equal(projected.meta.updated, '2026-12-26');
    check.equal(verification.lastVerified, '2026-12-23');
    projected.meta.updated = verification.lastVerified = '2026-09-23';
    const fd = 'Generic flight-director active SimVar disagrees with the cockpit; the dedicated FD control uses INI_FD_ON. ';
    const index = verification.knownIssues.indexOf(fd + 'AP1, AP2, A/THR, ALT, LOC and APPR confirm FCU lamps only. '
      + 'Both AP lamps can light together. A direct LOC OFF press and ALT engagement from unlit still need live confirmation.');
    check.ok(index >= 0, 'reviewed A380 FCU acceptance limits');
    verification.knownIssues[index] = fd + 'AP1/AP2/A-THR engagement remains unverified.';
    require('node:assert/strict').deepEqual(projected.provenance.sources.shift(), {
      type: 'official-sdk', authority: 'aircraft-vendor', access: 'vendor-install', supportsActiveMappings: true,
      name: 'iniBuilds A380 RR Basic FCU and RTO button bindings',
      url: 'https://docs.flightsimulator.com/msfs2024/html/2_DevMode/Menus/Tools/Behaviours_Debug/Behaviors_Debug.htm',
      retrievedAt: '2026-12-23',
      notes: 'A380 AIRLINER 1.0.0 installed behavior and independent RR Basic observations in '
        + 'docs/INIBUILDS-A380-ONBOARDING.md. Each AIRLINER input below requests one press with value 1. '
        + 'AIRLINER_FCU_AP_1, AIRLINER_FCU_AP_2, AIRLINER_FCU_LOC, AIRLINER_FCU_APPR and AIRLINER_FCU_ALT '
        + 'are paired with FCU_AP1_TOP_LIGHT, FCU_AP2_TOP_LIGHT, FCU_LOC_TOP_LIGHT, FCU_APPR_TOP_LIGHT '
        + 'and FCU_ALT_TOP_LIGHT respectively. AIRLINER_FCU_ATHR uses INI_ATHR_LIGHT. These confirm '
        + 'FCU indications only. AIRLINER_FCU_METER and AIRLINER_FCU_TRK_FPA use INI_FCU_METRIC_STATE '
        + 'and INI_TRACK_FPA_STATE. AIRLINER_EFIS_LS_LEFT and AIRLINER_EFIS_LS_RIGHT use INI_LS_CAPTAIN '
        + 'and INI_LS_FO. AIRLINER_EFIS_VV_LEFT and AIRLINER_EFIS_VV_RIGHT use INI_VV_LEFT and INI_VV_RIGHT. '
        + 'AIRLINER_MIP_LG_ABRK_RTO uses INI_AUTOBRAKE_LEVEL (0 off, 4 RTO) on the ground.',
    });
  }
  if (['inibuilds-a350-base', 'inibuilds-a350-900', 'inibuilds-a350-1000'].includes(profile.id)) {
    const check = require('node:assert/strict');
    const sources = projected.provenance.sources;
    const index = sources.findIndex(source => source.name === 'iniBuilds A350 2.0.0 exterior lights, flight guidance and pedestal');
    check.ok(index >= 0);
    check.deepEqual(sources[index], {
      type: 'official-sdk', authority: 'aircraft-vendor', access: 'vendor-install', supportsActiveMappings: true,
      name: 'iniBuilds A350 2.0.0 exterior lights, flight guidance and pedestal',
      url: 'https://forum.inibuilds.com/topic/25015-key-lvars-list-a350/', retrievedAt: '2026-12-23',
      notes: 'Installed A350_Interior.behavior.xml and en-US position labels establish all eight three-position '
        + 'light and sign selectors and AIRLINER_FCU_AP_1 and AIRLINER_FCU_AP_2 presses with separate INI_AP1_ON and INI_AP2_ON indications. '
        + 'A350_Interior_SST.behavior.xml defines INI.SPOILERS_ARM_ON, INI.SPOILERS_ARM_OFF and INI.SPOILERS_SET with '
        + 'INI_SPOILERS_ARMED and INI_SPOILERS_HANDLE_POSITION readback. Only the -900 was sampled live on 2.0.0. '
        + 'See docs/A350-PROFILE-VALIDATION.md for hashes, positions and test limits.',
    });
    sources.splice(index, 1);
    const sdk = sources.find(source => source.authority === 'simulator-vendor');
    check.equal(sdk.notes, "Covers the adapter's GEAR_UP, GEAR_DOWN, FLAPS_INCR, FLAPS_DECR and PARKING_BRAKE_SET standard surface routes.");
    const names = 'GEAR_UP, GEAR_DOWN, FLAPS_INCR, FLAPS_DECR, PARKING_BRAKE_SET, SPOILERS_ARM_OFF, SPOILERS_ARM_ON and SPOILERS_SET';
    sdk.notes = "Covers the adapter's " + names + ' standard surface routes.';
    if (profile.id === 'inibuilds-a350-base') {
      sdk.notes = 'Source for the bounded ' + names + ' routes. Each route is guarded and confirmed through a newer standard SimVar readback.';
      const issues = projected.provenance.verification.knownIssues;
      const old = issues.indexOf('AP1 and AP2 require independent channel confirmation. A/THR, LOC, APPR, FCU push/pull and relative selector command variables remain excluded pending independent confirmation.');
      check.ok(old >= 0);
      issues[old] = 'AP1, AP2, A/THR, LOC, APPR, FCU push/pull and relative selector command variables auto-reset. They remain excluded until a separate stable mode confirmation is available.';
      const exit = issues.indexOf('Installed 2.0.0 cockpit labels resolve the duplicated emergency-exit legend as ON=0, ARM=1, OFF=2.');
      check.ok(exit >= 0);
      issues[exit] = "The public LVAR document's emergency-exit legend contains a duplicated value. The adapter interprets its declared 0-2 domain as OFF=0, ARM=1 and ON=2 pending live validation.";
    }
  }
  for (const addition of Object.values(expectedData.requestedControls)) {
    const index = projected.provenance?.sources?.findIndex(source => source.name === addition.provenance.name) ?? -1;
    if (index >= 0) {
      require('node:assert/strict').deepEqual(projected.provenance.sources[index], addition.provenance, 'reviewed control provenance');
      projected.provenance.sources.splice(index, 1);
    }
  }
  if (profile.id === 'fbw-a380x') {
    const api = projected.provenance.sources.find(item => item.name === 'FlyByWire A380X Flight Deck API');
    const events = 'and A32NX.FCU_EFIS_L_BARO_PULL and A32NX.FCU_EFIS_R_BARO_PULL to return to QNH.';
    require('node:assert/strict').equal(api.notes.split(events).length, 2, 'reviewed A380X return to QNH');
    api.notes = api.notes.replace(events, 'with PULL for QNH.');
  }
  const fenix = projected.provenance?.sources?.find(item => item.name === 'FenixSim Support Hub - binding switches, knobs and buttons');
  if (fenix) {
    const addition = 'Display review 2026-12-23: Fenix 3.0.0.8462 exposes B_FCU_SPEED_DASHED, B_FCU_HEADING_DASHED '
      + 'and B_FCU_VERTICALSPEED_DASHED. Read-only SimConnect observations on FenixA320 IAE WF matched the three '
      + 'reported dashed windows with all flags at 1. See docs/FENIX-PROFILE-VALIDATION.md. ';
    require('node:assert/strict').equal(fenix.notes.split(addition).length, 2, 'reviewed Fenix window provenance');
    fenix.notes = fenix.notes.replace(addition, '');
  }
  const ng3 = projected.provenance?.sources?.find(item => item.name === 'PMDG 737 MSFS SDK and installed aircraft behavior definitions');
  if (ng3) {
    const before = 'Independently sampled SPOILERS HANDLE POSITION Percent must confirm 0/50/100; agreement requires live verification.';
    const after = 'The 4.0.76 cockpit animation reads L:switch_679_73X on a 0-400 scale. Parked 737-800 SSW observations '
      + 'on 2026-12-22 measured 0/250/400 for DOWN/HALF/UP (0/62.5/100 percent lever travel). Other variants await live validation.';
    require('node:assert/strict').equal(ng3.notes.split(after).length, 2, 'reviewed 737 speedbrake provenance');
    ng3.notes = ng3.notes.replace(after, before);
  }
  if (!['pmdg-777', 'pmdg-777-200er', 'pmdg-777-200lr', 'pmdg-777f'].includes(profile.id)) return projected;
  const source = projected.provenance?.sources?.find(item => item.name === 'PMDG 777 MSFS SDK manual and installed sample');
  if (!source) return projected; // Raw variants inherit this provenance.
  const assert = require('node:assert/strict');
  const addition = expectedData.headingSelect777;
  const headingSource = projected.provenance.sources.findIndex(item => item.name === addition.provenance.name);
  assert.ok(headingSource >= 0, 'reviewed 777 heading-select provenance is present');
  assert.deepStrictEqual(projected.provenance.sources[headingSource], addition.provenance, 'reviewed 777 heading-select provenance');
  projected.provenance.sources.splice(headingSource, 1);
  const knownIssues = projected.provenance.verification.knownIssues;
  const headingIssue = knownIssues.indexOf(addition.knownIssue);
  assert.ok(headingIssue >= 0, 'reviewed 777 heading-select limitation is present');
  knownIssues.splice(headingIssue, 1);
  const before = '0/100/50. Existing arming, flap and autobrake detents are preserved. See '
    + 'docs/APPROACH-CONTROLS-AIRCRAFT-COVERAGE.md; live validation is pending. Brightness correction';
  const after = '0/100/75. The HALF readback was corrected on 2026-10-17 using independent live SDK '
    + 'observation on the 777-300ER 2.4.146; the event name does not define the SDK lever scale. '
    + 'Flap selection still observes FCTL_Flaps_Lever, with a bounded 5000 ms window for the '
    + 'measured 2.8-3.5-second response, ahead of physical flap travel. Other variants remain '
    + 'untested live. See docs/APPROACH-CONTROLS-AIRCRAFT-COVERAGE.md. Brightness correction';
  require('node:assert/strict').equal(source.notes.split(after).length, 2, 'reviewed 777 surface provenance correction');
  source.notes = source.notes.replace(after, before);
  return projected;
}

const executionBaseline = {
  // The packaged runtime must work without the example directory. Read these
  // independent pre-migration documents only in the test harness.
  lightingDefaults: Object.fromEntries(Object.entries({
    'asobo-787': 'asobo-787/787-10',
    'workingtitle-747-8': 'workingtitle-747-8/747-8i',
    'microsoft-737-max-8': 'microsoft-737-max-8/737-max-8',
    'microsoft-inibuilds-a32x': 'inibuilds-a320neo-v2/a320neo-v2',
    'inibuilds-a330': 'inibuilds-a330/a330-200rr',
  }).map(([id, example]) => [id, require('yaml').parse(require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../backend/aircraft/profiles/examples', example + '.yaml'), 'utf8',
  ))])),
  fbw380Parked: [
    ...['fd1','fd2','metricAltitude','trkFpaMode'].flatMap(key => ['off','on'].map(state => 'flightGuidance.' + key + '.' + state)),
    ...['speed','heading','verticalSpeed','altitude'].map(key => 'flightGuidance.' + key + '.set'),
    ...['strobe','beacon','nav','logo','wing','individual.landing','individual.taxi','individual.runwayTurnoff']
      .flatMap(key => ['off','on'].map(state => 'lights.' + key + '.' + state)),
    ...['up','one','two','three','full','increase','decrease'].map(key => 'controls.flaps.' + key),
    'controls.spoilers.set', 'controls.spoilersArmed.on', 'controls.spoilersArmed.off',
  ],
  requestedControls: require('../fixtures/requested-aircraft-controls-20261017.json'),
  // Independently reviewed SDK push/release and explicit live-acceptance limit;
  // the original migration fingerprints remain unchanged.
  headingSelect777: require('../fixtures/pmdg-777-heading-select-20261116.json'),
  // The three readings removed with cabin pressurization on 13 December 2026.
  cabinPressurizationRemoval: require('../fixtures/cabin-pressurization-removal-20261213.json'),
  catalogue: require('../fixtures/aircraft-catalogue-exports-baseline.json').catalogues,
  behavior: require('../fixtures/aircraft-execution-behavior-baseline.json'),
  lighting: require('../fixtures/cockpit-lighting-groups-baseline.json'),
  // 2026-12-11: dome switches follow the flood and all-cockpit presets.
  lightingSwitches: require('../fixtures/cockpit-lighting-switches-baseline.json'),
  mcduMinimums: require('../fixtures/fbw-a32nx-mcdu-minimums-recipes-baseline.json').recipes,
};

// Compare both the loader and the packaged catalogue with the same reviewed profiles.
const reviewedProfileFingerprints = {
  ...require('../fixtures/aircraft-yaml-catalogue-baseline.json').profiles,
  // 26 December 2026. The recorded Cabin paths end in RR or EA alone.
  // The profile key, routes and RR Basic cockpit verification stay fixed.
  'bundled/msfs/inibuilds-a380-800-rr': {
    rawSha256: '46cf10850f1c808b4bfb057e94dd6698c502251efb2a480877728b07cf08c936',
    resolvedSha256: 'ed3a535240b25a9029df5bcf310a5a08d38af8d764861f426414a01934a7de23',
  },
  // 26 December 2026. Recognise the six recorded Just Flight 146 configuration
  // paths without a title. Preserve the existing verification and control scope.
  'bundled/msfs/justflight-146': {
    rawSha256: '413f01751d1b59c1aaa1b92513c368b8f453ad65c7259907647b81a956eb47db',
    resolvedSha256: '68a3ea3fe3fff747d24b6ad36133e3c26ed0e74910eb30eb810946f50a0e6985',
  },
  // 26 December 2026. Parked lighting evidence for the five base files.
  // The 787 and 747 now carry the experimental status for observed controls.
  // MAX also matches the Asobo BBJ preset and excludes traffic titles.
  'bundled/msfs/asobo-787': {
    rawSha256: '296ab29ae9f4cbf28a1cd0d47648a0f1898d2bdc4ab7bf46d8a15e349528b0cd',
    resolvedSha256: '6d58b95405b2acdde05b8086a29bd2441252b62516a15dbe4443ced4df194fda',
  },
  // These 787 derivatives retain their own 5 June identity review. They
  // do not inherit the stock 787-10 lighting verification.
  'bundled/msfs/kuro-787-8': {
    rawSha256: '5188f954550d3aa66884092aa26664a513b3141955a1018fe8894762aa3e01f7',
    resolvedSha256: '7311b6f09c78bd763870a1abcf7441f5512c8b823f72c6e058aa4547217764a3',
  },
  'bundled/msfs/horizon-787-9': {
    rawSha256: '4824eb17adccd32c35301cbaeb004f8f8eba96482438b6059faec8689b71dfe2',
    resolvedSha256: 'cba70ecd537953ade6b2e27a6744719c59572585cf76e7cc2454772a29ba160d',
  },
  'bundled/msfs/workingtitle-747-8': {
    rawSha256: '42743be0235395f36e2b30999312ffb23616cd166fd0f6ca0299ebdf02273bae',
    resolvedSha256: '4baeb2612fb2df20e3a9bda54fa194c9e6367251959963728f65f79ccab2a0f3',
  },
  'bundled/msfs/microsoft-737-max-8': {
    rawSha256: 'a4bfeb436b67ba9c18cc892647b96b12c12033f582e50d83efc8920972ff4893',
    resolvedSha256: 'f6e9e92e9ec0d11fecbe165c82ee510352ddf0d04b11bfa0862c17f16d52bc34',
  },
  'bundled/msfs/inibuilds-a320neo-v2': {
    rawSha256: '0547293e7ef647253dcc490861756d93cc4e37971f0df27c7cebc011f3f81ffc',
    resolvedSha256: '86ee46de3254f93dc7c18ab47b62915cc37f66312f2947cd4429e0444aaf3e0e',
  },
  'bundled/msfs/inibuilds-a330': {
    rawSha256: 'e57cde733cad823717e7be176ba278b753037402ceb2cbb14d3b3fdd3bf21b83',
    resolvedSha256: 'fc915e449d13de9daba9f4c98468bdebbc1b231eabb0f97eabe99c354766a28d',
  },
  // A380X Stable v2024.1.0, 2026-12-23: selected heading in degrees,
  // altitude slot 3, parked checks and remaining flight verification.
  'bundled/msfs/fbw-a380x': {
    rawSha256: '1d20570b767ba0269189bc2e934664a9bd154251c794532ef548b8cf2af4b07b',
    resolvedSha256: '4d65edeb74d67f03f7c5ffa73ff098450797528e4f4705c20959b8a6a41f9eb9',
  },
  // Experimental Synaptic A220-300 profile from the developer's public input reference.
  'bundled/msfs/synaptic-a220': {
    rawSha256: '789bafafc932d68732e91ec707133422e2155053475c93a8ef5a32d40ec541f6',
    resolvedSha256: '0131101234eb5c9e8e510b5a4346eab99a5241aaa094696f42c5a4d8f09481cd',
  },
  // The generic X-Plane fallback no longer assumes two engines. Reviewed 11 December 2026:
  // stock gear, one-notch flap and exterior light commands, with their Commands.txt source.
  // 12 December 2026: meta.status is experimental, like the other X-Plane profiles, until
  // those untested commands are exercised in the simulator; nothing else changed.
  'bundled/xplane/generic': {
    rawSha256: 'ba35150397878c05ea77731cc103c99b33f0f180ea76e2ae4971d943079e9f00',
    resolvedSha256: '9980131791da24d9ef522597205e381342706998b3f08ba7a0c9e9ee04e43688',
  },
  // 21 December 2026: added the X-Plane COM1/2 and NAV1/2 provenance for both 737s
  // and COM1/2 for the A330. Removing just that source restores all six prior hashes.
  'bundled/xplane/laminar-737-800': {
    rawSha256: '1ca17f676ed6dc90d991a83479f2ff83be35a2bfa504d4a344a7e874cedb6bc9',
    resolvedSha256: '1c327c15b764a6d3373532a763eb38e709376b4aec77f9ded2de462419cb2eee',
  },
  // Published flap positions and gear and flap-lever routes; cockpit controls moved
  // to the readback-confirmed laminar-a330-300 integration. Reviewed 11 December 2026: the
  // resolved export inherits the generic stock light routes, a null lastVerified and the
  // generic key order. Its own routes are unchanged and its catalogue keeps its light actions.
  'bundled/xplane/laminar-a330-300': {
    rawSha256: '23d15872f3968b4ca38de936f0b01fcc28d8830a8f2208f424b129486b7bab08',
    resolvedSha256: '1824799e4e9d6c69582107855a2cfb5f3bfe3ab59e7bd295be681406078476bf',
  },
  // 23 December 2026. ToLiss A319/A320/A321 file and ICAO rules, product
  // references and verification limits. Live VHF evidence remains A320neo.
  'bundled/xplane/toliss-a320-family': {
    rawSha256: '1cb1544d448637df166b78e937e1cc5d94a72c1ee56deaeb99f0231f30b34e83',
    resolvedSha256: '0ebdb37d173abe560151f0ccde50449dfa5af89127374db7abdc1c7737d0c397',
  },
  // 23 December 2026. Parked 4.05.33 flap verification and provenance.
  // Reverting those fields and the dates reproduces both previous hashes.
  'bundled/xplane/zibo-737-800': {
    rawSha256: 'd4aa8be133595bd42e601b7f74510eaa605f2eeb259d559e6730f1538d6b5206',
    resolvedSha256: 'ae0dba862f29c5365e742123c8074af5da1a938dcd908f5ed2f6ce50ec55d89e',
  },
};
module.exports = { projectPreExecutionCatalogue, projectPreSurfaceCorrectionProfile, executionBaseline, reviewedProfileFingerprints };
