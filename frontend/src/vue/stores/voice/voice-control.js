import { defineStore } from 'pinia';
import { nextTick } from 'vue';
import { readStorageValue, writeStorageValue } from '../../../app/browser-environment.js';
import { initialVoiceTestState } from '../../../voice/setup/voice-setup-test.js';

const SETUP_DISMISSED_KEY = 'ff_voice_setup_dismissed_v1';

function readbackInfo(info) {
  return {
    selectedEngine: String(info.selectedEngine || 'windows-sapi').slice(0, 40),
    selectedVoice: String(info.selectedVoice || '').slice(0, 40),
    preparing: info.preparing === true,
    voices: (Array.isArray(info.voices) ? info.voices : []).slice(0, 64)
      .map(voice => ({ id: String(voice.id || '').slice(0, 40), label: String(voice.label || '').slice(0, 120) })),
    fallbackReason: String(info.fallbackReason || '').slice(0, 240),
    engines: (Array.isArray(info.engines) ? info.engines : []).slice(0, 16)
      .map(engine => ({ id: String(engine.id || '').slice(0, 40), label: String(engine.label || '').slice(0, 120) })),
  };
}

const DEFAULT_RUNTIME = Object.freeze({
  available: false,
  development: false,
  enabled: false,
  needsInitialPreference: false,
  error: '',
  engineState: 'new',
  modelBundled: true,
  modelId: '',
  readbackError: '',
  readback: { selectedEngine: 'windows-sapi', engines: [], selectedVoice: '', voices: [], preparing: false, fallbackReason: '' },
  shortcut: '',
  shortcutError: '',
  shortcutRegistered: false,
  pttHelperState: 'idle',
  pttRetryable: false,
  pttFailureReason: '',
  pttRetrying: false,
  controllerEnabled: false,
  controller: { binding: null, state: 'unbound', error: '' },
});

export const useVoiceControlStore = defineStore('voiceControl', {
  state: () => ({
    runtime: { ...DEFAULT_RUNTIME },
    controllerSetup: { active: false, phase: 'idle', held: false, selection: null, message: '' },
    shortcutRecording: { active: false },
    // True only in the desktop app, where the Electron voice bridge exists.
    // Recognition can still be off or failing; this says voice is possible.
    bridgeAvailable: false,
    runtimeLoaded: false,
    recognitionChanging: false,
    recognitionChangeId: 0,
    recognitionSaveFailed: false,
    panelOpen: false,
    setupDismissed: readStorageValue(SETUP_DISMISSED_KEY, { fallback: '' }) === 'yes',
    status: 'initializing',
    statusText: 'Starting voice control…',
    transcript: '',
    lastCommand: '',
    deviceLabel: '',
    inputDevices: [],
    inputDevicesError: '',
    selectedInputDeviceId: '',
    spokenReadbacks: true,
    voiceTest: initialVoiceTestState(),
    buttonTest: { phase: 'idle', message: '' },
    activeSessionId: '',
    // Which microphone produced the current utterance and its held result.
    // Phone app speech is shown here but not relayed to other displays.
    origin: 'desktop',
    _runtimeActions: null,
  }),
  getters: {
    pushToTalkRetryVisible: (state) => state.bridgeAvailable && state.runtime.enabled
      && !state.controllerSetup.active && !state.shortcutRecording.active && (state.runtime.pttRetryable || state.runtime.pttRetrying),
    restartHintVisible: (state) => state.bridgeAvailable && state.runtime.enabled
      && !state.runtime.available
      && state.runtime.engineState === 'failed' && state.runtime.modelBundled,
    // Setup is local to the desktop runtime, not simulator connectivity. The
    // system-default microphone is valid; viewing settings does not complete
    // setup. Only runtime registration confirms a working push-to-talk binding.
    setupTask: (state) => {
      if (!state.bridgeAvailable || state.status === 'initializing' || state.shortcutRecording.active) return null;
      const hasBinding = Boolean(state.runtime.shortcut
        || (state.runtime.controllerEnabled && state.runtime.controller.binding));
      if (!state.runtime.enabled) {
        // A previously configured user can deliberately turn voice off.
        return hasBinding ? null : { action: 'Set up voice control', detail: 'Choose your microphone and how to talk.', optional: true };
      }
      if (!state.runtime.available) return { action: 'Check voice setup', detail: 'Voice could not start. Open settings for details.' };
      if (state.inputDevicesError) return { action: 'Check voice setup', detail: 'Microphone access needs attention.' };
      if (!state.runtime.shortcutRegistered) return {
        action: hasBinding ? 'Check voice setup' : 'Set up push to talk',
        detail: hasBinding ? 'Push to talk needs attention.'
          : state.runtime.controllerEnabled ? 'Choose a keyboard shortcut or controller button.' : 'Choose a push to talk shortcut.',
        optional: !hasBinding,
      };
      return null;
    },
    setupReminder() {
      return this.setupTask && (!this.setupTask.optional || !this.setupDismissed) ? this.setupTask : null;
    },
    settingsAction() {
      // An optional global binding is not incomplete setup for on-screen users.
      return this.runtime.enabled && this.setupTask?.optional
        ? 'Voice settings' : this.setupTask?.action || 'Voice settings';
    },
    listening: (state) => ['starting', 'listening'].includes(state.status),
    finishing: (state) => state.status === 'finishing',
    voiceTestBusy: (state) => ['starting', 'listening', 'recognizing', 'stopping', 'playing'].includes(state.voiceTest.phase)
      || ['waiting', 'held'].includes(state.buttonTest.phase),
    // A backend command result remains visible until the next PTT, while the
    // button stays available so success/failure acknowledgement never traps
    // the user in a terminal UI state.
    // Recognition/capture failures and unmatched speech are terminal for only
    // the current attempt. Keep the button usable so begin() can re-check the
    // live runtime/aircraft gates and start an immediate retry.
    ready() { return !this.controllerSetup.active && !this.shortcutRecording.active && !this.voiceTestBusy && ['ready', 'sent', 'failed', 'error', 'unmatched', 'transcribed'].includes(this.status); },
  },
  actions: {
    async openPanel(tabs) {
      if (tabs.activeTabId !== 'autopilot' && !tabs.requestTabChange('autopilot')) return false;
      tabs.closeMoreSheet();
      // Let navigation and the More sheet settle before the dialog takes focus.
      await nextTick();
      if (tabs.activeTabId !== 'autopilot') return false;
      this.panelOpen = true;
      return true;
    },
    dismissSetup() {
      if (!this.setupTask?.optional) return;
      this.setupDismissed = true;
      writeStorageValue(SETUP_DISMISSED_KEY, 'yes');
    },
    bindRuntime(actions = null) {
      this._runtimeActions = actions && typeof actions === 'object' ? actions : null;
    },
    setBridgeAvailable(value = false) { this.bridgeAvailable = value === true; },
    applyRuntimeInfo(info = {}) {
      this.runtimeLoaded = true;
      if (info.enabled !== true) this.inputDevicesError = '';
      const engine = info?.engine || {};
      const ptt = info?.pushToTalk || {};
      const controllerEnabled = ptt.controllerEnabled === true;
      this.shortcutRecording = { active: info.shortcutRecording?.active === true };
      this.controllerSetup = controllerEnabled && info.controllerSetup ? {
        active: info.controllerSetup.active === true, phase: info.controllerSetup.phase || 'idle',
        held: info.controllerSetup.held === true, selection: info.controllerSetup.selection || null,
        message: typeof info.controllerSetup.message === 'string' ? info.controllerSetup.message : '',
      } : { active: false, phase: 'idle', held: false, selection: null, message: '' };
      this.runtime = {
        available: info.available === true,
        development: info.development === true,
        enabled: info.enabled === true,
        needsInitialPreference: info.needsInitialPreference === true,
        error: typeof info.error === 'string' ? info.error : '',
        engineState: typeof engine.state === 'string' ? engine.state : 'new',
        modelBundled: info.modelBundled !== false,
        modelId: typeof engine.modelId === 'string' ? engine.modelId : '',
        readbackError: typeof info.readback?.lastError === 'string' ? info.readback.lastError : '',
        readback: info.readback ? readbackInfo(info.readback) : this.runtime.readback,
        shortcut: typeof ptt.accelerator === 'string'
          ? ptt.accelerator
          : DEFAULT_RUNTIME.shortcut,
        shortcutError: typeof ptt.error === 'string' ? ptt.error : '',
        shortcutRegistered: ptt.registered === true,
        pttHelperState: ['idle', 'ready', 'paused', 'failed'].includes(ptt.helperState) ? ptt.helperState : 'idle',
        pttRetryable: ptt.retryable === true && ptt.helperState === 'failed',
        pttFailureReason: typeof ptt.failureReason === 'string' ? ptt.failureReason.slice(0, 64) : '',
        pttRetrying: ptt.retrying === true,
        controllerEnabled,
        controller: controllerEnabled && ptt.controller ? ptt.controller : DEFAULT_RUNTIME.controller,
      };
    },
    applyReadbackInfo(info = {}) {
      this.runtime = { ...this.runtime, readback: readbackInfo(info),
        readbackError: typeof info.lastError === 'string' ? info.lastError : '' };
    },
    setState(status, text = '') {
      this.status = status;
      if (typeof text === 'string' && text) this.statusText = text;
    },
    setSession(sessionId = '') { this.activeSessionId = String(sessionId || ''); },
    setOrigin(value = 'desktop') { this.origin = value === 'phone' ? 'phone' : 'desktop'; },
    setTranscript(value = '') { this.transcript = String(value || '').slice(0, 4096); },
    setLastCommand(value = '') { this.lastCommand = String(value || '').slice(0, 240); },
    setDeviceLabel(value = '') { this.deviceLabel = String(value || '').slice(0, 160); },
    setInputDevicesError(value = '') {
      this.inputDevicesError = typeof value === 'string' ? value.slice(0, 240) : '';
    },
    setInputDevices(devices = []) {
      const seen = new Set();
      this.inputDevices = (Array.isArray(devices) ? devices : [])
        .map((device) => ({
          deviceId: String(device?.deviceId || '').trim().slice(0, 512),
          label: String(device?.label || '').trim().slice(0, 160),
        }))
        .filter((device) => {
          if (!device.deviceId || seen.has(device.deviceId)) return false;
          seen.add(device.deviceId);
          return true;
        });
    },
    setSelectedInputDevice(value = '') {
      this.selectedInputDeviceId = String(value || '').trim().slice(0, 512);
    },
    setSpokenReadbacks(value = true) { this.spokenReadbacks = value === true; },
    setVoiceTestState(patch) { this.voiceTest = { ...this.voiceTest, ...patch }; },
    setButtonTestState(patch) { this.buttonTest = { ...this.buttonTest, ...patch }; },
    startButtonTest(kind) { return this._runtimeActions?.startButtonTest?.(kind) || false; },
    cancelButtonTest() { return this._runtimeActions?.cancelButtonTest?.(); },
    practiceButtonEvent(type) { return this._runtimeActions?.practiceButtonEvent?.(type) || false; },
    pressToTalk() { return this._runtimeActions?.begin?.() || false; },
    releaseToTalk() { return this._runtimeActions?.finish?.() || false; },
    cancel() { return this._runtimeActions?.cancel?.('user') || false; },
    retryPushToTalk() { return this._runtimeActions?.retryPushToTalk?.() || false; },
    setRecognitionEnabled(value, options) { return this._runtimeActions?.setRecognitionEnabled?.(value, options) || false; },
    setReadbackEngine(value) { return this._runtimeActions?.setReadbackEngine?.(value) || false; },
    setReadbackVoice(engineId, voiceId) { return this._runtimeActions?.setReadbackVoice?.(engineId, voiceId) || false; },
    startControllerSetup() { return this._runtimeActions?.startControllerSetup?.() || false; },
    cancelControllerSetup() { return this._runtimeActions?.cancelControllerSetup?.() || false; },
    saveControllerButton() { return this._runtimeActions?.saveControllerButton?.() || false; },
    clearControllerButton() { return this._runtimeActions?.clearControllerButton?.() || false; },
    setShortcut(value) { return this._runtimeActions?.setShortcut?.(value) || false; },
    beginShortcutRecording() { return this._runtimeActions?.beginShortcutRecording?.() || false; },
    endShortcutRecording() { return this._runtimeActions?.endShortcutRecording?.() || false; },
    refreshInputDevices(options) { return this._runtimeActions?.refreshInputDevices?.(options) || []; },
    selectInputDevice(value) { return this._runtimeActions?.setInputDevice?.(value) || false; },
    toggleSpokenReadbacks(value) { return this._runtimeActions?.setSpokenReadbacks?.(value) || false; },
    startVoiceTest() { return this._runtimeActions?.startVoiceTest?.() || false; },
    finishVoiceTest() { return this._runtimeActions?.finishVoiceTest?.() || false; },
    cancelVoiceTest() { return this._runtimeActions?.cancelVoiceTest?.() || false; },
    playVoiceTest() { return this._runtimeActions?.playVoiceTest?.() || false; },
    testSpokenFeedback() { return this._runtimeActions?.testSpokenFeedback?.() || false; },
  },
});
