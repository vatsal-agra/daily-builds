#!/usr/bin/env node
// Locus command-line interface.
import { readFileSync, writeFileSync } from 'node:fs';
import { Sketch, SketchError } from './src/sketch.js';
import { solve } from './src/solver.js';
import { analyze } from './src/analysis.js';
import { structure } from './src/structure.js';
import { traceLocus, LocusError } from './src/locus.js';
import { toSVG, toDXF } from './src/io.js';
import { EXAMPLES, loadExample } from './src/examples.js';
import { CONSTRAINTS } from './src/constraints.js';

const USAGE = `locus — parametric 2D constraint sketcher (CLI)

usage:
  locus solve   <sketch> [-o out.json]          solve and report; optionally save the result
  locus analyze <sketch> [--json]               DOF, redundancy/conflicts, structural decomposition
  locus trace   <sketch> --driver <id> --point <id> [--from a] [--to b] [--steps n]
                         [--svg out.svg] [--dxf out.dxf] [--csv out.csv]
  locus export  <sketch> (--svg out.svg | --dxf out.dxf)
  locus set     <sketch> <id>=<value|expr> ... [-o out.json]   change dimensions, re-solve
  locus examples                                 list built-in examples

<sketch> is a .json file saved by the web UI, or example:<name> (see 'locus examples').
`;

class CliError extends Error {}

function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') { flags.o = argv[++i]; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (['json', 'help'].includes(key)) flags[key] = true;
      else {
        if (i + 1 >= argv.length) throw new CliError(`missing value for ${a}`);
        flags[key] = argv[++i];
      }
      continue;
    }
    pos.push(a);
  }
  return { pos, flags };
}

function load(src) {
  if (!src) throw new CliError('missing <sketch> argument');
  if (src.startsWith('example:')) return { sketch: loadExample(src.slice(8)), name: src };
  let text;
  try { text = readFileSync(src, 'utf8'); } catch (err) { throw new CliError(`cannot read ${src}: ${err.code === 'ENOENT' ? 'no such file' : err.message}`); }
  return { sketch: Sketch.fromJSON(text), name: src };
}

const write = (path, text) => { writeFileSync(path, text); console.log(`wrote ${path}`); };
const fmt = (v) => String(Math.round(v * 1e6) / 1e6);

function report(s, rep) {
  const a = analyze(s);
  const lines = [];
  lines.push(`solve: ${rep.ok ? 'ok' : 'FAILED'} · ${rep.components} component(s) · ${rep.iterations} iteration(s) · residual ${rep.residual.toExponential(2)} · ${rep.timeMs.toFixed(1)} ms`);
  if (rep.error) lines.push(`error: ${rep.error}`);
  lines.push(`status: ${a.status} · ${a.dof} DOF · ${a.params} unknowns, ${a.equations} equations, rank ${a.rank}`);
  const free = [...a.entityStatus].filter(([, st]) => st === 'under').map(([id]) => id);
  if (free.length) lines.push(`not fully constrained: ${free.join(' ')}`);
  for (const g of a.conflicting) lines.push(`conflict: ${g.constraints.join(' ')} (culprit ${g.culprit})`);
  for (const g of a.redundant) lines.push(`redundant: ${g.culprit} is implied by ${g.constraints.filter((x) => x !== g.culprit).join(' ')}`);
  return { text: lines.join('\n'), analysis: a };
}

function cmdSolve({ pos, flags }) {
  const { sketch } = load(pos[0]);
  const rep = solve(sketch);
  console.log(report(sketch, rep).text);
  if (flags.o) write(flags.o, JSON.stringify(sketch.toJSON(), null, 2) + '\n');
  return rep.ok ? 0 : 2;
}

function cmdAnalyze({ pos, flags }) {
  const { sketch } = load(pos[0]);
  const rep = solve(sketch, { keepOnFail: true });
  const { text, analysis: a } = report(sketch, rep);
  const st = structure(sketch);
  if (flags.json) {
    console.log(JSON.stringify({
      solved: rep.ok, dof: a.dof, status: a.status, rank: a.rank, unknowns: a.params, equations: a.equations,
      entities: Object.fromEntries(a.entityStatus), redundant: a.redundant, conflicting: a.conflicting,
      structure: { structuralRank: st.structuralRank, structuralDof: st.structuralDof, overdetermined: st.overdetermined.owners, blocks: st.blocks.map((b) => b.owners) },
    }, null, 2));
    return rep.ok ? 0 : 2;
  }
  console.log(text);
  console.log(`structure: rank ${st.structuralRank}/${st.equations} · structural DOF ${st.structuralDof} · ${st.blocks.length} rigid block(s), largest ${st.largestBlock} equation(s)`);
  if (st.overdetermined.owners.length) console.log(`structurally over-determined: ${st.overdetermined.owners.join(' ')} (${st.overdetermined.excess} excess equation(s))`);
  if (st.structuralDof !== a.dof) console.log(`note: numeric DOF ${a.dof} ≠ structural DOF ${st.structuralDof} — the difference is geometric redundancy the graph cannot see`);
  console.log('solve order (rigid blocks):');
  // consecutive blocks from the same constraint (e.g. a Fixed point's x and y) are shown once
  const rows = [];
  for (const b of st.blocks) {
    const key = b.owners.join(' ');
    if (rows.length && rows[rows.length - 1].key === key) rows[rows.length - 1].n++;
    else rows.push({ key, n: 1, eqs: b.equations });
  }
  rows.forEach((r, i) => console.log(`  ${String(i + 1).padStart(2)}. ${r.key}${r.n > 1 ? `  (×${r.n})` : ''}`));
  return rep.ok ? 0 : 2;
}

function cmdTrace({ pos, flags }) {
  const { sketch } = load(pos[0]);
  const ex = pos[0]?.startsWith('example:') ? EXAMPLES[pos[0].slice(8)]?.locus : null;
  const opts = {
    driver: flags.driver ?? ex?.driver, point: flags.point ?? ex?.point,
    from: flags.from ?? ex?.from, to: flags.to ?? ex?.to, steps: flags.steps != null ? Number(flags.steps) : ex?.steps,
  };
  if (!opts.driver || !opts.point) throw new CliError('trace needs --driver <dimension id> and --point <point id>');
  if (!solve(sketch).ok) throw new CliError('the sketch does not solve as given; fix it before tracing');
  const r = traceLocus(sketch, opts);
  console.log(`traced ${r.point} while ${r.driver} goes ${fmt(r.from)} → ${fmt(r.to)} in ${r.steps} steps`);
  console.log(`reachable: ${(r.reachable * 100).toFixed(1)}% · path length ${fmt(r.pathLength)} · ${r.closed ? 'closed curve' : `${r.segments.length} segment(s)`}`);
  if (r.bbox) console.log(`bounding box: x ${fmt(r.bbox.x0)}..${fmt(r.bbox.x1)}, y ${fmt(r.bbox.y0)}..${fmt(r.bbox.y1)}`);
  for (const d of r.dead) console.log(`dead range: ${r.driver} ∈ [${fmt(d.from)}, ${fmt(d.to)}] cannot be assembled`);
  for (const j of r.jumps) console.log(`branch jump at ${r.driver} = ${fmt(j.value)} (tracer jumped ${fmt(j.distance)})`);
  const pts = r.samples.filter((q) => q.ok).map((q) => [q.x, q.y]);
  if (flags.svg) write(flags.svg, toSVG(sketch, { trace: pts }));
  if (flags.dxf) write(flags.dxf, toDXF(sketch, { trace: pts }));
  if (flags.csv) write(flags.csv, 'value,ok,x,y\n' + r.samples.map((q) => `${fmt(q.value)},${q.ok ? 1 : 0},${q.ok ? fmt(q.x) : ''},${q.ok ? fmt(q.y) : ''}`).join('\n') + '\n');
  return 0;
}

function cmdExport({ pos, flags }) {
  const { sketch } = load(pos[0]);
  if (!flags.svg && !flags.dxf) throw new CliError('export needs --svg <file> and/or --dxf <file>');
  const rep = solve(sketch);
  if (!rep.ok) console.error(`warning: sketch does not solve (${rep.error ?? 'conflicting constraints'}); exporting as drawn`);
  if (flags.svg) write(flags.svg, toSVG(sketch));
  if (flags.dxf) write(flags.dxf, toDXF(sketch));
  return 0;
}

function cmdSet({ pos, flags }) {
  const { sketch } = load(pos[0]);
  if (pos.length < 2) throw new CliError('set needs at least one <id>=<value> assignment');
  for (const asg of pos.slice(1)) {
    const m = /^([A-Za-z_][\w]*)=(.+)$/.exec(asg);
    if (!m) throw new CliError(`bad assignment "${asg}" (expected id=value)`);
    const [, id, val] = m;
    if (sketch.constraints.has(id)) {
      const c = sketch.constraints.get(id);
      if (!CONSTRAINTS[c.kind].value) throw new CliError(`${id} (${CONSTRAINTS[c.kind].label}) has no value`);
      if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(val)) { delete c.expr; sketch.setValue(id, Number(val)); } else c.expr = val;
    } else if (sketch.variables.has(id) || !sketch.entities.has(id)) {
      sketch.variables.set(id, val);
    } else throw new CliError(`${id} is an entity, not a dimension or variable`);
  }
  const rep = solve(sketch);
  console.log(report(sketch, rep).text);
  if (!rep.ok) return 2;
  if (flags.o) write(flags.o, JSON.stringify(sketch.toJSON(), null, 2) + '\n');
  return 0;
}

function cmdExamples({ pos, flags }) {
  if (pos[0]) {
    const s = loadExample(pos[0]);
    const json = JSON.stringify(s.toJSON(), null, 2) + '\n';
    if (flags.o) write(flags.o, json); else process.stdout.write(json);
    return 0;
  }
  for (const [k, ex] of Object.entries(EXAMPLES)) console.log(`example:${k.padEnd(10)} ${ex.title}`);
  return 0;
}

export function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { console.log(USAGE); return cmd ? 0 : 1; }
  const cmds = { solve: cmdSolve, analyze: cmdAnalyze, trace: cmdTrace, export: cmdExport, set: cmdSet, examples: cmdExamples };
  if (!cmds[cmd]) { console.error(`unknown command "${cmd}"\n\n${USAGE}`); return 1; }
  try {
    return cmds[cmd](parseArgs(rest));
  } catch (err) {
    if (err instanceof CliError || err instanceof SketchError || err instanceof LocusError || /unknown example/.test(err.message)) {
      console.error(`error: ${err.message}`);
      return 1;
    }
    throw err;
  }
}

process.exitCode = main(process.argv.slice(2));
