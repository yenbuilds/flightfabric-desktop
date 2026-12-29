import { createApp } from 'vue';
import { createPinia } from 'pinia';
import AppShell from './components/AppShell.vue';
import DevicePairingRequest from './components/DevicePairingRequest.vue';
import { useAppSettingsStore } from './stores/app-settings.js';
import { useAircraftControlsStore } from './stores/aircraft-controls.js';
import { useAircraftPanelsStore, usePanelStudioStore } from './stores/aircraft-panels.js';
import { usePresetStudioStore } from './stores/preset-studio.js';
import { PRESET_STUDIO_ENABLED } from '../app/shared-globals.js';
import { useAircraftSpecificStore } from './stores/aircraft-specific.js';
import { useFlightStore } from './stores/flight.js';
import { useFeedbackStore } from './stores/feedback.js';
import { useLandingStore } from './stores/landing.js';
import { useLogbookStore } from './stores/logbook.js';
import { usePreferencesStore } from './stores/preferences.js';
import { useSettingsUiStore } from './stores/settings-ui.js';
import { useSimbriefStore } from './stores/simbrief.js';
import { useStatusStore } from './stores/status.js';
import { useTabsStore } from './stores/tabs.js';
import { useTakeoffStore } from './stores/takeoff.js';
import { useTimelineStore } from './stores/timeline.js';
import { useVoiceControlStore } from './stores/voice-control.js';
import {
  subscribeAppSettings,
  subscribeAppSettingsSaved,
  subscribeTelemetryReset,
  subscribeWsClose,
  subscribeWsConnecting,
  subscribeWsError,
  subscribeWsOpen,
} from '../app/runtime-signals.js';

const pinia = createPinia();

function mountVueIsland(rootId, component, props) {
  const mountEl = document.getElementById(rootId);
  if (!mountEl) return;
  const app = createApp(component, props);
  app.use(pinia);
  app.mount(mountEl);
}

export const pairingPage = window.location.pathname === '/pair';
mountVueIsland('vue-app-root', pairingPage ? DevicePairingRequest : AppShell, pairingPage ? { standalone: true } : {});

const appSettings = useAppSettingsStore(pinia);
const aircraftControls = useAircraftControlsStore(pinia);
const aircraftPanels = useAircraftPanelsStore(pinia);
const aircraftSpecific = useAircraftSpecificStore(pinia);
const feedback = useFeedbackStore(pinia);
const flight = useFlightStore(pinia);
const landing = useLandingStore(pinia);
const logbook = useLogbookStore(pinia);
const preferences = usePreferencesStore(pinia);
const status = useStatusStore(pinia);
const settingsUi = useSettingsUiStore(pinia);
const simbrief = useSimbriefStore(pinia);
const tabs = useTabsStore(pinia);
const takeoff = useTakeoffStore(pinia);
const timeline = useTimelineStore(pinia);
const voiceControl = useVoiceControlStore(pinia);

subscribeWsConnecting(() => {
  status.setWebsocket('connecting');
});
subscribeWsError(() => {
  status.setWebsocket('error');
});
subscribeWsOpen(() => {
  status.setWebsocket('ready');
});
subscribeWsClose(() => {
  status.setWebsocket('disconnected');
  aircraftSpecific.clearSnapshot('disconnected');
});
subscribeTelemetryReset((detail) => {
  status.resetTelemetry(detail?.reason);
  aircraftSpecific.clearSnapshot(detail?.reason === 'simconnectDisconnected' ? 'disconnected' : 'awaiting-values');
});
subscribeAppSettings((detail = {}) => {
  appSettings.apply(detail);
  if (detail.backendVersion) {
    settingsUi.setAboutVersion(detail.backendVersion);
  }
});
subscribeAppSettingsSaved((detail = {}) => {
  if (detail.settings) {
    appSettings.apply(detail);
  }
});

export const vueRuntimeContext = {
  stores: {
    appSettings,
    aircraftControls,
    aircraftPanels,
    panelStudio: usePanelStudioStore(pinia),
    presetStudio: PRESET_STUDIO_ENABLED ? usePresetStudioStore(pinia) : null,
    aircraftSpecific,
    feedback,
    flight,
    landing,
    logbook,
    preferences,
    settingsUi,
    simbrief,
    status,
    tabs,
    takeoff,
    timeline,
    voiceControl,
  },
};
