import { View } from './view.js';
import { GALLERY, SAMPLE } from './gallery.js';

const $ = id => document.getElementById(id), el = (t, props = {}, ...kids) => { const e = Object.assign(document.createElement(t), props); e.append(...kids); return e; };
const store = { get(k) { try { return JSON.parse(localStorage.getItem('picot.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('picot.' + k, JSON.stringify(v)); } catch { /* private window */ } } };
let view = null, scene = null, tab = 'design', job = 0, along = null, shownFor = null;

// ------------------------------------------------------------ theme
const setDark = d => { document.documentElement.dataset.dark = d ? '1' : '0'; $('theme').textContent = d ? 'Light' : 'Dark'; view?.draw(); };
setDark(store.get('dark') ?? matchMedia('(prefers-color-scheme: dark)').matches);
$('theme').onclick = () => { const d = document.documentElement.dataset.dark !== '1'; setDark(d); store.set('dark', d); };
const status = (t, err = false) => { $('status').textContent = t; $('status').classList.toggle('err', err); $('status').hidden = !t; };

// ------------------------------------------------------------ engine
const worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })));
worker.onerror = e => status('The engine stopped: ' + e.message, true);
let timer = 0;
function run(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(() => { job++; const text = $(tab === 'design' ? 'toy' : 'written').value; store.set(tab, text); status('Working it out…'); worker.postMessage({ id: job, mode: tab, text }); }, delay);
}
worker.onmessage = ({ data }) => {
  if (data.id !== job) return;
  if (data.working) { if (!scene || !status.quiet) status(`Working out ${data.working}…`); return; }
  if (data.error) { status(data.error[0].toUpperCase() + data.error.slice(1), true); return; }
  show(data.scene);
  if (tab === 'design') { const w = data.scene.pieces.reduce((a, p) => (p.rms / p.size > a.rms / a.size ? p : a)); status(data.done ? `${data.scene.pieces.reduce((a, p) => a + p.stitches * p.make, 0)} stitches. Furthest from its shape: ${w.name}, typically ${w.rms.toFixed(1)} mm off.` : 'First draft. Improving the fit…'); } else status(data.scene.pieces.length ? data.scene.pieces.map(p => `${p.name}: ${p.dims.map(v => (v / 10).toFixed(1)).join(' × ')} cm`).join('   ') + (data.scene.waiting.length ? `   ${data.scene.waiting.join(' and ')} will appear once fixed.` : '') : 'No shape to show yet');
};

// ------------------------------------------------------------ pattern list
function show(s) {
  const key = tab + '|' + s.title, same = shownFor === key && scene?.pieces.length === s.pieces.length; scene = s; shownFor = key;
  if (!same) { along = null; $('pattern').scrollTop = 0; if (view) view.only = null; }
  if (view) { view.hot = null; view.setScene(s, same); }
  $('title').textContent = s.title;
  $('yarn').replaceChildren(...s.yarn.map(y => el('span', {}, Object.assign(el('span', { className: 'dot' }), { style: `background:${y.hex}` }), `about ${Math.ceil(y.metres)} m ${y.color}`)));
  $('pattern').replaceChildren(...s.pieces.map((p, i) => {
    const head = el('button', { title: 'Show only this piece', onclick: () => focus(view?.only === i ? null : i) }, Object.assign(el('span', { className: 'dot' }), { style: `background:${p.hex}` }), `${p.name[0].toUpperCase()}${p.name.slice(1)}`, el('small', { textContent: `make ${p.make}` + (p.rms !== undefined ? `, ${p.rms.toFixed(1)} mm off` : `, ${p.stitches} stitches`) }));
    const list = el('ol', {}, ...p.lines.map(l => { const b = el('button', { className: 'round' }, el('b', { textContent: l.from === l.to ? `R${l.from}` : `R${l.from}-${l.to}` }), el('span', { textContent: l.text }), el('i', { textContent: l.count })); b.dataset.p = i; b.dataset.f = l.from; b.dataset.t = l.to; return el('li', {}, b); }));
    return el('section', { className: 'piece' }, head, list, ...p.notes.map(n => el('p', { className: 'note', textContent: n })));
  }), ...(s.assembly.length ? [el('section', { className: 'piece' }, el('h2', { textContent: 'Assembly', style: 'padding:6px' }), ...s.assembly.map(n => el('p', { className: 'note', textContent: n })))] : []));
  for (const id of ['start', 'copy', 'save', 'print']) $(id).disabled = !s.pieces.length;
  if (s.problems) showProblems(s); syncFocus(); drawAlong();
}
function hot(piece, from, to) {
  if (view) { view.hot = piece === null ? null : { piece, from, to }; view.draw(); }
  document.querySelectorAll('.round').forEach(b => b.classList.toggle('hot', piece !== null && +b.dataset.p === piece && +b.dataset.f <= to && +b.dataset.t >= from));
}
const roundOf = e => e.target.closest?.('.round');
$('pattern').addEventListener('pointerover', e => { const b = roundOf(e); if (b && !along) hot(+b.dataset.p, +b.dataset.f, +b.dataset.t); });
$('pattern').addEventListener('focusin', e => { const b = roundOf(e); if (b && !along) hot(+b.dataset.p, +b.dataset.f, +b.dataset.t); });
$('pattern').addEventListener('pointerleave', () => { if (!along) hot(null); });
$('pattern').addEventListener('click', e => { const b = roundOf(e); if (!b) return; if (along) { along = { piece: +b.dataset.p, round: +b.dataset.f }; drawAlong(true); } else hot(+b.dataset.p, +b.dataset.f, +b.dataset.t); });
function focus(i) { if (!view) return; if (along && i !== null) { along = { piece: i, round: 1 }; drawAlong(true); return; } view.only = i; view.upto = Infinity; view.frame(true); syncFocus(); }
function syncFocus() { $('whole').hidden = !view || view.only === null || !!along || scene.pieces.length < 2; }
$('whole').onclick = () => focus(null);

// ------------------------------------------------------------ crochet along
const placeKey = () => 'place.' + scene.title;
$('start').onclick = () => { const p = store.get(placeKey()); along = p && scene.pieces[p.piece] && p.round <= scene.pieces[p.piece].rounds ? p : { piece: 0, round: 1 }; drawAlong(true); };
$('stop').onclick = () => { along = null; if (view) { view.only = null; view.upto = Infinity; view.frame(true); } hot(null); drawAlong(); syncFocus(); };
function drawAlong(moved) {
  document.body.classList.toggle('making', !!along); $('make').hidden = !along; $('start').hidden = !!along;
  if (!along) return;
  const p = scene.pieces[along.piece]; along.round = Math.min(along.round, p.rounds);
  const l = p.lines.find(l => l.from <= along.round && l.to >= along.round);
  $('where').textContent = `${p.name[0].toUpperCase()}${p.name.slice(1)}, round ${along.round} of ${p.rounds}`;
  $('now').textContent = `${l.text} (${l.count})`; $('prog').value = along.round / p.rounds;
  const last = along.round === p.rounds, end = last && along.piece === scene.pieces.length - 1;
  $('next').textContent = end ? 'Finish' : last ? 'Next piece' : 'Done, next round'; $('prev').disabled = along.piece === 0 && along.round === 1;
  if (view) { const changed = view.only !== along.piece; view.only = along.piece; view.upto = along.round; if (changed) view.frame(true); }
  hot(along.piece, along.round, along.round); store.set(placeKey(), along); syncFocus();
  if (moved) document.querySelector('.round.hot')?.scrollIntoView({ block: 'nearest' });
}
$('next').onclick = () => { const p = scene.pieces[along.piece]; if (along.round < p.rounds) along.round++; else if (along.piece + 1 < scene.pieces.length) along = { piece: along.piece + 1, round: 1 }; else { store.set(placeKey(), null); $('stop').click(); status(scene.assembly.length ? 'All pieces done. Sewing instructions are at the end of the pattern.' : 'All pieces done.'); $('pattern').scrollTop = 1e6; return; } drawAlong(true); };
$('prev').onclick = () => { if (along.round > 1) along.round--; else if (along.piece) along = { piece: along.piece - 1, round: scene.pieces[along.piece - 1].rounds }; drawAlong(true); };

// ------------------------------------------------------------ input
function setTab(t, go = true) {
  tab = t; for (const n of ['design', 'check']) { $('tab-' + n).setAttribute('aria-selected', n === t); $('tab-' + n).tabIndex = n === t ? 0 : -1; $('pane-' + n).hidden = n !== t; }
  $('modes').hidden = t === 'check'; if (t === 'check' && view) setMode('yarn'); if (go) run();
}
for (const n of ['design', 'check']) { $('tab-' + n).onclick = () => setTab(n); $('tab-' + n).onkeydown = e => { if (/Arrow(Left|Right)/.test(e.key)) { const o = n === 'design' ? 'check' : 'design'; setTab(o); $('tab-' + o).focus(); } }; }
$('gallery').append(...Object.entries(GALLERY).map(([n, t]) => el('button', { textContent: n, onclick: () => { $('toy').value = t; nudge(); run(); } })));
$('toy').oninput = () => { nudge(); run(350); }; $('written').oninput = () => run(350);
function nudge() { // a slider for whichever number the caret is on
  const t = $('toy'), s = t.value, c = t.selectionStart, from = s.lastIndexOf('\n', c - 1) + 1, lineEnd = s.indexOf('\n', c), line = s.slice(from, lineEnd < 0 ? undefined : lineEnd);
  let m = null; if (document.activeElement === t && !/^\s*(#|color|colour|toy)/.test(line)) for (const x of line.matchAll(/(?<![\w#.])-?\d+(?:\.\d+)?(?!\w)/g)) if (from + x.index <= c && c <= from + x.index + x[0].length) m = x;
  const box = $('nudge'); if (!m) { if (!box.contains(document.activeElement)) box.replaceChildren(el('span', { textContent: 'Click a number to get a slider for it. Sizes are in mm.' })); return; }
  const v = +m[0], whole = /^\s*stripes/.test(line), small = /^\s*gauge/.test(line), span = small ? 3 : Math.max(20, Math.round(Math.abs(v) * 0.8)), at = from + m.index; let len = m[0].length;
  const word = line.trim().split(/\s+/)[0], pos = /^(at|turn|tube|patch|eyes?)$/.test(word), lo = whole ? 1 : small ? Math.max(1, v - 3) : pos ? v - span : Math.max(3, v - span);
  const out = el('output', { textContent: m[0] }), r = el('input', { type: 'range', min: lo, max: v + span, step: small ? 0.1 : 1, value: v, ariaLabel: `${word} value` });
  r.oninput = () => { t.value = t.value.slice(0, at) + r.value + t.value.slice(at + len); len = r.value.length; out.textContent = r.value; run(120); };
  box.replaceChildren(el('span', { textContent: word }), r, out);
}
for (const e of ['click', 'keyup']) $('toy').addEventListener(e, nudge);
$('open').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (f.size > 20e6) { status('That file is over 20 MB. Simplify the model first.', true); return; }
  const name = f.name.replace(/\s+/g, '_').replace(/#/g, ''); worker.postMessage({ file: { name, text: await f.text() } });
  $('toy').value = `toy ${name.replace(/\.obj$/i, '')}\ngauge 5.1 x 4.6\ncolor yarn #b98a5e\n\n# longest side in mm; if it lies on its back, add: turn 90 0 0\n# start: the end to begin from (top, bottom, left, right, front, back)\npart body yarn\n  mesh ${name}\n  scale 130\n  start top\n`; setTab('design');
};
function showProblems(s) {
  const list = s.problems.map(p => {
    const d = el('div', { className: 'problem' }, el('b', { textContent: `Line ${p.line}. ` }), p.msg);
    for (const f of p.fixes ?? []) d.append(el('br'), el('button', { textContent: `Change ${f.from} to ${f.to}: ${f.text}`, onclick: () => { const L = $('written').value.split('\n'), i = p.line - 1, m = /^(\s*\S+\.?\s*\d+(?:\s*[-–—]\s*\w*\d+)?\s*[:.)=-]?\s+)/.exec(L[i]); L[i] = (m ? m[1] : '') + f.text; $('written').value = L.join('\n'); run(); } }));
    return d;
  });
  if (s.ok) list.push(el('div', { className: 'problem', textContent: 'Every round adds up.' })); $('problems').replaceChildren(...list);
}

// ------------------------------------------------------------ output
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(scene.text); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Could not copy'; } setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500); };
$('save').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([scene.text], { type: 'text/plain' })), download: scene.title.toLowerCase().replace(/\W+/g, '-') + '.txt' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
$('print').onclick = () => print();

// ------------------------------------------------------------ view
function setMode(m) { $('legend').hidden = m !== 'off'; if (view) { view.mode = m; view.draw(); } document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m)); }
$('modes').onclick = e => { if (e.target.dataset.m) setMode(e.target.dataset.m); };
try {
  view = new View($('view')); const tip = $('tip');
  const at = e => { const p = view.mode === 'shape' ? null : view.pick(e.clientX, e.clientY); tip.hidden = !p; if (p) { const q = scene.pieces[p.piece]; tip.textContent = `${q.name} R${p.round}, stitch ${p.stitch}` + (view.mode === 'off' ? `: ${p.off.toFixed(1)} mm off` : ''); tip.style.left = Math.min(e.clientX, innerWidth - 230) + 'px'; tip.style.top = Math.min(e.clientY, innerHeight - 50) + 'px'; } return p; };
  view.onhover = e => { if (scene && e.pointerType === 'mouse') { const p = at(e); if (!along) hot(p ? p.piece : null, p?.round, p?.round); } };
  view.onleave = () => { tip.hidden = true; if (!along) hot(null); };
  view.onclick = e => { const p = at(e); if (p && !along) { hot(p.piece, p.round, p.round); document.querySelector('.round.hot')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } if (e.pointerType !== 'mouse') setTimeout(() => { tip.hidden = true; }, 1600); };
} catch (e) { $('stage').append(el('p', { textContent: e.message, style: 'padding:70px 20px' })); }
setMode('yarn');
const saved = store.get('design'); $('toy').value = saved && !/^\s*mesh /m.test(saved) ? saved : Object.values(GALLERY)[0]; $('written').value = store.get('check') || SAMPLE;
setTab('design');
window.picot = { get scene() { return scene; }, get view() { return view; } };
