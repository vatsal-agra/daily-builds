// Structural (graph-theoretic) analysis of a sketch's equation system.
//
// The bipartite graph has an equation node per residual and a variable node
// per parameter, with an edge wherever an equation depends on a variable. A
// maximum matching (Hopcroft–Karp) gives the *structural rank*; the
// Dulmage–Mendelsohn decomposition then splits the system into
//   - an over-determined part (equations reachable by alternating paths from
//     unmatched equations) — structurally redundant/conflicting constraints,
//   - an under-determined part (variables reachable from unmatched variables)
//     — where the free degrees of freedom live,
//   - a well-determined part, further split by strongly connected components
//     into rigid blocks that can be solved one after another (block
//     triangular form), in dependency order.
// This needs no numerics at all, so it catches over-constraint even at
// configurations where the Jacobian is ill-conditioned — but it cannot see
// *geometric* redundancy (e.g. four right angles in a quadrilateral, where
// the fourth is implied); analysis.js finds those numerically.

export function hopcroftKarp(nLeft, nRight, adj) {
  const matchL = new Int32Array(nLeft).fill(-1);
  const matchR = new Int32Array(nRight).fill(-1);
  const dist = new Int32Array(nLeft);
  const INF = 1 << 30;
  const bfs = () => {
    const q = [];
    let found = false;
    for (let u = 0; u < nLeft; u++) {
      if (matchL[u] === -1) { dist[u] = 0; q.push(u); } else dist[u] = INF;
    }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) {
        const w = matchR[v];
        if (w === -1) found = true;
        else if (dist[w] === INF) { dist[w] = dist[u] + 1; q.push(w); }
      }
    }
    return found;
  };
  const dfs = (u) => {
    // iterative-safe enough for sketch sizes; recursion depth ≤ path length
    for (const v of adj[u]) {
      const w = matchR[v];
      if (w === -1 || (dist[w] === dist[u] + 1 && dfs(w))) {
        matchL[u] = v; matchR[v] = u;
        return true;
      }
    }
    dist[u] = INF;
    return false;
  };
  let size = 0;
  while (bfs()) for (let u = 0; u < nLeft; u++) if (matchL[u] === -1 && dfs(u)) size++;
  return { size, matchL, matchR };
}

// Tarjan's SCC (iterative) over nodes 0..n-1 with successor lists
function tarjan(n, succ) {
  const index = new Int32Array(n).fill(-1), low = new Int32Array(n), onStack = new Uint8Array(n);
  const stack = [], comps = [];
  let idx = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    const work = [[s, 0]];
    index[s] = low[s] = idx++; stack.push(s); onStack[s] = 1;
    while (work.length) {
      const top = work[work.length - 1];
      const [v, i] = top;
      if (i < succ[v].length) {
        top[1]++;
        const w = succ[v][i];
        if (index[w] === -1) { index[w] = low[w] = idx++; stack.push(w); onStack[w] = 1; work.push([w, 0]); }
        else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        work.pop();
        if (work.length) { const u = work[work.length - 1][0]; low[u] = Math.min(low[u], low[v]); }
        if (low[v] === index[v]) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack[w] = 0; comp.push(w); } while (w !== v);
          comps.push(comp);
        }
      }
    }
  }
  return comps; // reverse topological order of the condensation
}

export function structure(sketch) {
  const eqs = sketch.equations();
  const params = sketch.activeParams();
  const col = new Map(params.map((p, j) => [p, j]));
  const m = eqs.length, n = params.length;
  const adj = eqs.map((e) => [...e.g.keys()].filter((p) => col.has(p)).map((p) => col.get(p)));
  const varAdj = Array.from({ length: n }, () => []);
  adj.forEach((vs, i) => vs.forEach((j) => varAdj[j].push(i)));
  const { size, matchL, matchR } = hopcroftKarp(m, n, adj);

  // over-determined: alternating BFS from unmatched equations
  const overEq = new Uint8Array(m), overVar = new Uint8Array(n);
  const q = [];
  for (let i = 0; i < m; i++) if (matchL[i] === -1) { overEq[i] = 1; q.push(i); }
  for (let h = 0; h < q.length; h++) {
    for (const j of adj[q[h]]) {
      if (overVar[j]) continue;
      overVar[j] = 1;
      const i2 = matchR[j];
      if (i2 !== -1 && !overEq[i2]) { overEq[i2] = 1; q.push(i2); }
    }
  }
  // under-determined: alternating BFS from unmatched variables
  const underEq = new Uint8Array(m), underVar = new Uint8Array(n);
  const q2 = [];
  for (let j = 0; j < n; j++) if (matchR[j] === -1) { underVar[j] = 1; q2.push(j); }
  for (let h = 0; h < q2.length; h++) {
    for (const i of varAdj[q2[h]]) {
      if (underEq[i]) continue;
      underEq[i] = 1;
      const j2 = matchL[i];
      if (j2 !== -1 && !underVar[j2]) { underVar[j2] = 1; q2.push(j2); }
    }
  }
  // well-determined part: matched equations in neither region; SCCs of the
  // graph "equation i -> equation that owns (is matched to) a variable i uses"
  const wellEqs = [];
  for (let i = 0; i < m; i++) if (matchL[i] !== -1 && !overEq[i] && !underEq[i]) wellEqs.push(i);
  const local = new Map(wellEqs.map((i, k) => [i, k]));
  const succ = wellEqs.map((i) => {
    const out = [];
    for (const j of adj[i]) { const o = matchR[j]; if (o !== i && local.has(o)) out.push(local.get(o)); }
    return out;
  });
  const comps = tarjan(wellEqs.length, succ); // dependencies come first
  const blocks = comps.map((comp) => {
    const eqIdx = comp.map((k) => wellEqs[k]);
    return {
      owners: [...new Set(eqIdx.map((i) => eqs[i].owner))],
      equations: eqIdx.length,
      params: eqIdx.map((i) => params[matchL[i]]),
    };
  });
  const overOwners = [...new Set([...overEq.keys()].filter((i) => overEq[i]).map((i) => eqs[i].owner))];
  const unmatchedOwners = [...new Set([...matchL.keys()].filter((i) => matchL[i] === -1).map((i) => eqs[i].owner))];
  return {
    equations: m, unknowns: n,
    structuralRank: size,
    structuralDof: n - size,
    overdetermined: { owners: overOwners, excess: m - size, unmatched: unmatchedOwners },
    underdetermined: { params: params.filter((_, j) => underVar[j]) },
    blocks,
    largestBlock: blocks.reduce((a, b) => Math.max(a, b.equations), 0),
  };
}
