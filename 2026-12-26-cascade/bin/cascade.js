#!/usr/bin/env node
import fs from 'node:fs';
import { compile, parsePattern, analyse, repair, PatternError, formatPattern, HAND_NAMES } from '../src/notation.js';
import { enumerate, countTheorem, countCyclic, transition, longestPrime } from '../src/states.js';
import { buildRoutine } from '../src/routine.js';
import { buildMotion, bodyReport, DEFAULTS } from '../src/physics.js';
import { tune } from '../src/tune.js';
import { readTrace, parseTrace, traceText, film, readClip } from '../src/read.js';
import { renderFrames, ladderSVG } from '../src/draw.js';
import { writeGIF } from '../src/gif.js';

const HELP = `cascade: a juggling laboratory

  cascade info <pattern>                 is it valid, how many balls, orbits, states
  cascade find <balls> <period>          list patterns
        --height H  --prime  --ground  --excited  --without 0,2  --with 7  --limit N
  cascade path <from> <to>               shortest transition [--height H]
  cascade longest <balls> <height>       longest prime pattern, with proof
  cascade routine <pattern[:times]> ...  glue patterns into one loop
  cascade body <pattern>                 hands, collisions, accuracy needed
  cascade tune <pattern>                 move the hands until nothing collides
  cascade gif <pattern> <out.gif>        animate [--tune] [--size px] [--seconds S]
  cascade ladder <pattern> <out.svg>     ladder diagram
  cascade film <pattern>                 unlabelled dots as CSV (t,x,y)
        --seconds 6 --fps 60 --noise 0.004 --drop 0.01 --seed 1
  cascade read <file.csv | file.gif>     work out the pattern from dots or pixels

  body, tune, gif and film also take --beat seconds, --dwell beats, --throw m, --catch m.
  Add --json for machine-readable output.
  Patterns: 531   [43]23   (4,2x)*   "<3p3|3p3>"   (quote anything with brackets)`;

const FLAGS = {
  json: 'bool', prime: 'bool', ground: 'bool', excited: 'bool', tune: 'bool', help: 'bool',
  height: 'num', limit: 'num', size: 'num', seconds: 'num', fps: 'num', noise: 'num', drop: 'num', seed: 'num',
  beat: 'num', dwell: 'num', throw: 'num', catch: 'num', without: 'text', with: 'text',
};
function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { pos.push(argv[i]); continue; }
    const [name, inline] = argv[i].slice(2).split(/=(.*)/s);
    const kind = FLAGS[name]; if (!kind) throw new PatternError(`Unknown option --${name}. Run "cascade help".`);
    if (kind === 'bool') { opt[name] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined || v === '') throw new PatternError(`--${name} needs a value.`);
    if (kind === 'num') { opt[name] = Number(v); if (!Number.isFinite(opt[name])) throw new PatternError(`--${name} needs a number, not "${v}".`); } else opt[name] = v;
  }
  return { pos, opt };
}
const need = (pos, n, usage) => { if (pos.length < n) throw new PatternError(`Usage: cascade ${usage}`); if (pos.length > n) throw new PatternError(`Too many arguments. Usage: cascade ${usage}`); };
const whole = (v, name) => { if (!/^\d+$/.test(v)) throw new PatternError(`${name} must be a whole number, not "${v}".`); return +v; };
const bodyOptions = (o) => Object.fromEntries([['beat', o.beat], ['dwell', o.dwell], ['throwX', o.throw], ['catchX', o.catch]].filter(([, v]) => v !== undefined));
const list = (t) => (t ? t.split(',').map((q) => { const v = parseInt(q.trim(), 36); if (Number.isNaN(v) || q.trim().length !== 1) throw new PatternError(`"${q}" is not a throw.`); return v; }) : []);
const between = (v, lo, hi, name) => { if (!(v >= lo && v <= hi)) throw new PatternError(`--${name} must be between ${lo} and ${hi}.`); return v; };
const cm = (m) => `${(m * 100).toFixed(1)} cm`;
const say = (rows) => { const w = Math.max(...rows.map((r) => r[0].length)); for (const [a, b] of rows) console.log(`${a.padEnd(w)}  ${b}`); };

function showBody(m) {
  const r = bodyReport(m);
  const rows = [['beat', `${m.beat.toFixed(3)} s, balls held for ${m.options.dwell} beats`]];
  for (const t of r.throws) rows.push([`${t.throw} on beat ${t.beat}`, `${m.pattern.jugglers > 1 ? `juggler ${t.juggler}, ` : ''}${HAND_NAMES[t.hand]} hand, rises ${t.rise.toFixed(2)} m, ${t.air.toFixed(2)} s in the air, may be ${t.tolerance.toFixed(1)}° off`]);
  if (r.hardest) rows.push(['hardest throw', `${r.hardest.throw}: ${r.hardest.tolerance.toFixed(1)}° either way (a hand can reach ${cm(m.options.reach)})`]);
  rows.push(['hands', `peak ${(r.accel / 9.81).toFixed(1)} g, moving up to ${cm(r.handTravel)} from rest height`]);
  rows.push(['closest balls', r.clearance === Infinity ? 'never meet' : r.clearance < 0 ? `COLLIDE: ${r.hits.length} pair${r.hits.length > 1 ? 's' : ''}, overlapping by up to ${cm(-r.clearance)}` : `${cm(r.clearance)} apart`]);
  say(rows); return r;
}

const COMMANDS = {
  info(pos, opt) {
    need(pos, 1, 'info <pattern>');
    let c;
    try { c = compile(pos[0]); } catch (e) {
      if (!(e instanceof PatternError)) throw e;
      const near = e.parsed ? repair(e.parsed) : [];
      if (opt.json) console.log(JSON.stringify({ valid: false, reason: e.message, near }));
      else {
        console.log(`${pos[0]}  not a valid pattern`); console.log(e.message);
        if (!e.parsed && Number.isInteger(e.at)) console.log(`  ${pos[0]}\n  ${' '.repeat(e.at)}^`);
        if (e.parsed) console.log(near.length ? `Near misses that work: ${near.join('  ')}` : 'No valid pattern is within two changes.');
      }
      process.exitCode = 1; return;
    }
    const a = analyse(c);
    const out = { valid: true, pattern: formatPattern(c.parsed), balls: c.balls, jugglers: c.jugglers, period: c.period, cycle: c.cycle, prime: a.prime, loops: a.loops, ground: a.ground, states: a.states, orbits: c.orbits.map((o) => ({ balls: o.balls, throws: o.throws.map((id) => c.throws[id].h) })) };
    if (opt.json) { console.log(JSON.stringify(out)); return; }
    const rows = [['pattern', out.pattern], ['balls', String(c.balls)], ['period', `${c.period} beat${c.period > 1 ? 's' : ''}${c.cycle !== c.period ? `, ${c.cycle} until both hands repeat` : ''}`]];
    if (c.jugglers > 1) rows.push(['jugglers', String(c.jugglers)]);
    rows.push(['prime', a.prime ? 'yes: no state comes back early' : `no: it is ${a.loops.join(' + ')}`]);
    if (a.ground !== null) rows.push(['start', a.ground ? 'can start straight from the basic pattern' : 'excited: needs a transition in from the basic pattern']);
    rows.push(['states', a.states.join('  ')]);
    rows.push(['orbits', out.orbits.map((o) => `${o.balls} ball${o.balls > 1 ? 's' : ''} doing ${o.throws.map((h) => h.toString(36)).join('-')}`).join('; ')]);
    say(rows);
  },
  find(pos, opt) {
    need(pos, 2, 'find <balls> <period>');
    if (opt.ground && opt.excited) throw new PatternError('Choose --ground or --excited, not both.');
    const b = whole(pos[0], 'Balls'); const n = whole(pos[1], 'Period'); const height = opt.height ?? b + 4;
    const r = enumerate({ balls: b, period: n, height, prime: !!opt.prime, ground: opt.ground ? true : opt.excited ? false : null, exclude: list(opt.without), include: list(opt.with), limit: opt.limit ?? 5000 });
    if (opt.json) { console.log(JSON.stringify(r)); return; }
    let line = ''; for (const p of r.patterns) { if (line.length + p.length > 78) { console.log(line.trimEnd()); line = ''; } line += `${p}  `; }
    if (line) console.log(line.trimEnd());
    console.log(`${r.patterns.length} pattern${r.patterns.length === 1 ? '' : 's'}${r.complete ? '' : ' (list cut short)'} up to height ${height}. With no height limit or filter there are ${countCyclic(b, n)}, or ${countTheorem(b, n)} counting every starting point and every repeat of a shorter one.`);
  },
  path(pos, opt) {
    need(pos, 2, 'path <from> <to>');
    const go = transition(pos[0], pos[1], { height: opt.height }); const back = transition(pos[1], pos[0], { height: opt.height });
    if (opt.json) { console.log(JSON.stringify({ go, back })); return; }
    const say1 = (a, b, r) => `${r.text ? `throw ${r.text}` : 'no extra throws'}${r.exit ? `, leaving ${a} after ${r.exit} throw${r.exit > 1 ? 's' : ''}` : ''}${r.entry ? `, joining ${b} at throw ${r.entry + 1}` : ''}`;
    say([[`${pos[0]} to ${pos[1]}`, say1(pos[0], pos[1], go)], [`${pos[1]} to ${pos[0]}`, say1(pos[1], pos[0], back)]]);
  },
  longest(pos, opt) {
    need(pos, 2, 'longest <balls> <height>');
    const r = longestPrime(whole(pos[0], 'Balls'), whole(pos[1], 'Height'), opt.limit ? { nodeLimit: opt.limit } : {});
    if (opt.json) { console.log(JSON.stringify(r)); return; }
    console.log(r.pattern);
    console.log(`${r.length} throws through ${r.states} states. ${r.proved ? 'Proved longest' : `Best found; no prime pattern can exceed ${r.upper}`}${r.proved ? (r.length === r.upper ? ': it meets the upper bound.' : ': the search was exhausted.') : '.'}`);
  },
  routine(pos, opt) {
    if (!pos.length) need(pos, 1, 'routine <pattern[:times]> ...');
    const items = pos.map((q) => { const [p, n] = q.split(':'); return { pattern: p, times: n === undefined ? 3 : whole(n, 'Times') }; });
    const r = buildRoutine(items, { height: opt.height });
    if (opt.json) { console.log(JSON.stringify(r)); return; }
    console.log(r.text);
    say(r.parts.map((p) => [p.kind === 'link' ? '  link' : p.pattern, p.text]));
    console.log(`${r.period} throws, ${r.balls} balls, loops for ever.`);
  },
  body(pos, opt) {
    need(pos, 1, 'body <pattern>'); const m = buildMotion(compile(pos[0]), bodyOptions(opt));
    if (opt.json) console.log(JSON.stringify(bodyReport(m))); else showBody(m);
  },
  tune(pos, opt) {
    need(pos, 1, 'tune <pattern>'); const c = compile(pos[0]); const r = tune(c, bodyOptions(opt), { seed: opt.seed ?? 1 });
    if (opt.json) { console.log(JSON.stringify(r)); return; }
    const was = bodyReport(buildMotion(c, bodyOptions(opt))).clearance;
    console.log(r.clean ? (was >= 0 ? `Already clean${was === Infinity ? '' : ` with ${cm(was)} to spare; now ${cm(r.clearance)}`}.` : `Clean: the closest balls went from overlapping by ${cm(-was)} to ${cm(r.clearance)} apart.`) : `Still colliding by ${cm(-r.clearance)} after ${r.evaluations} tries (it overlapped by ${cm(-was)}). That does not prove it impossible.`);
    const moved = Object.entries(r.offsets).filter(([, v]) => v.throw || v.catch || v.z);
    for (const [k, v] of moved) { const [b, j, h] = k.split('.').map(Number); const bits = []; if (v.throw) bits.push(`throw ${cm(Math.abs(v.throw))} further ${v.throw > 0 ? 'out' : 'in'}`); if (v.catch) bits.push(`catch ${cm(Math.abs(v.catch))} further ${v.catch > 0 ? 'out' : 'in'}`); if (v.z) bits.push(`${cm(Math.abs(v.z))} ${v.z > 0 ? 'forward' : 'back'}`); console.log(`  beat ${b + 1}${c.sync ? ` ${HAND_NAMES[h]}` : ''}${c.jugglers > 1 ? ` juggler ${j + 1}` : ''}: ${bits.join(', ')}`); }
    if (r.options.dwell !== (opt.dwell ?? DEFAULTS.dwell)) console.log(`  hold each ball ${r.options.dwell} beats`);
    if (!r.clean) process.exitCode = 1;
  },
  gif(pos, opt) {
    need(pos, 2, 'gif <pattern> <out.gif>'); const c = compile(pos[0]); let o = bodyOptions(opt); let off = {};
    if (opt.tune) { const r = tune(c, o); o = r.options; off = r.offsets; }
    const f = renderFrames(buildMotion(c, o, off), { height: Math.round(between(opt.size ?? 360, 120, 900, 'size')), seconds: opt.seconds === undefined ? null : between(opt.seconds, 0.1, 30, 'seconds') });
    const b = writeGIF(f); fs.writeFileSync(pos[1], b);
    console.log(`${pos[1]}: ${f.width}×${f.height}, ${f.frames.length} frames, ${Math.round(b.length / 1024)} KB`);
  },
  ladder(pos) { need(pos, 2, 'ladder <pattern> <out.svg>'); fs.writeFileSync(pos[1], ladderSVG(compile(pos[0]))); console.log(pos[1]); },
  film(pos, opt) {
    need(pos, 1, 'film <pattern>'); const m = buildMotion(compile(pos[0]), bodyOptions(opt));
    if (m.pattern.jugglers > 1) throw new PatternError('Only one juggler can be filmed.');
    process.stdout.write(traceText(film(m, { seconds: between(opt.seconds ?? 6, 0.5, 120, 'seconds'), fps: between(opt.fps ?? 60, 5, 1000, 'fps'), noise: between(opt.noise ?? 0.004, 0, 1, 'noise'), drop: between(opt.drop ?? 0.01, 0, 0.9, 'drop'), seed: opt.seed ?? 1 })));
  },
  read(pos, opt) {
    need(pos, 1, 'read <file.csv | file.gif>'); const raw = fs.readFileSync(pos[0]);
    const r = raw.subarray(0, 3).toString('latin1') === 'GIF' ? readClip(raw) : readTrace(parseTrace(raw.toString('utf8')));
    if (opt.json) { const { flights, ...rest } = r; console.log(JSON.stringify(rest)); return; }
    say([['pattern', `${r.pattern}${r.sure ? '' : '   (unsure: the evidence is thin, film it again or for longer)'}`], ['balls', `${r.balls}${r.dotsSeen !== r.balls ? ` (but ${r.dotsSeen} dots are usually visible)` : ''}`], ['beat', `${r.beat.toFixed(3)} s`],
      ['evidence', `${r.throws} throws, ${r.repeats.toFixed(1)} repeats${r.looped > 1 ? ` (clip played ${r.looped} times)` : ''}, ${(r.agreement * 100).toFixed(0)}% agree`],
      ['timing', `throws within ${(r.timingError * 1000).toFixed(0)} ms of the beat`], ['scale', `one unit is ${r.metresPerUnit.toPrecision(3)} m, judged from how fast things fall`]]);
  },
};

try {
  const { pos, opt } = parseArgs(process.argv.slice(2)); const cmd = pos.shift();
  if (!cmd || cmd === 'help' || opt.help) console.log(HELP);
  else if (!Object.hasOwn(COMMANDS, cmd)) throw new PatternError(`Unknown command "${cmd}". Run "cascade help".`);
  else COMMANDS[cmd](pos, opt);
} catch (e) {
  if (!(e instanceof PatternError) && !e.code && process.env.CASCADE_DEBUG) throw e;
  console.error(`cascade: ${e.code === 'ENOENT' ? `cannot open ${e.path}` : e.message}`); process.exitCode = 2;
}
