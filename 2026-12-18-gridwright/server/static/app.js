{
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ---------- state ----------
const S = {
  w: 15, h: 15,
  cells: [],      // '#', '' or 'A'..'Z'
  auto: [],       // true if letter came from autofill
  sel: 0, dir: 0, // dir 0 across, 1 down
  sym: true, minScore: 35,
  clues: {},      // key "start-dir" -> text
  title: '', author: '',
  mode: 'build',
  report: null, dead: new Set(), ghost: null, // ghost = {cells:[], word}
  play: null,     // {cells, wrong:Set, revealed:Set, good:Set, start, elapsed, paused, done}
};
let L = null; // layout: {numbers, slots, cellSlots}
const undo = [], redo = [];

const STARTER = [
  '....#....#.....', '....#....#.....', '....#....#.....', '.......#....###',
  '###....#.......', '.....#....#....', '......#....#...', '...#.......#...',
  '...#....#......', '....#....#.....', '.......#....###', '###....#.......',
  '.....#....#....', '.....#....#....', '.....#....#....'];

function blank(w, h) {
  S.w = w; S.h = h;
  S.cells = Array(w * h).fill(''); S.auto = Array(w * h).fill(false);
  S.clues = {}; S.sel = 0; S.dir = 0; S.dead.clear(); S.play = null;
}
function loadText(rows) {
  const h = rows.length, w = rows[0].length;
  blank(w, h);
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    S.cells[y * w + x] = ch === '#' ? '#' : (/[A-Z]/i.test(ch) ? ch.toUpperCase() : '');
  }));
  S.sel = S.cells.findIndex(c => c !== '#'); if (S.sel < 0) S.sel = 0;
}
const gridText = (cells = S.cells) => {
  let out = '';
  for (let y = 0; y < S.h; y++) {
    for (let x = 0; x < S.w; x++) { const c = cells[y * S.w + x]; out += c === '#' ? '#' : (c || '.'); }
    out += '\n';
  }
  return out;
};

// ---------- layout (mirrors grid.Layout in Go) ----------
function layout() {
  const {w, h, cells} = S, n = w * h;
  const white = (y, x) => y >= 0 && x >= 0 && y < h && x < w && cells[y * w + x] !== '#';
  const numbers = Array(n).fill(0), cellSlots = Array.from({length: n}, () => [-1, -1]);
  const across = [], down = [];
  let num = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!white(y, x)) continue;
    const a = !white(y, x - 1) && white(y, x + 1), d = !white(y - 1, x) && white(y + 1, x);
    if (!a && !d) continue;
    numbers[y * w + x] = ++num;
    if (a) { const c = []; for (let xx = x; white(y, xx); xx++) c.push(y * w + xx); across.push({num, dir: 0, cells: c}); }
    if (d) { const c = []; for (let yy = y; white(yy, x); yy++) c.push(yy * w + x); down.push({num, dir: 1, cells: c}); }
  }
  const slots = [...across, ...down];
  slots.forEach((s, id) => { s.id = id; s.key = s.cells[0] + '-' + s.dir; s.cells.forEach(i => cellSlots[i][s.dir] = id); });
  L = {numbers, slots, cellSlots};
}
const slotAt = (i, dir) => { if (!L || S.cells[i] === '#') return null; const id = L.cellSlots[i][dir]; return id >= 0 ? L.slots[id] : null; };
const curSlot = () => slotAt(S.sel, S.dir) || slotAt(S.sel, 1 - S.dir);
const slotName = s => s ? `${s.num}-${s.dir ? 'Down' : 'Across'}` : '—';
const letters = () => S.mode === 'play' ? S.play.cells : S.cells;
const pattern = s => s.cells.map(i => letters()[i] || '?').join('');

// ---------- history ----------
function snapshot() { return {w: S.w, h: S.h, cells: S.cells.slice(), auto: S.auto.slice(), clues: {...S.clues}}; }
function pushUndo() { undo.push(snapshot()); if (undo.length > 300) undo.shift(); redo.length = 0; }
function restore(snap) {
  if (snap.w !== S.w || snap.h !== S.h) { S.w = snap.w; S.h = snap.h; board.innerHTML = ''; $('#size').value = S.w; }
  S.cells = snap.cells; S.auto = snap.auto; S.clues = snap.clues;
  if (S.sel >= S.cells.length) S.sel = 0;
  S.dead.clear(); S.play = null; changed();
}
function doUndo() { if (!undo.length) return; redo.push(snapshot()); restore(undo.pop()); }
function doRedo() { if (!redo.length) return; undo.push(snapshot()); restore(redo.pop()); }

// ---------- rendering ----------
const board = $('#board');
function renderBoard() {
  board.style.setProperty('--n', S.w);
  board.style.setProperty('--w', S.w); board.style.setProperty('--h', S.h);
  if (board.children.length !== S.w * S.h) {
    board.innerHTML = S.cells.map((_, i) => `<div class="cell" data-i="${i}"><span class="n"></span><span class="l"></span></div>`).join('');
  }
  const cur = curSlot(), inword = new Set(cur ? cur.cells : []);
  const issueCells = new Set();
  if (S.mode === 'build' && S.report && !$('#tab-check').hidden) S.report.issues.forEach(is => (is.cells || []).forEach(c => issueCells.add(c)));
  const ghost = S.ghost ? new Map(S.ghost.cells.map((c, k) => [c, S.ghost.word[k]])) : null;
  const P = S.play;
  for (let i = 0; i < S.cells.length; i++) {
    const el = board.children[i], blk = S.cells[i] === '#';
    let letter = blk ? '' : (P ? P.cells[i] : S.cells[i]);
    let cls = 'cell';
    if (blk) cls += ' blk';
    else {
      if (i === S.sel) cls += ' cur'; else if (inword.has(i)) cls += ' inword';
      if (!P && S.auto[i] && letter) cls += ' auto';
      if (issueCells.has(i)) cls += ' issue';
      if (!P && S.dead.has(i)) cls += ' dead';
      if (ghost && ghost.has(i) && !letter) { letter = ghost.get(i); cls += ' ghost'; }
      if (P) { if (P.wrong.has(i)) cls += ' wrong'; if (P.revealed.has(i)) cls += ' revealed'; if (P.good.has(i)) cls += ' good'; }
    }
    if (el.className !== cls) el.className = cls;
    const n = L.numbers[i] || '';
    if (el.firstChild.textContent != n) el.firstChild.textContent = n;
    if (el.lastChild.textContent !== letter) el.lastChild.textContent = letter;
  }
  board.classList.toggle('paused', !!(P && P.paused));
  const s = cur;
  $('#cb-num').textContent = s ? slotName(s) : '';
  $('#cb-text').textContent = s ? (S.clues[s.key] || (S.mode === 'build' ? 'No clue yet — add one in the Clues tab' : '')) : '';
  $('#b-undo').disabled = !undo.length; $('#b-redo').disabled = !redo.length;
}

function renderClues() {
  for (const dir of [0, 1]) {
    const ol = dir ? $('#clues-d') : $('#clues-a');
    const slots = L.slots.filter(s => s.dir === dir);
    ol.innerHTML = slots.map(s => {
      const ans = s.cells.map(i => S.cells[i] || '·').join('');
      const clue = S.clues[s.key] || '';
      const body = S.mode === 'build'
        ? `<input data-key="${s.key}" value="${esc(clue)}" placeholder="Clue for ${esc(ans)}" aria-label="Clue ${slotName(s)}">`
        : `<div class="txt">${esc(clue) || '<i>(no clue)</i>'}</div>`;
      return `<li data-slot="${s.id}"><span class="k">${s.num}</span>${body}${S.mode === 'build' ? `<span class="ans">${esc(ans)}</span>` : ''}</li>`;
    }).join('') || '<li class="meta">No entries.</li>';
  }
  highlightClue();
}
function highlightClue() {
  const s = curSlot();
  $$('.clues li').forEach(li => li.classList.toggle('on', s && +li.dataset.slot === s.id));
}

// ---------- API ----------
async function api(path, body, opts = {}) {
  let res;
  try { res = await fetch(path, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); }
  catch { throw new Error('cannot reach the Gridwright server — is `gridwright serve` still running?'); }
  if (res.status === 503) throw new Error('the server is busy with other fills; try again in a moment');
  if (opts.raw) { if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText); return res; }
  const data = await res.json().catch(() => ({error: `server returned ${res.status}`}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
function status(msg, kind = '') { const el = $('#status'); el.textContent = msg; el.className = 'status ' + kind; }

// ---------- candidates ----------
let candSeq = 0, candTimer = 0;
function scheduleCands() {
  clearTimeout(candTimer); candTimer = setTimeout(loadCands, 180);
  const s = curSlot();
  if (!s || s.key !== S.candKey || pattern(s) !== $('#cand-pat').textContent) { S.candKey = null; $('#cands').classList.add('stale'); }
}
async function loadCands() {
  const s = curSlot(), ol = $('#cands');
  if (S.mode !== 'build') return;
  if (!s) { $('#cand-slot').textContent = '—'; $('#cand-pat').textContent = ''; $('#cand-meta').textContent = 'Select a white cell to see words that fit.'; ol.innerHTML = ''; return; }
  $('#cand-slot').textContent = slotName(s); $('#cand-pat').textContent = pattern(s);
  const seq = ++candSeq, key = s.key;
  try {
    const r = await api('/api/candidates', {grid: gridText(), slot: s.id, minScore: S.minScore, limit: 150});
    if (seq !== candSeq) return;
    S.candKey = key;
    let meta = `${r.total.toLocaleString()} word${r.total === 1 ? '' : 's'} match · ${r.viableN.toLocaleString()} fit the crossings`;
    if (r.excluded?.length) meta += ` · ignoring ${r.excluded.map(d => d.name).join(', ')} (nothing fits there)`;
    if (!r.consistent && r.dead) meta = `Every word conflicts: ${r.dead.reason}`;
    if (r.total === 0) meta = S.minScore > 0 ? `No word scoring ${S.minScore}+ fits ${r.pattern}. Try lowering the minimum score.` : `No word in the list fits ${r.pattern}.`;
    $('#cand-meta').textContent = meta;
    let html = '', sep = false;
    for (const c of r.candidates) {
      if (!c.viable && !sep && r.viableN > 0) { html += `<li class="sep">Fits the pattern but breaks a crossing</li>`; sep = true; }
      html += `<li tabindex="0" data-w="${esc(c.word)}" class="${c.viable ? '' : 'nv'}" title="score ${c.score}${c.viable ? ` · crossing flexibility ${c.flex} · tightest crossing ${c.tightest}` : ' · would leave a crossing with no words'}">
        <span class="w">${esc(c.word)}</span><span class="bar"><i style="width:${Math.min(100, c.score)}%"></i></span><span class="fx">${!c.viable ? '✕' : c.tightest ? c.flex : '—'}</span></li>`;
    }
    ol.innerHTML = html; ol.classList.remove('stale');
  } catch (e) { if (seq === candSeq) { $('#cand-meta').textContent = 'Could not load candidates: ' + e.message; ol.innerHTML = ''; } }
}
$('#cands').addEventListener('click', e => { const li = e.target.closest('li[data-w]'); if (li) placeWord(li.dataset.w); });
$('#cands').addEventListener('keydown', e => { if (e.key === 'Enter') { const li = e.target.closest('li[data-w]'); if (li) placeWord(li.dataset.w); } });
$('#cands').addEventListener('mouseover', e => {
  const li = e.target.closest('li[data-w]'), s = curSlot();
  const g = li && s ? {cells: s.cells, word: li.dataset.w} : null;
  if (JSON.stringify(g) !== JSON.stringify(S.ghost)) { S.ghost = g; renderBoard(); }
});
$('#cands').addEventListener('mouseleave', () => { S.ghost = null; renderBoard(); });
function placeWord(w) {
  const s = curSlot(); if (!s || w.length !== s.cells.length || s.key !== S.candKey) return;
  pushUndo();
  s.cells.forEach((i, k) => { S.cells[i] = w[k]; S.auto[i] = false; });
  S.ghost = null; S.dead.clear();
  status(`Placed ${w} at ${slotName(s)}.`);
  changed(); focusGrid();
}

// ---------- rules check ----------
let checkTimer = 0;
function scheduleCheck() { clearTimeout(checkTimer); checkTimer = setTimeout(runCheck, 250); }
async function runCheck() {
  try {
    const r = await api('/api/check', {grid: gridText(), symmetry: S.sym});
    S.report = r.report; renderReport(); renderBoard();
  } catch (e) { $('#issues').innerHTML = `<li>${esc(e.message)}</li>`; }
}
function renderReport() {
  const r = S.report; if (!r) return;
  const st = r.stats;
  const box = (v, label, over) => `<div class="${over ? 'over' : ''}"><b>${v}</b><span>${label}</span></div>`;
  $('#stats').innerHTML = box(st.words, `entries (max ${st.maxWords})`, st.words > st.maxWords) +
    box(st.blocks, `blocks (max ${st.maxBlocks})`, st.blocks > st.maxBlocks) +
    box(st.avgLen.toFixed(2), 'avg length') +
    box(`${st.filled}/${st.white}`, 'cells filled') +
    box(st.white ? Math.round(100 * st.filled / st.white) + '%' : '—', 'complete') +
    box(`${S.w}×${S.h}`, 'size');
  const errs = r.issues.filter(i => i.severity === 'error').length, warns = r.issues.length - errs;
  $('#issues').innerHTML = r.issues.length
    ? r.issues.map(i => `<li class="${i.severity}"><small>${esc(i.severity)} · ${esc(i.code)}</small>${esc(i.message)}</li>`).join('')
    : `<li class="okmsg"><small>all clear</small>The grid follows every construction rule${S.sym ? ', including rotational symmetry' : ''}.</li>`;
  const b = $('#issue-badge'); b.textContent = errs || warns || ''; b.classList.toggle('warn', !errs && warns > 0);
}

// ---------- editing ----------
function setCell(i, v, {mirror = true} = {}) {
  const was = S.cells[i];
  if (v === '#' || was === '#') {
    const j = S.cells.length - 1 - i;
    S.cells[i] = v; S.auto[i] = false;
    if (S.sym && mirror && j !== i) {
      if (v === '#') { S.cells[j] = '#'; S.auto[j] = false; }
      else if (S.cells[j] === '#') { S.cells[j] = ''; }
    }
  } else { S.cells[i] = v; S.auto[i] = false; }
}
function toggleBlock(i) {
  pushUndo();
  setCell(i, S.cells[i] === '#' ? '' : '#');
  S.dead.clear();
  changed();
}
function move(dx, dy) {
  let x = S.sel % S.w, y = Math.floor(S.sel / S.w);
  x = Math.min(S.w - 1, Math.max(0, x + dx)); y = Math.min(S.h - 1, Math.max(0, y + dy));
  S.sel = y * S.w + x; selChanged();
}
function step(delta) {
  const s = curSlot(); if (!s) return;
  const k = s.cells.indexOf(S.sel) + delta;
  if (k >= 0 && k < s.cells.length) S.sel = s.cells[k];
}
function nextSlot(delta) {
  if (!L.slots.length) return;
  const s = curSlot();
  const order = [...L.slots.filter(t => t.dir === S.dir), ...L.slots.filter(t => t.dir !== S.dir)];
  let k = s ? order.findIndex(t => t.id === s.id) : -1;
  k = (k + delta + order.length) % order.length;
  const t = order[k]; S.dir = t.dir;
  const target = t.cells.find(i => !letters()[i]);
  S.sel = target ?? t.cells[0]; selChanged();
}
function typeLetter(ch) {
  if (S.cells[S.sel] === '#') return;
  if (S.mode === 'play') {
    const P = S.play; if (P.done || P.paused) return;
    P.cells[S.sel] = ch; P.wrong.delete(S.sel); P.good.delete(S.sel);
    step(1); renderBoard(); highlightClue(); checkSolved(); savePlay(); return;
  }
  pushUndo(); setCell(S.sel, ch); S.dead.clear(); step(1); changed();
}
function erase() {
  if (S.mode === 'play') {
    const P = S.play; if (P.done) return;
    if (!P.cells[S.sel]) step(-1);
    P.cells[S.sel] = ''; P.wrong.delete(S.sel); renderBoard(); savePlay(); return;
  }
  if (S.cells[S.sel] === '#') return;
  pushUndo();
  if (!S.cells[S.sel]) step(-1);
  if (S.cells[S.sel] !== '#') S.cells[S.sel] = '';
  S.auto[S.sel] = false;
  changed();
}

board.addEventListener('mousedown', e => {
  const c = e.target.closest('.cell'); if (!c) return;
  e.preventDefault(); focusGrid();
  const i = +c.dataset.i;
  if (S.mode === 'build' && (e.button === 2 || e.ctrlKey || e.metaKey)) { toggleBlock(i); return; }
  if (S.cells[i] === '#') { S.sel = i; selChanged(); return; }
  if (i === S.sel) S.dir = 1 - S.dir;
  else { S.sel = i; if (!slotAt(i, S.dir) && slotAt(i, 1 - S.dir)) S.dir = 1 - S.dir; }
  selChanged();
});
board.addEventListener('contextmenu', e => { if (S.mode === 'build') e.preventDefault(); });
function onKey(e) {
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'z' && S.mode === 'build') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if (e.key.toLowerCase() === 'y' && S.mode === 'build') { e.preventDefault(); doRedo(); }
    else if (e.key === 'Enter' && S.mode === 'build') { e.preventDefault(); autofill(); }
    return;
  }
  const k = e.key;
  if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); typeLetter(k.toUpperCase()); }
  else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); erase(); }
  else if ((k === '.' || k === ' ') && S.mode === 'build') { e.preventDefault(); toggleBlock(S.sel); }
  else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); if (S.dir !== 0 && slotAt(S.sel, 0)) { S.dir = 0; selChanged(); } else move(k === 'ArrowLeft' ? -1 : 1, 0); }
  else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); if (S.dir !== 1 && slotAt(S.sel, 1)) { S.dir = 1; selChanged(); } else move(0, k === 'ArrowUp' ? -1 : 1); }
  else if (k === 'Tab') { e.preventDefault(); nextSlot(e.shiftKey ? -1 : 1); }
  else if (k === 'Enter') { e.preventDefault(); if (slotAt(S.sel, 1 - S.dir)) { S.dir = 1 - S.dir; selChanged(); } }
  else if (k === 'Escape') { S.ghost = null; renderBoard(); }
}
board.addEventListener('keydown', onKey);
// Keys pressed while focus is elsewhere on the page (a candidate, a button)
// still edit the grid, unless the user is typing into a form field.
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.target === board || e.target === kbd || e.target.closest('input,textarea,select,dialog')) return;
  if (/^[a-zA-Z]$/.test(e.key) || e.key === 'Backspace' || e.key.startsWith('Arrow')) { onKey(e); board.focus(); }
});
// Touch devices: a hidden input summons the soft keyboard.
const kbd = $('#kbd');
const touchy = matchMedia('(pointer: coarse)').matches;
kbd.addEventListener('beforeinput', e => {
  e.preventDefault();
  if (e.inputType && e.inputType.startsWith('delete')) { erase(); return; }
  for (const ch of (e.data || '')) if (/[a-zA-Z]/.test(ch)) typeLetter(ch.toUpperCase());
});
kbd.addEventListener('keydown', e => { if (!/^[a-zA-Z]$/.test(e.key)) onKey(e); });
const focusGrid = () => (touchy ? kbd : board).focus({preventScroll: true});
$('#b-block').onclick = () => { if (S.mode === 'build') toggleBlock(S.sel); focusGrid(); };

// ---------- change propagation ----------
let saveTimer = 0;
function changed() {
  layout(); renderBoard(); renderClues(); scheduleCands(); scheduleCheck(); quality.invalidate();
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 400);
}
function selChanged() { renderBoard(); highlightClue(); scheduleCands(); }

// ---------- autofill ----------
async function autofill(only) {
  if (S.mode !== 'build') return;
  const btns = [$('#b-fill'), $('#b-fillsel')]; btns.forEach(b => b.disabled = true);
  const empty = S.cells.filter(c => c === '').length;
  if (!empty) { status('Nothing to fill — every white cell already has a letter.'); btns.forEach(b => b.disabled = false); return; }
  status(only ? `Filling ${slotName(curSlot())}…` : `Filling ${empty} empty cells…`);
  try {
    const sent = gridText();
    const r = await api('/api/fill', {grid: sent, minScore: S.minScore, timeoutMs: 30000, seed: Math.floor(Math.random() * 1e9), only});
    const res = r.result;
    if (gridText() !== sent) { status('The grid changed while the fill was running, so the result was discarded. Run Autofill again.', 'err'); return; }
    S.dead.clear();
    if (res.status === 'filled') {
      pushUndo();
      const rows = r.layout.grid.trim().split('\n');
      rows.forEach((row, y) => [...row].forEach((ch, x) => {
        const i = y * S.w + x;
        if (/[A-Z]/.test(ch) && !S.cells[i]) { S.cells[i] = ch; S.auto[i] = true; }
      }));
      const skipped = res.excluded?.length ? ` Skipped ${res.excluded.map(d => d.name).join(', ')}: nothing fits there.` : '';
      status(`Filled in ${(res.elapsedMs / 1000).toFixed(2)} s · ${res.nodes.toLocaleString()} search nodes · average word score ${res.avgScore.toFixed(1)}, lowest ${res.minScore}.${skipped}`, 'ok');
      changed();
    } else {
      (res.dead || []).forEach(d => L.slots[d.slotId]?.cells.forEach(c => S.dead.add(c)));
      status((res.status === 'unfillable' ? 'Unfillable: ' : 'Gave up: ') + (res.dead?.length ? res.dead.map(d => d.reason).join(' · ') : res.message), 'err');
      renderBoard();
    }
  } catch (e) { status('Autofill failed: ' + e.message, 'err'); }
  finally { btns.forEach(b => b.disabled = false); }
}
$('#b-fill').onclick = () => autofill();
$('#b-fillsel').onclick = () => { const s = curSlot(); if (!s) { status('Select an entry first.', 'err'); return; } autofill([s.id]); };
$('#b-clear').onclick = () => {
  if (!S.auto.some(Boolean)) { status('No autofilled letters to clear.'); return; }
  pushUndo(); S.cells = S.cells.map((c, i) => S.auto[i] ? '' : c); S.auto.fill(false); S.dead.clear(); status('Cleared autofilled letters.'); changed();
};
$('#b-undo').onclick = doUndo; $('#b-redo').onclick = doRedo;

// ---------- toolbar ----------
$('#sym').onchange = e => { S.sym = e.target.checked; scheduleCheck(); save(); };
$('#minscore').oninput = e => { S.minScore = +e.target.value; $('#minv').textContent = S.minScore; scheduleCands(); save(); };
$('#b-new').onclick = () => {
  const n = +$('#size').value;
  pushUndo(); blank(n, n); S.title = ''; $('#title').value = '';
  board.innerHTML = ''; status(`New ${n}×${n} grid. Add blocks with “.” or right-click, or generate a pattern.`); changed();
};
$('#b-gen').onclick = async () => {
  const n = +$('#size').value, btn = $('#b-gen'); btn.disabled = true; status(`Generating a ${n}×${n} pattern…`);
  try {
    const r = await api('/api/generate', {width: n, height: n, seed: Math.floor(Math.random() * 1e9), minScore: S.minScore});
    pushUndo(); loadText(r.grid.trim().split('\n')); board.innerHTML = '';
    if (S.title === 'Sample 15×15 pattern') { S.title = ''; $('#title').value = ''; }
    status(`Generated a ${n}×${n} pattern with ${r.blocks} blocks and ${r.words} entries — ` +
      (r.fillable ? 'a test fill succeeded, so it can be filled.' : `test fills of ${r.tries} pattern(s) timed out, so this one may be hard to fill.`), r.fillable ? 'ok' : '');
    changed();
  } catch (e) { status('Generate failed: ' + e.message, 'err'); }
  finally { btn.disabled = false; }
};
$('#title').oninput = e => { S.title = e.target.value; save(); };
$('#author').oninput = e => { S.author = e.target.value; save(); };
let clueUndo = false;
$('#clues-a').parentElement.parentElement.addEventListener('input', e => {
  const k = e.target.dataset.key; if (!k) return;
  if (!clueUndo) { pushUndo(); clueUndo = true; }
  S.clues[k] = e.target.value; renderBoard(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 400);
});
$('#tab-clues').addEventListener('focusin', e => {
  clueUndo = false;
  const li = e.target.closest('li[data-slot]'); if (!li) return;
  const s = L.slots[+li.dataset.slot]; S.dir = s.dir; S.sel = s.cells[0]; renderBoard(); highlightClue(); scheduleCands();
});
$('#tab-clues').addEventListener('click', e => {
  if (S.mode !== 'play') return;
  const li = e.target.closest('li[data-slot]'); if (!li) return;
  const s = L.slots[+li.dataset.slot]; S.dir = s.dir; S.sel = s.cells.find(i => !S.play.cells[i]) ?? s.cells[0]; selChanged(); focusGrid();
});

// tabs
$$('.tabs button').forEach(b => b.onclick = () => {
  $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('.panel').forEach(p => p.hidden = p.id !== 'tab-' + b.dataset.tab);
  if (b.dataset.tab === 'quality') quality.load();
  renderBoard();
});

// ---------- quality ----------
const quality = {
  stale: true,
  invalidate() { this.stale = true; if (!$('#tab-quality').hidden) this.load(); },
  async load() {
    if (!this.stale) return; this.stale = false;
    const box = $('#quality');
    try {
      const r = await api('/api/analyze', {grid: gridText(), minScore: S.minScore});
      if (!r.entries) { box.innerHTML = `<p class="meta">Complete at least one entry to see a quality report.</p>`; return; }
      const maxN = Math.max(1, ...r.histogram.map(b => b.count));
      box.innerHTML = `
        <div class="q-big"><div><b>${r.avgScore.toFixed(1)}</b><span>avg word score</span></div>
          <div><b>${r.scrabble.toFixed(2)}</b><span>avg Scrabble / letter</span></div>
          <div><b>${r.pangram ? 'Yes' : r.missing.length}</b><span>${r.pangram ? 'pangram' : 'letters missing'}</span></div></div>
        <p class="meta">${r.entries} complete entr${r.entries === 1 ? 'y' : 'ies'} · ${r.notInList} not in the wordlist · ${r.freshness}</p>
        <h4>Score distribution</h4>
        <div class="hist">${r.histogram.map(b => `<div class="${b.lo < 30 ? 'lo' : ''}"><span>${b.lo}–${b.hi}</span><i style="width:${100 * b.count / maxN}%"></i><span>${b.count}</span></div>`).join('')}</div>
        <h4>Weakest entries</h4>
        <ul class="weak">${r.weakest.map(e => `<li data-slot="${e.slotId}" title="${esc(e.name)}">${esc(e.word)} <small>${e.inList ? e.score : 'not in list'}</small></li>`).join('') || '<li>none</li>'}</ul>
        ${r.stems.length ? `<h4>Shared stems</h4><p class="meta">${r.stems.map(s => esc(s.join(' / '))).join(' · ')}</p>` : ''}
        <h4>Letter distribution</h4>
        <div class="letters">${r.letters.map(l => `<div class="${l.count ? '' : 'zero'}" title="${l.letter}: ${l.count}">${l.letter}<br>${l.count}</div>`).join('')}</div>`;
    } catch (e) { box.innerHTML = `<p class="meta">Could not analyse: ${esc(e.message)}</p>`; this.stale = true; }
  },
};
$('#quality').addEventListener('click', e => {
  const li = e.target.closest('li[data-slot]'); if (!li || !L.slots[+li.dataset.slot]) return;
  const s = L.slots[+li.dataset.slot]; S.dir = s.dir; S.sel = s.cells[0]; selChanged(); focusGrid();
});

// ---------- export / import ----------
const dlgExp = $('#dlg-export');
$('#b-export').onclick = () => {
  const missing = L.slots.filter(s => !S.clues[s.key]).length, empty = S.cells.filter(c => c === '').length;
  $('#exp-note').textContent = empty ? `The grid has ${empty} empty cell(s); .puz and .ipuz need a complete grid (text export works anyway).`
    : missing ? `${missing} entr${missing === 1 ? 'y has' : 'ies have'} no clue yet; they will be exported with an empty clue.` : 'Grid and clues are complete.';
  dlgExp.showModal();
};
$$('.exp-btns button').forEach(b => b.onclick = async () => {
  const fmt = b.dataset.fmt;
  try {
    const res = await api('/api/export?format=' + fmt, {grid: gridText(), clues: cluesBySlot(), title: S.title, author: S.author}, {raw: true});
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (S.title.trim().replace(/[^\w-]+/g, '_') || 'gridwright') + '.' + fmt;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    dlgExp.close(); status(`Exported ${a.download}.`, 'ok');
  } catch (e) { $('#exp-note').textContent = 'Export failed: ' + e.message; }
});
function cluesBySlot() { return L.slots.map(s => S.clues[s.key] || ''); }
$('#f-import').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const buf = await f.arrayBuffer();
    const res = await fetch('/api/import?name=' + encodeURIComponent(f.name), {method: 'POST', body: buf});
    const r = await res.json(); if (!res.ok) throw new Error(r.error);
    pushUndo(); loadText(r.grid.trim().split('\n')); board.innerHTML = '';
    S.title = r.title || ''; S.author = r.author || ''; $('#title').value = S.title; $('#author').value = S.author;
    layout(); S.clues = {}; (r.clues || []).forEach((c, id) => { if (c && L.slots[id]) S.clues[L.slots[id].key] = c; });
    status(`Imported ${f.name}: ${S.w}×${S.h}, ${L.slots.length} entries.`, 'ok'); changed();
  } catch (err) { status('Import failed: ' + err.message, 'err'); }
};

// ---------- play mode ----------
function setMode(m) {
  if (m === 'play') {
    const empty = S.cells.filter(c => c === '').length;
    if (empty) { status(`Fill the grid first: ${empty} cell(s) are still empty.`, 'err'); return; }
    if (!L.slots.length) { status('This grid has no entries to play.', 'err'); return; }
    const sol = gridText();
    if (!S.play || S.play.solution !== sol) S.play = {solution: sol, cells: S.cells.map(c => c === '#' ? '#' : ''), wrong: new Set(), revealed: new Set(), good: new Set(), elapsed: 0, start: Date.now(), paused: false, done: false};
    else if (!S.play.done && !S.play.paused) S.play.start = Date.now();
  } else if (S.play && !S.play.paused && !S.play.done) { S.play.elapsed += Date.now() - S.play.start; }
  S.mode = m;
  $('#m-build').classList.toggle('on', m === 'build'); $('#m-play').classList.toggle('on', m === 'play');
  $('#m-build').setAttribute('aria-selected', m === 'build'); $('#m-play').setAttribute('aria-selected', m === 'play');
  $('#buildbar').hidden = m !== 'build'; $('#playbar').hidden = m !== 'play';
  $('#hint').hidden = m !== 'build';
  $('.byline').hidden = m !== 'build';
  $$('.tabs button').forEach(b => { b.hidden = m === 'play' && b.dataset.tab !== 'clues'; });
  if (m === 'play') $('.tabs button[data-tab=clues]').click(); else $('.tabs button[data-tab=cands]').click();
  status(m === 'play' ? 'Play mode — solve your puzzle. Letters you typed in Build mode are hidden.' : '');
  renderClues(); renderBoard(); focusGrid();
}
$('#m-build').onclick = () => setMode('build');
$('#m-play').onclick = () => setMode('play');
const elapsed = () => { const P = S.play; return P ? P.elapsed + (P.paused || P.done ? 0 : Date.now() - P.start) : 0; };
const fmtTime = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
setInterval(() => { if (S.mode === 'play') $('#timer').textContent = fmtTime(elapsed()); }, 500);
$('#p-pause').onclick = () => {
  const P = S.play; if (!P || P.done) return;
  if (P.paused) { P.paused = false; P.start = Date.now(); $('#p-pause').textContent = 'Pause'; }
  else { P.elapsed += Date.now() - P.start; P.paused = true; $('#p-pause').textContent = 'Resume'; }
  renderBoard();
};
const solAt = i => S.cells[i];
function scope(kind) { if (kind === 'cell') return [S.sel]; if (kind === 'word') return curSlot()?.cells || []; return S.cells.map((_, i) => i).filter(i => S.cells[i] !== '#'); }
$$('[data-check]').forEach(b => b.onclick = () => {
  const P = S.play; if (!P || P.paused) return;
  let bad = 0;
  scope(b.dataset.check).forEach(i => { if (S.cells[i] === '#' || !P.cells[i]) return; if (P.cells[i] !== solAt(i)) { P.wrong.add(i); bad++; } else P.good.add(i); });
  status(bad ? `${bad} wrong letter${bad > 1 ? 's' : ''} marked.` : 'Everything checked is correct.', bad ? 'err' : 'ok');
  renderBoard(); focusGrid();
});
$$('[data-reveal]').forEach(b => b.onclick = () => {
  const P = S.play; if (!P || P.paused) return;
  scope(b.dataset.reveal).forEach(i => { if (S.cells[i] === '#') return; if (P.cells[i] !== solAt(i)) { P.cells[i] = solAt(i); P.revealed.add(i); P.wrong.delete(i); } });
  renderBoard(); checkSolved(); focusGrid();
});
$('#p-reset').onclick = () => {
  const P = S.play; if (!P) return;
  Object.assign(P, {cells: S.cells.map(c => c === '#' ? '#' : ''), wrong: new Set(), revealed: new Set(), good: new Set(), elapsed: 0, start: Date.now(), paused: false, done: false});
  $('#p-pause').textContent = 'Pause'; status('Puzzle reset.'); renderBoard(); focusGrid();
};
function checkSolved() {
  const P = S.play; if (!P || P.done) return;
  if (S.cells.every((c, i) => c === '#' || P.cells[i] === c)) {
    P.elapsed += Date.now() - P.start; P.done = true;
    const all = S.cells.filter(c => c !== '#').length;
    $('#dlg-done h2').textContent = P.revealed.size === 0 ? 'Solved!' : P.revealed.size === all ? 'Revealed' : 'Finished';
    $('#done-msg').textContent = P.revealed.size === all ? 'Every square was revealed. Reset to try it for real.' : `You solved it in ${fmtTime(P.elapsed)}${P.revealed.size ? ` with ${P.revealed.size} revealed square${P.revealed.size > 1 ? 's' : ''}` : ''}.`;
    $('#dlg-done').showModal();
  } else if (P.cells.every(c => c)) status('The grid is full, but something is not right yet.', 'err');
}
function savePlay() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }

// ---------- persistence ----------
function save() {
  try { localStorage.setItem('gridwright', JSON.stringify({w: S.w, h: S.h, cells: S.cells, auto: S.auto, clues: S.clues, title: S.title, author: S.author, sym: S.sym, minScore: S.minScore})); } catch {}
}
function boot() {
  let st = null;
  try { st = JSON.parse(localStorage.getItem('gridwright') || 'null'); } catch {}
  const valid = st && Number.isInteger(st.w) && Number.isInteger(st.h) && st.w >= 3 && st.h >= 3 && st.w <= 25 && st.h <= 25 &&
    Array.isArray(st.cells) && st.cells.length === st.w * st.h && st.cells.every(c => c === '#' || c === '' || /^[A-Z]$/.test(c));
  if (st && !valid) { try { localStorage.removeItem('gridwright'); } catch {} }
  if (valid) {
    S.w = st.w; S.h = st.h; S.cells = st.cells; S.auto = Array.isArray(st.auto) && st.auto.length === st.cells.length ? st.auto.map(Boolean) : Array(st.cells.length).fill(false);
    S.clues = st.clues && typeof st.clues === 'object' ? Object.fromEntries(Object.entries(st.clues).filter(([, v]) => typeof v === 'string')) : {}; S.title = st.title || ''; S.author = st.author || '';
    S.sym = st.sym !== false; S.minScore = Number.isInteger(st.minScore) && st.minScore >= 0 && st.minScore <= 80 ? st.minScore : 35;
    S.sel = Math.max(0, S.cells.findIndex(c => c !== '#'));
  } else {
    loadText(STARTER); S.title = 'Sample 15×15 pattern';
  }
  $('#title').value = S.title; $('#author').value = S.author; $('#sym').checked = S.sym;
  $('#minscore').value = S.minScore; $('#minv').textContent = S.minScore;
  $('#size').value = [5, 7, 9, 11, 13, 15, 21].includes(S.w) ? S.w : 15;
  changed(); focusGrid();
}
boot();
}
