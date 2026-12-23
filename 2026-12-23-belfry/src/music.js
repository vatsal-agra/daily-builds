// Music: rows ringers like to hear. Everything is counted, nothing is weighted silently.
import { rounds } from './row.js';

export function namedRows(n) {
  const up = rounds(n);
  const odds = up.filter((b) => b % 2 === 0); const evens = up.filter((b) => b % 2 === 1);
  const half = Math.ceil(n / 2);
  const tittums = [];
  for (let i = 0; i < half; i++) { tittums.push(i); if (half + i < n) tittums.push(half + i); }
  const out = { Backrounds: [...up].reverse(), Queens: [...odds, ...evens], Tittums: tittums };
  if (n % 2 === 0) out.Kings = [...odds].reverse().concat(evens);
  return out;
}

/** Length of the run of consecutive bells (up or down) at one end of the row. */
function runLength(row, fromBack) {
  const n = row.length;
  const at = (i) => (fromBack ? row[n - 1 - i] : row[i]);
  const step = at(1) - at(0);
  if (Math.abs(step) !== 1) return 1;
  let k = 2;
  while (k < n && at(k) - at(k - 1) === step) k++;
  return k;
}

/** Count musical features in rows (arrays). Roll-ups are runs of four or more bells. */
export function musicOf(rows, n) {
  const named = Object.entries(namedRows(n)).map(([k, r]) => [k, r.join()]);
  const out = { frontRuns: 0, backRuns: 0, longestRun: 1, named: Object.fromEntries(named.map(([k]) => [k, 0])), crus: null, score: 0 };
  if (n >= 8) out.crus = 0;
  for (const r of rows) {
    const f = runLength(r, false); const b = runLength(r, true);
    if (f >= 4) out.frontRuns += 1;
    if (b >= 4) out.backRuns += 1;
    out.longestRun = Math.max(out.longestRun, f, b);
    const key = r.join();
    for (const [k, v] of named) if (v === key) out.named[k] += 1;
    // Combination roll-ups: two of 4, 5, 6 followed by the rest of the back bells in order.
    if (n >= 8) {
      let ok = true;
      for (let i = 6; i < n; i++) if (r[i] !== i) { ok = false; break; }
      if (ok && r[4] >= 3 && r[4] <= 5 && r[5] >= 3 && r[5] <= 5) out.crus += 1;
    }
  }
  out.score = out.frontRuns + out.backRuns;
  return out;
}
