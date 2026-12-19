// Forward-mode automatic differentiation with sparse gradients. Every
// constraint residual is written once as an ordinary expression over Duals and
// its exact Jacobian row falls out — no hand-derived (and bug-prone) partials.

export class Dual {
  constructor(v, g) {
    this.v = v;
    this.g = g ?? new Map(); // param index -> partial derivative
  }
}

export const variable = (value, index) => new Dual(value, new Map([[index, 1]]));
export const constant = (value) => new Dual(value);
const lift = (a) => (a instanceof Dual ? a : constant(a));

// a*ca + b*cb with merged sparse gradients
function lin(a, ca, b, cb, value) {
  const g = new Map();
  for (const [k, d] of a.g) g.set(k, d * ca);
  for (const [k, d] of b.g) g.set(k, (g.get(k) ?? 0) + d * cb);
  return new Dual(value, g);
}

export function add(a, b) { a = lift(a); b = lift(b); return lin(a, 1, b, 1, a.v + b.v); }
export function sub(a, b) { a = lift(a); b = lift(b); return lin(a, 1, b, -1, a.v - b.v); }
export function mul(a, b) { a = lift(a); b = lift(b); return lin(a, b.v, b, a.v, a.v * b.v); }
export function div(a, b) {
  a = lift(a); b = lift(b);
  return lin(a, 1 / b.v, b, -a.v / (b.v * b.v), a.v / b.v);
}
export function scale(a, k) { a = lift(a); return lin(a, k, constant(0), 0, a.v * k); }
export function neg(a) { return scale(a, -1); }
export function sqrt(a) {
  a = lift(a);
  const s = Math.sqrt(Math.max(a.v, 0));
  const d = s > 1e-150 ? 0.5 / s : 0; // subgradient at the cusp
  return lin(a, d, constant(0), 0, s);
}

// atan2(y, x) with gradient (x dy − y dx) / (x² + y²)
export function atan2(y, x) {
  y = lift(y); x = lift(x);
  const r2 = x.v * x.v + y.v * y.v || 1e-300;
  return lin(y, x.v / r2, x, -y.v / r2, Math.atan2(y.v, x.v));
}

// --- 2D vector helpers over pairs [x, y] of Duals ---
export const vsub = (p, q) => [sub(p[0], q[0]), sub(p[1], q[1])];
export const vadd = (p, q) => [add(p[0], q[0]), add(p[1], q[1])];
export const vscale = (p, k) => [scale(p[0], k), scale(p[1], k)];
export const dot = (u, w) => add(mul(u[0], w[0]), mul(u[1], w[1]));
export const cross = (u, w) => sub(mul(u[0], w[1]), mul(u[1], w[0]));

// Euclidean length. At (numerically) zero length the gradient direction is
// undefined; we fall back to the x-axis so the solver can still push apart.
export function norm(u) {
  const x = lift(u[0]), y = lift(u[1]);
  const L = Math.hypot(x.v, y.v);
  if (L < 1e-12) return lin(x, 1, y, 0, L);
  return lin(x, x.v / L, y, y.v / L, L);
}
