#!/usr/bin/env node
import fs from 'node:fs';
import { assemble, formatListing, AsmError } from './src/assembler.js';
import { disasmRange, formatLine, toSource } from './src/disasm.js';
import { Machine, SCREEN_BASE } from './src/machine.js';
import { Debugger } from './src/debugger.js';
import { analyzeCycles, measureCycles } from './src/timing.js';

const USAGE = `sixfive — a 6502 toolchain
usage:
  node cli.js asm <file.asm> [-o out.bin] [--listing] [--symbols] [--hex]   assemble
  node cli.js dis <file.bin|file.asm> [--org 0x0600] [--source]              disassemble
  node cli.js run <file.asm> [--cycles N] [--seed N] [--screen] [--keys wasd] [--dump 0x0200:16]
  node cli.js trace <file.asm> [--cycles N] [--break ADDR|label]...          instruction trace / breakpoints
  node cli.js prof <file.asm> [--cycles N]                                   profile by opcode and address
  node cli.js time <file.asm> <label> [--seed N]                            static min/max cycle bound vs measured cost of a subroutine
  node cli.js test                                                           run the assembly self-test (programs/selftest.asm)`;

const num = (s) => { const v = Number(String(s).replace(/^\$/, '0x')); if (!Number.isFinite(v)) throw new Error(`not a number: ${s}`); return v; };
const OPTIONS = {
  asm: ['o', 'listing', 'symbols', 'hex'],
  dis: ['org', 'source'],
  run: ['cycles', 'seed', 'screen', 'keys', 'key-interval', 'dump'],
  trace: ['cycles', 'seed', 'break'],
  prof: ['cycles', 'seed'],
  time: ['seed'],
  test: [],
};
function parseArgs(argv, allowed) {
  const pos = [], opt = {}, multi = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') || a === '-o') {
      const k = a.replace(/^-+/, '');
      if (allowed && !allowed.includes(k)) throw new Error(`unknown option ${a} for this command (allowed: ${allowed.map((x) => (x === 'o' ? '-o' : '--' + x)).join(' ') || 'none'})`);
      const next = argv[i + 1];
      if (['listing', 'symbols', 'hex', 'source', 'screen'].includes(k)) opt[k] = true;
      else { if (next === undefined) throw new Error(`option ${a} needs a value`); (multi[k] ||= []).push(next); opt[k] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opt, multi };
}
function readSource(file) {
  if (!file) throw new Error('missing input file');
  if (!fs.existsSync(file)) throw new Error(`no such file: ${file}`);
  return fs.readFileSync(file, 'utf8');
}
const hex = (n, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');

export function main(argv, out = (s) => process.stdout.write(s + '\n')) {
  const cmd = argv[0];
  const { pos, opt, multi } = parseArgs(argv.slice(1), OPTIONS[cmd]);
  switch (cmd) {
    case 'asm': {
      const res = assemble(readSource(pos[0]));
      if (opt.listing) out(formatListing(res));
      if (opt.symbols) for (const [k, v] of Object.entries(res.symbols).sort((a, b) => a[1] - b[1])) out(`${k.padEnd(16)} $${hex(v)}`);
      if (opt.o) {
        if (res.segments.length !== 1) throw new Error(`-o writes one contiguous segment but the program has ${res.segments.length}`);
        fs.writeFileSync(opt.o, Buffer.from(res.segments[0].bytes));
        out(`wrote ${res.segments[0].bytes.length} bytes at $${hex(res.segments[0].origin)} to ${opt.o}`);
      } else if (opt.hex) {
        for (const s of res.segments) out(`; org $${hex(s.origin)}\n` + s.bytes.map((b) => hex(b, 2)).join(' '));
      } else if (!opt.listing && !opt.symbols) out(`assembled ${res.size} bytes in ${res.segments.length} segment(s), ${Object.keys(res.symbols).length} symbols`);
      return 0;
    }
    case 'dis': {
      const f = pos[0];
      const org = opt.org !== undefined ? num(opt.org) : 0x0600;
      let bytes, origin = org;
      if (f && f.endsWith('.asm')) { const r = assemble(readSource(f)); const s = r.segments[0]; bytes = s.bytes; origin = opt.org !== undefined ? org : s.origin; }
      else { if (!f || !fs.existsSync(f)) throw new Error(`no such file: ${f}`); bytes = [...fs.readFileSync(f)]; }
      if (opt.source) { out(toSource(bytes, origin).trimEnd()); return 0; }
      for (const r of disasmRange((a) => bytes[a - origin] ?? 0, origin, origin + bytes.length)) out(formatLine(r));
      return 0;
    }
    case 'run': {
      const m = new Machine({ seed: opt.seed ? num(opt.seed) : 1 });
      m.loadSource(readSource(pos[0]));
      const maxC = opt.cycles ? num(opt.cycles) : 10_000_000;
      const interval = opt['key-interval'] ? num(opt['key-interval']) : 200_000;
      const keys = opt.keys ? [...opt.keys] : [];
      let used = 0, failure = null;
      try {
        // type one key every `interval` cycles (the program consumes $FF when it reads it)
        for (let slice = 0; used < maxC && !m.cpu.halted; slice++) {
          if (slice < keys.length) m.key(keys[slice].charCodeAt(0));
          const n = Math.min(interval, maxC - used);
          const ran = m.run(n); used += ran;
          if (m.cpu.halted) break;
        }
      } catch (e) { failure = e; }
      const c = m.cpu;
      const why = failure ? failure.message : m.brkHit ? 'BRK' : c.halted ? 'halted' : 'cycle limit';
      out(`stopped after ${used} cycles (${why}) PC=$${hex(c.pc)} A=$${hex(c.a, 2)} X=$${hex(c.x, 2)} Y=$${hex(c.y, 2)} SP=$${hex(c.sp, 2)} P=${flagStr(c.p)}`);
      if (opt.screen) out(m.screenText());
      if (opt.dump) { const [a, n] = opt.dump.split(':'); const st = num(a), len = num(n ?? 16); out(`$${hex(st)}: ` + [...m.mem.slice(st, st + len)].map((b) => hex(b, 2)).join(' ')); }
      return failure ? 1 : 0;
    }
    case 'trace': case 'prof': {
      const m = new Machine({ seed: opt.seed ? num(opt.seed) : 1 });
      const res = m.loadSource(readSource(pos[0]));
      const dbg = new Debugger(m);
      for (const b of multi.break || []) dbg.addBreakpoint(res.symbols[b] !== undefined ? res.symbols[b] : num(b));
      const maxC = opt.cycles ? num(opt.cycles) : 200_000;
      if (cmd === 'trace') {
        const lines = dbg.trace(maxC, 2000);
        for (const l of lines) out(l);
        out(`-- ${dbg.stopReason}`);
      } else {
        dbg.profileRun(maxC);
        out(dbg.profileReport(res.symbols));
      }
      return 0;
    }
    case 'time': {
      if (!pos[1]) throw new Error('usage: time <file.asm> <label>');
      const m = new Machine({ seed: opt.seed ? num(opt.seed) : 1 });
      const res = m.loadSource(readSource(pos[0]));
      const entry = res.symbols[pos[1]];
      if (entry === undefined) throw new Error(`no such label: ${pos[1]}`);
      const st = analyzeCycles((a) => m.mem[a], entry);
      out(st.bounded ? `static:   ${st.min}..${st.max} cycles (incl. RTS)` : `static:   unbounded (${st.reason})`);
      const meas = measureCycles(m, entry);
      out(`measured: ${meas} cycles`);
      if (st.bounded && (meas < st.min || meas > st.max)) { out('MISMATCH: measured cost outside the static bounds'); return 1; }
      return 0;
    }
    case 'test': {
      const m = new Machine();
      const r = m.loadSource(fs.readFileSync(new URL('./programs/selftest.asm', import.meta.url), 'utf8'));
      const stop = r.symbols.finished;
      let n = 0;
      while (m.cpu.pc !== stop && n++ < 5_000_000) m.step();
      if (m.cpu.pc !== stop) { out(`selftest: did not finish (stuck at $${hex(m.cpu.pc)})`); return 1; }
      const ran = m.mem[0xF0], failed = m.mem[0xF1];
      out(`selftest: ${ran} checks, ${failed} failed` + (failed ? ` (failing check numbers: ${[...m.mem.slice(0x300, 0x300 + failed)].join(', ')})` : ''));
      return failed === 0 && ran > 0 ? 0 : 1;
    }
    default: out(USAGE); return cmd ? 2 : 0;
  }
}
function flagStr(p) { return 'NV-BDIZC'.split('').map((ch, i) => (p & (0x80 >> i)) ? ch : ch.toLowerCase()).join(''); }

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); });
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) {
    if (e instanceof AsmError) { console.error(e.errors.map((x) => `error: line ${x.line}: ${x.message}`).join('\n')); }
    else console.error('error: ' + e.message);
    process.exitCode = 1;
  }
}
