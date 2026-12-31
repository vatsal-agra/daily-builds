// Slow, plain versions of the two searches, written separately to check the fast ones.
const P = (k) => [k % 64, Math.floor(k / 64) % 64, Math.floor(k / 4096)];

// Fewest moves until some group is out. Tries every group of pieces at every state, testing
// each unit step for collisions. Returns 0 if nothing ever comes out.
export function bruteLevel(fit, maxStates = 3000) {
  const n = fit.length, cells = fit.map((c) => c.map(P)), span = 40;
  const hit = (at, set) => { const wall = new Set(); for (let i = 0; i < n; i++) if (!(set >> i & 1)) for (const c of cells[i]) wall.add((c[0] + at[i][0] + 200) + 1000 * (c[1] + at[i][1] + 200) + 1e6 * (c[2] + at[i][2] + 200)); for (let i = 0; i < n; i++) if (set >> i & 1) for (const c of cells[i]) if (wall.has((c[0] + at[i][0] + 200) + 1000 * (c[1] + at[i][1] + 200) + 1e6 * (c[2] + at[i][2] + 200))) return true; return false; };
  const key = (at) => at.map((p) => p.map((v, i) => v - at[0][i])).join(';'), start = cells.map(() => [0, 0, 0]), seen = new Set([key(start)]);
  let layer = [start], depth = 0;
  while (layer.length) {
    depth++; const next = [];
    for (const at of layer) for (let set = 1; set < 2 ** n - 1; set++) for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1]) {
      const now = at.map((p) => p.slice());
      for (let s = 1; ; s++) {
        for (let i = 0; i < n; i++) if (set >> i & 1) now[i][axis] += sign;
        if (hit(now, set)) break;
        if (s > span) return depth;
        const k = key(now); if (!seen.has(k)) { seen.add(k); if (seen.size > maxStates) return -1; next.push(now.map((p) => p.slice())); }
      }
    }
    layer = next;
  }
  return 0;
}

// Counts fits by placing pieces in order wherever they go, then dividing out the turns by
// listing each distinct filling in all 24 orientations.
export function bruteFits(goal, pieces, TURNS) {
  const all = goal.required.concat(goal.optional), room = new Set(all), must = goal.required, T = (p, g) => g.map(([a, s]) => s * p[a]), out = new Set(), owner = new Map();
  const low = (ps) => [0, 1, 2].map((i) => Math.min(...ps.map((p) => p[i]))), ids = pieces.map((c) => { let best = null; for (const g of TURNS) { const q = c.map(P).map((p) => T(p, g)), l = low(q), s = q.map((p) => p.map((v, i) => v - l[i]).join()).sort().join(' '); if (best === null || s < best) best = s; } return best; });
  const goalPts = all.map(P), views = TURNS.map((g) => { const q = goalPts.map((p) => T(p, g)), l = low(q); return q.map((p) => { const [x, y, z] = p.map((v, i) => v - l[i]); return x + 64 * y + 4096 * z; }); }).filter((v) => { const lo = low(goalPts), off = lo[0] + 64 * lo[1] + 4096 * lo[2], a = new Set(must), b = new Set(goal.optional); return v.every((k, i) => (i < must.length ? a : b).has(k + off)); });
  const lo = low(goalPts), off = lo[0] + 64 * lo[1] + 4096 * lo[2];
  const place = (i) => {
    if (i === pieces.length) {
      if (!must.every((k) => owner.has(k))) return;
      const names = views.map((v) => { const parts = pieces.map(() => []); all.forEach((k, j) => { if (owner.has(k)) parts[owner.get(k)].push(v[j] + off); }); return parts.map((p, q) => ids[q] + ':' + p.sort((a, b) => a - b)).sort().join('/'); });
      out.add(names.sort()[0]); return;
    }
    const seen = new Set();
    for (const g of TURNS) {
      const q = pieces[i].map(P).map((p) => T(p, g)), l = low(q), base = q.map((p) => p.map((v, a) => v - l[a])), id = base.map((p) => p.join()).sort().join(' '); if (seen.has(id)) continue; seen.add(id);
      for (const [ax, ay, az] of goalPts) {
        const [bx, by, bz] = base[0], ks = base.map(([x, y, z]) => [x + ax - bx, y + ay - by, z + az - bz]);
        if (ks.some((p) => p.some((v) => v < 0 || v > 63))) continue;
        const kk = ks.map(([x, y, z]) => x + 64 * y + 4096 * z); if (!kk.every((k) => room.has(k) && !owner.has(k))) continue;
        for (const k of kk) owner.set(k, i); place(i + 1); for (const k of kk) owner.delete(k);
      }
    }
  };
  place(0); return out.size;
}

// Cuts a box into random connected parts; some cells may be left out.
export function randomParts(rnd, w, d, h, n, dropped = 0) {
  const cells = []; for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) cells.push(x + 64 * y + 4096 * z);
  const free = new Set(cells), parts = [];
  for (let i = 0; i < dropped; i++) free.delete(cells[Math.floor(rnd() * cells.length)]);
  for (let i = 0; i < n && free.size; i++) { const l = [...free], k = l[Math.floor(rnd() * l.length)]; free.delete(k); parts.push([k]); }
  for (let quiet = 0; quiet < 400;) { const p = parts[Math.floor(rnd() * parts.length)], k = p[Math.floor(rnd() * p.length)] + [1, -1, 64, -64, 4096, -4096][Math.floor(rnd() * 6)]; if (free.delete(k)) { p.push(k); quiet = 0; } else quiet++; }
  return { parts: parts.map((p) => p.sort((a, b) => a - b)), empty: [...free] };
}
