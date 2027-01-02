// From the notes wanted to the shape of the hollow.
import { bendingModes } from './beam.js';
import { solidModes } from './solid.js';
import { material } from './materials.js';

export const cents = (f, ref) => 1200 * Math.log2(f / ref);
export const ELEMENTS = 120;

/** Ways to tune the overtones: how many times the note each one should be. */
export const TUNINGS = {
  marimba: [1, 4, 10], xylophone: [1, 3, 6], vibraphone: [1, 4, 9.5], major: [1, 5, 12],
};

// The hollow is mirror-symmetric. Its depth along a half bar is a sum of KNOBS smooth bumps
// (cubic B-splines) from the middle (s = 0) to where the hollow ends (s = 1).
export const KNOBS = 9;
const bspline = (t) => { t = Math.abs(t); return t >= 2 ? 0 : t >= 1 ? (2 - t) ** 3 / 6 : 2 / 3 - t * t + t ** 3 / 2; };
/** Value of bump k at s. Bumps are mirrored about the middle and the last one dies out smoothly at s = 1. */
function bump(k, s) { const p = s * (KNOBS + 1); return bspline(p - k) + (k ? bspline(p + k) : 0); }

/** Thickness at x for a shape { H, reach, knobs } on a bar of length L. */
export function thicknessAt(shape, L, x) {
  const s = Math.abs(x - L / 2) / (shape.reach * L / 2); let d = 0;
  if (s < 1) for (let k = 0; k < KNOBS; k++) d += shape.knobs[k] * bump(k, s);
  return shape.H - d;
}
export const profile = (shape, L, n = ELEMENTS) => Array.from({ length: n }, (_, i) => thicknessAt(shape, L, (i + 0.5) * L / n));

export const solveDense = (A, b) => {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]]; const d = M[i][i] || 1e-300;
    for (let r = i + 1; r < n; r++) { const f = M[r][i] / d; if (f) for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c]; x[i] = s / (M[i][i] || 1e-300); } return x;
};

/** Minimise x'Qx/2 - c'x with lo <= x <= hi, by pinning and freeing bounds. */
export function boxQP(Q, c, lo, hi) {
  const n = c.length, pin = new Array(n).fill(0); let x = lo.map((l, i) => Math.min(hi[i], Math.max(l, 0)));
  for (let it = 0; it < 60; it++) {
    const free = pin.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
    const y = x.slice(); for (let i = 0; i < n; i++) if (pin[i]) y[i] = pin[i] < 0 ? lo[i] : hi[i];
    if (free.length) { const r = solveDense(free.map((i) => free.map((j) => Q[i][j])), free.map((i) => c[i] - pin.reduce((s, p, j) => s + (p ? Q[i][j] * y[j] : 0), 0))); free.forEach((i, k) => { y[i] = r[k]; }); }
    let step = 1, hit = -1; for (const i of free) { const d = y[i] - x[i]; if (d < 0 && y[i] < lo[i]) { const t = (lo[i] - x[i]) / d; if (t < step) { step = Math.max(0, t); hit = i; } } if (d > 0 && y[i] > hi[i]) { const t = (hi[i] - x[i]) / d; if (t < step) { step = Math.max(0, t); hit = i; } } }
    x = x.map((v, i) => v + step * (y[i] - v));
    if (hit >= 0) { pin[hit] = y[hit] < lo[hit] ? -1 : 1; x[hit] = pin[hit] < 0 ? lo[hit] : hi[hit]; continue; }
    let worst = 1e-12, w = -1;
    for (let i = 0; i < n; i++) if (pin[i]) { const g = Q[i].reduce((s, q, j) => s + q * x[j], 0) - c[i], bad = pin[i] < 0 ? -g : g; if (bad > worst) { worst = bad; w = i; } }
    if (w < 0) break; pin[w] = 0;
  }
  return x;
}

// how strongly the shape resists bending back and forth: integral of (second derivative)^2
const SMOOTH = (() => {
  const n = 240, R = Array.from({ length: KNOBS }, () => new Array(KNOBS).fill(0)), h = 1e-3;
  for (let i = 0; i < n; i++) { const s = (i + 0.5) / n, d = Array.from({ length: KNOBS }, (_, k) => (bump(k, s + h) - 2 * bump(k, s) + bump(k, s - h)) / (h * h)); for (let a = 0; a < KNOBS; a++) for (let b = 0; b < KNOBS; b++) R[a][b] += d[a] * d[b] / n; }
  return R;
})();

/**
 * Find knobs so that the first targets.length partials of the bar are at `targets`.
 * L may be free: it then settles where the hollow is smoothest, pulled gently towards `near`. `fix` holds ln(real/beam)
 * for each partial, how far the quick model is known to be off.
 */
export function shapeBar({ b, H, mat, targets, reach = 0.6, hmin = H * 0.3, L, holes = [], fix, start, near }) {
  const nt = targets.length, freeL = !L; fix = fix || targets.map(() => 0);
  let len = L || near || start?.L || Math.sqrt(1.03 * 0.55 * H * Math.sqrt(mat.E / mat.rho) / targets[0]);
  const from = start && (start.knobs || start.shape.knobs); let knobs = from ? from.slice() : Array.from({ length: KNOBS }, (_, k) => H * 0.5 * (1 - (k / KNOBS) ** 2));
  const nv = KNOBS + 1, basis = []; let err = [], iter = 0, best = null;
  const run = (kn, l, sens) => bendingModes({ L: l, b, h: profile({ H, reach, knobs: kn }, l), ...mat, holes: holesFor(holes, l) }, nt, sens);
  for (let e = 0; e < ELEMENTS; e++) { const s = Math.abs((e + 0.5) / ELEMENTS - 0.5) * 2 / reach; basis.push(Array.from({ length: KNOBS }, (_, k) => (s < 1 ? bump(k, s) : 0))); }
  for (; iter < 60; iter++) {
    const m = run(knobs, len, true), e = targets.map((t, i) => Math.log(t / m.f[i]) - fix[i]); err = e;
    const size = Math.max(...e.map(Math.abs)); if (!best || size < best.size) best = { size, knobs: knobs.slice(), len };
    const J = e.map((_, i) => { const r = new Array(nv).fill(0); for (let q = 0; q < ELEMENTS; q++) for (let k = 0; k < KNOBS; k++) r[k] -= m.grad[i][q] * basis[q][k] * H; return r; });      // knobs in units of H
    if (freeL) { const d = 1e-4, m2 = run(knobs, len * (1 + d)); e.forEach((_, i) => { J[i][KNOBS] = Math.log(m2.f[i] / m.f[i]) / d; }); }
    // next knobs p minimise roughness with J (p - p0) = e: a stiff penalty stands for the equality
    const W = 1e7, lim = iter < 12 ? 0.25 : 0.1, damp = iter < 25 ? 1e-3 : 30, t = Math.min(1, 0.2 / (size || 1));
    const Q = J[0].map((_, a) => J[0].map((__, c) => J.reduce((s, r) => s + W * r[a] * r[c], 0) + (a < KNOBS && c < KNOBS ? SMOOTH[a][c] * 1e-2 : 0) + (a === c ? damp : 0)));
    const p0 = [...knobs.map((k) => k / H), 0], pull = near ? 200 : 0; Q[KNOBS][KNOBS] += pull;
    const rhs = p0.map((_, a) => J.reduce((s, r, i) => s + W * r[a] * (t * e[i] + r.reduce((q, x, c) => q + x * p0[c], 0)), 0) + damp * p0[a] + (a === KNOBS ? pull * Math.log((near || len) / len) : 0));
    const cap = (H - hmin) / H, p = boxQP(Q, rhs, p0.map((v, a) => (a < KNOBS ? Math.max(0, v - lim) : freeL ? -0.15 : 0)), p0.map((v, a) => (a < KNOBS ? Math.min(cap, v + lim) : freeL ? 0.15 : 0)));
    const move = Math.max(...p.map((v, a) => Math.abs(v - p0[a])));
    knobs = p.slice(0, KNOBS).map((v) => v * H); len *= Math.exp(p[KNOBS]);
    if (size < 1e-6 && move < 1e-4) break;
  }
  if (err.some((e) => Math.abs(e) > best.size + 1e-7)) { knobs = best.knobs; len = best.len; }
  const shape = { H, reach, knobs }, rough = Math.sqrt(knobs.reduce((s, x, a) => s + x * knobs.reduce((q, y, c) => q + y * SMOOTH[a][c], 0), 0)) / H;
  return { L: len, b, shape, err: err.map((e) => e * 1200 / Math.LN2), ok: best.size < 3e-5, rough, thin: Math.min(...profile(shape, len)), iter };
}
export const holesFor = (holes, L) => holes.map((o) => ({ ...o, x: o.x ?? o.at * L }));

// ---- the same bar for the slow model

/** What solid.js needs, for a bar { L, b, H, holes: [{x, d, slope}] } with underside height bottom(x). */
export function solidShape({ L, b, H, holes = [], hollow }, bottom, n = 36, solidAt) {
  const near = (o, x0, x1) => { const r = o.d / 2 + Math.abs(o.slope || 0) * b / 2; return x1 > o.x - r && x0 < o.x + r; }, lines = [0];
  // four elements for each straight end, the rest where the hollow curves
  const reach = Math.min(0.9, (hollow || L) / L), at = (i) => (!hollow ? i / n : i <= 4 ? i / 4 * (1 - reach) / 2 : i >= n - 4 ? 1 - (n - i) / 4 * (1 - reach) / 2 : (1 - reach) / 2 + reach * (i - 4) / (n - 8)) * L;
  for (let i = 0; i < n; i++) {
    const x0 = at(i), x1 = at(i + 1), cut = holes.some((o) => near(o, x0, x1)) ? Math.max(1, Math.ceil((x1 - x0) / (Math.min(...holes.map((o) => o.d)) * 0.7))) : 1;
    for (let k = 1; k <= cut; k++) lines.push(x0 + (x1 - x0) * k / cut);
  }
  const inHole = (x, y, z) => holes.some((o) => (x - o.x - (o.slope || 0) * y) ** 2 + (z - H / 2) ** 2 < o.d * o.d / 4);
  return { b, lines, top: () => H, bottom, holeNear: (x0, x1) => holes.some((o) => near(o, x0, x1)), solidAt: holes.length ? solidAt || ((x, y, z) => !inHole(x, y, z)) : null };
}
/** Partials of a bar by the slow model. extra(x) is thickness still to come off underneath. */
export function solveSolid(bar, mat, { n = 36, extra, L = bar.L, ny, nz } = {}) {
  const off = (bar.L - L) / 2, holes = bar.holes.map((o) => ({ ...o, x: o.x - off }));
  const bottom = (x) => bar.H - thicknessAt(bar.shape, bar.L, x + off) - (extra ? extra(x + off) : 0);
  const modes = solidModes(solidShape({ L, b: bar.b, H: bar.H, holes, hollow: bar.shape.reach * bar.L }, bottom, n), mat, { steps: 32, ny, nz });
  // the k-th partial crosses zero k + 1 times; other modes of a wide bar can lie in between
  const turns = (m) => { const big = Math.max(...m.uz.map(Math.abs)) * 0.02, u = m.uz.filter((v) => Math.abs(v) > big); return u.reduce((c, v, i) => c + (i > 0 && v * u[i - 1] < 0), 0); };
  const bends = modes.filter((m) => m.kind === 'bend').map((m) => ({ f: m.f, t: turns(m) })), bend = [];
  for (let k = 2; k < 6; k++) { const m = bends.find((q) => q.t === k); if (!m) break; bend.push(m.f); }
  return { bend, twist: modes.filter((m) => m.kind === 'twist').map((m) => m.f), modes };
}

// ---- notes

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteNumber(name) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(name).trim());
  if (!m) throw new Error(`"${name}" is not a note; write it like C4, F#3 or Bb5`);
  return STEP[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (Number(m[3]) + 1);
}
export const noteName = (n) => NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
export const noteFreq = (n, a4 = 442) => a4 * 2 ** ((n - 69) / 12);
export const isSharp = (n) => NAMES[((n % 12) + 12) % 12].length > 1;
/** "C4-C6", "C4-C6 white", "C4,E4,G4" -> sorted note numbers. */
export function parseNotes(text) {
  const t = String(text).trim(), white = /\bwhite\b/i.test(t), out = new Set();
  for (const part of t.replace(/\bwhite\b/i, '').split(/[\s,]+/).filter(Boolean)) {
    const r = /^([A-Ga-g][#b]?-?\d)-([A-Ga-g][#b]?-?\d)$/.exec(part);
    if (r) { const a = noteNumber(r[1]), b = noteNumber(r[2]); if (b < a) throw new Error(`the range ${part} runs downwards`); for (let n = a; n <= b; n++) out.add(n); } else out.add(noteNumber(part));
  }
  const notes = [...out].filter((n) => !white || !isSharp(n)).sort((a, b) => a - b);
  if (!notes.length) throw new Error('no notes given');
  if (notes[0] < 33 || notes[notes.length - 1] > 108) throw new Error('notes must lie between A1 and C8');
  return notes;
}

// ---- whole instruments

export const DEFAULTS = { material: 'rosewood', tuning: 'marimba', H: 0.021, wide: 0.058, narrow: 0.04, hole: 0.006, gap: 0.007, a4: 442, temperature: 22, reach: 0.56, partials: 3 };
const check = (ok, what) => { if (!ok) throw new Error(what); };

export function settings(o = {}) {
  const s = { ...DEFAULTS, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) };
  const t = typeof s.tuning === 'string' ? TUNINGS[s.tuning] : s.tuning;
  check(t, `unknown tuning "${s.tuning}"; choose from ${Object.keys(TUNINGS).join(', ')} or give ratios like 1:4:10`);
  check(Array.isArray(t) && t.length >= 1 && t.length <= 3 && t[0] === 1 && t.every((x, i) => Number.isFinite(x) && (!i || x > t[i - 1] * 1.2)), 'ratios must start at 1 and rise, at most three, for example 1:4:10');
  for (const [k, lo, hi, what] of [['H', 0.004, 0.06, 'blank thickness'], ['wide', 0.015, 0.15, 'bar width'], ['narrow', 0.015, 0.15, 'bar width'], ['hole', 0, 0.015, 'cord hole'], ['gap', 0.001, 0.05, 'gap between bars'], ['a4', 380, 480, 'pitch of A4'], ['temperature', -20, 50, 'temperature'], ['partials', 1, 3, 'number of tuned partials']])
    check(Number.isFinite(s[k]) && s[k] >= lo && s[k] <= hi, `${what} must be between ${k === 'a4' || k === 'temperature' || k === 'partials' ? `${lo} and ${hi}` : `${lo * 1000} and ${hi * 1000} mm`}`);
  s.hole = Math.min(s.hole, s.H * 0.35); s.ratios = t;
  s.hmin = s.hmin || Math.max(s.H * 0.3, 0.003);
  check(s.hmin < s.H * 0.9, 'the blank is too thin to hollow');
  return s;
}
/** Overtones too high to matter to the ear are left alone. */
const howMany = (f, s) => Math.min(s.partials, s.ratios.length, f < 480 ? 3 : f < 1700 ? 2 : 1);

/** One bar by the quick model. Cord holes go to the still points, so go round a few times. */
export function makeBar(note, s, mat, { near, b, slopes = [0, 0], fix, start, count } = {}) {
  const f = noteFreq(note, s.a4); let nt = count || howMany(f, s), r, at = start?.at || 0.215;
  for (let fresh = !start; nt >= 1; fresh ? nt-- : (fresh = true)) {                 // a bad start may be at fault: try afresh before asking for less
    for (let k = 0; k < 4; k++) {
      const holes = s.hole ? [at, 1 - at].map((a) => ({ at: a, d: s.hole })) : [];
      r = shapeBar({ b, H: s.H, mat, targets: s.ratios.slice(0, nt).map((q) => q * f), reach: s.reach, hmin: s.hmin, near, holes, fix: fix?.slice(0, nt), start: r || (fresh ? undefined : start) });
      const m = bendingModes({ L: r.L, b, h: profile(r.shape, r.L), ...mat, holes: holesFor(holes, r.L) }, 1), a = m.nodes[0][0] / r.L, d = Math.abs(a - at); at = a;
      if (d < 2e-4) break;
    }
    if (r.ok) break; if (nt > 1 || !fresh) r = null;
  }
  const bar = { note, name: noteName(note), f, L: r.L, b, H: s.H, shape: r.shape, ok: r.ok, tuned: Math.max(nt, 1), at, rough: r.rough, thin: r.thin, near, fix: fix || [0, 0, 0] };
  bar.asked = howMany(f, s);
  bar.targets = s.ratios.slice(0, bar.tuned).map((q) => q * f);
  bar.holes = s.hole ? [{ x: at * r.L, d: s.hole, slope: slopes[0] }, { x: (1 - at) * r.L, d: s.hole, slope: slopes[1] }] : [];
  return bar;
}
/** Quick-model view of a finished bar, optionally with thickness added or the ends trimmed. */
export function beamOf(bar, mat, { extra, L = bar.L, n = ELEMENTS } = {}) {
  const off = (bar.L - L) / 2;
  return { L, b: bar.b, ...mat, holes: bar.holes.map((o) => ({ ...o, x: o.x - off })), h: Array.from({ length: n }, (_, i) => { const x = off + (i + 0.5) * L / n; return thicknessAt(bar.shape, bar.L, x) + (extra ? extra(x) : 0); }) };
}

/** Close the gap between the quick and the slow model: solve, note the difference, reshape. */
export function refineBar(bar, s, mat) {
  let cur = bar, best = null;
  for (let pass = 0; pass < 7; pass++) {
    const r = solveSolid(cur, mat), q = bendingModes(beamOf(cur, mat), 3).f, fix = q.map((f, i) => Math.log((r.bend[i] || f) / f));
    cur = { ...cur, partials: r.bend.slice(0, 4), miss: cur.targets.map((t, i) => cents(r.bend[i], t)), fix };
    const size = Math.max(...cur.miss.map(Math.abs)); if (!best || cur.tuned < best.tuned || size < best.size) best = { ...cur, size };
    if (size < 0.5) break;
    const next = makeBar(cur.note, s, mat, { near: cur.near, b: cur.b, slopes: cur.holes.map((o) => o.slope), fix, start: cur, count: cur.tuned });
    if (!next.ok) break;
    cur = { ...cur, ...next };
  }
  const { size, ...out } = best;
  if (size >= 3 && best.tuned > 1) {                                                   // ask for one partial less, from a fresh start
    const less = makeBar(bar.note, s, mat, { near: bar.near, b: bar.b, slopes: bar.holes.map((o) => o.slope), count: best.tuned - 1 });
    if (less.ok) return refineBar({ ...bar, ...less }, s, mat);
  }
  // twisting needs more elements across the width and fewer through the thickness
  return { ...out, twist: solveSolid(out, mat, { n: 24, ny: 2, nz: 2 }).twist.slice(0, 2), ok: size < 3 };
}

/** Least-squares polynomial. */
function fitPoly(x, y, deg) {
  const A = Array.from({ length: deg + 1 }, (_, i) => Array.from({ length: deg + 1 }, (_, j) => x.reduce((s, v) => s + v ** (i + j), 0))), c = solveDense(A, A.map((_, i) => x.reduce((s, v, k) => s + y[k] * v ** i, 0)));
  return (v) => c.reduce((s, k, i) => s + k * v ** i, 0);
}

/**
 * Lay out and shape every bar with the quick model. planks: { noteNumber: {E, G, rho} } for
 * bars whose own piece of wood has been tapped. Call refineBar on each bar afterwards.
 */
export function designInstrument(notes, options = {}, planks = {}) {
  const s = settings(options), lo = notes[0], hi = notes[notes.length - 1], mats = notes.map((n) => material(s.material, planks[n]));
  const u = (n) => (hi > lo ? (n - lo) / (hi - lo) : 0), width = (n) => s.wide + (s.narrow - s.wide) * u(n);
  let start; const first = notes.map((n, i) => { const b = makeBar(n, s, mats[i], { b: width(n), start }); start = b.ok ? { L: b.L * 2 ** (-((notes[i + 1] ?? n) - n) / 24), knobs: b.shape.knobs, at: b.at } : undefined; return b; });
  // bar ends should follow a smooth curve, unless each bar has its own wood
  const good = first.filter((b) => b.ok), own = Object.keys(planks).length > 0;
  let bars = first;
  const sung = good.filter((b) => b.tuned > 1), base = sung.length > 5 ? sung : good;
  if (base.length > 5 && !own) {
    // above the last bar with a tuned overtone only the natural shortening is left to follow
    const curve = fitPoly(base.map((b) => u(b.note)), base.map((b) => Math.log(b.L)), 3), last = base[base.length - 1].note, want = (n) => (n <= last ? Math.exp(curve(u(n))) : Math.exp(curve(u(last))) * 2 ** ((last - n) / 24));
    bars = first.map((b, i) => { if (!b.ok) return b; const r = makeBar(b.note, s, mats[i], { b: b.b, near: want(b.note), start: b, count: b.tuned }); return r.ok ? r : b; });
  }
  place(bars, s);
  const c = 331.3 * Math.sqrt(1 + s.temperature / 273.15);
  for (const b of bars) { const d = Math.min(b.b * 0.9, 0.075); b.tube = { d, L: c / (4 * b.f) - 0.3 * d }; }
  return { settings: s, bars, planks };
}

/** Piano layout: naturals in front, sharps behind, bars meeting along a straight line between the rows. */
export function place(bars, s) {
  const naturals = bars.filter((b) => !isSharp(b.note)), sharps = bars.filter((b) => isSharp(b.note)), g = s.gap;
  let x = 0; naturals.forEach((b) => { b.row = 0; b.cx = x + b.b / 2; x += b.b + g; });
  const natAt = new Map(naturals.map((b) => [b.note, b]));
  let edge = -Infinity;
  for (const b of sharps) {
    b.row = 1; const l = natAt.get(b.note - 1), r = natAt.get(b.note + 1);
    const want = l ? l.cx + l.b / 2 + g / 2 : r ? r.cx - r.b / 2 - g / 2 : edge === -Infinity ? b.b / 2 : edge + g + b.b / 2;
    b.cx = Math.max(want, edge + g + b.b / 2); edge = b.cx + b.b / 2;
  }
  for (const b of bars) b.y0 = b.row ? 0.006 : -0.006 - b.L;                            // y of the end nearer the player
  for (const row of [naturals, sharps]) row.forEach((b, i) => {
    const p = row[Math.max(0, i - 1)], q = row[Math.min(row.length - 1, i + 1)];
    b.holes.forEach((o, k) => { o.slope = p === q || !p.holes[k] || !q.holes[k] ? 0 : Math.max(-0.5, Math.min(0.5, (q.y0 + q.holes[k].x - p.y0 - p.holes[k].x) / (q.cx - p.cx))); });
  });
  return bars;
}
/** Cord posts: one between each pair of neighbours and one past each end, on both cords of both rows. */
export function posts(bars, s) {
  const out = [];
  for (const r of [0, 1]) {
    const row = bars.filter((b) => b.row === r && b.holes.length); if (!row.length) continue;
    for (const k of [0, 1]) for (let i = 0; i <= row.length; i++) {
      const a = row[i - 1], b = row[i], Y = (c) => c.y0 + c.holes[k].x;
      if (a && b) { const xa = a.cx + a.b / 2, xb = b.cx - b.b / 2; if (xb - xa > 0.03) { out.push({ row: r, cord: k, x: xa + s.gap / 2, y: Y(a) + a.holes[k].slope * (a.b + s.gap) / 2 }, { row: r, cord: k, x: xb - s.gap / 2, y: Y(b) - b.holes[k].slope * (b.b + s.gap) / 2 }); } else { const t = (xa + xb) / 2; out.push({ row: r, cord: k, x: t, y: Y(a) + (Y(b) - Y(a)) * (t - a.cx) / (b.cx - a.cx) }); } }
      else { const c = a || b, d = (c.b + s.gap) / 2 * (a ? 1 : -1); out.push({ row: r, cord: k, x: c.cx + d, y: Y(c) + c.holes[k].slope * d }); }
    }
  }
  return out;
}
