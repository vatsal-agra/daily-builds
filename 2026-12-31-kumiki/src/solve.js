// The whole question in one call: how do the pieces fit, and which fits are real?
import { fits } from './fit.js';
import { takeApart, maze } from './apart.js';
import { checkFit, checkMoves } from './referee.js';

const judge = (problem) => { if (problem) throw new Error(`the referee rejected this solution: ${problem}. This is a bug in Kumiki.`); };

export function solvePuzzle(p, { limit = 20000, nodeLimit = 1e6, keep = 40, progress = null } = {}) {
  const r = fits(p.goal, p.pieces, { limit, nodeLimit }), out = { fits: r.fits.length, complete: r.complete, holes: r.holes, why: r.why, stuck: 0, unknown: 0, real: 0, tally: [], solutions: [], maze: null }, tally = new Map(); let all = [];
  const order = (a, b) => a.answer.levels[0] - b.answer.levels[0] || a.answer.moves.length - b.answer.moves.length;
  r.fits.forEach((fit, i) => {
    if (progress && i % 50 === 0) progress(i, r.fits.length);
    judge(checkFit(p.goal, p.pieces, fit));
    const answer = takeApart(fit);
    if (answer.status !== 'apart') { out[answer.status]++; return; }
    judge(checkMoves(fit, answer.moves));
    const id = answer.levels.join('.'); tally.set(id, (tally.get(id) || 0) + 1); out.real++;
    all.push({ fit, answer }); if (all.length > 4 * keep) all = all.sort(order).slice(0, keep);
  });
  out.solutions = all.sort(order).slice(0, keep);
  out.tally = [...tally].sort((a, b) => parseInt(a[0]) - parseInt(b[0]) || b[1] - a[1]);
  if (out.solutions.length && p.pieces.length > 1) out.maze = maze(out.solutions[0].fit, 50000);
  return out;
}
