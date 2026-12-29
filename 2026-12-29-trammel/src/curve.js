// Curves as arrays of [x, y]. Reading, resampling, measuring.

const PI2 = Math.PI * 2;
export class CurveError extends Error {}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
/** Size of a curve: the longer side of its bounding box. */
export const sizeOf = (pts) => { const b = bbox(pts); return Math.max(b.w, b.h); };

export function lengthOf(pts, closed) {
  let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return closed ? s + dist(pts[pts.length - 1], pts[0]) : s;
}

/** n points equally spaced along the curve. An open curve keeps both ends. */
export function resample(pts, n, closed) {
  const p = closed ? [...pts, pts[0]] : pts, cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + dist(p[i - 1], p[i]));
  const total = cum[cum.length - 1], out = [];
  for (let k = 0, i = 1; k < n; k++) {
    const s = total * k / (closed ? n : n - 1);
    while (i < p.length - 1 && cum[i] < s) i++;
    const seg = cum[i] - cum[i - 1], t = seg > 0 ? Math.min(1, (s - cum[i - 1]) / seg) : 0;
    out.push([p[i - 1][0] + t * (p[i][0] - p[i - 1][0]), p[i - 1][1] + t * (p[i][1] - p[i - 1][1])]);
  }
  return out;
}

/** Nearest point of a polyline: [distance, x, y, unit normal x, y]. */
export function nearest(px, py, poly, closed) {
  let best = Infinity, bx = 0, by = 0, nx = 0, ny = 0;
  const n = poly.length, last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = poly[i], b = poly[i + 1 === n ? 0 : i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const qx = a[0] + t * dx, qy = a[1] + t * dy, d = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d < best) { best = d; bx = qx; by = qy; const l = Math.sqrt(l2) || 1; nx = -dy / l; ny = dx / l; }
  }
  return [Math.sqrt(best), bx, by, nx, ny];
}

/** How far apart two curves are, both ways: root mean square and worst case. */
export function compareCurves(a, b, closed, n = 300) {
  const A = resample(a, n, closed), B = resample(b, n, closed);
  let sum = 0, max = 0;
  for (const p of A) { const d = nearest(p[0], p[1], b, closed)[0]; sum += d * d; if (d > max) max = d; }
  for (const p of B) { const d = nearest(p[0], p[1], a, closed)[0]; sum += d * d; if (d > max) max = d; }
  // Even samples can step over a sharp corner, so the worst case also looks at every original point.
  for (const p of a) max = Math.max(max, nearest(p[0], p[1], b, closed)[0]);
  for (const p of b) max = Math.max(max, nearest(p[0], p[1], a, closed)[0]);
  return { rms: Math.sqrt(sum / (2 * n)), max };
}

/** Longest stretch of a sampled curve that stays within tol (a fraction of its length) of a straight line. */
export function straightRun(pts, closed, tol = 0.005) {
  const p = resample(pts, 240, closed), n = p.length; let best = { length: 0, from: 0, to: 0, off: 0 };
  for (let i = 0; i < n; i++) {
    let j = i + 2;
    for (; j < i + n - 1; j++) {
      if (!closed && j >= n) break;
      const a = p[i], b = p[j % n], L = dist(a, b); let off = 0;
      for (let k = i + 1; k < j && off <= tol * L; k++) { const q = p[k % n]; off = Math.max(off, Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / (L || 1e-9)); }
      if (off > tol * L) break;
      if (L > best.length) best = { length: L, from: a, to: b, off };
    }
  }
  return best;
}

// ------------------------------------------------------------- SVG path

/** Flatten an SVG path (one stroke) to points, y turned upwards. */
export function parseSvgPath(d) {
  const tok = String(d).match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cx = null, cy = null, cmd = '', closed = false, prev = ''; const pts = [];
  const num = () => { const v = Number(tok[i++]); if (!Number.isFinite(v)) throw new CurveError('the path ends in the middle of a command'); return v; };
  const put = (px, py) => { if (!pts.length || pts[pts.length - 1][0] !== px || pts[pts.length - 1][1] !== -py) pts.push([px, -py]); };
  // Arc flags may be glued together ("a5 5 0 011 1"), so split them off.
  const flag = () => { const t = tok[i]; if (t !== undefined && /^[01]./.test(t)) { tok[i] = t.slice(1); return +t[0]; } return num(); };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++]; else if (!cmd) throw new CurveError('a path must start with M');
    const C = cmd.toUpperCase(), rel = cmd !== C, ox = rel ? x : 0, oy = rel ? y : 0;
    if (closed) throw new CurveError('the path has more than one stroke; give one curve');
    if (C === 'M') { if (pts.length) throw new CurveError('the path has more than one stroke; give one curve'); x = ox + num(); y = oy + num(); sx = x; sy = y; put(x, y); cmd = rel ? 'l' : 'L'; }
    else if (!pts.length) throw new CurveError('a path must start with M');
    else if (C === 'L') { x = ox + num(); y = oy + num(); put(x, y); }
    else if (C === 'H') { x = ox + num(); put(x, y); }
    else if (C === 'V') { y = oy + num(); put(x, y); }
    else if (C === 'Z') { closed = true; x = sx; y = sy; cmd = ''; }
    else if (C === 'C' || C === 'S' || C === 'Q' || C === 'T') {
      let p1, p2, cubic = C === 'C' || C === 'S';
      if (C === 'C' || C === 'Q') p1 = [ox + num(), oy + num()];
      else p1 = cx !== null && (cubic ? 'CS' : 'QT').includes(prev) ? [2 * x - cx, 2 * y - cy] : [x, y];
      p2 = cubic ? [ox + num(), oy + num()] : p1;
      const ex = C === 'T' ? ox + num() : ox + num(), ey = oy + num();
      for (let k = 1; k <= 24; k++) {
        const t = k / 24, s = 1 - t;
        if (cubic) put(s * s * s * x + 3 * s * s * t * p1[0] + 3 * s * t * t * p2[0] + t * t * t * ex, s * s * s * y + 3 * s * s * t * p1[1] + 3 * s * t * t * p2[1] + t * t * t * ey);
        else put(s * s * x + 2 * s * t * p1[0] + t * t * ex, s * s * y + 2 * s * t * p1[1] + t * t * ey);
      }
      [cx, cy] = p2; x = ex; y = ey;
    } else if (C === 'A') {
      let rx = Math.abs(num()), ry = Math.abs(num()); const rot = num() * Math.PI / 180, large = flag(), sweep = flag(), ex = ox + num(), ey = oy + num();
      if (rx && ry && (ex !== x || ey !== y)) {
        const c = Math.cos(rot), s = Math.sin(rot), dx = (x - ex) / 2, dy = (y - ey) / 2, u = c * dx + s * dy, v = -s * dx + c * dy;
        const lam = (u / rx) ** 2 + (v / ry) ** 2; if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
        const q = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * v * v - ry * ry * u * u) / (rx * rx * v * v + ry * ry * u * u))) * (!!large === !!sweep ? -1 : 1);
        const cu = q * rx * v / ry, cv = -q * ry * u / rx, mx = c * cu - s * cv + (x + ex) / 2, my = s * cu + c * cv + (y + ey) / 2;
        const a = Math.atan2((v - cv) / ry, (u - cu) / rx); let da = Math.atan2((-v - cv) / ry, (-u - cu) / rx) - a;
        if (sweep && da < 0) da += PI2; if (!sweep && da > 0) da -= PI2;
        for (let k = 1; k <= 48; k++) { const t = a + da * k / 48; put(mx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, my + rx * Math.cos(t) * s + ry * Math.sin(t) * c); }
      } else put(ex, ey);
      x = ex; y = ey;
    } else throw new CurveError(`unknown path command "${cmd}"`);
    prev = C;
  }
  return { pts, closed };
}

/** Read "x,y" lines, a JSON array, an SVG file or bare path data. */
export function parseCurve(text) {
  const t = String(text).trim(); let r;
  if (!t) throw new CurveError('the curve is empty');
  if (t.startsWith('[')) {
    let a; try { a = JSON.parse(t); } catch { throw new CurveError('the JSON does not parse'); }
    r = { pts: a.map((p) => [Number(p?.[0]), Number(p?.[1])]), closed: null };
  } else if (/<path/i.test(t)) {
    const d = [...t.matchAll(/<path\b[^>]*?\sd\s*=\s*("([^"]*)"|'([^']*)')/gi)];
    if (!d.length) throw new CurveError('no path data found in the SVG');
    if (d.length > 1) throw new CurveError(`the SVG has ${d.length} paths; keep one`);
    r = parseSvgPath(d[0][2] ?? d[0][3]);
  } else if (/^[mM]/.test(t)) r = parseSvgPath(t);
  else r = { pts: t.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/[\s,;]+/).map(Number)), closed: null };
  return cleanCurve(r.pts, r.closed);
}

/** Check, and decide whether the stroke closes on itself. */
export function cleanCurve(pts, closed = null) {
  if (pts.some((p) => p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) throw new CurveError('every point needs two numbers');
  let p = pts.filter((q, i) => i === 0 || dist(q, pts[i - 1]) > 0).map((q) => [q[0], q[1]]);
  if (p.length < 2) throw new CurveError('a curve needs at least two different points');
  const size = sizeOf(p), gap = dist(p[0], p[p.length - 1]);
  if (!(size > 0)) throw new CurveError('the curve has no size');
  if (closed === null) closed = p.length > 3 && gap < 0.08 * size && lengthOf(p, false) > 1.5 * size;
  if (closed && gap < 1e-9 * size) p.pop();
  if (closed && p.length < 3) throw new CurveError('a closed curve needs at least three points');
  return { pts: p, closed };
}

// ---------------------------------------------------------- named targets

const polar = (f, n = 200) => Array.from({ length: n }, (_, i) => f(PI2 * i / n));
/** Shapes to ask for. These are requests; no linkage is stored for any of them. */
export const SHAPES = {
  circle: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), 50 * Math.sin(t)]) },
  ellipse: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), 22 * Math.sin(t)]) },
  egg: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), (32 - 9 * Math.cos(t)) * Math.sin(t)]) },
  teardrop: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), 32 * Math.sin(t) * Math.sin(t / 2) ** 1.5]) },
  bean: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), 24 * Math.sin(t) + 16 * Math.cos(t) ** 2]) },
  eight: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), 20 * Math.sin(2 * t)]) },
  heart: { closed: true, pts: () => polar((t) => [48 * Math.sin(t) ** 3, 39 * Math.cos(t) - 15 * Math.cos(2 * t) - 6 * Math.cos(3 * t) - 3 * Math.cos(4 * t)]) },
  triangle: { closed: true, pts: () => resample([[-50, -29], [50, -29], [0, 57.6]], 198, true) },
  square: { closed: true, pts: () => resample([[-50, -50], [50, -50], [50, 50], [-50, 50]], 200, true) },
  step: { closed: true, pts: () => polar((t) => [50 * Math.cos(t), Math.sin(t) > 0 ? 34 * Math.sin(t) ** 1.3 : 0]) },
  line: { closed: false, pts: () => [[-50, 0], [50, 0]] },
  arch: { closed: false, pts: () => Array.from({ length: 60 }, (_, i) => { const t = Math.PI * i / 59; return [-50 * Math.cos(t), 50 * Math.sin(t)]; }) },
  wave: { closed: false, pts: () => Array.from({ length: 80 }, (_, i) => { const t = i / 79; return [100 * t - 50, 14 * Math.sin(PI2 * t)]; }) },
};
