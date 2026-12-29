import { computed, ref, watch } from 'vue';
import { freshAircraftValue } from '../../aircraft/controls/fresh-aircraft-value.js';
import { readBaroDisplay } from '../../aircraft/avionics/baro.js';
import { parseComRadioFrequency } from '../../aircraft/avionics/com-radio.js';
import { freshNavRadios, parseNavRadioFrequency } from '../../aircraft/avionics/nav-radio.js';
import { presetObservation, presetPendingReason, presetSourceUnavailableReason } from '../../aircraft/panels/preset-observation.js';
import { brightnessReading } from '../../aircraft/panels/preset-presentation.js';
import { useAircraftControlsStore } from '../stores/aircraft/aircraft-controls.js';
import { useAircraftPanelsStore } from '../stores/aircraft/aircraft-panels.js';
import { useAircraftSpecificStore } from '../stores/aircraft/aircraft-specific.js';
import { useFlightStore } from '../stores/flight/flight.js';

// Only observed values drive instrument positions. Targets and command
// feedback live in the controls UI and never become an aircraft reading.
const switchFields = [
  ['flightGuidance.autopilot1.set', 'flightGuidance.ap1'],
  ['flightGuidance.approach.set', 'flightGuidance.approach'],
  ['flightGuidance.localizer.set', 'flightGuidance.localizer'],
  ['systems.engineBleed1.set', 'systems.engineBleedLeft'],
  ['systems.engineBleed2.set', 'systems.engineBleedRight'],
  ['systems.engineAntiIce1.set', 'systems.engineAntiIceLeft'],
  ['systems.engineAntiIce2.set', 'systems.engineAntiIceRight'],
  ['surfaces.spoilersArmed.set', 'controls.spoilersArmed'],
];

// A field reported as unavailable still owns its window. Do not substitute
// a lower-priority source when that field is blank or stale.
function indicatedKnots({ hasField, read, matches }) {
  if (hasField('flightGuidance.speedValue')) {
    if (read('flightGuidance.machMode') !== false || !matches('flightGuidance.speedDashes', false)
        || !matches('flightGuidance.speedDashed', false)) return null;
    return read('flightGuidance.speedValue');
  }
  if (hasField('flightGuidance.speedKts')) return read('flightGuidance.speedKts');
  if (hasField('mcp.speed')) {
    if (!matches('mcp.speedWindowOpen', true) || !matches('mcp.speedIsMach', false)) return null;
    return read('mcp.speed');
  }
  if (read('fcu.speedDashed') === false && read('fcu.speedIsMach') === false) return read('fcu.speedKts');
  return null;
}

function readGuidance(fields) {
  const { read, hasValue, matches } = fields;
  const windows = {};
  for (const [command, sources, blankFields] of [
    ['flightGuidance.heading.set', ['flightGuidance.headingDeg', 'mcp.headingDeg', 'fcu.headingDeg', 'mcp.heading'],
      ['flightGuidance.headingDashes', 'flightGuidance.headingDashed', 'fcu.headingDashed']],
    ['flightGuidance.altitude.set', ['flightGuidance.altitudeFt', 'mcp.altitudeFt', 'fcu.altitudeFt', 'mcp.altitude'], []],
  ]) {
    const field = sources.find(hasValue);
    if (!field) continue;
    const value = read(field);
    const blank = blankFields.some(id => !matches(id, false));
    const track = command === 'flightGuidance.heading.set'
      && (!matches('flightGuidance.trkFpaMode', false) || !matches('flightGuidance.headingMode', 'HDG'));
    const current = Number.isFinite(value) && !blank && !track ? value : null;
    windows[command] = { value: current };
  }
  const speed = indicatedKnots(fields);
  if (Number.isFinite(speed) && speed >= 10) windows['flightGuidance.speed.set'] = { value: speed };

  // Mode can be known even when the digits are blank.
  for (const key of ['speed', 'heading', 'altitude']) {
    const mode = read('flightGuidance.' + key + 'Managed');
    if (typeof mode !== 'boolean') continue;
    const id = 'flightGuidance.' + key + '.set';
    windows[id] = { ...windows[id], mode: mode ? 'managed' : 'selected' };
  }
  return windows;
}

function conditionsMatch(when, read) {
  return !when || Object.entries(when).every(([id, expected]) => read(id) === expected);
}

// Every member must be fresh before a group can show a position or disagreement.
function readIndication({ indication: { fields, states, when, exclusive }, input }, read) {
  if (!conditionsMatch(when, read)) return null;
  if (exclusive) {
    const lamps = fields.map(read);
    if (lamps.some(value => typeof value !== 'boolean') || lamps.filter(Boolean).length > 1) return null;
    const value = exclusive[lamps.indexOf(true) + 1];
    return input.values?.includes(value) ? { value, text: value } : null;
  }
  const values = fields.map(field => {
    const raw = read(field);
    if (raw == null || !states) return raw;
    return Object.hasOwn(states, raw) ? states[raw] : null;
  });
  if (values.some(value => value == null)) return null;
  const [value] = values;
  if (input.kind === 'enum') {
    if (!values.every(choice => input.values.includes(choice))) return null;
  } else if (!states && !values.every(choice => typeof choice === 'boolean')) return null;

  if (values.some(choice => choice !== value)) return { value: null, position: 'Mixed', text: 'Mixed' };
  if (typeof value === 'boolean') return { value, text: value ? 'On' : 'Off' };
  if (input.kind === 'enum') return { value, text: value };
  return { value: null, position: value, text: value };
}

// Use the same source and pending checks as the aircraft's Presets section,
// including when the user releases a hold between display refreshes.
export function panelPresetReading(command, aircraft, controls, at = Date.now()) {
  const catalogue = controls.aircraftCommandCatalogue;
  if (aircraft.activeProfileKey !== catalogue.profileKey || aircraft.activeProfileRevision !== catalogue.profileRevision) {
    return { reason: 'Waiting for aircraft' };
  }
  const observation = presetObservation(command, aircraft, at);
  const reason = presetSourceUnavailableReason(command, aircraft, catalogue, at)
    || presetPendingReason(command, catalogue, key => controls.isCommandPending(key))
    || (observation?.inhibitsRequest ? observation.label : '');
  const slider = command.id.startsWith('configuration.lighting.');
  if (slider || command.brightnessFields?.length) {
    const lights = brightnessReading(command, aircraft, catalogue, at);
    if (slider) return { reason: reason || lights.reason, text: lights.text, value: lights.position, switches: lights.switches };
    return { reason: reason || lights.reason, text: observation?.label };
  }
  return { reason, text: observation?.label };
}

export function radioBanks(base, controls) {
  const stepped = !!controls.getAircraftCommand(base + '.mhzDown');
  return {
    stepped,
    active: base + (stepped ? 'ActiveMhz' : '.activeMhz'),
    standby: base + (stepped ? 'StandbyMhz' : '.standbyMhz'),
  };
}

export const sampleChannels = {
  com1: [118.7, 124.85], com2: [122.8, 121.9], nav1: [113.2, 110.3], nav2: [109.5, 115.6],
};

function readRadios(result, controls, read, at, receivers = ['com1', 'com2', 'nav1', 'nav2']) {
  for (const key of receivers) {
    const base = 'radios.' + key;
    if (!controls.getAircraftCommand(base + '.swap')) continue;
    const com = key.startsWith('com');
    const banks = radioBanks(base, controls);
    const tune = controls.getAircraftCommand(base + '.setStandby');
    // Simulator radio contracts differ. A directly bound standby dial
    // supplies its own fields. The MSFS COM contract also reports power
    // and spacing. MSFS NAV has a separate, profile-matched bank message
    // even when the tuning buttons operate SDK knobs.
    const msfsCom = com && !tune?.dial;
    const spacing = msfsCom ? read(base + '.spacingMode') : 1;
    const powered = !msfsCom || (read(base + '.installed') === true && read(base + '.status') === 0);
    // A shared tuning panel can switch receivers while its digits stay valid.
    // Both banks and the transfer button belong to the selected receiver.
    const selected = conditionsMatch(tune?.dial?.when, read);
    const channel = raw => {
      if (!powered || !selected || !Number.isFinite(raw)) return null;
      return com ? parseComRadioFrequency(raw, spacing) : parseNavRadioFrequency(raw);
    };
    const msfsNav = !com && !tune?.dial;
    const pair = msfsNav ? freshNavRadios(controls, at)?.[key] : null;
    const active = channel(msfsNav ? pair?.activeMhz : read(banks.active));
    const standby = channel(msfsNav ? pair?.standbyMhz : read(banks.standby));
    const format = mhz => mhz?.toFixed(com ? 3 : 2);
    const ready = active != null && standby != null;
    result[base + '.swap'] = { ready, active: format(active), standby: format(standby) };
    if (banks.stepped) {
      const step = { ready };
      for (const op of ['mhzDown', 'mhzUp', 'khzDown', 'khzUp']) result[base + '.' + op] = step;
    }
    if (tune) {
      // Preserve the dial's unavailable state so changing receivers also
      // closes any frequency entry that belonged to the previous selection.
      const dial = { spacing, ready, ...(!selected && { alternate: '—' }) };
      result[tune.id] = { ...dial, value: standby, text: format(standby) };
      if (controls.getAircraftCommand(base + '.switchTo')) {
        result[base + '.switchTo'] = { ...dial, value: active, text: format(active) };
      }
    }
  }
}

// A tap can arrive before the next display tick, especially after a phone
// wakes. Check the same receiver and selection again at dispatch.
export function panelRadioReady(id, aircraft, controls, at = Date.now()) {
  const receiver = /^radios\.((?:com|nav)[12])\./.exec(id)?.[1];
  if (!receiver) return true;
  const catalogue = controls.aircraftCommandCatalogue;
  const matches = aircraft.activeProfileKey === catalogue.profileKey && aircraft.activeProfileRevision === catalogue.profileRevision;
  const readings = {};
  readRadios(readings, controls, field => matches ? freshAircraftValue(aircraft, field, at) : null, at, [receiver]);
  return readings[id]?.ready === true;
}

function readSurfaces({ read, hasField }, surface, recent, flapsCommand) {
  const result = {};
  if (recent(surface.gearReceivedAt)) {
    const gear = surface.gearState.toLowerCase();
    if (gear === 'up' || gear === 'down') result['surfaces.gear.set'] = { value: gear };
    else if (gear === 'transit') result['surfaces.gear.set'] = { transit: true };
    if (typeof surface.gear.parkingBrake === 'boolean') {
      result['surfaces.parkingBrake.set'] = { value: surface.gear.parkingBrake };
    }
  }

  let flap = null;
  if (hasField('controls.flapsHandle')) flap = read('controls.flapsHandle');
  else if (recent(surface.flapsDetent?.receivedAt)) flap = surface.flapsDetent.value;
  if (flap != null && flapsCommand?.kind === 'action' && flapsCommand.input.values?.includes(String(flap))) {
    result['surfaces.flaps.set'] = { value: String(flap) };
  }
  if (!hasField('controls.spoilersArmed') && recent(surface.spoilersReceivedAt)
      && ['ARMED', 'STOWED'].includes(surface.spoilers)) {
    result['surfaces.spoilersArmed.set'] = { value: surface.spoilers === 'ARMED' };
  }
  return result;
}

// Dial bindings come from the live command catalogue, independently of
// any starter. Blank or stale observations never borrow a generic target.
function readDial({ dial, input }, read) {
  const { field, mode, managed, dashed, when, scaleField, scaleCommands } = dial;
  const reading = { value: null };
  if (scaleField) {
    const step = read(scaleField);
    reading.commandId = scaleCommands && Object.hasOwn(scaleCommands, step) ? scaleCommands[step] : null;
  }
  if (!conditionsMatch(when, read)) {
    // A selected-only dial can still show the aircraft's dashes. Require
    // fresh power and mode data and keep entry locked until digits return.
    if (dashed && when[dashed] === false && read(dashed) === true
        && (!mode || read(mode.field) === mode.value)
        && Object.entries(when).every(([id, expected]) => id === dashed
          || (id === managed ? typeof read(id) === 'boolean' : read(id) === expected))) {
      return { ...reading, dashed: true, locked: true };
    }
    return { ...reading, alternate: '—' };
  }
  const status = managed && read(managed);
  if (typeof status === 'boolean') reading.mode = status ? 'managed' : 'selected';
  if (mode) {
    const active = read(mode.field);
    if (active !== mode.value) return { ...reading, alternate: active == null ? '—' : mode.alternate };
  }
  // Some commands (e.g. QNH from STD) are also how a blank window is opened.
  if (dashed && read(dashed) === true) return { ...reading, dashed: true };
  const raw = read(field);
  const value = dial.round === 'floor' && Number.isFinite(raw) ? Math.floor(raw) : raw;
  if ((dashed && read(dashed) !== false) || !Number.isFinite(value) || value < input.min || value > input.max) {
    reading.alternate = '—';
  } else reading.value = value;
  return reading;
}

// The saved tile stays in place. Its reading and action both follow the
// same side's display, including panels saved with the other pressure unit.
function readBarometers(result, { read, hasField }, controls) {
  for (const side of ['captain', 'firstOfficer']) {
    const base = `baro.${side}.`;
    const std = base + 'std', exit = base + 'exitStd';
    if (!controls.getAircraftCommand(std) || !controls.getAircraftCommand(exit)) continue;
    const hpa = base + 'qnhHpa', inches = base + 'qnhInHg';
    let mode, unit;
    if (hasField(base + 'unitHpa')) {
      const selector = read(base + 'unitHpa');
      if (typeof selector === 'boolean') unit = selector ? 'hPa' : 'inHg';
      if (typeof read(std) === 'boolean') mode = read(std) ? 'std' : 'qnh';
    } else if (read(base + 'active') === true && typeof read(std) === 'boolean') {
      mode = read(std) ? 'std' : 'qnh';
    } else if (read('baro.healthy') === true) {
      ({ mode, unit } = readBaroDisplay(side, read));
    }
    if (mode) result[std] = { value: mode === 'std', commandId: mode === 'std' ? exit : std };
    else delete result[std];
    if (!result[hpa] && !result[inches]) continue;
    const commandId = unit === 'hPa' ? hpa : inches;
    let reading = { value: null, alternate: '—' };
    if (mode === 'qfe') reading.alternate = 'QFE';
    else if (mode && unit && result[commandId]) {
      reading = mode === 'std' ? { value: null, dashed: true, commandId } : { ...result[commandId], commandId };
    } else if (mode && unit === 'hPa' && !result[hpa]) {
      // Some aircraft report hPa but only support inHg entry.
      const pressure = read(base + 'hpa');
      reading.alternate = mode === 'qnh' && Number.isFinite(pressure) ? pressure + ' hPa' : 'hPa';
    }
    if (result[hpa]) result[hpa] = reading;
    if (result[inches]) result[inches] = reading;
  }
}

function readSwitches(result, instruments, read, controls) {
  for (const { id, field, states, statusField, labels } of Object.values(instruments || {})) {
    if (!field) continue;
    const value = read(field);
    const input = controls.getAircraftCommand(id)?.input;
    if (input?.kind === 'enum') {
      const choice = states ? states[value] : value;
      if (input.values.includes(choice)) result[id] = { value: choice };
    } else if (typeof value === 'boolean') {
      const state = statusField && read(statusField);
      const position = state != null && labels && Object.hasOwn(labels, state) ? labels[state] : null;
      result[id] = position ? { value, position, text: position } : { value };
    }
  }
}

// Studio values are illustrative only. Keep flight stores, telemetry and
// freshness subscriptions out of the design workspace.
function designReadings(catalogue, template) {
  const samples = {
    'flightGuidance.heading.set': 245, 'flightGuidance.altitude.set': 3000, 'flightGuidance.speed.set': 180,
    'flightGuidance.verticalSpeed.set': -800, 'flightGuidance.course.captain': 247, 'flightGuidance.course.firstOfficer': 247,
    'flightGuidance.autopilot1.set': true, 'flightGuidance.autopilot1.engage': true, 'flightGuidance.headingSelect.engage': true,
    'flightGuidance.speed.engage': true, 'flightGuidance.verticalSpeed.engage': true,
    'flightGuidance.flightDirectorCaptain.set': true, 'flightGuidance.flightDirectorFirstOfficer.set': true,
    'flightGuidance.headingReference.set': 'hdg',
    'navigation.captain.mode': 'arc', 'navigation.firstOfficer.mode': 'nav',
    'navigation.captain.range': '40', 'navigation.firstOfficer.range': '20',
    'baro.captain.qnhHpa': 1016, 'baro.firstOfficer.qnhHpa': 1016,
    'baro.captain.std': false, 'baro.firstOfficer.std': false,
    'flightGuidance.autothrottleArm.set': true, 'surfaces.gear.set': 'up', 'surfaces.flaps.set': '1',
    'flightGuidance.autothrottleArmLeft.set': true, 'flightGuidance.autothrottleArmRight.set': true,
    'flightGuidance.autothrust.set': true, 'flightGuidance.verticalReference.set': 'vs',
    'surfaces.spoilersArmed.set': true, 'lights.landing.set': true, 'lights.beacon.set': true,
  };
  const instruments = computed(() => {
    const values = {};
    for (const { id, input } of Object.values(catalogue.aircraftCommandCatalogue.commands)) {
      if (id.startsWith('configuration.lighting.')) {
        values[id] = { value: 50, text: '50%' };
        continue;
      }
      const receiver = /^radios\.((?:com|nav)[12])\.(swap|setStandby|switchTo)$/.exec(id);
      if (receiver) {
        const [active, standby] = sampleChannels[receiver[1]];
        const digits = receiver[1].startsWith('com') ? 3 : 2;
        values[id] = receiver[2] === 'swap' ? { active: active.toFixed(digits), standby: standby.toFixed(digits) }
          : { value: receiver[2] === 'setStandby' ? standby : active };
        continue;
      }
      if (template?.value?.instruments[id]?.field === null && input.kind === 'none') continue;
      let value = samples[id];
      if (input.kind === 'boolean') value = value === true;
      if (input.kind === 'enum' && !input.values.includes(value)) value = input.values[0];
      if (input.kind === 'number' && (value < input.min || value > input.max)) continue;
      if (value != null) values[id] = { value, mode: 'selected' };
    }
    return values;
  });
  const readings = computed(() => Object.fromEntries(Object.entries(instruments.value)
    .filter(([, reading]) => reading.value != null)
    .map(([id, { value }]) => [id, typeof value === 'boolean' ? (value ? 'On' : 'Off') : String(value)])));
  return { instruments, readings, refreshReadings() {} };
}

export function usePanelReadings(visible, template, designCatalogue = null) {
  if (designCatalogue) return designReadings(designCatalogue, template);
  const aircraft = useAircraftSpecificStore();
  const flight = useFlightStore();
  const library = useAircraftPanelsStore();
  const controls = useAircraftControlsStore();
  const indicated = computed(() => Object.values(controls.aircraftCommandCatalogue.commands)
    .filter(command => command.indication || command.dial));
  const presets = computed(() => Object.values(controls.aircraftCommandCatalogue.commands)
    .filter(command => command.kind === 'preset'));
  const now = ref(Date.now());
  const refreshReadings = () => { now.value = Date.now(); };

  // General telemetry carries no profile key. Never reuse a previous
  // profile's gear, flaps or spoiler sample after a session change.
  let surfaceSince = Date.now();
  watch(() => [library.profileKey, library.profileRevision, library.canRead, flight.mode], () => {
    surfaceSince = Date.now();
  }, { flush: 'sync' });
  watch(visible, (active, _, cleanup) => {
    if (!active) return;
    refreshReadings();
    const timer = setInterval(refreshReadings, 500);
    cleanup(() => clearInterval(timer));
  }, { immediate: true });

  const instruments = computed(() => {
    if (!visible.value) return {};
    const at = Math.max(now.value, Date.now());
    if (aircraft.activeProfileKey !== controls.aircraftCommandCatalogue.profileKey || aircraft.activeProfileRevision !== library.profileRevision) {
      const radios = {};
      readRadios(radios, controls, () => null, at);
      return radios;
    }
    const read = id => freshAircraftValue(aircraft, id, at);
    const hasValue = id => Object.hasOwn(aircraft.values, id);
    const hasField = id => hasValue(id) || aircraft.unavailable.includes(id);
    const matches = (id, expected) => !hasField(id) || read(id) === expected;
    const fields = { read, hasValue, hasField, matches };
    const recent = time => flight.mode === 'live' && Number.isFinite(time)
      && time > surfaceSince && at >= time && at - time <= 2000;

    const result = readGuidance(fields);
    readSwitches(result, template?.value?.instruments, read, controls);
    for (const [id, field] of switchFields) {
      const value = read(field);
      if (typeof value === 'boolean') result[id] = { value };
    }
    const surfaces = readSurfaces(fields, flight.telemetry, recent, controls.getAircraftCommand('surfaces.flaps.set'));
    Object.assign(result, surfaces);
    for (const command of indicated.value) {
      const reading = command.dial ? readDial(command, read) : readIndication(command, read);
      if (reading) result[command.id] = reading;
      else delete result[command.id];
    }
    readBarometers(result, fields, controls);
    readRadios(result, controls, read, at);
    for (const command of presets.value) result[command.id] = panelPresetReading(command, aircraft, controls, at);
    const arm = result['surfaces.spoilersArmed.set'];
    const brake = result['surfaces.spoilers.set'];
    if (arm?.value === true && brake?.value === 'retracted') {
      result['surfaces.spoilers.set'] = { position: 'Armed', text: 'Armed' };
    }
    if (typeof arm?.value === 'boolean') arm.text = arm.value ? 'Armed' : 'Disarmed';
    for (const [id, unit] of [['flightGuidance.heading.set', '°'], ['flightGuidance.altitude.set', ' ft']]) {
      const dial = result[id];
      if (dial) dial.text = 'Window ' + (dial.value == null ? '—' : dial.value + unit);
    }
    return result;
  });

  const readings = computed(() => Object.fromEntries(Object.entries(instruments.value)
    .filter(([, reading]) => reading.text).map(([id, reading]) => [id, reading.text])));
  return { instruments, readings, refreshReadings };
}
