// Watch anonymous dots and write down the siteswap.
//
// Input: rows { t, x, y }, one per visible ball per frame, in any order, in any unit, y up
// or down. Nothing says which dot is which ball. Steps:
//   1. follow dots from frame to frame just well enough to measure gravity in these units;
//   2. grow parabolas with that gravity: each is one throw;
//   3. split throws between two hands and find the beat they share;
//   4. a caught ball is thrown on that hand's next beat, or held there as a 2;
//   5. find the repeating block and check it is a valid pattern with the right ball count.
import { PatternError, compile, digit, analyse, formatPattern } from './notation.js';
import { readGIF, detectBalls, unroll } from './gif.js';

const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function parseTrace(text) {
  const rows = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith('#')) return;
    const c = line.split(/[,;\t]/).map((s) => s.trim());
    if (c.length < 3) throw new PatternError(`Line ${i + 1} needs three columns: t,x,y.`);
    const v = c.slice(0, 3).map(Number);
    if (v.some((q, k) => !Number.isFinite(q) || c[k] === '')) {
      if (!rows.length && /[a-z]/i.test(line)) return; // header
      throw new PatternError(`Line ${i + 1} has something that is not a number: ${line.trim().slice(0, 40)}`);
    }
    rows.push({ t: v[0], x: v[1], y: v[2] });
  });
  return rows;
}
export const traceText = (rows) => 't,x,y\n' + rows.map((r) => `${r.t.toFixed(4)},${r.x.toFixed(4)},${r.y.toFixed(4)}`).join('\n') + '\n';

function toFrames(rows) {
  const by = new Map();
  for (const r of rows) { const k = r.t.toFixed(6); if (!by.has(k)) by.set(k, { t: r.t, pts: [] }); by.get(k).pts.push({ x: r.x, y: r.y }); }
  const f = [...by.values()].sort((a, b) => a.t - b.t);
  if (f.length < 20) throw new PatternError('That is too short to read: at least 20 frames are needed.');
  if (f.length > 40000 || rows.length > 400000) throw new PatternError('That recording is too long; a few seconds are enough.');
  return f;
}

/** Step 1. Rough tracks, then the most common curvature among straight-in-x stretches. */
function measureGravity(frames, dt) {
  const tracks = []; let live = [];
  frames.forEach((f, k) => {
    const pairs = [];
    live.forEach((tr, i) => {
      const n = tr.length; const a = tr[n - 1];
      let px = a.x; let py = a.y;
      if (n >= 4) { const b = tr[n - 4]; const s = (f.t - a.t) / (a.t - b.t); px += (a.x - b.x) * s; py += (a.y - b.y) * s; }
      f.pts.forEach((p, j) => pairs.push([Math.hypot(p.x - px, p.y - py), i, j]));
    });
    pairs.sort((a, b) => a[0] - b[0]);
    const ui = new Set(); const uj = new Set();
    for (const [, i, j] of pairs) if (!ui.has(i) && !uj.has(j)) { ui.add(i); uj.add(j); live[i].push({ ...f.pts[j], t: f.t, k }); }
    live = live.filter((tr) => k - tr[tr.length - 1].k < 3);
    f.pts.forEach((p, j) => { if (!uj.has(j)) { const tr = [{ ...p, t: f.t, k }]; tracks.push(tr); live.push(tr); } });
  });
  // Quadratic fits over about 0.13 s.
  const W = Math.max(5, Math.round(0.13 / dt)); const fits = [];
  for (const tr of tracks) for (let i = 0; i + W <= tr.length; i++) {
    const w = tr.slice(i, i + W);
    if (w[W - 1].t - w[0].t > (W + 2) * dt) continue;
    const q = quadFit(w); fits.push(q);
  }
  if (fits.length < 10) throw new PatternError('No dot can be followed for long enough to see a throw.');
  // Mode of the y curvature, weighting windows that fit well and do not curve in x.
  const noise = median(fits.map((f) => f.res)) + 1e-12;
  const good = fits.filter((f) => f.res <= noise * 1.5).map((f) => ({ g: -2 * f.y2, gx: 2 * f.x2 }));
  const mags = good.map((f) => Math.abs(f.g)).sort((a, b) => a - b);
  const span = mags[Math.floor(mags.length * 0.9)] || 1;
  let best = { score: -1 };
  for (const c of good) {
    if (Math.abs(c.g) < span * 0.02) continue;
    const width = Math.abs(c.g) * 0.12; let score = 0;
    for (const f of good) if (Math.abs(f.g - c.g) < width && Math.abs(f.gx) < Math.abs(c.g) * 0.3) score++;
    if (score > best.score) best = { score, g: c.g, width };
  }
  if (best.score < 5) throw new PatternError('Nothing here falls like a thrown ball.');
  const near = good.filter((f) => Math.abs(f.g - best.g) < best.width && Math.abs(f.gx) < Math.abs(best.g) * 0.3);
  return median(near.map((f) => f.g));
}
function quadFit(w) {
  const t0 = w[0].t; const S = [0, 0, 0, 0, 0]; const bx = [0, 0, 0]; const by = [0, 0, 0];
  const L = w[w.length - 1].t - t0;
  for (const p of w) { const s = (p.t - t0) / L; let q = 1; for (let k = 0; k < 5; k++) { S[k] += q; if (k < 3) { bx[k] += q * p.x; by[k] += q * p.y; } q *= s; } }
  const M = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]];
  const cx = solve3(M, bx); const cy = solve3(M, by);
  let r = 0;
  for (const p of w) { const s = (p.t - t0) / L; r += (cx[0] + s * (cx[1] + s * cx[2]) - p.x) ** 2 + (cy[0] + s * (cy[1] + s * cy[2]) - p.y) ** 2; }
  return { x2: cx[2] / (L * L), y2: cy[2] / (L * L), res: Math.sqrt(r / w.length) };
}
function solve3(M, b) {
  const a = M.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    for (let r = 0; r < 3; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c]; }
  }
  return a.map((r, i) => r[3] / r[i]);
}

/** Least squares with known gravity: straight line in x and in y + g t^2 / 2. */
function fitFlight(pts, g) {
  const t0 = pts[0].t; let n = 0; let st = 0; let stt = 0; let sx = 0; let sxt = 0; let sy = 0; let syt = 0;
  for (const p of pts) { const s = p.t - t0; const y = p.y + (g * s * s) / 2; n++; st += s; stt += s * s; sx += p.x; sxt += p.x * s; sy += y; syt += y * s; }
  const d = n * stt - st * st;
  const vx = (n * sxt - st * sx) / d; const vy = (n * syt - st * sy) / d;
  const x0 = (sx - vx * st) / n; const y0 = (sy - vy * st) / n;
  const at = (t) => { const s = t - t0; return [x0 + vx * s, y0 + vy * s - (g * s * s) / 2]; };
  let r = 0; for (const p of pts) { const q = at(p.t); r += (q[0] - p.x) ** 2 + (q[1] - p.y) ** 2; }
  // `spread(t)`: how uncertain the prediction is, in units of one dot's error.
  const spread = (t) => Math.sqrt(1 + 1 / n + ((t - t0 - st / n) ** 2 * n) / d);
  return { at, rms: Math.sqrt(r / Math.max(1, 2 * n - 4)), vx, vy, spread };
}

/** Step 2. */
function findFlights(frames, g, dt) {
  const W = Math.max(4, Math.min(10, Math.round(0.085 / dt)));
  // Seeds: chains of W dots whose fit with gravity is good. Start from pairs one step apart
  // and extend along the prediction.
  const seeds = [];
  const reach = Math.abs(g) * 0.75 * dt; // no throw here is faster than about 7 m/s
  for (let k = 0; k + W <= frames.length; k++) {
    if (frames[k + W - 1].t - frames[k].t > (W + 1) * dt) continue;
    for (const a of frames[k].pts) for (const b of frames[k + W - 1].pts) {
      const T = frames[k + W - 1].t - frames[k].t;
      if (Math.hypot(b.x - a.x, b.y - a.y) > reach * W * 1.3) continue;
      const vx = (b.x - a.x) / T; const vy = (b.y - a.y) / T + (g * T) / 2;
      const pts = [{ ...a, t: frames[k].t, k, ref: a }]; let worst = 0;
      for (let m = 1; m < W - 1; m++) {
        const s = frames[k + m].t - frames[k].t; const px = a.x + vx * s; const py = a.y + vy * s - (g * s * s) / 2;
        let bd = Infinity; let bp = null;
        for (const p of frames[k + m].pts) { const d = Math.hypot(p.x - px, p.y - py); if (d < bd) { bd = d; bp = p; } }
        worst = Math.max(worst, bd); if (bp) pts.push({ ...bp, t: frames[k + m].t, k: k + m, ref: bp });
      }
      if (worst > Math.abs(g) * 0.012 * 0.35) continue; // 4 cm in metres
      pts.push({ ...b, t: frames[k + W - 1].t, k: k + W - 1, ref: b });
      const f = fitFlight(pts, g);
      seeds.push({ pts, rms: f.rms });
    }
  }
  if (!seeds.length) throw new PatternError('No throws were found.');
  seeds.sort((a, b) => a.rms - b.rms);
  const floor = Math.abs(g) * 1e-4; // 1 mm
  const sigma = Math.max(floor, seeds[Math.floor(seeds.length * 0.3)].rms);
  const gate = 3.6 * sigma;
  const grown = []; const claimed = new Map();
  for (const seed of seeds) {
    if (seed.rms > 2.5 * sigma) break;
    if (seed.pts.filter((p) => claimed.has(p.ref)).length > W * 0.3) continue;
    const pts = [...seed.pts];
    for (const dir of [1, -1]) {
      let k = dir > 0 ? pts[pts.length - 1].k : pts[0].k; let miss = 0;
      while (miss < 3) {
        k += dir; const f = frames[k]; if (!f) break;
        const local = dir > 0 ? pts.slice(-24) : pts.slice(0, 24);
        const fit = fitFlight(local, g); const q = fit.at(f.t); const lim = gate * fit.spread(f.t);
        let bd = Infinity; let bp = null;
        for (const p of f.pts) { const d = Math.hypot(p.x - q[0], p.y - q[1]); if (d < bd) { bd = d; bp = p; } }
        if (bd <= lim) { pts[dir > 0 ? 'push' : 'unshift']({ ...bp, t: f.t, k, ref: bp }); miss = 0; } else miss++;
      }
    }
    grown.push(pts);
    pts.forEach((p) => claimed.set(p.ref, true));
  }
  // Longest first; drop anything that mostly repeats an accepted flight.
  grown.sort((a, b) => b.length - a.length);
  const owner = new Map(); const flights = [];
  for (const pts of grown) {
    const fresh = pts.filter((p) => !owner.has(p.ref));
    if (fresh.length < pts.length * 0.6) continue;
    const f = fitFlight(pts, g);
    const a = pts[0]; const b = pts[pts.length - 1];
    if (b.t - a.t < 0.06) continue;
    const wide = (k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]));
    if (Math.max(wide('x'), wide('y')) < 9 * sigma) continue; // it hardly moved
    // Is it really falling? Fit without assuming gravity and compare. A ball resting in a
    // hand, or carried by one, fits a short parabola loosely but fails this.
    const n = pts.length; const trim = n > 14 ? 2 : 0; const q = quadFit(pts.slice(trim, n - trim));
    const m = n - 2 * trim; const step = (b.t - a.t) / (n - 1);
    const se = sigma * Math.sqrt(720 / (m * (m * m - 1) * (m * m - 4))) / (step * step);
    if (Math.abs(g) < 2.5 * se || Math.abs(2 * q.y2 + g) > 2.6 * se + 0.08 * Math.abs(g) || Math.abs(2 * q.x2) > 3 * se + 0.08 * Math.abs(g)) continue;
    pts.forEach((p) => { if (!owner.has(p.ref)) owner.set(p.ref, null); });
    flights.push({ t0: a.t, t1: b.t, p0: f.at(a.t), p1: f.at(b.t), rms: f.rms, points: pts.length, pts, cutStart: a.k <= 2, cutEnd: b.k >= frames.length - 3 });
  }
  flights.sort((a, b) => a.t0 - b.t0);
  owner.clear(); // now that the order is final
  flights.forEach((f, i) => f.pts.forEach((p) => { if (!owner.has(p.ref)) owner.set(p.ref, i); }));
  return { flights, owner, sigma };
}

/** Free fits to the longest flights; the median ignores the odd bad one. */
function refineGravity(flights, g) {
  const long = [...flights].sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0)).slice(0, Math.max(5, Math.ceil(flights.length / 3)));
  const est = long.map((f) => {
    const n = f.pts.length; const cut = n > 12 ? 2 : 0; // the ends may include the hand
    return -2 * quadFit(f.pts.slice(cut, n - cut)).y2;
  });
  const m = median(est);
  return Number.isFinite(m) && m * g > 0 && Math.abs(m / g - 1) < 0.4 ? m : g;
}

/** Step 3b. Largest beat that explains every throw time, given which hand threw. */
function findBeats(throws) {
  const options = [];
  for (const sync of [false, true]) {
    let run = null;
    const flush = () => { if (run) options.push(run); run = null; };
    for (let tau = 1.1; tau > 0.085; tau *= 0.998) {
      let c = 0; let s = 0;
      for (const f of throws) { const a = Math.PI * (f.t0 / tau - (sync ? 0 : f.hand)); c += Math.cos(a); s += Math.sin(a); }
      const R = Math.hypot(c, s) / throws.length;
      if (R > 0.88) { if (!run || R > run.R) run = { sync, tau, R, phase: Math.atan2(s, c) / Math.PI * tau }; } else flush();
    }
    flush();
  }
  // Prefer slow beats, then asynchronous.
  options.sort((a, b) => b.tau - a.tau || a.sync - b.sync);
  return options;
}

/** Steps 3-5 for one way of splitting the hands. */
function decode(flights, frames, owner, split, ballCount) {
  const side = (p) => (p[0] >= split ? 0 : 1);
  // Leaving and returning to the same hand in under 0.2 s is a hand moving about with a ball
  // in it, not a throw: the lowest same-hand throw is a 4.
  const isThrow = flights.map((f) => side(f.p0) !== side(f.p1) || f.t1 - f.t0 >= 0.2);
  const fl = flights.filter((_, i) => isThrow[i]).map((f) => ({ ...f, hand: side(f.p0), to: side(f.p1) }));
  const inAir = (p) => owner.has(p) && isThrow[owner.get(p)];
  const throws = fl.filter((f) => !f.cutStart);
  if (throws.length < 4) return [];
  // A hand works in one region. Lumping both hands together shows up as a wide spread.
  const span = Math.max(...fl.flatMap((f) => [f.p0[0], f.p1[0]])) - Math.min(...fl.flatMap((f) => [f.p0[0], f.p1[0]]));
  const spread = (list) => { if (list.length < 2) return 0; const m = list.reduce((a, b) => a + b) / list.length; return Math.sqrt(list.reduce((a, b) => a + (b - m) ** 2, 0) / list.length); };
  const resting = [[], []];
  for (const f of frames) for (const p of f.pts) if (!inAir(p)) resting[side([p.x])].push(p.x);
  const untidy = Math.max(...[0, 1].flatMap((h) => [spread(throws.filter((f) => f.hand === h).map((f) => f.p0[0])), spread(fl.filter((f) => f.to === h && !f.cutEnd).map((f) => f.p1[0])), spread(resting[h])])) / (span || 1);
  const results = [];
  for (const o of findBeats(throws).slice(0, 7)) {
    // Refine by least squares on beat numbers.
    let { tau, phase } = o;
    const num = (t, hand) => { const off = o.sync ? 0 : hand; return 2 * Math.round(((t - phase) / tau - off) / 2) + off; };
    for (let it = 0; it < 3; it++) {
      let n = 0; let sb = 0; let sbb = 0; let st = 0; let sbt = 0;
      for (const f of throws) { const b = num(f.t0, f.hand); n++; sb += b; sbb += b * b; st += f.t0; sbt += b * f.t0; }
      const d = n * sbb - sb * sb; if (!d) break;
      tau = (n * sbt - sb * st) / d; phase = (st - tau * sb) / n;
    }
    const jitter = Math.sqrt(throws.reduce((s, f) => s + (f.t0 - phase - tau * num(f.t0, f.hand)) ** 2, 0) / throws.length);
    const after = (t, hand) => { const off = o.sync ? 0 : hand; return 2 * Math.ceil(((t - phase) / tau - off) / 2 - 0.04) + off; };
    const t0 = frames[0].t; const t1 = frames[frames.length - 1].t;
    const first = Math.ceil((t0 - phase) / tau); const last = Math.floor((t1 - phase) / tau);
    const step = o.sync ? 2 : 1;
    const cells = new Map(); // "beat.hand" -> what was thrown, null when the film cut it off
    let longest = 0; const dwell = [[], []];
    for (const f of fl) {
      const land = f.cutEnd ? null : after(f.t1, f.to);
      if (land !== null) dwell[f.to].push(phase + land * tau - f.t1);
      if (f.cutStart) continue;
      const b = num(f.t0, f.hand); const k = `${b}.${f.hand}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(land === null ? null : { h: land - b, cross: f.to !== f.hand });
      if (land !== null) longest = Math.max(longest, land - b);
    }
    if (longest < 1 || longest > 35) continue;
    // How many balls sit in each hand on average: the evidence for holds, which are 2s.
    const seenHeld = resting.map((l) => l.length / frames.length);
    const meanDwell = dwell.map((l) => (l.length ? l.reduce((x, y) => x + y) / l.length : 0));

    // Beats whose throws are certain to have been seen from start to finish.
    let from = first + 1; if (o.sync && from & 1) from++;
    const until = last - longest;
    const count = Math.floor((until - from) / step) + 1;
    const sites = (b) => (o.sync ? [1, 0] : [((b % 2) + 2) % 2]);
    const textOf = (list) => list.map((q) => digit(q.h) + (q.cross && o.sync ? 'x' : '')).sort().join('');
    for (let n = 1; n <= Math.min(24, Math.floor(count / 1.5)); n++) {
      if (n * step > 8 && count < 2 * n) break; // a long block needs to be seen twice
      // Vote on what each place in the block throws.
      const block = []; let agree = 0; let seen = 0; let bad = false;
      for (let k = 0; k < n && !bad; k++) {
        const lanes = sites(from + k * step).map((_, lane) => {
          const votes = new Map();
          for (let i = k; i < count; i += n) {
            const b = from + i * step; const list = cells.get(`${b}.${sites(b)[lane]}`) || [];
            if (list.includes(null)) continue;
            const tx = textOf(list); const v = votes.get(tx) || { n: 0, list }; v.n++; votes.set(tx, v); seen++;
          }
          const top = [...votes.values()].sort((p, q) => q.n - p.n)[0];
          if (!top) { bad = true; return []; }
          agree += top.n; return top.list;
        });
        block.push(lanes);
      }
      if (bad || !block.some((l) => l.some((q) => q.length)) || agree / seen < 0.75) continue;
      // Balls arriving minus balls thrown, followed along each hand, gives the held balls.
      const L = o.sync ? 2 : 1;
      const arrive = block.map((l) => l.map(() => 0));
      block.forEach((lanes, k) => lanes.forEach((list, lane) => list.forEach((q) => { arrive[(k + q.h / step) % n][o.sync && q.cross ? 1 - lane : lane]++; })));
      const hop = o.sync ? 1 : 2; // blocks from one beat of a hand to its next
      const hold = block.map((l) => l.map(() => 0)); const chains = [];
      const done = new Set();
      for (let lane = 0; lane < L; lane++) for (let k0 = 0; k0 < n; k0++) {
        if (done.has(`${k0}.${lane}`)) continue;
        const chain = []; let k = k0; let c = 0;
        do { done.add(`${k}.${lane}`); c += arrive[k][lane] - block[k][lane].length; hold[k][lane] = c; chain.push([k, lane]); k = (k + hop) % n; } while (k !== k0);
        const low = Math.min(...chain.map(([q, l]) => hold[q][l]));
        chain.forEach(([q, l]) => { hold[q][l] -= low; });
        if (c !== 0) bad = true; // more balls go in than come out
        chains.push(chain);
      }
      if (bad) continue;
      const beats = n * step;
      const total = () => (block.reduce((s, l) => s + l.reduce((u, list) => u + list.reduce((v, q) => v + q.h, 0), 0), 0) + 2 * hold.flat().reduce((x, y) => x + y, 0)) / beats;
      const handOf = (k, lane) => (o.sync ? 1 - lane : (((from + k) % 2) + 2) % 2);
      // Compare how full each hand should look with how full it did look.
      const misfit = () => {
        const want = [0, 0];
        const both = !o.sync && n % 2 === 1; // the hands take turns at every place in the block
        const put = (k, lane, v) => { if (both) { want[0] += v / 2; want[1] += v / 2; } else want[handOf(k, lane)] += v; };
        hold.forEach((l, k) => l.forEach((q, lane) => put(k, lane, (q * 2) / beats)));
        arrive.forEach((l, k) => l.forEach((q, lane) => put(k, lane, (q * (both ? (meanDwell[0] + meanDwell[1]) / 2 : meanDwell[handOf(k, lane)])) / (beats * tau))));
        return Math.abs(want[0] - seenHeld[0]) + Math.abs(want[1] - seenHeld[1]);
      };
      // Balls that are never thrown at all: add them where the picture shows them.
      for (;;) {
        const share = chains.map((c) => (2 * c.length) / beats); // balls one more hold per place adds
        const missing = ballCount - total();
        const options = chains.filter((_, i) => share[i] <= missing + 1e-9);
        if (!options.length) break;
        const tried = options.map((c) => { c.forEach(([k, l]) => hold[k][l]++); const m = misfit(); c.forEach(([k, l]) => hold[k][l]--); return m; });
        options[tried.indexOf(Math.min(...tried))].forEach(([k, l]) => hold[k][l]++);
      }
      const write = (k, lane) => {
        const all = [...block[k][lane], ...Array.from({ length: hold[k][lane] }, () => ({ h: 2, cross: false }))].sort((p, q) => q.h - p.h || p.cross - q.cross);
        const tx = all.map((q) => digit(q.h) + (o.sync && q.cross ? 'x' : ''));
        return tx.length === 0 ? '0' : tx.length === 1 ? tx[0] : `[${tx.join('')}]`;
      };
      const text = block.map((_, k) => (o.sync ? `(${write(k, 0)},${write(k, 1)})` : write(k, 0)));
      let c; try { c = compile(text.join('')); } catch { continue; }
      if (!c.balls) continue;
      const fit = misfit(); const share = agree / seen;
      // Slow and fast beats can explain the same film. Jugglers hold a ball for roughly one to
      // one and three quarter beats, so prefer the tempo that says so.
      const carried = dwell.flat(); const d = carried.reduce((x, y) => x + y, 0) / (carried.length || 1) / tau;
      const odd = Math.min(0.25, 0.5 * Math.max(0, 0.85 - d, d - 1.75));
      // A 2 that visibly leaves and returns to the same hand is rare; a slower 4 is not.
      const tossed = block.some((l) => l.some((q) => q.some((r) => r.h === 2 && !r.cross))) ? 0.2 : 0;
      // Two-handed timing in which the hands never throw together is just twice the beat.
      const never = o.sync && !block.some((l) => l[0].length && l[1].length) ? 0.1 : 0;
      // The same goes for a tempo at which each hand only ever throws on every other turn.
      const turn = o.sync ? 2 : 4; const used = new Set(block.flatMap((l, k) => (l.some((q) => q.length) ? [k % turn] : [])));
      const idle = n % turn === 0 && used.size === 1 ? 0.1 : 0;
      const score = share - odd - tossed - never - idle - 0.25 * Math.abs(c.balls - ballCount) - 0.25 * Math.min(1, fit) - 0.004 * beats - Math.min(0.3, jitter / tau) - 0.4 * untidy - 0.06 * Math.max(0, 4 - count / n);
      results.push({ score, block: text, c, sync: o.sync, tau, share, jitter, fit, repeats: count / n, throws: throws.length });
    }
  }
  return results;
}

/** Rows -> { pattern, balls, beat, ... }. Throws PatternError when it cannot tell. */
export function readTrace(rows) {
  const frames = toFrames(rows);
  const dt = median(frames.slice(1).map((f, i) => f.t - frames[i].t));
  if (dt > 0.045) throw new PatternError(`${Math.round(1 / dt)} frames a second is too slow; use 25 or more.`);
  let g = measureGravity(frames, dt);
  // Whole throws measure gravity far better than short windows do, so look twice.
  for (let pass = 0; pass < 2; pass++) g = refineGravity(findFlights(frames, g, dt).flights, g);
  const { flights, owner, sigma } = findFlights(frames, g, dt);
  if (flights.length < 4) throw new PatternError('Fewer than four throws are visible. Balls that are only held say nothing about a pattern.');
  const counts = frames.map((f) => f.pts.length).sort((a, b) => a - b);
  // Dots go missing and stray ones appear, so take a middling count rather than the largest.
  const ballCount = counts[Math.floor(counts.length * 0.6)];
  // Where is the line between the hands? Try the middle of the picture, wide gaps, and
  // "one hand only".
  const xs = flights.flatMap((f) => [f.p0[0], f.p1[0]]).sort((a, b) => a - b);
  const dots = rows.map((r) => r.x).sort((a, b) => a - b);
  const splits = new Set([(dots[Math.floor(dots.length * 0.005)] + dots[Math.floor(dots.length * 0.995)]) / 2, (xs[0] + xs[xs.length - 1]) / 2, xs[0] - 1, xs[xs.length - 1] + 1]);
  xs.slice(1).map((x, i) => [x - xs[i], (x + xs[i]) / 2]).sort((a, b) => b[0] - a[0]).slice(0, 4).forEach((q) => splits.add(q[1]));
  const all = [];
  for (const s of splits) all.push(...decode(flights, frames, owner, s, ballCount));
  all.sort((a, b) => b.score - a.score);
  const best = all[0];
  if (!best || best.score < 0.6) throw new PatternError(`${flights.length} throws were found, but they do not settle into a repeating pattern. A longer or cleaner recording may help.`);
  return {
    pattern: largestRotation(best.block), balls: best.c.balls, dotsSeen: ballCount, beat: best.tau, sync: best.sync,
    agreement: best.share, repeats: best.repeats, throws: best.throws, timingError: best.jitter,
    metresPerUnit: 9.81 / Math.abs(g), yDown: g < 0, noise: sigma * 9.81 / Math.abs(g), prime: analyse(best.c).prime, score: best.score, sure: best.score >= 0.73, flights,
  };
}

const value = (s) => s.replace(/[[\](),]/g, '');
function largestRotation(block) {
  let best = block;
  for (let r = 1; r < block.length; r++) { const q = [...block.slice(r), ...block.slice(0, r)]; if (cmp(q, best) > 0) best = q; }
  return best.join('');
}
function cmp(a, b) { for (let i = 0; i < a.length; i++) { const p = value(a[i]); const q = value(b[i]); if (p !== q) return p > q ? 1 : -1; } return 0; }

/** Do two texts name the same pattern, up to starting point and swapping hands? */
export function samePattern(a, b) {
  const forms = (t) => {
    const c = compile(t); const n = c.rows[0].length; const set = new Set();
    const tx = (l) => l.map((q) => `${q.h}${q.cross ? 'x' : ''}`).sort().join('+');
    for (const mirror of c.sync ? [0, 1] : [0]) {
      const cells = c.rows[0].map((b2) => (c.sync ? `${tx(b2.pair[mirror])},${tx(b2.pair[1 - mirror])}` : tx(b2.hand)));
      // Smallest repeating unit first, so that 33 equals 3.
      let m = 1; while (m < n && (n % m || cells.some((s, i) => s !== cells[i % m]))) m++;
      for (let r = 0; r < m; r++) set.add([...cells.slice(r, m), ...cells.slice(0, r)].join(' '));
    }
    return set;
  };
  const A = forms(a); return [...forms(b)].some((q) => A.has(q));
}

/**
 * Would two patterns look the same from the front, apart from tempo? A 720 is a 3 done at a
 * third of the speed with a pause in the hand, and 42 with one hand frozen is also (2,4).
 * No observer can separate such pairs without being told the beat.
 */
export function looksLike(a, b) {
  const form = (t) => {
    const c = compile(t); const seen = c.throws.filter((q) => !q.hold);
    if (!seen.length) return ['still'];
    const rows = seen.map((q) => {
      let age = q.h; let n = c.throws[q.next]; while (n.hold) { age += 2; n = c.throws[n.next]; }
      return { at: q.beat, hand: q.hand, to: q.toHand, age };
    });
    const frozen = [0, 1].map((h) => c.orbits.filter((o) => o.throws.every((id) => c.throws[id].hold) && c.throws[o.throws[0]].hand === h).reduce((s, o) => s + o.balls, 0));
    const per = c.cycle; const out = [];
    for (const m of [0, 1]) for (const z of rows) {
      const list = rows.map((r) => `${(((r.at - z.at + per) % per) / per).toFixed(4)}:${r.hand ^ m}${r.to ^ m}:${(r.age / per).toFixed(4)}`).sort();
      out.push(`${list.join(' ')}|${frozen[m]}${frozen[1 - m]}`);
    }
    return out;
  };
  // Patterns may be written with several repeats; compare one shared length.
  const la = compile(a).throws.filter((q) => !q.hold).length; const lb = compile(b).throws.filter((q) => !q.hold).length;
  if (!la || !lb) return la === lb && compile(a).balls === compile(b).balls;
  const many = (t, k) => { const c = compile(t); return t.repeat(c.cycle === c.period ? k : k % 2 ? 2 * k : k); };
  const lcm = (la * lb) / gcd(la, lb);
  const A = form(many(compileText(a), lcm / la)); const B = new Set(form(many(compileText(b), lcm / lb)));
  return A.some((q) => B.has(q));
}
const gcd = (x, y) => (y ? gcd(y, x % y) : x);
const compileText = (t) => formatPattern(compile(t).parsed);

/** Film a simulated pattern: dots only, shuffled, with noise and missed detections. */
export function film(m, { fps = 60, seconds = 6, noise = 0, drop = 0, seed = 1, start = 0, scale = 1, yDown = false } = {}) {
  let a = seed >>> 0;
  const rand = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const rows = [];
  for (let k = 0; k < Math.round(fps * seconds); k++) {
    const t = k / fps; const f = [];
    for (let b = 0; b < m.balls.length; b++) {
      if (rand() < drop) continue;
      const p = m.ballAt(b, t + start);
      f.push({ t, x: (p[0] + noise * gauss()) * scale, y: (p[1] + noise * gauss()) * scale * (yDown ? -1 : 1), r: rand() });
    }
    f.sort((p, q) => p.r - q.r).forEach(({ t: tt, x, y }) => rows.push({ t: tt, x, y }));
  }
  return rows;
}

/** GIF bytes -> reading. Short looping clips are played several times over. */
export function readClip(bytes) {
  const gif = readGIF(bytes); const rows = detectBalls(gif);
  let failure = null; let best = null;
  for (const seconds of [0, 6, 14]) {
    const times = seconds ? Math.max(1, Math.ceil(seconds / gif.duration)) : 1;
    if (seconds && times === 1) continue;
    try { const r = { ...readTrace(unroll(rows, gif.duration, times)), looped: times, frames: gif.frames.length, detected: rows.length }; if (!best || r.score > best.score + 0.02) best = r; } catch (e) { if (!(e instanceof PatternError)) throw e; failure = e; }
  }
  if (best) return best;
  throw failure;
}
