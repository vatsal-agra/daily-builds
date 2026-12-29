'use strict';
(() => {
const T = globalThis.Trammel, $ = (id) => document.getElementById(id), TAU = Math.PI * 2, DEG = Math.PI / 180;
const stage = $('stage'), g = stage.getContext('2d');
const S = { target: null, closed: true, designs: [], pick: -1, mech: null, an: null, arc: null, pos: null, turn: 0.1, playing: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  view: { x: 0, y: 0, k: 3 }, mode: 'curve', stroke: null, drag: null, plan: undefined, peel: 99, gait: null, undo: [], worker: null, w: 1, h: 1 };
const RULER = 22, INK = '#eef4ea', HOT = '#ffcf3f';
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
const save = (name, text, type) => { const a = el('a', { download: name, href: URL.createObjectURL(new Blob([text], { type })) }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
const hint = (t, bad = false) => { $('hint').textContent = t; $('hint').className = bad ? 'bad' : ''; };
const known = (e) => e instanceof T.MechError || e instanceof T.CurveError;

// ------------------------------------------------------------ view
const X = (x) => S.w / 2 + (x - S.view.x) * S.view.k, Y = (y) => S.h / 2 - (y - S.view.y) * S.view.k;
const inv = (px, py) => [(px - S.w / 2) / S.view.k + S.view.x, (S.h / 2 - py) / S.view.k + S.view.y];
function fit() {
  const p = [];
  if (S.mode === 'walk' && S.gait) { for (const f of S.gait.frames) p.push(...f.feet); S.gait.legs.forEach((l) => { for (let k = 0; k < 12; k++) { const o = T.legPose(S.mech, l, TAU * k / 12, new Float64Array(2 * S.mech.nodes.length)); for (let i = 0; i < o.length; i += 2) p.push([o[i], o[i + 1]]); } }); }
  else { if (S.target) p.push(...S.target); if (S.an) for (const q of S.an.poses) for (let i = 0; i < q.length; i += 2) p.push([q[i], q[i + 1]]); }
  if (!p.length) { S.view = { x: 0, y: 0, k: 3 }; return; }
  const b = T.bbox(p), small = S.w < 600, side = small ? 40 : 70, top = small ? 70 : 105, foot = small ? 60 : 85, k = Math.min((S.w - 2 * side) / Math.max(b.w, 20), (S.h - top - foot) / Math.max(b.h, 20), 8);
  S.view = { k, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 + (top - foot) / 2 / k };
}
function resize() { const r = stage.getBoundingClientRect(), d = devicePixelRatio || 1; S.w = r.width; S.h = r.height; stage.width = r.width * d; stage.height = r.height * d; g.setTransform(d, 0, 0, d, 0, 0); fit(); }

function mat() {
  g.fillStyle = '#17594e'; g.fillRect(0, 0, S.w, S.h);
  let step = 1; while (step * S.view.k < 9) step *= step.toString()[0] === '2' ? 2.5 : 2;
  const [x0, y1] = inv(0, 0), [x1, y0] = inv(S.w, S.h), walk = S.mode === 'walk';
  if (!walk) for (const [from, to, vert] of [[x0, x1, true], [y0, y1, false]]) for (let i = Math.ceil(from / step); i * step <= to; i++) {
    const big = i % 5 === 0, p = Math.round(vert ? X(i * step) : Y(i * step)) + 0.5; g.strokeStyle = big ? 'rgba(210,240,225,.2)' : 'rgba(210,240,225,.075)'; g.lineWidth = 1; g.beginPath(); if (vert) { g.moveTo(p, 0); g.lineTo(p, S.h); } else { g.moveTo(0, p); g.lineTo(S.w, p); } g.stroke();
  }
  if (walk) return;
  g.fillStyle = '#124a41'; g.fillRect(0, 0, S.w, RULER); g.fillRect(0, 0, RULER, S.h); g.fillStyle = '#a9c9bd'; g.strokeStyle = '#a9c9bd'; g.font = '10px Bahnschrift, "Avenir Next", sans-serif'; g.beginPath();
  for (let i = Math.ceil(x0 / step); i * step <= x1; i++) { const p = Math.round(X(i * step)) + 0.5; if (p < RULER) continue; const b = i % 5 === 0; g.moveTo(p, RULER); g.lineTo(p, RULER - (b ? 9 : 4)); if (b) g.fillText(String(+(i * step).toFixed(3)), p + 3, 10); }
  for (let i = Math.ceil(y0 / step); i * step <= y1; i++) { const p = Math.round(Y(i * step)) + 0.5; if (p < RULER) continue; const b = i % 5 === 0; g.moveTo(RULER, p); g.lineTo(RULER - (b ? 9 : 4), p); if (b) { g.save(); g.translate(10, p - 3); g.rotate(-Math.PI / 2); g.fillText(String(+(i * step).toFixed(3)), 0, 0); g.restore(); } }
  g.stroke();
}
const line = (pts, closed, style, width, dash = []) => { if (pts.length < 2) return; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); if (closed) g.closePath(); g.strokeStyle = style; g.lineWidth = width; g.lineJoin = g.lineCap = 'round'; g.setLineDash(dash); g.stroke(); g.setLineDash([]); };

/** Draw one set of plates. at(i) gives a node's screen position. */
function plates(m, at, { half, alpha = 1, layerOf = null, peel = 99 }) {
  let list = m.bodies.map((b, i) => ({ b, i, l: layerOf ? layerOf(i) : i })).filter((q) => !q.b.ground && q.l <= peel).sort((p, q) => p.l - q.l);
  for (const { b, i, l } of list) {
    const pts = b.pts.map(at), h = T.hullOrder(pts).map((k) => pts[k]), lift = layerOf ? 1 + l * 0.9 : 2, c = T.COLOURS[(i - 1) % T.COLOURS.length];
    const shape = () => { g.beginPath(); h.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); };
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 2 * half;
    // Paint each plate opaque off to the side of the alpha: fill and stroke would otherwise double up.
    g.save(); g.globalAlpha = 0.22 * alpha; g.translate(lift, lift * 1.3); shape(); g.strokeStyle = '#04201b'; g.stroke(); g.restore();
    g.save(); g.globalAlpha = alpha; shape(); g.strokeStyle = c; g.fillStyle = c; g.stroke(); g.fill();
    g.lineWidth = Math.max(1, 2 * half - Math.max(2, half * 0.35)); g.strokeStyle = tint(c); g.fillStyle = tint(c); shape(); g.stroke(); g.fill(); g.restore();
  }
}
const tints = new Map(), tint = (c) => { if (!tints.has(c)) { const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); tints.set(c, `rgb(${v.map((q) => Math.round(q + (255 - q) * 0.2)).join()})`); } return tints.get(c); };
const disc = (x, y, r, fill, ring) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = fill; g.fill(); if (ring) { g.strokeStyle = ring; g.lineWidth = 1.5; g.stroke(); } };

const phiNow = () => { const [a, b] = T.angleRange(S.mech), f = S.mech.sweep ? (1 - Math.cos(TAU * S.turn)) / 2 : S.turn; return a + (b - a) * f; };
function draw() {
  mat();
  if (S.mode === 'walk') return drawWalk();
  if (S.target) line(S.target, S.closed, 'rgba(238,244,234,.3)', Math.max(5, 3.2 * S.view.k), []);
  if (S.stroke) line(S.stroke, false, INK, 3);
  const m = S.mech; if (!m || S.stroke) return;
  if (S.an?.ok) S.an.curves.forEach((c) => {
    line(c, S.an.closed, S.arc ? 'rgba(255,207,63,.45)' : HOT, 2, S.arc ? [2, 6] : []);
    if (S.arc && c === S.an.curves[0]) { const n = c.length, a = Math.round(S.arc[0] / 360 * n), len = Math.round((S.arc[1] - S.arc[0]) / 360 * n), p = []; for (let i = 0; i <= len; i++) p.push(c[(((a + i) % n) + n) % n]); line(p, false, HOT, 3); }
  });
  const slack = T.solve(m, phiNow(), S.pos); if (slack < -1e-9) return;
  const at = (i) => [X(S.pos[2 * i]), Y(S.pos[2 * i + 1])], P = S.plan, half = Math.max(4, (P ? P.opts.half : 6) * S.view.k), shop = S.mode === 'shop' && P;
  plates(m, at, { half, layerOf: P ? (i) => P.bodies[i].layer : null, peel: shop ? S.peel : 99 });
  const r = Math.max(2.5, half * 0.32);
  m.nodes.forEach((n, i) => { const [x, y] = at(i); if (m.trace.includes(i)) { disc(x, y, r * 1.7, HOT, '#2b2205'); disc(x, y, r * 0.6, '#2b2205'); } else if (n.kind === T.KIND.GROUND) disc(x, y, r * 2.1, '#0c332d', INK); else if (m.bodies.filter((b) => b.pts.includes(i)).length > 1) disc(x, y, r, INK, 'rgba(0,0,0,.35)'); });
}
function drawWalk() {
  const w = S.gait, m = S.mech; if (!w || !m) return;
  const n = w.frames.length - 1, f = w.frames[Math.floor(S.turn * n) % n], tmp = new Float64Array(2 * m.nodes.length), st = f.stance, half = Math.max(2.5, Math.min(5, 5 * S.view.k * 0.6));
  const tilt = st ? Math.atan2(st.dy, st.dx) : 0, c = Math.cos(tilt), s = Math.sin(tilt), h0 = w.height || 0, hNow = st ? st.height : h0;
  // Body frame to a frame where the ground is level and at fixed height.
  const base = S.view.y - (S.h * 0.5 - 95) / S.view.k, go = (x, y) => [X(S.view.x + c * x + s * y), Y(base + hNow - s * x + c * y)], gy = Y(base);
  g.fillStyle = '#0c332d'; g.fillRect(0, gy, S.w, S.h - gy); g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(0, gy); g.lineTo(S.w, gy); g.stroke();
  const total = f.x + (w.stride || 0) * S.turns, step = 20 * S.view.k; g.fillStyle = '#a9c9bd'; for (let i = Math.floor((-S.w / 2 + total * S.view.k) / step) - 1; i * step - total * S.view.k < S.w / 2; i++) { const x = S.w / 2 + i * step - total * S.view.k; g.fillRect(x, gy + 6, 2, i % 5 === 0 ? 14 : 6); }
  w.legs.map((l, i) => [l, i]).reverse().forEach(([l, i]) => { T.legPose(m, l, f.phi, tmp); const at = (k) => go(tmp[2 * k], tmp[2 * k + 1]), back = Math.floor(i / 2); plates(m, at, { half, alpha: back === 0 ? 1 : Math.max(0.16, 0.42 - 0.08 * back) }); });
  if (st) for (const k of [st.i, st.j]) { const p = go(...f.feet[k]); disc(p[0], p[1], 6, HOT, '#2b2205'); }
  const o = go(0, 0); disc(o[0], o[1], 8, '#0c332d', INK);
}
S.turns = 0;
let last = 0;
function tick(t) {
  const dt = Math.min(0.1, (t - last) / 1000); last = t;
  if (S.playing && S.mech && !S.drag && !S.stroke) { S.turn += dt * $('speed').value / 40; if (S.turn >= 1) { S.turns += Math.floor(S.turn); S.turn %= 1; } $('crank').value = S.turn * 1000; }
  draw(); marker(); requestAnimationFrame(tick);
}

// --------------------------------------------------------- machine
function setMech(m, { arc = null, refit = true, keepUndo = false, text = true } = {}) {
  if (!keepUndo && S.mech) { S.undo.push([T.formatMech(S.mech), S.arc]); if (S.undo.length > 50) S.undo.shift(); } $('undo').disabled = !S.undo.length;
  S.mech = m; S.arc = arc; S.pos = new Float64Array(2 * m.nodes.length); S.an = T.analyse(m, 360); S.plan = undefined; S.gait = null; S.turns = 0;
  if (text) { $('text').value = T.formatMech(m); $('texterr').textContent = ''; }
  $('mname').textContent = m.title; const a = S.an;
  if (a.ok) { $('mstate').className = ''; $('mstate').textContent = `${a.closed ? 'The crank turns all the way round.' : `Rocks from ${(a.range[0] / DEG).toFixed(0)}° to ${(a.range[1] / DEG).toFixed(0)}°.`} Worst force angle ${a.minTrans.toFixed(0)}°${a.minTrans < 15 ? ', so it will feel stiff there.' : '.'}`; }
  else { $('mstate').className = 'bad'; $('mstate').textContent = a.jams.length ? `Jams for crank angles ${a.jams.map((j) => `${j[0].toFixed(0)}° to ${j[1].toFixed(0)}°`).join(', ')}.` : 'Locks where two bars fall in line.'; }
  force(); $('cognate').disabled = !T.asFourBar(m);
  clearTimeout(S.later); if (S.drag) return; refresh(); if (refit) fit();
}
/** Work needed only by the pane on show. */
function refresh() { if (!S.mech) return; if (S.mode === 'shop' || S.mode === 'curve' || S.mode === 'machine') shop(); if (S.mode === 'walk') gait(); }
function force() {
  const a = S.an, svg = $('force'); if (!a.ok) { svg.innerHTML = ''; $('forcecap').textContent = ''; return; }
  const joints = T.movingJoints(S.mech), n = a.poses.length; let out = `<line x1="0" x2="300" y1="${90 - 25}" y2="${90 - 25}" stroke="#ffa08a" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`;
  joints.forEach((j, q) => { const v = a.poses.map((p, k) => `${(300 * k / (n - 1)).toFixed(1)},${(90 - T.transmission(S.mech, j, p)).toFixed(1)}`); out += `<polyline points="${v.join(' ')}" fill="none" stroke="${['#eef4ea', '#ffcf3f', '#8fd6ff'][q % 3]}" stroke-width="2" vector-effect="non-scaling-stroke"/>`; });
  svg.innerHTML = out + '<line id="mark" y1="0" y2="90" stroke="#ffcf3f" stroke-width="1" vector-effect="non-scaling-stroke"/>';
  $('forcecap').textContent = joints.length ? `Force angle at ${joints.map((j) => S.mech.nodes[j].name).join(', ')} over the turn. 90° pushes best; the dashed line is 25°.` : 'No joints bend here.';
}
function marker() { const k = document.getElementById('mark'); if (k && S.mech && S.mode === 'machine') { const [a, b] = T.angleRange(S.mech), x = 300 * (phiNow() - a) / (b - a); k.setAttribute('x1', x); k.setAttribute('x2', x); } }

// ------------------------------------------------------------ curve
function setTarget(pts, closed, refit = true) {
  const c = T.cleanCurve(pts, closed); S.target = c.pts; S.closed = c.closed; $('closed').value = c.closed ? '1' : '0'; $('size').value = Math.round(T.sizeOf(c.pts)); $('find').disabled = false;
  stopWork(); S.designs = []; S.pick = -1; list(); if (refit) fit();
}
const curveSvg = (pts, closed) => { const b = T.bbox(pts), k = 84 / Math.max(b.w, b.h), p = T.resample(pts, 60, closed).map(([x, y]) => `${(50 + (x - (b.x0 + b.x1) / 2) * k).toFixed(1)} ${(50 - (y - (b.y0 + b.y1) / 2) * k).toFixed(1)}`); return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M${p.join('L')}${closed ? 'Z' : ''}"/></svg>`; };
for (const [name, s] of Object.entries(T.SHAPES)) { const b = el('button', { title: name, innerHTML: curveSvg(s.pts(), s.closed) }); b.setAttribute('aria-label', name); b.onclick = () => { S.mech = null; S.an = null; S.arc = null; setTarget(s.pts(), s.closed); hint(`Ready: ${name}. Find machines that draw it.`); }; $('shapes').append(b); }
function list() {
  const box = $('results'); box.replaceChildren();
  S.designs.forEach((d, i) => {
    const b = el('button'), a = T.analyse(d.mech, 120), size = T.sizeOf(S.target); b.setAttribute('aria-pressed', i === S.pick);
    b.innerHTML = curveSvg(a.curves[0], true); b.append(el('b', { textContent: `${d.bars === 4 ? 'Four' : 'Six'}-bar` }), el('em', { textContent: `${(d.rms * size).toFixed(2)} mm off` }));
    b.append(el('small', { textContent: `at worst ${(d.max * size).toFixed(1)} mm · force angle ${d.minTrans.toFixed(0)}° · ${d.build ? `${d.build.layers} layers${d.build.scale > 1.005 ? ` at ${d.build.scale.toFixed(1)}× size` : ''}` : 'cannot be stacked'}` }));
    b.onclick = () => { S.pick = i; setMech(d.mech, { arc: d.arc }); list(); hint(`${d.mech.title}: typically ${(d.rms * size).toFixed(2)} mm from your curve`); }; box.append(b);
  });
}
function stopWork() { if (S.worker) { S.worker.terminate(); S.worker = null; } $('progress').hidden = true; $('find').hidden = false; }
const intIn = (id, lo, hi) => { const v = Number($(id).value); if (!($(id).value !== '' && v >= lo && v <= hi)) throw new T.MechError(`${$(id).closest('label').firstChild.textContent.trim()} must be from ${lo} to ${hi}`); return v; };
$('find').onclick = () => {
  let min; try { min = intIn('minang', 0, 75); applySize(); } catch (e) { hint(e.message, true); return; }
  stopWork(); const opt = { closed: S.closed, bars: +$('bars').value, effort: $('effort').value, minTrans: min };
  const src = `${$('engine').textContent}\nonmessage=(e)=>{try{const r=Trammel.synthesise(e.data.pts,{...e.data.opt,onProgress:(t,f)=>postMessage({t,f})});postMessage({designs:r.designs})}catch(x){postMessage({error:x.message})}}`;
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = S.worker = new Worker(url); $('find').hidden = true; $('progress').hidden = false; $('progress').querySelector('i').style.width = '0';
  const done = () => { URL.revokeObjectURL(url); stopWork(); };
  w.onerror = (e) => { done(); hint(`The search stopped: ${e.message}`, true); };
  w.onmessage = ({ data: d }) => {
    if (S.worker !== w) return;
    if (d.t) { $('progress').querySelector('i').style.width = `${100 * d.f}%`; $('progress').querySelector('span').textContent = d.t; return; }
    done(); if (d.error) { hint(d.error, true); return; }
    S.designs = d.designs; if (!d.designs.length) { list(); hint('No machine found. Try a thorough search or a smaller force angle.', true); return; }
    $('results').scrollIntoView({ block: 'nearest' }); $('results').replaceChildren(); list(); $('results').firstChild.click();
    if (d.designs[0].rms > 0.02) hint('This curve is hard for six bars. These are the closest.');
  };
  w.postMessage({ pts: S.target, opt });
};
$('stop').onclick = () => { stopWork(); hint('Search stopped'); };
function applySize() { const v = intIn('size', 10, 2000), k = v / T.sizeOf(S.target); if (Math.abs(k - 1) < 0.006) return; const b = T.bbox(S.target), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; S.mech = null; S.an = null; setTarget(S.target.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]), S.closed); }
$('size').onchange = () => { if (S.target) try { applySize(); } catch (e) { hint(e.message, true); } };
$('closed').onchange = () => { if (!S.target) return; try { const c = $('closed').value === '1'; setTarget(S.target, c, false); } catch (e) { hint(e.message, true); $('closed').value = S.closed ? '1' : '0'; } };
$('clear').onclick = () => { stopWork(); Object.assign(S, { target: null, designs: [], pick: -1, mech: null, an: null, arc: null, plan: undefined }); $('find').disabled = true; list(); fit(); hint('Draw a curve on the mat'); };
$('load').onclick = () => $('file').click();
$('file').onchange = async () => { const f = $('file').files[0]; $('file').value = ''; if (!f) return; try { const c = T.parseCurve(await f.text()), b = T.bbox(c.pts), k = 100 / T.sizeOf(c.pts); S.mech = null; S.an = null; setTarget(c.pts.map(([x, y]) => [(x - (b.x0 + b.x1) / 2) * k, (y - (b.y0 + b.y1) / 2) * k]), c.closed); hint(`${f.name}, set to 100 mm across`); } catch (e) { if (!known(e)) throw e; hint(`${f.name}: ${e.message}`, true); } };

// ---------------------------------------------------------- pointer
const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function grab(px, py) { // pivots and pens can be dragged
  if (!S.mech || S.mode === 'walk' || !S.an?.poses) return null; T.solve(S.mech, phiNow(), S.pos); // a jammed machine still has its pivots to drag
  let best = null, bd = 18; S.mech.nodes.forEach((n, i) => { if (n.kind !== T.KIND.GROUND && !(n.kind === T.KIND.POINT && S.an.ok)) return; const d = Math.hypot(X(S.pos[2 * i]) - px, Y(S.pos[2 * i + 1]) - py); if (d < bd) { bd = d; best = i; } }); return best;
}
stage.onpointerdown = (e) => {
  if (e.button) return; const [px, py] = local(e), i = grab(px, py); if (S.mode === 'walk') return; stage.setPointerCapture(e.pointerId);
  if (i !== null) { S.drag = { i, before: [T.formatMech(S.mech), S.arc] }; return; }
  if (S.mode !== 'curve') tab('curve'); S.stroke = [inv(px, py)];
};
stage.onpointermove = (e) => {
  const [px, py] = local(e), p = inv(px, py);
  if (S.stroke) { const q = S.stroke[S.stroke.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) * S.view.k > 2.5) S.stroke.push(p); return; }
  if (S.drag) {
    const m = T.transformMech(S.mech, 1), n = m.nodes[S.drag.i];
    if (n.kind === T.KIND.GROUND) { n.x = p[0]; n.y = p[1]; } else { const a = [S.pos[2 * n.a], S.pos[2 * n.a + 1]], dx = S.pos[2 * n.b] - a[0], dy = S.pos[2 * n.b + 1] - a[1], L = Math.hypot(dx, dy); n.u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L; n.v = ((p[1] - a[1]) * dx - (p[0] - a[0]) * dy) / L; }
    S.drag.moved = true; setMech(m, { keepUndo: true, refit: false }); hint(S.an.ok ? 'Reshaping: let go to check that it can be built' : 'It jams there', !S.an.ok); return;
  }
  const h = grab(px, py); stage.style.cursor = S.mode === 'walk' ? 'default' : h !== null ? 'grab' : 'crosshair';
};
const up = () => {
  if (S.drag) { const d = S.drag; S.drag = null; if (d.moved) { S.undo.push(d.before); $('undo').disabled = false; S.pick = -1; list(); refresh(); if (S.an.ok) hint(S.plan === null ? 'It turns, but cannot be stacked' : S.plan.scale > 1.005 ? `It turns, but needs ${S.plan.scale.toFixed(2)}× the size to build` : `It turns, and stacks in ${S.plan.layers} layers`); } }
  if (S.stroke) {
    const p = S.stroke; S.stroke = null; if (p.length < 2 || T.sizeOf(p) * S.view.k < 25) { if (p.length > 1) hint('That stroke is too short. Draw a larger curve.', true); return; }
    try { S.mech = null; S.an = null; S.arc = null; const q = smooth(p); setTarget(q.pts, q.closed, false); hint(S.closed ? 'Closed loop. Find machines that draw it.' : 'Open stroke. The machine may return any way it likes.'); } catch (e) { if (!known(e)) throw e; hint(e.message, true); }
  }
};
stage.onpointerup = up; stage.onpointercancel = () => { S.stroke = null; up(); };
stage.addEventListener('wheel', (e) => { if (S.mode === 'walk') return; e.preventDefault(); const [px, py] = local(e), [x, y] = inv(px, py); S.view.k = Math.min(60, Math.max(0.05, S.view.k * Math.exp(-e.deltaY * 0.0015))); const [u, v] = inv(px, py); S.view.x += x - u; S.view.y += y - v; }, { passive: false });
/** Take the hand tremor out of a drawn stroke. */
function smooth(p) {
  // People miss their starting point or run past it: join the closest pair of points near the two ends.
  const size = T.sizeOf(p), e = Math.max(1, Math.floor(p.length * 0.12)); let gap = Infinity, from = 0, to = p.length;
  if (p.length > 8) for (let i = 0; i < e; i++) for (let j = p.length - e; j < p.length; j++) { const d = T.dist(p[i], p[j]); if (d < gap - 1e-9) { gap = d; from = i; to = j + 1; } }
  const closed = gap < 0.12 * size && T.lengthOf(p, false) > 1.7 * size; if (closed) p = p.slice(from, to);
  let q = T.resample(p, 160, closed); const n = q.length;
  for (let r = 0; r < 6; r++) q = q.map((v, i) => { if (!closed && (i === 0 || i === n - 1)) return v; const a = q[(i + n - 1) % n], b = q[(i + 1) % n]; return [(a[0] + 2 * v[0] + b[0]) / 4, (a[1] + 2 * v[1] + b[1]) / 4]; });
  return { pts: q, closed };
}

// ------------------------------------------------------------ panes
const MODES = ['curve', 'machine', 'shop', 'walk'];
function tab(mode) {
  const was = S.mode; S.mode = mode; for (const k of MODES) { $(`tab-${k}`).setAttribute('aria-selected', k === mode); $(`tab-${k}`).tabIndex = k === mode ? 0 : -1; $(`pane-${k}`).hidden = k !== mode; }
  if (!S.mech && mode !== 'curve') { $('mname').textContent = 'No machine yet'; $('mstate').textContent = 'Find one for your curve, or choose a classic below.'; $('mstate').className = ''; $('force').innerHTML = ''; $('forcecap').textContent = ''; $('shopstate').textContent = 'Find or choose a machine first.'; emptyShop(); $('gait').replaceChildren(); $('gaitmsg').textContent = 'Find or choose a machine first.'; }
  refresh(); if ((was === 'walk') !== (mode === 'walk')) fit();
}
MODES.forEach((k, i) => { $(`tab-${k}`).onclick = () => tab(k); $(`tab-${k}`).onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = MODES[(i + d + 4) % 4]; tab(n); $(`tab-${n}`).focus(); } }; });
const emptyShop = () => { $('sheet').replaceChildren(); $('steps').textContent = ''; $('rescale').hidden = true; $('peelrow').hidden = true; for (const b of ['svg', 'dxf', 'md']) $(b).disabled = true; };
function shop() {
  const say = (t, bad) => { $('shopstate').textContent = t; $('shopstate').className = bad ? 'bad' : ''; }; emptyShop(); S.plan = null;
  if (!S.an.ok) { say('This machine jams, so there is nothing to build yet.', true); return; }
  let o; try { o = { thickness: intIn('thickness', 0.5, 20), bolt: intIn('bolt', 1, 12), pen: intIn('pen', 1, 20), clearance: intIn('clearance', 0.1, 5) }; S.plan = T.plan(S.mech, o); } catch (e) { if (!known(e)) throw e; say(e.message, true); return; }
  const p = S.plan; if (!p) { say('No layer order works, even at six times the size: some bar would have to pass through a bolt.', true); return; }
  if (p.scale > 1.005) { say(`Too cramped at this size. It works at ${p.scale.toFixed(2)} times the size.`, true); $('rescale').hidden = false; return; }
  say(`Stacks in ${p.layers} layers above the base with nothing touching.`); $('peelrow').hidden = false; $('peel').max = p.layers; $('peel').value = S.peel = p.layers;
  if (S.mode === 'shop') { $('sheet').innerHTML = T.cutSvg(p); $('steps').textContent = T.instructions(p).split('## Assembly, bottom to top')[1].trim(); }
  for (const b of ['svg', 'dxf', 'md']) $(b).disabled = false;
}
$('rescale').onclick = () => { const k = S.plan.scale * 1.001; if (S.target) S.target = S.target.map(([x, y]) => [x * k, y * k]); setMech(T.transformMech(S.mech, k), { arc: S.arc }); S.designs = []; S.pick = -1; if (S.target) $('size').value = Math.round(T.sizeOf(S.target)); list(); };
$('peel').oninput = () => { S.peel = +$('peel').value; }; for (const k of ['thickness', 'bolt', 'pen', 'clearance']) $(k).onchange = () => S.mech && shop();
$('svg').onclick = () => save('cut.svg', T.cutSvg(S.plan), 'image/svg+xml'); $('dxf').onclick = () => save('cut.dxf', T.cutDxf(S.plan), 'application/dxf'); $('md').onclick = () => save('assembly.md', T.instructions(S.plan), 'text/markdown');
function gait() {
  const box = $('gait'), msg = $('gaitmsg'); box.replaceChildren(); S.gait = null; msg.className = 'bad';
  let w; try { w = T.walk(S.mech, { pairs: +$('pairs').value }); } catch (e) { if (!known(e)) throw e; msg.textContent = e.message[0].toUpperCase() + e.message.slice(1) + '.'; return; }
  S.gait = w; if (!w.stands) { msg.textContent = 'It cannot stand: the shaft is never above its feet.'; return; }
  if (w.stands < 1) { msg.textContent = `It falls over: balanced for only ${Math.floor(100 * w.stands)}% of a turn. Add leg pairs.`; return; }
  msg.className = ''; msg.textContent = w.slip > 0.15 ? 'Its feet fight each other. A flatter foot path helps.' : '';
  for (const [k, v] of [['Distance per turn', `${Math.abs(w.stride).toFixed(1)} mm`], ['Body bobs', `${w.bob.toFixed(1)} mm`], ['Body rocks', `${w.rock.toFixed(1)}°`], ['Feet drag', `${(100 * w.slip).toFixed(1)}%`], ['Feet lift', `${w.lift.toFixed(1)} mm`], ['Balance margin', `${w.margin.toFixed(1)} mm`]]) box.append(el('dt', { textContent: k }), el('dd', { textContent: v }));
}
$('pairs').oninput = () => { $('pairsn').textContent = $('pairs').value; if (S.mech) gait(); };
const classic = (k) => { S.target = null; S.designs = []; S.pick = -1; $('find').disabled = true; stopWork(); list(); setMech(T.parseMech(T.LIBRARY[k])); hint(S.mech.title); };
$('usejansen').onclick = () => { classic('jansen'); fit(); };
for (const k of Object.keys(T.LIBRARY)) $('classic').append(el('option', { value: k, textContent: T.parseMech(T.LIBRARY[k]).title })); $('classic').onchange = () => { if ($('classic').value) classic($('classic').value); $('classic').value = ''; };
$('apply').onclick = () => { try { setMech(T.parseMech($('text').value), { text: false }); $('texterr').textContent = ''; S.pick = -1; list(); } catch (e) { if (!known(e)) throw e; $('texterr').textContent = e.message; } };
$('undo').onclick = () => { const [t, arc] = S.undo.pop(); setMech(T.parseMech(t), { arc, keepUndo: true }); S.pick = -1; list(); };
$('cognate').onclick = () => { try { const c = T.cognates(S.mech).list.find((q) => q.driven); if (!c) { hint('The other four-bars for this curve cannot be driven by a motor.', true); return; } setMech(c.mech); S.pick = -1; list(); hint('A different machine, the very same curve'); } catch (e) { if (!known(e)) throw e; hint(e.message, true); } };
$('savetext').onclick = () => S.mech && save('machine.txt', T.formatMech(S.mech), 'text/plain'); $('savepic').onclick = () => S.mech && S.an.ok && save('machine.svg', T.animatedSvg(S.mech, { target: S.target, closed: S.closed }), 'image/svg+xml');
const playLabel = () => { $('play').textContent = S.playing ? 'Pause' : 'Play'; $('play').setAttribute('aria-label', S.playing ? 'Pause' : 'Play'); };
$('play').onclick = () => { S.playing = !S.playing; playLabel(); }; $('crank').oninput = () => { S.turn = Math.min(0.9999, $('crank').value / 1000); S.playing = false; playLabel(); }; $('fit').onclick = fit;
new ResizeObserver(resize).observe(stage); resize(); playLabel(); setMech(T.parseMech(T.LIBRARY.hoeken)); tab('curve'); requestAnimationFrame(tick);
globalThis.studio = S; // handy in the console, and for the tests
})();
