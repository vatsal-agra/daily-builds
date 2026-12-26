// Pictures: the juggler as simple shapes, frames as pixels, and ladder diagrams.
import { digit } from './notation.js';
import { flightBeats } from './physics.js';

export const BALL_COLOURS = ['#ff5a3c', '#ffc531', '#2fc4b2', '#5b8cff', '#e86bd0', '#8bd450', '#ff9a5a', '#a98bff', '#57d3ff', '#f7859b', '#c9b458', '#6fd49a'];
export const ballColour = (i) => BALL_COLOURS[i % BALL_COLOURS.length];

/** World point -> view plane (metres), with depth. One juggler is seen straight on. */
export function viewOf(m, yaw = null) {
  const a = yaw ?? (m.pattern.jugglers > 1 ? 1.15 : 0);
  const pitch = m.pattern.jugglers > 1 ? 0.16 : 0;
  const c = Math.cos(a); const s = Math.sin(a); const cp = Math.cos(pitch); const sp = Math.sin(pitch);
  return ([x, y, z]) => { const u = x * c + z * s; const w = -x * s + z * c; return [u, y * cp + w * sp, w * cp - y * sp]; };
}

/** Shapes to draw at time t: { bodies: capsules and head, hands, balls } in view metres. */
export function scene(m, t, view = viewOf(m)) {
  const out = { limbs: [], heads: [], hands: [], balls: [] };
  m.bodies.forEach((b, j) => {
    const w = (x, y, z) => [b.x + x * b.cos + z * b.sin, y, b.z - x * b.sin + z * b.cos];
    const back = -0.3;
    out.heads.push({ p: view(w(0, 1.66, back)), r: 0.105 });
    out.limbs.push({ a: view(w(-0.17, 1.42, back)), b: view(w(0.17, 1.42, back)), r: 0.05, body: true });
    out.limbs.push({ a: view(w(0, 1.4, back)), b: view(w(0, 0.98, back)), r: 0.085, body: true });
    out.limbs.push({ a: view(w(-0.05, 0.92, back)), b: view(w(-0.13, 0.1, back)), r: 0.055, body: true });
    out.limbs.push({ a: view(w(0.05, 0.92, back)), b: view(w(0.13, 0.1, back)), r: 0.055, body: true });
    for (const hand of [0, 1]) {
      const side = hand === 0 ? 1 : -1; const h = m.handAt(j, hand, t);
      const local = [(h[0] - b.x) * b.cos - (h[2] - b.z) * b.sin, h[1] - 0.045, (h[0] - b.x) * b.sin + (h[2] - b.z) * b.cos];
      const sh = [side * 0.19, 1.4, back];
      // Two-bone arm with the elbow pushed out and down.
      const d = local.map((q, k) => q - sh[k]); const D = Math.hypot(...d); const L = Math.max(0.31, D / 2 + 0.005);
      const off = Math.sqrt(Math.max(0, L * L - (D * D) / 4)); const n = d.map((q) => q / D);
      let o = [side * 0.55, -0.83, 0]; const dot = o[0] * n[0] + o[1] * n[1] + o[2] * n[2];
      o = o.map((q, k) => q - dot * n[k]); const ol = Math.hypot(...o) || 1;
      const el = sh.map((q, k) => q + d[k] / 2 + (o[k] / ol) * off);
      out.limbs.push({ a: view(w(...sh)), b: view(w(...el)), r: 0.036, body: false });
      out.limbs.push({ a: view(w(...el)), b: view(w(...local)), r: 0.029, body: false });
      out.hands.push({ p: view(w(...local)), r: 0.045 });
    }
  });
  m.balls.forEach((b, i) => out.balls.push({ p: view(m.ballAt(i, t)), r: m.options.radius, id: b.id, orbit: b.orbit }));
  out.balls.sort((p, q) => q.p[2] - p.p[2]);
  return out;
}

/** Box, in view metres, that holds the whole motion. */
export function frameBox(m, view = viewOf(m)) {
  let x0 = Infinity; let x1 = -Infinity; let y1 = 1.85; let y0 = m.pattern.jugglers > 1 ? 0 : 0.62;
  const N = 160; const span = Math.max(m.period, ...m.paths.map((p) => p.length));
  for (let k = 0; k < N; k++) {
    const s = scene(m, (span * k) / N, view);
    for (const c of [...s.balls, ...s.hands, ...s.heads]) { x0 = Math.min(x0, c.p[0] - c.r); x1 = Math.max(x1, c.p[0] + c.r); y1 = Math.max(y1, c.p[1] + c.r); y0 = Math.min(y0, c.p[1] - c.r); }
  }
  return { x0: Math.min(x0, -0.55) - 0.08, x1: Math.max(x1, 0.55) + 0.08, y0, y1: y1 + 0.1 };
}

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Render frames to indexed pixels for the GIF writer. */
export function renderFrames(m, { height = 360, fps = 50, seconds = null, background = '#13212b' } = {}) {
  const view = viewOf(m); const box = frameBox(m, view);
  const scale = height / (box.y1 - box.y0); const width = Math.min(1200, Math.round((box.x1 - box.x0) * scale));
  // The loop must close: whole cycles, and colours too if that stays short.
  const orbits = m.pattern.orbits.map((o) => o.balls); const g = (x, y) => (y ? g(y, x % y) : x);
  const lcm = orbits.reduce((x, y) => (x * y) / g(x, y), 1);
  const perBall = lcm * m.period <= 7;
  const loop = m.period * (perBall ? lcm : 1);
  const loops = Math.max(1, Math.round((seconds ?? 0) / loop) || 1);
  const n = Math.max(1, Math.round(loop * loops * fps));
  if (n > 1500) throw new Error('That animation would be too long; choose fewer seconds.');
  const bg = rgb(background); const body = rgb('#2b4252'); const arm = rgb('#54758a'); const hand = rgb('#a9bfca');
  const mix = (a, b, f) => a.map((q, i) => Math.round(q + (b[i] - q) * f));
  const LV = 6; const palette = [bg];
  const ramp = (c, from = bg) => { const at = palette.length; for (let k = 1; k <= LV; k++) palette.push(mix(from, c, k / LV)); return at; };
  const colours = [body, arm, hand].map((c) => ramp(c));
  const nBalls = perBall ? m.balls.length : m.pattern.orbits.length;
  const ballRamp = Array.from({ length: Math.min(nBalls, BALL_COLOURS.length) }, (_, i) => ramp(rgb(BALL_COLOURS[i])));
  const frames = [];
  const X = (u) => (u - box.x0) * scale; const Y = (v) => (box.y1 - v) * scale;
  for (let f = 0; f < n; f++) {
    const px = new Uint8Array(width * height); const s = scene(m, (loop * loops * f) / n, view);
    const plot = (x0, x1, y0, y1, dist, at) => {
      for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(height - 1, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, Math.ceil(x1)); x++) {
        const cover = Math.round(Math.max(0, Math.min(1, 0.5 - dist(x + 0.5, y + 0.5))) * LV);
        // Partly covered pixels never overwrite another shape: the palette has no such mix.
        if (cover === LV || (cover > 0 && px[y * width + x] === 0)) px[y * width + x] = at + cover - 1;
      }
    };
    const disc = (p, r, at) => { const cx = X(p[0]); const cy = Y(p[1]); const R = r * scale; plot(cx - R - 1, cx + R + 1, cy - R - 1, cy + R + 1, (x, y) => Math.hypot(x - cx, y - cy) - R, at); };
    const rod = (l, at) => {
      const ax = X(l.a[0]); const ay = Y(l.a[1]); const dx = X(l.b[0]) - ax; const dy = Y(l.b[1]) - ay; const R = l.r * scale; const q = dx * dx + dy * dy || 1;
      plot(Math.min(ax, ax + dx) - R - 1, Math.max(ax, ax + dx) + R + 1, Math.min(ay, ay + dy) - R - 1, Math.max(ay, ay + dy) + R + 1, (x, y) => { const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / q)); return Math.hypot(x - ax - u * dx, y - ay - u * dy) - R; }, at);
    };
    s.limbs.filter((l) => l.body).forEach((l) => rod(l, colours[0]));
    s.heads.forEach((h) => disc(h.p, h.r, colours[0]));
    s.limbs.filter((l) => !l.body).forEach((l) => rod(l, colours[1]));
    s.hands.forEach((h) => disc(h.p, h.r, colours[2]));
    s.balls.forEach((b) => disc(b.p, b.r, ballRamp[(perBall ? b.id : b.orbit) % ballRamp.length]));
    frames.push(px);
  }
  return { width, height, palette, frames, delay: 100 / fps, metresPerPixel: 1 / scale };
}

/**
 * Ladder diagram geometry: time runs right, one line per hand, one curve per throw.
 * Returned as data so that the studio can make the curves clickable.
 */
export function ladder(c, { beats = null, unit = 46, lane = 74, dwell = 1.3 } = {}) {
  const total = beats ?? Math.min(60, Math.max(c.cycle, Math.ceil(12 / c.cycle) * c.cycle));
  const left = 46; const top = 26; const rows = c.jugglers * 2;
  const y = (j, hand) => top + (j * 2 + (hand === 1 ? 0 : 1)) * lane;
  const x = (b) => left + b * unit;
  const curves = []; const marks = [];
  for (const t of c.throws) for (let m = Math.floor(-c.maxHeight / c.cycle) - 1; t.beat + m * c.cycle < total; m++) {
    const b = t.beat + m * c.cycle; const e = b + t.h; if (e <= 0) continue;
    const x0 = x(b); const x1 = x(e); const y0 = y(t.j, t.hand); const y1 = y(t.toJ, t.toHand);
    let d;
    if (t.hold) d = `M${x0} ${y0}L${x1} ${y1}`;
    else if (y0 === y1) { const bow = (t.hand === 1 ? 1 : -1) * Math.min(lane * 0.8, 10 + 9 * t.h); d = `M${x0} ${y0}C${x0 + unit * 0.5} ${y0 + bow} ${x1 - unit * 0.5} ${y0 + bow} ${x1} ${y1}`; } else d = `M${x0} ${y0}C${x0 + (x1 - x0) * 0.35} ${y0} ${x1 - (x1 - x0) * 0.35} ${y1} ${x1} ${y1}`;
    // Which ball: orbit plus how many cycles in.
    const orb = t.orbit; let run = 0; for (const id of orb.throws) { if (id === t.id) break; run += c.throws[id].h; }
    const start = c.throws[orb.throws[0]].beat;
    const k = (((b - start - run) / c.cycle) % orb.balls + orb.balls) % orb.balls;
    curves.push({ id: t.id, copy: m, beat: b, d, ball: orb.firstBall + Math.round(k), hold: t.hold, text: digit(t.h), h: t.h, air: t.hold ? 0 : flightBeats(t.h, dwell), x0, y0, x1, y1 });
  }
  for (let b = 0; b <= total; b += c.sync ? 2 : 1) {
    for (let j = 0; j < c.jugglers; j++) for (const hand of c.sync ? [1, 0] : [b % 2]) {
      const k = b % c.cycle; const list = c.throws.filter((t) => t.beat === k && t.j === j && t.hand === hand).map((t) => digit(t.h) + (c.sync && t.toHand !== t.hand && t.toJ === t.j ? 'x' : '') + (t.toJ !== t.j ? 'p' : ''));
      marks.push({ x: x(b), y: y(j, hand), beat: b, up: hand === 1, text: b < total ? list.join('') || '0' : '' });
    }
  }
  return { width: x(total) + 20, height: top * 2 + (rows - 1) * lane, left, unit, total, curves, marks, lanes: Array.from({ length: rows }, (_, i) => ({ y: top + i * lane, name: (c.jugglers > 1 ? `${Math.floor(i / 2) + 1} ` : '') + (i % 2 ? 'R' : 'L') })) };
}

export function ladderSVG(c, options = {}) {
  const l = ladder(c, options); const e = (n) => Math.round(n * 100) / 100;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${e(l.width)} ${e(l.height)}" width="${e(l.width)}" height="${e(l.height)}" font-family="system-ui, sans-serif">`,
    `<title>Ladder diagram</title><rect width="100%" height="100%" fill="#f6f8f9"/>`, `<defs><clipPath id="c"><rect x="${l.left}" y="0" width="${e(l.total * l.unit)}" height="${e(l.height)}"/></clipPath></defs>`];
  for (const q of l.lanes) parts.push(`<line x1="${l.left}" x2="${e(l.left + l.total * l.unit)}" y1="${q.y}" y2="${q.y}" stroke="#b9c6ce"/><text x="12" y="${q.y + 5}" font-size="14" fill="#425663">${q.name}</text>`);
  parts.push('<g clip-path="url(#c)">');
  for (const q of l.curves) parts.push(`<path d="${q.d}" fill="none" stroke="${ballColour(q.ball)}" stroke-width="${q.hold ? 5 : 2.6}"${q.hold ? ' stroke-opacity=".55"' : ''}/>`);
  parts.push('</g>');
  for (const q of l.marks) parts.push(`<circle cx="${q.x}" cy="${q.y}" r="3" fill="#17242d"/><text x="${q.x}" y="${q.y + (q.up ? -9 : 19)}" font-size="13" text-anchor="middle" fill="#17242d">${q.text}</text>`);
  return parts.join('\n') + '\n</svg>\n';
}
