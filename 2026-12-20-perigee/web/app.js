"use strict";
/* Perigee mission control. All orbital mechanics run in the Python server;
   this file draws the map / sky plot and manages the simulation clock. */

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;
const store = {
  get(k, d) { try { const v = localStorage.getItem("perigee." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("perigee." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const S = {
  catalog: [], bySat: new Map(), positions: new Map(), subsolar: null,
  selected: null, track: null, trackKey: "", trackAt: 0,
  observer: store.get("observer", { lat: 51.5074, lon: -0.1278, alt: 35, name: "London" }),
  simMs: Date.now(), playing: true, speed: 1, lastFrame: performance.now(),
  posInflight: false, posAt: 0, posSimMs: null,
  passes: [], passKey: "", passWindow: null, selPass: null, passInflight: false,
  cities: [], land: null, labels: store.get("labels", true), hover: null,
};

// ---------------------------------------------------------------- helpers
async function api(path, opts) {
  let res;
  try { res = await fetch(path, opts); } catch (e) { throw new Error("server unreachable — is `perigee serve` running?"); }
  let body;
  try { body = await res.json(); } catch { throw new Error(`bad response from server (${res.status})`); }
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}
function toast(msg, err = false) {
  const t = $("toast"); t.textContent = msg; t.className = "toast" + (err ? " err" : ""); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3200);
}
const pad = (n) => String(n).padStart(2, "0");
const fx = (v, d = 1) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "—");
function fmtUTC(ms, withDate = true) {
  const d = new Date(ms);
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return withDate ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${t}` : t;
}
function fmtDur(s) {
  s = Math.round(s); const m = Math.floor(s / 60), r = s % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h${pad(m % 60)}m` : `${m}m${pad(r)}s`;
}
function fmtAge(days) {
  const a = Math.abs(days);
  const txt = a < 1 ? `${(a * 24).toFixed(1)} h` : a < 60 ? `${a.toFixed(1)} d` : a < 730 ? `${(a / 30.44).toFixed(1)} mo` : `${(a / 365.25).toFixed(1)} yr`;
  return days < 0 ? `${txt} before epoch` : `${txt} old`;
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const classColor = (c) => cssVar({ LEO: "--leo", MEO: "--meo", GEO: "--geo" }[c] || "--heo");
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const ageDays = (sat) => (S.simMs / 1000 - sat.epoch_unix) / 86400;
const isStale = (sat) => Math.abs(ageDays(sat)) > 30;
const obsQuery = () => `lat=${S.observer.lat}&lon=${S.observer.lon}&alt=${S.observer.alt}`;

// ---------------------------------------------------------------- clock
function setSim(ms, { quiet = false } = {}) {
  if (!Number.isFinite(ms)) return;
  const min = Date.UTC(1957, 9, 4), max = Date.UTC(2056, 11, 31);   // TLE two-digit year range
  S.simMs = Math.min(max, Math.max(min, ms));
  S.posAt = 0;          // force a refresh
  // a jump makes the highlighted pass irrelevant: move to the current/next one
  if (S.passes.length) { S.selPass = S.passes.find((p) => p.los.t * 1000 >= S.simMs) || S.selPass; renderPasses(); }
  if (!quiet) syncTimeInput();
}
function syncTimeInput() {
  const d = new Date(S.simMs);
  if (document.activeElement !== $("timeInput")) { $("timeInput").value = fmtUTC(S.simMs); $("timeInput").classList.remove("bad"); }
}
function updateClock() {
  const d = new Date(S.simMs);
  if (Math.floor(S.simMs / 1000) !== updateClock.lastSec) { updateClock.lastSec = Math.floor(S.simMs / 1000); syncTimeInput(); }
  $("clockTime").textContent = fmtUTC(S.simMs, false);
  $("clockDate").textContent = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  $("clockRate").textContent = S.playing ? (S.speed === 1 ? "▶ live rate" : `▶ ${S.speed}×`) : "❚❚ paused";
}

// ---------------------------------------------------------------- data
async function loadCatalog(selectKeep = true) {
  const data = await api(`/api/catalog?t=${S.simMs / 1000}`);
  S.catalog = data.satellites;
  S.bySat = new Map(S.catalog.map((s) => [s.satnum, s]));
  if (!selectKeep || !S.bySat.has(S.selected)) {
    if (S.selected !== null) {
      S.selected = null; S.track = null; S.trackKey = ""; S.passes = []; S.selPass = null; S.passKey = "";
      $("passStatus").className = "status"; $("passStatus").textContent = "";
    }
  }
  renderList(); renderPasses(); renderReadout();
}
async function refreshPositions() {
  if (S.posInflight) return;
  S.posInflight = true;
  const at = S.simMs;
  try {
    const d = await api(`/api/positions?t=${at / 1000}&${obsQuery()}`);
    S.positions = new Map(d.satellites.map((p) => [p.satnum, p]));
    S.subsolar = d.subsolar; S.posSimMs = at;
    renderListElevations();
    renderReadout();
  } catch (e) { toast(e.message, true); S.posAt = performance.now() + 3000; }
  finally { S.posInflight = false; }
}
async function refreshTrack(force = false) {
  if (S.selected === null) { S.track = null; return; }
  const sat = S.bySat.get(S.selected);
  const key = `${S.selected}|${sat ? sat.epoch_unix : ""}|${S.observer.lat}|${S.observer.lon}|${$("passMask").value}`;
  if (!force && performance.now() < (S.trackRetryAt || 0)) return;   // back off after a failure
  const stale = !S.track || Math.abs(S.simMs - S.trackAt) > Math.max(60e3, (sat ? sat.period_min : 90) * 60e3 / 40);
  if (!force && key === S.trackKey && !stale) return;
  if (refreshTrack.busy) return;
  refreshTrack.busy = true;
  const at = S.simMs;
  try {
    const d = await api(`/api/track?sat=${S.selected}&t=${at / 1000}&${obsQuery()}&mask=${$("passMask").value}`);
    if (d.satnum !== S.selected) return;
    S.track = d; S.trackKey = key; S.trackAt = at;
    renderReadout();
  } catch (e) {
    toast(e.message, true);
    S.track = null; S.trackKey = key; S.trackAt = at; S.trackRetryAt = performance.now() + 5000;
  } finally { refreshTrack.busy = false; }
}
async function refreshPasses(force = false) {
  if (S.selected === null) { S.passes = []; renderPasses(); return; }
  const days = +$("passDays").value, mask = +$("passMask").value;
  const freq = parseFloat($("passFreq").value);
  const selSat = S.bySat.get(S.selected);
  const key = `${S.selected}|${selSat ? selSat.epoch_unix : ""}|${S.observer.lat}|${S.observer.lon}|${S.observer.alt}|${days}|${mask}|${freq || 0}`;
  const w = S.passWindow;
  const outside = !w || S.simMs < w[0] || S.simMs > w[1] - 3600e3 * 6;
  if (!force && key === S.passKey && !outside) return;
  if (S.passInflight) { if (key !== S.passInflightKey || force) S.passPending = true; return; }   // re-run when done
  S.passInflightKey = key;
  S.passInflight = true;
  const start = S.simMs - 3600e3;                    // include a pass that is in progress
  $("passStatus").className = "status"; $("passStatus").textContent = "Searching…";
  try {
    const d = await api(`/api/passes?sat=${S.selected}&t=${start / 1000}&days=${days}&min_el=${mask}&${obsQuery()}` + (freq > 0 ? `&freq=${freq}` : ""));
    if (d.satnum !== S.selected) return;
    const keepSel = S.selPass && S.passKey === key ? S.selPass.aos.t : null;
    S.passes = d.passes; S.passKey = key; S.passWindow = [start, start + days * 86400e3];
    S.selPass = (keepSel && S.passes.find((p) => p.aos.t === keepSel)) || null;
    if (!S.selPass) S.selPass = S.passes.find((p) => p.los.t * 1000 >= S.simMs) || null;
    const nvis = S.passes.filter((p) => p.visibility === "visible").length;
    $("passStatus").textContent = d.note ? `⚠ ${d.note}` :
      `${S.passes.length} pass${S.passes.length === 1 ? "" : "es"} above ${mask}° in ${days} day${days > 1 ? "s" : ""} · ${nvis} visible to the eye`;
    if (d.note) $("passStatus").className = "status err";
    renderPasses();
  } catch (e) {
    $("passStatus").className = "status err"; $("passStatus").textContent = e.message;
    S.passes = []; S.selPass = null; renderPasses();
    S.passKey = key; S.passWindow = [start, start + days * 86400e3];
  } finally {
    S.passInflight = false;
    if (S.passPending) { S.passPending = false; refreshPasses(true); }
  }
}

// ---------------------------------------------------------------- satellites list
function renderList() {
  const q = $("satSearch").value.trim().toLowerCase();
  const items = S.catalog.filter((s) => !q || s.name.toLowerCase().includes(q) || String(s.satnum).includes(q) || s.satnum_str.toLowerCase().includes(q));
  $("satList").innerHTML = items.map((s) => `
    <li data-sat="${s.satnum}" class="${s.satnum === S.selected ? "sel" : ""}">
      <i class="dot" style="background:${classColor(s.orbit_class)}"></i>
      <div><div class="nm">${esc(s.name)}</div>
        <div class="meta">${s.satnum_str} · ${s.orbit_class} · ${fx(s.period_min, 0)} min${isStale(s) ? " · <span title='element set far from clock'>stale</span>" : ""}</div></div>
      <div class="el" data-el="${s.satnum}">—</div>
    </li>`).join("");
  $("satEmpty").hidden = items.length > 0 || S.catalog.length === 0;
  if (S.catalog.length === 0) { $("satEmpty").hidden = false; $("satEmpty").textContent = "Catalog is empty — paste TLEs in Import."; }
  else $("satEmpty").textContent = "No satellites match.";
  renderListElevations();
}
function renderListElevations() {
  for (const el of document.querySelectorAll("#satList .el")) {
    const p = S.positions.get(+el.dataset.el);
    if (!p) { el.textContent = "—"; el.className = "el"; continue; }
    if (p.error) { el.textContent = "decayed"; el.className = "el err"; el.title = p.error; continue; }
    el.textContent = `${p.el >= 0 ? "+" : ""}${fx(p.el, 0)}°`;
    el.className = "el" + (p.el > 0 ? " up" : "");
    el.title = p.el > 0 ? "above your horizon" : "below your horizon";
  }
}
function select(satnum) {
  if (S.selected === satnum) return;
  S.selected = satnum; S.track = null; S.trackKey = ""; S.trackRetryAt = 0;
  S.passes = []; S.selPass = null; S.passKey = ""; S.passWindow = null;
  $("passStatus").className = "status"; $("passStatus").textContent = ""; renderPasses();
  store.set("selected", satnum);
  for (const li of document.querySelectorAll("#satList li")) li.classList.toggle("sel", +li.dataset.sat === satnum);
  // keep the selected row visible inside its own scroll box only; never scroll the page
  const li = document.querySelector(`#satList li[data-sat="${satnum}"]`), box = $("tab-sats");
  if (li && box.scrollHeight > box.clientHeight) {
    const top = li.offsetTop - box.offsetTop, bottom = top + li.offsetHeight;
    if (top < box.scrollTop) box.scrollTop = top - 8;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
  }
  renderReadout(); refreshTrack(true); refreshPasses(true); renderConj();
}

// ---------------------------------------------------------------- readout
function cell(k, v, unit = "") { return `<div class="cell"><div class="k">${k}</div><div class="v">${v}${unit ? ` <small>${unit}</small>` : ""}</div></div>`; }
function renderReadout() {
  const sat = S.bySat.get(S.selected);
  if (!sat) {
    $("roName").textContent = S.catalog.length ? "No satellite selected" : "Catalog is empty";
    $("roSub").textContent = S.catalog.length ? "Pick one from the list or click it on the map." : "Paste element sets in the Import tab.";
    $("roBadges").innerHTML = ""; $("roGrid").innerHTML = ""; return;
  }
  const p = S.positions.get(sat.satnum);
  $("roName").textContent = sat.name;
  $("roSub").textContent = `NORAD ${sat.satnum_str} · ${sat.intldesg || "no intl. designator"} · ${sat.deep_space ? "SDP4 deep-space" : "SGP4 near-earth"} · epoch ${sat.epoch_utc} UTC`;
  const age = ageDays(sat);
  const badges = [`<span class="badge">${sat.orbit_class}</span>`,
    `<span class="badge ${isStale(sat) ? "warn" : ""}" title="Time between the clock and the element-set epoch. SGP4 accuracy degrades by roughly 1-3 km/day for LEO.">TLE ${fmtAge(age)}</span>`];
  if (p && !p.error) {
    badges.push(`<span class="badge ${p.illumination === "sunlit" ? "sunlit" : "umbra"}">${p.illumination === "sunlit" ? "☀ sunlit" : p.illumination === "penumbra" ? "◑ penumbra" : "● in Earth's shadow"}</span>`);
    if (p.el > 0) badges.push(`<span class="badge up">▲ above horizon</span>`);
  }
  $("roBadges").innerHTML = badges.join("");
  if (!p) { $("roGrid").innerHTML = ""; return; }
  if (p.error) {
    $("roGrid").innerHTML = `<div class="cell" style="grid-column:1/-1"><div class="k">Propagation stopped</div><div class="v" style="font-size:13px;color:var(--bad)">${esc(p.error)}</div></div>` +
      cell("Period", fx(sat.period_min, 1), "min") + cell("Perigee", fx(sat.perigee_km, 0), "km") + cell("Apogee", fx(sat.apogee_km, 0), "km");
    return;
  }
  const lat = `${fx(Math.abs(p.lat), 3)}° ${p.lat >= 0 ? "N" : "S"}`, lon = `${fx(Math.abs(p.lon), 3)}° ${p.lon >= 0 ? "E" : "W"}`;
  let html = cell("Latitude", lat) + cell("Longitude", lon) + cell("Altitude", fx(p.alt_km, 1), "km") +
    cell("Speed", fx(p.speed_km_s, 3), "km/s") + cell("Azimuth", fx(p.az, 1), "°") +
    cell("Elevation", `<span style="color:${p.el > 0 ? "var(--good)" : "inherit"}">${fx(p.el, 1)}</span>`, "°") +
    cell("Range", fx(p.range_km, 0), "km") + cell("Range rate", fx(p.range_rate_km_s, 3), "km/s") +
    cell("Period", fx(sat.period_min, 1), "min") + cell("Incl.", fx(sat.inclination, 2), "°") +
    cell("Perigee", fx(sat.perigee_km, 0), "km") + cell("Apogee", fx(sat.apogee_km, 0), "km");
  const freq = parseFloat($("passFreq").value);
  if (freq > 0) html += cell("Doppler", ((-p.range_rate_km_s / 299792.458) * freq * 1e6 / 1000).toFixed(2), "kHz");
  if (S.track && S.track.footprint_deg) html += cell("Footprint", (S.track.footprint_deg * 111.2).toFixed(0), "km rad.");
  $("roGrid").innerHTML = html;
}

// ---------------------------------------------------------------- map
const map = $("map"), mctx = map.getContext("2d");
let base = null, nightCanvas = document.createElement("canvas"), nightKey = "";
nightCanvas.width = 360; nightCanvas.height = 180;
function mapSize() {
  const r = map.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(320, Math.round(r.width * dpr)), h = Math.round(w / 2);
  if (map.width !== w || map.height !== h) { map.width = w; map.height = h; base = null; }
  return { w, h, dpr };
}
const px = (lon, w) => ((lon + 180) / 360) * w;
const py = (lat, h) => ((90 - lat) / 180) * h;
function drawBase(w, h) {
  base = document.createElement("canvas"); base.width = w; base.height = h;
  const c = base.getContext("2d");
  c.fillStyle = cssVar("--ocean"); c.fillRect(0, 0, w, h);
  c.strokeStyle = cssVar("--grat"); c.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) { c.beginPath(); c.moveTo(px(lon, w), 0); c.lineTo(px(lon, w), h); c.stroke(); }
  for (let lat = -60; lat <= 60; lat += 30) { c.beginPath(); c.moveTo(0, py(lat, h)); c.lineTo(w, py(lat, h)); c.stroke(); }
  if (S.land) {
    c.fillStyle = cssVar("--land"); c.strokeStyle = cssVar("--landedge"); c.lineWidth = Math.max(0.6, w / 2400);
    c.beginPath();
    for (const ring of S.land) {
      ring.forEach(([lo, la], i) => (i ? c.lineTo(px(lo, w), py(la, h)) : c.moveTo(px(lo, w), py(la, h))));
      c.closePath();
    }
    c.fill("evenodd"); c.stroke();
  }
  c.fillStyle = cssVar("--muted"); c.font = `${Math.round(w / 110)}px ui-monospace, monospace`; c.globalAlpha = 0.55;
  for (let lat = -60; lat <= 60; lat += 30) c.fillText(`${lat}°`, 4, py(lat, h) - 3);
  c.globalAlpha = 1;
}
function drawNight(w, h) {
  if (!S.subsolar) return;
  const [slat, slon] = S.subsolar;
  const key = `${slat.toFixed(2)}|${slon.toFixed(2)}|${document.documentElement.dataset.theme || ""}`;
  if (key !== nightKey) {
    nightKey = key;
    const nc = nightCanvas.getContext("2d"), img = nc.createImageData(360, 180);
    const [r, g, b] = cssVar("--night").split(",").map(Number);
    const sd = Math.sin(slat * DEG), cd = Math.cos(slat * DEG);
    for (let y = 0; y < 180; y++) {
      const lat = (89.5 - y) * DEG, sl = Math.sin(lat), cl = Math.cos(lat);
      for (let x = 0; x < 360; x++) {
        const lon = x - 179.5, sinh = sl * sd + cl * cd * Math.cos((lon - slon) * DEG);
        const elev = Math.asin(Math.max(-1, Math.min(1, sinh))) / DEG;
        // day 0 → civil/nautical/astronomical twilight ramps → full night at -18°
        const a = elev > 0.8 ? 0 : elev > -18 ? 0.18 + (0.8 - elev) / 18.8 * 0.42 : 0.62;
        const i = (y * 360 + x) * 4;
        img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = Math.round(a * 255);
      }
    }
    nc.putImageData(img, 0, 0);
  }
  mctx.imageSmoothingEnabled = true; mctx.drawImage(nightCanvas, 0, 0, w, h);
  // the Sun
  const sx = px(slon, w), sy = py(slat, h), rr = w / 120;
  const grad = mctx.createRadialGradient(sx, sy, 0, sx, sy, rr * 2.4);
  grad.addColorStop(0, "rgba(253,224,71,.95)"); grad.addColorStop(0.4, "rgba(251,191,36,.55)"); grad.addColorStop(1, "rgba(251,191,36,0)");
  mctx.fillStyle = grad; mctx.beginPath(); mctx.arc(sx, sy, rr * 2.4, 0, 2 * Math.PI); mctx.fill();
}
function polyline(pts, w, h, wrapAware = true) {
  // pts: [[lat, lon], ...]; break the path where it jumps across the antimeridian
  mctx.beginPath();
  let prev = null;
  for (const [la, lo] of pts) {
    const x = px(lo, w), y = py(la, h);
    if (prev === null || (wrapAware && Math.abs(lo - prev) > 180)) mctx.moveTo(x, y); else mctx.lineTo(x, y);
    prev = lo;
  }
  mctx.stroke();
}
function drawTrack(w, h) {
  const tr = S.track;
  if (!tr || tr.satnum !== S.selected) return;
  const sat = S.bySat.get(S.selected);
  const col = classColor(sat ? sat.orbit_class : "LEO");
  const nowS = S.simMs / 1000;
  const past = tr.track.filter((p) => p[0] <= nowS).map((p) => [p[1], p[2]]);
  const fut = tr.track.filter((p) => p[0] >= nowS).map((p) => [p[1], p[2]]);
  const pos = S.positions.get(S.selected);
  if (pos && !pos.error) { past.push([pos.lat, pos.lon]); fut.unshift([pos.lat, pos.lon]); }
  mctx.lineWidth = Math.max(1.2, w / 900); mctx.strokeStyle = col;
  mctx.globalAlpha = 0.35; mctx.setLineDash([]); polyline(past, w, h);
  mctx.globalAlpha = 0.95; mctx.setLineDash([w / 160, w / 260]); polyline(fut, w, h);
  mctx.setLineDash([]); mctx.globalAlpha = 1;
  if (tr.footprint && tr.footprint.length && pos && !pos.error) {
    mctx.strokeStyle = col; mctx.lineWidth = Math.max(1, w / 1400); mctx.globalAlpha = 0.85;
    polyline(tr.footprint, w, h);
    const wraps = tr.footprint.some((p, i) => i && Math.abs(p[1] - tr.footprint[i - 1][1]) > 180);
    if (!wraps) {
      mctx.fillStyle = col; mctx.globalAlpha = 0.08; mctx.beginPath();
      tr.footprint.forEach(([la, lo], i) => (i ? mctx.lineTo(px(lo, w), py(la, h)) : mctx.moveTo(px(lo, w), py(la, h))));
      mctx.fill();
    }
    mctx.globalAlpha = 1;
  }
}
function drawObserver(w, h) {
  const x = px(S.observer.lon, w), y = py(S.observer.lat, h), r = Math.max(5, w / 200);
  mctx.strokeStyle = cssVar("--good"); mctx.lineWidth = Math.max(1.5, w / 900);
  mctx.beginPath(); mctx.arc(x, y, r, 0, 2 * Math.PI); mctx.stroke();
  mctx.beginPath(); mctx.moveTo(x - r * 1.8, y); mctx.lineTo(x - r * 0.5, y); mctx.moveTo(x + r * 0.5, y); mctx.lineTo(x + r * 1.8, y);
  mctx.moveTo(x, y - r * 1.8); mctx.lineTo(x, y - r * 0.5); mctx.moveTo(x, y + r * 0.5); mctx.lineTo(x, y + r * 1.8); mctx.stroke();
}
function drawSats(w, h) {
  const r = Math.max(3, w / 380), fs = Math.round(Math.max(10, w / 120));
  mctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
  const sel = [], placed = [];
  const sp = S.positions.get(S.selected);
  if (sp && !sp.error) placed.push([px(sp.lon, w) - 4, py(sp.lat, h) - r * 2.5 - fs * 1.3, px(sp.lon, w) + w / 6, py(sp.lat, h) + r * 2]);
  const cs = S.conjSel;
  if (cs && S.conjFor === S.selected && Math.abs(S.simMs / 1000 - cs.tca_unix) < 600) {
    const a = S.positions.get(S.selected), b = S.positions.get(cs.secondary_satnum);
    if (a && b && !a.error && !b.error) {
      const ax = px(a.lon, w), ay = py(a.lat, h), bx = px(b.lon, w), by = py(b.lat, h);
      mctx.strokeStyle = cssVar("--bad"); mctx.lineWidth = 2; mctx.setLineDash([4, 3]);
      if (Math.abs(a.lon - b.lon) < 180) { mctx.beginPath(); mctx.moveTo(ax, ay); mctx.lineTo(bx, by); mctx.stroke(); }
      mctx.setLineDash([]); mctx.beginPath(); mctx.arc(bx, by, r * 3, 0, 2 * Math.PI); mctx.stroke();
      const lbl = `${cs.secondary} · ${fx(cs.miss_km, cs.miss_km < 10 ? 2 : 0)} km at TCA`;
      mctx.font = `600 ${fs}px Inter, system-ui, sans-serif`; mctx.fillStyle = cssVar("--bad");
      const tw = mctx.measureText(lbl).width;
      mctx.fillText(lbl, Math.min(Math.max(4, bx - tw / 2), w - tw - 4), by + r * 3 + fs * 1.2);
      placed.push([bx - tw / 2 - 2, by + r * 3, bx + tw / 2 + 2, by + r * 3 + fs * 1.5]);
    }
  }
  for (const sat of S.catalog) {
    const p = S.positions.get(sat.satnum);
    if (!p || p.error) continue;
    const x = px(p.lon, w), y = py(p.lat, h), col = classColor(sat.orbit_class);
    if (sat.satnum === S.selected) { sel.push([sat, p, x, y, col]); continue; }
    mctx.globalAlpha = isStale(sat) ? 0.75 : 1;
    if (isStale(sat)) { mctx.strokeStyle = col; mctx.lineWidth = 1.5; mctx.beginPath(); mctx.arc(x, y, r, 0, 2 * Math.PI); mctx.stroke(); }
    else { mctx.fillStyle = col; mctx.beginPath(); mctx.arc(x, y, r, 0, 2 * Math.PI); mctx.fill(); }
    if (S.labels) {
      // greedy label placement: try right, left, above, below; skip if all collide
      const tw = mctx.measureText(sat.name).width;
      const opts = [[x + r + 3, y + fs * 0.35], [x - r - 3 - tw, y + fs * 0.35], [x - tw / 2, y - r - 3], [x - tw / 2, y + r + fs]];
      const spot = opts.find(([lx, ly]) => lx >= 0 && lx + tw <= w && !placed.some((b) => lx < b[2] && lx + tw > b[0] && ly - fs < b[3] && ly > b[1]));
      if (spot) {
        placed.push([spot[0] - 2, spot[1] - fs - 1, spot[0] + tw + 2, spot[1] + 3]);
        mctx.fillStyle = cssVar("--text"); mctx.globalAlpha = 0.7; mctx.fillText(sat.name, spot[0], spot[1]);
      }
    }
    mctx.globalAlpha = 1;
  }
  for (const [sat, p, x, y, col] of sel) {
    const pulse = 1 + 0.25 * Math.sin(performance.now() / 300);
    mctx.fillStyle = col; mctx.globalAlpha = 0.18; mctx.beginPath(); mctx.arc(x, y, r * 4 * pulse, 0, 2 * Math.PI); mctx.fill();
    mctx.globalAlpha = 1; mctx.strokeStyle = "#fff"; mctx.lineWidth = 2; mctx.beginPath(); mctx.arc(x, y, r * 1.7, 0, 2 * Math.PI); mctx.fill(); mctx.stroke();
    mctx.font = `700 ${Math.round(fs * 1.15)}px Inter, system-ui, sans-serif`;
    const label = sat.name, tw = mctx.measureText(label).width, lx = Math.min(x + r * 3, w - tw - 8), ly = y - r * 2.5;
    mctx.fillStyle = cssVar("--panel"); mctx.globalAlpha = 0.85; mctx.fillRect(lx - 4, ly - fs, tw + 8, fs * 1.4);
    mctx.globalAlpha = 1; mctx.fillStyle = cssVar("--text"); mctx.fillText(label, lx, ly);
  }
}
function render() {
  const { w, h } = mapSize();
  if (!base) drawBase(w, h);
  mctx.drawImage(base, 0, 0);
  drawNight(w, h);
  drawTrack(w, h);
  drawObserver(w, h);
  drawSats(w, h);
}
function satAt(ev) {
  const rect = map.getBoundingClientRect(), sx = map.width / rect.width;
  const mx = (ev.clientX - rect.left) * sx, my = (ev.clientY - rect.top) * sx;
  let best = null, bd = (14 * sx) ** 2;
  for (const sat of S.catalog) {
    const p = S.positions.get(sat.satnum);
    if (!p || p.error) continue;
    const d = (px(p.lon, map.width) - mx) ** 2 + (py(p.lat, map.height) - my) ** 2;
    if (d < bd) { bd = d; best = sat; }
  }
  return { sat: best, lat: 90 - (my / map.height) * 180, lon: (mx / map.width) * 360 - 180 };
}
map.addEventListener("click", (ev) => {
  const hit = satAt(ev);
  if (hit.sat) { select(hit.sat.satnum); return; }
  setObserver({ lat: +hit.lat.toFixed(4), lon: +hit.lon.toFixed(4), alt: 0, name: "" });
  toast(`Observer moved to ${Math.abs(hit.lat).toFixed(2)}°${hit.lat >= 0 ? "N" : "S"}, ${Math.abs(hit.lon).toFixed(2)}°${hit.lon >= 0 ? "E" : "W"}`);
});
map.addEventListener("mousemove", (ev) => {
  const hit = satAt(ev), tip = $("tooltip");
  if (!hit.sat) { tip.hidden = true; map.style.cursor = "crosshair"; return; }
  const p = S.positions.get(hit.sat.satnum), rect = map.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(hit.sat.name)}</b> · ${fx(p.alt_km, 0)} km · el ${fx(p.el)}°`;
  tip.style.left = `${Math.min(ev.clientX - rect.left + 14, rect.width - 200)}px`; tip.style.top = `${ev.clientY - rect.top + 12}px`;
  tip.hidden = false; map.style.cursor = "pointer";
});
map.addEventListener("mouseleave", () => ($("tooltip").hidden = true));

// ---------------------------------------------------------------- passes + sky plot
function renderPasses() {
  const visOnly = $("visOnly").checked;
  const list = S.passes.filter((p) => !visOnly || p.visibility === "visible");
  const nowS = S.simMs / 1000;
  $("passBody").innerHTML = list.length ? list.map((p) => {
    const i = S.passes.indexOf(p);
    const cls = [p === S.selPass ? "sel" : "", p.aos.t <= nowS && nowS <= p.los.t ? "now" : ""].join(" ");
    return `<tr data-i="${i}" class="${cls}"><td>${p.aos.utc.slice(5, 16)}${p.starts_in_progress ? "*" : ""}</td><td>${fx(p.max_el, 0)}°</td><td>${fmtDur(p.duration_s)}</td><td><span class="vis ${p.visibility}">${p.visibility}</span></td></tr>`;
  }).join("") : `<tr><td colspan="4" class="empty">${S.selected === null ? "Select a satellite first." : visOnly ? "No naked-eye passes in this window." : "No passes in this window."}</td></tr>`;
  drawSky();
}
const sky = $("sky"), sctx = sky.getContext("2d");
function skySize() {
  const r = sky.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const s = Math.max(200, Math.round((r.width || 300) * dpr));
  if (sky.width !== s) { sky.width = s; sky.height = s; }
  return s;
}
function skyXY(az, el, cx, cy, R) { const r = ((90 - Math.max(0, el)) / 90) * R; return [cx + r * Math.sin(az * DEG), cy - r * Math.cos(az * DEG)]; }
function drawSky() {
  const s = skySize(), cx = s / 2, cy = s / 2, R = s / 2 - s * 0.08;
  sctx.clearRect(0, 0, s, s);
  sctx.fillStyle = cssVar("--ocean"); sctx.beginPath(); sctx.arc(cx, cy, R, 0, 2 * Math.PI); sctx.fill();
  sctx.strokeStyle = cssVar("--line"); sctx.lineWidth = 1;
  for (const el of [0, 30, 60]) { sctx.beginPath(); sctx.arc(cx, cy, ((90 - el) / 90) * R, 0, 2 * Math.PI); sctx.stroke(); }
  for (let a = 0; a < 360; a += 45) { const [x, y] = skyXY(a, 0, cx, cy, R); sctx.beginPath(); sctx.moveTo(cx, cy); sctx.lineTo(x, y); sctx.stroke(); }
  sctx.fillStyle = cssVar("--muted"); sctx.font = `600 ${Math.round(s / 24)}px Inter, system-ui, sans-serif`; sctx.textAlign = "center"; sctx.textBaseline = "middle";
  [["N", 0], ["E", 90], ["S", 180], ["W", 270]].forEach(([t, a]) => { const [x, y] = skyXY(a, -12, cx, cy, R * 1.0); const k = (R + s * 0.045) / R; sctx.fillText(t, cx + (x - cx) * k, cy + (y - cy) * k); });
  sctx.font = `${Math.round(s / 32)}px ui-monospace, monospace`;
  sctx.fillText("30°", cx + 4, cy - ((60) / 90) * R + s * 0.02); sctx.fillText("60°", cx + 4, cy - (30 / 90) * R + s * 0.02);
  const p = S.selPass;
  if (!p) { $("skyInfo").textContent = S.passes.length ? "Select a pass to see its path across your sky." : "No pass selected."; $("doppler").hidden = true; return; }
  // visibility is decided server-side; colours encode it per sample
  const colVis = cssVar("--accent2"), colDay = cssVar("--accent"), colDark = cssVar("--muted");
  sctx.lineWidth = Math.max(2.5, s / 90); sctx.lineCap = "round";
  for (let i = 1; i < p.track.length; i++) {
    const a = p.track[i - 1], b = p.track[i];
    const inVis = a.visible && b.visible;
    sctx.strokeStyle = inVis ? colVis : !b.sunlit ? colDark : colDay;
    const [x1, y1] = skyXY(a.az, a.el, cx, cy, R), [x2, y2] = skyXY(b.az, b.el, cx, cy, R);
    sctx.beginPath(); sctx.moveTo(x1, y1); sctx.lineTo(x2, y2); sctx.stroke();
  }
  const mark = (ev, txt) => { const [x, y] = skyXY(ev.az, ev.el, cx, cy, R); sctx.fillStyle = cssVar("--text"); sctx.beginPath(); sctx.arc(x, y, s / 70, 0, 2 * Math.PI); sctx.fill(); sctx.fillText(txt, x, y - s / 26); };
  const longPass = p.duration_s > 6 * 3600;
  if (!p.starts_in_progress && !longPass) mark(p.aos, "rise");
  if (!p.ends_truncated && !longPass) mark(p.los, "set");
  const [tx, ty] = skyXY(p.tca.az, p.tca.el, cx, cy, R); sctx.fillStyle = cssVar("--good"); sctx.beginPath(); sctx.arc(tx, ty, s / 60, 0, 2 * Math.PI); sctx.fill();
  const nowS = S.simMs / 1000, cur = S.positions.get(S.selected);
  if (cur && !cur.error && nowS >= p.aos.t && nowS <= p.los.t && cur.el > -1) {
    const [x, y] = skyXY(cur.az, cur.el, cx, cy, R);
    sctx.strokeStyle = "#fff"; sctx.lineWidth = 2; sctx.fillStyle = cssVar("--bad");
    sctx.beginPath(); sctx.arc(x, y, s / 45, 0, 2 * Math.PI); sctx.fill(); sctx.stroke();
  }
  const multiDay = p.los.utc.slice(0, 10) !== p.aos.utc.slice(0, 10);
  const stamp = (ev) => (multiDay ? ev.utc.slice(5, 16) : ev.utc.slice(11, 19));
  const wins = p.visible_windows || [];
  const visTxt = p.visibility === "visible"
    ? `naked-eye visible ${wins.slice(0, 3).map((w) => `${stamp(w.from)}–${stamp(w.to)}`).join(", ")}${wins.length > 3 ? ` (+${wins.length - 3} more)` : ""}`
    : p.visibility === "eclipsed" ? "in Earth's shadow (not visible)" : "daylight pass (radio only)";
  const start = p.starts_in_progress ? `already up at window start (az ${fx(p.aos.az, 0)}°)` : `rises at az ${fx(p.aos.az, 0)}°`;
  const end = p.ends_truncated ? `still up at window end (az ${fx(p.los.az, 0)}°)` : `sets at az ${fx(p.los.az, 0)}°`;
  $("skyInfo").innerHTML = `<b>${p.aos.utc.slice(0, 16)}</b> · ${start} → peaks at el ${fx(p.max_el)}° (az ${fx(p.tca.az, 0)}°) → ${end}<br>${visTxt} · closest ${fx(p.tca.range_km, 0)} km`;
  drawDoppler(p);
}
function drawDoppler(p) {
  const c = $("doppler");
  if (!p.track.length || p.track[0].doppler_hz === undefined) { c.hidden = true; return; }
  c.hidden = false;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(c.getBoundingClientRect().width * dpr) || 320, H = Math.round(110 * dpr);
  c.width = W; c.height = H;
  const x = c.getContext("2d"), ys = p.track.map((t) => t.doppler_hz), m = Math.max(...ys.map(Math.abs)) || 1;
  const t0 = p.track[0].t, t1 = p.track[p.track.length - 1].t, padL = 46 * dpr, padB = 16 * dpr;
  x.clearRect(0, 0, W, H);
  x.strokeStyle = cssVar("--line"); x.beginPath(); x.moveTo(padL, (H - padB) / 2); x.lineTo(W, (H - padB) / 2); x.stroke();
  x.fillStyle = cssVar("--muted"); x.font = `${10 * dpr}px ui-monospace, monospace`; x.textAlign = "right";
  x.fillText(`+${(m / 1000).toFixed(1)}k`, padL - 4, 10 * dpr); x.fillText(`−${(m / 1000).toFixed(1)}k`, padL - 4, H - padB); x.fillText("0 Hz", padL - 4, (H - padB) / 2 + 3 * dpr);
  x.textAlign = "right"; x.fillText(`Doppler at ${$("passFreq").value} MHz`, W - 4 * dpr, 10 * dpr);
  x.strokeStyle = cssVar("--accent"); x.lineWidth = 2 * dpr; x.beginPath();
  p.track.forEach((t, i) => { const X = padL + ((t.t - t0) / (t1 - t0 || 1)) * (W - padL - 4), Y = (H - padB) / 2 - (t.doppler_hz / m) * ((H - padB) / 2 - 4 * dpr); i ? x.lineTo(X, Y) : x.moveTo(X, Y); });
  x.stroke();
}
$("passBody").addEventListener("click", (ev) => {
  const tr = ev.target.closest("tr[data-i]"); if (!tr) return;
  S.selPass = S.passes[+tr.dataset.i]; renderPasses();
});
$("passBody").addEventListener("dblclick", (ev) => {
  const tr = ev.target.closest("tr[data-i]"); if (!tr) return;
  const p = S.passes[+tr.dataset.i];
  if (p.starts_in_progress) { setSim(p.tca.t * 1000); toast("Pass was already in progress: clock moved to its peak"); }
  else { setSim(p.aos.t * 1000 - 60e3); toast("Clock moved to 1 minute before rise"); }
});
["passDays", "passMask"].forEach((id) => $(id).addEventListener("change", () => { refreshPasses(true); refreshTrack(true); }));
$("passFreq").addEventListener("change", () => {
  const v = $("passFreq").value;
  if (v !== "" && !(parseFloat(v) > 0)) { toast("Downlink frequency must be a positive number of MHz", true); $("passFreq").value = ""; }
  refreshPasses(true); renderReadout();
});
$("visOnly").addEventListener("change", renderPasses);

// ---------------------------------------------------------------- conjunction screening
S.conj = []; S.conjSel = null; S.conjFor = null;
async function runScreen() {
  const sat = S.bySat.get(S.selected);
  if (!sat) { $("conjStatus").className = "status err"; $("conjStatus").textContent = "Select a satellite first."; return; }
  const days = +$("conjDays").value, thr = +$("conjThr").value;
  $("conjBtn").disabled = true; $("conjStatus").className = "status"; $("conjStatus").textContent = `Screening ${sat.name}…`;
  try {
    const d = await api(`/api/conjunctions?sat=${sat.satnum}&t=${S.simMs / 1000}&days=${days}&threshold=${thr}`);
    if (d.satnum !== S.selected) return;
    S.conj = d.conjunctions; S.conjSel = null; S.conjFor = d.satnum;
    const count = (k) => d.report.filter((r) => r.status === k).length;
    const errs = d.report.filter((r) => r.status === "error");
    let msg = `${d.conjunctions.length} approach${d.conjunctions.length === 1 ? "" : "es"} under ${thr} km in ${days} d · ${count("screened")} screened, ${count("filtered")} filtered by orbit shell`;
    if (count("stale")) msg += `, ${count("stale")} stale TLE${count("stale") > 1 ? "s" : ""} skipped`;
    if (errs.length) msg += ` · ${errs.length} stopped (decayed)`;
    if (d.primary_age_days > 30) msg = `⚠ ${sat.name}'s TLE is ${fmtAge(d.primary_age_days).replace(" old", "")} from this window: results are not meaningful. ` + msg;
    $("conjStatus").className = "status" + (d.primary_age_days > 30 ? " err" : "");
    $("conjStatus").textContent = msg;
  } catch (e) { S.conj = []; $("conjStatus").className = "status err"; $("conjStatus").textContent = e.message; }
  finally { $("conjBtn").disabled = false; renderConj(); }
}
function renderConj() {
  if (S.conjFor !== null && S.conjFor !== S.selected) { S.conj = []; S.conjSel = null; S.conjFor = null; $("conjStatus").textContent = ""; }
  $("conjBody").innerHTML = S.conj.length ? S.conj.map((c, i) => `<tr data-i="${i}" class="${c === S.conjSel ? "sel" : ""}">
      <td>${c.tca_utc.slice(5, 19)}</td><td class="obj" title="${esc(c.secondary)}">${esc(c.secondary)}</td><td>${fx(c.miss_km, c.miss_km < 10 ? 2 : 0)} km</td><td>${fx(c.rel_speed_km_s, 1)}</td></tr>`).join("")
    : `<tr><td colspan="4" class="empty">${S.conjFor === null ? "Run a screen to list close approaches." : "No close approaches in this window."}</td></tr>`;
  const c = S.conjSel;
  $("conjDetail").textContent = c ? `${c.secondary} at ${c.tca_utc} UTC\nmiss ${fx(c.miss_km, 3)} km at ${fx(c.rel_speed_km_s, 3)} km/s, primary altitude ${fx(c.primary_alt_km, 0)} km\nradial ${fx(c.radial_km, 3)} · in-track ${fx(c.in_track_km, 3)} · cross-track ${fx(c.cross_track_km, 3)} km` : "";
}
$("conjBtn").addEventListener("click", runScreen);
$("conjBody").addEventListener("click", (ev) => {
  const tr = ev.target.closest("tr[data-i]"); if (!tr) return;
  S.conjSel = S.conj[+tr.dataset.i];
  if (S.playing) togglePlay();
  setSim(S.conjSel.tca_unix * 1000);
  renderConj(); toast(`Clock set to the closest approach with ${S.conjSel.secondary}`);
});

// ---------------------------------------------------------------- observer
function setObserver(o) {
  const lat = Number(o.lat), lon = Number(o.lon), alt = Number(o.alt || 0);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error("latitude must be between −90 and 90");
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new Error("longitude must be between −180 and 180");
  if (!Number.isFinite(alt) || alt < -500 || alt > 100000) throw new Error("altitude must be between −500 and 100000 m");
  S.observer = { lat, lon, alt, name: o.name || "" };
  store.set("observer", S.observer);
  fillObserverForm();
  S.posAt = 0; refreshTrack(true); refreshPasses(true);
}
function fillObserverForm() {
  $("obsLat").value = S.observer.lat; $("obsLon").value = S.observer.lon; $("obsAlt").value = S.observer.alt;
  $("cityInput").value = S.observer.name || "";
}
$("obsApply").addEventListener("click", () => {
  try {
    if ($("obsLat").value === "" || $("obsLon").value === "") throw new Error("enter both a latitude and a longitude");
    setObserver({ lat: $("obsLat").value, lon: $("obsLon").value, alt: $("obsAlt").value || 0, name: "" });
    $("obsMsg").className = "status ok"; $("obsMsg").textContent = "Observer updated.";
  } catch (e) { $("obsMsg").className = "status err"; $("obsMsg").textContent = e.message; }
});
$("cityInput").addEventListener("change", () => {
  const name = $("cityInput").value.trim().toLowerCase();
  const c = S.cities.find((c) => c.name.toLowerCase() === name);
  if (!c) { $("obsMsg").className = "status err"; $("obsMsg").textContent = name ? "Unknown city — pick one from the list or enter coordinates." : ""; return; }
  setObserver({ lat: c.lat, lon: c.lon, alt: 0, name: c.name });
  $("obsMsg").className = "status ok"; $("obsMsg").textContent = `Observer set to ${c.name}.`;
});

// ---------------------------------------------------------------- import
$("importBtn").addEventListener("click", async () => {
  const text = $("tleText").value;
  const msg = $("importMsg");
  if (!text.trim()) { msg.className = "status err"; msg.textContent = "Paste at least one element set first."; return; }
  $("importBtn").disabled = true;
  try {
    const r = await api("/api/catalog", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, replace: $("replaceChk").checked, ignore_checksum: $("noCkChk").checked }) });
    const lines = [`${r.added} added, ${r.updated} updated${r.kept_newer ? `, ${r.kept_newer} skipped (catalog already has a newer set)` : ""}.`];
    if (r.errors.length) lines.push(`${r.errors.length} problem${r.errors.length > 1 ? "s" : ""}:`, ...r.errors.map((e) => "• " + e));
    msg.className = "status " + (r.errors.length && !(r.added + r.updated) ? "err" : "ok"); msg.textContent = lines.join("\n");
    await loadCatalog(true);
    if (r.added + r.updated > 0) { S.posAt = 0; maybeStaleBanner(); refreshTrack(true); refreshPasses(true); }
  } catch (e) { msg.className = "status err"; msg.textContent = e.message; }
  finally { $("importBtn").disabled = false; }
});

// ---------------------------------------------------------------- ui wiring
for (const b of document.querySelectorAll(".tabs button")) {
  b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + b.dataset.tab));
    if (b.dataset.tab === "passes") { refreshPasses(); setTimeout(drawSky, 0); }
  });
}
$("satList").addEventListener("click", (ev) => { const li = ev.target.closest("li[data-sat]"); if (li) select(+li.dataset.sat); });
$("satSearch").addEventListener("input", renderList);
document.querySelectorAll(".timectl [data-step]").forEach((b) => b.addEventListener("click", () => setSim(S.simMs + +b.dataset.step * 1000)));
$("playBtn").addEventListener("click", togglePlay);
function togglePlay() { S.playing = !S.playing; $("playBtn").textContent = S.playing ? "❚❚" : "▶"; updateClock(); }
$("speedSel").addEventListener("change", () => { S.speed = +$("speedSel").value; updateClock(); });
$("nowBtn").addEventListener("click", () => { setSim(Date.now()); maybeStaleBanner(); });
$("epochBtn").addEventListener("click", () => {
  const s = S.bySat.get(S.selected);
  if (!s) { toast("Select a satellite first", true); return; }
  setSim(s.epoch_unix * 1000); toast(`Clock set to ${s.name}'s epoch`);
});
function parseUTC(text) {
  const m = text.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(?:Z|UTC)?$/i);
  if (!m) return NaN;
  const [y, mo, d, h = 0, mi = 0, se = 0] = m.slice(1).map((v) => (v === undefined ? undefined : +v));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return NaN;
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  return new Date(ms).getUTCDate() === d ? ms : NaN;    // rejects 2006-02-30
}
$("timeInput").addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") { ev.target.blur(); syncTimeInput(); }
  if (ev.key !== "Enter") return;
  const ms = parseUTC($("timeInput").value);
  if (!Number.isFinite(ms)) { $("timeInput").classList.add("bad"); toast("Use UTC like 2006-06-26 03:15:00", true); return; }
  $("timeInput").classList.remove("bad"); $("timeInput").blur(); setSim(ms);
});
$("timeInput").addEventListener("blur", () => setTimeout(syncTimeInput, 0));
$("labelsChk").checked = S.labels;
$("labelsChk").addEventListener("change", () => { S.labels = $("labelsChk").checked; store.set("labels", S.labels); });
$("themeBtn").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = cur; store.set("theme", cur); base = null; themeIcon(); renderList(); renderPasses();
});
document.addEventListener("keydown", (ev) => {
  if (ev.target.closest("input, textarea, select")) return;
  if (ev.code === "Space") { ev.preventDefault(); togglePlay(); }
  if (ev.key === "ArrowRight") setSim(S.simMs + (ev.shiftKey ? 3600e3 : 60e3));
  if (ev.key === "ArrowLeft") setSim(S.simMs - (ev.shiftKey ? 3600e3 : 60e3));
});
window.addEventListener("resize", () => { base = null; drawSky(); });

function maybeStaleBanner() {
  const b = $("banner");
  if (!S.catalog.length) { b.hidden = true; return; }
  const ages = S.catalog.map((s) => Math.abs(ageDays(s))).sort((a, c) => a - c);
  const med = ages[Math.floor(ages.length / 2)];
  if (med > 30) {
    b.innerHTML = `<b>Old element sets.</b> Most TLEs in this catalog are ${fmtAge(med).replace(" old", "")} away from the clock, so positions are not meaningful. ` +
      `<a href="#" id="bannerJump">Set the clock to their epoch</a> or paste fresh TLEs (e.g. from CelesTrak) in <a href="#" id="bannerImport">Import</a>.`;
    b.hidden = false;
    $("bannerJump").onclick = (e) => { e.preventDefault(); setSim(medianEpochMs()); b.hidden = true; };
    $("bannerImport").onclick = (e) => { e.preventDefault(); document.querySelector('.tabs button[data-tab="import"]').click(); };
  } else b.hidden = true;
}
function medianEpochMs() {
  const eps = S.catalog.map((s) => s.epoch_unix).sort((a, b) => a - b);
  return eps[Math.floor(eps.length / 2)] * 1000;
}

// ---------------------------------------------------------------- main loop
function frame(now) {
  const dt = now - S.lastFrame; S.lastFrame = now;
  if (S.playing) S.simMs = Math.min(Date.UTC(2056, 11, 31), S.simMs + dt * S.speed);
  updateClock();
  if (now - S.posAt > 400) { S.posAt = now; refreshPositions(); }
  if (S.selected !== null) refreshTrack();
  if (S.selected !== null && document.querySelector('.tabs button[data-tab="passes"]').classList.contains("active")) {
    refreshPasses();
    if (now - (frame.skyAt || 0) > 500) { frame.skyAt = now; renderPasses(); }
  }
  if (!document.hidden) render();
  requestAnimationFrame(frame);
}

function themeIcon() { $("themeBtn").textContent = document.documentElement.dataset.theme === "light" ? "☾" : "☀"; }
async function init() {
  const theme = store.get("theme", null);
  if (theme) document.documentElement.dataset.theme = theme;
  else if (window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches) document.documentElement.dataset.theme = "light";
  themeIcon();
  fillObserverForm();
  try {
    const [land, cities] = await Promise.all([api("/land-110m.json"), api("/cities.json")]);
    S.land = land.rings; S.cities = cities.cities;
    $("cityList").innerHTML = S.cities.map((c) => `<option value="${esc(c.name)}">`).join("");
  } catch (e) { toast("Map data failed to load: " + e.message, true); }
  try { await loadCatalog(false); } catch (e) { toast(e.message, true); }
  // if the catalog's element sets are far from today, start the clock at their epoch
  if (S.catalog.length) {
    const ages = S.catalog.map((s) => Math.abs((Date.now() / 1000 - s.epoch_unix) / 86400)).sort((a, b) => a - b);
    if (ages[Math.floor(ages.length / 2)] > 30) {
      setSim(medianEpochMs());
      const b = $("banner");
      b.innerHTML = `<b>Historical catalog.</b> These element sets date from ${fmtUTC(medianEpochMs()).slice(0, 10)}, so the clock starts there. Paste fresh TLEs in <a href="#" id="bannerImport">Import</a> and press <b>Now</b> to track live.`;
      b.hidden = false;
      $("bannerImport").onclick = (e) => { e.preventDefault(); document.querySelector('.tabs button[data-tab="import"]').click(); };
    }
  }
  syncTimeInput();
  try { await loadCatalog(true); } catch (e) { toast(e.message, true); }
  const want = store.get("selected", null);
  const leo = S.catalog.find((s) => s.orbit_class === "LEO" && !s.init_error && !isStale(s));
  const pick = (want !== null && S.bySat.has(want)) ? want : leo ? leo.satnum : S.catalog[0] && S.catalog[0].satnum;
  try {
    await refreshPositions();
    if (pick !== undefined && pick !== null) select(pick);
  } catch (e) { toast(e.message, true); }
  requestAnimationFrame(frame);     // the clock and map must run even if something above failed
}
init();
