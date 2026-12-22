// Generators for classic and pathological crease patterns.
import { CRANE } from './crane.js';

const seg = (p, q, a) => ({ p, q, a });

function sheet(w, h) {
  return [seg([0, 0], [w, 0], 'B'), seg([w, 0], [w, h], 'B'), seg([w, h], [0, h], 'B'), seg([0, h], [0, 0], 'B')];
}

export function map(cols = 3, rows = 3) {
  const s = sheet(cols, rows);
  for (let i = 1; i < cols; i++) s.push(seg([i, 0], [i, rows], 'U'));
  for (let j = 1; j < rows; j++) s.push(seg([0, j], [cols, j], 'U'));
  return s;
}

export function miura(cols = 6, rows = 5, angle = 60) {
  const s = [], k = 1 / Math.tan((angle * Math.PI) / 180);
  const pt = (i, j) => [i + (j % 2 ? k : 0), j];
  for (let j = 0; j <= rows; j++) for (let i = 0; i < cols; i++) {
    s.push(seg(pt(i, j), pt(i + 1, j), j === 0 || j === rows ? 'B' : (i + j) % 2 ? 'V' : 'M'));
  }
  for (let i = 0; i <= cols; i++) for (let j = 0; j < rows; j++) {
    s.push(seg(pt(i, j), pt(i, j + 1), i === 0 || i === cols ? 'B' : i % 2 ? 'M' : 'V'));
  }
  return s;
}

// n x n tiling of a square twist; neighbouring tiles are mirror images, which
// makes every pleat line up. `phi` turns the central squares (degrees).
export function twist(n = 1, phi = 20, r = 0.3, mark = 'U') {
  const s = sheet(n, n);
  const a = (phi * Math.PI) / 180;
  const c = [0, 1, 2, 3].map((k) => [r * Math.cos(a + (k * Math.PI) / 2), r * Math.sin(a + (k * Math.PI) / 2)]);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const at = ([x, y]) => [i + 0.5 + (i % 2 ? -x : x), j + 0.5 + (j % 2 ? -y : y)];
    for (let k = 0; k < 4; k++) {
      const p = c[k], q = c[(k + 1) % 4];
      s.push(seg(at(p), at(q), mark));
      const out = [[0.5, null], [null, 0.5], [-0.5, null], [null, -0.5]][k];
      for (const v of [p, q]) s.push(seg(at(v), at([out[0] ?? v[0], out[1] ?? v[1]]), mark));
    }
  }
  return s;
}

const T8 = 0.5 * Math.tan(Math.PI / 8);

// The bird base: starting point of the crane. Two opposite corners become the
// long petals (wings), the other two become neck and tail.
export function birdBase() {
  const c = [0.5, 0.5], b = [0.5, T8], r = [1 - T8, 0.5], t = [0.5, 1 - T8], l = [T8, 0.5];
  const k = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const s = sheet(1, 1);
  for (const [p, q] of [[c, b], [c, r], [c, t], [c, l], [k[0], b], [k[0], l], [k[1], b], [k[1], r], [k[2], r], [k[2], t],
    [k[3], t], [k[3], l], [k[1], c], [k[3], c], [l, b], [r, t]]) s.push(seg(p, q, 'U'));
  return s;
}

export function crane() { return CRANE.map(([a, x1, y1, x2, y2]) => seg([x1, y1], [x2, y2], a)); }

// A strip whose end flaps are longer than the panel between them. It has no
// interior vertex at all, so nothing is locally wrong, yet with both folds
// going the same way each flap blocks the other.
export function blockedLetter() {
  return [seg([0, 0], [5, 0], 'B'), seg([5, 0], [5, 2], 'B'), seg([5, 2], [0, 2], 'B'), seg([0, 2], [0, 0], 'B'),
    seg([2, 0], [2, 2], 'V'), seg([3, 0], [3, 2], 'V')];
}

// The same trap with interior vertices, every one of them flawless.
export function jammedMap() {
  const s = [seg([0, 0], [5, 0], 'B'), seg([5, 0], [5, 4], 'B'), seg([5, 4], [0, 4], 'B'), seg([0, 4], [0, 0], 'B')];
  for (const x of [2, 3]) s.push(seg([x, 0], [x, 2], 'V'), seg([x, 2], [x, 4], 'V'));
  s.push(seg([0, 2], [2, 2], 'M'), seg([2, 2], [3, 2], 'V'), seg([3, 2], [5, 2], 'M'));
  return s;
}

const par = (name, value, min, max, step) => ({ name, value, min, max, step });

// name -> { title, note, make, params }. `turn` rotates the folded view.
export const LIBRARY = {
  crane: { title: 'Crane', note: 'The classic, wings up. Derived from the bird base by the program itself.', make: crane, params: [], turn: 90 },
  bird: { title: 'Bird base', note: 'Unmarked: the solver invents the mountains and valleys.', make: birdBase, params: [], turn: 90 },
  miura: { title: 'Miura-ori', note: 'The solar-panel fold: one motion opens the whole sheet.', make: miura, params: [par('columns', 6, 2, 14, 1), par('rows', 5, 2, 14, 1), par('angle', 60, 35, 85, 1)] },
  twist: { title: 'Square twists', note: 'A tessellation with an astronomical number of foldings.', make: twist, params: [par('tiles', 3, 1, 6, 1), par('turn', 20, 5, 40, 1), par('size', 0.3, 0.1, 0.45, 0.05)] },
  map: { title: 'Map', note: 'How many ways can a map fold? Reproduces the published counts.', make: map, params: [par('columns', 3, 2, 8, 1), par('rows', 3, 1, 5, 1)] },
  blank: { title: 'Blank sheet', note: 'Draw creases on the left, or fold it by hand on the right.', make: () => sheet(1, 1), params: [] },
  letter: { title: 'Blocked letter', note: 'Impossible, though no vertex is at fault.', make: blockedLetter, params: [] },
  jammed: { title: 'Jammed map', note: 'Every vertex passes every theorem. The sheet still cannot fold.', make: jammedMap, params: [] },
};
