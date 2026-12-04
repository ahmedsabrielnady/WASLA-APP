// Arabic-aware search: one normaliser used by every search box, so "زيتو" finds "زيتون"
// and "مكرون" finds "مكرونة", with a similarity fallback instead of a dead end.

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;

// Letter folding: أ إ آ ا -> ا, ة -> ه, ى -> ي, ؤ -> و, ئ -> ي, and the Persian forms.
// Digits fold the other way: ٠١٢ and ۰۱۲ both become 012, so typing "12" finds "١٢".
export function normalizeArabic(input) {
  let s = String(input ?? "");
  s = s.replace(DIACRITICS, "").replace(TATWEEL, "");
  s = s.replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/[ىي]/g, "ي");
  s = s.replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/ک/g, "ك").replace(/ی/g, "ي");
  s = s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  s = s.replace(/[\u200c-\u200f]/g, "");
  s = s.toLowerCase();
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return s;
}

// A leading "ال" is optional: "الزيتون" and "زيتون" must match each other.
export function searchTokens(input) {
  return normalizeArabic(input)
    .split(" ")
    .map((t) => (t.length > 3 && t.startsWith("ال") ? t.slice(2) : t))
    .filter(Boolean);
}

function bigrams(word) {
  const w = ` ${word} `;
  const out = [];
  for (let i = 0; i < w.length - 1; i += 1) out.push(w.slice(i, i + 2));
  return out;
}

// Dice coefficient over bigrams - a small, predictable stand-in for pg_trgm in the browser.
export function similarity(a, b) {
  const x = bigrams(normalizeArabic(a).replace(/\s+/g, ""));
  const y = bigrams(normalizeArabic(b).replace(/\s+/g, ""));
  if (!x.length || !y.length) return 0;
  const counts = new Map();
  for (const g of y) counts.set(g, (counts.get(g) || 0) + 1);
  let hits = 0;
  for (const g of x) {
    const n = counts.get(g) || 0;
    if (n > 0) { hits += 1; counts.set(g, n - 1); }
  }
  return (2 * hits) / (x.length + y.length);
}

// A trailing plural or feminine ending is optional: حلة and حلل, زيتونة and زيتون, should meet in the middle.
// Only words long enough to survive it are trimmed, so a short word never collapses into a single letter.
function lightStem(word) {
  if (word.length < 3) return word;
  const cut = word.replace(/(ات|ون|ين|ان|ها|هم|ه)$/u, "");
  return cut.length >= 2 ? cut : word;
}

// Score one item against the typed words. Higher is better; 0 means no match at all.
// Tiers: exact word 100, prefix 70, substring 50, synonym/keyword 40, typo 25 and below.
export function scoreItem(query, fields) {
  const tokens = searchTokens(query);
  if (!tokens.length) return 0;
  const words = [];
  for (const field of fields) {
    if (Array.isArray(field)) field.forEach((v) => words.push(normalizeArabic(v)));
    else if (field) words.push(normalizeArabic(field));
  }
  const flat = words.filter(Boolean);
  if (!flat.length) return 0;
  const hay = flat.join(" ");
  const hayWords = hay.split(" ").filter(Boolean);
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const w of hayWords) {
      if (w === token) { best = Math.max(best, 100); continue; }
      if (w.startsWith(token)) { best = Math.max(best, 70); continue; }
      // The typed word can also be longer than the shelf word: "زيتو" should reach "زيت".
      if (w.length >= 3 && token.startsWith(w)) { best = Math.max(best, 60); continue; }
      if (token.length >= 3 && w.includes(token)) { best = Math.max(best, 50); continue; }
      // A singular against a plural, or one letter missing: حلة -> حلل, ستانليس -> ستانلس.
      if (lightStem(w) === lightStem(token)) { best = Math.max(best, 45); continue; }
      // Same word but for its last letter: حلة and حلل, a pot set against a laundry basket's سلة.
      if (w.length >= 3 && token.length >= 3 && w.slice(0, -1) === token.slice(0, -1)) { best = Math.max(best, 48); continue; }
      const short = Math.min(w.length, token.length);
      if (short >= 3) {
        const sim = similarity(token, w);
        if (sim >= (short >= 4 ? 0.45 : 0.5)) best = Math.max(best, 40);
      }
    }
    // A two-letter word must not match inside a longer word: رز must not find كرز.
    if (best === 0 && token.length >= 3 && hay.includes(token)) best = 50;
    if (best === 0 && token.length >= 3) {
      for (const w of hayWords) {
        const sim = similarity(token, w);
        if (sim >= 0.6) best = Math.max(best, Math.round(20 + sim * 20));
      }
    }
    if (best === 0) return 0; // every typed word has to land somewhere
    total += best;
  }
  return total / tokens.length;
}

// Rank a list of items. `fields(item)` returns the strings and arrays to search in.
export function rankItems(query, items, fields, { limit = 6, fuzzy = true } = {}) {
  const scored = [];
  for (const item of items || []) {
    const score = scoreItem(query, fields(item));
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (fuzzy) return scored.slice(0, limit);
  return scored.filter((s) => s.score >= 50).slice(0, limit);
}

// True when the match is only "the closest thing", not a real hit.
export function isFuzzyOnly(scored) {
  return Boolean(scored && scored.length) && scored.every((s) => s.score < 50);
}

export const SUGGEST_MIN_CHARS = 2;
