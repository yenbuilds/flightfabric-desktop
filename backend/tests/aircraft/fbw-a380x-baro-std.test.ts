import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBarometerExecution } from '../../aircraft/recipes/barometer-execution.js';
import type { SimConnectSequenceActionRoute } from '../../aircraft/integration-engine/integration-types.js';
const { defaultAircraftIntegrationRegistry, createAircraftIntegrationRegistry } = require('../../aircraft/integration-engine');
const { SimConnectTelemetryProvider } = require('../../telemetry-provider/simconnect-telemetry-provider');
const loader = require('../../aircraft/profiles/aircraft-profile-loader');
const profileKey = 'bundled/msfs/fbw-a380x';
const routeFor = (target = 'both') => defaultAircraftIntegrationRegistry.resolveForProfile(profileKey)
  .actions[`baro.${target}.std`].routes[0];

type StdRequest = Parameters<NonNullable<ReturnType<typeof resolveBarometerExecution>>['execute']>[0];
function executeStd(route: SimConnectSequenceActionRoute,
  decoded: NonNullable<ReturnType<StdRequest['capture']>>['decoded'],
  request: Pick<StdRequest, 'sendEvent' | 'now' | 'sleep' | 'findException' | 'isCurrent'>) {
  const execution = resolveBarometerExecution(undefined, route);
  assert.ok(execution);
  const unexpected = () => assert.fail('STD only needs decoded panel fields and SimConnect events');
  return execution.execute({ ...request, capture: () => ({ decoded, raw: unexpected }),
    setNamedVar: unexpected, executeCode: unexpected });
}

function harness() {
  let time = 10000, active = true;
  const calls: any[] = [], state = { captain: { ready: true, satisfied: false, updatedAt: time },
    firstOfficer: { ready: true, satisfied: false, updatedAt: time } };
  const read = (id: string) => {
    const [, side, field] = id.split('.');
    const panel = state[side];
    return { observed: field === 'active' ? panel.ready : panel.satisfied, updatedAtMs: panel.updatedAt, fresh: true };
  };
  const params = { isCurrent: () => active,
    now: () => time, sleep: async (ms) => { time += ms; },
    sendEvent: async (name, value) => {
      calls.push({ name, value }); time++;
      const side = name.includes('_L_') ? 'captain' : 'firstOfficer';
      assert.ok(name.endsWith('_BARO_PUSH'));
      state[side].satisfied = true; state[side].updatedAt = time;
      return { ok: true, sendIds: [10 + calls.length, 20 + calls.length] };
    },
  };
  return { state, calls, params, retire: () => { active = false; },
    run: (overrides: Record<string, any> = {}) => {
      const { target = 'both', route = routeFor(target), ...execution } = overrides;
      return executeStd(route, read, { ...params, ...execution });
    } };
}

test('A380 STD reads each selected active panel and ignores hidden numeric pressure', async () => {
  const samples = Object.fromEntries(['captain', 'firstOfficer'].flatMap(side => ['active', 'std'].map(property =>
    [`baro.${side}.${property}`, { observed: property === 'active', updatedAtMs: 10000, fresh: true }])));
  const calls = [];
  const run = (now: number, target = 'both') => executeStd(routeFor(target), id => samples[id], {
    now: () => now, isCurrent: () => true,
    sendEvent: async (name, value) => { calls.push({ name, value }); return { ok: false }; },
  });
  assert.equal((await run(12001)).code, 'baro_unavailable');
  assert.equal((await run(9999)).code, 'baro_unavailable');
  delete samples['baro.firstOfficer.std'];
  assert.equal((await run(10000)).code, 'baro_unavailable');
  assert.deepEqual(calls, []);
  assert.equal((await run(10000, 'captain')).code, 'baro_write_rejected');
  assert.deepEqual(calls, [{ name: 'A32NX.FCU_EFIS_L_BARO_PUSH', value: 0 }]);
});

test('EFIS STD selection uses declared associations and preserves false and zero expectations', async () => {
  // Direct engine-unit fixture: these neutral associations are not an additional
  // registered aircraft recipe. The registry still authorizes only reviewed STD routes.
  let time = 10000;
  const route: SimConnectSequenceActionRoute = {
    id: 'test.outputs.reset', transport: 'simconnect-sequence', baro: { target: 'both', operation: 'std' },
    operations: [{ type: 'event', name: 'RESET_CHANNEL_BETA', value: 2 },
      { type: 'event', name: 'RESET_CHANNEL_ALPHA', value: 0 }],
    efisStdSelection: { freshnessMs: 1200, targets: [
      { id: 'alpha', operationIndex: 0, prerequisiteFieldIds: ['test.alphaLocked'], readbackFieldId: 'test.enabled' },
      { id: 'beta', operationIndex: 1, prerequisiteFieldIds: ['test.betaLocked'], readbackFieldId: 'test.count' },
    ] },
    readbacks: [
      { fieldId: 'test.alphaLocked', expectedValue: false, timeoutMs: 250, freshness: 'field' as const },
      { fieldId: 'test.enabled', expectedValue: false, timeoutMs: 250, freshness: 'field' as const },
      { fieldId: 'test.betaLocked', expectedValue: false, timeoutMs: 250, freshness: 'field' as const },
      { fieldId: 'test.count', expectedValue: 0, timeoutMs: 250, freshness: 'field' as const },
    ],
  };
  const observations: Record<string, { observed: unknown; fresh: boolean; updatedAtMs: number }> = {
    'test.alphaLocked': { observed: false, fresh: true, updatedAtMs: time },
    'test.betaLocked': { observed: false, fresh: true, updatedAtMs: time },
    'test.enabled': { observed: true, fresh: true, updatedAtMs: time },
    'test.count': { observed: 2, fresh: true, updatedAtMs: time },
  };
  const calls = [];
  const run = () => executeStd(route, id => observations[id], { isCurrent: () => true,
    now: () => time, sleep: async ms => { time += ms; }, sendEvent: async (name, value) => {
      calls.push({ name, value }); time++;
      const field = name === 'RESET_CHANNEL_BETA' ? 'test.enabled' : 'test.count';
      observations[field] = { observed: field === 'test.enabled' ? false : 0, fresh: true, updatedAtMs: time };
      return { ok: true };
    } });
  observations['test.count'].observed = '0';
  assert.equal((await run()).code, 'baro_unavailable', 'numeric-looking text cannot satisfy a numeric observation');
  assert.deepEqual(calls, []);
  observations['test.count'].observed = 2;
  assert.deepEqual(await run(), { ok: true, code: 'executed', executionStarted: true, noOp: false,
    baro: { target: 'both', mode: 'std', confirmedSides: ['alpha', 'beta'] } });
  assert.deepEqual(calls, [{ name: 'RESET_CHANNEL_BETA', value: 2 }, { name: 'RESET_CHANNEL_ALPHA', value: 0 }]);
  assert.equal((await run()).noOp, true);
  assert.equal(calls.length, 2);
});

test('A380 uses PUSH for both STD controls and repeated requests do not toggle back', async () => {
  const h = harness();
  const result = await h.run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.baro.confirmedSides, ['captain', 'firstOfficer']);
  assert.deepEqual(h.calls, ['L', 'R'].map(side => ({ name: `A32NX.FCU_EFIS_${side}_BARO_PUSH`, value: 0 })));
  assert.equal((await h.run()).noOp, true);
  assert.equal(h.calls.length, 2);
});

test('A380 mixed and single-side settings change only the requested side needing STD', async () => {
  const h = harness(); h.state.captain.satisfied = true;
  assert.equal((await h.run()).ok, true);
  assert.deepEqual(h.calls, [{ name: 'A32NX.FCU_EFIS_R_BARO_PUSH', value: 0 }]);
  for (const target of ['captain', 'firstOfficer']) {
    const single = harness(); assert.equal((await single.run({ target })).ok, true);
    assert.equal(single.calls.length, 1);
    assert.equal(single.state[target === 'captain' ? 'firstOfficer' : 'captain'].satisfied, false);
  }
});

test('A380 linked EFIS feedback can satisfy the other side without another write', async () => {
  const h = harness();
  const result = await h.run({ sendEvent: async (name, value) => {
    const ack = await h.params.sendEvent(name, value);
    h.state.firstOfficer = { ...h.state.captain };
    return ack;
  } });
  assert.equal(result.ok, true); assert.equal(h.calls.length, 1);
});

test('A380 needs newer STD feedback on each changed side and reports partial confirmation without retry', async () => {
  const h = harness();
  // Let confirmation expire before the frozen observations reach their freshness limit.
  const route = structuredClone(routeFor());
  for (const readback of route.readbacks) readback.timeoutMs = 1500;
  const result = await h.run({ route, sendEvent: async (name, value) => {
    if (name.includes('_L_')) return h.params.sendEvent(name, value);
    h.calls.push({ name, value }); h.state.firstOfficer.satisfied = true; // old timestamp cannot confirm
    return { ok: true };
  } });
  assert.equal(result.ok, false); assert.equal(result.code, 'baro_readback_timeout');
  assert.deepEqual(result.baro.confirmedSides, ['captain']); assert.equal(h.calls.length, 2);
});

test('a selected field becoming stale after the first write prevents the second write and any confirmation', async () => {
  for (const staleField of ['baro.firstOfficer.active', 'baro.firstOfficer.std']) {
    let time = 10000;
    const route = routeFor();
    const samples = Object.fromEntries(['captain', 'firstOfficer'].flatMap(side => ['active', 'std'].map(property =>
      [`baro.${side}.${property}`, { observed: property === 'active', updatedAtMs: time, fresh: true }])));
    const calls = [];
    const result = await executeStd(route, id => samples[id], { isCurrent: () => true,
      now: () => time, sleep: async ms => { time += ms; }, sendEvent: async (name, value) => {
        calls.push({ name, value }); time++;
        samples['baro.captain.std'] = { observed: true, updatedAtMs: time, fresh: true };
        samples[staleField].fresh = false;
        return { ok: true };
      } });
    assert.equal(result.code, 'baro_unavailable', staleField);
    assert.deepEqual(result.baro.confirmedSides, [], staleField);
    assert.deepEqual(calls, [{ name: 'A32NX.FCU_EFIS_L_BARO_PUSH', value: 0 }]);
  }
});

test('A380 rejects unavailable panels, failed writes, SimConnect exceptions and retired profiles', async () => {
  const off = harness(); off.state.firstOfficer.ready = false;
  assert.equal((await off.run()).code, 'baro_unavailable'); assert.equal(off.calls.length, 0);
  for (const fault of ['ack', 'exception', 'profile', 'power']) {
    const h = harness(); let exception = false;
    const result = await h.run({ findException: (ids) => exception && ids.includes(11) ? { exception: 1 } : null,
      sendEvent: async (name, value) => {
        const ack = await h.params.sendEvent(name, value);
        if (fault === 'ack') return { ok: false };
        if (fault === 'exception') exception = true;
        if (fault === 'profile') h.retire();
        if (fault === 'power') h.state.firstOfficer.ready = false;
        return ack;
      } });
    assert.equal(result.ok, false, fault); assert.equal(h.calls.length, 1, fault);
    if (fault === 'profile' || fault === 'exception') assert.deepEqual(result.baro.confirmedSides, [], fault);
  }
});

test('A380 STD ships the independently reviewed PUSH mapping and remains exact-profile scoped', () => {
  const source = defaultAircraftIntegrationRegistry.resolveForProfile(profileKey);
  assert.equal(defaultAircraftIntegrationRegistry.resolveForProfile('local/msfs/fbw-a380x'), null);
  // A380X's published API selects STD with PUSH; A32NX uses the reverse.
  // Keep this independent expected mapping outside the generalized registry.
  const sides = { captain: ['L'], firstOfficer: ['R'], both: ['L', 'R'] };
  for (const [target, letters] of Object.entries(sides)) {
    const action = source.actions[`baro.${target}.std`];
    assert.deepEqual(action.routes[0].operations,
      letters.map(side => ({ type: 'event', name: `A32NX.FCU_EFIS_${side}_BARO_PUSH`, value: 0 })));
    assert.deepEqual(action.guard, { groupId: 'fbwA380x.baro', cooldownMs: 750, retry: 'never' });
  }
});

test('EFIS STD contracts reject missing, ambiguous or unrelated operations and observations', () => {
  const source = defaultAircraftIntegrationRegistry.resolveForProfile(profileKey);
  for (const change of [
    action => { action.routes[0].readbacks.pop(); },
    action => { action.routes[0].baro.operation = 'qnhHpa'; },
    action => { action.routes[0].baro.target = 'captain'; },
    action => { delete action.routes[0].efisStdSelection; },
    action => { action.routes[0].efisStdSelection.targets[1].operationIndex = 0; },
    action => { action.routes[0].efisStdSelection.targets[0].operationIndex = 2; },
    action => { action.routes[0].efisStdSelection.targets[0].prerequisiteFieldIds = ['baro.firstOfficer.active']; },
    action => { action.routes[0].efisStdSelection.targets[0].readbackFieldId = 'baro.firstOfficer.std'; },
    action => { action.routes[0].efisStdSelection.targets[0].id = 'unexpected'; },
    action => { action.routes[0].readbacks[0].expectedValue = false; },
    action => { delete action.routes[0].readbacks[0].freshness; },
    action => { action.routes[0].operations[0] = { type: 'event', name: 'A32NX.FCU_EFIS_L_BARO_PUSH', inputValue: { source: 'input' } }; },
  ]) {
    const modified = structuredClone(source); change(modified.actions['baro.both.std']);
    assert.throws(() => createAircraftIntegrationRegistry([modified]), /barometer|EFIS STD|sequence|input/i);
  }
});

test('real A380 loader and provider use decoded fresh panel fields and share one STD lock', async () => {
  loader.setActiveProfile('bundled/msfs/fbw-a380x');
  const config = loader.getLvarConfig().aircraftSpecific;
  const provider = new SimConnectTelemetryProvider(); provider._connected = true; provider._simRunning = true;
  provider._getActiveAircraftIntegrationConfig = () => config;
  provider._getAircraftIntegrationTransportCapabilities = () => ({ 'simconnect-sequence': true });
  const snapshot: any = { profileId: profileKey, status: 'running', values: {}, valueUpdatedAt: {}, snapshotSequence: 1,
    updatedAt: new Date().toISOString() };
  const refresh = (side, property, value) => {
    const field = config.confirmationFields.find(field => field.id === `baro.${side}.${property}`);
    snapshot.values[field.source.key] = value;
    snapshot.valueUpdatedAt[field.source.key] = new Date().toISOString();
    snapshot.updatedAt = new Date().toISOString(); snapshot.snapshotSequence++;
  };
  for (const side of ['captain', 'firstOfficer']) { refresh(side, 'active', 1); refresh(side, 'std', 0); }
  let release; const calls = [];
  const bridge = { getSnapshot: () => snapshot, sendEvent: async (name, value) => {
    calls.push({ name, value });
    if (!release) await new Promise(resolve => { release = resolve; });
    await new Promise(resolve => setTimeout(resolve, 2));
    refresh(name.includes('_L_') ? 'captain' : 'firstOfficer', 'std', 1);
    return { ok: true };
  } };
  const run = (actionId) => provider._executeAircraftIntegrationAction(bridge, { name: 'fbw-a380x' }, 'test', {
    profileKey, profileRevision: 1, request: { actionId } });
  const pending = run('baro.both.std');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await run('baro.captain.std')).code, 'action_in_progress');
  release(); const result = await pending;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.baro.confirmedSides, ['captain', 'firstOfficer']); assert.equal(calls.length, 2);
  assert.equal((await run('baro.firstOfficer.std')).code, 'action_cooldown');
});
