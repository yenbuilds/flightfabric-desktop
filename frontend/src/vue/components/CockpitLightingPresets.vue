<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useAircraftControlsStore } from '../stores/aircraft-controls.js';
import { useAircraftSpecificStore } from '../stores/aircraft-specific.js';
import { brightnessLabel, brightnessPosition, switchPosition } from '../../aircraft/preset-presentation.js';
import { freshAircraftValue } from '../../aircraft/fresh-aircraft-value.js';

const controls = useAircraftControlsStore(), specific = useAircraftSpecificStore();
const defaults = { cockpit: '50', flood: '0', displays: '75', all: '50' };
const draft = reactive({ ...defaults });
// A slider follows the live reading until the pilot moves it. A sent value
// stays shown while it applies and briefly after, until the reading catches up.
const edited = reactive({}), settle = reactive({});
const now = ref(Date.now()), sending = ref(null);
const id = target => `configuration.lighting.${target}`;
const command = target => controls.getAircraftCommand(id(target));
const targets = computed(() => ['cockpit', 'flood', 'displays', 'all'].filter(target => command(target)));
const context = computed(() => `${controls.aircraftCommandCatalogue.profileKey}:${controls.aircraftCommandCatalogue.profileRevision}`);
watch(context, () => {
  Object.assign(draft, defaults); sending.value = null;
  for (const target of Object.keys(defaults)) { edited[target] = false; settle[target] = null; }
});
let timer;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 500); });
onUnmounted(() => clearInterval(timer));
// One preset at a time: the combined preset shares dimmers with the others.
// Only the preset being applied, from this page or by voice, reads Applying.
const applying = computed(() => sending.value
  || Object.keys(defaults).find(target => controls.isCommandPending(`aircraft-command:${id(target)}`)) || null);
const busy = computed(() => applying.value !== null);
const freshContext = computed(() => specific.available && specific.sourceStatus === 'connected'
  && specific.activeProfileKey === controls.aircraftCommandCatalogue.profileKey
  && specific.activeProfileRevision === controls.aircraftCommandCatalogue.profileRevision);
function readValues(target) {
  const fields = command(target)?.brightnessFields;
  if (!freshContext.value || !Array.isArray(fields) || !fields.length) return null;
  const values = fields.map(field => freshAircraftValue(specific, field, Math.max(now.value, Date.now())));
  return values.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100) ? values : null;
}
function current(target) {
  const values = readValues(target);
  return !values ? 'Unavailable' : values.every(value => value === values[0]) ? `${values[0]}%` : 'Mixed';
}
// Switches the preset also sets, such as the dome light, read back beside the dimmers.
const switches = target => command(target)?.switchFields || [];
const switchState = field => switchPosition(freshContext.value
  ? freshAircraftValue(specific, field.fieldId, Math.max(now.value, Date.now())) : null);
function shown(target) {
  if (edited[target]) return draft[target];
  const live = brightnessPosition(readValues(target)), held = settle[target];
  if (held && (applying.value === target || held.until > now.value) && live !== held.value) return String(held.value);
  return live === null ? draft[target] : String(live);
}
// The slider and number box share one position per preset.
const position = Object.defineProperties({}, Object.fromEntries(Object.keys(defaults).map(target => [target, {
  enumerable: true,
  get: () => shown(target),
  set: text => { draft[target] = text; edited[target] = true; },
}])));
// Applying a preset, here or by voice, ends unapplied edits of every preset sharing its dimmers.
function release(target) {
  const fields = command(target)?.brightnessFields || [];
  for (const other of Object.keys(defaults)) {
    if (other !== target && !(command(other)?.brightnessFields || []).some(field => fields.includes(field))) continue;
    edited[other] = false; settle[other] = null;
  }
}
watch(applying, (next, previous) => {
  if (previous && settle[previous]) settle[previous] = { ...settle[previous], until: Date.now() + 2000 };
  if (next && next !== sending.value) release(next);
});
// The hold ends once a finished preset reads back, so later cockpit changes show at once.
watch(() => targets.value.map(target => brightnessPosition(readValues(target))), positions => {
  targets.value.forEach((target, index) => {
    if (settle[target] && applying.value !== target && positions[index] === settle[target].value) settle[target] = null;
  });
});
function value(target) {
  const text = String(shown(target)).trim();
  const value = text ? Number(text) : NaN;
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}
function reason(target) {
  if (!controls.availability.enabled) return controls.availability.reason || 'Aircraft controls are unavailable.';
  if (busy.value) return applying.value === target ? 'Applying…' : `Wait for ${label(applying.value).toLowerCase()} to finish.`;
  if (!readValues(target)) return 'Waiting for live dimmer readings.';
  if (value(target) === null) return 'Enter a whole percentage from 0 to 100.';
  return '';
}
// The running preset's button already reads Applying…; other cards say what they wait for.
const notice = target => (applying.value === target ? '' : reason(target));
async function apply(target) {
  if (!command(target) || reason(target)) return false;
  const sentContext = context.value, sentValue = value(target);
  sending.value = target;
  release(target);
  settle[target] = { value: sentValue, until: 0 };
  let sent = false;
  try {
    sent = await controls.requestControlCommand({ type: 'canonical', commandId: id(target), input: { value: sentValue } });
    return sent;
  } finally {
    if (context.value === sentContext) {
      sending.value = null;
      if (!sent) settle[target] = null;
    }
  }
}
const label = target => brightnessLabel(id(target), Boolean(command('flood')));
const voice = target => command(target)?.speech?.example || ({ cockpit: command('flood') ? 'panel lights fifty percent' : 'cockpit lights fifty percent', flood: 'flood lights zero percent',
  displays: 'displays seventy five percent', all: 'all cockpit lights fifty percent' })[target];
</script>

<template>
  <section v-if="targets.length" aria-label="Cockpit brightness presets" data-cockpit-lighting-presets>
    <div class="grid gap-3" :class="{ 'lg:grid-cols-2': targets.length > 1 }">
      <component :is="target === 'all' ? 'details' : 'div'" v-for="target in targets" :key="target"
        :data-lighting-combined="target === 'all' ? '' : undefined"
        :class="target === 'all' ? 'min-w-0 lg:col-span-2' : 'min-w-0'">
        <summary v-if="target === 'all'" class="ff-disclosure rounded py-3 text-sm text-gray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">Set panel and flood/task lights together</summary>
      <form class="min-w-0 rounded border border-cyan-400/25 bg-cyan-400/[0.06] p-3"
        :data-lighting-preset="target" :data-aircraft-preset="id(target)" tabindex="-1" @submit.prevent="apply(target)">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-gray-100">{{ label(target) }}</h3>
          <span class="font-mono text-xs text-gray-300" :data-lighting-current="target">{{ current(target) }}</span>
        </div>
        <div v-for="field in switches(target)" :key="field.fieldId" class="mt-1 flex items-center justify-between gap-2 text-xs text-gray-400"
          :data-lighting-switch="field.fieldId">
          <span>{{ field.label }}</span>
          <span class="font-mono text-gray-300">{{ switchState(field) }}</span>
        </div>
        <p class="mt-1 text-xs leading-relaxed text-gray-400">{{ command(target).description }}</p>
        <label :for="`lighting-${target}-range`" class="mt-3 flex items-center justify-between text-xs text-gray-300">
          Target brightness <output class="font-mono text-cyan-100">{{ value(target) ?? '--' }}%</output>
        </label>
        <input :id="`lighting-${target}-range`" v-model="position[target]" type="range" min="0" max="100" step="1"
          class="brightness ff-touch-target w-full" :style="{ '--level': (value(target) ?? 0) + '%' }"
          :aria-label="`${label(target)} target percentage`" :disabled="busy" />
        <div class="mt-1 flex gap-2">
          <input v-model="position[target]" type="number" min="0" max="100" step="1" inputmode="numeric"
            class="ff-touch-target min-w-0 flex-1 rounded border border-surface-300 bg-surface-50 px-2 font-mono text-base text-gray-100"
            :aria-label="`${label(target)} percentage`" :disabled="busy" />
          <button type="submit" class="ff-touch-target rounded border border-cyan-400/55 bg-cyan-400/10 px-4 text-sm font-semibold text-cyan-100 disabled:opacity-45"
            :data-aircraft-command="id(target)" :aria-label="`Set ${label(target).toLowerCase()}`" :disabled="Boolean(reason(target))"
            :aria-describedby="notice(target) ? `lighting-${target}-reason` : undefined">
            {{ applying === target ? 'Applying…' : 'Set' }}
          </button>
        </div>
        <p class="mt-2 text-xs text-gray-400">Say “{{ voice(target) }}”</p>
        <p v-if="notice(target)" :id="`lighting-${target}-reason`" class="mt-2 text-xs text-amber-300" role="status">{{ notice(target) }}</p>
      </form>
      </component>
    </div>
  </section>
</template>

<style scoped>
.brightness { cursor:ew-resize; touch-action:pan-y; accent-color:rgb(var(--selection)); }
@media (forced-colors: none) {
  .brightness {
    appearance:none;
    background:linear-gradient(to right, rgb(var(--selection)) var(--level), rgb(var(--border)) var(--level)) center / 100% 6px no-repeat;
    --grip:radial-gradient(circle, rgb(var(--selection)) 0 23%, rgb(var(--foreground)) 26% 58%, rgb(var(--panel)) 62%);
  }
  .brightness:active { --grip:radial-gradient(circle, rgb(var(--foreground)) 0 22%, rgb(var(--selection)) 26% 60%, rgb(var(--panel)) 64%); }
  .brightness::-webkit-slider-thumb { appearance:none; width:30px; height:30px; background:var(--grip); border-radius:50%; }
  .brightness::-moz-range-thumb { width:30px; height:30px; border:0; background:var(--grip); border-radius:50%; }
  .brightness::-moz-range-track { background:none; }
}
</style>
