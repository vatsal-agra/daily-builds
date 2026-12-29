// Put a leg linkage on a body and see how it walks.
// Slow walking on flat ground: at each instant the machine rests on the two
// feet either side of its centre of mass, and turns with the ground.
import { solve, analyse, MechError, KIND } from './mech.js';

const TAU = Math.PI * 2;

/** One leg per phase, plus a mirror-image leg on the other side of the shaft unless mirror is false. */
export function legSet(pairs = 3, mirror = true) {
  if (!(Number.isInteger(pairs) && pairs >= 1 && pairs <= 12)) throw new MechError('the number of leg pairs must be a whole number from 1 to 12');
  const legs = []; for (let i = 0; i < pairs; i++) { legs.push({ phase: TAU * i / pairs, mirror: false }); if (mirror) legs.push({ phase: TAU * i / pairs, mirror: true }); }
  return legs;
}

/** Pose of every node of one leg, relative to the shaft, for body crank angle phi. */
export function legPose(m, leg, phi, out) {
  const k = m.nodes.find((n) => n.kind === KIND.CRANK), O = m.nodes[k.c];
  solve(m, leg.mirror ? Math.PI - phi - leg.phase - 2 * k.phase : phi + leg.phase, out);
  for (let i = 0; i < m.nodes.length; i++) { const x = out[2 * i] - O.x; out[2 * i] = leg.mirror ? -x : x; out[2 * i + 1] -= O.y; }
  return out;
}

/** The pair of feet that hold the body up, or null if it would tip over. */
function stance(feet, com) {
  let best = null;
  for (let i = 0; i < feet.length; i++) for (let j = 0; j < feet.length; j++) {
    const a = feet[i], b = feet[j]; if (b[0] - a[0] <= 1e-9) continue;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L;
    const t = ((com[0] - a[0]) * dx + (com[1] - a[1]) * dy) / L; if (t < 0 || t > 1) continue;
    if (feet.some((p) => dx * (p[1] - a[1]) - dy * (p[0] - a[0]) < -1e-7 * L)) continue; // somebody pokes below this line
    const height = dx * (com[1] - a[1]) - dy * (com[0] - a[0]); if (height <= 0) continue;
    if (!best || Math.abs(dy) < Math.abs(best.dy)) best = { i, j, t, L, dx, dy, height };
  }
  return best;
}

export function walk(m, { pairs = 3, mirror = true, com = [0, 0], steps = 360 } = {}) {
  if (m.sweep) throw new MechError('a walking leg needs a crank that turns all the way round');
  const a = analyse(m, 180); if (!a.ok) throw new MechError('this leg jams before the crank gets round');
  const legs = legSet(pairs, mirror), foot = m.trace[0], tmp = new Float64Array(2 * m.nodes.length);
  const frames = [], feetAt = (phi) => legs.map((l) => { legPose(m, l, phi, tmp); return [tmp[2 * foot], tmp[2 * foot + 1]]; });
  let x = 0, slip = 0, travel = 0, fallen = 0; let prev = null;
  for (let k = 0; k <= steps; k++) {
    const phi = TAU * k / steps, feet = feetAt(phi), s = stance(feet, com);
    if (s && prev?.s) {
      // Feet that stood on the ground last instant stay put; the body moves instead.
      const along = (p, q) => (p[0] - com[0]) * q.dx + (p[1] - com[1]) * q.dy, d = (i) => along(feet[i], s) - along(prev.feet[i], prev.s);
      const p = prev.s, kept = [p.i, p.j].filter((i) => i === s.i || i === s.j); let move;
      if (kept.length === 1) move = -d(kept[0]); // weight passes from one pair to the next: the shared foot is the pivot
      else { const di = d(p.i), dj = d(p.j); move = -((1 - p.t) * di + p.t * dj); slip += Math.abs(di - dj) / 2; }
      x += move; travel += Math.abs(move);
    }
    if (!s && k < steps) fallen++;
    frames.push({ phi, x, feet, stance: s }); prev = { feet, s };
  }
  const ok = frames.filter((f) => f.stance); if (!ok.length) return { stands: 0, frames, legs };
  const H = ok.map((f) => f.stance.height), P = ok.map((f) => Math.atan2(f.stance.dy, f.stance.dx) * 180 / Math.PI), range = (v) => Math.max(...v) - Math.min(...v);
  const lift = Math.max(...ok.flatMap((f) => f.feet.map((q) => f.stance.dx * (q[1] - f.feet[f.stance.i][1]) - f.stance.dy * (q[0] - f.feet[f.stance.i][0]))));
  return { stands: 1 - fallen / steps, stride: x, bob: range(H), rock: range(P), slip: travel ? slip / travel : 0, lift, height: H.reduce((s, v) => s + v, 0) / H.length,
    margin: Math.min(...ok.map((f) => Math.min(f.stance.t, 1 - f.stance.t) * f.stance.L)), frames, legs };
}
