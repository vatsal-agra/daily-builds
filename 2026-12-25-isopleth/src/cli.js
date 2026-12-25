import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { design, draw, exampleFor, readChart, verify, parseSpec, FormulaError, STYLES, PAGES } from './index.js';
import { GALLERY } from './gallery.js';
import { fmt, show } from './expr.js';

const HELP = `isopleth: turn a formula into a nomogram, a printable chart you read with a ruler

  isopleth draw    SOURCE [ranges] [-o chart.svg]   derive, lay out and write the chart
  isopleth explain SOURCE [ranges]                  show the derivation and the determinant
  isopleth check   SOURCE [ranges]                  read the finished chart back and measure its errors
  isopleth read    SOURCE [ranges] --at u=30,v=60   lay a virtual ruler and read the missing value
  isopleth gallery [--out DIR]                      draw every built-in example
  isopleth list                                     names of the built-in examples

SOURCE is a formula in quotes, a spec file, or a built-in name.
Ranges: u=1..10  "v=5..100 km/h"  (the result's range may be left out)

  --style  ${STYLES.join(' | ')}
  --page   ${Object.keys(PAGES).join(' | ')}      --landscape
  --alt N  use the Nth best chart (see explain)   --no-example  leave out the red example line

Example: isopleth draw "1/f = 1/u + 1/v" u=10..100 v=10..100 f=5..50 -o lens.svg`;

function parseArgs(argv) {
  const a = { pos: [], opts: {} }, takes = { '-o': 'out', '--out': 'out', '--style': 'style', '--page': 'page', '--at': 'at', '--alt': 'alt', '--title': 'title' }, flags = { '--landscape': 'landscape', '--no-example': 'noExample', '-h': 'help', '--help': 'help' };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (takes[t]) { if (argv[i + 1] === undefined) throw new FormulaError(`${t} needs a value`); a.opts[takes[t]] = argv[++i]; }
    else if (flags[t]) a.opts[flags[t]] = true;
    else if (/^--[a-z]/.test(t)) throw new FormulaError(`unknown option ${t}`);
    else a.pos.push(t);
  }
  return a;
}
function source(pos, opts) {
  const [src, ...ranges] = pos; if (!src) throw new FormulaError('no formula, file or example name given');
  let text;
  if (Object.hasOwn(GALLERY, src)) text = GALLERY[src];
  else if (existsSync(src)) text = readFileSync(src, 'utf8');
  else if (src.includes('=')) text = src;
  else throw new FormulaError(`"${src}" is not a file, a formula (no "=") or a built-in example (${Object.keys(GALLERY).join(', ')})`);
  const spec = parseSpec(text);
  for (const r of ranges) {
    const m = /^\s*([\p{L}_][\p{L}\p{Nd}_]*)\s*[=:]\s*(.+)$/u.exec(r); if (!m) throw new FormulaError(`cannot understand "${r}"; ranges look like u=1..10`);
    const one = parseSpec(`${m[1]}: ${m[2]}`), v = one.vars[m[1]]; if (!v) throw new FormulaError(`"${m[1]}" is a reserved word; put it in a spec file`);
    if (!spec.vars[m[1]]) spec.order.push(m[1]); const old = spec.vars[m[1]]; spec.vars[m[1]] = old ? { ...old, lo: v.lo, hi: v.hi, unit: v.unit || old.unit } : v;
  }
  if (opts.title) spec.title = opts.title;
  return spec;
}
const pickAlt = (d, opts) => { const k = opts.alt === undefined ? 0 : Number(opts.alt) - 1; if (!Number.isInteger(k) || k < 0 || k >= d.charts.length) throw new FormulaError(`--alt must be 1 to ${d.charts.length}`); return k; };
const kind = c => c.style === 'conic' ? 'conic (two scales on a parabola)' : c.style === 'compound' ? `chain of ${c.steps.length} parallel charts` : c.style;

export function describe(d) {
  const { problem: p, derivation: { log } } = d, out = [`Formula   ${p.formula}`, ...p.v.map(v => `  ${v.name.padEnd(7)} ${fmt(v.lo)} to ${fmt(v.hi)}${v.unit ? ' ' + v.unit : ''}${v.auto ? '  (automatic)' : ''}`), '', 'Derivation'];
  for (const l of log) {
    if (l.route === 'direct') { out.push(`  ${l.ok ? 'yes' : 'no '}  as a determinant from  ${l.form}`); if (l.ranks) out.push(`       ranks ${l.ranks.join(' x ')} in ${p.names.join(', ')}`); if (!l.ok) out.push(`       ${l.reason}`); }
    else { out.push(`  ${l.ok ? 'yes' : 'no '}  as a sum of one-variable functions`); out.push(`       ${l.ok ? l.form : l.reason}`); }
  }
  out.push('', 'Charts, best first');
  d.charts.forEach((c, i) => {
    out.push(`  ${i + 1}. ${kind(c)}   score ${c.cost.toFixed(4)}`);
    if (c.rows && i === 0) { const cells = c.rows.map(r => r.map(e => show(e, 5))), w = [0, 1, 2].map(j => Math.max(...cells.map(r => r[j].length))); cells.forEach((r, k) => out.push(`       | ${r.map((s, j) => s.padEnd(w[j])).join('   ')} |${k === 1 ? ' = 0' : ''}`)); }
    if (c.kind === 'approximate') out.push('       no exact chart was found; this one is fitted');
  });
  return out.join('\n');
}
function report(d, k) {
  const c = d.charts[k], v = c.check || verify(d.problem, c), h = v.hand, unit = h.unit ? ' ' + h.unit : '', q = x => h.relative ? `${(100 * x).toPrecision(2)}%` : `${fmt(x, 2)}${unit}`;
  return [`Read back ${v.points} random solutions from the drawing, solving for each variable in turn:`,
    ...v.per.map(p => `  ${p.name.padEnd(7)} largest error ${(100 * p.max).toExponential(1)}% of the scale${p.missed ? `, ${p.missed} readings missed the scale` : ''}${p.ghosts ? `, ${p.ghosts} readings had a spurious extra crossing` : ''}`),
    `With a hand that is off by 0.2 mm at every step, ${h.name} is off by ${q(h.median)} typically and ${q(h.p95)} at the 95th percentile.`].join('\n');
}

export function main(argv, log = console.log, err = console.error) {
  try {
    const { pos, opts } = parseArgs(argv), cmd = pos.shift();
    if (!cmd || opts.help || cmd === 'help') { log(HELP); return 0; }
    if (cmd === 'list') { for (const [k, t] of Object.entries(GALLERY)) log(`${k.padEnd(12)}${parseSpec(t).title}`); return 0; }
    if (cmd === 'gallery') {
      const dir = opts.out || 'gallery'; mkdirSync(dir, { recursive: true });
      for (const [k, t] of Object.entries(GALLERY)) { const d = design(t, opts), r = draw(d); writeFileSync(join(dir, `${k}.svg`), r.svg); log(`${k.padEnd(12)}${kind(r.chart).padEnd(34)}chart error ${(100 * r.check.max).toExponential(1)}% of a scale`); }
      return 0;
    }
    if (!['draw', 'explain', 'check', 'read'].includes(cmd)) throw new FormulaError(`unknown command "${cmd}"; try isopleth help`);
    const spec = source(pos, opts), d = design(spec, opts), k = pickAlt(d, opts);
    if (cmd === 'explain') { log(describe(d)); return 0; }
    if (cmd === 'check') { log(`Chart: ${kind(d.charts[k])}`); log(report(d, k)); return d.charts[k].kind === 'approximate' || (d.charts[k].check || verify(d.problem, d.charts[k])).max < 1e-5 ? 0 : 1; }
    if (cmd === 'read') {
      if (!opts.at) throw new FormulaError('say what is known with --at, e.g. --at u=30,v=60');
      const p = d.problem; p.spec.example = parseSpec(`example: ${opts.at}`).example; for (const n of Object.keys(p.spec.example)) if (!p.names.includes(n)) throw new FormulaError(`${n} is not in the formula`);
      const { x, target } = exampleFor(p, d.charts[k]), r = readChart(p, d.charts[k], x, target, undefined, 0.05), v = p.v[target];
      if (!r.readings.length) throw new FormulaError(`the ruler misses the ${v.name} scale`);
      log(`${v.name} = ${r.readings.map(q => fmt(q.value, 5)).join(' or ')}${v.unit ? ' ' + v.unit : ''}   read from the chart`);
      log(`${v.name} = ${p.solve(target, x).map(q => fmt(q, 5)).join(' or ')}${v.unit ? ' ' + v.unit : ''}   computed from the formula`); return 0;
    }
    const r = draw(d, k, { example: !opts.noExample }), file = opts.out || 'nomogram.svg'; writeFileSync(file, r.svg);
    log(`Wrote ${file}: ${kind(r.chart)}`); if (r.chart.kind === 'approximate') log('No exact nomogram was found, so this one is fitted.'); log(report(d, k)); return 0;
  } catch (e) {
    if (e instanceof FormulaError || ['ENOENT', 'EISDIR', 'EACCES'].includes(e.code)) { err(`isopleth: ${e.message}`); return 2; }
    throw e;
  }
}
