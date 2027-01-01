import { integrate, solver } from './grid.js';
import { invert, transport } from './transport.js';

/** Number of cells along each side: about `cells` along the longer one, both multiples of 16. */
export function gridFor(w, h, cells) {
  const long = Math.max(16, Math.round(cells / 16) * 16), other = (r) => Math.max(16, Math.round(long * r / 16) * 16);
  return w >= h ? [long, other(h / w)] : [other(w / h), long];
}

/** Slopes of a height field at its nodes. */
export function slopes(nx, ny, dx, dy, h) {
  const sx = nx + 1, p = new Float64Array(h.length), q = new Float64Array(h.length);
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    p[n] = i && i < nx ? (h[n + 1] - h[n - 1]) / (2 * dx) : i ? (3 * h[n] - 4 * h[n - 1] + h[n - 2]) / (2 * dx) : (4 * h[n + 1] - 3 * h[n] - h[n + 2]) / (2 * dx);
    q[n] = j && j < ny ? (h[n + sx] - h[n - sx]) / (2 * dy) : j ? (3 * h[n] - 4 * h[n - sx] + h[n - 2 * sx]) / (2 * dy) : (4 * h[n + sx] - 3 * h[n] - h[n + 2 * sx]) / (2 * dy);
  }
  return [p, q];
}

/**
 * Light on the wall from a surface, before the blur of the light source, and then with it.
 * The screen has the same cells as the picture plus `pad` cells all round.
 * 1 means the brightness of the average of the picture if every ray hit it.
 */
export function shine(S, nx, ny, h, view = {}) {
  const sx = nx + 1, dx = S.width / nx, dy = S.height / ny, [p, q] = view.slopes || slopes(nx, ny, dx, dy, h), N = h.length, X = new Float64Array(N), Y = new Float64Array(N), P = new Float64Array(N);
  const [pw, ph] = view.picture || S.picture, cx = pw / nx, cy = ph / ny, rx = S.blur[0] / cx, ry = S.blur[1] / cy;
  const pad = view.pad ?? Math.min(48, Math.ceil(Math.max(rx, ry)) + 2), W = nx + 1 + 2 * pad, H = ny + 1 + 2 * pad, raw = new Float64Array(W * H);
  let total = 0, inside = 0;
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) { const r = S.land((i - nx / 2) * dx, (j - ny / 2) * dy, S.base + h[n], p[n], q[n]); X[n] = r.hit ? r.X / cx + nx / 2 + pad : NaN; Y[n] = r.Y / cy + ny / 2 + pad; P[n] = r.power; }
  // each cell sends a small bundle of rays, spread evenly between its corners, more where they fan out
  const held = new Float64Array(sx * (ny + 1)), clip = (v, hi) => (v < 0 ? 0 : v > hi ? hi : v), far = (a, b) => Math.max(Math.abs(X[a] - X[b]), Math.abs(Y[a] - Y[b]));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const n = j * sx + i, e = n + 1, f = n + sx, g = f + 1, mass = (P[n] + P[e] + P[f] + P[g]) / 4, K = Math.max(2, Math.min(12, Math.ceil(1.6 * Math.max(far(n, e), far(f, g), far(n, f), far(e, g))) || 2)), m = mass / (K * K); total += mass;
    for (let b = 0; b < K; b++) for (let a = 0; a < K; a++) {
      const s = (a + 0.5) / K, t = (b + 0.5) / K, c0 = (1 - s) * (1 - t), c1 = s * (1 - t), c2 = (1 - s) * t, c3 = s * t, x = X[n] * c0 + X[e] * c1 + X[f] * c2 + X[g] * c3, y = Y[n] * c0 + Y[e] * c1 + Y[f] * c2 + Y[g] * c3; if (!(x === x)) continue;
      if (x > pad - 0.5 && y > pad - 0.5 && x < pad + nx + 0.5 && y < pad + ny + 0.5) inside += m;
      drop(held, sx, clip(x - pad, nx - 1e-9), clip(y - pad, ny - 1e-9), m);
      if (x >= 0 && y >= 0 && x < W - 1 && y < H - 1) drop(raw, W, x, y, m);
    }
  }
  const scale = nx * ny / total; for (let i = 0; i < raw.length; i++) raw[i] *= scale; for (let i = 0; i < held.length; i++) held[i] *= scale;
  const seen = disc(raw, W, H, rx, ry);
  // nodes on the rim stand for half a cell, so a sharp picture would look dim there: show what is just inside
  const row = (a, b) => { seen[a] = Math.max(seen[a], seen[b]); };
  if (rx < 1.5) for (let j = 0; j <= ny; j++) { const a = (j + pad) * W + pad; row(a, a + 1); row(a + nx, a + nx - 1); }
  if (ry < 1.5) for (let i = 0; i <= nx; i++) { const a = pad * W + pad + i; row(a, a + W); row(a + ny * W, a + (ny - 1) * W); }
  return { W, H, pad, raw, held, X, Y, seen, rx, ry, kept: inside / total };
}

const drop = (v, W, x, y, m) => { const a = x | 0, b = y | 0, s = x - a, t = y - b, o = b * W + a; v[o] += m * (1 - s) * (1 - t); v[o + 1] += m * s * (1 - t); v[o + W] += m * (1 - s) * t; v[o + W + 1] += m * s * t; };

/** Blur by an evenly bright ellipse with half-widths rx, ry in cells. Light is conserved except over the rim. */
export function disc(v, W, H, rx, ry) {
  if (rx < 0.3 && ry < 0.3) return Float64Array.from(v);
  rx = Math.max(rx, 0.3); ry = Math.max(ry, 0.3);
  const out = new Float64Array(v.length), sum = new Float64Array((W + 1) * H), R = Math.ceil(ry + 0.5), rows = []; let area = 0;
  for (let y = 0; y < H; y++) for (let x = 0, k = y * (W + 1); x < W; x++, k++) sum[k + 1] = sum[k] + v[y * W + x];
  // half-width of the ellipse in each row, averaged over the height of the row
  for (let d = -R; d <= R; d++) { let s = 0; for (let k = 0; k < 8; k++) { const t = (d + (k + 0.5) / 8 - 0.5) / ry; if (t * t < 1) s += rx * Math.sqrt(1 - t * t) / 8; } if (s > 0) { rows.push([d, s]); area += 2 * s; } }
  for (const [d, r] of rows) for (let y = Math.max(0, -d); y < Math.min(H, H - d); y++) {
    const base = (y + d) * (W + 1), o = y * W;
    // part sums read between cells, so the width need not be whole
    for (let x = 0; x < W; x++) {
      let a = x + 0.5 - r, b = x + 0.5 + r; a = a < 0 ? 0 : a; b = b > W ? W : b; const i = a | 0, j = b | 0;
      out[o + x] += (j < W ? sum[base + j] + (b - j) * (sum[base + j + 1] - sum[base + j]) : sum[base + W]) - sum[base + i] - (a - i) * (sum[base + i + 1] - sum[base + i]);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= area; return out;
}

/** How alike two pictures are: correlation, and rms difference as a share of the average brightness. */
export function compare(a, b) {
  let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; const n = a.length; for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; } sa /= n; sb /= n;
  for (let i = 0; i < n; i++) { const x = a[i] / sa - 1, y = b[i] / sb - 1; aa += x * x; bb += y * y; ab += x * y; }
  return { match: aa * bb > 0 ? ab / Math.sqrt(aa * bb) : aa + bb < 1e-9 ? 1 : 0, off: Math.sqrt(Math.max(0, aa + bb - 2 * ab) / n) };
}
export function crop({ W, pad }, v, nx, ny) { const out = new Float64Array((nx + 1) * (ny + 1)); for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) out[n] = v[(j + pad) * W + i + pad]; return out; }

/**
 * The picture to ask for so that, after the blur of the light source, it comes closest to
 * the goal (Richardson-Lucy). Light spilling over the frame is allowed for.
 */
export function sharpened(goal, nx, ny, rx, ry, floor, turns = 12) {
  const pad = Math.ceil(Math.max(rx, ry)) + 2, W = nx + 1 + 2 * pad, H = ny + 1 + 2 * pad, sx = nx + 1, N = goal.length, box = { W, pad }, g = Float64Array.from(goal);
  if (Math.max(rx, ry) < 0.5) return g;
  const blur = (v) => { const a = new Float64Array(W * H); for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) a[(j + pad) * W + i + pad] = v[n]; return crop(box, disc(a, W, H, rx, ry), nx, ny); };
  const edge = blur(new Float64Array(N).fill(1)), ratio = new Float64Array(N);
  for (let k = 0; k < turns; k++) {
    const seen = blur(g); for (let i = 0; i < N; i++) ratio[i] = goal[i] / seen[i]; const b = blur(ratio); let m = 0;
    for (let i = 0; i < N; i++) { g[i] = Math.max(floor, g[i] * b[i] / edge[i]); m += g[i]; } for (let i = 0; i < N; i++) g[i] *= N / m;
  }
  return g;
}

/** Slanted light enters a block through its flat face, so it never reaches a strip along the top of the carved one. This is the share it does reach. */
function litShare(S) {
  if (S.kind === 'mirror' || !S.slant) return 1; S.arrive(0, 0, S.base, 0, 0);
  const guess = Math.min(0.15 * S.height, 0.03 * S.width * S.height / Math.abs(S.bend[1])), strip = (S.base + guess) * Math.abs(S.a[1] / S.a[2]), lit = 1 - strip / S.height;
  if (lit < 0.3) throw new Error('the block is too thick for its height to be lit at this slant: make it larger or thinner'); return lit;
}

/**
 * S: a scene. want: brightness wanted at the (nx+1)(ny+1) nodes of the picture, in the
 * frame of the piece (see picture.js). Returns the surface and how well it does.
 */
export function design(S, nx, ny, want, { rounds = 8, dark = 0.06, sharpen = true, report } = {}) {
  const sx = nx + 1, N = sx * (ny + 1), dx = S.width / nx, dy = S.height / ny, [pw, ph] = S.picture;
  let top = 0, mean = 0; for (const v of want) { if (!(v >= 0)) throw new Error('the picture has values that are not brightnesses'); top = Math.max(top, v); } if (!(top > 0)) throw new Error('the picture is completely black, so there is nowhere to send the light');
  let least = Infinity; for (const v of want) least = Math.min(least, v); if (top - least < 0.02 * top) throw new Error('the picture is one even brightness, which is what a flat window gives');
  const goal = want.map((v) => dark + (1 - dark) * v / top); for (const v of goal) mean += v; mean /= N; for (let i = 0; i < N; i++) goal[i] /= mean;
  const ask = sharpen ? sharpened(goal, nx, ny, S.blur[0] * nx / pw, S.blur[1] * ny / ph, 0.5 * dark / mean) : goal;
  // work in stretched coordinates in which the needed slope is exactly the gradient of the transport potential
  const s = S.bend.map((b) => Math.sqrt(Math.abs(b))), f = new Float64Array(N), lit = litShare(S);
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) f[n] = Math.max(1e-3, S.land((i - nx / 2) * dx, (j * lit - ny / 2) * dy, S.base, 0, 0).power);
  const lx = pw / s[0], ly = ph / s[1], hx = lx / nx, hy = ly / ny, flat = new Float64Array(nx * ny).fill(1);
  const plan = transport({ nx, ny, lx, ly, tx: S.width / s[0], ty: lit * S.height / s[1], f: ask, g: f }), [U, V] = invert(nx, ny, lx, ly, S.width / s[0], lit * S.height / s[1], plan.u, lit);
  const p = new Float64Array(N), q = new Float64Array(N); let h = new Float64Array(N), best = null, flow = null;
  const settle = () => {
    for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) { const a = S.aim((i - nx / 2) * dx, (j - ny / 2) * dy, S.base + h[n], (U[n] / nx - 0.5) * pw, (V[n] / ny - 0.5) * ph); p[n] = a[0]; q[n] = a[1]; }
    h = integrate(nx, ny, dx, dy, p, q, flat); let low = Infinity; for (const v of h) if (v < low) low = v; for (let i = 0; i < N; i++) h[i] -= low;
  };
  for (let k = 0; k < 4; k++) settle();
  for (let r = 0; r < Math.max(1, rounds); r++) {
    const lit = shine(S, nx, ny, h), seen = crop(lit, lit.seen, nx, ny), score = compare(seen, goal);
    if (!best || score.off < best.off) best = { h: Float64Array.from(h), ...score, seen, kept: lit.kept, round: r };
    if (report) report({ round: r, rounds, ...score, h, seen });
    if (r === rounds - 1 || r - best.round > 2) break;
    // No surface can follow the plan exactly once rays are steep or slanted. So look at where the light
    // really went, and work out the smallest flow along the wall that would even out the difference.
    const b = new Float64Array(N), cell = new Float64Array(nx * ny); let m = 0, k = 0;
    for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) { b[n] = ask[n] * (i && i < nx ? 1 : 0.5) * (j && j < ny ? 1 : 0.5); m += b[n]; k += lit.held[n]; }
    for (let n = 0; n < N; n++) b[n] = (b[n] - lit.held[n] * m / k) * hx * hy;
    for (let j = 0, c = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) { const n = j * sx + i; cell[c] = (ask[n] + ask[n + 1] + ask[n + sx] + ask[n + sx + 1]) / 4; }
    flow = solver(nx, ny, hy / hx, cell, cell, null).solve(b, 1e-3, 30);
    for (let n = 0; n < N; n++) {
      const x = Math.max(0, Math.min(nx - 1e-9, lit.X[n] - lit.pad)), y = Math.max(0, Math.min(ny - 1e-9, lit.Y[n] - lit.pad)); if (!(x === x)) continue;
      const i = x | 0, j = y | 0, c = j * sx + i, a = x - i, d = y - j, gx = ((flow[c + 1] - flow[c]) * (1 - d) + (flow[c + sx + 1] - flow[c + sx]) * d) / (hx * hx), gy = ((flow[c + sx] - flow[c]) * (1 - a) + (flow[c + sx + 1] - flow[c + 1]) * a) / (hy * hy);
      const lim = (v) => Math.max(-8, Math.min(8, v)); U[n] = x + lim(gx); V[n] = y + lim(gy);
    }
    settle();
  }
  const [P, Q] = slopes(nx, ny, dx, dy, best.h); let relief = 0, steep = 0, tight = Infinity;
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    relief = Math.max(relief, best.h[n]); steep = Math.max(steep, Math.hypot(P[n], Q[n]));
    if (i && j && i < nx && j < ny) { const a = (best.h[n + 1] + best.h[n - 1] - 2 * best.h[n]) / (dx * dx), c = (best.h[n + sx] + best.h[n - sx] - 2 * best.h[n]) / (dy * dy), b = (best.h[n + sx + 1] - best.h[n + sx - 1] - best.h[n - sx + 1] + best.h[n - sx - 1]) / (4 * dx * dy), k = (a + c) / 2 + Math.hypot((a - c) / 2, b); if (k > 1 / tight) tight = 1 / k; }
  }
  if (best.kept < 0.9 || relief > 0.4 * S.distance || relief > Math.max(S.width, S.height)) throw new Error('no surface can bend the light that sharply: move the wall further away, or make the picture smaller');
  return { ...best, S, nx, ny, goal, lift: plan.lift, steps: plan.steps, relief, steep: Math.atan(steep) * 180 / Math.PI, tight };
}

/** The same, in a blank of a given thickness: the thinnest part is whatever the relief leaves. */
export function designIn(blank, S, scene, ...rest) {
  let D = design(S, ...rest);
  for (let k = 0; k < 2; k++) { const base = blank - D.relief; if (base < 0.5) throw new Error(`the surface is ${D.relief.toFixed(1)} mm deep, so a ${blank} mm blank is too thin: use one of at least ${Math.ceil(D.relief + 1)} mm, or move the wall further away`); D = design(scene(base), ...rest); }
  D.S = scene(blank - D.relief); return D;
}
