// The desktop interpreter and server-side hint filtering must agree before
// the server removes personal phrases from the catalogue sent to a panel.
(function (root) {
  'use strict';
  const NUMERIC_SLOT = ' {value}';
  const DIGITS = Object.freeze({
    zero: 0, oh: 0, o: 0,
    one: 1, wun: 1,
    two: 2, too: 2,
    three: 3, tree: 3,
    four: 4, fower: 4,
    five: 5, fife: 5,
    six: 6, seven: 7, eight: 8,
    nine: 9, niner: 9,
  });
  const NUMBER_WORDS = Object.freeze({
    ...DIGITS,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  });

  function digitValue(token) {
    if (Object.hasOwn(DIGITS, token)) return DIGITS[token];
    return /^\d$/.test(token) ? Number(token) : null;
  }

  function normalizeVoiceText(value) {
    return String(value ?? '')
      .toLowerCase()
      // Preserve negative signs before stripping punctuation.
      .replace(/[-\u2212](?=\s*\d)/g, ' minus ')
      .replace(/([a-z0-9])['’]s\b/g, '$1s')
      .replace(/[^a-z0-9.]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Only classify a single normalized token. The interpreter still validates
  // the complete setting, allowed units and range before any command can run.
  function isNumericWord(word) {
    return Object.hasOwn(NUMBER_WORDS, word) || /^\d+(?:\.\d+)?$/.test(word)
      || ['hundred', 'thousand', 'minus', 'negative', 'plus', 'point', 'decimal'].includes(word);
  }

  function hasPersonalVoiceAlias(phrase, aliases) {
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

  const api = Object.freeze({ normalizeVoiceText, hasPersonalVoiceAlias, isNumericWord, digitValue, NUMBER_WORDS, NUMERIC_SLOT });
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FlightFabricVoicePhrases = api;
})(globalThis);
