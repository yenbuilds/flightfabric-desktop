import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';
import { createMessageFrameBatcher, FRAME_COALESCED_MESSAGE_TYPES, IMMEDIATE_MESSAGE_TYPES } from '../../src/app/runtime.js';
import { emitWsMessage, emitWsMessageReceived, subscribeWsMessage, subscribeWsMessageReceived } from '../../src/app/runtime-signals.js';
import { createFakeScene, createFakeWindow, flushPromises } from '../maps/three-d/fake-scene.js';
import { useLiveMapStore } from '../../src/vue/stores/flight/live-map.js';
import { useSimbriefStore } from '../../src/vue/stores/flight/simbrief.js';
import { createLiveMap3dController } from '../../src/live-map/map-3d-controller.js';
import { initLiveMapRuntime } from '../../src/live-map/runtime.js';

test('a phone SimBrief import replaces its map route without a privileged server echo', async (t) => {
  setActivePinia(createPinia());
  const liveMapStore = useLiveMapStore();
  const simbriefStore = useSimbriefStore();
  const tabsStore = reactive({ activeTabId: 'livemap' });
  const statusStore = reactive({ websocket: 'ready' });
  const windowRef = createFakeWindow();
  windowRef.addEventListener = () => {};
  windowRef.removeEventListener = () => {};
  const airports = {
    YSSY: { icao: 'YSSY', lat: -33.9461, lon: 151.1772 },
    YMML: { icao: 'YMML', lat: -37.6733, lon: 144.8433 },
    YBBN: { icao: 'YBBN', lat: -27.3842, lon: 153.1175 },
  };
  const sent = [];
  let scene;
  liveMapStore.setViewMode('3d');
  const cleanup = initLiveMapRuntime({
    liveMapStore, simbriefStore, tabsStore, statusStore, windowRef,
    canSyncTargets: () => false,
    localStorageRef: null,
    allowOnlineMapTiles: () => false,
    getElementById: () => ({ offsetParent: {}, clientWidth: 390, clientHeight: 600 }),
    sendMessage: (message) => { sent.push(message); return true; },
    subscribeWsMessageSignal: subscribeWsMessage,
    create3dController: (options) => createLiveMap3dController({
      ...options, loadThree: async () => ({}),
      createScene: (sceneOptions) => (scene = createFakeScene(sceneOptions)),
    }),
  });
  t.after(cleanup);
  const reply = (request, success = true) => emitWsMessage({
    type: 'airportLookupResult', requestId: request.requestId, success,
    ...airports[request.icao], error: success ? undefined : 'Airport lookup failed',
  });
  const pendingLookups = () => sent.filter(message => message.type === 'requestAirportLookup');
  const sharedPlan = { type: 'flightPlan', origin: 'YSSY', destination: 'YMML', arrivalRunway: '16' };
  emitWsMessage({ type: 'position', lat: -33.9461, lon: 151.1772 });
  emitWsMessage({ type: 'originTarget', target: airports.YSSY });
  emitWsMessage({ type: 'destinationTarget', target: airports.YMML });
  emitWsMessage(sharedPlan);
  await flushPromises();
  const oldRoute = Array.from(scene.state.routeLine);

  // The phone can fetch the OFP, but cannot publish flightPlan/setTarget messages.
  simbriefStore.bindRuntime({ sendMessage: () => false, httpBase: 'http://fixture' });
  simbriefStore.username = 'fixture-pilot';
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, status: 200,
    json: async () => ({ ok: true, ofp: {
      origin: { icao_code: 'YSSY', plan_rwy: '34L' },
      destination: { icao_code: 'YBBN', plan_rwy: '01R' },
    } }),
  }));
  tabsStore.activeTabId = 'dispatch';
  await simbriefStore.fetchOfp();
  await nextTick();
  assert.equal(simbriefStore.plan.destination, 'YBBN');
  assert.equal(liveMapStore.targetInput, 'YBBN', 'the fetched plan must reach the map without a server echo');
  const firstRequests = pendingLookups();
  assert.deepEqual(firstRequests.map(request => request.icao), ['YSSY', 'YBBN']);
  firstRequests.forEach(request => reply(request));
  tabsStore.activeTabId = 'livemap';
  await nextTick();
  await flushPromises();
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY RWY 34L -> To YBBN RWY 01R');
  assert.notDeepEqual(Array.from(scene.state.routeLine), oldRoute, 'the rendered route must change too');

  // Reconnect replay of the PC's older shared route cannot replace the phone's import.
  statusStore.websocket = 'disconnected';
  await nextTick();
  statusStore.websocket = 'ready';
  await nextTick();
  emitWsMessage(sharedPlan);
  emitWsMessage({ type: 'originTarget', target: airports.YSSY });
  emitWsMessage({ type: 'destinationTarget', target: airports.YMML });
  pendingLookups().slice(firstRequests.length).forEach(request => reply(request));
  assert.equal(liveMapStore.targetInput, 'YBBN');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY RWY 34L -> To YBBN RWY 01R');
  assert.equal(sent.some(message => /^(set|clear)(Origin|Destination)Target$/.test(message.type)), false,
    'phone lookups must never try to mutate shared PC targets');

  // A cleared phone stays empty when old lookup results and PC snapshots arrive.
  await simbriefStore.fetchOfp();
  await nextTick();
  const retiredRequests = pendingLookups().slice(-2);
  simbriefStore.clearOfp();
  await nextTick();
  retiredRequests.forEach(request => reply(request));
  retiredRequests.forEach(request => reply(request, false));
  emitWsMessage({ type: 'originTarget', target: airports.YSSY });
  emitWsMessage({ type: 'destinationTarget', target: airports.YMML });
  assert.equal(liveMapStore.originInput, '');
  assert.equal(liveMapStore.targetInput, '');
  assert.equal(liveMapStore.destinationProgressVisible, false);
  assert.equal(scene.state.routeLine, null);
});

test('a restored phone plan retries on connection and retires lookups on replacement and disposal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setActivePinia(createPinia());
  const liveMapStore = useLiveMapStore();
  const simbriefStore = useSimbriefStore();
  simbriefStore.plan = { origin: 'YSSY', destination: 'YMML', arrivalRunway: '16' };
  const statusStore = reactive({ websocket: 'connecting' });
  const windowRef = createFakeWindow();
  windowRef.addEventListener = () => {};
  windowRef.removeEventListener = () => {};
  const sent = [];
  let connected = false;
  const cleanup = initLiveMapRuntime({
    liveMapStore, simbriefStore, statusStore, windowRef, localStorageRef: null,
    canSyncTargets: () => false,
    getElementById: id => id === 'live-map' ? { offsetParent: {} } : null,
    sendMessage: message => { sent.push(message); return connected; },
    subscribeWsMessageSignal: subscribeWsMessage,
  });
  t.after(cleanup);
  assert.equal(liveMapStore.targetInput, 'YMML', 'a plan restored before map mount seeds the route');
  connected = true;
  statusStore.websocket = 'ready';
  await nextTick();
  const lookups = () => sent.filter(message => message.type === 'requestAirportLookup');
  const cold = lookups().slice(-2);
  const loading = request => emitWsMessage({ type: 'airportLookupResult', requestId: request.requestId,
    icao: request.icao, success: false, retryable: true, error: 'Airport scenery is loading' });
  cold.forEach(loading);
  assert.equal(liveMapStore.targetStatusTone, 'neutral');
  t.mock.timers.tick(1000);
  const retired = lookups().slice(-2);
  assert.deepEqual(retired.map(request => request.icao), ['YSSY', 'YMML']);
  assert.notEqual(retired[0].requestId, cold[0].requestId);
  retired.forEach(loading);
  simbriefStore.plan = { origin: 'YMML', destination: 'YSSY', arrivalRunway: '34L' };
  const current = lookups().slice(-2);
  const afterReplacement = lookups().length;
  t.mock.timers.tick(1000);
  assert.equal(lookups().length, afterReplacement, 'retired route retries cannot overwrite the new plan');
  const airports = { YSSY: { lat: -33.9461, lon: 151.1772 }, YMML: { lat: -37.6733, lon: 144.8433 } };
  const reply = (request, success) => emitWsMessage({
    type: 'airportLookupResult', requestId: request.requestId, icao: request.icao,
    success, ...airports[request.icao], error: success ? undefined : 'Airport database unavailable',
  });
  for (const request of retired) {
    reply(request, true);
    reply(request, false);
  }
  assert.equal(liveMapStore.targetInput, 'YSSY');
  assert.equal(liveMapStore.targetStatusMessage, 'Looking up YSSY...');
  reply(current[0], true);
  reply(current[1], false);
  assert.equal(liveMapStore.targetStatusMessage, 'Airport database unavailable');
  assert.equal(liveMapStore.destinationProgressVisible, false, 'failed replacement cannot display the previous route');

  simbriefStore.plan = { ...simbriefStore.plan };
  lookups().slice(-2).forEach(request => reply(request, true));
  assert.equal(liveMapStore.destinationProgressLabel, 'From YMML -> To YSSY RWY 34L');
  cleanup();
  const countAfterCleanup = sent.length;
  simbriefStore.plan = { origin: 'YSSY', destination: 'YMML' };
  await nextTick();
  retired.forEach(request => reply(request, true));
  assert.equal(sent.length, countAfterCleanup, 'disposed runtime removes its plan watcher');
  assert.equal(liveMapStore.targetInput, 'YSSY', 'disposed runtime ignores late lookup results');
});

function startSharedRouteRuntime(t, statusStore = null, authorization = null) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setActivePinia(createPinia());
  const liveMapStore = useLiveMapStore();
  const simbriefStore = useSimbriefStore();
  simbriefStore.bindRuntime({ sendMessage: message => { emitWsMessage(message); return true; } });
  const sent = [];
  const windowRef = createFakeWindow();
  windowRef.addEventListener = () => {};
  windowRef.removeEventListener = () => {};
  const cleanup = initLiveMapRuntime({
    liveMapStore, simbriefStore, statusStore, windowRef, localStorageRef: null, allowOnlineMapTiles: () => false,
    canSyncTargets: () => authorization ? authorization.scope === 'full-control' : true,
    isAuthorizationAcknowledged: () => authorization?.acknowledged ?? true,
    getElementById: id => id === 'live-map' ? { offsetParent: {} } : null,
    sendMessage: message => { sent.push(message); return true; },
    subscribeWsMessageSignal: subscribeWsMessage,
  });
  t.after(cleanup);
  const airports = {
    YSSY: { lat: -33.9461, lon: 151.1772 }, YMMB: { lat: -37.9757, lon: 145.0983 },
    YMML: { lat: -37.6733, lon: 144.8433 }, YBBN: { lat: -27.3842, lon: 153.1175 },
    YMAV: { lat: -38.0394, lon: 144.4694 },
    BI0003: { lat: 64.57278, lon: -21.89804 },
    XBI0003: { lat: 64.57278, lon: -21.89804 },
  };
  const lookups = () => sent.filter(m => m.type === 'requestAirportLookup');
  const snapshotReply = (kind, target) => {
    const request = sent.findLast(message => message.type === `request${kind}Target`);
    emitWsMessage({ type: `${kind.toLowerCase()}Target`, requestId: request.requestId, target });
  };
  const published = () => sent.filter(m => m.type === 'setOriginTarget' || m.type === 'setDestinationTarget');
  const success = request => emitWsMessage({ type: 'airportLookupResult', requestId: request.requestId,
    icao: request.icao, success: true, ...airports[request.icao] });
  const share = route => {
    simbriefStore.plan = { username: 'fixture-pilot', ...route };
    assert.equal(simbriefStore.relayPlan(), true);
  };
  return { liveMapStore, simbriefStore, lookups, published, success, share, snapshotReply };
}

test('manual and shared route targets preserve extended X-Plane airport codes', (t) => {
  const { liveMapStore, lookups, published, share, success } = startSharedRouteRuntime(t);
  liveMapStore.setTargetInput('bi0003');
  liveMapStore.requestSetTarget();
  const manual = lookups().at(-1);
  assert.equal(manual.icao, 'BI0003');
  success(manual);
  share({ origin: 'XBI0003', destination: 'YSSY' });
  assert.deepEqual(lookups().slice(-2).map(request => request.icao), ['XBI0003', 'YSSY']);
  lookups().slice(-2).forEach(success);
  assert.deepEqual(published().map(message => message.target.icao), ['BI0003', 'XBI0003', 'YSSY']);
  assert.equal(liveMapStore.destinationProgressLabel, 'From XBI0003 -> To YSSY');
});

test('a rejected manual airport keeps the settled route and the same briefing restores the field', (t) => {
  const { liveMapStore, lookups, published, share, success } = startSharedRouteRuntime(t);
  const plan = { origin: 'YMML', destination: 'YSSY', arrivalRunway: '34L', generatedAt: 1795392000 };
  share(plan);
  lookups().forEach(success);
  liveMapStore.setTargetInput('YSYY');
  liveMapStore.requestSetTarget();
  const typo = lookups().at(-1);
  share(plan);
  emitWsMessage({ type: 'destinationTarget', target: published().at(-1).target });
  assert.equal(liveMapStore.targetInput, 'YSYY', 'a dispatch echo preserves the pending edit');
  emitWsMessage({ type: 'airportLookupResult', requestId: typo.requestId, success: false, error: 'Airport not found: YSYY' });
  assert.equal(liveMapStore.targetStatusMessage, 'Airport not found: YSYY');
  assert.equal(liveMapStore.targetInput, 'YSYY', 'the rejected code can still be edited');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YMML -> To YSSY RWY 34L');
  share(plan);
  assert.equal(liveMapStore.targetInput, 'YSSY');
  assert.equal(liveMapStore.targetStatusTone, 'neutral');

  liveMapStore.setOriginInput('YMAV');
  liveMapStore.requestSetOrigin();
  success(lookups().at(-1));
  liveMapStore.setOriginInput('YMVA');
  liveMapStore.requestSetOrigin();
  t.mock.timers.tick(6000);
  assert.equal(liveMapStore.originStatusTone, 'error');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YMAV -> To YSSY RWY 34L');
  liveMapStore.setOriginInput('YMMB');
  share(plan);
  assert.equal(liveMapStore.originInput, 'YMMB', 'restoring the route preserves a newly typed draft');
  assert.deepEqual(published().map(message => message.target.icao), ['YMML', 'YSSY', 'YMAV']);
});

test('a pending manual diversion survives a repeated plan and yields to a new dispatch', (t) => {
  const { liveMapStore, lookups, published, share, success } = startSharedRouteRuntime(t);
  const plan = { origin: 'YMML', destination: 'YBBN', generatedAt: 1795392000 };
  share(plan);
  const [origin, brisbane] = lookups();
  success(origin);
  liveMapStore.setTargetInput('YMAV');
  liveMapStore.requestSetTarget();
  const manual = lookups().at(-1);
  share(plan);
  emitWsMessage({ type: 'destinationTarget', target: { icao: 'YBBN', lat: -27.3842, lon: 153.1175 } });
  success(brisbane);
  assert.equal(liveMapStore.targetInput, 'YMAV');
  assert.equal(liveMapStore.targetStatusMessage, 'Looking up YMAV...');
  share({ ...plan, destination: 'YSSY', generatedAt: plan.generatedAt + 3600 });
  success(manual);
  success(lookups().at(-1));
  assert.equal(liveMapStore.destinationProgressLabel, 'From YMML -> To YSSY');
  assert.deepEqual(published().map(message => message.target.icao), ['YMML', 'YSSY']);
});

test('a shared diversion on a phone retires earlier airport replies and scenery retries for that leg', (t) => {
  const { liveMapStore, lookups, published, success } = startSharedRouteRuntime(t, null, { scope: 'read-only' });
  emitWsMessage({ type: 'flightPlan', origin: 'YMML', destination: 'YBBN', arrivalRunway: '19R' });
  const [origin, destination] = lookups();
  emitWsMessage({ type: 'airportLookupResult', requestId: origin.requestId, success: false, retryable: true });
  emitWsMessage({ type: 'destinationTarget', target: { icao: 'YMAV', name: 'Avalon', lat: -38.0394, lon: 144.4694 } });
  success(destination);
  emitWsMessage({ type: 'airportLookupResult', requestId: destination.requestId, success: false, error: 'Old destination lookup failed' });
  assert.equal(liveMapStore.targetInput, 'YMAV');
  assert.equal(liveMapStore.targetStatusTone, 'neutral');
  assert.equal(liveMapStore.destinationProgressLabel, 'To YMAV');
  t.mock.timers.tick(1000);
  const retry = lookups().at(-1);
  assert.equal(retry.icao, 'YMML', 'the other leg still owns its retry');
  emitWsMessage({ type: 'airportLookupResult', requestId: retry.requestId, success: false, retryable: true });
  emitWsMessage({ type: 'originTarget', target: { icao: 'YSSY', name: 'Sydney', lat: -33.9461, lon: 151.1772 } });
  t.mock.timers.tick(6000);
  success(retry);
  assert.equal(lookups().length, 3);
  assert.equal(liveMapStore.originInput, 'YSSY');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMAV');
  assert.deepEqual(published(), []);
});

test('desktop reconnect retains a manual origin and cleared destination through the saved dispatch echo', async (t) => {
  const status = reactive({ websocket: 'ready' });
  const authorization = { scope: 'full-control', acknowledged: true };
  const { liveMapStore, lookups, published, success, share, snapshotReply } = startSharedRouteRuntime(t, status, authorization);
  const dispatch = { origin: 'YSSY', destination: 'YMMB', generatedAt: 1795212000 };
  share(dispatch);
  lookups().forEach(success);
  liveMapStore.setOriginInput('YMML');
  liveMapStore.requestSetOrigin();
  success(lookups().at(-1));
  const manualOrigin = published().at(-1).target;
  liveMapStore.requestClearTarget();
  const count = lookups().length;
  authorization.scope = 'read-only';
  authorization.acknowledged = false;
  status.websocket = 'disconnected';
  await nextTick();
  status.websocket = 'ready';
  await nextTick();
  assert.equal(lookups().length, count, 'opening a socket does not turn the desktop into a phone');
  authorization.scope = 'full-control';
  authorization.acknowledged = true;
  emitWsMessage({ type: 'authorizationScope', scope: authorization.scope });
  snapshotReply('Origin', manualOrigin);
  snapshotReply('Destination', null);
  emitWsMessage({ type: 'flightPlan', ...dispatch });
  assert.equal(lookups().length, count, 'an echo of the same dispatch leaves both manual choices in place');
  assert.equal(liveMapStore.originInput, 'YMML');
  assert.equal(liveMapStore.targetInput, '');
  share({ ...dispatch, generatedAt: dispatch.generatedAt + 86400 });
  assert.deepEqual(lookups().slice(count).map(request => request.icao), ['YSSY', 'YMMB'],
    'a newly generated dispatch for the same airports can select them again');
  lookups().slice(count).forEach(success);
  const beforeRouteChange = lookups().length;
  share({ origin: 'YBBN', destination: 'YMAV' });
  assert.deepEqual(lookups().slice(beforeRouteChange).map(request => request.icao), ['YBBN', 'YMAV']);
});

test('a phone restores its own plan once its access is confirmed and keeps its lookups local', async (t) => {
  const status = reactive({ websocket: 'connecting' });
  const authorization = { scope: 'read-only', acknowledged: false };
  const { liveMapStore, simbriefStore, lookups, published, success } = startSharedRouteRuntime(t, status, authorization);
  simbriefStore.plan = { origin: 'YSSY', destination: 'YMMB' };
  status.websocket = 'ready';
  await nextTick();
  assert.deepEqual(lookups(), []);
  authorization.acknowledged = true;
  emitWsMessage({ type: 'authorizationScope', scope: authorization.scope });
  emitWsMessage({ type: 'authorizationScope', scope: authorization.scope });
  emitWsMessage({ type: 'flightPlan', origin: 'YMML', destination: 'YBBN' });
  assert.deepEqual(lookups().map(request => request.icao), ['YSSY', 'YMMB']);
  const [origin, destination] = lookups();
  success(origin);
  emitWsMessage({ type: 'airportLookupResult', requestId: destination.requestId, success: false, retryable: true });
  authorization.scope = 'full-control';
  emitWsMessage({ type: 'authorizationScope', scope: authorization.scope });
  t.mock.timers.tick(1000);
  success(lookups().at(-1));
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMMB');
  assert.deepEqual(published(), [], 'a pending phone lookup retains its original access through a retry');
});

test('a newly opened map restores a manually selected origin and empty destination from another panel', (t) => {
  const { liveMapStore, lookups, published, snapshotReply } = startSharedRouteRuntime(t);
  emitWsMessage({ type: 'flightPlan', origin: 'YSSY', destination: 'YMMB', mapTargetOverrides: ['origin', 'destination'] });
  snapshotReply('Destination', null);
  snapshotReply('Origin', { icao: 'YMML', name: 'Melbourne', lat: -37.6733, lon: 144.8433 });
  assert.equal(liveMapStore.originInput, 'YMML');
  assert.equal(liveMapStore.targetInput, '');
  assert.deepEqual(lookups(), []);
  assert.deepEqual(published(), []);
});

test('delayed target snapshots after reconnect preserve the shared route during scenery loading', async (t) => {
  const statusStore = reactive({ websocket: 'ready' });
  const { liveMapStore, lookups, published, success, share, snapshotReply } = startSharedRouteRuntime(t, statusStore);
  statusStore.websocket = 'disconnected';
  await nextTick();
  statusStore.websocket = 'ready';
  await nextTick();
  emitWsMessage({ type: 'flightPlan', origin: 'YSSY', destination: 'YMMB', arrivalRunway: '13R' });
  const [origin, destination] = lookups();
  emitWsMessage({ type: 'airportLookupResult', requestId: destination.requestId, success: false, retryable: true });
  success(origin);
  snapshotReply('Origin', null);
  snapshotReply('Destination', { icao: 'YMML', lat: -37.6733, lon: 144.8433 });
  t.mock.timers.tick(1000);
  assert.deepEqual(lookups().map(request => request.icao), ['YSSY', 'YMMB', 'YMMB']);
  success(lookups().at(-1));
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMMB RWY 13R');
  assert.deepEqual(published().map(message => message.target.icao), ['YSSY', 'YMMB']);

  share({ origin: 'YBBN', destination: 'YMAV' });
  const diversion = lookups().slice(-2);
  emitWsMessage({ type: 'originTarget', target: null });
  emitWsMessage({ type: 'destinationTarget', target: null });
  diversion.forEach(success);
  assert.equal(liveMapStore.originInput, '');
  assert.equal(liveMapStore.targetInput, '');
  assert.equal(published().length, 2);
});

test('restoring a shared route retires pending lookups for a superseded diversion', (t) => {
  const { liveMapStore, lookups, published, success } = startSharedRouteRuntime(t);
  const saved = { type: 'flightPlan', origin: 'YSSY', destination: 'YMMB', arrivalRunway: '13R' };
  emitWsMessage(saved);
  lookups().forEach(success);
  emitWsMessage({ type: 'position', lat: -33.94, lon: 151.18 });
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMMB RWY 13R');
  emitWsMessage({ type: 'flightPlan', origin: 'YBBN', destination: 'YMML' });
  const diversion = lookups().slice(-2);
  emitWsMessage({ type: 'airportLookupResult', requestId: diversion[1].requestId,
    icao: 'YMML', success: false, retryable: true, error: 'Airport scenery is loading' });
  const publishedBeforeRestore = published().length;
  emitWsMessage(saved);
  const beforeRetry = lookups().length;
  t.mock.timers.tick(1000);
  assert.equal(lookups().length, beforeRetry, 'the superseded destination cannot retry');
  diversion.forEach(success);
  assert.equal(liveMapStore.originInput, 'YSSY');
  assert.equal(liveMapStore.targetInput, 'YMMB');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMMB RWY 13R');
  assert.equal(published().length, publishedBeforeRestore);
  liveMapStore.setTargetInput('YMML');
  liveMapStore.requestSetTarget();
  const manual = lookups().at(-1);
  emitWsMessage(saved);
  success(manual);
  assert.equal(liveMapStore.targetInput, 'YMML', 'a repeated plan leaves a manual airport selection with its caller');
});

test('SimBrief Clear removes both settled airports, manual selections and pending lookups', (t) => {
  const { liveMapStore, simbriefStore, lookups, published, success, share } = startSharedRouteRuntime(t);
  const plan = { origin: 'YSSY', destination: 'YMMB', arrivalRunway: '13R' };

  share(plan);
  const [origin, destination] = lookups();
  emitWsMessage({ type: 'airportLookupResult', requestId: destination.requestId, success: false, retryable: true });
  assert.equal(simbriefStore.clearOfp(), true);
  success(origin);
  t.mock.timers.tick(1000);
  assert.deepEqual(published(), [], 'a cleared plan cannot publish airports to the other panels');
  assert.equal(lookups().length, 2, 'the scenery retry was retired');
  assert.equal(liveMapStore.originInput, '');
  assert.equal(liveMapStore.targetInput, '');

  share(plan);
  lookups().slice(-2).forEach(success);
  assert.equal(liveMapStore.destinationProgressText, 'Awaiting position');
  share({ ...plan, origin: 'YBBN', destination: 'YMAV' });
  const diversion = lookups().slice(-2);
  liveMapStore.setTargetInput('YMML');
  liveMapStore.requestSetTarget();
  const manual = lookups().at(-1);
  assert.equal(simbriefStore.clearOfp(), true);
  assert.equal(liveMapStore.originInput, '');
  assert.equal(liveMapStore.targetInput, '');
  assert.equal(liveMapStore.destinationProgressVisible, false);
  assert.equal(liveMapStore.destinationProgressText, '--');
  assert.equal(liveMapStore.destinationProgressTitle, '');
  diversion.forEach(success);
  success(manual);
  assert.deepEqual(published().map(message => message.target.icao), ['YSSY', 'YMMB']);
  assert.equal(liveMapStore.destinationProgressVisible, false);
  assert.ok(published().every(message => message.fromFlightPlan), 'the backend can reject retired plan lookups');

  share(plan);
  lookups().slice(-2).forEach(success);
  share({ ...plan, destination: 'YMML' });
  const pendingDestination = lookups().at(-1);
  liveMapStore.setTargetInput('YMEN');
  share({ ...plan, destination: null });
  success(pendingDestination);
  assert.equal(liveMapStore.targetInput, 'YMEN', 'retiring a plan leg preserves the manual input draft');
  assert.equal(liveMapStore.destinationProgressLabel, 'From YSSY -> To YMMB');
  assert.equal(published().length, 4);
});

test('Clear retires an unfinished import and replays only an unconfirmed change to the same backend', async (t) => {
  setActivePinia(createPinia());
  const store = useSimbriefStore();
  const sent = [];
  const requests = [];
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((resolve, reject) => {
    requests.push({ resolve, reject, signal });
  }));
  const importReply = { ok: true, json: async () => ({ ok: true, ofp: {
    origin: { icao_code: 'YMML' }, destination: { icao_code: 'YBAS' },
  } }) };
  let online = false;
  store.bindRuntime({ sendMessage: message => { if (online) sent.push(message); return online; } });
  store.connectSession('run-one', true);
  store.username = 'fixture-pilot';
  const retired = store.fetchOfp();
  store.clearOfp();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(store.receiveSharedPlan({ username: 'older', destination: 'YMML' }), false);
  online = true;
  store.connectSession('run-one', true);
  assert.deepEqual(sent, [{ type: 'flightPlan', cleared: true, username: '' }]);
  store.receiveSharedPlan(sent[0]);
  const fresh = store.fetchOfp();
  requests[0].resolve(importReply);
  await retired;
  assert.equal(store.plan, null);
  assert.equal(store.fetchInProgress, true);
  requests[1].resolve(importReply);
  await fresh;
  assert.equal(store.plan.destination, 'YBAS');
  const interrupted = store.fetchOfp();
  store.connectSession('run-two', true);
  requests[2].reject(new Error('old request closed'));
  await interrupted;
  assert.equal(store.plan, null);
  assert.equal(store.error, '');
  assert.equal(store.fetchInProgress, false);
  assert.equal(sent.length, 2);
});

for (const suspendedFrames of [false, true]) {
  test(`live 3D preserves a continuous climb and descent with ${suspendedFrames ? 'suspended' : 'normal'} display frames`, async () => {
    setActivePinia(createPinia());
    const liveMapStore = useLiveMapStore();
    const tabsStore = reactive({ activeTabId: 'aircraft' });
    const windowRef = createFakeWindow();
    windowRef.addEventListener = () => {};
    windowRef.removeEventListener = () => {};
    const mapEl = { offsetParent: {} };
    const map3dEl = { offsetParent: {}, clientWidth: 800, clientHeight: 600 };
    let clock = 1_000_000;
    let controller;
    let scene;
    const cleanup = initLiveMapRuntime({
      liveMapStore,
      tabsStore,
      windowRef,
      localStorageRef: null,
      getElementById: (id) => id === 'live-map' ? mapEl : map3dEl,
      subscribeWsMessageSignal: subscribeWsMessage,
      subscribeTelemetryMessageSignal: subscribeWsMessageReceived,
      create3dController: (options) => {
        controller = createLiveMap3dController({
          ...options,
          now: () => clock,
          loadThree: async () => ({}),
          createScene: (sceneOptions) => (scene = createFakeScene(sceneOptions)),
        });
        return controller;
      },
    });
    const displayedAltitudes = [];
    const batcher = createMessageFrameBatcher({
      windowRef: { requestAnimationFrame() {} },
      coalescedMessageTypes: FRAME_COALESCED_MESSAGE_TYPES,
      immediateMessageTypes: IMMEDIATE_MESSAGE_TYPES,
      onMessageReceived: emitWsMessageReceived,
      handleMessage: (message) => {
        if (message.type === 'altitude') displayedAltitudes.push(message.plane);
        emitWsMessage(message);
      },
    });

    try {
      batcher.enqueue({ type: 'altitude', msl: 1000, plane: 1000 });
      batcher.flush();
      const altitudes = Array.from({ length: 121 }, (_, index) => 1000 + Math.min(index, 120 - index) * 100);
      for (let index = 0; index < altitudes.length; index += 1) {
        clock += 2000;
        batcher.enqueue({ type: 'altitude', msl: altitudes[index], plane: altitudes[index] });
        batcher.enqueue({ type: 'gs', value: 200 + index });
        batcher.enqueue({ type: 'vs', value: index <= 60 ? 3000 : -3000 });
        batcher.enqueue({ type: 'position', lat: 53 - index * 0.002, lon: -2 });
        if (!suspendedFrames) batcher.flush();
      }
      assert.equal(controller.getTrackSize(), altitudes.length);
      assert.equal(displayedAltitudes.length, suspendedFrames ? 1 : 122);
      assert.equal(batcher.queuedCount(), suspendedFrames ? 3 : 0, 'display telemetry stays coalesced');
      batcher.flush();
      clock += 2000;
      batcher.enqueue({ type: 'position', lat: 53 - 121 * 0.002, lon: -2 });
      altitudes.push(altitudes.at(-1));

      liveMapStore.setViewMode('3d');
      tabsStore.activeTabId = 'livemap';
      await nextTick();
      await flushPromises();
      assert.ok(scene?.state.track, 'the scene draws the history collected before activation');
      const positions = scene.state.track.pathPositions;
      const scale = scene.state.aircraft.altitudeUnitsPerFoot;
      // The flat ground sits at the lowest altitude.
      const floorFt = scene.state.aircraft.floorFt;
      assert.equal(floorFt, 1000);
      assert.equal(scene.state.track.pointCount, altitudes.length, 'processed messages must not duplicate samples');
      assert.equal(positions.length, (altitudes.length - 1) * 6);
      for (let index = 0; index < altitudes.length - 1; index += 1) {
        assert.ok(Math.abs(positions[index * 6 + 1] / scale + floorFt - altitudes[index]) < 0.01,
          `span ${index} starts at its received altitude`);
        assert.ok(Math.abs(positions[index * 6 + 4] / scale + floorFt - altitudes[index + 1]) < 0.01,
          `span ${index} ends at its received altitude`);
      }
      assert.equal(liveMapStore.scene3dHud.altitudeFt, 1000);
      assert.equal(liveMapStore.scene3dHud.groundSpeedKts, 320);
      assert.equal(liveMapStore.scene3dHud.verticalSpeedFpm, -3000);

      // A delayed processed altitude must not overwrite a newer raw sample.
      emitWsMessageReceived({ type: 'altitude', plane: 1100 });
      emitWsMessage({ type: 'altitude', plane: 9000 });
      assert.equal(liveMapStore.scene3dHud.altitudeFt, 1100);
    } finally {
      cleanup();
    }
    const countAfterCleanup = controller.getTrackSize();
    emitWsMessageReceived({ type: 'position', lat: 52, lon: -2 });
    emitWsMessage({ type: 'position', lat: 52, lon: -2 });
    assert.equal(controller.getTrackSize(), countAfterCleanup, 'both subscriptions are removed on cleanup');
  });
}

test('a new flight recording starts new trails and the marker dims without live simulator telemetry', async (t) => {
  setActivePinia(createPinia());
  const liveMapStore = useLiveMapStore();
  const tabsStore = reactive({ activeTabId: 'livemap' });
  const statusStore = reactive({ websocket: 'ready', simConnected: false });
  const windowRef = createFakeWindow();
  windowRef.addEventListener = () => {};
  windowRef.removeEventListener = () => {};
  const glyph = { style: {} };
  const tracks = [];
  const layer = () => ({
    addTo() { return this; },
    bindTooltip() { return this; },
    setLatLng() { return this; },
    getElement: () => ({ querySelector: selector => (selector === '.live-plane-glyph' ? glyph : null) }),
  });
  const leafletMap = {
    setView() { return this; },
    panTo() { return this; },
    on() { return this; },
    getZoom: () => 11,
    getCenter: () => ({ lat: 47.6, lng: -52.7 }),
    invalidateSize() {},
    removeLayer() {},
    getSize: () => ({ x: 800, y: 600 }),
  };
  windowRef.L = {
    map: () => leafletMap,
    marker: layer,
    circleMarker: layer,
    divIcon: config => config,
    polyline(latLngs, options) {
      if (options?.className === 'flight-track-line') tracks.push(latLngs);
      return layer();
    },
  };
  let clockMs = Date.parse('2026-12-13T13:00:05Z');
  let controller3d;
  const cleanup = initLiveMapRuntime({
    liveMapStore, tabsStore, statusStore, windowRef,
    localStorageRef: null,
    allowOnlineMapTiles: () => false,
    getElementById: () => ({ offsetParent: {}, clientWidth: 800, clientHeight: 600 }),
    subscribeWsMessageSignal: subscribeWsMessage,
    create3dController: (options) => (controller3d = createLiveMap3dController({
      ...options, now: () => clockMs, loadThree: async () => ({}),
      createScene: sceneOptions => createFakeScene(sceneOptions),
    })),
  });
  t.after(cleanup);
  // Positions from two recorded flights at St. John's (13 December 2026):
  // a departure from CYYT, then a new recording on a straight-in approach.
  const fly = (points) => {
    for (const [lat, lon] of points) {
      clockMs += 30_000;
      emitWsMessage({ type: 'position', lat, lon, hdg: 290 });
    }
  };
  const departure = [[47.611644, -52.733607], [47.624314, -52.750177], [47.638063, -52.770424], [47.614336, -52.813857]];
  const approach = [[47.636671, -52.491390], [47.632974, -52.511075], [47.630700, -52.532895]];

  // A window that opens after the simulator disconnected still shows the
  // replayed last position, dimmed.
  fly(departure.slice(0, 1));
  assert.equal(glyph.style.opacity, '0.3');
  statusStore.simConnected = true;
  await nextTick();
  assert.equal(glyph.style.opacity, '1');

  // That window opened partway through the recording: its first report keeps
  // the trail, and a reconnect reports the same session.
  emitWsMessage({ type: 'flightRecording', status: 'recording', recordingSessionId: 'departure' });
  fly(departure.slice(1));
  statusStore.websocket = 'disconnected';
  await nextTick();
  assert.equal(glyph.style.opacity, '0.3', 'a lost backend connection dims the marker');
  statusStore.websocket = 'ready';
  await nextTick();
  emitWsMessage({ type: 'flightRecording', status: 'recording', recordingSessionId: 'departure' });
  assert.deepEqual(tracks.at(-1)[0], departure[0], 'the 2D trail survives a reconnect');
  assert.equal(controller3d.getTrackSize(), departure.length, 'the 3D trail survives a reconnect');

  statusStore.simConnected = false;
  await nextTick();
  assert.equal(glyph.style.opacity, '0.3', 'a simulator disconnect dims the marker');
  statusStore.simConnected = true;
  await nextTick();
  assert.equal(glyph.style.opacity, '1');

  emitWsMessage({ type: 'flightRecording', status: 'finalizing' });
  emitWsMessage({ type: 'flightRecording', status: 'stopped' });
  emitWsMessage({ type: 'flightRecording', status: 'recording', recordingSessionId: 'approach' });
  assert.equal(controller3d.getTrackSize(), 0, 'a new recording clears the 3D trail');
  fly(approach);
  assert.deepEqual(tracks.at(-1), approach, 'the 2D trail holds only the new flight');
  assert.equal(controller3d.getTrackSize(), approach.length);
});

test('foregrounding an unrelated tab keeps retained 3D rendering suspended until the map is visible', async () => {
  setActivePinia(createPinia());
  const liveMapStore = useLiveMapStore();
  liveMapStore.setViewMode('3d');
  const tabsStore = reactive({ activeTabId: 'livemap' });
  const windowRef = createFakeWindow();
  windowRef.addEventListener = () => {};
  windowRef.removeEventListener = () => {};
  const documentListeners = new Map();
  windowRef.document.addEventListener = (type, callback) => documentListeners.set(type, callback);
  windowRef.document.removeEventListener = (type) => documentListeners.delete(type);
  const mapEl = { offsetParent: {} };
  const map3dEl = { offsetParent: {}, clientWidth: 800, clientHeight: 600 };
  let controller;
  let scene;
  const cleanup = initLiveMapRuntime({
    liveMapStore,
    tabsStore,
    windowRef,
    localStorageRef: null,
    allowOnlineMapTiles: () => false,
    getElementById: (id) => id === 'live-map' ? mapEl : map3dEl,
    create3dController: (options) => {
      controller = createLiveMap3dController({
        ...options,
        loadThree: async () => ({}),
        createScene: (sceneOptions) => (scene = createFakeScene(sceneOptions)),
      });
      return controller;
    },
  });
  try {
    controller.handleAltitudeMessage({ plane: 5000 });
    controller.handlePositionMessage({ lat: 53, lon: -2 });
    await flushPromises();
    windowRef.runTimers();
    assert.equal(scene.isActive(), true);

    windowRef.document.visibilityState = 'hidden';
    documentListeners.get('visibilitychange')();
    assert.equal(scene.isActive(), false, 'backgrounding the selected map suspends its scene');
    const backgroundUpdates = scene.countCalls('setAircraft');
    controller.handleAltitudeMessage({ plane: 5500 });
    controller.handlePositionMessage({ lat: 53.01, lon: -2 });
    windowRef.runTimers();
    assert.equal(scene.countCalls('setAircraft'), backgroundUpdates, 'background telemetry does not redraw');
    windowRef.document.visibilityState = 'visible';
    documentListeners.get('visibilitychange')();
    assert.equal(scene.isActive(), true);
    assert.equal(scene.state.aircraft.altitudeFt, 5500);

    tabsStore.panelShortcutOpen = true;
    await nextTick();
    assert.equal(scene.isActive(), false, 'the phone panel covers the map even though Live remains selected');
    const beforePanel = scene.countCalls('setGroundTiles');
    controller.handlePositionMessage({ lat: 53.02, lon: -2 });
    windowRef.runTimers();
    assert.equal(scene.countCalls('setGroundTiles'), beforePanel);
    tabsStore.panelShortcutOpen = false;
    await nextTick();
    assert.equal(scene.isActive(), true, 'Exit resumes the retained map');

    tabsStore.activeTabId = 'autopilot';
    map3dEl.offsetParent = null;
    await nextTick();
    assert.equal(scene.isActive(), false, 'leaving the map suspends its scene');
    const starts = scene.countCalls('start');
    const groundRefreshes = scene.countCalls('setGroundTiles');
    windowRef.document.hidden = true;
    documentListeners.get('visibilitychange')();
    windowRef.document.hidden = false;
    documentListeners.get('visibilitychange')();
    windowRef.runTimers();
    assert.equal(scene.isActive(), false, 'foregrounding Aircraft must not resume the hidden map');
    assert.equal(scene.countCalls('start'), starts);
    assert.equal(scene.countCalls('setGroundTiles'), groundRefreshes, 'hidden foreground does not restart tile work');

    controller.handleAltitudeMessage({ plane: 6000 });
    controller.handlePositionMessage({ lat: 53.02, lon: -2 });
    tabsStore.activeTabId = 'livemap';
    map3dEl.offsetParent = {};
    await nextTick();
    assert.equal(scene.isActive(), true, 'returning to the visible map resumes it');
    assert.equal(scene.state.aircraft.altitudeFt, 6000, 'hidden telemetry is retained for the return');
    assert.equal(liveMapStore.scene3dHud.altitudeFt, 6000);
  } finally {
    cleanup();
  }
  assert.equal(documentListeners.has('visibilitychange'), false);
});
