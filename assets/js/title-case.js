// EAF course titles arrive in capitals. On screen they read in title case.
const MINOR_WORDS = new Set(['and', 'or', 'of', 'for', 'in', 'on', 'to', 'the', 'a', 'an', 'with', 'at', 'by']);
const KNOWN_ACRONYMS = new Set(['NSTP', 'PE', 'IT', 'ICT', 'ROTC', 'II', 'III', 'IV']);
const VOWELS = /[AEIOU]/;

function isVowelFreeAbbreviation(word) {
  return /^[A-Z]{2,5}$/.test(word) && !VOWELS.test(word);
}

function capitalise(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

// Words are split on spaces; each piece of a hyphenated or slashed word is
// cased on its own, so "PRE-CALCULUS" reads "Pre-Calculus".
export function toTitleCase(title) {
  const text = String(title ?? '').trim();
  if (!text) return '';
  return text.split(/\s+/).map((word, index) => word.split(/([-/])/).map((part) => {
    if (part === '-' || part === '/' || !part) return part;
    const core = part.replace(/[^A-Za-z]/g, '');
    const lower = part.toLowerCase();
    if (KNOWN_ACRONYMS.has(core)) return part;
    if (index > 0 && MINOR_WORDS.has(lower)) return lower;
    if (isVowelFreeAbbreviation(core)) return part;
    const lead = part.match(/^[^A-Za-z]*/)[0];
    return lead + capitalise(part.slice(lead.length));
  }).join('')).join(' ');
}

// Only titles typed entirely in capitals are recased; anything else is taken
// to be the user's own wording and shown as typed.
export function displayTitle(title) {
  const text = String(title ?? '');
  if (!/[A-Z]/.test(text) || text !== text.toUpperCase()) return text;
  return toTitleCase(text);
}
