import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { check } from '../src/optics.js';
import { design } from '../src/design.js';
import { drawing, lettering, onGrid } from '../src/picture.js';
import { howTo, passGap, toGcode, toHeightMap, toStl, wanted } from '../src/make.js';
import { agreement, fromGcode, fromStl, shoot } from '../src/prove.js';
import { readPng, shade } from '../src/png.js';

const piece = (name, s, n = 128) => design(check({ width: 60, height: 60, ...s }), n, n, onGrid(name.startsWith?.('text') ? lettering(name.slice(5)) : drawing(name, 256), n, n));
const lit = (p, D, photons = 3e5) => agreement(shoot(p, D.S, { photons, across: 64 }), wanted(D));

test('STL: sound, the right size, and photons find the picture, in every kind of set-up', () => {
  for (const [name, s] of [['cat', {}], ['moon', { kind: 'mirror' }], ['star', { light: 'lamp' }], ['cat', { slant: 45, lean: 90 }], ['moon', { slant: 35 }], ['cat', { kind: 'mirror', slant: 50, lean: 90, light: 'lamp' }]]) {
    const D = piece(name, s), p = fromStl(toStl(D)), r = shoot(p, D.S, { photons: 3e5, across: 64 }), m = agreement(r, wanted(D)); assert.ok(Math.abs(p.width - 60) < 1e-3 && Math.abs(p.thickest - D.S.base - D.relief) < 1e-3); assert.ok(m > 0.96, `${name} ${JSON.stringify(s)}: ${m}`); assert.ok(r.inFrame > 0.97, `in frame ${r.inFrame}`);
  }
});
test('photons notice spoiled pieces', () => {
  const D = piece('cat', {}), good = lit(fromStl(toStl(D)), D); const bad = (f) => lit(fromStl(toStl({ ...D, h: f })), D); assert.ok(good > 0.97); const n = D.nx + 1;
  assert.ok(bad(D.h.map((_, i) => D.h[(i / n | 0) * n + n - 1 - i % n])) < 0.9, 'mirror image'); assert.ok(bad(D.h.map((v) => v * 0.7)) < 0.9, 'too shallow'); assert.ok(bad(D.h.map(() => 0)) < 0.2, 'flat'); assert.ok(bad(D.h.map((v, i) => v + 0.01 * Math.sin(i % n * 1.3))) < good - 0.02, 'ripples of a hundredth of a millimetre');
  assert.ok(agreement(shoot(fromStl(toStl(D)), { ...D.S, distance: 600 }, { photons: 2e5, across: 64 }), wanted(D)) < 0.8, 'wall moved');
});
test('STL reader refuses broken solids', () => {
  const D = piece('star', {}, 32), b = toStl(D); assert.throws(() => fromStl(b.subarray(0, 500)), /cut short/); const hole = b.slice(0, b.length - 50); new DataView(hole.buffer).setUint32(80, (hole.length - 84) / 50, true); assert.throws(() => fromStl(hole), /hole/);
  const flip = b.slice(), d = new DataView(flip.buffer); for (let o = 84; o < flip.length; o += 50) for (let k = 0; k < 3; k++) { const t = d.getFloat32(o + 12 + 4 * k, true); d.setFloat32(o + 12 + 4 * k, d.getFloat32(o + 24 + 4 * k, true), true); d.setFloat32(o + 24 + 4 * k, t, true); } assert.throws(() => fromStl(flip), /inside out/);
});
test('G-code: never digs in, leaves the surface asked for, picture survives', () => {
  for (const [name, s, ball, gap] of [['cat', {}, 6, 0.1], ['moon', { kind: 'mirror' }, 12, 0.2], ['waves', { light: 'lamp' }, 3, 0.05]]) {
    const D = piece(name, s), C = toGcode(D, { ball, gap }), size = { width: 60, height: 60, thick: D.S.base + D.relief }, g = fromGcode(C.code, size), o = [0, 0, 0], h = 60 / D.nx; let low = 0, high = 0;
    for (let j = 4; j < D.ny - 3; j += 5) for (let i = 4; i < D.nx - 3; i += 3) { assert.ok(g.face((i - D.nx / 2) * h, (j - D.ny / 2) * h, o, true)); const e = o[0] - D.S.base - D.h[j * (D.nx + 1) + i]; low = Math.min(low, e); high = Math.max(high, e); }
    assert.ok(low > -0.002, `dug in ${low}`); assert.ok(high < gap * gap / (4 * ball) + 0.01, `left ${high}`); assert.ok(Math.abs(g.minutes - C.minutes) < 0.1 * C.minutes + 1, `${g.minutes} against ${C.minutes} minutes`);
    const m = lit(fromGcode(C.code, { ...size, polished: true }), D, 2e5); assert.ok(m > D.match - 0.03, `${name} polished ${m}`);
  }
});
test('the gap chosen for the light shows the picture before polishing; a coarse one does not', () => {
  const D = piece('cat', { distance: 200 }), size = { width: 60, height: 60, thick: D.S.base + D.relief }, a = lit(fromGcode(toGcode(D, { ball: 6 }).code, size), D, 1e5), b = lit(fromGcode(toGcode(D, { ball: 6, gap: 0.5 }).code, size), D, 1e5); assert.ok(a > D.match - 0.05 && b < a - 0.1, `${a} and ${b}`); assert.ok(passGap(D.S, 6) < 0.1);
});
test('G-code reader refuses what it cannot vouch for', () => {
  const size = { width: 60, height: 60, thick: 10 }, head = '(tool: ball nose, diameter 6 mm)\nG21\n'; assert.throws(() => fromGcode('G21\nG1 X1', size), /which ball-nose/); assert.throws(() => fromGcode('(tool: ball nose, diameter 6 mm)\nG1 X1', size), /millimetres/); assert.throws(() => fromGcode(`${head}G2 X1 Y1`, size), /arcs/); assert.throws(() => fromGcode(`${head}G1 Z-1\nG0 X5`, size), /fast/); assert.throws(() => fromGcode(head, size), /never cuts/);
  const D = piece('star', {}, 64); assert.throws(() => toGcode(D, { ball: 6, gap: 5 }), /further apart/); assert.throws(() => toGcode(D, { ball: -1 }), /positive/); assert.throws(() => toGcode({ ...D, S: { ...D.S, width: 900, height: 900 } }, { ball: 6, gap: 0.03 }), /MB/);
});
test('height map and instructions say what the surface is', () => {
  const D = piece('moon', {}, 64), p = readPng(toHeightMap(D), (d) => zlib.inflateSync(d)); assert.equal(p.w, 65); for (let j = 0; j <= 64; j += 9) for (let i = 0; i <= 64; i += 9) assert.ok(Math.abs(shade(p.v[(64 - j) * 65 + i]) * D.relief - D.h[j * 65 + i]) < 0.001);
  assert.match(howTo(D, 'moon', null), /flat face goes towards the light/); assert.match(howTo(piece('moon', { kind: 'mirror' }, 64), 'moon', null), /The worked face is the mirror/);
});
