// Rows are arrays: row[place] = bell, both 0-based. A change is a self-inverse
// permutation of places, applied on the right; relabelling bells acts on the left.

export const SYMBOLS = '1234567890ETABCD';
export const MAX_STAGE = SYMBOLS.length;
export const STAGE_NAMES = {
  3: 'Singles', 4: 'Minimus', 5: 'Doubles', 6: 'Minor', 7: 'Triples', 8: 'Major',
  9: 'Caters', 10: 'Royal', 11: 'Cinques', 12: 'Maximus', 13: 'Sextuples',
  14: 'Fourteen', 15: 'Septuples', 16: 'Sixteen',
};

/** Error whose message is meant for the person at the keyboard. */
export class RingingError extends Error {}

export const rounds = (n) => Array.from({ length: n }, (_, i) => i);
export const formatRow = (r) => r.map((b) => SYMBOLS[b]).join('');
export const isRounds = (r) => r.every((b, i) => b === i);
/** Take the bells of `r` in the order given by `p`. */
export const permute = (r, p) => p.map((i) => r[i]);
export const sameRow = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function invert(p) {
  const q = Array(p.length);
  p.forEach((v, i) => { q[v] = i; });
  return q;
}

export function parseRow(text, stage) {
  const row = [...text.trim().toUpperCase()].map((c) => {
    const i = SYMBOLS.indexOf(c);
    if (i < 0) throw new RingingError(`"${c}" is not a bell; bells are ${SYMBOLS.slice(0, stage || MAX_STAGE)}`);
    return i;
  });
  if (stage && row.length !== stage) throw new RingingError(`row "${text}" has ${row.length} bells, expected ${stage}`);
  if (new Set(row).size !== row.length || Math.max(...row) !== row.length - 1) {
    throw new RingingError(`"${text}" is not a row: each bell must appear exactly once`);
  }
  return row;
}

export function cycles(p) {
  const seen = new Set();
  const out = [];
  for (let i = 0; i < p.length; i++) {
    if (seen.has(i)) continue;
    const c = [];
    for (let j = i; !seen.has(j); j = p[j]) { seen.add(j); c.push(j); }
    out.push(c);
  }
  return out;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export const order = (p) => cycles(p).reduce((l, c) => (l * c.length) / gcd(l, c.length), 1);
/** 0 for an even (in-course) row, 1 for odd. */
export const parity = (p) => cycles(p).reduce((s, c) => (s + c.length - 1) % 2, 0);

export function factorial(n) {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}
