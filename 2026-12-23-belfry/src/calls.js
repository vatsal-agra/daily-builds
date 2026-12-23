// Standard bobs and singles. A "call point" says where in the lead a call bites:
// the call's changes replace the ones ending at index `at`.
import { RingingError, SYMBOLS, permute } from './row.js';
import { parseChange, parseNotation } from './notation.js';

const text = (cs) => cs.map((c) => c.text).join('.');

export function isStedman(method) {
  const n = method.stage;
  if (n % 2 === 0 || method.length !== 12) return false;
  return text(method.changes) === text(parseNotation(`3.1.${SYMBOLS[n - 1]}.3.1.3,1`, n));
}

/**
 * Call points and calls for a method.
 * `custom` maps call letters to place notation, e.g. {b: "14", s: "1234"}; several changes are joined by dots.
 */
export function callsFor(method, custom = {}) {
  const { stage: n, changes, length: L } = method;
  const top = SYMBOLS[n - 1];
  let points = [L - 1];
  const spec = {};
  const last = changes[L - 1].text;
  const trebleHunts = method.leadHead[0] === 0;
  const twin = trebleHunts && method.leadHead[1] === 1 && last[0] === '1' && !changes[L - 1].places.includes(1) && L > 3;
  if (n < 4) {
    // Three bells leave no room for a call.
  } else if (isStedman(method)) {
    points = [2, 8];
    if (n > 5) spec.b = SYMBOLS[n - 3];
    spec.s = SYMBOLS.slice(n - 3, n);
  } else if (twin) {
    // Grandsire and its relations: the call covers the last two changes.
    spec.b = n % 2 ? `3.${last}` : `3${top}.${last}`;
    if (n > 5) spec.s = n % 2 ? '3.123' : `3${top}.123${top}`;
    else if (n === 5) spec.s = '3.123';
  } else if (trebleHunts && last[0] === '1' && changes[L - 1].places[0] === 0) {
    spec.b = '14';
    if (parseChange('14', n).text === last) spec.b = n % 2 ? `12${top}` : `1${top}`;
    if (n >= 6) spec.s = '1234'; else if (n === 5) spec.s = '123';
  }
  // Drop a standard call that would change nothing, or that would stop the treble leading.
  for (const [k, v] of Object.entries(spec)) {
    const body = parseNotation(v, n);
    const plain = changes.slice(points[0] + 1 - body.length, points[0] + 1);
    let r = method.leadHead;
    for (let i = plain.length - 1; i >= 0; i--) r = permute(r, plain[i].perm);
    for (const c of body) r = permute(r, c.perm);
    if (text(body) === text(plain) || (trebleHunts && r[0] !== 0)) delete spec[k];
  }
  for (const [k, v] of Object.entries(custom)) if (v) spec[k] = v;

  const calls = {};
  for (const [k, v] of Object.entries(spec)) {
    if (!/^[a-z]$/.test(k) || k === 'p') throw new RingingError(`call name "${k}" must be a single small letter other than p`);
    calls[k] = parseNotation(v, n);
    if (calls[k].length > Math.min(L, points.length > 1 ? 3 : L)) throw new RingingError(`call "${v}" is longer than the lead`);
  }
  return { points, calls, text: Object.fromEntries(Object.entries(calls).map(([k, c]) => [k, text(c)])) };
}
