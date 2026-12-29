<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { aircraftCommandInput, aircraftCommandUnitLabel as unit, aircraftCommandValueLabel } from '../../aircraft/command-input.js';
import { formatSquawk } from '../../aircraft/transponder.js';
import { useStudioAircraft } from '../composables/useStudioAircraft.js';
import { AIRCRAFT_COMMAND_GROUP_LABELS, normalizeAircraftSearchText } from '../stores/aircraft-controls.js';
import { usePresetStudioStore } from '../stores/preset-studio.js';
import TabIcon from './TabIcon.vue';

const props = defineProps({ active: Boolean });
const studio = usePresetStudioStore();
const { profiles, simulators, aircraft, family, choices, choose, chooseSimulator } = useStudioAircraft({
  active: () => props.active, editor: studio, load: studio.load, preference: 'ff_preset_studio_profile',
  variantAvailable: (p, source) => source.customProfiles.some(item => item.qualifiedId === p.qualifiedId),
});
const aircraftLocked = computed(() => studio.saving || !!studio.draft);

const query = ref(''), preview = ref(false), deleting = ref('');
const nameInput = ref(null), searchInput = ref(null), editButton = ref(null), newButton = ref(null);
const cancelDelete = ref(null), deleteButton = ref(null), previewButton = ref(null), sequence = ref(null);
const checkButton = ref(null);
const editing = computed(() => studio.draft && !preview.value);
const current = computed(() => studio.draft ? studio.validation.preset : studio.selected);
const steps = computed(() => (editing.value ? studio.draft.steps : current.value?.steps || [])
  .map(step => ({ step, command: studio.commands.get(step.command) })));
const full = computed(() => studio.presets.length >= 16);
const group = c => AIRCRAFT_COMMAND_GROUP_LABELS[c.group] || (c.group === 'presets' ? 'Presets' : c.group);
const results = computed(() => {
  const words = normalizeAircraftSearchText(query.value).split(' ');
  return [...studio.commands.values()].filter(c => {
    const text = normalizeAircraftSearchText([c.label, c.id, group(c), c.description].join(' '));
    return words.every(word => text.includes(word));
  }).sort((a, b) => a.label.localeCompare(b.label));
});
function target(command, value) {
  if (command?.input.kind === 'none') return '';
  if (command?.input.kind === 'boolean') return value ? 'On' : 'Off';
  if (command?.input.units === 'squawk') return formatSquawk(value);
  return [aircraftCommandValueLabel(value), command && unit(command)].filter(Boolean).join(' ');
}
function focus(element) {
  nextTick(() => { if (props.active) element.value?.focus(); });
}
watch(() => studio.draft, draft => {
  preview.value = false;
  query.value = '';
  focus(draft ? nameInput : studio.selected ? editButton : newButton);
});
watch(() => studio.profileKey, () => { deleting.value = ''; });
function togglePreview() {
  preview.value = !preview.value;
  focus(previewButton);
}
function confirmDelete(id) {
  deleting.value = id;
  focus(id ? cancelDelete : deleteButton);
}
function remove() {
  if (studio.remove(deleting.value)) deleting.value = '';
}
watch(() => studio.saving, (saving, previous) => {
  if (previous && !saving && !studio.draft) focus(studio.selected ? editButton : newButton);
});
watch(() => studio.busy, busy => {
  // A restored editor and its retry button are disabled or absent during
  // the read. Restore focus only if the user hasn't moved elsewhere.
  if (!busy && studio.draft && document.activeElement === document.body) {
    focus(studio.needsReload ? checkButton : nameInput);
  }
});
function changeStep(index, delta) {
  studio.move(index, delta);
  nextTick(() => {
    const row = sequence.value?.children[Math.min(index + delta, steps.value.length - 1)];
    const button = row?.querySelector('[data-move="' + delta + '"]:enabled') || row?.querySelector('button:enabled');
    (button || searchInput.value)?.focus();
  });
}
</script>

<template>
  <section class="preset-studio" aria-labelledby="preset-studio-heading">
    <header class="bar">
      <h2 id="preset-studio-heading">Preset Studio</h2>
      <div v-if="studio.canEdit && aircraft.length" class="tools">
        <div class="simulator" role="group" aria-label="Preset simulator">
          <button v-for="(name, id) in simulators" :key="id" type="button" :data-preset-simulator="id"
            :disabled="aircraftLocked || !aircraft.some(p => p.simulator === id)"
            :aria-pressed="family?.simulator === id" @click="chooseSimulator(id)">{{ name }}</button>
        </div>
        <select id="preset-aircraft" :value="family?.qualifiedId" aria-label="Preset aircraft"
          :disabled="aircraftLocked" @change="choose($event.target.value)">
          <option v-for="p in choices" :key="p.qualifiedId" :value="p.qualifiedId">{{ p.name }}</option>
        </select>
        <select v-if="family?.variants.length" id="preset-variant" :value="studio.profileKey" aria-label="Preset library"
          :disabled="aircraftLocked" @change="choose($event.target.value)">
          <option :value="family.qualifiedId">Family presets</option>
          <option v-for="p in family.variants" :key="p.qualifiedId" :value="p.qualifiedId">{{ p.name }}</option>
        </select>
        <button class="ff-button-secondary" type="button" :disabled="studio.busy || !!studio.draft"
          @click="studio.load(studio.profileKey)">Reload</button>
      </div>
    </header>
    <p v-if="!studio.canEdit" role="status">Connect to the FlightFabric desktop app to edit presets.</p>
    <div v-else-if="!aircraft.length" class="tools" role="status">
      Waiting for installed aircraft…
      <button type="button" class="ff-button-secondary" @click="profiles.requestProfiles()">Reload aircraft</button>
    </div>
    <template v-else>
      <div v-if="studio.error" class="tools warning" role="alert">
        {{ studio.error }}
        <button v-if="studio.draft && studio.needsReload" ref="checkButton" type="button" class="ff-button-secondary"
          data-check-draft @click="studio.checkDraft()">Check file again</button>
        <button v-if="studio.draft" type="button" class="ff-button-secondary" data-discard-draft
          @click="studio.cancel(); studio.load(studio.profileKey)">Discard draft and reload</button>
      </div>
      <p v-else-if="studio.busy" role="status">{{ studio.saving ? 'Saving…' : studio.draft ? 'Checking the aircraft file…' : 'Loading presets…' }}</p>
      <p v-else-if="studio.saved" class="saved" role="status">Saved. Restart FlightFabric to use your changes.</p>
      <div v-if="studio.snapshot" class="workspace" :class="{ designing: studio.draft }">
        <aside v-if="!studio.draft" aria-label="My presets">
          <div class="bar">
            <h3>My presets</h3>
            <button ref="newButton" type="button" class="ff-button-primary" data-new-preset
              :disabled="full || studio.busy || studio.needsReload || !!deleting" @click="studio.start('create')">+ New preset</button>
          </div>
          <p v-if="full">16 of 16 presets</p>
          <button v-for="preset in studio.presets" :key="preset.id" type="button" class="entry"
            :data-preset="preset.id" :disabled="studio.busy || !!deleting" :aria-pressed="studio.selected?.id === preset.id"
            @click="studio.select(preset.id)">
            <TabIcon kind="preset-studio" />
            <span>{{ preset.label }}</span>
            <small>{{ preset.steps.length }} {{ preset.steps.length === 1 ? 'step' : 'steps' }}</small>
          </button>
          <p v-if="!studio.presets.length">No presets for this aircraft yet.</p>
        </aside>

        <article v-if="studio.draft || current">
          <div class="bar">
            <h3>{{ editing ? (studio.draft.id ? 'Edit preset' : 'New preset') : current?.label }}</h3>
            <div v-if="studio.draft" class="tools">
              <button v-if="!studio.needsReload" type="button" class="ff-button-secondary" :disabled="studio.busy" data-cancel-preset
                @click="studio.cancel()">Cancel</button>
              <button ref="previewButton" type="button" class="ff-button-secondary" data-preview-preset
                :disabled="studio.busy || !studio.validation.preset" @click="togglePreview">{{ preview ? 'Back to edit' : 'Preview' }}</button>
              <button type="button" class="ff-button-primary" data-save-preset
                :disabled="studio.busy || !studio.validation.preset || studio.needsReload" @click="studio.save()">Save preset</button>
            </div>
            <div v-else-if="!deleting" class="tools">
              <button ref="editButton" type="button" class="ff-button-secondary" data-edit-preset
                :disabled="studio.busy || studio.needsReload" @click="studio.start('update')">Edit</button>
              <button type="button" class="ff-button-secondary" data-copy-preset
                :disabled="full || studio.busy || studio.needsReload" @click="studio.start('duplicate')">Duplicate</button>
              <button ref="deleteButton" type="button" class="danger" data-delete-preset
                :disabled="studio.busy || studio.needsReload" @click="confirmDelete(current.id)">Delete</button>
            </div>
          </div>
          <div v-if="deleting" class="bar confirm" @keydown.esc="confirmDelete('')">
            <strong>Delete “{{ current.label }}” and its phrases?</strong>
            <div class="tools">
              <button ref="cancelDelete" type="button" class="ff-button-secondary" @click="confirmDelete('')">Cancel</button>
              <button type="button" class="danger" data-confirm-delete @click="remove">Delete preset</button>
            </div>
          </div>
          <div v-if="editing" class="fields">
            <label>Name
              <input ref="nameInput" v-model="studio.draft.label" maxlength="64" data-preset-name
                :disabled="studio.busy" placeholder="Preset name">
            </label>
            <label>Voice phrases <small>Optional · One per line</small>
              <textarea v-model="studio.draft.phrases" rows="2" data-preset-phrases :disabled="studio.busy"
                placeholder="e.g. night cockpit"></textarea>
            </label>
          </div>
          <div v-else class="phrases">
            <TabIcon kind="voice" />
            <span v-if="!current.phrases.length">No voice phrases</span>
            <span v-for="phrase in current.phrases" :key="phrase">“{{ phrase }}”</span>
          </div>
          <p v-if="studio.draft && studio.validation.error" class="warning" role="status">{{ studio.validation.error }}</p>
          <p v-if="studio.phraseCheck.warning" class="warning" role="status">{{ studio.phraseCheck.warning }}</p>
          <div class="bar step-heading">
            <h4>{{ editing ? 'Steps' : 'Sequence preview' }} <small v-if="editing">{{ steps.length }} / 12</small></h4>
            <small>Preview sends no commands</small>
          </div>
          <ol ref="sequence" aria-label="Preset steps">
            <li v-for="({ step, command: c }, index) in steps" :key="step.key ?? index" :data-step="step.command">
              <span class="number">{{ index + 1 }}</span>
              <div class="step-name">
                <strong>{{ c?.label || step.command }}</strong>
                <small v-if="!c" class="warning">Unavailable for this aircraft</small>
                <small v-else-if="editing && c.input.kind === 'number'">
                  {{ c.input.min }}–{{ c.input.max }} {{ unit(c) }} · Step {{ c.input.step }}
                </small>
              </div>
              <strong v-if="!editing" class="target">{{ target(c, step.value) }}</strong>
              <div v-else-if="c && c.input.kind !== 'none'" class="value">
                  <input v-if="c.input.kind === 'number'" v-model="step.value" type="text" :aria-label="c.label + ' target'"
                    :aria-invalid="!aircraftCommandInput(c.input, step.value)" :disabled="studio.busy" placeholder="Value"
                    :inputmode="c.input.min < 0 ? 'text' : 'decimal'">
                  <select v-else v-model="step.value" :aria-label="c.label + ' target'" :disabled="studio.busy">
                    <template v-if="c.input.kind === 'boolean'">
                      <option :value="true">On</option><option :value="false">Off</option>
                    </template>
                    <option v-for="value in c.input.values" :key="value" :value="value">{{ aircraftCommandValueLabel(value) }}</option>
                  </select>
              </div>
              <div v-if="editing" class="steps-tools">
                <button v-for="delta in [-1, 1, 0]" :key="delta" type="button" :data-move="delta"
                  :aria-label="delta ? 'Move step ' + (index + 1) + (delta < 0 ? ' up' : ' down') : 'Remove step ' + (index + 1)"
                  :disabled="studio.busy || !steps[index + delta]" @click="changeStep(index, delta)">
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path :d="delta === -1 ? 'M4 13l6-6 6 6' : delta === 1 ? 'M4 7l6 6 6-6' : 'M5 5l10 10M5 15 15 5'" /></svg>
                </button>
              </div>
            </li>
          </ol>
        </article>
        <div v-else class="empty">
          <TabIcon kind="preset-studio" />
          <h3>Create your first preset</h3>
          <p>Combine aircraft commands into a sequence and give it an optional voice phrase.</p>
        </div>
        <aside v-if="editing" class="picker" aria-label="Add a step">
          <div class="bar"><h3>Add a step</h3><small>{{ results.length }} commands</small></div>
          <input ref="searchInput" v-model="query" type="search" placeholder="Search commands" aria-label="Search commands">
          <p v-if="steps.length === 12">Remove a step to add another.</p>
          <p v-if="!results.length">{{ studio.commands.size ? 'No commands match.' : 'No commands for this aircraft.' }}</p>
          <div class="results">
            <button v-for="c in results" :key="c.id" type="button" class="entry" :data-add-step="c.id"
              :disabled="studio.busy || steps.length === 12" :aria-label="'Add ' + c.label" @click="studio.add(c.id)">
              <span>{{ c.label }}<small>{{ group(c) }}</small></span>
              <span aria-hidden="true">+</span>
            </button>
          </div>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped>
.preset-studio { container-type:inline-size; color:rgb(var(--foreground)); font-size:.875rem; min-width:0; }
h2 { font-size:1.375rem; font-weight:700; }
h3 { font-size:1.075rem; font-weight:650; }
h3, strong, .entry span, .phrases { overflow-wrap:anywhere; }
h4, label, button { font-weight:600; }
small, p, .phrases { color:rgb(var(--muted-foreground)); font-weight:400; }
small { font-size:.8rem; }
p { margin-block:.75rem; }
button, input, select, textarea { min-height:2.75rem; min-width:0; max-width:100%; }
button:disabled, select:disabled { opacity:.45; cursor:default; }
:is(button,input,select,textarea):focus-visible { outline:2px solid rgb(var(--selection)); outline-offset:2px; }
input, select, textarea { padding:.5rem .7rem; border:1px solid rgb(var(--border)); border-radius:.5rem; background:rgb(var(--background)); color:inherit; font-weight:400; }
input, textarea { display:block; width:100%; }
textarea { resize:vertical; }
.bar, .tools, .phrases, .entry, .steps-tools, li { display:flex; align-items:center; }
.bar, .tools, .phrases { flex-wrap:wrap; gap:.625rem; }
header.bar { border-bottom:1px solid rgb(var(--border)); padding-bottom:.875rem; }
header select { width:clamp(16rem,25vw,26rem); background:rgb(var(--panel)); }
.simulator { display:flex; border:1px solid rgb(var(--border)); border-radius:.5rem; background:rgb(var(--panel)); }
.simulator button { padding:0 .875rem; border-radius:.45rem; color:rgb(var(--muted-foreground)); }
.simulator button[aria-pressed=true] { background:rgb(var(--selection) / .14); color:rgb(var(--selection)); }
.bar, .entry { justify-content:space-between; }
.tools { gap:.5rem; min-width:0; }
.workspace { display:grid; grid-template-columns:minmax(17rem, 28%) minmax(0,1fr); gap:1.25rem; align-items:start; margin-top:1rem; }
.workspace.designing { grid-template-columns:minmax(0,1fr) minmax(18rem, 32%); }
.workspace.designing:not(:has(.picker)) { grid-template-columns:1fr; }
aside, article { min-width:0; }
aside > .bar { margin-bottom:.75rem; }
article { padding:1rem 1.25rem; background:rgb(var(--panel)); border:1px solid rgb(var(--border)); border-radius:.75rem; }
.entry { gap:.65rem; width:100%; padding:.875rem .75rem; border-radius:.5rem; text-align:left; }
.entry span:first-of-type { flex:1; }
.entry:enabled:hover, .steps-tools button:enabled:hover { background:rgb(var(--muted)); }
.entry[aria-pressed=true] { background:rgb(var(--selection) / .12); color:rgb(var(--selection)); box-shadow:inset 3px 0 rgb(var(--selection)); }
.entry > small, svg { flex:none; }
svg { width:1.125rem; height:1.125rem; }
.warning { color:rgb(var(--warning)); }
.tools.warning { margin-top:.75rem; }
.saved { color:rgb(var(--primary)); }
.danger { color:rgb(var(--danger)); padding-inline:.65rem; border-radius:.5rem; }
.danger:enabled:hover, .confirm { background:rgb(var(--danger) / .09); }
.confirm { margin-top:.75rem; padding:.625rem; border-radius:.5rem; }
.fields { display:grid; grid-template-columns:1fr 1fr; gap:1rem; margin-top:1rem; }
.fields label { min-width:0; }
.fields small, h4 small { margin-left:.375rem; }
.fields input, textarea { margin-top:.375rem; }
.phrases { margin-top:.75rem; }
.step-heading { margin-top:1rem; padding-top:1rem; border-top:1px solid rgb(var(--border)); }
ol { margin-top:.5rem; }
li { position:relative; gap:.75rem; padding-block:.625rem; }
li:not(:last-child)::before { content:''; position:absolute; top:50%; left:1rem; height:100%; border-left:1px solid rgb(var(--border)); pointer-events:none; }
.number { position:relative; border:1px solid rgb(var(--selection) / .45); border-radius:50%; background:rgb(var(--panel)); width:2rem; line-height:1.9rem; text-align:center; flex:none; color:rgb(var(--selection)); }
.step-name { flex:1; min-width:0; }
.step-name small, .picker small { display:block; }
.target { color:rgb(var(--selection)); font-variant-numeric:tabular-nums; }
.value { width:7.5rem; }
.value select { width:100%; }
input[aria-invalid=true] { border-color:rgb(var(--warning)); }
.steps-tools button { display:grid; place-items:center; width:2.5rem; border-radius:.5rem; color:rgb(var(--muted-foreground)); }
.steps-tools svg { stroke:currentColor; stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round; fill:none; }
.picker .bar { min-height:2.75rem; }
.results { margin-top:.5rem; max-height:clamp(16rem,55vh,44rem); overflow:auto; padding:3px; }
.results .entry { padding-block:.625rem; }
.results .entry span:last-child { font-weight:400; font-size:1.4rem; color:rgb(var(--selection)); }
.empty { min-height:15rem; display:grid; place-content:center; text-align:center; padding:1rem; }
.empty svg { color:rgb(var(--selection)); width:2.25rem; height:2.25rem; margin:0 auto .75rem; }
.empty p { max-width:24rem; }
@container (max-width: 55rem) {
  .workspace, .workspace.designing { grid-template-columns:minmax(0,1fr); }
}
@container (max-width: 34rem) {
  .fields { grid-template-columns:minmax(0,1fr); }
  article { padding:.75rem; }
  header .tools, header select, .simulator { width:100%; }
  .simulator button { flex:auto; }
  input, textarea, select { font-size:1rem; }
  li { flex-wrap:wrap; gap:.5rem; }
  .designing li .step-name { flex-basis:calc(100% - 3rem); }
  .value { flex:1; }
  .steps-tools { margin-left:auto; }
  .number { align-self:flex-start; }
  li:not(:last-child)::before { display:none; }
}
</style>
