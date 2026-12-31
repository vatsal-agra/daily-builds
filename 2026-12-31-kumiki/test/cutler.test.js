// Every solid six-piece burr from saw-cut sticks, counted from nothing. Bill Cutler's
// published result: 25 usable pieces, 314 assemblies, 221 different sets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { connected } from '../src/cells.js';
import { sixFrame, frameGoal, isSawable, numberFromStick } from '../src/burr.js';
import { cover, goalSymmetries } from '../src/fit.js';
import { takeApart } from '../src/apart.js';

test('314 solid burrs from 25 saw-cut pieces in 221 sets', () => {
  const f = sixFrame(), goal = frameGoal(f), index = new Map(goal.optional.map((k, i) => [k, i])), rows = [], syms = goalSymmetries(goal), seen = new Set(), used = new Set(), sets = new Set(); let real = 0;
  f.sticks.forEach((s, group) => { const inner = s.cells.filter((k) => index.has(k)), fixed = s.cells.filter((k) => !index.has(k)); for (let m = 0; m < 4096; m++) { const own = inner.filter((_, i) => m >> i & 1), cells = fixed.concat(own); if (connected(cells) && isSawable(cells)) rows.push({ items: own.map((k) => index.get(k)), group, cells }); } });
  cover(rows, 32, 32, [1, 1, 1, 1, 1, 1], (chosen) => {
    const fit = chosen.map((r) => rows[r].cells), id = syms.map((s) => fit.map((c) => c.map((k) => s.get(k)).sort((a, b) => a - b).join()).sort().join('/')).reduce((a, b) => (a < b ? a : b)); if (seen.has(id)) return false; seen.add(id);
    if (takeApart(fit).status === 'apart') { real++; const n = fit.map(numberFromStick).sort((a, b) => a - b); n.forEach((x) => used.add(x)); sets.add(n.join()); } return false;
  });
  assert.equal(syms.length, 12); assert.equal(real, 314); assert.equal(used.size, 25); assert.equal(sets.size, 221);
});
