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
  assertAndRemove(projected, 'catalogue', expectedData.catalogue[definition.id], 'reviewed catalogue metadata');
  // Command bindings moved here from aircraft-command-catalogue.ts on
  // 12 December 2026; the command matrix and parity tests cover them.
  delete projected.commands;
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
      const staged = expectedData.staged[route.id];
      if (staged) {
        assertAndRemove(route, 'stagedControl', staged, `${route.id}: reviewed staged control`);
        if (definition.id === 'fenix-a32x') {
          assert.equal(route.mode, 'staged-control');
          route.mode = 'fenix-baro';
        }
      }
      const displayEntry = expectedData.displayEntry[route.id];
      if (displayEntry) assertAndRemove(route, 'displayEntry', displayEntry, `${route.id}: reviewed display entry`);
    }
  }
  for (const [actionId, descriptor] of Object.entries(definition.id === 'fbw-a380x' ? expected : {})) {
    const action = projected.actions[actionId];
    assert.equal(action.routes.length, 1, `${actionId}: one reviewed route`);
    const route = action.routes[0];
    assert.equal(route.id, `fbwA380x.${actionId}`);
    assert.deepStrictEqual(route.conditionalWrites, descriptor, `${actionId}: reviewed conditional-write descriptor`);
    delete route.conditionalWrites;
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
    assertAndRemove(projected.actions['mcp.mach.set'].guard, 'requires', [{
      fieldId: 'mcp.speed', freshness: 'field', min: 0, max: 9.99,
      failureHint: 'Select Mach mode in the MCP speed window before setting a Mach target.',
    }], 'reviewed 737 Mach mode prerequisite');
  }
  return projected;
}

function projectPreSurfaceCorrectionProfile(profile, expectedData = module.exports.executionBaseline) {
  const projected = structuredClone(profile);
  for (const addition of Object.values(expectedData.requestedControls)) {
    const index = projected.provenance?.sources?.findIndex(source => source.name === addition.provenance.name) ?? -1;
    if (index >= 0) {
      require('node:assert/strict').deepEqual(projected.provenance.sources[index], addition.provenance, 'reviewed control provenance');
      projected.provenance.sources.splice(index, 1);
    }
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
  staged: require('../fixtures/staged-control-recipes-baseline.json').recipes,
  displayEntry: require('../fixtures/guarded-display-entry-recipes-baseline.json').recipes,
};

// Compare both the loader and the packaged catalogue with the same reviewed profiles.
const reviewedProfileFingerprints = {
  ...require('../fixtures/aircraft-yaml-catalogue-baseline.json').profiles,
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
  // Gear and flap-lever routes; cockpit controls moved to the readback-confirmed laminar-737-800 integration.
  'bundled/xplane/laminar-737-800': {
    rawSha256: '68d9be5bf7ff57f6964e41e7840052457f8b891c6eab870a0f17d03b4e7e3170',
    resolvedSha256: '21b92ec6cd6106507d43a0be4752df5509699c83913cffbc6309ed27edf3c707',
  },
  // Published flap positions and gear and flap-lever routes; cockpit controls moved
  // to the readback-confirmed laminar-a330-300 integration. Reviewed 11 December 2026: the
  // resolved export inherits the generic stock light routes, a null lastVerified and the
  // generic key order. Its own routes are unchanged and its catalogue keeps its light actions.
  'bundled/xplane/laminar-a330-300': {
    rawSha256: '487cfe32e4973fa1b85e4344d01cccc3eb2c6aa1d83a3b36cafdf99f8b01be81',
    resolvedSha256: '4a2dd62cd5c68c32cfcfa0642041aef20b976cffe27871e1cff30b1f6d836a34',
  },
  // The neo type gate, with cockpit controls moved to the readback-confirmed toliss-a320-family integration.
  'bundled/xplane/toliss-a320-family': {
    rawSha256: '7efa48d56e68649985866a973bad5f3f3833846e3d683ec232ac7e9effe6212e',
    resolvedSha256: 'f006dec6ad57f4df5581c8249a0ea0ced7dbe31d85aa6c2d1bfa771a6220cd03',
  },
  // Gear and flap-lever routes; cockpit controls moved to the readback-confirmed zibo-737-800 integration.
  'bundled/xplane/zibo-737-800': {
    rawSha256: 'fa430484cbdb02f768499369204d66284648f2536f8d20401c8f02e86ae3aab6',
    resolvedSha256: 'c7b48b51640e1f275618fdd7ef6cdaa7350ab109f56d184ab96dd19716fc8254',
  },
};
module.exports = { projectPreExecutionCatalogue, projectPreSurfaceCorrectionProfile, executionBaseline, reviewedProfileFingerprints };
