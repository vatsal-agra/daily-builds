// Replays a solution with nothing but sets of cells, one unit step at a time. It shares no
// code with the solver on purpose: it is here to catch the solver lying.
const at = (k) => [k % 64, Math.floor(k / 64) % 64, Math.floor(k / 4096)];
const name = (p) => p[0] + ',' + p[1] + ',' + p[2];

export function checkFit(goal, pieces, fit) {
  const must = new Set(goal.required.map((k) => name(at(k)))), may = new Set([...must, ...goal.optional.map((k) => name(at(k)))]), seen = new Set();
  if (fit.length !== pieces.length) return 'wrong number of pieces';
  for (let i = 0; i < fit.length; i++) {
    for (const k of fit[i]) { const c = name(at(k)); if (seen.has(c)) return `two pieces share cell ${c}`; if (!may.has(c)) return `cell ${c} is outside the shape`; seen.add(c); must.delete(c); }
    if (!congruent(pieces[i].cells.map(at), fit[i].map(at))) return `piece ${i + 1} has changed shape`;
  }
  return must.size ? `${must.size} cells are empty` : '';
}
// Same shape up to turning (not mirroring): try all 48 axis maps, keep those with determinant 1.
function congruent(a, b) {
  if (a.length !== b.length) return false;
  const low = (ps) => [0, 1, 2].map((i) => Math.min(...ps.map((p) => p[i]))), lb = low(b), want = new Set(b.map((p) => name(p.map((v, i) => v - lb[i]))));
  for (const [x, y, z, odd] of [[0, 1, 2, 1], [1, 2, 0, 1], [2, 0, 1, 1], [1, 0, 2, -1], [0, 2, 1, -1], [2, 1, 0, -1]]) for (const sx of [1, -1]) for (const sy of [1, -1]) {
    const sz = odd * sx * sy, t = a.map((p) => [sx * p[x], sy * p[y], sz * p[z]]), l = low(t);
    if (t.every((p) => want.has(name(p.map((v, i) => v - l[i]))))) return true;
  }
  return false;
}

export function checkMoves(fit, moves) {
  const pos = fit.map((c) => c.map(at)); let groups = [fit.map((_, i) => i)];
  for (let n = 0; n < moves.length; n++) {
    const m = moves[n], g = groups.find((x) => m.pieces.every((p) => x.includes(p)));
    if (!g || !m.pieces.length || m.pieces.length >= g.length) return `move ${n + 1} moves pieces that are not together`;
    const rest = g.filter((p) => !m.pieces.includes(p)), wall = new Set(rest.flatMap((p) => pos[p].map(name)));
    const lim = (f, ps) => ps.reduce((v, p) => pos[p].reduce((u, c) => f(u, c[m.axis]), v), f === Math.min ? Infinity : -Infinity);
    const clear = () => (m.sign > 0 ? lim(Math.min, m.pieces) > lim(Math.max, rest) : lim(Math.max, m.pieces) < lim(Math.min, rest));
    for (let s = 0; m.steps ? s < m.steps : !clear(); s++) {
      if (s > 400) return `move ${n + 1} never gets clear`;
      for (const p of m.pieces) for (const c of pos[p]) { c[m.axis] += m.sign; if (wall.has(name(c))) return `move ${n + 1}: piece ${p + 1} hits something after ${s} steps`; }
    }
    if (!m.steps) groups = groups.flatMap((x) => (x === g ? [m.pieces, rest] : [x]));
  }
  const left = groups.filter((g) => g.length > 1).length;
  return left ? `${left} group${left > 1 ? 's are' : ' is'} still together` : '';
}
