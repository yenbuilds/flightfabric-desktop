import { hasPersonalVoiceAlias } from '../command-interpreter.js';

// Choose a single example for the first-command card.
function sampleSpeechValue(command = {}) {
  if (command.input?.kind === 'boolean') return 'on';
  if (command.input?.kind === 'enum') return String(command.input.values?.[0] || '');
  if (command.input?.units === 'squawk') return '0042';
  const commandId = String(command.id || '').toLowerCase();
  if (commandId.includes('heading') || commandId.includes('course')) return '270';
  if (commandId.includes('altitude')) return 'ten thousand';
  if (commandId.includes('verticalspeed')) return 'one thousand';
  if (commandId.includes('speed')) return '250';
  if (commandId.includes('mach')) return '0.78';
  if (command.input?.kind === 'number') return String(command.input.min ?? 1);
  return '';
}

function speechExample(command = {}) {
  const pattern = command?.speech?.patterns?.find((candidate) => typeof candidate === 'string');
  if (!pattern) return '';
  const phrase = pattern.replace('{value}', sampleSpeechValue(command)).trim();
  return phrase ? `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}` : '';
}

function isNumberTarget(command, units, idFragment) {
  return command?.input?.kind === 'number'
    && command.input.units === units
    && String(command.id || '').toLowerCase().includes(idFragment);
}

// The one phrase to quote to somebody who has never used voice: a heading
// target moves a knob they can see on the flight deck and is harmless on the
// ground, then an altitude target, then whatever the catalogue offers first.
export function firstVoiceCommandExample(commands = [], personalAliases) {
  const spoken = (Array.isArray(commands) ? commands : []).filter((command) => {
    const phrase = speechExample(command);
    return phrase && !hasPersonalVoiceAlias(phrase, personalAliases);
  });
  const byId = (id) => spoken.find((command) => command.id === id);
  const chosen = byId('flightGuidance.heading.set')
    || spoken.find((command) => isNumberTarget(command, 'degrees', 'heading'))
    || byId('flightGuidance.altitude.set')
    || spoken.find((command) => isNumberTarget(command, 'feet', 'altitude'))
    || spoken[0]
    || null;
  if (!chosen) return null;
  return { commandId: chosen.id, phrase: speechExample(chosen) };
}
