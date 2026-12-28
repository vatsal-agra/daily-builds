// Meshes from outside: reading OBJ, checking, refining, and cutting where a shape forks.
import { sub, addv, cross, dot, dist } from './shapes.js';
import { topology } from './geodesic.js';

const MAX_FACES = 60000;

export function parseObj(text) {
  const V = [], F = [], ids = new Map(), map = [];
  text.split(/\r?\n/).forEach((line, ln) => {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') {
      const v = p.slice(1, 4).map(Number);
      if (v.length < 3 || v.some(x => !Number.isFinite(x))) throw new Error(`line ${ln + 1}: a vertex needs three numbers`);
      const k = v.map(x => x.toPrecision(7)).join();             // weld seams
      if (!ids.has(k)) { ids.set(k, V.length); V.push(v); }
      map.push(ids.get(k));
    } else if (p[0] === 'f') {
      const f = p.slice(1).map(s => { const i = parseInt(s, 10), q = map[i < 0 ? map.length + i : i - 1]; if (q === undefined) throw new Error(`line ${ln + 1}: face uses vertex ${s}, which does not exist`); return q; });
      for (let i = 1; i + 1 < f.length; i++) if (new Set([f[0], f[i], f[i + 1]]).size === 3) F.push([f[0], f[i], f[i + 1]]);
      if (F.length > MAX_FACES * 2) throw new Error(`more than ${MAX_FACES * 2} triangles; simplify the mesh first`);
    }
  });
  if (!F.length) throw new Error('no faces found; is this an OBJ file?');
  return { V, F };
}

export const meshVolume = ({ V, F }) => F.reduce((s, [a, b, c]) => s + dot(V[a], cross(V[b], V[c])) / 6, 0);

export function components({ V, F }) {
  const p = V.map((_, i) => i), find = i => { while (p[i] !== i) i = p[i] = p[p[i]]; return i; };
  for (const [a, b, c] of F) { p[find(a)] = find(b); p[find(b)] = find(c); }
  const groups = new Map();
  for (const f of F) { const r = find(f[0]); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(f); }
  return [...groups.values()].map(fs => compact(V, fs));
}
function compact(V, fs, extra = {}) {
  const id = new Map(), W = [], out = {};
  for (const k in extra) out[k] = [];
  const F = fs.map(f => f.map(v => { if (!id.has(v)) { id.set(v, W.length); W.push(V[v]); for (const k in extra) out[k].push(extra[k][v]); } return id.get(v); }));
  return { V: W, F, ...out };
}

/** Throws a plain-language reason if the surface cannot be crocheted as one closed piece. */
export function checkClosed(mesh) {
  const { edges } = topology(mesh), n = mesh.V.length;
  let open = 0;
  for (const k of edges.keys()) { const a = Math.floor(k / n), b = k % n; if (!edges.has(b * n + a)) open++; }
  if (open) throw new Error(`the mesh is not closed (${open} open edges); fill its holes first`);
  const chi = n - edges.size / 2 + mesh.F.length;
  if (chi !== 2) throw new Error(`the mesh has ${(2 - chi) / 2} hole${chi === 0 ? '' : 's'} through it, like a ring or a cup handle; cut it into parts without holes`);
}

/** Split long edges until none exceeds `res`. Neighbours split the same edge, so no cracks appear. */
export function refine({ V, F }, res) {
  V = V.slice();
  for (let pass = 0; pass < 12; pass++) {
    const mid = new Map(), out = [];
    const m = (a, b) => {
      if (dist(V[a], V[b]) <= res) return -1;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mid.has(k)) { mid.set(k, V.length); V.push([0, 1, 2].map(i => (V[a][i] + V[b][i]) / 2)); }
      return mid.get(k);
    };
    for (const f of F) {
      const e = [m(f[0], f[1]), m(f[1], f[2]), m(f[2], f[0])], n = e.filter(x => x >= 0).length;
      if (n === 0) out.push(f);
      else if (n === 3) out.push([f[0], e[0], e[2]], [f[1], e[1], e[0]], [f[2], e[2], e[1]], e);
      else if (n === 1) { const i = e.findIndex(x => x >= 0), a = f[i], b = f[(i + 1) % 3], c = f[(i + 2) % 3]; out.push([a, e[i], c], [e[i], b, c]); }
      else { const i = e.indexOf(-1), a = f[i], b = f[(i + 1) % 3], c = f[(i + 2) % 3], x = e[(i + 1) % 3], y = e[(i + 2) % 3]; out.push([x, c, y], [a, b, x], [a, x, y]); }
    }
    if (out.length > MAX_FACES) throw new Error(`this mesh needs more than ${MAX_FACES} triangles at this size; make it smaller or simplify it`);
    const done = !mid.size; F = out;
    if (done) break;
  }
  return { V, F };
}

/** Point-in-solid by counting crossings of a skewed ray. */
export function insideMesh({ V, F }) {
  const d = [0.5773, 0.2113, 0.7887];
  const lo = [0, 1, 2].map(k => V.reduce((m, v) => Math.min(m, v[k]), Infinity)), hi = [0, 1, 2].map(k => V.reduce((m, v) => Math.max(m, v[k]), -Infinity));
  return p => {
    if (p.some((v, k) => v < lo[k] || v > hi[k])) return false;
    let n = 0;
    for (const [a, b, c] of F) {
      const e1 = sub(V[b], V[a]), e2 = sub(V[c], V[a]), q = cross(d, e2), det = dot(e1, q);
      if (Math.abs(det) < 1e-12) continue;
      const s = sub(p, V[a]), u = dot(s, q) / det; if (u < 0 || u > 1) continue;
      const r = cross(s, e1), v = dot(d, r) / det; if (v < 0 || u + v > 1) continue;
      if (dot(e2, r) / det > 0) n++;
    }
    return n % 2 === 1;
  };
}

/**
 * Cut the region of vertices with D > t (one side of a fork) off a mesh and close both wounds.
 * Vertices of the limb's lid are marked buried, so its pattern stops there and is left open; those of
 * the body's lid are marked as a patch, which never counts as a limb of its own.
 */
export function cutLimb(mesh, D, t, region) {
  const V = mesh.V.slice(), bur = mesh.buried ? Array.from(mesh.buried) : V.map(() => 0), patch = mesh.patch ? Array.from(mesh.patch) : V.map(() => 0), body = [], limb = [], mids = new Map();
  const mid = (hi, lo) => {
    const k = `${hi},${lo}`;
    if (!mids.has(k)) { const s = Math.max(0.12, Math.min(0.88, (D[hi] - t) / (D[hi] - D[lo]))); mids.set(k, V.length); V.push(addv(V[hi], sub(V[lo], V[hi]), s)); bur.push(0); patch.push(0); }
    return mids.get(k);
  };
  const rim = new Map(); // limb-side boundary, in face order
  for (const f of mesh.F) {
    const hi = f.map(v => region.has(v)), n = hi[0] + hi[1] + hi[2];
    if (n === 0) { body.push(f); continue; }
    if (n === 3) { limb.push(f); continue; }
    const k = n === 1 ? hi.indexOf(true) : hi.indexOf(false), o = f[k], p = f[(k + 1) % 3], q = f[(k + 2) % 3];
    if (n === 1) { const a = mid(o, p), b = mid(o, q); limb.push([o, a, b]); body.push([a, p, q], [a, q, b]); rim.set(a, b); }
    else { const a = mid(p, o), b = mid(q, o); body.push([o, a, b]); limb.push([a, p, q], [a, q, b]); rim.set(b, a); }
  }
  const lid = (faces, loop, flag) => { // loop is ordered so that the lid faces outwards
    const c = loop.reduce((s, v) => addv(s, V[v], 1 / loop.length), [0, 0, 0]);
    const rad = loop.reduce((s, v) => s + dist(V[v], c), 0) / loop.length, n = Math.max(2, Math.round(rad / 2.5));
    let outer = loop;
    for (let i = 1; i < n; i++) {
      const inner = loop.map(v => { V.push(addv(V[v], sub(c, V[v]), i / n)); bur.push(flag); patch.push(1); return V.length - 1; });
      outer.forEach((a, j) => { const j2 = (j + 1) % loop.length; faces.push([a, outer[j2], inner[j]], [outer[j2], inner[j2], inner[j]]); });
      outer = inner;
    }
    V.push(c); bur.push(flag); patch.push(1); const z = V.length - 1;
    outer.forEach((a, j) => faces.push([a, outer[(j + 1) % outer.length], z]));
  };
  const left = new Map(rim);
  while (left.size) {
    const s = left.keys().next().value, loop = [];
    for (let v = s; left.has(v);) { loop.push(v); const w = left.get(v); left.delete(v); v = w; }
    // each limb face runs a->b along the rim, so its lid must run b->a
    lid(limb, loop.slice().reverse(), 1);
    lid(body, loop, 0);
  }
  return { body: compact(V, body, { buried: bur, patch }), limb: compact(V, limb, { buried: bur, patch }) };
}
