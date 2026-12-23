<script setup>
import { computed } from 'vue';

const props = defineProps({
  panel: { type: Object, required: true },
  control: { type: Object, required: true },
  sideLabel: { type: String, default: '' },
});

const disabled = computed(() => props.panel.numericDisabled(props.control));
</script>

<template>
  <input
    :id="sideLabel ? undefined : `${panel.prefix}-target-${control.id}`"
    class="min-h-11 min-w-0 flex-1 rounded border border-surface-300 bg-surface-100 px-2 font-mono text-sm text-gray-100 outline-none focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
    type="number"
    :value="panel.numericDraft(control)"
    :min="control.min"
    :max="control.max"
    :step="control.step"
    :aria-label="sideLabel ? `${sideLabel} QNH in ${control.unit}` : `${control.label} target`"
    :disabled="disabled"
    :data-aircraft-command="control.commandId"
    @input="panel.updateNumericDraft(control, $event)"
  >
  <button
    type="submit"
    class="min-h-11 rounded border border-cyan-500/45 bg-cyan-500/10 px-3 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
    :disabled="disabled"
  >{{ sideLabel ? `SET ${control.unit}` : 'SET' }}</button>
</template>
