// The proof. Reads the exported SVG files and nothing else, rebuilds the object, shines the Sun on it,
// reads the time off the shadow as a person would, and compares with the true time.
// It does not import the designers: if a file is wrong, this finds out.
import { RAD, DAY, dot, sunAt, surface, offsetAt, yearOffsets, fromClock, solar, dayName } from './sun.js';
import { dotLit, dotChars } from './font.js';

/** Paths of an exported drawing, in millimetres from the centre, y up. */
export function readSVG(svg) {
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!box) throw new Error('this is not an Umbra drawing: no viewBox');
  const w = +box[1], h = +box[2], paths = [];
  for (const m of svg.matchAll(/<path ([^>]*)>/g)) {
    const at = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    if (!at.d) continue;
    const lines = at.d.split('M').slice(1).map((l) => l.replace('Z', '').split('L').map((p) => { const [x, y] = p.split(' ').map(Number); return [x - w / 2, h / 2 - y]; }));
    paths.push({ cls: at.class, data: at, lines });
  }
  return { w, h, paths, all: (cls) => paths.filter((p) => p.cls === cls) };
}

const span = (l, i) => { const v = l.map((p) => p[i]); return [Math.min(...v), Math.max(...v)]; };
const centre = (l) => [0, 1].map((i) => l.reduce((s, p) => s + p[i], 0) / l.length);
const within = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [a, b] = [poly[i], poly[j]]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const crosses = (p, q, a, b) => { const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]); return o(p, q, a) * o(p, q, b) < 0 && o(a, b, p) * o(a, b, q) < 0; };

/** Puts the gnomon into the plate by its tabs and slots, or its pin hole. */
export function assemble(plateSVG, gnomonSVG) {
  const plate = readSVG(plateSVG), part = readSVG(gnomonSVG), slots = plate.all('slot').flatMap((p) => p.lines), outline = part.all('gnomon')[0]?.lines[0], base = part.all('base')[0]?.lines[0][0][1];
  if (!slots.length || !outline) throw new Error('these files are not a dial plate and its gnomon');
  const top = outline.reduce((a, b) => (b[1] > a[1] ? b : a));
  if (slots.length === 1) return { plate, kind: 'pin', foot: centre(slots[0]), h: top[1] - base };
  const long = (s) => { const e = [[s[0], s[1]], [s[1], s[2]]].map(([a, b]) => [Math.hypot(b[0] - a[0], b[1] - a[1]), a, b]); return e[0][0] > e[1][0] ? { len: e[0][0], wide: e[1][0] } : { len: e[1][0], wide: e[0][0] }; };
  const [A, B] = slots.map((s) => ({ c: centre(s), ...long(s) })).sort((a, b) => b.len - a.len);
  const low = Math.min(...outline.map((p) => p[1])), feet = outline.filter((p) => p[1] < low + 1e-6).map((p) => p[0]).sort((a, b) => a - b);
  if (feet.length !== 4) throw new Error('this gnomon has no tabs, but the plate has slots');
  const [a, b] = [[feet[0], feet[1]], [feet[2], feet[3]]].sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
  const mid = (t) => (t[0] + t[1]) / 2, D = Math.hypot(B.c[0] - A.c[0], B.c[1] - A.c[1]), dir = Math.sign(mid(b) - mid(a));
  const slack = Math.max(Math.abs(D - Math.abs(mid(b) - mid(a))), Math.abs(A.len - (a[1] - a[0])), Math.abs(B.len - (b[1] - b[0])));
  if (slack > 0.02) throw new Error(`the tabs miss their slots by ${slack.toFixed(2)} mm`);
  const u = [0, 1].map((i) => dir * (B.c[i] - A.c[i]) / D), poly = outline.map((p) => [p[0] - mid(a), p[1] - base]), k = outline.indexOf(top), n = outline.length;
  const near = [poly[(k + 1) % n], poly[(k + n - 1) % n]].sort((p, q) => Math.hypot(q[0] - poly[k][0], q[1] - poly[k][1]) - Math.hypot(p[0] - poly[k][0], p[1] - poly[k][1]))[0];
  return { plate, kind: 'plate', origin: A.c, u, w: [-u[1], u[0]], t: A.wide, poly, style: [near, poly[k]] };
}

/** Is a point of the plate in the gnomon's shadow? s is the Sun's direction in plate axes (x, y, outward). */
export function shaded(g, p, s) {
  const r = [p[0] - g.origin[0], p[1] - g.origin[1]], a0 = r[0] * g.u[0] + r[1] * g.u[1], w0 = r[0] * g.w[0] + r[1] * g.w[1];
  const da = s[0] * g.u[0] + s[1] * g.u[1], dw = s[0] * g.w[0] + s[1] * g.w[1];
  let k0 = 0, k1 = 1e5;                                                  // the stretch of the ray inside the sheet's thickness
  if (Math.abs(dw) < 1e-12) { if (Math.abs(w0) > g.t / 2) return false; } else { const q = [(-g.t / 2 - w0) / dw, (g.t / 2 - w0) / dw].sort((x, y) => x - y); k0 = Math.max(0, q[0]); k1 = Math.min(k1, q[1]); }
  if (k0 >= k1) return false;
  const P = [a0 + k0 * da, k0 * s[2]], R = [a0 + k1 * da, k1 * s[2]];
  return within(g.poly, ...P) || within(g.poly, ...R) || g.poly.some((v, i) => crosses(P, R, v, g.poly[(i + 1) % g.poly.length]));
}

const summary = (list, tried) => {
  const e = list.map((x) => Math.abs(x.err)).sort((a, b) => a - b), worst = list.reduce((a, b) => (Math.abs(b.err) > (a ? Math.abs(a.err) : -1) ? b : a), null);
  return { read: list.length, tried, typical: e[e.length >> 1] ?? NaN, p95: e[Math.floor(e.length * 0.95)] ?? NaN, worst, list };
};

/** Reads a dial through a year. spec: lat, lon, zone, facing, tilt, time, half, year. */
export function proveDial(plateSVG, gnomonSVG, spec, { everyDays = 9, everyMinutes = 17 } = {}) {
  const g = assemble(plateSVG, gnomonSVG), f = surface(spec.facing, spec.tilt), std = yearOffsets(spec.year, spec.zone).standard;
  const frames = g.plate.all('frame').map((p) => p.lines[0]).sort((a, b) => span(a, 0)[1] - span(b, 0)[1]), [X0, X1] = span(frames[0], 0), [Y0, Y1] = span(frames[0], 1);
  const strands = g.plate.all('hour').map((p) => ({ t: +p.data['data-t'], half: p.data['data-half'], lines: p.lines }));
  const seenOn = (s) => { const n = s[2]; return (q, h) => [q[0] - s[0] * h / n, q[1] - s[1] * h / n]; }, readings = [];
  let tried = 0;
  // position along the frame, anticlockwise from the lower left corner
  const W = X1 - X0, H = Y1 - Y0, along = (p) => { const e = [[Math.abs(p[1] - Y0), p[0] - X0], [Math.abs(p[0] - X1), W + p[1] - Y0], [Math.abs(p[1] - Y1), W + H + X1 - p[0]], [Math.abs(p[0] - X0), 2 * W + H + Y1 - p[1]]].sort((a, b) => a[0] - b[0])[0]; return e[1]; };
  const ticks = g.kind === 'plate' ? strands.map((h) => ({ t: h.t, at: along(h.lines[0].at(-1)), line: h.lines[0].slice(-2) })).sort((a, b) => a.at - b.at) : [];
  const gap = (a, b) => { let d = b - a; d -= 24 * Math.round(d / 24); return d; };
  const steps = [...new Set(strands.map((h) => h.t))].sort((a, b) => a - b), step = Math.min(1, steps.slice(1).map((t, i) => t - steps[i]).sort((a, b) => a - b)[(steps.length - 1) >> 1] || 1);

  // Moments come in two kinds: every so many minutes, and exactly on a mark. The second kind tests the
  // drawing alone; the first also includes judging by eye between two marks, which are never evenly spaced.
  const trueTime = (ms, a) => { const c = ((ms / 3600000 + std / 60) % 24 + 24) % 24; return spec.time === 'solar' ? 12 + a.H / 15 : spec.time === 'zone' ? c + a.eot / 60 : c; };
  const moments = [];
  for (let day = 0; day < 365; day += everyDays) {
    const d0 = Date.UTC(spec.year, 0, 1 + day);
    for (let m = 0; m < 1440; m += everyMinutes) moments.push({ ms: d0 + m * 60000, mark: false });
    for (const t of steps) { let ms = d0; for (let i = 0; i < 3; i++) ms += (i ? gap(trueTime(ms, sunAt(ms, spec.lat, spec.lon)), t) : ((t - trueTime(ms, sunAt(ms, spec.lat, spec.lon))) % 24 + 24) % 24) * 3600000; moments.push({ ms, mark: true }); }
  }
  for (const { ms, mark } of moments) {
    const a = sunAt(ms, spec.lat, spec.lon), s = [dot(a.dir, f.x), dot(a.dir, f.y), dot(a.dir, f.n)];
    if (a.alt < 5 || s[2] < Math.sin(6 * RAD)) continue;
    const truth = trueTime(ms, a);
    const rising = solar(ms + DAY).dec > solar(ms - DAY).dec, half = rising ? 'dec-jun' : 'jun-dec';
    if (spec.time === 'clock' && spec.half !== 'both' && spec.half !== half) continue;
    if (!mark) tried++;
    let got = null;
    if (g.kind === 'plate') {
      const side = -Math.sign(s[0] * g.w[0] + s[1] * g.w[1]) || 1, cast = seenOn(s), pts = [];
      for (const k of [0.35, 0.85]) {                                      // find the edge of the shadow at two places
        const q = g.style[0].map((v, i) => v + k * (g.style[1][i] - v)), c = cast([g.origin[0] + q[0] * g.u[0], g.origin[1] + q[0] * g.u[1]], q[1]);
        let lo = 0, hi = g.t * 1.5; const at = (d) => [c[0] + side * d * g.w[0], c[1] + side * d * g.w[1]];
        // step a hair inside the style so the first probe is certainly in shadow
        if (!shaded(g, at(0), s.map((v, i) => (i === 2 ? v * 0.9999 : v)))) { pts.length = 0; break; }
        const dim = (d) => shaded(g, at(d), s.map((v, i) => (i === 2 ? v * 0.9999 : v)));
        if (dim(hi)) { pts.length = 0; break; }
        while (hi - lo > 1e-4) { const mid = (lo + hi) / 2; if (dim(mid)) lo = mid; else hi = mid; }
        pts.push(at(lo));
      }
      if (pts.length === 2) {                                               // lay a ruler along it to the scale on the frame
        const [p, q] = pts, dx = q[0] - p[0], dy = q[1] - p[1], outs = [dx > 0 ? (X1 - p[0]) / dx : dx < 0 ? (X0 - p[0]) / dx : Infinity, dy > 0 ? (Y1 - p[1]) / dy : dy < 0 ? (Y0 - p[1]) / dy : Infinity], k = Math.min(...outs);
        if (p[0] > X0 && p[0] < X1 && p[1] > Y0 && p[1] < Y1) {
          const x = along([p[0] + k * dx, p[1] + k * dy]), i = ticks.findIndex((t) => t.at > x), b = ticks[i < 0 ? 0 : i], c = ticks[(i < 0 ? ticks.length : i || ticks.length) - 1];
          const d = gap(c.t, b.t);
          const X = [p[0] + k * dx, p[1] + k * dy], off = ({ line: [m, n] }) => Math.abs((n[0] - m[0]) * (X[1] - m[1]) - (n[1] - m[1]) * (X[0] - m[0])) / Math.hypot(n[0] - m[0], n[1] - m[1]);
          if (Math.abs(d) <= step + 1e-6) got = c.t + d * off(c) / (off(c) + off(b) || 1);
        }
      }
    } else {
      const p = seenOn(s)(g.foot, g.h);
      if (p[0] >= X0 && p[0] <= X1 && p[1] >= Y0 && p[1] <= Y1) {
        const near = new Map();
        for (const h of strands) {
          if (h.half !== 'both' && h.half !== half) continue;
          for (const l of h.lines) for (let i = 1; i < l.length; i++) {
            const [u, v] = [l[i - 1], l[i]], dx = v[0] - u[0], dy = v[1] - u[1], k = Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / (dx * dx + dy * dy || 1)));
            const r = [u[0] + k * dx - p[0], u[1] + k * dy - p[1]], d = Math.hypot(...r); if (!near.has(h.t) || d < near.get(h.t).d) near.set(h.t, { t: h.t, d, r });
          }
        }
        const first = [...near.values()].sort((x, y) => x.d - y.d)[0];
        for (const sg of first ? [1, -1] : []) {
          const n = near.get(+(((first.t + sg * step) % 24 + 24) % 24).toFixed(5));
          if (n && (first.d < 1e-6 || first.r[0] * n.r[0] + first.r[1] * n.r[1] < 0)) { got = first.t + sg * step * first.d / (first.d + n.d); break; }
        }
      }
    }
    if (got !== null) readings.push({ ms, err: gap(truth, got) * 60, got, truth, mark });
  }
  return { kind: g.kind, ...summary(readings.filter((r) => !r.mark), tried), marks: summary(readings.filter((r) => r.mark), 0) };
}

/** Shines the Sun through both films. Returns brightness (0 to 1) of every dot and of the lamp, as the viewer sees them. */
export function lightReader(aSVG, bSVG, { lat, gap, view = 'back' }) {
  const boxes = (svg, cls) => readSVG(svg).all(cls).flatMap((p) => p.lines).map((l) => ({ x: span(l, 0), y: span(l, 1) }));
  const slits = boxes(aSVG, 'slit').sort((a, b) => a.x[0] - b.x[0]), windows = boxes(bSVG, 'window').sort((a, b) => a.x[0] - b.x[0]);
  if (!slits.length || !windows.length) throw new Error('these files are not film A and film B');
  const lampSlit = slits.reduce((a, b) => (b.y[0] < a.y[0] ? b : a)), lampWin = windows.reduce((a, b) => (b.y[0] < a.y[0] ? b : a));
  const digits = windows.filter((w) => w !== lampWin), top = Math.max(...digits.map((w) => w.y[1])), bottom = Math.min(...digits.map((w) => w.y[0])), cols = slits.filter((s) => s !== lampSlit), rowH = (top - bottom) / 7;
  const f = surface(lat < 0 ? 0 : 180, Math.abs(lat)), widest = Math.max(...windows.map((w) => w.x[1] - w.x[0]));
  const disc = [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75].map((v) => ({ off: v * 0.2666 * RAD, share: Math.sqrt(1 - v * v) })), total = disc.reduce((s, d) => s + d.share, 0);
  return (dir) => {
    const n = dot(dir, f.n), sx = dot(dir, f.x), sy = dot(dir, f.y), dots = Array.from({ length: 7 }, () => new Float64Array(cols.length)); let lamp = 0;
    if (n < 0.05 || dir[2] < 0) return { dots, lamp, dark: true };
    for (const d of disc) {
      const ax = Math.atan2(sx, n) + d.off, dx = -gap * Math.tan(ax), dy = -gap * sy / n;
      slits.forEach((s) => {
        const x0 = s.x[0] + dx, x1 = s.x[1] + dx, y0 = s.y[0] + dy, y1 = s.y[1] + dy, c = s === lampSlit ? -1 : cols.indexOf(s);
        let lo = 0, hi = windows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (windows[m].x[0] < x0 - widest) lo = m + 1; else hi = m; }
        for (let i = lo; i < windows.length && windows[i].x[0] < x1; i++) {
          const w = windows[i], ox = Math.min(x1, w.x[1]) - Math.max(x0, w.x[0]); if (ox <= 0) continue;
          const ya = Math.max(y0, w.y[0]), yb = Math.min(y1, w.y[1]); if (yb <= ya) continue;
          const part = ox / (s.x[1] - s.x[0]) * d.share / total;
          if (w === lampWin) { if (c < 0) lamp += part * (yb - ya) / (w.y[1] - w.y[0]); continue; }
          if (c < 0) continue;
          const seen = view === 'back' ? cols.length - 1 - c : c;
          for (let r = 0; r < 7; r++) { const oy = Math.min(yb, top - r * rowH) - Math.max(ya, top - (r + 1) * rowH); if (oy > 0) dots[r][seen] += part * oy / rowH; }
        }
      });
    }
    return { dots, lamp, dark: false };
  };
}

/** Reads the letters: null where a letter is too dim or unclear. */
export function readLetters(dots) {
  const n = (dots[0].length + 1) / 6, out = [];
  for (let k = 0; k < n; k++) {
    const cell = dots.map((r) => [...r.slice(k * 6, k * 6 + 5)]), max = Math.max(...cell.flat());
    if (max < 0.12) { out.push(max < 0.02 ? ' ' : null); continue; }
    out.push(dotChars.find((ch) => cell.every((r, i) => r.every((v, j) => (v > max / 2) === dotLit(ch, i, j)))) ?? null);
  }
  return out;
}

/** Reads a light clock. films: [{ svg, days }] with days in UTC midnights, or null for all year. label(minutes) is what should be shown. */
export function proveClock(aSVG, films, spec, label, { everyDays = 12, everyMinutes = 3 } = {}) {
  const list = [], count = { right: 0, fading: 0, wrong: 0, dark: 0 };
  let tried = 0;
  for (const film of films) {
    const look = lightReader(aSVG, film.svg, spec), days = film.days ?? Array.from({ length: 365 }, (_, i) => Date.UTC(spec.year, 0, 1 + i));
    const pick = days.filter((_, i) => i % everyDays === 0 || i === days.length - 1);
    for (const day of pick) {
      const d = new Date(day), start = fromClock(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, spec.zone);
      for (let m = 0; m < 1440; m += everyMinutes) {
        const ms = start + m * 60000, a = sunAt(ms, spec.lat, spec.lon); if (a.alt < 3) continue;
        const { dots, lamp } = look(a.dir); if (lamp < 0.5) { count.dark++; continue; }
        const now = spec.time === 'solar' ? 720 + 4 * a.H : ((ms / 60000 + offsetAt(ms, spec.zone)) % 1440 + 1440) % 1440, k = Math.floor(now / spec.step) * spec.step;
        const got = readLetters(dots); tried++;
        if (got.join('') === label(k) && !got.includes(null)) { count.right++; list.push({ ms, err: 0 }); continue; }
        const other = [-3, -2, -1, 1, 2, 3].find((j) => got.join('') === label(k + j * spec.step));
        if (other !== undefined && !got.includes(null)) { count.wrong++; list.push({ ms, err: other < 0 ? -(now - k) - (-other - 1) * spec.step : k + spec.step - now + (other - 1) * spec.step }); continue; }
        // letters that can be made out must agree with this step or a neighbour; otherwise the clock is lying
        const agrees = [-1, 0, 1].some((j) => [...label(k + j * spec.step)].every((c, i) => got[i] === null || got[i] === ' ' || got[i] === c));
        if (agrees) count.fading++; else { count.wrong++; list.push({ ms, err: 999, got: got.map((c) => c ?? '#').join('') }); }
      }
    }
  }
  return { count, ...summary(list, tried) };
}

/** Stands a person on the drawn date marks of a garden plan and follows the shadow to the hours. */
export function proveGarden(svg, spec, scale, { everyDays = 10, everyMinutes = 13 } = {}) {
  const plan = readSVG(svg), k = scale / 1000, hours = plan.all('hour').map((p) => ({ t: +p.data['data-t'], p: centre(p.lines[0]).map((v) => v * k) }));
  const marks = plan.all('date').map((p) => ({ ms: Date.parse(`${p.data['data-label']} ${spec.year} 12:00 UTC`), n: p.lines[0][0][1] * k })); marks.push({ ms: Date.UTC(spec.year + 1, 0, 1, 12), n: marks[0].n });
  const std = yearOffsets(spec.year, spec.zone).standard, list = []; let tried = 0;
  const trueTime = (ms) => (spec.time === 'solar' ? 12 + sunAt(ms, spec.lat, spec.lon).H / 15 : ms / 3600000 % 24 + std / 60 + solar(ms).eot / 60), gap = (d) => d - 24 * Math.round(d / 24), moments = [];
  for (let day = 0; day < 365; day += everyDays) {
    const d0 = Date.UTC(spec.year, 0, 1 + day);
    for (let m = 0; m < 1440; m += everyMinutes) moments.push({ ms: d0 + m * 60000, mark: false });
    for (const h of hours) { let ms = d0 + DAY / 2; for (let i = 0; i < 3; i++) ms += gap(h.t - trueTime(ms)) * 3600000; moments.push({ ms, mark: true }); }
  }
  for (const { ms, mark } of moments) {
    const a = sunAt(ms, spec.lat, spec.lon); if (a.alt < 5 || a.alt > 75) continue;          // above 75 degrees a person's shadow is under half a metre
    if (!mark) tried++;
    const i = Math.max(0, marks.findIndex((x) => x.ms > ms) - 1), n = marks[i].n + (marks[i + 1].n - marks[i].n) * Math.max(0, (ms - marks[i].ms) / (marks[i + 1].ms - marks[i].ms));
    const shadow = Math.atan2(-a.dir[0], -a.dir[1]), turn = (x) => { const v = x - shadow; return v - 2 * Math.PI * Math.round(v / 2 / Math.PI); };
    const seen = hours.map((h) => ({ t: h.t, v: turn(Math.atan2(h.p[0], h.p[1] - n)) })), b = seen.filter((x) => x.v >= 0).sort((x, y) => x.v - y.v)[0], c = seen.filter((x) => x.v < 0).sort((x, y) => y.v - x.v)[0];
    if (!b || !c) continue;
    let d = b.t - c.t; d -= 24 * Math.round(d / 24); if (Math.abs(d) > 1.001) continue;
    const got = c.t + d * -c.v / (b.v - c.v), truth = trueTime(ms);
    list.push({ ms, err: gap(got - truth) * 60, mark });
  }
  return { ...summary(list.filter((x) => !x.mark), tried), marks: summary(list.filter((x) => x.mark), 0) };
}
export const when = (ms, zone) => { const o = offsetAt(ms, zone), d = new Date(ms + o * 60000); return `${dayName(d.getTime())} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
