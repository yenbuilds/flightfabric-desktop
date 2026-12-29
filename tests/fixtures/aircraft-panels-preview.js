// Offline design review. This entry never loads the app runtime or a transport.
import { computed, createApp, h } from 'vue';
import { createPinia } from 'pinia';
import '../../frontend/index.css';
import AircraftCustomPanels from '../../frontend/src/vue/components/panels/AircraftCustomPanels.vue';
import { useVisualViewportCssVars } from '../../frontend/src/vue/composables/useVisualViewportCssVars.js';
import { useAircraftControlsStore } from '../../frontend/src/vue/stores/aircraft/aircraft-controls.js';
import { useAircraftPanelsStore } from '../../frontend/src/vue/stores/aircraft/aircraft-panels.js';
import { useStatusStore } from '../../frontend/src/vue/stores/system/status.js';
import { useAircraftSpecificStore } from '../../frontend/src/vue/stores/aircraft/aircraft-specific.js';
import { useFlightStore } from '../../frontend/src/vue/stores/flight/flight.js';
import { createDefaultGuidancePanel } from '../../frontend/src/vue/aircraft-specific/panel-templates.js';
import { radioBanks, sampleChannels } from '../../frontend/src/vue/composables/usePanelReadings.js';
import { readStorageJson, writeStorageJson } from '../../frontend/src/app/browser-environment.js';

const samples = JSON.parse(document.getElementById('samples').textContent);
const app = createApp({
  setup() {
    // The standalone preview runs without AppShell's keyboard tracking.
    useVisualViewportCssVars();
    return () => h(AircraftCustomPanels, { active: true, standalone: true });
  },
});
const pinia = createPinia();
app.use(pinia);
const library = useAircraftPanelsStore(pinia), controls = useAircraftControlsStore(pinia);
const status = useStatusStore(pinia);
const selector = document.querySelector('#sample');
for (const sample of samples) selector.add(new Option(sample.name, sample.name));
const specific = useAircraftSpecificStore(pinia), flight = useFlightStore(pinia);
const audio = document.querySelector('#sample-speech'), play = document.querySelector('#sample-play');
// A descent through 10,000 ft. Set the alternate units first so that shared
// windows start in knots and V/S, while separate windows keep both readings.
const descent = {
  'flightGuidance.mach.set':0.44, 'flightGuidance.flightPathAngle.set':-3,
  'flightGuidance.speed.set':245, 'flightGuidance.heading.set':245, 'flightGuidance.altitude.set':3000,
  'flightGuidance.verticalSpeed.set':-1500, 'flightGuidance.course.captain':247, 'flightGuidance.course.firstOfficer':247,
  'flightGuidance.headingReference.set':'hdg', 'flightGuidance.verticalReference.set':'vs',
  'flightGuidance.flightDirector.set':true, 'flightGuidance.flightDirectorCaptain.set':true,
  'flightGuidance.flightDirectorFirstOfficer.set':true, 'flightGuidance.autopilot1.set':true,
  'flightGuidance.autopilot1.engage':true, 'flightGuidance.autothrust.set':true, 'flightGuidance.autothrottleArm.set':true,
  'flightGuidance.autothrottleArmLeft.set':true, 'flightGuidance.autothrottleArmRight.set':true,
  'flightGuidance.speed.engage':true, 'flightGuidance.headingSelect.engage':true, 'flightGuidance.verticalSpeed.engage':true,
  'navigation.captain.mode':'arc', 'navigation.firstOfficer.mode':'nav',
  'navigation.captain.range':'40', 'navigation.firstOfficer.range':'20',
  'baro.captain.qnhHpa':1016, 'baro.firstOfficer.qnhHpa':1016,
  'lights.landing.set':true, 'lights.beacon.set':true, 'lights.taxi.set':false,
  'lights.wing.set':false, 'lights.logo.set':true, 'lights.runwayTurnoff.set':false,
};
// Changing profiles can request the library synchronously during capability
// publication. Resolve the starter from that catalogue at the moment of use.
const starter = computed(() => createDefaultGuidancePanel(controls.aircraftCommandCatalogue));
let values, gear, brake, owner = 0;
function sampleState() {
  const { profileKey, profileRevision } = controls.aircraftCommandCatalogue, updatedAt = new Date().toISOString();
  if (profileKey.startsWith('bundled/msfs/')) {
    const radios = {};
    for (const receiver of ['nav1', 'nav2']) {
      const { active, standby } = radioBanks('radios.' + receiver, controls);
      radios[receiver] = { installed: values[active] != null, activeMhz: values[active], standbyMhz: values[standby] };
    }
    controls.applyNavRadios({ profileKey, profileRevision, radios });
  }
  specific.ingestState({ profileKey, profileRevision, templateId:'sample', sourceStatus:{overall:'connected'},
    values, available:true, updatedAt, valueUpdatedAt:Object.fromEntries(Object.keys(values).map(k => [k,updatedAt])) });
  flight.updateGear({ gearState:gear, parkingBrake:brake });
}
function choose() {
  owner++;
  audio.pause();
  audio.currentTime = 0;
  play.textContent = '▶  Play voice demo';
  const sample = samples[selector.selectedIndex];
  status.updateAircraftProfile({ profile: { name: sample.name, aircraftTitle: sample.name } });
  controls.applyControlCapabilities({ aircraftCommands: sample.catalogue });
  controls.setAvailability({ enabled: true });
  controls.resetFeedback();
  const { profileKey, profileRevision } = sample.catalogue;
  specific.applyProfile({ _profileKey:profileKey, profileRevision, aircraftSpecificTemplateId:'sample' });
  flight.setFlightState('live');
  gear = 'UP';
  brake = false;
  values = { 'controls.flapsHandle':controls.getAircraftCommand('surfaces.flaps.set')?.input.values[0], 'controls.spoilersArmed':false };
  for (const { field } of Object.values(starter.value?.instruments || {})) if (field) values[field] = false;
  for (const command of sample.catalogue.commands) {
    if (!command.indication) continue;
    const options = command.input.values || [];
    const initial = ['normal', 'off', 'retracted', 'cutoff', 'auto'].find(value => options.includes(value));
    simulate(command, initial ?? options[0] ?? false);
  }
  for (const [receiver, channels] of Object.entries(sampleChannels)) {
    const base = 'radios.' + receiver;
    if (!controls.getAircraftCommand(base + '.swap')) continue;
    const { active, standby } = radioBanks(base, controls);
    Object.assign(values, controls.getAircraftCommand(base + '.setStandby')?.dial?.when);
    [values[active], values[standby]] = channels;
    if (receiver.startsWith('com')) {
      values[base + '.installed'] = true;
      values[base + '.status'] = 0;
      values[base + '.spacingMode'] = 1;
    }
  }
  for (const [id, value] of Object.entries(descent)) {
    const command = controls.getAircraftCommand(id);
    if (command) simulate(command, value);
  }
  sampleState();
}
selector.selectedIndex = 0;
selector.addEventListener('change', choose);
choose();
library.connect('full-control', request => {
  const { requestId, profileKey, profileRevision } = request;
  const key = 'ff_offline_preview:' + profileKey;
  const saved = readStorageJson(key) || { panels: [], revision: 0 };
  if (request.type === 'saveAircraftPanels') {
    if (request.revision !== saved.revision) saved.error = 'conflict';
    else {
      saved.revision++;
      saved.panels = request.panels;
      if (!writeStorageJson(key, saved)) saved.error = 'unavailable';
    }
  }
  library.receive({ requestId, profileKey, profileRevision, ...saved });
  return true;
});
function observedState(value, states) {
  if (!states) return value;
  const key = Object.keys(states).find(key => states[key] === value);
  return key === 'true' || key === 'false' ? key === 'true' : key;
}

// The same simulated observations feed the initial display, touch controls and voice sample.
function simulate({ id, dial, indication, observations }, value) {
  if (id === 'configuration.apu.start') {
    const master = controls.getAircraftCommand('systems.apuMaster.set');
    if (master) simulate(master, true);
    const starting = observations?.find(o => o.inhibitsRequest && o.label === 'APU starting');
    if (starting) values[starting.fieldId] = starting.expectedValue;
    return;
  }
  if (id === 'systems.apuMaster.set' && value === false) {
    for (const observation of controls.getAircraftCommand('configuration.apu.start')?.observations || []) {
      if (observation.inhibitsRequest) delete values[observation.fieldId];
    }
  }
  const radio = /^(radios\.(?:nav|com)[12])\.(\w+)$/.exec(id);
  if (radio) {
    const { active, standby } = radioBanks(radio[1], controls);
    const op = radio[2];
    if (op === 'swap') [values[active], values[standby]] = [values[standby], values[active]];
    else if (op === 'setStandby') values[standby] = value;
    else if (op === 'switchTo') [values[active], values[standby]] = [value, values[active]];
    else {
      const hundredths = Math.round(values[standby] * 100);
      const direction = op.endsWith('Up') ? 1 : -1;
      const mhz = Math.floor(hundredths / 100);
      values[standby] = op.startsWith('mhz') ? 108 + (mhz - 108 + direction + 10) % 10 + (hundredths % 100) / 100
        : mhz + ((hundredths + direction * 5 + 100) % 100) / 100;
    }
    return;
  }
  const altitude = controls.getAircraftCommand('flightGuidance.altitude.set')?.dial;
  const scale = altitude?.scaleCommands;
  const step = scale && Object.keys(scale).find(step => scale[step] === id);
  if (step) dial = altitude;
  if (dial) {
    values[dial.field] = value;
    if (dial.mode) values[dial.mode.field] = dial.mode.value;
    if (dial.scaleField) values[dial.scaleField] = step || 'hundred';
    Object.assign(values, dial.when);
    if (dial.dashed) values[dial.dashed] = false;
    if (dial.managed) values[dial.managed] = false;
    return;
  }
  const instruments = starter.value?.instruments;
  const clear = key => {
    const field = instruments?.['flightGuidance.' + key]?.field;
    if (field) values[field] = false;
  };
  if (id.endsWith('.engage')) {
    for (const group of [['speed', 'n1'], ['headingSelect', 'headingHold', 'lnav', 'localizer'],
      ['verticalSpeed', 'altitudeHold', 'flightLevelChange', 'vnav']]) {
      if (group.some(key => id === 'flightGuidance.' + key + '.engage')) group.forEach(key => clear(key + '.engage'));
    }
  }
  const instrument = instruments?.[id];
  if (instrument?.field) values[instrument.field] = observedState(value ?? true, instrument.states);
  if (indication) {
    Object.assign(values, indication.when);
    indication.fields.forEach((field, index) => {
      values[field] = indication.exclusive ? indication.exclusive[index + 1] === value : observedState(value, indication.states);
    });
  }
  if (id.endsWith('Mode.set')) {
    const knob = controls.getAircraftCommand(id.replace('Mode.set', '.set'))?.dial;
    if (knob?.managed) values[knob.managed] = value === 'managed';
    if (knob?.dashed) values[knob.dashed] = value === 'managed';
  }
  if (id === 'flightGuidance.autopilot.disconnect') ['autopilot1.set', 'autopilot2.set'].forEach(clear);
  if (id.startsWith('flightGuidance.verticalSelector.')) {
    const vertical = controls.getAircraftCommand('flightGuidance.verticalSpeed.set')?.dial;
    if (vertical && id.endsWith('.push')) values[vertical.field] = 0;
    if (vertical?.dashed) values[vertical.dashed] = false;
  }
  if (id === 'surfaces.gear.set') gear = value.toUpperCase();
  if (id === 'surfaces.parkingBrake.set') brake = value;
  if (id === 'surfaces.flaps.set' && !indication) values['controls.flapsHandle'] = value;
  if (id === 'surfaces.spoilersArmed.set') values['controls.spoilersArmed'] = value;
}
controls.bindCommandAction(({ commandId, input }) => {
  const command = controls.getAircraftCommand(commandId);
  if (!command) return false;
  simulate(command, input.value);
  sampleState();
  const value = input.value === undefined ? '' : ' · ' + String(input.value);
  controls.setFeedback({ status: 'sent', commandKey:'aircraft-command:' + commandId, actionText: 'Preview only · ' + command.label + value });
  return true;
});
play.onclick = () => {
  const token = ++owner;
  if (!audio.paused) {
    audio.pause();
    play.textContent = '▶  Play voice demo';
    return;
  }
  play.textContent = '■  Stop sample';
  audio.currentTime = 0;
  audio.onended = () => {
    if (token !== owner || !audio.ended) return;
    play.textContent = '▶  Play voice demo';
    const heading = controls.getAircraftCommand('flightGuidance.heading.set');
    if (library.editing || !heading) return;
    simulate(heading, 270);
    sampleState();
    controls.setFeedback({ status:'sent', commandKey:'aircraft-command:flightGuidance.heading.set',
      actionText:'Recorded sample · Set heading two seven zero · 270°' });
  };
  audio.play().catch(() => { if (token === owner) play.textContent = 'Audio unavailable'; });
};
window.setInterval(sampleState, 600);
app.mount('#app');
