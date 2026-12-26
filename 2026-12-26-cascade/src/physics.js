// From notation to bodies: when balls leave and arrive, where hands go, what collides.
//
// Metres and seconds. x points to the juggler's right hand side as drawn, y up, z away
// from the juggler's chest. No air resistance and no spin. A held ball sits in the hand.
import { PatternError, digit } from './notation.js';

export const G = 9.81;
export const DEFAULTS = {
  beat: null, // seconds per beat; null picks one that keeps the highest throw near 1.8 m
  dwell: 1.3, // beats a ball spends in the hand before being thrown (hand cycle = 2)
  throwX: 0.10, catchX: 0.32, handY: 1.0, radius: 0.035,
  reach: 0.10, // how far a hand can be from the ideal spot and still catch
  spacing: 2.2, // distance between passing jugglers
};
const MIN_FLIGHT = 0.55; // beats
/** Balls leaving or entering one hand together may touch for this long; it is handling, not a collision. */
export const GRACE = 0.08;
export const LIMITS = { throwX: [-0.12, 0.45], catchX: [-0.12, 0.6], z: [-0.18, 0.18] };

export const flightBeats = (h, dwell) => Math.max(h - dwell, MIN_FLIGHT);

export function defaultBeat(maxHeight, dwell) {
  return Math.max(0.12, Math.min(0.25, 1.21 / Math.max(flightBeats(maxHeight, dwell), 0.1)));
}

export function checkOptions(o) {
  const range = (name, lo, hi) => {
    if (typeof o[name] !== 'number' || !(o[name] >= lo && o[name] <= hi)) throw new PatternError(`${name} must be between ${lo} and ${hi}.`);
  };
  if (o.beat !== null) range('beat', 0.05, 1.5);
  range('dwell', 0.3, 1.9); range('throwX', ...LIMITS.throwX); range('catchX', ...LIMITS.catchX);
  range('radius', 0.005, 0.1); range('reach', 0.01, 0.5); range('spacing', 0.8, 10);
}

/** Polynomial pieces: { t0, t1, c: [[x coefs],[y],[z]] } in powers of (t - t0). */
const evalPoly = (c, s) => c[0] + s * (c[1] + s * (c[2] + s * c[3]));
export const pieceAt = (p, t) => { const s = t - p.t0; return [evalPoly(p.c[0], s), evalPoly(p.c[1], s), evalPoly(p.c[2], s)]; };

function hermite(a, b) {
  const T = b.t - a.t;
  const c = [0, 1, 2].map((k) => {
    const d = b.p[k] - a.p[k];
    return [a.p[k], a.v[k], (3 * d - T * (2 * a.v[k] + b.v[k])) / (T * T), (T * (a.v[k] + b.v[k]) - 2 * d) / (T * T * T)];
  });
  return { t0: a.t, t1: b.t, c };
}

/**
 * Build the whole motion.
 * offsets: { [event key]: { throw: dx, catch: dx, z } } with dx measured outwards.
 */
export function buildMotion(c, options = {}, offsets = {}) {
  const o = { ...DEFAULTS, ...options };
  checkOptions(o);
  const beat = o.beat ?? defaultBeat(c.maxHeight, o.dwell);
  const L = c.cycle;
  const T = L * beat;
  const bodies = placeJugglers(c.jugglers, o.spacing);
  const toWorld = (j, p) => {
    const b = bodies[j];
    return [b.x + p[0] * b.cos + p[2] * b.sin, p[1], b.z - p[0] * b.sin + p[2] * b.cos];
  };
  const mod = (n) => ((n % L) + L) % L;
  // Events: one per hand per moment that hand acts.
  const events = new Map();
  const evKey = (b, j, hand) => `${mod(b)}.${j}.${hand}`;
  for (let b = 0; b < L; b += c.sync ? 2 : 1) for (let j = 0; j < c.jugglers; j++) for (const hand of c.sync ? [0, 1] : [b % 2]) {
    const key = `${b % c.period}.${j}.${c.sync ? hand : 0}`;
    const f = offsets[key] || {}; const side = hand === 0 ? 1 : -1;
    events.set(evKey(b, j, hand), {
      b, j, hand, key, out: [], catches: [],
      throwP: toWorld(j, [side * (o.throwX + (f.throw || 0)), o.handY, f.z || 0]),
      catchP: toWorld(j, [side * (o.catchX + (f.catch || 0)), o.handY, f.z || 0]),
    });
  }
  const eventOf = (b, j, hand) => events.get(evKey(b, j, hand));
  for (const t of c.throws) eventOf(t.beat, t.j, t.hand).out.push(t);
  const gap = 2 * o.radius + 0.004;
  const slotShift = (t) => { // side-by-side places for balls thrown together
    const e = eventOf(t.beat, t.j, t.hand); const n = e.out.length;
    const w = (e.out.indexOf(t) - (n - 1) / 2) * gap; const b = bodies[t.j];
    return [w * b.cos, 0, -w * b.sin];
  };
  const add = (p, q) => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
  // Flights, for one cycle.
  const flights = new Map();
  for (const t of c.throws) {
    if (t.hold) continue;
    const e = eventOf(t.beat, t.j, t.hand); const d = eventOf(t.toBeat, t.toJ, t.toHand);
    const next = c.throws[t.next];
    const f = flightBeats(t.h, o.dwell) * beat;
    const p0 = add(e.throwP, slotShift(t)); const p1 = add(d.catchP, slotShift(next));
    const v = [(p1[0] - p0[0]) / f, (p1[1] - p0[1]) / f + (G * f) / 2, (p1[2] - p0[2]) / f];
    const t0 = t.beat * beat;
    const fl = { t, t0, t1: t0 + f, p0, p1, v, air: f, apex: p0[1] + Math.max(0, v[1]) ** 2 / (2 * G) };
    flights.set(t.id, fl);
    // Record the catch relative to the event it feeds.
    d.catches.push({ lead: (t.h * beat) - f, v: [v[0], v[1] - G * f, v[2]] });
  }
  // Hands: keyframes over one cycle, then cubic pieces.
  const hands = [];
  for (let j = 0; j < c.jugglers; j++) for (const hand of [0, 1]) {
    const evs = [...events.values()].filter((e) => e.j === j && e.hand === hand).sort((a, b) => a.b - b.b);
    const keys = [];
    for (const e of evs) {
      const real = e.out.filter((t) => !t.hold);
      const seen = new Set();
      for (const q of [...e.catches].sort((a, b) => b.lead - a.lead)) {
        const id = q.lead.toFixed(9);
        if (seen.has(id)) continue;
        seen.add(id);
        const same = e.catches.filter((r) => r.lead.toFixed(9) === id);
        const vy = same.reduce((s, r) => s + r.v[1], 0) / same.length;
        keys.push({ kind: 'catch', t: e.b * beat - q.lead, p: e.catchP, v: [0, Math.max(vy * 0.3, -1.5), 0], e });
      }
      if (real.length) {
        const v = [0, 1, 2].map((k) => real.reduce((s, t) => s + flights.get(t.id).v[k], 0) / real.length);
        keys.push({ kind: 'throw', t: e.b * beat, p: e.throwP, v, e });
      }
    }
    if (!keys.length) {
      const p = evs[0].catchP;
      hands.push({ j, hand, keys: [], pieces: [{ t0: 0, t1: T, c: p.map((q) => [q, 0, 0, 0]) }] });
      continue;
    }
    // Long waits get a resting point, otherwise the hand would follow through for ever.
    const full = [];
    keys.forEach((k, i) => {
      full.push(k);
      const nx = i + 1 < keys.length ? keys[i + 1] : { ...keys[0], t: keys[0].t + T };
      const wait = nx.t - k.t;
      if (k.kind === 'throw' && wait > 0.34) {
        full.push({ kind: 'rest', t: k.t + 0.22, p: [0, 1, 2].map((q) => (q === 1 ? k.p[1] : (k.p[q] + nx.p[q]) / 2)), v: [0, 0, 0] });
      }
      const last = full[full.length - 1];
      if (nx.kind === 'throw' && nx.t - last.t > 0.5) full.push({ kind: 'rest', t: nx.t - 0.32, p: last.p, v: [0, 0, 0] });
    });
    const pieces = full.map((k, i) => hermite(k, i + 1 < full.length ? full[i + 1] : { ...full[0], t: full[0].t + T }));
    hands.push({ j, hand, keys: full, pieces });
  }
  const handOf = (j, hand) => hands[j * 2 + hand];
  /** Pieces of a hand's path covering [a, b], in absolute time. */
  const handPieces = (j, hand, a, b) => {
    const { pieces } = handOf(j, hand); const out = [];
    const base = pieces[0].t0;
    let m = Math.floor((a - base) / T);
    for (; ; m++) for (const p of pieces) {
      const s = p.t0 + m * T; const e = p.t1 + m * T;
      if (s >= b - 1e-9) return out;
      if (e <= a + 1e-9) continue;
      out.push({ t0: s, t1: e, c: p.c });
    }
  };
  // Each orbit's path: flights and holds one after another; the balls in it are copies
  // shifted by whole cycles.
  const paths = c.orbits.map((orb) => {
    const segs = []; let at = c.throws[orb.throws[0]].beat;
    orb.throws.forEach((id) => {
      const t = c.throws[id]; const next = c.throws[t.next];
      const t0 = at * beat; const end = (at + t.h) * beat;
      let from = t0;
      if (!t.hold) {
        const f = flights.get(id);
        segs.push({
          kind: 'air', t0, t1: t0 + f.air, throwId: id, out: `${t.j}.${t.hand}`, into: `${t.toJ}.${t.toHand}`,
          c: [[f.p0[0], f.v[0], 0, 0], [f.p0[1], f.v[1], -G / 2, 0], [f.p0[2], f.v[2], 0, 0]],
        });
        from = t0 + f.air;
      }
      const s1 = slotShift(next); const s0 = t.hold ? slotShift(t) : s1;
      for (const p of handPieces(t.toJ, t.toHand, from, end)) {
        const a = Math.max(p.t0, from); const b = Math.min(p.t1, end);
        // Shift the origin of the cubic to a, and slide between places in the hand.
        const d = a - p.t0; const cc = p.c.map(([k0, k1, k2, k3], q) => {
          const rate = (s1[q] - s0[q]) / (end - from);
          return [k0 + d * (k1 + d * (k2 + d * k3)) + s0[q] + rate * (a - from), k1 + d * (2 * k2 + 3 * d * k3) + rate, k2 + 3 * d * k3, k3];
        });
        segs.push({ kind: 'held', t0: a, t1: b, hand: `${t.toJ}.${t.toHand}`, throwId: id, c: cc });
      }
      at += t.h;
    });
    return { segs, start: segs[0].t0, length: orb.beats * beat };
  });
  const balls = [];
  c.orbits.forEach((orb, i) => { for (let k = 0; k < orb.balls; k++) balls.push({ orbit: i, delay: k * T, id: orb.firstBall + k }); });
  const segmentAt = (ball, t) => {
    const p = paths[ball.orbit];
    let s = (t - ball.delay - p.start) % p.length; if (s < 0) s += p.length;
    s += p.start;
    let lo = 0; let hi = p.segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p.segs[m].t0 <= s) lo = m; else hi = m - 1; }
    return { seg: p.segs[lo], s: Math.min(s, p.segs[lo].t1) };
  };
  return {
    pattern: c, options: { ...o, beat }, offsets, beat, period: T, flights, hands, paths, balls, bodies, events,
    ballAt: (i, t) => { const { seg, s } = segmentAt(balls[i], t); return pieceAt(seg, s); },
    ballState: (i, t) => segmentAt(balls[i], t).seg,
    handAt: (j, hand, t) => {
      const { pieces } = handOf(j, hand); const base = pieces[0].t0;
      let s = (t - base) % T; if (s < 0) s += T; s += base;
      return pieceAt(pieces.find((p) => s <= p.t1) || pieces[pieces.length - 1], s);
    },
  };
}

/** Jugglers stand on a circle facing its centre (two of them simply face each other). */
function placeJugglers(n, spacing) {
  if (n === 1) return [{ x: 0, z: 0, cos: 1, sin: 0 }];
  const R = spacing / 2 / Math.sin(Math.PI / n);
  return Array.from({ length: n }, (_, j) => {
    const a = (2 * Math.PI * j) / n; // juggler 0 stands at z = -R facing +z
    return { x: -R * Math.sin(a), z: -R * Math.cos(a), cos: Math.cos(a), sin: Math.sin(a) };
  });
}

/** Smallest distance between two pieces over [a, b]. */
export function closest(p, q, a, b) {
  const D = (t) => { const u = pieceAt(p, t); const v = pieceAt(q, t); return Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]); };
  if (b < a) return { d: Infinity, t: a };
  if (p.kind === 'air' && q.kind === 'air') {
    // Gravity cancels: the relative motion is a straight line, so this is exact.
    const u = pieceAt(p, a); const v = pieceAt(q, a); const r = [0, 1, 2].map((k) => u[k] - v[k]);
    const w = [0, 1, 2].map((k) => (p.c[k][1] + 2 * p.c[k][2] * (a - p.t0)) - (q.c[k][1] + 2 * q.c[k][2] * (a - q.t0)));
    const ww = w[0] ** 2 + w[1] ** 2 + w[2] ** 2;
    const s = ww < 1e-15 ? 0 : Math.max(0, Math.min(b - a, -(r[0] * w[0] + r[1] * w[1] + r[2] * w[2]) / ww));
    return { d: Math.hypot(r[0] + w[0] * s, r[1] + w[1] * s, r[2] + w[2] * s), t: a + s };
  }
  // Squared distance is a polynomial of degree at most 6: sample, then refine each dip.
  const N = Math.max(8, Math.ceil((b - a) / 0.015));
  const at = (k) => a + ((b - a) * k) / N; const f = Array.from({ length: N + 1 }, (_, k) => D(at(k)));
  let best = { d: Infinity, t: a };
  for (let k = 0; k <= N; k++) {
    if (f[k] < best.d) best = { d: f[k], t: at(k) };
    // The first and last cells count too: a dip can hide between a sample and the end.
    if ((k === 0 || f[k] <= f[k - 1]) && (k === N || f[k] <= f[k + 1])) {
      let lo = at(Math.max(0, k - 1)); let hi = at(Math.min(N, k + 1));
      for (let it = 0; it < 40; it++) { const m = lo + (hi - lo) * 0.382; const n = lo + (hi - lo) * 0.618; if (D(m) < D(n)) hi = n; else lo = m; }
      const d = D((lo + hi) / 2);
      if (d < best.d) best = { d, t: (lo + hi) / 2 };
    }
  }
  return best;
}

/**
 * Closest approach of every pair of balls over one cycle.
 * Returns the worst pairs first; `clearance` is the gap between surfaces.
 */
export function clearances(m, { below = Infinity } = {}) {
  const T = m.period; const r2 = 2 * m.options.radius;
  // All pieces, as copies that touch [0, T].
  const all = [];
  for (const ball of m.balls) {
    const p = m.paths[ball.orbit];
    for (const s of p.segs) {
      let k = Math.ceil((-s.t1 - ball.delay) / p.length);
      for (; s.t0 + ball.delay + k * p.length < T; k++) {
        const t0 = s.t0 + ball.delay + k * p.length; const t1 = t0 + (s.t1 - s.t0);
        if (t1 <= 0 || t1 - t0 < 1e-9) continue;
        all.push({ ...s, t0, t1, ball: ball.id });
      }
    }
  }
  all.sort((p, q) => p.t0 - q.t0 || p.ball - q.ball);
  const hits = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length && all[j].t0 < all[i].t1; j++) {
    const p = all[i]; const q = all[j];
    if (p.ball === q.ball) continue;
    if (p.kind === 'held' && q.kind === 'held' && p.hand === q.hand) continue;
    let a = Math.max(p.t0, q.t0, 0); let b = Math.min(p.t1, q.t1, T);
    if (b - a < 1e-9) continue;
    for (const [u, v] of [[p, q], [q, p]]) {
      if (u.kind !== 'air') continue;
      const left = v.kind === 'held' ? v.hand === u.out && v.t0 <= u.t0 + 1e-6 && v.t1 >= u.t0 - 1e-6 : v.out === u.out && Math.abs(v.t0 - u.t0) < 1e-6;
      const joins = v.kind === 'held' ? v.hand === u.into && v.t1 >= u.t1 - 1e-6 : v.into === u.into && Math.abs(v.t1 - u.t1) < GRACE;
      if (left) a = Math.max(a, u.t0 + GRACE);
      if (joins) b = Math.min(b, Math.min(u.t1, v.kind === 'air' ? v.t1 : Infinity) - GRACE);
    }
    if (b <= a) continue;
    const c = closest(p, q, a, b);
    // Two equal throws from one hand travel as a pair with a constant small gap.
    const pair = p.kind === 'air' && q.kind === 'air' && p.out === q.out && p.into === q.into && Math.abs(p.t0 - q.t0) < 1e-6 && Math.abs(p.t1 - q.t1) < 1e-6;
    if (c.d - r2 < below) hits.push({ pair, clearance: c.d - r2, t: c.t, balls: [p.ball, q.ball], throws: [p.throwId, q.throwId], kinds: [p.kind, q.kind] });
  }
  hits.sort((x, y) => x.clearance - y.clearance);
  // One entry per pair of throws is enough to read.
  const seen = new Set();
  return hits.filter((h) => { const k = [...h.throws].sort((x, y) => x - y).join(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Largest angle by which a throw may be off, at the right speed, and still be caught. */
export function angleTolerance(f, reach) {
  const w = Math.hypot(f.v[0], f.v[2]); const s = Math.hypot(w, f.v[1]); const base = Math.atan2(f.v[1], w);
  const drop = f.p1[1] - f.p0[1]; const range = Math.hypot(f.p1[0] - f.p0[0], f.p1[2] - f.p0[2]);
  const miss = (d) => {
    const a = base + d; const vy = s * Math.sin(a); const disc = vy * vy - 2 * G * drop;
    if (disc < 0) return Infinity;
    return Math.abs((s * Math.cos(a) * (vy + Math.sqrt(disc))) / G - range);
  };
  // The first angle, scanning outwards on either side, at which the catch is missed.
  const side = (sgn) => {
    const step = 0.002; let d = 0;
    while (d < 0.6 && miss(sgn * (d + step)) <= reach) d += step;
    if (d >= 0.6) return 0.6;
    let lo = d; let hi = d + step;
    for (let i = 0; i < 40; i++) { const q = (lo + hi) / 2; if (miss(sgn * q) <= reach) lo = q; else hi = q; }
    return lo;
  };
  return (Math.min(side(1), side(-1)) * 180) / Math.PI;
}

/** Numbers a juggler would want to know. */
export function bodyReport(m) {
  const flights = [...m.flights.values()];
  const base = m.pattern.period;
  const throws = [];
  const seen = new Set();
  for (const f of flights) {
    if (f.t.beat >= base) continue;
    const k = `${f.t.key}.${f.t.slot}`; if (seen.has(k)) continue; seen.add(k);
    throws.push({
      throw: digit(f.t.h), beat: f.t.beat + 1, juggler: f.t.j + 1, hand: f.t.hand, rise: f.apex - m.options.handY,
      air: f.air, speed: Math.hypot(...f.v), tolerance: angleTolerance(f, m.options.reach),
    });
  }
  let accel = 0; let reachUp = 0;
  for (const h of m.hands) for (const p of h.pieces) {
    const T = p.t1 - p.t0;
    for (const s of [0, T]) accel = Math.max(accel, Math.hypot(...p.c.map((c) => 2 * c[2] + 6 * c[3] * s)));
    for (let k = 0; k <= 8; k++) reachUp = Math.max(reachUp, Math.abs(evalPoly(p.c[1], (T * k) / 8) - m.options.handY));
  }
  const near = clearances(m);
  const hits = near.filter((n) => n.clearance < 0);
  let airborne = 0; for (const f of flights) airborne += f.air;
  return {
    beat: m.beat, dwell: m.options.dwell, throws, hits, near: near.slice(0, 5),
    clearance: near.length ? near[0].clearance : Infinity,
    hardest: throws.reduce((a, b) => (!a || b.tolerance < a.tolerance ? b : a), null),
    apex: throws.reduce((a, t) => Math.max(a, t.rise), 0), accel, handTravel: reachUp, inAir: airborne / m.period,
  };
}
