"use strict";
// Bombe lab UI. All cryptography runs in the Go server; this file only draws.

const $ = (id) => document.getElementById(id);
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ROWS = ["QWERTZUIO", "ASDFGHJK", "PYXCVBNML"]; // the real Enigma layout
const WHEELS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const PLUG_COLORS = ["#b5531f", "#2f7d4a", "#2b5fa8", "#8a3fa0", "#a8861f", "#1f8a86", "#c03a62", "#5a6b2a", "#6b4a2a", "#3a4a8a", "#8a2a2a", "#2a6b4a", "#7a5a9a"];

async function api(path, body, method) {
  const opt = body === undefined ? { method: method || "GET" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  let data;
  try { data = await r.json(); } catch { throw new Error("server returned " + r.status); }
  if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
  return data;
}
const groups = (s) => (s.match(/.{1,5}/g) || []).join(" ");
const clean = (s) => s.toUpperCase().replace(/[^A-Z]/g, "");
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k);
  return e;
}

// ---------------------------------------------------------------- tabs
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + name));
}

// ---------------------------------------------------------------- Enigma
const state = { model: "m3", reflector: "B", greek: "BETA", rotors: ["I", "II", "III"], rings: "AAA", pos: "AAA", greekRing: "A", greekPos: "A", plug: "", text: "", out: "", final: null, pending: false };

function keyJSON() {
  const m4 = state.model === "m4";
  return {
    reflector: state.reflector,
    rotors: (m4 ? [state.greek] : []).concat(state.rotors).join("-"),
    rings: (m4 ? state.greekRing : "") + state.rings,
    pos: (m4 ? state.greekPos : "") + state.pos,
    plug: state.plug,
  };
}

function buildSettings() {
  document.body.classList.toggle("m4", state.model === "m4");
  const refl = $("reflector");
  const opts = state.model === "m4" ? ["B-THIN", "C-THIN"] : ["B", "C", "A"];
  if (!opts.includes(state.reflector)) state.reflector = opts[0];
  refl.replaceChildren(...opts.map((o) => el("option", o === state.reflector ? { selected: "" } : {}, o)));
  const box = $("wheels");
  box.replaceChildren();
  const names = ["Left", "Middle", "Right"];
  const avail = state.model === "m4" ? WHEELS : WHEELS; // M3 also had VI–VIII (Kriegsmarine)
  if (state.model === "m4") {
    box.append(el("div", { class: "wheel" }, el("span", { class: "wt" }, "Greek"),
      row("ring", letterSelect(state.greekRing, (v) => { state.greekRing = v; settingsChanged(); }))));
  }
  for (let i = 0; i < 3; i++) {
    const sel = el("select", { "aria-label": names[i] + " wheel" });
    for (const w of avail) sel.append(el("option", w === state.rotors[i] ? { selected: "" } : {}, w));
    sel.addEventListener("change", () => { state.rotors[i] = sel.value; settingsChanged(); });
    box.append(el("div", { class: "wheel" }, el("span", { class: "wt" }, names[i]), sel,
      row("ring", letterSelect(state.rings[i], (v) => { state.rings = setAt(state.rings, i, v); settingsChanged(); }, true))));
  }
  drawWindows();
}
function row(label, input) { return el("div", { class: "row" }, el("span", {}, label), input); }
function letterSelect(cur, onchange, numbered) {
  const s = el("select");
  for (let i = 0; i < 26; i++) s.append(el("option", A[i] === cur ? { selected: "", value: A[i] } : { value: A[i] }, A[i] + (numbered ? " · " + String(i + 1).padStart(2, "0") : "")));
  s.addEventListener("change", () => onchange(s.value));
  return s;
}
const setAt = (s, i, c) => s.slice(0, i) + c + s.slice(i + 1);

$("model").addEventListener("change", (e) => { state.model = e.target.value; buildSettings(); settingsChanged(); });
$("reflector").addEventListener("change", (e) => { state.reflector = e.target.value; settingsChanged(); });
$("greek").addEventListener("change", (e) => { state.greek = e.target.value; settingsChanged(); });

function drawWindows() {
  const w = $("windows");
  w.replaceChildren();
  const shown = state.final || ((state.model === "m4" ? state.greekPos : "") + state.pos);
  const labels = (state.model === "m4" ? [state.greek[0] + state.greek.slice(1).toLowerCase()] : []).concat(state.rotors);
  [...shown].forEach((c, i) => {
    const greek = state.model === "m4" && i === 0;
    const idx = state.model === "m4" ? i - 1 : i;
    const bump = (d) => {
      if (state.text) clearTape();
      const ni = A[(A.indexOf(c) + d + 26) % 26];
      if (greek) state.greekPos = ni; else state.pos = setAt(state.pos, idx, ni);
      state.final = null;
      drawWindows();
    };
    w.append(el("div", { class: "win" + (greek ? " greek" : "") },
      el("button", { "aria-label": "turn up", onclick: () => bump(-1) }, "▲"),
      el("div", { class: "letter" }, c),
      el("button", { "aria-label": "turn down", onclick: () => bump(1) }, "▼"),
      el("span", { class: "wn" }, labels[i])));
  });
}

function buildBoards() {
  const lb = $("lampboard"), kb = $("keyboard");
  lb.replaceChildren(); kb.replaceChildren();
  for (const r of ROWS) {
    lb.append(el("div", { class: "krow" }, ...[...r].map((c) => el("div", { class: "lamp", id: "lamp-" + c }, c))));
    kb.append(el("div", { class: "krow" }, ...[...r].map((c) => el("button", { class: "key", id: "key-" + c, onclick: () => press(c) }, c))));
  }
}

// plugboard: click two letters to join them; click a joined letter to free it
let plugSel = null;
function parsePairs(s) {
  const pairs = [];
  for (const p of s.toUpperCase().split(/[\s,]+/).filter(Boolean)) pairs.push(p);
  return pairs;
}
function drawPlugboard() {
  const box = $("plugboard");
  box.replaceChildren();
  const partner = {}, color = {};
  parsePairs(state.plug).forEach((p, i) => {
    if (p.length === 2) { partner[p[0]] = p[1]; partner[p[1]] = p[0]; color[p[0]] = color[p[1]] = PLUG_COLORS[i % PLUG_COLORS.length]; }
  });
  for (const c of A) {
    const b = el("button", { class: "plug" + (partner[c] ? " on" : "") + (plugSel === c ? " sel" : ""), title: partner[c] ? c + "↔" + partner[c] : c }, c);
    if (partner[c]) b.style.background = color[c];
    b.addEventListener("click", () => {
      if (partner[c]) {
        state.plug = parsePairs(state.plug).filter((p) => !p.includes(c)).join(" ");
        plugSel = null;
      } else if (plugSel && plugSel !== c) {
        state.plug = (state.plug + " " + plugSel + c).trim();
        plugSel = null;
      } else {
        plugSel = plugSel === c ? null : c;
      }
      $("plug").value = state.plug;
      settingsChanged();
    });
    box.append(b);
  }
}
$("plug").addEventListener("change", (e) => { state.plug = e.target.value.toUpperCase().trim(); settingsChanged(); });

async function validate() {
  try {
    await api("/api/encrypt", { key: keyJSON(), text: "" });
    $("settingsMsg").textContent = "";
    $("settingsMsg").classList.remove("err");
    return true;
  } catch (e) {
    $("settingsMsg").textContent = e.message;
    $("settingsMsg").classList.add("err");
    return false;
  }
}
async function settingsChanged() {
  drawPlugboard();
  if (state.text) await retype(state.text); else { state.final = null; drawWindows(); }
  validate();
}

async function retype(text) {
  try {
    const r = await api("/api/encrypt", { key: keyJSON(), text });
    state.text = r.input; state.out = r.output;
    state.final = r.text === "" ? null : (r.positions.length ? (state.model === "m4" ? state.greekPos : "") + r.final : null);
    drawTape();
    drawWindows();
    return r;
  } catch (e) {
    $("settingsMsg").textContent = e.message;
    $("settingsMsg").classList.add("err");
    return null;
  }
}

let lampTimer = null;
// Key presses are queued so fast typing never drops a letter.
const keyQueue = [];
function press(c) {
  keyQueue.push(c);
  if (!state.pending) drainKeys();
}
async function drainKeys() {
  while (keyQueue.length) await pressNow(keyQueue.shift());
}
async function pressNow(c) {
  state.pending = true;
  const k = $("key-" + c);
  k && k.classList.add("down");
  const r = await retype(state.text + c);
  state.pending = false;
  k && k.classList.remove("down");
  if (!r || !r.output) return;
  document.querySelectorAll(".lamp.lit").forEach((l) => l.classList.remove("lit"));
  const lamp = $("lamp-" + r.output[r.output.length - 1]);
  lamp.classList.add("lit");
  clearTimeout(lampTimer);
  lampTimer = setTimeout(() => lamp.classList.remove("lit"), 900);
}
function drawTape() {
  $("tapeIn").textContent = groups(state.text) || "\u00a0";
  $("tapeOut").textContent = groups(state.out) || "\u00a0";
}
function clearTape() {
  state.text = ""; state.out = ""; state.final = null;
  drawTape(); drawWindows();
  document.querySelectorAll(".lamp.lit").forEach((l) => l.classList.remove("lit"));
}
$("clearTape").addEventListener("click", clearTape);
$("encipherPaste").addEventListener("click", async () => {
  const t = clean($("pasteText").value);
  if (!t) { $("settingsMsg").textContent = "Nothing to encipher: the pasted text has no letters."; $("settingsMsg").classList.add("err"); return; }
  await retype(state.text + t);
});
$("toBombe").addEventListener("click", () => {
  if (!state.out) { $("settingsMsg").textContent = "The tape is empty — type a message first."; $("settingsMsg").classList.add("err"); return; }
  $("cipher").value = groups(state.out);
  $("crib").value = state.text.slice(0, Math.min(20, state.text.length));
  showTab("bombe");
  doDrag();
});

document.addEventListener("keydown", (e) => {
  if (!$("tab-enigma").classList.contains("active")) return;
  const t = e.target.tagName;
  if (t === "INPUT" || t === "TEXTAREA" || t === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Backspace") { e.preventDefault(); if (state.text && !state.pending) retype(state.text.slice(0, -1)); return; }
  const c = e.key.toUpperCase();
  if (c.length === 1 && c >= "A" && c <= "Z") { e.preventDefault(); press(c); }
});

// ---------------------------------------------------------------- Bombe
let dragData = null, selectedPos = -1;
async function doDrag() {
  const msg = $("dragMsg");
  msg.classList.remove("err");
  try {
    dragData = await api("/api/drag", { cipher: $("cipher").value, crib: $("crib").value, maxLen: 20 });
  } catch (e) {
    msg.textContent = e.message; msg.classList.add("err");
    $("dragTable").replaceChildren(); drawMenu(null);
    return;
  }
  const n = dragData.positions.length;
  msg.textContent = `${n} of ${dragData.total} crib positions survive the "no letter encrypts to itself" test. Strongest menus first — click one, or leave none selected to let the Bombe try the best few.`;
  const t = $("dragTable");
  t.replaceChildren(el("tr", {}, ...["pos", "strength", "loops", "letters", "ciphertext under crib"].map((h) => el("th", {}, h))));
  const maxS = Math.max(1, ...dragData.positions.map((p) => p.menu.strength));
  dragData.positions.slice(0, 60).forEach((p) => {
    const bar = el("span", { class: "bar" }); bar.style.width = (40 * p.menu.strength / maxS) + "px";
    const under = dragData.cipher.slice(p.pos, p.pos + dragData.crib.length);
    const tr = el("tr", { class: p.pos === selectedPos ? "sel" : "" },
      el("td", {}, String(p.pos)), el("td", {}, bar, " " + p.menu.strength), el("td", {}, String(p.menu.loops)), el("td", {}, String(p.menu.letters)), el("td", {}, under));
    tr.addEventListener("click", () => {
      selectedPos = selectedPos === p.pos ? -1 : p.pos;
      t.querySelectorAll("tr").forEach((r) => r.classList.remove("sel"));
      if (selectedPos >= 0) tr.classList.add("sel");
      drawMenu(selectedPos >= 0 ? p.menu : null);
    });
    t.append(tr);
  });
  if (n && !dragData.positions.some((p) => p.pos === selectedPos)) selectedPos = -1;
  const sel = dragData.positions.find((p) => p.pos === selectedPos) || dragData.positions[0];
  drawMenu(sel ? sel.menu : null, selectedPos < 0);
}
$("drag").addEventListener("click", doDrag);
$("crib").addEventListener("keydown", (e) => { if (e.key === "Enter") doDrag(); });

function drawMenu(m, preview) {
  const svg = $("menuSvg");
  const NS = "http://www.w3.org/2000/svg";
  svg.replaceChildren();
  const mk = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
  if (!m) { svg.append(mk("text", { x: 210, y: 180, class: "empty" }, "No menu yet")); $("menuPill").textContent = ""; return; }
  $("menuPill").textContent = (preview ? "best: " : "") + "crib @ " + m.cribPos;
  const letters = [...new Set(m.edges.flatMap((e) => [e.a, e.b]))].sort();
  // Group letters by component so each component sits together on the ring.
  const parent = {}; letters.forEach((l) => parent[l] = l);
  const find = (x) => parent[x] === x ? x : (parent[x] = find(parent[x]));
  m.edges.forEach((e) => { parent[find(e.a)] = find(e.b); });
  const comps = {};
  letters.forEach((l) => (comps[find(l)] = comps[find(l)] || []).push(l));
  const order = Object.values(comps).sort((a, b) => b.length - a.length).flat();
  const cx = 210, cy = 180, R = 145, pos = {};
  order.forEach((l, i) => { const t = (i / order.length) * 2 * Math.PI - Math.PI / 2; pos[l] = [cx + R * Math.cos(t), cy + R * Math.sin(t)]; });
  // An edge lies on a loop iff it is not a bridge.
  const loopEdge = m.edges.map((_, i) => !isBridge(m.edges, i));
  const pairCount = {};
  m.edges.forEach((e, i) => {
    const key = [e.a, e.b].sort().join("");
    const n = (pairCount[key] = (pairCount[key] || 0) + 1);
    const [x1, y1] = pos[e.a], [x2, y2] = pos[e.b];
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    // curve parallel edges apart
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const bend = (n - 1) * 26 * (n % 2 ? 1 : -1);
    const qx = mx - dy / len * bend, qy = my + dx / len * bend;
    svg.append(mk("path", { d: `M${x1},${y1} Q${qx},${qy} ${x2},${y2}`, class: "edge" + (loopEdge[i] ? " loop" : "") }));
    const lx = (x1 + 2 * qx + x2) / 4, ly = (y1 + 2 * qy + y2) / 4;
    svg.append(mk("text", { x: lx + 4, y: ly - 4, class: "elabel" }, String(e.offset)));
  });
  for (const l of order) {
    const g = mk("g", { class: "node" + (l === m.test ? " test" : "") });
    g.append(mk("circle", { cx: pos[l][0], cy: pos[l][1], r: 15 }), mk("text", { x: pos[l][0], y: pos[l][1] }, l));
    svg.append(g);
  }
  $("menuStats").textContent = `${m.len}-letter window at message ${m.start}–${m.start + m.len - 1}: ${m.letters} letters, ${m.components} component(s), ${m.loops} loop(s) (${m.testLoops} through test letter ${m.test}). Orange edges lie on loops. Turing's estimate without the diagonal board: ${m.estStops < 1 ? "under one false stop" : "~" + Math.round(m.estStops) + " false stops"} per wheel order and motion hypothesis.`;
}
function isBridge(edges, skip) {
  // Is edge `skip` a bridge? (remove it and see whether its ends disconnect)
  const adj = {};
  edges.forEach((e, i) => { if (i === skip) return; (adj[e.a] = adj[e.a] || []).push(e.b); (adj[e.b] = adj[e.b] || []).push(e.a); });
  const { a, b } = edges[skip];
  const seen = new Set([a]), st = [a];
  while (st.length) { const x = st.pop(); if (x === b) return false; for (const y of adj[x] || []) if (!seen.has(y)) { seen.add(y); st.push(y); } }
  return true;
}

$("orders").addEventListener("change", (e) => $("ordersCustom").classList.toggle("hidden", e.target.value !== "custom"));
$("randomMsg").addEventListener("click", async () => {
  const r = await api("/api/random");
  $("cipher").value = groups(r.cipher);
  $("crib").value = r.crib;
  selectedPos = r.cribPos;
  $("bombeResult").classList.add("hidden");
  await doDrag();
});

let drumTimer = null;
function spinDrums(on) {
  const d = $("drums");
  clearInterval(drumTimer);
  if (!on) return;
  if (!d.children.length) for (let i = 0; i < 9; i++) d.append(el("div", { class: "drum" }, "A"));
  drumTimer = setInterval(() => {
    [...d.children].forEach((c, i) => { c.textContent = A[Math.floor(Math.random() * 26)]; c.style.transform = `rotate(${(Date.now() / (4 + i)) % 360}deg)`; });
  }, 90);
}

async function poll(id, onTick) {
  for (;;) {
    const j = await api("/api/jobs/" + id);
    onTick(j);
    if (j.finished) return j;
    await new Promise((r) => setTimeout(r, 350));
  }
}

let bombeJob = null;
$("runBombe").addEventListener("click", async () => {
  const res = $("bombeResult");
  res.classList.add("hidden");
  const body = {
    cipher: $("cipher").value, crib: $("crib").value,
    orders: $("orders").value === "custom" ? $("ordersCustom").value : "army",
    reflectors: $("refls").value, noTurnover: !$("turnover").checked,
  };
  if (selectedPos >= 0) body.cribPos = selectedPos;
  let start;
  try { start = await api("/api/break", body); } catch (e) {
    res.classList.remove("hidden"); res.replaceChildren(el("p", { class: "hint err" }, e.message)); return;
  }
  bombeJob = start.id;
  $("bombeRun").classList.remove("hidden");
  $("runBombe").disabled = true;
  $("cancelBombe").classList.remove("hidden");
  spinDrums(true);
  const j = await poll(start.id, (j) => {
    const pct = j.total ? (100 * j.done / j.total) : 0;
    $("bombeBar").style.width = pct.toFixed(1) + "%";
    $("bombeStatus").textContent = j.total ? `Testing ${j.done.toLocaleString()} of ${j.total.toLocaleString()} wheel positions × hypotheses · ${j.elapsed.toFixed(1)} s` : "Preparing…";
    $("bombeLog").textContent = j.log.join("\n");
  });
  spinDrums(false);
  $("runBombe").disabled = false;
  $("cancelBombe").classList.add("hidden");
  bombeJob = null;
  showBreak(j);
});
$("cancelBombe").addEventListener("click", () => { if (bombeJob) api("/api/jobs/" + bombeJob, undefined, "DELETE"); });

function showBreak(j) {
  const res = $("bombeResult");
  res.classList.remove("hidden");
  res.replaceChildren();
  if (j.error) {
    res.append(el("div", { class: "verdict" }, el("span", { class: "badge warn" }, "no key"), j.error));
    return;
  }
  const r = j.result, best = r.solutions[0];
  res.append(el("div", { class: "verdict" },
    el("span", { class: "badge" + (best.confident ? "" : " warn") }, best.confident ? "key recovered" : "low confidence"),
    `${r.checked} stop(s) checked · ${r.elapsed.toFixed(1)} s` + (r.passes > 1 ? " · found on the double-step pass" : "")));
  res.append(keyBox(best.key));
  const pt = best.plaintext, cp = best.cribPos, cl = clean($("crib").value).length;
  const plain = el("div", { class: "plain" });
  plain.append(groupsWithMark(pt, cp, cp + cl));
  res.append(plain);
  res.append(el("p", { class: "hint" }, `${best.fromCrib} plugboard letters were deduced from the crib; the rest by hill-climbing on English trigrams (score ${best.score.toFixed(2)}). The left ring is reported as A: the cipher cannot distinguish it from the start position.`));
  res.append(el("div", { class: "btns" }, el("button", { onclick: () => loadKey(best.key) }, "Load this key into the Enigma")));
  if (r.solutions.length > 1) {
    const alts = el("div", { class: "alts" }, "Weaker alternatives: ");
    r.solutions.slice(1).forEach((s) => {
      let diff = 0, first = -1;
      for (let i = 0; i < s.plaintext.length; i++) if (s.plaintext[i] !== best.plaintext[i]) { diff++; if (first < 0) first = i; }
      const from = Math.max(0, first - 8);
      alts.append(el("div", {}, el("code", {}, s.keyText), ` — score ${s.score.toFixed(2)}, differs in ${diff} letters from position ${first}: …${s.plaintext.slice(from, from + 40)}…`));
    });
    res.append(alts);
  }
}
function groupsWithMark(s, from, to) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < s.length; i += 5) {
    for (let j = i; j < Math.min(i + 5, s.length); j++) {
      if (j >= from && j < to) frag.append(el("mark", {}, s[j])); else frag.append(s[j]);
    }
    frag.append(" ");
  }
  return frag;
}
function keyBox(k) {
  const items = [["reflector", k.reflector], ["wheels", k.rotors], ["rings", k.rings], ["start", k.pos], ["plugboard", k.plug]];
  return el("div", { class: "keybox" }, ...items.map(([a, b]) => el("div", { class: "kv" }, el("div", { class: "k" }, a), el("div", { class: "v" }, b))));
}
function loadKey(k) {
  const parts = k.rotors.split("-");
  const m4 = parts.length === 4;
  state.model = m4 ? "m4" : "m3";
  $("model").value = state.model;
  state.reflector = k.reflector;
  if (m4) { state.greek = parts.shift(); state.greekRing = k.rings[0]; state.greekPos = k.pos[0]; $("greek").value = state.greek; }
  state.rotors = parts;
  state.rings = m4 ? k.rings.slice(1) : k.rings;
  state.pos = m4 ? k.pos.slice(1) : k.pos;
  state.plug = k.plug === "-" ? "" : k.plug;
  $("plug").value = state.plug;
  clearTape();
  buildSettings();
  drawPlugboard();
  validate();
  showTab("enigma");
  retype(clean($("cipher").value));
}

// ---------------------------------------------------------------- ciphertext only
let solveJob = null;
$("solveRandom").addEventListener("click", async () => {
  const r = await api("/api/random?long=1");
  $("solveCipher").value = groups(r.cipher);
  $("solveResult").classList.add("hidden");
});
$("runSolve").addEventListener("click", async () => {
  const res = $("solveResult");
  res.classList.add("hidden");
  let start;
  try { start = await api("/api/solve", { cipher: $("solveCipher").value }); } catch (e) {
    res.classList.remove("hidden"); res.replaceChildren(el("p", { class: "hint err" }, e.message)); return;
  }
  solveJob = start.id;
  $("solveRun").classList.remove("hidden");
  $("runSolve").disabled = true;
  $("cancelSolve").classList.remove("hidden");
  const names = { wheels: "Ranking 1,054,560 wheel orders × positions by index of coincidence", rings: "Searching right-hand ring settings", plugboard: "Hill-climbing the plugboard", starting: "Starting" };
  const j = await poll(start.id, (j) => {
    $("solveBar").style.width = (j.total ? 100 * j.done / j.total : 0).toFixed(1) + "%";
    $("solveStatus").textContent = `${names[j.stage] || j.stage} · ${j.done}/${j.total} · ${j.elapsed.toFixed(1)} s`;
  });
  $("runSolve").disabled = false;
  $("cancelSolve").classList.add("hidden");
  solveJob = null;
  res.classList.remove("hidden");
  res.replaceChildren();
  if (j.error) { res.append(el("div", { class: "verdict" }, el("span", { class: "badge warn" }, "failed"), j.error)); return; }
  const r = j.result;
  res.append(el("div", { class: "verdict" }, el("span", { class: "badge" + (r.confident ? "" : " warn") }, r.confident ? "readable decrypt" : "no convincing decrypt"),
    `IoC ${r.ioc.toFixed(4)} · trigram score ${r.score.toFixed(2)} · ${r.elapsed.toFixed(1)} s`));
  res.append(keyBox(r.key));
  res.append(el("div", { class: "plain" }, groups(r.plaintext)));
  if (!r.confident) res.append(el("p", { class: "hint" }, "The best candidate does not read as English. Ciphertext-only attacks need long messages and few plugboard cables; with a crib, use the Bombe."));
  res.append(el("div", { class: "btns" }, el("button", { onclick: () => { $("cipher").value = $("solveCipher").value; loadKey(r.key); } }, "Load this key into the Enigma")));
});
$("cancelSolve").addEventListener("click", () => { if (solveJob) api("/api/jobs/" + solveJob, undefined, "DELETE"); });

// ---------------------------------------------------------------- boot
buildSettings();
buildBoards();
drawPlugboard();
drawTape();
drawMenu(null);
