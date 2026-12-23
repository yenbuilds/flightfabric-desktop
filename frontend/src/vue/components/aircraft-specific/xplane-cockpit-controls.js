import { computed, ref, watch } from 'vue';
import { mcpDraftKey, submitMcpDraft } from './mcp-input.js';

// Declare the shell's callbacks and source statuses even when unused so
// Vue doesn't pass them through as attributes on the panel's root.
export const xplaneCockpitProps = {
  profileKey: { type: String, default: '' },
  values: { type: Object, default: () => ({}) },
  unavailable: { type: Array, default: () => [] },
  sourceStatus: { type: String, default: 'awaiting-values' },
  sourceStatuses: { type: Object, default: () => ({}) },
  actionCapabilities: { type: Object, default: () => ({}) },
  requestAction: { type: Function, default: () => false },
  requestCommand: { type: Function, default: () => false },
  isCommandSupported: { type: Function, default: () => false },
  getCommand: { type: Function, default: () => null },
  isActionPending: { type: Function, default: () => false },
};

export function command(commandId, value) {
  return value === undefined ? { commandId } : { commandId, input: { value } };
}

// A switch can report a boolean but take an enum as input, or vice versa.
export function onOff(fieldId, commandId, { groupId = fieldId, values = [false, true], inputs = values } = {}) {
  return {
    fieldId, groupId,
    options: [
      { label: 'OFF', value: values[0], ...command(commandId, inputs[0]) },
      { label: 'ON', value: values[1], ...command(commandId, inputs[1]) },
    ],
  };
}

export function detents(fieldId, commandId, positions) {
  return {
    fieldId, groupId: fieldId,
    options: positions.map(([value, label]) => ({ label, value, ...command(commandId, value) })),
  };
}

export function optionClass(active) {
  return active
    ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100 shadow-sm'
    : 'border-surface-300 bg-surface-100 text-gray-300 hover:border-surface-400 hover:bg-surface-200';
}

export function useXPlaneCockpit(props, { prefix, notice, readouts }) {
  const unavailableFields = computed(() => new Set(props.unavailable));
  const drafts = ref({});
  watch(() => [props.profileKey, props.sourceStatus], () => { drafts.value = {}; });

  function hasValue(id) {
    return !unavailableFields.value.has(id) && Object.prototype.hasOwnProperty.call(props.values, id);
  }

  function value(id) {
    return hasValue(id) ? props.values[id] : null;
  }

  function controlValue(control) {
    if (control.readValue) return control.readValue();
    return control.fieldId ? value(control.fieldId) : null;
  }

  function readbackAvailable(control) {
    if (control.readbackFields) return control.readbackFields.every(hasValue);
    return !control.fieldId || hasValue(control.fieldId);
  }

  function displayText(current) {
    if (current === null || current === undefined) return '--';
    if (typeof current === 'boolean') return current ? 'ON' : 'OFF';
    if (typeof current === 'number') return Number.isFinite(current) ? String(Math.round(current)) : '--';
    return readouts[current] || String(current).toUpperCase();
  }

  function controlText(control) {
    const current = control.detailFieldId ? value(control.detailFieldId) : controlValue(control);
    return control.readout?.[String(current)] ?? displayText(current);
  }

  function selected(control, option = control) {
    return Object.prototype.hasOwnProperty.call(option, 'value') && controlValue(control) === option.value;
  }

  function optionSupported(option) {
    return option.commandId ? props.isCommandSupported(option.commandId) : props.actionCapabilities[option.actionId] === true;
  }

  function pending(control) {
    return props.isActionPending(control.groupId) === true;
  }

  function optionDisabledReason(control, option) {
    if (pending(control)) return 'Command in progress.';
    if (props.sourceStatus === 'disabled') return notice;
    if (props.sourceStatus !== 'connected') return 'Waiting for live aircraft data.';
    if (!readbackAvailable(control)) return 'Waiting for aircraft data.';
    if (!optionSupported(option)) return 'This control is unavailable for the loaded aircraft.';
    return '';
  }

  function optionAttributes(control, option = control) {
    const reason = optionDisabledReason(control, option);
    return { title: reason || undefined, disabled: Boolean(reason) };
  }

  function controlStatus(control) {
    if (pending(control)) return 'Command in progress.';
    if (props.sourceStatus !== 'connected') return '';
    if (!readbackAvailable(control)) return 'Waiting for aircraft data.';
    if (!control.options.some(optionSupported)) return 'Unavailable for the loaded aircraft.';
    return '';
  }

  function request(control, option = control) {
    if (optionDisabledReason(control, option)) return false;
    if (option.commandId) return props.requestCommand(option.commandId, control.groupId, option.input || {});
    return props.requestAction(option.actionId, control.groupId, option.actionValue);
  }

  // Window rules are ordered. The first unknown or unmet rule explains the block.
  function blockingRule(control) {
    return control.blockedBy?.find(rule => {
      const current = value(rule.fieldId);
      return rule.test ? !rule.test(current) : current !== rule.expected;
    });
  }

  function numericDraft(control) {
    // Read the key even when absent so Vue tracks the first edit and its removal.
    const draft = drafts.value[mcpDraftKey(control)];
    if (draft !== undefined) return draft;
    if (blockingRule(control)) return '';
    const current = value(control.fieldId);
    if (!Number.isFinite(current)) return '';
    return control.decimals ? current.toFixed(control.decimals) : current;
  }

  function updateNumericDraft(control, event) {
    drafts.value[mcpDraftKey(control)] = event.target.value;
  }

  function numericDisabled(control) {
    return props.sourceStatus !== 'connected' || !hasValue(control.fieldId) || Boolean(blockingRule(control))
      || !props.isCommandSupported(control.commandId) || pending(control);
  }

  function numericStatus(control) {
    if (pending(control)) return 'Command in progress.';
    const rule = props.sourceStatus === 'connected' && blockingRule(control);
    if (rule) return value(rule.fieldId) === null ? 'Waiting for aircraft data.' : rule.reason;
    const bound = limit => (control.decimals ? limit.toFixed(control.decimals) : limit.toLocaleString('en-US'));
    return `${bound(control.min)} to ${bound(control.max)} ${control.unit}`;
  }

  function submitNumeric(control) {
    const sent = submitMcpDraft({
      config: control, disabled: numericDisabled(control), groupId: control.groupId,
      rawValue: numericDraft(control), requestCommand: props.requestCommand, requestAction: props.requestAction,
    });
    if (sent !== false) delete drafts.value[mcpDraftKey(control)];
    return sent;
  }

  function targetText(control) {
    const rule = blockingRule(control);
    if (rule) return value(rule.fieldId) === null ? '--' : rule.display;
    if (control.dashedFieldId && value(control.dashedFieldId) === true) return control.digits ? '---' : '-----';
    const current = value(control.fieldId);
    if (!Number.isFinite(current)) return '--';
    const rounded = Math.round(current);
    if (control.signed) return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')}`;
    if (control.locale) return rounded.toLocaleString('en-US');
    if (control.digits) return String(rounded).padStart(control.digits, '0');
    return String(rounded);
  }

  return {
    prefix, value, displayText, controlText, selected, optionAttributes, controlStatus, request,
    blockingRule, numericDraft, updateNumericDraft, numericDisabled, numericStatus, submitNumeric, targetText,
  };
}
