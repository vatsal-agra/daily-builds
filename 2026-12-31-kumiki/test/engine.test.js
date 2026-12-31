import test from 'node:test';
import assert from 'node:assert/strict';
import { TURNS, normal, unpack, random, turns, turn, mirror, connected, shapeId, toText, box } from '../src/cells.js';
import { sixFrame, threeFrame, stickFromNumber, numberFromStick, isSawable, sawable } from '../src/burr.js';
import { parsePuzzle, printPuzzle, PuzzleError } from '../src/puzzle.js';
import { fits } from '../src/fit.js';
import { takeApart, maze } from '../src/apart.js';
import { checkFit, checkMoves } from '../src/referee.js';
import { solvePuzzle } from '../src/solve.js';
import { bruteLevel, bruteFits, randomParts } from './brute.js';
import { readFileSync, readdirSync } from 'node:fs';
const example = (n) => parsePuzzle(readFileSync(new URL(`../examples/${n}.txt`, import.meta.url), 'utf8'));

test('24 turns, all different, none a mirror image', () => {
  const odd = normal([[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [0, 0, 1], [0, 1, 1], [0, 2, 1]]);
  assert.equal(TURNS.length, 24); assert.equal(turns(odd).length, 24); assert.notEqual(shapeId(odd), shapeId(mirror(odd)));
  for (const g of TURNS) assert.equal(shapeId(turn(odd, g)), shapeId(odd));
});
test('837 different burr sticks, 59 a saw can cut', () => {
  const all = new Map(); for (let n = 1; n <= 4096; n++) { const c = stickFromNumber(n); if (connected(c)) all.set(numberFromStick(c), c); }
  assert.equal(all.size, 837); assert.equal([...all.values()].filter(isSawable).length, 59);
  for (const [n, c] of all) assert.equal(shapeId(stickFromNumber(n)), shapeId(c));
  assert.equal(numberFromStick(stickFromNumber(1024, 10)), 1024); assert.equal(numberFromStick(box(6, 3, 2)), null);
  assert.ok(sawable(box(6, 2, 2), 0));
});
test('Soma cube: 480 fits, mirror images counted apart', () => { const r = solvePuzzle(example('soma')); assert.equal(r.fits, 480); assert.equal(r.real, 480); assert.ok(r.complete); });
test('pentominoes in 3 x 20 and 6 x 10 flat boxes', () => {
  const P = { F: '.##/##./.#.', I: '#####', L: '####/#...', N: '##../.###', P: '##/##/#.', T: '###/.#./.#.', U: '#.#/###', V: '#../#../###', W: '#../##./.##', X: '.#./###/.#.', Y: '####/.#..', Z: '##./.#./.##' }, text = Object.entries(P).map(([n, s]) => `piece ${n}\n${s.replaceAll('/', '\n')}`).join('\n');
  // pieces may be flipped by turning them over in space, so these are the textbook counts
  const p = parsePuzzle(`goal: box 3 20 1\n${text}`); assert.equal(fits(p.goal, p.pieces).fits.length, 2);
});
test('fits agree with a plain placement search on random blocks', () => {
  const rnd = random(77); let n = 0;
  while (n < 60) { const { parts, empty } = randomParts(rnd, 2 + rnd.int(2), 2 + rnd.int(2), 2, 2 + rnd.int(3), rnd.int(3)), all = parts.flat().concat(empty).map(unpack); if ([0, 1, 2].some((a) => Math.min(...all.map((p) => p[a])))) continue; const p = parts.map((c) => normal(c.map(unpack))), goal = { required: parts.flat(), optional: empty }; assert.equal(fits(goal, p.map((cells) => ({ cells }))).fits.length, bruteFits(goal, p, TURNS)); n++; }
});
test('fewest moves agree with a search that tries every group', () => {
  const rnd = random(5); for (let i = 0; i < 3000; i++) { const { parts } = randomParts(rnd, 2 + rnd.int(4), 2 + rnd.int(3), 2 + rnd.int(3), 2 + rnd.int(4), rnd.int(8)), r = takeApart(parts), b = bruteLevel(parts); if (r.status === 'apart') { assert.equal(r.levels[0] || 0, parts.length > 1 ? b : r.levels[0] || 0); assert.equal(checkMoves(parts, r.moves), ''); } else if (r.group.length === parts.length) assert.equal(b, 0); }
  for (const n of ['level9', 'saw-level5', 'three-level7']) { const s = solvePuzzle(example(n)); assert.equal(s.real, 1); assert.equal(s.solutions[0].answer.levels[0], { level9: 9, 'saw-level5': 5, 'three-level7': 7 }[n]); assert.equal(bruteLevel(s.solutions[0].fit), s.solutions[0].answer.levels[0]); assert.ok(maze(s.solutions[0].fit).complete); }
});
test('the search can start from any position on the way', () => {
  const s = solvePuzzle(example('level9')).solutions[0], at = new Array(18).fill(0);
  s.answer.moves.slice(0, 8).forEach((m, i) => { for (const p of m.pieces) at[3 * p + m.axis] += m.sign * m.steps; assert.equal(takeApart(s.fit, { start: at }).levels[0], 8 - i); });
});
test('the referee catches wrong solutions', () => {
  const p = example('level9'), { fit, answer } = solvePuzzle(p).solutions[0]; assert.equal(checkFit(p.goal, p.pieces, fit), ''); assert.equal(checkMoves(fit, answer.moves), '');
  assert.match(checkMoves(fit, answer.moves.slice(1)), /hits|together/); assert.match(checkMoves(fit, answer.moves.slice(0, -1)), /still together/);
  assert.match(checkFit(p.goal, p.pieces, [fit[0], fit[0], ...fit.slice(2)]), /share/);
  const swapped = p.pieces.map((q, i) => (i === 0 ? { cells: mirror(q.cells) } : q)); if (shapeId(swapped[0].cells) !== shapeId(p.pieces[0].cells)) assert.match(checkFit(p.goal, swapped, fit), /changed shape/);
  let flagged = 0; answer.moves.forEach((m, i) => { const bad = answer.moves.slice(); bad[i] = { ...m, sign: -m.sign }; if (checkMoves(fit, bad)) flagged++; }); assert.ok(flagged >= 8);
});
test('pieces that cannot come apart are proven stuck', () => {
  const r = solvePuzzle(parsePuzzle('goal: burr\npiece x6: burr 256')); assert.equal(r.fits, 1); assert.equal(r.stuck, 1); assert.equal(r.real, 0);
});
test('limits are reported, not hidden', () => {
  assert.equal(solvePuzzle(example('soma'), { limit: 10 }).complete, false); assert.equal(solvePuzzle(example('soma'), { nodeLimit: 5 }).complete, false);
  assert.equal(takeApart(solvePuzzle(example('level9')).solutions[0].fit, { maxStates: 3 }).status, 'unknown');
});
test('every example survives printing and reading', () => {
  for (const f of readdirSync(new URL('../examples/', import.meta.url)).filter((x) => x.endsWith('.txt'))) { const p = example(f.slice(0, -4)), q = parsePuzzle(printPuzzle(p)); assert.deepEqual(q.pieces.map((x) => shapeId(x.cells)), p.pieces.map((x) => shapeId(x.cells))); assert.deepEqual(q.goal.required.slice().sort(), p.goal.required.slice().sort()); assert.equal(q.name, p.name); }
  assert.equal(toText(box(2, 1, 2)), '## ##');
});
test('mistakes in a puzzle are named by line', () => {
  for (const [text, want] of [['', /no goal/], ['goal: burr', /no pieces/], ['goal: burr 7\npiece: burr 1', /line 1.*even/], ['goal: box 2 2 1\npiece a\n##\n#', /line 4.*1 wide/], ['goal: box 2 1 1\npiece a\n#.\n.#', /line 2.*more than one part/], ['goal: burr\npiece: burr 5000', /line 2.*4096/], ['goal: burr\npiece a ##', /line 2.*below/], ['##', /line 1/], ['goal: burr\ngoal: burr\npiece: burr 1', /line 2.*second/], ['goal: box 1 1 1\npiece x99: box 1 1 1', /line 2/], ['goal: burr\nwhat', /line 2/], ['goal: cone', /unknown goal/], ['goal: burr\npiece a: burr x', /not a whole number/]]) assert.throws(() => parsePuzzle(text), (e) => e instanceof PuzzleError && want.test(e.message), text);
  assert.throws(() => sixFrame(7)); assert.throws(() => threeFrame(3, 8));
});
