#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parsePattern } from '../src/pattern.js';
import { buildNet, relax, extent } from '../src/fabric.js';
import { compileToy } from '../src/toy.js';

const HELP = `picot - a crochet compiler

  picot make toy.toy [-o pattern.txt] [--obj model.obj]   shape to written pattern
  picot mesh model.obj --size 150 [--turn "90 0 0"] [--start top] [--gauge "5.1 x 4.6"]
                                                          a 3-D model to a pattern (size in mm)
  picot check pattern.txt                                 find mistakes in a written pattern
  picot shape pattern.txt [--obj model.obj]               what a written pattern will look like
  picot help

Use - to read a pattern from standard input. Exit status: 0 fine, 1 mistakes found, 2 could not run.`;

class Usage extends Error {}
const FLAGS = { make: ['-o', '--obj', '--effort'], mesh: ['-o', '--obj', '--size', '--turn', '--start', '--gauge', '--effort'], check: [], shape: ['--obj'] };

function args(cmd, list) {
  const files = [], opt = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.startsWith('-') && a !== '-') {
      if (!FLAGS[cmd].includes(a)) throw new Usage(`${cmd} has no option ${a}`);
      if (list[i + 1] === undefined) throw new Usage(`${a} needs a value`);
      opt[a.replace(/^-+/, '')] = list[++i];
    } else files.push(a);
  }
  if (files.length !== 1) throw new Usage(`${cmd} takes one file`);
  if (opt.effort !== undefined && !(Number.isInteger(+opt.effort) && +opt.effort >= 0 && +opt.effort <= 30)) throw new Usage('--effort is a whole number from 0 to 30');
  return { file: files[0], opt };
}
const read = f => { try { return fs.readFileSync(f === '-' ? 0 : f, 'utf8'); } catch (e) { throw new Usage(`cannot read ${f}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); } };
const write = (f, s) => { try { fs.writeFileSync(f, s); } catch (e) { throw new Usage(`cannot write ${f}: ${e.message}`); } };

function objText(parts) {
  const L = ['# made by picot, millimetres']; let base = 1;
  for (const { name, points, tris } of parts) {
    L.push(`o ${name.replace(/\W+/g, '_')}`);
    for (const p of points) L.push(`v ${p.map(v => v.toFixed(3)).join(' ')}`);
    for (const t of tris) L.push(`f ${t.map(i => i + base).join(' ')}`);
    base += points.length;
  }
  return L.join('\n') + '\n';
}
const points = (pos, f = p => p) => Array.from({ length: pos.length / 3 }, (_, i) => f([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]));

function showProblems(pat) {
  for (const p of pat.problems) {
    console.log(`${p.level} on line ${p.line}${p.piece ? ` (${p.piece})` : ''}: ${p.msg}`);
    for (const f of p.fixes ?? []) console.log(`    maybe: ${f.text}      (${f.from} -> ${f.to})`);
  }
}

function make(source, opt, load) {
  const tty = process.stderr.isTTY;
  const toy = compileToy(source, { load, effort: opt.effort === undefined ? 6 : +opt.effort, onProgress: n => { if (tty) process.stderr.write(`\r\x1b[Kworking out ${n}...`); } });
  if (tty) process.stderr.write('\r\x1b[K');
  if (opt.o) { write(opt.o, toy.text); console.error(`wrote ${opt.o}`); } else console.log(toy.text);
  if (opt.obj) { write(opt.obj, objText(toy.pieces.flatMap(p => p.copies.map((c, i) => ({ name: `${p.name}${i ? '_2' : ''}`, points: points(p.fit.sim.pos, c.pose), tris: p.fit.net.tris }))))); console.error(`wrote ${opt.obj}`); }
  console.error('\nHow close the crocheted shape comes to the one asked for (simulated from the text):');
  for (const p of toy.pieces) console.error(`  ${p.name.padEnd(22)} ${String(p.rounds.reduce((a, r) => a + r.out, 0)).padStart(5)} stitches   typically ${p.fit.rms.toFixed(1)} mm off, at worst ${p.fit.max.toFixed(1)} mm`);
}

try {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || ['help', '--help', '-h'].includes(cmd)) { console.log(HELP); process.exit(0); }
  if (!FLAGS[cmd]) throw new Usage(`no command "${cmd}"; try picot help`);
  const { file, opt } = args(cmd, rest);
  if (cmd === 'make') {
    const dir = file === '-' ? '.' : path.dirname(file);
    make(read(file), opt, f => read(path.resolve(dir, f)));
  } else if (cmd === 'mesh') {
    if (!opt.size) throw new Usage('mesh needs --size, the longest side in mm');
    const one = s => { if (/[\n\r]/.test(s)) throw new Usage('options must be on one line'); return s; };
    make([`toy ${path.basename(file).replace(/\.obj$/i, '')}`, `gauge ${one(opt.gauge ?? '5.1 x 4.6')}`, 'color yarn #b98a5e', 'part body yarn', 'mesh input', `scale ${one(opt.size)}`,
      opt.turn && `turn ${one(opt.turn)}`, opt.start && `start ${one(opt.start)}`].filter(Boolean).join('\n'), opt, () => read(file));
  } else {
    const pat = parsePattern(read(file));
    showProblems(pat);
    if (cmd === 'check') {
      for (const p of pat.pieces) console.log(`${p.name}: ${p.rounds.length} rounds, ${p.rounds.reduce((a, r) => a + (r.out ?? 0), 0)} stitches${p.make > 1 ? `, make ${p.make}` : ''}`);
      if (pat.ok) console.log('every round adds up');
    } else {
      const parts = []; let x = 0;
      for (const p of pat.pieces) {
        if (p.rounds.some(r => !r.ops)) { console.log(`${p.name}: fix the mistakes above first`); continue; }
        const net = buildNet(p), g = pat.gauge ?? { w: 5.1, h: 4.6 }, r = relax(net, g), e = extent(r.pos);
        console.log(`${p.name}: ${e.size.map(v => (v / 10).toFixed(1)).join(' x ')} cm, ${net.nodes.length} stitches${r.stuffed ? `, about ${(r.volume / 1000).toFixed(0)} ml of stuffing` : ', flat'}${pat.gauge ? '' : ' (assuming stitches of 5.1 x 4.6 mm)'}`);
        parts.push({ name: p.name, points: points(r.pos, q => [q[0] - e.lo[0] + x, q[1], q[2]]), tris: net.tris }); x += e.size[0] + 10;
      }
      if (opt.obj && parts.length) { write(opt.obj, objText(parts)); console.log(`wrote ${opt.obj}`); }
    }
    process.exitCode = pat.ok ? 0 : 1;
  }
} catch (e) {
  if (e instanceof Usage || e.constructor === Error || /Error$/.test(e.constructor.name) && !(e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError)) console.error(`picot: ${e.message}`);
  else console.error(e);
  process.exitCode = 2;
}
