// Built-in scenarios and the JSON scenario validator.

import { PRESETS } from './idm.js';
import { ringSpec } from './detectors.js';
import { CONTROLLERS } from './signals.js';

/**
 * Sugiyama et al. (New J. Phys. 10, 2008): 22 cars on a 230 m circle. There is no
 * bottleneck, yet a stop-and-go wave appears. The parameters are city-like and chosen
 * so the experiment's density is string-unstable (Wilson criterion < 0).
 */
export const SUGIYAMA_PARAMS = { v0: 50 / 3.6, T: 0.6, s0: 2, a: 0.8, b: 1.5, len: 5, bsafe: 4 };

export function ringScenario({ N = 22, length = 230, lanes = 1, params = SUGIYAMA_PARAMS, noise = 0.15, perturb = 0 } = {}) {
  if (!(N >= 1)) throw new Error('ring: N must be >= 1');
  if (!(length > 0)) throw new Error('ring: length must be > 0');
  const perLane = Math.ceil(N / lanes);
  if (perLane * (params.len + 0.5) > length) throw new Error(`ring: ${N} vehicles do not fit on ${length} m × ${lanes} lane(s)`);
  const spec = ringSpec({ N, length, lanes, params: { car: params }, perturb });
  return { ...spec, name: `ring (${N} veh, ${length} m)`, kind: 'ring', noise };
}

/**
 * Highway with an on-ramp. The mainline has `lanes` through lanes, and lane 0 is an
 * acceleration lane that exists only between mergeStart and mergeEnd. When ramp demand is
 * high enough, the merge zone becomes a bottleneck and congestion spreads upstream.
 */
export function highwayScenario({ length = 3000, lanes = 2, mainRate = 2600, rampRate = 700, mergeStart = 1800, mergeEnd = 2100, truckFraction = 0.1, noise = 0, speedLimit = 120 / 3.6 } = {}) {
  if (!(mergeStart >= 0 && mergeEnd > mergeStart && mergeEnd < length)) throw new Error('highway: need 0 <= mergeStart < mergeEnd < length');
  if (!(lanes >= 1 && lanes <= 5)) throw new Error('highway: lanes must be 1..5');
  return {
    name: 'highway on-ramp', kind: 'highway', noise,
    nodes: [{ id: 'in', x: 0, y: 0, kind: 'boundary' }, { id: 'out', x: length, y: 0, kind: 'boundary' }],
    links: [{ id: 'main', from: 'in', to: 'out', lanes: lanes + 1, length, speedLimit, merge: { lane: 0, start: mergeStart, end: mergeEnd } }],
    sources: [
      { id: 'mainline', link: 'main', rate: mainRate, truckFraction },
      { id: 'ramp', link: 'main', rate: rampRate, truckFraction: truckFraction / 2, ramp: true },
    ],
    detectors: [
      { id: 'upstream', link: 'main', pos: Math.max(50, mergeStart - 900) },
      { id: 'merge', link: 'main', pos: mergeStart + 50 },
      { id: 'downstream', link: 'main', pos: Math.min(length - 50, mergeEnd + 400) },
    ],
  };
}

/**
 * A rows × cols grid of signalised intersections, spaced `block` metres apart. Each
 * intersection has four approaches. Boundary nodes on every outer side act as sources
 * and sinks. Demand: `rate` veh/h from each boundary entry, multiplied by
 * `ewFactor` on the west/east entries, so arterial-heavy traffic is easy to set up.
 */
export function gridScenario({ rows = 3, cols = 3, block = 200, rate = 300, ewFactor = 1, controller = 'fixed', controllerOpts = {}, speedLimit = 50 / 3.6, truckFraction = 0, duration } = {}) {
  if (!(rows >= 1 && cols >= 1 && rows * cols <= 64)) throw new Error('grid: rows, cols >= 1 and at most 64 intersections');
  if (!(block >= 60)) throw new Error('grid: block length must be >= 60 m');
  if (!CONTROLLERS[controller]) throw new Error(`grid: unknown controller '${controller}' (${Object.keys(CONTROLLERS).join(', ')})`);
  const nodes = [], links = [], sources = [], controllers = [];
  const J = (r, c) => `J${r}_${c}`;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) nodes.push({ id: J(r, c), x: (c + 1) * block, y: (r + 1) * block, kind: 'signal' });
  const boundary = [];
  for (let c = 0; c < cols; c++) { boundary.push({ id: `N${c}`, x: (c + 1) * block, y: 0, to: J(0, c), side: 'N' }); boundary.push({ id: `S${c}`, x: (c + 1) * block, y: (rows + 1) * block, to: J(rows - 1, c), side: 'S' }); }
  for (let r = 0; r < rows; r++) { boundary.push({ id: `W${r}`, x: 0, y: (r + 1) * block, to: J(r, 0), side: 'W' }); boundary.push({ id: `E${r}`, x: (cols + 1) * block, y: (r + 1) * block, to: J(r, cols - 1), side: 'E' }); }
  for (const b of boundary) nodes.push({ id: b.id, x: b.x, y: b.y, kind: 'boundary' });
  const addPair = (a, b) => {
    links.push({ id: `${a}>${b}`, from: a, to: b, lanes: 1, speedLimit, twoWay: true });
    links.push({ id: `${b}>${a}`, from: b, to: a, lanes: 1, speedLimit, twoWay: true });
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (c + 1 < cols) addPair(J(r, c), J(r, c + 1));
    if (r + 1 < rows) addPair(J(r, c), J(r + 1, c));
  }
  for (const b of boundary) addPair(b.id, b.to);
  for (const b of boundary) {
    const factor = b.side === 'W' || b.side === 'E' ? ewFactor : 1;
    sources.push({
      id: `src:${b.id}`, link: `${b.id}>${b.to}`, rate: rate * factor, truckFraction,
      dests: boundary.filter(o => o.id !== b.id).map(o => ({ node: o.id, weight: (o.side === b.side ? 0.25 : 1) * (o.side === 'W' || o.side === 'E' ? ewFactor : 1) })),
    });
  }
  // N, E, S, W approach order at every junction
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const id = J(r, c);
    const nb = [r === 0 ? `N${c}` : J(r - 1, c), c === cols - 1 ? `E${r}` : J(r, c + 1), r === rows - 1 ? `S${c}` : J(r + 1, c), c === 0 ? `W${r}` : J(r, c - 1)];
    controllers.push({ node: id, type: controller, approaches: nb.map(n => `${n}>${id}`), opts: controllerOpts });
  }
  return {
    name: `${rows}×${cols} grid (${controller})`, kind: 'grid', nodes, links, sources, controllers,
    params: { car: { ...PRESETS.city }, truck: { ...PRESETS.truck, v0: 40 / 3.6 }, city: { ...PRESETS.city } },
    dt: 0.25, duration,
  };
}

export const BUILTIN = {
  ring: ringScenario,
  sugiyama: ringScenario,
  highway: highwayScenario,
  grid: gridScenario,
};

// ------------------------------------------------------------------ JSON scenarios

const isNum = x => typeof x === 'number' && Number.isFinite(x);

/**
 * Validate a scenario spec (e.g. parsed from JSON). Throws an Error that lists every problem
 * found, with JSON paths, so the user can fix them all in one pass. Returns the spec.
 * A spec may instead be { "builtin": "grid", "options": {...} }; then the validated built-in
 * spec is returned.
 */
export function validateScenario(spec) {
  const errs = [];
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('scenario must be a JSON object');
  if (spec.builtin !== undefined) {
    const f = BUILTIN[spec.builtin];
    if (!f) throw new Error(`scenario.builtin: unknown '${spec.builtin}' (expected ${Object.keys(BUILTIN).join(', ')})`);
    if (spec.options !== undefined && (typeof spec.options !== 'object' || spec.options === null)) throw new Error('scenario.options must be an object');
    const built = f(spec.options ?? {});
    for (const k of ['closures', 'bottlenecks', 'duration', 'seed']) if (spec[k] !== undefined) built[k] = spec[k];
    return validateScenario(built);
  }
  if (!Array.isArray(spec.links) || !spec.links.length) errs.push('links: must be a non-empty array');
  const nodeIds = new Set();
  for (const [i, n] of (spec.nodes ?? []).entries()) {
    if (typeof n.id !== 'string' || !n.id) errs.push(`nodes[${i}].id: must be a non-empty string`);
    else if (nodeIds.has(n.id)) errs.push(`nodes[${i}].id: duplicate '${n.id}'`);
    else nodeIds.add(n.id);
    if (!isNum(n.x) || !isNum(n.y)) errs.push(`nodes[${i}]: x and y must be numbers`);
    if (n.kind !== undefined && !['boundary', 'signal', 'junction'].includes(n.kind)) errs.push(`nodes[${i}].kind: must be boundary | signal | junction`);
  }
  const linkIds = new Map();
  for (const [i, l] of (Array.isArray(spec.links) ? spec.links : []).entries()) {
    const at = `links[${i}]`;
    if (typeof l.id !== 'string' || !l.id) { errs.push(`${at}.id: must be a non-empty string`); continue; }
    if (linkIds.has(l.id)) errs.push(`${at}.id: duplicate '${l.id}'`);
    linkIds.set(l.id, l);
    if (l.lanes !== undefined && !(Number.isInteger(l.lanes) && l.lanes >= 1 && l.lanes <= 8)) errs.push(`${at}.lanes: integer 1..8`);
    if (l.ring) { if (!(isNum(l.length) && l.length > 10)) errs.push(`${at}.length: ring links need length > 10 m`); }
    else {
      if (!nodeIds.has(l.from)) errs.push(`${at}.from: unknown node '${l.from}'`);
      if (!nodeIds.has(l.to)) errs.push(`${at}.to: unknown node '${l.to}'`);
      if (l.from === l.to && l.from !== undefined) errs.push(`${at}: from and to must differ (use "ring": true for loops)`);
      if (l.length !== undefined && !(isNum(l.length) && l.length > 1)) errs.push(`${at}.length: must be > 1 m`);
    }
    if (l.speedLimit !== undefined && !(isNum(l.speedLimit) && l.speedLimit > 0)) errs.push(`${at}.speedLimit: must be > 0 (m/s)`);
    if (l.merge) {
      const m = l.merge;
      if (!(isNum(m.start) && isNum(m.end) && m.start >= 0 && m.end > m.start)) errs.push(`${at}.merge: need 0 <= start < end`);
      if ((l.lanes ?? 1) < 2) errs.push(`${at}.merge: a merge lane needs lanes >= 2`);
      if (isNum(l.length) && isNum(m.end) && m.end > l.length) errs.push(`${at}.merge.end: beyond link length`);
    }
  }
  for (const [i, s] of (spec.sources ?? []).entries()) {
    const at = `sources[${i}]`;
    if (!linkIds.has(s.link)) errs.push(`${at}.link: unknown link '${s.link}'`);
    else if (linkIds.get(s.link).ring) errs.push(`${at}.link: sources cannot feed a ring link`);
    if (!(isNum(s.rate) && s.rate >= 0 && s.rate <= 20000)) errs.push(`${at}.rate: veh/h in [0, 20000]`);
    if (s.truckFraction !== undefined && !(isNum(s.truckFraction) && s.truckFraction >= 0 && s.truckFraction <= 1)) errs.push(`${at}.truckFraction: in [0, 1]`);
    if (s.ramp && linkIds.has(s.link) && !linkIds.get(s.link).merge) errs.push(`${at}.ramp: link '${s.link}' has no merge lane`);
    for (const [j, d] of (s.dests ?? []).entries()) if (!nodeIds.has(d.node)) errs.push(`${at}.dests[${j}].node: unknown node '${d.node}'`);
    if (s.route) for (const [j, id] of s.route.entries()) if (!linkIds.has(id)) errs.push(`${at}.route[${j}]: unknown link '${id}'`);
  }
  for (const [i, c] of (spec.controllers ?? []).entries()) {
    const at = `controllers[${i}]`;
    if (!nodeIds.has(c.node)) errs.push(`${at}.node: unknown node '${c.node}'`);
    if (!CONTROLLERS[c.type]) errs.push(`${at}.type: '${c.type}' is not one of ${Object.keys(CONTROLLERS).join(', ')}`);
    for (const a of c.approaches ?? []) {
      if (!linkIds.has(a)) errs.push(`${at}.approaches: unknown link '${a}'`);
      else if (linkIds.get(a).to !== c.node) errs.push(`${at}.approaches: link '${a}' does not end at '${c.node}'`);
    }
  }
  for (const [i, v] of (spec.initial ?? []).entries()) {
    const at = `initial[${i}]`;
    const l = linkIds.get(v.link);
    if (!l) { errs.push(`${at}.link: unknown link '${v.link}'`); continue; }
    if (!isNum(v.pos) || v.pos < 0) errs.push(`${at}.pos: must be a number >= 0`);
    if (v.lane !== undefined && !(Number.isInteger(v.lane) && v.lane >= 0 && v.lane < (l.lanes ?? 1))) errs.push(`${at}.lane: out of range`);
  }
  for (const [i, c] of (spec.closures ?? []).entries()) {
    const at = `closures[${i}]`;
    const l = linkIds.get(c.link);
    if (!l) { errs.push(`${at}.link: unknown link '${c.link}'`); continue; }
    if (!(Number.isInteger(c.lane) && c.lane >= 0 && c.lane < (l.lanes ?? 1))) errs.push(`${at}.lane: out of range`);
    if (!(isNum(c.start) && isNum(c.end) && c.end > c.start && c.start >= 0)) errs.push(`${at}: need 0 <= start < end`);
  }
  for (const [i, b] of (spec.bottlenecks ?? []).entries()) {
    const at = `bottlenecks[${i}]`;
    if (!linkIds.has(b.link)) errs.push(`${at}.link: unknown link '${b.link}'`);
    if (!(isNum(b.at) && b.at >= 0)) errs.push(`${at}.at: time >= 0 required`);
    if (!(isNum(b.v0) && b.v0 > 0)) errs.push(`${at}.v0: desired speed > 0 (m/s) required`);
    if (!(isNum(b.pos) && b.pos >= 0)) errs.push(`${at}.pos: position >= 0 required`);
  }
  for (const [k, p] of Object.entries(spec.params ?? {})) {
    for (const f of ['v0', 'T', 's0', 'a', 'b', 'len']) if (p[f] !== undefined && !(isNum(p[f]) && p[f] >= 0)) errs.push(`params.${k}.${f}: must be a number >= 0`);
  }
  if (errs.length) throw new Error(`invalid scenario (${errs.length} problem${errs.length > 1 ? 's' : ''}):\n  - ${errs.join('\n  - ')}`);
  return spec;
}
