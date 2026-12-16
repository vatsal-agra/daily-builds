// Prosody: segmental durations (Klatt 1979 rules) and the F0 contour.
//
// Input: phrases [{words:[{text, phones:[{ph,stress}], func, emph}], boundary, type}]
// Output: {segs:[{ph, dur, stress, word, ...}], f0:[[tMs, hz]...], words:[{text,start,end}]}

import { PHONEMES, PAUSE, isVowel, isConsonant } from './phonemes.js';

const PAUSE_MS = { none: 0, comma: 220, period: 420, question: 420, exclaim: 420 };
const LEAD_MS = 120, TAIL_MS = 200;

// legal English onsets (for syllabification by maximal onset)
const ONSETS = new Set([
  'P R', 'P L', 'B R', 'B L', 'T R', 'T W', 'D R', 'D W', 'K R', 'K L', 'K W', 'G R', 'G L', 'G W',
  'F R', 'F L', 'TH R', 'SH R', 'S P', 'S T', 'S K', 'S M', 'S N', 'S L', 'S W', 'S F',
  'S P R', 'S P L', 'S T R', 'S K R', 'S K W', 'S K L', 'P Y', 'B Y', 'K Y', 'F Y', 'M Y', 'V Y', 'HH Y', 'S P Y', 'S K Y',
]);

/** Split a word's phones into syllables; returns array of syllable index per phone. */
export function syllabify(phones) {
  const vi = [];
  phones.forEach((p, i) => { if (isVowel(p.ph)) vi.push(i); });
  const syl = new Array(phones.length).fill(0);
  if (vi.length === 0) return syl;
  let s = 0;
  for (let k = 0; k < vi.length; k++) {
    const v = vi[k];
    const nextV = vi[k + 1];
    if (nextV === undefined) { for (let i = v; i < phones.length; i++) syl[i] = s; break; }
    // consonants between v and nextV: maximal legal onset goes to next syllable
    const cluster = phones.slice(v + 1, nextV).map((p) => p.ph);
    let onsetLen = Math.min(1, cluster.length);
    for (let len = cluster.length; len >= 2; len--) {
      if (ONSETS.has(cluster.slice(cluster.length - len).join(' '))) { onsetLen = len; break; }
    }
    if (cluster.length === 1 && cluster[0] === 'NG') onsetLen = 0;
    const boundary = nextV - onsetLen;
    for (let i = v; i < boundary; i++) syl[i] = s;
    s++;
    for (let i = boundary; i < nextV; i++) syl[i] = s;
  }
  // leading consonants belong to the first syllable
  for (let i = 0; i < vi[0]; i++) syl[i] = 0;
  return syl;
}

/**
 * Flatten phrases into an annotated segment list and apply Klatt's duration rules.
 * opts: {rate}
 */
export function durations(phrases, opts = {}) {
  const rate = opts.rate ?? 1;
  const segs = [];
  const words = [];
  segs.push({ ph: PAUSE, dur: LEAD_MS, stress: -1 });
  phrases.forEach((phrase, pi) => {
    const pw = phrase.words.filter((w) => w.phones && w.phones.length);
    pw.forEach((w, wi) => {
      const syl = syllabify(w.phones);
      const nSyl = Math.max(1, Math.max(...syl) + 1);
      const wordStart = segs.length;
      w.phones.forEach((p, i) => {
        segs.push({
          ph: p.ph, stress: p.stress, phrase: pi, wordIdx: words.length, syl: syl[i], nSyl,
          wordInitial: i === 0, wordFinal: i === w.phones.length - 1,
          lastSylOfWord: syl[i] === nSyl - 1,
          lastWordOfPhrase: wi === pw.length - 1,
          func: !!w.func, emph: !!w.emph, noAccent: !!w.noAccent, rateMul: w.rate || 1, pitchMul: w.pitch || 1,
          sylStress: 0,
        });
      });
      // syllable stress for consonants = stress of their syllable's vowel
      const ws = segs.slice(wordStart);
      for (const sg of ws) {
        const v = ws.find((x) => x.syl === sg.syl && isVowel(x.ph));
        sg.sylStress = v ? v.stress : 0;
      }
      words.push({ text: w.text, first: wordStart, last: segs.length - 1 });
    });
    const p = phrase.pauseMs ?? PAUSE_MS[phrase.boundary] ?? 0;
    const isLast = pi === phrases.length - 1;
    if (isLast) segs.push({ ph: PAUSE, dur: TAIL_MS, stress: -1, boundary: phrase.boundary });
    else if (p > 0) segs.push({ ph: PAUSE, dur: p / Math.sqrt(rate), stress: -1, boundary: phrase.boundary });
    else if (segs.length) segs[segs.length - 1].minorBreakAfter = true;
  });

  // phrase-final syllable marking (only for phrases ending in a real boundary)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.ph === PAUSE) continue;
    s.phraseFinal = s.lastWordOfPhrase && s.lastSylOfWord;
    const ph = phrases[s.phrase];
    s.clauseFinal = s.phraseFinal && ph && ph.boundary !== 'none';
  }

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.ph === PAUSE) continue;
    const P = PHONEMES[s.ph];
    let min = P.min, inh = P.inh;
    let pr = 1;
    const vowel = isVowel(s.ph);
    const prev = segs[i - 1], next = segs[i + 1];
    // Rule 2: clause-final lengthening (vowel and post-vocalic consonants of the final syllable)
    if (s.clauseFinal) {
      let afterVowel = vowel;
      for (let k = i - 1; !afterVowel && k >= 0 && segs[k].wordIdx === s.wordIdx; k--) {
        if (segs[k].syl === s.syl && isVowel(segs[k].ph)) afterVowel = true;
      }
      if (afterVowel) pr *= 1.4;
    }
    // Rule 3: non-phrase-final shortening of syllabic segments
    if (vowel && !s.phraseFinal) pr *= 0.6;
    // Rule 4: non-word-final shortening
    if (vowel && !s.lastSylOfWord) pr *= 0.85;
    // Rule 5: polysyllabic shortening
    if (vowel && s.nSyl > 1) pr *= 0.8;
    // Rule 6: non-initial consonant shortening
    if (!vowel && !s.wordInitial) pr *= 0.85;
    // Rule 7: unstressed shortening
    const stressed = vowel ? s.stress >= 1 : s.sylStress >= 1;
    if (!stressed || s.func) {
      min *= 0.5;
      pr *= vowel ? 0.5 : 0.7;
    }
    // Rule 8: emphasis
    if (s.emph && vowel) pr *= 1.4;
    // Rule 9: post-vocalic context of vowels (strongest phrase-finally)
    if (vowel && next && next.ph !== PAUSE && next.wordIdx === s.wordIdx && !isVowel(next.ph)) {
      const N = PHONEMES[next.ph];
      let f = 1;
      if (N.cls === 'stop' && !N.voiced) f = 0.7;
      else if (N.cls === 'fric' && N.voiced) f = 1.6;
      else if (N.cls === 'stop' && N.voiced) f = 1.2;
      else if (N.cls === 'nasal') f = 0.85;
      if (!s.phraseFinal) f = Math.sqrt(f);
      pr *= f;
    } else if (vowel && s.wordFinal) pr *= 1.2;
    // Rule 10: clusters
    const pc = prev && prev.ph !== PAUSE && prev.wordIdx === s.wordIdx;
    const nc = next && next.ph !== PAUSE && next.wordIdx === s.wordIdx;
    if (vowel) {
      if (nc && isVowel(next.ph)) pr *= 1.2;
      if (pc && isVowel(prev.ph)) pr *= 0.7;
    } else {
      const cPrev = pc && isConsonant(prev.ph), cNext = nc && isConsonant(next.ph);
      if (cPrev && cNext) pr *= 0.5;
      else if (cPrev || cNext) pr *= 0.7;
    }
    let dur = min + (inh - min) * pr;
    // emphasised syllables are lengthened as a whole, not just their compressible part
    if (s.emph && s.sylStress >= 1) dur *= vowel ? 1.25 : 1.1;
    // Rule 11: aspiration lengthening of a stressed sonorant after a voiceless stop
    if (prev && ['P', 'T', 'K'].includes(prev.ph) && (vowel || P.cls === 'glide' || P.cls === 'liquid') && s.sylStress >= 1) dur += 25;
    // utterance/clause-final consonants after the vowel are much longer than Klatt's
    // percentages allow for (isolated words: "pin", "fill"); scale the whole segment
    if (s.clauseFinal && !vowel && s.wordFinal && phrases[s.phrase].boundary !== 'comma') {
      const cls = P.cls;
      if (cls === 'nasal' || cls === 'liquid' || cls === 'glide') dur *= 1.8;
      else if (cls === 'fric') dur *= 1.3;
    }
    s.dur = dur / (rate * (s.rateMul || 1));
  }
  return { segs, words };
}

/**
 * F0 contour: declining baseline, H* pitch accents on stressed syllables of content words,
 * downstep, boundary tones (L-L% statements, H-H% yes/no questions, L-H% continuation),
 * and consonantal micro-prosody.
 * opts: {f0 (base Hz), range (multiplier), monotone}
 */
export function intonation(segs, phrases, opts = {}) {
  const base = opts.f0 ?? 110;
  const range = opts.range ?? 1;
  let t = 0;
  for (const s of segs) { s.start = t; t += s.dur; }
  const total = t;
  if (opts.monotone) return [[0, base], [total, base]];
  const pts = [];
  // group segments per phrase
  const byPhrase = new Map();
  segs.forEach((s) => { if (s.phrase !== undefined) (byPhrase.get(s.phrase) || byPhrase.set(s.phrase, []).get(s.phrase)).push(s); });
  for (const [pi, ss] of [...byPhrase.entries()].sort((a, b) => a[0] - b[0])) {
    const ph = phrases[pi];
    const t0 = ss[0].start, t1 = ss[ss.length - 1].start + ss[ss.length - 1].dur;
    const span = Math.max(1, t1 - t0);
    const isQ = ph.type === 'yesno' && ph.boundary === 'question';
    const startHz = base * (ph.type === 'exclaim' ? 1.12 : 1.05);
    const endHz = base * 0.88;
    const baseline = (tm) => startHz + (endHz - startHz) * Math.min(1, Math.max(0, (tm - t0) / span));
    // accented vowels: primary-stressed vowels of content words (or emphasised words)
    const accents = ss.filter((s) => isVowel(s.ph) && ((s.stress === 1 && !s.func && !s.noAccent) || (s.emph && s.stress >= 1)));
    pts.push([t0, baseline(t0)]);
    let strength = ph.type === 'exclaim' ? 0.4 : 0.3;
    accents.forEach((a, k) => {
      const isNuclear = k === accents.length - 1;
      const amp = (a.emph ? 0.55 : strength) * range;
      const peakT = a.start + a.dur * 0.45;
      if (isQ && isNuclear) {
        // L* on the nuclear accent of a yes/no question
        pts.push([a.start, baseline(a.start) * 0.95]);
        pts.push([peakT, baseline(peakT) * (1 - 0.08 * range)]);
      } else {
        pts.push([a.start, baseline(a.start) * (1 + amp * 0.25)]);
        pts.push([peakT, baseline(peakT) * (1 + amp)]);
        pts.push([a.start + a.dur, baseline(a.start + a.dur) * (1 + amp * 0.55)]);
      }
      strength *= 0.85; // downstep
    });
    // boundary tones
    if (ph.boundary === 'question' && isQ) {
      pts.push([t1 - Math.min(150, span * 0.3), base * (1 + 0.1 * range)]);
      pts.push([t1, base * (1 + 0.55 * range)]);
    } else if (ph.boundary === 'comma' || ph.boundary === 'none') {
      pts.push([t1 - Math.min(80, span * 0.2), baseline(t1) * 0.97]);
      pts.push([t1, baseline(t1) * (1 + 0.1 * range)]);
    } else {
      pts.push([t1, base * (1 - 0.22 * Math.min(1, range))]);
    }
  }
  pts.sort((a, b) => a[0] - b[0]);
  // micro-prosody: F0 is raised briefly after voiceless obstruents, lowered after voiced ones
  const interp = (tm) => {
    if (!pts.length) return base;
    if (tm <= pts[0][0]) return pts[0][1];
    if (tm >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let lo = 0, hi = pts.length - 1; // binary search: first point with time ≥ tm
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] < tm) lo = mid + 1; else hi = mid; }
    const [a, ha] = pts[lo - 1], [b, hb] = pts[lo];
    return b > a ? ha + (hb - ha) * (tm - a) / (b - a) : hb;
  };
  const micro = [];
  for (let i = 1; i < segs.length; i++) {
    const s = segs[i], p = segs[i - 1];
    if (!isVowel(s.ph) || p.ph === PAUSE) continue;
    const P = PHONEMES[p.ph];
    if (['stop', 'fric', 'affric', 'aspir'].includes(P.cls)) {
      const f = P.voiced ? 0.96 : 1.07;
      micro.push([s.start + 1, interp(s.start) * f], [s.start + Math.min(40, s.dur * 0.5), interp(s.start + Math.min(40, s.dur * 0.5))]);
    }
  }
  const all = [...pts, ...micro].sort((a, b) => a[0] - b[0]);
  if (all.length === 0) return [[0, base], [total, base]];
  if (all[0][0] > 0) all.unshift([0, all[0][1]]);
  all.push([total, all[all.length - 1][1]]);
  // [[pitch x]] markup scales the contour inside the words it covers
  const pitchAt = (tm) => {
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid].start <= tm) lo = mid; else hi = mid - 1; }
    return segs[lo].pitchMul || 1;
  };
  return all.map(([a, b]) => [a, Math.max(40, b * pitchAt(a))]);
}
