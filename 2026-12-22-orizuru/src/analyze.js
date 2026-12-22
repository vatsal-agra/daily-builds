// The full pipeline with a plain-language verdict.
import { hasErrors } from './pattern.js';
import { analyzeLocal } from './local.js';
import { foldFaces } from './fold.js';
import { solveLayers, OverlayError } from './layers.js';

// verdict: 'flat' | 'invalid' | 'local' | 'geometry' | 'layers' | 'unknown'
export function analyze(cp, opts = {}) {
  const local = analyzeLocal(cp);
  const out = { cp, local, folded: null, sol: null };
  const say = (verdict, summary) => ({ ...out, verdict, foldable: verdict === 'flat', summary });
  if (hasErrors(cp)) return say('invalid', cp.issues.find((i) => i.level === 'error').message);
  if (!local.ok) {
    const n = local.failures.length;
    return say('local', `${n} ${n === 1 ? 'vertex' : 'vertices'} cannot fold flat. ${local.failures[0].message}`);
  }
  out.folded = opts.folded ?? foldFaces(cp);
  if (!out.folded.ok) return say('geometry', 'The panels do not meet up again after folding; the coordinates are too imprecise.');
  try { out.sol = solveLayers(cp, out.folded, opts); } catch (e) {
    if (e instanceof OverlayError) return say('geometry', e.message);
    throw e;
  }
  const { status, count, exact } = out.sol;
  if (status === 'unsat') return say('layers', 'Every vertex is fine on its own, but no layer order works: the paper would have to pass through itself.');
  if (status === 'unknown') return say('unknown', 'No layer order found within the time limit, and none ruled out either.');
  const c = count.toLocaleString('en-US');
  return say('flat', exact ? `Folds flat in ${c} ${count === 1n ? 'way' : 'different ways'}.` : `Folds flat in at least ${c} ways (stopped counting at the time limit).`);
}
