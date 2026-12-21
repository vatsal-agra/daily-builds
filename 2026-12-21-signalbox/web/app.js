/* Signalbox panel: draws the schematic from server geometry and polls live state. */
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const $ = (s) => document.querySelector(s);
  const svg = $("#panel");
  const TRAIN_COLORS = ["#2a7de1", "#c2410c", "#7c3aed", "#0d9488", "#be185d", "#4d7c0f", "#b45309", "#0369a1"];
  let L = null; // layout payload
  let S = null; // last state
  let sel = null; // selected entry signal
  const trainColor = {};
  let lastLogKey = "";

  function el(tag, attrs = {}, parent = null) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }
  const pts = (arr) => arr.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");

  function toast(msg, bad = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(toast.h);
    toast.h = setTimeout(() => (t.className = "toast" + (bad ? " bad" : "")), 2600);
  }

  async function api(path, body) {
    try {
      const r = await fetch(path, body === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await r.json();
      if (body !== undefined && j && j.ok === false) toast(j.reason || "refused", true);
      return j;
    } catch (e) {
      toast("Lost contact with the interlocking server", true);
      return null;
    }
  }

  // ---------- static drawing ----------
  const layers = {};
  function draw() {
    const g = L.geometry;
    svg.innerHTML = "";
    svg.setAttribute("viewBox", `${g.min_x} ${g.min_y} ${g.width - g.min_x} ${g.height - g.min_y + 10}`);
    for (const k of ["links", "track", "trains", "labels", "furniture"]) layers[k] = el("g", { class: "layer-" + k }, svg);
    // links (insulated joints between track circuits)
    const seen = new Set();
    for (const [a, b] of L.layout.links) {
      const key = a + "|" + b;
      if (seen.has(key)) continue;
      seen.add(key);
      el("line", { class: "lnk", x1: g.ends[a][0], y1: g.ends[a][1], x2: g.ends[b][0], y2: g.ends[b][1] }, layers.links);
    }
    // elements
    for (const e of L.layout.elements) {
      const p = g.paths[e.name];
      if (e.kind === "track") {
        el("polyline", { class: "trk", id: "el-" + e.name, points: pts(p["a>b"]) }, layers.track);
      } else {
        el("polyline", { class: "trk", id: `el-${e.name}-r`, points: pts(p["toe>r"]) }, layers.track);
        el("polyline", { class: "trk", id: `el-${e.name}-n`, points: pts(p["toe>n"]) }, layers.track);
        const toe = g.ends[e.name + ".toe"], nn = g.ends[e.name + ".n"], rr = g.ends[e.name + ".r"];
        const grp = el("g", { class: "pts", id: "pts-" + e.name }, layers.furniture);
        const x0 = Math.min(toe[0], nn[0]) - 4, w = Math.abs(nn[0] - toe[0]) + 8;
        const y0 = Math.min(toe[1], rr[1]) - 12, h = Math.abs(rr[1] - toe[1]) + 24;
        el("rect", { class: "hit", x: x0, y: y0, width: w, height: h, rx: 6 }, grp);
        const t = el("text", { class: "pos", x: (toe[0] + nn[0]) / 2, y: toe[1] + (rr[1] < toe[1] ? 16 : -9), "text-anchor": "middle" }, grp);
        t.textContent = e.name;
        grp.addEventListener("click", () => swingPoints(e.name));
        el("title", {}, grp).textContent = `Points ${e.name}: click to swing`;
      }
      if (e.kind === "track") {
        const [x, y] = g.labels[e.name];
        const t = el("text", { class: "lbl", x, y: y + 18, "text-anchor": "middle" }, layers.labels);
        t.textContent = e.name;
      }
    }
    // boundaries and buffers
    for (const [name, p] of Object.entries(g.boundaries)) {
      const grp = el("g", { class: "bnd", id: "bnd-" + name }, layers.furniture);
      const left = p[0] < (g.width + g.min_x) / 2;
      const x = left ? p[0] - 12 : p[0] + 12;
      el("rect", { x: left ? x - 52 : x - 4, y: p[1] - 12, width: 56, height: 24, rx: 5 }, grp);
      const t = el("text", { x, y: p[1] + 4, "text-anchor": left ? "end" : "start" }, grp);
      t.textContent = (left ? "◂ " : "") + name + (left ? "" : " ▸");
      grp.addEventListener("click", () => pickExit(name));
    }
    for (const [ref, p] of Object.entries(g.buffers)) {
      const grp = el("g", { class: "bnd", id: "buf-" + ref.replace(".", "_") }, layers.furniture);
      el("line", { class: "buf", x1: p[0], y1: p[1] - 9, x2: p[0], y2: p[1] + 9 }, grp);
      el("rect", { x: p[0] - 14, y: p[1] - 14, width: 28, height: 28, rx: 5 }, grp);
      el("title", {}, grp).textContent = "Buffer stop " + ref;
      grp.addEventListener("click", () => pickExit(ref));
    }
    // signals
    for (const [name, s] of Object.entries(g.signals)) {
      const d = s.dir;
      const x = s.x - d * 12, yT = s.y, yH = s.y + (d > 0 ? -20 : 20);
      const grp = el("g", { class: "sig", id: "sig-" + name }, layers.furniture);
      el("circle", { class: "halo", cx: x, cy: yH, r: 12 }, grp);
      el("line", { class: "post", x1: x, y1: yT + (d > 0 ? -4 : 4), x2: x, y2: yH }, grp);
      el("line", { class: "post", x1: x, y1: yH, x2: x - d * 7, y2: yH }, grp);
      el("circle", { class: "head", cx: x + d * 2, cy: yH, r: 6.5, fill: "var(--red)" }, grp);
      const t = el("text", { class: "name", x: x - d * 11, y: yH + 4, "text-anchor": d > 0 ? "end" : "start" }, grp);
      t.textContent = name;
      el("title", {}, grp).textContent = `Signal ${name}`;
      grp.addEventListener("click", () => clickSignal(name));
    }
  }

  // ---------- interaction ----------
  const routesFrom = (sig) => L.table.routes.filter((r) => r.entry === sig);
  function activeFrom(sig) {
    if (!S) return null;
    return Object.keys(S.interlocking.routes).find((rid) => {
      const r = L.table.routes.find((x) => x.id === rid);
      return r && r.entry === sig && !S.interlocking.routes[rid].entered;
    });
  }
  function setSel(sig) {
    sel = sig;
    document.querySelectorAll(".sig.sel, .target").forEach((n) => n.classList.remove("sel", "target"));
    if (!sig) {
      $("#hint").textContent = "Click a signal, then its exit signal or boundary, to set a route. Click a lit signal to cancel. Click points to swing them.";
      return;
    }
    $("#sig-" + sig).classList.add("sel");
    const exits = routesFrom(sig).map((r) => r.exit);
    for (const x of exits) {
      const n = $("#sig-" + x) || $("#bnd-" + x) || $("#buf-" + x.replace(".", "_"));
      if (n) n.classList.add("target");
    }
    $("#hint").textContent = exits.length
      ? `Entry ${sig} selected: now click the exit (${exits.join(", ")}). Esc to cancel.`
      : `Signal ${sig} has no routes.`;
  }
  async function clickSignal(name) {
    if (sel && sel !== name && routesFrom(sel).some((r) => r.exit === name)) return pickExit(name);
    const act = activeFrom(name);
    if (!sel && act) {
      const j = await api("/api/cancel", { route: act });
      if (j && j.ok) toast(`Route ${act}: ${j.reason}`);
      return poll();
    }
    setSel(sel === name ? null : name);
  }
  async function pickExit(exit) {
    if (!sel) return;
    const cands = routesFrom(sel).filter((r) => r.exit === exit);
    if (!cands.length) return toast(`No route from ${sel} to ${exit}`, true);
    let last = null;
    for (const r of cands) {
      last = await fetch("/api/route", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ route: r.id }) }).then((x) => x.json()).catch(() => null);
      if (last && last.ok) { toast(`Route ${r.id} ${last.reason}`); break; }
    }
    if (last && !last.ok) toast(last.reason, true);
    setSel(null);
    poll();
  }
  async function swingPoints(p) {
    const cur = S.interlocking.points[p];
    const want = (cur.moving || cur.pos) === "N" ? "R" : "N";
    const j = await api("/api/points", { points: p, pos: want });
    if (j && j.ok) toast(j.reason);
    poll();
  }
  async function toggleRoute(rid) {
    if (S && S.interlocking.routes[rid]) {
      const j = await api("/api/cancel", { route: rid });
      if (j && j.ok) toast(`Route ${rid}: ${j.reason}`);
    } else {
      const j = await api("/api/route", { route: rid });
      if (j && j.ok) toast(`Route ${rid}: ${j.reason}`);
    }
    poll();
  }

  // ---------- live state ----------
  function pathFor(name, entry, exit) {
    const e = L.layout.elements.find((x) => x.name === name);
    if (!exit) {
      if (e.kind === "track") exit = entry === "a" ? "b" : "a";
      else if (entry !== "toe") exit = "toe";
      else {
        const p = S.interlocking.points[name];
        exit = (p.moving || p.pos) === "N" ? "n" : "r";
      }
    }
    return { pts: L.geometry.paths[name][entry + ">" + exit], len: e.length };
  }
  function slice(poly, f0, f1) {
    // sub-polyline between fractions f0..f1 of its length
    const seg = [];
    let tot = 0;
    for (let i = 1; i < poly.length; i++) {
      const d = Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
      seg.push(d);
      tot += d;
    }
    const at = (f) => {
      let r = Math.max(0, Math.min(1, f)) * tot;
      for (let i = 0; i < seg.length; i++) {
        if (r <= seg[i] || i === seg.length - 1) {
          const t = seg[i] ? Math.min(1, r / seg[i]) : 0;
          return [poly[i][0] + (poly[i + 1][0] - poly[i][0]) * t, poly[i][1] + (poly[i + 1][1] - poly[i][1]) * t, i];
        }
        r -= seg[i];
      }
      return [...poly[poly.length - 1], seg.length - 1];
    };
    const a = at(f0), b = at(f1);
    const out = [[a[0], a[1]]];
    for (let i = a[2] + 1; i <= b[2]; i++) out.push(poly[i]);
    out.push([b[0], b[1]]);
    return out;
  }
  function drawTrains() {
    layers.trains.innerHTML = "";
    S.trains.forEach((tr, i) => {
      if (!(tr.name in trainColor)) trainColor[tr.name] = TRAIN_COLORS[Object.keys(trainColor).length % TRAIN_COLORS.length];
      if (!tr.trail.length || tr.state === "waiting" || tr.state === "exited") return;
      const color = tr.state === "derailed" ? "var(--red)" : trainColor[tr.name];
      const inside = tr.trail.filter((t) => t[0] !== "__outside__");
      if (!inside.length) return;
      let remaining = tr.length;
      const parts = [];
      const headIsInside = tr.trail[tr.trail.length - 1][0] !== "__outside__";
      for (let k = inside.length - 1; k >= 0 && remaining > 0; k--) {
        const [name, entry, exit] = inside[k];
        const { pts: poly, len } = pathFor(name, entry, exit);
        if (!poly) continue;
        if (k === inside.length - 1 && headIsInside) {
          const used = Math.min(tr.head_off, len);
          parts.push(slice(poly, Math.max(0, used - remaining) / len, used / len));
          remaining -= used;
        } else {
          const use = Math.min(len, remaining);
          parts.push(slice(poly, 1 - use / len, 1));
          remaining -= use;
        }
      }
      if (!headIsInside) remaining -= tr.head_off;
      // parts run head-first; join them tail-to-head across the insulated joints
      const line = [].concat(...parts.slice().reverse());
      el("polyline", { class: "train-body", points: pts(line), stroke: color }, layers.trains);
      const head = parts[0][parts[0].length - 1];
      el("circle", { cx: head[0], cy: head[1], r: 5.5, fill: color, stroke: "var(--panel-bg)", "stroke-width": 2 }, layers.trains);
      const tag = el("text", { class: "train-tag", x: head[0], y: head[1] + 22, "text-anchor": "middle" }, layers.trains);
      tag.textContent = tr.name;
    });
  }
  function render() {
    const I = S.interlocking;
    $("#clock").textContent = `t = ${S.t.toFixed(1)} s`;
    const acc = S.violations.filter((v) => v.severity === "accident").length;
    const inc = S.violations.length - acc;
    const pill = $("#status-pill");
    pill.className = "pill " + (acc ? "bad" : inc ? "warn" : "ok");
    pill.textContent = acc ? `${acc} accident${acc > 1 ? "s" : ""}` : inc ? `${inc} SPAD${inc > 1 ? "s" : ""}` : "no accidents";
    $("#pause").textContent = S.paused ? "Resume" : "Pause";
    $("#ars").checked = !!S.ars;
    if (document.activeElement !== $("#speed")) $("#speed").value = String(S.speed);
    // track state
    for (const e of L.layout.elements) {
      const sec = I.sections[e.name];
      const cls = sec.occupied ? "occ" : sec.route ? "route" : sec.overlap.length ? "overlap" : "";
      if (e.kind === "track") {
        $("#el-" + e.name).setAttribute("class", "trk " + cls);
      } else {
        const p = I.points[e.name];
        const set = (p.moving || p.pos) === "N" ? "n" : "r";
        $(`#el-${e.name}-${set}`).setAttribute("class", "trk " + cls);
        $(`#el-${e.name}-${set === "n" ? "r" : "n"}`).setAttribute("class", "trk dim");
        const g = $("#pts-" + e.name);
        g.setAttribute("class", "pts" + (p.moving ? " moving" : Object.keys(p.locks).length ? " locked" : ""));
        g.querySelector("text").textContent = `${e.name} ${p.moving ? "→" + p.moving : p.pos}`;
        // keep the set leg on top
        const top = $(`#el-${e.name}-${set}`);
        top.parentNode.appendChild(top);
      }
    }
    for (const [name, a] of Object.entries(S.interlocking.aspects)) {
      $(`#sig-${name} .head`).setAttribute("fill", a === "G" ? "var(--green)" : a === "Y" ? "var(--yellow)" : "var(--red)");
    }
    drawTrains();
    // trains list
    const list = $("#trains");
    list.innerHTML = "";
    for (const tr of S.trains) {
      const row = document.createElement("div");
      row.className = "tr";
      const where = tr.state === "exited" ? `left at ${tr.exit_boundary}` : tr.state === "waiting" ? `waiting at ${tr.origin}` : tr.head || "";
      row.innerHTML = `<span class="dot" style="background:${tr.state === "derailed" ? "var(--red)" : trainColor[tr.name] || "#888"}"></span>
        <span><b>${tr.name}</b> → ${tr.dest || "any"} <span class="meta">· ${tr.state} · ${where} · ${tr.speed.toFixed(1)} m/s</span></span>`;
      const btnCell = document.createElement("span");
      if (tr.state === "running" && tr.speed === 0 && tr.stopped_at === "buffer stop") {
        const b = document.createElement("button");
        b.className = "btn";
        b.textContent = "Reverse";
        b.title = "Reverse towards the destination chosen in the form";
        b.onclick = async () => { const j = await api("/api/reverse", { train: tr.name, dest: $("#t-dest").value }); if (j && j.ok) toast(`${tr.name} reversed`); poll(); };
        btnCell.appendChild(b);
      }
      row.appendChild(btnCell);
      list.appendChild(row);
    }
    // log
    const key = S.events.length + ":" + (S.events.length ? S.events[S.events.length - 1].join() : "");
    if (key !== lastLogKey) {
      lastLogKey = key;
      const ol = $("#log");
      ol.innerHTML = "";
      for (const [t, m] of S.events.slice(-80).reverse()) {
        const li = document.createElement("li");
        li.className = m.startsWith("!!") ? "bad" : m.startsWith("REFUSED") ? "ref" : m.startsWith("ARS") ? "ars" : "";
        li.innerHTML = `<span class="t">${t.toFixed(1)}</span><span></span>`;
        li.lastChild.textContent = m;
        ol.appendChild(li);
      }
    }
    // table state
    document.querySelectorAll("#itable tbody tr").forEach((tr) => {
      const rid = tr.dataset.route;
      const st = I.routes[rid];
      tr.classList.toggle("active", !!st);
      tr.querySelector(".st").textContent = st ? st.state.replace("_", " ") : "";
      tr.querySelector(".st").className = st ? "st state-tag" : "st";
    });
    // fault checkboxes
    document.querySelectorAll("#faults input").forEach((c) => (c.checked = S.faults.includes(c.value)));
    // verify
    const v = S.verify;
    const out = $("#verify-out");
    if (v) {
      out.hidden = false;
      if (v.running) { out.className = "verify-out"; out.textContent = `Exploring every reachable state with ${v.trains} train(s)…`; $("#verify").disabled = true; }
      else {
        $("#verify").disabled = false;
        const r = v.result;
        out.className = "verify-out " + (r.error ? "unsafe" : r.safe ? "safe" : "unsafe");
        out.textContent = r.error ? "error: " + r.error : r.summary;
      }
    }
  }

  async function poll() {
    const s = await api("/api/state");
    if (s) { S = s; render(); }
  }

  function buildSide() {
    $("#layout-name").textContent = "· " + L.layout.name;
    document.title = "Signalbox · " + L.layout.name;
    const o = $("#t-origin"), d = $("#t-dest");
    for (const b of L.boundaries_in) o.add(new Option(b, b));
    for (const b of L.destinations) d.add(new Option(b, b));
    if (L.destinations.length > 1 && d.options[0].value === o.value) d.selectedIndex = 1;
    // faults
    const f = $("#faults");
    for (const [name, desc] of Object.entries(L.faults)) {
      const lab = document.createElement("label");
      lab.innerHTML = `<input type="checkbox" value="${name}"><span><code>${name}</code><small></small></span>`;
      lab.querySelector("small").textContent = desc;
      lab.querySelector("input").addEventListener("change", async (ev) => {
        await api("/api/fault", { fault: name, on: ev.target.checked });
        toast(ev.target.checked ? `Fault ${name} injected (interlocking reset)` : `Fault ${name} removed (interlocking reset)`, ev.target.checked);
        poll();
      });
      f.appendChild(lab);
    }
    // table
    const t = $("#itable");
    t.innerHTML = "<thead><tr><th>Route</th><th>Path</th><th>Points</th><th>Overlap</th><th>Flank</th><th>Conflicts</th></tr></thead>";
    const tb = document.createElement("tbody");
    const fmt = (o) => Object.entries(o).map(([k, v]) => k + v).join(" ") || "–";
    for (const r of L.table.routes) {
      const tr = document.createElement("tr");
      tr.dataset.route = r.id;
      tr.innerHTML = `<td class="mono"><span class="rid"></span><span class="st"></span></td><td class="mono"></td><td class="mono"></td><td class="mono"></td><td class="mono"></td><td class="conf mono"></td>`;
      const c = tr.children;
      c[0].querySelector(".rid").textContent = r.id;
      c[1].textContent = r.path.join(" ");
      c[2].textContent = fmt(r.points);
      c[3].textContent = r.overlap.join(" ") || "–";
      c[4].textContent = fmt(r.flank);
      c[5].textContent = r.conflicts.join(" ") || "–";
      tr.title = Object.entries(r.conflict_reasons).map(([k, v]) => `${k}: ${v}`).join("\n");
      tr.addEventListener("click", () => toggleRoute(r.id));
      tb.appendChild(tr);
    }
    t.appendChild(tb);
  }

  function wire() {
    $("#pause").onclick = () => api("/api/pause", { paused: !S.paused }).then(poll);
    $("#speed").onchange = (e) => api("/api/speed", { speed: Number(e.target.value) }).then(poll);
    $("#ars").onchange = (e) => api("/api/ars", { on: e.target.checked }).then(poll);
    $("#reset").onclick = () => { for (const k in trainColor) delete trainColor[k]; api("/api/reset", {}).then(poll); };
    $("#verify").onclick = () => api("/api/verify", { trains: Number($("#v-trains").value) }).then(poll);
    $("#train-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const length = Number($("#t-length").value), speed = Number($("#t-speed").value);
      if (!(length >= 10 && length <= 1000)) return toast("Length must be 10–1000 m", true);
      if (!(speed >= 1 && speed <= 60)) return toast("Speed must be 1–60 m/s", true);
      const j = await api("/api/train", { origin: $("#t-origin").value, dest: $("#t-dest").value, length, speed });
      if (j && j.ok) toast(j.reason);
      poll();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") setSel(null);
      if (e.key === " " && e.target === document.body) { e.preventDefault(); $("#pause").click(); }
    });
  }

  (async function init() {
    L = await api("/api/layout");
    if (!L) return;
    draw();
    buildSide();
    wire();
    await poll();
    setInterval(poll, 250);
  })();
})();
