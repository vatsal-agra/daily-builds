// Regression tests for REVIEW.md findings.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { Machine } from '../src/machine.js';
import { Debugger } from '../src/debugger.js';
import { createServer } from '../serve.js';

const cli = new URL('../cli.js', import.meta.url).pathname;
const sh = (...args) => spawnSync('node', [cli, ...args], { encoding: 'utf8' });
const tmp = (name, text) => { const p = `/tmp/sixfive-${process.pid}-${name}`; fs.writeFileSync(p, text); return p; };

test('#1 server survives malformed percent-escapes and still serves files; blocks traversal', async () => {
  const srv = createServer(); await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const get = (path) => new Promise((resolve, reject) => {
    // raw request so the client does not normalise the path
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end();
  });
  assert.equal(await get('/web/%E0%A4%A'), 400);
  assert.equal(await get('/web/index.html'), 200);
  assert.equal(await get('/web/../cli.js'), 404);
  assert.equal(await get('/web/%2e%2e/cli.js'), 404);
  assert.equal(await get('/programs/snake.asm'), 200);
  assert.equal(await get('/nope'), 404);
  srv.close();
});

function dbgFor(src) { const m = new Machine(); m.loadSource(src); return { m, d: new Debugger(m) }; }
const LOOP = `.org $0600
start: LDX #0
l1: INX
 NOP
 NOP
target: INY
 JMP l1`;

test('#2 breakpoint is never skipped no matter where a run slice ends', () => {
  for (let slice = 1; slice <= 14; slice++) {
    const { m, d } = dbgFor(LOOP);
    const t = m.symbols.target; d.addBreakpoint(t);
    let hits = 0, guard = 0;
    while (hits < 5 && guard++ < 10000) {
      const why = d.run(slice);
      if (why.startsWith('breakpoint')) { hits++; assert.equal(m.cpu.pc, t); }
    }
    assert.equal(hits, 5, `slice=${slice}`);
    assert.equal(m.cpu.y, 4, `slice=${slice}: Y counts the instructions executed at the breakpoint (hit 5 => 4 passes)`);
  }
});
test('#2b trace stops at breakpoints and can be resumed past them', () => {
  const { m, d } = dbgFor(LOOP);
  d.addBreakpoint(m.symbols.target);
  const l1 = d.trace(1000); assert.match(d.stopReason, /breakpoint/);
  assert.equal(l1.length, 4); // LDX INX NOP NOP then stop before INY
  d.trace(1000); assert.match(d.stopReason, /breakpoint/); // second trace: steps off, loops, stops again
});

test('#3 read watchpoints fire on data reads only, not on instruction fetch; write watch fires on stores', () => {
  const src = `.org $0600\nstart: LDA $10\n STA $11\n NOP\n BRK`;
  let { m, d } = dbgFor(src); d.addWatch(0x0600, 'r');          // watching the opcode byte of LDA
  assert.equal(d.run(100), 'BRK reached');
  ({ m, d } = dbgFor(src)); d.addWatch(0x10, 'r');
  assert.match(d.run(100), /watchpoint: read of \$0010/);
  ({ m, d } = dbgFor(src)); d.addWatch(0x11, 'w');
  assert.match(d.run(100), /watchpoint: write \$00 to \$0011/);
  ({ m, d } = dbgFor(src)); d.addWatch(0x11, 'r');               // never read
  assert.equal(d.run(100), 'BRK reached');
  assert.throws(() => d.addWatch(1, 'x'), /watch kind/);
});

test('#7 CLI rejects unknown options, types --keys sequentially, reports CPU state on illegal opcode', () => {
  const p = tmp('a.asm', '.org $0600\nstart: LDA #1\nBRK');
  let r = sh('run', p, '--cycels', '5'); assert.equal(r.status, 1); assert.match(r.stderr, /unknown option --cycels/);
  r = sh('asm', p, '--bogus'); assert.equal(r.status, 1);
  // program that counts key presses: waits for a key in $FF, stores it, increments counter
  const q = tmp('k.asm', `.org $0600
start:
loop: LDA $FF
 BEQ loop
 LDX $20
 STA $30,X
 INC $20
 LDA #0
 STA $FF
 JMP loop`);
  r = sh('run', q, '--cycles', '40000', '--keys', 'wasd', '--key-interval', '5000', '--dump', '0x30:4');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /\$0030: 77 61 73 64/);
  const bad = tmp('bad.asm', '.org $0600\nstart: NOP\n .byte $02');
  r = sh('run', bad); assert.equal(r.status, 1); assert.match(r.stdout, /illegal opcode \$02 at \$0601.*PC=\$0601/);
  r = sh('asm', tmp('err.asm', 'LDA #1\nFOO\n')); assert.equal(r.status, 1); assert.match(r.stderr, /error: line 2: unknown mnemonic/);
  r = sh('nosuchcmd'); assert.equal(r.status, 2);
  r = sh('run', '/nonexistent.asm'); assert.equal(r.status, 1); assert.match(r.stderr, /no such file/);
});

test('#8 snake: reaching score 200 is a victory (green snake) instead of overflowing the ring buffer', () => {
  const m = new Machine({ seed: 9 });
  const r = m.loadSource(fs.readFileSync(new URL('../programs/snake.asm', import.meta.url), 'utf8'));
  const S = r.symbols;
  const tick = () => { for (let i = 0; i < 300000; i++) { m.cpu.step(); if (m.cpu.pc === S.main) return; } };
  tick();
  m.mem[S.SCORE] = 199;
  m.mem[0x0200 + 16 * 32 + 17] = 2; tick(); // eat -> score 200
  assert.equal(m.mem[S.SCORE], 200);
  let waiting = false; for (let i = 0; i < 100000 && !waiting; i++) { m.cpu.step(); if (m.cpu.pc === S['finish@wait']) waiting = true; }
  assert.ok(waiting, 'game ended');
  assert.equal(m.pixel(17, 16), 5, 'snake painted green on victory');
});

test('#9 web pragma / assets: life and plasma declare a speed pragma that matches a UI option', () => {
  const opts = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  for (const [name, mhz] of [['life', 5], ['plasma', 20]]) {
    const src = fs.readFileSync(new URL(`../programs/${name}.asm`, import.meta.url), 'utf8');
    const m = /^\s*;\s*speed:\s*([\d.]+)/m.exec(src);
    assert.equal(Number(m[1]), mhz); assert.ok(opts.includes(`value="${mhz}"`));
  }
});

test('#11 BRK takes 7 cycles total, hardware interrupt 7 cycles', () => {
  const m = new Machine(); m.mem[0x600] = 0x00; m.mem[0xFFFE] = 0x00; m.mem[0xFFFF] = 0x07; m.cpu.pc = 0x600;
  m.cpu.step(); assert.equal(m.cpu.cycles, 7);
  m.cpu.nmi(); const c = m.cpu.cycles; m.cpu.step(); assert.equal(m.cpu.cycles - c, 7);
});
