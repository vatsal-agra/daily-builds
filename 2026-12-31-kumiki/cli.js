#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parsePuzzle, printPuzzle, PuzzleError, cellCount } from './src/puzzle.js';
import { solvePuzzle } from './src/solve.js';
import { plateSTL, pieceSTL, booklet } from './src/workshop.js';
import { checkFit, checkMoves } from './src/referee.js';
import { Inventor } from './src/invent.js';
import { carve } from './src/carve.js';
import { SHAPES, shape, letter, readSTL, voxelise } from './src/shapes.js';
import { sixFrame, threeFrame, stickFromNumber, numberFromStick, isSawable } from './src/burr.js';
import { connected, toText } from './src/cells.js';
import { moveText, plural } from './src/words.js';

const HELP = `kumiki - interlocking wooden puzzles

  solve <file>             every way the pieces fit, and how to take each one apart
      --moves              write out the moves of the easiest solution
      --max <n>            stop after n fits (default 20000)
      --effort <n>         millions of steps to spend looking for fits (default 1)
  invent                   search for a new burr
      --kind six|three     six sticks (default) or three thick ones
      --length <n>         stick length: 6, 8, 10 or 12 (three: 5, 7 or 9)
      --saw                only cuts a saw can make
      --any                allow more than one solution
      --holes <n>          at most this many empty cells inside (default 12)
      --time <s>           seconds to search (default 20)   --level <n>  stop at this level
  carve <shape>            cut a solid into pieces that lock
      <shape> is ${Object.keys(SHAPES).join(', ')}, a letter or digit, or a model.stl
      --pieces <n>         3 to 16 (default 5)     --size <n>  cells along the longest side
  piece <number>           show a burr piece by its standard number
  help

  --make <folder>  write STL files and a booklet to print
      --cell <mm>  size of one cell (default 10)   --gap <mm>  play between pieces (default 0.3)
  --out <file>  save the puzzle     --seed <n>  another try
  A puzzle file may be "-" (stdin).
`;
const FLAGS = { solve: ['moves!', 'max', 'effort', 'make', 'cell', 'gap'], invent: ['kind', 'length', 'saw!', 'any!', 'holes', 'time', 'level', 'seed', 'out', 'make', 'cell', 'gap'], carve: ['pieces', 'size', 'seed', 'out', 'moves!', 'make', 'cell', 'gap'], piece: [], help: [] };

class Usage extends Error {}
function options(cmd, args) {
  const o = { _: [] }, known = FLAGS[cmd];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2);
    if (known.includes(k + '!')) o[k] = true;
    else if (known.includes(k)) { if (args[i + 1] === undefined || args[i + 1].startsWith('--')) throw new Usage(`${a} needs a value`); o[k] = args[++i]; } else throw new Usage(`${cmd} has no option ${a}`);
  }
  if (o._.length > (cmd === 'invent' || cmd === 'help' ? 0 : 1)) throw new Usage(`did not expect "${o._.at(-1)}"`);
  return o;
}
const whole = (o, k, d, min = 1, max = 1e9) => { if (o[k] === undefined) return d; const n = Number(o[k]); if (!Number.isInteger(n) || n < min || n > max) throw new Usage(`--${k} must be a whole number from ${min}${max < 1e9 ? ` to ${max}` : ' up'}`); return n; };
const say = (s = '') => console.log(s);
const save = (o, text) => { if (!o.out) return; fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true }); fs.writeFileSync(o.out, text); say(`\nSaved ${o.out}`); };
const readPuzzle = (file) => { if (!file) throw new Usage('which puzzle file?'); return parsePuzzle(fs.readFileSync(file === '-' ? 0 : file, 'utf8')); };
const referee = (problem) => { if (problem) throw new Error(`the referee rejected this solution: ${problem}. This is a bug in Kumiki.`); };
const writeMoves = (answer, labels) => { let n = 0, phase = 0, left = answer.levels[0]; for (const m of answer.moves) { say(`  ${String(++n).padStart(3)}. ${moveText(m, labels)}`); if (--left === 0 && ++phase < answer.levels.length) left = answer.levels[phase]; } };

const amount = (o, k, d, min, max) => { if (o[k] === undefined) return d; const n = Number(o[k]); if (!(n >= min && n <= max)) throw new Usage(`--${k} must be a number of millimetres from ${min} to ${max}`); return n; };
const sizes = (o) => { const cell = amount(o, 'cell', 10, 2, 60), gap = amount(o, 'gap', 0.3, 0, 2); if (gap > cell / 5) throw new Usage(`--gap may be at most a fifth of a cell, ${cell / 5} mm here`); return { cell, gap }; };
// STL files and the booklet
function build(o, p, best) {
  if (!o.make) return 0;
  const s = sizes(o), dir = o.make; fs.mkdirSync(dir, { recursive: true });
  const files = [['booklet.html', booklet(p, best, s)], ['all-pieces.stl', plateSTL(p.pieces.map((q) => q.cells), s)], ...p.pieces.map((q, i) => [`piece-${String(i + 1).padStart(2, '0')}-${q.label.replace(/[^\w]+/g, '_')}.stl`, pieceSTL(q.cells, s)]), ['puzzle.txt', printPuzzle(p)]];
  for (const [n, data] of files) fs.writeFileSync(path.join(dir, n), data);
  say(`\nWrote ${files.length} files to ${dir}: open booklet.html, print all-pieces.stl`); return 0;
}

function solve(o) {
  sizes(o); const p = readPuzzle(o._[0]), r = solvePuzzle(p, { limit: whole(o, 'max', 20000), nodeLimit: whole(o, 'effort', 1) * 1e6 });
  say(`${p.name}: ${plural(p.pieces.length, 'piece')}, ${plural(cellCount(p), 'cell')} of wood`);
  if (!r.fits) { say(r.complete ? `No fit: ${r.why}.` : 'No fit found before the search ran out of effort; there may be one. Try --effort 30.'); return 1; }
  say(`${r.complete ? '' : 'at least '}${plural(r.fits, 'way')} to fill the shape${r.holes ? `, ${plural(r.holes, 'empty cell')} inside` : ''}`);
  if (r.stuck) say(`${plural(r.stuck, 'fit')} cannot be put together: the pieces block each other`);
  if (r.unknown) say(`${plural(r.unknown, 'fit')} too large to decide`);
  if (!r.real) { say(r.unknown || !r.complete ? 'No solution found.' : 'So this puzzle has no real solution.'); return 1; }
  say(`${plural(r.real, 'real solution')}${r.real === 1 && r.complete && !r.unknown ? ', and it is the only one' : ''}`);
  const best = r.solutions[0];
  if (p.pieces.length === 1) say('One piece: nothing to take apart.');
  else {
    for (const [id, n] of r.tally.slice(0, 12)) say(`  ${String(n).padStart(5)} x  moves ${id}`);
    if (r.tally.length > 12) say(`  ... and ${r.tally.length - 12} more patterns`);
    say(`Level ${best.answer.levels[0]}: the first piece comes free on move ${best.answer.levels[0]}`);
    say(`${r.maze.complete ? '' : 'over '}${plural(r.maze.positions, 'position')} to wander through before anything comes out${r.maze.complete ? `, ${r.maze.exits} with a way out` : ''}`);
    if (o.moves) { say('\nTaking it apart (backwards to put it together):'); writeMoves(best.answer, p.pieces.map((q) => q.label)); }
  }
  return build(o, p, best);
}

function invent(o) {
  sizes(o); const kind = o.kind || 'six'; if (!['six', 'three'].includes(kind)) throw new Usage('--kind is six or three');
  const frame = kind === 'six' ? sixFrame(whole(o, 'length', 6, 6, 12)) : threeFrame(3, whole(o, 'length', 7, 5, 9));
  const seconds = whole(o, 'time', 20, 1, 86400), target = whole(o, 'level', Infinity), seed = whole(o, 'seed', Math.floor(Math.random() * 1e6), 0);
  const v = new Inventor(frame, { sawable: !!o.saw, unique: !o.any, holes: whole(o, 'holes', 12, 0), seed }), t = Date.now();
  say(`Searching for ${seconds} s, seed ${seed}`);
  while (Date.now() - t < seconds * 1000 && !(v.best && v.best.level >= target)) { const b = v.run(50); if (b) say(`  ${((Date.now() - t) / 1000).toFixed(1).padStart(6)} s  level ${b.level}${b.numbers ? '   ' + b.numbers.join(' ') : ''}`); }
  say(`${plural(v.tried, 'change')} tried, ${plural(v.solved, 'design')} taken apart`);
  const b = v.best; if (!b) { say('Nothing found that comes apart. Try more time, more holes or another seed.'); return 1; }
  referee(checkFit(b.puzzle.goal, b.puzzle.pieces, b.fit)); referee(checkMoves(b.fit, b.answer.moves));
  say(`\n${b.puzzle.name}: ${b.solutions === 1 ? 'one solution' : plural(b.solutions, 'solution')}${b.looksRight > b.solutions ? `, though the pieces seem to fit in ${plural(b.looksRight, 'way')}` : ''}; ${plural(b.holes, 'empty cell')} inside`);
  save(o, printPuzzle(b.puzzle)); if (!o.out && !o.make) say('\n' + printPuzzle(b.puzzle)); return build(o, b.puzzle, b);
}

function carveCmd(o) {
  const what = o._[0]; if (!what) throw new Usage(`carve what? ${Object.keys(SHAPES).join(', ')}, a letter, or a model.stl`);
  sizes(o); const size = whole(o, 'size', 0, 3, 24), seed = whole(o, 'seed', 1, 0); let cells;
  if (/\.stl$/i.test(what)) { cells = voxelise(readSTL(fs.readFileSync(what)), size || 12); if (cells.lost) say(`The model is in loose parts at this size. Using the largest and leaving out ${plural(cells.lost, 'cell')}.`); }
  else if (what.length === 1) { if (o.size) throw new Usage('letters have one size'); cells = letter(what); } else cells = shape(what.toLowerCase(), size);
  const c = carve(cells, whole(o, 'pieces', 5, 3, 16), { seed }), labels = c.pieces.map((_, i) => String.fromCharCode(65 + i));
  referee(checkFit({ required: cells, optional: [] }, c.pieces.map((x) => ({ cells: x })), c.pieces)); referee(checkMoves(c.pieces, c.answer.moves));
  say(`${plural(cells.length, 'cell')} cut into ${c.pieces.length} pieces of ${c.pieces.map((p) => p.length).join(', ')} cells`);
  say('Piece A is the key. Nothing else can move until it is out, and then each piece frees the next.');
  if (o.moves) writeMoves(c.answer, labels);
  const p = { name: `${path.basename(what)} in ${c.pieces.length} pieces`, goal: { required: cells, optional: [] }, frame: null, pieces: c.pieces.map((x, i) => ({ label: labels[i], cells: x })) };
  save(o, printPuzzle(p)); if (!o.out && !o.make) say('\n' + printPuzzle(p)); return build(o, p, { fit: c.pieces, answer: c.answer });
}

function piece(o) {
  const n = Number(o._[0]); if (!o._.length) throw new Usage('which number? 1 to 4096');
  if (Number.isNaN(n)) throw new Usage(`"${o._[0]}" is not a number`);
  const c = stickFromNumber(n); say(`Piece ${n}, lower half then upper half:\n\n${toText(c)}\n`);
  if (!connected(c)) { say('It falls into separate parts, so it is not a usable piece.'); return 1; }
  const low = numberFromStick(c); if (low !== n) say(`The usual number for this piece is ${low}.`);
  say(isSawable(c) ? 'A saw can cut it.' : 'It has a blind corner: cut with a chisel, glue it from blocks, or print it.'); return 0;
}

const [cmd = 'help', ...rest] = process.argv.slice(2), run = { solve, invent, carve: carveCmd, piece, help: () => { say(HELP); return 0; } };
try {
  if (['--help', '-h'].includes(cmd)) { say(HELP); process.exit(0); }
  if (!Object.hasOwn(run, cmd)) throw new Usage(`there is no command "${cmd}"; try: node cli.js help`);
  process.exitCode = run[cmd](options(cmd, rest));
} catch (e) {
  const file = e.code === 'ENOENT' ? `cannot find ${e.path}` : e.code === 'EISDIR' ? 'that is a folder, not a file' : null;
  console.error(`kumiki: ${file || e.message}`); if (!(e instanceof Usage || e instanceof PuzzleError || file) && process.env.DEBUG) console.error(e.stack);
  process.exitCode = 2;
}
