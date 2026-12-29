#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseMech, formatMech, analyse, transformMech, MechError } from './src/mech.js';
import { SHAPES, CurveError, parseCurve, cleanCurve, bbox, sizeOf, straightRun } from './src/curve.js';
import { synthesise, EFFORT } from './src/synth.js';
import { cognates } from './src/cognate.js';
import { plan, planAt, cutSvg, cutDxf, instructions, DEFAULTS } from './src/build.js';
import { walk } from './src/walk.js';
import { animatedSvg } from './src/picture.js';
import { LIBRARY } from './src/library.js';

const HELP = `trammel: draw a curve, get a linkage that draws it

  trammel draw CURVE [--size mm, normally 100] [--bars 4|6] [--effort quick|normal|thorough]
                     [--open|--closed] [--seed n] [--min-angle deg] [--count n] [--out dir]
  trammel check MACHINE                       motion, jams, force angles
  trammel cognates MACHINE [--out dir]        other four-bars for the same curve
  trammel build MACHINE [--out dir] [--size-factor f] [--thickness mm] [--bolt mm]
                     [--half mm] [--head mm] [--pen mm] [--clearance mm] [--max-layers n]
  trammel walk MACHINE [--pairs n] [--one-sided]
  trammel list                                named curves and machines

CURVE is a named shape, or a file: SVG with one path, x,y lines, or JSON points.
MACHINE is a named machine or a text file written by draw.
`;
class Usage extends Error {}
const FLAGS = { draw: 'size bars effort open! closed! seed min-angle count out', check: '', cognates: 'out', build: 'out size-factor thickness bolt half head pen clearance max-layers', walk: 'pairs one-sided!', list: '' };

function args(argv) {
  const [cmd, ...rest] = argv; if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') return { cmd: 'help' };
  if (!(cmd in FLAGS)) throw new Usage(`there is no command "${cmd}"`);
  const known = new Map(FLAGS[cmd].split(' ').filter(Boolean).map((f) => [f.replace('!', ''), f.endsWith('!')])), o = {}, pos = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--help') return { cmd: 'help' };
    if (!rest[i].startsWith('--')) { pos.push(rest[i]); continue; }
    const [k, inline] = rest[i].slice(2).split(/=(.*)/s); if (!known.has(k)) throw new Usage(`${cmd} has no option --${k}`);
    if (known.get(k)) o[k] = true; else { const v = inline ?? rest[++i]; if (v === undefined) throw new Usage(`--${k} needs a value`); o[k] = v; }
  }
  if (cmd !== 'list' && pos.length !== 1) throw new Usage(`${cmd} takes one ${cmd === 'draw' ? 'curve' : 'machine'}`);
  return { cmd, pos, o };
}
const number = (o, k, d, lo = -Infinity, hi = Infinity) => { if (o[k] === undefined) return d; const v = Number(o[k]); if (!Number.isFinite(v) || v < lo || v > hi) throw new Usage(`--${k} must be a number${lo > -Infinity ? ` from ${lo}` : ''}${hi < Infinity ? ` to ${hi}` : ''}`); return v; };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function read(file, what, names) { try { return fs.readFileSync(file, 'utf8'); } catch (e) { throw new Usage(e.code === 'ENOENT' ? `"${file}" is not a file or a named ${what} (${Object.keys(names).join(', ')})` : `cannot read ${file}: ${e.message}`); } }
const machine = (s) => parseMech(has(LIBRARY, s) ? LIBRARY[s] : read(s, 'machine', LIBRARY));
const save = (dir, name, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
const pct = (v) => `${(100 * v).toFixed(2)}%`;

const commands = {
  help() { process.stdout.write(HELP); },
  list() { console.log(`curves:   ${Object.keys(SHAPES).join(', ')}\nmachines: ${Object.keys(LIBRARY).join(', ')}`); },
  draw([src], o) {
    if (o.open && o.closed) throw new Usage('choose --open or --closed, not both');
    if (o.effort !== undefined && !has(EFFORT, o.effort)) throw new Usage('--effort is quick, normal or thorough');
    const bars = number(o, 'bars', 0); if (![0, 4, 6].includes(bars)) throw new Usage('--bars is 4 or 6');
    const c = has(SHAPES, src) ? { pts: SHAPES[src].pts(), closed: SHAPES[src].closed } : parseCurve(read(src, 'curve', SHAPES));
    const closed = o.open ? false : o.closed ? true : c.closed, k = number(o, 'size', 100, 1, 10000) / sizeOf(c.pts), b = bbox(c.pts);
    const pts = c.pts.map(([x, y]) => [(x - (b.x0 + b.x1) / 2) * k, (y - (b.y0 + b.y1) / 2) * k]), tty = process.stderr.isTTY;
    const r = synthesise(pts, { closed, bars, effort: o.effort, seed: number(o, 'seed', 1), minTrans: number(o, 'min-angle', 25, 0, 75), count: Math.round(number(o, 'count', 5, 1, 20)), onProgress: tty ? (t, f) => process.stderr.write(`\r\x1b[K${t} ${Math.round(100 * f)}%`) : undefined });
    if (tty) process.stderr.write('\r\x1b[K');
    console.log(`${r.closed ? 'Closed curve' : 'Open stroke'}, ${r.size.toFixed(1)} mm across`);
    if (!r.designs.length) { console.log('No linkage found. Try --effort thorough, or a smaller --min-angle.'); process.exitCode = 1; return; }
    console.log('  #  bars  typical error  worst error  force angle  layers');
    r.designs.forEach((d, i) => {
      console.log(`  ${i + 1}  ${d.bars}     ${pct(d.rms).padStart(8)}      ${pct(d.max).padStart(8)}     ${d.minTrans.toFixed(0).padStart(4)}°       ${d.build ? d.build.layers + (d.build.scale > 1 ? ` at ${d.build.scale.toFixed(2)}x size` : '') : 'cannot be stacked'}${d.arc ? `   on crank ${(((d.arc[0] % 360) + 360) % 360).toFixed(0)}° to ${((((d.arc[0] % 360) + 360) % 360) + d.arc[1] - d.arc[0]).toFixed(0)}°` : ''}`);
      if (o.out) { save(o.out, `design-${i + 1}.txt`, formatMech(d.mech)); save(o.out, `design-${i + 1}.svg`, animatedSvg(d.mech, { target: r.target, closed: r.closed })); }
    });
    if (r.designs[0].rms > 0.02) console.log('The best is more than 2% off: this curve is hard for so few bars.');
    if (o.out) console.log(`Wrote ${r.designs.length} machines and moving pictures to ${o.out}/`);
  },
  check([src]) {
    const m = machine(src), a = analyse(m, 720); console.log(m.title);
    console.log(`parts: ${m.bodies.filter((b) => !b.ground).map((b) => b.name).join(', ')}`);
    if (!a.ok) { const j = a.jams; console.log(j.length ? `JAMS for crank angles ${j.map(([p, q]) => `${p.toFixed(2)}° to ${q.toFixed(2)}°`).join(', ')}` : `LOCKS near ${(a.worst.phi * 180 / Math.PI).toFixed(2)}°: two bars fall in line there`); process.exitCode = 1; return; }
    console.log(a.closed ? 'crank turns all the way round' : `runs from ${(a.range[0] * 180 / Math.PI).toFixed(1)}° to ${(a.range[1] * 180 / Math.PI).toFixed(1)}°`);
    for (const t of a.trans) console.log(`  joint ${t.joint}: worst force angle ${t.angle.toFixed(1)}° at crank ${(t.phi * 180 / Math.PI).toFixed(0)}°${t.angle < 15 ? '  (weak)' : ''}`);
    m.trace.forEach((i, k) => { const b = bbox(a.curves[k]), s = straightRun(a.curves[k], a.closed); console.log(`  ${m.nodes[i].name} draws a curve ${b.w.toFixed(2)} x ${b.h.toFixed(2)} mm; straightest run ${s.length.toFixed(1)} mm, off by ${s.off.toExponential(1)} mm`); });
  },
  cognates([src], o) {
    const m = machine(src), c = cognates(m); console.log(`third pivot at ${c.third.map((v) => v.toFixed(3)).join(', ')}`);
    c.list.forEach((d, i) => { console.log(`${d.name}: ${d.degenerate ? 'collapses to a point' : d.driven ? `a motor can drive it; worst force angle ${d.minTrans.toFixed(1)}°` : 'same curve, but its crank cannot turn all the way'}`); if (d.driven) { console.log(formatMech(d.mech).replace(/^/gm, '    ').trimEnd()); if (o.out) save(o.out, `cognate-${i + 1}.txt`, formatMech(d.mech)); } });
  },
  build([src], o) {
    const opt = {}; for (const k of Object.keys(DEFAULTS)) { const f = k === 'maxLayers' ? 'max-layers' : k; if (o[f] !== undefined) opt[k] = number(o, f, 0, 0.01, 1000); }
    const f = o['size-factor'] === undefined ? null : number(o, 'size-factor', 1, 0.01, 1000), m = machine(src), p = f ? planAt(transformMech(m, f), opt) : plan(m, opt);
    if (!p) { console.log(f ? 'No stacking works at this size. Leave out --size-factor to search for one that does.' : 'No stacking works, even at 6 times the size: some bar must pass through a bolt.'); process.exitCode = 1; return; }
    const s = (f || 1) * (p.scale || 1); if (!f && s > 1) console.log(`Too cramped as drawn. Smallest size that works: ${s.toFixed(3)} times.`);
    if (!o.out) { console.log(instructions(p)); return; }
    save(o.out, 'cut.svg', cutSvg(p)); save(o.out, 'cut.dxf', cutDxf(p)); save(o.out, 'assembly.md', instructions(p)); save(o.out, 'machine.txt', formatMech(p.mech));
    console.log(`${p.layers} layers. Wrote cut.svg, cut.dxf, assembly.md and machine.txt to ${o.out}/`);
  },
  walk([src], o) {
    const w = walk(machine(src), { pairs: number(o, 'pairs', 3), mirror: !o['one-sided'] });
    if (!w.stands) { console.log('It cannot stand: the centre of mass is never above its feet.'); process.exitCode = 1; return; }
    if (w.stands < 1) { console.log(`It falls over: balanced for only ${Math.floor(100 * w.stands)}% of a turn. Try more leg pairs.`); process.exitCode = 1; return; }
    console.log(`walks ${Math.abs(w.stride).toFixed(1)} mm per turn to the ${w.stride > 0 ? 'right' : 'left'} on ${w.legs.length} legs`);
    console.log(`  body bobs ${w.bob.toFixed(1)} mm and rocks ${w.rock.toFixed(1)}°\n  feet drag for ${pct(w.slip)} of the distance\n  feet lift up to ${w.lift.toFixed(1)} mm\n  balance margin ${w.margin.toFixed(1)} mm`);
  },
};
try { const { cmd, pos, o } = args(process.argv.slice(2)); commands[cmd](pos, o); } catch (e) {
  if (e instanceof Usage || e instanceof MechError || e instanceof CurveError) { console.error(`trammel: ${e.message}`); if (e instanceof Usage) console.error('Run "trammel help" for usage.'); process.exitCode = 2; } else if (e.code === 'EPIPE') process.exit(0); else throw e;
}
