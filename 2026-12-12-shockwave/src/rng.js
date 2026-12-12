// Seeded PRNG (mulberry32) with the few distributions the simulator needs.
// Every source of randomness in Shockwave goes through one of these, so a
// (scenario, seed) pair always reproduces the same run bit for bit.

export class RNG {
  constructor(seed = 1) {
    if (!Number.isFinite(seed)) throw new Error(`seed must be a finite number, got ${seed}`);
    this.state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
    this._spare = null;
  }
  /** Uniform in [0, 1). */
  next() {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(lo, hi) { return lo + (hi - lo) * this.next(); }
  int(n) { return Math.floor(this.next() * n); }
  pick(arr) { return arr[this.int(arr.length)]; }
  /** Standard normal via Box–Muller (polar form), caching the spare value. */
  normal() {
    if (this._spare !== null) { const s = this._spare; this._spare = null; return s; }
    let u, v, s;
    do { u = 2 * this.next() - 1; v = 2 * this.next() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    this._spare = v * m;
    return u * m;
  }
  /** Exponential inter-arrival time for a Poisson process of `rate` events/s. */
  exponential(rate) {
    if (!(rate > 0)) return Infinity;
    return -Math.log(1 - this.next()) / rate;
  }
}
