// Locus tracing: sweep a driving dimension through a range, re-solving at
// each step from the previous solution (numerical continuation), and record
// the path a chosen point draws — e.g. the coupler curve of a four-bar
// linkage. Steps that fail are bisected; a step that still fails marks a
// *dead point* (the mechanism cannot be driven further, e.g. a non-Grashof
// crank reaching its limit). Sudden jumps of the tracer are flagged as
// probable *branch jumps* (the solver snapped to another assembly mode).

import { solve } from './solver.js';
import { CONSTRAINTS } from './constraints.js';

export class LocusError extends Error {}

export function traceLocus(sketch, opts) {
  const { driver, point } = opts;
  const steps = Math.round(opts.steps ?? 120);
  const c = sketch.constraints.get(driver);
  if (!c) throw new LocusError(`driver "${driver}" is not a constraint in this sketch`);
  const def = CONSTRAINTS[c.kind];
  if (!def.value) throw new LocusError(`driver ${driver} (${def.label}) is not a dimension`);
  if (c.expr != null) throw new LocusError(`driver ${driver} is computed from "${c.expr}"; drive a plain dimension instead`);
  const pe = sketch.entities.get(point);
  if (!pe || pe.type !== 'point') throw new LocusError(`tracer "${point}" is not a point in this sketch`);
  const from = Number(opts.from ?? c.value), to = Number(opts.to ?? c.value);
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new LocusError('from/to must be numbers');
  if (!(steps >= 1 && steps <= 5000)) throw new LocusError('steps must be between 1 and 5000');
  if (from === to) throw new LocusError('from and to are equal — nothing to sweep');
  if (def.positive && (from <= 0 || to <= 0)) throw new LocusError(`${def.label} must stay greater than zero over the sweep`);
  if (def.value === 'length' && (from < 0 || to < 0)) throw new LocusError(`${def.label} must not go negative over the sweep`);

  const work = sketch.clone();
  const wc = work.constraints.get(driver);
  const solveAt = (v) => {
    wc.value = v;
    const backup = work.params.slice();
    const rep = solve(work, { restarts: 0 });
    if (!rep.ok) work.params = backup;
    return rep.ok;
  };

  // Grid of driver values. Sweep outward from the grid point nearest the
  // current value, in both directions, each by continuation from the drawn
  // configuration — so the trace follows the assembly branch the user drew
  // and a mechanism with a limited range is traced over all of it.
  const values = Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps);
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const curV = Math.min(hi, Math.max(lo, c.value));
  let i0 = Math.round(((curV - from) / (to - from)) * steps);
  i0 = Math.max(0, Math.min(steps, i0));
  const base = work.params.slice();
  // walk from the drawn value to the starting grid value in small steps
  {
    let ok = true;
    const n = Math.max(1, Math.ceil(Math.abs(values[i0] - c.value) / (Math.abs(to - from) / steps)));
    for (let j = 1; j <= n && ok; j++) ok = solveAt(c.value + ((values[i0] - c.value) * j) / n);
    if (!ok) throw new LocusError(`the sketch cannot be solved with ${driver} = ${fmt(values[i0])} (reached from ${fmt(c.value)})`);
  }
  const start = work.params.slice();
  const samples = new Array(steps + 1);
  const frames = new Array(steps + 1);
  const record = (i, ok) => {
    if (ok) { const [x, y] = work.point(point); samples[i] = { value: values[i], ok, x, y }; frames[i] = work.params.slice(); }
    else { samples[i] = { value: values[i], ok }; frames[i] = null; }
  };
  record(i0, true);
  for (const dir of [1, -1]) {
    work.params = start.slice();
    let lastOk = values[i0];
    for (let i = i0 + dir; i >= 0 && i <= steps; i += dir) {
      const v = values[i];
      let ok = solveAt(v);
      for (let depth = 1; depth <= 4 && !ok; depth++) {
        // bisect: approach v from the last good value in 2^depth sub-steps
        const n = 2 ** depth;
        const keep = work.params.slice();
        let all = true;
        for (let j = 1; j <= n && all; j++) all = solveAt(lastOk + ((v - lastOk) * j) / n);
        ok = all;
        if (!ok) work.params = keep;
      }
      if (ok) lastOk = v;
      record(i, ok);
    }
  }
  // Gap filling: an interval reached only by a jump across a dead range is
  // entered at an arbitrary point, so walk outward from every reachable
  // sample into neighbouring unreachable ones until nothing changes.
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i <= steps; i++) {
      if (samples[i].ok) continue;
      for (const nb of [i - 1, i + 1]) {
        if (nb < 0 || nb > steps || !samples[nb].ok) continue;
        work.params = frames[nb].slice();
        let ok = false;
        for (let depth = 0; depth <= 4 && !ok; depth++) {
          const n = 2 ** depth;
          work.params = frames[nb].slice();
          let all = true;
          for (let j = 1; j <= n && all; j++) all = solveAt(values[nb] + ((values[i] - values[nb]) * j) / n);
          ok = all;
        }
        if (ok) { record(i, true); changed = true; break; }
      }
    }
  }
  work.params = base;
  const dead = [];
  for (let i = 0; i <= steps; i++) {
    if (samples[i].ok) continue;
    const last = dead[dead.length - 1];
    if (last && last.toIndex === i - 1) { last.toIndex = i; last.to = values[i]; }
    else dead.push({ fromIndex: i, toIndex: i, from: values[i], to: values[i] });
  }

  // split into continuous segments and flag branch jumps
  const okS = samples.filter((q) => q.ok);
  const stepsLen = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (a.ok && b.ok) stepsLen.push(Math.hypot(b.x - a.x, b.y - a.y));
  }
  const sorted = [...stepsLen].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const jumps = [];
  const segments = [];
  let cur = [];
  let length = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!s.ok) { if (cur.length) segments.push(cur); cur = []; continue; }
    if (cur.length) {
      const p = cur[cur.length - 1];
      const d = Math.hypot(s.x - p[0], s.y - p[1]);
      if (median > 0 && d > 12 * median && d > 1e-6) {
        jumps.push({ index: i, value: s.value, distance: d });
        segments.push(cur);
        cur = [];
      } else length += d;
    }
    cur.push([s.x, s.y]);
  }
  if (cur.length) segments.push(cur);
  const xs = okS.map((q) => q.x), ys = okS.map((q) => q.y);
  return {
    driver, point, from, to, steps,
    samples, frames, segments, dead, jumps,
    reachable: okS.length / samples.length,
    pathLength: length,
    bbox: okS.length ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } : null,
    closed: okS.length === samples.length && samples.length > 2 &&
      Math.hypot(okS[0].x - okS[okS.length - 1].x, okS[0].y - okS[okS.length - 1].y) <= Math.max(2 * median, 1e-9),
  };
}

const fmt = (v) => String(Math.round(v * 1e6) / 1e6);
