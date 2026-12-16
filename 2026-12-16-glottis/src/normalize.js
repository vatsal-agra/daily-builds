// Text normaliser: raw text → phrases of words with boundary types and sentence types.
//
//   "Dr. Smith paid $3.50 on Jan. 5th, 1984 — 50% more?"
//   → [{words:[doctor smith paid three dollars and fifty cents on january fifth], boundary:'comma'},
//      {words:[nineteen eighty four], boundary:'comma'},
//      {words:[fifty percent more], boundary:'question', type:'yesno'}]

import { cardinal, ordinal, year, decimal, fraction, digitByDigit } from './numbers.js';
import { LEXICON } from './lexicon.js';
import { parsePhonemeString } from './g2p.js';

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
const DOTTED = { 'e.g': ['for', 'example'], 'i.e': ['that', 'is'], 'a.m': [{ spell: 'a' }, { spell: 'm' }], 'p.m': [{ spell: 'p' }, { spell: 'm' }] };
// abbreviations that normally precede a name: their period never ends a sentence
const TITLES = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'mt', 'no', 'vs', 'fig', 'ch', 'vol']);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const FRACTION_DENOMS = new Set([2, 3, 4, 5, 6, 8, 10, 16, 32, 64, 100]);
const VULGAR = { '½': [1, 2], '⅓': [1, 3], '⅔': [2, 3], '¼': [1, 4], '¾': [3, 4], '⅕': [1, 5], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8] };
const SUPER = { '²': 'squared', '³': 'cubed' };
const LEGAL_ONSET = /^(?:[BCDFGHJKLMNPRSTVWYZ]|BL|BR|CH|CL|CR|DR|FL|FR|GL|GR|KN|PH|PL|PR|SC|SH|SK|SL|SM|SN|SP|ST|SW|TH|TR|TW|WH|WR|SCR|SPL|SPR|STR|SQU|QU)?[AEIOUY]/;

/** Fold accented Latin letters to ASCII (café → cafe, straße → strasse) and expand ½, ². */
function preclean(text) {
  return String(text ?? '')
    .replace(/(\d?)([½⅓⅔¼¾⅕⅛⅜⅝⅞])/g, (_, d, f) => {
      const [n, den] = VULGAR[f];
      return (d ? d + ' and ' : ' ') + n + '/' + den + ' ';
    })
    .replace(/[²³]/g, (c) => ' ' + SUPER[c] + ' ')
    .replace(/[⁰¹⁴-⁹]+/g, (c) => ' to the power ' + [...c].map((x) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(x)).join('') + ' ')
    .replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').replace(/[þÞ]/g, 'th')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .normalize('NFKC');
}
const SYMBOLS = { '&': ['and'], '@': ['at'], '+': ['plus'], '=': ['equals'], '%': ['percent'], '/': ['slash'], '#': ['number'], '°': ['degrees'], '×': ['times'], '*': ['times'] };
const CURRENCY = { $: ['dollar', 'dollars', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '€': ['euro', 'euros', 'cent', 'cents'] };
const WH = new Set(['who', 'what', 'when', 'where', 'why', 'how', 'which', 'whose', 'whom']);
const SPLIT_BEFORE = new Set(['and', 'but', 'or', 'because', 'which', 'while', 'although', 'though', 'unless', 'whereas']);

const TOKEN_RE = new RegExp([
  /\[\[\s*(?<ck>[A-Za-z]+)\s*(?<cv>[^\]]*?)\s*\]\]/.source,
  /\{(?<lit>[^{}]*)\}/.source,
  /(?<star>\*(?=[\w{])|(?<=[\w}.!?,])\*)/.source,
  /(?<iso>\d{4})-(?<isom>\d{2})-(?<isod>\d{2})(?![\d-])/.source,
  /(?<chain>\d+(?:-\d+){2,})/.source,
  /(?<neg>-)?(?<cur>[$£€])\s?(?<amt>(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?)(?:\s?(?<scale>thousand|million|billion|trillion)\b)?/.source,
  /(?<ord>\d+)(?<ordsuf>st|nd|rd|th)\b/.source,
  /(?<hh>\d{1,2}):(?<mm>\d{2})(?:\s?(?<ampm>[ap])\.?m\b\.?)?/.source,
  /(?<frn>\d+)\/(?<frd>\d+)(?![\d/])/.source,
  /(?<range>\d+)[-–](?<range2>\d+)(?![\d-])/.source,
  /(?<num>(?:(?<![\w-])-)?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))(?<pct>%)?/.source,
  /(?<dotted>(?:[A-Za-z]\.){2,})/.source,
  /(?<word>[A-Za-z]+(?:['’][A-Za-z]+)*)/.source,
  /(?<punct>\.{3}|…|[.,;:!?()[\]"—–])/.source,
  /(?<sym>[&@+=%/#°×*])/.source,
  /(?<other>\S)/.source,
].join('|'), 'gu');

function numberWords(raw, { allowYear = true } = {}) {
  let s = raw.replace(/,/g, '');
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  let words;
  if (s.startsWith('.')) words = ['point', ...digitByDigit(s.slice(1))];
  else if (s.includes('.')) words = decimal(s);
  else if (allowYear && !raw.includes(',') && /^\d{4}$/.test(s) && Number(s) >= 1100 && Number(s) <= 2099 && Number(s) % 1000 !== 0) words = year(s);
  else if (s.length > 1 && s.startsWith('0')) words = digitByDigit(s);
  else if (s.length > 15) words = digitByDigit(s);
  else words = cardinal(s);
  return neg ? ['minus', ...words] : words;
}

function moneyWords(sym, amt, scale) {
  const [unit, units, sub, subs] = CURRENCY[sym];
  const clean = amt.replace(/,/g, '');
  if (!/\d/.test(clean)) return [units];
  if (scale) {
    const n = clean.includes('.') ? decimal(clean) : cardinal(clean);
    return [...n, scale, units];
  }
  const [i, f = ''] = clean.split('.');
  const out = [];
  const iv = Number(i);
  const cents = f ? Number((f + '0').slice(0, 2)) : 0;
  if (iv > 0 || cents === 0) out.push(...cardinal(i || '0'), iv === 1 ? unit : units);
  if (f) {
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
  if (w.length < 2 || w !== w.toUpperCase() || !/^[A-Z]+$/.test(w)) return false;
  const lw = w.toLowerCase();
  if (LEXICON.has(lw) && (shouting || w.length > 3)) return false;
  if (!/[AEIOUY]/.test(w)) return true;
  if (w.length <= 3) {
    if (['I', 'A', 'OK'].includes(w)) return false;
    // in all-caps text a CVC word ("CAT") is a word; elsewhere short caps are acronyms (USA, FBI)
    return shouting ? !/^[^AEIOU][AEIOUY][^AEIOU]$/.test(w) : true;
  }
  // pronounceable acronyms (NASA, NATO, UNICEF) begin with a legal onset and alternate
  return !(LEGAL_ONSET.test(w) && /^[^AEIOU]{0,3}[AEIOUY]+[^AEIOU]{1,2}[AEIOUY]/.test(w));
}

/**
 * Normalise text. Returns {phrases:[{words:[{text, emph, spell}], boundary, type}]}.
 * boundary: 'comma' | 'period' | 'question' | 'exclaim' | 'none'
 * type (sentence): 'statement' | 'yesno' | 'wh' | 'exclaim'
 */
export function normalize(text) {
  const src = preclean(text)
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ');
  const letters = src.replace(/[^A-Za-z]/g, '');
  // "shouting": the whole text is upper case and has several words, so caps carry no acronym signal
  const shouting = letters.length >= 4 && letters === letters.toUpperCase() && (src.match(/[A-Za-z]+/g) || []).length >= 2;
  const phrases = [];
  let cur = [];
  // markup state: *emphasis*, [[rate x]], [[pitch x]]
  let emph = false, rateMul = 1, pitchMul = 1;
  const push = (text, extra = {}) => {
    if (!text) return;
    const w = { text: text.toLowerCase(), ...extra };
    if (emph) w.emph = true;
    if (rateMul !== 1) w.rate = rateMul;
    if (pitchMul !== 1) w.pitch = pitchMul;
    cur.push(w);
  };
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
    if (g.ck) {
      const key = g.ck.toLowerCase();
      const val = Number(g.cv);
      const need = (lo, hi) => {
        if (!/^\d+(\.\d+)?$/.test(g.cv) || val < lo || val > hi) throw new Error(`[[${key} ${g.cv}]]: value must be a number from ${lo} to ${hi}`);
      };
      if (key === 'rate') { need(0.3, 4); rateMul = val; }
      else if (key === 'pitch') { need(0.25, 4); pitchMul = val; }
      else if (key === 'pause') {
        need(0, 5000);
        breakPhrase('comma');
        if (phrases.length) phrases[phrases.length - 1].pauseMs = Math.max(phrases[phrases.length - 1].pauseMs ?? 0, val);
      } else if (key === 'reset') { rateMul = 1; pitchMul = 1; emph = false; }
      else throw new Error(`unknown markup [[${g.ck}]] (use rate, pitch, pause or reset)`);
    } else if (g.lit !== undefined) {
      const phones = parsePhonemeString(g.lit);
      if (phones.length) push('{' + g.lit.trim() + '}', { phones, source: 'literal' });
    } else if (g.star) {
      emph = !emph;
    } else if (g.iso) {
      const mo = Number(g.isom), d = Number(g.isod);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) pushWords([MONTHS[mo - 1], ...ordinal(String(d)), ...numberWords(g.iso)]);
      else pushWords([...numberWords(g.iso), ...digitByDigit(g.isom), ...digitByDigit(g.isod)]);
    } else if (g.chain) {
      // phone numbers and codes: 1-800-555-1212 → digit groups with short breaks
      const groups = g.chain.split('-');
      groups.forEach((grp, k) => {
        pushWords(grp.length >= 3 || grp.startsWith('0') ? digitByDigit(grp) : cardinal(grp));
        if (k < groups.length - 1) breakPhrase('none');
      });
    } else if (g.cur) {
      if (g.neg) push('minus');
      pushWords(moneyWords(g.cur, g.amt, g.scale));
    }
    else if (g.ord) pushWords(ordinal(g.ord));
    else if (g.hh) {
      if (Number(g.hh) <= 24 && Number(g.mm) < 60) pushWords(timeWords(g.hh, g.mm, g.ampm));
      else pushWords([...numberWords(g.hh), ...numberWords(g.mm)]);
    } else if (g.frn) {
      const fn = Number(g.frn), fd = Number(g.frd);
      if (fd > 0 && FRACTION_DENOMS.has(fd) && fn < 100) pushWords(fraction(g.frn, g.frd));
      else if (fn >= 1 && fn <= 12 && fd >= 1 && fd <= 31) pushWords([MONTHS[fn - 1], ...ordinal(g.frd)]);
      else if (fd > 0 && fd <= 100 && fn < 100) pushWords(fraction(g.frn, g.frd));
      else pushWords([...numberWords(g.frn), 'slash', ...numberWords(g.frd)]);
    } else if (g.range) pushWords([...numberWords(g.range), 'to', ...numberWords(g.range2)]);
    else if (g.num) {
      const words = numberWords(g.num);
      // decades and plurals: "1990s" → nineteen nineties, "100s" → one hundreds
      const sTok = next && next.groups.word && /^s$/i.test(next.groups.word) && next.index === m.index + m[0].length;
      if (sTok && !g.pct) {
        const last = words[words.length - 1];
        words[words.length - 1] = last.endsWith('y') ? last.slice(0, -1) + 'ies' : last.endsWith('x') ? last + 'es' : last + 's';
        ti++;
      }
      pushWords(words);
      if (g.pct) push('percent');
    } else if (g.dotted) {
      const key = g.dotted.toLowerCase().replace(/\.$/, '');
      if (DOTTED[key]) pushWords(DOTTED[key]);
      else pushWords(spellLetters(g.dotted));
    } else if (g.word) {
      const w = g.word;
      const lw = w.toLowerCase();
      // camelCase / brand names: "iPhone" → i phone, "JavaScript" → java script
      if (/[a-z][A-Z]/.test(w) && !/^[A-Z]{2,}s$/.test(w) && !/^(Mc|Mac|De|Di|La|Le|Van|Von)[A-Z][a-z]+$/.test(w)) {
        for (const part of w.match(/[A-Z]{2,}(?![a-z])|[A-Z]?[a-z']+|[A-Z]/g) || []) {
          if (isInitialism(part, false) || part.length === 1) pushWords(spellLetters(part));
          else push(part);
        }
        continue;
      }
      // plural initialisms: "TVs", "CDs" → T V's
      if (/^[A-Z]{2,}s$/.test(w) && !shouting) {
        pushWords(spellLetters(w.slice(0, -1)));
        cur[cur.length - 1].plural = true;
        continue;
      }
      // a lone letter other than the article "a" is read by its name ("x equals y")
      if (w.length === 1 && lw !== 'a' && w !== 'I') { pushWords(spellLetters(w)); continue; }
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
          // the period belongs to the abbreviation, unless it is the last token or (for
          // non-title abbreviations) a capitalised word follows: "on Main St. He is…"
          const after = toks[ti + 2];
          const endsSentence = !after || (!TITLES.has(lw) && after.groups.word && /^[A-Z]/.test(after.groups.word) && !(lw === 'st' && exp[0] === 'saint'));
          if (!endsSentence) ti++;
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
      if (g.sym === '/' || g.sym === '%' || g.sym === '+' || g.sym === '=' || g.sym === '&' || g.sym === '@' || g.sym === '°' || g.sym === '×' || g.sym === '*') pushWords(SYMBOLS[g.sym]);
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
