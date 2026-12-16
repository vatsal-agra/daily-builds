// Phoneme timeline → synthesiser parameter frames.
//
// Formant tracks use dominance-ranked boundary values (Holmes, Mattingly & Shearme 1964,
// as used in MITalk/rsynth): at each phoneme boundary the higher-ranked segment decides
// the boundary value — consonants via a locus equation
//     boundary = locus + k · (vowelTarget − locus)
// — and the transition extends a class-dependent time into each neighbour.
// Source amplitudes are switched per sub-phase (stop closure / burst, affricate
// frication, aspiration after voiceless stops) and smoothed with short ramps.

import { PHONEMES, PAUSE, isVowel, isSonorant } from './phonemes.js';
import { FRAME_MS, DEFAULT_FIXED } from './klatt.js';

const SCHWA = PHONEMES.AX;

// transition durations (ms): ext = into the neighbour, int = inside the dominant segment
const TRANS = {
  stop: { ext: 45, int: 0 },
  affric: { ext: 45, int: 10 },
  fric: { ext: 40, int: 20 },
  nasal: { ext: 40, int: 15 },
  glide: { ext: 70, int: 40 },
  liquid: { ext: 65, int: 35 },
  flap: { ext: 30, int: 10 },
  vowel: { ext: 50, int: 50 },
  diph: { ext: 50, int: 50 },
  aspir: { ext: 0, int: 0 },
  pause: { ext: 0, int: 0 },
};

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Formant target (index 0..2) of a segment at relative position (0 start .. 1 end). */
function targetOf(seg, i, rel) {
  const P = PHONEMES[seg.ph];
  let t = P.f[i];
  if (P.cls === 'diph') {
    const g = Math.min(1, Math.max(0, (rel - 0.25) / 0.55));
    t = P.f[i] + (P.f2[i] - P.f[i]) * smooth(g);
  }
  if (isVowel(seg.ph) && seg.stress === 0 && seg.ph !== 'AX' && seg.ph !== 'IX' && seg.ph !== 'AXR') {
    t = 0.75 * t + 0.25 * SCHWA.f[i]; // undershoot of unstressed vowels
  }
  return t;
}

/** Resolve transparent segments (HH, pauses) to borrow formants from neighbours. */
function resolvedNeighbor(segs, j, dir) {
  let k = j;
  while (k >= 0 && k < segs.length && PHONEMES[segs[k].ph].transparent) k += dir;
  return k >= 0 && k < segs.length ? k : -1;
}

function boundary(segs, L, R, i) {
  // returns {value, dl, dr}: boundary value and transition durations inside L and R
  const PL = PHONEMES[segs[L].ph], PR = PHONEMES[segs[R].ph];
  const tl = targetOf(segs[L], i, 1), tr = targetOf(segs[R], i, 0);
  const locusVal = (P, own, other) => {
    if (P.locus && P.locus[i] != null) return P.locus[i] + P.k * (other - P.locus[i]);
    return 0.7 * own + 0.3 * other;
  };
  if (PL.rank > PR.rank) {
    const tr2 = TRANS[PL.cls];
    return { value: locusVal(PL, tl, tr), dl: tr2.int, dr: tr2.ext };
  }
  if (PR.rank > PL.rank) {
    const tr2 = TRANS[PR.cls];
    return { value: locusVal(PR, tr, tl), dl: tr2.ext, dr: tr2.int };
  }
  const d = Math.min(TRANS[PL.cls].ext, TRANS[PR.cls].ext);
  return { value: (tl + tr) / 2, dl: d, dr: d };
}

/**
 * Compute per-segment boundary specs for formant i (0..2).
 * Returns arrays start[j] = {value, d}, end[j] = {value, d}.
 */
function boundarySpecs(segs, i) {
  const n = segs.length;
  const start = new Array(n), end = new Array(n);
  for (let j = 0; j < n; j++) { start[j] = null; end[j] = null; }
  for (let j = 0; j + 1 < n; j++) {
    const L = PHONEMES[segs[j].ph].transparent ? -1 : j;
    const R = PHONEMES[segs[j + 1].ph].transparent ? -1 : j + 1;
    if (L < 0 || R < 0) continue;
    const b = boundary(segs, L, R, i);
    end[L] = { value: b.value, d: b.dl };
    start[R] = { value: b.value, d: b.dr };
  }
  return { start, end };
}

function segFormant(segs, j, i, tIn, specs) {
  // value of formant i inside (non-transparent) segment j at time tIn (ms from segment start)
  const seg = segs[j];
  const dur = seg.dur;
  const rel = dur > 0 ? tIn / dur : 0;
  const T = targetOf(seg, i, rel);
  const s = specs.start[j], e = specs.end[j];
  let d0 = s ? s.d : 0, d1 = e ? e.d : 0;
  if (d0 + d1 > dur) { const sc = dur / (d0 + d1); d0 *= sc; d1 *= sc; }
  let v = T;
  if (s && tIn < d0) v = s.value + (T - s.value) * smooth(tIn / d0);
  if (e && tIn > dur - d1) {
    const base = s && dur - d1 < d0 ? v : T;
    v = base + (e.value - base) * smooth((tIn - (dur - d1)) / d1);
  }
  return v;
}

/**
 * Build the parameter frames.
 * segs: [{ph, dur(ms), stress, emph?, phraseFinal?}]
 * f0points: [[tMs, hz], ...] (sorted)
 * voice: {formantScale, bwScale, oq, tl, breath, fixed?}
 */
export function makeFrames(segs, f0points, voice = {}, frameMs = FRAME_MS) {
  const fsc = voice.formantScale ?? 1;
  const f1sc = voice.f1Scale ?? fsc;
  const bwsc = voice.bwScale ?? 1;
  const fixed = { ...DEFAULT_FIXED, ...(voice.fixed || {}) };
  let t = 0;
  for (const s of segs) { s.start = t; t += s.dur; }
  const total = t;
  annotateAspiration(segs);
  const specs = [0, 1, 2].map((i) => boundarySpecs(segs, i));
  const nFrames = Math.max(1, Math.ceil(total / frameMs));
  const frames = [];
  let j = 0;
  for (let k = 0; k < nFrames; k++) {
    const tm = k * frameMs + frameMs / 2;
    while (j < segs.length - 1 && tm >= segs[j].start + segs[j].dur) j++;
    const seg = segs[j];
    const P = PHONEMES[seg.ph];
    const tIn = Math.min(seg.dur, Math.max(0, tm - seg.start));

    // ---- formants ------------------------------------------------------------
    let fj = j;
    if (P.transparent) {
      // borrow from next real segment (HH colours itself with the following vowel),
      // pauses hold the previous one
      const nx = resolvedNeighbor(segs, j, P.cls === 'aspir' ? 1 : -1);
      const alt = resolvedNeighbor(segs, j, P.cls === 'aspir' ? -1 : 1);
      fj = nx >= 0 ? nx : alt;
    }
    const F = [0, 0, 0], B = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      if (fj < 0) { F[i] = SCHWA.f[i]; B[i] = SCHWA.b[i]; continue; }
      const sg = segs[fj];
      const tt = fj === j ? tIn : fj > j ? 0 : sg.dur;
      F[i] = segFormant(segs, fj, i, tt, specs[i]);
      B[i] = PHONEMES[sg.ph].b[i];
    }
    if (P.cls === 'aspir') { B[0] += 150; B[1] += 60; B[2] += 60; }

    // ---- source amplitudes for this sub-phase ------------------------------------
    const fr = sourceAt(segs, j, tIn);
    if (fr.av > 0 && voice.breath && P.cls !== 'nasal') fr.ah = Math.max(fr.ah, voice.breath - Math.max(0, 60 - fr.av));
    if (voice.whisper) { fr.ah = Math.max(fr.ah, fr.av > 0 ? fr.av - 2 : 0); fr.av = 0; B[0] += 80; }

    // nasal zero: cancels the fixed nasal pole except in/near nasals
    let fnz = fixed.fnp;
    if (P.cls === 'nasal') fnz = P.fnz;
    else {
      const prev = segs[j - 1], next = segs[j + 1];
      if (isVowel(seg.ph)) {
        if (next && PHONEMES[next.ph].cls === 'nasal' && tIn > seg.dur - 50) fnz = fixed.fnp + (360 - fixed.fnp) * smooth((tIn - (seg.dur - 50)) / 50);
        if (prev && PHONEMES[prev.ph].cls === 'nasal' && tIn < 40) fnz = 360 + (fixed.fnp - 360) * smooth(tIn / 40);
      }
    }
    frames.push({
      f0: 100, av: fr.av, ah: fr.ah, af: fr.af,
      tl: voice.tl ?? 6, oq: voice.oq ?? 0.5,
      f1: F[0] * f1sc, f2: F[1] * fsc, f3: F[2] * fsc,
      f4: fixed.f4 * fsc, f5: fixed.f5 * fsc, f6: fixed.f6 * fsc,
      b1: B[0] * bwsc, b2: B[1] * bwsc, b3: B[2] * bwsc, b4: fixed.b4 * bwsc, b5: fixed.b5 * bwsc,
      fnz: fnz * (P.cls === 'nasal' ? fsc : 1),
      a2: fr.a2, a3: fr.a3, a4: fr.a4, a5: fr.a5, a6: fr.a6, ab: fr.ab,
    });
  }
  smoothAmplitudes(frames);
  applyF0(frames, f0points, frameMs);
  return { frames, totalMs: total };
}

/** Aspiration (voice-onset time) after voiceless stops lives at the start of the next segment. */
function annotateAspiration(segs) {
  for (let j = 0; j < segs.length; j++) {
    segs[j].aspMs = 0;
    segs[j].releaseWeak = false;
  }
  for (let j = 0; j < segs.length; j++) {
    const s = segs[j];
    const P = PHONEMES[s.ph];
    if (P.cls !== 'stop') continue;
    const next = segs[j + 1];
    if (!next || next.ph === PAUSE || !isSonorant(next.ph) || PHONEMES[next.ph].cls === 'nasal') {
      s.releaseWeak = true;
      continue;
    }
    if (P.voiced) continue;
    const prev = segs[j - 1];
    const afterS = prev && prev.ph === 'S';
    // stressed onset: next vowel (or the vowel after a glide/liquid) carries stress
    const v = isVowel(next.ph) ? next : segs[j + 2];
    const stressed = v && isVowel(v.ph) && v.stress >= 1;
    const vot = afterS ? 10 : stressed ? 55 : 30;
    next.aspMs = Math.min(vot, next.dur * 0.6);
  }
}

const ASP_DB = 50; // aspiration level after voiceless stops (≈ −15 dB re vowel)
const ZERO_PAR = { a2: 0, a3: 0, a4: 0, a5: 0, a6: 0, ab: 0 };

function sourceAt(segs, j, tIn) {
  const s = segs[j];
  const P = PHONEMES[s.ph];
  let av = P.av, ah = P.ah, af = P.af;
  let par = P.par ? { ...P.par } : { ...ZERO_PAR };
  if (P.cls === 'stop' || P.cls === 'affric') {
    const burstMs = Math.min(P.burst.ms, s.dur * 0.4);
    const fricMs = P.cls === 'affric' ? s.dur * P.fricFrac : 0;
    const closEnd = s.dur - burstMs - fricMs;
    if (tIn < closEnd) {
      // closure: silence, or a low voice bar for voiced stops
      av = P.voiced ? 42 : 0; ah = 0; af = 0; par = { ...ZERO_PAR };
    } else if (tIn < closEnd + burstMs) {
      av = P.voiced ? 44 : 0; ah = 0; af = P.burst.af - (s.releaseWeak ? 8 : 0);
      par = { ...P.burst.par };
    } else {
      // affricate frication phase
      av = P.voiced ? 48 : 0; af = P.af;
    }
  }
  if (s.aspMs > 0 && tIn < s.aspMs) {
    av = 0; ah = ASP_DB; af = 0; par = { ...ZERO_PAR };
  }
  if (isSonorant(s.ph)) {
    if (isVowel(s.ph) && s.stress === 0) av -= 3;
    if (s.emph && isVowel(s.ph)) av += 3;
    // utterance/phrase-final amplitude decay
    if (s.phraseFinal && isVowel(s.ph) && s.dur > 0) av -= 8 * smooth(tIn / s.dur);
  }
  return { av, ah, af, ...par };
}

function smoothAmplitudes(frames) {
  // 3-tap smoothing in the dB domain gives ~10 ms onset/offset ramps without smearing bursts badly
  const keys = ['av', 'ah', 'af'];
  for (const k of keys) {
    const src = frames.map((f) => f[k]);
    for (let i = 0; i < frames.length; i++) {
      const a = src[Math.max(0, i - 1)], b = src[i], c = src[Math.min(frames.length - 1, i + 1)];
      // onsets of bursts must stay sharp: only smooth decreases and voicing
      frames[i][k] = k === 'af' && b > a ? b : 0.25 * a + 0.5 * b + 0.25 * c;
    }
  }
}

function applyF0(frames, pts, frameMs) {
  if (!pts || pts.length === 0) return;
  let p = 0;
  for (let k = 0; k < frames.length; k++) {
    const t = k * frameMs + frameMs / 2;
    while (p < pts.length - 2 && t > pts[p + 1][0]) p++;
    let hz;
    if (t <= pts[0][0]) hz = pts[0][1];
    else if (t >= pts[pts.length - 1][0]) hz = pts[pts.length - 1][1];
    else {
      const [t0, h0] = pts[p], [t1, h1] = pts[p + 1];
      hz = t1 > t0 ? h0 + (h1 - h0) * (t - t0) / (t1 - t0) : h1;
    }
    frames[k].f0 = hz;
  }
}
