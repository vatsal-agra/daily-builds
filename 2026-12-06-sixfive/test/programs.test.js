import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Machine, SCREEN_BASE } from '../src/machine.js';

const load = (name, seed = 1) => {
  const m = new Machine({ seed });
  const r = m.loadSource(fs.readFileSync(new URL(`../programs/${name}.asm`, import.meta.url), 'utf8'));
  return { m, r };
};

test('primes.asm: smallest-prime-factor table equals an independent JS sieve', () => {
  const { m, r } = load('primes');
  m.run(5_000_000);
  assert.ok(m.brkHit, 'program finished');
  const spf = new Array(1024).fill(0);
  for (let i = 2; i < 1024; i++) if (spf[i] === 0) for (let j = 2 * i; j < 1024; j += i) if (spf[j] === 0) spf[j] = i;
  for (let n = 0; n < 1024; n++) assert.equal(m.mem[0x2000 + n], spf[n], `n=${n}`);
  for (let n = 2; n < 1024; n++) assert.equal(m.mem[SCREEN_BASE + n] === 1, spf[n] === 0, `screen n=${n}`);
  assert.equal(m.mem[SCREEN_BASE], 0); assert.equal(m.mem[SCREEN_BASE + 1], 0);
  const primes = spf.map((v, n) => (n >= 2 && v === 0 ? 1 : 0)).reduce((a, b) => a + b, 0);
  assert.equal(primes, 172); // pi(1023)
});

test('fib.asm: BCD digits for fib(0..31) match BigInt', () => {
  const { m } = load('fib');
  m.run(5_000_000);
  assert.ok(m.brkHit);
  let a = 0n, b = 1n;
  for (let k = 0; k < 32; k++) {
    const digits = a.toString().padStart(8, '0');
    let seenNonZero = false;
    for (let x = 0; x < 8; x++) {
      const d = Number(digits[x]); if (d) seenNonZero = true;
      const want = d ? d : (seenNonZero ? 11 : 0);
      assert.equal(m.pixel(x, k), want, `fib(${k}) digit ${x}`);
    }
    [a, b] = [b, a + b];
  }
});

function lifeStep(cells) {
  const n = Array.from({ length: 32 }, () => new Array(32).fill(0));
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) c += cells[(y + dy + 32) % 32][(x + dx + 32) % 32];
    n[y][x] = c === 3 || (cells[y][x] && c === 2) ? 1 : 0;
  }
  return n;
}
test('life.asm: 12 generations from a random seed match a JS reference on the torus', () => {
  const { m, r } = load('life', 7);
  const gen = r.symbols.gen;
  // run seed(), then stop each time PC reaches `gen`
  const grab = () => Array.from({ length: 32 }, (_, y) => Array.from({ length: 32 }, (_, x) => m.pixel(x, y)));
  const reachGen = () => { for (let i = 0; i < 3_000_000; i++) { m.cpu.step(); if (m.cpu.pc === gen) return; } assert.fail('gen not reached'); };
  reachGen();
  let ref = grab();
  assert.ok(ref.flat().some(Boolean));
  for (let g = 1; g <= 12; g++) { reachGen(); ref = lifeStep(ref); assert.deepEqual(grab(), ref, `generation ${g}`); }
});
test('life.asm: a glider on the torus wraps around the edge', () => {
  const { m, r } = load('life', 1);
  const gen = r.symbols.gen;
  const reachGen = () => { for (let i = 0; i < 3_000_000; i++) { m.cpu.step(); if (m.cpu.pc === gen) return; } assert.fail(); };
  reachGen();
  m.mem.fill(0, SCREEN_BASE, SCREEN_BASE + 1024);
  for (const [x, y] of [[30, 30], [31, 31], [29, 0], [30, 0], [31, 0]]) m.mem[SCREEN_BASE + y * 32 + x] = 1;
  // classic glider straddling the corner; after 4 generations it translates by (+1,+1) modulo 32
  const start = []; for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i]) start.push(i);
  for (let g = 0; g < 4; g++) reachGen();
  const end = []; for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i]) end.push(i);
  assert.equal(end.length, 5);
  const shifted = start.map((i) => (((i >> 5) + 1) % 32) * 32 + (((i & 31) + 1) % 32)).sort((a, b) => a - b);
  assert.deepEqual(end.sort((a, b) => a - b), shifted);
});

test('snake.asm: initial state, movement, steering, eating, growth, wall death, restart', () => {
  const { m, r } = load('snake', 3);
  const S = r.symbols;
  const px = (x, y) => m.pixel(x, y);
  const stepUntil = (pred, max = 3_000_000) => { for (let i = 0; i < max; i++) { m.cpu.step(); if (pred()) return true; } return false; };
  const atMainLoopTop = () => m.cpu.pc === S.main;
  stepUntil(atMainLoopTop);
  assert.equal([px(14, 16), px(15, 16), px(16, 16)].join(), '5,5,13');
  for (let i = 0; i < 32; i++) { assert.equal(px(i, 31), 12); assert.equal(px(0, i) === 12 || i === 0, true); }
  let foods = 0; for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i] === 2) foods++;
  assert.equal(foods, 1);
  // one tick moves right
  stepUntil(() => atMainLoopTop() && true); // finish first iteration
  assert.equal(px(17, 16), 13); assert.equal(px(14, 16), 0, 'tail erased'); assert.equal(px(16, 16), 5);
  // steer down
  m.key('s'.charCodeAt(0)); stepUntil(atMainLoopTop);
  assert.equal(px(17, 17), 13); assert.equal(m.mem[S.DIR], 4);
  // reverse direction is ignored
  m.key('w'.charCodeAt(0)); stepUntil(atMainLoopTop);
  assert.equal(m.mem[S.DIR], 4); assert.equal(px(17, 18), 13);
  // eating: put food right in front (below head), snake grows, score bar drawn, new food placed
  const lenBefore = (m.mem[S.HEAD] - m.mem[S.TAIL]) & 255;
  m.mem[SCREEN_BASE + 19 * 32 + 17] = 2;
  for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i] === 2 && i !== 19 * 32 + 17) m.mem[SCREEN_BASE + i] = 0;
  stepUntil(atMainLoopTop);
  assert.equal(m.mem[S.SCORE], 1); assert.equal(px(1, 0), 7);
  assert.equal((m.mem[S.HEAD] - m.mem[S.TAIL]) & 255, lenBefore + 1);
  let foods2 = 0; for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i] === 2) foods2++;
  assert.equal(foods2, 1, 'exactly one new food');
  // left turn then drive into own body is fatal; first test wall: keep going down until game over
  assert.ok(stepUntil(() => m.cpu.pc === S.gameover + 0 || m.cpu.pc === S['gameover@wait'], 20_000_000), 'dies on wall');
  assert.ok(stepUntil(() => m.cpu.pc === S['gameover@wait']));
  assert.equal(px(17, 29) === 2 || px(17, 30) === 2, true, 'snake painted red');
  // wait for key then restart
  for (let i = 0; i < 1000; i++) m.cpu.step();
  assert.equal(m.cpu.pc >= S['gameover@wait'] && m.cpu.pc <= S['gameover@wait'] + 5, true, 'still waiting');
  m.key(32);
  stepUntil(atMainLoopTop);
  assert.equal([px(14, 16), px(15, 16), px(16, 16)].join(), '5,5,13'); assert.equal(m.mem[S.SCORE], 0);
});

test('snake.asm: running into itself is fatal', () => {
  const { m, r } = load('snake', 5);
  const S = r.symbols;
  const tick = () => { for (let i = 0; i < 200000; i++) { m.cpu.step(); if (m.cpu.pc === S.main) return; } };
  tick();
  // grow to length 7 by planting food directly ahead, then loop: down, left, up
  const plant = (x, y) => { for (let i = 0; i < 1024; i++) if (m.mem[SCREEN_BASE + i] === 2) m.mem[SCREEN_BASE + i] = 0; m.mem[SCREEN_BASE + y * 32 + x] = 2; };
  plant(17, 16); tick();           // eat at (17,16)
  plant(18, 16); tick();
  plant(19, 16); tick();
  plant(20, 16); tick();
  assert.equal(m.mem[S.SCORE], 4);
  m.key('s'.charCodeAt(0)); tick(); m.key('a'.charCodeAt(0)); tick(); m.key('w'.charCodeAt(0)); tick();
  // head now moves up into the body segment => game over
  let died = false;
  for (let i = 0; i < 400000 && !died; i++) { m.cpu.step(); if (m.cpu.pc === S['gameover@wait']) died = true; }
  assert.ok(died, 'self collision detected');
});
