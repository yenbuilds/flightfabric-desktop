<script setup>
import { computed, ref, watch } from 'vue';
import { mcpDraftKey, parseMcpDraftNumber, submitMcpDraft } from '../mcp-input.js';
import AircraftSectionRibbon from '../AircraftSectionRibbon.vue';

// Zibo 737-800X on X-Plane 12. Every control below runs the same catalogue
// command as voice, or the integration's own action, and each one that changes
// aircraft state is confirmed by reading the aircraft back.
const props = defineProps({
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
});

const unavailableFields = computed(() => new Set(props.unavailable));
const numericDrafts = ref({});
watch(() => [props.profileKey, props.sourceStatus], () => { numericDrafts.value = {}; });

const pageSections = Object.freeze([
  Object.freeze({ id: 'mcp', label: 'MCP', title: 'Mode Control Panel' }),
  Object.freeze({ id: 'efis', label: 'EFIS', title: 'EFIS and Altimeters' }),
  Object.freeze({ id: 'brakes', label: 'Brakes', title: 'Brakes' }),
  Object.freeze({ id: 'exterior', label: 'Exterior', title: 'Exterior Lights' }),
  Object.freeze({ id: 'overhead', label: 'Overhead', title: 'Overhead Panel' }),
]);

const command = (commandId, value) => ({ commandId, ...(value === undefined ? {} : { input: { value } }) });
const onOff = (fieldId, groupId, commandId, values = [false, true], inputs = values) => ({
  fieldId, groupId,
  options: [
    { label: 'OFF', value: values[0], ...command(commandId, inputs[0]) },
    { label: 'ON', value: values[1], ...command(commandId, inputs[1]) },
  ],
});
const detents = (fieldId, groupId, commandId, positions) => ({
  fieldId, groupId,
  options: positions.map(([value, label]) => ({ label, value, ...command(commandId, value) })),
});
const actions = (fieldId, positions) => ({
  fieldId, groupId: fieldId,
  options: positions.map(([value, label]) => ({ label, value, actionId: `${fieldId}.${value}` })),
});

// Window states the integration refuses to set; the page says why instead of
// showing a value the MCP window is not displaying.
const speedRules = [
  { fieldId: 'mcp.speedWindowOpen', expected: true, reason: 'The MCP speed window is blank.', display: 'BLANK' },
  { fieldId: 'mcp.speed', test: current => typeof current === 'number' && current >= 100,
    reason: 'The MCP speed window shows Mach.', display: 'MACH' },
];
const verticalSpeedRules = [
  { fieldId: 'mcp.verticalSpeedWindowOpen', expected: true, reason: 'The MCP V/S window is closed.', display: 'BLANK' },
];

const targetControls = Object.freeze([
  { id: 'speed', label: 'IAS/MACH', fieldId: 'mcp.speed', commandId: 'flightGuidance.speed.set', groupId: 'flightGuidance.speed',
    min: 100, max: 399, step: 1, unit: 'kt', blockedBy: speedRules },
  { id: 'heading', label: 'HDG', fieldId: 'mcp.heading', commandId: 'flightGuidance.heading.set', groupId: 'flightGuidance.heading',
    min: 0, max: 359, step: 1, unit: '°', digits: 3 },
  { id: 'altitude', label: 'ALT', fieldId: 'mcp.altitude', commandId: 'flightGuidance.altitude.set', groupId: 'flightGuidance.altitude',
    min: 0, max: 50000, step: 100, unit: 'ft', locale: true },
  { id: 'vertical-speed', label: 'V/S', fieldId: 'mcp.verticalSpeed', commandId: 'flightGuidance.verticalSpeed.set',
    groupId: 'flightGuidance.verticalSpeed', min: -7900, max: 6000, step: 100, unit: 'fpm', signed: true, blockedBy: verticalSpeedRules },
  { id: 'course-captain', label: 'CRS CAPT', fieldId: 'mcp.courseCaptain', commandId: 'flightGuidance.course.captain',
    groupId: 'flightGuidance.courseCaptain', min: 0, max: 359, step: 1, unit: '°', digits: 3 },
  { id: 'course-first-officer', label: 'CRS F/O', fieldId: 'mcp.courseFirstOfficer', commandId: 'flightGuidance.course.firstOfficer',
    groupId: 'flightGuidance.courseFirstOfficer', min: 0, max: 359, step: 1, unit: '°', digits: 3 },
]);

const guidanceControls = Object.freeze([
  { title: 'CMD A', ...onOff('flightGuidance.cmdA', 'flightGuidance.cmdA', 'flightGuidance.autopilot1.set') },
  { title: 'CMD B', ...onOff('flightGuidance.cmdB', 'flightGuidance.cmdB', 'flightGuidance.autopilot2.set') },
  { title: 'F/D CAPT', ...onOff('flightGuidance.fdCaptain', 'flightGuidance.fdCaptain', 'flightGuidance.flightDirectorCaptain.set') },
  { title: 'F/D F/O', ...onOff('flightGuidance.fdFirstOfficer', 'flightGuidance.fdFirstOfficer', 'flightGuidance.flightDirectorFirstOfficer.set') },
  { title: 'A/T ARM', ...onOff('flightGuidance.autothrottleArmed', 'flightGuidance.autothrottleArmed', 'flightGuidance.autothrottleArm.set') },
]);

// Mode buttons engage a mode; the lit state is the aircraft's own annunciation.
const modeButtons = Object.freeze([
  ['n1', 'N1'], ['speed', 'SPEED'], ['vnav', 'VNAV'], ['flightLevelChange', 'LVL CHG'], ['headingSelect', 'HDG SEL'],
  ['lnav', 'LNAV'], ['localizer', 'VOR LOC'], ['approach', 'APP'], ['altitudeHold', 'ALT HLD'], ['verticalSpeed', 'V/S'],
].map(([mode, title]) => ({
  title, fieldId: `flightGuidance.mode.${mode}`, groupId: `flightGuidance.mode.${mode}`,
  options: [{ label: title, value: true, ...command(`flightGuidance.${mode}.engage`) }],
})));

const pressButtons = Object.freeze([
  { title: 'SPD INTV', groupId: 'flightGuidance.speedIntervention', options: [{ label: 'PRESS', ...command('flightGuidance.speedIntervention.press') }] },
  { title: 'ALT INTV', groupId: 'flightGuidance.altitudeIntervention', options: [{ label: 'PRESS', ...command('flightGuidance.altitudeIntervention.press') }] },
  { title: 'AP DISC', groupId: 'flightGuidance.cmdA', options: [{ label: 'DISCONNECT', ...command('flightGuidance.autopilot.disconnect') }] },
  { title: 'MASTER CAUTION', groupId: 'warnings.masterCaution', options: [{ label: 'PRESS', ...command('warnings.masterCaution.press') }] },
]);

const efisSides = Object.freeze([
  { id: 'captain', label: 'Captain' },
  { id: 'firstOfficer', label: 'First officer' },
].map(side => Object.freeze({
  ...side,
  baro: { fieldId: `baro.${side.id}.std`, groupId: `${side.id}.baro`, options: [
    { label: 'STD', value: true, ...command(`baro.${side.id}.std`) },
    { label: 'QNH', value: false, actionId: `baro.${side.id}.qnh` }] },
  // The QNH entry follows the unit the altimeter shows; the knob moves one unit per press.
  qnh: {
    hpa: { id: `${side.id}-qnh-hpa`, label: 'QNH', fieldId: `baro.${side.id}.hpa`, commandId: `baro.${side.id}.qnhHpa`,
      groupId: `${side.id}.baro`, min: 948, max: 1084, step: 1, unit: 'hPa',
      blockedBy: [{ fieldId: `baro.${side.id}.unitHpa`, expected: true, reason: 'The baro reference is set to inches.', display: 'IN' }] },
    inHg: { id: `${side.id}-qnh-inhg`, label: 'QNH', fieldId: `baro.${side.id}.inHg`, commandId: `baro.${side.id}.qnhInHg`,
      groupId: `${side.id}.baro`, min: 27.99, max: 32.01, step: 0.01, decimals: 2, unit: 'inHg',
      blockedBy: [{ fieldId: `baro.${side.id}.unitHpa`, expected: false, reason: 'The baro reference is set to hPa.', display: 'HPA' }] },
  },
  controls: [
    { title: 'MODE', ...detents(`navigation.${side.id}.mode`, `navigation.${side.id}.mode`, `navigation.${side.id}.mode`,
      [['approach', 'APP'], ['vor', 'VOR'], ['map', 'MAP'], ['plan', 'PLAN']]) },
    { title: 'RANGE', ...detents(`navigation.${side.id}.range`, `navigation.${side.id}.range`, `navigation.${side.id}.range`,
      ['5', '10', '20', '40', '80', '160', '320', '640'].map(nm => [nm, nm])) },
  ],
})));

const brakeControls = Object.freeze([
  { title: 'AUTO BRAKE', ...detents('controls.autobrake', 'controls.autobrake', 'surfaces.autobrake.set',
    [['rto', 'RTO'], ['off', 'OFF'], ['1', '1'], ['2', '2'], ['3', '3'], ['max', 'MAX']]) },
  { title: 'PARKING BRAKE', ...onOff('controls.parkingBrake', 'controls.parkingBrake', 'surfaces.parkingBrake.set') },
]);

const landingFields = ['Left', 'Right'].flatMap(side => [`lights.landingRetractable${side}`, `lights.landing${side}`]);
// All four landing lights: ON extends and lights the retractables and switches on the fixed lights.
function allLandingLights() {
  const [retLeft, fixedLeft, retRight, fixedRight] = landingFields.map(value);
  if ([retLeft, fixedLeft, retRight, fixedRight].some(current => current === null)) return null;
  if (retLeft === 'on' && retRight === 'on' && fixedLeft && fixedRight) return true;
  if (retLeft === 'retract' && retRight === 'retract' && !fixedLeft && !fixedRight) return false;
  return 'mixed';
}

const exteriorControls = Object.freeze([
  { title: 'ALL LANDING', readValue: allLandingLights, readbackFields: landingFields, groupId: 'lights.landing', options: [
    { label: 'OFF', value: false, ...command('lights.landing.set', false) },
    { label: 'ON', value: true, ...command('lights.landing.set', true) }] },
  ...['Left', 'Right'].map(side => ({ title: `RETRACTABLE ${side.toUpperCase()}`,
    ...actions(`lights.landingRetractable${side}`, [['retract', 'RETRACT'], ['extend', 'EXTEND'], ['on', 'ON']]) })),
  ...['Left', 'Right'].map(side => ({ title: `FIXED ${side.toUpperCase()}`,
    fieldId: `lights.landing${side}`, groupId: `lights.landing${side}`, options: [
      { label: 'OFF', value: false, actionId: `lights.landing${side}.off` },
      { label: 'ON', value: true, actionId: `lights.landing${side}.on` }] })),
  ...['Left', 'Right'].map(side => ({ title: `RWY TURNOFF ${side.toUpperCase()}`,
    ...onOff(`lights.turnoff${side}`, `lights.turnoff${side}`, `lights.turnoff${side}.set`) })),
  { title: 'TAXI', ...onOff('lights.taxi', 'lights.taxi', 'lights.taxi.set') },
  { title: 'POSITION', ...actions('lights.position', [['strobeSteady', 'STROBE & STEADY'], ['off', 'OFF'], ['steady', 'STEADY']]) },
  { title: 'ANTI COLLISION', ...onOff('lights.beacon', 'lights.beacon', 'lights.beacon.set') },
  { title: 'LOGO', ...onOff('lights.logo', 'lights.logo', 'lights.logo.set') },
  { title: 'WING', ...onOff('lights.wing', 'lights.wing', 'lights.wing.set') },
  { title: 'WHEEL WELL', ...onOff('lights.wheelWell', 'lights.wheelWell', 'lights.wheelWell.set') },
]);

const offOn = (fieldId, commandId) => onOff(fieldId, fieldId, commandId, [false, true], ['off', 'on']);
const overheadGroups = Object.freeze([
  { id: 'signs', title: 'Signs', controls: [
    { title: 'NO SMOKING', ...detents('cabin.noSmoking', 'cabin.noSmoking', 'cabin.noSmoking.set', [['off', 'OFF'], ['auto', 'AUTO'], ['on', 'ON']]) },
    { title: 'FASTEN BELTS', ...detents('cabin.seatBelts', 'cabin.seatBelts', 'cabin.seatBelts.set', [['off', 'OFF'], ['auto', 'AUTO'], ['on', 'ON']]) },
  ] },
  { id: 'anti-ice', title: 'Anti-ice', controls: [
    { title: 'WING ANTI-ICE', ...offOn('systems.wingAntiIce', 'systems.wingAntiIce.set') },
    ...[1, 2].map(engine => ({ title: `ENG ${engine} ANTI-ICE`, ...offOn(`systems.engineAntiIce${engine}`, `systems.engineAntiIce${engine}.set`) })),
  ] },
  { id: 'bleed', title: 'Bleed air', controls: [
    { title: 'ENG 1 BLEED', ...offOn('systems.engineBleed1', 'systems.engineBleed1.set') },
    { title: 'APU BLEED', ...offOn('systems.apuBleed', 'systems.apuBleed.set') },
    { title: 'ENG 2 BLEED', ...offOn('systems.engineBleed2', 'systems.engineBleed2.set') },
  ] },
]);

function hasValue(id) {
  return !unavailableFields.value.has(id) && Object.prototype.hasOwnProperty.call(props.values, id);
}

function value(id) {
  return hasValue(id) ? props.values[id] : null;
}

function controlValue(control) {
  if (typeof control.readValue === 'function') return control.readValue();
  return control.fieldId ? value(control.fieldId) : null;
}

function readbackAvailable(control) {
  if (control.readbackFields) return control.readbackFields.every(hasValue);
  return !control.fieldId || hasValue(control.fieldId);
}

const READOUTS = Object.freeze({
  approach: 'APP', retract: 'RETRACT', extend: 'EXTEND', steady: 'STEADY', strobeSteady: 'STROBE & STEADY', mixed: 'MIXED',
});

function displayText(current) {
  if (current === null || current === undefined) return '--';
  if (typeof current === 'boolean') return current ? 'ON' : 'OFF';
  if (typeof current === 'number') return Number.isFinite(current) ? String(Math.round(current)) : '--';
  return READOUTS[current] || String(current).toUpperCase();
}

function controlText(control) {
  return displayText(controlValue(control));
}

function optionSupported(option) {
  return option.commandId ? props.isCommandSupported(option.commandId) : props.actionCapabilities[option.actionId] === true;
}

function groupPending(groupId) {
  return props.isActionPending(groupId) === true;
}

function optionDisabled(control, option) {
  return props.sourceStatus !== 'connected' || !readbackAvailable(control) || !optionSupported(option) || groupPending(control.groupId);
}

const SOURCE_NOTICE = 'Cockpit controls need the Zibo 737-800X loaded in X-Plane 12.';

function optionDisabledReason(control, option) {
  if (!optionDisabled(control, option)) return '';
  if (groupPending(control.groupId)) return 'Command in progress.';
  if (props.sourceStatus === 'disabled') return SOURCE_NOTICE;
  if (props.sourceStatus !== 'connected') return 'Waiting for live aircraft data.';
  if (!readbackAvailable(control)) return 'Waiting for aircraft data.';
  return 'This control is unavailable for the loaded aircraft.';
}

function controlStatusId(control) {
  return `zibo-status-${(control.title || control.groupId).replace(/[^A-Za-z0-9_-]+/g, '-')}`;
}

function controlStatus(control) {
  if (groupPending(control.groupId)) return 'Command in progress.';
  if (props.sourceStatus !== 'connected') return '';
  if (!readbackAvailable(control)) return 'Waiting for aircraft data.';
  if (!control.options.some(optionSupported)) return 'Unavailable for the loaded aircraft.';
  return '';
}

function selected(control, option) {
  return Object.prototype.hasOwnProperty.call(option, 'value') && controlValue(control) === option.value;
}

function request(control, option) {
  if (optionDisabled(control, option)) return false;
  return option.commandId
    ? props.requestCommand(option.commandId, control.groupId, option.input || {})
    : props.requestAction(option.actionId, control.groupId);
}

function optionClass(active) {
  return active
    ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-100 shadow-sm'
    : 'border-surface-300 bg-surface-100 text-gray-300 hover:border-surface-400 hover:bg-surface-200';
}

function gridColumns(count) {
  return ({ 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 6: 'grid-cols-3 sm:grid-cols-6', 8: 'grid-cols-4' })[count]
    || 'grid-cols-3 sm:grid-cols-5';
}

function ruleMet(rule) {
  const current = value(rule.fieldId);
  return typeof rule.test === 'function' ? rule.test(current) : current === rule.expected;
}

// The first window rule that is not met, or unknown, blocks the entry.
function blockingRule(control) {
  return (control.blockedBy || []).find(rule => !ruleMet(rule)) || null;
}

function blockedReason(control) {
  const rule = blockingRule(control);
  if (!rule) return '';
  return value(rule.fieldId) === null ? 'Waiting for aircraft data.' : rule.reason;
}

function formatted(control, current) {
  return control.decimals ? current.toFixed(control.decimals) : current;
}

function numericDraft(control) {
  const key = mcpDraftKey(control, control.id);
  if (Object.prototype.hasOwnProperty.call(numericDrafts.value, key)) return numericDrafts.value[key];
  if (blockingRule(control)) return '';
  const current = value(control.fieldId);
  return typeof current === 'number' && Number.isFinite(current) ? formatted(control, current) : '';
}

function updateNumericDraft(control, event) {
  numericDrafts.value = { ...numericDrafts.value, [mcpDraftKey(control, control.id)]: event.target.value };
}

function numericDisabled(control) {
  return props.sourceStatus !== 'connected' || !hasValue(control.fieldId)
    || Boolean(blockedReason(control))
    || !props.isCommandSupported(control.commandId) || groupPending(control.groupId);
}

function numericStatus(control) {
  if (groupPending(control.groupId)) return 'Command in progress.';
  if (props.sourceStatus === 'connected' && blockedReason(control)) return blockedReason(control);
  const bound = limit => (control.decimals ? limit.toFixed(control.decimals) : limit.toLocaleString('en-US'));
  return `${bound(control.min)} to ${bound(control.max)} ${control.unit}`;
}

function submitNumeric(control) {
  if (parseMcpDraftNumber(numericDraft(control), control) === null) return false;
  const sent = submitMcpDraft({
    config: control, disabled: numericDisabled(control), groupId: control.groupId,
    rawValue: numericDraft(control), requestAction: props.requestAction, requestCommand: props.requestCommand,
  });
  if (sent !== false) {
    const next = { ...numericDrafts.value };
    delete next[mcpDraftKey(control, control.id)];
    numericDrafts.value = next;
  }
  return sent;
}

function targetText(control) {
  const rule = blockingRule(control);
  if (rule) return value(rule.fieldId) === null ? '--' : rule.display;
  const current = value(control.fieldId);
  if (typeof current !== 'number' || !Number.isFinite(current)) return '--';
  const rounded = Math.round(current);
  if (control.signed) return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')}`;
  if (control.locale) return rounded.toLocaleString('en-US');
  if (control.digits) return String(rounded).padStart(control.digits, '0');
  return String(rounded);
}

// The altimeter shows one unit at a time; until the unit is known the entry
// stays on inches and reports the missing readback.
function qnhControl(side) {
  return value(`baro.${side.id}.unitHpa`) === true ? side.qnh.hpa : side.qnh.inHg;
}

function baroText(side) {
  const std = value(side.baro.fieldId);
  if (std === true) return 'STD';
  const unitHpa = value(`baro.${side.id}.unitHpa`);
  const hpa = value(`baro.${side.id}.hpa`), inHg = value(`baro.${side.id}.inHg`);
  if (std !== false || typeof unitHpa !== 'boolean') return '--';
  if (unitHpa) return typeof hpa === 'number' ? `${Math.round(hpa)} hPa` : '--';
  return typeof inHg === 'number' ? `${inHg.toFixed(2)} inHg` : '--';
}
</script>

<template>
  <div class="min-w-0 space-y-5 p-3 sm:p-4" data-aircraft-template="zibo-737-800">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h3 class="text-base font-semibold text-gray-100">Zibo Boeing 737-800X</h3>
      </div>
      <span class="text-[10px] uppercase tracking-widest text-gray-500">{{ sourceStatus }}</span>
    </div>
    <p v-if="sourceStatus === 'disabled'" class="text-xs text-amber-300" role="status">{{ SOURCE_NOTICE }}</p>

    <AircraftSectionRibbon
      :sections="pageSections"
      section-id-prefix="zibo-"
      aircraft-label="Zibo Boeing 737-800X"
      :memory-key="profileKey || 'bundled/xplane/zibo-737-800'"
    />

    <slot name="presets" />

    <section id="zibo-mcp" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Mode Control Panel</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <form
          v-for="control in targetControls"
          :key="control.id"
          class="rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-aircraft-control-group="control.groupId"
          @submit.prevent="submitNumeric(control)"
        >
          <div class="flex items-center justify-between gap-2">
            <label class="text-[9px] font-semibold uppercase tracking-widest text-gray-500" :for="`zibo-target-${control.id}`">{{ control.label }}</label>
            <span class="flex items-center gap-1.5 font-mono text-sm font-semibold text-cyan-100">
              {{ targetText(control) }} <span v-if="!blockingRule(control)" class="text-[9px] text-gray-500">{{ control.unit }}</span>
            </span>
          </div>
          <div class="mt-2 flex gap-1.5">
            <input
              :id="`zibo-target-${control.id}`"
              class="min-h-11 min-w-0 flex-1 rounded border border-surface-300 bg-surface-100 px-2 font-mono text-sm text-gray-100 outline-none focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
              type="number"
              :value="numericDraft(control)"
              :min="control.min"
              :max="control.max"
              :step="control.step"
              :aria-label="`${control.label} target`"
              :disabled="numericDisabled(control)"
              :data-aircraft-command="control.commandId"
              @input="updateNumericDraft(control, $event)"
            >
            <button
              type="submit"
              class="min-h-11 rounded border border-cyan-500/45 bg-cyan-500/10 px-3 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="numericDisabled(control)"
            >SET</button>
          </div>
          <p class="mt-1.5 text-[9px] text-gray-500">{{ numericStatus(control) }}</p>
        </form>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        <div
          v-for="control in guidanceControls"
          :key="control.groupId"
          class="rounded-lg border border-surface-200 bg-surface-50 p-2.5"
          :data-aircraft-control-group="control.groupId"
        >
          <div class="mb-2 flex items-center justify-between gap-2 text-[9px] font-semibold">
            <span class="text-gray-300">{{ control.title }}</span>
            <span class="text-gray-500">{{ controlText(control) }}</span>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="option in control.options"
              :key="option.label"
              type="button"
              class="min-h-11 rounded border px-1.5 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              :class="optionClass(selected(control, option))"
              :data-aircraft-command="option.commandId"
              :aria-pressed="selected(control, option)"
              :aria-label="`${control.title} ${option.label}`"
              :aria-describedby="controlStatus(control) ? controlStatusId(control) : undefined"
              :title="optionDisabledReason(control, option) || undefined"
              :disabled="optionDisabled(control, option)"
              @click="request(control, option)"
            >{{ option.label }}</button>
          </div>
          <p v-if="controlStatus(control)" :id="controlStatusId(control)" class="mt-1.5 text-[9px] text-gray-500">{{ controlStatus(control) }}</p>
        </div>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-5" data-zibo-mode-buttons>
        <button
          v-for="control in modeButtons"
          :key="control.groupId"
          type="button"
          class="min-h-11 rounded-lg border px-1.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          :class="optionClass(selected(control, control.options[0]))"
          :data-aircraft-control-group="control.groupId"
          :data-aircraft-command="control.options[0].commandId"
          :aria-pressed="selected(control, control.options[0])"
          :title="optionDisabledReason(control, control.options[0]) || undefined"
          :disabled="optionDisabled(control, control.options[0])"
          @click="request(control, control.options[0])"
        >{{ control.title }}</button>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-2 xl:grid-cols-4">
        <button
          v-for="control in pressButtons"
          :key="control.title"
          type="button"
          class="min-h-11 rounded-lg border px-2 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          :class="control.title === 'MASTER CAUTION' ? 'border-amber-500/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : optionClass(false)"
          :data-aircraft-command="control.options[0].commandId"
          :title="optionDisabledReason(control, control.options[0]) || undefined"
          :disabled="optionDisabled(control, control.options[0])"
          @click="request(control, control.options[0])"
        >{{ control.title }}</button>
      </div>
    </section>

    <section id="zibo-efis" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">EFIS and Altimeters</div>
      <div class="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <fieldset
          v-for="side in efisSides"
          :key="side.id"
          class="min-w-0 space-y-2 rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-zibo-efis="side.id"
        >
          <legend class="px-1 text-[10px] font-semibold uppercase tracking-widest text-gray-400">{{ side.label }}</legend>
          <div class="flex items-center justify-between gap-2 text-[9px] font-semibold">
            <span class="text-gray-300">BARO</span>
            <span class="font-mono text-gray-100">{{ baroText(side) }}</span>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="option in side.baro.options"
              :key="option.label"
              type="button"
              class="min-h-11 rounded border px-1.5 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              :class="optionClass(selected(side.baro, option))"
              :data-aircraft-command="option.commandId"
              :data-aircraft-action="option.actionId"
              :aria-pressed="selected(side.baro, option)"
              :aria-label="`${side.label} ${option.label}`"
              :title="optionDisabledReason(side.baro, option) || undefined"
              :disabled="optionDisabled(side.baro, option)"
              @click="request(side.baro, option)"
            >{{ option.label }}</button>
          </div>
          <form class="flex gap-1.5" @submit.prevent="submitNumeric(qnhControl(side))">
            <input
              class="min-h-11 min-w-0 flex-1 rounded border border-surface-300 bg-surface-100 px-2 font-mono text-sm text-gray-100 outline-none focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
              type="number"
              :value="numericDraft(qnhControl(side))"
              :min="qnhControl(side).min"
              :max="qnhControl(side).max"
              :step="qnhControl(side).step"
              :aria-label="`${side.label} QNH in ${qnhControl(side).unit}`"
              :disabled="numericDisabled(qnhControl(side))"
              :data-aircraft-command="qnhControl(side).commandId"
              @input="updateNumericDraft(qnhControl(side), $event)"
            >
            <button
              type="submit"
              class="min-h-11 rounded border border-cyan-500/45 bg-cyan-500/10 px-3 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="numericDisabled(qnhControl(side))"
            >SET {{ qnhControl(side).unit }}</button>
          </form>
          <p class="text-[9px] text-gray-500">{{ numericStatus(qnhControl(side)) }}</p>
          <div v-for="control in side.controls" :key="control.groupId" :data-aircraft-control-group="control.groupId">
            <div class="mb-1 flex items-center justify-between gap-2 text-[9px] font-semibold">
              <span class="text-gray-300">{{ control.title }}</span>
              <span class="text-gray-500">{{ controlText(control) }}</span>
            </div>
            <div class="grid gap-1.5" :class="gridColumns(control.options.length)">
              <button
                v-for="option in control.options"
                :key="option.label"
                type="button"
                class="min-h-11 rounded border px-1 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                :class="optionClass(selected(control, option))"
                :data-aircraft-command="option.commandId"
                :aria-pressed="selected(control, option)"
                :aria-label="`${side.label} ${control.title} ${option.label}`"
                :title="optionDisabledReason(control, option) || undefined"
                :disabled="optionDisabled(control, option)"
                @click="request(control, option)"
              >{{ option.label }}</button>
            </div>
          </div>
        </fieldset>
      </div>
    </section>

    <section
      v-for="group in [
        { id: 'zibo-brakes', kicker: 'Brakes', controls: brakeControls },
        { id: 'zibo-exterior', kicker: 'Exterior Lights', controls: exteriorControls },
      ]"
      :id="group.id"
      :key="group.id"
      class="aircraft-mobile-navigable-section scroll-mt-20"
      tabindex="-1"
    >
      <div class="dashboard-section-kicker">{{ group.kicker }}</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <div
          v-for="control in group.controls"
          :key="control.groupId"
          class="rounded-lg border border-surface-200 bg-surface-50 p-2.5"
          :data-aircraft-control-group="control.groupId"
        >
          <div class="mb-2 flex items-center justify-between gap-2 text-[9px] font-semibold">
            <span class="text-gray-300">{{ control.title }}</span>
            <span class="text-gray-500">{{ controlText(control) }}</span>
          </div>
          <div class="grid gap-1.5" :class="gridColumns(control.options.length)">
            <button
              v-for="option in control.options"
              :key="option.label"
              type="button"
              class="min-h-11 rounded border px-1 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              :class="optionClass(selected(control, option))"
              :data-aircraft-command="option.commandId"
              :data-aircraft-action="option.actionId"
              :aria-pressed="selected(control, option)"
              :aria-label="`${control.title} ${option.label}`"
              :aria-describedby="controlStatus(control) ? controlStatusId(control) : undefined"
              :title="optionDisabledReason(control, option) || undefined"
              :disabled="optionDisabled(control, option)"
              @click="request(control, option)"
            >{{ option.label }}</button>
          </div>
          <p v-if="controlStatus(control)" :id="controlStatusId(control)" class="mt-1.5 text-[9px] text-gray-500">{{ controlStatus(control) }}</p>
        </div>
      </div>
    </section>

    <section id="zibo-overhead" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Overhead Panel</div>
      <div class="space-y-3">
        <div v-for="group in overheadGroups" :key="group.id" :data-zibo-overhead="group.id">
          <div class="mb-1.5 text-[10px] font-semibold text-gray-400">{{ group.title }}</div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <div
              v-for="control in group.controls"
              :key="control.groupId"
              class="rounded-lg border border-surface-200 bg-surface-50 p-2.5"
              :data-aircraft-control-group="control.groupId"
            >
              <div class="mb-2 flex items-center justify-between gap-2 text-[9px] font-semibold">
                <span class="text-gray-300">{{ control.title }}</span>
                <span class="text-gray-500">{{ controlText(control) }}</span>
              </div>
              <div class="grid gap-1.5" :class="gridColumns(control.options.length)">
                <button
                  v-for="option in control.options"
                  :key="option.label"
                  type="button"
                  class="min-h-11 rounded border px-1 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                  :class="optionClass(selected(control, option))"
                  :data-aircraft-command="option.commandId"
                  :aria-pressed="selected(control, option)"
                  :aria-label="`${control.title} ${option.label}`"
                  :aria-describedby="controlStatus(control) ? controlStatusId(control) : undefined"
                  :title="optionDisabledReason(control, option) || undefined"
                  :disabled="optionDisabled(control, option)"
                  @click="request(control, option)"
                >{{ option.label }}</button>
              </div>
              <p v-if="controlStatus(control)" :id="controlStatusId(control)" class="mt-1.5 text-[9px] text-gray-500">{{ controlStatus(control) }}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
