import { HeddleError, draftFromCloth, distinctColumns, distinctRows } from './draft.js';
import { floats, holdsTogether } from './structure.js';
import { satinCounters } from './library.js';

// Colour-and-weave: which pictures can a cloth show?
//
// The face at (pick p, end e) shows either warp colour W[e] or weft colour F[p]. So picture P is weavable iff
// colours exist with, for every cell,   W[e] = P[p][e]  or  F[p] = P[p][e].
//
// Giving a thread colour c forces every crossing thread whose cell is not c to take that cell's colour, and so on.
// Follow the consequences: either they clash, or they settle. Once settled, every clause touching a decided thread
// is satisfied, so the choice never has to be revisited. That makes the problem polynomial for any number of
// colours, and a thread that clashes with every colour it might take is a complete proof of impossibility.

export const MAX_PICTURE = 400;

export function checkPicture(P) {
  if (!P.length || !P[0].length) throw new HeddleError('The picture is empty.');
  if (P.some(r => r.length !== P[0].length)) throw new HeddleError('The rows of the picture have different lengths.');
  if (P.length > MAX_PICTURE || P[0].length > MAX_PICTURE) throw new HeddleError(`Pictures are limited to ${MAX_PICTURE} threads each way.`);
}

/** Threads are numbered 0..n-1 for warp ends, then n.. for picks. */
function propagate(P, colour, start, c) {
  const n = P[0].length, m = P.length;
  const set = new Map([[start, { c, from: -1 }]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i], cv = set.get(v).c, warp = v < n;
    for (let k = 0; k < (warp ? m : n); k++) {
      const cell = warp ? P[k][v] : P[v - n][k];
      if (cell === cv) continue;
      const u = warp ? n + k : k;
      const known = set.get(u);
      if (known) {
        if (known.c !== cell) return { clash: { thread: u, a: known.c, b: cell, via: v }, set };
      } else if (colour[u] === -1) { set.set(u, { c: cell, from: v }); queue.push(u); }
      // An already settled thread satisfies its clauses whatever this one does.
    }
  }
  return { set };
}

function trail(set, v) {
  const out = [];
  for (let u = v; u !== -1; u = set.get(u).from) out.push({ thread: u, colour: set.get(u).c });
  return out.reverse();
}

/**
 * @param P  rows of small integers (colour indexes)
 * @param rand  optional random source; different streams give different valid colourings
 * @returns {warp, weft} colour indexes, or {proof} when impossible
 */
export function solveColours(P, rand = null) {
  checkPicture(P);
  const n = P[0].length, m = P.length, N = n + m;
  const colour = new Int32Array(N).fill(-1);
  const order = Array.from({ length: N }, (_, i) => i);
  const shuffle = a => { if (rand) for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  shuffle(order);
  for (const v of order) {
    if (colour[v] !== -1) continue;
    // A colour not on this thread's own line can only force more, so only colours on the line matter.
    const freq = new Map();
    for (let k = 0; k < (v < n ? m : n); k++) { const c = v < n ? P[k][v] : P[v - n][k]; freq.set(c, (freq.get(c) || 0) + 1); }
    const options = shuffle([...freq.keys()]);
    if (!rand) options.sort((a, b) => freq.get(b) - freq.get(a));
    const cases = [];
    let ok = false;
    for (const c of options) {
      const r = propagate(P, colour, v, c);
      if (!r.clash) { for (const [u, s] of r.set) colour[u] = s.c; ok = true; break; }
      // Two chains, one to each of the contradictory demands.
      cases.push({
        colour: c, thread: r.clash.thread,
        first: trail(r.set, r.clash.thread),
        second: [...trail(r.set, r.clash.via), { thread: r.clash.thread, colour: r.clash.b }],
      });
    }
    if (!ok) return { proof: { thread: v, ends: n, cases } };
  }
  return { warp: Array.from(colour.slice(0, n)), weft: Array.from(colour.slice(n)) };
}

/** Independent check of an impossibility proof. Returns true only if every step follows from the picture. */
export function checkProof(P, proof) {
  const n = P[0].length, m = P.length, v0 = proof.thread;
  const crosses = (a, b) => (a < n) !== (b < n);
  const cell = (a, b) => (a < n ? P[b - n][a] : P[a - n][b]);
  const line = new Set(v0 < n ? P.map(r => r[v0]) : P[v0 - n]);
  const follows = (chain, c) => {
    if (!chain.length || chain[0].thread !== v0 || chain[0].colour !== c) return false;
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i];
      if (!(b.thread >= 0 && b.thread < n + m) || !crosses(a.thread, b.thread)) return false;
      const x = cell(a.thread, b.thread);
      if (x === a.colour || b.colour !== x) return false; // a must fail to show the cell, so b has to
    }
    return true;
  };
  const covered = new Set();
  for (const k of proof.cases) {
    if (!follows(k.first, k.colour) || !follows(k.second, k.colour)) return false;
    const x = k.first[k.first.length - 1], y = k.second[k.second.length - 1];
    if (x.thread !== y.thread || x.colour === y.colour) return false;
    covered.add(k.colour);
  }
  // Any colour not on the thread's own line forces everything that a colour on it forces, so it fails too.
  return [...line].every(c => covered.has(c));
}

/** The picture a cloth shows. */
export function faceOf(D, warp, weft) {
  return D.map((row, p) => Array.from(row, (v, e) => (v ? warp[e] : weft[p])));
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Colours that show as much of P as possible: alternate the best warp for the weft and the best weft for the warp. */
export function nearestColours(P, colours, { seed = 1, tries = 24 } = {}) {
  checkPicture(P);
  const n = P[0].length, m = P.length, rand = mulberry(seed);
  let best = null;
  for (let t = 0; t < tries; t++) {
    const weft = P.map(r => (t % 2 ? r[Math.floor(rand() * n)] : mode(r, colours)));
    let warp = Array.from({ length: n }, (_, e) => P[Math.floor(rand() * m)][e]);
    let wrong = Infinity;
    for (;;) {
      for (let e = 0; e < n; e++) warp[e] = pick(colours, warp[e], c => { let s = 0; for (let p = 0; p < m; p++) if (weft[p] !== P[p][e] && c === P[p][e]) s++; return s; });
      let bad = 0;
      for (let p = 0; p < m; p++) {
        weft[p] = pick(colours, weft[p], c => { let s = 0; for (let e = 0; e < n; e++) if (warp[e] !== P[p][e] && c === P[p][e]) s++; return s; });
        for (let e = 0; e < n; e++) if (warp[e] !== P[p][e] && weft[p] !== P[p][e]) bad++;
      }
      if (bad >= wrong) break;
      wrong = bad;
    }
    if (!best || wrong < best.wrong) best = { warp: warp.slice(), weft: weft.slice(), wrong };
    if (!wrong) break;
  }
  return best;
}
function mode(r, colours) { const f = new Int32Array(colours); for (const c of r) f[c]++; return f.indexOf(Math.max(...f)); }
function pick(colours, cur, score) {
  let b = cur, s = score(cur);
  for (let c = 0; c < colours; c++) { if (c === cur) continue; const x = score(c); if (x > s) { s = x; b = c; } }
  return b;
}

// ---------------------------------------------------------------- choosing the interlacement
//
// With colours fixed, a cell is 1 (only the warp shows the right colour), 0 (only the weft) or 2 (free: both do).

export function demands(P, warp, weft) {
  return P.map((r, p) => Uint8Array.from(r, (c, e) => {
    const w = warp[e] === c, f = weft[p] === c;
    return w === f ? 2 : w ? 1 : 0;
  }));
}

/** Longest float the demands alone make unavoidable (cyclic). */
export function forcedFloat(M) {
  let best = 0;
  const scan = line => {
    const n = line.length;
    for (const v of [0, 1]) {
      if (line.every(x => x === v)) { best = Infinity; return; }
      const start = line.findIndex(x => x !== v);
      let run = 0;
      for (let i = 1; i <= n; i++) { if (line[(start + i) % n] === v) best = Math.max(best, ++run); else run = 0; }
    }
  };
  M.forEach(r => scan(Array.from(r)));
  for (let e = 0; e < M[0].length; e++) scan(M.map(r => r[e]));
  return best;
}

/** Fewest groups of mutually agreeable lines, exactly if the budget allows. Lines are compatible cell by cell, and
 *  lines that agree in pairs agree all together, so this is graph colouring of the "disagree" graph. */
export function fewestGroups(lines, budget = 200000) {
  const keyOf = l => Array.from(l).join('');
  const uniq = [...new Map(lines.map(l => [keyOf(l), l])).values()];
  const n = uniq.length;
  const clash = uniq.map(a => uniq.map(b => a.some((x, i) => x !== 2 && b[i] !== 2 && x !== b[i])));
  const deg = clash.map(r => r.filter(Boolean).length);
  // a greedy clique gives a lower bound
  let clique = 0;
  for (let s = 0; s < Math.min(n, 60); s++) {
    const c = [s];
    for (const v of [...uniq.keys()].sort((a, b) => deg[b] - deg[a])) if (c.every(u => clash[u][v])) c.push(v);
    clique = Math.max(clique, c.length);
  }
  let best = null, nodes = 0;
  const col = Array(n).fill(-1);
  const go = (done, used) => {
    if (best && used >= best.used) return;
    if (done === n) { best = { used, col: col.slice() }; return; }
    if (++nodes > budget && best) return;
    let v = -1, sat = -1; // DSATUR: most constrained line first
    for (let i = 0; i < n; i++) if (col[i] < 0) {
      const s = new Set();
      for (let j = 0; j < n; j++) if (col[j] >= 0 && clash[i][j]) s.add(col[j]);
      if (s.size > sat || (s.size === sat && deg[i] > deg[v])) { sat = s.size; v = i; }
    }
    for (let c = 0; c <= used && !(best && best.used === clique); c++) {
      if (uniq.some((_, j) => col[j] === c && clash[v][j])) continue;
      col[v] = c;
      go(done + 1, Math.max(used, c + 1));
      col[v] = -1;
    }
  };
  go(0, 0);
  const index = new Map(uniq.map((l, i) => [keyOf(l), best.col[i]]));
  return { groups: best.used, of: lines.map(l => index.get(keyOf(l))), proved: best.used === clique || nodes <= budget };
}

/** Merge lines group by group: a group's cell is whatever any member demands. */
function merge(lines, of, groups) {
  const out = Array.from({ length: groups }, () => new Uint8Array(lines[0].length).fill(2));
  lines.forEach((l, i) => l.forEach((x, k) => { if (x !== 2) out[of[i]][k] = x; }));
  return out;
}
const flip = M => Array.from({ length: M[0].length }, (_, e) => Uint8Array.from(M, r => r[e]));

/**
 * Fill the free cells of a shaft-by-lift table so that no float in the full cloth exceeds `limit`.
 * Local search: take a too-long float, flip one free cell inside it, prefer flips that leave least excess.
 * With `bind`, cells the picture has decided may be flipped too, at a price: they become specks of the wrong colour.
 */
function repair(T, endOf, pickOf, limit, base, rand, steps, bind = false) {
  const m = pickOf.length, n = endOf.length;
  const V = T.map((r, l) => Uint8Array.from(r, (x, s) => (x === 2 ? base(l, s) : x)));
  if (bind) tieDown(V, T, endOf, pickOf, limit);
  const lineCost = (len, at) => {
    // sum of excess over the limit, cyclic
    let start = -1;
    for (let i = 0; i < len; i++) if (at(i) !== at((i + len - 1) % len)) { start = i; break; }
    if (start < 0) return { cost: len, runs: [[0, len]] };
    let cost = 0; const bad = [];
    for (let i = 0; i < len;) {
      const v = at((start + i) % len); let r = 1;
      while (i + r < len && at((start + i + r) % len) === v) r++;
      if (r > limit) { cost += r - limit; bad.push([(start + i) % len, r]); }
      i += r;
    }
    return { cost, runs: bad };
  };
  const cols = V[0].length, lifts = V.length;
  const endsOf = Array.from({ length: cols }, () => 0), picksOf = Array.from({ length: lifts }, () => 0);
  endOf.forEach(s => endsOf[s]++); pickOf.forEach(l => picksOf[l]++);
  const colC = s => lineCost(m, p => V[pickOf[p]][s]);
  const rowC = l => lineCost(n, e => V[l][endOf[e]]);
  const cc = Array.from({ length: cols }, (_, s) => colC(s)), rc = Array.from({ length: lifts }, (_, l) => rowC(l));
  for (let step = 0; step < steps; step++) {
    const bad = [];
    cc.forEach((c, s) => { if (c.cost) bad.push([0, s]); });
    rc.forEach((c, l) => { if (c.cost) bad.push([1, l]); });
    if (!bad.length) return V;
    const [kind, i] = bad[Math.floor(rand() * bad.length)];
    const rs = (kind ? rc : cc)[i].runs, [a, len] = rs[Math.floor(rand() * rs.length)];
    const cells = new Map();
    for (let k = 0; k < len; k++) {
      const [l, s] = kind ? [i, endOf[(a + k) % n]] : [pickOf[(a + k) % m], i];
      if (bind || T[l][s] === 2) cells.set(l * cols + s, [l, s]);
    }
    if (!cells.size) return null; // this float is forced
    let choice = null, bestCost = Infinity;
    const list = [...cells.values()];
    const noise = rand() < 0.15;
    const trial = noise ? [list[Math.floor(rand() * list.length)]] : list.length > 12 ? Array.from({ length: 12 }, () => list[Math.floor(rand() * list.length)]) : list;
    for (const [l, s] of trial) {
      V[l][s] ^= 1;
      let c = (colC(s).cost - cc[s].cost) * endsOf[s] + (rowC(l).cost - rc[l].cost) * picksOf[l] + rand() * 0.5;
      if (T[l][s] !== 2) c += (V[l][s] === T[l][s] ? -2 : 2) * endsOf[s] * picksOf[l];
      V[l][s] ^= 1;
      if (c < bestCost) { bestCost = c; choice = [l, s]; }
    }
    const [l, s] = choice;
    V[l][s] ^= 1; cc[s] = colC(s); rc[l] = rowC(l);
  }
  return null;
}

// The damask weaver's answer to long floats: tie them down at the points of a satin, so the ties are spread evenly.
function tieDown(V, T, endOf, pickOf, limit) {
  const m = pickOf.length, n = endOf.length;
  let k = limit + 1;
  while (k > 4 && !satinCounters(k).length) k--;
  const step = k > 4 ? satinCounters(k)[0] : 1;
  const before = V.map(r => r.slice());
  const long = (len, at, i) => { // is position i inside a run longer than the limit?
    let r = 1;
    for (let d = 1; d < len && at((i + d) % len) === at(i); d++) r++;
    for (let d = 1; d < len && r <= limit && at((i - d + len) % len) === at(i); d++) r++;
    return r > limit;
  };
  for (let p = 0; p < m; p++) for (let e = 0; e < n; e++) {
    const l = pickOf[p], s = endOf[e], v = before[l][s];
    // face and back ties are half a satin apart, so they do not line up across an edge
    if ((e + step * p + (v ? 0 : k >> 1)) % k) continue;
    if (long(m, q => before[pickOf[q]][s], p) || long(n, f => before[l][endOf[f]], e)) V[l][s] = v ^ 1;
  }
}

const BASES = [
  ['plain', (p, e) => (p + e) % 2 === 0],
  ['2/2 twill', (p, e) => (((e - p) % 4) + 4) % 4 < 2],
  ['weft-faced twill', (p, e) => (((e - p) % 4) + 4) % 4 === 0],
  ['warp-faced twill', (p, e) => (((e - p) % 4) + 4) % 4 !== 0],
];

/**
 * Turn a picture into a cloth.
 * opts.limit      longest float wanted (default 5)
 * opts.bind       tie down floats longer than the limit even where that shows a speck of the wrong colour
 * opts.nearest    if the picture cannot be woven, weave the closest one found instead of returning a proof
 */
export function weavePicture(P, opts = {}) {
  const limit = opts.limit || 5, seed = opts.seed || 1, colours = Math.max(...P.map(r => Math.max(...r))) + 1;
  checkPicture(P);
  const exact = solveColours(P);
  if (exact.proof && !opts.nearest) return { weavable: false, proof: exact.proof };
  const rand = mulberry(seed);
  const big = P.length * P[0].length > 6400;
  const colourings = [];
  if (!exact.proof) {
    colourings.push(exact);
    for (let i = 0; i < (big ? 3 : 14); i++) colourings.push(solveColours(P, rand));
  } else {
    const near = nearestColours(P, colours, { seed, tries: big ? 8 : 24 });
    colourings.push(near);
  }
  // Prefer colourings that leave short forced floats and many free cells.
  const seen = new Set();
  const ranked = colourings.filter(c => { const k = `${c.warp}|${c.weft}`; return !seen.has(k) && seen.add(k); }).map(c => {
    const M = demands(P, c.warp, c.weft);
    return { ...c, M, forced: forcedFloat(M), free: M.reduce((s, r) => s + r.filter(x => x === 2).length, 0) };
  }).sort((a, b) => Math.max(a.forced, limit) - Math.max(b.forced, limit) || b.free - a.free).slice(0, big ? 1 : 4);

  let best = null;
  const consider = (D, c, how) => {
    const f = floats(D).longest, joined = holdsTogether(D), shafts = distinctColumns(D).reps.length;
    const wrong = opts.bind ? countWrong(P, faceOf(D, c.warp, c.weft)) : 0; // without binding every filling shows the same face
    const rank = [joined ? 0 : 1, Math.max(f, limit), wrong, shafts, distinctRows(D).reps.length];
    const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
    if (!best || less(rank, best.rank)) best = { rank, D, c, how, longest: f, joined, shafts };
  };
  let minimal = null;
  for (const c of ranked) {
    const { M } = c, m = M.length, n = M[0].length;
    const idE = Array.from({ length: n }, (_, i) => i), idP = Array.from({ length: m }, (_, i) => i);
    // the smallest loom that can show it at all
    const S = fewestGroups(flip(M), big ? 2000 : 40000);
    if (!minimal || S.groups < minimal.groups) minimal = S;
    const byShaft = flip(merge(flip(M), S.of, S.groups));
    const L = fewestGroups(byShaft, big ? 2000 : 40000);
    const T = merge(byShaft, L.of, L.groups);
    const bind = !!opts.bind && c.forced > limit;
    const lim = bind ? limit : Math.max(limit, c.forced === Infinity ? limit : c.forced);
    const steps = bind ? Math.min(40000, 4000 + 2 * m * n) : big ? 1500 : 4000;
    const expand = (V, endOf, pickOf) => pickOf.map(l => Uint8Array.from(endOf, s => V[l][s]));
    for (const [name, b] of BASES) {
      const bit = (p, e) => (b(p, e) ? 1 : 0);
      for (const [tab, eo, po, how] of [[T, S.of, L.of, 'fewest shafts'], [byShaft, S.of, idP, 'fewest shafts, free lifts'], [M, idE, idP, `on a ${name} ground`]]) {
        const V = repair(tab, eo, po, lim, bit, rand, steps, bind);
        consider(expand(V || tab.map((r, p) => Uint8Array.from(r, (x, e) => (x === 2 ? bit(p, e) : x))), eo, po), c, how);
      }
    }
  }
  const { D, c } = best;
  const palette = opts.palette || PALETTE;
  const face = faceOf(D, c.warp, c.weft);
  const wrong = countWrong(P, face), unavoidable = countWrong(P, faceOf(c.M.map((r, p) => Uint8Array.from(r, (x, e) => (x === 2 ? D[p][e] : x))), c.warp, c.weft));
  return {
    weavable: !exact.proof, proof: exact.proof, wrong, specks: wrong - unavoidable, cells: P.length * P[0].length, face,
    warp: c.warp, weft: c.weft, cloth: D, how: best.how, longest: best.longest, forced: c.forced, limit,
    joined: best.joined, shafts: best.shafts, leastShafts: minimal.groups,
    draft: draftFromCloth(D, { title: opts.title || 'Picture', warpColors: c.warp.map(i => palette[i]), weftColors: c.weft.map(i => palette[i]) }),
  };
}

function countWrong(P, face) {
  let k = 0;
  P.forEach((r, p) => r.forEach((v, e) => { if (face[p][e] !== v) k++; }));
  return k;
}

export const PALETTE = ['#1f3352', '#efe6d2', '#a8322a', '#c9962f', '#2e5b41', '#6f93b8', '#5d3a63', '#8a8780'];

export function threadName(v, ends) { return v < ends ? `end ${v + 1}` : `pick ${v - ends + 1}`; }

/** Say an impossibility proof in words. */
export function explainProof(proof, name = c => `colour ${c + 1}`) {
  const N = proof.ends, t = v => threadName(v, N);
  const lines = [`Consider ${t(proof.thread)}. Whatever colour it is, some crossing thread is asked to be two colours at once.`];
  const say = ch => ch.slice(1).map((s, i) => `${t(ch[i].thread)} is ${name(ch[i].colour)}, so ${t(s.thread)} must be ${name(s.colour)}`).join('; ');
  for (const k of proof.cases) {
    const parts = [say(k.first), say(k.second)].filter(Boolean);
    lines.push(`If ${t(proof.thread)} is ${name(k.colour)}: ${parts.join('. But also: ')}. Contradiction.`);
  }
  if (proof.cases.length) lines.push(`Any other colour appears nowhere along ${t(proof.thread)}, so it forces even more and fails as well.`);
  return lines;
}
