// Intelligent Driver Model (Treiber, Hennecke & Helbing, Phys. Rev. E 62, 2000)
// plus its analytic equilibrium and Wilson's linear string-stability test.
//
//   dv/dt = a [ 1 - (v/v0)^δ - (s*(v,Δv)/s)^2 ],   s* = s0 + max(0, vT + vΔv/(2√(ab)))
//
// Δv = v - v_leader is the approach rate (positive when closing in).

export const DELTA = 4;

/** Parameter presets (SI units). Highway values follow Treiber & Kesting, "Traffic Flow Dynamics", Table 11.2. */
export const PRESETS = {
  car:   { v0: 120 / 3.6, T: 1.5, s0: 2.0, a: 1.0, b: 1.5, len: 5,  bsafe: 4 },
  truck: { v0: 80 / 3.6,  T: 1.7, s0: 2.0, a: 0.6, b: 1.5, len: 12, bsafe: 3 },
  city:  { v0: 50 / 3.6,  T: 1.2, s0: 2.0, a: 1.5, b: 2.0, len: 5,  bsafe: 4 },
};

export function validateParams(p, label = 'IDM parameters') {
  for (const k of ['v0', 'T', 's0', 'a', 'b']) {
    if (typeof p[k] !== 'number' || !Number.isFinite(p[k])) throw new Error(`${label}: '${k}' must be a finite number`);
  }
  if (p.v0 <= 0) throw new Error(`${label}: v0 must be > 0`);
  if (p.T < 0) throw new Error(`${label}: T must be >= 0`);
  if (p.s0 < 0) throw new Error(`${label}: s0 must be >= 0`);
  if (p.a <= 0) throw new Error(`${label}: a must be > 0`);
  if (p.b <= 0) throw new Error(`${label}: b must be > 0`);
  return p;
}

/** Desired dynamic gap s*. */
export function desiredGap(p, v, dv) {
  return p.s0 + Math.max(0, v * p.T + (v * dv) / (2 * Math.sqrt(p.a * p.b)));
}

/** Free-road acceleration term. v0eff lets a speed limit override the driver's v0. */
export function freeAccel(p, v, v0eff = p.v0) {
  return p.a * (1 - Math.pow(Math.max(v, 0) / v0eff, DELTA));
}

/**
 * IDM acceleration. gap = bumper-to-bumper distance to the leader (Infinity if none).
 * The minimum gap is floored at 1 cm so an (illegal) overlap gives maximal braking, never NaN.
 */
export function accel(p, v, gap, dv, v0eff = p.v0) {
  const free = freeAccel(p, v, v0eff);
  if (!Number.isFinite(gap)) return free;
  const s = Math.max(gap, 0.01);
  const ss = desiredGap(p, v, dv);
  return free - p.a * (ss / s) * (ss / s);
}

/** Equilibrium gap s_e(v) (bumper-to-bumper) at steady speed v < v0. */
export function eqGap(p, v) {
  if (v <= 0) return p.s0;
  const r = 1 - Math.pow(v / p.v0, DELTA);
  if (r <= 0) return Infinity;
  return (p.s0 + v * p.T) / Math.sqrt(r);
}

/** Equilibrium speed for a given gap (inverse of eqGap), by bisection to 1e-12 m/s. */
export function eqSpeed(p, gap) {
  if (gap <= p.s0) return 0;
  let lo = 0, hi = p.v0;
  for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
    const mid = (lo + hi) / 2;
    if (eqGap(p, mid) < gap) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Equilibrium flow (veh/s) at density rho (veh/m) for vehicles of length len. */
export function eqFlow(p, rho, len = p.len ?? 5) {
  if (rho <= 0) return 0;
  const spacing = 1 / rho;
  const gap = spacing - len;
  return rho * eqSpeed(p, gap);
}

/** Capacity: max over density of the equilibrium flow, by golden-section search. */
export function capacity(p, len = p.len ?? 5) {
  const rhoMax = 1 / (len + p.s0);
  let lo = 1e-6, hi = rhoMax * 0.999;
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
  let f1 = eqFlow(p, x1, len), f2 = eqFlow(p, x2, len);
  for (let i = 0; i < 200; i++) {
    if (f1 < f2) { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = eqFlow(p, x2, len); }
    else { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = eqFlow(p, x1, len); }
  }
  const rho = (lo + hi) / 2;
  return { rho, flow: eqFlow(p, rho, len) };
}

/** Analytic partial derivatives of the IDM at equilibrium (gap s, speed v, Δv = 0). */
export function partials(p, s, v) {
  const ss = p.s0 + v * p.T; // s* at Δv = 0 (positive)
  const fs = (2 * p.a * ss * ss) / (s * s * s);
  const fv = p.a * (-DELTA * Math.pow(v, DELTA - 1) / Math.pow(p.v0, DELTA) - (2 * ss * p.T) / (s * s));
  const fdv = (-p.a * ss * v) / (s * s * Math.sqrt(p.a * p.b));
  return { fs, fv, fdv };
}

/**
 * Wilson (2008) linear string-stability criterion for a platoon on a long ring:
 * stable iff  f_v^2/2 - f_{Δv_W} f_v - f_s >= 0, with Δv_W = v_leader - v.
 * Our Δv has the opposite sign, so f_{Δv_W} = -fdv. Returns the criterion value
 * (>= 0 stable, < 0 unstable) and the equilibrium state.
 */
export function stringStability(p, rho, len = p.len ?? 5) {
  const gap = 1 / rho - len;
  const v = eqSpeed(p, gap);
  const { fs, fv, fdv } = partials(p, gap, v);
  const criterion = (fv * fv) / 2 + fdv * fv - fs;
  return { rho, gap, v, criterion, stable: criterion >= 0, fs, fv, fdv };
}

/** Scan densities and return the string-unstable interval(s) [rhoLo, rhoHi] (veh/m). */
export function unstableBand(p, len = p.len ?? 5, steps = 2000) {
  const rhoMax = 1 / (len + p.s0);
  const bands = [];
  let start = null;
  for (let i = 1; i < steps; i++) {
    const rho = (rhoMax * i) / steps;
    const st = stringStability(p, rho, len);
    if (!st.stable && start === null) start = rho;
    if (st.stable && start !== null) { bands.push([start, rho]); start = null; }
  }
  if (start !== null) bands.push([start, rhoMax]);
  return bands;
}
