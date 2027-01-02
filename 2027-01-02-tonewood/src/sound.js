// What a bar sounds like when struck: a sum of fading partials.
import { bendingModes } from './beam.js';
import { beamOf, noteNumber } from './design.js';

export const MALLETS = { soft: 0.0036, medium: 0.0018, hard: 0.0007 };       // seconds of contact
/** How much of a knock lasting t reaches frequency f. */
const knock = (f, t) => { const q = 2 * f * t; return Math.abs(Math.abs(q - 1) < 1e-4 ? Math.PI / 4 : Math.cos(Math.PI * q / 2) / (1 - q * q)); };

/** The partials of a bar as heard: [{ f, amp, ring }]. strike: 0 at an end, 0.5 in the middle. */
export function voice(bar, mat, { mallet = 'medium', strike = 0.5, tube = true, beam } = {}) {
  const B = beam || beamOf(bar, mat), m = bendingModes(B, 5), t = typeof mallet === 'number' ? mallet : MALLETS[mallet], out = [];
  if (!(t > 0)) throw new Error(`unknown mallet; choose from ${Object.keys(MALLETS).join(', ')}`);
  for (let i = 0; i < 5; i++) {
    const f = !beam && bar.partials && bar.partials[i] && i < 3 ? bar.partials[i] : m.f[i] * Math.exp((bar.fix || [])[i] || 0); if (!(f < 18000)) break;
    const y = m.shape[i], at = strike * (y.length - 1), k = Math.min(y.length - 2, Math.floor(at)), a = y[k] + (y[k + 1] - y[k]) * (at - k), size = Math.sqrt(y.reduce((s, v) => s + v * v, 0) / y.length);
    const loss = (1 + f / 9000) / mat.q; let amp = Math.abs(a / size) * knock(f, t) * (f / (f + 350)), ring = 1 / (Math.PI * f * loss);
    if (i === 0 && tube && bar.tube) { amp *= 2.2; ring *= 0.7; }                       // the tube makes the note louder and shorter
    out.push({ f, amp, ring });
  }
  return out;
}
/** Add one struck note to a buffer. */
export function strikeInto(buf, rate, t0, partials, loud = 1) {
  const s0 = Math.round(t0 * rate);
  for (const p of partials) {
    const n = Math.min(buf.length - s0, Math.round(p.ring * 7 * rate)), w = 2 * Math.PI * p.f / rate, c = 2 * Math.cos(w), d = Math.exp(-1 / (p.ring * rate)); let y1 = -Math.sin(w), y2 = -Math.sin(2 * w), e = loud * p.amp;
    for (let i = 0; i < n; i++) { const y = c * y1 - y2; y2 = y1; y1 = y; buf[s0 + i] += y * e * Math.min(1, i / (rate * 0.0008)); e *= d; }
  }
}
/** Recording of several taps, for practice and for tests: partials plus room noise and a click. */
export function tapRecording(partials, { rate = 44100, taps = 3, noise = 0.002, hum = 0, random = Math.random, gap = 0.9 } = {}) {
  const x = new Float64Array(Math.round(rate * (0.25 + taps * gap)));
  for (let t = 0; t < taps; t++) {
    const at = 0.2 + t * gap + random() * 0.03; strikeInto(x, rate, at, partials.map((p) => ({ ...p, amp: p.amp * (0.7 + 0.6 * random()) })), 0.2 * (0.8 + 0.4 * random()));
    const s = Math.round(at * rate); for (let i = 0; i < rate * 0.004; i++) x[s + i] += (random() - 0.5) * 0.1 * Math.exp(-i / (rate * 0.001));
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * (random() + random() + random() - 1.5) * 2 + hum * Math.sin(2 * Math.PI * 50 * i / rate);
  return x;
}

export const TUNES = {
  ode: { bpm: 126, text: 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4+E4+G4:2' },
  scale: { bpm: 200, text: 'C4 D4 E4 F4 G4 A4 B4 C5 B4 A4 G4 F4 E4 D4 C4:2' },
  twinkle: { bpm: 132, text: 'C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4+E4:2' },
};
/** "C4 E4:2 C4+G4 -" -> [{ t, notes }] in beats; ":" sets the length, "+" stacks, "-" rests. */
export function parseTune(text) {
  const out = []; let t = 0;
  for (const w of String(text).replace(/\|/g, ' ').trim().split(/\s+/).filter(Boolean)) {
    const [what, len] = w.split(':'), d = len === undefined ? 1 : Number(len); if (!(d > 0 && d <= 64)) throw new Error(`"${w}": the length after the colon must be a positive number`);
    if (what !== '-') out.push({ t, notes: what.split('+').map(noteNumber) }); t += d;
  }
  if (!out.length) throw new Error('the tune has no notes'); return { events: out, beats: t };
}
/** Play a tune on a designed instrument; notes it lacks are moved by octaves. */
export function perform(inst, mats, text, { bpm = 120, rate = 44100, ...how } = {}) {
  const { events, beats } = parseTune(text), have = new Map(inst.bars.map((b, i) => [b.note, i])), voices = new Map(); let moved = 0;
  if (!(bpm >= 10 && bpm <= 1000)) throw new Error('speed must be between 10 and 1000 beats a minute');
  const find = (n) => { if (have.has(n)) return n; for (const d of [12, -12, 24, -24, 36, -36]) if (have.has(n + d)) { moved++; return n + d; } throw new Error(`this instrument has no bar for one of the notes in any octave`); };
  const buf = new Float64Array(Math.round(rate * (beats * 60 / bpm + 2.5)));
  for (const e of events) for (const n of e.notes) { const i = have.get(find(n)); if (!voices.has(i)) voices.set(i, voice(inst.bars[i], mats[i], how)); strikeInto(buf, rate, e.t * 60 / bpm + 0.05, voices.get(i), 0.2); }
  return { samples: buf, moved };
}
