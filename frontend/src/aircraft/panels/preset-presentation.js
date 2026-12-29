import '../../../../shared/aircraft-presets.js';
import { freshAircraftValue } from '../controls/fresh-aircraft-value.js';

export const { groups: presetGroups, numberValue: presetNumberValue, brightnessLabel, brightnessPosition, switchPosition } = (typeof globalThis !== 'undefined' ? globalThis : window).FlightFabricPresets;

// The slider can rest at the mean, but only identical readings are a single
// observed brightness. Never fill a stale or missing dimmer with a target.
export function brightnessReading(command, aircraft, catalogue, at = Date.now()) {
  const current = aircraft.available && aircraft.activeProfileKey === catalogue.profileKey
    && aircraft.activeProfileRevision === catalogue.profileRevision;
  const read = field => current ? freshAircraftValue(aircraft, field, at) : null;
  const values = (command?.brightnessFields || []).map(read);
  const ready = values.length > 0 && values.every(value => Number.isFinite(value) && value >= 0 && value <= 100);
  return {
    position: ready ? brightnessPosition(values) : null,
    text: !ready ? 'Unavailable' : values.every(value => value === values[0]) ? values[0] + '%' : 'Mixed',
    switches: (command?.switchFields || []).map(({ fieldId, label }) =>
      ({ fieldId, label, position: switchPosition(read(fieldId)) })),
    reason: ready ? '' : 'Waiting for live dimmer readings.',
  };
}

// Applies to voice as well as the local controls. A fixed preset can own
// several brightness groups without exposing its steps to the panel.
export function pendingBrightnessPreset(controls) {
  for (const key of Object.keys(controls.pendingCommands)) {
    if (!key.startsWith('aircraft-command:') || !controls.isCommandPending(key)) continue;
    const command = controls.getAircraftCommand(key.slice('aircraft-command:'.length));
    if (command?.brightnessFields?.length) return command;
  }
  return null;
}

export function sharesDimmers(first, second) {
  return first?.brightnessFields?.some(field => second?.brightnessFields?.includes(field)) || false;
}
