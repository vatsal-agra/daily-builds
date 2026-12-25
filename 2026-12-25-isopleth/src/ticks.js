// Graduating a scale: recursive 1-2-5 subdivision, stopping where marks would crowd.
/** Returns [{t, level}] sorted; level 0 is the coarsest. Values are exact multiples, free of drift. */
export function graduate(problem, scale, { min = 1.15, fits } = {}) {
  const v = problem.v[scale.i], eps = 1e-9 * (v.hi - v.lo), inside = t => t >= v.lo - Math.min(eps, v.log ? v.lo * 1e-9 : eps) && t <= v.hi + eps;
  const cache = new Map(), at = t => { const c = Math.min(v.hi, Math.max(v.lo, t)); let p = cache.get(c); if (!p) { p = scale.pos(c); cache.set(c, p); } return p; };
  const gap = (a, b) => { const p = at(a), q = at(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
  const tight = (a, b) => fits ? !fits(at(a), at(b), a, b) : gap(a, b) < min;
  const ticks = new Map(), put = (k, e, level) => { const t = Number(`${k}e${e}`); if (!inside(t)) return; const key = t.toPrecision(12); if (!ticks.has(key)) ticks.set(key, { t: Math.min(v.hi, Math.max(v.lo, t)), level }); };
  let e = Math.ceil(Math.log10(Math.max(Math.abs(v.lo), Math.abs(v.hi)))); if (10 ** e < v.hi - v.lo) e++;
  // interval [k, k+m] * 10^e with mantissa step m in {1,2,5}
  const split = { 1: [10, 5, 2], 2: [10, 4, 2], 5: [10, 5] };
  const go = (k, m, e, level) => {
    const a = k * 10 ** e, b = (k + m) * 10 ** e; if (b < v.lo - eps || a > v.hi + eps || level > 60) return;
    for (const d of split[m]) {
      // children are m/d wide, written as an integer step at exponent e-1 (m/d*10 is integral here)
      const step = m * 10 / d; if (!Number.isInteger(step)) continue;
      const k0 = k * 10, e1 = e - 1; let ok = true, some = false, solid = 0;
      for (let j = 0; j < d; j++) { const p = (k0 + j * step) * 10 ** e1, q = (k0 + (j + 1) * step) * 10 ** e1; if (q <= v.lo + eps || p >= v.hi - eps) continue; some = true; if (p < v.lo - eps || q > v.hi + eps) continue; solid++; if (tight(p, q)) ok = false; }
      if (!some) return;
      if (!ok) continue;
      // steps 1,2,5 stay in the family; a step of 10 at e1 is a step of 1 at e
      const [mm, ee, f] = step >= 10 ? [step / 10, e1 + 1, 10] : [step, e1, 1];
      if (solid === 0 && tight(Math.max(v.lo, a), Math.min(v.hi, b))) return;
      for (let j = 0; j <= d; j++) put(k0 + j * step, e1, level + 1);
      for (let j = 0; j < d; j++) go((k0 + j * step) / f, mm, ee, level + 1);
      return;
    }
    if (k !== 0) return;
    // [0, m] is crowded only near the top (a logarithmic scale): keep what fits of 1, 2, 5 and carry on below 1
    const [marks, ee] = m === 1 ? [[5, 2, 1], e - 1] : [m === 5 ? [2, 1] : [1], e]; let last = b;
    if (tight(Math.max(v.lo, a), Math.min(v.hi, b))) return;
    put(m, e, level + 1);
    for (const q of marks) { const t = q * 10 ** ee; if (t > v.hi + eps || t < v.lo - eps) { if (t > v.hi) last = Infinity; continue; } if (last > v.hi + eps || !tight(t, last)) { put(q, ee, level + 1); if (q === 5 && last === b) go(5, 5, ee, level + 1); if (q === 1 && last === 2 * t) go(1, 1, ee, level + 1); last = t; } }
    go(0, 1, ee, level + 1);
  };
  if (v.lo < 0) go(-1, 1, e, 0); if (v.hi > 0) go(0, 1, e, 0);
  if (inside(0)) put(0, 0, 0);
  const out = [...ticks.values()].sort((a, b) => a.t - b.t); if (!out.length) return out;
  // rank by roundness rather than recursion depth: 10s before 5s before 1s
  const round = t => { if (t === 0) return 99; let k = Math.floor(Math.log10(Math.abs(t)) + 1e-9), n = 0; for (let q = k; q > k - 12; q--) { const m = t / 10 ** q; if (Math.abs(m - Math.round(m)) < 1e-7 * Math.max(1, Math.abs(m))) { n = q; break; } } const m = Math.round(t / 10 ** n); return n + (m % 5 === 0 ? 0.6 : 0) + (Math.abs(m) === 1 ? 0.5 : 0) + (m % 2 === 0 ? 0.1 : 0); };
  out.forEach(o => { o.round = round(o.t); });
  return out;
}
export const tickLabel = t => { const s = String(Number(t.toPrecision(10))); if (Math.abs(t) >= 1e6 || (t !== 0 && Math.abs(t) < 1e-4)) { const [m, e] = t.toExponential().split('e'); return `${Number(Number(m).toPrecision(6))}e${+e}`; } return s.replace('-', '−'); };
