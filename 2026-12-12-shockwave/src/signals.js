// Traffic-signal controllers. Each signalised node runs one phase per incoming
// approach ("split phasing"): while approach i is green, every movement from i
// (left, through, right) may go and every other approach is red. No two
// conflicting streams are ever green together, so the intersection is
// conflict-free by construction. The only interaction left is merging into the
// same exit link, and car-following on that link handles it.
//
// Stage cycle: GREEN(i) -> AMBER(i) -> ALL-RED -> GREEN(next)

import { capacity, PRESETS } from './idm.js';

export const STAGE = { GREEN: 'green', AMBER: 'amber', ALLRED: 'allred' };

class BaseController {
  constructor(node, approaches, opts = {}) {
    if (!approaches.length) throw new Error(`signal at node '${node}' has no approaches`);
    this.node = node;
    this.approaches = approaches; // Link objects, phase order
    this.amber = opts.amber ?? 3;
    this.allRed = opts.allRed ?? 2;
    this.minGreen = opts.minGreen ?? 6;
    this.phase = 0;
    this.stage = STAGE.GREEN;
    this.timer = 0;    // time in current stage
    this.serial = 0;   // increments on every stage change (used for amber decisions)
    this.nextPhase = null;
    this.switches = 0;
    this.greenTime = approaches.map(() => 0);
  }
  get type() { return 'base'; }
  /** Signal aspect for an approach link id. */
  aspect(linkId) {
    const a = this.approaches[this.phase];
    if (a.id !== linkId) return 'red';
    if (this.stage === STAGE.GREEN) return 'green';
    if (this.stage === STAGE.AMBER) return 'amber';
    return 'red';
  }
  lostTimePerPhase() { return this.amber + this.allRed; }
  _enter(stage) { this.stage = stage; this.timer = 0; this.serial++; }
  /** Begin switching to phase `next` (amber now, all-red, then green). */
  _switchTo(next) { this.nextPhase = next; this.switches++; this._enter(STAGE.AMBER); }
  update(sim, dt) {
    this.timer += dt;
    if (this.stage === STAGE.GREEN) { this.greenTime[this.phase] += dt; this.decide(sim); }
    else if (this.stage === STAGE.AMBER && this.timer >= this.amber) this._enter(STAGE.ALLRED);
    else if (this.stage === STAGE.ALLRED && this.timer >= this.allRed) {
      this.phase = this.nextPhase; this.nextPhase = null; this._enter(STAGE.GREEN);
    }
  }
  decide() {}
  describe() { return { node: this.node, type: this.type, phase: this.approaches[this.phase].id, stage: this.stage, switches: this.switches }; }
}

/** Pretimed: fixed green per phase, cyclic order. */
export class FixedTime extends BaseController {
  constructor(node, approaches, opts = {}) {
    super(node, approaches, opts);
    const g = opts.green ?? 20;
    this.greens = Array.isArray(g) ? g.slice() : approaches.map(() => g);
    if (this.greens.length !== approaches.length) throw new Error(`fixed signal '${node}': green array needs ${approaches.length} entries`);
    if (this.greens.some(x => !(x > 0))) throw new Error(`fixed signal '${node}': greens must be > 0`);
    this.offset = opts.offset ?? 0;
    this._offsetLeft = this.offset;
  }
  get type() { return 'fixed'; }
  cycleLength() { return this.greens.reduce((s, g) => s + g + this.amber + this.allRed, 0); }
  update(sim, dt) {
    if (this._offsetLeft > 0) { this._offsetLeft -= dt; if (this._offsetLeft > 0) return; }
    super.update(sim, dt);
  }
  decide() {
    if (this.timer >= this.greens[this.phase]) this._switchTo((this.phase + 1) % this.approaches.length);
  }
}

/**
 * Webster (1958) optimal pretimed control, re-timed from measured demand.
 *   C0 = (1.5 L + 5) / (1 - Y),  g_i = (C0 - L) y_i / Y
 * y_i = q_i / s is the flow ratio of approach i. q_i is the measured arrival rate over a
 * sliding window and s is the saturation flow from the IDM's analytic capacity. The
 * controller re-times at the start of every cycle.
 */
export class Webster extends FixedTime {
  constructor(node, approaches, opts = {}) {
    super(node, approaches, { ...opts, green: opts.green ?? 15 });
    const p = opts.params ?? PRESETS.city;
    this.satFlow = approaches.map(a => capacity(p, p.len).flow * a.lanes); // veh/s
    this.window = opts.window ?? 600;
    this.minC = opts.minCycle ?? 30;
    this.maxC = opts.maxCycle ?? 150;
    this.history = []; // [t, counts[]]
    this.lastPlan = null;
  }
  get type() { return 'webster'; }
  plan(sim) {
    const now = sim.t;
    const counts = this.approaches.map(a => a.entered);
    this.history.push([now, counts]);
    while (this.history.length > 1 && now - this.history[0][0] > this.window) this.history.shift();
    const [t0, c0] = this.history[0];
    const span = now - t0;
    if (span < 60) return; // not enough data yet: keep current plan
    const y = counts.map((c, i) => Math.max((c - c0[i]) / span, 1e-4) / this.satFlow[i]);
    let Y = y.reduce((s, v) => s + v, 0);
    const L = this.approaches.length * this.lostTimePerPhase();
    let C;
    if (Y >= 0.95) { C = this.maxC; } else { C = (1.5 * L + 5) / (1 - Y); }
    C = Math.min(Math.max(C, this.minC, L + this.approaches.length * this.minGreen), this.maxC);
    const effective = C - L;
    this.greens = y.map(v => Math.max(this.minGreen, (effective * v) / Y));
    this.lastPlan = { t: now, cycle: C, Y, greens: this.greens.slice() };
  }
  decide(sim) {
    if (this.timer >= this.greens[this.phase]) {
      const next = (this.phase + 1) % this.approaches.length;
      if (next === 0) this.plan(sim);
      this._switchTo(next);
    }
  }
}

/**
 * Fully actuated control. Green is held for minGreen and then extended while vehicles keep
 * arriving in the detection zone. It gaps out after `gap` seconds with no vehicle in the
 * zone, and it is forced off at maxGreen. Phases with no waiting vehicle are skipped.
 * With no demand anywhere, the signal rests in the current green.
 */
export class Actuated extends BaseController {
  constructor(node, approaches, opts = {}) {
    super(node, approaches, opts);
    this.maxGreen = opts.maxGreen ?? 40;
    this.gap = opts.gap ?? 3;
    this.zone = opts.zone ?? 40;
    this.callZone = opts.callZone ?? 80;
    this.emptyFor = 0;
  }
  get type() { return 'actuated'; }
  zoneOccupied(link) {
    const lo = link.length - this.zone;
    for (const lane of link.vehicles) for (const v of lane) if (v.pos >= lo) return true;
    return false;
  }
  /** A call = a vehicle within callZone of the stop line (one 150 m upstream is not waiting yet). */
  hasCall(link) {
    const lo = link.length - this.callZone;
    for (const lane of link.vehicles) for (const v of lane) if (v.pos >= lo) return true;
    return false;
  }
  decide(sim) {
    const cur = this.approaches[this.phase];
    if (this.zoneOccupied(cur)) this.emptyFor = 0; else this.emptyFor += sim.dt;
    if (this.timer < this.minGreen) return;
    const gappedOut = this.emptyFor >= this.gap;
    const maxedOut = this.timer >= this.maxGreen;
    if (!gappedOut && !maxedOut) return;
    const n = this.approaches.length;
    for (let k = 1; k < n; k++) {
      const cand = (this.phase + k) % n;
      if (this.hasCall(this.approaches[cand])) { this.emptyFor = 0; this._switchTo(cand); return; }
    }
    // no competing call: rest in green
  }
}

/**
 * Max-pressure control (Varaiya, Transp. Res. C 36, 2013). Every `step` seconds after
 * minGreen, compute for each phase  P = Σ_movements (q_in,m - q_out,m), where q_in,m counts
 * vehicles on the approach that will turn into exit m and q_out,m counts vehicles on exit
 * link m (0 for links leaving the network). Activate the phase with the highest pressure
 * (ties keep the current phase). This policy is throughput-optimal and uses only local
 * information.
 */
export class MaxPressure extends BaseController {
  constructor(node, approaches, opts = {}) {
    super(node, approaches, opts);
    this.step = opts.step ?? 5;
    if (opts.minGreen === undefined) this.minGreen = 10;
    this.switchCost = opts.switchCost ?? 8; // vehicles
    this.measure = opts.measure ?? 'count'; // 'queue' (halting or near the stop line) | 'count' (all vehicles)
    this.zone = opts.zone ?? 30;
    this.sinceDecision = 0;
    this.lastPressures = approaches.map(() => 0);
  }
  get type() { return 'maxpressure'; }
  /**
   * Pressure of each phase. Phases whose approach is empty get -Infinity: giving green to
   * nobody never helps. Without this, an empty approach (pressure 0) beats a waiting
   * approach whose movements are negative, and that approach starves.
   */
  pressures(sim) {
    return this.approaches.map(a => {
      const byExit = new Map();
      let n = 0;
      for (const lane of a.vehicles) for (const v of lane) {
        if (this.measure === 'queue' && !this.queued(v, a)) continue;
        const key = v.route[v.ri + 1] ?? '__exit__';
        byExit.set(key, (byExit.get(key) ?? 0) + 1);
        n++;
      }
      if (!n) return a.count() ? 0 : -Infinity;
      // Head-of-line blocking: approaches here are single shared lanes. If the front vehicle's
      // exit has no room, nobody behind it can move, so a green would be wasted.
      if (this.blockedHead(sim, a)) return -1e6 + p0(byExit);
      let p = 0;
      for (const [exitId, qin] of byExit) {
        const out = exitId === '__exit__' ? null : sim.net.links.get(exitId);
        const qout = !out || sim.net.nodes.get(out.to)?.kind === 'boundary' ? 0 : this.queueOf(out);
        p += qin - qout;
      }
      return p;
    });
  }
  blockedHead(sim, a) {
    for (const lane of a.vehicles) {
      const head = lane[0];
      if (!head) continue;
      const nxt = head.route[head.ri + 1];
      if (nxt === undefined) return false;
      const out = sim.net.links.get(nxt);
      let room = -Infinity;
      for (const q of out.vehicles) { const last = q[q.length - 1]; room = Math.max(room, last ? last.pos - last.len : Infinity); }
      if (room >= head.len + 2) return false;
    }
    return true;
  }
  queued(v, link) { return v.v < 2 || link.length - v.pos < this.zone; }
  queueOf(link) {
    if (this.measure !== 'queue') return link.count();
    let q = 0;
    for (const lane of link.vehicles) for (const v of lane) if (this.queued(v, link)) q++;
    return q;
  }
  decide(sim) {
    this.sinceDecision += sim.dt;
    if (this.timer < this.minGreen || this.sinceDecision < this.step) return;
    this.sinceDecision = 0;
    const P = this.pressures(sim);
    this.lastPressures = P;
    let best = this.phase;
    for (let i = 0; i < P.length; i++) if (P[i] > P[best]) best = i;
    // Switching costs amber + all-red of dead time, so only switch when the pressure gain
    // beats the vehicles that could be served in that lost time (hysteresis). With
    // switchCost = 0 this is textbook max-pressure.
    const cur = P[this.phase];
    if (best !== this.phase && P[best] > -Infinity && (cur === -Infinity || P[best] - cur > this.switchCost)) this._switchTo(best);
  }
}

function p0(byExit) { let n = 0; for (const q of byExit.values()) n += q; return n; }

export const CONTROLLERS = { fixed: FixedTime, webster: Webster, actuated: Actuated, maxpressure: MaxPressure };

export function makeController(type, node, approaches, opts) {
  const C = CONTROLLERS[type];
  if (!C) throw new Error(`unknown controller type '${type}' (expected one of: ${Object.keys(CONTROLLERS).join(', ')})`);
  return new C(node, approaches, opts);
}
