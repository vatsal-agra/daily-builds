// The whole pipeline: text in, finished sheet out.
import { Problem, FormulaError, parseSpec } from './problem.js';
import { derive } from './derive.js';
import { layoutAll } from './layout.js';
import { compoundChart } from './compound.js';
import { approximateCharts } from './approx.js';
import { readChart, verify } from './read.js';
import { renderSVG, pageBox, PAGES } from './render.js';
import { fmt } from './expr.js';
export { Problem, FormulaError, parseSpec, readChart, verify, PAGES };

export const MAX_APPROX = 0.05; // a fitted chart worse than this is refused
export const STYLES = ['auto', 'straight', 'curved', 'parallel', 'triangle', 'conic', 'approximate'];

export function design(spec, opts = {}) {
  if (typeof spec === 'string') spec = parseSpec(spec);
  const style = opts.style || spec.style || 'auto', page = String(opts.page || spec.page || 'a4').toLowerCase();
  if (!STYLES.includes(style)) throw new FormulaError(`unknown style "${style}"; choose from ${STYLES.join(', ')}`);
  if (!PAGES[page]) throw new FormulaError(`unknown page size "${page}"; choose from ${Object.keys(PAGES).join(', ')}`);
  const problem = new Problem(spec), sheet = pageBox(page, opts.landscape, problem.n), d = derive(problem);
  let charts = [];
  if (problem.n > 3) {
    if (style !== 'auto' && style !== 'parallel') throw new FormulaError(`style "${style}" only exists for 3 variables; ${problem.n}-variable charts are always chains of parallel scales`);
    if (!d.additive.ok) throw new FormulaError(`no nomogram: with ${problem.n} variables Isopleth needs a formula that can be rewritten as a sum of one-variable functions (products and powers count), and this one cannot be. ${d.additive.reason}`);
    const c = compoundChart(problem, d.additive, sheet.box, d.pts); if (c) charts.push(c);
  } else if (style !== 'approximate') {
    charts = layoutAll(problem, d.charts, sheet.box, d.pts, style);
    if (!charts.length && style !== 'auto' && d.charts.length) throw new FormulaError(`this formula has no "${style}" chart; available: ${[...new Set(d.charts.map(c => c.style))].join(', ')}`);
  }
  if (!charts.length && problem.n === 3) {
    const a = approximateCharts(problem); charts = layoutAll(problem, a.charts, sheet.box, a.pts);
    charts.forEach(c => { c.kind = 'approximate'; c.check = verify(problem, c, { n: 150 }); });
    charts.sort((x, y) => x.check.missed + x.check.ghosts - y.check.missed - y.check.ghosts || x.check.max - y.check.max);
    const c = charts[0]?.check;
    if (c && (c.max > MAX_APPROX || c.missed > 3 || c.ghosts > 5)) throw new FormulaError(`no usable nomogram: this formula has no exact chart, and the best fitted one is off by up to ${(100 * c.max).toPrecision(2)}% of a scale. Narrower ranges may help`);
  }
  if (!charts.length) throw new FormulaError('a chart exists but no layout keeps every scale on the page; try narrower ranges');
  return { problem, sheet, derivation: d, charts };
}

/** Pick worked-example values: the user's, or a comfortable point from the middle of the scales. */
export function exampleFor(problem, chart) {
  const ex = problem.spec.example || {}, o = problem.iout, keys = Object.keys(ex);
  if (keys.length) {
    const miss = problem.names.filter(n => !(n in ex)); if (miss.length !== 1) throw new FormulaError(`the example must give all variables but one; it gives ${keys.join(', ')}`);
    const i = problem.names.indexOf(miss[0]), x = problem.names.map(n => ex[n] ?? 0);
    problem.names.forEach((n, j) => { if (j !== i && !problem.inRange(j, x[j])) throw new FormulaError(`example value ${n}=${fmt(x[j])} is outside its range`); });
    const s = problem.solve(i, x); if (!s.length) throw new FormulaError(`the example has no solution for ${miss[0]} inside its range`);
    x[i] = s[0]; return { x, target: i };
  }
  const nice = (t, j) => { const v = problem.v[j]; if (v.log) return Number(t.toPrecision(2)); const q = 10 ** Math.floor(Math.log10((v.hi - v.lo) / 10)); return Number((Math.round(t / q) * q).toPrecision(12)); };
  const pts = problem.sample(60, 4).map(p => p.map((t, j) => j === o ? t : nice(t, j)));
  let best = null;
  for (const p of pts) { if (!p.every((t, j) => j === o || problem.inRange(j, t))) continue; const r = problem.solve(o, p); if (!r.length) continue; const x = p.slice(); x[o] = r[0]; const c = x.reduce((s, t, j) => s + (problem.s(j, t) - (j % 2 ? 0.4 : 0.62)) ** 2, 0); if (!best || c < best.c) best = { c, x }; }
  if (!best) best = { x: problem.sample(1, 4)[0] };
  return { x: best.x, target: o };
}

/** Finished sheet for one chart of a design. */
export function draw(des, k = 0, opts = {}) {
  const { problem, sheet } = des, chart = des.charts[k], ex = exampleFor(problem, chart), check = chart.check || (chart.check = verify(problem, chart));
  const r = readChart(problem, chart, ex.x, ex.target, undefined, 0.05), v = problem.v, name = i => `${v[i].name} = ${fmt(ex.x[i], 3)}`;
  const notes = opts.example === false ? [] : [`Example: ${problem.names.map((_, i) => i).filter(i => i !== ex.target).map(name).join(', ')} gives ${name(ex.target)}`];
  if (chart.kind === 'compound') { const nm = q => q < problem.n ? problem.names[q] : `pivot ${q - problem.n + 1}`; notes.push(...chart.steps.map((s, i) => `${i + 1}. ${nm(s[0])} and ${nm(s[1])} ${i < chart.steps.length - 1 ? 'mark' : 'read'} ${nm(s[2])}`)); }
  else notes.push(`Lay a ruler across two known values and read the third`);
  if (chart.kind === 'approximate') notes.push(`APPROXIMATE chart: marks are off by up to ${(100 * check.max).toPrecision(2)}% of a scale`);
  if (check.ghosts && chart.kind !== 'approximate') notes.push('Caution: a ruler can also cross a scale at a false solution');
  const h = check.hand; notes.push(`Typical hand error in ${h.name}: ${h.relative ? `${(100 * h.median).toPrecision(2)}%` : `${fmt(h.median, 2)}${h.unit ? ' ' + h.unit : ''}`}`);
  const out = renderSVG(problem, chart, sheet, { rulers: opts.example === false ? null : r.rulers, notes });
  return { ...out, chart, check, example: ex, reading: r };
}
