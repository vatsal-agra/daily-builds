// Shockwave live visualizer. It runs the same engine as the CLI (../src) in the browser.

import { Simulation } from '../src/sim.js';
import { PRESETS, eqFlow, stringStability, capacity } from '../src/idm.js';
import { ringScenario, highwayScenario, gridScenario, SUGIYAMA_PARAMS } from '../src/scenarios.js';
import { speedColor } from '../src/svg.js';
import { waveSpeed, spaceTime } from '../src/detectors.js';

const $ = sel => document.querySelector(sel);
const road = $('#road'), stCanvas = $('#spacetime'), fdCanvas = $('#fd');

// ------------------------------------------------------------ scenario definitions

const SCENARIOS = {
  ring: {
    blurb: 'Twenty-two cars on a 230 m circle, as in Sugiyama et al. (2008). There is no bottleneck, yet tiny fluctuations grow into a stop-and-go wave that rolls backwards against the traffic.',
    hint: 'Tip: click a car to make its driver tap the brakes.',
    controls: [
      { key: 'N', label: 'Vehicles', min: 5, max: 45, step: 1, value: 22, fmt: v => v },
      { key: 'length', label: 'Circumference', min: 150, max: 600, step: 10, value: 230, fmt: v => `${v} m` },
      { key: 'T', label: 'Time headway T', min: 0.4, max: 2.0, step: 0.1, value: SUGIYAMA_PARAMS.T, fmt: v => `${(+v).toFixed(1)} s` },
      { key: 'a', label: 'Max acceleration a', min: 0.3, max: 3, step: 0.1, value: SUGIYAMA_PARAMS.a, fmt: v => `${(+v).toFixed(1)} m/s²` },
      { key: 'noise', label: 'Driver noise', min: 0, max: 0.6, step: 0.05, value: 0.15, fmt: v => (+v).toFixed(2) },
    ],
    build(o) {
      const params = { ...SUGIYAMA_PARAMS, T: +o.T, a: +o.a };
      const maxN = Math.floor(+o.length / (params.len + params.s0 + 0.5));
      const N = Math.min(+o.N, maxN);
      return { spec: ringScenario({ N, length: +o.length, params, noise: +o.noise }), params, extent: +o.length, linkId: 'ring', clampedN: N < +o.N ? N : null };
    },
  },
  highway: {
    blurb: 'A two-lane motorway with an on-ramp at 1.8–2.1 km. Merging cars squeeze into the right lane. Once demand is high enough, the merge zone breaks down and congestion spreads upstream.',
    hint: 'The road is drawn in three 1 km rows (left → right, top → bottom). Try closing a lane or sending a slow truck.',
    controls: [
      { key: 'mainRate', label: 'Mainline demand', min: 500, max: 4000, step: 100, value: 2600, fmt: v => `${v} veh/h` },
      { key: 'rampRate', label: 'Ramp demand', min: 0, max: 1200, step: 50, value: 700, fmt: v => `${v} veh/h` },
      { key: 'truckFraction', label: 'Trucks', min: 0, max: 0.4, step: 0.02, value: 0.1, fmt: v => `${Math.round(v * 100)}%` },
      { key: 'politeness', label: 'MOBIL politeness p', min: 0, max: 1, step: 0.05, value: 0.2, fmt: v => (+v).toFixed(2) },
    ],
    actions: [
      { id: 'close', label: 'Close left lane at 2.4 km', toggle: true },
      { id: 'truck', label: 'Send a 50 km/h truck' },
    ],
    build(o) {
      const spec = highwayScenario({ mainRate: +o.mainRate, rampRate: +o.rampRate, truckFraction: +o.truckFraction });
      spec.mobil = { politeness: +o.politeness };
      spec.closures = [{ link: 'main', lane: 2, start: 2400, end: 2550, from: Infinity }];
      return { spec, params: PRESETS.car, extent: 3000, linkId: 'main' };
    },
  },
  grid: {
    blurb: 'A 3×3 grid of signalised junctions. Each approach gets its own green phase. Compare fixed-time, Webster, actuated and max-pressure control on the same arrivals (same seed).',
    hint: 'Coloured dots are the signal heads, one per approach: only one approach per junction is ever green.',
    controls: [
      { key: 'controller', label: 'Signal controller', type: 'select', options: ['fixed', 'webster', 'actuated', 'maxpressure'], value: 'actuated' },
      { key: 'rate', label: 'Demand per entry', min: 20, max: 250, step: 10, value: 120, fmt: v => `${v} veh/h` },
      { key: 'ewFactor', label: 'East–west multiplier', min: 0.5, max: 4, step: 0.25, value: 2, fmt: v => `×${(+v).toFixed(2)}` },
    ],
    build(o) {
      return { spec: gridScenario({ controller: o.controller, rate: +o.rate, ewFactor: +o.ewFactor }), params: PRESETS.city, extent: null, linkId: null };
    },
  },
};

// ------------------------------------------------------------ state

const state = {
  scn: 'ring', opts: {}, sim: null, meta: null, playing: true, speed: 4, seed: 1,
  stRowsAt: 0, stLastT: 0, fdPoints: [], series: [], traj: [], wave: null, lastWaveAt: 0,
  geom: null, closeOn: false,
};

function readOpts(scn) {
  const o = {};
  for (const c of SCENARIOS[scn].controls) o[c.key] = c.value;
  return o;
}

function rebuild() {
  const def = SCENARIOS[state.scn];
  let built;
  try {
    built = def.build(state.opts);
  } catch (e) {
    $('#hint').textContent = `Cannot build scenario: ${e.message}`;
    return;
  }
  state.meta = built;
  state.sim = new Simulation(built.spec, { seed: state.seed });
  state.fdPoints = []; state.series = []; state.traj = []; state.wave = null; state.lastWaveAt = 0; state.stLastT = 0;
  state.closeOn = false;
  $('#hint').textContent = built.clampedN ? `Only ${built.clampedN} vehicles fit on ${state.opts.length} m, so N is clamped.` : def.hint;
  clearSpacetime();
  layoutGeometry();
  renderActions();
}

// ------------------------------------------------------------ UI construction

function renderControls() {
  const box = $('#controls');
  box.innerHTML = '';
  for (const c of SCENARIOS[state.scn].controls) {
    const wrap = document.createElement('div');
    wrap.className = 'ctl';
    const id = `ctl-${c.key}`;
    if (c.type === 'select') {
      wrap.innerHTML = `<label for="${id}">${c.label}</label><select id="${id}">${c.options.map(o => `<option ${o === state.opts[c.key] ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
      wrap.querySelector('select').addEventListener('change', e => { state.opts[c.key] = e.target.value; rebuild(); });
    } else {
      wrap.innerHTML = `<label for="${id}">${c.label}<output>${c.fmt(state.opts[c.key])}</output></label><input id="${id}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${state.opts[c.key]}">`;
      const input = wrap.querySelector('input'), out = wrap.querySelector('output');
      input.addEventListener('input', () => { out.textContent = c.fmt(input.value); });
      input.addEventListener('change', () => { state.opts[c.key] = input.value; rebuild(); });
    }
    box.appendChild(wrap);
  }
}

function renderActions() {
  const box = $('#actions');
  box.innerHTML = '';
  const all = state.scn === 'ring' ? [{ id: 'brake', label: 'Tap the brakes (random car)' }] : (SCENARIOS[state.scn].actions ?? []);
  for (const a of all) {
    const b = document.createElement('button');
    b.className = 'btn' + (a.toggle ? ' danger' : '');
    b.textContent = a.label;
    b.addEventListener('click', () => doAction(a.id, b));
    box.appendChild(b);
  }
}

function doAction(id, btn) {
  const sim = state.sim;
  if (id === 'brake') {
    const cars = [...sim.vehicles];
    if (cars.length) brakeCar(cars[Math.floor(Math.random() * cars.length)]);
  } else if (id === 'close') {
    state.closeOn = !state.closeOn;
    const c = sim.closures[0];
    c.from = state.closeOn ? sim.t : Infinity;
    c.until = Infinity;
    btn.classList.toggle('on', state.closeOn);
    btn.textContent = state.closeOn ? 'Reopen left lane' : 'Close left lane at 2.4 km';
  } else if (id === 'truck') {
    sim.bottlenecks.push({ link: 'main', lane: 1, pos: 100, at: sim.t, v0: 50 / 3.6, type: 'truck', done: false });
    $('#hint').textContent = 'A slow truck entered the right lane near the start. Watch the platoon form behind it.';
  }
}

function brakeCar(v) { v.v *= 0.25; v.flash = 40; }

function setScenario(scn) {
  state.scn = scn;
  state.opts = readOpts(scn);
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.scn === scn));
  $('#blurb').textContent = SCENARIOS[scn].blurb;
  $('#st-title').textContent = scn === 'grid' ? 'Network state over time' : 'Space-time diagram';
  $('#fd-title').textContent = scn === 'grid' ? 'Delay per arrival' : 'Fundamental diagram';
  renderControls();
  rebuild();
}

// ------------------------------------------------------------ canvas helpers

function fitCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function carColor(v) {
  const vmax = Math.min(v.p.v0, v.link?.speedLimit ?? Infinity);
  return speedColor(v.v / vmax);
}

function drawCar(ctx, x, y, angle, lenPx, widPx, v) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  ctx.fillStyle = carColor(v);
  roundRect(ctx, -lenPx, -widPx / 2, lenPx, widPx, Math.min(2.5, widPx / 3));
  ctx.fill();
  if (v.type === 'truck' || v.bottleneck) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(-lenPx * 0.82, -widPx / 2 + 1, lenPx * 0.06, widPx - 2); }
  if (v.flash > 0) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); v.flash--; }
  ctx.restore();
}

// ------------------------------------------------------------ geometry per scenario

function layoutGeometry() {
  const { w, h } = fitCanvas(road);
  const sim = state.sim;
  if (state.scn === 'ring') {
    const L = sim.net.links.get('ring').length;
    const r = Math.min(w, h) * 0.38;
    state.geom = { cx: w / 2, cy: h / 2, r, pxPerM: (2 * Math.PI * r) / L };
  } else if (state.scn === 'highway') {
    const margin = 36, rowLen = 1000;
    const pxPerM = (w - 2 * margin) / rowLen;
    const laneH = Math.max(7, Math.min(15, h / 24));
    const rowH = (h - 40) / 3;
    state.geom = { margin, rowLen, pxPerM, laneH, rowH, top: 34 };
  } else {
    const b = sim.net.bounds();
    const pad = 26;
    const s = Math.min((w - 2 * pad) / (b.x1 - b.x0), (h - 2 * pad) / (b.y1 - b.y0));
    state.geom = { s, ox: (w - s * (b.x1 - b.x0)) / 2 - s * b.x0, oy: (h - s * (b.y1 - b.y0)) / 2 - s * b.y0 };
  }
}

function hwPoint(pos, lane) {
  const g = state.geom;
  const row = Math.min(2, Math.floor(pos / g.rowLen));
  const x = g.margin + (pos - row * g.rowLen) * g.pxPerM;
  const roadTop = g.top + row * g.rowH;
  // lane 2 (left) on top, lane 0 (acceleration lane) at the bottom
  const y = roadTop + (2 - lane + 0.5) * g.laneH;
  return { x, y, row };
}

function gridPoint(link, pos, offsetPx) {
  const g = state.geom, geo = link.geom;
  const x0 = g.ox + g.s * geo.x0, y0 = g.oy + g.s * geo.y0, x1 = g.ox + g.s * geo.x1, y1 = g.oy + g.s * geo.y1;
  const L = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
  const f = Math.min(1, Math.max(0, pos / link.length));
  return { x: x0 + (x1 - x0) * f - uy * offsetPx, y: y0 + (y1 - y0) * f + ux * offsetPx, angle: Math.atan2(uy, ux), ux, uy, L };
}

// ------------------------------------------------------------ drawing

function drawRing(ctx, w, h) {
  const g = state.geom, sim = state.sim;
  const link = sim.net.links.get('ring');
  ctx.lineWidth = 22; ctx.strokeStyle = '#232a33';
  ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r, 0, 2 * Math.PI); ctx.stroke();
  ctx.lineWidth = 1; ctx.strokeStyle = '#3a4554'; ctx.setLineDash([6, 8]);
  ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r + 11, 0, 2 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r - 11, 0, 2 * Math.PI); ctx.stroke();
  ctx.setLineDash([]);
  const lenPx = 5 * g.pxPerM;
  for (const v of sim.vehicles) {
    const th = (v.pos / link.length) * 2 * Math.PI;
    drawCar(ctx, g.cx + g.r * Math.cos(th), g.cy + g.r * Math.sin(th), th + Math.PI / 2, Math.max(4, lenPx * (v.len / 5)), 11, v);
  }
  // centre read-out
  const speeds = [...sim.vehicles].map(v => v.v * 3.6);
  const mean = speeds.reduce((a, b) => a + b, 0) / Math.max(1, speeds.length);
  ctx.fillStyle = '#e6edf3'; ctx.textAlign = 'center';
  ctx.font = '600 34px ui-monospace, Menlo, monospace';
  ctx.fillText(mean.toFixed(1), g.cx, g.cy + 4);
  ctx.font = '12px system-ui, sans-serif'; ctx.fillStyle = '#8b98a8';
  ctx.fillText('mean speed, km/h', g.cx, g.cy + 24);
  const st = stringStability(state.meta.params, link.count() / link.length);
  ctx.fillStyle = st.stable ? '#2fb38a' : '#f5b942';
  ctx.fillText(st.stable ? 'linearly string-stable' : 'string-unstable: expect jams', g.cx, g.cy - 34);
}

function drawHighway(ctx, w, h) {
  const g = state.geom, sim = state.sim;
  const link = sim.net.links.get('main');
  ctx.font = '11px system-ui, sans-serif';
  for (let row = 0; row < 3; row++) {
    const top = g.top + row * g.rowH;
    const x0 = g.margin, x1 = g.margin + g.rowLen * g.pxPerM;
    ctx.fillStyle = '#232a33';
    ctx.fillRect(x0, top, x1 - x0, 2 * g.laneH);
    // acceleration lane segment(s)
    const ms = link.merge.start, me = link.merge.end;
    const a = Math.max(ms, row * g.rowLen), b = Math.min(me, (row + 1) * g.rowLen);
    if (b > a) {
      ctx.fillStyle = '#2a3340';
      ctx.fillRect(g.margin + (a - row * g.rowLen) * g.pxPerM, top + 2 * g.laneH, (b - a) * g.pxPerM, g.laneH);
      if (a === ms) { // the ramp stub
        ctx.strokeStyle = '#2a3340'; ctx.lineWidth = g.laneH;
        const xs = g.margin + (a - row * g.rowLen) * g.pxPerM;
        ctx.beginPath(); ctx.moveTo(xs - 40, top + 2 * g.laneH + g.laneH * 3.2); ctx.lineTo(xs + 6, top + 2.5 * g.laneH); ctx.stroke();
        ctx.fillStyle = '#8b98a8'; ctx.fillText('on-ramp', xs - 46, top + 2 * g.laneH + g.laneH * 4.8);
      }
    }
    // lane divider
    ctx.strokeStyle = '#5a6574'; ctx.lineWidth = 1; ctx.setLineDash([8, 10]);
    ctx.beginPath(); ctx.moveTo(x0, top + g.laneH); ctx.lineTo(x1, top + g.laneH); ctx.stroke(); ctx.setLineDash([]);
    // closure
    for (const c of sim.closures) if (c.active) {
      const ca = Math.max(c.start, row * g.rowLen), cb = Math.min(c.end, (row + 1) * g.rowLen);
      if (cb > ca) {
        const y = top + (2 - c.lane) * g.laneH;
        ctx.fillStyle = 'rgba(224,66,79,0.35)'; ctx.fillRect(g.margin + (ca - row * g.rowLen) * g.pxPerM, y, (cb - ca) * g.pxPerM, g.laneH);
        ctx.fillStyle = '#e0424f'; ctx.fillText('closed', g.margin + (ca - row * g.rowLen) * g.pxPerM, y - 3);
      }
    }
    ctx.fillStyle = '#8b98a8';
    ctx.fillText(`${row}–${row + 1} km →`, x0, top - 5);
  }
  const lenScale = g.pxPerM;
  for (const v of sim.vehicles) {
    const p = hwPoint(v.pos, v.lane);
    drawCar(ctx, p.x, p.y, 0, Math.max(3, v.len * lenScale), g.laneH - 3, v);
  }
}

function drawGrid(ctx, w, h) {
  const g = state.geom, sim = state.sim;
  // roads
  ctx.lineCap = 'round';
  for (const l of sim.net.links.values()) {
    if (l.from > l.to) continue; // draw each two-way pair once
    const a = gridPoint(l, 0, 0), b = gridPoint(l, l.length, 0);
    ctx.strokeStyle = '#232a33'; ctx.lineWidth = 18;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = '#4b5563'; ctx.lineWidth = 1; ctx.setLineDash([6, 7]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
  }
  // junction boxes
  for (const n of sim.net.nodes.values()) {
    if (n.kind !== 'signal') continue;
    const x = g.ox + g.s * n.x, y = g.oy + g.s * n.y;
    ctx.fillStyle = '#29313c'; ctx.fillRect(x - 10, y - 10, 20, 20);
  }
  // vehicles
  const off = 4.5;
  for (const v of sim.vehicles) {
    const p = gridPoint(v.link, v.pos, off);
    drawCar(ctx, p.x, p.y, p.angle, Math.max(4, v.len * g.s), 6, v);
  }
  // signal heads
  for (const c of sim.controllers.values()) {
    for (const a of c.approaches) {
      const p = gridPoint(a, a.length - 11 / g.s, off + 7);
      const asp = c.aspect(a.id);
      ctx.fillStyle = asp === 'green' ? '#2fb38a' : asp === 'amber' ? '#f5b942' : '#e0424f';
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.2, 0, 2 * Math.PI); ctx.fill();
    }
  }
}

function drawRoad() {
  const { ctx, w, h } = fitCanvas(road);
  ctx.clearRect(0, 0, w, h);
  if (state.scn === 'ring') drawRing(ctx, w, h);
  else if (state.scn === 'highway') drawHighway(ctx, w, h);
  else drawGrid(ctx, w, h);
}

// ------------------------------------------------------------ space-time diagram

// The scrolling diagram is kept as an ImageData (one pixel per bin per 0.5 s row), shifted
// with copyWithin and blitted scaled. Drawing a canvas onto itself does not scroll reliably.
const ST_ROWS = 240, ST_COLS = 160;
let stData = null;
const stBuf = document.createElement('canvas');
stBuf.width = ST_COLS; stBuf.height = ST_ROWS;
function clearSpacetime() {
  stData = new ImageData(ST_COLS, ST_ROWS);
  for (let i = 0; i < stData.data.length; i += 4) { stData.data[i] = 14; stData.data[i + 1] = 20; stData.data[i + 2] = 27; stData.data[i + 3] = 255; }
}

function parseRgb(str) { const m = str.match(/\d+/g); return [+m[0], +m[1], +m[2]]; }

function addSpacetimeRow() {
  const sim = state.sim, meta = state.meta;
  if (!meta.linkId || !stData) return;
  const link = sim.net.links.get(meta.linkId);
  const nx = ST_COLS;
  const sum = new Float64Array(nx), cnt = new Uint16Array(nx);
  for (const lane of link.vehicles) for (const v of lane) {
    if (state.scn === 'highway' && v.lane === 0) continue; // through lanes only
    const i = Math.min(nx - 1, Math.floor((v.pos / meta.extent) * nx));
    // spread a car over the bins it covers, so a sparse ring still paints a solid band
    const span = Math.max(1, Math.round((v.len / meta.extent) * nx));
    for (let k = 0; k < span; k++) { const j = state.scn === 'ring' ? (i - k + nx) % nx : i - k; if (j >= 0) { sum[j] += v.v; cnt[j]++; } }
  }
  const d = stData.data, rowBytes = nx * 4;
  d.copyWithin(0, rowBytes); // scroll up one row
  const vmax = Math.min(meta.params.v0, link.speedLimit);
  const base = (ST_ROWS - 1) * rowBytes;
  for (let i = 0; i < nx; i++) {
    const [r, g, b] = cnt[i] ? parseRgb(speedColor(sum[i] / cnt[i] / vmax)) : [14, 20, 27];
    d[base + i * 4] = r; d[base + i * 4 + 1] = g; d[base + i * 4 + 2] = b; d[base + i * 4 + 3] = 255;
  }
}

function drawSpacetime() {
  const { ctx, w, h } = fitCanvas(stCanvas);
  ctx.clearRect(0, 0, w, h);
  if (state.scn === 'grid') return drawSeries(ctx, w, h);
  if (stData) {
    stBuf.getContext('2d').putImageData(stData, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(stBuf, 0, 0, w, h);
  }
  ctx.fillStyle = 'rgba(14,20,27,0.75)'; ctx.fillRect(0, 0, w, 18);
  ctx.fillStyle = '#8b98a8'; ctx.font = '11px system-ui, sans-serif';
  ctx.fillText(`position along the ${state.scn === 'ring' ? 'ring' : 'motorway'} → · time scrolls up ↑ (last 2 min)`, 8, 13);
  if (state.scn === 'highway') {
    for (const [x, label] of [[1800, 'ramp'], [2100, '']]) {
      const px = (x / 3000) * w;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(px, 18); ctx.lineTo(px, h); ctx.stroke(); ctx.setLineDash([]);
      if (label) { ctx.fillStyle = '#c6d0db'; ctx.fillText(label, px + 4, 32); }
    }
  }
  $('#st-sub').textContent = state.wave ? `wave speed ${state.wave.cKmh.toFixed(1)} km/h` : (state.scn === 'ring' ? (state.sim.t < 120 ? 'wave speed after 2 min…' : 'no wave detected') : '');
}

function drawSeries(ctx, w, h) {
  const S = state.series;
  const pad = { l: 40, r: 12, t: 16, b: 24 };
  const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
  ctx.strokeStyle = '#243041'; ctx.lineWidth = 1;
  ctx.strokeRect(pad.l, pad.t, W, H);
  if (S.length < 2) return;
  const tMax = S[S.length - 1].t, tMin = S[0].t;
  const nMax = Math.max(10, ...S.map(s => s.n));
  const line = (key, max, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    S.forEach((s, i) => { const x = pad.l + ((s.t - tMin) / Math.max(1, tMax - tMin)) * W, y = pad.t + H - (s[key] / max) * H; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  };
  line('n', nMax, '#f5b942');
  line('v', 50, '#2fb38a');
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#f5b942'; ctx.fillText(`vehicles in network (max ${nMax})`, pad.l + 6, pad.t + 14);
  ctx.fillStyle = '#2fb38a'; ctx.fillText('mean speed (0–50 km/h)', pad.l + 6, pad.t + 28);
  ctx.fillStyle = '#8b98a8'; ctx.fillText(`${Math.round(tMin)} s`, pad.l, h - 6); ctx.textAlign = 'right'; ctx.fillText(`${Math.round(tMax)} s`, w - pad.r, h - 6); ctx.textAlign = 'left';
  $('#st-sub').textContent = `${S[S.length - 1].n} vehicles · ${S[S.length - 1].v.toFixed(1)} km/h`;
}

// ------------------------------------------------------------ fundamental diagram

function sampleFD() {
  const sim = state.sim, meta = state.meta;
  if (!meta.linkId) return;
  const link = sim.net.links.get(meta.linkId);
  if (state.scn === 'ring') {
    // microscopic measurement per car: local density 1/(gap + length), flow = density × speed
    for (const lane of link.vehicles) for (const v of lane) {
      const fv = sim.frontView(link, v.lane, v.pos, { route: v.route, ri: v.ri, v: v.v, p: v.p, veh: null }, v);
      if (!Number.isFinite(fv.gap)) continue;
      const rho = 1 / (fv.gap + v.len);
      state.fdPoints.push({ rho: rho * 1000, q: rho * v.v * 3600 });
    }
    if (state.fdPoints.length > 1500) state.fdPoints.splice(0, state.fdPoints.length - 1500);
    return;
  }
  // local Edie measurements over 150 m windows (through lanes only)
  const win = state.scn === 'ring' ? Math.max(40, meta.extent / 6) : 150;
  const lanes = state.scn === 'highway' ? [1, 2] : [...Array(link.lanes).keys()];
  const xMax = state.scn === 'highway' ? 2600 : meta.extent;
  for (let x = state.scn === 'highway' ? 300 : 0; x + win <= xMax; x += win) {
    let n = 0, vs = 0;
    for (const ln of lanes) for (const v of link.vehicles[ln]) if (v.pos >= x && v.pos < x + win) { n++; vs += v.v; }
    const rho = n / (win * lanes.length);          // veh/m/lane
    state.fdPoints.push({ rho: rho * 1000, q: (vs / (win * lanes.length)) * 3600 });
  }
  if (state.fdPoints.length > 1500) state.fdPoints.splice(0, state.fdPoints.length - 1500);
}

function drawFD() {
  const { ctx, w, h } = fitCanvas(fdCanvas);
  ctx.clearRect(0, 0, w, h);
  const pad = { l: 46, r: 14, t: 14, b: 30 };
  const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
  ctx.strokeStyle = '#243041'; ctx.strokeRect(pad.l, pad.t, W, H);
  ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#8b98a8';
  if (state.scn === 'grid') return drawDelay(ctx, w, h, pad, W, H);
  const p = state.meta.params;
  const rhoMax = 1000 / (p.len + p.s0);
  const qMax = Math.ceil((capacity(p, p.len).flow * 3600 * 1.25) / 500) * 500;
  const X = r => pad.l + (r / rhoMax) * W, Y = q => pad.t + H - (q / qMax) * H;
  // analytic curve
  ctx.strokeStyle = '#f5b942'; ctx.lineWidth = 2; ctx.beginPath();
  for (let i = 1; i <= 200; i++) { const r = (rhoMax * i) / 200; const q = eqFlow(p, r / 1000, p.len) * 3600; i === 1 ? ctx.moveTo(X(r), Y(q)) : ctx.lineTo(X(r), Y(q)); }
  ctx.stroke();
  // samples
  for (const pt of state.fdPoints) {
    ctx.fillStyle = 'rgba(47,179,138,0.35)';
    ctx.fillRect(X(pt.rho) - 1.5, Y(pt.q) - 1.5, 3, 3);
  }
  ctx.fillStyle = '#8b98a8';
  ctx.fillText('density (veh/km/lane) →', pad.l + W - 130, h - 8);
  ctx.save(); ctx.translate(12, pad.t + H / 2 + 40); ctx.rotate(-Math.PI / 2); ctx.fillText('flow (veh/h/lane) →', 0, 0); ctx.restore();
  for (let k = 0; k <= 4; k++) {
    ctx.fillText(String(Math.round((rhoMax * k) / 4)), X((rhoMax * k) / 4) - 6, pad.t + H + 14);
    ctx.fillText(String(Math.round((qMax * k) / 4)), 8, Y((qMax * k) / 4) + 4);
  }
  ctx.fillStyle = '#f5b942'; ctx.fillText('— IDM equilibrium (analytic)', pad.l + 8, pad.t + 14);
  ctx.fillStyle = '#2fb38a'; ctx.fillText(state.scn === 'ring' ? '■ live per-car (gap, speed) measurements' : '■ live 150 m window measurements', pad.l + 8, pad.t + 28);
  $('#fd-sub').textContent = `${state.fdPoints.length} samples`;
}

function drawDelay(ctx, w, h, pad, W, H) {
  const S = state.series;
  if (S.length < 2) return;
  const dMax = Math.max(30, ...S.map(s => s.d));
  const tMin = S[0].t, tMax = S[S.length - 1].t;
  ctx.strokeStyle = '#e0424f'; ctx.lineWidth = 2; ctx.beginPath();
  S.forEach((s, i) => { const x = pad.l + ((s.t - tMin) / Math.max(1, tMax - tMin)) * W, y = pad.t + H - (s.d / dMax) * H; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  ctx.fillStyle = '#e0424f'; ctx.fillText(`delay per arrival, incl. unfinished trips (max ${dMax.toFixed(0)} s)`, pad.l + 8, pad.t + 14);
  $('#fd-sub').textContent = `${S[S.length - 1].d.toFixed(1)} s / vehicle`;
}

// ------------------------------------------------------------ stats panel

function stat(k, v, unit = '', cls = '') { return `<div class="stat ${cls}"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div></div>`; }

function renderStats() {
  const sim = state.sim, s = sim.summary();
  const parts = [stat('Sim time', fmtTime(sim.t)), stat('Vehicles', s.inNetwork)];
  parts.push(stat('Mean speed', (s.meanSpeed * 3.6).toFixed(1), 'km/h'));
  if (state.scn === 'ring') {
    const speeds = [...sim.vehicles].map(v => v.v * 3.6);
    const mean = speeds.reduce((a, b) => a + b, 0) / Math.max(1, speeds.length);
    const sd = Math.sqrt(speeds.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, speeds.length));
    const stopped = speeds.filter(x => x < 3).length;
    parts.push(stat('Speed spread σ', sd.toFixed(1), 'km/h', sd > 3 ? 'alert' : 'good'));
    parts.push(stat('Stopped now', stopped, '', stopped ? 'alert' : ''));
    parts.push(stat('Jam wave', state.wave ? state.wave.cKmh.toFixed(1) : '—', state.wave ? 'km/h' : ''));
  } else if (state.scn === 'highway') {
    parts.push(stat('Throughput', s.throughputPerHour.toFixed(0), 'veh/h'));
    parts.push(stat('Waiting at entries', s.queued, '', s.queued > 20 ? 'alert' : ''));
    parts.push(stat('Lane changes', s.laneChanges));
  } else {
    const ctrl = [...sim.controllers.values()];
    parts.push(stat('Trips done', s.exited));
    parts.push(stat('Delay / arrival', s.delayPerArrival.toFixed(1), 's', s.delayPerArrival > 150 ? 'alert' : ''));
    parts.push(stat('Phase switches', (ctrl.reduce((a, c) => a + c.switches, 0) / ctrl.length).toFixed(1), '/junction'));
  }
  parts.push(stat('Collisions', s.collisions, '', s.collisions ? 'alert' : 'good'));
  $('#stats').innerHTML = parts.join('');
}

function fmtTime(t) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; }

// ------------------------------------------------------------ main loop

let lastFrame = performance.now(), lastStats = 0;
function frame(now) {
  const dtReal = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const sim = state.sim;
  if (sim && state.playing) {
    const steps = Math.max(1, Math.round((dtReal * state.speed) / sim.dt));
    const t0 = performance.now();
    for (let i = 0; i < steps; i++) {
      sim.step();
      if (sim.t - state.stLastT >= 0.5 - 1e-9) {
        state.stLastT = sim.t;
        addSpacetimeRow();
        if (state.scn === 'ring') {
          const snap = { t: sim.t, cars: [...sim.vehicles].map(v => ({ pos: v.pos, v: v.v })) };
          state.traj.push(snap);
          if (state.traj.length > 240) state.traj.shift();
        }
      }
      if (Math.round(sim.t / sim.dt) % Math.round(2 / sim.dt) === 0) {
        sampleFD();
        state.series.push({ t: sim.t, n: sim.vehicles.size, v: sim.summary().meanSpeed * 3.6, d: sim.summary().delayPerArrival });
        if (state.series.length > 600) state.series.shift();
      }
      if (performance.now() - t0 > 30) break; // stay responsive on slow machines
    }
    if (state.scn === 'ring' && sim.t >= 120 && sim.t - state.lastWaveAt > 10 && state.traj.length > 60) {
      state.lastWaveAt = sim.t;
      const L = sim.net.links.get('ring').length;
      const f = spaceTime(state.traj, L, Math.max(10, Math.min(46, Math.round(L / 5))));
      state.wave = waveSpeed(f, { ring: true, lag: 5 });
    }
  }
  drawRoad();
  drawSpacetime();
  if (now - lastStats > 250) { drawFD(); renderStats(); lastStats = now; }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------ events

for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setScenario(b.dataset.scn));
$('#play').addEventListener('click', () => {
  state.playing = !state.playing;
  $('#play').textContent = state.playing ? '❚❚' : '▶';
  $('#play').setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
});
for (const b of document.querySelectorAll('.seg button')) b.addEventListener('click', () => {
  state.speed = +b.dataset.speed;
  for (const o of document.querySelectorAll('.seg button')) o.classList.toggle('on', o === b);
});
$('#reset').addEventListener('click', rebuild);
road.addEventListener('click', e => {
  if (state.scn !== 'ring') return;
  const r = road.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  const g = state.geom, link = state.sim.net.links.get('ring');
  let best = null, bd = Infinity;
  for (const v of state.sim.vehicles) {
    const th = (v.pos / link.length) * 2 * Math.PI;
    const d = Math.hypot(g.cx + g.r * Math.cos(th) - x, g.cy + g.r * Math.sin(th) - y);
    if (d < bd) { bd = d; best = v; }
  }
  if (best && bd < 30) brakeCar(best);
});
window.addEventListener('resize', () => { layoutGeometry(); });
document.addEventListener('keydown', e => { if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); $('#play').click(); } });

setScenario('ring');
requestAnimationFrame(frame);
window.__shockwave = state; // for the headless UI test
