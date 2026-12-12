// Road network: nodes, links (with lanes), geometry and link-graph routing.

export const LANE_WIDTH = 3.5;

export class Link {
  constructor(spec, nodes) {
    this.id = spec.id;
    this.from = spec.from;
    this.to = spec.to;
    this.lanes = spec.lanes ?? 1;
    this.ring = !!spec.ring;
    this.speedLimit = spec.speedLimit ?? Infinity; // m/s
    this.merge = spec.merge ? { lane: 0, ...spec.merge } : null;
    this.twoWay = !!spec.twoWay; // drawn offset to the right of the centre line
    if (this.ring) {
      this.length = spec.length;
      this.geom = { type: 'ring', cx: spec.cx ?? 0, cy: spec.cy ?? 0, r: spec.length / (2 * Math.PI) };
    } else {
      const a = nodes.get(this.from), b = nodes.get(this.to);
      const straight = Math.hypot(b.x - a.x, b.y - a.y);
      this.length = spec.length ?? straight;
      this.geom = { type: 'line', x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    }
    this.vehicles = Array.from({ length: this.lanes }, () => []); // each sorted by pos, descending
    this.entered = 0;
    this.exited = 0;
    this.ttEwma = null; // smoothed observed traversal time (s), for dynamic routing
  }

  /** World position of a point at distance pos along the link, in lane `lane` (0 = rightmost). */
  pointAt(pos, lane) {
    const g = this.geom;
    if (g.type === 'ring') {
      // counter-clockwise travel; lane 0 is the outermost (right-hand side)
      const r = g.r + (this.lanes - 1 - lane - (this.lanes - 1) / 2) * LANE_WIDTH;
      const th = (pos / this.length) * 2 * Math.PI;
      return { x: g.cx + r * Math.cos(th), y: g.cy + r * Math.sin(th), angle: th + Math.PI / 2 };
    }
    const dx = g.x1 - g.x0, dy = g.y1 - g.y0;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L;
    // right-hand normal in screen coordinates (y down): (-uy, ux)
    const centreOffset = this.twoWay ? (this.lanes - 1 - lane + 0.5) * LANE_WIDTH : (((this.lanes - 1) / 2) - lane) * LANE_WIDTH;
    const f = Math.min(Math.max(pos / this.length, 0), 1);
    return {
      x: g.x0 + dx * f - uy * centreOffset,
      y: g.y0 + dy * f + ux * centreOffset,
      angle: Math.atan2(dy, dx),
    };
  }

  count() { let n = 0; for (const l of this.vehicles) n += l.length; return n; }
}

export class Network {
  constructor(spec) {
    this.nodes = new Map();
    for (const n of spec.nodes ?? []) this.nodes.set(n.id, { kind: 'junction', ...n });
    this.links = new Map();
    for (const l of spec.links) this.links.set(l.id, new Link(l, this.nodes));
    this.out = new Map(); // node -> outgoing links
    this.inc = new Map(); // node -> incoming links
    for (const l of this.links.values()) {
      if (l.ring) continue;
      if (!this.out.has(l.from)) this.out.set(l.from, []);
      if (!this.inc.has(l.to)) this.inc.set(l.to, []);
      this.out.get(l.from).push(l);
      this.inc.get(l.to).push(l);
    }
  }

  /** Next links reachable from `link` (no U-turns back to where it came from). */
  successors(link) {
    return (this.out.get(link.to) ?? []).filter(n => !(n.to === link.from && n.from === link.to));
  }

  /**
   * Shortest route (array of link ids) starting on `startLinkId` and ending on any link whose
   * `to` is destNode. Dijkstra over the link graph; cost(link) is a callback (s).
   */
  route(startLinkId, destNode, cost = l => l.length / Math.min(l.speedLimit, 50)) {
    const start = this.links.get(startLinkId);
    if (!start) throw new Error(`unknown link '${startLinkId}'`);
    if (start.to === destNode) return [start.id];
    const dist = new Map([[start.id, 0]]);
    const prev = new Map();
    const done = new Set();
    // small binary heap
    const heap = [[0, start.id]];
    const push = (e) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, id] = pop();
      if (done.has(id)) continue;
      done.add(id);
      const link = this.links.get(id);
      if (link.to === destNode) {
        const path = [id];
        let cur = id;
        while (prev.has(cur)) { cur = prev.get(cur); path.push(cur); }
        return path.reverse();
      }
      const destKind = this.nodes.get(link.to)?.kind;
      if (destKind === 'boundary') continue; // can't drive through a boundary node
      for (const n of this.successors(link)) {
        const nd = d + cost(n);
        if (nd < (dist.get(n.id) ?? Infinity)) { dist.set(n.id, nd); prev.set(n.id, id); push([nd, n.id]); }
      }
    }
    return null;
  }

  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of this.links.values()) {
      const g = l.geom;
      if (g.type === 'ring') { x0 = Math.min(x0, g.cx - g.r); x1 = Math.max(x1, g.cx + g.r); y0 = Math.min(y0, g.cy - g.r); y1 = Math.max(y1, g.cy + g.r); }
      else { x0 = Math.min(x0, g.x0, g.x1); x1 = Math.max(x1, g.x0, g.x1); y0 = Math.min(y0, g.y0, g.y1); y1 = Math.max(y1, g.y0, g.y1); }
    }
    return { x0, y0, x1, y1 };
  }
}
