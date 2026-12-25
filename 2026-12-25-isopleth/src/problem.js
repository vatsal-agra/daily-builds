// A problem = an equation plus ranges. Knows how to parse the text format, solve for any
// variable and sample points where the equation holds with every variable in range.
import { parseEquation, vars, subst, compile, diff, sub, show, fraction, FormulaError, fmt } from './expr.js';
import { rng } from './linalg.js';
export { FormulaError };

const NUM = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const RANGE = new RegExp(`^(${NUM})\\s*(?:\\.\\.|to\\b|…)\\s*(${NUM})(.*)$`);
const IDENT = '[\\p{L}_][\\p{L}\\p{Nd}_]*';

function parseVar(name, text) {
  let rest = text.trim(), lo, hi, desc = '';
  const q = /"([^"]*)"\s*$/.exec(rest);
  if (q) { desc = q[1]; rest = rest.slice(0, q.index).trim(); }
  const m = RANGE.exec(rest);
  if (m) { lo = +m[1]; hi = +m[2]; rest = m[3].trim(); if (rest.startsWith('.')) throw new FormulaError(`range of ${name}: too many limits`); }
  else if (/^auto\b/.test(rest)) rest = rest.slice(4).trim();
  else if (rest && /^[\d.+-]/.test(rest)) throw new FormulaError(`range of ${name}: expected something like "1..10", got "${rest}"`);
  if (lo !== undefined && !(Number.isFinite(lo) && Number.isFinite(hi))) throw new FormulaError(`range of ${name}: the limits must be ordinary finite numbers`);
  if (lo !== undefined && !(lo < hi)) throw new FormulaError(`range of ${name}: ${fmt(lo)}..${fmt(hi)} must run from low to high`);
  return { lo, hi, unit: rest, desc };
}

/** Parse the text format (see README) into a spec object. */
export function parseSpec(text) {
  const spec = { title: '', formula: '', vars: Object.create(null), consts: Object.create(null), example: Object.create(null), order: [] };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) return;
    const fail = m => { throw new FormulaError(`line ${i + 1}: ${m}`); };
    let m;
    if ((m = new RegExp(`^let\\s+(${IDENT})\\s*=\\s*(.+)$`, 'u').exec(line))) {
      const eq = parseEquation(`${m[1]} = ${m[2]}`), v = subst(eq.rhs, spec.consts);
      if (v.k !== 'num' || !Number.isFinite(v.v)) fail(`constant ${m[1]} must be a finite number`);
      spec.consts[m[1]] = v.v; return;
    }
    if ((m = new RegExp(`^(${IDENT})\\s*:\\s*(.*)$`, 'u').exec(line))) {
      const key = m[1], val = m[2].trim();
      if (key === 'title' || key === 'formula' || key === 'style' || key === 'page') { spec[key] = val; return; }
      if (key === 'example') {
        for (const part of val.split(',')) {
          const e = new RegExp(`^\\s*(${IDENT})\\s*=\\s*(${NUM})\\s*$`, 'u').exec(part);
          if (!e) fail(`example must look like "u=30, v=60"`);
          spec.example[e[1]] = +e[2];
        }
        return;
      }
      if (spec.vars[key]) fail(`${key} is described twice`);
      try { spec.vars[key] = parseVar(key, val); } catch (e) { fail(e.message); }
      spec.order.push(key); return;
    }
    if (line.includes('=')) { if (spec.formula) fail('only one formula per chart'); spec.formula = line; return; }
    fail(`cannot understand "${line}"`);
  });
  return spec;
}

/** Golden-section minimum of a function with one dip in [a, b]. */
export function lowest(f, a, b) {
  const G = (Math.sqrt(5) - 1) / 2; let c = b - G * (b - a), d = a + G * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < 60; i++) { if (fc < fd) { b = d; d = c; fd = fc; c = b - G * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + G * (b - a); fd = f(d); } }
  return (a + b) / 2;
}

export function niceRange(lo, hi) {
  if (lo === hi) { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
  const oneTwoFive = (x, up) => {
    const p = 10 ** Math.floor(Math.log10(x) + 1e-12), c = [1, 2, 5, 10].map(k => k * p);
    return up ? c.find(v => v >= x * (1 - 1e-9)) : c.reverse().find(v => v <= x * (1 + 1e-9));
  };
  if (lo > 0 && hi / lo >= 10) return [oneTwoFive(lo, false), oneTwoFive(hi, true)].map(v => Number(v.toPrecision(12)));
  const s = oneTwoFive((hi - lo) / 10, true);
  return [Math.floor(lo / s + 1e-9) * s, Math.ceil(hi / s - 1e-9) * s].map(v => Number(v.toPrecision(12)));
}

export class Problem {
  constructor(spec) {
    if (typeof spec === 'string') spec = parseSpec(spec);
    if (!spec.formula) throw new FormulaError('no formula given');
    this.spec = spec; this.title = spec.title || ''; this.formula = spec.formula;
    const eq0 = parseEquation(spec.formula);
    this.eq = { lhs: subst(eq0.lhs, spec.consts || {}), rhs: subst(eq0.rhs, spec.consts || {}) };
    const { lhs, rhs } = this.eq, present = [...vars(rhs, vars(lhs))];
    if (present.length < 3) throw new FormulaError(present.length === 0 ? 'the formula has no variables' :
      `a nomogram needs at least 3 variables; this formula has ${present.length} (${present.join(', ')})`);
    if (present.length > 6) throw new FormulaError(`at most 6 variables are supported; this formula has ${present.length}. Turn some into constants with "let"`);
    for (const k of Object.keys(spec.vars)) if (!present.includes(k)) throw new FormulaError(`"${k}" has a range but does not appear in the formula`);
    // the explicit result variable, if one side is a lone variable absent from the other side
    const lone = (a, b) => a.k === 'var' && !vars(b).has(a.n);
    if (lone(lhs, rhs)) { this.out = lhs.n; this.expl = rhs; } else if (lone(rhs, lhs)) { this.out = rhs.n; this.expl = lhs; }
    const inputs = present.filter(n => n !== this.out).sort((a, b) => idx(spec.order, a) - idx(spec.order, b));
    this.names = this.out ? [...inputs, this.out] : inputs;
    if (!this.out) this.out = this.names[this.names.length - 1];
    this.n = this.names.length; this.iout = this.n - 1;
    this.relation = sub(lhs, rhs);
    this.F = compile(this.relation, this.names);
    this.grad = this.names.map(v => compile(diff(this.relation, v), this.names));
    this.f = this.expl ? compile(this.expl, this.names) : null;
    this.v = this.names.map(name => ({ name, unit: '', desc: '', ...(spec.vars[name] || {}) }));
    const missing = this.v.filter(x => x.lo === undefined && !(this.f && x.name === this.out)).map(x => x.name);
    if (missing.length) throw new FormulaError(`please give a range for ${missing.join(' and ')}, e.g. "${missing[0]}: 1..10"`);
    const o = this.v[this.iout];
    if (o.lo === undefined) { [o.lo, o.hi] = this.autoRange(); o.auto = true; }
    for (const x of this.v) { x.log = x.lo > 0 && x.hi / x.lo >= 10; }
    for (const k of Object.keys(spec.example || {})) if (!this.names.includes(k)) throw new FormulaError(`example uses "${k}", which is not in the formula`);
  }
  /** Position 0..1 along variable i's range (logarithmic for wide positive ranges), and back. */
  s(i, t) { const v = this.v[i]; return v.log ? Math.log(t / v.lo) / Math.log(v.hi / v.lo) : (t - v.lo) / (v.hi - v.lo); }
  t(i, s) { const v = this.v[i]; return s === 0 ? v.lo : s === 1 ? v.hi : v.log ? v.lo * (v.hi / v.lo) ** s : v.lo + s * (v.hi - v.lo); }
  /** Size of an error d at value t, as a fraction of the scale. */
  frac(i, t, d) { const v = this.v[i]; return v.log ? Math.abs(d / t) / Math.log(v.hi / v.lo) : Math.abs(d) / (v.hi - v.lo); }
  inRange(i, t) { const v = this.v[i], e = 1e-9 * (v.hi - v.lo); return t >= v.lo - (v.log ? 1e-9 * v.lo : e) && t <= v.hi + e; }

  autoRange() {
    const m = this.n - 1, per = Math.max(4, Math.round(4000 ** (1 / m))), x = new Array(this.n).fill(0);
    const den = compile(fraction(this.expl).d, this.names);
    let lo = Infinity, hi = -Infinity, bad = 0, sign = 0, pole = false;
    const total = per ** m;
    for (let k = 0; k < total; k++) {
      let q = k;
      for (let i = 0; i < m; i++) { const v = this.v[i], s = (q % per) / (per - 1); q = Math.floor(q / per); x[i] = v.lo > 0 && v.hi / v.lo >= 10 ? v.lo * (v.hi / v.lo) ** s : v.lo + s * (v.hi - v.lo); }
      const d = den(x), y = this.f(x);
      if (Number.isFinite(d)) { if (d === 0 || (sign && Math.sign(d) !== sign)) pole = true; if (d) sign = Math.sign(d); }
      if (Number.isFinite(y)) { lo = Math.min(lo, y); hi = Math.max(hi, y); } else bad++;
    }
    if (!(lo <= hi)) throw new FormulaError(`${this.out} is undefined everywhere in the given ranges`);
    if (pole) throw new FormulaError(`${this.out} blows up inside the given ranges (division by zero); give it an explicit range, e.g. "${this.out}: 1..10"`);
    if (lo === hi) throw new FormulaError(`${this.out} is constant over the given ranges`);
    this.v[this.iout].raw = [lo, hi];
    return niceRange(lo, hi);
  }

  /** All values of variable i inside its range that satisfy the equation, the others taken from x. */
  solve(i, x) {
    const y = x.slice();
    if (this.f && i === this.iout) { const r = this.f(y); return Number.isFinite(r) && this.inRange(i, r) ? [r] : []; }
    const at = t => { y[i] = t; return this.F(y); }, K = 240, roots = [];
    const g = t => { y[i] = t; return this.grad[i](y); };
    const near = (t, f) => { const s = f / g(t); return Number.isFinite(s) && Math.abs(this.frac(i, t, s)) < 1e-9; };
    const T = Array.from({ length: K + 1 }, (_, k) => this.t(i, k / K)), v = T.map(at);
    const bisect = (a, b, fa) => { for (let it = 0; it < 80; it++) { const c = (a + b) / 2; if (c === a || c === b) break; const fc = at(c); if (fc === 0) return c; if (fa * fc < 0) b = c; else { a = c; fa = fc; } } return (a + b) / 2; };
    if (v[0] === 0 || near(T[0], v[0])) roots.push(T[0]); // range ends count, up to round-off in the caller's values
    for (let k = 1; k <= K; k++) {
      if (v[k] === 0) roots.push(T[k]);
      else if (v[k - 1] * v[k] < 0) { const r = bisect(T[k - 1], T[k], v[k - 1]); if (Math.abs(at(r)) <= Math.max(Math.abs(v[k - 1]), Math.abs(v[k])) * 1e-3) roots.push(r); } // else a pole
      else if (k === K && near(T[K], v[K])) roots.push(T[K]);
      else if (k < K && v[k - 1] * v[k] > 0 && v[k] * v[k + 1] > 0 && Math.abs(v[k]) <= Math.abs(v[k - 1]) && Math.abs(v[k]) <= Math.abs(v[k + 1])) {
        const sg = Math.sign(v[k]), m = lowest(t => sg * at(t), T[k - 1], T[k + 1]), fm = at(m); // two close roots, or a tangent one
        if (fm * sg < 0) roots.push(bisect(T[k - 1], m, v[k - 1]), bisect(m, T[k + 1], fm)); else if (Math.abs(fm) < 1e-12 * Math.max(Math.abs(v[k - 1]), Math.abs(v[k + 1]))) roots.push(m);
      }
    }
    return roots.filter((r, k) => k === 0 || this.frac(i, r, r - roots[k - 1]) > 1e-9);
  }

  /** n random points on the surface with every variable in range, deterministic for a seed. */
  sample(n, seed = 1) {
    const R = rng(seed), pts = []; let tries = 0;
    const order = [this.iout, ...this.names.map((_, i) => i).filter(i => i !== this.iout)];
    while (pts.length < n && tries < n * 60) {
      const i = tries % 3 === 2 ? order[1 + Math.floor(R() * (this.n - 1))] : this.iout; tries++;
      const x = this.names.map((_, j) => this.t(j, R()));
      for (const r of this.solve(i, x)) { const p = x.slice(); p[i] = r; if (pts.length < n) pts.push(p); }
      if (tries === 400 && pts.length === 0) break;
    }
    if (pts.length < Math.min(n, 12)) throw new FormulaError(`the ranges do not fit together: almost no combination of values satisfies the formula with every variable in range`);
    return pts;
  }
  describe() { return `${show(this.eq.lhs)} = ${show(this.eq.rhs)}`; }
}
const idx = (a, x) => { const i = (a || []).indexOf(x); return i < 0 ? 1e9 : i; };
