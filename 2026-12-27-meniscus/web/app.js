'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fix = (x, n = 2) => x == null ? '–' : (Math.abs(x) < 0.5 * 10 ** -n ? 0 : x).toFixed(n).replace('-', '−');
const sig = (x, n = 3) => x == null ? '–' : fix(x, Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(x) || 1))));

// ------------------------------------------------------------ engine
const worker = new Worker(URL.createObjectURL(new Blob([DATA.worker], { type: 'text/javascript' })));
worker.postMessage({ wasm: Uint8Array.from(atob(DATA.wasm), c => c.charCodeAt(0)) });
const waiting = new Map(); let serial = 0;
worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); data.ok ? w[0](data.out) : w[1](new Error(data.out)); };
const ask = (cmd, body = '', rgb) => new Promise((y, n) => { waiting.set(++serial, [y, n]); worker.postMessage({ id: serial, text: cmd + '\n' + body, rgb }); });
const json = async (cmd, body) => JSON.parse(await ask(cmd, body));

// ------------------------------------------------------------ the lens, kept as its own text
let lens = '', past = [], last = null;
const isRow = l => /^\s*(s|stop)\s/i.test(l);
const bare = l => l.split('#')[0].trim();
function rows(text = lens) {
  return text.split('\n').map((l, line) => ({ l, line })).filter(x => isRow(bare(x.l) + ' ')).map(({ l, line }) => {
    const t = bare(l).split(/\s+/), rest = t.slice(3);
    return { line, kind: t[0], r: t[1] ?? '', t: t[2] ?? '', glass: rest.find(x => !x.includes('=')) ?? '', more: rest.filter(x => x.includes('=')) };
  });
}
function setRow(i, change) {
  const lines = lens.split('\n'), r = { ...rows()[i], ...change };
  lines[r.line] = [r.kind.padEnd(4), r.r.padEnd(13), r.t.padEnd(13), r.glass, ...r.more].join(' ').trimEnd();
  return lines.join('\n');
}
const HEADS = [['aperture', 'Aperture', 'f/8'], ['field', 'Fields', '0'], ['waves', 'Colours, nm', '486.1 587.6* 656.3'], ['object', 'Object distance', 'inf']];
const headRe = w => new RegExp('^\\s*' + (w === 'waves' ? '(waves?|wavelengths)' : w === 'field' ? 'fields?' : w) + '\\s', 'i');
const getHead = w => { const l = lens.split('\n').find(l => headRe(w).test(l)); return l ? bare(l).replace(headRe(w), '').trim() : ''; };
function setHead(w, v) {
  const lines = lens.split('\n'), i = lines.findIndex(l => headRe(w).test(l)), n = `${w} ${v}`;
  if (i >= 0) v ? lines[i] = n : lines.splice(i, 1); else if (v) lines.splice(Math.max(0, lines.findIndex(l => isRow(l))), 0, n);
  return lines.join('\n');
}
function commit(text, { keep = true } = {}) {
  if (text === lens) return;
  if (keep) { past.push(lens); if (past.length > 200) past.shift(); }
  lens = text; $('#undo').disabled = !past.length;
  table(); study();
}

let running = false, again = null;
async function study(n = 48) {
  if (running) { again = n; return; }
  running = true;
  const text = lens;
  try { const s = await json(`study n=${n}`, text); last = s; last.text = text; $('#error').hidden = true; show(s); }
  catch (e) { fail(e.message); }
  running = false;
  if (again !== null) { const m = again; again = null; study(m); } else if (n >= 48) lazy();
}
function fail(m) { $('#error').textContent = m[0].toUpperCase() + m.slice(1) + '.'; $('#error').hidden = false; }

// ------------------------------------------------------------ table
const heads = $('#heads');
heads.innerHTML = HEADS.map(([w, label, ph]) => `<label for="h-${w}">${label}</label><input id="h-${w}" data-w="${w}" placeholder="${ph}" spellcheck="false" autocomplete="off">`).join('');
heads.onchange = e => commit(setHead(e.target.dataset.w, e.target.value.trim()));
function table() {
  for (const i of $$('input', heads)) i.value = getHead(i.dataset.w);
  $('#text').value = lens;
  const cell = (i, k, v, what) => {
    const free = v.endsWith('~'), plain = free ? v.slice(0, -1) : v;
    const mark = k === 'glass' && !v ? '<i style="width:12px"></i>' : `<button class="free ${free ? 'on' : ''}" aria-pressed="${free}" title="${free ? 'May change' : 'Fixed'}" aria-label="Let the optimiser change ${what} ${i + 1}" data-i="${i}" data-k="${k}"></button>`;
    return `<td><div class="cell"><input value="${esc(plain)}" data-i="${i}" data-k="${k}" aria-label="${what} ${i + 1}" ${k === 'glass' ? 'list="glasses" placeholder="air"' : 'inputmode="decimal"'} autocomplete="off" spellcheck="false">${mark}</div></td>`;
  };
  $('#rows tbody').innerHTML = rows().map((r, i) => `<tr><td>${i + 1}${/stop/i.test(r.kind) ? ' stop' : ''}</td>${cell(i, 'r', r.r, 'radius')}${cell(i, 't', r.t, 'gap')}${cell(i, 'glass', r.glass, 'glass')}</tr>`
    + (r.more.length ? `<tr><td></td><td colspan="3" class="more">${esc(r.more.join('  '))}</td></tr>` : '')).join('');
}
$('#rows').addEventListener('change', e => {
  const { i, k } = e.target.dataset, r = rows()[i], was = r[k].endsWith('~');
  let v = e.target.value.trim().replace(/\s+/g, '');
  if (/^air$/i.test(v)) v = '';
  if (k !== 'glass' && !v) { table(); return; }
  commit(setRow(+i, { [k]: v + (was && v && !v.endsWith('~') ? '~' : '') }));
});
$('#rows').addEventListener('click', e => {
  const b = e.target.closest('button.free'); if (!b) return;
  const { i, k } = b.dataset, v = rows()[i][k];
  commit(setRow(+i, { [k]: v.endsWith('~') ? v.slice(0, -1) : v + '~' }));
  $(`button[data-i="${i}"][data-k="${k}"]`).focus();
});
$('#apply').onclick = () => commit($('#text').value);
$('#undo').onclick = () => { lens = past.pop(); $('#undo').disabled = !past.length; table(); study(); };
$('#save').onclick = () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lens], { type: 'text/plain' }));
  a.download = (last?.name || 'lens').replace(/[^\w.-]+/g, '-') + '.lens'; a.click(); URL.revokeObjectURL(a.href);
};
const design = $('#design');
design.innerHTML = Object.keys(DATA.designs).map(k => `<option>${esc(k)}</option>`).join('') + '<option hidden value="">Invented</option>';
design.onchange = () => { $('#result').textContent = ''; commit(DATA.designs[design.value]); };

async function improve(all) {
  const from = lens, bs = [$('#opt'), $('#optall')];
  bs.forEach(b => b.disabled = true); $('#result').textContent = 'Working…';
  try {
    const r = await json(`optimise all=${all ? 1 : 0}`, from);
    if (lens !== from) { $('#result').textContent = 'The lens was edited meanwhile, so the result was dropped.'; return; }
    commit(r.text);
    $('#result').textContent = `Average blur ${r.before == null ? 'unknown' : fix(r.before) + ' µm'} → ${fix(r.after)} µm.` + (r.swaps.length ? ` Glass: ${r.swaps.map(s => s.replace('->', '→')).join(', ')}.` : '') + (r.before != null && r.after > 0.999 * r.before ? ' Nothing better was found: the focal length is held, so it takes several marked values to gain anything.' : '');
  } catch (e) { $('#result').textContent = e.message[0].toUpperCase() + e.message.slice(1) + '.'; }
  finally { bs.forEach(b => b.disabled = false); }
}
$('#opt').onclick = () => {
  if (!rows().some(r => [r.r, r.t, r.glass, ...r.more].some(v => v.endsWith('~')))) { $('#result').textContent = 'Nothing is marked. Click the circles beside the values that may change.'; return; }
  improve(false);
};
$('#optall').onclick = () => improve(true);
$('#refocus').onclick = () => {
  if (!last || last.text !== lens) return;
  const r = rows(), n = r.length - 1, free = r[n].t.endsWith('~') ? '~' : '';
  commit(setRow(n, { t: +(last.back + last.shift).toPrecision(8) + free }));
};

// ------------------------------------------------------------ drawing
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const mix = (a, b, t) => { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); const [x, y] = [p(a), p(b)]; return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
// Fields are ordered, so they get one hue from light to dark. Colours of light get their own.
const fieldColour = (i, n) => { const t = n < 2 ? 0.5 : i / (n - 1), [a, b, c] = ['--f0', '--f1', '--f2'].map(css); return t < 0.5 ? mix(a, b, t * 2) : mix(b, c, t * 2 - 1); };
function waveColour(s, w) {
  const order = s.waves.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).findIndex(x => x[1] === w), n = s.waves.length;
  if (n === 1) return css('--w0');
  return css(order === 0 ? '--w0' : order === n - 1 ? '--w2' : '--w1');
}
const deg = (s, f) => `${+(+f).toFixed(2)}${s.near ? ' mm' : '°'}`;
let drag = null;
function show(s) {
  const box = $('#drawing'); box.innerHTML = s.svg;
  const svg = $('svg', box);
  s.fields.forEach((_, i) => $$(`.ray.f${i}`, svg).forEach(p => p.setAttribute('stroke', fieldColour(i, s.fields.length))));
  for (const p of $$('.surf', svg)) { const h = p.cloneNode(); h.setAttribute('class', 'hit' + (drag?.i == p.dataset.s ? ' on' : '')); h.removeAttribute('stroke'); h.removeAttribute('stroke-width'); svg.append(h); }
  $('#legend').innerHTML = s.fields.map((f, i) => `<span class="key"><i style="background:${fieldColour(i, s.fields.length)}"></i>${deg(s, f.f)}${s.near ? ' off centre' : ' off axis'}</span>`).join('');
  const f = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  $('#facts').innerHTML = f('Focal length', fix(s.efl) + ' mm') + (s.near ? f('Magnification', fix(s.mag, 3)) : '') + f('f-number', 'f/' + sig(s.fno)) + f('Length', fix(s.track, 1) + ' mm') + f('Average blur', fix(s.overall) + ' µm') + f('Diffraction limit', fix(s.airy) + ' µm');
  if (s.faults.length) fail('This lens cannot be built: ' + s.faults.join('; '));
  quality(s); aberrations(s);
}
$('#drawing').addEventListener('pointerdown', e => {
  const h = e.target.closest?.('.hit'); if (!h || !last || last.text !== lens) return;
  e.preventDefault();
  const svg = h.ownerSVGElement, i = +h.dataset.s, b = h.getBBox(), k = +svg.dataset.k;
  const r = parseFloat(rows()[i].r), c = Number.isFinite(r) ? 1 / r : 0;
  drag = { i, x: e.clientX, c, half: b.height / 2 / k, unit: svg.getScreenCTM().a * k, from: lens, free: rows()[i].r.endsWith('~') ? '~' : '' };
  h.classList.add('on');
});
addEventListener('pointermove', e => {
  if (!drag) return;
  // The rim follows the pointer; the vertex stays. Steer clear of a full hemisphere.
  const lim = 0.95 / drag.half, c = Math.max(-lim, Math.min(lim, drag.c + 2 * (e.clientX - drag.x) / drag.unit / drag.half ** 2));
  lens = setRow(drag.i, { r: (Math.abs(c) < 1e-7 ? 'inf' : String(+(1 / c).toPrecision(5))) + drag.free });
  table(); study(24);
});
const drop = () => { if (!drag) return; const f = drag.from; drag = null; if (lens !== f) { past.push(f); $('#undo').disabled = false; } study(); };
addEventListener('pointerup', drop); addEventListener('pointercancel', drop);

// ------------------------------------------------------------ plots
const tip = $('#tip');
function hint(e, text) {
  if (!text) { tip.hidden = true; return; }
  tip.textContent = text; tip.hidden = false;
  const w = tip.offsetWidth; tip.style.left = Math.min(innerWidth - w - 8, Math.max(8, e.clientX + 14)) + 'px'; tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 12) + 'px';
}
const nice = x => { const p = 10 ** Math.floor(Math.log10(x)); return p * [1, 2, 5, 10].find(m => m * p >= x * 0.9999); };
const path = (p, X, Y) => p.map((q, i) => (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('');
/** Line chart. lines: {pts, colour, dash, name}. */
function chart(el, { w = 640, h = 240, x, y, lines, xl, yl, vals }) {
  const L = 44, B = 34, T = 8, R = 10, X = v => L + (v - x[0]) / (x[1] - x[0]) * (w - L - R), Y = v => T + (y[1] - v) / (y[1] - y[0]) * (h - T - B);
  const ticks = ([a, b], n) => { const s = nice((b - a) / n), o = []; for (let v = Math.ceil(a / s - 1e-9) * s; v <= b + s * 1e-9; v += s) o.push(+v.toPrecision(6)); return o; };
  const tx = ticks(x, w > 400 ? 8 : 4), ty = ticks(y, 4);
  const digits = s => Math.max(0, -Math.floor(Math.log10(Math.abs(s[1] - s[0]) || 1) + 1e-9));
  el.innerHTML = `<svg class="plot" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(yl + ' against ' + xl)}">`
    + ty.map(v => `<line class="${v === 0 ? 'zero' : 'grid'}" x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${fix(v, digits(ty))}</text>`).join('')
    + tx.map(v => `<text x="${X(v)}" y="${h - B + 15}" text-anchor="middle">${fix(v, digits(tx))}</text>`).join('')
    + `<text x="${(L + w - R) / 2}" y="${h - 3}" text-anchor="middle">${xl}</text>`
    + `<svg x="${L}" y="${T}" width="${w - L - R}" height="${h - T - B}" viewBox="${L} ${T} ${w - L - R} ${h - T - B}" overflow="hidden">`
    + lines.map(l => `<path class="l" d="${path(l.pts, X, Y)}" stroke="${l.colour}" ${l.dash ? 'stroke-dasharray="5 4"' : ''}/>`).join('') + '</svg>'
    + `<line class="zero cross" y1="${T}" y2="${h - B}" visibility="hidden"/></svg>`;
  const svg = $('svg', el), cross = $('.cross', el);
  svg.onpointermove = e => {
    const p = (e.clientX - svg.getBoundingClientRect().left) / svg.getScreenCTM().a, v = x[0] + (p - L) / (w - L - R) * (x[1] - x[0]);
    if (v < x[0] || v > x[1]) { svg.onpointerleave(); return; }
    cross.setAttribute('x1', X(v)); cross.setAttribute('x2', X(v)); cross.setAttribute('visibility', 'visible');
    const at = pts => { let i = pts.findIndex(q => q[0] >= v); if (i < 0) return null; if (!i) return pts[0][1]; const [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0] || 1); };
    hint(e, `${xl}: ${sig(v)}\n` + lines.map(l => `${l.name}: ${vals(at(l.pts))}`).join('\n'));
  };
  svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); hint(); };
}
const waveKeys = s => s.waves.map((w, i) => `<span class="key"><i class="dot" style="background:${waveColour(s, i)}"></i>${+w.toFixed(1)} nm</span>`).join('');

function quality(s) {
  const n = s.fields.length;
  // One scale for all spots, so that they can be compared by eye.
  const reach = nice(Math.max(s.airy, ...s.fields.map(f => f.radius)) * 1.05);
  const narrow = innerWidth < 700, cols = `repeat(${Math.min(n, narrow ? 3 : 4)},minmax(0,1fr))`;
  $('#spots').style.gridTemplateColumns = cols; $('#fans').style.gridTemplateColumns = narrow ? '' : cols;
  $('#spots').innerHTML = s.fields.map((f, i) => {
    const X = v => 100 + v / reach * 92, Y = v => 100 - v / reach * 92;
    return `<figure><figcaption><b>${deg(s, f.f)}</b> &nbsp;${fix(f.rms)} µm rms</figcaption><svg class="plot" viewBox="0 0 200 200" role="img" aria-label="Spot at ${deg(s, f.f)}: ${fix(f.rms)} micrometres rms">
      <rect x="4" y="4" width="192" height="192" fill="var(--faint)" rx="4"/>
      ${f.pts.map(p => `<circle cx="${X(p[1]).toFixed(1)}" cy="${Y(p[2] - f.centroid).toFixed(1)}" r="1.5" fill="${waveColour(s, p[0])}" fill-opacity=".75"/>`).join('')}
      <circle class="ring" cx="100" cy="100" r="${s.airy / reach * 92}"/></svg></figure>`;
  }).join('') + `<p class="note" style="grid-column:1/-1">${waveKeys(s)} The ring is the blur of a perfect lens (${fix(s.airy)} µm). Each square is ${+(2 * reach * 96 / 92).toFixed(1)} µm wide.</p>`;
  // Show up to where contrast is mostly gone.
  let top = 0;
  for (const f of s.fields) for (const k of ['tan', 'sag']) f[k].forEach((v, i) => { if (v > 0.1) top = Math.max(top, i * f.step); });
  top = nice(Math.max(10, Math.min(top * 1.05, s.cutoff)));
  const lines = s.fields.flatMap((f, i) => (f.f === 0 ? ['tan'] : ['tan', 'sag']).map(k => ({ pts: f[k].map((v, j) => [j * f.step, v]), colour: fieldColour(i, n), dash: k === 'sag', name: f.f === 0 ? deg(s, f.f) : `${deg(s, f.f)} ${k === 'tan' ? 'radial' : 'sideways'}` })));
  chart($('#mtf'), { w: narrow ? 380 : 760, h: narrow ? 220 : 250, x: [0, top], y: [0, 1], lines, xl: 'line pairs per mm', yl: 'contrast', vals: v => v == null ? '–' : fix(v) });
  $('#mtf').insertAdjacentHTML('beforeend', `<p class="note">${s.fields.map((f, i) => `<span class="key"><i style="background:${fieldColour(i, n)}"></i>${deg(s, f.f)}</span>`).join('')} Solid: detail spaced away from the axis. Dashed: sideways.${s.fields.every(f => f.sound) ? '' : ' The blur is so large that fine detail is only roughly known.'}</p>`);
  $('#quality').innerHTML = '<tr><th>Field</th><th>Image height, mm</th><th>Blur rms, µm</th><th>Largest, µm</th><th>Wave error, λ</th><th>Distortion</th><th>Brightness</th></tr>'
    + s.fields.map(f => `<tr><td>${deg(s, f.f)}</td><td>${fix(f.y, 3)}</td><td>${fix(f.rms)}</td><td>${fix(f.radius)}</td><td>${fix(f.wave, 3)}</td><td>${fix(f.dist)}%</td><td>${fix(f.light, 0)}%</td></tr>`).join('');
}

const NAMES = ['Spherical', 'Coma', 'Astigmatism', 'Petzval', 'Distortion', 'Axial colour', 'Lateral colour'];
function aberrations(s) {
  const all = [...s.seidel, NAMES.map((_, j) => s.seidel.reduce((a, r) => a + r[j], 0))];
  const big = NAMES.map((_, j) => Math.max(1e-9, ...all.map(r => Math.abs(r[j]))));
  $('#seidel').innerHTML = `<tr><th>Surface</th>${NAMES.map(n => `<th>${n}</th>`).join('')}</tr>` + all.map((r, i) => `<tr class="${i === s.seidel.length ? 'sum' : ''}"><td>${i === s.seidel.length ? 'Total' : i + 1}</td>${r.map((v, j) => {
    const w = Math.abs(v) / big[j] * 49;
    return `<td>${fix(v, 1)}<svg class="mini" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><line x1="50" x2="50" y1="0" y2="5" stroke="var(--soft)" stroke-width=".8"/><rect y=".5" height="4" x="${v < 0 ? 50 - w : 50}" width="${w}" fill="var(${v < 0 ? '--neg' : '--bar'})"/></svg></td>`;
  }).join('')}</tr>`).join('');
  const reach = nice(Math.max(1e-3, ...s.fields.flatMap(f => f.fans.flatMap(q => [...q.tan, ...q.sag].map(p => Math.abs(p[1]))))));
  const box = $('#fans');
  box.innerHTML = s.fields.map(f => `<figure><figcaption><b>${deg(s, f.f)}</b> &nbsp;error, µm</figcaption><div></div></figure>`).join('')
    + `<p class="note" style="grid-column:1/-1">${waveKeys(s)} Solid: rays up and down the aperture. Dashed: side to side. A perfect lens gives a flat line.</p>`;
  s.fields.forEach((f, i) => chart($$('figure div', box)[i], {
    w: 260, h: 200, x: [-1, 1], y: [-reach, reach], xl: 'place in the aperture', yl: 'ray error', vals: v => v == null ? 'blocked' : fix(v) + ' µm',
    lines: f.fans.flatMap((q, w) => (f.f === 0 ? ['tan'] : ['tan', 'sag']).map(k => ({ pts: q[k], colour: waveColour(s, w), dash: k === 'sag', name: `${+s.waves[w].toFixed(1)} nm${f.f === 0 ? '' : k === 'tan' ? ' up/down' : ' side'}` }))),
  }));
  const c = $('#curves');
  if (!s.curve.length) { c.innerHTML = '<p class="note">This lens is specified on its axis only.</p>'; return; }
  c.innerHTML = '<figure><figcaption>Best focus, mm from the image plane</figcaption><div></div></figure><figure><figcaption>Distortion, %</figcaption><div></div></figure>';
  const span = v => { const m = nice(Math.max(1e-3, ...v.map(Math.abs))); return [-m, m]; }, x = [0, Math.abs(s.curve.at(-1)[0])], P = j => s.curve.map(p => [Math.abs(p[0]), p[j]]);
  const xl = s.near ? 'object height, mm' : 'degrees off axis', d = $$('figure div', c);
  chart(d[0], { w: 340, h: 200, x, y: span([...P(1), ...P(2)].map(p => p[1])), xl, yl: 'focus', vals: v => fix(v, 3) + ' mm', lines: [{ pts: P(1), colour: css('--bar'), name: 'radial' }, { pts: P(2), colour: css('--bar'), dash: 1, name: 'sideways' }] });
  chart(d[1], { w: 340, h: 200, x, y: span(P(3).map(p => p[1])), xl, yl: 'distortion', vals: v => fix(v, 3) + '%', lines: [{ pts: P(3), colour: css('--bar'), name: 'distortion' }] });
  d[0].insertAdjacentHTML('beforeend', '<p class="note">Solid: radial detail. Dashed: sideways.</p>');
}

// ------------------------------------------------------------ slower panels, worked out only when open
const open = { left: 'rx', right: 'image' };
for (const l of $$('[role=tablist]')) {
  const pick = b => {
    open[l.dataset.tabs] = b.dataset.tab;
    for (const t of $$('[role=tab]', l)) { const on = t === b; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $(`[data-panel=${t.dataset.tab}]`).hidden = !on; }
    lazy();
  };
  l.onclick = e => { const b = e.target.closest('[role=tab]'); if (b) pick(b); };
  l.onkeydown = e => { const t = $$('[role=tab]', l), i = t.indexOf(e.target), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d && i >= 0) { const b = t[(i + d + t.length) % t.length]; b.focus(); pick(b); } };
}
let lazyKey = '';
function lazy() {
  if (!last || last.text !== lens) return;
  const key = JSON.stringify([lens, open.right, $('#where').value, $('#pixel').value, $('#plain').checked, $('#grade').value, photo?.id]);
  if (key === lazyKey) return;
  if (open.right === 'picture') { lazyKey = key; picture(key); }
  if (open.right === 'shop') { lazyKey = key; workshop(key); }
}
let photo = null;
async function picture(key) {
  const cv = $('#canvas'), where = $('#where').value, whole = where === 'whole', x = whole ? 0 : where * 0.83, y = whole ? 0 : where * 0.55;
  cv.classList.add('busy'); $('#pixel').disabled = whole; $('#picnote').textContent = 'Tracing the picture…';
  try {
    const out = await ask(`picture w=720 h=480 ${whole ? '' : `pixel=${$('#pixel').value} x=${x} y=${y}`} plain=${$('#plain').checked ? 1 : 0}`, lens, photo?.rgb);
    if (key !== lazyKey) return;
    const g = cv.getContext('2d'), d = g.createImageData(720, 480);
    for (let i = 0, j = 0; i < out.length; i += 3, j += 4) { d.data[j] = out[i]; d.data[j + 1] = out[i + 1]; d.data[j + 2] = out[i + 2]; d.data[j + 3] = 255; }
    g.putImageData(d, 0, 0);
    $('#picnote').textContent = $('#plain').checked ? 'The picture as it is, before the lens.' : (whole ? 'The corners of the picture reach the edge of the field. ' : `A patch ${(0.72 * $('#pixel').value).toFixed(2)} mm wide on the sensor. `) + 'Blur, colour fringes, distortion and darkening come from traced rays; diffraction is not included.';
  } catch (e) { if (key === lazyKey) { cv.getContext('2d').clearRect(0, 0, 720, 480); $('#picnote').textContent = 'No picture: ' + e.message + '.'; } }
  finally { if (key === lazyKey) cv.classList.remove('busy'); }
}
for (const s of ['#where', '#pixel', '#plain', '#grade']) $(s).onchange = lazy;
$('#file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const b = await createImageBitmap(f), c = new OffscreenCanvas(720, 480), g = c.getContext('2d'), k = Math.max(720 / b.width, 480 / b.height);
    g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, 720, 480);
    g.drawImage(b, (720 - b.width * k) / 2, (480 - b.height * k) / 2, b.width * k, b.height * k);
    const d = g.getImageData(0, 0, 720, 480).data, rgb = new Uint8Array(720 * 480 * 3);
    for (let i = 0, j = 0; i < d.length; i += 4) { rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2]; }
    photo = { rgb, id: Math.random() }; lazy();
  } catch { $('#picnote').textContent = 'That file could not be read as a picture.'; }
};
$('#card').onclick = () => { photo = null; $('#file').value = ''; lazy(); };

async function workshop(key) {
  const box = $('#histogram'); box.classList.add('busy');
  try {
    const b = await json(`tolerance grade=${$('#grade').value} count=400`, lens);
    if (key !== lazyKey) return;
    const g = b.grade, made = b.made.filter(x => x != null);
    $('#gradenote').textContent = `Limits each way: radius ${g.radius}%, thickness ${g.thick} mm, index ${g.index}, decentre ${g.decentre} mm, tilt ${g.tilt}′.`;
    const lo = Math.min(b.nominal, made[0]), hi = Math.max(made[Math.floor(made.length * 0.99)], lo * 1.02), st = nice((hi - lo) / 24), a0 = Math.floor(lo / st) * st, n = Math.ceil((hi - a0) / st);
    const bins = Array(n).fill(0); for (const v of made) bins[Math.min(n - 1, Math.max(0, Math.floor((v - a0) / st)))]++;
    const W = 760, H = 210, L = 44, B = 34, top = nice(Math.max(...bins)), X = v => L + (v - a0) / (n * st) * (W - L - 10), Y = v => 22 + (1 - v / top) * (H - 22 - B), d = Math.max(0, -Math.floor(Math.log10(st) + 1e-9));
    box.innerHTML = `<svg class="plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of blur">` + [0, .5, 1].map(t => `<line class="${t ? 'grid' : 'zero'}" x1="${L}" x2="${W - 10}" y1="${Y(t * top)}" y2="${Y(t * top)}"/><text x="${L - 6}" y="${Y(t * top) + 4}" text-anchor="end">${t * top}</text>`).join('')
      + bins.map((v, i) => { const x = X(a0 + i * st), w = (W - L - 10) / n - 2, y = Y(v), h = Y(0) - y, r = Math.min(4, h, w / 2); return `<path data-t="${fix(a0 + i * st, d)}–${fix(a0 + (i + 1) * st, d)} µm${i === n - 1 ? ' or more' : ''}: ${v} lenses" fill="var(--bar)" d="M${x + 1} ${Y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}Z"/>`; }).join('')
      + Array.from({ length: n + 1 }, (_, i) => i).filter(i => i % Math.ceil(n / 8) === 0).map(i => `<text x="${X(a0 + i * st)}" y="${H - B + 15}" text-anchor="middle">${fix(a0 + i * st, d)}</text>`).join('')
      + `<text x="${(L + W) / 2}" y="${H - 3}" text-anchor="middle">average blur, µm</text><line x1="${X(b.nominal)}" x2="${X(b.nominal)}" y1="16" y2="${Y(0)}" stroke="var(--ink)" stroke-width="1.5"/><text x="${X(b.nominal)}" y="11" text-anchor="${X(b.nominal) < 110 ? 'start' : 'middle'}" style="fill:var(--ink)">as designed ${fix(b.nominal)}</text></svg>`
      + `<p class="note">Half of them are better than ${fix(b.made[Math.floor(b.made.length / 2)])} µm and nine in ten better than ${fix(b.made[Math.floor(b.made.length * 0.9)])} µm.</p>`;
    $$('path', box).forEach(p => { p.onpointermove = e => hint(e, p.dataset.t); p.onpointerleave = () => hint(); });
    const top8 = b.blame.slice(0, 8), m = Math.max(1e-9, ...top8.map(x => x[1] ?? 0));
    $('#blame').innerHTML = top8.map(([k, v]) => `<span>${esc(k[0].toUpperCase() + k.slice(1))}</span><i style="width:${Math.max(0, (v ?? m) / m * 100)}%"></i><span>${v == null ? 'no image' : fix(v)}</span>`).join('');
  } catch (e) { if (key === lazyKey) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; $('#blame').innerHTML = ''; } }
  finally { if (key === lazyKey) box.classList.remove('busy'); }
}

// ------------------------------------------------------------ inventor
let hunt = 0;
$('#spec').onsubmit = async e => {
  e.preventDefault();
  const id = ++hunt, form = Object.fromEntries(new FormData(e.target)), bar = $('#progress'), note = $('.note', bar), list = $('#found');
  const args = Object.entries(form).filter(([, v]) => String(v).trim()).map(([k, v]) => `${k}=${String(v).trim().replace(/\s/g, '')}`).join(' ');
  list.innerHTML = ''; bar.hidden = false; $('#go').disabled = true; $('#stop').disabled = false;
  const names = ['Trying random starts', 'Tracing the promising ones', 'Polishing the best', 'Choosing glasses'];
  try {
    await ask('invent ' + args);
    for (;;) {
      if (id !== hunt) return;
      const r = await json('step n=' + (bar.dataset.stage === '0' ? 25 : bar.dataset.stage === '1' ? 5 : 1));
      if (id !== hunt) return;
      bar.dataset.stage = r.stage;
      if (r.stage === 4) {
        bar.hidden = true;
        list.innerHTML = r.found.map((f, i) => `<li><button aria-pressed="false" data-i="${i}">${f.svg}<span><b>${fix(f.rms)} µm</b>${esc(f.kin)}<br>${esc(f.shape)} &nbsp;${fix(f.length, 1)} mm long</span></button></li>`).join('');
        list.onclick = e => { const b = e.target.closest('button'); if (b) take(r.found[b.dataset.i], b); };
        take(r.found[0], $('button', list));
        list.insertAdjacentHTML('beforeend', '<li class="note">Ranked by blur and distortion together. More starts search harder.</li>');
        break;
      }
      $('i', bar).style.width = (r.stage + r.part) * 25 + '%'; note.textContent = names[r.stage] + '…';
    }
  } catch (err) { if (id === hunt) { bar.hidden = true; list.innerHTML = `<li class="note">${esc(err.message[0].toUpperCase() + err.message.slice(1))}.</li>`; } }
  finally { bar.dataset.stage = 0; if (id === hunt) { $('#go').disabled = false; $('#stop').disabled = true; } }
};
function take(f, b) { $$('#found button').forEach(x => x.setAttribute('aria-pressed', x === b)); design.value = ''; $('#result').textContent = ''; commit(f.text); }
$('#stop').onclick = () => { hunt++; $('#progress').hidden = true; $('#go').disabled = false; $('#stop').disabled = true; };
$('#progress').dataset.stage = 0;

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => last && show(last));
json('glasses').then(g => { $('#glasses').innerHTML = g.map(([n, a, v]) => `<option value="${esc(n)}">${a.toFixed(3)} / ${v.toFixed(1)}</option>`).join(''); });
lens = DATA.designs[design.value = Object.keys(DATA.designs)[0]]; table(); study();
