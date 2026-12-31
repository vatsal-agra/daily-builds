// Finds every way to fill the goal with the pieces: exact cover, always branching on the
// tightest spot.
import { TURNS, turns, bounds, shapeId, unpack } from './cells.js';

// rows: [{ items, group }]. Items 0..nPrimary-1 must be covered once, the rest at most once.
// Exactly need[g] rows of each group are used. Calls found(rowNumbers); return true to stop.
export function cover(rows, nPrimary, nItems, need, found, nodeLimit = Infinity) {
  const byItem = Array.from({ length: nItems }, () => []), byGroup = need.map(() => []), dead = new Int32Array(rows.length), size = new Int32Array(nItems), room = new Int32Array(need.length), left = need.slice(), covered = new Uint8Array(nItems), chosen = [];
  rows.forEach((r, i) => { byGroup[r.group].push(i); room[r.group]++; for (const c of r.items) { byItem[c].push(i); size[c]++; } });
  let nodes = 0, stop = false;
  const kill = (r) => { if (dead[r]++ === 0) { room[rows[r].group]--; for (const c of rows[r].items) size[c]--; } };
  const revive = (r) => { if (--dead[r] === 0) { room[rows[r].group]++; for (const c of rows[r].items) size[c]++; } };
  function search() {
    if (stop) return;
    if (++nodes > nodeLimit) { stop = true; return; }
    let best = Infinity, list = null, group = -1;
    for (let c = 0; c < nPrimary; c++) if (!covered[c] && size[c] < best) { best = size[c]; list = byItem[c]; if (!best) return; }
    for (let g = 0; g < need.length; g++) if (left[g]) { const s = room[g] - left[g] + 1; if (s <= 0) return; if (s < best) { best = s; list = byGroup[g]; group = g; } }
    if (!list) { if (found(chosen.slice())) stop = true; return; }
    const skipped = [];
    for (const r of list) {
      if (dead[r]) continue;
      const row = rows[r], g = row.group;
      if (!left[g]) continue;
      left[g]--; chosen.push(r);
      for (const c of row.items) { covered[c] = 1; for (const o of byItem[c]) kill(o); }
      if (!left[g]) for (const o of byGroup[g]) kill(o);
      search();
      if (!left[g]) for (const o of byGroup[g]) revive(o);
      for (const c of row.items) { covered[c] = 0; for (const o of byItem[c]) revive(o); }
      left[g]++; chosen.pop();
      if (stop) break;
      // When filling a group rather than a spot, a row once tried stays out, or the same
      // set of equal pieces would be found in every order.
      if (group >= 0) { kill(r); skipped.push(r); }
    }
    for (const r of skipped) revive(r);
  }
  search();
  return { nodes, complete: nodes <= nodeLimit };
}

// Turns that leave the goal looking the same, as maps from cell to cell.
export function goalSymmetries(goal) {
  const all = goal.required.concat(goal.optional), id = (r, o) => r.slice().sort((a, b) => a - b).join() + '|' + o.slice().sort((a, b) => a - b).join(), base = new Set(all), want = id(goal.required, goal.optional), lo = bounds(all).lo, out = [];
  for (const g of TURNS) {
    const pts = all.map((k) => { const p = unpack(k); return g.map(([a, s]) => s * p[a]); }), m = [0, 1, 2].map((i) => pts.reduce((v, p) => Math.min(v, p[i]), Infinity) - lo[i]);
    const to = pts.map((p) => p[0] - m[0] + 64 * (p[1] - m[1]) + 4096 * (p[2] - m[2]));
    if (!to.every((k) => base.has(k))) continue;
    const n = goal.required.length;
    if (id(to.slice(0, n), to.slice(n)) === want) out.push(new Map(all.map((k, i) => [k, to[i]])));
  }
  return out;
}

// All fits, each a list of cell lists in the order of `pieces`. Two fits that differ only
// by turning the whole thing, or by swapping equal pieces, count once.
export function fits(goal, pieces, { limit = Infinity, nodeLimit = Infinity } = {}) {
  const total = pieces.reduce((s, p) => s + p.cells.length, 0), none = (why) => ({ fits: [], complete: true, nodes: 0, holes: 0, why });
  const holes = goal.required.length + goal.optional.length - total;
  if (total < goal.required.length) return none(`the pieces have ${total} cells; the shape needs at least ${goal.required.length}`);
  if (holes < 0) return none(`the pieces have ${total} cells; the shape has room for ${total + holes}`);
  const all = goal.required.concat(goal.optional), index = new Map(all.map((k, i) => [k, i])), space = bounds(all), groups = new Map();
  pieces.forEach((p, i) => { const id = shapeId(p.cells); if (!groups.has(id)) groups.set(id, { id, cells: p.cells, members: [] }); groups.get(id).members.push(i); });
  const list = [...groups.values()], rows = [], syms = goalSymmetries(goal);
  list.forEach((g, gi) => {
    for (const t of turns(g.cells)) {
      const s = bounds(t).size;
      for (let z = space.lo[2]; z + s[2] - 1 <= space.hi[2]; z++) for (let y = space.lo[1]; y + s[1] - 1 <= space.hi[1]; y++) for (let x = space.lo[0]; x + s[0] - 1 <= space.hi[0]; x++) {
        const d = x + 64 * y + 4096 * z, items = [];
        for (const k of t) { const i = index.get(k + d); if (i === undefined) break; items.push(i); }
        if (items.length === t.length) rows.push({ items, group: gi });
      }
    }
  });
  // Keep one placement per orbit for one single piece: this removes most turned copies early.
  let use = rows;
  if (syms.length > 1) {
    let best = null;
    list.forEach((g, gi) => {
      if (g.members.length > 1) return;
      const mine = rows.map((r, i) => i).filter((i) => rows[i].group === gi), name = new Map(mine.map((i) => [rows[i].items.map((c) => all[c]).sort((a, b) => a - b).join(), i])), drop = new Set();
      for (const i of mine) { if (drop.has(i)) continue; for (const s of syms) { const j = name.get(rows[i].items.map((c) => s.get(all[c])).sort((a, b) => a - b).join()); if (j > i) drop.add(j); } }
      if (!best || drop.size > best.size) best = drop;
    });
    if (best && best.size) use = rows.filter((_, i) => !best.has(i));
  }
  const seen = new Set(), out = [];
  const canon = (chosen) => {

    const names = syms.map((s) => chosen.map((r) => use[r].group + ':' + use[r].items.map((c) => s.get(all[c])).sort((a, b) => a - b).join()).sort().join('/'));
    return names.reduce((a, b) => (a < b ? a : b));
  };
  const res = cover(use, goal.required.length, all.length, list.map((g) => g.members.length), (chosen) => {
    const id = canon(chosen);
    if (seen.has(id)) return false;
    seen.add(id);
    const next = list.map(() => 0), fit = new Array(pieces.length);
    for (const r of chosen.slice().sort((a, b) => a - b)) { const g = use[r].group; fit[list[g].members[next[g]++]] = use[r].items.map((c) => all[c]).sort((a, b) => a - b); }
    out.push(fit);
    return out.length >= limit;
  }, nodeLimit);
  return { fits: out, complete: res.complete && out.length < limit, nodes: res.nodes, holes, why: out.length ? '' : res.complete ? 'the pieces cannot fill the shape' : 'search stopped at its limit' };
}
