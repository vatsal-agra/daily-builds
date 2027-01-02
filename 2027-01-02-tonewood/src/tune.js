// The bench: what a plank is made of, where to sand a bar, and a rehearsal of the whole job.
import { bendingModes, twistModes } from './beam.js';
import { material } from './materials.js';
import { beamOf, boxQP, cents, makeBar, refineBar, settings, solveDense, solveSolid, thicknessAt, noteFreq } from './design.js';
import { listen, pick, readWav, writeWav } from './tap.js';
import { tapRecording, voice } from './sound.js';

/** Partials to expect from a plain plank. */
export function plankModes({ L, b, h }, mat) { const B = { L, b, h: new Array(60).fill(h), ...mat }; return { bend: bendingModes(B, 3).f, twist: twistModes(B, 2) }; }

/**
 * Stiffness of a plank from its size, its weight and its tap. Returns numbers for material().
 * G is only weakly heard, so without upper partials the book value carries most of the weight.
 */
export function calibrate({ L, b, h, mass }, heard, key) {
  if (!(L > 0.05 && L < 3 && b > 0.01 && b < 0.3 && h > 0.003 && h < 0.1)) throw new Error('plank size should be length x width x thickness in mm, for example 450x50x22');
  if (!(mass > 0)) throw new Error('the plank must be weighed: give its mass in grams');
  const rho = mass / (L * b * h), base = material(key);
  if (rho < base.rho * 0.5 || rho > base.rho * 1.8) throw new Error(`these sizes and this weight mean ${rho.toFixed(0)} kg/m3, which is not ${base.name} (about ${base.rho}): check both`);
  const f = heard.filter(Boolean); if (!f.length) throw new Error('no partial of the plank was recognised');
  let p = [Math.log(base.E), Math.log(base.G / base.E)]; const p0 = p[1], model = (q) => plankModes({ L, b, h }, material(key, { rho, E: Math.exp(q[0]), G: Math.exp(q[0] + q[1]) })).bend;
  for (let it = 0; it < 12; it++) {
    const m = model(p), d = 1e-4, mE = model([p[0] + d, p[1]]), mG = model([p[0], p[1] + d]), A = [[0, 0], [0, 1 / 0.25 ** 2]], r = [0, (p0 - p[1]) / 0.25 ** 2];
    heard.forEach((x, i) => { if (!x) return; const w = 1 / 0.004 ** 2, a = Math.log(mE[i] / m[i]) / d, g = Math.log(mG[i] / m[i]) / d, e = Math.log(x / m[i]); A[0][0] += w * a * a; A[0][1] += w * a * g; A[1][0] += w * a * g; A[1][1] += w * g * g; r[0] += w * a * e; r[1] += w * g * e; });
    const s = solveDense(A, r); const far = Math.log(base.E); p = [Math.min(far + 1.5, Math.max(far - 1.5, p[0] + s[0])), p[1] + Math.max(-0.5, Math.min(0.5, s[1]))]; if (Math.abs(s[0]) + Math.abs(s[1]) < 1e-9) break;
  }
  const E = Math.exp(p[0]), G = Math.exp(p[0] + p[1]), m = model(p); if (!(E > base.E * 0.3 && E < base.E * 3)) throw new Error(`these partials fit no ${base.name} plank of this size: check the size, the weight and that it was tapped loose, resting on foam at about a fifth from each end`); material(key, { rho, E, G });
  return { E, G, rho, off: heard.map((x, i) => (x ? cents(x, m[i]) : null)) };
}
/** Recording of a plank -> its first bending partials. */
export function hearPlank(wav, size, key) {
  const { samples, rate } = wav, rho = size.mass / (size.L * size.b * size.h), m = plankModes(size, material(key, { rho })), l = listen(samples, rate, { low: m.bend[0] * 0.55 });
  return { ...l, picked: pick(l.partials, m.bend, { decoys: m.twist }) };
}

/** Guess how much wood is still on: the even extra thickness that explains the lowest partial. */
function extraLeft(bar, mat, f1, taken) {
  let lo = -0.25 * bar.thin, hi = 0.008; const at = (d) => bendingModes(beamOf(bar, mat, { extra: still(bar, d, taken) }), 1).f[0] * Math.exp(bar.fix[0]);
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (at(m) < f1) lo = m; else hi = m; } return (lo + hi) / 2;
}
/** Extra wood sits in the hollow only; the ends keep the thickness of the blank. */
export const extraShape = (bar, d) => (x) => { const s = Math.abs(x - bar.L / 2) / (bar.shape.reach * bar.L / 2); return s >= 1 ? 0 : d * Math.min(1, (1 - s) / 0.15); };

/** Thickness over the design at x: an even rest in the hollow, less what was sanded off the ends. */
const still = (bar, d, taken) => { const pad = extraShape(bar, d), in0 = bar.shape.reach * bar.L / 2; return (x) => pad(x) - (taken && Math.abs(x - bar.L / 2) > in0 * 0.85 ? taken(x) : 0); };
/** What `taken` looks like when only the thickness at the ends has been measured. */
export const endsAt = (bar, t) => { const o = bar.shape.reach * bar.L / 2, d = Math.max(0, bar.H - t); return (x) => { const q = (Math.abs(x - bar.L / 2) - o) / (bar.L / 2 - o); return q > 0 ? d * Math.min(1, q * 2) : 0; }; };
/** Share of the blank that may come off the underside of the ends, in all. */
export const ENDS = 0.22;

/** Recording of a part-carved bar -> its partials, told apart with the help of the design. */
export function hearBar(wav, bar, mat, extra = 0) {
  const B = beamOf(bar, mat, { extra: extraShape(bar, extra) }), m = bendingModes(B, 3), l = listen(wav.samples, wav.rate, { low: bar.f * 0.6 }), twist = bar.twist?.length ? bar.twist : twistModes(B, 2);
  return { ...l, picked: pick(l.partials, m.f.slice(0, bar.tuned).map((f, i) => f * Math.exp(bar.fix[i])), { decoys: twist }) };
}

export const TOLERANCE = [3, 12, 25];                                         // cents, for each partial
/**
 * Where to sand. heard: frequencies of the first partials now (null where not heard).
 * Spots are pairs, mirrored about the middle, on the underside. Only removal is possible:
 * near the middle it lowers the pitch, near the ends it raises it. taken(x) is what has come off
 * in earlier rounds: without it the ends would be thinned again and again.
 */
export function advise(bar, mat, heard, { boldness = 0.75, tolerance = TOLERANCE, aims = bar.targets, taken } = {}) {
  if (!(heard[0] > 0)) throw new Error('the lowest partial is needed');
  const off = aims.map((t, i) => (heard[i] ? cents(heard[i], t) : null));
  if (Math.abs(off[0]) > 700) throw new Error(`${heard[0].toFixed(0)} Hz is nowhere near ${bar.name} (${bar.f.toFixed(0)} Hz): is this the right bar?`);
  const done = off.every((c, i) => c === null || Math.abs(c) <= tolerance[i]);
  const extra = extraLeft(bar, mat, heard[0], taken), now = still(bar, extra, taken), B = beamOf(bar, mat, { extra: now }), m = bendingModes(B, aims.length, true), N = B.h.length, half = bar.L / 2;
  const width = Math.max(0.018, bar.L * 0.09), nSpot = Math.max(4, Math.min(8, Math.round(half / (width * 0.8)))), spots = [];
  for (let j = 0; j < nSpot; j++) spots.push({ from: j / nSpot * half, to: (j + 1) / nSpot * half });               // distance from the middle
  const soft = (x, s) => { const d = Math.abs(x - half), c = (s.from + s.to) / 2, w = (s.to - s.from); const t = Math.abs(d - c) / w; return t < 1 ? 0.5 + 0.5 * Math.cos(Math.PI * t) : 0; };
  const S = aims.map((_, i) => spots.map((s) => { let v = 0; for (let e = 0; e < N; e++) v -= m.grad[i][e] * soft((e + 0.5) * bar.L / N, s); return v; }));           // d ln f per metre removed
  const e = off.map((c) => (c === null ? 0 : -c * Math.LN2 / 1200)), big = Math.max(...e.map(Math.abs)), goal = e.map((v) => v * (big > 0.012 ? boldness : 0.95));
  const sig = tolerance.map((t) => t * Math.LN2 / 1200 / 3), use = off.map((c) => c !== null);
  const limit = spots.map((s) => { let t = Infinity, room = Infinity; for (let q = 0; q < N; q++) { const x = (q + 0.5) * bar.L / N; if (soft(x, s) > 0.4) { t = Math.min(t, B.h[q]); const planned = thicknessAt(bar.shape, bar.L, x); room = Math.min(room, B.h[q] - (1 - ENDS) * planned); } } return Math.max(0, Math.min(t * 0.12, 0.0025, room)); });
  const u = 1e-4, Q = spots.map((_, a) => spots.map((__, b) => S.reduce((q, r, i) => q + (use[i] ? r[a] * r[b] * u * u / sig[i] ** 2 : 0), 0) + (a === b ? 0.004 : 0)));
  const c = spots.map((_, a) => S.reduce((q, r, i) => q + (use[i] ? r[a] * u * goal[i] / sig[i] ** 2 : 0), 0) - 0.01);
  let r = done ? spots.map(() => 0) : boxQP(Q, c, spots.map(() => 0), limit.map((v) => v / u)).map((v) => v * u);
  r = r.map((v) => (v < 4e-6 ? 0 : v));
  const take = (x) => spots.reduce((q, t, j) => q + r[j] * soft(x, t), 0), cut = (L, sand) => { const o = (bar.L - L) / 2, C = beamOf(bar, mat, { extra: now, L }); return bendingModes({ ...C, h: C.h.map((h, q) => h - (sand ? take(o + (q + 0.5) * L / N) : 0)) }, aims.length).f; };
  const expect = (f) => heard.slice(0, aims.length).map((v, i) => (v ? cents(v * f[i] / m.f[i], aims[i]) : null)); let then = expect(cut(bar.L, true)), trim = 0;
  // too low for the ends to give it back: shorten first, a little past the aim, and sand down again later
  if (!done && off[0] < -tolerance[0] && then[0] < -tolerance[0] * 1.5) {
    const want = (6 - off[0]) * Math.LN2 / 1200, d = bar.L * 0.002; trim = Math.min(bar.L * 0.03, want / (Math.log(cut(bar.L - 2 * d, false)[0] / m.f[0]) / d));
    r = r.map(() => 0); then = expect(cut(bar.L - 2 * trim, false));
  }
  const spotList = spots.map((t, j) => ({ ...t, depth: r[j] })).filter((t) => t.depth > 0);
  return { off, done, tolerance, missing: off.map((c, i) => (c === null ? i + 1 : 0)).filter(Boolean), spots: spotList, then, trim, extra, take };
}

const mm = (v, d = 0) => (v * 1000).toFixed(d);
/** The advice in words. */
const amount = (d) => (d < 3e-5 ? 'a few light strokes (about 0.01 to 0.03 mm)' : `${mm(d, 2)} mm`);
export function say(a) {
  if (a.done) return [a.missing.length ? `what was heard is in tune, but partial ${a.missing.join(' and ')} was not heard: tap again with a harder mallet, near the middle, close to the microphone` : 'In tune. Stop here.'];
  const out = [...a.spots].sort((p, q) => q.depth - p.depth).map((s) => (s.from === 0 ? `take ${amount(s.depth)} off underneath in the middle, ${mm(s.to)} mm to each side of the centre line` : `take ${amount(s.depth)} off underneath between ${mm(s.from)} and ${mm(s.to)} mm from the centre line, on both halves`));
  if (a.trim) out.push(`too low to put right by sanding: shorten the bar by ${mm(a.trim, 1)} mm at each end, then tap again`);
  if (a.spots.length > 1) out.push('blend each patch into the next, with no steps');
  if (!out.length) {
    const rest = a.off.map((c, i) => (i && c !== null && Math.abs(c) > a.tolerance[i] ? `partial ${i + 1} stays ${Math.abs(c).toFixed(0)} cents ${c > 0 ? 'high' : 'low'}` : '')).filter(Boolean).join(' and '), fine = Math.abs(a.off[0]) <= a.tolerance[0] + 2;
    out.push(fine ? `the note itself is right; ${rest || 'the rest is close'}. Mending that would take more wood than the bar can spare, so stop here` : 'sanding cannot bring this bar closer: start a new one');
  }
  return out;
}

// ---- rehearsal

export function dice(seed) { let s = (seed * 2654435761) >>> 0 || 1; const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) }; }
/** A smooth random wobble along the bar, about one in size. */
const wobble = (d, L, waves) => { const a = Array.from({ length: waves }, (_, k) => [d.n(), d.u() * 6.283, (k + 1) * Math.PI / L]), g = 1 / Math.sqrt(waves / 2); return (x) => g * a.reduce((s, [q, p, w]) => s + q * Math.cos(w * x + p), 0); };

const record = ({ bend, twist }, mat, d) => { const r = (f) => mat.q / (Math.PI * f * (1 + f / 9000)), P = [...bend.slice(0, 4).map((f, i) => ({ f, amp: [1, 0.5, 0.25, 0.12][i], ring: r(f) })), ...twist.slice(0, 2).map((f, i) => ({ f, amp: [0.12, 0.06][i], ring: r(f) }))]; return tapRecording(P, { random: d.u, noise: 0.002, hum: 0.003 }); };
/** Wood nobody has measured: off from the book, and uneven along the bar. */
export function strangeWood(key, d) {
  const book = material(key), w = book.wood ? 1 : 0.1, grain = wobble(d, 0.5, 4);
  return { ...material(key, { E: book.E * Math.exp(0.1 * w * d.n()), rho: book.rho * Math.exp(0.06 * w * d.n()), G: book.wood ? book.G * Math.exp(0.12 * d.n()) : undefined }), vary: (x) => Math.exp(0.04 * w * grain(x)) };
}
/** Cut a plank a little longer than the bar `guess` from wood `truth`, weigh it, tap it, work out its stiffness. */
export function measureStrange(guess, key, truth, d) {
  const plank = { L: guess.L * 1.12, b: guess.b, h: guess.H }; plank.mass = plank.L * plank.b * plank.h * truth.rho * (1 + 0.003 * d.n());
  const P = solveSolid({ ...guess, L: plank.L, holes: [], shape: { ...guess.shape, knobs: guess.shape.knobs.map(() => 0) } }, truth, { n: 20 });
  return { plank, cal: calibrate(plank, hearPlank(readWav(writeWav(record(P, truth, d))), plank, key).picked.map((p) => p && p.f), key) };
}
/** A sawn bar of wood `truth` in clumsy hands. tap() records it, sand(advice) works on it. */
export function practice(bar, mat, truth, d, { clumsy = 1, leave = Math.min(0.0008, bar.thin * 0.08) + 0.0003 * clumsy } = {}) {
  const slip = wobble(d, bar.L, 6), pads = extraShape(bar, 1), done = []; let ends = 0;
  const left = (x) => pads(x) * (leave + 0.0002 * clumsy * slip(x)) - done.reduce((q, f) => q + f(x), 0);
  const taken = [];
  return {
    leave, taken: (x) => taken.reduce((q, f) => q + f(x), 0),
    tap() { const now = solveSolid(bar, truth, { n: 30, extra: left, L: bar.L - 2 * ends }); return { samples: record(now, truth, d), real: bar.targets.map((t, i) => cents(now.bend[i], t)) }; },
    sand(a) { taken.push(a.take); const gain = 1 + 0.15 * clumsy * d.n(), shift = 0.002 * clumsy * d.n(), take = a.take; done.push((x) => Math.max(0, take(x + shift) * gain)); ends += a.trim; },
  };
}

/**
 * The whole job on simulated wood that the bench knows nothing about: tap the plank, design
 * for it, carve clumsily and leave wood on, then tap and sand until in tune. The true bar is
 * always the solid model with uneven wood; the bench hears it only through a noisy recording.
 */
export function rehearse(note, options = {}, seed = 1, { rounds = 25, log = () => {}, tolerance = TOLERANCE, clumsy = 1, leave: spare } = {}) {
  const s = settings(options), d = dice(seed), book = material(s.material), truth = strangeWood(s.material, d);
  const b = s.wide, { cal } = measureStrange(makeBar(note, s, book, { b }), s.material, truth, d);
  log({ kind: 'plank', E: cal.E, trueE: truth.E, G: cal.G, trueG: truth.G, rho: cal.rho });
  const mat = material(s.material, cal), bar = refineBar(makeBar(note, s, mat, { b }), s, mat); if (!bar.ok) throw new Error(`no good shape for ${bar.name} from this blank`);
  const job = practice(bar, mat, truth, d, { clumsy, leave: spare }), history = [];
  for (let k = 0; k <= rounds; k++) {
    const t = job.tap(), h = hearBar(readWav(writeWav(t.samples)), bar, mat, k ? 0 : Math.max(0, job.leave)), a = advise(bar, mat, h.picked.map((p) => p && p.f), { tolerance, taken: job.taken });
    history.push({ off: a.off, real: t.real, advice: say(a), then: a.then }); log({ kind: 'tap', ...history[k] });
    if (a.done || (!a.spots.length && !a.trim) || k === rounds) break;
    job.sand(a);
  }
  const last = history[history.length - 1];
  return { name: bar.name, bar, cal, truth: { E: truth.E, G: truth.G, rho: truth.rho }, history, sandings: history.length - 1, final: last.real, ok: last.real.every((c, i) => Math.abs(c) <= tolerance[i] + 0.5), f: noteFreq(note, s.a4), voice: voice(bar, mat) };
}
