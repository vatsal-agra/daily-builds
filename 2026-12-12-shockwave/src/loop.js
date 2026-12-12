// Induction-loop detector (kept in its own module so sim.js can import it without a cycle).

/**
 * Induction-loop detector at `pos` on a link, covering every lane. It aggregates over
 * `interval` seconds: flow (veh/h), time-mean speed (km/h), occupancy (fraction of time
 * any vehicle covers the loop, averaged over lanes) and a density estimate
 * (flow / harmonic-mean speed).
 */
export class LoopDetector {
  constructor(id, linkId, pos, interval = 60) {
    this.id = id; this.linkId = linkId; this.pos = pos; this.interval = interval;
    this.records = [];
    this._reset(0);
  }
  _reset(t0) { this.t0 = t0; this.count = 0; this.speedSum = 0; this.invSpeedSum = 0; this.occTime = 0; this.elapsed = 0; }
  sample(sim) {
    const link = sim.net.links.get(this.linkId);
    const dt = sim.dt;
    let occLanes = 0;
    for (let lane = 0; lane < link.lanes; lane++) {
      let occ = false;
      for (const v of link.vehicles[lane]) {
        let a = v.prevPos, b = v.pos;
        if (link.ring && b < a) b += link.length; // wrapped this step
        const p = this.pos;
        if ((a < p && b >= p) || (link.ring && a < p + link.length && b >= p + link.length)) {
          this.count++; this.speedSum += v.v; this.invSpeedSum += 1 / Math.max(v.v, 0.1);
        }
        if (v.pos - v.len <= this.pos && v.pos >= this.pos) occ = true;
      }
      if (occ) occLanes++;
    }
    this.occTime += (occLanes / link.lanes) * dt;
    this.elapsed += dt;
    if (this.elapsed >= this.interval - 1e-9) {
      const flow = (this.count / this.elapsed) * 3600;
      const speed = this.count ? (this.speedSum / this.count) * 3.6 : null;
      const hm = this.count ? this.count / this.invSpeedSum : null; // m/s
      this.records.push({
        t: sim.t, flow, speed, occupancy: this.occTime / this.elapsed,
        density: hm ? (flow / 3600) / hm * 1000 : 0, // veh/km
        count: this.count,
      });
      this._reset(sim.t);
    }
  }
}
