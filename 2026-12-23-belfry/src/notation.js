// Place notation. "-" (or x) means every pair crosses; "14" means the bells in
// 1sts and 4ths stay put and the rest cross in pairs. A comma joins two blocks
// that are each rung forwards then backwards about their last change.
import { SYMBOLS, MAX_STAGE, RingingError } from './row.js';

const makeChange = (stage, places) => {
  const perm = [];
  for (let i = 0; i < stage;) {
    if (places.includes(i)) { perm.push(i); i += 1; } else { perm.push(i + 1, i); i += 2; }
  }
  return { perm, places, text: places.length ? places.map((p) => SYMBOLS[p]).join('') : '-' };
};

/** Parse a single change such as "14", "-" or "1T". Implied external places are filled in. */
export function parseChange(text, stage) {
  if (/^[-xX]$/.test(text)) {
    if (stage % 2) throw new RingingError(`"${text}" needs an even number of bells, but there are ${stage}`);
    return makeChange(stage, []);
  }
  const places = [...text.toUpperCase()].map((c) => {
    const p = SYMBOLS.indexOf(c);
    if (p < 0) throw new RingingError(`"${c}" is not a place`);
    if (p >= stage) throw new RingingError(`place ${c} does not exist on ${stage} bells`);
    return p;
  });
  for (let i = 1; i < places.length; i++) {
    if (places[i] <= places[i - 1]) throw new RingingError(`places must rise from left to right in "${text}"`);
  }
  if (places[0] % 2 === 1) places.unshift(0);
  if ((stage - 1 - places[places.length - 1]) % 2 === 1) places.push(stage - 1);
  for (let i = 1; i < places.length; i++) {
    if ((places[i] - places[i - 1] - 1) % 2) {
      throw new RingingError(`"${text}" leaves an odd number of bells between ${SYMBOLS[places[i - 1]]} and ${SYMBOLS[places[i]]}, so they cannot pair up`);
    }
  }
  return makeChange(stage, places);
}

function tokenise(block) {
  const out = [];
  for (const m of block.matchAll(/[-xX]|[^-xX.]+|\.+/g)) {
    if (m[0][0] === '.') {
      if (m[0].length > 1) throw new RingingError('two dots in a row in the place notation');
      continue;
    }
    out.push(m[0]);
  }
  return out;
}

/** Parse full place notation into a list of changes (one lead). */
export function parseNotation(text, stage) {
  if (!Number.isInteger(stage) || stage < 3 || stage > MAX_STAGE) {
    throw new RingingError(`stage must be between 3 and ${MAX_STAGE} bells`);
  }
  const clean = text.replace(/\s+/g, '');
  if (!clean) throw new RingingError('empty place notation');
  const blocks = clean.split(',');
  const out = [];
  for (const raw of blocks) {
    const mark = /^[&+]/.test(raw) ? raw[0] : '';
    const changes = tokenise(raw.slice(mark.length)).map((t) => parseChange(t, stage));
    if (!changes.length) throw new RingingError('empty block in the place notation (stray comma?)');
    const mirrored = mark === '&' || (mark === '' && blocks.length > 1);
    out.push(...changes, ...(mirrored ? changes.slice(0, -1).reverse() : []));
  }
  return out;
}

/** Join changes, using dots only where two sets of places would run together. */
export function joinChanges(changes) {
  let s = '';
  changes.forEach((c, i) => {
    if (i && c.text !== '-' && changes[i - 1].text !== '-') s += '.';
    s += c.text;
  });
  return s;
}

const isPalindrome = (a) => a.every((c, i) => c.text === a[a.length - 1 - i].text);

/** Shortest conventional form: "A,B" when the lead is a pair of palindromes. */
export function formatNotation(changes) {
  const n = changes.length;
  // Lead-end symmetry first, then Grandsire-style, then any other split.
  const splits = [n - 1, 1, ...Array.from({ length: Math.max(0, n - 3) }, (_, i) => i + 2)];
  for (const k of splits) {
    if (k < 1 || k >= n || k % 2 === 0 || (n - k) % 2 === 0) continue;
    const a = changes.slice(0, k);
    const b = changes.slice(k);
    if (isPalindrome(a) && isPalindrome(b)) {
      return `${joinChanges(a.slice(0, (k + 1) / 2))},${joinChanges(b.slice(0, (n - k + 1) / 2))}`;
    }
  }
  return joinChanges(changes);
}
