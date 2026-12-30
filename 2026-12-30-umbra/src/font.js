// A single-line engraving alphabet, drawn for this project so that SVG, PDF and screen agree
// and a laser or router can follow it. Capitals are 10 units high.
// Each stroke is either points "x y x y ..." or an arc "@ cx cy rx ry from to" in degrees, anticlockwise.

const GLYPHS = {
  A: [7.4, '0 0 3.7 10 7.4 0', '1.3 3.5 6.1 3.5'], B: [6, '0 0 0 10 3 10', '@ 3 7.7 2.3 2.3 90 -90', '0 5.4 3.2 5.4', '@ 3.2 2.7 2.7 2.7 90 -90', '3.2 0 0 0'],
  C: [7.6, '@ 5 5 5 5 55 305'], D: [7.4, '3 0 0 0 0 10 3 10', '@ 3 5 4.4 5 90 -90'], E: [5.2, '5.2 0 0 0 0 10 5.2 10', '0 5.3 4.4 5.3'],
  F: [5, '0 0 0 10 5 10', '0 5.3 4.2 5.3'], G: [8.4, '@ 5 5 5 5 50 335', '9.53 2.9 8.4 4.6 5.6 4.6'], H: [7, '0 0 0 10', '7 0 7 10', '0 5.3 7 5.3'],
  I: [0.4, '0.2 0 0.2 10'], J: [3.6, '3.6 10 3.6 2.4', '@ 1.4 2.4 2.2 2.4 0 -120'], K: [6.4, '0 0 0 10', '6.2 10 0 4.2', '2.2 6.2 6.4 0'],
  L: [4.8, '0 10 0 0 4.8 0'], M: [8.6, '0 0 0.9 10 4.3 2 7.7 10 8.6 0'], N: [7.4, '0 0 0 10 7.4 0 7.4 10'], O: [9.4, '@ 4.7 5 4.7 5 0 360'],
  P: [5.6, '0 0 0 10 3 10', '@ 3 7.4 2.6 2.6 90 -90', '3 4.8 0 4.8'], Q: [9.4, '@ 4.7 5 4.7 5 0 360', '5.6 2.6 9.2 -1'], R: [6.2, '0 0 0 10 3 10', '@ 3 7.4 2.6 2.6 90 -90', '3 4.8 0 4.8', '2.8 4.8 6.2 0'],
  S: [5.4, '@ 2.8 7.6 2.4 2.4 40 270', '@ 2.8 2.6 2.6 2.6 90 -145'], T: [6.6, '0 10 6.6 10', '3.3 10 3.3 0'], U: [7, '0 10 0 3.5', '@ 3.5 3.5 3.5 3.5 180 360', '7 3.5 7 10'],
  V: [7.4, '0 10 3.7 0 7.4 10'], W: [11, '0 10 2.8 0 5.5 9 8.2 0 11 10'], X: [6.6, '0 0 6.6 10', '0 10 6.6 0'], Y: [6.8, '0 10 3.4 5 6.8 10', '3.4 5 3.4 0'], Z: [6.4, '0 10 6.4 10 0 0 6.4 0'],
  0: [6.4, '@ 3.2 5 3.2 5 0 360'], 1: [3.2, '0 7.8 2.4 10 2.4 0'], 2: [5.8, '@ 2.8 7.2 2.8 2.8 165 -35', '5.1 5.6 0 0 5.8 0'], 3: [5.6, '@ 2.6 7.6 2.4 2.4 150 -90', '@ 2.6 2.6 2.8 2.6 90 -150'],
  4: [6.4, '4.8 0 4.8 10 0 3 6.4 3'], 5: [5.8, '5.2 10 0.9 10 0.4 5.3', '@ 2.7 3.2 3 3.2 130 -145'], 6: [6, '@ 3 3.1 3 3.1 0 360', '4.7 10 0.55 4.9'], 7: [5.8, '0 10 5.8 10 1.8 0'],
  8: [5.6, '@ 2.8 7.7 2.3 2.3 0 360', '@ 2.8 2.7 2.8 2.7 0 360'], 9: [6, '@ 3 6.9 3 3.1 0 360', '1.3 0 5.45 5.1'],
  '.': [0.6, '0 0 0.6 0 0.6 0.6 0 0.6 0 0'], ',': [0.8, '0.6 0.6 0 -1.6'], ':': [0.6, '0 2 0.6 2 0.6 2.6 0 2.6 0 2', '0 6.4 0.6 6.4 0.6 7 0 7 0 6.4'], '-': [3.4, '0 4.6 3.4 4.6'], '+': [5, '0 4.6 5 4.6', '2.5 7.1 2.5 2.1'],
  '/': [4.4, '0 -1 4.4 11'], "'": [0.4, '0.4 10 0 7.6'], '"': [2, '0.4 10 0.2 7.6', '1.8 10 1.6 7.6'], '°': [2.8, '@ 1.4 8.6 1.4 1.4 0 360'], '(': [2, '@ 5 5 5 7.4 125 235'], ')': [2, '@ -3 5 5 7.4 -55 55'],
  '&': [7.4, '7.4 0 1.5 7', '@ 2.9 8 1.75 2 215 -40', '4.2 6.7 1.2 4.5', '@ 2.6 2.4 2.6 2.4 125 330', '4.85 1.2 6.9 4.4'], '=': [5, '0 3.4 5 3.4', '0 6 5 6'], '?': [5, '@ 2.4 7.6 2.4 2.4 160 -60', '3.6 5.5 2.4 4.2 2.4 2.8', '2.4 0.5 2.4 0'], '!': [0.4, '0.2 10 0.2 3', '0.2 0.5 0.2 0'], ' ': [3],
};
const GAP = 2;

function strokes(g) {
  return g.slice(1).map((s) => {
    if (s[0] !== '@') { const v = s.split(' ').map(Number), p = []; for (let i = 0; i < v.length; i += 2) p.push([v[i], v[i + 1]]); return p; }
    const [cx, cy, rx, ry, a, b] = s.slice(2).split(' ').map(Number), n = Math.max(4, Math.ceil(Math.abs(b - a) / 15)), p = [];
    for (let i = 0; i <= n; i++) { const t = (a + (b - a) * i / n) * Math.PI / 180; p.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    return p;
  });
}
const SHAPES = Object.fromEntries(Object.entries(GLYPHS).map(([k, g]) => [k, { w: g[0], strokes: strokes(g) }]));

/** Text as the font can draw it: capitals, accents dropped, anything else a question mark. */
export const plain = (s) => [...String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[–—−]/g, '-').replace(/[’‘]/g, "'").toUpperCase()].map((c) => (SHAPES[c] ? c : '?')).join('');

export function textWidth(s, size) { const t = plain(s); let w = 0; for (const c of t) w += SHAPES[c].w + GAP; return Math.max(0, w - GAP) * size / 10; }

/** Strokes for text centred on (x, y), capitals `size` high, turned by `turn` radians. */
export function text(s, x, y, size, turn = 0) {
  const k = size / 10, c = Math.cos(turn), n = Math.sin(turn), out = [];
  let at = -textWidth(s, size) / 2;
  for (const ch of plain(s)) {
    const g = SHAPES[ch];
    for (const line of g.strokes) out.push(line.map(([u, v]) => { const a = at + u * k, b = (v - 5) * k; return [x + a * c - b * n, y + a * n + b * c]; }));
    at += (g.w + GAP) * k;
  }
  return out;
}

/** The rectangle text occupies, as corners, with some clear space around it. */
export function textBox(s, x, y, size, turn = 0, pad = 0) {
  const w = textWidth(s, size) / 2 + pad, h = size / 2 + pad, c = Math.cos(turn), n = Math.sin(turn);
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, b]) => [x + a * c - b * n, y + a * n + b * c]);
}
/** Do two convex polygons overlap? */
export function overlap(p, q) {
  for (const poly of [p, q]) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], nx = b[1] - a[1], ny = a[0] - b[0];
    const f = (v) => nx * v[0] + ny * v[1], P = p.map(f), Q = q.map(f);
    if (Math.max(...P) <= Math.min(...Q) || Math.max(...Q) <= Math.min(...P)) return false;
  }
  return true;
}

export function roman(n) { let s = ''; for (const [v, r] of [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (n >= v) { s += r; n -= v; } return s; }

// 5 x 7 dot letters for the light clock, one number per row, most significant bit on the left.
const DOTS = {
  0: [14, 17, 17, 17, 17, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17], Y: [17, 17, 17, 10, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  ':': [0, 12, 12, 0, 12, 12, 0], '!': [4, 4, 4, 4, 4, 0, 4], '?': [14, 17, 1, 2, 4, 0, 4], '-': [0, 0, 0, 31, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12], ' ': [0, 0, 0, 0, 0, 0, 0],
};
/** Is a dot lit? Row 0 is the top. */
export const dotLit = (ch, row, col) => ((DOTS[ch][row] >> (4 - col)) & 1) === 1;
export const dotChars = Object.keys(DOTS);
