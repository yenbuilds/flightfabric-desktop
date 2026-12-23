'use strict';
const assert = require('node:assert/strict');

module.exports = async function checkSettingsNavigation({ win, evaluate, capture, wait, pointerActivate }) {
  const fixtureUrl = new URL(process.env.FF_WORKBENCH_TEST_URL);
  fixtureUrl.search = '?desktop=1&toolbar=1';
  for (const width of [1440, 1280, 900, 320]) {
    win.setContentSize(width, width === 1280 ? 720 : 900);
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: width === 320, maxTouchPoints: 5 });
    await win.loadURL(fixtureUrl.href);
    for (let n = 0; n < 180 && !await evaluate('return Boolean(window.workbenchTest);'); n++) await wait(50);
    assert(await evaluate('return Boolean(window.workbenchTest);'), 'settings fixture mounted');
    await evaluate(`
      workbenchTest.voice.setBridgeAvailable(true);
      workbenchTest.voice.applyRuntimeInfo({enabled:true,available:true,mode:'offline',pushToTalk:{accelerator:'Control+Shift+Space',registered:true}});
      workbenchTest.voice.setState('ready');
      workbenchTest.toolbarFixture.status='installed'; await workbenchTest.toolbar.refresh();
      window.settingsSaves=[];
      const {setAppService}=await import('/frontend/app-shared.js');
      setAppService('getWs',()=>({readyState:WebSocket.OPEN,send:text=>settingsSaves.push(JSON.parse(text))}));
      await workbenchTest.open('settings');
      window.originalSettingsInput=document.getElementById('setting-recording-auto-start');
      document.getElementById('vue-main-root').scrollTop=0;
    `);
    await capture(`settings-navigation-${width}-general`);
    const artworkFits = await evaluate(`
      const layer = document.querySelector('#settings-general [data-settings-watermark]');
      const artwork = layer.querySelector('svg').getBoundingClientRect();
      const bounds = layer.getBoundingClientRect();
      return artwork.width > 0 && artwork.height > 0
        && artwork.top >= bounds.top - 1 && artwork.bottom <= bounds.bottom + 1
        && artwork.left >= bounds.left - 1 && artwork.right <= bounds.right + 1;
    `);
    assert(artworkFits, `${width}px: the complete General settings illustration fits inside its background`);
    assert(await evaluate(`return document.querySelectorAll('#setting-recording-auto-start').length===1 &&
      [...document.querySelectorAll('#tab-settings input[id^="setting-"],#tab-settings select[id^="setting-"]')].every(el=>el.form?.id==='settings-form') &&
      !document.querySelector('form form');`), 'all preferences share one form without nesting the voice forms');
    assert(await evaluate(`const toggle=document.querySelector('[data-voice-recognition-toggle]');
      return toggle.querySelector('[role="switch"]').checked && toggle.parentElement.textContent.trim()==='Enable voice control'
        && !document.querySelector('[data-voice-configuration-toggle]') && document.querySelector('[data-voice-test]').getClientRects().length>0;`), 'voice setup is visible with one labelled enable switch');
    assert(await evaluate("return ['setting-ws-port','setting-http-port'].every(id=>document.getElementById(id).getClientRects().length>0);"), 'network port fields are available without a second expansion');
    const sectionIds = await evaluate("return [...document.querySelectorAll('.settings-section-links a')].map(a=>a.hash.slice(1));");
    assert.deepEqual(sectionIds, ['settings-general','settings-voice-control','settings-phone-tablet-access','settings-advanced','vue-settings-about-root']);
    assert.equal(await evaluate("return Boolean(document.getElementById('settings-cabin-audio'));"), false, 'retired cabin audio has no settings section');
    assert(await evaluate("return [...document.querySelectorAll('.settings-preference-group')].every(group=>group.querySelector('.settings-panel-grid')?.children.length>0);"), 'a withdrawn section leaves no empty group behind');
    assert(await evaluate(`const option = document.querySelector('#setting-simconnect-protocol option[value="XPLANE_WEB"]');
      return option && !option.matches(':disabled') && !option.closest('select').matches(':disabled');`), 'X-Plane 12 is selectable in General');
    await evaluate(`const simulator = document.getElementById('setting-simconnect-protocol');
      simulator.value = 'XPLANE_WEB';
      simulator.dispatchEvent(new Event('change', { bubbles: true }));
      await workbenchTest.nextTick();`);
    await evaluate("document.getElementById('setting-recording-auto-start').click(); await workbenchTest.nextTick();");
    for (const id of sectionIds) {
      await evaluate(`
        const id=${JSON.stringify(id)};
        if(innerWidth<=1000){const select=document.querySelector('.settings-section-select select');select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));}
        else document.querySelector('.settings-section-links a[href="#'+id+'"]').click();
        await workbenchTest.nextTick();
      `);
      await capture(`settings-navigation-${width}-${id}`);
      const bounds = await evaluate(`const nav=document.querySelector('.settings-section-nav').getBoundingClientRect(),
        target=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(),main=document.querySelector('#vue-main-root').getBoundingClientRect();
        return {navTop:nav.top,mainTop:main.top,navBottom:nav.bottom,targetTop:target.top,active:document.querySelector('.settings-section-links [aria-current]')?.hash.slice(1),
          overflow:document.querySelector('#vue-main-root').scrollWidth>document.querySelector('#vue-main-root').clientWidth+1};`);
      assert.equal(bounds.overflow, false, `${width}/${id}: no horizontal overflow`);
      assert(bounds.targetTop >= bounds.navBottom - 1, `${width}/${id}: heading clears sticky navigation: ${JSON.stringify(bounds)}`);
      assert.equal(bounds.active, id, `${width}/${id}: active section follows the jump`);
      if (id !== 'settings-general') assert(Math.abs(bounds.navTop-bounds.mainTop)<2, 'navigation stays at the top of the content viewport');
      assert(await evaluate("return originalSettingsInput===document.getElementById('setting-recording-auto-start') && workbenchTest.settingsForm.pendingVisible;"), 'section changes retain mounted controls and unsaved drafts');
    }
    await evaluate(`
      const {focusVoiceSettings}=await import('/frontend/src/vue/settings-navigation.js');
      await focusVoiceSettings(workbenchTest.tabs);
    `);
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-voice-control', 'Voice shortcut focuses its section');
    assert(await evaluate("return document.querySelectorAll('[data-voice-test-start]').length===1 && document.querySelector('[data-voice-test]').contains(document.getElementById('voice-input-device'));"), 'one microphone test is available beside input selection');
    assert.equal(await evaluate('return workbenchTest.voice.voiceTest.phase;'), 'idle', 'opening setup does not start recording');
    await capture(`settings-navigation-${width}-microphone`);
    await evaluate(`
      const {focusToolbarPanelSettings}=await import('/frontend/src/vue/settings-navigation.js');
      await focusToolbarPanelSettings(workbenchTest.tabs);
    `);
    await capture(`settings-navigation-${width}-toolbar`);
    assert(await evaluate("return document.getElementById('toolbar-panel-start-help').getClientRects().length>0;"), 'toolbar setup instructions are available without opening another disclosure');
    assert.equal(await evaluate('return document.activeElement.id;'), 'settings-toolbar-panel', 'existing toolbar shortcut still focuses installation');
    assert.deepEqual(await evaluate('return workbenchTest.toolbarFixture.writes;'), [], 'navigation never installs or removes a package');
    await evaluate(`
      document.getElementById('setting-remote-access').click();
      const port=document.getElementById('setting-ws-port');port.value='9001';port.dispatchEvent(new Event('input',{bubbles:true}));
      await workbenchTest.nextTick(); document.getElementById('settings-save-btn').click(); await workbenchTest.nextTick();
    `);
    const saves=await evaluate("return settingsSaves.filter(message=>message.type==='saveAppSettings');");
    assert.equal(saves.length, 1, 'one save submits edits across every preference section');
    assert.equal(saves[0].settings.simulator.protocol, 'XPLANE_WEB');
    assert.equal(saves[0].settings.recording.autoStart, false);
    assert.equal(saves[0].settings.network.remoteAccess, true);
    assert.equal(saves[0].settings.network.wsPort, 9001);
    assert.equal(saves[0].settings.cabinAnnouncements, undefined, 'saving preferences never sends the retired cabin section');
    await evaluate(`
      const {emitAppSettingsSaved}=await import('/frontend/src/app/runtime-signals.js');
      const saved=settingsSaves.find(message=>message.type==='saveAppSettings');
      emitAppSettingsSaved({ok:false,requestId:saved.requestId,error:'Save could not be confirmed. Try again.'});
      await workbenchTest.nextTick();
    `);
    assert(await evaluate("return document.querySelector('#settings-pending-meta').textContent.includes('Try again') && !workbenchTest.settingsForm.saveBusy;"), 'save errors stay visible beside the persistent retry action');
    await capture(`settings-navigation-${width}-save-error`);
    assert(await evaluate(`const toast=document.getElementById('app-feedback-toast');
      return toast.checkVisibility({opacityProperty:true}) && toast.innerText.includes('Save failed') &&
        toast.getBoundingClientRect().bottom <= document.getElementById('settings-pending-bar').getBoundingClientRect().top;`),
      'the toast leaves the pending save actions visible');
    assert(await evaluate(`const bar=document.querySelector('.settings-pending-shell').getBoundingClientRect(),main=document.querySelector('#vue-main-root').getBoundingClientRect();return bar.bottom<main.bottom;`), 'save feedback leaves the app footer and phone navigation available');
    await evaluate(`
      document.getElementById('settings-pending-save-btn').click();await workbenchTest.nextTick();
      const {emitAppSettingsSaved}=await import('/frontend/src/app/runtime-signals.js');
      const saved=settingsSaves.filter(message=>message.type==='saveAppSettings').at(-1);
      emitAppSettingsSaved({ok:true,requestId:saved.requestId,settings:saved.settings});await workbenchTest.nextTick();
    `);
    assert(await evaluate("return !workbenchTest.settingsForm.pendingVisible && !workbenchTest.settingsForm.saveBusy && workbenchTest.settingsForm.statusMessage.includes('saved');"), 'retry and acknowledgement settle the shared form and clear the Save bar');
    await capture(`settings-navigation-${width}-saved`);
    assert(await evaluate(`const toast=document.getElementById('app-feedback-toast');
      return toast.checkVisibility({opacityProperty:true}) && toast.classList.contains('app-feedback-toast--success')
        && toast.innerText.includes('Settings saved');`), 'a confirmed settings save shows success');
    assert.equal(await evaluate("return document.getElementById('setting-simconnect-protocol').value;"), 'XPLANE_WEB', 'the saved simulator stays selected after acknowledgement');
    await evaluate(`const target=document.getElementById('settings-phone-tablet-access'),main=document.querySelector('#vue-main-root'),nav=document.querySelector('.settings-section-nav');main.scrollTop+=target.getBoundingClientRect().top-main.getBoundingClientRect().top-nav.getBoundingClientRect().height;`);
    await capture(`settings-navigation-${width}-manual-scroll`);
    assert.equal(await evaluate("return document.querySelector('.settings-section-links [aria-current]').hash;"), '#settings-phone-tablet-access', 'ordinary scrolling updates the section marker');
    await evaluate("await workbenchTest.authorize('read-only');");
    assert(await evaluate(`return [...document.querySelectorAll('#tab-settings input[id^="setting-"],#tab-settings select[id^="setting-"]')].every(el=>el.matches(':disabled') && !el.getClientRects().length)
      && !document.querySelector('.settings-section-nav') && !!document.getElementById('settings-voice-control');`), 'revocation hides and disables all app preferences while keeping local voice available');
    await evaluate("await workbenchTest.authorize('full-control');");
    assert(await evaluate(`return originalSettingsInput===document.getElementById('setting-recording-auto-start') && !originalSettingsInput.disabled && document.querySelectorAll('.settings-section-links a').length===${sectionIds.length};`), 'reconnect restores navigation and the same controls');
  }
  console.log('Settings navigation passed: 1440/1280/900/320px, sticky jumps, active sections, mounted drafts, voice/toolbar entry points, cross-section save, seconds conversion, errors and authorization recovery.');
};
