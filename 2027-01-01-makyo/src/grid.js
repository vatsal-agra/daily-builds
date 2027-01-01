// Solves div(M grad u) = -b on a grid of nodes with free edges, by conjugate gradients
// with a multigrid helper. Everything here works in "amount per node", so b must sum to 0.

/** Edge weights from per-cell coefficients. a: along x, c: along y, b: the cross term (may be null). */
function edges(nx, ny, a, c, ratio) {
  const sx = nx + 1, wx = new Float64Array(sx * (ny + 1)), wy = new Float64Array(sx * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, n = j * sx + i, p = a[k] * ratio / 2, q = c[k] / ratio / 2;
    wx[n] += p; wx[n + sx] += p; wy[n] += q; wy[n + 1] += q;
  }
  const diag = new Float64Array(sx * (ny + 1));
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) diag[n] = (i < nx ? wx[n] : 0) + (i ? wx[n - 1] : 0) + (j < ny ? wy[n] : 0) + (j ? wy[n - sx] : 0);
  return { nx, ny, sx, wx, wy, diag, inv: diag.map((d) => 1 / d) };
}

function levels(nx, ny, a, c, ratio) {
  const out = [edges(nx, ny, a, c, ratio)];
  while (nx % 2 === 0 && ny % 2 === 0 && Math.min(nx, ny) > 4) {
    const mx = nx / 2, my = ny / 2, a2 = new Float64Array(mx * my), c2 = new Float64Array(mx * my);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const k = 2 * j * nx + 2 * i, m = j * mx + i;
      a2[m] = (a[k] + a[k + 1] + a[k + nx] + a[k + nx + 1]) / 4; c2[m] = (c[k] + c[k + 1] + c[k + nx] + c[k + nx + 1]) / 4;
    }
    [nx, ny, a, c] = [mx, my, a2, c2]; out.push(edges(nx, ny, a, c, ratio));
  }
  for (const L of out) { L.x = new Float64Array(L.diag.length); L.b = new Float64Array(L.diag.length); L.r = new Float64Array(L.diag.length); }
  return out;
}

function sweep({ nx, ny, sx, wx, wy, inv }, x, b, colour) {
  for (let j = 0; j <= ny; j++) for (let i = (j + colour) & 1, n = j * sx + i; i <= nx; i += 2, n += 2) {
    let s = b[n];
    if (i < nx) s += wx[n] * x[n + 1]; if (i) s += wx[n - 1] * x[n - 1];
    if (j < ny) s += wy[n] * x[n + sx]; if (j) s += wy[n - sx] * x[n - sx];
    x[n] = s * inv[n];
  }
}

function cycle(L, l) {
  const g = L[l], { nx, ny, sx, wx, wy, diag, x, b, r } = g;
  x.fill(0);
  if (l === L.length - 1) { for (let k = 0; k < 30; k++) { sweep(g, x, b, 0); sweep(g, x, b, 1); } for (let k = 0; k < 30; k++) { sweep(g, x, b, 1); sweep(g, x, b, 0); } return; }
  for (let k = 0; k < 2; k++) { sweep(g, x, b, 0); sweep(g, x, b, 1); }
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    let s = b[n] - diag[n] * x[n];
    if (i < nx) s += wx[n] * x[n + 1]; if (i) s += wx[n - 1] * x[n - 1];
    if (j < ny) s += wy[n] * x[n + sx]; if (j) s += wy[n - sx] * x[n - sx];
    r[n] = s;
  }
  const C = L[l + 1], cs = C.sx; C.b.fill(0);
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    const m = (j >> 1) * cs + (i >> 1), v = r[n];
    if (i & 1) { if (j & 1) { const q = v / 4; C.b[m] += q; C.b[m + 1] += q; C.b[m + cs] += q; C.b[m + cs + 1] += q; } else { C.b[m] += v / 2; C.b[m + 1] += v / 2; } } else if (j & 1) { C.b[m] += v / 2; C.b[m + cs] += v / 2; } else C.b[m] += v;
  }
  cycle(L, l + 1);
  const X = C.x;
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    const m = (j >> 1) * cs + (i >> 1);
    x[n] += i & 1 ? (j & 1 ? (X[m] + X[m + 1] + X[m + cs] + X[m + cs + 1]) / 4 : (X[m] + X[m + 1]) / 2) : j & 1 ? (X[m] + X[m + cs]) / 2 : X[m];
  }
  for (let k = 0; k < 2; k++) { sweep(g, x, b, 1); sweep(g, x, b, 0); }
}

const centre = (v) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; s /= v.length; for (let i = 0; i < v.length; i++) v[i] -= s; };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * nx, ny cells; ratio = dy/dx; a, c, cross: per-cell coefficients (cross may be null).
 * Returns { solve(b, tol, maxIterations) }, usable for several right-hand sides.
 */
export function solver(nx, ny, ratio, a, c, cross) {
  const L = levels(nx, ny, a, c, ratio), F = L[0], { sx, wx, wy, diag } = F, n = diag.length;
  const apply = (p, q) => {
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      let s = diag[k] * p[k];
      if (i < nx) s -= wx[k] * p[k + 1]; if (i) s -= wx[k - 1] * p[k - 1];
      if (j < ny) s -= wy[k] * p[k + sx]; if (j) s -= wy[k - sx] * p[k - sx];
      q[k] = s;
    }
    // the cross term acts as springs along the two diagonals of each cell, one of them negative
    if (cross) for (let j = 0, m = 0; j < ny; j++) for (let i = 0; i < nx; i++, m++) {
      const k = j * sx + i, w = cross[m] / 2, u = w * (p[k + sx + 1] - p[k]), v = w * (p[k + 1] - p[k + sx]);
      q[k + sx + 1] += u; q[k] -= u; q[k + 1] -= v; q[k + sx] += v;
    }
  };
  return {
    solve(b, tol = 1e-6, most = 60) {
      const x = new Float64Array(n), r = Float64Array.from(b), q = new Float64Array(n), z = F.x; centre(r);
      const stop = tol * tol * dot(r, r); if (!(stop > 0)) return x;
      F.b.set(r); cycle(L, 0); centre(z);
      const p = Float64Array.from(z); let rz = dot(r, z);
      for (let it = 0; it < most; it++) {
        apply(p, q); const al = rz / dot(p, q);
        for (let i = 0; i < n; i++) { x[i] += al * p[i]; r[i] -= al * q[i]; }
        if (dot(r, r) < stop) break;
        F.b.set(r); cycle(L, 0); centre(z);
        const next = dot(r, z), be = next / rz; rz = next; for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
      }
      centre(x); return x;
    },
  };
}

/** The surface whose slopes are closest to (p, q), by least squares. Spacing dx, dy. */
export function integrate(nx, ny, dx, dy, p, q, ready) {
  const sx = nx + 1, b = new Float64Array(sx * (ny + 1)), ratio = dy / dx;
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    if (i < nx) { const f = (j && j < ny ? 1 : 0.5) * ratio * dx * (p[n] + p[n + 1]) / 2; b[n] -= f; b[n + 1] += f; }
    if (j < ny) { const f = (i && i < nx ? 1 : 0.5) / ratio * dy * (q[n] + q[n + sx]) / 2; b[n] -= f; b[n + sx] += f; }
  }
  const one = ready || new Float64Array(nx * ny).fill(1);
  return solver(nx, ny, ratio, one, one, null).solve(b, 1e-8, 40);
}
