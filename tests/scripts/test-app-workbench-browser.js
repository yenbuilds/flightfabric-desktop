#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { checkPanelRotations } = require('../fixtures/panel-viewports');
const ROOT = path.resolve(__dirname, '../..');
const { TAKEOFF_SCORING_ENABLED, PRESET_STUDIO_ENABLED } = require('../../shared/app-settings-shared');
const OUTPUT = path.join(ROOT, '.tmp/app-workbench-browser');
// In picker order. Use the same qualified profiles to build the real offline catalogues below.
const STUDIO_STARTERS = {
  'bundled/msfs/fbw-a32nx': 'FCU',
  'bundled/msfs/fenix-a320': 'FCU',
  'bundled/msfs/inibuilds-a350-900': 'FCU',
  'bundled/msfs/inibuilds-a380-800-rr': 'FCU',
  'bundled/msfs/pmdg-737': 'MCP',
  'bundled/msfs/pmdg-777': 'MCP',
  'bundled/msfs/tfdi-md-11': 'AFS',
  'bundled/xplane/laminar-737-800': 'MCP',
  'bundled/xplane/laminar-a330-300': 'FCU',
  'bundled/xplane/zibo-737-800': 'MCP',
  'bundled/xplane/toliss-a320-family': 'FCU',
};
const STUDIO_LIGHTING = ['asobo-787', 'inibuilds-a320neo-v2', 'inibuilds-a330', 'microsoft-737-max-8', 'workingtitle-747-8']
  .map(id => 'bundled/msfs/' + id);
const SIZES = [
  ['desktop-wide', 1920, 1080, false], ['desktop', 1440, 900, false], ['desktop-narrow', 900, 800, false],
  ['desktop-compact', 1280, 720, false],
  ['tablet-portrait', 820, 1180, true], ['tablet-landscape', 1180, 820, true],
  ['phone', 390, 844, true], ['phone-narrow', 320, 700, true],
];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function browser() {
  const { app, BrowserWindow } = require('electron');
  const startedAt = Date.now();
  const reportPhase = phase => console.log(`[workbench ${((Date.now() - startedAt) / 1000).toFixed(1)}s] ${phase}`);
  app.setPath('userData', process.env.FF_WORKBENCH_USER_DATA);
  app.disableHardwareAcceleration();
  for (const option of ['disable-gpu', 'disable-gpu-compositing', 'disable-gpu-sandbox']) app.commandLine.appendSwitch(option);
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  await app.whenReady();
  const win = new BrowserWindow({ show: false, width: 1920, height: 1080,
    webPreferences: { contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false } });
  const errors = [], checks = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const evaluate = async body => {
    try { return await win.webContents.executeJavaScript(`(async () => { ${body} })()`); }
    catch (error) { throw new Error(`${error.message}\nBrowser check: ${body}`, { cause: error }); }
  };
  async function capture(name) {
    await win.webContents.capturePage(); await wait(70);
    fs.writeFileSync(path.join(OUTPUT, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  }
  async function checkDesktopAuthorizationRecovery() {
    const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
    fixtureUrl.search = '?desktop=1&scope=read-only';
    for (const width of [1440, 320]) {
      win.setContentSize(width, width === 320 ? 844 : 900);
      await win.loadURL(fixtureUrl.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      assert(await evaluate('return Boolean(window.workbenchTest);'), 'desktop recovery fixture mounted');
      await evaluate('workbenchTest.voice.setBridgeAvailable(true); workbenchTest.profiles.resetAuthorizationScope(); await workbenchTest.nextTick();');
      for (const tab of ['settings', 'timeline']) {
        await evaluate(`await workbenchTest.open('${tab}');`);
        await wait(80);
        const state = await evaluate(`const panel=document.getElementById('tab-${tab}'); return {
          text:panel.textContent,
          overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1,
          preferencesHidden:getComputedStyle(document.getElementById('settings-desktop-preferences')).display==='none',
          settingsDisabled:document.querySelector('#settings-form fieldset').disabled,
          flightActions:panel.querySelectorAll('.timeline-flight-open').length};`);
        assert.match(state.text, tab === 'settings' ? /Waiting for app settings/ : /Waiting for your flight history/);
        assert.doesNotMatch(state.text, /App settings are managed on your PC|Open your history on desktop/);
        assert.equal(state.overflow, false, `${tab}/${width}: desktop recovery guidance fits the viewport`);
        assert.equal(state.preferencesHidden, true);
        assert.equal(state.settingsDisabled, true, 'recognizing the desktop must not bypass authorization');
        if (tab === 'settings') assert.match(state.text, /Voice control/, 'voice configuration survives backend connection loss');
        else assert.equal(state.flightActions, 0, 'history cannot be opened while awaiting access');
        await capture(`desktop-recovery-${tab}-${width}`);
      }
      await evaluate("await workbenchTest.authorize('full-control'); await workbenchTest.open('settings');");
      assert(await evaluate("return !document.getElementById('settings-connection-note') && getComputedStyle(document.getElementById('settings-desktop-preferences')).display!=='none' && !document.querySelector('#settings-form fieldset').disabled;"), 'a fresh grant restores settings without an app restart');
      await evaluate("await workbenchTest.open('timeline');");
      assert(await evaluate("return !!document.querySelector('.timeline-flight-open');"), 'a fresh grant restores saved flights without an app restart');
      await evaluate("await workbenchTest.authorize('read-only');");
      assert(await evaluate("return !document.querySelector('.timeline-flight-open') && document.getElementById('tab-timeline').textContent.includes('Waiting for your flight history');"), 'revoked desktop access removes retained history and returns to recovery guidance');
    }
  }
  async function checkReadbackVoiceSettings() {
    const { KOKORO_MODEL } = require('../../electron/voice/voice-model-manifest');
    const voiceChoices = KOKORO_MODEL.voices.filter(voice => voice.listed !== false).map(({ id, label }) => ({ id, label }));
    const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
    fixtureUrl.search = '?desktop=1';
    for (const initialEngine of ['windows-sapi', 'kokoro']) {
    for (const width of [1440, 390, 320]) {
      win.setContentSize(width, 900);
      await win.loadURL(fixtureUrl.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      await evaluate(`
        const voice = workbenchTest.voice;
        const readback = { selectedEngine: ${JSON.stringify(initialEngine)}, engines: [
          { id: 'kokoro', label: 'Kokoro (offline neural)' },
          { id: 'windows-sapi', label: 'Windows TTS' }] };
        let selectedVoice='af_heart';
        const voices=${JSON.stringify(voiceChoices)};
        const info = () => ({ enabled: true, available: true, readback:{...readback,
          selectedVoice:readback.selectedEngine==='kokoro'?selectedVoice:'', voices:readback.selectedEngine==='kokoro'?voices:[]},
          pushToTalk: { accelerator: 'Control+Alt+Space', registered: true, controllerEnabled: true,
            controller: { binding: { label: 'T.16000M', button: 12 }, state: 'ready', error: '' } } });
        const {createVoiceControlController}=await import('/frontend/src/voice/voice-controller.js');
        let runtimeListener;
        window.readbackSettingsController=createVoiceControlController({voiceStore:voice, globalRef:{},
          readback:{prepare(){},cancel(){}},
          aircraftControlsStore:{availability:{enabled:false},aircraftCommandCatalogue:{}},
          api:{getRuntimeInfo:async()=>info(), onRecognitionEvent:()=>()=>{}, onPushToTalk:()=>()=>{},
            onRuntimeState:listener=>{runtimeListener=listener;return()=>{};},
            setReadbackEngine:async value=>{readback.selectedEngine=value;runtimeListener(info());return info();},
            setReadbackVoice:async (engineId,voiceId)=>{if(engineId!=='kokoro')throw Error('Unsupported engine');
              selectedVoice=voiceId;runtimeListener(info());return info();},
            setPushToTalkShortcut:async accelerator=>{const pushToTalk={accelerator,registered:true};
              runtimeListener({...info(),pushToTalk});return pushToTalk;}}});
        await readbackSettingsController.initialize();
        await workbenchTest.open('settings');
        const {focusVoiceSettings}=await import('/frontend/src/vue/settings-navigation.js');
        await focusVoiceSettings(workbenchTest.tabs);
        document.getElementById('voice-readback-engine').scrollIntoView({block:'center'});
      `);
      assert.equal(await evaluate("return document.getElementById('voice-readback-engine').value;"), initialEngine,
        'Settings reflects the runtime engine instead of replacing it with a UI default');
      if (initialEngine === 'windows-sapi') {
        assert(await evaluate("return !document.getElementById('voice-readback-voice') && !document.getElementById('voice-neural-memory-warning');"),
          'Windows startup has no neural voice picker or neural memory warning');
        await capture(`offline-voice-default-${width}`);
        await evaluate("const select=document.getElementById('voice-readback-engine');select.value='kokoro';select.dispatchEvent(new Event('change',{bubbles:true}));await workbenchTest.nextTick();");
      }
      assert.equal(await evaluate("return document.getElementById('voice-readback-voice').value;"), 'af_heart');
      assert.equal(await evaluate("return document.getElementById('voice-readback-voice').options.length;"), 8);
      assert(await evaluate("return document.getElementById('voice-neural-memory-warning').getClientRects().length > 0 && document.getElementById('voice-readback-engine').getAttribute('aria-describedby') === 'voice-neural-memory-warning';"),
        'selecting Kokoro exposes its RAM warning beside and associated with the engine selector');
      const layout = await evaluate(`
        const microphone=document.querySelector('[data-voice-test]').getBoundingClientRect();
        const feedback=document.querySelector('.voice-feedback-settings').getBoundingClientRect();
        const ptt=document.querySelector('[data-voice-ptt-settings]').getBoundingClientRect();
        return {gap:feedback.top-microphone.bottom, aligned:Math.abs(feedback.left-microphone.left)<1,
          beside:ptt.left>=feedback.right, stacked:ptt.top>=feedback.bottom,
          removedHelp:!document.querySelector('[data-voice-test]').textContent.includes('About this test')};
      `);
      assert(layout.gap >= 16 && layout.gap <= 40 && layout.aligned,
        `${width}: feedback sits directly beneath the microphone test: ${JSON.stringify(layout)}`);
      assert(width >= 1200 ? layout.beside : layout.stacked,
        `${width}: push to talk uses the desktop column or follows the phone stack`);
      assert(layout.removedHelp, 'retired microphone test disclosure is absent');
      await evaluate("const select=document.getElementById('voice-readback-voice');select.value='bf_emma';select.dispatchEvent(new Event('change',{bubbles:true}));await workbenchTest.nextTick();");
      assert.equal(await evaluate('return workbenchTest.voice.runtime.readback.selectedVoice;'), 'bf_emma');
      await evaluate("const select=document.getElementById('voice-readback-engine'); select.value='windows-sapi'; select.dispatchEvent(new Event('change',{bubbles:true})); await workbenchTest.nextTick();");
      assert.equal(await evaluate('return workbenchTest.voice.runtime.readback.selectedEngine;'), 'windows-sapi');
      assert.equal(await evaluate("return document.getElementById('voice-readback-voice');"), null);
      assert.equal(await evaluate("return document.getElementById('voice-neural-memory-warning');"), null);
      await evaluate("document.getElementById('voice-readback-engine').focus(); await workbenchTest.voice.setShortcut('Control+Alt+V'); await workbenchTest.nextTick();");
      assert.deepEqual(await evaluate("const select=document.getElementById('voice-readback-engine'); return {visible:!!select?.getClientRects().length,value:select?.value,focused:document.activeElement===select};"),
        {visible:true,value:'windows-sapi',focused:true}, 'shortcut update retains the usable, focused voice selector');
      assert.equal(await evaluate('return Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1;'), false);
      await evaluate("await workbenchTest.voice.setReadbackEngine('kokoro');await workbenchTest.nextTick();document.getElementById('voice-readback-engine').scrollIntoView({block:'center'});");
      assert.equal(await evaluate("return document.getElementById('voice-readback-voice').value;"), 'bf_emma');
      await capture(`offline-voice-settings-${width}`);
      await evaluate("workbenchTest.voice.setState('listening'); await workbenchTest.nextTick();");
      assert.equal(await evaluate("return document.getElementById('voice-readback-engine').disabled;"), true);
      assert.equal(await evaluate("return document.getElementById('voice-readback-voice').disabled;"), true);
      await evaluate('await readbackSettingsController.dispose();');
    }
    }
  }
  async function checkVoiceRestartHint() {
    const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
    fixtureUrl.search = '?desktop=1';
    for (const width of [1440, 1280, 320]) {
      win.setContentSize(width, width === 320 ? 844 : width === 1280 ? 720 : 900);
      await win.loadURL(fixtureUrl.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      assert(await evaluate('return Boolean(window.workbenchTest);'), 'voice recovery fixture mounted');
      await evaluate(`workbenchTest.voice.setBridgeAvailable(true);
        workbenchTest.voice.applyRuntimeInfo({ enabled:true, available:false, mode:'offline',
          engine:{state:'failed'}, modelBundled:true, error:'Local voice recognition stopped.' });
        workbenchTest.voice.setState('unavailable','Local voice recognition stopped.');
        workbenchTest.voice.setupDismissed=true; workbenchTest.shell.sidebarCollapsed=false;`);
      const navigation = width === 320 ? '#mobile-more-sheet' : '.app-sidebar';
      for (const tab of ['flight', 'timeline', 'autopilot', 'settings']) {
        await evaluate(`await workbenchTest.open('${tab}');
          ${width === 320 ? "document.getElementById('mobile-more-btn').click();" : ''}
          await workbenchTest.nextTick();`);
        await wait(100);
        const state = await evaluate(`const nav=document.querySelector('${navigation}');
          const hint=nav.querySelector('[data-voice-restart-hint]'); const r=hint.getBoundingClientRect();
          const container=hint.closest('.sidebar-navigation, .mobile-more-panel').getBoundingClientRect();
          return {text:hint.textContent, visible:!!hint.getClientRects().length,
            fits:r.left>=0 && r.right<=innerWidth+1 && r.top>=container.top && r.bottom<=Math.min(container.bottom,innerHeight)+1,
            overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1};`);
        assert.equal(state.visible && state.fits && !state.overflow, true, `${tab}/${width}: navigation shows restart advice without visiting Settings or scrolling`);
        assert.match(state.text, /Quit FlightFabric in the system tray/);
        if (tab === 'flight') await capture(`voice-restart-navigation-${width}`);
        if (width === 320) await evaluate('workbenchTest.tabs.closeMoreSheet(); await workbenchTest.nextTick();');
      }
      await evaluate(`await workbenchTest.open('flight');
        ${width === 320 ? "document.getElementById('mobile-more-btn').click();" : 'workbenchTest.shell.sidebarCollapsed=true;'}
        await workbenchTest.nextTick();`);
      assert.match(await evaluate(`return document.querySelector('${navigation} [data-voice-setup-trigger]').title;`), /restart guidance/, 'collapsed sidebar retains an informative voice attention target');
      if (width !== 320) {
        assert.equal(await evaluate("return document.querySelector('.app-sidebar [data-voice-restart-hint]').getClientRects().length;"), 0, 'collapsed sidebar does not overflow with recovery text');
        await capture(`voice-restart-collapsed-${width}`);
      }
      await evaluate(`document.querySelector('${navigation} [data-voice-setup-trigger]').click();`);
      await wait(150);
      assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && !workbenchTest.tabs.moreSheetOpen && document.activeElement.id==='settings-voice-control';"), 'navigation opens and focuses voice settings for details');
      await evaluate('workbenchTest.shell.sidebarCollapsed=false; await workbenchTest.nextTick();');
      for (const tab of ['settings', 'autopilot']) {
        await evaluate(`await workbenchTest.open('${tab}');
          workbenchTest.voice.panelOpen=${tab === 'autopilot'}; await workbenchTest.nextTick();`);
        const selector = tab === 'settings' ? '#settings-voice-control' : '[data-voice-control-panel]';
        await evaluate(`document.querySelector('${selector} [data-voice-restart-hint]').scrollIntoView({block:'center'});`);
        await wait(100);
        const state = await evaluate(`const panel=document.querySelector('${selector}');
          const hint=panel.querySelector('[data-voice-restart-hint]'); const r=hint.getBoundingClientRect();
          return { text:hint.textContent, panelText:panel.textContent, visible:!!hint.getClientRects().length,
            fits:r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1,
            overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1 };`);
        assert.equal(state.visible && state.fits && !state.overflow, true, `${tab}/${width}: recovery hint remains visible and fits`);
        assert.match(state.text, /Quit FlightFabric in the system tray/);
        assert.match(state.panelText, /Local voice recognition stopped\./, 'the actual error stays visible');
        await capture(`voice-restart-${tab}-${width}`);
      }
      await evaluate(`workbenchTest.voice.applyRuntimeInfo({ enabled:true, available:true, engine:{state:'ready'} });
        workbenchTest.voice.setState('unmatched','Command not recognized. Nothing was executed.'); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return document.querySelectorAll('[data-voice-restart-hint]').length;"), 0, 'recovered engine and unrecognized speech do not show restart guidance');
      await evaluate(`window.pttRetryCalls=0;
        window.pttRetryInfo={enabled:true,available:true,engine:{state:'ready'},modelBundled:true,
          pushToTalk:{accelerator:'Control+Alt+Space',registered:false,helperState:'failed',retryable:true,
            failureReason:'watchdog-timeout',error:'Controller input stopped responding.'}};
        workbenchTest.voice.applyRuntimeInfo(window.pttRetryInfo);
        workbenchTest.voice.setState('ready','Global push to talk stopped. The on-screen button is available.');
        workbenchTest.voice.bindRuntime({retryPushToTalk:async()=>{
          window.pttRetryCalls++; workbenchTest.voice.runtime.pttRetrying=true;
          await new Promise(resolve=>{window.resolvePttRetry=resolve;});
          workbenchTest.voice.applyRuntimeInfo({...window.pttRetryInfo,pushToTalk:{...window.pttRetryInfo.pushToTalk,
            helperState:'ready',retryable:false,registered:true,error:''}}); return true;
        }});
        workbenchTest.voice.panelOpen=false;
        await workbenchTest.open('flight'); workbenchTest.shell.sidebarCollapsed=false;
        ${width === 320 ? "document.getElementById('mobile-more-btn').click();" : ''}
        await workbenchTest.nextTick();`);
      await wait(100);
      assert.equal(await evaluate(`const button=document.querySelector('${navigation} [data-voice-ptt-retry]');
        const r=button.getBoundingClientRect(); return !!button.getClientRects().length && !button.closest('[inert]')
          && r.height>=44 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1;`), true,
      `helper recovery is visible in navigation at ${width}`);
      await capture(`voice-ptt-retry-navigation-${width}`);
      if (width === 320) await evaluate('workbenchTest.tabs.closeMoreSheet(); await workbenchTest.nextTick();');
      for (const tab of ['settings', 'autopilot']) {
        await evaluate(`await workbenchTest.open('${tab}'); workbenchTest.voice.panelOpen=${tab === 'autopilot'}; await workbenchTest.nextTick();`);
        const selector = tab === 'settings' ? '#settings-voice-control' : '[data-voice-control-panel]';
        await evaluate(`document.querySelector('${selector} [data-voice-ptt-retry]').scrollIntoView({block:'center'});`);
        await wait(100);
        assert.equal(await evaluate(`const button=document.querySelector('${selector} [data-voice-ptt-retry]'); const r=button.getBoundingClientRect();
          return !button.disabled && r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1
            && Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=innerWidth+1;`), true,
        `${tab}/${width}: retry action fits and is enabled`);
        await capture(`voice-ptt-retry-${tab}-${width}`);
      }
      await evaluate("document.querySelector('[data-voice-control-panel] [data-voice-ptt-retry]').click(); await workbenchTest.nextTick();");
      assert.equal(await evaluate("return window.pttRetryCalls===1 && [...document.querySelectorAll('[data-voice-ptt-retry]')].every(button=>button.disabled && button.getAttribute('aria-busy')==='true');"), true,
        'one shared pending action disables retry on every surface');
      await evaluate("document.querySelector('[data-voice-control-panel] [data-voice-ptt-retry]').click(); await workbenchTest.nextTick();");
      assert.equal(await evaluate('return window.pttRetryCalls;'), 1, 'busy retry cannot be clicked again');
      await capture(`voice-ptt-retry-busy-${width}`);
      await evaluate('window.resolvePttRetry(); await workbenchTest.nextTick();');
      await wait(30);
      assert.equal(await evaluate("return document.querySelectorAll('[data-voice-ptt-retry]').length;"), 0, 'successful recovery hides retry');
      await evaluate(`workbenchTest.voice.applyRuntimeInfo({...window.pttRetryInfo,available:false,engine:{state:'failed'},error:'Local voice recognition stopped.'}); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return !!document.querySelector('[data-voice-control-panel] [data-voice-ptt-retry]') && !!document.querySelector('[data-voice-control-panel] [data-voice-restart-hint]');"), true,
        'simultaneous helper and recognition failures retain both distinct recovery actions');
      for (const helperState of ['idle', 'paused', 'ready']) {
        await evaluate(`workbenchTest.voice.applyRuntimeInfo({...window.pttRetryInfo,pushToTalk:{...window.pttRetryInfo.pushToTalk,helperState:'${helperState}',retryable:false}}); await workbenchTest.nextTick();`);
        assert.equal(await evaluate("return document.querySelectorAll('[data-voice-ptt-retry]').length;"), 0, `${helperState} does not offer helper retry`);
      }
      await evaluate(`workbenchTest.voice.panelOpen=false; await workbenchTest.open('settings'); await workbenchTest.nextTick();
        document.getElementById('voice-ptt-shortcut-foreground').scrollIntoView({block:'center'});`);
      const shortcutNote = await evaluate(`const note=document.getElementById('voice-ptt-shortcut-foreground'); const r=note.getBoundingClientRect();
        return {text:note.textContent, described:!note.closest('[inert]') && document.getElementById('voice-ptt-shortcut').getAttribute('aria-describedby').includes(note.id),
          fits:r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1 && document.documentElement.scrollWidth<=innerWidth+1};`);
      assert.equal(shortcutNote.fits && shortcutNote.described, true, `${width}: shortcut conflict guidance fits and is attached to the recorder`);
      assert.match(shortcutNote.text, /also reaches the app in front.*unassigned in your simulator and other apps/);
      await capture(`voice-shortcut-foreground-${width}`);
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      await evaluate(`const voice=workbenchTest.voice;
        window.shortcutFixture={enabled:true,available:true,engine:{state:'ready'},pushToTalk:{accelerator:'Control+Alt+Space',registered:true,helperState:'ready'}};
        voice.applyRuntimeInfo(shortcutFixture); voice.setState('ready');
        voice.bindRuntime({
          beginShortcutRecording:async()=>{voice.applyRuntimeInfo({...shortcutFixture,shortcutRecording:{active:true},pushToTalk:{...shortcutFixture.pushToTalk,registered:false,helperState:'paused'}});return true;},
          endShortcutRecording:async()=>{voice.applyRuntimeInfo(shortcutFixture);return true;},
          setShortcut:async value=>{if(!voice.shortcutRecording.active)throw new Error('Save lost recording ownership');
            await new Promise(resolve=>{window.finishShortcutSave=resolve;}); shortcutFixture.pushToTalk.accelerator=value;
            voice.applyRuntimeInfo({...shortcutFixture,shortcutRecording:{active:true},pushToTalk:{...shortcutFixture.pushToTalk,registered:false,helperState:'paused'}});return true;}
        });
        const recorder=document.getElementById('voice-ptt-shortcut'); recorder.focus(); recorder.click(); await workbenchTest.nextTick();`);
      await wait(30);
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut'); recorder.focus();
        recorder.dispatchEvent(new KeyboardEvent('keydown',{key:' ',ctrlKey:true,altKey:true,bubbles:true,cancelable:true})); await workbenchTest.nextTick();`);
      assert(await evaluate(`return workbenchTest.voice.shortcutRecording.active
        && document.getElementById('voice-ptt-shortcut-help').textContent.includes('paused; click Cancel to finish')
        && !document.getElementById('settings-voice-control').textContent.includes('Saved shortcut unavailable:')
        && document.querySelector('[data-voice-test-start]').disabled;`), 'recording the saved shortcut keeps PTT paused without reporting a failure');
      await evaluate(`document.getElementById('voice-ptt-shortcut-help').scrollIntoView({block:'center'});`);
      await capture(`voice-shortcut-recording-${width}`);
      await evaluate(`document.getElementById('settings-voice-control').focus(); await workbenchTest.nextTick();`);
      assert.equal(await evaluate('return workbenchTest.voice.shortcutRecording.active;'), false, 'leaving shortcut controls resumes input');
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut'); recorder.focus(); recorder.click(); await workbenchTest.nextTick();`);
      await wait(30);
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut');
        recorder.dispatchEvent(new KeyboardEvent('keydown',{key:'F8',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true})); await workbenchTest.nextTick();
        document.querySelector('[data-voice-shortcut-save]').click(); await workbenchTest.nextTick(); window.dispatchEvent(new Event('blur'));`);
      assert.equal(await evaluate('return workbenchTest.voice.shortcutRecording.active;'), true, 'window blur cannot resume input before an in-flight save completes');
      await evaluate('window.finishShortcutSave(); await workbenchTest.nextTick();'); await wait(30);
      assert(await evaluate("return !workbenchTest.voice.shortcutRecording.active && workbenchTest.voice.runtime.shortcut==='Control+Shift+F8';"), 'completed save ends setup with the chosen binding');
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut'); recorder.focus(); recorder.click(); await workbenchTest.nextTick();`);
      await wait(30);
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut');
        recorder.dispatchEvent(new KeyboardEvent('keydown',{key:'Alt',code:'AltLeft',altKey:true,bubbles:true,cancelable:true})); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return !!document.querySelector('[data-voice-shortcut-save]');"), false, 'modifier down waits for another key or release');
      await evaluate(`document.getElementById('voice-ptt-shortcut').dispatchEvent(new KeyboardEvent('keyup',{key:'Alt',code:'AltLeft',bubbles:true,cancelable:true})); await workbenchTest.nextTick();`);
      assert(await evaluate("return document.getElementById('voice-ptt-shortcut').textContent.includes('Left Alt') && workbenchTest.voice.shortcutRecording.active;"), 'Left Alt alone is an unsaved hold binding');
      await evaluate(`document.querySelector('[data-voice-shortcut-save]').click(); await workbenchTest.nextTick(); window.finishShortcutSave();`);
      await wait(30);
      assert.equal(await evaluate('return workbenchTest.voice.runtime.shortcut;'), 'LeftAlt');
      await evaluate(`const recorder=document.getElementById('voice-ptt-shortcut'); recorder.focus(); recorder.click(); await workbenchTest.nextTick();`);
      await wait(30);
      await evaluate(`document.getElementById('voice-ptt-modifier').focus(); document.getElementById('voice-ptt-modifier').scrollIntoView({block:'center'});`);
      assert(await evaluate(`const picker=document.getElementById('voice-ptt-modifier'); const r=picker.getBoundingClientRect();
        return picker.options.length===9 && r.left>=0 && r.right<=innerWidth+1 && r.width>0 && document.documentElement.scrollWidth<=innerWidth+1;`), `${width}: all eight modifier choices fit the settings form`);
      await capture(`voice-shortcut-modifier-${width}`);
      await evaluate(`const picker=document.getElementById('voice-ptt-modifier'); picker.value='RightSuper'; picker.dispatchEvent(new Event('change',{bubbles:true})); await workbenchTest.nextTick();`);
      assert(await evaluate("return workbenchTest.voice.shortcutRecording.active && workbenchTest.voice.runtime.shortcut==='LeftAlt' && document.getElementById('voice-ptt-shortcut').textContent.includes('Right Win');"), 'the selector prepares a Windows binding without firing the OS key');
      await evaluate(`document.querySelector('[data-voice-shortcut-cancel]').click(); await workbenchTest.nextTick();`);
      assert(await evaluate("return !workbenchTest.voice.shortcutRecording.active && workbenchTest.voice.runtime.shortcut==='LeftAlt';"), 'cancel preserves the saved modifier binding');
      // Removal uses the same saved-binding boundary without a recording lease.
      await evaluate(`const voice=workbenchTest.voice; window.shortcutRemovals=[];
        shortcutFixture.pushToTalk.controllerEnabled=true;
        shortcutFixture.pushToTalk.controller={binding:{label:'Honeycomb Bravo Throttle Quadrant',button:3},state:'ready',error:''};
        voice.applyRuntimeInfo(shortcutFixture);
        voice.bindRuntime({setShortcut:async value=>{
          shortcutRemovals.push(value); await new Promise(resolve=>{window.finishShortcutRemoval=resolve;});
          shortcutFixture.pushToTalk.accelerator=value; voice.applyRuntimeInfo(shortcutFixture); return true;
        }}); await workbenchTest.nextTick();`);
      for (const input of ['screen', 'controller', 'keyboard']) {
        await evaluate(`document.querySelector('[data-voice-input-choice="${input}"]').click(); await workbenchTest.nextTick();
          document.querySelector('[data-voice-input-bindings]').scrollIntoView({block:'center'});`);
        assert(await evaluate(`const summary=document.querySelector('[data-voice-input-bindings]'); const r=summary.getBoundingClientRect();
          return summary.textContent.includes('Left Alt') && summary.textContent.includes('Honeycomb Bravo Throttle Quadrant')
            && workbenchTest.voice.runtime.shortcut==='LeftAlt' && workbenchTest.voice.runtime.controller.binding.button===3
            && shortcutRemovals.length===0 && r.left>=0 && r.right<=innerWidth+1 && document.documentElement.scrollWidth<=innerWidth+1;`), `${width}/${input}: saved bindings remain visible and unchanged when switching views`);
        if (input === 'screen') await capture(`voice-input-bindings-${width}`);
        if (input === 'controller') {
          await evaluate("document.getElementById('voice-controller-foreground').scrollIntoView({block:'center'});");
          assert(await evaluate(`const note=document.getElementById('voice-controller-foreground'); const r=note.getBoundingClientRect();
            return note.textContent.includes('unassigned') && r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1
              && document.querySelector('[data-voice-controller-choose]').getAttribute('aria-describedby')===note.id;`), `${width}: controller conflict guidance fits and is associated with setup`);
          await capture(`voice-controller-foreground-${width}`);
        }
      }
      await evaluate(`
        document.querySelector('[data-voice-input-choice="keyboard"]').click(); await workbenchTest.nextTick();
        document.querySelector('[data-voice-shortcut-remove]').scrollIntoView({block:'center'});`);
      assert(await evaluate(`const r=document.querySelector('[data-voice-shortcut-remove]').getBoundingClientRect();
        return r.height>=40 && r.left>=0 && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth;`), `${width}: remove action fits`);
      await capture(`voice-shortcut-remove-${width}`);
      await evaluate("document.querySelector('[data-voice-shortcut-remove]').focus();");
      for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
        type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
        ...(type === 'keyDown' ? { text: '\r', unmodifiedText: '\r' } : {}),
      });
      await wait(50);
      assert(await evaluate("return shortcutRemovals.length===1 && shortcutRemovals[0]==='' && document.querySelector('[data-voice-shortcut-remove]').disabled;"), 'native keyboard removal submits an empty binding once');
      assert(await evaluate("return document.querySelector('[data-voice-shortcut-remove]').textContent==='Removing…' && document.getElementById('voice-ptt-shortcut-help').textContent.includes('Removing keyboard shortcut');"), 'pending removal has specific feedback');
      await evaluate('finishShortcutRemoval(); await workbenchTest.nextTick();'); await wait(30);
      assert(await evaluate("return workbenchTest.voice.runtime.shortcut==='' && workbenchTest.voice.runtime.enabled && workbenchTest.voice.runtime.controller.binding.button===3 && !document.querySelector('[data-voice-shortcut-remove]');"), 'removal preserves controller and voice settings');
      assert.equal(await evaluate('return document.activeElement.id;'), 'voice-ptt-shortcut', 'removing the focused button restores keyboard position');
      assert(await evaluate("return document.getElementById('voice-ptt-shortcut-help').textContent.includes('Keyboard shortcut removed.') && document.querySelector('[data-voice-input-bindings]').textContent.includes('Not set');"), 'completed removal updates the live confirmation and saved summary');
      await evaluate(`shortcutFixture.enabled=false; shortcutFixture.pushToTalk.accelerator='LeftAlt';
        workbenchTest.voice.applyRuntimeInfo(shortcutFixture); workbenchTest.voice.setState('disabled');
        await workbenchTest.nextTick(); document.querySelector('[data-voice-shortcut-remove]').scrollIntoView({block:'center'});`);
      const removePoint = await evaluate("const r=document.querySelector('[data-voice-shortcut-remove]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};");
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...removePoint, button: 'left', clickCount: 1 });
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...removePoint, button: 'left', clickCount: 1 });
      assert.equal(await evaluate('return shortcutRemovals.length;'), 2, 'native pointer can remove a shortcut while voice is off');
      await evaluate('finishShortcutRemoval(); await workbenchTest.nextTick();'); await wait(30);
      assert(await evaluate("return !workbenchTest.voice.runtime.enabled && workbenchTest.voice.runtime.shortcut==='' && document.activeElement.matches('[data-voice-input-choice=keyboard]');"), 'voice stays off and focus returns to the enabled keyboard choice');
      assert(await evaluate("return document.querySelector('[data-voice-input-bindings]').textContent.includes('Saved bindings are inactive.') && document.getElementById('voice-ptt-shortcut-help').textContent.includes('Keyboard shortcut removed.');"), 'voice-off state and removal success are both explained');
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });

      // A fresh Settings session must also preserve the automatically selected keyboard view.
      await win.loadURL(fixtureUrl.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      await evaluate(`const voice=workbenchTest.voice; voice.setBridgeAvailable(true);
        window.lastBindingInfo={enabled:true,available:true,engine:{state:'ready'},pushToTalk:{accelerator:'LeftAlt',registered:true,controllerEnabled:true}};
        voice.applyRuntimeInfo(lastBindingInfo); voice.setState('ready');
        voice.bindRuntime({setShortcut:async value=>{lastBindingInfo.pushToTalk.accelerator=value; voice.applyRuntimeInfo(lastBindingInfo); return true;}});
        await workbenchTest.open('settings');
        await workbenchTest.nextTick(); document.querySelector('[data-voice-shortcut-remove]').scrollIntoView({block:'center'});`);
      assert(await evaluate("return document.querySelector('[data-voice-input-choice=keyboard]').getAttribute('aria-pressed')==='true';"), 'saved keyboard binding opens its settings without selecting a card');
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const lastBindingPoint = await evaluate("const r=document.querySelector('[data-voice-shortcut-remove]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};");
      for (const type of ['mousePressed', 'mouseReleased']) await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...lastBindingPoint, button: 'left', clickCount: 1 });
      await wait(50);
      assert(await evaluate(`const help=document.getElementById('voice-ptt-shortcut-help');
        return workbenchTest.voice.runtime.shortcut==='' && help.getClientRects().length>0
          && help.textContent.includes('Keyboard shortcut removed.') && document.activeElement.id==='voice-ptt-shortcut'
          && document.querySelector('[data-voice-input-choice=keyboard]').getAttribute('aria-pressed')==='true';`), `${width}: removing the only binding keeps confirmation, keyboard settings and focus visible`);
      await evaluate("document.getElementById('voice-ptt-shortcut-help').scrollIntoView({block:'center'});");
      await capture(`voice-last-shortcut-removed-${width}`);
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    }
  }
  try {
    const checkSettingsNavigation = () => require('./settings-navigation-checks')({ win, evaluate, capture, wait, pointerActivate });
    await win.loadURL(process.env.FF_WORKBENCH_TEST_URL);
    win.webContents.debugger.attach('1.3');
    for (let n = 0; n < 180; n++) { if (await evaluate('return Boolean(window.workbenchTest);')) break; await wait(50); }
    assert(await evaluate('return Boolean(window.workbenchTest);'), `fixture initialized: ${errors.join('\n')}`);
    if (process.env.FF_ONBOARDING_ONLY === '1') {
      await require('./onboarding-browser-checks')({ win, evaluate, capture, wait, fixtureUrl: process.env.FF_WORKBENCH_TEST_URL });
      assert.deepEqual(errors, [], 'onboarding has no renderer errors');
      console.log(process.env.FF_ONBOARDING_NAVIGATION_ONLY === '1'
        ? 'Setup navigation passed: permanent expanded/collapsed sidebar and narrow More entries, keyboard/pointer activation, search, saved choices, cancellation, focus return, retained page, draft guards and remote permissions.'
        : process.env.FF_ONBOARDING_LAYOUT_ONLY === '1'
        ? 'Onboarding layout passed: all three steps without scrolling at 1440x900, 1180x760, 1180x680, 900x600 and 760x520; expanded toolbar choices, both MSFS installations at laptop sizes, and reachable 390/320px phone layouts.'
        : 'X-Plane and MSFS onboarding passed on desktop and phone layouts, including voice and recording preferences, MSFS toolbar setup, keyboard input, retries, relaunch and remote access.');
      app.exit(0);
      return;
    }
    if (process.env.FF_VOICE_RECOVERY_ONLY === '1') {
      await checkVoiceRestartHint();
      assert.deepEqual(errors, [], 'voice recovery views have no renderer errors');
      console.log('Voice recovery guidance passed: app-wide sidebar/More navigation, collapsed navigation, Settings and Aircraft at 1440px, 1280px and 320px; hidden after recovery and unrecognized speech.');
      app.exit(0);
      return;
    }
    if (process.env.FF_SETTINGS_UX_ONLY === '1') {
      await checkSettingsNavigation();
      assert.deepEqual(errors, [], 'settings navigation has no renderer errors');
      app.exit(0);
      return;
    }
    if (process.env.FF_READBACK_VOICE_ONLY === '1') {
      await checkReadbackVoiceSettings();
      assert.deepEqual(errors, [], 'offline voice settings have no renderer errors');
      console.log('Offline voice selection passed at desktop, 390px and 320px widths.');
      app.exit(0); return;
    }
    if (process.env.FF_README_CAPTURE_DATE) {
      await require('../../scripts/dev/capture-readme-assets').capture({ win, evaluate });
      assert.deepEqual(errors, [], 'README captures have no renderer errors');
      app.exit(0);
      return;
    }
    if (process.env.FF_DESKTOP_AUTH_RECOVERY_ONLY === '1') {
      await checkDesktopAuthorizationRecovery();
      assert.deepEqual(errors, [], 'desktop authorization recovery has no renderer errors');
      console.log('Desktop authorization recovery passed: Settings and Logbook at 1440px and 320px, independent voice settings, fail-closed permissions, grant recovery and revocation.');
      app.exit(0);
      return;
    }
    await evaluate(`workbenchTest.takeoff.handleTakeoffMessage({ type:'takeoff', final:true, timestampMs:Date.now(),
      aircraft:'PMDG 737-800', icao:'YSSY', runway:'16R', grade:'Recorded', score:null, zone:'Observed runway remaining',
      assessment:'critical', runwayExcursion:true, hopCount:1, flags:[{code:'runway_excursion',severity:'critical',label:'Runway excursion during the takeoff roll'},
        {code:'ground_contact_uncertain',severity:'caution',label:'Brief ground contact, not confirmed'}],
      runwayUse:{remainingFt:3200,runwayLengthFt:8000,usedPct:60,verified:true},
      roll:{distanceFt:4600,durationS:32,durationBasis:'capture',startSource:'standstill'}, liftoff:{iasKts:146,pitchDeg:9},
      rotation:{rateDegS:5,priorMaxRateDegS:8,maxPitchDeg:18},
      lateral:{liftoffOffsetFt:90,liftoffOffsetSide:'right',score:null,grade:'Recorded',verified:true},
      heading:{liftoffDeviationDeg:15,liftoffDeviationSide:'right'},
      screenHeight:{heightFt:35,reached:false}, finalizeReason:'telemetry_gap' }); await workbenchTest.nextTick();`);
    assert.equal(await evaluate("return document.getElementById('dest-progress-label').textContent;"), 'From YSSY RWY 16R -> To YMML RWY 16', 'the shared route label includes the planned runways');
    // Exercise the shell as a keyboard user, including the teleported recording
    // popover. Native key events catch focus paths synthetic clicks cannot.
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const key = async keyCode => {
      const keys = { Return: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Space: [' ', 32], End: ['End', 35] };
      const [name, windowsVirtualKeyCode] = keys[keyCode];
      for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode, ...(type==='keyDown' && name==='Enter' ? {text:'\r',unmodifiedText:'\r'} : {}) });
      await wait(70);
    };
    async function pointerActivate(selector, touch, button = 'left') {
      const point = await evaluate(`const el=document.querySelector(${JSON.stringify(selector)}); let r=el.getBoundingClientRect();
        if(!el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) { el.scrollIntoView({block:'center',behavior:'instant'}); r=el.getBoundingClientRect(); }
        return {x:r.left+r.width/2,y:r.top+r.height/2};`);
      const hit = await evaluate(`const el=document.querySelector(${JSON.stringify(selector)}), target=document.elementFromPoint(${point.x},${point.y}); return {matches:el.contains(target), target:target?.outerHTML.slice(0,300)};`);
      assert(hit.matches, `${selector}: native pointer targets the rendered control at ${JSON.stringify(point)}: ${JSON.stringify(hit)}`);
      if (touch) {
        // The hidden Electron window needs a compositor frame to acknowledge a
        // touch that changes the independently scrolling view's contents.
        for (const type of ['touchStart', 'touchEnd']) await Promise.all([
          Promise.race([
            win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints:type==='touchStart' ? [point] : [] }),
            wait(3000).then(() => { throw new Error(`Timed out sending ${type} to ${selector}`); }),
          ]),
          win.webContents.capturePage(),
        ]);
      } else {
        const location = { x:Math.round(point.x), y:Math.round(point.y), button, clickCount:1 };
        win.webContents.sendInputEvent({ type:'mouseDown', ...location });
        win.webContents.sendInputEvent({ type:'mouseUp', ...location });
      }
      await wait(70);
    }
    async function checkSimbriefMapRoute() {
      for (const [scope, width] of [['full-control', 1440], ['read-only', 390], ['aircraft-control', 320]]) {
        win.setContentSize(width, 844);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: width < 760, maxTouchPoints: 5 });
        const url = new URL(width < 760 ? '/remote' : process.env.FF_WORKBENCH_TEST_URL, process.env.FF_WORKBENCH_TEST_URL);
        url.search = `?scope=${scope}`;
        await win.loadURL(url.href);
        for (let n = 0; n < 180 && !await evaluate('return !!window.workbenchTest;'); n++) await wait(50);
        await evaluate("await workbenchTest.open('livemap');");
        await wait(200);
        const oldRoute = await evaluate("return document.querySelector('#live-map path[stroke-dasharray=\"8 8\"]')?.getAttribute('d');");
        assert(oldRoute, `${scope}: the old route is drawn in Leaflet`);
        await evaluate(`await workbenchTest.open('dispatch');
          const originalFetch=window.fetch;
          window.fetch=async (url,options)=> String(url).startsWith('/api/simbrief?')
            ? new Response(JSON.stringify({ok:true,ofp:{origin:{icao_code:'YSSY',plan_rwy:'34L'},destination:{icao_code:'YBBN',plan_rwy:'01R'}}}),{status:200})
            : originalFetch(url,options);
          workbenchTest.sent.length=0;`);
        await pointerActivate('#sb-fetch-btn', width < 760);
        assert.equal(await evaluate("return document.getElementById('sb-dest').textContent;"), 'YBBN', `${scope}: the real fetch action loads the new briefing`);
        await evaluate("await workbenchTest.open('livemap');");
        await wait(200);
        const route = await evaluate(`return {
          path:document.querySelector('#live-map path[stroke-dasharray="8 8"]')?.getAttribute('d'),
          label:document.getElementById('dest-progress-label').textContent,
          overlay:document.getElementById('live-map-target-primary').textContent,
          overflow:document.documentElement.scrollWidth>innerWidth+1,
          writes:workbenchTest.sent.filter(message=>['flightPlan','setOriginTarget','setDestinationTarget','clearOriginTarget','clearDestinationTarget'].includes(message.type))};`);
        assert(route.path && route.path !== oldRoute, `${scope}: the rendered 2D route changes`);
        assert.equal(route.label, 'From YSSY RWY 34L -> To YBBN RWY 01R');
        assert.match(route.overlay, /^YBBN - /);
        assert.equal(route.overflow, false);
        if (scope !== 'full-control') assert.deepEqual(route.writes, [], 'phone imports send no privileged mutations');
        else assert(route.writes.some(message => message.type === 'flightPlan'), 'desktop imports retain their relay');
        await capture(`simbrief-route-${scope}-${width}`);
      }
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
      console.log('SimBrief map route passed: native fetch on desktop, 390px viewer and 320px paired phone; real Leaflet paths, route labels, and no phone shared-plan mutations.');
    }
    if (process.env.FF_SIMBRIEF_ROUTE_ONLY === '1') {
      await checkSimbriefMapRoute();
      assert.deepEqual(errors, [], 'SimBrief route checks have no browser errors');
      app.exit(0); return;
    }
    async function checkSimulatorSwitch() {
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      for (const width of [1440, 320]) {
        win.setContentSize(width, 844);
        const url = new URL(process.env.FF_WORKBENCH_TEST_URL);
        url.search = '?restart=1';
        await win.loadURL(url.href);
        for (let n = 0; n < 180 && !await evaluate('return !!window.workbenchTest;'); n++) await wait(50);
        await evaluate('await workbenchTest.nextTick();');
        const fits = "Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=innerWidth+1";
        assert(await evaluate(`const button=document.getElementById('header-simulator-btn'), r=button?.getBoundingClientRect();
          return button?.textContent.includes('MSFS 2024') && button.textContent.includes('Connected') && r.right<=innerWidth && (innerWidth>760 || r.height>=44) && ${fits};`),
          `${width}: the header names the running simulator in a fitting control`);
        await capture(`simulator-header-${width}`);
        await pointerActivate('#header-simulator-btn', false);
        const panel = await evaluate(`const button=document.getElementById('header-simulator-btn'), dialog=document.getElementById(button.getAttribute('aria-controls')), r=dialog.getBoundingClientRect();
          return {expanded:button.getAttribute('aria-expanded'), text:dialog.textContent, inside:r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight, fits:${fits}};`);
        assert.equal(panel.expanded, 'true', `${width}: native pointer opens the simulator switch`);
        assert.match(panel.text, /Switch to X-Plane 12[\s\S]*FlightFabric restarts\.[\s\S]*Ends and saves the current recording\./);
        assert(panel.inside && panel.fits, `${width}: the simulator switch stays inside the viewport: ${JSON.stringify(panel)}`);
        await capture(`simulator-switch-${width}`);
        await evaluate('workbenchTest.sent.length=0;');
        await pointerActivate('#header-simulator-switch', false);
        const saving = await evaluate(`const button=document.getElementById('header-simulator-switch'), saves=workbenchTest.sent.filter(m=>m.type==='saveAppSettings');
          return {saves:saves.length, protocol:saves[0]?.settings.simulator.protocol, busy:button.getAttribute('aria-disabled'), label:button.textContent.trim(), focus:document.activeElement.id,
            open:document.getElementById('header-simulator-btn').getAttribute('aria-expanded')};`);
        assert.deepEqual(saving, { saves: 1, protocol: 'XPLANE_WEB', busy: 'true', label: 'Saving...', focus: 'header-simulator-switch', open: 'true' },
          `${width}: the switch saves the simulator and keeps its progress visible`);
        await pointerActivate('#header-simulator-switch', false);
        assert.equal(await evaluate("return workbenchTest.sent.filter(m=>m.type==='saveAppSettings').length;"), 1, `${width}: native input cannot send a second switch while saving`);
        await evaluate(`const request=workbenchTest.sent.find(m=>m.type==='saveAppSettings');
          workbenchTest.emitAppSettingsSaved({requestId:request.requestId, ok:true, settings:request.settings}); await workbenchTest.nextTick();`);
        for (let n = 0; n < 40 && !await evaluate('return workbenchTest.setupFixture.restarts > 0;'); n++) await wait(25);
        assert.equal(await evaluate('return workbenchTest.setupFixture.restarts;'), 1, `${width}: a confirmed save restarts once`);
      }
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
      console.log('Simulator switch passed at 1440px and 320px: running simulator label, native pointer, viewport fit, single confirmed save and restart.');
    }
    if (process.env.FF_SIMULATOR_SWITCH_ONLY === '1') {
      await checkSimulatorSwitch();
      assert.deepEqual(errors, [], 'simulator switch checks have no browser errors');
      app.exit(0); return;
    }
    if (process.env.FF_AIRCRAFT_WORKSPACE_ONLY === '1') {
      for (const width of [1440,390,320]) {
        win.setContentSize(width,900);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:width<760,maxTouchPoints:5});
        await win.loadURL(process.env.FF_WORKBENCH_TEST_URL);
        for(let n=0;n<180&&!await evaluate('return !!window.workbenchTest;');n++)await wait(50);
        await evaluate("workbenchTest.whatsNew.dismiss();await workbenchTest.open('autopilot');");
        assert(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace==='panels' && !document.getElementById('aircraft-cockpit-view').getClientRects().length && document.getElementById('aircraft-panels-view').getClientRects().length;"),'the app opens Aircraft on Panels at '+width);
        assert(await evaluate("return document.querySelectorAll('[data-aircraft-presets-section]').length===1 && document.documentElement.scrollWidth<=innerWidth;"),'one fallback section fits before the panel library connects');
        await evaluate(`await workbenchTest.authorize(innerWidth < 760 ? 'aircraft-control' : 'full-control');
          await workbenchTest.panels.open();
          workbenchTest.panels.select('builtin:presets');
          await workbenchTest.nextTick();`);
        for(let n=0;n<100&&!await evaluate("return !!document.querySelector('.preset-grid [data-panel-command]');");n++)await wait(50);
        assert(await evaluate(`return !!document.querySelector('.preset-grid [data-panel-apply="configuration.lights.takeoff"]')
          && !document.querySelector('[data-aircraft-presets-section]') && document.documentElement.scrollWidth<=innerWidth;`),
          'the authorized grid replaces the fallback in the real shell at '+width);
        await capture(`aircraft-presets-workspace-${width}`);
        await pointerActivate('[data-aircraft-view="controls"]',width<760);
        await evaluate("window.cockpitDraft=document.querySelector('input[aria-label=\"Set HEADING\"]');cockpitDraft.value='275';cockpitDraft.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();");
        await pointerActivate('[data-aircraft-view="panels"]',width<760);
        await pointerActivate('[data-aircraft-view="controls"]',width<760);
        assert(await evaluate("return cockpitDraft===document.querySelector('input[aria-label=\"Set HEADING\"]') && cockpitDraft.value==='275';"),'switching views preserves the entered target');
        await evaluate("await workbenchTest.open('flight');await workbenchTest.open('autopilot');");
        assert.equal(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace;"),'controls','returning to the page keeps the deliberate view choice');
        await capture(`aircraft-cockpit-workspace-${width}`);
        await pointerActivate('[data-aircraft-view="panels"]',width<760);
        await pointerActivate('[aria-label="Find controls"]',width<760);
        assert.equal(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace;"),'panels','catalogue search retains the current Aircraft view');
        await evaluate("const input=document.getElementById('aircraft-find-input');input.value='heading';input.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();");
        await pointerActivate('[data-aircraft-search-result="flightGuidance.heading.set"] button',width<760);
        assert(await evaluate("return document.activeElement.contains(cockpitDraft) && cockpitDraft.value==='275' && !document.querySelector('[data-command-editor], [data-aircraft-controls-modal]');"),'search focuses the real cockpit form without overwriting the draft');
        const findHeading = async () => {
          await evaluate("document.getElementById('vue-main-root').scrollTop=0;");
          await pointerActivate('[aria-label="Find controls"]',width<760);
          await evaluate("const input=document.getElementById('aircraft-find-input');input.value='heading';input.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();");
        };
        await findHeading();
        await capture(`aircraft-discovery-workspace-${width}`);
        if(width===390) {
          win.setContentSize(width,500);
          await evaluate("await workbenchTest.nextTick();");
          await wait(100);
          await capture('aircraft-discovery-workspace-keyboard');
          assert(await evaluate("const close=document.querySelector('[aria-label=\"Close Aircraft search\"]').getBoundingClientRect(),input=document.getElementById('aircraft-find-input').getBoundingClientRect();return close.left>=0&&close.right<=innerWidth&&close.bottom<=innerHeight&&input.width>=100;"),'reduced-height phone keeps input and close reachable');
          assert(await evaluate("return document.querySelector('.aircraft-find__results').getBoundingClientRect().bottom<=document.getElementById('vue-main-root').getBoundingClientRect().bottom;"),'reduced-height result list fits above bottom navigation');
          await pointerActivate('[data-aircraft-search-result="flightGuidance.heading.set"] button',true);
          assert(await evaluate("return document.activeElement.contains(cockpitDraft) && cockpitDraft.value==='275';"),'reduced-height list opens the existing cockpit control');
          win.setContentSize(width,900);
          await findHeading();
        }
        await pointerActivate('[data-aircraft-search-mode="page"]',width<760);
        assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'heading','cockpit link retains the query');
        assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','cockpit link returns focus to the query');
        await evaluate("const input=document.getElementById('aircraft-find-input');input.value='altitude';input.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();");
        assert(await evaluate("return document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace==='controls' && document.querySelector('[data-aircraft-find-current]').getClientRects().length;"),'search reveals a usable cockpit result');
        await capture(`aircraft-discovery-cockpit-values-${width}`);
        await pointerActivate('[data-aircraft-search-mode="commands"]',width<760);
        assert.equal(await evaluate("return document.getElementById('aircraft-find-input').value;"),'altitude','return link retains the cockpit query');
        assert.equal(await evaluate("return document.activeElement.id;"),'aircraft-find-input','return link focuses the query');
        assert(await evaluate("return cockpitDraft===document.querySelector('input[aria-label=\"Set HEADING\"]') && cockpitDraft.value==='275';"),'both search destinations preserve the existing cockpit draft');
        assert(await evaluate("return !!document.querySelector('[data-aircraft-search-result=\"flightGuidance.altitude.set\"]');"),'return link restores command results');
        assert.equal(await evaluate("return workbenchTest.sent.filter(message=>message.type==='aircraftControlCommand').length;"),0,'navigation sends no aircraft commands');
      }
      assert.deepEqual(errors,[],'Aircraft workspace has no browser errors');
      console.log('Aircraft workspace passed: panels-first desktop/390px/320px within the real shell, paired and desktop preset grids, draft retention, page-return memory and cross-view search.');
      app.exit(0);return;
    }
    async function checkPhoneSetup() {
      for (const width of [1440, 900, 320]) {
        win.setContentSize(width, 900);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: width < 760, maxTouchPoints: 5 });
        const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
        fixtureUrl.search = '?desktop=1&phoneSetup=1';
        await win.loadURL(fixtureUrl.href);
        for (let n=0;n<180 && !await evaluate('return !!window.workbenchTest;');n++) await wait(50);
        await evaluate("await workbenchTest.open('flight');");
        if (width === 900) await evaluate('workbenchTest.shell.sidebarCollapsed=true;');
        const entry = width < 760 ? '[data-phone-setup-navigation]' : '[data-phone-setup-sidebar]';
        const originTab = await evaluate('return workbenchTest.tabs.activeTabId;');
        if (width < 760) await pointerActivate('#mobile-more-btn', true);
        if (width === 900) assert(await evaluate("return getComputedStyle(document.querySelector('#header-mobile-access-btn span')).display!=='none';"), 'compact desktop keeps the phone action labelled');
        if (width >= 760) {
          assert(await evaluate("return document.querySelector('.sidebar-nav-utilities [data-phone-setup-sidebar]')?.getAttribute('aria-label')==='Connect a phone or tablet';"), 'Manage keeps an accessible phone shortcut in expanded and collapsed navigation');
          await capture(`phone-linking-sidebar-${width}`);
        }
        await evaluate('window.releasePhoneGuard=workbenchTest.tabs.registerBeforeChangeGuard(()=>false);');
        await pointerActivate(entry, width < 760);
        assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), originTab, 'phone setup respects navigation guards');
        await evaluate('releasePhoneGuard();');
        await pointerActivate(entry, width < 760);
        assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && document.activeElement.id==='settings-phone-tablet-access' && !workbenchTest.tabs.moreSheetOpen;"), 'all entries open and focus one setup section');
        if (width === 1440) {
          await evaluate("await workbenchTest.open('flight'); document.querySelector('[data-phone-setup-sidebar]').focus();");
          await key('Return');
          assert.equal(await evaluate('return document.activeElement.id;'), 'settings-phone-tablet-access', 'keyboard activation focuses the pairing section');
          await evaluate("await workbenchTest.open('flight');");
          await pointerActivate('#header-mobile-access-btn', false);
          assert.equal(await evaluate('return document.activeElement.id;'), 'settings-phone-tablet-access', 'header retains the same pairing destination');
        }
        assert.equal(await evaluate("return !!document.getElementById('phone-setup-qr');"), false, 'access off shows no QR');
        assert(await evaluate(`
          const access = document.getElementById('setting-remote-access');
          const notice = document.getElementById(access.getAttribute('aria-describedby'));
          return notice?.getClientRects().length > 0 && notice.scrollWidth <= notice.clientWidth + 1
            && notice.innerText.includes('Browser connections are unencrypted.')
            && notice.innerText.includes('Use only on a trusted private network.')
            && notice.innerText.includes('Never use work, school or public networks.');
        `), 'the access checkbox warns about unencrypted traffic and unsafe networks before enabling it at every width');
        assert(await evaluate("return ['setting-remote-access','setting-remote-aircraft-control'].every(id=>document.getElementById(id).getClientRects().length>0);"), 'both phone options are visible before access is enabled');
        assert(await evaluate("return document.getElementById('setting-remote-aircraft-control').disabled && document.getElementById('phone-control-access-reason').getClientRects().length>0;"), 'disabled paired-control option explains its prerequisite');
        const pairedPreference = await evaluate("return document.getElementById('setting-remote-aircraft-control').checked;");
        await capture(`phone-linking-off-${width}`);
        await pointerActivate('#setting-remote-access', width < 760);
        assert.equal(await evaluate("return document.getElementById('setting-remote-aircraft-control').disabled;"), false);
        assert.equal(await evaluate("return document.getElementById('setting-remote-aircraft-control').checked;"), pairedPreference, 'enabling access preserves the stored paired-control choice');
        await pointerActivate('[data-phone-restart]', width < 760);
        assert(await evaluate('return workbenchTest.setupFixture.requests.length===1 && workbenchTest.setupFixture.restarts===0;'), 'restart waits for save confirmation');
        await evaluate('await workbenchTest.completeSetupSave(false);');
        assert(await evaluate("return document.querySelector('.phone-setup [role=alert]')?.textContent.includes('Disk is full') && workbenchTest.setupFixture.restarts===0;"), 'failed save leaves useful feedback and never restarts');
        await pointerActivate('[data-phone-restart]', width < 760);
        await evaluate('await workbenchTest.completeSetupSave(true);');
        await wait(100);
        assert.equal(await evaluate('return workbenchTest.setupFixture.restarts;'), 1, 'confirmed save uses the existing restart owner once');
        assert.equal(await evaluate("return !!document.getElementById('phone-setup-qr');"), false, 'saved access still waits for running service confirmation');
        await evaluate('workbenchTest.phoneFixture.active=true; await workbenchTest.systemHost.refresh(); await workbenchTest.nextTick();');
        assert(await evaluate("return !!document.querySelector('#phone-setup-qr svg');"), 'active access reveals a QR in the same place');
        assert(await evaluate("return ['setting-remote-access','setting-remote-aircraft-control'].every(id=>document.getElementById(id).getClientRects().length>0);"), 'active access does not collapse the everyday settings');
        await pointerActivate('#setting-remote-aircraft-control', width < 760);
        assert.equal(await evaluate("return !!document.querySelector('#phone-setup-qr');"), false, 'unsaved control changes still hide sharing until applied');
        await pointerActivate('#setting-remote-aircraft-control', width < 760);
        assert.equal(await evaluate("return !!document.querySelector('#phone-setup-qr svg');"), true, 'restoring the saved choice restores the existing sharing state');
        if (width >= 760) {
          await evaluate("await workbenchTest.open('flight');");
          assert(await evaluate("return !!document.querySelector('[data-phone-setup-sidebar]')?.getClientRects().length;"), 'phone shortcut remains available after access is enabled');
          await pointerActivate(entry, false);
          assert.equal(await evaluate('return document.activeElement.id;'), 'settings-phone-tablet-access', 'permanent link returns directly to the QR section');
        }
        assert(await evaluate("return document.querySelector('#phone-setup-qr').getBoundingClientRect().width>=190;"), 'QR is readable at every tested width');
        assert.equal(await evaluate('return document.documentElement.scrollWidth>innerWidth;'), false, `${width}px: no horizontal overflow`);
        assert.equal(await evaluate("return document.querySelector('.phone-setup').innerText.includes('fixture-private-phone-token');"), false, 'QR credential is never printed');
        await evaluate("document.getElementById('settings-phone-tablet-access').scrollIntoView({block:'start',behavior:'instant'});");
        await capture(`phone-linking-ready-${width}`);
        assert.equal(await evaluate('return document.querySelectorAll("[data-phone-app], [data-phone-app-enable], [data-mobile-voice-setup], [data-phone-voice-access], [data-phone-voice-download]").length;'), 0, 'native app and browser microphone setup are absent at every width');
        assert.equal(await evaluate('return workbenchTest.phoneFixture.voiceRequests;'), 0, 'opening phone settings never polls either phone voice endpoint');
        assert.equal(await evaluate('return document.querySelectorAll("#settings-phone-tablet-access [role=img]").length;'), 1, 'only the normal phone connection QR remains');
        assert(await evaluate("return document.getElementById('phone-setup-address').getClientRects().length>0 && document.querySelector('[data-phone-copy]').getClientRects().length>0;"), 'address and copy action are available without a disclosure');
        assert.equal(await evaluate("return document.getElementById('phone-setup-address').textContent;"), 'http://192.168.1.42:8100/phone');
        await evaluate("window.phoneCopied=''; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{phoneCopied=value;}}});");
        await pointerActivate('[data-phone-copy]', width < 760);
        assert.equal(await evaluate('return phoneCopied;'), 'http://192.168.1.42:8100/phone', 'copy shares only the token-free address');
        await evaluate("await workbenchTest.open('flight'); document.getElementById('vue-main-root').focus();");
        await evaluate(`workbenchTest.phoneFixture.requests=[{id:'native-phone',confirmationCode:'654321',expiresAt:Date.now()+120000}];
          workbenchTest.emitWsMessage({type:'devicePairingRequests',enabled:true,controlsEnabled:true,requests:workbenchTest.phoneFixture.requests}); await workbenchTest.nextTick();`);
        for(let n=0;n<80 && !await evaluate('return document.querySelector("[data-device-pairing-modal]").matches(":modal");');n++) await wait(50);
        assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'flight', 'pairing appears over the current workspace without navigating');
        assert.equal(await evaluate('return document.activeElement.id;'), 'device-pairing-approval-title', 'new requests focus the matching-code prompt');
        const approvalNotice = await evaluate("return document.getElementById('device-pairing-approval-description').innerText;");
        assert.match(approvalNotice, /unencrypted/, 'the PC warns about browser traffic before approval');
        assert.match(approvalNotice, /Never approve access on work, school or public networks/, 'the PC warns against pairing on shared networks');
        assert.match(approvalNotice, /saved panel names and layouts for the active aircraft/, 'control approval discloses saved panel access');
        assert(await evaluate('const d=document.querySelector("[data-device-pairing-modal]"),r=d.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && d.scrollWidth<=d.clientWidth+1;'), 'native modal fits desktop and phone widths');
        await capture(`phone-linking-code-${width}`);
        win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:2,y:2});
        win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:2,y:2});
        assert(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), 'backdrop clicks never dismiss the request');
        await evaluate('document.querySelector("[data-pairing-close]").focus();'); await key('Tab');
        assert(await evaluate('return document.querySelector("[data-device-pairing-modal]").contains(document.activeElement);'), 'keyboard focus stays within the native modal');
        await pointerActivate('[data-pairing-close]', width < 760);
        assert.equal(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), false);
        assert.equal(await evaluate('return document.activeElement.id;'), 'vue-main-root', 'close restores the interrupted workspace focus');
        await evaluate('workbenchTest.emitWsMessage({type:"devicePairingRequests",enabled:true,controlsEnabled:true,requests:workbenchTest.phoneFixture.requests}); await workbenchTest.open("settings");');
        assert.equal(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), false, 'polling and navigation do not reopen dismissed requests');
        await pointerActivate('[data-pairing-review]', width < 760);
        await pointerActivate('[data-phone-approve]', width < 760);
        assert.deepEqual(await evaluate('return workbenchTest.phoneFixture.approvals.map(({requestId,confirmationCode,allowControls})=>({requestId,confirmationCode,allowControls}));'),
          [{requestId:'native-phone',confirmationCode:'654321',allowControls:true}], 'control approval includes the matching request, code and permission');
        assert(await evaluate('return !document.querySelector("[data-device-pairing-modal]").open && workbenchTest.phoneFixture.approvals[0].approvalId;'), 'confirmed approval closes the modal and carries an attempt correlation');
        assert.equal(await evaluate('return document.activeElement.id;'), 'vue-main-root', 'approval restores workspace focus when the Review requests trigger disappears');
        await capture(`phone-approved-${width}`);
        assert(await evaluate(`const toast = document.getElementById('app-feedback-toast');
          const bar = document.querySelector(innerWidth > 760 ? '#vue-footer-root' : '.mobile-tab-bar');
          return toast.checkVisibility({opacityProperty:true}) && toast.innerText.includes('Controls approved')
            && toast.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;`),
          'the visible approval confirmation clears the footer or phone navigation');
        if (width > 760) {
          await pointerActivate('.footer-diagnostics > summary', false);
          assert(await evaluate(`const panel = document.querySelector('.footer-diagnostics-panel').getBoundingClientRect();
            const toast = document.getElementById('app-feedback-toast').getBoundingClientRect();
            return panel.width > 0 && toast.left >= 0 && toast.right <= panel.left;`),
            'Connection details opens clear of the approval confirmation');
          if (width === 900) await capture('phone-approved-diagnostics');
          await evaluate(`document.getElementById('footer-source-link').addEventListener('click', event => {
            event.preventDefault(); window.sourceClicked = event.currentTarget.href;
          }, { once: true });`);
          await pointerActivate('#footer-source-link', false);
          assert.equal(await evaluate('return window.sourceClicked;'), 'https://github.com/yenbuilds/flight-fabric/releases', 'Source receives the click after approval');
        }
        if (width === 1440) {
          await evaluate(`await workbenchTest.open('autopilot'); workbenchTest.voice.panelOpen=true; await workbenchTest.nextTick();
            workbenchTest.phoneFixture.requests=[{id:'multi-a',confirmationCode:'111111',expiresAt:Date.now()+120000},{id:'multi-b',confirmationCode:'222222',expiresAt:Date.now()+120000}];
            workbenchTest.emitWsMessage({type:'devicePairingRequests',enabled:true,controlsEnabled:true,requests:workbenchTest.phoneFixture.requests}); await workbenchTest.nextTick();`);
          assert(await evaluate('const d=document.querySelector("[data-device-pairing-modal]"),r=d.getBoundingClientRect();return workbenchTest.voice.panelOpen && d.matches(":modal") && d.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));'), 'pairing is above an already-open voice dialog');
          await capture('phone-pairing-over-voice-1440');
          await pointerActivate('[data-phone-approve-view]', false);
          assert.equal(await evaluate('return workbenchTest.phoneFixture.approvals.at(-1).allowControls;'), false);
          assert.equal(await evaluate("return document.getElementById('app-feedback-toast-title').textContent;"), 'Viewing approved');
          assert(await evaluate('return document.querySelector("[data-device-pairing-modal]").open && document.querySelectorAll("[data-phone-approve]").length===1;'), 'approving one phone leaves the other request open');
          await pointerActivate('[data-phone-approve]', false);
          assert.equal(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), false);
          assert(await evaluate('return workbenchTest.voice.panelOpen && document.querySelector("[data-aircraft-voice-control-modal]").contains(document.activeElement);'), 'approval returns focus to the interrupted voice dialog without closing it');
          await evaluate('workbenchTest.voice.panelOpen=false;');
          await evaluate(`workbenchTest.phoneFixture.requests=[{id:'expired-phone',confirmationCode:'333333',expiresAt:Date.now()+120000}];
            workbenchTest.emitWsMessage({type:'devicePairingRequests',enabled:true,controlsEnabled:true,requests:workbenchTest.phoneFixture.requests}); await workbenchTest.nextTick();
            const realNow=Date.now; Date.now=()=>realNow()+120001;
            workbenchTest.phoneFixture.requests=[]; workbenchTest.emitWsMessage({type:'devicePairingRequests',enabled:true,controlsEnabled:true,requests:[]}); Date.now=realNow; await workbenchTest.nextTick();`);
          assert(await evaluate('return document.querySelector("[data-device-pairing-modal]").open && document.querySelector("[data-phone-approve]").getAttribute("aria-disabled")==="true";'), 'expired code stays visible with disabled approval until close');
          await key('Escape');
          assert.equal(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), false, 'Escape deliberately dismisses the expired request');
          await evaluate(`workbenchTest.phoneFixture.requests=[{id:'retired-phone',confirmationCode:'112233',expiresAt:Date.now()+120000}];
            workbenchTest.phoneFixture.holdApproval=true;
            workbenchTest.emitWsMessage({type:'devicePairingRequests',enabled:true,controlsEnabled:true,requests:workbenchTest.phoneFixture.requests}); await workbenchTest.nextTick();`);
          await pointerActivate('[data-phone-approve]', false);
          await evaluate("workbenchTest.emitWsMessage({type:'devicePairingApprovalResult',requestId:'another-phone',ok:true});");
          assert(await evaluate('return document.querySelector("[data-phone-approve]").getAttribute("aria-disabled")==="true";'), 'another request cannot settle this approval');
          await wait(10100);
          assert(await evaluate("return !document.getElementById('app-feedback-toast').getClientRects().length;"), 'the approval confirmation dismisses automatically');
          assert(await evaluate('return document.querySelector("[data-phone-approve]").getAttribute("aria-disabled")==="false" && document.querySelector("[data-device-pairing-modal] [role=alert]")?.textContent.includes("not confirmed");'), 'missing approval reply settles with retry feedback across routine host refreshes');
          await pointerActivate('[data-phone-approve]', false);
          const approvedBeforeRevocation=await evaluate('return workbenchTest.phoneFixture.approvals.length;');
          await evaluate("window.retiredApprove=document.querySelector('[data-phone-approve]'); window.retiredRequest=workbenchTest.phoneFixture.approvals.at(-1); await workbenchTest.authorize('read-only'); retiredApprove.click();");
          assert.equal(await evaluate('return workbenchTest.phoneFixture.approvals.length;'), approvedBeforeRevocation, 'revocation blocks a retained approval callback');
          await evaluate('workbenchTest.emitWsMessage({...retiredRequest,type:"devicePairingApprovalResult",ok:true}); workbenchTest.phoneFixture.requests=[];');
          assert.equal(await evaluate('return document.querySelector("[data-device-pairing-modal]").open;'), false, 'late replies cannot restore retired approvals');
          let before = await evaluate("return workbenchTest.sent.filter(message=>message.type==='requestDevicePairingRequests').length;");
          await wait(2700);
          assert.equal(await evaluate("return workbenchTest.sent.filter(message=>message.type==='requestDevicePairingRequests').length;"), before, 'revocation releases pairing polling');
          await evaluate('await workbenchTest.authorize("full-control"); await workbenchTest.open("flight");');
          before = await evaluate("return workbenchTest.sent.filter(message=>message.type==='requestDevicePairingRequests').length;");
          await wait(2700);
          assert(await evaluate("return workbenchTest.sent.filter(message=>message.type==='requestDevicePairingRequests').length;") > before, 'pairing keeps watching while Settings is closed');
        }
      }
      const remoteUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
      remoteUrl.pathname = '/remote';
      remoteUrl.search = '?scope=read-only';
      await win.loadURL(remoteUrl.href);
      for (let n=0;n<180 && !await evaluate('return !!window.workbenchTest;');n++) await wait(50);
      assert.equal(await evaluate("return !!document.querySelector('[data-phone-setup-sidebar]');"), false, 'remote viewers do not offer PC pairing setup');
      await evaluate(`window.phoneVoiceRequests = 0;
        const originalFetch = window.fetch;
        window.fetch = (input, options) => String(input).includes('/api/mobile-voice')
          ? (phoneVoiceRequests++, Promise.resolve(new Response(JSON.stringify({ enabled: true, port: 8101 }))))
          : originalFetch(input, options);
        localStorage.setItem('ff_phone_microphone_guide_v1', JSON.stringify({ step: 3, fingerprint: 'old-test-certificate' }));
        window.dispatchEvent(new Event('flightfabric:phone-microphone-setup'));
        window.dispatchEvent(new Event('flightfabric:mobile-voice-changed'));`);
      assert.equal(await evaluate('return document.querySelectorAll("[data-mobile-voice-setup], [data-phone-voice-start], [data-phone-voice-download]").length;'), 0, 'old setup events cannot reopen certificate installation');
      await evaluate("await workbenchTest.open('autopilot'); workbenchTest.voice.setBridgeAvailable(false); await workbenchTest.nextTick();");
      await pointerActivate('[data-aircraft-voice-control-trigger]', true);
      assert(await evaluate('return workbenchTest.voice.panelOpen;'), 'the desktop voice phrase reference remains available');
      assert.equal(await evaluate('return document.querySelectorAll("[data-mobile-voice-control], [data-mobile-voice-setup-open], [data-voice-push-to-talk]").length;'), 0, 'phone phrase reference has no microphone activation or capture');
      assert.equal(await evaluate('return phoneVoiceRequests;'), 0, 'phone navigation does not contact the deferred voice service');
      assert.equal(await evaluate('return document.documentElement.scrollWidth>innerWidth;'), false, 'phone reference fits the complete 320px app');
      await capture('phone-voice-disabled-320');
      console.log('Phone setup passed: permanent expanded/collapsed sidebar link, guarded pointer/keyboard navigation, desktop/900px/320px layouts, failed-save retry, acknowledged restart, token-free QR/address, app-wide native approval, dismissal, multiple requests, expiry, focus restoration, timeout across host refresh, revocation and stale replies.');
    }
    if (process.env.FF_PHONE_SETUP_ONLY === '1') {
      await checkPhoneSetup();
      assert.deepEqual(errors, [], 'phone setup has no browser errors');
      app.exit(0);
      return;
    }
    async function checkPresetStudio() {
      // Exercise the editor even in builds where the release switch is off.
      const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');
      const { buildPresetDesignCatalogue } = require(runtime('aircraft/control/aircraft-control-service.js'));
      const { readPresetStudio, savePresetStudio } = require(runtime('aircraft/control/preset-studio.js'));
      const root = process.env.FF_WORKBENCH_USER_DATA;
      const folder = path.join(root, 'Custom', 'Aircraft');
      fs.mkdirSync(folder, { recursive:true });
      const file = path.join(folder, 'pmdg-737.yaml');
      fs.writeFileSync(file, `# PMDG 737-800. The first percentage covers panels and flood lighting.
# The second sets flight display brightness. Edit these values and restart FlightFabric.
schemaVersion: 1
override: bundled/msfs/pmdg-737

presets:
  user.preset.nightCockpit:
    label: Night cockpit
    steps:
      - { command: configuration.lighting.cockpit, value: 30 }
      - { command: configuration.lighting.displays, value: 50 }

  user.preset.dayCockpit:
    label: Day cockpit
    steps:
      - { command: configuration.lighting.cockpit, value: 10 } # panels and flood
      - { command: configuration.lighting.displays, value: 90 } # flight displays

aliases:
  "night cockpit": { command: user.preset.nightCockpit }
  "going dark": { command: user.preset.nightCockpit }
  "day cockpit": { command: user.preset.dayCockpit }
  "daytime cockpit": { command: user.preset.dayCockpit }
`);
      const url = new URL(process.env.FF_WORKBENCH_TEST_URL);
      url.search = '?desktop=1&restart=1';
      if (!PRESET_STUDIO_ENABLED) url.searchParams.set('presetStudioFixture', '1');
      win.setContentSize(1440, 900);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:false });
      await win.loadURL(url.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      const start = await evaluate(`localStorage.setItem('ff_preset_studio_profile', 'bundled/msfs/fenix-a321');
        workbenchTest.preparePresets(); return workbenchTest.sent.length;`);
      await pointerActivate('.app-sidebar [data-tab="preset-studio"]', false);
      const pick = selector => pointerActivate('#tab-preset-studio ' + selector, false);
      const fill = (selector, value) => evaluate(`const el=document.querySelector('#tab-preset-studio '+${JSON.stringify(selector)});
        el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true}));
        await workbenchTest.nextTick();`);
      async function checkFit(name) {
        await capture(name);
        assert(await evaluate(`const el = document.querySelector('.preset-studio');
          return el.clientWidth > 0 && el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth;`),
          name + ' fits without horizontal scrolling');
      }
      const key = 'bundled/msfs/pmdg-737';
      const stock = 'bundled/xplane/laminar-737-800', zibo = 'bundled/xplane/zibo-737-800';
      const options = () => evaluate("return Array.from(document.querySelector('#preset-aircraft').options, o => o.value);");
      const chooseAircraft = (id, selector = '#preset-aircraft') => fill(selector, id);
      let replies = 0;
      async function reply(type, expected = key, deliver = true) {
        const messages = await evaluate(`return workbenchTest.sent.slice(${start}).filter(m=>m.type.endsWith('PresetStudio'));`);
        assert.equal(messages.length, ++replies);
        const { requestId, profileKey, revision, edit, type:actual } = messages.at(-1);
        assert.equal(profileKey, expected);
        assert.equal(actual, type);
        const response = { type:'presetStudio', requestId, profileKey };
        try {
          const { profile, ...snapshot } = edit ? savePresetStudio(root, profileKey, revision, edit) : readPresetStudio(root, profileKey);
          Object.assign(response, snapshot, { ok:true, catalogue:buildPresetDesignCatalogue(profile) });
        } catch (error) {
          if (!error.needsReload) throw error;
          Object.assign(response, { ok:false, needsReload:true, error:error.message });
        }
        if (!deliver) return response;
        await evaluate(`workbenchTest.presets.receive(${JSON.stringify(response)});`);
        await wait(80);
      }
      const targets = () => evaluate("return Array.from(document.querySelectorAll('#tab-preset-studio .target'),e=>e.textContent);");
      async function reconnect(expected = key) {
        await evaluate('workbenchTest.presets.disconnect();');
        assert(!await evaluate("return !!document.querySelector('[data-preset-name]');"));
        await evaluate('workbenchTest.preparePresets();');
        assert(await evaluate("return document.querySelector('[data-save-preset]').disabled;"));
        await reply('requestPresetStudio', expected);
      }
      await reply('requestPresetStudio', 'bundled/msfs/fenix-a320');
      assert.equal(await evaluate("return localStorage.getItem('ff_preset_studio_profile');"), 'bundled/msfs/fenix-a320',
        'a remembered A321 opens its shared Fenix library');
      assert.deepEqual(await options(), [...Object.keys(STUDIO_STARTERS).filter(id => id.startsWith('bundled/msfs/')), ...STUDIO_LIGHTING],
        'the same MSFS aircraft as Panel Studio, in the same order');
      assert.deepEqual(await targets(), ['10 %','0 %','90 %'], 'an empty personal file opens the Day cockpit default');
      assert(await evaluate(`const studio = document.querySelector('#tab-preset-studio');
        return studio.querySelector('[aria-label="Default Presets"] [data-preset]') &&
          !studio.querySelector('[data-delete-preset], [data-edit-preset]') &&
          !workbenchTest.presets.start('update') && !workbenchTest.presets.remove('configuration.cockpit.day');`));
      await pick('[data-preset="configuration.cockpit.night"]');
      assert.deepEqual(await targets(), ['25 %','5 %','45 %']);
      await checkFit('preset-studio-defaults');
      await pick('[data-copy-preset]');
      assert.equal(await evaluate("return document.querySelector('[data-preset-phrases]').value;"), '', 'copy leaves voice with the original');
      await fill('[data-step] input', '35');
      await pick('[data-preview-preset]');
      assert.deepEqual(await targets(), ['35 %','5 %','45 %']);
      await pick('[data-cancel-preset]');
      await pick('[data-discard-preset]');
      assert(await evaluate("return document.activeElement.matches('[data-copy-preset]');"));
      assert.deepEqual(await targets(), ['25 %','5 %','45 %'], 'editing a copy leaves the default intact');
      await pick('[data-new-preset]');
      await checkFit('preset-studio-new');
      await fill('[data-preset-name]', 'Temporary draft');
      await pick('[data-cancel-preset]');
      assert(await evaluate("return document.activeElement.matches('#tab-preset-studio dialog [autofocus]');"),
        'Back protects unsaved work and focuses Keep editing');
      await checkFit('preset-studio-discard');
      await pick('dialog [autofocus]');
      assert.equal(await evaluate("return document.querySelector('[data-preset-name]').value;"), 'Temporary draft');
      await pick('[data-cancel-preset]');
      await pick('[data-discard-preset]');
      assert(await evaluate("return document.activeElement.matches('[data-new-preset]');"), 'discard returns to the New button');
      await chooseAircraft(key);
      await reply('requestPresetStudio');
      assert.deepEqual(await targets(), ['30 %','50 %']);
      await pick('[data-preset="configuration.cockpit.night"]');
      assert.deepEqual(await targets(), ['25 %','45 %'], 'the PMDG has no independent flood setting');
      assert.match(await evaluate("return document.querySelector('.preset-studio .phrases').textContent;"),
        /night cockpit lighting/, 'a default advertises a phrase that the personal file has not overridden');
      await pick('[data-preset="user.preset.nightCockpit"]');
      await checkFit('preset-studio-library');
      assert(await evaluate(`const item = document.querySelector('.preset-studio [data-preset]').getBoundingClientRect();
        const step = document.querySelector('.preset-studio [data-step]').getBoundingClientRect();
        return item.width > 0 && item.right <= step.left && item.width < step.width;`),
        'the desktop library leaves the larger workspace to its right for the sequence');
      win.setContentSize(320, 810);
      await wait(120);
      await checkFit('preset-studio-library-320');
      await pick('[data-preset="user.preset.dayCockpit"]');
      assert.deepEqual(await targets(), ['10 %','90 %']);
      win.setContentSize(1440, 900);
      await wait(120);
      await pick('[data-edit-preset]');
      assert(await evaluate("return document.activeElement.matches('[data-preset-name]');"));
      await fill('[data-preset-phrases]', 'going dark');
      assert(await evaluate("return document.querySelector('[data-save-preset]').disabled;"), 'another preset owns this phrase');
      await fill('[data-preset-phrases]', 'day cockpit\ndaytime cockpit');
      await fill('[data-step] input', '101');
      assert(await evaluate("return document.querySelector('[data-save-preset]').disabled;"));
      await fill('[data-step] input', '15');
      await fill('.picker input','lights');
      await checkFit('preset-studio-edit');
      assert(await evaluate(`const step = document.querySelector('.preset-studio [data-step]').getBoundingClientRect();
        const picker = document.querySelector('.preset-studio .picker input').getBoundingClientRect();
        return step.width > 0 && step.right <= picker.left && picker.width > 0;`),
        'the desktop step picker sits alongside the sequence');
      const matches = () => evaluate("return Array.from(document.querySelectorAll('#tab-preset-studio [data-add-step]'), b => b.dataset.addStep);");
      await fill('[data-step-system]', 'lights');
      const filtered = await matches();
      assert(filtered.includes('lights.beacon.set') && !filtered.includes('configuration.lights.afterLanding'), 'system filter narrows the search');
      await fill('.picker input', 'lights.beacon.set');
      assert.deepEqual(await matches(), ['lights.beacon.set'], 'search still works within a system');
      await fill('[data-step-system]', '');
      await fill('.picker input', 'lights');
      assert((await matches()).includes('configuration.lights.afterLanding'), 'All systems restores matching presets');
      await pick('[data-move="1"]');
      await reconnect();
      assert.deepEqual(await evaluate("return Array.from(document.querySelectorAll('[data-step] input'), el=>el.value);"), ['90','15']);
      assert(await evaluate("return document.activeElement.matches('[data-preset-name]');"), 'restored editor regains keyboard focus');
      await pick('[data-preview-preset]');
      await checkFit('preset-studio-preview');
      assert.deepEqual(await targets(), ['90 %','15 %']);
      assert.equal(await evaluate("return workbenchTest.sent.filter(m=>m.type==='savePresetStudio').length;"), 0);
      await pick('[data-save-preset]');
      assert(!await evaluate("return !!document.querySelector('[data-restart-preset]');"), 'wait for a successful save before offering restart');
      await reply('savePresetStudio');
      await checkFit('preset-studio-saved');
      await evaluate(`window.originalRestartConfirm = window.confirm;
        window.confirm = message => { window.restartPrompt = message; return false; };`);
      await pick('[data-restart-preset]');
      assert.match(await evaluate('window.confirm = window.originalRestartConfirm; return window.restartPrompt;'), /Restart FlightFabric now/);
      assert.equal(await evaluate('return workbenchTest.setupFixture.restarts;'), 0, 'cancel keeps Preset Studio open');
      assert.match(fs.readFileSync(file,'utf8'), /lighting\.displays, value: 90 \} # flight displays\s+- \{ command: configuration\.lighting\.cockpit, value: 15 \} # panels and flood/);
      await pick('[data-copy-preset]');
      assert.equal(await evaluate("return document.querySelector('[data-preset-phrases]').value;"), '');
      await pick('[data-save-preset]');
      await reply('savePresetStudio');
      await pick('[data-delete-preset]');
      assert(await evaluate("return document.activeElement.textContent==='Cancel';"));
      const changedFile = fs.readFileSync(file,'utf8') + '# external change before delete\n';
      fs.writeFileSync(file, changedFile);
      await pick('[data-confirm-delete]');
      await reply('savePresetStudio');
      assert.equal(fs.readFileSync(file,'utf8'), changedFile);
      assert(await evaluate(`return document.activeElement.matches('#tab-preset-studio .reload') &&
        document.querySelector('[data-delete-preset]').disabled;`), 'a rejected delete offers Reload before editing again');
      await pick('.reload');
      await reply('requestPresetStudio');
      await pick('[data-delete-preset]');
      await pick('[data-confirm-delete]');
      await reply('savePresetStudio');
      await pick('[data-new-preset]');
      await fill('[data-preset-name]','Custom lighting');
      await fill('.picker input','cockpit lighting');
      await pick('[data-add-step="configuration.lighting.cockpit"]');
      await fill('[data-step] input','45');
      await fill('[data-preset-phrases]','custom lighting');
      const customId = await evaluate('return workbenchTest.presets.validation.preset.id;');
      const baseline = fs.readFileSync(file,'utf8');
      fs.appendFileSync(file, '# manual edit\n');
      await pick('[data-preview-preset]');
      await pick('[data-save-preset]');
      await reply('savePresetStudio');
      assert(await evaluate(`return document.querySelector('[data-save-preset]').disabled &&
        document.activeElement.matches('[data-check-draft]') && !workbenchTest.presets.save();`),
        'a stale save keeps the draft and offers a file check before another write');
      assert.equal(fs.readFileSync(file,'utf8'), baseline + '# manual edit\n');
      fs.writeFileSync(file, baseline);
      await pick('[data-check-draft]');
      await reply('requestPresetStudio');
      assert(await evaluate("return document.activeElement.matches('[data-preview-preset]');"),
        'the preview has an enabled keyboard destination after the file is restored');
      await pick('[data-preview-preset]');
      fs.appendFileSync(file, '# manual edit\n');
      await reconnect();
      assert(await evaluate("return document.querySelector('[data-save-preset]').disabled && document.querySelector('[data-preset-name]').value==='Custom lighting';"));
      assert.equal(fs.readFileSync(file,'utf8'), baseline + '# manual edit\n');
      fs.writeFileSync(file, baseline);
      await pick('[data-check-draft]');
      await reply('requestPresetStudio');
      assert(await evaluate("return !document.querySelector('[data-save-preset]').disabled;"));
      assert(await evaluate("return document.activeElement.matches('[data-preset-name]');"), 'retry returns focus to the draft');
      for (const width of [900, 390, 320]) {
        win.setContentSize(width, 810);
        await wait(120);
        await checkFit('preset-studio-' + width);
        assert(await evaluate(`const input = document.querySelector('#tab-preset-studio [data-step] input').getBoundingClientRect();
          return input.width > 0 && input.left >= 0 && input.right <= innerWidth;`), 'step target fits at ' + width);
      }
      win.setContentSize(1440, 900);
      await wait(150);
      await pick('[data-save-preset]');
      await reply('savePresetStudio', key, false); // The file changed but the acknowledgement was lost.
      const saves = () => evaluate("return workbenchTest.sent.filter(m=>m.type==='savePresetStudio').length;");
      const beforeReconnect = await saves();
      await reconnect();
      assert(await evaluate("return document.querySelector('[data-save-preset]').disabled;"));
      await pick('[data-discard-draft]');
      await reply('requestPresetStudio');
      assert(await evaluate(`return !!document.querySelector('[data-preset="${customId}"]');`));
      assert.equal(await saves(), beforeReconnect, 'reconnect never replays a save');
      const saved = readPresetStudio(root, key);
      assert.deepEqual(saved.presets.map(p => p.steps.map(s => s.value)), [[30,50],[90,15],[45]]);
      assert.equal(saved.aliases['custom lighting'].command, customId);
      assert.match(fs.readFileSync(file,'utf8'), /# PMDG 737-800/);

      await pick('[data-new-preset]');
      await fill('[data-preset-name]', 'Gentle descent');
      await fill('.picker input', 'flightGuidance.verticalSpeed.set');
      await pick('[data-add-step="flightGuidance.verticalSpeed.set"]');
      await fill('[data-step] input', '-1200');
      await pick('[data-preview-preset]');
      assert.deepEqual(await targets(), ['-1200 ft/min'], 'draft preview preserves the descent sign');
      await pick('[data-save-preset]');
      await reply('savePresetStudio');
      assert.deepEqual(await targets(), ['-1200 ft/min'], 'saved preset preserves the descent sign');
      assert.deepEqual(readPresetStudio(root, key).presets.find(p => p.label === 'Gentle descent').steps,
        [{ command:'flightGuidance.verticalSpeed.set', value:-1200 }]);

      const beforeXP = fs.readFileSync(file,'utf8');
      const panelPreference = await evaluate("return localStorage.getItem('ff_panel_studio_profile');");
      await pick('[data-preset-simulator="xplane"]');
      await reply('requestPresetStudio', stock);
      assert.deepEqual(await options(), Object.keys(STUDIO_STARTERS).filter(id => id.startsWith('bundled/xplane/')),
        'the same X-Plane aircraft as Panel Studio, in the same order');
      assert.deepEqual(await targets(), [''], 'the selected default on this aircraft needs no input');
      assert(await evaluate(`return workbenchTest.presets.selected.id === 'configuration.lights.takeoff'
        && !workbenchTest.presets.presets.length;`), 'the X-Plane library uses this aircraft’s procedures');
      await pick('[data-new-preset]');
      await fill('[data-preset-name]', 'Wing inspection');
      await fill('.picker input', 'lights.wing.set');
      await pick('[data-add-step="lights.wing.set"]');
      assert(await evaluate(`return document.querySelector('#preset-aircraft').disabled &&
        document.querySelector('[data-preset-simulator="msfs"]').disabled;`), 'a draft keeps its simulator and aircraft');
      await evaluate(`workbenchTest.connectAircraft();
        workbenchTest.profiles.handleMessage({ type:'profileList', profiles:workbenchTest.profiles.builtInProfiles });
        await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return document.querySelector('#preset-aircraft').value;"), stock, 'live detection cannot redirect the editor');
      await pick('[data-preview-preset]');
      assert.deepEqual(await targets(), ['On']);
      await capture('preset-studio-xplane');
      await pick('[data-save-preset]');
      await reply('savePresetStudio', stock);
      assert.deepEqual(readPresetStudio(root, stock).presets[0].steps, [{ command:'lights.wing.set', value:true }]);
      assert.equal(fs.readFileSync(file,'utf8'), beforeXP, 'the MSFS file is untouched');

      await chooseAircraft(zibo);
      const late = await reply('requestPresetStudio', zibo, false);
      await pick('[data-preset-simulator="msfs"]');
      await evaluate(`workbenchTest.presets.receive(${JSON.stringify(late)});`);
      assert(await evaluate('return workbenchTest.presets.busy && !workbenchTest.presets.snapshot;'), 'stale reply leaves the newer read pending');
      await reply('requestPresetStudio');
      assert.equal(await evaluate("return document.querySelector('#preset-aircraft').value;"), key);
      assert.deepEqual(await targets(), ['30 %','50 %'], 'a late X-Plane library cannot replace the PMDG presets');
      await pick('[data-preset-simulator="xplane"]');
      await reply('requestPresetStudio', zibo);
      assert.equal(await evaluate("return localStorage.getItem('ff_preset_studio_profile');"), zibo, 'each simulator remembers its own aircraft');
      await chooseAircraft(stock);
      await reply('requestPresetStudio', stock);
      assert.deepEqual(await targets(), ['On'], 'the X-Plane preset reopens from its own file');
      await pick('[data-preset-simulator="msfs"]');
      await reply('requestPresetStudio');
      assert.equal(await evaluate("return localStorage.getItem('ff_panel_studio_profile');"), panelPreference, 'the two editors remember independent choices');
      assert(!await evaluate("return !!document.querySelector('#preset-variant');"), 'no variant picker without a personal file');
      const variant = 'bundled/msfs/pmdg-737-700';
      const variantFile = path.join(folder, 'pmdg-737-700.yaml');
      const variantYaml = `schemaVersion: 1
override: ${variant}
presets:
  user.preset.logo:
    label: Logo light
    steps:
      - { command: lights.logo.set, value: false }
`;
      fs.writeFileSync(variantFile, variantYaml);
      await evaluate(`const profiles = workbenchTest.profiles;
        profiles.handleMessage({ type:'profileList', profiles:profiles.builtInProfiles,
          customProfiles:[{ qualifiedId:${JSON.stringify(variant)}, name:'Personal lighting', simulator:'msfs' }] });
        await workbenchTest.nextTick();`);
      assert.deepEqual(await evaluate("return Array.from(document.querySelector('#preset-variant').options, o=>o.value);"), [key, variant]);
      assert(!(await options()).includes(variant), 'an existing override stays inside its family');
      await chooseAircraft(variant, '#preset-variant');
      await reply('requestPresetStudio', variant);
      assert.deepEqual(await targets(), ['Off']);
      assert.equal(await evaluate("return document.querySelector('#preset-aircraft').value;"), key);
      await pick('[data-edit-preset]');
      assert(await evaluate("return document.querySelector('#preset-variant').disabled;"), 'an exact draft keeps its file');
      await pick('[data-cancel-preset]');
      assert(await evaluate("return document.activeElement.matches('[data-edit-preset]');"), 'returning to Presets restores focus to Edit');
      assert.deepEqual(await targets(), ['Off'], 'returning to Presets keeps the selected variant');
      await pick('[data-preset-simulator="xplane"]');
      await reply('requestPresetStudio', stock);
      await pick('[data-preset-simulator="msfs"]');
      await reply('requestPresetStudio', variant);
      assert.equal(await evaluate("return document.querySelector('#preset-variant').value;"), variant);
      await chooseAircraft(key, '#preset-variant');
      await reply('requestPresetStudio');
      assert.deepEqual(await targets(), ['30 %','50 %']);
      assert.equal(fs.readFileSync(variantFile, 'utf8'), variantYaml);
      assert.equal(fs.readFileSync(file, 'utf8'), beforeXP);

      // A backend restart can drop a variant from the picker while its draft is open.
      await chooseAircraft(variant, '#preset-variant');
      await reply('requestPresetStudio', variant);
      await pick('[data-edit-preset]');
      fs.renameSync(variantFile, variantFile + '.bak');
      await reconnect(variant);
      assert(await evaluate("return !document.querySelector('#preset-variant') && document.querySelector('[data-save-preset]').disabled;"));
      await pick('[data-discard-draft]');
      await reply('requestPresetStudio');
      assert.deepEqual(await targets(), ['30 %','50 %'], 'discard returns to the visible family library');
      await pick('[data-copy-preset]');
      await pick('[data-save-preset]');
      await reply('savePresetStudio');
      assert(!fs.existsSync(variantFile), 'saving a family preset must not recreate the vanished override');

      // Extend a default to the limit with a procedure, switches, selectors and a numeric target.
      await pick('[data-preset="configuration.cockpit.night"]');
      await pick('[data-copy-preset]');
      const nightCopyId = await evaluate('return workbenchTest.presets.draft.id;');
      assert.equal(await evaluate("return document.querySelector('[data-preset-name]').value;"), 'Night cockpit (copy)');
      const additions = [
        ['configuration.lights.afterLanding'], ['lights.logo.set', true], ['lights.wing.set', false],
        ['lights.wheelWell.set', false], ['cabin.seatBelts.set', 'on'], ['cabin.noSmoking.set', 'auto'],
        ['navigation.captain.range', '10'], ['navigation.firstOfficer.range', '20'],
        ['surfaces.autobrake.set', 'off'], ['radios.com1.setStandby', 124.875],
      ];
      for (const [id, value] of additions) {
        await pick('[data-add-step="' + id + '"]');
        if (value !== undefined) {
          const input = typeof value === 'number' ? 'input' : 'select';
          await fill('[data-step="' + id + '"] ' + input, String(value));
        }
      }
      assert(await evaluate(`return !document.querySelector('[data-add-step]:enabled')
        && document.querySelectorAll('[data-step]').length === 12;`));
      await pick('[data-step="radios.com1.setStandby"] [data-move="0"]');
      await pick('[data-add-step="radios.com1.setStandby"]');
      assert(await evaluate("return document.querySelector('[data-save-preset]').disabled;"), 'a new step cannot reuse a removed target');
      await fill('[data-step="radios.com1.setStandby"] input', '124.875');
      await pick('[data-preview-preset]');
      const previewed = ['25 %', '45 %', '', 'On', 'Off', 'Off', 'on', 'auto', '10', '20', 'off', '124.875 MHz'];
      assert.deepEqual(await targets(), previewed);
      await pick('[data-save-preset]');
      await reply('savePresetStudio');
      await pick('.reload');
      await reply('requestPresetStudio');
      assert.deepEqual(await targets(), previewed);
      assert.deepEqual(readPresetStudio(root, key).presets.find(p => p.id === nightCopyId).steps, [
        { command:'configuration.lighting.cockpit', value:25 }, { command:'configuration.lighting.displays', value:45 },
        ...additions.map(([command, value]) => value === undefined ? { command } : { command, value }),
      ]);
      await pick('[data-preset="configuration.cockpit.night"]');
      assert.deepEqual(await targets(), ['25 %', '45 %'], 'the original default is unchanged');

      const dreamliner = 'bundled/msfs/asobo-787';
      await chooseAircraft(dreamliner);
      await reply('requestPresetStudio', dreamliner);
      assert.deepEqual(await targets(), Array(5).fill('10 %'));
      assert.match(await evaluate("return document.querySelector('.preset-studio .phrases').textContent;"), /day cockpit/);
      await pick('[data-preset="configuration.cockpit.night"]');
      assert.deepEqual(await targets(), Array(5).fill('25 %'));
      assert.match(await evaluate("return document.querySelector('.preset-studio .phrases').textContent;"), /night cockpit/);
      await pick('[data-new-preset]');
      await fill('[data-preset-name]', 'Arrival lights');
      await fill('.picker input', 'lights.nav.set');
      await pick('[data-add-step="lights.nav.set"]');
      const warning = () => evaluate("return document.querySelector('#tab-preset-studio article .warning')?.textContent || '';");
      await fill('[data-preset-phrases]', 'Cockpit lights');
      assert.match(await warning(), /Cockpit lights.*(?:reserved|incomplete)/i);
      assert(await evaluate(`const studio = document.querySelector('#tab-preset-studio');
        return studio.querySelector('article .warning').getClientRects().length > 0
          && studio.querySelector('[data-preview-preset]').disabled && studio.querySelector('[data-save-preset]').disabled;`));
      assert.equal(await evaluate(`return workbenchTest.sent.slice(${start}).filter(m => m.type.endsWith('PresetStudio')).length;`),
        replies, 'a reserved phrase is rejected locally');
      await fill('[data-preset-phrases]', 'Red beacon on\nArrival lights');
      const flagged = () => evaluate(`return Array.from(document.querySelectorAll('#tab-preset-studio [data-preset]'))
        .filter(el => el.querySelector('[aria-label="Overrides a voice command"]')).map(el => el.dataset.preset);`);
      assert.match(await warning(), /Red beacon on.*override Beacon lights/);
      await pick('[data-preview-preset]');
      assert.match(await warning(), /overrides Beacon lights/);
      await pick('[data-save-preset]');
      await reply('savePresetStudio', dreamliner);
      const arrivalId = readPresetStudio(root, dreamliner).aliases['arrival lights'].command;
      assert.deepEqual(await flagged(), [arrivalId]);
      await pick('.reload');
      await reply('requestPresetStudio', dreamliner);
      assert.deepEqual(await flagged(), [arrivalId]);
      assert.match(await warning(), /overrides Beacon lights/);
      await checkFit('preset-studio-override');
      win.setContentSize(320, 810);
      await wait(120);
      await checkFit('preset-studio-override-320');
      await pick('[data-edit-preset]');
      await fill('[data-preset-phrases]', 'Arrival lights');
      assert.equal(await warning(), '');
      await pick('[data-save-preset]');
      await reply('savePresetStudio', dreamliner);
      assert.deepEqual(await flagged(), []);
      assert.equal(await warning(), '');
      await chooseAircraft('bundled/msfs/fenix-a320');
      await reply('requestPresetStudio', 'bundled/msfs/fenix-a320');
      await pick('[data-copy-preset]');
      await fill('[data-preset-name]', 'Early morning');
      await fill('[data-step] input', '18');
      await fill('[data-preset-phrases]', 'early morning');
      await pick('[data-save-preset]');
      await reply('savePresetStudio', 'bundled/msfs/fenix-a320');
      assert.deepEqual(await targets(), ['18 %','0 %','90 %']);
      assert.deepEqual(readPresetStudio(root, 'bundled/msfs/fenix-a320').presets.map(p => p.label), ['Early morning']);
      await pick('[data-preset="configuration.cockpit.day"]');
      assert.deepEqual(await targets(), ['10 %','0 %','90 %']);
      assert.deepEqual(await evaluate(`return workbenchTest.sent.slice(${start}).filter(m=>['canonical','executeAircraftCommand','saveAppSettings'].includes(m.type));`), []);
      await checkFit('preset-studio-saved-320');
      await evaluate(`const field = document.getElementById('setting-recording-auto-start');
        field.checked = !field.checked;
        field.dispatchEvent(new Event('change', { bubbles:true }));
        window.confirm = message => { window.restartPrompt = message; return true; };
        await workbenchTest.nextTick();`);
      await pick('[data-restart-preset]');
      assert.match(await evaluate('return window.restartPrompt;'), /Save your settings changes, then restart FlightFabric/);
      assert(await evaluate(`return document.querySelector('[data-restart-preset]').disabled && workbenchTest.setupFixture.restarts === 0;`),
        'restart waits for acknowledgement of pending settings');
      await evaluate(`window.confirm = window.originalRestartConfirm;
        const request = workbenchTest.sent.find(m => m.type === 'saveAppSettings');
        workbenchTest.emitAppSettingsSaved({ requestId:request.requestId, ok:true, settings:request.settings });
        await workbenchTest.nextTick();`);
      assert.equal(await evaluate('return workbenchTest.setupFixture.restarts;'), 1, 'confirmed restart uses the desktop bridge once');
      console.log('Preset Studio passed offline MSFS and X-Plane editing, aircraft switching, validation, preview, temporary YAML and narrow layouts.');
    }
    if (process.env.FF_PRESET_STUDIO_ONLY === '1') {
      await checkPresetStudio();
      assert.deepEqual(errors, [], 'Preset Studio has no renderer errors');
      app.exit(0);
      return;
    }
    async function checkPanelStudio() {
      const url = new URL(process.env.FF_WORKBENCH_TEST_URL);
      url.search = '?desktop=1';
      win.setContentSize(1440, 900);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:false });
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features:[{ name:'prefers-reduced-motion', value:'reduce' }] });
      await win.loadURL(url.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      await evaluate(`localStorage.setItem('ff_panel_studio_profile', 'bundled/msfs/workingtitle-citation-longitude');
        workbenchTest.prepareStudio(await (await fetch('/studio-catalogues')).json());
        await workbenchTest.open('autopilot');`);
      await wait(160);
      await capture('studio-waiting');
      assert(await evaluate("return !!document.querySelector('[data-open-studio]');"));
      const before = await evaluate('return workbenchTest.sent.length;');
      await pointerActivate('[data-open-studio]', false);
      assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'panel-studio');
      await pointerActivate('.app-sidebar [data-tab="autopilot"]', false);
      await pointerActivate('.app-sidebar [data-tab="panel-studio"]', false);
      const pick = selector => pointerActivate('#tab-panel-studio ' + selector, false);
      const rightClick = selector => pointerActivate('#tab-panel-studio ' + selector, false, 'right');
      const tap = selector => pointerActivate('#tab-panel-studio ' + selector, true);
      const names = () => evaluate(`return document.querySelector('[data-studio-aircraft]').value;`);
      const studioOptions = () => evaluate(`return Array.from(document.querySelector('[data-studio-aircraft]').options, o => o.value);`);
      assert.deepEqual(await evaluate(`const options = [...document.querySelector('[data-studio-aircraft]').options];
        return ['fenix-a320','inibuilds-a350-900','pmdg-737','pmdg-777','inibuilds-a320neo-v2'].map(id =>
          options.find(o=>o.value==='bundled/msfs/'+id)?.label);`),
        ['Fenix Airbus A32X', 'iniBuilds Airbus A350', 'PMDG Boeing 737', 'PMDG Boeing 777', 'Microsoft / iniBuilds A320neo V2 / A321LR'],
        'one family name describes each shared library');
      assert.equal(await names(), 'bundled/msfs/pmdg-737', 'a retired Studio choice falls back to the supported starter');
      assert(await evaluate(`return !workbenchTest.sent.some(m => m.type === 'requestPanelStudio'
        && m.profileKey === 'bundled/msfs/workingtitle-citation-longitude');`), 'the old preference never opens the hidden profile');
      const visible = selector => evaluate(`return !!document.querySelector(${JSON.stringify('#tab-panel-studio ' + selector)})?.checkVisibility();`);
      const heading = '[data-instrument="flightGuidance.heading.set"]';
      const discard = 'dialog[open] [data-panel-discard]';
      const studioState = body => evaluate(`const studio=document.querySelector('#tab-panel-studio');
        const find=selector=>studio.querySelector(selector); ${body}`);
      const selectAircraft = key => studioState(`const picker=find('[data-studio-aircraft]');
        picker.value=${JSON.stringify(key)};picker.dispatchEvent(new Event('change'));await workbenchTest.nextTick();`);
      const selectVariant = key => studioState(`const picker=find('[data-studio-variant]');
        picker.value=${JSON.stringify(key)};picker.dispatchEvent(new Event('change'));await workbenchTest.nextTick();`);
      const gridControls = () => studioState("return Array.from(studio.querySelectorAll('[data-instrument]'), el => el.dataset.instrument);");
      const advertisedCount = () => studioState(`return Number(find('[data-panel-count]')?.innerText.match(/(\\d+) controls/)?.[1]);`);
      const selectedName = () => studioState("return find('.panel-strip [data-panel-selected] span').textContent;");
      // The instrument grid is loaded on first use. Wait for that first render
      // before inspecting the starter exactly as later interactions do.
      for (let n = 0; n < 100 && !await visible(heading); n++) await wait(50);
      assert(await visible('.panel-strip [data-default-guidance-panel][data-panel-selected]') && await visible(heading),
        'a new 737 library opens directly on the guidance preview');
      assert(!await visible('[data-panel-full]'), 'default Studio previews stay in the library');
      await capture('studio-first');
      async function checkStarters(simulator) {
        const initial = await names(), options = await studioOptions();
        const starters = Object.keys(STUDIO_STARTERS).filter(key => key.startsWith('bundled/' + simulator + '/'));
        const lighting = simulator === 'msfs' ? STUDIO_LIGHTING : [];
        assert.deepEqual(options, [...starters, ...lighting]);
        const start = await evaluate('return workbenchTest.sent.length;');
        for (const key of lighting) {
          await selectAircraft(key);
          assert.equal(await names(), key, 'built-in lighting is editable without a personal file');
          assert(await visible('[data-panel-new]'), key + ' offers a new panel');
        }
        for (const key of starters) {
          await resizeStudio(1180, 820);
          await selectAircraft(key);
          assert.equal(await names(), key);
          assert(await visible('.panel-strip [data-default-guidance-panel][data-panel-selected]') && await visible(heading),
            key + ' selects its guidance starter');
          const preview = await gridControls();
          assert(preview.length >= 5 && new Set(preview).size === preview.length, key + ' previews distinct controls');
          assert.equal(await advertisedCount(), preview.length, key + ' describes its preview');
          await pick('[data-panel-edit]');
          assert(!await visible('[data-panel-delete]'), key + ' cannot delete a built-in from the copy editor');
          assert.equal(await studioState("return find('[data-panel-name]').value;"), STUDIO_STARTERS[key], key);
          for (const layout of ['tablet', 'phone']) {
            if (layout === 'phone') {
              await resizeStudio(320, 840);
              await pick('[data-design-screen="phone"]');
            }
            assert(await visible('.panel-canvas.editing.' + layout), key + ' uses the ' + layout + ' grid');
            assert.deepEqual(await gridControls(), preview, key + ' opens the previewed controls on ' + layout);
            assert(await studioState(`const editor=find('[data-panel-editor]');
              return editor.scrollWidth<=editor.clientWidth && [...editor.querySelectorAll('[data-instrument]')].every(tile=>
                tile.offsetHeight>=44 && tile.offsetWidth>=44 && tile.querySelector('.face button'));`),
              key + ' has usable tiles with known commands and no editor overflow on ' + layout);
          }
          await pick('[data-panel-cancel]');
          assert(!await visible('[data-panel-editor]') && await visible('[data-default-guidance-panel]'),
            key + ' closes an untouched starter without prompting');
          const examples = await studioState(`return [...studio.querySelectorAll('[data-default-system-panel]')].map(b=>b.dataset.defaultSystemPanel);`);
          assert(examples.includes('Presets'), key + ' offers its own preset grid');
          assert(examples.includes('Exterior lights') && examples.includes('Gear & flaps'), key);
          assert(examples.includes('Flight deck') && examples.includes('Overhead'), key);
          assert.deepEqual(await studioState(`return [...studio.querySelectorAll('.panel-strip button small')].map(hint => {
            const button = hint.closest('button'), name = button.querySelector('span');
            return [button.dataset.defaultSystemPanel, hint.textContent, name.scrollWidth <= name.clientWidth && button.scrollWidth <= button.clientWidth];
          });`), [['Flight deck', 'Best on tablet', true], ['Overhead', 'Best on tablet', true]],
          key + ' shows the tablet recommendation only on combined panels without clipping their names');
          for (const name of examples) {
            const selector = '[data-default-system-panel="' + name + '"]';
            await pick(selector);
            assert.equal(await selectedName(), name, key + ' selects the requested system');
            assert(!await visible('[data-panel-editor]'), key + ' previews ' + name + ' without editing');
            const ids = await gridControls();
            assert.equal(ids.length, await advertisedCount(), key + ' ' + name);
            assert.equal(new Set(ids).size, ids.length);
            if (name === 'Flight deck') {
              assert(preview.every(id => ids.includes(id)), key + ' keeps its own guidance controls');
              assert(ids.includes('surfaces.gear.set') && ids.includes('surfaces.flaps.set'), key);
              assert(ids.length <= 32, key + ' keeps the original Flight deck density when personal panels grow');
            }
            if (name === 'Overhead') {
              assert(ids.includes('cabin.seatBelts.set') && ids.includes('lights.landing.set'), key);
            }
            if (name === 'Exterior lights') {
              assert(ids.includes('lights.beacon.set'));
              assert(ids.some(id => /\.(positionMode|strobeMode|strobe)\./.test(id)));
              if (key === 'bundled/msfs/inibuilds-a350-900') {
                assert(ids.includes('lights.navMode.set'), key + ' offers OFF, NAV 2 and NAV 1');
                assert(!ids.includes('lights.nav.set'), key + ' omits the duplicate on/off switch');
              } else {
                assert(ids.some(id => /\.(positionMode|navLogoMode|nav)\./.test(id)), key + ' has a navigation light control');
              }
              assert(!ids.includes('lights.positionMode.set') || !ids.includes('lights.strobe.set'));
            }
            if (name === 'Approach' && ['MCP','FCU'].includes(STUDIO_STARTERS[key]) && /pmdg|fenix|fbw|laminar|zibo/.test(key)) {
              assert(ids.some(id => id.startsWith('flightGuidance.localizer.')), key + ' includes LOC');
            }
            if (name === 'Radios') assert(ids.some(id => /^radios\.(nav|com)2\.swap$/.test(id)), key);
            if (name === 'Presets') {
              assert(ids.length && ids.every(id => id.startsWith('configuration.')
                || id === 'flightGuidance.course.setBoth' || id === 'radios.nav.setBothActive'), key + ' groups its presets');
            } else {
              assert(!ids.some(id => id.startsWith('configuration.') && id !== 'configuration.apu.start'));
            }
          }
        }
        assert(await evaluate(`return !workbenchTest.sent.slice(${start}).some(m=>m.type==='savePanelStudio');`),
          'previewing starters never saves a design');
        await resizeStudio(1440, 900);
        await selectAircraft(initial);
      }
      await checkStarters('msfs');
      // A customised panel with a shipped name survives opening a new copy
      // of the template, changing aircraft, reloading and saving that copy.
      const saves = () => evaluate("return JSON.parse(JSON.stringify(workbenchTest.sent.filter(m=>m.type==='savePanelStudio')));");
      const panelToast = () => evaluate(`const toast = document.getElementById('app-feedback-toast');
        for (let n = 0; n < 60 && !toast.checkVisibility({opacityProperty:true}); n++) await new Promise(requestAnimationFrame);
        if (!toast.checkVisibility({opacityProperty:true}) || !toast.classList.contains('app-feedback-toast--success')) return null;
        return [toast.querySelector('.app-feedback-toast-title').textContent, toast.querySelector('.app-feedback-toast-copy').textContent];`);
      const defaultLights = '[data-default-system-panel="Exterior lights"]';
      await selectAircraft('bundled/msfs/pmdg-777');
      await pick(defaultLights);
      await pick('[data-panel-edit]');
      await rightClick('[data-instrument="lights.beacon.set"]');
      await pick('[data-tile-face="simple"]');
      await key('Escape');
      await pick('[data-panel-save]');
      const original = (await saves()).at(-1).panels[0];
      assert.equal(original.name, 'Exterior lights');
      assert.equal(original.layout.items[original.commandIds.indexOf('lights.beacon.set')].face, 'simple');
      const n = (await saves()).length;
      await selectAircraft('bundled/msfs/pmdg-737');
      await selectAircraft('bundled/msfs/pmdg-777');
      assert(await visible('[data-instrument="lights.beacon.set"] .flat'));
      const savedLights = '.panel-strip [data-saved-panel="' + original.id + '"]';
      assert(await visible(savedLights + '[data-panel-selected]') && await visible(defaultLights)
        && await visible('[data-default-guidance-panel]') && await visible('[data-default-system-panel="Flight deck"]'),
        'saved, built-in and tablet panels are available together');
      await capture('studio-saved-library');
      await pick('[data-panel-new]');
      assert(await visible('dialog[open] [data-panel-blank]') && await visible('dialog[open] [data-panel-starter]')
        && !await visible('dialog[open] [data-default-system-panel]'), 'New panel offers a blank grid or list without repeating the library');
      await capture('studio-new-panel');
      await pick('[data-panel-choose-cancel]');
      assert(await studioState(`return document.activeElement === find('[data-panel-new]');`)
        && await visible(savedLights + '[data-panel-selected]'),
        'cancelling returns to the saved panel with focus on New panel');
      assert.equal((await saves()).length, n, 'cancelling the chooser does not save a design');
      await studioState(`find('${defaultLights}').focus();await workbenchTest.nextTick();`);
      assert(await visible(savedLights + '[data-panel-selected]'), 'moving focus through the library keeps the current preview');
      await pick(defaultLights);
      assert(await visible(defaultLights + '[data-panel-selected]') && !await visible('[data-panel-editor]'),
        'a same-name built-in selects a preview independently of the saved panel');
      await pick(savedLights);
      assert(await visible(savedLights + '[data-panel-selected]') && await visible('[data-instrument="lights.beacon.set"] .flat'),
        'selecting the saved panel restores its customised face');
      await pick(defaultLights);
      assert.equal((await saves()).length, n, 'switching between saved and built-in panels does not save');
      await pick('[data-panel-edit]');
      assert(!await visible('[data-panel-delete]'), 'editing a built-in copy cannot delete its same-name saved panel');
      assert.equal(await studioState("return find('[data-panel-name]').value;"), 'Exterior lights 2');
      assert.equal((await saves()).length, n, 'selecting aircraft and opening templates do not save');
      await capture('studio-copy-editor');
      // Force a UUID collision. A new copy must never turn into an edit.
      await evaluate(`Object.defineProperty(crypto, 'randomUUID', {configurable:true, value:()=>${JSON.stringify(original.id)}});`);
      try {
        await pick('[data-panel-save]');
        assert.equal((await saves()).length, n, 'duplicate IDs cannot submit a replacement library');
        assert(await visible('[data-panel-editor]') && !await visible('[data-panel-delete]'),
          'the unsaved copy stays open for retry and never owns the original');
      } finally {
        await evaluate('delete crypto.randomUUID;');
      }
      await pick('[data-panel-save]');
      const [saved, copy] = (await saves()).at(-1).panels;
      assert.deepEqual(saved, original, 'a template cannot replace a same-name panel or its layout');
      assert.notEqual(copy.id, saved.id);
      assert.equal(copy.name, 'Exterior lights 2');
      assert.equal(copy.layout.items[copy.commandIds.indexOf('lights.beacon.set')].face, 'auto');
      await selectAircraft('bundled/msfs/pmdg-737');
      await pick('[data-default-guidance-panel]');
      await pick('[data-panel-edit]');
      await pick('[data-panel-full]');
      assert(await visible('.expanded'));
      await rightClick(heading);
      assert(await visible('.inspector:popover-open'), 'right-click opens widget options in full screen');
      await pick('[data-tile-size="1x1"]');
      await pick('[data-tile-face="simple"]');
      assert(await visible('.inspector:popover-open') && await visible(heading+' .flat')
        && await visible('[data-tile-size="1x1"][aria-pressed=true]'), 'adjusting the widget keeps the options open');
      await key('Escape');
      assert(await visible('.expanded') && !await visible('.inspector')
        && await evaluate(`return document.activeElement.matches('#tab-panel-studio ${heading}');`),
        'Escape returns focus to the widget and keeps full screen open');
      await pick('[data-panel-cancel]');
      assert(await visible(discard) && await visible('.expanded') &&
        await evaluate("return document.activeElement.matches('[data-panel-keep-editing]');"),
        'Back protects unsaved grid edits and focuses Keep editing');
      await capture('studio-confirm-discard');
      await key('Escape');
      assert(!await visible(discard) && await visible('.expanded') && await visible(heading+' .flat') &&
        await evaluate("return document.activeElement.matches('[data-panel-cancel]');"),
        'Escape keeps the draft in full screen and returns focus to Back');
      await pick('[data-panel-cancel]');
      await key('Return');
      assert(!await visible(discard) && await visible(heading+'[data-span="1"] .flat'),
        'the default action keeps the resized widget');
      await pick('[data-panel-cancel]');
      await pick(discard);
      assert(!await visible('.expanded'), 'cancelling a first design must leave the normal starter and aircraft picker accessible');
      await pick('[data-panel-new]');
      await pick('[data-panel-starter]');
      await pick('[data-design-panel]');
      await pick('[data-panel-full]');
      await pick('[data-panel-undo]');
      assert(!await visible('.expanded'), 'undoing conversion to a grid restores the list outside full screen');
      await pick('[data-panel-cancel]');
      assert(!await visible('[data-panel-editor]'), 'fully undone edits need no confirmation');
      await pick('[data-default-guidance-panel]');
      await pick('[data-panel-edit]');
      await capture('studio-mcp');
      assert(await studioState(`return find('#studio-navigation h3').textContent === 'Edit copy'
        && find('#studio-heading').textContent === 'Panel Studio';`), 'a default opens as a copy in the same workspace');
      const inView = selector => studioState(`const el=find(${JSON.stringify(selector)}), r=el.getBoundingClientRect();
        return [r.top+4,r.bottom-4].every(y=>el.contains(document.elementFromPoint(r.left+r.width/2,y)));`);
      assert(await inView('.layout-grid'), 'the entire 737 starter fits in the desktop editor without scrolling');
      await resizeStudio(1280, 720);
      await evaluate(`workbenchTest.liveMap.setDestinationProgress({ visible:true, label:'From YSSY to YMML', text:'66% · 129 NM remaining', percent:66 });
        await workbenchTest.nextTick();`);
      await capture('studio-laptop');
      assert(await evaluate("return !!document.getElementById('dest-progress-label').offsetHeight;")
        && await inView('.layout-grid'), 'the 737 fits at laptop height with route progress visible');
      const optionsByTile = selector => studioState(`const tile=find('${selector}'), options=find('.inspector:popover-open');
        if (!options || tile.ariaPressed!=='true' || !document.activeElement.hasAttribute('data-tile-size')) return false;
        const t=tile.getBoundingClientRect(), r=options.getBoundingClientRect();
        return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight
          && (r.left>=t.right || r.right<=t.left) && options.ariaLabel.includes(tile.ariaLabel.slice('Arrange '.length));`);
      await pick(heading);
      await rightClick(heading);
      await capture('studio-widget-options');
      assert(await optionsByTile(heading), 'right-click keeps the selected widget visible and names it in the options');
      await rightClick('[data-tile="0"]');
      assert(await optionsByTile('[data-tile="0"]'), 'right-click switches to another visible dial');
      await rightClick('[data-tile="5"]');
      assert(await optionsByTile('[data-tile="5"]'), 'right-click targets the other dial and fits at the right edge');
      await pick('[data-panel-name]');
      assert(!await visible('.inspector'), 'clicking outside closes the options');
      await studioState(`find('${heading}').focus();`);
      for (const type of ['keyDown','keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
        { type, key:'F10', code:'F10', windowsVirtualKeyCode:121, modifiers:8 });
      await wait(80);
      assert(await optionsByTile(heading), 'Shift+F10 opens the same widget options');
      await pick('[aria-label="Close options"]');
      assert(await studioState(`return document.activeElement===find('${heading}') && !find('.inspector');`),
        'closing the options returns to that widget');
      await evaluate('workbenchTest.liveMap.hideDestinationProgress();');
      await resizeStudio(1440, 900);
      const search = text => studioState(`const field=find('[type=search]');
        field.value=${JSON.stringify(text)}; field.dispatchEvent(new Event('input')); await workbenchTest.nextTick();`);
      await search('heading');
      await pick('[data-panel-add="flightGuidance.heading.set"]');
      const headingSelected = () => studioState(`return find('${heading}').ariaPressed==='true';`);
      async function rotateDraft(panel) {
        // Rotate with a real unsaved edit and the heading inspector open.
        for (const layout of ['tablet','phone']) {
          await pick('[data-design-screen="'+layout+'"]');
          assert(await headingSelected());
          await checkPanelRotations(win, evaluate, { panel, layout });
        }
        await pick('[data-design-screen="tablet"]');
      }
      assert(await headingSelected() && await inView(heading), 'find the existing heading tile from search');
      assert(await studioState(`return find('[data-tile-size="2x2"]').ariaDisabled==='true'
        && find('[data-tile-size="1x1"]').ariaDisabled==='false';`), 'only sizes with room are offered on the packed tablet');
      await pick('[data-design-screen="phone"]');
      assert(await headingSelected(), 'the same tile remains selected in the phone layout');
      assert(await studioState(`return find('[data-tile-size="2x2"]').ariaPressed==='true'
        && find('[data-tile-size="2x2"]').ariaDisabled==='false';`), 'the phone has its own available sizes');
      await pick('[data-design-screen="tablet"]');
      assert(await headingSelected(), 'the selection survives a return to the tablet');
      await capture('studio-desktop-inspector');
      await pick('[aria-label="Deselect control"]');
      await search('headnig');
      await pick('[data-clear-panel-search]');
      assert(await studioState("return document.activeElement===find('[type=search]') && !find('[type=search]').value;"),
        'clearing an empty search restores the results and focus');
      // A packed starter should offer room to reposition a tile, without
      // adding a dummy control or disturbing the other device layout.
      const headingRow = () => evaluate(`return document.querySelector('#tab-panel-studio ${heading}').style.gridRowStart;`);
      const row = await headingRow();
      await pick(heading);
      await pick('[data-space="0,5"]');
      assert.equal(await headingRow(), '6');
      await rotateDraft('MCP');
      await pick('[data-panel-undo]');
      assert.equal(await headingRow(), row);
      const historyKey = async redo => {
        for (const type of ['keyDown','keyUp']) {
          await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',
            { type, key:redo ? 'Z' : 'z', code:'KeyZ', windowsVirtualKeyCode:90, modifiers:redo ? 10 : 2 });
        }
        await wait(80);
      };
      await historyKey(true);
      assert.equal(await headingRow(), '6', 'redo the move from the keyboard');
      await pick('[type=search]');
      await historyKey(false);
      assert.equal(await headingRow(), '6', 'typing history cannot undo a layout edit');
      await studioState(`find('${heading}').focus();`);
      await historyKey(false);
      assert.equal(await headingRow(), row);
      assert(await headingSelected() && await inView(heading), 'undo brings the selected control back into view');
      const field = '#tab-panel-studio [data-panel-name]';
      await evaluate(`const input=document.querySelector('${field}');
        input.value='Cruise';input.dispatchEvent(new Event('input',{bubbles:true}));
        workbenchTest.connectAircraft();await workbenchTest.nextTick();`);
      assert.equal(await evaluate(`return document.querySelector('${field}').value;`), 'Cruise');
      await pick('[data-design-screen="phone"]');
      await pick('[data-panel-save]');
      assert.equal(await selectedName(), 'Cruise');
      assert(await evaluate(`return [...document.querySelectorAll('#tab-panel-studio [data-instrument] button')].every(el=>el.disabled)
        && document.querySelector('#tab-panel-studio [data-instrument="flightGuidance.heading.set"] .read').ariaLabel.includes('245');`));
      assert(await visible('.panel-canvas.phone'), 'the saved preview keeps the edited phone layout');
      await capture('studio-saved');
      assert.deepEqual(await panelToast(), ['Panel saved', 'Cruise']);
      await pick('[data-panel-copy]');
      assert.equal(await studioState("return find('[data-panel-name]').value;"), 'Cruise copy');
      assert(!await visible('[data-panel-delete]'), 'a duplicate cannot delete its source');
      await pick('[data-panel-cancel]');
      await pick('[data-panel-manage]');
      assert(await visible('dialog[open] [data-panel-export]')
        && await visible('dialog[open] [data-panel-layout]') && await visible('dialog[open] [aria-label="Display style"]'),
        'saved grid options include layout, style and export');
      await pick('[data-panel-options-close]');
      await pick('[data-panel-phone]');
      assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && document.activeElement.id==='settings-phone-tablet-access';"),
        'Use on phone opens the existing connection settings');
      await pointerActivate('.app-sidebar [data-tab="panel-studio"]', false);
      assert(await visible('.panel-canvas.phone') && await selectedName() === 'Cruise',
        'returning from setup keeps the saved panel and its layout');
      assert(!await visible('[data-panel-full]') && !await visible('.panel-canvas[data-fit]'),
        'saved Studio previews stay in the library without full-screen controls or sizing');
      await pick('[data-panel-edit]');
      await studioState(`const input=find('[data-panel-name]'); input.value='Descent'; input.dispatchEvent(new Event('input'));`);
      await pick('[data-panel-cancel]');
      await pick(discard);
      assert.equal(await selectedName(), 'Cruise',
        'discarding a name-only change leaves the saved panel intact');
      await pick('[data-panel-new]');
      await pick('[data-panel-blank]');
      await resizeStudio(1040, 840);
      await capture('studio-sticky');
      const initialSidebar = await evaluate('return workbenchTest.shell.sidebarCollapsed;');
      for (const collapsed of [!initialSidebar, initialSidebar]) {
        await evaluate(`workbenchTest.shell.sidebarCollapsed=${collapsed}; await workbenchTest.nextTick();`);
        // The expanded sidebar leaves room for two tool rows at this width.
        const bar = await studioState(`const bar=find('.grid-bar');
          return { height:bar.offsetHeight, fits:bar.scrollWidth<=bar.clientWidth,
            nameWidth:find('[data-panel-name]').offsetWidth, title:find('#studio-navigation h3').textContent };`);
        assert(await inView('[data-panel-cancel]') && await inView('[data-panel-save]') &&
          bar.title === 'New panel' && bar.height <= (collapsed ? 80 : 130) && bar.fits && bar.nameWidth >= 110,
          'Back and Save fit with room to name a second panel, sidebar collapsed=' + collapsed + ' ' + JSON.stringify(bar));
      }
      await resizeStudio(320,840);
      await capture('studio-blank-small');
      assert(await studioState(`return ['[data-panel-cancel]', '[data-panel-save]'].every(selector=>find(selector).offsetHeight===44)
        && find('.panel-order').offsetHeight===44 && find('.grid-bar').scrollWidth<=find('.grid-bar').clientWidth;`),
        'the position and save controls fit when adding a second panel at 320px');
      await studioState(`const order=find('.panel-order select');order.selectedIndex=0;order.dispatchEvent(new Event('change'));`);
      await pick('[data-panel-cancel]');
      await capture('studio-confirm-discard-320');
      assert(await inView(discard) && await inView('[data-panel-keep-editing]'), 'both choices fit at 320px, even for an incomplete draft');
      await pick('[data-panel-keep-editing]');
      assert(await studioState("return find('.panel-order select').selectedIndex===0;"), 'keeping the draft retains a position-only change');
      await resizeStudio(1440,900);
      await pick('[data-panel-add="flightGuidance.heading.set"]');
      await search('apu');
      await pick('[data-panel-add]');
      await pick('.placement button');
      const tileCount = () => studioState("return studio.querySelectorAll('[data-tile]').length;");
      assert.equal(await tileCount(), 2);
      await historyKey(false);
      assert.equal(await tileCount(), 1, 'undo removes the focused tile');
      await historyKey(false);
      assert.equal(await tileCount(), 0, 'undo stays in the editor after the focused tile disappears');
      await historyKey(true);
      await historyKey(true);
      assert.equal(await tileCount(), 2, 'both edits can be redone without a click');
      await evaluate(`const input=document.querySelector('${field}'); input.value='Cruise';input.dispatchEvent(new Event('input'));`);
      assert(await evaluate(`return document.querySelector('#tab-panel-studio [data-panel-save]').disabled &&
        document.querySelector('#tab-panel-studio .panel-editor').innerText.includes('Choose a different name');`),
        'placement feedback cannot hide the reason Save is disabled');
      await pick('[data-panel-cancel]');
      await pick(discard);
      await pick('[data-studio-simulator="xplane"]');
      assert.equal(await names(), 'bundled/xplane/laminar-737-800');
      await checkStarters('xplane');
      await pick('[data-studio-start]');
      const sampleCount = await advertisedCount();
      assert(sampleCount > 0, 'the sample grid remains available alongside the Laminar starter');
      await capture('studio-sample');
      await resizeStudio(320, 840);
      await capture('studio-sample-small');
      assert(await studioState('return studio.scrollWidth <= studio.clientWidth;'), 'panel choices fit at 320px');
      await pick('[data-panel-edit]');
      assert.equal((await gridControls()).length, sampleCount, 'the sample opens with its own advertised control count');
      await pick('[data-panel-cancel]');
      assert(!await visible('[data-panel-editor]'), 'an untouched sample closes immediately');
      await pick('[data-panel-new]');
      await pick('[data-panel-blank]');
      assert(await visible('[data-space]') && !(await gridControls()).length, 'a blank grid starts with no controls');
      await resizeStudio(1440, 900);
      // Exercise native drags with the phone grid beside the results list.
      await search('heading');
      const source = '[data-panel-add="flightGuidance.heading.set"]';
      const pointAt = selector => studioState(`const el=find(${JSON.stringify(selector)}), r=el.getBoundingClientRect();
        const x=r.left+r.width/2, y=r.top+r.height/2;
        return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;`);
      const from = await pointAt(source);
      const to = await pointAt('[data-space="1,1"]');
      assert(from && to, 'picker row and target cell are visible');
      const mouse = (type, point, buttons=0) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, ...point, buttons, button:type === 'mouseMoved' ? 'none' : 'left', clickCount:type === 'mouseMoved' ? 0 : 1,
      });
      const dragRow = async (start, target) => {
        await mouse('mouseMoved', start);
        await mouse('mousePressed', start, 1);
        await mouse('mouseMoved', { x:start.x-20, y:start.y }, 1);
        await mouse('mouseMoved', target, 1);
        await wait(50);
        assert(await visible('.layout-grid .ghost'), 'a mouse drag from the picker previews the target');
      };
      await dragRow(from, to);
      assert.deepEqual(await pointAt(source), from, 'dragging does not shift the picker');
      await mouse('mouseMoved', from, 1);
      await mouse('mouseReleased', from);
      assert(!await visible('.ghost') && !await visible('.drag-label') && !(await gridControls()).length,
        'returning to the source cancels the drag without a click to add');
      await dragRow(from, to);
      await key('Escape');
      await mouse('mouseReleased', to);
      assert(!await visible('.ghost') && !(await gridControls()).length, 'Escape retires the drag before release');
      await dragRow(from, to);
      await mouse('mouseReleased', to);
      assert(await studioState(`const tile=find('${heading}'); return tile.style.gridColumnStart==='2'
        && tile.style.gridRowStart==='2' && tile.ariaPressed==='true';`), 'mouse drop starts at the requested cell');
      await pick('[data-panel-undo]');
      assert(!(await gridControls()).length && await studioState("return find('[data-panel-undo]').disabled;"),
        'one undo removes the entire drop');
      assert(await visible('[data-space="1,1"]'), 'undoing the only tile restores visible drop targets');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:5 });
      const touchPicker = (type, point) => Promise.all([
        win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints:point ? [point] : [] }),
        win.webContents.capturePage(),
      ]);
      await studioState(`find('.layout-grid').scrollIntoView({block:'center',behavior:'instant'});`);
      await wait(80);
      const touchFrom = await pointAt(source), touchTo = await pointAt('[data-space="1,2"]');
      assert(touchFrom && touchTo, 'picker row and touch drop target are visible');
      await touchPicker('touchStart', touchFrom);
      await touchPicker('touchMove', { x:touchFrom.x-30, y:touchFrom.y });
      await touchPicker('touchMove', touchTo);
      await wait(80);
      await capture('studio-picker-drag');
      assert(await visible('.layout-grid .ghost'), 'dragging a picker row previews its grid footprint');
      await touchPicker('touchEnd');
      await wait(100);
      assert.deepEqual(await gridControls(), ['flightGuidance.heading.set']);
      assert(await studioState(`const tile=find('${heading}'); return tile.style.gridColumnStart==='2'
        && tile.style.gridRowStart==='3' && !find('.placement');`), 'a touch drop uses the chosen cell once');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:false});
      await search('altitude');
      await capture('studio-picker-added');
      const next = await pointAt('[data-panel-add="flightGuidance.altitude.set"] .picker-grip');
      const occupied = await pointAt(heading);
      assert(next && occupied, 'the grip and previous drop are both in view');
      await dragRow(next, occupied);
      await mouse('mouseReleased', occupied);
      assert(await visible('[data-replace-cancel]') && await visible(heading),
        'dropping onto another tile requires confirmation before replacing it');
      await pick('[data-replace-cancel]');
      await pick('[data-panel-cancel]');
      await pick(discard);
      await selectAircraft('bundled/xplane/toliss-a320-family');
      assert(await visible('[data-studio-start]'), 'the sample grid is still available alongside the A320 FCU');
      await pick('[data-default-guidance-panel]');
      await pick('[data-panel-edit]');
      assert.equal(await evaluate("return document.querySelector('#tab-panel-studio [data-panel-name]').value;"), 'FCU');
      assert.equal(await evaluate("return document.querySelectorAll('#tab-panel-studio [data-instrument]').length;"), 21);
      await capture('studio-fcu-tablet');
      assert(await inView('.layout-grid'), 'the tablet editor shows all six A320 rows');
      // On a narrow screen, a finger can pan across the tablet design.
      // Only a drag that starts on the grip should rearrange its tiles.
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:5 });
      await resizeStudio(390,844);
      const dragLeft = async selector => {
        const point = await studioState(`const el=find(${JSON.stringify(selector)});
          el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
          const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
          return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;`);
        assert(point,'can touch '+selector);
        await win.webContents.capturePage();
        const touch = (type,dx=0) => Promise.all([
          win.webContents.debugger.sendCommand('Input.dispatchTouchEvent',
            { type, touchPoints:type==='touchEnd' ? [] : [{ x:point.x-dx, y:point.y }] }),
          win.webContents.capturePage(),
        ]);
        await touch('touchStart');
        for (const dx of [14,40,74,100]) {
          await wait(45);
          await touch('touchMove',dx);
        }
        // Pause before lifting so inertia won't consume the next tap.
        await wait(140);
        await touch('touchEnd');
        await wait(150);
      };
      await dragLeft(heading);
      assert(!await headingSelected() && await studioState(`return find('.panel-canvas').scrollLeft>30 && find('[data-panel-undo]').disabled
        && find('${heading}').style.gridColumnStart==='3';`), 'panning across a dial leaves the draft alone');
      await capture('studio-panned');
      await dragLeft(heading+' .handle');
      assert(await studioState(`return find('${heading}').style.gridColumnStart==='2';`), 'a grip drag on the scrolled grid swaps the dials');
      await tap('[data-panel-undo]');
      assert(await headingSelected() && await studioState(`return find('${heading}').style.gridColumnStart==='3';`));
      await tap(heading);
      assert(!await headingSelected(), 'tapping a tile on the wide grid still toggles selection');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:false});
      await resizeStudio(1440,900);
      const athr = '[data-instrument="flightGuidance.autothrust.toggle"]';
      await pick(athr);
      await pick('[data-remove-tile]');
      await search('A/THR');
      await pick('[data-panel-add="flightGuidance.autothrust.toggle"]');
      await pick('[data-space="4,2"]');
      assert(await studioState(`return find('${athr} button').ariaPressed === null
        && find('[data-tile-size="1x1"]').ariaPressed === 'true';`), 'adding A/THR chooses a compact momentary button');
      await pick('[data-panel-undo]');
      await pick('[data-panel-undo]');
      await search('');
      // Restore a 1 × 2 dial in the packed tablet. The phone still has
      // room for the normal 2 × 2 version.
      await pick(heading);
      await pick('[data-remove-tile]');
      await search('heading');
      await pick('[data-panel-add="flightGuidance.heading.set"]');
      await pick('[data-space="2,0"]');
      assert(await headingSelected() && await studioState(`return find('${heading}').style.gridColumnStart==='3'
        && find('[data-tile-size="1x2"]').ariaPressed==='true';`), 'the dial fits its original compact slot');
      await rotateDraft('FCU');
      await pick('[data-design-screen="phone"]');
      assert(await studioState(`return find('[data-tile-size="2x2"]').ariaPressed==='true';`),
        'a targeted compact placement keeps the normal size on the other layout');
      await pick('[data-panel-undo]');
      await pick('[data-panel-undo]');
      await search('');
      await pick('[data-design-screen="phone"]');
      await capture('studio-xplane');
      await pick('[data-studio-simulator="msfs"]');
      assert.equal(await selectedName(), 'Cruise');
      await pick('[data-panel-edit]');
      assert(await visible('.canvas-wrap.phone'), 'Edit respects the preview choice');
      await pick('[data-design-screen="tablet"]');
      await pick('[data-studio-simulator="xplane"]');
      assert.equal(await names(), 'bundled/xplane/toliss-a320-family');
      assert(await visible('.canvas-wrap.phone'), 'a draft keeps its aircraft and grid when switching simulator');
      async function resizeStudio(width, height) {
        win.setContentSize(width, height);
        for (let i = 0; i < 60 && await evaluate('return innerWidth;') !== width; i++) await wait(40);
        assert.equal(await evaluate('return innerWidth;'), width);
        await wait(120);
      }
      await resizeStudio(820, 900);
      const sidebarWasCollapsed = await evaluate('return workbenchTest.shell.sidebarCollapsed;');
      for (const collapsed of [!sidebarWasCollapsed, sidebarWasCollapsed]) {
        const layout = await evaluate(`workbenchTest.shell.sidebarCollapsed=${collapsed};await workbenchTest.nextTick();
          const studio=document.querySelector('#tab-panel-studio');
          const picker=studio.querySelector('.panel-picker').getBoundingClientRect();
          const grid=studio.querySelector('.canvas-wrap').getBoundingClientRect();
          return { width:studio.clientWidth, canvas:grid.width, picker:picker.width,
            together:picker.top < grid.bottom && picker.left >= grid.right };`);
        assert(layout.together && layout.canvas >= 280 && layout.picker >= 250,
          'the phone grid and picker both fit at tablet width, sidebar collapsed=' + collapsed + ' ' + JSON.stringify(layout));
      }
      await capture('studio-tablet');
      for (const [width, height] of [[390,844],[820,900],[390,844]]) {
        await resizeStudio(width,height);
        assert(await studioState(`const tiles=[...studio.querySelectorAll('[data-instrument]')];
          return tiles.length===21 && tiles.every(tile=>tile.offsetHeight>=44);`),
          'the instruments keep their height across repeated toolbar changes at ' + width);
      }
      await capture('studio-phone-tools');
      await pick(heading);
      await capture('studio-selected');
      await pick('.tile-tools-link');
      assert(await evaluate("return document.activeElement.hasAttribute('data-tile-size');"), 'the narrow layout offers direct access to the selected control');
      await capture('studio-inspector');
      await pick('[aria-label="Deselect control"]');
      await pick('.tile-tools-link');
      assert(await studioState("return document.activeElement===find('[type=search]');"), 'reach the catalogue directly from the phone grid');
      await search('heading');
      await pick('[data-panel-add="flightGuidance.heading.set"]');
      assert(await headingSelected() && await inView(heading), 'return from search to the heading on a phone');
      await resizeStudio(320, 840);
      await capture('studio-editor-320');
      assert(await studioState("return find('.panel-editor').scrollWidth<=find('.panel-editor').clientWidth;"), 'editing fits at 320px');
      await pick('.tile-tools-link');
      await capture('studio-options-320');
      await pick('[data-show-tile]');
      assert(await inView(heading), 'return to the selected tile from its tools');
      await pick(heading);
      await pick('.tile-tools-link');
      await search('apu');
      const apu = await studioState("return find('[data-panel-add]').dataset.panelAdd;");
      await pick('[data-panel-add="'+apu+'"]');
      await capture('studio-place-320');
      assert(await inView(heading), 'placing a new control returns to the grid');
      await pick('[data-space="0,10"]');
      assert(await studioState(`return find('[data-instrument="${apu}"]').ariaPressed==='true';`),
        'the new control is selected and ready to adjust');
      await pick('[data-panel-undo]');
      assert(!await visible('[data-instrument="'+apu+'"]'), 'undo removes the newly placed control');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:5 });
      const added = '[data-instrument="'+apu+'"]';
      await tap('[data-panel-add="'+apu+'"]');
      await tap('.place-on-grid .ff-button-secondary');
      assert(await inView(added), 'auto place brings the new tile into view on touchscreens');
      await tap('[data-panel-undo]');
      assert(!await visible(added), 'undo removes the auto-placed tile');
      await tap('[data-panel-add="'+apu+'"]');
      await tap(heading);
      await tap('[data-replace-cancel]');
      assert(await inView(heading) && !await visible(added), 'cancelling replacement returns to the original tile');
      await tap('[data-panel-add="'+apu+'"]');
      await tap(heading);
      await tap('.inspector .ff-button-primary');
      assert(await inView(added) && !await visible(heading), 'replacing a tile returns to it on the grid');
      await tap('[data-panel-undo]');
      assert(await visible(heading) && !await visible(added), 'undo restores the original tile');
      await search('flaps');
      await tap('[data-panel-add="surfaces.flaps.set"]');
      await tap('[data-instrument="flightGuidance.flightDirectorCaptain.set"]');
      assert(await inView('.place-on-grid [role=status]') && await studioState(`return find('.place-on-grid').innerText.includes('fit here')
        && !!find('[data-instrument="flightGuidance.flightDirectorCaptain.set"]') && !find('[data-replace-cancel]');`),
        'an incompatible target explains the problem beside the placement actions on a phone');
      await capture('studio-incompatible');
      await tap('[aria-label="Cancel placement"]');
      await search('apu');
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled:false });
      await pick('[data-panel-full]');
      await pick('[data-panel-add="'+apu+'"]');
      await studioState(`find('${heading}').focus();`);
      await key('Escape');
      assert(await visible('.expanded') && !await visible('.placement'), 'Escape cancels placement before exiting full screen');
      await pick('[type=search]');
      await key('Escape');
      assert(await visible('.expanded') && await studioState("return !find('[type=search]').value;"),
        'Escape in a populated search clears it without exiting full screen');
      await key('Escape');
      assert(!await visible('.expanded'), 'a second Escape exits full screen');
      // Fill the remaining slots using the catalogue, reserving flaps for a replacement.
      await studioState(`for (let i=${await tileCount()}; i<64; i++) {
        find('[data-panel-add][data-can-drag]:not([data-panel-add="surfaces.flaps.set"])').click();
        await workbenchTest.nextTick();
        find('.place-on-grid .ff-button-secondary').click();
        await workbenchTest.nextTick();
      }`);
      assert.equal(await tileCount(), 64);
      await search('flaps');
      await pick('[data-panel-add="surfaces.flaps.set"]');
      assert(await inView('.place-on-grid') && await studioState(`return find('.place-on-grid').innerText.includes('Panel full')
        && !find('[data-space]') && !find('.panel-editor').textContent.includes('Auto place');`),
        'a full grid offers replacement without promising another slot');
      await capture('studio-full-capacity');
      assert(await studioState(`const modes = [...studio.querySelectorAll('.push-pull .modebar button')];
        return modes.length === 8 && modes.every(button => button.offsetHeight >= 44);`),
        'a full mixed panel retains all four pairs of FCU push and pull buttons');
      await pick(heading);
      await pick('.inspector .ff-button-primary');
      assert(await inView('[data-instrument="surfaces.flaps.set"]') && !await visible(heading) && await tileCount()===64,
        'a confirmed replacement still works at the limit');
      await pick('[data-panel-undo]');
      await pick(heading);
      assert(await visible('[data-space]'), 'a full panel still offers space to move an existing tile');
      await pick('[data-panel-cancel]');
      await pick(discard);
      for (const width of [390, 320]) {
        await resizeStudio(width, 840);
        assert(await evaluate('return document.getElementById("vue-main-root").scrollWidth <= innerWidth;'),
          'studio fits at ' + width);
        assert(await studioState("return find('.panel-library').offsetHeight <= 70 && find('.panel-strip').scrollWidth > find('.panel-strip').clientWidth;"),
          'the library becomes one scrollable row above the canvas at ' + width);
        await capture('studio-' + width);
      }
      await evaluate(`const profiles = workbenchTest.profiles;
        profiles.handleMessage({ type:'profileList', profiles:profiles.builtInProfiles.filter(p => p.id !== 'toliss-a320-family') });
        await workbenchTest.nextTick();`);
      assert.equal(await names(), 'bundled/msfs/pmdg-737', 'a missing profile falls back to an installed aircraft');
      await pick('[data-studio-simulator="xplane"]');
      assert.equal(await names(), 'bundled/xplane/laminar-737-800');
      assert.equal((await studioOptions()).length, 3, 'only installed X-Plane choices remain');
      // A returning user has filled every slot and last used a panel near the end.
      await resizeStudio(1280, 720);
      const savedMessages = await saves();
      const cruise = savedMessages.flatMap(message => message.panels).find(panel => panel.name === 'Cruise');
      await evaluate(`const key = 'bundled/msfs/pmdg-737';
        const panels = ['Cold and dark', 'Power up', 'Pushback', 'Taxi out', 'Before takeoff', 'Climb', 'Cruise',
          'Descent', 'Approach', 'Landing', 'After landing', 'Taxi in', 'Parking', 'Shutdown', 'Night lights',
          'Captain’s approach and landing controls'].map((name, i) => ({ ...${JSON.stringify(cruise)}, id:'test-' + i, name }));
        localStorage.setItem('ff_panel_studio_selection:' + key, 'test-15');
        workbenchTest.prepareStudio(await (await fetch('/studio-catalogues')).json(), [[key, { panels, revision:8 }]]);
        await workbenchTest.nextTick();`);
      await pick('[data-studio-simulator="msfs"]');
      await selectAircraft('bundled/msfs/pmdg-737');
      await wait(150);
      assert.equal(await names(), 'bundled/msfs/pmdg-737');
      // The earlier profile-switch exercise deliberately left a 737 draft.
      // Cancel that draft before inspecting this replacement test library.
      if (await visible('[data-panel-editor]')) {
        await pick('[data-panel-cancel]');
        if (await visible(discard)) await pick(discard);
      }
      await capture('studio-library-full');
      assert(await visible('.panel-search') && await inView('[data-panel-selected]') && await inView('[data-panel-new]'),
        'the long library keeps the current row and creation tools in view');
      assert(await studioState(`return find('[data-panel-selected]').dataset.savedPanel === 'test-15'
        && find('[data-panel-new]').disabled && !find('[data-panel-edit]').disabled
        && find('.panel-strip').scrollHeight > find('.panel-strip').clientHeight;`), 'a full library can still edit the last saved panel');
      const libraryGroups = await studioState(`const strip = find('.panel-strip');
        strip.scrollTop = 0;
        return [...strip.querySelectorAll('[role=group]')].map(group => [group.ariaLabel, group.querySelectorAll('button').length]);`);
      assert.deepEqual(libraryGroups, [['My Panels', 16], ['Default Panels', 9]], 'the full personal library precedes all 737 defaults');
      await pick('[data-saved-panel="test-6"]');
      await capture('studio-library-top');
      const panelPositions = () => studioState(`return ['[data-panel-new]', '.panel-search', '.layout-grid'].map(selector =>
        find(selector).getBoundingClientRect().top);`);
      const beforeScroll = await panelPositions();
      await studioState(`const strip = find('.panel-strip');
        strip.scrollTop += find('[data-saved-panel="test-13"]').getBoundingClientRect().top - strip.getBoundingClientRect().top;`);
      await capture('studio-library-scroll');
      assert(await inView('[data-default-guidance-panel]') && await inView('[data-saved-panel="test-15"]'),
        'scrolling reveals the first default below the final saved panel');
      assert.deepEqual(await panelPositions(), beforeScroll, 'scrolling the library keeps its tools and the canvas in place');
      assert.equal(await selectedName(), 'Cruise', 'scrolling does not change the selected panel');
      const filterPanels = text => studioState(`const field=find('.panel-search'); field.value=${JSON.stringify(text)};
        field.dispatchEvent(new Event('input')); await workbenchTest.nextTick();`);
      await filterPanels('radios');
      assert(await inView('[data-default-system-panel="Radios"]'), 'search reaches built-ins after sixteen personal panels');
      await pick('[data-default-system-panel="Radios"]');
      assert(await studioState(`return find('[data-panel-edit]').disabled && find('.panel-search').value === ''
        && find('[data-panel-selected]').dataset.defaultSystemPanel === 'Radios';`), 'a full library still opens built-ins');
      await filterPanels('parking');
      await pick('[data-saved-panel="test-12"]');
      assert.equal(await selectedName(), 'Parking');
      assert(await inView('[data-panel-selected]') && await inView('[data-panel-edit]'), 'the selected result stays visible after clearing search');
      assert.equal((await saves()).length, savedMessages.length, 'switching and filtering never saves a layout');
      const libraryPosition = () => studioState(`return [find('.panel-strip').scrollTop, document.getElementById('vue-main-root').scrollTop];`);
      await studioState(`const strip = find('.panel-strip');
        strip.scrollTop += find('[data-panel-selected]').getBoundingClientRect().top - strip.getBoundingClientRect().top - 80;
        document.getElementById('vue-main-root').scrollTop=32;`);
      const position = await libraryPosition();
      assert(position[0] > 0 && position[1] > 0, 'start with the library and page both scrolled');
      await pick('[data-panel-edit]');
      assert(await inView('#studio-heading') && await inView('[data-panel-cancel]') && await studioState(`
        return find('#studio-navigation h3').textContent === 'Edit Parking'
          && find('[data-panel-cancel]').ariaLabel === 'Back to panels';`), 'edit identifies the saved panel and offers a way back');
      await capture('studio-edit-navigation');
      await pick('[data-panel-cancel]');
      assert.equal(await selectedName(), 'Parking');
      assert.deepEqual(await libraryPosition(), position, 'Back restores the panel list and page scroll positions');
      assert(await studioState("return document.activeElement === find('[data-panel-edit]');"), 'Back returns keyboard focus to Edit');
      await pick('[data-panel-edit]');
      await studioState(`const input = find('[data-panel-name]');
        input.value = 'Unsaved rename'; input.dispatchEvent(new Event('input', { bubbles:true }));`);
      await pick('[data-panel-delete]');
      assert(await studioState(`const dialog = find('dialog:modal');
        return dialog?.querySelector('h3').textContent === 'Delete “Parking”?' &&
          document.activeElement === dialog.querySelector('[data-panel-keep]');`),
        'delete identifies the saved panel and focuses the safe option');
      await capture('studio-confirm-delete');
      await key('Escape');
      assert(await studioState(`return !find('dialog[open]') && document.activeElement === find('[data-panel-delete]');`),
        'Escape returns to the delete button');
      await pick('[data-panel-delete]');
      await pick('dialog[open] [data-panel-keep]');
      assert.equal(await studioState("return find('[data-panel-name]').value;"), 'Unsaved rename');
      assert.equal((await saves()).length, savedMessages.length, 'both cancellation paths preserve the draft without saving');
      await pick('[data-panel-delete]');
      await pick('dialog[open] [data-panel-confirm]');
      const afterDelete = await saves();
      assert.equal(afterDelete.length, savedMessages.length + 1);
      assert.equal(afterDelete.at(-1).panels.length, 15);
      assert(!afterDelete.at(-1).panels.some(panel => panel.id === 'test-12'));
      await capture('studio-deleted');
      assert.deepEqual(await panelToast(), ['Panel deleted', 'Parking']);
      // Personal controls can appear on new aircraft and bundled ones without a starter.
      const customKeys = ['local/msfs/example-twin', 'bundled/msfs/workingtitle-citation-longitude'];
      const beforeCustom = await studioOptions();
      const variant = 'bundled/msfs/pmdg-737-700';
      await evaluate(`const keys = ${JSON.stringify([...customKeys, variant])}, id = 'user.cabinFan.set';
        const catalogue = { configurationId:'generic', commands:[
          { id, label:'Cabin fan', group:'user', input:{ kind:'boolean' } },
          { id:'user.vent.set', label:'Vent', group:'user', input:{ kind:'enum', values:['off','auto','high'] } },
          { id:'user.flood.set', label:'Flood', group:'user', input:{ kind:'number', min:0, max:100, step:5, units:'percent' } },
          { id:'user.call.press', label:'Call', group:'user', input:{ kind:'none' } },
          { id:'user.trim.turn', label:'Trim', group:'user', input:{ kind:'enum', values:['decrease','increase'] } },
        ] };
        const boxes = [[0,0,1,2],[1,0,2,2],[0,2,2,2],[3,0,1,1],[2,2,2,2]];
        const layout = { style:'cockpit', items:boxes.map(box=>({face:'auto', phone:box, tablet:box})) };
        const library = { revision:1, panels:[{ id:'cabin', name:'Cabin', commandIds:catalogue.commands.map(c=>c.id), layout }] };
        const catalogues = await (await fetch('/studio-catalogues')).json();
        catalogues['bundled/msfs/fenix-a321'].commands.push({
          id:'user.preset.ramp', label:'Ramp', kind:'preset', group:'presets', input:{ kind:'none' },
        });
        const libraries = keys.map(key => [key, library]);
        libraries.push(['bundled/msfs/pmdg-737', { revision:2, panels:[
          { id:'arrival', name:'Arrival', commandIds:['flightGuidance.heading.set'] },
        ] }]);
        workbenchTest.prepareStudio({ ...catalogues, ...Object.fromEntries(keys.map(key => [key, catalogue])) }, libraries);
        const profiles = workbenchTest.profiles, installed = profiles.builtInProfiles.map(p =>
          p.qualifiedId === keys[2] ? { ...p, hasVariantPanels:true } : p);
        profiles.handleMessage({ type:'profileList', profiles:installed, customProfiles:[
          { qualifiedId:keys[0], name:'Example Twin', simulator:'msfs' },
          ...installed.filter(p => p.qualifiedId === keys[1] || p.id === 'fbw-a32nx' || p.id === 'asobo-787'),
          ...installed.filter(p => ['fenix-a321','inibuilds-a350-1000','pmdg-737-700','pmdg-777f'].includes(p.id))
            .map(({ qualifiedId, name, simulator }) => ({ qualifiedId, name, simulator })),
        ] });
        await workbenchTest.nextTick();`);
      const choices = await studioOptions();
      assert.deepEqual(choices, [...beforeCustom, ...customKeys], 'variant overrides add no duplicate family libraries');
      assert.equal(choices.filter(key => key === 'bundled/msfs/fbw-a32nx').length, 1, 'an override keeps one entry');
      assert.equal(choices.filter(key => key === 'bundled/msfs/asobo-787').length, 1, 'one library for built-in and personal lights');
      const fenix = 'bundled/msfs/fenix-a320', a321 = 'bundled/msfs/fenix-a321';
      const personal = '[data-default-system-panel="My presets"]', ramp = '[data-instrument="user.preset.ramp"]';
      await selectAircraft(fenix);
      assert.deepEqual(await studioState("return Array.from(find('[data-studio-variant]').options, o=>o.value);"), [fenix, a321]);
      assert(!await visible(personal));
      await selectVariant(a321);
      await pick(personal);
      assert.deepEqual(await gridControls(), ['user.preset.ramp']);
      await pick('[data-panel-edit]');
      await studioState(`const input=find('[data-panel-name]'); input.value='Ramp panel'; input.dispatchEvent(new Event('input'));`);
      await selectVariant(fenix);
      assert(!await visible('[data-panel-editor]') && !await visible(personal), 'the family keeps its own controls and drafts');
      await selectVariant(a321);
      assert.equal(await studioState("return find('[data-panel-name]').value;"), 'Ramp panel');
      await pick('[data-panel-save]');
      const sharedSave = (await saves()).at(-1);
      assert.equal(sharedSave.profileKey, fenix);
      assert.equal(sharedSave.modelKey, a321);
      assert.deepEqual(sharedSave.panels[0].commandIds, ['user.preset.ramp']);
      const sharedPanel = '[data-saved-panel="' + sharedSave.panels[0].id + '"]';
      await selectVariant(fenix);
      await pick(sharedPanel);
      assert(await visible(ramp + ' .unavailable'), 'the shared layout cannot grant a variant-only preset');
      await selectVariant(a321);
      await pick(sharedPanel);
      assert(await visible(ramp) && !await visible(ramp + ' .unavailable'), 'the A321 resolves its own button in the same layout');
      await resizeStudio(900, 800);
      assert(await inView('[data-studio-variant]'), 'the variant picker remains reachable on a narrow desktop');
      await resizeStudio(1280, 720);
      const family = 'bundled/msfs/pmdg-737';
      await selectAircraft(family);
      assert.deepEqual(await studioState("return Array.from(find('[data-studio-variant]').options, o=>o.value);"), [family, variant]);
      await selectVariant(variant);
      assert.equal(await names(), family, 'the parent picker stays on the family');
      assert(await visible('[data-saved-panel="cabin"]'), 'previously saved variant panels are still accessible');
      assert.equal(await evaluate("return localStorage.getItem('ff_panel_studio_profile');"), variant);
      // Deleting the last independent panel leaves revision 2, exactly the
      // family library's revision. A new draft belongs to the old file.
      await pick('[data-saved-panel="cabin"]');
      await pick('[data-panel-edit]');
      await pick('[data-panel-delete]');
      await pick('dialog[open] [data-panel-confirm]');
      const afterRemoval = await saves();
      assert.equal(afterRemoval.at(-1).profileKey, variant);
      assert.deepEqual(afterRemoval.at(-1).panels, []);
      await pick('[data-panel-new]');
      await pick('[data-panel-blank]');
      await pick('[data-panel-add="user.cabinFan.set"]');
      assert(await studioState("return !find('[data-panel-save]').disabled;"));
      await evaluate('await workbenchTest.restartStudioBackend();');
      const reopened = await evaluate("return workbenchTest.sent.findLast(m=>m.type==='requestPanelStudio');");
      assert.equal(reopened.profileKey, family);
      assert.equal(reopened.modelKey, variant);
      assert.deepEqual(await gridControls(), ['user.cabinFan.set']);
      assert(await studioState("return find('[data-panel-save]').disabled;"), 'a matching revision cannot transfer draft ownership');
      assert.equal((await saves()).length, afterRemoval.length, 'reconnecting never saves a draft');
      await pick('[data-panel-editor] .panel-alert button');
      await pick('[data-panel-save]');
      const copied = (await saves()).at(-1);
      assert.equal(copied.profileKey, family);
      assert.equal(copied.modelKey, variant);
      assert.equal(copied.revision, 2);
      assert.deepEqual(copied.panels.map(p=>p.commandIds), [['flightGuidance.heading.set'], ['user.cabinFan.set']],
        'an explicit copy preserves the existing family panel');
      for (const key of customKeys) {
        assert(choices.includes(key), key + ' is available offline');
        await selectAircraft(key);
        assert.equal(await names(), key);
        assert(await visible('[data-saved-panel="cabin"]'), key + ' opens its own library');
        await pick('[data-saved-panel="cabin"]');
        const preview = await studioState("return [...studio.querySelectorAll('[data-instrument]')].map(tile=>tile.ariaLabel);");
        assert.deepEqual(preview, ['Cabin fan', 'Vent', 'Flood', 'Call', 'Trim'], key);
      }
      assert.deepEqual(await evaluate(`return workbenchTest.sent.slice(${before}).filter(m=>m.type==='canonical'
        || m.type==='executeAircraftCommand' || m.type==='saveAppSettings');`), [], 'designs never send commands or change simulator settings');
      console.log('Panel Studio passed: offline desktop, both simulators, preview, save, retained drafts and narrow layouts.');
    }
    if (process.env.FF_PANEL_STUDIO_ONLY === '1') {
      await checkPanelStudio();
      assert.deepEqual(errors, [], 'studio has no renderer errors');
      app.exit(0);
      return;
    }
    async function checkAircraftWaiting() {
      for (const [width, desktop] of [[1440, true], [320, true], [390, false]]) {
        const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
        fixtureUrl.search = desktop ? '?desktop=1' : '?scope=read-only';
        if (desktop && width === 320) fixtureUrl.searchParams.set('simulator', 'xplane');
        if (!desktop) fixtureUrl.pathname='/remote';
        win.setContentSize(width, 900);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: width < 760, maxTouchPoints: 5 });
        await win.loadURL(fixtureUrl.href);
        for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
        assert(await evaluate('return Boolean(window.workbenchTest);'), 'waiting fixture mounted');
        await evaluate(`workbenchTest.stopTelemetry();
          await workbenchTest.authorize('${desktop ? 'full-control' : 'read-only'}');
          workbenchTest.status.resetTelemetry('aircraftChanged'); workbenchTest.status.simConnected=false;
          workbenchTest.status.updateAircraftProfile({profile:{id:'generic',name:'Generic',aircraftTitle:''}});
          workbenchTest.specific.prepareForAircraftChange(); workbenchTest.controls.prepareForAircraftChange();
          workbenchTest.controls.setAvailability({enabled:false,reason:'Simulator disconnected.'});
          window.waitingVoiceCalls=[]; workbenchTest.voice.setBridgeAvailable(${desktop});
          workbenchTest.voice.setState('disabled');
          workbenchTest.voice.bindRuntime({begin:()=>waitingVoiceCalls.push('capture'),setRecognitionEnabled:()=>waitingVoiceCalls.push('enable')});
          await workbenchTest.open('autopilot');`);
        await wait(100);
        const initial = await evaluate(`return {text:document.getElementById('tab-autopilot').innerText,
          mode:document.querySelector('[data-aircraft-page-mode]').dataset.aircraftPageMode,
          name:document.getElementById('aircraft-name').textContent,
          overflow:document.documentElement.scrollWidth>innerWidth,
          setup:!!document.querySelector('[data-aircraft-voice-setup]')};`);
        assert.equal(initial.mode, 'waiting');
        assert.match(initial.text, /Waiting for your simulator/);
        assert.doesNotMatch(initial.text, /Generic/);
        assert.equal(initial.name.trim(), 'Waiting for aircraft');
        assert.equal(initial.setup, desktop);
        assert.equal(initial.overflow, false);
        await capture(`aircraft-waiting-${width}-${desktop ? 'desktop' : 'remote'}`);
        const sentBefore = await evaluate('return workbenchTest.sent.length;');
        assert.doesNotMatch(initial.text, /Other MSFS aircraft|alpha support/i);
        if (desktop) {
          const expected = {
            KittyHawk: ['FlyByWire A32NX', 'Fenix Airbus A32X', 'iniBuilds Airbus A350',
              'iniBuilds Airbus A380-800', 'PMDG Boeing 737', 'PMDG Boeing 777', 'TFDi Design MD-11'],
            XPLANE_WEB: ['Boeing 737-800 (stock)', 'Airbus A330-300 (stock)', 'Zibo Boeing 737-800X', 'ToLiss Airbus A320 family'],
          };
          const protocols = width === 320 ? ['XPLANE_WEB', 'KittyHawk'] : ['KittyHawk', 'XPLANE_WEB'];
          for (const [index, protocol] of protocols.entries()) {
            if (index > 0) {
              await evaluate(`workbenchTest.settings.apply({ settings: { ...workbenchTest.settings.settings,
                simulator: { protocol: ${JSON.stringify(protocol)} } } }); await workbenchTest.nextTick();`);
            }
            const group = await evaluate(`const section = document.querySelector('.aircraft-welcome-featured');
              const items = Array.from(section.querySelectorAll('li'));
              return { heading: section.querySelector('h4').textContent, names: items.map(item => item.textContent),
                fits: document.documentElement.scrollWidth <= innerWidth && items.every(item => item.scrollWidth <= item.clientWidth + 1),
                actions: section.querySelectorAll('button, a, select').length };`);
            assert.deepEqual(group.names, expected[protocol], 'the waiting page lists just the featured aircraft for the selected simulator');
            assert.equal(group.heading, protocol === 'XPLANE_WEB' ? 'X-Plane 12 aircraft controls (experimental)' : 'MSFS 2024 aircraft controls');
            assert(group.fits, `${protocol} aircraft list fits at ${width}px`);
            assert.equal(group.actions, 0, 'browsing the featured list is read-only');
            await capture(`aircraft-waiting-${protocol}-${width}`);
          }
        } else {
          assert.match(initial.text, /Set up voice on your PC/);
          assert.equal(await evaluate("return document.querySelector('.aircraft-welcome-featured') !== null;"), false);
        }
        assert.deepEqual(await evaluate(`return workbenchTest.sent.slice(${sentBefore}).filter(message=>!message.type.startsWith('request') && message.type!=='listProfiles');`), [], 'browsing sends no commands or settings');
        if (desktop) {
          assert.equal(await evaluate("return document.querySelector('[data-aircraft-voice-setup]').textContent.trim();"), 'Set up voice control', 'first-time voice keeps its setup action');
          for (const [name, info, label] of [
            ['on-screen', {enabled:true,available:true}, 'Voice settings'],
            ['configured', {enabled:true,available:true,pushToTalk:{accelerator:'Control+Shift+F8',registered:true}}, 'Voice settings'],
            ['needs-attention', {enabled:true,available:true,pushToTalk:{accelerator:'Control+Shift+F8',registered:false}}, 'Check voice setup'],
          ]) {
            await evaluate(`workbenchTest.voice.applyRuntimeInfo(${JSON.stringify(info)}); workbenchTest.voice.setState('ready'); await workbenchTest.nextTick();`);
            assert.equal(await evaluate("return document.querySelector('[data-aircraft-voice-setup]').textContent.trim();"), label, 'waiting voice action follows ' + name + ' state');
            if (name === 'configured') {
              const [voice, studio] = await evaluate(`return ['[data-aircraft-voice-setup]', '[data-open-studio]']
                .map(selector => document.querySelector(selector).getBoundingClientRect().toJSON());`);
              if (width === 320) {
                assert(studio.top >= voice.bottom && studio.left === voice.left && studio.right === voice.right,
                  'waiting actions stack at the same width on narrow screens');
              } else {
                assert.equal(voice.top, studio.top, 'Voice settings and Open Panel Studio share a top edge');
                assert.equal(voice.bottom, studio.bottom, 'Voice settings and Open Panel Studio share a bottom edge');
              }
              await capture(`aircraft-waiting-voice-configured-${width}`);
            }
          }
          await evaluate("document.querySelector('[data-aircraft-voice-setup]').scrollIntoView({block:'center'});");
          await pointerActivate('[data-aircraft-voice-setup]', width < 760);
          assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && document.activeElement.id==='settings-voice-control';"), 'waiting action focuses voice setup');
          await evaluate("await workbenchTest.open('autopilot');");
        }
        await evaluate("workbenchTest.status.ingestMessage({type:'simState',simconnectConnected:true,inMenu:true}); await workbenchTest.nextTick();");
        assert.match(await evaluate("return document.querySelector('.aircraft-welcome').innerText;"), /Load an aircraft to get started/);
        // The waiting title can own focus after an aircraft change, including on a read-only phone.
        await evaluate(`(document.querySelector('[data-aircraft-voice-setup]') || document.getElementById('aircraft-welcome-title')).focus();
          workbenchTest.status.updateAircraftProfile({profile:{id:'generic',name:'Generic',aircraftTitle:'Cessna 172 Skyhawk'}});
          workbenchTest.status.ingestMessage({type:'simState',simconnectConnected:true,inMenu:false}); await workbenchTest.nextTick();`);
        assert(await evaluate("return document.querySelector('[data-aircraft-page-mode]').dataset.aircraftPageMode==='generic' && !!document.getElementById('controls-diagnostics');"), 'a loaded fallback aircraft gets standard controls');
        assert.equal(await evaluate("return document.getElementById('aircraft-profile-name').textContent.trim();"), 'Standard controls');
        assert(await evaluate("return document.activeElement===document.querySelector('.aircraft-find__launcher');"), 'detection restores focus when the welcome action disappears');
        await evaluate("workbenchTest.status.resetTelemetry('simconnectDisconnected'); workbenchTest.specific.clearSnapshot('disconnected'); await workbenchTest.nextTick();");
        assert(await evaluate("return workbenchTest.status.aircraftNameLabel==='Waiting for aircraft' && /Waiting for your simulator/.test(document.querySelector('.aircraft-welcome')?.innerText || '');"), 'a simulator disconnect returns to the waiting page');
        await evaluate(`workbenchTest.status.resetTelemetry('aircraftChanged'); workbenchTest.specific.prepareForAircraftChange(); await workbenchTest.nextTick();`);
        assert(await evaluate("return !!document.querySelector('.aircraft-welcome');"), 'an actual aircraft change clears the old identity');
        await evaluate(`workbenchTest.status.updateAircraftProfile({profile:{id:'pmdg-737',name:'PMDG 737-800',aircraftTitle:'PMDG 737-800'}});
          workbenchTest.status.ingestMessage({type:'simState',simconnectConnected:true,inMenu:false});
          workbenchTest.specific.applyProfile({_profileKey:'bundled/msfs/pmdg-737',profileRevision:2,aircraftSpecificTemplateId:'pmdg-737'}); await workbenchTest.nextTick();`);
        await wait(150);
        assert.equal(await evaluate("return document.getElementById('aircraft-panels-tab').getAttribute('aria-selected');"), 'true',
          'a newly detected aircraft opens Panels first');
        await pointerActivate('#aircraft-cockpit-tab', width < 760);
        assert.match(await evaluate("return document.getElementById('tab-autopilot').innerText;"), /Waiting for aircraft data/);
        await evaluate("workbenchTest.status.resetTelemetry('simconnectDisconnected'); workbenchTest.specific.clearSnapshot('disconnected'); await workbenchTest.nextTick();");
        assert(await evaluate("return workbenchTest.status.aircraftNameLabel==='Waiting for aircraft' && document.querySelector('[data-aircraft-page-mode]').dataset.aircraftPageMode==='waiting' && !document.querySelector('[data-cdu-trigger]');"), 'a disconnected simulator hides the recognized aircraft page');
        await evaluate("workbenchTest.status.ingestMessage({type:'simState',simconnectConnected:true,inMenu:false}); await workbenchTest.nextTick();");
        assert(await evaluate("return workbenchTest.status.aircraftNameLabel==='PMDG 737-800' && document.querySelector('[data-aircraft-page-mode]').dataset.aircraftPageMode==='specific';"), 'the retained template returns when the simulator reconnects');
        await evaluate("workbenchTest.status.resetTelemetry('wsDisconnected'); workbenchTest.specific.clearSnapshot('disconnected'); await workbenchTest.nextTick();");
        assert(await evaluate("return workbenchTest.status.aircraftNameLabel==='PMDG 737-800' && document.querySelector('[data-aircraft-page-mode]').dataset.aircraftPageMode==='specific' && !workbenchTest.controls.availability.enabled;"), 'a lost FlightFabric connection keeps the template with controls unavailable');
        assert.match(await evaluate("return document.getElementById('tab-autopilot').innerText;"), /Simulator disconnected/);
        assert.deepEqual(await evaluate('return waitingVoiceCalls;'), [], 'discovery and setup do not start audio');
      }
      console.log('Aircraft waiting passed: startup, menus, real bundled catalogue, voice setup, standard fallback, detection focus, aircraft changes, and disconnects on desktop/phone/remote.');
    }
    if (process.env.FF_AIRCRAFT_WAITING_ONLY === '1') {
      await checkAircraftWaiting();
      assert.deepEqual(errors, [], 'aircraft waiting has no browser errors');
      app.exit(0);
      return;
    }
    async function checkVoiceNavigation() {
      for (const [name, width, collapsed, desktopVoice, ready] of [
        ['desktop', 1440, false, true, false], ['compact', 900, false, true, false],
        ['collapsed', 900, true, true, true],
        ['phone', 390, false, true, false], ['remote', 320, false, false, false],
      ]) {
        const touch = width <= 760;
        const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
        if (desktopVoice) fixtureUrl.search = '?desktop=1';
        else { fixtureUrl.pathname='/remote'; fixtureUrl.search='?scope=aircraft-control&pairing=accepted'; }
        win.setContentSize(width, 900);
        await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
        await win.loadURL(fixtureUrl.href);
        for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
        await evaluate(`const voice=workbenchTest.voice; window.voiceNavigationCalls=[];
          voice.setBridgeAvailable(${desktopVoice}); voice.setupDismissed=false;
          voice.applyRuntimeInfo({enabled:${ready},available:${ready},pushToTalk:{accelerator:${ready ? "'Control+F9'" : "''"},registered:${ready}}});
          voice.setState('${ready ? 'ready' : 'disabled'}');
          voice.bindRuntime({begin:()=>voiceNavigationCalls.push('capture'),setRecognitionEnabled:()=>voiceNavigationCalls.push('enable')});
          workbenchTest.shell.sidebarCollapsed=${collapsed}; await workbenchTest.open('flight');`);
        assert(await evaluate("return !document.querySelector('[data-voice-control-navigation]');"), 'main navigation does not open a voice dialog');
        if (touch) await pointerActivate('#mobile-more-btn', true);
        const reminder = `${touch ? '#mobile-more-sheet' : '.app-sidebar'} [data-voice-setup-trigger]`;
        assert.equal(await evaluate(`return !!document.querySelector('${reminder}')?.getClientRects().length;`), desktopVoice && !ready, 'setup reminder follows need and local microphone availability');
        await capture(`voice-navigation-${name}`);
        if (desktopVoice && !ready) {
          await evaluate('window.releaseVoiceNavigationGuard=workbenchTest.tabs.registerBeforeChangeGuard(()=>false);');
          await pointerActivate(reminder, touch);
          assert(await evaluate("return workbenchTest.tabs.activeTabId==='flight' && !workbenchTest.voice.panelOpen;"), 'setup respects unsaved edits');
          if (touch) assert(await evaluate('return workbenchTest.tabs.moreSheetOpen;'), 'blocked setup keeps More open');
          await evaluate('releaseVoiceNavigationGuard();');
          await pointerActivate(reminder, touch);
          assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && !workbenchTest.voice.panelOpen && !workbenchTest.tabs.moreSheetOpen && document.activeElement.id==='settings-voice-control';"), 'setup opens the existing Settings page directly');
          await capture(`voice-navigation-${name}-setup`);
          await evaluate('workbenchTest.voice.dismissSetup(); await workbenchTest.nextTick();');
          assert(await evaluate("return !document.querySelector('[data-voice-setup-trigger]');"), 'optional reminder can be dismissed');
        } else if (touch) await key('Escape');
        await pointerActivate(`${touch ? '.mobile-tab-bar' : '.app-sidebar'} [data-tab="autopilot"]`, touch);
        assert(await evaluate("return workbenchTest.tabs.activeTabId==='autopilot' && !workbenchTest.voice.panelOpen;"), 'Aircraft navigation opens a page');
        const command = '[data-aircraft-voice-control-trigger]';
        assert(await evaluate(`return document.querySelector('${command}').checkVisibility() && !document.querySelector('.aircraft-tools-toggle');`), 'voice commands are directly available without a Tools disclosure');
        await capture(`voice-navigation-${name}-actions`);
        if (touch) await pointerActivate(command, true);
        else { await evaluate(`document.querySelector('${command}').focus();`); await key('Return'); }
        assert(await evaluate("return workbenchTest.voice.panelOpen && document.getElementById('aircraft-voice-control-modal').contains(document.activeElement);"), 'explicit tool opens and focuses the voice dialog');
        assert.equal(await evaluate("return !!document.querySelector('[data-voice-settings-link]');"), desktopVoice);
        assert.equal(await evaluate("return !!document.querySelector('[data-voice-push-to-talk]');"), desktopVoice, 'remote reference has no microphone control');
        await capture(`voice-navigation-${name}-opened`);
        await key('Escape');
        assert(await evaluate("return !workbenchTest.voice.panelOpen && document.activeElement.matches('[data-aircraft-voice-control-trigger]');"), 'dialog closes back to the visible Voice commands button');
        assert(await evaluate("return !document.querySelector('[data-aircraft-orientation], [data-aircraft-controls-trigger]');"), 'no duplicate tools or optional help');
        await pointerActivate('.aircraft-find__launcher', touch);
        assert.equal(await evaluate('return document.activeElement.id;'), 'aircraft-find-input');
        await key('Escape');
        if (desktopVoice) {
          await pointerActivate(command, touch);
          await pointerActivate('[data-voice-settings-link]', touch);
          assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && !workbenchTest.voice.panelOpen && document.activeElement.id==='settings-voice-control';"), 'the voice dialog opens setup');
          assert(await evaluate("return !document.querySelector('[data-voice-back-to-aircraft]') && document.querySelector('[data-voice-test]').getClientRects().length>0;"), 'setup opens directly without a separate return action');
          await pointerActivate(`${touch ? '.mobile-tab-bar' : '.app-sidebar'} [data-tab="autopilot"]`, touch);
          assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'autopilot');
        }
        if (name === 'desktop') {
          for (const query of ['voice control', 'voice commands']) {
            await pointerActivate('.sidebar-search', false);
            await evaluate(`const field=document.getElementById('app-navigator-query');field.value='${query}';field.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();`);
            await key('Return');
            if (query === 'voice control') assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && !workbenchTest.voice.panelOpen;"), 'voice control search opens Settings');
            else {
              assert(await evaluate("return workbenchTest.voice.panelOpen && !workbenchTest.shell.navigatorOpen;"), 'voice commands search opens the named tool');
              await key('Escape');
            }
          }
        }
        assert.deepEqual(await evaluate('return voiceNavigationCalls;'), [], 'navigation never enables or captures audio');
        assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false);
      }
      const pairingUrl = new URL('/remote?scope=read-only&tab=flight', process.env.FF_WORKBENCH_TEST_URL);
      await win.loadURL(pairingUrl.href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      await evaluate(`window.approvePairing=false; const originalFetch=window.fetch;
        window.fetch=async (url,options)=>{
          if(String(url)==='/api/device-pairing/request') return new Response(JSON.stringify({requestId:'orientation-fixture',confirmationCode:'123456',expiresAt:Date.now()+120000}),{status:200});
          if(String(url).startsWith('/api/device-pairing/status?')) return new Response(JSON.stringify({scope:'aircraft-control',status:approvePairing?'approved':'pending',expiresAt:Date.now()+120000}),{status:200});
          return originalFetch(url,options);
        };`);
      await pointerActivate('#device-pairing-request-btn', true);
      assert.equal(await evaluate("return document.getElementById('device-pairing-code').textContent;"), '123456', 'viewer receives the PC matching code');
      await capture('phone-control-approval-code');
      const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
      await evaluate('window.approvePairing=true;');
      await Promise.race([reloaded, wait(10000).then(() => { throw new Error('Approved pairing did not navigate'); })]);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      assert(await evaluate("return new URLSearchParams(location.search).get('tab')==='autopilot' && workbenchTest.tabs.activeTabId==='autopilot';"), 'approved pairing opens Controls');
      assert.equal(await evaluate('return workbenchTest.profiles.authorizationScope;'), 'read-only', 'navigation does not grant authorization; the backend reply remains authoritative');
      const shortcut = '.mobile-tab[data-tab="panels"]';
      const phoneBar = () => evaluate("return [...document.querySelectorAll('.mobile-tab-bar .mobile-tab')].map(el=>el.innerText.trim());");
      assert.deepEqual(await phoneBar(), ['Flight','Controls','Simbrief','Logbook','More']);
      assert(await evaluate("return document.querySelector('#aircraft-panels-tab').ariaSelected==='true' && !workbenchTest.sent.some(m=>m.type==='requestAircraftPanels') && !document.querySelector('#aircraft-panels-view [data-panel-command]');"),
        'a read-only phone opens Panels without requesting saved panels');
      await evaluate("await workbenchTest.authorize('aircraft-control');");
      assert(!await evaluate("return !!document.querySelector('#second-screen-guide, #device-pairing-request');"), 'the approved device opens Controls without onboarding cards');
      win.setContentSize(320, 844);
      await wait(120);
      await capture('phone-controls-ready');
      assert(await evaluate("return document.querySelector('#aircraft-panels-tab').ariaSelected==='true' && workbenchTest.sent.filter(m=>m.type==='requestAircraftPanels').length===1;"), 'granting control loads the selected Panels view');
      await pointerActivate('#aircraft-panels-tab', true);
      assert(await evaluate("return document.querySelector('#aircraft-panels-tab').ariaSelected==='true' && workbenchTest.sent.filter(m=>m.type==='requestAircraftPanels').length===1;"),
        'selecting Panels again keeps the same library');
      assert(await evaluate(`const panel=document.querySelector('#aircraft-panels-view [data-panel-select]');
        return workbenchTest.tabs.activeTabId==='autopilot' && document.querySelector('#aircraft-panels-tab').ariaSelected==='true'
          && panel?.checkVisibility() && panel.selectedOptions[0]?.textContent==='Cruise' && panel.getBoundingClientRect().bottom<innerHeight
          && panel.querySelector('optgroup[label="My Panels"]') && panel.querySelector('optgroup[label="Default Panels"]')
          && !document.querySelector('#aircraft-panels-view [data-panel-edit]') && document.documentElement.scrollWidth<=innerWidth;`),
        'Controls → Panels opens the saved panel on a narrow phone without editing access');
      await capture('phone-saved-panels');
      assert.deepEqual(await phoneBar(), ['Flight','Controls','Panels','Simbrief','More']);
      assert(await evaluate(`return [...document.querySelectorAll('.mobile-tab-bar .mobile-tab')].every(el =>
        el.offsetHeight >= 44 && el.offsetWidth >= 44 && el.lastElementChild.scrollWidth <= el.clientWidth);`),
        'phone navigation fits at 320px');
      const openPanel = async () => {
        await pointerActivate(shortcut, true);
        for (let n = 0; n < 100 && !await evaluate("return !!document.querySelector('.immersive .panel-canvas');"); n++) await wait(50);
        assert(await evaluate(`const panel=document.querySelector('.custom-panels.immersive');
          return document.querySelector('.app-workbench').inert && panel?.getBoundingClientRect().height===innerHeight
            && panel.querySelector('.panel-canvas') && document.activeElement.matches('[data-panel-handle]');`),
          'one tap opens the existing full-screen controls and focuses the switcher');
      };
      const exitPanel = async () => {
        await pointerActivate('.immersive [data-panel-close]', true);
        assert(await evaluate(`return !document.querySelector('.custom-panels.immersive, .app-workbench[inert]')
          && document.activeElement.matches('${shortcut}');`), 'Exit restores the shortcut and uncovers the prior page');
      };
      const scrollPage = () => evaluate(`const main=document.getElementById('vue-main-root');
        main.scrollTop=640; await new Promise(requestAnimationFrame); return main.scrollTop;`);
      const scrollTop = () => evaluate("return document.getElementById('vue-main-root').scrollTop;");
      const inlineScroll = await scrollPage();
      await openPanel();
      assert.equal(await evaluate("return document.querySelector('.custom-panels.immersive').ariaLabel;"), 'Cruise');
      await capture('phone-panels-shortcut');
      await exitPanel();
      assert.equal(await scrollTop(), inlineScroll, 'moving the inline panel preserves its scroll position');
      await pointerActivate('#aircraft-cockpit-tab', true);
      const cockpitScroll = await scrollPage();
      assert(cockpitScroll > 200, 'the user has scrolled into the cockpit');
      await capture('phone-cockpit-shortcut');
      await openPanel();
      assert(!await evaluate("return !!document.querySelector('.immersive [data-panel-step]');"),
        'the single Cruise panel keeps the drawer without step buttons');
      await openDrawer();
      await pointerActivate('[data-panel-drawer][open] [data-panel-pick="builtin:guidance"]', true);
      const chosenPanel = await evaluate("return document.querySelector('.custom-panels.immersive').ariaLabel;");
      assert.notEqual(chosenPanel, 'Cruise');
      await exitPanel();
      assert.equal(await scrollTop(), cockpitScroll);
      assert(await evaluate("return document.querySelector('#aircraft-cockpit-tab').ariaSelected==='true';"),
        'switching panels leaves the original cockpit section in place');
      await pointerActivate('.mobile-tab[data-tab="dispatch"]', true);
      await openPanel();
      assert.equal(await evaluate("return document.querySelector('.custom-panels.immersive').ariaLabel;"), chosenPanel);
      await key('Escape');
      assert(await evaluate(`return workbenchTest.tabs.activeTabId==='dispatch' && document.activeElement.matches('${shortcut}');`),
        'Escape returns to SimBrief');
      await pointerActivate('#mobile-more-btn', true);
      await capture('phone-panels-more');
      await pointerActivate('#mobile-more-sheet [data-tab="timeline"]', true);
      assert(await evaluate("return workbenchTest.tabs.activeTabId==='timeline' && document.querySelector('#mobile-more-btn').classList.contains('active');"),
        'Logbook remains reachable in More');
      await pointerActivate('.mobile-tab[data-tab="autopilot"]', true);
      await pointerActivate('#aircraft-panels-tab', true);
      assert(await evaluate(`const picker=document.querySelector('[data-panel-select]');
        picker.selectedIndex=1; picker.dispatchEvent(new Event('change')); await workbenchTest.nextTick();
        return picker.value.startsWith('builtin:') && !!document.querySelector('#aircraft-panels-view .panel-canvas');`),
        'the paired phone picker opens a default from a single saved panel');
      await pointerActivate('#aircraft-cockpit-tab', true);
      win.setContentSize(844, 390);
      await wait(120);
      assert(await evaluate("return document.querySelector('#aircraft-cockpit-tab').ariaSelected==='true';"),
        'rotating the phone keeps the chosen view');
      await pointerActivate('#aircraft-panels-tab', true);
      assert(await evaluate("return workbenchTest.sent.filter(m=>m.type==='requestAircraftPanels').length===1;"),
        'returning to Panels reuses the loaded library');
      await evaluate("workbenchTest.status.resetTelemetry('simconnectDisconnected'); workbenchTest.status.simConnected=false; await workbenchTest.nextTick();");
      assert(await evaluate("return !document.querySelector('#aircraft-panels-tab, #second-screen-guide');"),
        'without an aircraft the tabs and guide stay out of the way');
      await pointerActivate(shortcut, true);
      assert(await evaluate("return document.querySelector('.immersive [role=status]').innerText.includes('Load an aircraft') && !document.querySelector('.immersive .panel-canvas');"),
        'the shortcut remains available without presenting controls for a disconnected aircraft');
      await exitPanel();
      win.setContentSize(390, 844);
      await win.loadURL(new URL('/remote?scope=aircraft-control&tab=flight', process.env.FF_WORKBENCH_TEST_URL).href);
      for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
      await evaluate(`window.panelRequests=[];
        workbenchTest.panels.connect('aircraft-control', request => { panelRequests.push(request); return true; });
        await workbenchTest.nextTick();`);
      assert.equal(await evaluate('return panelRequests.length;'), 0, 'Flight does not fetch an unpinned library');
      await pointerActivate(shortcut, true);
      assert(await evaluate(`return panelRequests.length===1 && document.activeElement.matches('.immersive [data-panel-close]')
        && document.querySelector('.immersive [role=status]').innerText.includes('Loading');`), 'the first read can be dismissed');
      await evaluate(`workbenchTest.panels.receive({type:'aircraftPanels',requestId:panelRequests[0].requestId,error:'unavailable'});
        await workbenchTest.nextTick();`);
      await key('Tab');
      assert(await evaluate("return document.activeElement.matches('.immersive [role=alert] button');"),
        'a failed read offers a keyboard-accessible retry');
      await key('Return');
      assert(await evaluate("return panelRequests.length===2 && document.querySelector('.immersive [role=status]').innerText.includes('Loading');"),
        'Reload requests the current library once');
      await key('Escape');
      assert(await evaluate(`return !document.querySelector('.immersive') && document.activeElement.matches('${shortcut}');`),
        'Escape still exits while the retry is pending and the Reload button has disappeared');
      await pointerActivate(shortcut, true);
      assert(await evaluate("return panelRequests.length===2 && document.querySelector('.immersive [role=status]').innerText.includes('Loading');"),
        'reopening while pending shares the retry');
      await exitPanel();
      await evaluate('workbenchTest.panels.receive({...panelRequests[1], revision:1, panels:[]}); await workbenchTest.nextTick();');
      assert(await evaluate("return !document.querySelector('.immersive') && workbenchTest.tabs.activeTabId==='flight';"),
        'a late response cannot cover Flight again');
      await openPanel();
      assert.equal(await evaluate('return panelRequests.length;'), 2, 'the built-in panel reuses the loaded library');
      await capture('phone-panels-from-flight');
      async function openDrawer() {
        await pointerActivate('.immersive [data-panel-handle]', true);
        // Let the drawer settle before targeting a panel or the exit button.
        assert(await evaluate(`const drawer=document.querySelector('[data-panel-drawer][open]');
          if (!drawer) return false;
          await Promise.all(drawer.getAnimations({subtree:true}).map(animation=>animation.finished));
          return drawer.contains(document.activeElement);`), 'the open panel drawer owns focus');
      }
      await openDrawer();
      await pointerActivate('[data-panel-drawer] [data-panel-exit]', true);
      assert(await evaluate(`return !document.querySelector('.immersive, [data-panel-drawer][open]') &&
        document.activeElement.matches('${shortcut}') && workbenchTest.tabs.activeTabId==='flight';`),
        'the drawer exit also restores Flight and the shortcut');
      await openPanel();
      await openDrawer();
      await evaluate("await workbenchTest.authorize('read-only');");
      assert(await evaluate(`return !document.querySelector('.immersive, .app-workbench[inert], ${shortcut}')
        && document.activeElement.matches('.mobile-tab[data-tab="livemap"]') && workbenchTest.tabs.activeTabId==='flight';`),
        'losing access dismisses the panel and returns focus to Flight');
      for (const [width, height, phone] of [[390, 844, true], [844, 390, true], [768, 1024, false], [1024, 768, false]]) {
        win.setContentSize(width, height);
        await win.loadURL(new URL('/remote?scope=aircraft-control&tab=autopilot', process.env.FF_WORKBENCH_TEST_URL).href);
        for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
        await evaluate("await workbenchTest.authorize('aircraft-control'); await workbenchTest.open('autopilot');");
        const state = await evaluate(`return {
          view:document.querySelector('[data-aircraft-workspace]').dataset.aircraftWorkspace,
          reads:workbenchTest.sent.filter(m=>m.type==='requestAircraftPanels').length
        };`);
        assert.deepEqual(state, { view:'panels', reads:1 }, width + 'x' + height + ' paired startup');
        assert.equal(await evaluate(`return !!document.querySelector('${shortcut}');`), phone,
          'only a paired phone gets the shortcut, including landscape');
      }
      console.log('Voice navigation passed: direct Settings setup, no modal in main navigation, Aircraft tools, focus, desktop/phone/remote access and matching-code pairing handoff.');
    }
    if (process.env.FF_VOICE_NAVIGATION_ONLY === '1') {
      await checkVoiceNavigation();
      assert.deepEqual(errors, [], 'voice navigation has no browser errors');
      app.exit(0);
      return;
    }
    async function checkDesktopLogbookFit(label) {
      const fit = await evaluate(`
        const main = document.getElementById('vue-main-root');
        const workspace = document.querySelector('.logbook-workspace').getBoundingClientRect();
        const events = document.getElementById('timeline-card').getBoundingClientRect();
        const map = document.getElementById('vue-timeline-map-shell-root').getBoundingClientRect();
        return {
          overflow: main.scrollHeight - main.clientHeight,
          aboveFooter: workspace.bottom <= main.getBoundingClientRect().bottom + 1,
          mapBesideEvents: events.width > 0 && map.width > 0 && map.left >= events.right - 1,
        };`);
      assert.equal(fit.overflow, 0, `${label}: the desktop Logbook fits without page scrolling`);
      assert(fit.aboveFooter, `${label}: the whole flight workspace sits above the footer`);
      assert(fit.mapBesideEvents, `${label}: both events and the replay map are visible side by side`);
    }
    async function checkReplayLayout(name, width) {
      await evaluate(`document.querySelectorAll('.logbook-review-views button')[1].click();
        workbenchTest.timeline.setMapViewMode('3d'); await workbenchTest.nextTick();`);
      await wait(200);
      // Use representative long values: the quiet flight fixture otherwise
      // misses the alert wrapping and five-metric layout in real recordings.
      await evaluate(`Object.assign(workbenchTest.timeline, {cautionCountText:'3', violationCountText:'3 moments (4 triggers)', fuelBurnText:'911.2 gal'});
        await workbenchTest.nextTick(); document.getElementById('vue-main-root').scrollTop=0;
        document.querySelector('.logbook-review-content').scrollTop=0;
        document.getElementById('vue-timeline-map-shell-root').scrollTop=0;`);
      await capture(`${name}-replay-3d`);
      const replay = await evaluate(`const map=document.querySelector('.timeline-map-wrap').getBoundingClientRect();
        const alertList=document.querySelector('.timeline-summary-alerts dd');
        const alerts=alertList.getBoundingClientRect();
        const summary=document.querySelector('.timeline-summary-container').getBoundingClientRect();
        const alertTextFits=[...alertList.querySelectorAll('span')].every(span=>{
          const range=document.createRange(); range.selectNodeContents(span);
          return [...range.getClientRects()].every(r=>r.left>=alerts.left-1 && r.right<=alerts.right+1 && r.top>=alerts.top-1 && r.bottom<=alerts.bottom+1);
        });
        return {map:map.toJSON(), alertTextFits, alertsWithinSummary:alerts.left>=summary.left && alerts.right<=summary.right,
          overflow:document.documentElement.scrollWidth>innerWidth+1,
          selected:workbenchTest.timeline.loadedTimelineFlightId};`);
      assert(replay.map.height >= (width > 1100 ? 320 : 256), `${name}: replay keeps a useful map height: ${JSON.stringify(replay)}`);
      assert(replay.alertTextFits && replay.alertsWithinSummary, `${name}: complete alert descriptions stay within the summary: ${JSON.stringify(replay)}`);
      assert.equal(replay.overflow, false, `${name}: 3D replay does not overflow horizontally`);
      await evaluate(`window.replaySurface=document.getElementById('timeline-map-3d');
        document.getElementById('timeline-map-3d-settings-toggle').click(); await workbenchTest.nextTick();
        document.getElementById('timeline-map-3d-vertical-scale').scrollIntoView({block:'center'});`);
      assert(await evaluate(`const select=document.getElementById('timeline-map-3d-vertical-scale'), r=select.getBoundingClientRect();
        return select.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));`), `${name}: expanded 3D settings are reachable`);
      await evaluate(`const select=document.getElementById('timeline-map-3d-vertical-scale'); select.value='2'; select.dispatchEvent(new Event('change',{bubbles:true}));
        document.getElementById('timeline-map-3d-settings-toggle').click();
        const profile=document.getElementById('timeline-altitude-profile'); profile.querySelector('summary').click();
        await workbenchTest.nextTick(); profile.scrollIntoView({block:'center'});`);
      assert(await evaluate(`const plot=document.getElementById('timeline-altitude-profile-svg'); return plot.getBoundingClientRect().height>40;`), `${name}: altitude profile is available on demand`);
      assert(await evaluate(`return replaySurface===document.getElementById('timeline-map-3d') && workbenchTest.timeline.map3dOptions.verticalScale===2;`), `${name}: disclosures retain the replay surface and settings`);
      await evaluate(`document.getElementById('timeline-time-scrubber').scrollIntoView({block:'center'});`);
      assert(await evaluate(`const el=document.getElementById('timeline-time-scrubber'), r=el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));`), `${name}: timeline scrubber remains reachable below the expanded profile`);
      await capture(`${name}-replay-profile`);
      await evaluate(`document.getElementById('timeline-altitude-profile').open=false;
        workbenchTest.timeline.setMapViewMode('2d'); document.querySelectorAll('.logbook-review-views button')[0].click(); await workbenchTest.nextTick();`);
      assert.equal(await evaluate('return workbenchTest.timeline.loadedTimelineFlightId;'), replay.selected, `${name}: changing replay presentation keeps the selected flight`);
    }
    async function checkAircraftCorrection(name, width, height, touch) {
      const trigger = '#aircraft-profile-correction-btn';
      const isOpen = () => evaluate("return document.getElementById('aircraft-profile-correction').open;");
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true });
      await pointerActivate(trigger, touch);
      assert.equal(await isOpen(), true, `${name}: aircraft correction opens with ${touch ? 'touch' : 'mouse'}`);
      const correction = await evaluate("const r=document.getElementById('aircraft-profile-correction-panel').getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};");
      assert(correction.left >= 0 && correction.right <= width && correction.bottom <= height, `${name}: aircraft correction popover fits the viewport: ${JSON.stringify(correction)}`);
      await pointerActivate('#aircraft-profile-correction-panel p', touch);
      assert.equal(await isOpen(), true, `${name}: interacting inside aircraft correction keeps it open`);
      await evaluate("const select=document.getElementById('aircraft-profile-correction-select'); select.focus(); select.dispatchEvent(new Event('change',{bubbles:true})); await workbenchTest.nextTick();");
      assert.equal(await isOpen(), true, `${name}: using the profile selector does not dismiss the correction panel`);
      await key('Escape');
      assert.equal(await isOpen(), false, `${name}: Escape dismisses aircraft correction`);
      assert.equal(await evaluate('return document.activeElement.id;'), 'aircraft-profile-correction-btn', `${name}: Escape returns focus to Wrong aircraft`);
      await key('Return');
      assert.equal(await isOpen(), true, `${name}: aircraft correction can reopen with the keyboard`);
      await evaluate("document.getElementById('aircraft-profile-correction-select').focus();");
      await key('Tab');
      assert.equal(await isOpen(), false, `${name}: tabbing out dismisses aircraft correction`);
      assert(await evaluate("return document.activeElement.id!=='aircraft-profile-correction-btn' && !document.activeElement.closest('#aircraft-profile-correction') && document.activeElement.getClientRects().length>0;"), `${name}: focus dismissal preserves the next keyboard destination`);
      await pointerActivate(trigger, touch);
      assert.equal(await isOpen(), true, `${name}: aircraft correction reopens after focus leaves`);
      const close = await evaluate("const el=document.getElementById('aircraft-profile-correction-close'),r=el.getBoundingClientRect(); return {label:el.getAttribute('aria-label')||el.textContent,width:r.width,height:r.height};");
      assert(close.label.trim().length > 0, `${name}: explicit correction close control has an accessible name`);
      if (touch) assert(close.width >= 44 && close.height >= 44, `${name}: correction close control has a touch target`);
      await pointerActivate('#aircraft-profile-correction-close', touch);
      assert.equal(await isOpen(), false, `${name}: explicit close dismisses aircraft correction`);
      const closeFocus = await evaluate('return {id:document.activeElement.id,html:document.activeElement.outerHTML.slice(0,250)};');
      assert.equal(closeFocus.id, 'aircraft-profile-correction-btn', `${name}: explicit close returns focus to Wrong aircraft: ${JSON.stringify(closeFocus)}`);
      await pointerActivate(trigger, touch);
      if (width <= 390) await capture(`${name}-aircraft-correction`);
      await pointerActivate('#aircraft-name', touch);
      assert.equal(await isOpen(), false, `${name}: ${touch ? 'tapping' : 'clicking'} outside dismisses aircraft correction`);
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:false });
    }
    async function checkRecordingPointer(name, touch) {
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true });
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'stopped'});
        workbenchTest.status.ingestMessage({type:'flightTime',elapsedHms:'00:18:25'}); await workbenchTest.nextTick();`);
      assert(await evaluate(`const timer=document.getElementById('flight-time'), group=timer.closest('.header-flight-time');
        return document.getElementById('start-recording-btn')?.getClientRects().length > 0
          && !document.getElementById('recording-indicator').getClientRects().length
          && timer.textContent === '00:18:25' && group.textContent.includes('Flight time')
          && group.title.includes('even when recording is off')
          && Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)<=innerWidth+1;`), `${name}: elapsed flight time is labelled independently of the stopped recorder and fits the header`);
      await capture(`${name}-recording-off-flight-time`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'recording',fileName:'telemetry.csv',sizeBytes:862208}); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return document.getElementById('recording-size').textContent;"), '842 KB', `${name}: active flight size is visible`);
      const before = await evaluate('return window.recordingEndRequested;');
      await pointerActivate('#recording-details-btn', touch);
      assert.equal(await evaluate("return document.getElementById('recording-details-btn').getAttribute('aria-expanded');"), 'true', `${name}: pointer opens recording details`);
      await win.webContents.capturePage();
      await wait(100);
      await pointerActivate('#end-flight-btn', touch);
      assert.equal(await evaluate('return window.recordingEndRequested;'), before + 1, `${name}: pointer invokes the manual recording action once`);
      assert.equal(await evaluate('return document.activeElement.id;'), 'end-flight-btn', `${name}: focus reaches the recording action without dismissing it`);
      await capture(`${name}-recording-action`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'recording',fileName:'telemetry.csv',sizeBytes:1363149}); await workbenchTest.nextTick();`);
      assert(await evaluate("return document.getElementById('recording-size').textContent==='1.3 MB' && document.getElementById('recording-details-btn').getAttribute('aria-expanded')==='true' && document.activeElement.id==='end-flight-btn';"), `${name}: byte updates preserve the open panel and keyboard focus`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'finalizing'}); await workbenchTest.nextTick();`);
      assert(await evaluate("const button=document.getElementById('end-flight-btn'); return button.disabled && button.textContent.includes('Saving flight');"), `${name}: saving disables the end-flight action with visible progress`);
      await pointerActivate('#end-flight-btn', touch);
      assert.equal(await evaluate('return window.recordingEndRequested;'), before + 1, `${name}: native input cannot send another request while saving`);
      await capture(`${name}-recording-saving`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'error',error:'Save failed'}); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return Boolean(document.getElementById('recording-size'));"), false, `${name}: failures replace the active counter`);
      await capture(`${name}-recording-failed`);
      assert.equal(await evaluate("return document.getElementById('end-flight-btn').disabled;"), false, `${name}: a failed save releases the finalizing guard`);
      await pointerActivate('#recording-details-btn', touch);
      assert.equal(await evaluate("return document.getElementById('recording-details-btn').getAttribute('aria-expanded');"), 'false', `${name}: clicking the trigger again dismisses recording details`);
      await pointerActivate('#recording-details-btn', touch);
      await win.webContents.capturePage(); await wait(100);
      await evaluate(`window.recordingDialogId=document.getElementById('recording-details-btn').getAttribute('aria-controls');
        workbenchTest.status.ingestMessage({type:'flightRecording',status:'stopped'}); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return Boolean(document.getElementById(recordingDialogId)?.getClientRects().length);"), false, `${name}: stopping recording closes its teleported details`);
      await evaluate("workbenchTest.shell.openNavigator(); await workbenchTest.nextTick();");
      await key('Escape');
      assert.equal(await evaluate('return workbenchTest.shell.navigatorOpen;'), false, `${name}: closed recording details do not intercept another dialog's Escape`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'recording',fileName:'QFA437.csv'}); await workbenchTest.nextTick();`);
      assert.equal(await evaluate("return document.getElementById('recording-details-btn').getAttribute('aria-expanded');"), 'false', `${name}: a new recording does not reopen stale details`);
      assert.equal(await evaluate("return Boolean(document.getElementById('recording-size'));"), false, `${name}: unknown size cannot reuse the previous flight's counter`);
      await pointerActivate('#recording-details-btn', touch);
      await win.webContents.capturePage(); await wait(100);
      await evaluate("window.recordingStatusBeforeDisconnect={...workbenchTest.status.$state}; workbenchTest.status.resetTelemetry('wsDisconnected'); await workbenchTest.nextTick();");
      assert.equal(await evaluate("return Boolean(document.getElementById(recordingDialogId)?.getClientRects().length);"), false, `${name}: disconnect also closes stale recording details`);
      await evaluate(`workbenchTest.status.ingestMessage({type:'simState',simconnectConnected:false});
        workbenchTest.status.ingestMessage({type:'phase',value:'CRUISE'}); await workbenchTest.nextTick();`);
      assert(await evaluate(`return !document.querySelector('#phase-badge, #phase-badge-mobile')
        && document.getElementById('menu-state-top').textContent.trim()==='SIM: OFFLINE';`), `${name}: an offline snapshot hides the last phase`);
      await evaluate("Object.assign(workbenchTest.status,recordingStatusBeforeDisconnect); await workbenchTest.nextTick();");
      await pointerActivate('#recording-details-btn', touch);
      await key('Escape');
      await pointerActivate('#recording-details-btn', touch);
      await pointerActivate('#recording-settings-btn', touch);
      assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && document.activeElement.id==='setting-recording-auto-start' && document.getElementById('recording-details-btn').getAttribute('aria-expanded')==='false';"), `${name}: recording settings link closes details and focuses the existing preference`);
      await pointerActivate('#recording-details-btn', touch);
      await pointerActivate('#recording-logbook-btn', touch);
      assert(await evaluate("return workbenchTest.tabs.activeTabId==='timeline' && document.activeElement.id==='timeline-flight-search';"), `${name}: Logbook link opens searchable flight history`);
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:false });
    }
    if (!process.env.FF_TOOLBAR_SETUP_ONLY) {
    await evaluate("window.recordingEndRequested=0; workbenchTest.status.bindHeaderActions({onStartRecordingManual:()=>false,onEndFlightManual:()=>{window.recordingEndRequested++;return true;}}); document.getElementById('recording-details-btn').focus();");
    await key('Return');
    const recordingOpened = await evaluate("return {expanded:document.getElementById('recording-details-btn').getAttribute('aria-expanded'),focus:document.activeElement.outerHTML.slice(0,300),dialog:document.getElementById(document.getElementById('recording-details-btn').getAttribute('aria-controls')).outerHTML.slice(0,300)};");
    assert(recordingOpened.expanded==='true' && recordingOpened.focus.includes('app-tooltip'), `Enter opens and focuses labelled recording details: ${JSON.stringify(recordingOpened)}`);
    await capture('desktop-recording-details');
    await key('Tab');
    const recordingTabFocus = await evaluate('return {id:document.activeElement.id,html:document.activeElement.outerHTML.slice(0,350),end:document.getElementById("end-flight-btn")?.getBoundingClientRect().toJSON()};');
    assert.equal(recordingTabFocus.id, 'end-flight-btn', `Tab reaches the manual recording action: ${JSON.stringify(recordingTabFocus)}`);
    await key('Return');
    assert.equal(await evaluate('return window.recordingEndRequested;'), 1, 'keyboard activation invokes the existing guarded recording action');
    await key('Escape');
    assert.equal(await evaluate('return document.activeElement.id;'), 'recording-details-btn', 'recording dismissal returns focus to its trigger');
    assert.equal(await evaluate("return Boolean(document.querySelector('[data-workspace-toggle], #workspace-welcome, #workspace-suggestion'));"), false, 'retired workspace UI is absent even with a saved Planning preference');
    assert(await evaluate("const a=document.querySelector('.sidebar-bottom .app-support-link'),r=a.getBoundingClientRect();return a.href==='https://www.flightfabric.com/support/' && a.textContent.includes('Buy me a coffee') && r.top>=0 && r.bottom<=innerHeight;"), 'desktop support action is visible and uses the stable first-party support URL');
    await evaluate("await workbenchTest.open('livemap'); document.getElementById('vue-main-root').focus();");
    for (const type of ['keyDown', 'keyUp']) {
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: '2', code: 'Digit2', windowsVirtualKeyCode: 50 });
    }
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'livemap', 'pressing 2 leaves the Map open');
    await evaluate("document.querySelector('.workspace-view-switch [aria-controls=tab-flight]').click(); await workbenchTest.nextTick();");
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'flight', 'the Flight view switch opens Overview');
    win.setContentSize(390,844); await win.webContents.capturePage(); await wait(180);
    assert(await evaluate("return document.querySelector('.mobile-tab[data-tab=livemap]').getAttribute('aria-current')==='page' && !document.querySelector('#mobile-more-btn.active');"), 'Overview belongs to the visible Flight navigation entry');
    await evaluate("document.querySelector('.workspace-view-switch [aria-controls=tab-livemap]').click(); await workbenchTest.nextTick();");
    assert(await evaluate("return document.querySelector('.mobile-tab[data-tab=livemap]').getAttribute('aria-current')==='page';"), 'switching Map/Overview does not change primary navigation ownership');
    await evaluate("document.getElementById('mobile-more-btn').click(); await workbenchTest.nextTick();");
    assert(await evaluate("const a=document.querySelector('.mobile-support-link'),r=a.getBoundingClientRect(),panel=a.closest('[role=dialog]').getBoundingClientRect();return a.href==='https://www.flightfabric.com/support/' && r.top>=panel.top && r.bottom<=innerHeight && r.height>=44;"), 'phone support action uses the stable first-party support URL and is visible at the top of More with a touch target');
    await evaluate("window.stopUxNavigation=workbenchTest.tabs.registerBeforeChangeGuard(()=>false); document.querySelector('#mobile-more-sheet [data-tab=settings]').click(); await workbenchTest.nextTick();");
    assert(await evaluate("return workbenchTest.tabs.moreSheetOpen && workbenchTest.tabs.activeTabId==='livemap';"), 'blocked More selection retains the open menu and current task');
    await evaluate("window.stopUxNavigation(); document.querySelector('#mobile-more-sheet [data-tab=settings]').click(); await workbenchTest.nextTick();");
    assert.equal(await evaluate('return document.activeElement.id;'), 'vue-main-root', 'successful More selection focuses the new workspace');
    await evaluate("document.getElementById('mobile-more-btn').click(); await workbenchTest.nextTick();");
    await key('Escape');
    assert.equal(await evaluate('return document.activeElement.id;'), 'mobile-more-btn', 'cancelling More returns focus to its launcher');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    for (const [name, width, height, touch] of SIZES) {
      reportPhase(`Layout: ${name}`);
      win.setContentSize(width, height);
      await evaluate(`workbenchTest.status.ingestMessage({type:'flightRecording',status:'recording',fileName:'telemetry.csv',sizeBytes:862208}); await workbenchTest.nextTick();`);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await wait(150);
      const nav = await evaluate("return {desktop:[...document.querySelectorAll('.desktop-tab[data-tab]')].map(el=>el.dataset.tab),mobile:[...document.querySelectorAll('.mobile-tab[data-tab]')].map(el=>el.dataset.tab),retired:Boolean(document.querySelector('[data-workspace-option], #workspace-welcome, #workspace-suggestion')),legacy:localStorage.getItem('ff_workspace_v1')};");
      assert.deepEqual(nav.desktop, ['autopilot', 'panel-studio', ...(PRESET_STUDIO_ENABLED ? ['preset-studio'] : []), 'livemap', 'dispatch', 'timeline', 'settings', 'system'], name + ': aircraft controls lead the fixed desktop order');
      assert.deepEqual(nav.mobile, ['livemap', 'autopilot', 'dispatch', 'timeline'], name + ': fixed mobile order');
      assert.equal(nav.retired, false);
      assert.equal(nav.legacy, 'planning', 'old settings remain harmless and untouched');
      if (width <= 760) await evaluate('workbenchTest.tabs.toggleMoreSheet(); await workbenchTest.nextTick();');
      const sourceAccess = await evaluate(`const link=document.getElementById(innerWidth > 760 ? 'footer-source-link' : 'mobile-source-link');
        link.focus(); const r=link.getBoundingClientRect(); return {href:link.href,focused:document.activeElement===link,
          visible:r.width>0 && r.height>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight};`);
      assert.equal(sourceAccess.href, 'https://github.com/yenbuilds/flight-fabric/releases');
      assert(sourceAccess.focused && sourceAccess.visible, `${name}: corresponding source is visible and keyboard reachable`);
      await capture(`${name}-source-access`);
      if (width <= 760) await evaluate('workbenchTest.tabs.closeMoreSheet(); await workbenchTest.nextTick();');
      for (const tab of ['livemap', 'flight', 'autopilot', 'dispatch', 'timeline', 'system', 'settings']) {
        await evaluate(`await workbenchTest.open(${JSON.stringify(tab)}); document.getElementById('vue-main-root').scrollTop = 0;`);
        await wait(170);
        if (tab === 'livemap') {
          await evaluate("document.getElementById('live-map-center-btn').click(); await workbenchTest.nextTick();");
          await win.webContents.capturePage(); await wait(350);
          for (let n=0;n<20;n++) {
            await win.webContents.capturePage();
            if (await evaluate("const marker=document.querySelector('#live-map .live-plane-icon'); if(!marker)return false; const r=marker.getBoundingClientRect(), map=document.getElementById('live-map').getBoundingClientRect(); return r.left>=map.left && r.right<=map.right && r.top>=map.top && r.bottom<=map.bottom;")) break;
            await wait(50);
          }
        }
        if (tab === 'timeline') {
          await evaluate('await workbenchTest.review();');
          await wait(170);
          if (width > 1100) await checkDesktopLogbookFit(name);
          if (name === 'desktop') {
            win.webContents.setZoomFactor(1.25);
            win.setContentSize(1376, 875);
            await win.webContents.capturePage();
            assert(await evaluate("return matchMedia('(1100px < width < 1101px)').matches;"), '125% zoom exercises a fractional Logbook width');
            await checkDesktopLogbookFit('125% zoom');
            win.webContents.setZoomFactor(1);
            win.setContentSize(width, height);
            await win.webContents.capturePage();
          }
        }
        const layout = await evaluate(`const rect = selector => { const el = document.querySelector(selector); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height }; };
          return { header: rect('#vue-header-root'), main: rect('#vue-main-root'), footer: rect('#vue-footer-root'),
            recording: rect('#recording-details-btn'), recordingSize: rect('#recording-size'), aircraft: rect('#aircraft-name'),
            sidebar: rect('.app-sidebar'), mobile: rect('.mobile-tab-bar'), map: rect('#live-map'), readings: rect('.live-map-readings'),
            routeLabel: rect('#dest-progress-label'), routeProgress: rect('#dest-progress-text'),
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > innerWidth + 1,
            selected: workbenchTest.tabs.activeTabId,
            takeoffUi: Boolean(document.querySelector('#vue-last-takeoff-root, #vue-takeoff-root, #logbook-takeoffs')),
            overflowing: [...document.querySelectorAll('#tab-${tab} *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0 && r.right>innerWidth+2 && !el.closest('.leaflet-pane, .leaflet-control-container, .flight-scene-surface');}).slice(0,8).map(el=>({tag:el.tagName,id:el.id,cls:el.className})),
            targets: [...document.querySelectorAll(innerWidth > 760 ? '.desktop-tab, #recording-details-btn' : '.mobile-tab, #recording-details-btn')].filter(el=>el.getClientRects().length).map(el=>({label:el.getAttribute('aria-label'),width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})),
          };`);
        checks.push({ name, tab, ...layout });
        assert.equal(layout.overflow, false, `${name}/${tab}: page has no horizontal overflow`);
        assert(layout.recording.x >= 0 && layout.recording.right <= width
          && layout.recordingSize.x >= layout.recording.x && layout.recordingSize.right <= layout.recording.right,
          `${name}/${tab}: the active size counter fits its header control`);
        assert(layout.aircraft.right <= layout.recording.x || layout.aircraft.bottom <= layout.recording.y,
          `${name}/${tab}: recording does not overlap aircraft identity`);
        assert.equal(layout.selected, tab, `${name}/${tab}: guarded navigation arrived`);
        assert(layout.header.bottom <= layout.main.y + 1, `${name}/${tab}: header does not overlap the working area`);
        if (width > 760) {
          for (const region of [layout.routeLabel, layout.routeProgress]) assert(region && region.x >= 0 && region.right <= width && region.bottom <= layout.header.bottom, `${name}/${tab}: route and runways fit the header`);
          assert(layout.routeLabel.right <= layout.routeProgress.x || layout.routeLabel.bottom <= layout.routeProgress.y, `${name}/${tab}: runways and distance remain readable without overlap`);
        } else {
          assert.equal(layout.routeLabel, null, `${name}/${tab}: route strip retains the compact phone header`);
          assert.equal(layout.routeProgress, null, `${name}/${tab}: route progress stays hidden with the phone strip`);
        }
        assert(layout.main.height >= 200, `${name}/${tab}: workspace remains usable`);
        if (width > 760) {
          assert(layout.sidebar?.height > height * 0.6, `${name}/${tab}: persistent sidebar`);
          assert.equal(layout.sidebar.width < 90, width <= 1280, `${name}/${tab}: default navigation adapts to compact windows`);
          assert.equal(await evaluate("return localStorage.getItem('ff_sidebar_collapsed_v1');"), null, 'automatic navigation sizing does not save a manual preference');
          assert(layout.main.bottom <= layout.footer.y + 1, `${name}/${tab}: status footer does not overlap content`);
        } else {
          assert.equal(layout.sidebar, null, `${name}/${tab}: phone uses bottom navigation`);
          assert(layout.mobile && layout.mobile.bottom <= height + 1, `${name}/${tab}: bottom navigation is reachable`);
        }
        if (touch) for (const target of layout.targets) assert(target.height >= 43 && target.width >= 43, `${name}: ${target.label} has a touch target`);
        if (tab === 'livemap') {
          assert(layout.map.height >= (width <= 390 ? 240 : 280), `${name}: map has useful vertical space`);
          assert(layout.map.width > layout.main.width * 0.8, `${name}: map fills available working width`);
          if (width <= 760) assert(layout.readings.bottom <= layout.mobile.y + 1, `${name}: default map readings stay above bottom navigation`);
          assert(await evaluate("return Boolean(document.querySelector('#live-map .leaflet-marker-icon'));"), `${name}: actual Leaflet aircraft marker rendered`);
          assert(await evaluate("const r=document.querySelector('#live-map .live-plane-icon').getBoundingClientRect(), map=document.getElementById('live-map').getBoundingClientRect(); return r.left>=map.left && r.right<=map.right && r.top>=map.top && r.bottom<=map.bottom;"), `${name}: centered aircraft is visible in the representative map capture`);
        }
        assert.equal(layout.takeoffUi, TAKEOFF_SCORING_ENABLED, `${name}/${tab}: takeoff panels follow the release gate even with populated history`);
        if (tab === 'flight' && TAKEOFF_SCORING_ENABLED) {
          const takeoff = await evaluate(`const warning=document.getElementById('data-last-takeoff-assessment');
            const confidence=document.getElementById('data-last-takeoff-confidence');
            const r=warning.getBoundingClientRect(); return {warning:warning.textContent,confidence:confidence.textContent,
              width:r.width,left:r.left,right:r.right,display:getComputedStyle(warning).display};`);
          assert.match(takeoff.warning, /Runway excursion/, `${name}: Overview retains the critical finding beside the measurements`);
          assert.match(takeoff.confidence, /Low confidence.*Telemetry gap/);
          assert(takeoff.width > 0 && takeoff.left >= 0 && takeoff.right <= width, `${name}: warning fits the summary`);
          assert.notEqual(takeoff.display, 'none');
          await evaluate(`document.getElementById('data-last-takeoff-card').scrollIntoView({block:'start'});`);
          await capture(`${name}-takeoff-summary`);
          if (name === 'desktop-wide') {
            await evaluate(`document.getElementById('data-open-takeoff-btn').click();
              workbenchTest.tabs.requestTabChange('livemap'); await workbenchTest.nextTick();`);
            await win.webContents.capturePage();
            await wait(70);
            const staleReport = await evaluate(`return {tab:workbenchTest.tabs.activeTabId,focus:document.activeElement?.id};`);
            assert.equal(staleReport.tab, 'livemap', 'a newer navigation wins over the pending takeoff report action');
            assert.notEqual(staleReport.focus, 'takeoff-card', 'a stale report action cannot move focus into the hidden debrief');
            await evaluate(`await workbenchTest.open('flight'); document.getElementById('data-last-takeoff-card').scrollIntoView({block:'start'});`);
          }
          const guardedScroll = await evaluate(`workbenchTest.stopTakeoffGuard=workbenchTest.tabs.registerBeforeChangeGuard((from,to)=>to!=='landing');
            return document.getElementById('vue-main-root').scrollTop;`);
          await pointerActivate('#data-open-takeoff-btn', touch);
          const blockedReport = await evaluate(`return {tab:workbenchTest.tabs.activeTabId,scroll:document.getElementById('vue-main-root').scrollTop};`);
          assert.equal(blockedReport.tab, 'flight', `${name}: Full Report honors the navigation guard`);
          assert.equal(blockedReport.scroll, guardedScroll, `${name}: blocked navigation does not scroll to the hidden report`);
          await evaluate(`workbenchTest.stopTakeoffGuard(); delete workbenchTest.stopTakeoffGuard;`);
          if (touch) await pointerActivate('#data-open-takeoff-btn', true);
          else {
            await evaluate(`document.getElementById('data-open-takeoff-btn').focus({preventScroll:true});`);
            await key('Return');
          }
          await wait(200);
          // Hidden Electron windows need a compositor frame to run the app's
          // deferred focus/scroll action, just as the visible window would.
          await win.webContents.capturePage();
          await wait(70);
          const report = await evaluate(`const card=document.getElementById('takeoff-card');
            const bounds=card.getBoundingClientRect(), main=document.getElementById('vue-main-root').getBoundingClientRect();
            return {tab:workbenchTest.tabs.activeTabId,text:card.textContent,visible:card.getClientRects().length>0,
              focus:document.activeElement?.id,top:bounds.top,viewportTop:Math.max(0,main.top),viewportBottom:Math.min(innerHeight,main.bottom),
              aircraftCopyWidth:card.querySelector('.landing-aircraft-hero__copy').getBoundingClientRect().width,
              overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1};`);
          assert.equal(report.tab, 'landing', `${name}: Full Report opens the debrief`);
          assert.equal(report.visible, true);
          assert.equal(report.focus, 'takeoff-card', `${name}: Full Report moves keyboard focus to the takeoff report`);
          assert(report.top >= report.viewportTop - 1 && report.top < report.viewportBottom - 40,
            `${name}: Full Report scrolls the takeoff heading into view without test assistance`);
          assert.equal(report.overflow, false, `${name}: takeoff report fits the viewport`);
          assert.match(report.text, /Runway excursion during the takeoff roll/);
          assert.equal(report.text.split('Runway excursion during the takeoff roll').length - 1, 1, 'the critical finding appears once');
          assert.match(report.text, /More runway remaining does not mean a better takeoff/);
          assert.match(report.text, /RECORDED/);
          assert.match(report.text, /Earlier liftoff: 8.0 deg\/s/);
          assert.match(report.text, /Brief ground contact not confirmed/);
          assert.match(report.text, /Measured at liftoff/);
          assert.doesNotMatch(report.text, /Steady rotation|Rapid rotation|Outstanding|Runway use grade|Major heading error|Stayed airborne/);
          if (width <= 390) assert(report.aircraftCopyWidth >= 180, `${name}: aircraft identity has readable width`);
          const hierarchy = await evaluate(`const findings=document.getElementById('takeoff-debrief-factors'), summary=document.getElementById('takeoff-summary-remaining');
            return {above:findings.getBoundingClientRect().bottom<=summary.getBoundingClientRect().top,
              collapsed:document.getElementById('takeoff-detailed-metrics-toggle-btn').getAttribute('aria-expanded')==='false',
              detailsHidden:document.getElementById('takeoff-detailed-metrics-content').getClientRects().length===0};`);
          assert(hierarchy.above && hierarchy.collapsed && hierarchy.detailsHidden, `${name}: findings lead, supplementary detail is collapsed`);
          await capture(`${name}-takeoff-report`);
          await evaluate(`document.getElementById('takeoff-detailed-metrics-toggle-btn').click(); await workbenchTest.nextTick();`);
          assert.equal(await evaluate("return document.getElementById('takeoff-detailed-metrics-content').getClientRects().length>0;"), true, 'supplementary observations can be expanded');
          await capture(`${name}-takeoff-details`);
          await evaluate(`document.getElementById('takeoff-detailed-metrics-toggle-btn').click(); await workbenchTest.nextTick();`);
          await evaluate(`await workbenchTest.open('flight'); document.getElementById('vue-main-root').scrollTop=0;`);
        }
        await capture(`${name}-${tab}`);
        if (tab === 'system' && ['desktop', 'phone', 'phone-narrow'].includes(name)) {
          await evaluate("document.getElementById('system-start-all-btn').parentElement.parentElement.scrollIntoView({block:'center'});");
          await capture(`${name}-system-services`);
          await evaluate("document.getElementById('system-history-index').scrollIntoView({block:'center'});");
          await capture(`${name}-system-history`);
          await evaluate("document.getElementById('vue-main-root').scrollTop=0;");
        }
        if (tab === 'timeline' && ['desktop', 'desktop-compact', 'phone', 'phone-narrow'].includes(name)) await checkReplayLayout(name, width);
      }
      // Long task content scrolls independently of primary navigation.
      const fixedNavigation = await evaluate(`const nav = document.querySelector(innerWidth > 760 ? '.app-sidebar' : '.mobile-tab-bar'); const before = nav.getBoundingClientRect().top;
        const main = document.getElementById('vue-main-root'); main.scrollTop = main.scrollHeight; await workbenchTest.nextTick();
        return {before,after:nav.getBoundingClientRect().top,scroll:main.scrollTop};`);
      assert.equal(fixedNavigation.before, fixedNavigation.after, `${name}: navigation stays in place while task content scrolls`);
      assert(fixedNavigation.scroll > 0, `${name}: settings has exercised real scrolling`);
      if (name === 'desktop' || width <= 390) {
        await checkAircraftCorrection(name, width, height, touch);
        await checkRecordingPointer(name, touch);
      }
    }
    if (process.env.FF_RECORDING_UX_ONLY === '1') {
      assert.deepEqual(errors, [], 'recording and shell views have no renderer errors');
      fs.writeFileSync(path.join(OUTPUT, 'recording-layout-results.json'), JSON.stringify(checks, null, 2));
      console.log(`Recording UX passed: ${checks.length} populated views across ${SIZES.length} layouts; active size, keyboard/touch actions, saving/failure, reconnect resets, Settings/Logbook links and aircraft correction. Screenshots: ${OUTPUT}`);
      app.exit(0);
      return;
    }
    // Scenario text and progressive disclosure must remain understandable on
    // a desktop and a narrow phone, not just for the critical fixture above.
    if (TAKEOFF_SCORING_ENABLED) {
      for (const width of [1440, 320]) {
        win.setContentSize(width, width === 320 ? 844 : 900);
        for (const scenario of ['normal', 'interrupted', 'settle-back', 'barometric', 'geometric']) {
          await evaluate(`const scenario=${JSON.stringify(scenario)};
            workbenchTest.takeoff.handleTakeoffMessage({ type:'takeoff', final:true, timestampMs:Date.now(),
              icao:'YSSY',runway:'16R',grade:'Recorded',score:null,assessment:scenario==='settle-back'?'caution':'normal',
              runwayUse:{remainingFt:3500,runwayLengthFt:8000,liftoffDistanceFt:4500,usedPct:56.25,verified:true},
              roll:{distanceFt:2000,durationS:25,durationBasis:'simulator',startSource:'standstill'},
              liftoff:{iasKts:146,gsKts:140,pitchDeg:9,flapsNotch:5},rotation:{rateDegS:2.8,maxPitchDeg:14},
              lateral:{liftoffOffsetFt:7,verified:true},
              screenHeight:{heightFt:35,reached:scenario!=='interrupted',heightSource:scenario==='geometric'?'plane':scenario==='barometric'?'baro':'radio',remainingFt:scenario==='interrupted'?null:2500,elapsedS:4},
              hopCount:scenario==='settle-back'?1:0,finalizeReason:scenario==='interrupted'?'telemetry_gap':'airborne',
              flags:scenario==='settle-back'?[{code:'settled_after_liftoff',severity:'caution',label:'Settled back after liftoff'}]:[] });
            await workbenchTest.open('landing'); await workbenchTest.nextTick();
            document.getElementById('takeoff-card').scrollIntoView({block:'start'});`);
          await win.webContents.capturePage(); await wait(70);
          const report = await evaluate(`const card=document.getElementById('takeoff-card'); return {text:card.textContent,
            overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1,
            collapsed:document.getElementById('takeoff-detailed-metrics-toggle-btn').getAttribute('aria-expanded')==='false'};`);
          assert.equal(report.overflow, false, `${scenario}/${width}: report fits`);
          assert.equal(report.collapsed, true, `${scenario}/${width}: observations start collapsed`);
          assert.doesNotMatch(report.text, /Stayed airborne|\bClean\b/);
          if (scenario === 'interrupted') assert.match(report.text, /Not observed[\s\S]*climb not fully recorded/);
          if (scenario === 'settle-back') assert.match(report.text, /Distance to final liftoff[\s\S]*Includes airborne intervals/);
          if (scenario === 'barometric') assert.match(report.text, /Height gained[\s\S]*height gained since liftoff/);
          if (scenario === 'geometric') assert.match(report.text, /Height gained[\s\S]*geometric height gained since liftoff/);
          if (scenario === 'normal') assert.match(report.text, /radio height/);
          await capture(`takeoff-${scenario}-${width}`);
          if (scenario === 'barometric' || scenario === 'geometric') {
            await evaluate("document.getElementById('takeoff-summary-screen').scrollIntoView({block:'center'});");
            await capture(`takeoff-${scenario}-metrics-${width}`);
            await evaluate("await workbenchTest.open('flight'); await workbenchTest.nextTick(); document.getElementById('data-last-takeoff-screen').scrollIntoView({block:'center'});");
            await win.webContents.capturePage(); await wait(70);
            const preview = await evaluate(`const detail=document.getElementById('data-last-takeoff-screen-detail');
              return {text:detail.textContent,visible:detail.getClientRects().length>0,
                overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)>innerWidth+1};`);
            assert.match(preview.text, scenario === 'geometric'
              ? /Runway left at 35 ft geometric height gained since liftoff/ : /Runway left at 35 ft height gained since liftoff/);
            assert.equal(preview.visible, true, `${width}: Overview qualifies the runway distance with its height reference`);
            assert.equal(preview.overflow, false, `${width}: Overview height reference wraps within the card`);
            await capture(`takeoff-${scenario}-overview-${width}`);
          }
        }
      }
    }
    // A manual preference takes priority over compact-window defaults, and the
    // replay must still be usable with the wider navigation beside it.
    win.setContentSize(1280, 720);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
    await evaluate("workbenchTest.shell.sidebarCollapsed=false; await workbenchTest.open('timeline'); await workbenchTest.review();");
    for (let n=0;n<20;n++) {
      await win.webContents.capturePage();
      if (await evaluate("return document.querySelector('.app-sidebar').getBoundingClientRect().width>170;")) break;
      await wait(50);
    }
    assert(await evaluate("return document.querySelector('.app-sidebar').getBoundingClientRect().width>170;"), 'manual expansion is honoured in a compact window');
    await checkReplayLayout('desktop-compact-expanded', 1280);
    win.setContentSize(1180, 720); await win.webContents.capturePage(); await wait(100);
    assert.equal(await evaluate('return workbenchTest.shell.sidebarCollapsed;'), false, 'resizing retains an explicit expanded navigation choice');
    assert.equal(await evaluate("return localStorage.getItem('ff_sidebar_collapsed_v1');"), 'no', 'explicit expansion persists synchronously');

    // A horizontal gesture belongs to the wide Navlog, including at either edge.
    // Send native touch input so browser scrolling and the global tab listener both run.
    win.setContentSize(390, 844); await wait(120);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await evaluate("await workbenchTest.open('dispatch'); document.getElementById('sb-navlog-section').open=true; await workbenchTest.nextTick(); document.querySelector('.simbrief-table-wrap').scrollIntoView({block:'center'});");
    await win.webContents.capturePage(); await wait(100);
    const navlogBounds = await evaluate("const table=document.querySelector('.simbrief-table-wrap'), r=table.getBoundingClientRect(), main=document.getElementById('vue-main-root').getBoundingClientRect(); return {left:r.left,right:r.right,y:(Math.max(r.top,main.top)+Math.min(r.bottom,main.bottom))/2,max:table.scrollWidth-table.clientWidth};");
    assert(navlogBounds.max > 80, 'phone Navlog contains columns beyond the viewport');
    async function swipeNavlog(direction) {
      const left=navlogBounds.left+28, right=navlogBounds.right-28;
      const start=direction==='left' ? right : left, finish=direction==='left' ? left : right;
      await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:start,y:navlogBounds.y}] });
      for(let step=1;step<=6;step++) {
        await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[{x:start+(finish-start)*step/6,y:navlogBounds.y}] });
        await wait(20);
      }
      await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
      await wait(150);
      assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'dispatch', `Navlog swipe ${direction} retains SimBrief`);
      return evaluate("return document.querySelector('.simbrief-table-wrap').scrollLeft;");
    }
    await evaluate("document.querySelector('.simbrief-table-wrap').scrollLeft=0;");
    const navlogAfterLeft=await swipeNavlog('left');
    assert(navlogAfterLeft>40, 'swiping the Navlog exposes later columns');
    assert((await swipeNavlog('right'))<navlogAfterLeft, 'reverse swipe returns toward earlier columns');
    await evaluate("document.querySelector('.simbrief-table-wrap').scrollLeft=0;");
    await swipeNavlog('right');
    await evaluate("const table=document.querySelector('.simbrief-table-wrap'); table.scrollLeft=table.scrollWidth;");
    await swipeNavlog('left');
    win.setContentSize(700, 390); await wait(120);
    await evaluate("await workbenchTest.open('livemap'); document.getElementById('vue-main-root').scrollTop=0;"); await wait(100);
    await evaluate("document.getElementById('live-map-center-btn').click(); await workbenchTest.nextTick();"); await win.webContents.capturePage(); await wait(350);
    const landscapeMap = await evaluate("const main=document.getElementById('vue-main-root').getBoundingClientRect(), nav=document.querySelector('.mobile-tab-bar').getBoundingClientRect(), map=document.getElementById('live-map').getBoundingClientRect(); return {mainBottom:main.bottom,navTop:nav.top,mapHeight:map.height,overflow:document.documentElement.scrollWidth>innerWidth+1};");
    assert.equal(landscapeMap.overflow, false, 'short landscape map has no horizontal page overflow');
    assert(landscapeMap.mainBottom <= landscapeMap.navTop + 1, 'short landscape reserves space for navigation outside the scrolling main');
    assert(landscapeMap.mapHeight >= 224, 'short landscape keeps a useful map canvas within the sequential scroll flow');
    await capture('phone-landscape-map');
    await evaluate("document.querySelector('.live-map-readings').scrollIntoView({block:'end'});");
    assert(await evaluate("const r=document.querySelector('.live-map-readings').getBoundingClientRect(), nav=document.querySelector('.mobile-tab-bar').getBoundingClientRect(), main=document.getElementById('vue-main-root').getBoundingClientRect(); return r.top>=main.top && r.bottom<=nav.top+1;"), 'short landscape map readings can be scrolled fully above navigation');
    await capture('phone-landscape-map-readings');
    win.setContentSize(390, 844); await wait(100);
    await evaluate("await workbenchTest.open('settings'); document.getElementById('mobile-more-btn').click(); await workbenchTest.nextTick();");
    assert(await evaluate("return workbenchTest.tabs.moreSheetOpen && Boolean(document.activeElement.closest('#mobile-more-sheet'));"), 'More navigation opens with focus inside its dialog');
    await capture('phone-more-navigation');
    win.setContentSize(1440, 900); await wait(150);
    const moreRecovery = await evaluate("await workbenchTest.nextTick(); const main=document.getElementById('vue-main-root'); main.scrollTop=0; main.scrollTop=main.scrollHeight; const event=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}); document.activeElement.dispatchEvent(event); return {open:workbenchTest.tabs.moreSheetOpen,overflow:getComputedStyle(main).overflowY,scroll:main.scrollTop,focusVisible:document.activeElement.getClientRects().length>0,focusTab:document.activeElement.dataset.tab,focusId:document.activeElement.id,tabPrevented:event.defaultPrevented};");
    assert.equal(moreRecovery.open, false, 'resizing to desktop dismisses the phone-only More dialog');
    assert(moreRecovery.overflow !== 'hidden' && moreRecovery.scroll > 0, 'resizing releases the main workspace scroll lock');
    assert(moreRecovery.focusVisible && (moreRecovery.focusTab === 'settings' || moreRecovery.focusId === 'vue-main-root'), `resizing restores useful visible desktop focus: ${JSON.stringify(moreRecovery)}`);
    assert.equal(moreRecovery.tabPrevented, false, 'dismissed mobile sheet does not retain its Tab trap');
    win.setContentSize(390, 844); await wait(100);
    await evaluate("await workbenchTest.open('dispatch'); document.getElementById('mobile-more-btn').click(); await workbenchTest.nextTick();");
    await evaluate("document.getElementById('sb-username-input').focus();");
    assert.equal(await evaluate('return document.activeElement.id;'), 'sb-username-input', 'visible input has focus before resizing');
    win.setContentSize(1440, 900); await wait(150);
    for (let n=0;n<25;n++) {
      await win.webContents.capturePage();
      if (!await evaluate('return workbenchTest.tabs.moreSheetOpen;')) break;
      await wait(50);
    }
    assert.equal(await evaluate('return document.activeElement.id;'), 'sb-username-input', 'breakpoint recovery preserves an already focused visible input');
    assert.equal(await evaluate('return workbenchTest.tabs.moreSheetOpen;'), false, 'input focus does not prevent mobile dialog cleanup');
    await evaluate("await workbenchTest.open('flight'); document.querySelector('.sidebar-collapse').click(); await workbenchTest.nextTick();");
    // Hidden Electron windows can defer layout when crossing the mobile breakpoint.
    // Wait for the actual rendered rail width, with a hard bound, before assessing it.
    for (let n=0;n<30;n++) {
      await win.webContents.capturePage();
      if (await evaluate("return document.querySelector('.app-sidebar').getBoundingClientRect().width < 90;")) break;
      await wait(50);
    }
    assert.equal(await evaluate("return localStorage.getItem('ff_sidebar_collapsed_v1');"), 'yes', 'sidebar collapse is saved per device');
    const collapsed = await evaluate("const style=getComputedStyle(document.querySelector('.app-workbench')); return {width:document.querySelector('.app-sidebar').getBoundingClientRect().width, viewport:innerWidth, classes:document.querySelector('.app-workbench').className, grid:style.gridTemplateColumns,variable:style.getPropertyValue('--sidebar-width')};");
    assert(collapsed.width < 90, `collapsed sidebar returns width to the task: ${JSON.stringify(collapsed)}`);
    await capture('desktop-navigation-collapsed');
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.reload(); });
    for (let n = 0; n < 180; n++) { if (await evaluate('return Boolean(window.workbenchTest);')) break; await wait(50); }
    assert.equal(await evaluate('return workbenchTest.shell.sidebarCollapsed;'), true, 'navigation collapse survives reload');
    await evaluate("document.querySelector('.sidebar-search').focus(); document.querySelector('.sidebar-search').click(); await workbenchTest.nextTick();");
    assert.equal(await evaluate('return document.activeElement.id;'), 'app-navigator-query', 'view search receives keyboard focus');
    await evaluate("const query = document.getElementById('app-navigator-query'); query.value='briefing'; query.dispatchEvent(new Event('input',{bubbles:true})); await workbenchTest.nextTick();");
    assert.equal(await evaluate("return document.querySelectorAll('.app-navigator-result').length;"), 1, 'task descriptions find a view');
    await capture('desktop-view-search');
    await evaluate("document.getElementById('app-navigator-query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})); await workbenchTest.nextTick();");
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'dispatch', 'search navigates through the guarded tab action');
    assert.equal(await evaluate('return document.activeElement.id;'), 'vue-main-root', 'search returns keyboard focus to the new workspace');
    await evaluate("await workbenchTest.open('livemap'); workbenchTest.flight.setFlightState('inMenu'); await workbenchTest.nextTick();");
    assert(await evaluate("return [...document.querySelectorAll('.live-map-readings dd')].slice(0,4).every(el => el.textContent.trim().startsWith('--'));"), 'muted telemetry does not present cached measurements as current');
    assert(await evaluate("return document.querySelector('.live-map-readings').textContent.includes('Simulator is in menus');"), 'muted map explains the unavailable readings');
    await capture('desktop-muted-map');
    }
    // Real shell + settings runtime, with only the installer IPC stubbed.
    // Discovery must work before the user has ever opened Settings.
    win.setContentSize(1440, 900);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    await win.loadURL(`${process.env.FF_WORKBENCH_TEST_URL}?toolbar=1`);
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (let n=0;n<180;n++) { if(await evaluate('return Boolean(window.workbenchTest?.toolbar.hasLoaded);')) break; await wait(50); }
    await evaluate("workbenchTest.shell.sidebarCollapsed=false; await workbenchTest.open('flight');");
    await capture('toolbar-setup-desktop');
    assert(await evaluate('return workbenchTest.toolbarFixture.reads > 0;'), 'toolbar status is checked at startup');
    const setupButton = '.app-sidebar .toolbar-setup-open';
    assert(await evaluate(`return Boolean(document.querySelector(${JSON.stringify(setupButton)}));`), 'sidebar advertises toolbar installation');
    async function settleToolbarNavigation() {
      // Hidden Electron windows can defer the frame used after tab scroll restoration.
      for (let n=0;n<30;n++) {
        await win.webContents.capturePage();
        if (await evaluate("return document.activeElement.id === 'settings-toolbar-panel';")) return;
        await wait(30);
      }
    }
    await evaluate('window.releaseToolbarGuard = workbenchTest.tabs.registerBeforeChangeGuard(() => false);');
    await pointerActivate(setupButton, false);
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'flight', 'setup link honours unsaved-edit guards');
    await evaluate('releaseToolbarGuard();');
    await pointerActivate(setupButton, false);
    await settleToolbarNavigation();
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-toolbar-panel', `setup link focuses the installation section: ${await evaluate('return document.activeElement.outerHTML.slice(0,300);')}`);
    assert(await evaluate("const r=document.getElementById('settings-toolbar-panel').getBoundingClientRect(), nav=document.querySelector('.settings-section-nav').getBoundingClientRect(); return r.top>=nav.bottom && r.top<nav.bottom+20;"), 'setup section is scrolled into view below Settings navigation');
    assert.deepEqual(await evaluate('return workbenchTest.toolbarFixture.writes;'), [], 'discovery does not install automatically');
    await capture('toolbar-setup-instructions');
    await pointerActivate('[data-toolbar-action="install"]', false);
    assert.equal(await evaluate('return workbenchTest.toolbar.setupTask;'), null, 'successful installation clears the task');
    assert(await evaluate("return document.getElementById('toolbar-panel-result').textContent.includes('Restart');"), 'installer retains restart guidance');
    await evaluate("workbenchTest.toolbarFixture.status='update_available'; await workbenchTest.toolbar.refresh(); await workbenchTest.open('flight');");
    await capture('toolbar-update-required');
    assert.match(await evaluate("return document.querySelector('.app-sidebar .toolbar-setup-task').innerText;"), /Toolbar update required/);
    assert.equal(await evaluate("return Boolean(document.querySelector('.app-sidebar .toolbar-setup-meta'));"), false, 'maintenance is never presented as optional');
    assert.equal(await evaluate('return workbenchTest.toolbarFixture.writes.length;'), 1, 'an update notice does not write any files');
    await evaluate('workbenchTest.shell.sidebarCollapsed=true;');
    await capture('toolbar-setup-collapsed');
    assert.match(await evaluate("return document.querySelector('.app-sidebar .toolbar-setup-open').getAttribute('aria-label');"), /Toolbar update required/, 'the collapsed control still announces the required update');
    await pointerActivate(setupButton, false);
    await settleToolbarNavigation();
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-toolbar-panel', 'collapsed rail retains the setup route');
    assert.equal(await evaluate("return document.querySelector('[data-toolbar-status]').textContent.trim();"), 'Update required');
    await pointerActivate('[data-toolbar-action="install"]', false);
    assert.equal(await evaluate('return workbenchTest.toolbar.setupTask;'), null, 'the warning clears after a manual update');
    assert.equal(await evaluate('return workbenchTest.toolbarFixture.writes.length;'), 2, 'the user selected Update once');
    await evaluate("workbenchTest.toolbarFixture.status='not_installed'; await workbenchTest.toolbar.refresh(); workbenchTest.shell.sidebarCollapsed=false;");
    await pointerActivate('.app-sidebar .toolbar-setup-meta button', false);
    assert.equal(await evaluate('return workbenchTest.toolbar.setupTask;'), null, 'Not now dismisses the optional suggestion');
    assert.equal(await evaluate("return document.activeElement.dataset.tab;"), 'settings', 'dismissal preserves useful keyboard focus');
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.reload(); });
    for (let n=0;n<180;n++) { if(await evaluate('return Boolean(window.workbenchTest?.toolbar.hasLoaded);')) break; await wait(50); }
    assert.equal(await evaluate('return workbenchTest.toolbar.setupTask;'), null, 'dismissal survives a new app session');
    await evaluate("workbenchTest.shell.openNavigator(); await workbenchTest.nextTick(); const q=document.getElementById('app-navigator-query'); q.value='toolbar'; q.dispatchEvent(new Event('input',{bubbles:true})); await workbenchTest.nextTick();");
    assert.equal(await evaluate("return document.querySelectorAll('.app-navigator-result').length;"), 1, 'dismissed setup remains searchable');
    await key('Return');
    await settleToolbarNavigation();
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-toolbar-panel', 'search focuses the same installation section');
    win.setContentSize(320, 700);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await evaluate("workbenchTest.toolbarFixture.status='update_available'; await workbenchTest.toolbar.refresh(); workbenchTest.shell.sidebarCollapsed=true; await workbenchTest.open('flight'); workbenchTest.tabs.toggleMoreSheet(); await workbenchTest.nextTick();");
    assert.equal(await evaluate("return document.querySelector('.mobile-toolbar-setup-task strong').innerText;"), 'Toolbar update required', 'a dismissed install suggestion does not hide an update');
    await capture('toolbar-setup-phone-more');
    assert(await evaluate("const el=document.querySelector('.mobile-toolbar-setup-task strong'),r=el.getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth;"), 'narrow More sheet shows the full task despite a collapsed desktop preference');
    await pointerActivate('.mobile-toolbar-setup-task .toolbar-setup-open', true);
    await settleToolbarNavigation();
    assert.equal(await evaluate('return workbenchTest.tabs.moreSheetOpen;'), false, 'phone setup closes More');
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-toolbar-panel', 'phone setup focuses the instructions');
    assert(await evaluate('return document.documentElement.scrollWidth <= innerWidth;'), 'setup does not overflow a narrow phone');
    await capture('toolbar-setup-phone-instructions');
    await evaluate(`
      const { toolbar } = workbenchTest;
      const folder = 'C:/FlightSimulator/TestData/Local/Packages/Microsoft.Limitless_8wekyb3d8bbwe/LocalCache/Packages/Community';
      const row = { ...toolbar.installs[0], communityFolder: folder, status: 'installed', secondaryUnavailable: true };
      toolbar.bindDesktopActions({
        getStatus: async () => ({ ok: true, installs: [row] }),
        install: async () => ({ ok: true, secondaryUnavailable: true, metadataBackups: [folder + '/.flightfabric-toolbar-backup-example'] }),
        uninstall: async () => ({ ok: false, code: 'cancelled' }),
      });
      await toolbar.install(row.installId);
      await workbenchTest.nextTick();
    `);
    for (const width of [320, 1440]) {
      win.setContentSize(width, width === 320 ? 700 : 900);
      await win.webContents.capturePage();
      assert(await evaluate(`const result=document.getElementById('toolbar-panel-result');
        return result.innerText.includes('backup-example') && result.innerText.includes('Community2024')
          && result.scrollWidth <= result.clientWidth && document.documentElement.scrollWidth <= innerWidth;`),
      `toolbar backup and skipped cleanup fit at ${width}px`);
    }
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    await evaluate(`
      const { toolbar } = workbenchTest;
      const row = { ...toolbar.installs[0], secondaryUnavailable: false, status: 'secondary_only',
        strayCopies: [{ owned: true, folder: 'D:/MSFS/Packages/Community2024' }] };
      window.toolbarRemovals = [];
      window.originalToolbarConfirm = window.confirm;
      window.confirm = () => true;
      toolbar.bindDesktopActions({
        getStatus: async () => ({ ok: true, installs: [row] }),
        install: async () => { throw new Error('Unexpected reinstall'); },
        uninstall: async id => {
          toolbarRemovals.push(id);
          row.status = 'not_installed';
          row.strayCopies = [];
          return { ok: true, removed: true };
        },
      });
    `);
    await pointerActivate('#toolbar-panel-refresh', false);
    assert.match(await evaluate("return document.querySelector('[data-toolbar-status]').textContent;"), /Community2024/);
    assert.equal(await evaluate("return Boolean(document.getElementById('toolbar-panel-result'));"), false, 'rechecking clears stale success feedback');
    await pointerActivate('[data-toolbar-action="uninstall"]', false);
    assert.deepEqual(await evaluate('window.confirm=originalToolbarConfirm; return toolbarRemovals;'), ['msfs2024-steam']);
    assert.equal(await evaluate("return Boolean(document.querySelector('[data-toolbar-action=\"uninstall\"]'));"), false, 'no removal offered after cleanup');
    assert.equal(await evaluate('return document.activeElement.id;'), 'toolbar-panel-refresh', 'removing the last copy preserves keyboard focus');
    await evaluate("workbenchTest.toolbar.bindDesktopActions(null); await workbenchTest.nextTick();");
    assert.equal(await evaluate("return document.querySelectorAll('.toolbar-setup-task').length;"), 0, 'desktop-only tasks disappear when installer access is unavailable');
    // Voice configuration has one permanent home. This fixture never accesses
    // audio, registers native shortcuts or sends real aircraft commands.
    win.setContentSize(1440, 900);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    await evaluate(`workbenchTest.shell.sidebarCollapsed=false; await workbenchTest.open('flight');
      window.voiceSetupCalls=[];
      const voice=workbenchTest.voice;
      voice.setupDismissed=false;
      voice.bindRuntime({
        begin:()=>{voiceSetupCalls.push(['begin']);return false;},
        setRecognitionEnabled:async enabled=>{voiceSetupCalls.push(['enabled',enabled]);voice.applyRuntimeInfo({available:true,enabled,pushToTalk:{accelerator:'',registered:false}});voice.setState(enabled?'ready':'disabled');return true;},
        beginShortcutRecording:async()=>{voice.shortcutRecording.active=true;return true;},
        endShortcutRecording:async()=>{voice.shortcutRecording.active=false;return true;},
        setShortcut:async shortcut=>{voiceSetupCalls.push(['shortcut',shortcut]);if(window.voiceSaveGate)await window.voiceSaveGate;voice.applyRuntimeInfo({available:true,enabled:true,shortcutRecording:voice.shortcutRecording,pushToTalk:{accelerator:shortcut,registered:true}});return true;},
        refreshInputDevices:async options=>{voiceSetupCalls.push(['microphones',options.requestAccess]);voice.setInputDevices([{deviceId:'test-mic',label:'Test microphone'}]);},
        setInputDevice:id=>{voiceSetupCalls.push(['microphone',id]);voice.selectedInputDeviceId=id;return true;},
        setSpokenReadbacks:enabled=>{voiceSetupCalls.push(['readbacks',enabled]);voice.spokenReadbacks=enabled;return true;},
      });
      voice.setBridgeAvailable(true);voice.applyRuntimeInfo({enabled:false});voice.setState('disabled');await workbenchTest.nextTick();`);
    const voiceSetup = '.app-sidebar [data-voice-setup-trigger]';
    await capture('voice-setup-desktop');
    await evaluate('window.releaseVoiceGuard=workbenchTest.tabs.registerBeforeChangeGuard(()=>false);');
    await pointerActivate(voiceSetup, false);
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'flight', 'setup obeys navigation guards');
    assert.equal(await evaluate('return workbenchTest.voice.panelOpen;'), false, 'a blocked setup link never opens another surface');
    await evaluate('releaseVoiceGuard();');
    await pointerActivate(voiceSetup, false);
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'settings', 'sidebar setup lands on Settings');
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-voice-control', 'setup focuses its exact section');
    assert.equal(await evaluate("return Boolean(document.querySelector('#aircraft-voice-control-modal'));"), false, 'Settings is edited directly, with no dialog');
    assert.deepEqual(await evaluate('return voiceSetupCalls;'), [], 'visiting Settings does not enable voice, capture audio or register a shortcut');
    assert.equal(await evaluate("return document.getElementById('voice-input-device').disabled;"), true, 'voice starts with explicit opt-in');
    await capture('voice-settings-desktop-off');
    await pointerActivate('[data-voice-recognition-toggle]', false);
    assert.equal(await evaluate('return workbenchTest.voice.runtime.enabled;'), true);
    await pointerActivate('[aria-controls=voice-microphone-options]', false);
    await pointerActivate('[data-voice-detect-microphones]', false);
    await evaluate("const mic=document.getElementById('voice-input-device');mic.value='test-mic';mic.dispatchEvent(new Event('change',{bubbles:true}));await workbenchTest.nextTick();");
    await evaluate("document.querySelector('label:has([data-voice-spoken-feedback])').scrollIntoView({block:'center'});");
    await pointerActivate('label:has([data-voice-spoken-feedback])', false);
    assert.equal(await evaluate('return workbenchTest.voice.selectedInputDeviceId;'), 'test-mic');
    assert.equal(await evaluate('return workbenchTest.voice.spokenReadbacks;'), false);
    await pointerActivate('[data-voice-input-choice="keyboard"]', false);
    await evaluate("document.getElementById('voice-ptt-shortcut').scrollIntoView({block:'center'});");
    await pointerActivate('#voice-ptt-shortcut', false);
    await evaluate("document.getElementById('voice-ptt-shortcut').dispatchEvent(new KeyboardEvent('keydown',{key:'F8',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));await workbenchTest.nextTick();");
    assert.equal(await evaluate('return workbenchTest.voice.runtime.shortcut;'), '', 'capturing a shortcut does not activate it');
    await evaluate("workbenchTest.voice.setState('listening');await workbenchTest.nextTick();");
    assert.equal(await evaluate("return document.querySelector('[data-voice-shortcut-save]').disabled;"), true, 'global PTT locks configuration');
    await evaluate("workbenchTest.voice.setState('ready');await workbenchTest.nextTick();");
    // Drafts remain mounted between pages; recorder/learning is stopped on leave.
    await evaluate("await workbenchTest.open('autopilot');");
    await pointerActivate('[data-aircraft-voice-control-trigger]', false);
    assert.equal(await evaluate("return document.querySelectorAll('#aircraft-voice-control-modal #voice-input-device, #aircraft-voice-control-modal [data-voice-shortcut-recorder]').length;"), 0, 'Aircraft has operational controls without a duplicate settings form');
    assert(await evaluate("return Boolean(document.querySelector('#aircraft-voice-control-modal [data-voice-push-to-talk]'));"));
    await capture('voice-aircraft-panel');
    await pointerActivate('[data-voice-settings-link]', false);
    assert(await evaluate("return workbenchTest.tabs.activeTabId==='settings' && !workbenchTest.voice.panelOpen && document.activeElement.id==='settings-voice-control';"), 'Aircraft links to the same Settings section');
    assert(await evaluate("return document.getElementById('voice-ptt-shortcut').getAttribute('aria-label').startsWith('Unsaved push to talk shortcut: Control+Shift+F8');"), 'navigation preserves an unsaved shortcut draft');
    await evaluate("document.querySelector('[data-voice-shortcut-save]').focus();");
    await key('Return');
    assert.equal(await evaluate('return workbenchTest.voice.runtime.shortcut;'), 'Control+Shift+F8');
    assert.equal(await evaluate('return document.activeElement.id;'), 'voice-ptt-shortcut', 'keyboard shortcut save leaves focus on its recorder after the Save button disappears');
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'settings', 'saving does not redirect');
    assert.equal(await evaluate("return document.querySelectorAll('[data-voice-setup-trigger]').length;"), 0, 'registered shortcut clears reminders');
    async function recordSavedShortcut(touch) {
      await evaluate("document.getElementById('voice-ptt-shortcut').scrollIntoView({block:'center'});");
      await pointerActivate('#voice-ptt-shortcut', touch);
      for (const type of ['keyDown', 'keyUp']) {
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
          type, key: 'F8', code: 'F8', windowsVirtualKeyCode: 119, modifiers: 10,
        });
      }
      await wait(70);
      assert.match(await evaluate("return document.getElementById('voice-ptt-shortcut-help').textContent;"), /already your saved shortcut.*No changes to save/, 'recording the saved combination explicitly acknowledges the keypress');
      assert.equal(await evaluate("return Boolean(document.querySelector('[data-voice-shortcut-save]'));"), false, 'an unchanged shortcut has no redundant save action');
      assert(await evaluate("const r=document.getElementById('voice-ptt-shortcut-help').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth;"), 'unchanged shortcut feedback fits the viewport');
    }
    await recordSavedShortcut(false);
    await capture('voice-shortcut-unchanged-desktop');
    await pointerActivate('#voice-ptt-shortcut', false);
    await evaluate("document.getElementById('voice-ptt-shortcut').dispatchEvent(new KeyboardEvent('keydown',{key:'F9',ctrlKey:true,bubbles:true,cancelable:true}));await workbenchTest.nextTick();document.querySelector('[data-voice-shortcut-cancel]').focus();");
    await key('Return');
    assert.equal(await evaluate('return document.activeElement.id;'), 'voice-ptt-shortcut', 'keyboard Cancel restores focus after removing the draft actions');
    assert.equal(await evaluate('return workbenchTest.voice.runtime.shortcut;'), 'Control+Shift+F8', 'Cancel retains the saved shortcut');
    await pointerActivate('#voice-ptt-shortcut', false);
    await evaluate("document.getElementById('voice-ptt-shortcut').dispatchEvent(new KeyboardEvent('keydown',{key:'F9',ctrlKey:true,bubbles:true,cancelable:true}));window.voiceSaveGate=new Promise(resolve=>{window.finishVoiceSave=resolve;});await workbenchTest.nextTick();document.querySelector('[data-voice-shortcut-save]').focus();");
    await key('Return');
    assert.equal(await evaluate("return document.querySelector('[data-voice-shortcut-cancel]').disabled;"), true, 'pending shortcut save cannot be cancelled');
    assert.equal(await evaluate("return document.getElementById('voice-input-device').disabled;"), true, 'shortcut setup keeps microphone selection locked through Save');
    await evaluate("document.querySelector('[data-voice-test-feedback]').focus();finishVoiceSave();await voiceSaveGate;delete window.voiceSaveGate;delete window.finishVoiceSave;await workbenchTest.nextTick();");
    assert.equal(await evaluate('return workbenchTest.voice.runtime.shortcut;'), 'Control+F9');
    assert(await evaluate("return document.activeElement.matches('[data-voice-test-feedback]');"), 'asynchronous shortcut save does not steal focus from another available control');
    await capture('voice-settings-desktop');
    // Opening setup while already editing app preferences must not discard them.
    await evaluate(`window.voiceOriginalRecordingAutoStart=workbenchTest.settingsEditor.recordingAutoStart;
      const field=document.getElementById('setting-recording-auto-start');field.checked=!voiceOriginalRecordingAutoStart;field.dispatchEvent(new Event('change',{bubbles:true}));await workbenchTest.nextTick();
      window.voiceOriginalConfirm=window.confirm;window.confirm=()=>false;`);
    await pointerActivate('.app-sidebar [data-tab="autopilot"]', false);
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'settings', 'leaving voice setup respects unsaved app preferences');
    await evaluate("workbenchTest.shell.openNavigator();await workbenchTest.nextTick();const query=document.getElementById('app-navigator-query');query.value='microphone';query.dispatchEvent(new Event('input',{bubbles:true}));await workbenchTest.nextTick();");
    await key('Return');
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-voice-control', 'search focuses voice configuration');
    assert(await evaluate('return workbenchTest.settingsForm.saveEnabled && workbenchTest.settingsEditor.recordingAutoStart!==voiceOriginalRecordingAutoStart;'), 'setup navigation within Settings preserves unsaved app preferences');
    await evaluate("window.confirm=voiceOriginalConfirm;const field=document.getElementById('setting-recording-auto-start');field.checked=voiceOriginalRecordingAutoStart;field.dispatchEvent(new Event('change',{bubbles:true}));await workbenchTest.nextTick();await workbenchTest.open('autopilot');");
    await pointerActivate('[data-aircraft-voice-control-trigger]', false);
    await pointerActivate('[data-voice-settings-link]', false);
    await pointerActivate('.app-sidebar [data-tab="autopilot"]', false);
    assert.equal(await evaluate('return workbenchTest.tabs.activeTabId;'), 'autopilot');
    // Optional setup can be dismissed; configured errors still surface.
    await evaluate("workbenchTest.voice.applyRuntimeInfo({available:true,enabled:true,pushToTalk:{accelerator:'',registered:false}});await workbenchTest.nextTick();");
    await pointerActivate('.app-sidebar [data-voice-setup-dismiss]', false);
    assert.equal(await evaluate('return workbenchTest.voice.setupReminder;'), null);
    assert.equal(await evaluate("return localStorage.getItem('ff_voice_setup_dismissed_v1');"), 'yes', 'optional dismissal is persisted');
    win.setContentSize(390, 844);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await evaluate("workbenchTest.voice.setupDismissed=false;document.getElementById('mobile-more-btn').click();await workbenchTest.nextTick();");
    await pointerActivate('#mobile-more-sheet [data-voice-setup-dismiss]', true);
    assert(await evaluate("return workbenchTest.tabs.moreSheetOpen && document.getElementById('mobile-more-sheet').contains(document.activeElement);"), 'dismissing a suggestion keeps focus inside the open More dialog');
    await key('Escape');
    win.setContentSize(1440, 900);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    await evaluate("workbenchTest.voice.applyRuntimeInfo({available:true,enabled:true,pushToTalk:{accelerator:'Control+Shift+F8',registered:false,error:'Already in use'}});workbenchTest.shell.sidebarCollapsed=true;await workbenchTest.nextTick();");
    await pointerActivate(voiceSetup, false);
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-voice-control', 'collapsed sidebar links to Settings');
    assert(await evaluate("return document.getElementById('settings-voice-control').textContent.includes('Already in use');"), 'registration failure appears beside configuration');
    for (const width of [390, 320]) {
      win.setContentSize(width, 844);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await evaluate("await workbenchTest.open('flight');document.getElementById('mobile-more-btn').click();await workbenchTest.nextTick();");
      await capture(`voice-setup-more-${width}`);
      await pointerActivate('#mobile-more-sheet [data-voice-setup-trigger]', true);
      assert(await evaluate("return !workbenchTest.tabs.moreSheetOpen && workbenchTest.tabs.activeTabId==='settings' && document.activeElement.id==='settings-voice-control';"), 'More closes and focuses the Settings section');
      assert.equal(await evaluate("return Boolean(document.getElementById('voice-first-command-card'));"), false, 'first-command guidance does not cover configuration');
      await capture(`voice-settings-${width}`);
      await recordSavedShortcut(true);
      assert(await evaluate("return workbenchTest.voice.shortcutRecording.active && !document.getElementById('settings-voice-control').textContent.includes('Saved shortcut unavailable:');"), 'an intentionally paused shortcut is not reported as an input failure');
      await capture(`voice-shortcut-unchanged-${width}`);
      await pointerActivate('[data-voice-shortcut-cancel]', true);
      assert(await evaluate("return !workbenchTest.voice.shortcutRecording.active && document.getElementById('settings-voice-control').textContent.includes('Saved shortcut unavailable: Already in use');"), 'leaving setup exposes any registration error that remains');
      await evaluate("document.getElementById('voice-input-device').scrollIntoView({block:'center'});");
      assert(await evaluate("const mic=document.getElementById('voice-input-device'),r=mic.getBoundingClientRect();return r.width>=200 && r.top>=0 && r.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth;"), 'microphone controls fit and remain reachable');
      await capture(`voice-settings-microphone-${width}`);
    }
    assert.deepEqual(await evaluate('return voiceSetupCalls;'), [['enabled',true],['microphones',true],['microphone','test-mic'],['readbacks',false],['shortcut','Control+Shift+F8'],['shortcut','Control+F9']], 'only explicit configuration actions reached the runtime; navigation never began voice capture');
    // Native controller setup uses a renderer-safe summary and explicit actions.
    await evaluate(`const voice=workbenchTest.voice; window.controllerActions=[];
      voice.runtime.controllerEnabled=true; voice.runtime.enabled=true; voice.runtime.shortcutRegistered=true;
      voice.runtime.controller={binding:null,state:'unbound',error:''};
      voice.bindRuntime({
        startControllerSetup:async()=>{controllerActions.push('start');voice.controllerSetup={active:true,phase:'listening',held:false,selection:null,message:'Press and release your button.'};return true;},
        cancelControllerSetup:async()=>{controllerActions.push('cancel');voice.controllerSetup={active:false,phase:'idle'};return true;},
        saveControllerButton:async()=>{controllerActions.push('save');voice.runtime.controller={binding:voice.controllerSetup.selection,state:'ready',error:''};voice.controllerSetup={active:false,phase:'idle'};return true;},
        clearControllerButton:async()=>{controllerActions.push('clear');voice.runtime.controller={binding:null,state:'unbound',error:''};return true;}});
      await workbenchTest.open('settings'); await workbenchTest.nextTick();`);
    for (const width of [1440, 390, 320]) {
      win.setContentSize(width, width === 1440 ? 900 : 760);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:width!==1440,maxTouchPoints:5});
      await evaluate("document.querySelector('[data-voice-ptt-settings]').scrollIntoView({block:'center'});");
      assert(await evaluate("const group=document.querySelector('[data-voice-ptt-settings]');return group.contains(document.getElementById('voice-ptt-shortcut')) && group.contains(document.querySelector('[data-voice-controller-choose]')) && Boolean(group.compareDocumentPosition(document.querySelector('[data-voice-test]')) & Node.DOCUMENT_POSITION_PRECEDING);"), 'microphone check comes before the input choices');
      await pointerActivate('[data-voice-input-choice="controller"]', width!==1440);
      assert(await evaluate("return !document.querySelector('[aria-labelledby=voice-keyboard-title]').getClientRects().length && document.querySelector('[data-voice-controller-settings]').getClientRects().length>0 && document.documentElement.scrollWidth<=innerWidth;"), 'the selected input method is shown without overflow');
      await capture(`voice-controller-options-${width}`);
      await evaluate("document.querySelector('[data-voice-controller-choose]').scrollIntoView({block:'center'});");
      await pointerActivate('[data-voice-controller-choose]', width!==1440);
      assert(await evaluate("return document.querySelector('[data-voice-controller-save]').disabled && document.getElementById('voice-ptt-shortcut').disabled && document.querySelector('[data-voice-test-start]').disabled;"), 'setup requires release and pauses other voice editors/tests');
      await evaluate("Object.assign(workbenchTest.voice.controllerSetup,{message:'Release the button, then press and release it again.'});await workbenchTest.nextTick();document.querySelector('[data-voice-controller-settings]').scrollIntoView({block:'center'});");
      await capture(`controller-button-first-press-${width}`);
      await evaluate("Object.assign(workbenchTest.voice.controllerSetup,{phase:'held',held:true,selection:{label:'T.16000M',button:400},message:'Release the button.'});await workbenchTest.nextTick();document.querySelector('[data-voice-controller-choose]').focus();");
      assert(await evaluate("return document.querySelector('[data-voice-controller-save]').disabled;"), 'a held button cannot be saved');
      await evaluate("Object.assign(workbenchTest.voice.controllerSetup,{phase:'ready',held:false,message:'Button released. You can hold it again to test, or save it.'});await workbenchTest.nextTick();document.querySelector('[data-voice-controller-settings]').scrollIntoView({block:'center'});");
      assert(await evaluate("return !document.querySelector('[data-voice-controller-save]').disabled && document.documentElement.scrollWidth<=innerWidth;"), 'released button can be saved without horizontal overflow');
      assert(await evaluate("return document.querySelector('[data-voice-controller-save]').classList.contains('ff-button-primary') && document.activeElement.matches('[data-voice-controller-save]');"), 'release highlights Save and moves chooser focus to the next action');
      assert(await evaluate("return document.querySelector('[data-voice-controller-save]').parentElement.firstElementChild.matches('[data-voice-controller-save]');"), 'Save comes first in visual and keyboard order');
      assert(await evaluate("return document.querySelector('[data-voice-controller-test]').textContent.includes('T.16000M');"), 'friendly controller name appears in setup');
      await evaluate("document.querySelector('[data-voice-controller-cancel]').focus();Object.assign(workbenchTest.voice.controllerSetup,{phase:'held',held:true});await workbenchTest.nextTick();Object.assign(workbenchTest.voice.controllerSetup,{phase:'ready',held:false});await workbenchTest.nextTick();");
      assert(await evaluate("return document.activeElement.matches('[data-voice-controller-cancel]');"), 'retesting never steals focus from another chosen action');
      await win.webContents.capturePage();
      await evaluate("const save=document.querySelector('[data-voice-controller-save]');save.getAnimations().forEach(animation=>animation.finish());");
      assert(await evaluate("const save=document.querySelector('[data-voice-controller-save]');return !save.disabled && getComputedStyle(save).opacity==='1';"), 'Save remains enabled and fully visible after retesting');
      await capture(`controller-button-setup-${width}`);
      await pointerActivate('[data-voice-controller-save]', width!==1440);
      assert(await evaluate("return document.querySelector('[data-voice-controller-saved]').textContent.includes('400') && document.activeElement.matches('[data-voice-controller-choose]');"), 'save persists the summary and restores usable focus');
      await evaluate("workbenchTest.voice.runtime.controller.state='waiting';await workbenchTest.nextTick();document.querySelector('[data-voice-controller-settings]').scrollIntoView({block:'center'});");
      await capture(`controller-button-first-use-${width}`);
      await evaluate("workbenchTest.voice.runtime.controller.state='disconnected';await workbenchTest.nextTick();");
      assert(await evaluate("return document.querySelector('[data-voice-controller-status]').textContent.includes('disconnected');"), 'device availability stays next to the binding');
      await pointerActivate('[data-voice-controller-choose]', width!==1440);
      await evaluate("await workbenchTest.open('autopilot');await workbenchTest.nextTick();");
      assert(await evaluate("return !workbenchTest.voice.controllerSetup.active;"), 'navigation cancels input learning');
      await evaluate("await workbenchTest.open('settings');await workbenchTest.nextTick();document.querySelector('[data-voice-controller-clear]').scrollIntoView({block:'center'});");
      await pointerActivate('[data-voice-controller-clear]', width!==1440);
      assert(await evaluate("return !workbenchTest.voice.runtime.controller.binding;"), 'remove retains keyboard configuration');
    }
    assert.deepEqual(await evaluate('return controllerActions;'), Array(3).fill(['start','save','start','cancel','clear']).flat(), 'only explicit controller setup actions reach the runtime');
    await evaluate(`window.pendingControllerActions=[];
      workbenchTest.voice.bindRuntime({
        startControllerSetup:()=>{pendingControllerActions.push('start');return new Promise(resolve=>{window.completeControllerStart=resolve;});},
        cancelControllerSetup:async()=>{pendingControllerActions.push('cancel');return true;}});
      document.querySelector('[data-voice-controller-choose]').click();
      await workbenchTest.open('autopilot');await workbenchTest.nextTick();`);
    assert.deepEqual(await evaluate('return pendingControllerActions;'), ['start','cancel'], 'leaving during setup startup cancels before the runtime replies');
    await evaluate("completeControllerStart(false);await workbenchTest.nextTick();await workbenchTest.open('settings');await workbenchTest.nextTick();");
    assert(await evaluate("return !document.querySelector('[data-voice-controller-settings] [role=alert]');"), 'abandoned setup does not leave a false failure notice');
    await evaluate("workbenchTest.voice.runtime.controllerEnabled=false;await workbenchTest.nextTick();");
    // Exercise the real test controller/UI with microphone and recognition I/O
    // substituted. A disconnected simulator must not block setup diagnostics.
    await evaluate(`const {createVoiceControlController}=await import('/frontend/src/voice/voice-controller.js');
      const voice=workbenchTest.voice;
      window.voiceTestIo={open:false,cancelled:0,speech:[],audio:0,sends:0,
        controls:{availability:{enabled:false},aircraftCommandCatalogue:{commands:{}}}};
      window.voiceTestController=createVoiceControlController({voiceStore:voice,globalRef:{},
        aircraftControlsStore:voiceTestIo.controls,aircraftControl:{sendCommand:()=>voiceTestIo.sends++},
        api:{getRuntimeInfo:async()=>({enabled:true,available:true,pushToTalk:{accelerator:'Control+Alt+Space',registered:true}}),
          onRecognitionEvent:listener=>{voiceTestIo.recognize=listener;return ()=>{};},onPushToTalk:()=>()=>{},onRuntimeState:()=>()=>{},
          startRecognition:async()=>({sessionId:'ui-test'}),sendAudio:()=>voiceTestIo.audio++,
          finishRecognition:async()=>{await voiceTestIo.recognize({type:'final',sessionId:'ui-test',text:voiceTestIo.text});return {finishing:true};},
          cancelRecognition:async()=>{voiceTestIo.cancelled++;},
          speakReadback:async text=>{voiceTestIo.speech.push(text);return {started:true};}},
        createCapture:callbacks=>({start:async()=>{voiceTestIo.open=true;window.voiceTestChunk=callbacks.onChunk;return {deviceLabel:'Test microphone'};},stop:async()=>{voiceTestIo.open=false;},cancel:async()=>{voiceTestIo.open=false;}})});
      await voiceTestController.initialize();
      voice.setSpokenReadbacks(false);`);
    for (const width of [1440, 320]) {
      win.setContentSize(width, 900);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: width === 320, maxTouchPoints: 5 });
      assert(await evaluate("return document.querySelector('[data-voice-spoken-feedback]').closest('label').checkVisibility() && document.querySelector('[data-voice-test-feedback]').checkVisibility();"), `spoken feedback controls are visible without expanding another section at ${width}px`);
      await evaluate(`voiceTestIo.text='set heading two seven zero';
        voiceTestIo.controls.aircraftCommandCatalogue={commands:{}};
        voiceTestIo.controls.availability.enabled=false;
        voiceTestController.handleAircraftContextChange();
        document.querySelector('[data-voice-test-start]').scrollIntoView({block:'center'});`);
      await pointerActivate('[data-voice-test-start]', width === 320);
      if (width === 1440) assert(await evaluate("return document.activeElement.matches('[data-voice-test-cancel]');"), 'starting a test moves focus from the disabled Start button to Cancel');
      await evaluate("voiceTestChunk({sampleRate:16000,samples:new Float32Array([0.1,-0.1]),sequence:0});document.querySelector('[data-voice-test]').scrollIntoView({block:'center'});await workbenchTest.nextTick();");
      assert(await evaluate("return voiceTestIo.open && document.getElementById('voice-input-device').disabled && document.querySelector('[data-voice-test-start]').disabled && document.getElementById('voice-test-level').value>0;"), 'testing locks microphone changes and reports input level without MSFS');
      await capture(`voice-test-listening-${width}`);
      await pointerActivate('[data-voice-test-finish]', width === 320);
      assert(await evaluate("return !voiceTestIo.open && workbenchTest.voice.voiceTest.recognized && document.querySelector('[data-voice-test-transcript]').textContent.includes('set heading two seven zero') && Boolean(document.querySelector('[data-voice-test-play]'));"), 'test reports recognized speech, closes input and offers playback');
      if (width === 1440) assert(await evaluate("return document.activeElement.matches('[data-voice-test-start]');"), 'finishing a test keeps keyboard focus on Test again');
      assert(await evaluate('return document.documentElement.scrollWidth<=innerWidth;'), 'test fits the viewport');
      await capture(`voice-test-result-${width}`);
      await evaluate(`const altitude={id:'flightGuidance.altitude.set',label:'Selected altitude',
          input:{kind:'number',min:0,max:50000,step:100,units:'feet'},speech:{patterns:['set altitude {value}']}};
        voiceTestIo.text='SET ALTITUDE FLIGHT LEVEL TWO FIVE ZERO';
        voiceTestIo.controls.aircraftCommandCatalogue={profileKey:'test',profileRevision:1,configurationId:'test',commands:{[altitude.id]:altitude}};
        voiceTestIo.controls.availability.enabled=true;
        voiceTestController.handleAircraftContextChange();`);
      await pointerActivate('[data-voice-test-start]', width === 320);
      await evaluate("voiceTestChunk({sampleRate:16000,samples:new Float32Array([0.1,-0.1]),sequence:0});");
      await pointerActivate('[data-voice-test-finish]', width === 320);
      assert(await evaluate(`return !voiceTestIo.open && !voiceTestIo.sends && !voiceTestIo.speech.length
        && document.querySelector('[data-voice-test-command]')?.textContent.includes('Selected altitude: 25,000 ft')
        && document.querySelector('[data-voice-test-transcript]').textContent.includes(voiceTestIo.text)
        && document.querySelector('[data-voice-test-status]').textContent.includes('No command was sent.')
        && !document.querySelector('[data-voice-microphone-passed]') && document.documentElement.scrollWidth<=innerWidth;`),
      'Settings previews the actual target beside the transcript without sending or claiming the heading sample passed');
      await evaluate("document.querySelector('[data-voice-test]').scrollIntoView({block:'center'});");
      await capture(`voice-test-command-${width}`);
      await pointerActivate('[data-voice-input-choice="screen"]', width===320);
      await pointerActivate('[data-voice-button-check]', width===320);
      assert(await evaluate("return workbenchTest.voice.buttonTest.phase==='waiting' && !voiceTestIo.open && document.activeElement.matches('[data-voice-button-practice]');"), 'button practice is silent and focuses its next action');
      if (width===320) await pointerActivate('[data-voice-button-practice]', true);
      else await key('Space');
      assert(await evaluate("return workbenchTest.voice.buttonTest.phase==='complete' && !voiceTestIo.open && document.activeElement.matches('[data-voice-button-check]');"), 'real press/release completes practice without a microphone and restores focus');
      await capture(`voice-button-checked-${width}`);

      await pointerActivate('[data-voice-test-start]', width === 320);
      await evaluate("await workbenchTest.open('flight');await workbenchTest.nextTick();");
      assert(await evaluate("return !voiceTestIo.open && workbenchTest.voice.voiceTest.phase==='idle' && !workbenchTest.voice.voiceTest.playbackAvailable;"), 'leaving Settings stops the microphone and clears test audio');
      await evaluate("await workbenchTest.open('settings');await workbenchTest.nextTick();");
    }
    await pointerActivate('[data-voice-test-feedback]', true);
    assert.deepEqual(await evaluate('return voiceTestIo.speech;'), ['Spoken feedback is working.']);
    assert.equal(await evaluate('return workbenchTest.voice.spokenReadbacks;'), false, 'testing output preserves the saved spoken feedback preference');
    await evaluate('await voiceTestController.dispose();');
    await evaluate('workbenchTest.voice.setBridgeAvailable(false);workbenchTest.voice.bindRuntime(null);await workbenchTest.nextTick();');
    assert.equal(await evaluate("return document.querySelectorAll('[data-voice-setup-trigger], #settings-voice-control').length;"), 0, 'remote browsers do not offer local microphone configuration');
    console.log('Voice settings passed: canonical Settings editor, guarded sidebar/search/Aircraft navigation, live settings actions, unsaved drafts, registration, dismissal and 390/320px More.');
    reportPhase('Voice settings complete');

    if (process.env.FF_TOOLBAR_SETUP_ONLY) {
      assert.deepEqual(errors, [], 'no browser runtime or asset errors');
      console.log(`Toolbar setup passed: startup discovery, guarded navigation, install completion, collapsed rail, dismissal persistence, view search and narrow phone guidance. Screenshots: ${OUTPUT}`);
      app.exit(0);
      return;
    }
    const remoteCases = [
      ['remote-viewer', 'read-only', 'not-requested', false], ['remote-paired', 'aircraft-control', 'accepted', false],
      ['remote-expired', 'read-only', 'expired', false], ['remote-disconnected', 'read-only', 'expired', true],
    ];
    for (const [name, scope, pairing, disconnected] of remoteCases) {
      reportPhase(`Remote state: ${name}`);
      win.setContentSize(390, 844);
      await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const origin = new URL(process.env.FF_WORKBENCH_TEST_URL).origin;
      await win.loadURL(`${origin}/remote?scope=${scope}&pairing=${pairing}&disconnected=${disconnected ? '1' : '0'}`);
      for (let n=0;n<180;n++) { if(await evaluate('return Boolean(window.workbenchTest);')) break; await wait(50); }
      await evaluate("await workbenchTest.open('livemap');"); await wait(150);
      if (!disconnected) { await evaluate("document.getElementById('live-map-center-btn').click(); await workbenchTest.nextTick();"); await win.webContents.capturePage(); await wait(350); }
      assert.equal(await evaluate('return workbenchTest.profiles.authorizationScope;'), scope, `${name}: acknowledged scope`);
      assert.equal(await evaluate("return Boolean(document.querySelector('#live-map-route-inputs, #aircraft-profile-correction, #start-recording-btn, #end-flight-btn'));"), false, `${name}: desktop writes are not offered`);
      if (disconnected) {
        assert.equal(await evaluate('return workbenchTest.controls.availability.enabled;'), false, 'disconnected aircraft controls are unavailable');
        assert(await evaluate("return [...document.querySelectorAll('.live-map-readings dd')].slice(0,4).every(el => el.textContent.trim().startsWith('--'));"), 'disconnected map readings are clearly unavailable');
        assert(await evaluate("return document.querySelector('.live-map-readings').textContent.includes('Waiting for a connection');"), 'disconnected map states why telemetry is unavailable');
        assert.equal(await evaluate("return document.getElementById('device-pairing-request-btn').disabled;"), true, 'pairing waits for reconnection');
      } else if (scope === 'aircraft-control') {
        assert.equal(await evaluate('return workbenchTest.controls.availability.enabled;'), true, 'paired aircraft controls retain their existing permission');
      } else assert.equal(await evaluate('return workbenchTest.controls.availability.enabled;'), false, 'viewer cannot write aircraft controls');
      await capture(`${name}-flight`);
      await evaluate("await workbenchTest.open('timeline');"); await wait(100);
      assert.equal(await evaluate("return getComputedStyle(document.querySelector('.timeline-split')).display;"), 'none', `${name}: history is restricted`);
      await capture(`${name}-history`);
      await evaluate("await workbenchTest.open('settings');"); await wait(100);
      const usableSettings = await evaluate("return [...document.querySelectorAll('#settings-form input, #settings-form select, #settings-save-btn')].filter(el=>el.getClientRects().length && !el.disabled).map(el=>el.id);");
      assert.deepEqual(usableSettings, [], `${name}: unsupported settings mutation is not presented as usable`);
      assert.equal(await evaluate("return Boolean(document.querySelector('#settings-workspace, #setting-workspace'));"), false, 'remote devices have no retired workspace selector');
      assert(await evaluate("return Boolean(document.getElementById('settings-pc-managed-note'));"), `${name}: desktop settings explain where to manage them`);
      await evaluate("document.getElementById('settings-pc-managed-note').scrollIntoView({block:'end'});");
      await capture(`${name}-settings`);
      await evaluate("await workbenchTest.open('system'); document.getElementById('system-refresh-btn').click(); await workbenchTest.nextTick();");
      assert.equal(await evaluate("return Boolean(document.querySelector('#system-history-index, #system-start-all-btn, #system-device-pairing-requests'));"), false, `${name}: PC administration is not offered`);
      assert.deepEqual(await evaluate("return workbenchTest.sent.filter(message=>['requestHistoryIndexStatus','requestDevicePairingRequests','requestAppSettings'].includes(message.type));"), [], `${name}: remote view makes no privileged administration requests`);
      await capture(`${name}-phone-setup`);
    }
    // A real connection starts without authorization, then can grant or revoke it.
    // Keep the mounted fields and runtime bindings across this transition.
    win.setContentSize(1440, 900);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
    await win.loadURL(`${new URL(process.env.FF_WORKBENCH_TEST_URL).origin}/remote?scope=unknown`);
    for (let n=0;n<180;n++) { if(await evaluate('return Boolean(window.workbenchTest);')) break; await wait(50); }
    await evaluate("await workbenchTest.open('settings'); window.originalSettingsField=document.getElementById('setting-recording-auto-start');");
    assert(await evaluate("return originalSettingsField.matches(':disabled') && !document.getElementById('settings-form').getClientRects().length;"), 'unknown authorization starts with desktop settings unavailable');
    await evaluate("await workbenchTest.authorize('full-control');"); await wait(80);
    assert(await evaluate("return originalSettingsField===document.getElementById('setting-recording-auto-start') && !originalSettingsField.matches(':disabled') && originalSettingsField.getClientRects().length > 0 && originalSettingsField.checked;"), 'acknowledged full control reveals the same bound settings fields with the received settings');
    await capture('authorization-granted-settings');
    await evaluate("await workbenchTest.open('system'); document.getElementById('system-refresh-btn').click(); await workbenchTest.nextTick();");
    assert(await evaluate("return Boolean(document.getElementById('system-history-index'));"), 'full control restores PC history maintenance');
    assert(await evaluate("return workbenchTest.sent.some(message=>message.type==='requestHistoryIndexStatus');"), 'full control requests available administration data');
    await evaluate("await workbenchTest.authorize('read-only','expired'); workbenchTest.sent.length=0; document.getElementById('system-refresh-btn').click(); await workbenchTest.nextTick();");
    await wait(2600);
    assert.deepEqual(await evaluate("return workbenchTest.sent.filter(message=>['requestHistoryIndexStatus','requestDevicePairingRequests','requestAppSettings'].includes(message.type));"), [], 'revocation stops manual and interval administration requests');
    assert.equal(await evaluate("return Boolean(document.getElementById('system-history-index'));"), false, 'revocation removes history maintenance');
    await evaluate("await workbenchTest.open('settings'); document.getElementById('settings-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await workbenchTest.nextTick();");
    assert(await evaluate("return originalSettingsField===document.getElementById('setting-recording-auto-start') && originalSettingsField.matches(':disabled') && !originalSettingsField.getClientRects().length;"), 'revocation disables and hides the retained settings bindings');
    assert.equal(await evaluate("return workbenchTest.sent.some(message=>message.type==='saveAppSettings');"), false, 'revoked settings submit cannot send a save request');
    await capture('authorization-revoked-settings');
    reportPhase('Desktop authorization recovery');
    await checkSimbriefMapRoute();
    await checkSimulatorSwitch();
    await checkDesktopAuthorizationRecovery();
    reportPhase('Voice settings');
    await checkReadbackVoiceSettings();
    reportPhase('Voice restart guidance');
    await checkVoiceRestartHint();
    reportPhase('Settings navigation');
    await checkSettingsNavigation();
    assert.deepEqual(errors, [], 'no browser runtime or asset errors');
    reportPhase('Voice navigation');
    await checkPanelStudio();
    await checkPresetStudio();
    await checkAircraftWaiting();
    await checkVoiceNavigation();
    await checkPhoneSetup();
    assert.deepEqual(errors, [], 'voice navigation has no browser errors');
    reportPhase('All checks complete');
    fs.writeFileSync(path.join(OUTPUT, 'layout-results.json'), JSON.stringify(checks, null, 2));
    console.log(`App workbench passed: ${checks.length} populated views across ${SIZES.length} desktop, tablet and phone layouts; compact 3D replay, adaptive navigation, map, touch targets, view search, four remote states, muted telemetry and authorization grant/revocation. Screenshots: ${OUTPUT}`);
    app.exit(0);
  } catch (error) {
    console.error(error, errors);
    fs.writeFileSync(path.join(OUTPUT, 'layout-results.json'), JSON.stringify(checks, null, 2));
    await capture('failure');
    app.exit(1);
  }
}

async function runBrowserProcess(url, { spawn = require('node:child_process').spawn, timeoutMs = 360000,
  schedule = setTimeout, cancel = clearTimeout } = {}) {
  fs.mkdirSync(OUTPUT, { recursive: true });
  assert.equal(fs.realpathSync(OUTPUT), OUTPUT, 'browser output must not be redirected');
  const userData = fs.mkdtempSync(path.join(OUTPUT, 'user-data-'));
  let timer;
  try {
    const env = { ...process.env, FF_WORKBENCH_TEST_URL: url, FF_WORKBENCH_USER_DATA: userData };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require('../../electron/node_modules/electron'), [__filename], { env, cwd: ROOT, windowsHide: true, stdio: 'inherit' });
    let timedOut = false, spawnError;
    const closed = new Promise(resolve => {
      child.once('error', error => { spawnError = error; });
      child.once('close', resolve);
    });
    timer = schedule(() => { timedOut = true; child.kill(); }, timeoutMs);
    const code = await closed;
    if (spawnError) throw spawnError;
    assert.equal(timedOut, false, `full application workbench browser checks exceeded ${timeoutMs / 1000}s`);
    assert.equal(code, 0, 'full application workbench browser checks');
  } finally {
    if (timer !== undefined) cancel(timer);
    // The parent owns this unique profile and waits for Electron to close before
    // deleting it, including failed checks, spawn errors and timeout termination.
    assert.equal(fs.realpathSync(userData), userData, 'browser profile must not be redirected');
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  const css = fs.readFileSync(path.join(ROOT, 'frontend-dist/tailwind.css'), 'utf8');
  const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');
  const profile = require(runtime('aircraft/profiles/aircraft-profile-loader.js')).loadProfile('bundled/msfs/pmdg-737');
  const profiles = require(runtime('aircraft/profiles/aircraft-profile-loader.js')).listProfiles();
  const { buildAircraftControlCapabilities, buildPanelDesignCatalogue } = require(runtime('aircraft/control/aircraft-control-service.js'));
  const capabilities = buildAircraftControlCapabilities(profile, { profileRevision: 1, capabilities: { simulator: 'msfs', actionTypes: ['aircraft-integration', 'key-event', 'lvar'], integrationTransports: ['sdk', 'simconnect-sequence', 'lvar', 'mobiflight-calculator'] } });
  const integration = require(runtime('aircraft/integration-engine/index.js')).defaultAircraftIntegrationRegistry.getById('pmdg-737');
  const values = Object.fromEntries(Object.values(integration.fields).map(field => {
    const decode = field.sources[0]?.decode;
    return [field.id, decode?.type === 'boolean' ? false : decode?.type === 'enum' ? Object.values(decode.values)[0] : 0];
  }));
  Object.assign(values, { 'aircraft.model': '737-800', 'mcp.headingDeg': 221, 'mcp.altitudeFt': 34000, 'mcp.speed': 284, 'mcp.courseCaptainDeg': 160, 'mcp.courseFirstOfficerDeg': 160, 'radios.nav1ActiveMhz': 109.7, 'radios.nav1StandbyMhz': 110.3 });
  Object.assign(values, { 'systems.electrical.batteryMode': 'on', 'systems.electrical.standbyPowerMode': 'auto',
    'systems.electrical.busTransferAuto': true, 'systems.electrical.transferBus1Powered': true, 'systems.electrical.transferBus2Powered': true,
    'systems.irs.leftMode': 'nav', 'systems.irs.rightMode': 'nav', 'systems.irsAligned': true, 'systems.apuMode': 'off' });
  const { createViteTestServer } = require('./vite-test-server');
  const { default: vue } = await import(pathToFileURL(path.join(ROOT, 'frontend/node_modules/@vitejs/plugin-vue/dist/index.mjs')).href);
  const server = await createViteTestServer({ configFile: false, root: ROOT, logLevel: 'error', cacheDir: path.join(OUTPUT, 'vite-cache'),
    optimizeDeps: { entries: ['tests/fixtures/app-workbench-browser.js'] },
    plugins: [vue(), { name: 'workbench-fixture', configureServer(vite) {
      vite.middlewares.use('/workbench-tailwind.css', (_req, res) => { res.setHeader('Content-Type', 'text/css'); res.end(css); });
      vite.middlewares.use('/workbench-fixture', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ capabilities, values, profiles })); });
      vite.middlewares.use('/studio-catalogues', (_req, res) => {
        const loader = require(runtime('aircraft/profiles/aircraft-profile-loader.js'));
        const keys = [...Object.keys(STUDIO_STARTERS), ...STUDIO_LIGHTING, 'bundled/msfs/fenix-a321'];
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(Object.fromEntries(keys.map(key => [key, buildPanelDesignCatalogue(loader.loadProfile(key))]))));
      });
      vite.middlewares.use('/remote', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(fs.readFileSync(path.join(ROOT, 'tests/fixtures/app-workbench-browser.html'), 'utf8')); });
      vite.middlewares.use('/assets', (req, res, next) => { const name = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, ''); const asset = path.resolve(ROOT, 'frontend/assets', name); const root = path.resolve(ROOT, 'frontend/assets');
        if (!asset.startsWith(`${root}${path.sep}`) || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) return next();
        res.setHeader('Content-Type', asset.endsWith('.svg') ? 'image/svg+xml' : asset.endsWith('.png') ? 'image/png' : asset.endsWith('.webp') ? 'image/webp' : 'application/octet-stream'); res.end(fs.readFileSync(asset)); });
    } }], resolve: { alias: { '/assets': path.join(ROOT, 'frontend/assets'), vue: path.join(ROOT, 'frontend/node_modules/vue/dist/vue.runtime.esm-bundler.js'), pinia: path.join(ROOT, 'frontend/node_modules/pinia/dist/pinia.mjs'), leaflet: path.join(ROOT, 'frontend/node_modules/leaflet') } },
    server: { host: '127.0.0.1', port: 0, watch: null } });
  await server.listen();
  try {
    // Eight layouts plus native input, voice lifecycle, authorization recovery
    // and Settings navigation run in one browser session. Allow cold-run
    // headroom for the complete suite; individual operation bounds stay intact.
    await runBrowserProcess(`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/app-workbench-browser.html`);
  } finally { await server.close(); }
}
// Electron's main module is its bootstrap, not this entry file.
if (process.versions.electron || require.main === module) (process.versions.electron ? browser() : main()).catch(error => { console.error(error); process.exit(1); });
module.exports = { runWorkbenchBrowser: main, runBrowserProcess };
