// The sketch model: a flat parameter vector plus entities that index into it,
// and constraints that reference entities.
//
//   point  -> 2 params (x, y)
//   line   -> references two points (no params of its own)
//   circle -> references a centre point + 1 param (radius)
//   arc    -> references centre, start, end points (CCW from start to end)

import { CONSTRAINTS, matchSignature, arcEquation } from './constraints.js';
import { variable, vsub, norm } from './dual.js';

export class SketchError extends Error {}

const PREFIX = { point: 'p', line: 'l', circle: 'c', arc: 'a', constraint: 'k' };

export class Sketch {
  constructor() {
    this.params = [];
    this.entities = new Map();
    this.constraints = new Map();
    this.variables = new Map(); // name -> expression string (see expr.js)
    this.nextId = 1;
  }

  _id(kind) {
    let id;
    do { id = PREFIX[kind] + this.nextId++; } while (this.entities.has(id) || this.constraints.has(id));
    return id;
  }
  _checkId(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new SketchError(`invalid id ${JSON.stringify(id)} (ids are letters, digits, _ or -, starting with a letter or _)`);
    if (this.entities.has(id) || this.constraints.has(id)) throw new SketchError(`duplicate id "${id}"`);
    return id;
  }
  _param(v) {
    if (!Number.isFinite(v)) throw new SketchError(`non-finite coordinate ${v}`);
    this.params.push(v);
    return this.params.length - 1;
  }

  entity(id) {
    const e = this.entities.get(id);
    if (!e) throw new SketchError(`unknown entity "${id}"`);
    return e;
  }
  _expect(id, ...types) {
    const e = this.entity(id);
    if (!types.includes(e.type)) throw new SketchError(`"${id}" is a ${e.type}, expected ${types.join(' or ')}`);
    return e;
  }

  addPoint(x, y, id) {
    id = id != null ? this._checkId(id) : this._id('point');
    this.entities.set(id, { id, type: 'point', x: this._param(x), y: this._param(y) });
    return id;
  }
  addLine(a, b, id) {
    this._expect(a, 'point'); this._expect(b, 'point');
    if (a === b) throw new SketchError('a line needs two distinct points');
    id = id != null ? this._checkId(id) : this._id('line');
    this.entities.set(id, { id, type: 'line', a, b });
    return id;
  }
  addCircle(c, r, id) {
    this._expect(c, 'point');
    if (!(r > 0)) throw new SketchError(`circle radius must be positive, got ${r}`);
    id = id != null ? this._checkId(id) : this._id('circle');
    this.entities.set(id, { id, type: 'circle', c, r: this._param(r) });
    return id;
  }
  addArc(c, s, e, id) {
    this._expect(c, 'point'); this._expect(s, 'point'); this._expect(e, 'point');
    if (new Set([c, s, e]).size !== 3) throw new SketchError('an arc needs three distinct points');
    id = id != null ? this._checkId(id) : this._id('arc');
    this.entities.set(id, { id, type: 'arc', c, s, e });
    return id;
  }
  // convenience: line from coordinates (creates its endpoints)
  addLineXY(x1, y1, x2, y2) {
    return this.addLine(this.addPoint(x1, y1), this.addPoint(x2, y2));
  }

  addConstraint(kind, refs, value, extra = {}) {
    const def = CONSTRAINTS[kind];
    if (!def) throw new SketchError(`unknown constraint kind "${kind}"`);
    const types = refs.map((r) => this.entity(r).type);
    if (!matchSignature(kind, types)) {
      const want = def.sigs.map((s) => s.map((t) => (Array.isArray(t) ? t.join('|') : t)).join(', ')).join('  or  ');
      throw new SketchError(`${def.label} needs (${want}), got (${types.join(', ') || 'nothing'})`);
    }
    if (new Set(refs).size !== refs.length) throw new SketchError(`${def.label}: the same entity was selected twice`);
    const c = { id: extra.id != null ? this._checkId(extra.id) : this._id('constraint'), kind, refs: [...refs], ...sanitizeExtras(kind, extra) };
    delete c.expr;
    if (def.value) {
      if (extra.expr != null) c.expr = String(extra.expr);
      if (value == null && c.expr == null) value = this.measure(kind, refs);
      if (value != null) c.value = checkValue(def, value);
      else c.value = this.measure(kind, refs);
    }
    def.init?.(this.ctx(), c);
    this.constraints.set(c.id, c);
    return c.id;
  }

  setValue(id, value) {
    const c = this.constraints.get(id);
    if (!c) throw new SketchError(`unknown constraint "${id}"`);
    const def = CONSTRAINTS[c.kind];
    if (!def.value) throw new SketchError(`${def.label} has no value`);
    c.value = checkValue(def, value);
  }

  // Current geometric value of a would-be dimension (used when a dimension is
  // added without an explicit value: it locks in what is drawn).
  measure(kind, refs) {
    const k = this.ctx();
    const def = CONSTRAINTS[kind];
    const probe = { kind, refs, value: 0 };
    if (kind === 'angle') {
      const u = k.dir(refs[0]), w = k.dir(refs[1]);
      const a = Math.atan2(u[0].v * w[1].v - u[1].v * w[0].v, u[0].v * w[0].v + u[1].v * w[1].v);
      return round6((a * 180) / Math.PI);
    }
    def.init?.(k, probe);
    // every length-type residual is linear in the value with slope -1 (or -1 for diameter on 2r)
    return round6(Math.max(0, def.eqs(k, probe)[0].v));
  }

  remove(id) {
    const removed = new Set();
    if (this.constraints.delete(id)) return [id];
    if (!this.entities.has(id)) throw new SketchError(`unknown id "${id}"`);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      if (removed.has(cur) || !this.entities.has(cur)) continue;
      removed.add(cur);
      this.entities.delete(cur);
      for (const e of this.entities.values()) {
        if ([e.a, e.b, e.c, e.s, e.e].includes(cur)) stack.push(e.id);
      }
    }
    for (const c of [...this.constraints.values()]) {
      if (c.refs.some((r) => removed.has(r))) { this.constraints.delete(c.id); removed.add(c.id); }
    }
    return [...removed];
  }

  point(id) { const p = this._expect(id, 'point'); return [this.params[p.x], this.params[p.y]]; }
  setPoint(id, x, y) { const p = this._expect(id, 'point'); this.params[p.x] = x; this.params[p.y] = y; }
  radius(id) {
    const e = this._expect(id, 'circle', 'arc');
    if (e.type === 'circle') return this.params[e.r];
    const [cx, cy] = this.point(e.c), [sx, sy] = this.point(e.s);
    return Math.hypot(sx - cx, sy - cy);
  }

  // parameter indices owned (directly or through referenced points) by an entity
  paramsOf(id) {
    const e = this.entity(id);
    switch (e.type) {
      case 'point': return [e.x, e.y];
      case 'line': return [...this.paramsOf(e.a), ...this.paramsOf(e.b)];
      case 'circle': return [...this.paramsOf(e.c), e.r];
      case 'arc': return [...this.paramsOf(e.c), ...this.paramsOf(e.s), ...this.paramsOf(e.e)];
    }
    return [];
  }
  activeParams() {
    const out = [];
    for (const e of this.entities.values()) {
      if (e.type === 'point') out.push(e.x, e.y);
      else if (e.type === 'circle') out.push(e.r);
    }
    return out.sort((a, b) => a - b);
  }

  // Evaluation context over a parameter vector x: entity accessors as Duals.
  ctx(x = this.params) {
    const P = (id) => { const p = this._expect(id, 'point'); return [variable(x[p.x], p.x), variable(x[p.y], p.y)]; };
    const E = (id) => this.entity(id);
    const ends = (refs) => {
      if (refs.length === 2) return [P(refs[0]), P(refs[1])];
      const l = this._expect(refs[0], 'line');
      return [P(l.a), P(l.b)];
    };
    const k = {
      P, E, ends,
      dir: (id) => { const [a, b] = ends([id]); return vsub(b, a); },
      R: (id) => {
        const e = this._expect(id, 'circle', 'arc');
        if (e.type === 'circle') return variable(x[e.r], e.r);
        return norm(vsub(P(e.s), P(e.c)));
      },
      val: (c) => c.value,
    };
    return k;
  }

  // All residual equations: [{owner, r, g: Map(param -> d)}]
  // Pass `owners` (a Set of constraint / arc ids) to evaluate only those.
  equations(x = this.params, owners = null) {
    const k = this.ctx(x);
    const out = [];
    for (const c of this.constraints.values()) {
      if (owners && !owners.has(c.id)) continue;
      for (const d of CONSTRAINTS[c.kind].eqs(k, c)) out.push({ owner: c.id, r: d.v, g: d.g });
    }
    for (const e of this.entities.values()) {
      if (e.type !== 'arc' || (owners && !owners.has(e.id))) continue;
      const d = arcEquation(k, e);
      out.push({ owner: e.id, r: d.v, g: d.g });
    }
    return out;
  }

  clone() { return Sketch.fromJSON(this.toJSON()); }

  // Serialised form stores coordinates, not parameter indices, so files stay
  // valid even after deletions leave holes in the parameter vector.
  toJSON() {
    const entities = [];
    for (const e of this.entities.values()) {
      if (e.type === 'point') entities.push({ id: e.id, type: 'point', x: this.params[e.x], y: this.params[e.y] });
      else if (e.type === 'line') entities.push({ id: e.id, type: 'line', a: e.a, b: e.b });
      else if (e.type === 'circle') entities.push({ id: e.id, type: 'circle', c: e.c, r: this.params[e.r] });
      else entities.push({ id: e.id, type: 'arc', c: e.c, s: e.s, e: e.e });
    }
    const constraints = [...this.constraints.values()].map((c) => ({ ...c, refs: [...c.refs], ...(c.at ? { at: [...c.at] } : {}) }));
    return { format: 'locus-sketch', version: 1, nextId: this.nextId, variables: Object.fromEntries(this.variables), entities, constraints };
  }

  static fromJSON(data) {
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (err) { throw new SketchError(`not valid JSON: ${err.message}`); }
    }
    if (!data || typeof data !== 'object' || !Array.isArray(data.entities)) {
      throw new SketchError('not a Locus sketch: expected an object with an "entities" array');
    }
    const s = new Sketch();
    const seen = new Set();
    const order = { point: 0, circle: 1, line: 1, arc: 1 };
    const ents = [...data.entities].sort((a, b) => (order[a?.type] ?? 9) - (order[b?.type] ?? 9));
    for (const e of ents) {
      if (!e || typeof e.id !== 'string') throw new SketchError('entity without a string id');
      if (seen.has(e.id)) throw new SketchError(`duplicate id "${e.id}"`);
      seen.add(e.id);
      switch (e.type) {
        case 'point': s.addPoint(num(e.x, e.id), num(e.y, e.id), e.id); break;
        case 'line': s.addLine(e.a, e.b, e.id); break;
        case 'circle': s.addCircle(e.c, num(e.r, e.id), e.id); break;
        case 'arc': s.addArc(e.c, e.s, e.e, e.id); break;
        default: throw new SketchError(`entity "${e.id}" has unknown type "${e.type}"`);
      }
    }
    for (const [name, expr] of Object.entries(data.variables ?? {})) s.variables.set(name, String(expr));
    if (data.constraints != null && !Array.isArray(data.constraints)) throw new SketchError('"constraints" must be an array');
    if (data.variables != null && (typeof data.variables !== 'object' || Array.isArray(data.variables))) throw new SketchError('"variables" must be an object');
    for (const c of data.constraints ?? []) {
      if (!c || typeof c.id !== 'string') throw new SketchError('constraint without a string id');
      if (seen.has(c.id)) throw new SketchError(`duplicate id "${c.id}"`);
      seen.add(c.id);
      if (!Array.isArray(c.refs)) throw new SketchError(`constraint "${c.id}" has no refs array`);
      const { kind, refs, value, ...extra } = c;
      s.addConstraint(kind, refs, value, extra);
    }
    let maxId = 0;
    for (const id of seen) { const n = parseInt(id.slice(1), 10); if (n > maxId && n < 1e12) maxId = n; }
    const want = Number(data.nextId);
    s.nextId = Math.max(Number.isSafeInteger(want) && want > 0 && want < 1e12 ? want : 1, maxId + 1);
    return s;
  }
}

const ID_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

// Keep only well-formed optional fields; anything malformed is dropped so the
// constraint's init() recomputes it from the geometry.
function sanitizeExtras(kind, extra) {
  const out = {};
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  if (extra.expr != null) out.expr = String(extra.expr);
  if (extra.side != null) {
    const ok = kind === 'tangent' ? [1, -1, -2] : [1, -1];
    if (ok.includes(extra.side)) out.side = extra.side;
  }
  if (Array.isArray(extra.at) && extra.at.length === 2 && extra.at.every(fin)) out.at = [...extra.at];
  if (fin(extra.offset)) out.offset = extra.offset;
  if (fin(extra.labelAngle)) out.labelAngle = extra.labelAngle;
  return out;
}

function num(v, id) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new SketchError(`entity "${id}" has a non-numeric coordinate`);
  return v;
}

function checkValue(def, value) {
  const v = Number(value);
  if (!Number.isFinite(v)) throw new SketchError(`${def.label} value must be a finite number, got "${value}"`);
  if (def.value === 'length' && v < 0) throw new SketchError(`${def.label} must not be negative`);
  if (def.positive && v <= 0) throw new SketchError(`${def.label} must be greater than zero${def.zeroHint ? ` (${def.zeroHint})` : ''}`);
  return v;
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;
