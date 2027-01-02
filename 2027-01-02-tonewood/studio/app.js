(() => {
const T = Tonewood, $ = (id) => document.getElementById(id), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, INK = ['#1f6f8b', '#8a5a00', '#7a3b8f'], KEYS = 'awsedftgyhujkolp;';

// ---- workers
const url = URL.createObjectURL(new Blob([document.scripts[0].textContent], { type: 'text/javascript' })), waiting = new Map(); let ids = 0;
const crew = Array.from({ length: clamp((navigator.hardwareConcurrency || 4) - 1, 1, 4) }, () => { const w = new Worker(url); w.load = 0; w.onmessage = ({ data: { id, value, error } }) => { const q = waiting.get(id); waiting.delete(id); w.load--; error ? q.no(new Error(error)) : q.yes(value); }; return w; });
const ask = (op, args, pinned) => new Promise((yes, no) => { const w = pinned ? crew[0] : crew.reduce((a, b) => (b.load < a.load ? b : a)), id = ++ids; w.load++; waiting.set(id, { yes, no }); w.postMessage({ id, op, args }); });

// ---- state
let inst = null, sel = 0, run = 0, planks = {}, settled = false, advice = null, ring = new Map(), drag = null, hover = -1;
let practising = null;
const matOf = (b) => T.material(inst.settings.material, (practising && practising.bar === b ? practising.cal : planks[b.note])), bar = () => (practising && practising.bar) || inst.bars[sel];
const say = (t, bad) => { $('state').textContent = t; $('state').classList.toggle('bad', !!bad); };

// ---- sound
let ctx = null, out = null, playing = null;
function audio() { if (!ctx) { ctx = new AudioContext(); out = ctx.createDynamicsCompressor(); out.threshold.value = -10; out.connect(ctx.destination); } if (ctx.state === 'suspended') ctx.resume(); return ctx; }
function playSamples(x, rate = 44100, gain = 1) { const c = audio(), b = c.createBuffer(1, x.length, rate), s = c.createBufferSource(), g = c.createGain(); b.copyToChannel(x instanceof Float32Array ? x : Float32Array.from(x), 0); g.gain.value = gain; s.buffer = b; s.connect(g).connect(out); s.start(); return s; }
function ringing(parts, loud = 0.22) { const n = Math.ceil(44100 * clamp(Math.max(...parts.map((p) => p.ring)) * 5, 0.25, 5)), x = new Float64Array(n); T.strikeInto(x, 44100, 0, parts, loud); for (let i = 0; i < 600; i++) x[n - 1 - i] *= i / 600; return x; }
function strike(i, where = 0.5) {
  const b = i === sel ? bar() : inst.bars[i]; playSamples(ringing(T.voice(b, matOf(b), { mallet: $('mallet').value, tube: $('tubes').checked, strike: where }))); ring.set(i, performance.now()); animate();
}

// ---- the instrument from above
const topC = $('top'); let map = null;
const fit = (c) => { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1; if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height); return [g, r.width, r.height]; };
const TINT = { rosewood: [122, 46, 34], padauk: [168, 62, 30], bubinga: [140, 62, 48], purpleheart: [104, 44, 84], jatoba: [146, 70, 42], maple: [214, 176, 128], oak: [184, 142, 92], aluminium: [176, 186, 194], brass: [204, 168, 84], steel: [140, 152, 162] };
const shade = ([r, g, b], k) => `rgb(${[r, g, b].map((v) => Math.round(clamp(v * k, 0, 255))).join()})`;
const grainOf = new Map();
function grain(b, w, h, key) {
  const id = `${key}/${b.note}/${Math.round(w)}x${Math.round(h)}`; if (grainOf.has(id)) return grainOf.get(id); if (grainOf.size > 400) grainOf.clear();
  const d = devicePixelRatio || 1, c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * d)); c.height = Math.max(1, Math.round(h * d)); const g = c.getContext('2d'); g.scale(d, d); const rnd = T.dice(b.note * 7 + 1), t = TINT[key], wood = T.MATERIALS[key].wood, tone = wood ? 0.9 + 0.2 * rnd.u() : 1;
  const base = g.createLinearGradient(0, 0, w, 0); base.addColorStop(0, shade(t, tone * 0.72)); base.addColorStop(0.12, shade(t, tone * 1.16)); base.addColorStop(0.5, shade(t, tone)); base.addColorStop(0.9, shade(t, tone * 0.92)); base.addColorStop(1, shade(t, tone * 0.6)); g.fillStyle = base; g.fillRect(0, 0, w, h);
  const n = wood ? Math.round(w * 1.1) : Math.round(w * 2); for (let i = 0; i < n; i++) { const x = rnd.u() * w, a = rnd.u() * 6.3, s = wood ? w * 0.05 : 0; g.strokeStyle = rnd.u() < 0.6 ? `rgba(20,4,0,${wood ? 0.06 + 0.2 * rnd.u() : 0.05})` : `rgba(255,225,190,${wood ? 0.1 * rnd.u() : 0.14})`; g.lineWidth = 0.4 + rnd.u() * (wood ? 1.1 : 0.4); g.beginPath(); for (let y = 0; y <= h; y += Math.max(6, h / 12)) g.lineTo(x + s * Math.sin(a + y / h * 3) + s * 0.4 * Math.sin(a * 3 + y / h * 9), y); g.stroke(); }
  const sheen = g.createLinearGradient(0, 0, 0, h); sheen.addColorStop(0, 'rgba(255,255,255,.16)'); sheen.addColorStop(0.3, 'rgba(255,255,255,0)'); sheen.addColorStop(0.72, 'rgba(255,255,255,.1)'); sheen.addColorStop(1, 'rgba(0,0,0,.18)'); g.fillStyle = sheen; g.fillRect(0, 0, w, h); grainOf.set(id, c); return c;
}
function drawTop() {
  const [g, W, H] = fit(topC); if (!inst) return; const B = inst.bars, x0 = Math.min(...B.map((b) => b.cx - b.b / 2)), x1 = Math.max(...B.map((b) => b.cx + b.b / 2)), y0 = Math.min(...B.map((b) => b.y0)), y1 = Math.max(...B.map((b) => b.y0 + b.L));
  const k = Math.min((W - 72) / (x1 - x0), (H - 44) / (y1 - y0)), ox = (W - k * (x1 - x0)) / 2, oy = (H - 12 - k * (y1 - y0)) / 2, X = (x) => ox + (x - x0) * k, Y = (y) => oy + (y1 - y) * k; map = { k, X, Y };
  const key = inst.settings.material, P = T.posts(B, inst.settings), now = performance.now();
  for (const b of B) { const r = b.tube.d / 2 * k; g.fillStyle = 'rgba(29,39,48,.12)'; g.beginPath(); g.arc(X(b.cx), Y(b.y0 + b.L / 2), r, 0, 7); g.fill(); }
  B.forEach((b, i) => {
    const w = b.b * k, h = b.L * k, x = X(b.cx) - w / 2, y = Y(b.y0 + b.L), t = ring.has(i) ? (now - ring.get(i)) / 1000 : 9, dip = t < 0.35 && !calm ? 2.5 * Math.exp(-t * 9) * Math.cos(t * 40) : 0, r = Math.min(4, w * 0.12);
    g.save(); g.shadowColor = 'rgba(20,30,38,.42)'; g.shadowBlur = 9; g.shadowOffsetY = 6 - dip; g.shadowOffsetX = 2; g.fillStyle = '#333'; g.beginPath(); g.roundRect(x, y + dip, w, h, r); g.fill(); g.restore();
    g.save(); g.beginPath(); g.roundRect(x, y + dip, w, h, r); g.clip(); g.drawImage(grain(b, w, h, key), x, y + dip, w, h);
    if (t < 0.7) { g.fillStyle = `rgba(255,236,200,${0.34 * (1 - t / 0.7)})`; g.fillRect(x, y, w, h + 4); } else if (i === hover) { g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(x, y, w, h); } g.restore();
    if (i === sel) { g.strokeStyle = '#d8431f'; g.lineWidth = 2.5; g.beginPath(); g.roundRect(x - 2.5, y - 2.5 + dip, w + 5, h + 5, r + 2); g.stroke(); }
    if (!b.ok) { g.fillStyle = '#d8431f'; g.beginPath(); g.arc(x + w / 2, y + 12, 4, 0, 7); g.fill(); }
    if (w > 15) { const light = TINT[key][0] + TINT[key][1] > 330; g.fillStyle = light ? 'rgba(30,20,10,.8)' : 'rgba(255,240,225,.88)'; g.font = `600 ${clamp(w * 0.34, 9, 15)}px "Avenir Next", "Segoe UI", sans-serif`; g.textAlign = 'center'; g.fillText(b.name, x + w / 2, b.row ? y + Math.min(26, h * 0.14) : y + h - Math.min(14, h * 0.08)); }
  });
  for (const r of [0, 1]) for (const c of [0, 1]) { const line = P.filter((p) => p.row === r && p.cord === c); line.forEach((p) => { g.fillStyle = '#b08a35'; g.beginPath(); g.arc(X(p.x), Y(p.y), 2.4, 0, 7); g.fill(); g.fillStyle = '#efd48c'; g.beginPath(); g.arc(X(p.x) - 0.6, Y(p.y) - 0.7, 0.9, 0, 7); g.fill(); }); }
}
const barAt = (e) => { if (!map) return null; const r = topC.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; for (let i = 0; i < inst.bars.length; i++) { const b = inst.bars[i], px = (x - map.X(b.cx)) / map.k, py = (map.Y(b.y0) - y) / map.k; if (Math.abs(px) <= b.b / 2 && py >= 0 && py <= b.L) return { i, where: py / b.L }; } return null; };
topC.addEventListener('pointerdown', (e) => { const h = barAt(e); if (!h) return; choose(h.i); strike(h.i, h.where); });
topC.addEventListener('pointermove', (e) => { const h = barAt(e), i = h ? h.i : -1; if (i !== hover) { hover = i; drawTop(); } });
topC.addEventListener('pointerleave', () => { hover = -1; drawTop(); });
topC.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d && inst) { e.preventDefault(); choose(clamp(sel + d, 0, inst.bars.length - 1)); strike(sel); } if ((e.key === 'Enter' || e.key === ' ') && inst) { e.preventDefault(); strike(sel); } });
addEventListener('keydown', (e) => { if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !inst || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return; const k = KEYS.indexOf(e.key.toLowerCase()); if (k < 0) return; const base = Math.ceil(inst.bars[0].note / 12) * 12, i = inst.bars.findIndex((b) => b.note === base + k); if (i >= 0) { choose(i); strike(i); } });

// ---- the chosen bar from the side
const side = $('side'); let sv = null;
const touched = () => bar().dirty;
function live() { const b = bar(), m = T.bendingModes(T.beamOf(b, matOf(b)), 3); return { ...m, f: m.f.map((f, i) => f * Math.exp(b.fix[i] || 0)) }; }
let model = null;
function drawSide() {
  const [g, W, H] = fit(side); if (!inst) return; const b = bar(), pad = 30, kx = (W - 2 * pad) / b.L, kz = Math.min(kx * 4, 96 / b.H), y0 = 64, X = (x) => pad + x * kx, Z = (t) => y0 + t * kz; sv = { b, kx, kz, pad, y0 };
  const key = inst.settings.material, t = ring.has(sel) ? (performance.now() - ring.get(sel)) / 1000 : 9, sway = t < 1.6 && !calm ? 9 * Math.exp(-t * 2.6) : 0, m = model;
  const bend = (x) => { if (!sway) return 0; const q = x / b.L * (m.x.length - 1), i = Math.min(m.x.length - 2, Math.floor(q)); let s = 0; [1, 0.45, 0.22].forEach((a, k) => { const y = m.shape[k]; s += a * Math.exp(-t * k * 4) * Math.cos(t * 16 * [1, 2.6, 4.2][k]) * (y[i] + (y[i + 1] - y[i]) * (q - i)) / Math.max(...y.map(Math.abs)); }); return s * sway; };
  const N = 160; g.beginPath(); for (let i = 0; i <= N; i++) g.lineTo(X(i / N * b.L), Z(0) + bend(i / N * b.L)); for (let i = N; i >= 0; i--) { const x = i / N * b.L; g.lineTo(X(x), Z(T.thicknessAt(b.shape, b.L, x)) + bend(x)); } g.closePath();
  const f = g.createLinearGradient(0, Z(0), 0, Z(b.H)); f.addColorStop(0, shade(TINT[key], 1.15)); f.addColorStop(1, shade(TINT[key], 0.8)); g.fillStyle = f; g.fill();
  for (const o of b.holes) { g.fillStyle = '#f4f7f8'; g.beginPath(); g.ellipse(X(o.x), Z(b.H / 2) + bend(o.x), Math.max(2, o.d / 2 * kx), o.d / 2 * kz, 0, 0, 7); g.fill(); }
  // where each partial moves and where it is still
  m.shape.slice(0, Math.max(b.tuned, 1)).forEach((y, k) => { const s = 17 / Math.max(...y.map(Math.abs)); g.strokeStyle = INK[k]; g.lineWidth = 1.6; g.beginPath(); y.forEach((v, i) => g.lineTo(X(m.x[i]), 30 - v * s)); g.stroke(); });
  g.strokeStyle = '#9fabb4'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(0), 30); g.lineTo(X(b.L), 30); g.stroke();
  m.nodes[0].forEach((x) => { g.fillStyle = INK[0]; g.beginPath(); g.arc(X(x), 30, 3, 0, 7); g.fill(); });
  // handles
  g.font = '12px "Avenir Next", "Segoe UI", sans-serif'; g.textAlign = 'center';
  if (!advice) handles().forEach((h, i) => { const on = drag && drag.k === h.k; g.fillStyle = on ? '#d8431f' : '#fff'; g.strokeStyle = '#1d2730'; g.lineWidth = 1.5; g.beginPath(); g.arc(h.x, h.y, 6.5, 0, 7); g.fill(); g.stroke(); if (h.right && (i % 2 === 0 || on)) { g.fillStyle = '#1d2730'; g.fillText((h.t * 1000).toFixed(1), h.x, h.y + 21); } });
  else {
    const top = Math.max(1e-5, ...advice.spots.map((s) => s.depth));
    const tight = W < 560; for (const s of advice.spots) for (const sg of s.from === 0 ? [0] : [-1, 1]) { const a = sg === 0 ? -s.to : sg < 0 ? -s.to : s.from, c = sg === 0 ? s.to : sg < 0 ? -s.from : s.to, xs = Array.from({ length: 13 }, (_, i) => b.L / 2 + a + (c - a) * i / 12), thick = 4 + 12 * s.depth / top; g.fillStyle = '#d8431f'; g.beginPath(); xs.forEach((x) => g.lineTo(X(x), Z(T.thicknessAt(b.shape, b.L, x)) + 2)); xs.slice().reverse().forEach((x) => g.lineTo(X(x), Z(T.thicknessAt(b.shape, b.L, x)) + 2 + thick)); g.fill(); const mid = b.L / 2 + (a + c) / 2; g.fillStyle = '#a3230a'; g.fillText(s.depth < 3e-5 ? 'light' : (s.depth * 1000).toFixed(2), X(mid), Z(T.thicknessAt(b.shape, b.L, mid)) + 18 + thick + (tight && Math.round(s.from / (s.to - s.from)) % 2 ? 13 : 0)); }
    if (advice.trim) { g.fillStyle = '#d8431f'; const w = Math.max(4, advice.trim * kx); g.fillRect(X(0), Z(0) - 3, w, b.H * kz + 6); g.fillRect(X(b.L) - w, Z(0) - 3, w, b.H * kz + 6); }
  }
}
function handles() { const b = bar(), list = []; for (let k = 0; k < T.KNOBS; k += 1) for (const sg of k ? [1, -1] : [1]) { const s = k / (T.KNOBS + 1), x = b.L / 2 * (1 + sg * s * b.shape.reach), t = T.thicknessAt(b.shape, b.L, x); list.push({ k, right: sg > 0, x: sv.pad + x * sv.kx, y: sv.y0 + t * sv.kz, t }); } return list; }
side.addEventListener('pointerdown', (e) => { if (!inst || advice || !sv) return; const r = side.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = handles().map((q) => ({ ...q, d: Math.hypot(q.x - x, q.y - y) })).sort((a, b) => a.d - b.d)[0]; if (h.d > 26) { strike(sel, clamp((x - sv.pad) / sv.kx / bar().L, 0, 1)); return; } drag = { k: h.k, y, t: h.t }; side.setPointerCapture(e.pointerId); });
side.addEventListener('pointermove', (e) => {
  const r = side.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; if (!drag) { if (sv && inst) side.style.cursor = !advice && handles().some((q) => Math.hypot(q.x - x, q.y - y) < 14) ? 'ns-resize' : 'pointer'; return; }
  const b = bar(), want = clamp(drag.t + (y - drag.y) / sv.kz, b.H * 0.12, b.H), s = drag.k / (T.KNOBS + 1), now = T.thicknessAt(b.shape, b.L, b.L / 2 * (1 + s * b.shape.reach));
  const knobs = b.shape.knobs.slice(); knobs[drag.k] += (now - want) / (2 / 3); const shape = { ...b.shape, knobs }, all = T.profile(shape, b.L, 60); if (Math.min(...all) < b.H * 0.1 || Math.max(...all) > b.H * 1.0001) { const p = knobs.map((v, i) => (v + b.shape.knobs[i]) / 2), q = T.profile({ ...shape, knobs: p }, b.L, 60); if (Math.min(...q) < b.H * 0.1 || Math.max(...q) > b.H * 1.0001) return; shape.knobs = p; }
  inst.bars[sel] = { ...b, shape, dirty: true, partials: null, thin: Math.min(...all) }; showBar();
});
const drop = () => { if (!drag) return; drag = null; if (touched()) strike(sel); drawSide(); }; side.addEventListener('pointerup', drop); side.addEventListener('pointercancel', drop);

function showPartials(f, heard) {
  const b = bar(), box = $('partials'), R = b.targets; box.replaceChildren(...R.map((t, i) => {
    const c = f[i] ? T.cents(f[i], t) : null, row = document.createElement('div'); row.className = 'partial';
    const p = document.createElement('button'); p.type = 'button'; p.textContent = i ? `× ${+(t / b.f).toFixed(2)}` : b.name; p.style.borderLeftColor = INK[i]; p.title = 'Hear this partial alone'; p.onclick = () => playSamples(ringing([{ f: f[i] || t, amp: 1, ring: 0.5 }]));
    const hz = document.createElement('span'); hz.textContent = f[i] ? `${f[i].toFixed(1)} Hz` : 'not heard'; const G = document.createElement('div'); G.className = 'gauge'; if (c !== null) { const d = document.createElement('i'); d.style.left = `${50 + 48 * c / (Math.abs(c) + 25)}%`; d.style.background = INK[i]; G.append(d); }
    const o = document.createElement('span'); o.className = 'off'; o.textContent = c === null ? '' : Math.abs(c) < 0.5 ? 'in tune' : `${c > 0 ? '+' : '−'}${Math.abs(c).toFixed(Math.abs(c) < 10 ? 1 : 0)} cents`; row.append(p, hz, G, o); return row;
  })); box.dataset.heard = heard ? '1' : '';
}
function showBar() {
  const b = bar(); model = live(); $('barName').textContent = b.name; $('barFacts').textContent = `${(b.L * 1000).toFixed(1)} × ${(b.b * 1000).toFixed(1)} × ${(b.H * 1000).toFixed(1)} mm, ${(b.thin * 1000).toFixed(1)} mm at its thinnest${practising && practising.bar === b ? ', practice bar' : planks[b.note] ? ', for your own plank' : ''}`;
  $('retune').hidden = !b.dirty; $('sideHint').textContent = advice ? (advice.done ? 'Nothing left to sand.' : advice.trim ? 'Red: cut off.' : 'Red: sand here, on the underside. Depths in mm.') : 'Side view, thickness drawn larger than life. Drag a handle to carve, and hear what it does.';
  if (!advice) showPartials(b.partials && !b.dirty ? b.partials : model.f); drawSide(); drawTop();
}
const clearBench = () => { advice = null; practising = null; $('advice').replaceChildren(); $('spectrum').hidden = true; $('sand').disabled = true; $('saw').textContent = 'Saw a bar'; };
function choose(i) { if (i === sel && model) return; sel = i; clearBench(); showBar(); }
$('retune').onclick = async () => { const b = bar(), i = sel, r = run; $('retune').disabled = true; try { const s = inst.settings, mat = matOf(b), q = T.makeBar(b.note, s, mat, { near: b.near, b: b.b, slopes: b.holes.map((o) => o.slope), fix: b.fix }); const done = await ask('refine', [{ ...b, ...q, dirty: false }, s, mat]); if (r !== run) return; inst.bars[i] = done; if (sel === i) { showBar(); strike(i); } } catch (e) { say(e.message, true); } finally { $('retune').disabled = false; } };

let moving = 0; function animate() { if (moving) return; const step = () => { const now = performance.now(); let busy = false; for (const [i, t] of ring) if (now - t < 1700) busy = true; else ring.delete(i); drawTop(); drawSide(); moving = busy ? requestAnimationFrame(step) : 0; }; moving = requestAnimationFrame(step); }

// ---- designing
const options = () => ({ material: $('material').value, tuning: $('tuning').value, H: +$('thick').value / 1000, wide: +$('wide').value / 1000, narrow: +$('narrow').value / 1000, hole: +$('hole').value / 1000, a4: +$('a4').value });
async function design(keep) {
  const r = ++run; settled = false; $('save').disabled = true; if (!keep) planks = {}; const note = inst ? bar().note : 60, a = +$('from').value, z = +$('to').value;
  try {
    const o = options(); T.settings(o); if (z < a) throw new Error('the highest note is below the lowest'); const notes = Array.from({ length: z - a + 1 }, (_, i) => a + i); say('Shaping the bars');
    const got = await ask('design', [notes, o, planks]); if (r !== run) return; inst = got; sel = Math.max(0, inst.bars.findIndex((b) => b.note === note)); clearBench(); showBar();
    let n = 0; await Promise.all(inst.bars.map(async (b, i) => { const done = await ask('refine', [b, inst.settings, matOf(b)]); if (r !== run) return; if (!inst.bars[i].dirty) inst.bars[i] = done; say(`Checking in three dimensions, ${++n} of ${inst.bars.length}`); if (i === sel && !advice && !drag) showBar(); }));
    if (r !== run) return; settled = true; $('save').disabled = false; drawTop(); ready();
  } catch (e) { if (r === run) { settled = false; say(`${e.message[0].toUpperCase()}${e.message.slice(1)}.`, true); } }
}
function ready() {
  const bad = inst.bars.filter((b) => !b.ok), less = inst.bars.filter((b) => b.ok && b.tuned < b.asked);
    say(bad.length ? `No shape of this blank puts ${bad.map((b) => b.name).join(', ')} in tune. Try another thickness.` : less.length ? `In tune, but ${less.map((b) => b.name).join(', ')} got fewer overtones than asked.` : `${inst.bars.length} bars in tune. Click them, or use the keys A to K.`, bad.length);
}
let soon = 0; const later = () => { $('thickOut').textContent = `${$('thick').value} mm`; clearTimeout(soon); soon = setTimeout(design, 350); };
$('plan').addEventListener('input', (e) => { if (e.target.id === 'material') { const m = T.MATERIALS[e.target.value]; $('thick').value = m.wood ? 21 : 12.5; $('tuning').value = m.wood ? 'marimba' : 'vibraphone'; } later(); }); $('plan').addEventListener('submit', (e) => e.preventDefault());

$('tune').onclick = async () => {
  if (playing) { playing.stop(); return; } if (!inst) return; audio(); $('tune').disabled = true;
  try { const t = T.TUNES.ode, r = await ask('perform', [inst, inst.bars.map(matOf), t.text, { bpm: t.bpm, mallet: $('mallet').value, tube: $('tubes').checked }]); playing = playSamples(r.samples); $('tune').textContent = 'Stop'; const have = new Map(inst.bars.map((b, i) => [b.note, i])), timers = T.parseTune(t.text).events.map((e) => setTimeout(() => { for (const n of e.notes) { const i = [0, 12, -12, 24, -24, 36, -36].map((d) => have.get(n + d)).find((q) => q !== undefined); if (i !== undefined) ring.set(i, performance.now()); } animate(); }, e.t * 60000 / t.bpm + 50)); playing.onended = () => { timers.forEach(clearTimeout); playing = null; $('tune').textContent = 'Play a tune'; }; } catch (e) { say(e.message, true); } finally { $('tune').disabled = false; }
};
const give = (data, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000); };
$('save').onclick = async () => { const changed = inst.bars.filter((b) => b.dirty); if (changed.length) { say(`${changed.map((b) => b.name).join(', ')} changed by hand: put back in tune first.`, true); return; } $('save').disabled = true; say('Writing files'); try { give(await ask('files', [{ ...inst, planks }, T.material(inst.settings.material)]), 'tonewood.zip'); say('Templates, 3-D models, tables and frame plan downloaded.'); } catch (e) { say(e.message, true); } finally { $('save').disabled = !settled; } };

// ---- the bench
const tabs = { tabPractice: 'practice', tabReal: 'real', tabPlank: 'plank' }; for (const t in tabs) $(t).onclick = () => { for (const q in tabs) { $(q).setAttribute('aria-selected', q === t); $(tabs[q]).hidden = q !== t; } clearBench(); showBar(); };
let seen = null;
function drawHeard(h, aims) {
  seen = [h, aims]; const c = $('spectrum'); c.hidden = false; const [g, W, H] = fit(c), lo = Math.log(50), hi = Math.log(12000), X = (f) => 8 + (Math.log(f) - lo) / (hi - lo) * (W - 16); g.font = '11px "Avenir Next", "Segoe UI", sans-serif'; g.textAlign = 'center'; g.strokeStyle = '#c5ced4'; g.beginPath(); g.moveTo(0, H - 18); g.lineTo(W, H - 18); g.stroke(); g.fillStyle = '#5b6873'; for (const f of [100, 1000, 10000]) g.fillText(f < 1000 ? f : `${f / 1000}k Hz`, clamp(X(f), 12, W - 18), H - 4);
  (aims || []).forEach((f, i) => { g.strokeStyle = INK[i]; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(f), 4); g.lineTo(X(f), H - 18); g.stroke(); g.setLineDash([]); });
  for (const p of h.partials) { const i = h.picked.findIndex((q) => q && q.f === p.f), y = (1 + clamp(p.level, -60, 0) / 60) * (H - 34); g.fillStyle = i >= 0 ? INK[i] : '#9fabb4'; g.fillRect(X(p.f) - (i >= 0 ? 2 : 1), H - 18 - y, i >= 0 ? 4 : 2, y); }
}
const line = (t, cls) => { const p = document.createElement('p'); p.textContent = t; if (cls) p.className = cls; return p; };
const trouble = (e) => { advice = null; $('spectrum').hidden = true; $('advice').replaceChildren(line(`${e.message[0].toUpperCase()}${e.message.slice(1)}.`.replace('?.', '?'), 'bad')); showBar(); };
function showAdvice(r, log) {
  advice = r.advice; drawHeard(r.heard, bar().targets); showPartials(r.heard.picked.map((p) => p && p.f), true); const box = $('advice'), ol = document.createElement('ol'); for (const w of r.advice.words) { const li = document.createElement('li'); li.textContent = w[0].toUpperCase() + w.slice(1); ol.append(li); }
  box.replaceChildren(...(log || []).map((t) => line(t, 'log')), r.advice.done ? line(r.advice.words[0][0].toUpperCase() + r.advice.words[0].slice(1), r.advice.missing.length ? '' : 'good') : ol); showBar();
}
const offs = (a) => a.off.map((c) => (c === null ? '–' : `${c >= 0 ? '+' : '−'}${Math.abs(c).toFixed(0)}`)).join(', ');
async function tapPractice() { const me = practising, r = await ask('tap', [], true); if (me !== practising) return; playSamples(r.samples.slice(0, 44100), 44100, 1.6); ring.set(sel, performance.now() + 180); me.log.push(`${me.log.length > 1 ? `After sanding ${me.log.length - 1}` : 'From the saw'}: ${offs(r.advice)} cents`); showAdvice(r, me.log); animate(); const stuck = !r.advice.done && !r.advice.spots.length && !r.advice.trim; $('sand').disabled = r.advice.done || stuck; $('saw').textContent = r.advice.done || stuck ? 'Saw another' : 'Start over'; }
let seed = Math.floor(Math.random() * 1e6);
$('saw').onclick = async () => { const b = bar(); if (b.dirty || !b.ok || !b.partials) { trouble(new Error(b.dirty ? 'this bar was changed by hand: put it back in tune first' : 'this bar is not ready yet')); return; } clearBench(); audio(); practising = { log: [] }; $('saw').disabled = true; $('advice').replaceChildren(line('Measuring the plank, designing, sawing')); try { const me = practising, r = await ask('practice', [b, inst.settings, ++seed], true); if (me !== practising) return; me.bar = r.bar; me.cal = r.cal; me.log.push(`The plank was tapped first: ${(r.cal.E / 1e9).toFixed(1)} GPa (book ${(T.MATERIALS[inst.settings.material].E / 1e9).toFixed(1)}). The bar was cut ${(r.bar.L * 1000).toFixed(0)} mm long to suit.`); await tapPractice(); } catch (e) { trouble(e); } finally { $('saw').disabled = false; } };
$('sand').onclick = async () => { $('sand').disabled = true; try { await ask('sand', [], true); await tapPractice(); } catch (e) { trouble(e); } };
async function record() { if (!navigator.mediaDevices) throw new Error('this browser gives no microphone here: open a recording instead'); let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch { throw new Error('no microphone: allow it in the browser, or open a recording instead'); } const c = audio(), src = c.createMediaStreamSource(s), node = c.createScriptProcessor(4096, 1, 1), got = []; node.onaudioprocess = (e) => got.push(e.inputBuffer.getChannelData(0).slice()); src.connect(node); node.connect(c.destination); await new Promise((ok) => setTimeout(ok, 4000)); src.disconnect(); node.disconnect(); s.getTracks().forEach((t) => t.stop()); const x = new Float32Array(got.length * 4096); got.forEach((g, i) => x.set(g, i * 4096)); return { samples: x, rate: c.sampleRate }; }
async function open(file) { const bytes = await file.arrayBuffer(); try { return T.readWav(new Uint8Array(bytes)); } catch (e) { try { const b = await audio().decodeAudioData(bytes); return { samples: b.getChannelData(0), rate: b.sampleRate }; } catch { throw e.message.includes('not a WAV') ? new Error('this file is not a recording this browser can read') : e; } } }
async function bench(get, use, button) { const old = button && button.textContent; clearBench(); if (button) { button.disabled = true; button.textContent = 'Listening: tap now'; } try { const wav = await get(); $('advice').replaceChildren(line('Working it out')); await use(wav); } catch (e) { trouble(e); } finally { if (button) { button.disabled = false; button.textContent = old; } } }
const useBar = async (wav) => { const i = sel, r = await ask('hearBar', [wav, bar(), matOf(bar()), +$('ends').value / 1000]); if (i === sel) showAdvice(r); };
const usePlank = async (wav) => { const v = ['pL', 'pB', 'pH', 'pM'].map((i) => +$(i).value / 1000); if (!v.every((x) => x > 0)) throw new Error('fill in the length, width, thickness and weight first'); const size = { L: v[0], b: v[1], h: v[2], mass: v[3] }, note = bar().note, r = await ask('hearPlank', [wav, size, inst.settings.material]), m = T.MATERIALS[inst.settings.material];
  planks = { ...planks, [note]: { E: r.cal.E, G: r.cal.G, rho: r.cal.rho } }; await design(true); drawHeard(r.heard); const b = bar(); $('advice').replaceChildren(line(`Stiffness ${(r.cal.E / 1e9).toFixed(1)} GPa (book ${(m.E / 1e9).toFixed(1)}), density ${r.cal.rho.toFixed(0)} kg/m³ (book ${m.rho}).`), line(`${b.name} is now ${(b.L * 1000).toFixed(1)} mm long, made for this plank.`, 'good'), ...(size.L < b.L || size.b < b.b - 1e-4 || size.h < b.H - 1e-4 ? [line('The plank is too small for this bar.', 'bad')] : [])); };
$('micBar').onclick = () => bench(record, useBar, $('micBar')); $('micPlank').onclick = () => bench(record, usePlank, $('micPlank'));
for (const [id, use] of [['fileBar', useBar], ['filePlank', usePlank]]) $(id).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) bench(() => open(f), use); };

// ---- start
for (const id of ['from', 'to']) for (let n = 36; n <= 108; n++) $(id).append(new Option(T.noteName(n), n)); $('from').value = 60; $('to').value = 96;
for (const [k, m] of Object.entries(T.MATERIALS)) $('material').append(new Option(m.name, k)); $('thickOut').textContent = '21 mm';
new ResizeObserver(() => { drawTop(); if (model) drawSide(); if (seen && !$('spectrum').hidden) drawHeard(...seen); }).observe(document.body);
window.studio = { get inst() { return inst; }, get settled() { return settled; }, get sel() { return sel; }, get advice() { return advice; }, get sv() { return sv; }, handles, choose };
if (T.READY) { inst = T.READY; settled = true; showBar(); ready(); } else design();
})();
