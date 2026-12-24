import { distinctColumns, distinctRows } from './draft.js';

// ---------------------------------------------------------------- repeat

function period(n, same) {
  // smallest p with at least two full copies in view; otherwise the whole thing is one repeat
  for (let p = 1; p <= n / 2; p++) {
    let ok = true;
    for (let i = 0; i + p < n && ok; i++) ok = same(i, i + p);
    if (ok) return p;
  }
  return n;
}

/** One repeat of the interlacement (colours ignored). */
export function repeatOf(D) {
  const rows = distinctRows(D).classOf, cols = distinctColumns(D).classOf;
  const picks = period(D.length, (a, b) => rows[a] === rows[b]);
  const ends = period(D[0].length, (a, b) => cols[a] === cols[b]);
  return { ends, picks, cloth: D.slice(0, picks).map(r => r.slice(0, ends)) };
}

// ---------------------------------------------------------------- floats

/** Runs of equal value along a line; cyclic lines wrap. A line that never changes has length Infinity if cyclic. */
export function runs(line, cyclic) {
  const n = line.length, out = [];
  let start = 0;
  if (cyclic) {
    while (start < n && line[start] === line[(start + n - 1) % n]) start++;
    if (start === n) return [{ at: 0, len: Infinity, v: line[0] }];
  }
  for (let i = 0; i < n;) {
    const at = (start + i) % n, v = line[at];
    let len = 1;
    while (i + len < n && line[(start + i + len) % n] === v) len++;
    out.push({ at, len, v });
    i += len;
  }
  return out;
}

const column = (D, e) => Uint8Array.from(D, r => r[e]);

/** Longest float of each kind, counted in threads passed over, plus where it is. */
export function floats(D, cyclic = true) {
  const best = () => ({ len: 0, thread: -1, at: -1 });
  const f = { warpFace: best(), warpBack: best(), weftFace: best(), weftBack: best() };
  const see = (slot, len, thread, at) => { if (len > slot.len) Object.assign(slot, { len, thread, at }); };
  for (let e = 0; e < D[0].length; e++) {
    for (const r of runs(column(D, e), cyclic)) see(r.v ? f.warpFace : f.warpBack, r.len, e, r.at);
  }
  D.forEach((row, p) => {
    for (const r of runs(row, cyclic)) see(r.v ? f.weftBack : f.weftFace, r.len, p, r.at);
  });
  f.longest = Math.max(f.warpFace.len, f.warpBack.len, f.weftFace.len, f.weftBack.len);
  return f;
}

// ---------------------------------------------------------------- does it hold together?
//
// Draw an arrow from every thread to each thread lying over it. A set of threads can be lifted off the rest
// exactly when no arrow leaves the set. So the cloth is one piece iff the graph is strongly connected, and its
// strongly connected components, in topological order, are the layers of the cloth from bottom to top.
// Threads that behave alike (equal rows or columns) have equal arrows, so it is enough to work with one of each;
// this also makes the finite answer correct for the pattern repeated for ever.

export function layers(D) {
  const cols = distinctColumns(D), rows = distinctRows(D);
  const W = cols.reps.length, F = rows.reps.length, N = W + F; // nodes: 0..W-1 warp classes, W.. weft classes
  const cell = (f, w) => D[rows.reps[f]][cols.reps[w]];
  const over = (a, b) => (a < W) !== (b < W) && (b < W ? cell(a - W, b) === 1 : cell(b - W, a) === 0); // b over a

  // Tarjan, iterative
  const index = new Int32Array(N).fill(-1), low = new Int32Array(N), comp = new Int32Array(N).fill(-1);
  const stack = [];
  let clock = 0, comps = 0;
  for (let root = 0; root < N; root++) {
    if (index[root] >= 0) continue;
    const work = [[root, 0]];
    index[root] = low[root] = clock++; stack.push(root);
    while (work.length) {
      const top = work[work.length - 1], v = top[0];
      let pushed = false;
      while (top[1] < N) {
        const u = top[1]++;
        if (!over(v, u)) continue;
        if (index[u] < 0) {
          index[u] = low[u] = clock++; stack.push(u); work.push([u, 0]); pushed = true; break;
        }
        if (comp[u] < 0) low[v] = Math.min(low[v], index[u]);
      }
      if (pushed) continue;
      work.pop();
      if (work.length) { const w = work[work.length - 1][0]; low[w] = Math.min(low[w], low[v]); }
      if (low[v] === index[v]) {
        let u;
        do { u = stack.pop(); comp[u] = comps; } while (u !== v);
        comps++;
      }
    }
  }
  // Tarjan numbers a component before everything that points to it, so component 0 is on top.
  const list = Array.from({ length: comps }, () => ({ ends: [], picks: [], nodes: [] }));
  for (let v = 0; v < N; v++) list[comp[v]].nodes.push(v);
  cols.classOf.forEach((c, e) => list[comp[c]].ends.push(e));
  rows.classOf.forEach((c, p) => list[comp[W + c]].picks.push(p));

  // Neighbouring loose threads of one kind never cross each other, so report them together.
  const out = [];
  const level = Array(comps).fill(0);
  for (let c = 0; c < comps; c++) {
    for (let o = 0; o < c; o++) {
      if (list[c].nodes.some(a => list[o].nodes.some(b => over(a, b)))) level[c] = Math.max(level[c], level[o] + 1);
    }
  }
  for (const c of [...list.keys()].sort((a, b) => level[a] - level[b] || a - b)) {
    const l = list[c], woven = l.ends.length > 0 && l.picks.length > 0, prev = out[out.length - 1];
    if (!woven && prev && !prev.woven && !!prev.ends.length === !!l.ends.length) {
      prev.ends.push(...l.ends); prev.picks.push(...l.picks);
      prev.ends.sort((a, b) => a - b); prev.picks.sort((a, b) => a - b);
    } else out.push({ woven, ends: l.ends, picks: l.picks });
  }
  return out;
}

export function holdsTogether(D) {
  const l = layers(D);
  return l.length === 1 && l[0].woven;
}

/** True if every listed thread lies over every unlisted thread it crosses: a proof that the set lifts off. */
export function liftsOff(D, set) {
  const E = new Set(set.ends), P = new Set(set.picks);
  const size = E.size + P.size;
  if (!size || size === D.length + D[0].length) return false;
  for (let p = 0; p < D.length; p++) for (let e = 0; e < D[0].length; e++) {
    if (E.has(e) && !P.has(p) && !D[p][e]) return false;
    if (P.has(p) && !E.has(e) && D[p][e]) return false;
  }
  return true;
}

/**
 * The same question answered from thread counts alone. If a warp ends and b picks form a set, then
 *   (times those ends are on top) - (times warp is on top along those picks) <= a * (picks - b)
 * with equality exactly when the set lifts off. For given a and b the left side is largest when the ends are the
 * ones most often on top and the picks the ones with least warp on top, so sorting decides it.
 */
export function holdsByCounts(D) {
  const m = D.length, n = D[0].length;
  const c = Array.from({ length: n }, (_, e) => D.reduce((s, r) => s + r[e], 0)).sort((x, y) => y - x);
  const r = D.map(row => row.reduce((s, v) => s + v, 0)).sort((x, y) => x - y);
  for (let a = 0, ca = 0; a <= n; ca += c[a++]) {
    for (let b = 0, rb = 0; b <= m; rb += r[b++]) {
      if ((a || b) && (a < n || b < m) && ca - rb === a * (m - b)) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- what weave is it?

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Twill notation of one line: alternating lengths over / under, e.g. "2/2" or "3/1/1/3". */
function notation(line) {
  const r = runs(line, true);
  if (r[0].len === Infinity) return null;
  const at = r.findIndex(x => x.v === 1);
  const rot = [...r.slice(at), ...r.slice(0, at)].map(x => x.len);
  // start from the lexicographically largest rotation, so one weave has one name
  let best = rot;
  for (let i = 0; i < rot.length; i += 2) {
    const t = [...rot.slice(i), ...rot.slice(0, i)];
    for (let k = 0; k < t.length; k++) { if (t[k] !== best[k]) { if (t[k] > best[k]) best = t; break; } }
  }
  return best.join('/');
}

export function classify(D) {
  const { cloth: C, ends: n, picks: m } = repeatOf(D);
  if (n === 1 || m === 1) {
    if (n === 1 && m === 1) return { family: 'none', name: C[0][0] ? 'loose warp lying over weft' : 'loose weft lying over warp' };
  }
  const col = (e) => column(C, e);
  // every pick a shift of the first?
  const shiftOf = (a, b) => {
    const out = [];
    for (let s = 0; s < a.length; s++) if (a.every((v, i) => b[(i + s) % a.length] === v)) out.push(s);
    return out;
  };
  if (n === 2 && m === 2 && C[0][0] !== C[0][1] && C[0][0] !== C[1][0]) return { family: 'plain', name: 'plain weave' };

  // products of two cuts: basket and rib. Cell = a[p] xor b[e].
  const isProduct = C.every(r => r.every((v, e) => (v ^ C[0][e]) === (r[0] ^ C[0][0])));
  if (isProduct && n > 1 && m > 1) {
    const w = notation(C[0]), f = notation(col(0));
    const even = s => { const parts = s.split('/').map(Number); return parts.length === 2 && parts[0] === parts[1] ? parts[0] : 0; };
    const a = even(w), b = even(f);
    if (a && b) {
      if (a === b) return { family: 'basket', name: `${a}/${a} basket` };
      if (a === 1) return { family: 'rib', name: `warp rib over ${b} picks` };
      if (b === 1) return { family: 'rib', name: `weft rib over ${a} ends` };
    }
    return { family: 'basket', name: `irregular basket, ${w} across and ${f} down` };
  }

  if (m === n && n >= 3) {
    const step = shiftOf(C[0], C[1]).find(s => C.every((r, p) => r.every((v, e) => v === C[0][(((e - s * p) % n) + n) % n])));
    if (step !== undefined) {
      const ups = C[0].reduce((a, b) => a + b, 0), one = ups === 1 || ups === n - 1;
      if (step === 1 || step === n - 1) {
        return { family: 'twill', name: `${notation(col(0))} twill, ${step === n - 1 ? 'rising to the right' : 'falling to the right'}`, step, notation: notation(col(0)) };
      }
      if (one && gcd(step, n) === 1) {
        const k = Math.min(step, n - step);
        return { family: 'satin', name: `${n}-end ${ups === 1 ? 'weft-faced satin (sateen)' : 'warp-faced satin'}, counter ${k}`, step };
      }
      return { family: 'shifted', name: `regular ${n}-end weave, each pick stepping ${step}`, step };
    }
  }
  // columns that are all shifts of one another by one: point and broken twills
  const base = col(0), at = [];
  for (let e = 0; e < n; e++) { const s = shiftOf(base, col(e)); if (s.length !== 1) { at.length = 0; break; } at.push(s[0]); }
  if (at.length && m >= 3) {
    const steps = at.map((s, e) => (((at[(e + 1) % n] - s) % m) + m) % m);
    const nt = notation(base);
    if (steps.every(s => s === 1 || s === m - 1)) return { family: 'twill', name: `${nt} pointed twill` };
    const at1 = steps.map(s => (s === 1 ? 1 : s === m - 1 ? -1 : 0)), turns = at1.filter(s => !s).length;
    if (turns === 2 && at1.includes(1) && at1.includes(-1)) return { family: 'twill', name: `${nt} herringbone` };
    return { family: 'twill', name: `${nt} broken twill` };
  }
  const rbase = C[0], rat = [];
  for (const r of C) { const s = shiftOf(rbase, r); if (s.length !== 1) { rat.length = 0; break; } rat.push(s[0]); }
  if (rat.length && n >= 3) {
    const steps = rat.map((s, p) => (((rat[(p + 1) % m] - s) % n) + n) % n);
    if (steps.every(s => s === 1 || s === n - 1)) return { family: 'twill', name: `${notation(rbase)} twill, reversing down the cloth` };
    return { family: 'twill', name: `${notation(rbase)} broken twill, broken down the cloth` };
  }
  return { family: 'fancy', name: 'fancy weave (no simple family)' };
}

/** Everything at once. `swatch` treats the edges as real edges instead of repeating for ever. */
export function analyse(D, { swatch = false } = {}) {
  const rep = repeatOf(D);
  const target = swatch ? D : rep.cloth;
  const ls = layers(target);
  const one = ls.length === 1 && ls[0].woven;
  const total = target.length * target[0].length;
  const ups = target.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
  for (const l of ls) {
    if (!l.woven) continue;
    const sub = l.picks.map(p => Uint8Array.from(l.ends, e => target[p][e]));
    l.weave = classify(sub);
  }
  let certificate = null;
  if (!one) certificate = { ends: ls[0].ends, picks: ls[0].picks };
  return {
    repeat: { ends: rep.ends, picks: rep.picks }, swatch, cloth: target,
    weave: one ? classify(D) : null,
    layers: ls, holds: one, certificate,
    floats: floats(target, !swatch),
    warpFaced: ups / total,
    shafts: distinctColumns(D).reps.length, lifts: distinctRows(D).reps.length,
  };
}
