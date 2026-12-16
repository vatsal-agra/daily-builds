// Grapheme-to-phoneme: lexicon → morphological decomposition → letter-to-sound rules.

import { LEXICON, LETTER_NAMES } from './lexicon.js';
import { letterToSound } from './lts.js';
import { parseArpabet, isVowel, PHONEMES } from './phonemes.js';

const parse = (s) => s.trim().split(/\s+/).map(parseArpabet).filter(Boolean);
const VOICELESS = new Set(['P', 'T', 'K', 'F', 'TH']);
const SIBILANT = new Set(['S', 'Z', 'SH', 'ZH', 'CH', 'JH']);

/**
 * A pronouncer bundles the built-in lexicon with an optional user lexicon
 * (CMUdict format: "WORD  W ER1 D" or "word(2) ...", ";;;" comments).
 */
export class G2P {
  constructor(userLexicon = null) {
    this.user = new Map();
    if (userLexicon) this.addLexicon(userLexicon);
  }

  /** Merge CMUdict-format text into the user lexicon. Returns number of entries added. */
  addLexicon(text) {
    let n = 0;
    for (const line of String(text).split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith(';;;') || t.startsWith('#')) continue;
      const m = /^(\S+?)(\(\d+\))?\s+(.+)$/.exec(t);
      if (!m || m[2]) continue; // keep primary pronunciations only
      const w = m[1].toLowerCase();
      const ph = parse(m[3]);
      if (ph.length === 0) continue;
      if (!this.user.has(w)) { this.user.set(w, ph); n++; }
    }
    return n;
  }

  /** Look up a word in user + built-in lexicons only. */
  lookup(word) {
    const w = word.toLowerCase();
    if (this.user.has(w)) return this.user.get(w).map((x) => ({ ...x }));
    if (LEXICON.has(w)) return parse(LEXICON.get(w));
    return null;
  }

  /**
   * Pronounce one word. Returns {phones:[{ph,stress}], source:'user'|'lexicon'|'morph'|'rules'|'spelled'}.
   */
  pronounce(word) {
    const w = word.toLowerCase().replace(/[’‘]/g, "'");
    const direct = this.lookup(w);
    if (direct) return { phones: direct, source: this.user.has(w) ? 'user' : 'lexicon' };
    const morph = this.morphology(w);
    if (morph) return { phones: morph, source: 'morph' };
    const letters = w.replace(/[^a-z']/g, '');
    if (!letters.replace(/'/g, '')) return { phones: [], source: 'rules' };
    if (!/[aeiouy]/.test(letters)) return { phones: spell(letters), source: 'spelled' };
    return { phones: letterToSound(letters), source: 'rules' };
  }

  /** Try stem + inflectional suffix when the stem is known. */
  morphology(w) {
    const tryStem = (stem) => this.lookup(stem);
    // possessive / contraction: 's
    if (w.endsWith("'s")) {
      const st = this.pronounceStem(w.slice(0, -2));
      if (st) return addSibilantSuffix(st);
    }
    if (w.endsWith("s'")) {
      const st = this.pronounceStem(w.slice(0, -1));
      if (st) return st;
    }
    const rules = [
      // [suffix, stem-builders, combiner]
      ['ies', [(s) => s + 'y'], addSibilantSuffix],
      ['es', [(s) => s, (s) => s + 'e'], addSibilantSuffix],
      ['s', [(s) => s], addSibilantSuffix],
      ['ied', [(s) => s + 'y'], addEd],
      ['ed', [(s) => s, (s) => s + 'e', (s) => s.slice(0, -1)], addEd],
      ['d', [(s) => s], addEd],
      ['ing', [(s) => s, (s) => s + 'e', (s) => s.slice(0, -1)], (p) => [...p, { ph: 'IX', stress: 0 }, { ph: 'NG', stress: -1 }]],
      ['ly', [(s) => s, (s) => s.replace(/i$/, 'y')], (p) => [...p, { ph: 'L', stress: -1 }, { ph: 'IY', stress: 0 }]],
      ['er', [(s) => s, (s) => s + 'e', (s) => s.slice(0, -1)], (p) => [...p, { ph: 'AXR', stress: 0 }]],
      ['est', [(s) => s, (s) => s + 'e', (s) => s.slice(0, -1)], (p) => [...p, { ph: 'IX', stress: 0 }, { ph: 'S', stress: -1 }, { ph: 'T', stress: -1 }]],
      ['ness', [(s) => s, (s) => s.replace(/i$/, 'y')], (p) => [...p, { ph: 'N', stress: -1 }, { ph: 'AX', stress: 0 }, { ph: 'S', stress: -1 }]],
      ['less', [(s) => s], (p) => [...p, { ph: 'L', stress: -1 }, { ph: 'AX', stress: 0 }, { ph: 'S', stress: -1 }]],
      ['ful', [(s) => s, (s) => s.replace(/i$/, 'y')], (p) => [...p, { ph: 'F', stress: -1 }, { ph: 'AX', stress: 0 }, { ph: 'L', stress: -1 }]],
      ['ment', [(s) => s], (p) => [...p, { ph: 'M', stress: -1 }, { ph: 'AX', stress: 0 }, { ph: 'N', stress: -1 }, { ph: 'T', stress: -1 }]],
    ];
    for (const [suf, stems, combine] of rules) {
      if (!w.endsWith(suf) || w.length - suf.length < 2) continue;
      const base = w.slice(0, -suf.length);
      for (const mk of stems) {
        const st = tryStem(mk(base));
        if (st) return combine(st);
      }
    }
    // compounds of two known words ("someday", "nobody" …), longest split first
    for (let i = w.length - 2; i >= 2; i--) {
      const a = tryStem(w.slice(0, i)), b = tryStem(w.slice(i));
      if (a && b && i >= 3 && w.length - i >= 3) {
        b.forEach((x) => { if (x.stress === 1) x.stress = 2; });
        return [...a, ...b];
      }
    }
    return null;
  }

  pronounceStem(w) {
    return this.lookup(w) || (w ? letterToSound(w) : null);
  }
}

function lastPh(p) { return p.length ? p[p.length - 1].ph : ''; }

export function addSibilantSuffix(p) {
  const l = lastPh(p);
  if (SIBILANT.has(l)) return [...p, { ph: 'IX', stress: 0 }, { ph: 'Z', stress: -1 }];
  if (VOICELESS.has(l)) return [...p, { ph: 'S', stress: -1 }];
  return [...p, { ph: 'Z', stress: -1 }];
}

function addEd(p) {
  const l = lastPh(p);
  if (l === 'T' || l === 'D') return [...p, { ph: 'IX', stress: 0 }, { ph: 'D', stress: -1 }];
  if (VOICELESS.has(l) || ['S', 'SH', 'CH'].includes(l)) return [...p, { ph: 'T', stress: -1 }];
  return [...p, { ph: 'D', stress: -1 }];
}

/** Spell a string letter by letter. */
export function spell(letters) {
  const out = [];
  for (const c of letters.toLowerCase()) {
    if (LETTER_NAMES[c]) out.push(...parse(LETTER_NAMES[c]));
  }
  // only the last letter keeps primary stress ("F B I" → EH2 F B IY2 AY1)
  const vs = out.filter((x) => isVowel(x.ph) && x.stress > 0);
  vs.forEach((x, i) => { x.stress = i === vs.length - 1 ? 1 : 2; });
  return out;
}

/** Validate a phoneme list (used for literal {…} input). Returns list or throws. */
export function parsePhonemeString(s) {
  const out = [];
  for (const tok of s.trim().split(/\s+/).filter(Boolean)) {
    const p = parseArpabet(tok);
    if (!p) throw new Error(`unknown phoneme "${tok}" (use ARPAbet, e.g. HH AH0 L OW1)`);
    out.push(p);
  }
  return out;
}

export { PHONEMES };
