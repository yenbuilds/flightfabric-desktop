<script setup>
import { onMounted, onUnmounted, watch } from 'vue';
import AppFeedbackToast from './shell/AppFeedbackToast.vue';
import AppFooter from './shell/AppFooter.vue';
import AppHeader from './shell/AppHeader.vue';
import AppNavigator from './shell/AppNavigator.vue';
import DevicePairingModal from './devices/DevicePairingModal.vue';
import OnboardingModal from './settings/OnboardingModal.vue';
import DesktopTabs from './shell/DesktopTabs.vue';
import DataSourcesModal from './system/DataSourcesModal.vue';
import LandingMetricModal from './debrief/LandingMetricModal.vue';
import LandingModal from './debrief/LandingModal.vue';
import MainContentShell from './shell/MainContentShell.vue';
import MobileTabs from './shell/MobileTabs.vue';
import MsfsInstallsModal from './system/MsfsInstallsModal.vue';
import QuickGlanceBar from './flight/QuickGlanceBar.vue';
import SupportPrompt from './support/SupportPrompt.vue';
import SystemBanners from './system/SystemBanners.vue';
import VoiceFirstCommandCard from './voice/VoiceFirstCommandCard.vue';
import WhatsNewCard from './shell/WhatsNewCard.vue';
import { useBodyClass } from '../composables/useBodyClass.js';
import { useVisualViewportCssVars } from '../composables/useVisualViewportCssVars.js';
import { useAircraftControlsStore } from '../stores/aircraft/aircraft-controls.js';
import { useLogbookStore } from '../stores/logbook/logbook.js';
import { usePromptsStore } from '../stores/shell/prompts.js';
import { useSettingsUiStore } from '../stores/settings/settings-ui.js';
import { useStatusStore } from '../stores/system/status.js';
import { useDesktopUpdatesStore } from '../stores/system/desktop-updates.js';
import { useSupportStore } from '../stores/shell/support.js';
import { useTabsStore } from '../stores/shell/tabs.js';
import { useShellStore } from '../stores/shell/shell.js';
import { useVoiceControlStore } from '../stores/voice/voice-control.js';
import { useVoiceFirstCommandStore } from '../stores/voice/voice-first-command.js';
import { useWhatsNewStore } from '../stores/shell/whats-new.js';
import { subscribeLandingReceived } from '../../app/runtime-signals.js';
import { initScreenWakeRuntime } from '../../app/screen-wake.js';
import { initWhatsNewRuntime } from '../../app/whats-new.js';
import { initSupportRuntime } from '../../support/runtime.js';
import { initTabsRuntime } from '../../tabs/runtime.js';
import { initVoiceFirstCommandRuntime } from '../../voice/setup/first-command.js';
import { getReconnect } from '../../../app-shared.js';

const status = useStatusStore();
const desktopUpdates = useDesktopUpdatesStore();
let cleanupDesktopUpdates = null;
const tabs = useTabsStore();
const shell = useShellStore();
const logbook = useLogbookStore();
const prompts = usePromptsStore();
const settingsUi = useSettingsUiStore();
const support = useSupportStore();
const whatsNew = useWhatsNewStore();
const voice = useVoiceControlStore();
const voiceFirstCommand = useVoiceFirstCommandStore();
const aircraftControls = useAircraftControlsStore();
let cleanupWelcomeGate = null;
let welcomeStarted = false;
let cleanupTabsRuntime = null;
let cleanupSupportRuntime = null;
let cleanupWhatsNewRuntime = null;
let cleanupScreenWakeRuntime = null;
let cleanupVoiceFirstCommandRuntime = null;

useBodyClass(() => status.simInMenu, 'sim-in-menu');
useBodyClass(() => status.quickGlanceVisible, 'quick-glance-active');
useVisualViewportCssVars();

onMounted(() => {
  cleanupDesktopUpdates = desktopUpdates.connect();

  cleanupTabsRuntime = initTabsRuntime({
    tabsStore: tabs,
    reconnect: () => {
      const reconnect = getReconnect();
      return typeof reconnect === 'function' ? reconnect() : false;
    },
    canPullToReconnect: () => status.websocket === 'disconnected' || status.websocket === 'error',
    windowRef: window,
    documentRef: document,
  });

  cleanupScreenWakeRuntime = initScreenWakeRuntime({
    windowRef: window,
    documentRef: document,
    navigatorRef: navigator,
  });

  // Do not mark other welcome cards as seen underneath mandatory setup.
  cleanupWelcomeGate = watch(() => settingsUi.initialSetupReady, (completed) => {
    if (!completed || welcomeStarted) return;
    welcomeStarted = true;
    cleanupSupportRuntime = initSupportRuntime({
      supportStore: support,
      logbookStore: logbook,
      promptsStore: prompts,
      subscribeLandingReceivedSignal: subscribeLandingReceived,
      windowRef: window,
      documentRef: document,
    });
    cleanupWhatsNewRuntime = initWhatsNewRuntime({
      whatsNewStore: whatsNew,
      settingsUiStore: settingsUi,
      windowRef: window,
    });
    cleanupVoiceFirstCommandRuntime = initVoiceFirstCommandRuntime({
      firstCommandStore: voiceFirstCommand,
      voiceStore: voice,
      aircraftControlsStore: aircraftControls,
      statusStore: status,
      promptsStore: prompts,
      windowRef: window,
    });
  }, { immediate: true });
});

onUnmounted(() => {
  cleanupWelcomeGate?.();
  cleanupDesktopUpdates?.();
  cleanupDesktopUpdates = null;

  if (typeof cleanupTabsRuntime === 'function') {
    cleanupTabsRuntime();
  }
  cleanupTabsRuntime = null;
  cleanupSupportRuntime?.();
  cleanupSupportRuntime = null;
  cleanupWhatsNewRuntime?.();
  cleanupWhatsNewRuntime = null;
  cleanupScreenWakeRuntime?.();
  cleanupScreenWakeRuntime = null;
  cleanupVoiceFirstCommandRuntime?.();
  cleanupVoiceFirstCommandRuntime = null;
});
</script>

<template>
  <div class="app-workbench" :class="{ 'sidebar-collapsed': shell.sidebarCollapsed, 'mobile-menu-open': tabs.moreSheetOpen }"
    :data-active-view="tabs.activeTabId" :inert="tabs.panelShortcutOpen">
    <div id="vue-system-banners-root">
      <SystemBanners />
    </div>

    <aside id="vue-desktop-tabs-root" class="app-sidebar" aria-label="Application navigation">
      <DesktopTabs />
    </aside>

    <div id="vue-header-root">
      <AppHeader />
    </div>

    <div id="ptr-indicator" class="ptr-indicator" :class="tabs.pullRefreshClass">
      {{ tabs.pullRefreshLabel }}
    </div>

    <div id="quick-glance" class="quick-glance" :class="{ show: status.quickGlanceVisible }">
      <QuickGlanceBar />
    </div>

    <main id="vue-main-root" class="app-main ff-scroll-y flex-1 overflow-y-auto" tabindex="-1" aria-label="Workspace">
      <MainContentShell />
    </main>

    <div id="vue-mobile-tabs-root">
      <MobileTabs />
    </div>

    <div id="vue-footer-root">
      <AppFooter />
    </div>
  </div>

  <AppNavigator />
  <OnboardingModal @ready="settingsUi.initialSetupReady = true" />
  <DevicePairingModal />

  <div id="vue-datasources-modal-root">
    <DataSourcesModal />
  </div>

  <div id="vue-msfs-installs-modal-root">
    <MsfsInstallsModal />
  </div>

  <div id="vue-landing-metric-modal-root">
    <LandingMetricModal />
  </div>

  <div id="vue-landing-modal-root">
    <LandingModal />
  </div>

  <div id="vue-app-feedback-toast-root">
    <AppFeedbackToast />
  </div>

  <div id="vue-support-prompt-root">
    <SupportPrompt />
  </div>

  <div id="vue-whats-new-root">
    <WhatsNewCard />
  </div>

  <div id="vue-voice-first-command-root">
    <VoiceFirstCommandCard />
  </div>
</template>

<style src="../../styles/app-workbench.css"></style>
