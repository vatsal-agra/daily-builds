// The Shockwave simulator: a time-stepped microscopic traffic simulation.
//
// Per step (dt):
//   1. sources: Poisson arrivals join a source queue and enter the network when there is room
//   2. signals: controllers advance their stage machines
//   3. lane changes: MOBIL, evaluated sequentially (each change is visible to the next)
//   4. accelerations: IDM for every vehicle against its leader or the nearest obstacle
//      (stop line, end of merge lane, lane closure)
//   5. integration: ballistic update (Treiber & Kanagaraj 2015), v >= 0
//   6. link transfers, exits, ring wrap-around; detectors; collision audit

import { RNG } from './rng.js';
import { PRESETS, accel, eqSpeed, eqGap as eqGapFor, validateParams } from './idm.js';
import { mobilDecision, MOBIL_DEFAULTS } from './mobil.js';
import { Network } from './network.js';
import { makeController } from './signals.js';
import { LoopDetector } from './loop.js';

const LOOKAHEAD = 400; // m, how far past the link end a driver looks for a leader

export class Vehicle {
  constructor(id, type, params, opts = {}) {
    this.id = id;
    this.type = type;
    this.p = params;
    this.len = params.len;
    this.link = null;
    this.lane = 0;
    this.pos = 0;
    this.prevPos = 0;
    this.v = 0;
    this.acc = 0;
    this.route = opts.route ?? [];
    this.ri = 0;
    this.tCreated = opts.tCreated ?? 0; // arrival at source (s)
    this.tEnter = null;                // entry into the network
    this.freeTime = 0;                 // free-flow travel time along the route
    this.lcTimer = 0;
    this.lastLaneChange = -Infinity;
    this.amber = null;                 // { link, serial, go }
    this.distance = 0;
    this.stops = 0;
    this._stopped = false;
  }
}

export class Simulation {
  /**
   * @param {object} spec   network/scenario spec (see scenarios.js and README)
   * @param {object} opts   { seed, dt, noise, mobil, routing }
   */
  constructor(spec, opts = {}) {
    if (spec === null || typeof spec !== 'object') throw new Error('scenario spec must be an object');
    if (!Array.isArray(spec.links) || !spec.links.length) throw new Error('scenario spec needs a non-empty links array');
    this.spec = spec;
    this.dt = opts.dt ?? spec.dt ?? 0.25;
    if (!(this.dt > 0 && this.dt <= 2)) throw new Error(`dt must be in (0, 2] s, got ${this.dt}`);
    this.noise = opts.noise ?? spec.noise ?? 0;      // acceleration noise intensity (m/s^1.5)
    this.rng = new RNG(opts.seed ?? spec.seed ?? 1);
    this.mobil = { ...MOBIL_DEFAULTS, ...(spec.mobil ?? {}), ...(opts.mobil ?? {}) };
    this.routing = opts.routing ?? spec.routing ?? 'static';
    if (!['static', 'dynamic'].includes(this.routing)) throw new Error(`routing must be 'static' or 'dynamic', got '${this.routing}'`);
    this.emergencyDecel = 9;
    // Spread of desired speeds among source vehicles. Without it, two identical trucks can
    // drive side by side forever ("elephant race") and block every lane.
    this.speedSpread = opts.speedSpread ?? spec.speedSpread ?? 0.05;
    if (!(this.speedSpread >= 0 && this.speedSpread < 0.5)) throw new Error(`speedSpread must be in [0, 0.5), got ${this.speedSpread}`); // m/s², roughly the physical limit of a car's brakes
    this.t = 0;
    this.steps = 0;
    this.nextId = 1;
    this.params = {
      car: validateParams({ ...PRESETS.car, ...(spec.params?.car ?? {}) }, 'car params'),
      truck: validateParams({ ...PRESETS.truck, ...(spec.params?.truck ?? {}) }, 'truck params'),
    };
    for (const [k, v] of Object.entries(spec.params ?? {})) {
      if (!this.params[k]) this.params[k] = validateParams({ ...PRESETS.car, ...v }, `${k} params`);
    }
    this.net = new Network(spec);
    this.vehicles = new Set();
    this.controllers = new Map();
    for (const c of spec.controllers ?? []) {
      const approaches = (c.approaches ?? (this.net.inc.get(c.node) ?? []).map(l => l.id)).map(id => {
        const l = this.net.links.get(id);
        if (!l) throw new Error(`controller at '${c.node}': unknown approach link '${id}'`);
        if (l.to !== c.node) throw new Error(`controller at '${c.node}': approach '${id}' does not end at that node`);
        return l;
      });
      this.controllers.set(c.node, makeController(c.type, c.node, approaches, { ...(c.opts ?? {}), params: this.params.city ?? spec.signalParams }));
    }
    this.sources = (spec.sources ?? []).map(s => this._initSource(s));
    this.closures = (spec.closures ?? []).map(c => ({ active: false, ...c }));
    this.bottlenecks = (spec.bottlenecks ?? []).map(b => ({ done: false, ...b }));
    this._collided = new Set();
    this.detectors = [];
    for (const d of spec.detectors ?? []) {
      if (!this.net.links.has(d.link)) throw new Error(`detector '${d.id}': unknown link '${d.link}'`);
      this.detectors.push(new LoopDetector(d.id, d.link, d.pos, d.interval ?? 60));
    }
    this.recorders = [];
    this.stats = {
      created: 0, entered: 0, exited: 0, collisions: 0, transferConflicts: 0,
      laneChanges: 0, travelTimes: [], delays: [], completed: [], minAcc: 0, collisionLog: [], emergencyBrakes: 0, redLightViolations: 0,
    };
    for (const v of spec.initial ?? []) this.addVehicle(v);
    this._reindexAll();
  }

  // ---------------------------------------------------------------- vehicles

  makeVehicle(type = 'car', route = [], extra = {}) {
    const params = this.params[type];
    if (!params) throw new Error(`unknown vehicle type '${type}'`);
    const veh = new Vehicle(this.nextId++, type, params, { route, tCreated: this.t, ...extra });
    if (extra.v0) veh.p = { ...params, v0: extra.v0 }; // per-vehicle desired speed (moving bottleneck)
    return veh;
  }

  /** Place a vehicle directly (initial conditions, bottleneck injection). */
  addVehicle({ link, lane = 0, pos, v = 0, type = 'car', route, v0 }) {
    const l = this.net.links.get(link);
    if (!l) throw new Error(`initial vehicle: unknown link '${link}'`);
    if (lane < 0 || lane >= l.lanes) throw new Error(`initial vehicle: lane ${lane} out of range on '${link}'`);
    if (!(pos >= 0 && pos <= l.length)) throw new Error(`initial vehicle: pos ${pos} outside link '${link}' [0, ${l.length}]`);
    const veh = this.makeVehicle(type, route ?? [link], v0 ? { v0 } : {});
    veh.v = Math.max(0, v);
    this._place(veh, l, lane, pos);
    veh.tEnter = this.t;
    veh.entryPos = pos;
    veh.freeTime = l.ring ? 0 : this._freeTime(veh);
    this.stats.created++;
    this.stats.entered++;
    return veh;
  }

  _place(veh, link, lane, pos) {
    veh.link = link; veh.lane = lane; veh.pos = pos; veh.prevPos = pos;
    const arr = link.vehicles[lane];
    let i = 0;
    while (i < arr.length && arr[i].pos > pos) i++;
    arr.splice(i, 0, veh);
    this.vehicles.add(veh);
    link.entered++;
    veh.linkEnterTime = this.t;
  }

  _remove(veh) {
    const arr = veh.link.vehicles[veh.lane];
    const i = arr.indexOf(veh);
    if (i >= 0) arr.splice(i, 1);
    this.vehicles.delete(veh);
  }

  _reindexAll() {
    for (const l of this.net.links.values()) for (const arr of l.vehicles) {
      arr.sort((a, b) => b.pos - a.pos);
      for (let i = 0; i < arr.length; i++) arr[i].idx = i;
    }
  }

  v0eff(veh, link) { return Math.min(veh.p.v0, link.speedLimit); }

  // ---------------------------------------------------------------- perception

  /**
   * Leader and follower on the same link and lane around position x, skipping `exclude`.
   * On a ring the search wraps around. Returned positions are "unwrapped" (they may be
   * < 0 or > L) so that gaps are simple differences.
   */
  neighbors(link, lane, x, exclude) {
    const arr = link.vehicles[lane];
    let lo = 0, hi = arr.length; // first index with pos <= x  (array is descending)
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].pos > x) lo = m + 1; else hi = m; }
    let lead = null, leadPos = 0, follow = null, followPos = 0;
    for (let i = lo - 1; i >= 0; i--) if (arr[i] !== exclude) { lead = arr[i]; leadPos = lead.pos; break; }
    for (let i = lo; i < arr.length; i++) if (arr[i] !== exclude) { follow = arr[i]; followPos = follow.pos; break; }
    if (link.ring) {
      if (!lead) for (let i = arr.length - 1; i >= 0; i--) if (arr[i] !== exclude) { lead = arr[i]; leadPos = lead.pos + link.length; break; }
      if (!follow) for (let i = 0; i < arr.length; i++) if (arr[i] !== exclude) { follow = arr[i]; followPos = follow.pos - link.length; break; }
    }
    return { lead, leadPos, follow, followPos };
  }

  signalAspect(link, nextLink, veh) {
    const ctrl = this.controllers.get(link.to);
    if (!ctrl) return 'green';
    const asp = ctrl.aspect(link.id);
    // A driver who committed to "go" at amber keeps going through the all-red (the box is
    // zero-length, so they clear it in this step or the next).
    if (asp === 'red' && veh && veh.amber && veh.amber.link === link.id && veh.amber.go && ctrl.stage === 'allred') return 'green';
    if (asp !== 'amber') return asp;
    // Amber dilemma: stop if the stop line can be reached with comfortable braking, otherwise go.
    if (veh) {
      if (veh.amber && veh.amber.link === link.id && veh.amber.serial === ctrl.serial) return veh.amber.go ? 'green' : 'red';
      // Judge "can I stop?" with the driver's own model: the IDM deceleration toward a
      // standing obstacle at the stop line. Pure kinematics (v²/2d) underestimates it,
      // because the IDM brakes earlier and harder than the bare minimum.
      const d = Math.max(link.length - veh.pos, 0.01);
      const stopDecel = accel(veh.p, veh.v, d, veh.v, this.v0eff(veh, link));
      const go = stopDecel < -veh.p.bsafe || d < 1;
      veh.amber = { link: link.id, serial: ctrl.serial, go };
      return go ? 'green' : 'red';
    }
    return 'red';
  }

  /** Obstacles on this link/lane ahead of x: end of a merge lane, active lane closures. */
  laneEndAhead(link, lane, x, veh = null) {
    let end = Infinity;
    if (link.merge && lane === link.merge.lane && x <= link.merge.end) end = link.merge.end;
    for (const c of this.closures) {
      if (c.active && c.link === link.id && c.lane === lane && x <= c.start && !(veh && c.exempt?.has(veh.id))) end = Math.min(end, c.start);
    }
    return end;
  }

  laneUsable(link, lane, x) {
    if (lane < 0 || lane >= link.lanes) return false;
    if (link.merge && lane === link.merge.lane) return false; // nobody changes INTO the acceleration lane
    for (const c of this.closures) if (c.active && c.link === link.id && c.lane === lane && x >= c.start - 1 && x <= c.end) return false;
    return true;
  }

  /**
   * What a (possibly hypothetical) vehicle at (link, lane, x) reacts to. It may face several
   * obstacles at once: a leader on this link, the last vehicle on the next link, a red stop
   * line, the end of its lane. Following the standard multi-obstacle IDM practice, each one
   * is evaluated and the most restrictive (lowest acceleration) wins. Picking the nearest
   * one is wrong: a fast car whose tail is just past the stop line is nearer than the red
   * line, yet the red line is what forces braking.
   * ctx = { route, ri, v, p, veh } supplies the route (for looking across the link end and
   * for signals) and the dynamics. Returns { gap, vl, leader, acc }.
   */
  frontView(link, lane, x, ctx, exclude) {
    const cands = [];
    const { lead, leadPos } = this.neighbors(link, lane, x, exclude);
    if (lead) cands.push({ gap: leadPos - lead.len - x, vl: lead.v, leader: lead });
    else if (link.ring) {
      // alone in this lane of the ring: the vehicle follows itself
      const len = ctx.veh ? ctx.veh.len : ctx.p.len;
      cands.push({ gap: link.length - len, vl: ctx.v, leader: null });
    } else {
      this._lookAcross(link, x, ctx, cands);
      // A car that came down this link and has just crossed the line, onto ANY exit, may
      // still have its tail over the stop line. It blocks everyone behind it on this
      // approach, whatever their route.
      for (const out of this.net.out.get(link.to) ?? []) {
        for (const q of out.vehicles) {
          const last = q[q.length - 1];
          if (last && last.fromLink === link && last.pos - last.len < 0) {
            cands.push({ gap: link.length - x + last.pos - last.len, vl: last.v, leader: last });
          }
        }
      }
    }
    const endAt = this.laneEndAhead(link, lane, x, ctx.veh);
    if (endAt < Infinity) cands.push({ gap: endAt - x, vl: 0, leader: null });
    // Every vehicle evaluates the signal, not only the one at the head of the queue. Its
    // leader may cross on amber while it has to stop, and drivers make their amber decision
    // when the amber appears, not when the car in front happens to clear the line.
    if (lead && !link.ring && ctx.route && ctx.route[ctx.ri + 1] !== undefined) {
      if (this.signalAspect(link, null, ctx.veh) === 'red') cands.push({ gap: link.length - x, vl: 0, leader: null });
    }
    const v0 = Math.min(ctx.p.v0, link.speedLimit);
    let best = { gap: Infinity, vl: 0, leader: null, acc: accel(ctx.p, ctx.v, Infinity, 0, v0) };
    for (const c of cands) {
      const acc = accel(ctx.p, ctx.v, c.gap, ctx.v - c.vl, v0);
      if (acc < best.acc) best = { ...c, acc };
    }
    return best;
  }

  /** Obstacles beyond the end of a non-ring link along the route (pushed into cands). */
  _lookAcross(link, x, ctx, cands) {
    let dist = link.length - x;
    let cur = link, ri = ctx.ri;
    const route = ctx.route ?? [];
    for (let depth = 0; depth < 4 && dist < LOOKAHEAD; depth++) {
      const nextId = route[ri + 1];
      if (nextId === undefined) return; // leaves the network: free road
      const next = this.net.links.get(nextId);
      const asp = this.signalAspect(cur, next, depth === 0 ? ctx.veh : null);
      if (asp === 'red') cands.push({ gap: dist, vl: 0, leader: null });
      // the last (most upstream) vehicle in the lane we would enter; its tail may still
      // stick back over the stop line
      let best = null;
      for (let ln = 0; ln < next.lanes; ln++) {
        if (next.merge && ln === next.merge.lane) continue;
        const arr = next.vehicles[ln];
        const last = arr[arr.length - 1];
        if (!last) { best = null; break; }        // an empty lane: we can take it
        if (!best || last.pos - last.len > best.pos - best.len) best = last;
      }
      // On red, a vehicle that turned in from another approach is not on our road: its tail
      // "behind" the stop line is an artifact of the zero-length intersection box. It only
      // matters when we may enter (green/committed amber) or when it came down our own link.
      if (best && (asp !== 'red' || best.fromLink === cur || best.pos - best.len >= 0)) {
        cands.push({ gap: dist + best.pos - best.len, vl: best.v, leader: best });
        return;
      }
      if (best) return;
      if (asp === 'red') return;
      dist += next.length;
      cur = next; ri++;
    }
  }

  accelFor(veh, link = veh.link, lane = veh.lane, x = veh.pos, exclude = veh) {
    return this.frontView(link, lane, x, { route: veh.route, ri: veh.ri, v: veh.v, p: veh.p, veh }, exclude).acc;
  }

  /** Acceleration of `veh` if its leader were a vehicle of speed vl at bumper gap `gap`. */
  accelBehind(veh, gap, vl) {
    return accel(veh.p, veh.v, gap, veh.v - vl, this.v0eff(veh, veh.link));
  }

  // ---------------------------------------------------------------- sources

  _initSource(s) {
    const link = this.net.links.get(s.link);
    if (!link) throw new Error(`source '${s.id ?? '?'}': unknown link '${s.link}'`);
    if (!(s.rate >= 0)) throw new Error(`source '${s.id ?? s.link}': rate must be >= 0 veh/h`);
    const src = {
      id: s.id ?? `src:${s.link}`, link, rate: s.rate / 3600, truckFraction: s.truckFraction ?? 0,
      lanes: s.lanes ?? null, ramp: !!s.ramp, dests: s.dests ?? null, route: s.route ?? null,
      queue: [], next: 0, spawned: 0, until: s.until ?? Infinity, from: s.from ?? 0,
    };
    if (src.ramp && !link.merge) throw new Error(`source '${src.id}': ramp source needs a link with a merge lane`);
    if (src.route) {
      if (src.route[0] !== link.id) throw new Error(`source '${src.id}': route must start on the source link '${link.id}'`);
      for (let i = 0; i + 1 < src.route.length; i++) {
        const a = this.net.links.get(src.route[i]), b = this.net.links.get(src.route[i + 1]);
        if (!a || !b) throw new Error(`source '${src.id}': route has an unknown link`);
        if (a.to !== b.from) throw new Error(`source '${src.id}': route links '${a.id}' → '${b.id}' are not connected`);
      }
    }
    src.next = src.from + this.rng.exponential(src.rate);
    return src;
  }

  _routeFor(src) {
    if (src.route) return src.route.slice();
    if (!src.dests) return [src.link.id];
    let total = 0;
    for (const d of src.dests) total += d.weight ?? 1;
    let r = this.rng.next() * total;
    let dest = src.dests[src.dests.length - 1].node;
    for (const d of src.dests) { r -= d.weight ?? 1; if (r <= 0) { dest = d.node; break; } }
    const cost = this.routing === 'dynamic'
      ? (l => l.ttEwma ?? l.length / Math.min(l.speedLimit, 30))
      : (l => l.length / Math.min(l.speedLimit, 30));
    const route = this.net.route(src.link.id, dest, cost);
    if (!route) throw new Error(`source '${src.id}': no route to '${dest}'`);
    return route;
  }

  _freeTime(veh) {
    let t = 0;
    for (const id of veh.route) { const l = this.net.links.get(id); t += l.length / this.v0eff(veh, l); }
    if (veh.entryPos) t -= veh.entryPos / this.v0eff(veh, this.net.links.get(veh.route[0]));
    return t;
  }

  _trySpawn(src) {
    while (src.queue.length) {
      const veh = src.queue[0];
      const link = src.link;
      const x0 = src.ramp ? link.merge.start : 0;
      const lanes = src.ramp ? [link.merge.lane]
        : (src.lanes ?? [...Array(link.lanes).keys()].filter(l => !(link.merge && l === link.merge.lane)));
      // choose the lane with the largest entry gap
      let bestLane = -1, bestGap = -Infinity, bestVl = 0;
      for (const ln of lanes) {
        const fv = this.frontView(link, ln, x0, { route: veh.route, ri: 0, v: this.v0eff(veh, link), p: veh.p, veh: null }, null);
        // follower already past the entry point but too close behind? (ramps: mainline is elsewhere)
        const { follow, followPos } = this.neighbors(link, ln, x0, null);
        if (follow && x0 - veh.len - followPos < veh.p.s0) continue;
        if (fv.gap > bestGap) { bestGap = fv.gap; bestLane = ln; bestVl = fv.vl; }
      }
      if (bestLane < 0 || bestGap < veh.p.s0 + 1) return; // no room: vehicle waits in the source queue
      // Enter at the leader's speed (or the desired speed on a free road), and only when the
      // gap covers s0 plus 70% of the safe time gap at that speed. Real drivers accept a
      // slightly short gap when they merge in and then drop back. The free-road term of the
      // equilibrium gap is left out: it diverges near v0 and would block entry onto an
      // almost empty road.
      const v0 = this.v0eff(veh, link);
      let vIns = Number.isFinite(bestGap) ? Math.min(v0, bestVl + 2) : v0;
      if (src.ramp) vIns = Math.min(vIns, v0 * 0.7);
      const need = vv => veh.p.s0 + 0.7 * vv * veh.p.T;
      if (Number.isFinite(bestGap) && bestGap < need(vIns)) {
        const vFit = Math.max(0, (bestGap - veh.p.s0) / (0.7 * veh.p.T));
        // Entering much slower than the leader starts a cascade: every later vehicle enters
        // slower still, and the boundary itself becomes a bottleneck. Wait instead.
        if (vFit < 0.9 * vIns) return;
        vIns = vFit;
      }
      src.queue.shift();
      veh.v = Math.max(0, vIns);
      veh.entryPos = x0;
      this._place(veh, link, bestLane, x0);
      veh.idx = link.vehicles[bestLane].indexOf(veh);
      veh.tEnter = this.t;
      veh.freeTime = this._freeTime(veh);
      this.stats.entered++;
      src.spawned++;
    }
  }

  _updateSources() {
    for (const src of this.sources) {
      while (src.next <= this.t && src.next < src.until) {
        const type = this.rng.next() < src.truckFraction ? 'truck' : 'car';
        const veh = this.makeVehicle(type, []);
        if (this.speedSpread > 0) {
          // driver heterogeneity: desired speed ~ N(v0, (spread·v0)²), clipped at ±2σ
          const z = Math.max(-2, Math.min(2, this.rng.normal()));
          veh.p = { ...veh.p, v0: veh.p.v0 * (1 + this.speedSpread * z) };
        }
        veh.tCreated = src.next;
        veh.route = this._routeFor(src);
        src.queue.push(veh);
        this.stats.created++;
        src.next += this.rng.exponential(src.rate);
      }
      this._trySpawn(src);
    }
  }

  // ---------------------------------------------------------------- incidents

  _updateIncidents() {
    for (const c of this.closures) {
      const on = this.t >= (c.from ?? 0) && this.t < (c.until ?? Infinity);
      if (on && !c.active) {
        // When a closure appears, drivers already too close to stop comfortably in front of
        // it pass through, as with an amber light. Otherwise it is a wall that teleports in.
        c.exempt = new Set();
        const link = this.net.links.get(c.link);
        for (const v of link?.vehicles[c.lane] ?? []) {
          if (v.pos > c.start) continue;
          const d = accel(v.p, v.v, c.start - v.pos, v.v, this.v0eff(v, link));
          if (d < -v.p.bsafe) c.exempt.add(v.id);
        }
      }
      c.active = on;
    }
    for (const b of this.bottlenecks) {
      if (b.done || this.t < b.at) continue;
      b.done = true;
      const link = this.net.links.get(b.link);
      if (!link) throw new Error(`bottleneck: unknown link '${b.link}'`);
      // Insert at the requested position if there is room. Otherwise use the nearest gap
      // within ±search metres that fits the vehicle plus s0 on both sides.
      const lane = b.lane ?? 0;
      const type = b.type ?? 'truck';
      const len = this.params[type].len, s0 = this.params[type].s0;
      const search = b.search ?? 300;
      const arr = link.vehicles[lane];
      const fits = x => {
        if (x < 0 || x > link.length) return false;
        const { lead, leadPos, follow, followPos } = this.neighbors(link, lane, x, null);
        if (lead && leadPos - lead.len - x < s0) return false;
        if (follow) {
          const g = x - len - followPos;
          if (g < s0) return false;
          // MOBIL-style safety: the follower must not have to brake harder than b_safe
          const vIns = Math.min(b.v0, lead ? lead.v : b.v0);
          if (this.accelBehind(follow, g, vIns) < -follow.p.bsafe) return false;
        }
        return true;
      };
      let pos = null;
      if (fits(b.pos)) pos = b.pos;
      else {
        // candidate points: just behind each vehicle's tail and just ahead of each front
        const cands = [];
        for (const v of arr) { cands.push(v.pos - v.len - s0); cands.push(v.pos + len + s0); }
        cands.sort((x, y) => Math.abs(x - b.pos) - Math.abs(y - b.pos));
        for (const x of cands) { if (Math.abs(x - b.pos) > search) break; if (fits(x)) { pos = x; break; } }
      }
      if (pos !== null) {
        const { lead } = this.neighbors(link, lane, pos, null);
        const veh = this.addVehicle({ link: b.link, lane, pos, v: Math.min(b.v0, lead ? lead.v : b.v0), type, v0: b.v0, route: b.route });
        veh.bottleneck = true;
        b.vehicleId = veh.id;
        b.insertedAt = pos;
      } else {
        b.failed = `no gap within ${search} m of ${b.pos} m`;
      }
      this._reindexAll();
    }
  }

  // ---------------------------------------------------------------- lane changes

  _laneChanges() {
    const mob = this.mobil;
    for (const link of this.net.links.values()) {
      if (link.lanes < 2) continue;
      for (let lane = 0; lane < link.lanes; lane++) {
        // iterate over a snapshot: vehicles may leave this lane during the loop
        for (const c of link.vehicles[lane].slice()) {
          if (c.link !== link || c.lane !== lane) continue;
          if (this.t - c.lastLaneChange < mob.cooldown) continue;
          const x = c.pos;
          const endAt = this.laneEndAhead(link, lane, x, c);
          const mandatory = endAt - x < 300;
          const ac = this.accelFor(c);
          // old follower and its accelerations before / after c leaves
          const cur = this.neighbors(link, lane, x, c);
          let ao = 0, aoNew = 0, hasO = false;
          if (cur.follow && cur.follow !== c && (!link.ring || link.vehicles[lane].length > 2)) {
            hasO = true;
            const o = cur.follow;
            const gapNow = (x - c.len) - cur.followPos;
            ao = this.accelBehind(o, gapNow, c.v);
            const gapNew = cur.lead ? (cur.leadPos - cur.lead.len) - cur.followPos : Infinity;
            aoNew = this.accelBehind(o, gapNew, cur.lead ? cur.lead.v : 0);
          }
          let bestLane = -1, bestInc = -Infinity;
          for (const target of [lane - 1, lane + 1]) {
            if (!this.laneUsable(link, target, x)) continue;
            const nb = this.neighbors(link, target, x, c);
            if (nb.lead && nb.leadPos - nb.lead.len - x < mob.minGap) continue;
            if (nb.follow && (x - c.len) - nb.followPos < mob.minGap) continue;
            const acNew = this.accelFor(c, link, target, x, c);
            let an = 0, anNew = 0, hasN = false, bsafeN = 4;
            if (nb.follow && nb.follow !== c) {
              hasN = true;
              const n = nb.follow;
              bsafeN = n.p.bsafe;
              anNew = this.accelBehind(n, (x - c.len) - nb.followPos, c.v);
              const gN = nb.lead ? (nb.leadPos - nb.lead.len) - nb.followPos : Infinity;
              an = this.accelBehind(n, gN, nb.lead ? nb.lead.v : 0);
            }
            const d = mobilDecision({ ac, acNew, an, anNew, ao, aoNew, bsafeN, toRight: target < lane, mandatory, hasN, hasO }, mob);
            if (d.change && d.incentive > bestInc) { bestInc = d.incentive; bestLane = target; }
          }
          if (bestLane >= 0) {
            const arr = link.vehicles[lane];
            arr.splice(arr.indexOf(c), 1);
            const tgt = link.vehicles[bestLane];
            let i = 0;
            while (i < tgt.length && tgt[i].pos > x) i++;
            tgt.splice(i, 0, c);
            c.lane = bestLane;
            c.lastLaneChange = this.t;
            this.stats.laneChanges++;
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- main step

  step() {
    const dt = this.dt;
    this._updateIncidents();
    this._updateSources();
    for (const c of this.controllers.values()) c.update(this, dt);
    this._laneChanges();

    // accelerations (synchronous update: everyone reacts to the same snapshot)
    const sq = this.noise > 0 ? this.noise / Math.sqrt(dt) : 0;
    for (const veh of this.vehicles) {
      let a = this.accelFor(veh);
      if (sq > 0 && veh.v > 0.1) a += sq * this.rng.normal();
      // A stopped or nearly stopped vehicle cannot decelerate below zero speed. The IDM's
      // braking term diverges for a blocked gap (e.g. at a stop line while a car from
      // another approach is still in the box), so cap it at what stops the vehicle within
      // this step. This is the same motion as the ballistic v >= 0 rule, but the recorded
      // acceleration stays physical.
      a = Math.max(a, -veh.v / dt);
      veh.acc = a;
      if (a < this.stats.minAcc) this.stats.minAcc = a;
      if (a < -this.emergencyDecel && veh.v > 1) this.stats.emergencyBrakes++;
    }
    // ballistic integration
    for (const veh of this.vehicles) {
      const a = veh.acc;
      veh.prevPos = veh.pos;
      const vNew = veh.v + a * dt;
      let dx;
      if (vNew < 0) { dx = a < 0 ? -0.5 * veh.v * veh.v / a : 0; veh.v = 0; }
      else { dx = veh.v * dt + 0.5 * a * dt * dt; veh.v = vNew; }
      veh.pos += dx;
      veh.distance += dx;
      const stopped = veh.v < 0.5;
      if (stopped && !veh._stopped) veh.stops++;
      veh._stopped = stopped;
    }
    this.t += dt;
    this.steps++;
    this._transfers();
    this._reindexAll();
    for (const d of this.detectors) d.sample(this);
    for (const r of this.recorders) r.sample(this);
    this._auditCollisions();
  }

  _transfers() {
    for (const link of this.net.links.values()) {
      for (let lane = 0; lane < link.lanes; lane++) {
        const arr = link.vehicles[lane];
        if (link.ring) {
          for (const veh of arr) {
            if (veh.pos >= link.length) { veh.pos -= link.length; veh.prevPos -= link.length; veh.laps = (veh.laps ?? 0) + 1; }
          }
          continue;
        }
        // front vehicles first
        while (arr.length && arr[0].pos >= link.length) {
          const veh = arr.shift();
          const overshoot = veh.pos - link.length;
          link.exited++;
          const tt = this.t - veh.linkEnterTime;
          link.ttEwma = link.ttEwma == null ? tt : 0.8 * link.ttEwma + 0.2 * tt;
          const nextId = veh.route[veh.ri + 1];
          if (nextId === undefined) { this._exit(veh); continue; }
          const next = this.net.links.get(nextId);
          // pick the entry lane with the most room
          let bestLane = -1, bestRoom = -Infinity;
          for (let ln = 0; ln < next.lanes; ln++) {
            if (next.merge && ln === next.merge.lane) continue;
            const q = next.vehicles[ln];
            const last = q[q.length - 1];
            const room = last ? last.pos - last.len : Infinity;
            if (room > bestRoom) { bestRoom = room; bestLane = ln; }
          }
          let pos = overshoot;
          if (pos > bestRoom - 0.1) {
            // the downstream lane filled up during this step: hold the vehicle at the stop line
            this.stats.transferConflicts++;
            if (bestRoom - 0.1 >= 0) { pos = bestRoom - 0.1; }
            else { veh.pos = link.length - 1e-6; veh.v = 0; arr.unshift(veh); link.exited--; break; }
          }
          this.vehicles.delete(veh);
          veh.ri++;
          veh.prevPos = pos - (veh.pos - veh.prevPos);
          // audit: entering the junction on red without an amber commitment is a violation
          const ctrl = this.controllers.get(link.to);
          if (ctrl && ctrl.aspect(link.id) === 'red' && !(veh.amber && veh.amber.link === link.id && veh.amber.go)) this.stats.redLightViolations++;
          veh.amber = null;
          veh.fromLink = link;
          this._place(veh, next, bestLane, pos);
        }
      }
    }
  }

  _exit(veh) {
    this.vehicles.delete(veh);
    this.stats.exited++;
    const tt = this.t - veh.tCreated;
    this.stats.travelTimes.push(tt);
    this.stats.delays.push(Math.max(0, tt - veh.freeTime));
    this.stats.completed.push({ id: veh.id, type: veh.type, bottleneck: !!veh.bottleneck, tt, delay: Math.max(0, tt - veh.freeTime), stops: veh.stops, t: this.t, wait: (veh.tEnter ?? this.t) - veh.tCreated });
    veh.link = null;
  }

  _auditCollisions() {
    for (const link of this.net.links.values()) {
      for (let lane = 0; lane < link.lanes; lane++) {
        const arr = link.vehicles[lane];
        for (let i = 1; i < arr.length; i++) {
          const g = arr[i - 1].pos - arr[i - 1].len - arr[i].pos;
          if (g < -1e-6) this._collision(link, lane, arr[i - 1], arr[i], g);
        }
        if (link.ring && arr.length > 1) {
          const last = arr[arr.length - 1], first = arr[0];
          const g = last.pos + link.length - last.len - first.pos;
          if (g < -1e-6) this._collision(link, lane, last, first, g);
        }
        // Across a link boundary: a vehicle whose tail still sticks back over the stop line
        // must not overlap the vehicle behind it on the link it came from (same physical road).
        const last = arr[arr.length - 1];
        if (last && last.fromLink && last.pos - last.len < 0) {
          for (const q of last.fromLink.vehicles) {
            const head = q[0];
            if (!head) continue; // any route: the tail is physically on the approach
            const g = (last.fromLink.length - head.pos) + last.pos - last.len;
            if (g < -1e-6) this._collision(link, lane, last, head, g);
          }
        }
      }
    }
  }

  _collision(link, lane, a, b, g) {
    const key = `${a.id}:${b.id}`;
    if (this._collided.has(key)) return; // count each overlapping pair once
    this._collided.add(key);
    this.stats.collisions++;
    if (this.stats.collisionLog.length < 20) this.stats.collisionLog.push({ t: +this.t.toFixed(2), link: link.id, lane, lead: a.id, follow: b.id, overlap: -g });
  }

  run(seconds, onStep) {
    if (!(seconds >= 0)) throw new Error(`run duration must be >= 0, got ${seconds}`);
    const n = Math.round(seconds / this.dt);
    for (let i = 0; i < n; i++) { this.step(); if (onStep) onStep(this); }
    return this;
  }

  // ---------------------------------------------------------------- reporting

  queued() { return this.sources.reduce((s, src) => s + src.queue.length, 0); }

  /**
   * Total delay in vehicle-seconds, counting vehicles that have NOT finished. Mean delay over
   * completed trips alone has survivorship bias: a controller that gridlocks the network
   * "finishes" fewer slow trips and can look better. An unfinished vehicle's delay so far is
   * the time since it arrived minus the free-flow time for the distance it has covered.
   */
  totalDelay() {
    let d = this.stats.delays.reduce((a, b) => a + b, 0);
    for (const veh of this.vehicles) {
      if (veh.link?.ring) continue;
      const v0 = this.v0eff(veh, veh.link);
      d += Math.max(0, (this.t - veh.tCreated) - veh.distance / v0);
    }
    for (const src of this.sources) for (const veh of src.queue) d += this.t - veh.tCreated;
    return d;
  }

  summary() {
    const s = this.stats;
    const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    let vSum = 0;
    for (const v of this.vehicles) vSum += v.v;
    return {
      t: this.t,
      inNetwork: this.vehicles.size,
      queued: this.queued(),
      created: s.created,
      entered: s.entered,
      exited: s.exited,
      meanSpeed: this.vehicles.size ? vSum / this.vehicles.size : 0,
      meanTravelTime: mean(s.travelTimes),
      meanDelay: mean(s.delays),
      delayPerArrival: s.created ? this.totalDelay() / s.created : 0,
      throughputPerHour: this.t > 0 ? (s.exited / this.t) * 3600 : 0,
      laneChanges: s.laneChanges,
      collisions: s.collisions,
      transferConflicts: s.transferConflicts,
      emergencyBrakes: s.emergencyBrakes,
      redLightViolations: s.redLightViolations,
    };
  }
}
