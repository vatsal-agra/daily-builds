// Text normaliser: raw text → phrases of words with boundary types and sentence types.
//
//   "Dr. Smith paid $3.50 on Jan. 5th, 1984 — 50% more?"
//   → [{words:[doctor smith paid three dollars and fifty cents on january fifth], boundary:'comma'},
//      {words:[nineteen eighty four], boundary:'comma'},
//      {words:[fifty percent more], boundary:'question', type:'yesno'}]

import { cardinal, ordinal, year, decimal, fraction, digitByDigit } from './numbers.js';
import { LEXICON } from './lexicon.js';

const ABBREV = {
  mr: ['mister'], mrs: ['missus'], ms: ['miz'], dr: ['doctor'], prof: ['professor'], jr: ['junior'], sr: ['senior'],
  st: ['saint'], mt: ['mount'], ave: ['avenue'], vs: ['versus'], etc: ['et', 'cetera'], approx: ['approximately'],
  dept: ['department'], est: ['established'], fig: ['figure'], no: ['number'], vol: ['volume'], ch: ['chapter'],
  jan: ['january'], feb: ['february'], mar: ['march'], apr: ['april'], jun: ['june'], jul: ['july'], aug: ['august'],
  sep: ['september'], sept: ['september'], oct: ['october'], nov: ['november'], dec: ['december'],
  mon: ['monday'], tue: ['tuesday'], tues: ['tuesday'], wed: ['wednesday'], thu: ['thursday'], thurs: ['thursday'], fri: ['friday'], sat: ['saturday'], sun: ['sunday'],
};
// abbreviations that are only expanded when written with a trailing period
const NEEDS_PERIOD = new Set(['no', 'st', 'mar', 'jun', 'sat', 'sun', 'est', 'fig', 'ch', 'vol', 'dec', 'mon', 'wed', 'fri', 'aug', 'oct', 'nov', 'sep', 'jan', 'feb', 'apr', 'jul', 'thu', 'tue', 'sept', 'tues', 'thurs', 'ave', 'mt', 'approx', 'dept', 'jr', 'sr', 'prof']);
const DOTTED = { 'e.g': ['for', 'example'], 'i.e': ['that', 'is'], 'a.m': ['a', 'm'], 'p.m': ['p', 'm'] };
const SYMBOLS = { '&': ['and'], '@': ['at'], '+': ['plus'], '=': ['equals'], '%': ['percent'], '/': ['slash'], '#': ['number'], '°': ['degrees'], '×': ['times'] };
const CURRENCY = { $: ['dollar', 'dollars', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '€': ['euro', 'euros', 'cent', 'cents'] };
const WH = new Set(['who', 'what', 'when', 'where', 'why', 'how', 'which', 'whose', 'whom']);
const SPLIT_BEFORE = new Set(['and', 'but', 'or', 'because', 'which', 'while', 'although', 'though', 'unless', 'whereas']);

const TOKEN_RE = new RegExp([
  /(?<cur>[$£€])\s?(?<amt>\d[\d,]*(?:\.\d+)?)(?:\s?(?<scale>thousand|million|billion|trillion)\b)?/.source,
  /(?<ord>\d+)(?<ordsuf>st|nd|rd|th)\b/.source,
  /(?<hh>\d{1,2}):(?<mm>\d{2})(?:\s?(?<ampm>[ap])\.?m\b\.?)?/.source,
  /(?<frn>\d+)\/(?<frd>\d+)(?![\d/])/.source,
  /(?<range>\d+)[-–](?<range2>\d+)(?![\d-])/.source,
  /(?<num>-?\d[\d,]*(?:\.\d+)?)(?<pct>%)?/.source,
  /(?<dotted>(?:[A-Za-z]\.){2,})/.source,
  /(?<word>[A-Za-z]+(?:['’][A-Za-z]+)*)/.source,
  /(?<punct>\.{3}|…|[.,;:!?()[\]"—–])/.source,
  /(?<sym>[&@+=%/#°×])/.source,
  /(?<other>\S)/.source,
].join('|'), 'gu');

function numberWords(raw, { allowYear = true } = {}) {
  let s = raw.replace(/,/g, '');
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  let words;
  if (s.includes('.')) words = decimal(s);
  else if (allowYear && !raw.includes(',') && /^\d{4}$/.test(s) && Number(s) >= 1100 && Number(s) <= 2099 && Number(s) % 1000 !== 0) words = year(s);
  else if (s.length > 1 && s.startsWith('0')) words = digitByDigit(s);
  else if (s.length > 15) words = digitByDigit(s);
  else words = cardinal(s);
  return neg ? ['minus', ...words] : words;
}

function moneyWords(sym, amt, scale) {
  const [unit, units, sub, subs] = CURRENCY[sym];
  const clean = amt.replace(/,/g, '');
  if (scale) {
    const n = clean.includes('.') ? decimal(clean) : cardinal(clean);
    return [...n, scale, units];
  }
  const [i, f = ''] = clean.split('.');
  const out = [];
  const iv = Number(i);
  if (iv > 0 || !f) out.push(...cardinal(i || '0'), iv === 1 ? unit : units);
  if (f) {
    const cents = Number((f + '0').slice(0, 2));
    if (cents > 0) {
      if (out.length) out.push('and');
      out.push(...cardinal(String(cents)), cents === 1 ? sub : subs);
    }
  }
  return out;
}

function timeWords(hh, mm, ampm) {
  const h = Number(hh), m = Number(mm);
  const out = cardinal(String(h));
  if (m === 0) out.push(ampm ? '' : "o'clock");
  else if (m < 10) out.push('oh', ...cardinal(String(m)));
  else out.push(...cardinal(String(m)));
  if (ampm) out.push(...spellLetters(ampm + 'm'));
  return out.filter(Boolean);
}

const spellLetters = (s) => [...s.toLowerCase()].filter((c) => /[a-z]/.test(c)).map((c) => ({ spell: c }));

function isInitialism(w, shouting) {
  if (shouting || w.length < 2 || w !== w.toUpperCase() || !/^[A-Z]+$/.test(w)) return false;
  if (LEXICON.has(w.toLowerCase()) && w.length > 3) return false;
  if (w.length <= 3) return !['I', 'A', 'OK'].includes(w) && !(LEXICON.has(w.toLowerCase()) && w.length === 3 && /[AEIOU]/.test(w[1]));
  if (!/[AEIOUY]/.test(w)) return true;
  // pronounceable acronyms (NASA, NATO, UNICEF) start with ≤2 consonants then a vowel and alternate
  return !/^[^AEIOU]{0,2}[AEIOUY][^AEIOU]{1,2}[AEIOUY]?/.test(w);
}

/**
 * Normalise text. Returns {phrases:[{words:[{text, emph, spell}], boundary, type}]}.
 * boundary: 'comma' | 'period' | 'question' | 'exclaim' | 'none'
 * type (sentence): 'statement' | 'yesno' | 'wh' | 'exclaim'
 */
export function normalize(text) {
  const src = String(text ?? '')
    .normalize('NFKC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ');
  const letters = src.replace(/[^A-Za-z]/g, '');
  const shouting = letters.length >= 8 && letters === letters.toUpperCase();
  const phrases = [];
  let cur = [];
  const push = (text, extra = {}) => { if (text) cur.push({ text: text.toLowerCase(), ...extra }); };
  const pushWords = (ws) => ws.forEach((w) => (typeof w === 'string' ? push(w) : push(w.spell, { spell: true })));
  const breakPhrase = (boundary) => {
    if (cur.length === 0) {
      // strengthen the previous boundary ("word, ." → period)
      if (phrases.length && rank(boundary) > rank(phrases[phrases.length - 1].boundary)) phrases[phrases.length - 1].boundary = boundary;
      return;
    }
    phrases.push({ words: cur, boundary });
    cur = [];
  };

  const toks = [...src.matchAll(TOKEN_RE)];
  for (let ti = 0; ti < toks.length; ti++) {
    const m = toks[ti];
    const g = m.groups;
    const next = toks[ti + 1];
    if (g.cur) pushWords(moneyWords(g.cur, g.amt, g.scale));
    else if (g.ord) pushWords(ordinal(g.ord));
    else if (g.hh) {
      if (Number(g.hh) <= 24 && Number(g.mm) < 60) pushWords(timeWords(g.hh, g.mm, g.ampm));
      else pushWords([...numberWords(g.hh), ...numberWords(g.mm)]);
    } else if (g.frn) {
      if (Number(g.frd) > 0 && Number(g.frd) <= 100 && Number(g.frn) < 100) pushWords(fraction(g.frn, g.frd));
      else pushWords([...numberWords(g.frn), 'slash', ...numberWords(g.frd)]);
    } else if (g.range) pushWords([...numberWords(g.range), 'to', ...numberWords(g.range2)]);
    else if (g.num) {
      // "-5" is negative only at a word boundary (not "pages 4-5", handled by range)
      const words = numberWords(g.num);
      pushWords(words);
      if (g.pct) push('percent');
    } else if (g.dotted) {
      const key = g.dotted.toLowerCase().replace(/\.$/, '');
      if (DOTTED[key]) pushWords(DOTTED[key]);
      else pushWords(spellLetters(g.dotted));
    } else if (g.word) {
      const w = g.word;
      const lw = w.toLowerCase();
      const hasPeriod = next && next.groups.punct === '.' && next.index === m.index + w.length;
      if (ABBREV[lw] && (hasPeriod || !NEEDS_PERIOD.has(lw)) && !(LEXICON.has(lw) && !hasPeriod)) {
        let exp = ABBREV[lw];
        // "St." before a capitalised name is Saint, after one it is Street
        if (lw === 'st') {
          const prevWord = toks[ti - 1]?.groups.word;
          exp = prevWord && /^[A-Z]/.test(prevWord) ? ['street'] : ['saint'];
        }
        if (lw === 'no' && !(toks[ti + 2] && toks[ti + 2].groups.num)) { push(w); continue; }
        pushWords(exp);
        if (hasPeriod) {
          // the period belongs to the abbreviation unless it is the very last token
          const after = toks[ti + 2];
          if (after && lw !== 'etc') ti++;
        }
      } else if (isInitialism(w, shouting)) pushWords(spellLetters(w));
      else push(w);
    } else if (g.punct) {
      const p = g.punct;
      if (p === '.' || p === '...' || p === '…') breakPhrase(p === '.' ? 'period' : 'comma');
      else if (p === '?') breakPhrase('question');
      else if (p === '!') breakPhrase('exclaim');
      else if (p === '"') continue;
      else breakPhrase('comma');
    } else if (g.sym) {
      if (g.sym === '/' || g.sym === '%' || g.sym === '+' || g.sym === '=' || g.sym === '&' || g.sym === '@' || g.sym === '°' || g.sym === '×') pushWords(SYMBOLS[g.sym]);
      else if (g.sym === '#' && next && next.groups.num) pushWords(SYMBOLS['#']);
    }
    // anything else (emoji, stray symbols) is silently dropped
  }
  breakPhrase('period');

  // sentence typing and long-phrase chunking
  const out = [];
  let sentence = [];
  const flush = () => {
    if (!sentence.length) return;
    const last = sentence[sentence.length - 1];
    let type = 'statement';
    if (last.boundary === 'question') type = WH.has(sentence[0].words[0]?.text) ? 'wh' : 'yesno';
    else if (last.boundary === 'exclaim') type = 'exclaim';
    for (const ph of sentence) { ph.type = type; out.push(...chunk(ph)); }
    sentence = [];
  };
  for (const ph of phrases) {
    sentence.push(ph);
    if (ph.boundary !== 'comma') flush();
  }
  flush();
  return { phrases: out };
}

function rank(b) { return { none: 0, comma: 1, period: 2, exclaim: 3, question: 3 }[b] ?? 0; }

/** Split phrases longer than 12 words before a conjunction so breath groups stay natural. */
function chunk(ph) {
  const res = [];
  let words = ph.words;
  while (words.length > 12) {
    let cut = -1;
    for (let i = 5; i < words.length - 3; i++) if (SPLIT_BEFORE.has(words[i].text)) { cut = i; if (i >= 8) break; }
    if (cut < 0) cut = Math.min(10, words.length - 3);
    res.push({ words: words.slice(0, cut), boundary: 'none', type: ph.type });
    words = words.slice(cut);
  }
  res.push({ ...ph, words });
  return res;
}
