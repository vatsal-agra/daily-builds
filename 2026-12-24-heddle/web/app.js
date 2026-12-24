(() => {
'use strict';
const H = Heddle, $ = id => document.getElementById(id);
const clone = d => structuredClone(d);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const EDIT_MAX = 160;

// ------------------------------------------------------------ messages, yarns, tabs

let messageTimer = 0;
function say(text, sticky) {
  $('message').textContent = text; $('message').hidden = !text;
  clearTimeout(messageTimer);
  if (text && !sticky) messageTimer = setTimeout(() => { $('message').hidden = true; }, 9000);
}
/** Run something a user asked for; show our own errors as text and let real bugs surface in the console too. */
function attempt(f) {
  try { return f(); } catch (e) {
    say(e instanceof H.HeddleError ? e.message : `Something went wrong: ${e.message}`);
    if (!(e instanceof H.HeddleError)) console.error(e);
    return undefined;
  }
}

const yarns = H.PALETTE.slice();
const yarnNames = ['navy', 'cream', 'madder', 'gold', 'green', 'sky', 'plum', 'grey'];
let yarn = 2;
function drawYarns() {
  $('yarns').replaceChildren(...yarns.map((c, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.style.background = c; b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', i === yarn); b.setAttribute('aria-label', yarnNames[i] || c); b.title = yarnNames[i] || c;
    b.tabIndex = i === yarn ? 0 : -1;
    b.onclick = () => { yarn = i; drawYarns(); };
    b.onkeydown = e => {
      const s = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (s) { e.preventDefault(); yarn = (i + s + yarns.length) % yarns.length; drawYarns(); $('yarns').children[yarn].focus(); }
    };
    return b;
  }), Object.assign(document.createElement('input'), {
    type: 'color', value: yarns[yarn], title: 'Dye the chosen yarn another colour',
    ariaLabel: 'Dye the chosen yarn another colour',
    onchange: e => dye(yarn, e.target.value),
  }));
}
function dye(i, c) {
  if (yarns.includes(c)) { yarn = yarns.indexOf(c); drawYarns(); return; }
  remember();
  const old = yarns[i], swap = x => (x === old ? c : x);
  yarns[i] = c; yarnNames[i] = '';
  draft.warpColors = draft.warpColors.map(swap); draft.weftColors = draft.weftColors.map(swap);
  drawYarns(); refresh(); drawPicture(); solveSoon();
}

let tab = 'loom';
function showTab(t) {
  tab = t;
  for (const k of ['loom', 'picture']) { $(k).hidden = k !== t; $(`tab-${k}`).setAttribute('aria-selected', k === t); $(`tab-${k}`).tabIndex = k === t ? 0 : -1; }
  stopWeaving(); showUndo();
  if (t === 'loom') refresh(); else { drawPicture(); solveSoon(); }
}
for (const k of ['loom', 'picture']) {
  $(`tab-${k}`).onclick = () => showTab(k);
  $(`tab-${k}`).onkeydown = e => { if (e.key.startsWith('Arrow')) { const o = k === 'loom' ? 'picture' : 'loom'; showTab(o); $(`tab-${o}`).focus(); } };
}

const past = []; // one history for both workspaces, since they share the yarns
function remember() {
  past.push({ tab, draft: clone(draft), pic: clone(pic), bind: $('g-bind').checked, yarns: yarns.slice(), names: yarnNames.slice() });
  if (past.length > 100) past.shift();
  showUndo();
}
function showUndo() { $('undo').disabled = !past.length; }
$('undo').onclick = () => {
  const s = past.pop();
  if (!s) return;
  stopWeaving();
  s.yarns.forEach((c, i) => { yarns[i] = c; yarnNames[i] = s.names[i]; });
  draft = s.draft; pic = s.pic; result = null; chain = null; $('g-bind').checked = s.bind;
  drawYarns(); showSizes(); showTab(s.tab);
};

// ------------------------------------------------------------ the loom

let draft = H.fromSpec('doubleweave');
let analysis = null, fitted = null, cursor = { zone: 'cloth', x: 0, y: 0 };
let geo = null;

const INK = '#17211f', GRID = '#aab4b0';
function setCanvas(cv, w, h) {
  const r = window.devicePixelRatio || 1;
  cv.width = Math.round(w * r); cv.height = Math.round(h * r);
  cv.style.width = `${w}px`; cv.style.height = `${h}px`;
  const g = cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0);
  return g;
}

function layout() {
  const n = draft.threading.length, m = draft.weftColors.length;
  const side = draft.liftplan ? draft.shafts : draft.tieup.length;
  const room = Math.max(280, $('draft').parentElement.clientWidth - 4);
  const c = Math.max(9, Math.min(22, Math.floor((room - 30) / (n + side + 2.5))));
  const gap = 8, bar = c;
  const top = draft.shafts * c + gap + bar + 3, left = n * c + gap + bar + 3;
  return {
    c, w: left + side * c + 2, h: top + m * c + 2,
    zones: {
      threading: { x: 1, y: 1, cols: n, rows: draft.shafts },
      warp: { x: 1, y: top - bar - 3, cols: n, rows: 1 },
      cloth: { x: 1, y: top, cols: n, rows: m },
      weft: { x: left - bar - 3, y: top, cols: 1, rows: m },
      treadling: { x: left, y: top, cols: side, rows: m },
      ...(draft.liftplan ? {} : { tieup: { x: left, y: 1, cols: side, rows: draft.shafts } }),
    },
  };
}

function drawDraft() {
  geo = layout();
  const { c, w, h, zones: Z } = geo, g = setCanvas($('draft'), w, h);
  const D = H.drawdown(draft);
  const sq = (z, x, y, f) => { g.fillStyle = f; g.fillRect(z.x + x * c, z.y + y * c, c, c); };
  for (const [name, z] of Object.entries(Z)) { if (name !== 'warp' && name !== 'weft') { g.fillStyle = '#fff'; g.fillRect(z.x, z.y, z.cols * c, z.rows * c); } }
  const up = weaving ? H.shedOf(draft, weaving.pick) : null;
  if (up) up.forEach((u, s) => { if (u) for (const z of [Z.threading, Z.tieup]) if (z) { g.fillStyle = '#f3d896'; g.fillRect(z.x, z.y + (draft.shafts - 1 - s) * c, z.cols * c, c); } });
  draft.threading.forEach((l, e) => l.forEach(s => sq(Z.threading, e, draft.shafts - 1 - s, INK)));
  if (Z.tieup) draft.tieup.forEach((l, t) => l.forEach(s => sq(Z.tieup, t, draft.shafts - 1 - s, INK)));
  (draft.liftplan || draft.treadling).forEach((l, p) => l.forEach(t => sq(Z.treadling, t, p, INK)));
  draft.warpColors.forEach((k, e) => sq(Z.warp, e, 0, k));
  draft.weftColors.forEach((k, p) => sq(Z.weft, 0, p, k));
  D.forEach((r, p) => {
    if (weaving && p > weaving.pick) { draft.warpColors.forEach((k, e) => { g.fillStyle = k; g.fillRect(Z.cloth.x + e * c + c * .3, Z.cloth.y + p * c, c * .4, c); }); return; }
    r.forEach((v, e) => sq(Z.cloth, e, p, v ? draft.warpColors[e] : draft.weftColors[p]));
  });
  g.strokeStyle = GRID; g.lineWidth = 1;
  for (const z of Object.values(Z)) {
    g.beginPath();
    for (let i = 0; i <= z.cols; i++) { g.moveTo(z.x + i * c + .5, z.y); g.lineTo(z.x + i * c + .5, z.y + z.rows * c); }
    for (let i = 0; i <= z.rows; i++) { g.moveTo(z.x, z.y + i * c + .5); g.lineTo(z.x + z.cols * c, z.y + i * c + .5); }
    g.stroke();
  }
  if (document.activeElement === $('draft') && keyed) {
    const z = Z[cursor.zone] || Z.cloth;
    g.strokeStyle = '#d08a12'; g.lineWidth = 3; g.strokeRect(z.x + cursor.x * c + .5, z.y + cursor.y * c + .5, c, c);
  }
}
let keyed = false;

const HINTS = {
  threading: 'Threading: which shaft each end hangs on.',
  tieup: 'Tie-up: which shafts each treadle moves.',
  treadling: 'Treadling: which treadle each pick presses. Shift adds a second treadle.',
  lift: 'Lift plan: which shafts are up for each pick.',
  warp: 'Warp colours: paint with the chosen yarn.', weft: 'Weft colours: paint with the chosen yarn.',
  cloth: 'Cloth: change any crossing and the loom is set up again to weave it.',
};
function hint(zone) { $('draft-hint').textContent = HINTS[zone === 'treadling' && draft.liftplan ? 'lift' : zone] || 'Point at a part of the draft to see what it does.'; }

const toggle = (list, v, on) => (on ? [...list.filter(x => x !== v), v].sort((a, b) => a - b) : list.filter(x => x !== v));
/** Read the state of a square, so that a drag paints one state throughout. */
function isSet(zone, x, y) {
  const s = draft.shafts - 1 - y;
  if (zone === 'threading') return draft.threading[x].includes(s);
  if (zone === 'tieup') return draft.tieup[x].includes(s);
  if (zone === 'treadling') return (draft.liftplan || draft.treadling)[y].includes(x);
  if (zone === 'cloth') return !!H.drawdown(draft)[y][x];
  return false;
}
function setSquare(zone, x, y, on, add) {
  const s = draft.shafts - 1 - y;
  if (zone === 'threading') draft.threading[x] = [s]; // an end always hangs on one shaft
  else if (zone === 'tieup') draft.tieup[x] = toggle(draft.tieup[x], s, on);
  else if (zone === 'treadling') {
    if (draft.liftplan) draft.liftplan[y] = toggle(draft.liftplan[y], x, on);
    else draft.treadling[y] = add ? toggle(draft.treadling[y], x, on) : on ? [x] : [];
  } else if (zone === 'warp') draft.warpColors[x] = yarns[yarn];
  else if (zone === 'weft') draft.weftColors[y] = yarns[yarn];
  else if (zone === 'cloth') {
    const D = H.drawdown(draft);
    if (!!D[y][x] === on) return;
    D[y][x] = on ? 1 : 0;
    refit(D);
  }
}
function refit(D) {
  const same = { title: draft.title, notes: draft.notes, warpColors: draft.warpColors, weftColors: draft.weftColors };
  const r = H.fitCloth(D, { feet: 1, rising: draft.rising, ...same });
  draft = r.draft && r.treadles <= 32 && !draft.liftplan ? r.draft : H.draftFromCloth(D, same);
}

function hit(e) {
  const b = $('draft').getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
  for (const [zone, z] of Object.entries(geo.zones)) {
    const x = Math.floor((px - z.x) / geo.c), y = Math.floor((py - z.y) / geo.c);
    if (x >= 0 && y >= 0 && x < z.cols && y < z.rows) return { zone, x, y };
  }
  return null;
}
let drag = null;
$('draft').onpointerdown = e => {
  const h = hit(e);
  if (!h) return;
  stopWeaving(); keyed = false;
  remember();
  drag = { zone: h.zone, on: !isSet(h.zone, h.x, h.y), last: '' };
  cursor = h;
  $('draft').setPointerCapture(e.pointerId);
  moveDrag(e);
};
function moveDrag(e) {
  const h = hit(e);
  if (!h || h.zone !== drag.zone || drag.last === `${h.x},${h.y}`) return;
  drag.last = `${h.x},${h.y}`;
  attempt(() => setSquare(h.zone, h.x, h.y, drag.on, e.shiftKey));
  drawDraft(); drawCloth();
}
$('draft').onpointermove = e => { if (drag) moveDrag(e); else { const h = hit(e); hint(h && h.zone); } };
$('draft').onpointerup = $('draft').onpointercancel = () => { if (drag) { drag = null; refresh(); } };
$('draft').onfocus = $('draft').onblur = () => drawDraft();
$('draft').onkeydown = e => {
  const zones = ['threading', 'tieup', 'warp', 'treadling', 'weft', 'cloth'].filter(z => geo.zones[z]);
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!zones.includes(cursor.zone)) cursor.zone = 'cloth';
  if (e.key === ']' || e.key === '[') { cursor = { zone: zones[(zones.indexOf(cursor.zone) + (e.key === ']' ? 1 : -1) + zones.length) % zones.length], x: 0, y: 0 }; }
  else if (step) { const z = geo.zones[cursor.zone]; cursor.x = Math.max(0, Math.min(z.cols - 1, cursor.x + step[0])); cursor.y = Math.max(0, Math.min(z.rows - 1, cursor.y + step[1])); }
  else if (e.key === ' ' || e.key === 'Enter') { stopWeaving(); remember(); attempt(() => setSquare(cursor.zone, cursor.x, cursor.y, !isSet(cursor.zone, cursor.x, cursor.y), e.shiftKey)); keyed = true; refresh(); }
  else return;
  e.preventDefault(); keyed = true; hint(cursor.zone); drawDraft();
};

// ------------------------------------------------------------ cloth picture

const off = document.createElement('canvas');
function paintCloth(cv, stage, D, warp, weft, px, apart, ls) {
  const W = stage.clientWidth, Ht = stage.clientHeight, r = window.devicePixelRatio || 1;
  if (!W) return;
  const n = D[0].length, m = D.length;
  // repeat to fill the stage, but keep the whole piece small enough to separate its layers in view
  const k = apart ? apart : 0, count = ls ? ls.length : 1, room = k * (count - 1);
  // a complete swatch when apart; otherwise run off every edge
  const wide = Math.max(1, k ? Math.floor((W / px - room) / n) : Math.ceil(W / px / n)), high = Math.max(1, k ? Math.floor((Ht / px - room) / m) : Math.ceil(Ht / px / m));
  const cols = Math.min(n * wide, Math.ceil(W / px)), rows = Math.min(m * high, Math.ceil(Ht / px));
  const T = Array.from({ length: rows }, (_, p) => Uint8Array.from({ length: cols }, (_, e) => D[p % m][e % n]));
  const cut = (list, len, max) => { const s = new Set(list), out = []; for (let i = 0; i < max; i++) if (s.has(i % len)) out.push(i); return out; };
  const tls = ls && ls.map(l => ({ ends: cut(l.ends, n, cols), picks: cut(l.picks, m, rows) }));
  const img = H.renderCloth(T, Array.from({ length: cols }, (_, i) => warp[i % n]), Array.from({ length: rows }, (_, i) => weft[i % m]), { px: Math.max(2, Math.round(px * r)), apart: k, layers: tls });
  off.width = img.w; off.height = img.h;
  off.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  const g = setCanvas(cv, W, Ht);
  const s = px / Math.max(2, Math.round(px * r)), w = img.w * s, h = img.h * s;
  g.drawImage(off, k ? Math.max(0, (W - w) / 2) : 0, k ? Math.max(0, (Ht - h) / 2) : 0, w, h);
}
function face() {
  let D = H.drawdown(draft), warp = draft.warpColors, weft = draft.weftColors;
  if (weaving) { D = D.slice(0, weaving.pick + 1); weft = weft.slice(0, weaving.pick + 1); }
  if ($('back').checked) { D = H.backOf(D); warp = warp.slice().reverse(); }
  return { D, warp, weft };
}
function drawCloth() {
  const { D, warp, weft } = face(), px = +$('zoom').value;
  const ls = H.layers(D), apart = weaving || ls.length < 2 ? 0 : +$('apart').value / 100;
  const span = Math.min($('stage').clientWidth, $('stage').clientHeight) / px;
  paintCloth($('cloth'), $('stage'), D, warp, weft, px, apart * span * 0.55 / Math.max(1, ls.length - 1), ls);
}
for (const id of ['apart', 'back', 'zoom']) $(id).oninput = drawCloth;

// ------------------------------------------------------------ verdict, fit, plan

function facts(dl, pairs) {
  dl.replaceChildren(...pairs.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]));
}
function verdict(el, good, head, detail) {
  el.className = good ? 'verdict' : 'verdict no';
  el.replaceChildren(head, ...(detail ? [Object.assign(document.createElement('small'), { textContent: detail })] : []));
}
const floatText = f => (f.len === Infinity ? 'endless' : f.len || 'none');

function refresh() {
  if (weaving) return;
  // tidy up through the constructor, which checks everything
  const D = H.drawdown(draft), a = analysis = H.analyse(D);
  const woven = a.layers.filter(l => l.woven).length;
  if (a.holds) verdict($('verdict'), true, 'One cloth. It holds together.');
  else {
    const top = a.layers[0], parts = [top.ends.length && plural(top.ends.length, 'end'), top.picks.length && plural(top.picks.length, 'pick')].filter(Boolean).join(' and ');
    verdict($('verdict'), false,
      woven === 0 ? 'Nothing interlaces. This is loose thread.' : woven === a.layers.length ? `It falls apart into ${woven} cloths.` : `Some threads lie loose: ${plural(woven, 'cloth')} and loose thread.`,
      `In each repeat, ${parts} lie on top of everything else and lift straight off. Pull the layers apart to see.`);
  }
  $('apart').disabled = a.holds;
  $('apart-label').title = a.holds ? 'There is only one layer' : '';
  const f = a.floats;
  facts($('facts'), [
    ['Weave', a.weave ? a.weave.name : a.layers.map(l => (l.woven ? l.weave.name : 'loose thread')).join(', over ')],
    ['Repeat', `${plural(a.repeat.ends, 'end')} by ${plural(a.repeat.picks, 'pick')}`],
    ['Longest float', `warp ${floatText(f.warpFace)}, weft ${floatText(f.weftFace)}; on the back, warp ${floatText(f.warpBack)}, weft ${floatText(f.weftBack)}`],
    ['Face', `${Math.round(a.warpFaced * 100)}% warp`],
  ]);
  $('n-ends').value = draft.threading.length; $('n-picks').value = draft.weftColors.length; $('n-shafts').value = draft.shafts;
  $('treadle-label').hidden = !!draft.liftplan; if (!draft.liftplan) $('n-treadles').value = draft.tieup.length;
  showFit(D); showPlan(); drawDraft(); drawCloth();
}

function showFit(D) {
  const feet = +$('feet').value, rising = !$('sinking').checked;
  const r = fitted = H.fitCloth(D, { feet, rising, title: draft.title, notes: draft.notes, warpColors: draft.warpColors, weftColors: draft.weftColors, budget: 600000 });
  if (!r.draft) $('fit-text').textContent = r.reason;
  else {
    $('fit-text').textContent = `${plural(r.shafts, 'shaft')} and ${plural(r.treadles, 'treadle')}${r.mostPressed > 1 ? `, sometimes pressing ${r.mostPressed} at once` : ''}. `
      + (r.proved ? 'No loom can do it with fewer.' : `At least ${r.lower} treadles are needed; whether fewer than ${r.treadles} would do was not settled.`);
  }
  $('use-fit').disabled = !r.draft || r.shafts > 32 || r.treadles > 64;
}
$('feet').onchange = $('sinking').onchange = () => showFit(H.drawdown(draft));
$('use-fit').onclick = () => { stopWeaving(); remember(); draft = clone(fitted.draft); refresh(); };

function showPlan() {
  const out = $('plan-out');
  try {
    const o = {};
    for (const k of ['width', 'length', 'yarn', 'firmness', 'waste', 'sett']) if ($(`p-${k}`).value !== '') o[k] = $(`p-${k}`).value;
    const r = H.plan(draft, o), t = document.createElement('table');
    t.innerHTML = '<thead><tr><th>Yarn</th><th>warp, m</th><th>weft, m</th><th>grams</th></tr></thead>';
    for (const c of r.colours) {
      const row = t.insertRow(), chip = Object.assign(document.createElement('span'), { className: 'chip', title: c.colour });
      chip.style.background = c.colour; row.insertCell().append(chip);
      for (const v of [c.warp, c.weft, c.grams]) row.insertCell().textContent = Math.round(v);
    }
    const p = document.createElement('p');
    p.textContent = `${r.sett.toFixed(1)} ends per cm: ${r.ends} ends, each ${(r.warpEach / 100).toFixed(2)} m, and ${r.picks} picks. This weave and yarn allow at most ${r.fullest.toFixed(1)}.`;
    const w = document.createElement('p'); w.className = 'warn';
    w.textContent = r.tooDense ? 'That is closer than the threads can lie.' : '';
    out.replaceChildren(p, ...(r.tooDense ? [w] : []), t);
  } catch (e) {
    if (!(e instanceof H.HeddleError)) throw e;
    out.replaceChildren(Object.assign(document.createElement('p'), { className: 'warn', textContent: e.message }));
  }
}
$('plan-form').oninput = showPlan;
$('plan-form').onsubmit = e => e.preventDefault();

// ------------------------------------------------------------ size, presets, files, weaving

function resize(kind, value) {
  const max = kind === 'ends' || kind === 'picks' ? EDIT_MAX : 32, n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new H.HeddleError(`Choose from 1 to ${max} ${kind}.`);
  remember();
  const fitTo = (a, len) => Array.from({ length: len }, (_, i) => structuredClone(a[i % a.length]));
  if (kind === 'ends') { draft.threading = fitTo(draft.threading, n); draft.warpColors = fitTo(draft.warpColors, n); }
  if (kind === 'picks') { for (const k of ['treadling', 'liftplan']) if (draft[k]) draft[k] = fitTo(draft[k], n); draft.weftColors = fitTo(draft.weftColors, n); }
  if (kind === 'shafts') {
    draft.threading = draft.threading.map(l => l.map(s => s % n)); draft.shafts = n;
    for (const k of ['tieup', 'liftplan']) if (draft[k]) draft[k] = draft[k].map(l => l.filter(s => s < n));
  }
  if (kind === 'treadles') {
    draft.tieup = Array.from({ length: n }, (_, i) => draft.tieup[i] || []);
    draft.treadling = draft.treadling.map(l => l.filter(t => t < n));
  }
}
for (const k of ['ends', 'picks', 'shafts', 'treadles']) $(`n-${k}`).onchange = e => { stopWeaving(); attempt(() => resize(k, e.target.value)); refresh(); };

for (const l of H.LIBRARY) $('preset').add(new Option(l.name, l.usage.replace(/"/g, '')));
$('preset').value = 'doubleweave'; $('spec').value = 'doubleweave';
function useSpec() {
  stopWeaving();
  attempt(() => {
    let d = H.fromSpec($('spec').value);
    if (d.threading.length > EDIT_MAX || d.weftColors.length > EDIT_MAX) throw new H.HeddleError(`That weave has a repeat of ${d.threading.length} threads. The studio edits up to ${EDIT_MAX}; the command line has no such limit.`);
    // show enough repeats to read the pattern
    const by = n => Math.max(1, Math.floor(24 / n));
    d = H.tileDraft(d, by(d.threading.length), by(d.weftColors.length));
    remember(); draft = d; say(''); refresh();
  });
}
$('preset').onchange = () => { $('spec').value = $('preset').value; useSpec(); };
$('spec-form').onsubmit = e => { e.preventDefault(); useSpec(); };

$('open-wif').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const bytes = await f.arrayBuffer();
  stopWeaving();
  attempt(() => {
    const d = H.readWif(H.decodeWif(bytes));
    const notes = d.warnings.slice(), n = d.threading.length, m = d.weftColors.length;
    if (d.shafts > 32 || d.tieup.length > 64) throw new H.HeddleError(`The studio shows up to 32 shafts and 64 treadles; this file has ${d.shafts} and ${d.tieup.length}.`);
    let out = d;
    if (n > EDIT_MAX || m > EDIT_MAX) {
      const cut = a => a && a.slice(0, EDIT_MAX);
      out = H.makeDraft({ ...d, threading: cut(d.threading), warpColors: cut(d.warpColors), treadling: cut(d.treadling), liftplan: cut(d.liftplan), weftColors: cut(d.weftColors) });
      notes.unshift(`Showing the first ${out.threading.length} of ${n} ends and ${out.weftColors.length} of ${m} picks. Saving will save only these.`);
    }
    remember(); draft = out; refresh();
    say(notes.length ? notes.join(' ') : `Opened ${d.title || f.name}.`, notes.length > 0);
  });
};
function download(name, blob) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const fileName = ext => `${(draft.title || 'cloth').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cloth'}.${ext}`;
$('save-wif').onclick = () => download(fileName('wif'), new Blob([H.writeWif(draft)], { type: 'text/plain' }));
$('save-svg').onclick = () => download(fileName('svg'), new Blob([H.draftSVG(draft)], { type: 'image/svg+xml' }));
$('save-png').onclick = () => $('cloth').toBlob(b => download(fileName('png'), b));

let weaving = null;
function stopWeaving() { if (!weaving) return; clearInterval(weaving.timer); weaving = null; $('play').textContent = 'Weave it'; refresh(); }
$('play').onclick = () => {
  if (weaving) { stopWeaving(); return; }
  const m = draft.weftColors.length;
  weaving = { pick: 0, timer: setInterval(() => {
    if (weaving.pick + 1 >= m) { stopWeaving(); return; }
    weaving.pick++; drawDraft(); drawWoven();
  }, Math.max(60, Math.min(420, 9000 / m))) };
  $('play').textContent = 'Stop'; drawDraft(); drawWoven();
};
/** While weaving, the cloth grows from the top of the stage and is not repeated downwards. */
function drawWoven() {
  const { D, warp, weft } = face(), px = +$('zoom').value, r = window.devicePixelRatio || 1, st = $('stage');
  const rows = Math.max(1, Math.floor(st.clientHeight / px) - 2), from = Math.max(0, D.length - rows);
  const cols = Math.ceil(st.clientWidth / px), n = D[0].length;
  const T = D.slice(from).map(row => Uint8Array.from({ length: cols }, (_, e) => row[e % n]));
  const p = Math.max(2, Math.round(px * r));
  const colours = Array.from({ length: cols }, (_, i) => warp[i % n]);
  const img = H.renderCloth(T, colours, weft.slice(from), { px: p });
  off.width = img.w; off.height = img.h;
  off.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  const g = setCanvas($('cloth'), st.clientWidth, st.clientHeight);
  colours.forEach((k, e) => { g.fillStyle = k; g.fillRect(e * px + px * .3, 0, px * .4, st.clientHeight); });
  g.drawImage(off, 0, 0, img.w * px / p, img.h * px / p);
}

// ------------------------------------------------------------ pictures

const blank = (m, n, v = 1) => Array.from({ length: m }, () => Array(n).fill(v));
const from = (m, n, f) => Array.from({ length: m }, (_, p) => Array.from({ length: n }, (_, e) => f(p, e)));
const SAMPLES = {
  // the face of a real cloth: always weavable
  stars: () => { const s = [0, 0, 1, 1, 0, 0, 1, 1], q = i => s[i % 8]; return from(16, 16, (p, e) => ((((e - p) % 4) + 4) % 4 < 2 ? (q(e) ? 0 : 1) : (q(p) ? 2 : 1))); },
  squares: () => from(16, 16, (p, e) => { const a = p % 8, b = e % 8; return a > 1 && a < 6 && b > 1 && b < 6 ? 2 : 1; }),
  hearts: () => ['................', '...###....###...', '..#####..#####..', '.##############.', '.##############.', '.##############.', '..############..', '...##########...', '....########....', '.....######.....', '......####......', '.......##.......', '................'].map(r => [...r].map(c => (c === '#' ? 2 : 1))),
  // three colours on the diagonal: every pair of lines quarrels
  stripes: () => from(12, 12, (p, e) => [2, 1, 0][Math.floor(((p + e) % 12) / 4)]),
  rings: () => from(17, 17, (p, e) => { const d = Math.max(Math.abs(p - 8), Math.abs(e - 8)); return d % 4 < 2 ? 0 : 3; }),
};
let pic = SAMPLES.stars(), result = null, chain = null, picCursor = { x: 0, y: 0 }, picKeyed = false, cell = 16;

function showSizes() { $('g-ends').value = pic[0].length; $('g-picks').value = pic.length; }
function drawPicture() {
  if ($('picture').hidden) return;
  const n = pic[0].length, m = pic.length, room = Math.max(240, $('grid').parentElement.clientWidth - 30);
  cell = Math.max(6, Math.min(28, Math.floor(room / n)));
  const g = setCanvas($('grid'), n * cell + 26, m * cell + 26), o = 22;
  pic.forEach((r, p) => r.forEach((c, e) => { g.fillStyle = yarns[c]; g.fillRect(o + e * cell, o + p * cell, cell, cell); }));
  g.strokeStyle = '#0000002e'; g.lineWidth = 1; g.beginPath();
  for (let i = 0; i <= n; i++) { g.moveTo(o + i * cell + .5, o); g.lineTo(o + i * cell + .5, o + m * cell); }
  for (let i = 0; i <= m; i++) { g.moveTo(o, o + i * cell + .5); g.lineTo(o + n * cell, o + i * cell + .5); }
  g.stroke();
  if (result && result.warp && !chain) { // the threads' own colours along the edges
    result.warp.forEach((c, e) => { g.fillStyle = yarns[c]; g.fillRect(o + e * cell + 1, 4, cell - 2, 12); });
    result.weft.forEach((c, p) => { g.fillStyle = yarns[c]; g.fillRect(4, o + p * cell + 1, 12, cell - 2); });
  }
  if (chain) {
    // dim everything, then draw the threads and crossings the argument uses
    g.fillStyle = '#f3f5f4b8'; g.fillRect(o, o, n * cell, m * cell);
    const N = n, mid = v => (v < N ? { e: v } : { p: v - N });
    const seen = new Set();
    for (const s of [...chain.first, ...chain.second]) {
      if (seen.has(s.thread)) continue; seen.add(s.thread);
      const t = mid(s.thread);
      g.fillStyle = yarns[s.colour];
      if (t.e !== undefined) { g.fillRect(o + t.e * cell + cell * .36, 2, cell * .28, m * cell + o); } else g.fillRect(2, o + t.p * cell + cell * .36, n * cell + o, cell * .28);
    }
    for (const ch of [chain.first, chain.second]) for (let i = 1; i < ch.length; i++) {
      const a = ch[i - 1].thread, b = ch[i].thread, e = Math.min(a, b), p = Math.max(a, b) - N;
      g.fillStyle = yarns[pic[p][e]]; g.fillRect(o + e * cell, o + p * cell, cell, cell);
      g.strokeStyle = i === ch.length - 1 ? '#a6291f' : INK; g.lineWidth = 2.5; g.strokeRect(o + e * cell, o + p * cell, cell, cell);
    }
  }
  if (document.activeElement === $('grid') && picKeyed) { g.strokeStyle = '#d08a12'; g.lineWidth = 3; g.strokeRect(o + picCursor.x * cell, o + picCursor.y * cell, cell, cell); }
}

let painting = false;
function paintAt(e) {
  const b = $('grid').getBoundingClientRect(), x = Math.floor((e.clientX - b.left - 22) / cell), y = Math.floor((e.clientY - b.top - 22) / cell);
  if (x < 0 || y < 0 || y >= pic.length || x >= pic[0].length || pic[y][x] === yarn) return;
  pic[y][x] = yarn; result = null; chain = null; drawPicture(); solveSoon();
}
$('grid').onpointerdown = e => { painting = true; picKeyed = false; remember(); $('grid').setPointerCapture(e.pointerId); paintAt(e); };
$('grid').onpointermove = e => { if (painting) paintAt(e); };
$('grid').onpointerup = $('grid').onpointercancel = () => { painting = false; };
$('grid').onfocus = $('grid').onblur = () => drawPicture();
$('grid').onkeydown = e => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step) { picCursor = { x: Math.max(0, Math.min(pic[0].length - 1, picCursor.x + step[0])), y: Math.max(0, Math.min(pic.length - 1, picCursor.y + step[1])) }; }
  else if (e.key === ' ' || e.key === 'Enter') { remember(); pic[picCursor.y][picCursor.x] = yarn; result = null; chain = null; solveSoon(); }
  else return;
  e.preventDefault(); picKeyed = true; drawPicture();
};
function newPicture(p, bind) { remember(); pic = p; picCursor = { x: 0, y: 0 }; result = null; chain = null; $('g-bind').checked = !!bind; showSizes(); drawPicture(); solveSoon(); }
document.querySelectorAll('[data-try]').forEach(b => { b.onclick = () => newPicture(SAMPLES[b.dataset.try](), false); });
$('g-clear').onclick = () => newPicture(blank(pic.length, pic[0].length, yarn), false);
for (const k of ['ends', 'picks']) $(`g-${k}`).onchange = e => {
  const n = Number(e.target.value);
  if (!Number.isInteger(n) || n < 2 || n > 96) { say(`Choose from 2 to 96 ${k}.`); showSizes(); return; }
  const m = k === 'picks' ? n : pic.length, w = k === 'ends' ? n : pic[0].length;
  newPicture(from(m, w, (p, x) => pic[p % pic.length][x % pic[0].length]), $('g-bind').checked);
};
$('g-limit').onchange = $('g-bind').onchange = () => solveSoon();
$('g-image').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let bmp;
  try { bmp = await createImageBitmap(f); } catch { say('That file is not an image this browser can open.'); return; }
  attempt(() => {
    const k = Math.min(1, 800 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, c.width, c.height);
    const id = g.getImageData(0, 0, c.width, c.height);
    // the picture must fit in 96 threads both ways
    const ends = Math.max(2, Math.min(64, Math.floor(96 * c.width / c.height)));
    const { P, palette } = H.imageToPicture({ w: c.width, h: c.height, data: id.data }, { ends, colours: +$('g-colours').value });
    if (P[0].length < 2) throw new H.HeddleError('That image is too small to weave.');
    remember();
    palette.forEach((p, i) => { yarns[i] = p; yarnNames[i] = ''; });
    drawYarns();
    pic = P; result = null; chain = null; $('g-bind').checked = true; showSizes(); drawPicture(); solveSoon();
  });
};

// Solve in a worker, so painting never stalls; fall back to this thread if workers are not allowed.
let worker = null, job = 0, soon = 0;
function makeWorker() {
  try {
    const src = `${$('engine').textContent}\nonmessage = e => { try { postMessage({ job: e.data.job, r: Heddle.weavePicture(e.data.P, e.data.o) }); } catch (x) { postMessage({ job: e.data.job, error: x.message }); } };`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = e => { if (e.data.job !== job) return; busy = false; if (e.data.error) say(e.data.error); else showResult(e.data.r); };
    w.onerror = () => { worker = false; if (busy) solve(); };
    return w;
  } catch { return false; }
}
let busy = false;
function solveSoon() {
  clearTimeout(soon);
  $('g-send').disabled = true;
  soon = setTimeout(solve, 120);
}
function solve() {
  if ($('picture').hidden) return;
  const limit = Number($('g-limit').value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 40) { say('The longest float should be from 1 to 40.'); return; }
  if (busy && worker) { worker.terminate(); worker = null; }
  if (worker === null) worker = makeWorker();
  const o = { limit, bind: $('g-bind').checked, nearest: true };
  // the engine numbers colours from 0 without gaps; ours are places in the yarn row
  job++; busy = true;
  if (!result) verdict($('g-verdict'), true, 'Working it out…');
  if (worker) worker.postMessage({ job, P: pic, o });
  else { busy = false; attempt(() => showResult(H.weavePicture(pic, o))); }
}

function showResult(r) {
  result = r;
  const pct = (100 * (1 - r.wrong / r.cells));
  if (!r.proof) {
    verdict($('g-verdict'), true, 'Yes, this can be woven.', r.specks ? `${plural(r.specks, 'cell')} of ${r.cells} given up as tie-downs, so that no thread floats too far.` : 'Every cell shows exactly the colour you painted.');
  } else {
    verdict($('g-verdict'), false, 'No loom can weave this.', `The closest cloth found shows ${pct.toFixed(pct > 99.9 ? 2 : 1)}% of it${r.specks ? `, with ${plural(r.specks, 'cell')} used to tie down long floats` : ''}.`);
  }
  facts($('g-facts'), [
    ['Longest float', r.longest === Infinity ? 'endless' : r.longest > r.limit ? `${r.longest}, forced by the picture. Tie-downs would shorten it.` : String(r.longest)],
    ['Holds together', r.joined ? 'yes' : 'no'],
    ['Shafts', `${r.shafts}${r.leastShafts < r.shafts ? ` (${r.leastShafts} if floats did not matter)` : ''}`],
  ]);
  $('g-proof').hidden = !r.proof;
  if (r.proof) showCase(-1);
  const s = $('g-stage'), n = r.cloth[0].length;
  $('g-send').disabled = r.cloth.length > EDIT_MAX || n > EDIT_MAX;
  paintCloth($('g-cloth'), s, r.cloth, r.warp.map(c => yarns[c]), r.weft.map(c => yarns[c]), Math.max(3, Math.min(14, Math.max(s.clientWidth / n / 2, s.clientHeight / r.cloth.length / 2))), 0, null);
  drawPicture();
}

const colourName = c => yarnNames[c] || yarns[c];
function showCase(i) {
  const pr = result.proof, t = H.threadName(pr.thread, pr.ends);
  $('g-cases').replaceChildren(...pr.cases.map((k, j) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `${t} ${colourName(k.colour)}` });
    b.setAttribute('aria-pressed', j === i);
    b.onclick = () => showCase(j === i ? -1 : j);
    return b;
  }));
  const li = (text, cls) => Object.assign(document.createElement('li'), { textContent: text, className: cls || '' });
  chain = i < 0 ? null : pr.cases[i];
  if (!chain) {
    $('g-steps').replaceChildren();
    $('g-steps').before(Object.assign($('g-lead') || document.createElement('p'), { id: 'g-lead', textContent: `Whatever colour ${t} is, two crossings contradict each other. Choose a colour to follow the argument on the picture.` }));
  } else {
    $('g-lead')?.remove();
    const step = (ch, last) => ch.slice(1).map((s, j) => li(`${H.threadName(ch[j].thread, pr.ends)} is ${colourName(ch[j].colour)}, so ${H.threadName(s.thread, pr.ends)} must be ${colourName(s.colour)}.`, last && j === ch.length - 2 ? 'clash' : ''));
    $('g-steps').replaceChildren(...step(chain.first), ...step(chain.second, true), li(`${H.threadName(chain.thread, pr.ends)} cannot be both.`, 'clash'));
  }
  drawPicture();
}

$('g-send').onclick = () => {
  const r = result, D = r.cloth, base = { title: 'Picture', warpColors: r.warp.map(c => yarns[c]), weftColors: r.weft.map(c => yarns[c]) };
  const f = H.fitCloth(D, { feet: 1, ...base, budget: 1 });
  if (f.shafts > 32) { say(`This cloth needs ${f.shafts} shafts, more than the studio's loom has (32). The command line can save it as a WIF lift plan.`); return; }
  tab = 'loom'; remember();
  draft = f.treadles <= 32 ? f.draft : H.draftFromCloth(D, base);
  showTab('loom');
};

let resized = 0;
addEventListener('resize', () => { cancelAnimationFrame(resized); resized = requestAnimationFrame(() => { if (tab === 'loom') { drawDraft(); if (weaving) drawWoven(); else drawCloth(); } else { drawPicture(); if (result) showResult(result); } }); });

draft = H.tileDraft(draft, 6, 6);
$('apart').value = 45;
drawYarns(); showSizes(); hint(); showTab('loom');
window.heddleStudio = { get draft() { return draft; }, get result() { return result; }, get pic() { return pic; } };
})();
