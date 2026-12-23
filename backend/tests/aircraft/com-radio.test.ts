const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeComFrequencyMhz } = require('../../utils/radio-frequency');
const { captureComRadio, executeComRadioTransaction, COM_RADIO_DEFINITIONS } = require('../../telemetry-provider/com-radio-control');
const { defaultAircraftIntegrationRegistry, createAircraftIntegrationRegistry } = require('../../aircraft/integration-engine');
const { buildAircraftControlCapabilities, executeAircraftCommand } = require('../../aircraft/control/aircraft-control-service');
const { SimConnectTelemetryProvider } = require('../../telemetry-provider/simconnect-telemetry-provider');
const { LvarSidecarBridge } = require('../../telemetry-provider/lvar-sidecar-bridge');
const PROFILE = { id: 'fbw-a32nx', simulator: 'msfs', _profileKey: 'bundled/msfs/fbw-a32nx',
  integration: { aircraftSpecific: { adapter: 'fbw-a32nx' }, controls: { genericFallback: false } } };
const capabilities = { actionTypes: ['aircraft-integration'], integrationTransports: ['simconnect-sequence'] };

function harness() {
  let time = 1000;
  let active = true;
  const calls: { name: string; value: number }[] = [];
  const state = { installed: true, status: 0, spacingMode: 1, activeMhz: 121.7, standbyMhz: 123.45,
    updatedAt: { installed: time, status: time, spacingMode: time, activeMhz: time, standbyMhz: time } };
  const params = {
    index: 1, operation: 'switchTo', value: 123.005,
    capture: () => structuredClone(state), isCurrent: () => active, now: () => time,
    sleep: async (ms) => { time += ms; },
    sendEvent: async (name, value) => {
      calls.push({ name, value }); time += 1;
      if (name.includes('SET_HZ')) { state.standbyMhz = value / 1000000; state.updatedAt.activeMhz = state.updatedAt.standbyMhz = time; }
      else { [state.activeMhz, state.standbyMhz] = [state.standbyMhz, state.activeMhz];
        state.updatedAt.activeMhz = state.updatedAt.standbyMhz = time; }
      return { ok: true, sendId: calls.length };
    },
  };
  return { params, state, calls, run: (overrides = {}) => executeComRadioTransaction({ ...params, ...overrides }),
    retire: () => { active = false; } };
}

test('COM validation preserves channel designators and never rounds invalid or incompatible input', () => {
  for (const mhz of [118, 118.005, 123.01, 123.015, 123.025, 123.45, 136.99]) assert.equal(normalizeComFrequencyMhz(mhz), mhz);
  for (const mhz of [117.995, 137, 123.02, 123.045, 123.07, 123.095, 123.456, '123.45', NaN]) assert.equal(normalizeComFrequencyMhz(mhz), null);
  assert.equal(normalizeComFrequencyMhz(123.45, 0), 123.45);
  assert.equal(normalizeComFrequencyMhz(123.005, 0), null);
  for (const mode of [null, undefined, '0', true, 2]) {
    if (mode !== undefined) assert.equal(normalizeComFrequencyMhz(123.005, mode), null);
  }
});

test('COM freshness is per field, clears missing timestamps and honors disconnects', () => {
  const samples = Object.fromEntries(COM_RADIO_DEFINITIONS.filter((field) => field.name.startsWith('com1')).map((field) => [field.name,
    { value: field.name.endsWith('Installed') ? true : field.name.endsWith('SpacingMode') ? 1 : field.name.endsWith('Status') ? 0 : 123.45,
      updatedAt: new Date(1000).toISOString() }]));
  assert.equal(captureComRadio(samples, 'running', 1, 1000).activeMhz, 123.45);
  assert.equal(captureComRadio(samples, 'running', 1, 1200, 1050).activeMhz, null, 'previous simulator session');
  samples.com1ActiveMhz.updatedAt = null;
  assert.equal(captureComRadio(samples, 'running', 1, 1000).activeMhz, null);
  assert.equal(captureComRadio(samples, 'running', 1, 3001).standbyMhz, null);
  assert.equal(captureComRadio(samples, 'disconnected', 1, 1000).installed, null);
  assert.equal(captureComRadio(samples, 'running', 1, 999).standbyMhz, null);
});

test('COM1 and COM2 switch-to confirm standby before one swap and confirm both resulting banks', async () => {
  for (const index of [1, 2]) {
    const h = harness();
    const result = await h.run({ index });
    assert.equal(result.ok, true);
    assert.deepEqual(h.calls, [{ name: index === 1 ? 'COM_STBY_RADIO_SET_HZ' : 'COM2_STBY_RADIO_SET_HZ', value: 123005000 },
      { name: `COM${index}_RADIO_SWAP`, value: 0 }]);
    assert.deepEqual(result.radio, { index, bank: 'active', frequencyMhz: 123.005 });
    assert.equal(h.state.standbyMhz, 121.7);
    assert.equal(result.transportAcknowledged, undefined);
  }
});

test('native snapshots require per-field timestamps from the current aircraft generation', () => {
  const provider = new SimConnectTelemetryProvider();
  const timestamp = new Date().toISOString();
  provider._rustSimvarBridge = { getSnapshot: () => ({ status: 'running' }) };
  const values = { com1Installed: 1, com1Status: 0, com1SpacingMode: 1, com1ActiveMhz: 121.7, com1StandbyMhz: 123.005 };
  const valueUpdatedAt = Object.fromEntries(Object.keys(values).map((key) => [key, timestamp]));
  provider._handleRustSimvarSnapshot({ values, valueUpdatedAt, updatedAt: timestamp });
  assert.equal(provider._captureComRadioState(1).installed, true, 'native boolean coercion');
  assert.equal(provider._captureComRadioState(1).standbyMhz, 123.005);
  provider._handleRustSimvarSnapshot({ values, valueUpdatedAt: { ...valueUpdatedAt, com1StandbyMhz: null }, updatedAt: timestamp });
  assert.equal(provider._captureComRadioState(1).standbyMhz, null, 'aggregate timestamp cannot refresh a missing field');
  provider._rustControlReadbackNotBeforeMs = Date.parse(timestamp) + 1;
  provider._handleRustSimvarSnapshot({ values, valueUpdatedAt, updatedAt: timestamp });
  assert.equal(provider._captureComRadioState(1).activeMhz, null, 'retired generation cannot authorize tuning');
});

test('standby tuning never swaps; swap readback reports actual active; same targets are no-ops', async () => {
  const h = harness();
  assert.equal((await h.run({ operation: 'setStandby' })).radio.bank, 'standby');
  assert.equal(h.state.activeMhz, 121.7);
  assert.equal(h.calls.length, 1);
  assert.equal((await h.run({ operation: 'setStandby' })).noOp, true);
  assert.equal((await h.run({ operation: 'swap' })).radio.frequencyMhz, 123.005);
  assert.equal((await h.run()).noOp, true);
  assert.equal(h.calls.length, 2);
  h.state.standbyMhz = h.state.activeMhz;
  assert.equal((await h.run({ operation: 'swap' })).noOp, true);
  assert.equal(h.calls.length, 2, 'identical banks need no swap or later confirmation');
});

test('each COM write needs both bank samples strictly after that write', async () => {
  for (const stage of ['setStandby', 'swap', 'switchTo-standby', 'switchTo-swap']) {
    for (const field of ['activeMhz', 'standbyMhz']) {
      const h = harness();
      const secondStep = stage === 'switchTo-swap';
      await h.params.sleep(100);
      const result = await h.run({
        index: 2,
        operation: stage.startsWith('switchTo') ? 'switchTo' : stage,
        sendEvent: async (name, value) => {
          const sent = h.params.now();
          const ack = await h.params.sendEvent(name, value);
          if (secondStep && h.calls.length === 1) {
            // The first readbacks arrive before the acknowledgement. A later
            // sample can still predate the second dispatch.
            await h.params.sleep(100);
          } else {
            // A matching sample newer than the baseline was already in transit.
            h.state.updatedAt[field] = sent - 20;
          }
          return ack;
        },
      });
      assert.equal(result.code, 'radio_readback_timeout', stage + ' ' + field);
      assert.equal(h.calls.length, secondStep ? 2 : 1, 'no retry or unconfirmed transfer');
    }
  }
});

test('a delayed timer cannot turn a late COM standby change into a swap', async () => {
  const h = harness();
  const result = await h.run({
    sendEvent: async (name, value) => {
      const prior = h.state.standbyMhz;
      const ack = await h.params.sendEvent(name, value);
      h.state.standbyMhz = prior;
      return ack;
    },
    sleep: async () => {
      await h.params.sleep(2600);
      h.state.standbyMhz = h.calls[0].value / 1000000;
      h.state.updatedAt.activeMhz = h.state.updatedAt.standbyMhz = h.params.now();
    },
  });
  assert.equal(result.code, 'radio_readback_timeout');
  assert.deepEqual(h.calls.map(call => call.name), ['COM_STBY_RADIO_SET_HZ']);
});

test('same-millisecond COM readbacks wait for the next sample without repeating the write', async () => {
  const h = harness();
  await h.params.sleep(100);
  let polls = 0;
  const result = await h.run({
    sendEvent: async (name, value) => {
      const sent = h.params.now();
      const ack = await h.params.sendEvent(name, value);
      h.state.updatedAt.activeMhz = h.state.updatedAt.standbyMhz = sent;
      return ack;
    },
    sleep: async ms => {
      await h.params.sleep(ms);
      polls++;
      h.state.updatedAt.activeMhz = h.state.updatedAt.standbyMhz = h.params.now();
    },
  });
  assert.equal(result.ok, true);
  assert.equal(polls, 2, 'standby and swap each wait for an unambiguous sample');
  assert.deepEqual(h.calls.map(call => call.name), ['COM_STBY_RADIO_SET_HZ', 'COM1_RADIO_SWAP']);
});

test('invalid channels, missing power or stale banks reject before dispatch', async () => {
  for (const patch of [{ installed: false }, { status: 2 }, { spacingMode: null }, { standbyMhz: null }, { activeMhz: null }, { spacingMode: 0 }]) {
    const h = harness(); Object.assign(h.state, patch);
    assert.equal((await h.run()).ok, false);
    assert.equal(h.calls.length, 0);
  }
  const h = harness(); assert.equal((await h.run({ value: 123.02 })).code, 'invalid_radio_channel');
  assert.equal(h.calls.length, 0);
  h.state.spacingMode = 0; h.state.standbyMhz = 123.005;
  assert.equal((await h.run({ operation: 'swap' })).code, 'invalid_radio_channel');
  assert.equal(h.calls.length, 0);
});

test('rejected, absent, rounded or old standby readback never causes a swap or retry', async () => {
  for (const mode of ['rejected', 'absent', 'rounded', 'old']) {
    const h = harness();
    const result = await h.run({ sendEvent: async (name, value) => {
      h.calls.push({ name, value });
      if (mode === 'old') h.state.standbyMhz = 123.005;
      if (mode === 'rounded') { h.state.standbyMhz = 123; h.state.updatedAt.standbyMhz += 1; }
      return { ok: mode !== 'rejected' };
    } });
    assert.equal(result.ok, false, mode); assert.equal(h.calls.length, 1, mode);
  }
});

test('aircraft, spacing and manual bank changes between tune and swap stop remaining writes', async () => {
  for (const change of ['aircraft', 'spacing', 'active']) {
    const h = harness();
    const result = await h.run({ sendEvent: async (name, value) => {
      const ack = await h.params.sendEvent(name, value);
      if (change === 'aircraft') h.retire();
      if (change === 'spacing') h.state.spacingMode = 0;
      if (change === 'active') h.state.activeMhz = 122.8;
      return ack;
    } });
    assert.equal(result.ok, false, change); assert.equal(h.calls.length, 1, change);
  }
});

test('failed swap identifies confirmed standby and cannot be mistaken for a completed switch', async () => {
  for (const failSwap of ['reject', 'no-readback', 'standby-wrong']) {
    const h = harness();
    const result = await h.run({ sendEvent: async (name, value) => {
      if (name.includes('SET_HZ')) return h.params.sendEvent(name, value);
      h.calls.push({ name, value });
      if (failSwap === 'standby-wrong') { h.state.activeMhz = 123.005; h.state.updatedAt.activeMhz += 1; }
      return { ok: failSwap !== 'reject' };
    } });
    assert.equal(result.ok, false); assert.equal(result.executionStarted, true);
    assert.match(result.error, /Standby tuning was confirmed/); assert.equal(h.calls.length, 2);
  }
});

test('known native rejection overrides matching radio readback', async () => {
  const h = harness(); const result = await h.run({ findException: (ids) => ids.length ? { exception: 3 } : null });
  assert.equal(result.code, 'radio_write_rejected'); assert.equal(h.calls.length, 1);
});

test('rejections correlate against mapping packets as well as the final transmit packet', async () => {
  const h = harness();
  const result = await h.run({
    sendEvent: async (name, value) => {
      await h.params.sendEvent(name, value);
      return { ok: true, sendId: 22, sendIds: [21, 22] };
    },
    findException: (ids) => ids.includes(21) ? { exception: 3, sendId: 21 } : null,
  });
  assert.equal(result.code, 'radio_write_rejected');
  assert.equal(h.calls.length, 1, 'a rejected mapping packet must prevent the remaining swap');
});

test('COM transactions pass exact Hz through the real sidecar bridge validator', async () => {
  for (const index of [1, 2]) {
    const h = harness();
    const bridge = new LvarSidecarBridge();
    bridge._sendWithAck = async (message, ackType) => {
      assert.equal(ackType, 'sendEventAck');
      assert.equal(message.type, 'sendEvent');
      return h.params.sendEvent(message.name, message.value);
    };
    const result = await h.run({ index, sendEvent: bridge.sendEvent.bind(bridge) });
    assert.equal(result.ok, true, result.error);
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[0].value, 123005000);
    assert.equal(result.radio.frequencyMhz, 123.005);
  }
});

test('standby tuning requires a new and unchanged active bank, including on standby-only commands', async () => {
  for (const stale of [true, false]) {
    const h = harness();
    const result = await h.run({ operation: 'setStandby', sendEvent: async (name, value) => {
      const prior = h.state.updatedAt.activeMhz;
      const ack = await h.params.sendEvent(name, value);
      if (stale) h.state.updatedAt.activeMhz = prior;
      else h.state.activeMhz = 122.8;
      return ack;
    } });
    assert.equal(result.code, stale ? 'radio_readback_timeout' : 'radio_changed');
    assert.equal(h.calls.length, 1);
  }
});

test('direct COM switching is specific to reviewed profiles and malformed contracts are rejected', () => {
  const source = defaultAircraftIntegrationRegistry.resolveForProfile(PROFILE._profileKey);
  for (const candidate of [PROFILE, { ...PROFILE, _profileKey: 'local/msfs/fbw-a32nx' },
    { id: 'generic', simulator: 'msfs' }, { id: 'pmdg-737', simulator: 'msfs', _profileKey: 'bundled/msfs/pmdg-737', integration: { aircraftSpecific: { adapter: 'pmdg-737' } } }]) {
    const commands = buildAircraftControlCapabilities(candidate, { capabilities }).aircraftCommands.commands.filter((command) => command.id.startsWith('radios.com'));
    if (candidate.id === 'pmdg-737') {
      assert.deepEqual(commands.map(command => command.id), ['radios.com1.setStandby', 'radios.com1.swap',
        'radios.com2.setStandby', 'radios.com2.swap']);
      assert.ok(commands.every(command => command.msfsRadio));
    } else assert.equal(commands.length, candidate === PROFILE ? 6 : 0);
  }
  for (const mutate of [
    (route) => { route.operations[0].name = 'COM_RADIO_SET_HZ'; },
    (route) => { route.confirmation = 'transport-acknowledged'; delete route.readback; },
    (route) => { route.comRadio.index = 3; },
  ]) {
    const invalid = structuredClone(source); mutate(invalid.actions['radios.com1.switchTo'].routes[0]);
    assert.throws(() => createAircraftIntegrationRegistry([invalid]), /COM radio contract|acknowledgement contract/);
  }
});

test('revoking panel approval during bridge startup or standby tuning stops remaining COM writes', async () => {
  for (const stage of ['startup', 'standby']) {
    const provider = new SimConnectTelemetryProvider();
    const h = harness();
    provider._connected = true; provider._simRunning = true;
    provider._getActiveAircraftIntegrationConfig = () => ({});
    provider._getAircraftIntegrationTransportCapabilities = () => ({ 'simconnect-sequence': true });
    provider._captureComRadioState = h.params.capture;
    let approved = true;
    let release: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let reached: () => void;
    const waiting = new Promise<void>(resolve => { reached = resolve; });
    provider._lvarBridge = {
      setNamedVar: async () => ({ ok: true }),
      sendEvent: async (name, value) => {
        const ack = await h.params.sendEvent(name, value);
        if (stage === 'standby') { reached(); await pending; }
        return ack;
      },
    };
    provider._ensureControlWriteBridge = async () => {
      if (stage === 'startup') { reached(); await pending; }
      return provider._lvarBridge;
    };
    const command = provider.executeAircraftControlAction({ type: 'aircraft-integration', name: 'fbw-a32nx' }, {
      profileKey: PROFILE._profileKey, profileRevision: 1, request: { actionId: 'radios.com1.switchTo', value: 123.005 },
      validateContext: () => approved ? null : { code: 'auth_required', error: 'Permission revoked' },
    });
    await Promise.race([waiting, command.then(() => assert.fail('radio command ended before the pending step'))]);
    approved = false;
    release!();
    const result = await command;
    assert.equal(result.ok, false);
    assert.equal(result.code, stage === 'startup' ? 'auth_required' : 'stale_radio_context');
    assert.deepEqual(h.calls.map(call => call.name), stage === 'startup' ? [] : ['COM_STBY_RADIO_SET_HZ']);
    assert.equal(provider._aircraftIntegrationActionsInFlight.size, 0);
  }
});

test('real provider and command service share a per-radio lock and return observed result metadata', async (t) => {
  const h = harness(); const provider = new SimConnectTelemetryProvider();
  t.mock.timers.enable({ apis: ['Date'], now: h.params.now() });
  provider.aircraftControlCapabilities = capabilities;
  provider._connected = true; provider._simRunning = true;
  provider._getActiveAircraftIntegrationConfig = () => ({});
  provider._getAircraftIntegrationTransportCapabilities = () => ({ 'simconnect-sequence': true });
  provider._captureComRadioState = h.params.capture;
  let release;
  const bridge = { setNamedVar: async () => ({ ok: true }), sendEvent: async (name, value) => {
    await new Promise((resolve) => { release = resolve; });
    t.mock.timers.tick(1);
    return h.params.sendEvent(name, value);
  } };
  provider._lvarBridge = bridge;
  const run = (operation, value?) => provider._executeAircraftIntegrationAction(bridge, { name: 'fbw-a32nx' }, 'test', {
    profileKey: PROFILE._profileKey, profileRevision: 1, request: { actionId: `radios.com1.${operation}`, value },
  });
  const pending = run('setStandby', 123.005);
  assert.equal((await run('swap')).code, 'action_in_progress');
  release(); assert.equal((await pending).radio.frequencyMhz, 123.005);
  assert.equal((await run('swap')).code, 'action_cooldown');
  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const interrupted = run('switchTo', 123.025);
  provider._simConnectionEpoch = (provider._simConnectionEpoch || 0) + 1;
  release();
  assert.equal((await interrupted).code, 'stale_radio_context');
  assert.equal(h.calls.length, 2, 'reconnecting cannot trigger the second write');
  const result = await executeAircraftCommand({ aircraftControlCapabilities: capabilities,
    executeAircraftControlAction: async () => ({ ok: true, code: 'executed', radio: { index: 1, bank: 'active', frequencyMhz: 123.005 } }),
  }, { commandId: 'radios.com1.switchTo', input: { value: 123.005 } }, { profile: PROFILE });
  assert.deepEqual(result.radio, { index: 1, bank: 'active', frequencyMhz: 123.005 });
});

export {};
