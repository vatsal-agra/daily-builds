import { compile, analyse, repair, swapLandings, formatPattern, PatternError } from '../src/notation.js';
import { enumerate, countCyclic, transition, stateGraph, maskText, binomial } from '../src/states.js';
import { buildRoutine } from '../src/routine.js';
import { buildMotion, bodyReport } from '../src/physics.js';
import { tune } from '../src/tune.js';
import { readTrace, readClip, parseTrace, film, samePattern } from '../src/read.js';
import { scene, viewOf, frameBox, ladder, ballColour, renderFrames } from '../src/draw.js';
import { writeGIF } from '../src/gif.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const cmText = (m) => `${(m * 100).toFixed(1)} cm`;
const SAMPLES = ['3', '4', '531', '441', '51', '(4,2x)*', '[43]23', '97531', '645', '(6x,4)*', '(4x,4x)', '<3p3|3p3>'];

const app = { c: null, m: null, view: null, box: null, options: {}, offsets: {}, time: 0, playing: !matchMedia('(prefers-reduced-motion: reduce)').matches, picked: null, ladder: null, tab: 'body' };

function setPattern(text, { typed = false } = {}) {
  if (!typed) $('pattern').value = text;
  $('pattern').classList.toggle('long', text.length > 11);
  const v = $('verdict');
  let c;
  try { c = compile(text); } catch (e) {
    if (!(e instanceof PatternError)) throw e;
    $('pattern').classList.add('bad'); v.className = 'bad';
    v.replaceChildren(el('strong', { textContent: e.message }));
    const near = e.parsed ? repair(e.parsed, 5) : [];
    if (near.length) { const s = el('span', { textContent: 'These work: ' }); near.forEach((p) => s.append(chip(p), ' ')); v.append(s); }
    if (app.c) v.append(el('span', { className: 'note', textContent: `Still showing ${app.shown}.` }));
    return false;
  }
  $('pattern').classList.remove('bad'); v.className = '';
  app.c = c; app.options = {}; app.offsets = {}; app.picked = null; app.time = 0; app.shown = text.length > 24 ? 'the last one that worked' : text;
  const a = analyse(c); app.info = a;
  const bits = [`${c.period === 1 ? 'repeats every beat' : `repeats every ${c.period} beats`}`];
  bits.push(a.prime ? 'prime' : a.loops.length <= 6 ? `made of ${a.loops.join(', ')}` : `made of ${a.loops.length} shorter loops`);
  if (a.ground === false) bits.push('needs a run-up');
  v.replaceChildren(el('strong', { textContent: `${c.balls} ball${c.balls === 1 ? '' : 's'}${c.jugglers > 1 ? `, ${c.jugglers} jugglers` : ''}` }), el('span', { textContent: `${bits.join('; ')}.` }));
  try { history.replaceState(null, '', `#${encodeURIComponent(text)}`); } catch { /* a sandboxed page may refuse */ }
  rebuild(true);
  return true;
}
const chip = (p, on = () => setPattern(p)) => el('button', { type: 'button', className: 'chip', textContent: p, onclick: on });

/** Recompute the motion and everything that depends on it. */
function rebuild(newPattern = false) {
  app.m = buildMotion(app.c, app.options, app.offsets);
  app.view = viewOf(app.m); app.box = frameBox(app.m, app.view); app.trailCache = null;
  app.report = bodyReport(app.m);
  if (newPattern) { drawLadder(); $('reading').replaceChildren(); $('dots').hidden = true; $('way').textContent = ''; }
  showBodyPanel(); showStates();
}

function showBodyPanel() {
  const { m, report: r } = app; const o = m.options;
  const call = $('clash');
  if (!r.hits.length) { call.className = 'call good'; call.textContent = r.clearance === Infinity ? 'No two balls ever meet.' : `Clean. The closest two balls pass ${cmText(r.clearance)} apart.`; } else { call.className = 'call bad'; call.textContent = `${r.hits.length === 1 ? 'One pair of throws collides' : `${r.hits.length} pairs of throws collide`}, by up to ${cmText(-r.clearance)}.`; }
  $('tune').hidden = !r.hits.length;
  $('reset').disabled = !Object.keys(app.options).length && !Object.keys(app.offsets).length;
  const set = (id, v, t) => { $(`s-${id}`).value = v; $(`o-${id}`).textContent = t; };
  set('beat', o.beat, `${o.beat.toFixed(3)} s`); set('dwell', o.dwell, `${o.dwell.toFixed(2)} beats`); set('throwX', o.throwX, `${Math.round(o.throwX * 100)} cm`); set('catchX', o.catchX, `${Math.round(o.catchX * 100)} cm`);
  const body = $('throws').tBodies[0]; body.replaceChildren();
  const hard = r.hardest; $('throws').hidden = !r.throws.length;
  for (const t of r.throws.slice(0, 40)) {
    const row = body.insertRow(); const put = (x) => { row.insertCell().textContent = x; };
    put(`${t.beat}${app.c.jugglers > 1 ? ` (${t.juggler})` : ''}`); put(t.throw); put(`${t.rise.toFixed(2)} m`); put(`${t.air.toFixed(2)} s`); put(`${t.tolerance.toFixed(1)}°`);
    if (hard && t.tolerance < hard.tolerance + 0.05) row.lastChild.className = 'hot';
  }
  $('effort').textContent = hard ? `The catching hand can reach ${Math.round(o.reach * 100)} cm. A ball is in the air ${((r.inAir / Math.max(1, app.c.balls)) * 100).toFixed(0)}% of the time, and the hands peak at ${(r.accel / 9.81).toFixed(0)} g on this smooth path.` : 'Nothing is thrown.';
}

// ---- stage ----
const canvas = $('canvas'); const ctx = canvas.getContext('2d');
function fit(cv) { const d = Math.min(3, devicePixelRatio || 1); const w = Math.round(cv.clientWidth * d); const h = Math.round(cv.clientHeight * d); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } return d; }
function drawStage() {
  const d = fit(canvas); const W = canvas.width; const H = canvas.height; if (!W || !H) return;
  const b = app.box; const k = Math.min((W - 24 * d) / (b.x1 - b.x0), (H - 16 * d) / (b.y1 - b.y0));
  const ox = W / 2 - (k * (b.x0 + b.x1)) / 2; const oy = H - 8 * d; const X = (x) => ox + k * x; const Y = (y) => oy - k * (y - b.y0);
  ctx.fillStyle = '#13212b'; ctx.fillRect(0, 0, W, H);
  const s = scene(app.m, app.time, app.view);
  const rod = (l, col) => { ctx.strokeStyle = col; ctx.lineWidth = 2 * l.r * k; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(X(l.a[0]), Y(l.a[1])); ctx.lineTo(X(l.b[0]), Y(l.b[1])); ctx.stroke(); };
  const disc = (p, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), r * k, 0, 7); ctx.fill(); };
  s.limbs.filter((l) => l.body).forEach((l) => rod(l, '#2b4252')); s.heads.forEach((h) => disc(h.p, h.r, '#2b4252'));
  if ($('trails').checked) {
    ctx.lineWidth = 1.5 * d; ctx.globalAlpha = 0.5;
    for (const f of app.m.flights.values()) {
      ctx.strokeStyle = app.c.orbits.length > 1 ? ballColour(f.t.orbit.firstBall) : '#6f8d9e'; ctx.beginPath();
      for (let i = 0; i <= 28; i++) { const t = (f.air * i) / 28; const p = app.view([f.p0[0] + f.v[0] * t, f.p0[1] + f.v[1] * t - 4.905 * t * t, f.p0[2] + f.v[2] * t]); ctx[i ? 'lineTo' : 'moveTo'](X(p[0]), Y(p[1])); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  s.limbs.filter((l) => !l.body).forEach((l) => rod(l, '#54758a')); s.hands.forEach((h) => disc(h.p, h.r, '#a9bfca'));
  s.balls.forEach((q) => { disc(q.p, q.r, ballColour(q.id)); });
  // Show each collision where it happens, for a moment.
  for (const h of app.report.hits) {
    const T = app.m.period; let age = (app.time - h.t) % T; if (age < 0) age += T;
    if (age < 0.45) { const p = app.view(app.m.ballAt(app.m.balls.findIndex((q) => q.id === h.balls[0]), app.time - age)); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * d; ctx.globalAlpha = 1 - age / 0.45; ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), (0.05 + age * 0.35) * k, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
  }
}

let lastFrame = 0;
function tick(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  if (app.m) {
    if (app.playing) app.time += dt * +$('speed').value;
    drawStage(); movePlayhead(); if (app.tab === 'states') markState();
  }
  requestAnimationFrame(tick);
}

// ---- ladder ----
const SVG = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs, ...kids) => { const n = document.createElementNS(SVG, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); n.append(...kids); return n; };
function drawLadder() {
  const room = Math.floor(($('ladder').clientWidth - 70) / 48); const cyc = app.c.cycle;
  const l = ladder(app.c, { unit: 48, beats: Math.max(cyc, Math.min(Math.ceil(room / cyc) * cyc, 60)) }); app.ladder = l;
  const root = sv('svg', { width: l.width, height: l.height, viewBox: `0 0 ${l.width} ${l.height}` });
  root.append(sv('defs', {}, sv('clipPath', { id: 'clip' }, sv('rect', { x: l.left, y: 0, width: l.total * l.unit, height: l.height }))));
  for (const q of l.lanes) root.append(sv('line', { x1: l.left, x2: l.left + l.total * l.unit, y1: q.y, y2: q.y, stroke: '#c3d0d7' }), sv('text', { x: 12, y: q.y + 5, 'font-size': 14, fill: '#4a5f6c' }, q.name));
  const g = sv('g', { 'clip-path': 'url(#clip)' });
  const canSwap = app.c.jugglers === 1;
  for (const q of l.curves) {
    const node = sv('g', { class: canSwap ? 'throw' : '', 'data-id': q.id, 'data-copy': q.copy });
    node.append(sv('path', { class: 'seen', d: q.d, fill: 'none', stroke: ballColour(q.ball), 'stroke-width': q.hold ? 5 : 3, 'stroke-opacity': q.hold ? 0.55 : 1 }), sv('path', { d: q.d, fill: 'none', stroke: 'transparent', 'stroke-width': 16 }));
    if (canSwap) {
      node.addEventListener('click', () => pick(q.id));
      if (q.copy === 0) { node.setAttribute('tabindex', '0'); node.setAttribute('role', 'button'); node.setAttribute('aria-label', `${q.text} on beat ${q.beat + 1}`); node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(q.id); } }); }
    }
    g.append(node);
  }
  root.append(g);
  for (const q of l.marks) root.append(sv('circle', { cx: q.x, cy: q.y, r: 3.5, fill: '#13212b' }), sv('text', { x: q.x, y: q.y + (q.up ? -10 : 20), 'font-size': 14, 'text-anchor': 'middle', fill: '#13212b' }, q.text));
  app.head = sv('line', { y1: 6, y2: l.height - 6, stroke: '#c93a1c', 'stroke-width': 2 }); root.append(app.head);
  $('ladder').replaceChildren(root);
  $('hint').textContent = canSwap ? 'Each line is one throw, from the hand that makes it to the hand that catches it. Click two throws to swap where they land.' : 'Each line is one throw, from the hand that makes it to the hand that catches it. Juggler 1 is on top.';
}
function movePlayhead() {
  const l = app.ladder; const x = l.left + (((app.time / app.m.beat) % l.total) + l.total) % l.total * l.unit;
  app.head.setAttribute('x1', x); app.head.setAttribute('x2', x);
  // Follow the playhead in long patterns, unless someone is using the diagram.
  const box = $('ladder');
  if (app.playing && app.picked === null && box.scrollWidth > box.clientWidth + 4 && !box.matches(':hover, :focus-within')) {
    if (x < box.scrollLeft + 40 || x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = x - 60;
  }
}
let resizing = 0;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (app.c) { app.picked = null; drawLadder(); } }, 150); });
function pick(id) {
  if (app.picked === null || app.picked === id) {
    app.picked = app.picked === id ? null : id;
    document.querySelectorAll('#ladder .throw').forEach((n) => n.classList.toggle('picked', +n.dataset.id === app.picked));
    $('hint').textContent = app.picked === null ? 'Click two throws to swap where they land.' : 'Now click another throw to swap landings with it.';
    return;
  }
  try { const p = swapLandings(app.c, app.picked, id); setPattern(p); $('hint').textContent = `Swapped: now ${p}.`; } catch (e) {
    if (!(e instanceof PatternError)) throw e;
    app.picked = null; document.querySelectorAll('#ladder .picked').forEach((n) => n.classList.remove('picked')); $('hint').textContent = `${e.message} Pick two others.`;
  }
}

// ---- states ----
function showStates() {
  const c = app.c; const box = $('graph'); box.replaceChildren(); app.nodes = null;
  const simple = !c.sync && c.jugglers === 1 && c.rows[0].every((b) => b.hand.length === 1) && c.balls > 0;
  $('stateText').textContent = `${new Set(app.info.states).size} state${new Set(app.info.states).size === 1 ? '' : 's'} in ${c.period} beat${c.period === 1 ? '' : 's'}. A state says on which coming beats a ball will land.`;
  if (!simple) { $('stateNote').textContent = `States: ${app.info.states.slice(0, 12).join(', ')}. The map is drawn for one juggler throwing one ball at a time.`; return; }
  let H = Math.max(c.maxHeight, c.balls); while (H < c.balls + 2 && binomial(H + 1, c.balls) <= 36) H++;
  if (H > 16 || binomial(H, c.balls) > 130) { $('stateNote').textContent = `The map for ${c.balls} balls up to height ${H} is too big to draw. States: ${app.info.states.slice(0, 12).join(', ')}.`; return; }
  const g = stateGraph(c.balls, H); const n = g.states.length;
  // Around a circle in order of excitement, basic state on top.
  const order = g.states.map((m, i) => i).sort((a, b) => weight(g.states[a]) - weight(g.states[b]) || g.states[a] - g.states[b]);
  const R = 150; const pos = []; const C = 185;
  order.forEach((i, k) => { const side = k % 2 ? 1 : -1; const a = side * Math.ceil(k / 2) * ((2 * Math.PI) / n) - Math.PI / 2; pos[i] = [C + R * Math.cos(a), C + R * Math.sin(a), a]; });
  const root = sv('svg', { viewBox: '0 0 370 370', role: 'img', 'aria-label': 'State graph' });
  const line = (i, j) => { const [x, y] = pos[i]; const [u, v] = pos[j]; if (i === j) { const a = pos[i][2]; const ox = Math.cos(a) * 16; const oy = Math.sin(a) * 16; return `M${x} ${y}C${x + ox - oy} ${y + oy + ox} ${x + ox + oy} ${y + oy - ox} ${x} ${y}`; } return `M${x} ${y}Q${(x + u) / 2 * 0.7 + C * 0.3} ${(y + v) / 2 * 0.7 + C * 0.3} ${u} ${v}`; };
  g.edges.forEach((es, i) => es.forEach((e) => root.append(sv('path', { d: line(i, e.to), fill: 'none', stroke: '#a3b5c0', 'stroke-width': n > 40 ? 0.4 : 0.9 }))));
  const visited = app.info.states.map((t) => g.index.get([...t.padEnd(H, '0')].reduce((m, q, k) => m | (q === '1' ? 1 << k : 0), 0)));
  visited.forEach((i, k) => root.append(sv('path', { d: line(i, visited[(k + 1) % visited.length]), fill: 'none', stroke: '#c93a1c', 'stroke-width': 2.4 })));
  app.nodes = []; g.states.forEach((m, i) => { const on = visited.includes(i); const q = sv('circle', { cx: pos[i][0], cy: pos[i][1], r: on ? 6 : n > 60 ? 2.5 : 4, fill: on ? '#c93a1c' : '#7f97a4' }); q.append(sv('title', {}, maskText(m, H))); root.append(q); app.nodes.push(q); });
  if (n <= 22) g.states.forEach((m, i) => { const a = pos[i][2]; root.append(sv('text', { x: pos[i][0] + Math.cos(a) * 11, y: pos[i][1] + Math.sin(a) * 13 + 4, 'font-size': 10, fill: '#4a5f6c', 'text-anchor': Math.cos(a) > 0.25 ? 'start' : Math.cos(a) < -0.25 ? 'end' : 'middle' }, maskText(m, H))); });
  root.append(app.dot = sv('circle', { r: 10, fill: 'none', stroke: '#13212b', 'stroke-width': 3 }));
  box.append(root); app.visited = visited.map((i) => pos[i]);
  $('stateNote').textContent = `All ${n} states of ${c.balls} ball${c.balls > 1 ? 's' : ''} up to height ${H}. Grey lines are every possible throw; the red loop is this pattern. A prime pattern never visits a state twice.`;
}
const weight = (m) => { let s = 0; for (let k = 0; m >> k; k++) if ((m >> k) & 1) s += k; return s; };
function markState() { if (!app.nodes) return; const k = Math.ceil(app.time / app.m.beat - 1e-9) % app.c.period; const p = app.visited[(k + app.c.period) % app.c.period]; app.dot.setAttribute('cx', p[0]); app.dot.setAttribute('cy', p[1]); }

// ---- find ----
function runFind() {
  const num = (id) => { const n = Number($(id).value); return $(id).value !== '' && Number.isInteger(n) ? n : NaN; };
  try {
    const [balls, period, height] = [num('f-balls'), num('f-period'), num('f-height')];
    const cap = 600; const r = enumerate({ balls, period, height, prime: $('f-prime').checked, ground: $('f-ground').checked ? true : null, limit: cap });
    $('results').replaceChildren(...r.patterns.map((p) => chip(p)));
    $('found').textContent = `${r.complete ? r.patterns.length : `First ${r.patterns.length}`} pattern${r.patterns.length === 1 ? '' : 's'}. With no limit on height there are ${countCyclic(balls, period).toLocaleString('en')}.`;
  } catch (e) { if (!(e instanceof PatternError)) throw e; $('results').replaceChildren(); $('found').textContent = e.message; }
}
$('findForm').addEventListener('input', runFind); $('findForm').addEventListener('submit', (e) => { e.preventDefault(); runFind(); });
$('pathForm').addEventListener('submit', (e) => {
  e.preventDefault(); const to = $('f-to').value.trim(); const from = formatPattern(app.c.parsed);
  try {
    const r = transition(from, to); const out = $('way');
    out.replaceChildren(`${r.exit ? `After ${r.exit} throw${r.exit > 1 ? 's' : ''} of ${from}` : `At the start of ${from}`}, ${r.text ? `throw ${r.text}` : 'go straight in'}, then join ${to}${r.entry ? ` at its throw ${r.entry + 1}` : ''}. `, chip('Juggle both', () => { const q = buildRoutine([{ pattern: from, times: 3 }, { pattern: to, times: 3 }]); setPattern(q.text); }));
  } catch (x) { if (!(x instanceof PatternError)) throw x; $('way').textContent = x.message; }
});

// ---- routine ----
$('runRoutine').addEventListener('click', () => {
  const out = $('routineOut');
  try {
    const items = $('script').value.split('\n').map((s) => s.trim()).filter(Boolean).map((s) => { const q = s.match(/^(\S+?)(?:\s+x?\s*(\d+))?$/i); if (!q) throw new PatternError(`Write "${s}" as a pattern and a count, like 531 x3.`); return { pattern: q[1], times: q[2] ? +q[2] : 1 }; });
    const r = buildRoutine(items); if (r.period > 300) throw new PatternError(`That routine is ${r.period} throws long; keep it under 300.`);
    setPattern(r.text);
    out.replaceChildren(...r.parts.flatMap((p) => [p.kind === 'link' ? el('em', { textContent: ` ${p.text} ` }) : el('span', { textContent: ` ${p.text} ` })]), el('br'), `${r.period} throws. The slanted ones are the links.`);
  } catch (e) { if (!(e instanceof PatternError)) throw e; out.textContent = e.message; }
});

// ---- read ----
function showReading(work, rows, truth = null) {
  const out = $('reading');
  try {
    const r = work(); out.replaceChildren(el('strong', { textContent: r.pattern }), el('br'),
      `${r.sure ? '' : 'Unsure: the evidence is thin. '}${r.balls} balls, ${r.beat.toFixed(3)} s a beat, from ${r.throws} throws. `);
    if (truth !== null) { const ok = samePattern(r.pattern, truth); out.append(ok ? 'That is the pattern being juggled.' : `The juggler was doing ${truth}.`); } else out.append(chip('Juggle it', () => setPattern(r.pattern)));
  } catch (e) { if (!(e instanceof PatternError)) throw e; out.textContent = e.message; }
}
function drawDots(rows) {
  const cv = $('dots'); cv.hidden = !rows.length; if (!rows.length) return; const g = cv.getContext('2d'); g.fillStyle = '#13212b'; g.fillRect(0, 0, cv.width, cv.height);
  const lim = (k) => rows.reduce(([a, b], r) => [Math.min(a, r[k]), Math.max(b, r[k])], [Infinity, -Infinity]); const [t0, t1] = lim('t'); const [y0, y1] = lim('y');
  g.fillStyle = '#dbe6ec'; for (const r of rows) { g.beginPath(); g.arc(12 + ((r.t - t0) / (t1 - t0 || 1)) * (cv.width - 24), cv.height - 12 - ((r.y - y0) / (y1 - y0 || 1)) * (cv.height - 24), 1.7, 0, 7); g.fill(); }
}
const readLabels = () => { $('o-noise').textContent = `${$('s-noise').value} mm`; $('o-drop').textContent = `${$('s-drop').value}%`; };
$('s-noise').addEventListener('input', readLabels); $('s-drop').addEventListener('input', readLabels); readLabels();
let shot = 1;
$('film').addEventListener('click', () => {
  if (app.c.jugglers > 1) { $('reading').textContent = 'Only one juggler can be filmed.'; return; }
  const seconds = Math.min(40, Math.max(6, app.m.period * 3 + 3));
  const rows = film(app.m, { noise: +$('s-noise').value / 1000, drop: +$('s-drop').value / 100, seconds, seed: shot++, start: app.time });
  drawDots(rows.filter((r) => r.t < 6)); showReading(() => readTrace(rows), rows, formatPattern(app.c.parsed));
});
$('file').addEventListener('change', async () => {
  const f = $('file').files[0]; if (!f) return; $('reading').textContent = 'Reading…'; $('dots').hidden = true;
  if (f.size > 4e7) { $('reading').textContent = 'That file is over 40 MB; use a shorter clip.'; return; }
  const bytes = new Uint8Array(await f.arrayBuffer()); await new Promise((r) => setTimeout(r, 30));
  if (String.fromCharCode(...bytes.slice(0, 3)) === 'GIF') showReading(() => readClip(bytes), []);
  else showReading(() => { const rows = parseTrace(new TextDecoder().decode(bytes)); drawDots(rows); return readTrace(rows); }, []);
  $('file').value = '';
});

// ---- body controls ----
for (const id of ['beat', 'dwell', 'throwX', 'catchX']) $(`s-${id}`).addEventListener('input', () => {
  const phase = app.time / app.m.beat; app.options = { ...app.options, [id]: +$(`s-${id}`).value };
  if (id === 'throwX' || id === 'catchX') app.offsets = {};
  rebuild(); app.time = phase * app.m.beat;
});
$('reset').addEventListener('click', () => { app.options = {}; app.offsets = {}; rebuild(); });
$('tune').addEventListener('click', () => {
  $('tune').disabled = true; $('clash').textContent = 'Trying other hand positions…';
  setTimeout(() => {
    const was = app.report.clearance; const phase = app.time / app.m.beat; const r = tune(app.c, app.options, { timeLimit: 6000 });
    app.options = r.options; app.offsets = r.offsets; rebuild(); app.time = phase * app.m.beat; $('tune').disabled = false;
    if (!r.clean) $('clash').textContent = `Still colliding, by ${cmText(-r.clearance)}${r.clearance > was + 1e-4 ? ` instead of ${cmText(-was)}` : ''}. A slower or longer hold may help; this is not proof that it cannot be done.`;
  }, 30);
});

// ---- the rest ----
function showTab(name, focus = false) {
  app.tab = name; for (const b of $('tabs').children) { const on = b.id === `t-${name}`; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; $(b.getAttribute('aria-controls')).hidden = !on; if (on && focus) b.focus(); }
}
const tabNames = [...$('tabs').children].map((b) => b.id.slice(2));
$('tabs').addEventListener('click', (e) => { if (e.target.id) showTab(e.target.id.slice(2)); });
$('tabs').addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) showTab(tabNames[(tabNames.indexOf(app.tab) + d + tabNames.length) % tabNames.length], true); });
const playLabel = () => { $('play').textContent = app.playing ? 'Pause' : 'Play'; };
$('play').addEventListener('click', () => { app.playing = !app.playing; playLabel(); });
$('gif').addEventListener('click', () => {
  const b = $('gif'); b.disabled = true; b.textContent = 'Drawing…';
  setTimeout(() => {
    try { const f = renderFrames(app.m, { height: 360 }); const url = URL.createObjectURL(new Blob([writeGIF(f)], { type: 'image/gif' })); el('a', { href: url, download: `cascade-${$('pattern').value.replace(/[^0-9a-z]+/gi, '_').slice(0, 40)}.gif` }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000); b.textContent = 'Save GIF'; } catch (e) { b.textContent = 'Too long for a GIF'; setTimeout(() => { b.textContent = 'Save GIF'; }, 2500); }
    b.disabled = false;
  }, 30);
});
$('ask').addEventListener('submit', (e) => e.preventDefault());
$('pattern').addEventListener('input', () => setPattern($('pattern').value.trim(), { typed: true }));
SAMPLES.forEach((p) => $('samples').append(chip(p)));
const fromHash = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } };
addEventListener('hashchange', () => { const h = fromHash(); if (h && h !== $('pattern').value) setPattern(h); });
showTab('body'); playLabel(); runFind();
if (!fromHash() || !setPattern(fromHash())) { const h = fromHash(); if (!app.c) { setPattern('531'); if (h) { $('verdict').replaceChildren(el('strong', { textContent: `${h} cannot be juggled, so here is 531.` })); } } }
window.cascade = app;
requestAnimationFrame(tick);
