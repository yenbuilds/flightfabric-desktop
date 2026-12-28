import {
  isDigitToken,
  isSpokenNumber,
  isTensWord,
  normalizeVoiceText,
  parseAviationNumber,
  stripMatchingUnitSuffix,
} from './aviation-number-parser.js';
import { parseComRadioFrequency } from '../aircraft/com-radio.js';
import { parseSpokenSquawk } from '../aircraft/transponder.js';
import { normalizeAviationAcronyms } from './aviation-acronyms.js';
import { answerFlightPlanQuery } from './flight-plan-queries.js';

const NUMERIC_SLOT = ' {value}';
// The catalogue assigns 0 to bundled aircraft phrases, 1 to global phrases
// and 2 to personal aircraft phrases.
const STANDARD_PRIORITY = -1;
const TRUE_WORDS = new Set(['on', 'engage', 'engaged', 'arm', 'armed', 'set']);
const FALSE_WORDS = new Set(['off', 'disengage', 'disengaged', 'disarm', 'disarmed', 'release', 'released']);
const LEADING_FILLERS = new Set(['o', 'oh', 'uh', 'um']);
const LITERAL_ALIASES = Object.freeze({
  mach: new Set(['mack', 'mak', 'mock']),
  set: new Set(['said', 'seth']),
});

function buildNumericSlotAliases(aliases) {
  for (const [heard, replacement] of Object.entries(aliases)) {
    // A correction must never override a word that is already a valid number.
    // For example, accepting `eighty: 'eight'` would silently turn 80 into 8.
    if (parseAviationNumber(heard) !== null) {
      throw new Error(`Unsafe numeric voice alias: ${heard}`);
    }
    const replacementValue = parseAviationNumber(replacement);
    if (!Number.isInteger(replacementValue) || replacementValue < 0 || replacementValue > 9) {
      throw new Error(`Invalid numeric voice alias replacement: ${replacement}`);
    }
  }
  return Object.freeze({ ...aliases });
}

const NUMERIC_SLOT_ALIASES = buildNumericSlotAliases({
  // Observed Zipformer outputs for clearly spoken digits. These are accepted
  // only inside a complete numeric command slot and only as part of a
  // three-or-more digit sequence.
  ones: 'one',
  nearer: 'zero',
  to: 'two',
  zer: 'zero',
});
const TRAILING_ZERO_ALIASES = new Set(['nearer', 'zer']);

function isThreeDigitSequence(valueText) {
  const tokens = valueText.split(' ');
  if (/^\d{3}$/.test(valueText)) return true;
  if (tokens.length === 3 && tokens.every(isDigitToken)) return true;
  // The recognizer can group the last two digits into a cardinal, for example
  // "one fifty" or "one twenty five". Recognize only the same bounded
  // three-digit form already supported by parseAviationNumber. Explicit
  // cardinals such as "one hundred fifty" and explicit units remain literal.
  if (tokens.length < 2 || tokens.length > 3) return false;
  const leadingDigit = parseAviationNumber(tokens[0]);
  const groupedTail = parseAviationNumber(tokens.slice(1).join(' '));
  const groupedValue = parseAviationNumber(valueText);
  return Number.isInteger(leadingDigit)
    && leadingDigit >= 1
    && leadingDigit <= 9
    && Number.isInteger(groupedTail)
    && groupedTail >= 10
    && groupedTail <= 99
    && groupedValue === leadingDigit * 100 + groupedTail;
}

function parseValue(text, input, { allowFlightLevelShorthand = false, valueAliases } = {}) {
  const valueText = normalizeVoiceText(text);
  if (!input || input.kind === 'none') return valueText ? null : {};
  if (!valueText) return null;
  if (input.kind === 'boolean') {
    if (TRUE_WORDS.has(valueText)) return { value: true };
    if (FALSE_WORDS.has(valueText)) return { value: false };
    return null;
  }
  if (input.kind === 'enum') {
    const allowed = Array.isArray(input.values) ? input.values.map(String) : [];
    // A literal catalogue value always wins. Aliases are fallback spellings,
    // not permission to reinterpret an already-valid value.
    if (allowed.includes(valueText)) return { value: valueText };
    const normalized = valueAliases?.[valueText] ?? valueText.replaceAll(' ', '-');
    if (allowed.includes(normalized)) return { value: normalized };
    const number = parseAviationNumber(valueText);
    const key = Number.isInteger(number) ? String(number) : valueText;
    if (allowed.includes(key)) return { value: key };
    const alias = input.aliases?.[valueText] ?? input.aliases?.[key];
    return allowed.includes(alias) ? { value: alias } : null;
  }
  if (input.kind === 'number') {
    if (input.units === 'squawk') {
      const value = parseSpokenSquawk(valueText);
      return value === null ? null : { value };
    }
    const parsedValue = parseAviationNumber(valueText, {
      // Voice headings spoken digit-by-digit should use the normal three
      // digits. This prevents a clipped trailing zero from turning 270 into 27.
      minimumDigitSequenceLength: input.units === 'degrees' ? 3 : 0,
      units: input.units,
    });
    // In aviation phraseology a three-digit altitude target is a flight level:
    // "altitude one two zero" or "altitude 120" means 12,000 feet. Explicit
    // cardinal targets such as "one hundred" keep their literal values.
    const value = Number.isFinite(parsedValue)
      && allowFlightLevelShorthand
      && isThreeDigitSequence(valueText)
      ? parsedValue * 100
      : parsedValue;
    if (!Number.isFinite(value) || value < input.min || value > input.max) return null;
    if (input.units === 'com-megahertz' && parseComRadioFrequency(value) == null) return null;
    const quotient = (value - input.min) / input.step;
    if (!Number.isFinite(quotient) || Math.abs(quotient - Math.round(quotient)) > 1e-7) return null;
    return { value };
  }
  return null;
}

function normalizedPatternParts(pattern) {
  const [prefix, suffix, extra] = pattern.split('{value}');
  if (extra !== undefined) return null;
  return { prefix: normalizeVoiceText(prefix), suffix: normalizeVoiceText(suffix), slot: suffix !== undefined };
}

function capturedValue(transcript, { prefix, suffix }) {
  if (prefix && transcript !== prefix && !transcript.startsWith(`${prefix} `)) return null;
  if (suffix && transcript !== suffix && !transcript.endsWith(` ${suffix}`)) return null;
  const start = prefix ? prefix.length + 1 : 0;
  const end = suffix ? transcript.length - suffix.length - 1 : transcript.length;
  return transcript.slice(start, end);
}

function parsePatternValue(capturedValue, prefix, input, valueAliases) {
  if (input?.kind !== 'number' || input.units === 'squawk') return parseValue(capturedValue, input, { valueAliases });

  // A pattern can consume part of the number. Keep it with the value so
  // the same parser handles both built-in and personal phrases.
  const inFeet = input.units === 'feet';
  if (inFeet && /(?:^| )flight level(?: to)?$/.test(prefix)) {
    return parseValue(`flight level ${capturedValue}`, input);
  }
  const words = prefix.split(' ');
  let start = words.length;
  if (input.step < 1 && ['point', 'decimal'].includes(words.at(-1))) {
    // Include the whole part in "fpa minus three point {value}".
    start--;
    while (start > 0 && parseAviationNumber(words[start - 1]) !== null) start--;
  }
  if (['minus', 'negative'].includes(words[start - 1])) start--;
  const valueText = start < words.length ? `${words.slice(start).join(' ')} ${capturedValue}` : capturedValue;
  const allowFlightLevelShorthand = inFeet && /(?:^| )(?:altitude|flight level)(?: |$)/.test(prefix);
  return parseValue(valueText, input, { allowFlightLevelShorthand });
}

function hasAmbiguousLeadingTo(capturedValue, prefix, input) {
  if (input?.kind !== 'number') return false;
  // Some catalogues put the connective in the pattern; others leave it in
  // the value slot. Check both before exact matching or correction drops it.
  const prefixHasTo = /(?:^| )to$/.test(prefix);
  if (!prefixHasTo && !capturedValue.startsWith('to ')) return false;
  const valueWithoutTo = prefixHasTo ? capturedValue : capturedValue.slice(3);
  // Evaluate the same bounded word repairs as command matching. Otherwise a
  // trailing "zer" can hide the ambiguity until after "to" has been removed.
  const rawTokens = valueWithoutTo.split(' ');
  const valueTokens = correctedNumericSlot(rawTokens, input)?.tokens ?? rawTokens;
  const digits = stripMatchingUnitSuffix(valueTokens, input.units);
  if (digits.length < 2 || !digits.every(isDigitToken)) {
    return false;
  }
  const numericPrefix = prefixHasTo ? prefix.replace(/(?:^| )to$/, '') : prefix;
  const repairedValue = valueTokens.join(' ');
  const connective = parsePatternValue(repairedValue, numericPrefix, input);
  const spokenTwo = parsePatternValue(`two ${repairedValue}`, numericPrefix, input);
  // "Altitude to zero zero zero" could be 0 or a misheard 2000. Neither
  // interpretation is permission to silently choose a different target.
  return connective !== null && spokenTwo !== null && connective.value !== spokenTwo.value;
}

function literalTokenMatches(actual, expected) {
  return actual === expected || LITERAL_ALIASES[expected]?.has(actual) === true;
}

function correctedNumericSlot(tokens, input) {
  if (input?.units === 'squawk') return null;
  if (input?.kind !== 'number') return null;
  const numericTokens = stripMatchingUnitSuffix(tokens, input.units);
  const unitSuffix = tokens.slice(numericTokens.length);
  // Reported recognition of "twenty percent": "TWO T", sometimes without
  // the unit. Repair only this complete percentage slot, never a loose T,
  // a partial larger number, or a heading/altitude/radio target. Exact matches
  // win first; normal range/step checks still validate the corrected target.
  if (input.units === 'percent' && numericTokens.length === 2
      && numericTokens[0] === 'two' && numericTokens[1] === 't') {
    return { tokens: ['twenty', ...unitSuffix], units: 'percent' };
  }
  if (numericTokens.length < 3) return null;
  const groupedTensWithTrailingZeroRepair = numericTokens.length === 3
    && isDigitToken(numericTokens[0])
    && isTensWord(numericTokens[1])
    && TRAILING_ZERO_ALIASES.has(numericTokens[2]);
  let changed = false;
  const corrected = numericTokens.map((token, index) => {
    if (Object.prototype.hasOwnProperty.call(NUMERIC_SLOT_ALIASES, token)) {
      // Clipped or badly decoded zero words are bounded trailing-zero repairs,
      // never general number words. Requiring them at the end avoids inventing
      // digits in free speech.
      if (TRAILING_ZERO_ALIASES.has(token) && index !== numericTokens.length - 1) return null;
      changed = true;
      return NUMERIC_SLOT_ALIASES[token];
    }
    // Preserve a real tens word. The aviation parser already understands
    // "two eighty zero" as 280, so only the clipped trailing zero needs repair.
    if (groupedTensWithTrailingZeroRepair && index === 1) return token;
    if (isDigitToken(token)) return token;
    return null;
  });
  return changed && corrected.every((token) => token !== null)
    ? { tokens: [...corrected, ...unitSuffix] }
    : null;
}

function collectPatternCorrections(spoken, parts, input, repairs, fallbacks) {
  const offset = spoken.length > 1 && LEADING_FILLERS.has(spoken[0]) ? 1 : 0;
  const prefix = parts.prefix ? parts.prefix.split(' ') : [];
  if (!prefix.every((token, index) => literalTokenMatches(spoken[offset + index], token))) return;
  if (!parts.slot) {
    if (spoken.length - offset === prefix.length) repairs.set(parts.prefix, undefined);
    return;
  }

  const suffix = parts.suffix ? parts.suffix.split(' ') : [];
  const suffixOffset = spoken.length - suffix.length;
  const valueOffset = offset + prefix.length;
  if (valueOffset >= suffixOffset) return;
  if (!suffix.every((token, index) => literalTokenMatches(spoken[suffixOffset + index], token))) return;
  const value = spoken.slice(valueOffset, suffixOffset);
  if (hasAmbiguousLeadingTo(value.join(' '), parts.prefix, input)) return;

  // A connective in this slot may be part of another complete phrase. Repair
  // the number once and keep the original wording ahead of the shorter form.
  const hasTo = prefix.length > 0 && value[0] === 'to';
  if (hasTo) value.shift();
  if (!value.length) return;
  const repair = correctedNumericSlot(value, input);
  const tail = [...(repair?.tokens ?? value), ...suffix];
  if (hasTo) {
    fallbacks.set([...prefix, ...tail].join(' '), repair?.units);
    prefix.push('to');
  }
  repairs.set([...prefix, ...tail].join(' '), repair?.units);
}

function commandList(catalogue) {
  if (Array.isArray(catalogue?.commands)) return catalogue.commands;
  if (catalogue?.commands && typeof catalogue.commands === 'object') return Object.values(catalogue.commands);
  return [];
}

export function hasVoiceCommands(catalogue) {
  const commands = commandList(catalogue);
  return commands.some(command => command?.id && Array.isArray(command.speech?.patterns)
    && command.speech.patterns.some(pattern => typeof pattern === 'string' && pattern.trim()))
    || Object.values(catalogue?.personalAliases || {}).some(alias => commands.some(command => command.id === alias.command));
}

function formatChoices(values) {
  const quoted = values.map((value) => `“${value}”`);
  if (quoted.length === 1) return quoted[0];
  if (quoted.length === 2) return `${quoted[0]} or ${quoted[1]}`;
  return `${quoted.slice(0, -1).join(', ')}, or ${quoted.at(-1)}`;
}

// Explain an incomplete literal command without choosing the missing words.
// This intentionally ignores value slots: numbers, modes, and other command
// values must be repeated by the pilot, never inferred by retry guidance.
export function incompleteVoiceCommandPrompt(rawTranscript, catalogue) {
  const transcript = normalizeVoiceText(rawTranscript);
  if (!transcript) return '';
  const completions = new Set();
  for (const { parts, offline } of voicePhrases(catalogue)) {
    if (offline || parts.slot || !parts.prefix.startsWith(`${transcript} `)) continue;
    const completion = parts.prefix.slice(transcript.length + 1);
    if (completion && completion.split(' ').length <= 3) completions.add(completion);
  }
  if (completions.size === 0 || completions.size > 4) return '';
  return `Finish with ${formatChoices([...completions])}.`;
}

// Flatten the two catalogue formats once per request. Only active commands
// can execute. Retain offline inputs to recognise invalid or disabled settings.
function voicePhrases(catalogue) {
  const commands = commandList(catalogue);
  const phrases = [];
  function add(pattern, command, priority, value, offline) {
    const parts = typeof pattern === 'string' && normalizedPatternParts(pattern);
    if (parts) phrases.push({ pattern, parts, command, priority, value, offline });
  }
  function addCommand(command, offline = false) {
    if (!command?.id || !Array.isArray(command.speech?.patterns)) return;
    for (const pattern of command.speech.patterns) {
      add(pattern, command, STANDARD_PRIORITY, command.speech.fixedInputs?.[pattern]?.value, offline);
    }
  }
  for (const command of commands) addCommand(command);
  if (!catalogue?.personalAliases) return phrases;
  const byId = new Map(commands.filter(Boolean).map(command => [command.id, command]));
  const inventory = catalogue.inventory || [];
  for (const command of inventory) {
    if (!byId.has(command.id)) addCommand(command, true);
  }
  for (const [pattern, { command: id, value, priority = 0 }] of Object.entries(catalogue.personalAliases)) {
    const command = byId.get(id) || inventory.find(item => item.id === id);
    const offline = !byId.has(id) || (pattern.endsWith(NUMERIC_SLOT) && command.input?.kind !== 'number');
    add(pattern, command, priority, value, offline);
  }
  return phrases;
}

function isNumericWord(word) {
  return parseAviationNumber(word) !== null
    || ['minus', 'negative', 'plus', 'point', 'decimal'].includes(word);
}

// Protect an omitted or malformed setting without reserving an entire prefix.
// A connective inside a name such as "back to full" is not a spoken digit.
function invalidSetting(value, prefix, input) {
  if (value === 'to' || !value) return true;
  const target = value.replace(/^to /, '');
  const words = stripMatchingUnitSuffix(target.split(' '), input?.units);
  if (!words.length) return true;
  if (!isNumericWord(words[0]) && !target.startsWith('flight level ')) return false;
  return hasAmbiguousLeadingTo(value, prefix, input) || !parsePatternValue(target, prefix, input);
}

// Discovery uses the same spelling and slot boundaries as voice. It only
// needs to know which examples might be redirected.
export function hasPersonalVoiceAlias(phrase, aliases) {
  if (!aliases || typeof phrase !== 'string' || !phrase) return false;
  if (phrase.endsWith(NUMERIC_SLOT)) {
    return Object.hasOwn(aliases, normalizeVoiceText(phrase.slice(0, -NUMERIC_SLOT.length)) + NUMERIC_SLOT);
  }
  const text = normalizeVoiceText(phrase);
  if (Object.hasOwn(aliases, text)) return true;
  for (let i = text.indexOf(' '); i > 0 && i <= 80 - NUMERIC_SLOT.length; i = text.indexOf(' ', i + 1)) {
    if (Object.hasOwn(aliases, text.slice(0, i) + NUMERIC_SLOT)
        && text.slice(i + 1).split(' ').some(isNumericWord)) return true;
  }
  return false;
}

function matchPhrases(text, phrases, requiredUnits) {
  const matches = [];
  if (/^(show|open) .+ panel$/.test(text) || answerFlightPlanQuery(text, null)) return matches;
  let incomplete = false;
  let standardMatch = false;
  for (const phrase of phrases) {
    const { command, parts, priority, offline } = phrase;
    const standard = priority === STANDARD_PRIORITY;
    const { prefix, suffix, slot } = parts;
    let input;
    if (!slot) {
      if (text !== prefix) {
        if (standard && prefix.startsWith(text + ' ')) incomplete = true;
        continue;
      }
      input = fixedPhraseInput(command?.input, phrase.value);
    } else {
      if (standard && (text === prefix || text === suffix)) incomplete = true;
      const value = capturedValue(text, parts);
      if (value === null) continue;
      const spec = command?.input;
      // Enforce the repair's unit even when another phrase wins.
      input = spec && (!requiredUnits || spec.units === requiredUnits) && !hasAmbiguousLeadingTo(value, prefix, spec)
        ? parsePatternValue(value, prefix, spec, command.speech?.valueAliases) : null;
      if (!input) {
        if (standard) {
          if (invalidSetting(value, prefix, spec)) incomplete = true;
          continue;
        }
        // A disabled slot has no unit contract for numeric repairs. Keep a
        // spoken number blocked even if a shorter phrase could repair it.
        if (!isSpokenNumber(value) && !(offline && isNumericWord(value.split(' ')[0]))) continue;
      }
    }
    if (standard && input) standardMatch = true;
    if (standard && offline) continue;
    matches.push({ command, input, priority, offline, text });
  }
  // A blocked exact match is terminal. Dropping it would allow a correction
  // to choose a different command.
  if (incomplete && !standardMatch) {
    for (const match of matches) match.input = null;
  }
  return matches;
}

export function interpretAircraftVoiceCommand(rawTranscript, catalogue) {
  const transcript = normalizeVoiceText(rawTranscript);
  if (!transcript) return Object.freeze({ ok: false, reason: 'empty', transcript });
  const phrases = voicePhrases(catalogue);
  const matches = matchPhrases(transcript, phrases);
  if (!matches.length) {
    // Only compare source priorities within the first stage that matches.
    const spoken = normalizeAviationAcronyms(transcript).split(' ');
    const repairs = new Map();
    const fallbacks = new Map();
    for (const phrase of phrases) {
      if (phrase.offline && phrase.priority === STANDARD_PRIORITY) continue;
      phrase.parts = normalizedPatternParts(normalizeAviationAcronyms(phrase.pattern));
      collectPatternCorrections(spoken, phrase.parts, phrase.command?.input, repairs, fallbacks);
    }
    repairs.delete(transcript);
    for (const stage of [repairs, fallbacks]) {
      for (const [text, units] of stage) matches.push(...matchPhrases(text, phrases, units));
      if (matches.length) break;
    }
    const attempted = fallbacks.size ? fallbacks : repairs;
    if (!matches.length && attempted.size === 1) {
      const [interpretedTranscript] = attempted.keys();
      return Object.freeze({ ok: false, reason: 'invalid-value', transcript, interpretedTranscript });
    }
  }
  if (!matches.length) return Object.freeze({ ok: false, reason: 'unmatched', transcript });

  // Resolve priority before checking availability. A blocked winner must
  // never fall through to a different command or a corrected phrase.
  const priority = Math.max(...matches.map(match => match.priority));
  const winners = new Map();
  for (const match of matches) {
    if (match.priority !== priority) continue;
    const { command, input, offline, text } = match;
    if (offline) return Object.freeze({ ok: false, reason: 'unavailable', transcript });
    if (!input) return Object.freeze({ ok: false, reason: 'invalid-value', transcript, interpretedTranscript: text });
    const key = command.id + ':' + JSON.stringify(input);
    if (!winners.has(key)) winners.set(key, Object.freeze({
      commandId: command.id, input, label: command.label || command.id,
      ...(text !== transcript ? { interpretedTranscript: text } : {}),
    }));
  }
  if (winners.size > 1) return Object.freeze({ ok: false, reason: 'ambiguous', transcript, matches: [...winners.values()] });
  return Object.freeze({ ok: true, transcript, ...winners.values().next().value });
}

function fixedPhraseInput(input = { kind: 'none' }, value) {
  const valid = input?.kind === 'boolean' ? typeof value === 'boolean'
    : input?.kind === 'none' ? value === undefined
      : input?.kind === 'enum' ? input.values.includes(value)
        : input?.kind === 'number' && Number.isFinite(value) && value >= input.min && value <= input.max
          && Math.abs((value - input.min) / input.step - Math.round((value - input.min) / input.step)) < 1e-7;
  return valid ? (value === undefined ? {} : { value }) : null;
}
