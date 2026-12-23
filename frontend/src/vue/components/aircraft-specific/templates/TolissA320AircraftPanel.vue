<script setup>
import { computed, ref, watch } from 'vue';
import { mcpDraftKey, parseMcpDraftNumber, submitMcpDraft } from '../mcp-input.js';
import AircraftSectionRibbon from '../AircraftSectionRibbon.vue';

// ToLiss A320 family on X-Plane 12. Every control below runs the same catalogue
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
  Object.freeze({ id: 'fcu', label: 'FCU', title: 'Flight Control Unit' }),
  Object.freeze({ id: 'efis', label: 'EFIS', title: 'EFIS and Altimeters' }),
  Object.freeze({ id: 'configuration', label: 'Config', title: 'Flight Configuration' }),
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

// Window modes the integration refuses to set; the page says why instead of
// showing a knots or fpm value the window is not displaying.
const knotsOnly = [{ fieldId: 'fcu.speedIsMach', expected: false, reason: 'The FCU speed window shows Mach.', display: 'MACH' }];
const hdgVsOnly = display => [{ fieldId: 'fcu.trackMode', expected: false, reason: 'The FCU is in TRK-FPA.', display }];

const targetControls = Object.freeze([
  { id: 'speed', label: 'SPD', fieldId: 'fcu.speedKts', dashedFieldId: 'fcu.speedDashed', managedFieldId: 'fcu.speedManaged',
    commandId: 'flightGuidance.speed.set', groupId: 'flightGuidance.speed', min: 100, max: 399, step: 1, unit: 'kt', blockedBy: knotsOnly },
  { id: 'heading', label: 'HDG', fieldId: 'fcu.headingDeg', dashedFieldId: 'fcu.headingDashed', managedFieldId: 'fcu.headingManaged',
    commandId: 'flightGuidance.heading.set', groupId: 'flightGuidance.heading', min: 0, max: 359, step: 1, unit: '°', digits: 3,
    blockedBy: hdgVsOnly('TRK') },
  { id: 'altitude', label: 'ALT', fieldId: 'fcu.altitudeFt', managedFieldId: 'fcu.altitudeManaged',
    commandId: 'flightGuidance.altitude.set', groupId: 'flightGuidance.altitude', min: 100, max: 49000, step: 100, unit: 'ft', locale: true },
  { id: 'vertical-speed', label: 'V/S', fieldId: 'fcu.verticalSpeedFpm', dashedFieldId: 'fcu.verticalSpeedDashed',
    commandId: 'flightGuidance.verticalSpeed.set', groupId: 'flightGuidance.verticalSpeed', min: -6000, max: 6000, step: 100, unit: 'fpm', signed: true,
    blockedBy: hdgVsOnly('FPA') },
]);

// Knob push and pull. The aircraft confirms the heading push; the others are
// accepted presses whose result shows in the FCU windows.
const knobControls = Object.freeze([
  { id: 'speed', title: 'SPD KNOB', groupId: 'flightGuidance.speedMode', options: [
    { label: 'PULL', ...command('flightGuidance.speedMode.set', 'selected') },
    { label: 'PUSH', ...command('flightGuidance.speedMode.set', 'managed') }] },
  { id: 'heading', title: 'HDG KNOB', groupId: 'flightGuidance.headingMode', options: [
    { label: 'PULL', ...command('flightGuidance.headingMode.set', 'selected') },
    { label: 'PUSH', ...command('flightGuidance.headingMode.set', 'managed') }] },
  { id: 'altitude', title: 'ALT KNOB', groupId: 'flightGuidance.altitudeMode', options: [
    { label: 'PULL', ...command('flightGuidance.altitudeMode.set', 'selected') },
    { label: 'PUSH', ...command('flightGuidance.altitudeMode.set', 'managed') }] },
  { id: 'vertical-speed', title: 'V/S KNOB', groupId: 'flightGuidance.verticalSelector', options: [
    { label: 'PULL', ...command('flightGuidance.verticalSelector.pull') },
    { label: 'PUSH', ...command('flightGuidance.verticalSelector.push') }] },
]);

const guidanceControls = Object.freeze([
  { title: 'AP 1', ...onOff('flightGuidance.ap1', 'flightGuidance.ap1', 'flightGuidance.autopilot1.set') },
  { title: 'AP 2', ...onOff('flightGuidance.ap2', 'flightGuidance.ap2', 'flightGuidance.autopilot2.set') },
  { title: 'FD CAPT', ...onOff('flightGuidance.fd1', 'flightGuidance.fd1', 'flightGuidance.flightDirectorCaptain.set') },
  { title: 'FD F/O', ...onOff('flightGuidance.fd2', 'flightGuidance.fd2', 'flightGuidance.flightDirectorFirstOfficer.set') },
  { title: 'HDG-V/S / TRK-FPA', fieldId: 'fcu.trackMode', groupId: 'flightGuidance.headingReference',
    readout: { false: 'HDG V/S', true: 'TRK FPA' }, options: [
    { label: 'HDG V/S', value: false, ...command('flightGuidance.headingReference.set', 'hdg') },
    { label: 'TRK FPA', value: true, ...command('flightGuidance.headingReference.set', 'trk') }] },
]);

const glareshieldButtons = Object.freeze([
  { title: 'A/THR', groupId: 'flightGuidance.autothrust', options: [{ label: 'PRESS', ...command('flightGuidance.autothrust.toggle') }] },
  { title: 'AP DISC', groupId: 'flightGuidance.ap1', options: [{ label: 'DISCONNECT', ...command('flightGuidance.autopilot.disconnect') }] },
  { title: 'MASTER WARN', groupId: 'warnings.masterWarning', options: [{ label: 'PRESS', ...command('warnings.masterWarning.press') }] },
  { title: 'MASTER CAUT', groupId: 'warnings.masterCaution', options: [{ label: 'PRESS', ...command('warnings.masterCaution.press') }] },
  { title: 'ECAM CLR', groupId: 'warnings.ecamClear', options: [{ label: 'PRESS', ...command('warnings.ecamClear.press') }] },
]);

const efisSides = Object.freeze([
  { id: 'captain', label: 'Captain' },
  { id: 'firstOfficer', label: 'First officer' },
].map(side => Object.freeze({
  ...side,
  baro: { fieldId: `baro.${side.id}.std`, groupId: `${side.id}.baro`, options: [
    { label: 'STD', value: true, ...command(`baro.${side.id}.std`) },
    { label: 'QNH', value: false, actionId: `baro.${side.id}.qnh` }] },
  qnh: { id: `${side.id}-qnh`, label: 'QNH', fieldId: `baro.${side.id}.hpa`, commandId: `baro.${side.id}.qnhHpa`,
    groupId: `${side.id}.baro`, min: 948, max: 1084, step: 1, unit: 'hPa' },
  controls: [
    { title: 'ND MODE', ...detents(`navigation.${side.id}.mode`, `navigation.${side.id}.mode`, `navigation.${side.id}.mode`,
      [['ils', 'LS'], ['vor', 'VOR'], ['nav', 'NAV'], ['arc', 'ARC'], ['plan', 'PLAN']]) },
    { title: 'ND RANGE', ...detents(`navigation.${side.id}.range`, `navigation.${side.id}.range`, `navigation.${side.id}.range`,
      ['10', '20', '40', '80', '160', '320'].map(nm => [nm, nm])) },
    { title: 'LS', ...onOff(`navigation.${side.id}.ls`, `navigation.${side.id}.ls`, `navigation.${side.id}.ls`) },
  ],
})));

const autobrakeLevels = Object.freeze([['low', 'LO'], ['medium', 'MED'], ['max', 'MAX']]);
const configurationControls = Object.freeze([
  { title: 'GEAR', fieldId: 'controls.gearHandleDown', groupId: 'controls.gear', readout: { false: 'UP', true: 'DOWN' }, options: [
    { label: 'UP', value: false, ...command('surfaces.gear.set', 'up') },
    { label: 'DOWN', value: true, ...command('surfaces.gear.set', 'down') }] },
  { title: 'FLAPS', ...detents('controls.flaps', 'controls.flaps', 'surfaces.flaps.set',
    [['up', '0'], ['1', '1'], ['2', '2'], ['3', '3'], ['full', 'FULL']]) },
  { title: 'SPEED BRAKE', fieldId: 'controls.speedbrake', groupId: 'controls.speedbrake', options: [
    { label: 'RET', value: 'retracted', ...command('surfaces.spoilersArmed.set', false) },
    { label: 'ARM', value: 'armed', ...command('surfaces.spoilersArmed.set', true) }] },
  { title: 'AUTO BRK', readValue: autobrakeMode, readbackFields: autobrakeLevels.map(([level]) => `controls.autobrake.${level}`),
    groupId: 'controls.autobrake', options: [
      { label: 'OFF', value: 'off', ...command('surfaces.autobrake.set', 'off') },
      ...autobrakeLevels.map(([level, label]) => ({ label, value: level, ...command('surfaces.autobrake.set', level) }))] },
  { title: 'PARK BRK', fieldId: 'controls.parkingBrake', groupId: 'controls.parkingBrake', options: [
    { label: 'OFF', value: false, ...command('surfaces.parkingBrake.set', false) },
    { label: 'ON', value: true, ...command('surfaces.parkingBrake.set', true) }] },
]);

const landingLight = side => ({
  title: `LAND ${side === 'Left' ? 'L' : 'R'}`, fieldId: `lights.landing${side}`, groupId: `lights.landing${side}`,
  options: [['retract', 'RETRACT'], ['off', 'OFF'], ['on', 'ON']]
    .map(([value, label]) => ({ label, value, actionId: `lights.landing${side}.${value}` })),
});
const exteriorControls = Object.freeze([
  { title: 'STROBE', ...detents('lights.strobe', 'lights.strobe', 'lights.strobeMode.set', [['off', 'OFF'], ['auto', 'AUTO'], ['on', 'ON']]) },
  { title: 'BEACON', ...onOff('lights.beacon', 'lights.beacon', 'lights.beacon.set') },
  { title: 'WING', ...onOff('lights.wing', 'lights.wing', 'lights.wing.set') },
  { title: 'NAV & LOGO', detailFieldId: 'lights.navLogo', ...onOff('lights.navLogoOn', 'lights.navLogo', 'lights.nav.set') },
  { title: 'RWY TURN OFF', ...onOff('lights.runwayTurnoff', 'lights.runwayTurnoff', 'lights.runwayTurnoff.set') },
  landingLight('Left'),
  landingLight('Right'),
  { title: 'NOSE', ...detents('lights.nose', 'lights.nose', 'lights.noseMode.set', [['off', 'OFF'], ['taxi', 'TAXI'], ['takeoff', 'T.O']]) },
]);

const offOnEnum = (fieldId, commandId) => onOff(fieldId, fieldId, commandId, ['off', 'on'], [false, true]);
const overheadGroups = Object.freeze([
  { id: 'apu', title: 'APU', controls: [
    { title: 'APU MASTER', ...onOff('systems.apuMaster', 'systems.apuMaster', 'systems.apuMaster.set') },
    { title: 'APU START', fieldId: 'systems.apuStart', groupId: 'systems.apuStart', options: [
      { label: 'START', value: true, actionId: 'systems.apuStart.start' }] },
  ] },
  { id: 'air', title: 'Air conditioning and bleed', controls: [
    { title: 'APU BLEED', ...onOff('systems.apuBleed', 'systems.apuBleed', 'systems.apuBleed.set', [false, true], ['off', 'on']) },
    ...[1, 2].map(engine => ({ title: `ENG ${engine} BLEED`,
      ...detents(`systems.engineBleed${engine}`, `systems.engineBleed${engine}`, `systems.engineBleed${engine}.set`, [['off', 'OFF'], ['on', 'ON']]) })),
    ...[1, 2].map(pack => ({ title: `PACK ${pack}`,
      ...onOff(`systems.pack${pack}`, `systems.pack${pack}`, `systems.pack${pack}.set`, [false, true], ['off', 'on']) })),
    { title: 'RAM AIR', ...offOnEnum('systems.ramAir', 'systems.ramAir.set') },
  ] },
  { id: 'anti-ice', title: 'Anti-ice and probes', controls: [
    { title: 'WING A-ICE', ...onOff('systems.wingAntiIce', 'systems.wingAntiIce', 'systems.wingAntiIce.set', [false, true], ['off', 'on']) },
    ...[1, 2].map(engine => ({ title: `ENG ${engine} A-ICE`,
      ...onOff(`systems.engineAntiIce${engine}`, `systems.engineAntiIce${engine}`, `systems.engineAntiIce${engine}.set`, [false, true], ['off', 'on']) })),
    { title: 'PROBE/WINDOW HEAT', ...detents('systems.probeHeat', 'systems.probeHeat', 'systems.probeHeat.set', [['auto', 'AUTO'], ['on', 'ON']]) },
    { title: 'BRAKE FAN', ...offOnEnum('systems.brakeFan', 'systems.brakeFan.set') },
  ] },
  { id: 'signs', title: 'Signs and wipers', controls: [
    { title: 'SEAT BELTS', ...detents('cabin.seatBelts', 'cabin.seatBelts', 'cabin.seatBelts.set', [['off', 'OFF'], ['on', 'ON']]) },
    { title: 'NO SMOKING', ...detents('cabin.noSmoking', 'cabin.noSmoking', 'cabin.noSmoking.set', [['off', 'OFF'], ['auto', 'AUTO'], ['on', 'ON']]) },
    { title: 'EMER EXIT LT', ...detents('cabin.emergencyExit', 'cabin.emergencyExit', 'cabin.emergencyExit.set', [['off', 'OFF'], ['arm', 'ARM'], ['on', 'ON']]) },
    ...[['captain', 'Captain', 'visibility.wiperCaptain'], ['firstOfficer', 'F/O', 'visibility.wiperFirstOfficer']].map(([side, label, fieldId]) => ({
      title: `WIPER ${label.toUpperCase()}`, ...detents(fieldId, fieldId, `visibility.${side}.wiper`, [['off', 'OFF'], ['slow', 'SLOW'], ['fast', 'FAST']]) })),
  ] },
  // Panel and glareshield dimmers are in the lighting presets. The dome switch
  // also follows the flood and all-cockpit presets; this sets an exact position.
  { id: 'lighting', title: 'Cockpit lighting', controls: [
    { title: 'DOME', fieldId: 'lighting.dome', groupId: 'lighting.dome', readout: { bright: 'BRT' },
      options: [['off', 'OFF'], ['dim', 'DIM'], ['bright', 'BRT']].map(([value, label]) => ({ label, value, actionId: `lighting.dome.${value}` })) },
  ] },
]);

function hasValue(id) {
  return !unavailableFields.value.has(id) && Object.prototype.hasOwnProperty.call(props.values, id);
}

function value(id) {
  return hasValue(id) ? props.values[id] : null;
}

function autobrakeMode() {
  const levels = autobrakeLevels.map(([level]) => value(`controls.autobrake.${level}`));
  if (levels.some(level => typeof level !== 'boolean')) return null;
  const armed = autobrakeLevels.filter((_, index) => levels[index]);
  return armed.length === 0 ? 'off' : (armed.length === 1 ? armed[0][0] : null);
}

function controlValue(control) {
  if (typeof control.readValue === 'function') return control.readValue();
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
  return ({ system1: 'SYS 1', system2: 'SYS 2', retracted: 'RET', takeoff: 'T.O', medium: 'MED', low: 'LO' })[current]
    || String(current).toUpperCase();
}

function controlText(control) {
  const current = control.detailFieldId ? value(control.detailFieldId) : controlValue(control);
  return control.readout?.[String(current)] ?? displayText(current);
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

const IDENTITY_NOTICE = 'Cockpit controls need a ToLiss A319, A320 or A321 with a matching aircraft file and ICAO code.';

function optionDisabledReason(control, option) {
  if (!optionDisabled(control, option)) return '';
  if (groupPending(control.groupId)) return 'Command in progress.';
  if (props.sourceStatus === 'disabled') return IDENTITY_NOTICE;
  if (props.sourceStatus !== 'connected') return 'Waiting for live aircraft data.';
  if (!readbackAvailable(control)) return 'Waiting for aircraft data.';
  return 'This control is unavailable for the loaded aircraft.';
}

function controlStatusId(control) {
  return `toliss-status-${(control.title || control.groupId).replace(/[^A-Za-z0-9_-]+/g, '-')}`;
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
  return ({ 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-3 sm:grid-cols-5' })[count]
    || 'grid-cols-3 sm:grid-cols-6';
}

// The first window-mode rule that is not met, or unknown, blocks the entry.
function blockingRule(control) {
  return (control.blockedBy || []).find(rule => value(rule.fieldId) !== rule.expected) || null;
}

function blockedReason(control) {
  const rule = blockingRule(control);
  if (!rule) return '';
  return value(rule.fieldId) === null ? 'Waiting for aircraft data.' : rule.reason;
}

function numericDraft(control) {
  const key = mcpDraftKey(control, control.id);
  if (Object.prototype.hasOwnProperty.call(numericDrafts.value, key)) return numericDrafts.value[key];
  if (blockingRule(control)) return '';
  const current = value(control.fieldId);
  return typeof current === 'number' && Number.isFinite(current) ? current : '';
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
  return `${control.min.toLocaleString('en-US')} to ${control.max.toLocaleString('en-US')} ${control.unit}`;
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
  if (control.dashedFieldId && value(control.dashedFieldId) === true) return control.digits ? '---' : '-----';
  const current = value(control.fieldId);
  if (typeof current !== 'number' || !Number.isFinite(current)) return '--';
  const rounded = Math.round(current);
  if (control.signed) return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')}`;
  if (control.locale) return rounded.toLocaleString('en-US');
  if (control.digits) return String(rounded).padStart(control.digits, '0');
  return String(rounded);
}

function baroText(side) {
  const std = value(side.baro.fieldId);
  if (std === true) return 'STD';
  const hpa = value(`baro.${side.id}.hpa`), inHg = value(`baro.${side.id}.inHg`);
  if (std !== false || typeof hpa !== 'number' || typeof inHg !== 'number') return '--';
  return `${Math.round(hpa)} hPa · ${inHg.toFixed(2)} inHg`;
}
</script>

<template>
  <div class="min-w-0 space-y-5 p-3 sm:p-4" data-aircraft-template="toliss-a320-family">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h3 class="text-base font-semibold text-gray-100">ToLiss Airbus A320 family</h3>
      </div>
      <span class="text-[10px] uppercase tracking-widest text-gray-500">{{ sourceStatus }}</span>
    </div>
    <p v-if="sourceStatus === 'disabled'" class="text-xs text-amber-300" role="status">{{ IDENTITY_NOTICE }}</p>

    <AircraftSectionRibbon
      :sections="pageSections"
      section-id-prefix="toliss-"
      aircraft-label="ToLiss Airbus A320 family"
      :memory-key="profileKey || 'bundled/xplane/toliss-a320-family'"
    />

    <slot name="presets" />

    <section id="toliss-fcu" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Flight Control Unit</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <form
          v-for="control in targetControls"
          :key="control.id"
          class="rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-aircraft-control-group="control.groupId"
          @submit.prevent="submitNumeric(control)"
        >
          <div class="flex items-center justify-between gap-2">
            <label class="text-[9px] font-semibold uppercase tracking-widest text-gray-500" :for="`toliss-target-${control.id}`">{{ control.label }}</label>
            <span class="flex items-center gap-1.5 font-mono text-sm font-semibold text-cyan-100">
              {{ targetText(control) }} <span v-if="!blockingRule(control)" class="text-[9px] text-gray-500">{{ control.unit }}</span>
              <span
                v-if="control.managedFieldId && value(control.managedFieldId) === true"
                class="rounded-full border border-emerald-500/50 bg-emerald-500/15 px-1.5 text-[8px] font-semibold text-emerald-300"
              >MANAGED</span>
            </span>
          </div>
          <div class="mt-2 flex gap-1.5">
            <input
              :id="`toliss-target-${control.id}`"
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

      <div class="mt-2 grid grid-cols-2 gap-2 xl:grid-cols-4">
        <div
          v-for="control in knobControls"
          :key="control.id"
          class="rounded-lg border border-surface-200 bg-surface-50 p-2.5"
          :data-aircraft-control-group="control.groupId"
        >
          <div class="mb-2 text-[9px] font-semibold text-gray-300">{{ control.title }}</div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="option in control.options"
              :key="option.label"
              type="button"
              class="min-h-11 rounded border px-1.5 text-[9px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              :class="optionClass(false)"
              :data-aircraft-command="option.commandId"
              :title="optionDisabledReason(control, option) || undefined"
              :disabled="optionDisabled(control, option)"
              @click="request(control, option)"
            >{{ option.label }}</button>
          </div>
        </div>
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
              :aria-describedby="controlStatus(control) ? controlStatusId(control) : undefined"
              :title="optionDisabledReason(control, option) || undefined"
              :disabled="optionDisabled(control, option)"
              @click="request(control, option)"
            >{{ option.label }}</button>
          </div>
          <p v-if="controlStatus(control)" :id="controlStatusId(control)" class="mt-1.5 text-[9px] text-gray-500">{{ controlStatus(control) }}</p>
        </div>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-2 xl:grid-cols-5">
        <button
          v-for="control in glareshieldButtons"
          :key="control.title"
          type="button"
          class="min-h-11 rounded-lg border px-2 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          :class="control.title === 'MASTER WARN' ? 'border-rose-500/45 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
            : control.title === 'MASTER CAUT' ? 'border-amber-500/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
              : optionClass(false)"
          :data-aircraft-command="control.options[0].commandId"
          :title="optionDisabledReason(control, control.options[0]) || undefined"
          :disabled="optionDisabled(control, control.options[0])"
          @click="request(control, control.options[0])"
        >{{ control.title }}</button>
      </div>
    </section>

    <section id="toliss-efis" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">EFIS and Altimeters</div>
      <div class="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <fieldset
          v-for="side in efisSides"
          :key="side.id"
          class="min-w-0 space-y-2 rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-toliss-efis="side.id"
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
          <form class="flex gap-1.5" @submit.prevent="submitNumeric(side.qnh)">
            <input
              class="min-h-11 min-w-0 flex-1 rounded border border-surface-300 bg-surface-100 px-2 font-mono text-sm text-gray-100 outline-none focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
              type="number"
              :value="numericDraft(side.qnh)"
              :min="side.qnh.min"
              :max="side.qnh.max"
              :step="side.qnh.step"
              :aria-label="`${side.label} QNH in hPa`"
              :disabled="numericDisabled(side.qnh)"
              :data-aircraft-command="side.qnh.commandId"
              @input="updateNumericDraft(side.qnh, $event)"
            >
            <button
              type="submit"
              class="min-h-11 rounded border border-cyan-500/45 bg-cyan-500/10 px-3 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="numericDisabled(side.qnh)"
            >SET hPa</button>
          </form>
          <p class="text-[9px] text-gray-500">{{ numericStatus(side.qnh) }}</p>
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
        { id: 'toliss-configuration', kicker: 'Flight Configuration', controls: configurationControls },
        { id: 'toliss-exterior', kicker: 'Exterior Lights', controls: exteriorControls },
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

    <section id="toliss-overhead" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Overhead Panel</div>
      <div class="space-y-3">
        <div v-for="group in overheadGroups" :key="group.id" :data-toliss-overhead="group.id">
          <div class="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-semibold text-gray-400">
            <span>{{ group.title }}</span>
            <span v-if="group.id === 'apu'" class="font-mono text-gray-300">
              AVAIL {{ displayText(value('systems.apuAvailable')) }} · N {{ displayText(value('systems.apuN')) }}%
            </span>
          </div>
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
