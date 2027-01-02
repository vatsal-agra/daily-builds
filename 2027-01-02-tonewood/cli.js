#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pool } from './pool.js';
import { MATERIALS, material } from './src/materials.js';
import { TUNINGS, cents, designInstrument, noteNumber, parseNotes, makeBar } from './src/design.js';
import { allFiles } from './src/make.js';
import { listen, readWav, writeWav } from './src/tap.js';
import { advise, calibrate, endsAt, hearBar, hearPlank, say } from './src/tune.js';
import { MALLETS, TUNES, perform } from './src/sound.js';

const HELP = `Tonewood: design and tune a marimba, xylophone or metallophone

  tonewood design C3-C6 --out my-marimba      design every bar, write the workshop files
  tonewood design "F4-C6 white" --material padauk --tuning xylophone --out xylo
  tonewood design C4,E4,G4 --planks planks.csv --out trio     each bar for its own plank
  tonewood plank tap.wav --size 450x50x22 --mass 480          what is this plank made of?
  tonewood tune my-marimba C4 tap.wav         where to sand this bar
  tonewood prove my-marimba                   work out the notes from the STL files
  tonewood play my-marimba --tune ode --out ode.wav           hear it before you build it
  tonewood rehearse C4 --times 4              the whole job on simulated wood
  tonewood materials

Notes: C4, F#3, Bb4. Ranges: C3-C6, add "white" for no sharps.
Design options
  --material NAME   ${Object.keys(MATERIALS).join(', ')}
  --tuning NAME     ${Object.keys(TUNINGS).join(', ')}, or ratios like 1:4:10
  --thick MM        thickness of the blank (21)      --hole MM   cord hole (6), 0 for none
  --width A:B       bar width, lowest to highest (58:40)
  --gap MM          between bars (7)                 --a4 HZ     pitch (442)
  --temperature C   for the resonator tubes (22)     --partials N  tune at most N (3)
Play options
  --tune NAME       ${Object.keys(TUNES).join(', ')}, or notes: "C4 E4:2 C4+G4 -"   --bpm N
  --mallet NAME     ${Object.keys(MALLETS).join(', ')}      --strike 0..0.5 (end..middle)      --dry  no tubes
Tap options
  --ends MM               tune: thickness at the ends, if they have been sanded
  --heard 262,1040,2590   use these frequencies instead of a recording`;

const die = (m) => { console.error(`tonewood: ${m}`); process.exit(1); };
const FLAGS = { design: 'material tuning thick hole width gap a4 temperature partials planks out', plank: 'size mass material heard', tune: 'heard ends', prove: '', play: 'tune bpm mallet strike dry out', rehearse: 'times seed material tuning thick width partials a4', materials: '', help: '' };
function parse(argv, cmd) {
  const pos = [], o = {}, known = FLAGS[cmd].split(' ').filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { pos.push(argv[i]); continue; }
    const k = argv[i].slice(2); if (!known.includes(k)) throw new Error(`"${cmd}" has no option --${k}${known.length ? `; it has ${known.map((x) => `--${x}`).join(' ')}` : ''}`);
    if (k === 'dry') { o[k] = true; continue; } if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`--${k} needs a value`); o[k] = argv[++i];
  } return { pos, o };
}
const num = (v, what) => { const n = Number(v); if (v === '' || !Number.isFinite(n)) throw new Error(`${what} must be a number, not "${v}"`); return n; };
const list = (v, what, sep = /[:,x]/) => v.split(sep).map((x) => num(x.trim(), what));
function designOptions(o) {
  const r = {}; if (o.material) r.material = o.material; if (o.tuning) r.tuning = /^[\d.:]+$/.test(o.tuning) ? list(o.tuning, 'a ratio') : o.tuning;
  if (o.thick) r.H = num(o.thick, '--thick') / 1000; if (o.hole) r.hole = num(o.hole, '--hole') / 1000; if (o.gap) r.gap = num(o.gap, '--gap') / 1000;
  if (o.width) { const w = list(o.width, '--width'); r.wide = w[0] / 1000; r.narrow = (w[1] ?? w[0]) / 1000; }
  for (const k of ['a4', 'temperature', 'partials']) if (o[k]) r[k] = num(o[k], `--${k}`); return r;
}
const heardList = (v) => { const h = list(v, '--heard', /[,\s]+/); if (!h.every((x) => x > 0)) throw new Error('--heard takes frequencies in Hz'); return h; };
const signed = (c) => (c === null || c === undefined || Number.isNaN(c) ? '   -  ' : `${c >= 0 ? '+' : ''}${c.toFixed(1)}`.padStart(6));
const load = (dir) => { const f = fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? path.join(dir, 'instrument.json') : dir; if (!fs.existsSync(f)) throw new Error(`no design found at ${dir}`); let i; try { i = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error(`${f} is not a Tonewood design`); } if (!Array.isArray(i.bars) || !i.settings) throw new Error(`${f} is not a Tonewood design`); return i; };
const matOf = (inst, b) => material(inst.settings.material, (inst.planks || {})[b.note]);
const sound = (file) => { if (!fs.existsSync(file)) throw new Error(`no such file: ${file}`); return readWav(fs.readFileSync(file)); };
const progress = (what) => (process.stderr.isTTY ? (d, n) => process.stderr.write(`\r${what} ${d}/${n}${d === n ? '\n' : ''}`) : undefined);
const showPeaks = (l) => { console.log(`${l.taps} tap${l.taps === 1 ? '' : 's'} heard`); for (const p of l.partials.filter((q) => q.level > -45).slice(0, 12)) console.log(`  ${p.f.toFixed(1).padStart(8)} Hz  ${p.level.toFixed(0).padStart(4)} dB  ${Number.isFinite(p.ring) ? `rings ${(p.ring * 1000).toFixed(0)} ms` : ''}${l.picked?.includes(p) ? `   <- partial ${l.picked.indexOf(p) + 1}` : ''}`); };

function readPlanks(file, key, notes) {
  if (!fs.existsSync(file)) throw new Error(`no such file: ${file}`);
  const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((r) => r.trim()).filter((r) => r && !r.startsWith('#')), out = {};
  for (const r of rows) {
    const c = r.split(',').map((x) => x.trim()); if (/^(bar|note)$/i.test(c[0])) continue; if (c.length < 6) throw new Error(`${file}: "${r}" should be note, length, width, thickness (mm), mass (g), then a WAV file or frequencies`);
    const n = noteNumber(c[0]), [L, b, h, m] = c.slice(1, 5).map((x) => num(x, `${file}: a size`)), size = { L: L / 1000, b: b / 1000, h: h / 1000, mass: m / 1000 }; if (!notes.includes(n)) { console.log(`note: plank for ${c[0]} is not used`); continue; }
    const f = /\.wav$/i.test(c[5]) ? hearPlank(sound(path.resolve(path.dirname(file), c[5])), size, key).picked.map((p) => p && p.f) : c.slice(5).map((x) => num(x, `${file}: a frequency`));
    const k = calibrate(size, f, key); out[n] = { E: k.E, G: k.G, rho: k.rho, size };
  } return out;
}

const CMD = {
  async design({ pos, o }) {
    if (pos.length !== 1) throw new Error('say which notes, for example: tonewood design C3-C6 (quote "C4-C6 white")');
    const notes = parseNotes(pos[0]), opt = designOptions(o), planks = o.planks ? readPlanks(o.planks, opt.material || 'rosewood', notes) : {}, inst = designInstrument(notes, opt, planks), s = inst.settings;
    for (const b of inst.bars) { const p = planks[b.note]; if (p && p.size.h < s.H - 1e-4) throw new Error(`the plank for ${b.name} is ${p.size.h * 1000} mm thick but the design needs ${s.H * 1000} mm: add --thick`); }
    inst.bars = await pool('./src/design.js', 'refineBar', inst.bars.map((b) => [b, s, matOf(inst, b)]), progress('shaping bars'));
    console.log(`${MATERIALS[s.material].name}, blank ${s.H * 1000} mm, tuned ${s.ratios.join(' : ')}, A4 = ${s.a4} Hz\n\n bar   pitch    length  width thinnest  holes at   partials off by (cents)   twist at`);
    for (const b of inst.bars) console.log(`${b.name.padStart(4)} ${b.f.toFixed(1).padStart(7)}  ${(b.L * 1000).toFixed(1).padStart(7)} ${(b.b * 1000).toFixed(1).padStart(6)} ${(b.thin * 1000).toFixed(1).padStart(7)} ${(b.holes[0] ? (b.holes[0].x * 1000).toFixed(1) : '-').padStart(9)}   ${[0, 1, 2].map((i) => (i < b.tuned ? signed(b.miss[i]) : '     .')).join(' ')}      x${(b.twist[0] / b.f).toFixed(2)}${b.ok ? '' : '   NOT IN TUNE'}`);
    for (const b of inst.bars) { const p = planks[b.note]; if (p && (p.size.L < b.L || p.size.b < b.b - 1e-4)) console.log(`warning: the plank for ${b.name} is too small; the bar is ${(b.L * 1000).toFixed(0)} x ${(b.b * 1000).toFixed(0)} mm`); }
    const bad = inst.bars.filter((b) => !b.ok); if (bad.length) console.log(`\nNo shape of this blank puts ${bad.map((b) => b.name).join(', ')} in tune. Try another --thick, a gentler --tuning or --partials 2.`);
    const less = inst.bars.filter((b) => b.ok && b.tuned < b.asked); if (less.length) console.log(`\nNot every overtone could be had: ${less.map((b) => `${b.name} has ${b.tuned} of ${b.asked}`).join(', ')}. The rest fall where they may. Another --thick or --tuning may do better.`);
    if (opt.hole > s.hole + 1e-6) console.log(`\nCord hole reduced to ${(s.hole * 1000).toFixed(1)} mm: no more than about a third of the thickness.`);
    const clash = inst.bars.filter((b) => b.ok && b.twist.some((t) => b.targets.some((f) => Math.abs(cents(t, f)) < 60))); if (clash.length) console.log(`\nTwisting falls close to a tuned partial on ${clash.map((b) => b.name).join(', ')}: a slightly different --width keeps them apart.`);
    if (o.out) { const out = allFiles({ ...inst, bars: inst.bars }, material(s.material)); fs.mkdirSync(path.join(o.out, 'stl'), { recursive: true }); for (const [n, d] of out) fs.writeFileSync(path.join(o.out, n), d); console.log(`\n${out.length} files written to ${o.out}: templates.pdf, STL, tables, frame plan, instrument.json`); } else console.log('\nAdd --out FOLDER to write the workshop files.');
    if (bad.length) process.exitCode = 2;
  },
  async plank({ pos, o }) {
    if (!o.size || !o.mass) throw new Error('give --size LENGTHxWIDTHxTHICKNESS in mm and --mass in grams'); const d = list(o.size, '--size'); if (d.length !== 3) throw new Error('--size needs three numbers, for example 450x50x22');
    const size = { L: d[0] / 1000, b: d[1] / 1000, h: d[2] / 1000, mass: num(o.mass, '--mass') / 1000 }, key = o.material || 'rosewood'; material(key); let heard;
    if (o.heard) heard = heardList(o.heard).slice(0, 3); else { if (pos.length !== 1) throw new Error('give one WAV file, or --heard'); const l = hearPlank(sound(pos[0]), size, key); showPeaks(l); heard = l.picked.map((p) => p && p.f); }
    const c = calibrate(size, heard, key), m = material(key);
    console.log(`\ndensity    ${c.rho.toFixed(0)} kg/m3  (book ${m.rho})\nstiffness  ${(c.E / 1e9).toFixed(2)} GPa along the grain  (book ${m.E / 1e9})\nshear      ${(c.G / 1e9).toFixed(2)} GPa${heard.filter(Boolean).length < 2 ? '  (mostly a guess: only one partial)' : ''}\nfit        ${c.off.map(signed).join(' ')} cents\n\nLine for planks.csv (put the note first):\n  C4,${d.join(',')},${o.mass},${heard.filter(Boolean).map((f) => f.toFixed(1)).join(',')}`);
    if (c.off.some((x) => x !== null && Math.abs(x) > 15)) console.log('\nThe partials do not fit one even piece of wood: check for a crack or a wrong size, or tap again.');
  },
  async tune({ pos, o }) {
    if (pos.length !== (o.heard ? 2 : 3)) throw new Error('usage: tonewood tune DESIGN NOTE tap.wav'); const inst = load(pos[0]), n = noteNumber(pos[1]), bar = inst.bars.find((b) => b.note === n); if (!bar) throw new Error(`${pos[1]} is not in this design`);
    const mat = matOf(inst, bar); let heard; if (o.heard) heard = heardList(o.heard).slice(0, bar.tuned); else { const l = hearBar(sound(pos[2]), bar, mat, 0.0005); showPeaks(l); heard = l.picked.map((p) => p && p.f); } while (heard.length < bar.tuned) heard.push(null);
    const ends = o.ends ? num(o.ends, '--ends') / 1000 : bar.H; if (!(ends > bar.H * 0.3 && ends <= bar.H * 1.02)) throw new Error(`--ends is the thickness of the bar at its ends now, at most ${(bar.H * 1000).toFixed(1)} mm`);
    const a = advise(bar, mat, heard, { taken: endsAt(bar, ends) }); console.log(`\n${bar.name}   wanted     heard   cents`); bar.targets.forEach((t, i) => console.log(`     ${t.toFixed(1).padStart(7)}  ${heard[i] ? heard[i].toFixed(1).padStart(8) : 'not heard'}  ${signed(a.off[i])}`));
    console.log(`\n${say(a).map((x) => `- ${x[0].toUpperCase()}${x.slice(1)}`).join('\n')}`); if (!a.done) console.log(`\nThen expect about ${a.then.map(signed).join(' ')} cents. Keep the strokes even, tap again after.`); if (a.spots.some((s) => s.to > bar.L * 0.4)) console.log('You will be thinning the ends: next time add --ends with their thickness in mm, so that they are not thinned too far.');
  },
  async prove({ pos }) {
    if (pos.length !== 1) throw new Error('usage: tonewood prove DESIGN'); const inst = load(pos[0]), dir = fs.statSync(pos[0]).isDirectory() ? pos[0] : path.dirname(pos[0]), jobs = inst.bars.map((b) => { const f = path.join(dir, 'stl', `${b.name.replace('#', 's')}.stl`); if (!fs.existsSync(f)) throw new Error(`missing ${f}`); return [fs.readFileSync(f), matOf(inst, b)]; });
    const got = await pool('./src/prove.js', 'notesOfStl', jobs, progress('solving')), { judge } = await import('./src/prove.js'); let bad = 0; console.log('From the STL files alone, in three dimensions:\n\n bar   partials (Hz)               off by (cents)        weight');
    got.forEach((g, i) => { const b = inst.bars[i], j = judge(b, g); if (!j.ok) bad++; console.log(`${b.name.padStart(4)}  ${[0, 1, 2].map((k) => (g.bend[k] && k < b.tuned ? g.bend[k].toFixed(1) : '.').padStart(8)).join('')}   ${[0, 1, 2].map((k) => (k < b.tuned ? signed(j.off[k]) : '     .')).join(' ')}   ${(g.mass * 1000).toFixed(0).padStart(5)} g${j.ok ? '' : '   FAIL'}`); });
    console.log(bad ? `\nFAIL: ${bad} of ${got.length} bars are off` : `\nPASS: ${got.length} bar${got.length === 1 ? '' : 's'} in tune`); if (bad) process.exitCode = 1;
  },
  async play({ pos, o }) {
    if (pos.length !== 1) throw new Error('usage: tonewood play DESIGN --tune ode --out ode.wav'); const inst = load(pos[0]), t = TUNES[o.tune || 'ode'] || { text: o.tune, bpm: 120 }, strike = o.strike ? num(o.strike, '--strike') : 0.5; if (strike < 0 || strike > 1) throw new Error('--strike runs from 0 (end) to 0.5 (middle)');
    const r = perform(inst, inst.bars.map((b) => matOf(inst, b)), t.text, { bpm: o.bpm ? num(o.bpm, '--bpm') : t.bpm, mallet: o.mallet || 'medium', strike, tube: !o.dry }), out = o.out || 'tune.wav'; fs.writeFileSync(out, writeWav(r.samples)); console.log(`${out}: ${(r.samples.length / 44100).toFixed(1)} s${r.moved ? `; ${r.moved} notes moved by octaves to fit the instrument` : ''}`);
  },
  async rehearse({ pos, o }) {
    if (pos.length !== 1) throw new Error('usage: tonewood rehearse C4'); const n = noteNumber(pos[0]), times = o.times ? num(o.times, '--times') : 3, seed = o.seed ? num(o.seed, '--seed') : 1; if (!(Number.isInteger(times) && times > 0 && times <= 200)) throw new Error('--times must be a whole number from 1 to 200');
    const opt = designOptions(o); makeBar(n, (await import('./src/design.js')).settings(opt), material(opt.material || 'rosewood'), { b: opt.wide || 0.058 });
    const r = await pool('./src/tune.js', 'rehearse', Array.from({ length: times }, (_, i) => [n, opt, seed + i]), progress('rehearsing')); let good = 0;
    for (const [i, x] of r.entries()) { console.log(`\nPlank ${i + 1}: stiffness measured ${(x.cal.E / 1e9).toFixed(1)} GPa, really ${(x.truth.E / 1e9).toFixed(1)}`); x.history.forEach((h, k) => { console.log(`  ${k ? `after sanding ${k}` : 'fresh from the saw'}: ${h.off.map(signed).join(' ')} cents`); if (i === 0) for (const s of h.advice) console.log(`      ${s}`); }); good += x.ok; }
    console.log(`\n${good} of ${times} bars in tune, ${(r.reduce((s, x) => s + x.sandings, 0) / times).toFixed(1)} sandings on average`); if (good < times) process.exitCode = 1;
  },
  async materials() { for (const [k, m] of Object.entries(MATERIALS)) console.log(`${k.padEnd(12)} ${m.name.padEnd(20)} ${String(m.rho).padStart(5)} kg/m3  ${(m.E / 1e9).toFixed(1).padStart(6)} GPa`); },
  async help() { console.log(HELP); },
};
const [cmd = 'help', ...rest] = process.argv.slice(2), name = /^(-h|--help)$/.test(cmd) ? 'help' : cmd;
if (!Object.hasOwn(CMD, name)) die(`unknown command "${cmd}"; try tonewood help`);
try { await CMD[name](parse(rest, name)); } catch (e) { die(process.env.TONEWOOD_DEBUG ? e.stack : e.message); }
