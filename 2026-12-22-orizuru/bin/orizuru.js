#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, writeFold, writeCp } from '../src/io.js';
import { buildPattern, PatternError } from '../src/pattern.js';
import { analyze } from '../src/analyze.js';
import { stateAt } from '../src/layers.js';
import { verifyState } from '../src/verify.js';
import { explain, repair } from '../src/blame.js';
import { renderPattern, renderFolded, maxDepth } from '../src/render.js';
import { LIBRARY } from '../src/library.js';
import { bundle } from '../scripts/bundle.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HELP = `orizuru: does this crease pattern fold flat, and how?

  orizuru check   <file>                 verdict, state count, vertex problems
  orizuru fold    <file> [-o out.svg] [--view front|back|xray|pattern]
                  [--state N] [--peel N] [--turn DEG]
  orizuru solve   <file> -o out.fold     assign unmarked creases, save layer order
  orizuru explain <file>                 smallest set of creases to blame
  orizuru repair  <file> -o out.fold     flip marks until it folds
  orizuru convert <in> -o <out>          between .fold and .cp
  orizuru gen     <name> [params...] -o <file>
  orizuru list                           built-in patterns
  orizuru serve   [--port 8080]          open the studio
  orizuru build                          write dist/orizuru.html (single file)

  <file> may be a .fold or .cp file, or @name for a built-in pattern.
  --time SECONDS limits solving (default 10). --json for machine output.
  Exit code: 0 folds flat, 1 does not, 2 usage or file error, 3 undecided.`;

class Usage extends Error {}

function parseArgs(argv) {
  const pos = [], opt = {};
  const valued = new Set(['o', 'view', 'state', 'peel', 'turn', 'time', 'port']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!/^--?[a-z]/.test(a)) { pos.push(a); continue; }
    const k = a.replace(/^--?/, '');
    if (k === 'json' || k === 'help' || k === 'h') opt[k] = true;
    else if (valued.has(k)) { if (argv[i + 1] === undefined) throw new Usage(`${a} needs a value.`); opt[k] = argv[++i]; } else throw new Usage(`Unknown option ${a}.`);
  }
  return { pos, opt };
}

function number(opt, k, dflt, { min = -Infinity, max = Infinity, int = false } = {}) {
  if (opt[k] === undefined) return dflt;
  const n = Number(opt[k]);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new Usage(`--${k} must be ${int ? 'a whole number' : 'a number'}${min > -Infinity ? ` of at least ${min}` : ''}${max < Infinity ? ` and at most ${max}` : ''}.`);
  return n;
}

function make(name, params) {
  const L = LIBRARY[name];
  if (!L) throw new Usage(`No built-in pattern called "${name}". Try: ${Object.keys(LIBRARY).join(', ')}.`);
  if (params.length > L.params.length) throw new Usage(`${name} takes ${L.params.length || 'no'} parameter(s).`);
  const p = L.params.map((d, i) => {
    if (params[i] === undefined) return d.value;
    const n = Number(params[i]);
    if (!Number.isFinite(n) || n < d.min || n > d.max || (d.step === 1 && !Number.isInteger(n))) throw new Usage(`${name}: ${d.name} must be between ${d.min} and ${d.max}.`);
    return n;
  });
  return { cp: buildPattern(L.make(...p)), title: L.title, turn: L.turn || 0 };
}

function read(file) {
  if (!file) throw new Usage('Which file?');
  if (file.startsWith('@')) return make(file.slice(1), []);
  return { ...load(fs.readFileSync(file, 'utf8'), file), turn: 0 };
}

function save(file, text) { fs.writeFileSync(file, text); console.log(`wrote ${file}`); }
const encode = (file, cp, extra) => {
  if (/\.cp$/i.test(file)) return writeCp(cp, extra?.state?.assign ?? cp.assign);
  if (/\.fold$/i.test(file)) return writeFold(cp, extra);
  throw new Usage('Output must end in .fold or .cp.');
};
const where = ([x, y]) => `(${+x.toFixed(4)}, ${+y.toFixed(4)})`;
const line = (cp, e) => `${{ M: 'mountain', V: 'valley' }[cp.assign[e]] || cp.assign[e]} ${where(cp.V[cp.E[e][0]])} to ${where(cp.V[cp.E[e][1]])}`;
const code = (a) => (a.foldable ? 0 : a.verdict === 'unknown' ? 3 : 1);

const commands = {
  check({ pos, opt }) {
    const { cp } = read(pos[0]);
    const a = analyze(cp, { timeMs: number(opt, 'time', 10, { min: 0.01 }) * 1000 });
    let verified = null;
    if (a.foldable) verified = verifyState(cp, a.folded, a.sol.overlay, stateAt(cp, a.folded, a.sol)).ok;
    if (opt.json) {
      console.log(JSON.stringify({
        verdict: a.verdict, foldable: a.foldable, summary: a.summary, states: a.foldable ? String(a.sol.count) : null, exact: a.sol?.exact ?? null, verified,
        panels: cp.faces.length, creases: cp.assign.filter((x) => x !== 'B').length, issues: cp.issues,
        failures: a.local.failures.map(({ at, rule, message }) => ({ at, rule, message })), solver: a.sol ? { ...a.sol.counts, ...a.sol.stats, ms: a.sol.ms } : null,
      }, null, 2));
      return code(a);
    }
    console.log(a.summary);
    console.log(`  ${cp.faces.length} panels, ${cp.assign.filter((x) => x !== 'B').length} creases, ${a.local.vertices.length} interior vertices`);
    for (const i of cp.issues) console.log(`  ${i.level}: ${i.message}${i.at ? ` at ${where(i.at)}` : ''}`);
    a.local.failures.slice(0, 10).forEach((f) => console.log(`  ${where(f.at)}  ${f.message}`));
    if (a.local.failures.length > 10) console.log(`  ... and ${a.local.failures.length - 10} more`);
    if (a.sol) {
      const { counts: c, stats: s } = a.sol;
      console.log(`  solver: ${c.variables} overlaps, ${c.creaseRules} crease rules, ${c.triples} triples; ${s.free} undecided after propagation, ${s.nodes} search nodes, ${a.sol.ms} ms`);
    }
    if (verified !== null) console.log(`  independent check of the first state: ${verified ? 'passed' : 'FAILED'}`);
    return code(a);
  },

  fold({ pos, opt }) {
    const { cp, turn } = read(pos[0]);
    const view = opt.view ?? 'front';
    if (!['front', 'back', 'xray', 'pattern'].includes(view)) throw new Usage('--view must be front, back, xray or pattern.');
    const n = number(opt, 'state', 1, { min: 1, int: true }), peel = number(opt, 'peel', 0, { min: 0, int: true });
    const a = analyze(cp, { timeMs: number(opt, 'time', 10, { min: 0.01 }) * 1000, countAll: n > 1, keep: 100000 });
    if (view === 'pattern' && !a.foldable) { emit(opt, renderPattern(cp, { failures: a.local.failures })); return code(a); }
    if (!a.foldable) { console.error(a.summary); return code(a); }
    if (BigInt(n) > a.sol.browsable) throw new Usage(`--state must be at most ${a.sol.browsable}.`);
    const st = stateAt(cp, a.folded, a.sol, BigInt(n - 1));
    if (peel >= maxDepth(st)) throw new Usage(`--peel must be below ${maxDepth(st)}, the number of layers.`);
    emit(opt, view === 'pattern' ? renderPattern(cp, { assign: st.assign }) : renderFolded(a.folded, a.sol.overlay, st, { view, peel, turn: number(opt, 'turn', turn) }));
    return 0;
  },

  solve({ pos, opt }) {
    if (!opt.o) throw new Usage('Say where to save with -o out.fold.');
    const { cp, title } = read(pos[0]);
    const a = analyze(cp, { timeMs: number(opt, 'time', 10, { min: 0.01 }) * 1000, countAll: false });
    if (!a.foldable) { console.error(a.summary); return code(a); }
    save(opt.o, encode(opt.o, cp, { title, folded: a.folded, state: stateAt(cp, a.folded, a.sol) }));
    return 0;
  },

  explain({ pos, opt }) {
    const { cp } = read(pos[0]);
    const x = explain(cp, { timeMs: number(opt, 'time', 10, { min: 0.01 }) * 1000 });
    if (opt.json) console.log(JSON.stringify(x, null, 2));
    else { console.log(x.message); for (const e of x.edges) console.log(`  ${line(cp, e)}`); }
    return x.status === 'foldable' ? 0 : x.status === 'unknown' ? 3 : 1;
  },

  repair({ pos, opt }) {
    const { cp, title } = read(pos[0]);
    const x = repair(cp, { timeMs: number(opt, 'time', 10, { min: 0.01 }) * 1000 });
    console.log(x.message);
    if (x.status !== 'ok') return x.status === 'unknown' ? 3 : 1;
    for (const e of x.flipped) console.log(`  was ${line(cp, e)}`);
    if (opt.o) save(opt.o, encode(opt.o, { ...cp, assign: x.assign }, { title }));
    return 0;
  },

  convert({ pos, opt }) {
    if (!opt.o) throw new Usage('Say where to save with -o.');
    const { cp, title } = read(pos[0]);
    save(opt.o, encode(opt.o, cp, { title }));
    return 0;
  },

  gen({ pos, opt }) {
    if (!opt.o) throw new Usage('Say where to save with -o.');
    const { cp, title } = make(pos[0], pos.slice(1));
    save(opt.o, encode(opt.o, cp, { title }));
    return 0;
  },

  list() {
    for (const [k, L] of Object.entries(LIBRARY)) {
      console.log(`${k.padEnd(8)} ${L.note}`);
      if (L.params.length) console.log(`${' '.repeat(8)} params: ${L.params.map((p) => `${p.name} (${p.value})`).join(', ')}`);
    }
    return 0;
  },

  build() {
    fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
    save(path.join(ROOT, 'dist', 'orizuru.html'), bundle(ROOT));
    return 0;
  },

  serve({ opt }) {
    const port = number(opt, 'port', 8080, { min: 0, max: 65535, int: true });
    const server = http.createServer((req, res) => {
      if (new URL(req.url, 'http://x').pathname !== '/') { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(bundle(ROOT));
    });
    server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken; try --port.` : e.message); process.exit(2); });
    server.listen(port, '127.0.0.1', () => console.log(`Orizuru studio: http://localhost:${server.address().port}/`));
    return null;
  },
};

process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

function emit(opt, svg) { if (opt.o) save(opt.o, svg); else process.stdout.write(svg + '\n'); }

try {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const cmd = pos.shift();
  if (!cmd || opt.help || opt.h) { console.log(HELP); process.exitCode = cmd || opt.help || opt.h ? 0 : 2; } else {
    if (!Object.hasOwn(commands, cmd)) throw new Usage(`Unknown command "${cmd}". Run orizuru --help.`);
    const c = commands[cmd]({ pos, opt });
    if (c !== null) process.exitCode = c;
  }
} catch (e) {
  if (e instanceof Usage || e instanceof PatternError || e.code) { console.error(e.code === 'ENOENT' ? `No such file: ${e.path}` : e.message); process.exitCode = 2; } else throw e;
}
