import { parseMech, analyse, transformMech } from '../src/mech.js';
import { rng } from '../src/synth.js';
export { rng };
/** Random linkage that turns: a four-bar with 0-3 extra pairs hung on it. */
export function randomMech(R, extra = 0) {
  for (;;) {
    const n = (lo, hi) => (lo + (hi - lo) * R()).toFixed(3), side = () => (R() < 0.5 ? 'left' : 'right');
    const L = ['ground O 0 0', `ground C ${n(60, 160)} ${n(-40, 40)}`, `crank A on O ${n(14, 45)}`, `joint B on A ${n(50, 180)} and C ${n(50, 180)} ${side()}`, `point P on A B ${n(-60, 200)} ${n(-90, 90)}`];
    let last = 'P';
    for (let i = 0; i < extra; i++) { L.push(`ground G${i} ${n(-150, 250)} ${n(-150, 150)}`, `joint J${i} on ${last} ${n(40, 200)} and G${i} ${n(40, 200)} ${side()}`, `point Q${i} on ${last} J${i} ${n(-40, 150)} ${n(-60, 60)}`); last = `Q${i}`; }
    const m = parseMech(L.join('\n') + `\ntrace ${last}`), a = analyse(m, 120); if (a.ok && a.minTrans > 12) return m;
  }
}
export { transformMech };
/** Read a cut sheet back: plates as polygons (arcs flattened) with named holes. Knows nothing of the exporter. */
export function readCut(svg) {
  const H = Number(svg.match(/viewBox="0 0 \S+ (\S+)"/)[1]);
  return [...svg.matchAll(/<g data-part="([^"]*)" data-layer="([^"]*)">([\s\S]*?)<\/g>/g)].map(([, name, layer, inner]) => {
    const t = inner.match(/ d="([^"]*)"/)[1].match(/[MLAZ]|-?[\d.]+/g), poly = []; let i = 0, x = 0, y = 0;
    while (i < t.length) {
      const c = t[i++]; if (c === 'M' || c === 'L') { x = +t[i++]; y = +t[i++]; poly.push([x, H - y]); }
      else if (c === 'A') {
        const r = +t[i]; const large = +t[i + 3], sw = +t[i + 4], ex = +t[i + 5], ey = +t[i + 6]; i += 7;
        const dx = ex - x, dy = ey - y, q = Math.hypot(dx, dy), h = Math.sqrt(Math.max(0, r * r - q * q / 4)) * (large === sw ? -1 : 1), cx = (x + ex) / 2 - h * dy / (q || 1), cy = (y + ey) / 2 + h * dx / (q || 1);
        const a0 = Math.atan2(y - cy, x - cx); let da = Math.atan2(ey - cy, ex - cx) - a0; if (sw && da < 0) da += 2 * Math.PI; if (!sw && da > 0) da -= 2 * Math.PI;
        for (let k = 1; k <= 24; k++) poly.push([cx + r * Math.cos(a0 + da * k / 24), H - (cy + r * Math.sin(a0 + da * k / 24))]); x = ex; y = ey;
      }
    }
    return { name, layer: layer === '' ? null : +layer, poly, holes: [...inner.matchAll(/data-pin="([^"]*)" cx="([^"]*)" cy="([^"]*)" r="([^"]*)"/g)].map((h) => ({ pin: h[1], at: [+h[2], H - h[3]], r: +h[4] })) };
  });
}
/**
 * Independent collision test. Lays the plates of the exported sheet on the
 * pins at many crank angles, paints every layer into a pixel grid, and looks
 * for a pixel claimed twice. Hardware is painted from the assembly text.
 */
export function paintCheck(pl, svg, md, solve, poses = 240, px = 0.5) {
  const plates = readCut(svg).filter((p) => p.layer !== null && p.name !== 'Base'), m = pl.mech, id = new Map(m.nodes.map((n, i) => [n.name, i])), pos = new Float64Array(2 * m.nodes.length);
  const hw = []; // [layer, pin, radius]
  for (const [, l, rest] of md.matchAll(/Layer (\d+): (.*)\./g)) for (const [re, r] of [[/bolt head for ([^;]*)/, 3.4], [/spacer on ([^;]*)/, 3.4], [/nut on ([^;]*)/, 3.4], [/collar for pen ([^;]*)/, 5.5]]) { const k = rest.match(re); if (k) for (const p of k[1].split(', ')) hw.push([+l, p, r]); }
  let gapFit = 0;
  const [a0, a1] = m.sweep || [0, 2 * Math.PI];
  for (let k = 0; k <= poses; k++) {
    solve(m, a0 + (a1 - a0) * k / poses, pos); const seen = new Map();
    const at = (n) => [pos[2 * id.get(n)], pos[2 * id.get(n) + 1]];
    const paint = (layer, who, test, box) => {
      for (let i = Math.ceil(box[0] / px); i * px <= box[2]; i++) for (let j = Math.ceil(box[1] / px); j * px <= box[3]; j++) if (test(i * px, j * px)) { const key = `${layer}/${i}/${j}`, o = seen.get(key); if (o && o !== who) return `${o} meets ${who} in layer ${layer} at pose ${k}`; seen.set(key, who); }
      return null;
    };
    for (const p of plates) {
      let far = 0, u, v; for (const a of p.holes) for (const b of p.holes) { const d = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]); if (d > far) { far = d; u = a; v = b; } }
      const U = at(u.pin), V = at(v.pin), th = Math.atan2(V[1] - U[1], V[0] - U[0]) - Math.atan2(v.at[1] - u.at[1], v.at[0] - u.at[0]), c = Math.cos(th), s = Math.sin(th);
      const go = ([x, y]) => [U[0] + c * (x - u.at[0]) - s * (y - u.at[1]), U[1] + s * (x - u.at[0]) + c * (y - u.at[1])];
      for (const h of p.holes) { const q = go(h.at), w = at(h.pin); gapFit = Math.max(gapFit, Math.hypot(q[0] - w[0], q[1] - w[1])); }
      const g = p.poly.map(go), xs = g.map((q) => q[0]), ys = g.map((q) => q[1]);
      const inside = (x, y) => { let r = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < (g[j][0] - g[i][0]) * (y - g[i][1]) / (g[j][1] - g[i][1]) + g[i][0]) r = !r; return r; };
      const bad = paint(p.layer, p.name, inside, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); if (bad) return { bad, gapFit };
    }
    for (const [l, pin, r] of hw) { const [x, y] = at(pin), bad = paint(l, `hardware ${pin}`, (a, b) => (a - x) ** 2 + (b - y) ** 2 < r * r, [x - r, y - r, x + r, y + r]); if (bad) return { bad, gapFit }; }
    // the pen tube runs from its plate to the top
    for (const t of pl.bolts.filter((q) => q.pen)) for (let l = Math.max(...t.on.map((i) => pl.bodies[i].layer)) + 1; l <= pl.layers; l++) { const [x, y] = at(t.name), bad = paint(l, `pen ${t.name}`, (a, b) => (a - x) ** 2 + (b - y) ** 2 < 16, [x - 4, y - 4, x + 4, y + 4]); if (bad) return { bad, gapFit }; }
  }
  return { bad: null, gapFit };
}
