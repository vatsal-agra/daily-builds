// The state graph of asynchronous one-juggler patterns, and exact searches on it.
import { PatternError, digit, beatsToText, compile } from './notation.js';

export function binomial(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

const wantInt = (v, lo, hi, name) => {
  if (!Number.isInteger(v) || v < lo || v > hi) throw new PatternError(`${name} must be a whole number from ${lo} to ${hi}.`);
};

/** States are bitmasks: bit k set means a ball lands k beats from now. */
export function stateGraph(balls, height) {
  wantInt(balls, 1, 12, 'Balls');
  wantInt(height, 1, 16, 'Height');
  if (height < balls) throw new PatternError(`${balls} balls need a height of at least ${balls}.`);
  if (binomial(height, balls) > 13000) throw new PatternError('That state graph is too large.');
  const states = [];
  for (let m = 0; m < 1 << height; m++) if (popcount(m) === balls) states.push(m);
  const index = new Map(states.map((s, i) => [s, i]));
  const edges = states.map((s) => {
    const rest = s >> 1;
    if (!(s & 1)) return [{ h: 0, to: index.get(rest) }];
    const list = [];
    for (let h = 1; h <= height; h++) if (!(rest & (1 << (h - 1)))) list.push({ h, to: index.get(rest | (1 << (h - 1))) });
    return list;
  });
  return { balls, height, states, index, edges };
}
export const popcount = (m) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
export const maskText = (m, H) => Array.from({ length: H }, (_, k) => (m >> k) & 1).join('');

/** Number of periodic sequences of length n (rotations distinct): (b+1)^n - b^n. */
export const countTheorem = (b, n) => (BigInt(b) + 1n) ** BigInt(n) - BigInt(b) ** BigInt(n);
/** The same, for genuinely period-n patterns up to rotation. */
export function countCyclic(b, n) {
  let s = 0n;
  for (let d = 1; d <= n; d++) if (n % d === 0) s += BigInt(mobius(n / d)) * countTheorem(b, d);
  return s / BigInt(n);
}
function mobius(n) {
  let m = 1;
  for (let q = 2; q <= n; q++) if (n % q === 0) { n /= q; if (n % q === 0) return 0; m = -m; }
  return m;
}

/** Closed walks of length n in the state graph = trace of the n-th power. */
export function countByGraph(b, height, n) {
  const g = stateGraph(b, height);
  let total = 0n;
  for (let s = 0; s < g.states.length; s++) {
    let v = new Map([[s, 1n]]);
    for (let k = 0; k < n; k++) {
      const w = new Map();
      for (const [i, c] of v) for (const e of g.edges[i]) w.set(e.to, (w.get(e.to) || 0n) + c);
      v = w;
    }
    total += v.get(s) || 0n;
  }
  return total;
}

/**
 * Every pattern with the given balls and period, one per rotation class, written with its
 * largest rotation. Searches the landing permutation directly; it does not use the graph.
 */
export function enumerate({ balls, period, height, exclude = [], include = [], prime = false, ground = null, limit = 5000 }) {
  wantInt(balls, 1, 12, 'Balls'); wantInt(period, 1, 12, 'Period');
  height = height ?? Math.min(35, balls + 4);
  wantInt(height, 1, 35, 'Height');
  if (height < balls) return { patterns: [], complete: true };
  const n = period; const a = new Array(n); const out = [];
  const taken = new Array(n).fill(false);
  const target = balls * n; let complete = true; let nodes = 0;
  const banned = new Set(exclude);
  const isCanonical = () => {
    for (let r = 1; r < n; r++) {
      for (let k = 0; k < n; k++) {
        const d = a[(r + k) % n] - a[k];
        if (d > 0) return false;
        if (d < 0) break;
        if (k === n - 1) return false; // same as a rotation of itself: shorter period
      }
    }
    return true;
  };
  const go = (i, sum) => {
    if (!complete) return;
    if (++nodes > 3e7) { complete = false; return; }
    if (i === n) {
      if (sum !== target || !isCanonical()) return;
      if (include.some((h) => !a.includes(h))) return;
      if (prime || ground !== null) {
        const st = vanillaStates(a, balls);
        if (prime && new Set(st).size !== n) return;
        if (ground !== null && st.includes((1n << BigInt(balls)) - 1n) !== ground) return;
      }
      if (out.length >= limit) { complete = false; return; }
      out.push(a.map(digit).join(''));
      return;
    }
    const top = i === 0 ? height : a[0];
    const need = target - sum; const left = n - i - 1;
    for (let h = Math.min(top, need); h >= 0; h--) {
      if (need - h > left * (i === 0 ? h : a[0])) break;
      const land = (i + h) % n;
      if (taken[land] || banned.has(h)) continue;
      taken[land] = true; a[i] = h;
      go(i + 1, sum + h);
      taken[land] = false;
    }
  };
  go(0, 0);
  return { patterns: out, complete };
}

/** States (as BigInt masks) before each beat of a valid vanilla pattern. */
export function vanillaStates(a) {
  const n = a.length; const res = [];
  for (let t = 0; t < n; t++) {
    let m = 0n;
    for (let i = 0; i < n; i++) {
      if (a[i] === 0) continue;
      // beats congruent to i, thrown before t, landing at or after t
      for (let b = i - n * Math.ceil((i - t + 1) / n); b + a[i] >= t; b -= n) m |= 1n << BigInt(b + a[i] - t);
    }
    res.push(m);
  }
  return res;
}

// ---- transitions; states here are count vectors so multiplex patterns work too ----

function vectorStates(c) {
  if (c.sync || c.jugglers > 1) throw new PatternError('Transitions work between one-juggler patterns that throw one hand at a time.');
  const H = c.maxHeight; const st = [];
  for (let t = 0; t < c.period; t++) {
    const v = new Array(H).fill(0);
    for (let i = 0; i < c.period; i++) for (const q of c.rows[0][i].hand) {
      if (!q.h) continue;
      for (let b = i - c.period * Math.ceil((i - t + 1) / c.period); b + q.h >= t; b -= c.period) v[b + q.h - t]++;
    }
    st.push(v);
  }
  return st;
}
const pad = (v, H) => { const w = v.slice(0, H); while (w.length < H) w.push(0); return w; };
const maxHold = (c) => Math.max(...c.rows[0].map((b) => b.hand.length));

/** All ways to throw k balls from a state vector, k = v[0]. */
function successors(v, H, cap) {
  const base = v.slice(1); base.push(0);
  const out = [];
  const go = (k, top, w, hs) => {
    if (k === 0) { out.push({ throws: hs, state: w }); return; }
    for (let h = top; h >= 1; h--) if (w[h - 1] < cap) { const u = w.slice(); u[h - 1]++; go(k - 1, h, u, [...hs, h]); }
  };
  go(v[0], H, base, []);
  return out;
}

/**
 * Fewest throws leading from pattern A into pattern B. Any point of A may be left and any
 * point of B entered. Breadth-first, so the answer is the minimum for this height.
 */
export function transition(textA, textB, { height } = {}) {
  const A = compile(textA); const B = compile(textB);
  const sa = vectorStates(A); const sb = vectorStates(B);
  if (A.balls !== B.balls) throw new PatternError(`${textA} uses ${A.balls} balls and ${textB} uses ${B.balls}; a transition cannot add or drop one.`);
  const H = Math.max(height || 0, A.maxHeight, B.maxHeight); const cap = Math.max(maxHold(A), maxHold(B));
  const goal = new Map();
  sb.forEach((v, j) => { const k = pad(v, H).join(); if (!goal.has(k)) goal.set(k, j); });
  const from = new Map(); let frontier = [];
  sa.forEach((v, i) => { const w = pad(v, H); const k = w.join(); if (!from.has(k)) { from.set(k, { exit: i, prev: null }); frontier.push(w); } });
  const finish = (k) => {
    const throws = []; let q = k; let e = from.get(q);
    while (e.prev !== null) { throws.unshift(e.throws); q = e.prev; e = from.get(q); }
    return { throws, text: throws.length ? beatsToText(throws) : '', exit: e.exit, entry: goal.get(k), height: H };
  };
  while (frontier.length) {
    for (const v of frontier) if (goal.has(v.join())) return finish(v.join());
    const next = [];
    for (const v of frontier) {
      const k = v.join();
      for (const s of successors(v, H, cap)) {
        const q = s.state.join();
        if (!from.has(q)) { from.set(q, { prev: k, throws: s.throws }); next.push(s.state); }
      }
    }
    if (from.size > 400000) throw new PatternError('The search for a transition grew too large; try a lower height.');
    frontier = next;
  }
  throw new PatternError(`No transition stays at or below height ${H}.`);
}

/**
 * Longest prime pattern: the longest simple cycle in the state graph.
 *
 * Bound used: call a throw of 0 or `height` a shift; shifts partition the states into
 * cycles. A state whose top site is full can only be entered by a shift, from one state. So
 * leaving a shift cycle at s by any other throw makes shift(s) unreachable for good, and
 * every prime pattern except a shift cycle itself misses at least one state per cycle.
 */
export function longestPrime(balls, height, { nodeLimit = 2e7 } = {}) {
  const g = stateGraph(balls, height);
  const N = g.states.length;
  const top = 1 << (height - 1);
  const shift = g.states.map((s) => g.index.get((s >> 1) | (s & 1 ? top : 0)));
  const cyc = new Array(N).fill(-1); let C = 0; let longestShift = [];
  for (let s = 0; s < N; s++) {
    if (cyc[s] >= 0) continue;
    const list = []; let q = s;
    while (cyc[q] < 0) { cyc[q] = C; list.push(q); q = shift[q]; }
    C++;
    if (list.length > longestShift.length) longestShift = list;
  }
  const upper = Math.max(N - C, longestShift.length);
  let best = longestShift.map((s) => (g.states[s] & 1 ? height : 0));
  let nodes = 0; let stopped = false;
  const dead = new Uint8Array(N); const used = new Uint8Array(N);
  const missed = new Array(C).fill(0); let lost = C; // sum over cycles of max(1, missed)
  const kill = (s) => { if (dead[s]++) return; if (missed[cyc[s]]++ >= 1) lost++; };
  const revive = (s) => { if (--dead[s]) return; if (--missed[cyc[s]] >= 1) lost--; };
  const path = [];
  const dfs = (s, start) => {
    if (stopped || best.length >= upper) return;
    if (++nodes > nodeLimit) { stopped = true; return; }
    used[s] = 1;
    for (const e of g.edges[s]) {
      if (e.to === start && path.length + 1 > best.length) best = [...path, e.h];
      if (used[e.to] || dead[e.to] || e.to < start) continue;
      const link = e.to !== shift[s];
      if (link && used[shift[s]]) continue; // shift(s) is the start, which could then never be re-entered
      const kills = link ? shift[s] : -1;
      if (kills >= 0) kill(kills);
      if (N - lost > best.length) { path.push(e.h); dfs(e.to, start); path.pop(); }
      if (kills >= 0) revive(kills);
      if (stopped || best.length >= upper) break;
    }
    used[s] = 0;
  };
  for (let start = 0; start < N && !stopped && best.length < upper; start++) { dfs(start, start); kill(start); }
  return { length: best.length, pattern: best.map(digit).join(''), states: N, shiftCycles: C, upper, proved: !stopped, nodes };
}
