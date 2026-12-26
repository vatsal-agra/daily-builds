import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { compile, PatternError } from '../src/notation.js';
import { enumerate } from '../src/states.js';
import { buildMotion, defaultBeat } from '../src/physics.js';
import { film, readTrace, readClip, samePattern, looksLike, parseTrace, traceText } from '../src/read.js';
import { renderFrames } from '../src/draw.js';
import { writeGIF, readGIF } from '../src/gif.js';
import { random } from './helpers.js';

const read = (t, o = {}, body = {}) => { const m = buildMotion(compile(t), body); return readTrace(film(m, { noise: 0.003, drop: 0.01, seconds: Math.max(6, m.period * 3 + 3), ...o })); };

test('named patterns of every kind are read from noisy dots', () => {
  for (const t of ['3', '4', '5', '40', '42', '423', '441', '531', '51', '71', '7131', '97531', '330', '312', '552', '[33]33', '[43]23', '[54]24', '(4,4)', '(4x,4x)', '(4,2x)*', '(6x,4)*', '(6,4x)(4x,6)']) { const r = read(t, { seconds: 9 }); assert.ok(samePattern(r.pattern, t), `${t} read as ${r.pattern}`); assert.equal(r.balls, compile(t).balls); }
});

test('unseen random patterns: at least 90% right, and no confident mistakes', () => {
  const r = random(987654); let right = 0; let wrong = 0; let total = 0; const sure = [];
  for (let i = 0; i < 100; i++) {
    const b = 2 + r(5); const n = 1 + r(6); const l = enumerate({ balls: b, period: n, height: b + 4, limit: 3000 }).patterns; const t = l[r(l.length)]; const c = compile(t);
    if (!c.throws.some((q) => !q.hold)) continue; // nothing thrown, nothing to see
    total++; const body = { dwell: 1.1 + r(5) / 10, beat: defaultBeat(c.maxHeight, 1.3) * (0.9 + r(3) / 10) };
    try { const q = read(t, { seed: 5000 + i, start: r(100) / 37 }, body); if (samePattern(q.pattern, t) || looksLike(q.pattern, t)) right++; else { wrong++; if (q.sure) sure.push(`${t} as ${q.pattern}`); } } catch (e) { assert.ok(e instanceof PatternError, e.stack); }
  }
  console.log(`# ${right} of ${total} right, ${wrong} wrong (${sure.length} of them marked sure)`);
  assert.ok(right / total >= 0.9); assert.deepEqual(sure, []);
});

test('units, direction, mirror and frame rate do not matter', () => {
  for (const o of [{ scale: 240, yDown: true }, { scale: 0.01 }, { fps: 120 }, { fps: 50 }]) assert.ok(samePattern(read('531', o).pattern, '531'));
  const r = read('531', { scale: 240, yDown: true }); assert.ok(r.yDown); assert.ok(Math.abs(r.metresPerUnit * 240 - 1) < 0.03); assert.ok(Math.abs(r.beat - 0.25) < 0.002);
});

test('nonsense is refused, not guessed at', () => {
  const r = random(4); const t = Array.from({ length: 300 }, (_, k) => k / 60);
  assert.throws(() => readTrace(t.flatMap((q) => [0, 1, 2].map(() => ({ t: q, x: r(1000) / 1000, y: r(1000) / 1000 })))), PatternError);
  assert.throws(() => readTrace(t.map((q) => ({ t: q, x: 1, y: 1 }))), PatternError);
  assert.throws(() => read('2'), PatternError); assert.throws(() => readTrace([]), /too short/); assert.throws(() => read('3', { fps: 10 }), /too slow/);
  assert.throws(() => parseTrace('t,x,y\n1,2\n'), /Line 2/); assert.throws(() => parseTrace('1,2,3\n1,b,3'), /Line 2/);
  const rows = parseTrace('t,x,y\r\n0;1;2\r\n# note\r\n1\t2\t3\r\n'); assert.deepEqual(rows, [{ t: 0, x: 1, y: 2 }, { t: 1, x: 2, y: 3 }]); assert.deepEqual(parseTrace(traceText(rows)), rows);
});

test('looksLike separates real differences from tempo', () => {
  for (const [a, b, same] of [['720', '3', true], ['6020', '40', true], ['(4,2)', '42', true], ['3', '4', false], ['531', '441', false], ['42', '[42]0', false], ['51', '3', false]]) assert.equal(looksLike(a, b), same, `${a} ${b}`);
  assert.ok(samePattern('531', '315')); assert.ok(samePattern('(4,2x)*', '(2x,4)(4,2x)')); assert.ok(!samePattern('531', '441')); assert.ok(samePattern('3', '333'));
});

const clip = (t) => { const f = renderFrames(buildMotion(compile(t)), { height: 360 }); return { f, bytes: writeGIF(f) }; };

test('GIF: our reader and an outside decoder both get every pixel back', (ctx) => {
  const { f, bytes } = clip('531'); const g = readGIF(bytes);
  assert.equal(g.frames.length, f.frames.length); assert.ok(Math.abs(g.duration - f.frames.length / 50) < 1e-9);
  const flat = (k) => { const o = new Uint8Array(f.width * f.height * 3); f.frames[k].forEach((v, i) => o.set(f.palette[v], i * 3)); return Buffer.from(o); };
  for (let k = 0; k < g.frames.length; k += 7) assert.ok(flat(k).equals(Buffer.from(g.frames[k].rgb)), `frame ${k}`);
  let out; try { out = execFileSync('python3', ['-c', 'import sys,io,hashlib\nfrom PIL import Image\ng=Image.open(io.BytesIO(sys.stdin.buffer.read()))\nfor k in range(0,g.n_frames,7):\n g.seek(k);print(hashlib.md5(g.convert("RGB").tobytes()).hexdigest())'], { input: bytes, stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim().split('\n'); } catch { ctx.diagnostic('Pillow is not installed; outside decoder skipped'); return; }
  return import('node:crypto').then(({ createHash }) => out.forEach((h, i) => assert.equal(createHash('md5').update(flat(i * 7)).digest('hex'), h)));
});

test('patterns are read back from the pixels of a GIF', () => {
  for (const t of ['3', '441', '531', '42', '7131', '(4,2x)*', '[33]33', '645']) { const r = readClip(clip(t).bytes); assert.ok(samePattern(r.pattern, t), `${t} read as ${r.pattern}`); }
});

test('damaged GIFs give a plain message', () => {
  const { bytes } = clip('3'); const r = random(8);
  assert.throws(() => readGIF(new Uint8Array(3)), /not a GIF/); assert.throws(() => readGIF(bytes.slice(0, 9000)), PatternError);
  for (let i = 0; i < 25; i++) { const b = bytes.slice(0, 60000); for (let k = 0; k < 5; k++) b[r(b.length)] ^= 1 + r(255); try { readGIF(b); } catch (e) { assert.ok(e instanceof PatternError, e.stack); } }
});
