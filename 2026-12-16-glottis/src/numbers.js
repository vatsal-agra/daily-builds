// Number → English words.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];

function under1000(n) {
  const out = [];
  const h = Math.floor(n / 100), r = n % 100;
  if (h) out.push(ONES[h], 'hundred');
  if (r) {
    if (r < 20) out.push(ONES[r]);
    else {
      out.push(TENS[Math.floor(r / 10)]);
      if (r % 10) out.push(ONES[r % 10]);
    }
  }
  return out;
}

/** Cardinal number words for a non-negative integer given as a digit string (up to 18 digits). */
export function cardinal(digits) {
  const s = String(digits).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(s)) throw new Error(`not an integer: ${digits}`);
  if (s.length > 18) return digitByDigit(s);
  if (/^0+$/.test(s)) return ['zero'];
  const groups = [];
  for (let i = s.length; i > 0; i -= 3) groups.unshift(Number(s.slice(Math.max(0, i - 3), i)));
  const out = [];
  groups.forEach((g, i) => {
    const scale = SCALES[groups.length - 1 - i];
    if (g) { out.push(...under1000(g)); if (scale) out.push(scale); }
  });
  return out;
}

export function digitByDigit(s) {
  return [...String(s)].filter((c) => /\d/.test(c)).map((c) => (c === '0' ? 'zero' : ONES[Number(c)]));
}

const ORD_IRREG = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

/** Turn the last word of a cardinal into its ordinal form. */
export function ordinalize(words) {
  const w = [...words];
  const last = w[w.length - 1];
  if (ORD_IRREG[last]) w[w.length - 1] = ORD_IRREG[last];
  else if (last.endsWith('y')) w[w.length - 1] = last.slice(0, -1) + 'ieth';
  else w[w.length - 1] = last + 'th';
  return w;
}

export const ordinal = (digits) => ordinalize(cardinal(digits));

/** Year reading: 1984 → nineteen eighty four, 2005 → two thousand five, 1900 → nineteen hundred. */
export function year(n) {
  n = Number(n);
  if (n >= 2000 && n <= 2009) return cardinal(String(n));
  const hi = Math.floor(n / 100), lo = n % 100;
  if (lo === 0) return [...cardinal(String(hi)), 'hundred'];
  const loWords = lo < 10 ? ['oh', ...cardinal(String(lo))] : cardinal(String(lo));
  return [...cardinal(String(hi)), ...loWords];
}

/** Decimal: "3.14" → three point one four */
export function decimal(s) {
  const [i, f] = s.split('.');
  return [...cardinal(i || '0'), 'point', ...digitByDigit(f)];
}

const DENOM = { 2: ['half', 'halves'], 4: ['quarter', 'quarters'] };
/** Fraction: 3/4 → three quarters, 1/2 → one half, 5/8 → five eighths */
export function fraction(num, den) {
  const n = Number(num), d = Number(den);
  const nw = cardinal(num);
  if (DENOM[d]) return [...nw, n === 1 ? DENOM[d][0] : DENOM[d][1]];
  const dw = ordinal(den);
  if (n !== 1) dw[dw.length - 1] += 's';
  return [...nw, ...dw];
}
