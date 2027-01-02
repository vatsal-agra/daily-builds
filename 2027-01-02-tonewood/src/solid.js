// The slow model: a bar as a three-dimensional solid with grain, solved with finite elements.
// Shares nothing with the beam model except the material numbers.
// Axes: x along the grain and the bar, y across the width, z up.

/** 6x6 stiffness of wood from its nine constants (order xx yy zz yz xz xy). */
export function grainStiffness(m) {
  const { E, Ey, Ez, G, Gt, Gyz, nxy, nxz, nyz } = m;
  const S = [[1 / E, -nxy / E, -nxz / E], [-nxy / E, 1 / Ey, -nyz / Ey], [-nxz / E, -nyz / Ey, 1 / Ez]];
  const [[a, b, c], [d, e, f], [g, h, i]] = S, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const I = [[e * i - f * h, c * h - b * i, b * f - c * e], [f * g - d * i, a * i - c * g, c * d - a * f], [d * h - e * g, b * g - a * h, a * e - b * d]].map((r) => r.map((x) => x / det));
  if (!(det > 0 && I[0][0] > 0 && I[1][1] > 0 && I[2][2] > 0)) throw new Error('these material numbers are not physically possible');
  return [...I.map((r) => [...r, 0, 0, 0]), [0, 0, 0, Gyz, 0, 0], [0, 0, 0, 0, G, 0], [0, 0, 0, 0, 0, Gt]];
}

const GP = [-Math.sqrt(0.6), 0, Math.sqrt(0.6)], GW = [5 / 9, 8 / 9, 5 / 9];
const lag = (t) => [t * (t - 1) / 2, 1 - t * t, t * (t + 1) / 2], dlag = (t) => [t - 0.5, -2 * t, t + 0.5];

/**
 * shape: { b, lines: [x positions of element borders], top(x), bottom(x), solidAt?(x,y,z) }
 * nz is the number of elements through the thickness: two are not enough for a short bar
 * with a deep hollow (17 cents out), four are within about 2 cents.
 * ny across the width: one is enough for bending, twisting needs two (4% high otherwise).
 * Returns modes [{ f, kind: 'bend' | 'twist' | 'side', uz: along the middle of the top }], lowest first.
 */
export function solidModes(shape, mat, { ny = 1, nz = 4, steps = 44 } = {}) {
  const { b, lines, top, bottom, solidAt } = shape, nx = lines.length - 1, C = grainStiffness(mat);
  const sy = 2 * ny + 1, sz = 2 * nz + 1, per = sy * sz * 3, sx = 2 * nx + 1, n = sx * per, bw = 3 * per - 1, w = bw + 1;
  const X = new Float64Array(n);
  for (let i = 0; i < sx; i++) {
    const e = i >> 1, x = i % 2 ? (lines[e] + lines[e + 1]) / 2 : lines[e], z0 = bottom(x), z1 = top(x);
    for (let j = 0; j < sy; j++) for (let k = 0; k < sz; k++) { const q = (i * sy * sz + j * sz + k) * 3; X[q] = x; X[q + 1] = b * (j / (sy - 1) - 0.5); X[q + 2] = z0 + (z1 - z0) * k / (sz - 1); }
  }
  const K = new Float64Array(n * w), M = new Float64Array(n * sy * sz * 3);          // upper bands; M couples equal directions
  const ke = new Float64Array(81 * 81), me = new Float64Array(27 * 27), id = new Int32Array(27);
  const N = new Float64Array(27), dN = new Float64Array(81), g = new Float64Array(81), CB = new Float64Array(6);
  for (let ex = 0; ex < nx; ex++) for (let ey = 0; ey < ny; ey++) for (let ez = 0; ez < nz; ez++) {
    let p = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) id[p++] = ((2 * ex + i) * sy + 2 * ey + j) * sz + 2 * ez + k;
    ke.fill(0); me.fill(0);
    // where a cord hole passes, sample finely and leave the hole out
    const cut = solidAt && shape.holeNear(lines[ex], lines[ex + 1]), sub = cut ? 3 : 1, suby = 1, subz = cut ? Math.max(1, Math.round(10 / nz)) : 1;
    for (let sa = 0; sa < sub; sa++) for (let sb = 0; sb < suby; sb++) for (let sc = 0; sc < subz; sc++)
      for (let ga = 0; ga < 3; ga++) for (let gb = 0; gb < 3; gb++) for (let gc = 0; gc < 3; gc++) {
        const r = -1 + (2 * sa + 1 + GP[ga]) / sub, s = -1 + (2 * sb + 1 + GP[gb]) / suby, t = -1 + (2 * sc + 1 + GP[gc]) / subz;
        const a = lag(r), bb = lag(s), c = lag(t), da = dlag(r), db = dlag(s), dc = dlag(t), J = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        let px = 0, py = 0, pz = 0;
        for (let i = 0, q = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++, q++) {
          N[q] = a[i] * bb[j] * c[k]; dN[3 * q] = da[i] * bb[j] * c[k]; dN[3 * q + 1] = a[i] * db[j] * c[k]; dN[3 * q + 2] = a[i] * bb[j] * dc[k];
          const o = id[q] * 3; px += N[q] * X[o]; py += N[q] * X[o + 1]; pz += N[q] * X[o + 2];
          for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) J[3 * u + v] += dN[3 * q + u] * X[o + v];
        }
        if (cut && !solidAt(px, py, pz)) continue;
        const [A, B, CC, D, E, F, G, H, I] = J, det = A * (E * I - F * H) - B * (D * I - F * G) + CC * (D * H - E * G);
        const wm = GW[ga] * GW[gb] * GW[gc] * det / (sub * suby * subz), wt = wm * (mat.vary ? mat.vary(px) : 1);
        const iv = [E * I - F * H, CC * H - B * I, B * F - CC * E, F * G - D * I, A * I - CC * G, CC * D - A * F, D * H - E * G, B * G - A * H, A * E - B * D];
        for (let q = 0; q < 27; q++) for (let u = 0; u < 3; u++) g[3 * q + u] = (iv[3 * u] * dN[3 * q] + iv[3 * u + 1] * dN[3 * q + 1] + iv[3 * u + 2] * dN[3 * q + 2]) / det;
        for (let i = 0; i < 27; i++) for (let u = 0; u < 3; u++) {
          const gx = g[3 * i], gy = g[3 * i + 1], gz = g[3 * i + 2];
          if (u === 0) { for (let q = 0; q < 3; q++) CB[q] = gx * C[0][q]; CB[3] = 0; CB[4] = gz * C[4][4]; CB[5] = gy * C[5][5]; }
          else if (u === 1) { for (let q = 0; q < 3; q++) CB[q] = gy * C[1][q]; CB[3] = gz * C[3][3]; CB[4] = 0; CB[5] = gx * C[5][5]; }
          else { for (let q = 0; q < 3; q++) CB[q] = gz * C[2][q]; CB[3] = gy * C[3][3]; CB[4] = gx * C[4][4]; CB[5] = 0; }
          const row = (3 * i + u) * 81;
          for (let j = i; j < 27; j++) {
            const hx = g[3 * j], hy = g[3 * j + 1], hz = g[3 * j + 2];
            ke[row + 3 * j] += wt * (CB[0] * hx + CB[4] * hz + CB[5] * hy);
            ke[row + 3 * j + 1] += wt * (CB[1] * hy + CB[3] * hz + CB[5] * hx);
            ke[row + 3 * j + 2] += wt * (CB[2] * hz + CB[3] * hy + CB[4] * hx);
          }
        }
        for (let i = 0; i < 27; i++) for (let j = i; j < 27; j++) me[27 * i + j] += wm * mat.rho * N[i] * N[j];
      }
    for (let i = 0; i < 81; i++) for (let j = 0; j < i; j++) ke[i * 81 + j] = ke[j * 81 + i];
    for (let i = 0; i < 27; i++) for (let j = 0; j < i; j++) me[i * 27 + j] = me[j * 27 + i];
    const mw = sy * sz * 3;
    for (let i = 0; i < 27; i++) for (let j = 0; j < 27; j++) {
      if (id[j] >= id[i]) M[id[i] * mw + id[j] - id[i]] += me[27 * i + j];
      for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) { const I = 3 * id[i] + u, Q = 3 * id[j] + v; if (Q >= I) K[I * w + Q - I] += ke[(3 * i + u) * 81 + 3 * j + v]; }
    }
  }
  const mw = sy * sz * 3, np = n / 3;
  const mulM = (v) => {
    const o = new Float64Array(n);
    for (let i = 0; i < np; i++) for (let a = 0; a < mw && i + a < np; a++) {
      const m = M[i * mw + a]; if (!m) continue;
      const q = i + a; for (let u = 0; u < 3; u++) { o[3 * i + u] += m * v[3 * q + u]; if (a) o[3 * q + u] += m * v[3 * i + u]; }
    }
    return o;
  };
  const L = lines[nx] - lines[0], hm = (top(0) - bottom(0) || b), shift = mat.E / mat.rho * (hm / (L * L)) ** 2;
  for (let i = 0; i < np; i++) for (let a = 0; a < mw && i + a < np; a++) { const m = M[i * mw + a]; if (m) for (let u = 0; u < 3; u++) K[(3 * i + u) * w + 3 * a] += shift * m; }
  // banded U'U, then Lanczos on (K + shift M)^-1 M with the six rigid motions taken out
  for (let i = 0; i < n; i++) {
    const ri = i * w, end = Math.min(w, n - i), d = K[ri];
    if (!(d > 0)) throw new Error('the solid model broke down: the shape has a part with no thickness');
    const s = 1 / Math.sqrt(d); for (let a = 0; a < end; a++) K[ri + a] *= s;
    for (let a = 1; a < end; a++) { const f = K[ri + a]; if (f) { const rj = (i + a) * w - a; for (let c = a; c < end; c++) K[rj + c] -= f * K[ri + c]; } }
  }
  const solve = (v) => {
    for (let i = 0; i < n; i++) { const ri = i * w, end = Math.min(w, n - i), x = v[i] /= K[ri]; for (let a = 1; a < end; a++) v[i + a] -= K[ri + a] * x; }
    for (let i = n - 1; i >= 0; i--) { const ri = i * w, end = Math.min(w, n - i); let s = v[i]; for (let a = 1; a < end; a++) s -= K[ri + a] * v[i + a]; v[i] = s / K[ri]; }
  };
  const dot = (a, c) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * c[i]; return s; };
  const basis = [], Mb = [];
  const clean = (v) => { for (let pass = 0; pass < 2; pass++) for (let j = 0; j < basis.length; j++) { const c = dot(v, Mb[j]); for (let i = 0; i < n; i++) v[i] -= c * basis[j][i]; } };
  const push = (v) => { const m = mulM(v), s = 1 / Math.sqrt(dot(v, m)); for (let i = 0; i < n; i++) { v[i] *= s; m[i] *= s; } basis.push(v); Mb.push(m); return 1 / s; };
  for (let r = 0; r < 6; r++) {
    const v = new Float64Array(n);
    for (let i = 0; i < np; i++) { const x = X[3 * i] - lines[0] - L / 2, y = X[3 * i + 1], z = X[3 * i + 2]; if (r < 3) v[3 * i + r] = 1; else if (r === 3) { v[3 * i + 1] = -z; v[3 * i + 2] = y; } else if (r === 4) { v[3 * i] = z; v[3 * i + 2] = -x; } else { v[3 * i] = -y; v[3 * i + 1] = x; } }
    clean(v); push(v);
  }
  let v = new Float64Array(n), seed = 12345;
  for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) % 2147483648; const t = (X[3 * ((i / 3) | 0)] - lines[0]) / L; v[i] = (seed / 2147483648 - 0.5) * 0.3 + (i % 3 === 2 ? Math.cos(7 * t) + (X[i - 1] / b) * Math.cos(3 * t + 0.4) : 0); }
  clean(v); push(v);
  const al = [], be = [];
  for (let s = 0; s < steps; s++) {
    const y = mulM(basis[basis.length - 1]); solve(y);
    al.push(dot(y, Mb[Mb.length - 1])); clean(y); be.push(push(y));
  }
  // eigenvalues of the small tridiagonal matrix by bisection, vectors by recurrence on the inverse
  const m = al.length, count = (x) => { let c = 0, d = 1; for (let i = 0; i < m; i++) { d = al[i] - x - (i ? be[i - 1] ** 2 / (d || 1e-300) : 0); if (d > 0) c++; } return c; };
  const modes = [];
  for (let k = 0; k < 14; k++) {
    let lo = 0, hi = 1 / shift; for (let it = 0; it < 100; it++) { const mid = (lo + hi) / 2; if (count(mid) > k) lo = mid; else hi = mid; }
    const th = (lo + hi) / 2, c = tri(al, be, th * (1 + 1e-13)), u = new Float64Array(n);
    if (Math.abs(c[m - 1] * be[m - 1]) > 1e-6 * th) continue;                        // not settled yet
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) u[i] += c[j] * basis[6 + j][i];
    const lam = 1 / th - shift, mid = (sy >> 1) * sz + sz - 1; let side = 0, all = 0, odd = 0, up = 0, along = 0;
    for (let i = 0; i < np; i++) {
      const jj = Math.floor(i / sz) % sy, mir = i + (sy - 1 - 2 * jj) * sz, z = u[3 * i + 2], o = u[3 * mir + 2];
      all += u[3 * i] ** 2 + u[3 * i + 1] ** 2 + z * z; side += u[3 * i + 1] ** 2; along += u[3 * i] ** 2; up += ((z + o) / 2) ** 2; odd += ((z - o) / 2) ** 2;
    }
    const kind = up > odd && up > side && up > along ? 'bend' : odd > side && odd > along ? 'twist' : 'side';
    modes.push({ f: Math.sqrt(Math.max(lam, 0)) / (2 * Math.PI), kind, uz: Array.from({ length: sx }, (_, i) => u[(i * sy * sz + mid) * 3 + 2]), x: Array.from({ length: sx }, (_, i) => X[(i * sy * sz) * 3]) });
  }
  return modes;
}

/** Eigenvector of a symmetric tridiagonal matrix by inverse iteration with pivoting. */
function tri(al, be, th) {
  const n = al.length; let x = Array.from({ length: n }, (_, i) => 1 + (i * 0.37) % 0.5);
  for (let it = 0; it < 3; it++) {
    const a = al.map((v) => v - th), b = be.slice(0, n - 1), c = new Array(n).fill(0), lo = be.slice(0, n - 1), r = x.slice();
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(lo[i]) > Math.abs(a[i])) { [a[i], lo[i]] = [lo[i], a[i]]; [b[i], a[i + 1]] = [a[i + 1], b[i]]; if (i < n - 2) { c[i] = b[i + 1]; b[i + 1] = 0; } [r[i], r[i + 1]] = [r[i + 1], r[i]]; }
      const f = lo[i] / (a[i] || 1e-300); a[i + 1] -= f * b[i]; if (i < n - 2) b[i + 1] -= f * c[i]; r[i + 1] -= f * r[i];
    }
    for (let i = n - 1; i >= 0; i--) r[i] = (r[i] - (i < n - 1 ? b[i] * r[i + 1] : 0) - (i < n - 2 ? c[i] * r[i + 2] : 0)) / (a[i] || 1e-300);
    const s = 1 / Math.sqrt(r.reduce((p, q) => p + q * q, 0)); x = r.map((v) => v * s);
  }
  return x;
}
