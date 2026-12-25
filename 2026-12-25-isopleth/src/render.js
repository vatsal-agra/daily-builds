// SVG output in millimetres, sized to the sheet so that it prints true.
import { graduate, tickLabel } from './ticks.js';
import { fmt } from './expr.js';

export const PAGES = { a4: [210, 297], letter: [215.9, 279.4], a5: [148, 210], a3: [297, 420] };
export const INK = { ink: '#14243b', faint: '#5b6b80', rule: '#c5321e', paper: '#ffffff' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n2 = v => { const s = v.toFixed(3); return s === '-0.000' ? '0.000' : s; };
const FONT = 'font-family="\'Helvetica Neue\', Arial, \'Liberation Sans\', sans-serif"';
const width = (s, size) => [...String(s)].reduce((w, c) => w + (/[.,'il|]/.test(c) ? 0.29 : /[mwMW]/.test(c) ? 0.86 : 0.565), 0) * size;

export function pageBox(page = 'a4', landscape = false, legend = 3) {
  let [W, H] = PAGES[page] || PAGES.a4; if (landscape) [W, H] = [H, W];
  const mx = W * 0.115, top = 34, foot = 22 + 4.6 * legend;
  return { W, H, box: { x: mx, y: top, w: W - 2 * mx, h: H - top - foot - 3 }, foot };
}

const hit = (a, b, pad = 0.35) => a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

/** Choose tick sides and labels for all scales, avoiding each other and the other scales. */
export function graduateAll(problem, chart) {
  const S = chart.scales.map(sc => {
    const ticks = graduate(problem, sc), v = problem.v[sc.i], path = Array.from({ length: 121 }, (_, k) => sc.pos(problem.t(sc.i, k / 120)));
    for (const o of ticks) {
      const s = problem.s(sc.i, o.t), h = 5e-4, a = sc.pos(problem.t(sc.i, Math.max(0, s - h))), b = sc.pos(problem.t(sc.i, Math.min(1, s + h)));
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; o.p = sc.pos(o.t); o.nx = -(b[1] - a[1]) / l; o.ny = (b[0] - a[0]) / l;
    }
    return { i: sc.i, v, ticks, path, name: v.name };
  });
  const lines = [...S.map(s => s.path), ...(chart.pivots || []).map(p => { const [a, b] = p.line; return Array.from({ length: 80 }, (_, k) => [a[0], a[1] + (b[1] - a[1]) * k / 79]); })];
  const size = 2.75;
  // labels come from the same 1-2-5 recursion with room for text, so they step evenly (5, 6, 7, not 5, 5.4, 6)
  S.forEach((s, i) => {
    const fits = (p, q, a, b) => Math.abs(p[1] - q[1]) > 4.1 || Math.abs(p[0] - q[0]) > 1.6 + (width(tickLabel(a), size) + width(tickLabel(b), size)) / 2;
    const keys = new Set(graduate(problem, chart.scales[i], { fits }).map(o => o.t)); s.want = s.ticks.filter(o => keys.has(o.t));
  });
  const place = (sides) => {
    const boxes = []; let lost = 0; const res = [];
    S.forEach((s, si) => {
      const labels = [], used = [], order = [...s.want].sort((a, b) => b.round - a.round || a.t - b.t);
      for (const o of order) {
        const sg = sides[si], txt = tickLabel(o.t), w = width(txt, size), d = 3.9, cx = o.p[0] + sg * o.nx * (d + Math.abs(o.nx) * w / 2), cy = o.p[1] + sg * o.ny * (d + size * 0.36);
        const b = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - size * 0.42, y1: cy + size * 0.42 };
        if (used.some(u => hit(u, b, 0.9))) continue;
        const clash = boxes.some(u => hit(u, b, 0.5)) || lines.some((L, li) => L.some(([x, y]) => (li !== si || Math.hypot(x - o.p[0], y - o.p[1]) > 3) && x > b.x0 - 0.5 && x < b.x1 + 0.5 && y > b.y0 - 0.5 && y < b.y1 + 0.5));
        if (clash) { lost += 1 + (o.round > 0 ? 1 : 0); continue; }
        used.push(b); labels.push({ o, txt, cx, cy });
      }
      boxes.push(...used); res.push(labels); if (labels.length < 2) lost += 20;
    });
    return { lost, res };
  };
  let best = null; const m = S.length;
  for (let mask = 0; mask < 1 << m; mask++) { const sides = S.map((_, i) => mask >> i & 1 ? 1 : -1), r = place(sides);
    // tie-break: labels outside the chart on outer scales
    const cx = S.reduce((a, s) => a + s.path[60][0], 0) / m, out = S.reduce((a, s, i) => { const t = s.ticks[s.ticks.length >> 1]; return a + (t && (s.path[60][0] - cx) * sides[i] * t.nx < 0 ? 0.3 : 0); }, 0);
    if (!best || r.lost + out < best.score) best = { score: r.lost + out, sides, ...r }; }
  S.forEach((s, i) => {
    s.side = best.sides[i]; s.labels = best.res[i];
    const lab = new Set(s.labels.map(l => l.o));
    // tick length: labelled 3 mm; the rest by local roundness
    s.ticks.forEach((o, k) => { const near = s.ticks.slice(Math.max(0, k - 6), k + 7), top = Math.max(...near.filter(q => !lab.has(q)).map(q => q.round), -99); o.len = lab.has(o) ? 2.9 : o.round >= top - 0.2 && near.some(q => !lab.has(q) && q.round < o.round - 0.2) ? 2.1 : 1.4; });
  });
  return S;
}

/** Full sheet. opts: {page, example:{x, rulers}, note, verify} */
export function renderSVG(problem, chart, sheet, opts = {}) {
  const S = graduateAll(problem, chart), { W, H, foot } = sheet, o = [], b = chart.box;
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" ${FONT}>`);
  o.push(`<title>${esc(problem.title || problem.formula)}</title><rect width="${W}" height="${H}" fill="${INK.paper}"/>`);
  const T = (x, y, s, size, extra = '') => `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" fill="${INK.ink}" ${extra}>${esc(s)}</text>`;
  const L = W * 0.075, fitted = (s, size, max) => Math.min(size, size * max / width(s, size));
  const formulaLines = (s, size, small) => { // break long formulas once, at the operator nearest the middle
    const one = fitted(s, size, W - 2 * L); if (one >= small) return [{ s, size: one }];
    const cuts = [...s.matchAll(/(?<![eE])[+\-*\/]/g)].map(m => m.index).sort((a, b) => Math.abs(a - s.length / 2) - Math.abs(b - s.length / 2)); if (!cuts.length) return [{ s, size: one }];
    const parts = [s.slice(0, cuts[0]), s.slice(cuts[0])], z = Math.min(...parts.map(q => fitted(q, small, W - 2 * L))); return parts.map(q => ({ s: q.trim(), size: z }));
  };
  if (problem.title) { o.push(T(L, 14, problem.title, fitted(problem.title, 7, W - 2 * L).toFixed(2), 'font-weight="700"')); formulaLines(problem.formula, 4, 2.9).forEach((t, i, a) => o.push(T(L, 20.5 - (a.length > 1 ? 1.4 : 0) + i * 3.6, t.s, t.size.toFixed(2), `style="fill:${INK.faint}"`))); }
  else formulaLines(problem.formula, 6, 3.6).forEach((t, i) => o.push(T(L, 16 + i * 4.6, t.s, t.size.toFixed(2), 'font-weight="700"')));
  for (const p of chart.pivots || []) { const [a, c] = p.line; o.push(`<g class="pivot"><line x1="${n2(a[0])}" y1="${n2(a[1])}" x2="${n2(c[0])}" y2="${n2(c[1])}" stroke="${INK.faint}" stroke-width=".25" stroke-dasharray="3 1"/>${T(a[0], a[1] - 2.2, p.name, 2.6, `text-anchor="middle" style="fill:${INK.faint}"`)}</g>`); }
  for (const s of S) {
    o.push(`<g class="scale" data-var="${esc(s.name)}"><polyline fill="none" stroke="${INK.ink}" stroke-width=".3" points="${s.path.map(p => `${n2(p[0])},${n2(p[1])}`).join(' ')}"/>`);
    const d = s.ticks.map(t => `M${n2(t.p[0])} ${n2(t.p[1])}l${n2(s.side * t.nx * t.len)} ${n2(s.side * t.ny * t.len)}`).join('');
    o.push(`<path d="${d}" stroke="${INK.ink}" stroke-width=".18" fill="none"/>`);
    for (const l of s.labels) o.push(`<text class="lab" data-x="${n2(l.o.p[0])}" data-y="${n2(l.o.p[1])}" x="${n2(l.cx)}" y="${n2(l.cy + 0.98)}" font-size="2.75" text-anchor="middle" fill="${INK.ink}">${esc(l.txt)}</text>`);
    // name at the upper end, pushed on along the curve
    const e = nameSpot(s, S, sheet, chart);
    o.push(`<text x="${n2(e[0])}" y="${n2(e[1])}" font-size="4.6" font-weight="700" text-anchor="middle" fill="${INK.ink}">${esc(s.name)}${s.v.unit ? `<tspan font-size="2.9" font-weight="400" dx=".8">${esc(s.v.unit)}</tspan>` : ''}</text></g>`);
  }
  if (opts.rulers?.length) {
    o.push('<g class="example">');
    for (const r of opts.rulers) {
      const P = [r.P, r.Q, r.hit].filter(Boolean), ax = Math.abs(r.P[0] - r.Q[0]) > Math.abs(r.P[1] - r.Q[1]) ? 0 : 1; P.sort((p, q) => p[ax] - q[ax]); const A = P[0], B = P[P.length - 1];
      o.push(`<line x1="${n2(A[0])}" y1="${n2(A[1])}" x2="${n2(B[0])}" y2="${n2(B[1])}" stroke="${INK.rule}" stroke-width=".3" stroke-dasharray="2.4 1.2"/>`);
      for (const p of P) o.push(`<circle cx="${n2(p[0])}" cy="${n2(p[1])}" r=".9" fill="none" stroke="${INK.rule}" stroke-width=".3"/>`);
    }
    o.push('</g>');
  }
  // legend
  let y = H - foot + 9; o.push(`<line x1="${n2(L)}" x2="${n2(W - L)}" y1="${n2(y - 5)}" y2="${n2(y - 5)}" stroke="${INK.ink}" stroke-width=".2"/>`);
  for (const v of problem.v) { const line = v.desc ? v.desc + (v.unit ? ` (${v.unit})` : '') : `${fmt(v.lo, 3)} to ${fmt(v.hi, 3)}${v.unit ? ' ' + v.unit : ''}`; o.push(T(L, y, v.name, 3.3, 'font-weight="700"')); o.push(T(L + 3 + Math.max(...problem.v.map(q => width(q.name, 3.3))) * 1.15, y, line, 3.1)); y += 4.6; }
  const notes = opts.notes || [], nx = W * 0.47; let yy = H - foot + 9; for (const t of notes) { o.push(T(nx, yy, t, fitted(t, 2.9, W - L - nx).toFixed(2), `style="fill:${INK.faint}"`)); yy += 4.2; }
  const by = H - 8; o.push(`<path d="M${n2(L)} ${by - 1.5}v1.5h50v-1.5M${n2(L + 10)} ${by - 1}v1m10 -1v1m10 -1v1m10 -1v1" stroke="${INK.ink}" stroke-width=".2" fill="none"/>`);
  o.push(T(L + 52, by, 'this bar measures 50 mm when printed at 100%', 2.4, `style="fill:${INK.faint}"`), '</svg>');
  return { svg: o.join('\n'), graduated: S };
}

function nameSpot(s, S, sheet, chart) {
  const p = s.path, a = p[0], z = p[120], top = a[1] < z[1] ? [a, p[4]] : [z, p[116]], end = top[0]; let dx = end[0] - top[1][0], dy = end[1] - top[1][1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
  const boxes = S.flatMap(q => (q.labels || []).map(t => ({ x0: t.cx - 3, x1: t.cx + 3, y0: t.cy - 1.4, y1: t.cy + 1.4 }))), w = width(s.name, 4.6) + (s.v.unit ? width(s.v.unit, 2.9) + 1 : 0), taken = S.filter(q => q.nameBox).map(q => q.nameBox);
  const lines = S.flatMap(q => q.path).concat((chart.pivots || []).map(q => q.line[0]));
  let best = null;
  for (let k = 0; k < 16; k++) for (const r of [5.5, 8, 11]) {
    const th = k * Math.PI / 8, cx = end[0] + Math.cos(th) * (r + Math.abs(Math.cos(th)) * w * 0.4), cy = end[1] + Math.sin(th) * r, b = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - 2.4, y1: cy + 2.4 };
    const c = 8 * boxes.filter(q => hit(q, b)).length + 20 * taken.filter(q => hit(q, b, 1)).length + lines.filter(q => q[0] > b.x0 - .6 && q[0] < b.x1 + .6 && q[1] > b.y0 - .6 && q[1] < b.y1 + .6).length * 3
      + (b.x0 < 3 || b.x1 > sheet.W - 3 || b.y0 < 22.5 || b.y1 > sheet.H - sheet.foot + 2 ? 60 : 0) + r * 0.25 + (1 - (Math.cos(th) * dx + Math.sin(th) * dy)) * 1.6;
    if (!best || c < best.c) best = { c, cx, cy, b };
  }
  s.nameBox = best.b; return [best.cx, best.cy + 1.6];
}
