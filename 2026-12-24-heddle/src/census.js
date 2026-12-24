import { HeddleError } from './draft.js';
import { holdsTogether } from './structure.js';
import { satinCounters } from './library.js';

/** Count, by building every one of them, the ends x picks interlacements that hold together. */
export function countByTrial(ends, picks) {
  if (ends * picks > 20) throw new HeddleError('Counting one by one is limited to 20 crossings (such as 4 x 5).');
  let held = 0;
  const D = Array.from({ length: picks }, () => new Uint8Array(ends));
  for (let x = 0; x < 2 ** (ends * picks); x++) {
    for (let i = 0; i < ends * picks; i++) D[Math.floor(i / ends)][i % ends] = (x >> i) & 1;
    if (holdsTogether(D)) held++;
  }
  return held;
}

/**
 * The same count by a recurrence, for any size. Look at the top of the cloth. Either some end lies over every pick,
 * or some pick lies over every end (never both), or the top layer is a woven piece of a ends and b picks that lies
 * over everything else, and what is left is arbitrary. The first two are easy to count, so
 *    2^(mn) = topEnds + topPicks + sum over (a, b) of C(m,a) C(n,b) held(a,b) 2^((m-a)(n-b)).
 */
export function heldByFormula(ends, picks, memo = new Map()) {
  const key = `${ends},${picks}`;
  if (memo.has(key)) return memo.get(key);
  const m = BigInt(ends), n = BigInt(picks), two = 2n;
  let v = two ** (m * n);
  v -= two ** (m * n) - (two ** n - 1n) ** m;  // some end over every pick
  v -= two ** (m * n) - (two ** m - 1n) ** n;  // some pick over every end
  for (let a = 1; a <= ends; a++) for (let b = 1; b <= picks; b++) {
    if (a === ends && b === picks) continue;
    v -= choose(ends, a) * choose(picks, b) * heldByFormula(a, b, memo) * two ** BigInt((ends - a) * (picks - b));
  }
  memo.set(key, v);
  return v;
}
function choose(n, k) { let r = 1n; for (let i = 1; i <= k; i++) r = r * BigInt(n - i + 1) / BigInt(i); return r; }

/** Different n-shaft twills, counting a twill, its mirror image and its reverse side as one. */
export function twillList(n) {
  if (n > 16) throw new HeddleError('Twills are listed for up to 16 shafts.');
  const seen = new Set(), out = [];
  const full = 2 ** n - 1;
  for (let x = 1; x < full; x++) {
    if (seen.has(x)) continue;
    const line = Array.from({ length: n }, (_, i) => (x >> i) & 1);
    // is the true repeat shorter than n?
    let own = true;
    for (let p = 1; p < n && own; p++) if (n % p === 0 && line.every((v, i) => v === line[(i + p) % n])) own = false;
    for (const l of [line, line.slice().reverse()]) for (let r = 0; r < n; r++) {
      let y = 0;
      for (let i = 0; i < n; i++) y |= l[(i + r) % n] << i;
      seen.add(y); seen.add(full & ~y);
    }
    if (own) out.push(line);
  }
  return out.map(line => {
    const s = line.findIndex((v, i) => v && !line[(i + n - 1) % n]);
    const parts = [];
    for (let i = 0; i < n; i++) { const v = line[(s + i) % n]; if (i && v === line[(s + i - 1) % n]) parts[parts.length - 1]++; else parts.push(1); }
    return parts.join('/');
  });
}

export function satinTable(from = 3, to = 16) {
  return Array.from({ length: to - from + 1 }, (_, i) => ({ shafts: from + i, counters: satinCounters(from + i) }));
}
