// Single-vertex flat-foldability: necessary at every interior vertex.

const DEG = 180 / Math.PI;
export const ANGLE_TOL = 2e-4; // radians
// Files are often rounded, which bends the angles at short creases. Allow each
// vertex the bend that moving its points by this fraction of the sheet causes;
// the closure check after folding still catches errors that add up.
const SLOP = 1.5e-5;

// Exact test for one interior vertex with every crease assigned. Repeatedly
// "crimp" a smallest angle whose two creases differ: the paper there forms a
// tiny zig-zag that can be tucked away without changing foldability.
// angles[i] lies between creases i and i+1 (cyclically).
export function crimpable(angles, marks, tol = ANGLE_TOL) {
  const a = angles.slice(), m = marks.slice();
  if (a.length % 2) return false;
  while (a.length > 2) {
    const n = a.length, min = Math.min(...a);
    let i = -1;
    for (let k = 0; k < n; k++) {
      if (a[k] <= min + tol && m[k] !== m[(k + 1) % n]) { i = k; break; }
    }
    if (i < 0) return false;
    // Rotate so the crimped angle sits at index 1.
    const r = (i - 1 + n) % n;
    const ra = [...a.slice(r), ...a.slice(0, r)], rm = [...m.slice(r), ...m.slice(0, r)];
    // Creases rm[1], rm[2] vanish and angles 0,1,2 merge into one.
    a.splice(0, n, ra[0] - ra[1] + ra[2], ...ra.slice(3));
    m.splice(0, n, rm[0], ...rm.slice(3));
  }
  return a.length === 0 || (Math.abs(a[0] - a[1]) <= tol * 8 && m[0] === m[1]);
}

const MAX_FREE = 12;

export function analyzeVertex(cp, v) {
  const inc = cp.adj[v].filter((x) => cp.assign[x.e] !== 'F');
  const n = inc.length;
  if (n === 0) return { v, ok: true, degree: 0 };
  const marks = inc.map((x) => cp.assign[x.e]);
  const angles = inc.map((x, i) => {
    const d = inc[(i + 1) % n].ang - x.ang;
    return i === n - 1 ? d + 2 * Math.PI : d;
  });
  const reach = Math.min(...inc.map((x) => Math.hypot(cp.V[x.to][0] - cp.V[v][0], cp.V[x.to][1] - cp.V[v][1])));
  const tol = Math.max(ANGLE_TOL, Math.min(0.02, (2 * n * SLOP * cp.size) / reach));
  const count = (l) => marks.filter((m) => m === l).length;
  const M = count('M'), Vy = count('V'), U = count('U');
  const base = { v, at: cp.V[v], degree: n, M, V: Vy, U, angles: angles.map((x) => x * DEG) };
  const fail = (rule, message) => ({ ...base, ok: false, rule, message });
  if (n % 2) return fail('degree', `${n} crease${n > 1 ? 's' : ''} meet here; a flat fold needs an even number.`);
  const even = angles.reduce((s, x, i) => (i % 2 ? s : s + x), 0);
  if (Math.abs(even - Math.PI) > tol) {
    const dp = Math.abs(even - Math.PI) * DEG < 0.05 ? 4 : 2;
    return fail('kawasaki', `Alternate angles add to ${(even * DEG).toFixed(dp)}° and ${(360 - even * DEG).toFixed(dp)}°; Kawasaki's theorem needs 180° each.`);
  }
  if (M > n / 2 + 1 || Vy > n / 2 + 1 || (U === 0 && Math.abs(M - Vy) !== 2)) {
    return fail('maekawa', `${M} mountain and ${Vy} valley creases${U ? ` (${U} unassigned)` : ''}; Maekawa's theorem needs them to differ by exactly 2.`);
  }
  if (U <= MAX_FREE) {
    const free = marks.map((m, i) => (m === 'U' ? i : -1)).filter((i) => i >= 0);
    let any = false;
    for (let bits = 0; bits < 1 << free.length && !any; bits++) {
      const t = marks.slice();
      free.forEach((i, k) => { t[i] = (bits >> k) & 1 ? 'M' : 'V'; });
      any = crimpable(angles, t, tol);
    }
    if (!any) {
      let k = 0;
      angles.forEach((x, i) => { if (x < angles[k]) k = i; });
      return fail('order', `Counts are right, but the paper blocks itself: no mountain/valley order here tucks in the tight ${(angles[k] * DEG).toFixed(1)}° wedge.`);
    }
  }
  return { ...base, ok: true };
}

export function analyzeLocal(cp) {
  const vertices = [];
  for (let v = 0; v < cp.V.length; v++) if (!cp.onBoundary[v]) vertices.push(analyzeVertex(cp, v));
  const failures = vertices.filter((x) => !x.ok);
  return { ok: failures.length === 0, vertices, failures };
}
