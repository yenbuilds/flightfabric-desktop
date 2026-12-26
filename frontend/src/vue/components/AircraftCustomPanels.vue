<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { getUiHelpers } from '../../../app-shared.js';
import { containDialogFocus } from '../../ui/dialog-focus.js';
import { usePanelWorkspace } from '../stores/aircraft-panels.js';
import { AIRCRAFT_COMMAND_GROUP_LABELS } from '../stores/aircraft-controls.js';
import { usePanelReadings } from '../composables/usePanelReadings.js';
import { useDocumentEvent } from '../composables/useDocumentEvent.js';
import { useStatusStore } from '../stores/status.js';
import AircraftPanelSwitcher from './AircraftPanelSwitcher.vue';
import AircraftCduModal from './AircraftCduModal.vue';
import {
  arrange, canHoldToActivate, copyLayout, fitsSize, isGridCommand, limits, requiresPanelHold,
  nextTile, panelFaces, panelNameConflict, readPanelFile, resizedBox, sizesFor, styles, writePanelFile,
} from '../../aircraft/panel-layout.js';
import AircraftCommandBrowser from './AircraftCommandBrowser.vue';

const AircraftPanelGrid = defineAsyncComponent(() => import('./AircraftPanelGrid.vue'));

const props = defineProps({ active: Boolean, shortcut: Boolean, aircraftName: String, standalone: Boolean });
const emit = defineEmits(['close-shortcut']);
const { controls, library, studio } = usePanelWorkspace();
// The offline demo combines the editor and simulated controls on one page.
const authoring = computed(() => library.canEdit && (studio || props.standalone));
const status = useStatusStore();
const panelOptions = ref(null), newPanelDialog = ref(null);
const selected = ref(-1), cell = ref(null), candidate = ref(''), replacement = ref(-1);
const override = ref(''), expanded = ref(false), fileInput = ref(null), importError = ref('');
const preferenceWarning = ref('');
let importRevision = 0;
function retireImport() {
  importRevision++;
  importError.value = '';
}
const root = ref(null), panelStrip = ref(null), nameInput = ref(null), searchInput = ref(null);
const editorGrid = ref(null);
const inspector = ref(null), floatingTools = ref(false);
const discardDialog = ref(null), deleteDialog = ref(null);
const query = ref(''), group = ref(''), offered = ref(''), notice = ref('');
const dragging = ref(''), preview = ref(false);
// Leaving a view or changing aircraft keeps each unsaved draft with its
// original profile. Nothing in the editor submits a simulator command.
const drafts = reactive(new Map());
const draft = computed(() => drafts.get(library.profileKey));
const screen = computed(() => draft.value?.screen);
const chosen = computed(() => draft.value?.layout?.items[selected.value]);
const chosenId = computed(() => draft.value?.commandIds[selected.value]);
const sizes = id => sizesFor(id, action(id)?.input?.kind);
const sizeOptions = computed(() => chosen.value ? sizes(chosenId.value).map(([w,h]) => ({
  w, h, box: resizedBox(draft.value.layout.items, screen.value, selected.value, w, h),
})) : []);
const editingGrid = computed(() => !!draft.value?.layout);
const pageVisible = ref(true);
const cduSelected = computed(() => library.selected?.defaultPanelKey === 'cdu');
const showReadings = computed(() => {
  if (!props.active || !pageVisible.value || !library.canRead) return false;
  if (library.canEdit && draft.value) return editingGrid.value;
  return !!library.selected && !cduSelected.value;
});
const guidance = computed(() => library.guidance);
const holdRequired = computed(() => requiresPanelHold(chosenId.value) || guidance.value?.instruments[chosenId.value]?.toggle === 'hold');
const { instruments, readings } = usePanelReadings(showReadings, guidance, studio ? controls : null);
const fullScreen = computed(() => props.shortcut || (expanded.value && props.active));
// The shortcut has no surrounding toolbar. Keep an exit available while the
// library loads, including a failed read or an aircraft with no panels.
const immersive = computed(() => props.shortcut || (fullScreen.value && !!library.selected && !(library.canEdit && library.editing)));
const shortcutWithoutPanel = computed(() => props.shortcut && (!props.active || !library.selected));
// Reload disappears during a retry. Keep Escape and Tab inside the viewer.
const shortcutExit = ref(null);
watch([shortcutExit, () => library.busy], ([exit]) => {
  exit?.focus({ preventScroll: true });
}, { flush:'post' });
const compact = () => typeof window !== 'undefined' && window.innerWidth < 680;
watch(() => !!draft.value || !!offered.value, value => { library.editing = value; }, { flush:'sync' });
onBeforeUnmount(() => { library.editing = false; importRevision++; });
watch([() => props.active, () => library.profileKey, () => library.profileRevision, () => library.canEdit], () => {
  retireImport();
  discardDialog.value?.close();
  closeMenus();
  expanded.value = false;
}, { flush: 'sync' });
watch(() => library.selected?.id, id => {
  retireImport();
  preferenceWarning.value = '';
  override.value = '';
  closeMenus();
  if (!id) expanded.value = false;
}, { flush: 'sync' });
// Enter on selection or a navigation request (pin or voice), even if the
// same unit was just closed. Finishing a draft is not a navigation request.
watch([() => props.active && cduSelected.value, () => library.showRequested], ([selected, requested], [wasSelected]) => {
  if (selected && (!wasSelected || requested) && !props.shortcut && !library.editing) expanded.value = true;
}, { immediate: true });
function selectPanel(id) {
  library.select(id);
  panelSearch.value = '';
  if (cduSelected.value) expanded.value = true;
}
// A different panel can be much shorter, or start with different controls.
watch(() => library.selected?.id, () => {
  if (immersive.value && root.value) root.value.scrollTop = 0;
}, { flush: 'post' });

function exitFullScreen() {
  if (props.shortcut) return emit('close-shortcut');
  const restoreButton = immersive.value;
  expanded.value = false;
  if (restoreButton) nextTick(() => {
    if (!props.active || expanded.value) return;
    // Moving the panel out of the scroller can reset the old scroll position.
    // Bring the toolbar back below the aircraft tabs, with the grid in view.
    root.value?.scrollIntoView({ block:'start', behavior:'instant' });
    const target = root.value?.querySelector('[data-panel-full]') ?? root.value?.querySelector('[data-panel-selected]');
    target?.focus({ preventScroll:true });
  });
}

// Full-screen panels cover the rest of the app. Keep keyboard navigation
// inside them, leaving the switcher and instrument dialogs to the browser.
function containTab(event) {
  if (!fullScreen.value || event.defaultPrevented || event.target.closest('dialog')) return;
  containDialogFocus(event, root.value);
  // The focus trap keeps the page still, but a wrapped control can be
  // outside the panel's own viewport in a long or wide layout.
  if (event.defaultPrevented) document.activeElement?.scrollIntoView({ block:'nearest', inline:'nearest', behavior:'instant' });
}
// Closing a draft or undoing list conversion removes the editor's exit
// button. Do not accidentally leave the start page or a list full screen.
watch([editingGrid, () => library.revision], ([editing, revision], [wasEditing]) => {
  if (revision === null || (wasEditing && !editing)) expanded.value = false;
});

function onEscape(event) {
  // Native dialogs own Escape while entering a target or choosing a panel.
  if (fullScreen.value && !event.target.closest('dialog')) exitFullScreen();
}

function clearSelection() {
  floatingTools.value = false;
  selected.value = replacement.value = -1;
  candidate.value = '';
  cell.value = null;
  notice.value = '';
}
function revealTile(index, focus = true) {
  nextTick(() => {
    if (!props.active || selected.value !== index) return;
    const tile = root.value?.querySelector('[data-tile="' + index + '"]');
    tile?.scrollIntoView({ block:'nearest', inline:'nearest', behavior:'instant' });
    if (focus) tile?.focus({ preventScroll:true });
  });
}
function setScreen(key) {
  draft.value.screenChosen = true;
  if (draft.value.screen === key) return;
  // The same tile owns both rectangles. A pending drop, however, belongs
  // only to the grid on which it was started.
  const index = selected.value;
  clearSelection();
  draft.value.screen = key;
  selected.value = index;
  if (index >= 0) revealTile(index, false);
}
// A parked page can return with the same aircraft and layout. Retire its
// unsent controls separately from the user's in-progress layout edits.
const formSession = ref(0);
const panelKey = computed(() => {
  const panel = library.selected;
  return panel && JSON.stringify([library.profileKey, library.profileRevision, panel.id, panel.commandIds]);
});
// Retire the instruments on lock or page hide while keeping their scroller.
const inputKey = computed(() => formSession.value + ':' + library.controlsLocked);
// Touch can leave :focus-visible on a numeric field or a dialog's return target.
// Keep native focus in place. Tab can enter the board from outside the viewer.
const touchInput = ref(typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches);
useDocumentEvent('keydown', event => {
  if (event.key === 'Tab' || !event.target.matches?.('input, textarea')) touchInput.value = false;
}, true);
// A PC edit can replace the entire form between touchstart and the browser's
// click. Only the original button can accept that click, even at the same spot.
let pressedButton = null;
function rememberPress(event) {
  if (!event.isPrimary) return;
  touchInput.value = event.pointerType === 'touch';
  pressedButton = event.target.closest('[data-panel-command] button');
}
function checkPress(event) {
  if (!event.detail && !event.pointerType) return; // Keyboard or assistive activation.
  const original = pressedButton;
  pressedButton = null;
  const button = event.target.closest('[data-panel-command] button');
  if (button && button !== original) {
    event.preventDefault();
    event.stopPropagation();
  }
}
const changed = computed(() => draft.value && draft.value.revision !== library.revision);
const existing = computed(() => draft.value && library.savedPanels.find(p => p.id === draft.value.id));
const editorTitle = computed(() => existing.value ? `Edit ${existing.value.name}` : draft.value?.copy ? 'Edit copy' : 'New panel');
const deleteTitle = computed(() => existing.value && `Delete “${existing.value.name}”?`);
function panelCommands(search = '', system = '') {
  return controls.findAircraftCommands(search, { includePresets: editingGrid.value, group: system }).filter(isGridCommand);
}
const actions = computed(() => panelCommands());
const groups = computed(() => [...new Set(actions.value.map(item => item.group).filter(Boolean))]);
const matches = computed(() => panelCommands(query.value, group.value));
const results = ref(null);
watch([query,group], () => {
  if (results.value) results.value.scrollTop = 0;
}, { flush:'post' });
function clearFilters() {
  query.value = group.value = '';
  searchInput.value?.focus();
}
const listControls = [
  ['flightGuidance.heading.set', 'Heading'], ['flightGuidance.altitude.set', 'Altitude'],
  ['lights.landing.set', 'Landing lights'],
];
const availableListControls = computed(() => listControls.filter(([id]) => action(id)));
const basicIds = computed(() => availableListControls.value.map(([id]) => id));
const listSummary = computed(() => new Intl.ListFormat('en').format(
  availableListControls.value.map(([, name]) => name.toLowerCase())));
const omitted = computed(() => listControls.filter(([id]) => !action(id)).map(([, name]) => name).join(', '));
function controlCount(panel) {
  const count = panel.commandIds.length;
  return count === 1 ? '1 control' : count + ' controls';
}
function closeMenus() {
  panelOptions.value?.close();
  newPanelDialog.value?.close();
  deleteDialog.value?.close();
}
function showMenu(dialog, event) {
  retireImport();
  event.currentTarget.focus({ preventScroll: true });
  dialog.showModal();
}
const libraryFull = computed(() => library.savedPanels.length >= limits.panels);
const panelSearch = ref('');
const searchable = computed(() => studio && library.available.length > 10);
const visibleGroups = computed(() => {
  const term = panelSearch.value.trim().toLowerCase();
  if (!searchable.value || !term) return library.groups;
  return library.groups.map(group => ({
    ...group,
    panels: group.panels.filter(panel => (panel.title || panel.name).toLowerCase().includes(term)),
  })).filter(group => group.panels.length);
});
watch([searchable, () => library.profileKey, () => props.active, () => library.editing, expanded], () => {
  panelSearch.value = '';
});
const panelFull = computed(() => draft.value?.commandIds.length >= limits.controls);
const placementNotice = computed(() => notice.value || (panelFull.value && candidate.value
  ? 'Panel full. Choose a control to replace with ' + label(candidate.value) + '.' : ''));
const validation = computed(() => {
  const panel = draft.value;
  if (!panel) return '';
  if (!panel.name.trim()) return 'Name this panel.';
  if (panelNameConflict(library.savedPanels, panel)) return 'Choose a different name.';
  if (!panel.commandIds.length) return 'Add a control to save this panel.';
  return '';
});

function action(id) {
  const item = controls.getAircraftCommand(id);
  return isGridCommand(item) ? item : null;
}
function label(id) {
  return action(id)?.label || controls.aircraftCommandCatalogue.inventory.find(item => item.id === id)?.label || 'Saved control';
}
function resetEditorTools() {
  query.value = group.value = offered.value = notice.value = dragging.value = '';
  clearSelection();
  closeMenus();
  preview.value = false;
}
watch(() => props.active, (active, _, cleanup) => {
  if (!active && floatingTools.value) clearSelection();
  if (!active) return;
  pageVisible.value = !document.hidden;
  library.open();
  function suspend() {
    pageVisible.value = false;
    formSession.value++;
    retireImport();
  }
  function visibilityChanged() {
    if (document.hidden) suspend();
    else pageVisible.value = true;
  }
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', visibilityChanged);
  document.addEventListener('visibilitychange', visibilityChanged);
  cleanup(() => {
    window.removeEventListener('pagehide', suspend);
    window.removeEventListener('pageshow', visibilityChanged);
    document.removeEventListener('visibilitychange', visibilityChanged);
  });
}, { immediate: true });
// Keep the current panel name in view when the strip shrinks or a voice
// selection lands offscreen. Only scroll the strip, never the whole page.
watch([panelStrip, () => library.selected?.id, visibleGroups], ([strip], _, cleanup) => {
  if (!strip) return;
  const reveal = () => {
    const button = strip.querySelector('[data-panel-selected]');
    if (!button) {
      if (panelSearch.value) strip.scrollTop = strip.scrollLeft = 0;
      return;
    }
    const area = strip.getBoundingClientRect();
    const current = button.getBoundingClientRect();
    if (current.left < area.left) strip.scrollLeft += current.left - area.left;
    else if (current.right > area.right) strip.scrollLeft += current.right - area.right;
    if (current.top < area.top) strip.scrollTop += current.top - area.top;
    else if (current.bottom > area.bottom) strip.scrollTop += current.bottom - area.bottom;
  };
  // The filter can repopulate the strip without changing its outer size.
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  cleanup(() => observer.disconnect());
}, { flush: 'post' });
// Narrow screens can spend half the viewport on the aircraft tools. Bring
// the panel into view when chosen, without scrolling on telemetry changes.
watch(() => props.active && !offered.value && !draft.value && library.selected?.id, id => {
  if (!id || !root.value || immersive.value || window.innerWidth > 600) return;
  const bounds = root.value.getBoundingClientRect();
  if (bounds.bottom > window.innerHeight && bounds.top > 64) {
    root.value.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
}, { flush: 'post' });
watch(() => offered.value && library.revision !== null, ready => {
  if (ready) focusAfterRender('[data-panel-offer]');
});
watch(() => library.profileKey, resetEditorTools);
watch(() => library.canEdit, allowed => { if (!allowed) resetEditorTools(); });
function focusAfterRender(selector) {
  nextTick(() => {
    if (props.active) root.value?.querySelector(selector)?.focus();
  });
}
function nextName(base) {
  let name = base;
  for (let i = 2; panelNameConflict(library.savedPanels, { name }); i++) {
    name = base.slice(0, limits.name - 4) + ' ' + i;
  }
  return name;
}

function newStudio() {
  openDraft({ layout: arrange([], action) });
}

function duplicatePanel({ name, commandIds, layout }) {
  openDraft({ name: name.slice(0, limits.name - 6) + ' copy', commandIds, layout }, true);
}

// Compare only the content we save. Switching views or fully undoing edits
// should not prompt, and a name or position change alone is still an edit.
function draftContent(panel) {
  return JSON.stringify([panel.name, panel.position, panel.commandIds, panel.layout]);
}

// Only Edit on a saved panel retains its ID. Copy & edit, Duplicate and
// Import create independent drafts. A default's navigation key, origin and
// other metadata stay out of the draft and both layouts are copied by value.
function openDraft({ id, isDefaultPanel, name = 'My panel', commandIds = [], layout } = {}, copy = false) {
  if (!library.canEdit || library.busy || library.revision === null) return;
  const create = isDefaultPanel || !id;
  if (create && libraryFull.value) return;
  const incoming = offered.value;
  retireImport();
  override.value = '';
  const panel = {
    // Each aircraft can have a draft open. Keep its return position with
    // the draft, outside the editable content and the saved layout.
    origin: draft.value?.origin ?? (studio ? {
      id: library.selected?.id,
      page: root.value.closest('#vue-main-root')?.scrollTop ?? 0,
      top: panelStrip.value?.scrollTop ?? 0,
      left: panelStrip.value?.scrollLeft ?? 0,
    } : null),
    screen: id && library.layoutChoice !== 'auto' ? library.layoutChoice : compact() ? 'phone' : 'tablet',
    id: create ? undefined : id,
    name: create ? nextName(name) : name,
    copy: !!isDefaultPanel || copy,
    revision: library.revision,
    position: create ? library.savedPanels.length : library.savedPanels.findIndex(panel => panel.id === id),
    commandIds: [...commandIds],
    layout: copyLayout(layout),
    undo: [],
    redo: [],
  };
  // A copy made to resolve a revision conflict carries the user's prior edits.
  panel.original = draft.value ? null : draftContent(panel);
  drafts.set(library.profileKey, panel);
  resetEditorTools();
  if (incoming) add(incoming);
  nextTick(() => {
    if (!props.active || !draft.value) return;
    if (studio) root.value?.closest('#vue-main-root')?.scrollTo({ top:0, behavior:'instant' });
    if (editingGrid.value && compact()) {
      if (!studio) root.value?.scrollIntoView({ block:'start', behavior:'instant' });
      // Leave the canvas visible on touch screens until the name is tapped.
      if (window.matchMedia('(pointer:coarse)').matches) {
        root.value?.querySelector('[data-design-screen][aria-pressed=true]')?.focus({ preventScroll:true });
        return;
      }
    }
    nameInput.value?.focus();
    if (create) nameInput.value?.select();
  });
}
function offerControl(id) {
  if (!library.canEdit || !action(id)) return;
  closeMenus();
  retireImport();
  if (draft.value) {
    add(id);
    focusAfterRender('[data-panel-name]');
  } else {
    offered.value = id;
  }
}
defineExpose({ offerControl });

function remember() {
  const panel = draft.value;
  panel.undo.push(snapshot(panel));
  panel.redo = [];
  if (panel.undo.length > 32) panel.undo.shift();
  notice.value = '';
}
function snapshot(panel) {
  return { commandIds: [...panel.commandIds], layout: copyLayout(panel.layout) };
}

function restoreEdit(direction) {
  const panel = draft.value;
  const from = panel[direction];
  if (!from.length) return;
  const id = chosenId.value;
  const reverse = direction === 'undo' ? 'redo' : 'undo';
  panel[reverse].push(snapshot(panel));
  Object.assign(panel, from.pop());
  clearSelection();
  if (panel.layout) selected.value = panel.commandIds.indexOf(id);
  if (chosen.value) return revealTile(selected.value, !from.length);
  nextTick(() => {
    // Keep shortcuts in the editor when undo removes the focused tile.
    if (!props.active || draft.value !== panel) return;
    if (from.length && document.activeElement !== document.body) return;
    if (!panel.layout) return nameInput.value?.focus();
    root.value?.querySelector(`[data-panel-${from.length ? direction : reverse}]`)?.focus();
  });
}
function editorKey(event) {
  if (!editingGrid.value || library.busy || event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    if (floatingTools.value) {
      event.preventDefault();
      event.stopPropagation();
      return dismissOptions();
    }
    // A search field clears its text natively before the next Escape.
    if (event.target === searchInput.value && query.value) event.stopPropagation();
    else if (candidate.value || cell.value || (chosen.value && event.target.closest('[data-tile]'))) {
      event.stopPropagation();
      if (replacement.value >= 0) showTile(replacement.value);
      else clearSelection();
    }
    return;
  }
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  restoreEdit(key === 'y' || event.shiftKey ? 'redo' : 'undo');
}
function design() {
  remember();
  draft.value.layout = arrange(draft.value.commandIds, action);
  preview.value = false;
  clearSelection();
}
function moveTile({ index, box, swap }) {
  const items = draft.value.layout.items;
  const key = screen.value;
  remember();
  if (swap != null) items[swap][key] = [...items[index][key]];
  items[index][key] = [...box];
  clearSelection();
  selected.value = index;
  revealTile(index);
}
function resize({ w, h, box }) {
  const current = chosen.value[screen.value];
  if (current[2] === w && current[3] === h) return;
  if (!box) {
    notice.value = 'Make space beside this control first.';
    return;
  }
  remember();
  chosen.value[screen.value] = [...box];
}

function choose(index, options = false) {
  const was = selected.value;
  clearSelection();
  if (index !== was || options) selected.value = index;
  if (!options) return;
  floatingTools.value = typeof HTMLElement.prototype.showPopover === 'function';
  nextTick(() => {
    if (!props.active || selected.value !== index || !inspector.value) return;
    if (floatingTools.value) inspector.value.showPopover();
    showTileTools();
  });
}
function dismissOptions() {
  if (floatingTools.value) root.value?.querySelector('[data-tile="' + selected.value + '"]')?.focus({ preventScroll:true });
  clearSelection();
}
function showTile(index) {
  clearSelection();
  selected.value = index;
  revealTile(index);
}
function showTileTools() {
  if (replacement.value >= 0) {
    focusAfterRender('[data-replace-cancel]');
    return;
  }
  if (!chosen.value) {
    searchInput.value?.focus();
    return;
  }
  if (!floatingTools.value) inspector.value?.scrollIntoView({ block:'start', behavior:'instant' });
  const size = inspector.value?.querySelector('[data-tile-size][aria-pressed="true"]') || inspector.value?.querySelector('[data-tile-size]');
  size?.focus({ preventScroll: true });
}
function place(target, index = -1, droppedId) {
  // Only a drop on the grid changes the current selection. Until then the
  // picker, inspector and any click-to-place choice stay where they were.
  if (droppedId) {
    if (!props.active || !editingGrid.value || library.busy || !library.canEdit || replacement.value >= 0
        || !action(droppedId) || draft.value.commandIds.includes(droppedId)) return;
    clearSelection();
    candidate.value = droppedId;
  }
  if (candidate.value && index >= 0) {
    const box = draft.value.layout.items[index][screen.value];
    if (!fitsSize(box, sizes(candidate.value))) {
      notice.value = label(candidate.value) + ' won’t fit here.';
      return;
    }
    notice.value = '';
    replacement.value = index;
    focusAfterRender('[data-replace-cancel]');
    return;
  }
  cell.value = target;
  if (candidate.value) add(candidate.value);
  else {
    selected.value = -1;
    notice.value = 'Choose a control to place here.';
    searchInput.value?.focus();
  }
}
function replaceControl() {
  const index = replacement.value;
  if (index < 0 || !action(candidate.value) || draft.value.commandIds.includes(candidate.value)) return;
  const layout = draft.value.layout, other = screen.value === 'phone' ? 'tablet' : 'phone';
  const tile = layout.items[index];
  const possible = sizes(candidate.value);
  const alternative = fitsSize(tile[other], possible)
    ? tile : nextTile(layout.items.filter(t => t !== tile), possible);
  if (!alternative) { notice.value = 'Make more space in the other layout first.'; return; }
  remember();
  draft.value.commandIds[index] = candidate.value;
  tile[other] = [...alternative[other]];
  tile.face = 'auto';
  delete tile.hold;
  showTile(index);
}
function pick(id) {
  const index = draft.value.commandIds.indexOf(id);
  if (editingGrid.value && index >= 0) return showTile(index);
  if (!editingGrid.value || cell.value || !draft.value.commandIds.length) return add(id);
  const clear = candidate.value === id;
  clearSelection();
  if (!clear) {
    candidate.value = id;
    nextTick(() => {
      const link = root.value?.querySelector('.tile-tools-link');
      if (link?.offsetHeight) link.parentElement.scrollIntoView({ block:'start', behavior:'instant' });
    });
  }
}
function add(id) {
  const ids = draft.value.commandIds;
  if (!action(id) || library.busy) return;
  if (ids.includes(id)) { notice.value = label(id) + ' is already on this panel.'; return; }
  if (panelFull.value) { notice.value = 'A panel holds up to ' + limits.controls + ' controls.'; return; }
  const layout = draft.value.layout;
  const item = layout && nextTile(layout.items, sizes(id), screen.value, cell.value);
  if (layout && !item) {
    cell.value = null;
    candidate.value = id;
    notice.value = label(id) + ' won’t fit here.';
    return;
  }
  remember();
  ids.push(id);
  if (layout) {
    layout.items.push(item);
    showTile(ids.length - 1);
  }
  notice.value = 'Added ' + label(id) + '.';
}
function move(id, to) {
  const ids = draft.value.commandIds, from = ids.indexOf(id);
  if (from < 0 || to < 0 || to >= ids.length || from === to || library.busy) return;
  remember();
  ids.splice(from, 1);
  ids.splice(to, 0, id);
  focusAfterRender(`[data-panel-item="${id}"]`);
}
function remove(index) {
  const ids = draft.value.commandIds;
  remember();
  ids.splice(index, 1);
  if (editingGrid.value) {
    draft.value.layout.items.splice(index, 1);
    clearSelection();
    focusAfterRender('[data-tile], [data-space]');
    return;
  }
  const next = ids[Math.min(index, ids.length - 1)];
  if (next) focusAfterRender(`[data-panel-item="${next}"]`);
  else searchInput.value?.focus();
}
function cancelEditor(event) {
  if (!draft.value || library.busy) return;
  if (draftContent(draft.value) === draft.value.original) closeEditor();
  else showMenu(discardDialog.value, event);
}
function closeEditor() {
  const origin = draft.value?.origin;
  const profile = library.profileKey;
  discardDialog.value?.close();
  drafts.delete(library.profileKey);
  resetEditorTools();
  if (origin && origin.id === library.selected?.id) {
    nextTick(() => {
      if (!props.active || draft.value || library.profileKey !== profile || library.selected?.id !== origin.id) return;
      panelStrip.value?.scrollTo({ top:origin.top, left:origin.left, behavior:'instant' });
      root.value?.closest('#vue-main-root')?.scrollTo({ top:origin.page, behavior:'instant' });
      const target = root.value?.querySelector('[data-panel-edit]:enabled') ?? root.value?.querySelector('[data-panel-selected]');
      target?.focus({ preventScroll:true });
    });
    return;
  }
  focusAfterRender('[data-panel-selected], [data-panel-new]');
}
async function commit(action) {
  const panel = draft.value;
  if (!panel || changed.value || library.busy) return;
  const removePanel = action === 'delete';
  if (removePanel) {
    if (!existing.value || !deleteDialog.value?.open) return;
    deleteDialog.value.close();
  } else if (validation.value || deleteDialog.value?.open) return;
  const name = removePanel ? existing.value.name : panel.name.trim();

  // Only an explicit edit can replace an existing ID. Allocate new IDs after
  // choosing which rows to keep, so even a UUID collision cannot remove one.
  const next = library.savedPanels.filter(item => item.id !== panel.id);
  const id = panel.id ?? crypto.randomUUID();
  if (!removePanel) {
    next.splice(panel.position, 0, {
      id,
      name,
      commandIds: [...panel.commandIds],
      ...(panel.layout ? { layout: copyLayout(panel.layout) } : {}),
    });
  }
  const ok = await library.save(next, panel.revision);
  if (!ok || draft.value !== panel) return;
  if (!removePanel) {
    library.select(id);
    if (studio && panel.layout && panel.screenChosen) library.chooseLayout(panel.screen);
  }
  closeEditor();
  getUiHelpers().showToast?.('success', removePanel ? 'Panel deleted' : 'Panel saved', name);
}

function chooseLayout(event) {
  preferenceWarning.value = library.chooseLayout(event.target.value) ? '' : 'This layout choice will only last for this session.';
}
function toggleLock() {
  preferenceWarning.value = library.toggleLock() ? '' : 'This lock setting will only last for this session.';
}
function toggleHold() {
  remember();
  if (chosen.value.hold) delete chosen.value.hold;
  else chosen.value.hold = true;
}
function exportPanel() {
  const { name } = library.selected;
  const file = writePanelFile(library.selected, library.profileKey);
  const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'FlightFabric-' + name.replace(/[^\p{L}\p{N}_-]/gu,'-') + '.json';
  try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function importPanel(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !library.canEdit || draft.value || !props.active) return;
  const ticket = ++importRevision;
  importError.value = '';
  try {
    if (!/^.+\.json$/i.test(file.name) || file.size > 64 * 1024) throw new Error();
    const imported = readPanelFile(await file.arrayBuffer());
    if (ticket !== importRevision || !props.active || draft.value || !library.canEdit) return;
    if (library.busy || library.revision === null || libraryFull.value) {
      importError.value = 'Wait for the library or free a panel slot before importing.';
      return;
    }
    openDraft(imported, true);
    const missing = imported.commandIds.filter(id => !action(id)).length;
    draft.value.review = (imported.profileKey === library.profileKey ? 'Imported copy.' :
      'Different aircraft. Check choices, ranges and units before saving.') +
      (missing ? ' Unavailable controls: ' + missing + '.' : '') + ' Review the layout before saving.';
  } catch {
    if (ticket === importRevision) importError.value = 'Choose a valid FlightFabric .json panel file (UTF-8, up to 64 KiB).';
  }
}
</script>

<template>
  <!-- The scrolling aircraft page can paint below the fixed phone header and tabs.
       Move the same live controls outside that page while the viewer is open. -->
  <Teleport to="body" :disabled="!immersive">
  <div ref="root" class="custom-panels" :class="{ expanded:fullScreen, immersive }"
    :data-no-swipe="immersive || undefined"
    @pointerdown.capture="rememberPress" @pointercancel.capture="pressedButton = null" @click.capture="checkPress"
    :role="fullScreen ? 'dialog' : undefined"
    :aria-modal="fullScreen || undefined" :aria-label="fullScreen ? (draft?.name || library.selected?.name || 'Panel') : undefined"
    :tabindex="fullScreen ? -1 : undefined" @keydown.tab="containTab" @keydown.esc="onEscape">
    <p v-if="studio && expanded" class="studio-flag">Panel Studio</p>
    <input v-if="authoring" ref="fileInput" type="file" hidden accept=".json" aria-label="Panel file" @change="importPanel" />
    <button v-if="shortcutWithoutPanel" ref="shortcutExit" type="button" class="ff-button-secondary self-end" data-panel-close
      aria-label="Exit full screen" @click="exitFullScreen">Exit</button>
    <p v-if="shortcut && !active" class="panel-hint" role="status">Load an aircraft to use panels.</p>
    <p v-else-if="!library.canRead" class="panel-hint" role="status">Open FlightFabric on the PC or pair this screen to use custom panels.</p>
    <p v-else-if="!library.profileKey" class="panel-hint" role="status">Waiting for the aircraft's controls…</p>
    <template v-else>
      <p v-if="library.error && (library.revision === null || library.editing || !library.selected)" class="panel-alert" role="alert">{{ library.error }}
        <button v-if="library.revision === null" class="ff-button-secondary" type="button" :disabled="library.busy" @click="library.open()">Reload panels</button>
      </p>
      <p v-if="library.revision === null && !library.error" role="status" class="panel-hint">Loading panels…</p>
      <template v-else-if="library.revision !== null">
        <div v-if="offered && library.canEdit" class="panel-start">
          <h3 tabindex="-1" data-panel-offer>Add {{ label(offered) }} to a panel</h3>
          <div class="panel-tools">
            <button v-for="panel in library.savedPanels" :key="panel.id" type="button" class="ff-button-secondary"
              :disabled="panel.commandIds.includes(offered) || panel.commandIds.length >= limits.controls" @click="openDraft(panel)">{{ panel.name }}</button>
            <button type="button" class="ff-button-primary" :disabled="libraryFull" @click="openDraft()">New panel</button>
            <button type="button" class="ff-button-secondary" @click="offered = ''; focusAfterRender('[data-panel-selected], [data-panel-new]')">Cancel</button>
          </div>
        </div>
        <fieldset v-else-if="draft && library.canEdit" :disabled="library.busy" class="panel-editor" data-panel-editor @keydown="editorKey">
          <!-- Full screen keeps Back inside the editor's keyboard focus boundary. -->
          <Teleport v-if="studio" to="#studio-navigation" :disabled="expanded">
            <div class="editor-navigation">
              <button type="button" data-panel-cancel aria-label="Back to panels" :disabled="library.busy" @click="cancelEditor">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
                Panels
              </button>
              <h3 :title="editorTitle">{{ editorTitle }}</h3>
            </div>
          </Teleport>
          <div class="panel-tools panel-edit-bar" :class="{ 'grid-bar': editingGrid }">
            <label class="panel-name">
              <span>Panel name</span>
              <input ref="nameInput" v-model="draft.name" data-panel-name placeholder="Panel name" :maxlength="limits.name" autocomplete="off" />
            </label>
            <label v-if="library.savedPanels.length > (existing ? 1 : 0)" class="panel-order">Position
              <select v-model="draft.position">
                <option v-for="n in library.savedPanels.length + (existing ? 0 : 1)" :key="n" :value="n - 1">{{ n }}</option>
              </select>
            </label>
            <div v-if="editingGrid" class="panel-tools studio-tools">
              <div class="segment" role="group" aria-label="Layout size">
                <button v-for="s in ['tablet','phone']" :key="s" type="button" :aria-pressed="screen===s"
                  :data-design-screen="s" @click="setScreen(s)">
                  <svg v-if="s==='tablet'" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="2" y="4" width="20" height="16" rx="2.5"/><path d="M10 17h4"/>
                  </svg>
                  <svg v-else viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 19h2"/>
                  </svg>
                  {{ s==='phone' ? 'Phone' : 'Tablet' }}
                </button>
              </div>
              <div class="segment" role="group" aria-label="Default style">
                <button v-for="s in styles" :key="s" type="button" :aria-pressed="draft.layout.style===s"
                  @click="draft.layout.style!==s && remember(); draft.layout.style=s">{{ s==='simple' ? 'Simple' : 'Cockpit' }}</button>
              </div>
            </div>
            <div v-if="editingGrid" class="panel-tools studio-history">
              <button type="button" class="ff-icon-button" data-panel-undo :disabled="!draft.undo.length"
                aria-label="Undo" title="Undo (Ctrl+Z)" @click="restoreEdit('undo')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12h-3"/></svg>
              </button>
              <button type="button" class="ff-icon-button" data-panel-redo :disabled="!draft.redo.length"
                aria-label="Redo" title="Redo (Ctrl+Shift+Z)" @click="restoreEdit('redo')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 4 5 5-5 5M21 9H10a6 6 0 0 0 0 12h3"/></svg>
              </button>
              <button type="button" class="ff-button-secondary" data-panel-full @click="expanded=!expanded"
                :title="expanded ? 'Exit full screen' : 'Full screen'" :aria-label="expanded ? 'Exit full screen' : 'Full screen'">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path :d="expanded ? 'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5' : 'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5'"/>
                </svg>
                <span>{{ expanded ? 'Exit full screen' : 'Full screen' }}</span>
              </button>
            </div>
            <div class="panel-edit-actions" role="group" aria-label="Panel actions">
              <button v-if="!studio" type="button" class="ff-button" data-panel-cancel @click="cancelEditor">Cancel</button>
              <button type="button" class="ff-button-primary" data-panel-save :disabled="!!validation || changed" @click="commit('save')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
                {{ library.busy ? 'Saving…' : existing ? 'Save changes' : draft.copy ? 'Save copy' : 'Save panel' }}
              </button>
            </div>
          </div>
          <p v-if="validation" class="panel-validation" role="status">{{ validation }}</p>
          <div v-if="changed" class="panel-alert" role="alert">
            Saved panels changed. Keep this draft as a copy or cancel to see the latest version.
            <button type="button" class="ff-button-secondary" :disabled="libraryFull" @click="duplicatePanel(draft)">Make a copy</button>
          </div>
          <p v-if="draft.review" class="panel-alert" role="status">{{ draft.review }}</p>
          <div class="panel-columns" :class="{studio:editingGrid, 'phone-editor': editingGrid && screen==='phone'}">
            <div v-if="editingGrid && candidate && replacement < 0" class="tile-tools-link place-on-grid">
              <span role="status">{{ placementNotice || 'Place ' + label(candidate) }}</span>
              <button v-if="!panelFull" type="button" class="ff-button-secondary" @click="add(candidate)">Auto place</button>
              <button type="button" aria-label="Cancel placement" @click="clearSelection">×</button>
            </div>
            <button v-else-if="editingGrid" class="ff-button tile-tools-link" type="button" @click="showTileTools">
              <template v-if="replacement >= 0">Review replacement ↓</template>
              <template v-else-if="chosen">{{ label(chosenId) }} · Size &amp; style ↓</template>
              <template v-else>{{ panelFull ? 'Find or replace' : 'Add controls' }} ↓</template>
            </button>
            <div v-if="editingGrid" class="canvas-wrap" :class="screen">
              <div class="layout-note">
                <span>Phone and tablet share controls. Size and position can differ.</span>
                <span class="options-hint">Right-click a tile for options</span>
              </div>
              <!-- Electron can leave all the empty cells at zero size after the last tile is undone.
                   Recreate the grid and its size observers when crossing the empty state. -->
              <AircraftPanelGrid ref="editorGrid" :key="draft.commandIds.length === 0" :panel="draft"
                :readings="instruments" :legends="guidance?.instruments" edit :screen="screen" :selected="selected" :cell="cell" :candidate="candidate"
                :at-limit="panelFull" :locked="!active || library.busy || replacement >= 0" @select="choose" @place="place" @move="moveTile" @notice="notice=$event" />
              <p v-if="!candidate && (!chosen || !notice)" class="panel-hint" role="status">
                {{ notice || (chosen
                  ? 'Drag the grip or use the arrow keys to move or swap.'
                  : draft.commandIds.length ? 'Drag the grip to move a control. Select it to change its size or style.' : 'Select a space to choose its control.') }}
              </p>
            </div>
            <div v-else class="panel-selection">
              <div class="panel-tools panel-list-heading">
                <h3>On this panel <span>{{ draft.commandIds.length }}/{{ limits.controls }}</span></h3>
                <button type="button" class="ff-button-secondary" :disabled="!draft.undo.length" @click="restoreEdit('undo')">Undo</button>
                <button type="button" class="ff-button-secondary" data-design-panel @click="design">Design layout</button>
              </div>
              <p class="panel-hint" role="status">{{ notice || 'Editing and saving send no commands.' }}</p>
              <ol v-if="draft.commandIds.length" class="panel-list">
                <li v-for="(id, i) in draft.commandIds" :key="id" tabindex="-1" :data-panel-item="id"
                  @dragover.prevent @drop.prevent="move(dragging, i)">
                  <span class="panel-grip" aria-hidden="true" draggable="true" @dragstart="dragging = id; $event.dataTransfer.setData('text/plain', id)" @dragend="dragging = ''">⠿</span>
                  <span class="panel-label">{{ label(id) }}<small v-if="!action(id)">Unavailable</small></span>
                  <button type="button" :aria-label="`Move ${label(id)} up`" :disabled="i === 0" @click="move(id, i - 1)">↑</button>
                  <button type="button" :aria-label="`Move ${label(id)} down`" :disabled="i === draft.commandIds.length - 1" @click="move(id, i + 1)">↓</button>
                  <button type="button" :aria-label="`Remove ${label(id)}`" @click="remove(i)">×</button>
                </li>
              </ol>
              <button v-else-if="basicIds.length" type="button" class="ff-button-secondary mt-2" @click="remember(); draft.commandIds = [...basicIds]">Add {{ listSummary }}</button>
            </div>
            <div class="panel-picker">
              <div v-if="editingGrid && replacement>=0" class="inspector">
                <h3>Replace {{ label(draft.commandIds[replacement]) }} with {{ label(candidate) }}?</h3>
                <p v-if="notice" role="status" class="panel-hint">{{ notice }}</p>
                <div class="panel-tools">
                  <button type="button" class="ff-button-secondary" data-replace-cancel @click="showTile(replacement)">Cancel</button>
                  <button type="button" class="ff-button-primary" @click="replaceControl">Replace</button>
                </div>
              </div>
              <div v-else-if="editingGrid && chosen" ref="inspector" class="inspector"
                :popover="floatingTools ? 'auto' : undefined" :role="floatingTools ? 'dialog' : 'group'"
                :aria-label="label(chosenId) + ' options'"
                @beforetoggle="$event.newState === 'closed' && floatingTools && clearSelection()">
                <div class="panel-tools panel-list-heading">
                  <h3>{{ label(chosenId) }} options</h3>
                  <button type="button" :aria-label="floatingTools ? 'Close options' : 'Deselect control'" @click="dismissOptions">×</button>
                </div>
                <span class="option-label">Size on {{ screen }}</span>
                <div class="segment tile-sizes" role="group" aria-label="Size">
                  <button v-for="option in sizeOptions" :key="option.w+':'+option.h" type="button" :data-tile-size="option.w+'x'+option.h"
                    :aria-disabled="!option.box" :title="option.box ? undefined : 'Make space beside this control first.'"
                    :aria-pressed="chosen[screen][2]===option.w && chosen[screen][3]===option.h"
                    @click="resize(option)">{{ option.w }} × {{ option.h }}</button>
                </div>
                <p v-if="notice" role="status" class="panel-hint">{{ notice }}</p>
                <span class="option-label">Style on both layouts</span>
                <div class="segment" role="group" aria-label="Control style">
                  <button v-for="face in panelFaces" :key="face" type="button" :data-tile-face="face"
                    :aria-pressed="chosen.face === face" @click="chosen.face!==face && remember(); chosen.face=face">{{ face==='auto' ? 'Match panel' : face }}</button>
                </div>
                <p v-if="holdRequired" class="panel-hint">Hold until <strong>Release</strong> appears, then lift.</p>
                <button v-else-if="canHoldToActivate(action(chosenId))" type="button" class="ff-button-secondary guard-choice"
                  data-tile-hold :aria-pressed="!!chosen.hold" @click="toggleHold">
                  Hold to activate <span>{{ chosen.hold ? 'On' : 'Off' }}</span>
                </button>
                <div class="panel-tools">
                  <button v-if="floatingTools" type="button" class="ff-button-primary" @click="dismissOptions">Done</button>
                  <button v-else type="button" class="ff-button-secondary" data-show-tile @click="revealTile(selected)">Show on grid</button>
                  <button type="button" class="ff-button text-danger border-danger/50 hover:bg-danger/10 hover:border-danger"
                    data-remove-tile title="Remove this control from the phone and tablet layouts" @click="remove(selected)">Remove from panel</button>
                </div>
              </div>
              <div v-if="editingGrid" class="panel-tools panel-list-heading">
                <h3>{{ panelFull ? 'Find or replace' : 'Add controls' }} <span>{{ draft.commandIds.length }}/{{ limits.controls }}</span></h3>
              </div>
              <div v-else class="panel-tools panel-list-heading">
                <h3>{{ preview ? 'Phone preview' : 'Add controls' }}</h3>
                <button type="button" class="ff-button-secondary" data-panel-preview
                  @click="preview = !preview">{{ preview ? 'Add controls' : 'Phone preview' }}</button>
              </div>
              <p v-if="editingGrid && !panelFull && !candidate && !cell" class="panel-hint picker-hint">
                Drag a control to an empty space on the grid.
              </p>
              <div v-if="editingGrid && candidate && replacement < 0" class="placement">
                <p role="status">{{ placementNotice || 'Choose a space for ' + label(candidate) + ' or a control to replace.' }}</p>
                <div class="panel-tools">
                  <button v-if="!panelFull" type="button" class="ff-button-secondary" @click="add(candidate)">Auto place</button>
                  <button type="button" class="ff-button-secondary" @click="clearSelection">Cancel</button>
                </div>
              </div>
              <div v-if="preview" class="phone-preview">
                <AircraftCommandBrowser v-if="draft.commandIds.length" :panel="draft" :readings="readings" preview />
                <p v-else class="panel-hint">Add a control to preview this panel.</p>
              </div>
              <template v-else>
              <div class="panel-filters">
                <input ref="searchInput" v-model="query" type="search" aria-label="Find panel controls" placeholder="Search controls or phrases" />
                <select v-model="group" aria-label="Filter by system">
                  <option value="">All systems</option>
                  <option v-for="id in groups" :key="id" :value="id">{{ AIRCRAFT_COMMAND_GROUP_LABELS[id] || id }}</option>
                </select>
              </div>
              <ul v-if="matches.length" ref="results" class="panel-list">
                <li v-for="command in matches" :key="command.id">
                  <button type="button" class="panel-candidate" :data-panel-add="command.id"
                    :aria-disabled="!editingGrid && (draft.commandIds.includes(command.id) || panelFull)"
                    :title="editingGrid && draft.commandIds.includes(command.id) ? 'Show ' + command.label + ' on the grid' : undefined"
                    :data-can-drag="editingGrid && replacement < 0 && !draft.commandIds.includes(command.id) || undefined"
                    :aria-pressed="editingGrid ? candidate===command.id : undefined"
                    @pointerdown="editorGrid?.beginPickerDrag($event, command.id)"
                    @click="!editorGrid?.wasDragged($event) && pick(command.id)">
                    <span v-if="editingGrid && replacement < 0 && !draft.commandIds.includes(command.id)" class="picker-grip" aria-hidden="true">⠿</span>
                    <span class="panel-label">{{ command.label }}<small v-if="controls.commandVoiceExample(command)">Say “{{ controls.commandVoiceExample(command) }}”</small></span>
                    <span>{{ draft.commandIds.includes(command.id) ? (editingGrid ? 'Show' : 'Added') : candidate === command.id ? 'Cancel'
                      : editingGrid && panelFull ? 'Replace' : editingGrid && !cell && draft.commandIds.length ? 'Place' : '+ Add' }}</span>
                  </button>
                </li>
              </ul>
              <div v-else class="panel-tools">
                <span class="panel-hint" role="status">No matching controls.</span>
                <button v-if="query || group" type="button" class="ff-button-secondary" data-clear-panel-search @click="clearFilters">Clear filters</button>
              </div>
              </template>
            </div>
          </div>
          <dialog ref="discardDialog" class="panel-confirmation" aria-label="Discard unsaved changes?" @keydown.stop>
            <h3>Discard unsaved changes?</h3>
            <p class="panel-hint">{{ existing ? 'Your saved panel will stay unchanged.' : 'You’ll lose this new panel.' }}</p>
            <div class="panel-tools">
              <button type="button" class="ff-button-primary" data-panel-keep-editing autofocus @click="discardDialog.close()">Keep editing</button>
              <button type="button" class="ff-button text-danger border-danger/50 hover:bg-danger/10 hover:border-danger"
                data-panel-discard @click="closeEditor">Discard changes</button>
            </div>
          </dialog>
          <div v-if="existing && !changed" class="panel-tools panel-delete">
            <button type="button" class="ff-button text-danger border-danger/50 hover:bg-danger/10 hover:border-danger"
              aria-haspopup="dialog" data-panel-delete @click="showMenu(deleteDialog, $event)">Delete panel</button>
            <dialog ref="deleteDialog" class="panel-confirmation" :aria-label="deleteTitle" @keydown.stop>
              <h3>{{ deleteTitle }}</h3>
              <p class="panel-hint">You can’t undo this.</p>
              <div class="panel-tools">
                <button type="button" class="ff-button-secondary" data-panel-keep autofocus @click="deleteDialog.close()">Keep panel</button>
                <button type="button" class="ff-button bg-danger text-bg hover:bg-danger/90" data-panel-confirm @click="commit('delete')">Delete panel</button>
              </div>
            </dialog>
          </div>
        </fieldset>
        <div v-else-if="library.selected" class="panel-board"
          :class="{ workspace: studio && !immersive, 'touch-input': !studio && touchInput }">
          <AircraftPanelSwitcher v-if="immersive" v-model:style-override="override" @exit="exitFullScreen" />
          <div v-else class="panel-tools panel-toolbar" :class="{ paired: library.paired, authoring }">
            <aside class="panel-library" aria-label="Panel library">
              <div v-if="studio" class="library-heading">
                <h3>Panels</h3>
                <button type="button" data-panel-new aria-label="New panel" title="New panel" :disabled="libraryFull"
                  @click="showMenu(newPanelDialog, $event)">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New
                </button>
              </div>
              <input v-if="searchable" v-model="panelSearch" class="panel-search" type="search" placeholder="Find a panel"
                aria-label="Find a panel" autocomplete="off" @keydown.esc.stop="panelSearch = ''" />
              <p v-if="studio && libraryFull" class="library-note">All {{ limits.panels }} saved slots are in use.</p>
              <nav ref="panelStrip" class="panel-strip" aria-label="Select panel">
                <p v-if="!visibleGroups.length" class="library-note" role="status">No matching panels.</p>
                <div v-for="section in visibleGroups" :key="section.label" role="group" :aria-label="section.label">
                  <span class="library-label">{{ section.label }}</span>
                  <p v-if="studio && section.panels[0].isDefaultPanel && !panelSearch" class="library-note">All panels work on phones and tablets.</p>
                  <button v-for="panel in section.panels" :key="panel.id" type="button"
                    :data-saved-panel="panel.isDefaultPanel ? undefined : panel.id"
                    :data-default-guidance-panel="panel.isDefaultPanel && panel.title ? '' : undefined"
                    :data-studio-start="panel.defaultPanelKey === 'approach' ? '' : undefined"
                    :data-default-cdu-panel="panel.defaultPanelKey === 'cdu' ? '' : undefined"
                    :data-default-system-panel="panel.isDefaultPanel && !panel.title && panel.layout ? panel.name : undefined"
                    :data-panel-selected="library.selected.id === panel.id || undefined"
                    :title="section.label + ' · ' + panel.name + (panel.deviceHint ? ' · ' + panel.deviceHint : '')"
                    :aria-pressed="library.selected.id === panel.id"
                    @click="selectPanel(panel.id)">
                    <svg v-if="studio" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="3" y="4" width="18" height="16" rx="2"/>
                      <path :d="panel.layout ? 'M3 10h18m-11 0v10' : 'M7 9h10M7 15h10'"/>
                    </svg>
                    <span>{{ studio && panel.title || panel.name }}</span>
                    <small v-if="panel.deviceHint">{{ panel.deviceHint }}</small>
                  </button>
                </div>
              </nav>
            </aside>
            <select v-if="library.paired" data-panel-select aria-label="Switch panels"
              :value="library.selected.id" @change="selectPanel($event.target.value)">
              <optgroup v-for="section in library.groups" :key="section.label" :label="section.label">
                <option v-for="panel in section.panels" :key="panel.id" :value="panel.id">{{ panel.name }}{{ panel.deviceHint ? ' · ' + panel.deviceHint : '' }}</option>
              </optgroup>
            </select>
            <button v-if="library.paired" type="button" class="ff-button-secondary" data-panel-lock :aria-pressed="library.controlsLocked"
              :title="preferenceWarning || 'Lock panel controls on this screen'"
              @click="toggleLock">{{ library.controlsLocked ? 'Unlock' : 'Lock' }}</button>
            <span class="sr-only" role="status">{{ preferenceWarning }}</span>
            <div class="panel-tools panel-actions">
              <div v-if="studio" class="panel-title">
                <h3>{{ library.selected.title || library.selected.name }}</h3>
                <span data-panel-count>{{ controlCount(library.selected) }}</span>
              </div>
              <button v-if="!studio && !cduSelected && (library.paired || authoring)" type="button" :class="{ 'ff-button-secondary': library.paired }" data-panel-full
                title="Full screen" aria-label="Full screen" @click="expanded=true">
                <svg v-if="library.canEdit" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"/></svg>
                <span>Full screen</span>
              </button>
              <button v-if="library.canEdit && !cduSelected" type="button" data-panel-manage aria-label="Panel options" title="Panel options"
                aria-haspopup="dialog" @click="showMenu(panelOptions, $event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/></svg>
              </button>
              <template v-if="authoring">
                <button v-if="!studio" type="button" data-panel-new aria-label="New panel" title="New panel"
                  :disabled="libraryFull" @click="showMenu(newPanelDialog, $event)">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>New</span>
                </button>
                <button v-if="!library.selected.isDefaultPanel" type="button" data-panel-copy
                  aria-label="Duplicate panel" title="Duplicate panel" :disabled="libraryFull" @click="duplicatePanel(library.selected)">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>
                  <span>Duplicate</span>
                </button>
                <button v-if="!cduSelected" type="button" class="ff-button-primary" data-panel-edit :disabled="library.selected.isDefaultPanel && libraryFull"
                  @click="openDraft(library.selected)">
                  <svg v-if="library.selected.isDefaultPanel" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>
                  <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/></svg>
                  {{ library.selected.isDefaultPanel ? 'Copy & edit' : 'Edit' }}
                </button>
              </template>
            </div>
            <dialog v-if="library.canEdit && !cduSelected" ref="panelOptions" class="panel-options" aria-label="Panel options" @keydown.stop>
              <header>
                <h3>Panel options</h3>
                <button type="button" class="ff-icon-button" data-panel-options-close aria-label="Close panel options" @click="closeMenus">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
                </button>
              </header>
              <p v-if="preferenceWarning" class="panel-alert" role="status">{{ preferenceWarning }}</p>
              <p v-if="standalone && libraryFull" class="panel-hint">All {{ limits.panels }} saved slots are in use.</p>
              <template v-if="library.selected.layout">
                <div class="option-row">Display style
                  <div class="segment" role="group" aria-label="Display style">
                    <button v-for="s in styles" :key="s" type="button" :aria-pressed="(override || library.selected.layout.style)===s"
                      @click="override=s">{{ s==='simple' ? 'Simple' : 'Cockpit' }}</button>
                  </div>
                </div>
                <label class="option-row">Layout on this screen
                  <select data-panel-layout :value="library.layoutChoice" @change="chooseLayout">
                    <option value="auto">Auto</option>
                    <option value="phone">Phone</option>
                    <option value="tablet">Tablet</option>
                  </select>
                </label>
              </template>
              <div class="panel-choices">
                <button type="button" data-panel-export @click="closeMenus(); exportPanel()">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5"/></svg>Export to file
                </button>
              </div>
              <p v-if="!studio && !library.selected.isDefaultPanel" class="panel-hint">Say “Show {{ library.selected.name }} panel”</p>
            </dialog>
          </div>
          <template v-if="cduSelected">
            <AircraftCduModal v-if="active && immersive" :key="library.profileKey" :open="pageVisible" embedded
              :locked="library.controlsLocked" />
            <button v-else-if="!immersive" type="button" class="ff-button-primary" data-panel-full
              @click="expanded = true">Open {{ library.selected.name }} full screen</button>
          </template>
          <template v-else-if="active && library.selected.layout">
            <AircraftPanelGrid :key="panelKey" :input-key="inputKey" :panel="library.selected" :readings="instruments" :style-override="override" :locked="library.controlsLocked"
              :fit="immersive ? library.fitChoice : undefined"
              :legends="guidance?.instruments" :screen="library.layoutChoice === 'auto' ? undefined : library.layoutChoice" />
          </template>
          <AircraftCommandBrowser v-else-if="active" :key="panelKey + inputKey"
            :panel="library.selected" :readings="readings" :preview="studio || library.controlsLocked" :inert="library.controlsLocked" />
        </div>
        <div v-else class="panel-start">
          <h3>{{ aircraftName || status.aircraftNameLabel }}</h3>
          <p class="panel-hint">No panels for this aircraft yet.</p>
          <button v-if="authoring" type="button" class="ff-button-primary" data-panel-new @click="showMenu(newPanelDialog, $event)">New panel</button>
        </div>
        <dialog v-if="authoring && !library.editing && !immersive" ref="newPanelDialog"
          class="panel-options" aria-label="New panel" @keydown.stop @cancel="retireImport">
          <header>
            <h3>New panel</h3>
            <button type="button" class="ff-icon-button" data-panel-choose-cancel aria-label="Cancel" @click="retireImport(); closeMenus()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
            </button>
          </header>
          <p v-if="importError" class="panel-alert" role="alert">{{ importError }}</p>
          <div class="panel-choices">
            <button type="button" data-panel-blank @click="newStudio()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>
              <span>Start with a blank grid<small>Choose and place each control.</small></span>
            </button>
            <button v-if="basicIds.length" type="button" data-panel-starter @click="openDraft({ name: 'Control list', commandIds: basicIds })">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"/></svg>
              <span>Create a control list<small>Start with {{ listSummary }}.</small></span>
            </button>
            <button type="button" @click="fileInput.click()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5"/></svg>
              <span>Import from file<small>Open a copy of a FlightFabric panel (.json).</small></span>
            </button>
          </div>
          <p v-if="!studio && omitted" class="panel-hint">{{ omitted }} unavailable for this aircraft.</p>
        </dialog>
      </template>
    </template>
  </div>
  </Teleport>
</template>

<style scoped>
.custom-panels { min-width: 0; margin-top: .75rem; scroll-margin-top: var(--aircraft-view-offset, 1rem); color: rgb(var(--foreground)); overflow-wrap: anywhere; }
/* Studio has a library beside its canvas. In the live view the same panels
   form a compact strip, leaving the available height to the instruments. */
.panel-board, .panel-library, .workspace .panel-toolbar { display:contents; }
.panel-board.touch-input :deep(:focus-visible) { outline:none !important; }
.panel-board.touch-input :deep(:is(input, select, textarea):focus-visible) {
  border-color:rgb(var(--border)) !important;
  box-shadow:none;
}
.custom-panels:has(> .workspace) { container-type:inline-size; }
.workspace {
  display:grid; grid-template-columns:clamp(13rem,18%,17rem) minmax(0,1fr);
  grid-template-rows:auto 1fr; gap:.75rem 1rem; align-items:start;
}
.workspace .panel-library {
  display:block; min-width:0; grid-row:1 / 3; border-right:1px solid rgb(var(--border)); padding-right:.875rem;
  position:sticky; top:.5rem;
}
.panel-search { width:100%; margin-bottom:.5rem; }
.library-heading, .panel-options header, .option-row {
  display:flex; align-items:center; justify-content:space-between; gap:.5rem; flex-wrap:wrap;
}
.library-heading { padding-left:.625rem; margin-bottom:.5rem; }
.panel-title { margin-right:auto; color:rgb(var(--muted-foreground)); font-size:.8125rem; min-width:0; flex:1 1 11rem; }
.panel-title h3 { color:rgb(var(--foreground)); font-size:1.125rem; line-height:1.4; }
.panel-toolbar svg, .panel-choices svg, .panel-options header svg {
  width:1.125rem; height:1.125rem; flex:none; fill:none; stroke:currentColor; stroke-width:1.8;
  stroke-linecap:round; stroke-linejoin:round; pointer-events:none;
}
.panel-toolbar button, .panel-choices button {
  display:inline-flex; align-items:center; justify-content:center; gap:.5rem; min-width:44px;
  border-radius:.375rem; font-weight:600; white-space:nowrap;
}
.panel-toolbar .panel-actions { gap:.25rem; }
.panel-toolbar button:is([data-panel-manage],[data-panel-options-close]) { padding:0; }
.panel-actions button:not(.ff-button-primary,.ff-button-secondary), .panel-strip button { color:rgb(var(--muted-foreground)); }
.panel-toolbar .panel-actions [data-panel-edit] { margin-left:.375rem; }
.library-heading [data-panel-new] { color:rgb(var(--selection)); padding:0 .625rem; gap:.25rem; }
.panel-toolbar button:where(:not([class],:disabled,[aria-pressed=true])):hover, .panel-choices button:hover {
  background:rgb(var(--selection) / .1); color:rgb(var(--foreground));
}
.panel-strip { display:flex; min-width:0; flex:1 1 10rem; overflow:auto; gap:.75rem; scrollbar-width:thin; padding:3px; }
.panel-strip [role=group] { display:flex; align-items:center; gap:.25rem; }
.panel-strip button { flex:none; max-width:16rem; }
.panel-strip button span { overflow:hidden; text-overflow:ellipsis; }
.library-label {
  display:flex; align-items:center; gap:.375rem; font-size:.75rem; color:rgb(var(--muted-foreground));
  font-weight:600; white-space:nowrap; padding:0 .5rem;
}
.library-note { margin:0 .5rem .625rem; font-size:.8125rem; color:rgb(var(--muted-foreground)); line-height:1.4; }
.panel-strip button:has(small) {
  display:grid; grid-auto-flow:column; grid-template-rows:auto auto; row-gap:0;
  align-content:center; padding-block:0; text-align:left; line-height:1.25;
}
.panel-strip button svg { grid-row:span 2; }
.panel-strip small { font-size:.75rem; font-weight:400; color:rgb(var(--muted-foreground)); }
.workspace .panel-strip { display:block; max-height:max(13rem,calc(100dvh - 17rem)); }
.workspace .panel-search ~ .panel-strip { max-height:max(12rem,calc(100dvh - 22rem)); }
.workspace .panel-strip [role=group] { display:grid; gap:0; grid-template-columns:minmax(0,1fr); }
.workspace .panel-strip [role=group] + [role=group] { border-top:1px solid rgb(var(--border) / .7); margin-top:.5rem; padding-top:.5rem; }
.workspace .library-label { text-transform:uppercase; font-size:.6875rem; letter-spacing:.08em; padding:.5rem; }
.workspace .panel-strip button {
  padding:0 .625rem; justify-content:flex-start; column-gap:.625rem; font-size:.875rem;
  border:1px solid transparent; border-radius:.4rem;
}
.workspace .panel-strip button[aria-pressed=true] {
  position:relative; color:rgb(var(--foreground)); background:rgb(var(--selection) / .13);
  border-color:rgb(var(--selection) / .18);
}
.workspace .panel-strip button[aria-pressed=true]::before {
  content:''; position:absolute; inset-block:.65rem; left:-1px; width:2px; border-radius:2px;
  background:rgb(var(--selection)); pointer-events:none;
}
.workspace .panel-strip button[aria-pressed=true] svg { color:rgb(var(--selection)); }
.panel-options { max-height:90dvh; overflow:auto; font-size:.875rem; }
.panel-options header { margin-bottom:.5rem; }
.panel-options .option-row { padding-block:.375rem; }
.panel-choices { display:grid; gap:.25rem; border-top:1px solid rgb(var(--border)); padding-top:.5rem; margin-top:.5rem; }
.panel-choices button { padding:.625rem; gap:.75rem; justify-content:flex-start; text-align:left; white-space:normal; }
.panel-choices svg { color:rgb(var(--selection)); }
.panel-choices small { display:block; font-size:.8125rem; line-height:1.35; font-weight:400; margin-top:.125rem; color:rgb(var(--muted-foreground)); }
@container (max-width:840px) {
  .workspace { grid-template-columns:minmax(0,1fr); grid-template-rows:auto; }
  .workspace .panel-library { grid-row:auto; display:flex; gap:.5rem; align-items:center; border-right:0; padding-right:0; position:static; }
  .workspace .panel-library:has(.panel-search) { display:grid; grid-template-columns:minmax(0,1fr) auto; }
  .workspace .panel-search { margin:0; }
  .workspace .panel-library:has(.panel-search) .library-heading { grid-column:2; grid-row:1; }
  .workspace .panel-strip, .workspace .panel-library > .library-note { grid-column:1 / -1; }
  .workspace .library-heading { order:1; margin:0; border-left:1px solid rgb(var(--border)); }
  .workspace .library-heading h3, .workspace .library-label + .library-note { display:none; }
  .workspace .panel-strip, .workspace .panel-strip [role=group] { display:flex; }
  .workspace .panel-strip [role=group] + [role=group] { margin:0; padding:0; border:0; }
}
.studio-flag { font-size:.8125rem; margin:0 0 .5rem; color:rgb(var(--selection)); }
.custom-panels h3 { font-weight: 650; font-size: 1rem; }
.custom-panels button, .custom-panels input, .custom-panels select { min-height: 44px; }
.custom-panels button:disabled { opacity: .45; cursor: default; }
.custom-panels input, .custom-panels select {
  min-width: 0;
  padding: .5rem .65rem;
  border: 1px solid rgb(var(--border));
  border-radius: .35rem;
  color: rgb(var(--foreground));
  background: rgb(var(--background));
  font-size: .875rem;
}
.panel-start { max-width: 40rem; margin: 1.25rem auto; padding: clamp(1rem, 4vw, 2rem); background: rgb(var(--panel)); border: 1px solid rgb(var(--border) / .65); border-radius: .5rem; }
.panel-start h3 { font-size: 1.25rem; }
.panel-hint, .panel-alert { font-size: .875rem; margin: .4rem 0 .8rem; color: rgb(var(--muted-foreground)); }
.panel-alert { color: rgb(var(--warning)); }
.panel-tools { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; min-width: 0; }
.panel-tools button { font-size: .8125rem; padding: .5rem .85rem; }
.panel-toolbar { justify-content:space-between; margin-bottom:.85rem; }
.panel-board:not(.workspace) .panel-toolbar { container-type:inline-size; }
.panel-editor { container-type:inline-size; min-width: 0; padding: 0; margin: 0; }
.editor-navigation { display:flex; align-items:center; gap:1rem; min-width:0; }
.editor-navigation button {
  display:inline-flex; align-items:center; gap:.4rem; min-height:44px; flex:none;
  color:rgb(var(--selection)); font-weight:600; font-size:.9375rem;
}
.editor-navigation button:hover { text-decoration:underline; }
.editor-navigation svg { width:1.25rem; height:1.25rem; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
.editor-navigation h3 {
  border-inline-start:1px solid rgb(var(--border-strong)); padding-inline-start:1rem;
  font-size:1.125rem; font-weight:650; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
@media (max-width:460px) {
  #studio-navigation .editor-navigation { flex:1; justify-content:flex-end; }
  #studio-navigation .editor-navigation h3 { display:none; }
}
.panel-edit-bar { margin-bottom: 1rem; align-items: end; }
.panel-validation { margin:-.5rem 0 .875rem; font-size:.875rem; color:rgb(var(--warning)); }
.panel-edit-bar label { display: grid; gap: .3rem; font-size: .8125rem; color: rgb(var(--muted-foreground)); }
.panel-name { flex: 1 1 10rem; min-width: 0; max-width: 20rem; }
.panel-edit-actions {
  display:flex; align-items:center; flex:none; gap:.5rem; white-space:nowrap;
  margin-inline-start:auto; padding-inline-start:1rem; border-inline-start:1px solid rgb(var(--border-strong));
}
.panel-edit-actions [data-panel-cancel] { color:rgb(var(--foreground)); padding-inline:.625rem; }
.panel-edit-actions [data-panel-cancel]:hover { background:rgb(var(--panel-elevated)); }
.panel-edit-actions [data-panel-save]:disabled { opacity:.8; }
.phone-preview { max-width: 22.5rem; max-height: 48vh; overflow-y: auto; margin: .75rem auto; padding: .5rem; background: rgb(var(--background)); }
.panel-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.5rem; padding-top: 1rem; border-top: 1px solid rgb(var(--border) / .65); }
.panel-columns > div { min-width: 0; }
.panel-list-heading { justify-content: space-between; }
.panel-list-heading h3 span { margin-left: .4rem; font-weight: 400; font-size: .8125rem; color: rgb(var(--muted-foreground)); }
.panel-list { max-height: min(42vh, 30rem); overflow-y: auto; border: 1px solid rgb(var(--border) / .6); border-radius: .375rem; background: rgb(var(--panel)); }
.panel-list li { display: flex; align-items: center; }
.panel-list li:focus-visible, .panel-list button:focus-visible { outline: 2px solid rgb(var(--selection)); outline-offset: -3px; }
.panel-list li + li { border-top: 1px solid rgb(var(--border) / .5); }
.panel-grip { display: inline-flex; align-items: center; justify-content: center; width: 2rem; height: 44px; color: rgb(var(--muted-foreground)); cursor: grab; }
.panel-label { flex: 1; min-width: 0; text-align: left; font-size: .875rem; font-weight: 550; line-height: 1.4; }
.panel-label small { display: block; color: rgb(var(--muted-foreground)); font-size: .75rem; font-weight: 400; }
.panel-selection li button { width: 44px; font-size: 1.25rem; }
.panel-list button:not(:disabled):hover, .panel-strip button:hover { background-color: rgb(var(--selection) / .12); }
.panel-filters { display: flex; flex-wrap: wrap; gap: .5rem; margin: .7rem 0; }
.panel-filters input { flex: 2 1 12rem; }
.panel-filters select { flex: 1 1 8rem; max-width: 100%; }
.panel-candidate { display: flex; width: 100%; gap: .75rem; align-items: center; padding: .6rem .75rem; font-size: .8125rem; }
.panel-candidate span:last-child { color: rgb(var(--selection)); }
.panel-candidate[aria-disabled="true"] span:last-child { color: rgb(var(--muted-foreground)); }
.panel-delete { margin-top: 1rem; }
.panel-confirmation, .panel-options {
  margin:auto; width:min(23rem,94vw); padding:1rem; border:1px solid rgb(var(--border)); border-radius:.75rem;
  background:rgb(var(--panel)); color:rgb(var(--foreground));
}
.panel-confirmation::backdrop, .panel-options::backdrop { background:rgb(var(--background) / .7); }
.panel-confirmation h3 { overflow-wrap:anywhere; }
.panel-confirmation .panel-tools { margin-top:1rem; }
.panel-confirmation .panel-tools button { flex:1 0 auto; padding-inline:.5rem; }
@media (max-width: 800px) {
  .panel-columns { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  .panel-tools { gap: .35rem; }
  .panel-tools button { padding-inline: .65rem; }
  .panel-list { max-height: 35vh; }
  .panel-grip { width: .65rem; font-size: 0; }
  .custom-panels input, .custom-panels select { font-size: 1rem; }
}
@media (max-width: 510px) {
  .panel-edit-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  .panel-name:only-of-type { grid-column: 1 / -1; }
  .panel-order select { width: 100%; }
  .panel-filters input { flex-basis: 100%; }
}
.expanded { --aircraft-view-offset:0px; position:fixed; inset:0; z-index:150; overflow:auto; padding:clamp(.4rem,1.6vw,1.4rem); margin:0; background:rgb(var(--background)); }
.grid-bar {
  display:flex; align-items:center; padding:.375rem 0 .625rem; margin-bottom:0;
  background:rgb(var(--background)); gap:.625rem;
}
.grid-bar label { display:flex; align-items:center; gap:.5rem; }
.grid-bar .panel-name { container-type:inline-size; max-width:24rem; }
.grid-bar .panel-name input { width:0; flex:1; font-weight:600; }
@container (max-width:14rem) {
  .grid-bar .panel-name span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
}
.grid-bar .panel-order { flex:none; white-space:nowrap; }
.grid-bar .panel-order select { width:4rem; }
.grid-bar + .panel-validation { margin:.25rem 0 .75rem; }
.panel-edit-bar svg { width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
.grid-bar .ff-icon-button { width:44px; padding:0; }
.grid-bar button { display:inline-flex; align-items:center; justify-content:center; gap:.4rem; }
.grid-bar .studio-history { flex-wrap:nowrap; }
.grid-bar .studio-tools .segment button { padding-inline:.65rem; }
.grid-bar [data-panel-full] { padding-inline:.7rem; }
.studio .panel-picker { top:calc(var(--aircraft-view-offset,0px) + .5rem); }
@container (min-width:925px) {
  .grid-bar { position:sticky; top:var(--aircraft-view-offset,0px); z-index:3; }
  .grid-bar .panel-name { flex-basis:0; }
  .studio .panel-picker { top:calc(var(--aircraft-view-offset,0px) + 5rem); }
  .studio .canvas-wrap { --tile-clearance:5rem; }
}
@container (max-width:1080px) {
  .panel-edit-actions { padding-inline-start:.5rem; gap:.375rem; }
  .grid-bar { gap:.5rem; }
  .grid-bar [data-panel-full] span { display:none; }
  .grid-bar [data-panel-full] { width:44px; padding:0; }
}
@container (min-width:481px) and (max-width:924px) {
  .grid-bar .studio-tools { flex:1 1 calc(100% - 10rem); order:1; }
  .grid-bar .studio-history { order:1; }
  .studio-tools .segment { flex:auto; }
}
@container (max-width:620px) {
  .grid-bar { gap:.4rem; }
  .grid-bar .panel-name { flex-basis:7rem; }
  .panel-edit-actions button { padding-inline:.625rem; }
  .grid-bar .studio-tools .segment button { padding-inline:.35rem; }
  .grid-bar .segment svg { display:none; }
}
@container (max-width:480px) {
  .grid-bar { gap:.5rem .25rem; }
  .grid-bar .panel-order { margin-left:.5rem; }
  .panel-edit-actions { grid-column:1 / -1; }
  .panel-edit-actions button { flex:1 0 auto; }
  .panel-edit-bar:not(.grid-bar) .panel-edit-actions {
    width:100%; padding:.5rem 0 0; border-inline-start:0; border-top:1px solid rgb(var(--border));
  }
  .grid-bar .studio-history { gap:.25rem; flex:none; }
  .grid-bar .studio-tools { display:grid; width:100%; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .grid-bar .studio-tools .segment button { padding-inline:.1rem; }
}
@container (max-width:340px) {
  .grid-bar .studio-history { flex:1 0 100%; }
  .grid-bar [data-panel-full] { flex:1; }
  .grid-bar [data-panel-full] span { display:inline; }
  .grid-bar .panel-edit-actions { width:100%; padding:.5rem 0 0; border-inline-start:0; border-top:1px solid rgb(var(--border)); }
}
.guard-choice { width:100%; justify-content:space-between; padding:.5rem .75rem; font-size:.85rem; }
.guard-choice[aria-pressed=true] span { color:rgb(var(--selection)); }
.expanded.immersive {
  display:flex; flex-direction:column; height:100dvh;
  padding-top:env(safe-area-inset-top);
  padding-bottom:max(3px,env(safe-area-inset-bottom));
  padding-left:max(.35rem,env(safe-area-inset-left));
  padding-right:max(.35rem,env(safe-area-inset-right));
  overscroll-behavior:contain;
  scrollbar-width:thin;
}
.expanded.immersive > .aircraft-command-panel { min-height:0; overflow:auto; }
.expanded.immersive:has(.panel-canvas.entering) {
  /* Follow Safari's visible area without exposing the page above the panel. */
  padding-top:calc(env(safe-area-inset-top, 0px) + var(--ff-visual-viewport-offset-top, 0px));
  overflow:clip;
}
.expanded.immersive:has([data-cdu-panel]) {
  top:var(--ff-visual-viewport-offset-top, 0px);
  height:var(--ff-visual-viewport-height, 100dvh);
  padding-inline:env(safe-area-inset-left) env(safe-area-inset-right);
}
.expanded.immersive > p { flex:none; }
.panel-toolbar.paired { flex-wrap:nowrap; gap:.375rem; margin-bottom:.5rem; }
.panel-toolbar.paired .panel-strip { flex:1 1 0; padding-block:0; }
.panel-toolbar.paired [data-panel-select] { display:none; }
.panel-toolbar.paired .panel-strip button:focus-visible { outline-offset:-2px; }
.panel-toolbar.paired .panel-actions, .panel-toolbar.paired [data-panel-lock] { flex:none; }
@container (max-width:540px) {
  .panel-toolbar.paired .panel-library { display:none; }
  .panel-toolbar.paired [data-panel-select] {
    display:block; flex:1 1 0; width:0; text-overflow:ellipsis; font-size:1rem;
    font-weight:600; color:rgb(var(--selection)); background:rgb(var(--panel));
  }
  .panel-toolbar .panel-actions button { padding-inline:.5rem; font-size:.8rem; }
  .panel-toolbar.authoring .panel-actions button:is([data-panel-full],[data-panel-new],[data-panel-copy]) span { display:none; }
  .panel-toolbar.authoring .panel-actions { justify-content:flex-end; flex:1 0 100%; }
  .panel-toolbar.authoring .panel-actions .panel-title { flex-basis:100%; }
  .panel-toolbar.paired button { padding-inline:.5rem; }
}
.panel-tools button[aria-pressed=true], .panel-candidate[aria-pressed=true] { background:rgb(var(--selection) / .16); color:rgb(var(--selection)); }
.segment { display:flex; align-items:stretch; min-width:0; gap:3px; padding:3px; border:1px solid rgb(var(--border) / .65); background:rgb(var(--background)); border-radius:.55rem; }
.segment button { flex:1 0 auto; white-space:nowrap; padding:0 .8rem; font-weight:600; text-transform:capitalize; font-size:.83rem; color:rgb(var(--muted-foreground)); border-radius:.35rem; }
.segment button[aria-pressed=true] { background:rgb(var(--selection) / .18); color:rgb(var(--foreground)); box-shadow:inset 0 0 0 1px rgb(var(--selection) / .4); }
.panel-columns.studio { grid-template-columns:minmax(0,1fr); align-items:start; gap:1rem; padding-top:.75rem; scroll-margin-top:var(--aircraft-view-offset,0px); }
.studio .canvas-wrap { --tile-scroll-offset:calc(var(--aircraft-view-offset,0px) + var(--tile-clearance,3.5rem)); }
.layout-note { display:flex; flex-wrap:wrap; justify-content:space-between; gap:.25rem .75rem; margin-bottom:.5rem; font-size:.8125rem; color:rgb(var(--muted-foreground)); }
.options-hint { color:rgb(var(--selection)); font-weight:600; }
.studio:has(.inspector:popover-open) .options-hint { visibility:hidden; }
@media (hover:none) and (pointer:coarse) { .options-hint { display:none; } }
/* Keep the lower row reachable on laptops with the route progress bar visible. */
@media (min-width:1024px) and (max-height:820px) {
  .custom-panels:not(.expanded):has(.grid-bar) { margin-top:.25rem; }
  .grid-bar { padding-block:.25rem .375rem; }
  .panel-columns.studio { padding-top:.25rem; }
  .layout-note { margin-bottom:.25rem; }
}
.expanded .studio .canvas-wrap { --editor-chrome:12rem; }
.tile-tools-link {
  position:sticky; top:var(--aircraft-view-offset, 0px); z-index:2; padding:.5rem; border-radius:.5rem;
  background:rgb(var(--panel)); color:rgb(var(--selection)); border:1px solid rgb(var(--border));
}
.place-on-grid { display:flex; gap:.5rem; align-items:center; padding:0 0 0 .65rem; font-size:.875rem; }
.place-on-grid span { flex:1; overflow-wrap:anywhere; }
.place-on-grid button { flex:none; min-width:44px; }
.place-on-grid [aria-label] { font-size:1.25rem; }
@container (min-width:905px) {
  .panel-columns.studio { grid-template-columns:minmax(0,1fr) clamp(265px,28cqw,335px); }
  .studio .panel-picker { position:sticky; }
  .tile-tools-link { display:none; }
}
@container (min-width:576px) {
  .panel-columns.phone-editor { grid-template-columns:minmax(0,400px) clamp(16rem,40cqw,24rem); justify-content:center; }
  .phone-editor .tile-tools-link { display:none; }
  .phone-editor .panel-picker { position:sticky; }
}
.canvas-wrap.phone { width:min(100%,400px); margin-inline:auto; }
.studio .panel-picker { padding:1rem; border-radius:.7rem; background:rgb(var(--panel)); border:1px solid rgb(var(--border) / .6); }
/* In landscape on a phone the inspector is taller than the workspace.
   Let its lower controls scroll past the bottom navigation. */
@media (max-height:500px) {
  .studio .panel-picker { position:static; }
}
.inspector {
  display:grid; grid-template-columns:minmax(0,1fr); gap:.5rem; margin-bottom:.875rem; padding-bottom:.875rem;
  scroll-margin-top:calc(var(--aircraft-view-offset,0px) + 4rem); border-bottom:1px solid rgb(var(--border));
}
.inspector[popover] {
  position:fixed; inset:0; margin:auto; width:min(21rem,100vw - 1rem); max-height:calc(100dvh - 1rem);
  overflow:auto; padding:.875rem; color:rgb(var(--foreground)); background:rgb(var(--panel));
  border:1px solid rgb(var(--selection) / .7); border-radius:.75rem; box-shadow:0 .75rem 2rem rgb(0 0 0 / .4);
}
@supports (position-area:right) {
  @media (min-width:760px) {
    .inspector[popover] {
      position-anchor:--selected-tile; position-area:right; position-try-fallbacks:flip-inline, bottom, top;
      inset:auto; margin:.5rem;
    }
  }
}
.inspector .option-label { color:rgb(var(--muted-foreground)); font-size:.8125rem; }
.inspector .panel-list-heading h3 { flex:1; }
.inspector .panel-list-heading button:hover { color:rgb(var(--selection)); }
.inspector [data-remove-tile] { margin-left:auto; }
.placement { color:rgb(var(--selection)); font-size:.875rem; margin-top:.625rem; }
.placement .panel-tools { margin-top:.5rem; }
.inspector .panel-hint { margin:0; }
.inspector .segment { flex-wrap:wrap; }
.inspector .segment button { padding:0 .28rem; }
.inspector [data-tile-face=auto] { text-transform:none; }
.inspector .tile-sizes button { min-width:44px; }
.inspector .tile-sizes:has(> :nth-child(6)) { display:grid; grid-template-columns:repeat(3,1fr); }
.tile-sizes [aria-disabled=true] { opacity:.5; cursor:not-allowed; }
.segment button:hover:not([aria-pressed=true],[aria-disabled=true]) { background:rgb(var(--selection) / .08); color:rgb(var(--foreground)); }
.inspector .panel-list-heading button { font-size:1.2rem; width:44px; }
.studio .picker-hint { margin:.25rem 0 0; font-size:.8125rem; }
.studio .panel-candidate[data-can-drag] { cursor:grab; user-select:none; touch-action:pan-y; padding-left:0; }
.studio .panel-candidate[data-can-drag]:active { cursor:grabbing; background:rgb(var(--selection) / .16); }
.picker-grip { display:grid; place-items:center; width:2.25rem; min-height:44px; margin-block:-.6rem; margin-right:-.5rem; align-self:stretch; color:rgb(var(--selection)); font-size:1.125rem; touch-action:none; }
.studio .panel-list { max-height:clamp(12rem,36vh,28rem); }
.studio .panel-candidate { gap:.5rem; }
@media (max-width:1100px) {
  .studio .panel-picker { padding:.65rem; }
}
@media (max-width:510px) {
  .panel-tools button, .segment button { padding-inline:.55rem; }
  .panel-toolbar { gap:.6rem; }
}
</style>
