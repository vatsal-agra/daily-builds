import { solver } from './grid.js';

// Optimal transport between two rectangles, the picture on the wall and the face of the piece.
// It finds which spot of the piece should light each spot of the wall, as the gradient of a
// convex function on the picture,
//   Phi(x) = (Kx x^2 + Ky y^2) / 2 + u(x),   K = size of piece / size of picture,
// by solving det(D^2 Phi) g(grad Phi) = f with Newton steps, coarse grid first. Here f is the
// brightness wanted and g the light falling on the piece. Working from the wall back to the
// piece keeps the sharp edges of the picture on the grid, where they do no harm.
// Edges go to edges, so u has zero slope across every edge.

const nodes = (nx, ny) => (nx + 1) * (ny + 1);

/** Halves a grid of nodes, keeping the total. */
function coarser(nx, ny, v) {
  const mx = nx / 2, my = ny / 2, sx = nx + 1, out = new Float64Array(nodes(mx, my));
  const at = (i, j) => v[Math.abs(j > ny ? 2 * ny - j : j) * sx + Math.abs(i > nx ? 2 * nx - i : i)];
  for (let j = 0, n = 0; j <= my; j++) for (let i = 0; i <= mx; i++, n++) {
    let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) s += at(2 * i + a, 2 * j + b) * (a ? 1 : 2) * (b ? 1 : 2);
    out[n] = s / 16;
  }
  return out;
}
/** Doubles a grid with cubic interpolation, which keeps second differences sensible. */
export function finer(mx, my, v) {
  const nx = 2 * mx, ny = 2 * my, t = new Float64Array((nx + 1) * (my + 1)), out = new Float64Array(nodes(nx, ny)), m = (i, n) => (i < 0 ? -i : i > n ? 2 * n - i : i);
  const mid = (a, b, c, d) => (9 * (b + c) - a - d) / 16;
  for (let j = 0; j <= my; j++) for (let i = 0; i <= nx; i++) { const r = j * (mx + 1), h = i >> 1; t[j * (nx + 1) + i] = i & 1 ? mid(v[r + m(h - 1, mx)], v[r + h], v[r + h + 1], v[r + m(h + 2, mx)]) : v[r + h]; }
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const h = j >> 1, s = nx + 1; out[j * s + i] = j & 1 ? mid(t[m(h - 1, my) * s + i], t[h * s + i], t[(h + 1) * s + i], t[m(h + 2, my) * s + i]) : t[h * s + i]; }
  return out;
}

/** One size of grid. Everything about the current u is worked out by look(). */
function stage(nx, ny, hx, hy, Kx, Ky, f, g) {
  const sx = nx + 1, N = nodes(nx, ny), A = new Float64Array(N), B = new Float64Array(N), C = new Float64Array(N), G = new Float64Array(N), det = new Float64Array(N);
  const weight = (i, j) => (i && i < nx ? 1 : 0.5) * (j && j < ny ? 1 : 0.5);
  let fs = 0; for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) fs += f[n] * weight(i, j);
  /** Fills A, B, C (second derivatives), G and returns the size of the error and the smallest det. */
  function look(u) {
    let low = Infinity, sum = 0;
    for (let j = 0, n = 0; j <= ny; j++) {
      const up = j < ny ? sx : -sx, dn = j ? -sx : sx;
      for (let i = 0; i <= nx; i++, n++) {
        const r = i < nx ? 1 : -1, l = i ? -1 : 1, c = u[n];
        A[n] = Kx + (u[n + r] - 2 * c + u[n + l]) / (hx * hx); C[n] = Ky + (u[n + up] - 2 * c + u[n + dn]) / (hy * hy);
        B[n] = (u[n + r + up] - u[n + l + up] - u[n + r + dn] + u[n + l + dn]) / (4 * hx * hy);
        det[n] = A[n] * C[n] - B[n] * B[n]; if (det[n] < low || A[n] <= 0) low = A[n] <= 0 ? -1 : det[n];
        // where this node's light lands, as a position in the target grid
        let s = i + (u[n + r] - u[n + l]) / (2 * hx * hx * Kx), t = j + (u[n + up] - u[n + dn]) / (2 * hy * hy * Ky);
        s = s < 0 ? 0 : s > nx ? nx : s; t = t < 0 ? 0 : t > ny ? ny : t;
        const a = Math.min(nx - 1, s | 0), b = Math.min(ny - 1, t | 0), k = b * sx + a; s -= a; t -= b;
        G[n] = (g[k] * (1 - s) + g[k + 1] * s) * (1 - t) + (g[k + sx] * (1 - s) + g[k + sx + 1] * s) * t;
        sum += det[n] * G[n] * weight(i, j);
      }
    }
    const c = sum / fs; let e = 0;
    for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) { const r = det[n] * G[n] / (c * f[n]) - 1; e += r * r * f[n] * weight(i, j); }
    return { low, c, err: Math.sqrt(e / fs) };
  }
  function direction(c) {
    const m = nx * ny, a = new Float64Array(m), b = new Float64Array(m), d = new Float64Array(m), rhs = new Float64Array(N), a0 = new Float64Array(N), b0 = new Float64Array(N), d0 = new Float64Array(N);
    for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
      rhs[n] = (det[n] * G[n] - c * f[n]) * weight(i, j) * hx * hy;
      let p = A[n], q = C[n], s = B[n]; const lo = 0.02 * Math.min(Kx, Ky); p = Math.max(p, lo); q = Math.max(q, lo);
      const most = 0.95 * Math.sqrt(p * q); s = Math.max(-most, Math.min(most, s));
      a0[n] = G[n] * q; b0[n] = -G[n] * s; d0[n] = G[n] * p;
    }
    const avg = (v, k) => (v[k] + v[k + 1] + v[k + sx] + v[k + sx + 1]) / 4;
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) { const n = j * sx + i; a[k] = avg(a0, n); b[k] = avg(b0, n); d[k] = avg(d0, n); }
    return solver(nx, ny, hy / hx, a, d, b).solve(rhs, 0.02, 30);
  }
  return { look, direction, N };
}

/**
 * nx, ny: cells. lx, ly: picture size; tx, ty: piece size. f, g: values at the nodes of
 * picture and piece. start: an earlier u on the same grid (skips the coarse grids).
 * Returns { u, err, steps }: err is the rms relative error in brightness.
 */
export function transport(job) {
  const { f, tol = 0.01 } = job, good = Math.max(0.03, 2 * tol);
  let out = once(job), steps = out.steps; if (out.err < good) return { ...out, lift: 0 };
  // Very dark areas make the problem stiff: solve it with the darks lifted, then lower them step by step.
  let low = Infinity, sum = 0; for (const v of f) { low = Math.min(low, v); sum += v; }
  const mean = sum / f.length, lifted = (t) => f.map((v) => v + t * mean); let t = 0.06;
  do { t *= 2; out = once({ ...job, f: lifted(t), start: null }); steps += out.steps; } while (out.err > good && t < 4);
  let shrink = 0.5;
  for (let k = 0; t && k < 40; k++) {
    const next = t * shrink < 0.1 * low / mean ? 0 : t * shrink, r = once({ ...job, f: next ? lifted(next) : f, start: out.u });
    steps += r.steps;
    if (r.err < good) { out = r; t = next; shrink = Math.max(0.3, shrink - 0.1); } else { shrink = (shrink + 1) / 2; if (shrink > 0.97) break; }
  }
  return { ...out, steps, lift: t };
}
function once({ nx, ny, lx, ly, tx, ty, f, g, start, tol = 0.01, most = 40, report }) {
  const Kx = tx / lx, Ky = ty / ly, pyramid = [[nx, ny, f, g]];
  if (!start) while (pyramid[0][0] % 2 === 0 && pyramid[0][1] % 2 === 0 && Math.min(pyramid[0][0], pyramid[0][1]) > 8) { const [a, b, p, q] = pyramid[0]; pyramid.unshift([a / 2, b / 2, coarser(a, b, p), coarser(a, b, q)]); }
  let u = start ? Float64Array.from(start) : null, err = 0, steps = 0;
  pyramid.forEach(([mx, my, p, q], l) => {
    const S = stage(mx, my, lx / mx, ly / my, Kx, Ky, p, q);
    u = u ? (l ? finer(mx / 2, my / 2, u) : u) : new Float64Array(S.N);
    let now = S.look(u), slow = 0;
    for (let k = 0; k < most && now.err > tol && slow < 3; k++) {
      const d = S.direction(now.c); let step = 1, next, v;
      for (;;) {
        v = u.map((x, i) => x + step * d[i]); next = S.look(v);
        if ((next.low > 0 || next.low > now.low) && next.err < now.err * (1 - 0.1 * step)) break;
        step /= 2; if (step < 1e-3) break;
      }
      if (step < 1e-3) { S.look(u); break; }
      slow = next.err > 0.9 * now.err ? slow + 1 : 0; u = v; now = next; steps++;
      if (report) report({ level: l, levels: pyramid.length, mx, err: now.err, step, low: now.low });
    }
    err = now.err;
  });
  return { u, err, steps };
}

/**
 * Turns the map round: where on the picture each node of the piece must send its light.
 * Returns positions U, V in cells of the picture, from 0 to nx and ny. lit: the share of
 * the piece's height, from the bottom, that the map covers; the rest copies its edge.
 */
export function invert(nx, ny, lx, ly, tx, ty, u, lit = 1) {
  const sx = nx + 1, N = nodes(nx, ny), hx = lx / nx, hy = ly / ny, X = new Float64Array(N), Y = new Float64Array(N), U = new Float64Array(N).fill(-1), V = new Float64Array(N);
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    X[n] = i && i < nx ? i + (u[n + 1] - u[n - 1]) / (2 * hx) * nx / tx : i;
    Y[n] = j && j < ny ? j + (u[n + sx] - u[n - sx]) / (2 * hy) * ny / ty : j; Y[n] *= lit;
  }
  const tri = (a, b, c, ua, va, ub, vb, uc, vc) => {
    const x0 = X[a], y0 = Y[a], ex = X[b] - x0, ey = Y[b] - y0, fx = X[c] - x0, fy = Y[c] - y0, D = ex * fy - ey * fx; if (Math.abs(D) < 1e-12) return;
    const i0 = Math.max(0, Math.ceil(Math.min(x0, X[b], X[c]) - 1e-7)), i1 = Math.min(nx, Math.floor(Math.max(x0, X[b], X[c]) + 1e-7)), j0 = Math.max(0, Math.ceil(Math.min(y0, Y[b], Y[c]) - 1e-7)), j1 = Math.min(ny, Math.floor(Math.max(y0, Y[b], Y[c]) + 1e-7));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const s = ((i - x0) * fy - (j - y0) * fx) / D, t = ((j - y0) * ex - (i - x0) * ey) / D; if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const n = j * sx + i; U[n] = ua + s * (ub - ua) + t * (uc - ua); V[n] = va + s * (vb - va) + t * (vc - va);
    }
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const n = j * sx + i; if ((i + j) & 1) { tri(n, n + 1, n + sx, i, j, i + 1, j, i, j + 1); tri(n + sx + 1, n + sx, n + 1, i + 1, j + 1, i, j + 1, i + 1, j); } else { tri(n, n + 1, n + sx + 1, i, j, i + 1, j, i + 1, j + 1); tri(n, n + sx + 1, n + sx, i, j, i + 1, j + 1, i, j + 1); } }
  for (let j = Math.floor(lit * ny) + 1; j <= ny; j++) for (let i = 0; i <= nx; i++) { const n = j * sx + i; U[n] = U[n - sx]; V[n] = ny; }
  // a node missed by rounding takes its neighbours' average
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) if (U[n] < 0) { let a = 0, b = 0, c = 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = n + di + dj * sx; if (i + di >= 0 && i + di <= nx && j + dj >= 0 && j + dj <= ny && U[k] >= 0) { a += U[k] - di; b += V[k] - dj; c++; } } if (c) { U[n] = Math.max(0, Math.min(nx, a / c)); V[n] = Math.max(0, Math.min(ny, b / c)); } }
  return [U, V];
}
