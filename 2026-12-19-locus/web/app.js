// Locus web sketcher: drawing tools, selection, constraint application,
// live drag-solving, dimension editing, DOF diagnostics.

import { Sketch } from '../src/sketch.js';
import { CONSTRAINTS, matchSignature } from '../src/constraints.js';
import { solve, drag } from '../src/solver.js';
import { analyze } from '../src/analysis.js';
import { toSVG, toDXF, bounds, arcAngles } from '../src/io.js';
import { EXAMPLES, loadExample } from '../src/examples.js';
import { traceLocus } from '../src/locus.js';
import { structure } from '../src/structure.js';
import { VAR_NAME, applyExpressions } from '../src/expr.js';

// ------------------------------------------------------------------ state
let sketch = new Sketch();
let analysis = analyze(sketch);
const view = { cx: 0, cy: 0, scale: 4 }; // world centre, px per unit
let tool = 'select';
let selection = new Set();
let hoverId = null;
let hoverIds = new Set(); // highlighted from the constraint list
let flashIds = new Set();
let pending = null; // in-progress drawing
let snapState = null; // current snap under the cursor while drawing
let pointer = null; // active pointer gesture
let mouse = { sx: 0, sy: 0, x: 0, y: 0, inside: false };
let undoStack = [], redoStack = [];
let labelBoxes = new Map(); // constraint id -> screen rect
let glyphBoxes = []; // {id, x, y, w, h}
let editing = null; // constraint id being edited
let spaceDown = false;
let lastSolve = null;
let trace = null; // last locus trace result
let anim = null; // running animation {raf, saved}
let locusPrefill = null; // example-provided tracer settings

const $ = (s) => document.querySelector(s);
const svg = $('#canvas');
const layers = { grid: $('#gridLayer'), trace: $('#traceLayer'), geom: $('#geomLayer'), anno: $('#annoLayer'), over: $('#overlayLayer') };

const SYM = {
  coincident: '◉', fixed: '⚓', horizontal: 'H', vertical: 'V', parallel: '∥', perpendicular: '⊥',
  collinear: '⋯', distance: '↔', hdistance: '⇹', vdistance: '⇳', length: '↔', equal: '=', radius: 'R',
  diameter: '⌀', angle: '∠', pointOnLine: '∈', pointOnCircle: '∈', midpoint: 'M', symmetric: '⇋',
  concentric: '◎', tangent: 'T', pointLineDistance: '⟂',
};

const CBUTTONS = [
  { k: 'dimension', sym: '↔', label: 'Dimension', key: 'd' },
  { k: 'hdistance', sym: '⇹', label: 'Horiz. distance', key: null },
  { k: 'vdistance', sym: '⇳', label: 'Vert. distance', key: null },
  { k: 'horizontal', sym: 'H', label: 'Horizontal', key: 'h' },
  { k: 'vertical', sym: 'V', label: 'Vertical', key: 'v' },
  { k: 'coincident', sym: '◉', label: 'Coincident', key: 'i' },
  { k: 'on', sym: '∈', label: 'Point on', key: 'o' },
  { k: 'midpoint', sym: 'M', label: 'Midpoint', key: 'm' },
  { k: 'parallel', sym: '∥', label: 'Parallel', key: 'x' },
  { k: 'perpendicular', sym: '⊥', label: 'Perpendicular', key: 'n' },
  { k: 'equal', sym: '=', label: 'Equal', key: 'e' },
  { k: 'tangent', sym: 'T', label: 'Tangent', key: 't' },
  { k: 'concentric', sym: '◎', label: 'Concentric', key: 'g' },
  { k: 'collinear', sym: '⋯', label: 'Collinear', key: 'j' },
  { k: 'symmetric', sym: '⇋', label: 'Symmetric', key: 'y' },
  { k: 'fixed', sym: '⚓', label: 'Fix', key: 'f' },
];

// ------------------------------------------------------------- transforms
let sizeCache = null;
const measure = () => { const r = svg.getBoundingClientRect(); sizeCache = { w: r.width, h: r.height }; return sizeCache; };
const size = () => sizeCache ?? measure();
function S(x, y) { const { w, h } = size(); return [(x - view.cx) * view.scale + w / 2, h / 2 - (y - view.cy) * view.scale]; }
function W(sx, sy) { const { w, h } = size(); return [(sx - w / 2) / view.scale + view.cx, (h / 2 - sy) / view.scale + view.cy]; }
const px = (n) => n / view.scale; // screen pixels -> world units
const r2 = (v) => Math.round(v * 100) / 100;
const fmt = (v) => { const r = Math.round(v * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------- utilities
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = 'toast'), kind === 'error' ? 5200 : 2800);
}

function snapshot() { return JSON.stringify(sketch.toJSON()); }
function restore(json) { sketch = Sketch.fromJSON(JSON.parse(json)); }

function describe(id) {
  const c = sketch.constraints.get(id);
  if (c) return `${CONSTRAINTS[c.kind].label} (${esc(id)})`;
  const e = sketch.entities.get(id);
  if (e) return `${e.type} ${esc(id)}`;
  return esc(id);
}

function flash(ids) {
  flashIds = new Set(ids);
  render();
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => { flashIds = new Set(); render(); }, 1600);
}

// Run a sketch edit as one undoable transaction: mutate, solve, and on failure
// roll back with an explanation of which constraints are in conflict.
function commit(label, fn, opts = {}) {
  stopAnim(); // never snapshot an animation frame
  const wasBroken = sketch.entities.size > 0 && analysis.status === 'conflicting';
  const before = snapshot();
  const beforeIds = new Set(sketch.constraints.keys());
  const prevRedundant = new Set(analysis.redundant.map((r) => r.culprit));
  let result;
  try {
    result = fn();
  } catch (err) {
    restore(before);
    toast(err.message, 'error');
    refresh();
    return false;
  }
  const rep = solve(sketch);
  lastSolve = rep;
  if (!rep.ok && (wasBroken || opts.allowFail)) {
    // The sketch was already unsolvable (e.g. a conflicting file was opened)
    // or this is a removal: rejecting would lock the user out of repairing
    // it, so keep the edit and report the remaining problem instead.
    undoStack.push(before);
    redoStack = [];
    invalidateTrace();
    refresh();
    if (!opts.silent) toast(`${label} applied — the sketch still does not solve: ${rep.error ?? rep.failed.find((f) => f.reason)?.reason ?? 'conflicting constraints remain'}`, 'warn');
    return result ?? true;
  }
  if (!rep.ok) {
    let msg = rep.error ?? rep.failed.find((f) => f.reason)?.reason ?? `${label}: the solver could not satisfy every constraint`;
    if (!rep.error && rep.failed.some((f) => f.reason)) msg = `${label} rejected — ${msg}`;
    let culprits = [];
    if (!rep.error) {
      const trial = sketch.clone();
      solve(trial, { keepOnFail: true });
      const a = analyze(trial);
      culprits = [...new Set(a.conflicting.flatMap((g) => g.constraints))].filter((id) => trial.constraints.has(id));
      const others = culprits.filter((id) => beforeIds.has(id) && !(opts.target && id === opts.target));
      if (culprits.length) msg = `${label} rejected — it conflicts with ${others.map(describe).join(', ') || 'the existing constraints'}`;
    }
    restore(before);
    refresh();
    if (!opts.silent) { toast(msg, 'error'); flash(culprits); }
    return false;
  }
  undoStack.push(before);
  if (undoStack.length > 300) undoStack.shift();
  redoStack = [];
  invalidateTrace();
  refresh();
  const fresh = analysis.redundant.filter((r) => r.culprit && !prevRedundant.has(r.culprit));
  if (fresh.length && !opts.silent) {
    toast(`Redundant: ${describe(fresh[0].culprit)} is already implied by ${fresh[0].constraints.filter((i) => i !== fresh[0].culprit && sketch.constraints.has(i)).map(describe).join(', ')}`, 'warn');
  }
  return result ?? true;
}

function invalidateTrace() {
  stopAnim();
  if (trace) { trace = null; $('#locInfo').textContent = 'Geometry changed — trace again.'; }
}

function undo() {
  if (!undoStack.length) return toast('Nothing to undo');
  invalidateTrace();
  redoStack.push(snapshot());
  restore(undoStack.pop());
  pending = null;
  pruneSelection();
  refresh();
}
function redo() {
  if (!redoStack.length) return toast('Nothing to redo');
  invalidateTrace();
  undoStack.push(snapshot());
  restore(redoStack.pop());
  pruneSelection();
  refresh();
}
function pruneSelection() {
  selection = new Set([...selection].filter((id) => sketch.entities.has(id) || sketch.constraints.has(id)));
}

function refresh() {
  analysis = analyze(sketch);
  render();
  renderPanel();
}

// --------------------------------------------------------------- hit test
function distSeg(px_, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 ? ((px_ - ax) * dx + (py - ay) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px_ - (ax + t * dx), py - (ay + t * dy));
}

function angleInArc(a, ang) {
  const { a0, sweep } = arcAngles(sketch, a);
  let d = ang - a0;
  while (d < 0) d += 2 * Math.PI;
  while (d >= 2 * Math.PI) d -= 2 * Math.PI;
  return d <= sweep;
}

// Nearest pickable thing under screen point. Priority: labels, glyphs,
// points, then curves.
function pick(sx, sy, { pointsOnly = false, exclude = new Set(), entitiesOnly = false } = {}) {
  if (!pointsOnly && !entitiesOnly) {
    for (const [id, b] of labelBoxes) if (Math.abs(sx - b.x) <= b.w / 2 + 2 && Math.abs(sy - b.y) <= b.h / 2 + 2) return id;
    for (const g of glyphBoxes) if (Math.abs(sx - g.x) <= g.w / 2 + 1 && Math.abs(sy - g.y) <= g.h / 2 + 1) return g.id;
  }
  let best = null, bestD = 9;
  for (const e of sketch.entities.values()) {
    if (e.type !== 'point' || exclude.has(e.id)) continue;
    const [x, y] = S(...sketch.point(e.id));
    const d = Math.hypot(sx - x, sy - y);
    if (d < bestD) { bestD = d; best = e.id; }
  }
  if (best || pointsOnly) return best;
  bestD = 7;
  for (const e of sketch.entities.values()) {
    if (exclude.has(e.id)) continue;
    let d = Infinity;
    if (e.type === 'line') {
      const [ax, ay] = S(...sketch.point(e.a)), [bx, by] = S(...sketch.point(e.b));
      d = distSeg(sx, sy, ax, ay, bx, by);
    } else if (e.type === 'circle' || e.type === 'arc') {
      const [cx, cy] = S(...sketch.point(e.c));
      const r = sketch.radius(e.id) * view.scale;
      d = Math.abs(Math.hypot(sx - cx, sy - cy) - r);
      if (e.type === 'arc' && !angleInArc(e, Math.atan2(cy - sy, sx - cx))) d = Infinity;
    }
    if (d < bestD) { bestD = d; best = e.id; }
  }
  return best;
}

// Snap target for drawing: existing point, or a curve to land on, or free.
function snapAt(sx, sy, exclude = new Set()) {
  const p = pick(sx, sy, { pointsOnly: true, exclude });
  if (p) { const [x, y] = sketch.point(p); return { point: p, x, y }; }
  const [x, y] = W(sx, sy);
  const on = pick(sx, sy, { entitiesOnly: true, exclude });
  if (on && sketch.entities.get(on)?.type !== 'point') {
    const proj = projectOnto(on, x, y);
    return { on, x: proj[0], y: proj[1] };
  }
  return { x, y };
}

function projectOnto(id, x, y) {
  const e = sketch.entity(id);
  if (e.type === 'line') {
    const [ax, ay] = sketch.point(e.a), [bx, by] = sketch.point(e.b);
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = ((x - ax) * dx + (y - ay) * dy) / L2;
    return [ax + t * dx, ay + t * dy];
  }
  const [cx, cy] = sketch.point(e.c);
  const r = sketch.radius(id);
  const a = Math.atan2(y - cy, x - cx);
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

// Materialise a snap as a point id (inside a commit()).
function pointFromSnap(snap) {
  if (snap.point && sketch.entities.has(snap.point)) return snap.point;
  const id = sketch.addPoint(r2(snap.x), r2(snap.y));
  if (snap.on && sketch.entities.has(snap.on)) {
    const t = sketch.entity(snap.on).type;
    sketch.addConstraint(t === 'line' ? 'pointOnLine' : 'pointOnCircle', [id, snap.on]);
  }
  return id;
}

// Add a constraint only if the sketch stays solvable (used for automatic
// horizontal/vertical inference while drawing).
function tryAdd(kind, refs) {
  const trial = sketch.clone();
  try { trial.addConstraint(kind, refs); } catch { return false; }
  if (!solve(trial).ok) return false;
  sketch.addConstraint(kind, refs);
  return true;
}

function autoHV(lineId) {
  const e = sketch.entity(lineId);
  const [ax, ay] = sketch.point(e.a), [bx, by] = sketch.point(e.b);
  const ang = Math.abs(Math.atan2(by - ay, bx - ax) * 180 / Math.PI);
  if (Math.min(ang, 180 - ang) < 3) return tryAdd('horizontal', [lineId]) && 'H';
  if (Math.abs(ang - 90) < 3) return tryAdd('vertical', [lineId]) && 'V';
  return false;
}
function hvHint(a, b) {
  const ang = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI);
  if (Math.min(ang, 180 - ang) < 3) return 'H';
  if (Math.abs(ang - 90) < 3) return 'V';
  return '';
}

// ------------------------------------------------------ constraint planning
function permutations(arr) {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => permutations([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}
function ordered(kind, ids) {
  // every signature has at most 3 entities: never permute a large selection (n! blow-up)
  if (ids.length > 3) return null;
  for (const perm of permutations(ids)) {
    if (matchSignature(kind, perm.map((id) => sketch.entity(id).type))) return perm;
  }
  return null;
}

// Turn a button + selection into concrete constraints: [[kind, refs], ...]
function plan(btn, sel) {
  const ents = sel.filter((id) => sketch.entities.has(id));
  if (!ents.length) return null;
  const types = ents.map((id) => sketch.entity(id).type);
  const all = (t) => types.every((x) => (Array.isArray(t) ? t.includes(x) : x === t));
  const circ = ['circle', 'arc'];
  const one = (kind) => { const o = ordered(kind, ents); return o ? [[kind, o]] : null; };
  const chain = (kind) => ents.slice(1).map((id) => [kind, [ents[0], id]]);
  switch (btn) {
    case 'dimension': {
      if (ents.length === 1 && types[0] === 'line') return [['length', ents]];
      if (ents.length === 1 && circ.includes(types[0])) return [[types[0] === 'circle' ? 'diameter' : 'radius', ents]];
      if (ents.length === 2 && all('point')) return [['distance', ents]];
      if (ents.length === 2 && all('line')) return [['angle', ents]];
      return one('pointLineDistance');
    }
    case 'hdistance': case 'vdistance': return ents.length <= 2 ? one(btn) : null;
    case 'horizontal': case 'vertical':
      if (all('line')) return ents.map((id) => [btn, [id]]);
      return ents.length === 2 && all('point') ? [[btn, ents]] : null;
    case 'coincident': return ents.length >= 2 && all('point') ? chain('coincident') : null;
    case 'on': {
      const curves = ents.filter((id) => sketch.entity(id).type !== 'point');
      const pts = ents.filter((id) => sketch.entity(id).type === 'point');
      if (curves.length !== 1 || !pts.length) return null;
      const t = sketch.entity(curves[0]).type;
      return pts.map((p) => [t === 'line' ? 'pointOnLine' : 'pointOnCircle', [p, curves[0]]]);
    }
    case 'parallel': case 'perpendicular':
      return ents.length >= 2 && all('line') ? chain(btn) : null;
    case 'equal':
      return ents.length >= 2 && (all('line') || all(circ)) ? chain('equal') : null;
    case 'concentric':
      return ents.length >= 2 && all(circ) ? chain('concentric') : null;
    case 'midpoint': case 'tangent': case 'collinear': case 'symmetric':
      return one(btn);
    case 'fixed': {
      const pts = new Set();
      for (const id of ents) {
        const e = sketch.entity(id);
        if (e.type === 'point') pts.add(id);
        else if (e.type === 'line') { pts.add(e.a); pts.add(e.b); }
        else if (e.type === 'arc') { pts.add(e.c); pts.add(e.s); pts.add(e.e); }
        else pts.add(e.c); // circle: pins the centre (add a radius/diameter dimension to lock its size)
      }
      const already = new Set([...sketch.constraints.values()].filter((c) => c.kind === 'fixed').map((c) => c.refs[0]));
      const todo = [...pts].filter((p) => !already.has(p));
      return todo.length ? todo.map((p) => ['fixed', [p]]) : null;
    }
  }
  return null;
}

function applyButton(btn) {
  const sel = [...selection];
  const steps = plan(btn, sel);
  const def = CBUTTONS.find((b) => b.k === btn);
  if (!steps) {
    toast(`${def.label}: ${HELP[btn]}`, 'warn');
    return;
  }
  const ids = commit(def.label, () => steps.map(([kind, refs]) => sketch.addConstraint(kind, refs)));
  if (ids) {
    const dimIds = ids.filter((id) => CONSTRAINTS[sketch.constraints.get(id)?.kind]?.value);
    if (dimIds.length === 1) { selection = new Set([dimIds[0]]); render(); startEdit(dimIds[0]); }
  }
}

const HELP = {
  dimension: 'select a line, a circle/arc, two points, a point + line, or two lines',
  hdistance: 'select two points or a line', vdistance: 'select two points or a line',
  horizontal: 'select lines, or two points', vertical: 'select lines, or two points',
  coincident: 'select two or more points', on: 'select point(s) and one line, circle or arc',
  midpoint: 'select a point and a line', parallel: 'select two or more lines', perpendicular: 'select two lines',
  equal: 'select lines, or circles/arcs', tangent: 'select a line + circle/arc, or two circles/arcs',
  concentric: 'select two circles/arcs', collinear: 'select two lines', symmetric: 'select two points and a line',
  fixed: 'select points, lines or arcs (circles: pins the centre) that are not already fixed',
};

// --------------------------------------------------------------- drawing
function setTool(t) {
  tool = t;
  pending = null;
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  svg.classList.toggle('tool-select', t === 'select');
  svg.classList.toggle('tool-draw', t !== 'select');
  updateHint();
  render();
}

function updateHint() {
  const h = $('#hint');
  const msgs = {
    select: selection.size ? `${selection.size} selected — press a constraint key, Delete to remove, drag to move` : 'Click to select · Shift-click to add · drag geometry to move it · drag empty space to box-select',
    point: 'Click to place a point (lands on lines/circles it touches)',
    line: pending ? 'Click the next point · Esc / right-click to finish the polyline' : 'Click the start point',
    rect: pending ? 'Click the opposite corner' : 'Click the first corner',
    circle: pending ? 'Click to set the radius' : 'Click the centre',
    arc: !pending ? 'Click the arc centre' : pending.stage === 1 ? 'Click the start point (sets the radius)' : 'Click the end point (counter-clockwise)',
  };
  h.textContent = msgs[tool] ?? '';
}

function drawClick(sx, sy) {
  const snap = snapAt(sx, sy);
  if (tool === 'point') {
    if (snap.point) return toast('There is already a point here', 'warn');
    commit('Point', () => { selection = new Set([pointFromSnap(snap)]); });
    return;
  }
  if (tool === 'line') {
    if (!pending) { pending = { kind: 'line', start: snap }; return render(); }
    const s0 = pending.start;
    if (Math.hypot(snap.x - s0.x, snap.y - s0.y) * view.scale < 4 || (snap.point && snap.point === s0.point)) return;
    let endId = null;
    const ok = commit('Line', () => {
      const a = pointFromSnap(s0), b = pointFromSnap(snap);
      if (a === b) throw new Error('A line needs two different points');
      const l = sketch.addLine(a, b);
      autoHV(l);
      endId = b;
      return l;
    });
    if (ok) {
      // closing onto an existing point ends the chain; otherwise continue from the end
      if (snap.point) pending = null;
      else { const [x, y] = sketch.point(endId); pending = { kind: 'line', start: { point: endId, x, y } }; }
    }
    updateHint();
    return render();
  }
  if (tool === 'rect') {
    if (!pending) { pending = { kind: 'rect', start: snap }; return render(); }
    const a = pending.start;
    if (Math.abs(snap.x - a.x) * view.scale < 4 || Math.abs(snap.y - a.y) * view.scale < 4) return toast('Rectangle is too thin — drag out a bigger box', 'warn');
    commit('Rectangle', () => {
      const p0 = pointFromSnap(a);
      const [x0, y0] = sketch.point(p0);
      const p1 = sketch.addPoint(r2(snap.x), r2(y0));
      const p2 = pointFromSnap({ ...snap, on: snap.on });
      const p3 = sketch.addPoint(r2(x0), r2(sketch.point(p2)[1]));
      const ps = [p0, p1, p2, p3];
      const ls = ps.map((_, i) => sketch.addLine(ps[i], ps[(i + 1) % 4]));
      sketch.addConstraint('horizontal', [ls[0]]); sketch.addConstraint('horizontal', [ls[2]]);
      sketch.addConstraint('vertical', [ls[1]]); sketch.addConstraint('vertical', [ls[3]]);
    });
    pending = null;
    updateHint();
    return render();
  }
  if (tool === 'circle') {
    if (!pending) { pending = { kind: 'circle', center: snap }; updateHint(); return render(); }
    const c = pending.center;
    const r = Math.hypot(snap.x - c.x, snap.y - c.y);
    if (r * view.scale < 3) return toast('Circle is too small', 'warn');
    commit('Circle', () => { const cid = pointFromSnap(c); return sketch.addCircle(cid, r2(r) || px(3)); });
    pending = null;
    updateHint();
    return render();
  }
  if (tool === 'arc') {
    if (!pending) { pending = { kind: 'arc', stage: 1, center: snap }; updateHint(); return render(); }
    if (pending.stage === 1) {
      const c = pending.center;
      if (Math.hypot(snap.x - c.x, snap.y - c.y) * view.scale < 4) return;
      pending = { ...pending, stage: 2, start: snap };
      updateHint();
      return render();
    }
    const { center: c, start: s0 } = pending;
    const r = Math.hypot(s0.x - c.x, s0.y - c.y);
    const ang = Math.atan2(snap.y - c.y, snap.x - c.x);
    const end = snap.point ? snap : { x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) };
    if (Math.hypot(end.x - s0.x, end.y - s0.y) * view.scale < 4) return toast('Arc end is on top of its start', 'warn');
    commit('Arc', () => {
      const ci = pointFromSnap(c), si = pointFromSnap(s0), ei = pointFromSnap(end);
      return sketch.addArc(ci, si, ei);
    });
    pending = null;
    updateHint();
    return render();
  }
}

function deleteSelection() {
  if (!selection.size) return;
  const ids = [...selection];
  commit('Delete', () => {
    for (const id of ids) if (sketch.entities.has(id) || sketch.constraints.has(id)) sketch.remove(id);
  }, { allowFail: true });
  selection = new Set();
  pruneSelection();
  refresh();
}

// ------------------------------------------------------- dimension geometry
// Screen-space layout of a dimension annotation (shared by render, hit-test
// and label dragging).
function dimLayout(c) {
  const k = c.kind;
  const def = CONSTRAINTS[k];
  const text = dimText(c);
  if (k === 'radius' || k === 'diameter') {
    const e = sketch.entity(c.refs[0]);
    const [cx, cy] = sketch.point(e.c);
    const r = sketch.radius(e.id);
    let th = c.labelAngle;
    if (th == null) th = e.type === 'arc' ? (() => { const a = arcAngles(sketch, e); return a.a0 + a.sweep / 2; })() : Math.PI / 4;
    const ux = Math.cos(th), uy = Math.sin(th);
    const C = S(cx, cy), Edge = S(cx + r * ux, cy + r * uy);
    const L = S(cx + r * ux + px(26) * ux, cy + r * uy + px(26) * uy);
    const from = k === 'diameter' ? S(cx - r * ux, cy - r * uy) : C;
    return { type: 'radial', from, to: Edge, label: L, text, def };
  }
  if (k === 'angle') {
    const l1 = sketch.entity(c.refs[0]), l2 = sketch.entity(c.refs[1]);
    const [a1, b1, a2, b2] = [sketch.point(l1.a), sketch.point(l1.b), sketch.point(l2.a), sketch.point(l2.b)];
    const u = [b1[0] - a1[0], b1[1] - a1[1]], w = [b2[0] - a2[0], b2[1] - a2[1]];
    const den = u[0] * w[1] - u[1] * w[0];
    let X;
    if (Math.abs(den) > 1e-9 * Math.hypot(...u) * Math.hypot(...w)) {
      const t = ((a2[0] - a1[0]) * w[1] - (a2[1] - a1[1]) * w[0]) / den;
      X = [a1[0] + t * u[0], a1[1] + t * u[1]];
    } else {
      X = [(a1[0] + b1[0] + a2[0] + b2[0]) / 4, (a1[1] + b1[1] + a2[1] + b2[1]) / 4];
    }
    const R = c.offset ?? px(42);
    const t0 = Math.atan2(u[1], u[0]);
    const sweep = (c.value * Math.PI) / 180;
    const pts = [];
    const N = 24;
    for (let i = 0; i <= N; i++) { const t = t0 + (sweep * i) / N; pts.push(S(X[0] + R * Math.cos(t), X[1] + R * Math.sin(t))); }
    const tm = t0 + sweep / 2;
    const Lr = R + px(16);
    return { type: 'angular', pts, X: S(...X), label: S(X[0] + Lr * Math.cos(tm), X[1] + Lr * Math.sin(tm)), text, worldX: X, def };
  }
  if (k === 'pointLineDistance') {
    const p = sketch.point(c.refs[0]);
    const q = projectOnto(c.refs[1], ...p);
    const l = sketch.entity(c.refs[1]);
    const [ax, ay] = sketch.point(l.a), [bx, by] = sketch.point(l.b);
    const L = Math.hypot(bx - ax, by - ay) || 1;
    const u = [(bx - ax) / L, (by - ay) / L];
    const o = c.offset ?? 0;
    const pa = [p[0] + u[0] * o, p[1] + u[1] * o], qa = [q[0] + u[0] * o, q[1] + u[1] * o];
    const ends = [S(ax, ay), S(bx, by)];
    return { type: 'linear', a: S(...p), b: S(...q), da: S(...pa), db: S(...qa), label: S((pa[0] + qa[0]) / 2, (pa[1] + qa[1]) / 2), text, lineExt: [S(...q), ends], def };
  }
  // distance / length / hdistance / vdistance
  const [a, b] = c.refs.length === 1 ? [sketch.point(sketch.entity(c.refs[0]).a), sketch.point(sketch.entity(c.refs[0]).b)] : c.refs.map((id) => sketch.point(id));
  let da, db;
  if (k === 'hdistance') {
    const o = c.offset ?? px(24);
    const y = Math.max(a[1], b[1]) + o;
    da = [a[0], y]; db = [b[0], y];
  } else if (k === 'vdistance') {
    const o = c.offset ?? px(24);
    const x = Math.max(a[0], b[0]) + o;
    da = [x, a[1]]; db = [x, b[1]];
  } else {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const o = c.offset ?? px(22);
    da = [a[0] + n[0] * o, a[1] + n[1] * o]; db = [b[0] + n[0] * o, b[1] + n[1] * o];
  }
  return { type: 'linear', a: S(...a), b: S(...b), da: S(...da), db: S(...db), label: S((da[0] + db[0]) / 2, (da[1] + db[1]) / 2), text, def };
}

function dimText(c) {
  const v = fmt(c.value);
  const pre = c.expr != null ? 'ƒ ' : '';
  if (c.kind === 'angle') return `${pre}${v}°`;
  if (c.kind === 'radius') return `${pre}R${v}`;
  if (c.kind === 'diameter') return `${pre}⌀${v}`;
  return pre + v;
}

// drag a dimension label: update its offset / angle
function moveLabel(c, wx, wy) {
  const k = c.kind;
  if (k === 'radius' || k === 'diameter') {
    const [cx, cy] = sketch.point(sketch.entity(c.refs[0]).c);
    c.labelAngle = Math.atan2(wy - cy, wx - cx);
  } else if (k === 'angle') {
    const lay = dimLayout(c);
    c.offset = Math.max(px(12), Math.hypot(wx - lay.worldX[0], wy - lay.worldX[1]) - px(16));
  } else if (k === 'pointLineDistance') {
    const p = sketch.point(c.refs[0]);
    const q = projectOnto(c.refs[1], ...p);
    const l = sketch.entity(c.refs[1]);
    const [ax, ay] = sketch.point(l.a), [bx, by] = sketch.point(l.b);
    const L = Math.hypot(bx - ax, by - ay) || 1;
    c.offset = (wx - (p[0] + q[0]) / 2) * (bx - ax) / L + (wy - (p[1] + q[1]) / 2) * (by - ay) / L;
  } else {
    const [a, b] = c.refs.length === 1 ? [sketch.point(sketch.entity(c.refs[0]).a), sketch.point(sketch.entity(c.refs[0]).b)] : c.refs.map((id) => sketch.point(id));
    if (k === 'hdistance') c.offset = wy - Math.max(a[1], b[1]);
    else if (k === 'vdistance') c.offset = wx - Math.max(a[0], b[0]);
    else {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      c.offset = (wx - a[0]) * -(b[1] - a[1]) / L + (wy - a[1]) * (b[0] - a[0]) / L;
    }
  }
}

// ---------------------------------------------------------------- render
function statusSets() {
  const conflict = new Set(analysis.conflicting.flatMap((g) => g.constraints));
  const redundant = new Set(analysis.redundant.map((g) => g.culprit).filter(Boolean));
  return { conflict, redundant };
}

function cls(id, base) {
  let c = base;
  if (analysis.entityStatus.get(id) === 'fully') c += ' fully';
  if (flashIds.has(id)) c += ' flash';
  else if (selection.has(id)) c += ' sel';
  else if (hoverId === id || hoverIds.has(id)) c += ' hover';
  return c;
}

function renderGrid() {
  const { w, h } = size();
  let step = 10;
  while (step * view.scale < 14) step *= 5;
  while (step * view.scale > 90) step /= 5;
  const [x0, y1] = W(0, 0), [x1, y0] = W(w, h);
  const out = [];
  const major = step * 5;
  for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
    const [sx] = S(x, 0);
    const isMajor = Math.abs(Math.round(x / major) * major - x) < step * 1e-3;
    out.push(`<line class="${Math.abs(x) < step * 1e-3 ? 'axis' : isMajor ? 'grid-major' : 'grid-minor'}" x1="${sx}" y1="0" x2="${sx}" y2="${h}"/>`);
  }
  for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) {
    const [, sy] = S(0, y);
    const isMajor = Math.abs(Math.round(y / major) * major - y) < step * 1e-3;
    out.push(`<line class="${Math.abs(y) < step * 1e-3 ? 'axis' : isMajor ? 'grid-major' : 'grid-minor'}" x1="0" y1="${sy}" x2="${w}" y2="${sy}"/>`);
  }
  layers.grid.innerHTML = out.join('');
}

function arcPath(e) {
  const { cx, cy, r, a0, sweep } = arcAngles(sketch, e);
  if (sweep >= 2 * Math.PI - 1e-9) { // start == end: full turn, drawn as two half arcs
    const [px1, py1] = S(cx + r, cy), [px2, py2] = S(cx - r, cy), R = r * view.scale;
    return `M${px1} ${py1} A${R} ${R} 0 1 0 ${px2} ${py2} A${R} ${R} 0 1 0 ${px1} ${py1}`;
  }
  const [sx, sy] = S(cx + r * Math.cos(a0), cy + r * Math.sin(a0));
  const [ex, ey] = S(cx + r * Math.cos(a0 + sweep), cy + r * Math.sin(a0 + sweep));
  const R = r * view.scale;
  return `M${sx} ${sy} A${R} ${R} 0 ${sweep > Math.PI ? 1 : 0} 0 ${ex} ${ey}`;
}

function render() {
  if (!svg.isConnected) return;
  measure();
  renderGrid();
  const g = [];
  const pts = [];
  for (const e of sketch.entities.values()) {
    if (e.type === 'line') {
      const [ax, ay] = S(...sketch.point(e.a)), [bx, by] = S(...sketch.point(e.b));
      g.push(`<line class="${cls(e.id, 'ent')}" data-id="${e.id}" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}"/>`);
    } else if (e.type === 'circle') {
      const [cx, cy] = S(...sketch.point(e.c));
      g.push(`<circle class="${cls(e.id, 'ent')}" data-id="${e.id}" cx="${cx}" cy="${cy}" r="${sketch.radius(e.id) * view.scale}"/>`);
    } else if (e.type === 'arc') {
      g.push(`<path class="${cls(e.id, 'ent')}" data-id="${e.id}" d="${arcPath(e)}"/>`);
    }
  }
  for (const e of sketch.entities.values()) {
    if (e.type !== 'point') continue;
    const [x, y] = S(...sketch.point(e.id));
    pts.push(`<circle class="${cls(e.id, 'pt')}" data-id="${e.id}" cx="${x}" cy="${y}" r="3.6"/>`);
  }
  layers.geom.innerHTML = g.join('') + pts.join('');
  renderTrace();
  renderAnnotations();
  renderOverlay();
  $('#empty').hidden = sketch.entities.size > 0 || pending != null;
}

function renderTrace() {
  if (!trace) { layers.trace.innerHTML = ''; return; }
  const out = [];
  for (const seg of trace.segments) {
    if (seg.length < 2) continue;
    out.push(`<polyline class="trace" points="${seg.map(([x, y]) => S(x, y).join(',')).join(' ')}"/>`);
  }
  const samples = trace.samples;
  for (const d of trace.dead) {
    // mark where the mechanism stops: last reachable sample before each dead run
    for (const i of [d.fromIndex - 1, d.toIndex + 1]) {
      const q = samples[i];
      if (q?.ok) { const [x, y] = S(q.x, q.y); out.push(`<circle class="dead-pt" cx="${x}" cy="${y}" r="5"/>`); }
    }
  }
  if (anim?.index != null && samples[anim.index]?.ok) {
    const q = samples[anim.index];
    const [x, y] = S(q.x, q.y);
    out.push(`<circle class="trace-pt" cx="${x}" cy="${y}" r="4.5"/>`);
  }
  layers.trace.innerHTML = out.join('');
}

function glyphAnchor(id, slot) {
  const e = sketch.entity(id);
  if (e.type === 'point') {
    const [x, y] = S(...sketch.point(id));
    return [x + 13 + slot * 17, y - 13];
  }
  if (e.type === 'line') {
    const [ax, ay] = S(...sketch.point(e.a)), [bx, by] = S(...sketch.point(e.b));
    const L = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / L, uy = (by - ay) / L;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const shift = (slot - 0) * 17 + 0;
    return [mx + ux * shift - uy * 13, my + uy * shift + ux * 13];
  }
  const [cx, cy] = sketch.point(e.c);
  const r = sketch.radius(id);
  let th = -Math.PI / 4;
  if (e.type === 'arc') { const a = arcAngles(sketch, e); th = a.a0 + a.sweep * 0.3; }
  const [x, y] = S(cx + r * Math.cos(th), cy + r * Math.sin(th));
  const dx = Math.cos(th), dy = -Math.sin(th);
  return [x + dx * 14 + slot * 17, y + dy * 14];
}

function renderAnnotations() {
  const { conflict, redundant } = statusSets();
  const out = [];
  labelBoxes = new Map();
  glyphBoxes = [];
  const slots = new Map();
  const state = (id) => (selection.has(id) ? ' sel' : flashIds.has(id) || conflict.has(id) ? ' conflict' : redundant.has(id) ? ' redundant' : hoverId === id || hoverIds.has(id) ? ' hover' : '');
  for (const c of sketch.constraints.values()) {
    const def = CONSTRAINTS[c.kind];
    if (def.value) {
      const lay = dimLayout(c);
      const st = state(c.id) + (c.expr != null ? ' expr' : '');
      const parts = [];
      if (lay.type === 'linear') {
        parts.push(`<line class="ext" x1="${lay.a[0]}" y1="${lay.a[1]}" x2="${lay.da[0]}" y2="${lay.da[1]}"/>`);
        parts.push(`<line class="ext" x1="${lay.b[0]}" y1="${lay.b[1]}" x2="${lay.db[0]}" y2="${lay.db[1]}"/>`);
        if (Math.hypot(lay.db[0] - lay.da[0], lay.db[1] - lay.da[1]) > 2) parts.push(`<line class="arrowline" x1="${lay.da[0]}" y1="${lay.da[1]}" x2="${lay.db[0]}" y2="${lay.db[1]}"/>`);
      } else if (lay.type === 'radial') {
        parts.push(`<line class="leader" x1="${lay.from[0]}" y1="${lay.from[1]}" x2="${lay.to[0]}" y2="${lay.to[1]}"/>`);
        parts.push(`<line class="ext" x1="${lay.to[0]}" y1="${lay.to[1]}" x2="${lay.label[0]}" y2="${lay.label[1]}"/>`);
      } else {
        parts.push(`<path class="arrowline" d="M${lay.pts.map((p) => p.join(' ')).join(' L')}"/>`);
      }
      const w = lay.text.length * 7.3 + 12, h = 18;
      labelBoxes.set(c.id, { x: lay.label[0], y: lay.label[1], w, h });
      parts.push(`<rect x="${lay.label[0] - w / 2}" y="${lay.label[1] - h / 2}" width="${w}" height="${h}" rx="4"/>`);
      if (editing !== c.id) parts.push(`<text x="${lay.label[0]}" y="${lay.label[1]}">${esc(lay.text)}</text>`);
      out.push(`<g class="dim${st}" data-id="${c.id}">${parts.join('')}</g>`);
      continue;
    }
    // geometric glyph(s)
    let anchors = c.refs;
    if (c.kind === 'coincident' || c.kind === 'midpoint' || c.kind === 'pointOnLine' || c.kind === 'pointOnCircle') anchors = [c.refs[0]];
    if (c.kind === 'symmetric') anchors = [c.refs[0], c.refs[1]];
    let positions;
    if ((c.kind === 'horizontal' || c.kind === 'vertical') && c.refs.length === 2) {
      const [a, b] = c.refs.map((id) => S(...sketch.point(id)));
      positions = [[(a[0] + b[0]) / 2 + (c.kind === 'vertical' ? 12 : 0), (a[1] + b[1]) / 2 - (c.kind === 'horizontal' ? 12 : 0)]];
    } else {
      positions = anchors.map((id) => {
        const slot = slots.get(id) ?? 0;
        slots.set(id, slot + 1);
        return glyphAnchor(id, slot);
      });
    }
    for (const [x, y] of positions) {
      glyphBoxes.push({ id: c.id, x, y, w: 15, h: 15 });
      out.push(`<g class="glyph${state(c.id)}" data-id="${c.id}"><rect x="${x - 7.5}" y="${y - 7.5}" width="15" height="15" rx="4"/><text x="${x}" y="${y + 0.5}">${SYM[c.kind] ?? '?'}</text></g>`);
    }
  }
  layers.anno.innerHTML = out.join('');
}

function renderOverlay() {
  const out = [];
  if (tool !== 'select' && mouse.inside && snapState) {
    const [x, y] = S(snapState.x, snapState.y);
    if (snapState.point) out.push(`<circle class="snap-ring" cx="${x}" cy="${y}" r="8"/>`);
    else if (snapState.on) out.push(`<rect class="snap-ring" x="${x - 5}" y="${y - 5}" width="10" height="10" transform="rotate(45 ${x} ${y})"/>`);
  }
  if (pending && snapState) {
    const cur = snapState;
    if (pending.kind === 'line') {
      const [ax, ay] = S(pending.start.x, pending.start.y), [bx, by] = S(cur.x, cur.y);
      out.push(`<line class="preview" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}"/>`);
      out.push(`<circle class="preview-pt" cx="${ax}" cy="${ay}" r="3"/>`);
      const hv = hvHint([pending.start.x, pending.start.y], [cur.x, cur.y]);
      const len = Math.hypot(cur.x - pending.start.x, cur.y - pending.start.y);
      out.push(`<text x="${bx + 12}" y="${by - 12}" fill="#7cc7ff" font-size="11" font-family="monospace">${fmt(len)}${hv ? '  ' + hv : ''}</text>`);
    } else if (pending.kind === 'rect') {
      const [ax, ay] = S(pending.start.x, pending.start.y), [bx, by] = S(cur.x, cur.y);
      out.push(`<rect class="preview" x="${Math.min(ax, bx)}" y="${Math.min(ay, by)}" width="${Math.abs(bx - ax)}" height="${Math.abs(by - ay)}"/>`);
      out.push(`<text x="${bx + 12}" y="${by - 12}" fill="#7cc7ff" font-size="11" font-family="monospace">${fmt(Math.abs(cur.x - pending.start.x))} × ${fmt(Math.abs(cur.y - pending.start.y))}</text>`);
    } else if (pending.kind === 'circle') {
      const [cx, cy] = S(pending.center.x, pending.center.y);
      const r = Math.hypot(cur.x - pending.center.x, cur.y - pending.center.y);
      out.push(`<circle class="preview" cx="${cx}" cy="${cy}" r="${r * view.scale}"/><circle class="preview-pt" cx="${cx}" cy="${cy}" r="3"/>`);
      out.push(`<text x="${cx + 12}" y="${cy - 12}" fill="#7cc7ff" font-size="11" font-family="monospace">R${fmt(r)}</text>`);
    } else if (pending.kind === 'arc') {
      const c = pending.center;
      const [cx, cy] = S(c.x, c.y);
      out.push(`<circle class="preview-pt" cx="${cx}" cy="${cy}" r="3"/>`);
      if (pending.stage === 1) {
        const [bx, by] = S(cur.x, cur.y);
        out.push(`<line class="preview" x1="${cx}" y1="${cy}" x2="${bx}" y2="${by}"/>`);
      } else {
        const s0 = pending.start;
        const r = Math.hypot(s0.x - c.x, s0.y - c.y);
        const a0 = Math.atan2(s0.y - c.y, s0.x - c.x);
        let sw = Math.atan2(cur.y - c.y, cur.x - c.x) - a0;
        while (sw <= 0) sw += 2 * Math.PI;
        const [sx, sy] = S(s0.x, s0.y);
        const [ex, ey] = S(c.x + r * Math.cos(a0 + sw), c.y + r * Math.sin(a0 + sw));
        out.push(`<path class="preview" d="M${sx} ${sy} A${r * view.scale} ${r * view.scale} 0 ${sw > Math.PI ? 1 : 0} 0 ${ex} ${ey}"/>`);
      }
    }
  }
  if (pointer?.mode === 'box') {
    const { sx0, sy0 } = pointer;
    out.push(`<rect class="box" x="${Math.min(sx0, mouse.sx)}" y="${Math.min(sy0, mouse.sy)}" width="${Math.abs(mouse.sx - sx0)}" height="${Math.abs(mouse.sy - sy0)}"/>`);
  }
  layers.over.innerHTML = out.join('');
}

// ------------------------------------------------------------------ panel
function renderPanel() {
  const a = analysis;
  const card = $('#statusCard');
  const pill = $('#statusPill');
  const empty = sketch.entities.size === 0;
  let cls_ = 'under', text;
  if (empty) { text = 'Empty sketch'; cls_ = ''; }
  else if (a.status === 'conflicting') { cls_ = 'bad'; text = 'Conflicting constraints'; }
  else if (a.redundant.length) { cls_ = 'warn'; text = a.dof === 0 ? 'Fully constrained, with redundancy' : `Redundant constraints · ${a.dof} DOF left`; }
  else if (a.dof === 0) { cls_ = 'ok'; text = 'Fully constrained'; }
  else text = `Under-constrained · ${a.dof} DOF left`;
  card.className = `card ${cls_}`;
  pill.className = `pill ${cls_}`;
  pill.textContent = empty ? '—' : cls_ === 'ok' ? '✓ Fully constrained' : cls_ === 'bad' ? '✕ Conflict' : `${a.dof} DOF`;
  $('#dofNum').textContent = a.dof;
  $('#statusText').textContent = text;
  const ents = [...sketch.entities.values()];
  const fully = ents.filter((e) => a.entityStatus.get(e.id) === 'fully').length;
  const stats = [
    ['entities', `${ents.length} (${fully} fixed)`],
    ['unknowns', a.params], ['equations', a.equations], ['rank', a.rank],
    ['max residual', a.maxResidual.toExponential(1)],
  ];
  if (lastSolve) stats.push(['last solve', `${lastSolve.timeMs.toFixed(1)} ms · ${lastSolve.iterations} it`]);
  $('#statsList').innerHTML = stats.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  const diag = [];
  for (const g of a.conflicting) {
    const cs = g.constraints.filter((id) => sketch.constraints.has(id));
    diag.push(`<div class="item conflict">Conflict between ${cs.map(describe).join(', ')}${g.culprit ? `<button data-remove="${g.culprit}">remove ${g.culprit}</button>` : ''}</div>`);
  }
  for (const g of a.redundant) {
    const cs = g.constraints.filter((id) => sketch.constraints.has(id) && id !== g.culprit);
    if (!g.culprit) continue;
    diag.push(`<div class="item redundant">${describe(g.culprit)} is implied by ${cs.map(describe).join(', ') || 'the geometry'}<button data-remove="${g.culprit}">remove</button></div>`);
  }
  $('#diagList').innerHTML = diag.join('');
  if (sketch.entities.size) {
    const st = structure(sketch);
    const parts = [`structure: ${st.blocks.length} rigid block${st.blocks.length === 1 ? '' : 's'}, largest ${st.largestBlock} eq · structural DOF ${st.structuralDof}`];
    if (st.overdetermined.owners.length) parts.push(`structurally over-determined: ${st.overdetermined.owners.filter((id) => sketch.constraints.has(id)).join(' ')}`);
    else if (st.structuralDof !== a.dof && a.status !== 'conflicting') parts.push(`geometric redundancy: numeric DOF ${a.dof} vs structural ${st.structuralDof}`);
    $('#structInfo').textContent = parts.join('\n');
  } else $('#structInfo').textContent = '';
  renderVars();
  renderLocusControls();

  // selection
  const sel = [...selection];
  const info = [];
  for (const id of sel.slice(0, 6)) {
    if (sketch.entities.has(id)) {
      const e = sketch.entity(id);
      let detail = '';
      if (e.type === 'point') detail = sketch.point(id).map(fmt).join(', ');
      else if (e.type === 'line') { const [a1, b1] = [sketch.point(e.a), sketch.point(e.b)]; detail = `len ${fmt(Math.hypot(b1[0] - a1[0], b1[1] - a1[1]))}`; }
      else detail = `r ${fmt(sketch.radius(id))}`;
      const st = analysis.entityStatus.get(id) === 'fully' ? '✓' : '·';
      info.push(`<div class="row"><span><b>${e.type}</b> ${id} ${st}</span><span>${detail}</span></div>`);
    } else if (sketch.constraints.has(id)) {
      const c = sketch.constraints.get(id);
      info.push(`<div class="row"><span><b>${CONSTRAINTS[c.kind].label}</b> ${id}</span><span>${c.value != null ? fmt(c.value) : ''}</span></div>`);
    }
  }
  if (sel.length > 6) info.push(`<div>…and ${sel.length - 6} more</div>`);
  $('#selInfo').innerHTML = info.join('') || 'Nothing selected';

  // constraint list
  const { conflict, redundant } = statusSets();
  const cs = [...sketch.constraints.values()];
  $('#consCount').textContent = cs.length || '';
  $('#consList').innerHTML = cs.length
    ? cs.map((c) => {
      const def = CONSTRAINTS[c.kind];
      const st = (conflict.has(c.id) ? ' conflict' : redundant.has(c.id) ? ' redundant' : '') + (selection.has(c.id) ? ' sel' : '');
      const val = def.value ? `<span class="val${c.expr != null ? ' expr' : ''}" title="${c.expr != null ? esc('= ' + c.expr) : ''}">${c.expr != null ? esc(c.expr) + ' = ' : ''}${fmt(c.value)}${c.kind === 'angle' ? '°' : ''}</span>` : '<span></span>';
      return `<li class="${st}" data-cid="${c.id}"><span class="sym">${SYM[c.kind]}</span><span class="name">${def.label} <small>${c.id} · ${c.refs.join(' ')}</small></span>${val}<button class="del" data-del="${c.id}" title="Delete">×</button></li>`;
    }).join('')
    : '<li class="none">No constraints yet. Select geometry and pick one on the left.</li>';

  // button enablement
  for (const b of CBUTTONS) {
    const el = document.querySelector(`[data-cbtn="${b.k}"]`);
    if (el) el.disabled = !plan(b.k, sel);
  }
  $('[data-act="undo"]').disabled = !undoStack.length;
  $('[data-act="redo"]').disabled = !redoStack.length;
  updateHint();
}

// --------------------------------------------------------------- variables
function renderVars() {
  const values = variableValues();
  $('#varCount').textContent = sketch.variables.size || '';
  $('#varList').innerHTML = [...sketch.variables].map(([name, src]) => {
    const v = values?.get(name);
    return `<li data-var="${esc(name)}"><b>${esc(name)}</b><input value="${esc(src)}" data-varexpr="${esc(name)}" aria-label="expression for ${esc(name)}"><span class="vval">${v != null ? '= ' + fmt(v) : ''}</span><button class="del" data-vardel="${esc(name)}" title="Delete variable">×</button></li>`;
  }).join('');
}
function variableValues() {
  const r = applyExpressions(sketch.clone());
  return r.ok ? r.values : null;
}

$('#varForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = $('#varName').value.trim(), expr = $('#varExpr').value.trim();
  if (!VAR_NAME.test(name)) return toast('Variable names start with a letter or _ and contain only letters, digits and _', 'warn');
  if (sketch.variables.has(name)) return toast(`"${name}" already exists — edit it in the list`, 'warn');
  if (sketch.entities.has(name) || sketch.constraints.has(name)) return toast(`"${name}" is already used as a sketch id`, 'warn');
  if (!expr) return toast('Give the variable a value or expression', 'warn');
  if (commit(`Variable ${name}`, () => sketch.variables.set(name, expr))) { $('#varName').value = ''; $('#varExpr').value = ''; $('#varName').focus(); }
});
$('#varList').addEventListener('change', (ev) => {
  const inp = ev.target.closest('[data-varexpr]');
  if (!inp) return;
  const name = inp.dataset.varexpr, expr = inp.value.trim();
  if (!expr) { toast('Expression cannot be empty — use × to delete the variable', 'warn'); renderVars(); return; }
  commit(`Variable ${name}`, () => sketch.variables.set(name, expr));
});
$('#varList').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-vardel]');
  if (b) commit(`Delete ${b.dataset.vardel}`, () => sketch.variables.delete(b.dataset.vardel));
});

// ------------------------------------------------------------ locus tracer
function renderLocusControls() {
  const dSel = $('#locDriver'), pSel = $('#locPoint');
  const dims = [...sketch.constraints.values()].filter((c) => CONSTRAINTS[c.kind].value && c.expr == null);
  const prevD = dSel.value || locusPrefill?.driver;
  dSel.innerHTML = dims.length
    ? dims.map((c) => `<option value="${c.id}">${c.id} · ${CONSTRAINTS[c.kind].label} ${fmt(c.value)}${c.kind === 'angle' ? '°' : ''}</option>`).join('')
    : '<option value="">(add a dimension to drive)</option>';
  if (dims.some((c) => c.id === prevD)) dSel.value = prevD;
  const pts = [...sketch.entities.values()].filter((e) => e.type === 'point');
  const selPt = [...selection].find((id) => sketch.entities.get(id)?.type === 'point');
  const prevP = selPt ?? (pSel.value || locusPrefill?.point);
  pSel.innerHTML = pts.length ? pts.map((e) => `<option value="${e.id}">${e.id} (${sketch.point(e.id).map(fmt).join(', ')})</option>`).join('') : '<option value="">(no points)</option>';
  if (pts.some((e) => e.id === prevP)) pSel.value = prevP;
  if (dSel.value && dSel.value !== dSel.dataset.last) {
    dSel.dataset.last = dSel.value;
    fillRange(dSel.value);
  }
  $('#locTrace').disabled = !dims.length || !pts.length;
  $('#locPlay').disabled = !dims.length || !pts.length;
  $('#locPlay').textContent = anim ? '■ Stop' : '▶ Animate';
}
function fillRange(id) {
  const c = sketch.constraints.get(id);
  if (!c) return;
  if (locusPrefill && locusPrefill.driver === id) {
    $('#locFrom').value = locusPrefill.from; $('#locTo').value = locusPrefill.to; $('#locSteps').value = locusPrefill.steps;
  } else if (c.kind === 'angle') { $('#locFrom').value = 0; $('#locTo').value = 360; }
  else { $('#locFrom').value = fmt(c.value * 0.5); $('#locTo').value = fmt(c.value * 1.5); }
}
$('#locDriver').addEventListener('change', () => { $('#locDriver').dataset.last = $('#locDriver').value; fillRange($('#locDriver').value); });

function runTrace() {
  stopAnim();
  const opts = { driver: $('#locDriver').value, point: $('#locPoint').value, from: Number($('#locFrom').value), to: Number($('#locTo').value), steps: Number($('#locSteps').value) };
  if ([opts.from, opts.to, opts.steps].some((v) => !Number.isFinite(v)) || $('#locFrom').value === '' || $('#locTo').value === '') { toast('Locus: from, to and steps must be numbers', 'warn'); return null; }
  try {
    const t0 = performance.now();
    trace = traceLocus(sketch, opts);
    const ms = performance.now() - t0;
    const lines = [`${trace.samples.filter((q) => q.ok).length}/${trace.samples.length} positions reachable · ${ms.toFixed(0)} ms`,
      `path length ${fmt(trace.pathLength)}${trace.closed ? ' · closed curve' : ` · ${trace.segments.length} segment(s)`}`];
    const warn = [];
    for (const d of trace.dead) warn.push(`dead range ${fmt(d.from)} … ${fmt(d.to)}`);
    for (const j of trace.jumps) warn.push(`branch jump at ${fmt(j.value)}`);
    $('#locInfo').innerHTML = esc(lines.join('\n')) + (warn.length ? `\n<span class="warn">${esc(warn.join('\n'))}</span>` : '');
    render();
    return trace;
  } catch (err) {
    trace = null;
    $('#locInfo').textContent = '';
    toast(`Locus: ${err.message}`, 'error');
    render();
    return null;
  }
}
function stopAnim() {
  if (!anim) return;
  cancelAnimationFrame(anim.raf);
  sketch.params = anim.saved;
  const dc = sketch.constraints.get(anim.driver);
  if (dc) dc.value = anim.savedValue;
  anim = null;
  analysis = analyze(sketch);
  render();
  renderLocusControls();
}
function playAnim() {
  if (anim) { stopAnim(); return; }
  if (!trace && !runTrace()) return;
  const frames = trace.frames;
  const order = frames.map((f, i) => i).filter((i) => frames[i]);
  if (order.length < 2) return toast('Nothing to animate: fewer than two reachable positions', 'warn');
  const dc = sketch.constraints.get(trace.driver);
  anim = { saved: sketch.params.slice(), driver: trace.driver, savedValue: dc?.value, index: null, raf: 0, t0: performance.now() };
  const period = Math.min(6000, Math.max(2000, order.length * 25));
  const tick = (now) => {
    if (!anim) return;
    const k = Math.floor(((now - anim.t0) % period) / period * order.length);
    anim.index = order[k];
    sketch.params = frames[order[k]].slice();
    if (dc) dc.value = trace.samples[order[k]].value; // keep the driving dimension's label in step
    render();
    anim.raf = requestAnimationFrame(tick);
  };
  anim.raf = requestAnimationFrame(tick);
  renderLocusControls();
}
$('#locTrace').addEventListener('click', () => { runTrace(); svg.focus(); });
$('#locPlay').addEventListener('click', () => { playAnim(); svg.focus(); });
$('#locClear').addEventListener('click', () => { stopAnim(); trace = null; $('#locInfo').textContent = ''; render(); svg.focus(); });

// ------------------------------------------------------- dimension editing
function startEdit(id) {
  const c = sketch.constraints.get(id);
  if (!c || !CONSTRAINTS[c.kind].value) return;
  const box = labelBoxes.get(id);
  if (!box) return;
  editing = id;
  const inp = $('#dimEdit');
  inp.hidden = false;
  inp.classList.remove('bad');
  inp.style.left = `${box.x}px`;
  inp.style.top = `${box.y}px`;
  inp.value = c.expr ?? fmt(c.value);
  inp.title = 'Number, or an expression such as w/2 or k7*1.5 · Enter to apply, Esc to cancel';
  render();
  inp.focus();
  inp.select();
}
function finishEdit(apply) {
  const inp = $('#dimEdit');
  const id = editing;
  if (!id) return;
  const text = inp.value.trim();
  if (apply) {
    const c = sketch.constraints.get(id);
    if (!text) { inp.classList.add('bad'); return; }
    const isNum = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(text);
    const ok = commit(`Set ${CONSTRAINTS[c.kind].label}`, () => {
      const cc = sketch.constraints.get(id);
      if (isNum) { delete cc.expr; sketch.setValue(id, Number(text)); } else cc.expr = text;
    }, { target: id });
    if (!ok) { inp.classList.add('bad'); inp.focus(); return; }
  }
  editing = null;
  inp.hidden = true;
  svg.focus();
  render();
}

// ----------------------------------------------------------------- input
function updateMouse(ev) {
  const r = svg.getBoundingClientRect();
  mouse.sx = ev.clientX - r.left;
  mouse.sy = ev.clientY - r.top;
  [mouse.x, mouse.y] = W(mouse.sx, mouse.sy);
  $('#coords').textContent = `${fmt(mouse.x)}, ${fmt(mouse.y)}`;
}

svg.addEventListener('contextmenu', (ev) => ev.preventDefault());

svg.addEventListener('pointerdown', (ev) => {
  if (anim && ev.button === 0) stopAnim();
  if (editing) finishEdit(true);
  updateMouse(ev);
  svg.focus();
  svg.setPointerCapture(ev.pointerId);
  if (ev.button === 1 || (ev.button === 0 && spaceDown) || ev.button === 2) {
    pointer = { mode: 'pan', sx0: mouse.sx, sy0: mouse.sy, cx: view.cx, cy: view.cy, button: ev.button, moved: false };
    return;
  }
  if (ev.button !== 0) return;
  if (tool !== 'select') { drawClick(mouse.sx, mouse.sy); return; }
  const hit = pick(mouse.sx, mouse.sy);
  if (!hit) {
    pointer = { mode: 'box', sx0: mouse.sx, sy0: mouse.sy, additive: ev.shiftKey };
    return;
  }
  if (ev.shiftKey) {
    if (selection.has(hit)) selection.delete(hit); else selection.add(hit);
  } else if (!selection.has(hit)) {
    selection = new Set([hit]);
  }
  pointer = { mode: 'drag', id: hit, x0: mouse.x, y0: mouse.y, sx0: mouse.sx, sy0: mouse.sy, moved: false, before: snapshot(), start: sketch.params.slice(), shift: ev.shiftKey };
  refresh();
});

svg.addEventListener('pointermove', (ev) => {
  updateMouse(ev);
  mouse.inside = true;
  if (pointer?.mode === 'pan') {
    const dx = mouse.sx - pointer.sx0, dy = mouse.sy - pointer.sy0;
    if (Math.hypot(dx, dy) > 3) pointer.moved = true;
    view.cx = pointer.cx - dx / view.scale;
    view.cy = pointer.cy + dy / view.scale;
    svg.classList.add('panning');
    render();
    return;
  }
  if (pointer?.mode === 'box') { renderOverlay(); return; }
  if (pointer?.mode === 'drag') {
    if (!pointer.moved && Math.hypot(mouse.sx - pointer.sx0, mouse.sy - pointer.sy0) < 3) return;
    pointer.moved = true;
    dragTo(pointer, mouse.x, mouse.y);
    return;
  }
  if (tool !== 'select') {
    snapState = snapAt(mouse.sx, mouse.sy);
    renderOverlay();
    return;
  }
  const h = pick(mouse.sx, mouse.sy);
  if (h !== hoverId) { hoverId = h; render(); }
});

svg.addEventListener('pointerleave', () => { mouse.inside = false; if (hoverId) { hoverId = null; render(); } renderOverlay(); });

svg.addEventListener('pointerup', (ev) => {
  updateMouse(ev);
  const p = pointer;
  pointer = null;
  svg.classList.remove('panning');
  if (!p) return;
  if (p.mode === 'pan') {
    if (p.button === 2 && !p.moved) { // right-click: finish / cancel
      if (pending) { pending = null; updateHint(); render(); } else if (tool !== 'select') setTool('select');
    }
    return;
  }
  if (p.mode === 'box') {
    const [x0, y0] = W(Math.min(p.sx0, mouse.sx), Math.max(p.sy0, mouse.sy));
    const [x1, y1] = W(Math.max(p.sx0, mouse.sx), Math.min(p.sy0, mouse.sy));
    const inside = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const tiny = Math.hypot(mouse.sx - p.sx0, mouse.sy - p.sy0) < 3;
    const next = p.additive ? new Set(selection) : new Set();
    if (!tiny) {
      for (const e of sketch.entities.values()) {
        let ptsIn;
        if (e.type === 'point') ptsIn = inside(sketch.point(e.id));
        else if (e.type === 'line') ptsIn = inside(sketch.point(e.a)) && inside(sketch.point(e.b));
        else { const [cx, cy] = sketch.point(e.c); const r = sketch.radius(e.id); ptsIn = inside([cx - r, cy - r]) && inside([cx + r, cy + r]); }
        if (ptsIn) next.add(e.id);
      }
    }
    selection = next;
    refresh();
    return;
  }
  if (p.mode === 'drag') {
    if (p.moved) {
      if (snapshot() !== p.before) { undoStack.push(p.before); redoStack = []; if (!sketch.constraints.has(p.id)) invalidateTrace(); }
      refresh();
    } else if (!p.shift && selection.size > 1 && selection.has(p.id)) {
      selection = new Set([p.id]);
      refresh();
    }
  }
});

svg.addEventListener('dblclick', (ev) => {
  updateMouse(ev);
  const hit = pick(mouse.sx, mouse.sy);
  if (hit && sketch.constraints.has(hit) && CONSTRAINTS[sketch.constraints.get(hit).kind].value) startEdit(hit);
});

svg.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  updateMouse(ev);
  const before = W(mouse.sx, mouse.sy);
  const f = Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0018));
  view.scale = Math.min(400, Math.max(0.02, view.scale * f));
  const after = W(mouse.sx, mouse.sy);
  view.cx += before[0] - after[0];
  view.cy += before[1] - after[1];
  if (editing) finishEdit(false);
  render();
}, { passive: false });

// Live drag: move the grabbed thing toward the cursor and re-solve.
function dragTo(p, wx, wy) {
  const dx = wx - p.x0, dy = wy - p.y0;
  const c = sketch.constraints.get(p.id);
  if (c) {
    if (CONSTRAINTS[c.kind].value) { moveLabel(c, wx, wy); render(); }
    return;
  }
  const e = sketch.entities.get(p.id);
  if (!e) return;
  const targets = new Map();
  const movePoint = (pid) => { const q = sketch.entity(pid); targets.set(q.x, p.start[q.x] + dx); targets.set(q.y, p.start[q.y] + dy); };
  if (e.type === 'point') movePoint(e.id);
  else if (e.type === 'line') { movePoint(e.a); movePoint(e.b); }
  else if (e.type === 'circle') {
    const [cx, cy] = sketch.point(e.c);
    targets.set(e.r, Math.max(px(2), Math.hypot(wx - cx, wy - cy)));
  } else if (e.type === 'arc') { movePoint(e.c); movePoint(e.s); movePoint(e.e); }
  const rep = drag(sketch, targets);
  lastSolve = rep;
  analysis = analyze(sketch);
  render();
  renderPanel();
}

window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) {
    if (ev.target.id === 'dimEdit') {
      if (ev.key === 'Enter') { ev.preventDefault(); finishEdit(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finishEdit(false); }
    }
    return;
  }
  const mod = ev.ctrlKey || ev.metaKey;
  const key = ev.key.toLowerCase();
  if (pointer && (key === 'z' || key === 'y') && mod) { ev.preventDefault(); return; } // not mid-gesture
  if (mod && key === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if (mod && key === 'y') { ev.preventDefault(); redo(); return; }
  if (mod && key === 's') { ev.preventDefault(); action('save'); return; }
  if (mod && key === 'o') { ev.preventDefault(); action('open'); return; }
  if (mod && key === 'a') { ev.preventDefault(); selection = new Set(sketch.entities.keys()); refresh(); return; }
  if (mod) return;
  if (ev.key === ' ') { spaceDown = true; ev.preventDefault(); return; }
  if (ev.key === '?') { toggleHelp(); return; }
  if (ev.key === 'Escape' && !$('#help').hidden) { toggleHelp(false); return; }
  if (ev.key === 'Escape') {
    if (pending) pending = null;
    else if (tool !== 'select') setTool('select');
    else selection = new Set();
    refresh();
    return;
  }
  if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelection(); return; }
  if (ev.key === 'Enter' && selection.size === 1) { const id = [...selection][0]; if (sketch.constraints.has(id)) startEdit(id); return; }
  if (key === '0') { fitView(); return; }
  const tools = { s: 'select', p: 'point', l: 'line', r: 'rect', c: 'circle', a: 'arc' };
  if (tools[key]) { setTool(tools[key]); return; }
  const b = CBUTTONS.find((x) => x.key === key);
  if (b) applyButton(b.k);
});
window.addEventListener('keyup', (ev) => { if (ev.key === ' ') spaceDown = false; });
window.addEventListener('resize', () => render());

// ------------------------------------------------------------- top bar
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadSketch(s, msg, prefill = null) {
  invalidateTrace();
  trace = null;
  $('#locInfo').textContent = '';
  locusPrefill = prefill;
  $('#locDriver').dataset.last = '';
  $('#locDriver').value = '';
  if (prefill) $('#locusCard').open = true;
  undoStack.push(snapshot());
  redoStack = [];
  sketch = s;
  selection = new Set();
  pending = null;
  const rep = solve(sketch);
  lastSolve = rep;
  refresh();
  fitView();
  if (!rep.ok) toast(`${msg} — but it does not solve cleanly: ${rep.error ?? 'conflicting constraints'}`, 'warn');
  else toast(msg, 'ok');
}

function action(act) {
  stopAnim();
  switch (act) {
    case 'new':
      if (!sketch.entities.size) return;
      loadSketch(new Sketch(), 'New sketch (Ctrl+Z restores the old one)');
      break;
    case 'open': $('#fileInput').click(); break;
    case 'save': download('sketch.locus.json', JSON.stringify(sketch.toJSON(), null, 2), 'application/json'); toast('Saved sketch.locus.json', 'ok'); break;
    case 'svg':
      if (!sketch.entities.size) return toast('Nothing to export yet', 'warn');
      download('sketch.svg', toSVG(sketch, { trace: tracePts() }), 'image/svg+xml'); toast('Exported sketch.svg', 'ok'); break;
    case 'dxf':
      if (!sketch.entities.size) return toast('Nothing to export yet', 'warn');
      download('sketch.dxf', toDXF(sketch, { trace: tracePts() }), 'application/dxf'); toast('Exported sketch.dxf', 'ok'); break;
    case 'undo': if (!pointer) undo(); break;
    case 'redo': if (!pointer) redo(); break;
    case 'fit': fitView(); break;
    case 'help': toggleHelp(); break;
  }
}

function tracePts() { return trace ? trace.samples.filter((q) => q.ok).map((q) => [q.x, q.y]) : []; }

function fitView() {
  const b = bounds(sketch);
  const { w, h } = size();
  const bw = Math.max(b.x1 - b.x0, 1), bh = Math.max(b.y1 - b.y0, 1);
  view.cx = (b.x0 + b.x1) / 2;
  view.cy = (b.y0 + b.y1) / 2;
  const mx = Math.min(180, w * 0.3), my = Math.min(150, h * 0.3);
  view.scale = Math.max(0.05, Math.min(60, Math.min((w - mx) / bw, (h - my) / bh)));
  render();
}

$('#fileInput').addEventListener('change', async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  try {
    const s = Sketch.fromJSON(await f.text());
    loadSketch(s, `Opened ${f.name}`);
  } catch (err) {
    toast(`Could not open ${f.name}: ${err.message}`, 'error');
  }
});

document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => { action(b.dataset.act); if (b.dataset.act !== 'open') svg.focus(); }));
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => { setTool(b.dataset.tool); svg.focus(); }));

const exSel = $('#examples');
for (const [k, ex] of Object.entries(EXAMPLES)) exSel.insertAdjacentHTML('beforeend', `<option value="${k}">${esc(ex.title)}</option>`);
exSel.addEventListener('change', () => {
  const k = exSel.value;
  exSel.value = '';
  if (!k) return;
  try { loadSketch(loadExample(k), `Loaded “${EXAMPLES[k].title}”`, EXAMPLES[k].locus ?? null); } catch (err) { toast(err.message, 'error'); }
  svg.focus();
});

$('#cbuttons').innerHTML = CBUTTONS.map((b) => `<button data-cbtn="${b.k}" title="${b.label}${b.key ? ` (${b.key.toUpperCase()})` : ''} — ${HELP[b.k]}"><i>${b.sym}</i><span>${b.label}</span>${b.key ? `<kbd>${b.key.toUpperCase()}</kbd>` : '<span></span>'}</button>`).join('');
$('#cbuttons').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-cbtn]');
  if (b && !b.disabled) { applyButton(b.dataset.cbtn); if (!editing) svg.focus(); }
});

$('#consList').addEventListener('click', (ev) => {
  const del = ev.target.closest('[data-del]');
  if (del) { commit('Delete constraint', () => sketch.remove(del.dataset.del), { allowFail: true }); selection.delete(del.dataset.del); refresh(); return; }
  const li = ev.target.closest('[data-cid]');
  if (!li) return;
  const id = li.dataset.cid;
  // the first click re-renders the list, so a native dblclick never reaches
  // the same element: detect the double click ourselves
  const now = performance.now();
  const dbl = listClick.id === id && now - listClick.t < 450;
  listClick = { id, t: now };
  selection = ev.shiftKey ? new Set([...selection, id]) : new Set([id]);
  refresh();
  if (dbl && !ev.shiftKey) startEdit(id);
});
let listClick = { id: null, t: 0 };
$('#consList').addEventListener('mouseover', (ev) => {
  const li = ev.target.closest('[data-cid]');
  const c = li && sketch.constraints.get(li.dataset.cid);
  const next = new Set(c ? [c.id, ...c.refs] : []);
  if ([...next].join() !== [...hoverIds].join()) { hoverIds = next; render(); }
});
$('#consList').addEventListener('mouseleave', () => { hoverIds = new Set(); render(); });
$('#diagList').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-remove]');
  if (b) { commit('Remove constraint', () => sketch.remove(b.dataset.remove), { allowFail: true }); }
});
$('#dimEdit').addEventListener('blur', () => { if (editing) finishEdit(true); });

// ------------------------------------------------------------------ help
function toggleHelp(force) {
  const h = $('#help');
  h.hidden = force != null ? !force : !h.hidden;
  if (!h.hidden) h.querySelector('button').focus(); else svg.focus();
}
$('#helpCols').innerHTML = [
  ['Draw', [['S / Esc', 'select & drag'], ['P', 'point'], ['L', 'line (polyline; Esc ends)'], ['R', 'rectangle'], ['C', 'circle'], ['A', 'arc: centre, start, end']]],
  ['Constrain (on selection)', CBUTTONS.filter((b) => b.key).map((b) => [b.key.toUpperCase(), b.label])],
  ['Edit & view', [['Delete', 'remove selection'], ['Enter / dbl-click', 'edit a dimension (number or expression)'], ['Ctrl+Z / Ctrl+Shift+Z', 'undo / redo'], ['Ctrl+A', 'select all'], ['Ctrl+S / Ctrl+O', 'save / open'], ['wheel', 'zoom'], ['right / middle drag, Space+drag', 'pan'], ['0', 'fit view'], ['?', 'this help']]],
].map(([title, rows]) => `<div><h4>${title}</h4><dl>${rows.map(([k, v]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`).join('');
$('#help').addEventListener('click', (ev) => { if (ev.target.id === 'help' || ev.target.closest('[data-close]')) toggleHelp(false); });

// test / console hook
window.locus = {
  get sketch() { return sketch; },
  get analysis() { return analysis; },
  get view() { return view; },
  get selection() { return [...selection]; },
  toScreen: (x, y) => { const r = svg.getBoundingClientRect(); const [sx, sy] = S(x, y); return [sx + r.left, sy + r.top]; },
  load: (name) => loadSketch(loadExample(name), `Loaded ${name}`, EXAMPLES[name].locus ?? null),
  get trace() { return trace; },
};

setTool('select');
refresh();
