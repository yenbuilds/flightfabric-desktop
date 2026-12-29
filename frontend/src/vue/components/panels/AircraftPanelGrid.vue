<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { usePanelWorkspace } from '../../stores/aircraft/aircraft-panels.js';
import { useAircraftSpecificStore } from '../../stores/aircraft/aircraft-specific.js';
import { panelPresetReading, panelRadioReady } from '../../composables/usePanelReadings.js';
import { limits, screens, intersects, fitsBox, boxAtCell, fitsSize, isGridCommand, sizesFor } from '../../../aircraft/panels/panel-layout.js';
import AircraftPanelInstrument from './AircraftPanelInstrument.vue';

const props = defineProps({
  panel: { type: Object, required: true }, readings: Object, legends: Object, edit: Boolean, screen: String, selected: Number,
  cell: Array, candidate: String, atLimit: Boolean, locked: Boolean, styleOverride: String, fit: String, inputKey: String,
});
const emit = defineEmits(['select', 'place', 'move', 'notice']);
const { controls, library, studio } = usePanelWorkspace();
const aircraft = studio ? null : useAircraftSpecificStore();
const grid = ref(null), compact = ref(false), ghost = ref(null), sending = ref(false), error = ref('');
const canvas = ref(null), scale = ref(1), overflowY = ref(0);
const pannable = ref(false);
const screen = computed(() => props.screen || (compact.value ? 'phone' : 'tablet'));
const columns = computed(() => screens[screen.value]);
const items = computed(() => props.panel.layout.items);
const boxes = computed(() => items.value.map(item => item[screen.value]));
// Compare both saved versions on the displayed screen. Rotating the device
// or editing the other layout must not retire a staged target.
const layoutRevision = ref(0);
watch(() => props.panel.layout, (next, previous) => {
  if (props.edit) return;
  const visible = layout => JSON.stringify([layout.style,
    layout.items.map(item => [item[screen.value], item.face, item.hold])]);
  if (visible(next) !== visible(previous)) layoutRevision.value++;
});
const instrumentKey = computed(() => props.edit ? null : props.inputKey + ':' + layoutRevision.value);
const fitting = computed(() => !!props.fit && props.fit !== 'comfort');
// Auto fit compresses rows to their CSS minimums, then scrolls in either orientation.
const scaleToFit = computed(() => props.fit === 'exact');
// A packed template still needs a free drop target for an existing tile.
const moving = ref(false), incoming = ref(null);
const occupiedRows = computed(() => Math.max(1, ...boxes.value.map(([, y, , h]) => y + h)));
const presetGrid = computed(() => ['presets', 'my-presets'].includes(props.panel.defaultPanelKey));
const rows = computed(() => {
  const extra = props.edit && (((props.candidate || incoming.value) && !props.atLimit) || props.selected >= 0 || moving.value) ? 2 : 0;
  const minimum = fitting.value || presetGrid.value ? 1 : screen.value === 'phone' ? 6 : 4;
  return Math.min(limits.rows, Math.max(minimum, occupiedRows.value + extra));
});
const guidance = computed(() => !!props.panel.commandIds.length && props.panel.commandIds.every(id => props.legends?.[id]));
const theme = computed(() => props.styleOverride || props.panel.layout.style);
const busy = computed(() => sending.value || (!studio && Object.values(controls.pendingCommands).some(Boolean)));
const announcement = computed(() => {
  if (error.value) return error.value;
  if (!controls.availability.enabled) return controls.availability.reason;
  if (busy.value) return 'Waiting for the aircraft…';
  return controls.feedback.status !== 'idle' ? controls.feedback.actionText : '';
});
const tiles = computed(() => props.panel.commandIds.map((id, i) => {
  const item = items.value[i];
  const descriptor = library.layoutCommands[id];
  const command = isGridCommand(descriptor) ? descriptor : null;
  const unavailable = !command || command !== controls.getAircraftCommand(id);
  return { id, command, unavailable, label: descriptor?.label || id, hold: item.hold, box: boxes.value[i], face: item.face === 'auto' ? theme.value : item.face };
}));
const spaces = computed(() => {
  const cells = [];
  if (!props.edit || (props.atLimit && props.selected < 0 && !moving.value)) return cells;
  for (let y = 0; y < rows.value; y++) {
    for (let x = 0; x < columns.value; x++) {
      const box = [x, y, 1, 1];
      if (!boxes.value.some(other => intersects(box, other))) cells.push(box);
    }
  }
  return cells;
});
const position = ([x, y, w, h]) => ({ gridColumn: (x+1) + ' / span ' + w, gridRow: (y+1) + ' / span ' + h });
function possible(index, box) {
  if (!fitsBox(box, screen.value)) return null;
  const hits = boxes.value.map((b, i) => i !== index && intersects(box, b) ? i : -1).filter(i => i >= 0);
  if (!hits.length) return { index, box };
  if (hits.length === 1 && box.every((v,i) => v === boxes.value[hits[0]][i])) return { index, box, swap: hits[0] };
  return null;
}
function commit(change) {
  if (props.locked || !props.edit) return;
  if (!change) return emit('notice', 'Choose free space or swap controls of the same size.');
  const { index, box } = change;
  if (boxes.value[index].every((v,i) => v === box[i])) return;
  emit('move', change);
}
function tap(index) {
  if (props.locked || !props.edit) return;
  if (props.candidate) return emit('place', boxes.value[index], index);
  emit('select', index);
}
function openOptions(event, index) {
  if (!props.edit || props.locked) return;
  event.preventDefault();
  cancel();
  event.currentTarget.focus({ preventScroll:true });
  emit('select', index, true);
}
function space([x, y]) {
  if (props.locked || !props.edit) return;
  const index = props.selected;
  if (index < 0 || props.candidate) return emit('place', [x, y]);
  const [, , w, h] = boxes.value[index];
  commit(possible(index, [Math.min(x,columns.value-w),Math.min(y,rows.value-h),w,h]));
}
function keydown(e, index) {
  if (!props.edit) return;
  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) return openOptions(e, index);
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); tap(index); return; }
  if (e.key === 'Escape') { cancel(); return; }
  const arrows = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowDown: [0,1], ArrowUp: [0,-1] };
  const delta = arrows[e.key];
  if (!delta) return;
  e.preventDefault();
  const [x,y,w,h] = boxes.value[index], [dx,dy] = delta;
  commit(possible(index, [x+dx,y+dy,w,h]) || possible(index, [x+dx*w,y+dy*h,w,h]));
}
let drag = null, observer, resizeFrame, retired = false, draggedElement = null;
function wasDragged(e) {
  return e.detail && e.currentTarget === draggedElement;
}
function cancel() {
  const old = drag;
  ghost.value = incoming.value = drag = null;
  moving.value = false;
  old?.listeners.abort();
  if (old?.element.hasPointerCapture?.(old.pointer)) old.element.releasePointerCapture(old.pointer);
}
// Capture on the original row or tile. Both gestures preview the same grid
// geometry and a drag must never also activate its source button on release.
function track(e, source) {
  const element = e.currentTarget, listeners = new AbortController();
  const { signal } = listeners;
  drag = { ...source, element, listeners, pointer:e.pointerId, x:e.clientX, y:e.clientY };
  element.setPointerCapture(e.pointerId);
  // Electron can still deliver mouse events to the element under the cursor.
  // Follow this pointer across the window until release or cancellation.
  const capture = { signal, capture:true };
  const interrupted = event => { if (event.pointerId === e.pointerId) cancel(); };
  window.addEventListener('pointermove', move, capture);
  window.addEventListener('pointerup', end, capture);
  window.addEventListener('pointercancel', interrupted, capture);
  element.addEventListener('lostpointercapture', interrupted, { signal });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, capture);
}
function beginPickerDrag(e, id) {
  if (!props.edit || props.locked || drag || !e.isPrimary || e.button !== 0) return;
  draggedElement = null;
  if (props.panel.commandIds.includes(id)) return;
  const command = controls.getAircraftCommand(id);
  if (!isGridCommand(command)) return;
  track(e, { id, label:command.label, sizes:sizesFor(id, command.input.kind) });
}
defineExpose({ beginPickerDrag, wasDragged });
function begin(e, index) {
  if (!props.edit || props.locked || drag || !e.isPrimary || e.button !== 0) return;
  draggedElement = null;
  if (props.candidate) return;
  // Leave a sideways swipe to the scrollable canvas. A tap still selects
  // the tile and the grip still starts a deliberate move.
  if (pannable.value && e.pointerType === 'touch' && !e.target.closest('.handle')) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const [,,w,h] = boxes.value[index];
  track(e, { index, dx:Math.floor((e.clientX-rect.left)/rect.width*w), dy:Math.floor((e.clientY-rect.top)/rect.height*h) });
  moving.value = true;
}
function at(e) {
  const rect = grid.value.getBoundingClientRect(), css = getComputedStyle(grid.value);
  const pad = parseFloat(css.paddingLeft), gap = parseFloat(css.columnGap);
  const x = Math.floor((e.clientX-rect.left-pad+gap/2) * columns.value / (rect.width-2*pad+gap));
  // A knob with a push/pull row can make its two tracks taller. Use the
  // browser's resolved tracks so the drop target follows the visible cells.
  const offset = e.clientY - rect.top - parseFloat(css.paddingTop) + gap/2;
  let bottom = 0;
  const y = offset < 0 ? -1 : css.gridTemplateRows.split(' ').findIndex(height => {
    bottom += parseFloat(height) + gap;
    return offset < bottom;
  });
  return x >= 0 && y >= 0 && x < columns.value && y < rows.value ? [x,y] : null;
}
function move(e) {
  if (!drag || e.pointerId !== drag.pointer) return;
  if (!drag.element.isConnected || (e.type === 'pointermove' && !(e.buttons & 1))) return cancel();
  if (!draggedElement && Math.hypot(e.clientX-drag.x, e.clientY-drag.y) < 6) return;
  draggedElement = drag.element;
  if (drag.id) return previewCandidate(e);
  const point = at(e);
  if (!point) { ghost.value = null; return; }
  const [x,y] = point, {index, dx, dy} = drag, [,,w,h] = boxes.value[index];
  const hit = boxes.value.find((b,i) => i !== index && b[2] === w && b[3] === h && intersects(b,[x,y,1,1]));
  const box = hit || [Math.min(columns.value-w,Math.max(0,x-dx)),Math.min(rows.value-h,Math.max(0,y-dy)),w,h];
  ghost.value = { box, change:possible(index,box) };
}
function end(e) {
  if (drag?.pointer !== e.pointerId) return;
  move(e);
  if (!drag) return;
  const last = ghost.value, id = drag.id;
  cancel();
  if (!last) return;
  if (id) emit('place', last.point, last.hit, id);
  else commit(last.change);
}
function previewCandidate(e) {
  incoming.value = { label:drag.label, x:e.clientX, y:e.clientY };
  // Captured events still target the picker, even over a clipped grid or toolbar.
  const point = grid.value.contains(document.elementFromPoint(e.clientX, e.clientY)) && at(e);
  if (!point) { ghost.value = null; return; }
  const { sizes } = drag;
  const hit = boxes.value.findIndex(b => intersects(b, [...point,1,1]));
  if (hit < 0 && props.atLimit) { ghost.value = null; return; }
  const box = hit < 0 ? boxAtCell(items.value,screen.value,sizes,point) : boxes.value[hit];
  const fits = box && fitsSize(box, sizes);
  ghost.value = { point, hit, box:box || [...point,1,1], change:fits ? { replace:hit >= 0 } : null };
}
watch([screen, () => props.candidate, () => props.locked, boxes, () => props.edit], cancel);
// Some mobile keyboards shrink the layout viewport. Keep the panel behind
// the native dialog at its original size while the dialog uses the visible area.
let releaseTimer;
const entryLayout = ref(null);
function rememberEntry(event) {
  if (!props.fit || !event.target.matches('.touch-input dialog.adjust input')) return;
  clearTimeout(releaseTimer);
  releaseTimer = null;
  if (entryLayout.value) return;
  const style = getComputedStyle(grid.value);
  entryLayout.value = { width:window.innerWidth, height:window.innerHeight,
    canvasHeight:canvas.value.getBoundingClientRect().height + 'px',
    gridHeight:style.height, rows:style.gridTemplateRows };
}
function releaseEntry() {
  clearTimeout(releaseTimer);
  releaseTimer = null;
  entryLayout.value = null;
}
function closeEntry() {
  if (!entryLayout.value || canvas.value.querySelector('dialog[open]')) return;
  // The close event can precede the keyboard sliding out. Bound the wait
  // in case the browser chrome leaves the viewport at a different height.
  if (window.innerHeight < entryLayout.value.height) releaseTimer = setTimeout(releaseEntry, 400);
  else releaseEntry();
}
function resized() {
  cancel();
  const entry = entryLayout.value;
  if (entry && (window.innerWidth !== entry.width || (releaseTimer && window.innerHeight >= entry.height))) releaseEntry();
}
watch([instrumentKey, () => props.fit], releaseEntry);
// The canvas is the space left after safe areas, navigation and Studio chrome.
// Transforms leave the observed grid box unchanged, so a scaled panel can
// grow back on rotation without using its last scale as the new baseline.
function measure() {
  if (!canvas.value?.clientWidth || entryLayout.value) return;
  // A vertical scrollbar must not move a tablet back across the breakpoint.
  compact.value = canvas.value.getBoundingClientRect().width < 630;
  pannable.value = props.edit && screen.value === 'tablet' && canvas.value.scrollWidth > canvas.value.clientWidth;
  if (!scaleToFit.value || !grid.value.offsetHeight) return;
  // WebKit can size the box to the viewport while the minimum sizes of
  // spanning tiles push the bottom row beyond it. Include that row when
  // scaling and centring, without feeding the transform back into layout.
  const height = Math.max(grid.value.offsetHeight, grid.value.scrollHeight);
  overflowY.value = height - grid.value.offsetHeight;
  scale.value = Math.min(1, canvas.value.clientWidth / grid.value.offsetWidth,
    canvas.value.clientHeight / height);
}
// On rotation the four- and six-column layouts can have identical outer
// boxes but different scroll heights. Measure after Vue replaces the rows.
watch([screen, () => props.fit], () => {
  canvas.value.scrollTo(0, 0);
  measure();
}, { flush:'post' });
watch(layoutRevision, measure, { flush:'post' });
onMounted(() => {
  // Pick the layout before the first paint so a phone never flashes the tablet grid.
  measure();
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(measure);
  });
  observer.observe(canvas.value);
  observer.observe(grid.value);
  // Studio can keep the same layout on rotation, but the finger's old
  // coordinates no longer identify the same cell.
  window.addEventListener('resize', resized);
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', cancel);
});
onBeforeUnmount(() => {
  retired = true;
  cancel();
  observer?.disconnect();
  cancelAnimationFrame(resizeFrame);
  releaseEntry();
  window.removeEventListener('resize', resized);
  window.removeEventListener('blur', cancel);
  window.removeEventListener('pagehide', cancel);
  document.removeEventListener('visibilitychange', cancel);
});
async function apply(command, input, onResult) {
  const request = { type:'canonical', commandId:command.id, input };
  if (retired || studio || props.edit || props.locked || busy.value || command !== controls.getAircraftCommand(command.id)
      || !isGridCommand(command) || controls.isCommandDisabled(request)) return;
  if (command.kind === 'preset' && panelPresetReading(command, aircraft, controls).reason) return;
  if (!panelRadioReady(command.id, aircraft, controls)) return;
  sending.value = true;
  error.value = '';
  try {
    if (!await controls.requestControlCommand(request, { onResult, showResultToast: command.kind === 'preset' }) && !retired) error.value = 'Command unavailable. Check your connection.';
  } catch {
    if (!retired) error.value = 'Could not send this command.';
  } finally { sending.value = false; }
}
</script>
<template>
  <div v-if="!edit && !studio" class="panel-result" role="status">
    <span class="sr-only">{{ announcement }}</span>
  </div>
  <div ref="canvas" class="panel-canvas" :data-fit="fit" :class="[screen, theme, { editing: edit, guidance, fitting, 'preset-grid':presetGrid, 'scale-to-fit':scaleToFit, pannable, 'screen-locked': !!props.screen, entering: entryLayout }]"
    :style="{ minHeight:entryLayout?.canvasHeight }" @focusin="rememberEntry" @close.capture="closeEntry">
    <div ref="grid" class="layout-grid" :style="{ '--columns':columns, '--rows':rows,
        height:entryLayout?.gridHeight, gridTemplateRows:entryLayout?.rows,
        '--occupied':edit ? occupiedRows : undefined, '--scale':scaleToFit ? scale : undefined,
        '--row-offset':scaleToFit ? (-overflowY / 2) + 'px' : undefined }">
      <button v-for="box in spaces" :key="box[0]+':'+box[1]" class="space" type="button"
        :class="{ picked: cell?.[0]===box[0] && cell?.[1]===box[1] }" :style="position(box)"
        :data-space="box[0]+','+box[1]" :aria-label="'Row '+(box[1]+1)+', column '+(box[0]+1)" @click="space(box)">+</button>
      <div v-for="(tile,index) in tiles" :key="tile.id" class="tile" :style="position(tile.box)" :data-span="tile.box[3]"
        :class="{ picked: edit && selected===index, flash: !studio && !edit && controls.feedback.commandKey === 'aircraft-command:' + tile.id && ['sending', 'sent'].includes(controls.feedback.status) }"
        :data-tile="index" :data-instrument="tile.id" :data-panel-command="edit ? undefined : tile.id"
        :aria-label="edit ? 'Arrange ' + tile.label : studio ? tile.label : undefined"
        :title="edit ? 'Right-click for ' + tile.label + ' options' : undefined"
        :aria-keyshortcuts="edit ? 'Shift+F10' : undefined"
        :role="edit ? 'button' : studio ? 'img' : undefined" :tabindex="edit ? 0 : undefined"
        :aria-pressed="edit ? selected===index : undefined"
        @pointerdown="begin($event,index)" @keydown="keydown($event,index)" @contextmenu="openOptions($event,index)"
        @click="edit && !wasDragged($event) && tap(index)">
        <AircraftPanelInstrument :key="instrumentKey" :command="tile.command" :label="tile.label" :box="tile.box" :face="tile.face"
          :instrument="legends?.[tile.id]"
          :separate-standby="tile.id.endsWith('.swap') && panel.commandIds.includes(tile.id.replace('.swap', '.setStandby'))"
          :preview="edit || studio || tile.unavailable" :unavailable="tile.unavailable" :busy="busy || locked" :hold="tile.hold"
          :reading="tile.unavailable ? undefined : readings?.[tile.id]" @apply="apply" />
        <span v-if="edit" aria-hidden="true" class="handle">⠿</span>
      </div>
      <div v-if="ghost" class="ghost" aria-hidden="true" :class="{ blocked: !ghost.change }" :style="position(ghost.box)">
        {{ !ghost.change ? (incoming ? 'Won’t fit' : 'Occupied') : ghost.change.swap != null ? 'Swap' : ghost.change.replace ? 'Replace' : 'Place' }}
        <small v-if="incoming">{{ incoming.label }}</small>
      </div>
    </div>
  </div>
  <div v-if="incoming && !ghost" class="drag-label" aria-hidden="true"
    :style="{ left:incoming.x+'px', top:incoming.y+'px' }">{{ incoming.label }}</div>
</template>

<style scoped>
.panel-canvas {
  --instrument-digits: #ffbe69;
  --instrument-lit: #91ffbd;
  --instrument-base: #343f4c;
  --instrument-top: #434f5d;
  --instrument-font: ui-monospace, Consolas, monospace;
  --grid-gap: 8px;
  --grid-padding: 12px;
  container-type: inline-size;
  width:100%; max-width:78rem; min-width:0; margin-inline:auto; color:rgb(var(--foreground));
}
.layout-grid {
  position:relative; display:grid; isolation:isolate; gap:var(--grid-gap); padding:var(--grid-padding);
  grid-template-columns:repeat(var(--columns), minmax(0,1fr));
  --row:clamp(105px,min(13cqw,calc((100dvh - 275px) / 4)),154px);
  grid-template-rows:repeat(var(--rows),var(--row));
  background:rgb(var(--background)); border-radius:10px; user-select:none;
}
.cockpit .layout-grid { background:linear-gradient(175deg,var(--instrument-top),rgb(var(--background)) 54%,var(--instrument-base)); box-shadow:inset 0 1px 1px #ffffff50,inset 0 -1px 1px #ffffff20; }
.phone .layout-grid { --row:clamp(94px,min(27cqw,13dvh),132px); }
.preset-grid { max-width:64rem; }
.preset-grid.tablet .layout-grid {
  --grid-gap:6px; --grid-padding:8px;
  --row:clamp(82px,calc((100dvh - 310px) / var(--rows)),104px);
}
.preset-grid.phone .layout-grid { --row:96px; }
.guidance .layout-grid {
  --grid-gap:6px;
  --row:clamp(82px,min(12cqw,15dvh),116px);
}
.screen-locked.phone { max-width:480px; }
/* Keep a deliberately locked six-column grid usable on a narrow phone.
   Auto still switches to the four-column layout. Only the grid pans. */
.screen-locked.tablet:not(.editing):not(.scale-to-fit) { overflow-x:auto; }
.screen-locked.tablet:not(.editing) .layout-grid { min-width:26rem; }
.guidance.phone .layout-grid { --row:clamp(74px,calc((100dvh - 168px) / 9),97px); }
.guidance.cockpit .layout-grid {
  --instrument-top:#48535f;
  --instrument-base:#36414d;
  --instrument-digits:#ffcb83;
  background:linear-gradient(170deg,#586471,#303a46 62%,#242e39);
  border:1px solid #111b25;
  box-shadow:inset 0 2px 2px #ffffff55,inset 0 -3px 3px #131a24,0 3px 9px #06090f50;
}
/* A knob with two more actions below it needs room for three touch rows. */
.guidance .layout-grid:has(.push-pull) {
  --instrument-top:#526679;
  --instrument-base:#384957;
  --instrument-digits:#ffcc78;
  --row:clamp(91px,min(13cqw,calc((100dvh - 110px) / 6)),116px);
}
.guidance.phone:not(.fitting) .layout-grid:has(.push-pull) {
  --row:clamp(65px,7.7dvh,96px);
  grid-template-rows:repeat(var(--rows),minmax(var(--row),auto));
}
.guidance.phone:not(.fitting) .tile:has(.push-pull .modebar) { min-height:clamp(178px,21dvh,216px); }
.screen-locked.tablet:not(.editing) .layout-grid:has(.push-pull) { min-width:40rem; }
.editing .layout-grid { background:rgb(var(--background)); }
.editing.tablet { overflow-x:auto; }
.editing.tablet .layout-grid { min-width:620px; }
/* Leave room for the shell and editing tools. Extra drop rows must not
   shrink the instruments when a drag starts. */
.editing.guidance.tablet .layout-grid {
  --grid-gap:4px; --grid-padding:6px;
  --row:clamp(76px,min(13cqw,calc((100dvh - var(--editor-chrome,21rem)) / var(--occupied))),116px);
  grid-template-rows:repeat(var(--rows),minmax(var(--row),auto));
}
.editing.guidance.tablet .tile:has(.push-pull .modebar) { min-height:178px; }
.tile { position:relative; min-width:0; border-radius:7px; isolation:isolate; }
.editing .tile { cursor:grab; outline:1px solid rgb(var(--border)); touch-action:none; }
.editing .tile, .editing .space { scroll-margin-top:var(--tile-scroll-offset,0); }
.editing .tile:active { cursor:grabbing; }
@media (hover:hover) {
  .editing .tile:hover { outline-color:rgb(var(--selection)); }
  .editing .tile:hover .handle, .editing .picked .handle { background:rgb(var(--selection)); color:rgb(var(--background)); }
}
.editing .tile:focus-visible, .picked { outline:3px solid rgb(var(--selection)) !important; z-index:1; }
.editing .tile.picked { anchor-name:--selected-tile; box-shadow:0 0 0 3px rgb(var(--selection)); }
.editing .tile :deep(.instrument) { pointer-events:none; }
.handle { position:absolute; top:3px; left:3px; padding:2px 4px; color:rgb(var(--selection)); background:rgb(var(--background) / .9); border-radius:5px; line-height:1.2; touch-action:none; }
.handle::before { content:''; position:absolute; inset:-4px -18px -12px -4px; }
.space { color:rgb(var(--selection)); font-size:1.5rem; border:1px dashed rgb(var(--selection) / .5); border-radius:7px; background:radial-gradient(rgb(var(--selection) / .14) .8px, transparent .8px) 0 0 / 12px 12px; }
.space:hover { background-color:rgb(var(--selection) / .1); }
.ghost { pointer-events:none; z-index:5; display:grid; place-content:center; text-align:center; min-width:0; min-height:0; overflow:hidden; border-radius:7px; background:rgb(var(--background) / .92); color:rgb(var(--success)); border:2px solid currentColor; font-weight:650; }
.ghost small { font-size:.8125rem; color:rgb(var(--foreground)); overflow-wrap:anywhere; }
.ghost.blocked { color:rgb(var(--danger)); }
.drag-label {
  position:fixed; z-index:10; pointer-events:none; transform:translate(-50%,calc(-100% - .75rem));
  max-width:14rem; padding:.375rem .75rem; border:1px solid rgb(var(--selection)); border-radius:.4rem;
  background:rgb(var(--panel-elevated)); color:rgb(var(--foreground)); font-size:.875rem; font-weight:600;
}
.flash::after { content:''; position:absolute; inset:0; box-shadow:inset 0 0 0 3px rgb(var(--selection)); pointer-events:none; border-radius:inherit; animation:highlight 1.5s forwards; }
@keyframes highlight { 70% { opacity:1; } to { opacity:0; } }
@container (max-width:610px) {
  .layout-grid { --grid-gap:5px; --grid-padding:6px; }
}
@container (max-width:800px) {
  .handle { font-size:12px; padding:1px 2px; top:2px; left:2px; }
  .editing .tile :deep(.face .lbl) { padding-inline:8px; }
}
@container (max-width:480px) {
  .tablet .layout-grid { --grid-gap:3px; --grid-padding:3px; }
  .guidance.phone .layout-grid { --grid-gap:4px; --grid-padding:6px; }
}
.panel-canvas[data-fit] { flex:1 1 0; min-height:0; overflow:auto; scrollbar-width:thin; }
/* Keep rows even until a tile needs more space for its label, a 44px
   control, or an extra row of buttons on the dial. */
.panel-canvas.fitting .layout-grid {
  --grid-gap:2px; --grid-padding:2px;
  height:min(100%,calc(max(96px,var(--row)) * var(--rows) + var(--grid-gap) * (var(--rows) - 1) + 2 * var(--grid-padding) + 2px));
  min-height:min-content;
  grid-template-rows:repeat(var(--rows),minmax(min-content,1fr));
}
/* Firefox can size flexible rows without the minimum height of a dial
   spanning both rows. Intrinsic tracks keep the next row off its buttons. */
@supports (-moz-appearance:none) {
  .panel-canvas.fitting .layout-grid { grid-template-rows:repeat(var(--rows),auto); }
}
/* Let a dense guidance panel grow into a portrait tablet. Keep a row cap
   so a small custom panel doesn't stretch one switch across the display. */
.guidance.tablet.fitting .layout-grid { --row:clamp(116px,25cqw,250px); }
/* Give the instrument a grid area to fill. WebKit can otherwise resolve
   its percentage height to zero after resizing a min-content row. */
.fitting .tile { display:grid; min-height:80px; }
.guidance.fitting .tile { min-height:65px; }
.fitting .tile[data-span="2"] { min-height:152px; }
.fitting .tile:has(.vhf-steps) { min-height:160px; }
.fitting .tile:has(.preset-target) { min-height:182px; }
.fitting .tile:has(.lever) { min-height:178px; }
.fitting .tile:has(.guarded .lever) { min-height:190px; }
.fitting .tile:has(.positions) { min-height:182px; }
.fitting .tile:has(.guarded .positions) { min-height:204px; }
.fitting .tile[data-span="2"]:has(.panel-switch) { min-height:111px; }
.fitting .tile:has(.push-pull .modebar) { min-height:178px; }
/* Wide cells have room for a single-line label above three 44px targets. */
@container (min-width:700px) {
  .tablet.fitting .tile:has(.lever, .positions) { min-height:158px; }
  .tablet.fitting .tile:has(.guarded :is(.lever, .positions)) { min-height:174px; }
  .tablet.fitting .tile[data-span="1"]:has(.guidance) { min-height:68px; }
}
/* Both layouts can use the compact bezel. The readout and dial still
   have 44px each, with room for the label and spacing between them. */
.fitting .tile[data-span="2"]:has(.metal.guidance:not(.push-pull) .num .assembly) { min-height:106px; }
.tablet.fitting .tile:has(.metal.guidance.push-pull .modebar) { min-height:158px; }
.fitting .tile[data-span="1"]:has(.metal.guidance:not(.guarded) .pad) { min-height:44px; }
@media (max-height:410px) {
  .tablet.cockpit.fitting .layout-grid { --grid-gap:1px; --grid-padding:0px; }
  .guidance.tablet.fitting .tile[data-span="2"]:has(.metal .panel-switch) { min-height:89px; }
  .guidance.tablet.fitting .tile[data-span="1"]:has(.metal .panel-switch, .metal.mach .num) { min-height:60px; }
}
.panel-canvas.scale-to-fit { overflow:clip; }
.scale-to-fit .layout-grid {
  top:50%; left:50%; transform:translate(-50%,-50%) scale(var(--scale)) translateY(var(--row-offset));
}
@media (pointer:coarse) { .editing .tile { touch-action:pan-y; } .editing .tile:has(.handle:active) { touch-action:none; } }
.editing.pannable .tile { touch-action:manipulation; }
.editing.pannable .handle::before { inset:-2px auto auto -2px; width:44px; height:44px; }
@media (prefers-reduced-motion:reduce) { .flash::after { animation-duration:.01s; } }
</style>
