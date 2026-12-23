// Proofs that an extent cannot exist, by counting reachable rows and by Q-set parity
// (W. H. Thompson 1886 for Grandsire Triples; R. A. Rankin 1948 in general).
import { factorial } from './row.js';
import { buildGraph } from './compose.js';

function cyclesOfMap(map) {
  const seen = new Uint8Array(map.length);
  const sizes = [];
  for (let i = 0; i < map.length; i++) {
    if (seen[i]) continue;
    let n = 0;
    for (let j = i; !seen[j]; j = map[j]) { seen[j] = 1; n += 1; }
    sizes.push(n);
  }
  return sizes;
}
const tally = (xs) => [...xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => a[0] - b[0]);

/**
 * A touch that came round inside a lead cannot rescue the extent: its length is not a multiple of the
 * lead length, and n! is.
 *
 * Can plain leads and one kind of call give the extent?
 * verdict is 'impossible' (a proof) or 'open' (these arguments do not settle it).
 */
export function extentTheorem(method, call = 'b', custom = {}) {
  const n = method.stage;
  const extent = factorial(n);
  const g = buildGraph(method, { use: call, custom });
  const N = g.bases.length;
  const steps = [`Plain and "${call}" leads reach ${N} different lead heads, whose leads cover ${g.owners.size} of the ${extent} rows.`];
  if (g.owners.size < extent) {
    steps.push(`The other ${extent - g.owners.size} rows can never be rung, so no touch using only these calls is longer than ${g.owners.size}.`);
    return { verdict: 'impossible', argument: 'reach', bound: g.owners.size, leads: N, steps };
  }

  // Rows each lead contains whatever is called at its end.
  const len = g.lengths[0];
  const owner = new Map();
  let disjoint = g.lengths.every((l) => l === len) && N * len === extent;
  const allRows = [];
  for (let b = 0; b < N; b++) allRows.push(g.commonRows(b));
  for (let b = 0; b < N && disjoint; b++) {
    for (const r of allRows[b]) {
      if (owner.has(r)) { disjoint = false; break; }
      owner.set(r, b);
    }
  }
  if (!disjoint) {
    steps.push('Some rows belong to more than one of these leads, so an extent need not use every lead and the parity argument does not apply.');
    return { verdict: 'open', argument: null, bound: extent, leads: N, steps };
  }
  steps.push(`No two of these leads share a fixed row and ${N} x ${len} = ${extent}, so an extent must contain every one of the ${N} leads exactly once.`);

  const P = g.succ.map((s) => s[0]); const X = g.succ.map((s) => s[1]);
  const invP = []; P.forEach((v, i) => { invP[v] = i; });
  const qsets = tally(cyclesOfMap(X.map((v) => invP[v])));
  const courses = cyclesOfMap(P).length;
  const qtext = qsets.map(([s, c]) => `${c} of size ${s}`).join(', ');
  steps.push(`Two leads that would run into the same next lead must be called alike, which ties the leads into Q-sets (${qtext}): each Q-set is called in full or not at all.`);
  if (qsets.some(([s]) => s % 2 === 0)) {
    steps.push('Some Q-sets have even size, so calling one can change the number of separate round blocks by an odd number. Parity does not settle the question.');
    return { verdict: 'open', argument: null, bound: extent, leads: N, qsets, courses, steps };
  }
  steps.push('Calling a Q-set of odd size rearranges the blocks by an even permutation, so the number of separate round blocks stays odd or stays even.');
  steps.push(`With no calls there are ${courses} plain courses, ${courses % 2 ? 'an odd' : 'an even'} number.`);
  if (courses % 2) {
    steps.push('One single block is also odd, so parity does not rule the extent out.');
    return { verdict: 'open', argument: null, bound: extent, leads: N, qsets, courses, steps };
  }
  steps.push(`An extent is one block, and 1 is odd. So it cannot be reached: no true touch with only these calls that ends at a lead end exceeds ${extent - len} rows.`);
  return { verdict: 'impossible', argument: 'parity', bound: extent - len, leads: N, qsets, courses, steps };
}
