// Roberts' theorem: every four-bar coupler curve is drawn by three four-bars.
import { KIND, newMech, addGround, addCrank, addDyad, addPoint, solve, analyse, MechError } from './mech.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const abs = (a) => Math.hypot(a[0], a[1]), arg = (a) => Math.atan2(a[1], a[0]), cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const DEG = Math.PI / 180;

/** Recognise a plain four-bar with a traced coupler point. */
export function asFourBar(m) {
  const crank = m.nodes.findIndex((n) => n.kind === KIND.CRANK), g = m.nodes.filter((n) => n.kind === KIND.GROUND);
  const j = m.nodes.findIndex((n) => n.kind === KIND.DYAD);
  if (m.nodes.length !== 5 || g.length !== 2 || crank < 0 || j < 0 || m.bodies.length !== 4) return null;
  const J = m.nodes[j], O = m.nodes[crank].c, C = m.nodes.findIndex((n, i) => n.kind === KIND.GROUND && i !== O), p = m.trace[0];
  if (!((J.a === crank && J.b === C) || (J.a === C && J.b === crank))) return null;
  const coupler = m.bodies.find((b) => b.pts.includes(crank) && b.pts.includes(j));
  if (!coupler || !coupler.pts.includes(p) || p === crank || p === j) return null;
  return { O, C, A: crank, B: j, P: p };
}

/** Build a four-bar from its pose: shaft O, other pivot C, crank pin A, joint B, traced point P. */
export function fourBarFromPose(title, O, C, A, B, P, sweep = null) {
  const m = newMech(title), ab = sub(B, A), L = abs(ab), ap = sub(P, A);
  addGround(m, 'O', ...O); addGround(m, 'C', ...C);
  addCrank(m, 'A', 'O', abs(sub(A, O)), arg(sub(A, O)) / DEG);
  addDyad(m, 'B', 'A', L, 'C', abs(sub(B, C)), cross(sub(C, A), sub(B, A)) >= 0 ? 1 : -1);
  addPoint(m, 'P', 'A', 'B', (ap[0] * ab[0] + ap[1] * ab[1]) / L, cross(ab, ap) / L);
  m.trace = [4]; m.sweep = sweep;
  return m;
}

/**
 * The two cognates. 'driven' says whether a motor on a shaft of the
 * cognate can run it through the same motion, and at which pivot.
 */
export function cognates(m) {
  const f = asFourBar(m);
  if (!f) throw new MechError('cognates exist for a plain four-bar with one traced coupler point');
  const a0 = m.sweep ? (m.sweep[0] + m.sweep[1]) / 2 : 0.7, pos = new Float64Array(10);
  if (solve(m, a0, pos) < 0) throw new MechError('this linkage does not assemble');
  const at = (i) => [pos[2 * i], pos[2 * i + 1]];
  const O = at(f.O), C = at(f.C), A = at(f.A), B = at(f.B), P = at(f.P);
  const ab = sub(B, A), ap = sub(P, A), L2 = ab[0] ** 2 + ab[1] ** 2;
  const k = [(ap[0] * ab[0] + ap[1] * ab[1]) / L2, cross(ab, ap) / L2]; // P-A = k (B-A)
  const E = add(O, mul(k, sub(C, O))); // the third pivot
  const range = m.sweep, size = abs(sub(A, O)) + abs(ab) + abs(sub(B, C)) + abs(sub(C, O)), tiny = 1e-6 * size;
  const out = [];
  // First: pivots O and E. O-A1 is parallel to A-P, E-C1 to k (B-C).
  const A1 = add(O, ap), C1 = add(E, mul(k, sub(B, C)));
  // Second: pivots C and E. C-B2 is parallel to B-P; E-D2 turns with the original crank.
  const B2 = add(C, sub(P, B)), D2 = add(E, mul([1 - k[0], -k[1]], sub(A, O)));
  const degenerate = (...p) => p.some(([u, v]) => abs(sub(u, v)) < tiny);
  const full = !range;
  const consider = (name, s, c, a, b, sameAngle) => {
    if (degenerate([s, a], [a, b], [b, c], [s, c])) { out.push({ name, degenerate: true }); return; }
    // The shaft s turns with the original crank (sameAngle), or with some other bar.
    const mech = fourBarFromPose(`${m.title}, ${name}`, s, c, a, b, P, null);
    if (sameAngle && range) { const h = (range[1] - range[0]) / 2; mech.sweep = [-h, h]; }
    const r = analyse(mech, 180);
    const driven = sameAngle ? r.ok : full && r.ok;
    out.push({ name, mech, driven, minTrans: r.ok ? r.minTrans : 0 });
  };
  consider('second cognate', E, C, D2, B2, true);
  consider('first cognate', O, E, A1, C1, false);
  return { third: E, list: out };
}
