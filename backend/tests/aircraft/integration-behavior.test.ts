const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultAircraftIntegrationRegistry, defineAircraftIntegration } = require('../../aircraft/integration-engine');
const { resolveProfileKeyEventPolicy, getAircraftReadbackFailureHint, resolveLightingOverlay } = require('../../aircraft/control/integration-behavior');

function changed(id, mutate) {
  const definition = structuredClone(defaultAircraftIntegrationRegistry.getById(id));
  mutate(definition.behavior, definition);
  return definition;
}

test('behavior definitions reject unsupported settings, bad ranges and invalid field references', () => {
  assert.throws(() => defineAircraftIntegration(changed('pmdg-777', behavior => {
    behavior.flightGuidanceProjection = {};
  })), /integration behavior/);
  for (const mutate of [
    behavior => { behavior.lightingOverlay.inputs.power.min = 131; },
    behavior => { behavior.lightingOverlay.outputs.nav.any[0].input = 'missing'; },
    behavior => { behavior.lightingOverlay.inputs.nav.coerceNumber = true; },
    behavior => { behavior.lightingOverlay.freshnessMs = 60001; },
  ]) assert.throws(() => defineAircraftIntegration(changed('tfdi-md-11', mutate)), /integration behavior|lighting overlay references/);
  for (const mutate of [
    behavior => { behavior.keyEventPolicy.cooldownMs = -1; },
    behavior => { behavior.keyEventPolicy.eventGroups = {}; },
    behavior => { behavior.keyEventPolicy.retry = 'automatic'; },
  ]) assert.throws(() => defineAircraftIntegration(changed('inibuilds-tristar', mutate)), /integration behavior/);
});

test('shared key-event policy and failure hints preserve exact profile and action authority', () => {
  const groups = { AP_AIRSPEED_HOLD: 'autothrottle', AP_VS_HOLD: 'verticalSpeedHold', AP_ALT_HOLD: 'altitudeHold',
    AP_MACH_HOLD: 'machHold', AP_HDG_HOLD: 'headingHold', TOGGLE_FLIGHT_DIRECTOR: 'flightDirector', AP_MASTER: 'apMaster',
    AUTOPILOT_OFF: 'apMaster', AP_APR_HOLD: 'app', AP_LOC_HOLD: 'loc', AP_NAV1_HOLD: 'nav1', TOGGLE_WATER_RUDDER: 'ins', AP_BC_HOLD: 'backcourse' };
  for (const [eventName, groupId] of Object.entries(groups)) {
    assert.deepEqual(resolveProfileKeyEventPolicy('bundled/msfs/inibuilds-tristar', eventName), {
      groupId, cooldownMs: 600, inFlightError: 'The TriStar AFCS control is already being sent.',
      cooldownError: 'Wait briefly before sending the TriStar AFCS control again.',
    });
    assert.equal(resolveProfileKeyEventPolicy('local/msfs/inibuilds-tristar', eventName), null);
    assert.equal(resolveProfileKeyEventPolicy('bundled/msfs/fbw-a32nx', eventName), null);
  }
  for (const name of ['toString', 'constructor', 'AP_UNKNOWN']) assert.equal(resolveProfileKeyEventPolicy('bundled/msfs/inibuilds-tristar', name), null);
  assert.match(getAircraftReadbackFailureHint('pmdg-777', 'controls.parkingBrake.set'), /^ PMDG Realistic parking-brake mode/);
  assert.equal(getAircraftReadbackFailureHint('pmdg-737', 'controls.parkingBrake.set'), '');
  assert.equal(getAircraftReadbackFailureHint('pmdg-777', 'controls.parkingBrakeWrong.set'), '');
});

test('lighting metadata retains own-field freshness, strict selector values, power and trusted profile checks', () => {
  const now = 10000;
  const values = {
    aircraft_specific_lights_nav: 0, aircraft_specific_lights_beacon: 0, aircraft_specific_lights_strobe: 1,
    aircraft_specific_lights_logo: 1, aircraft_specific_lights_landing_left_position: 0, aircraft_specific_lights_landing_right_position: 2,
    aircraft_specific_lights_nose_position: 1, aircraft_specific_lights_turnoff_left: 0, aircraft_specific_lights_turnoff_right: 1,
    aircraft_specific_systems_bus_voltage: '115',
  };
  const baseline = { profileId: 'bundled/msfs/tfdi-md-11', status: 'running', values,
    valueUpdatedAt: Object.fromEntries(Object.keys(values).map(key => [key, new Date(now).toISOString()])) };
  assert.deepEqual(resolveLightingOverlay(baseline, 'tfdi-md-11', now), {
    nav: true, beacon: true, strobe: false, logo: true, landing: true, taxi: true, turnoff: true,
  });
  for (const mutate of [
    snapshot => { snapshot.profileId = 'local/msfs/tfdi-md-11'; },
    snapshot => { snapshot.status = 'connecting'; },
    snapshot => { snapshot.values.aircraft_specific_systems_bus_voltage = 89; },
    snapshot => { snapshot.values.aircraft_specific_lights_nav = '0'; },
    snapshot => { snapshot.values.aircraft_specific_lights_nose_position = 3; },
    snapshot => { snapshot.valueUpdatedAt.aircraft_specific_lights_nav = new Date(now - 2501).toISOString(); },
    snapshot => { snapshot.valueUpdatedAt.aircraft_specific_lights_nav = new Date(now + 5001).toISOString(); },
    snapshot => { delete snapshot.valueUpdatedAt.aircraft_specific_lights_nav; },
  ]) {
    const snapshot = structuredClone(baseline); mutate(snapshot);
    assert.equal(resolveLightingOverlay(snapshot, 'tfdi-md-11', now), null);
  }
  assert.equal(resolveLightingOverlay(baseline, 'pmdg-777', now), null);
});

export {};
