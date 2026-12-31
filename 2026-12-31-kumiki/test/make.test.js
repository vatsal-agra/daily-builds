import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { box, bounds, normal, unpack, shapeId, connected, random } from '../src/cells.js';
import { sixFrame, threeFrame, stickFromNumber, isSawable } from '../src/burr.js';
import { Inventor } from '../src/invent.js';
import { carve, chainFault } from '../src/carve.js';
import { SHAPES, shape, letter, readSTL, voxelise } from '../src/shapes.js';
import { checkFit, checkMoves } from '../src/referee.js';
import { solvePuzzle } from '../src/solve.js';
import { bruteLevel, randomParts } from './brute.js';
import { pieceSTL, plateSTL, stickFaces, surface } from '../src/workshop.js';
const cli = new URL('../cli.js', import.meta.url).pathname, run = (...a) => spawnSync('node', [cli, ...a], { encoding: 'utf8', timeout: 60000 });

test('the inventor finds real puzzles and reports them truthfully', () => {
  for (const [frame, opts, level, rounds] of [[sixFrame(), { seed: 11 }, 6, 900], [sixFrame(), { seed: 3, sawable: true }, 4, 1500], [threeFrame(3, 7), { seed: 14 }, 5, 900], [sixFrame(8), { seed: 5 }, 3, 500]]) {
    const v = new Inventor(frame, opts); for (let i = 0; i < rounds && !(v.best && v.best.level >= level); i++) v.run(50);
    const b = v.best; assert.ok(b && b.level >= level, `level ${level}`); assert.equal(checkFit(b.puzzle.goal, b.puzzle.pieces, b.fit), ''); assert.equal(checkMoves(b.fit, b.answer.moves), '');
    const r = solvePuzzle(b.puzzle); assert.equal(r.real, 1); assert.equal(r.solutions[0].answer.levels[0], b.level); if (frame.length < 8) assert.equal(bruteLevel(b.fit), b.level); if (opts.sawable) assert.ok(b.fit.every(isSawable));
    assert.equal(v.holes, v.owner.filter((o) => o < 0).length);
  }
});
test('carved shapes are whole, locked in a chain, and open', () => {
  for (const [name, count] of [['cube', 4], ['ball', 5], ['pyramid', 5], ['heart', 5], ['tower', 4], ['duck', 5]]) {
    const cells = shape(name), c = carve(cells, count, { seed: 2, seconds: 20 }); assert.equal(chainFault(c.pieces), '', name); assert.equal(checkFit({ required: cells, optional: [] }, c.pieces.map((x) => ({ cells: x })), c.pieces), ''); assert.equal(checkMoves(c.pieces, c.answer.moves), '');
    assert.equal(c.pieces.length, count); assert.ok(c.pieces.every(connected)); if (count < 5) assert.equal(bruteLevel(c.pieces), 1);
  }
  const big = carve(shape('cube', 16), 8, { seed: 1, seconds: 20 }); assert.equal(chainFault(big.pieces), '');
  // the check itself must be able to fail
  assert.match(chainFault([box(1, 1, 1), box(1, 1, 1).map((k) => k + 1), box(1, 1, 1).map((k) => k + 2)]), /can move/);
  assert.throws(() => carve(shape('cube', 3), 8), /too few/); assert.throws(() => carve(shape('cube', 4), 8, { seconds: 1 }), /no way found/);
});
test('all built-in shapes and letters are single solids', () => {
  for (const n of Object.keys(SHAPES)) for (const s of [4, 7, 12, 20]) assert.ok(connected(shape(n, s)), n + s);
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') assert.ok(connected(letter(c)), c); assert.throws(() => letter('?')); assert.throws(() => shape('toString'));
});

// Reads an STL back: closed, turned outwards, and its volume.
function inspect(bytes) {
  const tri = readSTL(bytes), edges = new Map(); let volume = 0; const id = (p) => p.map((v) => v.toFixed(3)).join();
  for (const [a, b, c] of tri) { volume += (a[0] * (b[1] * c[2] - c[1] * b[2]) - a[1] * (b[0] * c[2] - c[0] * b[2]) + a[2] * (b[0] * c[1] - c[0] * b[1])) / 6; for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = id(p) + '|' + id(q); edges.set(k, (edges.get(k) || 0) + 1); } }
  let open = 0; for (const [k, n] of edges) { const [p, q] = k.split('|'); if (n !== 1 || edges.get(q + '|' + p) !== 1) open++; } return { volume, open, tri };
}
test('STL files are closed, face outwards and are smaller by exactly the gap', () => {
  const rnd = random(8); let inspected = 0;
  for (let i = 0; i < 40; i++) for (const cells of randomParts(rnd, 4, 4, 3, 3).parts) {
    const { volume, open } = inspect(pieceSTL(cells, { cell: 10, gap: 0.4 })); assert.equal(open, 0);
    // independent volume: sample the shrunk solid on a fine grid of slabs
    const have = new Set(cells), t = 0.02; let v = 0; for (const k of cells) for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) { const d = [[x, 1], [y, 64], [z, 4096]].filter((e) => e[0]).map((e) => e[0] * e[1]); let inside = true; for (let m = 1; m < 2 ** d.length; m++) if (!have.has(k + d.reduce((s, e, j) => s + (m >> j & 1 ? e : 0), 0))) inside = false; if (inside) v += [x, y, z].reduce((s, e) => s * (e ? t : 1 - 2 * t), 1); }
    assert.ok(Math.abs(volume - v * 1000) < 0.5, `${volume} ${v * 1000}`); inspected++;
  }
  assert.ok(inspected > 100); assert.equal(inspect(pieceSTL(box(2, 2, 2), { cell: 10, gap: 0 })).volume.toFixed(1), '8000.0');
  const lows = readSTL(pieceSTL(stickFromNumber(975))).flat().map((p) => p[2]); assert.ok(Math.abs(Math.min(...lows)) < 1e-6, 'sits on the bed');
});
test('pieces on the print plate do not touch', () => {
  const { pieces } = solvePuzzleFile('level9'), tri = readSTL(plateSTL(pieces.map((p) => p.cells))); let n = 0; const boxes = pieces.map((p) => { const k = readSTL(pieceSTL(p.cells)).length, part = tri.slice(n, n += k).flat(); return [0, 1].map((a) => [Math.min(...part.map((q) => q[a])), Math.max(...part.map((q) => q[a]))]); });
  assert.equal(n, tri.length); boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok([0, 1].some((d) => a[d][0] >= b[d][1] + 5 || b[d][0] >= a[d][1] + 5))));
});
const solvePuzzleFile = (n) => parse(readFileSync(new URL(`../examples/${n}.txt`, import.meta.url), 'utf8'));
import { parsePuzzle as parse } from '../src/puzzle.js';

test('cutting patterns rebuild the piece, and not its mirror image', () => {
  // Cut a stick the way the paper says: put the pattern on top, remove to the depth given,
  // roll it away, and repeat. Written in the wood worker's frame: x right, y away, z up.
  for (const n of [1, 52, 188, 256, 372, 762, 824, 1015, 1024, 2836]) {
    let wood = new Set(); for (let x = 0; x < 6; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) wood.add([x, y, z].join());
    for (const f of stickFaces(stickFromNumber(n))) {
      f.forEach((row, r) => row.forEach((d, x) => { for (let i = 0; i < d; i++) wood.delete([x, 1 - r, 1 - i].join()); }));
      wood = new Set([...wood].map((s) => { const [x, y, z] = s.split(',').map(Number); return [x, z, 1 - y].join(); })); // the top goes to the back, the front comes up
    }
    assert.equal(shapeId(normal([...wood].map((s) => s.split(',').map(Number)))), shapeId(stickFromNumber(n)), `piece ${n}`);
  }
});
test('STL models become cells again', () => {
  const rnd = random(3); for (let i = 0; i < 20; i++) { const cells = randomParts(rnd, 5, 4, 4, 1).parts[0], s = bounds(cells).size, back = voxelise(readSTL(pieceSTL(cells, { gap: 0 })), Math.max(...s)); assert.equal(shapeId(back), shapeId(normal(cells.map(unpack)))); }
  assert.ok(voxelise(readSTL(plateSTL([box(3, 3, 3), box(2, 2, 2)])), 10).lost > 0); assert.equal(voxelise(readSTL(pieceSTL(box(3, 3, 3))), 6).lost, 0);
  assert.throws(() => readSTL(new Uint8Array(3)), /not an STL/); assert.throws(() => readSTL(new TextEncoder().encode('vertex a b c\nvertex 1 2 3\nvertex 1 2 3')), /broken/);
  assert.equal(surface(box(1, 1, 1), 0).quads.length, 6);
});

test('command line: every command, its files and its complaints', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kumiki-')), ex = (n) => new URL(`../examples/${n}.txt`, import.meta.url).pathname;
  try {
    let r = run('solve', ex('level9'), '--moves', '--make', dir + '/l9'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /only one[\s\S]*Level 9[\s\S]*13\. /); assert.equal(readdirSync(dir + '/l9').length, 9);
    const book = readFileSync(dir + '/l9/booklet.html', 'utf8'); assert.equal(book.match(/<li>/g).length, 13); assert.ok(!/NaN|undefined|Infinity/.test(book));
    r = run('carve', 'heart', '--pieces', '4', '--out', dir + '/h.txt'); assert.equal(r.status, 0, r.stderr); assert.match(run('solve', dir + '/h.txt').stdout, /real solution/);
    r = run('invent', '--time', '15', '--level', '3', '--seed', '1', '--out', dir + '/i.txt'); assert.equal(r.status, 0, r.stderr); assert.match(run('solve', dir + '/i.txt').stdout, /only one/);
    assert.match(run('piece', '1025').stdout, /usual number for this piece is 3/);
    for (const [args, want] of [[['solve'], /which/], [['solve', 'nope'], /cannot find/], [['invent', '--time', '0'], /whole number/], [['invent', '--length', '7'], /even/], [['carve', 'zebra'], /no shape/], [['carve', 'cube', '--gap', '9'], /gap/], [['piece', 'x'], /not a number/], [['solve', 'a', 'b'], /did not expect/], [['dance'], /no command/], [['solve', '--moves', '--loud'], /no option/]]) { r = run(...args); assert.equal(r.status, 2, args.join(' ')); assert.match(r.stderr, want); assert.ok(!/at .*\.js/.test(r.stderr)); }
  } finally { rmSync(dir, { recursive: true }); }
});
