import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Machine } from '../src/machine.js';
import { CPU } from '../src/cpu.js';
import { analyzeCycles, measureCycles } from '../src/timing.js';
import { Debugger } from '../src/debugger.js';

const cli = new URL('../cli.js', import.meta.url).pathname;
const sh = (...a) => spawnSync('node', [cli, ...a], { encoding: 'utf8' });
const tmp = (n, t) => { const p = `/tmp/sixfive-${process.pid}-${n}`; fs.writeFileSync(p, t); return p; };
const selftestSrc = fs.readFileSync(new URL('../programs/selftest.asm', import.meta.url), 'utf8');

function runSelftest() {
  const m = new Machine(); const r = m.loadSource(selftestSrc);
  let n = 0; while (m.cpu.pc !== r.symbols.finished && n++ < 2_000_000) m.step();
  assert.equal(m.cpu.pc, r.symbols.finished, 'selftest reaches its end');
  return { ran: m.mem[0xF0], failed: m.mem[0xF1] };
}

test('selftest.asm (6502 program checking the CPU from inside) passes: 43+ checks, 0 failures', () => {
  const { ran, failed } = runSelftest();
  assert.ok(ran >= 43); assert.equal(failed, 0);
  const r = sh('test'); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /0 failed/);
});

test('selftest has teeth: deliberately broken CPU behaviour is detected', () => {
  const mutants = {
    'CMP carry inverted': ['cmp', function (r, m) { const d = r - m; this.set(1, d < 0); this.nz(d); }],
    'ADC ignores carry-in': ['adc', function (m) { const save = this.p; this.p &= ~1; CPU.prototype.__adc.call(this, m); this.p = this.p; }],
    'SBC decimal disabled': ['sbc', function (m) { const d = this.p & 8; this.p &= ~8; CPU.prototype.__sbc.call(this, m); this.p |= d; }],
  };
  CPU.prototype.__adc = CPU.prototype.adc; CPU.prototype.__sbc = CPU.prototype.sbc;
  for (const [name, [method, fn]] of Object.entries(mutants)) {
    const orig = CPU.prototype[method];
    CPU.prototype[method] = fn;
    try { const { failed } = runSelftest(); assert.ok(failed > 0, `mutant "${name}" went undetected`); }
    finally { CPU.prototype[method] = orig; }
  }
  assert.equal(runSelftest().failed, 0, 'restored CPU passes again');
});

const timingSrc = `.org $06F0
start: BRK
f1: LDA #1
 BEQ skip
 LDX #5
skip: LDA $10,X
 RTS
lp: DEX
 BNE lp
 RTS
outer: JSR f1
 JSR f1
 RTS
rec: JSR rec
 RTS
ind: JMP ($0200)
fall: BEQ fe
 LDA $20FF,X
 RTS
fe: RTS
.org $07FA
cross: LDX #1
 BNE far
 .fill 4, $EA
far: RTS`;
const bounds = (m, a) => analyzeCycles((x) => m.mem[x], a);
test('timing: static bounds are exact for branches/calls/page-crossing and contain the measured cost', () => {
  const m = new Machine(); const S = m.loadSource(timingSrc).symbols;
  let st = bounds(m, S.f1);
  assert.deepEqual([st.bounded, st.min, st.max], [true, 15, 16]);
  assert.equal(measureCycles(m, S.f1), 16);                       // BEQ never taken since A=1
  st = bounds(m, S.outer); assert.deepEqual([st.min, st.max], [2 * (6 + 15) + 6, 2 * (6 + 16) + 6]);
  assert.equal(measureCycles(m, S.outer), 2 * (6 + 16) + 6);
  st = bounds(m, S.cross); assert.deepEqual([st.min, st.max], [2 + 4 + 6, 2 + 2 + 8 + 6]); // taken branch crosses a page: +1
  assert.equal(measureCycles(m, S.cross), 12);
  st = bounds(m, S.fall); assert.deepEqual([st.min, st.max], [3 + 6, 2 + 5 + 6]);        // LDA abs,X may page-cross
});
test('timing: loops, recursion and dynamic jumps are reported unbounded, never guessed', () => {
  const m = new Machine(); const S = m.loadSource(timingSrc).symbols;
  for (const l of ['lp', 'rec', 'ind']) { const st = bounds(m, S[l]); assert.equal(st.bounded, false, l); assert.ok(st.reason.length > 5); }
  assert.match(bounds(m, S.lp).reason, /loop/);
  assert.equal(measureCycles(m, S.lp), 1285);                    // X=0 -> 256 iterations: 255*5 + 4 + 2 (DEX) ... measured anyway
});
test('timing CLI prints static and measured, flags unknown labels', () => {
  const p = tmp('t.asm', timingSrc);
  let r = sh('time', p, 'f1'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /static:\s+15\.\.16 cycles/); assert.match(r.stdout, /measured: 16 cycles/);
  r = sh('time', p, 'lp'); assert.match(r.stdout, /unbounded \(loop/);
  r = sh('time', p, 'nope'); assert.equal(r.status, 1); assert.match(r.stderr, /no such label/);
});

test('trace CLI: one line per instruction with registers; --break stops at label', () => {
  const p = tmp('tr.asm', '.org $0600\nstart: LDX #3\nl: DEX\n BNE l\ndone: LDA #$42\n BRK');
  const r = sh('trace', p, '--break', 'done');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.match(lines[0], /^0600\s+A2 03\s+LDX #\$03\s+PC=0600/);
  assert.match(lines.at(-1), /breakpoint at \$0605/);
  assert.equal(lines.length, 1 + 3 * 2 + 1); // LDX + 3x(DEX,BNE) + the stop line
});
test('profiler: counts and cycles per opcode add up to the CPU cycle counter', () => {
  const m = new Machine(); const res = m.loadSource('.org $0600\nstart: LDX #10\nl: DEX\n BNE l\n LDA #1\n STA $10\n BRK');
  const d = new Debugger(m); const before = m.cpu.cycles; d.run(10000);
  const total = Object.values(d.opCounts).reduce((a, e) => a + e.cycles, 0);
  assert.equal(total, m.cpu.cycles - before);
  assert.equal(d.opCounts.DEX.count, 10); assert.equal(d.opCounts.BNE.count, 10);
  assert.equal(d.opCounts.BNE.cycles, 9 * 3 + 2);
  const rep = d.profileReport(res.symbols);
  assert.match(rep, /hottest addresses/); assert.match(rep, /l\s+DEX/);
  const r = sh("prof", "/nonexistent.asm"); assert.equal(r.status, 1);
});
test('watch/step-over: stepOver runs a whole JSR body as one step', () => {
  const m = new Machine(); m.loadSource('.org $0600\nstart: JSR sub\n LDA #9\n BRK\nsub: LDX #1\n INX\n RTS');
  const d = new Debugger(m);
  assert.ok(d.stepOver()); assert.equal(m.cpu.pc, 0x0603); assert.equal(m.cpu.x, 2);
  assert.ok(d.stepOver()); assert.equal(m.cpu.a, 9);
});
