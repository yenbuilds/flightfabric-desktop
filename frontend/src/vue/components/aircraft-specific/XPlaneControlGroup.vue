<script setup>
import { computed } from 'vue';
import { optionClass } from './xplane-cockpit-controls.js';

const props = defineProps({
  panel: { type: Object, required: true },
  control: { type: Object, required: true },
  guidance: Boolean,
  sideLabel: { type: String, default: '' },
  labelPrefix: { type: String, default: '' },
});

const columns = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-3 sm:grid-cols-5',
  6: 'grid-cols-3 sm:grid-cols-6',
  7: 'grid-cols-4 sm:grid-cols-7',
  8: 'grid-cols-4',
};

// EFIS groups sit inside a labelled side fieldset and have no separate status row.
const status = computed(() => props.sideLabel ? '' : props.panel.controlStatus(props.control));
const statusId = computed(() => {
  if (!status.value) return undefined;
  const name = props.control.title || props.control.groupId;
  return `${props.panel.prefix}-status-${name.replace(/[^A-Za-z0-9_-]+/g, '-')}`;
});
const buttons = computed(() => {
  const { panel, control, sideLabel, labelPrefix } = props;
  const prefix = sideLabel ? `${sideLabel} ${control.title}` : labelPrefix;
  return control.options.map(option => ({
    option,
    label: prefix ? `${prefix} ${option.label}` : undefined,
    selected: panel.selected(control, option),
    attributes: panel.optionAttributes(control, option),
  }));
});
</script>

<template>
  <div
    v-bind="sideLabel ? {} : { class: 'rounded-lg border border-surface-200 bg-surface-50 p-2.5' }"
    :data-aircraft-control-group="control.groupId"
  >
    <div class="flex items-center justify-between gap-2 text-[9px] font-semibold" :class="sideLabel ? 'mb-1' : 'mb-2'">
      <span class="text-gray-300">{{ control.title }}</span>
      <span class="text-gray-500">{{ panel.controlText(control) }}</span>
    </div>
    <div class="grid gap-1.5" :class="columns[control.options.length]">
      <button
        v-for="{ option, label, selected, attributes } in buttons"
        :key="option.label"
        type="button"
        class="min-h-11 rounded border text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
        :class="[guidance ? 'px-1.5' : 'px-1', optionClass(selected)]"
        :data-aircraft-command="option.commandId"
        :data-aircraft-action="option.actionId"
        :aria-pressed="selected"
        :aria-label="label"
        :aria-describedby="statusId"
        v-bind="attributes"
        @click="panel.request(control, option)"
      >{{ option.label }}</button>
    </div>
    <p v-if="status" :id="statusId" class="mt-1.5 text-[9px] text-gray-500">{{ status }}</p>
  </div>
</template>
