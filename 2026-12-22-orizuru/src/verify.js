// Independent referee for a claimed folded state. It never sees the solver's
// variables: it works from the stacks of layers alone, asking the physical
// question "do any two sheets pass through each other?"
import { dist, apply } from './geom.js';

export function verifyState(cp, folded, overlay, state) {
  const problems = [];
  // 1. The folding is a rigid motion of each panel and does not tear.
  cp.faces.forEach((loop, f) => {
    loop.forEach((v, i) => {
      const w = loop[(i + 1) % loop.length];
      const p = apply(folded.T[f], cp.V[v]), q = apply(folded.T[f], cp.V[w]);
      if (Math.abs(dist(p, q) - dist(cp.V[v], cp.V[w])) > overlay.eps) problems.push(`panel ${f} is stretched`);
      if (dist(p, folded.P[v]) > overlay.eps) problems.push(`the paper tears at vertex ${v}`);
    });
  });
  // 2. Any two panels keep the same order wherever they overlap.
  const seen = new Map(), n = cp.faces.length;
  state.stacks.forEach((s, c) => {
    if (s.length !== overlay.cells[c].faces.length) problems.push(`cell ${c} lost a layer`);
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
      const up = s[j] > s[i], k = Math.min(s[i], s[j]) * n + Math.max(s[i], s[j]);
      if (seen.has(k) && seen.get(k) !== up) problems.push(`panels ${s[i]} and ${s[j]} swap order between cells`);
      seen.set(k, up);
    }
  });
  // 3. Along every folded line, connect the layers on the two sides as the
  // paper does and demand that no connection crosses another.
  overlay.E.forEach((_, s) => {
    const [lc, rc] = overlay.edgeCells[s];
    const L = lc < 0 ? [] : state.stacks[lc], R = rc < 0 ? [] : state.stacks[rc];
    const ends = new Set(), arcs = [[], []], links = [];
    for (const e of overlay.src[s]) {
      const [f, g] = cp.edgeFaces[e];
      ends.add(f); ends.add(g);
      if (f < 0 || g < 0) continue;
      if (cp.assign[e] === 'F') links.push(L.includes(f) ? [L.indexOf(f), R.indexOf(g)] : [L.indexOf(g), R.indexOf(f)]);
      else {
        const side = L.includes(f) ? 0 : 1, S = side ? R : L;
        const a = S.indexOf(f), b = S.indexOf(g);
        if (a < 0 || b < 0) problems.push(`crease ${e} joins layers that are not stacked`);
        arcs[side].push([Math.min(a, b), Math.max(a, b)]);
      }
    }
    L.forEach((f, i) => { if (!ends.has(f) && R.includes(f)) links.push([i, R.indexOf(f)]); });
    links.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < links.length; i++) if (links[i][1] < links[i - 1][1]) problems.push(`two layers cross at fold line ${s}`);
    arcs.forEach((list, side) => {
      list.forEach(([a, b], i) => {
        if (links.some((l) => l[side] > a && l[side] < b)) problems.push(`a layer runs through the crease at fold line ${s}`);
        for (let k = i + 1; k < list.length; k++) {
          const [c, d] = list[k];
          if ((a < c && c < b && b < d) || (c < a && a < d && d < b)) problems.push(`two creases interlock at fold line ${s}`);
        }
      });
    });
  });
  // 4. Mountains are mountains, valleys are valleys, and marks were honoured.
  cp.assign.forEach((a, e) => {
    const [f, g] = cp.edgeFaces[e];
    if (f < 0 || g < 0 || a === 'F') return;
    const c = state.stacks.find((s) => s.includes(f) && s.includes(g));
    if (!c) { problems.push(`crease ${e} has no overlap`); return; }
    const kind = (c.indexOf(g) > c.indexOf(f)) !== folded.flipped[f] ? 'V' : 'M';
    if (state.assign[e] !== kind || (a !== 'U' && a !== kind)) problems.push(`crease ${e} folds the wrong way`);
  });
  return { ok: problems.length === 0, problems };
}
