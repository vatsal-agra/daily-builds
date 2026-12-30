// Which way does a surface face? Worked out from where the tip of a pin's shadow falls at known times.
import { RAD, dot, sunAt, surface, checkPlace, checkRange } from './sun.js';

const predict = (dir, facing, tilt, pin) => {
  const f = surface(facing, tilt), n = dot(dir, f.n);
  return n > 0.02 ? [-pin * dot(dir, f.x) / n, -pin * dot(dir, f.y) / n] : null;
};
/** Where the tip's shadow falls: mm right of and above the pin's foot, seen from in front. */
export const shadowOn = (ms, place, facing, tilt, pin) => { const a = sunAt(ms, place.lat, place.lon); return a.alt > 0 ? predict(a.dir, facing, tilt, pin) : null; };

/** readings: [{ ms, x, y }]. plumb: the surface is known to be a true vertical wall. */
export function findWall({ place, pin, readings, plumb = false }) {
  checkPlace(place); checkRange('pin height', pin, 1, 5000);
  if (!readings.length) throw new Error('no readings given');
  const suns = readings.map((r) => {
    const a = sunAt(r.ms, place.lat, place.lon);
    if (a.alt < 0) throw new Error(`the Sun was below the horizon at reading ${r.name || new Date(r.ms).toISOString()}: check the time, date and place`);
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y)) throw new Error('each reading needs x and y in millimetres');
    return a.dir;
  });
  // Compare directions, not millimetres, so one long evening shadow does not outvote the rest.
  const res = (p) => suns.flatMap((dir, i) => {
    const f = surface(p[0], plumb ? 90 : p[1]), { x, y } = readings[i], L = Math.hypot(x, y, pin), ray = [0, 1, 2].map((k) => (-x * f.x[k] - y * f.y[k] + pin * f.n[k]) / L);
    return [0, 1, 2].map((k) => (ray[k] - dir[k]) / RAD);
  });
  const cost = (p) => res(p).reduce((s, v) => s + v * v, 0);
  const starts = [];
  for (let A = 0; A < 360; A += 10) for (let T = plumb ? 90 : 0; T <= (plumb ? 90 : 180); T += 10) starts.push([[A, T], cost([A, T])]);
  starts.sort((a, b) => a[1] - b[1]);
  const step = (p) => {
    const r = res(p), e = 1e-4, J = [0, 1].map((k) => { const q = [...p]; q[k] += e; return res(q).map((v, i) => (v - r[i]) / e); });
    const a = J[0].reduce((s, v) => s + v * v, 0), b = J[0].reduce((s, v, i) => s + v * J[1][i], 0), c = J[1].reduce((s, v) => s + v * v, 0) + (plumb ? 1 : 0);
    const g = J.map((j) => j.reduce((s, v, i) => s + v * r[i], 0)), D = a * c - b * b;
    return { D, a, b, c, d: [-(c * g[0] - b * g[1]) / D, -(a * g[1] - b * g[0]) / D] };
  };
  let best = null;
  for (const [p0] of starts.slice(0, 8)) {
    let p = [...p0], v = cost(p);
    for (let i = 0; i < 60; i++) {
      const { d, D } = step(p); if (!(Math.abs(D) > 1e-12)) break;
      let k = 1, q, w; do { q = [p[0] + k * d[0], p[1] + k * d[1]]; w = cost(q); k /= 2; } while (w > v && k > 1e-6);
      if (!(w < v)) break; p = q; const gain = v - w; v = w; if (gain < 1e-14) break;
    }
    if (!best || v < best.v) best = { p, v };
  }
  let [facing, tilt] = best.p; if (plumb) tilt = 90;
  tilt = ((tilt % 360) + 360) % 360; if (tilt > 180) { tilt = 360 - tilt; facing += 180; }
  facing = ((facing % 360) + 360) % 360;
  const miss = readings.map((r, i) => { const q = predict(suns[i], facing, tilt, pin); return q ? Math.hypot(q[0] - r.x, q[1] - r.y) : Infinity; });
  // what a 1 mm slip in every reading would do
  const slip = [0, 0];
  readings.forEach((r, i) => { for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const p = [facing, tilt], base = res(p), old = [r.x, r.y]; r.x += dx; r.y += dy; const moved = res(p).map((v, k) => v - base[k]); [r.x, r.y] = old;
    const e = 1e-4, J = [0, 1].map((k) => { const q = [...p]; q[k] += e; return res(q).map((v, j) => (v - base[j]) / e); }), { a, b, c, D } = step(p), g = J.map((j) => j.reduce((s, v, k) => s + v * moved[k], 0));
    slip[0] += ((c * g[0] - b * g[1]) / D) ** 2; slip[1] += ((a * g[1] - b * g[0]) / D) ** 2;
  } });
  const angle = Math.sqrt(best.v / readings.length), warnings = [];
  if (angle > 1) warnings.push(`The readings disagree with each other by about ${angle.toFixed(1)} degrees. Check the times (summer time?), the pin height and which way x and y run.`);
  if (readings.length === 1) warnings.push('One reading cannot reveal its own mistakes. Take another some hours later.');
  return { facing, tilt, miss, angle, slip: [Math.sqrt(slip[0]), plumb ? 0 : Math.sqrt(slip[1])], warnings };
}
