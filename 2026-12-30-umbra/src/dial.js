// A sundial for any flat surface: hour lines, date lines, and the gnomon that goes with them.
import { RAD, thisYear, DAY, TILT, dot, cross, sunDir, sunAt, solar, surface, yearOffsets, dayName, checkPlace, checkRange, hm } from './sun.js';
import { text, textBox, textWidth, overlap, roman } from './font.js';
import { sheet, add, rect, circle } from './sheet.js';

export const DIAL_DEFAULTS = {
  name: '', facing: null, tilt: 0, width: 180, height: 180, time: 'solar', step: 15, half: 'both', gnomon: 'auto', thickness: 3,
  tall: null, numerals: 'auto', year: thisYear(), title: '',
};
const GRAZE = Math.sin(2 * RAD);          // light flatter than this along the surface makes no usable shadow

/** Cuts polylines to a rectangle [x0, y0, x1, y1]. */
export function clip(lines, [x0, y0, x1, y1]) {
  const out = [];
  for (const l of lines) {
    let run = null;
    for (let i = 1; i < l.length; i++) {
      const [a, b] = [l[i - 1], l[i]], dx = b[0] - a[0], dy = b[1] - a[1];
      let t0 = 0, t1 = 1;
      for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
        if (p === 0) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
      }
      if (t0 > t1) { run = null; continue; }
      const at = (t) => [a[0] + t * dx, a[1] + t * dy];
      if (!run || t0 > 0) { run = [at(t0)]; out.push(run); }
      run.push(at(t1));
      if (t1 < 1) run = null;
    }
  }
  return out.filter((l) => l.length > 1 && l.some((p) => Math.hypot(p[0] - l[0][0], p[1] - l[0][1]) > 1e-6));
}

export function checkDial(input) {
  const s = { ...DIAL_DEFAULTS, ...input };
  checkPlace(s);
  if (s.facing === null) s.facing = s.lat < 0 ? 0 : 180;
  checkRange('facing', s.facing, -360, 360); s.facing = ((s.facing % 360) + 360) % 360;
  checkRange('tilt', s.tilt, 0, 180);
  checkRange('width', s.width, 60, 5000); checkRange('height', s.height, 60, 5000);
  checkRange('thickness', s.thickness, 0.1, 50); checkRange('year', s.year, 1950, 2100);
  if (s.tall !== null) checkRange('gnomon height', s.tall, 1, 5000);
  if (![60, 30, 15, 10, 5].includes(s.step)) throw new Error('step must be 60, 30, 15, 10 or 5 minutes');
  const pick = (name, v, list) => { if (!list.includes(v)) throw new Error(`${name} must be one of: ${list.join(', ')}`); };
  pick('time', s.time, ['solar', 'zone', 'clock']); pick('half', s.half, ['both', 'dec-jun', 'jun-dec']);
  pick('gnomon', s.gnomon, ['auto', 'plate', 'pin']); pick('numerals', s.numerals, ['auto', 'roman', 'arabic']);
  return s;
}

class NoRoom extends Error {}
export function makeDial(input) {
  try { return draw(input); } catch (e) {
    if (!(e instanceof NoRoom) || (input.gnomon ?? 'auto') !== 'auto') throw e;
    const d = draw({ ...input, gnomon: 'pin' });
    d.notes.unshift('A gnomon plate does not fit here, so the gnomon is a pin.');
    return d;
  }
}

function draw(input) {
  const s = checkDial(input), f = surface(s.facing, s.tilt), notes = [];
  const pole = [0, Math.cos(s.lat * RAD), Math.sin(s.lat * RAD)], lean = dot(pole, f.n);
  const d = lean < 0 ? pole.map((v) => -v) : pole;                 // along the style, away from the surface
  const styleAngle = Math.asin(Math.min(1, Math.abs(lean))) / RAD;
  const offsets = yearOffsets(s.year, s.zone), shift = s.time === 'solar' ? 0 : s.lon - offsets.standard / 4;
  if (s.time === 'clock' && s.half === 'both' && s.step < 60) { s.step = 60; notes.push('Clock time with both halves of the year on one plate has hour loops only. Use one half per plate for finer marks.'); }
  if (s.time !== 'clock') s.half = 'both';
  let kind = s.gnomon === 'auto' ? (s.time === 'clock' ? 'pin' : 'plate') : s.gnomon;
  if (kind === 'plate' && s.time === 'clock') { kind = 'pin'; notes.push('Clock time is read from a single point, so the gnomon is a pin.'); }
  if (kind === 'plate' && styleAngle > 80) { kind = 'pin'; notes.push('The style stands almost straight out of this surface, so the gnomon is a pin.'); }

  // shadow of a point at height h above the plate, relative to its foot; null when the Sun is no use
  const cast = (v, h = 1) => { const n = dot(v, f.n); return n > GRAZE && v[2] > 0.008 ? [-h * dot(v, f.x) / n, -h * dot(v, f.y) / n] : null; };
  const decs = Array.from({ length: 25 }, (_, i) => TILT * Math.sin((i / 24 - 0.5) * Math.PI));

  // in-plane direction of the style and its perpendicular
  let u = [dot(d, f.x), dot(d, f.y)]; const ul = Math.hypot(...u);
  u = ul > 1e-6 ? u.map((v) => v / ul) : [0, 1];
  const w = [-u[1], u[0]], W = [0, 1, 2].map((i) => w[0] * f.x[i] + w[1] * f.y[i]);
  const heel = styleAngle > 0.5 ? -1 / Math.tan(styleAngle * RAD) : -Infinity;   // where the style meets the surface, per unit height

  // ---- size: the tallest gnomon whose shadow tip stays on the plate for most of the usable year
  const cloud = [];
  for (let day = 0; day < 365; day += 7) {
    if (s.half !== 'both' && (day > 172 && day < 355) === (s.half === 'dec-jun')) continue;
    const dec = solar(Date.UTC(s.year, 0, 1 + day, 12)).dec;
    for (let H = -180; H < 180; H += 2.5) { const v = sunDir(s.lat, H, dec), p = v[2] > Math.sin(4 * RAD) && dot(v, f.n) > Math.sin(6 * RAD) && cast(v); if (p) cloud.push(p); }
  }
  if (cloud.length < (s.half === 'both' ? 30 : 15)) throw new Error('the Sun hardly ever reaches this surface, so no dial will work there');
  const sunny = Math.round(cloud.length * 7 / 6);                       // hours a year: samples are 7 days and 10 minutes apart
  if (sunny < 400) notes.push(`The Sun usefully reaches this surface for only about ${sunny} hours ${s.half === 'both' ? 'a year' : 'in this half of the year'}.`);
  const band = 0.085 * Math.min(s.width, s.height), IW = s.width - 2 * band, IH = s.height - 2 * band;
  const cut = kind === 'plate' ? 0.16 : 0.07, q = (i, p) => { const v = cloud.map((c) => c[i]).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
  const must = [[0, 0]];
  if (kind === 'plate') must.push(u.map((v) => v * Math.max(heel, -2.2)));
  const lo = [0, 1].map((i) => Math.min(q(i, cut), ...must.map((m) => m[i]))), hi = [0, 1].map((i) => Math.max(q(i, 1 - cut), ...must.map((m) => m[i])));
  const room = 0.96, h = s.tall ?? Math.floor(10 * Math.min(IW * room / (hi[0] - lo[0]), IH * room / (hi[1] - lo[1]))) / 10;
  const inner = [-IW / 2, -IH / 2, IW / 2, IH / 2];
  const Q = [0, 1].map((i) => { const c = -h * (lo[i] + hi[i]) / 2, m = inner[i + 2] - 0.04 * Math.min(IW, IH); const e = [must[0][i], must.at(-1)[i]].map((v) => v * h), a = -m - Math.min(...e), b = m - Math.max(...e); return a > b ? (a + b) / 2 : Math.max(a, Math.min(b, c)); });
  const inside = (p) => p[0] >= inner[0] && p[0] <= inner[2] && p[1] >= inner[1] && p[1] <= inner[3];
  let on = 0; for (const c of cloud) if (inside([Q[0] + h * c[0], Q[1] + h * c[1]])) on++;
  const coverage = on / cloud.length;

  // Which edge of the gnomon plate draws the reading edge of the shadow: the one away from the Sun.
  const t2 = kind === 'plate' ? s.thickness / 2 : 0;
  const edge = (v) => -Math.sign(dot(v, W)) * t2;
  const tip = (v, side = edge(v)) => { const p = cast(v, h); return p && [Q[0] + p[0] + side * w[0], Q[1] + p[1] + side * w[1]]; };

  // ---- hour lines
  const hours = [], arabic = s.numerals === 'arabic' || (s.numerals === 'auto' && s.time !== 'solar');
  const numeral = (T) => (arabic ? String(Math.round(T) % 24) : roman((Math.round(T) + 11) % 12 + 1));
  const times = Array.from({ length: 1440 / s.step }, (_, k) => k * s.step / 60);
  if (kind === 'plate') {
    // When the Sun crosses the plane of the gnomon the reading edge changes sides. Mark both sides of that gap.
    const flip = Math.atan2(-dot(sunDir(s.lat, 0, 0), W), dot(sunDir(s.lat, 90, 0), W)) / RAD;
    for (const H of [flip, flip + 180]) { const T = (((H - shift) / 15 + 12) % 24 + 24) % 24; if (!times.some((t) => Math.abs(t - T) < 1 / 240 || Math.abs(t - T) > 23.99)) times.push(T); }
  }
  for (const T of times) {
    const major = Math.abs(T - Math.round(T)) < 1e-9;
    if (s.time === 'clock') {
      const pts = [];
      for (let day = 0; day <= 365; day++) {
        const ms = Date.UTC(s.year, 0, 1 + day) + (T * 60 - offsets.standard) * 60000, a = sunAt(ms, s.lat, s.lon);
        pts.push({ p: tip(a.dir), rising: solar(ms + DAY / 2).dec > solar(ms - DAY / 2).dec, dec: a.dec, day });
      }
      for (const [half, rising] of [['dec-jun', true], ['jun-dec', false]]) {
        if (s.half !== 'both' && s.half !== half) continue;
        const from = pts.findIndex((x) => x.rising === rising && !pts[(x.day + 365) % 366].rising === rising), runs = [];
        const start = from < 0 ? 0 : from; let run = null;             // walk the half in date order across New Year
        for (let i = 0; i < 366; i++) { const x = pts[(start + i) % 366]; if (x.rising !== rising || !x.p) { run = null; continue; } if (!run) runs.push(run = []); run.push(x.p); }
        const lines = clip(runs, inner);
        if (lines.length) hours.push({ T, major, half, lines });
      }
      continue;
    }
    const H = 15 * (T - 12) + shift, lit = decs.map((dec) => sunDir(s.lat, H, dec)).filter((v) => cast(v));
    if (!lit.length) continue;
    const side = dot(lit[0], W), sides = kind === 'plate' && Math.abs(side) < 2e-3 ? [t2, -t2] : [edge(lit[0])];
    for (const e of sides) {
      let line;
      if (kind === 'pin') line = [tip(lit[0], 0), tip(lit[lit.length - 1], 0)];
      else {                                                          // the whole shadow of the style, run on to the frame
        const v = lit[lit.length >> 1], g = Math.max(-1.5, Number.isFinite(heel) ? heel : -1.5), hb = Math.max(0, 1 + g * Math.tan(styleAngle * RAD));
        const c1 = cast(v, h), c2 = cast(v, h * hb), a = c1, b = [g * h * u[0] + c2[0], g * h * u[1] + c2[1]], L = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, far = 4 * (s.width + s.height + h) / L;
        const back = Number.isFinite(heel) ? (heel >= -1.5 ? 0 : Infinity) : Infinity, at = (k2) => [Q[0] + e * w[0] + b[0] + k2 * (a[0] - b[0]), Q[1] + e * w[1] + b[1] + k2 * (a[1] - b[1])];
        let k0 = back === 0 ? 0 : -far;
        if (back && Number.isFinite(heel)) {                           // the style meets the plate somewhere further back: stop there
          const F = [heel * h * u[0] - b[0], heel * h * u[1] - b[1]]; k0 = Math.max(-far, (F[0] * (a[0] - b[0]) + F[1] * (a[1] - b[1])) / (L * L));
        }
        line = [at(k0), at(far)];
      }
      const lines = clip([line], inner);
      if (lines.length) hours.push({ T, major, half: 'both', lines, edge: Math.sign(e) });
    }
  }
  if (!hours.some((x) => x.major)) throw new Error('no hour line falls on the plate; try a larger plate or a shorter gnomon');

  // ---- date lines
  const dates = [], noonDec = Array.from({ length: 366 }, (_, i) => ({ ms: Date.UTC(s.year, 0, 1 + i, 12), dec: solar(Date.UTC(s.year, 0, 1 + i, 12)).dec }));
  const solstice = noonDec.reduce((a, b) => (b.dec > a.dec ? b : a)), wantUp = s.half !== 'jun-dec', wantDown = s.half !== 'dec-jun';
  for (let m = 0; m <= 6; m++) {
    const a = m === 6 ? solstice : m === 0 ? noonDec[354] : noonDec.find((x) => new Date(x.ms).getUTCMonth() === m - 1 && new Date(x.ms).getUTCDate() === (m === 3 ? 20 : 21));
    const b = m === 0 || m === 6 ? null : noonDec.filter((x) => x.ms > solstice.ms).reduce((p, c) => (Math.abs(c.dec - a.dec) < Math.abs(p.dec - a.dec) ? c : p));
    const label = [wantUp || !b ? dayName(a.ms) : null, wantDown && b ? dayName(b.ms) : null].filter(Boolean).join(' - ');
    const runs = []; let run = null, last = null;
    for (let H = -180; H <= 180; H += 1) {
      const v = sunDir(s.lat, H, a.dec), p = tip(v), side = Math.sign(edge(v));
      if (!p || (last !== null && side !== last)) run = null;
      last = side; if (!p) continue;
      if (!run) runs.push(run = []); run.push(p);
    }
    const lines = clip(runs, inner);
    if (lines.length) dates.push({ dec: a.dec, label, lines, major: m % 3 === 0 });
  }

  // ---- drawing
  const plate = sheet('dial', `${s.name || 'Sundial'}: dial plate`, s.width, s.height), min = Math.min(s.width, s.height), K = min / 200;
  add(plate, 'cut', [rect(-s.width / 2, -s.height / 2, s.width / 2, s.height / 2)], { width: 0.3, close: true });
  add(plate, 'frame', [rect(...inner)], { width: 0.5 * K, close: true });
  const e1 = 0.12 * band; add(plate, 'frame', [rect(-s.width / 2 + e1, -s.height / 2 + e1, s.width / 2 - e1, s.height / 2 - e1)], { width: 0.25 * K, close: true });
  const gnomon = kind === 'plate' ? plateGnomon() : pinGnomon();
  const boxes = [...gnomon.keep], taken = (b) => boxes.some((x) => overlap(x, b)), onPlate = (b) => b.every((p) => Math.abs(p[0]) < s.width / 2 - 1.3 * e1 && Math.abs(p[1]) < s.height / 2 - 1.1 * e1);
  const size = 0.5 * band; let missing = 0;
  for (const x of hours) {
    const min2 = x.T * 60 % 60, data = { t: +x.T.toFixed(5), half: x.half, ...(x.edge ? { edge: x.edge } : {}) };
    let lines = x.lines;
    if (!x.major && kind === 'plate') {                                 // part hours are ticks at the frame end
      const l = lines[0], a = l[l.length - 1], b = l[0], L = Math.hypot(a[0] - b[0], a[1] - b[1]), k = Math.min(1, band * (min2 === 30 ? 1.1 : 0.55) / L);
      lines = [[[a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])], a]];
    }
    add(plate, 'hour', lines, { width: (x.major ? 0.5 : min2 === 30 ? 0.3 : 0.18) * K, grey: x.half === 'jun-dec' && s.half === 'both' ? 0.55 : 0, data });
  }
  const place = (str, at, sz, turn, pad = 0.12 * sz) => { const b = textBox(str, at[0], at[1], sz, turn, pad); if (!onPlate(b) || taken(b)) return false; boxes.push(b); add(plate, 'text', text(str, at[0], at[1], sz, turn), { width: 0.09 * sz }); return true; };
  const byHour = new Map(); for (const x of hours) if (x.major) byHour.set(x.T, [...(byHour.get(x.T) || []), x]);
  const seen = [];
  const inked = hours.flatMap((x) => (x.major || kind === 'pin' ? x.lines : [])), segments = inked.flatMap((l) => l.slice(1).map((p, i) => [l[i], p]));
  const clear = (b) => !segments.some((g) => overlap(g, b));
  const atFrame = (a) => [Math.abs(Math.abs(a[0]) - IW / 2) < 1e-6, Math.abs(Math.abs(a[1]) - IH / 2) < 1e-6];
  for (const [T, group] of byHour) {
    const str = numeral(T), ends = [], mid = group.length > 1 && s.time !== 'clock';
    for (const x of group) for (const l of x.lines) for (const [a, b] of [[l[l.length - 1], l[Math.max(0, l.length - 6)]], [l[0], l[Math.min(l.length - 1, 5)]]]) {
      const L = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; ends.push({ a, dir: [(a[0] - b[0]) / L, (a[1] - b[1]) / L], far: Math.hypot(a[0] - Q[0], a[1] - Q[1]) });
    }
    if (kind === 'plate') ends.splice(1, 1);                             // never number the end at the gnomon's root
    else ends.sort((p, q2) => q2.far - p.far);
    if (mid) ends.unshift({ ...ends[0], a: [0, 1].map((i) => (group[0].lines[0].at(-1)[i] + group[1].lines[0].at(-1)[i]) / 2) });
    const tw = textWidth(str, size) / 2;
    const done = ends.some((e) => {
      const [fx, fy] = atFrame(e.a), sx = Math.sign(e.a[0]), sy = Math.sign(e.a[1]);
      if (fx || fy) {                                                    // on the frame: into the border, sliding along if a neighbour is there
        const slide = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].map((v) => v * size), o = 0.5 * band, fit = fx ? Math.min(1, 0.31 * band / tw) * size : size;
        return (fx ? slide.map((v) => [e.a[0] + sx * o, e.a[1] + v]) : slide.map((v) => [e.a[0] + v, e.a[1] + sy * o])).some((at) => place(str, at, fit, 0, 0.06 * size));
      }
      const away = Math.atan2(e.a[1] - Q[1], e.a[0] - Q[0]);
      return [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].some((turn) => [0.3, 0.6, 1].some((more) => {
        const c = Math.cos(away + turn), n = Math.sin(away + turn), out = Math.abs(c) * tw + Math.abs(n) * size / 2 + more * size, at = [e.a[0] + c * out, e.a[1] + n * out];
        return clear(textBox(str, at[0], at[1], size, 0, 0.1 * size)) && inside(at) && place(str, at, size, 0);
      }));
    });
    if (done) seen.push(T); else missing++;
  }
  if (missing) notes.push(`${missing} hour line${missing > 1 ? 's have' : ' has'} no room for a numeral.`);
  for (const x of dates) {
    add(plate, 'date', x.lines, { width: (x.major ? 0.3 : 0.18) * K, grey: 0.35, data: { dec: x.dec.toFixed(3), label: x.label } });
    const sz = 0.2 * band, W2 = textWidth(x.label, sz), all = x.lines.flatMap((l) => l.map((p, i) => ({ p, l, i }))).filter(({ l, i }) => i > 1 && i < l.length - 2);
    const spots = [0.12, 0.88, 0.2, 0.8, 0.3, 0.7, 0.06, 0.94, 0.4, 0.6, 0.15, 0.85, 0.25, 0.75, 0.09, 0.91, 0.35, 0.65].map((k) => all[Math.floor(k * all.length)]).filter(Boolean);
    [true, false].some((strict) => spots.some(({ p, l, i }) => {
      let t = Math.atan2(l[i + 1][1] - l[i - 1][1], l[i + 1][0] - l[i - 1][0]); if (Math.cos(t) < 0) t += Math.PI;
      const at = [p[0] - Math.sin(t) * sz * 0.95, p[1] + Math.cos(t) * sz * 0.95], a = [at[0] - Math.cos(t) * W2 / 2, at[1] - Math.sin(t) * W2 / 2];
      if (strict && !clear(textBox(x.label, at[0], at[1], sz, t))) return false;
      return inside(at) && inside(a) && inside([2 * at[0] - a[0], 2 * at[1] - a[1]]) && place(x.label, at, sz, t, 0.3 * sz);
    }));
  }
  const lat = `${Math.abs(s.lat).toFixed(2)}° ${s.lat < 0 ? 'S' : 'N'}  ${Math.abs(s.lon).toFixed(2)}° ${s.lon < 0 ? 'W' : 'E'}`;
  const tsz = 0.3 * band, yb = s.height / 2 - 0.5 * band;
  for (const str of [s.title || s.name, lat].filter(Boolean)) [[0, -yb], [0, yb], [-IW / 3, -yb], [IW / 3, -yb], [-IW / 3, yb], [IW / 3, yb], [-IW / 4, inner[1] + tsz * 1.5], [IW / 4, inner[1] + tsz * 1.5], [0, inner[3] - tsz * 1.5]].some((at) => (!inside(at) || clear(textBox(str, at[0], at[1], tsz, 0, tsz / 2))) && place(str, at, tsz, 0, tsz * 0.65));

  // ---- gnomon parts
  function plateGnomon() {
    const T = Math.tan(styleAngle * RAD), H = (a) => h + a * T;           // style height at distance a along u from the foot of the tip
    let a0 = Number.isFinite(heel) ? heel * h : -Infinity;
    const lim = clip([[[Q[0], Q[1]], [Q[0] - u[0] * 1e4, Q[1] - u[1] * 1e4]]], inner)[0];
    const reach = lim ? Math.hypot(lim[1][0] - lim[0][0], lim[1][1] - lim[0][1]) - s.thickness : 0;
    a0 = Math.max(a0, -reach, -2.2 * h - 20);
    const a1 = 0.24 * a0, L = a1 - a0, deep = s.thickness;
    if (L < Math.max(10, 6 * s.thickness)) throw new NoRoom('there is no room for the gnomon plate here; use a pin, a thinner sheet or a larger plate');
    const curve = Array.from({ length: 17 }, (_, i) => { const t = i / 16; return [(1 - t) ** 2 * a1 + 2 * t * (1 - t) * a1, 2 * t * (1 - t) * 0.42 * h + t * t * h]; });
    const tabs = [[a0 + 0.14 * L, a0 + 0.5 * L], [a0 + 0.68 * L, a0 + 0.88 * L]];
    const outline = [[a0, 0], ...tabs.flatMap(([p, r]) => [[p, 0], [p, -deep], [r, -deep], [r, 0]]), ...curve];
    if (H(a0) > 0.05) outline.push([a0, H(a0)]);
    const pad = 12, W0 = -a0 + 2 * pad + 20, g = sheet('gnomon', `${s.name || 'Sundial'}: gnomon`, W0, h + deep + 2 * pad + 8), cx = (a0) / 2, cy = (h - deep) / 2 - 4, mv = (l) => l.map((p) => [p[0] - cx, p[1] - cy]);
    add(g, 'gnomon', [mv(outline)], { width: 0.3, close: true });
    add(g, 'base', [mv([[a0, 0], [a1, 0]])], { width: 0.15, grey: 0.5 });
    add(g, 'text', text(`${s.thickness} MM SHEET`, 0, -g.h / 2 + 5, 3), { width: 0.25 });
    const slot = ([p, r]) => [[p, -t2], [r, -t2], [r, t2], [p, t2]].map(([a, b]) => [Q[0] + a * u[0] + b * w[0], Q[1] + a * u[1] + b * w[1]]);
    add(plate, 'slot', tabs.map(slot), { width: 0.3, close: true });
    return { sheet: g, outline, a0, a1, keep: [slot([a0, 0])], styleAngle };
  }
  function pinGnomon() {
    const r = Math.max(0.8, Math.min(2.5, h / 18)), g = sheet('gnomon', `${s.name || 'Sundial'}: pin`, 60, h + 36), y0 = -h / 2 + 4;
    add(g, 'gnomon', [[[-r, y0], [r, y0], [r, y0 + h - 5 * r], [0, y0 + h], [-r, y0 + h - 5 * r]]], { width: 0.3, close: true });
    add(g, 'base', [[[-15, y0], [15, y0]]], { width: 0.15, grey: 0.5 });
    add(g, 'text', text(`TIP ${h.toFixed(1)} MM ABOVE THE FACE`, 0, -g.h / 2 + 5, 2.6), { width: 0.22 });
    add(plate, 'slot', [circle(Q[0], Q[1], r)], { width: 0.3, close: true });
    return { sheet: g, outline: [[-r, 0], [r, 0], [r, h - 5 * r], [0, h], [-r, h - 5 * r]], r, keep: [rect(Q[0] - 2 * r, Q[1] - 2 * r, Q[0] + 2 * r, Q[1] + 2 * r)], styleAngle };
  }

  return { spec: s, frame: f, kind, h, Q, u, w, inner, hours, dates, gnomon, coverage, styleAngle, shift, offsets, notes, plate, sheets: [plate, gnomon.sheet], numbered: seen };
}

const bearings = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const bearing = (a) => bearings[Math.round((((a % 360) + 360) % 360) / 45) % 8];
export function describe(s) {
  if (s.tilt < 0.5) return 'flat, facing the sky';
  const way = `${+s.facing.toFixed(1)}° (${bearing(s.facing)})`;
  return Math.abs(s.tilt - 90) < 0.5 ? `upright wall facing ${way}` : `leaning ${+s.tilt.toFixed(1)}° from flat, facing ${way}`;
}

/** Minutes to add to the dial's reading to get clock time, on the 1st, 11th and 21st of each month. */
export function corrections(s, shift = 0) {
  const zone = yearOffsets(s.year, s.zone), rows = [];
  for (let m = 0; m < 12; m++) rows.push([1, 11, 21].map((d) => {
    const x = zone.days.find((v) => { const t = new Date(v.day); return t.getUTCMonth() === m && t.getUTCDate() === d; });
    return Math.round(x.offset - 4 * s.lon + 4 * shift - solar(x.ms).eot);
  }));
  return rows;
}

export function dialNotes(dial) {
  const s = dial.spec, lines = [], summer = dial.offsets.summer - dial.offsets.standard;
  lines.push(`For ${s.name || 'latitude ' + s.lat}, latitude ${s.lat}, longitude ${s.lon}. Surface: ${describe(s)}.`, '');
  lines.push('# Make it');
  lines.push('1. Print at 100%. Measure the 50 mm bar on every page before you cut anything.');
  if (dial.kind === 'plate') lines.push(`2. Cut the gnomon from sheet exactly ${s.thickness} mm thick, or design again for the sheet you have: the noon gap depends on it.`, '3. Cut the two slots in the dial plate and press the tabs in. The longer tab goes in the longer slot.', '4. Glue the gnomon square to the plate. Check both sides with a set square.');
  else lines.push(`2. Fix a pin with a sharp point through the small circle, square to the plate, with its tip ${dial.h.toFixed(1)} mm above the face.`, '3. The time is where the tip of the shadow falls. The rest of the shadow does not matter.');
  lines.push('', '# Put it up');
  if (s.tilt < 0.5) lines.push(`Lay the plate level. The top of the drawing points ${bearing(s.facing + 180)}: true ${bearing(s.facing + 180)}, not the compass needle's.`);
  else lines.push(`Fix the plate with its lower edge level. The surface must face ${s.facing.toFixed(1)} degrees from true north. If you are not sure it does, measure it with "umbra wall".`);
  lines.push('Easy check: at a time you know, turn or shim the plate until it reads correctly, then check again some hours later.', '', '# Read it');
  if (s.time === 'clock') {
    lines.push(`The dial shows clock time directly${s.half === 'both' ? '. Each hour is a loop: use the black side from 21 December to 21 June and the grey side from 21 June to 21 December' : `, for ${s.half === 'dec-jun' ? '21 December to 21 June' : '21 June to 21 December'} only`}.`);
    if (summer) lines.push(`Numbers are standard time. Add ${summer} minutes while summer time is in force.`);
  } else {
    lines.push('Read the edge of the shadow that is farther from the gnomon. The gap at the noon line is the thickness of the gnomon.', `The dial shows ${s.time === 'zone' ? 'zone time without the season\'s correction' : 'true solar time: XII is when the Sun is due south or north'}. Add these minutes to get clock time${summer ? ' (summer time is included)' : ''}:`, '');
    lines.push('| ' + 'day'.padEnd(6) + ['1', '11', '21'].map((x) => x.padStart(7)).join(''));
    corrections(s, dial.shift).forEach((r, m) => lines.push('| ' + dayName(Date.UTC(2001, m, 1)).slice(2).padEnd(6) + r.map((v) => ((v > 0 ? '+' : '') + v).padStart(7)).join('')));
  }
  lines.push('', `The shadow tip stays on the plate for about ${Math.round(dial.coverage * 100)}% of the usable sunshine in a year and follows the curved date lines.`, ...dial.notes);
  return { title: s.name ? `Sundial for ${s.name}` : 'Sundial', lines };
}
