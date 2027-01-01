import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { integrate, solver } from '../src/grid.js';
import { invert, transport } from '../src/transport.js';
import { check } from '../src/optics.js';
import { compare, crop, design, designIn, disc, gridFor, shine } from '../src/design.js';
import { DRAWINGS, asSeen, drawing, lettering, onGrid } from '../src/picture.js';
import { light, readPng, shade, writePng } from '../src/png.js';

const near = (a, b, e, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} is not within ${e} of ${b}`);

test('grid solver finds a known answer with uneven and tilted coefficients', () => {
  const nx = 48, ny = 32, N = (nx + 1) * (ny + 1), u = new Float64Array(N), one = new Float64Array(nx * ny).fill(1);
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) u[n] = Math.cos(Math.PI * i / nx) * Math.cos(2 * Math.PI * j / ny);
  const a = one.map((_, k) => 1 + (k % 7) / 2), c = one.map((_, k) => 2 - (k % 5) / 4), x = one.map((_, k) => ((k % 3) - 1) * 0.5), b = new Float64Array(N), s = nx + 1;
  for (let j = 0, m = 0; j < ny; j++) for (let i = 0; i < nx; i++, m++) { const k = j * s + i, add = (p, q, w) => { const f = w * (u[p] - u[q]); b[p] += f; b[q] -= f; }; add(k + 1, k, a[m] / 2); add(k + s + 1, k + s, a[m] / 2); add(k + s, k, c[m] / 2); add(k + s + 1, k + 1, c[m] / 2); add(k + s + 1, k, x[m] / 2); add(k + 1, k + s, -x[m] / 2); }
  const v = solver(nx, ny, 1, a, c, x).solve(b, 1e-10, 200), d = v[0] - u[0]; for (let n = 0; n < N; n++) near(v[n] - d, u[n], 1e-6);
});
test('integrate recovers a surface from its slopes', () => {
  const nx = 64, ny = 48, dx = 0.5, dy = 0.7, h = [], p = [], q = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const x = i * dx, y = j * dy; h.push(0.01 * x * x - 0.02 * x * y + 0.015 * y * y); p.push(0.02 * x - 0.02 * y); q.push(-0.02 * x + 0.03 * y); }
  const g = integrate(nx, ny, dx, dy, p, q), d = g[0] - h[0]; for (let n = 0; n < h.length; n++) near(g[n] - d, h[n], 1e-5);
});
test('transport agrees with the exact answer in one dimension', () => {
  // picture brightness 1 + 0.8 cos(pi x) on [0, 1]: the piece position must be the running total of light
  const n = 128, s = n + 1, f = new Float64Array(s * s), g = new Float64Array(s * s).fill(1); for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) f[j * s + i] = 1 + 0.8 * Math.cos(Math.PI * i / n);
  const r = transport({ nx: n, ny: n, lx: 1, ly: 1, tx: 1, ty: 1, f, g, tol: 1e-4 }); assert.ok(r.err < 1e-3, `error ${r.err}`);
  for (let i = 1; i < n; i++) { const at = i / n + (r.u[40 * s + i + 1] - r.u[40 * s + i - 1]) * n / 2; near(at, i / n + 0.8 / Math.PI * Math.sin(Math.PI * i / n), 2e-3, `at ${i}`); }
});
test('every drawing is solved, down to 1% darks, without folding the map', () => {
  for (const name of Object.keys(DRAWINGS)) for (const dark of [0.06, 0.01]) {
    const n = 128, w = onGrid(drawing(name, 256), n, n), f = w.map((v) => dark + (1 - dark) * v), g = new Float64Array(f.length).fill(1), r = transport({ nx: n, ny: n, lx: 1, ly: 1, tx: 1, ty: 1, f, g }); assert.ok(r.err < 0.03 && !r.lift, `${name} ${dark}: ${r.err} lift ${r.lift}`);
    const [U, V] = invert(n, n, 1, 1, 1, 1, r.u); for (let j = 0; j <= n; j++) for (let i = 1; i <= n; i++) { const k = j * (n + 1) + i; assert.ok(U[k] >= U[k - 1] - 1e-6, `${name}: folded at ${i}, ${j}`); } assert.ok(V[0] === 0 && Math.abs(V[n * (n + 1)] - n) < 1e-6);
  }
});
test('aim and land are opposites, for every kind of set-up', () => {
  for (const kind of ['block', 'mirror']) for (const l of ['sun', 'lamp']) for (const [slant, lean] of [[0, 0], [30, 0], [45, 90], [20, 50]]) {
    const S = check({ kind, light: l, slant, lean, width: 80, height: 60 }); for (const [x, y, X, Y] of [[0, 0, 0, 0], [20, -15, 31, -22], [-35, 10, 10, 20], [5, -25, -40, 5]]) { const [p, q] = S.aim(x, y, 7, X, Y), r = S.land(x, y, 7, p, q); assert.ok(r.hit); near(r.X, X, 1e-6); near(r.Y, Y, 1e-6); }
  }
});
test('optics: textbook cases', () => {
  const S = check({ width: 50, height: 50, distance: 1000, base: 5 }); near(S.bend[0], 490, 1, 'a thin prism bends by (n - 1) times its angle');
  near(S.blur[0], 1000 * Math.tan(0.533 / 2 * Math.PI / 180), 0.05, 'the Sun at a metre'); near(S.land(0, 0, 5, 0, 0).power, 0.9241, 0.001, 'two faces of acrylic let 92% through');
  const m = check({ kind: 'mirror', slant: 0, distance: 1000 }); near(Math.abs(m.bend[0]), 2000, 1, 'a mirror turns light by twice its tilt'); const l = check({ kind: 'mirror', slant: 0, light: 'lamp', lampDistance: 500, lampSize: 4, distance: 1000 }); near(l.plain[0], 300, 0.5, 'a lamp spreads the patch'); near(l.blur[0], 4, 0.05, 'pinhole image of the lamp');
});
test('no light is counted that would have to enter through the side', () => { const S = check({ slant: 45, lean: 45 }); assert.equal(S.land(0, 49, 12, 0, 0).power, 0); assert.ok(S.land(0, -49, 12, 0, 0).power > 0.5); });
test('blur keeps the light and has the right size', () => {
  const W = 61, v = new Float64Array(W * W); v[30 * W + 30] = 1; const b = disc(v, W, W, 9.4, 6.2); near(b.reduce((a, c) => a + c), 1, 1e-9); let xx = 0, yy = 0; for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { xx += b[j * W + i] * (i - 30) ** 2; yy += b[j * W + i] * (j - 30) ** 2; } near(xx, 9.4 ** 2 / 4, 0.4); near(yy, 6.2 ** 2 / 4, 0.4);
});
test('designs match their pictures: kinds, lights, slants, sizes', () => {
  const sets = [{}, { kind: 'mirror' }, { light: 'lamp' }, { slant: 45, lean: 90 }, { slant: 40 }, { slant: 60, lean: 30, kind: 'mirror' }, { width: 300, height: 300, distance: 900, index: 1.6 }];
  for (const s of sets) for (const name of ['cat', 'moon']) { const S = check(s), D = design(S, 128, 128, onGrid(drawing(name, 256), 128, 128)); assert.ok(D.match > 0.97 && D.kept > 0.98 && !D.lift, `${name} ${JSON.stringify(s)}: ${D.match}`); assert.ok(Math.min(...D.h) === 0); }
});
test('the design is sharper than doing nothing about the blur', () => { const S = check({ distance: 400 }), w = onGrid(drawing('cat', 256), 128, 128), a = design(S, 128, 128, w), b = design(S, 128, 128, w, { sharpen: false }); assert.ok(a.off < 0.8 * b.off, `${a.off} against ${b.off}`); });
test('a flat piece throws an even patch', () => { const S = check({}), r = shine(S, 64, 64, new Float64Array(65 * 65)), c = crop(r, r.raw, 64, 64); for (let j = 2; j < 63; j++) for (let i = 2; i < 63; i++) near(c[j * 65 + i], 1, 0.01); });
test('a blank of a given thickness is used exactly', () => { const at = (base) => check({ width: 60, height: 60, ...(base ? { base } : {}) }), D = designIn(8, at(), at, 64, 64, onGrid(drawing('star', 128), 64, 64)); near(D.S.base + D.relief, 8, 1e-9); assert.throws(() => designIn(2, at(), at, 64, 64, onGrid(drawing('star', 128), 64, 64)), /too thin/); });
test('impossible wishes are refused with a reason', () => {
  for (const [s, re] of [[{ width: 5 }, /width/], [{ slant: 0, lean: 90 }, /graze/], [{ index: 1 }, /index/], [{ distance: NaN }, /distance/], [{ kind: 'vase' }, /block or a mirror/], [{ light: 'moon' }, /sun or lamp/], [{ picture: [900, 900] }, /too large/], [{ height: 400, distance: 120, slant: 30, lean: 90 }, /touch the wall/]]) assert.throws(() => check(s), re);
  const S = check({ distance: 30 }), n = 64; assert.throws(() => design(S, n, n, onGrid(drawing('cat', 128), n, n)), /sharply/); assert.throws(() => design(check({}), n, n, new Float64Array(65 * 65)), /black/); assert.throws(() => design(check({}), n, n, new Float64Array(65 * 65).fill(1)), /even brightness/);
});
test('PNG survives a round trip, 8 and 16 bit, packed and unpacked; damage is noticed', () => {
  const v = Float32Array.from({ length: 35 }, (_, i) => i / 34), un = (d) => zlib.inflateSync(d); for (const bits of [8, 16]) for (const pack of [undefined, (d) => zlib.deflateSync(d)]) { const b = writePng(7, 5, v, { bits, pack }), r = readPng(b, un); assert.deepEqual([r.w, r.h], [7, 5]); r.v.forEach((x, i) => near(shade(x), v[i], 0.003)); }
  const b = writePng(7, 5, v); assert.throws(() => readPng(b.subarray(0, 60), un), /cut short/); const c = b.slice(); c[45] ^= 1; assert.throws(() => readPng(c, un), /damaged/); assert.throws(() => readPng(new Uint8Array(3), un), /not a PNG/); near(shade(light(0.3)), 0.3, 1e-9);
});
test('pictures: the right way round, averaged, refused when too long', () => {
  const p = { w: 4, h: 2, v: Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0]) }, g = onGrid(p, 16, 16); assert.ok(g[16 * 17 + 16] > 0.9 && g[16 * 17] === 0 && g[0] === 0, 'top left for the viewer is +x, +y on the piece'); const s = asSeen(16, 16, g); assert.ok(s.v[0] > 0.9 && s.v[16] === 0);
  near(onGrid(drawing('moon'), 32, 32).reduce((a, b) => a + b), onGrid(drawing('moon'), 32, 32, { flip: true }).reduce((a, b) => a + b), 1e-6); assert.throws(() => lettering(' | '), /no text/); assert.throws(() => lettering('x'.repeat(30)), /at most/); assert.deepEqual(gridFor(100, 60, 256), [256, 160]); near(compare([1, 2, 3], [2, 4, 6]).match, 1, 1e-12);
});
