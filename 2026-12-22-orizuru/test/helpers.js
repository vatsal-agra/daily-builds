import { flatSheet, foldAll } from '../src/handfold.js';
import { PatternError } from '../src/pattern.js';

export function random(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

// A sheet folded n times along random lines, with its true layer order.
export function handFolded(rnd, n) {
  let s = flatSheet();
  for (let i = 0; i < n; i++) {
    const Q = s.folded.P, a = Q[Math.floor(rnd() * Q.length)], b = Q[Math.floor(rnd() * Q.length)];
    const c = [(a[0] + b[0]) / 2 + rnd() * 0.1, (a[1] + b[1]) / 2], t = rnd() * 2 * Math.PI;
    try {
      s = foldAll(s.cp, s.folded, s.above, c, [c[0] + Math.cos(t), c[1] + Math.sin(t)], rnd() < 0.5 ? 'valley' : 'mountain');
    } catch (e) { if (!(e instanceof PatternError)) throw e; }
  }
  return s;
}
