import { parseComRadioFrequency } from '../avionics/com-radio.js';
import { parseNavRadioFrequency } from '../avionics/nav-radio.js';
import { parseSquawk } from '../avionics/transponder.js';

// A capability refresh replaces every descriptor. Compare the actual binding
// so unrelated changes preserve a draft while a lost or changed input retires it.
export function aircraftCommandDraftKey(catalogue, id) {
  const command = catalogue.commands[id];
  if (!command || !['action', 'preset'].includes(command.kind)) return null;
  return JSON.stringify([catalogue.profileKey, catalogue.profileRevision, catalogue.configurationId,
    id, command.kind, command.input, command.brightnessFields]);
}

/** The command browser uses the same typed values as voice, never raw actions. */
export function aircraftCommandInput(input, raw) {
  if (input?.kind === 'none') return {};
  if (input?.kind === 'boolean') return typeof raw === 'boolean' ? { value: raw } : null;
  if (input?.kind === 'enum') return input.values?.includes(raw) ? { value: raw } : null;
  if (input?.kind !== 'number') return null;
  const text = String(raw ?? '').trim();
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  const value = input.units === 'squawk' ? parseSquawk(text)
    : input.units === 'com-megahertz' ? parseComRadioFrequency(text)
      : input.units === 'megahertz' ? parseNavRadioFrequency(text) : Number(text);
  if (value === null || !Number.isFinite(value) || value < input.min || value > input.max) return null;
  const steps = (value - input.min) / input.step;
  return Number.isFinite(steps) && Math.abs(steps - Math.round(steps)) < 1e-7 ? { value } : null;
}

export function aircraftCommandValueLabel(value) {
  if (typeof value !== 'string') return String(value);
  if (value === 'nav1' || value === 'nav2') return 'NAV ' + value.at(-1);
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ');
}

export function aircraftCommandUnitLabel(command) {
  const units = command?.input?.units;
  return { 'feet-per-minute': 'ft/min', feet: 'ft', degrees: 'degrees',
    knots: 'kt', 'com-megahertz': 'MHz', megahertz: 'MHz', percent: '%', hpa: 'hPa', inhg: 'inHg' }[units]
    || units || '';
}
