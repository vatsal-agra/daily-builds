// Export: SVG drawing and DXF (AutoCAD R12 ASCII — readable by practically
// every CAD/CAM/laser-cutter tool). Coordinates are sketch units, y up.

function arcAngles(sketch, a) {
  const [cx, cy] = sketch.point(a.c), [sx, sy] = sketch.point(a.s), [ex, ey] = sketch.point(a.e);
  const a0 = Math.atan2(sy - cy, sx - cx), a1 = Math.atan2(ey - cy, ex - cx);
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += 2 * Math.PI;
  if (sweep < 1e-9 || sweep > 2 * Math.PI - 1e-9) sweep = 2 * Math.PI; // start == end: a full turn
  return { cx, cy, r: Math.hypot(sx - cx, sy - cy), a0, a1, sweep };
}
export { arcAngles };

export function bounds(sketch, extra = []) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const e of sketch.entities.values()) {
    if (e.type === 'point') add(...sketch.point(e.id));
    else if (e.type === 'circle' || e.type === 'arc') {
      const [cx, cy] = sketch.point(e.c); const r = sketch.radius(e.id);
      add(cx - r, cy - r); add(cx + r, cy + r);
    }
  }
  for (const [x, y] of extra) add(x, y);
  if (!Number.isFinite(x0)) return { x0: -50, y0: -50, x1: 50, y1: 50 };
  return { x0, y0, x1, y1 };
}

const f = (v) => (Math.abs(v) < 5e-10 ? '0' : (+v.toFixed(6)).toString());

export function toSVG(sketch, opts = {}) {
  const b = bounds(sketch, opts.trace ?? []);
  const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0, 1) * 0.05;
  const W = b.x1 - b.x0 + 2 * pad, H = b.y1 - b.y0 + 2 * pad;
  const stroke = opts.stroke ?? '#111';
  const sw = Math.max(W, H) / 400;
  const Y = (y) => b.y1 + pad - y; // flip to SVG's y-down
  const X = (x) => x - b.x0 + pad;
  const out = [];
  for (const e of sketch.entities.values()) {
    if (e.type === 'line') {
      const [ax, ay] = sketch.point(e.a), [bx, by] = sketch.point(e.b);
      out.push(`<line x1="${f(X(ax))}" y1="${f(Y(ay))}" x2="${f(X(bx))}" y2="${f(Y(by))}"/>`);
    } else if (e.type === 'circle') {
      const [cx, cy] = sketch.point(e.c);
      out.push(`<circle cx="${f(X(cx))}" cy="${f(Y(cy))}" r="${f(sketch.radius(e.id))}"/>`);
    } else if (e.type === 'arc') {
      const { cx, cy, r, a0, sweep } = arcAngles(sketch, e);
      if (sweep >= 2 * Math.PI - 1e-9) { // start == end: a full turn (one SVG arc cannot draw it)
        out.push(`<circle cx="${f(X(cx))}" cy="${f(Y(cy))}" r="${f(r)}"/>`);
        continue;
      }
      const [sx, sy] = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
      const [ex, ey] = [cx + r * Math.cos(a0 + sweep), cy + r * Math.sin(a0 + sweep)];
      // CCW in y-up is sweep-flag 0 after the y flip
      out.push(`<path d="M${f(X(sx))} ${f(Y(sy))} A${f(r)} ${f(r)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${f(X(ex))} ${f(Y(ey))}"/>`);
    }
  }
  if (opts.trace?.length > 1) {
    out.push(`<polyline stroke="#d6336c" points="${opts.trace.map(([x, y]) => `${f(X(x))},${f(Y(y))}`).join(' ')}"/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}mm" height="${f(H)}mm" viewBox="0 0 ${f(W)} ${f(H)}">
<g fill="none" stroke="${stroke}" stroke-width="${f(sw)}" stroke-linecap="round">
${out.join('\n')}
</g>
</svg>
`;
}

export function toDXF(sketch, opts = {}) {
  const L = [];
  const g = (code, v) => L.push(String(code), typeof v === 'number' ? f(v) : String(v));
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of sketch.entities.values()) {
    if (e.type === 'line') {
      const [ax, ay] = sketch.point(e.a), [bx, by] = sketch.point(e.b);
      g(0, 'LINE'); g(8, 'SKETCH'); g(10, ax); g(20, ay); g(30, 0); g(11, bx); g(21, by); g(31, 0);
    } else if (e.type === 'circle') {
      const [cx, cy] = sketch.point(e.c);
      g(0, 'CIRCLE'); g(8, 'SKETCH'); g(10, cx); g(20, cy); g(30, 0); g(40, sketch.radius(e.id));
    } else if (e.type === 'arc') {
      const { cx, cy, r, a0, sweep } = arcAngles(sketch, e);
      const deg = (a) => ((a * 180) / Math.PI + 360) % 360;
      if (sweep >= 2 * Math.PI - 1e-9) { g(0, 'CIRCLE'); g(8, 'SKETCH'); g(10, cx); g(20, cy); g(30, 0); g(40, r); continue; }
      g(0, 'ARC'); g(8, 'SKETCH'); g(10, cx); g(20, cy); g(30, 0); g(40, r); g(50, deg(a0)); g(51, deg(a0 + sweep));
    }
  }
  if (opts.trace?.length > 1) {
    g(0, 'POLYLINE'); g(8, 'LOCUS'); g(66, 1); g(10, 0); g(20, 0); g(30, 0);
    for (const [x, y] of opts.trace) { g(0, 'VERTEX'); g(8, 'LOCUS'); g(10, x); g(20, y); g(30, 0); }
    g(0, 'SEQEND'); g(8, 'LOCUS');
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return L.join('\n') + '\n';
}
