import '../../../../shared/voice-phrases.js';

const { digitValue, NUMBER_WORDS: SMALL, normalizeVoiceText } = globalThis.FlightFabricVoicePhrases;
export { normalizeVoiceText };

const UNIT_SUFFIXES = Object.freeze({
  hpa: Object.freeze([['hpa'], ['h', 'p', 'a'], ['hectopascal'], ['hectopascals']]),
  inhg: Object.freeze([['inhg'], ['in', 'hg'], ['inches'], ['inches', 'of', 'mercury'], ['inches', 'mercury']]),
  degrees: Object.freeze([['degree'], ['degrees']]),
  feet: Object.freeze([['foot'], ['feet']]),
  'feet-per-minute': Object.freeze([
    ['foot', 'per', 'minute'],
    ['feet', 'per', 'minute'],
    ['fpm'],
  ]),
  knots: Object.freeze([['knot'], ['knots']]),
  mach: Object.freeze([]),
  megahertz: Object.freeze([['megahertz'], ['mhz']]),
  'com-megahertz': Object.freeze([['megahertz'], ['mhz']]),
  percent: Object.freeze([['percent'], ['per', 'cent']]),
});

export function isDigitToken(token) {
  return digitValue(token) !== null;
}

export function isTensWord(token) {
  const value = SMALL[token];
  return value >= 20 && value % 10 === 0;
}

// Kept shared with the command interpreter so bounded recognition repairs can
// validate only the numeric words while preserving an explicitly spoken unit.
export function stripMatchingUnitSuffix(tokens, units) {
  return stripUnitSuffix(tokens, UNIT_SUFFIXES[units] || []);
}

function stripUnitSuffix(tokens, suffixes) {
  for (const suffix of suffixes) {
    if (tokens.length < suffix.length) continue;
    const offset = tokens.length - suffix.length;
    if (suffix.every((token, index) => tokens[offset + index] === token)) {
      return tokens.slice(0, offset);
    }
  }
  return tokens;
}

// A number with a recognised unit claims a phrase even when that unit is
// wrong for its target. Only the target's own parser can accept the value.
const ALL_UNIT_SUFFIXES = Object.values(UNIT_SUFFIXES).flat();
export function isSpokenNumber(value) {
  const words = stripUnitSuffix(normalizeVoiceText(value).split(' '), ALL_UNIT_SUFFIXES);
  return parseAviationNumber(words.join(' ')) !== null;
}

function parseSubThousand(tokens) {
  if (tokens.length === 0) return null;
  if (tokens.every(isDigitToken)) {
    return Number(tokens.map((token) => digitValue(token)).join(''));
  }
  // Controllers and pilots commonly group three-digit values as a leading
  // digit followed by a two-digit cardinal: "one twenty", "two fifty", or
  // "one twenty five". Treat those as 120, 250, and 125 respectively instead
  // of adding the tokens and silently producing 21, 52, and 26.
  if (
    (tokens.length === 2 || tokens.length === 3)
    && digitValue(tokens[0]) > 0
    && (
      (Object.prototype.hasOwnProperty.call(SMALL, tokens[1]) && SMALL[tokens[1]] >= 10)
      || /^\d{2}$/.test(tokens[1])
    )
    && (tokens.length === 2 || isDigitToken(tokens[2]))
  ) {
    const middle = Object.prototype.hasOwnProperty.call(SMALL, tokens[1])
      ? SMALL[tokens[1]]
      : Number(tokens[1]);
    return digitValue(tokens[0]) * 100
      + middle
      + (tokens.length === 3 ? digitValue(tokens[2]) : 0);
  }
  let current = 0;
  let consumed = false;
  for (const token of tokens) {
    if (token === 'and') continue;
    if (/^\d+$/.test(token)) {
      current += Number(token);
      consumed = true;
    } else if (Object.prototype.hasOwnProperty.call(SMALL, token)) {
      current += SMALL[token];
      consumed = true;
    } else if (token === 'hundred') {
      current = (current || 1) * 100;
      consumed = true;
    } else return null;
  }
  return consumed ? current : null;
}

function parsePlainInteger(tokens) {
  const thousandIndex = tokens.indexOf('thousand');
  if (thousandIndex < 0) return parseSubThousand(tokens);
  if (tokens.indexOf('thousand', thousandIndex + 1) >= 0) return null;
  const major = thousandIndex === 0 ? 1 : parseSubThousand(tokens.slice(0, thousandIndex));
  const minorTokens = tokens.slice(thousandIndex + 1);
  const minor = minorTokens.length === 0 ? 0 : parseSubThousand(minorTokens);
  return major == null || minor == null ? null : major * 1000 + minor;
}

function parseDecimalDigits(tokens) {
  if (tokens.length === 0) return null;
  let digits = '';
  for (const token of tokens) {
    if (/^\d+$/.test(token)) digits += token;
    else {
      const digit = digitValue(token);
      if (digit === null) return null;
      digits += String(digit);
    }
  }
  return digits ? Number(`0.${digits}`) : null;
}

export function parseAviationNumber(value, { minimumDigitSequenceLength = 0, units = '' } = {}) {
  const normalized = normalizeVoiceText(value);
  if (!normalized) return null;
  let tokens = stripMatchingUnitSuffix(normalized.split(' '), units);
  if (tokens.length === 0) return null;
  let sign = 1;
  if (['minus', 'negative'].includes(tokens[0])) {
    sign = -1;
    tokens = tokens.slice(1);
  } else if (tokens[0] === 'plus') tokens = tokens.slice(1);

  let flightLevel = false;
  if (tokens[0] === 'flight' && tokens[1] === 'level') {
    // Pressure commands must never apply the altitude-specific ×100 shorthand.
    if (units === 'hpa' || units === 'inhg') return null;
    flightLevel = true;
    tokens = tokens.slice(2);
  }
  if (tokens.length === 0) return null;

  // A short digit-by-digit heading is particularly likely to be a clipped
  // utterance ("two seven" when "two seven zero" was intended). Callers can
  // require the normal three-digit aviation form without rejecting cardinal
  // forms such as "twenty seven" or numeric input such as "27".
  if (
    Number.isSafeInteger(minimumDigitSequenceLength)
    && minimumDigitSequenceLength > 0
    && tokens.length < minimumDigitSequenceLength
    && tokens.every(isDigitToken)
  ) return null;

  const joined = tokens.join(' ');
  if (/^\d+(\.\d+)?$/.test(joined)) {
    const numeric = Number(joined) * sign;
    return flightLevel ? numeric * 100 : numeric;
  }

  const pointIndex = tokens.findIndex((token) => token === 'point' || token === 'decimal');
  let numeric;
  if (pointIndex >= 0) {
    const integerTokens = tokens.slice(0, pointIndex);
    const integerPart = integerTokens.length === 0 ? 0 : parsePlainInteger(integerTokens);
    const decimalPart = parseDecimalDigits(tokens.slice(pointIndex + 1));
    if (integerPart == null || decimalPart == null) return null;
    numeric = integerPart + decimalPart;
  } else {
    numeric = parsePlainInteger(tokens);
  }
  if (numeric == null || !Number.isFinite(numeric)) return null;
  if (flightLevel && units !== 'mach') numeric *= 100;
  return numeric * sign;
}
