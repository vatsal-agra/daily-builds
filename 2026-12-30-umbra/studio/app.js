(() => {
  const U = Umbra, $ = (id) => document.getElementById(id), { dot, RAD } = U;
  const canvas = $('view'), ctx = canvas.getContext('2d');
  const start = U.PLACES[0], now = new Date();
  const S = { mode: 'dial', name: start.name, lat: start.lat, lon: start.lon, zone: start.zone, facing: 205, tilt: 90, dtime: 'solar', half: 'both', width: 180, height: 180, step: 15, thickness: 3, ltime: 'clock', lstep: 20, gap: 3, slit: 0.08, h12: '', say: '', size: 2.5, gtime: 'zone',
    minutes: 14 * 60 + 10, day: Math.floor((Date.UTC(2001, now.getMonth(), now.getDate()) - Date.UTC(2001, 0, 1)) / U.DAY) };
  const cam = { yaw: 0, pitch: 0, zoom: 1 };
  let made = null, reader = null, readerFilm = null, playing = false, drawn = false;

  const lettering = (str, h, width = 0.9) => {
    const w = U.textWidth(str, 10), d = U.text(str, w / 2, 5, 10).map((l) => 'M' + l.map((p) => `${p[0].toFixed(2)} ${(10 - p[1]).toFixed(2)}`).join('L')).join('');
    return `<svg viewBox="-0.6 -1 ${(w + 1.2).toFixed(1)} 12" height="${h}" role="img" aria-label="${str.replace(/[&<"]/g, '')}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  };
  $('logo').innerHTML = lettering('UMBRA', 34, 1);

  // ---- design

  const place = () => ({ name: S.name, lat: +S.lat, lon: +S.lon, zone: S.zone });
  const words = () => Object.fromEntries(S.say.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); if (i < 0) throw new Error('write words like 12:40=LUNCH'); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
  function design() {
    $('error').textContent = ''; $('proof').textContent = ''; $('notes').replaceChildren(); reader = null; made = null;
    try {
      if ([S.lat, S.lon].some((v) => String(v).trim() === '')) throw new Error('latitude and longitude are needed');
      U.checkPlace(place());
      if (S.mode === 'dial') { const d = U.makeDial({ ...place(), facing: +S.facing, tilt: +S.tilt, time: S.dtime, half: S.dtime === 'clock' ? S.half : 'both', width: +S.width, height: +S.height, step: S.dtime === 'clock' && S.half === 'both' ? 60 : +S.step, thickness: +S.thickness }); made = { kind: 'dial', d, sheets: d.sheets, notes: U.dialNotes(d) }; } else if (S.mode === 'light') { const d = U.makeClock({ ...place(), time: S.ltime, step: +S.lstep, gap: +S.gap, slit: +S.slit, hours12: !!S.h12, say: words() }); made = { kind: 'light', d, sheets: d.sheets, notes: U.clockNotes(d) }; } else { const d = U.makeGarden({ ...place(), size: +S.size, time: S.gtime }); made = { kind: 'garden', d, sheets: d.sheets, notes: U.gardenNotes(d) }; }
      $('notes').replaceChildren(...made.d.notes.map((n) => { const li = document.createElement('li'); li.textContent = n; return li; }));
    } catch (e) { $('error').textContent = e.message[0].toUpperCase() + e.message.slice(1) + (/[.!?]$/.test(e.message) ? '' : '.'); }
    for (const id of ['pdf', 'svg', 'check']) $(id).disabled = !made;
    draw();
  }

  // ---- time

  const year = () => made?.d.spec.year ?? U.thisYear();
  function moment() {
    const t = new Date(Date.UTC(year(), 0, 1 + S.day));
    let ms; try { ms = U.fromClock(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), S.minutes / 60, S.zone); } catch { ms = t.getTime() + S.minutes * 60000; }
    return { ms, day: t.getTime(), sun: U.sunAt(ms, +S.lat || 0, +S.lon || 0) };
  }

  // ---- 3-D view: world axes are east, north, up; the camera looks at the origin

  let view = null;
  function look(dir, up, scale, W, H, cx = W / 2, cy = H / 2, dist = 5) {
    const f = dir, r = norm(U.cross(up, f)), u = U.cross(f, r);          // f points from the target to the eye
    view = { f, r, u, scale, cx, cy, dist };
  }
  const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const P = (p) => { const z = view.dist / (view.dist - dot(p, view.f)); return [view.cx + dot(p, view.r) * view.scale * z, view.cy - dot(p, view.u) * view.scale * z]; };
  const path = (pts, close = true) => { ctx.beginPath(); pts.forEach((p, i) => { const q = P(p); if (i) ctx.lineTo(...q); else ctx.moveTo(...q); }); if (close) ctx.closePath(); };
  const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, k)))), css = (c, a = 1) => `rgba(${c.join(',')},${a})`;

  function sky(W, H, alt, horizon) {
    const night = [[18, 24, 54], [48, 56, 100]], dusk = [[92, 112, 170], [240, 176, 140]], day = [[98, 148, 208], [196, 217, 238]];
    const [a, b] = alt < 0 ? [night, dusk].map((x) => x) : [dusk, day], k = alt < 0 ? 1 + alt / 12 : alt / 18, g = ctx.createLinearGradient(0, 0, 0, Math.max(60, Math.min(H * 1.4, horizon)));
    g.addColorStop(0, css(mix(a[0], b[0], k))); g.addColorStop(1, css(mix(a[1], b[1], k)));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  const lightLevel = (alt) => Math.max(0, Math.min(1, (alt + 8) / 16));

  function sunMark(sun, reach) {
    // the day's path, and the Sun on it
    const t = moment(), pts = [];
    for (let m = 0; m <= 1440; m += 10) { const a = U.sunAt(t.ms - S.minutes * 60000 + m * 60000, +S.lat, +S.lon); pts.push(a.alt > 0 && dot(a.dir, view.f) * reach < view.dist * 0.8 ? P(a.dir.map((v) => v * reach)) : null); }
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); let on = false;
    for (const p of pts) { if (!p) { on = false; continue; } if (on) ctx.lineTo(...p); else ctx.moveTo(...p); on = true; } ctx.stroke();
    if (sun.alt <= 0 || dot(sun.dir, view.f) * reach > view.dist * 0.8) return;
    const [x, y] = P(sun.dir.map((v) => v * reach)), g = ctx.createRadialGradient(x, y, 4, x, y, 60);
    g.addColorStop(0, '#fffdf0'); g.addColorStop(0.18, '#fff3c4'); g.addColorStop(0.25, 'rgba(255,240,190,.35)'); g.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 60, 0, 7); ctx.fill();
  }

  function ground(z, alt, R = 12) {
    const k = lightLevel(alt), pts = Array.from({ length: 73 }, (_, i) => [R * Math.sin(i * 5 * RAD), R * Math.cos(i * 5 * RAD), z]).filter((p) => dot(p, view.f) < view.dist * 0.85);
    if (pts.length < 3) return;
    ctx.save(); path(pts); ctx.clip(); path(pts); ctx.fillStyle = css(mix([38, 46, 74], [134, 152, 126], k)); ctx.fill();
    ctx.fillStyle = css(mix([44, 53, 82], [146, 164, 136], k));                                                                 // mown stripes, running north to south
    for (let x = -6; x < 6; x += 0.8) { const strip = []; for (const [a, dir] of [[x, 1], [x + 0.4, -1]]) for (let i = -12; i <= 12; i++) { const p = [a, i * dir * 0.5, z]; if (dot(p, view.f) < view.dist * 0.8) strip.push(p); } if (strip.length > 2) { path(strip); ctx.fill(); } }
    ctx.restore();
  }
  function compass(z, r) {
    ctx.fillStyle = '#fff'; ctx.font = '600 15px "Avenir Next","Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [n, p] of [['N', [0, r, z]], ['E', [r, 0, z]], ['S', [0, -r, z]], ['W', [-r, 0, z]]]) if (dot(p, view.f) < view.dist * 0.7) ctx.fillText(n, ...P(p));
  }

  function drawDial(W, H, t) {
    const d = made.d, s = d.spec, f = d.frame, big = Math.max(s.width, s.height) / 2, k = 1 / big;
    const wall = s.tilt > 45, narrow = Math.min(W, H * 1.05);
    // the default view stands in front, a little to one side; dragging turns it
    const az = (s.facing + (wall ? 28 : 18) + cam.yaw) * RAD, el = Math.max(-0.2, Math.min(1.5, ((wall ? 14 : 52) + cam.pitch) * RAD));
    look([Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)], [0, 0, 1], narrow * 0.29 * cam.zoom, W, H, W / 2, H * 0.5, 5);
    const at = (x, y, z = 0) => [0, 1, 2].map((i) => k * (x * f.x[i] + y * f.y[i] + z * f.n[i])), sun = t.sun, sn = dot(sun.dir, f.n), lit = sun.alt > 0 && sn > 0, bright = lightLevel(sun.alt);
    sky(W, H, sun.alt, H * (0.5 + Math.tan(el) * 0.9));
    const floor = wall ? -2.2 : -0.75; ground(floor, sun.alt); compass(floor, wall ? 3.2 : 1.9);
    sunMark(sun, 2.6);
    const tone = lit ? 0.62 + 0.38 * Math.sqrt(sn) : 0.5, face = (c) => css(mix([26, 32, 62], c.map((v) => v * tone), 0.25 + 0.75 * bright)), T = big * 0.08, X = s.width / 2, Y = s.height / 2;
    const slab = (x, y, z0, z1, col, edge) => {                             // a box whose outer face is the surface
      const c = [[-x, -y], [x, -y], [x, y], [-x, y]];
      for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4], out = [0, 1, 2].map((j) => ([f.y[j] * -1, f.x[j], f.y[j], -f.x[j]][i])); if (dot(out, view.f) < 0.02) continue; path([at(...a, z0), at(...b, z0), at(...b, z1), at(...a, z1)]); ctx.fillStyle = edge; ctx.fill(); }
      path(c.map((p) => at(...p, z1))); ctx.fillStyle = col; ctx.fill();
    };
    if (wall) slab(big * 1.75, big * 1.75, -big * 0.4, -T, face([206, 178, 156]), face([150, 126, 112]));
    else { path([[-0.35, -0.35], [0.35, -0.35], [0.35, 0.35], [-0.35, 0.35]].map(([a, b]) => [a, b, floor])); ctx.fillStyle = 'rgba(20,26,54,.25)'; ctx.fill(); slab(big * 0.42, big * 0.42, -big * 0.7, -T, face([170, 172, 180]), face([150, 152, 162])); }
    slab(X, Y, -T, 0, face([243, 241, 236]), face([192, 190, 190]));
    const line = (it, col) => { ctx.beginPath(); for (const l of it.lines) { l.forEach((p, i) => { const q = P(at(...p)); if (i) ctx.lineTo(...q); else ctx.moveTo(...q); }); if (it.close) ctx.closePath(); } ctx.lineWidth = Math.max(0.6, it.width * k * view.scale); ctx.strokeStyle = col; ctx.stroke(); };
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const it of d.plate.items) if (it.cls !== 'cut' && it.cls !== 'slot') line(it, it.cls === 'date' ? css([198, 61, 36], 0.75) : it.data.half === 'jun-dec' && s.half === 'both' ? css([64, 98, 160]) : css([38, 42, 66], it.cls === 'text' ? 0.95 : 0.85));

    // the gnomon as a set of faces in plate coordinates
    const g = d.gnomon, half = d.kind === 'pin' ? 0 : s.thickness / 2, [ux, uy] = d.kind === 'pin' ? [1, 0] : d.u, [wx, wy] = d.kind === 'pin' ? [0, 1] : d.w;
    const body = g.outline.filter((p) => p[1] >= 0), G = (a, b, w) => [d.Q[0] + a * ux + w * wx, d.Q[1] + a * uy + w * wy, b];
    if (d.kind === 'pin') {                                                   // a pin is round, so it is drawn facing the viewer
      const r = g.r, toEye = [dot(view.f, f.x), dot(view.f, f.y)], l = Math.hypot(...toEye) || 1, across = [-toEye[1] / l, toEye[0] / l];
      if (lit) shadow([g.outline.map(([a, b]) => { const sd = [dot(sun.dir, f.x), dot(sun.dir, f.y)], m = Math.hypot(...sd) || 1; return [d.Q[0] - a * sd[1] / m, d.Q[1] + a * sd[0] / m, b]; })]);
      path(g.outline.map(([a, b]) => at(d.Q[0] + a * across[0], d.Q[1] + a * across[1], b))); const q0 = P(at(d.Q[0] - r * across[0], d.Q[1] - r * across[1], d.h / 2)), q1 = P(at(d.Q[0] + r * across[0], d.Q[1] + r * across[1], d.h / 2)), gr = ctx.createLinearGradient(...q0, ...q1);
      gr.addColorStop(0, face([120, 84, 40])); gr.addColorStop(0.4, face([240, 200, 120])); gr.addColorStop(1, face([140, 98, 48])); ctx.fillStyle = gr; ctx.fill();
    } else {
      const A = body.map(([a, b]) => G(a, b, -half)), B = body.map(([a, b]) => G(a, b, half)), faces = [[A, -1], [B, 1]].map(([pts, sg]) => ({ pts, n: [wx * sg, wy * sg, 0] }));
      body.forEach((p, i) => { const j = (i + 1) % body.length, q = body[j], e = [q[0] - p[0], q[1] - p[1]], L = Math.hypot(...e) || 1; if (p[1] === 0 && q[1] === 0) return; faces.push({ pts: [A[i], A[j], B[j], B[i]], n: [e[1] / L * ux, e[1] / L * uy, -e[0] / L] }); });
      let area = 0; body.forEach((p, i) => { const q = body[(i + 1) % body.length]; area += p[0] * q[1] - q[0] * p[1]; });
      if (lit) shadow([A, B, ...faces.slice(2).map((x) => x.pts)]);
      const world = (n) => [0, 1, 2].map((i) => n[0] * f.x[i] + n[1] * f.y[i] + n[2] * f.n[i]);
      for (const x of faces.map((y, i) => ({ ...y, w: world(i > 1 && area < 0 ? y.n.map((v) => -v) : y.n) })).filter((y) => dot(y.w, norm([0, 1, 2].map((i) => view.f[i] * view.dist - at(...y.pts[0])[i]))) > 0).sort((a, b) => dot(at(...a.pts[0]), view.f) - dot(at(...b.pts[0]), view.f))) {
        path(x.pts.map((p) => at(...p))); const l = sun.alt > 0 ? Math.max(0, dot(x.w, sun.dir)) : 0; ctx.fillStyle = css(mix([26, 32, 62], mix([112, 74, 38], [246, 206, 124], l), 0.3 + 0.7 * bright)); ctx.fill(); ctx.strokeStyle = 'rgba(60,34,20,.35)'; ctx.lineWidth = 0.7; ctx.stroke();
      }
    }
    function shadow(polys) {
      const v = [dot(sun.dir, f.x), dot(sun.dir, f.y)], flat = polys.map((poly) => poly.map(([x, y, z]) => [x - z * v[0] / sn, y - z * v[1] / sn]));
      ctx.save(); path([[-X, -Y], [X, -Y], [X, Y], [-X, Y]].map((p) => at(...p))); ctx.clip(); ctx.beginPath();
      for (const poly of flat) {
        let a = 0; poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; });
        const way = a < 0 ? [...poly].reverse() : poly;                       // one winding, so overlaps do not cancel
        let c = [...way]; for (const [i, lim, sg] of [[0, 3 * X, 1], [0, -3 * X, -1], [1, 3 * Y, 1], [1, -3 * Y, -1]]) c = cutHalf(c, i, lim, sg); // keeps long evening shadows out from behind the eye
        c.forEach((p, i) => { const q = P(at(...p)); if (i) ctx.lineTo(...q); else ctx.moveTo(...q); }); ctx.closePath();
      }
      ctx.fillStyle = 'rgba(34,42,92,.58)'; ctx.fill('nonzero'); ctx.restore();
    }
    // ---- what the dial says
    if (sun.alt <= 0) return say(null, 'The Sun is down.');
    if (sn <= 0.02) return say(null, 'The Sun is behind this surface, so it is all in shade.');
    const T0 = s.time === 'clock' ? (S.minutes - (U.offsetAt(t.ms, S.zone) - d.offsets.standard)) / 60 : 12 + (sun.H - d.shift) / 15;
    const tip = [d.Q[0] - d.h * dot(sun.dir, f.x) / sn, d.Q[1] - d.h * dot(sun.dir, f.y) / sn], on = Math.abs(tip[0]) < X && Math.abs(tip[1]) < Y;
    const rising = U.solar(t.ms + U.DAY).dec > U.solar(t.ms - U.DAY).dec, wrong = s.time === 'clock' && s.half !== 'both' && (s.half === 'dec-jun') !== rising;
    if (wrong) return say(null, 'This plate is for the other half of the year.');
    if (s.time === 'clock' && !on) return say(null, 'The tip of the shadow is off the plate.');
    const summer = U.offsetAt(t.ms, S.zone) - d.offsets.standard;
    say(U.hm(T0), s.time === 'clock' ? (summer ? `Read at the tip of the shadow. Add ${summer} minutes for summer time.` : `Read at the tip of the shadow${s.half === 'both' ? `, on the ${rising ? 'black' : 'blue'} side of the loop` : ''}.`) : `${Math.abs(Math.round((S.minutes / 60 - T0) * 60))} minutes ${S.minutes / 60 >= T0 ? 'behind' : 'ahead of'} the clock today.`);
  }
  const cutHalf = (poly, i, lim, sg) => poly.flatMap((p, k) => { const q = poly[(k + 1) % poly.length], a = sg * (lim - p[i]), b = sg * (lim - q[i]), out = a >= 0 ? [p] : []; if (a * b < 0) { const m = a / (a - b); out.push([p[0] + m * (q[0] - p[0]), p[1] + m * (q[1] - p[1])]); } return out; });

  function drawGarden(W, H, t) {
    const g = made.d, a = g.spec.size, south = g.spec.lat < 0, sun = t.sun, k = 1 / a, narrow = Math.min(W, H * 1.2);
    const az = ((south ? 0 : 180) + 24 + cam.yaw) * RAD, el = Math.max(0.12, Math.min(1.5, (34 + cam.pitch) * RAD));
    look([Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)], [0, 0, 1], narrow * 0.3 * cam.zoom, W, H, W / 2, H * 0.55, 5);
    sky(W, H, sun.alt, H * 0.5); ground(0, sun.alt); sunMark(sun, 2.4); compass(0, 1.55);
    const at = (e, n, z = 0) => [e * k, n * k, z * k], b = lightLevel(sun.alt), stone = css(mix([60, 68, 100], [236, 234, 230], b)), ink = css(mix([10, 14, 34], [38, 42, 66], b));
    const disc = (e, n, r, col) => { path(Array.from({ length: 28 }, (_, i) => at(e + r * Math.cos(i * Math.PI / 14), n + r * Math.sin(i * Math.PI / 14)))); ctx.fillStyle = col; ctx.fill(); };
    const sl = Math.sin(g.spec.lat * RAD), strip = g.dates.map((d) => d.n), lo = Math.min(...strip) - 0.06 * a, hi = Math.max(...strip) + 0.06 * a;
    path([at(-0.14 * a, lo), at(0.14 * a, lo), at(0.14 * a, hi), at(-0.14 * a, hi)]); ctx.fillStyle = stone; ctx.fill();
    for (const d of g.dates) { const w = (d.month ? 0.11 : 0.05) * a * (d.i < 6 ? 1 : -1); path([at(0, d.n), at(w, d.n)], false); ctx.strokeStyle = ink; ctx.lineWidth = d.month ? 1.6 : 0.8; ctx.stroke(); }
    const write = (str, e, n, size) => { ctx.strokeStyle = ink; ctx.lineWidth = Math.max(0.8, 0.1 * size * k * view.scale); for (const l of U.text(str, e, n, size, south ? Math.PI : 0)) { path(l.map((p) => at(...p)), false); ctx.stroke(); } };
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const d of g.dates) if (d.month) write(d.month, 0.2 * a * (d.i < 6 ? 1 : -1), d.n, 0.035 * a);
    for (const h of g.hours) { disc(h.e, h.n, 0.085 * a, stone); write(String(h.T), h.e, h.n, 0.085 * a); }
    const n = g.stand(sun.dec), tall = 1.7;
    if (sun.alt > 0) {
      const l = Math.min(tall / Math.tan(sun.alt * RAD), 2.6 * a), ex = -sun.dir[0] / Math.hypot(sun.dir[0], sun.dir[1]), ny = -sun.dir[1] / Math.hypot(sun.dir[0], sun.dir[1]), w = 0.2;
      path([at(-w * ny, n + w * ex), at(ex * l - w * 0.6 * ny, n + ny * l + w * 0.6 * ex), at(ex * l + w * 0.6 * ny, n + ny * l - w * 0.6 * ex), at(w * ny, n - w * ex)]); ctx.fillStyle = 'rgba(34,42,92,.55)'; ctx.fill();
      ctx.setLineDash([5, 6]); path([at(0, n), at(ex * 1.25 * a, n + ny * 1.25 * a)], false); ctx.strokeStyle = '#c63d24'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    }
    const seg = (z0, z1, w0, w1, col) => { const r = view.r; path([[-w0, z0], [w0, z0], [w1, z1], [-w1, z1]].map(([x, z]) => at(x * r[0], n + x * r[1], z))); ctx.fillStyle = col; ctx.fill(); };
    seg(0, 0.85, 0.13, 0.16, css(mix([20, 26, 54], [46, 62, 110], b))); seg(0.85, 1.42, 0.17, 0.23, css(mix([60, 24, 30], [198, 61, 36], b)));
    const [hx, hy] = P(at(0, n, 1.58)), hr = 0.13 * k * view.scale; ctx.beginPath(); ctx.arc(hx, hy, hr, 0, 7); ctx.fillStyle = css(mix([60, 48, 56], [176, 122, 92], b)); ctx.fill();
    if (sun.alt <= 0) return say(null, 'The Sun is down.');
    const T0 = 12 + (sun.H - g.shift) / 15;
    say(U.hm(T0), `Stand on ${U.dayName(t.day)}. ${sun.alt > 75 ? 'The Sun is so high that your shadow is very short.' : `${Math.abs(Math.round((S.minutes / 60 - T0) * 60))} minutes ${S.minutes / 60 >= T0 ? 'behind' : 'ahead of'} the clock today.`}`);
  }

  // The light clock is seen as its user sees it: the back of the tracing paper. Below, one slit in section.
  function drawLight(W, H, t) {
    const c = made.d, film = c.films.find((f) => !f.group.days || f.group.days.includes(t.day)) ?? c.films[0];
    if (!reader || readerFilm !== film) { reader = U.lightReader(U.toSVG(c.A), U.toSVG(film.sheet), c.spec); readerFilm = film; }
    const sun = t.sun, r = sun.alt > 0 ? reader(sun.dir) : { dots: Array.from({ length: 7 }, () => new Float64Array(U.COLS)), lamp: 0, dark: true };
    ctx.fillStyle = css(mix([14, 18, 38], [44, 52, 86], lightLevel(sun.alt))); ctx.fillRect(0, 0, W, H);
    const top = Math.max(96, H * 0.17), secH = Math.min(230, H * 0.28), bottom = H - 96 - secH, w = Math.min(W - 48, (bottom - top) * c.W / c.H), px = w / c.W, h = c.H * px, x0 = (W - w) / 2, y0 = top + (bottom - top - h) / 2;
    ctx.fillStyle = css(mix([24, 28, 50], [92, 100, 134], lightLevel(sun.alt))); ctx.fillRect(x0 - 8, y0 - 8, w + 16, h + 16); ctx.fillStyle = css(mix([18, 22, 42], [66, 73, 106], lightLevel(sun.alt))); ctx.fillRect(x0, y0, w, h);
    const cw = c.pitch * px, rh = c.row * px, slitTop = c.films[0].sheet.items.find((i) => i.cls === 'window').lines, yTop = Math.max(...slitTop.flat().map((p) => p[1])), cy = y0 + (c.H / 2 - yTop) * px, cx = x0 + (w - U.COLS * cw) / 2;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const glow = (x, y, ww, hh, v) => { const g = ctx.createLinearGradient(x, 0, x + ww, 0); g.addColorStop(0, `rgba(255,214,130,${0.12 * v})`); g.addColorStop(0.5, `rgba(255,240,200,${v})`); g.addColorStop(1, `rgba(255,214,130,${0.12 * v})`); ctx.fillStyle = g; ctx.fillRect(x, y, ww, hh); };
    for (let row = 0; row < 7; row++) for (let col = 0; col < U.COLS; col++) { const v = r.dots[row][col]; if (v > 0.01) glow(cx + col * cw, cy + row * rh, cw, rh + 0.5, Math.min(1, v * 1.15)); }
    const lampY = Math.min(...film.sheet.items.filter((i) => i.cls === 'window').at(-1).lines[0].map((p) => p[1])); if (r.lamp > 0.01) glow(x0 + w / 2 - cw * 0.5, y0 + (c.H / 2 - lampY) * px - rh, cw, rh, r.lamp);
    ctx.restore();

    // section through one slit
    const steps = film.steps, sx = W / 2, unit = Math.min(W * 0.4, 420) / c.reach, ya = H - 90 - secH * 0.72, yb = H - 90 - secH * 0.2, south = c.spec.lat < 0 ? -1 : 1;
    ctx.lineWidth = 5; ctx.strokeStyle = '#0a0d1e'; for (const [a, b] of [[-c.reach * unit - 20, -4], [4, c.reach * unit + 20]]) { ctx.beginPath(); ctx.moveTo(sx + a, ya); ctx.lineTo(sx + b, ya); ctx.stroke(); }
    const off = sun.alt > 0 && !r.dark ? Math.tan(sun.H * RAD) * c.spec.gap * south : null, live = off !== null && Math.abs(off) <= c.reach;
    ctx.font = '12px "Avenir Next","Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    let edge = -Infinity;
    for (const st of [...steps].sort((a, b) => a.x0 - b.x0)) {
      const a = sx + Math.min(st.x0, st.x1) * unit, b = sx + Math.max(st.x0, st.x1) * unit, here = live && off * unit + sx >= a && off * unit + sx < b;
      ctx.fillStyle = here ? '#ffd98a' : '#7d88b4'; ctx.fillRect(a + 1, yb - 3, b - a - 2, 6);
      const tw = ctx.measureText(st.text.trim()).width; if ((a + b) / 2 - tw / 2 > edge + 6) { ctx.fillStyle = here ? '#fff' : '#b8c1e0'; ctx.fillText(st.text.trim(), (a + b) / 2, yb + 10); edge = (a + b) / 2 + tw / 2; }
    }
    if (live) { const dx = off * unit, k = (ya - (H - 90 - secH)) / (yb - ya); ctx.strokeStyle = 'rgba(255,226,150,.95)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(sx - dx * k, ya - (yb - ya) * k); ctx.lineTo(sx + dx, yb); ctx.stroke(); }
    ctx.fillStyle = '#b8c1e0'; ctx.textAlign = 'left'; const lx = Math.max(16, sx - c.reach * unit - 20); if (W > 560) { ctx.fillText('Film A: a slit', lx, ya - 20); ctx.fillText('Film B: a window for each step', lx, yb - 24); }

    const got = U.readLetters(r.dots), which = c.films.length > 1 ? `Using film ${film.id}, for ${film.group.ranges.join(', ')}. ` : '';
    if (sun.alt <= 0) return say(null, 'The Sun is down.');
    if (r.dark) return say(null, 'The Sun is behind the frame.');
    if (r.lamp < 0.5) return say(null, 'The bar under the digits is dark: outside the clock\'s hours, so ignore the digits.');
    say(got.includes(null) ? '--:--' : got.join('').trim(), which + (got.includes(null) ? 'A digit is changing.' : ''));
  }

  function say(reading, note) { $('hud-dial').innerHTML = reading ? lettering(reading, 42) : lettering('-', 42); $('hud-note').textContent = note; }

  function draw() {
    if (drawn) return; drawn = true;
    requestAnimationFrame(() => {
      drawn = false;
      const box = canvas.getBoundingClientRect(), q = Math.min(2, devicePixelRatio || 1), W = box.width, H = box.height; if (!W || !H) return;
      if (canvas.width !== Math.round(W * q) || canvas.height !== Math.round(H * q)) { canvas.width = Math.round(W * q); canvas.height = Math.round(H * q); }
      ctx.setTransform(q, 0, 0, q, 0, 0); ctx.clearRect(0, 0, W, H);
      const t = moment(); $('hud-clock').innerHTML = lettering(U.hm(S.minutes / 60), 42);
      $('time-out').textContent = U.hm(S.minutes / 60); $('date-out').textContent = U.dayName(t.day); $('hud-name').textContent = { dial: 'Dial reads', light: 'Light spells', garden: 'Your shadow says' }[S.mode];
      shadeTrack(t);
      if (!made) { sky(W, H, 30, H); return say(null, 'Nothing to show yet. See the message beside the form.'); }
      ({ dial: drawDial, light: drawLight, garden: drawGarden })[made.kind](W, H, t);
    });
  }
  function shadeTrack(t) {                                                     // the time slider shows when it is light
    const stops = []; for (let i = 0; i <= 24; i++) { const a = U.sunAt(t.ms + (i * 60 - S.minutes) * 60000, +S.lat || 0, +S.lon || 0).alt; stops.push(`${css(mix([40, 48, 96], [255, 214, 120], (a + 4) / 12))} ${(i / 24 * 100).toFixed(1)}%`); }
    $('time').style.setProperty('--track', `linear-gradient(90deg, ${stops.join(',')})`);
  }

  // ---- controls

  const FIELDS = ['lat', 'lon', 'zone', 'name', 'facing', 'tilt', 'dtime', 'half', 'width', 'height', 'step', 'thickness', 'ltime', 'lstep', 'gap', 'slit', 'h12', 'say', 'size', 'gtime'];
  const INTRO = { dial: 'A dial for one surface at one place, with its gnomon.', light: 'No pointer. Sunlight falls through two printed films and spells the time.', garden: 'Marks on the ground. You stand on the date and your shadow points to the hour.' };
  function show() {
    for (const k of FIELDS) if (document.activeElement !== $(k)) $(k).value = S[k];
    $('facing-out').textContent = `${S.facing}° ${U.bearing(+S.facing)}`; $('tilt-out').textContent = `${S.tilt}°${+S.tilt === 0 ? ' flat' : +S.tilt === 90 ? ' upright' : ''}`;
    for (const f of document.querySelectorAll('[data-for]')) f.hidden = f.dataset.for !== S.mode;
    for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-selected', b.dataset.mode === S.mode);
    $('half-row').hidden = S.dtime !== 'clock'; $('thick-row').hidden = S.dtime === 'clock'; $('step').disabled = S.dtime === 'clock' && S.half === 'both';
    $('intro').textContent = INTRO[S.mode]; $('time').value = S.minutes; $('date').value = S.day;
    const p = U.PLACES.find((x) => x.lat === +S.lat && x.lon === +S.lon && x.zone === S.zone); $('place').value = p ? p.name : '';
  }
  const change = () => { show(); design(); };
  $('place').append(new Option('My own coordinates', ''), ...U.PLACES.map((p) => p.name).sort().map((n) => new Option(n, n)));
  try { $('zones').append(...Intl.supportedValuesOf('timeZone').map((z) => new Option(z))); } catch { /* older browser: type it */ }
  $('place').addEventListener('change', (e) => { const p = U.PLACES.find((x) => x.name === e.target.value); if (!p) return; const flip = p.lat * S.lat < 0; Object.assign(S, p); if (flip) S.facing = (540 - S.facing) % 360; change(); });
  for (const k of FIELDS) $(k).addEventListener('input', (e) => { S[k] = e.target.value; change(); });
  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => { S.mode = b.dataset.mode; Object.assign(cam, { yaw: 0, pitch: 0, zoom: 1 }); change(); });
  $('presets').addEventListener('click', (e) => { const v = e.target.dataset.tilt; if (v === undefined) return; S.tilt = v === 'lat' ? Math.round(Math.abs(S.lat)) : +v; if (v === 'lat' || +v === 0) S.facing = S.lat < 0 ? 0 : 180; Object.assign(cam, { yaw: 0, pitch: 0, zoom: 1 }); change(); });
  $('form').addEventListener('submit', (e) => e.preventDefault());
  $('time').addEventListener('input', (e) => { S.minutes = +e.target.value; draw(); }); $('date').addEventListener('input', (e) => { S.day = +e.target.value; draw(); });
  let last = 0;
  const run = (ts) => { if (!playing) return; if (last) { S.minutes = (S.minutes + (ts - last) * 0.06) % 1440; $('time').value = S.minutes; draw(); } last = ts; requestAnimationFrame(run); };
  $('play').addEventListener('click', () => { playing = !playing; last = 0; $('play').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;'; $('play').setAttribute('aria-label', playing ? 'Stop' : 'Run the day'); requestAnimationFrame(run); });

  let grab = null;
  canvas.addEventListener('pointerdown', (e) => { grab = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!grab) return; cam.yaw += (e.clientX - grab[0]) * 0.35; cam.pitch += (e.clientY - grab[1]) * 0.3; limit(); grab = [e.clientX, e.clientY]; draw(); });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { grab = null; });
  const limit = () => { const wall = S.mode === 'dial' && S.tilt > 45; if (wall) cam.yaw = Math.max(-100, Math.min(45, cam.yaw)); cam.pitch = Math.max(-45, Math.min(50, cam.pitch)); };
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.zoom = Math.max(0.5, Math.min(3, cam.zoom * Math.exp(-e.deltaY * 0.001))); draw(); }, { passive: false });
  canvas.addEventListener('keydown', (e) => { const m = { ArrowLeft: ['yaw', -6], ArrowRight: ['yaw', 6], ArrowUp: ['pitch', 5], ArrowDown: ['pitch', -5] }[e.key]; if (!m) return; e.preventDefault(); cam[m[0]] += m[1]; limit(); draw(); });
  new ResizeObserver(draw).observe(canvas);

  // ---- files and proof

  const give = (name, data, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  $('pdf').addEventListener('click', () => give(`umbra-${made.kind}.pdf`, U.toPDF(made.sheets, { notes: made.notes }), 'application/pdf'));
  $('svg').addEventListener('click', async () => { for (const s of made.sheets) { give(`umbra-${s.name}.svg`, U.toSVG(s), 'image/svg+xml'); await new Promise((r) => setTimeout(r, 200)); } });
  const mins = (v) => (Math.abs(v) < 1 ? `${Math.round(Math.abs(v) * 60)} seconds` : `${Math.abs(v).toFixed(1)} minutes`);
  $('check').addEventListener('click', () => {
    $('proof').textContent = 'Reading the files back through a year of sunshine...'; $('check').disabled = true;
    setTimeout(() => {
      try {
        const d = made.d, s = d.spec, svg = made.sheets.map(U.toSVG);
        if (made.kind === 'light') { const r = U.proveClock(svg[0], d.films.map((f, i) => ({ svg: svg[i + 1], days: f.group.days })), s, (m) => U.caption(s, m), { everyDays: 25, everyMinutes: 5 }), p = (v) => `${(100 * v / r.tried).toFixed(0)}%`, lies = r.list.filter((x) => x.err === 999).length; $('proof').textContent = `Tried ${r.tried} moments with the bar lit: ${p(r.count.right)} right, ${p(r.count.fading)} with a digit changing, ${p(r.count.wrong - lies)} one step early or late, ${lies} nonsense.`; } else {
          const r = made.kind === 'dial' ? U.proveDial(svg[0], svg[1], s, { everyDays: 15 }) : U.proveGarden(svg[0], s, d.scale);
          $('proof').textContent = `Read ${r.read + r.marks.read} times through the year. On the marks: never more than ${mins(r.marks.worst.err)} off. Judging by eye between marks: typically within ${mins(r.typical)}.`;
        }
      } catch (e) { $('proof').textContent = `The check failed: ${e.message}`; }
      $('check').disabled = false;
    }, 30);
  });

  // ---- wall finder

  let found = null;
  $('ask-wall').addEventListener('click', () => { if (!$('readings').value) $('readings').placeholder = `${U.thisYear()}-05-04 10:15  -62  -118\n${U.thisYear()}-05-04 13:00  45  -140`; $('wall').showModal(); });
  $('solve').addEventListener('click', () => {
    found = null; $('use').hidden = true;
    try {
      const readings = $('readings').value.split('\n').map((l, i) => [l.trim(), i]).filter(([l]) => l).map(([l, i]) => { const m = /^(\d{4})-(\d\d?)-(\d\d?)[\s,]+(\d\d?):(\d\d)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)$/.exec(l); if (!m || +m[4] > 23 || +m[5] > 59) throw new Error(`Line ${i + 1} should look like 2027-05-04 10:15 -62 -118`); return { ms: U.fromClock(+m[1], +m[2], +m[3], +m[4] + m[5] / 60, S.zone), x: +m[6], y: +m[7], name: `on line ${i + 1}` }; });
      found = U.findWall({ place: place(), pin: +$('pin').value, readings, plumb: $('plumb').checked });
      $('wall-out').textContent = `It faces ${found.facing.toFixed(1)}° (${U.bearing(found.facing)}) and tilts ${found.tilt.toFixed(1)}°. ${found.warnings.join(' ')}`; $('use').hidden = false;
    } catch (e) { $('wall-out').textContent = e.message; }
  });
  $('use').addEventListener('click', () => { S.facing = +found.facing.toFixed(1) % 360; S.tilt = +found.tilt.toFixed(1); $('wall').close(); change(); });

  change();
  globalThis.studio = { S, change, draw, get made() { return made; } };
})();
