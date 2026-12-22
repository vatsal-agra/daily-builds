// SVG output shared by the CLI and the studio. Colours can be CSS variables.
export const THEME = {
  front: '#c8452f', back: '#f6efe0', ink: '#2a2320', paper: '#fbf7ec',
  M: '#c8452f', V: '#2b5f9e', B: '#2a2320', F: '#b9ad98', U: '#8a6fb0', bad: '#e0a100', xray: '#2b5f9e', xrayInk: '#2a2320',
};
const DASH = { M: '', V: '6 4', B: '', F: '2 4', U: '1 5' };
const r = (x) => +x.toFixed(3);

function frame(points, size, pad) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = (size - 2 * pad) / (Math.max(x1 - x0, y1 - y0) || 1);
  const ox = (size - k * (x1 - x0)) / 2, oy = (size - k * (y1 - y0)) / 2;
  return {
    to: ([x, y]) => [r(ox + k * (x - x0)), r(size - oy - k * (y - y0))],
    from: ([x, y]) => [(x - ox) / k + x0, (size - oy - y) / k + y0],
    k,
  };
}

const svg = (size, body, label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label}">${body}</svg>`;

export function patternFrame(cp, size = 640, pad = 24) { return frame(cp.V, size, pad); }

export function renderPattern(cp, { size = 640, pad = 24, theme = THEME, failures = [], highlight = [], assign = cp.assign, bare = false } = {}) {
  const f = patternFrame(cp, size, pad);
  const pts = (loop) => loop.map((v) => f.to(cp.V[v]).join(',')).join(' ');
  let s = cp.faces.map((loop) => `<polygon points="${pts(loop)}" fill="${theme.paper}" stroke="${theme.paper}" stroke-width=".5"/>`).join('');
  const line = (e, extra) => {
    const [a, b] = cp.E[e].map((v) => f.to(cp.V[v]));
    return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" ${extra}/>`;
  };
  for (const e of highlight) s += line(e, `stroke="${theme.bad}" stroke-width="10" stroke-linecap="round" opacity=".55"`);
  cp.E.forEach((_, e) => {
    const a = assign[e];
    const guess = cp.assign[e] === 'U' && a !== 'U';
    s += line(e, `data-e="${e}" stroke="${theme[a]}" stroke-width="${a === 'B' ? 2.5 : 2}" stroke-linecap="round"${DASH[a] ? ` stroke-dasharray="${DASH[a]}"` : ''}${guess ? ' opacity=".75"' : ''}`);
  });
  for (const x of failures) {
    const [cx, cy] = f.to(x.at);
    s += `<circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="${theme.bad}" stroke-width="4" data-v="${x.v}"><title>${x.message}</title></circle>`;
  }
  return bare ? s : svg(size, s, 'Crease pattern');
}

// The folded sheet as the viewer sees it: optionally turned (degrees,
// clockwise) and, from behind, mirrored.
export function foldedFrame(overlay, back, size = 640, pad = 32, turn = 0) {
  const a = (-turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), m = back ? -1 : 1;
  const spin = ([x, y]) => [m * (c * x - s * y), s * x + c * y];
  const f = frame(overlay.V.map(spin), size, pad);
  return {
    to: (p) => f.to(spin(p)),
    from: (p) => { const q = f.from(p), x = m * q[0]; return [c * x + s * q[1], -s * x + c * q[1]]; },
    k: f.k,
  };
}

export function maxDepth(state) { return Math.max(0, ...state.stacks.map((s) => s.length)); }

// view: 'front' | 'back' | 'xray'. peel removes that many layers everywhere.
export function renderFolded(folded, overlay, state, { size = 640, pad = 32, theme = THEME, view = 'front', peel = 0, turn = 0, bare = false } = {}) {
  const back = view === 'back', xray = view === 'xray';
  const f = foldedFrame(overlay, back, size, pad, turn);
  const top = state.stacks.map((s) => (peel >= s.length ? -1 : back ? s[peel] : s[s.length - 1 - peel]));
  const depth = maxDepth(state) || 1;
  let s = '';
  overlay.cells.forEach((c, i) => {
    const pts = c.poly.map((p) => f.to(p).join(',')).join(' ');
    if (xray) {
      const o = r(0.12 + 0.78 * (state.stacks[i].length / depth));
      s += `<polygon points="${pts}" fill="${theme.xray}" fill-opacity="${o}" data-c="${i}"><title>${state.stacks[i].length} layers</title></polygon>`;
      return;
    }
    if (top[i] < 0) return;
    const fill = folded.flipped[top[i]] !== back ? theme.back : theme.front;
    s += `<polygon points="${pts}" fill="${fill}" stroke="${fill}" stroke-width="1.6" stroke-linejoin="round" data-c="${i}" data-f="${top[i]}"/>`;
  });
  overlay.E.forEach(([a, b], e) => {
    const [l, q] = overlay.edgeCells[e];
    const fl = l < 0 ? -1 : top[l], fr = q < 0 ? -1 : top[q];
    if (!xray && fl === fr) return;
    const [p, t] = [f.to(overlay.V[a]), f.to(overlay.V[b])];
    s += `<line x1="${p[0]}" y1="${p[1]}" x2="${t[0]}" y2="${t[1]}" stroke="${xray ? theme.xrayInk : theme.ink}" stroke-width="${xray ? 0.8 : fl < 0 || fr < 0 ? 2 : 1.3}" stroke-linecap="round"${xray ? ' opacity=".5"' : ''}/>`;
  });
  return bare ? s : svg(size, s, `Folded model, ${view} view`);
}
