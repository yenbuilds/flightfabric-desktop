#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { checkPanelRotations } = require('../fixtures/panel-viewports');
const ROOT = path.resolve(__dirname, '../..');
const OUTPUT = process.env.FF_AIRCRAFT_LAYOUT_OUTPUT || path.join(ROOT, '.tmp', 'aircraft-layout-browser');
const AIRCRAFT = ['pmdg-737', 'pmdg-777', 'fenix-a320', 'fbw-a32nx', 'fbw-a380x', 'inibuilds-a350-900'];
const A380 = 'inibuilds-a380-800-rr';
const INCLUDED_A32X = ['inibuilds-a320neo-v2', 'inibuilds-a321lr'];
const TOLISS = 'toliss-a320';
const TOLISS_INTEGRATION = 'toliss-a320-family';
const ZIBO = 'zibo-737';
const ZIBO_INTEGRATION = 'zibo-737-800';
const STOCK_737 = 'stock-737';
const STOCK_737_INTEGRATION = 'laminar-737-800';
const STOCK_A330 = 'stock-a330';
const STOCK_A330_INTEGRATION = 'laminar-a330-300';
const AUTOTAXI_AIRCRAFT = ['generic', 'pmdg-737', 'pmdg-777', 'fenix-a319', 'fenix-a320', 'fenix-a321'];
const AUTOTAXI_FIXTURE = process.env.FF_AUTOTAXI_LAYOUT_FIXTURE === '1';
const templateFor = id => INCLUDED_A32X.includes(id) ? 'microsoft-inibuilds-a32x' : id === A380 ? 'inibuilds-a380' : ['fenix-a319', 'fenix-a320', 'fenix-a321'].includes(id) ? 'fenix-a32x' : id.startsWith('inibuilds-a350') ? 'inibuilds-a350' : id;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function checkMountedNumericDrafts({ evaluate }) {
  const cases = [
    { panel: 'fbw-a380x', field: 'flightGuidance.altitudeFt', input: 'a380-target-altitude', route: 'command' },
    { panel: 'inibuilds-a330', field: 'flightGuidance.altitudeFt', input: 'a330-target-altitude', route: 'action' },
    { panel: 'microsoft-737-max-8', field: 'mcp.altitudeFt', input: 'microsoft-737-max-8-target-altitude', route: 'action' },
    { panel: 'microsoft-inibuilds-a32x', field: 'fcu.altitudeFtNative', input: 'microsoft-inibuilds-a32x-target-altitude', route: 'action' },
  ];
  for (const fixture of cases) {
    const result = await evaluate(`
      const fixture = ${JSON.stringify(fixture)};
      await layoutTest.mountNumericPanel(fixture.panel, fixture.field);
      const state = layoutTest.numericDraftState;
      const input = () => document.getElementById(fixture.input);
      const states = {};
      const record = name => {
        const element = input();
        states[name] = { value: element.value, disabled: element.disabled,
          invalid: element.getAttribute('aria-invalid'),
          error: element.form.querySelector('[role="alert"]')?.textContent || '' };
      };
      const type = async value => {
        input().value = value;
        input().dispatchEvent(new Event('input', { bubbles: true }));
        await layoutTest.settle();
      };
      const submit = async () => { input().form.requestSubmit(); await layoutTest.settle(); };
      record('initial');
      state.values[fixture.field] = 13000; await layoutTest.settle(); record('live');
      await type('15000');
      state.values[fixture.field] = 13500; await layoutTest.settle(); record('dirty');
      await type('15050'); await submit(); record('invalid');
      state.values[fixture.field] = 14000; await layoutTest.settle(); record('invalidAfterTelemetry');
      const invalidDispatchCount = state.commands.length;
      state.pending = true; state.unavailable = [fixture.field];
      await layoutTest.settle(); record('unavailablePending');
      state.unavailable = []; state.values[fixture.field] = 14500;
      await layoutTest.settle(); record('availablePending');
      state.pending = false; await layoutTest.settle(); record('available');
      await type('15000'); state.accepted = false; await submit(); record('rejected');
      state.values[fixture.field] = 14600; await layoutTest.settle(); record('rejectedAfterTelemetry');
      state.accepted = true; await submit(); record('acceptedPending');
      state.values[fixture.field] = 14700; await layoutTest.settle(); record('pendingReadback');
      state.values[fixture.field] = 15000; state.pending = false;
      await layoutTest.settle(); record('confirmed');
      await type('15550'); await submit();
      state.sourceStatus = 'disconnected'; await layoutTest.settle(); record('disconnected');
      state.values[fixture.field] = 16000; state.sourceStatus = 'connected';
      await layoutTest.settle(); record('reconnected');
      await type('17000'); state.sourceStatus = 'stale';
      await layoutTest.settle(); record('stale');
      state.values[fixture.field] = 16500; state.sourceStatus = 'connected';
      await layoutTest.settle(); record('fresh');
      await type('18000');
      // This is an isolated component-boundary context token, not a claim
      // that one aircraft's commands are supported by another aircraft.
      state.profileKey = 'test/replacement/' + fixture.panel;
      state.values[fixture.field] = 17500; await layoutTest.settle(); record('contextChanged');
      await type('19000');
      const commands = state.commands.map(command => ({ ...command }));
      const retiredInput = input();
      await layoutTest.mountNumericPanel(fixture.panel, fixture.field);
      const replacedInput = input() !== retiredInput;
      state.values[fixture.field] = 40000; state.sourceStatus = 'disconnected';
      await layoutTest.settle(); record('freshInstance');
      layoutTest.numericDraftState.values[fixture.field] = 12500;
      await layoutTest.settle(); record('freshInstanceLive');
      return { states, commands, invalidDispatchCount, replacedInput };
    `);
    for (const [name, value, disabled = false, invalid = false] of [
      ['initial', '12000'], ['live', '13000'], ['dirty', '15000'],
      ['invalid', '15050', false, true], ['invalidAfterTelemetry', '15050', false, true],
      ['unavailablePending', '', true], ['availablePending', '', true], ['available', '14500'],
      ['rejected', '15000', false, true], ['rejectedAfterTelemetry', '15000', false, true],
      ['acceptedPending', '15000', true], ['pendingReadback', '15000', true], ['confirmed', '15000'],
      ['disconnected', '', true], ['reconnected', '16000'], ['stale', '', true], ['fresh', '16500'],
      ['contextChanged', '17500'], ['freshInstance', '12000'], ['freshInstanceLive', '12500'],
    ]) {
      const actual = result.states[name];
      assert.deepEqual({ value: actual.value, disabled: actual.disabled, invalid: actual.invalid },
        { value, disabled, invalid: String(invalid) }, fixture.panel + ': ' + name);
      assert.equal(Boolean(actual.error), invalid, fixture.panel + ': inline error at ' + name);
    }
    assert.equal(result.invalidDispatchCount, 0, fixture.panel + ': invalid target never dispatches');
    assert.deepEqual(result.commands, [false, true].map(accepted => ({
      route: fixture.route, id: 'flightGuidance.altitude.set', groupId: 'flightGuidance.altitude', value: 15000, accepted,
    })), fixture.panel + ': form uses the exact target, command/action route and pending group');
    assert.equal(result.replacedInput, true, fixture.panel + ': fresh instance replaces the previous input');
  }
  console.log('PASS Mounted numeric drafts: four production panels, real input/form events, telemetry, rejection/pending, field loss, source/context reset and instance isolation.');
}

async function browser() {
  const layoutStartedAt = performance.now();
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', path.join(OUTPUT, `user-data-${process.pid}`));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
  await app.whenReady();
  const win = new BrowserWindow({ show: false, width: 1440, height: 1000,
    // Match the existing browser-smoke harness for this loopback-only fixture.
    // Production window preferences are not changed by the test runner.
    webPreferences: { contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const evaluate = body => win.webContents.executeJavaScript(`(async () => { ${body} })()`);
  async function ready(selector) {
    for (let n = 0; n < 100; n++) {
      if (await evaluate(`return Boolean(document.querySelector(${JSON.stringify(selector)}));`)) return;
      await wait(50);
    }
    throw new Error(`Not rendered: ${selector}`);
  }
  // Media queries, focus restoration and the CDU's timer/ResizeObserver can
  // settle after a fixed wait on a loaded machine. Re-measure until the page
  // reaches the expected state, retaining the last measurement on timeout.
  async function settled(body, isExpected, timeoutMs = 2500) {
    const startedAt = Date.now();
    for (;;) {
      await win.webContents.capturePage();
      const value = await evaluate(body);
      if (isExpected(value) || Date.now() - startedAt > timeoutMs) return value;
      await wait(50);
    }
  }
  try {
    await win.loadURL(process.env.FF_AIRCRAFT_LAYOUT_TEST_URL);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await ready('[data-aircraft-template="pmdg-737"]');
    async function checkAircraftDiscovery() {
      // This flow checks the read-only preset cards. Earlier grid tests leave
      // the panel library connected, unlike a standalone discovery run.
      await evaluate("layoutTest.setPanelScope?.('read-only'); await layoutTest.settle();");
      async function click(selector) {
        const point = await evaluate(`const element=document.querySelector(${JSON.stringify(selector)});
          element.scrollIntoView({block:'nearest',behavior:'instant'});const r=element.getBoundingClientRect();
          return {x:r.left+r.width/2,y:r.top+r.height/2};`);
        assert(await evaluate(`return document.querySelector(${JSON.stringify(selector)}).contains(document.elementFromPoint(${point.x},${point.y}));`), `native discovery hit target: ${selector}`);
        if (await evaluate('return innerWidth < 760;')) {
          for (const type of ['touchStart','touchEnd']) await Promise.all([
            win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [point] : [] }),
            win.webContents.capturePage(),
          ]);
        } else {
          for (const type of ['mouseDown','mouseUp']) win.webContents.sendInputEvent({ type, x:Math.round(point.x), y:Math.round(point.y), button:'left', clickCount:1 });
        }
        await wait(70);
      }
      async function query(value) {
        await evaluate(`const input=document.getElementById('aircraft-find-input');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
      }
      async function key(keyCode) {
        win.webContents.sendInputEvent({ type:'keyDown', keyCode });
        // Native Enter includes a character event. Keydown alone exercises our
        // query handler but does not activate a focused HTML button in Electron.
        if (keyCode === 'Enter') win.webContents.sendInputEvent({ type:'char', keyCode:'\r' });
        win.webContents.sendInputEvent({ type:'keyUp', keyCode });
        await wait(70);
      }
      const resultSelector = id => `[data-aircraft-search-result="${id}"] button`;
      await evaluate(`if(!document.getElementById('vue-main-root')) { const main=document.createElement('main');main.id='vue-main-root';main.style.cssText='height:calc(100vh - 32px);overflow:auto;position:relative';const app=document.getElementById('app');app.parentNode.insertBefore(main,app);main.appendChild(app); }`);
      for (const id of ['pmdg-737','pmdg-777','fenix-a320','fbw-a32nx','inibuilds-a350-900']) {
        for (const width of [1440,390,320]) {
          win.setContentSize(width,900);
          await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:width<760,maxTouchPoints:5 });
          await evaluate(`await layoutTest.scenario(${JSON.stringify(id)});await layoutTest.remount();document.getElementById('vue-main-root').scrollTop=0;`);
          const before = await evaluate('return layoutTest.sent.length;');
          if (id === 'fenix-a320') {
            await click('[aria-label="Find controls"]');
            await evaluate(`const input=document.getElementById('aircraft-find-input');input.value='all cockpit lights';input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
            await click('[data-aircraft-search-result="configuration.lighting.all"] button');
            assert(await evaluate(`return document.querySelector('[data-lighting-combined]').open
              && document.activeElement.dataset.lightingPreset === 'all'
              && document.activeElement.checkVisibility();`), 'catalogue navigation opens and focuses the combined preset');
            await click('[data-lighting-combined] > summary');
          }
          await click('[aria-label="Find controls"]');
          assert.equal(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace;"),'panels','catalogue discovery preserves the view');
          assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','opening focuses the query');
          assert.equal(await evaluate("return document.querySelectorAll('[data-aircraft-search-result]').length;"),0,'empty query does not duplicate the catalogue');
          assert.equal(await evaluate("return document.querySelector('[data-aircraft-search-mode]').textContent;"),'Find cockpit values','empty search offers the secondary cockpit destination');
          const heading = await evaluate("return layoutTest.controls.getAircraftCommand('flightGuidance.heading.set');");
          assert(heading, `${id}: fixture advertises heading`);
          await query('HDG');
          assert(await evaluate(`return !!document.querySelector(${JSON.stringify(resultSelector(heading.id))});`),'abbreviation finds heading');
          await query(heading.speech.patterns[0]);
          assert(await evaluate(`return !!document.querySelector(${JSON.stringify(resultSelector(heading.id))});`),'declared voice wording finds heading');
          await query(heading.label);
          await evaluate("document.getElementById('aircraft-find-input').focus();");
          await key('Enter');
          assert.equal(await evaluate('return layoutTest.sent.length;'),before,'Enter in search cannot execute');
          await click(resultSelector(heading.id));
          const destination = await evaluate(`const el=document.activeElement;
            return { id:el.dataset.aircraftDestination, action:el.matches('input,select,button'),
              editor:!!el.closest('[data-command-editor]'), view:document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace,
              heading:!!el.querySelector('[data-aircraft-action="mcp.heading.set"],[data-aircraft-action="flightGuidance.heading.set"],[data-aircraft-command="flightGuidance.heading.set"]') };`);
          assert.deepEqual(destination,{id:heading.id,action:false,editor:id==='fbw-a32nx',view:'controls',heading:id!=='fbw-a32nx'},id+' opens the actual heading control or the single missing editor');
          if (id === 'fbw-a32nx') assert.equal(await evaluate('return document.querySelector("[data-command-editor] input").value;'),'','navigation never prefills a target');
          await key('Enter');
          assert.equal(await evaluate('return layoutTest.sent.length;'),before,'Enter after navigation cannot execute');
          const reopen = async () => {
            await evaluate("document.getElementById('vue-main-root').scrollTop=0;");
            await click('[aria-label="Find controls"]');
          };
          await reopen();
          await click('.aircraft-find [aria-controls="aircraft-controls-modal"]');
          assert(await evaluate("return !!document.querySelector('[data-command-reference]') && !document.querySelector('[data-aircraft-controls-modal] :is(form,button[type=submit],[data-command-value])');"),'browse all controls is read-only');
          const shortcut = await evaluate("const event=new KeyboardEvent('keydown',{key:'f',ctrlKey:true,bubbles:true,cancelable:true});document.dispatchEvent(event);return {prevented:event.defaultPrevented,focus:document.activeElement.type};");
          assert.deepEqual(shortcut,{prevented:false,focus:'search'},'page shortcut yields to the open library');
          await click('[aria-label="Close aircraft controls"]');
          assert(await evaluate("return document.activeElement.matches('.aircraft-find [aria-controls=\"aircraft-controls-modal\"]');"),'close returns to Browse all controls');
          if (id === 'pmdg-737' && width === 1440) {
            const types = await evaluate("return ['boolean','enum','none'].map(kind=>Object.values(layoutTest.controls.aircraftCommandCatalogue.commands).find(c=>c.kind!=='preset'&&c.input.kind===kind));");
            for (const command of types) {
              assert(command,'a realistic catalogue covers every editor input kind');
              await query(command.label); await click(resultSelector(command.id));
              assert.equal(await evaluate("return document.activeElement.dataset.aircraftDestination;"),command.id,'every input kind has exact navigation');
              await reopen();
            }
          }
          await query('lights');
          const geometry = await evaluate(`const panel=document.querySelector('.aircraft-find__panel').getBoundingClientRect(), tools=document.querySelector('[data-aircraft-voice-control-trigger]').getBoundingClientRect(), main=document.getElementById('vue-main-root');return {fits:panel.left>=0&&panel.right<=innerWidth+1,below:panel.top>=tools.bottom,overflow:main.scrollWidth>main.clientWidth+1};`);
          assert.deepEqual(geometry,{fits:true,below:true,overflow:false},`${id}/${width}: search sits below the toolbar within the page`);
          await win.webContents.capturePage();
          fs.writeFileSync(path.join(OUTPUT,`discovery-${id}-${width}.png`),(await win.webContents.capturePage()).toPNG());
          const presets = await evaluate("return Object.values(layoutTest.controls.aircraftCommandCatalogue.commands).filter(c=>c.kind==='preset').map(c=>({id:c.id,label:c.label}));");
          for (const preset of presets) {
            await query(preset.label); await click(resultSelector(preset.id));
            assert.equal(await evaluate("return document.activeElement.dataset.aircraftPreset;"),preset.id,'preset destination is its existing card/row');
            assert.equal(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace;"),'panels');
            await click('[aria-label="Find controls"]');
          }
          await query('there is no such aircraft control');
          assert(await evaluate("return document.getElementById('aircraft-find-status').textContent.includes('No matching commands for this aircraft');"),'empty results are aircraft-scoped');
          await query('heading');
          await click('[data-aircraft-search-mode="page"]');
          assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','cockpit link restores query focus');
          assert.equal(await evaluate("return document.querySelector('[data-aircraft-search-mode]').textContent;"),'Back to controls and presets','cockpit search offers a clear return destination');
          assert.equal(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace;"),'controls','page mode reveals cockpit');
          assert(await evaluate("return !!document.querySelector('[data-aircraft-find-current]')?.getClientRects().length;"),'existing page matching still reveals cockpit content');
          await click('[data-aircraft-search-mode="commands"]');
          assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','return link restores query focus');
          assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'heading','modes retain the query');
          assert.equal(await evaluate("return document.querySelectorAll('[data-aircraft-find-match]').length;"),0,'catalogue mode clears page markers');
          await evaluate("layoutTest.controls.setAvailability({enabled:false,reason:'Pair this device to enable aircraft controls.'});await layoutTest.settle();");
          assert(await evaluate("return document.querySelector('.aircraft-find__reason').textContent.includes('Pair this device');"),'existing permission reason is visible');
          await click(resultSelector(heading.id));
          assert.equal(await evaluate("return document.activeElement.dataset.aircraftDestination;"),heading.id,'unavailable controls can be located without execution');
          if (id==='fbw-a32nx') assert(await evaluate("return document.querySelector('[data-command-editor] button[type=submit]').disabled;"), 'the single editor respects availability');
          await evaluate("layoutTest.controls.setAvailability({enabled:true});await layoutTest.settle();");
          assert.equal(await evaluate('return layoutTest.sent.length;'),before,'all discovery journeys send zero aircraft commands');
        }
      }
      // These mode buttons are themselves tagged as control groups. Focus
      // must land outside the button, even on a second press of Enter.
      for (const id of [ZIBO, STOCK_737]) {
        await evaluate(`await layoutTest.scenario('${id}'); await layoutTest.remount(); document.getElementById('vue-main-root').scrollTop=0;`);
        await ready('[data-aircraft-template]');
        const mode = 'flightGuidance.headingSelect.engage';
        const before = await evaluate('return layoutTest.sent.length;');
        await click('[aria-label="Find controls"]');
        await query(await evaluate(`return layoutTest.controls.getAircraftCommand('${mode}').label;`));
        await click(resultSelector(mode));
        assert(await evaluate(`const button=document.querySelector('[data-aircraft-command="${mode}"][data-aircraft-highlight]');
          return button && button!==document.activeElement && document.activeElement.contains(button);`), id+' highlights the exact mode without focusing an action');
        await key('Enter');
        assert.equal(await evaluate('return layoutTest.sent.length;'),before,'Enter cannot engage a mode after navigation');
      }
      // Same-profile removal retires a selected command and restores query focus.
      await evaluate("await layoutTest.scenario('pmdg-737');await layoutTest.remount();");
      await click('[aria-label="Find controls"]'); await query('heading');
      await evaluate(`document.querySelector('${resultSelector('flightGuidance.heading.set')}').focus();
        const catalogue=layoutTest.controls.aircraftCommandCatalogue;
        layoutTest.controls.applyControlCapabilities({aircraftCommands:{...catalogue,commands:Object.values(catalogue.commands).filter(c=>c.id!=='flightGuidance.heading.set')}});await layoutTest.settle();`);
      assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','a removed focused result returns to the query');
      // This aircraft displays heading but needs a single editor to set it.
      await evaluate("await layoutTest.scenario('fbw-a32nx');await layoutTest.remount();");
      const sentBefore = await evaluate('return layoutTest.sent.length;');
      await click('[aria-label="Find controls"]');
      await click('.aircraft-find [aria-controls="aircraft-controls-modal"]');
      await evaluate(`const input=document.querySelector('[data-aircraft-controls-modal] input[type=search]');
        input.value='selected heading';input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
      await click('[data-command-reference="flightGuidance.heading.set"] button');
      assert(await evaluate("return !document.querySelector('[data-aircraft-controls-modal]') && document.querySelectorAll('#aircraft-cockpit-view [data-command-editor]').length===1;"), 'Show control leaves the catalogue for one cockpit editor');
      await win.webContents.capturePage();
      fs.writeFileSync(path.join(OUTPUT,'discovery-single-editor.png'),(await win.webContents.capturePage()).toPNG());
      await click('[data-command-editor="flightGuidance.heading.set"] input');
      await evaluate(`const input=document.activeElement;input.value='275';input.dispatchEvent(new Event('input',{bubbles:true}));
        const catalogue=layoutTest.controls.aircraftCommandCatalogue;
        layoutTest.controls.applyControlCapabilities({aircraftCommands:{...catalogue,commands:Object.values(catalogue.commands)}});await layoutTest.settle();
        if(document.activeElement!==input || input.value!=='275')throw new Error('A benign catalogue refresh stole the draft');
      `);
      assert.equal(await evaluate('return layoutTest.sent.length;'), sentBefore, 'navigation and editing never dispatch');
      await click('[data-command-editor] button[type="submit"]');
      assert.deepEqual(await evaluate('return layoutTest.sent.slice(' + sentBefore + ');'),
        [{type:'canonical',commandId:'flightGuidance.heading.set',input:{value:275}}], 'only explicit Set sends the requested heading');
      await evaluate(`const catalogue=layoutTest.controls.aircraftCommandCatalogue;
        layoutTest.controls.applyControlCapabilities({aircraftCommands:{...catalogue,commands:Object.values(catalogue.commands).filter(c=>c.id!=='flightGuidance.heading.set')}});await layoutTest.settle();`);
      assert(await evaluate("return !document.querySelector('[data-command-editor]') && document.activeElement.matches('.aircraft-find__launcher');"),'removed control retires its editor and restores focus');
      await evaluate("await layoutTest.scenario('pmdg-737');await layoutTest.remount();");
      await click('[aria-label="Find controls"]'); await query('heading');
      await evaluate(`document.querySelector('${resultSelector('flightGuidance.heading.set')}').click();await layoutTest.scenario('pmdg-777');`);
      assert.equal(await evaluate("return !!document.querySelector('[data-aircraft-controls-modal], [data-aircraft-destination], [data-command-editor]');"),false,'aircraft replacement cancels a deferred reveal');
      assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'','aircraft change clears old search');
      await click('[aria-label="Find controls"]'); await query('lights');
      await evaluate("document.querySelector('[data-aircraft-search-result] button').focus();");
      await key('Escape');
      const escapeResult = await evaluate("return {query:document.getElementById('aircraft-find-input').value,focus:document.activeElement.id};");
      await query('there is no such aircraft control');
      await click('[data-aircraft-search-mode="page"]');
      const fallbackFocus = await evaluate("return document.activeElement.id;");
      assert.deepEqual({escapeResult,fallbackFocus},{escapeResult:{query:'',focus:'aircraft-find-input'},fallbackFocus:'aircraft-find-input'},'Escape and fallback preserve usable search focus');
      await query('heading');
      const pageIndex = await evaluate("return document.getElementById('aircraft-find-status').textContent;");
      await key('Enter');
      assert.notEqual(await evaluate("return document.getElementById('aircraft-find-status').textContent;"),pageIndex,'Enter cycles page matches after fallback');
      await evaluate("document.querySelector('[data-aircraft-search-mode=\"commands\"]').focus();");
      await key('Enter');
      assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','keyboard activation of the return link restores query focus');
      assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'heading','keyboard return retains the query');
      await query('lights');
      await evaluate("document.getElementById('aircraft-find-input').focus();");
      await key('Escape');
      assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'','first Escape clears');
      await key('Escape');
      assert.equal(await evaluate("return document.activeElement.getAttribute('aria-label');"),'Find controls','second Escape closes and restores launcher');
      assert.deepEqual(errors,[],'discovery has no browser errors');
      console.log('PASS Aircraft discovery: five families at desktop/390px/320px, all preset destinations, editor kinds, native mouse/touch/keyboard, page search, permission reasons, stale catalogue/aircraft handoffs and zero navigation dispatch.');
    }
    if (process.env.FF_AIRCRAFT_DISCOVERY_ONLY === '1') {
      await checkAircraftDiscovery();
      win.destroy();app.exit(0);return;
    }
    async function checkThrottleStyles() {
      for (const [family, count, climb] of [['fenix', 2, 3], ['fbw', 2, 25], ['fbw', 4, 25]]) {
        await evaluate(`localStorage.removeItem('ff-throttle-style'); await layoutTest.mountThrottlePanel('${family}', ${count});`);
        // A trusted, harmless header click enables the browser's haptic API.
        for (const type of ['mousePressed', 'mouseReleased']) {
          await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 40, y: 40, button: 'left', clickCount: 1 });
        }
        assert.equal(await evaluate(`return document.querySelector('.airbus-throttle').dataset.throttleStyle;`), 'clean');
        for (const style of ['clean', 'cockpit', 'compact']) {
          for (const width of [1440, 390, 320]) {
            win.setContentSize(width, 1000);
            const layout = await settled(`
              const select = document.querySelector('[aria-label="Throttle style"]');
              select.value = '${style}'; select.dispatchEvent(new Event('change', { bubbles: true }));
              await layoutTest.settle();
              const buttons = [...document.querySelectorAll('.airbus-throttle-detent')];
              const idle = buttons.find(button => button.dataset.aircraftAction === 'propulsion.throttle.idle').getBoundingClientRect();
              return {
                overflow: document.documentElement.scrollWidth > innerWidth,
                minHeight: Math.min(...buttons.map(button => button.getBoundingClientRect().height)),
                text: buttons.map(button => button.textContent.trim()),
                current: buttons.filter(button => button.getAttribute('aria-pressed') === 'true').map(button => button.dataset.aircraftAction),
                commands: layoutTest.throttleState.commands.length,
                knobOffsets: '${style}' === 'compact' ? [] : [...document.querySelectorAll('.airbus-throttle-knob')].map(knob => {
                  const rect = knob.getBoundingClientRect();
                  return Math.abs(rect.y + rect.height / 2 - idle.y - idle.height / 2);
                }),
              };`, value => !value.overflow && value.minHeight >= 44);
            assert.equal(layout.overflow, false, `${family}/${count}/${style}/${width}: no horizontal overflow`);
            assert.ok(layout.minHeight >= 44, `${style}: useful touch targets`);
            assert.equal(layout.text.length, 4);
            assert.ok(layout.text.every(text => !/Set|Live|Sending|Requested/.test(text)), 'state motifs do not repeat confusing labels');
            assert.deepEqual(layout.current, ['propulsion.throttle.idle']);
            assert.equal(layout.commands, 0, 'appearance selection must not command a throttle');
            assert.ok(layout.knobOffsets.every(offset => offset <= 1), `${family}/${count}/${style}/${width}: levers stay aligned with the IDLE gate`);
            await win.webContents.capturePage();
            fs.writeFileSync(path.join(OUTPUT, `throttle-${family}-${count}-${style}-${width}.png`), (await win.webContents.capturePage()).toPNG());
          }
        }
        const journey = await evaluate(`
          const state = layoutTest.throttleState;
          const button = id => document.querySelector('[data-aircraft-action="propulsion.throttle.' + id + '"]');
          const select = document.querySelector('[aria-label="Throttle style"]');
          const selectStyle = async value => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); await layoutTest.settle(); };
          const snapshot = () => ({ current: [...document.querySelectorAll('.airbus-throttle-detent[aria-pressed="true"]')].map(el => el.dataset.aircraftAction),
            target: [...document.querySelectorAll('.airbus-throttle-detent.is-target')].map(el => el.dataset.aircraftAction),
            disabled: [...document.querySelectorAll('.airbus-throttle-detent')].every(el => el.disabled) });
          button('climb').click(); await layoutTest.settle();
          const pending = snapshot();
          select.focus(); await selectStyle('clean');
          const changedWhilePending = snapshot(), focusRetained = document.activeElement === select;
          state.positions = Array(${count}).fill(${climb}); state.pending = false; await layoutTest.settle();
          const confirmed = snapshot();
          state.sourceStatus = 'stale'; await layoutTest.settle();
          const stale = snapshot(), staleLabel = document.querySelector('.airbus-throttle-position-label').textContent;
          state.sourceStatus = 'connected'; state.positions[0] = null; await layoutTest.settle();
          const missing = snapshot();
          state.positions[0] = ${family === 'fenix' ? 2 : 0}; await layoutTest.settle();
          const split = snapshot();
          state.enabled = false; await layoutTest.settle(); const disabled = snapshot();
          state.enabled = true; state.accepted = false; await layoutTest.settle();
          button('idle').click(); await layoutTest.settle(); const rejected = snapshot();
          state.capabilities['propulsion.throttle.toga'] = false; await layoutTest.settle();
          const unsupported = button('toga').disabled;
          await selectStyle('cockpit'); const before = state.commands.length;
          await layoutTest.mountThrottlePanel('${family}', ${count});
          return { pending, changedWhilePending, focusRetained, confirmed, stale, staleLabel, missing, split, disabled, rejected, unsupported,
            commandCount: before, restored: document.querySelector('.airbus-throttle').dataset.throttleStyle };
        `);
        assert.deepEqual(journey.pending.current, ['propulsion.throttle.idle'], 'a request cannot move the observed position');
        assert.deepEqual(journey.pending.target, ['propulsion.throttle.climb']);
        assert.equal(journey.pending.disabled, true);
        assert.deepEqual(journey.changedWhilePending, journey.pending, 'changing appearance retains pending and observed state');
        assert.equal(journey.focusRetained, true);
        assert.deepEqual(journey.confirmed.current, ['propulsion.throttle.climb']);
        assert.deepEqual(journey.confirmed.target, []);
        for (const state of [journey.stale, journey.missing, journey.disabled]) assert.equal(state.disabled, true);
        assert.deepEqual(journey.stale.current, [], 'stale data is not marked as the current lever position');
        assert.equal(journey.staleLabel, 'Last known position');
        assert.deepEqual(journey.missing.current, []);
        assert.deepEqual(journey.split.current, []);
        assert.deepEqual(journey.rejected.target, []);
        assert.equal(journey.unsupported, true);
        assert.equal(journey.commandCount, 2, 'only deliberate detent actions dispatch');
        assert.equal(journey.restored, 'cockpit', 'style survives a component remount');
        const reverse = await evaluate(`
          layoutTest.throttleState.positions[1] = ${family === 'fenix' ? 1 : -6}; await layoutTest.settle();
          return {
            readout: document.querySelectorAll('.airbus-throttle-readout')[1].textContent,
            knobs: document.querySelectorAll('.airbus-throttle-knob').length,
            current: document.querySelectorAll('.airbus-throttle-detent[aria-pressed="true"]').length,
            commands: layoutTest.throttleState.commands.length,
          };
        `);
        assert.match(reverse.readout, /REV IDLE/, 'reverse lever position remains available in its readout');
        assert.equal(reverse.knobs, count - 1, 'a reverse lever must not be drawn at a forward detent');
        assert.equal(reverse.current, 0, 'mixed idle/reverse readback must not highlight a common forward detent');
        assert.equal(reverse.commands, 0, 'receiving reverse readback must not dispatch a throttle command');
        await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUTPUT, `throttle-${family}-${count}-reverse-320.png`), (await win.webContents.capturePage()).toPNG());
      }
      await evaluate(`localStorage.setItem('ff-throttle-style', 'removed-style'); await layoutTest.mountThrottlePanel();`);
      assert.equal(await evaluate(`return document.querySelector('.airbus-throttle').dataset.throttleStyle;`), 'clean');
      await evaluate(`document.querySelector('[aria-label="Throttle style"]').focus();`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
      assert.equal(await settled(`return document.querySelector('.airbus-throttle').dataset.throttleStyle;`, value => value === 'cockpit'), 'cockpit', 'native keyboard selection changes style');
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await evaluate(`document.querySelector('[data-aircraft-action="propulsion.throttle.climb"]').focus();`);
      assert.equal(await evaluate(`return document.activeElement?.dataset.aircraftAction;`), 'propulsion.throttle.climb');
      for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
        type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
        ...(type === 'keyDown' ? { text: '\r', unmodifiedText: '\r' } : {}),
      });
      assert.deepEqual(await settled(`return [...layoutTest.throttleState.commands];`, commands => commands.length === 1), ['propulsion.throttle.climb'], 'native keyboard activation dispatches once');
      await win.webContents.capturePage();
      fs.writeFileSync(path.join(OUTPUT, 'throttle-pending-320.png'), (await win.webContents.capturePage()).toPNG());
      const knob = await evaluate(`
        layoutTest.throttleState.positions = [3, 3]; layoutTest.throttleState.pending = false; await layoutTest.settle();
        const rect = document.querySelector('.airbus-throttle-knob').getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      `);
      for (const type of ['mousePressed', 'mouseReleased']) await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, ...knob, button: 'left', clickCount: 1,
      });
      assert.deepEqual(await settled(`return [...layoutTest.throttleState.commands];`, commands => commands.length === 2), ['propulsion.throttle.climb', 'propulsion.throttle.climb'], 'lever artwork passes native taps to its detent');
      await evaluate(`layoutTest.throttleState.pending = false; layoutTest.throttleState.sourceStatus = 'stale'; await layoutTest.settle();`);
      await win.webContents.capturePage();
      fs.writeFileSync(path.join(OUTPUT, 'throttle-stale-320.png'), (await win.webContents.capturePage()).toPNG());
      const unavailableStorage = await evaluate(`
        const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
        try {
          Storage.prototype.getItem = () => { throw new Error('blocked'); };
          Storage.prototype.setItem = () => { throw new Error('blocked'); };
          await layoutTest.mountThrottlePanel();
          const select = document.querySelector('[aria-label="Throttle style"]');
          select.value = 'compact'; select.dispatchEvent(new Event('change', { bubbles: true })); await layoutTest.settle();
          return document.querySelector('.airbus-throttle').dataset.throttleStyle;
        } finally { Storage.prototype.getItem = get; Storage.prototype.setItem = set; }
      `);
      assert.equal(unavailableStorage, 'compact', 'style remains usable when local storage is blocked');
      await evaluate(`localStorage.removeItem('ff-throttle-style'); await layoutTest.remount();`);
      for (const id of ['fenix-a320', 'fbw-a380x']) {
        await evaluate(`await layoutTest.cockpitScenario('${id}');
          layoutTest.setAircraftValues(${JSON.stringify(Object.fromEntries(Array.from({ length: id === 'fenix-a320' ? 2 : 4 }, (_, i) => [
            `propulsion.throttleLever${i + 1}${id === 'fenix-a320' ? 'Position' : 'Angle'}`, id === 'fenix-a320' ? 2 : 0,
          ])))}); await layoutTest.settle();`);
        for (const width of [1440, 390, 320]) {
          win.setContentSize(width, 1000);
          await settled(`document.querySelector('.airbus-throttle').scrollIntoView({ behavior: 'instant', block: 'center' });
            await layoutTest.settle();
            const rect = document.querySelector('.airbus-throttle').getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth;`, value => value);
          assert.equal(await evaluate(`return document.documentElement.scrollWidth <= innerWidth;`), true, `${id}/${width}: integrated throttle stays within the page`);
          await win.webContents.capturePage();
          fs.writeFileSync(path.join(OUTPUT, `throttle-page-${id}-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      console.log('PASS Throttle: three styles at desktop/390px/320px, two/four levers, saved style, native keyboard, pending/readback separation, stale/missing/split states and command guards.');
    }
    async function checkPanelsFirstViews(allFamilies = true) {
      async function capture(name) {
        await win.webContents.capturePage(); await wait(100);
        fs.writeFileSync(path.join(OUTPUT,name),(await win.webContents.capturePage()).toPNG());
      }
      async function click(selector) {
        const point = await evaluate(`const element=document.querySelector(${JSON.stringify(selector)});element.scrollIntoView({block:'nearest',behavior:'instant'});let r=element.getBoundingClientRect();if(!element.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))){element.scrollIntoView({block:'center',behavior:'instant'});r=element.getBoundingClientRect();}return {x:r.left+r.width/2,y:r.top+r.height/2};`);
        assert(await evaluate(`return document.querySelector(${JSON.stringify(selector)}).contains(document.elementFromPoint(${point.x},${point.y}));`), 'native pointer reaches ' + selector);
        for (const type of ['mousePressed','mouseReleased']) await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
        await wait(80);
      }
      const state = () => evaluate(`const controls=document.getElementById('aircraft-cockpit-view'),presets=document.getElementById('aircraft-panels-view');return {
        view:document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace,
        cockpitVisible:!!controls.getClientRects().length,panelsVisible:!!presets.getClientRects().length,
        inertControls:controls.inert,inertPanels:presets.inert,
        presetSections:document.querySelectorAll('[data-aircraft-presets-section]').length,
        overflow:document.documentElement.scrollWidth>innerWidth,
        selected:document.querySelector('[role=tab][aria-selected=true]')?.dataset.aircraftView};`);
      // Use the same independently scrolling main region as the real app.
      await evaluate(`const main=document.createElement('main');main.id='vue-main-root';main.style.cssText='height:calc(100vh - 32px);overflow:auto;position:relative';const app=document.getElementById('app');app.parentNode.insertBefore(main,app);main.appendChild(app);await layoutTest.remount();`);
      // Use the real catalogue, command forms, focus and storage preferences.
      // Only PC layout persistence and the simulator transport are fixtures.
      await evaluate("await layoutTest.scenario('pmdg-737');layoutTest.mockPanels();");
      const setInput = (selector, value) => evaluate(`const input=document.querySelector(${JSON.stringify(selector)});
        input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
      const panelIds = () => evaluate('return [...document.querySelectorAll("[data-panel-command]")].map(el=>el.dataset.panelCommand);');
      async function checkPanelFeedback(label) {
        const changes = await evaluate(`
          const {controls} = layoutTest, root = document.querySelector('.custom-panels');
          const original = { ...controls.availability };
          const measure = async () => {
            await layoutTest.settle();
            await new Promise(requestAnimationFrame);
            const boxes = [...root.querySelectorAll('[data-panel-command]')].map(el => {
              const {x,y,width,height} = el.getBoundingClientRect();
              return [x,y,width,height];
            });
            if (!boxes.length || !boxes[0][2]) throw new Error('Expected visible panel controls');
            return JSON.stringify([root.scrollHeight, boxes]);
          };
          const baseline = await measure(), changes = [];
          const check = async state => { if (await measure() !== baseline) changes.push(state); };
          const key = 'aircraft-command:' + root.querySelector('[data-panel-command]').dataset.panelCommand;
          controls.setCommandPending(key);
          await check('pending');
          controls.clearCommandPending(key);
          for (const status of ['sent','failed','unconfirmed']) {
            controls.setFeedback({status, commandKey:key, actionText:status==='sent' ? 'Command sent.' :
              status==='failed' ? 'Control busy. Command not sent.' : 'Selection not confirmed.'});
            await check(status);
          }
          controls.resetFeedback();
          controls.setAvailability({enabled:false, reason:'Waiting for the aircraft to finish loading.'});
          await check('unavailable');
          controls.setAvailability(original);
          await check('ready');
          const input = root.querySelector('.aircraft-command-panel input');
          if (input) {
            for (const value of ['270', '']) {
              input.value = value;
              input.dispatchEvent(new Event('input', {bubbles:true}));
              await check(value ? 'entered target' : 'cleared target');
            }
          }
          return changes;`);
        assert.deepEqual(changes, [], label + ' keeps every control and the bottom edge stationary');
      }
      async function checkTargetAboveKeyboard() {
        // Safari can report the full height briefly on focus, then pan the
        // visible area as the software keyboard finishes opening.
        assert(await evaluate(`const sheet=document.querySelector('dialog[open]');
          const initial=sheet.getBoundingClientRect();
          const top=32, height=270;
          sheet.style.setProperty('--ff-visual-viewport-offset-top',top+'px');
          sheet.style.setProperty('--ff-keyboard-inset',(innerHeight-top-height)+'px');
          sheet.style.setProperty('--ff-visual-viewport-height',height+'px');
          const bounds=sheet.getBoundingClientRect();
          const reachable=['[aria-label="Close"]','input','[role=slider]','button[type=submit]'].every(s=>{
            const el=sheet.querySelector(s), r=el.getBoundingClientRect();
            return r.top>=Math.max(top,bounds.top) && r.bottom<=Math.min(top+height,bounds.bottom) &&
              el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
          });
          for (const key of ['offset-top','height']) sheet.style.removeProperty('--ff-visual-viewport-'+key);
          sheet.style.removeProperty('--ff-keyboard-inset');
          return initial.bottom<=innerHeight/2 && reachable;`), 'target opens high and stays usable above the phone keyboard');
      }
      async function checkDialogFeedback() {
        await evaluate(`const dialog = document.querySelector('[data-instrument] dialog[open]');
          const command = dialog.closest('[data-instrument]').dataset.instrument;
          const key = 'aircraft-command:' + command;
          const action = dialog.querySelector('[type=submit], .dialog-choices button');
          const positions = () => JSON.stringify([...dialog.querySelectorAll('button,input,[role=slider]')].map(el => {
            const {x,y,width,height} = el.getBoundingClientRect();
            return [x,y,width,height,el.value];
          }));
          const before = positions();
          const check = async blocked => {
            await layoutTest.settle();
            const status = dialog.querySelector('[role=status]')?.innerText.trim();
            if (!dialog.open || positions() !== before || action.disabled !== blocked || !!status !== blocked)
              throw new Error(command + ' must keep its draft and controls in place while showing the blocking reason');
          };
          layoutTest.controls.setCommandPending(key);
          await check(true);
          layoutTest.controls.clearCommandPending(key);
          await check(false);
          if (command === 'radios.com1.setStandby') {
            layoutTest.specific.receivedAt -= 4000;
            await check(true);
            layoutTest.setAircraftValues({});
            await check(false);
          }`);
      }
      async function openStudio() {
        await evaluate('await layoutTest.openStudio();');
        await ready('[data-panel-new]');
      }
      async function showLivePanels(scope = 'full-control') {
        await evaluate(`await layoutTest.showLivePanels('${scope}');`);
        await ready('[data-panel-selected]');
        await ready('[data-panel-command]');
      }
      async function checkDesktopPanels() {
        assert(await evaluate(`const view=document.querySelector('#aircraft-panels-view');
          return !!view.querySelector('[data-panel-selected]') && !!view.querySelector('[data-panel-manage]')
            && !view.querySelector('[data-panel-lock], [data-panel-pin], [data-panel-full], [data-panel-new], [data-panel-edit], [data-panel-copy], input[type=file]');`),
          'desktop keeps panel selection and options without device or editing actions');
      }
      async function openPanelChoices() {
        await openStudio();
        await click('[data-panel-new]');
        await ready('dialog[open] [data-panel-blank]');
      }
      async function copyDefaultPanel(selector) {
        await openStudio();
        await ready(selector);
        await click(selector);
        assert(await evaluate(`const panel=layoutTest.panels.selected;
          return panel.isDefaultPanel && document.querySelector(${JSON.stringify(selector)}).matches('[data-panel-selected]')
            && !document.querySelector('[data-panel-editor]');`), selector + ' opens directly for use');
        await click('[data-panel-edit]');
        await ready('[data-panel-save]');
        assert(!await evaluate("return !!document.querySelector('[data-panel-delete]');"), 'built-in copies cannot delete the original');
      }
      const heading = 'flightGuidance.heading.set', altitude = 'flightGuidance.altitude.set';
      // Rebuild the actual store catalogue as control availability changes on the
      // same profile. Never carry an old target across removal and reinstatement.
      const interruptHeading = () => evaluate(`const store=layoutTest.controls, catalogue=store.aircraftCommandCatalogue;
        const commands=Object.values(catalogue.commands);
        const publish=commands=>store.applyControlCapabilities({aircraftCommands:{...catalogue,commands}});
        const lightsTop=()=>document.querySelector('.aircraft-command-panel [data-panel-command="lights.landing.set"] button')?.getBoundingClientRect().top;
        const before=lightsTop();
        publish(commands.filter(command=>command.id!=='flightGuidance.heading.set'));
        await layoutTest.settle();
        const missing=!document.querySelector('[data-panel-command="flightGuidance.heading.set"] input');
        const during=lightsTop();
        publish(commands);await layoutTest.settle();
        if (before!==during || before!==lightsTop()) throw new Error('Heading availability moved the landing light controls');
        return missing;`);
      // Exercise the real PMDG catalogue and native grid controls before
      // measuring the remainder of the panel workflow from a fresh baseline.
      await ready('[data-default-system-panel="Presets"]');
      assert(!await evaluate("return !!document.querySelector('#aircraft-presets-tab');"));
      await click('[data-default-system-panel="Presets"]');
      const dimmer = 'configuration.lighting.cockpit', courses = 'flightGuidance.course.setBoth';
      const target = id => '[data-panel-target="' + id + '"]';
      const applyPreset = id => '[data-panel-apply="' + id + '"]';
      await ready(target(dimmer));
      const initialWrites = await evaluate('return layoutTest.sent.length;');
      for (const width of [1440, 320]) {
        win.setContentSize(width, 990);
        await evaluate("layoutTest.setAircraftValues({});document.getElementById('vue-main-root').scrollTop=0;");
        await wait(180);
        await capture('preset-grid-' + width + '.png');
        assert(await evaluate(`return document.getElementById('vue-main-root').scrollWidth<=innerWidth &&
          [...document.querySelectorAll('[data-panel-target], [data-panel-apply], [data-panel-brightness]')].every(el=>{
            const r=el.getBoundingClientRect(), tile=el.closest('[data-panel-command]').getBoundingClientRect();
            return r.width>=40 && r.height>=40 && r.left>=tile.left-1 && r.right<=tile.right+1 && r.bottom<=tile.bottom+1;
          });`), 'preset widgets stay inside their tile at ' + width);
      }
      if (process.env.FF_PRESET_GRID_ONLY === '1') {
        // PMDG's SDK can reconnect while a pilot edits an independent dimmer.
        await click(target(dimmer));
        await setInput(target(dimmer), '42');
        await evaluate(`const input = document.querySelector('${target(dimmer)}');
          const bounds = () => JSON.stringify(input.getBoundingClientRect());
          const before = bounds();
          for (const connected of [false, true]) {
            layoutTest.setAircraftValues({});
            layoutTest.setSdkControls(connected);
            await layoutTest.settle();
            await new Promise(requestAnimationFrame);
            if (document.activeElement !== input || input.value !== '42' || bounds() !== before)
              throw new Error('SDK change moved the cockpit dimmer or lost its focused draft');
            for (const id of ['configuration.lights.takeoff', 'configuration.apu.start']) {
              const tile = document.querySelector('[data-panel-command="' + id + '"]');
              if (!tile || !!tile.querySelector('button:enabled') !== connected || tile.innerText.includes('Unavailable') === connected)
                throw new Error(id + ' must stay in place and require a live SDK route');
              if (!connected) tile.querySelector('button')?.click();
            }
          }`);
        assert.equal(await evaluate('return layoutTest.sent.length;'), initialWrites, 'Unavailable SDK controls cannot dispatch');
      }
      await setInput(target(courses), '360');
      assert(await evaluate("return document.querySelector('[data-panel-apply=\"flightGuidance.course.setBoth\"]').disabled;"));
      await setInput(target(courses), '125');
      await setInput('[data-panel-brightness="configuration.lighting.cockpit"]','35');
      assert.equal(await evaluate("return document.querySelector('[data-panel-target=\"configuration.lighting.cockpit\"]').value;"), '35');
      assert.equal(await evaluate("return layoutTest.sent.length;"),initialWrites,'typing and dragging do not apply a preset');
      await click(applyPreset(courses));
      await click(applyPreset(dimmer));
      await click(applyPreset('configuration.cockpit.night'));
      assert.deepEqual(await evaluate('return layoutTest.sent.slice(' + initialWrites + ');'), [
        { type:'canonical', commandId:courses, input:{value:125} },
        { type:'canonical', commandId:dimmer, input:{value:35} },
        { type:'canonical', commandId:'configuration.cockpit.night', input:{} },
      ], 'each deliberate action sends one command including the named lighting sequence');
      await evaluate(`const { controls } = layoutTest, catalogue = controls.aircraftCommandCatalogue;
        controls.applyControlCapabilities({aircraftCommands:{...catalogue, commands:Object.values(catalogue.commands),
          localCommands:[{id:'user.preset.myLights',label:'My evening lights',group:'presets',kind:'preset',input:{kind:'none'}}]}});
        await layoutTest.settle();`);
      await click('[aria-label="Find controls"]');
      await setInput('#aircraft-find-input', 'My evening lights');
      await click('[data-aircraft-search-result="user.preset.myLights"] button');
      await ready(applyPreset('user.preset.myLights'));
      assert.equal(await evaluate("return document.activeElement.dataset.panelCommand;"),'user.preset.myLights','search focuses the tile, not its command button');
      await click(applyPreset('user.preset.myLights'));
      assert.equal(await evaluate("return layoutTest.sent.length;"),initialWrites+3,'a tap cannot bypass personal preset hold');
      await swipe(applyPreset('user.preset.myLights'),0,0,{hold:750});
      assert.deepEqual(await evaluate("return layoutTest.sent.slice("+(initialWrites+3)+");"),[
        { type:'canonical', commandId:'user.preset.myLights', input:{} },
      ], 'hold and release uses the same personal ID as voice');
      win.setContentSize(1440, 1000);
      if (process.env.FF_PRESET_GRID_ONLY === '1') {
        const night = 'configuration.cockpit.night';
        const findNight = async () => {
          await click('[aria-label="Find controls"]');
          await setInput('#aircraft-find-input', 'Night cockpit');
        };
        const checkEditingActions = async selector => {
          await ready(selector);
          assert(await evaluate(`const row = document.querySelector('${selector}');
            return row.querySelector('button[aria-label^="Show preset"]').disabled
              && row.innerText.includes('Finish editing your panel first.')
              && row.querySelector('button[aria-label^="Add "]').matches(':enabled');`),
            'Editing blocks Show preset with a visible reason and keeps Add to panel available');
        };
        const beforeEditing = await evaluate('return layoutTest.panels.revision;');
        await click('[aria-label="Find controls"]');
        await setInput('#aircraft-find-input', 'My evening lights');
        await click('[data-aircraft-search-result="user.preset.myLights"] button:last-child');
        await ready('[data-panel-offer]');
        await findNight();
        await checkEditingActions('[data-aircraft-search-result="' + night + '"]');
        await click('[aria-label="Close Aircraft search"]');
        await click('.panel-start .ff-button-primary');
        await ready('[data-instrument="user.preset.myLights"]');
        await click('[aria-label="Find controls"]');
        await click('[aria-controls="aircraft-controls-modal"]');
        await setInput('[data-aircraft-controls-modal] input[type="search"]', 'Night cockpit');
        await checkEditingActions('[data-command-reference="' + night + '"]');
        await click('[aria-label="Close aircraft controls"]');
        await click('[aria-label="Close Aircraft search"]');
        assert.deepEqual(await evaluate('return [layoutTest.panels.revision, layoutTest.sent.length];'),
          [beforeEditing, initialWrites + 4], 'Browsing during editing never saves or dispatches');
        for (const [query, id] of [['Cockpit lighting', dimmer], ['taxi', 'lights.taxi.set']]) {
          await setInput('[aria-label="Find panel controls"]', query);
          await click('[data-panel-add="' + id + '"]');
          await click('.placement .ff-button-secondary');
          await ready('[data-instrument="' + id + '"]');
        }
        await click('[data-panel-save]');
        await ready('[data-saved-panel][data-panel-selected]');
        await evaluate("layoutTest.setPanelScope('aircraft-control');await layoutTest.settle();");
        await ready(applyPreset('user.preset.myLights'));
        await ready(target(dimmer));
        assert.deepEqual(await panelIds(), ['user.preset.myLights', dimmer, 'lights.taxi.set'],
          'reopening on a paired device keeps both kinds of preset alongside ordinary controls');
        // Another editor saved first. A conflict returns the latest library
        // along with the error, so discarding must leave preset search usable.
        await evaluate(`const { panels } = layoutTest;
          const saved = panels.savedPanels, revision = panels.revision;
          panels.connect('full-control', message => {
            const save = message.type === 'saveAircraftPanels';
            queueMicrotask(() => panels.receive({ ...message, panels:saved, revision:save ? revision + 1 : revision,
              ...(save && { error:'conflict' }) }));
            return true;
          });
          await layoutTest.settle();`);
        await findNight();
        await click('[data-aircraft-search-result="' + night + '"] button:last-child');
        await ready('[data-panel-offer]');
        await click('.panel-start .ff-button-secondary');
        await ready('[data-instrument="' + night + '"]');
        await click('[data-panel-save]');
        assert(await evaluate('return !!layoutTest.panels.error && layoutTest.panels.revision !== null;'));
        await click('[data-panel-cancel]');
        await click('dialog[open] [data-panel-discard]');
        await findNight();
        await click('[data-aircraft-search-result="' + night + '"] button');
        assert.equal(await settled('return document.activeElement.dataset.panelCommand;', id => id === night), night,
          'Show preset opens the requested tile after a save conflict');
        for (const read of ['loaded', 'delayed', 'changed panel', 'navigated away']) {
          await click('[data-default-cdu-panel]');
          await ready('[data-cdu-panel]');
          await click('[data-panel-close]');
          await click('#aircraft-cockpit-tab');
          if (read !== 'loaded') await evaluate(`const { panels } = layoutTest;
            const saved = panels.savedPanels, revision = panels.revision;
            panels.connect('aircraft-control', message => {
              layoutTest.finishRead = () => panels.receive({ ...message, panels:saved, revision });
              return true;
            });
            await layoutTest.settle();`);
          await findNight();
          await click('[data-aircraft-search-result="' + night + '"] button');
          if (read !== 'loaded') {
            assert(await evaluate("return layoutTest.panels.busy && document.activeElement.id === 'aircraft-panels-tab';"));
            if (read === 'navigated away') await click('#aircraft-cockpit-tab');
            // A newer panel choice lands between selecting Presets and mounting
            // the grid. Keyboard focus is still on Panels throughout.
            if (read === 'changed panel') await evaluate(`const { panels } = layoutTest;
              const stop = panels.$onAction(({ name, args, after }) => {
                if (name !== 'select' || args[0] !== 'builtin:presets') return;
                stop();
                after(() => panels.select('builtin:guidance'));
              });`);
            await evaluate('layoutTest.finishRead(); await layoutTest.settle();');
          }
          if (read === 'changed panel') {
            assert(await evaluate(`return layoutTest.panels.selected.id === 'builtin:guidance'
              && document.activeElement.id === 'aircraft-panels-tab';`),
              'Mounting a grid cannot undo a newer panel choice or steal focus for a preset');
            continue;
          }
          if (read === 'navigated away') {
            assert(await evaluate(`return document.activeElement.id === 'aircraft-cockpit-tab'
              && layoutTest.panels.selected.id === 'builtin:cdu' && !document.querySelector('[data-cdu-panel]');`),
              'A late panel reply cannot undo newer navigation or change the remembered selection');
            continue;
          }
          await ready('[data-panel-command="' + night + '"]');
          assert(await evaluate(`return document.activeElement.dataset.panelCommand === '${night}'
            && !!document.activeElement.closest('#aircraft-panels-view');`),
            'Show preset from Cockpit controls focuses the inline tile after the CDU, library ' + read);
        }
        assert.equal(await evaluate("return layoutTest.sent.length;"),initialWrites+4,'editing and opening a mixed grid never dispatches');
        assert.deepEqual(errors, []);
        console.log('PASS preset grids, search, guards, numeric dispatch and mixed-grid editing at desktop and 320px.');
        return;
      }
      await evaluate("await layoutTest.scenario('pmdg-737');layoutTest.panels.select('builtin:guidance');await layoutTest.settle();");
      await click('#aircraft-cockpit-tab');
      const checkNavigation = () => checkPanelNavigation({ allFamilies, capture, click, state, setInput, swipe });
      if (process.env.FF_AIRCRAFT_PRESETS_ONLY === '1') return checkNavigation();
      const beforePanels = await evaluate('return layoutTest.sent.length;');
      // Model the browser parking a document for later restoration on a phone.
      const parkPage = () => evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
        await layoutTest.settle();
        window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
        await layoutTest.settle();`);
      const writes = () => evaluate(`return layoutTest.sent.slice(${beforePanels}).filter(c=>!String(c.type).startsWith('request'));`);
      const checkWidth = async width => {
        await wait(100);
        assert(await evaluate(`return document.getElementById('vue-main-root').scrollWidth<=innerWidth
          && [...document.querySelectorAll('.aircraft-view-bar button, .custom-panels button')].filter(b=>b.checkVisibility())
            .every(b=>{
              const {width,height}=b.getBoundingClientRect();
              // The wide pull tab has its own strip above the 44px controls.
              return b.matches('[data-panel-handle]') ? width>=96 && height>=24 : height>=44;
            });`), 'panel overflow or touch height at ' + width);
      };
      // Count the reading timer acquired by opening this panel, independent of
      // Chromium's background throttling or how quickly the fixture runs.
      await evaluate(`const originalSet = window.setInterval, originalClear = window.clearInterval;
        const timers = new Set();
        window.setInterval = (fn, ms, ...args) => {
          const id = originalSet(fn, ms, ...args);
          if (ms === 500) timers.add(id);
          return id;
        };
        window.clearInterval = id => { timers.delete(id); originalClear(id); };
        layoutTest.readingTimers = timers;
        layoutTest.restoreTimers = () => { window.setInterval = originalSet; window.clearInterval = originalClear; };`);
      await click('#aircraft-panels-tab');
      await ready('[data-default-guidance-panel][data-panel-selected]');
      const timersAcrossVisibility = await evaluate(`
        const counts = [layoutTest.readingTimers.size];
        try {
          for (const hidden of [true, false]) {
            Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
            document.dispatchEvent(new Event('visibilitychange'));
            await layoutTest.settle();
            counts.push(layoutTest.readingTimers.size);
          }
          for (const event of ['pagehide', 'pageshow']) {
            window.dispatchEvent(new PageTransitionEvent(event, { persisted: true }));
            await layoutTest.settle();
            counts.push(layoutTest.readingTimers.size);
          }
          return counts;
        } finally {
          delete document.hidden;
          layoutTest.restoreTimers();
        }`);
      assert.deepEqual(timersAcrossVisibility, [1, 0, 1, 0, 1], 'exactly one refresh timer while the live panel is visible');
      await checkDesktopPanels();
      await ready('[data-panel-command="flightGuidance.heading.set"] button:enabled');
      await capture('custom-start.png');
      await click('[data-panel-manage]');
      await ready('dialog[open] [data-panel-layout]');
      await click('dialog[open] [aria-label="Display style"] button[aria-pressed="false"]');
      await ready('.panel-canvas.simple');
      await click('dialog[open] [aria-label="Display style"] button[aria-pressed="false"]');
      await click('[data-panel-options-close]');
      await ready('.panel-canvas.cockpit');
      await showLivePanels('aircraft-control');
      win.setContentSize(320, 960);
      await checkWidth(320);
      await capture('custom-start-320.png');
      await click('[data-panel-full]');
      await evaluate(`const {panels} = layoutTest, initial = panels.selected.id;
        const heading = '[data-panel-command="flightGuidance.heading.set"]';
        const measure = () => JSON.stringify([...document.querySelectorAll('.immersive [data-panel-command]')].map(el => {
          const {x,y,width,height} = el.getBoundingClientRect();
          return [el.dataset.panelCommand,x,y,width,height];
        }));
        for (const id of [initial, 'builtin:flight-deck']) {
          panels.select(id);
          await layoutTest.settle();
          // A tablet layout for even one frame puts different keys under a tap.
          await new Promise(requestAnimationFrame);
          if (!document.querySelector('.immersive .panel-canvas.phone')) throw new Error(id+' first painted the wrong layout');
          const before = measure();
          if (panels.selected.id !== id || !document.querySelector(heading + ' button:enabled')) throw new Error(id+' needs a live heading control');
          for (const connected of [false,true]) {
            layoutTest.setSdkControls(connected);
            await layoutTest.settle();
            await new Promise(requestAnimationFrame);
            if (panels.selected.id !== id || measure() !== before) throw new Error('SDK change moved controls on '+id);
            const tile = document.querySelector(heading);
            if (!!tile.querySelector('button:enabled') !== connected || tile.innerText.includes('Unavailable') === connected) {
              throw new Error(id+' must only enable heading with a live SDK route');
            }
          }
        }
        panels.select(initial);await layoutTest.settle();`);
      await click('[data-panel-close]');
      win.setContentSize(1440, 960);
      await checkWidth(1440);
      await checkPanelFeedback('Paired grid');
      await click('[data-panel-full]');
      await checkPanelFeedback('Full-screen paired grid');
      await click('[data-panel-close]');
      await openPanelChoices();
      await click('[data-panel-starter]');
      assert.equal(await evaluate('return document.querySelector("[data-panel-name]").value;'), 'Control list');
      await setInput('[data-panel-name]', 'Final');
      await capture('custom-edit.png');
      assert.equal(await evaluate('return document.querySelectorAll("[data-panel-item]").length;'), 3);
      await click('[data-panel-item="' + altitude + '"] button');
      assert.equal(await evaluate('return document.activeElement.dataset.panelItem;'), altitude, 'native focus follows a move');
      await click('[data-panel-item="' + heading + '"] button:last-child');
      await click('.panel-list-heading button');
      await click('[data-panel-preview]');
      assert(await evaluate(`const preview=document.querySelector('.phone-preview');
        preview.querySelector('form').requestSubmit();
        return [...preview.querySelectorAll('button,input,select')].every(item=>item.disabled);`),
      'phone preview is inert, including keyboard submission');
      await capture('custom-phone-preview.png');
      await click('[data-panel-preview]');
      await click('[data-panel-save]');
      assert.deepEqual(await panelIds(), [altitude, heading, 'lights.landing.set']);
      const savedList = () => evaluate('return [layoutTest.panels.selected.id, layoutTest.panels.revision];');
      const finalList = await savedList();
      const beforeChoosing = await writes();
      assert(await evaluate(`return !!document.querySelector('[data-saved-panel][data-panel-selected]')
        && !!document.querySelector('[data-default-guidance-panel]') && !!document.querySelector('[data-default-system-panel]')
        && !document.querySelector('[data-panel-blank]').checkVisibility();`),
        'the library keeps built-in panels available alongside saved lists');
      await openPanelChoices();
      await click('[data-panel-choose-cancel]');
      assert(await evaluate(`return document.activeElement.matches('[data-panel-new]');`),
        'cancelling the chooser returns focus to New panel');
      assert.deepEqual(await savedList(), finalList, 'cancelling keeps the selected panel and saved revision');
      assert.deepEqual(await panelIds(), [altitude, heading, 'lights.landing.set']);
      assert.deepEqual(await writes(), beforeChoosing, 'browsing panel choices sends no commands');
      await click('[data-panel-manage]');
      assert(await evaluate(`const options=document.querySelector('.panel-toolbar dialog[open]');
        return !!options?.querySelector('[data-panel-export]') && !options.querySelector('[data-panel-layout], [aria-label="Display style"]');`),
        'list options offer export without grid settings');
      await click('[data-panel-options-close]');
      await click('[data-panel-copy]');
      await setInput('[data-panel-name]', 'Taxi');
      await click('[data-panel-item="' + heading + '"] button:last-child');
      await setInput('[aria-label="Find panel controls"]', 'taxi');
      await click('[data-panel-add="lights.taxi.set"]');
      await click('[data-panel-save]');
      assert.deepEqual(await panelIds(), [altitude, 'lights.landing.set', 'lights.taxi.set']);
      await click('.panel-strip [data-saved-panel]');
      await click('[data-panel-edit]');
      await setInput('[data-panel-name]', 'Abandoned');
      await click('[data-panel-cancel]');
      await click('dialog[open] [data-panel-discard]');
      assert.equal(await evaluate('return document.querySelector("[data-panel-selected]").textContent;'), 'Final');
      await showLivePanels();
      await checkDesktopPanels();
      await checkPanelFeedback('Desktop list');
      for (const width of [1440,390,320]) {
        win.setContentSize(width,900);
        await evaluate("layoutTest.setAircraftValues({'mcp.headingDeg': 275, 'mcp.altitudeFt': 3000});");
        await checkWidth(width);
        await capture('custom-final-' + width + '.png');
        assert(await evaluate("return document.querySelector('.aircraft-command-panel').innerText.includes('275°');"), 'fresh cockpit reading');
        await openStudio();
        await click('[data-panel-edit]');
        await checkWidth(width);
        await capture('custom-edit-' + width + '.png');
        await click('[data-panel-cancel]');
        assert(!await evaluate("return !!document.querySelector('[data-panel-editor]');"), 'viewing an unchanged list needs no confirmation');
        await showLivePanels();
      }
      // Check before the fixture's next periodic snapshot can refresh the sample.
      assert(!await evaluate(`layoutTest.specific.receivedAt -= 4000;await layoutTest.settle();
        return document.querySelector('.aircraft-command-panel').innerText.includes('275°');`), 'expired observations are hidden');
      await evaluate("await layoutTest.scenario('fenix-a320');");
      await click('#aircraft-panels-tab');
      await openPanelChoices();
      await click('[data-panel-blank]');
      await click('[data-panel-add="' + heading + '"]');
      await click('[data-panel-save]');
      await showLivePanels();
      assert.deepEqual(await panelIds(), [heading]);
      await evaluate("await layoutTest.scenario('pmdg-737');await layoutTest.remount();layoutTest.setPanelScope('aircraft-control');");
      await click('#aircraft-panels-tab');
      assert.deepEqual(await panelIds(), [altitude, heading, 'lights.landing.set']);
      assert.equal(await evaluate('return !!document.querySelector("[data-panel-edit]");'), false, 'paired screens have no editor');
      assert(await evaluate(`const bar=document.querySelector('.panel-toolbar');
        return bar.offsetHeight<=56 && !!bar.querySelector('[data-panel-lock]') && !!bar.querySelector('[data-panel-full]')
          && !bar.querySelector('[data-panel-pin], [data-panel-layout], .segment');`),
        'a paired screen keeps the selector, lock and full screen on one row');
      const input = '[data-panel-command="' + heading + '"] input';
      const submit = '[data-panel-command="' + heading + '"] button[type="submit"]';
      await checkPanelFeedback('Paired list');
      await setInput(input,'999');
      assert(await evaluate(`return document.querySelector('${submit}').disabled;`), 'invalid input');
      await click(input);
      await setInput(input,'270');
      // A PC edit to Taxi reaches every paired screen while Final is in use.
      const afterEdit = await evaluate(`const library=layoutTest.panels;
        const {profileKey,profileRevision,revision,savedPanels:panels}=library;
        const edited=JSON.parse(JSON.stringify(panels));
        edited.find(p=>p.name==='Taxi').name='Ground';
        library.receive({profileKey,profileRevision,revision:revision+1,panels:edited});
        await layoutTest.settle();
        const field=document.querySelector('${input}');
        return {updated:document.querySelector('.panel-strip').innerText.includes('Ground'),
          heading:field.value,focused:field===document.activeElement};`);
      assert.deepEqual(afterEdit,{updated:true,heading:'270',focused:true},
        'an unrelated PC layout edit must preserve the paired screen’s unsent heading and focus');
      await evaluate("layoutTest.controls.setAvailability({enabled:false,reason:'Lost pairing'});");
      assert(await evaluate(`return document.querySelector('${submit}').disabled;`), 'disabled controls');
      await evaluate("layoutTest.controls.setAvailability({enabled:true});");
      assert.deepEqual(await writes(), [], 'editing and navigation never write aircraft commands');
      await click(submit);
      assert.deepEqual(await writes(), [{ type:'canonical',commandId:heading,input:{value:270} }]);
      assert.equal(await evaluate('return layoutTest.lastCommandShowsToast;'), false, 'list commands omit bottom toasts');
      await setInput(input,'275');
      await parkPage();
      assert.equal(await evaluate(`return document.querySelector('${input}').value;`),'','parked list retires its old target');
      await setInput(input,'275');
      assert(await interruptHeading(), 'the list dropped the unavailable command input');
      assert.equal(await evaluate(`return document.querySelector('${input}').value;`),'',
        'a restored command must not revive an obsolete target');
      await setInput(input,'280');
      assert.equal(await evaluate(`const {profileKey,profileRevision,revision,savedPanels:panels,selected}=layoutTest.panels;
        const edited=JSON.parse(JSON.stringify(panels));
        edited.find(p=>p.id===selected.id).commandIds.unshift('radios.com1.setStandby');
        layoutTest.panels.receive({profileKey,profileRevision,revision:revision+1,panels:edited});
        await layoutTest.settle();
        return document.querySelector('${input}').value;`), '', 'changing the active layout retires old form input');
      assert(await evaluate(`const radio=document.querySelector('[data-panel-command="radios.com1.setStandby"]');
        const positions=()=>[...document.querySelectorAll('.aircraft-command-panel input, .aircraft-command-panel button')]
          .map(el=>el.getBoundingClientRect().top).join(',');
        const update=async()=>{ layoutTest.setAircraftValues({'radios.com1.activeMhz':118.7, 'radios.com1.standbyMhz':124.85,
          'radios.com1.installed':true, 'radios.com1.status':0, 'radios.com1.spacingMode':1});await layoutTest.settle(); };
        await update();
        if (!radio.innerText.includes('124.850')) return false;
        const before=positions();
        layoutTest.specific.receivedAt-=4000;await layoutTest.settle();
        const stable=!radio.innerText.includes('124.850') && positions()===before;
        await update();
        return stable && radio.innerText.includes('124.850') && positions()===before;`),
        'a wrapped radio label keeps the targets stationary as the frequency expires and returns');
      assert.equal((await writes()).length,1,'layout updates never submit a draft');
      // One paired phone can use multiple panels without leaving full screen.
      const tap = async point => {
        await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[point] });
        await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
        await wait(120);
      };
      // Some Android traces include only the start and end of a swipe.
      const skipNextMove = () => evaluate("window.addEventListener('pointermove', e=>e.stopImmediatePropagation(), {capture:true,once:true});");
      async function swipe(selector, dx, dy, { hold = 0, cancel = false, returnToStart = false, during, via = [] } = {}) {
        const point = await evaluate(`const el=document.querySelector(${JSON.stringify(selector)});
          el.scrollIntoView({block:'nearest',behavior:'instant'});
          const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
          return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;`);
        assert(point, 'finger can reach ' + selector);
        const touch = (type, ...touchPoints) => Promise.all([
          win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints }),
          win.webContents.capturePage(),
        ]);
        await touch('touchStart',point);
        if (hold) await wait(hold);
        for (const [x,y] of via) await touch('touchMove',{x:point.x+x,y:point.y+y});
        if (dx || dy) await touch('touchMove',{x:point.x+dx,y:point.y+dy});
        if (during) await during();
        if (returnToStart) await touch('touchMove',point);
        await touch(cancel ? 'touchCancel' : 'touchEnd');
        await wait(100);
      }
      const escape = async () => {
        for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
          { type, windowsVirtualKeyCode:27, code:'Escape', key:'Escape' });
        await wait(80);
      };
      const handle = '[data-panel-handle]';
      const drawerOpen = '[data-panel-drawer][open]';
      const checkGrip = async () => {
        assert(await evaluate(`const grip=document.querySelector('${handle}');
          const group=document.querySelector('[data-panel-pick][aria-current]').closest('[role=group]').ariaLabel;
          return grip.innerText.includes(group) && grip.ariaLabel.includes(group)
            && grip.scrollWidth<=grip.clientWidth && grip.scrollHeight<=grip.clientHeight;`),
          'the closed selector shows and announces the current drawer group without clipping');
        assert(await evaluate(`const grip=document.querySelector('${handle}'), r=grip.getBoundingClientRect();
          const panel=grip.closest('.immersive').querySelector('.panel-canvas, .aircraft-command-panel').getBoundingClientRect();
          const buttons=[grip,...document.querySelectorAll('.immersive [data-panel-step], .immersive [data-panel-close]')];
          const targets=buttons.map(b=>b.getBoundingClientRect()).sort((a,b)=>a.left-b.left);
          if (!targets.every((t,i)=>t.width>=44 && t.height>=44 && t.left>=0 && t.right<=innerWidth &&
            t.bottom+2<=panel.top && (!i || t.left>=targets[i-1].right))) return false;
          return r.top>=0 && r.height>=24 && r.bottom+2<=panel.top &&
            (grip.dataset.side!=='top' || Math.abs(r.left+r.width/2-innerWidth/2)<1);`),
          'the entire grip hit area has clearance above the controls');
      };
      const backAtHandle = () => evaluate(`return !document.querySelector('dialog[open]') && document.activeElement.matches('${handle}');`);
      async function checkScrollingGrid(label) {
        assert(await settled(`const c=document.querySelector('.immersive .panel-canvas[data-fit="auto"]');
          if (!c || c.scrollWidth>c.clientWidth+1 || c.scrollHeight<=c.clientHeight+1) return false;
          const targets=[...c.querySelectorAll('.face button')].filter(b=>b.checkVisibility());
          for (const b of targets) {
            b.scrollIntoView({block:'nearest',behavior:'instant'});
            const r=b.getBoundingClientRect();
            const tile=b.closest('[data-instrument]').getBoundingClientRect();
            const instrument=b.closest('.instrument').getBoundingClientRect();
            if (Math.abs(instrument.height-tile.height)>1 || r.top<tile.top-1 || r.bottom>tile.bottom+1) return false;
            if (r.width<43.5 || r.height<43.5 || !b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) return false;
          }
          const reachedEnd=c.scrollTop>0;
          c.scrollTop=0;
          return reachedEnd;`, Boolean), label + ' scrolls with reachable touch targets');
        await checkGrip();
      }
      const togglePanelLock = async () => {
        await click(handle);
        await click(drawerOpen + ' [data-panel-lock]');
        assert(await backAtHandle(),'locking and unlocking return to the panel');
      };
      // A scroll container can establish the containing block for fixed children.
      // Reproduce that condition while the page is shorter than the viewport.
      await evaluate("document.querySelector('#vue-main-root').style.transform='translateZ(0)';");
      await click('[data-panel-full]');
      await checkPanelFeedback('Full-screen paired list');
      assert(await evaluate(`// Locking retires the form. Measure the newly mounted controls each time.
        const firstTop = () => document.querySelector('[data-panel-command]').getBoundingClientRect().top;
        const top = firstTop(), save = Storage.prototype.setItem;
        try {
          Storage.prototype.setItem = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
          for (const locked of [true, false]) {
            document.querySelector('[data-panel-handle]').click();
            await layoutTest.settle();
            document.querySelector('[data-panel-drawer][open] [data-panel-lock]').click();
            await layoutTest.settle();
            if (layoutTest.panels.controlsLocked !== locked || firstTop() !== top) return false;
          }
          return true;
        } finally { Storage.prototype.setItem = save; }`), 'blocked storage cannot add a row when locking the panel');
      assert(await evaluate(`const root=document.querySelector('.custom-panels.immersive');
        return root.contains(document.elementFromPoint(innerWidth/2,innerHeight-4))
          && root.getBoundingClientRect().top===0 && root.clientHeight===innerHeight;`),
        'the live panel occupies the viewport outside the scrolling page');
      await click('[data-panel-close]');
      assert(await evaluate("return document.activeElement.matches('[data-panel-full]') && !document.querySelector('.immersive');"),
        'a single tap leaves the panel and restores focus');
      await evaluate("document.querySelector('#vue-main-root').style.removeProperty('transform');");
      await click('[data-panel-full]');
      await togglePanelLock();
      await checkGrip();
      const stepPanel = direction => swipe('[data-panel-step="' + direction + '"]',0,0);
      await evaluate(`window.panelPulses=[];
        Object.defineProperty(navigator,'vibrate',{configurable:true,value:ms=>window.panelPulses.push(ms)});`);
      await stepPanel('previous');
      assert.equal(await evaluate('return layoutTest.panels.selected.name;'),'Ground',
        'Previous wraps from the first saved panel to the last saved panel');
      await stepPanel('next');
      assert.equal(await evaluate('return layoutTest.panels.selected.name;'),'Final',
        'Next wraps back to the first saved panel without crossing into defaults');
      assert.deepEqual(await evaluate('return window.panelPulses;'),[], 'no vibration by default');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
      await click(handle);
      await click('[data-panel-haptics]');
      await click('[aria-label="Close panel selector"]');
      await stepPanel('next');
      assert.deepEqual(await evaluate('return window.panelPulses;'),[8], 'one short pulse on switching');
      await click(handle);
      await click('[data-panel-haptics]');
      await click('[aria-label="Close panel selector"]');
      await stepPanel('previous');
      assert.deepEqual(await evaluate('return window.panelPulses;'),[8], 'turning off stops feedback');
      await evaluate('delete navigator.vibrate; delete window.panelPulses;');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});
      assert(await evaluate(`return document.querySelector('.aircraft-command-panel').inert
        && document.querySelector('${input}').disabled && document.querySelector('${handle}').ariaLabel.includes('locked');`),
        'the full screen grip reports the lock on saved lists');
      await tap(await evaluate(`const r=document.querySelector('${handle}').getBoundingClientRect();
        return {x:r.left+r.width/2,y:r.top+r.height/2};`));
      await ready(drawerOpen);
      assert(await evaluate(`return !document.querySelector('.panel-strip, [data-panel-edit], [data-panel-layout-option], [data-panel-fit-option]')
        && document.activeElement.matches('[data-panel-pick][aria-current]');`), 'the current list panel has focus on a paired screen');
      assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-panel-drawer] nav [role=group]')].map(group=>group.ariaLabel);`),
        ['My Panels','Default Panels'], 'the drawer separates personal and built-in panels');
      assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-panel-pick] small')].map(s=>s.closest('button').dataset.panelPick);`),
        ['builtin:flight-deck', 'builtin:overhead'], 'combined layouts have a tablet hint in the same group');
      assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-panel-pick]')].map(b=>b.dataset.panelPick);`),
        await evaluate('return layoutTest.panels.available.map(p=>p.id);'), 'the drawer still lists both groups in full');
      await click(drawerOpen + ' [data-panel-pin]');
      assert(await evaluate('return layoutTest.panels.pinnedId===layoutTest.panels.selected.id;'));
      await click(drawerOpen + ' [data-panel-pin]');
      await click('[data-panel-pick]:not([aria-current])');
      assert.equal(await evaluate('return layoutTest.panels.selected.name;'), 'Ground');
      assert(await backAtHandle(), 'switching closes the drawer and returns focus to the handle');
      assert(await evaluate("return document.querySelector('[data-panel-lock]').ariaPressed==='true';"),'panel selection leaves the lock on');
      await togglePanelLock();
      await click(handle);
      await click('[data-panel-pick]:not([aria-current])');
      assert.equal(await evaluate('return layoutTest.panels.selected.name;'), 'Final');
      await click(handle);
      await ready(drawerOpen);
      assert.equal((await writes()).length, 1, 'switching never writes a simulator command');
      await evaluate("layoutTest.setPanelScope('read-only');");
      assert.deepEqual(await panelIds(), [], 'revocation hides saved layouts');
      assert(await evaluate(`return !document.querySelector('dialog[open], [data-panel-handle]');`),
        'revoking access removes the switcher and releases the modal');
      await evaluate("layoutTest.setPanelScope('full-control');");
      await openStudio();
      await click('[data-panel-edit]');
      await click('[data-panel-delete]');
      await click('[data-panel-confirm]');
      assert.equal(await evaluate('return document.querySelector("[data-panel-selected]").textContent;'), 'Taxi');
      await showLivePanels();
      assert.equal((await writes()).length,1,'deleting never dispatches');
      win.setContentSize(1280,850);
      await click('[aria-label="Find controls"]');
      await click('.aircraft-find [aria-controls="aircraft-controls-modal"]');
      await setInput('[aria-label="Search aircraft controls"]', 'heading');
      await click('[data-command-reference="' + heading + '"] button:last-child');
      await ready('[data-panel-offer]');
      await click('.panel-start .panel-tools button');
      assert(await evaluate(`return !!document.querySelector('[data-panel-item="${heading}"]');`),
        'library offers an editable draft without applying the selected command');
      await click('[data-panel-cancel]');
      await click('dialog[open] [data-panel-discard]');
      await click('[aria-label="Find controls"]');
      await setInput('#aircraft-find-input','heading');
      await click('[data-aircraft-search-result="' + heading + '"] button:last-child');
      await click('.panel-start .ff-button-primary');
      assert(await evaluate(`return !!document.querySelector('[data-panel-item="${heading}"]');`),
        'catalogue results can start a new panel');
      await click('[data-panel-cancel]');
      await click('dialog[open] [data-panel-discard]');
      assert.equal((await writes()).length,1,'neither discovery shortcut sends a command');
      await evaluate(`const controls=layoutTest.controls, current=controls.aircraftCommandCatalogue;
        const commands={...current.commands};delete commands['lights.taxi.set'];
        controls.aircraftCommandCatalogue={...current,commands};await layoutTest.settle();`);
      assert(await evaluate(`const row=document.querySelector('[data-panel-command="lights.taxi.set"]');
        return row.innerText.includes('Unavailable')&&!row.querySelector('button');`),'missing action stays in place without an editor');
      await evaluate("await layoutTest.scenario('zibo-737');");
      await click('#aircraft-panels-tab');
      // A phone can use the built-ins before anyone designs a panel on the PC.
      // The drawer remains available even when the current group has no neighbours.
      async function checkPairedLibrary(savedCount) {
        await evaluate("layoutTest.setPanelScope('aircraft-control');await layoutTest.settle();");
        await ready('[data-default-guidance-panel]');
        assert.equal(await evaluate("return document.querySelectorAll('[data-saved-panel]').length;"), savedCount);
        assert(await evaluate(`return !!document.querySelector('[data-default-system-panel="Flight deck"]')
          && !document.querySelector('[data-panel-new], [data-panel-edit], [data-panel-manage]');`),
          'a paired screen receives tablet and focused panels without editing permissions');
        const first = await evaluate('return layoutTest.panels.available[0].id;');
        assert.equal(await evaluate('return layoutTest.panels.selected.id;'), first);
        await click('[data-panel-full]');
        if (savedCount === 1) {
          win.setContentSize(320,720);
          await checkWidth(320);
          assert(!await evaluate("return !!document.querySelector('[data-panel-step]');"), 'a lone saved panel has no arrows');
          await checkGrip();
          await capture('panel-group-single-320.png');
          await click(handle);
          await click('[data-panel-pick="builtin:guidance"]');
          assert(await backAtHandle(), 'the drawer opens a default from the single saved panel');
        }
        const defaults = await evaluate('return layoutTest.panels.groups.at(-1).panels.map(panel=>panel.id);');
        const current = () => evaluate('return layoutTest.panels.selected.id;');
        assert.equal(await current(), defaults[0]);
        await checkGrip();
        if (savedCount === 1) await capture('panel-group-default-320.png');
        await stepPanel('previous');
        assert.equal(await current(), defaults.at(-1), 'Previous wraps within Default Panels');
        await stepPanel('next');
        assert.equal(await current(), defaults[0], 'Next wraps within Default Panels');
        await stepPanel('next');
        assert.equal(await current(), defaults[1], 'Next follows the default group order');
        if (savedCount === 1) {
          await click(handle);
          await click('[data-panel-pick="' + first + '"]');
          assert.equal(await current(), first, 'the drawer returns to My Panels');
          await checkGrip();
          assert(!await evaluate("return !!document.querySelector('[data-panel-step]');"));
          win.setContentSize(1280,850);
          await checkWidth(1280);
        } else await stepPanel('previous');
        await click('[data-panel-close]');
        await evaluate("layoutTest.setPanelScope('full-control');await layoutTest.settle();");
        await ready('[data-panel-manage]');
      }
      await checkPairedLibrary(0);
      await openPanelChoices();
      await click('[data-panel-starter]');
      await click('[data-panel-save]');
      await showLivePanels();
      assert((await panelIds()).includes(heading),'a separate X-Plane panel uses the same command');
      await checkPairedLibrary(1);
      await openStudio();
      await click('[data-panel-edit]');
      await click('[data-panel-delete]');
      await click('[data-panel-confirm]');
      await showLivePanels();
      await ready('[data-default-guidance-panel][data-panel-selected]');
      assert.equal((await writes()).length,1,'deleting the last panel restores the starter');
      await copyDefaultPanel('[data-studio-start]');
      await click('[data-panel-save]');
      await showLivePanels();
      const speedRead = '[data-instrument="flightGuidance.speed.set"] .read';
      await ready(speedRead);
      for (const open of [true, false]) {
        const label = await evaluate(`layoutTest.setAircraftValues({'mcp.speed':180,'mcp.speedWindowOpen':${open}});
          await layoutTest.settle();return document.querySelector('${speedRead}').ariaLabel;`);
        assert(label.includes(open ? '180' : 'unknown'),'a closed MCP speed window cannot show a previous selection');
      }
      for (const aircraft of ['pmdg-737','fenix-a320']) {
        win.setContentSize(1440,960);
        await settled('return innerWidth;', width => width === 1440);
        await evaluate("await layoutTest.scenario('" + aircraft + "');");
        await click('#aircraft-panels-tab');
        await ready('[data-studio-start]');
        const setup = aircraft === 'pmdg-737' ? '[data-pmdg-sdk-setup]' : '#aircraft-mobiflight-notice';
        assert(await evaluate(`const {specific} = layoutTest;
          const top = () => document.querySelector('[data-studio-start]').getBoundingClientRect().top;
          const before = top();
          if (specific.templateId === 'fenix-a32x') {
            layoutTest.previousDependencies = specific.dependencies;
            specific.dependencies = {mobiflightEventModule:{required:true, connected:false, status:'missing'}};
            await layoutTest.settle();
          }
          return document.querySelector('${setup}')?.getClientRects().length === 0 && top() === before;`),
          aircraft + ' setup stays outside the panel layout');
        await click('#aircraft-cockpit-tab');
        assert(await evaluate(`return document.querySelector('${setup}').getClientRects().length > 0;`),
          aircraft + ' setup remains visible on Cockpit');
        if (aircraft === 'fenix-a320') await evaluate('layoutTest.specific.dependencies = layoutTest.previousDependencies;');
        await click('#aircraft-panels-tab');
        await copyDefaultPanel('[data-studio-start]');
        assert.equal(await evaluate('return document.querySelector("[data-panel-name]").value;'), 'Approach');
        await setInput('[data-panel-name]', 'Approach');
        const tile = '[data-instrument="' + heading + '"]';
        await ready(tile);
        await click(tile);
        await click('[data-tile-face="simple"]');
        await click('[data-tile-size="2x1"]');
        await click('[data-design-screen="phone"]');
        assert.equal(await evaluate('return layoutTest.panels.editing;'),true);
        await parkPage();
        assert.equal(await evaluate('return document.querySelector("[data-panel-name]").value;'),'Approach',
          'suspension preserves an unsaved layout');
        assert(await evaluate(`return document.querySelector('${tile}').ariaPressed==='true';`), 'the phone layout keeps the selected instrument');
        await click('[data-tile-face="auto"]');
        await click('[data-design-screen="tablet"]');
        assert(await evaluate(`return document.querySelector('${tile}').ariaPressed==='true';`), 'the tablet layout keeps the selected instrument');
        await click('[data-tile-size="2x2"]');
        if (aircraft === 'fenix-a320') {
          await click('[data-instrument="surfaces.gear.set"]');
          await click('[data-tile-hold]');
        }
        await capture('studio-edit-' + aircraft + '.png');
        await click('[data-panel-save]');
        await showLivePanels();
        assert.equal(await evaluate('return layoutTest.panels.selected.layout.items[1].face;'),'auto');
        assert.equal((await writes()).length,aircraft==='pmdg-737'?1:2,'editing visual layouts never executes controls');
        await checkDesktopPanels();
        await checkPanelFeedback('Desktop grid');
        await click('#aircraft-cockpit-tab');
        assert.equal(await evaluate("return layoutTest.panels.showPanel('Approach');"), '');
        await ready(tile);
        assert.equal(await evaluate("return document.querySelector('#aircraft-panels-tab').getAttribute('aria-selected');"),'true');
        if (aircraft === 'fenix-a320') {
          const file = { format:'flightfabric.panel', version:1, profileKey:'bundled/msfs/pmdg-737',
            name:'Approach', commandIds:['flightGuidance.heading.set','example.unavailable'] };
          const pickPanel = (name, text, checkBeforeRead = false) => evaluate(`
            const input=document.querySelector('.custom-panels input[type=file]'), data=new DataTransfer();
            const dataPart = ${Buffer.isBuffer(text) ? 'new Uint8Array(' + JSON.stringify([...text]) + ')' : JSON.stringify(text)};
            data.items.add(new File([dataPart],${JSON.stringify(name)},{type:'application/json'}));
            input.files=data.files;
            let read=false;
            if (${checkBeforeRead}) input.files[0].arrayBuffer=async()=>{read=true;return new ArrayBuffer(0)};
            input.dispatchEvent(new Event('change',{bubbles:true}));
            await layoutTest.settle();
            return read;`);
          const text = JSON.stringify(file);
          await openPanelChoices();
          for (const [name, bytes] of [['panel.txt',0],['panel.json.txt',0],['panel.json',65537]]) {
            assert.equal(await pickPanel(name, text.padEnd(bytes), true), false, 'reject before reading ' + name);
            assert(await evaluate(`return !!document.querySelector('.custom-panels dialog[open] .panel-alert')
              && !document.querySelector('[data-panel-editor]');`));
          }
          for (const invalid of [text.replace('{','{"name":"Other",'), Buffer.from(text.replace('Approach','Caf\u00e9'),'latin1')]) {
            await pickPanel('panel.json', invalid);
            await ready('.custom-panels .panel-alert');
            assert.equal(await evaluate('return !!document.querySelector("[data-panel-editor]");'),false);
          }
          await pickPanel('panel.JSON', text.padEnd(65536));
          await ready('[data-panel-cancel]');
          assert.match(await evaluate("return document.querySelector('.panel-editor .panel-alert').textContent;"),
            /Different aircraft.*Unavailable controls: 1/);
          assert.equal(await evaluate("return document.querySelector('[data-panel-name]').value;"), 'Approach 2');
          await click('[data-panel-cancel]');
          await ready(tile);
          assert.equal((await writes()).length,2,'spoken navigation and import never dispatch aircraft commands');
          // A cloud-backed file can finish reading after a different panel was chosen.
          for (const fail of [true, false]) {
            await evaluate(`const input=document.querySelector('.custom-panels input[type=file]'), data=new DataTransfer();
              data.items.add(new File(['pending'],'layout.json',{type:'application/json'}));
              input.files=data.files;
              input.files[0].arrayBuffer=()=>new Promise((resolve,reject)=>{layoutTest.finishImport=()=>${fail}
                ? reject(new Error('read failed'))
                : resolve(new TextEncoder().encode(JSON.stringify({format:'flightfabric.panel',version:1,profileKey:layoutTest.panels.profileKey,
                  name:'Imported',commandIds:['flightGuidance.heading.set']})).buffer);});
              input.dispatchEvent(new Event('change',{bubbles:true}));`);
            await click('.panel-strip [data-saved-panel]:not([data-panel-selected])');
            const result = await evaluate(`layoutTest.finishImport();await layoutTest.settle();await layoutTest.settle();
              return { draft:!!document.querySelector('[data-panel-editor]'), error:!!document.querySelector('.custom-panels .panel-alert') };`);
            assert.deepEqual(result,{draft:false,error:false},'a late file read cannot disturb the new selection');
            assert.equal(await evaluate("return layoutTest.panels.selected.name;"), 'My panel');
            await click('.panel-strip [data-saved-panel]:not([data-panel-selected])');
            await ready(tile);
          }
          const previous = await evaluate('return layoutTest.panels.selected.id;');
          const name = '<b>Caf\u00e9/COM</b>';
          await pickPanel('copy.json', JSON.stringify({ ...file, name, id:previous, target:270 }));
          await ready('[data-panel-save]');
          await click('[data-panel-save]');
          await ready('[data-panel-command="example.unavailable"]');
          await click('[data-panel-manage]');
          const copy = await evaluate(`
            const title=document.querySelector('[data-panel-selected]');
            const missing=document.querySelector('[data-panel-command="example.unavailable"]');
            const original=HTMLAnchorElement.prototype.click;
            let filename;
            try {
              HTMLAnchorElement.prototype.click=function(){filename=this.download};
              document.querySelector('[data-panel-export]').click();
            } finally { HTMLAnchorElement.prototype.click=original; }
            const panel=JSON.parse(JSON.stringify(layoutTest.panels.selected));
            return {panel, title:title.textContent, markup:!!title.querySelector('b'),
              unavailable:missing.textContent.includes('Unavailable') && !missing.querySelector('button,input'), filename};`);
          assert.notEqual(copy.panel.id,previous);
          assert.deepEqual(copy,{panel:{id:copy.panel.id,name,commandIds:file.commandIds}, title:name, markup:false,
            unavailable:true, filename:'FlightFabric--b-Caf\u00e9-COM--b-.json'});
          assert(!await evaluate("return !!document.querySelector('.panel-toolbar dialog[open]');"), 'export closes the options');
          const equivalent = name.normalize('NFD');
          await pickPanel('copy.json', JSON.stringify({ ...file, name:equivalent }));
          await ready('[data-panel-save]');
          assert.equal(await evaluate("return document.querySelector('[data-panel-name]').value;"), equivalent + ' 2');
          await setInput('[data-panel-name]', equivalent.toUpperCase());
          assert(await evaluate("return document.querySelector('[data-panel-save]').disabled;"),
            'a manually entered equivalent name cannot overwrite another panel');
          await click('[data-panel-cancel]');
          await click('dialog[open] [data-panel-keep-editing]');
          assert.equal(await evaluate("return document.querySelector('[data-panel-name]').value;"), equivalent.toUpperCase(),
            'cancelling an edited import preserves the draft until explicitly discarded');
          await click('[data-panel-cancel]');
          await click('dialog[open] [data-panel-discard]');
          assert.equal((await writes()).length,2,'saving and exporting an imported copy never sends a command');
          await evaluate(`layoutTest.panels.select(${JSON.stringify(previous)});await layoutTest.settle();`);
          await showLivePanels();
          await ready(tile);
        }
        const readings = aircraft === 'fenix-a320'
          ? { 'flightGuidance.headingDeg':245, 'flightGuidance.altitudeFt':3000, 'flightGuidance.speedValue':180,
            'flightGuidance.trkFpaMode':false, 'flightGuidance.machMode':false, 'flightGuidance.headingManaged':false,
            'flightGuidance.headingDashes':false, 'flightGuidance.speedDashes':false,
            'flightGuidance.ap1':true, 'controls.flapsHandle':'1','lights.landingLeftMode':'on', 'lights.landingRightMode':'off' }
          : { 'mcp.headingDeg':245, 'mcp.speed':180, 'mcp.altitudeFt':3000 };
        for (const width of [1440,390,320]) {
          win.setContentSize(width,width===1440?960:844);
          await evaluate('layoutTest.setAircraftValues(' + JSON.stringify(readings) + ');await layoutTest.settle();');
          await wait(150);
          await evaluate('document.querySelector(".panel-canvas").scrollIntoView({block:"center",behavior:"instant"});');
          assert.equal(await evaluate('return innerWidth;'),width, 'the renderer uses the requested screen width');
          await capture('studio-' + aircraft + '-' + width + '.png');
          assert(await evaluate(`return document.querySelector('${tile} .read').ariaLabel.includes('245')
            && document.getElementById('vue-main-root').scrollWidth<=innerWidth;`), 'current heading and no horizontal overflow at '+width);
          assert.equal(await evaluate(`return !!document.querySelector('${tile} .modebar');`),aircraft==='fenix-a320');
        }
        if (aircraft === 'pmdg-737') {
          // A mixed Approach grid has two-row levers as well as single-row
          // buttons. Its outer box alone doesn't establish that it fits.
          await showLivePanels('aircraft-control');
          await click('[data-panel-full]');
          const beforeRotation = await writes();
          for (const [width,height] of [[844,326],[390,698],[778,338],[844,390]]) {
            win.setContentSize(width,height);
            if (height < 350) {
              await ready('.panel-canvas.tablet');
              await checkScrollingGrid('Approach at '+width+'x'+height);
              continue;
            }
            assert(await settled(`const c=document.querySelector('.panel-canvas[data-fit="auto"]');
              if(innerWidth!==${width} || !c?.classList.contains('${width>height?'tablet':'phone'}')) return false;
              const frame=c.getBoundingClientRect(), g=c.querySelector('.layout-grid');
              const rows=[...g.querySelectorAll('[data-instrument]')].map(t=>t.getBoundingClientRect());
              const bottom=Math.max(...rows.map(r=>r.bottom));
              return rows.every(r=>r.left>=frame.left-1 && r.right<=frame.right+1 && r.top>=frame.top-1)
                && bottom<=frame.bottom+1 && bottom>=frame.bottom-0.12*frame.height
                && [...g.querySelectorAll('.face button')].filter(b=>b.checkVisibility()).every(b=>{
                  const r=b.getBoundingClientRect();
                  return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                });`, Boolean), 'mixed panel fits without scrolling at '+width+'x'+height);
          }
          assert.deepEqual(await writes(),beforeRotation,'scrolling and rotating the Approach panel send no commands');
          await click('[data-panel-close]');
          win.setContentSize(320,844);
          await ready('.panel-canvas.phone');
        }
        if (aircraft === 'fenix-a320') {
          const rail = '[data-instrument="surfaces.flaps.set"] .flaprail';
          const travel = await evaluate(`return document.querySelector('${rail} .groove').getBoundingClientRect().width / 4;`);
          await swipe(rail,travel,0,{hold:220,cancel:true});
          await swipe(rail+' .flapPull',travel,1,{returnToStart:true});
          await swipe(rail+' .flapPull',3,-30);
          await click('.flapValue');
          assert.equal(await evaluate(`return document.querySelector('dialog[open] [aria-pressed=true]')?.textContent;`), '1',
            'the flap readout still opens the precision picker');
          await capture('panel-flaps-320.png');
          await checkDialogFeedback();
          await escape();
          assert.equal(await evaluate("return document.querySelector('.flapValue').textContent;"),'1',
            'cancelling leaves the actual position on the panel');
          assert.equal((await writes()).length,2,'previewing a flap position sends no command');
          await swipe(rail+' .flapPull',travel*2,2,{during:async()=>{
            assert.equal((await writes()).length,2,'an immediate flap drag only previews until release');
          }});
          assert.equal((await writes()).length,3,'releasing a new flap position writes once');
          assert.equal(await evaluate('return layoutTest.lastCommandShowsToast;'), false, 'grid commands omit bottom toasts');
          assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'surfaces.flaps.set',input:{value:'3'}});
          const gear = '[data-instrument="surfaces.gear.set"] .matte';
          await swipe(gear,0,0);
          await swipe(gear,0,0,{hold:700,cancel:true});
          assert.equal((await writes()).length,3,'a tap or interrupted hold cannot change protected gear');
          await swipe(gear,0,0,{hold:700,during:async () => {
            assert.equal((await writes()).length,3,'wait for release even after engaging');
          }});
          assert.equal((await writes()).length,4,'a protected press sends once on release');
          assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'surfaces.gear.set',input:{value:'up'}});
          const spaceKey = type => win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
            {type,windowsVirtualKeyCode:32,code:'Space',key:' '});
          await evaluate(`document.querySelector('${gear}:last-child').focus();`);
          await spaceKey('keyDown');
          await spaceKey('keyUp');
          assert.equal((await writes()).length,4,'brief keyboard activation is protected too');
          await spaceKey('keyDown');
          await wait(700);
          await spaceKey('keyUp');
          assert.equal((await writes()).length,5,'a held keyboard action fires only once');
          assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'surfaces.gear.set',input:{value:'down'}});
          const lever = '[data-instrument="surfaces.gear.set"] .lever';
          const lights = '[data-instrument="lights.landing.set"] .lever';
          // On a narrow phone Landing lights wraps, Spoilers stays on one line
          // and only the landing lights have a Mixed indication.
          const switchShape = id => evaluate(`
            const face=document.querySelector('[data-instrument="${id}"] .face');
            const pivot=face.querySelector('.pivot').getBoundingClientRect();
            return [pivot.top-face.getBoundingClientRect().top,pivot.width,pivot.height].map(Math.round);`);
          assert(await evaluate(`return document.querySelector('${lights}').disabled;`),'mixed lights have no opposite position');
          const spoilers = await switchShape('surfaces.spoilersArmed.set');
          assert.deepEqual(await switchShape('lights.landing.set'),spoilers,'neighbouring switches line up despite their labels');
          await evaluate("layoutTest.setAircraftValues({'lights.landingRightMode':'on'});await layoutTest.settle();");
          assert.deepEqual(await switchShape('lights.landing.set'),spoilers,'clearing Mixed leaves the switch in place');
          await swipe(lights,0,0);
          assert.deepEqual((await writes()).slice(5),[{type:'canonical',commandId:'lights.landing.set',input:{value:false}}],
            'the centre of a known switch selects its opposite position once');
          await evaluate("layoutTest.flight.setFlightState('live');await layoutTest.settle();");
          await wait(20);
          const showGear = state => evaluate(`layoutTest.flight.updateGear({gearState:'${state}'});await layoutTest.settle();`);
          const gearShape = () => evaluate(`
            const slot=document.querySelector('${lever} .gearSlot');
            const handle=slot.querySelector('i').getBoundingClientRect();
            return [slot.getBoundingClientRect().height,handle.width,handle.height];`);
          await showGear('TRANSIT');
          assert(await evaluate(`return document.querySelector('${lever}').disabled;`),'in-transit gear cannot be toggled');
          const dimensions = await gearShape();
          await showGear('UP');
          assert.deepEqual(await gearShape(),dimensions,'the transit indication does not resize the gear handle');
          await swipe(lever,0,0);
          await swipe(lever,0,0,{hold:700,during:()=>showGear('TRANSIT')});
          assert.equal((await writes()).length,6,'a tap or changing indication cannot bypass the gear hold');
          await showGear('UP');
          await swipe(lever+' .gearSlot i',0,0,{hold:700,during:async()=>{
            assert.deepEqual(await gearShape(),dimensions,'pressing the gear handle does not shrink its slot or grip');
          }});
          assert.deepEqual((await writes()).slice(6),[{type:'canonical',commandId:'surfaces.gear.set',input:{value:'down'}}],
            'the gear handle honours hold protection and sends once');
          await evaluate("layoutTest.flight.setFlightState('connecting');");
        }
        await click(tile + ' .read');
        assert(await evaluate(`const field=document.querySelector('dialog[open] input');
          return field===document.activeElement && field.selectionStart===0 && field.selectionEnd===field.value.length;`),
          'tapping the readout selects the number for precise entry');
        await checkTargetAboveKeyboard();
        if (aircraft === 'pmdg-737') {
          await setInput(tile + ' dialog input','265');
          const updateLayout = changed => evaluate(`const store=layoutTest.panels;
            const {profileKey,profileRevision,revision,selected}=store;
            const panels=JSON.parse(JSON.stringify(store.savedPanels));
            const active=panels.find(panel=>panel.id===selected.id);
            if (${changed}) {
              const [speed,dial]=active.layout.items;
              [speed.phone,dial.phone]=[dial.phone,speed.phone];
            } else panels.push({id:'new-panel',name:'Runway',commandIds:['lights.landing.set']});
            store.receive({profileKey,profileRevision,revision:revision+1,panels});
            await layoutTest.settle();
            return document.querySelector('dialog[open] input')?.value || '';`);
          assert.equal(await updateLayout(false),'265','an unrelated panel update keeps the open target');
          const retained = await evaluate(`const store=layoutTest.controls, catalogue=store.aircraftCommandCatalogue;
            store.applyControlCapabilities({aircraftCommands:{...catalogue,commands:Object.values(catalogue.commands)
              .filter(command=>command.id!=='lights.taxi.set')}});
            await layoutTest.settle();
            return document.querySelector('dialog[open] input')?.value;`);
          assert.equal(retained,'265','an unrelated capability refresh preserves the staged target');
          assert(await interruptHeading());
          assert.equal(await evaluate("return !!document.querySelector('dialog[open]');"), false,
            'an interrupted command closes its target even if that command is restored');
          await click(tile + ' .read');
          await setInput(tile + ' dialog input','265');
          await parkPage();
          assert.equal(await evaluate("return !!document.querySelector('dialog[open]');"), false,
            'a parked instrument must drop its unsent target');
          await click(tile + ' .read');
          await setInput(tile + ' dialog input','265');
          assert.equal(await updateLayout(true),'','moving the dial retires its open target');
          assert.equal((await writes()).length,1,'neither update submits the target');
          await click(tile + ' .read');
        }
        await setInput(tile + ' dialog input','270');
        await click(tile + ' dialog button[type="submit"]');
        assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:heading,input:{value:270}});
        assert(await evaluate(`layoutTest.specific.receivedAt-=4000;await layoutTest.settle();
          return document.querySelector('${tile} .read').ariaLabel.includes('unknown');`),
          'delivery alone cannot light an expired display');
      }
      const adjusted = [];
      const originalWrites = (await writes()).length;
      for (const [aircraft, command, checks] of [
        ['pmdg-737','surveillance.squawk.set',[['0042','Raise'],['1200','Lower'],['0000','Lower'],['7777','Raise']]],
        ['fbw-a32nx','radios.com1.setStandby',[['118.015','Raise'],['118.025','Lower'],['118.000','Lower'],['136.990','Raise']]],
      ]) {
        await evaluate("await layoutTest.scenario('" + aircraft + "');");
        await click('#aircraft-panels-tab');
        await openPanelChoices();
        await click('[data-panel-blank]');
        await click('[data-panel-add="' + command + '"]');
        await click('[data-panel-save]');
        await showLivePanels();
        const tile = '[data-instrument="' + command + '"]';
        if (command === 'radios.com1.setStandby') {
          await evaluate(`layoutTest.setAircraftValues({'radios.com1.activeMhz':118.7, 'radios.com1.standbyMhz':124.85,
            'radios.com1.installed':true, 'radios.com1.status':0, 'radios.com1.spacingMode':1});await layoutTest.settle();`);
        }
        await click(tile + ' .read');
        for (const [entry, button] of checks) {
          await setInput(tile + ' dialog input',entry);
          await click(tile + ' dialog [aria-label="' + button + ' target"]');
          assert.equal(await evaluate(`return document.querySelector('${tile} dialog button[type="submit"]').disabled;`),
            false, command + ' remains valid when nudging ' + entry);
          adjusted.push(await evaluate(`return document.querySelector('${tile} dialog input').value;`));
        }
        if (command === 'radios.com1.setStandby') {
          await evaluate("layoutTest.setAircraftValues({'radios.com1.spacingMode':0});await layoutTest.settle();");
          await setInput(tile + ' dialog input','124.855');
          assert(await evaluate(`return document.querySelector('${tile} dialog button[type="submit"]').disabled;`));
          await setInput(tile + ' dialog input','124.850');
          await checkTargetAboveKeyboard();
          await checkDialogFeedback();
          await click(tile + ' dialog [aria-label="Raise target"]');
          assert.equal(await evaluate(`return document.querySelector('${tile} dialog input').value;`), '124.875');
        }
        await click(tile + ' dialog [aria-label="Close"]');
      }
      assert.deepEqual(adjusted, ['0043','1177','0000','7777','118.025','118.015','118','136.99'],
        'nudges preserve four digits and skip invalid squawks and COM channels');
      assert.equal((await writes()).length, originalWrites, 'nudging and dismissing a target never submits it');
      // The 737 starter is an ordinary editable panel. Exercise both screen
      // layouts using the bundled command catalogue and fresh cockpit fields.
      assert(await evaluate('return !!document.querySelector("[data-default-guidance-panel]");'), 'a saved grid leaves guidance available');
      await evaluate("await layoutTest.scenario('pmdg-737');");
      await click('#aircraft-panels-tab');
      await copyDefaultPanel('[data-default-guidance-panel]');
      assert.equal(await evaluate('return document.querySelector("[data-panel-name]").value;'), 'MCP');
      assert.equal(await evaluate('return document.querySelectorAll("[data-instrument]").length;'), 22);
      await click('[data-design-screen="phone"]');
      const mcpKey = id => '[data-instrument="flightGuidance.' + id + '"]';
      const fdLeft = mcpKey('flightDirectorCaptain.set'), fdRight = mcpKey('flightDirectorFirstOfficer.set');
      const atArm = mcpKey('autothrottleArm.set');
      await click(atArm);
      await click('.tile-tools-link');
      await capture('mcp-switch-inspector.png');
      assert(await evaluate(`return !document.querySelector('[data-tile-hold]') &&
        document.querySelector('.inspector').textContent.includes('Hold until Release');`), 'Studio explains the mandatory A/T ARM hold');
      await click(fdLeft);
      assert(await evaluate(`return !document.querySelector('[data-tile-hold]').disabled &&
        document.querySelector('[data-tile-hold]').ariaPressed === 'false';`), 'F/D protection stays optional');
      await click(mcpKey('lnav.engage'));
      assert.equal((await writes()).length, originalWrites, 'previewing a mode key never commands the aircraft');
      await click('[data-panel-save]');
      await showLivePanels('aircraft-control');
      await ready('.panel-toolbar [data-panel-full]');
      assert.equal((await panelIds()).length, 22);
      const mcpFields = {
        'mcp.courseCaptainDeg': 247, 'mcp.courseFirstOfficerDeg': 247, 'mcp.verticalSpeedFpm': -800,
        'mcp.speed': 180, 'mcp.speedWindowOpen': true, 'mcp.speedIsMach': false,
        'mcp.headingDeg': 245, 'mcp.altitudeFt': 3000, 'afds.cmdA': true, 'afds.cmdB': false,
        'afds.flightDirectorCaptain': true, 'afds.flightDirectorFirstOfficer': false, 'afds.autothrottleArm': true,
        'afds.lnav': false, 'afds.headingSelect': true, 'afds.speed': true, 'afds.verticalSpeed': true,
      };
      const reportMcp = fields => evaluate('layoutTest.setAircraftValues(' + JSON.stringify(fields) + ');await layoutTest.settle();');
      await reportMcp(mcpFields);
      const windowLabel = id => evaluate('return document.querySelector(' + JSON.stringify(mcpKey(id) + ' .read') + ').ariaLabel;');
      const modeLabel = id => evaluate('return document.querySelector(' + JSON.stringify(mcpKey(id) + ' .pad') + ').ariaLabel;');
      assert.match(await windowLabel('verticalSpeed.set'), /-800/);
      assert.match(await windowLabel('course.firstOfficer'), /247/);
      assert.match(await windowLabel('mach.set'), /unknown/);
      assert.match(await modeLabel('autopilot1.engage'), /, active/);
      await reportMcp({ 'mcp.speed': 0.78, 'mcp.speedIsMach': true });
      assert.match(await windowLabel('mach.set'), /0\.78/);
      assert.match(await windowLabel('speed.set'), /unknown/);
      await reportMcp({ 'mcp.speed': null });
      assert.match(await windowLabel('mach.set'), /unknown/);
      await reportMcp(mcpFields);
      await click('[data-panel-full]');
      const setLayout = async choice => {
        await click(handle);
        await click('[data-panel-layout-option="' + choice + '"]');
        await click('[aria-label="Close panel selector"]');
      };
      const setFit = async choice => {
        await click(handle);
        await click('[data-panel-fit-option="' + choice + '"]');
        await click('[aria-label="Close panel selector"]');
        await ready('.panel-canvas[data-fit="' + choice + '"]');
      };
      async function resizePhone(landscape) {
        const [width,height] = landscape ? [844,390] : [390,844];
        win.setContentSize(width,height);
        assert(await settled('return innerWidth===' + width + ' && innerHeight===' + height + ';',Boolean));
      }
      async function rotatePanel(panel) {
        const before = await writes();
        for (const fit of ['auto','comfort','exact']) {
          if (fit!=='auto') await setFit(fit);
          await checkPanelRotations(win, evaluate, { panel, fit });
        }
        await setFit('auto');
        // Turn a dial, rotate the viewport while the finger is down, then
        // release. A proposed value must never cross the orientation change.
        await resizePhone(false);
        await ready('.panel-canvas.phone');
        const knob = '[data-instrument="'+heading+'"]';
        await swipe(knob+' .rotor',0,-46,{hold:220,during:async () => {
          await ready(knob+' .turning');
          await resizePhone(true);
          await ready('.panel-canvas.tablet');
        }});
        assert(!await evaluate("return !!document.querySelector('.instrument.touching, dialog[open]');"),
          'rotating cancels the active turn without opening a dialog');
        assert.deepEqual(await writes(),before,'rotation and fit changes cannot send commands');
      }
      const checkTileSpacing = async () => {
        const overlap = await evaluate(`const tiles=[...document.querySelectorAll('.panel-canvas [data-instrument]')];
          for(const [index,tile] of tiles.entries()) {
            const a=tile.getBoundingClientRect();
            for(const other of tiles.slice(index+1)) {
              const b=other.getBoundingClientRect();
              if(a.left<b.right-1 && b.left<a.right-1 && a.top<b.bottom-1 && b.top<a.bottom-1)
                return [tile.dataset.instrument, other.dataset.instrument];
            }
          }
          return [];`);
        assert.deepEqual(overlap, [], 'each instrument occupies its own space, including push/pull buttons');
      };
      const fitsScreen = async label => {
        const fit = await settled(`const root=document.querySelector('.custom-panels.expanded'), canvas=root.querySelector('.panel-canvas');
          const view=canvas.getBoundingClientRect(), grid=canvas.querySelector('.layout-grid').getBoundingClientRect();
          return root.scrollHeight<=root.clientHeight && root.scrollWidth<=root.clientWidth &&
            grid.left>=view.left-1 && grid.right<=view.right+1 && grid.top>=view.top-1 && grid.bottom<=view.bottom+1 &&
            root.querySelector('.panel-result').getBoundingClientRect().bottom<=view.top+1 &&
            [...canvas.querySelectorAll('[data-instrument]')].every(tile=>{
              const r=tile.getBoundingClientRect();
              return r.top>=grid.top-1 && r.bottom<=grid.bottom+1 && r.left>=grid.left-1 && r.right<=grid.right+1;
            });`, Boolean);
        assert(fit,label);
        await checkGrip();
        await checkTileSpacing();
      };
      assert.equal(await evaluate("return document.querySelector('.panel-result').textContent.trim();"), '', 'idle panels leave room for controls');
      await rotatePanel('MCP');
      const swapDials = screen => evaluate(`const lib = layoutTest.panels;
        const {profileKey, profileRevision, revision, savedPanels, selected} = lib;
        const panels = JSON.parse(JSON.stringify(savedPanels));
        const panel = panels.find(p=>p.id===selected.id);
        const item = id => panel.layout.items[panel.commandIds.indexOf('flightGuidance.'+id+'.set')];
        const heading = item('heading'), speed = item('speed'), screen = '${screen}';
        [heading[screen],speed[screen]] = [speed[screen],heading[screen]];
        lib.receive({profileKey,profileRevision,revision:revision+1,panels});
        await layoutTest.settle();
        if (lib.revision !== revision+1) throw new Error('Expected the paired device to receive the PC edit');`);
      for (const [width, height, size] of [[1024, 768, 'tablet'], [390, 844, 'phone'], [320, 720, 'phone']]) {
        win.setContentSize(width, height);
        await settled('return innerWidth;', current => current === width);
        await ready('.panel-canvas.' + size);
        await checkWidth(width);
        await checkGrip();
        await capture('mcp-' + width + '.png');
        if (width === 320) {
          // Auto fit now fits the MCP at 320x568. Leave room for the
          // browser bars so this test still exercises scroll restoration.
          win.setContentSize(320,480);
          await checkWidth(320);
          const scrollPosition = () => evaluate("return document.querySelector('.panel-canvas').scrollTop;");
          await evaluate("document.querySelector('.panel-canvas').scrollTop=100;");
          const position = await scrollPosition();
          assert(position > 0, 'a short phone can scroll the MCP');
          await togglePanelLock();
          assert.equal(await scrollPosition(),position,'locking keeps the same controls in view');
          await togglePanelLock();
          assert.equal(await scrollPosition(),position,'unlocking keeps the same controls in view');
          await parkPage();
          assert.equal(await scrollPosition(),position,'resuming the page keeps the same controls in view');
          await swapDials('tablet');
          assert.equal(await scrollPosition(),position,'a tablet-only edit keeps the phone scrolled to the same controls');
          win.setContentSize(width,height);
          await checkWidth(width);
        }
        if (width === 390) {
          await click(mcpKey('heading.set') + ' .read');
          await setInput('dialog[open] input','270');
          await swapDials('tablet');
          assert.equal(await evaluate("return document.querySelector('dialog[open] input')?.value;"),'270',
            'a tablet-only edit preserves the phone draft');
          await escape();
          // A PC edit can put Speed + under the finger between pressing Heading +
          // and the synthetic click following touchend. Swap back for the next gesture.
          await swipe(mcpKey('heading.set')+' [data-nudge="1"]',0,0,{hold:50,during:()=>swapDials('phone')});
          assert.equal((await writes()).length,originalWrites,'a PC edit during a touch cannot send either dial command');
          await swapDials('phone');
          assert(await evaluate(`const button=document.querySelector('${fdLeft} button');
            const label=button.querySelector('.switch-track span').getBoundingClientRect();
            return button.contains(document.elementFromPoint(label.left+label.width/2,label.top+label.height/2));`),
            'the grip leaves the captain flight director reading tappable');
          const knob = mcpKey('heading.set') + ' .rotor';
          const draftValue = () => evaluate("return document.querySelector('dialog[open] input')?.value;");
          await swipe(knob,0,0);
          await swipe(knob,2,-5);
          await swipe(knob,0,-5,{hold:220});
          await swipe(knob,20,-50,{hold:220,cancel:true});
          await swipe(knob,20,-50,{hold:220,returnToStart:true});
          await swipe(knob,20,-50,{hold:220,during:()=>evaluate("window.dispatchEvent(new Event('resize'));")});
          assert.equal(await draftValue(), undefined, 'taps and interrupted turns do not open a target');
          assert.equal((await writes()).length,originalWrites,'small movements, cancellation, return or resize never send');
          const panelHeight = () => evaluate("return document.querySelector('.panel-canvas').clientHeight;");
          const unlockedHeight = await panelHeight();
          await togglePanelLock();
          assert.equal(await panelHeight(),unlockedHeight,'the lock indicator reserves no footer space');
          await reportMcp({ 'mcp.headingDeg': 246 });
          assert.match(await windowLabel('heading.set'), /246/, 'readings stay live while locked');
          await swipe(knob,0,-50,{hold:220});
          await togglePanelLock();
          await reportMcp(mcpFields);
          assert.equal((await writes()).length,originalWrites,'locked dials cannot send');
          for (const drift of [-20,20]) {
            const before = (await writes()).length;
            // A thumb can start moving immediately, curve off the knob and
            // continue outside the tile. A slower deliberate turn also works.
            await swipe(knob, drift, -50, {hold:drift<0 ? 0 : 220, via:[[0,-10],[drift/4,-23],[drift/2,-38]], during:async () => {
              await ready(mcpKey('heading.set') + ' .read[aria-label*=" 250 "]');
              assert.equal((await writes()).length,before,'no command during the turn');
            }});
            assert.deepEqual((await writes()).slice(before),[{type:'canonical',commandId:heading,input:{value:250}}],
              'sideways thumb drift does not change a vertical turn, and release sends once');
            assert.equal(await draftValue(),undefined,'direct turns do not summon the editor');
            await click(mcpKey('heading.set')+' .read');
            await setInput('dialog[open] input','250');
            await swipe('dialog[open] [role=slider]',40,0);
            assert.equal(await draftValue(),'254','the wheel refines the draft without restarting from the live reading');
            await swipe('dialog[open] [role=slider]',-60,0,{cancel:true});
            assert.equal(await draftValue(),'254','a cancelled swipe restores the draft');
            await click('dialog[open] [aria-label="Raise target"]');
            assert.equal(await draftValue(),'255');
            if (drift < 0) await capture('mcp-adjust-390.png');
            assert(await evaluate(`const d=document.querySelector('dialog[open]');
              return d.querySelector('[role=slider]').ariaValueNow==='255' && !/Say |Target \\(|Step /.test(d.innerText);`),
              'the adjusted heading is announced without extra instructions in the dialog');
            await escape();
            assert.match(await windowLabel('heading.set'), /245/);
          }
          assert.equal((await writes()).length,originalWrites+2,'review and dismissal do not command the simulator');
          const increase = mcpKey('heading.set') + ' [data-nudge="1"]';
          await swipe(increase,0,0);
          assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:heading,input:{value:246}});
          await reportMcp({'mcp.headingDeg':246});
          await skipNextMove();
          await swipe(increase,-36,0,{hold:650});
          assert.equal((await writes()).length,originalWrites+3,'releasing away cancels a repeating nudge even without a move event');
          await swipe(increase,0,0,{hold:800,during:async () => {
            assert.equal((await writes()).length,originalWrites+3,'holding plus only previews the repeated steps');
          }});
          assert.equal((await writes()).length,originalWrites+4,'releasing plus sends the final value once');
          assert((await writes()).at(-1).input.value > 247,'long press moves more than one step');
          await reportMcp(mcpFields);
        }
      }
      const panelBounds = () => evaluate(`const root=document.querySelector('.custom-panels.expanded');
        const r=root.querySelector('.panel-canvas').getBoundingClientRect();
        return [Math.round(r.left),Math.round(root.clientWidth-r.right)];`);
      const margins = await panelBounds();
      assert(margins.every(n=>n>=0 && n<10),'the grip reserves no column beside the grid');
      await fitsScreen('Auto fit packs all 737 rows into a 320 × 720 screen');
      await setFit('comfort');
      assert(await evaluate("const c=document.querySelector('.panel-canvas');return c.scrollHeight>c.clientHeight;"),
        'Comfort retains the taller rows');
      // The last button in tab order (APP) sits above the lowest grid row.
      // At 720px it is still in view even though the grid scrolls.
      win.setContentSize(320,520);
      await settled('return innerHeight;', height=>height===520);
      await evaluate(`const first=document.querySelector('${handle}');
        first.focus();
        first.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));`);
      assert(await settled(`const c=document.querySelector('.immersive .panel-canvas');
        const last=document.activeElement, r=last.getBoundingClientRect();
        return c.contains(last) && c.scrollTop>0 && last.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));`, Boolean),
        'Shift+Tab from the panel handle reveals the last control in Comfort mode');
      assert(await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
        return document.activeElement===document.querySelector('${handle}');`),
        'Tab wraps back to the panel handle');
      win.setContentSize(320,720);
      await settled('return innerHeight;', height=>height===720);
      await setFit('auto');
      await fitsScreen('Auto fit restores the compact grid without rotating');
      await tap(await evaluate(`const r=document.querySelector('${handle}').getBoundingClientRect();
        return {x:innerWidth/2,y:r.bottom+1};`));
      assert(await evaluate("return !document.querySelector('dialog[open]');"),'the gap below the grip does not open the drawer');
      await swipe(handle,0,18);
      await swipe(handle,0,80,{cancel:true});
      await swipe(handle,0,80,{returnToStart:true});
      await swipe(handle,0,80,{during:()=>evaluate("window.dispatchEvent(new Event('resize'))")});
      await swipe(handle,75,10);
      assert(await evaluate("return !document.querySelector('dialog[open]');"),'a short or interrupted pull leaves the top drawer closed');
      await swipe(handle,5,90,{during:async () => {
        const bottom=await settled(`return document.querySelector('${drawerOpen} .drawer-body')?.getBoundingClientRect().bottom;`,
          current=>Math.abs(current-90)<3);
        assert(Math.abs(bottom-90)<3,'the top drawer follows the pull before release');
      }});
      await ready(drawerOpen);
      await capture('mcp-switcher-top-320.png');
      // Rotate with the drawer open. The settings must remain scrollable
      // without a tap going through to the aircraft.
      const beforeDrawer = await writes();
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:5 });
      win.setContentSize(720,320);
      await ready('.panel-canvas.tablet');
      for (const selector of ['[data-panel-pick][aria-current]', '[data-panel-layout-option="phone"]',
        '[data-panel-fit-option="exact"]','[data-panel-side="top"]','[data-panel-exit]']) {
        const reachable = await evaluate(`const el=document.querySelector('${drawerOpen} ${selector}');
          el.scrollIntoView({block:'center',behavior:'instant'});
          const r=el.getBoundingClientRect();
          return r.width>=44 && r.height>=44 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));`);
        assert(reachable,'drawer target after rotating a small phone: '+selector);
      }
      await capture('mcp-drawer-landscape.png');
      win.setContentSize(320,720);
      await ready('.panel-canvas.phone');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:false });
      assert.deepEqual(await writes(),beforeDrawer);
      await swipe(drawerOpen + ' .drawer-foot button',0,-80);
      assert(await backAtHandle(),'swiping up from the footer dismisses without exiting full screen');
      await click(handle);
      await click('[data-panel-side="left"]');
      await click('[aria-label="Close panel selector"]');
      await checkGrip();
      await swipe(handle,18,0);
      await swipe(handle,75,0,{cancel:true});
      await swipe(handle,85,0,{returnToStart:true});
      await swipe(handle,80,0,{during:()=>evaluate("window.dispatchEvent(new Event('resize'))")});
      await swipe(handle,10,75);
      assert(await evaluate("return !document.querySelector('dialog[open]');"),'short, interrupted and vertical gestures leave the drawer closed');
      await swipe(handle,90,5,{during:async () => {
        const width = await settled(`return document.querySelector('${drawerOpen} .drawer-body')?.getBoundingClientRect().right;`,
          current=>Math.abs(current-90)<3);
        assert(Math.abs(width-90)<3,'the drawer follows the grip before release');
      }});
      await ready(drawerOpen);
      const otherPanel = '[data-panel-pick]:not([aria-current])';
      await swipe(otherPanel,-72,0,{cancel:true});
      assert(await evaluate(`return !!document.querySelector('${drawerOpen}');`),'cancelled dismissal keeps the drawer open');
      await swipe(otherPanel,-72,0);
      assert(await backAtHandle(),'swiping a row toward the left edge dismisses without selecting it');
      assert.equal(await evaluate('return layoutTest.panels.selected.name;'),'MCP');
      await click(handle);
      await click('[data-panel-side="right"]');
      await checkWidth(320);
      await capture('mcp-switcher-320.png');
      await tap({x:12, y:360});
      assert(await backAtHandle(), 'tapping outside closes the drawer without touching a control');
      assert(await evaluate(`return document.querySelector('${handle}').getBoundingClientRect().right >= innerWidth - 10;`));
      await checkGrip();
      assert.deepEqual(await panelBounds(),margins,'moving the grip does not move the panel');
      await swipe(handle,-85,0);
      await ready(drawerOpen);
      await swipe(drawerOpen + ' [data-panel-lock]',70,0);
      assert(await backAtHandle(),'right-edge dismissal stays on the panel');
      assert(!await evaluate('return layoutTest.panels.controlsLocked;'),'swiping across Lock never activates it');
      await click(handle);
      await click('[data-panel-side="top"]');
      await escape();
      assert(await backAtHandle(), 'Escape closes only the drawer');
      await setLayout('tablet');
      await ready('.panel-canvas.tablet');
      await checkWidth(320);
      assert(await evaluate(`const grid=document.querySelector('.panel-canvas.tablet');
        return grid.scrollWidth > grid.clientWidth && [...grid.querySelectorAll('button')]
          .filter(b => b.checkVisibility()).every(b => b.getBoundingClientRect().width >= 44);`),
        'a six-column layout on a narrow phone pans within its grid without shrinking touch targets');
      await capture('mcp-locked-tablet-320.png');
      await setFit('exact');
      await fitsScreen('Fit exactly handles a wide tablet grid forced onto a phone');
      assert(await evaluate("const c=document.querySelector('.panel-canvas');return c.scrollWidth<=c.clientWidth;"),
        'no sideways scrollbar remains under a scaled tablet grid');
      await swipe(mcpKey('heading.set')+' .read',0,0);
      await ready('dialog[open] input');
      assert(await evaluate("return document.querySelector('dialog[open] [type=submit]').getBoundingClientRect().height>=44;"),
        'precise entry remains full size inside an exactly fitted panel');
      await escape();
      await setFit('auto');
      await click(handle);
      await click('[data-panel-exit]');
      async function switchGridStyle() {
        await click('[data-panel-full]');
        await click(handle);
        await click('[data-panel-style][aria-pressed="false"]');
        await click('[aria-label="Close panel selector"]');
      }
      await switchGridStyle();
      await ready('.panel-canvas.simple');
      const nudges = mcpKey('heading.set') + ' .nudge';
      const sizes = await evaluate(`return [...document.querySelectorAll('${nudges}')].map(button => button.offsetWidth);`);
      assert(sizes.length === 2 && sizes.every(width => width >= 44), 'Simple heading steps need full touch targets at 320px: ' + sizes);
      await capture('mcp-simple-tablet-320.png');
      await click(handle);
      await click('[data-panel-exit]');
      await switchGridStyle();
      await setLayout('phone');
      win.setContentSize(1024, 768);
      await settled('return innerWidth;', current => current === 1024);
      await checkWidth(1024);
      assert(await evaluate('return !!document.querySelector(".panel-canvas.phone");'), 'locked layout survives rotation');
      await setLayout('auto');
      await ready('.panel-canvas.tablet');
      await click(mcpKey('heading.set') + ' .read');
      await ready('dialog[open] input');
      await escape();
      assert(await evaluate(`return !document.querySelector('dialog[open]') && !!document.querySelector('${handle}');`),
        'Escape in a dial keeps the viewer in full screen');
      assert.equal((await writes()).length, originalWrites+4, 'layout changes never write to the simulator');
      const switchState = tile => evaluate(`const b = document.querySelector('${tile} button');
        return [b.ariaPressed, b.disabled, b.ariaBusy];`);
      const switchWrites = (await writes()).length;
      await click(fdRight + ' button');
      assert.deepEqual((await writes()).slice(switchWrites), [
        { type: 'canonical', commandId: 'flightGuidance.flightDirectorFirstOfficer.set', input: { value: true } },
      ], 'one click on the tablet lever requests the opposite observed position');
      assert.deepEqual(await switchState(fdRight), ['false',false,'false'], 'delivery alone cannot move the lever');
      await reportMcp({ 'afds.flightDirectorFirstOfficer': true });
      assert.deepEqual(await switchState(fdRight), ['true',false,'false']);
      win.setContentSize(390,844);
      await ready('.panel-canvas.phone');
      const beforeAdjust = await writes();
      const currentHeading = mcpKey('heading.set')+' .read';
      const headingBounds = () => evaluate(`const r=document.querySelector('${currentHeading}').getBoundingClientRect();
        return [r.left,r.top,r.width,r.height].map(Math.round);`);
      const beforeKeyboard = await headingBounds();
      await swipe(currentHeading,0,0);
      await ready('dialog[open] input');
      assert(await evaluate(`const field=document.querySelector('dialog[open] input');
        return document.activeElement===field && getComputedStyle(field).outlineStyle==='none';`),
        'tapping the digits keeps editing focus without a persistent ring');
      // A keyboard can pan the visible area, or reduce the whole viewport
      // until a portrait phone is wider than the remaining page height.
      await evaluate(`const style=document.querySelector('.immersive').style;
        style.setProperty('--ff-visual-viewport-offset-top','32px');
        style.setProperty('--ff-visual-viewport-height','360px');
        style.setProperty('--ff-keyboard-inset',(innerHeight-392)+'px');`);
      const [x,y,w,h] = beforeKeyboard;
      assert.deepEqual(await headingBounds(), [x,y+32,w,h], 'the panel follows the visible top behind the dialog');
      assert.equal(await evaluate("return document.querySelector('.immersive').getBoundingClientRect().top;"), 0,
        'a panned keyboard keeps the page covered above the panel');
      await evaluate(`const style=document.querySelector('.immersive').style;
        for (const key of ['visual-viewport-offset-top','visual-viewport-height','keyboard-inset']) style.removeProperty('--ff-'+key);`);
      win.setContentSize(390,360);
      await settled('return innerHeight;', height=>height===360);
      await capture('mcp-keyboard-390.png');
      assert.deepEqual(await headingBounds(), beforeKeyboard, 'the keyboard cannot trigger landscape scaling');
      await resizePhone(false);
      for (const type of ['keyDown','keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type, windowsVirtualKeyCode:9, code:'Tab', key:'Tab' });
      assert(await settled(`const next=document.activeElement;
        return next.matches('dialog[open] button') && getComputedStyle(next).outlineStyle!=='none';`, Boolean),
        'Tab after touch moves focus to a visibly marked dialog control');
      await setInput('dialog[open] input','275');
      await resizePhone(true);
      await ready('.panel-canvas.tablet');
      await capture('mcp-adjust-landscape.png');
      assert.equal(await evaluate("return document.querySelector('dialog[open] input')?.value;"),'275',
        'rotation preserves an unsent heading');
      await swipe('dialog[open] [aria-label="Raise target"]',0,0);
      await resizePhone(false);
      await ready('.panel-canvas.phone');
      assert.equal(await evaluate("return document.querySelector('dialog[open] input')?.value;"),'276');
      await escape();
      assert.deepEqual(await writes(),beforeAdjust,'rotating and closing a precise target cannot submit it');
      for (const id of ['course.captain','course.firstOfficer','mach.set']) {
        if (id === 'mach.set') {
          assert(await evaluate(`return document.querySelector('${mcpKey(id)} .read').disabled;`), 'IAS cannot stage a Mach target');
          await reportMcp({ 'mcp.speed':0.78 });
        }
        await swipe(mcpKey(id) + ' .read',0,0);
        await ready(mcpKey(id) + ' dialog[open] input');
        await escape();
      }
      await reportMcp({ 'mcp.speed':180 });
      await swipe(fdLeft + ' button',0,0);
      await evaluate(`layoutTest.controls.setCommandPending('aircraft-command:flightGuidance.flightDirectorCaptain.set');
        await layoutTest.settle();`);
      assert.deepEqual(await switchState(fdLeft), ['true',true,'true'], 'pending keeps the previous reading');
      assert.deepEqual(await switchState(fdRight), ['true',true,'false'], 'only the requested switch is marked pending');
      await swipe(fdLeft + ' button',0,0);
      await capture('mcp-pending-390.png');
      const gridBounds = () => evaluate("return document.querySelector('.panel-canvas .layout-grid').getBoundingClientRect().toJSON();");
      const pendingBounds = await gridBounds();
      await evaluate(`layoutTest.controls.resetPendingCommands();
        layoutTest.controls.setFeedback({status:'failed', actionText:'Control busy. Command not sent.',
          commandKey:'aircraft-command:flightGuidance.flightDirectorCaptain.set'});
        await layoutTest.settle();`);
      assert(await evaluate(`const result=document.querySelector('.panel-result');
        return result.textContent.trim()==='Control busy. Command not sent.' && result.offsetHeight===0;`),
        'the phone announces a rejection without adding a row above the controls');
      assert.deepEqual(await gridBounds(),pendingBounds,'a failed command must not move or resize the phone grid');
      await evaluate("layoutTest.controls.setFeedback({status:'unconfirmed',actionText:'Selection not confirmed.'}); await layoutTest.settle();");
      assert.deepEqual(await gridBounds(),pendingBounds,'an unconfirmed command must not move or resize the phone grid');
      assert.equal(await evaluate(`return document.querySelector('${fdLeft}').classList.contains('flash');`), false,
        'a rejected command does not highlight the switch as sent');
      assert.deepEqual(await switchState(fdLeft), ['true',false,'false'], 'a rejection leaves the observed position unchanged');
      await evaluate("layoutTest.controls.resetFeedback();");
      await reportMcp({ 'afds.flightDirectorCaptain': false });
      assert.deepEqual(await switchState(fdLeft), ['false',false,'false']);
      const armButton = atArm + ' button';
      await swipe(armButton,0,0);
      await swipe(armButton,15,0,{hold:700});
      await skipNextMove();
      await swipe(armButton,36,0,{hold:700});
      assert.equal((await writes()).length,switchWrites+2,'releasing away never activates a protected switch even without a move event');
      await swipe(armButton,0,0,{hold:700,cancel:true});
      await swipe(armButton,0,0,{hold:700,during:()=>reportMcp({'afds.autothrottleArm':false})});
      await reportMcp({'afds.autothrottleArm':true});
      await swipe(armButton,0,0,{hold:700,during:async () => {
        assert.equal((await writes()).length,switchWrites+2,'a tap, cancellation or changed reading cannot activate A/T ARM');
        await capture('mcp-release-390.png');
      }});
      assert.deepEqual((await writes()).slice(switchWrites+1), [
        { type: 'canonical', commandId: 'flightGuidance.flightDirectorCaptain.set', input: { value: false } },
        { type: 'canonical', commandId: 'flightGuidance.autothrottleArm.set', input: { value: false } },
      ], 'a phone tap and a completed hold each send one specific target');
      assert(await evaluate("return !document.querySelector('dialog[open]');"),'switches stay on the panel');
      await reportMcp({'afds.flightDirectorCaptain':null,'afds.autothrottleArm':null});
      for (const tile of [fdLeft, atArm]) assert.deepEqual(await switchState(tile), [null,true,'false']);
      await swipe(fdLeft + ' button',0,0);
      await swipe(armButton,0,0,{hold:700});
      assert.equal((await writes()).length,switchWrites+3,'no inverse can be issued from an unknown position');
      await reportMcp(mcpFields);
      win.setContentSize(1024,768);
      await ready('.panel-canvas.tablet');
      await click(mcpKey('lnav.engage') + ' .pad');
      assert.deepEqual((await writes()).at(-1), { type: 'canonical', commandId: 'flightGuidance.lnav.engage', input: {} });
      assert.match(await modeLabel('lnav.engage'), /, inactive/, 'dispatch alone cannot illuminate LNAV');
      await reportMcp({ 'afds.lnav': true, 'afds.headingSelect': false });
      assert.match(await modeLabel('lnav.engage'), /, active/);
      assert.match(await modeLabel('headingSelect.engage'), /, inactive/);
      // Dispatch, a correlated result, and a fresh cockpit observation are
      // separate events. Keep the original recorder for other panel checks.
      const deferReplies = () => evaluate(`const {controls}=layoutTest;
        const record=controls._onControlCommand;
        layoutTest.restoreCommands=()=>controls.bindCommandAction(record);
        controls.bindCommandAction((command, {onResult})=>{
          if (!controls.setCommandPending(command)) return false;
          layoutTest.reply=ok=>{controls.clearCommandPending(command); onResult?.({ok});};
          return record(command);
        });`);
      const reply = ok => evaluate('layoutTest.reply(' + ok + ');await layoutTest.settle();');
      const targetVisible = id => evaluate(`return !!document.querySelector('${mcpKey(id)} .face.turning');`);
      await deferReplies();
      const headingNudge = direction => mcpKey('heading.set') + ' [data-nudge="' + direction + '"]';
      const initialTaps = (await writes()).length;
      await swipe(headingNudge(1),0,0);
      await reply(true);
      assert(await targetVisible('heading.set'), 'first tap awaits an observation before the retry');
      await click(mcpKey('heading.set') + ' .read');
      await click('dialog[open] button[type="submit"]');
      await reply(false);
      assert(!await targetVisible('heading.set'), 'resubmitting the same target transfers ownership to the new result');
      await swipe(headingNudge(1),0,0);
      // Expire the previous preview precisely between touchstart and touchend.
      await evaluate(`const original=window.setTimeout;
        try {
          window.setTimeout=(fn,ms,...args)=>{
            if (ms!==1500) return original(fn,ms,...args);
            layoutTest.expireTarget=()=>fn(...args);
            return -1;
          };
          layoutTest.reply(true);
        } finally { window.setTimeout=original; }
        await layoutTest.settle();`);
      await swipe(headingNudge(-1),0,0,{during:()=>evaluate('layoutTest.expireTarget();')});
      await reply(true);
      assert.deepEqual((await writes()).slice(initialTaps).map(cmd=>cmd.input.value),[246,246,246,245],
        'each tap writes once from the heading visible when the finger landed');
      await reportMcp({ 'mcp.headingDeg':246 });
      assert.match(await windowLabel('heading.set'), /245/, 'an earlier turn arriving after expiry cannot replace the reversal');
      await reportMcp({ 'mcp.headingDeg':245 });
      assert(!await targetVisible('heading.set'), 'the reversal clears on matching telemetry');
      await evaluate('layoutTest.restoreCommands();');
      assert(await evaluate(`layoutTest.specific.receivedAt -= 4000;await layoutTest.settle();
        return document.querySelector('${mcpKey('lnav.engage')} .pad').ariaLabel.includes('state unknown')
          && document.querySelector('${armButton}').disabled && document.querySelector('${fdRight} button').ariaPressed === null;`),
        'expired readings disable the switches and clear the indicated positions');
      await click(handle);
      await click('[data-panel-exit]');
      assert(await evaluate(`return document.activeElement.matches('[data-panel-full]') && !!document.querySelector('.panel-strip');`),
        'exiting full screen restores the tabs and keyboard focus');
      // Resize through Studio. The two course windows already ship as 2 × 1.
      const compactDials = [
        ['speed.set', 30, 183], ['heading.set', -30, 242],
        ['altitude.set', 40, 3400], ['verticalSpeed.set', -20, -1000],
        ['course.captain', 10, 0], ['course.firstOfficer', -10, 359],
      ];
      const beforeDials = (await writes()).length;
      win.setContentSize(1440, 960);
      await settled('return innerWidth;', current => current === 1440);
      await openStudio();
      await click('[data-panel-edit]');
      await click('[data-design-screen="phone"]');
      for (const [id] of compactDials.slice(0,4)) {
        await click(mcpKey(id));
        await click('[data-tile-size="2x1"]');
      }
      await click('[data-panel-save]');
      await showLivePanels('aircraft-control');
      await ready('.panel-toolbar [data-panel-full]');
      await click('[data-panel-full]');
      win.setContentSize(390,844);
      await ready('.panel-canvas.phone');
      await reportMcp({ ...mcpFields, 'mcp.courseCaptainDeg':359, 'mcp.courseFirstOfficerDeg':0 });
      const courseReadout = mcpKey('course.captain') + ' .read';
      const noEditor = () => evaluate("return !document.querySelector('dialog[open]');");
      await swipe(courseReadout,4,40);
      await swipe(courseReadout,6,0);
      assert(await noEditor(),'lifting during a short slide does not open precise entry');
      await swipe(courseReadout,0,0,{hold:220});
      await swipe(courseReadout,5,0,{hold:220});
      await swipe(courseReadout,15,40,{hold:220});
      await swipe(courseReadout,30,0,{hold:220,cancel:true});
      await swipe(courseReadout,30,0,{hold:220,returnToStart:true});
      await swipe(courseReadout,30,0,{hold:220,during:()=>reportMcp({'mcp.courseCaptainDeg':null})});
      await swipe(courseReadout,30,0,{hold:220});
      await reportMcp({'mcp.courseCaptainDeg':359});
      await togglePanelLock();
      await swipe(courseReadout,30,0,{hold:220});
      await togglePanelLock();
      assert.equal((await writes()).length,beforeDials,'scrolls, small movements, cancelled, unknown or locked turns never send');
      assert(await noEditor(),'lifting after a held or cancelled gesture never opens number entry');
      await deferReplies();
      const mcpReadbacks = ['mcp.speed','mcp.headingDeg','mcp.altitudeFt','mcp.verticalSpeedFpm','mcp.courseCaptainDeg','mcp.courseFirstOfficerDeg'];
      for (const [index,[id,dx,expected]] of compactDials.entries()) {
        const readout = mcpKey(id) + ' .read';
        await swipe(readout,dx,3,{via:Math.abs(dx)>10 ? [[Math.sign(dx)*10,0]] : [],during:async () => {
          // Chromium can deliver a short movement on the next frame.
          await ready(readout + '[aria-label*=" ' + expected + ' "]');
          assert.equal((await writes()).length,beforeDials+index,'preview only until release');
          if (id === 'altitude.set') await capture('mcp-compact-adjust-390.png');
        }});
        assert.deepEqual((await writes()).slice(beforeDials+index),[
          { type:'canonical', commandId:'flightGuidance.'+id, input:{value:expected} },
        ],id + ' sends one target on release');
        assert(await noEditor(),id + ' stays on the panel');
        assert(await targetVisible(id), 'the pending value is only a target');
        await reply(true);
        await reportMcp({ 'afds.cmdA': true });
        const pendingLabel = await windowLabel(id);
        assert(await targetVisible(id) && pendingLabel.includes(' ' + expected + ' '), id + ' keeps the target over old telemetry');
        await reportMcp({ [mcpReadbacks[index]]:expected });
        assert(!await targetVisible(id) && await windowLabel(id) === pendingLabel, id + ' confirms without a jump');
      }
      await reportMcp(mcpFields);
      await swipe(courseReadout,0,0);
      await ready(mcpKey('course.captain') + ' dialog[open] input');
      await escape();
      await click(handle);
      await click('[data-panel-exit]');
      await switchGridStyle();
      win.setContentSize(320,720);
      await ready('.panel-canvas.simple.phone');
      await checkWidth(320);
      await capture('mcp-compact-simple-320.png');
      // Reproduce an Android WebView trace where a swipe delivered only
      // pointerdown and pointerup. Preserve the browser's real end position.
      await skipNextMove();
      await swipe(mcpKey('heading.set') + ' .read',20,0);
      assert.deepEqual((await writes()).slice(beforeDials + compactDials.length),
        [{type:'canonical',commandId:heading,input:{value:247}}],'a compact Simple dial uses the release position even without a move event');
      assert(await noEditor(), 'an abbreviated swipe is not a tap');
      await reply(true);
      const compactHeading = mcpKey('heading.set') + ' .read';
      await swipe(compactHeading,20,0);
      assert.equal((await writes()).at(-1).input.value,249,'the next adjustment starts from the visible target');
      await reportMcp({'mcp.headingDeg':247});
      assert.match(await windowLabel('heading.set'), /249/, 'a previous readback cannot replace a newer turn');
      await reply(false);
      assert.match(await windowLabel('heading.set'), /247/, 'a rejected turn immediately shows the observed heading');
      await swipe(compactHeading,20,0);
      await reply(true);
      await reportMcp({'mcp.headingDeg':null});
      assert.match(await windowLabel('heading.set'), /unknown/, 'a lost reading invalidates the pending target');
      await reportMcp(mcpFields);
      await swipe(compactHeading,20,0);
      await reply(true);
      await ready(compactHeading+'[aria-label*=" 245 "]');
      assert(!await targetVisible('heading.set'), 'without a matching reading the target expires');
      await evaluate('layoutTest.restoreCommands();');
      await click(handle);
      await click('[data-panel-exit]');
      // The ToLiss panel uses the real X-Plane catalogue and the same saved
      // grid as the 737. The browser fixture only replaces aircraft replies.
      win.setContentSize(1024,768);
      await evaluate(`await layoutTest.scenario('${TOLISS}');`);
      await click('#aircraft-panels-tab');
      await copyDefaultPanel('[data-default-guidance-panel]');
      assert.equal(await evaluate('return document.querySelector("[data-panel-name]").value;'), 'FCU');
      await click('[data-design-screen="phone"]');
      // A compact row beneath two tall pairs of dials must hit the same
      // visible row on drop, even as the editor adds free rows at the end.
      const fd = '[data-instrument="flightGuidance.flightDirectorCaptain.set"]';
      const fdColumn = () => evaluate(`return getComputedStyle(document.querySelector('${fd}')).gridColumnStart;`);
      const distanceToAP1 = () => evaluate(`const tile=document.querySelector('${fd}');
        tile.scrollIntoView({block:'center',behavior:'instant'});
        return document.querySelector('[data-instrument="flightGuidance.autopilot1.set"]').getBoundingClientRect().left
          - tile.getBoundingClientRect().left;`);
      await swipe(fd, await distanceToAP1(), 0);
      assert.equal(await fdColumn(), '2', 'the flight director swaps with the neighbouring AP 1');
      await click('[data-panel-undo]');
      assert.equal(await fdColumn(), '1');
      await resizePhone(false);
      await swipe(fd,await distanceToAP1(),0,{during:async () => {
        await ready('.layout-grid .ghost');
        await resizePhone(true);
        assert(await settled("return !document.querySelector('.layout-grid .ghost');",Boolean),
          'rotation clears the drag preview even when Studio keeps the same layout');
      }});
      assert.equal(await fdColumn(), '1', 'releasing after rotation cannot move a tile');
      await click('[data-panel-save]');
      await showLivePanels('aircraft-control');
      await ready('[data-panel-full]');
      assert.equal((await panelIds()).length, 21);
      const fcu = key => '[data-instrument="' + key + '"]';
      const fcuChange = fields => evaluate('layoutTest.setAircraftValues(' + JSON.stringify(fields) + ');await layoutTest.settle();');
      const report = { 'fcu.headingDeg':245, 'fcu.headingDashed':false, 'fcu.headingManaged':false,
        'fcu.speedKts':180, 'fcu.speedDashed':false, 'fcu.speedManaged':false, 'fcu.speedIsMach':false,
        'fcu.altitudeFt':3000, 'fcu.trackMode':false, 'fcu.verticalSpeedFpm':-800, 'fcu.verticalSpeedDashed':false,
        'flightGuidance.ap1':true, 'flightGuidance.ap2':false, 'navigation.captain.range':'40', 'navigation.firstOfficer.range':'20' };
      await fcuChange(report);
      await click('[data-panel-full]');
      const fcuWrites = (await writes()).length;
      await rotatePanel('FCU');
      const captainRange = fcu('navigation.captain.range');
      const officerMode = fcu('navigation.firstOfficer.mode');
      for (const [width,height,size] of [[1024,768,'tablet'],[768,1024,'tablet'],[375,667,'phone'],[320,720,'phone'],[390,844,'phone']]) {
        win.setContentSize(width,height);
        await settled('return innerWidth;', current=>current===width);
        await ready('.panel-canvas.' + size);
        await checkWidth(width);
        await checkGrip();
        await checkTileSpacing();
        assert(await evaluate(`const grid = document.querySelector('.panel-canvas .layout-grid');
          const visible = selector => [...grid.querySelectorAll(selector)].filter(b=>b.checkVisibility());
          return visible('.rotor').length===4 && visible('.push-pull .modebar button').length===8
            && [...grid.querySelectorAll('button')].filter(b=>b.checkVisibility()).every(b=>{
              const r=b.getBoundingClientRect(), face=b.closest('.face').getBoundingClientRect();
              return r.width>=44 && r.height>=44 && r.top>=face.top-1 && r.bottom<=face.bottom+1 && r.left>=face.left-1 && r.right<=face.right+1;
            });`),'FCU touch targets at ' + width);
        await capture('fcu-' + width + '.png');
        if (width===1024) {
          await click(captainRange + ' [aria-label="Range 1 80 NM"]');
          await click(officerMode + ' [aria-label="ND mode 2 PLAN"]');
        }
      }
      await fitsScreen('all 21 FCU tiles fit a 390 × 844 screen by default');
      const hit = (selector,hold=0) => swipe(selector,0,0,{hold});
      const guidance = key => fcu('flightGuidance.' + key);
      const modeKey = (key,side) => guidance(key + '.set') + ' .modebar button:' + side + '-child';
      const headingMode = () => evaluate(`return document.querySelector('${guidance('heading.set')} .dial-mode')?.textContent;`);
      const ap1 = guidance('autopilot1.set');
      const disconnect = guidance('autopilot.disconnect') + ' button';
      const savedDesign = () => evaluate("return JSON.stringify(layoutTest.panels.selected.layout);");
      const originalFcu = await savedDesign();
      await setFit('exact');
      win.setContentSize(375,667);
      await settled('return innerWidth;', current=>current===375);
      await fitsScreen('Fit exactly includes the FCU push/pull controls on a short phone');
      await capture('fcu-exact-375.png');
      win.setContentSize(844,390);
      await ready('.panel-canvas.tablet');
      await fitsScreen('the FCU fits a landscape phone after rotation');
      await capture('fcu-exact-landscape.png');
      await swipe(modeKey('heading','first'),0,0,{hold:750,during:async () => {
        assert.equal((await writes()).length,fcuWrites+2,'a held Push does not repeat or send before release');
      }});
      assert.equal(await headingMode(),'selected','a press cannot change the observed mode');
      assert(!await evaluate("return !!document.querySelector('.push-pull .modebar button[aria-pressed]');"),
        'Push and Pull are momentary buttons, including the independent vertical selector');
      win.setContentSize(390,844);
      await ready('.panel-canvas.phone');
      await fitsScreen('the FCU returns to portrait without inheriting the landscape scale');
      await setFit('auto');
      assert.equal(await savedDesign(),originalFcu,'fit choices and rotation leave the saved design intact');
      await fcuChange({ 'fcu.headingManaged':true, 'fcu.headingDashed':true });
      assert.match(await windowLabel('heading.set'), /dashes/);
      assert.equal(await headingMode(),'managed','the managed indication survives dashed digits');
      await evaluate(`document.querySelector('${modeKey('heading','last')}').focus();`);
      for (const [type,autoRepeat] of [['keyDown',false],['keyDown',true],['keyDown',true],['keyUp',false]]) {
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
          type,autoRepeat,windowsVirtualKeyCode:13,code:'Enter',key:'Enter',text:type==='keyDown'?'\r':'',
        });
        await wait(70);
      }
      assert.equal((await writes()).length,fcuWrites+4,'a held Enter requests Pull once');
      assert.equal(await headingMode(),'managed','Pull waits for aircraft feedback');
      await fcuChange(report);
      assert.equal(await headingMode(),'selected');
      await hit(modeKey('verticalSpeed','first'));
      await hit(modeKey('verticalSpeed','last'));
      await swipe(guidance('verticalSpeed.set')+' .rotor',0,30,{hold:220});
      await hit(ap1 + ' button');
      assert.deepEqual(await switchState(ap1),['true',false,'false'],'AP 1 waits for the aircraft observation');
      await fcuChange({ 'flightGuidance.ap1':false });
      assert.deepEqual(await switchState(ap1),['false',false,'false']);
      await hit(fcu('navigation.firstOfficer.ls') + ' button');
      await hit(guidance('headingReference.set') + ' .reference button:last-child');
      assert.deepEqual((await writes()).slice(fcuWrites),[
        ['navigation.captain.range','80'],['navigation.firstOfficer.mode','plan'],
        ['flightGuidance.headingMode.set','managed'],['flightGuidance.headingMode.set','selected'],
        ['flightGuidance.verticalSelector.push'],['flightGuidance.verticalSelector.pull'],
        ['flightGuidance.verticalSpeed.set',-1100],['flightGuidance.autopilot1.set',false],
        ['navigation.firstOfficer.ls',true],['flightGuidance.headingReference.set','trk'],
      ].map(([commandId,value])=>({type:'canonical',commandId,input:value===undefined?{}:{value}})));
      await fcuChange({ 'fcu.speedIsMach':true, 'fcu.trackMode':true });
      for (const [key,display] of [['heading','TRK'],['verticalSpeed','FPA'],['speed','MACH']]) {
        const readout=guidance(key+'.set')+' .read';
        assert.deepEqual(await evaluate(`const b=document.querySelector('${readout}');return [b.textContent.trim(),b.disabled];`),
          [display,true],'FCU alternate units do not accept an incompatible target');
      }
      await fcuChange(report);
      await hit(disconnect);
      assert.equal((await writes()).length,fcuWrites+10,'a tap cannot disconnect the autopilot');
      await hit(disconnect,710);
      assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'flightGuidance.autopilot.disconnect',input:{}});
      const athr = guidance('autothrust.toggle') + ' button';
      assert.equal(await evaluate(`return document.querySelector('${athr}').ariaPressed;`), null, 'A/THR has no inferred on/off state');
      const beforePress = (await writes()).length;
      await hit(athr);
      assert.deepEqual((await writes()).slice(beforePress),[{type:'canonical',commandId:'flightGuidance.autothrust.toggle',input:{}}]);
      await hit(captainRange + ' [aria-label="Next Range 1"]');
      assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'navigation.captain.range',input:{value:'80'}});
      await swipe(fcu('baro.firstOfficer.qnhHpa')+' .read',20,0,{hold:220});
      assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'baro.firstOfficer.qnhHpa',input:{value:1012}});
      const captainQnh = fcu('baro.captain.qnhHpa');
      const officerQnh = fcu('baro.firstOfficer.qnhHpa');
      const qnhLabel = tile => evaluate(`return document.querySelector('${tile} .read').ariaLabel;`);
      assert.match(await qnhLabel(captainQnh), /29\.90 inHg/);
      assert(await evaluate(`layoutTest.specific.valueUpdatedAt['baro.captain.unitHpa']=new Date(Date.now()-4000).toISOString();
        await layoutTest.settle();
        const dial=document.querySelector('${captainQnh} .read');
        return dial.disabled && dial.ariaLabel.includes('unknown') && !document.querySelector('${officerQnh} .read').disabled;`),
        'a stale unit blanks just that side instead of switching to hPa');
      await fcuChange({ 'baro.captain.unitHpa':false });
      await swipe(captainQnh+' .read',20,0,{hold:220});
      assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'baro.captain.qnhInHg',input:{value:29.92}});
      await click(captainQnh+' .read');
      await setInput(captainQnh+' dialog input','29.95');
      const beforeUnitChange = (await writes()).length;
      await fcuChange({ 'baro.captain.unitHpa':true, 'baro.firstOfficer.unitHpa':false });
      assert(!await evaluate(`return document.querySelector('${captainQnh} dialog').open;`), 'unit change retires the old entry');
      assert.equal((await writes()).length,beforeUnitChange);
      assert.match(await qnhLabel(captainQnh), /1013 hPa/);
      assert.match(await qnhLabel(officerQnh), /29\.83 inHg/);
      const officerStd = fcu('baro.firstOfficer.std') + ' button';
      const beforeStd = (await writes()).length;
      await hit(officerStd);
      await fcuChange({ 'baro.firstOfficer.std':true });
      assert.equal(await evaluate(`return document.querySelector('${officerStd}').ariaPressed;`), 'true');
      await hit(officerStd);
      assert.deepEqual((await writes()).slice(beforeStd), ['std','exitStd'].map(operation =>
        ({type:'canonical',commandId:'baro.firstOfficer.'+operation,input:{}})), 'second tap restores the local setting without sending pressure');
      await fcuChange({ 'baro.firstOfficer.std':false });
      assert.match(await qnhLabel(officerQnh), /29\.83 inHg/);
      await fcuChange({ 'baro.firstOfficer.std':true });
      assert.match(await qnhLabel(officerQnh), /unknown inHg/);
      await click(officerQnh+' .read');
      assert.match(await evaluate(`return document.querySelector('${officerQnh} dialog').ariaLabel;`), /inHg/);
      await setInput(officerQnh+' dialog input','29.80');
      await click(officerQnh+' dialog button[type=submit]');
      assert.deepEqual((await writes()).at(-1),{type:'canonical',commandId:'baro.firstOfficer.qnhInHg',input:{value:29.8}});
      // Read the same expired sample for all three checks. The fixture
      // publishes fresh telemetry every 500 ms between browser calls.
      const expired = await evaluate(`layoutTest.specific.receivedAt-=4000;await layoutTest.settle();
        const button=document.querySelector('${ap1} button');
        return { ap:[button.ariaPressed, button.disabled, button.ariaBusy],
          stdDisabled:document.querySelector('${officerStd}').disabled,
          mode:document.querySelector('${guidance('heading.set')} .dial-mode')?.textContent,
          rangeDisabled:document.querySelector('${captainRange} [aria-label="Next Range 1"]').disabled };`);
      assert.deepEqual(expired.ap,[null,true,'false'],'stale AP lamps no longer offer a toggle');
      assert(expired.stdDisabled, 'stale pressure mode prevents a toggle');
      assert.equal(expired.mode,undefined,'lost readings clear the selected mode');
      assert(expired.rangeDisabled, 'lost readings prevent relative range changes');
      await click(handle);
      await click('[data-panel-exit]');

      // The new aircraft must supply the readings even when another
      // aircraft already has a saved panel with the same name.
      async function openStarter(aircraft, title, values, liveSwitch) {
        const checkAutoFlight = async expected => {
          if (aircraft !== 'tfdi-md-11') return;
          const button = guidance('autoflight.request') + ' button.pad';
          const observed = await evaluate(`const button=document.querySelector('${button}');
            return [button.querySelector('small')?.textContent,button.classList.contains('on'),button.getAttribute('aria-pressed')];`);
          assert.deepEqual(observed, [expected, expected === 'AP1', null], 'AUTO FLIGHT reports the channel on a momentary button');
        };
        const before = await writes();
        win.setContentSize(1024,768);
        await evaluate(`await layoutTest.scenario('${aircraft}');`);
        await click('#aircraft-panels-tab');
        await copyDefaultPanel('[data-default-guidance-panel]');
        assert.equal(await evaluate('return layoutTest.panels.selected.title;'), title, 'the guidance starter belongs to the active aircraft');
        await click('[data-panel-save]');
        await showLivePanels('aircraft-control');
        await ready('[data-panel-full]');
        await evaluate(`layoutTest.setAircraftValues(${JSON.stringify(values)});await layoutTest.settle();`);
        await click('[data-panel-full]');
        await ready('.panel-canvas.tablet');
        await checkAutoFlight('AP1');
        await capture(aircraft + '-starter-1024.png');
        await rotatePanel(title);
        await resizePhone(false);
        await ready('.panel-canvas.phone');
        await fitsScreen(title + ' fits a portrait phone');
        await checkAutoFlight('AP1');
        await capture(aircraft + '-starter-390.png');
        assert.match(await windowLabel('speed.set'), /180/);
        if (aircraft !== 'tfdi-md-11') assert.match(await windowLabel('verticalSpeed.set'), /-800/);
        assert.match(await windowLabel('altitude.set'), /3000/);
        assert.match(await windowLabel('heading.set'), /245/);
        await evaluate("layoutTest.setSourceStatus('stale');await layoutTest.settle();");
        await checkAutoFlight('—');
        if (liveSwitch) assert.deepEqual(await switchState(liveSwitch), [null,true,'false'], title + ' disables stale switches');
        assert.match(await windowLabel('heading.set'), /unknown|unavailable/);
        await evaluate("layoutTest.setSourceStatus('connected');await layoutTest.settle();");
        await checkAutoFlight('AP1');
        if (liveSwitch) assert.deepEqual(await switchState(liveSwitch), ['true',false,'false'], title + ' recovers fresh switches');
        assert.deepEqual(await writes(),before,title + ' editing, rotation and readback never issue commands');
        return before.length;
      }
      const descent = { 'flightGuidance.headingDeg':245, 'flightGuidance.altitudeFt':3000 };
      const fenixWrites = await openStarter('fenix-a320','Fenix A320 FCU',{
        ...descent, 'flightGuidance.speedValue':180, 'flightGuidance.verticalValue':-800,
        'flightGuidance.speedDashes':false, 'flightGuidance.headingDashes':false, 'flightGuidance.verticalDashes':false,
        'flightGuidance.machMode':false, 'flightGuidance.trkFpaMode':false, 'flightGuidance.ap1':true,
        'flightGuidance.autothrust':true, 'flightGuidance.headingManaged':false, 'flightGuidance.speedManaged':false,
        'flightGuidance.altitudeIncrementMode':'thousand',
        'navigation.captain.range':'40', 'navigation.firstOfficer.range':'20',
      },ap1);
      const altitudeUp = guidance('altitude.set') + ' [data-nudge="1"]';
      await hit(guidance('altitude.set') + ' .read');
      await ready('dialog[open] input');
      await fcuChange({ 'flightGuidance.altitudeIncrementMode':'hundred' });
      assert.equal(await evaluate("return !!document.querySelector('dialog[open]');"), false, 'a new scale cancels staged entry');
      await fcuChange({ 'flightGuidance.altitudeIncrementMode':null });
      assert(await evaluate(`return document.querySelector('${altitudeUp}').disabled;`), 'an unknown scale cannot select a default');
      // Parked IAE WF, 23 December. All three windows dashed with the
      // managed lamps off and 100 ft retained on the 1,000 ft scale.
      await fcuChange({ 'flightGuidance.altitudeIncrementMode':'thousand', 'flightGuidance.altitudeFt':100,
        'flightGuidance.speedValue':100, 'flightGuidance.headingDeg':250, 'flightGuidance.verticalValue':0,
        'flightGuidance.speedDashes':true, 'flightGuidance.headingDashes':true, 'flightGuidance.verticalDashes':true,
        'flightGuidance.ap1':false, 'flightGuidance.autothrust':false });
      assert.equal(await headingMode(),'selected');
      for (const key of ['speed','heading','verticalSpeed']) assert.match(await windowLabel(key + '.set'), /dashes/);
      assert.match(await windowLabel('altitude.set'), /100 ft/);
      await capture('fenix-a320-parked-390.png');
      await hit(guidance('altitude.set') + ' .read');
      await ready('dialog[open] input');
      assert.equal(await evaluate("return document.activeElement === document.querySelector('dialog[open] input') && document.activeElement.value;"), '100');
      await checkTargetAboveKeyboard();
      await setInput('dialog[open] input','3050');
      assert(await evaluate("return document.querySelector('dialog[open] [type=submit]').disabled;"));
      assert.equal((await writes()).length, fenixWrites, 'opening the altitude editor and typing cannot change scale');
      await setInput('dialog[open] input','3000');
      await hit('dialog[open] [type=submit]');
      await fcuChange({ 'flightGuidance.altitudeFt':2500, 'flightGuidance.verticalDashes':false });
      assert.match(await windowLabel('verticalSpeed.set'), / 0 /, 'a visible zero is distinct from dashes');
      await hit(altitudeUp);
      await fcuChange({ 'flightGuidance.altitudeFt':3000, 'flightGuidance.ap1':true,
        'flightGuidance.speedValue':180, 'flightGuidance.headingDeg':245, 'flightGuidance.verticalValue':-800,
        'flightGuidance.speedDashes':false, 'flightGuidance.headingDashes':false });
      await hit(altitudeUp);
      await fcuChange({ 'flightGuidance.altitudeFt':4000, 'flightGuidance.altitudeIncrementMode':'hundred' });
      await hit(altitudeUp);
      await hit(modeKey('heading','first'));
      await hit(ap1 + ' button');
      assert.deepEqual((await writes()).slice(fenixWrites), [
        {type:'canonical',commandId:'flightGuidance.altitude.set',input:{value:3000}},
        {type:'canonical',commandId:'flightGuidance.altitude.set',input:{value:2600}},
        {type:'canonical',commandId:'flightGuidance.altitudeThousand.set',input:{value:4000}},
        {type:'canonical',commandId:'flightGuidance.altitudeHundred.set',input:{value:4100}},
        {type:'canonical',commandId:'flightGuidance.headingMode.set',input:{value:'managed'}},
        {type:'canonical',commandId:'flightGuidance.autopilot1.set',input:{value:false}},
      ]);
      assert.deepEqual(await switchState(ap1),['true',false,'false'],'Fenix AP1 does not follow a sent target');
      await fcuChange({ 'flightGuidance.ap1':false, 'flightGuidance.headingManaged':true,
        'flightGuidance.speedManaged':true, 'flightGuidance.altitudeManaged':true });
      assert.deepEqual(await switchState(ap1),['false',false,'false']);
      assert.equal(await headingMode(),'managed');
      assert.match(await windowLabel('heading.set'), /245/, 'managed lamps do not hide visible targets');
      assert.match(await windowLabel('speed.set'), /180/);
      await fcuChange({ 'flightGuidance.headingDashes':true, 'flightGuidance.speedDashes':true });
      assert.match(await windowLabel('heading.set'), /dashes/, 'managed heading hides the retained 245');
      assert.match(await windowLabel('speed.set'), /dashes/, 'managed speed hides the retained 180');
      assert.match(await windowLabel('altitude.set'), /4000/, 'managed altitude retains the numeric window');
      await capture('fenix-a320-managed-390.png');
      await fcuChange({ 'flightGuidance.headingManaged':false, 'flightGuidance.headingDeg':0, 'flightGuidance.headingDashes':false });
      assert.match(await windowLabel('heading.set'), / 0 /, 'selected north remains a valid heading');
      // A separate high-altitude sample uses the same two raw windows in Mach and FPA.
      await fcuChange({ 'flightGuidance.machMode':true, 'flightGuidance.speedValue':0.78,
        'flightGuidance.trkFpaMode':true, 'flightGuidance.verticalValue':-1.5, 'flightGuidance.altitudeFt':31000 });
      assert.match(await windowLabel('mach.set'), /dashes/, 'the active Mach window follows managed speed');
      await fcuChange({ 'flightGuidance.speedManaged':false, 'flightGuidance.speedDashes':false });
      assert.match(await windowLabel('mach.set'), /0\.78/);
      assert.match(await windowLabel('flightPathAngle.set'), /-1\.5/);
      await fcuChange({ 'flightGuidance.verticalDashes':true });
      assert.match(await windowLabel('flightPathAngle.set'), /dashes/);
      await fcuChange({ 'flightGuidance.verticalDashes':null });
      assert.match(await windowLabel('flightPathAngle.set'), /unknown|unavailable/, 'missing dash data cannot expose a retained target');
      for (const key of ['speed','heading','verticalSpeed']) {
        assert(await evaluate(`return document.querySelector('${guidance(key+'.set')} .read').disabled;`),
          'Fenix alternate mode blocks ' + key + ' entry');
      }
      await click(handle);
      await click('[data-panel-exit]');

      const leftArm = guidance('autothrottleArmLeft.set'), rightArm = guidance('autothrottleArmRight.set');
      const mcp777Writes = await openStarter('pmdg-777','777 MCP',{
        ...descent, 'flightGuidance.speedKts':180, 'flightGuidance.vsFpm':-800,
        'flightGuidance.headingMode':'HDG', 'flightGuidance.verticalMode':'VS',
        'flightGuidance.autothrottleArmedLeft':true, 'flightGuidance.autothrottleArmedRight':false,
      },leftArm);
      await hit(leftArm + ' button');
      await hit(rightArm + ' button',710);
      assert.deepEqual(await switchState(rightArm),['false',false,'false'],'777 waits for right A/T readback');
      await reportMcp({ 'flightGuidance.autothrottleArmedRight':true });
      assert.deepEqual(await switchState(rightArm),['true',false,'false']);
      await hit(leftArm + ' button',710);
      await reportMcp({ 'flightGuidance.autothrottleArmedLeft':false });
      assert.deepEqual(await switchState(leftArm),['false',false,'false']);
      assert.deepEqual(await switchState(rightArm),['true',false,'false'],'left and right A/T arms are independent');
      await hit(guidance('headingReference.set') + ' .reference button:last-child');
      await hit(guidance('verticalReference.set') + ' .reference button:last-child');
      assert.deepEqual((await writes()).slice(mcp777Writes),[
        {type:'canonical',commandId:'flightGuidance.autothrottleArmRight.set',input:{value:true}},
        {type:'canonical',commandId:'flightGuidance.autothrottleArmLeft.set',input:{value:false}},
        {type:'canonical',commandId:'flightGuidance.headingReference.set',input:{value:'trk'}},
        {type:'canonical',commandId:'flightGuidance.verticalReference.set',input:{value:'fpa'}},
      ],'777 arm switches require a hold and selectors send distinct commands');
      await reportMcp({ 'flightGuidance.headingMode':'TRK', 'flightGuidance.headingDeg':243,
        'flightGuidance.verticalMode':'FPA', 'flightGuidance.fpaDeg':-2.5 });
      assert.match(await windowLabel('heading.set'), /243/);
      assert.match(await windowLabel('flightPathAngle.set'), /-2\.5/);
      assert(await evaluate(`return document.querySelector('${guidance('verticalSpeed.set')} .read').disabled;`));
      await click(handle);
      await click('[data-panel-exit]');

      // Use the aircraft's own decoded fields. The generic heading in a
      // fixture must never light an invalid window from another source.
      const boeing = { 'mcp.heading':245, 'mcp.speed':180, 'mcp.speedWindowOpen':true,
        'mcp.altitude':3000, 'mcp.verticalSpeed':-800, 'flightGuidance.fdCaptain':true };
      const director = guidance('flightDirector.set'), captainFd = guidance('flightDirectorCaptain.set');
      for (const [aircraft,title,values,liveSwitch,change,blank] of [
        ['fbw-a32nx','A32NX FCU',{ ...descent, 'flightGuidance.ap1':true, 'flightGuidance.speedValue':180,
          'flightGuidance.verticalValue':-800, 'flightGuidance.trkFpaMode':false, 'flightGuidance.machMode':false,
          'flightGuidance.speedDashes':false, 'flightGuidance.headingDashes':false, 'flightGuidance.verticalDashes':false },
          ap1, { 'flightGuidance.speedDashes':true }, 'speed.set'],
        ['fbw-a380x','A380X FCU',{ ...descent, 'flightGuidance.ap1':true, 'flightGuidance.ap2':false,
          'flightGuidance.speedValue':180, 'flightGuidance.verticalValue':-800, 'flightGuidance.trkFpaMode':false,
          'flightGuidance.machMode':false, 'flightGuidance.speedDashes':false, 'flightGuidance.headingDashes':false,
          'flightGuidance.verticalDashes':false }, ap1, { 'flightGuidance.verticalDashes':true }, 'verticalSpeed.set'],
        ['inibuilds-a350-900','A350 FCU',{ ...descent, 'flightGuidance.flightDirector':true, 'flightGuidance.speedValue':180,
          'flightGuidance.ap1':true, 'flightGuidance.ap2':false,
          'flightGuidance.verticalSpeedFpm':-800 }, director, { 'flightGuidance.speedValue':null }, 'speed.set'],
        [A380,'A380 FCU',{ 'flightGuidance.powered':true, 'flightGuidance.trackFpa':false, 'flightGuidance.speedValue':180,
          'flightGuidance.headingValue':245, 'flightGuidance.altitudeValue':3000, 'flightGuidance.verticalSpeedValue':-800,
          'flightGuidance.flightDirector':true }, director, { 'flightGuidance.powered':false }, 'altitude.set'],
        ['tfdi-md-11','MD-11 AFS',{ 'afs.speedValue':180, 'afs.headingValue':245, 'afs.altitudeValue':3000,
          'afs.apState':'ap1', 'afs.apMaster':true,
          'afs.speedMode':'ias', 'afs.headingMode':'heading', 'afs.altitudeUnit':'feet' }, null,
          { 'afs.altitudeUnit':'metres', 'afs.altitudeValue':900 }, 'altitude.set'],
        [STOCK_737,'737-800 MCP',boeing,captainFd,{ 'mcp.speedIsMach':true, 'mcp.speed':0.78 },'speed.set'],
        [ZIBO,'Zibo 737 MCP',{ ...boeing, 'mcp.verticalSpeedWindowOpen':true },captainFd,
          { 'mcp.verticalSpeedWindowOpen':false },'verticalSpeed.set'],
        [STOCK_A330,'A330 FCU',{ 'fcu.speedKts':180, 'fcu.headingDeg':245, 'fcu.altitudeFt':3000,
          'fcu.verticalSpeedFpm':-800, 'fcu.verticalSpeedDashed':false, 'flightGuidance.ap1':true },
          ap1, { 'fcu.trackMode':true },'heading.set'],
      ]) {
        const start = await openStarter(aircraft,title,values,liveSwitch);
        await hit(guidance('heading.set') + ' [data-nudge="1"]');
        assert.deepEqual((await writes()).slice(start), [
          {type:'canonical',commandId:'flightGuidance.heading.set',input:{value:246}},
        ],title + ' sends one typed command');
        assert.match(await windowLabel('heading.set'), /245/, title + ' waits for independent feedback');
        if (aircraft === 'inibuilds-a350-900' || aircraft === 'fbw-a380x') {
          for (const channel of [1,2]) {
            const selector = guidance('autopilot' + channel + '.set') + ' button.pad';
            assert.equal(await evaluate(`return document.querySelector('${selector}').getAttribute('aria-pressed');`), String(channel === 1));
            await hit(selector);
            assert.deepEqual((await writes()).at(-1), { type:'canonical', commandId:'flightGuidance.autopilot' + channel + '.set',
              input:{value:channel === 2} });
          }
        }
        if (aircraft === A380) {
          await fcuChange({ 'flightGuidance.headingValue':159.7504425048828, 'flightGuidance.altitudeValue':10000,
            'flightGuidance.speedValue':100, 'flightGuidance.verticalSpeedValue':0 });
          assert.match(await windowLabel('heading.set'), /159 °/);
          await hit(guidance('heading.set') + ' [data-nudge="1"]');
          assert.deepEqual((await writes()).at(-1), { type:'canonical', commandId:'flightGuidance.heading.set', input:{value:160} });
          await fcuChange({ 'flightGuidance.headingValue':160 });
          for (const key of ['autopilot1.set','autopilot2.set','localizer.set','approach.set','autothrust.toggle','altitudeHold.engage']) {
            await hit(guidance(key) + ' button.pad');
            assert.deepEqual((await writes()).at(-1), { type:'canonical', commandId:'flightGuidance.' + key,
              input:key.endsWith('.set') ? {value:true} : {} });
          }
          await fcuChange({ 'flightGuidance.speedDashed':true, 'flightGuidance.speedManaged':true,
            'flightGuidance.headingDashed':true, 'flightGuidance.verticalSpeedDashed':true });
          for (const key of ['speed','heading','verticalSpeed']) {
            assert.match(await windowLabel(key + '.set'), /dashes/);
            assert(await evaluate(`return document.querySelector('${guidance(key + '.set')} .read').disabled;`));
          }
          await hit(guidance('verticalSpeed.reveal') + ' button.pad');
          assert.deepEqual((await writes()).at(-1), { type:'canonical',commandId:'flightGuidance.verticalSpeed.reveal',input:{} });
          assert.match(await windowLabel('verticalSpeed.set'), /dashes/);
          await fcuChange({ 'flightGuidance.verticalSpeedDashed':false });
          assert.match(await windowLabel('verticalSpeed.set'), / 0 /);
        }
        await fcuChange(change);
        assert.match(await windowLabel(blank),aircraft.startsWith('fbw-') ? /dashes/ : /unknown|unavailable/,title + ' clears the inactive window');
        await click(handle);
        await click('[data-panel-exit]');
      }
      const openSystem = async (aircraft, name, values) => {
        win.setContentSize(1024, 768);
        await evaluate(`await layoutTest.scenario('${aircraft}');`);
        await click('#aircraft-panels-tab');
        await copyDefaultPanel('[data-default-system-panel="' + name + '"]');
        await click('[data-panel-save]');
        await showLivePanels('aircraft-control');
        await ready('[data-panel-full]');
        await fcuChange(values);
        await click('[data-panel-full]');
        await ready('.panel-canvas.tablet');
        if (name === 'Flight deck' || name === 'Overhead') {
          for (const [width,height] of [[1366,1024],[1180,820],[768,930]]) {
            win.setContentSize(width,height);
            assert(await settled('return innerWidth===' + width + ' && innerHeight===' + height + ';',Boolean));
            if (name === 'Overhead' && height === 820) await checkScrollingGrid(name);
            else await fitsScreen(name + ' fits the tablet');
            assert(await evaluate(`const levers=[...document.querySelectorAll('.panel-canvas .face:has(.lever)')];
              return levers.length>0 && levers.every(face=>face.querySelector('.lbl').getBoundingClientRect().bottom
                <=face.querySelector('button.matte').getBoundingClientRect().top+.5);`),
              name + ' keeps lever labels clear of ON and UP');
          }
        } else {
          for (const landscape of [true, false]) {
            await resizePhone(landscape);
            if (landscape && name === 'Radios' && aircraft === 'pmdg-737') await checkScrollingGrid(name);
            else await fitsScreen(name + ' fits the phone');
          }
        }
        return (await writes()).length;
      };
      const closeSystem = () => click('[data-panel-close]');
      await openSystem(A380, 'Flight deck', { 'flightGuidance.powered':true, 'flightGuidance.headingValue':159.7504425048828,
        'flightGuidance.headingDashed':false, 'flightGuidance.speedDashed':false, 'flightGuidance.speedManaged':false,
        'flightGuidance.altitudeValue':10000, 'flightGuidance.speedValue':100, 'flightGuidance.ap1':true,
        'controls.flaps':'1', 'controls.spoilersArmed':true, 'controls.onGround':true });
      assert.match(await windowLabel('heading.set'), /159 °/);
      assert.equal(await evaluate(`return document.querySelector('${guidance('autopilot1.set')} button.pad').getAttribute('aria-pressed');`), 'true');
      await capture('inibuilds-a380-flight-deck.png');
      await closeSystem();
      // Resizing in landscape can push the two-line AUTO FLIGHT button into the row below.
      await openSystem('tfdi-md-11', 'Flight deck', { 'afs.apState':'ap1', 'afs.apMaster':true });
      for (const [width,height] of [[915,412],[844,390]]) {
        win.setContentSize(width,height);
        assert(await settled('return innerWidth===' + width + ' && innerHeight===' + height + ';',Boolean));
        await checkScrollingGrid('MD-11 Flight deck at ' + width);
        assert.equal(await evaluate(`return document.querySelector('${guidance('autoflight.request')} button.pad small').textContent;`), 'AP1');
      }
      await closeSystem();
      const transfer = '[data-instrument="radios.com2.swap"] .transfer';
      const radioStart = await openSystem(STOCK_737, 'Radios', {
        'radios.com2.activeMhz': 118.7, 'radios.com2.standbyMhz': 124.855,
        'radios.nav2.activeMhz': 112.3, 'radios.nav2.standbyMhz': 109.55,
      });
      assert.match(await evaluate(`return document.querySelector('${transfer}').ariaLabel;`), /118\.700.*124\.855/);
      await hit(transfer);
      await hit('[data-instrument="radios.nav2.setStandby"] [data-nudge="1"]');
      assert.deepEqual((await writes()).slice(radioStart), [
        { type:'canonical', commandId:'radios.com2.swap', input:{} },
        { type:'canonical', commandId:'radios.nav2.setStandby', input:{value:109.6} },
      ]);
      await evaluate("layoutTest.setSourceStatus('stale');await layoutTest.settle();");
      assert(await evaluate(`return document.querySelector('${transfer}').disabled;`), 'stale radios cannot transfer');
      await closeSystem();
      for (const aircraft of ['pmdg-737', 'fenix-a320']) {
        const start = await openSystem(aircraft, 'Radios', {
          'radios.com2.installed': true, 'radios.com2.status': 0, 'radios.com2.spacingMode': 1,
          'radios.com2.activeMhz': 118.7, 'radios.com2.standbyMhz': 124.855,
        });
        const nav = '[data-instrument="radios.nav1.swap"] .transfer';
        await evaluate(`
          const {controls} = layoutTest;
          const {profileKey,profileRevision} = controls.aircraftCommandCatalogue;
          controls.applyNavRadios({profileKey,profileRevision,radios:{
            nav1:{installed:true,activeMhz:113.2,standbyMhz:110.3},
            nav2:{installed:true,activeMhz:112.3,standbyMhz:109.55}
          }});
          await layoutTest.settle();
        `);
        assert.match(await evaluate(`return document.querySelector('${transfer}').textContent;`), /VHF 2.*Active/i);
        assert.match(await evaluate(`return document.querySelector('${transfer}').getAttribute('aria-description');`), /MSFS/);
        assert.match(await evaluate(`return document.querySelector('${nav}').ariaLabel;`), /113\.20.*110\.30/);
        await hit(transfer);
        await hit(nav);
        assert.deepEqual((await writes()).slice(start), [
          { type:'canonical', commandId:'radios.com2.swap', input:{} },
          { type:'canonical', commandId:'radios.nav1.swap', input:{} },
        ], aircraft + ' keeps VHF 2 and NAV 1 distinct');
        const enabledSteps = () => evaluate(`
          return [1, 2].map(index => ['mhzDown','mhzUp','khzDown','khzUp'].filter(op =>
            !document.querySelector('[data-instrument="radios.nav' + index + '.' + op + '"] .face button').disabled
          ).length);
        `);
        if (aircraft === 'pmdg-737') {
          await hit('[data-instrument="radios.nav1.khzUp"] .face button');
          assert.deepEqual((await writes()).at(-1), { type:'canonical', commandId:'radios.nav1.khzUp', input:{} });
          assert.deepEqual(await enabledSteps(), [4, 4]);
          const vhf2 = '[data-instrument="radios.com2.setStandby"]';
          for (const [width,height] of [[1180,820],[844,390],[320,720]]) {
            win.setContentSize(width,height);
            assert(await settled('return innerWidth===' + width + ' && innerHeight===' + height + ';',Boolean));
            if (width === 844) await checkScrollingGrid('737 radios');
            else await fitsScreen('737 radios fit at ' + width);
            assert(await evaluate(`const tile=document.querySelector('${vhf2} .face');
              const buttons=[...tile.querySelectorAll('.vhf-steps button')];
              return !tile.querySelector('.rotor') && buttons.length===4
                && buttons.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth)
                && tile.scrollHeight<=tile.clientHeight;`), 'VHF tuning buttons fit at ' + width);
            await capture('737-radios-' + width + '.png');
          }
          await fcuChange({ 'radios.com2.standbyMhz':124.855 });
          await hit(vhf2 + ' [data-mhz="1"]');
          await fcuChange({ 'radios.com2.standbyMhz':125.855 });
          await hit(vhf2 + ' [data-mhz="-1"]');
          await fcuChange({ 'radios.com2.standbyMhz':124.855 });
          await hit(vhf2 + ' [data-nudge="-1"]');
          assert.deepEqual((await writes()).slice(start+3), [125.855,124.855,124.85].map(value => ({
            type:'canonical',commandId:'radios.com2.setStandby',input:{value},
          })), 'whole MHz preserves the suffix and fine tuning changes only the standby channel');
          await resizePhone(false);
          await evaluate(`
            const {controls} = layoutTest;
            const {profileKey,profileRevision} = controls.aircraftCommandCatalogue;
            controls.applyNavRadios({profileKey,profileRevision,radios:{
              nav1:{installed:true,activeMhz:null,standbyMhz:110.35}, nav2:controls.navRadios.nav2
            }});
            await layoutTest.settle();
          `);
          assert.deepEqual(await enabledSteps(), [0, 4], 'a blank active bank disables only that receiver');
        }
        await evaluate('layoutTest.controls.resetNavRadios(); await layoutTest.settle();');
        if (aircraft === 'pmdg-737') assert.deepEqual(await enabledSteps(), [0, 0], 'all stepped controls wait for receiver data');
        assert(await evaluate(`return document.querySelector('${nav}').disabled;`), 'missing NAV readings prevent transfer');
        await closeSystem();
      }
      await openSystem('fbw-a32nx','Radios',{
        'radios.com1.installed':true, 'radios.com1.status':0, 'radios.com1.spacingMode':1,
        'radios.com1.activeMhz':118.7, 'radios.com1.standbyMhz':124.85,
      });
      await deferReplies();
      const standby = '[data-instrument="radios.com1.setStandby"]';
      await hit(standby + ' [data-nudge="1"]');
      await reply(true);
      assert.equal((await writes()).at(-1).input.value,124.855);
      await fcuChange({ 'radios.com1.spacingMode':0 });
      assert(await evaluate(`return document.querySelector('${standby} .read').ariaLabel.includes('124.85 ')
        && !document.querySelector('${standby} .turning');`),'a 25 kHz radio cannot retain an 8.33 kHz target');
      await hit(standby + ' [data-nudge="1"]');
      assert.equal((await writes()).at(-1).input.value,124.875);
      await reply(false);
      await hit(standby + ' [data-mhz="-1"]');
      assert.equal((await writes()).at(-1).input.value,123.85);
      await reply(false);
      const beforeLimit = (await writes()).length;
      await fcuChange({ 'radios.com1.standbyMhz':136.85 });
      await hit(standby + ' [data-mhz="1"]');
      await fcuChange({ 'radios.com1.standbyMhz':118.85 });
      await hit(standby + ' [data-mhz="-1"]');
      assert.equal((await writes()).length,beforeLimit,'a whole MHz step cannot change the suffix at the band limits');
      await evaluate("layoutTest.setSourceStatus('stale');await layoutTest.settle();");
      assert(await evaluate(`return [...document.querySelectorAll('${standby} .vhf-steps button')].every(b=>b.disabled);`),
        'stale VHF banks disable both pairs of buttons');
      await evaluate('layoutTest.restoreCommands();');
      await closeSystem();
      const engineStart = await openSystem('fbw-a32nx', 'Engines & APU', {
        'controls.engineMaster1':false, 'systems.apuMaster':false, 'systems.apuStart':false, 'systems.apuAvailable':false,
      });
      const master = '[data-instrument="systems.engineMaster1.set"] .lever';
      const start = '[data-instrument="configuration.apu.start"] .pad';
      await hit(master);
      await hit(start);
      assert.equal((await writes()).length, engineStart, 'ordinary taps do not operate engine masters or start the APU');
      await hit(master, 750);
      await hit(start, 750);
      assert.deepEqual((await writes()).slice(engineStart), [
        { type:'canonical', commandId:'systems.engineMaster1.set', input:{value:true} },
        { type:'canonical', commandId:'configuration.apu.start', input:{} },
      ]);
      await fcuChange({ 'systems.apuStart':true });
      assert(await evaluate(`return document.querySelector('${start}').disabled;`), 'a start in progress inhibits another request');
      await evaluate("layoutTest.setSourceStatus('stale');await layoutTest.settle();");
      assert(await evaluate(`return document.querySelector('${master}').disabled;`));
      await closeSystem();
      await openSystem('pmdg-737','Gear & flaps',{ 'flightControls.speedbrakeArmed':false, 'flightControls.speedbrakePercent':100,
        'flightControls.flapHandleIndex':1 });
      await deferReplies();
      const flapDisplay = () => evaluate(`return [document.querySelector('.flapValue').textContent,
        !!document.querySelector('.turning .flapValue'), document.querySelector('.detents .lit').textContent];`);
      const flapTravel = await evaluate("return document.querySelector('.flaprail .groove').getBoundingClientRect().width/4;");
      await swipe('.flaprail .flapPull',flapTravel,0);
      await reply(true);
      await fcuChange({ 'flightControls.flapHandleIndex':1 });
      assert.deepEqual(await flapDisplay(),['5',true,'1'],'the target stays visible while the observed detent is still 1');
      await fcuChange({ 'flightControls.flapHandleIndex':3 });
      assert.deepEqual(await flapDisplay(),['5',false,'5'],'flaps 5 confirmed');
      await swipe('.flaprail .flapPull',-flapTravel,0);
      await reply(false);
      assert.deepEqual(await flapDisplay(),['5',false,'5'],'rejection restores the actual detent');
      await evaluate('layoutTest.restoreCommands();');
      const brake = '[data-instrument="surfaces.spoilers.set"]';
      await fcuChange({ 'flightControls.speedbrakePercent':100 });
      assert.equal(await evaluate(`return document.querySelector('${brake} .positions [aria-pressed=true]').textContent;`), 'full');
      await hit(brake + ' .positions button:nth-child(2)');
      assert.deepEqual((await writes()).at(-1), { type:'canonical', commandId:'surfaces.spoilers.set', input:{ value:'half' } });
      await fcuChange({ 'flightControls.speedbrakePercent':62.5 });
      assert.equal(await evaluate(`return document.querySelector('${brake} .positions [aria-pressed=true]').textContent;`), 'half');
      await fcuChange({ 'flightControls.speedbrakePercent':50 });
      assert(await evaluate(`return !document.querySelector('${brake} [aria-pressed=true]');`), 'no selection between observed detents');
      await fcuChange({ 'flightControls.speedbrakeArmed':true, 'flightControls.speedbrakePercent':0 });
      assert(await evaluate(`return document.querySelector('${brake} .lbl').textContent.includes('Armed')
        && !document.querySelector('${brake} [aria-pressed=true]');`), 'armed does not imply stowed');
      await closeSystem();
      const a350 = 'inibuilds-a350-900';
      const lightsStart = await openSystem(a350,'Exterior lights',{
        'lights.logoMode':'on', 'lights.navMode':'off', 'lights.strobeMode':'on', 'lights.noseMode':'off',
        'lights.beacon':true, 'lights.landing':true, 'lights.wing':false,
      });
      await capture('a350-lights-390.png');
      for (const [kind,selected] of [['nav',0],['logo',2],['nose',0],['strobe',2]]) {
        const positions = '[data-instrument="lights.' + kind + 'Mode.set"] .positions button';
        assert.deepEqual(await evaluate(`return [...document.querySelectorAll('${positions}')].map(b=>b.getAttribute('aria-pressed'));`),
          [0,1,2].map(i=>String(i===selected)),kind + ' has three selectable positions');
        await hit(positions + ':nth-child(2)');
      }
      assert.deepEqual((await writes()).slice(lightsStart), Object.entries({nav:'nav2',logo:'auto',nose:'taxi',strobe:'auto'})
        .map(([kind,value])=>({type:'canonical',commandId:'lights.'+kind+'Mode.set',input:{value}})));
      await closeSystem();
      const gearStart = await openSystem(a350,'Gear & flaps',{
        'controls.flapsHandle':25, 'controls.spoilersArmed':false, 'controls.speedbrakePercent':0,
        'controls.autobrakeArmed':true, 'systems.busVoltage':28,
      });
      await capture('a350-gear-390.png');
      assert.equal(await evaluate("return document.querySelector('.flapValue').textContent;"), '1');
      await swipe('.flaprail .flapPull',await evaluate("return document.querySelector('.flaprail .groove').getBoundingClientRect().width/4;"),0);
      await hit('[data-instrument="surfaces.spoilersArmed.set"] .lever');
      const autoBrake = '[data-instrument="surfaces.autobrakeArmed.set"] button.pad';
      await hit(autoBrake);
      assert.deepEqual((await writes()).slice(gearStart), [
        { type:'canonical', commandId:'surfaces.flaps.set', input:{value:'2'} },
        { type:'canonical', commandId:'surfaces.spoilersArmed.set', input:{value:true} },
        { type:'canonical', commandId:'surfaces.autobrakeArmed.set', input:{value:false} },
      ]);
      await fcuChange({ 'controls.autobrakeArmed':null, 'controls.flapsHandle':null });
      assert(await evaluate(`return document.querySelector('${autoBrake}').disabled && !document.querySelector('.flapPull');`));
      await closeSystem();
      for (const name of ['Flight deck','Overhead']) {
        await openSystem('fbw-a32nx',name,{ 'cabin.seatBelts':true, 'lights.beacon':true });
        await closeSystem();
      }
      win.setContentSize(1440, 960);
      assert.deepEqual(errors, [], 'no custom panel browser errors');
      console.log(`[aircraft layout ${((performance.now() - layoutStartedAt) / 1000).toFixed(1)}s] Custom panels passed on desktop and simulated phones and tablets in both orientations.`);
      if (process.env.FF_CUSTOM_PANELS_ONLY !== '1') await checkNavigation();
    }
    async function checkPanelNavigation({ allFamilies, capture, click, state, setInput, swipe }) {
      for (const id of allFamilies ? ['pmdg-737','pmdg-777','fenix-a320','fbw-a32nx','inibuilds-a350-900'] : ['pmdg-737']) {
        for (const width of [1440,390,320]) {
          win.setContentSize(width,900);
          await evaluate(`await layoutTest.scenario(${JSON.stringify(id)});layoutTest.setPanelScope('read-only');layoutTest.controls.setAvailability({enabled:false,reason:'Pair this screen.'});await layoutTest.remount();document.getElementById('vue-main-root').scrollTop=0;`);
          await ready(`[data-aircraft-template="${templateFor(id)}"]`);
          await wait(150);
          assert.deepEqual(await state(),{view:'panels',cockpitVisible:false,panelsVisible:true,inertControls:true,inertPanels:false,presetSections:1,overflow:false,selected:'panels'}, id+'/'+width+': first arrival is panels-first');
          const adjustable = ['fenix-a320', 'fbw-a32nx', 'inibuilds-a350-900'].includes(id);
          if (adjustable) {
            assert(await evaluate(`return !document.querySelector('[data-lighting-combined]').open
              && document.querySelectorAll('[data-lighting-preset] button[type=submit]:disabled').length === 4;`),
              'the viewing-only fallback shows grouped lighting with no dispatch');
          }
          await evaluate("layoutTest.setPanelScope('full-control');layoutTest.controls.setAvailability({enabled:true});await layoutTest.settle();");
          await ready('[data-default-system-panel="Presets"]');
          await click('[data-default-system-panel="Presets"]');
          await ready('[data-panel-apply="configuration.lighting.cockpit"]');
          assert.equal((await state()).presetSections,0,'no duplicate preset section on an authorized screen');
          if (adjustable) {
            assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-panel-brightness]')]
              .filter(input => input.checkVisibility()).map(input => input.dataset.panelBrightness.split('.').pop());`),
            ['cockpit', 'flood', 'displays', 'all'], 'four independent lighting targets share one panel');
            if (id === 'fenix-a320' && width === 320) {
              const slider = '[data-panel-brightness="configuration.lighting.cockpit"]';
              await setInput('[data-panel-target="configuration.lighting.cockpit"]','50');
              const before = await evaluate('return layoutTest.sent.length;');
              await swipe(slider,48,0);
              assert(await evaluate(`const slider=document.querySelector('${slider}');
                return Number(slider.value)>50 && slider.value===document.querySelector('[data-panel-target="configuration.lighting.cockpit"]').value;`),
                'a phone swipe adjusts the corresponding brightness draft');
              assert.equal(await evaluate('return layoutTest.sent.length;'),before,'brightness waits for Apply');
            }
            for (const [target, value] of [['cockpit', 40], ['flood', 0], ['displays', 75], ['all', 30]]) {
              const commandId = 'configuration.lighting.' + target;
              await setInput('[data-panel-target="' + commandId + '"]', String(value));
              await click('[data-panel-apply="' + commandId + '"]');
              assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), {
                type: 'canonical', commandId, input: { value },
              }, id + '/' + width + ': ' + target + ' preserves its own requested target');
            }
            await capture(`lighting-${id}-${width}.png`);
          }
          const before = await evaluate('return layoutTest.sent.length;');
          const memory = await evaluate("return JSON.stringify({...sessionStorage});");
          await evaluate('document.getElementById("vue-main-root").scrollTop=250;'); await wait(100);
          assert.equal(await evaluate("return JSON.stringify({...sessionStorage});"),memory,'scrolling presets never overwrites cockpit section memory');
          await evaluate('document.getElementById("vue-main-root").scrollTop=0;');
          await capture(`panels-first-${id}-${width}.png`);
          await click('[data-aircraft-view="controls"]');
          assert.equal((await state()).cockpitVisible,true,'explicit view opens existing cockpit controls');
          assert.equal((await state()).panelsVisible,false,'presets have one primary location');
          const overflow = await evaluate(`const main=document.getElementById('vue-main-root');return {width:main.clientWidth,scrollWidth:main.scrollWidth,wide:[...main.querySelectorAll('*')].filter(element=>element.getBoundingClientRect().right>main.getBoundingClientRect().right+1 && getComputedStyle(element).overflowX==='visible').slice(0,8).map(element=>({tag:element.tagName,id:element.id,class:element.className,width:element.getBoundingClientRect().width}))};`);
          assert(overflow.scrollWidth <= overflow.width + 1,id+'/'+width+': cockpit fits the scrolling main region: '+JSON.stringify(overflow));
          assert.equal(await evaluate("return [...document.querySelectorAll('.aircraft-desktop-section-choices button')].some(b=>b.textContent.trim()==='Presets');"),false,'cockpit navigation lists its own systems');
          await capture(`cockpit-view-${id}-${width}.png`);
          if (id === 'pmdg-737' && width === 1440) {
            await evaluate(`const input=document.querySelector('input[aria-label="Set HEADING"]');window.savedCockpitInput=input;input.value='275';input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
            await click('[data-aircraft-view="panels"]'); await click('[data-aircraft-view="controls"]');
            assert(await evaluate("return savedCockpitInput===document.querySelector('input[aria-label=\"Set HEADING\"]') && savedCockpitInput.value==='275';"),'view changes retain cockpit input identity and draft');
          }
          await click('[data-aircraft-view="panels"]');
          await click('[aria-label="Find controls"]');
          assert.equal((await state()).view,'panels','catalogue discovery leaves the current view unchanged');
          await click('[data-aircraft-search-mode="page"]');
          assert.equal((await state()).view,'controls','Find controls reveals the cockpit surface');
          await evaluate(`const input=document.getElementById('aircraft-find-input');input.value='altitude';input.dispatchEvent(new Event('input',{bubbles:true}));await layoutTest.settle();`);
          assert(await evaluate("return !!document.querySelector('[data-aircraft-find-current]')?.getClientRects().length;"),'search selects a visible cockpit result');
          await click('[data-aircraft-view="panels"]');
          assert(await evaluate("return document.getElementById('aircraft-find-input').value==='' && !document.querySelector('[data-aircraft-find-current]') && document.querySelector('[aria-label=\"Find controls\"]').getAttribute('aria-expanded')==='false';"),'returning to Panels closes search and clears its hidden result');
          await evaluate("document.getElementById('aircraft-panels-tab').focus();");
          win.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});await wait(80);
          assert.equal((await state()).view,'controls','arrow key selects the next view');
          assert.equal(await evaluate('return document.activeElement.id;'),'aircraft-cockpit-tab','arrow key keeps focus on the selected tab');
          assert.equal(await evaluate(`return layoutTest.sent.slice(${before}).filter(message=>!String(message.type).startsWith('request')).length;`),0,'navigation and search send no aircraft commands');
        }
      }
      assert(await evaluate("const panel=document.getElementById('aircraft-cockpit-view');const control=[...panel.querySelectorAll('input:not(:disabled),button:not(:disabled)')].find(element=>element.getClientRects().length);control?.focus();return !!control && document.activeElement===control;"),'the old cockpit owns actual native focus before changing aircraft');
      await evaluate("await layoutTest.scenario('pmdg-777');await layoutTest.settle();");
      await ready('[data-aircraft-template="pmdg-777"]');
      assert.equal((await state()).view,'panels','changing aircraft returns to Panels without remounting the page');
      assert.equal(await evaluate('return document.activeElement.id;'),'aircraft-panels-tab','aircraft changes restore focus when the old cockpit control disappears');
      // A quick view change can cancel the first section restoration before its
      // timer fires. Reopening controls must still restore the remembered system.
      await evaluate(`await layoutTest.scenario('pmdg-737');await layoutTest.remount();
        const {aircraftSectionStorageKey}=await import('/frontend/src/vue/components/aircraft-specific/aircraft-section-memory.js');
        sessionStorage.setItem(aircraftSectionStorageKey(layoutTest.specific.activeProfileKey),'radios');
        document.querySelector('[data-aircraft-view="controls"]').click();await layoutTest.settle();
        document.querySelector('[data-aircraft-view="panels"]').click();await layoutTest.settle();`);
      await click('[data-aircraft-view="controls"]');
      assert.equal(await settled("return document.querySelector('.aircraft-desktop-section-choices [aria-current=\"location\"]')?.textContent.trim();", label => label === 'NAV'),'NAV','cancelled section restoration remains retryable when reopening controls');
      assert.deepEqual(errors,[],'panels-first views have no browser errors');
      console.log(`Panels-first Aircraft passed: ${allFamilies ? 'five aircraft families' : 'PMDG 737'} at desktop/390px/320px; view selection, hidden controls, one preset section, untouched section memory, retained drafts, visible search, keyboard navigation, aircraft-change focus and no navigation dispatch.`);
    }
    if (process.env.FF_AIRCRAFT_PRESETS_ONLY === '1' || process.env.FF_CUSTOM_PANELS_ONLY === '1' || process.env.FF_PRESET_GRID_ONLY === '1') {
      await checkPanelsFirstViews();
      win.destroy();app.exit(0);return;
    }
    await evaluate("document.querySelector('[data-aircraft-view=controls]').click();await layoutTest.settle();");
    if (process.env.FF_THROTTLE_STYLES_ONLY === '1') {
      await checkThrottleStyles();
      assert.deepEqual(errors, [], 'Throttle styles have no browser errors');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_NUMERIC_DRAFTS_ONLY === '1') {
      await checkMountedNumericDrafts({ evaluate });
      assert.deepEqual(errors, [], 'Mounted numeric drafts have no browser errors');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_AIRCRAFT_SECTIONS_ONLY === '1') {
      await require('./aircraft-section-browser-checks')({ win, evaluate, settled, wait, output: OUTPUT });
      assert.deepEqual(errors, [], 'Aircraft section navigation has no browser errors');
      win.destroy(); app.exit(0); return;
    }
    // X-Plane ToLiss A320neo page: its own FCU, EFIS and systems sections,
    // readouts that follow the readback, and phone-sized controls.
    async function checkTolissPage() {
      await evaluate(`await layoutTest.scenario(${JSON.stringify(TOLISS)}); await layoutTest.remountCockpit();`);
      await ready(`[data-aircraft-template="${TOLISS_INTEGRATION}"]`);
      for (const width of [1440, 390, 320]) {
        win.setContentSize(width, 1000); await wait(150);
        const layout = await settled(`
          const page = document.querySelector('[data-aircraft-template="${TOLISS_INTEGRATION}"]');
          const visible = element => element.getClientRects().length > 0;
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            sections: ['toliss-fcu', 'toliss-efis', 'toliss-overhead'].filter(id => document.getElementById(id)),
            sharedAvionics: [...document.querySelectorAll('[data-aircraft-template]')].map(element => element.dataset.aircraftTemplate),
            targets: [...page.querySelectorAll('input[id^="toliss-target-"]')].map(input => ({ id: input.id, value: input.value,
              disabled: input.disabled, height: input.getBoundingClientRect().height })),
            smallButtons: [...page.querySelectorAll('button')].filter(visible)
              .filter(button => button.getBoundingClientRect().height < 32).map(button => button.textContent.trim()),
            enabledButtons: [...page.querySelectorAll('button:not(:disabled)')].filter(visible).length,
            objectText: /object Object/i.test(page.textContent),
            pressed: [...page.querySelectorAll('[data-aircraft-control-group] button[aria-pressed="true"]')]
              .map(button => button.closest('[data-aircraft-control-group]').dataset.aircraftControlGroup + ':' + button.textContent.trim()),
          };`, value => !value.overflow);
        assert.equal(layout.overflow, false, `ToLiss ${width}: no horizontal overflow`);
        assert.deepEqual(layout.sections, ['toliss-fcu', 'toliss-efis', 'toliss-overhead'], `ToLiss ${width}: page sections`);
        assert.deepEqual(layout.sharedAvionics, [TOLISS_INTEGRATION], `ToLiss ${width}: one aircraft page, no shared avionics cards`);
        assert.deepEqual(layout.targets.map(target => target.id), ['toliss-target-speed', 'toliss-target-heading', 'toliss-target-altitude', 'toliss-target-vertical-speed']);
        assert.ok(layout.targets.every(target => target.height >= 44), `ToLiss ${width}: target inputs keep touch height`);
        assert.ok(layout.enabledButtons > 40, `ToLiss ${width}: controls are available on a connected aircraft`);
        await ready('[data-aircraft-template="toliss-a320-family"] [data-aircraft-command="flightGuidance.autothrust.toggle"]:enabled');
        assert.deepEqual(layout.smallButtons, [], `ToLiss ${width}: buttons keep their touch height`);
        assert.equal(layout.objectText, false, `ToLiss ${width}: every readout shows a cockpit value`);
        for (const expected of ['flightGuidance.ap1:OFF', 'flightGuidance.fd1:ON', 'controls.parkingBrake:ON', 'lights.beacon:ON']) {
          assert.ok(layout.pressed.includes(expected), `ToLiss ${width}: ${expected} follows the readback (${layout.pressed.join(', ')})`);
        }
        for (const [index, offset] of [0, 1, 2, 3].map(n => [n, n * 1000])) {
          await evaluate(`window.scrollTo(0, ${offset});`); await wait(120);
          await win.webContents.capturePage(); await wait(60);
          fs.writeFileSync(path.join(OUTPUT, `toliss-a320-${width}-${index}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate('window.scrollTo(0, 0);');
      }
      // A Mach speed window and TRK-FPA refuse knots, heading and V/S entries; altitude stays available.
      const targetState = async (values) => {
        await evaluate(`window.layoutTest.setAircraftValues(${JSON.stringify(values)}); await window.layoutTest.settle();`);
        return settled(`return [...document.querySelectorAll('[data-aircraft-template="${TOLISS_INTEGRATION}"] input[id^="toliss-target-"]')]
          .map(input => { const form = input.closest('form');
            return { id: input.id.replace('toliss-target-', ''), disabled: input.disabled, value: input.value,
              shown: form.querySelector('.font-mono').textContent.replace(/\\s+/g, ' ').trim(), status: form.querySelector('p').textContent.trim() }; });`,
        state => state.length === 4);
      };
      const blocked = await targetState({ 'fcu.speedIsMach': true, 'fcu.trackMode': true });
      assert.deepEqual(blocked.map(({ id, disabled, value, shown, status }) => [id, disabled, value, shown, status]), [
        ['speed', true, '', 'MACH MANAGED', 'The FCU speed window shows Mach.'],
        ['heading', true, '', 'TRK', 'The FCU is in TRK-FPA.'],
        ['altitude', false, '37000', blocked[2].shown, blocked[2].status],
        ['vertical-speed', true, '', 'FPA', 'The FCU is in TRK-FPA.'],
      ]);
      const restored = await targetState({ 'fcu.speedIsMach': false, 'fcu.trackMode': false });
      assert.ok(restored.every(target => !target.disabled), 'knots, HDG and V/S entries return with the windows');
      assert.equal(restored.find(target => target.id === 'heading').value, '160');
      assert.deepEqual(errors, [], 'ToLiss page has no browser runtime errors');
      win.setContentSize(1440, 1000);
      await evaluate("await layoutTest.scenario('pmdg-737'); await layoutTest.remount();");
    }
    // X-Plane Zibo 737-800X page: MCP, EFIS, brakes, exterior and overhead
    // sections, readouts that follow the readback, and window-state blocking.
    async function checkZiboPage() {
      const page = `[data-aircraft-template="${ZIBO_INTEGRATION}"]`;
      const sections = ['zibo-mcp', 'zibo-efis', 'zibo-brakes', 'zibo-exterior', 'zibo-overhead'];
      await evaluate(`await layoutTest.scenario(${JSON.stringify(ZIBO)}); await layoutTest.remountCockpit();`);
      await ready(page);
      for (const width of [1440, 390, 320]) {
        win.setContentSize(width, 1000); await wait(150);
        const layout = await settled(`
          const page = document.querySelector('${page}');
          const visible = element => element.getClientRects().length > 0;
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            sections: ${JSON.stringify(sections)}.filter(id => document.getElementById(id)),
            sharedAvionics: [...document.querySelectorAll('[data-aircraft-template]')].map(element => element.dataset.aircraftTemplate),
            targets: [...page.querySelectorAll('input[id^="zibo-target-"]')].map(input => ({ id: input.id,
              height: input.getBoundingClientRect().height })),
            smallButtons: [...page.querySelectorAll('button')].filter(visible)
              .filter(button => button.getBoundingClientRect().height < 32).map(button => button.textContent.trim()),
            enabledButtons: [...page.querySelectorAll('button:not(:disabled)')].filter(visible).length,
            objectText: /object Object|undefined|NaN/.test(page.textContent),
            pressed: [...page.querySelectorAll('[data-aircraft-control-group] button[aria-pressed="true"], button[data-aircraft-control-group][aria-pressed="true"]')]
              .map(button => button.closest('[data-aircraft-control-group]').dataset.aircraftControlGroup + ':' + button.textContent.trim()),
          };`, value => !value.overflow);
        assert.equal(layout.overflow, false, `Zibo ${width}: no horizontal overflow`);
        assert.deepEqual(layout.sections, sections, `Zibo ${width}: page sections`);
        assert.deepEqual(layout.sharedAvionics, [ZIBO_INTEGRATION], `Zibo ${width}: one aircraft page, no shared avionics cards`);
        assert.deepEqual(layout.targets.map(target => target.id.replace('zibo-target-', '')),
          ['speed', 'heading', 'altitude', 'vertical-speed', 'course-captain', 'course-first-officer']);
        assert.ok(layout.targets.every(target => target.height >= 44), `Zibo ${width}: target inputs keep touch height`);
        assert.ok(layout.enabledButtons > 60, `Zibo ${width}: controls are available on a connected aircraft (${layout.enabledButtons})`);
        assert.deepEqual(layout.smallButtons, [], `Zibo ${width}: buttons keep their touch height`);
        assert.equal(layout.objectText, false, `Zibo ${width}: every readout shows a cockpit value`);
        for (const expected of ['flightGuidance.cmdA:OFF', 'flightGuidance.fdCaptain:ON', 'controls.parkingBrake:ON',
          'controls.autobrake:OFF', 'lights.beacon:ON', 'lights.position:STEADY', 'lights.landing:OFF',
          'lights.landingRetractableLeft:RETRACT', 'cabin.seatBelts:ON', 'flightGuidance.mode.headingSelect:HDG SEL']) {
          assert.ok(layout.pressed.includes(expected), `Zibo ${width}: ${expected} follows the readback (${layout.pressed.join(', ')})`);
        }
        for (const [index, offset] of [0, 1, 2, 3, 4].map(n => [n, n * 1000])) {
          await evaluate(`window.scrollTo(0, ${offset});`); await wait(120);
          await win.webContents.capturePage(); await wait(60);
          fs.writeFileSync(path.join(OUTPUT, `zibo-737-800-${width}-${index}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate('window.scrollTo(0, 0);');
      }
      const targetState = async (values) => {
        await evaluate(`window.layoutTest.setAircraftValues(${JSON.stringify(values)}); await window.layoutTest.settle();`);
        return settled(`const page = document.querySelector('${page}');
          return {
            targets: Object.fromEntries([...page.querySelectorAll('input[id^="zibo-target-"]')].map(input => { const form = input.closest('form');
              return [input.id.replace('zibo-target-', ''), { disabled: input.disabled, value: input.value,
                shown: form.querySelector('.font-mono').textContent.replace(/\\s+/g, ' ').trim(), status: form.querySelector('p').textContent.trim() }]; })),
            qnh: [...page.querySelectorAll('[data-zibo-efis] form input')].map(input => [input.getAttribute('aria-label'), input.value, input.disabled]),
          };`, state => Object.keys(state.targets).length === 6);
      };
      // The parked fixture: V/S window closed, both altimeters in inches.
      const parked = await targetState({});
      assert.deepEqual(parked.targets['vertical-speed'], { disabled: true, value: '', shown: 'BLANK', status: 'The MCP V/S window is closed.' });
      assert.deepEqual([parked.targets.speed.value, parked.targets.heading.shown, parked.targets.altitude.value], ['150', '160 °', '10000']);
      assert.deepEqual(parked.qnh, [['Captain QNH in inHg', '29.92', false], ['First officer QNH in inHg', '29.92', false]]);
      // A Mach window, then a blank window, refuse knots; the hPa unit switches the QNH entry.
      const mach = await targetState({ 'mcp.speed': 0.78 });
      assert.deepEqual(mach.targets.speed, { disabled: true, value: '', shown: 'MACH', status: 'The MCP speed window shows Mach.' });
      const blank = await targetState({ 'mcp.speed': 150, 'mcp.speedWindowOpen': false, 'baro.captain.unitHpa': true });
      assert.deepEqual(blank.targets.speed, { disabled: true, value: '', shown: 'BLANK', status: 'The MCP speed window is blank.' });
      assert.deepEqual(blank.qnh[0], ['Captain QNH in hPa', '1013', false]);
      const restored = await targetState({ 'mcp.speedWindowOpen': true, 'mcp.verticalSpeedWindowOpen': true, 'baro.captain.unitHpa': false });
      assert.ok(Object.values(restored.targets).every(target => !target.disabled), 'every MCP entry returns with its window');
      assert.equal(restored.targets.speed.value, '150');
      assert.deepEqual(errors, [], 'Zibo page has no browser runtime errors');
      win.setContentSize(1440, 1000);
      await evaluate("await layoutTest.scenario('pmdg-737'); await layoutTest.remount();");
    }
    // X-Plane stock 737-800 and A330-300 pages: sections, readouts that follow
    // the readback, phone-sized controls and window-state blocking.
    async function checkStockXplanePage({ name, scenario, template, prefix, sections, targets, pressed, blocked }) {
      const page = `[data-aircraft-template="${template}"]`;
      await evaluate(`await layoutTest.scenario(${JSON.stringify(scenario)}); await layoutTest.remountCockpit();`);
      await ready(page);
      for (const width of [1440, 390, 320]) {
        win.setContentSize(width, 1000); await wait(150);
        const layout = await settled(`
          const page = document.querySelector('${page}');
          const visible = element => element.getClientRects().length > 0;
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            sections: ${JSON.stringify(sections)}.filter(id => document.getElementById(id)),
            sharedAvionics: [...document.querySelectorAll('[data-aircraft-template]')].map(element => element.dataset.aircraftTemplate),
            targets: [...page.querySelectorAll('input[id^="${prefix}-target-"]')].map(input => ({ id: input.id,
              height: input.getBoundingClientRect().height })),
            smallButtons: [...page.querySelectorAll('button')].filter(visible)
              .filter(button => button.getBoundingClientRect().height < 32).map(button => button.textContent.trim()),
            enabledButtons: [...page.querySelectorAll('button:not(:disabled)')].filter(visible).length,
            objectText: /object Object|undefined|NaN/.test(page.textContent),
            pressed: [...page.querySelectorAll('[data-aircraft-control-group] button[aria-pressed="true"], button[data-aircraft-control-group][aria-pressed="true"]')]
              .map(button => button.closest('[data-aircraft-control-group]').dataset.aircraftControlGroup + ':' + button.textContent.trim()),
          };`, value => !value.overflow);
        assert.equal(layout.overflow, false, `${name} ${width}: no horizontal overflow`);
        assert.deepEqual(layout.sections, sections, `${name} ${width}: page sections`);
        assert.deepEqual(layout.sharedAvionics, [template], `${name} ${width}: one aircraft page, no shared avionics cards`);
        assert.deepEqual(layout.targets.map(target => target.id.replace(`${prefix}-target-`, '')), targets);
        assert.ok(layout.targets.every(target => target.height >= 44), `${name} ${width}: target inputs keep touch height`);
        assert.ok(layout.enabledButtons > 60, `${name} ${width}: controls are available on a connected aircraft (${layout.enabledButtons})`);
        assert.deepEqual(layout.smallButtons, [], `${name} ${width}: buttons keep their touch height`);
        assert.equal(layout.objectText, false, `${name} ${width}: every readout shows a cockpit value`);
        for (const expected of pressed) {
          assert.ok(layout.pressed.includes(expected), `${name} ${width}: ${expected} follows the readback (${layout.pressed.join(', ')})`);
        }
        for (const [index, offset] of [0, 1, 2, 3, 4].map(n => [n, n * 1000])) {
          await evaluate(`window.scrollTo(0, ${offset});`); await wait(120);
          await win.webContents.capturePage(); await wait(60);
          fs.writeFileSync(path.join(OUTPUT, `${template}-${width}-${index}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate('window.scrollTo(0, 0);');
      }
      const targetState = async (values) => {
        await evaluate(`window.layoutTest.setAircraftValues(${JSON.stringify(values)}); await window.layoutTest.settle();`);
        return settled(`const page = document.querySelector('${page}');
          return Object.fromEntries([...page.querySelectorAll('form input')].map(input => { const form = input.closest('form');
            return [(input.id || input.getAttribute('aria-label')).replace('${prefix}-target-', ''), { disabled: input.disabled, value: input.value,
              shown: form.querySelector('.font-mono')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
              status: (form.querySelector('p') || form.nextElementSibling)?.textContent.trim() }]; }));`,
        state => Object.keys(state).length >= targets.length);
      };
      for (const { values, expected, restore } of blocked) {
        const state = await targetState(values);
        for (const [id, want] of Object.entries(expected)) {
          for (const [key, value] of Object.entries(want)) assert.equal(state[id]?.[key], value, `${name}: ${id} ${key}`);
        }
        const restored = await targetState(restore);
        assert.ok(Object.keys(expected).every(id => !restored[id].disabled), `${name}: entries return with their windows`);
      }
      assert.deepEqual(errors, [], `${name} page has no browser runtime errors`);
      win.setContentSize(1440, 1000);
      await evaluate("await layoutTest.scenario('pmdg-737'); await layoutTest.remount();");
    }
    const checkStock737Page = () => checkStockXplanePage({
      name: 'Stock 737', scenario: STOCK_737, template: STOCK_737_INTEGRATION, prefix: 'stock-737',
      sections: ['stock-737-mcp', 'stock-737-efis', 'stock-737-brakes', 'stock-737-exterior', 'stock-737-overhead'],
      targets: ['speed', 'heading', 'altitude', 'vertical-speed', 'course-captain', 'course-first-officer'],
      pressed: ['flightGuidance.cmdA:OFF', 'flightGuidance.fdCaptain:ON', 'flightGuidance.disengageBar:RAISE', 'controls.parkingBrake:ON',
        'controls.autobrake:OFF', 'lights.beacon:ON', 'lights.position:STEADY', 'lights.landing:OFF', 'cabin.seatBelts:ON',
        'navigation.captain.mode:MAP', 'flightGuidance.mode.headingSelect:HDG SEL'],
      blocked: [
        { values: { 'mcp.speedIsMach': true }, restore: { 'mcp.speedIsMach': false },
          expected: { speed: { disabled: true, value: '', shown: 'MACH', status: 'The MCP speed window shows Mach.' } } },
        { values: { 'mcp.speedWindowOpen': false, 'baro.captain.unitHpa': true }, restore: { 'mcp.speedWindowOpen': true, 'baro.captain.unitHpa': false },
          expected: { speed: { disabled: true, shown: 'BLANK', status: 'The MCP speed window is blank.' },
            'Captain QNH in inHg': { disabled: true, value: '', status: 'The baro reference is set to hPa.' } } },
      ],
    });
    const checkStockA330Page = () => checkStockXplanePage({
      name: 'Stock A330', scenario: STOCK_A330, template: STOCK_A330_INTEGRATION, prefix: 'stock-a330',
      sections: ['stock-a330-fcu', 'stock-a330-efis', 'stock-a330-brakes', 'stock-a330-exterior', 'stock-a330-overhead'],
      targets: ['speed', 'heading', 'altitude', 'vertical-speed'],
      pressed: ['flightGuidance.ap1:OFF', 'flightGuidance.fd1:ON', 'flightGuidance.headingReference:HDG V/S', 'controls.parkingBrake:ON',
        'controls.autobrake:OFF', 'lights.beacon:ON', 'lights.strobe:AUTO', 'lights.nose:OFF', 'cabin.seatBelts:ON',
        'navigation.captain.mode:NAV', 'navigation.captain.range:20'],
      blocked: [
        // Managed speed dashes the window; TRK-FPA refuses heading and V/S, while altitude stays available.
        { values: { 'fcu.speedDashed': true, 'fcu.trackMode': true }, restore: { 'fcu.speedDashed': false, 'fcu.trackMode': false },
          expected: { speed: { disabled: true, value: '', shown: '---', status: 'The FCU speed window shows dashes.' },
            heading: { disabled: true, shown: 'TRK', status: 'The FCU is in TRK-FPA.' },
            altitude: { disabled: false, value: '10000' },
            'vertical-speed': { disabled: true, shown: 'FPA', status: 'The FCU is in TRK-FPA.' } } },
        { values: { 'fcu.headingDashed': true, 'fcu.speedIsMach': true }, restore: { 'fcu.headingDashed': false, 'fcu.speedIsMach': false },
          expected: { heading: { disabled: true, shown: '---', status: 'The FCU heading window shows dashes.' },
            speed: { disabled: true, shown: 'MACH', status: 'The FCU speed window shows Mach.' } } },
      ],
    });
    if (process.env.FF_STOCK_XPLANE_LAYOUT_ONLY === '1') {
      await checkStock737Page();
      await checkStockA330Page();
      console.log('Stock 737-800 and A330-300 pages passed at 1440/390/320px: sections, readouts, no shared avionics, no overflow, touch-height targets and buttons, and FCU, MCP and QNH window blocking.');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_ZIBO_LAYOUT_ONLY === '1') {
      await checkZiboPage();
      console.log('Zibo 737-800X page passed at 1440/390/320px: sections, readouts, no shared avionics, no overflow, touch-height targets and buttons, speed, V/S and QNH window blocking.');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_TOLISS_LAYOUT_ONLY === '1') {
      await checkTolissPage();
      console.log('ToLiss A320neo page passed at 1440/390/320px: sections, readouts, no shared avionics, no overflow, touch-height targets and buttons, Mach and TRK-FPA entry blocking.');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_A32X_LAYOUT_ONLY === '1') {
      for (const id of INCLUDED_A32X) {
        await evaluate(`await layoutTest.cockpitScenario(${JSON.stringify(id)});`);
        await ready('[data-aircraft-template="microsoft-inibuilds-a32x"]');
        for (const width of [1440, 390]) {
          win.setContentSize(width, 1000); await wait(150);
          await evaluate(`document.querySelector('[data-aircraft-template="microsoft-inibuilds-a32x"]').scrollIntoView({ behavior: 'instant' });`);
          const layout = await evaluate(`return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            targets: [...document.querySelectorAll('[data-microsoft-inibuilds-a32x-selector] input')].map(input => ({ value: input.value, disabled: input.disabled, height: input.getBoundingClientRect().height })),
            vs: document.querySelector('[data-microsoft-inibuilds-a32x-selector="vertical-speed"]').textContent,
            fd: document.querySelector('[data-microsoft-inibuilds-a32x-mode="fd"]').textContent,
          };`);
          assert.equal(layout.overflow, false, `${id} ${width}: no horizontal overflow`);
          assert.deepEqual(layout.targets.map(target => target.value), ['151', '278', '11000', '0']);
          assert.ok(layout.targets.every(target => !target.disabled && target.height >= 44));
          assert.match(layout.fd, /FD CAPT/);
          assert.doesNotMatch(layout.vs, /-700/, 'generic VS disagreement cannot overwrite the native FCU display');
          fs.writeFileSync(path.join(OUTPUT, `${id}-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      assert.deepEqual(errors, [], 'Included Airbus panels have no browser runtime errors');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_PUSHBACK_E2E === '1') {
      await require('./pushback-e2e-browser')({ win, evaluate, ready, settled, wait, output: OUTPUT });
      assert.deepEqual(errors, [], 'Real-controller pushback journey has no browser errors');
      win.destroy(); app.exit(0); return;
    }
    if (process.env.FF_PUSHBACK_LAYOUT_ONLY === '1') {
      await require('./pushback-browser-checks')({ win, evaluate, ready, settled, wait, output: OUTPUT });
      assert.deepEqual(errors, [], 'Pushback has no browser runtime errors');
      win.destroy(); app.exit(0); return;
    }
    if (!process.env.FF_CDU_LAYOUT_ONLY && !process.env.FF_AIRCRAFT_TOOLS_ONLY
      && !process.env.FF_AUTOTAXI_LAYOUT_ONLY && !process.env.FF_A380_LAYOUT_ONLY) {
      await require('./pmdg-sdk-setup-browser-checks')({ win, evaluate, ready, settled, output: OUTPUT });
      if (process.env.FF_PMDG_SDK_LAYOUT_ONLY === '1') {
        assert.deepEqual(errors, [], 'PMDG setup has no runtime errors');
        win.destroy(); app.exit(0); return;
      }
    }
    if (!AUTOTAXI_FIXTURE && !process.env.FF_CDU_LAYOUT_ONLY && !process.env.FF_AIRCRAFT_TOOLS_ONLY && !process.env.FF_AUTOTAXI_LAYOUT_ONLY) {
      await evaluate(`await layoutTest.cockpitScenario(${JSON.stringify(A380)});`);
      await ready('[data-aircraft-template="inibuilds-a380"]');
      for (const width of [1440, 390, 320]) {
        win.setContentSize(width, 1000); await wait(150);
        await evaluate(`document.querySelector('[data-aircraft-template="inibuilds-a380"]').scrollIntoView({ behavior: 'instant' });`);
        const layout = await evaluate(`return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          groups: document.querySelectorAll('[data-aircraft-template="inibuilds-a380"] [data-aircraft-control-group]').length,
          presets: document.querySelectorAll('[data-aircraft-presets-section]').length,
          duplicateLights: document.querySelectorAll('[data-exterior-light-controls]').length,
          // The shared section bar has its own size and state checks in the section navigation suite.
          buttons: [...document.querySelectorAll('[data-aircraft-template="inibuilds-a380"] button')].filter(button => !button.closest('[data-aircraft-section-ribbon]')).map(button => ({ height: button.getBoundingClientRect().height, disabled: button.disabled, targetSubmit: button.matches('[data-a380-fcu-targets] button[type="submit"]') })),
        };`);
        assert.equal(layout.overflow, false, `A380 ${width}: no horizontal overflow`);
        assert.equal(layout.groups, 40); assert.equal(layout.presets, 1); assert.equal(layout.duplicateLights, 0);
        assert.ok(layout.buttons.every(button => button.height >= 44 && (button.targetSubmit ? button.disabled : !button.disabled)));
        fs.writeFileSync(path.join(OUTPUT, `inibuilds-a380-${width}.png`), (await win.webContents.capturePage()).toPNG());
        await evaluate(`document.querySelector('[data-com-radios]').scrollIntoView({ behavior: 'instant' });`);
        const radioLayout = await evaluate(`return {
          count: document.querySelectorAll('[data-com-radio]').length,
          overflow: document.documentElement.scrollWidth > innerWidth,
          controls: [...document.querySelectorAll('[data-com-radios] button, [data-com-radios] input')].map(item => ({ height: item.getBoundingClientRect().height, disabled: item.disabled })),
        };`);
        assert.equal(radioLayout.count, 2); assert.equal(radioLayout.overflow, false);
        assert.ok(radioLayout.controls.every(item => item.height >= 44 && !item.disabled));
        fs.writeFileSync(path.join(OUTPUT, `inibuilds-a380-radios-${width}.png`), (await win.webContents.capturePage()).toPNG());
        if (width === 1440 || width === 320) {
          await evaluate(`document.querySelector('#a380-air').scrollIntoView({ behavior: 'instant' });`);
          fs.writeFileSync(path.join(OUTPUT, `inibuilds-a380-systems-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      for (const [name, value] of [['speed', 250], ['heading', 90], ['altitude', 12300], ['verticalSpeed', -1000]]) {
        await evaluate(`const input = document.querySelector('#a380-${name}-target'); input.value = '${value}'; input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();
          document.querySelector('[data-a380-target="${name}"]').requestSubmit(); await layoutTest.settle();`);
        assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: `flightGuidance.${name}.set`, input: { value } });
      }
      await evaluate(`layoutTest.setAircraftValues({ 'flightGuidance.speedValue': 0.82, 'flightGuidance.trackFpa': true }); await layoutTest.settle();`);
      assert.equal(await evaluate(`return ['speed', 'heading', 'verticalSpeed'].every(id => document.querySelector('#a380-' + id + '-target').disabled);`), true, 'Mach/TRK/FPA cannot receive knots/heading/V/S targets');
      await evaluate(`layoutTest.setAircraftValues({ 'flightGuidance.speedValue': 200, 'flightGuidance.trackFpa': false, 'flightGuidance.verticalSpeedDashed': true }); await layoutTest.settle();`);
      assert.equal(await evaluate(`return document.querySelector('#a380-verticalSpeed-target').disabled;`), true, 'hidden V/S is not an active numeric target');
      assert.match(await evaluate(`return document.querySelector('[data-a380-target="verticalSpeed"]').textContent;`), /-----/);
      await evaluate(`document.querySelector('[data-a380-target="verticalSpeed"] button[type="button"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type:'canonical',commandId:'flightGuidance.verticalSpeed.reveal',input:{} });
      await evaluate(`layoutTest.setAircraftValues({ 'flightGuidance.verticalSpeedDashed': false }); await layoutTest.settle();`);
      await evaluate(`document.querySelector('[aria-label="Nose TAXI"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: 'lights.noseMode.set', input: { value: 'taxi' } });
      for (const [label, commandId, value] of [['Flap lever FULL', 'surfaces.flaps.set', 'full'], ['Speedbrake lever HALF', 'surfaces.spoilers.set', 'half'], ['Ground spoilers ARM', 'surfaces.spoilersArmed.set', true]]) {
        await evaluate(`document.querySelector('[aria-label="${label}"]').click(); await layoutTest.settle();`);
        assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId, input: { value } });
      }
      await evaluate(`document.querySelector('[aria-label="Flight director OFF"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: 'flightGuidance.flightDirector.set', input: { value: false } });
      for (const [label, command, input] of [['AP 1 ON','autopilot1.set',{value:true}], ['AP 2 OFF','autopilot2.set',{value:false}],
        ['LOC ON','localizer.set',{value:true}], ['APPR ON','approach.set',{value:true}], ['A/THR Press','autothrust.toggle',{}],
        ['ALT hold Press','altitudeHold.engage',{}], ['HDG / TRK TRK','headingReference.set',{value:'trk'}]]) {
        await evaluate(`document.querySelector('[aria-label="${label}"]').click(); await layoutTest.settle();`);
        assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type:'canonical',commandId:'flightGuidance.' + command,input });
      }
      await evaluate(`document.querySelector('[aria-label="Seat belts AUTO"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: 'cabin.seatBelts.set', input: { value: 'auto' } });
      await evaluate(`document.querySelector('[aria-label="Engine 4 bleed ON"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: 'systems.engineBleed4.set', input: { value: 'on' } });
      await evaluate(`document.querySelector('[aria-label="APU master ON"]').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { control: 'aircraft-specific', operation: 'execute', actionId: 'systems.apuMaster.on' });
      for (const index of [1, 2]) {
        await evaluate(`const input = document.querySelector('#com-${index}-frequency'); input.value = '118.005'; input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();
          document.querySelector('[aria-label="Set COM ${index} standby frequency"]').click(); await layoutTest.settle();`);
        assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: `radios.com${index}.setStandby`, input: { value: 118.005 } });
      }
      await evaluate(`layoutTest.controls.setAvailability({ enabled: false, reason: 'Connection lost' }); await layoutTest.settle();`);
      assert.equal(await evaluate(`return [...document.querySelectorAll('[data-com-radios] button, [data-com-radios] input')].every(item => item.disabled);`), true, 'A380 disconnect disables radio writes');
      assert.equal(await evaluate(`return [...document.querySelectorAll('[data-aircraft-template="inibuilds-a380"] [data-aircraft-control-group] button')].every(button => button.disabled);`), true, 'A380 disconnect disables cockpit writes');
      if (process.env.FF_A380_LAYOUT_ONLY === '1') {
        assert.deepEqual(errors, []); console.log('A380 layout and command dispatch passed at 1440, 390 and 320px.'); app.exit(0); return;
      }
      await evaluate(`await layoutTest.cockpitScenario('pmdg-737');`);
      await ready('[data-aircraft-template="pmdg-737"]');
    }
    if (AUTOTAXI_FIXTURE) {
      await evaluate(`await layoutTest.cockpitScenario('generic');
        const panel = document.querySelector('#aircraft-page-autotaxi'); panel.open = true;
        for (const [placeholder, value] of [['YMML', 'YMML'], ['16', '16']]) {
          const input = panel.querySelector('input[placeholder="' + placeholder + '"]');
          input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        layoutTest.setTaxiState({ canGuide: true }); await layoutTest.settle();
        panel.querySelector('[data-taxi-show-route]').click(); await layoutTest.settle();
        window.oldTaxiPreview = layoutTest.taxiReplies.findLast(message => message.preview);`);
      assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure'));`), true, 'lifecycle fixture starts with a preview');
      await evaluate(`layoutTest.setTaxiState({ sceneKey: null, aircraft: null }); await layoutTest.settle();`);
      assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure'));`), false, 'backend geometry invalidation clears a preview even when the profile is unchanged');
      await evaluate(`document.querySelector('[data-taxi-show-route]').click(); await layoutTest.settle();
        window.oldTaxiPreview = layoutTest.taxiReplies.findLast(message => message.preview);
        layoutTest.taxiDisconnect(); layoutTest.taxiReply(window.oldTaxiPreview); await layoutTest.settle();`);
      assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure'));`), false, 'disconnect discards cached and late route previews');
      assert.equal(await evaluate(`return document.querySelector('[data-taxi-show-route]').disabled;`), true, 'a late response cannot restore readiness while disconnected');
      await evaluate(`layoutTest.setTaxiState({ sceneKey: null, aircraft: null });
        layoutTest.taxiReconnect(); await layoutTest.settle();
        layoutTest.taxiReply(window.oldTaxiPreview); await layoutTest.settle();`);
      assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure'));`), false, 'reconnect rejects previous connection responses');
      assert.doesNotMatch(await evaluate(`return document.querySelector('#aircraft-page-autotaxi').textContent;`), /Connection lost/, 'fresh status replaces the disconnect notice');
      await evaluate(`await layoutTest.remountCockpit(); layoutTest.taxiReply(window.oldTaxiPreview); await layoutTest.settle();`);
      assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure'));`), false, 'a remounted panel rejects previous mount responses for the same profile');
      for (const id of AUTOTAXI_AIRCRAFT) {
        await evaluate(`await layoutTest.cockpitScenario(${JSON.stringify(id)}); layoutTest.taxiReconnect(); await layoutTest.settle();`);
        await ready(id === 'generic' ? '[data-aircraft-page-mode="generic"]' : `[data-aircraft-template="${templateFor(id)}"]`);
        await ready('#aircraft-page-autotaxi');
        await wait(300);
        assert.equal(await evaluate(`return document.querySelectorAll('[data-aircraft-autotaxi-section]').length;`), 1, `${id}: one shared taxi panel`);
        assert.equal(await evaluate(`return Boolean(document.querySelector('#pmdg-737-section-autotaxi'));`), false, `${id}: no duplicate family panel`);
        for (const width of [1440, 390, 320]) {
          win.setContentSize(width, 1000); await wait(150);
          await evaluate(`const panel = document.querySelector('#aircraft-page-autotaxi'); panel.open = true; await layoutTest.settle(); panel.scrollIntoView({ behavior: 'instant' });`);
          await wait(150);
          assert.equal(await evaluate(`return document.documentElement.scrollWidth > innerWidth;`), false, `${id} ${width}px: no horizontal overflow`);
          assert.equal(await evaluate(`return [...document.querySelectorAll('#aircraft-page-autotaxi button')].filter(button => button.getClientRects().length).every(button => button.getBoundingClientRect().height >= 48);`), true, `${id} ${width}px: taxi touch targets`);
          const copy = await evaluate(`return document.querySelector('#aircraft-page-autotaxi').textContent;`);
          assert.match(copy, /Pushback & taxi/);
          assert.doesNotMatch(copy, /Autotaxi|Release controls|Tiller \+ Rudder/, `${id}: no automatic taxi control or setup remains`);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(100);
          if (width < 761) assert.equal(await evaluate(`const nav = [...document.querySelectorAll('nav')].find(nav => nav.getAttribute('aria-label')?.endsWith('page sections')); const bounds = nav.getBoundingClientRect(); return bounds.top >= 0 && bounds.top < 100 && bounds.height > 0;`), true, `${id}: phone section navigation stays visible above the taxi panel`);
          if (width === 1440) {
            const navigation = await evaluate(`const nav = [...document.querySelectorAll('nav')].find(nav => nav.getAttribute('aria-label')?.endsWith('page sections'));
              const taxi = [...nav.querySelectorAll('button')].find(button => button.textContent.trim() === 'Pushback & taxi');
              taxi.click(); await layoutTest.settle();
              return { focused: document.activeElement.id, order: [...nav.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height > 0).map(button => button.textContent.trim()) };`);
            assert.equal(navigation.focused, 'aircraft-page-autotaxi', `${id}: navigation reaches the shared panel`);
            assert.ok(navigation.order.includes('Pushback & taxi'), `${id}: taxi has a navigation destination`);
            if (navigation.order.includes('Presets')) assert.ok(navigation.order.indexOf('Presets') < navigation.order.indexOf('Pushback & taxi'), `${id}: navigation follows preset then taxi order`);
          }
          await win.webContents.capturePage(); await wait(80);
          fs.writeFileSync(path.join(OUTPUT, `${id}-autotaxi-candidate-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate(`const panel = document.querySelector('#aircraft-page-autotaxi');
          for (const [placeholder, value] of [['YMML', 'YMML'], ['16', '16']]) { const input = panel.querySelector('input[placeholder="' + placeholder + '"]'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
          layoutTest.setTaxiState({ canGuide: true }); await layoutTest.settle();
          panel.querySelector('[data-taxi-show-route]').click(); await layoutTest.settle();`);
        assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure svg'));`), true, `${id}: Show route draws the route`);
        const manualBefore = await evaluate(`return document.querySelector('#aircraft-page-autotaxi figure svg').textContent;`);
        await evaluate(`layoutTest.moveAircraft({ x: 0.4, z: 60, headingDeg: 0 });`); await wait(800);
        assert.notEqual(await evaluate(`return document.querySelector('#aircraft-page-autotaxi figure svg').textContent;`), manualBefore, `${id}: distance updates during manual taxi`);
        assert.equal(await evaluate(`return layoutTest.taxiSent.every(message => ['status', 'preview', 'parkings'].includes(message.operation));`), true, `${id}: guidance only reads`);
        await evaluate(`layoutTest.setTaxiState({ aircraft: null, canGuide: false, guidanceUnavailableReason: 'Waiting for fresh aircraft position.' }); await layoutTest.settle();`);
        assert.match(await evaluate(`return document.querySelector('#aircraft-page-autotaxi figure').textContent;`), /Live position unavailable/);
        assert.equal(await evaluate(`return document.querySelector('[data-taxi-show-route]').disabled;`), true);
        await evaluate(`layoutTest.moveAircraft({ x: 100, z: -100, headingDeg: 0, speedKts: 4 }); layoutTest.setTaxiState({ canGuide: true, guidanceUnavailableReason: null }); await layoutTest.settle();`);
        assert.match(await evaluate(`return document.querySelector('#aircraft-page-autotaxi figure').textContent;`), /away from the planned route/);
        await evaluate(`layoutTest.moveAircraft({ x: 0.4, z: 12, headingDeg: 3, speedKts: 2.4 }); layoutTest.setTaxiState({}); await layoutTest.settle();`);
        if (id === 'generic') await require('./taxi-assistant-browser-checks')({ evaluate, wait });
        for (const width of [1440, 320]) {
          win.setContentSize(width, 1000); await wait(150);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(150); await win.webContents.capturePage(); await wait(80);
          assert.equal(await evaluate(`return document.documentElement.scrollWidth > innerWidth;`), false, `${id} ${width}px: route preview fits`);
          fs.writeFileSync(path.join(OUTPUT, `${id}-autotaxi-preview-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate(`layoutTest.taxiDisconnect(); await layoutTest.settle();`);
        assert.match(await evaluate(`return document.querySelector('#aircraft-page-autotaxi').textContent;`), /Connection lost/);
        assert.equal(await evaluate(`return document.querySelector('[data-taxi-show-route]').disabled;`), true, `${id}: lost connection disables route planning`);
      }
      assert.deepEqual(errors, []);
      console.log('PASS Taxi assistant: six aircraft at 1440/390/320px; route preview, live distance, stale/off-route guidance, navigation and reconnect.');
      app.exit(0); return;
    }
    if (!process.env.FF_CDU_LAYOUT_ONLY && !process.env.FF_AIRCRAFT_TOOLS_ONLY && !process.env.FF_AUTOTAXI_LAYOUT_ONLY) {
      await require('./aircraft-section-browser-checks')({ win, evaluate, settled, wait, output: OUTPUT });
    }
    for (const id of (process.env.FF_CDU_LAYOUT_ONLY === '1' || process.env.FF_AIRCRAFT_TOOLS_ONLY === '1' ? [] : process.env.FF_AUTOTAXI_LAYOUT_ONLY === '1' ? ['pmdg-737'] : AIRCRAFT)) {
      const priorTaxiRequests = await evaluate('return layoutTest.taxiSent.length;');
      await evaluate(`await layoutTest.cockpitScenario(${JSON.stringify(id)});`);
      await ready(`[data-aircraft-template="${templateFor(id)}"]`);
      for (const [width, height] of [[1440, 1000], [390, 1000], [320, 1000], [700, 390]]) {
        win.setContentSize(width, height);
        await wait(120);
        await evaluate("window.scrollTo({ top: 0, behavior: 'instant' });");
        await wait(80);
        const result = await evaluate(`return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          overflowingElements: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth && getComputedStyle(el.parentElement).overflowX !== 'auto').slice(0, 10).map(el => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width })),
          presets: document.querySelectorAll('[data-aircraft-presets-section]').length,
          browsers: document.querySelectorAll('[data-aircraft-command-browser]').length,
          lights: document.querySelectorAll('[data-exterior-light-controls]').length,
          lighting: [...document.querySelectorAll('[data-cockpit-lighting-presets]')].every(el => el.closest('[data-aircraft-presets-section]')),
          takeoff: [...document.querySelectorAll('[data-aircraft-preset="configuration.lights.takeoff"]')].every(el => el.closest('[data-aircraft-presets-section]')),
          repeatedIds: [...document.querySelectorAll('[id]')].map(el => el.id).filter((id, index, ids) => ids.indexOf(id) !== index),
        };`);
        assert.equal(result.overflow, false, `${id}: ${width}px has no horizontal overflow: ${JSON.stringify(result.overflowingElements)}`);
        assert.equal(result.presets, 1, `${id}: one preset section`);
        assert.equal(result.browsers, 0, `${id}: catalogue is absent from the main page`);
        assert.equal(result.lights, 0, `${id}: exterior controls are not repeated above the template`);
        assert.equal(result.lighting && result.takeoff, true, `${id}: presets stay together`);
        assert.deepEqual(result.repeatedIds, [], `${id}: unique element IDs`);
        {
          const taxi = await evaluate(`return {
            panel: Boolean(document.querySelector('[data-aircraft-autotaxi-section]')),
            experimental: /Experimental/.test(document.querySelector('[data-aircraft-autotaxi-section]')?.textContent || ''),
            navigation: [...document.querySelectorAll('[data-aircraft-template] nav button')].some(button => /^Pushback & taxi$/.test(button.textContent.trim())),
            sections: [...document.querySelectorAll('[data-pmdg-737-section]')].map(section => section.getAttribute('data-pmdg-737-section')),
            requests: layoutTest.taxiSent.length,
            unexpectedRequests: layoutTest.taxiSent.slice(${priorTaxiRequests}).filter(message => !['status', 'parkings'].includes(message.operation)),
          };`);
          assert.equal(taxi.panel && taxi.navigation && taxi.experimental, true, `${width}px: Experimental Pushback & taxi panel and navigation are visible`);
          assert.ok(taxi.requests > 0, `${width}px: the visible taxi panel requests status`);
          // Airport selection may finish its debounced, read-only stand lookup
          // during a later resize. Preview and every motion operation stay forbidden.
          assert.deepEqual(taxi.unexpectedRequests, [], `${id} ${width}px: opening the aircraft page never plans or starts a taxi`);
          if (id === 'pmdg-737') assert.deepEqual(taxi.sections, ['mcp', 'radios', 'exterior', 'cabin', 'flight-controls', 'gear-brakes', 'systems'], `${width}px: navigation follows the remaining sections`);
        }
        if (width === 1440) {
          const sectionNavigation = await evaluate(`const nav = document.querySelector('[data-aircraft-template] nav[aria-label$="page sections"]');
            const visible = element => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0;
            const buttons = nav ? [...nav.querySelectorAll('button')].filter(visible) : [];
            const available = Boolean(nav && visible(nav) && buttons.length > 1);
            if (available) { buttons[1].click(); await layoutTest.settle(); }
            const focusedSection = document.activeElement?.id || '';
            if (available) { buttons[0].click(); await layoutTest.settle(); }
            window.scrollTo({ top: 0, behavior: 'instant' });
            return { available, focusedSection };`);
          assert.equal(sectionNavigation.available, true, `${id}: desktop section navigation is visible`);
          assert.ok(sectionNavigation.focusedSection, `${id}: desktop section navigation focuses its destination`);
          await wait(80);
        }
        if (width <= 760) {
          const toolsLayout = await evaluate(`const visible = element => element && element.getBoundingClientRect().height > 0;
            return { height: document.querySelector('.aircraft-page-tools').getBoundingClientRect().height,
              find: visible(document.querySelector('.aircraft-find__launcher')),
              voice: visible(document.querySelector('[data-aircraft-voice-control-trigger]')),
              library: !!document.querySelector('[data-aircraft-controls-trigger]'),
              cdu: !document.querySelector('[data-cdu-trigger]') || visible(document.querySelector('[data-cdu-trigger]')),
              healthySummary: visible(document.querySelector('.aircraft-connection-summary--healthy')) };`);
          assert.ok(toolsLayout.height >= 44 && toolsLayout.height <= 112, `${id}: ${width}px actions fit in at most two compact rows: ${JSON.stringify(toolsLayout)}`);
          assert.equal(toolsLayout.find && toolsLayout.voice && !toolsLayout.library && toolsLayout.cdu, true, `${id}: Find, Voice commands and supported CDU stay directly accessible`);
          assert.equal(toolsLayout.healthySummary, false, `${id}: duplicate healthy context does not consume the initial phone view`);
          // Reduced motion must not introduce a flex transition from zero width.
          // Measure in the same turn as expansion, before a paint can hide it.
          const searchLayout = await evaluate(`document.querySelector('.aircraft-find').getBoundingClientRect();
            document.querySelector('.aircraft-find__launcher').click(); await layoutTest.settle();
            document.querySelector('[data-aircraft-search-mode="page"]').click(); await layoutTest.settle();
            const input = document.getElementById('aircraft-find-input'); input.value = 'heading'; input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();
            input.focus({preventScroll:true});
            const panel = document.querySelector('.aircraft-find__panel').getBoundingClientRect();
            const current = document.querySelector('[data-aircraft-find-current]').getBoundingClientRect();
            const tools = document.querySelector('.aircraft-page-tools').getBoundingClientRect();
            return { left: panel.left, right: panel.right, width: panel.width, toolsWidth: tools.width,
              top: panel.top, bottom: panel.bottom, matchTop: current.top, viewport: innerWidth };`);
          assert.equal(await evaluate(`return document.activeElement.id;`), 'aircraft-find-input', `${id}: phone search focuses input`);
          assert.ok(await evaluate(`return document.querySelectorAll('[data-aircraft-find-match]').length;`), `${id}: phone search finds displayed cockpit information`);
          assert.ok(searchLayout.left >= 0 && searchLayout.right <= width && searchLayout.top >= 0, `${id}: search remains visible while finding results: ${JSON.stringify(searchLayout)}`);
          assert.ok(searchLayout.toolsWidth > width / 2 && searchLayout.width >= searchLayout.toolsWidth - 1,
            `${id}: expanded search fills its tools row immediately: ${JSON.stringify(searchLayout)}`);
          assert.ok(searchLayout.matchTop >= searchLayout.bottom, `${id}: sticky search does not cover the result: ${JSON.stringify(searchLayout)}`);
          if (width === 390) {
            // Request a fresh compositor frame: capturePage can return the
            // hidden window's previous, collapsed search image.
            const screenshot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            fs.writeFileSync(path.join(OUTPUT, `${id}-phone-search.png`), Buffer.from(screenshot.data, 'base64'));
          }
          await evaluate(`document.querySelector('.aircraft-find__collapse').click(); await layoutTest.settle(); window.scrollTo({ top: 0, behavior: 'instant' });`);
          assert.equal(await evaluate(`return document.activeElement.classList.contains('aircraft-find__launcher');`), true, `${id}: close returns focus to visible search entry`);
          await wait(80);
        }
        if (id === 'inibuilds-a350-900') {
          assert.equal(await evaluate(`return document.querySelectorAll('[data-aircraft-control-group="flightGuidance.lsCaptain"], [data-aircraft-control-group="flightGuidance.lsFirstOfficer"]').length;`), 0, 'A350 LS controls appear only in shared EFIS');
          await evaluate("document.querySelector('[data-aircraft-view=panels]').click();await layoutTest.settle();");
          for (const [target, value] of [['cockpit', 50], ['displays', 75]]) {
            await evaluate(`const form = document.querySelector('[data-lighting-preset="${target}"]');
              form.scrollIntoView({ behavior: 'instant', block: 'center' });
              const input = form.querySelector('input[type="number"]'); input.value = '${value}';
              input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();
              form.querySelector('button[type="submit"]').click(); await layoutTest.settle();`);
            assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), {
              type: 'canonical', commandId: `configuration.lighting.${target}`, input: { value },
            }, `A350 ${width}px: ${target} brightness dispatches its numeric command`);
          }
          await evaluate(`document.querySelector('[data-cockpit-lighting-presets]').scrollIntoView({ behavior: 'instant', block: 'start' });`);
          await win.webContents.capturePage(); await wait(120);
          const brightnessPosition = await evaluate(`const rect = document.querySelector('[data-cockpit-lighting-presets]').getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom };`);
          assert.ok(brightnessPosition.top >= -1 && brightnessPosition.top < height, `A350 ${width}px: brightness controls are reachable`);
          fs.writeFileSync(path.join(OUTPUT, `${id}-brightness-${width}.png`), (await win.webContents.capturePage()).toPNG());
          await evaluate("window.scrollTo({ top: 0, behavior: 'instant' });");
          await evaluate("document.querySelector('[data-aircraft-view=controls]').click();await layoutTest.settle();");
        }
        if (width !== 320) {
          fs.writeFileSync(path.join(OUTPUT, `${id}-${width}.png`), (await win.webContents.capturePage()).toPNG());
          if (await evaluate(`return Boolean(document.querySelector('[data-aircraft-avionics-section]'));`)) {
            await evaluate(`document.querySelector('[data-aircraft-avionics-section]').scrollIntoView({ behavior: 'instant' });`);
            await wait(80);
            fs.writeFileSync(path.join(OUTPUT, `${id}-avionics-${width}.png`), (await win.webContents.capturePage()).toPNG());
          }
        }
      }
      // Exercise the enabled production entry point with fake transport.
      if (id === 'pmdg-737') {
        assert.equal(await evaluate(`return document.querySelector('#aircraft-page-autotaxi').open;`), false, 'the taxi panel is collapsed by default');
        await evaluate(`const panel = document.querySelector('#aircraft-page-autotaxi');
          panel.querySelector('summary').click(); await layoutTest.settle();
          const inputs = panel.querySelectorAll('input');
          inputs[0].value = 'YMML'; inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
          inputs[1].value = '16'; inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
          await layoutTest.settle();`);
        assert.equal(await evaluate(`return document.querySelector('[data-taxi-show-route]').disabled;`), false, 'route planning needs guidance status and a destination');
        await evaluate(`document.querySelector('[data-taxi-show-route]').click(); await layoutTest.settle();`);
        assert.equal(await evaluate(`return layoutTest.taxiSent.filter(message => message.operation !== 'status').at(-1).operation;`), 'preview');
        assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi figure svg'));`), true, 'Show route draws the route');
        await require('./taxi-assistant-browser-checks')({ evaluate, wait });
        for (const width of [1440, 320]) {
          win.setContentSize(width, 1000);
          await wait(200);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(120);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(80);
          // The hidden window's first capture after a resize can be a stale frame; ask twice.
          await win.webContents.capturePage(); await wait(100);
          fs.writeFileSync(path.join(OUTPUT, `pmdg-737-autotaxi-preview-${width}.png`), (await win.webContents.capturePage()).toPNG());
          const routePosition = await evaluate(`const target = document.querySelector('#aircraft-page-autotaxi');
            const rect = element => {const r=element.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
            return {width:innerWidth,height:innerHeight,nav:rect(document.querySelector('.aircraft-desktop-section-nav')),
              summary:rect(target.querySelector('summary')),figure:rect(target.querySelector('figure'))};`);
          assert(routePosition.summary.top >= Math.max(0, routePosition.nav.bottom) - 1
            && routePosition.summary.bottom <= routePosition.height + 1,
          `route heading stays visible below sticky navigation: ${JSON.stringify(routePosition)}`);
          assert(routePosition.figure.width > 0 && routePosition.figure.height > 0
            && routePosition.figure.top >= routePosition.summary.bottom
            && routePosition.figure.bottom <= routePosition.height + 1
            && routePosition.figure.left >= 0 && routePosition.figure.right <= routePosition.width + 1,
          `complete route preview is visible in its screenshot: ${JSON.stringify(routePosition)}`);
          assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false, `preview ${width}: no overflow`);
        }
        // The 3D view: a chase camera behind the aircraft, remembered per browser, with the 2D map one tap away.
        assert.equal(await evaluate(`return document.querySelector('#aircraft-page-autotaxi .taxi-map').dataset.taxiView;`), '3d', 'guidance starts with the route ribbon');
        await evaluate(`document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="2d"]').click(); await layoutTest.settle(); document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="3d"]').click(); await layoutTest.settle();`);
        await wait(300);
        const chase = await evaluate(`const map = document.querySelector('#aircraft-page-autotaxi .taxi-map'); return {
          view: map.dataset.taxiView, stored: localStorage.getItem('ff-autotaxi-view'),
          label: map.querySelector('svg').getAttribute('aria-label'),
          paths: [...map.querySelectorAll('path')].filter(el => (el.getAttribute('d') || '').length > 0).length,
          labels: [...map.querySelectorAll('text')].map(el => el.textContent.trim()),
          compassButton: Boolean(map.querySelector('.compass[role="button"]')),
        };`);
        assert.equal(chase.view, '3d');
        assert.equal(chase.stored, '3d', 'the view choice is remembered');
        assert.match(chase.label, /from behind the aircraft/);
        assert.ok(chase.paths > 30, `pavement, route and aircraft faces are drawn: ${chase.paths}`);
        assert.ok(chase.labels.includes('16'), `the runway ahead is labelled: ${chase.labels}`);
        assert.equal(chase.compassButton, false, 'the compass is an indicator in 3D');
        for (const width of [1440, 320]) {
          win.setContentSize(width, 1000);
          await wait(200);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(120);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(80);
          assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false, `3D preview ${width}: no overflow`);
          await win.webContents.capturePage(); await wait(100);
          fs.writeFileSync(path.join(OUTPUT, `pmdg-737-autotaxi-3d-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate(`document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="2d"]').click(); await layoutTest.settle();`);
        assert.equal(await evaluate(`return document.querySelector('#aircraft-page-autotaxi .taxi-map').dataset.taxiView;`), '2d', 'the 2D map returns');
        assert.equal(await evaluate(`return Boolean(document.querySelector('#aircraft-page-autotaxi .compass[role="button"]'));`), true, 'the compass toggles north up again');
        for (const width of [1440, 390, 320]) {
          win.setContentSize(width, 1000);
          await wait(200);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(120);
          await evaluate(`document.querySelector('#aircraft-page-autotaxi').scrollIntoView({ behavior: 'instant' });`);
          await wait(80);
          const panel = await evaluate(`const rect = document.querySelector('#aircraft-page-autotaxi').getBoundingClientRect();
            return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), viewport: innerHeight };`);
          // The last panel on a page cannot scroll above the page end; it is then wholly in view.
          assert.ok(panel.top >= 0 && (panel.top < 150 || panel.bottom <= panel.viewport + 1),
            `${width}px: taxi controls are visible in their screenshot ${JSON.stringify(panel)}`);
          assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false, `route view ${width}: no overflow`);
          assert.equal(await evaluate(`return [...document.querySelectorAll('#aircraft-page-autotaxi button')].filter(button => button.getClientRects().length).every(button => button.getBoundingClientRect().height >= 48);`), true, `route view ${width}: touch targets`);
          await win.webContents.capturePage(); await wait(100);
          fs.writeFileSync(path.join(OUTPUT, `pmdg-737-autotaxi-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
        // While taxiing in 3D the world follows each new sample and the aircraft holds still.
        await evaluate(`document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="2d"]').click(); await layoutTest.settle(); document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="3d"]').click(); await layoutTest.settle();`);
        await wait(300);
        const scenePaths = `[...document.querySelectorAll('#aircraft-page-autotaxi .taxi-map path')].map(el => el.getAttribute('d') || '')`;
        const before = await evaluate(`return ${scenePaths};`);
        await evaluate(`layoutTest.moveAircraft({ x: 0.9, z: 20, headingDeg: 1 });`);
        await wait(800);
        const after = await evaluate(`return ${scenePaths};`);
        assert.equal(after.length, before.length);
        const changed = before.filter((d, i) => d !== after[i]).length, kept = before.filter((d, i) => d && d === after[i]).length;
        assert.ok(changed >= 4, `pavement and route move with the aircraft: ${changed} of ${before.length} paths changed`);
        assert.ok(kept >= 20, `the aircraft sprite is rigid to the camera: ${kept} paths unchanged`);
        await evaluate(`document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-view"][value="2d"]').click(); await layoutTest.settle();`);
        await evaluate(`document.querySelector('#aircraft-page-autotaxi input[name="autotaxi-mode"][value="stand"]').click(); await layoutTest.settle();`);
        await ready('#autotaxi-stands option');
        assert.deepEqual(await evaluate(`return [...document.querySelectorAll('#autotaxi-stands option')].map(option => ({ value: option.value, label: option.label }));`), [
          { value: 'Gate D 12', label: 'Gate D 12 — Medium gate' }, { value: 'Gate D 14', label: 'Gate D 14 — Heavy gate' },
        ]);
        await evaluate(`const input = document.querySelector('input[list="autotaxi-stands"]');
          input.value = input.list.options[0].value; input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();`);
        assert.equal(await evaluate(`return document.querySelector('#autotaxi-stand-type').textContent;`), 'Medium gate');
        for (const width of [1440, 390, 320]) {
          win.setContentSize(width, 1000);
          await wait(150);
          await evaluate(`document.querySelector('input[list="autotaxi-stands"]').scrollIntoView({ block: 'center', behavior: 'instant' });`);
          assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false, `stand picker ${width}: no overflow`);
          await win.webContents.capturePage(); await wait(100);
          fs.writeFileSync(path.join(OUTPUT, `pmdg-737-autotaxi-stand-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate(`document.querySelector('[data-taxi-show-route]').click(); await layoutTest.settle();`);
        assert.equal(await evaluate(`return layoutTest.taxiSent.filter(message => message.operation === 'preview').at(-1).parking;`), 'Gate D 12', 'type annotation does not change the routing name');
      }
      assert.equal(await evaluate(`return document.querySelector('[data-aircraft-preset="configuration.lights.takeoff"] button').disabled;`), false, `${id}: grouped takeoff preset is ready`);
      await evaluate(`document.querySelector('[data-aircraft-preset="configuration.lights.takeoff"] button').click(); await layoutTest.settle();`);
      assert.deepEqual(await evaluate('return layoutTest.sent.at(-1);'), { type: 'canonical', commandId: 'configuration.lights.takeoff', input: {} }, `${id}: grouped preset dispatches its existing command`);
      await evaluate(`document.querySelector('.aircraft-find__launcher').click(); await layoutTest.settle();
        document.querySelector('.aircraft-find [aria-controls="aircraft-controls-modal"]').click(); await layoutTest.settle();`);
      await ready('[data-aircraft-controls-modal] input[type="search"]');
      assert.equal(await evaluate('return document.activeElement.type;'), 'search', `${id}: dialog focuses search`);
      const count = await evaluate('return document.querySelectorAll("[data-command-reference]").length;');
      const expected = await evaluate('return Object.keys(layoutTest.controls.aircraftCommandCatalogue.commands).length;');
      assert.equal(count, expected, `${id}: every control and preset remains accessible`);
      assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false, `${id}: dialog fits phone`);
      await wait(80);
      fs.writeFileSync(path.join(OUTPUT, `${id}-library.png`), (await win.webContents.capturePage()).toPNG());
      const command = await evaluate(`return Object.values(layoutTest.controls.aircraftCommandCatalogue.commands).find(command => command.kind !== 'preset' && command.input.kind === 'boolean');`);
      await evaluate(`const search = document.querySelector('[data-aircraft-controls-modal] input[type="search"]'); search.value = ${JSON.stringify(command.label)}; search.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();`);
      assert.ok(await evaluate(`return document.querySelectorAll('[data-command-reference]').length < ${count};`), `${id}: library search narrows the results`);
      assert(await evaluate("return !document.querySelector('[data-aircraft-controls-modal] form');"), 'filtered reference has no executable editors');
      await evaluate(`document.querySelector('[aria-label="Close aircraft controls"]').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));`);
      assert.equal(await evaluate('return document.activeElement.closest("[data-aircraft-controls-modal]") !== null;'), true, `${id}: dialog retains keyboard focus`);
      await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await layoutTest.settle();`);
      assert.equal(await evaluate('return Boolean(document.querySelector("[data-aircraft-controls-modal]"));'), false);
      assert(await evaluate("return document.activeElement.matches('.aircraft-find [aria-controls=\"aircraft-controls-modal\"]');"), 'closing restores focus inside search');
      await evaluate("document.querySelector('.aircraft-find__collapse').click(); await layoutTest.settle();");
    }
    if (process.env.FF_CDU_LAYOUT_ONLY !== '1' && process.env.FF_AUTOTAXI_LAYOUT_ONLY !== '1') {
      const resizeTools = async (width, height) => {
        win.setContentSize(width, height);
        await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await win.webContents.capturePage(); await wait(100);
      };
      const activateTool = async (selector, touch) => {
        const point = await evaluate(`const el=document.querySelector(${JSON.stringify(selector)}), r=el.getBoundingClientRect();
          return {x:r.left+r.width/2,y:r.top+r.height/2,visible:r.width>0&&r.height>0};`);
        assert(point.visible && await evaluate(`return document.querySelector(${JSON.stringify(selector)}).contains(document.elementFromPoint(${point.x},${point.y}));`), `${selector}: pointer can reach the tool`);
        if (touch) {
          await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:point.x,y:point.y}] });
          await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
        } else {
          const location = { x:Math.round(point.x), y:Math.round(point.y), button:'left', clickCount:1 };
          win.webContents.sendInputEvent({ type:'mouseDown', ...location });
          win.webContents.sendInputEvent({ type:'mouseUp', ...location });
        }
        await win.webContents.capturePage(); await wait(100);
      };
      await evaluate(`await layoutTest.cockpitScenario('pmdg-777');`);
      const voiceTool = '[data-aircraft-voice-control-trigger]';
      for (const [width, touch] of [[1440, false], [900, false], [390, true], [320, true]]) {
        await resizeTools(width, 844);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:touch, maxTouchPoints:touch ? 5 : 1 });
        await evaluate(`window.scrollTo({ top:0, behavior:'instant' });`);
        await activateTool(voiceTool, touch);
        assert(await evaluate("return !!document.getElementById('aircraft-voice-control-modal');"), width + 'px: Voice opens with mouse or touch');
        win.webContents.sendInputEvent({ type:'keyDown', keyCode:'Escape' });
        win.webContents.sendInputEvent({ type:'keyUp', keyCode:'Escape' });
        await wait(100);
        assert(await evaluate("return !document.getElementById('aircraft-voice-control-modal') && document.activeElement.matches('[data-aircraft-voice-control-trigger]');"), width + 'px: closing Voice restores its launcher');
      }
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:false, maxTouchPoints:1 });
      await resizeTools(390, 844);
      await evaluate(`window.scrollTo({ top: 0, behavior: 'instant' });`);
      const findTool = await evaluate(`const rect = document.querySelector('.aircraft-find__launcher').getBoundingClientRect();
        return { left: rect.left, right: rect.right, height: rect.height, disclosures: document.querySelectorAll('.aircraft-tools-toggle, #aircraft-secondary-tools-panel').length };`);
      assert.ok(findTool.left >= 0 && findTool.right <= 390 && findTool.height >= 44, `phone Find controls launcher fits and stays touch sized: ${JSON.stringify(findTool)}`);
      assert.equal(findTool.disclosures, 0, 'a single remaining tool does not hide behind a Tools disclosure');
      await evaluate(`document.querySelector('[data-aircraft-voice-control-trigger]').click(); await layoutTest.settle();`);
      await ready('#aircraft-voice-control-modal');
      await evaluate(`document.querySelector('#aircraft-voice-control-modal [aria-controls="aircraft-controls-modal"]').click(); await layoutTest.settle();`);
      await ready('[data-aircraft-controls-modal] input[type="search"]');
      assert(await evaluate("return !!document.querySelector('[data-command-reference]') && !document.querySelector('[data-aircraft-controls-modal] form');"), 'Voice opens the read-only library');
      await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await layoutTest.settle();`);
      assert(await evaluate(`return !document.getElementById('aircraft-controls-modal') && document.activeElement.matches('[data-aircraft-voice-control-trigger]');`), 'closing the library opened from Voice returns to the Voice launcher');
      await evaluate(`document.querySelector('.aircraft-find__launcher').focus();`);
      for (const width of [1440, 390]) {
        await resizeTools(width, 844);
        assert(await evaluate(`return document.activeElement.matches('.aircraft-find__launcher')
          && document.activeElement.getBoundingClientRect().height > 0;`), 'Find controls keeps focus across desktop and phone sizes');
      }
      await evaluate(`document.querySelector('.aircraft-find__launcher').click(); await layoutTest.settle(); document.querySelector('[data-aircraft-search-mode="page"]').click(); await layoutTest.settle(); const input = document.getElementById('aircraft-find-input'); input.focus(); input.value = 'heading'; input.dispatchEvent(new Event('input', { bubbles: true })); await layoutTest.settle();`);
      for (const [width, height] of [[1440, 1000], [700, 390], [320, 700]]) {
        await resizeTools(width, height);
        assert.equal(await evaluate(`return document.activeElement.id === 'aircraft-find-input' && document.getElementById('aircraft-find-input').value === 'heading' && Boolean(document.querySelector('[data-aircraft-find-current]'));`), true, 'resizing preserves the visible search input, query and matches');
      }
      await evaluate(`document.querySelector('.aircraft-find__collapse').click(); await layoutTest.settle(); layoutTest.setSourceStatus('stale'); await layoutTest.settle();`);
      // Exercise the fixture's 500 ms telemetry refresh before measuring the notice.
      await wait(600);
      assert.equal(await evaluate(`return layoutTest.specific.sourceStatus;`), 'stale', 'fixture telemetry preserves the requested stale source status');
      assert.equal(await evaluate(`return document.querySelector('.aircraft-connection-summary').getBoundingClientRect().height > 0;`), true, 'phone density does not hide stale-data context');
      await evaluate(`layoutTest.specific.dependencies = { mobiflightEventModule: { required: true, connected: false, status: 'missing' } }; await layoutTest.settle();`);
      assert.equal(await evaluate(`return document.querySelector('[data-aircraft-setup-required]')?.getBoundingClientRect().height > 0 && document.getElementById('aircraft-mobiflight-notice')?.getBoundingClientRect().height > 0;`), true, 'setup reasons and recovery remain visible on phone');
      await evaluate(`layoutTest.specific.dependencies = { mobiflightEventModule: { required: true, connected: false, status: 'missing', fallbackActive: true } }; await layoutTest.settle();`);
      assert.equal(await evaluate(`return document.querySelector('[data-aircraft-control-mode="direct-lvar-fallback"]')?.getBoundingClientRect().height > 0;`), true, 'fallback control routing remains explicit on phone');
      await win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    }
    if (!process.env.FF_AUTOTAXI_LAYOUT_ONLY && !process.env.FF_AIRCRAFT_TOOLS_ONLY) {
      const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); await layoutTest.settle();`);
      const liveCdu = '.immersive [data-cdu-panel] .cdu-screen[data-powered="true"]';
      const handleFits = `const handle = document.querySelector('[data-panel-handle] .handle-tab');
        const box = handle.getBoundingClientRect(), icon = handle.querySelector('svg').getBoundingClientRect();
        return box.top >= 0 && box.bottom <= handle.closest('button').getBoundingClientRect().bottom
          && handle.innerText.includes('Default Panels') && handle.innerText.includes(layoutTest.panels.selected.name)
          && [...handle.querySelectorAll('span, small')].every(line => {
            const label = document.createRange();
            label.selectNodeContents(line);
            const text = label.getBoundingClientRect();
            return label.getClientRects().length === 1 && text.left >= box.left && text.right < icon.left
              && text.top >= box.top && text.bottom <= box.bottom;
          }) && handle.querySelector('svg:last-child').getBoundingClientRect().right <= box.right;`;
      const noTraffic = async reason => {
        const count = await evaluate('return layoutTest.cduSent.length;');
        await wait(600); // Longer than the 500 ms display refresh.
        assert.equal(await evaluate('return layoutTest.cduSent.length;'), count, reason);
      };
      await evaluate('layoutTest.mockPanels(); await layoutTest.scenario("fenix-a320");');
      await click('#aircraft-panels-tab');
      await ready('[data-default-guidance-panel]');
      assert(await evaluate('return !document.querySelector("[data-default-cdu-panel]") && !!document.querySelector("[data-cdu-trigger]");'),
        'Fenix keeps its external link only');
      for (const id of ['fbw-a32nx', 'pmdg-777', 'pmdg-737']) {
        await evaluate(`await layoutTest.scenario('${id}');`);
        await click('#aircraft-panels-tab');
        await ready('[data-default-cdu-panel]');
        assert.deepEqual(await evaluate('return layoutTest.panels.groups.at(-1).panels.slice(0,2).map(p=>p.name);'),
          id === 'fbw-a32nx' ? ['FCU', 'MCDU'] : ['MCP', 'CDU']);
        if (id === 'pmdg-737') {
          await evaluate("layoutTest.setPanelScope('aircraft-control'); await layoutTest.settle();");
          await click('[data-panel-full]');
          await noTraffic('there is no background CDU poll on the MCP');
          await click('[data-panel-step="next"]');
        } else await click('[data-default-cdu-panel]');
        await ready(liveCdu);
        assert(await evaluate(`return document.querySelectorAll('[role=dialog][aria-modal=true] .cdu-screen').length === 1
          && !document.querySelector('[data-cdu-modal], [data-panel-layout-option], [data-panel-edit], [data-panel-export]');`));
        for (const [width, height] of [[1440,900], [1024,768], [390,844], [320,690], [320,568], [568,320], [844,390]]) {
          win.setContentSize(width, height);
          await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:false });
          await win.webContents.capturePage();
          await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
          const fits = await settled(`
            const el = s => document.querySelector(s);
            const surface = el('[data-cdu-panel]'), keypad = el('.cdu-keypad'), content = el('.cdu-content');
            const last = [...keypad.querySelectorAll('button')].at(-1);
            const bounds = surface.getBoundingClientRect();
            const visible = last.getBoundingClientRect().bottom <= innerHeight + .5 && keypad.scrollHeight <= keypad.clientHeight + 1;
            keypad.scrollTop = keypad.scrollHeight; content.scrollTop = content.scrollHeight;
            const reachable = last.getBoundingClientRect().bottom <= innerHeight + .5;
            keypad.scrollTop = content.scrollTop = 0;
            return { fits: innerWidth === ${width} && innerHeight === ${height} && bounds.width === innerWidth
              && bounds.top >= el('[data-panel-handle]').getBoundingClientRect().bottom
              && bounds.bottom <= innerHeight && reachable && (${height < 690 && width < 700} || visible)
              && [surface, content, keypad, el('.immersive')].every(e=>e.scrollWidth <= e.clientWidth + 1)
              && [...keypad.querySelectorAll('button')].every(b=>b.offsetHeight >= 32 && b.offsetWidth >= 44)
              && el('.cdu-screen').getBoundingClientRect().top > 0,
              visible, reachable, height: bounds.height, width: content.scrollWidth, scroll: keypad.scrollHeight-keypad.clientHeight };
          `, result => result.fits);
          fs.writeFileSync(path.join(OUTPUT, `${id}-panel-cdu-${width}x${height}.png`), (await win.webContents.capturePage()).toPNG());
          assert(fits.fits, `${id} fullscreen CDU ${width}x${height}: ${JSON.stringify(fits)}`);
          assert(await evaluate(handleFits), `${id} switcher label fits beside the arrow at ${width}x${height}`);
        }
        if (id !== 'pmdg-737') {
          await click('[data-panel-close]');
          assert(await evaluate(`return !document.querySelector('[data-cdu-panel], [data-panel-edit], [data-panel-manage]')
            && document.activeElement.matches('[data-panel-full]');`), 'Exit restores focus without an editable CDU');
          assert(await evaluate(`return !document.querySelector('[data-panel-new], [data-panel-lock], [data-panel-pin]');`),
            'the desktop CDU also leaves editing and device controls out of the toolbar');
          const name = id === 'fbw-a32nx' ? 'MCDU' : 'CDU';
          assert.equal(await evaluate(`return layoutTest.panels.showPanel('${name}');`), '');
          await evaluate('await layoutTest.settle();');
          assert(await evaluate("return !!document.querySelector('[data-cdu-panel]');"),
            `Show ${name} panel reopens the same instrument after Exit`);
          await click('[data-panel-close]');
        }
      }
      const keys = () => evaluate("return layoutTest.cduSent.filter(m=>m.type==='sendCduKey').map(m=>m.key);");
      assert.deepEqual(await keys(), [], 'entry and rotation send no keys');
      const toggleLock = async () => { await click('[data-panel-handle]'); await click('[data-panel-drawer] [data-panel-lock]'); };
      await evaluate(`layoutTest.holdCduKey();
        const enable = document.querySelector('.cdu-toolbar button[aria-pressed]');
        enable.click(); enable.focus(); await layoutTest.settle();`);
      for (const key of ['K', 'L']) {
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type:'keyDown', key });
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type:'keyUp', key });
      }
      await toggleLock();
      assert(await evaluate(handleFits), 'the CDU label fits beside the lock');
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width:320, height:568, deviceScaleFactor:1, mobile:false });
      assert(await settled(handleFits, Boolean), 'the group, CDU name and lock fit on a narrow phone');
      assert(await evaluate(`return [...document.querySelectorAll('.cdu-key')].every(b=>b.disabled)
        && !!document.querySelector('.cdu-toolbar [aria-pressed=false]:disabled');`), 'Lock releases keyboard capture and stops touch input');
      await toggleLock();
      await evaluate('layoutTest.releaseCduKey();');
      await wait(120);
      assert.deepEqual(await keys(), ['K'], 'unlock cannot replay type-ahead');
      await evaluate(`layoutTest.holdCduKey(); for (const key of ['A','X']) document.querySelector('[data-key="'+key+'"]').click();`);
      await click('[data-panel-step="previous"]');
      await evaluate('layoutTest.releaseCduKey();');
      await noTraffic('switching stops polling and cancels unsent input even after a late reply');
      assert.deepEqual(await keys(), ['K','A']);
      await click('[data-panel-handle]');
      await click('[data-panel-pick="builtin:cdu"]');
      await ready(liveCdu);
      await evaluate("window.dispatchEvent(new Event('pagehide')); await layoutTest.settle();");
      await noTraffic('a hidden panel stops polling');
      assert.equal(await evaluate(`const before = layoutTest.cduSent.length;
        window.dispatchEvent(new Event('pageshow')); await layoutTest.settle();
        return layoutTest.cduSent.length - before;`), 1, 'returning requests the screen once');
      await ready(liveCdu);
      await click('[data-panel-handle]');
      await click('[data-panel-drawer] [data-panel-pin]');
      assert.equal(await evaluate("return localStorage.getItem('ff_aircraft_panel_start:'+layoutTest.panels.profileKey);"), 'builtin:cdu');
      await click('[data-panel-exit]');
      await noTraffic('closing the fullscreen CDU leaves no active display');
      await evaluate(`await layoutTest.scenario('fenix-a320'); await layoutTest.scenario('pmdg-737');`);
      await ready(liveCdu);
      assert(await evaluate("return !!document.querySelector('.cdu-toolbar [aria-pressed=false]');"), 'a pinned CDU starts with physical keyboard capture off');
      await evaluate("layoutTest.panels.togglePin(); layoutTest.setPanelScope('read-only'); await layoutTest.settle();");
      assert(await evaluate("return !document.querySelector('[data-cdu-panel]');"));
      await noTraffic('revoking panel access retires the CDU');
      // Unpinning leaves the last panel selected. The following first-use
      // checks share this test browser and expect a fresh MCP/FCU selection.
      await evaluate(`for (const key of Object.keys(localStorage)) {
        if (key.startsWith('ff_aircraft_panel_v1:') && localStorage.getItem(key) === 'builtin:cdu') {
          localStorage.removeItem(key);
        }
      }`);
      await win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    }
    for (const id of (process.env.FF_AUTOTAXI_LAYOUT_ONLY === '1' || process.env.FF_AIRCRAFT_TOOLS_ONLY === '1' ? [] : ['fenix-a320', 'fbw-a32nx', 'pmdg-737', 'pmdg-777'])) {
      await evaluate(`await layoutTest.cockpitScenario(${JSON.stringify(id)}); document.querySelector('[data-cdu-trigger]').click(); await layoutTest.settle();`);
      await ready('[data-cdu-modal]');
      if (id === 'fenix-a320') {
        await ready('[data-cdu-modal] a');
        assert.match(await evaluate(`return document.querySelector('[data-cdu-modal] a').href;`), /^http:\/\/127\.0\.0\.1:8083\/$/);
      } else {
        await ready('[data-cdu-modal] .cdu-entry-keys');
        for (const [width, height] of [
          [1440, 1000], [1440, 700], [1440, 600], [430, 932], [412, 780], [393, 713],
          [390, 844], [390, 700], [390, 696], [390, 689], [390, 690], [375, 690],
          [360, 800], [360, 690], [360, 640], [320, 690], [320, 568], [320, 480],
          [568, 320], [667, 375], [844, 320], [844, 390],
        ]) {
          // Short or landscape phones keep thumb-sized keys and a readable
          // display and let the keypad scroll instead; everything else fits.
          const landscape = width >= 700 && height <= 500;
          const scrollPanel = (width < 700 && height < 560) || (landscape && height < 360)
            || (!landscape && width > 600 && height < 650);
          const fitPhone = width <= 600 && height >= 690;
          const compact = landscape || (height < 800 && !fitPhone);
          const minKeyHeight = landscape || fitPhone ? 32 : 40;
          win.setContentSize(width, height);
          // Hidden Electron windows can defer viewport-unit/media-query updates.
          await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await win.webContents.capturePage();
          // One frame applies layout and delivers ResizeObserver; the next
          // commits Vue's resulting font update before geometry is inspected.
          await evaluate(`await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));`);
          // The viewport can resize before media queries and ResizeObserver
          // settle. Include compact scroll reachability in the readiness check:
          // viewport dimensions can arrive before scroll ranges finish resizing.
          // Retain every assertion below, including the last measurement on timeout.
          const measurements = await settled(`return {
            viewport: innerWidth,
            viewportHeight: innerHeight,
            fontSize: getComputedStyle(document.querySelector('.cdu-screen-row')).fontSize,
            smallFontSize: document.querySelector('.cdu-cell.small') ? getComputedStyle(document.querySelector('.cdu-cell.small')).fontSize : null,
            screenWidth: document.querySelector('.cdu-screen').getBoundingClientRect().width,
            dialogWidth: document.querySelector('.cdu-dialog').getBoundingClientRect().width,
            overflow: document.documentElement.scrollWidth > innerWidth,
            pageOverflow: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(el.parentElement).overflowX !== 'auto').slice(0, 8).map(el => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width })),
            verticalOverflow: ${JSON.stringify(['.cdu-dialog', ...(scrollPanel ? [] : ['.cdu-content']), '.cdu-function-keys', '.cdu-entry-keys'])}.some(selector => {
              const el = document.querySelector(selector); return el.scrollHeight > el.clientHeight + 1;
            }),
            overflowing: ['.cdu-dialog', '.cdu-content', '.cdu-keypad', '.cdu-function-keys', '.cdu-entry-keys'].map(selector => {
              const el = document.querySelector(selector); return [selector, el.clientHeight, el.scrollHeight];
            }).filter(([, client, scroll]) => scroll > client + 1),
            keypadScrolls: (() => { const el = document.querySelector('.cdu-keypad'); return el.scrollHeight > el.clientHeight + 1; })(),
            visibleKeys: [...document.querySelectorAll('.cdu-key')].every(el => {
              const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
            }),
            keysFitWidth: [...document.querySelectorAll('.cdu-key')].every(el => {
              const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth;
            }),
            lastKeyReachable: (() => {
              const keypad = document.querySelector('.cdu-keypad'), content = document.querySelector('.cdu-content');
              const keys = [...keypad.querySelectorAll('.cdu-key')];
              content.scrollTop = content.scrollHeight; keypad.scrollTop = keypad.scrollHeight;
              const r = keys.at(-1).getBoundingClientRect(); keypad.scrollTop = 0; content.scrollTop = 0;
              return r.top >= 0 && r.bottom <= innerHeight + .5;
            })(),
            screenVisible: (() => { const r = document.querySelector('.cdu-screen').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })(),
            cells: document.querySelectorAll('.cdu-screen-row').length,
            minKey: [...document.querySelectorAll('.cdu-keypad .cdu-key')].reduce((min, el) => { const r = el.getBoundingClientRect(); return [Math.min(min[0], r.width), Math.min(min[1], r.height)]; }, [Infinity, Infinity]),
            minLineKey: [...document.querySelectorAll('.cdu-line-key')].reduce((min, el) => { const r = el.getBoundingClientRect(); return [Math.min(min[0], r.width), Math.min(min[1], r.height)]; }, [Infinity, Infinity]),
            screen: document.querySelector('.cdu-screen').getAttribute('aria-label'),
          };`, value => value.viewport === width && value.viewportHeight === height
            && !value.verticalOverflow && (compact || (!value.keypadScrolls && value.visibleKeys))
            && (!compact || (value.keysFitWidth && value.lastKeyReachable && (scrollPanel || value.screenVisible)))
            && (width !== 1440 || height !== 1000 || parseFloat(value.fontSize) >= 18));
          assert.equal(measurements.overflow, false, `${id} CDU fits ${width}px: ${JSON.stringify(measurements.pageOverflow)}`);
          assert.equal(measurements.verticalOverflow, false, `${id} CDU dialog needs no scrolling at ${width}x${height}: ${JSON.stringify(measurements)}`);
          assert.equal(measurements.viewport, width, 'CDU uses the requested viewport');
          assert.equal(measurements.viewportHeight, height, 'CDU uses the requested viewport height');
          if (compact) {
            assert.equal(measurements.keysFitWidth, true, `${id} CDU keys fit the width at ${width}x${height}`);
            if (!scrollPanel) assert.equal(measurements.screenVisible, true, `${id} CDU display stays on screen at ${width}x${height}`);
            assert.equal(measurements.lastKeyReachable, true, `${id} CDU keypad scrolls to its last key at ${width}x${height}: ${JSON.stringify(measurements)}`);
          } else {
            assert.equal(measurements.keypadScrolls, false, `${id} CDU keypad needs no scrolling at ${width}x${height}: ${JSON.stringify(measurements)}`);
            assert.equal(measurements.visibleKeys, true, `${id} CDU keeps every key on screen at ${width}x${height}`);
          }
          if (width === 1440 && height === 1000) assert.ok(parseFloat(measurements.fontSize) >= 18, `CDU desktop text is readable: ${JSON.stringify(measurements)}`);
          if (measurements.smallFontSize) assert.ok(parseFloat(measurements.smallFontSize) >= parseFloat(measurements.fontSize) * .75, `CDU small text stays readable: ${JSON.stringify(measurements)}`);
          if (measurements.smallFontSize) assert.ok(parseFloat(measurements.smallFontSize) >= 10, `CDU small text never drops below 10px at ${width}x${height}: ${JSON.stringify(measurements)}`);
          assert.equal(measurements.cells, 14);
          assert.ok(measurements.minKey[0] >= 44 && measurements.minKey[1] >= minKeyHeight - .5, `${id} CDU ${width}x${height} keypad touch targets (min ${measurements.minKey}, need 44x${minKeyHeight})`);
          // Line-select keys follow the display's row pitch, so they are a little shorter than keypad keys on the smallest phones.
          assert.ok(measurements.minLineKey[0] >= 44 && measurements.minLineKey[1] >= (landscape ? 32 : fitPhone ? 30 : 36) - .5, `${id} CDU ${width}x${height} line-select touch targets (min ${measurements.minLineKey})`);
          assert.match(measurements.screen, /PERF INIT|APPR/);
          if (id.startsWith('pmdg-')) {
            assert.match(measurements.screen, /▯▯▯\.▯\/24/);
            assert.doesNotMatch(measurements.screen, /ê/);
          }
          fs.writeFileSync(path.join(OUTPUT, `${id}-cdu-${width}x${height}.png`), (await win.webContents.capturePage()).toPNG());
          if (width === 320) {
            await evaluate(`const first = document.querySelector('.cdu-help-toggle'); first.focus();
              first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
              await layoutTest.settle();`);
            assert.equal(await evaluate(`const last = [...document.querySelectorAll('.cdu-keypad button')].at(-1);
              const rect = last.getBoundingClientRect();
              return document.activeElement === last && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === last;`), true,
            `${id}: Shift+Tab reveals the focused last key at ${width}x${height}`);
            await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); await layoutTest.settle();`);
            assert.equal(await evaluate(`return document.activeElement === document.querySelector('.cdu-help-toggle');`), true, 'Tab wraps back to the visible header');
            await evaluate(`document.querySelector('.cdu-content').scrollTop = 0; document.querySelector('.cdu-keypad').scrollTop = 0;`);
          }
          if (scrollPanel) {
            await evaluate(`document.querySelector('.cdu-help-toggle').click(); await layoutTest.settle();`);
            const helpVisible = await evaluate(`const help = document.querySelector('#cdu-help h3').getBoundingClientRect();
              const content = document.querySelector('.cdu-content').getBoundingClientRect();
              return help.top >= content.top && help.bottom <= content.bottom;`);
            assert.equal(helpVisible, true, `${id}: help scrolls into view on ${width}x${height}`);
            await evaluate(`document.querySelector('.cdu-help-toggle').click(); await layoutTest.settle(); document.querySelector('.cdu-content').scrollTop = 0;`);
          }
        }
        await evaluate(`document.querySelector('.cdu-content').scrollTop = 9999;`);
        await win.webContents.capturePage(); await wait(50);
        assert.equal(await evaluate(`return document.querySelector('.cdu-content').scrollTop;`), 0, 'at 844x390 only the keypad scrolls; the display stays fixed');
        await evaluate(`document.querySelector('.cdu-help-toggle').click(); await layoutTest.settle();`);
        assert.equal(await evaluate(`return Boolean(document.querySelector('#cdu-help')) && getComputedStyle(document.querySelector('.cdu-keypad')).display === 'none';`), true, 'help replaces the keypad without expanding the dialog');
        await evaluate(`document.querySelector('.cdu-help-toggle').click(); await layoutTest.settle();`);
        // Periodic display reads share this transcript with key commands. Only
        // inspect commands sent after the action, even if a read finishes last.
        const lineKeyStart = await evaluate(`const start = layoutTest.cduSent.length;
          document.querySelector('[aria-label="Right line select 2"]').click(); await layoutTest.settle(); return start;`);
        assert.equal(await settled(`return layoutTest.cduSent.slice(${lineKeyStart}).at(-1)?.type === 'requestCduState';`, Boolean), true, 'display refresh continues after a key press');
        const lineCommand = await settled(`return layoutTest.cduSent.slice(${lineKeyStart}).find(message => message.type === 'sendCduKey');`, Boolean);
        assert.equal(lineCommand?.key, 'R2');
        await evaluate(`const select = document.querySelector('[aria-label="CDU unit"]'); select.value = 'right'; select.dispatchEvent(new Event('change', { bubbles: true })); await layoutTest.settle();`);
        assert.equal(await settled(`return !document.querySelector('.cdu-entry-keys [data-key="A"]').disabled;`, Boolean), true, 'right CDU is ready for input');
        const entryKeyStart = await evaluate(`const start = layoutTest.cduSent.length;
          document.querySelector('.cdu-entry-keys [data-key="A"]').click(); await layoutTest.settle(); return start;`);
        const entryCommand = await settled(`return layoutTest.cduSent.slice(${entryKeyStart}).find(message => message.type === 'sendCduKey');`, Boolean);
        assert.equal(entryCommand?.key, 'A');
        assert.equal(entryCommand?.side, 'right');
        const keyboardStart = await evaluate(`const start = layoutTest.cduSent.length;
          const button = document.querySelector('[data-cdu-modal] button[aria-pressed]'); button.click(); button.focus(); button.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true })); await layoutTest.settle(); return start;`);
        const keyboardCommand = await settled(`return layoutTest.cduSent.slice(${keyboardStart}).find(message => message.type === 'sendCduKey');`, Boolean);
        assert.equal(keyboardCommand?.key, 'B');
        const typeAheadStart = await evaluate(`const start = layoutTest.cduSent.length; for (const key of ['K', 'L', 'A', 'X']) {
          document.querySelector('.cdu-entry-keys [data-key="' + key + '"]').click(); await layoutTest.settle();
        } return start;`);
        assert.equal(await evaluate(`return [...document.querySelectorAll('.cdu-entry-keys button')].every(button => !button.disabled);`), true, 'type-ahead leaves the touch keypad enabled');
        assert.deepEqual(await settled(`return layoutTest.cduSent.slice(${typeAheadStart}).filter(message => message.type === 'sendCduKey').map(message => message.key);`, keys => keys.length >= 4), ['K', 'L', 'A', 'X'], 'fast taps arrive in order');
        // Match the reported iPhone's usable Safari height, independently of
        // the layout viewport. Also account for safe-area space and panning.
        win.setContentSize(390, 844);
        await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const [visibleHeight, bottomInset, offsetTop] of [[844, 0, 0], [730, 34, 0], [690, 0, 12], [696, 0, 0]]) {
          await evaluate(`document.documentElement.style.setProperty('--ff-visual-viewport-height', '${visibleHeight}px');
            document.documentElement.style.setProperty('--ff-visual-viewport-offset-top', '${offsetTop}px');
            document.querySelector('.cdu-dialog').style.paddingBottom = '${bottomInset}px';`);
          await win.webContents.capturePage();
          const fit = await settled(`const dialog = document.querySelector('.cdu-dialog').getBoundingClientRect();
            const keypad = document.querySelector('.cdu-keypad');
            const keys = [...document.querySelectorAll('.cdu-key')];
            return {
              top: dialog.top, bottom: dialog.bottom,
              scrolls: keypad.scrollHeight > keypad.clientHeight + 1,
              visible: keys.every(key => {
                const r = key.getBoundingClientRect();
                return r.top >= ${offsetTop} && r.bottom <= ${offsetTop + visibleHeight - bottomInset}
                  && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === key;
              }),
            };`, fit => fit.top === offsetTop && fit.bottom <= offsetTop + visibleHeight && !fit.scrolls && fit.visible);
          assert.deepEqual(fit, { top: offsetTop, bottom: offsetTop + visibleHeight, scrolls: false, visible: true },
            `${id}: all keys fit Safari's ${visibleHeight}px visible height with ${bottomInset}px safe area and ${offsetTop}px offset`);
          await evaluate(`await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));`);
          fs.writeFileSync(path.join(OUTPUT, `${id}-cdu-safari-${visibleHeight}-${bottomInset}.png`), (await win.webContents.capturePage()).toPNG());
        }
        const lastKey = await evaluate(`const key = [...document.querySelectorAll('.cdu-entry-keys button')].at(-1);
          const r = key.getBoundingClientRect(); return { id: key.dataset.key, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), start: layoutTest.cduSent.length };`);
        for (const type of ['touchStart', 'touchEnd']) await Promise.all([
          win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [{ x: lastKey.x, y: lastKey.y }] : [] }),
          win.webContents.capturePage(),
        ]);
        assert.equal(await settled(`return layoutTest.cduSent.slice(${lastKey.start}).find(message => message.type === 'sendCduKey')?.key;`, key => key === lastKey.id), lastKey.id,
          `${id}: the bottom keypad row accepts a touch tap`);
        await evaluate(`document.documentElement.style.removeProperty('--ff-visual-viewport-height');
          document.documentElement.style.removeProperty('--ff-visual-viewport-offset-top');
          document.querySelector('.cdu-dialog').style.removeProperty('padding-bottom');`);
        win.setContentSize(320, 568);
        await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
        await win.webContents.capturePage(); await wait(100);
        assert.equal(await evaluate(`return document.querySelector('[data-cdu-skin-select]');`), null, 'theme selector is removed');
        const defaultLayout = await evaluate(`return {
          smallText: Math.min(...[...document.querySelectorAll('.cdu-cell.small')].map(cell => parseFloat(getComputedStyle(cell).fontSize))),
          clippedText: [...document.querySelectorAll('.cdu-cell')].some(cell => cell.scrollWidth > cell.clientWidth + 1),
          keyWidth: Math.min(...[...document.querySelectorAll('.cdu-keypad .cdu-key')].map(key => key.getBoundingClientRect().width)),
          overflow: document.querySelector('.cdu-content').scrollHeight > document.querySelector('.cdu-content').clientHeight + 1,
          horizontalOverflow: document.querySelector('.cdu-keypad').scrollWidth > document.querySelector('.cdu-keypad').clientWidth + 1,
        };`);
        assert.ok(defaultLayout.smallText >= 10, `${id}: small display labels stay readable: ${JSON.stringify(defaultLayout)}`);
        assert.equal(defaultLayout.clippedText, false, `${id}: characters fit their display columns`);
        assert.ok(defaultLayout.keyWidth >= 44, `${id}: keys remain wide enough to tap`);
        assert.equal(defaultLayout.overflow, false, `${id}: content fits the phone`);
        assert.equal(defaultLayout.horizontalOverflow, false, `${id}: key labels fit without horizontal scrolling`);
        fs.writeFileSync(path.join(OUTPUT, `${id}-cdu-default-320x568.png`), (await win.webContents.capturePage()).toPNG());
        // A browser toolbar or safe-area inset can reduce the actual dialog
        // height without crossing a CSS viewport-height breakpoint.
        await evaluate(`document.documentElement.style.setProperty('--ff-visual-viewport-height', '460px'); await layoutTest.settle();`);
        await win.webContents.capturePage(); await wait(50);
        assert.equal(await evaluate(`const content = document.querySelector('.cdu-content'), keypad = document.querySelector('.cdu-keypad');
          content.scrollTop = content.scrollHeight; keypad.scrollTop = keypad.scrollHeight;
          const key = [...keypad.querySelectorAll('button')].at(-1).getBoundingClientRect(), dialog = document.querySelector('.cdu-dialog').getBoundingClientRect();
          return key.top >= dialog.top && key.bottom <= dialog.bottom && dialog.height <= 461;`), true, 'reduced browser height leaves the last key reachable');
        await evaluate(`document.documentElement.style.removeProperty('--ff-visual-viewport-height'); document.querySelector('.cdu-content').scrollTop = 0; document.querySelector('.cdu-keypad').scrollTop = 0;`);
        await evaluate(`layoutTest.setCduError('CDU key delivery was not confirmed. Check the aircraft before trying again.');`);
        const errorLayout = await settled(`return {
          error: document.querySelector('.cdu-status').textContent,
          overflow: ['.cdu-content', '.cdu-display-area', '.cdu-function-keys', '.cdu-entry-keys'].filter(selector => {
            const el = document.querySelector(selector); return el.scrollHeight > el.clientHeight + 1;
          }),
          // The keypad scrolls on this phone size; the error line must leave its last key reachable, not clipped.
          visible: (() => {
            const keypad = document.querySelector('.cdu-keypad'); keypad.scrollTop = keypad.scrollHeight;
            const reachable = [...keypad.querySelectorAll('.cdu-key')].at(-1).getBoundingClientRect().bottom <= innerHeight + .5;
            keypad.scrollTop = 0; return reachable;
          })(),
        };`, layout => /Check the aircraft/.test(layout.error) && layout.overflow.length === 0 && layout.visible);
        assert.match(errorLayout.error, /Check the aircraft/);
        assert.deepEqual(errorLayout.overflow, [], `${id}: the error message must not clip the keypad`);
        assert.equal(errorLayout.visible, true, `${id}: the error message must leave the last key reachable`);
        await evaluate(`layoutTest.setCduError(null);`);
        await evaluate(`layoutTest.controls.setAvailability({ enabled: false, reason: 'Read-only connection' }); await layoutTest.settle();`);
        assert.equal(await evaluate(`return [...document.querySelectorAll('.cdu-key')].every(el => el.disabled);`), true);
        await evaluate(`layoutTest.cduDisconnect(); await layoutTest.settle();`);
        assert.equal(await settled(`return document.querySelector('.cdu-screen').getAttribute('data-powered');`, powered => powered === 'false'), 'false');
      }
      await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await layoutTest.settle();`);
      assert.equal(await evaluate(`return document.activeElement.hasAttribute('data-cdu-trigger');`), true);
    }
    if (!process.env.FF_CDU_LAYOUT_ONLY && !process.env.FF_AIRCRAFT_TOOLS_ONLY && !process.env.FF_AUTOTAXI_LAYOUT_ONLY) {
      // The CDU tests above override renderer metrics independently of the
      // native window. Restore it before checking responsive aircraft views.
      await win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      await checkTolissPage();
      await checkZiboPage();
      await checkStock737Page();
      await checkStockA330Page();
      await checkMountedNumericDrafts({ evaluate });
      await checkPanelsFirstViews(false);
      await checkThrottleStyles();
      await checkAircraftDiscovery();
    }
    assert.deepEqual(errors, [], 'no runtime errors');
    console.log(process.env.FF_CDU_LAYOUT_ONLY === '1'
      ? 'CDU layout passed for the Fenix launcher and FBW/PMDG dialog and fullscreen panels, including key entry, navigation, lock, pin, visibility and access changes.'
      : process.env.FF_AIRCRAFT_TOOLS_ONLY === '1'
      ? 'Aircraft phone tools passed: search, voice, resize focus, search continuity, and visible stale/setup/fallback context.'
      : process.env.FF_AUTOTAXI_LAYOUT_ONLY === '1'
      ? 'PMDG 737 Pushback & taxi passed at desktop, 390px, 320px and landscape: navigation, route preview, maps and stand choices use fake transport.'
      : 'Aircraft layout passed: six families at desktop, 390px, 320px and landscape; phone search/tools, grouped presets, unique controls, command dialog and focus restoration.');
    app.exit(0);
  } catch (error) {
    console.error(error, errors);
    try {
      fs.writeFileSync(path.join(OUTPUT, 'failure.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(OUTPUT, 'failure-layout.json'), JSON.stringify(await evaluate(`return {
        viewport: [innerWidth, innerHeight], scroll: [scrollX, scrollY], focused: document.activeElement.outerHTML.slice(0, 500),
        elements: [...document.querySelectorAll('.aircraft-page-tools, .aircraft-page-title, .aircraft-page-tool-actions, .aircraft-find, .aircraft-find__panel')].map(el => {
          const style = getComputedStyle(el); return { class: el.className, rect: el.getBoundingClientRect().toJSON(),
            display: style.display, position: style.position, width: style.width, flex: style.flex, minWidth: style.minWidth, maxWidth: style.maxWidth };
        }) };`), null, 2));
    } catch (captureError) {
      console.error('Could not capture the failed layout; the original failure is reported above:', captureError);
    }
    app.exit(1);
  }
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  // Keep one complete stylesheet throughout the run, including when another
  // frontend build replaces frontend-dist while screenshots are being captured.
  const layoutCss = fs.readFileSync(path.join(ROOT, 'frontend-dist/tailwind.css'), 'utf8');
  assert(layoutCss.length > 10000, 'build the frontend stylesheet before layout checks');
  const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');
  const loader = require(runtime('aircraft/profiles/aircraft-profile-loader.js'));
  const { buildAircraftControlCapabilities, buildPanelDesignCatalogue } = require(runtime('aircraft/control/aircraft-control-service.js'));
  const registry = require(runtime('aircraft/integration-engine/index.js')).defaultAircraftIntegrationRegistry;
  const { createPmdgCdu, decodePmdgScreen } = require(runtime('telemetry-provider/cdu/pmdg-737.js'));
  const { createPmdg777Cdu } = require(runtime('telemetry-provider/cdu/pmdg-777.js'));
  const { createFbwCdu, decodeFbwScreen } = require(runtime('telemetry-provider/cdu/fbw-a32nx.js'));
  const pmdgCdu = createPmdgCdu({ sendEvent: async () => ({ ok: false }) });
  const pmdg777Cdu = createPmdg777Cdu({ sendEvent: async () => ({ ok: false }) });
  const fbwCdu = createFbwCdu();
  const cduFixture = id => {
    if (id === 'fenix-a320') return { mode: 'external', label: 'Fenix web MCDU', externalPort: 8083, setup: 'Open the Fenix web EFB and select MCDU.' };
    if (!['pmdg-737', 'pmdg-777', 'fbw-a32nx'].includes(id)) return null;
    const adapter = id === 'pmdg-737' ? pmdgCdu : id === 'pmdg-777' ? pmdg777Cdu : fbwCdu;
    const raw = Array(1009).fill(0); raw[1008] = 1;
    // Reconstruct reported empty PERF INIT fields through the real PMDG decoder.
    ['       PERF INIT', 'GW/CRZ CG', '▯▯▯.▯/24', 'PLAN/FUEL', '---.-/15', 'ZFW', '▯▯▯.▯', 'RESERVES', '▯▯.▯', 'COST INDEX', '▯▯▯', '------------------------', '<INDEX', ''].forEach((line, row) => [...line].forEach((char, column) => {
      const offset = (column * 14 + row) * 3; raw[offset] = char === '▯' ? 0xea : char.charCodeAt(0); raw[offset + 2] = row % 2;
    }));
    const lines = Array.from({ length: 12 }, () => ['', '', '']);
    lines[0] = ['QNH', 'TEMP']; lines[1] = ['{cyan}1013{end}', '{cyan}15°{end}'];
    lines[2] = ['MAG WIND', 'BARO']; lines[3] = ['{cyan}270/08{end}', '{cyan}320{end}'];
    lines[10] = ['TRANS ALT', 'LDG CONF']; lines[11] = ['{cyan}5000{end}', '{green}FULL{end}'];
    const screen = id.startsWith('pmdg-') ? decodePmdgScreen(raw) : decodeFbwScreen({ title: '{green}APPR{end}', scratchpad: '{cyan}YSSY{end}', lines, displayBrightness: 1 });
    return { mode: 'integrated', label: adapter.label, setup: adapter.setup, functionKeys: adapter.functionKeys, entryKeys: adapter.entryKeys, screen, sessionId: 'fixture' };
  };
  const fixtures = Object.fromEntries([...new Set([...AIRCRAFT, ...AUTOTAXI_AIRCRAFT, A380, 'tfdi-md-11', ...INCLUDED_A32X])].map(id => {
    const templateId = templateFor(id);
    const profile = loader.loadProfile(`bundled/msfs/${id}`);
    const provider = { simulator: 'msfs', actionTypes: ['aircraft-integration', 'key-event', 'lvar'],
      integrationTransports: ['sdk', 'simconnect-sequence', 'lvar', 'mobiflight-calculator', 'input-event'] };
    const capabilities = buildAircraftControlCapabilities(profile, { profileRevision: 1, capabilities: provider });
    const withoutSdk = id === 'pmdg-737' ? buildAircraftControlCapabilities(profile, { profileRevision: 1,
      capabilities: { ...provider, integrationTransports: provider.integrationTransports.filter(t => t !== 'sdk') } }) : undefined;
    const values = Object.fromEntries(Object.values(registry.getById(templateId)?.fields || {}).map(field => {
      const decode = field.sources[0]?.decode;
      return [field.id, decode?.type === 'boolean' ? false : decode?.type === 'enum' ? Object.values(decode.values)[0] : 0];
    }));
    for (const command of Object.values(capabilities.aircraftCommands.commands)) {
      for (const field of command.brightnessFields || []) values[field] = 50;
    }
    Object.assign(values, { 'mcp.headingDeg': 270, 'mcp.altitudeFt': 12000, 'mcp.speed': 250,
      'mcp.courseCaptainDeg': 270, 'mcp.courseFirstOfficerDeg': 270,
      'radios.nav1ActiveMhz': 109.5, 'radios.nav2ActiveMhz': 109.5, 'radios.nav1StandbyMhz': 110.3, 'radios.nav2StandbyMhz': 110.3 });
    if (id === A380) for (const index of [1, 2]) Object.assign(values, {
      [`radios.com${index}.installed`]: true, [`radios.com${index}.status`]: 0,
      [`radios.com${index}.spacingMode`]: 1, [`radios.com${index}.activeMhz`]: index === 1 ? 122.8 : 121.5,
      [`radios.com${index}.standbyMhz`]: index === 1 ? 123.45 : 124.85,
    });
    if (id === A380) Object.assign(values, { 'flightGuidance.powered': true, 'controls.onGround': true,
      'flightGuidance.speedValue': 200, 'flightGuidance.headingValue': 270,
      'flightGuidance.altitudeValue': 10000, 'flightGuidance.verticalSpeedValue': 0 });
    if (INCLUDED_A32X.includes(id)) Object.assign(values, {
      'fcu.speedKtsNative': 151, 'fcu.headingDegNative': 278,
      'fcu.altitudeFtNative': 11000, 'fcu.verticalSpeedFpmNative': 0,
      'fcu.verticalSpeedFpm': -700, 'systems.mainBusVoltage': 28,
    });
    return [id, { profile: { id, name: profile.name, aircraftTitle: id === 'generic' ? 'Cessna 172 Skyhawk' : profile.name },
      catalogue: buildPanelDesignCatalogue(profile), templateId, capabilities, withoutSdk, values, cdu: cduFixture(id) }];
  }));
  {
    // X-Plane ToLiss A320neo: a parked cockpit with the FCU speed managed (dashed)
    // and heading, altitude and V/S selected, as read from the running aircraft.
    const profile = loader.loadProfile(`bundled/xplane/${TOLISS_INTEGRATION}`);
    const capabilities = buildAircraftControlCapabilities(profile, { profileRevision: 1,
      capabilities: { simulator: 'xplane', actionTypes: ['command', 'dataref', 'aircraft-integration'],
        integrationTransports: ['xplane-command', 'xplane-dataref'] } });
    const values = Object.fromEntries(Object.values(registry.getById(TOLISS_INTEGRATION).fields).map(field => {
      const decode = field.sources[0]?.decode;
      return [field.id, decode?.type === 'boolean' ? false : decode?.type === 'enum' ? Object.values(decode.values)[0] : 0];
    }));
    Object.assign(values, { 'fcu.speedKts': 148, 'fcu.speedDashed': true, 'fcu.speedManaged': true,
      'fcu.headingDeg': 160, 'fcu.altitudeFt': 37000, 'fcu.verticalSpeedFpm': 0, 'fcu.verticalSpeedDashed': true,
      'flightGuidance.fd1': true, 'flightGuidance.fd2': true, 'navigation.captain.mode': 'arc', 'navigation.captain.range': '10',
      'baro.captain.unitHpa': false, 'baro.captain.hpa': 1013, 'baro.captain.inHg': 29.90,
      'baro.firstOfficer.unitHpa': true, 'baro.firstOfficer.hpa': 1010, 'baro.firstOfficer.inHg': 29.83,
      'controls.parkingBrake': true, 'lights.beacon': true,
      'systems.apuMaster': true, 'systems.apuAvailable': true, 'systems.apuN': 100 });
    for (const command of Object.values(capabilities.aircraftCommands.commands)) {
      for (const field of command.brightnessFields || []) values[field] = 80;
    }
    fixtures[TOLISS] = { profile: { id: TOLISS, name: profile.name, aircraftTitle: 'ToLiss A320neo' },
      catalogue: buildPanelDesignCatalogue(profile), templateId: TOLISS_INTEGRATION, capabilities, values, cdu: null };
  }
  {
    // X-Plane Zibo 737-800X: parked with the speed window open, the V/S window
    // closed and both altimeters in inches, as read from the running aircraft.
    const profile = loader.loadProfile(`bundled/xplane/${ZIBO_INTEGRATION}`);
    const capabilities = buildAircraftControlCapabilities(profile, { profileRevision: 1,
      capabilities: { simulator: 'xplane', actionTypes: ['command', 'dataref', 'aircraft-integration'],
        integrationTransports: ['xplane-command', 'xplane-dataref'] } });
    const values = Object.fromEntries(Object.values(registry.getById(ZIBO_INTEGRATION).fields).map(field => {
      const decode = field.sources[0]?.decode;
      return [field.id, decode?.type === 'boolean' ? false : decode?.type === 'enum' ? Object.values(decode.values)[0] : 0];
    }));
    Object.assign(values, { 'mcp.speed': 150, 'mcp.speedWindowOpen': true, 'mcp.heading': 160, 'mcp.altitude': 10000,
      'mcp.courseCaptain': 45, 'mcp.courseFirstOfficer': 45, 'flightGuidance.fdCaptain': true, 'flightGuidance.fdFirstOfficer': true,
      'flightGuidance.mode.headingSelect': true, 'navigation.captain.mode': 'map', 'navigation.captain.range': '10',
      'navigation.firstOfficer.mode': 'map', 'navigation.firstOfficer.range': '10',
      'baro.captain.inHg': 29.92, 'baro.firstOfficer.inHg': 29.92, 'baro.captain.hpa': 1013, 'baro.firstOfficer.hpa': 1013,
      'controls.parkingBrake': true, 'controls.autobrake': 'off', 'lights.beacon': true, 'lights.position': 'steady',
      'lights.navOn': true, 'cabin.seatBelts': 'on', 'cabin.seatBeltsPosition': 2, 'systems.apuBleed': true });
    fixtures[ZIBO] = { profile: { id: ZIBO, name: profile.name, aircraftTitle: 'Zibo 737-800X' },
      catalogue: buildPanelDesignCatalogue(profile), templateId: ZIBO_INTEGRATION, capabilities, values, cdu: null };
  }
  // X-Plane stock aircraft, parked as recorded in the 9 December 2026 checks:
  // the 737 with its speed window open and position lights STEADY, the A330
  // with the FCU speed selected, the V/S window dashed and the strobes on AUTO.
  for (const [id, integration, title, parked] of [
    [STOCK_737, STOCK_737_INTEGRATION, 'Boeing 737-800', {
      'mcp.speed': 150, 'mcp.speedWindowOpen': true, 'mcp.speedIsMach': false, 'mcp.heading': 160, 'mcp.altitude': 10000,
      'mcp.verticalSpeed': 0, 'mcp.courseCaptain': 45, 'mcp.courseFirstOfficer': 45, 'flightGuidance.fdCaptain': true,
      'flightGuidance.fdFirstOfficer': true, 'flightGuidance.mode.headingSelect': true, 'navigation.captain.mode': 'map',
      'navigation.captain.range': '10', 'navigation.firstOfficer.mode': 'map', 'navigation.firstOfficer.range': '10',
      'baro.captain.inHg': 29.92, 'baro.firstOfficer.inHg': 29.92, 'baro.captain.hpa': 1013, 'baro.firstOfficer.hpa': 1013,
      'controls.parkingBrake': true, 'controls.autobrake': 'off', 'lights.beacon': true, 'lights.position': 'steady',
      'lights.positionSwitch': -1, 'lights.navOn': true, 'cabin.seatBelts': 'on', 'cabin.seatBeltsPosition': 2, 'systems.apuBleed': true }],
    [STOCK_A330, STOCK_A330_INTEGRATION, 'A330-300', {
      'fcu.speedKts': 125, 'fcu.headingDeg': 160, 'fcu.altitudeFt': 10000, 'fcu.verticalSpeedFpm': 0, 'fcu.verticalSpeedDashed': true,
      'flightGuidance.fd1': true, 'flightGuidance.fd2': true, 'navigation.captain.mode': 'nav', 'navigation.captain.range': '20',
      'navigation.firstOfficer.mode': 'nav', 'navigation.firstOfficer.range': '20',
      'baro.captain.inHg': 29.92, 'baro.firstOfficer.inHg': 29.92, 'baro.captain.hpa': 1013, 'baro.firstOfficer.hpa': 1013,
      'controls.parkingBrake': true, 'controls.autobrake': 'off', 'lights.beacon': true, 'lights.strobe': 'auto', 'lights.nose': 'off',
      'cabin.seatBelts': 'on', 'cabin.noSmoking': 'auto', 'systems.apuBleed': true }],
  ]) {
    const profile = loader.loadProfile(`bundled/xplane/${integration}`);
    const capabilities = buildAircraftControlCapabilities(profile, { profileRevision: 1,
      capabilities: { simulator: 'xplane', actionTypes: ['command', 'dataref', 'aircraft-integration'],
        integrationTransports: ['xplane-command', 'xplane-dataref'] } });
    const values = Object.fromEntries(Object.values(registry.getById(integration).fields).map(field => {
      const decode = field.sources[0]?.decode;
      return [field.id, decode?.type === 'boolean' ? false : decode?.type === 'enum' ? Object.values(decode.values)[0] : 0];
    }));
    fixtures[id] = { profile: { id, name: profile.name, aircraftTitle: title },
      catalogue: buildPanelDesignCatalogue(profile), templateId: integration, capabilities, values: Object.assign(values, parked), cdu: null };
  }
  fixtures.__pushbackE2E = process.env.FF_PUSHBACK_E2E === '1';
  const pushbackE2E = fixtures.__pushbackE2E
    ? require('../fixtures/pushback-e2e.cjs')(runtime, fixtures['pmdg-737'].capabilities.aircraftCommands) : null;
  const { createViteTestServer } = require('./vite-test-server');
  const { default: vue } = await import(pathToFileURL(path.join(ROOT, 'frontend/node_modules/@vitejs/plugin-vue/dist/index.mjs')).href);
  if (process.argv.includes('--panel-preview')) {
    // Bundle only the actual editor and public command descriptors. This
    // review file can be opened offline without a Vite server or simulator.
    const { build } = await import(pathToFileURL(path.join(ROOT, 'frontend/node_modules/vite/dist/node/index.js')).href);
    const { output } = await build({
      configFile: false, root: ROOT, logLevel: 'error', plugins: [vue()],
      resolve: { alias: { vue: path.join(ROOT, 'frontend/node_modules/vue/dist/vue.runtime.esm-bundler.js'),
        pinia: path.join(ROOT, 'frontend/node_modules/pinia/dist/pinia.mjs') } },
      build: { write: false, cssCodeSplit: false, rollupOptions: {
        input: path.join(ROOT, 'tests/fixtures/aircraft-panels-preview.js'), output: { format: 'iife', inlineDynamicImports: true },
      } },
    });
    const samples = [['pmdg-737','PMDG 737'],['fenix-a320','Fenix A320'],['pmdg-777','PMDG 777'],
      ['fbw-a32nx','FlyByWire A32NX'],['inibuilds-a350-900','iniBuilds A350'],[A380,'iniBuilds A380'],['tfdi-md-11','TFDi MD-11'],
      [STOCK_737,'Laminar 737-800'],[STOCK_A330,'Laminar A330-300'],[ZIBO,'Zibo 737-800X'],[TOLISS,'ToLiss A320']]
      .map(([id,name]) => {
        const { profileKey, profileRevision, configurationId, commands } = fixtures[id].capabilities.aircraftCommands;
        return { name, catalogue: { profileKey, profileRevision, configurationId, commands } };
      });
    const destination = path.join(ROOT, '.tmp', 'FlightFabric-panels.html');
    const css = output.filter(file => file.fileName.endsWith('.css')).map(file => file.source).join('\n');
    const script = output.find(file => file.type === 'chunk').code;
    fs.writeFileSync(destination, `<!doctype html><html lang="en" class="dark"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; media-src data:">
      <title>FlightFabric • Panel Studio</title><style>${layoutCss}\n${css}
      body{padding:clamp(12px,3vw,40px);max-width:1200px;margin:auto;overflow:auto;height:auto}
      header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      header select{min-height:44px;border:1px solid rgb(var(--border));background:rgb(var(--panel));padding:8px}
      header h1{font-size:1.25rem;font-weight:650}header p{font-size:.875rem;color:rgb(var(--muted-foreground))}
      header button{border-radius:8px;padding:10px 16px;color:rgb(var(--success));border:1px solid rgb(var(--success) / .55);min-height:44px}
      header select{border-radius:8px}header{padding-bottom:12px;border-bottom:1px solid rgb(var(--border))}
      header h1{display:flex;align-items:center;gap:10px}header img{width:32px}header p{margin-top:6px}
      @media(max-width:480px){body{padding:6px}header{gap:6px}header button,header select{font-size:13px;padding:7px}}
      </style><header><div><h1><img alt="" src="data:image/svg+xml;base64,${fs.readFileSync(path.join(ROOT,'frontend/assets/app-mark.svg')).toString('base64')}">FlightFabric · Panel Studio</h1>
      <p>Offline preview · Simulated values and recorded speech · Layouts saved in this browser</p></div>
      <audio id="sample-speech" src="data:audio/wav;base64,${fs.readFileSync(path.join(ROOT,'tests/fixtures/voice/heading-270-zira.wav')).toString('base64')}"></audio>
      <button id="sample-play" type="button">Play voice demo</button>
      <select id="sample" aria-label="Sample aircraft"></select></header><main id="app"></main>
      <script id="samples" type="application/json">${JSON.stringify(samples).replaceAll('<','\\u003c')}</script>
      <script>${script.replaceAll('</script','<\\/script')}</script></html>`);
    console.log('Offline preview written to', destination);
    return;
  }
  const server = await createViteTestServer({ configFile: false, root: ROOT, logLevel: 'error',
    cacheDir: path.join(OUTPUT, 'vite-cache'), optimizeDeps: { entries: ['tests/fixtures/aircraft-layout-browser.js'] },
    plugins: [vue(), { name: 'aircraft-layout-fixture', configureServer(vite) {
      if (pushbackE2E) vite.middlewares.use('/pushback-e2e', pushbackE2E.middleware);
      vite.middlewares.use('/aircraft-layout.css', (_req, res) => { res.setHeader('Content-Type', 'text/css'); res.end(layoutCss); });
      vite.middlewares.use('/aircraft-layout-fixtures', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(fixtures)); });
      vite.middlewares.use('/aircraft-layout-test', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/aircraft-layout.css"><style>body{margin:0;padding:16px;background:#171b22;color:#d1d5db;font-family:system-ui}#app{max-width:1440px;margin:auto}</style></head><body><div id="app" class="tab-section active"></div><script type="module" src="/tests/fixtures/aircraft-layout-browser.js"></script></body></html>');
      });
    } }], resolve: { alias: { vue: path.join(ROOT, 'frontend/node_modules/vue/dist/vue.runtime.esm-bundler.js'),
      pinia: path.join(ROOT, 'frontend/node_modules/pinia/dist/pinia.mjs') } },
    // Fixtures do not need hot reload; scanning the repository scratch tree delays page loads.
    server: { host: '127.0.0.1', port: 0, watch: null } });
  await server.listen();
  try {
    const env = { ...process.env, FF_AIRCRAFT_LAYOUT_TEST_URL: `http://127.0.0.1:${server.httpServer.address().port}/aircraft-layout-test` };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require('node:child_process').spawn(require('../../electron/node_modules/electron'), [__filename], { env, cwd: ROOT, windowsHide: true, stdio: 'inherit' });
    // Full runs took up to 548 s locally. Hosted Windows reached the old 550 s
    // limit after the panel rotations, before navigation and discovery finished.
    // Keep the individual render waits and all rotation checks unchanged.
    const timeoutMs = 12 * 60 * 1000;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
    clearTimeout(timer);
    assert.equal(timedOut, false, `aircraft layout browser checks exceeded ${timeoutMs / 1000} seconds`);
    assert.equal(code, 0, 'aircraft layout browser checks');
  } finally { await pushbackE2E?.dispose(); await server.close(); }
}
(process.versions.electron ? browser() : main()).catch(error => { console.error(error); process.exit(1); });
