import { Machine, PALETTE, SCREEN_BASE, SCREEN_W, SCREEN_H } from '../src/machine.js';
import { assemble, AsmError } from '../src/assembler.js';
import { disasmOne } from '../src/disasm.js';
import { Debugger } from '../src/debugger.js';
import { FLAG } from '../src/cpu.js';

const PROGRAMS = [
  ['snake', 'Snake (WASD / arrows)'],
  ['life', "Conway's Life (torus)"],
  ['primes', 'Sieve of Eratosthenes'],
  ['fib', 'Fibonacci (BCD decimal mode)'],
  ['plasma', 'Plasma'],
];
const $ = (id) => document.getElementById(id);
const hex = (n, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');

const canvas = $('screen'), ctx = canvas.getContext('2d');
const img = ctx.createImageData(SCREEN_W, SCREEN_H);
const pal = PALETTE.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);

let machine = null, dbg = null, running = false, symbols = {}, revSyms = {};
let lastErrLines = new Set();

function setStatus(msg, cls = '') { const s = $('status'); s.textContent = msg; s.className = 'status ' + cls; }

function drawScreen() {
  const mem = machine.mem;
  for (let i = 0; i < SCREEN_W * SCREEN_H; i++) {
    const c = pal[mem[SCREEN_BASE + i] & 15];
    img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function renderRegs() {
  const c = machine.cpu;
  const r = (n, v) => `<div class="reg"><b>${n}</b><span>${v}</span></div>`;
  const names = [['N', 0x80], ['V', 0x40], ['-', 0x20], ['B', 0x10], ['D', 0x08], ['I', 0x04], ['Z', 0x02], ['C', 0x01]];
  $('regs').innerHTML = r('PC', '$' + hex(c.pc)) + r('A', '$' + hex(c.a, 2)) + r('X', '$' + hex(c.x, 2)) +
    r('Y', '$' + hex(c.y, 2)) + r('SP', '$' + hex(c.sp, 2)) + r('CYCLES', c.cycles.toLocaleString()) +
    `<div class="flags">${names.map(([n, m]) => `<div class="flag ${c.p & m ? 'on' : ''}">${n}</div>`).join('')}</div>`;
}

function renderDisasm() {
  const c = machine.cpu;
  let a = c.pc, html = '';
  for (let i = 0; i < 26; i++) {
    const d = disasmOne((x) => machine.mem[x], a, revSyms);
    const lbl = revSyms[a] ? `<span class="lbl">${revSyms[a]}:</span>\n` : '';
    const bytes = d.bytes.map((b) => hex(b, 2)).join(' ').padEnd(8);
    html += `${lbl}<span class="dline${a === c.pc ? ' pc' : ''}${dbg.breakpoints.has(a) ? ' bp' : ''}" data-addr="${a}">${hex(a)}  <span class="dim">${bytes}</span>  ${d.text}</span>`;
    a = (a + d.len) & 0xFFFF;
  }
  $('dis').innerHTML = html;
}
$('dis').addEventListener('click', (e) => {
  const el = e.target.closest('.dline'); if (!el) return;
  const a = Number(el.dataset.addr);
  dbg.breakpoints.has(a) ? dbg.removeBreakpoint(a) : dbg.addBreakpoint(a);
  renderDisasm();
});

let memStart = 0x0200;
function renderMem() {
  let out = '';
  for (let r = 0; r < 16; r++) {
    const base = (memStart + r * 16) & 0xFFFF;
    let h = '', t = '';
    for (let i = 0; i < 16; i++) {
      const v = machine.mem[(base + i) & 0xFFFF];
      h += hex(v, 2) + (i === 7 ? '  ' : ' ');
      t += v >= 32 && v < 127 ? String.fromCharCode(v) : '.';
    }
    out += `<span class="dim">${hex(base)}</span>  ${h} <span class="hot">${t.replace(/</g, '&lt;')}</span>\n`;
  }
  $('mem').innerHTML = out;
}
$('memaddr').addEventListener('change', () => {
  const v = parseInt($('memaddr').value.replace(/^\$/, ''), 16);
  if (Number.isNaN(v) || v < 0 || v > 0xFFFF) { $('memaddr').value = hex(memStart); return; }
  memStart = v & 0xFFF0; $('memaddr').value = hex(memStart); renderMem();
});
document.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => {
  const p = b.dataset.page;
  memStart = p === 'zp' ? 0 : p === 'stack' ? 0x100 : p === 'screen' ? 0x200 : (symbols.start ?? 0x600);
  $('memaddr').value = hex(memStart); renderMem();
}));

function renderSymbols() {
  const rows = Object.entries(symbols).filter(([k]) => !k.includes('@')).sort((a, b) => a[1] - b[1]);
  $('sym').textContent = rows.map(([k, v]) => `${k.padEnd(14)} $${hex(v)}`).join('\n') || '(none)';
}

function refresh() {
  drawScreen(); renderRegs();
  if ($('tab-disasm').classList.contains('active')) renderDisasm();
  if ($('tab-memory').classList.contains('active')) renderMem();
}

function gutter() {
  const n = $('src').value.split('\n').length;
  let g = '';
  for (let i = 1; i <= n; i++) g += (lastErrLines.has(i) ? `<span class="err">${i}</span>` : i) + '\n';
  $('gutter').innerHTML = g;
  $('gutter').scrollTop = $('src').scrollTop;
}

function load(autorun = false) {
  running = false; $('run').textContent = '▶ Run';
  const src = $('src').value;
  try {
    const res = assemble(src);
    machine = new Machine({ seed: (Math.random() * 0xFFFFFFFF) >>> 0 });
    machine.stopOnBrk = true;
    machine.load(res);
    const oldBps = dbg ? [...dbg.breakpoints] : [];
    dbg = new Debugger(machine);
    for (const b of oldBps) dbg.addBreakpoint(b);   // breakpoints survive reset / re-assemble
    symbols = res.symbols; revSyms = {};
    for (const [k, v] of Object.entries(symbols)) if (!k.includes('@') && !(k in revSyms) && v > 0xFF) revSyms[v] = k;
    lastErrLines = new Set(); $('errors').hidden = true;
    $('asmmsg').textContent = `${res.size} bytes · ${res.segments.length} segment(s)`;
    const hint = /^\s*;\s*speed:\s*([\d.]+)/m.exec(src);   // optional `; speed: N` MHz pragma in the source
    if (hint && [...$('speed').options].some((o) => Number(o.value) === Number(hint[1]))) $('speed').value = String(Number(hint[1]));
    renderSymbols(); gutter(); refresh();
    setStatus(`loaded — entry $${hex(machine.cpu.pc)}`, 'good');
    if (autorun) toggleRun(true);
    return true;
  } catch (e) {
    if (!(e instanceof AsmError)) throw e;
    lastErrLines = new Set(e.errors.map((x) => x.line));
    $('errors').hidden = false;
    $('errors').textContent = e.errors.map((x) => `line ${x.line}: ${x.message}`).join('\n');
    $('asmmsg').textContent = `${e.errors.length} error(s)`;
    setStatus('assembly failed', 'bad'); gutter();
    return false;
  }
}

let acc = 0, last = 0;
function frame(t) {
  if (running) {
    const mhz = Number($('speed').value);
    acc += Math.min(t - last, 50) / 1000 * mhz * 1e6;
    last = t;
    const reason = dbg.run(Math.floor(acc));
    acc = 0;
    if (reason !== 'cycle limit') {
      running = false; $('run').textContent = '▶ Run';
      setStatus(reason, reason.startsWith('BRK') ? '' : 'bad');
      if (!$('tab-disasm').classList.contains('active')) { /* keep user's tab */ }
    }
    refresh();
  } else last = t;
  requestAnimationFrame(frame);
}
function toggleRun(force) {
  if (!machine) return;
  running = force !== undefined ? force : !running;
  if (running && machine.cpu.halted) { setStatus('CPU halted — press Reset', 'bad'); running = false; }
  $('run').textContent = running ? '⏸ Pause' : '▶ Run';
  if (running) { setStatus('running'); canvas.focus(); $('overlay').classList.add('hide'); }
  else setStatus(`paused at $${hex(machine.cpu.pc)}`);
}
function doStep(over) {
  if (running) toggleRun(false);
  try { over ? dbg.stepOver() : dbg.stepOnce(); } catch (e) { setStatus(e.message, 'bad'); }
  if (machine.brkHit) setStatus('BRK reached');
  else setStatus(`PC=$${hex(machine.cpu.pc)}`);
  dbg.skipBpAt = machine.cpu.pc;   // stepping onto a breakpoint should not make Run stop on it again
  refresh();
}

$('run').onclick = () => toggleRun();
$('step').onclick = () => doStep(false);
$('over').onclick = () => doStep(true);
$('reset').onclick = () => load(false);
$('asm').onclick = () => load(false);
$('speed').onchange = () => {};
$('src').addEventListener('input', gutter);
$('src').addEventListener('scroll', () => { $('gutter').scrollTop = $('src').scrollTop; });
$('src').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.setRangeText('        ', s, t.selectionEnd, 'end'); gutter(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); load(true); }
});
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  if (machine) refresh();
}));

const KEYMAP = { ArrowUp: 'w', ArrowDown: 's', ArrowLeft: 'a', ArrowRight: 'd' };
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.key === 'F10') { e.preventDefault(); doStep(false); return; }
  if (e.key === 'F11') { e.preventDefault(); doStep(true); return; }
  const k = KEYMAP[e.key] ?? (e.key.length === 1 ? e.key.toLowerCase() : e.key === 'Enter' ? '\r' : e.key === ' ' ? ' ' : null);
  if (k && machine) { machine.key(k.charCodeAt(0)); if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault(); }
});

async function selectProgram(name) {
  const r = await fetch(`../programs/${name}.asm`);
  if (!r.ok) { setStatus(`could not load ${name}.asm`, 'bad'); return; }
  $('src').value = await r.text();
  history.replaceState(null, '', '#' + name);
  load(false);
}
for (const [id, title] of PROGRAMS) { const o = document.createElement('option'); o.value = id; o.textContent = title; $('prog').appendChild(o); }
$('prog').onchange = () => selectProgram($('prog').value);
canvas.addEventListener('click', () => { canvas.focus(); $('overlay').classList.add('hide'); if (machine && !running && !machine.cpu.halted) toggleRun(true); });

const start = location.hash.slice(1);
if (PROGRAMS.some(([id]) => id === start)) $('prog').value = start;
await selectProgram($('prog').value);
window.__sixfive = { get machine() { return machine; }, get dbg() { return dbg; }, load, toggleRun };
requestAnimationFrame(frame);
