#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { RingingError, SYMBOLS, formatRow, rounds } from '../src/row.js';
import { describeSymmetry } from '../src/method.js';
import { callsFor } from '../src/calls.js';
import { prove } from '../src/touch.js';
import { compose, falseCourseHeads } from '../src/compose.js';
import { extentTheorem } from '../src/theorem.js';
import { findMethods, STANDARD_MINOR } from '../src/finder.js';
import { musicOf } from '../src/music.js';
import { renderRows, wavBytes } from '../src/bells.js';
import { lineSvg } from '../src/line.js';
import { audit } from '../src/audit.js';
import { loadLibrary } from '../src/node-library.js';

const HELP = `belfry - a change-ringing laboratory

  belfry search <words> [--stage N]           look up method names
  belfry info <method>                        class, lead head, symmetry, truth, falseness
  belfry line <method> [-o file.svg]          blue line [--bells 18] [--leads N] [--no-digits]
  belfry prove <method> "<calls>" [--rows]    ring a composition and check every row
  belfry compose <method> --length 1250-1350  search for true touches
         [--parts N] [--calls bs] [--fix 78] [--count N] [--time SECONDS] [--seed N]
  belfry theorem <method> [--calls b]         can these calls give the extent?
  belfry find --stage 6 --path dodging        enumerate methods
         [--standard] [--class Surprise] [--singles] [--irregular] [--max-blows N]
         [--limit N] [--time SECONDS] [--sample] [--seed N] [--count-only]
  belfry ring <method> ["<calls>"] -o x.wav   render tower bells [--gap SECONDS] [--rows N] [--tenor HZ]
  belfry audit [--stage N]                    compare the analyser with the Central Council library

<method> is a name ("Cambridge Surprise Minor", "bristol major") or notation ("6:-16-16-16,12").
Calls: p plain, b or - bob, s single, 3(ppb) repeats, W H M I B F V calling positions
(sH = single at home), <Kent> changes method. Redefine calls with --bob 14 --single 1234.
Add --json to info, prove, compose, theorem or find for machine-readable output.
Exit status: 0 fine, 1 the answer is no (false touch, nothing found), 2 bad input.`;

const FLAGS = new Set(['rows', 'json', 'no-digits', 'standard', 'singles', 'irregular', 'sample', 'count-only', 'help']);
const OPTIONS = {
  search: ['stage'], info: ['json', 'bob', 'single'], line: ['out', 'bells', 'leads', 'no-digits'],
  prove: ['rows', 'json', 'bob', 'single'],
  compose: ['length', 'parts', 'calls', 'fix', 'count', 'time', 'seed', 'json', 'bob', 'single'],
  theorem: ['calls', 'json', 'bob', 'single'],
  find: ['stage', 'path', 'standard', 'class', 'singles', 'irregular', 'max-blows', 'limit', 'time', 'sample', 'seed', 'count-only', 'json'],
  ring: ['out', 'gap', 'rows', 'tenor', 'bob', 'single'], audit: ['stage'],
};

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const pos = []; const opt = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    // A lone "-" or "-16..." is notation or a bob, not an option.
    const m = a === '-o' ? ['', 'out'] : /^--([a-z][a-z-]*)(?:=(.*))?$/.exec(a);
    if (!m) { pos.push(a); continue; }
    const name = m[1];
    if (name !== 'help' && OPTIONS[cmd] && !OPTIONS[cmd].includes(name)) throw new RingingError(`"belfry ${cmd}" has no option --${name}`);
    if (FLAGS.has(name) && !(name === 'rows' && cmd === 'ring')) { opt[name] = true; continue; }
    const v = m[2] ?? rest[++i];
    if (v === undefined) throw new RingingError(`--${name} needs a value`);
    opt[name] = v;
  }
  return { cmd, pos, opt };
}

function number(opt, name, fallback, { min = 0, max = Infinity, whole = true } = {}) {
  if (opt[name] === undefined) return fallback;
  const v = Number(opt[name]);
  if (!Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) {
    throw new RingingError(`--${name} must be a ${whole ? 'whole ' : ''}number${min ? ` from ${min}` : ''}${max < Infinity ? ` up to ${max}` : ''}`);
  }
  return v;
}

const bellList = (text, n) => [...(text ?? '').toUpperCase().replace(/[\s,]/g, '')].map((c) => {
  const i = SYMBOLS.indexOf(c);
  if (i < 0 || i >= n) throw new RingingError(`"${c}" is not one of the ${n} bells`);
  return i;
});
const customCalls = (opt) => ({ b: opt.bob, s: opt.single });
const out = (s = '') => process.stdout.write(`${s}\n`);
const json = (x) => out(JSON.stringify(x, null, 2));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function need(pos, lib) {
  if (!pos[0]) throw new RingingError('which method? Give a name or notation such as "6:-16-16-16,12"');
  return lib.resolve(pos[0]);
}

function musicLine(m) {
  const bits = [`${plural(m.backRuns, 'run')} of 4+ at the back`, `${m.frontRuns} at the front`];
  if (m.crus) bits.push(`${m.crus} combination roll-ups`);
  const named = Object.entries(m.named).filter(([, v]) => v).map(([k]) => k);
  if (named.length) bits.push(named.join(', '));
  return bits.join('; ');
}

const commands = {
  search({ pos, opt }) {
    if (!pos.length) throw new RingingError('search for what?');
    const hits = loadLibrary().search(pos.join(' '), { stage: number(opt, 'stage', null, { min: 3, max: 16 }) });
    for (const h of hits) out(`${h.title.padEnd(44)} ${h.stage}:${h.notation}`);
    if (!hits.length) { out('No method matches.'); return 1; }
    return 0;
  },

  info({ pos, opt }) {
    const m = need(pos, loadLibrary());
    const f = m.analyse();
    const calls = callsFor(m, customCalls(opt)).text;
    const fixed = m.stage >= 8 && m.stage % 2 === 0 && m.hunts.length === 1 ? rounds(m.stage).slice(6) : [];
    const falseness = fixed.length && f.truth.true && f.leadsInCourse === m.stage - 1 ? falseCourseHeads(m, fixed) : null;
    if (opt.json) { json({ title: m.title, ...f, calls, falseCourseHeads: falseness }); return 0; }
    out(m.title ?? '(unnamed method)');
    const line = (k, v) => out(`  ${k.padEnd(16)} ${v}`);
    line('Notation', f.notation);
    line('Class', `${f.classTitle} on ${f.stage} (${f.stageName})`);
    line('Lead', `${plural(f.leadLength, 'row')}, lead head ${f.leadHead}${f.code ? ` (code ${f.code})` : ' (irregular)'}`);
    line('Hunts', f.hunts.length ? f.hunts.join(', ') : 'none: every bell does the same kind of work');
    line('Plain course', `${plural(f.leadsInCourse, 'lead')}, ${plural(f.courseLength, 'row')}, ${f.truth.true ? 'true' : `FALSE: ${f.truth.row} at rows ${f.truth.first} and ${f.truth.again}`}`);
    line('Extent', `${f.extent} rows`);
    line('Symmetry', describeSymmetry(f.symmetry));
    line('Longest place', f.maxBlows === Infinity ? 'a bell never moves' : plural(f.maxBlows, 'blow'));
    line('Calls', Object.entries(calls).map(([k, v]) => `${k} = ${v}`).join(', ') || 'none standard (use --bob, --single)');
    if (falseness) {
      const inC = falseness.filter((x) => x.inCourse).map((x) => x.head); const outC = falseness.length - inC.length;
      line('False courses', falseness.length ? `${inC.join(' ') || 'none in course'}${outC ? ` (and ${outC} out of course)` : ''}` : 'none');
    }
    return 0;
  },

  line({ pos, opt }) {
    const m = need(pos, loadLibrary());
    const svg = lineSvg(m, {
      bells: opt.bells ? bellList(opt.bells, m.stage) : null, leads: number(opt, 'leads', null, { min: 1, max: 24 }), digits: !opt['no-digits'],
    });
    if (opt.out) { writeFileSync(opt.out, svg); out(`Wrote ${opt.out}`); } else out(svg);
    return 0;
  },

  prove({ pos, opt }) {
    const lib = loadLibrary();
    const m = need(pos, lib);
    if (!pos[1]) throw new RingingError('give the calls too, for example "3(WHW)" or "5p"');
    const r = prove(m, pos[1], { resolve: (x, s) => lib.resolve(x, s), custom: customCalls(opt) });
    const music = musicOf(r.rows.slice(1), m.stage);
    if (opt.json) {
      json({ method: m.title, length: r.length, comesRound: r.comesRound, true: r.true, end: r.end, partsNeeded: r.partsNeeded, unused: r.unused, repeats: r.repeats, music, rows: opt.rows ? r.rows.map(formatRow) : undefined });
      return r.true ? 0 : 1;
    }
    if (opt.rows) {
      const callAt = new Map(r.calls.map((c) => [c.row, c.call]));
      const heads = new Set(r.leads.map((l) => l.start));
      const bad = new Set(r.repeats.flatMap((x) => [x.first, x.again]));
      r.rows.forEach((x, i) => out(`${String(i).padStart(6)}  ${formatRow(x)}${heads.has(i) && i ? '  ----' : ''}${callAt.has(i) ? `  ${callAt.get(i)}` : ''}${bad.has(i) ? '  << repeated' : ''}`));
    }
    out(`${m.title ?? m.notation}: ${pos[1]}`);
    if (r.true) out(`TRUE. ${r.length} rows, ${plural(r.leads.length, 'lead')}, ${plural(r.calls.length, 'call')}.`);
    else if (r.repeats.length) {
      out(`FALSE. ${r.repeats.length} of ${r.length} rows are repeats${r.comesRound ? '' : ', and it does not come round'}.`);
      for (const x of r.repeats.slice(0, 8)) out(`  ${x.row}  at row ${x.first} and again at row ${x.again}`);
      if (r.repeats.length > 8) out(`  ... and ${r.repeats.length - 8} more`);
    }
    if (!r.comesRound) out(`${r.repeats.length ? '' : 'NOT ROUND. '}It ends at ${r.end}, not rounds.${r.repeats.length ? '' : ` Ring it ${r.partsNeeded} times to come round: "${r.partsNeeded}(${pos[1]})".`}`);
    if (r.unused) out(`Note: rounds came up early, with ${plural(r.unused, 'call')} still to make.`);
    out(`Music: ${musicLine(music)}.`);
    return r.true ? 0 : 1;
  },

  compose({ pos, opt }) {
    const m = need(pos, loadLibrary());
    const range = /^(\d+)(?:-(\d+))?$/.exec(opt.length ?? '');
    if (!range) throw new RingingError('--length is needed, such as --length 720 or --length 1250-1350');
    const o = {
      min: +range[1], max: +(range[2] ?? range[1]), parts: number(opt, 'parts', 1, { min: 1, max: 60 }),
      use: opt.calls ?? null, fix: bellList(opt.fix, m.stage), count: number(opt, 'count', 5, { min: 1, max: 100000 }),
      time: number(opt, 'time', 20, { min: 0.1, whole: false }) * 1000, seed: number(opt, 'seed', 1), custom: customCalls(opt),
    };
    const r = compose(m, o);
    if (opt.json) { json({ method: m.title, exhausted: r.exhausted, steps: r.steps, touches: r.touches }); return r.touches.length ? 0 : 1; }
    out(`${m.title ?? m.notation}, ${opt.length} rows${o.parts > 1 ? `, ${o.parts} parts` : ''}`);
    for (const t of r.touches) {
      out(`\n  ${t.length} rows, ${plural(t.calls, 'call')}   ${t.short}`);
      out(`  ${musicLine(t.music)}`);
    }
    if (r.touches.length) out('');
    if (r.exhausted) out(r.touches.length ? `That is all of them (different starting points of one touch counted once): ${r.touches.length} in total.` : 'None exists: every calling that comes round at a lead end was tried.');
    else if (r.touches.length < o.count) out(`Stopped at the time limit${r.touches.length ? '; there may be more' : ' without finding one; that proves nothing'}. Try --time, --parts or --fix.`);
    else out(`Stopped after ${o.count}; use --count for more.`);
    return r.touches.length ? 0 : 1;
  },

  theorem({ pos, opt }) {
    const m = need(pos, loadLibrary());
    const call = opt.calls ?? 'b';
    if (!/^[a-z]$/.test(call)) throw new RingingError('--calls takes one call letter here, such as b');
    const r = extentTheorem(m, call, customCalls(opt));
    if (opt.json) { json({ method: m.title, call, ...r }); return 0; }
    out(`Can plain leads and "${call}" calls alone give an extent of ${m.title ?? m.notation}?\n`);
    r.steps.forEach((s, i) => out(`  ${i + 1}. ${s}`));
    out(r.verdict === 'impossible' ? '\nImpossible. The argument above is a proof.' : '\nOpen: these arguments do not rule it out.');
    return 0;
  },

  find({ opt }) {
    const stage = number(opt, 'stage', 6, { min: 4, max: 10 });
    const path = opt.path ?? 'dodging';
    if (opt.standard && (stage !== 6 || path !== 'dodging')) throw new RingingError('--standard describes treble-dodging Minor: use it with --stage 6 --path dodging');
    const rules = {
      ...(opt.standard ? STANDARD_MINOR : {}),
      ...(opt['max-blows'] ? { maxBlows: number(opt, 'max-blows', 2, { min: 1, max: 20 }) } : {}),
      ...(opt.singles ? { singles: true } : {}), ...(opt.irregular ? { regular: false } : {}),
      klass: opt.class ? opt.class[0].toUpperCase() + opt.class.slice(1).toLowerCase().replace(' b', ' B').replace(' p', ' P') : null,
      limit: number(opt, 'limit', 100000, { min: 1 }), time: number(opt, 'time', 20, { min: 0.1, whole: false }) * 1000,
      sample: !!opt.sample, seed: number(opt, 'seed', 1),
    };
    const known = ['Bob', 'Place', 'Surprise', 'Delight', 'Treble Bob', 'Treble Place', 'Alliance', 'Hybrid'];
    if (rules.klass && !known.includes(rules.klass)) throw new RingingError(`--class must be one of ${known.join(', ')}`);
    const r = findMethods(stage, path, rules);
    const lib = loadLibrary();
    const rows = r.methods.map((m) => ({ notation: m.notation, class: m.analyse().class, code: m.analyse().code, name: lib.nameOf(m.changes) }));
    if (opt.json) { json({ exhausted: r.exhausted, count: rows.length, methods: rows }); return rows.length ? 0 : 1; }
    if (!opt['count-only']) for (const x of rows) out(`${x.notation.padEnd(46)} ${(x.code ?? '').padEnd(3)} ${x.name ?? `(unnamed ${x.class})`}`);
    const counts = rows.reduce((m, x) => m.set(x.class, (m.get(x.class) || 0) + 1), new Map());
    out(`${rows.length ? '\n' : ''}${plural(rows.length, 'method')}${counts.size ? `: ${[...counts].map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}. ${rows.filter((x) => x.name).length} are named in the library.`);
    out(r.exhausted ? 'The search was complete.' : `The search was ${opt.sample ? 'a random sample' : 'stopped early'}, so there may be more.${opt.sample ? '' : ' For big stages try --sample.'}`);
    return rows.length ? 0 : 1;
  },

  ring({ pos, opt }) {
    const lib = loadLibrary();
    const m = need(pos, lib);
    if (!opt.out) throw new RingingError('say where to write the sound: -o touch.wav');
    const r = pos[1] ? prove(m, pos[1], { resolve: (x, s) => lib.resolve(x, s), custom: customCalls(opt) }).rows : m.plainCourse();
    const limit = number(opt, 'rows', r.length + 1, { min: 1 });
    const start = rounds(m.stage);
    const rows = [start, start, ...r].slice(0, limit + 2); // a whole pull of rounds first
    const samples = renderRows(rows, { gap: number(opt, 'gap', 0.24, { min: 0.03, max: 2, whole: false }), tenor: number(opt, 'tenor', null, { min: 60, max: 2000, whole: false }) });
    writeFileSync(opt.out, wavBytes(samples));
    out(`Wrote ${opt.out}: ${rows.length} rows, ${(samples.length / 22050).toFixed(1)} seconds.`);
    return 0;
  },

  audit({ opt }) {
    const lib = loadLibrary();
    const r = audit(lib, { stage: number(opt, 'stage', null, { min: 3, max: 16 }) });
    out(`${r.total} library methods, analysed from bare notation:`);
    let wrong = 0;
    for (const [k, v] of Object.entries(r.fields)) {
      out(`  ${k.padEnd(14)} ${v.agree} agree, ${v.differ.length} differ`);
      wrong += v.differ.length;
      for (const d of v.differ.slice(0, 5)) out(`      ${d.title} (${d.notation}): Belfry says ${d.ours || 'none'}, library says ${d.theirs || 'none'}`);
    }
    return wrong ? 1 : 0;
  },
};

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.cmd || args.cmd === 'help' || args.cmd === '--help' || args.cmd === '-h' || args.opt.help) { out(HELP); return args.cmd ? 0 : 2; }
    if (!Object.hasOwn(commands, args.cmd)) throw new RingingError(`unknown command "${args.cmd}". Run "belfry help"`);
    return commands[args.cmd](args);
  } catch (e) {
    if (e instanceof RingingError || ['ENOENT', 'EACCES', 'EISDIR'].includes(e.code)) {
      process.stderr.write(`belfry: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
}
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });
process.exitCode = main();
