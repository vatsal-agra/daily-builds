// Why won't it fold? Works on the marked creases as assumptions over the
// unmarked problem, so each question is one cheap incremental solve.
import { Contradiction, solveReduced, Budget } from './solver.js';
import { buildProblem, creaseUnits } from './layers.js';
import { analyzeLocal } from './local.js';
import { foldFaces } from './fold.js';
import { hasErrors } from './pattern.js';

class Oracle {
  constructor(cp, folded, timeMs) {
    this.end = Date.now() + timeMs;
    this.built = buildProblem(cp, folded);
    this.marked = cp.assign.map((a, e) => (a === 'M' || a === 'V' ? e : -1)).filter((e) => e >= 0);
    this.units = new Map();
    creaseUnits(cp, folded, this.built.varOf).forEach((u, i) => this.units.set(this.marked[i], u));
    try { this.base = this.built.problem.reduce(); } catch (e) { if (!(e instanceof Contradiction)) throw e; this.base = null; }
  }

  // true / false / null (ran out of time)
  feasible(edges, base = this.base) {
    if (!base) return false;
    let red;
    try { red = base.reduce(edges.map((e) => this.units.get(e))); } catch (e) { if (e instanceof Contradiction) return false; throw e; }
    const left = this.end - Date.now();
    if (left <= 0) return null;
    const r = solveReduced(red, { budget: new Budget({ timeMs: left }), keep: 1, countAll: false });
    return r.status === 'unknown' ? null : r.status === 'sat';
  }
}

function prepare(cp, timeMs) {
  if (hasErrors(cp)) return { error: 'Fix the drawing errors first.' };
  // Geometry must work before mountain/valley choices can be at fault.
  const free = { ...cp, assign: cp.assign.map((a) => (a === 'M' || a === 'V' ? 'U' : a)) };
  const local = analyzeLocal(free);
  if (!local.ok) return { error: 'The crease angles themselves are wrong, so no mountain/valley choice can help.', failures: local.failures };
  const folded = foldFaces(cp);
  if (!folded.ok) return { error: 'The panels do not meet up after folding.' };
  return { oracle: new Oracle(cp, folded, timeMs) };
}

// A minimal set of marked creases that cannot coexist: drop any one of them
// and the rest become foldable.
export function explain(cp, { timeMs = 10000 } = {}) {
  const { oracle: o, error, failures } = prepare(cp, timeMs);
  if (error) return { status: 'geometry', message: error, failures, edges: [] };
  const all = o.feasible(o.marked);
  if (all === null) return { status: 'unknown', message: 'Ran out of time.', edges: [] };
  if (all) return { status: 'foldable', message: 'Nothing to blame: this folds flat.', edges: [] };
  if (o.feasible([]) === false) return { status: 'hopeless', message: 'No mountain/valley choice at all makes this pattern fold flat; the crease layout is at fault.', edges: [] };
  // Deletion in shrinking chunks, then one at a time.
  let core = o.marked.slice(), minimal = true;
  for (let size = Math.ceil(core.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let i = 0; i < core.length;) {
      const trial = [...core.slice(0, i), ...core.slice(i + size)];
      const f = o.feasible(trial);
      if (f === false) core = trial; else { if (f === null) minimal = false; i += size; }
    }
  }
  return {
    status: 'conflict', edges: core, minimal,
    message: core.length === 1 ? 'This crease can never fold the way it is marked.' : `These ${core.length} creases cannot all fold as marked${minimal ? '; change any one of them and the conflict disappears' : ''}.`,
  };
}

// Keep as many marks as possible (greedy, so locally maximal), flip the rest.
export function repair(cp, { timeMs = 10000 } = {}) {
  const { oracle: o, error } = prepare(cp, timeMs);
  if (error) return { status: 'geometry', message: error, flipped: [] };
  const any = o.feasible([]);
  if (any === null) return { status: 'unknown', message: 'Ran out of time while repairing.', flipped: [] };
  if (!any) return { status: 'hopeless', message: 'No mountain/valley choice makes this pattern fold flat.', flipped: [] };
  const flipped = [];
  let base = o.base;
  const flip = (u) => [u[0], u[1] ^ 1];
  // Bisect: accept whole runs of consistent marks at once.
  const visit = (list) => {
    if (!list.length) return true;
    const f = o.feasible(list, base);
    if (f === null) return false;
    if (f) { base = base.reduce(list.map((e) => o.units.get(e))); return true; }
    if (list.length === 1) { flipped.push(list[0]); base = base.reduce([flip(o.units.get(list[0]))]); return true; }
    const h = list.length >> 1;
    return visit(list.slice(0, h)) && visit(list.slice(h));
  };
  if (!visit(o.marked)) return { status: 'unknown', message: 'Ran out of time while repairing.', flipped: [] };
  const assign = cp.assign.slice();
  for (const e of flipped) assign[e] = assign[e] === 'M' ? 'V' : 'M';
  return { status: 'ok', flipped, assign, message: flipped.length ? `Flipped ${flipped.length} of ${o.marked.length} marked creases; the pattern now folds flat.` : 'No repair needed.' };
}
