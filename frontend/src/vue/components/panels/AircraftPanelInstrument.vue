<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { canHoldToActivate, isPanelButton, requiresPanelHold } from '../../../aircraft/panels/panel-layout.js';
import { aircraftCommandDraftKey, aircraftCommandInput, aircraftCommandValueLabel } from '../../../aircraft/controls/command-input.js';
import { pendingBrightnessPreset, sharesDimmers } from '../../../aircraft/panels/preset-presentation.js';
import { formatSquawk } from '../../../aircraft/avionics/transponder.js';
import { usePanelWorkspace } from '../../stores/aircraft/aircraft-panels.js';

const props = defineProps({
  command: Object, label: String, instrument: Object, reading: Object, face: String, box: Array,
  preview: Boolean, unavailable: Boolean, busy: Boolean, hold: Boolean, separateStandby: Boolean,
});
const emit = defineEmits(['apply']);
const { controls, studio, library } = usePanelWorkspace();
const id = computed(() => props.command?.id);
// Keep the saved tile stable when the observed mode, unit or scale changes.
const targetCommand = computed(() => {
  const selected = props.reading?.commandId;
  if (!selected) return props.command?.dial?.scaleField ? null : props.command;
  const command = controls.getAircraftCommand(selected);
  if (!command || !props.command?.dial?.scaleField) return command;
  const current = props.reading.value;
  if (aircraftCommandInput(command.input, current)) return command;
  // A known coarse scale can leave the dial between detents. Only the
  // base command can prepare the finer scale before moving from there.
  const base = props.command.input;
  return base.step < command.input.step && aircraftCommandInput(base, current) ? props.command : null;
});
const input = computed(() => {
  const spec = targetCommand.value?.input ?? props.command?.input;
  // Keep channel steps, typed values and the top of the tuning range on the
  // selected 25 kHz channel grid. The backend still validates the request.
  return spec?.units === 'com-megahertz' && props.reading?.spacing === 0
    ? { ...spec, step: 0.025, max: 136.975 } : spec;
});
const inches = computed(() => input.value?.units === 'inhg');
const dialogLabel = computed(() => (inches.value || input.value?.units === 'hpa') && targetCommand.value ? targetCommand.value.label : props.label);
const standard = computed(() => /^baro\.(captain|firstOfficer)\.std$/.test(id.value));
const legend = computed(() => props.instrument?.legend);
const number = computed(() => input.value?.kind === 'number');
const preset = computed(() => props.command?.kind === 'preset');
const brightness = computed(() => preset.value && number.value && id.value.startsWith('configuration.lighting.'));
const tall = computed(() => props.box[3] === 2);
const metal = computed(() => props.face === 'cockpit');
const gear = computed(() => id.value === 'surfaces.gear.set' && input.value.kind === 'enum');
const flaps = computed(() => id.value === 'surfaces.flaps.set' && input.value.kind === 'enum');
const flapLever = computed(() => flaps.value && metal.value && tall.value && props.box[2] > 1);
const heading = computed(() => id.value === 'flightGuidance.heading.set');
const vertical = computed(() => id.value === 'flightGuidance.verticalSpeed.set');
const course = computed(() => id.value === 'flightGuidance.course.captain' || id.value === 'flightGuidance.course.firstOfficer');
const mach = computed(() => id.value === 'flightGuidance.mach.set');
const momentary = computed(() => input.value?.kind === 'none');
const lamp = computed(() => isPanelButton(id.value, input.value?.kind));
const radio = computed(() => /^radios\.(nav|com)([12])\.(\w+)$/.exec(id.value));
const vhf = computed(() => input.value?.units === 'com-megahertz');
const transfer = computed(() => radio.value?.[3] === 'swap');
const receiver = computed(() => radio.value && (radio.value[1] === 'com' ? 'VHF ' : 'NAV ') + radio.value[2]);
const shortNames = {
  'baro.captain.qnhHpa': 'QNH 1', 'baro.captain.qnhInHg': 'QNH 1', 'baro.captain.std': 'STD 1',
  'baro.firstOfficer.qnhHpa': 'QNH 2', 'baro.firstOfficer.qnhInHg': 'QNH 2', 'baro.firstOfficer.std': 'STD 2',
  'flightGuidance.speed.set': 'Speed', 'flightGuidance.heading.set': 'Heading',
  'flightGuidance.altitude.set': 'Altitude', 'flightGuidance.verticalSpeed.set': 'Vertical speed',
  'flightGuidance.autopilot1.set': 'AP 1', 'flightGuidance.autopilot1.engage': 'AP 1',
  'flightGuidance.approach.set': 'APPR', 'flightGuidance.approach.engage': 'APPR',
  'flightGuidance.localizer.set': 'LOC', 'flightGuidance.localizer.engage': 'LOC',
  'surfaces.flaps.set': 'Flaps', 'surfaces.gear.set': 'Gear', 'surfaces.spoilersArmed.set': 'Spoiler arm',
  'surfaces.spoilers.set': 'Speedbrake', 'surfaces.parkingBrake.set': 'Park brake',
  'surfaces.autobrakeArmed.set': 'Auto BRK',
  'lights.runwayTurnoff.set': 'Turnoff', 'lights.navLogoMode.set': 'NAV & logo', 'lights.positionMode.set': 'Position & strobe',
  'lights.strobeMode.set': 'Strobe', 'lights.noseMode.set': 'Nose', 'lights.logoMode.set': 'Logo', 'lights.navMode.set': 'NAV',
  'configuration.apu.start': 'APU start', 'systems.engineMode.set': 'Engine mode',
  'flightGuidance.course.setBoth': 'Both courses', 'radios.nav.setBothActive': 'Both NAV active',
  'cabin.seatBelts.set': 'Seat belts', 'cabin.noSmoking.set': 'No smoking', 'cabin.noMobile.set': 'No mobile',
  'systems.engineManualStart1.set': 'Manual start 1', 'systems.engineManualStart2.set': 'Manual start 2',
  'systems.engineBleed1.set': 'ENG 1 bleed', 'systems.engineBleed2.set': 'ENG 2 bleed',
  'systems.engineBleed3.set': 'ENG 3 bleed', 'systems.engineBleed4.set': 'ENG 4 bleed',
  'systems.engineAntiIce1.set': 'ENG 1 anti-ice', 'systems.engineAntiIce2.set': 'ENG 2 anti-ice',
  'systems.wingAntiIce.set': 'Wing anti-ice', 'systems.apuGenerator.set': 'APU GEN',
};
const name = computed(() => {
  if (radio.value) {
    const op = { setStandby: 'STBY', switchTo: 'Active', mhzDown: '−1', mhzUp: '+1', khzDown: '−0.05', khzUp: '+0.05' };
    return [receiver.value, op[radio.value[3]]].filter(Boolean).join(' ');
  }
  return legend.value || shortNames[id.value] || props.label;
});
const abbreviations = {
  'flightGuidance.course.captain': 'CRS L', 'flightGuidance.course.firstOfficer': 'CRS R',
  'flightGuidance.heading.set': 'HDG', 'flightGuidance.altitude.set': 'ALT', 'flightGuidance.verticalSpeed.set': 'V/S',
};
const modeState = computed(() => {
  if (props.reading?.position) return ', ' + props.reading.position;
  if (!props.instrument?.field || !momentary.value) return '';
  if (value.value === true) return ', active';
  return value.value === false ? ', inactive' : ', state unknown';
});
const unit = computed(() => ({ degrees: '°', feet: 'ft', knots: 'kt', 'feet-per-minute': 'fpm',
  'com-megahertz': 'MHz', megahertz: 'MHz', percent: '%', hpa: 'hPa', inhg: 'inHg', 'inches-hg': 'inHg' }[input.value?.units] || input.value?.units || ''));
const modeTarget = computed(() => /^flightGuidance\.(speed|heading|altitude)\.set$/.test(id.value));
const observedMode = computed(() => modeTarget.value && modes.value.length ? props.reading?.mode : null);
// Vertical selector presses are separate actions, with no managed/selected
// state to infer. The other knobs share one typed mode command per dial.
const modes = computed(() => {
  if (vertical.value) {
    return ['Push', 'Pull'].map(verb => ({
      verb, command: library.layoutCommands['flightGuidance.verticalSelector.' + verb.toLowerCase()],
    })).filter(({ command }) => command?.kind === 'action' && command.input.kind === 'none');
  }
  if (!modeTarget.value) return [];
  const command = library.layoutCommands[id.value.replace('.set', 'Mode.set')];
  if (command?.kind !== 'action' || command.input.kind !== 'enum'
      || !['managed', 'selected'].every(v => command.input.values.includes(v))) return [];
  return [{ verb: 'Push', state: 'Managed', key: 'managed', command },
    { verb: 'Pull', state: 'Selected', key: 'selected', command }];
});
const value = computed(() => props.reading?.value ?? null);
const canScrub = computed(() => props.box[2] === 2 && props.box[3] === 1 && Number.isFinite(value.value)
  && (modeTarget.value || vertical.value || course.value || input.value?.units === 'hpa' || inches.value));
const autobrake = computed(() => id.value === 'surfaces.autobrakeArmed.set');
const directSwitch = computed(() => (autobrake.value || !!props.instrument?.toggle) && input.value?.kind === 'boolean');
const pushbutton = computed(() => directSwitch.value && (autobrake.value || props.instrument.toggle === 'button'));
const switchKnown = computed(() => typeof value.value === 'boolean');
const reason = computed(() => {
  if (studio) return '';
  if (!props.command) return 'Unavailable';
  if (standard.value && !switchKnown.value) return 'Waiting for barometer mode';
  if (!targetCommand.value) return 'Waiting for a matching dial scale';
  if (props.command.kind === 'preset') {
    if (!props.reading) return 'Waiting for aircraft';
    if (props.reading.reason) return props.reading.reason;
  } else if (requiresPanelHold(id.value) && value.value == null) return 'Waiting for switch position';
  if (radio.value && !props.reading?.ready) return 'Waiting for radio frequencies';
  return controls.commandUnavailableReason(targetCommand.value.id) || (directSwitch.value && !switchKnown.value ? 'Waiting for switch position' : '');
});
const disabled = computed(() => props.preview || props.busy || props.reading?.locked === true || !!reason.value);
const alternate = computed(() => props.command?.dial && !props.reading ? '—' : props.reading?.alternate);
const pending = computed(() => !props.preview && !studio && controls.isCommandPending('aircraft-command:' + targetCommand.value?.id));
const guarded = computed(() => (props.hold || props.instrument?.toggle === 'hold' || requiresPanelHold(id.value))
  && canHoldToActivate(props.command));
const pressLabel = computed(() => {
  if ((legend.value || standard.value) && value.value === true) return 'Active';
  if (!guarded.value) return 'Press';
  return armed.value ? 'Release' : 'Hold';
});
const phrase = computed(() => targetCommand.value && controls.commandVoiceExample(targetCommand.value));
const hint = computed(() => {
  const voice = phrase.value ? 'Say “' + phrase.value + '”' : '';
  const hold = guarded.value ? 'Hold to activate' : '';
  if (!preset.value) return reason.value || hold || voice || props.label;
  return [props.label, reason.value, props.command.description, hold, voice].filter(Boolean).join('\n');
});
const presetCaption = computed(() => {
  if (pending.value) return 'Applying…';
  if (reason.value || props.reading?.text) return reason.value || props.reading.text;
  if (id.value.startsWith('configuration.cockpit.')) return props.command.description;
  if (id.value.startsWith('user.preset.') && phrase.value) return 'Say “' + phrase.value + '”';
  return '';
});
const choices = computed(() => input.value?.kind === 'boolean' ? [true, false] : input.value?.values || []);
const selector = computed(() => !!legend.value && input.value?.kind === 'enum');
const switchPositions = computed(() => tall.value && !gear.value && !flaps.value && !selector.value
  && input.value?.kind === 'enum' && choices.value.length <= 3);
const detentIndex = computed(() => choices.value.indexOf(value.value));
function optionLabel(v) {
  if (v == null) return '—';
  if (selector.value) return props.instrument.labels?.[v] || String(v).toUpperCase() + (props.instrument.suffix || '');
  if (id.value === 'surfaces.spoilersArmed.set') return v ? 'Arm' : 'Disarm';
  return typeof v === 'boolean' ? (v ? 'On' : 'Off') : aircraftCommandValueLabel(v);
}
const positions = computed(() => gear.value ? ['up', 'down'] : choices.value);
// The labelled ends can select an explicit position even when there is
// no fresh reading. The centre needs a known position to reverse.
const opposite = computed(() => {
  const [first, second] = positions.value;
  if (value.value === first) return second;
  if (value.value === second) return first;
  return null;
});
const dialog = ref(null), entry = ref(null), target = ref(''), turning = ref(null);
const requested = shallowRef(null);
const proposal = computed(() => turning.value ?? requested.value?.target ?? null);
// A live slider follows the aircraft until a pilot edits the target. Empty
// input is an invalid draft, never an instruction to apply the live mean.
const edited = ref(false);
const presetTarget = computed({
  get: () => brightness.value && !edited.value ? proposal.value ?? value.value ?? '' : target.value,
  set: raw => { edited.value = true; target.value = raw; },
});
const targetInput = computed(() => aircraftCommandInput(input.value, presetTarget.value));
// A second turn can start after dispatch but before the next aircraft sample.
const dialBase = computed(() => requested.value?.target ?? value.value);
const shown = computed(() => proposal.value ?? value.value);
const displayValue = computed(() => inches.value && Number.isFinite(shown.value) ? numericText(shown.value) : shown.value);
// Other instruments also blank their numeric value, e.g. QNH in STD.
const verticalWindow = computed(() => vertical.value || id.value === 'flightGuidance.flightPathAngle.set');
const dashed = computed(() => (modeTarget.value || mach.value || verticalWindow.value) && props.reading?.dashed && proposal.value == null);
const windowLabel = computed(() => {
  if (alternate.value) return name.value + ' unavailable, ' + (alternate.value === '—' ? 'unknown' : alternate.value);
  const display = dashed.value ? 'dashes' : (displayValue.value ?? 'unknown') + ' ' + unit.value;
  return name.value + ' ' + display + ', set target';
});
const digits = computed(() => {
  if (dashed.value && verticalWindow.value) return '-----';
  if (!Number.isFinite(shown.value)) return '---';
  if (radio.value) return shown.value.toFixed(radio.value[1] === 'com' ? 3 : 2);
  if (mach.value) return shown.value.toFixed(props.instrument?.precision ?? 2).replace(/^0/, '');
  const width = heading.value || course.value ? 3 : id.value === 'flightGuidance.altitude.set' ? 5 : 1;
  return String(displayValue.value).padStart(width, '0');
});
const strokes=['0,1 2,0 16,0 18,1 15,4 3,4','18,2 19,4 19,15 17,17 15,15 15,5','17,19 19,21 19,32 18,34 15,31 15,21','1,35 4,32 15,32 18,35 16,36 3,36','0,21 2,19 4,21 4,31 1,34 0,32','0,4 1,2 4,5 4,15 2,17 0,15','1,18 4,16 15,16 18,18 15,20 4,20'];
const glyphs=['012345','12','01643','01623','5612','05623','056432','012','0123456','012356'];

const angle = computed(() => (shown.value ?? 0) * (heading.value ? 1 : 11 / (input.value?.step || 1)));
const flapIndex = computed(() => choices.value.indexOf(shown.value));
const current = computed(() => {
  if (!number.value || !Number.isFinite(value.value)) return optionLabel(value.value);
  const suffix = unit.value && !['°', '%'].includes(unit.value) ? ' ' + unit.value : unit.value;
  return numericText(value.value) + suffix;
});
const wheelPitch = 10;
const tapSlop = 4, dragThreshold = 8, engageMs = 150, holdMs = 600;
const touching = ref(false), armed = ref(false), holding = ref(false);
let pointer = null, suppressClick = false;
function stop() {
  if (!pointer) return;
  clearTimeout(pointer.timer);
  pointer.listeners.abort();
  if (!pointer.key && pointer.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
  pointer = null;
  turning.value = null;
  touching.value = armed.value = holding.value = false;
}
function lostCapture(event) {
  if (event.target === pointer?.element) abandon();
}
function abandon() {
  if (!pointer) return;
  suppressClick = true;
  if (pointer.wheel) target.value = pointer.draft;
  stop();
}
function clearRequest() {
  clearTimeout(requested.value?.timer);
  requested.value = null;
}
function cancelAdjustment() {
  abandon();
  clearRequest();
}
function cancel() {
  cancelAdjustment();
  dialog.value?.close();
  edited.value = false;
  target.value = '';
}
function closed() {
  if (dialog.value?.open) return;
  stop();
  target.value = '';
}
const binding = computed(() => aircraftCommandDraftKey(controls.aircraftCommandCatalogue, targetCommand.value?.id));
const modeBinding = computed(() => modes.value.map(({ command }) =>
  aircraftCommandDraftKey(controls.aircraftCommandCatalogue, command.id)).join());
watch([binding, modeBinding, alternate, () => props.reading?.locked, () => props.preview, () => !studio && controls.availability.enabled], cancel);
watch(() => !studio && brightness.value && pendingBrightnessPreset(controls), next => {
  if (!next || !sharesDimmers(props.command, next)) return;
  // Our own send already staged a target. A later voice command or another
  // slider using any of the same dimmers supersedes the local draft.
  if (next.id !== id.value || !requested.value || requested.value.timer) cancel();
}, { flush: 'sync' });
// Changing the radio channel spacing invalidates the old dial grid. Keep
// the editor open so a typed frequency can be checked against the new grid.
watch(() => props.reading?.spacing, cancelAdjustment, { flush: 'sync' });
// A change in screen size can move the dial under a held finger.
watch([() => props.box.join(','), () => props.face, guarded, disabled], abandon, { flush: 'sync' });
watch([value, () => props.busy], ([reading, busy], [previous]) => {
  const request = requested.value;
  // On a quick reversal the old sample can already equal the new target.
  // Releasing the command lock alone is not a new observation.
  if (request && (reading == null || (reading !== previous && reading === request.target) || (!busy && !request.timer))) clearRequest();
  if (pointer && !pointer.wheel && pointer.start !== dialBase.value) abandon();
}, { flush: 'sync' });
onBeforeUnmount(cancel);
function numericText(n) {
  if (inches.value) return n.toFixed(2);
  return input.value.units === 'squawk' ? formatSquawk(n) : String(n);
}
function open(raw = dialBase.value) {
  if (disabled.value || !dialog.value || dialog.value.open) return;
  if (number.value && Number.isFinite(raw)) target.value = numericText(raw);
  else target.value = flaps.value ? raw ?? '' : '';
  dialog.value.showModal();
}
function enterNumber() {
  open();
  // Only a deliberate tap on the digits should bring up the software keyboard.
  const field = entry.value;
  if (!field) return;
  field.focus({ preventScroll:true });
  nextTick(() => { if (field === document.activeElement) field.select(); });
}
// Nudges, the knob and the thumbwheel must all land on the same valid positions.
function stepped(base, amount) {
  const { min, max, step } = input.value;
  if (input.value.units === 'squawk') {
    const code = Number.parseInt(String(base), 8) + amount;
    return Number(Math.min(0o7777, Math.max(0, code)).toString(8));
  }
  const next = Number((base + amount * step).toFixed(7));
  return (heading.value || course.value) && min === 0 && max === 359
    ? ((next % 360) + 360) % 360 : Math.min(max, Math.max(min, next));
}
function adjusted(base, amount, wholeMHz = false) {
  if (!vhf.value) return stepped(base, amount);
  if (wholeMHz) {
    // Preserve the channel suffix, including at the ends of the band.
    const next = Number((base + amount).toFixed(3));
    return aircraftCommandInput(input.value, next) ? next : base;
  }
  // The 5 kHz grid skips one channel at each 25 kHz boundary.
  const direction = Math.sign(amount);
  let channel = base;
  for (let i = 0; i < Math.abs(amount); i++) {
    const next = stepped(channel, direction);
    if (next === channel) break;
    channel = aircraftCommandInput(input.value, next) ? next : stepped(next, direction);
  }
  return channel;
}
function step(amount, inside = false, wholeMHz = false) {
  if (disabled.value) return;
  const base = inside ? targetInput.value?.value : dialBase.value;
  if (base == null) return;
  const next = adjusted(base, amount, wholeMHz);
  if (inside) target.value = numericText(next);
  else sendAdjustment(next);
}
function tapWheel(event) {
  if (suppressClick || !event.detail) return;
  const rect = event.currentTarget.getBoundingClientRect();
  step(event.clientX < rect.left + rect.width / 2 ? -1 : 1, true);
}
function adjustKey(event) {
  if (disabled.value) return;
  switch (event.key) {
    case 'ArrowRight': case 'ArrowUp': step(1, true); break;
    case 'ArrowLeft': case 'ArrowDown': step(-1, true); break;
    case 'Home': target.value = numericText(input.value.min); break;
    case 'End': target.value = numericText(input.value.max); break;
    default: return;
  }
  event.preventDefault();
}
function detent(track, x) {
  const fraction = Math.min(1, Math.max(0, (x - track.left) / track.width));
  return choices.value[Math.round(fraction * (choices.value.length - 1))];
}
function sendAdjustment(next, start = dialBase.value) {
  if (next == null || next === start || value.value == null || disabled.value) return;
  apply(number.value ? numericText(next) : next);
}
// Command delivery and aircraft observations arrive independently. Keep the
// labelled target through one publication interval without extending busy or
// treating a successful send as a reading. Only this request can retire it.
function showTarget(next) {
  clearRequest();
  const request = { target:next, timer:null };
  requested.value = request;
  nextTick(() => {
    if (requested.value === request && !props.busy && !request.timer) clearRequest();
  });
  return result => {
    if (requested.value !== request) return;
    if (!result?.ok) return clearRequest();
    request.timer = setTimeout(() => {
      if (requested.value === request) clearRequest();
    }, 1500);
  };
}
// Protected switches execute only from a completed hold, never from the
// browser's follow-up click. Keep keyboard and pointer activation equivalent.
function activation(raw) {
  if (!guarded.value) return { click: event => apply(raw, targetCommand.value, event) };
  return {
    pointerdown: event => down(event, { raw }),
    keydown(event) {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) down(event, { raw });
    },
  };
}
function engage() {
  armed.value = true;
  if (pointer.touch) library.pulse();
}
function repeatStep() {
  // Accelerate the preview only. One release sends one final target.
  suppressClick = true;
  const base = turning.value ?? pointer.start;
  const next = adjusted(base, pointer.nudge, pointer.wholeMHz);
  if (next === base) return;
  turning.value = next;
  pointer.repeats++;
  const delay = pointer.repeats <= 4 ? 160 : pointer.repeats <= 12 ? 90 : 50;
  pointer.timer = setTimeout(repeatStep, delay);
}
function down(event, protection = null) {
  const key = event.type === 'keydown' ? event.key : null;
  if ((!key && (!event.isPrimary || event.button !== 0)) || disabled.value || pointer) return;
  suppressClick = false;
  const grip = event.target.closest('button, .thumbwheel');
  if (!grip || grip.disabled) return;
  const wheel = grip.classList.contains('thumbwheel');
  if (wheel && !targetInput.value) return;
  const touch = event.pointerType === 'touch';
  const scrub = grip.classList.contains('scrub');
  const dial = scrub || grip.classList.contains('rotor');
  const track = grip.querySelector('.groove')?.getBoundingClientRect();
  const listeners = new AbortController();
  const { signal } = listeners;
  const capture = { signal, capture: true };
  pointer = { id: event.pointerId, key, touch, x: event.clientX, y: event.clientY, element: grip,
    start: wheel ? targetInput.value.value : dialBase.value, wheel, draft: target.value, dial, scrub, track,
    protection, nudge: Number(grip.dataset.nudge ?? grip.dataset.mhz), wholeMHz: grip.hasAttribute('data-mhz'), repeats: 0, listeners };
  if (key) {
    window.addEventListener('keyup', up, capture);
    grip.addEventListener('blur', abandon, { signal });
  } else {
    if (dial || track || wheel || protection || pointer.nudge) {
      grip.setPointerCapture(event.pointerId);
      grip.addEventListener('lostpointercapture', lostCapture, { signal });
    }
    window.addEventListener('pointerup', up, capture);
    window.addEventListener('pointercancel', up, capture);
    window.addEventListener('pointermove', move, capture);
  }
  window.addEventListener('pointerdown', abandon, capture);
  for (const eventName of ['blur', 'pagehide', 'resize', 'orientationchange']) {
    window.addEventListener(eventName, abandon, { signal });
  }
  document.addEventListener('visibilitychange', abandon, { signal });
  if (protection) {
    holding.value = true;
    pointer.timer = setTimeout(engage, holdMs);
  } else if (pointer.nudge && Number.isFinite(pointer.start)) {
    pointer.timer = setTimeout(repeatStep, 400);
  } else if ((dial || track) && pointer.start != null) {
    touching.value = true;
    if (!touch) engage();
    else if (scrub) pointer.timer = setTimeout(engage, engageMs);
  }
}
// Compact readouts and the flap rail leave vertical swipes to the page.
function onTouchMove(event) {
  if ((pointer?.scrub || pointer?.track) && !pointer.horizontal) return;
  if (touching.value && armed.value && event.cancelable) event.preventDefault();
}
function move(e) {
  if (pointer?.id !== e.pointerId) return;
  const dx = e.clientX - pointer.x, dy = pointer.y - e.clientY;
  const distanceFromStart = Math.max(Math.abs(dx), Math.abs(dy));
  // An interrupted slide can be too short for a step but too far for a tap.
  if (pointer.scrub && distanceFromStart > tapSlop) pointer.moved = true;
  if (distanceFromStart < dragThreshold && (!suppressClick || pointer.nudge)) return;
  if (pointer.protection || pointer.nudge) return abandon();
  suppressClick = true;
  if (!pointer.track && ((!pointer.dial && !pointer.wheel) || !Number.isFinite(pointer.start))) return;
  // Lock to the initial stroke. Thumb drift must never add to or undo the turn.
  pointer.horizontal ??= pointer.wheel || Math.abs(dx) > Math.abs(dy);
  if ((pointer.scrub || pointer.track) && !pointer.horizontal) return abandon();
  if ((pointer.dial || pointer.track) && !armed.value) {
    clearTimeout(pointer.timer);
    engage();
  }
  if (pointer.track) {
    turning.value = pointer.track.width && Math.abs(dx) >= dragThreshold ? detent(pointer.track, e.clientX) : null;
    return;
  }
  const distance = pointer.horizontal ? dx : dy;
  const pitch = pointer.wheel || pointer.scrub || pointer.touch ? wheelPitch : 5;
  const amount = Math.abs(distance) < dragThreshold ? 0 : Math.sign(distance) * Math.round(Math.abs(distance) / pitch);
  const next = adjusted(pointer.start, amount);
  if (pointer.wheel) target.value = numericText(next);
  else turning.value = next;
}
function up(e) {
  if (!pointer || pointer.id !== e.pointerId || (pointer.key && pointer.key !== e.key)) return;
  if (e.type === 'pointercancel') return abandon();
  // On a busy phone even a long swipe may arrive as just down and up.
  // A release away from a held switch or nudge must cancel it too.
  if (!pointer.key) {
    move(e);
    if (!pointer) return;
  }
  const { protection, start, nudge } = pointer;
  const ready = armed.value;
  // A short tap, like a hold, steps from the value seen at pointerdown
  // even if the previous target expires while the button is pressed.
  const staged = turning.value ?? (nudge && Number.isFinite(start) ? adjusted(start, nudge, pointer.wholeMHz) : null);
  if (nudge || (pointer.scrub && (pointer.moved || (pointer.touch && ready)))) suppressClick = true;
  stop();
  if (protection && ready) apply(protection.raw);
  else if (staged != null) sendAdjustment(staged, start);
}
function preventDragClick(e) {
  if (!suppressClick || (!e.detail && !e.pointerType)) return;
  suppressClick = false;
  e.preventDefault();
  e.stopPropagation();
}
function apply(raw, command = targetCommand.value, event) {
  if (disabled.value || !command || pointer) return;
  if (command === targetCommand.value && alternate.value) return;
  if (directSwitch.value && raw === value.value) return;
  const typed = aircraftCommandInput(command === targetCommand.value ? input.value : command.input, raw);
  if (!typed) return;
  dialog.value?.close();
  if (event?.pointerType === 'touch') library.pulse();
  const canPreview = number.value ? Number.isFinite(value.value) : flapLever.value && value.value != null;
  // A reversal may match the last sample even though the previous turn is
  // still in flight. Give each accepted input its own target and result.
  const onResult = command === targetCommand.value && canPreview
    ? showTarget(typed.value) : undefined;
  if (brightness.value) edited.value = false;
  emit('apply', command, typed, onResult);
}
</script>

<template>
  <div class="instrument" :class="[metal ? 'metal' : 'flat', { guidance: legend, course, heading, mach, vertical: vertical && !modes.length,
    'push-pull': modes.length, guarded, holding, armed, touching }]"
    :style="{ '--hold-time': holdMs + 'ms' }">
    <div v-if="unavailable" class="face unavailable" :title="label + ' unavailable'">
      <span class="lbl">{{ name }}</span>
      <small>Unavailable</small><span aria-hidden="true" class="unavailable-mark">—</span>
    </div>
    <!-- Grid sizing depends on the instrument parts. Keep the disabled preview
         in the DOM for those selectors while the live route is unavailable. -->
    <div v-if="command" v-show="!unavailable" class="face" :class="{ num: number && !preset, preset, unknown: value == null, turning: proposal != null, 'switch-face': directSwitch }"
      :inert="preview" :title="hint"
      @pointerdown="down" @click.capture="preventDragClick">
      <form v-if="preset && number" class="preset-target" @submit.prevent="apply(presetTarget)">
        <span class="lbl">{{ name }}</span>
        <template v-if="brightness">
          <span class="observed" :data-panel-current="id">Current {{ reading?.text || '—' }}</span>
          <small v-for="field in reading?.switches" :key="field.fieldId">{{ field.label }} {{ field.position }}</small>
          <input v-model="presetTarget" type="range" :min="input.min" :max="input.max" :step="input.step"
            :data-panel-brightness="id" :aria-label="label + ' target percentage'" :disabled="disabled" />
        </template>
        <small v-else>{{ input.min }}–{{ input.max }} {{ unit }}</small>
        <div class="preset-entry">
          <label>
            <input v-model="presetTarget" :aria-label="label + ' target'" :data-panel-target="id" :disabled="disabled"
              :aria-invalid="edited && !targetInput" placeholder="Target" maxlength="18" autocomplete="off"
              :inputmode="input.step < 1 ? 'decimal' : 'numeric'" @focus="$event.target.select()" />
            <span v-if="brightness">%</span>
          </label>
          <button type="submit" :data-panel-apply="id" :aria-label="'Apply ' + label" :aria-description="hint"
            :disabled="disabled || !targetInput">{{ pending ? 'Wait' : 'Apply' }}</button>
        </div>
        <small v-if="reason" class="preset-reason">{{ reason }}</small>
      </form>
      <template v-else-if="number">
        <template v-if="metal"><i class="bolt" aria-hidden="true"></i><i class="bolt tr" aria-hidden="true"></i></template>
        <span class="lbl" :class="{ 'with-mode': observedMode && proposal == null }">
          <template v-if="proposal != null">{{ canScrub ? 'Target ' + digits : 'Target' }}</template>
          <template v-else-if="legend && abbreviations[id]">
            <span class="wide-name">{{ name }}</span><span class="brief-name">{{ abbreviations[id] }}</span>
          </template>
          <template v-else>{{ name }}</template>
          <small v-if="observedMode && proposal == null" class="dial-mode">{{ observedMode }}</small>
        </span>
        <button type="button" class="read" :class="{ frequency: radio, long: digits.length > 3, scrub: canScrub, managed: reading?.mode === 'managed' && modes.length }"
          :disabled="disabled || !!alternate"
          :style="canScrub ? { '--shift': (shown / input.step % 5) * 6 + 'px' } : undefined"
          :aria-description="canScrub ? 'Drag left or right. Release to set or tap for precise entry.' : observedMode"
          @touchmove="onTouchMove"
          :aria-label="windowLabel" @click="enterNumber">
          <strong v-if="alternate">{{ alternate }}</strong>
          <span v-else-if="metal && (inches || /^[-0-9]{1,5}$/.test(digits))" class="seg" aria-hidden="true">
            <template v-for="(digit,i) in digits" :key="i">
              <svg v-if="digit === '.'" viewBox="0 0 6 36"><circle cx="3" cy="33" r="3" fill="currentColor" /></svg>
              <svg v-else viewBox="0 0 19 36">
                <polygon v-for="(points,n) in strokes" :key="n" :points="points"
                  fill="currentColor" :opacity="(glyphs[digit] || '6').includes(n) ? 1 : .06" />
              </svg>
            </template>
          </span>
          <strong v-else>{{ dashed || ((mach || radio) && shown != null) ? digits : displayValue ?? '—' }}</strong><em v-if="!mach && !alternate && !radio">{{ unit }}</em>
        </button>
        <template v-if="tall">
          <div v-if="vhf" class="vhf-steps">
            <button v-for="direction in [-1,1]" :key="'mhz'+direction" type="button" :data-mhz="direction"
              :disabled="disabled || value == null" :aria-label="(direction < 0 ? 'Decrease ' : 'Increase ') + name + ' by 1 MHz'"
              @click="step(direction, false, true)">{{ direction < 0 ? '−' : '+' }}1 MHz</button>
            <button v-for="direction in [-1,1]" :key="direction" type="button" :data-nudge="direction"
              :disabled="disabled || value == null" :aria-label="(direction < 0 ? 'Previous ' : 'Next ') + name + ' channel'"
              @click="step(direction)">{{ direction < 0 ? '−' : '+' }} kHz</button>
          </div>
          <div v-else class="assembly">
            <button type="button" class="nudge" data-nudge="-1" :aria-label="'Decrease ' + name" :disabled="disabled || value == null" @click="step(-1)">−</button>
            <button v-if="metal" type="button" class="rotor" :aria-label="'Adjust ' + name" :disabled="disabled || value == null"
              aria-description="Drag up or right to increase, down or left to decrease. Release to set." @touchmove="onTouchMove" @click="!$event.detail && open()">
              <span class="knurl" aria-hidden="true" :style="{ transform: 'rotate(' + angle + 'deg)', '--roll': angle + 'px' }"></span>
            </button>
            <button type="button" class="nudge" data-nudge="1" :aria-label="'Increase ' + name" :disabled="disabled || value == null" @click="step(1)">+</button>
          </div>
          <!-- A press requests one action. Only the window reports the current mode. -->
          <div v-if="modes.length" class="modebar">
            <button v-for="{key,verb,state,command:action} in modes" :key="verb" type="button"
              :disabled="disabled || !!controls.commandUnavailableReason(action.id)" :aria-label="[verb,state,name].filter(Boolean).join(' ')"
              @keydown.enter="$event.repeat && $event.preventDefault()"
              @click="apply(key, action)">{{ verb }}<small v-if="state">{{ state }}</small></button>
          </div>
        </template>
      </template>
      <template v-else-if="flapLever">
        <span class="lbl">{{ proposal != null ? 'Target' : name }}</span>
        <button type="button" :disabled="disabled" class="glass flapValue" aria-label="Select flap detent" @click="open()">{{ optionLabel(shown) }}</button>
        <button type="button" :disabled="disabled || value == null" class="flaprail" aria-label="Choose flap setting"
          aria-description="Drag sideways to a detent. Release to set." @touchmove="onTouchMove" @click="!$event.detail && open()">
          <span class="detents"><span v-for="v in choices" :key="v" :class="{ lit: v === value, picked: v === proposal }">{{ v }}</span></span>
          <span class="groove" :style="{ '--track': (100 - 100 / choices.length) + '%', '--position': (flapIndex * 100 / Math.max(1, choices.length - 1)) + '%' }">
            <i v-if="flapIndex >= 0" class="flapPull"></i>
          </span>
        </button>
      </template>
      <button v-else-if="pushbutton" type="button" class="pad action" :class="{ on: value === true }"
        :disabled="disabled" :aria-label="switchKnown ? label : label + ', state unknown'"
        :aria-pressed="switchKnown ? value : undefined" :aria-busy="pending"
        v-on="switchKnown ? activation(!value) : {}">
        <span>{{ name }}</span>
        <small v-if="!switchKnown">—</small>
        <small v-else-if="autobrake">{{ value ? 'Armed' : 'Disarmed' }}</small>
      </button>
      <button v-else-if="directSwitch" type="button" class="panel-switch" :class="{ on: value === true }"
        :disabled="disabled" :aria-label="switchKnown ? label : label + ', state unknown'"
        :aria-pressed="switchKnown ? value : undefined" :aria-busy="pending"
        :aria-description="guarded ? 'Hold, then release to toggle' : undefined"
        v-on="switchKnown ? activation(!value) : {}">
        <span class="lbl">{{ name }}</span>
        <span v-if="tall && metal" class="bat" aria-hidden="true">
          <span class="matte" :class="{ lit: value === true }">On</span>
          <span class="pivot"><i class="stem"></i></span>
          <span class="matte" :class="{ lit: value === false }">Off</span>
        </span>
        <span v-else class="switch-track" aria-hidden="true">
          <span>{{ optionLabel(value) }}</span>
          <i v-if="switchKnown"></i>
        </span>
        <small class="switch-note">{{ pending ? 'Wait…' : guarded && switchKnown ? (armed ? 'Release' : 'Hold') : '' }}</small>
      </button>
      <button v-else-if="transfer" class="transfer" type="button" :disabled="disabled" v-on="activation()"
        :aria-description="command.msfsRadio ? 'MSFS frequencies may differ from the cockpit display.' : undefined"
        :aria-label="label + ', active ' + (reading?.active || 'unknown') + ', standby ' + (reading?.standby || 'unknown')">
        <span class="lbl">{{ receiver }} · Active</span>
        <strong>{{ reading?.active || '—' }}</strong>
        <span class="swap-label">⇄ Swap</span>
        <template v-if="!separateStandby">
          <small>Standby</small>
          <strong>{{ reading?.standby || '—' }}</strong>
        </template>
      </button>
      <button v-else-if="lamp && (metal || preset)" type="button" class="pad" :disabled="disabled"
        :data-panel-apply="preset ? id : undefined" :aria-description="preset ? hint : undefined"
        :aria-pressed="standard && switchKnown ? value : undefined"
        :class="{ on: value === true, action: momentary, unlit: legend && !instrument.field, 'channel-status': instrument?.statusField }" :aria-label="label + modeState"
        v-on="momentary ? activation() : { click: () => open() }">
        <span>{{ name.replace('/', '/\u200b') }}</span>
        <small v-if="preset" :class="{ 'preset-reason': reason }">{{ presetCaption }}</small>
        <small v-else-if="instrument?.statusField">{{ reading?.position || '—' }}</small>
        <small v-else-if="momentary && !legend && !guarded && !radio">{{ pressLabel }}</small>
        <small v-else-if="!radio && value == null && (!legend || instrument.field)">—</small>
      </button>
      <template v-else-if="selector">
        <span class="lbl">{{ name }}<template v-if="instrument.suffix"> ·{{ instrument.suffix }}</template></span>
        <div class="modebar reference" :class="{ expanded: choices.length > 2 }">
          <button v-for="v in choices" :key="v" type="button" :disabled="disabled"
            :class="{ active: value === v }" :aria-pressed="value == null ? undefined : value === v"
            :aria-label="name + ' ' + optionLabel(v)" v-on="activation(v)">{{ instrument.suffix ? v : optionLabel(v) }}</button>
        </div>
        <div v-if="choices.length > 2" class="selector">
          <button type="button" :disabled="disabled || detentIndex <= 0" :aria-label="'Previous ' + name"
            v-on="activation(choices[detentIndex-1])">−</button>
          <button type="button" class="glass" :disabled="disabled" :aria-label="name + ' ' + optionLabel(value)" @click="open()">{{ instrument.suffix ? value ?? '—' : optionLabel(value) }}</button>
          <button type="button" :disabled="disabled || detentIndex < 0 || detentIndex >= choices.length-1" :aria-label="'Next ' + name"
            v-on="activation(choices[detentIndex+1])">+</button>
        </div>
      </template>
      <template v-else-if="switchPositions">
        <span class="lbl">{{ name }}<template v-if="reading?.position"> · {{ reading.position }}</template></span>
        <div class="positions">
          <button v-for="v in choices" :key="v" type="button" :disabled="disabled"
            :aria-label="name + ' ' + optionLabel(v)" :aria-pressed="value === v" v-on="activation(v)">{{ optionLabel(v) }}</button>
        </div>
      </template>
      <template v-else-if="(gear || input.kind === 'boolean') && tall && metal">
        <span class="lbl">{{ name }}</span>
        <div :class="[gear ? 'gearLever' : 'bat', { on: value === positions[0] }]">
          <small v-if="reading?.position || reading?.transit" class="partial">{{ reading.position || 'Transit' }}</small>
          <template v-for="(v,index) in positions" :key="String(v)">
            <button v-if="index === 1" type="button" class="lever" :disabled="disabled || opposite == null"
              :aria-label="opposite == null ? name + ', state unknown' : 'Toggle ' + name + ' to ' + optionLabel(opposite)"
              :aria-description="guarded ? 'Hold, then release to toggle' : undefined"
              v-on="opposite != null ? activation(opposite) : {}">
              <span v-if="gear" class="gearSlot" aria-hidden="true"><i></i></span>
              <span v-else class="pivot" aria-hidden="true"><i class="stem"></i></span>
            </button>
            <button type="button" class="matte" :disabled="disabled"
              :aria-label="name + ' ' + optionLabel(v)" :class="{ lit: value === v }" v-on="activation(v)">{{ optionLabel(v) }}</button>
          </template>
        </div>
      </template>
      <template v-else>
        <span class="lbl">{{ name }}<template v-if="reading?.position"> · {{ reading.position }}</template></span>
        <div v-if="choices.length === 2 && tall && !flaps" class="choices">
          <button v-for="v in choices" :key="String(v)" type="button" :disabled="disabled"
            :class="{active:value===v}" :aria-label="name+' '+optionLabel(v)" v-on="activation(v)">{{ optionLabel(v) }}</button>
        </div>
        <button v-else type="button" :class="[metal ? 'setting' : 'softset', { active: momentary && value === true }]" :disabled="disabled" :aria-label="label + modeState"
          :aria-pressed="standard && switchKnown ? value : undefined"
          v-on="momentary ? activation() : { click: () => open() }">{{ momentary ? pressLabel : value == null ? 'Set…' : optionLabel(value) }}</button>
      </template>
      <span v-if="guarded && (pushbutton || selector || (!directSwitch && (momentary ? metal || preset : tall)))" class="hold-label">{{ armed ? 'Release' : 'Hold' }}</span>
    </div>
    <dialog v-if="command && !preview && !directSwitch && !preset" ref="dialog" :aria-label="dialogLabel" :class="{ adjust: number || flaps }"
      @close="closed">
      <div class="dialog-head">
        <div><strong>{{ dialogLabel }}</strong>
          <div v-if="number || flaps" class="current">Current <b>{{ current }}</b></div>
        </div>
        <button type="button" aria-label="Close" @click="cancel">×</button>
      </div>
      <p class="dialog-status" role="status">
        <template v-if="reason">{{ reason }}</template>
        <template v-else-if="command.dial?.scaleField && targetCommand === command">Adjusting switches to {{ input.step }} {{ unit }} steps.</template>
      </p>
      <form v-if="number" @submit.prevent="apply(target)">
        <div class="tune">
          <button type="button" aria-label="Lower target" :disabled="!targetInput || disabled" @click="step(-1,true)">−</button>
          <input ref="entry" v-model="target" :aria-label="name + ' target'" maxlength="18" autocomplete="off"
            placeholder="Enter" :aria-invalid="!!target && !targetInput" @focus="$event.target.select()"
            :inputmode="input.min < 0 ? 'text' : 'decimal'" />
          <button type="button" aria-label="Raise target" :disabled="!targetInput || disabled" @click="step(1,true)">+</button>
        </div>
        <div v-if="targetInput" class="thumbwheel" role="slider" :aria-label="'Adjust ' + name + ' target'"
          :aria-valuenow="targetInput.value" :aria-valuemin="input.min" :aria-valuemax="input.max" :aria-valuetext="target + ' ' + unit"
          :aria-disabled="disabled" :tabindex="disabled ? -1 : 0" @pointerdown="down"
          @keydown="adjustKey" @click="tapWheel"
          :style="{ '--pitch': wheelPitch + 'px', '--shift': Math.round(targetInput.value / input.step) % 5 * wheelPitch + 'px' }">
          <span aria-hidden="true">‹</span><i aria-hidden="true"></i><span aria-hidden="true">›</span>
        </div>
        <div v-else class="entry-hint" role="status">
          <template v-if="target">Enter {{ input.min }}–{{ input.max }} in steps of {{ input.step }}.</template>
          <template v-else>Enter a target to adjust.</template>
        </div>
        <button class="ff-button-primary" type="submit" :disabled="disabled || !targetInput">Set {{ name }}</button>
      </form>
      <form v-else-if="flaps" @submit.prevent="apply(target)">
        <div class="dialog-choices stops">
          <button v-for="v in choices" :key="v" type="button" :aria-pressed="v === target"
            :disabled="disabled" @click="target = v">{{ optionLabel(v) }}</button>
        </div>
        <button class="ff-button-primary" type="submit" :disabled="disabled || !targetInput">Set flaps {{ target }}</button>
      </form>
      <div v-else class="dialog-choices">
        <button v-for="v in choices" :key="String(v)" type="button" :class="{ active: v === value }" :disabled="disabled"
          v-on="activation(v)">{{ optionLabel(v) }}</button>
      </div>
      <p v-if="guarded" class="hold-caption">{{ armed ? 'Release to activate' : 'Hold to activate' }}</p>
      <div v-if="modes.length && !tall" class="dialog-choices">
        <button v-for="{key,verb,state,command:action} in modes" :key="verb" type="button"
          :disabled="disabled || !!controls.commandUnavailableReason(action.id)"
          @click="apply(key,action)">{{ verb }}{{ state ? ' · ' + state : '' }}</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.instrument { height:100%; width:100%; border-radius:inherit; container-type:size; text-align:center; line-height:1.2; }
button { display:inline-flex; justify-content:center; align-items:center; font-weight:600; min-width:0; min-height:44px; border-radius:5px; touch-action:manipulation; }
button:disabled { cursor:default; }
button:focus-visible, input:focus-visible { outline:3px solid rgb(var(--selection)); outline-offset:-3px; }
/* A filter on the centre button would make the gear slot size itself
   against just that button for the duration of the press. */
button:active:enabled:not(.lever), .lever:active:enabled > span { filter:brightness(.83); }
.face{width:100%; height:100%; position:relative; display:flex; align-items:center; justify-content:space-around; flex-direction:column; padding:clamp(6px,5cqh,14px) clamp(6px,6cqw,18px); border-radius:inherit; gap:2px; background:rgb(var(--panel)); box-shadow:inset 0 0 0 1px #b8d0ff21; overflow:hidden}
.metal .face{color:rgb(var(--foreground)); background:linear-gradient(145deg,#ffffff0c,transparent 50%,#0002),linear-gradient(var(--instrument-top),var(--instrument-base)); box-shadow:0 2px 4px #05090fac,0 0 0 1px #171d24,inset 0 1px 1px #ffffff4a,inset 0 -2px #111a2599; text-shadow:0 1px #0007}
.metal .face:before{content:''; pointer-events:none; position:absolute; inset:0; opacity:.047; background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='125' height='125'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.76' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Cpath d='M0 0h125v125H0z' filter='url(%23n)'/%3E%3C/svg%3E")}
.lbl{font-size:clamp(13px,7.5cqw,18px); text-align:center; line-height:1.12; font-weight:600}
.metal .lbl,.matte{text-transform:uppercase; letter-spacing:.09em; font-size:clamp(11px,5.5cqw,14px); font-weight:730}
.metal .num .lbl{display:flex; justify-content:center; align-items:center; gap:10px; max-width:90%}
.metal .num .lbl:before,.metal .num .lbl:after{content:""; width:clamp(8px,9cqw,28px); height:1px; background:#c5d1dd9e}
.bolt{position:absolute; width:clamp(8px,5cqw,12px); aspect-ratio:1; top:9px; left:9px; border:1px solid #11161e; border-radius:50%; background:linear-gradient(135deg,#7f8a95,#26303b); box-shadow:0 1px 1px #ffffff52,inset 0 1px 1px #f0f4ff25; pointer-events:none}
.bolt:after{content:''; position:absolute; inset:42% 10%; background:#111923; box-shadow:0 1px #ffffff2c; transform:rotate(-32deg)}
.bolt.tr{inset:9px 9px auto auto; transform:rotate(65deg)}
.read{width:100%; min-height:42px; max-width:95%; height:clamp(42px,22cqh,62px); padding:0; position:relative; gap:5px}
.read strong{font:600 clamp(25px,19cqw,43px)/1 var(--instrument-font); letter-spacing:-.04em}
.face .frequency strong,.face .transfer strong{font:600 clamp(12px, min(16cqw,21cqh),40px)/1 var(--instrument-font);letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.face .transfer{width:100%;height:100%;flex-direction:column;justify-content:space-evenly;gap:1px;padding:1px;background:rgb(var(--background));color:rgb(var(--foreground))}
.metal .transfer{background:linear-gradient(160deg,#141a20,#080d11);box-shadow:inset 0 3px 5px #0009,0 1px 1px #fff4}
.metal .transfer strong{color:var(--instrument-digits)}
.face .transfer small{font-size:clamp(10px,7cqw,14px);font-weight:500;color:rgb(var(--muted-foreground))}
.swap-label { font-size:clamp(11px,8cqw,15px); padding:.3em .7em; border:1px solid rgb(var(--border)); border-radius:.3em; background:rgb(var(--panel)); }
.transfer:enabled:active .swap-label { color:rgb(var(--selection)); }
.vhf-steps { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px; width:100%; max-width:22rem; flex:1; max-height:8rem; }
.vhf-steps button { padding:0; font-size:clamp(12px,8cqw,16px); color:rgb(var(--foreground)); background:rgb(var(--background)); border:1px solid rgb(var(--border)); }
.vhf-steps button:disabled { opacity:.5; }
@container (max-height:185px) {
  .instrument .face.num:has(.vhf-steps) { padding:3px; }
  .face:has(.vhf-steps) .lbl { font-size:11px; line-height:1; }
}
.positions { display:flex; flex-direction:column-reverse; gap:3px; width:100%; flex:1; max-height:14rem; }
.face .positions button { flex:1; min-height:0; padding:0 2px; font:650 clamp(10px,10cqw,15px)/1.1 var(--ff-font-ui);
  text-transform:uppercase; background:rgb(var(--background)); border:1px solid rgb(var(--border)); }
.metal .positions button { background:linear-gradient(#252d36,#141a21); box-shadow:inset 0 1px 1px #fff2,0 1px 2px #0007; }
.face .positions [aria-pressed="true"] { color:rgb(var(--success)); border-color:currentColor; background:rgb(var(--success) / .1); }
@container (max-height:115px) {
  .face .transfer small,.face .transfer strong:last-child{display:none}
  .face .transfer .lbl{font-size:clamp(10px,8cqw,14px)}
  .face .transfer .swap-label{padding:0 .3em}
}
.read em{font-size:12px; font-style:normal; color:#c2cedd; align-self:center; letter-spacing:.04em}
.metal .read,.glass{background:linear-gradient(160deg,#141a20,#080d11); border:2px solid #161e26; box-shadow:inset 0 3px 5px #030507d9,0 1px 1px #ffffff63,0 -1px 2px #0b1016; border-radius:5px; color:var(--instrument-digits)}
.metal .read{width:min(84%,195px); gap:0}
.seg{display:flex; align-items:center; justify-content:center; width:100%; height:100%; gap:1.7%; filter:drop-shadow(0 0 4px #ffa02f45)}
.seg svg{height:76%; width:auto; min-width:0; max-width:18%; flex-shrink:1}
.metal .read em{color:#ffc887bf; position:absolute; right:6%; bottom:12%; line-height:1; align-self:auto; font-size:clamp(10px,4cqw,12px)}
.metal .read.long .seg{width:83%; margin-right:10%}
.metal .read.long em{right:3%}
.assembly{display:flex; align-items:center; justify-content:center; gap:clamp(2px,4cqw,20px); width:100%; flex:1; min-height:0}
.nudge{border-radius:50%; width:44px; height:44px; min-width:44px; padding:0; background:#0e16239c; font-size:23px; font-weight:450; color:#f1f5fa}
.metal .nudge{background:#1f29364f; box-shadow:inset 0 0 0 1px #afc1d62e,inset 0 1px 2px #151b2399}
.rotor{height:min(86%,33cqw,93px); aspect-ratio:1; min-height:0; min-width:0; padding:0; border-radius:50%; position:relative; touch-action:none; cursor:ns-resize; background:#1b222b; box-shadow:0 4px 8px #0008,0 2px 1px #0007,inset 0 0 0 2px #1a2029}
.rotor:before{content:""; position:absolute; inset:-12%; z-index:-1; border-radius:50%; background:repeating-conic-gradient(from 179deg,#dce5f2bb 0 1.6deg,transparent 2deg 15deg); mask:radial-gradient(circle,transparent 60%,black 61% 69%,transparent 70%)}
.knurl{position:absolute; inset:6%; border-radius:50%; background:linear-gradient(145deg,#ffffffb8,#ffffff0a 35%,#12171f8a 82%),repeating-conic-gradient(#aeb6be 0 4deg,#78828e 6deg,#4c5563 9deg,#9098a4 12deg); box-shadow:0 3px 4px #000a; transition:transform .18s}
.knurl:before{content:''; position:absolute; inset:10%; border-radius:50%; background:linear-gradient(145deg,#f4f5f3 0%,#c4ccd2 24%,#8995a3 88%); box-shadow:inset 0 2px 2px #ffffffa6,inset 0 -2px 3px #415265aa,0 2px 4px #2228}
.knurl:after{content:''; position:absolute; top:6%; left:46.5%; width:7%; height:25%; border-radius:3px; background:#20252c; box-shadow:0 0 1px #fff}
.modebar,.choices{display:flex; gap:6px; align-items:stretch; justify-content:center; width:100%}
.modebar button,.choices button,.softset{padding:0 6px; border:1px solid #697d98; border-radius:5px; flex:1; min-width:0; line-height:1.05; flex-direction:column; gap:1px; font-size:14px}
.modebar small{font-size:11px; color:inherit; font-weight:450}
.modebar button.active,.choices button.active{border-color:#62dfa776; background:#24473f; color:#9dffd1}
.metal .modebar button{background:linear-gradient(#36404c,#29323d); border:1px solid #202730; box-shadow:inset 0 1px #ffffff35,0 1px 1px #0009; text-transform:uppercase; letter-spacing:.065em; font-size:12px}
.metal .modebar button.active{color:#91ffbd; border-color:#142328; box-shadow:0 1px #ffffff35,inset 0 2px 5px #0007; background:#1e3734}
.metal .modebar small{text-transform:none; letter-spacing:0}
.flat .num .assembly{flex:0; justify-content:space-evenly}
.flat .num .nudge{background:#17202e; border:1px solid #677996; border-radius:6px; width:40%}
.flat .num .read{height:27cqh; background:#131c2a; color:rgb(var(--selection))}
.flat .read em{color:#acc4d8}
@container (max-height:207px){.num .modebar small{display:none}.num .bolt{display:none}.num.face{padding:6px}.num .assembly{gap:3px}.num .read{height:39px; min-height:38px}}
@container (max-width:184px){.num .modebar small{display:none}.num .bolt{display:none}.num.face{padding-inline:4px}.num .assembly{gap:2px}.num .nudge{background:none; box-shadow:none}.metal .num .read{width:94%}.num .lbl{font-size:12px}.num .modebar{gap:4px}.num .modebar button{font-size:12px}}

.face .matte{font:700 clamp(10px,5cqw,12px)/1.1 system-ui, sans-serif; text-shadow:0 1px #000a; letter-spacing:.09em}
.bat,.gearLever{width:100%; flex:1; position:relative; padding:0; margin-top:2px; display:flex; flex-direction:column; align-items:center; justify-content:space-between; gap:2px; border:0}
.bat .matte,.gearLever .matte{color:#c0c9d4}
.bat .lit,.gearLever .lit{color:var(--instrument-lit); text-shadow:0 0 7px #6fff9775}
.pivot{position:absolute; top:50%; left:50%; height:min(31cqh,59cqw); aspect-ratio:1; border-radius:50%; transform:translate(-50%,-50%); background:radial-gradient(circle,#0d121a 33%,#303a46 35%,#e0e7ed 45%,#717d89 48%,#232c36 52%,transparent 53%); box-shadow:0 4px 5px #0009; z-index:1}
.pivot:before{content:''; position:absolute; inset:1%; clip-path:polygon(25% 6%,75% 6%,100% 50%,75% 94%,25% 94%,0 50%); background:conic-gradient(from -30deg,#d6e0e8 60deg,#9aa8b5 61deg 119deg,#606e7c 120deg 179deg,#495361 180deg 239deg,#8793a3 240deg 299deg,#bbc3ca 300deg)}
.pivot:after{content:''; position:absolute; inset:12%; border-radius:50%; background:radial-gradient(#101720 35%,#353e48 47%,#8996a3 53%,#d1d8df 65%,#47515f 68%); box-shadow:0 1px 3px #14171a}
.stem{position:absolute; z-index:2; left:33%; width:34%; height:99%; bottom:45%; transform-origin:50% 95%; transform:rotateX(180deg); border-radius:45% 45% 30% 30%; background:linear-gradient(90deg,#283441,#8593a1 15%,#d8e0e3 30%,#626f7b 46%,#29323e 71%,#bcc6d3); box-shadow:0 2px 4px #000b; transition:transform .22s}
.stem:before{content:''; position:absolute; inset:-3% -11% 42%; background:linear-gradient(90deg,#8993a1,#eef3f9 30%,#a0acb8 65%,#586979 94%); border-radius:35%}
.stem:after{content:''; position:absolute; inset:-10% -11% auto; height:30%; background:linear-gradient(rgb(var(--foreground)),#b5c1c9 29%,#7d8893); border-radius:50%; box-shadow:0 1px 3px #1d232b}
.on .stem{transform:rotateX(0deg)}
/* Leave the centre of each 44px end button clear even after scaling. */
.gearSlot{width:19%; max-width:30px; border-radius:8px; inset-block:max(17.5%,32px); background:#151a20; position:absolute; box-shadow:inset 1px 4px 5px #000e,0 1px 1px #d4deec6e}
.gearSlot i{position:absolute; width:min(60cqw,84px); left:50%; height:35%; top:65%; transform:translate(-50%,0); border-radius:24%; transition:top .24s; background:linear-gradient(#020408a1,transparent 14%,#9aa4b145 45%,#0506097d 85%,#070b0d),repeating-linear-gradient(90deg,#25292f 0 4px,#0b0f14 5px 7px); box-shadow:0 5px 7px #000b,inset 0 1px #fff3; border:2px solid #101419}
.gearSlot i:after{content:''; position:absolute; inset:42% 12%; border-radius:5px; background:#d9dce0; box-shadow:0 1px 3px #0009}
.on .gearSlot i{top:0}
.pad{position:relative; display:flex; flex-direction:column; color:#f1f5f9; gap:10%; height:88%; width:min(97%,152px); padding:4px; background:linear-gradient(#2c3540,#171e27); border:3px solid #111820; border-radius:6px; box-shadow:0 2px #555f6c,0 0 0 1px #1a202b,inset 0 2px 2px #ffffff20,0 3px 5px #141923; font-size:clamp(12px,10.5cqw,18px); font-weight:700; letter-spacing:.06em; line-height:1}
.pad:before{content:""; display:block; height:9%; width:60%; border-radius:2px; background:#141b21; box-shadow:0 1px #ffffff25,inset 0 1px 3px #000a}
.pad.on:before{background:var(--instrument-lit); box-shadow:0 0 9px #45f1878a,inset 0 1px 1px #ffe}
.pad:active{transform:translateY(2px)}
.flapValue{color:var(--instrument-digits); min-width:38%; height:23%; font:600 clamp(20px,13cqw,34px)/1 var(--instrument-font)}
.flaprail{position:relative; width:90%; height:51%; display:flex; flex-direction:column; gap:7px; align-items:stretch; justify-content:space-around; padding:0; margin-top:4px}
.detents{display:flex; justify-content:space-between; width:100%; align-items:center; height:22%; font-weight:690; font-size:clamp(11px,5cqw,14px); line-height:1; letter-spacing:0}
.detents span{position:relative; flex:1}
.detents span:after{content:''; position:absolute; height:7px; top:130%; width:1px; background:#cad6df; left:50%}
.detents .lit{color:var(--instrument-digits)}
.groove{position:relative; margin-inline:auto; width:var(--track); height:13px; background:#151b21; border-radius:8px; box-shadow:inset 1px 3px 4px #000c,0 1px #fff4}
.flapPull{position:absolute; top:50%; left:var(--position); transform:translate(-50%,-50%); width:clamp(24px,15cqw,39px); height:clamp(38px,26cqh,62px); border-radius:6px; transition:left .26s; background:linear-gradient(150deg,#e1dfd0,#94948e); box-shadow:0 3px 1px #575d5b,0 6px 8px #0c1016d9,inset 0 2px #fff9}
.flapPull:before{content:''; position:absolute; inset:13% 13%; background:repeating-linear-gradient(#74756f 0 1px,#d7d7d2 1px 4px); border-radius:3px}
.flat .choices{flex-direction:column; height:60%; gap:5px}
.flat .choices button{font-size:clamp(13px,11cqw,18px); max-height:64px}
.softset{flex:0 0 auto; background:#14202d; width:100%; min-height:46px; color:#b3dcff; font-size:17px}
.face .setting{font-size:clamp(16px,14cqw,28px); color:var(--instrument-digits); border:1px solid #111c29; background:#15202a; box-shadow:0 1px 1px #fff3; font-family:var(--instrument-font); min-height:50px; width:92%; padding:0 3px}
@container (max-width:120px) {.face .lbl{font-size:clamp(10px,12cqw,13px); letter-spacing:.03em}.face .matte{font-size:10px}.face .bolt{display:none}.face .setting,.softset{font-size:13px}}
@container (max-height:150px) {.face .sub{display:none}.face .bolt{display:none}.face .read{height:43px; min-height:43px}.face .lbl{font-size:13px}.face .assembly,.face .modebar{display:none}.flat .choices{height:auto; flex-direction:row}.flat .choices button{min-height:42px}.face .pad{letter-spacing:.03em}.face .setting{min-height:44px; font-size:17px}}
@container (max-width:128px) and (max-height:150px) {.face .lbl{font-size:11px}.face .choices button{min-width:0}.face .pad{font-size:clamp(10px,13cqw,15px)}}
.face .lbl { overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.face .matte { flex:1; width:100%; padding:0; align-items:start; }
.face .matte:last-child { align-items:end; }
.instrument.guarded .face:has(.hold-label) { padding-bottom:21px; }
/* Give every lever the same two-line caption and hold space, including
   single-line names. Keep all three touch targets at least 44px tall. */
.instrument.metal .face:has(.lever) {
  display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,32px) minmax(132px,1fr);
  justify-items:center; padding-block:4px 18px;
}
@container (max-height:188px) {
  .metal .face:has(.lever) .lbl { font-size:clamp(9px,12cqw,11px); line-height:1; }
}
@container (min-width:110px) and (max-height:181px) {
  .instrument.metal .face:has(.lever), .face:has(.positions) { padding:3px 4px; gap:1px; }
  .instrument.guarded .face:has(.hold-label) { padding-bottom:18px; }
  .face:has(.positions) .lbl { font-size:11px; line-height:1.1; }
  .face .positions { gap:2px; }
  .hold-label { bottom:2px; }
}
.bat:has(.lever), .gearLever { align-self:stretch; margin:0; gap:0; }
.face button.matte { flex:0 0 44px; }
.lever { flex:1; width:100%; padding:0; }
.bat .lever { position:relative; }
/* Leave both labelled ends tappable even when the handle points at them. */
.lever .pivot { max-height:calc(45% + 16px); }
.panel-switch .pivot { pointer-events:none; }
.partial { position:absolute; inset:16px 0 auto; z-index:1; pointer-events:none;
  color:var(--instrument-digits); font-size:11px; line-height:1; text-transform:uppercase; font-weight:700; }
.unknown .stem { transform:rotateX(68deg); opacity:.55; }
.unknown .pivot::after { content:'—'; display:grid; place-items:center; color:rgb(var(--foreground)); z-index:3; }
.unknown .gearSlot i { opacity:.5; }
.unknown .gearSlot i { top:32%; opacity:.48; }
.unknown .knurl:after { visibility:hidden; }
.unknown .read, .unknown .flapValue { color:rgb(var(--muted-foreground)); }
.face .flaprail, .thumbwheel { touch-action:pan-y pinch-zoom; cursor:ew-resize; }
.face, .thumbwheel, .guarded button { user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
.face .rotor:disabled, .face .flaprail:disabled { touch-action:manipulation; }
.touching .knurl, .touching .flapPull { transition:none; }
.touching .rotor, .touching .flapPull { outline:2px solid rgb(var(--selection) / .48); outline-offset:2px; }
.touching.armed .rotor, .touching.armed .flapPull { outline-color:rgb(var(--selection)); }
.hold-label { position:absolute; bottom:5px; inset-inline:0; white-space:nowrap;
  font:600 11px/1.2 var(--ff-font-ui); color:rgb(var(--warning)); pointer-events:none; }
.armed .hold-label, .armed .hold-caption { color:rgb(var(--primary)); }
.hold-caption { text-align:center; }
.holding .face::after, .holding dialog::after { content:''; position:absolute; inset:auto 0 0; height:4px; background:rgb(var(--warning));
  transform-origin:left; animation:hold-progress var(--hold-time) linear both; pointer-events:none; }
.holding.armed .face::after, .holding.armed dialog::after { background:rgb(var(--primary)); }
@keyframes hold-progress { from { transform:scaleX(0); } to { transform:scaleX(1); } }
.turning .read, .turning .flapValue, .detents .picked { color:rgb(var(--selection)); }
.turning .knurl, .turning .flapPull { transition:none; }
.turning .rotor, .turning .flapPull { outline:2px solid rgb(var(--selection)); outline-offset:2px; }
.pad.action:before { display:none; }
.pad small { font-size:11px; font-weight:500; letter-spacing:0; }
.face.preset { padding:clamp(4px,4cqh,10px) clamp(4px,4cqw,14px); }
.face.preset .pad { width:100%; max-width:20rem; height:100%; max-height:10rem; gap:3px; }
.flat .preset .pad { background:rgb(var(--card)); color:rgb(var(--foreground)); border:1px solid rgb(var(--border)); box-shadow:none; }
.preset .pad span,.preset .pad small { max-width:100%; overflow-wrap:anywhere; overflow:hidden;
  display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.preset .pad small { color:rgb(var(--foreground)); line-height:1.1; font-size:clamp(11px,5cqw,13px);
  -webkit-line-clamp:4; text-wrap:balance; }
.preset .pad small:empty { display:none; }
.preset-target { display:flex; flex-direction:column; width:100%; max-width:25rem; height:100%; min-height:0;
  align-items:center; justify-content:space-evenly; gap:2px; }
.preset-target .lbl { flex:none; overflow-wrap:anywhere; }
.preset-target small,.preset-target .observed { font-size:clamp(11px,6cqw,14px); line-height:1.12; }
.preset-target .observed { font-weight:600; }
.preset-target input[type="range"] { margin:0; padding:0; width:100%; min-width:0; height:44px; min-height:44px;
  accent-color:rgb(var(--selection)); touch-action:pan-y; cursor:ew-resize; }
.preset-entry { display:flex; width:100%; max-width:16rem; gap:4px; font-size:14px; }
.preset-entry label { display:flex; align-items:center; flex:1; min-width:0; padding-inline:3px; border-radius:5px;
  background:rgb(var(--background)); color:rgb(var(--selection)); }
.preset-entry input { width:100%; min-width:0; height:44px; padding:0; text-align:center; background:transparent;
  border:0; color:inherit; font:600 16px var(--instrument-font); user-select:text; -webkit-user-select:text; }
.preset-entry button { padding:0 6px; min-width:44px; background:rgb(var(--primary)); color:rgb(var(--primary-foreground)); }
.preset button:disabled,.preset input:disabled { opacity:.65; cursor:default; }
.preset .pad .preset-reason,.preset .preset-reason,.preset-entry input[aria-invalid=true] { color:rgb(var(--warning)); }
@container (max-width:160px) {
  .preset-target .lbl { font-size:12px; letter-spacing:.025em; }
  .preset-entry { font-size:12px; gap:3px; }
  .preset-entry button { padding:0 3px; }
  .preset-entry label { padding-inline:1px; }
}
@container (max-width:149px) {
  .preset-target:not(:has(input[type="range"])) .preset-entry { flex-direction:column; }
}
@container (max-height:182px) {
  .face.preset { padding-block:3px; }
  .preset-target .lbl { font-size:12px; }
  .preset-target small,.preset-target .observed { font-size:11px; }
}
@container (min-width:180px) and (max-height:110px) {
  .preset .pad { padding:2px; font-size:16px; }
}
.detents, .flapValue { text-transform:uppercase; }
.face .softset { flex:none; width:100%; }
.face .modebar button, .face .nudge { min-height:44px; }
.nudge:disabled { opacity:.5; }
dialog { margin:auto; max-height:88dvh; width:min(25rem,94vw); padding:1.1rem; border:1px solid rgb(var(--border)); border-radius:1rem;
  color:rgb(var(--foreground)); background:rgb(var(--panel)); font-size:1rem; text-align:left; }
dialog::backdrop { background:rgb(var(--background) / .78); backdrop-filter:blur(4px); }
.dialog-choices, .dialog-head { display:flex; align-items:center; justify-content:space-between; gap:.5rem; }
dialog strong { font-size:1.15rem; }
dialog p, .current { color:rgb(var(--muted-foreground)); font-size:.875rem; margin:.5rem 0; }
dialog button { padding:0 .75rem; min-width:44px; border:1px solid rgb(var(--border)); }
dialog button.active { color:rgb(var(--success)); }
dialog button:disabled { opacity:.5; }
/* Use the gap below the heading for the live status, even while it is empty. */
.dialog-status { min-height:1lh; margin:.125rem 0; }
.dialog-choices { flex-wrap:wrap; }
form ~ .dialog-choices { margin-top:.875rem; }
.dialog-choices button { flex:auto; text-transform:capitalize; }
.stops { gap:6px; }
.stops button { padding:0 .25rem; flex:1 1 44px; min-height:48px; font-size:1.1rem; }
.dialog-choices button[aria-pressed=true] { color:rgb(var(--selection)); border-color:currentColor; background:rgb(var(--selection) / .13); }
.dialog-head button { font-size:1.5rem; padding:0; flex:none; }
.current { margin:.25rem 0 0; }
.current b { color:var(--instrument-digits); font:600 1rem var(--instrument-font); }
.tune { display:grid; grid-template-columns:var(--ff-touch-target-flight) minmax(0,1fr) var(--ff-touch-target-flight); gap:.5rem; }
.tune button { font:500 1.8rem/1 var(--ff-font-ui); color:rgb(var(--foreground)); background:rgb(var(--card)); }
.tune button:enabled:active { background:rgb(var(--selection) / .25); }
.tune input { min-width:0; height:3.5rem; font:600 clamp(1.5rem,7vw,2rem)/1 var(--instrument-font); text-align:center;
  background:rgb(var(--background)); color:rgb(var(--selection)); border:1px solid rgb(var(--selection) / .45); border-radius:5px; }
.tune input[aria-invalid=true] { color:rgb(var(--warning)); }
.thumbwheel, .entry-hint { height:3.5rem; margin-top:.625rem; border-radius:6px; display:flex; align-items:center; justify-content:center; }
.entry-hint { font-size:.9rem; color:rgb(var(--muted-foreground)); }
.thumbwheel { position:relative; border:1px solid rgb(var(--border)); background:rgb(var(--background)); overflow:hidden;
  box-shadow:inset 0 3px 6px rgb(var(--background)); color:rgb(var(--muted-foreground)); }
.thumbwheel:focus-visible { outline:2px solid rgb(var(--selection)); outline-offset:2px; }
.thumbwheel span { width:2rem; font:400 1.75rem/1 var(--ff-font-ui); text-align:center; }
.thumbwheel i { height:80%; flex:1; pointer-events:none; border-radius:5px;
  background:
    linear-gradient(90deg,rgb(var(--background)),transparent 22% 78%,rgb(var(--background))),
    repeating-linear-gradient(90deg,rgb(var(--foreground) / .72) 0 2px,transparent 2px calc(5 * var(--pitch))) calc(50% + var(--shift) + 2.5 * var(--pitch) - 1px) 50% / calc(5 * var(--pitch)) 78% repeat-x,
    repeating-linear-gradient(90deg,rgb(var(--foreground) / .3) 0 1px,rgb(var(--background) / .78) 1px 3px,transparent 3px var(--pitch)) calc(50% + var(--shift) + .5 * var(--pitch)) 50% / var(--pitch) 48% repeat-x,
    linear-gradient(rgb(var(--card)),rgb(var(--border)),rgb(var(--panel))); }
.thumbwheel::after { content:''; position:absolute; top:0; left:50%; transform:translateX(-50%); border:7px solid transparent; border-top:10px solid rgb(var(--selection)); }
.thumbwheel:active { border-color:rgb(var(--selection)); color:rgb(var(--selection)); }
dialog [type=submit] { margin-top:1rem; width:100%; min-height:var(--ff-touch-target-flight); }
dialog.adjust {
  top:var(--ff-visual-viewport-offset-top, 0px);
  bottom:var(--ff-keyboard-inset, 0px);
  max-height:calc(var(--ff-visual-viewport-height, 100dvh) - var(--entry-top, .625rem) - .625rem);
  overflow:auto;
  overscroll-behavior:contain;
}
@media (max-width:640px) {
  dialog.adjust { margin:auto auto max(.625rem,env(safe-area-inset-bottom)); padding:.875rem; }
  /* Position the field before focus opens the keyboard, even while
     Safari is still reporting the original viewport height. */
  dialog.adjust:has(.tune) {
    --entry-top:max(.625rem,env(safe-area-inset-top,0px));
    margin:var(--entry-top) auto auto;
  }
}
@media (max-width:640px), (max-height:460px) {
  dialog.adjust { padding:.75rem; }
  dialog.adjust strong { font-size:1rem; }
  dialog [type=submit] { margin-top:.4rem; }
  .tune input { height:3rem; }
  .thumbwheel, .entry-hint { margin-top:.4rem; height:3rem; }
}
@container (max-height:210px) {
  .face .pivot { height:min(25cqh,54cqw); }
  .num.face { padding:5px; }
  .num.face .read { min-height:44px; height:44px; }
  .num.face .assembly { min-height:44px; }
}
@container (max-width:185px) {
  .metal .num .lbl:before, .metal .num .lbl:after { display:none; }
  .face .rotor { width:min(55px,calc(100% - 92px)); height:auto; max-height:100%; }
  .face .detents { font-size:clamp(9px,6cqw,11px); }
  .face .flaprail { width:100%; }
  .face .flapPull { max-width:24px; }
  .face .long em { right:3px; }
}
@container (max-width:154px) {
  .face.num .rotor { width:44px; min-width:44px; min-height:44px; }
  .face .read.long em { font-size:9px; right:1px; }
  .metal .num .read { width:100%; max-width:100%; }
}
@container (max-width:148px) {
  .metal .num .nudge { display:none; }
}
@container (max-width:120px) {
  .face { padding-inline:4px; }
  .face .lbl, .face .matte { font-size:clamp(9px,12cqw,12px); }
  .face .softset, .face .setting { font-size:13px; min-height:44px; }
  .flat .choices button { font-size:12px; }
}
@container (max-height:145px) {
  .face { padding:4px; }
  .face .lbl { font-size:12px; line-height:1.15; }
  .face .read { font-size:14px; }
}
/* MCP window bezels and split annunciator lenses use the same controls as
   the simple face. An unknown lamp has no glow and shows a dash. */
.brief-name, .unavailable-mark { display:none; }
.face.unavailable small { font-size:clamp(11px,15cqw,13px); }
@container (max-width:68px) {
  .face.unavailable small { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .unavailable-mark { display:block; }
}
.guidance.metal .face { padding:5px; border-radius:4px; }
.guidance.metal .lbl { font-size:clamp(10px,8cqw,14px); line-height:1; letter-spacing:.075em; }
.guidance.metal .num .lbl { margin-block:3px 2px; }
.guidance.metal .read { min-height:44px; height:clamp(44px,26cqh,60px); border-radius:4px; }
.guidance.metal .pad {
  display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:1fr 1.5fr; justify-items:center; align-items:center;
  width:min(99%,145px); height:min(97%,86px); padding:4px 2px;
  gap:1px; position:relative; font-size:clamp(11px,10cqw,17px);
  background:linear-gradient(#363e49,#232c36 64%,#192029);
  box-shadow:inset 0 2px 2px #ffffff30,inset 0 -3px 3px #0a1119,0 2px 0 #66717d,0 4px 5px #101820aa;
}
.guidance .pad.action::before {
  display:block; width:min(62%,78px); height:clamp(8px,12cqh,13px); border:2px solid #151e27;
  background:linear-gradient(90deg,transparent 47%,#111921 47% 53%,transparent 53%),#1b242d;
}
.guidance .pad.on::before {
  background:linear-gradient(90deg,transparent 47%,#111921 47% 53%,transparent 53%),var(--instrument-lit);
  box-shadow:0 0 8px #69ffaf5c,inset 0 0 3px #e7fff4;
}
.guidance .pad small { position:absolute; top:13%; line-height:1; }
.guidance .pad.channel-status::before { display:none; }
.guidance .pad.channel-status small { position:static; grid-row:1; font-size:clamp(12px,9cqw,16px); font-weight:700; }
.guidance .pad.channel-status.on small { color:var(--instrument-lit); }
.guidance .pad span { white-space:normal; overflow-wrap:normal; }
.guidance .softset.active { color:var(--instrument-lit); background:#193d30; }
.guidance .num .rotor { width:clamp(44px,min(38cqw,36cqh),80px); height:auto; min-width:44px; }
.guidance .num .assembly { gap:clamp(2px,2cqw,8px); }
.guidance.metal:not(.vertical) .num .rotor::before {
  z-index:0; inset:-13%; background:repeating-conic-gradient(#e4eaf1b3 0 1.65deg,transparent 1.7deg 15deg);
  mask:radial-gradient(circle,transparent 59%,black 60% 68%,transparent 69%);
}
.guidance .num .knurl::before { background:radial-gradient(ellipse at 36% 25%,#f9f7f0,#cdcfcf 43%,#929ba3 83%); }
.guidance.course .knurl::before { inset:12%; border-radius:25%; transform:rotate(45deg); }
.guidance.heading .knurl::before { inset:15%; border:2px solid #717e88; }
.guidance.vertical .rotor { border-radius:20%; overflow:hidden; background:#121a20; width:47px; height:clamp(44px,36cqh,76px); }
.guidance.vertical .knurl { inset:2px 6px; transform:none!important; border-radius:10%;
  background:linear-gradient(#1b202c99,transparent 33% 66%,#0009),repeating-linear-gradient(#c3c8c9 0 2px,#66707c 2px 5px,#3a454f 5px 6px);
  background-position:0 0, 0 var(--roll); }
.guidance.vertical .knurl::before,.guidance.vertical .knurl::after { display:none; }
.guidance.mach .read strong { font-size:clamp(16px,29cqw,32px); }
.guidance .pad.unlit { grid-template-rows:1fr; color:rgb(var(--warning)); }
.guidance .pad.unlit::before { display:none; }
.guidance.flat .pad { background:rgb(var(--background)); color:rgb(var(--foreground)); border:1px solid rgb(var(--border)); box-shadow:none; }
.guidance.flat .pad.on { border-color:var(--instrument-lit); }
.guidance .face .modebar.reference { display:flex; width:min(100%,26rem); gap:4px; flex-direction:row; }
.guidance .reference button { font-size:clamp(10px,6cqw,14px); padding:0 2px; letter-spacing:.02em; }
.guidance .selector { display:none; grid-template-columns:44px minmax(44px,1fr) 44px; width:min(100%,18rem); }
/* Seven detents need seven 44px targets plus the gaps and face padding. */
@container (max-width:370px) {
  .guidance .face .modebar.reference.expanded { display:none; }
  .guidance .selector { display:grid; }
}
.selector button { font-size:20px; }
.selector button:disabled:not(.glass) { opacity:.45; }
.selector .glass { font:700 clamp(12px,8cqw,20px)/1 var(--instrument-font); color:var(--instrument-digits); }
.flat .selector .glass { background:rgb(var(--background)); color:rgb(var(--selection)); box-shadow:none; border:1px solid rgb(var(--border)); }
/* The sliding scale uses ::after on compact instruments. */
.push-pull .read.managed::before {
  content:''; position:absolute; right:5%; top:12%; width:7px; height:7px; border-radius:50%;
  background:currentColor; box-shadow:0 0 6px currentColor; pointer-events:none;
}
.push-pull .num .modebar button { padding:0 2px; }
.push-pull .num .modebar button:enabled:active { box-shadow:inset 0 2px 5px #0007; }
.push-pull .num .lbl.with-mode { display:flex; gap:5px; align-items:center; justify-content:center; }
.push-pull .lbl.with-mode::before, .push-pull .lbl.with-mode::after { display:none; }
.dial-mode { font-size:10px; line-height:1; font-weight:600; letter-spacing:0; text-transform:capitalize; color:rgb(var(--success)); }
.metal .dial-mode { color:var(--instrument-lit); }
@container (max-width:155px) {
  .with-mode .wide-name { display:none; }
  .with-mode .brief-name { display:inline; }
}
@container (max-width:115px) {
  .dial-mode { display:none; }
}
.push-pull.guidance .num .rotor { width:clamp(44px,min(35cqw, calc(100cqh - 140px)),72px); }
.push-pull.guidance .num .knurl::before { inset:14%; border-radius:32%; }
.push-pull.guidance.heading .num .knurl::before { border-radius:50%; }
.push-pull.guidance .num .knurl::after { height:22%; }
@container (max-width:143px) {
  .guidance .selector { grid-template-columns:1fr; }
  .guidance .selector button:not(.glass) { display:none; }
}
/* A compact readout doubles as a horizontal dial. Keep vertical panning
   native and the fixed index visible over the moving five-step scale. */
.num .read.scrub { touch-action:pan-y pinch-zoom; min-height:44px; padding-bottom:6px; }
.read.scrub:enabled { cursor:ew-resize; }
.read.scrub .seg svg { height:86%; }
.metal .read.scrub em { bottom:23%; }
.read.scrub::after {
  content:''; position:absolute; inset:auto 7% 2px; height:6px; pointer-events:none;
  background:
    linear-gradient(currentColor,currentColor) center bottom / 2px 6px no-repeat,
    linear-gradient(90deg,rgb(var(--foreground) / .62) 1px,transparent 1px) calc(50% + 15px + var(--shift)) bottom / 30px 5px repeat-x,
    linear-gradient(90deg,rgb(var(--foreground) / .38) 1px,transparent 1px) center bottom / 6px 3px repeat-x;
  mask-image:linear-gradient(90deg,transparent,#000 20% 80%,transparent);
}
.touching.armed .read.scrub { outline:2px solid rgb(var(--selection)); outline-offset:-1px; color:rgb(var(--selection)); }
@container (max-width:148px) {
  .guidance.metal:not(.push-pull) .num .rotor { width:clamp(44px,50cqw,64px); }
  .guidance.metal.vertical .num .rotor { width:45px; }
}
@container (max-width:125px) {
  .num .read em { display:none; }
  .metal .num .read .seg { width:100%; margin:0; }
  .metal .num .read.managed .seg { padding-right:11px; }
  .num .read strong { font-size:clamp(13px,18cqw,23px); }
  .guidance.metal .face { padding:3px; }
  .guidance.metal .pad { letter-spacing:.015em; }
  .guidance .face .softset,.guidance .face .setting { font-size:13px; }
}
/* Single-column numeric tiles need two full-size tap targets. The value
   still opens precise entry and stepping when mode buttons occupy the space. */
@container (max-width:104px) {
  .flat .num .assembly { flex:none; flex-direction:column-reverse; gap:2px; }
  .flat .num .nudge { width:100%; }
  .num.face:has(.modebar) .assembly { display:none; }
  .num .modebar { flex-direction:column; }
}
@container (min-width:94px) and (max-width:112px) {
  .push-pull.guidance .num.face { padding-inline:2px; }
  .push-pull.guidance .num .modebar { flex-direction:row; gap:2px; }
  .push-pull.guidance .num.face .assembly { display:flex; flex-direction:row; }
  .push-pull.guidance.flat .num .nudge { width:44px; }
}
@container (max-width:110px) {
  .wide-name { display:none; }
  .brief-name { display:inline; }
}
@container (max-width:80px) {
  .guidance.metal .lbl, .guidance .face .lbl { letter-spacing:0; font-size:10px; }
  .guidance.metal .pad { font-size:clamp(9px,16cqw,12px); }
  .guidance .face .softset,.guidance .face .setting { font-size:11px; }
}
/* Only the decorative tick marks extend beyond the dial's hit area. */
@container (max-width:57px) or (max-height:113px) {
  .guidance .num .rotor::before { display:none; }
}
@container (max-width:57px) {
  .guidance.metal .num .rotor, .guidance.metal.vertical .num .rotor { min-width:0; min-height:44px; width:min(100%,44px); }
  .guidance.metal .lbl, .guidance .face .lbl { font-size:9px; }
  .guidance .face .matte { font-size:9px; }
  .guidance.metal .pad { font-size:9px; padding:1px; }
  .guidance .pad span { overflow-wrap:normal; }
  .guidance .face .lbl { max-width:100%; }
  .guidance.metal .face { padding-inline:1px; }
}
@container (min-height:260px) and (max-width:148px) {
  .guidance.metal:not(.push-pull) .num .rotor { width:min(65cqw,88px); height:auto; }
  .guidance.metal.vertical .num .rotor { width:54px; height:88px; }
}
@container (min-height:120px) {
  .guidance.metal .pad { height:min(94%,105cqw,144px); }
}
/* Compact the bezel before taking space from the dial or mode buttons. */
@container (min-height:106px) and (max-height:177px) {
  .guidance.metal .num.face:has(.assembly) { padding-block:2px; gap:1px; }
  .guidance.metal .num.face:has(.assembly) .lbl { margin-block:0; font-size:11px; line-height:1; letter-spacing:.04em; }
}
@container (min-height:106px) and (max-height:150px) {
  .guidance.metal:not(.push-pull) .num .assembly { display:flex; }
  .guidance.metal:not(.push-pull) .num .rotor { width:44px; height:44px; }
}
@container (max-height:72px) {
  .guidance .face, .guidance.metal .face { padding:2px 4px; }
  .guidance.metal .num .lbl { margin-block:0; }
  .guidance .face .lbl { font-size:11px; line-height:1; }
  .instrument.guarded .face:has(.hold-label) { padding-bottom:17px; }
  .hold-label { bottom:2px; }
}
@container (max-height:53px) {
  .guidance.metal:not(.guarded) .face:has(.pad) { padding-block:0; }
  .guidance.metal .pad { padding-block:1px; }
}
/* The entire tile is a single target. Leave the same space for hold and
   pending cues so the switch and its neighbours never move under a finger. */
.guidance .face.switch-face { padding:0; }
.panel-switch {
  display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr) 13px;
  place-items:center; width:100%; height:100%; padding:clamp(5px,7cqh,12px) 3px 5px; gap:2px;
}
.panel-switch .bat { height:100%; margin:0; }
@container (max-height:135px) {
  .panel-switch .pivot { height:min(19cqh,54cqw); }
}
.panel-switch .matte { flex:none; }
.panel-switch[aria-pressed=false] .lit { color:rgb(var(--foreground)); text-shadow:0 0 6px #ffffff54; }
.panel-switch .switch-note { font:650 11px/1 var(--ff-font-ui); color:rgb(var(--warning)); }
.armed .switch-note { color:rgb(var(--primary)); }
.panel-switch[aria-busy=true] .switch-note { color:rgb(var(--selection)); }
.switch-track {
  position:relative; display:flex; align-items:center; width:min(94%,94px); height:min(100%,clamp(26px,36cqh,42px));
  background:rgb(var(--background)); color:rgb(var(--muted-foreground)); border-radius:5px;
  font:750 clamp(10px,14cqw,13px)/1 var(--ff-font-ui); text-transform:uppercase;
}
.switch-track span { width:50%; margin-left:auto; }
.on .switch-track span { margin-left:0; color:var(--instrument-lit); text-shadow:0 0 7px #6fff9775; }
.unknown .switch-track span { width:100%; }
.switch-track i {
  position:absolute; inset:3px 50% 3px 3px; border-radius:3px; background:rgb(var(--foreground));
  transition:transform .16s ease-out;
}
.on .switch-track i { transform:translateX(100%); }
.metal .switch-track {
  background:linear-gradient(#0b1117,#1b2732); color:#d0d9e1;
  box-shadow:inset 0 2px 5px #000e,0 1px 1px #ffffff47,0 -1px 1px #131b24;
}
.metal .switch-track i {
  background:linear-gradient(#e6ebee,#aab6c2 17%,#818e9b 83%,#515f6f);
  box-shadow:inset 0 1px 1px #fff9,inset 0 -1px 1px #18212a,0 2px 4px #000b;
}
.metal .switch-track i::after {
  content:''; position:absolute; inset:23% 0; width:10px; margin:auto;
  background:repeating-linear-gradient(90deg,#404c58 0 1px,#e2e9ef 1px 2px,transparent 2px 4px);
}
@media (prefers-reduced-motion: reduce) {
  * { transition:none !important; }
  .holding .face::after, .holding dialog::after { animation:none; }
}
</style>
