// Workshop: turn a linkage into flat parts that can be cut, bolted and turned
// without hitting each other.
//
// Construction: every rigid body is one flat plate in one layer. Joints are
// bolts. A bolt occupies its own layers plus one more on each side for its
// head and nut. Layer 0 is the base plate, with fixed bolts countersunk below.
import { solve, analyse, transformMech, angleRange, KIND, MechError } from './mech.js';

export const DEFAULTS = { thickness: 3, bolt: 3, half: 6, head: 3.4, clearance: 0.6, pen: 8, maxLayers: 12 };

export function options(o = {}) {
  const r = { ...DEFAULTS, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) };
  for (const k of Object.keys(DEFAULTS)) if (!(Number.isFinite(r[k]) && r[k] > 0)) throw new MechError(`${k} must be a positive number`);
  if (o.head === undefined) r.head = Math.max(DEFAULTS.head, 1.13 * r.bolt); // nut corners stick out to 1.07 bolt diameters
  if (o.half === undefined) r.half = Math.max(DEFAULTS.half, r.bolt + 3, r.pen / 2 + 2);
  if (r.half <= r.pen / 2 + 1) throw new MechError('bars this narrow leave less than 1 mm of material beside the pen');
  if (r.thickness < 0.8 * r.bolt) throw new MechError(`an M${r.bolt} nut is about ${(0.8 * r.bolt).toFixed(1)} mm high and must fit inside one ${r.thickness} mm layer; use thicker sheet or a smaller bolt`);
  if (r.half <= r.bolt / 2 + 1) throw new MechError('bars this narrow leave less than 1 mm of material beside the bolt');
  if (r.head < 1.07 * r.bolt) throw new MechError(`head is a radius; an M${r.bolt} nut needs at least ${(1.07 * r.bolt).toFixed(1)} mm`);
  return r;
}

// ------------------------------------------------------------ geometry
/** Indices of the convex hull corners, anticlockwise. Collinear points dropped. */
export function hullOrder(p) {
  const id = p.map((_, i) => i).sort((a, b) => p[a][0] - p[b][0] || p[a][1] - p[b][1]);
  const size = Math.hypot(p[id[id.length - 1]][0] - p[id[0]][0], p[id[id.length - 1]][1] - p[id[0]][1]) || 1, eps = 1e-9 * size * size;
  const turn = (a, b, c) => (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0]);
  const half = (l) => { const s = []; for (const i of l) { while (s.length > 1 && turn(s[s.length - 2], s[s.length - 1], i) <= eps) s.pop(); s.push(i); } s.pop(); return s; };
  if (id.length < 3) return id;
  return [...half(id), ...half([...id].reverse())];
}
function segSeg(ax, ay, bx, by, cx, cy, dx, dy) {
  const cr = (ux, uy, vx, vy) => ux * vy - uy * vx;
  const d1 = cr(bx - ax, by - ay, cx - ax, cy - ay), d2 = cr(bx - ax, by - ay, dx - ax, dy - ay), d3 = cr(dx - cx, dy - cy, ax - cx, ay - cy), d4 = cr(dx - cx, dy - cy, bx - cx, by - cy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(ptSeg(ax, ay, cx, cy, dx, dy), ptSeg(bx, by, cx, cy, dx, dy), ptSeg(cx, cy, ax, ay, bx, by), ptSeg(dx, dy, ax, ay, bx, by));
}
function ptSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const inside = (x, y, pos, h) => { // convex, either winding
  if (h.length < 3) return false; let s = 0;
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length], c = (pos[2 * b] - pos[2 * a]) * (y - pos[2 * a + 1]) - (pos[2 * b + 1] - pos[2 * a + 1]) * (x - pos[2 * a]); if (c !== 0) { if (s && (c > 0) !== (s > 0)) return false; s = c; } }
  return true;
};
/** Distance between the skeletons (convex hulls of pin centres) of two shapes in one pose. */
export function skeletonGap(pos, H, G) {
  if (inside(pos[2 * H[0]], pos[2 * H[0] + 1], pos, G) || inside(pos[2 * G[0]], pos[2 * G[0] + 1], pos, H)) return 0;
  let best = Infinity; const eh = H.length > 2 ? H.length : 1, eg = G.length > 2 ? G.length : 1;
  for (let i = 0; i < eh; i++) for (let j = 0; j < eg; j++) {
    const a = H[i], b = H[(i + 1) % H.length], c = G[j], d = G[(j + 1) % G.length];
    const q = segSeg(pos[2 * a], pos[2 * a + 1], pos[2 * b], pos[2 * b + 1], pos[2 * c], pos[2 * c + 1], pos[2 * d], pos[2 * d + 1]); if (q < best) best = q;
  }
  return best;
}

// ----------------------------------------------------------- collisions

/** Does a pair ever come closer than `need`? Samples, and subdivides wherever motion between samples could hide a touch. */
function everCloser(ctx, H, G, need) {
  const { poses, speed, count, step, closed, m, tmp, phi } = ctx;
  const vmax = (S, k) => { let v = 0; for (const i of S) for (const q of [k - 1, k, k + 1]) { const r = closed ? (q + count) % count : Math.max(0, Math.min(count - 1, q)); v = Math.max(v, speed[r][i]); } return 1.25 * v; };
  for (let k = 0; k < count; k++) {
    const d = skeletonGap(poses[k], H, G); if (d < need) return true;
    const v = vmax(H, k) + vmax(G, k); if (d - v * step / 2 >= need) continue;
    const deeper = (a, w, depth) => { // centre a, half width w
      solve(m, a, tmp); const g = skeletonGap(tmp, H, G); if (g < need) return true; if (g - v * w >= need) return false;
      if (depth === 0) return true; // too close to call: count it as a hit
      return deeper(a - w / 2, w / 2, depth - 1) || deeper(a + w / 2, w / 2, depth - 1);
    };
    if (deeper(phi[k], step / 2, 9)) return true;
  }
  return false;
}

/** All the facts the stacking puzzle needs. */
export function conflicts(m, o) {
  const a = analyse(m, 360); if (!a.ok) throw new MechError('this linkage jams, so it cannot be built');
  const n = m.nodes.length, ctx = { m, poses: a.poses, phi: a.phi, count: a.poses.length, step: a.phi[1] - a.phi[0], closed: a.closed, tmp: new Float64Array(2 * n) };
  ctx.speed = a.poses.map((p, k) => { const q = k + 1 < ctx.count ? a.poses[k + 1] : a.closed ? a.poses[0] : a.poses[k - 1]; return Float64Array.from({ length: n }, (_, i) => Math.hypot(q[2 * i] - p[2 * i], q[2 * i + 1] - p[2 * i + 1]) / ctx.step); });
  const ref = m.nodes.map((_, i) => [a.poses[0][2 * i], a.poses[0][2 * i + 1]]);
  const bodies = m.bodies.map((b, i) => ({ id: i, name: b.name, ground: !!b.ground, crank: !!b.crank, pts: b.pts, hull: hullOrder(b.pts.map((q) => ref[q])).map((k) => b.pts[k]) }));
  const moving = bodies.filter((b) => !b.ground);
  // A bolt wherever two bodies meet (ground counts); traced points carry a pen tube,
  // which doubles as the bolt when the traced point is also a joint.
  const bolts = [];
  m.nodes.forEach((nd, i) => {
    const on = moving.filter((b) => b.pts.includes(i)).map((b) => b.id), fixed = bodies[0].pts.includes(i), pen = m.trace.includes(i) && !fixed;
    if ((fixed && on.length) || on.length > 1 || pen) bolts.push({ node: i, name: nd.name, on, fixed, pen, r: pen ? Math.max(o.head, o.pen / 2 + 1.5) : o.head });
  });
  const need = 2 * o.half + o.clearance, bb = new Map(), key = (i, j) => i < j ? i * 64 + j : j * 64 + i;
  for (let i = 0; i < moving.length; i++) for (let j = i + 1; j < moving.length; j++) {
    const A = moving[i], B = moving[j]; bb.set(key(A.id, B.id), A.pts.some((p) => B.pts.includes(p)) || everCloser(ctx, A.hull, B.hull, need));
  }
  const pb = bolts.map((p) => moving.map((b) => (b.pts.includes(p.node) ? false : everCloser(ctx, [p.node], b.hull, p.r + o.half + o.clearance))));
  const pp = bolts.map((p, i) => bolts.map((q, j) => (i === j ? false : everCloser(ctx, [p.node], [q.node], p.r + q.r + o.clearance))));
  // Holes on one plate that nobody can drill, whatever the layers.
  const tight = []; for (const b of bodies) for (let i = 0; i < b.pts.length; i++) for (let j = i + 1; j < b.pts.length; j++) { const p = b.pts[i], q = b.pts[j], d = Math.hypot(ref[p][0] - ref[q][0], ref[p][1] - ref[q][1]); const bp = bolts.find((t) => t.node === p), bq = bolts.find((t) => t.node === q); if (bp && bq && d < (bp.pen ? o.pen : o.bolt) / 2 + (bq.pen ? o.pen : o.bolt) / 2 + 2) tight.push([p, q, d]); }
  return { a, ref, bodies, moving, bolts, bb: (i, j) => bb.get(key(i, j)), pb, pp, tight };
}

/** Assign layers by depth-first search, fewest layers first. */
export function stack(c, o) {
  const { moving, bolts } = c, n = moving.length, slot = new Map(moving.map((b, i) => [b.id, i])), layer = new Int32Array(n);
  // Branch on well-connected bodies first.
  const deg = moving.map((b) => moving.reduce((s, q) => s + (q !== b && c.bb(b.id, q.id) ? 1 : 0), 0) + (b.crank ? 100 : 0)), order = moving.map((_, i) => i).sort((p, q) => deg[q] - deg[p]);
  // Span of a bolt given the layers known so far; final spans only grow, so pruning is safe.
  const span = (p, L) => { let lo = Infinity, hi = -Infinity; for (const id of p.on) { const l = layer[slot.get(id)]; if (l) { lo = Math.min(lo, l); hi = Math.max(hi, l); } } if (hi < 0) return null; return [p.fixed ? 0 : lo - 1, p.pen ? L + 1 : hi + 1]; };
  let work = 0; const LIMIT = 400000;
  const ok = (L) => {
    const s = bolts.map((p) => span(p, L));
    for (let i = 0; i < bolts.length; i++) {
      if (!s[i]) continue; if (!bolts[i].fixed && s[i][0] < 1) return false;
      for (let b = 0; b < n; b++) if (layer[b] && c.pb[i][b] && layer[b] >= s[i][0] && layer[b] <= s[i][1]) return false;
      for (let j = i + 1; j < bolts.length; j++) if (s[j] && c.pp[i][j] && s[i][0] <= s[j][1] && s[j][0] <= s[i][1]) return false;
    }
    return true;
  };
  const go = (k, L) => {
    if (k === n) return true; const b = order[k];
    for (let l = 1; l <= L; l++) {
      if (++work > LIMIT) return false;
      let clash = false; for (let q = 0; q < n && !clash; q++) if (layer[q] === l && c.bb(moving[b].id, moving[q].id)) clash = true; if (clash) continue;
      layer[b] = l; if (ok(L) && go(k + 1, L)) return true; layer[b] = 0;
    }
    return false;
  };
  for (let L = 1; L <= o.maxLayers; L++) { layer.fill(0); work = 0; if (go(0, L)) return { layers: L, layer: new Map(moving.map((b, i) => [b.id, layer[i]])), spans: bolts.map((p) => span(p, L)) }; }
  return null;
}

/** Plan one size. Returns null when no stacking works. */
export function planAt(m, opts = {}) {
  const o = options(opts), c = conflicts(m, o); if (c.tight.length) return null;
  const s = stack(c, o); if (!s) return null;
  return { mech: m, opts: o, ref: c.ref, analysis: c.a, layers: s.layers,
    bodies: c.bodies.map((b) => ({ ...b, layer: b.ground ? 0 : s.layer.get(b.id) })),
    bolts: c.bolts.map((b, i) => ({ ...b, from: s.spans[i][0], to: s.spans[i][1] })) };
}

/** Plan at the size asked for, or else find the smallest enlargement that works. */
export function plan(m, opts = {}, maxScale = 6) {
  const direct = planAt(m, opts); if (direct) return { ...direct, scale: 1 };
  let lo = 1, hi = null, best = null;
  for (let s = 1.2; s <= maxScale * 1.0001; s *= 1.2) { best = planAt(transformMech(m, s), opts); if (best) { hi = s; break; } lo = s; }
  if (!best) return null;
  for (let k = 0; k < 5; k++) { const mid = (lo + hi) / 2, p = planAt(transformMech(m, mid), opts); if (p) { hi = mid; best = p; } else lo = mid; }
  return { ...best, scale: hi };
}

// --------------------------------------------------------------- parts

/** Outline of a plate: the hull of its pins grown by r. Lines and arcs, anticlockwise. */
export function outline(p, r) {
  const h = hullOrder(p).map((i) => p[i]);
  if (h.length === 1) return [{ circle: true, c: h[0], r }];
  const seg = [];
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], c = h[(i + 2) % h.length], n = (u, v) => { const l = Math.hypot(v[0] - u[0], v[1] - u[1]); return [(v[1] - u[1]) / l, -(v[0] - u[0]) / l]; };
    const n1 = n(a, b), n2 = n(b, c), at = (q, m) => [q[0] + r * m[0], q[1] + r * m[1]];
    seg.push({ from: at(a, n1), to: at(b, n1) }, { arc: true, c: b, r, from: at(b, n1), to: at(b, n2) });
  }
  return seg;
}

/** Flat parts in their own frames, longest side along x, plus spacers. */
export function parts(pl) {
  const { ref, opts: o } = pl, list = [];
  for (const b of pl.bodies) {
    const used = b.pts.filter((i) => !b.ground || pl.bolts.some((t) => t.node === i)); if (!used.length) continue;
    let p = used.map((i) => ref[i]), A = p[0], B = p[1] ?? [A[0] + 1, A[1]], far = 0;
    for (const u of p) for (const v of p) { const d = Math.hypot(u[0] - v[0], u[1] - v[1]); if (d > far + 1e-9) { far = d; A = u; B = v; } }
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, c = (B[0] - A[0]) / L, s = (B[1] - A[1]) / L;
    p = p.map(([x, y]) => [(x - A[0]) * c + (y - A[1]) * s, -(x - A[0]) * s + (y - A[1]) * c]);
    const r = b.ground ? o.half * 2 : o.half;
    list.push({ name: b.ground ? 'Base' : `Bar ${b.name}`, layer: b.layer, body: b.id, out: outline(p, r), r,
      holes: used.map((i, k) => { const t = pl.bolts.find((q) => q.node === i); return { node: pl.mech.nodes[i].name, at: p[k], d: t ? (t.pen ? o.pen : o.bolt) : 0 }; }).filter((h) => h.d) });
  }
  // Discs that fill a bolt's empty layers between its plates.
  let discs = 0; const where = [], sizes = [];
  for (const t of pl.bolts) { const on = pl.bodies.filter((b) => b.pts.includes(t.node) && (b.ground || t.on.includes(b.id))).map((b) => b.layer), lo = Math.min(...on), hi = Math.max(...on); let k = 0; for (let l = lo + 1; l < hi; l++) if (!on.includes(l)) k++; if (k) { discs += k; where.push({ bolt: t.name, count: k }); for (let i = 0; i < k; i++) sizes.push(t.pen ? [t.r, o.pen] : [o.head, o.bolt]); } }
  for (const [r, d] of sizes) list.push({ name: 'Spacer', spacer: true, layer: null, out: outline([[0, 0]], r), r, holes: [{ node: '', at: [0, 0], d }] });
  return { list, spacers: where, discs };
}

const extent = (q) => { const xs = [], ys = []; for (const s of q.out) if (s.c) { xs.push(s.c[0] - q.r, s.c[0] + q.r); ys.push(s.c[1] - q.r, s.c[1] + q.r); } return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
/** Lay parts out in rows. Returns placed parts and sheet size. */
export function nest(list, gap = 4) {
  const items = list.map((p) => { const e = extent(p); return { p, e, w: e[2] - e[0], h: e[3] - e[1] }; }).sort((a, b) => b.h - a.h || b.w - a.w);
  const area = items.reduce((s, i) => s + (i.w + gap) * (i.h + gap), 0), width = Math.max(...items.map((i) => i.w), Math.sqrt(area) * 1.3) + 2 * gap;
  let x = gap, y = gap, row = 0; const placed = [];
  for (const i of items) { if (x + i.w + gap > width + 1e-9) { x = gap; y += row + gap; row = 0; } placed.push({ ...i.p, dx: x - i.e[0], dy: y - i.e[1] }); x += i.w + gap; row = Math.max(row, i.h); }
  return { placed, width, height: y + row + gap };
}

const F = (v) => String(+v.toFixed(3) + 0), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Cut sheet, real millimetres. Red lines cut, blue lettering engraves. */
export function cutSvg(pl) {
  const { placed, width, height } = nest(parts(pl).list), Y = (y) => height - y, body = [];
  for (const q of placed) {
    const P = ([x, y]) => `${F(x + q.dx)} ${F(Y(y + q.dy))}`; let d = '';
    if (q.out[0].circle) d = `M${P([q.r, 0])}A${F(q.r)} ${F(q.r)} 0 1 0 ${P([-q.r, 0])}A${F(q.r)} ${F(q.r)} 0 1 0 ${P([q.r, 0])}Z`;
    else { d = `M${P(q.out[0].from)}`; for (const s of q.out) d += s.arc ? `A${F(s.r)} ${F(s.r)} 0 0 0 ${P(s.to)}` : `L${P(s.to)}`; d += 'Z'; }
    body.push(`<g data-part="${esc(q.name)}" data-layer="${q.layer ?? ''}">`, `<path d="${d}"/>`);
    for (const h of q.holes) body.push(`<circle data-pin="${esc(h.node)}" cx="${F(h.at[0] + q.dx)}" cy="${F(Y(h.at[1] + q.dy))}" r="${F(h.d / 2)}"/>`);
    if (!q.spacer && q.holes.length > 1) { const [u, v] = q.holes, x = (u.at[0] + v.at[0]) / 2 + q.dx, y = (u.at[1] + v.at[1]) / 2 + q.dy; body.push(`<text x="${F(x)}" y="${F(Y(y) + 1.2)}">${esc(q.name.replace('Bar ', ''))}${q.layer ? ' · ' + q.layer : ''}</text>`); }
    body.push('</g>');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="cut" width="${F(width)}mm" height="${F(height)}mm" viewBox="0 0 ${F(width)} ${F(height)}">\n<title>${esc(pl.mech.title)}: cut sheet</title>\n<style>.cut path,.cut circle{fill:none;stroke:#f00;stroke-width:.1}.cut text{fill:#00f;font:3.4px sans-serif;text-anchor:middle}</style>\n${body.join('\n')}\n</svg>\n`;
}
/** The same sheet as DXF (R12: lines, arcs, circles). */
export function cutDxf(pl) {
  const { placed } = nest(parts(pl).list), e = [], D = 180 / Math.PI, g = (...a) => { for (let i = 0; i < a.length; i += 2) e.push(a[i], a[i + 1]); };
  for (const q of placed) {
    const X = (p) => F(p[0] + q.dx), Y = (p) => F(p[1] + q.dy);
    for (const s of q.out) {
      if (s.circle) g(0, 'CIRCLE', 8, 'CUT', 10, X(s.c), 20, Y(s.c), 40, F(s.r));
      else if (s.arc) g(0, 'ARC', 8, 'CUT', 10, X(s.c), 20, Y(s.c), 40, F(s.r), 50, F(Math.atan2(s.from[1] - s.c[1], s.from[0] - s.c[0]) * D), 51, F(Math.atan2(s.to[1] - s.c[1], s.to[0] - s.c[0]) * D));
      else g(0, 'LINE', 8, 'CUT', 10, X(s.from), 20, Y(s.from), 11, X(s.to), 21, Y(s.to));
    }
    for (const h of q.holes) g(0, 'CIRCLE', 8, 'CUT', 10, X(h.at), 20, Y(h.at), 40, F(h.d / 2));
  }
  return ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...e, '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
}

/** Parts list and assembly order as Markdown. */
export function instructions(pl) {
  const { opts: o, bolts, mech } = pl, { list, spacers, discs } = parts(pl), shaft = mech.nodes.find((n) => n.kind === KIND.CRANK).c, out = [];
  const plates = list.filter((p) => !p.spacer), long = (p) => Math.max(0, ...p.holes.flatMap((a) => p.holes.map((b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]))));
  const name = (id) => pl.bodies[id].name, [r0, r1] = angleRange(mech);
  out.push(`# ${mech.title}`, '', `${plates.length} plates from ${o.thickness} mm sheet, ${pl.layers} moving layers above the base.`, '', '## Parts', '', '| part | layer | longest hole spacing | holes |', '|---|---|---|---|');
  for (const p of [...plates].sort((a, b) => a.layer - b.layer)) out.push(`| ${p.name} | ${p.layer} | ${long(p).toFixed(2)} mm | ${p.holes.map((h) => `${h.node} ${h.d} mm`).join(', ')} |`);
  for (const d of new Set([o.bolt, o.pen])) { const c = list.filter((p) => p.spacer && p.holes[0].d === d).length; if (c) out.push(`| Spacer x ${c} | | | ${d} mm |`); }
  out.push('', '## Bolts', '', `| at | joins | M${o.bolt} length under head |`, '|---|---|---|');
  const what = (t) => [t.fixed ? 'base' : null, ...t.on.map(name)].filter(Boolean).join(', ');
  for (const t of bolts) if (!t.pen) { const top = Math.max(...t.on.map((i) => pl.bodies[i].layer)), low = t.fixed ? 0 : t.from + 1; out.push(`| ${t.name}${t.node === shaft ? ' (drive shaft, fixed to the crank)' : ''} | ${what(t)} | at least ${((top - low + 2) * o.thickness).toFixed(0)} mm |`); }
  for (const t of bolts) if (t.pen) out.push(`| ${t.name}: pen, ${o.pen} mm, pointing up${t.on.length > 1 ? ' and acting as the bolt' : ''} | ${what(t)} | |`);
  out.push('', '## Assembly, bottom to top', '', `1. Base plate. Push the fixed bolts up from below: ${bolts.filter((t) => t.fixed).map((t) => t.name).join(', ')}.`); let k = 2;
  for (let l = 1; l <= pl.layers; l++) {
    const on = pl.bodies.filter((b) => b.layer === l).map((b) => b.name), pads = [];
    for (const t of bolts) { const ls = t.on.map((i) => pl.bodies[i].layer), lo = t.fixed ? 0 : Math.min(...ls), hi = Math.max(...ls); if (l > lo && l < hi && !ls.includes(l)) pads.push(t.name); }
    const collars = bolts.filter((t) => t.pen && t.from === l).map((t) => t.name), heads = bolts.filter((t) => !t.fixed && !t.pen && t.from === l).map((t) => t.name), nuts = bolts.filter((t) => !t.pen && t.to === l).map((t) => t.name);
    out.push(`${k++}. Layer ${l}: ${[on.length && `bar ${on.join(', ')}`, pads.length && `spacer on ${pads.join(', ')}`, heads.length && `bolt head for ${heads.join(', ')}`, collars.length && `collar for pen ${collars.join(', ')}`, nuts.length && `nut on ${nuts.join(', ')}`].filter(Boolean).join('; ') || 'empty'}.`);
  }
  const last = bolts.filter((t) => !t.pen && t.to === pl.layers + 1).map((t) => t.name); if (last.length) out.push(`${k}. On top: nut on ${last.join(', ')}.`);
  out.push('', mech.sweep ? `Rock the crank between ${(r0 * 180 / Math.PI).toFixed(1)} and ${(r1 * 180 / Math.PI).toFixed(1)} degrees. Going further may jam it.` : 'The crank turns all the way round.', 'Leave each nut loose enough to turn, and lock it with a second nut or thread glue.', '');
  return out.join('\n');
}
