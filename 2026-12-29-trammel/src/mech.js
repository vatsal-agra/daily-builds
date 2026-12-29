// Mechanisms: text description, exact position and velocity analysis.
// Everything here is plane geometry: y points up, angles are in radians
// internally and degrees in the text format, lengths are millimetres.

const TAU = Math.PI * 2, DEG = Math.PI / 180;
const CRANK = 1, DYAD = 2, POINT = 3, GROUND = 0;

export class MechError extends Error {}

// ---------------------------------------------------------------- building

/** A mechanism is a list of nodes, each placed from earlier ones. */
export function newMech(title = 'Untitled') {
  return { title, nodes: [], bodies: [{ name: 'ground', pts: [], ground: true }], trace: [], sweep: null };
}

const near0 = (x) => Math.abs(x) < 1e-9;

export function indexOf(m, name) {
  const i = m.nodes.findIndex((n) => n.name === name);
  if (i < 0) throw new MechError(`unknown point "${name}"`);
  return i;
}

function addNode(m, node) {
  if (m.nodes.some((n) => n.name === node.name)) throw new MechError(`point "${node.name}" is defined twice`);
  m.nodes.push(node);
  return m.nodes.length - 1;
}
const bodyWith = (m, a, b) => m.bodies.find((q) => q.pts.includes(a) && q.pts.includes(b));
const finite = (v, what) => { if (!Number.isFinite(v)) throw new MechError(`${what} must be a number`); return v; };
const positive = (v, what) => { finite(v, what); if (v <= 0) throw new MechError(`${what} must be more than zero`); return v; };

export function addGround(m, name, x, y) {
  finite(x, 'x'); finite(y, 'y');
  const i = addNode(m, { kind: GROUND, name, x, y });
  m.bodies[0].pts.push(i);
  return i;
}
export function addCrank(m, name, on, len, phaseDeg = 0) {
  const c = indexOf(m, on);
  positive(len, 'crank length'); finite(phaseDeg, 'crank angle');
  if (m.nodes[c].kind !== GROUND) throw new MechError(`crank ${name} must turn on a ground point, and ${on} is not one`);
  const other = m.nodes.find((n) => n.kind === CRANK);
  if (other && other.c !== c) throw new MechError('all cranks must share one shaft: there is one motor');
  const i = addNode(m, { kind: CRANK, name, c, len, phase: phaseDeg * DEG });
  if (other) bodyWith(m, c, m.nodes.indexOf(other)).pts.push(i);
  else m.bodies.push({ name: `${on}${name}`, pts: [c, i], crank: true });
  return i;
}
/** Joint held by two bars, one from a and one from b. side is +1 when it lies left of a->b. */
export function addDyad(m, name, a, la, b, lb, side) {
  const ia = indexOf(m, a), ib = indexOf(m, b);
  if (ia === ib) throw new MechError(`joint ${name} needs two different points to hang from`);
  positive(la, 'bar length'); positive(lb, 'bar length');
  const i = addNode(m, { kind: DYAD, name, a: ia, b: ib, la, lb, side });
  const same = bodyWith(m, ia, ib);
  if (same) same.pts.push(i); // third corner of a rigid triangle
  else m.bodies.push({ name: `${a}${name}`, pts: [ia, i] }, { name: `${b}${name}`, pts: [ib, i] });
  return i;
}
/** Extra point on the rigid part holding a and b: u along a->b, v to its left. */
export function addPoint(m, name, a, b, u, v) {
  const ia = indexOf(m, a), ib = indexOf(m, b);
  finite(u, 'distance along'); finite(v, 'distance across');
  if (ia === ib) throw new MechError(`point ${name} needs two different points for its direction`);
  const body = bodyWith(m, ia, ib);
  if (!body) throw new MechError(`${a} and ${b} are not on the same rigid part, so ${name} cannot be fixed to both`);
  const i = addNode(m, { kind: POINT, name, a: ia, b: ib, u, v });
  body.pts.push(i);
  return i;
}

// ------------------------------------------------------------------- text

export function parseMech(text) {
  const m = newMech();
  String(text).split(/\r?\n/).forEach((raw, k) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const w = line.split(/[\s,=]+/).filter(Boolean), cmd = w[0].toLowerCase();
    const need = (n, usage) => { if (w.length < n) throw new MechError(`expected: ${usage}`); };
    const num = (s, what) => { if (s === undefined || s === '' || !Number.isFinite(Number(s))) throw new MechError(`${what}: "${s ?? ''}" is not a number`); return Number(s); };
    const word = (i, v) => { if (w[i]?.toLowerCase() !== v) throw new MechError(`expected "${v}" but found "${w[i] ?? 'end of line'}"`); };
    const ends = (n) => { if (w.length > n) throw new MechError(`unexpected "${w[n]}"`); };
    try {
      if (cmd === 'title') m.title = line.slice(5).trim() || 'Untitled';
      else if (cmd === 'ground') { need(4, 'ground NAME x y'); addGround(m, w[1], num(w[2], 'x'), num(w[3], 'y')); ends(4); }
      else if (cmd === 'crank') {
        need(5, 'crank NAME on GROUND length [at degrees]'); word(2, 'on');
        if (w.length > 5) word(5, 'at');
        addCrank(m, w[1], w[3], num(w[4], 'length'), w.length > 5 ? num(w[6], 'angle') : 0); ends(7);
      } else if (cmd === 'joint') {
        need(8, 'joint NAME on A length and B length left|right'); word(2, 'on'); word(5, 'and');
        const s = w[8]?.toLowerCase();
        if (s !== 'left' && s !== 'right') throw new MechError(`end the line with "left" or "right": the side of ${w[3]}->${w[6]} the joint is on`);
        addDyad(m, w[1], w[3], num(w[4], 'length'), w[6], num(w[7], 'length'), s === 'left' ? 1 : -1); ends(9);
      } else if (cmd === 'point') {
        need(7, 'point NAME on A B along across'); word(2, 'on');
        addPoint(m, w[1], w[3], w[4], num(w[5], 'along'), num(w[6], 'across')); ends(7);
      } else if (cmd === 'trace') { need(2, 'trace NAME...'); for (const n of w.slice(1)) { const i = indexOf(m, n); if (m.nodes[i].kind === GROUND) throw new MechError(`${n} is fixed to the base, so it draws nothing`); if (!m.trace.includes(i)) m.trace.push(i); } }
      else if (cmd === 'sweep') {
        need(3, 'sweep fromDegrees toDegrees'); const a = num(w[1], 'from'), b = num(w[2], 'to'); ends(3);
        if (b <= a || b - a > 360) throw new MechError('sweep must go from a smaller to a larger angle, at most 360 apart');
        m.sweep = [a * DEG, b * DEG];
      } else throw new MechError(`unknown word "${w[0]}"; lines start with title, ground, crank, joint, point, trace or sweep`);
    } catch (e) {
      if (e instanceof MechError) throw new MechError(`line ${k + 1}: ${e.message}`);
      throw e;
    }
  });
  if (!m.nodes.some((n) => n.kind === CRANK)) throw new MechError('there is no crank, so nothing can move');
  if (!m.trace.length) { const i = m.nodes.findLastIndex((n) => n.kind !== GROUND); m.trace.push(i); }
  return m;
}

export function formatMech(m) {
  const f = (x) => String(+x.toFixed(6) + 0), N = (i) => m.nodes[i].name, out = [`title ${m.title}`];
  for (const n of m.nodes) {
    if (n.kind === GROUND) out.push(`ground ${n.name} ${f(n.x)} ${f(n.y)}`);
    else if (n.kind === CRANK) out.push(`crank ${n.name} on ${N(n.c)} ${f(n.len)}` + (near0(n.phase) ? '' : ` at ${f(n.phase / DEG)}`));
    else if (n.kind === DYAD) out.push(`joint ${n.name} on ${N(n.a)} ${f(n.la)} and ${N(n.b)} ${f(n.lb)} ${n.side > 0 ? 'left' : 'right'}`);
    else out.push(`point ${n.name} on ${N(n.a)} ${N(n.b)} ${f(n.u)} ${f(n.v)}`);
  }
  out.push(`trace ${m.trace.map(N).join(' ')}`);
  if (m.sweep) out.push(`sweep ${f(m.sweep[0] / DEG)} ${f(m.sweep[1] / DEG)}`);
  return out.join('\n') + '\n';
}

// ----------------------------------------------------------------- motion

/**
 * Place every node for one crank angle. pos is filled as x0,y0,x1,y1,...
 * Returns the smallest slack of any joint: how far its two bars are from
 * being unable to meet, in mm. Negative means the machine cannot be there.
 */
export function solve(m, phi, pos) {
  let slack = Infinity;
  const nodes = m.nodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind === GROUND) { pos[2 * i] = n.x; pos[2 * i + 1] = n.y; }
    else if (n.kind === CRANK) {
      pos[2 * i] = pos[2 * n.c] + n.len * Math.cos(phi + n.phase);
      pos[2 * i + 1] = pos[2 * n.c + 1] + n.len * Math.sin(phi + n.phase);
    } else {
      const ax = pos[2 * n.a], ay = pos[2 * n.a + 1];
      let ux = pos[2 * n.b] - ax, uy = pos[2 * n.b + 1] - ay;
      const d = Math.hypot(ux, uy);
      if (d === 0) { if (n.kind === DYAD) return -Math.abs(n.la - n.lb) - 1e-9; return -1e-9; }
      ux /= d; uy /= d;
      let u, v;
      if (n.kind === DYAD) {
        const s = Math.min(n.la + n.lb - d, d - Math.abs(n.la - n.lb));
        if (s < slack) slack = s;
        u = (d * d + n.la * n.la - n.lb * n.lb) / (2 * d);
        const h2 = n.la * n.la - u * u;
        v = h2 > 0 ? n.side * Math.sqrt(h2) : 0;
        if (s < -1e-9) return slack;
      } else { u = n.u; v = n.v; }
      pos[2 * i] = ax + u * ux - v * uy;
      pos[2 * i + 1] = ay + u * uy + v * ux;
    }
  }
  return slack;
}

/** Velocities per radian of crank, from the positions of solve(). Exact, not differenced. */
export function velocities(m, pos, vel) {
  m.nodes.forEach((n, i) => {
    const X = (k) => pos[2 * k], Y = (k) => pos[2 * k + 1];
    if (n.kind === GROUND) { vel[2 * i] = 0; vel[2 * i + 1] = 0; }
    else if (n.kind === CRANK) { vel[2 * i] = -(Y(i) - Y(n.c)); vel[2 * i + 1] = X(i) - X(n.c); }
    else if (n.kind === DYAD) {
      const px = X(i) - X(n.a), py = Y(i) - Y(n.a), qx = X(i) - X(n.b), qy = Y(i) - Y(n.b);
      const r = px * vel[2 * n.a] + py * vel[2 * n.a + 1], s = qx * vel[2 * n.b] + qy * vel[2 * n.b + 1];
      const det = px * qy - py * qx;
      vel[2 * i] = (r * qy - s * py) / det; vel[2 * i + 1] = (px * s - qx * r) / det;
    } else { // rigid with a and b
      const dx = X(n.b) - X(n.a), dy = Y(n.b) - Y(n.a), d2 = dx * dx + dy * dy;
      const w = (dx * (vel[2 * n.b + 1] - vel[2 * n.a + 1]) - dy * (vel[2 * n.b] - vel[2 * n.a])) / d2;
      vel[2 * i] = vel[2 * n.a] - w * (Y(i) - Y(n.a)); vel[2 * i + 1] = vel[2 * n.a + 1] + w * (X(i) - X(n.a));
    }
  });
  return vel;
}

/** Transmission angle at a joint: between its two bars, 0..90 degrees. 90 pushes best, 0 jams. */
export function transmission(m, i, pos) {
  const n = m.nodes[i];
  const ax = pos[2 * i] - pos[2 * n.a], ay = pos[2 * i + 1] - pos[2 * n.a + 1];
  const bx = pos[2 * i] - pos[2 * n.b], by = pos[2 * i + 1] - pos[2 * n.b + 1];
  return Math.atan2(Math.abs(ax * by - ay * bx), Math.abs(ax * bx + ay * by)) / DEG;
}
/** Joints that really bend (a joint on a rigid triangle never does). */
export function movingJoints(m) {
  const out = [];
  m.nodes.forEach((n, i) => { if (n.kind === DYAD && !m.bodies.some((b) => b.pts.includes(i) && b.pts.includes(n.a) && b.pts.includes(n.b))) out.push(i); });
  return out;
}

export const angleRange = (m) => m.sweep || [0, TAU];

function minimise(f, a, b) { // golden section on a bracketed dip
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
  for (let k = 0; k < 60 && b - a > 1e-12; k++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
  }
  return fc < fd ? [c, fc] : [d, fd];
}

/** Full motion report: samples, whether it jams, worst angles, curve per traced point. */
export function analyse(m, steps = 360) {
  const [a0, a1] = angleRange(m), closed = !m.sweep || a1 - a0 > TAU - 1e-9;
  const n = m.nodes.length, count = closed ? steps : steps + 1;
  const phi = [], poses = [], slack = [];
  for (let k = 0; k < count; k++) {
    const p = new Float64Array(2 * n), t = a0 + (a1 - a0) * k / steps;
    phi.push(t); slack.push(solve(m, t, p)); poses.push(p);
  }
  const scratch = new Float64Array(2 * n), at = (t) => solve(m, t, scratch), h = (a1 - a0) / steps;
  // Samples can straddle a jam, so chase every dip in the slack to its bottom.
  let worst = { slack: Infinity, phi: a0 };
  for (let k = 0; k < count; k++) {
    const l = closed ? slack[(k + count - 1) % count] : slack[k - 1] ?? Infinity, r = closed ? slack[(k + 1) % count] : slack[k + 1] ?? Infinity;
    if (slack[k] < worst.slack) worst = { slack: slack[k], phi: phi[k] };
    if (slack[k] <= l && slack[k] <= r && slack[k] > -1e-9) {
      const lo = closed ? phi[k] - h : Math.max(a0, phi[k] - h), hi = closed ? phi[k] + h : Math.min(a1, phi[k] + h);
      const [t, s] = minimise(at, lo, hi);
      if (s < worst.slack) worst = { slack: s, phi: t };
    }
  }
  const joints = movingJoints(m);
  const runs = joints.length === 0 || worst.slack > 1e-7;
  if (!runs) return { ok: false, closed, phi, poses, slack, worst, jams: jamRanges(at, phi, slack, closed, h), range: [a0, a1] };
  // Worst transmission angle of each joint, refined the same way.
  const trans = joints.map((j) => {
    const f = (t) => { solve(m, t, scratch); return transmission(m, j, scratch); };
    let best = [a0, Infinity];
    const v = poses.map((p) => transmission(m, j, p));
    v.forEach((x, k) => {
      const l = closed ? v[(k + count - 1) % count] : v[k - 1] ?? Infinity, r = closed ? v[(k + 1) % count] : v[k + 1] ?? Infinity;
      if (x <= l && x <= r && x < best[1] + 2) {
        const c = minimise(f, closed ? phi[k] - h : Math.max(a0, phi[k] - h), closed ? phi[k] + h : Math.min(a1, phi[k] + h));
        if (c[1] < best[1]) best = c; if (x < best[1]) best = [phi[k], x];
      }
    });
    return { joint: m.nodes[j].name, angle: best[1], phi: best[0] };
  });
  const curves = m.trace.map((i) => poses.map((p) => [p[2 * i], p[2 * i + 1]]));
  return { ok: true, closed, phi, poses, slack, worst, trans, minTrans: Math.min(90, ...trans.map((t) => t.angle)), curves, range: [a0, a1] };
}

/** Crank intervals (degrees) where the bars cannot meet, ends found by bisection. */
function jamRanges(at, phi, slack, closed, h) {
  const bad = slack.map((s) => s < -1e-9), n = bad.length, out = [];
  if (bad.every(Boolean)) return [[phi[0] / DEG, (closed ? phi[0] + TAU : phi[n - 1]) / DEG]];
  const edge = (good, evil) => { for (let k = 0; k < 50; k++) { const mid = (good + evil) / 2; if (at(mid) < 0) evil = mid; else good = mid; } return good / DEG; };
  for (let k = 0; k < n; k++) {
    const prev = closed ? bad[(k + n - 1) % n] : k > 0 && bad[k - 1];
    if (!bad[k] || prev) continue;
    const from = !closed && k === 0 ? phi[0] / DEG : edge(phi[k] - h, phi[k]);
    let e = k; while (bad[closed ? (e + 1) % n : e + 1]) e++;
    const last = phi[0] + e * h;
    out.push([from, !closed && e >= n - 1 ? phi[n - 1] / DEG : edge(last + h, last)]);
  }
  return out;
}

/** Same machine, resized / moved. */
export function transformMech(m, scale, rot = 0, dx = 0, dy = 0) {
  const c = Math.cos(rot) * scale, s = Math.sin(rot) * scale;
  return {
    ...m, trace: [...m.trace], sweep: m.sweep && [m.sweep[0], m.sweep[1]], bodies: m.bodies.map((b) => ({ ...b, pts: [...b.pts] })),
    nodes: m.nodes.map((n) => {
      if (n.kind === GROUND) return { ...n, x: c * n.x - s * n.y + dx, y: s * n.x + c * n.y + dy };
      if (n.kind === CRANK) return { ...n, len: n.len * scale, phase: n.phase + rot };
      if (n.kind === DYAD) return { ...n, la: n.la * scale, lb: n.lb * scale };
      return { ...n, u: n.u * scale, v: n.v * scale };
    }),
  };
}

export const KIND = { GROUND, CRANK, DYAD, POINT };
