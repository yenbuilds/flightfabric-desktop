<script setup>
import { computed } from 'vue';
import AircraftSectionRibbon from '../AircraftSectionRibbon.vue';
import IniBuildsA380FcuTargets from './IniBuildsA380FcuTargets.vue';

const props = defineProps({
  profileKey: { type: String, default: '' },
  values: { type: Object, default: () => ({}) },
  unavailable: { type: Array, default: () => [] },
  sourceStatus: { type: String, default: 'awaiting-values' },
  requestCommand: { type: Function, default: () => false },
  requestAction: { type: Function, default: () => false },
  actionCapabilities: { type: Object, default: () => ({}) },
  isCommandSupported: { type: Function, default: () => false },
  isActionPending: { type: Function, default: () => false },
  controlSetupRequired: { type: Boolean, default: false },
  controlsEnabled: { type: Boolean, default: false },
  controlsDisabledReason: { type: String, default: '' },
});
const unavailableFields = computed(() => new Set(props.unavailable));
const binary = [['OFF', false], ['ON', true]];
const automatic = [['OFF', 'off'], ['AUTO', 'auto'], ['ON', 'on']];
const lightControls = [
  { title: 'Strobe', field: 'strobeMode', group: 'strobe', choices: automatic },
  { title: 'Beacon', field: 'beacon', group: 'beacon', choices: binary },
  { title: 'Navigation', field: 'nav', group: 'nav', choices: binary },
  { title: 'Logo', field: 'logoMode', group: 'logo', choices: automatic },
  { title: 'Wing', field: 'wing', group: 'wing', choices: binary },
  { title: 'Runway turnoff & camera', field: 'runwayTurnoff', group: 'runwayTurnoff', choices: binary },
  { title: 'Landing', field: 'landing', group: 'landing', choices: binary },
  { title: 'Nose', field: 'noseMode', group: 'nose', choices: [['OFF', 'off'], ['TAXI', 'taxi'], ['T.O', 'takeoff']] },
].map(control => ({ ...control, field: `lights.${control.field}`, group: `lights.${control.group}`, command: `lights.${control.field}.set` }));
const guidance = [
  ['Flight director', 'flightDirector', 'flightGuidance.flightDirector.set', 'flightGuidance.flightDirector'],
  ['AP 1', 'ap1', 'flightGuidance.autopilot1.set', 'autopilot'],
  ['AP 2', 'ap2', 'flightGuidance.autopilot2.set', 'autopilot'],
  ['A/THR', 'autothrust', 'flightGuidance.autothrust.toggle', 'autothrust', 'press'],
  ['LOC', 'localizer', 'flightGuidance.localizer.set', 'approach'],
  ['ALT hold', 'altitudeHold', 'flightGuidance.altitudeHold.engage', 'flightGuidance.fcu', 'press'],
  ['APPR', 'approach', 'flightGuidance.approach.set', 'approach'],
  ['METER', 'metricAltitude', 'flightGuidance.metricAltitude.set', 'metricAltitude'],
  ['HDG / TRK', 'trackFpa', 'flightGuidance.headingReference.set', 'flightGuidance.fcu', 'reference'],
  ['LS 1', 'lsCaptain', 'navigation.captain.ls', 'lsCaptain'],
  ['LS 2', 'lsFirstOfficer', 'navigation.firstOfficer.ls', 'lsFirstOfficer'],
  ['V/V 1', 'verticalViewCaptain', 'flightGuidance.captain.verticalView', 'verticalViewCaptain'],
  ['V/V 2', 'verticalViewFirstOfficer', 'flightGuidance.firstOfficer.verticalView', 'verticalViewFirstOfficer'],
].map(([title, field, command, group, kind]) => ({
  title, field: 'flightGuidance.' + field, command, group: group.startsWith('flightGuidance.') ? group : 'iniA380.' + group,
  guidance: true, kind, choices: kind === 'press' ? [['Press']] : kind === 'reference' ? [['HDG', false], ['TRK', true]] : binary,
}));
const sections = [
  { id: 'guidance', title: 'Flight guidance', controls: guidance },
  { id: 'surfaces', title: 'Flight controls', controls: [
    { title: 'Flap lever', field: 'controls.flaps', group: 'controls.flaps', command: 'surfaces.flaps.set', choices: [['UP', 'up'], ['1', '1'], ['2', '2'], ['3', '3'], ['FULL', 'full']] },
    { title: 'Speedbrake lever', field: 'controls.speedbrake', group: 'controls.speedbrake', command: 'surfaces.spoilers.set', choices: [['STOW', 'retracted'], ['HALF', 'half'], ['FULL', 'full']] },
    { title: 'Ground spoilers', field: 'controls.spoilersArmed', group: 'controls.speedbrake', command: 'surfaces.spoilersArmed.set', choices: [['DISARM', false], ['ARM', true]] },
    { title: 'Autobrake', field: 'controls.autobrake', group: 'iniA380.autobrake', command: 'surfaces.autobrake.set', choices: [['OFF', 'off'], ['RTO', 'rto']] },
  ] },
  { id: 'exterior', title: 'Exterior lights', controls: lightControls },
  { id: 'cabin', title: 'Cabin signs', controls: [
    { title: 'Seat belts', field: 'cabin.seatBeltsMode', group: 'cabin.seatBelts', command: 'cabin.seatBelts.set', choices: automatic },
    { title: 'No mobile', field: 'cabin.noMobileMode', group: 'cabin.noMobile', command: 'cabin.noMobile.set', choices: automatic },
    { title: 'Emergency exit lights', field: 'cabin.emergencyExitMode', group: 'cabin.emergencyExit', command: 'cabin.emergencyExit.set', choices: [['OFF', 'off'], ['ARM', 'arm'], ['ON', 'on']] },
  ] },
  { id: 'air', title: 'Air conditioning & bleed', controls: [
    ['apuBleed', 'APU bleed'], ['engineBleed1', 'Engine 1 bleed'], ['engineBleed2', 'Engine 2 bleed'],
    ['engineBleed3', 'Engine 3 bleed'], ['engineBleed4', 'Engine 4 bleed'], ['pack1', 'Pack 1'], ['pack2', 'Pack 2'],
  ].map(([name, title]) => ({ title, field: `systems.${name}Mode`, group: `systems.${name}`, command: `systems.${name}.set`, choices: [['OFF', 'off'], ['ON', 'on']] })) },
];
const apuIndicators = [
  ['systems.apuMaster', 'Master', 'ON', 'OFF'],
  ['systems.apuStart', 'Start request', 'ON', 'OFF'],
  ['systems.apuAvailable', 'Availability', 'AVAIL', 'NOT AVAILABLE'],
  ['systems.apuMasterFault', 'Fault', 'FAULT', 'CLEAR'],
];
const sectionLabels = { guidance: 'Guidance', surfaces: 'Flight controls', exterior: 'Exterior', cabin: 'Cabin', air: 'Air' };
const pageSections = Object.freeze([
  ...sections.map(section => Object.freeze({ id: section.id, label: sectionLabels[section.id], title: section.title })),
  Object.freeze({ id: 'apu', label: 'APU', title: 'APU' }),
]);
function value(fieldId) {
  return props.sourceStatus === 'connected' && !unavailableFields.value.has(fieldId)
    && Object.hasOwn(props.values, fieldId) ? props.values[fieldId] : null;
}
function reason(control) {
  if (!props.controlsEnabled) return props.controlsDisabledReason || 'Aircraft controls unavailable.';
  if (props.isActionPending(control.group)) return 'Command pending.';
  if (props.sourceStatus !== 'connected') return 'Waiting for live aircraft data.';
  if (control.guidance && value('flightGuidance.powered') !== true) return 'Waiting for FCU power.';
  if (control.field === 'controls.autobrake' && value('controls.onGround') !== true) return 'RTO requires ground contact.';
  if (value(control.field) === null) return 'Waiting for aircraft data.';
  if (!props.isCommandSupported(control.command)) return props.controlSetupRequired
    ? 'Requires MobiFlight Event Module setup.' : 'Compatible aircraft controls unavailable.';
  return '';
}
function request(control, requestedValue) {
  if (reason(control)) return false;
  if (control.kind === 'press') return props.requestCommand(control.command, control.group, {});
  if (control.kind === 'reference') return props.requestCommand(control.command, control.group, { value: requestedValue ? 'trk' : 'hdg' });
  return props.requestCommand(control.command, control.group, { value: requestedValue });
}
function observed(control) {
  if (control.guidance && value('flightGuidance.powered') !== true) return '--';
  if (control.kind === 'press') return binary.find(([, position]) => position === value(control.field))?.[0] || '--';
  return control.choices.find(([, position]) => position === value(control.field))?.[0] || '--';
}
function apuMasterReason() {
  if (!props.controlsEnabled) return props.controlsDisabledReason || 'Aircraft controls unavailable.';
  if (props.isActionPending('systems.apuMaster')) return 'Command pending.';
  if (value('systems.apuMaster') === null) return 'Waiting for live APU data.';
  if (!props.actionCapabilities['systems.apuMaster.on'] || !props.actionCapabilities['systems.apuMaster.off']) return 'APU controls unavailable.';
  return '';
}
function requestMaster(on) {
  if (apuMasterReason()) return false;
  return props.requestAction(`systems.apuMaster.${on ? 'on' : 'off'}`, 'systems.apuMaster');
}
</script>

<template>
  <div class="space-y-5" data-aircraft-template="inibuilds-a380">
    <AircraftSectionRibbon
      :sections="pageSections"
      section-id-prefix="a380-"
      aircraft-label="iniBuilds A380"
      :memory-key="profileKey || 'bundled/msfs/inibuilds-a380-800-rr'"
    />
    <section v-for="section in sections" :id="`a380-${section.id}`" :key="section.id" :aria-labelledby="`a380-${section.id}-title`"
      class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <h3 :id="`a380-${section.id}-title`" class="dashboard-section-kicker">{{ section.title }}</h3>
      <IniBuildsA380FcuTargets v-if="section.id === 'guidance'" v-bind="props" :value="value" />
      <p v-if="section.id === 'air'" class="mb-2 text-xs text-muted-fg">Switch selections. Air supply depends on available sources.</p>
      <p v-if="section.id === 'surfaces'" class="mb-2 text-xs text-muted-fg">Lever selections. Surface travel depends on hydraulic power and aircraft conditions.</p>
      <div class="grid gap-2" :class="section.id === 'guidance' ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'">
        <div v-for="control in section.controls" :key="control.field"
          class="rounded-lg border border-border bg-card p-3"
          :data-aircraft-control-group="control.group">
          <div class="mb-2 flex items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-fg">{{ control.title }}</span>
            <span class="font-mono text-muted-fg">{{ observed(control) }}</span>
          </div>
          <div class="flex gap-1.5">
            <button v-for="[label, position] in control.choices" :key="label" type="button"
              class="min-h-11 min-w-0 flex-1 rounded border px-2 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
              :class="value(control.field) === position ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-panel text-fg hover:bg-card'"
              :aria-label="`${control.title} ${label}`"
              :aria-pressed="control.kind === 'press' ? undefined : value(control.field) === position"
              :aria-describedby="reason(control) ? `a380-status-${control.field}` : undefined"
              :data-aircraft-command="control.command"
              :disabled="Boolean(reason(control))" @click="request(control, position)">
              {{ label }}
            </button>
          </div>
          <p v-if="reason(control)" :id="`a380-status-${control.field}`" class="mt-2 text-xs text-muted-fg">{{ reason(control) }}</p>
        </div>
      </div>
    </section>
    <section id="a380-apu" aria-labelledby="a380-apu-title" class="aircraft-mobile-navigable-section scroll-mt-20" tabindex="-1">
      <h3 id="a380-apu-title" class="dashboard-section-kicker">APU</h3>
      <div class="mb-2 rounded-lg border border-border bg-card p-3 sm:max-w-sm" data-aircraft-control-group="systems.apuMaster">
        <div class="mb-2 text-xs font-semibold text-fg">APU master</div>
        <div class="flex gap-1.5">
          <button v-for="[label, on] in binary" :key="label" type="button"
            class="min-h-11 flex-1 rounded border border-border bg-panel px-3 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
            :class="value('systems.apuMaster') === on ? 'border-primary text-primary' : 'text-fg'"
            :aria-label="`APU master ${label}`" :aria-pressed="value('systems.apuMaster') === on"
            :disabled="Boolean(apuMasterReason())" :aria-describedby="apuMasterReason() ? 'a380-apu-master-status' : undefined"
            @click="requestMaster(on)">{{ label }}</button>
        </div>
        <p v-if="apuMasterReason()" id="a380-apu-master-status" class="mt-2 text-xs text-muted-fg">{{ apuMasterReason() }}</p>
      </div>
      <dl class="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div v-for="[fieldId, label, on, off] in apuIndicators" :key="fieldId" class="rounded-lg border border-border bg-card p-3">
          <dt class="text-xs text-muted-fg">{{ label }}</dt>
          <dd class="mt-1 text-xs font-semibold" :class="fieldId === 'systems.apuMasterFault' && value(fieldId) === true ? 'text-warning' : 'text-fg'">
            {{ value(fieldId) === true ? on : value(fieldId) === false ? off : '--' }}
          </dd>
        </div>
      </dl>
    </section>
    <!-- The shared radios card stays last, inside the page, so the section bar remains pinned over it. -->
    <slot name="avionics" />
  </div>
</template>
