import { createApp } from 'vue';
import { createPinia } from 'pinia';
import AppShell from './components/AppShell.vue';
import DevicePairingRequest from './components/devices/DevicePairingRequest.vue';
import { useAppSettingsStore } from './stores/settings/app-settings.js';
import { useAircraftControlsStore } from './stores/aircraft/aircraft-controls.js';
import { useAircraftPanelsStore, usePanelStudioStore } from './stores/aircraft/aircraft-panels.js';
import { usePresetStudioStore } from './stores/aircraft/preset-studio.js';
import { PRESET_STUDIO_ENABLED } from '../app/shared-globals.js';
import { useAircraftSpecificStore } from './stores/aircraft/aircraft-specific.js';
import { useFlightStore } from './stores/flight/flight.js';
import { useFeedbackStore } from './stores/shell/feedback.js';
import { useLandingStore } from './stores/flight/landing.js';
import { useLogbookStore } from './stores/logbook/logbook.js';
import { usePreferencesStore } from './stores/settings/preferences.js';
import { useSettingsUiStore } from './stores/settings/settings-ui.js';
import { useSimbriefStore } from './stores/flight/simbrief.js';
import { useStatusStore } from './stores/system/status.js';
import { useTabsStore } from './stores/shell/tabs.js';
import { useTakeoffStore } from './stores/flight/takeoff.js';
import { useTimelineStore } from './stores/logbook/timeline.js';
import { useVoiceControlStore } from './stores/voice/voice-control.js';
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
