<script setup>
import { command, detents, onOff, optionClass, useXPlaneCockpit, xplaneCockpitProps } from '../xplane-cockpit-controls.js';
import XPlaneTargetInput from '../XPlaneTargetInput.vue';
import XPlaneControlGroup from '../XPlaneControlGroup.vue';
import AircraftSectionRibbon from '../AircraftSectionRibbon.vue';

// Stock Laminar 737-800 on X-Plane 12. Every control below runs the same
// catalogue command as voice, or the integration's own action, and each one
// that changes aircraft state is confirmed by reading the aircraft back.
const props = defineProps(xplaneCockpitProps);
const SOURCE_NOTICE = 'Cockpit controls need the stock 737-800 loaded in X-Plane 12.';
const panel = useXPlaneCockpit(props, {
  prefix: 'stock-737',
  notice: SOURCE_NOTICE,
  readouts: { approach: 'APP', steady: 'STEADY', strobeSteady: 'STROBE & STEADY', mixed: 'MIXED' },
});
const { value } = panel;

const pageSections = Object.freeze([
  Object.freeze({ id: 'mcp', label: 'MCP', title: 'Mode Control Panel' }),
  Object.freeze({ id: 'efis', label: 'EFIS', title: 'EFIS and Altimeters' }),
  Object.freeze({ id: 'brakes', label: 'Brakes', title: 'Brakes' }),
  Object.freeze({ id: 'exterior', label: 'Exterior', title: 'Exterior Lights' }),
  Object.freeze({ id: 'overhead', label: 'Overhead', title: 'Overhead Panel' }),
]);

const actionOnOff = fieldId => ({
  fieldId, groupId: fieldId,
  options: [
    { label: 'OFF', value: false, actionId: `${fieldId}.off` },
    { label: 'ON', value: true, actionId: `${fieldId}.on` },
  ],
});

// Window states the integration refuses to set; the page says why instead of
// showing a value the MCP window is not displaying.
const speedRules = [
  { fieldId: 'mcp.speedWindowOpen', expected: true, reason: 'The MCP speed window is blank.', display: 'BLANK' },
  { fieldId: 'mcp.speedIsMach', expected: false, reason: 'The MCP speed window shows Mach.', display: 'MACH' },
];

const targetControls = Object.freeze([
  { id: 'speed', label: 'IAS/MACH', fieldId: 'mcp.speed', commandId: 'flightGuidance.speed.set', groupId: 'flightGuidance.speed',
    min: 100, max: 399, step: 1, unit: 'kt', blockedBy: speedRules },
  { id: 'heading', label: 'HDG', fieldId: 'mcp.heading', commandId: 'flightGuidance.heading.set', groupId: 'flightGuidance.heading',
    min: 0, max: 359, step: 1, unit: '°', digits: 3 },
  { id: 'altitude', label: 'ALT', fieldId: 'mcp.altitude', commandId: 'flightGuidance.altitude.set', groupId: 'flightGuidance.altitude',
    min: 0, max: 50000, step: 100, unit: 'ft', locale: true },
  { id: 'vertical-speed', label: 'V/S', fieldId: 'mcp.verticalSpeed', commandId: 'flightGuidance.verticalSpeed.set',
    groupId: 'flightGuidance.verticalSpeed', min: -7900, max: 6000, step: 100, unit: 'fpm', signed: true },
  { id: 'course-captain', label: 'CRS CAPT', fieldId: 'mcp.courseCaptain', commandId: 'flightGuidance.course.captain',
    groupId: 'flightGuidance.courseCaptain', min: 0, max: 359, step: 1, unit: '°', digits: 3 },
  { id: 'course-first-officer', label: 'CRS F/O', fieldId: 'mcp.courseFirstOfficer', commandId: 'flightGuidance.course.firstOfficer',
    groupId: 'flightGuidance.courseFirstOfficer', min: 0, max: 359, step: 1, unit: '°', digits: 3 },
]);

// CMD OFF and DISCONNECT lower and raise the disengage bar, which releases both
// channels. A bar left down blocks CMD A and B until it is raised.
const guidanceControls = Object.freeze([
  { title: 'CMD A', ...onOff('flightGuidance.cmdA', 'flightGuidance.autopilot1.set') },
  { title: 'CMD B', ...onOff('flightGuidance.cmdB', 'flightGuidance.autopilot2.set') },
  { title: 'F/D CAPT', ...onOff('flightGuidance.fdCaptain', 'flightGuidance.flightDirectorCaptain.set') },
  { title: 'F/D F/O', ...onOff('flightGuidance.fdFirstOfficer', 'flightGuidance.flightDirectorFirstOfficer.set') },
  { title: 'A/T ARM', ...onOff('flightGuidance.autothrottleArmed', 'flightGuidance.autothrottleArm.set') },
  { title: 'DISENGAGE BAR', fieldId: 'flightGuidance.disengageBar', groupId: 'flightGuidance.disengageBar',
    readout: { false: 'UP', true: 'DOWN' }, options: [
      { label: 'DISCONNECT', ...command('flightGuidance.autopilot.disconnect') },
      { label: 'RAISE', value: false, actionId: 'flightGuidance.disengageBar.up' }] },
]);

// Mode buttons engage a mode; the lit state is the aircraft's own annunciation.
const modeButtons = Object.freeze([
  ['speed', 'SPEED'], ['vnav', 'VNAV'], ['flightLevelChange', 'LVL CHG'], ['headingSelect', 'HDG SEL'], ['lnav', 'LNAV'],
  ['localizer', 'VOR LOC'], ['approach', 'APP'], ['altitudeHold', 'ALT HLD'], ['verticalSpeed', 'V/S'],
].map(([mode, title]) => ({
  title, fieldId: `flightGuidance.mode.${mode}`, groupId: `flightGuidance.mode.${mode}`,
  value: true, commandId: `flightGuidance.${mode}.engage`,
})));

const masterCaution = Object.freeze({ title: 'MASTER CAUTION', groupId: 'warnings.masterCaution',
  commandId: 'warnings.masterCaution.press' });

const efisSides = Object.freeze([
  { id: 'captain', label: 'Captain' },
  { id: 'firstOfficer', label: 'First officer' },
].map(side => Object.freeze({
  ...side,
  baro: { fieldId: `baro.${side.id}.std`, groupId: `${side.id}.baro`, options: [
    { label: 'STD', value: true, ...command(`baro.${side.id}.std`) },
    { label: 'QNH', value: false, actionId: `baro.${side.id}.qnh` }] },
  // The stock knob steps 0.01 inHg; hPa is not mapped, so an hPa unit blocks the entry.
  qnh: { fieldId: `baro.${side.id}.inHg`, commandId: `baro.${side.id}.qnhInHg`,
    groupId: `${side.id}.baro`, min: 27.99, max: 32.01, step: 0.01, decimals: 2, unit: 'inHg',
    blockedBy: [{ fieldId: `baro.${side.id}.unitHpa`, expected: false, reason: 'The baro reference is set to hPa.' }] },
  controls: [
    { title: 'MODE', ...detents(`navigation.${side.id}.mode`, `navigation.${side.id}.mode`,
      [['approach', 'APP'], ['vor', 'VOR'], ['map', 'MAP'], ['plan', 'PLAN']]) },
    { title: 'RANGE', ...detents(`navigation.${side.id}.range`, `navigation.${side.id}.range`,
      ['5', '10', '20', '40', '80', '160', '320', '640'].map(nm => [nm, nm])) },
  ],
})));

const brakeControls = Object.freeze([
  { title: 'AUTO BRAKE', ...detents('controls.autobrake', 'surfaces.autobrake.set',
    [['rto', 'RTO'], ['off', 'OFF'], ['1', '1'], ['2', '2'], ['3', '3'], ['max', 'MAX']]) },
  { title: 'PARKING BRAKE', ...onOff('controls.parkingBrake', 'surfaces.parkingBrake.set') },
]);

const landingFields = ['landingWingrootLeft', 'landingBellyLeft', 'landingBellyRight', 'landingWingrootRight'].map(id => `lights.${id}`);
function allLandingLights() {
  const lights = landingFields.map(value);
  if (lights.some(current => typeof current !== 'boolean')) return null;
  if (lights.every(Boolean)) return true;
  return lights.some(Boolean) ? 'mixed' : false;
}

// POSITION steps the three-way switch to each target and reads the switch back.
const position = (value, label, target) => ({ label, value, actionId: 'lights.position.set', actionValue: target });
const exteriorControls = Object.freeze([
  { title: 'ALL LANDING', readValue: allLandingLights, readbackFields: landingFields, groupId: 'lights.landing', options: [
    { label: 'OFF', value: false, ...command('lights.landing.set', false) },
    { label: 'ON', value: true, ...command('lights.landing.set', true) }] },
  ...[['landingWingrootLeft', 'WING ROOT LEFT'], ['landingBellyLeft', 'BELLY LEFT'], ['landingBellyRight', 'BELLY RIGHT'],
    ['landingWingrootRight', 'WING ROOT RIGHT']].map(([id, title]) => ({ title, ...actionOnOff(`lights.${id}`) })),
  ...['Left', 'Right'].map(side => ({ title: `RWY TURNOFF ${side.toUpperCase()}`,
    ...onOff(`lights.turnoff${side}`, `lights.turnoff${side}.set`) })),
  { title: 'TAXI', ...onOff('lights.taxi', 'lights.taxi.set') },
  { title: 'POSITION', fieldId: 'lights.position', groupId: 'lights.position', options: [
    position('strobeSteady', 'STROBE & STEADY', 1), position('off', 'OFF', 0), position('steady', 'STEADY', -1)] },
  { title: 'ANTI COLLISION', ...onOff('lights.beacon', 'lights.beacon.set') },
  { title: 'LOGO', ...onOff('lights.logo', 'lights.logo.set') },
  { title: 'WING', ...onOff('lights.wing', 'lights.wing.set') },
  { title: 'WHEEL WELL', ...onOff('lights.wheelWell', 'lights.wheelWell.set') },
]);

const overheadGroups = Object.freeze([
  { id: 'signs', title: 'Signs', controls: [
    { title: 'FASTEN BELTS', ...detents('cabin.seatBelts', 'cabin.seatBelts.set', [['off', 'OFF'], ['auto', 'AUTO'], ['on', 'ON']]) },
  ] },
  { id: 'anti-ice', title: 'Anti-ice', controls: [
    { title: 'WING ANTI-ICE', ...onOff('systems.wingAntiIce', 'systems.wingAntiIce.set', { inputs: ['off', 'on'] }) },
    ...[1, 2].map(engine => ({ title: `ENG ${engine} ANTI-ICE`, ...onOff(`systems.engineAntiIce${engine}`, `systems.engineAntiIce${engine}.set`, { inputs: ['off', 'on'] }) })),
  ] },
  { id: 'bleed', title: 'Bleed air', controls: [
    { title: 'ENG 1 BLEED', ...onOff('systems.engineBleed1', 'systems.engineBleed1.set', { inputs: ['off', 'on'] }) },
    { title: 'APU BLEED', ...onOff('systems.apuBleed', 'systems.apuBleed.set', { inputs: ['off', 'on'] }) },
    { title: 'ENG 2 BLEED', ...onOff('systems.engineBleed2', 'systems.engineBleed2.set', { inputs: ['off', 'on'] }) },
  ] },
]);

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
  <div class="min-w-0 space-y-5 p-3 sm:p-4" data-aircraft-template="laminar-737-800">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h3 class="text-base font-semibold text-gray-100">Boeing 737-800 (stock)</h3>
      </div>
      <span class="text-[10px] uppercase tracking-widest text-gray-500">{{ sourceStatus }}</span>
    </div>
    <p v-if="sourceStatus === 'disabled'" class="text-xs text-amber-300" role="status">{{ SOURCE_NOTICE }}</p>

    <AircraftSectionRibbon
      :sections="pageSections"
      section-id-prefix="stock-737-"
      aircraft-label="Boeing 737-800"
      :memory-key="profileKey || 'bundled/xplane/laminar-737-800'"
    />

    <slot name="presets" />

    <section id="stock-737-mcp" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Mode Control Panel</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <form
          v-for="control in targetControls"
          :key="control.id"
          class="rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-aircraft-control-group="control.groupId"
          @submit.prevent="panel.submitNumeric(control)"
        >
          <div class="flex items-center justify-between gap-2">
            <label class="text-[9px] font-semibold uppercase tracking-widest text-gray-500" :for="`${panel.prefix}-target-${control.id}`">{{ control.label }}</label>
            <span class="flex items-center gap-1.5 font-mono text-sm font-semibold text-cyan-100">
              {{ panel.targetText(control) }} <span v-if="!panel.blockingRule(control)" class="text-[9px] text-gray-500">{{ control.unit }}</span>
            </span>
          </div>
          <div class="mt-2 flex gap-1.5">
            <XPlaneTargetInput :panel="panel" :control="control" />
          </div>
          <p class="mt-1.5 text-[9px] text-gray-500">{{ panel.numericStatus(control) }}</p>
        </form>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <XPlaneControlGroup
          v-for="control in guidanceControls"
          :key="control.groupId"
          :panel="panel"
          :control="control"
          :label-prefix="control.title"
          guidance
        />
      </div>

      <div class="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-5" data-stock-737-mode-buttons>
        <button
          v-for="control in modeButtons"
          :key="control.groupId"
          type="button"
          class="min-h-11 rounded-lg border px-1.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          :class="optionClass(panel.selected(control))"
          :data-aircraft-control-group="control.groupId"
          :data-aircraft-command="control.commandId"
          :aria-pressed="panel.selected(control)"
          v-bind="panel.optionAttributes(control)"
          @click="panel.request(control)"
        >{{ control.title }}</button>
        <button
          type="button"
          class="min-h-11 rounded-lg border border-amber-500/45 bg-amber-500/10 px-1.5 text-[10px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-45"
          :data-aircraft-command="masterCaution.commandId"
          v-bind="panel.optionAttributes(masterCaution)"
          @click="panel.request(masterCaution)"
        >{{ masterCaution.title }}</button>
      </div>
    </section>

    <section id="stock-737-efis" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">EFIS and Altimeters</div>
      <div class="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <fieldset
          v-for="side in efisSides"
          :key="side.id"
          class="min-w-0 space-y-2 rounded-lg border border-surface-200 bg-surface-50 p-3"
          :data-stock-737-efis="side.id"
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
              :class="optionClass(panel.selected(side.baro, option))"
              :data-aircraft-command="option.commandId"
              :data-aircraft-action="option.actionId"
              :aria-pressed="panel.selected(side.baro, option)"
              :aria-label="`${side.label} ${option.label}`"
              v-bind="panel.optionAttributes(side.baro, option)"
              @click="panel.request(side.baro, option)"
            >{{ option.label }}</button>
          </div>
          <form class="flex gap-1.5" @submit.prevent="panel.submitNumeric(side.qnh)">
            <XPlaneTargetInput :panel="panel" :control="side.qnh" :side-label="side.label" />
          </form>
          <p class="text-[9px] text-gray-500">{{ panel.numericStatus(side.qnh) }}</p>
          <XPlaneControlGroup
            v-for="control in side.controls"
            :key="control.groupId"
            :panel="panel"
            :control="control"
            :side-label="side.label"
          />
        </fieldset>
      </div>
    </section>

    <section
      v-for="group in [
        { id: 'stock-737-brakes', kicker: 'Brakes', controls: brakeControls },
        { id: 'stock-737-exterior', kicker: 'Exterior Lights', controls: exteriorControls },
      ]"
      :id="group.id"
      :key="group.id"
      class="aircraft-mobile-navigable-section scroll-mt-20"
      tabindex="-1"
    >
      <div class="dashboard-section-kicker">{{ group.kicker }}</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <XPlaneControlGroup
          v-for="control in group.controls"
          :key="control.groupId"
          :panel="panel"
          :control="control"
          :label-prefix="control.title"
        />
      </div>
    </section>

    <section id="stock-737-overhead" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <div class="dashboard-section-kicker">Overhead Panel</div>
      <div class="space-y-3">
        <div v-for="group in overheadGroups" :key="group.id" :data-stock-737-overhead="group.id">
          <div class="mb-1.5 text-[10px] font-semibold text-gray-400">{{ group.title }}</div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <XPlaneControlGroup
              v-for="control in group.controls"
              :key="control.groupId"
              :panel="panel"
              :control="control"
              :label-prefix="control.title"
            />
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
