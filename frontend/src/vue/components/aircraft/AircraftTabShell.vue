<script setup>
import { computed, nextTick, onBeforeUnmount, provide, ref, watch } from 'vue';
import { FEATURED_AIRCRAFT, resolveAircraftSpecificTemplate, templateAvionicsPlacement, templateOwnsAvionics, templateUsesSectionRibbon } from '../../aircraft-specific/template-registry.js';
import { useAircraftSpecificStore } from '../../stores/aircraft/aircraft-specific.js';
import { useVoiceControlStore } from '../../stores/voice/voice-control.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { openVoiceSettings } from '../../settings-navigation.js';
import { useAircraftControlsStore } from '../../stores/aircraft/aircraft-controls.js';
import { useStatusStore } from '../../stores/system/status.js';
import { useProfilesStore } from '../../stores/aircraft/profiles.js';
import { AIRCRAFT_PAGE_SECTIONS } from '../aircraft-specific/aircraft-page-sections.js';
import { AIRCRAFT_SECTION_VISIBILITY } from '../aircraft-specific/aircraft-section-memory.js';
import AircraftPageSearch from './AircraftPageSearch.vue';
import { useAircraftPanelsStore } from '../../stores/aircraft/aircraft-panels.js';
import { hasCduShortcut } from '../../aircraft-specific/panel-templates.js';
import AircraftCustomPanels from '../panels/AircraftCustomPanels.vue';
import AircraftPresets from './AircraftPresets.vue';
import PmdgSdkSetup from './PmdgSdkSetup.vue';
import AircraftAvionics from '../avionics/AircraftAvionics.vue';
import ExteriorLightControls from './ExteriorLightControls.vue';
import AircraftControlsModal from './AircraftControlsModal.vue';
import AircraftCduModal from '../avionics/AircraftCduModal.vue';
import AircraftSpecificSection from '../aircraft-specific/AircraftSpecificSection.vue';
import AircraftVoiceControlModal from './AircraftVoiceControlModal.vue';
import AutopilotControlsTab from '../avionics/AutopilotControlsTab.vue';
import AutotaxiPanel from '../aircraft-specific/AutotaxiPanel.vue';
import AircraftCommandBrowser from './AircraftCommandBrowser.vue';
import AircraftWaitingScene from './AircraftWaitingScene.vue';

const aircraftSpecific = useAircraftSpecificStore();
const voice = useVoiceControlStore();
const tabs = useTabsStore();
const controls = useAircraftControlsStore();
const status = useStatusStore();
const profiles = useProfilesStore();
const panels = useAircraftPanelsStore();
const aircraftView = ref('panels');
const viewButtons = ref(null);
const viewScroll = { panels: 0, controls: 0 };
const views = Object.keys(viewScroll);
let viewRevision = 0;
let pendingCockpitReveal = null;
let pendingPanelReveal = null;
let lastProfileKey = '';
provide(AIRCRAFT_SECTION_VISIBILITY, computed(() => aircraftView.value === 'controls'));

async function selectAircraftView(view) {
  if (!views.includes(view)) return;
  pendingPanelReveal = null;
  panels.cancelStartupNavigation();
  pendingCockpitReveal = null;
  const previousView = aircraftView.value;
  aircraftView.value = view;
  if (previousView === view) return;
  const revision = ++viewRevision;
  const scroller = document.getElementById('vue-main-root');
  const previousFocus = document.activeElement;
  const panelOwnedFocus = previousFocus?.closest?.('.aircraft-tab-shell [role="tabpanel"]');
  if (scroller) viewScroll[previousView] = scroller.scrollTop;
  if (view !== 'controls') pageSearch.value?.close({ focusLauncher: false });
  await nextTick();
  if (revision !== viewRevision || aircraftView.value !== view || tabs.activeTabId !== 'autopilot') return;
  if (scroller) scroller.scrollTop = viewScroll[view];
  if (panelOwnedFocus && (document.activeElement === previousFocus || document.activeElement === document.body)) {
    viewButtons.value?.querySelector(`[data-aircraft-view="${view}"]`)?.focus({ preventScroll: true });
  }
}
function handleViewKeydown(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = views.indexOf(aircraftView.value);
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const view = event.key === 'Home' ? views[0] : event.key === 'End' ? views.at(-1)
    : views[(index + step + views.length) % views.length];
  selectAircraftView(view);
  viewButtons.value?.querySelector(`[data-aircraft-view="${view}"]`)?.focus({ preventScroll: true });
}
function handleSearchExpanded(expanded) {
  if (expanded) pendingCockpitReveal = pendingPanelReveal = null;
  searchExpanded.value = expanded;
}
function handleSearchMode(mode) { if (mode === 'page') selectAircraftView('controls'); }
watch(() => aircraftSpecific.activeProfileKey || controls.aircraftCommandCatalogue.profileKey, key => {
  if (!key) return;
  if (lastProfileKey && key !== lastProfileKey) {
    const revision = ++viewRevision;
    const previousFocus = document.activeElement;
    const panelOwnedFocus = previousFocus?.closest?.('.aircraft-tab-shell [role="tabpanel"]');
    aircraftView.value = 'panels';
    viewScroll.controls = viewScroll.panels = 0;
    nextTick(() => {
      if (revision !== viewRevision || tabs.activeTabId !== 'autopilot') return;
      const scroller = document.getElementById('vue-main-root');
      if (scroller) scroller.scrollTop = 0;
      if (panelOwnedFocus && (document.activeElement === previousFocus || document.activeElement === document.body)) {
        viewButtons.value?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
      }
    });
  }
  lastProfileKey = key;
}, { immediate: true });
const featuredGroup = computed(() => FEATURED_AIRCRAFT[profiles.selectedSimulator]);
const featuredAircraft = computed(() => {
  if (!featuredGroup.value) return [];
  const availableIds = new Set(profiles.selectableBuiltInProfiles.map(profile => profile.id));
  return Object.entries(featuredGroup.value.labels).filter(([id]) => availableIds.has(id));
});
const avionicsPlacement = computed(() => templateAvionicsPlacement(aircraftSpecific.templateId));
// A template that owns its avionics replaces the shared card entirely.
const ownsAvionics = computed(() => hasResolvedAircraftTemplate.value && templateOwnsAvionics(aircraftSpecific.templateId));
const hasStructuredLayout = computed(() => hasResolvedAircraftTemplate.value
  && (avionicsPlacement.value !== null || ownsAvionics.value));
// Pushback and taxi guidance exist only in the MSFS provider. The profile
// key keeps them hidden while a lost connection leaves the running simulator unknown.
const hasTaxiAssistant = computed(() => (status.runningSimulator || aircraftSpecific.activeProfileKey?.split('/')[1]) !== 'xplane');
const pageSections = computed(() => [
  ...(!ownsAvionics.value && ['radios.com1.setStandby', 'radios.com2.setStandby', 'baro.both.qnhHpa',
    'surveillance.squawk.set', 'surveillance.ident.activate', 'approach.minimums.baro',
    'navigation.captain.range', 'navigation.firstOfficer.range'].some(id => controls.isAircraftCommandSupported(id))
    ? [{ id: 'page-avionics', label: 'Radios / approach', title: 'Radios & approach',
      targetId: 'aircraft-page-avionics', after: avionicsPlacement.value || 'radios' }] : []),
  ...(hasTaxiAssistant.value
    ? [{ id: 'page-autotaxi', label: 'Pushback & taxi', title: 'Pushback & taxi', detail: 'Automatic pushback towards your departure taxi route, then manual taxi guidance.', targetId: 'aircraft-page-autotaxi', after: 'page-avionics' }] : []),
]);
provide(AIRCRAFT_PAGE_SECTIONS, pageSections);
const searchableContent = ref(null);
const pageSearch = ref(null);
const voiceControlButton = ref(null);
// Operational voice controls stay on Aircraft; configuration lives in Settings.
const voiceControlOpen = computed({ get: () => voice.panelOpen, set: value => { voice.panelOpen = value; } });
const voiceReturnTarget = ref(null);
const searchExpanded = ref(false);
const controlsModalOpen = ref(false);
const cockpitCommandId = ref('');
let searchReturnTarget = null, searchNavigationRevision = 0, controlsReturnTarget = null;
const customPanels = ref(null);
watch(() => panels.showRequested, requested => {
  if (!requested) return;
  panels.showRequested = false;
  if (tabs.activeTabId === 'autopilot' && !panels.editing) selectAircraftView('panels');
}, { immediate: true, flush: 'post' });
function addToPanel(id) {
  if (!panels.canEdit || !controls.getAircraftCommand(id)) return;
  closeControlsModal({ restore: false });
  pageSearch.value?.close({ focusLauncher: false });
  selectAircraftView('panels');
  customPanels.value?.offerControl(id);
}
const cduOpen = ref(false), cduButton = ref(null);
const hasCdu = computed(() => hasCduShortcut(aircraftSpecific.templateId));
watch([() => tabs.activeTabId, () => tabs.panelShortcutOpen, () => panels.showRequested, hasCdu], () => {
  cduOpen.value = false;
}, { flush: 'sync' });
function closeCdu() { cduOpen.value = false; nextTick(() => cduButton.value?.focus?.({ preventScroll: true })); }
function closeControlsModal({ restore = true } = {}) {
  const revision = ++searchNavigationRevision;
  const returnTarget = searchReturnTarget;
  const tool = controlsReturnTarget;
  searchReturnTarget = controlsReturnTarget = null;
  controlsModalOpen.value = false;
  if (!restore) return;
  nextTick(() => {
    if (revision !== searchNavigationRevision || controlsModalOpen.value || tabs.activeTabId !== 'autopilot') return;
    if (returnTarget && pageSearch.value?.restoreFocus(returnTarget)) return;
    restoreToolFocus(tool);
  });
}

function restoreToolFocus(target) {
  const visibleTarget = [target, searchableContent.value?.querySelector('.aircraft-find__launcher'), voiceControlButton.value,
    ...document.querySelectorAll('.desktop-tab[aria-current="page"], .mobile-tab[aria-current="page"], #mobile-more-btn')]
    .find(element => element?.isConnected && element !== document.body && !element.closest('[inert]') && element.getClientRects().length);
  visibleTarget?.focus({ preventScroll: true });
}

function openControlsModal(returnTarget, fromSearch = false) {
  ++searchNavigationRevision;
  searchReturnTarget = fromSearch ? returnTarget : null;
  controlsReturnTarget = fromSearch ? null : returnTarget;
  controlsModalOpen.value = true;
}

function openSearchCommand({ catalogue, commandId, returnTarget }) {
  if (catalogue !== controls.aircraftCommandCatalogue || tabs.activeTabId !== 'autopilot') return;
  if (!commandId) return openControlsModal(returnTarget, true);
  showControl(controls.getAircraftCommand(commandId));
}

// Prefer the canonical control. Older templates identify buttons by the action
// IDs published in the inventory. A partial set of choices is not an editor.
function cockpitTarget(root, command, catalogue) {
  const direct = root.querySelector(`[data-aircraft-command="${command.id}"], [data-aircraft-commands~="${command.id}"], [data-approach-command="${command.id}"]`);
  if (direct) return direct;
  const actions = catalogue.inventory.find(item => item.id === command.id)?.actionIds;
  if (!actions?.length) return null;
  const buttons = actions.map(id => root.querySelector(`[data-aircraft-action="${id}"]`));
  return buttons.every(Boolean) ? buttons[0] : null;
}

function revealTarget(target, command) {
  for (let details = target.closest('details'); details; details = details.parentElement?.closest('details')) {
    details.open = true;
  }
  if (!target.getClientRects().length) return false;
  // Focus a non-action container so Enter cannot immediately operate a switch.
  const destination = target.matches('button, input, select')
    ? target.parentElement.closest('[data-aircraft-control-group], form, fieldset') || target.parentElement : target;
  const addedTabIndex = !destination.hasAttribute('tabindex');
  if (addedTabIndex) destination.tabIndex = -1;
  destination.dataset.aircraftDestination = command.id;
  // An ungrouped button can share a row with several unrelated modes.
  // Indicate the exact switch while keeping keyboard focus off the button.
  const highlight = destination === target.parentElement && !destination.matches('form, fieldset, [data-aircraft-control-group]')
    ? target : destination;
  highlight.setAttribute('data-aircraft-highlight', '');
  destination.addEventListener('blur', () => {
    delete destination.dataset.aircraftDestination;
    highlight.removeAttribute('data-aircraft-highlight');
    if (addedTabIndex) destination.removeAttribute('tabindex');
  }, { once: true });
  destination.focus({ preventScroll: true });
  highlight.scrollIntoView({ block: 'center', behavior: 'instant' });
  return true;
}

// Select the grid before activating Panels, including when the library arrives
// late. Otherwise a remembered CDU opens full screen and takes over the view.
function selectPresetPanel(id) {
  if (!panels.canRead || panels.editing || tabs.panelShortcutOpen) return;
  const contains = panel => panel?.layout && panel.commandIds.includes(id);
  if (contains(panels.selected)) return panels.selected.id;
  const destination = panels.available.find(panel => panel.isDefaultPanel && contains(panel));
  if (destination) panels.select(destination.id);
  return destination?.id;
}

function revealPanelCommand(allowSelection = false) {
  if (pendingPanelReveal?.(allowSelection)) pendingPanelReveal = null;
}
watch(() => [panels.revision, panels.error, panels.canRead], () => revealPanelCommand(true));

function onCockpitReady() {
  const reveal = pendingCockpitReveal;
  pendingCockpitReveal = null;
  reveal?.();
}

function dismissControl() {
  cockpitCommandId.value = '';
  viewButtons.value?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
}

async function showControl(command) {
  if (!command || controls.getAircraftCommand(command.id) !== command || tabs.activeTabId !== 'autopilot') return;
  if (controlsModalOpen.value) closeControlsModal({ restore: false });
  const catalogue = controls.aircraftCommandCatalogue;
  const revision = ++searchNavigationRevision;
  const view = command.kind === 'preset' ? 'panels' : 'controls';
  const current = () => revision === searchNavigationRevision && catalogue === controls.aircraftCommandCatalogue
    && tabs.activeTabId === 'autopilot' && aircraftView.value === view && !waitingForAircraft.value;
  let panelId;
  if (view === 'panels' && !waitingForAircraft.value && panels.revision !== null) panelId = selectPresetPanel(command.id);
  await selectAircraftView(view);
  if (!current()) return;
  pageSearch.value?.close({ focusLauncher: false });
  await nextTick();
  if (!current()) return;
  if (view === 'panels') {
    const root = searchableContent.value;
    if (!panels.canRead) {
      const card = root?.querySelector(`[data-aircraft-preset="${command.id}"]`);
      if (card) revealTarget(card, command);
      return;
    }
    // The first library reply and lazy grid mount can both arrive after search
    // closes. A later click, navigation or aircraft change owns focus instead.
    const tab = viewButtons.value?.querySelector('#aircraft-panels-tab');
    tab?.focus({ preventScroll: true });
    pendingPanelReveal = allowSelection => {
      if (!current() || document.activeElement !== tab || !panels.canRead || panels.editing || tabs.panelShortcutOpen) return true;
      // Only the initial search or a delayed library reply can select a panel.
      // A grid mount may focus that selection but never restore it.
      if (!panelId && allowSelection) {
        if (panels.revision === null) return Boolean(panels.error);
        panelId = selectPresetPanel(command.id);
      }
      if (!panelId || panels.selected?.id !== panelId) return true;
      const tile = root?.querySelector(`#aircraft-panels-view [data-panel-command="${command.id}"]`);
      return tile && revealTarget(tile, command);
    };
    revealPanelCommand(true);
    return;
  }
  const cockpit = searchableContent.value?.querySelector('#aircraft-cockpit-view');
  if (!cockpit) return;
  if (cockpit.querySelector('[data-loading-aircraft-panel]')) {
    const tab = viewButtons.value?.querySelector('[aria-selected="true"]');
    tab?.focus({ preventScroll: true });
    pendingCockpitReveal = () => {
      if (current() && document.activeElement === tab && !voiceControlOpen.value && !cduOpen.value && !tabs.panelShortcutOpen) showControl(command);
    };
    return;
  }
  const target = cockpitTarget(cockpit, command, catalogue);
  if (target && revealTarget(target, command)) return;

  // Some aircraft advertise a command but only display its value. Expose just
  // that command in Cockpit controls using the existing guarded list editor.
  cockpitCommandId.value = command.id;
  await nextTick();
  if (!current()) return;
  const editor = cockpit.querySelector('[data-command-editor] [data-command-title]');
  if (editor) revealTarget(editor, command);
}

watch(() => controls.aircraftCommandCatalogue, (catalogue, previous) => {
  ++searchNavigationRevision;
  pendingCockpitReveal = pendingPanelReveal = null;
  const changedProfile = catalogue.profileKey !== previous.profileKey || catalogue.profileRevision !== previous.profileRevision;
  if (changedProfile && controlsModalOpen.value) closeControlsModal();
  if (changedProfile || !catalogue.commands[cockpitCommandId.value]) {
    const hadFocus = cockpitCommandId.value && document.activeElement?.closest('[data-command-editor]');
    cockpitCommandId.value = '';
    if (hadFocus) nextTick(() => {
      if (tabs.activeTabId === 'autopilot' && document.activeElement === document.body) restoreToolFocus();
    });
  }
});
watch(() => tabs.activeTabId, id => {
  ++searchNavigationRevision;
  pendingPanelReveal = null;
  if (id !== 'autopilot' && controlsModalOpen.value) closeControlsModal({ restore: false });
});
onBeforeUnmount(() => { ++searchNavigationRevision; });

function openVoiceControl() {
  voiceControlOpen.value = true;
}

watch(voiceControlOpen, open => {
  if (open) voiceReturnTarget.value = document.activeElement;
});

// A trusted profile template owns the Aircraft page even while its live data is
// awaiting or stale, or the window reconnects to FlightFabric. Falling back on
// transient source health would make the page jump between two unrelated
// control surfaces. While the simulator is disconnected the page waits; the
// retained template returns when it reconnects.
const hasResolvedAircraftTemplate = computed(() => Boolean(
  !status.simulatorOffline
  && aircraftSpecific.hasTemplate
  && resolveAircraftSpecificTemplate(aircraftSpecific.templateId),
));
const waitingForAircraft = computed(() => !hasResolvedAircraftTemplate.value && !status.hasIdentifiedAircraft);
const inlinePanels = computed(() => tabs.activeTabId === 'autopilot' && !waitingForAircraft.value && aircraftView.value === 'panels');
const cockpitVisible = computed(() => tabs.activeTabId === 'autopilot' && aircraftView.value === 'controls' && !tabs.panelShortcutOpen);
// Only the inline Panels page loses height when its viewer moves to the body.
let panelScroll = null;
watch(() => tabs.panelShortcutOpen, open => {
  if (open) {
    panelScroll = inlinePanels.value ? document.getElementById('vue-main-root')?.scrollTop : null;
  } else if (panelScroll != null) {
    const top = panelScroll;
    panelScroll = null;
    nextTick(() => {
      const scroller = document.getElementById('vue-main-root');
      if (scroller && inlinePanels.value && !tabs.panelShortcutOpen) scroller.scrollTop = top;
    });
  }
});
watch(waitingForAircraft, () => {
  if (waitingForAircraft.value) {
    tabs.panelShortcutOpen = false;
    if (controlsModalOpen.value) closeControlsModal();
    cockpitCommandId.value = '';
    pendingCockpitReveal = pendingPanelReveal = null;
  }
  const previousFocus = document.activeElement;
  const pageOwnedFocus = searchableContent.value?.contains(previousFocus);
  searchExpanded.value = false;
  nextTick(() => {
    if (pageOwnedFocus && !previousFocus?.isConnected && document.activeElement === document.body) {
      restoreToolFocus(searchableContent.value?.querySelector(waitingForAircraft.value ? '#aircraft-welcome-title' : '.aircraft-find__launcher'));
    }
  });
});
const usesAircraftMobileRibbon = computed(() => (
  !hasResolvedAircraftTemplate.value
  || templateUsesSectionRibbon(aircraftSpecific.templateId)
));
function closeVoiceControl() {
  voiceControlOpen.value = false;
  nextTick(() => restoreToolFocus(voiceReturnTarget.value || voiceControlButton.value));
}

function openVoiceCommandLibrary() {
  voiceControlOpen.value = false;
  openControlsModal(voiceReturnTarget.value || voiceControlButton.value);
}

function configureVoice() {
  return openVoiceSettings(tabs, voice);
}
</script>

<template>
  <div
    class="aircraft-tab-shell"
    :class="{ 'aircraft-tab-shell--finding': searchExpanded }"
    :data-aircraft-page-mode="waitingForAircraft ? 'waiting' : hasResolvedAircraftTemplate ? 'specific' : 'generic'"
    :data-aircraft-workspace="aircraftView"
    :data-mobile-aircraft-navigation="usesAircraftMobileRibbon ? 'section-ribbon' : 'search'"
  >
    <div ref="searchableContent" class="aircraft-tab-search-content">
      <div class="aircraft-page-tools" aria-label="Aircraft tools">
        <h2 class="aircraft-page-title">Aircraft</h2>
        <div
          class="aircraft-page-tool-actions"
          :class="{ 'aircraft-page-tool-actions--search-expanded': searchExpanded }"
        >
          <AircraftPageSearch
            ref="pageSearch"
            v-if="!waitingForAircraft"
            :target="searchableContent"
            :content-key="`${hasResolvedAircraftTemplate ? 'specific' : 'generic'}:${aircraftSpecific.activeProfileKey || aircraftSpecific.templateId || ''}`"
            @expanded-change="handleSearchExpanded"
            @mode-change="handleSearchMode"
            @open-command="openSearchCommand"
            @add-to-panel="addToPanel"
          />
          <button v-if="!waitingForAircraft" ref="voiceControlButton" type="button" class="aircraft-integration-guide-button ff-touch-target"
            aria-haspopup="dialog" aria-controls="aircraft-voice-control-modal" :aria-expanded="voiceControlOpen"
            aria-label="Voice commands" data-aircraft-voice-control-trigger @click="openVoiceControl">
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="2.5" width="6" height="12" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" />
            </svg>
            <span>Voice<span class="aircraft-voice-detail"> commands</span></span>
          </button>
          <button v-if="hasCdu && !waitingForAircraft" ref="cduButton" type="button" class="aircraft-integration-guide-button ff-touch-target"
            aria-haspopup="dialog" :aria-expanded="cduOpen" data-cdu-trigger aria-label="Open MCDU / CDU" @click="cduOpen = true">
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="3" width="16" height="18" rx="2" />
              <path d="M7.5 6.5h9v4.5h-9zM7.5 14.5h1.5M11.25 14.5h1.5M15 14.5h1.5M7.5 17.5h1.5M11.25 17.5h1.5M15 17.5h1.5" />
            </svg>
            <span class="aircraft-cdu-label">MCDU / CDU</span><span class="aircraft-cdu-short-label" aria-hidden="true">CDU</span>
          </button>
        </div>
      </div>
      <section v-if="waitingForAircraft" class="aircraft-welcome" aria-labelledby="aircraft-welcome-title">
        <AircraftWaitingScene class="mb-4" />
        <p class="aircraft-welcome-status" role="status">{{ status.simConnected ? 'Load an aircraft to get started' : 'Waiting for your simulator' }}</p>
        <h3 id="aircraft-welcome-title" tabindex="-1">Your aircraft controls will appear here</h3>
        <p class="aircraft-welcome-copy">Load an aircraft to see its available controls and voice commands.</p>
        <button v-if="voice.bridgeAvailable" type="button" class="ff-button-primary aircraft-welcome-voice" data-aircraft-voice-setup @click="configureVoice">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="2.5" width="6" height="12" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" />
          </svg>
          <span>{{ voice.settingsAction }}</span>
        </button>
        <p v-else class="aircraft-welcome-copy">Set up voice on your PC. View your aircraft here, or pair this device to use cockpit controls.</p>
        <button v-if="tabs.canUseStudios" type="button" class="ff-button-secondary aircraft-welcome-voice"
          data-open-studio @click="tabs.requestTabChange('panel-studio')">Open Panel Studio</button>
        <div v-if="featuredAircraft.length" class="aircraft-welcome-featured">
          <h4 id="aircraft-featured-title">{{ featuredGroup.heading }}</h4>
          <ul aria-labelledby="aircraft-featured-title">
            <li v-for="[id, name] in featuredAircraft" :key="id">{{ name }}</li>
          </ul>
        </div>
      </section>
      <div v-if="!waitingForAircraft" class="aircraft-view-bar">
        <div ref="viewButtons" class="workspace-view-switch" role="tablist" aria-label="Aircraft view" @keydown="handleViewKeydown">
          <button id="aircraft-panels-tab" type="button" role="tab" data-aircraft-view="panels"
            :aria-selected="aircraftView === 'panels'" :tabindex="aircraftView === 'panels' ? 0 : -1"
            aria-controls="aircraft-panels-view" :class="{ active: aircraftView === 'panels' }" @click="selectAircraftView('panels')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false">
              <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M11 4v16m0-8h10" />
            </svg>
            <span>Panels</span>
          </button>
          <button id="aircraft-cockpit-tab" type="button" role="tab" data-aircraft-view="controls"
            :aria-selected="aircraftView === 'controls'" :tabindex="aircraftView === 'controls' ? 0 : -1"
            aria-label="Cockpit controls" aria-controls="aircraft-cockpit-view" :class="{ active: aircraftView === 'controls' }" @click="selectAircraftView('controls')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="M4 6h6m4 0h6M4 12h6m4 0h6M4 18h10m4 0h2" />
              <circle cx="12" cy="6" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="16" cy="18" r="2" />
            </svg>
            <span>Cockpit<span class="aircraft-view-detail"> controls</span></span>
          </button>
        </div>
      </div>
      <!-- Keep setup state mounted but out of the panel layout as connections change. -->
      <PmdgSdkSetup v-if="!waitingForAircraft && ['pmdg-737', 'pmdg-777'].includes(aircraftSpecific.templateId)" v-show="aircraftView !== 'panels'"
        :key="aircraftSpecific.activeProfileKey" :family="aircraftSpecific.templateId" :profile-key="aircraftSpecific.activeProfileKey"
        :sdk-connected="aircraftSpecific.sourceStatuses.sdk === 'connected'" />
      <AircraftSpecificSection v-if="hasResolvedAircraftTemplate" v-show="aircraftView !== 'panels'"
        @panel-ready="onCockpitReady" :controls-visible="aircraftView === 'controls'" :aircraft-name="status.aircraftNameLabel">
        <template #before-controls><AircraftCommandBrowser v-if="cockpitCommandId" :command-id="cockpitCommandId" @dismiss="dismissControl" /></template>
        <template #avionics><AircraftAvionics /></template>
        <template #after-controls>
          <AircraftAvionics v-if="!hasStructuredLayout" class="mt-5" />
          <AutotaxiPanel v-if="hasTaxiAssistant" :visible="cockpitVisible" id="aircraft-page-autotaxi" class="aircraft-mobile-navigable-section mt-5" tabindex="-1" />
        </template>
      </AircraftSpecificSection>
      <div v-show="!waitingForAircraft && aircraftView === 'panels'" id="aircraft-panels-view"
        :inert="waitingForAircraft || aircraftView !== 'panels'" role="tabpanel" aria-labelledby="aircraft-panels-tab" tabindex="0">
        <h3 v-if="status.aircraftNameLabel" class="text-base font-semibold mb-1">{{ status.aircraftNameLabel }}</h3>
        <AircraftCustomPanels ref="customPanels" :active="inlinePanels || (tabs.panelShortcutOpen && !waitingForAircraft)"
          :shortcut="tabs.panelShortcutOpen" @grid-ready="revealPanelCommand" @close-shortcut="tabs.panelShortcutOpen = false" />
        <!-- Viewers without a panel library can still look up preset details and readbacks. -->
        <AircraftPresets v-if="!waitingForAircraft && !panels.canRead" />
      </div>
      <div v-if="!waitingForAircraft && !hasResolvedAircraftTemplate" id="aircraft-cockpit-view"
        v-show="aircraftView === 'controls'" :inert="aircraftView !== 'controls'" role="tabpanel" aria-labelledby="aircraft-cockpit-tab" tabindex="0">
        <AircraftCommandBrowser v-if="cockpitCommandId" :command-id="cockpitCommandId" @dismiss="dismissControl" />
        <AutopilotControlsTab>
          <template #after-controls>
            <AircraftAvionics />
            <ExteriorLightControls />
            <AutotaxiPanel v-if="hasTaxiAssistant" :visible="cockpitVisible" id="aircraft-page-autotaxi" class="aircraft-mobile-navigable-section" tabindex="-1" />
          </template>
        </AutopilotControlsTab>
      </div>
    </div>
    <AircraftVoiceControlModal
      :open="voiceControlOpen"
      @close="closeVoiceControl"
      @open-library="openVoiceCommandLibrary"
      @open-settings="configureVoice"
    />
    <AircraftControlsModal :open="controlsModalOpen" @show-control="showControl" @close="closeControlsModal" @add-to-panel="addToPanel" />
    <AircraftCduModal v-if="cduOpen" open @close="closeCdu" />
  </div>
</template>

<style scoped>
.aircraft-tab-shell { --aircraft-view-offset: 4rem; }
.aircraft-tab-shell :deep([data-aircraft-highlight]) {
  outline: 2px solid rgb(var(--primary));
  outline-offset: 2px;
}
.aircraft-view-bar {
  position: sticky;
  top: 0;
  z-index: 45;
  display: flex;
  align-items: center;
  min-height: var(--aircraft-view-offset);
  padding: .25rem 0;
  background: rgb(var(--background));
}
.aircraft-view-bar button {
  justify-content: center;
  min-height: 2.75rem;
  min-width: 9rem;
  padding-inline: 1rem;
  border-bottom-width: 3px;
  font-size: .875rem;
  white-space: nowrap;
}
.aircraft-view-bar button svg { width: 1.125rem; height: 1.125rem; pointer-events: none; }
.aircraft-view-bar button.active {
  background: rgb(var(--selection) / .22);
  border-color: rgb(var(--selection) / .55);
  border-bottom-color: rgb(var(--selection));
}
.aircraft-tab-shell :deep(.aircraft-desktop-section-anchor) {
  top: calc(var(--aircraft-view-offset) + .5rem);
}
.aircraft-tab-shell :deep(.aircraft-mobile-navigable-section),
.aircraft-tab-shell :deep(.pmdg-mobile-navigable-section),
.aircraft-tab-shell :deep(.pmdg777-mobile-navigable-section),
.aircraft-tab-shell :deep(.controls-section) {
  scroll-margin-top: calc(4.5rem + var(--aircraft-view-offset));
}
.aircraft-tab-shell--finding .aircraft-view-bar { position: static; }
.aircraft-tab-shell--finding .aircraft-page-tools {
  position: sticky;
  top: 0;
  z-index: 60;
  background: rgb(var(--background));
}
@media (max-width: 400px) {
  .aircraft-page-tool-actions:has([data-cdu-trigger]) .aircraft-integration-guide-button { gap: .3rem; padding-inline: .45rem; }
  .aircraft-page-tool-actions:has([data-cdu-trigger]):not(.aircraft-page-tool-actions--search-expanded) .aircraft-voice-detail { display: none; }
}
@media (max-width: 760px) {
  .aircraft-view-bar .workspace-view-switch { display: flex; width: 100%; }
  .aircraft-view-bar button { flex: 1 1 auto; min-width: 0; padding-inline: .6rem; }
}
.aircraft-welcome {
  max-width: 54rem;
  margin: 2rem auto;
  padding: clamp(1.25rem, 4vw, 3rem);
  border: 1px solid rgb(var(--border) / 0.65);
  border-radius: 12px;
  background: rgb(var(--panel) / 0.7);
}
.aircraft-welcome-status {
  margin: 0 0 1rem;
  color: rgb(var(--primary));
  font-size: 0.8125rem;
  font-weight: 600;
}
.aircraft-welcome h3 {
  max-width: 28rem;
  color: rgb(var(--foreground));
  font-size: clamp(1.5rem, 3vw, 2rem);
  font-weight: 650;
  line-height: 1.2;
}
.aircraft-welcome-copy {
  max-width: 38rem;
  margin: 1rem 0;
  color: rgb(var(--muted-foreground));
  font-size: 0.875rem;
  line-height: 1.6;
}
.aircraft-welcome-voice { vertical-align: top; min-height: 3rem; gap: 0.6rem; margin: 0.25rem 0 1rem; padding: 0.75rem 1.1rem; font-size: 0.9375rem; }
.aircraft-welcome-voice + .aircraft-welcome-voice { margin-inline-start: .5rem; }
.aircraft-welcome-voice svg { width: 1.125rem; height: 1.125rem; flex: none; }
@media (max-width: 600px) { .aircraft-welcome-voice { width: 100%; } .aircraft-welcome-voice + .aircraft-welcome-voice { margin-inline-start: 0; } }
.aircraft-welcome-featured { margin: 1.25rem 0; }
.aircraft-welcome-featured h4 { color: rgb(var(--foreground)); font-size: 1rem; font-weight: 600; }
.aircraft-welcome-featured ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.65rem 1.5rem; margin: 0.75rem 0 0; padding: 0; list-style: none; color: rgb(var(--foreground)); font-size: 0.9375rem; font-weight: 500; line-height: 1.5; }

.aircraft-page-tools {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid rgb(var(--border) / 0.55);
}

.aircraft-page-title {
  margin: 0;
  color: rgb(var(--foreground));
  font-size: 1rem;
  font-weight: 650;
}

.aircraft-page-tool-actions {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 0.4rem;
}

.aircraft-page-tool-actions--search-expanded {
  display: contents;
}

.aircraft-tab-shell--finding .aircraft-page-tools { flex-wrap: wrap; }
.aircraft-tab-shell--finding .aircraft-page-title { flex: 1 1 auto; }

.aircraft-page-tool-actions > .aircraft-find {
  min-width: 0;
  margin-left: auto;
}

.aircraft-cdu-short-label {
  display: none;
}

.aircraft-page-tool-actions > .aircraft-find--expanded {
  order: 10;
  width: 100%;
  max-width: none;
  flex: 1 1 100%;
}

.aircraft-integration-guide-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 2.75rem;
  padding: 0.4rem 0.7rem;
  border: 1px solid rgb(var(--border) / 0.65);
  border-radius: 6px;
  background: rgb(var(--panel) / 0.7);
  color: rgb(var(--foreground));
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}

.aircraft-integration-guide-button:hover {
  border-color: rgb(var(--border-strong) / 0.8);
  background: rgb(var(--panel-elevated) / 0.7);
  color: rgb(var(--foreground));
}

/* The family owns its control groups. The workspace does not need another
   elevated card around the entire cockpit. Keep overflow visible for its nav. */
.aircraft-tab-shell :deep(#aircraft-specific-section) {
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  overflow: visible;
  border: 0;
  border-radius: 0;
  background: transparent !important;
  box-shadow: none;
}
.aircraft-tab-shell:not([data-aircraft-workspace="controls"]) :deep(#aircraft-specific-section) {
  padding: 0;
  gap: 0;
}

.aircraft-tab-shell :deep([data-aircraft-template]) {
  min-width: 0;
}

@media (min-width: 761px) and (pointer: fine), (min-width: 761px) and (min-height: 501px) {
  .aircraft-tab-shell :deep(.aircraft-mobile-navigable-section),
  .aircraft-tab-shell :deep(.pmdg-mobile-navigable-section),
  .aircraft-tab-shell :deep(.controls-section),
  .aircraft-tab-shell :deep(#aircraft-page-presets),
  .aircraft-tab-shell :deep(#aircraft-page-avionics) {
    scroll-margin-top: calc(4.5rem + var(--aircraft-view-offset));
  }
}

@media (max-width: 1100px), (max-height: 500px) and (pointer: coarse) {
  .aircraft-page-tools {
    gap: 0.6rem;
  }

  .aircraft-page-tool-actions {
    width: auto;
    flex: 1;
  }
}

@media (pointer: coarse) {
  .aircraft-integration-guide-button {
    min-height: var(--ff-touch-target-flight);
  }
}

@media (max-width: 760px), (max-height: 500px) and (pointer: coarse) {
  .aircraft-view-bar button { padding-inline: .3rem; font-size: .8125rem; gap: .3rem; }
  .aircraft-view-detail { display: none; }
  .aircraft-page-tools {
    padding-bottom: 0.5rem;
    gap: 0;
  }

  .aircraft-page-title {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .aircraft-page-tool-actions {
    width: 100%;
    align-items: stretch;
    justify-content: flex-start;
    gap: 0.4rem;
    flex-wrap: wrap;
  }

  .aircraft-page-tool-actions > .aircraft-find {
    margin-left: 0;
    margin-right: auto;
  }

  .aircraft-cdu-label {
    display: none;
  }

  .aircraft-cdu-short-label {
    display: inline;
  }

  .aircraft-integration-guide-button {
    min-height: 2.75rem;
    padding-inline: 0.55rem;
    font-size: 0.75rem;
  }

  .aircraft-page-tool-actions--search-expanded
    > .aircraft-integration-guide-button:not([data-aircraft-voice-control-trigger]) {
    display: none;
  }

  .aircraft-page-tool-actions--search-expanded > .aircraft-find {
    flex: 1 0 100%;
    width: 100%;
  }

  .aircraft-tab-shell--finding .aircraft-page-tools {
    position: sticky;
    top: 0;
    z-index: 55;
    background: rgb(var(--background));
  }

  .aircraft-tab-shell--finding :deep(.aircraft-section-ribbon-anchor),
  .aircraft-tab-shell--finding :deep(.pmdg-mobile-section-ribbon-anchor) {
    position: static;
  }

  .aircraft-tab-shell :deep([data-aircraft-template]) {
    padding-top: 0.5rem;
    padding-inline: 0;
  }

  .aircraft-tab-shell :deep([data-aircraft-template] > :not([hidden]) ~ :not([hidden])) {
    margin-top: 0.75rem;
  }
}
@media (max-width: 395px) {
  .aircraft-view-bar button svg { display: none; }
}
</style>
