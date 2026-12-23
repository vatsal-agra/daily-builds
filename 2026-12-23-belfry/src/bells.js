// Tower bells by additive synthesis, and the rhythm of rounds.
import { RingingError } from './row.js';

// Partials of a true-harmonic tuned bell relative to the strike note (the prime):
// hum, prime, minor-third tierce, quint, nominal, then the upper partials. [ratio, level, seconds to fall 60 dB]
export const PARTIALS = [
  [0.5, 0.42, 9.0], [1.0, 0.62, 5.0], [1.2, 0.55, 4.2], [1.5, 0.16, 2.6], [2.0, 1.0, 3.0],
  [2.52, 0.22, 1.6], [3.01, 0.42, 1.5], [4.17, 0.28, 0.9], [5.43, 0.15, 0.6], [6.8, 0.08, 0.4],
];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** Strike-note frequencies, treble first: a descending major scale down to the tenor. */
export function bellFrequencies(n, tenor = null) {
  const base = tenor ?? (n <= 5 ? 494 : n <= 6 ? 440 : n <= 8 ? 349.2 : n <= 10 ? 293.7 : 246.9);
  return Array.from({ length: n }, (_, bell) => {
    const up = n - 1 - bell;
    return base * 2 ** ((12 * Math.floor(up / 7) + MAJOR[up % 7]) / 12);
  });
}

/** One blow as samples in -1..1. */
export function bellTone(freq, rate, seconds = 3.5) {
  const N = Math.floor(seconds * rate);
  const out = new Float32Array(N);
  const shorten = Math.min(1.4, Math.max(0.55, (350 / freq) ** 0.5)); // small bells die away sooner
  for (const [ratio, level, t60] of PARTIALS) {
    const f = freq * ratio;
    if (f > rate * 0.45) continue;
    const k = Math.exp(-6.9 / (t60 * shorten * rate));
    // Two nearly equal modes per partial give the slow beat (the warble) of a real casting.
    const w1 = (2 * Math.PI * f) / rate; const w2 = w1 * (1 + 0.0009 / Math.sqrt(ratio));
    let a = level;
    for (let i = 0; i < N; i++) { out[i] += a * (0.7 * Math.sin(w1 * i) + 0.3 * Math.sin(w2 * i)); a *= k; }
  }
  // Clapper: a very short bright knock, then smooth the first and last few milliseconds.
  const knock = Math.floor(0.004 * rate); const fade = Math.floor(0.05 * rate);
  let seed = 12345;
  for (let i = 0; i < knock * 4 && i < N; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out[i] += 0.5 * (seed / 1073741824 - 1) * Math.exp(-i / knock);
  }
  for (let i = 0; i < 16 && i < N; i++) out[i] *= i / 16;
  for (let i = 0; i < fade && i < N; i++) out[N - 1 - i] *= i / fade;
  let peak = 0;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < N; i++) out[i] /= peak;
  return out;
}

/**
 * When each blow falls. `gap` is seconds between blows; the ringers wait one extra
 * blow before every handstroke (every second row), as English towers do.
 */
export function blowTime(rowIndex, place, n, gap, handstrokeGap = 1) {
  return gap * (rowIndex * n + place + Math.floor(rowIndex / 2) * handstrokeGap);
}

/** Mix rows to mono samples. */
export function renderRows(rows, { rate = 22050, gap = 0.24, handstrokeGap = 1, tenor = null, tone = 3.5 } = {}) {
  if (!rows.length) throw new RingingError('nothing to ring');
  const n = rows[0].length;
  const total = Math.ceil((blowTime(rows.length - 1, n - 1, n, gap, handstrokeGap) + tone) * rate) + 1;
  if (total > rate * 60 * 20) throw new RingingError(`that is ${Math.round(total / rate / 60)} minutes of audio; the limit is 20. Ring fewer rows (--rows) or faster (--gap)`);
  const tones = bellFrequencies(n, tenor).map((f) => bellTone(f, rate, tone));
  const out = new Float32Array(total);
  rows.forEach((row, r) => row.forEach((bell, place) => {
    const at = Math.round(blowTime(r, place, n, gap, handstrokeGap) * rate);
    const t = tones[bell];
    for (let i = 0; i < t.length; i++) out[at + i] += t[i];
  }));
  let peak = 0;
  for (const x of out) if (Math.abs(x) > peak) peak = Math.abs(x);
  const g = 0.89 / peak;
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}

/** 16-bit mono WAV file as bytes. */
export function wavBytes(samples, rate = 22050) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Uint8Array(buf);
}
