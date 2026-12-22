// Search over layer orders. Each variable is "face i is above face j" for an
// overlapping pair. Constraints come in two shapes:
//   xor: the XOR of some variables equals a constant (creases vs. layers)
//   nae: three literals are not all equal          (order is not cyclic)
// Most xors have two variables, i.e. plain (in)equalities, so a union-find
// with parity collapses the problem before any searching happens.

// Literals are 2*variable + negated.
const FALSE = -2, TRUE = -1;

export class Contradiction extends Error {}

class ParityDSU {
  // Node n is the constant "false".
  constructor(n) {
    this.p = Int32Array.from({ length: n + 1 }, (_, i) => i);
    this.s = new Uint8Array(n + 1);
    this.zero = n;
  }

  find(x) { // returns root*2 + parity
    let r = x, par = 0;
    while (this.p[r] !== r) { par ^= this.s[r]; r = this.p[r]; }
    let c = x, q = par;
    while (this.p[c] !== r && c !== r) {
      const nx = this.p[c], ns = this.s[c];
      this.p[c] = r; this.s[c] = q; q ^= ns; c = nx;
    }
    return r * 2 + par;
  }

  // Assert x XOR y == k. Returns true if something new was learned.
  union(x, y, k) {
    const a = this.find(x), b = this.find(y);
    const ra = a >> 1, rb = b >> 1, par = (a & 1) ^ (b & 1) ^ k;
    if (ra === rb) { if (par) throw new Contradiction(); return false; }
    if (ra === this.zero) { this.p[rb] = ra; this.s[rb] = par; } else { this.p[ra] = rb; this.s[ra] = par; }
    return true;
  }

  copy() {
    const d = Object.create(ParityDSU.prototype);
    d.p = this.p.slice(); d.s = this.s.slice(); d.zero = this.zero;
    return d;
  }

  lit(l) {
    if (l < 0) return l;
    const r = this.find(l >> 1), par = (r & 1) ^ (l & 1);
    return (r >> 1) === this.zero ? (par ? TRUE : FALSE) : (r & ~1) | par;
  }
}

export class LayerProblem {
  // xors: [[vars], constant]; naes: flat array of literal triples.
  constructor(n, xors, naes) {
    this.n = n;
    this.dsu = new ParityDSU(n);
    this.xors = xors;
    this.naes = naes;
  }

  // Add unit facts [[variable, 0|1]] and simplify to a fixpoint. Returns a new
  // reduced problem, or throws Contradiction. The original is not modified.
  reduce(units = []) {
    const q = Object.create(LayerProblem.prototype);
    q.n = this.n;
    const d = q.dsu = this.dsu.copy();
    for (const [v, k] of units) d.union(v, d.zero, k);
    let xors = this.xors, naes = this.naes;
    for (let changed = true; changed;) {
      changed = false;
      const nx = [];
      for (const [vars, c0] of xors) {
        let c = c0;
        const left = [];
        for (const v of vars) {
          const r = d.find(v);
          c ^= r & 1;
          if (r >> 1 === d.zero) continue;
          const k = left.indexOf(r >> 1);
          if (k >= 0) left.splice(k, 1); else left.push(r >> 1);
        }
        if (left.length === 0) { if (c) throw new Contradiction(); }
        else if (left.length === 1) { d.union(left[0], d.zero, c); changed = true; }
        else if (left.length === 2) { d.union(left[0], left[1], c); changed = true; }
        else nx.push([left, c]);
      }
      xors = nx;
      const nn = [];
      for (let i = 0; i < naes.length; i += 3) {
        const a = d.lit(naes[i]), b = d.lit(naes[i + 1]), c = d.lit(naes[i + 2]);
        const r = this.reduceNae(d, a, b, c);
        if (r === 1) changed = true;
        else if (r === 0) nn.push(a, b, c);
      }
      naes = nn;
    }
    // Drop exact duplicates; many cells repeat the same triple once collapsed.
    const seen = new Set();
    q.xors = xors.filter(([v, c]) => {
      const k = v.slice().sort((x, y) => x - y).join() + ':' + c;
      return seen.has(k) ? false : seen.add(k);
    });
    seen.clear();
    q.naes = [];
    for (let i = 0; i < naes.length; i += 3) {
      let t = [naes[i], naes[i + 1], naes[i + 2]].sort((x, y) => x - y);
      // nae(a,b,c) == nae(!a,!b,!c): normalise on the last literal's sign.
      if (t[2] & 1) t = t.map(negate).sort((x, y) => x - y);
      const k = t.join();
      if (!seen.has(k)) { seen.add(k); q.naes.push(...t); }
    }
    return q;
  }

  // 0: keep, 1: learned something (constraint consumed), 2: already satisfied.
  reduceNae(d, a, b, c) {
    if (a === (b ^ 1) && a >= 0) return 2;
    if (a === (c ^ 1) && a >= 0) return 2;
    if (b === (c ^ 1) && b >= 0) return 2;
    const consts = [a, b, c].filter((x) => x < 0);
    if (consts.includes(TRUE) && consts.includes(FALSE)) return 2;
    if (a === b && b === c) throw new Contradiction();
    const force = (l, l2) => { // l must differ from l2
      if (l < 0) [l, l2] = [l2, l];
      if (l < 0) throw new Contradiction();
      if (l2 < 0) d.union(l >> 1, d.zero, (l2 === TRUE ? 0 : 1) ^ (l & 1));
      else d.union(l >> 1, l2 >> 1, 1 ^ (l & 1) ^ (l2 & 1));
      return 1;
    };
    if (a === b) return force(c, a);
    if (a === c) return force(b, a);
    if (b === c) return force(a, b);
    return 0;
  }

  // Independent sub-problems over the surviving representatives.
  components() {
    const group = new Map();
    const cu = Array.from({ length: this.n }, (_, i) => i);
    const find = (x) => { while (cu[x] !== x) x = cu[x] = cu[cu[x]]; return x; };
    const link = (vs) => { for (const v of vs) if (v >= 0) cu[find(v)] = find(vs.find((x) => x >= 0)); };
    for (const [vars] of this.xors) link(vars);
    for (let i = 0; i < this.naes.length; i += 3) link([0, 1, 2].map((k) => (this.naes[i + k] < 0 ? -1 : this.naes[i + k] >> 1)));
    for (let v = 0; v < this.n; v++) {
      if (this.dsu.find(v) >> 1 !== v) continue; // not a free representative
      const g = find(v);
      if (!group.has(g)) group.set(g, { vars: [], xors: [], naes: [] });
      group.get(g).vars.push(v);
    }
    for (const x of this.xors) group.get(find(x[0][0])).xors.push(x);
    for (let i = 0; i < this.naes.length; i += 3) {
      const t = [this.naes[i], this.naes[i + 1], this.naes[i + 2]];
      group.get(find(t.find((l) => l >= 0) >> 1)).naes.push(t);
    }
    return [...group.values()].sort((a, b) => a.vars.length - b.vars.length);
  }
}

function negate(l) { return l >= 0 ? l ^ 1 : l === TRUE ? FALSE : TRUE; }

// Resumable depth-first enumeration of one component's solutions.
export class ComponentSearch {
  constructor({ vars, xors, naes }) {
    this.vars = vars;
    const at = new Map(vars.map((v, i) => [v, i]));
    this.val = new Int8Array(vars.length).fill(-1);
    this.occ = vars.map(() => []);
    this.weight = new Float64Array(vars.length);
    this.cons = [];
    for (const [vs, c] of xors) this.add({ x: vs.map((v) => at.get(v)), c });
    for (const t of naes) this.add({ n: t.map((l) => (l < 0 ? l : at.get(l >> 1) * 2 + (l & 1))) });
    this.trail = [];
    this.stack = []; // decisions: [trail length, variable, second branch taken?]
    this.nodes = 0;
    this.state = 'fresh';
  }

  add(c) {
    const vs = c.x || c.n.filter((l) => l >= 0).map((l) => l >> 1);
    for (const v of new Set(vs)) this.occ[v].push(c);
    this.cons.push(c);
  }

  litVal(l) {
    if (l < 0) return l === TRUE ? 1 : 0;
    const v = this.val[l >> 1];
    return v < 0 ? -1 : v ^ (l & 1);
  }

  assign(v, b) { this.val[v] = b; this.trail.push(v); }

  propagate(from) {
    for (let h = from; h < this.trail.length; h++) {
      for (const c of this.occ[this.trail[h]]) {
        if (c.x) {
          let free = -1, cnt = 0, acc = c.c;
          for (const v of c.x) { if (this.val[v] < 0) { free = v; cnt++; } else acc ^= this.val[v]; }
          if (cnt === 0) { if (acc) return this.conflict(c); } else if (cnt === 1) this.assign(free, acc);
        } else {
          let free = -1, cnt = 0, ones = 0;
          for (const l of c.n) { const k = this.litVal(l); if (k < 0) { free = l; cnt++; } else ones += k; }
          if (cnt === 0) { if (ones === 0 || ones === 3) return this.conflict(c); }
          else if (cnt === 1 && ones !== 1) this.assign(free >> 1, (ones === 0 ? 1 : 0) ^ (free & 1));
        }
      }
    }
    return true;
  }

  // Remember which variables keep causing trouble; branch on them first.
  conflict(c) {
    for (const v of c.x || c.n.filter((l) => l >= 0).map((l) => l >> 1)) this.weight[v]++;
    return false;
  }

  undo(len) { while (this.trail.length > len) this.val[this.trail.pop()] = -1; }

  pick() {
    let best = -1, bestS = -1;
    for (let v = 0; v < this.val.length; v++) {
      if (this.val[v] >= 0) continue;
      const s = this.occ[v].length + 8 * this.weight[v];
      if (s > bestS) { bestS = s; best = v; }
    }
    return best;
  }

  backtrack() {
    while (this.stack.length) {
      const top = this.stack[this.stack.length - 1];
      const was = this.val[top[1]];
      this.undo(top[0]);
      if (top[2]) { this.stack.pop(); continue; }
      top[2] = true;
      this.assign(top[1], was ^ 1);
      if (this.propagate(top[0])) return true;
    }
    return false;
  }

  // Runs until the next solution. Returns 'solution', 'done' or 'budget'.
  next(budget) {
    if (this.state === 'done') return 'done';
    if (this.state === 'at-solution') {
      if (!this.backtrack()) return (this.state = 'done');
    }
    this.state = 'searching';
    for (;;) {
      const v = this.pick();
      if (v < 0) { this.state = 'at-solution'; return 'solution'; }
      if (budget.spent()) return 'budget';
      this.nodes++;
      this.stack.push([this.trail.length, v, false]);
      this.assign(v, 1);
      if (!this.propagate(this.trail.length - 1) && !this.backtrack()) return (this.state = 'done');
    }
  }
}

export class Budget {
  constructor({ timeMs = 5000, maxNodes = Infinity } = {}) {
    this.end = Date.now() + timeMs; this.left = maxNodes; this.tick = 0; this.out = false;
  }

  spent() {
    if (this.out) return true;
    if (--this.left < 0) this.out = true;
    if ((++this.tick & 63) === 0 && Date.now() > this.end) this.out = true;
    return this.out;
  }
}

// Solve a reduced problem. count is a BigInt and `exact` says whether the
// enumeration finished; otherwise it is a proven lower bound.
export function solveReduced(problem, { budget = new Budget(), keep = 256, countAll = true } = {}) {
  const parts = problem.components().map((c) => ({ vars: c.vars, search: new ComponentSearch(c), found: [], count: 0, done: false }));
  const stats = () => ({ free: parts.reduce((s, p) => s + p.vars.length, 0), components: parts.length, nodes: parts.reduce((s, p) => s + p.search.nodes, 0) });
  const step = (p) => {
    const r = p.search.next(budget);
    if (r === 'solution') { p.count++; if (p.found.length < keep) p.found.push(p.search.val.slice()); }
    if (r === 'done') p.done = true;
    return r;
  };
  for (const p of parts) {
    const r = step(p);
    if (r === 'done') return { status: 'unsat', count: 0n, exact: true, parts: [], stats: stats() };
    if (r === 'budget') return { status: 'unknown', count: 0n, exact: false, parts: [], stats: stats() };
  }
  if (countAll) for (const p of parts) while (!p.done && step(p) === 'solution');
  return {
    status: 'sat',
    count: parts.reduce((s, p) => s * BigInt(p.count), 1n),
    exact: parts.every((p) => p.done),
    browsable: parts.reduce((s, p) => s * BigInt(p.found.length), 1n),
    parts, stats: stats(),
  };
}

// The index-th combination of kept component solutions, as values for all
// original variables.
export function valuesAt(problem, result, index = 0n) {
  const rep = new Int8Array(problem.n).fill(-1);
  let k = BigInt(index);
  for (const p of result.parts) {
    const m = BigInt(p.found.length);
    const sol = p.found[Number(k % m)];
    k /= m;
    p.vars.forEach((v, i) => { rep[v] = sol[i]; });
  }
  const out = new Uint8Array(problem.n);
  for (let v = 0; v < problem.n; v++) {
    const r = problem.dsu.find(v);
    out[v] = (r >> 1 === problem.dsu.zero ? 0 : rep[r >> 1]) ^ (r & 1);
  }
  return out;
}
