// The page: settings on the right, the room on the left.
const $ = (id) => document.getElementById(id), M = Makyo, stage = (() => { try { return makeStage($('view')); } catch (e) { console.warn(e); return null; } })();
const S = { name: 'cat', pic: null, invert: false, dark: 0.06, kind: 'block', width: 100, blank: '', index: 1.49, light: 'sun', lampSize: 3, lampDistance: 1500, distance: 300, slant: 0, lean: 0 };
const view = { distance: 1, slant: 0, size: 0 }; let D = null, job = 0, busy = false, stale = null, timer = 0, sweep = 0, shown = null, drawn = false;
const mm = (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0)), say = (t) => { $('status').textContent = t; }, wrong = (t) => { $('error').textContent = t && t[0].toUpperCase() + t.slice(1).replace(/([^.])$/, '$1.'); };

// ---- slow jobs, in a worker if the browser lets a local file have one
const waiting = new Map(); let worker = null, ids = 0;
try { worker = new Worker(URL.createObjectURL(new Blob([$('engine').textContent], { type: 'text/javascript' }))); worker.onmessage = ({ data }) => { const w = waiting.get(data.id); if (!w) return; if (data.part) return w.tell(data.part); waiting.delete(data.id); if (data.error) w.no(new Error(data.error)); else w.yes(data.done); }; worker.onerror = () => { worker = null; for (const w of waiting.values()) w.no(new Error('the background worker stopped. Reload the page')); waiting.clear(); }; } catch { worker = null; }
const run = (name, args, tell = () => {}) => (worker ? new Promise((yes, no) => { const id = ++ids; waiting.set(id, { yes, no, tell }); worker.postMessage({ id, job: name, args }); }) : new Promise((yes) => setTimeout(yes, 20)).then(() => M.jobs[name](args, tell)));

// ---- designing
function plan() { clearTimeout(timer); timer = setTimeout(design, 220); }
async function design() {
  if (busy) { stale = true; return; } busy = true; stale = false; const me = ++job; wrong(''); say('Working out where the light must go'); enable(false); $('proof-fig').hidden = true;
  try {
    for (const [k, t] of [['width', 'the width'], ['distance', 'the distance to the wall'], ['slant', 'the angle of the light'], ...(S.light === 'lamp' ? [['lampSize', 'the size of the lamp'], ['lampDistance', 'the distance to the lamp']] : [])]) if (!Number.isFinite(S[k])) throw new Error(`${t} is needed`);
    const set = { kind: S.kind, width: S.width, index: S.index, light: S.light, lampSize: S.lampSize, lampDistance: S.lampDistance, distance: S.distance, slant: S.slant, lean: S.lean };
    const fine = S.light === 'lamp' ? 384 : 256, d = await run('design', { set, blank: S.blank || 0, pic: S.pic, cells: fine, dark: S.dark, invert: S.invert }, (p) => { if (D && D.nx === p.nx && D.ny === p.ny && !stale) say(`Correcting: ${Math.round(100 * p.match)}% match`); });
    D = d; D.scene = M.check(D.set); D.top = Float64Array.from(D.goal).sort()[Math.floor(D.goal.length * 0.995)]; if (stage) stage.setPiece(D.h, D.nx, D.ny, D.scene); D.small = thin(D); putBack(); describe(); enable(true);
  } catch (e) { say(D ? 'Showing the last design that worked' : ''); wrong(e.message); }
  busy = false; if (stale) design();
}
/** A coarser copy for moving pictures. */
function thin({ h, nx, ny }) { const k = Math.max(1, Math.round(Math.max(nx, ny) / 192)); if (k === 1) return { h, nx, ny }; const mx = nx / k, my = ny / k, o = new Float64Array((mx + 1) * (my + 1)); for (let j = 0; j <= my; j++) for (let i = 0; i <= mx; i++) o[j * (mx + 1) + i] = h[j * k * (nx + 1) + i * k]; return { h: o, nx: mx, ny: my }; }
const enable = (on) => { for (const id of ['zip', 'stl', 'check']) $(id).disabled = !on; };
function describe() {
  const s = D.scene, f = 2 * Math.max(...s.blur), bad = D.match < 0.9, [w, h] = s.picture;
  say(`${Math.round(100 * D.match)}% match with your picture`); const facts = [`${mm(s.width)} × ${mm(s.height)} mm, ${mm(s.base)} to ${mm(s.base + D.relief)} mm thick. It throws a picture ${mm(w)} × ${mm(h)} mm. Details under ${mm(f)} mm blur, because the ${s.light === 'sun' ? 'Sun' : 'lamp'} is not a point.`];
  if (bad) facts.push(f > w / 40 ? 'This picture has finer detail than the light can show. Bring the wall closer, use a small lamp, or make the piece wider.' : 'This one is hard for a single surface. Try a simpler picture or more light in the dark parts.');
  if (s.kind === 'mirror' && !s.lean && 2 * s.distance * Math.tan(s.slant * Math.PI / 180) < s.height) facts.push('The wall stands in the way of the light. Let it come down at a larger angle.'); if (D.tight < (+$('ball').value || 6) / 2) facts.push(`Hollows as tight as ${D.tight.toFixed(1)} mm radius need a smaller cutter.`); $('facts').textContent = facts.join(' ');
}

// ---- playing with the light
const asSet = () => view.distance === 1 && !view.slant && !view.size;
/** The design's own piece under the set-up of the sliders. The wall stays put when the light moves. */
function viewScene() {
  const d = D.scene, slant = d.slant + view.slant, k = 2 ** view.size, far = Math.max(0.03, view.distance) * d.distance, a = M.scene({ ...d, distance: far }), t = slant * Math.PI / 180, mid = [0, -Math.sin(t), Math.cos(t)], along = (a.O[1] * a.wall[1] + (a.O[2] - d.base) * a.wall[2]) / (mid[1] * a.wall[1] + mid[2] * a.wall[2]);
  return { s: M.scene({ ...d, slant, distance: along, sunSize: 0.533 * k, lampSize: d.lampSize * k }), at: a.O, far };
}
function light() {
  if (!D) return; const { s, at, far } = viewScene(), { h, nx, ny } = asSet() ? D : D.small, lit = M.shine(s, nx, ny, h, { pad: Math.round(0.45 * Math.max(nx, ny)) }), rays = [], dx = s.width / nx, dy = s.height / ny, [p, q] = M.slopes(nx, ny, dx, dy, h);
  const e = Math.max(nx, ny) / 22; for (let j = e / 2; j < ny; j += e) for (let i = e / 2; i < nx; i += e) { const a = Math.round(i), b = Math.round(j), n = b * (nx + 1) + a, x = (a - nx / 2) * dx, y = (b - ny / 2) * dy, r = s.land(x, y, s.base + h[n], p[n], q[n]); if (r.hit && r.power) rays.push([x, y, s.base + h[n], r.X, r.Y]); }
  if (stage) { stage.setLight(s, lit, D.top, rays, at); stage.draw(); }
  const seen = M.crop(lit, lit.seen, nx, ny); shown = M.asSeen(nx, ny, seen); paint($('wall'), shown, D.top); drawn = true;
  $('wall-cap').textContent = asSet() ? 'On the wall' : 'On the wall, out of place'; $('reset').hidden = asSet();
  $('v-distance-out').textContent = `${far.toFixed(0)} mm`; $('v-slant-out').textContent = `${(D.scene.slant + view.slant).toFixed(1)}°`; $('v-size-out').textContent = D.scene.light === 'sun' ? `${(0.533 * 2 ** view.size).toFixed(2)}°` : `${(D.scene.lampSize * 2 ** view.size).toFixed(1)} mm`;
}
function paint(c, p, top) { c.width = p.w; c.height = p.h; const g = c.getContext('2d'), m = g.createImageData(p.w, p.h); for (let i = 0; i < p.v.length; i++) { const v = p.v[i] / top; m.data[4 * i] = 255 * M.shade(Math.min(1, v * 1.02)); m.data[4 * i + 1] = 255 * M.shade(Math.min(1, v * 0.9)); m.data[4 * i + 2] = 255 * M.shade(Math.min(1, v * 0.68)); m.data[4 * i + 3] = 255; } g.putImageData(m, 0, 0); }
let asked = false; const relight = () => { if (!asked) { asked = true; requestAnimationFrame(() => { asked = false; light(); }); } };
// the wall slider runs from the piece to four times the designed distance, with the design at the middle
const toFar = (v) => 4 ** (2 * v - 1), fromFar = (d) => (Math.log(d) / Math.log(4) + 1) / 2;
function sliders() { $('v-distance').value = fromFar(Math.max(0.25, view.distance)); $('v-slant').value = view.slant; $('v-size').value = view.size; }
function putBack() { stop(); Object.assign(view, { distance: 1, slant: 0, size: 0 }); sliders(); relight(); }
function stop() { cancelAnimationFrame(sweep); sweep = 0; $('sweep').innerHTML = '&#9654;'; $('sweep').setAttribute('aria-label', 'Sweep the wall in and out'); }
$('v-distance').oninput = (e) => { stop(); const d = toFar(+e.target.value); view.distance = Math.abs(d - 1) < 0.02 ? 1 : d; relight(); }; $('v-slant').oninput = (e) => { stop(); view.slant = clampSlant(+e.target.value); relight(); }; $('v-size').oninput = (e) => { stop(); view.size = Math.abs(+e.target.value) < 0.08 ? 0 : +e.target.value; relight(); };
function clampSlant(v) { if (!D) return 0; const d = D.scene, lo = d.lean ? d.lean - 80 - d.slant : -89, hi = 80 - d.slant; return Math.max(lo, Math.min(hi, v)); }
$('reset').onclick = putBack;
$('sweep').onclick = () => { if (sweep) return stop(); if (!D) return; const t0 = performance.now(), from = Math.acos(Math.max(-1, Math.min(1, (0.62 - view.distance) / 0.56))) || 0; $('sweep').innerHTML = '&#10073;&#10073;'; $('sweep').setAttribute('aria-label', 'Stop the wall'); const go = (t) => { view.distance = 0.62 - 0.56 * Math.cos(from + (t - t0) / 1900); sliders(); light(); sweep = requestAnimationFrame(go); }; sweep = requestAnimationFrame(go); };

// ---- looking around
const c = $('view'); let hold = null; const turn = (dx, dy) => { if (!stage) return; stage.look.az = Math.max(-1.45, Math.min(1.45, stage.look.az + dx)); stage.look.el = Math.max(-0.2, Math.min(1.4, stage.look.el + dy)); stage.draw(); };
c.onpointerdown = (e) => { hold = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); }; c.onpointermove = (e) => { if (hold) { turn((hold[0] - e.clientX) * 0.006, (e.clientY - hold[1]) * 0.006); hold = [e.clientX, e.clientY]; } }; c.onpointerup = c.onpointercancel = () => { hold = null; };
c.addEventListener('wheel', (e) => { e.preventDefault(); if (stage) { stage.look.zoom = Math.max(0.35, Math.min(3, stage.look.zoom * Math.exp(e.deltaY * 0.001))); stage.draw(); } }, { passive: false });
c.onkeydown = (e) => { const k = { ArrowLeft: [-0.08, 0], ArrowRight: [0.08, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[e.key]; if (k) { e.preventDefault(); turn(...k); } };
addEventListener('resize', () => stage && stage.draw()); c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); say('The graphics were lost. Reload the page'); });

// ---- pictures
function use(name, pic) { S.name = name; S.pic = pic; for (const b of $('thumbs').children) b.setAttribute('aria-pressed', b.dataset.name === name); plan(); }
for (const name of Object.keys(M.DRAWINGS)) { const b = document.createElement('button'), k = document.createElement('canvas'), p = M.drawing(name, 64); b.type = 'button'; b.dataset.name = name; b.setAttribute('aria-label', name); k.width = k.height = 64; const g = k.getContext('2d'), m = g.createImageData(64, 64); p.v.forEach((v, i) => m.data.set([255 * M.shade(v), 240 * M.shade(v), 205 * M.shade(v), 255], 4 * i)); g.putImageData(m, 0, 0); b.append(k); b.onclick = () => { $('words').value = ''; $('pad').hidden = true; use(name, M.drawing(name)); }; $('thumbs').append(b); }
$('words').oninput = (e) => { const t = e.target.value; if (!t.replace(/[|\s]/g, '')) return; try { use(t.replace(/\|/g, ' ').trim(), M.lettering(t)); } catch (x) { wrong(x.message); } };
const fromCanvas = (k) => { const { width: w, height: h } = k, d = k.getContext('2d').getImageData(0, 0, w, h).data, v = new Float32Array(w * h); for (let i = 0; i < v.length; i++) v[i] = 0.2126 * M.light(d[4 * i] / 255) + 0.7152 * M.light(d[4 * i + 1] / 255) + 0.0722 * M.light(d[4 * i + 2] / 255); return { w, h, v }; };
async function openFile(f) { if (!f) return; let b; try { b = await createImageBitmap(f); } catch { return wrong('this file is not a picture the browser can read'); } const k = document.createElement('canvas'), r = Math.min(1, 900 / Math.max(b.width, b.height)); k.width = Math.max(1, Math.round(b.width * r)); k.height = Math.max(1, Math.round(b.height * r)); const g = k.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, k.width, k.height); g.drawImage(b, 0, 0, k.width, k.height); $('words').value = ''; $('pad').hidden = true; use((f.name || 'photo').replace(/\.\w+$/, ''), fromCanvas(k)); }
$('open').onclick = () => $('file').click(); $('file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); }); addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); openFile(e.dataTransfer.files[0]); }); addEventListener('paste', (e) => { const f = [...e.clipboardData.files][0]; if (f) openFile(f); });
const ink = $('ink').getContext('2d'); let pen = null, thick = true, rub = false; const wipe = () => { ink.fillStyle = '#000'; ink.fillRect(0, 0, 320, 320); }, where = (e) => { const r = $('ink').getBoundingClientRect(); return [(e.clientX - r.left) * 320 / r.width, (e.clientY - r.top) * 320 / r.height]; }; wipe();
const stroke = (a, b) => { ink.strokeStyle = rub ? '#000' : '#fff'; ink.lineWidth = (thick ? 24 : 9) * (rub ? 1.5 : 1); ink.lineCap = 'round'; ink.beginPath(); ink.moveTo(...a); ink.lineTo(b[0] + 0.01, b[1]); ink.stroke(); };
$('draw').onclick = () => { $('pad').hidden = !$('pad').hidden; }; $('ink').onpointerdown = (e) => { $('ink').setPointerCapture(e.pointerId); pen = where(e); stroke(pen, pen); }; $('ink').onpointermove = (e) => { if (pen) { const p = where(e); stroke(pen, p); pen = p; } }; $('ink').onpointerup = $('ink').onpointercancel = () => { if (!pen) return; pen = null; $('words').value = ''; use('drawing', fromCanvas($('ink'))); };
$('pen-size').onclick = () => { thick = !thick; $('pen-size').textContent = thick ? 'Thick pen' : 'Thin pen'; }; $('rub').onclick = () => { rub = !rub; $('rub').textContent = rub ? 'Pen' : 'Rubber'; }; $('wipe').onclick = wipe;

// ---- settings
const number = ['width', 'blank', 'lampSize', 'lampDistance', 'distance', 'slant'];
function fill() { for (const k of number) $(k).value = S[k]; $('index').value = S.index; $('lean').value = S.lean; $('invert').checked = S.invert; $('dark').value = S.dark; for (const k of ['kind', 'light']) for (const r of document.getElementsByName(k)) r.checked = r.value === S[k]; tidy(); }
function tidy() { $('dark-out').textContent = `${Math.round(S.dark * 100)}%`; $('index-row').hidden = S.kind === 'mirror'; for (const e of document.querySelectorAll('[data-for=lamp]')) e.hidden = S.light !== 'lamp'; }
for (const k of number) $(k).oninput = (e) => { S[k] = e.target.value === '' ? (k === 'blank' ? '' : NaN) : +e.target.value; plan(); };
$('index').onchange = (e) => { S.index = +e.target.value; plan(); }; $('lean').onchange = (e) => { S.lean = +e.target.value; if (S.lean === 90 && S.slant < 20) S.slant = 45; else if (!S.lean && S.slant === 45) S.slant = S.kind === 'mirror' ? 25 : 0; fill(); plan(); }; $('invert').onchange = (e) => { S.invert = e.target.checked; plan(); }; $('dark').oninput = (e) => { S.dark = +e.target.value; tidy(); plan(); };
for (const r of document.getElementsByName('kind')) r.onchange = () => { S.kind = r.value; if (S.kind === 'mirror' && S.slant < 10) S.slant = 25; else if (S.kind === 'block' && S.slant === 25) S.slant = 0; fill(); plan(); }; for (const r of document.getElementsByName('light')) r.onchange = () => { S.light = r.value; tidy(); plan(); };
$('form').onsubmit = (e) => e.preventDefault(); $('ball').oninput = () => D && describe();

// ---- files and proof
const give = (data, name, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); }, slug = () => `makyo-${S.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'picture'}`;
async function during(id, words, f) { const b = $(id), was = b.textContent; b.textContent = words; enable(false); wrong(''); try { await f(); } catch (e) { wrong(e.message); } b.textContent = was; if (!busy) enable(true); }
$('stl').onclick = () => during('stl', 'Writing', async () => give((await run('files', { name: S.name, only: 'stl' })).stl, `${slug()}.stl`, 'model/stl'));
$('zip').onclick = () => during('zip', 'Writing files', async () => { const ball = +$('ball').value, gap = $('gap').value === '' ? undefined : +$('gap').value; if (!(ball > 0) || (gap !== undefined && !(gap > 0))) throw new Error('the cutter and the gap between passes should be positive numbers'); give((await run('files', { name: S.name, cut: true, ball, gap })).zip, `${slug()}.zip`, 'application/zip'); });
$('check').onclick = () => during('check', 'Sending photons', async () => { const mine = job, r = await run('prove'); if (mine !== job) return; paint($('proof'), r, Float64Array.from(r.v).sort()[Math.floor(r.v.length * 0.995)]); $('proof-cap').textContent = `2 million photons through the STL: ${Math.round(100 * r.match)}% match`; $('proof-fig').hidden = false; });
globalThis.studio = { S, view, get D() { return D; }, get busy() { return busy || !!stale; }, get shown() { return shown; }, get drawn() { return drawn; }, light, relight, fill, plan, stage };
fill(); use('cat', M.drawing('cat'));
