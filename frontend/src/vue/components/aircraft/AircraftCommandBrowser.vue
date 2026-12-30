<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { AIRCRAFT_COMMAND_GROUP_LABELS } from '../../stores/aircraft/aircraft-controls.js';
import { aircraftCommandDraftKey, aircraftCommandInput, aircraftCommandUnitLabel as unit, aircraftCommandValueLabel } from '../../../aircraft/controls/command-input.js';
import { usePanelWorkspace } from '../../stores/aircraft/aircraft-panels.js';
import { requiresPanelHold } from '../../../aircraft/panels/panel-layout.js';

const props = defineProps({
  commandId: { type: String, default: '' },
  panel: { type: Object, default: null },
  preview: Boolean,
  readings: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['add-to-panel', 'show-control', 'dismiss']);
const { controls, library: layouts, studio } = usePanelWorkspace();
// Only a panel or a single requested cockpit control can execute commands.
const reference = computed(() => !props.panel && !props.commandId);
const searchInput = ref(null);
const search = ref(''), group = ref(''), sending = ref(false), error = ref('');
function clearFilters() {
  search.value = '';
  group.value = '';
  searchInput.value?.focus?.({ preventScroll: true });
}
const drafts = reactive({});
watch(() => controls.aircraftCommandCatalogue, (next, previous) => {
  for (const id of Object.keys(drafts)) {
    const key = aircraftCommandDraftKey(next, id);
    if (!key || key !== aircraftCommandDraftKey(previous, id)) delete drafts[id];
  }
}, { flush: 'sync' });
const context = computed(() => `${controls.aircraftCommandCatalogue.profileKey}:${controls.aircraftCommandCatalogue.profileRevision}`);
watch(context, () => {
  for (const key of Object.keys(drafts)) delete drafts[key];
  search.value = ''; group.value = ''; error.value = ''; sending.value = false;
});
const groupNames = AIRCRAFT_COMMAND_GROUP_LABELS;
// Groups follow the label table's cockpit order; unlisted groups follow alphabetically.
const GROUP_ORDER = Object.keys(AIRCRAFT_COMMAND_GROUP_LABELS);
const groupRank = id => (GROUP_ORDER.includes(id) ? GROUP_ORDER.indexOf(id) : GROUP_ORDER.length);
const compareGroups = (a, b) => groupRank(a) - groupRank(b) || (groupNames[a] || a).localeCompare(groupNames[b] || b);
const commands = computed(() => {
  if (props.commandId) {
    const command = controls.getAircraftCommand(props.commandId);
    return command?.kind === 'action' ? [command] : [];
  }
  if (!props.panel) return controls.findAircraftCommands();
  return props.panel.commandIds.map(id => {
    const command = controls.getAircraftCommand(id);
    if (command?.kind === 'action') return command;
    // The inventory still describes the row when its executable route drops out.
    const known = layouts.layoutCommands[id];
    return { ...known, id, label: known?.label || 'Saved control', missing: true };
  });
});
const groups = computed(() => [...new Set(commands.value.map(command => command.group))].sort(compareGroups));
const filtered = computed(() => controls.findAircraftCommands(search.value, { group: group.value }));
const sections = computed(() => {
  if (props.commandId) return [{ id: props.commandId, commands: commands.value }];
  if (props.panel) return [{ id: props.panel.id, commands: commands.value }];
  const byGroup = new Map();
  for (const command of filtered.value) {
    if (!byGroup.has(command.group)) byGroup.set(command.group, []);
    byGroup.get(command.group).push(command);
  }
  return [...byGroup.keys()].sort(compareGroups)
    .map(id => ({ id, label: groupNames[id] || id, commands: byGroup.get(id) }));
});
const busy = computed(() => sending.value || (!studio && Object.values(controls.pendingCommands).some(Boolean)));
const request = (command, input = {}) => ({ type: 'canonical', commandId: command.id, input });
const disabled = command => reference.value || studio || props.preview || busy.value || controls.isCommandDisabled(request(command));
const value = command => aircraftCommandInput(command.input, drafts[command.id]);
const phrase = command => controls.commandVoiceExample(command);
const showLabel = command => command.kind === 'preset' ? 'Show preset' : 'Show control';
async function apply(command, input = value(command)) {
  if (controls.getAircraftCommand(command.id) !== command || command.kind !== 'action'
    || disabled(command) || input === null) return false;
  const sentContext = context.value;
  sending.value = true; error.value = '';
  try {
    const sent = await controls.requestControlCommand(request(command, input), { showResultToast: !props.panel });
    if (!sent && context.value === sentContext) error.value = 'Could not send the command. Check the connection and try again.';
    return sent;
  } catch {
    if (context.value === sentContext) error.value = 'Could not send the command. Check the connection and try again.';
    return false;
  } finally { if (context.value === sentContext) sending.value = false; }
}
</script>

<template>
  <div v-if="commands.length" :data-aircraft-command-browser="reference ? '' : undefined"
    :class="{ 'aircraft-command-panel': panel }">
    <div v-if="reference" class="mb-3 flex flex-col gap-2 sm:flex-row">
      <input ref="searchInput" v-model="search" type="search" aria-label="Search aircraft controls" placeholder="Search controls or phrases"
        class="min-h-12 min-w-0 flex-1 rounded border border-surface-300 bg-surface-50 px-3 text-base text-gray-100 sm:text-sm" />
      <select v-model="group" aria-label="Aircraft control category" class="min-h-12 min-w-0 rounded border border-surface-300 bg-surface-50 px-3 text-base text-gray-100 sm:text-sm">
        <option value="">All categories</option>
        <option v-for="id in groups" :key="id" :value="id">{{ groupNames[id] || id }}</option>
      </select>
    </div>
    <div v-if="!reference" :class="panel ? 'sr-only' : 'contents'">
      <p v-if="!preview && !controls.availability.enabled" role="status" class="mb-3 text-xs text-amber-300">{{ controls.availability.reason || 'Aircraft controls are unavailable.' }}</p>
      <p v-if="error" role="alert" class="mb-3 text-xs text-amber-300">{{ error }}</p>
      <p v-if="!preview && busy" role="status" class="mb-3 text-xs text-cyan-100">Waiting for the current command…</p>
      <p v-if="!preview && controls.feedback.status !== 'idle'" role="status" class="mb-3 text-xs text-gray-300">{{ controls.feedback.actionText }}</p>
    </div>
    <div v-if="reference" class="aircraft-command-results" role="status" aria-live="polite">
      <span>{{ filtered.length }} of {{ commands.length }} controls</span>
      <button v-if="search || group" type="button" class="timeline-clear-filters" @click="clearFilters">Clear filters</button>
    </div>
    <div v-if="reference && !filtered.length" class="ff-empty-state">
      <h3>No matching controls</h3>
      <p>Try another control name or choose a different category.</p>
    </div>
    <section v-for="section in sections" :key="section.id" class="aircraft-command-group"
      :aria-label="panel?.name" :aria-labelledby="!reference ? undefined : `aircraft-command-group-${section.id}`"
      :data-aircraft-command-group="reference ? section.id : undefined">
      <h3 v-if="reference" :id="`aircraft-command-group-${section.id}`" class="aircraft-command-group__title">
        {{ section.label }} <span class="aircraft-command-group__count">{{ section.commands.length }}</span>
      </h3>
      <div class="aircraft-command-list">
        <div v-for="command in section.commands" :key="`${context}:${command.id}`" class="aircraft-command-row"
          :data-command-reference="reference ? command.id : undefined" :data-panel-command="panel ? command.id : undefined"
          :data-command-editor="commandId || undefined">
          <div class="min-w-0">
            <div class="items-center gap-1" :class="panel ? 'aircraft-command-heading' : 'flex flex-wrap justify-between'">
              <h4 tabindex="-1" data-command-title class="text-sm font-semibold text-gray-100">{{ command.label }}</h4>
              <span v-if="!command.missing && readings[command.id]" class="aircraft-command-reading">{{ readings[command.id] }}</span>
            </div>
            <p v-if="command.description" class="mt-0.5 text-xs leading-relaxed text-gray-400">{{ command.description }}</p>
            <p v-if="phrase(command)" class="aircraft-command-voice-hint" :class="{ invisible: command.missing }">Say “{{ phrase(command) }}”</p>
            <p v-if="reference && controls.commandUnavailableReason(command.id)" class="mt-1 text-xs text-amber-300">{{ controls.commandUnavailableReason(command.id) }}</p>
            <p v-if="reference && command.kind === 'preset' && layouts.panelNavigationReason" class="mt-1 text-xs text-warning">{{ layouts.panelNavigationReason }}</p>
          </div>
          <div v-if="reference" class="flex flex-wrap items-center gap-x-4 sm:justify-end">
            <button type="button" class="aircraft-command-add" :aria-label="`${showLabel(command)}: ${command.label}`"
              :disabled="command.kind === 'preset' && !!layouts.panelNavigationReason"
              @click="emit('show-control', command)">{{ showLabel(command) }}</button>
            <button v-if="layouts.canEdit" type="button" class="aircraft-command-add"
              :aria-label="`Add ${command.label} to panel`" @click="emit('add-to-panel', command.id)">+ Add to panel</button>
          </div>
          <form v-else class="aircraft-command-row__control" @submit.prevent="!command.missing && apply(command)">
            <p v-if="command.missing" class="aircraft-command-unavailable flex items-center text-xs text-muted-fg" role="status">Unavailable in the current aircraft catalogue.</p>
            <div v-else-if="command.input.kind === 'boolean' && !requiresPanelHold(command.id)" class="flex gap-2">
              <button v-for="state in [true, false]" :key="String(state)" type="button" :disabled="disabled(command)"
                :aria-label="`${command.label} ${state ? 'on' : 'off'}`" :data-command-value="String(state)"
                class="min-h-12 flex-1 rounded border border-cyan-400/50 bg-cyan-400/10 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-45"
                @click="apply(command, { value: state })">{{ state ? 'On' : 'Off' }}</button>
            </div>
            <div v-else class="flex justify-end gap-2">
              <input v-if="command.input.kind === 'number'" v-model="drafts[command.id]" type="text" :inputmode="command.input.min < 0 ? 'text' : 'decimal'"
                :aria-label="`${command.label} target`" :placeholder="`${command.input.min}–${command.input.max} ${unit(command)}`" :disabled="disabled(command)"
                class="min-h-12 min-w-0 flex-1 rounded border border-surface-300 bg-surface-50 px-3 font-mono text-base text-gray-100 sm:text-sm" />
              <select v-else-if="command.input.kind === 'enum' || command.input.kind === 'boolean'" v-model="drafts[command.id]" :aria-label="`${command.label} target`" :disabled="disabled(command)"
                class="min-h-12 min-w-0 flex-1 rounded border border-surface-300 bg-surface-50 px-3 text-base text-gray-100 sm:text-sm">
                <option :value="undefined" disabled>Select setting</option>
                <template v-if="command.input.kind === 'boolean'">
                  <option :value="true">On</option>
                  <option :value="false">Off</option>
                </template>
                <option v-for="setting in command.input.values" :key="setting" :value="setting">{{ aircraftCommandValueLabel(setting).toUpperCase() }}</option>
              </select>
              <button type="submit" :aria-label="`Apply ${command.label}`" :disabled="disabled(command) || value(command) === null"
                class="min-h-12 rounded border border-cyan-400/50 bg-cyan-400/10 px-4 text-xs font-semibold text-cyan-100 disabled:opacity-45">{{ command.input.kind === 'none' ? 'Execute' : 'Set' }}</button>
            </div>
            <p v-if="command.input?.kind === 'number'" class="mt-1.5 text-xs text-gray-400" :class="{ invisible: command.missing }">{{ command.input.min }}–{{ command.input.max }} {{ unit(command) }} · Step {{ command.input.step }}</p>
          </form>
          <button v-if="commandId" type="button" class="ff-touch-target text-sm text-muted-fg justify-self-start" @click="emit('dismiss')">Close control</button>
        </div>
      </div>
    </section>
  </div>
  <p v-else role="status" class="text-sm text-muted-fg">No controls are available in the current aircraft catalogue.</p>
</template>

<style scoped>
.aircraft-command-results { margin-bottom: 0.75rem; }
.aircraft-command-group + .aircraft-command-group { margin-top: 1.25rem; }
.aircraft-command-group__title { display: flex; align-items: baseline; gap: 0.5rem; margin-bottom: 0.5rem; font-size: 0.875rem; font-weight: 600; color: rgb(var(--foreground)); }
.aircraft-command-group__count { font-size: 0.75rem; font-weight: 400; font-variant-numeric: tabular-nums; color: rgb(var(--muted-foreground)); }
.aircraft-command-list { border: 1px solid rgb(var(--border) / 0.5); border-radius: 0.5rem; background: rgb(var(--background) / 0.22); }
/* minmax(0, …) and min-width: 0 let inputs shrink on 320px phones instead of clipping Set. */
.aircraft-command-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem 1.25rem; padding: 0.75rem 0.875rem; }
.aircraft-command-row__control { min-width: 0; }
.aircraft-command-row + .aircraft-command-row { border-top: 1px solid rgb(var(--border) / 0.4); }
.aircraft-command-voice-hint { margin-top: 0.25rem; font-size: 0.75rem; line-height: 1.5; overflow-wrap: anywhere; color: rgb(var(--muted-foreground)); }
.aircraft-command-row button:disabled { box-shadow: none; filter: saturate(0.2); }
@media (min-width: 640px) {
  .aircraft-command-row { grid-template-columns: minmax(0, 1fr) minmax(14rem, 20rem); align-items: center; }
}
[data-command-title]:focus-visible { outline: 2px solid rgb(var(--primary)); outline-offset: 3px; }
/* Keep touch targets above the shared mobile form minimum. */
[data-aircraft-command-browser] :is(input, select, button) {
  min-height: 48px !important;
}
.aircraft-command-add { display: block; color: rgb(var(--selection)); font-size: .8125rem; font-weight: 600; }
.aircraft-command-add:enabled:hover { text-decoration: underline; }
.aircraft-command-add:disabled { color: rgb(var(--muted-foreground)); }
.aircraft-command-panel .aircraft-command-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  gap: 1px;
  overflow: hidden;
  background: rgb(var(--border) / .5);
}
.aircraft-command-panel .aircraft-command-row {
  grid-template-columns: minmax(0, 1fr);
  align-content: space-between;
  align-items: start;
  border: 0;
  background: rgb(var(--panel));
  overflow-wrap: anywhere;
}
/* Reserve the reading column even when telemetry expires. */
.aircraft-command-heading { display: grid; grid-template-columns: minmax(0, 1fr) min(46%, 7.5rem); }
.aircraft-command-reading {
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: rgb(var(--foreground));
  font-size: .8125rem;
}
.aircraft-command-panel :is(button, input, select, .aircraft-command-unavailable) { min-height: 44px; }
@media (max-width: 600px) {
  .aircraft-command-panel .aircraft-command-row { gap: .4rem; padding: .625rem .75rem; }
}
</style>
