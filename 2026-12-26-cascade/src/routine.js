// Chain patterns into one looping sequence, which is itself a valid siteswap.
import { compile, PatternError, beatsToText } from './notation.js';
import { transition } from './states.js';

/** items: [{ pattern, times }] -> { text, parts } */
export function buildRoutine(items, options = {}) {
  if (!items.length) throw new PatternError('A routine needs at least one pattern.');
  const compiled = items.map((it) => {
    if (!Number.isInteger(it.times) || it.times < 1 || it.times > 50) throw new PatternError('Each pattern must run 1 to 50 times.');
    return compile(it.pattern);
  });
  const m = items.length;
  const links = items.map((it, i) => transition(it.pattern, items[(i + 1) % m].pattern, options));
  const beats = []; const parts = [];
  items.forEach((it, i) => {
    const c = compiled[i]; const n = c.period;
    const entry = links[(i - 1 + m) % m].entry; const exit = links[i].exit;
    // Whole repeats, then on to the exit point.
    const count = it.times * n + ((exit - entry) % n + n) % n;
    const from = beats.length;
    for (let k = 0; k < count; k++) beats.push(c.rows[0][(entry + k) % n].hand.map((t) => t.h).filter((h) => h > 0));
    parts.push({ kind: 'pattern', pattern: it.pattern, from, length: count, text: beatsToText(beats.slice(from)) });
    const at = beats.length;
    beats.push(...links[i].throws);
    if (links[i].throws.length) parts.push({ kind: 'link', from: at, length: links[i].throws.length, text: links[i].text });
  });
  const text = beatsToText(beats);
  const whole = compile(text); // proves the glued sequence is valid
  return { text, parts, balls: whole.balls, period: whole.period };
}
