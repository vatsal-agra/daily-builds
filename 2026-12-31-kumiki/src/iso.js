// Pictures of blocks as SVG, seen from the front, right and above. On a whole-number grid
// drawing the cubes from far to near is exact: no cube ever overlaps a nearer one.
const C = Math.cos(Math.PI / 6), flat = ([x, y, z]) => [(x + y) * C, (x - y) * 0.5 - z];
const shade = (hex, f) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, '0')).join('');
// The three faces we can see: outward step, four corners, brightness.
const FACES = [
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], f: 1.08 },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], f: 0.86 },
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], f: 0.68 },
];
const EDGE = { 0: [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]], 1: [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]], 2: [[0, 0, -1], [0, 1, 0], [0, 0, 1], [0, -1, 0]] };

// parts: [{ points: [[x, y, z]], colour }]; arrow: { from, to } in the same space.
export function picture(parts, { unit = 14, arrow = null, width = null, label = '' } = {}) {
  const id = (x, y, z) => x + ',' + y + ',' + z, own = new Map(), list = [], n1 = (v) => Math.round(v * 100) / 100;
  parts.forEach((p, i) => { for (const [x, y, z] of p.points) { own.set(id(x, y, z), i); list.push([x, y, z, i]); } });
  list.sort((a, b) => (a[0] - a[1] + a[2]) - (b[0] - b[1] + b[2]));
  const box = [Infinity, Infinity, -Infinity, -Infinity], see = (p) => { const [u, v] = flat(p); box[0] = Math.min(box[0], u); box[1] = Math.min(box[1], v); box[2] = Math.max(box[2], u); box[3] = Math.max(box[3], v); return `${n1(u * unit)} ${n1(v * unit)}`; };
  let body = '';
  for (const [x, y, z, i] of list) FACES.forEach((f, k) => {
    if (own.has(id(x + f.n[0], y + f.n[1], z + f.n[2]))) return;
    const pts = f.c.map((c) => see([x + c[0], y + c[1], z + c[2]])), col = shade(parts[i].colour, f.f);
    body += `<path d="M${pts.join('L')}Z" fill="${col}" stroke="${col}" stroke-width=".6"/>`;
    EDGE[k].forEach((e, j) => {
      const same = own.get(id(x + e[0], y + e[1], z + e[2])) === i, buried = own.get(id(x + e[0] + f.n[0], y + e[1] + f.n[1], z + e[2] + f.n[2])) === i;
      if (!same || buried) body += `<path d="M${pts[j]}L${pts[(j + 1) % 4]}" stroke="${shade(parts[i].colour, 0.38)}" stroke-width="1" stroke-linecap="round"/>`;
    });
  });
  if (arrow) {
    const [a, b] = [see(arrow.from), see(arrow.to)].map((s) => s.split(' ').map(Number)), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], w = unit * 0.55, q = (s, t) => `${n1(b[0] - u[0] * s - u[1] * t)} ${n1(b[1] - u[1] * s + u[0] * t)}`;
    for (const [col, wide] of [['#fff', 7], ['#c8371f', 3.4]]) body += `<path d="M${a.join(' ')}L${q(w, 0)}" stroke="${col}" stroke-width="${wide}" stroke-linecap="round"/><path d="M${q(0, 0)}L${q(w * 1.5, w * 0.8)}L${q(w * 1.5, -w * 0.8)}Z" fill="${col}" stroke="${col}" stroke-width="${wide - 3}" stroke-linejoin="round"/>`;
  }
  const pad = 5, v = [box[0] * unit - pad, box[1] * unit - pad, (box[2] - box[0]) * unit + 2 * pad, (box[3] - box[1]) * unit + 2 * pad].map(n1);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${v.join(' ')}" width="${width || Math.round(v[2])}" role="img" aria-label="${label.replace(/[&<"]/g, '')}" fill="none">${body}</svg>`;
}
