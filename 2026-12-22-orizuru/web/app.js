import { LIBRARY } from '../src/library.js';
import { buildPattern, toSegments, withAssignment, eraseEdges, PatternError } from '../src/pattern.js';
import { analyze } from '../src/analyze.js';
import { stateAt, OverlayError } from '../src/layers.js';
import { explain, repair } from '../src/blame.js';
import { load, writeFold, writeCp } from '../src/io.js';
import { foldAll, orderOf } from '../src/handfold.js';
import { signedArea, lineSide, distToSegment } from '../src/geom.js';
import { THEME, renderPattern, renderFolded, patternFrame, foldedFrame, maxDepth } from '../src/render.js';
import { FoldSim, layerHeights, cellPieces } from '../src/sim.js';
import { PaperView } from './gl.js';

const $ = (id) => document.getElementById(id);
const SIZE = 640;
const PAPERS = { Persimmon: '#e2583e', Indigo: '#3b4f9a', Marigold: '#efb02e', Plum: '#8d3f72', Snow: '#dfe6ea' };
const theme = { ...THEME, front: PAPERS.Persimmon, back: '#f7f4ea', paper: '#fbfaf5', xray: '#ffffff', xrayInk: '#0d2a23' };

const S = {
  doc: null, // { cp, hand, turn, title }
  past: [], future: [],
  result: null, index: 0n, state: null, culprits: [],
  tool: 'flip', ink: 'U', view: 'front', folding: false, peel: 0,
  sim: null, gl: null, playing: false,
};

// ---------- documents and history

function open(doc) { S.past = []; S.future = []; S.doc = doc; settle(); }
function change(doc) { S.past.push(S.doc); if (S.past.length > 200) S.past.shift(); S.future = []; S.doc = { ...S.doc, hand: null, folded: null, ...doc }; settle(); }

function settle() {
  const { cp, hand } = S.doc;
  S.culprits = []; S.index = hand ? -1n : 0n; S.peel = 0; S.sim = null; S.playing = false;
  S.result = analyze(cp, { timeMs: 700, keep: 2000, ...(S.doc.folded && { folded: S.doc.folded }) });
  // A folding made by hand is proof enough, even if the search ran out of time.
  if (hand && !S.result.foldable) S.result = { ...S.result, verdict: 'flat', foldable: true, summary: 'Folds flat, as you just did. The search for other ways ran out of time.' };
  pickState();
  if (!S.state) S.folding = false;
  if (S.view === '3d' && !S.state) S.view = 'front';
  draw();
}

// index -1 is the exact folding made by hand; 0.. are the solver's.
function pickState() {
  const { cp, hand } = S.doc, r = S.result;
  S.state = S.index < 0n ? hand.state : r.sol?.status === 'sat' ? stateAt(cp, r.folded, r.sol, S.index) : null;
}
const overlay = () => (S.index < 0n ? S.doc.hand.overlay : S.result.sol.overlay);

let toastTimer = 0;
function toast(msg) { $('toast').textContent = msg; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000); }
function guard(fn) { try { $('toast').hidden = true; return fn(); } catch (e) { if (!(e instanceof PatternError || e instanceof OverlayError)) console.error(e); toast(e.message); return undefined; } }

// ---------- drawing the page

const press = (group, key, value) => { for (const b of $(group).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset[key] === value)); };

function draw() { drawVerdict(); drawPattern(); drawFolded(); }

function drawVerdict() {
  const { result: r, doc } = S;
  const s = $('summary');
  s.textContent = r.summary;
  s.className = r.foldable ? 'flat' : r.verdict === 'unknown' ? 'unknown' : 'no';
  const n = doc.cp.assign.filter((a) => a !== 'B').length;
  const facts = [`${doc.cp.faces.length} panel${doc.cp.faces.length === 1 ? '' : 's'}, ${n} crease${n === 1 ? '' : 's'}`];
  const w = doc.cp.issues.find((i) => i.level === 'warning');
  if (w) facts.push(w.message);
  $('detail').textContent = facts.join('. ') + (w ? '' : '.');
  $('fixes').hidden = !(r.verdict === 'layers' || (r.verdict === 'local' && r.local.failures.some((f) => f.rule === 'maekawa' || f.rule === 'order')));
  $('undo').disabled = !S.past.length; $('redo').disabled = !S.future.length;
  $('clear').disabled = !doc.cp.assign.some((a) => a === 'M' || a === 'V');
}

function drawPattern() {
  const { cp } = S.doc;
  const body = renderPattern(cp, { size: SIZE, theme, bare: true, assign: S.state?.assign ?? cp.assign, failures: S.result.local.failures, highlight: S.culprits });
  const f = patternFrame(cp, SIZE);
  const hits = S.tool === 'draw' ? '' : cp.E.map(([a, b], e) => {
    if (cp.assign[e] === 'B') return '';
    const [p, q] = [f.to(cp.V[a]), f.to(cp.V[b])];
    return `<line class="hit" data-hit="${e}" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
  }).join('');
  $('cpStage').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="Crease pattern"><g class="sheet">${body}</g>${hits}<g id="cpLive"></g></svg>`;
  $('cpStage').style.cursor = S.tool === 'draw' ? 'crosshair' : '';
  press('tools', 'tool', S.tool); press('ink', 'ink', S.ink); $('ink').hidden = S.tool !== 'draw'; $('clear').hidden = S.tool === 'draw';
  $('cpHint').textContent = {
    flip: 'Click a crease to cycle mountain, valley, auto. Auto creases are drawn as the solver chose them.',
    draw: 'Drag to add a crease. It snaps to corners, crossings, edges and 22.5° angles.',
    erase: 'Click a crease to remove it.',
  }[S.tool];
}

function drawFolded() {
  const three = S.view === '3d', ok = !!S.state;
  $('gl').hidden = !three; $('foldStage').hidden = three;
  $('simBar').hidden = !three; $('flatBar').hidden = three || !ok;
  press('views', 'view', S.view);
  for (const b of $('views').children) b.disabled = !ok;
  $('handfold').disabled = !ok || three; $('turn').disabled = !ok || three;
  $('handfold').setAttribute('aria-pressed', String(S.folding));
  $('foldHint').textContent = !ok ? '' : three ? 'Drag to orbit, scroll or pinch to zoom.'
    : S.folding ? 'Drag a line across the model. The smaller side folds toward you, through every layer.' : S.view === 'xray' ? 'Brighter means more layers. Hover to count them.' : '';
  if (three) { startSim(); return; }
  if (!ok) {
    $('foldStage').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}"><text x="${SIZE / 2}" y="${SIZE / 2}" text-anchor="middle" fill="currentColor" font-size="20">${S.result.verdict === 'unknown' ? 'Undecided' : 'No flat fold to show'}</text></svg>`;
    return;
  }
  const deep = maxDepth(S.state);
  S.peel = Math.min(S.peel, deep - 1);
  const body = renderFolded(S.result.folded, overlay(), S.state, { size: SIZE, theme, view: S.view, peel: S.view === 'xray' ? 0 : S.peel, turn: S.doc.turn, bare: true });
  $('foldStage').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="Folded model"><g class="model">${body}</g><g id="foldLive"></g></svg>`;
  $('foldStage').style.cursor = S.folding ? 'crosshair' : '';
  $('peel').max = deep - 1; $('peel').value = S.peel; $('peel').disabled = S.view === 'xray' || deep < 2;
  $('peelOut').textContent = `${S.peel} of ${deep}`;
  const total = S.result.sol?.browsable ?? 0n;
  $('which').textContent = S.index < 0n ? 'As you folded it' : `Folding ${(S.index + 1n).toLocaleString('en-US')} of ${S.result.sol.count.toLocaleString('en-US')}${S.result.sol.exact ? '' : '+'}`;
  $('prev').disabled = S.index <= (S.doc.hand ? -1n : 0n); $('next').disabled = S.index + 1n >= total;
}

// ---------- 3-D

function startSim() {
  if (!S.gl) {
    try { S.gl = new PaperView($('gl')); } catch (e) { S.view = 'front'; toast(e.message); drawFolded(); return; }
  }
  if (S.sim) return;
  S.sim = new FoldSim(S.doc.cp, S.state.assign, Math.max(0, S.result.folded.T.findIndex((T) => T[0] === 1 && T[3] === 1)));
  const heights = layerHeights(S.state, S.doc.cp.faces.length);
  S.layers = { thick: Math.min(0.07, 0.004 * maxDepth(S.state)), heights, pieces: heights ? null : cellPieces(S.doc.cp, S.result.folded, overlay(), S.state, S.sim) };
  S.gl.yaw = (S.doc.turn * Math.PI) / 180 - 0.35; S.gl.pitch = 1.1; S.gl.zoom = 1; S.gl.fit = 0;
  setAmount(0); setPlaying(true);
  requestAnimationFrame(tick);
}

function setAmount(x) { S.sim.target = x; $('amount').value = Math.round(x * 100); $('amountOut').textContent = `${Math.round(x * 100)}%`; }
function setPlaying(on) { S.playing = on; if (on) S.dir = S.sim.target >= 1 ? -1 : 1; $('play').textContent = on ? 'Pause' : 'Play'; }

function tick() {
  const sim = S.sim;
  if (S.view !== '3d' || !sim) return;
  if (S.playing) {
    const x = Math.max(0, Math.min(1, sim.target + S.dir * 0.004));
    setAmount(x);
    if (x === 0 || x === 1) setPlaying(false);
  }
  const end = performance.now() + 9;
  for (let i = 0; i < 4 && performance.now() < end; i++) sim.step();
  S.gl.draw(sim, S.doc.cp, theme, S.layers);
  requestAnimationFrame(tick);
}

// ---------- pointer tools

function svgPoint(stage, e) {
  const svg = stage.querySelector('svg'), m = svg.getScreenCTM();
  return { q: [(e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d], px: 1 / m.a };
}

// Snap in SVG space: vertices, then the nearest line, else free; free ends
// also snap to multiples of 22.5 degrees from the start point.
function snap(q, pts, lines, reach, from) {
  let best = null, d = reach;
  for (const p of pts) { const k = Math.hypot(p[0] - q[0], p[1] - q[1]); if (k < d) { d = k; best = p; } }
  if (best) return best;
  let z = q;
  if (from) {
    const l = Math.hypot(q[0] - from[0], q[1] - from[1]), u = Math.PI / 8;
    const a = Math.round(Math.atan2(q[1] - from[1], q[0] - from[0]) / u) * u;
    const s = [from[0] + l * Math.cos(a), from[1] + l * Math.sin(a)];
    if (Math.hypot(s[0] - q[0], s[1] - q[1]) < reach * 0.8) z = s;
  }
  for (const [a, b] of lines) {
    if (distToSegment(z, a, b) >= reach * 0.8) continue;
    if (from && z !== q) { // keep the snapped angle: slide along it to the line
      const dx = z[0] - from[0], dy = z[1] - from[1], ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-6 * Math.hypot(dx, dy) * Math.hypot(ex, ey)) continue;
      const t = ((a[0] - from[0]) * ey - (a[1] - from[1]) * ex) / den;
      const c = [from[0] + t * dx, from[1] + t * dy];
      if (distToSegment(c, a, b) < 1e-6 && Math.hypot(c[0] - z[0], c[1] - z[1]) < reach * 2) return c;
      continue;
    }
    const n = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / n));
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
  return z;
}

function dragLine(stage, live, enabled, targets, commit, preview) {
  let from = null;
  const at = (e) => {
    const { q, px } = svgPoint(stage, e), { pts, lines } = targets();
    return snap(q, pts, lines, 14 * px, from);
  };
  const show = (p) => {
    const g = $(live);
    if (g) g.innerHTML = `${from ? preview(from, p) : ''}<circle cx="${p[0]}" cy="${p[1]}" r="6" fill="none" stroke="#f2b632" stroke-width="3"/>`;
  };
  stage.addEventListener('pointerdown', (e) => { if (!enabled() || !e.isPrimary || e.button) return; from = null; from = at(e); stage.setPointerCapture(e.pointerId); show(from); });
  stage.addEventListener('pointermove', (e) => { if (enabled() && e.isPrimary) show(at(e)); });
  stage.addEventListener('pointerup', (e) => {
    if (!from || !e.isPrimary) return;
    const a = from, b = at(e);
    from = null; if ($(live)) $(live).innerHTML = '';
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 8) guard(() => commit(a, b));
  });
  stage.addEventListener('pointercancel', () => { from = null; if ($(live)) $(live).innerHTML = ''; });
  stage.addEventListener('pointerleave', () => { if (!from && $(live)) $(live).innerHTML = ''; });
}

const seg = (a, b, extra) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#f2b632" stroke-width="3" ${extra}/>`;

dragLine($('cpStage'), 'cpLive', () => S.tool === 'draw', () => {
  const { cp } = S.doc, f = patternFrame(cp, SIZE), pts = cp.V.map(f.to);
  const lines = cp.E.map(([a, b]) => [pts[a], pts[b]]);
  // Midpoints of boundary runs make halving the sheet easy.
  const mids = lines.map(([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  return { pts: [...pts, ...mids], lines };
}, (a, b) => {
  const { cp } = S.doc, f = patternFrame(cp, SIZE);
  const next = buildPattern([...toSegments(cp), { p: f.from(a), q: f.from(b), a: S.ink, over: true }], { eps: cp.size * 2e-5 });
  next.issues = next.issues.filter((i) => i.level !== 'warning'); // overshooting the edge with the pen is fine
  if (next.V.length === cp.V.length && next.E.length === cp.E.length && next.assign.join() === cp.assign.join()) throw new PatternError('That line is already there, or lies outside the sheet.');
  change({ cp: next });
}, (a, b) => seg(a, b, ''));

const foldFrame = () => foldedFrame(overlay(), S.view === 'back', SIZE, 32, S.doc.turn);

dragLine($('foldStage'), 'foldLive', () => S.folding && !!S.state, () => {
  const o = overlay(), f = foldFrame(), pts = o.V.map(f.to);
  return { pts, lines: o.E.map(([a, b]) => [pts[a], pts[b]]) };
}, (a, b) => {
  const f = foldFrame(), o = overlay();
  let p = f.from(a), q = f.from(b), side = 0;
  for (const c of o.cells) side += Math.abs(signedArea(c.poly)) * Math.sign(lineSide(p, q, c.at));
  if (side > 0) [p, q] = [q, p]; // foldAll moves the left side; make it the small one
  const cp = withAssignment(S.doc.cp, S.state.assign);
  const r = foldAll(cp, S.result.folded, orderOf(S.state), p, q, S.view === 'back' ? 'mountain' : 'valley');
  if (r.cp.faces.length > 400) throw new PatternError('That would make more than 400 panels; real paper gave up long ago.');
  change({ cp: r.cp, folded: r.folded, hand: { overlay: r.overlay, state: r.state } });
}, (a, b) => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [((b[0] - a[0]) / l) * 1000, ((b[1] - a[1]) / l) * 1000];
  return seg([a[0] - u[0], a[1] - u[1]], [a[0] + u[0], a[1] + u[1]], 'stroke-dasharray="9 7" opacity=".9"');
});

$('cpStage').addEventListener('click', (e) => {
  const h = e.target.dataset?.hit;
  if (h === undefined) return;
  const { cp } = S.doc, k = +h;
  guard(() => {
    if (S.tool === 'erase') { change({ cp: buildPattern(eraseEdges(cp, [k]), { eps: cp.eps }) }); return; }
    const assign = cp.assign.slice();
    assign[k] = { M: 'V', V: 'U', U: 'M', F: 'M' }[assign[k]];
    // Mountain/valley marks do not move the panels, so keep the model in place.
    change({ cp: withAssignment(cp, assign), folded: cp.assign[k] === 'F' ? null : S.result.folded });
  });
});

// ---------- controls

const each = (id, key, fn) => $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) fn(b.dataset[key]); });
each('tools', 'tool', (t) => { S.tool = t; drawPattern(); });
each('ink', 'ink', (t) => { S.ink = t; S.tool = 'draw'; drawPattern(); });
each('views', 'view', (v) => { if (v === '3d') S.folding = false; S.view = v; S.sim = null; drawFolded(); });
$('clear').onclick = () => change({ cp: withAssignment(S.doc.cp, S.doc.cp.assign.map((a) => (a === 'M' || a === 'V' ? 'U' : a))), folded: S.result.folded });
const back = () => { if (S.past.length) { S.future.push(S.doc); S.doc = S.past.pop(); settle(); } };
const forth = () => { if (S.future.length) { S.past.push(S.doc); S.doc = S.future.pop(); settle(); } };
$('undo').onclick = back; $('redo').onclick = forth;
$('handfold').onclick = () => { S.folding = !S.folding; if (S.view === 'xray') S.view = 'front'; S.peel = 0; drawFolded(); };
$('turn').onclick = () => { S.doc = { ...S.doc, turn: (S.doc.turn + 90) % 360 }; drawFolded(); };
$('prev').onclick = () => { S.index -= 1n; pickState(); S.sim = null; draw(); };
$('next').onclick = () => { S.index += 1n; pickState(); S.sim = null; draw(); };
$('peel').oninput = (e) => { S.peel = +e.target.value; drawFolded(); };
$('play').onclick = () => setPlaying(!S.playing);
$('amount').oninput = (e) => { setPlaying(false); setAmount(e.target.value / 100); };
$('blame').onclick = () => guard(() => {
  const x = explain(S.doc.cp, { timeMs: 4000 });
  S.culprits = x.edges; drawPattern(); toast(x.message);
});
$('repair').onclick = () => guard(() => {
  const x = repair(S.doc.cp, { timeMs: 4000 });
  if (x.status === 'ok') change({ cp: withAssignment(S.doc.cp, x.assign), folded: S.result.folded });
  toast(x.message);
});
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
  e.preventDefault(); (e.shiftKey ? forth : back)();
});

for (const [name, c] of Object.entries(PAPERS)) {
  const b = document.createElement('button');
  b.style.background = c; b.title = name; b.setAttribute('aria-label', `${name} paper`); b.dataset.paper = c;
  $('papers').append(b);
}
each('papers', 'paper', (c) => { theme.front = c; press('papers', 'paper', c); if (S.view !== '3d') drawFolded(); });
press('papers', 'paper', theme.front);

for (const [k, L] of Object.entries(LIBRARY)) $('library').add(new Option(L.title, k));
$('library').add(new Option('Your own', '', false, false));
$('library').options[$('library').length - 1].hidden = true;

function choose(key) {
  const L = LIBRARY[key];
  $('library').value = key;
  $('params').innerHTML = L.params.map((p, i) => `<label>${p.name} <input type="range" data-i="${i}" min="${p.min}" max="${p.max}" step="${p.step}" value="${p.value}"><output>${p.value}</output></label>`).join('');
  regenerate(key);
}
function regenerate(key) {
  const L = LIBRARY[key], v = [...$('params').querySelectorAll('input')].map((x) => +x.value);
  guard(() => open({ cp: buildPattern(L.make(...v)), hand: null, folded: null, turn: L.turn || 0, title: L.title }));
  $('detail').textContent += ` ${L.note}`;
}
$('library').onchange = (e) => choose(e.target.value);
$('params').oninput = (e) => { e.target.nextElementSibling.textContent = e.target.value; };
$('params').onchange = () => regenerate($('library').value);

function openText(text, name) {
  guard(() => {
    const { cp, title } = load(text, name);
    if (cp.faces.length > 1500) throw new PatternError(`That pattern has ${cp.faces.length} panels; the studio handles up to 1,500. The command line has no limit.`);
    open({ cp, hand: null, folded: null, turn: 0, title: title || name.replace(/\.\w+$/, '') });
    $('library').value = ''; $('params').innerHTML = '';
  });
}
$('open').onclick = () => $('file').click();
$('file').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openText(await f.text(), f.name); };
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openText(await f.text(), f.name); });

$('save').onchange = (e) => {
  const kind = e.target.value;
  e.target.value = '';
  guard(() => {
    const { cp, title } = S.doc, r = S.result;
    if (kind === 'model' && !S.state) throw new PatternError('There is no folded model to save.');
    const assign = S.state?.assign ?? cp.assign;
    const [ext, text] = {
      fold: () => ['fold', writeFold(cp, { title, folded: r.folded, state: S.state })],
      cp: () => ['cp', writeCp(cp, assign)],
      pattern: () => ['pattern.svg', renderPattern(cp, { assign, theme })],
      model: () => ['svg', renderFolded(r.folded, overlay(), S.state, { theme: { ...theme, xray: THEME.xray }, view: S.view === '3d' ? 'front' : S.view, peel: S.peel, turn: S.doc.turn })],
    }[kind]();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    a.download = `${(title || 'pattern').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'pattern'}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
};

choose('crane');
