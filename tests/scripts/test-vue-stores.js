#!/usr/bin/env node
'use strict';

const assert = require('assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const repoRoot = path.join(__dirname, '..', '..');
const sharedSettings = require(path.join(repoRoot, 'shared', 'app-settings-shared.js'));

function toFrontendUrl(...segments) {
  return pathToFileURL(path.join(repoRoot, 'frontend', ...segments)).href;
}

function createStorage(seed = {}) {
  const values = new Map(Object.entries(seed).map(([key, value]) => [key, String(value)]));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    clear() {
      values.clear();
    },
    dump() {
      return Object.fromEntries(values.entries());
    },
  };
}

function installBrowserGlobals(options = {}) {
  const storage = options.storage || createStorage();
  const matchMedia = options.matchMedia || (() => ({ matches: false }));
  const windowRef = globalThis;

  windowRef.window = windowRef;
  windowRef.document = options.document || {};
  windowRef.localStorage = storage;
  windowRef.matchMedia = matchMedia;
  windowRef.WebSocket = { OPEN: 1 };
  windowRef.FlightFabricAppSettings = sharedSettings;

  return { storage, windowRef };
}

function clearBrowserGlobals() {
  delete globalThis.document;
  delete globalThis.electronAPI;
  delete globalThis.localStorage;
  delete globalThis.matchMedia;
  delete globalThis.WebSocket;
  delete globalThis.FlightFabricAppSettings;
  globalThis.window = globalThis;
}

async function main() {
  const { createPinia, setActivePinia } = await import(toFrontendUrl('node_modules', 'pinia', 'dist', 'pinia.mjs'));
  const { useTabsStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'shell', 'tabs.js'));
  const { resolveTabs } = await import(toFrontendUrl('src', 'vue', 'tab-config.js'));
  const { useSettingsEditorStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'settings-editor.js'));
  const { useSettingsFormStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'settings-form.js'));
  const { useSettingsUiStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'settings-ui.js'));
  const { useToolbarPanelStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'toolbar-panel.js'));
  const { useAppSettingsStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'app-settings.js'));
  const { useLiveMapStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'flight', 'live-map.js'));
  const { useSimbriefStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'flight', 'simbrief.js'));
  const { buildRunwayAnalysisSections } = await import(toFrontendUrl('src', 'vue', 'simbrief-runway-analysis.js'));
  const { useTimelineStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'logbook', 'timeline.js'));
  const { useProfilesStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'profiles.js'));
  const { useLogbookStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'logbook', 'logbook.js'));
  const { useFlightStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'flight', 'flight.js'));
  const { useFeedbackStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'shell', 'feedback.js'));
  const { useLandingStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'flight', 'landing.js'));
  const { useTakeoffStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'flight', 'takeoff.js'));
  const { useAircraftControlsStore, normalizeAircraftSearchText } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'aircraft-controls.js'));
  const { useAircraftPanelsStore, usePanelStudioStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'aircraft-panels.js'));
  const { usePresetStudioStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'preset-studio.js'));
  const { usePanelCatalogueStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'aircraft-controls.js'));
  const { arrange, copyLayout, nextTile, resizedBox, readPanelFile, writePanelFile } =
    await import(toFrontendUrl('src', 'aircraft', 'panels', 'panel-layout.js'));
  const { useAircraftSpecificStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'aircraft', 'aircraft-specific.js'));
  const { usePreferencesStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'settings', 'preferences.js'));
  const { useStatusStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'system', 'status.js'));
  const { usePromptsStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'shell', 'prompts.js'));
  const { useSupportStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'shell', 'support.js'));
  const { useWhatsNewStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'shell', 'whats-new.js'));
  const supportRules = await import(toFrontendUrl('src', 'support', 'milestones.js'));
  const { resolveWhatsNewDecision, extractSemver } = await import(toFrontendUrl('src', 'app', 'whats-new.js'));
  const { useSystemHostStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'system', 'system-host.js'));
  const { useVoiceControlStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'voice', 'voice-control.js'));
  const {
    matchesMedia,
    readStorageJson,
    readStorageValue,
    removeStorageValue,
    writeStorageJson,
    writeStorageValue,
  } = await import(toFrontendUrl('src', 'app', 'browser-environment.js'));
  const {
    formatBytes,
    formatDistanceNm,
    formatDuration,
    formatFuelBurn,
    getFiniteDistanceNm,
    getFiniteFuelBurnGal,
  } = await import(toFrontendUrl('src', 'utils', 'formatting.js'));
  const {
    buildLandingPresentation,
    buildLandingVerdict,
    gradeSeverity,
    resolveStabilityVerdict,
  } = await import(toFrontendUrl('src', 'landing', 'scoring.js'));
  const {
    getStabilityContextSummary,
    getStabilityMetricPresentation,
  } = await import(toFrontendUrl('src', 'landing', 'stability-context.js'));
  const { buildDebriefReasons } = await import(toFrontendUrl('src', 'landing', 'debrief-insights.js'));
  const { buildLandingWindPresentation } = await import(toFrontendUrl('src', 'landing', 'wind.js'));
  const { buildTimelineEventRows, buildTimelineEventRowState } = await import(toFrontendUrl('src', 'timeline', 'events', 'rows.js'));
  const { buildTimelineEventDetailState } = await import(toFrontendUrl('src', 'timeline', 'events', 'detail.js'));
  const {
    eventCategory,
    eventPassesMapFilter,
    getTimelineEventMarkerVisual,
  } = await import(toFrontendUrl('src', 'timeline', 'map', 'event-markers.js'));
  const { buildLandingDetailSections } = await import(toFrontendUrl('src', 'timeline', 'events', 'landing-detail.js'));
  const {
    buildTimelineSummaryState,
    countViolationMoments,
    normalizeTimelineForUI,
  } = await import(toFrontendUrl('src', 'timeline', 'model.js'));
  const { setAppService } = await import(toFrontendUrl('app-shared.js'));

  let passed = 0;
  let failed = 0;

  function resetAppServices() {
    const keys = [
      'getWs',
      'getWsUrl',
      'getWsSend',
      'getAuthorizationScope',
      'sendWs',
      'getBackendHttpBase',
      'ui',
      'getAppSettings',
      'isValidCoord',
      'handleMessage',
      'showTimelineLanding',
      'reconnect',
    ];
    for (const key of keys) {
      setAppService(key, null);
    }
  }

  function resetStoreTestContext(options = {}) {
    clearBrowserGlobals();
    const context = installBrowserGlobals(options);
    resetAppServices();
    setActivePinia(createPinia());
    return context;
  }

  async function test(name, fn) {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${name}`);
      console.error(`    ${error.message}`);
    }
  }

  console.log('\n=== Vue / Pinia Store Tests ===\n');

  console.log('--- shared frontend formatting ---\n');
  await test('panel readbacks distinguish a mapped flaps UP detent from zero deflection or handle percent', () => {
    resetStoreTestContext();
    const flight = useFlightStore();
    const up = { notch: 0, label: 'UP', percent: 0, source: 'profile' };
    flight.updateFlaps({ value: up });
    assert.equal(flight.telemetry.flapsDetent.value, 'up');
    assert(Number.isFinite(flight.telemetry.flapsDetent.receivedAt));
    for (const source of ['percent', 'angle-generic']) {
      flight.updateFlaps({ value: { ...up, source } });
      assert.equal(flight.telemetry.flapsDetent, null);
    }
    flight.updateFlaps({ value: { source: 'profile', notch: 15, label: '15', percent: 63 } });
    assert.equal(flight.telemetry.flapsDetent.value, '15');
    flight.updateFlaps({ value: { ...up, available: false } });
    assert.equal(flight.telemetry.flapsDetent, null);
    flight.updateGear({ gearState: 'DOWN', parkingBrake: false });
    flight.updateSpoilers({ state: 'ARMED' });
    assert(Number.isFinite(flight.telemetry.gearReceivedAt));
    assert(Number.isFinite(flight.telemetry.spoilersReceivedAt));
    flight.updateGear(null);
    flight.updateSpoilers({ available: false });
    assert.equal(flight.telemetry.gearReceivedAt, null);
    assert.equal(flight.telemetry.spoilersReceivedAt, null);
  });

  await test('panel placement keeps phone and tablet independent and rejects an occupied drop', () => {
    const first = { phone: [0, 0, 2, 2], tablet: [4, 0, 2, 2], face: 'auto' };
    const sizes = [[2, 2], [2, 1], [1, 2], [1, 1]];
    assert.equal(nextTile([first], sizes, 'phone', [1, 1]), null);
    assert.deepEqual(nextTile([first], sizes, 'phone', [3, 3]),
      { phone: [2, 3, 2, 2], tablet: [0, 0, 2, 2], face: 'auto' });
    const narrow = { phone: [3, 0, 1, 2], tablet: [3, 0, 1, 2], face: 'auto' };
    assert.deepEqual(nextTile([first, narrow], sizes, 'phone', [2, 0]),
      { phone: [2, 0, 1, 2], tablet: [0, 0, 2, 2], face: 'auto' }, 'compact only on the targeted layout');
    assert.equal(nextTile([first, narrow], [[2, 2], [2, 1]], 'phone', [2, 0]), null, 'no unsupported size or unrelated cell');
  });

  await test('a full 64-dial panel fits both grids and round-trips without relaxing the control limit', () => {
    const commandIds = Array.from({ length: 64 }, (_, n) => 'test.dial' + n);
    const layout = arrange(commandIds, () => ({ input: { kind: 'number' } }));
    assert.deepEqual(layout.items[31].phone, [2, 30, 2, 2], 'the first 32 placements stay unchanged');
    assert.deepEqual(layout.items[63].phone, [2, 62, 2, 2], 'the last dial fits within the 64-row grid');
    const panel = { name: 'Dials', commandIds, layout, profileKey: 'test' };
    const file = writePanelFile(panel, panel.profileKey);
    assert(Buffer.byteLength(file) < 64 * 1024);
    assert.deepEqual(readPanelFile(file), panel);
    const overLimit = { name: panel.name, commandIds: [...commandIds, 'test.extra'] };
    assert.throws(() => readPanelFile(writePanelFile(overLimit, panel.profileKey)));
  });

  await test('drafts can resize against an edge without changing the saved panel or its other screen', () => {
    const layout = { style: 'cockpit', items: [
      { phone: [0, 0, 2, 2], tablet: [0, 0, 2, 2], face: 'auto' },
      { phone: [3, 0, 1, 1], tablet: [4, 0, 1, 1], face: 'auto' },
    ] };
    const draft = copyLayout(layout);
    const tile = draft.items[1];
    tile.phone = resizedBox(draft.items, 'phone', 1, 2, 1);
    assert.deepEqual(tile.phone, [2, 0, 2, 1]);
    assert.deepEqual(tile.tablet, [4, 0, 1, 1]);
    assert.equal(resizedBox(draft.items, 'phone', 1, 3, 1), null, 'would overlap the first tile');
    tile.tablet[0] = 3;
    draft.items[0].phone[1] = 2;
    assert.deepEqual(layout.items[1], { phone: [3, 0, 1, 1], tablet: [4, 0, 1, 1], face: 'auto' });
    assert.deepEqual(layout.items[0].phone, [0, 0, 2, 2]);
  });

  await test('a v1 panel export preserves both layouts and hold protection on import and re-export', () => {
    const baseline = require('../fixtures/aircraft-panels/export-v1.json');
    const imported = readPanelFile(JSON.stringify(baseline));
    assert.deepEqual(JSON.parse(writePanelFile(imported, imported.profileKey)), baseline);
  });

  await test('panel files require valid UTF-8 and preserve intentional Unicode text', () => {
    const source = { ...require('../fixtures/aircraft-panels/export-v1.json'), name: 'Caf\u00e9' };
    const encoded = name => new TextEncoder().encode(JSON.stringify({ ...source, name })).buffer;
    assert.equal(readPanelFile(encoded(source.name)).name, source.name);
    assert.equal(readPanelFile(encoded('A\ufffdB')).name, 'A\ufffdB', 'a literal replacement character is valid');
    const withBom = new TextEncoder().encode('\ufeff' + JSON.stringify(source));
    assert.equal(readPanelFile(withBom.buffer).name, source.name);
    const damaged = Uint8Array.from(Buffer.from(JSON.stringify(source), 'latin1'));
    assert.throws(() => readPanelFile(damaged.buffer));
  });

  await test('panel imports reject repeated JSON keys within each object, including escaped spellings', () => {
    const file = require('../fixtures/aircraft-panels/export-v1.json');
    const text = JSON.stringify(file);
    for (const ambiguous of [
      text.replace('"version":', '"version":0,"version":'),
      text.replace('"name":', '"na\\u006de" : "First", "name":'),
      text.replace('"hold":', '"hold":false,"hold":'),
      text.replace('"name":', '"extra":[{"a":1,"a":2}],"name":'),
    ]) {
      assert.doesNotThrow(() => JSON.parse(ambiguous));
      assert.throws(() => readPanelFile(ambiguous), /duplicate/i);
    }
    const name = 'NAV "name": {A} \\ B';
    const imported = readPanelFile(JSON.stringify({ ...file, name, extra: [{ name }, { name }] }));
    assert.equal(imported.name, name);
    assert.deepEqual(imported.layout, file.layout);
  });

  await test('imported layouts keep only declarative choices and require valid positions on both screens', () => {
    const commandIds = ['flightGuidance.heading.set', 'surfaces.flaps.set'];
    const layout = arrange(commandIds, () => ({ input: { kind: 'number' } }));
    const panel = { name: 'Final', profileKey: 'msfs:fenix-a320', commandIds, layout };
    const file = { format: 'flightfabric.panel', version: 1, id: 'foreign', target: 275, ...panel };
    const exported = writePanelFile(file, panel.profileKey);
    assert.deepEqual(JSON.parse(exported), { format: file.format, version: 1, ...panel });
    assert.deepEqual(readPanelFile(exported), panel);
    const basic = { name: panel.name, commandIds };
    assert.deepEqual(readPanelFile(writePanelFile(basic, panel.profileKey)), { ...basic, profileKey: panel.profileKey });

    const parse = overrides => readPanelFile(JSON.stringify({ ...file, ...overrides }));
    assert.deepEqual(parse({}), panel);
    assert.throws(() => parse({ version: 2 }));
    assert.throws(() => parse({ commandIds: [commandIds[0], commandIds[0]] }));
    assert.throws(() => parse({ commandIds: ['constructor()', commandIds[1]] }));
    const [one, two] = layout.items;
    const withItem = changes => ({ layout: { ...layout, items: [one, { ...two, ...changes }] } });
    assert.deepEqual(parse(withItem({ value: 15, binding: 'external' })), panel);
    const protectedPanel = { ...panel, commandIds: [commandIds[0], 'surfaces.gear.set'], ...withItem({hold: true}) };
    assert.deepEqual(readPanelFile(writePanelFile(protectedPanel, panel.profileKey)), protectedPanel);
    assert.deepEqual(copyLayout(protectedPanel.layout), protectedPanel.layout, 'undo and copies preserve hold protection');
    assert.throws(() => parse(withItem({ hold: 'true' })));
    assert.throws(() => parse(withItem({ tablet: one.tablet })));
    assert.throws(() => parse(withItem({ phone: [3, 0, 2, 2] })));
    assert.throws(() => parse(withItem({ face: 'unrecognized' })));
  });

  await test('the 737 MCP starter uses offered actions only and exports a normal editable panel', async () => {
    const { createDefaultGuidancePanel } = await import(toFrontendUrl('src', 'vue', 'aircraft-specific', 'panel-templates.js'));
    const profileKey = 'bundled/msfs/pmdg-737';
    const speed = 'flightGuidance.speed.set', heading = 'flightGuidance.heading.set';
    const commands = { [speed]: { kind: 'action' }, [heading]: { kind: 'action' }, 'flightGuidance.lnav.engage': { kind: 'preset' } };
    const catalogue = { commands, configurationId: 'pmdg-737' };
    assert.equal(createDefaultGuidancePanel({ ...catalogue, configurationId: 'pmdg-777' }).title, '777 MCP');
    assert.equal(createDefaultGuidancePanel({ ...catalogue, configurationId: 'generic' }), null);
    assert.equal(createDefaultGuidancePanel({ ...catalogue, commands: {} }), null);
    const starter = createDefaultGuidancePanel(catalogue);
    assert.deepEqual(starter.commandIds, [speed, heading]);
    const copy = readPanelFile(writePanelFile(starter, profileKey));
    assert.deepEqual(copy, { profileKey, name: 'MCP', commandIds: [speed, heading], layout: starter.layout });
    assert.deepEqual(copy.layout.items[1].phone, [2, 0, 2, 2]);
    assert.deepEqual(copy.layout.items[1].tablet, [2, 0, 1, 2]);
    starter.layout.items[1].tablet[0] = 3;
    assert.deepEqual(createDefaultGuidancePanel(catalogue).layout, copy.layout);
  });

  await test('the ToLiss FCU filters by aircraft and saves editable EFIS and knob positions without presentation bindings', async () => {
    const { createDefaultGuidancePanel } = await import(toFrontendUrl('src', 'vue', 'aircraft-specific', 'panel-templates.js'));
    const { sizesFor, fitsSize } = await import(toFrontendUrl('src', 'aircraft', 'panels', 'panel-layout.js'));
    const profileKey = 'bundled/xplane/toliss-a320-family';
    const commands = {
      'flightGuidance.verticalSpeed.set': { kind:'action', input:{ kind:'number' } },
      'navigation.firstOfficer.mode': { kind:'action', input:{ kind:'enum' } },
      'flightGuidance.autopilot1.set': { kind:'preset' },
    };
    const catalogue = { configurationId:'toliss-a320-family', commands };
    assert.deepEqual(createDefaultGuidancePanel({ ...catalogue, configurationId:'fenix-a32x' }).commandIds,
      ['flightGuidance.verticalSpeed.set'], 'the Fenix profile does not inherit the ToLiss ND mode');
    const starter = createDefaultGuidancePanel(catalogue);
    assert.deepEqual(starter.commandIds, ['flightGuidance.verticalSpeed.set','navigation.firstOfficer.mode']);
    const { commandIds, layout } = starter;
    const copy = readPanelFile(writePanelFile(starter, profileKey));
    assert.deepEqual(copy, { profileKey, name:'FCU', commandIds, layout });
    for (const [index,id] of commandIds.entries()) {
      const sizes = sizesFor(id,commands[id].input.kind);
      for (const screen of ['phone','tablet']) assert.ok(fitsSize(layout.items[index][screen],sizes));
    }
    layout.items[0].phone[0] = 0;
    assert.deepEqual(createDefaultGuidancePanel(catalogue).layout,copy.layout);
  });

  await test('preset grids use catalogue IDs, separate personal buttons and always protect their activation', async () => {
    resetStoreTestContext();
    const { isGridCommand, requiresPanelHold, canHoldToActivate, sizesFor } =
      await import(toFrontendUrl('src', 'aircraft', 'panels', 'panel-layout.js'));
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), requests = [];
    const profileKey = 'bundled/msfs/fbw-a32nx';
    const preset = (id, input = { kind:'none' }) => ({ id, kind:'preset', input, label:id, group:'presets' });
    const percent = { kind:'number', min:0, max:100, step:1, units:'percent' };
    const builtIn = [preset('configuration.lights.afterLanding'), preset('configuration.cockpit.night'),
      preset('configuration.lighting.flood', percent), preset('configuration.lights.takeoff'),
      preset('configuration.lighting.cockpit', percent)];
    const personal = preset('user.preset.evening');
    const activate = localCommands => controls.applyControlCapabilities({ aircraftCommands: {
      profileKey, profileRevision:1, commands:builtIn, localCommands,
      inventory:[{ ...preset('configuration.lights.landing'), supported:false, mapped:true },
        { ...preset('configuration.lights.afterTakeoff'), supported:false, mapped:false }],
    } });
    try {
      activate([personal]);
      panels.connect('aircraft-control', message => { requests.push(message); return true; });
      panels.open();
      panels.receive({ ...requests.at(-1), panels:[], revision:0 });
      const find = id => panels.available.find(panel => panel.id === 'builtin:' + id);
      assert.deepEqual(find('presets').commandIds, ['configuration.lights.takeoff','configuration.lights.landing','configuration.lights.afterLanding',
        'configuration.cockpit.night','configuration.lighting.cockpit','configuration.lighting.flood']);
      assert(!controls.getAircraftCommand('configuration.lights.landing'), 'an unavailable tile cannot grant execution');
      assert.deepEqual(find('my-presets').commandIds, [personal.id]);
      assert.deepEqual(panels.savedPanels, [], 'no write or library seed is needed');
      for (const panel of [find('presets'), find('my-presets')]) {
        const file = readPanelFile(writePanelFile(panel, profileKey));
        assert.deepEqual(file, { name: panel.name, commandIds: panel.commandIds, layout: panel.layout, profileKey });
        for (const id of file.commandIds) assert.ok(isGridCommand(panels.layoutCommands[id]));
      }
      assert.ok(requiresPanelHold(personal.id) && canHoldToActivate(personal), 'the hold is independent of file options');
      assert.ok(requiresPanelHold('configuration.apu.start'));
      assert.equal(isGridCommand(preset(personal.id, percent)), false, 'personal commands take no inline parameters');
      assert.ok(sizesFor('configuration.lighting.flood', 'number').every(([w,h]) => w >= 2 && h === 2));
      activate([]);
      assert.equal(find('my-presets'), undefined, 'no empty personal panel or stale shortcut after access loss');
      assert.ok(find('presets'));
    } finally { panels.$dispose(); }
  });

  await test('lighting widgets preserve mixed readings, stale data gates and shared voice targets', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings, panelPresetReading } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const { pendingBrightnessPreset, sharesDimmers } = await import(toFrontendUrl('src', 'aircraft', 'panels', 'preset-presentation.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey:'bundled/msfs/fenix-a320', profileRevision:4 };
    const templateId = 'fenix-a32x';
    const percent = { kind:'number', min:0, max:100, step:1, units:'percent' };
    const flood = { id:'configuration.lighting.flood', kind:'preset', input:percent,
      brightnessFields:['lighting.mainFloodPercent','lighting.pedestalFloodPercent','lighting.captainMapPercent','lighting.firstOfficerMapPercent'],
      switchFields:[{ fieldId:'displays.domeLightMode', label:'Dome light' }] };
    const screens = { id:'configuration.lighting.displays', kind:'preset', input:percent, brightnessFields:['lighting.captainPfdPercent'] };
    const night = { id:'configuration.cockpit.night', kind:'preset', input:{ kind:'none' },
      brightnessFields:[...flood.brightnessFields, ...screens.brightnessFields] };
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands:[flood,screens,night] } });
    aircraft.applyProfile({ ...profile, _profileKey:profile.profileKey, aircraftSpecificTemplateId:templateId });
    const scope = effectScope();
    const { instruments } = scope.run(() => usePanelReadings(ref(true)));
    try {
      const at = Date.now(), updatedAt = new Date(at).toISOString();
      const values = { 'lighting.mainFloodPercent':0, 'lighting.pedestalFloodPercent':35, 'lighting.captainMapPercent':35,
        'lighting.firstOfficerMapPercent':0, 'displays.domeLightMode':'dim', 'lighting.captainPfdPercent':75 };
      assert.ok(aircraft.ingestState({ ...profile, templateId, available:true, updatedAt, values, unavailable:[],
        sourceStatus:{ overall:'connected' }, valueUpdatedAt:Object.fromEntries(Object.keys(values).map(id => [id, updatedAt])) }));
      assert.equal(instruments.value[flood.id].text, 'Mixed');
      assert.equal(instruments.value[flood.id].value, 18);
      assert.equal(instruments.value[flood.id].switches[0].position, 'DIM');
      assert.equal(instruments.value[screens.id].text, '75%');
      assert.equal(instruments.value[night.id].reason, '');
      assert.equal(instruments.value[night.id].value, undefined, 'a fixed preset never claims the average as its observed state');
      assert.match(panelPresetReading(flood, aircraft, controls, at + 2100).reason, /live dimmer/, 'a press rechecks between display ticks');
      controls.setCommandPending({ type:'canonical', commandId:night.id });
      assert.ok(sharesDimmers(flood, pendingBrightnessPreset(controls)));
      assert.equal(sharesDimmers(flood, screens), false);
      controls.resetPendingCommands();
      aircraft.valueUpdatedAt['lighting.pedestalFloodPercent'] = new Date(at - 3000).toISOString();
      assert.equal(instruments.value[flood.id].text, 'Unavailable');
      assert.equal(instruments.value[flood.id].value, null);
      assert.match(instruments.value[night.id].reason, /live dimmer/);
      assert.equal(instruments.value[screens.id].reason, '');
    } finally { scope.stop(); }
  });

  await test('a hand-built grid reads shared windows and live increments without any starter template', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey: 'bundled/msfs/fenix-a320', profileRevision: 1 };
    const templateId = 'fenix-a32x';
    const altitude = 'flightGuidance.altitude.set', speed = 'flightGuidance.speed.set';
    const hundred = 'flightGuidance.altitudeHundred.set', thousand = 'flightGuidance.altitudeThousand.set';
    const increment = 'flightGuidance.altitudeIncrementMode';
    const commands = [
      { id: altitude, input: { kind: 'number', min: 0, max: 49000, units: 'feet', step: 100 },
        dial: { field: 'flightGuidance.altitudeFt', scaleField: increment, scaleCommands: { hundred, thousand } } },
      { id: speed, input: { kind: 'number', min: 100, max: 399, units: 'knots', step: 1 },
        dial: { field: 'flightGuidance.speedValue', mode: { field: 'flightGuidance.machMode', value: false, alternate: 'MACH' } } },
    ];
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands } });
    aircraft.applyProfile({ ...profile, _profileKey: profile.profileKey, aircraftSpecificTemplateId: templateId });
    const scope = effectScope();
    const { instruments, readings } = scope.run(() => usePanelReadings(ref(true)));
    function report(fields) {
      const updatedAt = new Date().toISOString();
      const values = { 'flightGuidance.altitudeFt': 31000, ...fields };
      assert.ok(aircraft.ingestState({ ...profile, templateId, available: true, updatedAt, values, unavailable: [],
        sourceStatus: { overall: 'connected' }, valueUpdatedAt: Object.fromEntries(Object.keys(values).map(id => [id, updatedAt])) }));
    }
    try {
      report({ [increment]: 'hundred', 'flightGuidance.machMode': false, 'flightGuidance.speedValue': 270 });
      assert.equal(instruments.value[altitude].commandId, hundred);
      assert.equal(readings.value[altitude], 'Window 31000 ft');
      assert.equal(instruments.value[speed].value, 270);
      report({ [increment]: 'thousand', 'flightGuidance.machMode': true, 'flightGuidance.speedValue': 0.78 });
      assert.equal(instruments.value[altitude].commandId, thousand);
      assert.equal(instruments.value[speed].alternate, 'MACH');
      assert.equal(instruments.value[speed].value, null);
      aircraft.valueUpdatedAt[increment] = new Date(Date.now() - 3000).toISOString();
      assert.equal(instruments.value[altitude].commandId, null, 'an expired increment never defaults to 100 feet');
      assert.equal(instruments.value[altitude].value, 31000, 'the independently fresh display remains visible');
    } finally { scope.stop(); }
  });

  await test('MD-11 AUTO FLIGHT follows fresh AP channel changes without a pending press', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const { createDefaultGuidancePanel } = await import(toFrontendUrl('src', 'vue', 'aircraft-specific', 'panel-templates.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey: 'bundled/msfs/tfdi-md-11', profileRevision: 1 };
    const templateId = 'tfdi-md-11', id = 'flightGuidance.autoflight.request';
    const command = { id, kind: 'action', input: { kind: 'none' } };
    const template = createDefaultGuidancePanel({ configurationId: templateId, commands: { [id]: command } });
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands: [command] } });
    aircraft.applyProfile({ ...profile, _profileKey: profile.profileKey, aircraftSpecificTemplateId: templateId });
    const scope = effectScope();
    const { instruments } = scope.run(() => usePanelReadings(ref(true), ref(template)));
    try {
      for (const [state, text] of [['off', 'AP OFF'], ['ap1', 'AP1'], ['off', 'AP OFF'], ['ap2', 'AP2'], ['dual', 'AP1+2']]) {
        const updatedAt = new Date().toISOString();
        const values = { 'afs.apMaster': state !== 'off', 'afs.apState': state };
        assert.ok(aircraft.ingestState({ ...profile, templateId, available: true, updatedAt, values, unavailable: [],
          sourceStatus: { overall: 'connected' }, valueUpdatedAt: { 'afs.apMaster': updatedAt, 'afs.apState': updatedAt } }));
        assert.equal(instruments.value[id].position, text);
        assert.equal(instruments.value[id].value, state !== 'off');
      }
      aircraft.valueUpdatedAt['afs.apState'] = new Date(Date.now() - 3000).toISOString();
      assert.equal(instruments.value[id].position, undefined);
      aircraft.valueUpdatedAt['afs.apMaster'] = new Date(Date.now() - 3000).toISOString();
      assert.equal(instruments.value[id], undefined);
    } finally { scope.stop(); }
  });

  await test('737 NAV steps and transfer require the same fresh receiver pair, including between screen ticks', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings, panelRadioReady } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey: 'bundled/msfs/pmdg-737', profileRevision: 1 };
    const steps = ['mhzDown', 'mhzUp', 'khzDown', 'khzUp'];
    const commands = ['nav1', 'nav2'].flatMap(key => [...steps, 'swap'].map(op => ({ id: 'radios.' + key + '.' + op })));
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands } });
    const scope = effectScope();
    try {
      const { instruments } = scope.run(() => usePanelReadings(ref(true)));
      const pair = { installed: true, activeMhz: 113.2, standbyMhz: 110.3 };
      const publish = (nav1, time = Date.now()) => controls.applyNavRadios({ ...profile, radios: { nav1, nav2: pair } }, time);
      function check(key, ready) {
        const base = 'radios.' + key + '.';
        for (const op of steps) assert.equal(instruments.value[base + op].ready, ready, base + op);
        const swap = instruments.value[base + 'swap'];
        assert.equal(swap.ready, ready);
        assert.equal(Boolean(swap.active && swap.standby), ready);
        for (const op of [...steps, 'swap']) assert.equal(panelRadioReady(base + op, aircraft, controls), ready, base + op);
      }
      check('nav1', false);
      for (const missing of [{ activeMhz: null }, { standbyMhz: null }, { installed: false }]) {
        publish({ ...pair, ...missing });
        check('nav1', false);
        check('nav2', true);
      }
      publish(pair, Date.now() - 3000);
      check('nav1', false);
      const time = Date.now();
      publish(pair, time);
      check('nav1', true);
      assert.equal(panelRadioReady('radios.nav1.khzUp', aircraft, controls, time + 2001), false, 'tap before repaint');
      controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands, profileRevision: 2 } });
      assert.equal(publish(pair), false, 'late readings from the previous flight cannot restore the knobs');
      check('nav1', false);
    } finally { scope.stop(); }
  });

  await test('radio tuning and transfer require the same fresh receiver selection', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings, panelRadioReady } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey: 'bundled/xplane/toliss-a320-family', profileRevision: 1 };
    const templateId = 'toliss-a320-family';
    // The aircraft integration decodes each panel's raw selection to a boolean.
    const commands = ['radios.com1', 'radios.com2'].flatMap(base => [
      { id: base + '.swap' },
      { id: base + '.setStandby', input: { kind: 'number', min: 118, max: 136.99 },
        dial: { field: base + '.standbyMhz', when: {
          [base + '.selected']: true, [base + '.panelOn']: true, [base + '.available']: true,
        } } },
    ]);
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands } });
    aircraft.applyProfile({ ...profile, _profileKey: profile.profileKey, aircraftSpecificTemplateId: templateId });
    const scope = effectScope();
    try {
      const { instruments } = scope.run(() => usePanelReadings(ref(true)));
      const updatedAt = new Date().toISOString();
      const selector = 'radios.com1.selected';
      const values = { [selector]: true, 'radios.com1.panelOn': true, 'radios.com1.available': true,
        'radios.com2.selected': true, 'radios.com2.panelOn': true, 'radios.com2.available': true,
        'radios.com1.activeMhz': 118.7, 'radios.com1.standbyMhz': 124.855,
        'radios.com2.activeMhz': 122.8, 'radios.com2.standbyMhz': 121.9 };
      assert.ok(aircraft.ingestState({ ...profile, templateId, available: true, updatedAt, values,
        sourceStatus: { overall: 'connected' }, valueUpdatedAt: Object.fromEntries(Object.keys(values).map(id => [id, updatedAt])) }));
      function expectBank(base, active, standby) {
        const swap = instruments.value[base + '.swap'], dial = instruments.value[base + '.setStandby'];
        assert.deepEqual([swap.active, swap.standby, dial.text, dial.value, dial.ready],
          [active, standby, standby, standby == null ? null : Number(standby), standby != null], base);
        assert.equal(dial.alternate, standby == null ? '—' : undefined, base);
        for (const op of ['.swap', '.setStandby']) assert.equal(panelRadioReady(base + op, aircraft, controls), standby != null);
      }
      expectBank('radios.com1', '118.700', '124.855');
      aircraft.values[selector] = false;
      aircraft.values['radios.com1.standbyMhz'] = 121.9;
      expectBank('radios.com1');
      aircraft.values[selector] = true;
      aircraft.valueUpdatedAt[selector] = new Date(Date.now() - 3000).toISOString();
      expectBank('radios.com1');
      aircraft.valueUpdatedAt[selector] = updatedAt;
      expectBank('radios.com1', '118.700', '121.900');
      delete aircraft.values['radios.com1.panelOn'];
      expectBank('radios.com1');
      expectBank('radios.com2', '122.800', '121.900');
    } finally { scope.stop(); }
  });

  await test('737 flaps and speedbrake keep fresh PC readings between updates on a phone with a different clock', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const controls = useAircraftControlsStore(), aircraft = useAircraftSpecificStore();
    const profile = { profileKey: 'bundled/msfs/pmdg-737', profileRevision: 1 };
    const flap = 'surfaces.flaps.set', lever = 'flightControls.flapHandleIndex';
    const brake = 'surfaces.spoilers.set', percent = 'flightControls.speedbrakePercent';
    const commands = [
      { id: flap, input: { kind: 'enum', values: ['up', '1', '2', '5', '10', '15', '25', '30', '40'] },
        indication: { fields: [lever], states: { 0: 'up', 3: '5', 4: '10' } } },
      { id: brake, input: { kind: 'enum', values: ['retracted', 'half', 'full'] },
        indication: { fields: [percent], states: { 0: 'retracted', '62.5': 'half', 100: 'full' } } },
    ];
    controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands } });
    aircraft.applyProfile({ _profileKey: profile.profileKey, ...profile, aircraftSpecificTemplateId: 'pmdg-737' });
    const scope = effectScope();
    const realNow = Date.now;
    const pc = Date.UTC(2026, 11, 21);
    // Phone clock 900 ms ahead. Allow 20 ms for the opening request and
    // 30 ms delivery. SimConnect sampled the handles 180 ms before publish.
    let time = pc + 930;
    Date.now = () => time;
    try {
      const { instruments, refreshReadings } = scope.run(() => usePanelReadings(ref(true)));
      function publish(at, overrides = {}) {
        const sample = new Date(at - 180).toISOString();
        assert(aircraft.ingestState({ ...profile, templateId: 'pmdg-737', available: true, updatedAt: new Date(at).toISOString(),
          values: { [lever]: 3, [percent]: 0 }, valueUpdatedAt: { [lever]: sample, [percent]: sample },
          sourceStatus: { overall: 'connected' }, serverClockOffsetMs: -880, ...overrides }));
      }
      function read() {
        refreshReadings();
        return [instruments.value[flap]?.value, instruments.value[brake]?.value];
      }
      publish(pc);
      assert.deepEqual(read(), ['5', 'retracted']);
      time += 1050;
      assert.deepEqual(read(), ['5', 'retracted'], 'the handle must not blink out just before the next update');
      const delivery = aircraft.receivedAt;
      // Focus and pageshow request a replay. The profile arrives before
      // its associated aircraft readings, potentially in a different frame.
      aircraft.applyProfile({ _profileKey: profile.profileKey, ...profile, aircraftSpecificTemplateId: 'pmdg-737' });
      assert.deepEqual(read(), ['5', 'retracted'], 'an unchanged profile does not blank the panel');
      assert.equal(aircraft.receivedAt, delivery, 'profile replay does not renew the current sample');
      time += 50;
      publish(pc + 1100, { values: { [lever]: 4, [percent]: 62.5 } });
      assert.deepEqual(read(), ['10', 'half'], 'new readings still appear immediately');
      publish(pc + 1100, { unavailable: [lever] });
      assert.deepEqual(read(), [undefined, 'retracted'], 'explicitly unavailable data clears immediately');
      publish(pc + 1100, { valueUpdatedAt: { [percent]: new Date(pc + 1100 - 180).toISOString() } });
      assert.deepEqual(read(), [undefined, 'retracted'], 'a fresh publication cannot replace a missing flap sample timestamp');
      time += 1000;
      publish(pc);
      assert.deepEqual(read(), [undefined, undefined], 'new delivery cannot freshen cached replay');
      publish(pc + 2100);
      time += 1770;
      assert.deepEqual(read(), ['5', 'retracted'], 'a sample is still usable at exactly two seconds');
      time += 1;
      assert.deepEqual(read(), [undefined, undefined], 'the original two-second sample cutoff still applies');
      publish(pc + 3871);
      aircraft.applySimState({ simconnectConnected: false });
      assert.deepEqual(read(), [undefined, undefined], 'disconnect invalidates even a recent observation');
      assert.equal(aircraft.serverClockOffsetMs, 0);
      for (const change of [{profileRevision:2}, {aircraftSpecificTemplateId:null}, {_profileKey:'bundled/msfs/pmdg-777'}]) {
        const active = { _profileKey:profile.profileKey, ...profile, aircraftSpecificTemplateId:'pmdg-737' };
        aircraft.applyProfile(active);
        publish(pc + 3871);
        aircraft.applyProfile({ ...active, ...change });
        assert.equal(aircraft.receivedAt, null, 'a different or incomplete aircraft identity retires the reading');
      }
    } finally {
      scope.stop();
      Date.now = realNow;
    }
  });

  await test('panel lights distinguish dedicated switches, shared nose positions and unavailable observations', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const controls = useAircraftControlsStore();
    const aircraft = useAircraftSpecificStore();
    const scope = effectScope();
    const { instruments, readings } = scope.run(() => usePanelReadings(ref(true)));
    const command = 'lights.landing.set';
    const switchCommand = (id, fields, states) => ({ id, input: { kind: 'boolean' }, indication: { fields, states } });
    function report(profileKey, values, commands, unavailable = []) {
      const templateId = profileKey.split('/').at(-1);
      const profile = { profileKey, profileRevision: 1 };
      controls.applyControlCapabilities({ aircraftCommands: { ...profile, commands } });
      aircraft.applyProfile({ ...profile, _profileKey: profileKey, aircraftSpecificTemplateId: templateId });
      const updatedAt = new Date().toISOString();
      assert.ok(aircraft.ingestState({
        ...profile, templateId, available: true, updatedAt, values, unavailable,
        sourceStatus: { overall: 'connected' },
        valueUpdatedAt: Object.fromEntries(Object.keys(values).map(id => [id, updatedAt])),
      }));
      return instruments.value[command];
    }

    try {
      const fixed = { 'lights.landingLeft': true, 'lights.landingRight': true };
      const triple = 'bundled/msfs/pmdg-777';
      const group = [switchCommand(command, [...Object.keys(fixed), 'lights.landingNose'])];
      assert.equal(report(triple, { ...fixed, 'lights.landingNose': false }, group).position, 'Mixed');
      assert.equal(readings.value[command], 'Mixed');
      assert.equal(report(triple, fixed, group, ['lights.landingNose']), undefined);
      assert.equal(report(triple, { ...fixed, 'lights.landingNose': true }, group).value, true);
      aircraft.valueUpdatedAt['lights.landingNose'] = new Date(Date.now() - 3000).toISOString();
      assert.equal(instruments.value[command], undefined, 'one expired switch invalidates the group');

      const four = [switchCommand(command, [...Object.keys(fixed), 'lights.landingRetractableLeft', 'lights.landingRetractableRight'],
        { false: false, true: true, retract: false, extend: false, on: true })];
      const zibo = 'bundled/xplane/zibo-737-800';
      const extended = { ...fixed, 'lights.landingRetractableLeft': 'on', 'lights.landingRetractableRight': 'extend' };
      assert.equal(report(zibo, extended, four).position, 'Mixed');
      assert.equal(report(zibo, { ...extended, 'lights.landingRetractableRight': 'on' }, four).value, true);
      assert.equal(report(zibo, { ...extended, 'lights.landingRetractableRight': 'unknown' }, four), undefined);
      const sides = [switchCommand(command, ['lights.landingLeftPosition', 'lights.landingRightPosition'],
        { 0: false, 1: 'Extended off', 2: true })];
      assert.equal(report('bundled/msfs/tfdi-md-11', {
        'lights.landingLeftPosition': 1, 'lights.landingRightPosition': 1, 'lights.landing': true,
      }, sides).position, 'Extended off', 'the selected fields own the indication even with an aggregate present');

      const taxi = 'lights.taxi.set', beacon = 'lights.beacon.set', nose = 'lights.noseMode.set';
      const a32nx = 'bundled/msfs/fbw-a32nx';
      const direct = switchCommand(beacon, ['lights.beacon']);
      const selector = [
        direct, switchCommand(taxi, ['lights.noseMode'], { off: false, taxi: true, takeoff: 'Takeoff' }),
        { id: nose, input: { kind: 'enum', values: ['off', 'taxi', 'takeoff'] }, indication: { fields: ['lights.noseMode'] } },
      ];
      for (const [position, expected] of [['off', false], ['taxi', true], ['takeoff', null]]) {
        report(a32nx, { 'lights.noseMode': position, 'lights.beacon': false }, selector);
        assert.equal(instruments.value[taxi].value, expected);
        assert.equal(instruments.value[nose].value, position);
        assert.equal(instruments.value[beacon].value, false);
        assert.equal(readings.value[nose], position);
      }
      assert.equal(instruments.value[taxi].position, 'Takeoff');
      aircraft.valueUpdatedAt['lights.noseMode'] = new Date(Date.now() - 3000).toISOString();
      assert.equal(instruments.value[taxi], undefined);
      assert.equal(instruments.value[nose], undefined);
      delete aircraft.valueUpdatedAt['lights.beacon'];
      assert.equal(instruments.value[beacon], undefined, 'packet arrival cannot substitute for observation time');
      report(a32nx, { 'lights.taxi': true }, selector, ['lights.noseMode']);
      assert.equal(instruments.value[taxi], undefined, 'an unavailable configured field cannot fall back to a different switch');
      report(a32nx, { 'lights.noseMode': 'unexpected' }, selector);
      assert.equal(instruments.value[taxi], undefined);
      assert.equal(instruments.value[nose], undefined);
      report('bundled/msfs/tfdi-md-11', { 'lights.nosePosition': 0 }, [
        switchCommand(taxi, ['lights.nosePosition'], { 0: false, 1: true, 2: 'Land' }),
      ]);
      assert.equal(instruments.value[taxi].value, false, 'zero is a valid observed position');
      report(triple, { 'lights.taxi': false, 'lights.beacon': true }, [direct, switchCommand(taxi, ['lights.taxi'])]);
      assert.equal(instruments.value[taxi].value, false);
      assert.equal(instruments.value[beacon].value, true);
    } finally {
      scope.stop();
    }
  });

  await test('a family layout follows a variant change while live commands and panel replies retain the exact revision', async () => {
    resetStoreTestContext();
    const controls = useAircraftControlsStore(), library = useAircraftPanelsStore(), sent = [];
    const family = 'bundled/msfs/pmdg-737';
    const activate = (model, revision, key) => controls.applyControlCapabilities({ aircraftCommands: {
      profileKey: family + model, profileRevision: revision, studioProfileKey: key, commands: [],
    } });
    try {
      activate('-700', 1, family);
      library.connect('aircraft-control', msg => { sent.push(msg); return true; });
      const opening = library.open();
      const first = sent.at(-1);
      assert.equal(first.profileKey, family);
      assert.equal(controls.aircraftCommandCatalogue.profileKey, family + '-700');
      activate('-900', 2, family);
      assert.equal(await opening, false);
      const second = sent.at(-1);
      assert.equal(second.profileKey, family);
      assert.equal(second.profileRevision, 2);
      library.receive({ ...first, panels: [], revision: 4 });
      assert.equal(library.revision, null);
      library.receive({ ...second, panels: [{ id: 'taxi', name: 'Taxi', commandIds: ['lights.taxi.set'] }], revision: 5 });
      assert.equal(library.selected?.id, 'taxi');
      assert.equal(controls.aircraftCommandCatalogue.profileKey, family + '-900');
      activate('-600', 3); // An existing model-specific library keeps its own key.
      assert.equal(sent.at(-1).profileKey, family + '-600');
      assert.equal(library.savedPanels.length, 0);
    } finally {
      library.$dispose();
    }
  });

  await test('a shared 777 library preserves each model’s startup panel and screen settings across upgrades and switches', () => {
    const { storage } = resetStoreTestContext();
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), requests = [];
    const family = 'bundled/msfs/pmdg-777', lr = family + '-200lr';
    const radios = 'builtin:radios', lights = 'builtin:exterior-lights';
    const pin = key => 'ff_aircraft_panel_start:' + key;
    const selection = key => 'ff_aircraft_panel_v1:' + key;
    const layout = key => 'ff_aircraft_panel_layout:' + JSON.stringify([key, lights]);
    // A phone upgrading from 0.15.1 has per-model preferences even with no My Panels.
    storage.setItem(pin(family), radios);
    storage.setItem(pin(lr), lights);
    storage.setItem(selection(lr), lights);
    storage.setItem(layout(lr), 'tablet');
    storage.setItem(layout(lr) + ':fit', 'exact');
    const common = [{ id: 'lights.taxi.set' }, { id: 'lights.beacon.set' }];
    const activate = (profileKey, profileRevision) => {
      const previous = requests.length;
      controls.applyControlCapabilities({ aircraftCommands: {
        profileKey, profileRevision, configurationId: 'pmdg-777',
        ...(profileKey === lr ? { studioProfileKey: family } : {}),
        commands: profileKey === lr ? common : [...common, { id: 'radios.com1.swap' }, { id: 'radios.com1.setStandby' }],
      } });
      assert.equal(requests.length, previous + 1);
      const request = requests.at(-1);
      assert.equal(request.profileKey, family);
      assert.equal(request.profileRevision, profileRevision);
      return { ...request, panels: [], revision: 0 };
    };
    try {
      panels.connect('aircraft-control', request => { requests.push(request); return true; });
      panels.receive(activate(family, 1));
      assert.equal(panels.selected.id, radios);
      panels.receive(activate(lr, 2));
      assert.equal(storage.getItem(pin(family)), radios, 'the -200LR has no Radios panel and must leave the -300ER pin alone');
      assert.equal(panels.pinnedId, lights);
      assert.equal(panels.selected.id, lights);
      assert.equal(panels.layoutChoice, 'tablet');
      assert.equal(panels.fitChoice, 'exact');
      assert.equal(panels.showRequested, true);
      panels.chooseLayout('phone');
      panels.chooseFit('comfort');
      assert.equal(panels.togglePin(), true);
      assert.equal(storage.getItem(pin(lr)), '');
      const stale = activate(lr, 3);
      const current = activate(family, 4);
      panels.receive(stale);
      panels.receive({ ...stale, error: 'profile' });
      assert.equal(panels.busy, true);
      assert.equal(panels.revision, null);
      panels.receive(current);
      assert.equal(panels.selected.id, radios);
      assert.equal(panels.showRequested, true);
      panels.select(lights);
      assert.equal(panels.layoutChoice, 'auto');
      assert.equal(panels.fitChoice, 'auto');
      assert.equal(storage.getItem(selection(family)), lights);
      panels.select(radios);
      panels.receive(activate(lr, 5));
      assert.equal(panels.pinnedId, '');
      assert.equal(panels.showRequested, false);
      assert.equal(panels.selected.id, lights);
      assert.equal(panels.layoutChoice, 'phone');
      assert.equal(panels.fitChoice, 'comfort');
      assert.equal(storage.getItem(selection(lr)), lights);
    } finally {
      panels.$dispose();
    }
  });

  await test('a custom aircraft has its own panel layout while readings and voice retain the live profile token', async () => {
    resetStoreTestContext();
    const { effectScope, ref } = await import(toFrontendUrl('node_modules', 'vue', 'index.mjs'));
    const { usePanelReadings } = await import(toFrontendUrl('src', 'vue', 'composables', 'usePanelReadings.js'));
    const { interpretAircraftVoiceCommand } = await import(toFrontendUrl('src', 'voice', 'command-interpreter.js'));
    const controls = useAircraftControlsStore(), library = useAircraftPanelsStore(), aircraft = useAircraftSpecificStore();
    const scope = effectScope(), sent = [];
    const { instruments } = scope.run(() => usePanelReadings(ref(true)));
    const id = 'user.cabinFan.set', field = 'userControl.value0', panelProfileKey = 'local/msfs/example-twin';
    const profileKey = 'bundled/msfs/generic', token = { profileKey, profileRevision: 4 };
    const dial = 'user.flood.set', mode = 'user.vent.set';
    const commands = [
      { id, label: 'Cabin fan', input: { kind: 'boolean' }, indication: { fields: [field] } },
      { id: dial, label: 'Flood', input: { kind: 'number', min: 0, max: 100, step: 5, units: 'percent' }, dial: { field: 'userControl.value1' } },
      { id: mode, label: 'Vent', input: { kind: 'enum', values: ['off', 'auto', 'high'] }, indication: { fields: ['userControl.value2'] } },
    ];
    try {
      controls.applyControlCapabilities({ aircraftCommands: { ...token, commands, panelProfileKey,
        personalAliases: { 'cabin fan on': { command: id, value: true }, 'set cabin flood {value}': { command: dial } } } });
      aircraft.applyProfile({ ...token, _profileKey: profileKey, aircraftSpecificTemplateId: 'user-controls' });
      const updatedAt = new Date().toISOString();
      assert(aircraft.ingestState({ ...token, templateId: 'user-controls', updatedAt, available: true,
        values: { [field]: false, 'userControl.value1': 55, 'userControl.value2': 'auto' },
        valueUpdatedAt: { [field]: updatedAt, 'userControl.value1': updatedAt, 'userControl.value2': updatedAt },
        sourceStatus: { overall: 'connected' } }));
      assert.equal(instruments.value[id].value, false);
      assert.equal(instruments.value[dial].value, 55);
      assert.equal(instruments.value[mode].value, 'auto');
      assert.deepEqual(interpretAircraftVoiceCommand('set cabin flood seventy five', controls.aircraftCommandCatalogue).input, { value: 75 });
      assert.equal(interpretAircraftVoiceCommand('cabin fan on', controls.aircraftCommandCatalogue).commandId, id);
      library.connect('aircraft-control', msg => { sent.push(msg); return true; });
      const pending = library.open();
      assert.equal(sent.at(-1).profileKey, panelProfileKey);
      library.receive({ ...sent.at(-1), revision: 1, panels: [{ id: 'cabin', name: 'Cabin', commandIds: [id] }] });
      assert.equal(await pending, true);
      assert(library.available.some(p => p.id === 'cabin'));
      controls.applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 5, commands: [] } });
      assert.equal(library.profileKey, profileKey);
      assert.equal(interpretAircraftVoiceCommand('cabin fan on', controls.aircraftCommandCatalogue).ok, false);
      assert.equal(instruments.value[id], undefined);
      assert.equal(instruments.value[dial], undefined);
      assert.equal(instruments.value[mode], undefined);
    } finally {
      library.$dispose();
      scope.stop();
    }
  });

  await test('Preset Studio owns the file revision through late replies, save timeouts and reconnection', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const first = 'bundled/msfs/pmdg-737', second = 'bundled/msfs/fbw-a32nx';
    const send = m => { sent.push(m); return true; };
    const reply = (request, data = {}) => studio.receive({ ...request, ok:true, revision:'before', presets:[], aliases:{},
      catalogue:{ commands:[{ id:'configuration.apu.start', label:'Start APU', input:{ kind:'none' } }] }, ...data });
    studio.connect('aircraft-control', send);
    assert.equal(studio.load(first), false);
    studio.connect('full-control', send);
    assert(studio.load(first));
    assert(!studio.load(first));
    assert(studio.load(second));
    reply(sent[0]);
    reply(sent[1], { profileKey:first });
    assert(studio.busy && !studio.snapshot);
    reply(sent[1]);
    assert(studio.start('create'));
    studio.draft.label = 'My starter';
    studio.add('configuration.apu.start');
    assert(!studio.load(first));
    const previous = globalThis.setTimeout;
    let expire;
    try {
      globalThis.setTimeout = callback => { expire = callback; return 1; };
      assert(studio.save());
      assert(!studio.save());
      studio.cancel();
      assert(studio.saving && studio.draft);
      assert(!studio.load(first));
      assert.equal(sent.at(-1).revision, 'before');
      assert.deepEqual(sent.at(-1).edit.preset.steps, [{ command:'configuration.apu.start' }]);
      expire();
      expire();
      assert(!studio.busy && studio.needsReload && !studio.save());
      assert.match(studio.error, /unconfirmed/);
      assert.equal(sent.length, 3);
    } finally { globalThis.setTimeout = previous; }
    studio.cancel();
    assert(studio.load(second));
    reply(sent[2], { revision:'late' });
    assert(!studio.snapshot && studio.busy);
    reply(sent[3], { revision:'after', presets:[sent[2].edit.preset] });
    assert(studio.remove(studio.selected.id));
    assert(!studio.remove(studio.selected.id));
    studio.disconnect();
    assert(!studio.snapshot && !studio.busy && !studio.draft);
    studio.connect('full-control', send);
    assert(studio.load(first));
    reply(sent[4]);
    assert(studio.busy && !studio.snapshot);
    reply(sent[5]);
    assert.equal(studio.profileKey, first);
    assert.deepEqual(sent.map(m => m.type), ['requestPresetStudio','requestPresetStudio','savePresetStudio',
      'requestPresetStudio','savePresetStudio','requestPresetStudio']);
  });

  await test('new presets cannot reuse a saved button across variants or after deletion', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const command = 'lights.beacon.set';
    const family = 'bundled/msfs/pmdg-737', variant = family + '-900';
    const reply = presets => studio.receive({ ...sent.at(-1), ok:true, revision:String(sent.length), presets, aliases:{},
      catalogue:{ commands:[{ id:command, label:'Beacon', input:{ kind:'boolean' } }] } });
    studio.connect('full-control', message => { sent.push(message); return true; });
    function create(label, value) {
      assert(studio.start('create'));
      studio.draft.label = label;
      studio.add(command);
      const id = studio.validation.preset.id;
      studio.draft.steps[0].value = value;
      assert(studio.save());
      const { type, preset } = sent.at(-1).edit;
      assert.equal(type, 'create');
      assert.equal(preset.id, id, 'preview and save share a single draft ID');
      assert.match(id, /^user\.preset\.[a-z][A-Za-z0-9]{0,63}$/);
      reply([preset]);
      return id;
    }
    studio.load(family);
    reply([]);
    const departure = create('出発準備', true);
    studio.load(variant);
    reply([]);
    const arrival = create('到着準備', false);
    assert.notEqual(arrival, departure, 'distinct commands on a shared layout');
    assert(studio.remove(arrival));
    reply([]);
    assert.notEqual(create('到着準備', true), arrival, 'a deleted preset may still have a saved tile');
    studio.$dispose();
  });

  await test('Preset Studio keeps an unconfirmed delete visible across selection until reload', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const key = 'bundled/msfs/pmdg-737';
    const command = 'configuration.apu.start';
    const original = { id:'user.preset.starter', label:'My starter', phrases:[], steps:[{ command }] };
    const reply = (request, revision, presets) => studio.receive({ ...request, ok:true, revision, presets, aliases:{},
      catalogue:{ commands:[{ id:command, label:'Start APU', input:{ kind:'none' } }] } });
    studio.connect('full-control', m => { sent.push(m); return true; });
    assert(studio.load(key));
    reply(sent[0], 'before', [original]);
    assert(studio.start('duplicate'));
    assert(studio.save());
    const copy = sent[1].edit.preset;
    assert.notEqual(copy.id, original.id);
    reply(sent[1], 'saved', [original, copy]);
    assert(studio.saved);

    const previous = globalThis.setTimeout;
    let expire;
    try {
      globalThis.setTimeout = callback => { expire = callback; return 1; };
      assert(studio.remove(copy.id));
      expire();
    } finally { globalThis.setTimeout = previous; }
    const warning = studio.error;
    assert.match(warning, /unconfirmed/i);
    studio.select(original.id);
    assert.equal(studio.selected.id, original.id);
    assert.equal(studio.error, warning);
    reply(sent[2], 'deleted', [original]);
    assert.equal(studio.error, warning);
    assert(!studio.saved && studio.needsReload);
    assert(!studio.start('update') && !studio.remove(original.id));
    assert.equal(sent.length, 3);

    assert(studio.load(key));
    reply(sent[3], 'deleted', [original]);
    assert(!studio.error && !studio.needsReload && !studio.saved);
    assert(studio.start('update'));
    assert.equal(studio.validation.preset.id, original.id, 'a legacy ID survives editing');
  });

  await test('Preset Studio reconnects to the draft revision and never retries a write or changes aircraft', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const key = 'bundled/msfs/pmdg-737', other = 'bundled/msfs/fbw-a32nx';
    const send = m => { sent.push(m); return true; };
    const command = 'configuration.lighting.cockpit';
    const original = { id:'user.preset.dusk', label:'Dusk', phrases:['dusk lighting'],
      steps:[{ command, value:30 }, { command, value:15 }] };
    const reply = (request, fields = {}) => studio.receive({ ...request, ok:true, revision:'before',
      aliases:{}, presets:[original], catalogue:{ commands:[{ id:command, label:'Cockpit lighting',
        input:{ kind:'number', min:0, max:100, step:1 }, speech:{ patterns:['cockpit lighting {value}'] } }] }, ...fields });
    const reconnect = () => {
      studio.disconnect();
      assert(!studio.canEdit && !studio.busy && !studio.snapshot && !studio.draft);
      studio.connect('full-control', send);
      assert.equal(sent.at(-1).type, 'requestPresetStudio');
      assert.equal(sent.at(-1).profileKey, key);
      assert(studio.busy && !studio.save() && !studio.load(other));
      return sent.at(-1);
    };
    studio.connect('full-control', send);
    studio.load(key);
    reply(sent[0]);
    studio.start('update');
    studio.draft.label = 'Evening';
    studio.draft.phrases = 'evening lighting';
    studio.move(1, -1);
    studio.draft.steps[0].value = '4.';
    studio.add(command);
    const expected = JSON.parse(JSON.stringify(studio.draft));
    const stale = reconnect(), current = reconnect();
    reply(stale, { ok:false, error:'obsolete' });
    reply(stale);
    reply(current, { profileKey:other });
    assert(studio.busy && !studio.error);
    reply(current);
    assert.deepEqual(JSON.parse(JSON.stringify(studio.draft)), expected, 'partial input and order survive');
    studio.draft.steps[0].value = '40';
    studio.draft.steps[2].value = '10';
    assert(studio.save());
    const write = sent.at(-1);
    assert.deepEqual(write.edit.stepOrigins, [1,0,null]);
    assert.deepEqual(write.edit.preset.steps.map(s => s.value), [40,30,10]);
    const checking = reconnect();
    reply(write, { revision:'saved', presets:[write.edit.preset] });
    assert(studio.busy && !studio.saved);
    reply(checking, { revision:'saved', presets:[write.edit.preset] });
    assert.equal(sent.filter(m => m.type === 'savePresetStudio').length, 1);
    assert(!studio.save(), 'an interrupted save must never repeat after the file changed');
    assert.equal(studio.draft.label, 'Evening');
    assert(studio.needsReload && studio.error);
    studio.cancel();
    studio.load(key);
    reply(sent.at(-1), { revision:'saved', presets:[write.edit.preset] });
    assert.equal(studio.selected.label, 'Evening');
    assert.equal(studio.snapshot.revision, 'saved');
  });

  await test('Preset Studio keeps a blocked draft through read failures but forgets it on revoked access', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const key = 'bundled/msfs/pmdg-737';
    const send = m => { sent.push(m); return true; };
    const reply = fields => studio.receive({ ...sent.at(-1), ok:true, revision:'original',
      aliases:{}, presets:[], catalogue:{ commands:[] }, ...fields });
    studio.connect('full-control', send);
    studio.load(key);
    reply();
    studio.start('create');
    studio.draft.label = 'Unfinished';
    const previous = globalThis.setTimeout;
    let expire;
    try {
      globalThis.setTimeout = callback => { expire = callback; return 1; };
      studio.disconnect();
      studio.disconnect();
      studio.connect('full-control', send);
      expire();
    } finally { globalThis.setTimeout = previous; }
    assert(studio.needsReload && !studio.busy && studio.error);
    assert(studio.checkDraft() && !studio.checkDraft());
    expire();
    assert(studio.busy && !studio.error);
    reply({ ok:false, error:'File unavailable' });
    assert(studio.needsReload && studio.error === 'File unavailable');
    studio.checkDraft();
    reply({ revision:'external' });
    assert.equal(studio.snapshot.revision, 'original');
    assert.equal(studio.draft.label, 'Unfinished');
    assert(studio.needsReload);
    studio.checkDraft();
    reply();
    assert(!studio.needsReload && !studio.error);
    assert.equal(studio.draft.label, 'Unfinished');
    studio.disconnect();
    studio.connect('aircraft-control', send);
    studio.connect('full-control', send);
    assert(!studio.snapshot && !studio.draft && !studio.profileKey);
    assert.equal(sent.length, 5);
  });

  await test('Preset Studio validates typed targets, phrase conflicts and voice eligibility without running steps', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    studio.connect('full-control', m => { sent.push(m); return true; });
    assert(studio.load('bundled/msfs/pmdg-737'));
    studio.receive({ ...sent[0], ok:true, revision:'r', presets:[], aliases:{ 'taxi mode':{ command:'lights.taxi.set' } },
      incompletePhrases:['panel lights'],
      catalogue:{ personalAliases:{ 'night taxi':{ command:'lights.taxi.set', value:true, priority:1 } }, commands:[
        { id:'lights.taxi.set', label:'Taxi lights', input:{kind:'boolean'}, speech:{patterns:['taxi lights {value}']} },
        { id:'surfaces.flaps.set', label:'Flaps', input:{kind:'enum',values:['up','1','2']}, speech:{patterns:['flaps {value}']} },
        { id:'surveillance.squawk', label:'Squawk', input:{kind:'number',min:0,max:7777,step:1,units:'squawk'} },
      ] } });
    assert(studio.start('create'));
    studio.draft.label = 'Taxi configuration';
    studio.add('lights.taxi.set');
    studio.draft.steps[0].value = false;
    studio.add('surfaces.flaps.set');
    studio.draft.steps[1].value = '3';
    assert(!studio.save());
    studio.draft.steps[1].value = 'up';
    for (const phrase of ['Taxi mode', 'test mode\nTest Mode', 'show taxi panel', 'taxi lights', 'test']) {
      studio.draft.phrases = phrase;
      assert(!studio.save(), phrase);
    }
    studio.draft.phrases = 'ready to roll\nPanel lights';
    assert.match(studio.validation.error, /Panel lights.*incomplete/);
    assert(!studio.save(), 'incomplete settings are reserved even outside the selected catalogue');
    assert.equal(sent.length, 1);
    studio.draft.phrases = 'taxi lights on\nNight taxi\nready';
    assert.deepEqual([...studio.phraseOverrides], [['taxi lights on', 'Taxi lights'], ['Night taxi', 'Taxi lights']]);
    assert(!studio.save(), 'an unfinished line still blocks saving');
    studio.draft.phrases += ' to roll';
    assert(studio.validation.preset, 'overrides only warn');
    studio.add('surveillance.squawk');
    studio.draft.steps[2].value = '0042';
    assert.match(studio.validation.error, /cannot be used by voice/);
    studio.draft.phrases = '';
    assert.equal(studio.phraseOverrides.size, 0);
    assert(studio.save());
    assert.deepEqual(sent[1].edit.preset.steps.map(s => s.value), [false, 'up', 42]);
    studio.receive({ ...sent[1], ok:false, error:'The aircraft file changed. Reload before editing again.', needsReload:true });
    assert(!studio.busy && studio.draft && studio.error);
    assert(studio.needsReload && !studio.save(), 'a file conflict blocks another stale submission');
    assert.equal(sent.length, 2);
    assert(studio.checkDraft());
    studio.receive({ ...sent[1], ok:true, revision:'late', presets:[], aliases:{}, catalogue:{ commands:[] } });
    assert(studio.busy && studio.needsReload, 'a retired save cannot complete the check');
    studio.receive({ ...sent[2], ok:true, revision:'changed', presets:[], aliases:{}, catalogue:{ commands:[] } });
    assert.equal(studio.draft.label, 'Taxi configuration');
    assert(studio.needsReload && !studio.save());
    assert(studio.checkDraft());
    studio.receive({ ...sent[3], ...studio.snapshot, requestId:sent[3].requestId });
    assert(!studio.needsReload && studio.save(), 'restoring the original file permits an explicit save');
    studio.receive({ ...sent[4], ok:false, error:'Check the target.' });
    assert(!studio.needsReload && studio.draft, 'a validation error leaves the draft editable');
    assert.deepEqual(sent.map(m => m.type), ['requestPresetStudio', 'savePresetStudio',
      'requestPresetStudio', 'requestPresetStudio', 'savePresetStudio']);
  });

  await test('Preset Studio distinguishes a numbered scene from a spoken brightness setting', () => {
    resetStoreTestContext();
    const studio = usePresetStudioStore(), sent = [];
    const id = 'user.preset.reading', phrase = 'Panel lights scene one';
    const lights = 'configuration.lighting.all';
    const preset = { id, label:'Reading', phrases:[phrase], steps:[{ command:lights, value:30 }] };
    studio.connect('full-control', m => { sent.push(m); return true; });
    assert(studio.load('bundled/msfs/fbw-a32nx'));
    const snapshot = { ok:true, revision:'r', presets:[preset],
      aliases:{ 'panel lights {value}':{ command:lights }, [phrase.toLowerCase()]:{ command:id } },
      catalogue:{ commands:[{ id:lights, label:'All lights', input:{ kind:'number', min:0, max:100, step:1, units:'percent' },
        speech:{ patterns:['all lights {value}'] } }] } };
    studio.receive({ ...sent[0], ...snapshot });
    assert(studio.start('update'));
    studio.draft.label = 'Reading lights';
    assert(studio.validation.preset, studio.validation.error);
    for (const conflict of ['Panel lights fifty', 'Panel lights fifty percent']) {
      studio.draft.phrases = conflict;
      assert(!studio.save(), conflict);
      assert.match(studio.validation.error, /already assigned/);
    }
    assert.equal(sent.length, 1);
    studio.draft.phrases = phrase;
    assert(studio.save());
    assert.deepEqual(sent[1].edit.preset, { ...preset, label:'Reading lights' });
    studio.receive({ ...sent[1], ...snapshot, revision:'r2', presets:[sent[1].edit.preset] });
    assert.equal(studio.selected.label, 'Reading lights');
  });

  await test('Panel Studio owns a separate profile, catalogue and requests across late replies and reconnection', async () => {
    resetStoreTestContext();
    const live = useAircraftControlsStore(), studio = usePanelStudioStore(), design = usePanelCatalogueStore();
    const first = 'bundled/msfs/pmdg-737', second = 'bundled/xplane/toliss-a320-family';
    const sent = [], send = m => { sent.push(m); return true; };
    const panels = [{ id:'taxi', name:'Taxi', commandIds:['lights.taxi.set'] }];
    const reply = (request, updates = {}) => studio.receive({ ...request, studio:true, revision:0, panels:[],
      catalogue:{ configurationId:'design', commands:[] }, ...updates });
    studio.connect('aircraft-control', send);
    assert.equal(studio.chooseAircraft(first), false);
    studio.connect('full-control', send);
    assert(studio.chooseAircraft(first));
    const opening = studio.open();
    assert(studio.chooseAircraft(second));
    assert.equal(await opening, false);
    reply(sent[0], { panels });
    reply(sent[0], { error:'unavailable' });
    assert(studio.busy);
    assert.equal(studio.error, '');
    assert.equal(studio.revision, null);
    assert.equal(design.aircraftCommandCatalogue.profileKey, '');
    reply(sent[1]);
    assert.equal(design.aircraftCommandCatalogue.profileKey, second);
    assert.equal(design.requestControlCommand, undefined);
    live.applyControlCapabilities({ aircraftCommands:{ profileKey:first, profileRevision:4, commands:[] } });
    assert.equal(studio.profileKey, second);
    studio.receive({ profileKey:first, profileRevision:4, revision:2, panels });
    assert.equal(studio.revision, 0);
    const save = studio.save(panels, 0);
    assert.equal(studio.chooseAircraft(first), false);
    assert.equal(await studio.save(panels, 0), false);
    assert.equal(sent.at(-1).profileKey, second);
    studio.connect('read-only', null);
    assert.equal(await save, false);
    assert.equal(design.aircraftCommandCatalogue.profileKey, '');
    studio.connect('full-control', send);
    reply(sent[2], { revision:1, panels });
    assert(studio.busy);
    studio.receive({ studio:true, requestId:sent.at(-1).requestId, error:'unavailable' });
    assert(studio.error);
    const retry = studio.open();
    reply(sent.at(-1), { revision:1, panels });
    assert.equal(await retry, true);
    assert.equal(studio.selected.name, 'Taxi');
    assert.equal(live.aircraftCommandCatalogue.profileKey, first);
    assert.deepEqual(sent.map(r => r.type), ['requestPanelStudio','requestPanelStudio','savePanelStudio','requestPanelStudio','requestPanelStudio']);
    studio.$dispose();
  });

  await test('Studio keeps a model catalogue through shared saves and live family updates', async () => {
    const { storage } = resetStoreTestContext();
    const studio = usePanelStudioStore(), design = usePanelCatalogueStore(), sent = [];
    const family = 'bundled/msfs/pmdg-737', variant = family + '-900';
    const ramp = { id:'user.preset.ramp', label:'Ramp', kind:'preset', input:{ kind:'none' } };
    const panels = [{ id:'ground', name:'Ground', commandIds:[ramp.id] }];
    const reply = (request, commands) => studio.receive({ ...request, studio:true, revision:0, panels:[], catalogue:{ commands } });
    studio.connect('full-control', message => { sent.push(message); return true; });
    studio.chooseAircraft(family);
    const first = studio.open();
    studio.chooseAircraft(variant, family);
    assert.equal(await first, false);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].profileKey, family);
    assert.equal(sent[1].modelKey, variant);
    reply(sent[0], []);
    assert.equal(studio.revision, null, 'a late reply from the same library cannot replace the model');
    reply(sent[1], [ramp]);
    assert.equal(studio.profileKey, variant);
    assert.equal(design.aircraftCommandCatalogue.profileKey, variant);
    assert.equal(studio.selected.id, 'builtin:my-presets');
    assert(studio.chooseAircraft(variant, family));
    assert.equal(await studio.save(panels, 0, variant), false, 'a draft from a former library cannot reuse the family revision');
    assert.equal(sent.length, 2, 'unchanged ownership and a stale draft issue no requests');
    const saving = studio.save(panels, 0, family);
    const save = sent.at(-1);
    assert.equal(save.profileKey, family);
    assert.equal(save.modelKey, variant);
    assert.equal(studio.chooseAircraft(family), false);
    studio.receive({ profileKey:family, profileRevision:5, panels, revision:1 });
    assert(studio.busy, 'a broadcast cannot acknowledge a save');
    studio.receive({ ...save, studio:true, revision:1 });
    assert.equal(await saving, true);
    studio.select('ground');
    assert.equal(storage.getItem('ff_panel_studio_selection:' + family), 'ground');
    studio.receive({ profileKey:family, profileRevision:5, panels:[{ ...panels[0], name:'Gate' }], revision:2 });
    assert.equal(studio.selected.name, 'Gate');
    assert(design.getAircraftCommand(ramp.id));
    studio.chooseAircraft(family);
    assert.equal(sent.length, 4);
    assert.equal(sent.at(-1).modelKey, undefined);
    reply(sent.at(-1), []);
    assert(!design.getAircraftCommand(ramp.id));
    studio.$dispose();
  });

  await test('Studio offers built-ins without saving them or consuming a library slot', async () => {
    resetStoreTestContext();
    const studio = usePanelStudioStore(), sent = [];
    const heading = 'flightGuidance.heading.set';
    const catalogue = { configurationId: 'pmdg-737', commands: [
      { id: heading, input: { kind: 'number' } },
      { id: 'lights.taxi.set' }, { id: 'lights.beacon.set' },
    ] };
    studio.connect('full-control', message => { sent.push(message); return true; });
    studio.chooseAircraft('bundled/msfs/pmdg-737');
    const opening = studio.open();
    assert.deepEqual(studio.groups, []);
    studio.receive({ ...sent[0], studio: true, revision: 0, panels: [], catalogue });
    assert.equal(await opening, true);
    assert.deepEqual(studio.groups.map(group => group.label), ['Default Panels']);
    assert.deepEqual(studio.available.filter(p => p.deviceHint).map(p => [p.name, p.deviceHint]),
      [['Flight deck', 'Best on tablet']]);
    assert.deepEqual(studio.available.map(panel => panel.id),
      ['builtin:guidance', 'builtin:exterior-lights', 'builtin:approach', 'builtin:flight-deck']);
    assert(studio.available.every(panel => panel.isDefaultPanel));
    assert.equal(studio.selected.name, 'MCP');
    assert.equal(studio.guidance.instruments[heading].legend, 'Heading');
    assert.equal(studio.guidance.id, undefined);
    assert.deepEqual(studio.savedPanels, []);
    studio.select('builtin:flight-deck');
    assert.equal(await studio.save(studio.available, 0), false);
    assert.equal(await studio.save([studio.guidance], 0), false);
    assert.equal(await studio.save([{ ...studio.selected, isDefaultPanel: undefined }], 0), false);
    assert.equal(sent.length, 1);
    const saved = { id: 'custom', name: 'MCP', commandIds: [heading] };
    const save = studio.save([saved], 0);
    assert.deepEqual(sent[1].panels, [saved]);
    studio.receive({ ...sent[1], studio: true, revision: 1 });
    assert.equal(await save, true);
    assert.deepEqual(studio.savedPanels, [saved]);
    assert.equal(studio.selected.id, 'builtin:flight-deck');
    studio.connect('full-control', message => { sent.push(message); return true; });
    studio.receive({ ...sent.at(-1), studio: true, revision: 1, panels: [saved], catalogue });
    assert.equal(studio.selected.id, 'builtin:flight-deck');
    studio.chooseAircraft('bundled/msfs/fenix-a32x');
    assert.deepEqual(studio.available, []);
    assert.equal(studio.guidance, null);
    studio.$dispose();
  });

  await test('a preset-only catalogue opens its grid without starting a full-screen CDU', async () => {
    resetStoreTestContext();
    const panels = useAircraftPanelsStore(), messages = [];
    const profile = { profileKey:'bundled/msfs/pmdg-777', profileRevision:5, configurationId:'pmdg-777' };
    useAircraftControlsStore().applyControlCapabilities({ aircraftCommands:{ ...profile, commands:[
      {id:'configuration.lights.takeoff', kind:'preset', input:{kind:'none'}},
    ] } });
    panels.connect('full-control', message => { messages.push(message); return true; });
    const opening = panels.open();
    panels.receive({ ...messages[0], revision:1, panels:[] });
    assert.equal(await opening, true);
    assert.equal(panels.selected.id, 'builtin:presets');
    panels.select('builtin:cdu');
    assert.equal(panels.selected.id, 'builtin:cdu', 'the CDU remains an explicit choice');
    panels.$dispose();
  });

  await test('live and paired built-ins follow permissions, profile capabilities, saved names and local pins', async () => {
    const { storage } = resetStoreTestContext();
    const profile = { profileKey: 'bundled/msfs/pmdg-737', profileRevision: 5 };
    const heading = { id: 'flightGuidance.heading.set', input: { kind: 'number' } };
    const lights = [{ id: 'lights.taxi.set' }, { id: 'lights.beacon.set' }];
    const commands = [heading, ...lights];
    const saved = { id: 'personal', name: 'MCP', commandIds: [heading.id] };
    const sent = [], send = message => { sent.push(message); return true; };
    function connect(scope) {
      useAircraftControlsStore().applyControlCapabilities({ aircraftCommands: { ...profile, configurationId: 'pmdg-737', commands } });
      const library = useAircraftPanelsStore();
      library.connect(scope, send);
      return library;
    }
    storage.setItem('ff_aircraft_panels_locked', '1');
    storage.setItem('ff_aircraft_panel_start:' + profile.profileKey, 'builtin:exterior-lights');
    const live = connect('full-control');
    assert.equal(live.controlsLocked, false, 'a legacy lock cannot disable desktop panel controls');
    assert.equal(live.toggleLock(), false);
    assert.equal(live.pinnedId, '', 'a legacy pin cannot take over the desktop aircraft page');
    const opening = live.open();
    assert.deepEqual(live.available, []);
    live.receive({ ...sent[0], revision: 1, panels: [saved] });
    assert.equal(await opening, true);
    assert.deepEqual(live.groups.map(group => group.label), ['My Panels', 'Default Panels']);
    assert.equal(live.selected.id, saved.id);
    assert.deepEqual(live.groups[1].panels.slice(0, 2).map(p => p.name), ['MCP', 'CDU']);
    live.select('builtin:cdu');
    assert.equal(live.chooseLayout('phone'), false);
    assert.equal(await live.save([live.selected], 1), false);
    live.select('builtin:guidance');
    assert(live.selected.isDefaultPanel);
    assert.equal(live.selected.name, saved.name);
    assert.equal(live.showPanel('MCP'), '');
    assert.equal(live.selected.id, saved.id);
    assert.equal(live.showPanel('Exterior lights'), '');
    assert.equal(live.selected.id, 'builtin:exterior-lights');
    assert.equal(live.togglePin(), false);
    live.select(saved.id);
    live.$dispose();

    resetStoreTestContext({ storage });
    const paired = connect('aircraft-control');
    paired.receive({ ...sent.at(-1), revision: 1, panels: [saved] });
    assert.equal(paired.controlsLocked, true);
    assert.equal(paired.selected.id, 'builtin:exterior-lights');
    assert.equal(paired.showRequested, true);
    paired.receive({ ...profile, revision: 2, panels: [] });
    assert.equal(paired.selected.id, paired.pinnedId);
    assert.equal(await paired.save([saved], 2), false);
    // Deliberately misclassify heading as a preset. Only available grid actions belong on this screen.
    useAircraftControlsStore().applyControlCapabilities({ aircraftCommands: { ...profile, profileRevision: 6,
      configurationId: 'pmdg-737', commands: [...lights, { ...heading, kind: 'preset' }] } });
    assert.deepEqual(paired.groups, []);
    paired.receive({ ...sent.at(-1), revision: 2, panels: [] });
    assert.equal(paired.guidance, null);
    // The CDU is independent of the grid's commands.
    assert.deepEqual(paired.available.map(panel => panel.id), ['builtin:cdu', 'builtin:exterior-lights']);
    paired.connect('read-only', null);
    assert.deepEqual(paired.available, []);
    assert.equal(paired.selected, undefined);
    assert.deepEqual(sent.map(message => message.type), Array(3).fill('requestAircraftPanels'));
    paired.$dispose();
  });

  await test('panel ownership survives late replies, a superseding aircraft, failed saves and pairing loss', async () => {
    resetStoreTestContext();
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), requests = [];
    const profile = (profileKey, profileRevision) => controls.applyControlCapabilities({
      aircraftCommands: { profileKey, profileRevision, commands: [] },
    });
    const send = message => { requests.push(message); return true; };
    const items = ['Taxi', 'Final'].map(name => ({ name, id: name, commandIds: ['lights.landing.set'] }));
    profile('bundled/msfs/pmdg-737', 1);
    panels.connect('full-control', send);
    assert.equal(requests.length, 0, 'ordinary aircraft use does not fetch private layouts');
    const first = panels.open();
    panels.receive({ ...requests[0], panels: items, revision: 1 });
    assert.equal(await first, true);
    panels.select('Final');
    const save = panels.save([], 1);
    assert.equal(await panels.save(items, 1), false);
    assert.equal(requests.length, 2);
    profile('bundled/xplane/zibo-737-800', 2);
    assert.equal(await save, false);
    const next = requests.at(-1);
    panels.receive({ ...requests[1], revision: 2, panels: items });
    panels.receive({ ...requests[1], error: 'unavailable' });
    assert.equal(panels.busy, true);
    assert.equal(panels.error, '');
    assert.equal(panels.selected, undefined);
    panels.receive({ ...next, revision: 0, panels: [] });
    assert.equal(panels.busy, false);
    profile('bundled/msfs/pmdg-737', 3);
    panels.receive({ ...requests.at(-1), revision: 1, panels: items });
    assert.equal(panels.selected.name, 'Final');
    const conflict = panels.save([], 1);
    panels.receive({ ...requests.at(-1), revision: 2, panels: [items[0]], error: 'conflict' });
    assert.equal(await conflict, false);
    assert.equal(panels.selected.name, 'Taxi');
    assert.equal(await panels.save([], 1), false, 'stale editor cannot overwrite the newer layout');
    const retry = panels.save(items, 2);
    panels.receive({ ...requests.at(-1), revision: 3, panels: items });
    assert.equal(await retry, true);
    panels.connect('aircraft-control', send);
    panels.receive({ ...requests.at(-1), revision: 3, panels: items });
    assert.equal(await panels.save([], 3), false);
    panels.receive({ ...requests.at(-1), requestId: null, revision: 4, panels: [items[1]] });
    assert.equal(panels.selected.name, 'Final');
    panels.connect('read-only', null);
    panels.receive({ ...requests.at(-1), requestId: null, revision: 5, panels: items });
    assert.deepEqual(panels.savedPanels, []);
    assert.equal(await panels.open(), false);
    panels.$dispose();
  });

  await test('two paired phones keep Engines and MCP independent across PC edits and reconnects', async () => {
    const aircraft = { profileKey: 'bundled/msfs/pmdg-737', profileRevision: 4 };
    const lights = { id: 'lights', name: 'Lights', commandIds: ['lights.landing.set'] };
    const engines = { id: 'engines', name: 'Engines', commandIds: ['systems.engineBleed1.set', 'systems.engineBleed2.set'] };
    const targets = ['flightGuidance.heading.set', 'flightGuidance.altitude.set'];
    const mcp = { id: 'mcp', name: 'MCP', commandIds: targets, layout: arrange(targets, () => ({ input: { kind: 'number' } })) };
    const initial = { ...aircraft, revision: 1, panels: [lights, engines, mcp] };
    const updated = { ...aircraft, revision: 2, panels: [lights, mcp,
      { ...engines, name: 'Engine systems', commandIds: [...engines.commandIds, 'systems.engineAntiIce1.set'] }] };
    const requests = [];
    async function openPhone(storage, snapshot, choice) {
      resetStoreTestContext({ storage });
      useAircraftControlsStore().applyControlCapabilities({ aircraftCommands: { ...aircraft, commands: [] } });
      const panels = useAircraftPanelsStore();
      panels.connect('aircraft-control', message => { requests.push(message); return true; });
      const opening = panels.open();
      panels.receive({ ...snapshot, requestId: requests.at(-1).requestId });
      assert.equal(await opening, true);
      if (choice) panels.select(choice);
      return panels;
    }

    const left = createStorage(), right = createStorage();
    const a = await openPhone(left, initial, engines.id);
    assert.equal(a.handleSide, 'top');
    assert.equal(a.haptics, false, 'haptic feedback is opt-in');
    assert.equal(a.toggleHaptics(), true);
    assert.equal(a.haptics, true);
    assert.equal(a.chooseFit('exact'), false, 'a list has no grid to scale');
    assert.equal(a.chooseHandleSide('right'), true);
    assert.equal(a.toggleLock(), true);
    a.select(mcp.id);
    assert.equal(a.controlsLocked, true, 'switching panels cannot unlock the screen');
    assert.equal(a.chooseLayout('tablet'), true);
    assert.equal(a.fitChoice, 'auto');
    assert.equal(a.chooseFit('exact'), true);
    a.select(engines.id);
    assert.equal(a.layoutChoice, 'auto', 'the layout lock belongs to one panel');
    assert.equal(a.fitChoice, 'auto', 'the fit choice belongs to one panel');
    const b = await openPhone(right, initial, mcp.id);
    assert.equal(b.controlsLocked, false, 'the other screen stays interactive');
    assert.equal(b.handleSide, 'top');
    assert.equal(b.chooseHandleSide('left'), true);
    assert.equal(b.chooseHandleSide('bottom'), false);
    assert.equal(b.chooseLayout('invalid'), false);
    assert.equal(b.chooseLayout('phone'), true);
    assert.equal(b.fitChoice, 'auto');
    assert.equal(b.chooseFit('comfort'), true);
    assert.equal(b.chooseFit('invalid'), false);
    assert.equal(b.fitChoice, 'comfort');
    b.receive(updated);
    assert.deepEqual(b.selected, mcp);
    installBrowserGlobals({ storage: left });
    a.receive(updated);
    assert.deepEqual(a.selected, updated.panels[2], 'the selected ID survives rename and reorder');
    a.connect('read-only', null);
    assert.equal(a.chooseHandleSide('left'), false);
    assert.equal(a.chooseFit('auto'), false);
    assert.equal(a.selected, undefined);
    assert.deepEqual(b.selected, mcp, 'losing one pairing leaves the other screen running');
    a.$dispose();
    b.$dispose();

    const reopenedB = await openPhone(right, updated);
    const reopenedA = await openPhone(left, updated);
    assert.equal(reopenedA.handleSide, 'right');
    assert.equal(reopenedA.haptics, true, 'only the opted-in screen remembers touch feedback');
    assert.equal(reopenedB.haptics, false);
    assert.equal(reopenedB.handleSide, 'left');
    assert.equal(reopenedA.chooseHandleSide('top'), true, 'the centred grip can be restored');
    assert.equal(reopenedB.handleSide, 'left', 'the other screen keeps its saved corner');
    assert.deepEqual(reopenedA.selected, updated.panels[2]);
    assert.deepEqual(reopenedB.selected, mcp);
    reopenedA.select(mcp.id);
    assert.equal(reopenedA.layoutChoice, 'tablet');
    assert.equal(reopenedA.fitChoice, 'exact');
    assert.equal(reopenedB.fitChoice, 'comfort');
    assert.equal(reopenedA.controlsLocked, true, 'a local lock survives reconnect and reload');
    assert.equal(reopenedB.controlsLocked, false);
    assert.equal(reopenedA.toggleLock(), true);
    assert.equal(reopenedA.controlsLocked, false);
    assert.equal(reopenedB.layoutChoice, 'phone', 'two devices can lock the same panel to different layouts');
    assert.equal(reopenedA.chooseLayout('auto'), true);
    assert.equal(reopenedA.fitChoice, 'exact', 'rotation policy and fit are independent');
    assert.equal(reopenedA.chooseFit('auto'), true);
    assert.equal(reopenedB.fitChoice, 'comfort');
    assert.equal(reopenedB.layoutChoice, 'phone');
    reopenedA.select(lights.id);
    assert.deepEqual(reopenedB.selected, mcp);
    assert.deepEqual(requests.map(r => r.type), Array(4).fill('requestAircraftPanels'),
      'each opening reads once, and local navigation never writes to the PC');
    reopenedA.$dispose();
    reopenedB.$dispose();
  });

  await test('a pinned panel opens on this screen, navigation stays local and deleted pins clear', async () => {
    const { storage } = resetStoreTestContext();
    const aircraftCommands = { profileKey:'bundled/msfs/pmdg-737', profileRevision:7, commands:[] };
    const panels = ['Taxi', 'Approach'].map(name => ({ id:name, name, commandIds:['lights.landing.set'] }));
    const sent = [];
    function connect() {
      useAircraftControlsStore().applyControlCapabilities({ aircraftCommands });
      const library = useAircraftPanelsStore();
      library.connect('aircraft-control', request => { sent.push(request); return true; });
      return library;
    }
    const first = connect();
    const opening = first.open();
    first.receive({ ...sent.at(-1), panels, revision:1 });
    await opening;
    first.select('Approach');
    assert.equal(first.togglePin(), true);
    first.select('Taxi');
    first.$dispose();
    resetStoreTestContext({ storage });
    const next = connect();
    next.receive({ ...sent.at(-1), panels, revision:1 });
    assert.equal(next.selected.name,'Approach');
    assert.equal(next.showRequested,true);
    next.showRequested = false;
    next.editing = true;
    assert.match(next.showPanel('Taxi'), /editing/);
    next.editing = false;
    assert.equal(next.showPanel('taxi'), '');
    assert.equal(next.selected.name,'Taxi');
    assert.equal(next.showPanel('my Taxi'), '', 'my can introduce a panel name');
    const personal = { ...panels[0], id: 'personal', name: 'My Taxi' };
    next.receive({ ...aircraftCommands, panels: [...panels, personal], revision: 2 });
    assert.equal(next.showPanel('My Taxi'), '');
    assert.equal(next.selected.id, personal.id, 'a saved name starting with My wins over an optional prefix');
    next.receive({ ...aircraftCommands, panels: [...panels, personal, { ...personal, id:'two', name:'My-Taxi' }], revision: 3 });
    assert.match(next.showPanel('My Taxi'), /More than one/);
    assert.equal(next.selected.id, personal.id);
    assert.equal(next.pinnedId,'Approach');
    next.receive({ ...aircraftCommands, panels:[panels[0]], revision:4 });
    assert.equal(next.pinnedId,'');
    assert.match(next.showPanel('Approach'), /No panel matched/);
    const cafe = { ...panels[0], id:'cafe', name:'Caf\u00e9' };
    next.receive({ ...aircraftCommands, panels:[panels[0], cafe], revision:5 });
    assert.equal(next.showPanel('CAFE\u0301'), '');
    assert.equal(next.selected.id, cafe.id);
    next.receive({ ...aircraftCommands, panels:[panels[0], cafe, { ...cafe, id:'old', name:'Cafe\u0301' }], revision:6 });
    assert.match(next.showPanel('Caf\u00e9'), /More than one/);
    assert.equal(next.selected.id, cafe.id);
    assert.deepEqual(sent.map(r => r.type), ['requestAircraftPanels','requestAircraftPanels']);
    next.$dispose();
  });

  await test('a panel saved in Studio is voice-accessible on the PC without first opening Custom panels', () => {
    const { storage } = resetStoreTestContext();
    const live = useAircraftPanelsStore(), design = usePanelStudioStore(), controls = useAircraftControlsStore();
    const profileKey = 'bundled/msfs/pmdg-737';
    const snapshot = { profileKey, profileRevision: 3, revision: 1,
      panels: [{ id: 'guidance', name: 'MCP', commandIds: ['flightGuidance.heading.set'] }] };
    const sent = [], send = request => { sent.push(request); return true; };
    controls.applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 3, commands: [] } });
    live.connect('full-control', send);
    design.connect('full-control', send);
    design.chooseAircraft(profileKey);
    design.open();
    const reply = message => design.receive({ ...snapshot, studio: true, requestId: sent.at(-1).requestId, ...message });
    reply({ revision: 0, panels: [], catalogue: { commands: [] } });
    design.save(snapshot.panels, 0);
    reply({});
    design.select('guidance');
    assert.equal(storage.getItem('ff_aircraft_panel_v1:' + profileKey), null, 'saving a design does not set the live selection');

    resetStoreTestContext({ storage });
    const restarted = useAircraftPanelsStore(), later = [];
    useAircraftControlsStore().applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 4, commands: [] } });
    restarted.connect('full-control', request => { later.push(request); return true; });
    if (later.length) restarted.receive({ ...snapshot, ...later[0] });
    assert.equal(restarted.showPanel('MCP'), '', 'the matching aircraft can open a panel designed before this flight');
    assert.deepEqual(later.map(m => m.type), ['requestAircraftPanels']);
    assert.equal(restarted.selected.id, 'guidance');
    live.receive({ ...snapshot, profileRevision: 2 });
    assert.equal(live.selected, undefined);
    live.receive(snapshot);
    assert.equal(live.showPanel('MCP'), '', 'a first save while flying is also available immediately');
    assert.deepEqual(sent.map(m => m.type), ['requestPanelStudio', 'savePanelStudio']);
    restarted.$dispose();
    live.$dispose();
    design.$dispose();
  });

  await test('a pinned Presets grid uses the aircraft inventory while X-Plane connects', () => {
    const { storage } = resetStoreTestContext();
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), sent = [];
    const profileKey = 'bundled/xplane/laminar-737-800', pin = 'ff_aircraft_panel_start:' + profileKey;
    const takeoff = { id: 'configuration.lights.takeoff', kind: 'preset', input: { kind: 'none' } };
    const publish = commands => controls.applyControlCapabilities({ aircraftCommands: {
      profileKey, profileRevision: 1, configurationId: 'laminar-737-800', inventory: [takeoff], commands,
    } });
    storage.setItem(pin, 'builtin:presets');
    panels.connect('aircraft-control', message => { sent.push(message); return true; });
    publish([]);
    panels.receive({ ...sent[0], revision: 0, panels: [] });
    assert.equal(storage.getItem(pin), 'builtin:presets');
    assert.equal(panels.selected.id, 'builtin:presets');
    assert.deepEqual(panels.selected.commandIds, [takeoff.id]);
    assert(!controls.getAircraftCommand(takeoff.id), 'inventory cannot grant execution');
    assert.equal(panels.showRequested, true);
    panels.showRequested = false;
    publish([takeoff]);
    assert(controls.getAircraftCommand(takeoff.id));
    assert.equal(panels.selected.id, 'builtin:presets');
    assert.equal(panels.showRequested, false);
    assert.equal(sent.length, 1);
    panels.$dispose();
  });

  await test('My presets can return after the library reply without taking over a newer choice', () => {
    for (const choice of ['wait', 'panel', 'tab', 'repin', 'failed load']) {
      const { storage } = resetStoreTestContext();
      const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), tabs = useTabsStore(), sent = [];
      const profileKey = 'bundled/msfs/pmdg-737', pin = 'ff_aircraft_panel_start:' + profileKey;
      const personal = { id: 'user.preset.ramp', label: 'Ramp', kind: 'preset', input: { kind: 'none' } };
      const publish = localCommands => controls.applyControlCapabilities({ aircraftCommands: {
        profileKey, profileRevision: 1, commands: [{ id: 'lights.taxi.set' }, { id: 'lights.beacon.set' }], localCommands,
      } });
      storage.setItem(pin, 'builtin:my-presets');
      publish([]);
      panels.connect('aircraft-control', message => { sent.push(message); return true; });
      if (choice === 'failed load') {
        panels.receive({ ...sent[0], error: 'unavailable' });
        panels.receive({ profileKey, profileRevision: 1, revision: 1, panels: [] });
      } else panels.receive({ ...sent[0], revision: 0, panels: [] });
      assert.equal(storage.getItem(pin), 'builtin:my-presets');
      assert.deepEqual(panels.available.map(panel => panel.id), ['builtin:exterior-lights']);
      assert.equal(panels.showRequested, false);
      if (choice === 'panel') panels.select('builtin:exterior-lights');
      if (choice === 'tab') tabs.requestTabChange('settings');
      if (choice === 'repin') panels.togglePin();
      publish([personal]);
      assert.equal(panels.selected.id, ['panel', 'repin'].includes(choice) ? 'builtin:exterior-lights' : 'builtin:my-presets');
      assert.equal(panels.showRequested, choice === 'wait');
      if (choice === 'tab') assert.equal(tabs.activeTabId, 'settings');
      panels.showRequested = false;
      publish([]);
      publish([personal]);
      assert.equal(panels.showRequested, false, 'a reconnect cannot replay startup navigation');
      assert.equal(sent.length, 1);
      panels.$dispose();
    }
  });

  await test('restoring a pinned panel does not navigate away from a newer tab selection', () => {
    const { storage } = resetStoreTestContext();
    const profileKey = 'bundled/msfs/pmdg-737';
    storage.setItem('ff_aircraft_panel_start:' + profileKey, 'engines');
    useAircraftControlsStore().applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 1, commands: [] } });
    const panels = useAircraftPanelsStore(), tabs = useTabsStore(), sent = [];
    panels.connect('aircraft-control', message => { sent.push(message); return true; });
    assert.equal(sent.length, 1);
    assert.equal(tabs.requestTabChange('settings'), true);
    panels.receive({ ...sent[0], revision: 2,
      panels: [{ id: 'engines', name: 'Engines', commandIds: ['systems.engineBleed1.set'] }] });
    assert.equal(panels.selected.id, 'engines');
    assert.equal(panels.pinnedId, 'engines');
    assert.equal(tabs.activeTabId, 'settings');
    assert.equal(panels.showRequested, false);
    assert.equal(panels.showPanel('Engines'), '');
    assert.equal(tabs.activeTabId, 'autopilot', 'explicit navigation still works');
    assert.equal(sent.length, 1);
    panels.$dispose();
  });

  await test('the phone shortcut keeps the current page through a late startup pin and retires on access or aircraft change', () => {
    const { storage } = resetStoreTestContext({ matchMedia: () => ({ matches: true }) });
    const profileKey = 'bundled/msfs/pmdg-737';
    storage.setItem('ff_aircraft_panel_start:' + profileKey, 'engines');
    const controls = useAircraftControlsStore(), profiles = useProfilesStore();
    controls.applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 1, commands: [] } });
    const panels = useAircraftPanelsStore(), tabs = useTabsStore(), sent = [];
    tabs.setActiveTab('dispatch');
    assert.equal(tabs.requestNavigationTabChange('panels'), false, 'no access on a read-only screen');
    profiles.setAuthorizationScope('aircraft-control');
    panels.connect('aircraft-control', message => { sent.push(message); return true; });
    assert.equal(tabs.requestNavigationTabChange('panels'), true);
    assert.equal(tabs.panelShortcutOpen, true);
    assert.equal(tabs.activeTabId, 'dispatch');
    tabs.panelShortcutOpen = false;
    panels.receive({ ...sent[0], revision: 2, panels: [
      { id: 'lights', name: 'Lights', commandIds: ['lights.landing.set'] },
      { id: 'engines', name: 'Engines', commandIds: ['systems.engineBleed1.set'] },
    ] });
    assert.equal(panels.selected.id, 'engines');
    assert.equal(tabs.activeTabId, 'dispatch');
    assert.equal(tabs.panelShortcutOpen, false);
    assert.equal(panels.showRequested, false);
    tabs.requestNavigationTabChange('panels');
    profiles.setAuthorizationScope('read-only');
    assert.equal(tabs.panelShortcutOpen, false);
    profiles.setAuthorizationScope('aircraft-control');
    tabs.requestNavigationTabChange('panels');
    controls.applyControlCapabilities({ aircraftCommands: { profileKey, profileRevision: 2, commands: [] } });
    assert.equal(tabs.panelShortcutOpen, false);
    panels.$dispose();
  });

  await test('unconfirmed panel saves require a reload and never replay an edit', async () => {
    resetStoreTestContext();
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), requests = [];
    controls.applyControlCapabilities({ aircraftCommands: { profileKey: 'bundled/msfs/fenix-a320', profileRevision: 4 } });
    panels.connect('full-control', message => { requests.push(message); return true; });
    const first = panels.open();
    panels.receive({ ...requests[0], revision: 0, panels: [] });
    await first;
    const previous = globalThis.setTimeout;
    let expire;
    try {
      globalThis.setTimeout = callback => { expire = callback; return 1; };
      const edit = panels.save([], 0);
      expire();
      assert.equal(await edit, false);
      assert.match(panels.error, /unconfirmed/);
      assert.equal(await panels.save([], 0), false);
    } finally { globalThis.setTimeout = previous; }
    const reload = panels.open();
    panels.receive({ ...requests[1], revision: 1, panels: [] });
    assert.equal(panels.busy, true);
    panels.receive({ ...requests[2], revision: 1, panels: [] });
    assert.equal(await reload, true);
    assert.deepEqual(requests.map(r => r.type), ['requestAircraftPanels', 'saveAircraftPanels', 'requestAircraftPanels']);
    panels.$dispose();
  });
  await test('shared frontend formatting helpers cover storage, duration, and fuel labels', () => {
    resetStoreTestContext();

    assert.equal(formatBytes(0), '0 B', 'zero bytes should use B fallback');
    assert.equal(formatBytes(12288), '12.0 KB', 'byte formatting should match timeline storage summaries');
    assert.equal(formatDuration(7200000), '2h 0m', 'duration formatting should render hour/minute labels');
    assert.equal(formatDuration(61000), '1m 1s', 'short durations should render minute/second labels');
    assert.equal(formatFuelBurn(120, 'kg', 804), '365 kg', 'fuel burn should use authoritative kg conversion');
    assert.equal(formatFuelBurn(120, 'lbs', 804), '804 lbs', 'fuel burn should use authoritative pounds');
    assert.equal(formatFuelBurn(120, 'kg'), '--', 'fuel burn must not invent mass from gallons');
    assert.equal(formatFuelBurn(12.25, 'gal'), '12.3 gal', 'fuel burn should preserve one decimal when needed');
    assert.equal(formatDistanceNm(8.25), '8.3 NM', 'short distances should keep one decimal place');
    assert.equal(formatDistanceNm(143.7), '144 NM', 'long distances should round to whole nautical miles');
    assert.equal(getFiniteDistanceNm(0), null, 'zero distance should be treated as unknown');
    assert.equal(getFiniteFuelBurnGal(-1), null, 'negative fuel burn should be rejected');
    assert.equal(getFiniteFuelBurnGal(0), null, 'zero fuel burn should be treated as unknown rather than displayed');
    assert.equal(formatFuelBurn(0, 'kg'), '--', 'zero fuel burn should not format as Burn 0 kg');
    assert.equal(getFiniteFuelBurnGal(''), null, 'empty fuel burn should be rejected');
    assert.equal(getFiniteFuelBurnGal('4.5'), 4.5, 'numeric fuel burn strings should be accepted');
  });

  console.log('\n--- system host store ---\n');
  await test('aircraft discovery ranks labels, searches catalogue phrases and excludes unsupported inventory', () => {
    assert.equal(normalizeAircraftSearchText, require('../../shared/aircraft-search.js').normalizeAircraftSearchText,
      'the app and classic-script toolbar use one normalization implementation');
    for (const [query, expected] of [['HDG', 'heading'], ['ALT', 'altitude'], ['V / S', 'vertical speed'],
      ['A/T', 'autothrottle'], ['RWY turnoff', 'runway turn off'], ['landing-lights', 'landing lights'],
      ['"SET—HEADING"', 'set heading'], ['TRK SPD ENG', 'track speed engine']]) {
      assert.equal(normalizeAircraftSearchText(query), expected, query);
    }
    const controls = useAircraftControlsStore();
    const commands = [
      { id: 'flightGuidance.heading.set', label: 'Heading', group: 'flightGuidance', input: { kind: 'number', min: 0, max: 359, step: 1 }, speech: { patterns: ['set heading {value}', 'dial heading {value}'], example: 'set heading two seven zero' } },
      { id: 'flightGuidance.heading.sync', label: 'Synchronize heading', group: 'flightGuidance', input: { kind: 'none' } },
      { id: 'configuration.lights.takeoff', label: 'Takeoff lights', group: 'lights', kind: 'preset', description: 'Lighting for departure.', input: { kind: 'none' }, speech: { patterns: ['takeoff lights'] } },
      { id: 'navigation.mode.set', label: 'Navigation mode', group: 'navigation', description: 'Select heading display.', input: { kind: 'enum', values: ['heading', 'track'] } },
    ];
    controls.applyControlCapabilities({ aircraftCommands: { profileKey: 'bundled/msfs/test', profileRevision: 1, commands,
      inventory: [{ id: 'systems.apu.start', label: 'Unavailable APU', supported: false }] } });
    const ids = (query, options) => controls.findAircraftCommands(query, options).map(command => command.id);
    assert.deepEqual(ids('HDG'), ['flightGuidance.heading.set', 'flightGuidance.heading.sync', 'navigation.mode.set']);
    assert.deepEqual(ids('DIAL heading'), ['flightGuidance.heading.set']);
    assert.deepEqual(ids('"DIAL—HDG"'), ['flightGuidance.heading.set']);
    assert.deepEqual(ids('two seven zero'), ['flightGuidance.heading.set'], 'declared examples are searchable');
    assert.deepEqual(ids('Autopilot & flight guidance'), ['flightGuidance.heading.set', 'flightGuidance.heading.sync']);
    assert.deepEqual(ids('departure'), ['configuration.lights.takeoff']);
    assert.deepEqual(ids('exterior lights'), ['configuration.lights.takeoff'], 'the expanded lighting group keeps existing searches');
    assert.deepEqual(ids('departure', { includePresets: false }), []);
    assert.deepEqual(ids('', { group: 'lights' }), ['configuration.lights.takeoff']);
    assert.deepEqual(ids('APU'), [], 'unsupported inventory never becomes a search result');
    assert.equal(new Set(ids('')).size, commands.length);
    assert.equal(controls.commandVoiceExample(controls.getAircraftCommand('flightGuidance.heading.set')), 'set heading two seven zero');
    assert.equal(controls.commandUnavailableReason('flightGuidance.heading.set'), 'Connecting to FlightFabric.');
    controls.setAvailability({ enabled: true });
    assert.equal(controls.commandUnavailableReason('flightGuidance.heading.set'), '');
    controls.setCommandPending({ type: 'canonical', commandId: 'flightGuidance.heading.set' });
    assert.equal(controls.commandUnavailableReason('flightGuidance.heading.set'), 'This command is already being applied.');
    controls.applyControlCapabilities({ aircraftCommands: { profileKey: 'bundled/msfs/test', profileRevision: 1, commands: commands.slice(2) } });
    assert.deepEqual(ids('dial heading'), [], 'same-profile catalogue replacement drops retired commands');
    controls.applyControlCapabilities({});
    assert.deepEqual(ids(''), [], 'an empty catalogue cannot retain an old search index');
  });

  await test('personal presets share one active command for voice, search and panel placement', async () => {
    resetStoreTestContext();
    const { createAircraftControlController } = await import(toFrontendUrl('src', 'aircraft', 'control-controller.js'));
    const { interpretAircraftVoiceCommand } = await import(toFrontendUrl('src', 'voice', 'command-interpreter.js'));
    const controls = useAircraftControlsStore(), panels = useAircraftPanelsStore(), sent = [];
    const controller = createAircraftControlController({
      aircraftControlsStore: controls, getAuthorizationScope: () => 'full-control',
      getWs: () => ({ readyState: WebSocket.OPEN }), getWsSend: () => message => sent.push(message),
    });
    const token = { profileKey: 'bundled/msfs/fbw-a32nx', profileRevision: 7 };
    const preset = { id: 'user.preset.nightCockpit', label: 'Night cockpit', group: 'presets', kind: 'preset', input: { kind: 'none' } };
    // The A32NX guide's personal preset predates the identically named default.
    const personalAliases = { 'going dark': { command: preset.id, priority: 2 }, 'night cockpit': { command: preset.id, priority: 2 } };
    const commands = [{ id: 'configuration.cockpit.night', label: 'Night cockpit', group: 'presets', kind: 'preset',
      input: { kind: 'none' }, speech: { patterns: ['night cockpit', 'night cockpit lighting'] } }];
    controller.setActiveProfileToken({ _profileKey: token.profileKey, profileRevision: token.profileRevision });
    controller.applyControlCapabilities({ aircraftCommands: { ...token, commands, localCommands: [preset], personalAliases } });
    assert.deepEqual(Object.keys(controls.aircraftCommandCatalogue.commands), [commands[0].id, preset.id]);
    const personal = controls.getAircraftCommand(preset.id);
    assert.deepEqual(controls.findAircraftCommands('going dark'), [personal]);
    const original = controls.getAircraftCommand(commands[0].id);
    assert.equal(interpretAircraftVoiceCommand('night cockpit', controls.aircraftCommandCatalogue).commandId, personal.id);
    assert.deepEqual(controls.findAircraftCommands('night cockpit').map(c => c.id), [personal.id, original.id],
      'a personal phrase comes first while the original remains searchable by label');
    assert.deepEqual(controls.findAircraftCommands('night cockpit lighting'), [original]);
    assert.equal(controls.commandVoiceExample(original), 'night cockpit lighting');
    assert.equal(controls.commandVoiceExample(personal), 'going dark');
    assert.equal(panels.layoutCommands[preset.id], personal);
    const match = interpretAircraftVoiceCommand('going dark', controls.aircraftCommandCatalogue);
    assert.equal(controller.sendCommand(match.commandId, match.input), true);
    assert.equal(controller.sendCommand(match.commandId, match.input), false, 'a repeat cannot queue another run');
    assert.deepEqual(sent, [{ type: 'executeAircraftCommand', commandId: preset.id, input: {}, ...token, requestId: sent[0].requestId }]);
    controller.clearPendingRequests();
    controller.applyControlCapabilities({ aircraftCommands: { ...token, commands, personalAliases } });
    assert.equal(interpretAircraftVoiceCommand('going dark', controls.aircraftCommandCatalogue).reason, 'unavailable');
    assert.equal(panels.layoutCommands[preset.id], undefined);
    assert.equal(controller.sendCommand(match.commandId, match.input), false, 'a retired target cannot be sent');
    assert.equal(sent.length, 1);
  });

  await test('desktop voice hints and search follow personal phrases without changing the original commands', async () => {
    resetStoreTestContext();
    const { interpretAircraftVoiceCommand } = await import(toFrontendUrl('src', 'voice', 'command-interpreter.js'));
    const controls = useAircraftControlsStore();
    const takeoff = { id: 'configuration.lights.takeoff', kind: 'preset', input: { kind: 'none' },
      speech: { example: 'set lights for takeoff', patterns: ['set lights for takeoff', "let's hit it", 'takeoff lights'] } };
    const landing = { id: 'lights.landing.set', input: { kind: 'boolean' }, speech: { patterns: ['landing lights {value}'] } };
    const beacon = { id: 'lights.beacon.set', input: { kind: 'boolean' } };
    const panel = { id: 'configuration.lighting.cockpit', input: { kind: 'number', min: 0, max: 100, step: 1, units: 'percent' },
      speech: { example: 'panel lights fifty percent', patterns: ['panel lights {value}', 'set panel lights {value}'] } };
    const all = { id: 'configuration.lighting.all', input: panel.input };
    const commands = [takeoff, landing, beacon, panel, all];
    const personalAliases = {
      'lets hit it': { command: landing.id, value: true }, 'set lights for takeoff': { command: landing.id, value: true },
      'start the beacon': { command: beacon.id, value: true }, 'panel lights {value}': { command: all.id },
      'panel lights full': { command: all.id, value: 100 }, 'panel lights to full': { command: all.id, value: 100 },
      'landing lights out': { command: landing.id, value: false },
      'panel lights to {value}': { command: panel.id, priority: 2 },
      'panel lights back to full': { command: all.id, value: 100 },
    };
    const ids = query => controls.findAircraftCommands(query).map(command => command.id);
    const hint = command => controls.commandVoiceExample(controls.getAircraftCommand(command.id));
    controls.applyControlCapabilities({ aircraftCommands: { commands, personalAliases } });
    for (const phrase of ["let's hit it", 'lets hit it', 'set lights for takeoff', 'start the beacon',
      'panel lights fifty percent', 'panel lights to full', 'landing lights out']) {
      const match = interpretAircraftVoiceCommand(phrase, controls.aircraftCommandCatalogue);
      assert.equal(match.ok, true, phrase);
      assert.deepEqual(ids(phrase), [match.commandId], phrase);
    }
    assert.deepEqual(ids('hit it'), [landing.id]);
    assert.deepEqual(ids('start the'), [beacon.id]);
    assert.deepEqual(ids('panel lights f'), [all.id]);
    assert.deepEqual(ids('panel lights to fifty'), [panel.id]);
    assert.deepEqual(ids('panel lights back to full'), [all.id]);
    assert.equal(hint(takeoff), 'takeoff lights');
    assert.equal(hint(panel), 'set panel lights [setting]');
    assert.deepEqual(controls.getAircraftCommand(panel.id).speech, panel.speech);
    controls.applyControlCapabilities({ aircraftCommands: { commands: [takeoff, panel], personalAliases } });
    assert.deepEqual(ids("let's hit it"), []);
    assert.deepEqual(ids('panel lights fifty percent'), []);
    assert.equal(hint(takeoff), 'takeoff lights');
    controls.applyControlCapabilities({ aircraftCommands: { commands, personalAliases: {
      ...personalAliases, 'takeoff lights': { command: null }, 'panel lights fifty percent': { command: landing.id, value: true, priority: 2 },
    } } });
    assert.equal(hint(takeoff), '', 'hide the hint when all examples have been reassigned or disabled');
    assert.deepEqual(ids('panel lights fifty percent'), [landing.id]);
    assert.deepEqual(ids('panel lights sixty percent'), [all.id]);
    controls.applyControlCapabilities({ aircraftCommands: { commands } });
    assert.deepEqual(ids("let's hit it"), [takeoff.id]);
    assert.deepEqual(ids('start the beacon'), []);
    assert.equal(hint(takeoff), takeoff.speech.example);
    assert.equal(hint(panel), panel.speech.example);
  });

  await test('pairing owner scopes prompts, dismissal, approval attempts and cleanup to the privileged connection', async () => {
    resetStoreTestContext();
    const { useDevicePairingStore } = await import(toFrontendUrl('src', 'vue', 'stores', 'system', 'device-pairing.js'));
    const { emitWsMessage } = await import(toFrontendUrl('src', 'app', 'runtime-signals.js'));
    const real = { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval };
    let time = Date.now(), cleanup;
    const timeouts = new Map(), intervals = new Map(), sent = [];
    globalThis.electronAPI = { getBackendBootstrap: async () => ({ body: { remoteAccessEnabled: true } }) };
    Date.now = () => time;
    globalThis.setTimeout = fn => { const token = {}; timeouts.set(token, fn); return token; };
    globalThis.clearTimeout = token => timeouts.delete(token);
    globalThis.setInterval = fn => { const token = {}; intervals.set(token, fn); return token; };
    globalThis.clearInterval = token => intervals.delete(token);
    setAppService('sendWs', message => { sent.push(message); return true; });
    try {
      const pairing = useDevicePairingStore(), profiles = useProfilesStore(), status = useStatusStore(), host = useSystemHostStore();
      const snapshot = requests => emitWsMessage({ type: 'devicePairingRequests', enabled: true, controlsEnabled: true, requests });
      const reply = (request, ok = true) => emitWsMessage({ ...request, type: 'devicePairingApprovalResult', ok });
      const request = (id, code = '123456') => ({ id, confirmationCode: code, expiresAt: time + 120000 });
      cleanup = pairing.connect();
      snapshot([request('remote')]);
      assert.equal(pairing.open, false); assert.equal(intervals.size, 0);
      host.remoteAccessEnabled = true; status.setWebsocket('ready'); profiles.setAuthorizationScope('full-control');
      assert.equal(intervals.size, 1); assert.equal(sent[0].type, 'requestDevicePairingRequests');
      const first = request('first'); snapshot([first]);
      assert.equal(pairing.open, true);
      pairing.dismiss(); snapshot([first]);
      assert.equal(pairing.open, false, 'polling cannot reopen an explicitly closed request');
      const second = request('second', '654321'); snapshot([first, second]);
      assert.deepEqual(pairing.displayed.map(item => item.id), ['second'], 'a new phone prompts without repeating dismissed requests');
      pairing.approve(pairing.displayed[0], true); const oldAttempt = sent.at(-1);
      assert.equal(oldAttempt.allowControls, true);
      await host.refresh();
      assert.equal(pairing.approvingId, 'second', 'routine host refresh must not retire a pending approval');
      pairing.approve(pairing.displayed[0]); assert.equal(sent.at(-1), oldAttempt, 'one approval at a time');
      pairing.dismiss(); pairing.review();
      pairing.approve(pairing.displayed.find(item => item.id === 'second')); const current = sent.at(-1);
      assert.equal(current.allowControls, false, 'view approval is independent of a previous control request');
      assert.notEqual(current.approvalId, oldAttempt.approvalId);
      reply(oldAttempt); reply(oldAttempt, false);
      assert.equal(pairing.approvingId, 'second'); assert.equal(pairing.error, '');
      reply(current);
      assert.equal(pairing.open, true, 'another waiting device keeps the dialog open');
      assert.deepEqual(pairing.displayed.map(item => item.id), ['first']);
      pairing.approve(pairing.displayed[0]); const timedOut = sent.at(-1);
      [...timeouts.values()][0]();
      assert.match(pairing.error, /not confirmed/); assert.equal(pairing.approvingId, '');
      pairing.approve(pairing.displayed[0]); const retry = sent.at(-1);
      reply(timedOut, false); assert.equal(pairing.approvingId, 'first');
      reply(retry);
      assert.equal(pairing.open, false, 'only confirmed approval closes the final request');
      snapshot([first, second]); assert.equal(pairing.open, false, 'stale pending lists cannot reopen approved codes');
      const expiring = request('expiring'); snapshot([expiring]);
      time += 120001; [...intervals.values()][0](); snapshot([]);
      assert.equal(pairing.open, true, 'expiry leaves an explanation until explicit close');
      assert.equal(pairing.canApprove(pairing.displayed[0]), false);
      pairing.dismiss(); const retained = request('retained'); snapshot([retained]);
      pairing.approve(pairing.displayed[0]); const revoked = sent.at(-1);
      profiles.setAuthorizationScope('read-only');
      assert.equal(pairing.open, false); assert.equal(intervals.size, 0); assert.equal(timeouts.size, 0);
      reply(revoked); snapshot([retained]); assert.equal(pairing.open, false);
      profiles.setAuthorizationScope('full-control'); snapshot([request('fresh')]); assert.equal(pairing.open, true);
      status.setWebsocket('disconnected'); assert.equal(pairing.open, false); assert.equal(intervals.size, 0);
      cleanup(); cleanup = null; snapshot([request('unmounted')]); assert.equal(pairing.open, false);
    } finally {
      cleanup?.(); Date.now = real.now;
      for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']) globalThis[name] = real[name];
    }
  });

  await test('system host store stays safe outside Electron', async () => {
    resetStoreTestContext();

    const store = useSystemHostStore();
    assert.equal(store.isElectron, false, 'plain browser runs should not report Electron availability');

    const refreshed = await store.refresh();
    assert.equal(refreshed, false, 'refresh should report that Electron IPC is unavailable');
    assert.equal(store.backendStatusLabel, 'Unavailable', 'browser fallback should keep native controls unavailable');
    assert.equal(store.frontendStatusLabel, 'Browser-hosted', 'frontend status should describe browser mode');
    assert.equal(store.remotePhoneEntryUrl, '', 'phone URL should not fall back to localhost outside Electron');
    assert.equal(store.remoteViewerUrl, '', 'viewer URL should not fall back to localhost outside Electron');
  });

  await test('system host store builds a phone approval URL from loopback browser bootstrap', async () => {
    resetStoreTestContext();
    const originalFetch = globalThis.fetch;
    globalThis.location = {
      origin: 'http://localhost:8100',
      protocol: 'http:',
      host: 'localhost:8100',
      hostname: 'localhost',
      port: '8100',
      pathname: '/remote',
    };
    globalThis.fetch = async (url) => {
      assert.equal(String(url), 'http://localhost:8100/api/bootstrap');
      return {
        ok: true,
        json: async () => ({
          ok: true,
          wsAuthToken: 'desktop-privileged-token',
          aircraftControlToken: 'browser-aircraft-token',
          remoteAccessEnabled: true,
          networkInfo: { ips: ['192.168.50.49'], httpPort: 8100, wsPort: 9199 },
        }),
      };
    };

    try {
      const store = useSystemHostStore();
      assert.equal(await store.refresh(), true, 'loopback browser refresh should use backend bootstrap');
      assert.equal(store.remotePhoneEntryUrl, 'http://192.168.50.49:8100/phone', 'the phone link starts PC approval');
      assert.equal(
        store.remoteViewerUrl,
        'http://192.168.50.49:8100/remote?wsPort=9199',
        'loopback browser should expose a reusable token-free viewer URL',
      );
      assert.equal(store.remotePhoneEntryUrl.includes('desktop-privileged-token'), false, 'phone URL must never contain the privileged desktop token');
    } finally {
      delete globalThis.location;
      globalThis.fetch = originalFetch;
    }
  });

  await test('system host store reports a paired phone without redistributing its received token', async () => {
    resetStoreTestContext();
    const originalFetch = globalThis.fetch;
    globalThis.location = {
      origin: 'http://192.168.50.49:8100',
      protocol: 'http:',
      host: '192.168.50.49:8100',
      hostname: '192.168.50.49',
      port: '8100',
      pathname: '/remote',
      search: '?wsPort=9199&aircraftControlToken=received-phone-token',
    };
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        wsAuthToken: '',
        aircraftControlToken: '',
        remoteAccessEnabled: true,
        networkInfo: { ips: [], httpPort: null, wsPort: null },
      }),
    });

    try {
      const store = useSystemHostStore();
      assert.equal(await store.refresh(), true, 'paired phone should still refresh from its same-origin backend');
      assert.equal(store.remoteViewerUrl, 'http://192.168.50.49:8100/remote?wsPort=9199', 'phone should expose only its reusable read-only viewer URL');
      assert.equal(store.remotePhoneEntryUrl.includes('received-phone-token'), false, 'phone must not redistribute the token it received');
    } finally {
      delete globalThis.location;
      globalThis.fetch = originalFetch;
    }
  });

  await test('system host store refreshes status and actions through Electron IPC', async () => {
    resetStoreTestContext();

    const calls = [];
    globalThis.electronAPI = {
      getBackendStatus: async () => ({ status: 'running' }),
      getHttpStatus: async () => ({ status: 'running', port: 8123 }),
      getBackendWsPort: async () => 9199,
      getBackendHttpPort: async () => 8100,
      getNetworkInfo: async () => ({ ips: ['10.0.0.5', '127.0.0.1', '192.168.1.42'], httpPort: 8100, wsPort: 9199 }),
      getSettings: async () => ({ success: true, settings: { remoteAccess: true }, settingsFile: 'C:\\Users\\Pilot\\settings.json' }),
      getBackendBootstrap: async () => ({
        ok: true,
        body: { aircraftControlToken: 'fixture-aircraft-token', remoteAccessEnabled: true },
      }),
      startBackend: async () => {
        calls.push('start');
        return { status: 'starting' };
      },
      stopBackend: async () => {
        calls.push('stop');
        return { status: 'stopping' };
      },
      restartBackend: async () => {
        calls.push('restart');
        return { status: 'starting' };
      },
      revealInExplorer: async (targetPath) => {
        calls.push(`reveal:${targetPath}`);
        return { success: true };
      },
    };

    const store = useSystemHostStore();
    assert.equal(store.isElectron, true, 'fake preload bridge should enable Electron mode');

    assert.equal(await store.refresh(), true, 'refresh should use Electron IPC when available');
    assert.equal(store.backendStatus, 'running', 'backend status should populate from IPC');
    assert.equal(store.frontendPort, 8123, 'frontend port should populate from IPC');
    assert.equal(store.backendWsPort, 9199, 'backend WS port should populate from IPC');
    assert.equal(store.backendHttpPort, 8100, 'backend HTTP port should populate from IPC');
    assert.equal(store.remotePhoneEntryUrl, 'http://192.168.1.42:8100/phone', 'desktop host must only share a credential-free phone URL');
    assert.equal(store.remoteViewerUrl, 'http://192.168.1.42:8100/remote?wsPort=9199', 'desktop host should expose a stable viewer URL without a control token');
    assert.equal(store.alternateIpsLabel, '10.0.0.5', 'alternate LAN IPs should be summarized');
    assert.equal(store.settingsFile, 'C:\\Users\\Pilot\\settings.json', 'settings path should populate from IPC');

    await store.startBackend();
    await store.stopBackend();
    await store.restartBackend();
    await store.revealSettingsFile();

    assert.deepEqual(calls, [
      'start',
      'stop',
      'restart',
      'reveal:C:\\Users\\Pilot\\settings.json',
    ], 'system host actions should route through the preload bridge');
  });

  await test('system host store withholds phone URLs while trusted-LAN access is inactive', async () => {
    resetStoreTestContext();

    globalThis.electronAPI = {
      getBackendStatus: async () => ({ status: 'running' }),
      getHttpStatus: async () => ({ status: 'running', port: 8123 }),
      getBackendWsPort: async () => 9199,
      getBackendHttpPort: async () => 8100,
      getNetworkInfo: async () => ({ ips: ['192.168.1.42'], httpPort: 8100, wsPort: 9199 }),
      getSettings: async () => ({ success: true, settings: { remoteAccess: true } }),
      getBackendBootstrap: async () => ({
        ok: true,
        body: { aircraftControlToken: 'fixture-aircraft-token', remoteAccessEnabled: false },
      }),
    };

    const store = useSystemHostStore();
    await store.refresh();

    assert.equal(store.remoteAccessEnabled, false, 'active backend binding should override restart-pending saved settings');
    assert.equal(store.remoteViewerUrl, '', 'inactive LAN access should withhold the viewer URL');
    assert.equal(store.remotePhoneEntryUrl, '', 'inactive LAN access should withhold the QR value');

    for (const bootstrap of [async () => null, async () => { throw new Error('Restarting'); }]) {
      store.remoteAccessEnabled = true;
      globalThis.electronAPI.getBackendBootstrap = bootstrap;
      await store.refresh();
      assert.equal(store.remoteAccessEnabled, null, 'unavailable bootstrap cannot reuse old binding or saved access');
      assert.equal(store.remotePhoneEntryUrl, '', 'unconfirmed active access must withhold the QR during restart');
    }
  });

  await test('system host store shows why the backend stopped until it starts again', async () => {
    resetStoreTestContext();

    let pushStatus = null;
    const stoppedAt = Date.UTC(2026, 11, 14, 0, 31);
    globalThis.electronAPI = {
      getBackendStatus: async () => ({
        status: 'stopped',
        lastExit: { at: stoppedAt, code: 3221225477, signal: null, errorLines: [] },
      }),
      onBackendStatus: (callback) => {
        pushStatus = callback;
        return () => { pushStatus = null; };
      },
    };

    const store = useSystemHostStore();
    await store.refresh();
    assert.match(store.backendUnexpectedStop.summary, /^Stopped unexpectedly at .+, exit code 3221225477 \(0xC0000005\)$/, 'a Windows crash status should read as its hex code');
    assert.deepEqual(store.backendUnexpectedStop.errorLines, [], 'a stop without error output should say so rather than invent lines');

    store.bindBackendStatusEvents();
    pushStatus({ status: 'starting', lastExit: null });
    assert.equal(store.backendUnexpectedStop, null, 'a new launch should clear the previous stop');

    pushStatus({
      status: 'stopped',
      exitCode: 1,
      lastExit: { at: stoppedAt, code: 1, signal: null, errorLines: ['TypeError: boom', '    at tick (~\\app\\simbridge.js:10:5)', 42] },
    });
    assert.match(store.backendUnexpectedStop.summary, /, exit code 1$/);
    assert.deepEqual(store.backendUnexpectedStop.errorLines, ['TypeError: boom', '    at tick (~\\app\\simbridge.js:10:5)'], 'only text lines should be shown');

    pushStatus({ status: 'error', error: 'Backend did not become ready' });
    assert.ok(store.backendUnexpectedStop, 'a later error without exit details should keep the recorded stop');

    pushStatus({ status: 'stopped', lastExit: { at: stoppedAt, code: null, signal: 'SIGTERM', errorLines: [] } });
    assert.match(store.backendUnexpectedStop.summary, /, signal SIGTERM$/);

    pushStatus({ status: 'stopped', exitCode: 0, lastExit: null });
    assert.equal(store.backendUnexpectedStop, null, 'a requested stop should show no unexpected-stop details');

    pushStatus({ status: 'stopped', lastExit: { at: stoppedAt, code: 1, errorLines: ['x'] } });
    pushStatus({ status: 'running' });
    assert.equal(store.backendUnexpectedStop, null, 'a running backend should not show an old stop');
  });

  await test('stability presentation prefers persisted verdicts and safely classifies legacy results', () => {
    assert.equal(
      resolveStabilityVerdict({ verdict: 'stable', score: 42, gateStable: false, gateFailures: ['gear_not_down_at_gate'] }),
      'stable',
      'a persisted verdict should remain authoritative even when legacy fields conflict',
    );
    assert.equal(
      resolveStabilityVerdict({ verdict: 'marginal', gateStable: true, gateFailures: [] }),
      'marginal',
      'all four persisted verdict values should be preserved',
    );
    assert.equal(
      resolveStabilityVerdict({ score: 96, gateStable: false, gateFailures: ['thrust_unstable_after_gate'], breakdown: { thrust_ok: 79 } }),
      'marginal',
      'a 79% throttle-only legacy miss should be marginal',
    );
    assert.equal(
      resolveStabilityVerdict({ score: 94, gateStable: false, gateFailures: ['glidepath_proxy_unstable_after_gate'], breakdown: { glidepath_ok: 56 } }),
      'marginal',
      'a path-rate-proxy-only legacy miss should be marginal',
    );
    assert.equal(
      resolveStabilityVerdict({ score: 84, gateStable: false, gateFailures: ['speed_proxy_unstable_after_gate'], breakdown: { speed_ok: 38 } }),
      'unstable',
      'a substantial direct speed deviation should remain unstable',
    );
    assert.equal(
      resolveStabilityVerdict({ score: 96, gateStable: false, gateFailures: ['gear_not_down_at_gate'] }),
      'unstable',
      'hard configuration failures should remain unstable',
    );
    assert.equal(resolveStabilityVerdict({ score: null, samples: 0, gateFailures: ['insufficient_data'] }), 'no_verdict');
    assert.equal(resolveStabilityVerdict({ score: 91 }), 'no_verdict', 'a score without a strict result should not invent a verdict');

    const explicitPresentation = buildLandingPresentation({
      ultimateStability: { verdict: 'marginal', score: 96, gateStable: false, gateFailures: ['thrust_unstable_after_gate'] },
    });
    assert.equal(explicitPresentation.approachText, 'MARGINAL');
    assert.equal(explicitPresentation.verdict.stability.color, '#f59e0b');
  });

  await test('landing verdicts preserve unavailable scores and use recorded grades as fallback', () => {
    const verdict = buildLandingVerdict({
      touchdownDistance: {
        distanceFt: null,
        score: null,
        lateralOffsetScore: null,
        bounceCount: 0,
        bounceGrade: 'Clean',
        bounceScore: null,
      },
    });
    assert.equal(verdict.touchdown.color, '#888888', 'a bounce-only logbook entry must not show an unavailable TDZ result in red');
    assert.equal(verdict.lateral.color, '#888888', 'an unavailable lateral result must remain neutral');
    assert.equal(verdict.bounce.color, '#00e070', 'a recorded Clean bounce must not become a zero score when its score is missing');

    const zeroScores = buildLandingVerdict({
      touchdownDistance: { score: 0, lateralOffsetScore: 0, bounceScore: 0 },
    });
    for (const axis of ['touchdown', 'lateral', 'bounce']) {
      assert.equal(zeroScores[axis].color, '#ef4444', `${axis} must retain a real zero score`);
    }
  });

  await test('landing debrief helpers avoid mutually exclusive praise and warning chips', () => {
    const unstableGatePayload = {
      vs: -210,
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: { score: 91, samples: 82, gateStable: 'false' },
    };
    const unstableGateReasons = buildDebriefReasons(unstableGatePayload, {
      touchdownDistance: unstableGatePayload.touchdownDistance,
      ultimateStability: unstableGatePayload.ultimateStability,
      limit: 8,
    }).map((reason) => reason.text);
    const unstableGateVerdict = buildLandingVerdict(unstableGatePayload);
    assert.equal(unstableGateVerdict.stability.tone, 'warning', 'gate-flagged high stability should be a warning verdict');
    assert.equal(unstableGateVerdict.stability.color, '#f59e0b', 'gate-flagged high stability should use warning color');
    assert.equal(unstableGateReasons.includes('Marginal approach - advisory check missed'), true, 'a soft strict-gate miss should be surfaced as marginal');
    assert.equal(unstableGateReasons.includes('Stabilized approach'), false, 'gate instability should suppress stabilized approach praise');
    assert.equal(gradeSeverity('Firm'), 1, 'touchdown-grade severity should be case-normalized');

    const profileGradeReasons = buildDebriefReasons({
      vs: -210,
      grade: 'GOOD',
    }, { limit: 8 }).map((reason) => reason.text);
    assert.equal(profileGradeReasons.includes('Good touchdown rate'), true, 'debrief wording should use the resolved profile-aware touchdown-rate grade');
    assert.equal(profileGradeReasons.includes('Smooth touchdown rate'), false, 'a generic vertical-speed band must not rewrite a resolved GOOD grade as smooth');

    const missingGradeReasons = buildDebriefReasons({
      vs: -800,
    }, { limit: 8 }).map((reason) => reason.text);
    assert.equal(missingGradeReasons.some((reason) => /touchdown/i.test(reason)), false, 'the frontend must not invent a touchdown-rate factor when no grade was resolved');

    const legacyExcursionReasons = buildDebriefReasons({
      grade: 'RUNWAY EXCURSION',
      runwayExcursion: true,
    }, { limit: 8 }).map((reason) => reason.text);
    assert.equal(legacyExcursionReasons.includes('Runway excursion'), true, 'legacy excursions remain a separate safety fact');
    assert.equal(legacyExcursionReasons.includes('Runway Excursion touchdown rate'), false, 'an excursion sentinel must not become a touchdown-rate factor');

    const failureOnlyPayload = {
      vs: -210,
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: { score: 91, gateFailures: ['speed_proxy_unstable_after_gate'] },
    };
    const failureOnlyReasons = buildDebriefReasons(failureOnlyPayload, {
      touchdownDistance: failureOnlyPayload.touchdownDistance,
      ultimateStability: failureOnlyPayload.ultimateStability,
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(buildLandingPresentation(failureOnlyPayload).approachVerdict, 'MARGINAL', 'soft failed checks should infer a marginal legacy verdict when the explicit verdict is absent');
    assert.match(buildLandingPresentation(failureOnlyPayload).approachExplanation, /after the 1,000 ft gate/, 'the explanation should describe the full post-gate window');
    assert.equal(failureOnlyReasons.includes('Marginal approach - advisory check missed'), true, 'soft failed checks should surface a marginal approach');
    assert.equal(failureOnlyReasons.includes('Stabilized approach'), false, 'failed checks must suppress stabilized approach praise');

    const cappedPerfect = buildLandingPresentation({
      grade: 'PERFECT',
      touchdownDistance: { distanceFt: 600, grade: 'Outstanding', bounceCount: 1, bounceGrade: 'Single Bounce' },
      ultimateStability: { verdict: 'unstable', score: 84, gateStable: false, gateFailures: ['speed_proxy_unstable_after_gate'] },
    });
    assert.equal(cappedPerfect.touchdownGrade, 'PERFECT', 'the raw touchdown-rate grade should remain factual and explicitly scoped');
    assert.equal(Object.prototype.hasOwnProperty.call(cappedPerfect, 'displayGrade'), false, 'presentation must not expose a hybrid overall grade');
    assert.equal(Object.prototype.hasOwnProperty.call(cappedPerfect, 'perfectCapped'), false, 'peer facts must not cap the touchdown-rate grade');
    assert.equal(cappedPerfect.approachText, 'UNSTABLE', 'the approach verdict should remain independent of the touchdown grade');
    assert.match(cappedPerfect.approachExplanation, /required check failed or there was a big deviation after the 1,000 ft gate/, 'the explanation should cover the full post-gate result');
    assert.equal(cappedPerfect.approachScoreText, 'Approach score 84%', 'the percentage should be labelled as a secondary approach score');
    assert.equal(cappedPerfect.bounceText, '1x', 'the shared presentation should expose the recorded bounce count');
    assert.equal(cappedPerfect.touchdownColor, '#00e070', 'the touchdown grade should keep its own grade color');
    assert.equal(cappedPerfect.verdict.bounce.color, '#f59e0b', 'the recorded bounce should carry its own warning color');

    const verifiedPerfect = buildLandingPresentation({
      grade: 'PERFECT',
      touchdownDistance: { distanceFt: 600, grade: 'Outstanding', bounceCount: 0, bounceGrade: 'Clean' },
      ultimateStability: { score: 96, gateStable: true },
    });
    assert.equal(verifiedPerfect.touchdownGrade, 'PERFECT', 'the touchdown-rate grade should remain available for a verified clean landing');

    const topLevelBounce = buildLandingPresentation({ grade: 'PERFECT', bounceCount: 1, bounceGrade: 'Single Bounce' });
    assert.equal(topLevelBounce.touchdownGrade, 'PERFECT', 'top-level replay bounce facts should not rewrite the touchdown-rate grade');
    assert.equal(topLevelBounce.bounceText, '1x', 'top-level replay bounce facts should remain visible');

    const shortLandingPayload = {
      vs: -210,
      touchdownDistance: {
        distanceFt: 250,
        shortLanding: true,
        tdzAchieved: true,
      },
    };
    const shortLandingReasons = buildDebriefReasons(shortLandingPayload, {
      touchdownDistance: shortLandingPayload.touchdownDistance,
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(buildLandingVerdict(shortLandingPayload).flags.tdzAchieved, false, 'short landing should override explicit TDZ-achieved flags');
    assert.equal(shortLandingReasons.includes('Short of threshold'), true, 'nested short-landing flags should be surfaced');
    assert.equal(shortLandingReasons.includes('First 1,000 ft target'), false, 'short landing should suppress first-1,000-ft praise');
    assert.equal(shortLandingReasons.includes('Inside the touchdown zone'), false, 'short landing should suppress touchdown-zone praise');

    const replayedShortLandingPayload = {
      vs: -210,
      touchdownDistance: {
        distanceFt: -80,
        grade: 'Short Landing',
        tdzAchieved: true,
      },
    };
    const replayedShortLandingReasons = buildDebriefReasons(replayedShortLandingPayload, {
      touchdownDistance: replayedShortLandingPayload.touchdownDistance,
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(buildLandingVerdict(replayedShortLandingPayload).flags.tdzAchieved, false, 'grade-only short landings should override stale TDZ flags');
    assert.equal(replayedShortLandingReasons.includes('Short of threshold'), true, 'grade-only short landings should be surfaced');
    assert.equal(replayedShortLandingReasons.includes('First 1,000 ft target'), false, 'grade-only short landings should suppress first-1,000-ft praise');
    assert.equal(replayedShortLandingReasons.includes('Inside the touchdown zone'), false, 'grade-only short landings should suppress touchdown-zone praise');

    const shortLandingVerdict = buildLandingVerdict({
      grade: 'GOOD',
      touchdownDistance: {
        distanceFt: -80,
        grade: 'Good',
        score: 100,
        tdzAchieved: true,
      },
    });
    assert.equal(Object.prototype.hasOwnProperty.call(shortLandingVerdict, 'headline'), false, 'the verdict must not synthesize an overall landing grade');
    assert.equal(shortLandingVerdict.touchdown.color, '#ef4444', 'short landing touchdown verdict should stay danger-colored even with a stale green TDZ score');
    assert.equal(shortLandingVerdict.flags.tdzAchieved, false, 'short landing verdict should suppress stale TDZ achieved flags');

    const longLandingVerdict = buildLandingVerdict({
      touchdownDistance: {
        distanceFt: 1300,
        grade: 'Long Landing',
      },
    });
    assert.equal(longLandingVerdict.touchdown.grade, 'Long Landing', 'the TDZ grade should remain on its own axis');
    assert.equal(longLandingVerdict.touchdown.severity, 2, 'the TDZ axis should retain long-landing severity');

    const nullStabilityVerdict = buildLandingVerdict({
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: { score: null },
    });
    assert.equal(nullStabilityVerdict.stability.score, null, 'null stability score should remain missing, not coerce to zero');
    assert.equal(nullStabilityVerdict.stability.color, '#888888', 'missing stability should keep muted verdict color');

    const stringTdzPayload = {
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        grade: 'Good',
        tdzAchieved: 'false',
      },
    };
    assert.equal(buildLandingVerdict(stringTdzPayload).flags.tdzAchieved, false, 'string false TDZ flags should not become truthy');

    const legacyNormalTdzPayload = {
      touchdownDistance: { distanceFt: 2000, grade: 'Good' },
    };
    assert.equal(
      buildLandingVerdict(legacyNormalTdzPayload).flags.tdzAchieved,
      true,
      'legacy landings inside the 3,000 ft zone with unknown runway length should remain achieved',
    );
    assert.equal(
      buildLandingVerdict({
        touchdownDistance: { distanceFt: 2000, grade: 'Good', tdzAchieved: false },
      }).flags.tdzAchieved,
      false,
      'an explicit backend TDZ result should override the legacy distance fallback',
    );

    const lateFormalTdzVerdict = buildLandingVerdict({
      touchdownDistance: { distanceFt: 2966, grade: 'Acceptable', tdzAchieved: true },
    });
    assert.equal(lateFormalTdzVerdict.flags.tdzAchieved, true, '2,966 ft should remain inside the 3,000 ft zone');
    assert.equal(
      buildLandingVerdict({ touchdownDistance: { distanceFt: 2500, grade: 'Long Landing', runwayLengthFt: 6000, tdzEndFt: 2000 } }).flags.tdzAchieved,
      false,
      'a recorded zone end decides the zone for graded landings without an explicit flag',
    );
    assert.equal(
      buildLandingVerdict({ touchdownDistance: { distanceFt: 2500, grade: 'Good', runwayLengthFt: 6000 } }).flags.tdzAchieved,
      true,
      'legacy landings without a recorded zone end were graded against a fixed 3,000 ft zone and read back that way',
    );
    const overrunVerdict = buildLandingVerdict({
      touchdownDistance: {
        distanceFt: 900,
        runwayLengthFt: 800,
        score: 0,
        grade: 'Dangerous',
        zone: 'Past Runway End',
        tdzAchieved: true,
      },
    });
    assert.equal(overrunVerdict.flags.tdzAchieved, false, 'an overrun must override a stale explicit TDZ flag');
    assert.equal(overrunVerdict.touchdown.color, '#ef4444', 'an overrun must retain the danger color');

    const inferredOverrunVerdict = buildLandingVerdict({
      touchdownDistance: {
        distanceFt: 900,
        runwayLengthFt: 800,
        score: 0,
        grade: 'Dangerous',
        tdzAchieved: true,
      },
    });
    assert.equal(inferredOverrunVerdict.flags.tdzAchieved, false, 'runway length must identify an overrun when zone is absent');
    assert.equal(inferredOverrunVerdict.touchdown.color, '#ef4444', 'an inferred overrun must retain the danger color');
    const lateFormalTdzReasons = buildDebriefReasons({
      touchdownDistance: { distanceFt: 2966, grade: 'Acceptable', tdzAchieved: true },
    }, {
      touchdownDistance: { distanceFt: 2966, grade: 'Acceptable', tdzAchieved: true },
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(lateFormalTdzReasons.includes('First 1,000 ft target'), false, 'late formal-TDZ landings should not receive first-1,000-ft praise');
    assert.equal(lateFormalTdzReasons.includes('Late in the touchdown zone'), true, 'a late touchdown inside the zone should be a caution, not praise');
    assert.equal(lateFormalTdzVerdict.touchdown.color, '#f59e0b', 'a late touchdown inside the zone must not be painted green');

    const excursionVerdict = buildLandingVerdict({
      grade: 'GOOD',
      runwayExcursion: 1,
      touchdownDistance: { distanceFt: 600, grade: 'Good' },
    });
    assert.equal(excursionVerdict.flags.runwayExcursion, true, 'runway excursion should remain a separate safety fact');
    assert.equal(excursionVerdict.touchdown.color, '#ef4444', 'runway excursion should retain danger styling without becoming an overall grade');

    const rolloutReasons = buildDebriefReasons({
      vs: -210,
      rolloutAnalysis: { assessment: 'caution' },
      touchdownDistance: { distanceFt: 600, grade: 'Good' },
    }, {
      touchdownDistance: { distanceFt: 600, grade: 'Good' },
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(
      rolloutReasons.includes('Rollout control caution'),
      true,
      'debrief factors should surface rollout control separately from approach stability',
    );

    const repeatedBouncePayload = {
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        bounceCount: 3,
        bounceGrade: 'Repeated Bounces',
      },
    };
    const repeatedBounceReasons = buildDebriefReasons(repeatedBouncePayload, {
      touchdownDistance: repeatedBouncePayload.touchdownDistance,
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(repeatedBounceReasons.includes('Repeated bounces'), true, 'three bounces should use the backend repeated-bounces label');
    assert.equal(repeatedBounceReasons.some((reason) => reason.startsWith('Porpoise')), false, 'three bounces should not be labeled porpoise');

    const porpoiseReasons = buildDebriefReasons({
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        bounceCount: 0,
        bounceGrade: 'Porpoise',
      },
    }, {
      touchdownDistance: {
        distanceFt: 600,
        bounceCount: 0,
        bounceGrade: 'Porpoise',
      },
      limit: 8,
    }).map((reason) => reason.text);
    assert.equal(porpoiseReasons.includes('Porpoise (4x bounces)'), true, 'porpoise grade should imply a non-clean bounce count');
    assert.equal(
      buildLandingVerdict({ touchdownDistance: { distanceFt: 600, bounceCount: 0, bounceGrade: 'Porpoise' } }).bounce.severity,
      3,
      'porpoise verdict should be severe even when replay payloads have a zero bounce count',
    );
  });

  await test('timeline takeoff detail spells out recorded flags without object placeholders', () => {
    const detail = buildTimelineEventDetailState({ type: 'marker', markerType: 'takeoff', timestampMs: 1,
      context: { runway_use_grade: 'Outstanding', assessment: 'critical', flags: [
        { code: 'runway_excursion', severity: 'critical', label: 'Runway excursion during the takeoff roll' },
      ] } });
    const rows = detail.metricSections.flatMap((section) => section.rows);
    assert.equal(rows.find((row) => row.key === 'flags').value, 'critical: Runway excursion during the takeoff roll');
    assert.ok(!JSON.stringify(detail).includes('[object Object]'));
  });

  await test('timeline landing rows lead with gate verdicts and retain bounce-only facts', () => {
    const row = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'Good',
      runway: { airport_icao: 'YSSY', runway_id: '34L' },
      touchdownDistance: { distanceFt: 500, grade: 'Good' },
      ultimateStability: { verdict: 'unstable', score: 91, gateStable: 'false' },
    }, 0, 1000);
    const stabilityBadge = row.badges.find((badge) => badge.text === 'APP UNSTABLE');
    assert.ok(stabilityBadge, 'timeline row should expose the unstable approach verdict independently');
    assert.equal(stabilityBadge.toneClass, 'negative', 'an unstable verdict should retain a prominent danger tone');
    assert.match(row.subtitle, /Approach score 91%/, 'timeline row should retain the percentage as a labelled secondary score');

    const stableRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'Good',
      runway: { airport_icao: 'YSSY', runway_id: '34L' },
      touchdownDistance: { distanceFt: 500, grade: 'Good' },
      ultimateStability: { score: 91, gateStable: true },
    }, 0, 1000);
    const stableBadge = stableRow.badges.find((badge) => badge.text === 'APP STABLE');
    assert.equal(stableBadge?.toneClass, 'positive', 'stable high-score approaches should keep positive timeline tone');

    const marginalRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'Good',
      ultimateStability: {
        score: 96,
        gateStable: false,
        gateFailures: ['thrust_unstable_after_gate'],
        breakdown: { thrust_ok: 79 },
      },
    }, 0, 1000);
    assert.equal(
      marginalRow.badges.find((badge) => badge.text === 'APP MARGINAL')?.toneClass,
      'warning',
      'soft/proxy misses should render as an amber marginal Timeline badge',
    );

    const gateOnlyRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'GOOD',
      ultimateStability: { gateStable: false },
    }, 0, 1000);
    assert.equal(gateOnlyRow.badges.some((badge) => badge.text === 'APP MARGINAL'), true, 'a legacy strict-gate miss without hard evidence should render as marginal');

    const scoreOnlyRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'GOOD',
      ultimateStability: { score: 91 },
    }, 0, 1000);
    assert.match(scoreOnlyRow.subtitle, /Approach score 91%/, 'score-only events should label the percentage without inventing a verdict');
    const scoreOnlyApproachBadge = scoreOnlyRow.badges.find((badge) => badge.text === 'APP NO VERDICT');
    assert.ok(scoreOnlyApproachBadge, 'score-only events should explicitly state that no approach verdict is available');
    assert.equal(scoreOnlyApproachBadge.toneClass, '', 'a score-only no-verdict badge should remain neutral');

    const bounceOnlyRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'PERFECT',
      bounceCount: 1,
      bounceGrade: 'Single Bounce',
    }, 0, 1000);
    assert.equal(bounceOnlyRow.badges.some((badge) => badge.text === 'TD RATE PERFECT'), true, 'bounce-only events should keep the explicitly scoped touchdown-rate grade');
    assert.equal(bounceOnlyRow.badges.some((badge) => badge.text === 'BNC 1x'), true, 'bounce-only events should show the bounce as a peer fact');
    assert.equal(bounceOnlyRow.subtitle, '', 'the bounce badge states the count once; the measurement line does not repeat it');

    const excursionRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'GOOD',
      runwayExcursion: 1,
      runway: { airport_icao: 'YSSY', runway_id: '34L' },
      touchdownDistance: { distanceFt: 500, grade: 'Good' },
    }, 0, 1000);
    const excursionBadge = excursionRow.badges.find((badge) => badge.text === 'RUNWAY EXCURSION');
    assert.ok(excursionBadge, 'timeline row should promote runway excursion to the headline badge');
    assert.equal(excursionBadge.toneClass, 'negative', 'runway excursion timeline badge should be negative');

    const rolloutRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'GOOD',
      runway: { airport_icao: 'YSCB', runway_id: '35' },
      touchdownDistance: { distanceFt: 1768, grade: 'Good' },
      rolloutAnalysis: { assessment: 'caution' },
    }, 0, 1000);
    assert.ok(
      rolloutRow.badges.some((badge) => badge.text === 'ROLLOUT CAUTION'),
      'timeline landing row should badge a rollout caution separately',
    );

    const measuredRow = buildTimelineEventRowState({
      type: 'landing',
      timestampMs: 2000,
      grade: 'Good',
      ias_kts: 120,
      vs_fpm: -185,
      runway: { airport_icao: 'YBAS', runway_id: '12' },
      touchdownDistance: { distanceFt: 2971, grade: 'Long Landing', lateralOffsetFt: 2, bounceCount: 1, bounceGrade: 'Single Bounce' },
      ultimateStability: { verdict: 'unstable', score: 64, gateStable: false },
      rolloutAnalysis: { assessment: 'normal' },
    }, 0, 1000);
    assert.deepEqual(
      measuredRow.badges.map((badge) => badge.text),
      ['TD RATE GOOD', 'APP UNSTABLE', 'BNC 1x', 'TDZ LONG LANDING', 'ROLLOUT NORMAL'],
      'every grade and verdict should stay on a badge',
    );
    assert.equal(
      measuredRow.subtitle,
      '120 kts · -185 fpm · Approach score 64% · 2971ft TDZ · CL',
      'the line under the badges should list measurements only, without repeating a badge',
    );
  });

  await test('timeline violation summary clusters overlapping rule triggers into physical moments', () => {
    const events = [
      {
        type: 'violation_start',
        ruleId: 'high_sink_rate',
        timestampMs: 1000,
        context: { duration_ms: 5000 },
      },
      {
        type: 'violation_start',
        ruleId: 'below_glidepath',
        timestampMs: 2000,
      },
      {
        type: 'violation_end',
        ruleId: 'below_glidepath',
        timestampMs: 5000,
      },
      {
        type: 'violation_end',
        ruleId: 'high_sink_rate',
        timestampMs: 6000,
      },
      {
        type: 'violation_start',
        ruleId: 'BANK_ANGLE',
        timestampMs: 10000,
      },
      {
        type: 'violation_end',
        ruleId: 'BANK_ANGLE',
        timestampMs: 12000,
      },
    ];
    assert.equal(countViolationMoments(events), 2, 'overlapping rule intervals should count as one physical moment');

    const timeline = {
      events,
      eventCount: events.length,
      durationMs: 12000,
    };
    const summary = buildTimelineSummaryState(timeline, events);
    assert.equal(
      summary.violationCountText,
      '2 moments (3 triggers)',
      'summary should distinguish physical moments from raw rule triggers',
    );
  });

  await test('high-sink timeline rows expose final peak and duration', () => {
    const row = buildTimelineEventRowState({
      type: 'violation_start',
      ruleId: 'high_sink_rate',
      severity: 'caution',
      timestampMs: 1000,
      context: {
        peak_sink_rate_fpm: -1356.9,
        duration_ms: 6567,
      },
    }, 0, 0);

    assert.match(row.subtitle, /peak -1357 fpm/, 'high-sink row should show the episode peak');
    assert.match(row.subtitle, /6\.6s/, 'high-sink row should show the episode duration');
  });

  await test('timeline rows show persisted simulator clocks only on the first and last dots', () => {
    const rows = buildTimelineEventRows([
      {
        type: 'phase_start',
        timestampMs: 1000,
        newPhase: 'TAXI',
        simDateTimeLocal: '2026-07-31T14:48:05',
        simDateTimeUtc: '2026-07-31T13:48:05Z',
      },
      {
        type: 'phase_start',
        timestampMs: 2000,
        newPhase: 'CRUISE',
        simDateTimeLocal: '2026-07-31T15:30:00',
        simDateTimeUtc: '2026-07-31T14:30:00Z',
      },
      {
        type: 'phase_start',
        timestampMs: 3000,
        newPhase: 'PARKED',
        simDateTimeLocal: '2026-07-31T16:13:29',
        simDateTimeUtc: '2026-07-31T15:13:29Z',
      },
    ], { startMs: 1000 });

    assert.equal(rows[0].showEndpointDateTime, true);
    assert.equal(rows[0].localDateTimeText, '2026-07-31 14:48');
    assert.equal(rows[0].utcDateTimeText, '2026-07-31 13:48');
    assert.equal(rows[1].showEndpointDateTime, false, 'middle dots should remain compact');
    assert.equal(rows[2].showEndpointDateTime, true);
    assert.equal(rows[2].localDateTimeText, '2026-07-31 16:13');
    assert.equal(rows[2].utcDateTimeText, '2026-07-31 15:13');
  });

  await test('timeline rows show a simulator clock without a year when the recording has none', () => {
    const rows = buildTimelineEventRows([
      { type: 'phase_start', timestampMs: 1000, newPhase: 'TAXI', simDateTimeLocal: '2026-01-05T09:07:00', simDateTimeUtc: '2026-01-04T22:07:00Z' },
      { type: 'phase_start', timestampMs: 2000, newPhase: 'PARKED', simDateTimeLocal: '2026-01-05T10:15:00', simDateTimeUtc: '2026-01-04T23:15:00Z' },
    ], { startMs: 1000, rowOptions: { simDateHasYear: false } });

    assert.equal(rows[0].localDateTimeText, '5 Jan 09:07');
    assert.equal(rows[0].utcDateTimeText, '4 Jan 22:07');
    assert.equal(rows[1].localDateTimeText, '5 Jan 10:15');
  });

  await test('path-rate proxy timeline labels avoid positional glidepath claims', () => {
    const startRow = buildTimelineEventRowState({
      type: 'violation_start',
      ruleId: 'below_glidepath',
      severity: 'caution',
      timestampMs: 1000,
    }, 0, 0);
    const endRow = buildTimelineEventRowState({
      type: 'violation_end',
      ruleId: 'below_glidepath',
      timestampMs: 2000,
    }, 1, 0);
    const detail = buildTimelineEventDetailState({
      type: 'violation_start',
      ruleId: 'below_glidepath',
      timestampMs: 1000,
    });

    assert.equal(startRow.title, 'Path rate too steep');
    assert.equal(endRow.title, 'Path rate recovered');
    assert.equal(detail.title, 'Path rate too steep');
  });

  await test('timeline automation rows expose labels, confidence, and no score detail', () => {
    const row = buildTimelineEventRowState({
      type: 'automation_event',
      timestampMs: 2500,
      eventType: 'ap_disengaged',
      label: 'AP disconnected',
      summary: 'On -> Off - RA 420 ft - phase APPROACH',
      confidence: 'simconnect',
      raFt: 420,
      context: {
        field: 'apMaster',
        previous: true,
        current: false,
        confidence: 'simconnect',
        ra_ft: 420,
      },
    }, 0, 1000);

    assert.equal(row.type, 'automation', 'automation events should use the automation timeline lane');
    assert.equal(row.title, 'AP disconnected', 'automation row should use the supplied label');
    assert.equal(row.subtitle, 'On -> Off - RA 420 ft - phase APPROACH', 'automation row should show the generated summary');
    assert.ok(row.badges.some((badge) => badge.text === 'Sim'), 'automation row should expose confidence');
    assert.ok(row.badges.some((badge) => badge.text === '420ft RA'), 'AP disconnect rows should badge radio altitude');

    const profileRow = buildTimelineEventRowState({
      type: 'automation_event',
      timestampMs: 3000,
      eventType: 'lateral_mode_changed',
      label: 'Lateral mode changed',
      summary: 'HDG -> LNAV - phase CLIMB',
      confidence: 'profile-confirmed',
      context: { confidence: 'profile-confirmed' },
    }, 0, 1000);
    assert.ok(profileRow.badges.some((badge) => badge.text === 'Profile data'), 'profile-backed automation rows should label telemetry provenance clearly');

    const detail = buildTimelineEventDetailState({
      type: 'automation_event',
      eventType: 'ap_disengaged',
      label: 'AP disconnected',
      context: { confidence: 'simconnect', ra_ft: 420 },
    });
    assert.equal(detail.type, 'Automation', 'automation detail should use the Automation type label');
    assert.equal(detail.title, 'AP disconnected', 'automation detail should use the supplied label');
    assert.equal(Object.prototype.hasOwnProperty.call(detail, 'scoreVisible'), false, 'timeline detail state should not carry unused score-impact display flags');
  });

  await test('older timelines hide retired flight guidance while preserving automation, scores and event selection', () => {
    const saved = {
      aircraftProfileId: 'pmdg-777', eventCount: 3, worstMoment: { index: 1 },
      events: [
        { type: 'flight_guidance_event', timestampMs: 1000, label: 'LOC selected' },
        { type: 'violation_start', timestampMs: 5000, id: 'alert' },
        { type: 'automation_event', timestampMs: 8000, eventType: 'ap_disengaged' },
      ],
    };
    const view = normalizeTimelineForUI(saved);
    assert.deepEqual(view.events, saved.events.slice(1));
    assert.equal(view.eventCount, 2);
    assert.equal(view.worstMoment.index, 0);
    assert.equal(saved.events.length, 3);
    assert.equal(saved.worstMoment.index, 1);
    const automation = view.events[1];
    assert.equal(eventCategory(automation), 'automation');
    assert.equal(eventPassesMapFilter(automation, { automation: true }), true);
    assert.ok(getTimelineEventMarkerVisual(automation).glyph);
  });

  await test('timeline flap rows show direction, detents, and profile provenance', () => {
    const event = {
      type: 'configuration_event',
      timestampMs: 2500,
      eventType: 'flaps_changed',
      label: 'Flaps extended to 1+F',
      summary: 'UP -> 1+F',
      confidence: 'profile-confirmed',
      context: {
        previous_flaps: 'UP',
        current_flaps: '1+F',
        confidence: 'profile-confirmed',
      },
    };
    const row = buildTimelineEventRowState(event, 0, 1000);

    assert.equal(row.type, 'marker', 'flap changes should use the configuration marker lane');
    assert.equal(row.title, 'Flaps extended to 1+F', 'flap row should show its direction and new detent');
    assert.equal(row.subtitle, 'UP -> 1+F', 'flap row should show the detent transition');
    assert.ok(row.badges.some((badge) => badge.text === 'Profile data'), 'flap row should expose profile provenance');

    const detail = buildTimelineEventDetailState(event);
    assert.equal(detail.type, 'Configuration', 'flap detail should use the Configuration type label');
    assert.equal(detail.title, 'Flaps extended to 1+F', 'flap detail should keep the event label');
  });

  await test('timeline landing details keep severe touchdown geometry visually severe', () => {
    const shortSections = buildLandingDetailSections({
      type: 'landing',
      touchdownDistance: {
        distanceFt: -80,
        grade: 'Short Landing',
        score: 0,
      },
    });
    const shortTouchdownSection = shortSections.find((section) => section.key === 'touchdown-zone-analysis');
    const shortGradeRow = shortTouchdownSection?.rows.find((row) => row.key === 'grade');
    assert.ok(shortGradeRow, 'short landing detail should include a TDZ grade row');
    assert.match(shortGradeRow.valueClass, /text-red-400/, 'short landing detail grade should be red');

    const excursionSections = buildLandingDetailSections({
      type: 'landing',
      runwayExcursion: 'true',
      touchdownDistance: {
        distanceFt: 650,
        grade: 'Good',
        score: 95,
      },
    });
    const excursionTouchdownSection = excursionSections.find((section) => section.key === 'touchdown-zone-analysis');
    const excursionGradeRow = excursionTouchdownSection?.rows.find((row) => row.key === 'grade');
    const excursionRow = excursionTouchdownSection?.rows.find((row) => row.key === 'runway-excursion');
    assert.match(excursionGradeRow?.valueClass || '', /text-red-400/, 'runway excursion should override optimistic TDZ grade tone');
    assert.equal(excursionRow?.value, 'Yes', 'runway excursion should be visible in landing detail rows');
    assert.match(excursionRow?.valueClass || '', /text-red-400/, 'runway excursion detail row should be red');

    const bounceOnlySections = buildLandingDetailSections({
      type: 'landing',
      grade: 'PERFECT',
      bounceCount: 1,
      bounceGrade: 'Single Bounce',
    });
    const bounceOnlySnapshot = bounceOnlySections.find((section) => section.key === 'landing-snapshot');
    assert.equal(bounceOnlySnapshot?.rows.find((row) => row.key === 'touchdown-grade')?.value, 'PERFECT', 'bounce-only detail should keep the explicitly labelled touchdown grade');
    assert.match(bounceOnlySnapshot?.rows.find((row) => row.key === 'bounce')?.value || '', /^1x/, 'bounce-only detail should expose top-level bounce facts');

    const partialTouchdownSections = buildLandingDetailSections({
      type: 'landing',
      grade: 'GOOD',
      runway: { length_ft: 10000 },
      touchdownDistance: {
        distanceFt: null,
        grade: null,
        score: null,
        lateralOffsetFt: null,
        bounceCount: 1,
        bounceGrade: 'Single Bounce',
      },
    });
    const partialTouchdownSnapshot = partialTouchdownSections.find((section) => section.key === 'landing-snapshot');
    assert.match(partialTouchdownSnapshot?.rows.find((row) => row.key === 'bounce')?.value || '', /^1x/, 'partial TDZ data should retain a real bounce fact');
    assert.equal(partialTouchdownSections.some((section) => section.key === 'touchdown-zone-analysis'), false, 'bounce-only TDZ objects should not fabricate a geometry section');
    assert.doesNotMatch(JSON.stringify(partialTouchdownSections), /NaN|undefined|0% down runway/, 'missing TDZ geometry should not render coerced or invalid values');

    const excursionOnlySections = buildLandingDetailSections({
      type: 'landing',
      grade: 'GOOD',
      runwayExcursion: true,
      touchdownDistance: { bounceCount: 0, bounceGrade: 'Clean' },
    });
    const excursionOnlyTdz = excursionOnlySections.find((section) => section.key === 'touchdown-zone-analysis');
    assert.equal(excursionOnlyTdz?.rows.find((row) => row.key === 'runway-excursion')?.value, 'Yes', 'an excursion should remain visible even when TDZ geometry is unavailable');
    assert.doesNotMatch(JSON.stringify(excursionOnlySections), /NaN|undefined/, 'excursion-only data should not emit invalid geometry text');

    const scoreOnlySections = buildLandingDetailSections({
      type: 'landing',
      grade: 'GOOD',
      ultimateStability: { score: 91 },
    });
    const scoreOnlySnapshot = scoreOnlySections.find((section) => section.key === 'landing-snapshot');
    const scoreOnlyApproach = scoreOnlySnapshot?.rows.find((row) => row.key === 'approach-verdict');
    assert.equal(scoreOnlyApproach?.value, 'NO VERDICT', 'landing detail should not silently omit a missing approach verdict');
    assert.match(scoreOnlyApproach?.valueClass || '', /text-gray-400/, 'a missing approach verdict should remain visually neutral');

    const marginalSections = buildLandingDetailSections({
      type: 'landing',
      ultimateStability: {
        score: 96,
        gateStable: false,
        gateFailures: ['thrust_unstable_after_gate'],
        breakdown: { thrust_ok: 79, speed_ok: 87 },
        scoringContext: { criteria: { gateRaFt: 1200, passPct: 80 } },
      },
    });
    const marginalSnapshot = marginalSections.find((section) => section.key === 'landing-snapshot');
    const stabilitySection = marginalSections.find((section) => section.key === 'retrospective-stability');
    assert.equal(marginalSnapshot?.rows.find((row) => row.key === 'approach-verdict')?.value, 'MARGINAL');
    assert.match(marginalSnapshot?.rows.find((row) => row.key === 'approach-verdict')?.valueClass || '', /text-amber-400/);
    assert.match(stabilitySection?.rows.find((row) => row.key === 'thrust_ok')?.valueClass || '', /text-amber-400/, '60-79% metrics should be amber');
    assert.match(stabilitySection?.rows.find((row) => row.key === 'speed_ok')?.valueClass || '', /text-green-400/, '80% and higher metrics should pass visually');
    assert.match(stabilitySection?.noteText || '', /Only advisory checks fell below 80% after the 1,200 ft gate/, 'Timeline detail should explain the recorded threshold and gate');

    const substantialSections = buildLandingDetailSections({
      type: 'landing',
      ultimateStability: {
        score: 84,
        gateStable: false,
        gateFailures: ['speed_proxy_unstable_after_gate'],
        breakdown: { speed_ok: 38 },
      },
    });
    const substantialSnapshot = substantialSections.find((section) => section.key === 'landing-snapshot');
    const substantialStability = substantialSections.find((section) => section.key === 'retrospective-stability');
    assert.equal(substantialSnapshot?.rows.find((row) => row.key === 'approach-verdict')?.value, 'UNSTABLE');
    assert.match(substantialSnapshot?.rows.find((row) => row.key === 'approach-verdict')?.valueClass || '', /text-red-400/);
    assert.match(substantialStability?.rows.find((row) => row.key === 'speed_ok')?.valueClass || '', /text-red-400/, 'below-60% direct metrics should be red');

    const rolloutSections = buildLandingDetailSections({
      type: 'landing',
      bank_deg: -0.3,
      rolloutAnalysis: {
        assessment: 'caution',
        sampleCount: 5,
        durationMs: 2000,
        maxBankDeg: 3.3,
        maxBankAtGsKts: 131,
        maxBankRateDegS: 4.6,
        maxHeadingDeviationDeg: 14.6,
        maxHeadingDeviationSide: 'right',
        minRunwayEdgeMarginFt: 45.3,
        conservativeRunwayEdgeMarginFt: 27,
        lateralDataQuality: 'low',
        lateralUncertaintyFt: 18.2,
        flags: [{ code: 'rollout_bank', label: 'Noticeable bank during rollout' }],
      },
    });
    const snapshotSection = rolloutSections.find((section) => section.key === 'landing-snapshot');
    assert.equal(
      snapshotSection?.rows.find((row) => row.key === 'bank')?.value,
      '-0.3 deg',
      'landing snapshot should show touchdown bank',
    );
    const rolloutSection = rolloutSections.find((section) => section.key === 'rollout-analysis');
    assert.ok(rolloutSection, 'landing detail should include a separate rollout analysis section');
    assert.equal(
      rolloutSection.rows.find((row) => row.key === 'max-bank')?.value,
      '3.3 deg at 131 kts',
      'rollout detail should show peak ground-roll bank and speed',
    );
    assert.equal(
      rolloutSection.rows.find((row) => row.key === 'edge-margin')?.value,
      '27 ft (aircraft reference point)',
      'rollout detail should show conservative edge margin when precision uncertainty is known',
    );
    assert.match(rolloutSection.noteText, /Separate from the approach stability score/, 'rollout detail should explain scoring separation');
    assert.match(rolloutSection.noteText, /low precision/, 'legacy coordinate uncertainty should be disclosed');
  });

  await test('shared browser environment helpers normalize storage and media-query access', () => {
    resetStoreTestContext();
    const storage = createStorage({ invalidJson: '{"broken":' });

    assert.equal(readStorageValue('missing', { storage, fallback: 'fallback' }), 'fallback', 'missing storage values should use the provided fallback');
    assert.equal(writeStorageValue('theme', 'web3-light', { storage }), true, 'writeStorageValue should report successful writes');
    assert.equal(storage.getItem('theme'), 'web3-light', 'writeStorageValue should persist plain string values');

    assert.equal(writeStorageJson('plan', { route: 'YSSY-KJFK' }, { storage }), true, 'writeStorageJson should report successful writes');
    assert.deepEqual(readStorageJson('plan', { storage }), { route: 'YSSY-KJFK' }, 'readStorageJson should parse previously persisted JSON');
    assert.equal(readStorageJson('invalidJson', { storage, fallback: null }), null, 'readStorageJson should tolerate invalid JSON content');

    assert.equal(removeStorageValue('plan', { storage }), true, 'removeStorageValue should report successful removals');
    assert.equal(storage.getItem('plan'), null, 'removeStorageValue should delete the persisted key');

    assert.equal(
      matchesMedia('(max-width: 640px)', {
        windowRef: { matchMedia(query) { return { matches: query === '(max-width: 640px)' }; } },
      }),
      true,
      'matchesMedia should delegate through the provided window reference',
    );
    assert.equal(matchesMedia('(prefers-reduced-motion: reduce)', { windowRef: {} }), false, 'matchesMedia should fall back safely when no browser API is available');
  });

  console.log('--- tabs store ---\n');
  await test('tabs store normalizes aliases, respects leave guards, and tracks transitions', () => {
    resetStoreTestContext();
    const tabs = useTabsStore();
    assert.equal(tabs.activeTabId, 'livemap', 'Map should be the first-render tab');

    tabs.toggleMoreSheet();
    assert.equal(tabs.moreSheetOpen, true, 'more sheet should open');

    const unregister = tabs.registerBeforeChangeGuard((from, to) => {
      assert.equal(from, 'livemap', 'guard should see current tab');
      return to !== 'settings';
    });

    assert.equal(tabs.requestTabChange('settings', { direction: 'forward' }), false, 'guard should block settings transition');
    assert.equal(tabs.activeTabId, 'livemap', 'blocked transition should keep the active tab');
    assert.equal(tabs.moreSheetOpen, true, 'blocked transition should not close the more sheet');

    unregister();
    assert.equal(tabs.requestTabChange('systems', { direction: 'forward' }), true, 'alias transition should pass');
    assert.equal(tabs.activeTabId, 'system', '"systems" should normalize to "system"');
    assert.equal(tabs.moreSheetOpen, false, 'successful transition should close the more sheet');
    assert.equal(tabs.takeLastTransitionDirection(), 'forward', 'transition direction should be captured once');
    assert.equal(tabs.takeLastTransitionDirection(), null, 'transition direction should clear after read');

    tabs.setActiveTab('profiles');
    assert.equal(tabs.activeTabId, 'settings', 'legacy Profiles deep links should migrate to advanced Settings');

    tabs.setActiveTab('flight');
    assert.equal(tabs.isMoreTabActive, false, 'Overview belongs to the visible Flight destination');
    assert.equal(tabs.tabSectionClass('flight').active, true, 'tab section classes should mark the active tab');
    assert.equal(tabs.tabSectionClass('livemap').active, false, 'tab section classes should leave inactive tabs hidden');

    tabs.setActiveTab('unknown-tab');
    assert.equal(tabs.activeTabId, 'livemap', 'invalid tab ids should fall back to Map');
    assert.equal(tabs.tabSectionClass('livemap').active, true, 'invalid tab fallback should keep Map visible');

    tabs.beginSectionTransition('settings', 'left');
    assert.equal(tabs.tabSectionClass('settings')['swipe-enter-left'], true, 'transition classes should be state-driven');
    tabs.clearSectionTransition('settings');
    assert.equal(tabs.tabSectionClass('settings')['swipe-enter-left'], false, 'transition classes should clear by tab');

    tabs.showPullRefreshPrompt(false);
    assert.equal(tabs.pullRefreshVisible, true, 'pull-to-refresh prompt should become visible');
    assert.equal(tabs.pullRefreshLabel, 'Pull to reconnect', 'pull-to-refresh prompt should show drag copy');
    tabs.showPullRefreshPrompt(true);
    assert.equal(tabs.pullRefreshLabel, 'Release to reconnect', 'pull-to-refresh prompt should show release copy');
    tabs.startPullRefresh();
    assert.equal(tabs.pullRefreshRefreshing, true, 'pull-to-refresh refreshing state should be tracked');
    assert.equal(tabs.pullRefreshLabel, 'Reconnecting...', 'pull-to-refresh refreshing copy should render from state');
    tabs.clearPullRefresh();
    assert.equal(tabs.pullRefreshVisible, false, 'pull-to-refresh state should clear');
  });

  await test('fixed navigation retains every route and restores Flight views through guards', () => {
    resetStoreTestContext();
    const tabs = useTabsStore();
    const routes = resolveTabs();
    const ids = entries => entries.map(tab => tab.id);
    assert.deepEqual(ids(routes.desktopPrimary), ['livemap', 'flight', 'autopilot', 'dispatch', 'timeline', 'settings', 'system']);
    assert.deepEqual(routes.desktopSecondary, []);
    assert.deepEqual(ids([...routes.mobilePrimary, ...routes.mobileMore]).sort(), ids(routes.desktopPrimary).sort());
    assert.deepEqual(ids(tabs.desktopNavigationPrimaryTabs), ['livemap', 'autopilot', 'dispatch', 'timeline', 'settings', 'system']);
    assert.deepEqual(ids(tabs.mobileNavigationPrimaryTabs), ['livemap', 'autopilot', 'dispatch', 'timeline']);
    assert.deepEqual(ids(tabs.mobileNavigationMoreTabs), ['settings', 'system']);
    const profiles = useProfilesStore();
    profiles.setAuthorizationScope('full-control');
    assert.deepEqual(ids(tabs.desktopPrimaryTabs), ids(resolveTabs(true).desktopPrimary));
    const studioTabs = sharedSettings.PRESET_STUDIO_ENABLED ? ['preset-studio'] : [];
    assert.deepEqual(ids(tabs.desktopNavigationPrimaryTabs), ['livemap', 'autopilot', 'panel-studio', ...studioTabs, 'dispatch', 'timeline', 'settings', 'system']);
    assert.deepEqual(ids(tabs.mobileNavigationMoreTabs), ['panel-studio', 'settings', 'system']);
    tabs.setActiveTab('panel-studio');
    assert.equal(tabs.requestNavigationTabChange('preset-studio'), sharedSettings.PRESET_STUDIO_ENABLED);
    assert.equal(tabs.activeTabId, sharedSettings.PRESET_STUDIO_ENABLED ? 'preset-studio' : 'panel-studio');
    profiles.setAuthorizationScope('aircraft-control');
    for (const group of [tabs.desktopPrimaryTabs, tabs.desktopNavigationPrimaryTabs, tabs.mobileNavigationMoreTabs]) {
      assert(!ids(group).includes('panel-studio'), 'paired browsers keep only live panel access');
      assert(!ids(group).includes('preset-studio'), 'paired browsers cannot edit presets');
    }
    tabs.setActiveTab('settings');
    assert.equal(tabs.requestNavigationTabChange('preset-studio'), false);
    assert.equal(tabs.activeTabId, 'settings', 'a stale shortcut cannot enter the editor');
    assert.equal('setWorkspace' in tabs, false, 'retired workspace selection cannot reorder navigation');
    for (const view of ['livemap', 'flight']) {
      tabs.setActiveTab(view);
      assert.equal(tabs.activeNavigationTabId, 'livemap');
      assert.equal(tabs.isMoreTabActive, false);
      tabs.requestTabChange('autopilot');
      tabs.requestNavigationTabChange('livemap');
      assert.equal(tabs.activeTabId, view, 'Flight returns to the chosen Map/Overview view');
    }
    tabs.setActiveTab('settings');
    const release = tabs.registerBeforeChangeGuard(() => false);
    assert.equal(tabs.requestNavigationTabChange('livemap'), false);
    assert.equal(tabs.activeTabId, 'settings', 'unsaved-edit guards still protect navigation');
    release();
    assert.deepEqual(ids(tabs.mobileNavigationPrimaryTabs), ['livemap', 'autopilot', 'dispatch', 'timeline']);
  });

  await test('support milestone rules never ask early, often, twice, or after an answer', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const start = Date.UTC(2026, 8, 1);
    const {
      SUPPORT_MILESTONES, createSupportRecord, nextSupportMilestone, normalizeSupportRecord,
      supportPromptBlockReason, milestonesUpTo,
    } = supportRules;
    assert.deepEqual([...SUPPORT_MILESTONES], [10, 50, 100, 250, 500], 'five milestones, so five asks at most, ever');

    const fresh = createSupportRecord(start);
    assert.equal(fresh.version, 1, 'new support records retain the v1 storage format');
    assert.equal(supportPromptBlockReason(fresh, { total: 10, now: start + 6 * DAY }), 'too-soon-after-first-seen', 'no ask in the first week');
    assert.equal(supportPromptBlockReason(fresh, { total: 10, now: start + 7 * DAY - 1 }), 'too-soon-after-first-seen', 'the first-week quiet period lasts until its exact boundary');
    assert.equal(supportPromptBlockReason(fresh, { total: 10, now: start + 7 * DAY }), null, 'a reached milestone becomes eligible exactly seven days after first seen');
    assert.equal(supportPromptBlockReason(fresh, { total: 9, now: start + 8 * DAY }), 'no-milestone', 'no ask below the first milestone');
    assert.equal(supportPromptBlockReason(fresh, { total: 10, now: start + 8 * DAY }), null, 'the tenth flight after a week may ask');

    const asked = { ...fresh, lastPromptAt: start + 8 * DAY, milestonesShown: [10] };
    assert.equal(supportPromptBlockReason(asked, { total: 50, now: start + 20 * DAY }), 'too-soon-after-last-prompt', 'a new milestone still waits 30 days after the last ask');
    assert.equal(supportPromptBlockReason(asked, { total: 50, now: asked.lastPromptAt + 30 * DAY - 1 }), 'too-soon-after-last-prompt', 'the next ask remains blocked until the full thirty days have elapsed');
    assert.equal(supportPromptBlockReason(asked, { total: 50, now: asked.lastPromptAt + 30 * DAY }), null, 'a new milestone becomes eligible exactly thirty days after the last ask');
    assert.equal(supportPromptBlockReason(asked, { total: 50, now: start + 40 * DAY }), null, 'after 30 days the next milestone may ask');
    assert.equal(supportPromptBlockReason(asked, { total: 30, now: start + 40 * DAY }), 'no-milestone', 'a milestone already asked about never asks again');
    assert.equal(supportPromptBlockReason({ ...asked, supported: true }, { total: 500, now: start + 400 * DAY }), 'supported', 'a supporter is never asked');
    assert.equal(supportPromptBlockReason({ ...asked, muted: true }, { total: 500, now: start + 400 * DAY }), 'muted', 'do-not-ask is honoured');

    assert.equal(nextSupportMilestone(120, []), 100, 'the highest reached milestone is the one to ask about');
    assert.deepEqual(milestonesUpTo(100), [10, 50, 100], 'lower milestones fold into the ask so an unmuted user is asked once, not three times');
    assert.equal(nextSupportMilestone(120, [10, 50, 100]), null);
    assert.equal(nextSupportMilestone(250, [10, 50, 100]), 250);

    const normalized = normalizeSupportRecord({ firstSeenAt: 'bad', milestonesShown: [10, 7, '50'], supported: 'yes', muted: true }, start);
    assert.equal(normalized.version, 1, 'normalizing a saved support record retains the v1 storage format');
    assert.equal(normalized.firstSeenAt, start, 'a corrupt first-seen falls back to now');
    assert.deepEqual(normalized.milestonesShown, [10, 50], 'only real milestones survive normalization');
    assert.equal(normalized.supported, false, 'supported must be a literal true');
    assert.equal(normalized.muted, true);

  });

  await test('prompts store hands the corner card to one owner at a time', () => {
    resetStoreTestContext();
    const prompts = usePromptsStore();
    assert.equal(prompts.current, null);
    assert.equal(prompts.wasShown('whats-new'), false);
    prompts.request('whats-new');
    prompts.request('support');
    prompts.request('whats-new');
    assert.deepEqual(prompts.queue, ['whats-new', 'support'], 'a repeat request does not queue twice');
    assert.equal(prompts.isCurrent('whats-new'), true);
    assert.equal(prompts.isCurrent('support'), false, 'the second card waits');
    prompts.release('whats-new');
    assert.equal(prompts.current, 'support', 'releasing hands the slot to the next card');
    prompts.release('missing');
    prompts.release('support');
    assert.equal(prompts.current, null);
    assert.equal(prompts.wasShown('whats-new'), true, 'a dismissed card is still remembered for the session');
    assert.deepEqual([...prompts.shown], ['whats-new', 'support']);
  });

  await test('support store records the ask when it shows and honours every way out', () => {
    resetStoreTestContext();
    const DAY = 24 * 60 * 60 * 1000;
    const start = Date.UTC(2026, 8, 1);
    const support = useSupportStore();
    const prompts = usePromptsStore();
    support.hydrate(null, start);
    assert.equal(support.promptsEnabled, true);
    assert.equal(support.considerMilestone({ total: 10, airports: 2, now: start + DAY }), false, 'too soon after install');
    assert.equal(support.considerMilestone({ total: 10, airports: 2, now: start + 8 * DAY }), true, 'milestone ten asks after a week');
    assert.deepEqual(support.prompt, { milestone: 10, total: 10, airports: 2, stage: 'ask' });
    assert.equal(support.promptVisible, true, 'the card holds the prompt slot');
    assert.equal(prompts.current, 'support');
    assert.deepEqual(support.record.milestonesShown, [10], 'showing counts as the ask');
    assert.equal(support.record.lastPromptAt, start + 8 * DAY);
    assert.equal(support.considerMilestone({ total: 50, now: start + 8 * DAY }), false, 'one card at a time');

    support.dismissPrompt();
    assert.equal(support.prompt, null);
    assert.equal(prompts.current, null, 'dismissing releases the slot');
    assert.equal(support.considerMilestone({ total: 50, now: start + 20 * DAY }), false, 'Not now still means quiet for 30 days');
    assert.equal(support.considerMilestone({ total: 50, now: start + 40 * DAY }), true);
    support.coffeeClicked();
    assert.equal(support.prompt.stage, 'thanks', 'clicking the coffee link moves to the thank-you stage');
    support.markSupportedFromPrompt();
    assert.equal(support.supported, true);
    assert.equal(support.prompt, null, 'a supporter is not shown the card');
    assert.equal(support.promptsEnabled, false);
    assert.equal(support.considerMilestone({ total: 500, now: start + 400 * DAY }), false, 'never again after I\'ve supported');
    support.setSupported(false);
    assert.equal(support.considerMilestone({ total: 100, now: start + 400 * DAY }), true, 'undoing in About re-enables the remaining milestones');
    assert.deepEqual(support.record.milestonesShown, [10, 50, 100]);
    support.setMuted(true);
    assert.equal(support.prompt, null, 'muting closes an open card');
    assert.equal(support.considerMilestone({ total: 250, now: start + 800 * DAY }), false, 'muted means never');
    assert.deepEqual(JSON.parse(JSON.stringify(support.serialize())).milestonesShown, [10, 50, 100], 'serialize round-trips through JSON');
  });

  await test('what\'s-new store and decision show highlights once per version and never on first run', () => {
    resetStoreTestContext();
    const whatsNew = useWhatsNewStore();
    const prompts = usePromptsStore();
    assert.equal(resolveWhatsNewDecision({ seenVersion: '', currentVersion: '' }), 'wait');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '', currentVersion: '0.9.9' }), 'first-run');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '0.9.9', currentVersion: '0.9.9' }), 'seen');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '0.9.8', currentVersion: '0.9.9' }), 'show');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '0.9.9', currentVersion: '0.9.8' }), 'seen', 'rollbacks stay quiet');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '0.9.9', currentVersion: '0.10.0' }), 'show', 'version order is numeric');
    assert.equal(resolveWhatsNewDecision({ seenVersion: '1.0.0', currentVersion: '0.99.99' }), 'seen', 'major version takes precedence');
    assert.equal(extractSemver('v0.9.9 Alpha'), '0.9.9');
    assert.equal(extractSemver('--'), '');

    assert.equal(whatsNew.show({ version: '0.9.9', highlights: [] }), false, 'no highlights, no card');
    assert.equal(whatsNew.show({ version: '', highlights: [{ text: 'x' }] }), false, 'no version, no card');
    const shown = whatsNew.show({
      version: '0.9.9',
      releaseNotesUrl: 'https://github.com/yenbuilds/flight-fabric/releases/tag/v0.9.9',
      highlights: [{ label: 'A', text: '1' }, { label: 'B', text: '2' }, { label: 'C', text: '3' }, { label: 'D', text: '4' }, { label: 'E', text: '5' }, { text: '' }],
    });
    assert.equal(shown, true);
    assert.equal(whatsNew.visible, true);
    assert.equal(prompts.current, 'whats-new');
    assert.equal(whatsNew.highlights.length, 4, 'at most four highlights, empty ones dropped');
    whatsNew.dismiss();
    assert.equal(whatsNew.visible, false);
    assert.equal(prompts.current, null);
  });

  console.log('\n--- status store ---\n');
  await test('status store exposes state-driven sim and quick-glance visibility', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    assert.equal(status.quickGlanceVisible, false, 'quick glance should start hidden');
    status.ingestMessage({ type: 'phase', value: 'APPROACH' });
    assert.equal(status.quickGlanceVisible, true, 'approach phase should show quick glance');
    status.ingestMessage({ type: 'phase', value: 'CRUISE' });
    assert.equal(status.quickGlanceVisible, false, 'non-approach phase should hide quick glance');

    status.ingestMessage({
      type: 'simState',
      simconnectConnected: true,
      inMenu: true,
      lifecycleState: 'MENU',
      inFlightContext: false,
    });
    assert.equal(status.simInMenu, true, 'sim menu state should come from simState messages');
    assert.match(status.simLabel, /IN MENU/, 'sim badge label should be derived from store state');
    assert.match(status.simToneClass, /amber/, 'sim menu state should use warning tone classes');

    status.setWebsocket('error');
    assert.equal(status.simConnected, false, 'websocket errors should clear stale sim connection state');
    assert.equal(status.simInMenu, false, 'websocket errors should clear stale menu overlay state');
    assert.equal(status.inFlightContext, false, 'websocket errors should clear stale flight context state');

    status.ingestMessage({
      type: 'simState',
      simconnectConnected: true,
      inMenu: false,
      lifecycleState: 'ACTIVE',
      inFlightContext: true,
    });
    assert.equal(status.simInMenu, false, 'authoritative simState false should clear stale menu overlay state');
    assert.match(status.simLabel, /IN FLIGHT/, 'sim badge label should update after leaving menus');

    status.resetTelemetry('simconnectDisconnected');
    assert.equal(status.simInMenu, false, 'reset should clear sim menu state');
    assert.equal(status.quickGlanceVisible, false, 'reset should clear quick glance visibility');
  });

  await test('offline simulator snapshots hide the last phase in either message order', () => {
    resetStoreTestContext();
    const status = useStatusStore();
    const online = { type: 'simState', simconnectConnected: true, inFlightContext: true };
    const offline = { type: 'simState', simconnectConnected: false, inFlightContext: false };
    status.ingestMessage({ type: 'phase', value: 'CRUISE' });
    assert.equal(status.phaseVisible, false, 'wait for the simulator status in the initial snapshot');
    status.ingestMessage(online);
    assert.equal(status.phaseVisible, true);
    status.ingestMessage(offline);
    assert.equal(status.phaseVisible, false);
    status.ingestMessage({ type: 'phase', value: 'CRUISE' });
    assert.equal(status.phaseVisible, false, 'a state refresh must not restore the previous flight');
    assert.equal(status.phaseLabel, '--');
    status.ingestMessage({ type: 'phase', value: 'APPROACH' });
    assert.equal(status.quickGlanceVisible, false);
    status.ingestMessage(offline);
    status.ingestMessage(online);
    assert.equal(status.phaseVisible, false);
    status.ingestMessage({ type: 'phase', value: 'PARKED' });
    assert.equal(status.phaseLabel, 'PARKED');
    assert.equal(status.phaseVisible, true);
  });

  await test('status store normalizes flat data source messages', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    status.ingestMessage({
      type: 'dataSources',
      primary: {
        type: 'rust-simvars',
        name: 'Rust SimVars',
        connected: true,
        description: 'primary - 138 live',
      },
      secondary: [{
        type: 'lvar-sidecar',
        name: 'LVAR Sidecar',
        connected: false,
      }],
      sources: [
        {
          type: 'rust-simvars',
          name: 'Rust SimVars',
          connected: true,
        },
        {
          type: 'lvar-sidecar',
          name: 'LVAR Sidecar',
          connected: false,
        },
      ],
    });

    assert.equal(status.primarySource.name, 'Rust SimVars', 'primary compatibility field should still be populated');
    assert.equal(status.secondarySources.length, 1, 'secondary compatibility field should still be populated');
    assert.deepEqual(
      status.dataSources.map((source) => source.name),
      ['Rust SimVars', 'LVAR Sidecar'],
      'flat data source list should render all reported sources in order',
    );

    status.ingestMessage({
      type: 'dataSources',
      primary: { type: 'simconnect', name: 'SimConnect', connected: true },
      secondary: [{ type: 'sdk', name: 'SDK Bridge', connected: true }],
    });
    assert.deepEqual(
      status.dataSources.map((source) => source.name),
      ['SimConnect', 'SDK Bridge'],
      'legacy primary/secondary messages should still populate the flat list',
    );

    status.setWebsocket('disconnected');
    assert.equal(status.dataSources.length, 0, 'websocket disconnect should clear stale data source rows');
  });

  await test('status store keeps the running simulator until the backend connection drops', () => {
    resetStoreTestContext();
    const status = useStatusStore();
    status.setWebsocket('ready');
    status.ingestMessage({ type: 'dataSources', simulator: 'xplane', primary: { type: 'xplane', connected: true }, secondary: [] });
    assert.equal(status.runningSimulator, 'xplane');
    status.resetTelemetry('simconnectDisconnected');
    assert.equal(status.runningSimulator, 'xplane', 'a simulator disconnect does not change the backend selection');
    status.ingestMessage({ type: 'dataSources', primary: { type: 'xplane', connected: false }, secondary: [] });
    assert.equal(status.runningSimulator, 'xplane', 'a message without the field keeps the known selection');
    status.ingestMessage({ type: 'dataSources', simulator: 'prepar3d', primary: null, secondary: [] });
    assert.equal(status.runningSimulator, null, 'unknown simulator values are not displayed');
    status.ingestMessage({ type: 'dataSources', simulator: 'msfs', primary: null, secondary: [] });
    status.setWebsocket('disconnected');
    assert.equal(status.runningSimulator, null, 'a restarted backend must report its simulator again');
  });

  await test('status store derives assist indicator categories from telemetry', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    status.ingestMessage({
      type: 'assists',
      data: {
        landingAssist: true,
        takeoffAssist: false,
        aiAntistallActive: true,
        unlimitedFuel: true,
        slewActive: true,
      },
    });

    assert.equal(status.assistsVisible, true, 'assist indicator should show when assist settings are active');
    assert.equal(status.activeAssistCount, 3, 'active assist count should exclude informational anti-stall state');
    assert.deepEqual(
      status.activeAssistCategories.map((category) => category.label),
      ['Piloting', 'Simulator Options'],
      'active assists should be grouped into display categories',
    );
    assert.deepEqual(
      status.activeAssistCategories.flatMap((category) => category.items.map((item) => item.name)),
      ['Landing Assist', 'Unlimited Fuel', 'Slew Mode Active'],
      'active assists should expose display names for Vue',
    );

    status.ingestMessage({
      type: 'assists',
      data: {
        aiAntistallActive: true,
      },
    });
    assert.equal(status.assistsVisible, false, 'informational anti-stall state alone should not show the assist warning');
    assert.equal(status.activeAssistCount, 0, 'informational anti-stall state alone should not count as a display assist');

    status.resetTelemetry('aircraftChanged');
    assert.equal(status.assistsVisible, false, 'telemetry reset should clear active assists');
  });

  await test('status store derives recording indicator state from flight recording messages', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    status.ingestMessage({
      type: 'flightRecording',
      status: 'recording',
      filePath: 'C:/Flights/active-flight.csv',
    });

    assert.equal(status.recordingVisible, true, 'recording status should show the indicator');
    assert.equal(status.recordingFailed, false, 'active recording should not be treated as failed');
    assert.equal(status.recordingBadgeLabel, 'Flight REC', 'active recording should identify flight capture');
    assert.equal(status.recordingTitle, 'Recording flight data', 'active recording should explain what is captured');
    assert.equal(status.recordingDetail, 'C:/Flights/active-flight.csv', 'active recording should show the provided path');
    assert.equal(status.recordingSizeLabel, '', 'older backends do not imply a zero-size recording');
    for (const [sizeBytes, expected] of [[862208, '842 KB'], [1363149, '1.3 MB'], [null, ''], [-1, ''], ['1024', ''], [Infinity, '']]) {
      status.ingestMessage({ type: 'flightRecording', status: 'recording', sizeBytes });
      assert.equal(status.recordingSizeLabel, expected, 'format valid byte counts and suppress unavailable values');
    }

    status.ingestMessage({
      type: 'flightRecording',
      status: 'finalizing',
      fileName: 'active-flight.csv',
    });

    assert.equal(status.recordingVisible, true, 'finalizing status should keep the indicator visible');
    assert.equal(status.recordingFailed, false, 'finalizing should not be treated as failed');
    assert.equal(status.recordingFinalizing, true, 'finalizing status should expose a dedicated flag');
    assert.equal(status.recordingBadgeLabel, 'Saving flight…', 'finalizing should explain the save phase');
    assert.equal(status.recordingTitle, 'Saving flight recording', 'finalizing should explain the save phase');
    assert.equal(status.recordingSizeLabel, '', 'finalizing does not retain a stale active count');
    assert.equal(status.recordingDetail, 'active-flight.csv', 'finalizing should show the file being saved');

    status.ingestMessage({
      type: 'flightRecording',
      status: 'error',
      error: 'Flight recording finalization failed',
    });

    assert.equal(status.recordingVisible, true, 'recording errors should remain visible');
    assert.equal(status.recordingFailed, true, 'recording errors should use failed state');
    assert.equal(status.recordingBadgeLabel, 'Flight recording failed', 'recording errors should warn that recording is unavailable');
    assert.equal(status.recordingDetail, 'Flight recording finalization failed', 'recording error copy should render from state');

    status.ingestMessage({ type: 'flightRecording', status: 'stopped' });
    assert.equal(status.recordingVisible, false, 'stopped recording should hide the indicator');
    assert.equal(status.recording.sizeBytes, null, 'stopped recording clears the previous size');
    assert.equal(status.recordingStartAvailable, false, 'manual start should stay unavailable before simulator telemetry is live');

    status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: false });
    assert.equal(status.recordingStartAvailable, true, 'manual start should be available when simulator telemetry is live and recording is stopped');

    status.ingestMessage({
      type: 'flightRecording',
      status: 'recording',
      filePath: 'C:/Flights/next-flight.csv',
    });
    assert.equal(status.recordingStartAvailable, false, 'manual start should hide while recording is active');
    status.ingestMessage({ type: 'flightTime', elapsedHms: '00:00:13' });
    status.ingestMessage({ type: 'endFlightResult', success: true });
    assert.equal(status.recordingVisible, false, 'successful manual end result should clear stale recording state');
    assert.equal(status.flightTimeLabel, '00:00:00', 'successful manual end result should reset stale flight time');
  });

  await test('status store derives surface badge state from surface messages', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    status.ingestMessage({
      type: 'surface',
      value: {
        onGround: true,
        name: 'GRASS',
        class: 'UNPAVED',
        runwayLike: false,
      },
    });

    assert.equal(status.surfaceVisible, true, 'surface badge should show while on the ground');
    assert.equal(status.surfaceLabel, 'GRASS', 'surface badge should expose the normalized surface name');
    assert.match(status.surfaceToneClass, /amber/, 'unpaved surfaces should use warning tone classes');

    status.ingestMessage({ type: 'surface', value: { onGround: false } });
    assert.equal(status.surfaceVisible, false, 'surface badge should hide when airborne');
  });

  await test('status store derives header flight time and aircraft profile readouts', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    status.ingestMessage({ type: 'flightTime', elapsedHms: '01:23:45' });
    assert.equal(status.flightTimeLabel, '01:23:45', 'flight time should render from flightTime messages');

    status.ingestMessage({
      type: 'aircraftProfile',
      source: 'reconnect',
      matchSource: 'manual-override',
      profile: {
        name: 'Fenix A320 Profile',
        id: 'fenix-a320',
        aircraftTitle: 'Fenix A320 CFM',
      },
      provenance: {
        verificationStatus: 'verified',
        sourceCount: 3,
        lastVerified: '2026-05-01',
      },
    });

    assert.equal(status.aircraftNameLabel, 'Fenix A320 CFM', 'aircraft name should prefer the live sim aircraft title');
    assert.equal(status.aircraftProfile.manualOverride, true, 'reconnect retains the active manual match');
    assert.equal(status.aircraftProfile.profileName, 'Fenix A320 Profile', 'profile name should remain available separately');
    assert.equal(status.aircraftProfileNameLabel, 'Fenix A320 Profile', 'profile name label should expose the matched profile');
    assert.equal(status.aircraftProfileNameVisible, true, 'profile name should be visible when it differs from the live sim title');
    assert.equal(status.profileBadgeLabel, '\u2713', 'verified profiles should expose the verified badge');
    assert.match(status.profileBadgeClass, /emerald/, 'verified profiles should use success tone classes');
    assert.match(status.profileBadgeTitle, /Sources: 3/, 'profile badge title should include source count');

    status.ingestMessage({
      type: 'aircraftProfile',
      source: 'auto-detect',
      profile: {
        name: 'PMDG 737 Profile',
        id: 'pmdg-737',
        aircraftTitle: 'PMDG 737-800',
      },
      provenance: {
        verificationStatus: 'partial',
        sourceCount: 2,
        lastVerified: '2026-07-31',
      },
    });
    assert.equal(status.aircraftProfile.manualOverride, false, 'a fresh automatic match clears the manual label');
    assert.equal(status.profileBadgeLabel, '', 'partial profile verification should not render a header badge');
    assert.equal(status.profileBadgeTitle, '', 'partial profile verification should not render tooltip copy');

    status.ingestMessage({
      type: 'aircraftProfile',
      profile: {
        name: 'Fallback Profile Name',
        id: 'fallback-profile',
        aircraftTitle: 'SimObjects\\Airplanes\\fallback\\aircraft.cfg',
      },
    });
    assert.equal(status.aircraftNameLabel, 'Fallback Profile Name', 'path-like aircraft titles should fall back to profile name');
    assert.equal(status.aircraftProfileNameVisible, true, 'profile correction controls should remain visible when the profile name duplicates the aircraft label');

    status.resetTelemetry('aircraftChanged');
    assert.equal(status.flightTimeLabel, '00:00:00', 'telemetry reset should clear flight time');
    assert.equal(status.aircraftNameLabel, 'Waiting for aircraft', 'an aircraft change should clear the old identity');
    assert.equal(status.aircraftProfileNameVisible, false, 'telemetry reset should hide the profile name label');
    assert.equal(status.profileBadgeLabel, '', 'telemetry reset should clear profile badge');
  });

  await test('status store distinguishes initial generic profiles, waits while the simulator is offline and keeps display identity for reconnects', () => {
    resetStoreTestContext();
    const status = useStatusStore();
    const startup = { type: 'aircraftProfile', profile: { id: 'generic', name: 'Generic', aircraftTitle: '' } };
    status.ingestMessage(startup);
    assert.equal(status.hasIdentifiedAircraft, false);
    assert.equal(status.aircraftNameLabel, 'Waiting for aircraft');
    assert.equal(status.aircraftProfileNameVisible, false);
    status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: true });
    assert.equal(status.hasIdentifiedAircraft, false, 'a simulator connection is not an aircraft identity');
    status.ingestMessage({ type: 'aircraftProfile', profile: { id: 'generic', name: 'Generic', aircraftTitle: 'Cessna 172 Skyhawk' } });
    assert.equal(status.hasIdentifiedAircraft, true);
    assert.equal(status.aircraftNameLabel, 'Cessna 172 Skyhawk');
    assert.equal(status.aircraftProfileNameLabel, 'Standard controls');
    status.resetTelemetry('simconnectDisconnected');
    assert.equal(status.simulatorOffline, true);
    assert.equal(status.hasIdentifiedAircraft, false, 'a disconnected simulator shows no aircraft');
    assert.equal(status.aircraftNameLabel, 'Waiting for aircraft');
    status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: false });
    assert.equal(status.aircraftNameLabel, 'Cessna 172 Skyhawk', 'the same aircraft returns when the simulator reconnects');
    for (const reason of ['simconnectDisconnected', 'wsDisconnected']) {
      status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: false });
      status.resetTelemetry(reason);
      if (reason === 'wsDisconnected') status.setWebsocket('disconnected');
      assert.equal(status.aircraftProfile.profileId, '', 'retained display name must not retain the active profile');
      assert.equal(status.simConnected, false);
      status.ingestMessage(startup);
      if (reason === 'wsDisconnected') status.setWebsocket('ready');
      assert.equal(status.simulatorOffline, reason === 'simconnectDisconnected');
      assert.equal(status.aircraftNameLabel, reason === 'wsDisconnected' ? 'Cessna 172 Skyhawk' : 'Waiting for aircraft',
        'a FlightFabric reconnect keeps the name until the simulator state arrives');
      status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: false });
      assert.equal(status.aircraftNameLabel, 'Cessna 172 Skyhawk', 'an empty startup profile during reconnect must not replace the display identity');
    }
    status.resetTelemetry('aircraftChanged');
    assert.equal(status.hasIdentifiedAircraft, false);
    status.ingestMessage({ type: 'aircraftProfile', profile: { id: 'pmdg-737', name: 'PMDG 737-800', aircraftTitle: 'PMDG 737-800' } });
    assert.equal(status.aircraftNameLabel, 'PMDG 737-800');
    status.resetTelemetry('wsDisconnected');
    assert.equal(status.aircraftNameLabel, 'PMDG 737-800');
    assert.equal(status.aircraftProfileNameVisible, false, 'disconnect clears active matching/provenance details');
  });

  await test('status store exposes footer connection info', () => {
    resetStoreTestContext();
    const status = useStatusStore();

    assert.equal(status.connectionInfoLabel, 'ws://localhost:8099', 'connection info should start with the default URL');
    status.setConnectionInfo('ws://127.0.0.1:8123');
    assert.equal(status.connectionInfoLabel, 'ws://127.0.0.1:8123', 'connection info should render from runtime updates');
  });

  await test('status store delegates manual recording controls through bound runtime actions', () => {
    resetStoreTestContext();
    const status = useStatusStore();
    const requests = [];

    assert.equal(status.requestStartRecordingManual(), false, 'manual start-recording requests should report when no runtime action is bound');
    assert.equal(status.requestEndFlightManual(), false, 'manual end-flight requests should report when no runtime action is bound');

    status.bindHeaderActions({
      onStartRecordingManual() {
        requests.push('start-recording');
        return true;
      },
      onEndFlightManual() {
        requests.push('end-flight');
        return true;
      },
    });
    assert.equal(status.startRecordingActionBound, true, 'binding the manual start-recording action should expose runtime availability');
    assert.equal(status.endFlightActionBound, true, 'binding the manual end-flight action should expose runtime availability');
    assert.equal(status.requestStartRecordingManual(), false, 'manual start-recording requests should not delegate before simulator telemetry is live');
    assert.deepEqual(requests, [], 'unavailable manual start should not invoke the runtime action');

    status.ingestMessage({ type: 'simState', simconnectConnected: true, inMenu: false });
    status.ingestMessage({ type: 'flightRecording', status: 'stopped' });
    assert.equal(status.requestStartRecordingManual(), true, 'manual start-recording requests should delegate through the bound runtime action');
    assert.equal(status.requestEndFlightManual(), true, 'manual end-flight requests should delegate through the bound runtime action');
    assert.deepEqual(requests, ['start-recording', 'end-flight'], 'manual recording controls should invoke each bound runtime action once');

    status.ingestMessage({ type: 'flightRecording', status: 'finalizing' });
    assert.equal(status.requestEndFlightManual(), false, 'saving a recording must block another manual end request');
    assert.equal(requests.length, 2, 'a duplicate end request must not reach the runtime while saving');
    status.ingestMessage({ type: 'flightRecording', status: 'error', error: 'Save failed' });
    assert.equal(status.requestEndFlightManual(), true, 'a failed save must release the finalizing guard');

    status.bindHeaderActions();
    assert.equal(status.startRecordingActionBound, false, 'clearing the manual start-recording action should reset the bound flag');
    assert.equal(status.endFlightActionBound, false, 'clearing the manual end-flight action should reset the bound flag');
  });

  await test('status store exposes system banner state and dismissal', () => {
    const { storage } = resetStoreTestContext();
    const status = useStatusStore();

    assert.equal(status.diskWarningVisible, false, 'disk warning should start hidden');
    assert.equal(status.updateBannerVisible, false, 'update banner should start hidden');
    assert.equal(status.restartRequiredBannerVisible, false, 'restart-required banner should start hidden');

    status.ingestMessage({
      type: 'updateAvailable',
      currentVersion: '0.1.3',
      latestVersion: '0.1.4',
      message: 'Experimental release. Use with care.',
    });
    assert.equal(status.updateBannerVisible, true, 'updateAvailable messages should show the update banner through store ingestion');
    assert.equal(status.updateVersionLabel, 'v0.1.4 Alpha', 'ingested update messages should format the latest version');
    assert.equal(status.updateDownloadUrl, '', 'an update without an approved backend URL should not expose a fallback link');
    status.dismissUpdateBanner(storage);

    status.showDiskWarning({
      message: 'Only 512 MB free on the flight log volume',
      level: 'critical',
      rowsWritten: 42,
    });

    assert.equal(status.diskWarningVisible, true, 'disk warning should show after a disk warning message');
    assert.equal(status.diskWarningMessage, 'Only 512 MB free on the flight log volume', 'disk warning copy should render from state');
    assert.equal(status.systemBannerOffsetVisible, true, 'visible banners should request the body offset');
    assert.equal(status.systemBannerCount, 1, 'one visible banner should produce one banner row');
    assert.equal(status.systemBannerOffsetPx, '40px', 'one visible banner should offset the body by one row');

    status.dismissDiskWarning();
    assert.equal(status.diskWarningVisible, false, 'disk warning should hide when dismissed');

    status.showUpdateBanner({
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      downloadUrl: 'https://github.com/yenbuilds/flight-fabric/releases/latest',
      urgent: true,
    });

    assert.equal(status.updateBannerVisible, true, 'update banner should show after an update message');
    assert.equal(status.updateVersionLabel, 'v0.2.0 Alpha', 'update version should use the alpha display label');
    assert.equal(status.updateMessageLabel, 'Experimental release. Use with care.', 'missing update copy should use the concise alpha warning');
    assert.doesNotMatch(status.updateMessageLabel, /\u2014/, 'update warning should not include an em dash');
    assert.match(status.updateBannerToneClass, /red/, 'urgent updates should use danger tone classes');
    assert.equal(status.updateDownloadUrl, 'https://github.com/yenbuilds/flight-fabric/releases/latest', 'approved download link should render from state');
    assert.equal(status.systemBannerCount, 1, 'one update banner should produce one banner row');
    assert.equal(status.systemBannerOffsetPx, '40px', 'one update banner should offset the body by one row');

    status.showRestartRequiredBanner({ restartReasons: ['Aircraft profile override'] });
    assert.equal(status.restartRequiredBannerVisible, true, 'restart-required banner should show after a restart-required save');
    assert.equal(
      status.restartRequiredMessage,
      'App restart required to apply: Aircraft profile override.',
      'restart-required banner should summarize restart reasons',
    );
    assert.equal(status.systemBannerCount, 2, 'update plus restart-required banners should produce two banner rows');
    assert.equal(status.systemBannerOffsetPx, '80px', 'update plus restart-required banners should offset the body by two rows');

    status.showDiskWarning({ message: 'Only 256 MB free on the flight log volume' });
    assert.equal(status.systemBannerCount, 3, 'simultaneous disk, restart, and update banners should produce three banner rows');
    assert.equal(status.systemBannerOffsetPx, '120px', 'simultaneous disk, restart, and update banners should offset the body by three rows');
    status.dismissDiskWarning();
    status.dismissRestartRequiredBanner();
    assert.equal(status.restartRequiredBannerVisible, false, 'restart-required banner should hide when dismissed');

    status.dismissUpdateBanner(storage);
    assert.equal(status.updateBannerVisible, false, 'update banner should hide when dismissed');
    assert.equal(status.systemBannerCount, 0, 'no visible banners should produce no banner rows');
    assert.equal(status.systemBannerOffsetPx, '', 'no visible banners should clear the body offset');
    assert.equal(storage.getItem('ff-update-dismissed'), '0.2.0', 'dismissed update version should be persisted');

    status.showUpdateBanner({ latestVersion: '0.3.0' });
    assert.doesNotThrow(() => {
      status.dismissUpdateBanner({
        setItem() {
          throw new Error('storage disabled');
        },
      });
    }, 'dismissal should tolerate unavailable browser storage');
    assert.equal(status.updateBannerVisible, false, 'update banner should still hide when storage is unavailable');
  });

  console.log('\n--- app settings store ---\n');
  await test('app settings store applies backend snapshots and delegates saves through a runtime-bound action', () => {
    resetStoreTestContext();
    const appSettings = useAppSettingsStore();
    const savedSettings = [];

    assert.equal(appSettings.saveSettings({ recording: { autoStart: false } }), false, 'settings saves should report when no runtime action is bound');

    appSettings.apply({
      backendVersion: '0.1.3',
      settingsFile: 'C:/Flight Fabric/Settings/settings.json',
      settings: {
        recording: { autoStart: true },
      },
      storage: {
        settingsFile: 'C:/Flight Fabric/Settings/settings.json',
      },
    });
    assert.equal(appSettings.backendVersion, '0.1.3', 'backend version should hydrate from runtime snapshots');
    assert.equal(appSettings.settings.recording.autoStart, true, 'applied settings should hydrate runtime state');

    appSettings.bindRuntimeActions({
      onSaveSettings(nextSettings) {
        savedSettings.push(nextSettings);
        return true;
      },
    });
    assert.equal(appSettings.saveActionBound, true, 'runtime-bound save actions should report as bound');
    assert.equal(appSettings.saveSettings({ recording: { autoStart: false } }), true, 'settings saves should delegate through the runtime-bound action');
    assert.deepEqual(
      savedSettings,
      [{
        recording: { autoStart: false },
      }],
      'settings saves should preserve the submitted payload',
    );

    appSettings.bindRuntimeActions();
    assert.equal(appSettings.saveActionBound, false, 'clearing runtime-bound save actions should reset the bound flag');
  });

  console.log('\n--- simbrief store ---\n');
  await test('confirmed settings saves correlate acknowledgements, recover after disconnect and dispose pending work', async () => {
    resetStoreTestContext();
    const { emitAppSettingsSaved, emitWsClose } = await import(toFrontendUrl('src', 'app', 'runtime-signals.js'));
    const store = useAppSettingsStore();
    const requests = [];
    store.bindRuntimeActions({ onSaveSettings: (patch, options) => { requests.push({ patch, ...options }); return true; } });
    let settled = false;
    const first = store.saveSettingsConfirmed({ onboarding: { completed: true } }).then(result => { settled = true; return result; });
    emitAppSettingsSaved({ requestId: 'unrelated', ok: true });
    await Promise.resolve();
    assert.equal(settled, false, 'unrelated acknowledgements do not confirm completion');
    assert.equal((await store.saveSettingsConfirmed({})).ok, false, 'overlapping saves are rejected');
    emitWsClose();
    assert.equal((await first).ok, false);
    const second = store.saveSettingsConfirmed({ onboarding: { completed: true } });
    emitAppSettingsSaved({ requestId: requests[0].requestId, ok: true });
    emitAppSettingsSaved({ requestId: requests[1].requestId, ok: false, error: 'Disk full' });
    assert.equal((await second).error, 'Disk full', 'a late reply cannot settle the retry');
    const timeout = await store.saveSettingsConfirmed({}, { timeoutMs: 1 });
    assert.equal(timeout.ok, false);
    assert.match(timeout.error, /confirmation/);
    const success = store.saveSettingsConfirmed({ onboarding: { completed: true } });
    emitAppSettingsSaved({ requestId: requests.at(-1).requestId, ok: true, settings: { onboarding: { completed: true } } });
    assert.equal((await success).ok, true);
    const disposed = store.saveSettingsConfirmed({});
    store.$dispose();
    assert.equal((await disposed).ok, false, 'disposal settles the caller and releases subscriptions and timer');
  });

  await test('SimBrief runway analysis keeps only the planned runway and compact performance fields', () => {
    const sections = buildRunwayAnalysisSections({
      takeoff: {
        conditions: [
          { key: 'airport_icao', value: 'EGLL' },
          { key: 'planned_runway', value: '27L' },
          { key: 'planned_weight', value: '67732' },
          { key: 'surface_condition', value: 'dry' },
          { key: 'wind_direction', value: '339' },
          { key: 'wind_speed', value: '4' },
        ],
        runways: [
          [
            { key: 'identifier', value: '09L' },
            { key: 'length_tora', value: '12799' },
            { key: 'speeds_v1', value: 'WRONG RUNWAY' },
          ],
          [
            { key: 'identifier', value: '27L' },
            { key: 'length_tora', value: '11975' },
            { key: 'length_asda', value: '11975' },
            { key: 'flap_setting', value: '5' },
            { key: 'speeds_v1', value: '144' },
            { key: 'speeds_vr', value: '149' },
            { key: 'speeds_v2', value: '154' },
            { key: 'distance_continue', value: '7300' },
            { key: 'distance_reject', value: '7600' },
            { key: 'distance_margin', value: '4375' },
          ],
        ],
        distanceReports: [],
      },
      landing: {
        conditions: [
          { key: 'airport_icao', value: 'EDDM' },
          { key: 'planned_runway', value: '24' },
          { key: 'planned_weight', value: '63820' },
          { key: 'surface_condition', value: 'wet' },
        ],
        runways: [[
          { key: 'identifier', value: '24' },
          { key: 'length_lda', value: '10820' },
          { key: 'max_weight_wet', value: '70000' },
        ]],
        distanceReports: [
          {
            condition: 'dry',
            fields: [
              { key: 'speeds_vref', value: '130' },
              { key: 'actual_distance', value: '4100' },
            ],
          },
          {
            condition: 'wet',
            fields: [
              { key: 'flap_setting', value: 'FULL' },
              { key: 'speeds_vref', value: '135' },
              { key: 'actual_distance', value: '5300' },
              { key: 'factored_distance', value: '6100' },
            ],
          },
        ],
      },
    });

    assert.equal(sections.length, 2, 'takeoff and landing summaries should both render');
    assert.equal(sections[0].location, 'EGLL · RWY 27L', 'the summary heading should identify the planned runway');
    assert.ok(sections[0].rows.length <= 10, 'takeoff analysis should remain screenshot-friendly');
    assert.match(
      sections[0].rows.find((row) => row.key === 'speeds').value,
      /V1 144.*VR 149.*V2 154/,
      'takeoff speeds should come from the planned runway',
    );
    assert.doesNotMatch(JSON.stringify(sections[0]), /WRONG RUNWAY/, 'non-planned runway data should be omitted');
    assert.equal(
      sections[1].rows.find((row) => row.key === 'vref').value,
      '135',
      'wet landing conditions should select the wet distance report',
    );
    assert.match(
      sections[1].rows.find((row) => row.key === 'landing-distance').value,
      /Actual 5,300.*Factored 6,100/,
      'landing analysis should retain the selected report distances',
    );
  });

  await test('landing wind presentation is explicit, normalized, and honest about missing data', () => {
    const normal = buildLandingWindPresentation({
      windDirectionTrueDeg: 240,
      windSpeed: 14.2,
      crosswind: -8.1,
    });
    assert.equal(normal.directionText, '240°T', 'wind direction should be zero-padded and explicitly true');
    assert.equal(normal.speedText, '14 kt', 'touchdown wind speed should be rounded to knots');
    assert.equal(normal.cardinalText, 'WSW', 'wind direction should include a familiar compass point');
    assert.equal(normal.crosswindDetailText, 'XW 8 kt from left', 'crosswind should retain its runway-relative source side');
    assert.equal(normal.arrowRotationDeg, 60, 'wind from WSW should flow toward ENE on the north-up compass');
    assert.match(normal.ariaLabel, /from 240 degrees true.*14 knots.*from left/, 'wind context should have a complete accessible label');

    const reportedLanding = buildLandingWindPresentation({
      windDirectionTrueDeg: 40,
      windSpeed: 7.4,
      crosswind: -5.3,
    });
    assert.equal(reportedLanding.crosswindDetailText, 'XW 5 kt from left', 'reported LFPG landing should retain its left runway component');
    assert.equal(reportedLanding.totalText, 'FROM 040°T · 7 kt', 'reported LFPG landing detail should retain its recorded direction and speed');

    const halfKnotCrosswinds = [
      buildLandingWindPresentation({ crosswind: -8.5 }),
      buildLandingWindPresentation({ crosswind: 8.5 }),
    ];
    assert.equal(halfKnotCrosswinds[0].crosswindDetailText, 'XW 9 kt from left', 'left half-knots should round by magnitude');
    assert.equal(halfKnotCrosswinds[1].crosswindDetailText, 'XW 9 kt from right', 'right half-knots should round symmetrically');

    const north = buildLandingWindPresentation({ wind_dir_deg: 360, wind_speed_kts: 7 });
    assert.equal(north.directionText, '360°T', 'north wind should use the conventional aviation 360-degree display');
    assert.equal(north.arrowRotationDeg, 180, 'wind from north should flow south on the compass');

    const wrapped = buildLandingWindPresentation({ windDirectionDeg: -10, windSpeed: 11 });
    assert.equal(wrapped.directionText, '350°T', 'negative source bearings should wrap into the compass range');

    for (const [source, airflow] of [[0, 180], [90, 270], [180, 0], [270, 90], [305, 125], [-10, 170], [720, 180]]) {
      const wind = buildLandingWindPresentation({ windDirectionTrueDeg: source, windSpeed: 14 });
      assert.equal(wind.arrowRotationDeg, airflow, `wind from ${source} should flow toward ${airflow} degrees true`);
      assert.equal(wind.arrowVisible, true, 'known moving wind should display airflow');
      assert.equal(wind.directionPrefixText, 'FROM', 'the reported bearing must remain a source bearing');
    }
    for (const speed of [undefined, null, -1, NaN, Infinity]) {
      const wind = buildLandingWindPresentation({ windDirectionTrueDeg: 305, windSpeed: speed });
      assert.equal(wind.directionText, '305°T', 'a known source bearing must remain available');
      assert.equal(wind.arrowVisible, false, 'unknown or invalid speed must not imply airflow');
    }

    const calm = buildLandingWindPresentation({ windDirectionTrueDeg: 120, windSpeed: 0.2, crosswind: 0 });
    assert.equal(calm.directionText, 'CALM', 'near-zero wind should be labelled calm');
    assert.equal(calm.arrowVisible, false, 'calm wind should not imply a meaningful source direction');
    assert.equal(calm.crosswindDetailText, 'No crosswind', 'calm wind should not be labelled as from the right');

    const speedOnly = buildLandingWindPresentation({ wind_speed_kts: 14 });
    assert.equal(speedOnly.available, true, 'legacy records with only speed should still show useful wind context');
    assert.equal(speedOnly.totalText, 'Direction unavailable · 14 kt');
    assert.equal(speedOnly.arrowVisible, false, 'missing direction should not manufacture an arrow');

    const crosswindOnly = buildLandingWindPresentation({ xwindKts: -8 });
    assert.equal(crosswindOnly.available, true, 'indexed records with only crosswind should retain their useful wind context');
    assert.equal(crosswindOnly.totalText, 'From left', 'crosswind-only records should retain the legacy source-side summary');
    assert.equal(crosswindOnly.crosswindDetailText, 'XW 8 kt from left');
    assert.match(crosswindOnly.ariaLabel, /crosswind 8 knots from left/, 'accessible copy should spell out crosswind and units');
    assert.equal(buildLandingWindPresentation().available, false, 'the wind band should hide when every wind fact is absent');

    const detailSections = buildLandingDetailSections({
      type: 'landing',
      wind_dir_deg: 240,
      wind_speed_kts: 14,
      xwind_kts: -8,
    });
    const windRow = detailSections
      .find((section) => section.key === 'landing-snapshot')
      ?.rows.find((row) => row.key === 'wind');
    assert.equal(windRow?.value, 'FROM 240°T · 14 kt · XW 8 kt from left', 'timeline detail should retain absolute and runway-relative wind context');
  });

  await test('a cleared phone stays empty after reload without publishing its Clear to the desktop', async () => {
    const storage = createStorage();
    resetStoreTestContext({ storage });
    const phone = useSimbriefStore();
    phone.connectSession('shared-run', false);
    phone.clearOfp();
    resetStoreTestContext({ storage });
    const reloaded = useSimbriefStore();
    const sent = [];
    reloaded.bindRuntime({ sendMessage: message => { sent.push(message); return true; } });
    reloaded.restore();
    reloaded.connectSession('shared-run', false);
    assert.ok(reloaded.routeClearCount > 0);
    reloaded.connectSession('next-run', false);
    assert.equal(reloaded.routeClearCount, 0);
    assert.deepEqual(sent, []);
  });

  await test('a desktop reload retries an unacknowledged SimBrief import only in its owning run', async () => {
    const storage = createStorage();
    const originalFetch = globalThis.fetch;
    const previousPlan = {
      type: 'flightPlan', username: 'captain-test', fetchedAt: 1, origin: 'YMML', destination: 'YSSY',
    };
    function open(cache, run, canPublish, sendMessage) {
      resetStoreTestContext({ storage: cache });
      const store = useSimbriefStore();
      store.bindRuntime({ sendMessage });
      store.restore();
      store.connectSession(run, canPublish);
      return store;
    }

    try {
      const desktop = open(storage, 'current-run', true, () => false);
      desktop.receiveSharedPlan(previousPlan);
      desktop.username = previousPlan.username;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ ok: true, ofp: { origin: { icao_code: 'YMML' }, destination: { icao_code: 'YBBN' } } }),
      });
      await desktop.fetchOfp();
      assert.equal(desktop.plan.destination, 'YBBN');
      const pendingCache = storage.getItem('ff_flightPlan');

      const sent = [];
      const reloaded = open(storage, 'current-run', true, message => { sent.push(message); return true; });
      assert.equal(sent.length, 1, 'retry the successfully fetched briefing after a renderer reload');
      assert.equal(sent[0].destination, 'YBBN');
      assert.equal(reloaded.receiveSharedPlan(previousPlan), false, 'the previous backend snapshot can arrive before the echo');
      assert.equal(reloaded.plan.destination, 'YBBN');
      assert.equal(reloaded.receiveSharedPlan(sent[0]), true);

      const synced = open(storage, 'current-run', true, message => sent.push(message));
      assert.equal(synced.plan.destination, 'YBBN');
      assert.equal(sent.length, 1, 'an acknowledged briefing must not publish again after reload');
      assert.equal(synced.receiveSharedPlan(previousPlan), true, 'the backend owns subsequent updates');

      for (const [run, canPublish] of [['next-run', true], ['current-run', false]]) {
        const cache = createStorage({ ff_flightPlan: pendingCache });
        const client = open(cache, run, canPublish, message => sent.push(message));
        assert.equal(client.plan?.destination ?? null, canPublish ? null : 'YBBN');
        assert.equal(sent.length, 1, 'neither a different backend nor a read-only client can retry the import');
        open(cache, run, true, message => sent.push(message));
        assert.equal(sent.length, 1, 'a retired pending import stays retired');
      }
    } finally {
      if (originalFetch) globalThis.fetch = originalFetch;
      else delete globalThis.fetch;
    }
  });

  await test('SimBrief rejects incompatible dispatches and drops malformed optional sections without replacing or leaking a plan', async () => {
    const originalFetch = globalThis.fetch;
    resetStoreTestContext({ storage: createStorage() });
    const store = useSimbriefStore();
    const relayed = [];
    store.bindRuntime({ sendMessage: message => { relayed.push(message); return true; } });
    store.connectSession('test-run', true);
    store.username = 'flight-test';
    const valid = { origin: { icao_code: 'YSSY' }, destination: { icao_code: 'YMML' } };
    let ofp = valid;
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, ofp }) });
    try {
      await store.fetchOfp();
      const previous = store.plan;
      assert.equal(previous.origin, 'YSSY');
      for (ofp of [null, [], 'renamed', {}, { ...valid, destination: { icao_code: { value: 'YSSY' } } },
        { ...valid, origin: { icao_code: ['YSSY'] } }]) {
        await store.fetchOfp();
        assert.match(store.error, /previous plan is still loaded/);
        assert.equal(store.plan, previous);
        assert.equal(store.fetchInProgress, false);
        assert.equal(relayed.length, 1);
      }
      const unknown = { toString: 'unexpected', contact: 'private' };
      ofp = { ...valid, alternate: { icao_code: unknown }, aircraft: { icaocode: unknown },
        general: { route: unknown, initial_altitude: [35000], flight_number: unknown, costindex: true },
        params: { units: unknown }, fuel: { plan_ramp: 6000 }, atc: { callsign: unknown },
        weather: { etops_metar: [[[[unknown]]]], orig_metar: unknown }, navlog: { fix: [null, false, { ident: unknown }, { ident: 'RAZZI' }] },
        tlr: { takeoff: { runway: [null] } }, times: { est_in: [1000] } };
      await store.fetchOfp();
      assert.equal(store.error, '');
      assert.equal(relayed.length, 2);
      assert.equal(store.plan.navlog.length, 1);
      assert.equal(store.plan.fuelLbs, null);
      assert.equal(store.plan.costIndex, null);
      assert.equal(store.plan.estimatedIn, null);
      assert.doesNotMatch(JSON.stringify(relayed[1]), /unexpected|private|\[object Object\]/);
      ofp = { ...valid, params: { units: 'lbs' }, fuel: { plan_ramp: '16000' } };
      await store.fetchOfp();
      assert.equal(store.plan.fuelLbs, 16000);
      assert.equal(relayed.length, 3, 'the next valid dispatch works');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('SimBrief discards the previous run and retains a fetched briefing only in its owning session', async () => {
    const storage = createStorage({
      ff_simbriefUsername: 'captain-test',
      ff_flightPlan: JSON.stringify({
        username: 'captain-test',
        fetchedAt: Date.UTC(2026, 4, 27, 10, 30, 0),
        origin: 'YSSY',
        destination: 'WSSS',
        route: 'YSSY DCT WSSS',
      }),
    });
    resetStoreTestContext({ storage });
    const originalFetch = globalThis.fetch;
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const fetchCalls = [];
    let runtimeHttpBase = 'http://127.0.0.1:8100';
    globalThis.fetch = async (url) => {
      fetchCalls.push(String(url));
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            ofp: {
              general: {
                flight_number: 'QFA81',
                initial_altitude: '36000',
                cruise_mach: '0.84',
                route: 'YSSY DCT WSSS',
                costindex: '48',
                route_distance: '3390',
                avg_wind_comp: '-22',
                sid_ident: 'DEEZ5',
                sid_trans: 'KADAL',
                star_ident: 'ARAM1A',
                star_trans: '',
              },
              params: { units: 'kgs', airac: '2607', time_generated: '1781500000' },
              origin: { icao_code: 'YSSY', name: 'Sydney', plan_rwy: '34L' },
              destination: { icao_code: 'WSSS', name: 'Singapore Changi', plan_rwy: '02C' },
              alternate: { icao_code: 'WMKK' },
              aircraft: { icaocode: 'A388', name: 'Airbus A380-800' },
              times: { est_time_enroute: '28800', est_in: '1781530000', taxi_out: '900' },
              fuel: { plan_ramp: '248000', enroute_burn: '180000', plan_landing: '57000' },
              weights: { pax_count: '420', payload: '51000', est_zfw: '360000' },
              weather: {
                dest_metar: 'WSSS 141100Z 18008KT 9999 FEW018 30/25 Q1009',
                dest_taf: 'TAF WSSS 141100Z 1412/1518 18008KT 9999 FEW018',
                etops_metar: {
                  BIKF: 'BIKF 141100Z 18008KT 9999 FEW018 12/08 Q1016',
                  EINN: 'EINN 141130Z 22012KT 9999 SCT020 14/09 Q1012',
                },
                etops_taf: {
                  BIKF: 'TAF BIKF 141100Z 1412/1518 18008KT 9999 FEW018',
                  EINN: 'TAF EINN 141100Z 1412/1518 22012KT 9999 SCT020',
                },
              },
              navlog: { fix: [{ ident: 'YSSY', type: 'apt', altitude_feet: '21', distance: '0' }, { ident: 'TESAT', type: 'wpt', altitude_feet: '36000', distance: '88' }] },
              tlr: {
                landing: {
                  conditions: { airport_icao: 'WSSS', planned_runway: '02C', surface_condition: 'wet' },
                  distance_dry: { speeds_vref: '136', actual_distance: '5200' },
                  distance_wet: { speeds_vref: '141', actual_distance: '6400', factored_distance: '7200' },
                  runway: { identifier: '02C', length_lda: '13123', max_weight_wet: '750000' },
                },
              },
              atc: { callsign: 'QFA81', flightplan_text: '(FPL-QFA81-IS-A388/H-YSSY-WSSS)' },
            },
          };
        },
      };
    };
    globalThis.setTimeout = (callback) => {
      callback();
      return 1;
    };
    globalThis.clearTimeout = () => {};
    try {
      const simbrief = useSimbriefStore();
      assert.equal(simbrief.relayPlan(), false, 'SimBrief relay should report when no runtime action is bound');

      simbrief.restore();
      assert.equal(simbrief.username, 'captain-test', 'restore should hydrate the saved SimBrief username');
      simbrief.connectSession('current-run', true);
      assert.equal(simbrief.plan, null);
      assert.equal(storage.getItem('ff_flightPlan'), null, 'discard the unscoped plan from older versions');

      const relayedPayloads = [];
      simbrief.bindRuntime({
        sendMessage(payload) {
          relayedPayloads.push(payload);
          return true;
        },
        httpBase: runtimeHttpBase,
        getHttpBase() {
          return runtimeHttpBase;
        },
        async copyRouteText(route) {
          relayedPayloads.push({ type: 'copied-route', route });
          return true;
        },
      });
      assert.equal(simbrief.relayActionBound, true, 'runtime-bound SimBrief relay actions should report as bound');
      assert.equal(simbrief.copyRouteActionBound, true, 'runtime-bound SimBrief copy actions should report as bound');
      assert.equal(simbrief.backendHttpBase, 'http://127.0.0.1:8100', 'runtime HTTP base should be stored for SimBrief fetches');
      assert.equal(simbrief.relayPlan(), false);
      assert.deepEqual(relayedPayloads, [], 'startup must never publish the old plan');

      simbrief.username = 'captain-test';
      runtimeHttpBase = 'http://127.0.0.1:9300';
      await simbrief.fetchOfp();
      assert.equal(simbrief.fetchInProgress, false, 'fetchOfp should clear the in-progress flag after completion');
      assert.deepEqual(fetchCalls, [
        'http://127.0.0.1:9300/api/simbrief?username=captain-test',
      ], 'fetchOfp should use the live backend HTTP base instead of the initially bound fallback');
      assert.equal(simbrief.backendHttpBase, 'http://127.0.0.1:9300', 'fetchOfp should refresh the stored backend HTTP base');
      assert.equal(simbrief.plan.callsign, 'QFA81', 'fetchOfp should normalize the returned OFP into store state');
      assert.equal(simbrief.plan.aircraft, 'A388', 'fetchOfp should normalize aircraft metadata');
      assert.equal(simbrief.plan.departureRunway, '34L', 'fetchOfp should normalize the SimBrief departure runway');
      assert.equal(simbrief.plan.arrivalRunway, '02C', 'fetchOfp should normalize the SimBrief arrival runway');
      assert.deepEqual(simbrief.plan.procedures, { sid: 'DEEZ5', sidTransition: 'KADAL', star: 'ARAM1A', starTransition: null },
        'fetchOfp should normalize SID, STAR and transitions, treating SimBrief blanks as not planned');
      assert.equal(simbrief.plan.weightUnit, 'kg', 'fetchOfp should preserve the OFP weight unit');
      assert.equal(simbrief.plan.weather.destinationMetar.startsWith('WSSS'), true, 'fetchOfp should retain destination planning weather');
      assert.equal(
        simbrief.plan.weather.etopsMetar,
        'BIKF 141100Z 18008KT 9999 FEW018 12/08 Q1016\nEINN 141130Z 22012KT 9999 SCT020 14/09 Q1012',
        'fetchOfp should flatten keyed ETOPS METAR reports into readable text',
      );
      assert.equal(
        simbrief.plan.weather.etopsTaf,
        'TAF BIKF 141100Z 1412/1518 18008KT 9999 FEW018\nTAF EINN 141100Z 1412/1518 22012KT 9999 SCT020',
        'fetchOfp should flatten keyed ETOPS TAF reports into readable text',
      );
      assert.equal(simbrief.plan.fuel.trip, 180000, 'fetchOfp should normalize the detailed fuel breakdown');
      assert.equal(simbrief.plan.weights.payload, 51000, 'fetchOfp should normalize payload and weight data');
      assert.equal(simbrief.plan.navlog.length, 2, 'fetchOfp should normalize the detailed waypoint navlog');
      assert.equal(simbrief.plan.tlr.landing.distanceReports.length, 2, 'fetchOfp should retain dry and wet landing distance reports');
      assert.match(simbrief.plan.icaoFlightPlan, /FPL-QFA81/, 'fetchOfp should retain the ICAO flight plan text');
      assert.equal(relayedPayloads.length, 1, 'fetchOfp should relay the normalized OFP through the bound runtime action');
      simbrief.receiveSharedPlan(relayedPayloads[0]);
      simbrief.connectSession('current-run', true);
      assert.equal(relayedPayloads.length, 1, 'an ordinary reconnect uses the backend snapshot');
      assert.equal(await simbrief.copyRoute(), true);
      assert.deepEqual(relayedPayloads[1], { type: 'copied-route', route: 'YSSY DCT WSSS' });
      assert.equal(simbrief.copyLabel, 'Copy');
      const currentCache = storage.getItem('ff_flightPlan');
      assert.equal(JSON.parse(currentCache).plan.destination, 'WSSS');
      assert.equal(storage.getItem('ff_simbriefUsername'), 'captain-test', 'fetchOfp should persist the sanitized username');
      assert.match(simbrief.status, /OFP loaded successfully/, 'fetchOfp should publish success status through the store');

      assert.equal(simbrief.clearOfp(), true, 'clearOfp should delegate the cleared-flight-plan payload through the runtime action');
      assert.deepEqual(
        relayedPayloads[2],
        { type: 'flightPlan', cleared: true, username: '' },
        'clearOfp should send the cleared-flight-plan payload through the runtime action',
      );
      assert.equal(simbrief.plan, null);
      assert.equal(storage.getItem('ff_flightPlan'), null);
      resetStoreTestContext({ storage });
      const afterClear = useSimbriefStore();
      const retried = [];
      afterClear.bindRuntime({ sendMessage: message => { retried.push(message); return true; } });
      afterClear.restore();
      afterClear.connectSession('current-run', true);
      assert.deepEqual(retried, [relayedPayloads[2]], 'a renderer reload retains an unconfirmed Clear in this run');
      assert.equal(afterClear.receiveSharedPlan(relayedPayloads[0]), false);
      afterClear.receiveSharedPlan(retried[0]);
      afterClear.connectSession('current-run', true);
      assert.equal(retried.length, 1, 'an acknowledged Clear cannot erase a later manual selection');
      storage.setItem('ff_flightPlan', currentCache);
      resetStoreTestContext({ storage });
      const reopened = useSimbriefStore();
      reopened.restore();
      assert.equal(reopened.plan, null, 'wait for the backend to identify this run');
      reopened.connectSession('current-run', true);
      assert.equal(reopened.plan.tlr.landing.distanceReports.length, 2, 'a reload in the same run retains the full local OFP');
      reopened.connectSession('next-run', true);
      assert.equal(reopened.plan, null);
      assert.equal(storage.getItem('ff_flightPlan'), null);
      assert.equal(reopened.username, 'captain-test');
    } finally {
      if (originalFetch) globalThis.fetch = originalFetch;
      else delete globalThis.fetch;
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  await test('simbrief store falls back to Electron IPC when renderer fetch cannot reach backend', async () => {
    resetStoreTestContext();
    const originalFetch = globalThis.fetch;
    const fetchCalls = [];
    const ipcCalls = [];
    globalThis.fetch = async (url) => {
      fetchCalls.push(String(url));
      throw new Error('Failed to fetch');
    };

    try {
      const simbrief = useSimbriefStore();
      const relayedPayloads = [];
      simbrief.bindRuntime({
        sendMessage(payload) {
          relayedPayloads.push(payload);
          return true;
        },
        httpBase: 'http://127.0.0.1:8100',
        getHttpBase() {
          return 'http://127.0.0.1:8100';
        },
        async fetchSimbrief(username) {
          ipcCalls.push(username);
          return {
            ok: true,
            status: 200,
            body: {
              ok: true,
              ofp: {
                general: {
                  flight_number: 'VOZ900',
                  initial_altitude: '39000',
                  route: 'YBBN DCT YMML',
                },
                origin: { icao_code: 'YBBN', name: 'Brisbane', plan_rwy: '01L' },
                destination: { icao_code: 'YMML', name: 'Melbourne', plan_rwy: '16' },
                aircraft: { icaocode: 'B738', name: 'Boeing 737-800' },
                times: { est_time_enroute: '7200' },
                fuel: { plan_ramp: '42100' },
                atc: { callsign: 'VOZ900' },
              },
            },
          };
        },
      });

      simbrief.username = 'captain-test';
      await simbrief.fetchOfp();

      assert.deepEqual(fetchCalls, [
        'http://127.0.0.1:8100/api/simbrief?username=captain-test',
      ], 'renderer fetch should still try the backend proxy first');
      assert.deepEqual(ipcCalls, ['captain-test'], 'Electron IPC fallback should receive the sanitized username');
      assert.equal(simbrief.error, '', 'successful IPC fallback should clear the visible error');
      assert.deepEqual(simbrief.plan.procedures, { sid: null, sidTransition: null, star: null, starTransition: null },
        'an OFP without procedure fields should still carry a procedures block');
      assert.equal(simbrief.plan.origin, 'YBBN', 'IPC fallback should normalize the returned OFP');
      assert.equal(simbrief.plan.destination, 'YMML', 'IPC fallback should populate destination');
      assert.equal(relayedPayloads.length, 1, 'IPC fallback should relay the normalized OFP');
      assert.match(simbrief.status, /OFP loaded successfully/, 'IPC fallback should publish success status');
    } finally {
      if (originalFetch) globalThis.fetch = originalFetch;
      else delete globalThis.fetch;
    }
  });

  console.log('\n--- flight telemetry store ---\n');
  await test('flight store formats live telemetry and resets without losing fuel unit', () => {
    resetStoreTestContext();
    const flight = useFlightStore();

    flight.updateFuelDisplay({ displayValue: '1,234', unit: 'kg', totalGal: 406, totalWeightLbs: 2720 });
    flight.updateSpeedDisplay({ ias: 142.4, gs: 151.8 });
    flight.updateVerticalSpeedDisplay(-780.4);
    flight.updateAltitudeDisplay({
      msl: 3450.2,
      indicated: 3450.2,
      calibrated: 3298.7,
      plane: 3295.1,
      pressureAlt: 3560.6,
      ra: 184.9,
      aircraftAgl: 176.2,
      aircraftAboveObstacles: 164.8,
      planeAgl: 164.7,
      planeAglMinusCg: 158.1,
      kohlsmanSettingMb: 1013.25,
      kohlsmanTunedMb: 1008.4,
      kohlsmanStd: true,
    });
    flight.updateHeadingDisplay({ mag: 87.2 });
    flight.updateCrosswindDisplay(-18.2);
    flight.updateGear({ nose: 1, left: 1, right: 0.2, parkingBrake: true });
    flight.updateFlaps({ value: { notch: 5, percent: 20, label: '5' } });
    flight.updateSpoilers({ state: 'ARMED' });
    flight.updateEngineDisplay({ count: 3, eng1Text: '44%', eng2Text: '45%', eng3Text: '46%' });
    flight.updateEnvironment({ oatC: -12 });
    flight.updateLights({ nav: true, beacon: false, strobe: true, landing: false, taxi: true });

    assert.equal(flight.telemetry.ias, '142', 'IAS should round to a display string');
    assert.equal(flight.telemetry.gs, '152', 'ground speed should round to a display string');
    assert.equal(flight.telemetry.vs, '-780', 'vertical speed should round to a display string');
    assert.equal(flight.telemetry.tones.vs, 'warning', 'moderate descent should tint warning');
    assert.equal(flight.telemetry.alt, '3,450', 'altitude should render with thousands separators');
    assert.equal(flight.telemetry.ra, '185', 'radio altitude should render below the display threshold');
    assert.equal(flight.telemetry.raVisible, true, 'radio altitude card should be visible below threshold');
    flight.updateAltitudeDisplay({ msl: 3460.4, indicated: 3460.4, ra: 190.1 });
    assert.equal(flight.telemetry.alt, '3,460', 'altitude should update with the next snapshot');
    assert.equal(flight.telemetry.ra, '190', 'radio altitude should update with the next snapshot');
    assert.equal(flight.telemetry.hdg, '087', 'heading should be zero-padded');
    assert.equal(flight.telemetry.xwind, '18', 'crosswind should display absolute rounded speed');
    assert.equal(flight.telemetry.xwindArrow, '\u2192', 'negative crosswind should point right');
    assert.equal(flight.telemetry.tones.xwind, 'danger', 'strong crosswind should tint danger');
    assert.equal(flight.telemetry.fuel, '1,234', 'converted fuel display should be stored');
    assert.equal(flight.telemetry.fuelUnit, 'kg', 'fuel unit should be stored');
    assert.equal(flight.telemetry.tones.fuel, 'warning', 'low remaining gallons should tint warning');

    flight.updateFuelDisplay({ displayValue: '2,268', unit: 'kg', totalGal: null, totalWeightLbs: 5000 });
    assert.equal(flight.telemetry.fuel, '2,268', 'mass-only fuel should remain displayable');
    assert.equal(flight.telemetry.tones.fuel, null, 'unknown fuel volume must not be coerced to a zero-gallon warning');

    flight.updateCrosswindDisplay(null);
    assert.equal(flight.telemetry.xwind, '--', 'missing crosswind should remain unknown');
    assert.equal(flight.telemetry.tones.xwind, null, 'missing crosswind should not carry a warning tone');
    assert.equal(flight.telemetry.gearState, 'TRANSIT', 'mixed gear positions should show transit');
    assert.match(flight.gearDotClass('left'), /down/, 'down gear should expose the down class');
    assert.match(flight.gearDotClass('right'), /transit/, 'partial gear should expose the transit class');
    assert.match(flight.parkingBrakeClass, /set/, 'parking brake should expose set state');
    flight.updateGear({ gearState: 'DOWN', locked: true, nose: 0, left: 0, right: 0, parkingBrake: true });
    assert.equal(flight.telemetry.gearState, 'DOWN', 'backend DOWN gear state should override raw zero positions');
    assert.match(flight.gearDotClass('nose'), /down/, 'backend DOWN state should show nose gear down');
    assert.match(flight.gearDotClass('left'), /down/, 'backend DOWN state should show left gear down');
    assert.match(flight.gearDotClass('right'), /down/, 'backend DOWN state should show right gear down');
    flight.updateGear({ gearState: 'TRANSIT', locked: false, nose: 0.995, left: 1, right: 1 });
    assert.match(flight.gearDotClass('nose'), /transit/);
    assert.match(flight.gearDotClass('left'), /down/);
    flight.updateGear({ gearState: 'UNKNOWN', locked: null, nose: null, left: null, right: null });
    assert.equal(flight.telemetry.gearState, '--');
    assert.equal(flight.telemetry.gear.left, null);
    assert.equal(flight.telemetry.gear.locked, null);
    assert.equal(flight.telemetry.flaps, '5', 'flaps notch label should render');
    assert.equal(flight.telemetry.spoilers, 'ARMED', 'spoiler state should render');
    assert.equal(flight.engineCards[2].visible, true, 'third engine should be visible when count is 3');
    assert.equal(flight.engineCards[3].visible, false, 'fourth engine should remain hidden when count is 3');
    flight.updateEngineDisplay({ count: 1, eng1Text: '67%' });
    assert.equal(flight.engineCards.filter(engine => engine.visible).length, 1, 'the Vision Jet has one engine card');
    flight.updateEngineDisplay({ count: 0 });
    assert.equal(flight.engineCards.some(engine => engine.visible), false, 'the ASK 21 glider has no engine cards');
    assert.equal(flight.telemetry.oat, '-12', 'outside air temperature should render');
    // Cabin pressurization was retired on 2026-12-13: an old-shaped message updates only OAT.
    flight.ingestMessage({ type: 'environment', cabinAltFt: 12050, cabinAltRateFpm: -650, oatC: 0 });
    assert.equal(flight.telemetry.oat, '0', 'a measured zero OAT should remain visible');
    assert.equal('cabinAlt' in flight.telemetry, false, 'retired cabin altitude should not return to live telemetry');
    assert.equal('cabinVs' in flight.telemetry, false, 'retired cabin vertical speed should not return to live telemetry');
    flight.ingestMessage({ type: 'altitude', msl: null, plane: 3295, ra: null });
    assert.equal(flight.telemetry.alt, '-----', 'a missing cockpit reading clears the earlier one');
    flight.ingestMessage({ type: 'altitude', msl: 0, ra: 0 });
    assert.equal(flight.telemetry.alt, '0');
    assert.equal(flight.telemetry.lights.nav, true, 'light state should render');
    assert.equal(flight.telemetry.lights.strobe, true, 'strobe light state should render');

    flight.updateSpeedWarning({ type: 'overspeed', active: true, overspeedType: 'vfe' });
    assert.equal(flight.speedWarningVisible, true, 'active speed warnings should render');
    assert.equal(flight.speedWarningLabel, 'FLAP OVERSPEED', 'flap overspeed should use the specific warning label');

    flight.showFuelExhaustedWarning({ exhausted: true });
    assert.equal(flight.fuelExhaustedWarningVisible, true, 'fuel exhausted warning should render');
    flight.hideFuelExhaustedWarning();
    assert.equal(flight.fuelExhaustedWarningVisible, false, 'fuel exhausted warning should hide through the store');

    flight.ingestMessage({ type: 'flaps', value: { notch: 4, label: 'FULL', percent: 100 } });
    flight.ingestMessage({ type: 'engines', data: { count: 4, eng1Text: '51%', eng2Text: '52%', eng3Text: '53%', eng4Text: '54%' } });
    flight.ingestMessage({ type: 'fuel', totalGal: 123.4, totalWeightLbs: 827 });
    assert.equal(flight.telemetry.flaps, 'FULL', 'raw websocket ingestion should update flaps directly');
    assert.deepEqual(flight.telemetry.engines.values, ['51%', '52%', '53%', '54%'], 'raw websocket ingestion should update engines directly');
    assert.equal(flight.telemetry.fuel, '375', 'raw websocket ingestion should use authoritative fuel mass for the current display unit');

    flight.updateLandingPreview({
      final: true,
      vs: -300,
      grade: 'Good',
      ultimateStability: { score: null },
    });
    assert.equal(flight.lastLanding.stability, 'NO VERDICT', 'landing preview should explicitly distinguish missing stability from a 0% score');

    flight.updateLandingPreview({ final: true, vs: null, grade: null });
    assert.equal(flight.lastLanding.vs, '--', 'unavailable touchdown rate must not render as zero');
    assert.equal(flight.lastLanding.grade, '--', 'unavailable touchdown rate must not invent a grade');
    flight.updateLandingPreview({ final: true, vs: 150, grade: 'PERFECT' });
    assert.equal(flight.lastLanding.vs, '--', 'non-descending touchdown rate must not be displayed');
    assert.equal(flight.lastLanding.grade, '--', 'non-descending touchdown rate must not retain a legacy grade');

    flight.updateLandingPreview({
      final: true,
      vs: -280,
      grade: 'GOOD',
      ultimateStability: { score: 88 },
    });
    assert.equal(flight.lastLanding.stability, 'NO VERDICT', 'a score-only preview should not invent a stable approach verdict');
    assert.equal(flight.lastLanding.stabilityScore, 'Approach score 88%', 'a score-only preview should retain the explicitly scoped score');

    flight.updateLandingPreview({
      final: true,
      vs: -243,
      grade: 'PERFECT',
      runwayExcursion: true,
      touchdownDistance: { distanceFt: 600, grade: 'Outstanding', bounceCount: 1, bounceGrade: 'Single Bounce' },
      ultimateStability: { verdict: 'unstable', score: 84, gateStable: false },
    });
    assert.equal(flight.lastLanding.grade, 'PERFECT', 'last-landing preview should preserve the explicitly scoped touchdown grade');
    assert.equal(flight.lastLanding.stability, 'UNSTABLE', 'last-landing preview should expose the approach verdict independently');
    assert.equal(flight.lastLanding.stabilityScore, 'Approach score 84%', 'last-landing preview should keep the percentage subordinate and labelled');
    assert.equal(flight.lastLanding.bounce, '1x', 'last-landing preview should expose the bounce result independently');
    assert.equal(flight.lastLanding.stabilityTone, 'text-red-400', 'an unstable approach should carry a danger tone');
    assert.equal(flight.lastLanding.bounceTone, 'text-amber-400', 'a single bounce should carry a warning tone');
    assert.equal(flight.lastLanding.tdz, '600 ft', 'last-landing preview should expose TDZ distance independently');
    assert.equal(flight.lastLanding.tdzDetail, 'Outstanding · Runway excursion', 'last-landing preview should retain separate TDZ and excursion facts');
    assert.equal(flight.lastLanding.tdzTone, 'text-red-400', 'runway excursion should retain its critical TDZ tone');

    flight.resetLiveTelemetry();
    assert.equal(flight.telemetry.ias, '---', 'reset should restore default IAS');
    assert.equal(flight.telemetry.raVisible, false, 'reset should hide the radio altitude card');
    assert.equal(flight.telemetry.fuelUnit, 'kg', 'reset should preserve the selected fuel unit');
    assert.equal(flight.telemetry.lights.available, false, 'reset should wait for light data instead of implying every light is off');
    assert.equal(flight.telemetry.gearState, '--', 'reset should not imply that the gear is up');
    assert.equal(flight.telemetry.flaps, '--', 'reset should not imply that flaps are up');
    assert.equal(flight.telemetry.spoilers, '--', 'reset should not imply that spoilers are stowed');
    assert.equal(flight.speedWarningVisible, false, 'reset should clear speed warnings');
    assert.equal(flight.fuelExhaustedWarningVisible, false, 'reset should clear fuel warnings');
  });

  console.log('\n--- aircraft controls store ---\n');
  await test('voice restart guidance appears only for a failed local recognition engine', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    const failed = { enabled: true, available: false,
      modelBundled: true, engine: { state: 'failed' }, error: 'Local voice recognition stopped.' };
    voice.setBridgeAvailable(true);
    voice.applyRuntimeInfo(failed);
    voice.setState('unavailable', failed.error);
    assert.equal(voice.restartHintVisible, true, 'a failed engine gets quiet recovery guidance');
    assert.equal(voice.statusText, failed.error, 'the actual failure remains visible');
    voice.applyRuntimeInfo({ ...failed, engine: { state: 'starting' } });
    assert.equal(voice.restartHintVisible, false, 'normal startup must not suggest restarting');
    voice.applyRuntimeInfo({ ...failed, available: true, engine: { state: 'ready' } });
    for (const status of ['ready', 'listening', 'finishing', 'unmatched', 'error', 'blocked']) {
      voice.setState(status);
      assert.equal(voice.restartHintVisible, false, `${status} alone is not an engine failure`);
    }
    for (const patch of [{ enabled: false }, { modelBundled: false }]) {
      voice.applyRuntimeInfo({ ...failed, ...patch });
      assert.equal(voice.restartHintVisible, false, 'off and missing models need their specific guidance');
    }
    voice.applyRuntimeInfo(failed);
    voice.setBridgeAvailable(false);
    assert.equal(voice.restartHintVisible, false, 'browser views cannot restart the desktop voice engine');
  });
  await test('push-to-talk retry uses explicit failure eligibility and keeps recognizer recovery independent', async () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    voice.setBridgeAvailable(true);
    const failed = { enabled: true, available: false, engine: { state: 'failed' }, modelBundled: true,
      pushToTalk: { helperState: 'failed', retryable: true, failureReason: 'watchdog-timeout',
        accelerator: 'Control+Alt+Space', registered: false, error: 'Controller input stopped responding.' } };
    voice.applyRuntimeInfo(failed);
    assert.equal(voice.pushToTalkRetryVisible, true);
    assert.equal(voice.restartHintVisible, true, 'both independent recovery paths remain visible');
    assert.equal(voice.runtime.pttFailureReason, 'watchdog-timeout');
    let calls = 0;
    voice.bindRuntime({ retryPushToTalk: async () => { calls++; return true; } });
    assert.equal(await voice.retryPushToTalk(), true);
    assert.equal(calls, 1);
    voice.applyRuntimeInfo({ ...failed, pushToTalk: { ...failed.pushToTalk, retrying: true } });
    assert.equal(voice.runtime.pttRetrying, true);
    for (const pushToTalk of [
      { registered: false, error: 'Controller input stopped responding.' },
      { helperState: 'idle', retryable: true }, { helperState: 'paused', retryable: true },
      { helperState: 'ready', retryable: true }, { helperState: 'failed', retryable: false },
    ]) {
      voice.applyRuntimeInfo({ ...failed, pushToTalk });
      assert.equal(voice.pushToTalkRetryVisible, false, 'unregistered, paused, unbound or arbitrary text does not authorize retry');
    }
    voice.applyRuntimeInfo({ ...failed, enabled: false });
    assert.equal(voice.pushToTalkRetryVisible, false);
    voice.applyRuntimeInfo({ ...failed, controllerSetup: { active: true }, pushToTalk: { ...failed.pushToTalk, controllerEnabled: true } });
    assert.equal(voice.pushToTalkRetryVisible, false);
    voice.applyRuntimeInfo(failed);
    voice.setBridgeAvailable(false);
    assert.equal(voice.pushToTalkRetryVisible, false);
  });

  await test('voice navigation respects guards and abandons an opening after another page wins', async () => {
    resetStoreTestContext();
    const tabs = useTabsStore();
    const voice = useVoiceControlStore();
    const calls = [];
    voice.bindRuntime({ begin: () => calls.push('capture'), setRecognitionEnabled: () => calls.push('enable') });
    tabs.setActiveTab('flight');
    tabs.toggleMoreSheet();
    const release = tabs.registerBeforeChangeGuard(() => false);
    assert.equal(await voice.openPanel(tabs), false);
    assert.equal(tabs.activeTabId, 'flight');
    assert.equal(tabs.moreSheetOpen, true);
    assert.equal(voice.panelOpen, false);
    release();
    assert.equal(await voice.openPanel(tabs), true);
    assert.equal(tabs.activeTabId, 'autopilot');
    assert.equal(tabs.moreSheetOpen, false);
    assert.equal(voice.panelOpen, true);
    voice.panelOpen = false;
    tabs.setActiveTab('flight');
    const opening = voice.openPanel(tabs);
    tabs.requestTabChange('timeline');
    assert.equal(await opening, false);
    assert.equal(voice.panelOpen, false, 'retired navigation cannot open a dialog over another page');
    assert.deepEqual(calls, [], 'navigation never enables recognition or captures audio');
  });

  await test('voice setup reminder follows desktop registration, not simulator or microphone selection', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    voice.setBridgeAvailable(true);
    assert.equal(voice.setupTask, null, 'wait for initialization before suggesting setup');
    voice.setState('disabled');
    assert.equal(voice.setupTask.action, 'Set up voice control', 'first-time desktop users can discover voice before opting in');
    assert.equal(voice.settingsAction, 'Set up voice control');
    voice.panelOpen = true;
    assert.ok(voice.setupTask, 'merely opening settings does not complete setup');
    voice.applyRuntimeInfo({ available: true, enabled: true });
    voice.setState('ready');
    assert.equal(voice.ready, true, 'on-screen PTT remains available without a global binding');
    assert.equal(voice.setupTask.action, 'Set up push to talk');
    assert.equal(voice.settingsAction, 'Voice settings', 'on-screen users have already enabled voice');
    assert.equal(voice.setupReminder.optional, true);
    voice.dismissSetup();
    assert.equal(voice.setupReminder, null, 'on-screen-only users can dismiss optional setup without disabling voice');
    assert.equal(voice.ready, true);
    voice.applyRuntimeInfo({ available: true, enabled: true, pushToTalk: { accelerator: 'Control+Shift+Space', registered: false, error: 'Already in use' } });
    assert.equal(voice.setupTask.action, 'Check voice setup', 'a saved but unregistered shortcut is incomplete');
    assert.equal(voice.settingsAction, 'Check voice setup');
    assert.ok(voice.setupReminder, 'registration failures remain visible after optional setup dismissal');
    voice.dismissSetup();
    assert.ok(voice.setupReminder, 'a broken configured shortcut cannot be dismissed as optional setup');
    voice.applyRuntimeInfo({ available: true, enabled: true, pushToTalk: { accelerator: 'Control+Shift+Space', registered: true } });
    assert.equal(voice.setupTask, null, 'runtime registration clears the reminder');
    assert.equal(voice.settingsAction, 'Voice settings');
    assert.equal(voice.selectedInputDeviceId, '', 'Windows default microphone needs no explicit device selection');
    voice.setState('blocked', 'Simulator not connected.');
    assert.equal(voice.setupTask, null, 'MSFS disconnection is not a setup failure');
    voice.applyRuntimeInfo({ enabled: false, pushToTalk: { accelerator: 'Control+Shift+Space' } });
    voice.setState('disabled');
    assert.equal(voice.setupTask, null, 'deliberately disabling configured voice does not nag');
    assert.equal(voice.settingsAction, 'Voice settings', 'turning configured voice off does not imply first-time setup');
    voice.applyRuntimeInfo({ available: false, enabled: true, error: 'Model missing' });
    voice.setState('unavailable');
    assert.equal(voice.setupTask.action, 'Check voice setup', 'local runtime failures remain actionable');
    voice.setBridgeAvailable(false);
    assert.equal(voice.setupTask, null, 'remote browsers never advertise desktop-only voice setup');
  });

  await test('shortcut recording is transient setup ownership and blocks capture and helper retry', async () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore(); voice.setBridgeAvailable(true); voice.setState('ready');
    const info = { available: true, enabled: true, engine: { state: 'ready' }, shortcutRecording: { active: true },
      pushToTalk: { helperState: 'failed', retryable: true, accelerator: 'Control+F8' } };
    voice.applyRuntimeInfo(info);
    assert.equal(voice.ready, false); assert.equal(voice.pushToTalkRetryVisible, false);
    assert.equal(voice.setupTask, null, 'intentional setup does not claim push to talk failed');
    const calls = [];
    voice.bindRuntime({ beginShortcutRecording: async () => { calls.push('begin'); return true; },
      endShortcutRecording: async () => { calls.push('end'); return true; } });
    assert.equal(await voice.beginShortcutRecording(), true);
    assert.equal(await voice.endShortcutRecording(), true);
    assert.deepEqual(calls, ['begin', 'end']);
    voice.applyRuntimeInfo({ ...info, shortcutRecording: { active: false }, pushToTalk: { registered: true } });
    assert.equal(voice.ready, true);
    voice.applyRuntimeInfo({ available: true, enabled: true });
    assert.equal(voice.shortcutRecording.active, false, 'ordinary runtime updates cannot retain stale setup ownership');
  });

  await test('a controller-only binding counts as configured voice setup', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    voice.setBridgeAvailable(true);
    voice.setState('ready');
    const pushToTalk = { controllerEnabled: true, accelerator: '', registered: true,
      controller: { binding: { label: 'Controller', button: 15 }, state: 'ready', error: '' } };
    voice.applyRuntimeInfo({ available: true, enabled: true, pushToTalk });
    assert.equal(voice.setupTask, null);
    voice.applyRuntimeInfo({ enabled: false, pushToTalk: { ...pushToTalk, registered: false } });
    assert.equal(voice.setupTask, null, 'turning off configured voice does not suggest first-time setup');
    voice.applyRuntimeInfo({ available: true, enabled: true, pushToTalk: { ...pushToTalk, registered: false } });
    assert.equal(voice.setupTask.action, 'Check voice setup', 'failed registration is a configured binding needing attention');
    assert.notEqual(voice.setupTask.optional, true);
    voice.applyRuntimeInfo({ enabled: false, pushToTalk: { ...pushToTalk, controllerEnabled: false, registered: false } });
    assert.equal(voice.setupTask.optional, true, 'a gated-off binding is inert');
    voice.applyRuntimeInfo({ available: true, enabled: true, pushToTalk: { controllerEnabled: true, registered: false } });
    assert.equal(voice.setupTask.detail, 'Choose a keyboard shortcut or controller button.');
  });

  await test('voice command results stay retryable while acknowledgement remains visible', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();

    assert.equal(voice.runtime.readback.selectedEngine, 'windows-sapi');
    assert.equal(voice.runtime.shortcut, '', 'voice should not claim a global shortcut before the user chooses one');

    voice.setState('sending', 'Sending selected heading\u2026');
    assert.equal(voice.ready, false, 'an in-flight backend command should block a second PTT');

    voice.setState('sent', 'Sent selected heading: 270.');
    assert.equal(voice.ready, true, 'confirmed success should leave PTT available for the next command');

    voice.setState('failed', 'Could not send selected heading: 270.');
    assert.equal(voice.ready, true, 'a correlated backend failure should remain immediately retryable');

    voice.setState('unmatched', 'Command not recognized. Nothing was executed.');
    assert.equal(voice.ready, true, 'an unmatched phrase should leave the on-screen PTT available for a retry');

    voice.setState('error', 'Microphone permission was denied.');
    assert.equal(voice.ready, true, 'a capture failure should remain visible without trapping the on-screen PTT');

    voice.setState('transcribed', 'Development transcription complete. Nothing was sent.');
    assert.equal(voice.ready, true, 'development transcription should leave PTT available for another sample');

    assert.equal(voice.runtime.development, false, 'development mode must default off');
    voice.applyRuntimeInfo({
      available: true,
      development: true,
      pushToTalk: {
        accelerator: 'Control+Alt+Space',
        error: 'Shortcut is already in use',
        registered: false,
      },
    });
    assert.equal(voice.runtime.development, true, 'only explicit main-process runtime info should enable development mode');
    assert.equal(voice.runtime.shortcutRegistered, false, 'failed global shortcut registration should remain visible in the voice store');
    assert.equal(voice.runtime.shortcutError, 'Shortcut is already in use', 'the registration error should remain available to readiness UI');
    assert.equal(voice.runtime.readbackError, '', 'runtime info without readback state should not invent a readback failure');
    voice.applyRuntimeInfo({ available: true, readback: { available: true, lastError: 'Readback exited with code 1: Audio device unavailable', local: true } });
    assert.equal(voice.runtime.readback.selectedEngine, 'windows-sapi', 'runtime info without an engine uses the lightweight default');
    assert.equal(voice.runtime.readbackError, 'Readback exited with code 1: Audio device unavailable', 'a failed spoken readback should be visible in the voice store');
    voice.applyRuntimeInfo({ readback: { selectedEngine: 'kokoro', selectedVoice: 'bf_emma' } });
    voice.applyRuntimeInfo({ enabled: true });
    assert.equal(voice.runtime.readback.selectedEngine, 'kokoro', 'saved runtime selection overrides the default and survives partial updates');
    assert.equal(voice.runtime.readback.selectedVoice, 'bf_emma');

    voice.setState('blocked', 'Simulator not connected.');
    assert.equal(voice.ready, false, 'an unavailable aircraft-control gate should still disable PTT');
  });

  await test('voice store ignores retired joystick state even if an old capability flag is set', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    for (const joystickAvailable of [true, false, undefined]) {
      voice.applyRuntimeInfo({ enabled: true, available: true, pushToTalk: {
        accelerator: 'Control+Alt+Space', registered: true, joystickAvailable,
        joystick: { vendorId: '044F', productId: 'B10A', button: 5 }, joystickConnected: true,
      } });
      assert.equal('joystickAvailable' in voice.runtime, false);
      assert.equal('joystick' in voice.runtime, false);
      assert.equal('joystickConnected' in voice.runtime, false);
      assert.equal(voice.runtime.shortcutRegistered, true);
    }
  });

  await test('microphone setup failures remain visible after optional dismissal and clear when voice is disabled', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    voice.setBridgeAvailable(true);
    voice.setupDismissed = true;
    const runtime = { available: true, enabled: true, pushToTalk: { accelerator: 'Control+F8', registered: true } };
    voice.applyRuntimeInfo(runtime);
    voice.setState('blocked', 'MSFS is disconnected.');
    voice.setInputDevicesError('Microphone access denied.');
    assert.equal(voice.setupReminder.action, 'Check voice setup');
    voice.dismissSetup();
    assert.ok(voice.setupReminder, 'a microphone error is not an optional reminder');
    voice.applyRuntimeInfo(runtime);
    assert.equal(voice.inputDevicesError, 'Microphone access denied.', 'runtime replay does not clear microphone failure');
    voice.setInputDevicesError('x'.repeat(400));
    assert.equal(voice.inputDevicesError.length, 240);
    voice.applyRuntimeInfo({ ...runtime, enabled: false });
    assert.equal(voice.inputDevicesError, '');
    assert.equal(voice.setupReminder, null);
  });

  await test('voice preferences stay bounded and delegate to the active runtime', () => {
    resetStoreTestContext();
    const voice = useVoiceControlStore();
    const calls = [];
    voice.bindRuntime({
      refreshInputDevices: () => calls.push(['refresh']),
      setInputDevice: (value) => calls.push(['device', value]),
      setSpokenReadbacks: (value) => calls.push(['readbacks', value]),
    });

    voice.setInputDevices([
      { deviceId: 'usb-mic', label: 'USB headset' },
      { deviceId: 'usb-mic', label: 'Duplicate' },
      { deviceId: '', label: 'Missing ID' },
    ]);
    assert.deepEqual(voice.inputDevices, [{ deviceId: 'usb-mic', label: 'USB headset' }]);
    voice.selectInputDevice('usb-mic');
    voice.toggleSpokenReadbacks(false);
    voice.refreshInputDevices();
    assert.deepEqual(calls, [
      ['device', 'usb-mic'],
      ['readbacks', false],
      ['refresh'],
    ]);
  });

  await test('aircraft-specific store scopes snapshots to the active profile revision and resets safely', () => {
    resetStoreTestContext();
    const aircraftSpecific = useAircraftSpecificStore();

    aircraftSpecific.applyProfile({
      id: 'pmdg-737',
      namespace: 'bundled',
      simulator: 'msfs',
      _profileKey: 'bundled/msfs/pmdg-737',
      profileRevision: 12,
      aircraftSpecificTemplateId: 'pmdg-737',
    });
    assert.equal(aircraftSpecific.hasTemplate, true, 'supported profiles should activate their trusted template');
    const requestedActions = [];
    aircraftSpecific.bindRuntimeActions({
      requestAction(actionId, options) {
        requestedActions.push({ actionId, options });
        return true;
      },
    });

    const staleRevisionAccepted = aircraftSpecific.ingestState({
      profileKey: 'bundled/msfs/pmdg-737',
      profileRevision: 11,
      templateId: 'pmdg-737',
      available: true,
      sourceStatus: { overall: 'connected', sources: { lvar: 'connected' } },
      values: { 'afds.cmdA': true },
    });
    assert.equal(staleRevisionAccepted, false, 'snapshots from a stale profile revision should be ignored');
    assert.deepEqual(aircraftSpecific.values, {}, 'rejected snapshots should not leak previous-aircraft values');

    const accepted = aircraftSpecific.ingestState({
      profileKey: 'bundled/msfs/pmdg-737',
      profileRevision: 12,
      templateId: 'pmdg-737',
      available: true,
      sourceStatus: {
        overall: 'connected',
        sources: { lvar: 'stale', sdk: 'connected' },
      },
      values: { 'afds.cmdA': true, 'afds.cmdB': false },
      unavailable: ['gear.noseSafe'],
      actionCapabilities: { 'apu.start': true, 'apu.stop': false, 'mcp.heading.set': true },
      dependencies: {
        mobiflightEventModule: {
          required: true,
          connected: false,
          status: 'missing',
          scope: 'all-controls',
          error: 'must be removed',
        },
        forgedDependency: { required: true },
      },
      updatedAt: '2026-07-13T02:00:00.000Z',
    });
    assert.equal(accepted, true, 'matching snapshots should be accepted');
    assert.equal(aircraftSpecific.values['afds.cmdB'], false, 'explicit false values should remain distinct from unavailable values');
    assert.deepEqual(aircraftSpecific.unavailable, ['gear.noseSafe'], 'field-level unavailable state should be retained');
    assert.equal(aircraftSpecific.sourceStatus, 'connected', 'templates should receive only the provider-neutral aggregate status');
    assert.deepEqual(aircraftSpecific.sourceStatuses, { lvar: 'stale', sdk: 'connected' }, 'provider health should remain available to the shell for diagnostics');
    assert.deepEqual(aircraftSpecific.dependencies, {
      mobiflightEventModule: {
        required: true,
        fallbackActive: false,
        connected: false,
        status: 'missing',
        scope: 'all-controls',
      },
    }, 'only the bounded MobiFlight dependency status should reach aircraft components');
    assert.equal(
      aircraftSpecific.controlsSetupRequired,
      true,
      'a missing required control dependency should drive the shared setup indicator',
    );
    assert.equal(aircraftSpecific.requestAction('apu.unknown'), false, 'undeclared aircraft actions should fail closed');
    assert.equal(aircraftSpecific.requestAction('apu.stop'), false, 'explicitly unsupported aircraft actions should fail closed');
    assert.equal(
      aircraftSpecific.requestAction('apu.start', { pendingKey: 'aircraft-specific-group:apu' }),
      true,
      'supported logical actions should delegate to the guarded runtime bridge',
    );
    assert.equal(
      aircraftSpecific.requestAction('mcp.heading.set', {
        pendingKey: 'aircraft-specific-group:mcp.headingDeg',
        value: 275,
      }),
      true,
      'bounded logical input metadata should delegate without exposing an SDK payload',
    );
    assert.deepEqual(
      requestedActions,
      [
        { actionId: 'apu.start', options: { pendingKey: 'aircraft-specific-group:apu' } },
        {
          actionId: 'mcp.heading.set',
          options: { pendingKey: 'aircraft-specific-group:mcp.headingDeg', value: 275 },
        },
      ],
      'the store action bridge should pass only logical action input and UI pending metadata',
    );

    aircraftSpecific.applySimState({ simconnectConnected: true, inMenu: true });
    assert.equal(aircraftSpecific.sourceStatus, 'paused', 'menu state should pause aircraft-specific data');
    assert.deepEqual(aircraftSpecific.values, {}, 'menu state should clear live values');
    assert.deepEqual(aircraftSpecific.actionCapabilities, {}, 'menu state should clear aircraft-specific write capabilities');
    assert.equal(aircraftSpecific.dependencies.mobiflightEventModule.status, 'missing', 'menu pauses should retain the detected optional dependency state');
    assert.equal(aircraftSpecific.controlsSetupRequired, true, 'menu pauses should retain the known setup requirement');
    assert.equal(aircraftSpecific.hasTemplate, true, 'menu pauses should preserve the selected template');

    aircraftSpecific.prepareForAircraftChange();
    assert.equal(aircraftSpecific.hasTemplate, false, 'aircraft changes should remove the previous template until the new profile arrives');
    assert.equal(aircraftSpecific.activeProfileKey, null, 'aircraft changes should clear the previous profile token');
  });

  await test('aircraft controls store centralizes availability, feedback, autopilot readouts, and runtime-bound commands', async () => {
    resetStoreTestContext();
    const controls = useAircraftControlsStore();
    const autopilotPulseIds = [
      'autothrottle',
      'verticalSpeedHold',
      'altitudeHold',
      'machHold',
      'headingHold',
      'flightDirector',
      'apMaster',
      'apDisconnect',
      'app',
      'loc',
      'nav1',
      'ins',
      'backcourse',
    ];

    assert.equal(controls.availability.enabled, false, 'availability should start disabled');
    assert.equal(controls.feedback.actionText, 'No command sent yet.', 'feedback should start with the default action copy');
    assert.equal(controls.autopilot.master, null, 'initial AP master should be unknown until telemetry arrives');
    assert.equal(controls.autopilot.athrActive, null, 'initial A/T state should be unknown until telemetry arrives');
    assert.equal(controls.autopilot.spdDisplay, '---', 'autopilot selectors should start reset');
    assert.equal(controls.isCommandPending({ type: 'control', id: 'gearUp' }), false, 'control pending state should start cleared');
    assert.equal(await controls.requestControlCommand({ type: 'control', id: 'gearUp' }), false, 'control requests should report when no runtime action is bound');
    for (const pulseId of autopilotPulseIds) {
      assert.equal(controls.controlCapabilities.autopilotPulse[pulseId], false, `${pulseId} pulse capability should default closed`);
      assert.equal(controls.isCommandSupported({ type: 'autopilot-pulse', id: pulseId }), false, `${pulseId} should require an explicit active-profile capability`);
    }
    assert.equal(controls.controlCapabilities.lights.landing, false, 'generic light writes should default closed until profile capabilities arrive');
    assert.equal(controls.isCommandSupported({ type: 'light-set', light: 'landing', value: true }), false, 'light commands should require an explicit active-profile capability');

    controls.setAvailability({
      enabled: true,
      reason: 'Controls ready.',
    });
    controls.setFeedback({
      actionText: 'AP master toggle',
      routeText: 'Sending control request...',
      profileText: 'bundled/msfs/generic',
    });
    controls.updateAutopilot({
      master: true,
      athrArmed: true,
      fdActive: true,
      spdHold: true,
      hdgHold: true,
      altHold: false,
      vsHold: true,
      navHold: true,
      apprHold: false,
      lvlChgHold: true,
      spdTarget: 246.8,
      hdgTarget: 87.2,
      altTarget: 12450,
      vsTarget: -702,
    });

    assert.equal(controls.availability.enabled, true, 'availability should be store-backed');
    assert.equal(controls.availability.reason, 'Controls ready.', 'availability reason should be store-backed');
    assert.equal(controls.feedback.profileText, 'bundled/msfs/generic', 'profile feedback should be store-backed');
    assert.equal(controls.autopilot.master, true, 'autopilot master should be store-backed');
    assert.equal(controls.autopilot.athrArmed, true, 'autothrottle armed state should be store-backed');
    assert.equal(controls.autopilot.locHold, true, 'LOC hold should honor the navHold fallback');
    assert.equal(controls.autopilot.flcHold, true, 'FLC hold should be store-backed');
    assert.equal(controls.autopilot.spdDisplay, '247', 'speed selector display should round the MCP target');
    assert.equal(controls.autopilot.hdgDisplay, '087', 'heading selector display should pad the MCP target');
    assert.equal(controls.autopilot.altDisplay, '12,450', 'altitude selector display should be formatted');
    assert.equal(controls.autopilot.vsDisplay, '-702', 'vertical speed selector display should be signed');

    controls.updateAutopilot({
      master: null,
      athrArmed: null,
      athrActive: null,
      fdActive: null,
      spdHold: null,
      hdgHold: null,
      altHold: null,
      vsHold: null,
      locHold: null,
      navHold: null,
      apprHold: null,
      lvlChgHold: null,
    });
    assert.equal(controls.autopilot.master, null, 'unknown AP master should stay unknown instead of becoming false');
    assert.equal(controls.autopilot.athrActive, null, 'unknown A/T active should stay unknown instead of becoming false');
    assert.equal(controls.autopilot.locHold, null, 'unknown LOC/NAV hold should stay unknown instead of becoming false');
    assert.equal(controls.autopilot.flcHold, null, 'unknown FLC hold should stay unknown instead of becoming false');

    controls.updateAutopilot({ spdTarget: null, hdgTarget: null, altTarget: null, vsTarget: null }, { ias: 140, hdg: 91, alt: 12200, vs: -20000 });
    assert.equal(controls.autopilot.spdDisplay, '140', 'missing speed target should fall back to live IAS');
    assert.equal(controls.autopilot.hdgDisplay, '091', 'missing heading target should fall back to live heading');
    assert.equal(controls.autopilot.altDisplay, '12,200', 'missing altitude target should fall back to live altitude');
    assert.equal(controls.autopilot.vsDisplay, '----', 'missing vertical speed target should not fall back to live aircraft V/S');

    controls.updateAutopilot({
      master: true,
      athrArmed: true,
      fdActive: true,
      spdHold: true,
      hdgHold: true,
      altHold: false,
      vsHold: true,
      navHold: true,
      apprHold: false,
      lvlChgHold: true,
      spdTarget: 246.8,
      hdgTarget: 87.2,
      altTarget: 12450,
      vsTarget: -702,
    });
    assert.equal(controls.isCommandDisabled({ type: 'control', id: 'gearUp' }), false, 'available controls should not report disabled while idle');
    controls.applyControlCapabilities({
      surface: {
        gearUp: false,
        parkingBrake: true,
      },
      lights: {
        landing: true,
      },
      autopilot: {
        flightLevelChange: false,
        loc: false,
        heading: false,
      },
      autopilotPulse: {
        autothrottle: false,
        apMaster: true,
        ins: true,
      },
    });
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'gearUp' }), false, 'unsupported surface writes should be capability-gated');
    assert.equal(controls.isCommandDisabled({ type: 'control', id: 'gearUp' }), true, 'unsupported surface writes should render disabled');
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'parkingBrakeSet' }), true, 'explicit parking-brake capability should enable both fixed directions');
    assert.equal(controls.isCommandSupported({ type: 'light-set', light: 'landing', value: true }), true, 'explicit light capability should enable the matching light command');
    assert.equal(controls.setCommandPending({ type: 'light-set', light: 'landing', value: true }), true, 'light writes should reserve one shared pending key per physical light');
    assert.equal(controls.isCommandDisabled({ type: 'light-set', light: 'landing', value: false }), true, 'a pending ON write should block a concurrent OFF write for the same light');
    assert.equal(controls.clearCommandPending('light-set:landing'), true, 'canonical light pending keys should clear cleanly');
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'flcToggle' }), false, 'unsupported AP mode writes should be capability-gated');
    assert.equal(controls.isCommandDisabled({ type: 'control', id: 'flcToggle' }), true, 'unsupported AP mode writes should render disabled');
    assert.equal(controls.isCommandDisabled({ type: 'selector-adjust', mode: 'hdg', action: 'inc10' }), true, 'unsupported selector writes should render disabled');
    assert.equal(controls.isCommandDisabled({ type: 'selector-hold', mode: 'alt' }), false, 'omitted capabilities should keep legacy enabled behavior');
    assert.equal(controls.isCommandSupported({ type: 'autopilot-pulse', id: 'apMaster' }), true, 'explicit pulse capabilities should enable the matching command object');
    assert.equal(controls.isCommandSupported('autopilot-pulse:ins'), true, 'pulse capability lookup should support canonical pending keys');
    assert.equal(controls.isCommandSupported({ type: 'autopilot-pulse', id: 'autothrottle' }), false, 'an explicit false pulse capability should fail closed');
    assert.equal(controls.isCommandSupported({ type: 'autopilot-pulse', id: 'machHold' }), false, 'omitted pulse capabilities should retain their default-closed state');
    assert.equal(controls.setCommandPending({ type: 'autopilot-pulse', id: 'ins' }), true, 'a supported pulse should reserve its canonical pending key');
    assert.equal(controls.setCommandPending('autopilot-pulse:ins'), false, 'a duplicate pulse reservation should be rejected');
    assert.equal(controls.isCommandPending({ type: 'autopilot-pulse', id: 'ins' }), true, 'pulse pending state should resolve from command metadata');
    assert.equal(controls.isCommandDisabled({ type: 'autopilot-pulse', id: 'ins' }), true, 'a pending pulse should disable duplicate UI dispatch');
    assert.equal(controls.clearCommandPending('autopilot-pulse:ins'), true, 'canonical pulse pending keys should clear cleanly');
    assert.equal(controls.isCommandDisabled({ type: 'autopilot-pulse', id: 'ins' }), false, 'clearing pulse pending state should restore a supported command');

    controls.applyControlCapabilities({
      surface: { gearUp: false, parkingBrake: true },
      lights: { landing: true },
      autopilot: { heading: false },
      aircraftCommands: {
        configurationId: 'test-canonical',
        profileKey: 'bundled/msfs/test',
        profileRevision: 8,
        inventory: [
          {
            id: 'surfaces.gear.set',
            label: 'Landing gear',
            group: 'surfaces',
            input: { kind: 'enum', values: ['up', 'down'] },
            supported: true,
            actionIds: ['gear.handle.up', 'gear.handle.down'],
            speech: { patterns: ['gear {value}'] },
          },
          {
            id: 'lights.taxi.set',
            label: 'Taxi lights',
            group: 'lights',
            input: { kind: 'boolean' },
            supported: false,
          },
        ],
        commands: [
          { id: 'surfaces.gear.set', label: 'Landing gear', input: { kind: 'enum', values: ['up', 'down'] } },
          { id: 'flightGuidance.heading.set', label: 'Selected heading', input: { kind: 'number', min: 0, max: 359, step: 1 } },
          {
            id: 'configuration.lights.takeoff',
            label: 'Takeoff lights',
            group: 'presets',
            kind: 'preset',
            description: 'Landing ON · Taxi ON · Strobe ON',
            input: { kind: 'none' },
          },
        ],
      },
      aircraftIntegration: {
        id: 'test-aircraft',
        family: 'Test 737',
        vendor: 'Fixture Aviation',
        templateId: 'test-737',
        fields: [{ id: 'mcp.headingDeg' }],
        actions: [{
          id: 'mcp.heading.set',
          supported: true,
          verification: 'verified',
          input: { type: 'number', min: 0, max: 359, step: 1 },
        }],
      },
    });
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'gearUp' }), true, 'a present catalogue should be authoritative over legacy surface capabilities');
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'parkingBrakeSet' }), false, 'commands absent from the active catalogue should be unavailable even if a legacy capability is true');
    assert.equal(controls.isCommandSupported({ type: 'selector-set', mode: 'hdg' }), true, 'selector availability should resolve through its canonical command ID');
    assert.equal(controls.isCommandSupported({ type: 'light-set', light: 'landing', value: true }), false, 'light availability should resolve through the canonical catalogue');
    assert.equal(controls.isCommandSupported('flightGuidance.heading.set'), true, 'canonical IDs should be accepted directly by the shared support check');
    assert.equal(
      controls.isCommandSupported({ type: 'canonical', commandId: 'configuration.lights.takeoff', input: {} }),
      true,
      'catalogue-driven quick actions should resolve support through their canonical command ID',
    );
    assert.equal(controls.getAircraftCommand('configuration.lights.takeoff').kind, 'preset', 'preset presentation metadata should survive catalogue ingestion');
    assert.equal(
      controls.getAircraftCommand('configuration.lights.takeoff').description,
      'Landing ON · Taxi ON · Strobe ON',
      'aircraft-specific preset descriptions should survive catalogue ingestion',
    );
    assert.equal(controls.aircraftCommandCatalogue.inventory.length, 2, 'the complete command inventory should survive capability ingestion');
    assert.deepEqual(
      controls.aircraftCommandCatalogue.inventory[0].actionIds,
      ['gear.handle.up', 'gear.handle.down'],
      'canonical settings should retain their aircraft-specific mappings for guide de-duplication',
    );
    assert.equal(controls.aircraftCommandCatalogue.inventory[1].supported, false, 'unsupported configured settings should remain visible in the guide inventory');
    assert.equal(controls.aircraftIntegration.family, 'Test 737', 'aircraft identity should survive integration inventory ingestion');
    assert.equal(controls.aircraftIntegration.fields[0].id, 'mcp.headingDeg', 'integration readbacks should survive inventory ingestion');
    assert.equal(controls.aircraftIntegration.actions[0].verification, 'verified', 'integration control verification should survive inventory ingestion');
    controls.applyControlCapabilities({});
    assert.equal(controls.aircraftCommandCatalogue.inventory.length, 0, 'empty capabilities should clear stale command inventory');
    assert.equal(controls.aircraftIntegration.id, '', 'empty capabilities should clear stale aircraft integration identity');

    controls.setCommandPending({ type: 'selector-adjust', mode: 'hdg', action: 'inc10' });
    controls.prepareForAircraftChange('Switching aircraft.');
    assert.equal(controls.feedback.routeText, 'Switching aircraft.', 'aircraft change reset should explain profile capability refresh');
    assert.equal(controls.feedback.profileText, 'Detecting active profile...', 'aircraft change reset should clear stale profile feedback');
    assert.equal(controls.isCommandPending({ type: 'selector-adjust', mode: 'hdg', action: 'inc10' }), false, 'aircraft change reset should clear pending commands from the previous aircraft');
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'gearUp' }), false, 'surface controls should be gated while the replacement profile is unknown');
    assert.equal(controls.isCommandSupported({ type: 'control', id: 'autopilotMasterToggle' }), false, 'AP controls should be gated while the replacement profile is unknown');
    assert.equal(controls.isCommandSupported({ type: 'light-set', light: 'landing', value: true }), false, 'light controls should be gated while the replacement profile is unknown');
    assert.equal(controls.isCommandSupported({ type: 'autopilot-pulse', id: 'apMaster' }), false, 'momentary AP keys should stay gated while the replacement profile is unknown');
    controls.applyControlCapabilities({});

    controls.setCommandPending({ type: 'control', id: 'gearUp' });
    assert.equal(controls.isCommandPending({ type: 'control', id: 'gearUp' }), true, 'pending commands should be tracked by command metadata');
    assert.equal(controls.isCommandDisabled({ type: 'control', id: 'gearUp' }), true, 'pending commands should report disabled through the store');
    controls.clearCommandPending({ type: 'control', id: 'gearUp' });
    assert.equal(controls.isCommandPending({ type: 'control', id: 'gearUp' }), false, 'clearing pending commands should restore idle state');

    const requestedCommands = [];
    controls.bindCommandAction(async (command, options) => {
      requestedCommands.push({ command, options });
      return true;
    });
    assert.equal(controls.commandActionBound, true, 'runtime-bound control actions should report as bound');
    assert.equal(
      await controls.requestControlCommand({ type: 'control', id: 'autopilotMasterToggle' }, { source: 'component' }),
      true,
      'store-backed control requests should delegate to the runtime action',
    );
    assert.deepEqual(
      requestedCommands,
      [{ command: { type: 'control', id: 'autopilotMasterToggle' }, options: { source: 'component' } }],
      'delegated control requests should preserve the command payload and options',
    );

    controls.bindCommandAction(null);
    assert.equal(controls.commandActionBound, false, 'clearing runtime-bound control actions should reset the bound flag');

    controls.resetAutopilot();
    assert.equal(controls.autopilot.master, null, 'resetAutopilot should clear AP master back to unknown');
    assert.equal(controls.autopilot.fdActive, null, 'resetAutopilot should clear FD state back to unknown');
    assert.equal(controls.autopilot.spdDisplay, '---', 'resetAutopilot should restore selector defaults');

    controls.resetFeedback();
    assert.equal(controls.feedback.routeText, 'Waiting for first write.', 'resetFeedback should restore default route copy');
    controls.setCommandPending('control:autopilotMasterToggle');
    controls.resetPendingCommands();
    assert.equal(controls.isCommandPending('control:autopilotMasterToggle'), false, 'resetPendingCommands should clear tracked command state');
  });

  console.log('\n--- feedback store ---\n');
  await test('feedback store exposes app-wide toast state', () => {
    resetStoreTestContext();
    const feedback = useFeedbackStore();

    assert.equal(feedback.toastTitle, 'Completed', 'toast title should start with fallback copy');
    assert.match(feedback.toastClass, /hidden/, 'toast should start hidden');

    feedback.showToast({
      kind: 'error',
      title: 'Action failed',
      message: 'Unable to save the profile.',
    });
    assert.equal(feedback.toastTitle, 'Action failed', 'toast title should render from state');
    assert.equal(feedback.toastMessage, 'Unable to save the profile.', 'toast message should render from state');
    assert.match(feedback.toastClass, /app-feedback-toast--error/, 'toast kind should drive the tone class');
    assert.doesNotMatch(feedback.toastClass, /hidden/, 'visible toast should not include hidden');

    feedback.setToastEntered(true);
    assert.match(feedback.toastClass, /is-visible/, 'entered toast should include animation class');

    feedback.hideToast();
    assert.match(feedback.toastClass, /hidden/, 'hidden toast should include hidden class');
    assert.doesNotMatch(feedback.toastClass, /is-visible/, 'hidden toast should clear visible class');
  });

  console.log('\n--- landing store ---\n');
  await test('takeoff store tracks pending liftoff, scored card and session reset', () => {
    resetStoreTestContext();
    const takeoff = useTakeoffStore();

    assert.equal(takeoff.cardVisible, false, 'takeoff card should start hidden');
    assert.equal(takeoff.waitingVisible, true, 'takeoff waiting state should start visible');
    assert.equal(takeoff.preview.available, false, 'overview preview starts unavailable');

    assert.equal(takeoff.handleTakeoffMessage({ type: 'takeoff', final: false, iasKts: 141 }), false, 'the liftoff packet does not show a card');
    assert.equal(takeoff.pending, true, 'the liftoff packet marks the climb-out as pending');
    assert.equal(takeoff.cardVisible, false, 'no card until scored');
    assert.match(takeoff.waitingDescription, /Measuring the climb/, 'waiting copy explains the pending state');
    assert.match(takeoff.preview.status, /Measuring the climb/, 'overview preview explains the pending state');

    takeoff.handleTakeoffMessage({ type: 'takeoff', final: false, settled: true, hopCount: 1 });
    assert.equal(takeoff.pending, true, 'a settle-back keeps the takeoff pending');
    assert.match(takeoff.waitingDescription, /Settled back onto the runway/, 'waiting copy explains the settle-back');
    assert.match(takeoff.preview.status, /Settled back onto the runway/, 'overview preview explains the settle-back');

    takeoff.handleTakeoffMessage({ type: 'takeoff', final: false, cancelled: true, reason: 'aircraft_changed' });
    assert.equal(takeoff.pending, false, 'a cancelled takeoff clears the pending state');
    assert.equal(takeoff.pendingSettled, false, 'a cancelled takeoff clears the settle-back state');
    assert.match(takeoff.waitingDescription, /No takeoff recorded/, 'waiting copy returns to idle after a cancel');

    takeoff.handleTakeoffMessage({ type: 'takeoff', final: false, iasKts: 141 });
    const applied = takeoff.handleTakeoffMessage({
      type: 'takeoff',
      final: true,
      timestampMs: 1_700_000_000_000,
      icao: 'YSCB',
      runway: '35',
      grade: 'Good',
      score: 95,
      zone: 'Comfortable margin',
      assessment: 'normal',
      runwayUse: { grade: 'Good', score: 95, zone: 'Comfortable margin', liftoffDistanceFt: 4000, remainingFt: 2000, usedPct: 66.7, runwayLengthFt: 6000, beyondRunwayEnd: false },
      roll: { distanceFt: 3800, durationS: 30, startSource: 'standstill' },
      liftoff: { iasKts: 140, gsKts: 138, pitchDeg: 8.5, flapsNotch: 1 },
      screenHeight: { heightFt: 35, reached: true, elapsedS: 4, remainingFt: 1000 },
      rotation: { rateDegS: 2.5, maxPitchDeg: 12 },
      lateral: { liftoffOffsetFt: 4, liftoffOffsetSide: 'center', score: 100, grade: 'Perfect', verified: true },
      heading: { liftoffDeviationDeg: 0.4, liftoffDeviationSide: 'center' },
      flags: [],
      crosswind: 3,
      windSpeed: 5,
      windDirectionTrueDeg: 40,
    });
    assert.equal(applied, true, 'the scored packet applies the card');
    assert.equal(takeoff.pending, false, 'scoring clears the pending state');
    assert.equal(takeoff.cardVisible, true, 'card visibility is store-backed');
    assert.equal(takeoff.waitingVisible, false, 'waiting state inverts with the card');
    assert.equal(takeoff.takeoffCard.gradeText, 'GOOD');
    assert.equal(takeoff.takeoffCard.runwayUse.remainingText, '2,000 ft');
    assert.equal(takeoff.takeoffGradeStyle.color, '#10b981');
    assert.equal(takeoff.preview.available, true);
    assert.equal(takeoff.preview.runway, 'YSCB 35');
    assert.equal(takeoff.preview.status, 'Latest takeoff report is ready.');

    assert.equal(takeoff.handleTakeoffMessage({ type: 'takeoff' }), false, 'a packet without a final flag is ignored');
    assert.equal(takeoff.cardVisible, true, 'ignored packets do not hide the card');

    takeoff.resetTakeoffCard();
    assert.equal(takeoff.cardVisible, false, 'session reset hides the card');
    assert.equal(takeoff.waitingVisible, true, 'session reset restores the waiting state');
    assert.equal(takeoff.pending, false, 'session reset clears pending');
    assert.equal(takeoff.takeoffCard.gradeText, '--', 'session reset clears the card');
  });

  await test('takeoff report belongs to its flight across end, reconnect and a new flight', () => {
    resetStoreTestContext();
    const takeoff = useTakeoffStore();
    takeoff.handleFlightTime({ active: true, startedAt: 'flight-one' });
    takeoff.handleTakeoffMessage({ final: true, grade: 'Good' });
    takeoff.handleFlightTime({ active: false });
    takeoff.handleFlightTime({ active: true, startedAt: 'flight-one' });
    assert.equal(takeoff.cardVisible, true, 'end and same-flight updates retain the report');
    takeoff.resetTakeoffCard();
    takeoff.handleFlightTime({ active: true, startedAt: 'flight-one' });
    takeoff.handleTakeoffMessage({ final: true, grade: 'Good' });
    takeoff.handleFlightTime({ active: true, startedAt: 'flight-two' });
    assert.equal(takeoff.cardVisible, false, 'a new flight cannot show the previous result');
    assert.equal(takeoff.takeoffCard.gradeText, '--', 'a new flight clears the previous card');
  });

  await test('landing store tracks landing card and waiting-state visibility', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    assert.equal(landing.cardVisible, false, 'landing card should start hidden');
    assert.equal(landing.waitingVisible, true, 'landing waiting state should start visible');

    landing.setLandingCardVisible(true);
    assert.equal(landing.cardVisible, true, 'landing card visibility should be store-backed');
    assert.equal(landing.waitingVisible, false, 'landing waiting state should invert with the card visibility');

    landing.setLandingCardVisible(false);
    assert.equal(landing.cardVisible, false, 'landing card visibility should be resettable through the store');
    assert.equal(landing.waitingVisible, true, 'landing waiting state should reappear when the card is hidden');
  });

  await test('landing store tracks landing debrief modal state', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.openLandingModal({ loading: true });
    assert.equal(landing.landingModalOpen, true, 'landing modal should open through store state');
    assert.equal(landing.landingModalLoading, true, 'landing modal should expose loading state');
    assert.equal(landing.landingModalError, '', 'opening a loading modal should clear stale errors');

    landing.setLandingModalError('Could not load landing details');
    assert.equal(landing.landingModalOpen, true, 'landing modal should stay open when an error is published');
    assert.equal(landing.landingModalLoading, false, 'landing modal error should clear loading state');
    assert.equal(landing.landingModalError, 'Could not load landing details', 'landing modal should store the error copy');

    landing.closeLandingModal();
    assert.equal(landing.landingModalOpen, false, 'landing modal should close through store state');
    assert.equal(landing.landingModalError, '', 'closing the landing modal should clear modal errors');
  });

  await test('landing store renders unavailable touchdown rate and grade conservatively', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({ final: true, vs: null, grade: null });
    assert.equal(landing.landingCard.vsText, '--', 'null touchdown rate must not render as zero');
    assert.equal(landing.landingCard.gradeText, '--', 'null touchdown rate must not render a grade');
    landing.applyLandingCardMessage({ final: true, vs: 150, grade: 'PERFECT', color: '#22c55e' });
    assert.equal(landing.landingCard.vsText, '--', 'non-descending touchdown rate must not be displayed');
    assert.equal(landing.landingCard.gradeText, '--', 'non-descending touchdown rate must not retain a legacy grade');
    assert.equal(landing.landingCard.vsColor, 'inherit', 'non-descending touchdown rate must not retain a success color');
  });

  await test('landing store uses recorded bounce and lateral grades when legacy scores are null', () => {
    resetStoreTestContext();
    const landing = useLandingStore();
    landing.applyLandingCardMessage({
      touchdownDistance: {
        lateralOffsetFt: 5,
        lateralOffsetGrade: 'Perfect',
        lateralOffsetScore: null,
        bounceCount: 0,
        bounceGrade: 'Clean',
        bounceScore: null,
      },
    });
    assert.equal(landing.landingCard.touchdown.lateralGradeTone, 'text-green-400');
    assert.equal(landing.landingCard.touchdown.bounceGradeTone, 'text-green-400');

    landing.applyLandingCardMessage({
      touchdownDistance: { bounceCount: 1, bounceGrade: 'Single Bounce', bounceScore: null },
    });
    assert.equal(landing.landingCard.touchdown.bounceGradeTone, 'text-amber-500');
  });

  await test('landing store preserves unavailable rollout measurements instead of displaying zero', () => {
    resetStoreTestContext();
    const landing = useLandingStore();
    // analyzeRollout emits these nulls for two level, on-ground samples when
    // runway geometry and a sustained bank-rate measurement are unavailable.
    const rolloutAnalysis = {
      assessment: 'normal',
      maxBankDeg: 0,
      maxBankRateDegS: null,
      maxHeadingDeviationDeg: null,
      maxHeadingDeviationSide: null,
      maxLateralOffsetFt: null,
      maxLateralOffsetSide: null,
      minRunwayEdgeMarginFt: null,
      conservativeRunwayEdgeMarginFt: null,
      lateralDataQuality: 'unavailable',
      flags: [],
    };
    landing.applyLandingCardMessage({ rolloutAnalysis });
    const metricValues = () => Object.fromEntries(landing.landingCard.rollout.metrics.map(({ key, value }) => [key, value]));
    assert.deepEqual(metricValues(), {
      bank: '0.0 deg',
      'bank-rate': '--',
      heading: '--',
      lateral: '--',
      'edge-margin': '--',
    });
    landing.applyLandingCardMessage({
      rolloutAnalysis: {
        ...rolloutAnalysis,
        maxBankRateDegS: 0,
        maxHeadingDeviationDeg: 0,
        maxLateralOffsetFt: 0,
        minRunwayEdgeMarginFt: 0,
      },
    });
    assert.deepEqual(metricValues(), {
      bank: '0.0 deg',
      'bank-rate': '0.0 deg/s',
      heading: '0.0 deg',
      lateral: '0 ft',
      'edge-margin': '0 ft',
    });
  });

  await test('landing store formats landing-card summary, metrics, and in-flight rows', async () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({
      final: true,
      vs: -467.3,
      color: '#00ff88',
      grade: 'Firm',
      gforce: 1.23,
      icao: 'YSSY',
      runway: '34L',
      iasKts: 136,
      gsKts: 142,
      crosswind: -8,
      windSpeed: 12,
      windDirectionTrueDeg: 240,
      approachType: 'ILS',
      pitchDeg: 3.1,
      bankDeg: -1.4,
      centerlineDev: 0.4,
      touchdownDistance: {
        distanceFt: 305,
        grade: 'Outstanding',
        lateralOffsetFt: 3,
        lateralOffsetGrade: 'Outstanding',
        lateralOffsetScore: 98,
        bounceGrade: 'Clean',
        bounceCount: 0,
        bounceScore: 100,
      },
      rolloutAnalysis: {
        assessment: 'caution',
        maxBankDeg: 3.3,
        maxBankRateDegS: 4.6,
        maxHeadingDeviationDeg: 14.6,
        maxHeadingDeviationSide: 'right',
        maxLateralOffsetFt: 22,
        maxLateralOffsetSide: 'left',
        minRunwayEdgeMarginFt: 53,
        conservativeRunwayEdgeMarginFt: 35,
        lateralDataQuality: 'low',
        lateralUncertaintyFt: 18.2,
        flags: [{ code: 'rollout_bank', label: 'Noticeable bank during rollout' }],
      },
      ultimateStability: { score: 91 },
      flightSummary: {
        max_alt_ft: 12000,
        max_ias_kts: 250,
        go_around_count: 1,
        overspeed_count: 2,
        holding: {
          detected: true,
          confidence: 'HIGH',
          loop_count: 2,
          duration_ms: 702000,
          episode_count: 1,
        },
        insights: {
          time: {
            recorded_time_ms: 7860000,
            airborne_time_ms: 6720000,
            taxi_time_ms: 1080000,
            paused_time_ms: 360000,
          },
          route: { distance_nm: 684, average_ground_speed_kts: 373, coverage_percent: 95 },
          fuel: { burn_gal: 903.3, burn_lbs: 5420, efficiency_gal_per_nm: 1.32, efficiency_lbs_per_nm: 7.9 },
          automation: {
            autopilot_time_ms: 5241600,
            hand_flown_time_ms: 1440000,
            hand_flown_below_1000_ft_ms: 180000,
            autopilot_percent: 78,
            coverage_percent: 99,
          },
          // Summaries saved before 2026-12-13 may still carry cloud, precipitation
          // and rough-air times; the lines that showed them were removed.
          weather: {
            in_cloud_time_ms: 1320000,
            precipitation_time_ms: 480000,
            max_wind_kts: 47,
            coverage_percent: 92,
          },
          configuration: {
            gear_down_recorded: true,
            gear_down_ra_ft: 2140,
            landing_flaps: '30',
            landing_flaps_ra_ft: 1320,
          },
          comfort: { peak_g: 1.31, minimum_g: 0.82, max_bank_deg: 28, rough_air_time_ms: 240000 },
          approach: { duration_ms: 720000, attempt_count: 2, established_distance_nm: 7.4 },
        },
        // Summaries saved before Dutch roll detection was retired may still carry this field.
        dutch_roll: {
          detected: true,
          confidence: 'MEDIUM',
          max_duration_ms: 16400,
          max_bank_deg: 4.2,
          max_yaw_rate_deg_s: 1.4,
        },
        violations: [{ rule_id: 'bank_angle', severity: 'warning', label: 'Bank Angle', duration_ms: 4200 }],
      },
    }, {
      flightUpsetCount: 2,
    });

    assert.equal(landing.cardVisible, true, 'landing-card messages should reveal the landing card');
    assert.equal(landing.waitingVisible, false, 'landing-card messages should hide the waiting state');
    assert.equal(landing.landingCard.gradeText, 'FIRM', 'touchdown headline should use the raw touchdown-rate grade');
    assert.equal(landing.landingCard.gforceText, 'G: 1.23', 'gforce label should be formatted');
    assert.equal(landing.landingCard.airportText, 'YSSY', 'airport label should be stored');
    assert.equal(landing.landingCard.runwayText, 'RWY 34L', 'runway label should be stored');
    assert.equal(landing.landingCard.vsText, '-467', 'vertical-speed label should be rounded and stored');
    assert.equal(landing.landingCard.touchdown.distanceText, '305 ft', 'touchdown distance should be formatted');
    assert.equal(landing.landingCard.touchdown.distanceGradeText, 'Within touchdown zone', 'touchdown position should describe the zone');
    assert.equal(landing.landingCard.approach.stabilityText, 'NO VERDICT', 'an approach score should not invent a gate verdict');
    assert.equal(landing.landingCard.approach.stabilityNoteText, 'Approach score 91%', 'the approach score should remain labelled and secondary');
    assert.equal(landing.landingCard.approach.speedText, '136 kt', 'speed label should be stored');
    assert.equal(landing.landingCard.approach.gsText, 'GS: 142', 'ground-speed label should be stored');
    assert.equal(landing.landingCard.wind.totalText, 'FROM 240°T · 12 kt', 'wind summary should include absolute direction and speed');
    assert.equal(landing.landingCard.wind.directionText, '240°T', 'landing summary should retain the true wind direction');
    assert.equal(landing.landingCard.wind.speedText, '12 kt', 'landing summary should retain touchdown wind speed');
    assert.equal(landing.landingCard.wind.crosswindDetailText, 'XW 8 kt from left', 'landing summary should explain crosswind direction in words');
    assert.equal(landing.landingCard.attitude.pitchText, '+3.1 deg', 'pitch label should be formatted');
    assert.equal(landing.landingCard.attitude.bankText, '1.4 deg L', 'bank label should be formatted');
    assert.equal(landing.landingCard.attitude.centerlineText, 'ALIGNED', 'tiny heading deviations should collapse to ALIGNED');
    assert.equal(landing.landingCard.attitude.upsetCountText, '2', 'upset count should be stored');
    assert.equal(landing.landingCard.rollout.visible, true, 'rollout analysis should reveal its separate landing-card section');
    assert.equal(landing.landingCard.rollout.assessmentText, 'CAUTION', 'rollout assessment should be normalized');
    assert.equal(landing.landingCard.rollout.metrics[0].value, '3.3 deg', 'rollout peak bank should be formatted');
    assert.equal(
      landing.landingCard.rollout.metrics.find((metric) => metric.key === 'edge-margin')?.value,
      '35 ft',
      'rollout card should use the uncertainty-adjusted runway-edge margin',
    );
    assert.match(landing.landingCard.rollout.noteText, /coordinate uncertainty/, 'low-precision lateral data should be disclosed');
    assert.equal(landing.landingCard.inflight.visible, true, 'flight summary should reveal the in-flight section');
    assert.equal(landing.landingCard.inflight.stats.length, 12, 'in-flight stats should be normalized into display rows');
    const statText = (stat) => [stat.label, stat.value, stat.detail];
    assert.deepEqual(statText(landing.landingCard.inflight.stats[0]), ['Max altitude', '12,000 ft', ''], 'single-value stats should carry no detail');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[2]), ['Airborne', '1h 52m', 'Taxi 18m 0s · Paused 6m 0s'], 'flight time should lead with airborne time, then taxi and paused time');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[3]), ['Distance', '684 NM', 'Avg GS 373 kt · Coverage 95%'], 'route should disclose partial coverage');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[4]), ['Fuel used', '5,420 lb', '7.9 lb/NM'], 'fuel should include burn and efficiency');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[5]), ['Autopilot', '78%', 'Hand-flown 24m 0s · 3m 0s below 1,000 ft · Coverage 99%'], 'automation should disclose partial coverage');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[6]), ['Max wind', '47 kt', 'Coverage 92%'], 'weather should show wind only and disclose partial coverage');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[7]), ['Configuration', 'Gear 2,140 ft AGL', 'Flaps 30 at 1,320 ft AGL'], 'configuration should include gear and landing-flap milestones');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[8]), ['Flight comfort', 'Peak 1.31 G', 'Max bank 28°'], 'comfort should include G and bank only');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[9]), ['Approach', 'Final 12m 0s', 'ILS · 2 attempts · Started 7.4 NM out'], 'approach should include type, duration, attempts, and distance');
    assert.deepEqual(statText(landing.landingCard.inflight.stats[11]), ['Possible holding', '2 loops', '11m 42s'], 'holding stat should include loop count and duration');
    assert(
      !landing.landingCard.inflight.stats.some((stat) => stat.key === 'dutch-roll' || stat.label === 'Dutch Roll'),
      'retired Dutch roll summaries in saved flights should not render a stat',
    );
    assert.equal(landing.landingCard.inflight.violations.length, 2, 'overspeed and explicit violations should be normalized into display rows');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: {
        distanceFt: 2966,
        grade: 'Acceptable',
        tdzAchieved: true,
      },
    });
    assert.equal(landing.landingCard.touchdown.distanceText, '2,966 ft', 'late touchdown distance should remain visible');
    assert.equal(landing.landingCard.touchdown.distanceGradeText, 'Late in touchdown zone', '2,966 ft with an Acceptable grade is late in the zone, not a first-1,000-ft failure');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        bounceGrade: 'Repeated Bounces',
        bounceCount: 3,
        bounceScore: 42,
      },
    });
    assert.equal(landing.landingCard.touchdown.bounceText, '3x', 'repeated-bounce landings should show the count');
    assert.equal(landing.landingCard.touchdown.bounceTone, 'text-red-400', 'repeated bounces should use danger tone');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        bounceGrade: 'Porpoise',
        bounceCount: 0,
        bounceScore: 20,
      },
    });
    assert.equal(landing.landingCard.touchdown.bounceText, '4x', 'porpoise grade should imply a non-clean count on the landing card');
    assert.equal(landing.landingCard.touchdown.bounceTone, 'text-red-400', 'porpoise grade should use danger tone');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: {
        distanceFt: 600,
        bounceCount: 2,
      },
    });
    assert.equal(landing.landingCard.touchdown.bounceText, '2x', 'count-only bounce data should still render on the landing card');
    assert.equal(landing.landingCard.touchdown.bounceGradeText, 'Multiple Bounces', 'count-only bounce data should infer the backend grade label');
    assert.equal(landing.landingCard.touchdown.bounceGradeTone, 'text-amber-500', 'missing bounce scores should tone inferred moderate bounces from the grade');

    landing.setStabilityBreakdown({
      metrics: [{
        key: 'speed_ok',
        label: 'Airspeed',
        valueText: '82%',
        valueClass: 'text-warning',
        backgroundClass: 'bg-warning/10',
        explanation: 'A little fast through the gate',
        tooltip: 'IAS within +/-5 kt of the gate-sample IAS - click for details',
        modal: {
          label: 'Airspeed',
          scoreText: 'Score: 82%',
          descriptionText: 'IAS should stay near the gate speed.',
          criteriaText: 'Within +/-5 kt.',
          detailText: 'Observed 8 kt above target.',
        },
      }],
      samplesText: '34',
    });
    assert.equal(landing.stabilityBreakdownVisible, true, 'stability breakdown should become visible when metric rows are provided');
    assert.equal(landing.stabilityMetrics.length, 1, 'stability metric rows should be stored');
    assert.equal(landing.stabilitySamplesText, '34', 'stability sample summary should be stored');

    landing.openStabilityMetricModal(landing.stabilityMetrics[0].modal);
    assert.equal(landing.stabilityMetricModal.open, true, 'stability metric modal should open from store state');
    assert.equal(landing.stabilityMetricModal.title, 'Airspeed', 'stability metric modal should store its title');
    assert.equal(landing.stabilityMetricModal.detailVisible, true, 'stability metric modal should expose observed detail when present');
    landing.closeStabilityMetricModal();
    assert.equal(landing.stabilityMetricModal.open, false, 'stability metric modal should close through the store');

    landing.setApproachProfile({
      svgHtml: '<svg viewBox="0 0 10 10"><path d="M0 10 L10 0" /></svg>',
      gateLabel: 'Gate: 1000 ft above thr',
    });
    landing.setTopdownProfile({
      svgHtml: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="2" /></svg>',
    });
    assert.equal(landing.approachProfile.visible, true, 'approach profile should become visible when SVG content exists');
    assert.equal(landing.approachProfile.gateLabel, 'Gate: 1000 ft above thr', 'approach profile gate label should be stored');
    assert.equal(landing.topdownProfile.visible, true, 'top-down profile should become visible when SVG content exists');

    landing.resetLandingCard();
    assert.equal(landing.cardVisible, false, 'resetLandingCard should hide the landing card');
    assert.equal(landing.landingCard.gradeText, '--', 'resetLandingCard should restore default card copy');
    assert.equal(landing.landingCard.inflight.visible, false, 'resetLandingCard should hide in-flight rows');
    assert.equal(landing.stabilityBreakdownVisible, false, 'resetLandingCard should hide stability breakdown rows');
    assert.equal(landing.approachProfile.visible, false, 'resetLandingCard should hide rendered approach profile content');
    assert.equal(landing.topdownProfile.visible, false, 'resetLandingCard should hide rendered top-down profile content');
  });

  await test('landing store keeps touchdown, approach, bounce, and TDZ facts independent', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({
      final: true,
      vs: -243,
      grade: 'PERFECT',
      touchdownDistance: {
        distanceFt: 600,
        grade: 'Outstanding',
        bounceGrade: 'Clean',
        bounceCount: 0,
      },
      ultimateStability: {
        verdict: 'unstable',
        score: 84,
        gateStable: false,
        gateFailures: ['speed_ok', 'vs_ok', 'glidepath_ok'],
      },
    });

    assert.equal(landing.landingCard.gradeText, 'PERFECT', 'an unstable approach must not rewrite the touchdown-rate grade');
    assert.equal(landing.landingCard.gradeColor, '#00e070', 'the touchdown-rate grade should keep its own tone');
    assert.equal(landing.landingCard.touchdown.distanceText, '600 ft', 'the touchdown distance should stay visible beside the grade');
    assert.equal(landing.landingCard.approach.stabilityText, 'UNSTABLE', 'gate verdict should lead the approach tile');
    assert.equal(landing.landingCard.approach.stabilityTone, 'text-red-400', 'unstable should use a danger tone');
    assert.equal(
      landing.landingCard.approach.stabilityNoteText,
      '3 serious findings · Approach score 84%',
      'aggregate score should be secondary to the gate verdict and failed checks',
    );
    assert.equal(landing.landingCard.touchdown.bounceText, 'Clean', 'the clean bounce result should remain a peer fact');

    landing.applyLandingCardMessage({
      final: true,
      vs: -177,
      grade: 'GOOD',
      ultimateStability: {
        score: 96,
        gateStable: false,
        gateFailures: ['thrust_unstable_after_gate'],
        breakdown: { thrust_ok: 79 },
        scoringContext: { criteria: { gateRaFt: 1000, passPct: 80 } },
      },
    });
    assert.equal(landing.landingCard.approach.stabilityText, 'MARGINAL', 'a soft/proxy-only miss should lead with marginal');
    assert.equal(landing.landingCard.approach.stabilityTone, 'text-amber-400', 'marginal should use an amber tone');
    assert.equal(landing.landingCard.approach.stabilityNoteText, '1 check below 80% · Approach score 96%');

    landing.applyLandingCardMessage({
      final: true,
      vs: -180,
      grade: 'PERFECT',
      touchdownDistance: {
        distanceFt: 500,
        grade: 'Outstanding',
        bounceGrade: 'Single Bounce',
        bounceCount: 1,
      },
      ultimateStability: { score: 94, gateStable: true, gateFailures: [] },
    });
    assert.equal(landing.landingCard.gradeText, 'PERFECT', 'a recorded bounce must not rewrite the touchdown-rate grade');
    assert.equal(landing.landingCard.approach.stabilityText, 'STABLE', 'the stable approach verdict should remain independently visible');
    assert.equal(landing.landingCard.touchdown.bounceText, '1x', 'the recorded bounce should remain independently visible');

    landing.applyLandingCardMessage({
      final: true,
      vs: -180,
      grade: 'PERFECT',
      touchdownDistance: {
        distanceFt: 1500,
        grade: 'Good',
        bounceGrade: 'Clean',
        bounceCount: 0,
      },
      ultimateStability: { score: 94, gateStable: true, gateFailures: [] },
    });
    assert.equal(landing.landingCard.gradeText, 'PERFECT', 'TDZ position must not rewrite the touchdown-rate grade');
    assert.equal(landing.landingCard.touchdown.distanceText, '1,500 ft', 'TDZ distance should remain a separate visible fact');

    landing.applyLandingCardMessage({
      final: true,
      vs: -180,
      grade: 'PERFECT',
      touchdownDistance: {
        distanceFt: 500,
        grade: 'Outstanding',
        bounceGrade: 'Clean',
        bounceCount: 0,
      },
      ultimateStability: { score: 94, gateStable: true, gateFailures: [] },
    });
    assert.equal(landing.landingCard.gradeText, 'PERFECT', 'a clean touchdown should retain its raw touchdown-rate grade');
  });

  await test('stability explanations use the scoring profile snapshot and hide neutral compatibility metrics', () => {
    const scoringContext = {
      schemaVersion: 1,
      profile: { id: 'generic', name: 'Generic Aircraft', reliability: 'generic' },
      criteria: {
        gateRaFt: 1000,
        speedMinusKts: 50,
        speedPlusKts: 100,
        vsMinFpm: -3000,
        vsMaxClimbFpm: 1000,
        glidepathAngleDeg: 3,
        glidepathVsDeltaMaxFpm: 200,
        speedTrendMaxKtsPerSec: 2.5,
        thrustStableMaxPctPerSec: 10,
        pitchMinDeg: -30,
        pitchMaxDeg: 45,
        bankMaxDeg: 25,
        passPct: 80,
      },
      reference: { gateIasKts: 145, gateHeightFt: 998, altitudeSource: 'radio' },
    };
    const summary = getStabilityContextSummary(scoringContext);
    assert.equal(summary.label, 'Generic Aircraft - Generic estimate');
    assert.equal(summary.isGeneric, true);
    assert.match(
      getStabilityContextSummary({ ...scoringContext, criteriaSource: 'reconstructed' }).detail,
      /explained with the current ones/,
    );
    const policySummary = getStabilityContextSummary({
      ...scoringContext,
      schemaVersion: 2,
      policy: { id: 'transport-v1', version: 1, name: 'Common transport rules' },
      coverage: { scoredMetrics: 7, totalMetrics: 8 },
    });
    assert.equal(policySummary.label, 'Generic Aircraft - Generic estimate · Common transport rules v1');
    assert.match(policySummary.detail, /7 of 8 checks counted/);

    const speedPresentation = getStabilityMetricPresentation('speed_ok', scoringContext, {});
    assert.match(speedPresentation.criteriaText, /95-245 kt/);
    assert.match(speedPresentation.criteriaText, /-50\/\+100/);
    assert.match(
      getStabilityMetricPresentation('thrust_ok', scoringContext, {}).descriptionText,
      /move each second/,
      'throttle explanation should describe the one second measurement window',
    );
    // Results scored on engine N1 carry thrustAssessed with their criteria;
    // older v4 results were scored on the levers and keep that wording.
    const v4Context = { ...scoringContext, assessment: { version: 4, rules: { flareHeightFt: 50, lowHeightFt: 500, lowHeightWeight: 1.5 } } };
    const n1Thrust = getStabilityMetricPresentation('thrust_ok', {
      ...v4Context,
      criteria: { ...scoringContext.criteria, thrustStableMaxPctPerSec: 5, thrustAssessed: true },
    }, {});
    assert.match(n1Thrust.descriptionText, /engine thrust \(N1\) changes each second/);
    assert.match(n1Thrust.criteriaText, /Full marks at 5 percentage points of N1 per second or less/);
    const leverThrust = getStabilityMetricPresentation('thrust_ok', v4Context, {});
    assert.match(leverThrust.descriptionText, /throttles or engine power move each second/);
    assert.match(leverThrust.criteriaText, /Full marks at 10 percentage points per second or less/);

    const fractionalSpeedPresentation = getStabilityMetricPresentation('speed_ok', {
      ...scoringContext,
      criteria: {
        ...scoringContext.criteria,
        speedMinusKts: 5,
        speedPlusKts: 5,
      },
      reference: {
        ...scoringContext.reference,
        gateIasKts: 146.4246368408203,
      },
    }, {});
    assert.equal(
      fractionalSpeedPresentation.criteriaText,
      'IAS 141.4-151.4 kt (gate IAS 146.4 kt; -5/+5), from the gate to 50 ft AAL.',
      'stability criteria should not expose raw telemetry floating-point precision',
    );

    const sections = buildLandingDetailSections({
      type: 'landing',
      ultimateStability: {
        score: 94,
        samples: 1130,
        gateStable: false,
        scoringContext,
        breakdown: {
          speed_ok: 100,
          thrust_ok: 95,
          thrust_not_idle_ok: 100,
          thrust_stable_ok: 100,
        },
      },
    });
    const stabilitySection = sections.find((section) => section.key === 'retrospective-stability');
    const approachVerdictIndex = stabilitySection?.rows.findIndex((row) => row.key === 'gate-stable');
    const scoreIndex = stabilitySection?.rows.findIndex((row) => row.key === 'score');
    assert.equal(stabilitySection?.rows[approachVerdictIndex]?.value, 'MARGINAL', 'detail should soften a legacy strict-only gate miss without hard evidence');
    assert.equal(approachVerdictIndex < scoreIndex, true, 'approach verdict should appear before the approach score');
    assert.equal(stabilitySection?.rows[scoreIndex]?.label, 'Approach Score', 'the retrospective percentage should be explicitly scoped');
    assert.equal(stabilitySection?.rows.find((row) => row.key === 'profile')?.value, 'Generic Aircraft - Generic estimate');
    assert.match(stabilitySection?.rows.find((row) => row.key === 'speed_ok')?.label || '', /-50\/\+100 kt from gate IAS/);
    assert.equal(stabilitySection?.rows.some((row) => row.key === 'thrust_not_idle_ok'), false);
    assert.equal(stabilitySection?.rows.some((row) => row.key === 'thrust_stable_ok'), false);
  });

  await test('landing store labels configuration states without inventing transition altitudes', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({
      final: true,
      vs: -220,
      flightSummary: {
        insights: {
          configuration: {
            gear_down_recorded: true,
            gear_down_ra_ft: null,
            landing_flaps: '30',
            landing_flaps_ra_ft: null,
          },
        },
        violations: [],
      },
    });

    const configuration = landing.landingCard.inflight.stats.find((stat) => stat.key === 'configuration');
    assert.deepEqual([configuration?.value, configuration?.detail], ['Gear down recorded', 'Flaps 30 recorded'], 'unknown transitions should be described as recorded states');
  });

  await test('landing store derives in-flight upset count from summary violation rules', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({
      final: true,
      vs: -240,
      grade: 'Good',
      flightSummary: {
        max_alt_ft: 2415,
        max_ias_kts: 223,
        violations: [
          { rule_id: 'upset_pitch_nose_up', label: 'Pitch upset (nose-up > 25 deg)', severity: 'critical', duration_ms: 10000 },
          { rule_id: 'upset_pitch_nose_down', label: 'Pitch upset (nose-down > 10 deg)', severity: 'critical', duration_ms: 8000 },
          { rule_id: 'load_factor_advisory', label: 'Load factor advisory (> 1.8 g)', severity: 'warning', duration_ms: 1000 },
          { rule_id: 'upset_bank', label: 'Bank upset (> 45 deg)', severity: 'critical', duration_ms: 10000 },
          { rule_id: 'convective_exposure', label: 'Retired diagnostic', severity: 'critical', counts_as_upset: true },
          { ruleId: 'convective_exposure', label: 'Retired diagnostic alias', severity: 'critical', countsAsUpset: true },
        ],
      },
    });

    assert.equal(landing.landingCard.attitude.upsetCountText, '3', 'upset tile should count only true in-flight upset rules from the summary');
    assert.equal(landing.landingCard.attitude.upsetTone, 'text-red-400', 'a nonzero upset count should be flagged');
    assert.equal(landing.landingCard.approach.typeText, '', 'a landing without an approach type should not be labelled Visual');
    assert.equal(landing.landingCard.inflight.stats.some((stat) => stat.key === 'approach'), false, 'no approach type and no approach insights means no approach item');
    assert.equal(landing.landingCard.inflight.violations.length, 4, 'lower in-flight list should still show advisory/non-upset violations');
    assert.equal(landing.landingCard.inflight.violations.some((violation) => /Retired diagnostic/.test(violation.label)), false, 'retired convective rows must stay hidden even in older cached summaries');
  });

  await test('landing store derives debrief factors and confidence from landing card messages', () => {
    resetStoreTestContext();
    const landing = useLandingStore();

    landing.applyLandingCardMessage({
      final: true,
      vs: -467.3,
      grade: 'FIRM',
      pitchDeg: 3.1,
      bankDeg: -1.4,
      touchdownDistance: {
        distanceFt: 305,
        achieved: true,
        bounceGrade: 'Clean',
        bounceCount: 0,
      },
      ultimateStability: {
        score: 91,
        samples: 82,
        gateStable: true,
      },
    });

    const reasons = landing.landingCard.debrief.reasons.map((reason) => reason.text);
    assert.equal(landing.landingCard.debrief.visible, true, 'landing card debrief should become visible when reasons are derived');
    assert.equal(reasons.includes('Firm touchdown rate'), true, 'firm touchdown reason should use the resolved touchdown-rate grade');
    assert.equal(reasons.includes('Stabilized approach'), true, 'stabilized approach reason should be derived from ultimate stability');
    assert.equal(reasons.includes('Inside the touchdown zone'), true, 'touchdown feedback should describe the zone');
    assert.equal(reasons.includes('Nose down at touchdown'), false, 'positive touchdown pitch should not be marked nose-down');
    assert.equal(landing.landingCard.debrief.confidenceText, 'High', 'complete data should keep high confidence');
    assert.equal(landing.landingCard.approach.stabilityText, 'STABLE', 'confirmed gate result should lead the stability tile');
    assert.equal(landing.landingCard.approach.stabilityNoteText, 'Approach score 91%', 'stable approach score should remain available as secondary context');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: {
        score: 91,
        samples: 82,
        gateStable: 'false',
      },
    });
    const unstableGateReasons = landing.landingCard.debrief.reasons.map((reason) => reason.text);
    assert.equal(unstableGateReasons.includes('Marginal approach - advisory check missed'), true, 'a legacy strict-gate-only miss should be called out as marginal');
    assert.equal(unstableGateReasons.includes('Stabilized approach'), false, 'a marginal approach should suppress stabilized approach praise');
    assert.equal(landing.landingCard.approach.stabilityTone, 'text-amber-400', 'marginal high scores should use an amber tone on the stability tile');
    assert.equal(landing.landingCard.approach.stabilityText, 'MARGINAL', 'the four-state verdict should be more prominent than its aggregate score');
    assert.equal(landing.landingCard.approach.stabilityNoteText, 'Approach score 91%', 'gate-flagged score should remain secondary context');

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      pitchDeg: -0.4,
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: { score: 80, samples: 40 },
    });
    assert.equal(
      landing.landingCard.debrief.reasons.some((reason) => reason.text === 'Nose down at touchdown'),
      false,
      'minor negative touchdown pitch should stay inside the nose-down deadband',
    );

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      pitchDeg: -2.0,
      touchdownDistance: { distanceFt: 600 },
      ultimateStability: { score: 80, samples: 40 },
    });
    assert.equal(
      landing.landingCard.debrief.reasons.some((reason) => reason.text === 'Nose down at touchdown'),
      true,
      'clear negative touchdown pitch should still be marked nose-down',
    );

    landing.applyLandingCardMessage({
      final: true,
      vs: -210,
      touchdownDistance: null,
      ultimateStability: { score: null, samples: 3 },
    });
    assert.equal(landing.landingCard.debrief.confidenceText, 'Low', 'missing stability and touchdown position should lower confidence');
    assert.match(landing.landingCard.debrief.confidenceReason, /No stability data/, 'confidence reason should explain missing stability data');
  });

  console.log('\n--- logbook store ---\n');
  await test('logbook store carries scored takeoffs beside the landing entries without disturbing them', () => {
    resetStoreTestContext();
    const logbook = useLogbookStore();
    assert.deepEqual(logbook.takeoffs, [], 'takeoffs start empty');
    assert.equal(logbook.takeoffStats.total, 0);

    logbook.ingestMessage({
      type: 'logbook',
      entries: [{ id: 'L1', grade: 'PERFECT', vsFpm: -92 }],
      stats: { total: 1, grades: { PERFECT: 1 } },
      takeoffs: [{ id: 'T1', runwayUseGrade: 'Good', rollDistanceFt: 3812, runwayRemainingFt: 1976 }],
      takeoffStats: { total: 1, grades: { Good: 1 }, cautionCount: 0, avgRollDistanceFt: 3812, airports: 1, aircraft: 1 },
    });
    assert.equal(logbook.entries.length, 1, 'landing entries are untouched by takeoffs');
    assert.equal(logbook.stats.total, 1);
    assert.equal(logbook.takeoffs.length, 1);
    assert.equal(logbook.takeoffs[0].runwayUseGrade, 'Good');
    assert.equal(logbook.takeoffStats.avgRollDistanceFt, 3812);
    assert.equal(logbook.takeoffStats.minRunwayRemainingFt, null, 'missing stat fields fall back to the empty shape');

    logbook.ingestMessage({ type: 'logbook', entries: [{ id: 'L2', grade: 'GOOD', vsFpm: -200 }], stats: { total: 1 } });
    assert.equal(logbook.entries.length, 1, 'an older backend response still hydrates landings');
    assert.deepEqual(logbook.takeoffs, [], 'a response without takeoffs clears them rather than showing stale rows');
    assert.equal(logbook.takeoffStats.total, 0);

    logbook.ingestMessage({ type: 'logbook', entries: [], stats: { total: 0 }, takeoffs: [], takeoffStats: null });
    assert.equal(logbook.takeoffStats.total, 0, 'a null stats block (log unreadable) degrades to empty');
  });

  await test('logbook store hydrates backend entries and delegates refresh through a runtime-bound action', () => {
    resetStoreTestContext();
    const logbook = useLogbookStore();

    assert.equal(logbook.request(), false, 'logbook refresh should report when no runtime action is bound');

    logbook.ingestMessage({
      type: 'logbook',
      entries: [{ id: 'L1', grade: 'PERFECT', vsFpm: -92 }],
      stats: {
        total: 1,
        grades: { PERFECT: 1 },
        avgVsFpm: -92,
        airports: 1,
        aircraft: 1,
        trends: {
          aircraft: [{ key: 'pmdg-777', label: 'PMDG 777', count: 3, avgVsFpm: -310, stableRatePct: 67, trendVs: 'improving' }],
          airports: [{ key: 'YSSY', label: 'YSSY', count: 2, avgVsFpm: -280, stableRatePct: 100, trendVs: 'stable' }],
          runways: [{ key: 'YSSY:34L', label: 'YSSY 34L', count: 2, avgVsFpm: -280, stableRatePct: 100, trendVs: 'stable' }],
        },
      },
    });
    assert.equal(logbook.entries.length, 1, 'logbook entries should hydrate from backend messages');
    assert.equal(logbook.stats.total, 1, 'logbook stats should hydrate from backend messages');
    assert.equal(logbook.stats.trends.aircraft[0].label, 'PMDG 777', 'logbook trend groups should hydrate from backend messages');

    logbook.ingestMessage({
      type: 'historyIndexStatus',
      status: {
        phase: 'indexing',
        mode: 'incremental',
        generation: 4,
        totalFiles: 120,
        completedFiles: 30,
        totalBytes: 1000,
        completedBytes: 250,
        percent: 25,
      },
    });
    assert.equal(logbook.historyIndexBusy, true, 'history-index progress should be exposed as busy');
    assert.equal(logbook.historyIndexProgressLabel, 'Indexing 30 of 120 flights');
    assert.equal(logbook.historyIndexStatus.percent, 25);

    let refreshCalls = 0;
    logbook.bindRequestAction(() => {
      refreshCalls += 1;
      return true;
    });
    assert.equal(logbook.requestActionBound, true, 'runtime-bound logbook refresh actions should report as bound');
    assert.equal(logbook.request(), true, 'logbook refresh should delegate through the runtime action');
    assert.equal(refreshCalls, 1, 'logbook refresh should call the bound runtime action exactly once');

    logbook.bindRequestAction(null);
    assert.equal(logbook.requestActionBound, false, 'clearing the runtime-bound logbook refresh action should reset the bound flag');
  });

  console.log('\n--- settings ui stores ---\n');
  await test('settings form store tracks action busy state alongside status and pending copy', async () => {
    resetStoreTestContext();
    const store = useSettingsFormStore();

    assert.equal(store.saveEnabled, false, 'save should start disabled until the editor becomes dirty');
    assert.equal(await store.requestSave(), false, 'requestSave should report when no runtime action is bound');
    assert.equal(await store.requestReload(), false, 'requestReload should report when no runtime action is bound');

    let saveCalls = 0;
    let reloadCalls = 0;
    store.bindRuntimeActions({
      onSave() {
        saveCalls += 1;
      },
      onReload() {
        reloadCalls += 1;
      },
    });

    store.setSaveEnabled(true);
    store.setSaveBusy(true);
    store.setReloadBusy(true);
    store.setStatus('Unsaved changes.', 'pending');
    store.setPendingState(true, {
      title: 'Unsaved changes with restart-required updates',
      meta: 'Save now, then restart to apply: Aircraft profile override.',
    });

    assert.equal(store.saveActionBound, true, 'bindRuntimeActions should expose when the save action is bound');
    assert.equal(store.reloadActionBound, true, 'bindRuntimeActions should expose when the reload action is bound');
    assert.equal(await store.requestSave(), true, 'requestSave should delegate through the runtime-bound action');
    assert.equal(await store.requestReload(), true, 'requestReload should delegate through the runtime-bound action');
    assert.equal(saveCalls, 1, 'requestSave should call the runtime-bound save action once');
    assert.equal(reloadCalls, 1, 'requestReload should call the runtime-bound reload action once');
    assert.equal(store.saveEnabled, true, 'setSaveEnabled should expose the save button state');
    assert.equal(store.saveBusy, true, 'setSaveBusy should expose the save action busy state');
    assert.equal(store.reloadBusy, true, 'setReloadBusy should expose the reload action busy state');
    assert.equal(store.saveButtonDisabled, true, 'save button should disable while save is busy');
    assert.equal(store.reloadButtonDisabled, true, 'reload button should disable while reload is busy');
    assert.equal(store.saveButtonLabel, 'Saving...', 'save button label should reflect busy state');
    assert.equal(store.pendingSaveButtonLabel, 'Saving...', 'pending save button label should reflect busy state');
    assert.equal(store.reloadButtonLabel, 'Reloading...', 'reload button label should reflect busy state');
    assert.equal(store.pendingReloadButtonLabel, 'Reloading...', 'pending reload button label should reflect busy state');
    assert.equal(store.statusMessage, 'Unsaved changes.', 'setStatus should preserve the status message');
    assert.match(store.statusClass, /text-amber-400/, 'pending status should use the pending tone class');
    assert.equal(store.pendingVisible, true, 'setPendingState should reveal the pending bar');
    assert.equal(store.pendingTitle, 'Unsaved changes with restart-required updates', 'pending title should be stored verbatim');
    assert.equal(store.pendingMeta, 'Save now, then restart to apply: Aircraft profile override.', 'pending meta copy should be stored verbatim');

    store.setSaveBusy(false);
    store.setReloadBusy(false);
    store.bindRuntimeActions({});
    assert.equal(store.saveActionBound, false, 'bindRuntimeActions should clear the save action when it is removed');
    assert.equal(store.reloadActionBound, false, 'bindRuntimeActions should clear the reload action when it is removed');
    assert.equal(store.saveButtonLabel, 'Save Settings', 'save button label should reset when save is idle');
    assert.equal(store.pendingSaveButtonLabel, 'Save Now', 'pending save button label should reset when save is idle');
    assert.equal(store.reloadButtonLabel, 'Reload', 'reload button label should reset when reload is idle');
    assert.equal(store.pendingReloadButtonLabel, 'Discard Changes', 'pending reload button label should reset when reload is idle');
  });

  await test('settings ui store normalizes MSFS install scan state for Vue rendering', async () => {
    resetStoreTestContext();
    const store = useSettingsUiStore();
    let detectCalls = 0;
    let storageCalls = 0;
    let storageOpenCalls = 0;
    let storageCopyCalls = 0;
    let legalCalls = 0;
    let revealCalls = 0;
    store.bindDesktopActions({
      async detectMsfsInstalls() {
        detectCalls += 1;
        return [{
          id: 'steam',
          label: 'MSFS Steam',
          found: true,
          localCache: 'C:/Users/SimPilot/AppData/Roaming/Microsoft Flight Simulator',
          packagesFolder: 'D:/MSFS/Packages',
          communityFolder: 'D:/MSFS/Packages/Community',
          officialFolder: 'D:/MSFS/Packages/Official',
        }];
      },
      async getStorageLocations() {
        storageCalls += 1;
        return {
          success: true,
          locations: [{
            id: 'flightLogs',
            label: 'Flight Logs',
            path: 'C:/Users/SimPilot/Documents/Flight Fabric/Flight Logs',
            description: 'User-visible CSV flight recordings.',
          }],
        };
      },
      async openStorageLocation(targetPath) {
        storageOpenCalls += 1;
        return { success: targetPath.includes('Flight Logs') };
      },
      async copyStorageLocationPath(targetPath) {
        storageCopyCalls += 1;
        return targetPath.includes('Flight Logs');
      },
      async openLegalFile(filename) {
        legalCalls += 1;
        return { success: filename === 'LICENSE.md', error: 'missing' };
      },
      async revealLegalFolder() {
        revealCalls += 1;
        return { success: true };
      },
    });

    assert.equal(store.canDetectMsfsInstalls, true, 'Electron install detection should light up from the store getter');
    assert.equal(store.isElectron, true, 'Electron availability should follow the bound desktop actions');
    assert.equal(store.openMsfsInstallsModal(), true, 'openMsfsInstallsModal should open when the Electron bridge is available');
    assert.equal(store.msfsInstallsModalOpen, true, 'modal state should be store-backed');
    assert.equal(store.msfsDetectActionBound, true, 'desktop detection binding should be store-backed');
    assert.equal(store.storageLocationActionBound, true, 'storage-location loading binding should be store-backed');
    assert.equal(store.openStorageLocationActionBound, true, 'storage-location opening binding should be store-backed');
    assert.equal(store.copyStorageLocationActionBound, true, 'storage-location copy binding should be store-backed');
    assert.equal(store.openLegalFileActionBound, true, 'legal-file binding should be store-backed');
    assert.equal(store.revealLegalFolderActionBound, true, 'legal-folder binding should be store-backed');

    assert.equal(await store.requestStorageLocations(), true, 'requestStorageLocations should delegate through the runtime-bound action');
    assert.equal(storageCalls, 1, 'requestStorageLocations should call the runtime-bound loader exactly once');
    assert.equal(store.storageLocationRows.length, 1, 'storage locations should normalize into render rows through the store');
    assert.equal(store.storageLocationRows[0].copyLabel, 'Copy Path', 'storage rows should expose copy button copy');
    assert.equal(await store.requestOpenStorageLocation(store.storageLocationRows[0]), true, 'requestOpenStorageLocation should delegate through the runtime-bound opener');
    assert.equal(storageOpenCalls, 1, 'requestOpenStorageLocation should call the runtime-bound opener exactly once');
    assert.equal(await store.requestCopyStorageLocationPath(store.storageLocationRows[0]), true, 'requestCopyStorageLocationPath should delegate through the runtime-bound copy action');
    assert.equal(storageCopyCalls, 1, 'requestCopyStorageLocationPath should call the runtime-bound copy action exactly once');
    assert.equal(store.storageLocationRows[0].copyLabel, 'Copied', 'copying a storage path should temporarily update the row label');

    assert.equal(await store.requestMsfsInstallDetection(), true, 'requestMsfsInstallDetection should delegate through the runtime-bound detector');
    assert.equal(detectCalls, 1, 'requestMsfsInstallDetection should call the runtime-bound detector exactly once');
    assert.equal(store.msfsInstallRows.length, 1, 'detected installs should normalize into render rows through the store');
    assert.equal(store.msfsInstallRows[0].badgeText, 'Found', 'normalized rows should carry the found badge');
    assert.equal(store.msfsInstallRows[0].paths.length, 4, 'found installs should preserve the expected path rows');

    store.setMsfsDetecting(true);
    assert.equal(store.msfsDetecting, true, 'setMsfsDetecting should mark the detector busy');
    assert.equal(store.msfsDetectButtonLabel, 'Scanning...', 'busy detector should change the button label');
    assert.equal(store.msfsDetectEmptyMessage, 'Scanning local install metadata...', 'busy detector should change the empty-state copy');

    store.setMsfsDetectError('Detection failed: permissions denied');
    assert.equal(store.msfsDetectError, 'Detection failed: permissions denied', 'scan errors should be stored verbatim');
    assert.equal(store.msfsInstallRows.length, 0, 'scan errors should clear stale install rows');

    assert.equal(await store.requestOpenLegalFile('LICENSE.md'), true, 'requestOpenLegalFile should delegate through the runtime-bound action');
    assert.equal(await store.requestOpenLegalFile('THIRD_PARTY_NOTICES.md'), false, 'requestOpenLegalFile should surface store-backed errors when the runtime action fails');
    assert.equal(legalCalls, 2, 'requestOpenLegalFile should call the runtime action for each request');
    assert.match(store.legalError, /Could not open THIRD_PARTY_NOTICES\.md: missing/, 'failed legal-file requests should surface store-backed error copy');

    assert.equal(await store.requestRevealLegalFolder(), true, 'requestRevealLegalFolder should delegate through the runtime-bound action');
    assert.equal(revealCalls, 1, 'requestRevealLegalFolder should call the runtime action exactly once');

    store.setRestartActionState({
      available: true,
      busy: true,
      title: 'Restarts the desktop app',
    });
    let restartCalls = 0;
    store.bindRestartAction(() => {
      restartCalls += 1;
    });
    assert.equal(store.restartActionAvailable, true, 'restart action availability should be store-backed');
    assert.equal(store.restartActionBusy, true, 'restart action busy state should be store-backed');
    assert.equal(store.restartActionBound, true, 'restart action binding should be store-backed');
    assert.equal(store.restartActionDisabled, true, 'restart action disabled getter should combine busy and availability');
    assert.equal(store.restartActionLabel, 'Restarting...', 'restart action label should reflect the busy state');
    assert.equal(store.restartActionTitle, 'Restarts the desktop app', 'restart action title should be store-backed');
    assert.equal(await store.requestRestart(), true, 'requestRestart should delegate through the runtime-bound action');
    assert.equal(restartCalls, 1, 'requestRestart should call the runtime-bound action exactly once');

    store.closeMsfsInstallsModal();
    store.bindRestartAction(null);
    store.bindDesktopActions({});
    assert.equal(store.restartActionBound, false, 'bindRestartAction should clear the runtime-bound restart action');
    assert.equal(store.canDetectMsfsInstalls, false, 'clearing desktop bindings should reset store-backed detector availability');
    assert.equal(store.storageLocationActionBound, false, 'clearing desktop bindings should reset storage-location availability');
    assert.equal(store.copyStorageLocationActionBound, false, 'clearing desktop bindings should reset storage-location copy availability');
    assert.equal(store.msfsInstallsModalOpen, false, 'closeMsfsInstallsModal should hide the modal');
  });

  console.log('\n--- settings-editor store ---\n');
  await test('settings editor store sanitizes values', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();

    store.applySettings({
      aircraft: { profile: '  custom-a320  ' },
      network: { wsPort: '99999', httpPort: 80, remoteAccess: false, remoteAircraftControl: true, updateChecks: true, onlineMapTiles: true },
      recording: { autoStart: false },
      debrief: {
        stabilityCriteria: {
          gateRaFt: '1500',
          speedPlusKts: '999',
          passPct: 101,
        },
      },
    });

    assert.equal(store.aircraftProfile, 'custom-a320', 'profile should be trimmed by shared normalization');
    assert.equal(store.wsPort, '65535', 'ws port should clamp to the supported max');
    assert.equal(store.httpPort, '1024', 'http port should clamp to the supported min');
    assert.equal(store.remoteAccess, false, 'explicit booleans should survive normalization');
    assert.equal(store.remoteAircraftControl, true, 'the control preference should survive while LAN access is disabled');
    assert.equal(store.updateChecks, true, 'update-check preference should hydrate into editor state');
    assert.equal(store.onlineMapTiles, true, 'online map tile preference should hydrate into editor state');
    assert.equal(store.recordingAutoStart, false, 'recording auto-start setting should hydrate into editor state');
    assert.equal(store.stabilityCriteria.gateRaFt, 1500, 'stability gate should normalize into editor state');
    assert.equal(store.stabilityCriteria.speedPlusKts, 50, 'stability speed plus should clamp into editor state');
    assert.equal(store.stabilityCriteria.passPct, 100, 'stability pass percentage should clamp into editor state');

    store.aircraftProfile = '   ';
    const serialized = store.serializeSettings();
    assert.equal(serialized.aircraft.profile, 'auto', 'empty profile should fall back to auto');
    assert.equal(serialized.debrief.stabilityCriteria.gateRaFt, 1500, 'serialized settings should include stability gate criteria');
    assert.equal(serialized.debrief.stabilityCriteria.speedPlusKts, 50, 'serialized settings should include clamped stability speed criteria');
    assert.equal(serialized.network.wsPort, 65535, 'serialized settings should carry normalized numeric ports');
    assert.equal(serialized.network.remoteAircraftControl, true, 'serialized settings should preserve the control preference without LAN access');
    assert.equal(serialized.network.updateChecks, true, 'serialized settings should carry update-check preference');
    assert.equal(serialized.network.onlineMapTiles, true, 'serialized settings should carry online map tile preference');
    assert.equal(serialized.recording.autoStart, false, 'serialized settings should keep recording auto-start disabled');
  });

  await test('settings editor store round-trips trusted-LAN aircraft control when remote access is enabled', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();

    store.applySettings({
      network: { remoteAccess: true, remoteAircraftControl: true },
    });

    assert.equal(store.remoteAccess, true);
    assert.equal(store.remoteAircraftControl, true);
    assert.equal(store.serializeSettings().network.remoteAircraftControl, true);
  });

  await test('settings editor store enables aircraft controls by default for a new trusted-LAN setup', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();

    store.applySettings({
      network: { remoteAccess: true },
    });

    assert.equal(store.remoteAircraftControl, true, 'new LAN setups should default to paired aircraft controls');
    assert.equal(store.serializeSettings().network.remoteAircraftControl, true);
  });

  await test('settings editor keeps the fresh default and an explicit opt-out when LAN access is toggled', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();
    store.applySettings({ network: { remoteAccess: false } });
    assert.equal(store.remoteAircraftControl, true, 'fresh local-only settings should retain the paired-control default');
    store.remoteAccess = true;
    assert.equal(store.serializeSettings().network.remoteAircraftControl, true, 'enabling LAN should retain the default');

    store.applySettings({ network: { remoteAccess: false, remoteAircraftControl: false } });
    assert.equal(store.remoteAircraftControl, false, 'an explicit opt-out should survive while LAN is off');
    store.remoteAccess = true;
    assert.equal(store.serializeSettings().network.remoteAircraftControl, false, 'enabling LAN must not override an opt-out');
  });

  await test('settings editor preserves the saved X-Plane selection across unrelated edits and allows switching back', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();

    assert.equal(store.simconnectProtocol, 'KittyHawk', 'first render uses the MSFS default');
    store.applySettings({ network: { remoteAccess: false } });
    assert.equal(store.serializeSettings().simulator.protocol, 'KittyHawk', 'older settings without a simulator keep MSFS');
    store.applySettings({ simulator: { protocol: 'KittyHawk' } });
    assert.equal(store.simconnectProtocol, 'KittyHawk', 'saved MSFS selection is respected');
    store.applySettings({ simulator: { protocol: 'XPLANE_WEB' } });

    assert.equal(store.simconnectProtocol, 'XPLANE_WEB');
    store.recordingAutoStart = false;
    assert.equal(store.serializeSettings().simulator.protocol, 'XPLANE_WEB');
    store.simconnectProtocol = 'KittyHawk';
    assert.equal(store.serializeSettings().simulator.protocol, 'KittyHawk');
  });

  await test('settings editor store round-trips normalized settings without introducing a dirty diff', () => {
    resetStoreTestContext();
    const store = useSettingsEditorStore();

    const normalizedSettings = sharedSettings.normalizeAppSettings({
      aircraft: { profile: 'fenix-a320' },
    }, {
      defaults: sharedSettings.APP_SETTINGS_DEFAULTS,
    });

    store.applySettings(normalizedSettings);
    assert.deepEqual(store.serializeSettings(), normalizedSettings, 'serializeSettings should match the normalized settings that were applied');
  });

  console.log('\n--- preferences store ---\n');
  await test('preferences store hydrates frontend preferences and delegates runtime-backed actions', () => {
    resetStoreTestContext();
    const preferences = usePreferencesStore();

    preferences.hydrate({
      fuelUnit: 'kg',
    });
    assert.equal(preferences.fuelUnit, 'kg', 'preferences store should hydrate the persisted fuel unit');

    let cycleCalls = 0;
    preferences.registerRuntimeActions({
      cycleFuelUnit() {
        cycleCalls += 1;
      },
    });

    assert.equal(preferences.requestFuelUnitCycle(), true, 'store should report when a runtime-backed fuel unit action exists');
    assert.equal(cycleCalls, 1, 'store should delegate fuel unit changes to the registered runtime action');

    preferences.registerRuntimeActions({});
    assert.equal(preferences.requestFuelUnitCycle(), false, 'store should return false when no runtime-backed fuel unit action is available');
  });

  console.log('\n--- live-map store ---\n');
  await test('phone layouts keep the live map in 2D without resetting desktop options', () => {
    resetStoreTestContext();
    const tabs = useTabsStore();
    const store = useLiveMapStore();
    store.setMap3dOption('verticalScale', 5);
    store.setViewMode('3d');
    assert.equal(store.is3dView, true);
    tabs.phoneViewport = true;
    assert.equal(store.viewMode, '2d', 'shrinking the viewport stops the active 3D view');
    store.setViewMode('3d');
    assert.equal(store.viewMode, '2d', 'a late mode request cannot reopen 3D on phones');
    tabs.phoneViewport = false;
    assert.equal(store.viewMode, '2d', 'growing the viewport cannot restart the renderer by itself');
    store.setViewMode('3d');
    assert.equal(store.is3dView, true);
    assert.equal(store.map3dOptions.verticalScale, 5);
  });

  await test('live-map store starts each session in 2D and persists normalized 3D options', () => {
    const context = resetStoreTestContext();
    const store = useLiveMapStore();
    assert.equal(store.viewMode, '2d', 'view mode should default to 2D');
    assert.equal(store.is3dView, false);
    store.setViewMode('3d');
    assert.equal(store.is3dView, true);
    assert.equal(context.storage.getItem('ff.liveMap.viewMode.v1'), null, '3D should be a session-only choice');
    store.setViewMode('hologram');
    assert.equal(store.viewMode, '3d', 'unknown modes should be ignored');

    assert.deepEqual(store.map3dOptions, {
      cameraMode: 'chase',
      colorMode: 'altitude',
      verticalScale: 2,
      showCurtain: true,
      lighting: 'time',
    });
    store.setMap3dOption('verticalScale', '5');
    store.setMap3dOption('colorMode', 'groundSpeed');
    store.setMap3dOption('cameraMode', 'nonsense');
    assert.equal(store.map3dOptions.verticalScale, 5, 'vertical scale should coerce to an offered step');
    assert.equal(store.map3dOptions.colorMode, 'groundSpeed');
    assert.equal(store.map3dOptions.cameraMode, 'chase', 'an unknown camera mode keeps the previous value');
    assert.deepEqual(JSON.parse(context.storage.getItem('ff.liveMap.map3d.v1')), store.map3dOptions, 'options should persist');

    store.setScene3dStatus('Loading 3D view...');
    assert.equal(store.scene3dStatus, 'Loading 3D view...');
    store.setScene3dStatus('');
    assert.equal(store.scene3dStatus, '');
    store.setScene3dHud({ altitudeFt: 1500, aglFt: 400 });
    assert.equal(store.scene3dHud.altitudeFt, 1500);
    assert.equal(store.scene3dHud.groundSpeedKts, null, 'unset HUD fields fall back to null');
    store.setScene3dLegend(null);
    assert.equal(store.scene3dLegend, null);

    context.storage.setItem('ff.liveMap.viewMode.v1', '3d');
    // Options saved by older versions also carry the removed Terrain choice.
    context.storage.setItem('ff.liveMap.map3d.v1', JSON.stringify({ ...store.map3dOptions, showTerrain: true }));
    const reopened = resetStoreTestContext({ storage: context.storage });
    const restored = useLiveMapStore();
    assert.equal(restored.viewMode, '2d', 'a reopened store should ignore a saved 3D preference from older versions');
    assert.equal(restored.is3dView, false);
    assert.equal(restored.map3dOptions.verticalScale, 5, 'a reopened store should restore the options');
    assert.equal('showTerrain' in restored.map3dOptions, false, 'a saved Terrain choice from an older version is ignored');
    assert.ok(reopened);
  });

  await test('live-map store sanitizes ICAO inputs, clamps progress, and exposes follow state', () => {
    resetStoreTestContext();
    const store = useLiveMapStore();

    store.setTargetInput(' yssy!!! ');
    store.setOriginInput('xbi0003-extra');
    assert.equal(store.targetInput, 'YSSY', 'target ICAO should be uppercased and stripped');
    assert.equal(store.originInput, 'XBI0003', 'the full seven-character scenery identifier fits');

    store.setFollowStatus('paused');
    assert.equal(store.followStatusLabel, 'Paused', 'paused state should surface the correct label');
    assert.match(store.followStatusClass, /amber/i, 'paused state should use the amber badge style');
    assert.equal(store.centerButtonLabel, 'Resume Follow', 'paused state should change the center action label');

    store.setFollowStatus('unexpected-value');
    assert.equal(store.followStatusKind, 'following', 'invalid states should snap back to following');

    store.setMapEmptyState({ visible: true, message: 'Waiting for GPS lock' });
    assert.equal(store.mapEmptyVisible, true, 'live-map empty state should be visible when requested');
    assert.equal(store.mapEmptyMessage, 'Waiting for GPS lock', 'live-map empty-state copy should be store-backed');

    store.setDestinationProgress({ visible: true, label: 'Destination', text: '120 NM', percent: 145 });
    assert.equal(store.destinationProgressVisible, true, 'progress bar should become visible');
    assert.equal(store.destinationProgressPercent, 100, 'progress should clamp at 100%');
    assert.equal(store.destinationProgressWidthStyle.width, '100.0%', 'width style should reflect the clamped value');

    store.setOverlay({ visible: true, rotationDeg: 87, primary: '087°', secondary: '12 NM' });
    assert.equal(store.overlayVisible, true, 'overlay should become visible');
    assert.equal(store.overlayArrowStyle.transform, 'rotate(87deg)', 'overlay arrow should reflect the provided bearing');

    const runtimeActions = [];
    assert.equal(store.requestCenter(), false, 'center requests should report when no runtime action is bound');
    assert.equal(store.requestSetTarget(), false, 'target requests should report when no runtime action is bound');
    assert.equal(store.requestClearTarget(), false, 'target clear requests should report when no runtime action is bound');
    assert.equal(store.requestSetOrigin(), false, 'origin requests should report when no runtime action is bound');
    assert.equal(store.requestClearOrigin(), false, 'origin clear requests should report when no runtime action is bound');

    store.bindRuntimeActions({
      onCenter() {
        runtimeActions.push('center');
      },
      onSetTarget() {
        runtimeActions.push('set-target');
      },
      onClearTarget() {
        runtimeActions.push('clear-target');
      },
      onSetOrigin() {
        runtimeActions.push('set-origin');
      },
      onClearOrigin() {
        runtimeActions.push('clear-origin');
      },
    });

    assert.equal(store.requestCenter(), true, 'center requests should delegate through the bound runtime action');
    assert.equal(store.requestSetTarget(), true, 'target requests should delegate through the bound runtime action');
    assert.equal(store.requestClearTarget(), true, 'target clear requests should delegate through the bound runtime action');
    assert.equal(store.requestSetOrigin(), true, 'origin requests should delegate through the bound runtime action');
    assert.equal(store.requestClearOrigin(), true, 'origin clear requests should delegate through the bound runtime action');
    assert.deepEqual(
      runtimeActions,
      ['center', 'set-target', 'clear-target', 'set-origin', 'clear-origin'],
      'live-map runtime actions should preserve the requested route operations',
    );

    store.setMapEmptyState({ visible: false });
    store.hideDestinationProgress();
    store.hideOverlay();
    assert.equal(store.mapEmptyVisible, false, 'setMapEmptyState should collapse the live-map empty state');
    assert.equal(store.destinationProgressVisible, false, 'hideDestinationProgress should collapse the bar');
    assert.equal(store.overlayVisible, false, 'hideOverlay should collapse the overlay');

    store.resetMapEmptyState();
    assert.equal(store.mapEmptyVisible, true, 'resetMapEmptyState should restore the default empty-state visibility');
    assert.equal(store.mapEmptyMessage, 'No live GPS position yet', 'resetMapEmptyState should restore the default empty-state copy');
  });

  console.log('\n--- timeline store ---\n');
  await test('timeline store starts each session in 2D and persists replay 3D options separately from the live map', () => {
    const context = resetStoreTestContext();
    const store = useTimelineStore();
    assert.equal(store.mapViewMode, '2d');
    assert.equal(store.is3dMapView, false);
    store.setMapViewMode('3d');
    assert.equal(store.is3dMapView, true);
    assert.equal(context.storage.getItem('flightFabric.timelineMapViewMode.v1'), null, '3D should be a session-only choice');
    assert.equal(useLiveMapStore().viewMode, '2d', 'the live map keeps its own choice');
    store.setMap3dOption('colorMode', 'verticalSpeed');
    store.setMap3dOption('verticalScale', 3);
    assert.equal(store.map3dOptions.colorMode, 'verticalSpeed');
    assert.equal(store.map3dOptions.verticalScale, 3);
    assert.deepEqual(JSON.parse(context.storage.getItem('flightFabric.timelineMap3d.v1')), store.map3dOptions);

    assert.equal(store.mapFollowStatus, 'following', 'replay maps start by following the cursor');
    assert.equal(store.mapFollowButtonLabel, 'Center');
    assert.equal(store.mapFollowPaused, false);
    store.setMapFollowStatus('paused');
    assert.equal(store.mapFollowButtonLabel, 'Resume Follow');
    assert.equal(store.mapFollowPaused, true);
    assert.match(store.mapFollowButtonTitle, /follow it again/);
    store.setMapFollowStatus('anything-else');
    assert.equal(store.mapFollowStatus, 'following', 'unknown states fall back to following');
    let centers = 0;
    assert.equal(store.requestMapCenter(), false, 'no center handler bound yet');
    store.bindMapFollowActions({ onCenter: () => { centers += 1; } });
    assert.equal(store.requestMapCenter(), true);
    assert.equal(centers, 1);
    store.bindMapFollowActions({});
    assert.equal(store.requestMapCenter(), false);

    let fits = 0;
    assert.equal(store.requestMap3dFitView(), false, 'no fit handler bound yet');
    store.bindMap3dActions({ onFitView: () => { fits += 1; } });
    assert.equal(store.requestMap3dFitView(), true);
    assert.equal(fits, 1);
    store.bindMap3dActions({});
    assert.equal(store.requestMap3dFitView(), false);

    store.setScene3dLegend({ mode: 'altitude', groundPlaneFt: 900 });
    assert.equal(store.scene3dLegend.groundPlaneFt, 900);
    store.setScene3dStatus('3D view unavailable: WebGL');
    assert.equal(store.scene3dStatus, '3D view unavailable: WebGL');

    context.storage.setItem('flightFabric.timelineMapViewMode.v1', '3d');
    resetStoreTestContext({ storage: context.storage });
    const restored = useTimelineStore();
    assert.equal(restored.mapViewMode, '2d', 'a reopened replay should ignore a saved 3D preference from older versions');
    assert.equal(restored.is3dMapView, false);
    assert.equal(restored.map3dOptions.colorMode, 'verticalSpeed', 'a reopened replay should restore its 3D options');
    assert.equal(restored.map3dOptions.verticalScale, 3);
  });

  await test('timeline store filters flights, persists UI state, and drives websocket actions', () => {
    const storage = createStorage({
      'flightFabric.timelineMapFilters.v1': JSON.stringify({ landing: true, markers: true, flightGuidance: true }),
      'flightFabric.timelineEventFilters.v1': JSON.stringify({ flight_guidance_event: false, automation_event: false }),
      'ff-pfd-overlay-collapsed': '1',
    });
    resetStoreTestContext({ storage });

    const sent = [];
    let selectedLanding = null;

    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestList(payload) {
        sent.push(payload);
        return true;
      },
      onRequestTimeline(payload) {
        sent.push(payload);
        return true;
      },
      onDeleteFlight(payload) {
        sent.push(payload);
        return true;
      },
    });
    assert.equal(store.mapFilters.landing, true, 'stored map filters should hydrate into the store');
    assert.equal(store.mapFilters.markers, true, 'stored map filters should preserve explicit values');
    assert.equal(Object.hasOwn(store.mapFilters, 'flightGuidance'), false);
    assert.equal(Object.hasOwn(store.inspectorFilters, 'flight_guidance_event'), false);
    assert.equal(store.inspectorFilters.automation_event, false);
    assert.equal(store.pfdCollapsed, true, 'stored PFD collapse state should hydrate into the store');
    assert.equal(store.requestListActionBound, true, 'runtime-bound timeline list requests should report as bound');
    assert.equal(store.requestTimelineActionBound, true, 'runtime-bound timeline detail requests should report as bound');
    assert.equal(store.deleteFlightActionBound, true, 'runtime-bound timeline delete requests should report as bound');

    store.ingestMessage({
      type: 'timelineList',
      flights: [
        { flightId: 'F2', route: 'YSSY-KJFK', aircraft: 'A320', timestamp: '2026-05-25T10:00:00Z', fuelBurnGal: 120 },
        { flightId: 'F1', route: 'EGLL-LFPG', aircraft: 'B738', timestamp: '2026-05-24T10:00:00Z', fuelBurnGal: 80 },
      ],
      storage: { dir: 'C:/Flights', exists: true, fileCount: 2, totalBytes: 4096 },
    });
    assert.equal(store.listStatus, 'loaded', 'timeline list ingestion should flip the list state to loaded');
    assert.equal(store.storagePath, 'C:/Flights', 'storage metadata should be exposed via getters');

    store.setRouteFilter('yssy');
    assert.equal(store.visibleFlights.length, 1, 'route filter should narrow visible flights');
    assert.equal(store.visibleFlights[0].flightId, 'F2', 'route filter should keep the matching flight');

    store.setRouteFilter('');
    store.setAircraftFilter('b738');
    assert.equal(store.visibleFlights.length, 1, 'aircraft filter should narrow visible flights');
    assert.equal(store.visibleFlights[0].flightId, 'F1', 'aircraft filter should keep the matching flight');

    store.setAircraftFilter('');
    store.setSort('fuel_burn_desc');
    assert.equal(store.visibleFlights[0].flightId, 'F2', 'fuel-burn sort should place the highest burn first');
    store.setSort('recent');

    assert.equal(store.requestList(), true, 'requestList should send when websocket is open');
    assert.equal(store.listStatus, 'loading', 'requestList should flip the list state to loading');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimelineList',
      useHistoryIndex: true,
      limit: 300,
      offset: 0,
      requestId: 1,
    }, 'requestList should emit the indexed timeline list request');

    assert.equal(store.requestTimeline('flight.csv', 'F2'), true, 'requestTimeline should support file-path payloads');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      filePath: 'flight.csv',
      flightId: 'F2',
      requestId: 1,
    }, 'requestTimeline should send request-scoped file-path payloads when given a CSV path');
    assert.equal(store.timelineLoading, true, 'requestTimeline should mark timeline detail loading while the backend responds');
    assert.equal(store.timelineLoadingFlightKey, 'flight.csv', 'requestTimeline should default the loading key to the requested CSV path');
    assert.equal(store.timelineMobileViewerOpen, true, 'requestTimeline should open the fullscreen mobile timeline viewer when a request is sent');
    assert.equal(store.mapEmptyVisible, true, 'requestTimeline should show replay-map loading feedback while the backend responds');
    assert.equal(store.mapEmptyMessage, 'Loading timeline replay...', 'requestTimeline should replace stale replay-map empty copy while loading');
    assert.equal(
      store.isCurrentTimelineRequestMessage({
        type: 'timeline',
        timeline: { filePath: 'flight.csv', flightId: 'F2' },
      }),
      true,
      'a matching legacy Timeline response without a request ID should complete the active loading request',
    );
    assert.equal(
      store.isCurrentTimelineRequestMessage({
        type: 'timeline',
        timeline: { filePath: 'other-flight.csv', flightId: 'OTHER' },
      }),
      false,
      'an uncorrelated legacy Timeline response must not replace the selected flight',
    );
    store.closeTimelineMobileViewer();
    assert.equal(store.timelineMobileViewerOpen, false, 'closeTimelineMobileViewer should hide the fullscreen mobile timeline viewer without clearing the loaded timeline');
    store.clearTimelineLoading();
    assert.equal(store.timelineLoading, false, 'clearTimelineLoading should reset timeline detail loading state');

    assert.equal(store.requestTimeline('flight.csv', 'F2', { flightKey: 'F2-key', flightLabel: 'EGLL-LFPG' }), true, 'requestTimeline should accept loading display metadata');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      filePath: 'flight.csv',
      flightId: 'F2',
      requestId: 2,
    }, 'requestTimeline should keep loading metadata local while assigning a fresh request id');
    assert.equal(store.timelineLoadingFlightKey, 'F2-key', 'requestTimeline should store the supplied loading key');
    assert.equal(store.timelineLoadingFlightLabel, 'EGLL-LFPG', 'requestTimeline should store the supplied loading label');
    store.clearTimelineLoading();

    assert.equal(store.requestTimeline(undefined, 'F2', { flightKey: 'F2', flightLabel: 'Fallback ID' }), true, 'requestTimeline should fall back to the legacy flight id when no CSV path is available');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      flightId: 'F2',
      requestId: 3,
    }, 'requestTimeline should send a request-scoped flight-id payload when rows have no CSV path');
    assert.equal(store.timelineLoadingFlightKey, 'F2', 'requestTimeline should keep loading feedback tied to flight-id-only rows');
    assert.equal(store.timelineLoadingFlightLabel, 'Fallback ID', 'requestTimeline should keep loading copy for flight-id-only rows');
    store.clearTimelineLoading();

    const isoFlightId = '2026-08-08T01:02:03.000Z';
    assert.equal(store.requestTimeline(isoFlightId, isoFlightId), true, 'ISO recording identities should remain flight IDs');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      flightId: isoFlightId,
      requestId: 4,
    }, 'a timestamp dot in a flight ID must not be mistaken for a local file path');
    store.clearTimelineLoading();

    store.setLoadedTimelineIdentity({
      filePath: 'C:/Flights/F2.csv',
      flightId: 'F2',
      route: 'YSSY-KJFK',
      aircraft: 'Standard Cabin',
      aircraftProfileId: 'inibuilds-tristar',
      startTime: '2026-08-14T07:05:00.000Z',
      simDateTimeLocal: '2026-08-13T19:24:36',
      simDateTimeUtc: '2026-08-13T09:24:36Z',
    });
    assert.equal(store.loadedTimelineSimDateTimeLocal, '2026-08-13T19:24:36', 'loaded identity should retain simulator-local flight time');
    assert.equal(store.loadedTimelineSimDateTimeUtc, '2026-08-13T09:24:36Z', 'loaded identity should retain simulator UTC flight time');
    assert.equal(store.loadedTimelineRecordingStartTime, '2026-08-14T07:05:00.000Z', 'loaded identity should retain the recording start time');
    assert.equal(store.refreshTimelinePage(), true, 'page refresh should request the flight list and reload the open timeline');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimelineList',
      useHistoryIndex: true,
      limit: 300,
      offset: 0,
      requestId: 2,
    }, 'page refresh should refresh the saved-flight list first');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      filePath: 'C:/Flights/F2.csv',
      flightId: 'F2',
      requestId: 5,
    }, 'page refresh should reload the currently open timeline with the shared request sequence');
    assert.equal(store.timelineLoadingFlightKey, 'C:/Flights/F2.csv', 'page refresh should show loading feedback for the open timeline');
    assert.equal(store.timelineLoadingFlightLabel, 'YSSY-KJFK', 'page refresh should preserve the open timeline label');
    assert.equal(store.timelineMobileViewerOpen, true, 'page refresh should preserve an already-open timeline viewer');
    store.clearTimelineLoading();

    store.closeTimelineMobileViewer();
    store.setLoadedTimelineIdentity({
      filePath: 'C:/Flights/F2.csv',
      flightId: 'F2',
      route: 'YSSY-KJFK',
    });
    assert.equal(store.refreshTimelinePage(), true, 'page refresh should still reload the last timeline after its viewer is closed');
    sent.shift();
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      filePath: 'C:/Flights/F2.csv',
      flightId: 'F2',
      requestId: 6,
    }, 'closed-viewer refresh should still update the timeline data in the background');
    assert.equal(store.timelineMobileViewerOpen, false, 'page refresh should not reopen a closed timeline viewer');
    store.clearTimelineLoading();

    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    let finishTimerCallback = null;
    let finishTimerDelay = null;
    globalThis.setTimeout = (callback, delay) => {
      finishTimerCallback = callback;
      finishTimerDelay = delay;
      return 444;
    };
    globalThis.clearTimeout = () => {};
    try {
      assert.equal(store.requestTimeline('fast.csv', 'F3'), true, 'requestTimeline should start loading before fast backend responses');
      assert.deepEqual(sent.shift(), {
        type: 'requestTimeline',
        filePath: 'fast.csv',
        flightId: 'F3',
        requestId: 7,
      }, 'fast timeline requests should still send the request-scoped CSV payload');
      store.timelineLoadingStartedAtMs = typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
      store.finishTimelineLoading();
      assert.equal(store.timelineLoading, true, 'finishTimelineLoading should keep very fast responses visible for a paintable moment');
      assert.equal(typeof finishTimerCallback, 'function', 'finishTimelineLoading should schedule a delayed clear for fast responses');
      assert.ok(finishTimerDelay > 0 && finishTimerDelay <= 500, 'finishTimelineLoading should use a short delayed clear');
      finishTimerCallback();
      assert.equal(store.timelineLoading, false, 'the delayed finish callback should clear timeline loading');

      assert.equal(store.requestTimeline('first-fast.csv', 'F4'), true, 'a new fast timeline request should start loading');
      assert.deepEqual(sent.shift(), {
        type: 'requestTimeline',
        filePath: 'first-fast.csv',
        flightId: 'F4',
        requestId: 8,
      }, 'the first fast request should be sent');
      store.timelineLoadingStartedAtMs = typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
      store.finishTimelineLoading();
      const staleFinishTimerCallback = finishTimerCallback;
      assert.equal(store.requestTimeline('second-fast.csv', 'F5'), true, 'a newer timeline request should replace pending finish timers');
      assert.deepEqual(sent.shift(), {
        type: 'requestTimeline',
        filePath: 'second-fast.csv',
        flightId: 'F5',
        requestId: 9,
      }, 'the second fast request should be sent');
      staleFinishTimerCallback();
      assert.equal(store.timelineLoading, true, 'a stale finish timer should not clear a newer timeline request');
      assert.equal(store.timelineLoadingFlightKey, 'second-fast.csv', 'a newer timeline request should keep its loading key');
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      store.clearTimelineLoading();
    }

    assert.equal(store.deleteFlight('flight.csv', { mtimeMs: 1779638400000, sizeBytes: 8192 }), true, 'deleteFlight should send when websocket is open');
    assert.deepEqual(sent.shift(), {
      type: 'deleteFlightCsv',
      filePath: 'flight.csv',
      mtimeMs: 1779638400000,
      sizeBytes: 8192,
    }, 'deleteFlight should send the delete request');

    const landingEvent = { type: 'landing', id: 42 };
    store.setDetail({ visible: true, selectedLandingEvent: landingEvent });
    assert.equal(store.openSelectedLanding(), false, 'openSelectedLanding should report when no runtime landing action is bound');
    store.bindDetailActions({
      onOpenSelectedLanding(event) {
        selectedLanding = event;
        return true;
      },
    });
    assert.equal(store.detailLandingActionBound, true, 'timeline detail actions should report when the landing handoff is bound');
    assert.equal(store.openSelectedLanding(), true, 'openSelectedLanding should dispatch through the bound landing handler');
    assert.deepEqual(selectedLanding, landingEvent, 'openSelectedLanding should pass the selected event through unchanged');
    store.openTimelineMobileViewer();
    let landingLoadStarted = false;
    let landingLoadError = '';
    store.bindDetailActions({
      onOpenSelectedLanding(event) {
        selectedLanding = event;
        return true;
      },
      onFlightLandingLoadStart() {
        landingLoadStarted = true;
      },
      onFlightLandingLoadError(error) {
        landingLoadError = String(error || '');
      },
    });
    assert.equal(store.openFlightLanding({
      filePath: 'full-flight.csv',
      flightId: 'F6',
      latestLandingEvent: { id: 'from-flight-row', grade: 'Good' },
    }), true, 'flight-row landing shortcut should request the full timeline before opening the landing card');
    assert.equal(landingLoadStarted, true, 'flight-row landing shortcut should publish loading state for the modal');
    assert.deepEqual(sent.shift(), {
      type: 'requestTimeline',
      filePath: 'full-flight.csv',
      flightId: 'F6',
      requestId: 10,
    }, 'flight-row landing shortcut should share the normal Timeline request sequence');
    assert.equal(store.timelineMobileViewerOpen, false, 'flight-row landing shortcut should close any open timeline modal without switching tabs');
    assert.equal(store.openPendingFlightLandingFromTimeline({
      events: [
        { id: 'taxi', type: 'phase' },
        { id: 'from-flight-row', type: 'landing', grade: 'Outstanding', touchdownDistance: { distanceFt: 305 } },
      ],
    }), true, 'full timeline response should open the matching landing event');
    assert.deepEqual(
      selectedLanding,
      { id: 'from-flight-row', type: 'landing', grade: 'Outstanding', touchdownDistance: { distanceFt: 305 } },
      'flight-row landing shortcut should open the full timeline landing event instead of the summary payload',
    );
    assert.equal(landingLoadError, '', 'successful landing timeline load should not publish an error');

    const selectedRows = [];
    store.bindInspectorActions({
      onSelectRow(row) {
        selectedRows.push(row.rowKey);
        store.setDetail({
          visible: true,
          type: 'Landing',
          title: 'Landing at YSSY 34L',
        });
      },
    });
    store.setInspectorState({
      flightIdText: 'YSSY-KJFK (2h 0m)',
      routeText: 'YSSY-KJFK',
      routeVisible: true,
      rows: [{
        rowKey: 'landing-row',
        title: 'Landing at YSSY 34L',
        subtitle: '136 kts - 305ft TDZ',
        timeOffsetText: '00:12',
        badges: [{ text: 'OUTSTANDING', toneClass: 'positive' }],
        countText: '',
        type: 'marker',
      }],
      selectedRowKey: '',
      emptyVisible: false,
    });
    assert.equal(store.inspectorEventListVisible, true, 'timeline inspector should expose visible rows through the store');
    assert.equal(store.inspectorRouteVisible, true, 'timeline inspector route visibility should be store-backed');
    store.setInspectorState({ emptyVisible: true, emptyMessage: 'Could not load timeline: CSV is too large' });
    assert.equal(store.inspectorEmptyVisible, true, 'setInspectorState should show empty state when no rows exist');
    assert.equal(store.inspectorEmptyMessage, 'Could not load timeline: CSV is too large', 'setInspectorState should store custom empty-state copy');
    store.setInspectorState({
      rows: [{
        rowKey: 'landing-row',
        title: 'Landing at YSSY 34L',
        subtitle: '136 kts - 305ft TDZ',
        timeOffsetText: '00:12',
        badges: [{ text: 'OUTSTANDING', toneClass: 'positive' }],
        countText: '',
        type: 'marker',
      }],
      selectedRowKey: '',
      emptyVisible: false,
    });
    assert.equal(store.selectEventRow('landing-row'), true, 'selectEventRow should route clicks through the bound store handler');
    assert.equal(store.inspectorSelectedRowKey, 'landing-row', 'selectEventRow should track the active row key');
    assert.deepEqual(selectedRows, ['landing-row'], 'selectEventRow should call the registered inspector selection handler');

    store.setInspectorState({
      rows: [
        { rowKey: 'phase-row', event: { type: 'phase_start' } },
        { rowKey: 'first-landing-row', event: { type: 'landing' } },
        { rowKey: 'taxi-row', event: { type: 'phase_start' } },
        { rowKey: 'latest-landing-row', event: { type: 'landing', id: 'latest', approach: { verdict: 'MARGINAL' } } },
      ],
      emptyVisible: false,
    });
    assert.equal(store.latestLandingInspectorRow?.rowKey, 'latest-landing-row', 'landing shortcut should target the most recent landing in the full inspector list');
    store.setSelectedEventRowKey('taxi-row');
    store.setDetail({ visible: true, title: 'Taxi' });
    assert.equal(store.openLatestLanding(), true, 'landing shortcut opens the debrief directly');
    assert.deepEqual(selectedLanding, store.latestLandingInspectorRow.event, 'the full latest landing and its assessment reach the debrief');
    assert.equal(store.inspectorSelectedRowKey, 'taxi-row', 'direct debrief preserves the current event selection');
    assert.equal(store.detailTitle, 'Taxi', 'direct debrief preserves existing details');
    assert.deepEqual(selectedRows, ['landing-row'], 'direct debrief does not open an intermediate event summary');
    store.bindDetailActions({});
    assert.equal(store.openLatestLanding(), false, 'an unbound debrief action is unavailable');


    store.setDetail({
      visible: true,
      type: 'Landing',
      title: 'Landing at YSSY 34L',
      metricSections: [{
        key: 'landing-snapshot',
        title: 'Landing Snapshot',
        rows: [{ key: 'ias', label: 'IAS', value: '136 kts' }],
        noteText: '',
        emptyText: '',
      }],
      approachProfileHtml: '<svg viewBox=\"0 0 10 10\"></svg>',
      topdownProfileHtml: '<svg viewBox=\"0 0 10 10\"><circle cx=\"5\" cy=\"5\" r=\"2\" /></svg>',
      landingActionVisible: true,
      selectedLandingEvent: landingEvent,
    });
    assert.equal(store.detailMetricSections.length, 1, 'setDetail should store structured metric sections');
    assert.equal(store.detailMetricSections[0].rows[0].value, '136 kts', 'detail metric rows should preserve their value text');
    assert.match(store.detailTopdownProfileHtml, /<circle/, 'setDetail should preserve generated top-down profile markup');

    store.setMapFilter('scores', true);
    const persistedFilters = JSON.parse(storage.getItem('flightFabric.timelineMapFilters.v1'));
    assert.equal(persistedFilters.scores, true, 'setMapFilter should persist the new filter state');
    assert.equal(Object.hasOwn(persistedFilters, 'flightGuidance'), false);

    store.togglePfdCollapsed();
    assert.equal(storage.getItem('ff-pfd-overlay-collapsed'), '0', 'togglePfdCollapsed should persist the collapsed state');
    store.clearInspector();
    assert.equal(store.inspectorEventListVisible, false, 'clearInspector should remove timeline rows from the store');
    assert.equal(store.inspectorEmptyVisible, true, 'clearInspector should restore the empty inspector state');
    assert.equal(store.inspectorEmptyMessage, 'No timeline loaded', 'clearInspector should restore the default empty copy');
    assert.equal(store.openLatestLanding(), false, 'landing shortcut should be unavailable without a landing row');
  });

  await test('timeline event filters default on, persist and paginate the visible rows without changing the recording or scores', () => {
    const { storage } = installBrowserGlobals();
    setActivePinia(createPinia());
    const store = useTimelineStore();
    const configurationRows = Array.from({ length: 300 }, (_, index) => ({
      rowKey: `flap-${index}`, event: { type: 'configuration_event', eventType: 'flaps_changed' },
    }));
    const importantRows = Array.from({ length: 300 }, (_, index) => ({
      rowKey: `alert-${index}`, event: { type: 'violation_start' },
    }));
    const rows = [...configurationRows, ...importantRows,
      { rowKey: 'automation', event: { type: 'automation_event' } },
      { rowKey: 'landing', event: { type: 'landing' } },
    ];
    assert.ok(Object.values(store.inspectorFilters).every(value => value === true));
    store.setInspectorState({ rows, emptyVisible: false });
    store.setSummary({ eventCountText: '602', violationCountText: '300' });
    const originalSummary = [store.eventCountText, store.violationCountText];
    store.selectEventRow('flap-0');
    store.setDetail({ visible: true, title: 'Flaps extended' });
    store.setInspectorFilter('configuration_event', false);
    assert.equal(store.inspectorHiddenRowCount, 300);
    assert.equal(store.inspectorRows[0].rowKey, 'alert-0');
    assert.equal(store.inspectorRows.length, 250, 'filter before pagination');
    assert.equal(store.inspectorSelectedRowKey, '');
    assert.equal(store.detailVisible, false, 'close a selected event that was hidden');
    store.showMoreInspectorRows();
    assert.equal(store.inspectorRows.length, 302);
    assert.equal(store.hasMoreInspectorRows, false);
    store.setInspectorFilter('automation_event', false);
    assert.equal(store.inspectorHiddenRowCount, 301);
    assert.equal(store.selectEventRow('landing'), true);
    assert.equal(store.inspectorRows.at(-1).rowKey, 'landing', 'landing selection expands the filtered page');
    assert.equal(store.ensureInspectorRowVisible('flap-0'), false, 'map/replay selection must not silently enable hidden event types');
    assert.deepEqual(store.inspectorAllRows, rows);
    assert.deepEqual([store.eventCountText, store.violationCountText], originalSummary);
    assert.equal(storage.getItem('flightFabric.timelineMapFilters.v1'), null);
    store.setInspectorFilter('violation_start', false);
    assert.equal(store.inspectorTotalRowCount, 301, 'the routine-event filter cannot hide violations');
    setActivePinia(createPinia());
    const reopened = useTimelineStore();
    assert.equal(reopened.inspectorFilters.configuration_event, false);
    reopened.setInspectorState({ rows: configurationRows });
    assert.equal(reopened.inspectorRows.length, 0);
    assert.equal(reopened.inspectorHiddenRowCount, 300);
    reopened.setInspectorFilter('configuration_event', true);
    assert.equal(reopened.inspectorRows.length, 250);
    reopened.showMoreInspectorRows();
    assert.deepEqual(reopened.inspectorRows, configurationRows);
    reopened.clearInspector();
    assert.equal(reopened.inspectorFilters.automation_event, false, 'changing flights retains the preference');
  });

  await test('timeline event filters tolerate invalid or unavailable browser storage', () => {
    for (const saved of ['{invalid', 'null', '[]', '{"configuration_event":"false"}']) {
      installBrowserGlobals({ storage: createStorage({ 'flightFabric.timelineEventFilters.v1': saved }) });
      setActivePinia(createPinia());
      assert.ok(Object.values(useTimelineStore().inspectorFilters).every(Boolean));
    }
    installBrowserGlobals({ storage: { getItem() { throw new Error('Storage unavailable'); }, setItem() { throw new Error('Storage full'); } } });
    setActivePinia(createPinia());
    const store = useTimelineStore();
    assert.ok(Object.values(store.inspectorFilters).every(Boolean));
    assert.doesNotThrow(() => store.setInspectorFilter('configuration_event', false));
    assert.equal(store.inspectorFilters.configuration_event, false, 'filtering still works when preferences cannot be saved');
  });

  await test('timeline store shares one monotonic request sequence across replay entry points', () => {
    resetStoreTestContext();

    const timelineSent = [];
    const listSent = [];
    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestTimeline(payload) {
        timelineSent.push(payload);
        return true;
      },
      onRequestList(payload) {
        listSent.push(payload);
        return true;
      },
    });
    store.bindDetailActions({ onOpenSelectedLanding: () => true });

    assert.equal(store.requestTimeline('first.csv', 'F-first'), true);
    assert.equal(store.requestFlightLanding({
      filePath: 'landing.csv',
      flightId: 'F-landing',
      latestLandingEvent: { id: 'landing-1', type: 'landing' },
    }), true);
    assert.ok(store.pendingFlightLandingRequest, 'landing shortcut should own the current replay handoff');

    store.setLoadedTimelineIdentity({
      filePath: 'rescored.csv',
      flightId: 'F-rescored',
    });
    store.analysisRescoreStatus = 'refreshing';
    store.analysisRescoreLastAction = 'apply';
    assert.equal(store.requestFlightAnalysisRescoreRefresh(), true);

    assert.deepEqual(timelineSent.slice(0, 3), [
      { type: 'requestTimeline', filePath: 'first.csv', flightId: 'F-first', requestId: 1 },
      { type: 'requestTimeline', filePath: 'landing.csv', flightId: 'F-landing', requestId: 2 },
      { type: 'requestTimeline', filePath: 'rescored.csv', flightId: 'F-rescored', requestId: 3 },
    ], 'row selection, landing handoff, and post-rescore reload should share one sequence');
    assert.deepEqual(timelineSent[3], { type: 'requestLogbook', limit: 500 });
    assert.equal(listSent.length, 1, 'post-rescore reload should still refresh the history list');
    assert.equal(store.pendingFlightLandingRequest, null, 'a newer replay request should retire an older landing handoff');
    assert.equal(store.analysisRescorePendingRefreshRequestId, 3);
    assert.equal(store.isCurrentTimelineRequestMessage({ requestId: 2 }), false);
    assert.equal(store.isCurrentTimelineRequestMessage({ requestId: 3 }), true);
    assert.equal(store.isCurrentTimelineRequestMessage({}), false, 'uncorrelated normal replies should fail closed');

    store.clearTimelineLoading();
  });

  await test('timeline flight-analysis rescore is request-scoped, atomic, and refreshes all history views', () => {
    resetStoreTestContext();
    const timelineSent = [];
    const listSent = [];
    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestTimeline(payload) {
        timelineSent.push(payload);
        return true;
      },
      onRequestList(payload) {
        listSent.push(payload);
        return true;
      },
    });
    store.setLoadedTimelineIdentity({
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      route: 'YSSY-KJFK',
      analysisRescore: { applied: false, revision: 0 },
    });

    assert.equal(store.openAnalysisRescoreModal(), true, 'a loaded flight should open the dedicated scoring-review modal');
    assert.equal(store.analysisRescoreModalOpen, true);
    store.closeAnalysisRescoreModal();
    assert.equal(store.analysisRescoreModalOpen, false, 'scoring review should close without changing the loaded flight');

    assert.equal(store.canRequestAnalysisRescorePreview, true, 'a loaded historic flight should enable flight-level preview without selecting a landing');
    assert.equal(store.requestAnalysisRescorePreview(), true, 'preview should use the bound timeline request channel');
    assert.deepEqual(timelineSent.shift(), {
      type: 'requestTimeline',
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      requestId: 1,
      scoringMode: 'current-preview',
    });
    assert.equal(store.analysisRescorePreviewStatus, 'loading');
    assert.equal(store.applyAnalysisRescorePreviewMessage({
      type: 'timeline',
      scoringMode: 'current-preview',
      requestId: 0,
      timeline: { analysisRescorePreview: {} },
    }), false, 'stale preview responses should be ignored');
    assert.equal(store.analysisRescorePreviewStatus, 'loading');

    assert.equal(store.applyAnalysisRescorePreviewMessage({
      type: 'timeline',
      scoringMode: 'current-preview',
      requestId: 1,
      timeline: {
        analysisRescorePreview: {
          available: true,
          previewFingerprint: 'preview-fingerprint',
          baseRevision: 0,
          sourceFingerprint: 'source-fingerprint',
          analysisContractFingerprint: 'contract-fingerprint',
          changedMetricCount: 2,
          landingCount: 1,
          landings: [{
            landingKey: '42',
            label: 'Landing at KJFK 22L',
            metrics: [
              { key: 'touchdown-rate', label: 'Touchdown rate', recorded: 'GOOD', current: 'FIRM', changed: true },
              { key: 'stability', label: 'Approach stability', recorded: 'Stable 86%', current: 'Unstable 72%', changed: true },
              { key: 'bounce', label: 'Bounce', recorded: 'Clean', current: 'Clean', changed: false },
            ],
          }],
        },
      },
    }), true);
    assert.equal(store.analysisRescorePreviewStatus, 'ready');
    assert.equal(store.analysisRescorePreview.changedMetricCount, 2);
    assert.equal(store.analysisRescorePreview.groups[0].metrics[0].label, 'Touchdown rate');
    assert.equal(store.analysisRescorePreview.groups[0].metrics[2].changed, false);

    assert.equal(store.applyCurrentFlightAnalysisRescore(), true, 'a complete preview should be durably applicable as one snapshot');
    assert.deepEqual(timelineSent.shift(), {
      type: 'applyFlightAnalysisRescore',
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      requestId: 1,
      previewFingerprint: 'preview-fingerprint',
      baseRevision: 0,
      sourceFingerprint: 'source-fingerprint',
      analysisContractFingerprint: 'contract-fingerprint',
    }, 'apply must send only immutable preview guards, never client-computed scores');
    assert.equal(store.applyFlightAnalysisRescoreResult({
      type: 'flightAnalysisRescoreResult',
      requestId: 0,
      action: 'apply',
      success: true,
      revision: 3,
    }), false, 'stale mutation results should be ignored');
    assert.equal(store.applyFlightAnalysisRescoreResult({
      type: 'flightAnalysisRescoreResult',
      requestId: 1,
      action: 'apply',
      success: true,
      revision: 3,
      appliedAt: '2026-08-08T00:00:00.000Z',
      snapshotFingerprint: 'saved-snapshot-3',
    }), true);
    assert.equal(store.analysisRescoreStatus, 'refreshing');
    assert.equal(store.analysisRescore.applied, true);
    assert.equal(store.analysisRescorePreview, null, 'saved previews should be discarded because their fingerprints are now stale');

    assert.equal(store.requestFlightAnalysisRescoreRefresh(), true);
    assert.deepEqual(timelineSent.shift(), {
      type: 'requestTimeline',
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      requestId: 1,
    }, 'successful apply should reload the effective Timeline');
    assert.deepEqual(timelineSent.shift(), { type: 'requestLogbook', limit: 500 }, 'successful apply should refresh Logbook');
    assert.equal(listSent.length, 1, 'successful apply should refresh the flight list and history index');
    store.setLoadedTimelineIdentity({
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      analysisRescore: {
        applied: true,
        revision: 3,
        appliedAt: '2026-08-08T00:00:00.000Z',
        snapshotFingerprint: 'saved-snapshot-3',
      },
    });
    assert.equal(store.finishFlightAnalysisRescoreRefresh({ requestId: 1 }), true);
    assert.equal(store.analysisRescoreStatus, 'applied');

    assert.equal(store.revertFlightAnalysisRescore(), true, 'the whole saved analysis should expose one reversible restore action');
    assert.deepEqual(timelineSent.shift(), {
      type: 'revertFlightAnalysisRescore',
      filePath: 'C:/Flights/F-preview.csv',
      flightId: 'F-preview',
      requestId: 2,
      expectedRevision: 3,
      expectedSnapshotFingerprint: 'saved-snapshot-3',
    });
    assert.equal(store.applyFlightAnalysisRescoreResult({
      type: 'flightAnalysisRescoreResult',
      requestId: 2,
      action: 'revert',
      success: true,
      revision: 4,
    }), true);
    assert.equal(store.analysisRescoreStatus, 'refreshing');
    assert.equal(store.analysisRescore.applied, false);

    store.clearAnalysisRescoreActionState();
    assert.equal(store.requestAnalysisRescorePreview(), true);
    assert.equal(store.applyAnalysisRescorePreviewMessage({
      type: 'timeline',
      scoringMode: 'current-preview',
      requestId: 2,
      timeline: {
        analysisRescorePreview: {
          available: true,
          complete: true,
          previewFingerprint: 'incomplete-preview',
          baseRevision: 4,
          sourceFingerprint: 'source-fingerprint',
          analysisContractFingerprint: 'contract-fingerprint',
          landings: [{
            landingKey: '42',
            available: false,
            reason: 'recorded_profile_unavailable',
            metrics: [],
          }],
        },
      },
    }), true);
    assert.equal(store.analysisRescorePreview.available, false, 'one unavailable landing must fail the flight-wide preview closed');
    assert.equal(store.canApplyFlightAnalysisRescore, false, 'partial flight analysis must never be saveable');

    assert.equal(store.requestAnalysisRescorePreview(), true);
    assert.equal(store.applyAnalysisRescorePreviewError({
      type: 'timelineError',
      scoringMode: 'current-preview',
      requestId: 3,
      error: 'Recorded profile is unavailable',
    }), true);
    assert.equal(store.analysisRescorePreviewStatus, 'error');
    assert.equal(store.analysisRescorePreviewError, 'Recorded profile is unavailable');
  });

  await test('timeline store surfaces timeline list failures instead of an empty-list state', () => {
    resetStoreTestContext();

    const sent = [];
    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestList(payload) {
        sent.push(payload);
        return true;
      },
    });

    assert.equal(store.requestList(), true, 'timeline list refresh should send through the bound runtime action');
    assert.equal(store.listStatus, 'loading', 'requestList should mark the list as loading');
    assert.equal(store.emptyStateMessage, 'Loading saved timelines...', 'empty list loading state should not look like a legitimate empty log');

    store.ingestMessage({
      type: 'timelineListError',
      error: 'Privileged session required for this action.',
    });

    assert.equal(store.listStatus, 'error', 'timeline list errors should flip the list state to error');
    assert.equal(store.emptyStateMessage, 'Privileged session required for this action.', 'timeline list errors should be visible to the user');
    assert.deepEqual(sent, [{
      type: 'requestTimelineList',
      useHistoryIndex: true,
      limit: 300,
      offset: 0,
      requestId: 1,
    }], 'timeline list failure test should issue exactly one request');
  });

  await test('timeline store keeps the first-load placeholder while an active CSV read is retryable', () => {
    resetStoreTestContext();

    const store = useTimelineStore();
    store.bindRequestActions({ onRequestList: () => true });
    store.requestList();
    store.ingestMessage({
      type: 'timelineListError',
      requestId: 1,
      error: 'Active flight CSV is not ready yet',
      retryable: true,
      retryAfterMs: 500,
    });

    assert.equal(store.listStatus, 'loading', 'retryable first-load races should remain visibly in progress');
    assert.equal(store.listErrorMessage, '', 'transient storage details should not be exposed as the page error');
    assert.equal(store.emptyStateMessage, 'Loading saved timelines...', 'retryable first loads should keep loading copy visible');
  });

  await test('timeline store times out an unanswered list request and re-enables refresh', () => {
    resetStoreTestContext();

    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    let timeoutCallback = null;
    let timeoutDelay = null;
    const clearedTimers = [];
    globalThis.setTimeout = (callback, delay) => {
      timeoutCallback = callback;
      timeoutDelay = delay;
      return 4242;
    };
    globalThis.clearTimeout = (timerId) => {
      clearedTimers.push(timerId);
    };

    try {
      const store = useTimelineStore();
      store.bindRequestActions({ onRequestList: () => true });
      assert.equal(store.requestList(), true);
      assert.equal(store.listStatus, 'loading');
      assert.equal(timeoutDelay, 30_000, 'saved-flight requests should have a bounded response wait');

      timeoutCallback();

      assert.equal(store.listStatus, 'error', 'an unanswered request must leave the loading state');
      assert.equal(
        store.emptyStateMessage,
        'Saved flights did not respond. Select Refresh Page to try again.',
      );
      assert.equal(store._timelineListResponseTimer, null);

      store.markListDisconnected();
      assert.equal(store.listStatus, 'not-connected');
      assert.equal(store.emptyStateMessage, 'Not connected to backend');
      assert.deepEqual(clearedTimers, []);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  await test('timeline store clears stale viewer state when a new timeline starts loading', () => {
    resetStoreTestContext();

    const store = useTimelineStore();
    store.setLoadedTimelineIdentity({
      filePath: 'old-flight.csv',
      flightId: 'OLD',
      route: 'EGLL-LFPG',
      aircraft: 'Airbus A320',
      aircraftProfileId: 'fbw-a32nx',
      startTime: '2026-01-03T02:45:00.000Z',
      simDateTimeLocal: '2026-01-02T15:30:00',
      simDateTimeUtc: '2026-01-02T14:30:00Z',
    });
    store.setSummary({
      visible: true,
      eventCountText: '42',
      violationCountText: '3',
      durationText: '1h',
      distanceText: '144 NM',
      fuelBurnText: '365 kg',
      scoreImpactText: '-2',
    });
    store.setInspectorState({
      flightIdText: 'EGLL-LFPG (1h)',
      routeText: 'EGLL-LFPG',
      routeVisible: true,
      rows: [{ rowKey: 'old-row', title: 'Old landing', badges: [] }],
      selectedRowKey: 'old-row',
      emptyVisible: false,
    });
    store.setDetail({
      visible: true,
      type: 'Landing',
      title: 'Old landing detail',
      metricSections: [{ key: 'old', rows: [] }],
    });
    store.setScrubberState({
      visible: true,
      disabled: false,
      max: '120000',
      value: '45000',
    });
    store.setAltitudeProfileState({
      visible: true,
      pathD: 'M 22 70 L 624 12',
    });

    store.beginTimelineLoading({
      flightKey: 'new-flight.csv',
      flightLabel: 'YSSY-KJFK',
    });

    assert.equal(store.timelineLoading, true, 'beginTimelineLoading should put the viewer in loading mode');
    assert.equal(store.timelineLoadingFlightKey, 'new-flight.csv', 'loading state should track the requested flight');
    assert.equal(store.loadedTimelineFlightLabel, '', 'loading a new flight should clear the old loaded title');
    assert.equal(store.loadedTimelineAircraftLabel, '', 'loading a new flight should clear the old aircraft type');
    assert.equal(store.loadedTimelineRecordingStartTime, '', 'loading a new flight should clear the old recording start time');
    assert.equal(store.loadedTimelineSimDateTimeLocal, '', 'loading a new flight should clear the old simulator-local datetime');
    assert.equal(store.loadedTimelineSimDateTimeUtc, '', 'loading a new flight should clear the old simulator UTC datetime');
    assert.equal(store.summaryVisible, false, 'loading a new flight should hide the previous summary');
    assert.equal(store.detailVisible, false, 'loading a new flight should hide the previous detail panel');
    assert.equal(store.inspectorEventListVisible, false, 'loading a new flight should clear stale inspector rows');
    assert.equal(store.inspectorEmptyVisible, true, 'loading a new flight should show an inspector placeholder');
    assert.equal(store.inspectorEmptyMessage, 'Loading timeline replay...', 'loading copy should be explicit in the inspector');
    assert.equal(store.inspectorFlightIdText, 'Opening timeline...', 'inspector header should not repeat the requested route');
    assert.equal(store.scrubberVisible, false, 'loading a new flight should hide the previous scrubber');
    assert.equal(store.altitudeProfileVisible, false, 'loading a new flight should hide the previous altitude profile');
    assert.equal(store.mapEmptyVisible, true, 'loading a new flight should show the replay placeholder');
    assert.equal(store.mapEmptyMessage, 'Loading timeline replay...', 'map placeholder should make loading clear');
  });

  await test('configuration telemetry preserves missing state instead of inventing off or retracted values', () => {
    setActivePinia(createPinia());
    const flight = useFlightStore();
    flight.updateGear({ state: 'DOWN' });
    assert.equal(flight.telemetry.gear.parkingBrake, null);
    flight.updateLights({ available: true, nav: true });
    assert.equal(flight.telemetry.lights.nav, true);
    assert.equal(flight.telemetry.lights.landing, null);
    for (const value of [null, {}, { fraction: null }, { percent: NaN }, { percent: -1 }, { percent: 101 }]) {
      flight.updateFlaps({ value });
      assert.equal(flight.telemetry.flaps, '--');
      assert.equal(flight.telemetry.flapsUnit, '');
    }
    flight.updateFlaps({ value: { notch: 5, label: '5', percent: 20 } });
    assert.equal(flight.telemetry.flaps, '5');
    assert.equal(flight.telemetry.flapsUnit, '');
    flight.updateFlaps({ value: { notch: 0, percent: 0 } });
    assert.equal(flight.telemetry.flaps, 'UP');
    assert.equal(flight.telemetry.flapsUnit, '');
    flight.updateFlaps({ value: { fraction: 0.25 } });
    assert.equal(flight.telemetry.flaps, '25');
    assert.equal(flight.telemetry.flapsUnit, '%');
  });

  await test('timeline store appends indexed Recent Flights pages without rebuilding the first page', () => {
    resetStoreTestContext();

    const sent = [];
    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestList(payload) {
        sent.push(payload);
        return true;
      },
    });

    store.ingestMessage({
      type: 'timelineList',
      flights: [
        { flightId: 'F1', filePath: 'C:/Flights/F1.csv', route: 'EGLL-LFPG', timestamp: '2026-05-24T10:00:00Z' },
        { flightId: 'F2', filePath: 'C:/Flights/F2.csv', route: 'KSEA-KSFO', timestamp: '2026-05-23T10:00:00Z' },
      ],
      index: {
        used: true,
        limit: 2,
        offset: 0,
        totalMatching: 4,
      },
    });

    assert.equal(store.hasMoreVisibleFlights, true, 'indexed metadata should expose backend pages beyond the loaded rows');
    assert.equal(store.flightsMeta, 'Showing 2 of 4 saved flights', 'indexed metadata should show loaded rows against backend total');

    store.showMoreFlights();
    assert.deepEqual(sent, [{
      type: 'requestTimelineList',
      useHistoryIndex: true,
      limit: 300,
      offset: 2,
      requestId: 1,
      indexOnly: true,
    }], 'showMoreFlights should request the next indexed page from the index alone');

    store.ingestMessage({
      type: 'timelineList',
      flights: [
        { flightId: 'F2-duplicate', filePath: 'C:/Flights/F2.csv', route: 'KSEA-KSFO', timestamp: '2026-05-23T10:00:00Z' },
        { flightId: 'F3', filePath: 'C:/Flights/F3.csv', route: 'YSSY-YMML', timestamp: '2026-05-22T10:00:00Z' },
        { flightId: 'F4', filePath: 'C:/Flights/F4.csv', route: 'KLAX-KLAS', timestamp: '2026-05-21T10:00:00Z' },
      ],
      index: {
        used: true,
        limit: 2,
        offset: 2,
        totalMatching: 4,
      },
    });

    assert.deepEqual(
      store.flights.map((flight) => flight.flightId),
      ['F1', 'F2', 'F3', 'F4'],
      'indexed append should merge new rows while ignoring duplicate file identities',
    );
    assert.equal(store.hasMoreVisibleFlights, false, 'all indexed rows should clear the show-more affordance');
  });

  await test('timeline store ignores stale indexed list pages and errors', () => {
    resetStoreTestContext();

    const sent = [];
    const store = useTimelineStore();
    store.bindRequestActions({
      onRequestList(payload) {
        sent.push(payload);
        return true;
      },
    });

    store.requestList({ offset: 300 });
    store.requestList({ offset: 0 });
    assert.equal(sent[0].requestId, 1, 'the older page should carry the first request id');
    assert.equal(sent[1].requestId, 2, 'the replacement page should carry a newer request id');

    store.ingestMessage({
      type: 'timelineList',
      requestId: 2,
      flights: [{ flightId: 'CURRENT', filePath: 'C:/Flights/current.csv', timestamp: '2026-05-25T10:00:00Z' }],
      index: { used: true, paged: true, limit: 300, offset: 0, totalMatching: 1 },
    });
    store.ingestMessage({
      type: 'timelineList',
      requestId: 1,
      flights: [{ flightId: 'STALE', filePath: 'C:/Flights/stale.csv', timestamp: '2026-05-24T10:00:00Z' }],
      index: { used: true, paged: true, limit: 300, offset: 300, totalMatching: 301 },
    });
    store.ingestMessage({ type: 'timelineListError', requestId: 1, error: 'stale failure' });

    assert.deepEqual(store.flights.map((flight) => flight.flightId), ['CURRENT']);
    assert.equal(store.listStatus, 'loaded', 'a stale error should not replace the current successful result');
  });

  await test('background index updates preserve expanded rows and an in-flight Show more page', () => {
    resetStoreTestContext();
    const store = useTimelineStore();
    const requests = [];
    store.bindRequestActions({ onRequestList: payload => { requests.push(payload); return true; } });
    const flights = Array.from({ length: 312 }, (_, day) => ({
      flightId: `flight-${day}`, route: 'YMML-YSSY', timestamp: Date.UTC(2026, 11, 1 - day),
    }));
    const receive = (requestId, offset, total, rows = flights) => store.ingestMessage({
      type: 'timelineList', requestId, flights: rows.slice(offset, Math.min(offset + 300, total)),
      index: { used: true, offset, limit: 300, totalMatching: total },
    });
    receive(undefined, 0, 210);
    store.showMoreFlights();
    assert.equal(store.visibleFlightCount, 210);
    store.requestList({ indexRefresh: 'poll' });
    receive(requests.at(-1).requestId, 0, 310);
    assert.equal(store.visibleFlightCount, 300, 'a background first-page reply keeps the expanded list');

    store.showMoreFlights();
    const olderPage = requests.at(-1);
    assert.equal(olderPage.offset, 300);
    store.setLoadedTimelineIdentity(flights[10]);
    const before = store.flights;
    // The index discovers a flight that sorts into the first, already loaded page.
    const updated = [{ flightId: 'newly-indexed', timestamp: Date.UTC(2026, 11, 2) }, ...flights];
    assert.equal(store.requestList({ indexRefresh: 'poll' }), false, 'polling leaves the user request in flight');
    store.requestList({ indexRefresh: 'complete' });
    const completedPage = requests.at(-1);
    assert.equal(completedPage.offset, 0);
    receive(olderPage.requestId, olderPage.offset, 310);
    receive(completedPage.requestId, 0, updated.length, updated);
    assert.equal(store.flights, before, 'keep the displayed rows until the replacement pages are ready');
    assert.equal(requests.at(-1).offset, 300);
    receive(requests.at(-1).requestId, 300, updated.length, updated);
    assert.deepEqual(store.flights.map(row => row.flightId), updated.map(row => row.flightId));
    assert.equal(store.visibleFlightCount, updated.length);
    assert.equal(store.hasMoreVisibleFlights, false);
    assert.equal(store.loadedTimelineFlightId, flights[10].flightId);
  });

  await test('large indexed lists refresh through the requested depth and discard interrupted pages', () => {
    resetStoreTestContext();
    const store = useTimelineStore();
    const requests = [];
    store.bindRequestActions({ onRequestList: payload => { requests.push(payload); return true; } });
    const flights = Array.from({ length: 1203 }, (_, n) => ({ flightId: `flight-${n}` }));
    const receive = (request, rows) => store.ingestMessage({
      type: 'timelineList', requestId: request.requestId,
      flights: rows.slice(request.offset, request.offset + request.limit),
      index: { used: true, offset: request.offset, limit: request.limit, totalMatching: rows.length },
    });
    store.requestList();
    assert.equal(requests.at(-1).indexOnly, undefined, 'opening the list checks the Flight Logs folder');
    receive(requests.at(-1), flights);
    while (store.visibleFlightCount < 1050) {
      store.showMoreFlights();
      if (store.listStatus === 'loading') receive(requests.at(-1), flights);
    }
    assert.equal(store.flights.length, 1200);
    store.requestList({ indexRefresh: 'poll' });
    store.showMoreFlights();
    const updated = [{ flightId: 'indexed-at-front' }, ...flights];
    for (const offset of [0, 300, 600, 900, 1200]) {
      assert.equal(requests.at(-1).offset, offset);
      assert.equal(requests.at(-1).indexOnly, true, 'background index pages read the index alone');
      assert.equal(store.flights[0].flightId, 'flight-0');
      receive(requests.at(-1), updated);
    }
    assert.deepEqual(store.flights.map(row => row.flightId), updated.map(row => row.flightId));

    store.requestList({ indexRefresh: 'complete' });
    receive(requests.at(-1), updated);
    const interrupted = requests.at(-1);
    assert.equal(interrupted.offset, 300);
    store.markListRestricted();
    receive(interrupted, updated);
    assert.equal(store.listStatus, 'restricted');
    assert.deepEqual(store.flights, []);
  });

  await test('timeline store sends backend filters for paged Recent Flights requests', () => {
    resetStoreTestContext();

    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const timers = new Map();
    let nextTimerId = 1;
    globalThis.setTimeout = (callback) => {
      const timerId = nextTimerId;
      nextTimerId += 1;
      timers.set(timerId, callback);
      return timerId;
    };
    globalThis.clearTimeout = (timerId) => {
      timers.delete(timerId);
    };

    try {
      const sent = [];
      const store = useTimelineStore();
      store.bindRequestActions({
        onRequestList(payload) {
          sent.push(payload);
          return true;
        },
      });

      store.ingestMessage({
        type: 'timelineList',
        flights: [
          { flightId: 'F1', filePath: 'C:/Flights/F1.csv', route: 'EGLL-LFPG', aircraft: 'B738', timestamp: '2026-05-24T10:00:00Z' },
          { flightId: 'F2', filePath: 'C:/Flights/F2.csv', route: 'KSEA-KSFO', aircraft: 'A320', timestamp: '2026-05-23T10:00:00Z' },
        ],
        index: {
          used: true,
          paged: true,
          limit: 2,
          offset: 0,
          totalMatching: 4,
        },
      });

      store.setRouteFilter(' ksfo ');
      store.setAircraftFilter(' A320 ');
      store.setSort('aircraft');
      assert.equal(sent.length, 0, 'filter changes should debounce backend list refreshes');
      assert.equal(timers.size, 1, 'filter/sort changes should coalesce to one backend refresh timer');
      for (const callback of [...timers.values()]) callback();

      assert.deepEqual(sent, [{
        type: 'requestTimelineList',
        useHistoryIndex: true,
        limit: 300,
        offset: 0,
        requestId: 1,
        indexOnly: true,
        routeFilter: 'ksfo',
        aircraftFilter: 'A320',
        sort: 'aircraft',
      }], 'backend-paged refresh should carry active filters and sort and read the index alone');

      sent.length = 0;
      store.ingestMessage({
        type: 'timelineList',
        flights: [
          { flightId: 'F2', filePath: 'C:/Flights/F2.csv', route: 'KSEA-KSFO', aircraft: 'A320', timestamp: '2026-05-23T10:00:00Z' },
        ],
        index: {
          used: false,
          paged: true,
          fallback: 'open_failed',
          limit: 1,
          offset: 0,
          totalMatching: 2,
        },
      });

      store.showMoreFlights();
      assert.deepEqual(sent, [{
        type: 'requestTimelineList',
        useHistoryIndex: true,
        limit: 300,
        offset: 1,
        requestId: 2,
        indexOnly: true,
        routeFilter: 'ksfo',
        aircraftFilter: 'A320',
        sort: 'aircraft',
      }], 'paged fallback metadata should still allow show-more requests with active filters');
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  await test('timeline store removes flights from successful delete results', () => {
    resetStoreTestContext();

    const store = useTimelineStore();
    store.ingestMessage({
      type: 'timelineList',
      flights: [
        {
          flightId: 'F2',
          filePath: 'C:/Flights/delete-me.csv',
          route: 'YSSY-KJFK',
          timestamp: '2026-05-25T10:00:00Z',
          sizeBytes: 8192,
        },
        {
          flightId: 'F1',
          filePath: 'C:/Flights/keep-me.csv',
          route: 'EGLL-LFPG',
          timestamp: '2026-05-24T10:00:00Z',
          sizeBytes: 4096,
        },
      ],
      storage: { dir: 'C:/Flights', exists: true, fileCount: 2, totalBytes: 12288 },
    });

    store.ingestMessage({
      type: 'deleteFlightCsvResult',
      success: true,
      filePath: 'c:\\flights\\DELETE-ME.csv',
      storage: { dir: 'C:/Flights', exists: true, fileCount: 1, totalBytes: 4096 },
    });

    assert.deepEqual(store.flights.map((flight) => flight.flightId), ['F1'], 'successful delete result should remove the matching flight row');
    assert.equal(store.storage.fileCount, 1, 'delete result storage metadata should replace the previous file count');
    assert.equal(store.storage.totalBytes, 4096, 'delete result storage metadata should replace the previous byte total');
  });

  await test('timeline store fallback deletion subtracts the complete bundle size', () => {
    resetStoreTestContext();

    const store = useTimelineStore();
    store.ingestMessage({
      type: 'timelineList',
      flights: [{
        flightId: 'bundle-delete',
        filePath: 'C:/Flights/bundle-delete.csv',
        timestamp: '2026-05-25T10:00:00Z',
        sizeBytes: 8192,
        recordingBundleSizeBytes: 10240,
      }],
      storage: { dir: 'C:/Flights', exists: true, fileCount: 1, totalBytes: 10240 },
    });

    store.ingestMessage({
      type: 'deleteFlightCsvResult',
      success: true,
      filePath: 'C:/Flights/bundle-delete.csv',
    });

    assert.equal(store.storage.fileCount, 0);
    assert.equal(store.storage.totalBytes, 0, 'fallback storage math must remove CSV, sidecars, and certificate bytes');
  });

  await test('timeline store routes flights-panel browser actions through runtime bindings', async () => {
    resetStoreTestContext();

    const sent = [];
    const confirmations = [];
    const alerts = [];
    const openedDirs = [];
    const copiedDirs = [];
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;

    globalThis.setTimeout = (callback) => {
      callback();
      return 1;
    };
    globalThis.clearTimeout = () => {};

    try {
      const store = useTimelineStore();
      store.ingestMessage({
        type: 'timelineList',
        flights: [{
          flightId: 'F2',
          filePath: 'flight.csv',
          route: 'YSSY-KJFK',
          timestamp: '2026-05-25T10:00:00Z',
          mtimeMs: 1779638400000,
          sizeBytes: 16384,
          recordingBundleSizeBytes: 16384,
          csvMtimeMs: 1779638399000,
          csvSizeBytes: 8192,
        }],
        storage: { dir: 'C:/Flights', exists: true, fileCount: 1, totalBytes: 16384 },
      });
      store.bindRequestActions({
        onDeleteFlight(payload) {
          sent.push(payload);
          return true;
        },
      });
      store.bindPanelActions({
        confirmDeleteFlight(message) {
          confirmations.push(message);
          return true;
        },
        notifyDeleteUnavailable(message) {
          alerts.push(message);
          return true;
        },
        async openStorageFolder(dir) {
          openedDirs.push(dir);
          return true;
        },
        async copyStoragePath(dir) {
          copiedDirs.push(dir);
          return { copied: true };
        },
      });

      assert.equal(store.deleteConfirmationBound, true, 'timeline store should report when delete confirmations are runtime-bound');
      assert.equal(store.storageFolderActionBound, true, 'timeline store should report when folder-open actions are runtime-bound');
      assert.equal(store.storagePathCopyActionBound, true, 'timeline store should report when copy-path actions are runtime-bound');

      assert.equal(await store.requestOpenStorageFolder(), true, 'requestOpenStorageFolder should delegate through the runtime-bound action');
      assert.deepEqual(openedDirs, ['C:/Flights'], 'requestOpenStorageFolder should pass the resolved storage path through unchanged');

      assert.equal(await store.requestCopyStoragePath(), true, 'requestCopyStoragePath should delegate through the runtime-bound action');
      assert.deepEqual(copiedDirs, ['C:/Flights'], 'requestCopyStoragePath should forward the storage path through unchanged');
      assert.equal(store.storagePathCopyLabel, 'Copy Path', 'successful copy-path requests should reset the button label after the timer elapses');

      const flight = store.flights[0];
      assert.equal(await store.requestDeleteFlight(flight), true, 'requestDeleteFlight should delegate through the runtime-bound confirmation and delete actions');
      assert.match(confirmations[0], /Delete the recording for YSSY-KJFK \(16\.0 KB\)\?/, 'delete confirmations should include the route and complete bundle size');
      assert.match(confirmations[0], /CSV, sidecars, and completion metadata/, 'delete confirmations should describe the complete recording bundle');
      assert.deepEqual(sent, [{
        type: 'deleteFlightCsv',
        filePath: 'flight.csv',
        mtimeMs: 1779638399000,
        sizeBytes: 8192,
      }], 'requestDeleteFlight should send CSV identity metadata rather than the bundle total');

      store.bindRequestActions({
        onDeleteFlight() {
          return false;
        },
      });
      assert.equal(await store.requestDeleteFlight(flight), false, 'requestDeleteFlight should report when the delete request could not be sent');
      assert.deepEqual(alerts, ['Not connected to backend - cannot delete.'], 'requestDeleteFlight should route delete-unavailable feedback through the runtime-bound alert action');

      store.bindPanelActions({
        confirmDeleteFlight() {
          return false;
        },
      });
      assert.equal(await store.requestDeleteFlight(flight), false, 'requestDeleteFlight should stop when the runtime-bound confirmation is declined');
      assert.equal(sent.length, 1, 'declined confirmations should not emit any additional delete payloads');
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  await test('timeline store tracks replay empty-state, scrubber state, and runtime-bound replay actions for Vue rendering', () => {
    resetStoreTestContext();
    const store = useTimelineStore();

    assert.equal(store.mapEmptyVisible, true, 'timeline map empty state should start visible');
    assert.equal(store.mapEmptyMessage, 'No positional event data yet', 'timeline map empty state should start with the default copy');
    assert.equal(store.scrubberVisible, false, 'timeline scrubber should start hidden');
    assert.equal(store.scrubberDisabled, true, 'timeline scrubber should start disabled');
    assert.equal(store.requestScrubOffset(15000, { shouldPanMap: false }), false, 'scrub requests should report when no replay action is bound');

    store.setMapEmptyState({
      visible: false,
      message: 'Using OpenStreetMap standard basemap',
    });
    assert.equal(store.mapEmptyVisible, false, 'setMapEmptyState should update visibility');
    assert.equal(store.mapEmptyMessage, 'Using OpenStreetMap standard basemap', 'setMapEmptyState should update the visible copy');

    store.setScrubberState({
      visible: true,
      disabled: false,
      min: 0,
      max: 30000,
      step: 250,
      value: 15000,
      currentLabel: '0:15',
      startLabel: '0:00',
      endLabel: '0:30',
    });
    assert.equal(store.scrubberVisible, true, 'setScrubberState should expose the scrubber');
    assert.equal(store.scrubberDisabled, false, 'setScrubberState should enable the scrubber');
    assert.equal(store.scrubberMax, '30000', 'scrubber max should normalize to string attributes');
    assert.equal(store.scrubberStep, '250', 'scrubber step should normalize to string attributes');
    assert.equal(store.scrubberValue, '15000', 'scrubber value should normalize to string attributes');
    assert.equal(store.scrubberCurrentLabel, '0:15', 'current scrubber label should be store-backed');
    assert.equal(store.scrubberEndLabel, '0:30', 'end scrubber label should be store-backed');

    store.setAltitudeProfileState({
      visible: true,
      pathD: 'M 22 70 L 624 12',
      fillD: 'M 22 78 L 22 70 L 624 12 L 624 78 Z',
      cursorVisible: true,
      cursorX: 312.5,
      cursorY: 41.25,
      currentText: '2,400 ft',
      rangeText: '1,200 ft - 3,600 ft',
      minText: '1,200 ft',
      maxText: '3,600 ft',
    });
    assert.equal(store.altitudeProfileVisible, true, 'altitude profile should be store-backed');
    assert.equal(store.altitudeProfilePathD, 'M 22 70 L 624 12', 'altitude profile path should be store-backed');
    assert.equal(store.altitudeProfileCursorVisible, true, 'altitude profile cursor should be store-backed');
    assert.equal(store.altitudeProfileCursorX, '312.5', 'altitude profile cursor x should normalize to a string attribute');
    assert.equal(store.altitudeProfileCurrentText, '2,400 ft', 'altitude profile current altitude should be store-backed');
    assert.equal(store.altitudeProfileRangeText, '1,200 ft - 3,600 ft', 'altitude profile altitude range should be store-backed');

    store.setPfdState({
      scale: '0.625',
      overlayOpacity: '1',
      headingDisplay: '087',
      speedDisplay: '142',
      altitudeDisplay: '3,450',
      pitchDisplay: '3',
      rollDisplay: '-1',
      adiTransform: 'rotate(1deg) translateY(12px)',
      rollPointerTransform: 'translateX(-50%) rotate(-1deg)',
    });
    assert.equal(store.pfdScale, '0.625', 'PFD overlay scale should be store-backed');
    assert.equal(store.pfdOverlayOpacity, '1', 'PFD overlay opacity should be store-backed');
    assert.equal(store.pfdHeadingDisplay, '087', 'PFD heading display should be store-backed');
    assert.equal(store.pfdSpeedDisplay, '142', 'PFD speed display should be store-backed');
    assert.equal(store.pfdAltitudeDisplay, '3,450', 'PFD altitude display should be store-backed');
    assert.equal(store.pfdPitchDisplay, '3', 'PFD pitch display should be store-backed');
    assert.equal(store.pfdRollDisplay, '-1', 'PFD roll display should be store-backed');
    assert.equal(store.pfdAdiTransform, 'rotate(1deg) translateY(12px)', 'PFD ADI transform should be store-backed');
    assert.equal(store.pfdRollPointerTransform, 'translateX(-50%) rotate(-1deg)', 'PFD roll pointer transform should be store-backed');

    const scrubRequests = [];
    store.bindReplayActions({
      onScrubOffset(offsetMs, options = {}) {
        scrubRequests.push({ offsetMs, options });
        return { offsetMs };
      },
    });
    assert.equal(store.scrubActionBound, true, 'runtime-bound replay actions should report as bound');
    assert.equal(store.requestScrubOffset('18000', { shouldPanMap: false }), true, 'scrub requests should delegate through the runtime action');
    assert.deepEqual(
      scrubRequests,
      [{ offsetMs: 18000, options: { shouldPanMap: false } }],
      'delegated scrub requests should preserve the numeric offset and options',
    );

    store.resetMapEmptyState();
    store.resetScrubberState();
    store.resetAltitudeProfileState();
    store.resetPfdState();
    store.bindReplayActions({});
    store.bindRequestActions({});
    assert.equal(store.mapEmptyVisible, true, 'resetMapEmptyState should restore the default visibility');
    assert.equal(store.mapEmptyMessage, 'No positional event data yet', 'resetMapEmptyState should restore the default copy');
    assert.equal(store.scrubberVisible, false, 'resetScrubberState should hide the scrubber');
    assert.equal(store.scrubberValue, '0', 'resetScrubberState should restore the default value');
    assert.equal(store.altitudeProfileVisible, false, 'resetAltitudeProfileState should hide the profile');
    assert.equal(store.altitudeProfilePathD, '', 'resetAltitudeProfileState should clear the profile path');
    assert.equal(store.pfdScale, '1', 'resetPfdState should restore the default PFD overlay scale');
    assert.equal(store.pfdHeadingDisplay, '---', 'resetPfdState should restore the default PFD readouts');
    assert.equal(store.pfdOverlayOpacity, '0.4', 'resetPfdState should restore the default PFD overlay opacity');
    assert.equal(store.scrubActionBound, false, 'clearing runtime-bound replay actions should reset the bound flag');
    assert.equal(store.requestListActionBound, false, 'clearing runtime-bound timeline list requests should reset the bound flag');
    assert.equal(store.requestTimelineActionBound, false, 'clearing runtime-bound timeline detail requests should reset the bound flag');
    assert.equal(store.deleteFlightActionBound, false, 'clearing runtime-bound timeline delete requests should reset the bound flag');
  });

  console.log(`\n${'─'.repeat(50)}`);
  console.log('\n--- profiles store ---\n');
  await test('profiles store gates profile runtime actions on acknowledged full-control scope', async () => {
    resetStoreTestContext();

    const profiles = useProfilesStore();
    const payloads = [];
    const toasts = [];
    profiles.bindRuntime({
      sendMessage(payload) {
        payloads.push(payload);
        return true;
      },
      showToast(kind, title, message) {
        toasts.push({ kind, title, message });
      },
    });
    assert.equal(profiles.messageActionBound, true, 'bindRuntime should expose when profile websocket actions are bound');
    assert.equal(profiles.toastActionBound, true, 'bindRuntime should expose when profile toast actions are bound');
    assert.equal(profiles.requestProfiles(), false, 'read-only clients should not dispatch profile-list requests');
    assert.equal(profiles.setAuthorizationScope('aircraft-control'), 'aircraft-control');
    assert.equal(profiles.requestProfiles(), false, 'aircraft-control clients should not dispatch profile-list requests');
    assert.deepEqual(payloads, []);
    assert.equal(profiles.setAuthorizationScope('full-control'), 'full-control');
    assert.equal(profiles.profileSelectionAvailable, true);
    assert.equal(profiles.requestProfiles(), true, 'requestProfiles should use the runtime websocket action');
    assert.deepEqual(payloads, [{ type: 'listProfiles' }]);
    assert.equal(profiles.setAuthorizationScope('unexpected-scope'), 'read-only');
    assert.equal(profiles.profileSelectionAvailable, false, 'unknown scopes should fail closed');
    profiles.bindRuntime();
    assert.equal(profiles.messageActionBound, false, 'bindRuntime should clear bound websocket actions when removed');
    assert.equal(profiles.toastActionBound, false, 'bindRuntime should clear bound toast actions when removed');
  });

  await test('profiles store keeps only release-owned bundled profile summaries', () => {
    resetStoreTestContext();

    const profiles = useProfilesStore();
    profiles.setAuthorizationScope('full-control');
    profiles.handleMessage({
      type: 'profileList',
      profiles: [
        {
          id: 'fenix-a320',
          name: 'Fenix A320',
          namespace: 'local',
          simulator: 'msfs',
          qualifiedId: 'local/msfs/fenix-a320',
        },
        {
          id: 'fbw-a32nx',
          name: 'FlyByWire A32NX',
          namespace: 'bundled',
          simulator: 'msfs',
          qualifiedId: 'bundled/msfs/fbw-a32nx',
        },
      ],
    });

    assert.deepEqual(profiles.installedProfiles.map((profile) => profile.qualifiedId), [
      'bundled/msfs/fbw-a32nx',
    ]);
    assert.deepEqual(profiles.builtInProfiles.map((profile) => profile.id), ['fbw-a32nx']);
    assert.equal(profiles.importProfile, undefined);
    assert.equal(profiles.copyProfileToLocal, undefined);
    assert.equal(profiles.deleteUserProfile, undefined);
  });

  await test('profiles store saves aircraft profile override settings', () => {
    resetStoreTestContext();

    const savedSettings = [];
    const toasts = [];
    const appSettings = useAppSettingsStore();
    appSettings.apply({
      settings: {
        aircraft: { profile: 'auto' },
      },
    });
    appSettings.bindRuntimeActions({
      onSaveSettings(nextSettings) {
        savedSettings.push(nextSettings);
        return true;
      },
    });

    const profiles = useProfilesStore();
    profiles.bindRuntime({
      showToast(kind, title, message) {
        toasts.push({ kind, title, message });
      },
    });

    const profile = {
      id: 'fss-e175',
      namespace: 'bundled',
      simulator: 'msfs',
      qualifiedId: 'bundled/msfs/fss-e175',
    };

    assert.equal(profiles.aircraftProfileOverrideActive, false, 'auto should not count as an active profile override');
    assert.equal(profiles.saveAircraftProfileOverride(profile), false, 'read-only clients should not save profile overrides');
    assert.deepEqual(savedSettings, []);
    assert.deepEqual(toasts, []);

    profiles.setAuthorizationScope('full-control');
    assert.equal(profiles.saveAircraftProfileOverride(profile), true, 'saving an override should delegate to app settings');
    assert.deepEqual(savedSettings[0], {
      aircraft: { profile: 'bundled/msfs/fss-e175' },
    }, 'profile override saves should use the qualified profile key');
    assert.equal(toasts[0].kind, 'warning', 'saving an override should warn that restart is required');

    appSettings.apply({ settings: savedSettings[0] });
    assert.equal(profiles.aircraftProfileOverrideActive, true, 'saved profile keys should count as an active override');
    assert.equal(profiles.isProfileOverrideSelected(profile), true, 'the matching row should report current override state');

    assert.equal(profiles.clearAircraftProfileOverride(), true, 'clearing the override should save auto');
    assert.deepEqual(savedSettings[1], {
      aircraft: { profile: 'auto' },
    }, 'clearing an override should restore auto detection');
  });

  await test('toolbar panel store renders installer status and forwards only detected install ids', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    assert.equal(store.available, false, 'browser sessions have no toolbar installer');
    assert.equal(await store.refresh(), false);
    assert.deepEqual(store.rows, []);

    const calls = [];
    let statusPayload = {
      ok: true,
      packageVersion: '0.9.9',
      ports: { httpPort: 8101, wsPort: 8100 },
      installs: [
        { installId: 'msfs2024-store', label: 'MSFS 2024 - Microsoft Store', found: false, status: 'not_installed', canInstall: false },
        {
          installId: 'msfs2024-steam',
          label: 'MSFS 2024 - Steam',
          found: true,
          status: 'configuration_update_required',
          installedVersion: '0.9.9',
          communityFolder: 'D:/MSFS/Packages/Community',
          canInstall: true,
          problems: [],
          strayCopies: [],
        },
      ],
    };
    store.bindDesktopActions({
      async getStatus() { calls.push(['status']); return statusPayload; },
      async install(installId) { calls.push(['install', installId]); return { ok: true, status: 'installed', restartRequired: true }; },
      async uninstall(installId) { calls.push(['uninstall', installId]); return { ok: true, removed: true, restartRequired: true }; },
    });
    assert.equal(store.available, true);
    assert.equal(await store.refresh(), true);
    assert.equal(store.packageVersion, '0.9.9');
    assert.equal(store.hasFoundInstall, true);
    const [storeRow, steamRow] = store.rows;
    assert.equal(storeRow.found, false);
    assert.equal(storeRow.statusLabel, 'Not found on this PC');
    assert.equal(storeRow.canInstall, false);
    assert.equal(steamRow.statusLabel, 'Ports changed');
    assert.equal(steamRow.actionLabel, 'Update ports');
    assert.equal(steamRow.tone, 'warn');
    assert.equal(steamRow.canRemove, true);
    assert.match(steamRow.detail, /network ports changed/);

    statusPayload = { ...statusPayload, installs: [{ ...statusPayload.installs[1], status: 'installed' }] };
    assert.equal(await store.install('msfs2024-steam'), true);
    assert.deepEqual(calls, [['status'], ['install', 'msfs2024-steam'], ['status']], 'install re-reads status afterwards');
    assert.equal(store.result.restartRequired, true);
    assert.match(store.restartNotice, /Restart Microsoft Flight Simulator 2024/);
    assert.equal(store.rows[0].statusLabel, 'Installed');
    assert.equal(store.rows[0].actionLabel, 'Reinstall');

    assert.equal(await store.install(''), false, 'an empty id is never forwarded');
    assert.equal(calls.length, 3);

    statusPayload = { ...statusPayload, installs: [{ ...statusPayload.installs[0], status: 'foreign_package', canInstall: false }] };
    assert.equal(await store.uninstall('msfs2024-steam'), true);
    assert.equal(store.result.message, 'Toolbar package removed.');
    assert.equal(store.rows[0].canInstall, false, 'a foreign package offers no install action');
    assert.equal(store.rows[0].canRemove, false, 'a foreign package offers no remove action');
    assert.equal(store.rows[0].tone, 'danger');
  });

  await test('toolbar setup suggestions follow detected actionable installations and remember opt-out', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    useAppSettingsStore().apply({ settings: { simulator: { protocol: 'KittyHawk' } } });
    const row = { installId: 'msfs2024-steam', found: true, status: 'not_installed', canInstall: true };
    let installs = [row];
    const actions = { getStatus: async () => ({ ok: true, installs }), install: async () => ({ ok: true }), uninstall: async () => ({ ok: true, removed: true }) };
    store.applyStatus({ ok: true, installs });
    assert.equal(store.setupTask, null, 'browser sessions do not advertise a desktop-only task');
    store.bindDesktopActions(actions);
    assert.equal(store.setupTask.kind, 'not_installed');
    store.dismissSetup();
    assert.equal(store.setupTask, null, 'optional install suggestion can be dismissed');
    assert.equal(localStorage.getItem('ff_toolbar_setup_dismissed_v1'), 'yes');
    for (const status of ['installed', 'foreign_package', 'blocked']) {
      installs = [{ ...row, status }];
      await store.refresh();
      assert.equal(store.setupTask, null, `${status} has no pending setup task`);
    }
    for (const status of ['update_available', 'configuration_update_required', 'repair_required', 'duplicate']) {
      installs = [{ ...row, status }];
      await store.refresh();
      assert.equal(store.setupTask.kind, status, 'dismissal never hides maintenance');
    }
    installs = [row, { ...row, installId: 'msfs2024-store', status: 'update_available' }];
    store.setupDismissed = false;
    await store.refresh();
    assert.equal(store.setupTask.kind, 'update_available', 'maintenance takes priority across simulator installations');
    installs = [{ ...row, found: false }, { ...row, installId: 'blocked', canInstall: false }];
    await store.refresh();
    assert.equal(store.setupTask, null, 'missing or blocked installations do not prompt installation');
    installs = [row];
    await store.uninstall(row.installId);
    assert.equal(store.setupTask, null, 'explicit removal does not immediately advertise reinstallation');
    store.bindDesktopActions(null);
    assert.equal(store.setupTask, null, 'revoked access hides suggestions');
  });

  await test('toolbar panel store surfaces installer failures without losing the last status', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    store.bindDesktopActions({
      async getStatus() { return { ok: false, error: 'Toolbar package source is incomplete: missing manifest', packageVersion: '0.9.9', ports: null, installs: [] }; },
      async install() { return { ok: false, error: 'A different package already uses the folder.', code: 'foreign_package' }; },
      async uninstall() { throw new Error('bridge unavailable'); },
    });
    await store.refresh();
    assert.match(store.sourceError, /source is incomplete/);
    assert.equal(await store.install('msfs2024-steam'), false);
    assert.equal(store.error, 'A different package already uses the folder.');
    assert.equal(store.result, null);
    assert.equal(await store.uninstall('msfs2024-steam'), false);
    assert.match(store.error, /bridge unavailable/);
    assert.equal(store.busyInstallId, '', 'busy state clears after a thrown action');
  });

  await test('toolbar status explains skipped cleanup and preserves the backup location after a refresh', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    const installId = 'msfs2024-store';
    const backup = 'D:/MSFS/Community/.flightfabric-toolbar-backup-example';
    const result = { ok: true, metadataBackups: [backup], secondaryUnavailable: true };
    store.bindDesktopActions({
      getStatus: async () => ({ ok: true, installs: [{ installId, found: true, status: 'installed', secondaryUnavailable: true }] }),
      install: async () => result,
      uninstall: async () => ({ ...result, removed: true }),
    });
    assert.equal(await store.install(installId), true);
    assert.equal(store.rows[0].canInstall, true);
    assert.match(store.rows[0].detail, /Community2024 is unavailable/);
    assert.ok(store.result.message.includes(backup));
    assert.equal(await store.uninstall(installId), true);
    assert.match(store.result.message, /Another copy may remain/);
    assert.ok(store.result.message.includes(backup));
  });

  await test('Check again offers removal of a reconnected Community2024 copy without reinstalling', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    useAppSettingsStore().apply({ settings: { simulator: { protocol: 'KittyHawk' } } });
    const installId = 'msfs2024-store';
    const folder = 'D:/Addons/Community2024';
    const row = { installId, found: true, communityFolder: 'C:/Packages/Community' };
    let state = { ...row, status: 'installed', secondaryUnavailable: true };
    const calls = [];
    store.bindDesktopActions({
      getStatus: async () => ({ ok: true, installs: [state] }),
      install: async () => assert.fail('cleanup must not require an install'),
      uninstall: async id => {
        calls.push(id);
        state = { ...row, status: 'not_installed', secondaryUnavailable: calls.length === 1 };
        return { ok: true, removed: true, secondaryUnavailable: state.secondaryUnavailable };
      },
    });
    await store.refresh();
    assert.equal(await store.uninstall(installId), true);
    assert.match(store.result.message, /skipped/);
    state = { ...row, status: 'secondary_only', strayCopies: [{ folder, owned: true }] };
    await store.refresh();
    assert.equal(store.result, null, 'the earlier removal result no longer describes this row');
    assert.equal(store.setupTask.kind, 'secondary_only');
    assert.match(store.rows[0].statusLabel, /Community2024/);
    assert.equal(store.rows[0].communityFolder, folder);
    assert.equal(store.rows[0].canRemove, true);
    assert.equal(await store.uninstall(installId), true);
    assert.deepEqual(calls, [installId, installId]);
    assert.equal(store.rows[0].canRemove, false);
    assert.equal(store.setupTask, null);
    state = { ...row, status: 'blocked', canInstall: false, problems: ['Reconnect the drive.'] };
    await store.refresh();
    assert.equal(store.rows[0].canInstall, false);
    assert.equal(store.rows[0].canRemove, false);
    assert.match(store.rows[0].detail, /Reconnect/);
  });

  await test('cancelling a linked toolbar change refreshes status without a failure or removal notice', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    const installId = 'msfs2024-store';
    const cancel = async () => ({ ok: false, code: 'cancelled' });
    store.bindDesktopActions({
      getStatus: async () => ({ ok: true, installs: [{ installId, found: true, status: 'installed' }] }),
      install: cancel,
      uninstall: cancel,
    });
    assert.equal(await store.uninstall(installId), false);
    assert.equal(store.rows[0].status, 'installed');
    assert.equal(store.error, '');
    assert.equal(store.result, null);
    assert.equal(store.busy, false);
    assert.equal(store.setupDismissed, false);
  });

  await test('toolbar panel store keeps partial-cleanup errors visible after refreshing the installed copy', async () => {
    resetStoreTestContext();
    const store = useToolbarPanelStore();
    store.bindDesktopActions({
      async getStatus() {
        return { ok: true, packageVersion: '0.9.9', installs: [{
          installId: 'msfs2024-steam', found: true, status: 'update_available', canInstall: true,
          strayCopies: [{ folder: 'D:/MSFS/Packages/Community2024', owned: true }],
        }] };
      },
      async install() {
        return { ok: false, code: 'cleanup_incomplete', restartRequired: true,
          error: 'Toolbar files were installed, but cleanup did not finish. Close MSFS and retry the installation.' };
      },
      async uninstall() { return { ok: true }; },
    });
    assert.equal(await store.install('msfs2024-steam'), false);
    assert.match(store.error, /installed.*cleanup/);
    assert.equal(store.result, null, 'no completed-install success message');
    assert.equal(store.rows[0].status, 'update_available');
    assert.equal(store.busyInstallId, '');
  });

  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
