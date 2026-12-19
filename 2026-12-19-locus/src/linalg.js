// Dense linear algebra for small systems (sketches have tens to a few hundred
// unknowns). Matrices are arrays of row arrays (number[][]).

export function zeros(m, n) {
  const A = new Array(m);
  for (let i = 0; i < m; i++) A[i] = new Float64Array(n);
  return A;
}

export function transpose(A, n) {
  const m = A.length;
  const cols = n ?? (m ? A[0].length : 0);
  const T = zeros(cols, m);
  for (let i = 0; i < m; i++) for (let j = 0; j < cols; j++) T[j][i] = A[i][j];
  return T;
}

// Solve S x = b for symmetric positive-definite S by Cholesky. Returns null if
// S is not (numerically) positive definite so the caller can add damping.
export function choleskySolve(S, b) {
  const n = b.length;
  const L = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = S[i][j];
      const Li = L[i], Lj = L[j];
      for (let k = 0; k < j; k++) sum -= Li[k] * Lj[k];
      if (i === j) {
        if (!(sum > 1e-300) || !Number.isFinite(sum)) return null;
        Li[i] = Math.sqrt(sum);
      } else {
        Li[j] = sum / Lj[j];
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i][k] * y[k];
    y[i] = sum / L[i][i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k][i] * x[k];
    x[i] = sum / L[i][i];
  }
  return x;
}

// Reduced row-echelon form with partial pivoting. A pivot smaller than
// tol (relative to the largest entry of the matrix) counts as zero.
export function rref(A, n, relTol = 1e-9) {
  const m = A.length;
  const cols = n ?? (m ? A[0].length : 0);
  const R = A.map((row) => Float64Array.from(row));
  let maxAbs = 0;
  for (const row of R) for (let j = 0; j < cols; j++) maxAbs = Math.max(maxAbs, Math.abs(row[j]));
  const tol = relTol * Math.max(maxAbs, 1e-300);
  const pivots = [];
  let r = 0;
  for (let c = 0; c < cols && r < m; c++) {
    let best = r, bestVal = Math.abs(R[r][c]);
    for (let i = r + 1; i < m; i++) {
      const v = Math.abs(R[i][c]);
      if (v > bestVal) { bestVal = v; best = i; }
    }
    if (bestVal <= tol) {
      for (let i = r; i < m; i++) R[i][c] = 0; // clean numerical dust
      continue;
    }
    [R[r], R[best]] = [R[best], R[r]];
    const pr = R[r];
    const inv = 1 / pr[c];
    for (let j = c; j < cols; j++) pr[j] *= inv;
    for (let i = 0; i < m; i++) {
      if (i === r) continue;
      const f = R[i][c];
      if (f === 0) continue;
      const row = R[i];
      for (let j = c; j < cols; j++) row[j] -= f * pr[j];
    }
    pivots.push(c);
    r++;
  }
  return { R, pivots, rank: pivots.length };
}

export function rank(A, n, relTol) {
  return rref(A, n, relTol).rank;
}

// Basis of the null space {x : A x = 0}, one vector per free column.
export function nullspace(A, n, relTol) {
  const cols = n ?? (A.length ? A[0].length : 0);
  const { R, pivots } = rref(A, cols, relTol);
  const isPivot = new Array(cols).fill(false);
  pivots.forEach((c) => (isPivot[c] = true));
  const basis = [];
  for (let f = 0; f < cols; f++) {
    if (isPivot[f]) continue;
    const v = new Float64Array(cols);
    v[f] = 1;
    pivots.forEach((pc, row) => (v[pc] = -R[row][f]));
    basis.push(v);
  }
  return basis;
}
