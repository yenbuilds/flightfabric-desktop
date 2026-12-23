'use strict';

// The X-Plane integration executor against fake ports and a simulated clock,
// using the bundled ToLiss actions: the prepared altitude and QNH writes, a
// dashed heading window, the TRK-FPA guard, a knob that drops presses, the
// trusted step budget and a lookup that sends nothing.

const assert = require('node:assert/strict');
const test = require('node:test');
const { executeXplaneIntegrationRoute, XPlaneDatarefWatch, XPlaneRouteUnavailable } = require('../../telemetry-provider/xplane-integration');
const { defaultAircraftIntegrationRegistry, defineAircraftIntegration } = require('../../aircraft/integration-engine/index');
const { decodeAircraftSpecificValue } = require('../../aircraft/state/aircraft-specific-state');

type Values = Record<string, number | boolean>;

const toliss = defaultAircraftIntegrationRegistry.getById('toliss-a320-family');
const tolissAction = (id: string) => {
  const action = toliss.actions[id];
  assert.ok(action, `${id} is bundled`);
  return { action, route: action.routes[0] };
};

// A parked FCU: the altitude field follows the dial, and the increment switch
// field follows ALT100_1000. Knob presses move the speed dial by one knot.
function cockpit(initial: Values, { dropEvery = 0, refuse = '' }: { dropEvery?: number; refuse?: string } = {}) {
  let clock = 1_000;
  let presses = 0;
  const values: Values = { ...initial };
  const sent: string[] = [];
  const ports = {
    readField: async (fieldId: string) => ({ observed: values[fieldId] ?? null, fresh: true }),
    activate: async (command: string) => {
      if (command === refuse) throw new XPlaneRouteUnavailable('unmapped_control', command);
      sent.push(command);
      presses += 1;
      if (dropEvery > 0 && presses % dropEvery === 0) return;
      if (command === 'sim/autopilot/airspeed_up') values['fcu.speedKts'] = Number(values['fcu.speedKts']) + 1;
      if (command === 'sim/autopilot/airspeed_down') values['fcu.speedKts'] = Number(values['fcu.speedKts']) - 1;
      if (command === 'sim/autopilot/heading_up' || command === 'sim/autopilot/heading_down') {
        // The first turn of a dashed window only shows the selected heading.
        if (values['fcu.headingDashed']) { values['fcu.headingDashed'] = false; return; }
        const heading = Number(values['fcu.headingDeg']);
        values['fcu.headingDeg'] = command.endsWith('_up') ? (heading + 1) % 360 : (heading + 359) % 360;
      }
      // Pushing the baro knob leaves STD and shows the QNH the altimeter still holds.
      if (command === 'toliss_airbus/capt_baro_push') values['baro.captain.std'] = false;
    },
    write: async (dataref: string, index: number | undefined, value: number) => {
      sent.push(`${dataref}${index === undefined ? '' : `[${index}]`}=${value}`);
      if (dataref === 'AirbusFBW/ALT100_1000') values['fcu.altitudeIncrementThousand'] = value === 1;
      if (dataref === 'sim/cockpit2/autopilot/altitude_dial_ft') {
        // 1000-ft mode snaps a written altitude to the thousand, as observed live.
        values['fcu.altitudeFt'] = values['fcu.altitudeIncrementThousand'] ? Math.round(value / 1000) * 1000 : value;
      }
      if (dataref === 'sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot') {
        values['baro.captain.inHg'] = Math.round(value * 100) / 100;
        values['baro.captain.hpa'] = Math.round(value * 33.8639);
      }
    },
    blocked: () => null,
    now: () => clock,
    sleep: async (ms: number) => { clock += ms; },
  };
  return { values, sent, ports };
}
const freshLock = () => ({ key: 'bundled/xplane/toliss-a320-family:toliss-a320-family:test', inFlight: new Set<string>(), lastAttemptAt: new Map<string, number>() });

for (const aircraft of ['laminar-737-800', 'zibo-737-800', 'laminar-a330-300', 'toliss-a320-family']) {
  test(aircraft + ' tunes standby and exchanges the two banks of each supported receiver', async () => {
    const { actions, fields } = defaultAircraftIntegrationRegistry.getById(aircraft);
    for (const receiver of ['com1', 'com2', 'nav1', 'nav2']) {
      const base = 'radios.' + receiver;
      const tune = actions[base + '.setStandby'], swap = actions[base + '.swap'];
      const com = receiver.startsWith('com');
      if (['laminar-a330-300', 'toliss-a320-family'].includes(aircraft) && !com) {
        assert.ok(!tune && !swap, 'no independent NAV standby pair established');
        continue;
      }
      assert.equal(tune.guard.groupId, base);
      assert.equal(tune.guard.groupId, swap.guard.groupId);
      const active = base + '.activeMhz', standby = base + '.standbyMhz';
      const target = com ? 124.855 : 113.25;
      // Supply only the requested receiver's raw X-Plane datarefs. A crossed
      // receiver, wrong bank or wrong scale must fail even if the write is correct.
      const prefix = 'sim/cockpit2/radios/actuators/' + receiver;
      const suffix = com ? '_frequency_hz_833' : '_frequency_hz';
      const activeRef = prefix + suffix, standbyRef = prefix + '_standby' + suffix;
      const rawBanks: Record<string, number> = {
        [activeRef]: com ? 118700 : 10950,
        [standbyRef]: com ? 121900 : 11030,
      };
      const panel = 'AirbusFBW/RMP' + receiver.at(-1);
      const selection = receiver === 'com1' ? 0 : 1;
      if (aircraft === 'toliss-a320-family') {
        rawBanks[panel + 'Switch'] = 1;
        rawBanks[panel + 'Available'] = 1;
        rawBanks[panel + 'SelFunc'] = selection;
      }
      const { sent, ports } = cockpit({});
      const read = (id: string) => {
        const { route, decode } = fields[id].sources[0];
        return decodeAircraftSpecificValue(rawBanks[route.name], decode);
      };
      ports.readField = async id => ({ observed: read(id) ?? null, fresh: true });
      const initial = com ? 118.7 : 109.5;
      assert.deepEqual([read(active), read(standby)], [initial, com ? 121.9 : 110.3]);
      const write = ports.write;
      ports.write = async (path, index, raw) => {
        await write(path, index, raw);
        rawBanks[path] = raw;
      };
      const activate = ports.activate;
      ports.activate = async command => {
        await activate(command);
        [rawBanks[activeRef], rawBanks[standbyRef]] = [rawBanks[standbyRef], rawBanks[activeRef]];
      };
      const set = () => executeXplaneIntegrationRoute({ action: tune, route: tune.routes[0], ports, value: target, lock: freshLock() });
      if (aircraft === 'toliss-a320-family') {
        const flip = () => executeXplaneIntegrationRoute({ action: swap, route: swap.routes[0], ports, lock: freshLock() });
        for (const key of ['Switch', 'Available', 'SelFunc']) {
          const saved = rawBanks[panel + key];
          rawBanks[panel + key] = 1 - saved;
          assert.equal((await set()).code, 'aircraft_integration_precondition_failed');
          assert.equal((await flip()).code, 'aircraft_integration_precondition_failed');
          rawBanks[panel + key] = saved;
        }
        const original = ports.readField;
        ports.readField = async id => {
          if (id === standby) rawBanks[panel + 'SelFunc'] = 1 - selection;
          return original(id);
        };
        assert.equal((await flip()).code, 'aircraft_integration_precondition_failed');
        rawBanks[panel + 'SelFunc'] = selection;
        ports.readField = async id => ({ ...await original(id), fresh: id !== base + '.selected' });
        assert.equal((await set()).code, 'aircraft_integration_precondition_unavailable');
        assert.equal((await flip()).code, 'aircraft_integration_precondition_unavailable');
        ports.readField = original;
        assert.deepEqual(sent, []);
      }
      assert.equal((await set()).ok, true);
      assert.equal((await set()).noOp, true);
      assert.deepEqual([read(active), read(standby)], [initial, target]);
      const result = await executeXplaneIntegrationRoute({ action: swap, route: swap.routes[0], ports, lock: freshLock() });
      assert.equal(result.ok, true);
      assert.deepEqual([read(active), read(standby)], [target, initial]);
      assert.deepEqual(sent, [
        standbyRef + (com ? '=124855' : '=11325'),
        'sim/radios/' + receiver + '_standy_flip',
      ]);
    }
  });
}

test('radio commands require a valid channel, fresh readings and the exact final bank pair, without retries', async () => {
  const { actions } = defaultAircraftIntegrationRegistry.getById('zibo-737-800');
  const active = 'radios.com2.activeMhz', standby = 'radios.com2.standbyMhz';
  const { values, sent, ports } = cockpit({ [active]: 118.7, [standby]: 124.85 });
  const run = (op: string, value?: number) => {
    const action = actions['radios.com2.' + op];
    return executeXplaneIntegrationRoute({ action, route: action.routes[0], ports, value, lock: freshLock() });
  };
  assert.equal((await run('setStandby', 124.87)).code, 'invalid_value');
  const read = ports.readField;
  for (const field of [active, standby]) {
    ports.readField = async id => ({ ...await read(id), fresh: id !== field });
    assert.equal((await run('swap')).code, 'aircraft_integration_readback_unavailable');
    assert.equal((await run('setStandby', 121.9)).code, 'aircraft_integration_readback_unavailable');
  }
  assert.deepEqual(sent, []);
  ports.readField = read;
  ports.activate = async command => {
    sent.push(command);
    values[active] = 124.85;
    values[standby] = 121.9; // Transfer followed by another radio's concurrent retune.
  };
  assert.equal((await run('swap')).ok, false);
  ports.write = async path => {
    sent.push(path);
    values[standby] = 122.8;
    values[active] = 118.7;
  };
  assert.equal((await run('setStandby', 122.8)).ok, false);
  assert.equal(sent.length, 2);
  values[standby] = 118.7;
  assert.equal((await run('swap')).noOp, true);
  assert.equal(sent.length, 2);
});

test('a second radio command cannot overtake a pending X-Plane baseline read', async () => {
  const actions = defaultAircraftIntegrationRegistry.getById('laminar-737-800').actions;
  const active = 'radios.nav1.activeMhz', standby = 'radios.nav1.standbyMhz';
  const { ports, sent } = cockpit({ [active]: 109.5, [standby]: 113.25 });
  const lock = freshLock();
  const read = ports.readField;
  let release: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  ports.readField = async id => {
    if (first) {
      first = false;
      await pending;
    }
    return read(id);
  };
  const run = (action, value?) => executeXplaneIntegrationRoute({ action, route: action.routes[0], value, ports, lock });
  const tune = run(actions['radios.nav1.setStandby'], 113.25);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await run(actions['radios.nav1.swap'])).code, 'action_in_progress');
  release!();
  assert.equal((await tune).noOp, true);
  assert.deepEqual(sent, []);
  assert.equal(lock.inFlight.size, 0);
});

test('a cockpit transfer between the two NAV reads cannot confirm a swap as already satisfied', async () => {
  const action = defaultAircraftIntegrationRegistry.getById('laminar-737-800').actions['radios.nav1.swap'];
  const active = 'radios.nav1.activeMhz', standby = 'radios.nav1.standbyMhz';
  const { ports, values, sent } = cockpit({ [active]: 109.5, [standby]: 113.25 });
  const read = ports.readField;
  ports.readField = async id => {
    const sample = await read(id);
    if (id === active && sample.observed === 109.5) {
      // The pilot pressed transfer. The first two reads now both report 109.50.
      [values[active], values[standby]] = [values[standby], values[active]];
    }
    return sample;
  };
  const result = await executeXplaneIntegrationRoute({ action, route: action.routes[0], ports, lock: freshLock() });
  assert.equal(result.code, 'aircraft_integration_readback_unavailable');
  assert.deepEqual(sent, []);
});

test('an RMP reselected during the last bank read cannot confirm a no-op or a standby write', async () => {
  const { action, route } = tolissAction('radios.com1.setStandby');
  const active = 'radios.com1.activeMhz', standby = 'radios.com1.standbyMhz';
  for (const alreadyTuned of [true, false]) {
    const { ports, values, sent } = cockpit({
      'radios.com1.available': true, 'radios.com1.panelOn': true, 'radios.com1.selected': true,
      [active]: 118.7, [standby]: alreadyTuned ? 124.855 : 121.81,
    });
    const read = ports.readField;
    let postWriteReads = 0;
    ports.readField = async id => {
      const sample = await read(id);
      if (id === standby && (alreadyTuned || (sent.length && ++postWriteReads === 2))) {
        values['radios.com1.selected'] = false;
      }
      return sample;
    };
    ports.write = async path => { sent.push(path); values[standby] = 124.855; };
    const result = await executeXplaneIntegrationRoute({ action, route, ports, value: 124.855, lock: freshLock() });
    assert.equal(result.code, 'aircraft_integration_precondition_failed');
    assert.equal(sent.length, alreadyTuned ? 0 : 1);
    assert.equal(!!result.executionStarted, !alreadyTuned);
  }
});

test('a late response cannot confirm a transfer after its paired readback deadline', async () => {
  const action = defaultAircraftIntegrationRegistry.getById('laminar-a330-300').actions['radios.com2.swap'];
  const active = 'radios.com2.activeMhz', standby = 'radios.com2.standbyMhz';
  const { ports, values, sent } = cockpit({ [active]: 118.7, [standby]: 124.855 });
  const read = ports.readField;
  ports.activate = async command => {
    sent.push(command);
    [values[active], values[standby]] = [values[standby], values[active]];
  };
  ports.readField = async id => {
    // The local API can still reply after the 1.5 s readback budget, before its HTTP timeout.
    if (sent.length && id === standby) await ports.sleep(1600);
    return read(id);
  };
  const result = await executeXplaneIntegrationRoute({ action, route: action.routes[0], ports, lock: freshLock() });
  assert.equal(result.code, 'aircraft_integration_readback_timeout');
  assert.equal(result.executionStarted, true);
  assert.equal(sent.length, 1);
});

test('the ToLiss altitude write selects 100-ft increments first, then confirms the exact altitude', async () => {
  const { action, route } = tolissAction('flightGuidance.altitude.set');
  const fcu = cockpit({ 'fcu.altitudeFt': 37000, 'fcu.altitudeIncrementThousand': true });
  const result = await executeXplaneIntegrationRoute({ action, route, value: 5300, ports: fcu.ports, lock: freshLock() });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.confirmedValue, 5300);
  assert.deepEqual(fcu.sent, ['AirbusFBW/ALT100_1000=0', 'sim/cockpit2/autopilot/altitude_dial_ft=5300']);

  // Already in 100-ft mode: only the altitude is written.
  const again = cockpit({ 'fcu.altitudeFt': 5300, 'fcu.altitudeIncrementThousand': false });
  const second = await executeXplaneIntegrationRoute({ action, route, value: 12000, ports: again.ports, lock: freshLock() });
  assert.equal(second.confirmedValue, 12000);
  assert.deepEqual(again.sent, ['sim/cockpit2/autopilot/altitude_dial_ft=12000']);
});

test('an increment switch that does not confirm leaves the selected altitude untouched', async () => {
  const { action, route } = tolissAction('flightGuidance.altitude.set');
  const fcu = cockpit({ 'fcu.altitudeFt': 37000, 'fcu.altitudeIncrementThousand': true });
  const write = fcu.ports.write;
  const ports = { ...fcu.ports, write: async (dataref: string, index: number | undefined, value: number) => {
    if (dataref === 'AirbusFBW/ALT100_1000') { fcu.sent.push('ignored switch'); return; }
    await write(dataref, index, value);
  } };
  const result = await executeXplaneIntegrationRoute({ action, route, value: 5300, ports, lock: freshLock() });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'aircraft_integration_precondition_failed');
  assert.equal(result.executionStarted, true, 'the switch write may have reached the cockpit');
  assert.deepEqual(fcu.sent, ['ignored switch']);
  assert.equal(fcu.values['fcu.altitudeFt'], 37000);
});

test('a knob that drops presses keeps moving the same way until it reaches the target', async () => {
  const { action, route } = tolissAction('flightGuidance.speed.set');
  const fcu = cockpit({ 'fcu.speedKts': 148, 'fcu.speedIsMach': false }, { dropEvery: 4 });
  const result = await executeXplaneIntegrationRoute({ action, route, value: 250, ports: fcu.ports, lock: freshLock() });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.confirmedValue, 250);
  assert.equal(fcu.values['fcu.speedKts'], 250);
  assert.ok(fcu.sent.every(command => command === 'sim/autopilot/airspeed_up'), 'never pressed back past the target');
  assert.ok(fcu.sent.length > 102 && fcu.sent.length <= route.maxSteps, `${fcu.sent.length} presses within the trusted limit`);
});

test('dropped presses never take the knob past its trusted step limit', async () => {
  const { action, route } = tolissAction('flightGuidance.speed.set');
  // Every second press is lost, so a 299-knot move needs ~598 presses.
  const fcu = cockpit({ 'fcu.speedKts': 100, 'fcu.speedIsMach': false }, { dropEvery: 2 });
  const result = await executeXplaneIntegrationRoute({ action, route, value: 399, ports: fcu.ports, lock: freshLock() });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'aircraft_integration_selector_readback_timeout');
  assert.equal(result.executionStarted, true);
  assert.equal(fcu.sent.length, route.maxSteps);
});

test('a knob that overshoots its batch target stops as drift', async () => {
  const { action, route } = tolissAction('flightGuidance.speed.set');
  const fcu = cockpit({ 'fcu.speedKts': 148, 'fcu.speedIsMach': false });
  const activate = fcu.ports.activate;
  const ports = { ...fcu.ports, activate: async (command: string) => {
    await activate(command);
    await activate(command);
  } };
  const result = await executeXplaneIntegrationRoute({ action, route, value: 160, ports, lock: freshLock() });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'aircraft_integration_selector_drift');
  assert.equal(result.executionStarted, true);
});

test('a command X-Plane cannot name sends nothing and does not start the cooldown', async () => {
  const { action, route } = tolissAction('flightGuidance.speed.set');
  const fcu = cockpit({ 'fcu.speedKts': 148, 'fcu.speedIsMach': false }, { refuse: 'sim/autopilot/airspeed_up' });
  const lock = freshLock();
  const result = await executeXplaneIntegrationRoute({ action, route, value: 150, ports: fcu.ports, lock });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unmapped_control');
  assert.equal(result.executionStarted, undefined);
  assert.deepEqual(fcu.sent, []);
  assert.equal(lock.lastAttemptAt.has(lock.key), false);
  assert.equal(lock.inFlight.size, 0);
});

test('a dashed heading window that holds the target is shown with one press, not reported as already set', async () => {
  const { action, route } = tolissAction('flightGuidance.heading.set');
  const fcu = cockpit({ 'fcu.headingDeg': 90, 'fcu.headingDashed': true, 'fcu.trackMode': false });
  const shown = await executeXplaneIntegrationRoute({ action, route, value: 90, ports: fcu.ports, lock: freshLock() });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.notEqual(shown.noOp, true);
  assert.equal(shown.confirmedValue, 90);
  assert.deepEqual(fcu.sent, ['sim/autopilot/heading_up']);
  assert.equal(fcu.values['fcu.headingDashed'], false);

  // Once shown on the target, a repeat presses nothing.
  const repeat = await executeXplaneIntegrationRoute({ action, route, value: 90, ports: fcu.ports, lock: freshLock() });
  assert.equal(repeat.noOp, true);
  assert.deepEqual(fcu.sent, ['sim/autopilot/heading_up']);
});

test('heading and vertical speed are refused in TRK-FPA before anything is pressed', async () => {
  for (const [id, value] of [['flightGuidance.heading.set', 120], ['flightGuidance.verticalSpeed.set', 1500]] as const) {
    const { action, route } = tolissAction(id);
    const fcu = cockpit({ 'fcu.headingDeg': 90, 'fcu.headingDashed': false, 'fcu.verticalSpeedFpm': 0, 'fcu.trackMode': true });
    const lock = freshLock();
    const result = await executeXplaneIntegrationRoute({ action, route, value, ports: fcu.ports, lock });
    assert.equal(result.ok, false, id);
    assert.equal(result.code, 'aircraft_integration_precondition_failed', id);
    assert.equal(result.error, 'The FCU is in TRK-FPA.', id);
    assert.notEqual(result.executionStarted, true, id);
    assert.deepEqual(fcu.sent, [], id);
    assert.equal(lock.lastAttemptAt.has(lock.key), false, id);
  }
});

test('ToLiss reads independent EFIS pressure units, including selector zero', () => {
  const raw: Record<string, number> = { 'AirbusFBW/BaroUnitCapt': 0, 'AirbusFBW/BaroUnitFO': 1 };
  const units = () => ['captain', 'firstOfficer'].map(side => {
    const { route, decode } = toliss.fields[`baro.${side}.unitHpa`].sources[0];
    return decodeAircraftSpecificValue(raw[route.name], decode);
  });
  assert.deepEqual(units(), [false, true]);
  raw['AirbusFBW/BaroUnitCapt'] = 1;
  raw['AirbusFBW/BaroUnitFO'] = 0;
  assert.deepEqual(units(), [true, false]);
  delete raw['AirbusFBW/BaroUnitCapt'];
  assert.deepEqual(units(), [undefined, false]);
});

test('returning to local pressure pushes once in STD and never rewrites the pressure or pushes twice', async () => {
  const { action, route } = tolissAction('baro.captain.qnh');
  const fcu = cockpit({ 'baro.captain.std': true, 'baro.captain.inHg': 29.87 });
  for (const inStd of [true, false]) {
    assert.equal(fcu.values['baro.captain.std'], inStd);
    const result = await executeXplaneIntegrationRoute({ action, route, ports: fcu.ports, lock: freshLock() });
    assert.equal(result.ok, true);
    assert.deepEqual(fcu.sent, ['toliss_airbus/capt_baro_push']);
  }
});

test('a QNH set from STD pushes the baro knob first, even when the stored QNH already matches', async () => {
  for (const [id, value, written] of [['baro.captain.qnhInHg', 29.92, 29.92], ['baro.captain.qnhHpa', 1013, 1013 * 0.0295299830714]] as const) {
    const { action, route } = tolissAction(id);
    const fcu = cockpit({ 'baro.captain.std': true, 'baro.captain.inHg': 29.92, 'baro.captain.hpa': 1013 });
    const result = await executeXplaneIntegrationRoute({ action, route, value, ports: fcu.ports, lock: freshLock() });
    assert.equal(result.ok, true, `${id}: ${JSON.stringify(result)}`);
    assert.notEqual(result.noOp, true, id);
    assert.equal(result.confirmedValue, value, id);
    assert.deepEqual(fcu.sent, ['toliss_airbus/capt_baro_push', `sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot=${written}`], id);
    assert.equal(fcu.values['baro.captain.std'], false, id);
  }

  // Already showing QNH: only the setting is written.
  const { action, route } = tolissAction('baro.captain.qnhInHg');
  const fcu = cockpit({ 'baro.captain.std': false, 'baro.captain.inHg': 29.92, 'baro.captain.hpa': 1013 });
  const result = await executeXplaneIntegrationRoute({ action, route, value: 30.12, ports: fcu.ports, lock: freshLock() });
  assert.equal(result.confirmedValue, 30.12);
  assert.deepEqual(fcu.sent, ['sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot=30.12']);
});

test('a dataref preparation is accepted only before an input write, and never on the field it confirms', () => {
  const changed = (mutate: (route: any) => void) => {
    const definition = structuredClone(toliss);
    mutate(definition.actions['flightGuidance.altitude.set'].routes[0]);
    return () => defineAircraftIntegration(definition);
  };
  assert.doesNotThrow(changed(() => {}));
  assert.throws(changed(route => { delete route.inputValue; route.value = 5000; }), /route/i, 'fixed-value write');
  assert.throws(changed(route => { route.prepare.readback.fieldId = 'fcu.altitudeFt'; }), /route/i, 'prepare confirms the target field');
  assert.throws(changed(route => { route.prepare.extra = true; }), /route/i, 'unknown preparation key');
});

test('a held press cannot be repeated until X-Plane has released it', async () => {
  const action = defaultAircraftIntegrationRegistry.getById('laminar-a330-300').actions['warnings.masterCaution.press'];
  const route = action.routes[0];
  assert.ok(route.holdMs > action.guard.cooldownMs, 'the hold outlasts the ordinary cooldown');
  let clock = 1_000;
  const pressedAt: number[] = [];
  // X-Plane takes 120 ms to look up and accept the press.
  const ports = { ...cockpit({}).ports, now: () => clock, activate: async () => { clock += 120; pressedAt.push(clock); } };
  const lock = freshLock();
  const press = () => executeXplaneIntegrationRoute({ action, route, ports, lock });
  assert.equal((await press()).ok, true);
  clock = pressedAt[0] + route.holdMs - 1;
  assert.equal((await press()).code, 'action_cooldown');
  assert.equal(pressedAt.length, 1);
  clock = pressedAt[0] + route.holdMs;
  assert.equal((await press()).ok, true);
  assert.equal(pressedAt.length, 2);
});

test('page switches keep their own array element when X-Plane replies in index order', () => {
  const handlers: Record<string, (payload?: unknown) => void> = {};
  const requests: any[] = [];
  const watch = new XPlaneDatarefWatch(() => ({
    on: (event: string, handler: (payload?: unknown) => void) => { handlers[event] = handler; },
    send: (payload: string) => { requests.push(JSON.parse(payload)); },
    close: () => {}, removeAllListeners: () => {},
  }));
  // The ToLiss overhead fields in their bundled order, which starts with the signs at 10 to 12.
  const fields = Object.values(toliss.fields as Record<string, any>)
    .map(field => field.sources[0].route)
    .filter(route => route.name === 'AirbusFBW/OHPLightSwitches')
    .map(route => ({ key: `${route.name}[${route.index}]`, id: 7, index: route.index as number }));
  assert.ok(fields.some((field, i) => i > 0 && field.index < fields[i - 1].index), 'the fields are not in index order');
  watch.update('bundled/xplane/toliss-a320-family', '1', 'ws://127.0.0.1:8086/api/v3', fields);
  handlers.open();
  handlers.message(JSON.stringify({ type: 'result', req_id: requests[0].req_id, success: true }));
  const asked: number[] = requests[0].params.datarefs[0].index;
  // Distinct synthetic values show which element reached each field.
  const ordered = [...asked].sort((left, right) => left - right).map(index => 100 + index);
  handlers.message(JSON.stringify({ type: 'dataref_update_values', data: { 7: ordered } }));
  const { values } = watch.snapshot();
  for (const field of fields) assert.equal(values[field.key], 100 + field.index, field.key);
  // A rejected addition must leave the current array and subscription intact.
  const ap1 = toliss.fields['flightGuidance.ap1'].sources[0].route;
  assert.equal(ap1.type, 'xplane-dataref');
  watch.add([...fields, { key: ap1.name, id: 8 }]);
  assert.deepEqual(requests[1].params.datarefs, [{ id: 8 }]);
  handlers.message(JSON.stringify({ type: 'result', req_id: requests[1].req_id, success: false }));
  assert.equal(watch.snapshot().status, 'running');
  assert.deepEqual(watch.snapshot().values, values);
  watch.close();
});

test('a held press passes its bounded hold to X-Plane, and only single presses may hold', async () => {
  const a330 = defaultAircraftIntegrationRegistry.getById('laminar-a330-300');
  const action = a330.actions['warnings.masterWarning.press'];
  const held: Array<[string, number | undefined]> = [];
  const fcu = cockpit({});
  const ports = { ...fcu.ports, activate: async (command: string, holdMs?: number) => { held.push([command, holdMs]); } };
  const result = await executeXplaneIntegrationRoute({ action, route: action.routes[0], ports, lock: freshLock() });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(held, [['sim/annunciator/clear_master_warning', 500]]);

  const changed = (actionId: string, mutate: (route: any) => void) => {
    const definition = structuredClone(a330);
    mutate(definition.actions[actionId].routes[0]);
    return () => defineAircraftIntegration(definition);
  };
  assert.doesNotThrow(changed('warnings.masterWarning.press', route => { route.holdMs = 1000; }));
  // Deliberately invalid authoring: a press that would stick, a sub-frame tap and a held knob.
  for (const holdMs of [49, 1001, 0.5 * 1000 + 0.5, '500']) {
    assert.throws(changed('warnings.masterWarning.press', route => { route.holdMs = holdMs; }), /route/i, String(holdMs));
  }
  assert.throws(changed('flightGuidance.verticalSpeed.set', route => { route.holdMs = 500; }), /route/i, 'step-to-target');
});
