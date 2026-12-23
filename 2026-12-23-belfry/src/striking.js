// Judge a ringer: match key presses to the blows they were meant to be.
export class StrikeJudge {
  /** expected: [{time, row, place}] in seconds, in order. gap: seconds between adjacent bells. */
  constructor(expected, gap, n) {
    this.expected = expected.map((e) => ({ ...e, error: null }));
    this.gap = gap;
    this.window = gap * Math.max(1.5, n * 0.45); // a press can belong to a blow up to this far away
    this.extra = 0;
  }

  /** Register a press; returns the blow it was matched to (with .error, late positive) or null. */
  press(time) {
    let best = null;
    for (const e of this.expected) {
      if (e.time - time > this.window) break;
      if (e.error !== null) continue;
      if (Math.abs(e.time - time) > this.window) continue;
      if (!best || Math.abs(e.time - time) < Math.abs(best.time - time)) best = e;
    }
    if (!best) { this.extra += 1; return null; }
    best.error = time - best.time;
    return best;
  }

  /** Figures for all blows due before `now`. */
  summary(now = Infinity) {
    const due = this.expected.filter((e) => e.error !== null || e.time + this.window < now);
    const hit = due.filter((e) => e.error !== null);
    const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const errs = hit.map((e) => e.error);
    const m = mean(errs);
    // A blow is good within a quarter of a gap; by one whole gap it is a clash with the next bell.
    const quality = (e) => Math.max(0, 1 - Math.max(0, Math.abs(e) / this.gap - 0.1) / 0.9);
    const points = hit.reduce((s, e) => s + quality(e.error), 0);
    const total = due.length + this.extra;
    return {
      blows: due.length, hit: hit.length, missed: due.length - hit.length, extra: this.extra,
      mean: m, spread: m === null ? null : Math.sqrt(mean(errs.map((e) => (e - m) ** 2))),
      handstroke: mean(hit.filter((e) => e.row % 2 === 0).map((e) => e.error)),
      backstroke: mean(hit.filter((e) => e.row % 2 === 1).map((e) => e.error)),
      score: total ? Math.round((100 * points) / total) : null,
    };
  }
}

export function advice(s, gap) {
  if (s.score === null || !s.hit) return 'No blows yet.';
  const ms = (x) => `${Math.round(Math.abs(x) * 1000)} ms`;
  const tips = [];
  if (s.missed > s.blows * 0.2) tips.push(`You missed ${s.missed} of ${s.blows} blows.`);
  if (s.handstroke !== null && s.backstroke !== null && Math.abs(s.handstroke - s.backstroke) > gap * 0.25) {
    const word = (x) => `${ms(x)} ${x > 0 ? 'late' : 'early'}`;
    tips.push(`Uneven strokes: handstrokes ${word(s.handstroke)}, backstrokes ${word(s.backstroke)}.`);
  } else if (Math.abs(s.mean) > gap * 0.15) tips.push(`You ring about ${ms(s.mean)} ${s.mean > 0 ? 'late' : 'early'}.`);
  if (s.spread > gap * 0.35) tips.push(`Your blows vary by ${ms(s.spread)}; listen for an even rhythm.`);
  return tips.join(' ') || 'Good striking.';
}
