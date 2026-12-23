// The composer. A touch is a closed walk on the graph of leads (split at call points);
// two leads are "false" to each other when they share a row. Search is depth-first
// with exact falseness lists and a shortest-way-home bound.
import { RingingError, rounds, permute, formatRow, order, parity, invert, SYMBOLS } from './row.js';
import { callsFor } from './calls.js';
import { prove, compactCalls } from './touch.js';
import { musicOf } from './music.js';

const MAX_NODES = 60000;

/** Build the graph of divisions reachable from rounds. */
export function buildGraph(method, { custom = {}, use = null, fix = [] } = {}) {
  const { points, calls } = callsFor(method, custom);
  const n = method.stage; const L = method.length;
  const letters = ['p', ...Object.keys(calls)].filter((c) => c === 'p' || !use || use.includes(c));
  if (use) for (const c of use) if (c !== 'p' && !calls[c]) throw new RingingError(`no call "${c}" for this method (available: ${Object.keys(calls).join(', ') || 'none'})`);
  const K = points.length;
  const offset = L - 1 - points[K - 1]; // changes of the first division already behind us at rounds
  const span = (k) => (k === 0 ? points[0] + 1 + offset : points[k] - points[k - 1]);
  const startAt = (k) => (k === 0 ? (L - offset) % L : points[k - 1] + 1);
  const depth = Math.max(1, ...letters.filter((c) => c !== 'p').map((c) => calls[c].length));
  if (depth > Math.min(...points.map((_, k) => span(k)))) throw new RingingError('calls are longer than the gap between call points');
  const split = depth > 1; // calls that alter rows inside the lead make those rows call-dependent

  // Per division and call: permutation to each row in it, and to the next division.
  const shape = points.map((_, k) => letters.map((c) => {
    const len = span(k);
    const chs = Array.from({ length: len }, (_, j) => method.changes[(startAt(k) + j) % L]);
    if (c !== 'p') calls[c].forEach((x, j) => { chs[len - calls[c].length + j] = x; });
    const perms = [rounds(n)];
    for (const ch of chs) perms.push(permute(perms.at(-1), ch.perm));
    return { inside: perms.slice(0, -1), next: perms.at(-1) };
  }));

  // Rounds is `offset` changes into the first division.
  let start = rounds(n);
  for (let j = 0; j < offset; j++) start = permute(start, method.changes[(L - 1 - j) % L].perm);

  // Fixed bells must reach every division in places they also occupy, together, somewhere in the
  // plain course. For the back pair of Major that is what ringers call "tenors together".
  const together = points.map(() => new Set());
  if (fix.length) {
    let r = start;
    const first = formatRow(start);
    do {
      for (let k = 0; k < K; k++) {
        together[k].add(fix.map((b) => r.indexOf(b)).join());
        r = permute(r, shape[k][0].next);
      }
    } while (formatRow(r) !== first);
  }
  const keep = (row, k) => !fix.length || together[k].has(fix.map((b) => row.indexOf(b)).join());

  const bases = []; const index = new Map(); const succ = [];
  const add = (row, k) => {
    const key = `${k}:${formatRow(row)}`;
    let id = index.get(key);
    if (id === undefined) {
      if (bases.length >= MAX_NODES) {
        throw new RingingError(`more than ${MAX_NODES} leads are reachable. Keep more bells fixed (for example --fix ${SYMBOLS.slice(Math.min(6, n - 2), n)})`);
      }
      id = bases.length; index.set(key, id); bases.push({ row, k });
    }
    return id;
  };
  add(start, 0);
  for (let i = 0; i < bases.length; i++) {
    const { row, k } = bases[i];
    succ.push(letters.map((_, c) => {
      const next = permute(row, shape[k][c].next);
      return keep(next, (k + 1) % K) ? add(next, (k + 1) % K) : -1;
    }));
  }

  // Nodes are bases, or (base, call) when calls change rows inside the division.
  const C = letters.length;
  const V = split ? C : 1;
  const nodes = bases.length * V;
  const owners = new Map(); const nodeRows = Array(nodes); const selfFalse = new Uint8Array(nodes);
  for (let b = 0; b < bases.length; b++) {
    for (let v = 0; v < V; v++) {
      const id = b * V + v;
      const ks = shape[bases[b].k][v].inside.map((p) => formatRow(permute(bases[b].row, p)));
      nodeRows[id] = ks;
      if (new Set(ks).size !== ks.length) selfFalse[id] = 1;
      for (const s of ks) { const o = owners.get(s); if (o) o.push(id); else owners.set(s, [id]); }
    }
  }
  const falseTo = nodeRows.map((ks) => {
    const set = new Set();
    for (const s of ks) for (const o of owners.get(s)) set.add(o);
    return Int32Array.from(set);
  });
  const lengths = Int32Array.from(bases, (b) => span(b.k));
  return {
    method, letters, bases, index, succ, V, K, split, nodes, falseTo, selfFalse, lengths, owners, offset, start,
    /** Rows of a lead that do not depend on the call at its end. */
    commonRows: (b) => nodeRows[b * V].filter((r) => {
      for (let v = 1; v < V; v++) if (!nodeRows[b * V + v].includes(r)) return false;
      return true;
    }),
    idOf: (row, k) => index.get(`${k}:${formatRow(row)}`),
  };
}

/** Fewest rows from each base to `target`, ignoring truth. */
function distancesTo(graph, target) {
  const N = graph.bases.length;
  const rev = Array.from({ length: N }, () => []);
  graph.succ.forEach((s, a) => s.forEach((b) => { if (b >= 0) rev[b].push(a); }));
  const dist = new Float64Array(N).fill(Infinity);
  dist[target] = 0;
  // Division lengths differ (Stedman), so relax with buckets.
  const buckets = [[target]];
  for (let d = 0; d < buckets.length; d++) {
    for (const v of buckets[d] ?? []) {
      if (dist[v] !== d) continue;
      for (const a of rev[v]) {
        const nd = d + graph.lengths[a];
        if (nd < dist[a]) { dist[a] = nd; (buckets[nd] ??= []).push(a); }
      }
    }
  }
  return dist;
}

/** Smallest rotation, stepping by whole leads: two callings are the same touch rung from another start. */
export function canonicalRotation(calls, step = 1) {
  let best = calls;
  for (let i = step; i < calls.length; i += step) {
    const r = calls.slice(i) + calls.slice(0, i);
    if (r < best) best = r;
  }
  return best;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Search for true touches.
 *   min, max   length in rows        parts   number of equal parts
 *   use        calls allowed ("bs")  fix     bells kept in their plain-course relation (0-based)
 *   count      stop after this many  time    budget in milliseconds
 * Only touches that come round at the end of a lead (or, for Stedman, at the usual mid-six) are sought.
 * Returns {touches, exhausted, steps}. `exhausted` is true only if every such calling was covered.
 */
export function compose(method, options = {}) {
  const {
    min, max, parts = 1, use = null, fix = [], custom = {}, count = 10, time = 10000, seed = 1, onFound = null,
  } = options;
  if (max < min) throw new RingingError(`the shortest length (${min}) is more than the longest (${max})`);
  if (!(min >= 1) || !(max >= min)) throw new RingingError('give a length, such as 720 or 1250-1350');
  if (!Number.isInteger(parts) || parts < 1) throw new RingingError('parts must be a whole number, 1 or more');
  const deadline = Date.now() + time;
  const graph = buildGraph(method, { custom, use, fix });
  const { V, K, succ, falseTo, selfFalse, bases, lengths, letters } = graph;
  const C = letters.length;
  const partMin = Math.ceil(min / parts); const partMax = Math.floor(max / parts);

  // Possible part ends: relabellings of the right order that keep the fixed bells fixed.
  const targets = [];
  if (parts === 1) targets.push({ base: 0, images: null });
  else {
    const inv = invert(graph.start);
    for (let b = 1; b < bases.length; b++) {
      if (bases[b].k !== 0) continue;
      const q = permute(bases[b].row, inv); // relabelling: old bell -> new bell
      if (order(q) !== parts) continue;
      const images = new Int32Array(bases.length).fill(-1);
      bases.forEach((x, i) => { images[i] = graph.idOf(x.row.map((v) => q[v]), x.k) ?? -1; });
      if (images.includes(-1)) continue;
      targets.push({ base: b, images });
    }
  }

  const found = new Map();
  const rand = mulberry(seed);
  let steps = 0; let outOfTime = false;
  const longEnough = partMax >= 1 && partMin <= partMax;

  // One (possibly truncated) depth-first search. Returns true if it covered everything.
  const run = (target, budget, shuffle) => {
    const { base: goal, images } = target;
    target.dist ??= distancesTo(graph, goal);
    const { dist } = target;
    if (!images) target.conflicts = falseTo;
    else {
      target.memo ??= Array(graph.nodes);
      target.conflicts = null;
    }
    const conflictsOf = (v) => {
      if (!images) return falseTo[v];
      if (target.memo[v]) return target.memo[v];
      const set = new Set();
      let base = Math.floor(v / V); const variant = v % V;
      for (let i = 0; i < parts; i++) {
        for (const x of falseTo[base * V + variant]) set.add(x);
        base = images[base];
      }
      target.memo[v] = Int32Array.from(set);
      return target.memo[v];
    };
    const ownParts = target.own ??= new Int8Array(graph.nodes);
    const usable = (v) => {
      if (ownParts[v]) return ownParts[v] === 1;
      let ok = !selfFalse[v];
      if (ok && images) {
        // The lead must not repeat rows of itself in another part.
        let base = images[Math.floor(v / V)];
        const mine = falseTo[v];
        for (let i = 1; i < parts && ok; i++) {
          if (mine.includes(base * V + (v % V))) ok = false;
          base = images[base];
        }
      }
      ownParts[v] = ok ? 1 : 2;
      return ok;
    };
    const blocked = new Uint16Array(graph.nodes);
    const path = [];
    let left = budget; let complete = true;
    const order0 = letters.map((_, i) => i);
    const dfs = (b, len) => {
      if (left-- <= 0) { complete = false; return; }
      if ((++steps & 1023) === 0 && Date.now() > deadline) { outOfTime = true; complete = false; return; }
      let ord = order0;
      if (shuffle) {
        ord = order0.slice();
        for (let i = C - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [ord[i], ord[j]] = [ord[j], ord[i]]; }
      }
      const len2 = len + lengths[b];
      for (const c of ord) {
        const nb = succ[b][c];
        if (nb < 0) continue;
        const v = b * V + (V > 1 ? c : 0);
        if (blocked[v] || !usable(v)) continue;
        if (len2 + dist[nb] > partMax) continue;
        path.push(letters[c]);
        if (nb === goal) {
          // A part may only pass its own end when the touch finishes there.
          if (len2 >= partMin) record(path.join('').repeat(parts));
          if (found.size >= count) { path.pop(); complete = false; return; }
          if (goal === 0) { path.pop(); continue; }
        }
        const f = conflictsOf(v);
        for (let i = 0; i < f.length; i++) blocked[f[i]] += 1;
        dfs(nb, len2);
        for (let i = 0; i < f.length; i++) blocked[f[i]] -= 1;
        path.pop();
        if (!complete) return;
      }
    };
    dfs(0, 0);
    return complete;
  };

  const record = (calling) => {
    const key = canonicalRotation(calling, K);
    if (found.has(key)) return;
    // Never report a touch on the search's word alone: ring it through the independent prover.
    const proof = prove(method, [...calling].map((call) => ({ call })), { custom });
    if (!proof.true || proof.length < min || proof.length > max) {
      throw new Error(`internal error: composer and prover disagree about ${compactCalls(calling)}`);
    }
    const t = {
      calling, short: compactCalls(calling), length: proof.length, parts,
      calls: calling.replace(/p/g, '').length, music: musicOf(proof.rows.slice(1), method.stage),
    };
    found.set(key, t);
    onFound?.(t);
  };

  const pending = longEnough ? targets.slice() : [];
  // Plain exhaustive pass first with a small budget, then shuffled restarts with growing budgets.
  for (let budget = 20000, round = 0; pending.length && found.size < count && !outOfTime; round++, budget = Math.ceil(budget * 1.6)) {
    for (let i = 0; i < pending.length && found.size < count && !outOfTime;) {
      if (run(pending[i], budget, round > 0)) pending.splice(i, 1); else i += 1;
    }
  }
  const exhausted = pending.length === 0;
  const touches = [...found.values()].sort((a, b) => b.music.score - a.music.score || a.calls - b.calls || a.calling.length - b.calling.length);
  return { touches, exhausted, steps, leads: bases.length, partEnds: targets.length };
}

/**
 * False course heads: courses that share a row with the plain course while the given
 * bells stay home. Labels are the order of the other working bells, as in "24365".
 */
export function falseCourseHeads(method, fixed) {
  const n = method.stage;
  const keep = [...new Set([...method.hunts, ...fixed])];
  const rows = method.plainCourse().slice(0, -1);
  const groups = new Map();
  for (const r of rows) {
    const key = keep.map((b) => r.indexOf(b)).join();
    if (groups.has(key)) groups.get(key).push(r); else groups.set(key, [r]);
  }
  const out = new Map();
  for (const g of groups.values()) {
    for (const a of g) {
      for (const b of g) {
        if (a === b) continue;
        const f = Array(n); // relabelling with f(b) = a
        b.forEach((x, i) => { f[x] = a[i]; });
        const label = formatRow(f.filter((_, i) => !keep.includes(i)));
        out.set(label, parity(f) === 0);
      }
    }
  }
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([head, inCourse]) => ({ head, inCourse }));
}
