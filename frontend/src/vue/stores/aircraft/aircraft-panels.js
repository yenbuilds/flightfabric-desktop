import { computed, inject, onScopeDispose, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { readStorageValue, writeStorageValue } from '../../../app/browser-environment.js';
import { createDefaultApproachPanel, isGridCommand, panelNameKey, createDefaultSystemPanels } from '../../../aircraft/panels/panel-layout.js';
import { createDefaultGuidancePanel, integratedCduName } from '../../aircraft-specific/panel-templates.js';
import { useTabsStore } from '../shell/tabs.js';
import { useAircraftControlsStore, usePanelCatalogueStore } from './aircraft-controls.js';

export const PANEL_STUDIO = Symbol('panel-studio');
export function usePanelWorkspace() {
  return inject(PANEL_STUDIO, null) ?? {
    controls: useAircraftControlsStore(), library: useAircraftPanelsStore(), studio: false,
  };
}

export const useAircraftPanelsStore = defineStore('aircraftPanels', () => createPanelLibrary(false));
export const usePanelStudioStore = defineStore('panelStudio', () => createPanelLibrary(true));

// The PC owns each list and its revision. Selection and startup pins are local.
// Never replay an edit on reconnect, even when a save may have reached disk.
function createPanelLibrary(studio) {
  const controls = studio ? usePanelCatalogueStore() : useAircraftControlsStore();
  const tabs = useTabsStore();
  const pinnedId = ref(''), editing = ref(false), showRequested = ref(false);
  let startedFor = '', rememberedId = '', openPinned = false;
  const modelKey = computed(() => {
    const catalogue = controls.aircraftCommandCatalogue;
    return catalogue.panelProfileKey || catalogue.profileKey;
  });
  const catalogueKey = computed(() => controls.aircraftCommandCatalogue.studioProfileKey || modelKey.value);
  // Change the model and its library together. Studio drafts follow the
  // model, while saves, broadcasts and revision checks follow the library.
  const design = studio ? ref({ modelKey: '', libraryKey: '' }) : null;
  const profileKey = studio ? computed(() => design.value.modelKey) : catalogueKey;
  const libraryKey = studio ? computed(() => design.value.libraryKey) : catalogueKey;
  // A family shares saved designs. Its models can have different default
  // panels, so each device keeps its original per-model selection and pin.
  const deviceKey = studio ? profileKey : modelKey;
  const profileRevision = computed(() => controls.aircraftCommandCatalogue.profileRevision);
  const scope = ref('read-only');
  const canEdit = computed(() => scope.value === 'full-control');
  const paired = computed(() => !studio && scope.value === 'aircraft-control');
  const canRead = computed(() => canEdit.value || paired.value);
  const panelNavigationReason = computed(() => canRead.value && editing.value ? 'Finish editing your panel first.' : '');
  const savedPanels = ref([]), revision = ref(null), selectedId = ref('');
  // My Panels = savedPanels, the only data the PC reads and writes.
  // Default Panels = shipped definitions for the current aircraft.
  // The merged list is for navigation only. Never seed the PC library from it.
  const loaded = computed(() => canRead.value && revision.value !== null
    && catalogueKey.value === profileKey.value);
  // The aircraft inventory outlives individual connections. Use it for geometry
  // only. The grid still resolves every input against the live command store.
  const layoutCommands = computed(() => {
    const { inventory, commands } = controls.aircraftCommandCatalogue;
    if (!inventory.length) return commands;
    return { ...Object.fromEntries(inventory.map(item => [item.id, item])), ...commands };
  });
  const guidance = computed(() => loaded.value ? createDefaultGuidancePanel({
    configurationId: controls.aircraftCommandCatalogue.configurationId,
    commands: layoutCommands.value,
  }) : null);
  const groups = computed(() => {
    if (!loaded.value) return [];
    function action(id) {
      const item = layoutCommands.value[id];
      return isGridCommand(item) ? item : null;
    }
    function asDefaultPanel(panel) {
      // Saved IDs cannot contain a colon. Keep pins independent of list order.
      return { ...panel, id: 'builtin:' + panel.defaultPanelKey, isDefaultPanel: true };
    }
    // Presets use the same stable geometry as other panels. Personal presets
    // only enter the catalogue through the current client's live commands.
    const { systems, tablet } = createDefaultSystemPanels(action, guidance.value, layoutCommands.value);
    const cdu = !studio && integratedCduName(controls.aircraftCommandCatalogue.configurationId);
    const focused = [guidance.value, cdu && { defaultPanelKey: 'cdu', name: cdu },
      ...systems, createDefaultApproachPanel(action, guidance.value)].filter(Boolean);
    return [
      { label: 'My Panels', panels: savedPanels.value },
      { label: 'Default Panels', panels: [
        ...focused.map(asDefaultPanel),
        ...tablet.map(panel => ({ ...asDefaultPanel(panel), deviceHint: 'Best on tablet' })),
      ] },
    ].filter(group => group.panels.length);
  });
  const available = computed(() => groups.value.flatMap(group => group.panels));
  // A CDU takes over the whole screen. Never open it just because the
  // guidance grid is unavailable while the aircraft is connecting.
  const selected = computed(() => available.value.find(panel => panel.id === selectedId.value)
    || available.value.find(panel => panel.defaultPanelKey !== 'cdu') || available.value[0]);
  const busy = ref(false), error = ref('');
  const designPreference = computed(() => 'ff_panel_studio_selection:' + libraryKey.value);
  const preference = computed(() => studio ? designPreference.value : 'ff_aircraft_panel_v1:' + deviceKey.value);
  let send, pending, sequence = 0, opened = false;

  // The handle follows this browser across aircraft.
  const sideKey = studio ? 'ff_panel_studio_handle_side' : 'ff_aircraft_panel_handle_side';
  const savedSide = readStorageValue(sideKey);
  const handleSide = ref(savedSide === 'left' || savedSide === 'right' ? savedSide : 'top');
  // A paired screen keeps its lock through panel switches and reconnects.
  // Ignore older desktop preferences without clearing paired browser storage.
  const lockKey = 'ff_aircraft_panels_locked';
  const locked = ref(!studio && readStorageValue(lockKey) === '1');
  const controlsLocked = computed(() => paired.value && locked.value);
  // Touch feedback belongs to this screen. Never vibrate on telemetry,
  // remote selection, voice commands or a restored panel.
  const hapticsKey = 'ff_aircraft_panel_haptics';
  const haptics = ref(!studio && readStorageValue(hapticsKey) === '1');
  function toggleHaptics() {
    if (studio || !canRead.value) return false;
    haptics.value = !haptics.value;
    return writeStorageValue(hapticsKey, haptics.value ? '1' : '0');
  }
  function pulse() {
    if (!haptics.value || !canRead.value) return;
    try { globalThis.navigator?.vibrate?.(8); } catch { /* Optional device feedback. */ }
  }
  function toggleLock() {
    if (!paired.value) return false;
    locked.value = !locked.value;
    return writeStorageValue(lockKey, locked.value ? '1' : '0');
  }
  function chooseHandleSide(side) {
    if (!canRead.value || !['left', 'top', 'right'].includes(side)) return false;
    handleSide.value = side;
    return writeStorageValue(sideKey, side);
  }

  // A device can keep a particular panel on its phone or tablet grid through
  // rotation. This is a local preference, independent of the shared design.
  const layoutChoice = ref('auto');
  const fitChoice = ref('auto');
  const layoutKey = computed(() => selected.value?.layout
    ? (studio ? 'ff_panel_studio_layout:' : 'ff_aircraft_panel_layout:') + JSON.stringify([deviceKey.value, selected.value.id]) : '');
  watch(layoutKey, key => {
    const saved = key && readStorageValue(key);
    layoutChoice.value = saved === 'phone' || saved === 'tablet' ? saved : 'auto';
    const fit = key && readStorageValue(key + ':fit');
    fitChoice.value = fit === 'exact' || fit === 'comfort' ? fit : 'auto';
  }, { flush: 'sync' });
  function chooseLayout(choice) {
    if (!canRead.value || !layoutKey.value || !['auto', 'phone', 'tablet'].includes(choice)) return false;
    layoutChoice.value = choice;
    return writeStorageValue(layoutKey.value, choice);
  }
  function chooseFit(choice) {
    if (!canRead.value || !layoutKey.value || !['auto', 'exact', 'comfort'].includes(choice)) return false;
    fitChoice.value = choice;
    return writeStorageValue(layoutKey.value + ':fit', choice);
  }

  const pinKey = computed(() => 'ff_aircraft_panel_start:' + deviceKey.value);
  function togglePin() {
    if (!paired.value || !selected.value) return false;
    const id = pinnedId.value === selected.value.id ? '' : selected.value.id;
    if (!writeStorageValue(pinKey.value, id)) return false;
    cancelStartupNavigation();
    rememberedId = selectedId.value = selected.value.id;
    pinnedId.value = id;
    return true;
  }
  function showPanel(name) {
    if (studio || !canRead.value || revision.value === null || busy.value) return 'Open Panels when the aircraft is ready.';
    if (panelNavigationReason.value) return panelNavigationReason.value;
    const normalize = value => panelNameKey(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const spoken = normalize(name);
    const find = value => {
      const matches = available.value.filter(panel => value && normalize(panel.name) === value);
      const saved = matches.filter(panel => !panel.isDefaultPanel);
      return saved.length ? saved : matches;
    };
    // "My" can be part of the saved name. Only drop it when no full name matches.
    let matches = find(spoken);
    if (!matches.length && spoken.startsWith('my ')) matches = find(spoken.slice(3));
    if (matches.length !== 1) return matches.length ? 'More than one panel matched.' : 'No panel matched this aircraft.';
    if (!tabs.requestTabChange('autopilot')) return 'Finish the current task before switching panels.';
    select(matches[0].id);
    showRequested.value = true;
    return '';
  }
  function select(id) {
    if (!available.value.some(panel => panel.id === id)) return;
    cancelStartupNavigation();
    rememberedId = selectedId.value = id;
    writeStorageValue(preference.value, id);
  }
  function settle(success, reason = '') {
    if (!success) cancelStartupNavigation();
    const owner = pending;
    pending = null;
    if (owner) clearTimeout(owner.timer);
    busy.value = false;
    error.value = reason;
    owner?.resolve(success);
  }
  function retire() {
    if (!studio) tabs.panelShortcutOpen = false;
    settle(false);
    if (studio) controls.replaceCatalogue(null);
    savedPanels.value = [];
    revision.value = null;
    selectedId.value = pinnedId.value = '';
    showRequested.value = false;
  }
  function request(edit) {
    if (pending || !send || !canRead.value || !profileKey.value || (!studio && !Number.isSafeInteger(profileRevision.value))
      || (edit && (!canEdit.value || revision.value === null || edit.revision !== revision.value))) {
      return Promise.resolve(false);
    }
    const requestId = (studio ? 'studio-' : 'panels-') + ++sequence;
    return new Promise(resolve => {
      const owner = { requestId, resolve, saving: !!edit };
      openPinned = !edit && !tabs.panelShortcutOpen && !!pinnedId.value && startedFor !== deviceKey.value;
      pending = owner;
      busy.value = true;
      error.value = '';
      const fail = () => {
        if (pending !== owner) return;
        revision.value = null;
        settle(false, edit ? 'Save unconfirmed. Reload panels to check what was saved.' : 'Could not load panels. Check the connection.');
      };
      owner.timer = setTimeout(fail, 8000);
      try {
        const type = studio ? (edit ? 'savePanelStudio' : 'requestPanelStudio')
          : (edit ? 'saveAircraftPanels' : 'requestAircraftPanels');
        if (!send({ type, requestId, profileKey: libraryKey.value,
          ...(studio && profileKey.value !== libraryKey.value ? { modelKey: profileKey.value } : {}),
          ...(!studio ? { profileRevision: profileRevision.value } : {}), ...edit })) fail();
      } catch { fail(); }
    });
  }
  function chooseAircraft(key, owner = key) {
    // A different design supersedes a read, but an accepted save owns its
    // acknowledgement. The server checks the bundled and validated local keys.
    if (!studio || !canEdit.value || !key || !owner || pending?.saving) return false;
    if (profileKey.value === key && libraryKey.value === owner) return true;
    design.value = { modelKey: key, libraryKey: owner };
    return true;
  }
  function open() {
    opened = true;
    if (revision.value === null) return request();
    return Promise.resolve(true);
  }
  function save(next, baseRevision, owner = libraryKey.value) {
    if (owner !== libraryKey.value) return Promise.resolve(false);
    if (!Array.isArray(next) || next.some(panel => typeof panel?.id !== 'string' || panel.isDefaultPanel || panel.id.startsWith('builtin:'))) {
      return Promise.resolve(false);
    }
    if (new Set(next.map(panel => panel.id)).size !== next.length) {
      error.value = 'Could not assign a unique panel ID. Save again to retry.';
      return Promise.resolve(false);
    }
    return request({ panels: next, revision: baseRevision });
  }
  function connect(nextScope, sender) {
    retire();
    scope.value = nextScope;
    send = sender;
    restore();
  }
  // The library and live capabilities can arrive in either order. Open once
  // when the pinned panel is ready, unless the user has already navigated.
  function cancelStartupNavigation() {
    openPinned = false;
  }
  if (!studio) watch(() => selected.value?.id, id => {
    if (!openPinned || !id || id !== pinnedId.value) return;
    openPinned = false;
    if (!editing.value && tabs.activeTabId !== 'panel-studio'
        && tabs.requestTabChange('autopilot')) showRequested.value = true;
  }, { flush: 'sync' });
  watch(() => tabs.activeTabId, cancelStartupNavigation, { flush: 'sync' });
  if (!studio) watch(() => tabs.panelShortcutOpen, cancelStartupNavigation, { flush: 'sync' });
  function restore() {
    if (!canRead.value || !profileKey.value) return;
    if (studio) {
      if (opened) open();
      return;
    }
    pinnedId.value = paired.value ? readStorageValue(pinKey.value) || '' : '';
    // Designs saved before a flight should be discoverable by voice. Use the
    // Studio selection only as a hint that a library exists, never as a pin.
    if (opened || pinnedId.value || (canEdit.value &&
        (readStorageValue(preference.value) || readStorageValue(designPreference.value)))) open();
  }
  watch([deviceKey, libraryKey, profileRevision], ([model, library], [previousModel, previousLibrary]) => {
    if (model !== previousModel || library !== previousLibrary) { startedFor = rememberedId = ''; }
    retire();
    restore();
  }, { flush: 'sync' });
  onScopeDispose(retire);

  function receive(message) {
    if (!canRead.value) return;
    const reply = !!message.requestId;
    // The first Studio save may arrive while flying, before Custom panels
    // has ever been opened. Only the PC needs that broadcast for voice.
    if (!opened && (reply || studio || !canEdit.value || message.studio)) return;
    if (reply && (message.requestId !== pending?.requestId || !!message.studio !== studio)) return;
    // A matching live broadcast can refresh the library after it is open.
    // It cannot supply the design catalogue or acknowledge a studio request.
    if (studio && !reply && revision.value === null) return;
    const needsCatalogue = studio && reply && !pending.saving;
    const applicable = message.profileKey === libraryKey.value && (studio || message.profileRevision === profileRevision.value)
      && (!studio || !reply || (message.modelKey ?? message.profileKey) === profileKey.value)
      && (!needsCatalogue || Array.isArray(message.catalogue?.commands))
      && Number.isSafeInteger(message.revision) && Array.isArray(message.panels);
    if (needsCatalogue && applicable) controls.replaceCatalogue({ ...message.catalogue, profileKey: profileKey.value });
    if (applicable && (revision.value === null || message.revision > revision.value)) {
      savedPanels.value = message.panels;
      revision.value = message.revision;
      const startup = startedFor !== deviceKey.value;
      // Only saved panels can be deleted by a library update. A built-in
      // panel may be temporarily absent while its commands are unavailable.
      if (pinnedId.value && !pinnedId.value.startsWith('builtin:') && !savedPanels.value.some(p => p.id === pinnedId.value)) {
        pinnedId.value = '';
        writeStorageValue(pinKey.value, '');
      }
      if (!selectedId.value) selectedId.value = (startup && pinnedId.value) || rememberedId || readStorageValue(preference.value);
      if (!selectedId.value?.startsWith('builtin:')) selectedId.value = selected.value?.id || '';
      rememberedId = selectedId.value;
      startedFor = deviceKey.value;
    }
    if (!reply) return;
    if (message.error || !applicable) {
      const reasons = {
        conflict: 'This layout changed elsewhere. Review the latest panels before saving.',
        invalid: 'Check panel names, controls and layout limits.',
        profile: studio ? 'Choose an installed aircraft.' : 'The aircraft changed. Reload its panels.',
      };
      settle(false, reasons[message.error] || 'Could not access panels on the PC. Check the file and try again.');
    } else settle(true);
  }
  return { profileKey, libraryKey, profileRevision, canRead, canEdit, paired, busy, error, savedPanels, revision, layoutCommands, guidance, groups, available, selected,
    select, open, save, connect, receive, chooseAircraft, pinnedId, togglePin, layoutChoice, chooseLayout, fitChoice, chooseFit,
    handleSide, chooseHandleSide, controlsLocked, toggleLock, haptics, toggleHaptics, pulse,
    showPanel, showRequested, editing, panelNavigationReason, cancelStartupNavigation };
}
