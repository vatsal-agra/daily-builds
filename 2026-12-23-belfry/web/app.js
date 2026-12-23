import { Library } from '../src/library.js';
import { Method, describeSymmetry } from '../src/method.js';
import { SYMBOLS, RingingError, rounds } from '../src/row.js';
import { callsFor } from '../src/calls.js';
import { prove } from '../src/touch.js';
import { musicOf } from '../src/music.js';
import { lineSvg } from '../src/line.js';
import { workerMain } from './worker.js';
import { RingView } from './ring.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const plural = (n, w) => `${n.toLocaleString('en-GB')} ${w}${n === 1 ? '' : 's'}`;

const state = { library: null, method: null, bells: [], proof: null };

// ---------- workers ----------
let workerUrl = null;
function startJob(message, { onFound, onResult, onError }) {
  workerUrl ??= URL.createObjectURL(new Blob([$('bundle').textContent], { type: 'text/javascript' }));
  const w = new Worker(workerUrl);
  w.onmessage = ({ data }) => {
    if (data.found) { onFound?.(data.found); return; }
    w.terminate();
    if (data.error) onError(data.error); else onResult(data.result);
  };
  w.onerror = (e) => { w.terminate(); onError(`Unexpected error: ${e.message}`); };
  w.postMessage(message);
  return w;
}

// ---------- choosing a method ----------
function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  return { method: q.get('m'), touch: q.get('t'), view: q.get('v') };
}
function writeHash() {
  const q = new URLSearchParams();
  q.set('m', state.method.title ?? `${state.method.stage}:${state.method.notation}`);
  if ($('touch').value.trim()) q.set('t', $('touch').value.trim());
  q.set('v', state.view);
  history.replaceState(null, '', `#${q}`);
}

function setMethod(m, touch = null) {
  ring.stop();
  stopTheorem(); stopComposer('');
  state.method = m;
  $('method').value = m.title ?? `${m.stage}:${m.notation}`;
  $('method-msg').textContent = ''; $('method-msg').className = 'msg';
  const f = m.analyse();
  $('title').textContent = m.title ?? 'Unnamed method';
  $('summary').textContent = describe(m, f);
  const calls = callsFor(m);
  const rows = [
    ['Notation', f.notation, 'm'], ['Class', `${f.classTitle}, ${f.stage} bells`],
    ['Lead head', `${f.leadHead}${f.code ? ` (${f.code})` : ''}`, 'm'],
    ['Lead', plural(f.leadLength, 'row')], ['Plain course', `${plural(f.leadsInCourse, 'lead')}, ${plural(f.courseLength, 'row')}`],
    ['Extent', plural(f.extent, 'row')], ['Symmetry', describeSymmetry(f.symmetry)],
    ['Calls', Object.entries(calls.text).map(([k, v]) => `${k} = ${v}`).join(', ') || 'none standard', 'm'],
  ];
  $('facts').replaceChildren(...rows.flatMap(([k, v, c]) => [el('dt', { textContent: k }), el('dd', { textContent: v, className: c ?? '' })]));
  const working = rounds(m.stage).filter((b) => !m.hunts.includes(b));
  state.bells = [...m.hunts, ...(working.length ? [working.at(-1)] : [])];
  $('line-bells').replaceChildren(...rounds(m.stage).map((b) => {
    const btn = el('button', { type: 'button', textContent: SYMBOLS[b] });
    btn.setAttribute('aria-pressed', state.bells.includes(b));
    btn.onclick = () => {
      state.bells = state.bells.includes(b) ? state.bells.filter((x) => x !== b) : [...state.bells, b];
      btn.setAttribute('aria-pressed', state.bells.includes(b));
      drawLine();
    };
    return btn;
  }));
  drawLine();
  $('extent').replaceChildren();
  $('ask-extent').hidden = !calls.calls.b;
  $('calls-used').textContent = Object.keys(calls.text).length ? `Here ${Object.entries(calls.text).map(([k, v]) => `${k} is ${v}`).join(' and ')}.` : 'This method has no standard calls.';
  $('touch').value = touch ?? (m.length * m.leadsInCourse <= 20000 ? `${m.leadsInCourse * calls.points.length}p` : 'p');
  // Sensible composer defaults: the extent on small stages, a quarter peal's worth on larger ones.
  const small = f.extent <= 720;
  $('c-min').value = small ? f.extent : 1250; $('c-max').value = small ? f.extent : 1350;
  $('c-calls').value = Object.keys(calls.calls).join('');
  $('c-fix').value = m.stage >= 8 && m.hunts.length ? SYMBOLS.slice(6, m.stage) : '';
  $('c-parts').value = 1;
  $('c-results').replaceChildren(); $('c-status').textContent = '';
  ring.setMethod(m);
  proveTouch();
}

function describe(m, f) {
  if (!f.truth.true) return `The plain course is false: ${f.truth.row} comes up twice.`;
  const hunt = f.hunts.length === 0 ? 'Every bell does the same work, with no bell hunting apart.'
    : f.hunts.length === 1 ? `Bell ${f.hunts[0]} repeats one path every lead while the others share the rest of the work.`
      : `Bells ${f.hunts.join(', ')} each repeat their own path every lead.`;
  return `${hunt} The plain course is true.`;
}

function drawLine() {
  $('line').innerHTML = lineSvg(state.method, { bells: [...state.bells].sort((a, b) => a - b), themed: true, title: false, digits: $('line-digits').checked, leads: Math.min(12, state.method.leadsInCourse) });
}

function setupPicker() {
  const input = $('method'); const list = $('hits');
  let hits = []; let active = -1;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const choose = (text) => {
    close();
    try { setMethod(state.library.resolve(text)); writeHash(); } catch (e) { showMethodError(e); }
  };
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', i === active));
    if (active >= 0) { input.setAttribute('aria-activedescendant', `hit-${active}`); list.children[active].scrollIntoView({ block: 'nearest' }); }
  };
  input.oninput = () => {
    const q = input.value.trim();
    active = -1;
    if (!q || /^\d+\s*:/.test(q)) { close(); return; }
    hits = state.library.search(q, { limit: 12 });
    list.replaceChildren(...hits.map((h, i) => {
      const li = el('li', { id: `hit-${i}`, textContent: h.title });
      li.setAttribute('role', 'option');
      li.onmousedown = (e) => { e.preventDefault(); choose(h.title); };
      return li;
    }));
    list.hidden = !hits.length;
    input.setAttribute('aria-expanded', String(!!hits.length));
  };
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown' && !list.hidden) { active = (active + 1) % hits.length; mark(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && !list.hidden) { active = (active - 1 + hits.length) % hits.length; mark(); e.preventDefault(); }
    else if (e.key === 'Escape') close();
    else if (e.key === 'Enter') { e.preventDefault(); choose(active >= 0 ? hits[active].title : !list.hidden && hits.length ? hits[0].title : input.value); }
  };
  input.onfocus = () => input.select();
  input.onblur = () => {
    close();
    // Leave the box showing the method actually in use, unless it holds an error to fix.
    if (!$('method-msg').textContent) input.value = state.method.title ?? `${state.method.stage}:${state.method.notation}`;
  };
}
function showMethodError(e) {
  if (!(e instanceof RingingError)) throw e;
  $('method-msg').textContent = e.message.replace(/ Try "belfry search[^"]*", or give/, ' Give'); $('method-msg').className = 'msg bad';
}

// ---------- the extent theorem ----------
let theoremJob = null;
function stopTheorem() { theoremJob?.terminate(); theoremJob = null; $('ask-extent').disabled = false; }
function askExtent() {
  stopTheorem();
  $('ask-extent').disabled = true;
  $('extent').textContent = 'Working it out...';
  const m = state.method;
  const finish = (...nodes) => { theoremJob = null; $('ask-extent').disabled = false; $('extent').replaceChildren(...nodes); };
  theoremJob = startJob({ job: 'theorem', notation: m.notation, stage: m.stage }, {
    onResult: (r) => finish(
      el('strong', { textContent: r.verdict === 'impossible' ? 'No. Here is the proof.' : 'Not ruled out.' }),
      el('ol', {}, ...r.steps.map((s) => el('li', { textContent: s }))),
    ),
    onError: (msg) => finish(el('p', { className: 'bad', textContent: msg.replace(/ Keep more bells.*/, ', too many to check here.').replace('.,', ',') })),
  });
}

// ---------- proving ----------
function proveTouch() {
  const text = $('touch').value.trim();
  const v = $('verdict'); v.className = 'verdict';
  $('repeats').replaceChildren(); $('leads').replaceChildren(); $('leads').hidden = true; $('strip').hidden = true;
  state.proof = null;
  ring.setTouch(null);
  if (!text) { v.textContent = 'Type some calls to ring them.'; return; }
  let r;
  try { r = prove(state.method, text, { resolve: (x, s) => state.library.resolve(x, s) }); } catch (e) {
    if (!(e instanceof RingingError)) throw e;
    const [first, ...rest] = e.message.split('\n');
    v.classList.add('false');
    v.replaceChildren(el('b', { textContent: 'Cannot ring that' }), first.replace(/ Define one with.*/, ''), ...(rest.length ? [el('pre', { textContent: rest.join('\n') })] : []));
    return;
  }
  state.proof = r;
  ring.setTouch(r);
  const music = musicOf(r.rows.slice(1), r.stage);
  const size = `${plural(r.length, 'row')}, ${plural(r.calls.length, 'call')}`;
  if (r.true) {
    v.classList.add('true');
    const named = Object.entries(music.named).filter(([, k]) => k).map(([k]) => k);
    v.replaceChildren(el('b', { textContent: `True: ${size}` }),
      `${r.length === state.method.analyse().extent ? 'This is the extent: every possible row, once. ' : ''}${plural(music.score, 'run')} of four or more bells${named.length ? `; ${named.join(', ')}` : ''}.${r.unused ? ` Rounds came up with ${plural(r.unused, 'call')} unused.` : ''}`);
  } else if (r.repeats.length) {
    v.classList.add('false');
    v.replaceChildren(el('b', { textContent: `False: ${plural(r.repeats.length, 'row')} rung twice` }), `${size}. ${r.comesRound ? '' : `It ends at ${r.end}, not rounds.`}`);
    $('repeats').replaceChildren(el('p', { className: 'hint', textContent: r.repeats.slice(0, 6).map((x) => `${x.row} at rows ${x.first} and ${x.again}`).join('; ') + (r.repeats.length > 6 ? `; and ${r.repeats.length - 6} more.` : '.') }));
  } else {
    v.replaceChildren(el('b', { textContent: 'Not round yet' }), `${size}, ending at ${r.end}. `);
    if (r.length * r.partsNeeded <= 100000) {
      const b = el('button', { type: 'button', className: 'linkish', textContent: `Ring it ${r.partsNeeded} times` });
      b.onclick = () => { $('touch').value = `${r.partsNeeded}(${text})`; proveTouch(); writeHash(); };
      v.append(b);
    }
  }
  drawLeads(r);
  drawStrip(r);
}

function drawLeads(r) {
  const bad = new Set(r.repeats.flatMap((x) => [x.first, x.again]));
  const byLead = new Map();
  for (const c of r.calls) byLead.set(c.lead, (byLead.get(c.lead) ?? '') + (c.at ? `${c.call}${c.at} ` : `${c.call} `));
  const spliced = new Set(r.leads.map((l) => l.method)).size > 1;
  const body = r.leads.slice(0, 600).map((l, i) => {
    const end = r.leads[i + 1]?.start ?? r.length;
    let isBad = false;
    for (let k = l.start + 1; k <= end; k++) if (bad.has(k)) { isBad = true; break; }
    const tr = el('tr', { className: isBad ? 'false' : '' }, el('td', { textContent: l.start }), el('td', { className: 'm', textContent: l.head }),
      el('td', { textContent: byLead.get(i)?.trim() ?? '' }));
    if (spliced) tr.append(el('td', { textContent: l.method.title ?? l.method.notation }));
    return tr;
  });
  const head = el('tr', {}, ...['Row', 'Lead head', 'Call', ...(spliced ? ['Method'] : [])].map((t) => el('th', { textContent: t, scope: 'col' })));
  $('leads').hidden = false;
  $('leads').replaceChildren(el('table', {}, el('thead', {}, head), el('tbody', {}, ...body)));
  if (r.leads.length > 600) $('leads').append(el('p', { className: 'hint', textContent: `Showing 600 of ${r.leads.length} leads.` }));
}

/** One tick per row along the touch: red where the row is rung more than once, blue at calls. */
function drawStrip(r) {
  const c = $('strip'); c.hidden = false;
  const W = c.width = Math.max(300, Math.round(c.clientWidth * devicePixelRatio)); const H = c.height = Math.round(14 * devicePixelRatio);
  const css = getComputedStyle(document.body); const g = c.getContext('2d');
  g.fillStyle = css.getPropertyValue('--rule'); g.fillRect(0, 0, W, H);
  const mark = (row, colour, h) => { g.fillStyle = css.getPropertyValue(colour); g.fillRect(((row - 1) / r.length) * W, H - h, Math.max(devicePixelRatio, W / r.length), h); };
  r.calls.forEach((x) => mark(x.row, '--blue', H / 2));
  r.repeats.forEach((x) => { mark(x.first, '--red', H); mark(x.again, '--red', H); });
}

// ---------- composing ----------
let composerJob = null;
function stopComposer(message) {
  if (composerJob) { composerJob.terminate(); composerJob = null; if (message) $('c-status').textContent = message; }
  $('c-stop').hidden = true;
}
function resultItem(t) {
  const use = el('button', { type: 'button', textContent: 'Use' });
  use.onclick = () => { $('touch').value = t.short; proveTouch(); writeHash(); $('touch').scrollIntoView({ block: 'center' }); };
  return el('li', {}, el('code', { textContent: t.short }), el('small', { textContent: `${plural(t.length, 'row')}, ${plural(t.calls, 'call')}, ${plural(t.music.score, 'musical run')}` }), use);
}
function runComposer(e) {
  e.preventDefault();
  stopComposer('');
  const m = state.method; const count = 25;
  const fix = [...$('c-fix').value.toUpperCase().replace(/[\s,]/g, '')].map((c) => SYMBOLS.indexOf(c));
  $('c-results').replaceChildren();
  $('c-status').className = '';
  if (fix.some((b) => b < 0 || b >= m.stage)) { $('c-status').textContent = `"Keep together" must list bells from ${SYMBOLS.slice(0, m.stage)}.`; $('c-status').className = 'bad'; return; }
  const live = [];
  $('c-status').textContent = 'Searching...'; $('c-stop').hidden = false;
  composerJob = startJob({
    job: 'compose', notation: m.notation, stage: m.stage,
    options: { min: +$('c-min').value, max: +$('c-max').value, parts: +$('c-parts').value, use: $('c-calls').value.toLowerCase().replace(/[^a-z]/g, ''), fix, time: $('c-time').value * 1000, count },
  }, {
    onFound: (t) => { live.push(t); $('c-results').append(resultItem(t)); $('c-status').textContent = `${plural(live.length, 'touch').replace('touchs', 'touches')} so far...`; },
    onResult: (r) => {
      composerJob = null; $('c-stop').hidden = true;
      $('c-results').replaceChildren(...r.touches.map(resultItem));
      const n = r.touches.length;
      $('c-status').textContent = r.exhausted
        ? (n ? `${n === 1 ? 'The only one' : `All ${n}`} that end at a lead end, most musical first.` : 'There are none. Every calling that comes round at a lead end was tried.')
        : n >= count ? `The first ${count} found, most musical first.` : n ? `Time ran out after ${n}; there may be more.` : 'Time ran out before one turned up. That proves nothing: allow more time, or try equal parts.';
    },
    onError: (msg) => { composerJob = null; $('c-stop').hidden = true; $('c-status').textContent = msg.replace('--fix ', '').replace('for example', 'for example keep together'); $('c-status').className = 'bad'; },
  });
}

// ---------- finding ----------
let finderJob = null;
function stopFinder(message) {
  finderJob?.terminate(); finderJob = null; $('f-stop').hidden = true;
  if (message) $('f-status').textContent = message;
}
function runFinder(e) {
  e.preventDefault();
  stopFinder();
  const stage = +$('f-stage').value; const path = $('f-path').value;
  const big = stage >= 8;
  $('f-status').className = ''; $('f-status').textContent = big ? 'Sampling for 15 seconds: there are too many on 8 bells to list...' : 'Searching...';
  $('f-results').replaceChildren(); $('f-stop').hidden = false;
  finderJob = startJob({
    job: 'find', stage, options: {
      path, klass: $('f-class').value || null, maxBlows: +$('f-blows').value, regular: $('f-regular').checked, singles: $('f-singles').checked,
      nearBack: !$('f-near').checked, inCourse: $('f-course').checked, sample: big, time: big ? 15000 : 30000, limit: 3000,
    },
  }, {
    onResult: (r) => {
      finderJob = null; $('f-stop').hidden = true;
      const named = r.methods.map((x) => { const m = new Method(x.notation, stage); return { ...x, title: state.library.nameOf(m.changes) }; });
      const known = named.filter((x) => x.title).length;
      $('f-status').textContent = `${plural(named.length, 'method')}${r.exhausted ? ', and that is every one' : ' found; there are more'}. ${named.length ? `${known} already ha${known === 1 ? 's' : 've'} a name.` : ''}`;
      named.sort((a, b) => !a.title - !b.title || (a.title ?? a.notation).localeCompare(b.title ?? b.notation));
      const rows = named.slice(0, 1000).map((x) => {
        const b = el('button', { type: 'button', className: 'linkish', textContent: x.title ?? 'Unnamed' });
        b.onclick = () => { const m = new Method(x.notation, stage, x.title); setMethod(m); show('method'); window.scrollTo(0, 0); };
        return el('tr', {}, el('td', {}, b), el('td', { textContent: x.class ?? '' }), el('td', { textContent: x.code ?? '' }), el('td', { className: 'm', textContent: x.notation }));
      });
      if (rows.length) $('f-results').replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, ...['Name', 'Class', 'Lead head', 'Notation'].map((t) => el('th', { textContent: t, scope: 'col' })))), el('tbody', {}, ...rows)));
      if (named.length > 1000) $('f-status').textContent += ' Showing the first 1,000.';
    },
    onError: (msg) => { stopFinder(msg.replace(/^./, (c) => c.toUpperCase())); $('f-status').className = 'bad'; },
  });
}

// ---------- views ----------
const VIEWS = ['method', 'compose', 'ring', 'find'];
function show(view) {
  state.view = VIEWS.includes(view) ? view : 'method';
  for (const v of VIEWS) {
    const on = v === state.view;
    $(`view-${v}`).hidden = !on;
    $(`tab-${v}`).setAttribute('aria-selected', on); $(`tab-${v}`).tabIndex = on ? 0 : -1;
  }
  if (state.view !== 'ring') ring.stop(); else ring.draw();
  if (state.view === 'compose' && state.proof) drawStrip(state.proof);
  writeHash();
}

let ring;
function main() {
  state.library = new Library($('library').textContent);
  ring = new RingView($);
  globalThis.belfry = { state, ring }; // for the console and the browser test
  setupPicker();
  const h = readHash();
  let m = null;
  try { if (h.method) m = state.library.resolve(h.method); } catch (e) { if (!(e instanceof RingingError)) throw e; }
  const wanted = h.method && !m;
  setMethod(m ?? state.library.resolve('Cambridge Surprise Minor'), m ? h.touch : '3(WHW)');
  if (wanted) { $('method-msg').textContent = `The link asked for "${h.method}", which is not a known method.`; $('method-msg').className = 'msg bad'; }
  let timer = 0;
  $('touch').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { proveTouch(); writeHash(); }, 200); };
  $('line-digits').onchange = drawLine;
  $('ask-extent').onclick = askExtent;
  $('composer').onsubmit = runComposer; $('c-stop').onclick = () => stopComposer('Stopped.');
  $('finder').onsubmit = runFinder; $('f-stop').onclick = () => stopFinder('Stopped.');
  $('f-path').onchange = () => { const d = $('f-path').value === 'dodging'; $('f-near').checked = d; $('f-course').checked = d; };
  VIEWS.forEach((v, i) => {
    $(`tab-${v}`).onclick = () => show(v);
    $(`tab-${v}`).onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) { const n = VIEWS[(i + d + VIEWS.length) % VIEWS.length]; show(n); $(`tab-${n}`).focus(); }
    };
  });
  window.addEventListener('resize', () => { if (state.view === 'compose' && state.proof) drawStrip(state.proof); ring.draw(); });
  window.addEventListener('hashchange', () => {
    const q = readHash();
    try { if (q.method) { setMethod(state.library.resolve(q.method), q.touch); show(q.view); } } catch (e) { showMethodError(e); }
  });
  show(h.view);
}

if (typeof document === 'undefined') workerMain(globalThis); else main();
