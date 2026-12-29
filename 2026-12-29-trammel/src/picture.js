// A moving picture of a mechanism as one self-contained SVG.
import { angleRange, KIND, solve } from './mech.js';
import { hullOrder } from './build.js';
import { bbox } from './curve.js';

export const COLOURS = ['#e4572e', '#17877b', '#f0a202', '#5b5ea6', '#c2437f', '#4f9d3a', '#2f7fc1', '#a0622d'];
const f = (v) => String(+v.toFixed(2) + 0);

export function animatedSvg(m, { target = null, closed = true, seconds = 6, frames = 72 } = {}) {
  const [a0, a1] = angleRange(m), n = m.nodes.length, poses = [];
  for (let k = 0; k <= frames; k++) { const t = m.sweep ? (1 - Math.cos(Math.PI * 2 * k / frames)) / 2 : k / frames, p = new Float64Array(2 * n); solve(m, a0 + (a1 - a0) * t, p); poses.push(p); }
  const all = poses.flatMap((p) => m.nodes.map((_, i) => [p[2 * i], p[2 * i + 1]])).concat(target || []), b = bbox(all), S = Math.max(b.w, b.h) || 1, w = S * 0.045, pad = w * 1.6;
  const X = (x) => f(x - b.x0 + pad), Y = (y) => f(b.y1 - y + pad), W = b.w + 2 * pad, H = b.h + 2 * pad, out = [];
  const path = (pts, z) => 'M' + pts.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + (z ? 'Z' : ''), anim = (attr, v) => `<animate attributeName="${attr}" dur="${seconds}s" repeatCount="indefinite" values="${v.join(';')}"/>`;
  if (target) out.push(`<path d="${path(target, closed)}" fill="none" stroke="#cfc6b4" stroke-width="${f(w * 1.1)}" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (const i of m.trace) out.push(`<path d="${path(poses.map((p) => [p[2 * i], p[2 * i + 1]]), false)}" fill="none" stroke="#24211c" stroke-width="${f(w * 0.2)}"/>`);
  m.bodies.filter((q) => !q.ground).forEach((q, k) => {
    const h = hullOrder(q.pts.map((i) => [poses[0][2 * i], poses[0][2 * i + 1]])).map((j) => q.pts[j]), d = poses.map((p) => path(h.map((i) => [p[2 * i], p[2 * i + 1]]), true)), c = COLOURS[k % COLOURS.length];
    out.push(`<path d="${d[0]}" fill="${c}" stroke="${c}" stroke-width="${f(w)}" stroke-linejoin="round" opacity=".72">${anim('d', d)}</path>`);
  });
  m.nodes.forEach((nd, i) => {
    const g = nd.kind === KIND.GROUND, xs = poses.map((p) => X(p[2 * i])), ys = poses.map((p) => Y(p[2 * i + 1])), pen = m.trace.includes(i);
    out.push(`<circle cx="${xs[0]}" cy="${ys[0]}" r="${f(w * (g ? 0.42 : 0.26))}" fill="${pen || g ? '#24211c' : '#fff'}"${g ? '' : `>${anim('cx', xs)}${anim('cy', ys)}</circle`}${g ? '/' : ''}>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(H)}" width="${f(560 * Math.min(1, W / H))}">\n<rect width="100%" height="100%" fill="#f6f1e7"/>\n${out.join('\n')}\n</svg>\n`;
}
