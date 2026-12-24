import { drawdown } from './draft.js';
import { layers } from './structure.js';

const rgb = h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16));

/**
 * Picture the cloth, thread by thread. Returns {w, h, data} with RGBA bytes.
 * o.px     size of one thread in pixels
 * o.apart  distance, in threads, to slide each layer away from the one below
 */
export function renderCloth(D, warpColors, weftColors, o = {}) {
  const px = o.px || 12, m = D.length, n = D[0].length, apart = o.apart || 0;
  const W = warpColors.map(rgb), F = weftColors.map(rgb);
  const ls = apart ? (o.layers || layers(D)) : [null];
  const shift = Math.round(apart * px), extra = shift * (ls.length - 1);
  const w = n * px + extra, h = m * px + extra;
  const data = new Uint8ClampedArray(w * h * 4);

  // brightness of a yarn at (across, along); `before`/`after` = the yarn dives under at that end of the cell
  const half = 0.46;
  const yarn = (across, along, before, after) => {
    const u = (across - 0.5) / half;
    let b = 1.08 - 0.42 * u * u;
    const dip = 0.34;
    if (before && along < dip) b *= 0.62 + 0.38 * (along / dip);
    if (after && 1 - along < dip) b *= 0.62 + 0.38 * ((1 - along) / dip);
    return b * (1 + 0.05 * Math.sin((along * 2 + across) * Math.PI * 2)); // a hint of twist
  };
  const at = Array.from({ length: px }, (_, i) => (i + 0.5) / px);

  for (let li = ls.length - 1; li >= 0; li--) {
    const l = ls[li];
    const E = l && new Set(l.ends), P = l && new Set(l.picks);
    const ox = li * shift, oy = (ls.length - 1 - li) * shift;
    for (let p = 0; p < m; p++) for (let e = 0; e < n; e++) {
      const hasW = !l || E.has(e), hasF = !l || P.has(p);
      if (!hasW && !hasF) continue;
      const v = D[p][e];
      const own = (q, f) => !l || (P.has(q) && E.has(f));
      // does the thread go under a neighbour, within its own layer?
      const wb = p > 0 && own(p - 1, e) && !D[p - 1][e], wa = p < m - 1 && own(p + 1, e) && !D[p + 1][e];
      const fb = e > 0 && own(p, e - 1) && !!D[p][e - 1], fa = e < n - 1 && own(p, e + 1) && !!D[p][e + 1];
      const warpTop = hasW && (!hasF || v);
      for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
        const X = at[x], Y = at[y];
        const inW = hasW && Math.abs(X - 0.5) <= half, inF = hasF && Math.abs(Y - 0.5) <= half;
        let c, b;
        if (warpTop ? inW : !inF && inW) { c = W[e]; b = yarn(X, Y, wb, wa); if (!warpTop) b *= 0.5; }
        else if (inF) { c = F[p]; b = yarn(Y, X, fb, fa); if (warpTop) b *= 0.5; }
        else if (l) continue;
        else { c = W[e]; b = 0.25; }
        const k = ((oy + p * px + y) * w + ox + e * px + x) * 4;
        data[k] = c[0] * b; data[k + 1] = c[1] * b; data[k + 2] = c[2] * b; data[k + 3] = 255;
      }
    }
  }
  return { w, h, data };
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The draft in the usual layout: threading above, tie-up in the corner, treadling (or lift plan) at the side. */
export function draftSVG(d, { cell = 12, colour = true } = {}) {
  const D = drawdown(d), n = D[0].length, m = D.length;
  const side = d.liftplan || d.treadling, sideN = d.liftplan ? d.shafts : Math.max(1, d.tieup.length);
  const g = cell, gap = g, top = d.shafts * g + gap * 2 + g, left = n * g + gap * 2 + g, title = d.title ? 26 : 8;
  const w = left + sideN * g + 8 + 8, h = title + top + m * g + 8;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="Georgia, serif">`,
    `<rect width="${w}" height="${h}" fill="#fbf8f1"/>`];
  if (d.title) parts.push(`<text x="8" y="18" font-size="14" fill="#2a2620">${esc(d.title)}</text>`);
  const ink = '#2a2620';
  const box = (x, y, cols, rows) => {
    let path = '';
    for (let i = 0; i <= cols; i++) path += `M${x + i * g} ${y}v${rows * g}`;
    for (let i = 0; i <= rows; i++) path += `M${x} ${y + i * g}h${cols * g}`;
    return `<path d="${path}" stroke="#b9b09c" stroke-width=".6" fill="none"/>`;
  };
  const sq = (x, y, f) => `<rect x="${x}" y="${y}" width="${g}" height="${g}" fill="${f}"/>`;
  const X0 = 8, Y0 = title, YD = Y0 + top, XT = X0 + left;
  // shaft 1 is the row nearest the cloth
  const ys = s => Y0 + (d.shafts - 1 - s) * g;
  d.threading.forEach((list, e) => list.forEach(s => parts.push(sq(X0 + e * g, ys(s), ink))));
  parts.push(box(X0, Y0, n, d.shafts));
  if (!d.liftplan) {
    d.tieup.forEach((list, t) => list.forEach(s => parts.push(sq(XT + t * g, ys(s), ink))));
    parts.push(box(XT, Y0, sideN, d.shafts));
  }
  side.forEach((list, p) => list.forEach(t => parts.push(sq(XT + t * g, YD + p * g, ink))));
  parts.push(box(XT, YD, sideN, m));
  d.warpColors.forEach((c, e) => parts.push(sq(X0 + e * g, YD - gap - g, c)));
  d.weftColors.forEach((c, p) => parts.push(sq(XT - gap - g, YD + p * g, c)));
  D.forEach((r, p) => r.forEach((v, e) => {
    const f = colour ? (v ? d.warpColors[e] : d.weftColors[p]) : v ? ink : '#fff';
    parts.push(sq(X0 + e * g, YD + p * g, f));
  }));
  parts.push(box(X0, YD, n, m), '</svg>');
  return parts.join('\n');
}
