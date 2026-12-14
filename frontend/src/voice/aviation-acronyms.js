// Require every letter so a clipped acronym or a single word in a number stays intact.
const LETTER_NAMES = Object.freeze({
  a: 'a|ay|aye', c: 'c|see', d: 'd|dee', e: 'e|ee',
  f: 'f|ef|eff', g: 'g|gee', h: 'h|aitch|haitch',
  l: 'l|el|ell', m: 'm|em', n: 'n|en', o: 'o|oh',
  p: 'p|pee|pea', q: 'q|cue|queue', r: 'r|ar|are',
  s: 's|ess', t: 't|tee', u: 'u|you|ewe', v: 'v|vee', k: 'k|kay',
});
const ACRONYM_PATTERNS = Object.freeze([
  'apu', 'qnh', 'vhf', 'fpa', 'hdg', 'trk', 'rto', 'flch', 'pfds', 'pfd', 'ecam',
  'lnav', 'vnav', 'std', 'hpa', 'com', 'nav', 'loc', 'ls', 'vs', 'nd', 'app', 'ap',
].map(acronym => {
  const letters = [...acronym];
  const spokenNames = letters.map(letter => `(?:${LETTER_NAMES[letter]})`).join('(?:\\. *| +)');
  // The recognizer can return complete letter groups, for example E C AM.
  const literalSpelling = letters.join('[. ]*');
  return { acronym, pattern: new RegExp(`\\b(?:${spokenNames}|${literalSpelling})\\b\\.?`, 'g') };
}));

/** Accept already-normalized recognizer text, preserving every spoken letter. */
export function normalizeAviationAcronyms(text) {
  let normalized = text.replace(/\b(?:p|pee|pea)\.? +(?:f|ef|eff)\.? +(?:ds|dees|d's|dee's)\b/g, 'pfds');
  for (const { acronym, pattern } of ACRONYM_PATTERNS) normalized = normalized.replace(pattern, acronym);
  return normalized
    .replace(/\b(?:l|el|ell)\.? +nav\b/g, 'lnav')
    .replace(/\b(?:v|vee)\.? +nav\b/g, 'vnav');
}
