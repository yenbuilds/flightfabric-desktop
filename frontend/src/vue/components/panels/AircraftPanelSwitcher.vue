<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { usePanelWorkspace } from '../../stores/aircraft/aircraft-panels.js';
import { panelNameConflict, styles } from '../../../aircraft/panels/panel-layout.js';

const emit = defineEmits(['exit']);
const styleOverride = defineModel('styleOverride', { type: String, default: '' });
const { library, studio } = usePanelWorkspace();
const handle = ref(null);
const drawer = ref(null);
// Keep a saved copy and its namesake distinct even outside the grouped drawer.
function panelLabel(panel) {
  return panel.isDefaultPanel && panelNameConflict(library.savedPanels, panel) ? panel.name + ' · Default' : panel.name;
}
const currentLabel = computed(() => panelLabel(library.selected));
const navigation = computed(() => {
  const { groups, selected } = library;
  for (const { label, panels } of groups) {
    const i = panels.findIndex(panel => panel.id === selected?.id);
    if (i < 0) continue;
    return {
      label,
      adjacent: panels.length > 1 ? [
        { direction: 'Previous', panel: panels.at(i - 1) },
        { direction: 'Next', panel: panels[(i + 1) % panels.length] },
      ] : [],
    };
  }
  return { label: 'Panels', adjacent: [] };
});
const supportsHaptics = ref(false);
const warning = ref('');
const reveal = ref(null);
const tapSlop = 9, swipeDistance = 36;
let swipe = null, suppressClick = false;

function openDrawer() {
  if (!library.canRead || drawer.value.open) return;
  supportsHaptics.value = !studio && navigator.maxTouchPoints > 0 && typeof navigator.vibrate === 'function';
  // Touch browsers do not always focus the opener. Give the native modal a
  // stable return target, even when the selected panel is replaced.
  handle.value.focus({ preventScroll: true });
  drawer.value.showModal();
  const current = drawer.value.querySelector('[aria-current="true"]');
  current?.focus({ preventScroll: true });
  current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function resetSwipe() {
  swipe = null;
  reveal.value = null;
}

function dismiss() {
  resetSwipe();
  if (drawer.value?.open) drawer.value.close();
}

// Only the grip and the native dialog own gestures. The grid keeps its own
// pointer stream, even when a dial or a thumbwheel crosses the screen edge.
function startSwipe(event) {
  if (!event.isPrimary || event.button !== 0) return cancelSwipe();
  suppressClick = false;
  const opening = event.currentTarget === handle.value;
  // Touch hit testing can retarget a near miss in the gap to the grip.
  // Only accept a tap or pull that actually began inside its bounds.
  if (opening) {
    const r = handle.value.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX >= r.right || event.clientY < r.top || event.clientY >= r.bottom) {
      suppressClick = true;
      return;
    }
  }
  const vertical = library.handleSide === 'top';
  // Vertical movement in the list always scrolls it. Drag the header or
  // footer to close the top drawer.
  if (!opening && vertical && event.target.closest('.drawer-scroll')) return;
  swipe = { id:event.pointerId, x:event.clientX, y:event.clientY, opening, vertical,
    inward:library.handleSide === 'right' ? -1 : 1 };
  // Capture on the original button so a tap still selects that row.
  (event.target.closest('button') || event.target).setPointerCapture(event.pointerId);
}

function moveSwipe(event) {
  if (event.pointerId !== swipe?.id) return;
  const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
  const distance = (swipe.vertical ? dy : dx) * swipe.inward;
  const drift = Math.abs(swipe.vertical ? dx : dy);
  if (reveal.value == null) {
    if (Math.max(Math.abs(distance),drift) < tapSlop) return;
    suppressClick = true;
    if ((swipe.opening ? distance : -distance) <= drift * 1.25) return cancelSwipe();
    if (swipe.opening) openDrawer();
    const body = drawer.value.firstElementChild;
    swipe.extent = swipe.vertical ? body.offsetHeight : body.offsetWidth;
  }
  swipe.travel = swipe.opening ? distance : -distance;
  reveal.value = Math.min(1, Math.max(0, (swipe.opening ? 0 : 1) + distance / swipe.extent));
}

function finishSwipe(event) {
  moveSwipe(event);
  if (event.pointerId !== swipe?.id) return;
  if (reveal.value == null) return resetSwipe();
  const crossed = swipe.travel >= swipeDistance;
  if (swipe.opening ? !crossed : crossed) dismiss();
  else resetSwipe();
}

function cancelSwipe() {
  if (!swipe) return;
  suppressClick = true;
  if (swipe.opening) dismiss();
  else resetSwipe();
}

// A browser can omit the synthetic click after touch scrolling. Handle only
// grip and backdrop taps here and prevent the tap reaching the uncovered panel.
function touchTap(event) {
  if (!event.cancelable || event.touches.length) return;
  event.preventDefault();
  if (suppressClick) return;
  if (event.currentTarget === handle.value) openDrawer();
  else dismiss();
}

function preventSwipeClick(event) {
  if (!suppressClick || !event.detail) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

const gestures = {
  pointerdown: startSwipe, pointermove: moveSwipe, pointerup: finishSwipe,
  pointercancel: cancelSwipe, lostpointercapture: cancelSwipe,
};

function selectPanel(id, event) {
  if (!library.canRead) return;
  const previous = library.selected?.id;
  library.select(id);
  if (event.pointerType === 'touch' && previous !== library.selected?.id) library.pulse();
  dismiss();
}

function reportPreference(saved) {
  warning.value = saved ? '' : 'This browser could not remember your choice.';
}

function onVisibilityChange() {
  if (document.hidden) dismiss();
}

// Voice navigation, a PC deletion or a parked page can retire the chooser.
watch(() => library.selected?.id, dismiss);
onMounted(() => {
  handle.value.focus({ preventScroll: true });
  window.addEventListener('pagehide', dismiss);
  window.addEventListener('blur', cancelSwipe);
  window.addEventListener('resize', cancelSwipe);
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  dismiss();
  window.removeEventListener('pagehide', dismiss);
  window.removeEventListener('blur', cancelSwipe);
  window.removeEventListener('resize', cancelSwipe);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <div class="panel-navigation" :data-side="library.handleSide">
    <button ref="handle" type="button" class="switch-handle" data-panel-handle
      :class="{ locked: library.controlsLocked }" :data-side="library.handleSide" aria-haspopup="dialog"
      :title="currentLabel + (library.handleSide === 'top' ? ' · Tap or swipe down for panels' : ' · Tap or swipe inward for panels')"
      :aria-label="navigation.label + ', switch panels, current panel ' + currentLabel + (library.controlsLocked ? ', controls locked' : '')"
      v-on="gestures" @touchend.self="touchTap" @click.capture="preventSwipeClick" @click="openDrawer">
      <span class="handle-tab" aria-hidden="true">
        <span>{{ navigation.label }}</span>
        <small v-if="library.selected.defaultPanelKey === 'cdu'">{{ library.selected.name }}</small>
        <svg v-if="library.controlsLocked" viewBox="0 0 24 24">
          <rect x="4" y="10" width="16" height="12" rx="3" />
          <path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2" />
        </svg>
        <svg class="grip" viewBox="0 0 16 16">
          <path d="m3 6 5 5 5-5" />
        </svg>
      </span>
    </button>
    <button v-for="{ direction, panel } in navigation.adjacent" :key="direction" type="button" class="adjacent"
      :data-panel-step="direction.toLowerCase()" :title="panelLabel(panel)" :aria-label="direction + ' panel, ' + panelLabel(panel)"
      @click="selectPanel(panel.id, $event)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4-6 6 6 6" /></svg>
      <span>{{ panelLabel(panel) }}</span>
    </button>
    <button type="button" class="exit-panel" data-panel-close aria-label="Exit full screen" @click="emit('exit')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 7h5V2m6 0v5h5M2 13h5v5m6 0v-5h5" /></svg>
      <span>Exit</span>
    </button>
  </div>

  <dialog ref="drawer" class="panel-drawer" aria-label="Switch panels" data-panel-drawer
    :data-side="library.handleSide" :style="reveal == null ? undefined : { '--reveal': reveal }"
    :class="{ dragging: reveal != null }" v-on="gestures" @click.capture="preventSwipeClick"
    @touchend.self="touchTap" @click.self="dismiss" @cancel="cancelSwipe">
    <div class="drawer-body">
      <div class="drawer-head">
        <h2>Panels</h2>
        <button v-if="library.paired" type="button" class="drawer-lock" data-panel-lock
          :aria-pressed="library.controlsLocked" :aria-label="(library.controlsLocked ? 'Unlock' : 'Lock') + ' panel controls on this screen'"
          @click="reportPreference(library.toggleLock()); dismiss()">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="10" width="16" height="12" rx="3" />
            <path :d="library.controlsLocked ? 'M7 10V7a5 5 0 0 1 10 0v3' : 'M7 10V7a5 5 0 0 1 10 0'" />
            <path d="M12 15v2" />
          </svg>
          {{ library.controlsLocked ? 'Unlock' : 'Lock' }}
        </button>
        <button type="button" aria-label="Close panel selector" @click="dismiss">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
        </button>
      </div>
      <div class="drawer-scroll">
        <nav aria-label="Available panels">
          <div v-for="group in library.groups" :key="group.label" role="group" :aria-label="group.label">
            <h3>{{ group.label }}</h3>
            <button v-for="panel in group.panels" :key="panel.id" type="button"
              :data-panel-pick="panel.id" :aria-current="panel.id === library.selected.id ? 'true' : undefined"
              @click="selectPanel(panel.id, $event)">
              <span class="panel-number" aria-hidden="true"></span>
              <span>{{ panelLabel(panel) }}<small v-if="panel.deviceHint">{{ panel.deviceHint }}</small></span>
              <svg v-if="panel.id === library.selected.id" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m3.5 10 4.5 4.5 8.5-9" />
              </svg>
            </button>
          </div>
        </nav>
        <div class="drawer-settings">
          <fieldset v-if="library.selected.layout">
            <legend>Panel layout</legend>
            <button v-for="choice in ['auto', 'phone', 'tablet']" :key="choice" type="button"
              :data-panel-layout-option="choice" :aria-pressed="choice === library.layoutChoice"
              @click="reportPreference(library.chooseLayout(choice))">{{ choice === 'auto' ? 'Automatic' : choice }}</button>
          </fieldset>
          <fieldset v-if="library.selected.layout" class="fit">
            <legend>Grid fit</legend>
            <button v-for="(label, choice) in { auto:'Auto fit', exact:'Fit exactly', comfort:'Comfort' }" :key="choice" type="button"
              :data-panel-fit-option="choice" :aria-pressed="choice === library.fitChoice"
              @click="reportPreference(library.chooseFit(choice))">{{ label }}</button>
          </fieldset>
          <p v-if="library.selected.layout" class="fit-note" aria-live="polite">
            {{ library.fitChoice === 'exact' ? 'Shrinks controls to fit the screen.'
              : library.fitChoice === 'comfort' ? 'Regular sizes. Scroll as needed.'
              : 'Fits controls on screen. Scroll if needed.' }}
          </p>
          <fieldset v-if="!library.canEdit && library.selected.layout">
            <legend>Display style</legend>
            <button v-for="style in styles" :key="style" type="button" :data-panel-style="style"
              :aria-pressed="(styleOverride || library.selected.layout.style) === style"
              @click="styleOverride = style">{{ style }}</button>
          </fieldset>
          <fieldset v-if="library.paired || supportsHaptics" class="startup">
            <legend>On this device</legend>
            <button v-if="library.paired" type="button" data-panel-pin :aria-pressed="library.pinnedId === library.selected.id"
              @click="reportPreference(library.togglePin())">
              {{ library.pinnedId === library.selected.id ? '✓ ' : '' }}Open this panel at startup
            </button>
            <button v-if="supportsHaptics" type="button" data-panel-haptics :aria-pressed="library.haptics"
              @click="reportPreference(library.toggleHaptics())">
              Haptic feedback · {{ library.haptics ? 'On' : 'Off' }}
            </button>
          </fieldset>
          <fieldset>
            <legend>Drawer position</legend>
            <button v-for="side in ['left', 'top', 'right']" :key="side" type="button" :data-panel-side="side"
              :aria-pressed="side === library.handleSide" @click="reportPreference(library.chooseHandleSide(side))">{{ side }}</button>
          </fieldset>
          <p v-if="warning" role="status">{{ warning }}</p>
        </div>
      </div>
      <div class="drawer-foot">
        <button type="button" class="ff-button-secondary" data-panel-exit @click="emit('exit')">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 7h5V2m6 0v5h5M2 13h5v5m6 0v-5h5" /></svg>
          Exit full screen
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
button { min-height:44px; color:inherit; touch-action:manipulation; }
button:focus-visible { outline:2px solid rgb(var(--selection)); outline-offset:-3px; }
svg { width:20px; height:20px; flex:none; fill:none; stroke:currentColor; stroke-width:1.65; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
/* Keep every navigation target in the original grip row. The two-pixel
   gap belongs to neither the navigation nor the aircraft controls. */
.panel-navigation {
  --exit-space:84px;
  order:-1; flex:none; display:grid; position:relative; container-type:inline-size;
  /* Keep the selector centred with room on either side for an arrow and Exit. */
  grid-template-columns:minmax(0,1fr) min(152px, 100% - 180px) minmax(0,1fr); align-items:center;
  margin-bottom:2px; height:44px;
}
.switch-handle {
  grid-area:1/2; height:44px;
  display:flex; justify-content:center; align-items:center; padding:0; color:rgb(var(--selection));
  touch-action:pan-y pinch-zoom; user-select:none; -webkit-touch-callout:none;
}
.switch-handle[data-side=top] { touch-action:pan-x pinch-zoom; }
.adjacent {
  display:flex; align-items:center; justify-content:center; gap:.25rem; min-width:44px;
  max-width:calc(100% - var(--exit-space)); padding:0 .5rem; border-radius:.375rem;
  font-size:.875rem; font-weight:600; color:rgb(var(--muted-foreground));
}
.adjacent svg { color:rgb(var(--selection)); }
.adjacent span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
[data-panel-step=previous] { grid-area:1/1; justify-self:start; }
[data-panel-step=next] { grid-area:1/3; justify-self:end; margin-right:var(--exit-space); flex-direction:row-reverse; }
[data-panel-step=next] svg { transform:rotate(180deg); }
.panel-navigation[data-side=left] { grid-template-columns:min(152px, 100% - 88px) repeat(2,minmax(0,1fr)); padding-right:76px; }
.panel-navigation[data-side=right] { grid-template-columns:repeat(2,minmax(0,1fr)) min(152px, 100% - 88px); padding-left:76px; }
[data-side=left] .switch-handle { grid-column:1; }
[data-side=right] .switch-handle { grid-column:3; }
[data-side=left] [data-panel-step=previous], [data-side=right] [data-panel-step=next] { grid-column:2; }
.panel-navigation:not([data-side=top]) .adjacent { max-width:100%; margin:0; justify-self:center; }
.exit-panel {
  position:absolute; top:0; right:0; height:44px;
  display:flex; align-items:center; justify-content:center; gap:.375rem; padding:0 .625rem;
  font-size:.875rem; font-weight:600; color:rgb(var(--foreground)); border-radius:.375rem;
}
[data-side=right] .exit-panel { right:auto; left:0; }
.exit-panel:active, .adjacent:active { background:rgb(var(--selection) / .16); }
@container (max-width:580px) {
  .adjacent span { display:none; }
}
@container (max-width:409px) {
  .adjacent { --exit-space:46px; }
  .exit-panel { width:44px; padding:0; }
  .exit-panel svg { display:none; }
}
.handle-tab {
  display:grid; grid-template-rows:auto auto; grid-auto-flow:column; align-content:center; align-items:center; column-gap:3px;
  min-height:32px; padding:2px 6px; pointer-events:none; font-size:.875rem; font-weight:600; line-height:1.15;
  background:rgb(var(--panel)); border:1px solid rgb(var(--selection) / .45); border-radius:.5rem;
}
.handle-tab small { grid-area:2/1; font-size:.75rem; }
.handle-tab svg { grid-row:1/-1; }
.handle-tab svg, .drawer-lock svg { width:16px; height:16px; }
@container (max-width:339px) {
  .handle-tab { font-size:.8125rem; column-gap:2px; padding-inline:4px; }
  .handle-tab svg { width:14px; height:14px; }
}
[data-side=left] .grip { transform:rotate(-90deg); }
[data-side=right] .grip { transform:rotate(90deg); }
.locked .handle-tab { color:rgb(var(--warning)); border-color:rgb(var(--warning) / .6); }
.switch-handle:focus-visible { outline:0; }
.switch-handle:focus-visible .handle-tab { outline:2px solid currentColor; outline-offset:-2px; }
.panel-drawer, .drawer-scroll { touch-action:pan-y pinch-zoom; user-select:none; -webkit-touch-callout:none; }
.panel-drawer {
  position:fixed; inset:0; width:100%; max-width:none; height:100%; max-height:100dvh;
  margin:0; padding:0; border:0; background:transparent; color:rgb(var(--foreground)); overflow:hidden;
}
.panel-drawer::backdrop { background:rgb(var(--background) / .7); opacity:var(--reveal,1); }
.drawer-body {
  --from-x:-100%; --from-y:0%;
  width:min(21rem,calc(100% - 48px)); height:100%; display:flex; flex-direction:column;
  padding-block:env(safe-area-inset-top) env(safe-area-inset-bottom);
  padding-left:env(safe-area-inset-left); background:rgb(var(--panel));
  border-right:1px solid rgb(var(--border)); box-shadow:0 0 32px #0006;
}
[data-side=right] .drawer-body {
  --from-x:100%; margin-left:auto; padding-left:0; padding-right:env(safe-area-inset-right);
  border-left:1px solid rgb(var(--border)); border-right:0;
}
.panel-drawer[data-side=top] { touch-action:manipulation; }
[data-side=top] .drawer-body {
  --from-x:0%; --from-y:-100%;
  width:min(21rem,calc(100% - 24px)); height:auto; max-height:calc(100% - 24px - env(safe-area-inset-bottom));
  margin-inline:auto; padding:env(safe-area-inset-top) 0 0;
  border:1px solid rgb(var(--border)); border-top:0; border-radius:0 0 .875rem .875rem;
}
[data-side=top] .drawer-scroll { flex:1 1 auto; }
[data-side=top] .drawer-head, [data-side=top] .drawer-foot { touch-action:pan-x pinch-zoom; }
@media (prefers-reduced-motion:no-preference) {
  .panel-drawer { transition:display .16s allow-discrete, overlay .16s allow-discrete; }
  .panel-drawer:not(.dragging) .drawer-body { transition:transform .16s ease-out; }
  .panel-drawer:not(.dragging)::backdrop { transition:opacity .16s ease-out; }
  .panel-drawer:not([open]) .drawer-body { transform:translate(var(--from-x),var(--from-y)); }
  .panel-drawer:not([open])::backdrop { opacity:0; }
  @starting-style {
    .panel-drawer[open] .drawer-body { transform:translate(var(--from-x),var(--from-y)); }
    .panel-drawer[open]::backdrop { opacity:0; }
  }
}
.panel-drawer.dragging .drawer-body {
  transform:translate(calc(var(--from-x) * (1 - var(--reveal))),calc(var(--from-y) * (1 - var(--reveal))));
}
.drawer-head, .drawer-foot { padding:.625rem 1rem; flex:none; }
.drawer-head { display:flex; align-items:center; gap:.5rem; border-bottom:1px solid rgb(var(--border) / .7); }
.drawer-head h2 { margin-right:auto; font-weight:650; font-size:1.125rem; }
.drawer-head button { width:44px; display:grid; place-items:center; border-radius:.375rem; }
.drawer-head .drawer-lock { display:flex; gap:.375rem; width:auto; padding:0 .75rem;
  border:1px solid rgb(var(--border)); font-weight:600; font-size:.875rem; }
.drawer-lock[aria-pressed=true] { color:rgb(var(--warning)); border-color:rgb(var(--warning) / .5); }
.drawer-scroll { flex:1; min-height:0; display:flex; flex-direction:column; overflow:auto; overscroll-behavior:contain; }
nav { flex:none; padding:.75rem; display:grid; gap:.875rem; counter-reset:panel; }
nav [role=group] { display:grid; gap:.25rem; }
nav small { display:block; font-size:.8125rem; font-weight:400; color:rgb(var(--muted-foreground)); }
nav h3 { padding-inline:.75rem; color:rgb(var(--muted-foreground)); font-size:.8125rem; font-weight:600; }
nav button {
  display:grid; grid-template-columns:1.5rem minmax(0,1fr) 1.25rem; align-items:center; gap:.5rem;
  min-height:48px; text-align:left; padding:.625rem .75rem; font-weight:600; line-height:1.25;
  border:1px solid transparent; border-radius:.5rem; overflow-wrap:anywhere;
}
.panel-number { font-size:.8rem; font-weight:500; color:rgb(var(--muted-foreground)); font-variant-numeric:tabular-nums; }
.panel-number::before { counter-increment:panel; content:counter(panel, decimal-leading-zero); }
nav button[aria-current=true], fieldset button[aria-pressed=true] {
  background:rgb(var(--selection) / .14); border-color:rgb(var(--selection) / .6); color:rgb(var(--selection));
}
nav button[aria-current=true] .panel-number { color:inherit; }
@media (hover:hover) {
  .switch-handle:hover .handle-tab { background:rgb(var(--selection) / .1); }
  nav button:hover, .drawer-head button:hover { background:rgb(var(--selection) / .1); }
}
.drawer-settings { padding:1rem; display:grid; gap:.875rem; border-top:1px solid rgb(var(--border) / .7); margin-top:auto; flex:none; }
fieldset { display:flex; gap:.25rem; min-width:0; }
legend { font-weight:600; font-size:.8125rem; margin-bottom:.4rem; color:rgb(var(--muted-foreground)); }
fieldset button { flex:1; font-size:.875rem; text-transform:capitalize; border:1px solid rgb(var(--border)); border-radius:.375rem; }
.startup { flex-direction:column; }
.startup button { flex:none; }
.fit button, .startup button { text-transform:none; line-height:1.1; }
.drawer-settings .fit-note { margin-top:-.5rem; font-size:.8125rem; color:rgb(var(--muted-foreground)); }
.drawer-settings p { color:rgb(var(--warning)); font-size:.875rem; }
.drawer-foot { border-top:1px solid rgb(var(--border) / .7); }
.drawer-foot button { display:flex; justify-content:center; align-items:center; gap:.625rem; width:100%; }
</style>
