// Move the hands until no two balls collide.
import { buildMotion, clearances, DEFAULTS, LIMITS } from './physics.js';

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * Local search over where each throw leaves, where each catch is made and how far forward
 * each hand works. Keeps the change small. `clean` is measured by clearances(), never assumed.
 */
export function tune(c, options = {}, { margin = 0.015, budget = 1500, seed = 1, timeLimit = 20000 } = {}) {
  const o = { ...DEFAULTS, ...options };
  const rand = rng(seed); const started = Date.now();
  const spent = { evals: 0 };
  const score = (dwell, off) => {
    spent.evals++;
    const near = clearances(buildMotion(c, { ...o, dwell }, off), { below: margin }).filter((h) => !h.pair || h.clearance < 0);
    let bad = 0; for (const h of near) bad += ((margin - h.clearance) / 0.01) ** 2;
    let move = 0; for (const k in off) move += (off[k].throw ** 2 + off[k].catch ** 2 + 2 * off[k].z ** 2) * 4;
    return { value: bad * 10 + move, bad, near, worst: near.length ? near[0].clearance : margin };
  };
  const probe = buildMotion(c, o);
  const keys = [...new Set([...probe.events.values()].filter((e) => e.out.length).map((e) => e.key))];
  const zero = () => Object.fromEntries(keys.map((k) => [k, { throw: 0, catch: 0, z: 0 }]));
  const clamp = (v, [lo, hi], base) => Math.max(lo - base, Math.min(hi - base, v));
  const before = score(o.dwell, zero());
  const throwKey = (id) => c.throws[id].key;
  const landKey = (id) => c.throws[c.throws[id].next].key;

  const attempt = (dwell, tries) => {
    let off = zero(); let cur = score(dwell, off); let step = 0.12; let stale = 0;
    for (let n = 0; n < tries && Date.now() - started < timeLimit; n++) {
      if (cur.bad === 0 && step < 0.012) break;
      const next = structuredClone(off);
      // Mostly move the hands involved in the current trouble.
      let k; let field;
      if (cur.near.length && rand() < 0.8) {
        const h = cur.near[Math.floor(rand() * Math.min(cur.near.length, 4))]; const id = h.throws[rand() < 0.5 ? 0 : 1];
        if (rand() < 0.5) { k = throwKey(id); field = 'throw'; } else { k = landKey(id); field = 'catch'; }
        if (rand() < 0.25) field = 'z';
      } else { k = keys[Math.floor(rand() * keys.length)]; field = ['throw', 'catch', 'z'][Math.floor(rand() * 3)]; }
      if (cur.bad === 0) next[k][field] *= rand() < 0.4 ? 0 : 0.6; // tidy up: undo needless movement
      else next[k][field] += (rand() * 2 - 1) * step;
      const q = next[k];
      q.throw = clamp(q.throw, LIMITS.throwX, o.throwX); q.catch = clamp(q.catch, LIMITS.catchX, o.catchX); q.z = clamp(q.z, LIMITS.z, 0);
      const s = score(dwell, next);
      if (s.value < cur.value - 1e-9) { off = next; cur = s; stale = 0; } else if (++stale > 25) { step = step < 0.012 ? 0.12 : step * 0.6; stale = 0; if (cur.bad === 0 && step < 0.03) break; }
    }
    return { off, s: cur, dwell };
  };
  let best = { off: zero(), s: before, dwell: o.dwell };
  if (before.bad > 0) {
    const dwells = [o.dwell, o.dwell, ...[1.1, 1.5, 0.9, 1.6].filter((d) => Math.abs(d - o.dwell) > 0.05)];
    for (const d of dwells) {
      const r = attempt(d, Math.ceil(budget / dwells.length));
      if (r.s.worst > best.s.worst || (r.s.bad === 0 && best.s.bad > 0)) best = r;
      if (best.s.bad === 0) break;
    }
  }
  for (const k of Object.keys(best.off)) for (const f of ['throw', 'catch', 'z']) best.off[k][f] = Math.round(best.off[k][f] * 1000) / 1000;
  const final = clearances(buildMotion(c, { ...o, dwell: best.dwell }, best.off));
  const worst = final.length ? final[0].clearance : Infinity;
  return { offsets: best.off, options: { ...options, dwell: best.dwell }, before: before.near.length ? before.worst : null, clearance: worst, clean: worst >= 0, evaluations: spent.evals };
}
