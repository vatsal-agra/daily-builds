// Fold the sheet geometrically: every face gets an isometry, obtained by
// reflecting through each crease on the way from the root face.
import { IDENTITY, apply, compose, reflection, dist } from './geom.js';

export function foldFaces(cp, root = 0) {
  const n = cp.faces.length;
  const T = Array(n).fill(null), flipped = Array(n).fill(false);
  T[root] = IDENTITY;
  const queue = [root];
  for (let h = 0; h < queue.length; h++) {
    const f = queue[h];
    for (const e of cp.faceEdges[f]) {
      const [l, r] = cp.edgeFaces[e];
      const g = l === f ? r : l;
      if (g < 0 || T[g]) continue;
      if (cp.assign[e] === 'F') { T[g] = T[f]; flipped[g] = flipped[f]; } else {
        T[g] = compose(T[f], reflection(cp.V[cp.E[e][0]], cp.V[cp.E[e][1]]));
        flipped[g] = !flipped[f];
      }
      queue.push(g);
    }
  }
  // Closure: all faces around a vertex must agree on where it lands, and every
  // crease must really separate opposite orientations.
  const P = Array(cp.V.length).fill(null);
  let error = 0, worst = null, parityEdge = -1;
  cp.faces.forEach((loop, f) => {
    if (!T[f]) return;
    for (const v of loop) {
      const q = apply(T[f], cp.V[v]);
      if (!P[v]) P[v] = q;
      else { const d = dist(P[v], q); if (d > error) { error = d; worst = v; } }
    }
  });
  cp.edgeFaces.forEach(([l, r], e) => {
    if (l < 0 || r < 0 || !T[l] || !T[r]) return;
    if ((flipped[l] !== flipped[r]) !== (cp.assign[e] !== 'F')) parityEdge = e;
  });
  return {
    T, flipped, P, error, worst, parityEdge,
    connected: T.every(Boolean),
    ok: T.every(Boolean) && parityEdge < 0 && error <= cp.size * 1e-4,
  };
}
