const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const clock = require('../../core/time-source') as typeof import('../../core/time-source');

const {
  createBroadcast,
  MAX_WS_BUFFERED_BYTES,
} = require('../../core/connections/ws-broadcaster') as typeof import('../../core/connections/ws-broadcaster');

function createHarness(clientOverrides: Record<string, unknown> = {}) {
  const sent: string[] = [];
  let terminated = 0;
  const logs: Array<{ scope: string; message: string; extra?: Record<string, unknown> }> = [];
  const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
  const client = {
    bufferedAmount: 0,
    readyState: WebSocket.OPEN,
    send(message: string) {
      sent.push(message);
    },
    terminate() {
      terminated += 1;
    },
    ...clientOverrides,
  };
  const clients = new Set([client]);
  const broadcast = createBroadcast({
    wss: { clients },
    eventBus: {
      emit(name, payload) {
        events.push({ name, payload });
      },
    },
    Debug: {
      log(scope, message, extra) {
        logs.push({ scope, message, extra });
      },
    },
  });
  return {
    broadcast,
    client,
    clients,
    events,
    getTerminated: () => terminated,
    logs,
    sent,
  };
}

test('LAN snapshots send changes immediately, refresh unchanged values and isolate each viewer', () => {
  const time = clock.createFixedSource(1000);
  try {
    const { broadcast, client, clients, events, sent } = createHarness({ __ffLoopbackClient: false });
    const desktop: string[] = [];
    clients.add(Object.assign({}, client, { __ffLoopbackClient: true, send: (s: string) => desktop.push(s) }));
    const lights = { type: 'lights', data: { taxi: false } };
    broadcast(lights);
    time.advance(100);
    broadcast(lights);
    const joined: string[] = [];
    clients.add({ ...client, send: (s: string) => joined.push(s) });
    time.advance(399);
    broadcast(lights);
    assert.equal(sent.length, 1);
    assert.equal(joined.length, 1, 'a newly connected phone gets its first sample');
    time.advance(1);
    broadcast(lights);
    assert.equal(sent.length, 2, 'skipping duplicates does not postpone the refresh');
    assert.equal(joined.length, 1);
    broadcast({ ...lights, data: { taxi: true } });
    broadcast(lights);
    assert.deepEqual(sent.map(s => JSON.parse(s).data.taxi), [false, false, true, false]);
    assert.equal(desktop.length, 6);
    assert.equal(events.length, 6, 'local consumers retain every sample');
    broadcast({ type: 'aircraftChanged' });
    broadcast(lights);
    broadcast({ type: 'simState', simconnectConnected: false });
    broadcast(lights);
    assert.equal(sent.length, 8, 'the same value is new after an aircraft change or disconnect');
  } finally {
    clock.resetTimeSource();
  }
});

test('LAN filtering preserves track samples, events, results and live autopilot fallbacks', () => {
  const { broadcast, sent } = createHarness({ __ffLoopbackClient: false });
  const messages = [
    { type: 'position', lat: -33.9461, lon: 151.1772, hdg: 87 },
    { type: 'altitude', plane: 21 }, { type: 'gs', value: 0 },
    { type: 'flightViolation' }, { type: 'aircraftCommandResult' }, { type: 'aircraftPanels' },
    { type: 'autopilot', hdgTarget: 210, altTarget: 7000, spdTarget: null },
  ];
  for (const message of messages) { broadcast(message); broadcast(message); }
  assert.deepEqual(sent.map(s => JSON.parse(s)), messages.flatMap(m => [m, m]));
});

test('slow websocket clients are terminated before their outbound queue can grow unbounded', () => {
  const harness = createHarness({ bufferedAmount: MAX_WS_BUFFERED_BYTES });

  harness.broadcast({ type: 'ias', value: 145 });

  assert.equal(harness.sent.length, 0);
  assert.equal(harness.getTerminated(), 1);
  assert.equal(harness.logs.length, 1);
  assert.match(harness.logs[0].message, /outbound buffer limit/i);
  assert.deepEqual(harness.events.map((entry) => entry.name), ['telemetry:ias']);
});
