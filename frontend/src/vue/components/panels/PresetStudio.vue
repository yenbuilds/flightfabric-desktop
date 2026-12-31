<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { aircraftCommandInput, aircraftCommandUnitLabel as unit, aircraftCommandValueLabel } from '../../../aircraft/controls/command-input.js';
import { formatSquawk } from '../../../aircraft/avionics/transponder.js';
import { useStudioAircraft } from '../../composables/useStudioAircraft.js';
import { AIRCRAFT_COMMAND_GROUP_LABELS, normalizeAircraftSearchText } from '../../stores/aircraft/aircraft-controls.js';
import { usePresetStudioStore } from '../../stores/aircraft/preset-studio.js';
import { useSettingsUiStore } from '../../stores/settings/settings-ui.js';
import TabIcon from '../shell/TabIcon.vue';

const props = defineProps({ active: Boolean });
const studio = usePresetStudioStore();
const settingsUi = useSettingsUiStore();
const { profiles, simulators, aircraft, family, choices, choose, chooseSimulator } = useStudioAircraft({
  active: () => props.active, editor: studio, preference: 'ff_preset_studio_profile',
  load: p => studio.load(p.qualifiedId),
});
const aircraftLocked = computed(() => studio.saving || !!studio.draft);

const query = ref(''), system = ref(''), preview = ref(false), deleting = ref('');
const nameInput = ref(null), searchInput = ref(null), editButton = ref(null), newButton = ref(null);
const cancelDelete = ref(null), deleteButton = ref(null), previewButton = ref(null), sequence = ref(null);
const checkButton = ref(null), reloadButton = ref(null), commandList = ref(null), discardDialog = ref(null);
const editing = computed(() => studio.draft && !preview.value);
const emptyDraft = computed(() => editing.value && !studio.draft.label && !studio.draft.phrases && !studio.draft.steps.length);
const current = computed(() => studio.draft ? studio.validation.preset : studio.selected);
const libraryGroups = computed(() => [
  { label: 'My Presets', items: studio.presets },
  { label: 'Default Presets', items: studio.defaults },
].filter(group => group.items.length));
const steps = computed(() => (editing.value ? studio.draft.steps : current.value?.steps || [])
  .map(step => ({ step, command: studio.commands.get(step.command) })));
const full = computed(() => studio.presets.length >= 16);
const groupLabel = id => AIRCRAFT_COMMAND_GROUP_LABELS[id] || (id === 'presets' ? 'Presets' : id);
const commands = computed(() => [...studio.commands.values()].sort((a, b) => a.label.localeCompare(b.label)));
const systems = computed(() => [...new Set(commands.value.map(c => c.group).filter(Boolean))]
  .sort((a, b) => groupLabel(a).localeCompare(groupLabel(b))));
const results = computed(() => {
  const words = normalizeAircraftSearchText(query.value).split(' ');
  return commands.value.filter(c => {
    if (system.value && c.group !== system.value) return false;
    const text = normalizeAircraftSearchText([c.label, c.id, groupLabel(c.group), c.description].join(' '));
    return words.every(word => text.includes(word));
  });
});
watch([query, system], () => {
  if (commandList.value) commandList.value.scrollTop = 0;
}, { flush: 'post' });
function clearFilters() {
  query.value = system.value = '';
  focus(searchInput);
}
function target(command, value) {
  if (command?.input.kind === 'none') return '';
  if (command?.input.kind === 'boolean') return value ? 'On' : 'Off';
  if (command?.input.units === 'squawk') return formatSquawk(value);
  return [aircraftCommandValueLabel(value), command && unit(command)].filter(Boolean).join(' ');
}
function focus(element) {
  nextTick(() => { if (props.active) element.value?.focus(); });
}
watch(() => studio.draft, (draft, previous) => {
  preview.value = false;
  query.value = system.value = '';
  if (draft) focus(nameInput);
  else focus(studio.saved || previous?.mode !== 'create' ? editButton : newButton);
});
watch(() => studio.profileKey, () => { deleting.value = ''; });
function backToPresets() {
  const draft = studio.draft;
  const source = draft.mode === 'update' ? studio.selected : null;
  const original = source?.steps || [];
  const changed = draft.label !== (source?.label || '') || draft.phrases !== (source?.phrases.join('\n') || '')
    || draft.steps.length !== original.length || draft.steps.some((step, i) => {
      if (step.origin !== i) return true;
      const value = original[i].value;
      return step.value !== (studio.commands.get(step.command)?.input.units === 'squawk' ? formatSquawk(value) : value);
    });
  if (changed) discardDialog.value.showModal();
  else studio.cancel();
}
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
  if (previous && !saving && !studio.draft && document.activeElement === document.body) {
    if (studio.needsReload) focus(reloadButton);
    else focus(studio.selected && !studio.selected.isDefault ? editButton : newButton);
  }
});
watch(() => studio.busy, busy => {
  // A restored editor and its retry button are disabled or absent during
  // the read. Restore focus only if the user hasn't moved elsewhere.
  if (!busy && studio.draft && document.activeElement === document.body) {
    if (studio.needsReload) focus(checkButton);
    else focus(preview.value ? previewButton : nameInput);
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
  <section class="studio-page preset-studio" aria-labelledby="preset-studio-heading">
    <header class="studio-header" :class="{ designing: studio.draft }">
      <div class="studio-heading">
        <h2 id="preset-studio-heading">Preset Studio</h2>
        <div v-if="studio.draft" class="editor-navigation">
          <button v-if="!studio.needsReload" type="button" data-cancel-preset aria-label="Back to presets"
            :disabled="studio.busy" @click="backToPresets">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
            Presets
          </button>
          <h3>{{ studio.draft.mode === 'update' ? 'Edit preset' : 'New preset' }}</h3>
        </div>
        <button v-else-if="studio.canEdit && studio.profileKey" ref="reloadButton" type="button" class="reload" title="Reload presets from the aircraft file"
          :disabled="studio.busy || !!deleting" @click="studio.load(studio.profileKey)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>
          Reload
        </button>
      </div>
      <div v-if="studio.canEdit && aircraft.length" class="studio-pickers">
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
      </div>
    </header>
    <p v-if="!studio.canEdit" class="studio-message" role="status">Connect to the FlightFabric desktop app to edit presets.</p>
    <div v-else-if="!aircraft.length" class="studio-message tools" role="status">
      Waiting for installed aircraft…
      <button type="button" class="ff-button-secondary" @click="profiles.requestProfiles()">Reload aircraft</button>
    </div>
    <template v-else>
      <div v-if="studio.error" class="tools warning" role="alert">
        {{ studio.error }}
        <button v-if="studio.draft && studio.needsReload" ref="checkButton" type="button" class="ff-button-secondary"
          data-check-draft @click="studio.checkDraft()">Check file again</button>
        <button v-if="studio.draft" type="button" class="ff-button-secondary" data-discard-draft
          @click="studio.cancel(); choose(studio.profileKey)">Discard draft and reload</button>
      </div>
      <p v-else-if="studio.busy" role="status">{{ studio.saving ? 'Saving…' : studio.draft ? 'Checking the aircraft file…' : 'Loading presets…' }}</p>
      <p v-else-if="studio.saved" class="saved" role="status">
        Saved.
        <button v-if="settingsUi.restartActionAvailable" type="button" data-restart-preset
          :disabled="settingsUi.restartActionDisabled" @click="settingsUi.requestConfirmedRestart()">
          {{ settingsUi.restartActionBusy ? settingsUi.restartActionLabel : 'Restart FlightFabric' }}
        </button>
        <template v-else>Restart FlightFabric</template>
        <template v-if="!settingsUi.restartActionBusy"> to use your changes.</template>
      </p>
      <template v-if="studio.snapshot">
        <div v-if="studio.draft" class="edit-bar">
          <label v-if="editing" class="name">Preset name
            <input ref="nameInput" v-model="studio.draft.label" maxlength="64" data-preset-name
              :disabled="studio.busy" placeholder="Preset name" autocomplete="off">
          </label>
          <h3 v-else>{{ current.label }}</h3>
          <div class="tools">
            <button ref="previewButton" type="button" class="ff-button-secondary" data-preview-preset
              :disabled="studio.busy || !studio.validation.preset" @click="togglePreview">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
              {{ preview ? 'Back to edit' : 'Preview' }}
            </button>
            <button type="button" class="ff-button-primary" data-save-preset
              :disabled="studio.busy || !studio.validation.preset || studio.needsReload" @click="studio.save()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
              {{ studio.draft.mode === 'duplicate' ? 'Save copy' : 'Save preset' }}
            </button>
          </div>
          <dialog ref="discardDialog" aria-labelledby="preset-discard-title" @keydown.stop>
            <h3 id="preset-discard-title">Discard unsaved changes?</h3>
            <div class="tools">
              <button type="button" class="ff-button-secondary danger" data-discard-preset @click="studio.cancel()">Discard</button>
              <button type="button" class="ff-button-primary" autofocus @click="discardDialog.close()">Keep editing</button>
            </div>
          </dialog>
        </div>

        <div v-if="!studio.draft && !current" class="empty">
          <TabIcon kind="preset-studio" />
          <h3>Create your first preset</h3>
          <p>Combine aircraft commands into a sequence and give it an optional voice phrase.</p>
          <button ref="newButton" type="button" class="ff-button-primary" data-new-preset
            :disabled="studio.busy || studio.needsReload" @click="studio.start('create')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New preset
          </button>
        </div>
        <div v-else :class="studio.draft ? 'editor' : 'studio-workspace'">
          <aside v-if="!studio.draft" class="studio-library" aria-label="Preset library">
            <div class="library-heading">
              <h3>Presets</h3>
              <button ref="newButton" type="button" data-new-preset aria-label="New preset" title="New preset"
                :disabled="full || studio.busy || studio.needsReload || !!deleting" @click="studio.start('create')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New
              </button>
            </div>
            <nav class="studio-items" aria-label="Select preset">
              <div v-for="group in libraryGroups" :key="group.label" role="group" :aria-label="group.label">
                <span class="library-label">{{ group.label }}</span>
                <button v-for="preset in group.items" :key="preset.id" type="button" :title="preset.label"
                  :data-preset="preset.id" :disabled="studio.busy || !!deleting" :aria-pressed="studio.selected?.id === preset.id"
                  @click="studio.select(preset.id)">
                  <TabIcon kind="preset-studio" />
                  <span>{{ preset.label }}</span>
                  <svg v-if="!preset.isDefault && preset.phrases.some(phrase => studio.phraseOverrides.has(phrase))" class="override-icon"
                    viewBox="0 0 24 24" role="img" aria-label="Overrides a voice command">
                    <path d="M12 3 2 21h20L12 3Zm0 6v5m0 3v.1"/>
                  </svg>
                </button>
              </div>
            </nav>
          </aside>

          <div v-if="!studio.draft" class="tools actions">
            <div class="studio-title">
              <h3>{{ current.label }}</h3>
              <span>{{ steps.length }} {{ steps.length === 1 ? 'step' : 'steps' }}</span>
            </div>
            <button v-if="current.isDefault" ref="editButton" type="button" class="ff-button-primary" data-copy-preset
              :disabled="full || studio.busy || studio.needsReload" @click="studio.start('duplicate')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>
              Copy &amp; edit
            </button>
            <template v-else-if="!deleting">
              <button ref="deleteButton" type="button" class="delete" data-delete-preset title="Delete preset" aria-label="Delete preset"
                :disabled="studio.busy || studio.needsReload" @click="confirmDelete(current.id)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
              </button>
              <button type="button" data-copy-preset aria-label="Duplicate preset" title="Duplicate preset"
                :disabled="full || studio.busy || studio.needsReload" @click="studio.start('duplicate')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>
                Duplicate
              </button>
              <button ref="editButton" type="button" class="ff-button-primary" data-edit-preset
                :disabled="studio.busy || studio.needsReload" @click="studio.start('update')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/></svg>
                Edit
              </button>
            </template>
            <div v-else class="tools confirm" @keydown.esc="confirmDelete('')">
              <strong>Delete “{{ current.label }}” and its phrases?</strong>
              <button ref="cancelDelete" type="button" class="ff-button-secondary" @click="confirmDelete('')">Cancel</button>
              <button type="button" class="danger" data-confirm-delete @click="remove">Delete preset</button>
            </div>
          </div>

          <article>
            <p v-if="full && !studio.draft" role="status">All 16 preset slots are in use.</p>
            <label v-if="editing" class="voice-field">
              <span><TabIcon kind="voice" />Voice phrases <small>Optional · One per line</small></span>
              <textarea v-model="studio.draft.phrases" rows="2" data-preset-phrases :disabled="studio.busy"
                placeholder="e.g. night cockpit"></textarea>
            </label>
            <div v-else class="phrases">
              <TabIcon kind="voice" />
              <span v-if="!current.phrases.length">No voice phrases</span>
              <span v-for="phrase in current.phrases" :key="phrase">“{{ phrase }}”
                <span v-if="!current.isDefault && studio.phraseOverrides.has(phrase)" class="warning">overrides {{ studio.phraseOverrides.get(phrase) }}</span>
              </span>
            </div>
            <p v-if="!emptyDraft && studio.validation.error" class="warning" role="status">{{ studio.validation.error }}</p>
            <div v-if="editing && studio.phraseOverrides.size" class="warning" role="status">
              <div v-for="[phrase, command] in studio.phraseOverrides" :key="phrase">“{{ phrase }}” will override {{ command }} for this aircraft.</div>
            </div>
            <div class="step-heading">
              <h3>{{ editing ? 'Steps' : 'Sequence preview' }} <small v-if="editing">{{ steps.length }} / 12</small></h3>
              <small>Preview sends no commands</small>
            </div>
            <ol v-if="steps.length" ref="sequence" aria-label="Preset steps">
              <li v-for="({ step, command: c }, index) in steps" :key="step.key ?? index" :data-step="step.command">
                <span class="number">{{ index + 1 }}</span>
                <div class="step-name">
                  <strong>{{ c?.label || step.command }}</strong>
                  <small v-if="!c" class="warning">Unavailable for this aircraft</small>
                  <small v-else-if="c.kind === 'preset' && c.input.kind === 'none'">{{ c.description }}</small>
                  <small v-else-if="editing && c.input.kind === 'number'">
                    {{ c.input.min }}–{{ c.input.max }} {{ unit(c) }} · Increments of {{ c.input.step }}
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
            <p v-else-if="emptyDraft">Add a command to start the sequence.</p>
          </article>
          <aside v-if="editing" class="picker studio-picker" aria-label="Add a step">
            <h3>Add a step <small>{{ results.length }} {{ results.length === 1 ? 'command' : 'commands' }}</small></h3>
            <input ref="searchInput" v-model="query" type="search" placeholder="Search commands" aria-label="Search commands">
            <select v-model="system" data-step-system aria-label="Filter by system">
              <option value="">All systems</option>
              <option v-for="id in systems" :key="id" :value="id">{{ groupLabel(id) }}</option>
            </select>
            <p v-if="steps.length === 12" role="status">Remove a step to add another.</p>
            <ul v-if="results.length" ref="commandList" class="results">
              <li v-for="c in results" :key="c.id">
                <button type="button" :data-add-step="c.id" :disabled="studio.busy || steps.length === 12"
                  :aria-label="'Add ' + c.label" @click="studio.add(c.id)">
                  <span>{{ c.label }}<small>{{ groupLabel(c.group) }}</small></span>
                  <span aria-hidden="true">+ Add</span>
                </button>
              </li>
            </ul>
            <div v-else class="tools">
              <span role="status">{{ studio.commands.size ? 'No commands match.' : 'No commands for this aircraft.' }}</span>
              <button v-if="query || system" type="button" class="ff-button-secondary" @click="clearFilters">Clear filters</button>
            </div>
          </aside>
        </div>
      </template>
    </template>
  </section>
</template>

<style src="../../../styles/studio-workspace.css"></style>
<style scoped>
.preset-studio { container-type:inline-size; font-size:.875rem; overflow-wrap:anywhere; }
h3 { font-size:1rem; font-weight:650; }
small, p, .phrases { color:rgb(var(--muted-foreground)); font-weight:400; }
small { font-size:.8125rem; }
p { margin-block:.75rem; }
.tools, .phrases, .voice-field > span, .edit-bar, .step-heading { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem; min-width:0; }
button { min-height:44px; min-width:44px; display:inline-flex; align-items:center; justify-content:center; gap:.5rem;
  border-radius:.375rem; padding:.5rem .85rem; font-size:.8125rem; font-weight:600; white-space:nowrap; }
button:disabled { opacity:.45; cursor:default; }
button:not(.ff-button-primary,.ff-button-secondary):enabled:hover { background:rgb(var(--selection) / .1); color:rgb(var(--foreground)); }
svg { width:1.125rem; height:1.125rem; flex:none; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
:is(button,input,select,textarea):focus-visible { outline:2px solid rgb(var(--selection)); outline-offset:2px; }
.reload, .editor-navigation button { padding:0; color:rgb(var(--selection)); }
.reload { padding-inline:.5rem; font-size:.875rem; }
.reload svg { width:1rem; height:1rem; }
.warning { color:rgb(var(--warning)); }
.tools.warning { margin-top:.75rem; }
.saved { color:rgb(var(--primary)); }
.saved button { padding:0; font-size:inherit; text-decoration:underline; text-underline-offset:.2em; }
.studio-workspace, .empty, .edit-bar { margin-top:.75rem; }
.studio-items { min-width:0; flex:auto; overflow:auto; scrollbar-width:thin; padding:3px; }
.studio-items [role=group] { align-items:center; }
.library-label { color:rgb(var(--muted-foreground)); font-weight:600; white-space:nowrap; }
.studio-items button { color:rgb(var(--muted-foreground)); max-width:16rem; flex:none; }
.studio-items button span { overflow:hidden; text-overflow:ellipsis; }
.override-icon { stroke:rgb(var(--warning)); margin-left:auto; }
.actions { gap:.25rem; color:rgb(var(--muted-foreground)); }
.actions .delete { padding:0; }
.actions .ff-button-primary { margin-left:.375rem; }
.danger, .actions .delete:enabled:hover { color:rgb(var(--danger)); }
.confirm { padding:.5rem; border-radius:.5rem; background:rgb(var(--danger) / .09); color:rgb(var(--foreground)); }
dialog { margin:auto; padding:1rem; width:min(23rem,94vw); border:1px solid rgb(var(--border)); border-radius:.75rem;
  background:rgb(var(--panel)); color:rgb(var(--foreground)); }
dialog::backdrop { background:rgb(var(--background) / .7); }
dialog .tools { margin-top:1rem; }
dialog button { flex:auto; }
.edit-bar { padding:.375rem 0 .625rem; background:rgb(var(--background)); justify-content:space-between; }
.edit-bar .tools { margin-left:auto; }
.name { display:flex; align-items:center; gap:.5rem; flex:1; min-width:0; max-width:24rem; color:rgb(var(--muted-foreground)); font-size:.8125rem; }
.name input { flex:1; width:0; font-weight:600; }
input, textarea, .editor select { padding:.5rem .65rem; min-width:0; width:100%; min-height:44px; border:1px solid rgb(var(--border));
  border-radius:.35rem; background:rgb(var(--background)); color:rgb(var(--foreground)); font-size:.875rem; }
.editor { display:grid; grid-template-columns:minmax(0,1fr); align-items:start; gap:1.5rem; padding-top:.75rem; border-top:1px solid rgb(var(--border) / .65); }
article, .picker { min-width:0; }
.voice-field > span { font-weight:600; margin-bottom:.5rem; }
.voice-field + .warning { margin-top:.5rem; }
.voice-field svg, .phrases svg { color:rgb(var(--selection)); }
textarea { resize:vertical; display:block; }
.phrases { gap:.5rem .875rem; }
.step-heading { margin:1rem 0 .5rem; padding-top:.75rem; border-top:1px solid rgb(var(--border) / .65); justify-content:space-between; }
h3 small { margin-left:.375rem; }
ol { border-block:1px solid rgb(var(--border) / .6); }
ol li { position:relative; display:flex; align-items:center; gap:.75rem; padding:.625rem .5rem; min-height:3.75rem; }
ol li + li { border-top:1px solid rgb(var(--border) / .45); }
.number { border:1px solid rgb(var(--selection) / .4); border-radius:50%; flex:none; display:grid; place-items:center;
  width:1.875rem; height:1.875rem; color:rgb(var(--selection)); font-variant-numeric:tabular-nums; }
.step-name { flex:1; min-width:0; }
.step-name small, .results small { display:block; font-size:.75rem; }
.target { color:rgb(var(--selection)); font-size:1rem; font-variant-numeric:tabular-nums; }
.value { width:7.5rem; }
input[aria-invalid=true] { border-color:rgb(var(--warning)); }
.steps-tools { display:flex; }
.steps-tools button { padding:0; color:rgb(var(--muted-foreground)); }
.picker input { margin:.7rem 0 .5rem; }
.picker select { margin-bottom:.7rem; }
.results { max-height:min(42vh,30rem); overflow:auto; border:1px solid rgb(var(--border) / .6); border-radius:.375rem; }
.results li + li { border-top:1px solid rgb(var(--border) / .5); }
.results button { width:100%; padding:.6rem .75rem; font-weight:400; text-align:left; white-space:normal; }
.results button:focus-visible { outline-offset:-3px; }
.results button span:first-child { flex:1; min-width:0; font-size:.875rem; font-weight:550; line-height:1.4; }
.results button span:last-child { color:rgb(var(--selection)); white-space:nowrap; }
.empty { display:grid; justify-items:center; text-align:center; padding:clamp(1rem,6vw,5rem) 1rem; }
.empty > svg { color:rgb(var(--selection)); width:2.25rem; height:2.25rem; margin-bottom:.75rem; }
.empty p { max-width:24rem; margin:.5rem 0 1rem; }
@container (min-width: 905px) {
  .editor:has(.picker) { grid-template-columns:minmax(0,1fr) clamp(265px,28cqw,335px); }
  .edit-bar { position:sticky; top:0; z-index:2; }
  .picker { position:sticky; top:5rem; }
  ol li { scroll-margin-top:5rem; }
}
@media (max-height:600px) {
  .picker { position:static; }
}
@container (max-width:840px) {
  .studio-items [role=group] { gap:.25rem; }
  .library-label { display:none; }
  .studio-items button { max-width:min(16rem,60cqw); }
  .editor { gap:1rem; }
}
@container (max-width: 36rem) {
  .name { flex:1 0 100%; max-width:none; }
  .edit-bar .tools { width:100%; }
  .edit-bar .tools button { flex:auto; padding-inline:.45rem; }
  .actions .studio-title { flex-basis:100%; }
  .actions { justify-content:flex-end; }
  .actions button { padding-inline:.5rem; }
  input, textarea, .editor select { font-size:1rem; }
  ol li { flex-wrap:wrap; gap:.5rem; padding-inline:0; }
  .editor:has(.picker) .step-name { flex-basis:calc(100% - 3rem); }
  .value { min-width:6rem; flex:1 1 7.5rem; }
  .steps-tools { margin-left:auto; }
  .number { align-self:flex-start; }
}
</style>
