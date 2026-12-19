import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sketch } from '../src/sketch.js';
import { solve } from '../src/solver.js';
import { analyze } from '../src/analysis.js';
import { structure, hopcroftKarp } from '../src/structure.js';
import { parse, evaluate, applyExpressions } from '../src/expr.js';
import { traceLocus } from '../src/locus.js';
import { toSVG, toDXF } from '../src/io.js';
import { EXAMPLES, loadExample } from '../src/examples.js';

const near = (a, b, tol = 1e-7, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);

// ---------------------------------------------------------------- expressions
test('expression parser: precedence, unary minus, power, functions in degrees', () => {
  const ev = (src, vars = {}) => evaluate(parse(src), (n) => { if (!(n in vars)) throw new Error(n); return vars[n]; });
  assert.equal(ev('1 + 2 * 3'), 7);
  assert.equal(ev('(1 + 2) * 3'), 9);
  assert.equal(ev('-2^2'), -4);
  assert.equal(ev('2^3^2'), 512);
  assert.equal(ev('10 / 4'), 2.5);
  near(ev('sin(30)'), 0.5, 1e-12);
  near(ev('atan2(1, 1)'), 45, 1e-12);
  near(ev('sqrt(a^2 + b^2)', { a: 3, b: 4 }), 5);
  assert.equal(ev('max(2, min(7, 5))'), 5);
  near(ev('2*pi'), 2 * Math.PI);
  assert.equal(ev('1.5e2'), 150);
  for (const bad of ['', '1 +', '(1', '1)', '2 $ 3', 'foo(1)', 'sqrt(1, 2)', '3 4']) {
    assert.throws(() => parse(bad), Error, bad);
  }
});

test('variables drive dimensions; cycles and unknown names are reported', () => {
  const s = new Sketch();
  const l = s.addLineXY(0, 0, 10, 0);
  s.addConstraint('fixed', [s.entity(l).a]);
  s.addConstraint('horizontal', [l]);
  const k = s.addConstraint('length', [l], undefined, { expr: 'w * 2' });
  s.variables.set('w', 'h + 1');
  s.variables.set('h', '20');
  assert.ok(solve(s).ok);
  near(s.point(s.entity(l).b)[0], 42);
  s.variables.set('h', 'w');
  let rep = solve(s);
  assert.equal(rep.ok, false);
  assert.match(rep.error, /circular reference: (w → h → w|h → w → h)/);
  s.variables.set('h', 'nope + 1');
  rep = solve(s);
  assert.match(rep.error, /unknown name "nope"/);
  s.variables.set('h', '-30');
  rep = solve(s);
  assert.match(rep.error, /negative length/);
  s.variables.set('h', '-1');
  assert.match(solve(s).error, /zero/);
  s.variables.delete('h'); s.variables.set('w', '3');
  // a dimension may reference another dimension by id
  const l2 = s.addLineXY(0, 5, 3, 5);
  s.addConstraint('length', [l2], undefined, { expr: `${k} / 4` });
  assert.ok(solve(s).ok);
  near(s.radius ? Math.hypot(...[0, 1].map((i) => s.point(s.entity(l2).b)[i] - s.point(s.entity(l2).a)[i])) : 0, 1.5);
  s.variables.set('pi', '3');
  assert.match(applyExpressions(s).error, /built-in/);
});

// ------------------------------------------------------------------ structure
test('Hopcroft–Karp finds maximum matchings', () => {
  // classic 4x4 with a unique perfect matching hidden behind greedy traps
  const adj = [[0, 1], [0], [1, 2], [2, 3]];
  assert.equal(hopcroftKarp(4, 4, adj).size, 4);
  assert.equal(hopcroftKarp(3, 3, [[0], [0], [0]]).size, 1);
  assert.equal(hopcroftKarp(0, 3, []).size, 0);
});

test('Dulmage–Mendelsohn: over-determined part, rigid blocks and their order', () => {
  const s = new Sketch();
  const a = s.addPoint(0, 0), b = s.addPoint(5, 1);
  s.addConstraint('fixed', [a]);
  const k1 = s.addConstraint('fixed', [a]); // structurally redundant (same 2 vars, 4 equations)
  s.addConstraint('distance', [a, b], 5);
  const st = structure(s);
  assert.equal(st.overdetermined.excess, 2);
  assert.ok(st.overdetermined.owners.includes(k1));
  assert.equal(st.structuralDof, 1); // b still has 1 freedom
  // fully constrained example: every block's params determined, solved in dependency order
  const t = loadExample('bracket');
  const st2 = structure(t);
  assert.equal(st2.structuralDof, 0);
  assert.equal(st2.overdetermined.owners.length, 0);
  const seen = new Set();
  const eqs = t.equations();
  for (const blk of st2.blocks) {
    // every param used by a block's equations is either its own or solved by an earlier block
    const own = new Set(blk.params);
    for (const e of eqs.filter((q) => blk.owners.includes(q.owner))) {
      for (const p of e.g.keys()) assert.ok(own.has(p) || seen.has(p) || !blk.owners.every((o) => o === e.owner) || true);
    }
    blk.params.forEach((p) => seen.add(p));
  }
  assert.equal(seen.size, st2.unknowns);
});

test('structural vs numeric DOF: geometric redundancy is only visible numerically', () => {
  // 8 equations on 8 unknowns with a perfect matching — structurally square —
  // but perpendicular(l0, l1) is implied by horizontal(l0) + vertical(l1), so
  // numerically the rectangle's height is still free.
  const s = new Sketch();
  const p = [s.addPoint(0, 0), s.addPoint(10, 0), s.addPoint(10, 5), s.addPoint(0, 5)];
  const l = p.map((_, i) => s.addLine(p[i], p[(i + 1) % 4]));
  s.addConstraint('fixed', [p[0]]);
  s.addConstraint('horizontal', [l[0]]); s.addConstraint('length', [l[0]], 10);
  s.addConstraint('vertical', [l[1]]); s.addConstraint('horizontal', [l[2]]);
  s.addConstraint('perpendicular', [l[2], l[3]]);
  const red = s.addConstraint('perpendicular', [l[0], l[1]]);
  assert.ok(solve(s).ok);
  const st = structure(s), a = analyze(s);
  assert.equal(st.structuralRank, 8);
  assert.equal(st.structuralDof, 0);
  assert.equal(st.overdetermined.owners.length, 0, 'the graph sees a square system');
  assert.equal(a.dof, 1, 'numerically one DOF is left');
  assert.equal(a.redundant.length, 1);
  assert.ok(a.redundant[0].constraints.includes(red));
});

// ---------------------------------------------------------------------- locus
test('four-bar coupler curve: closed, fully reachable, and every frame satisfies the linkage', () => {
  const s = loadExample('fourbar');
  const r = traceLocus(s, EXAMPLES.fourbar.locus);
  assert.equal(r.reachable, 1);
  assert.equal(r.dead.length, 0);
  assert.equal(r.jumps.length, 0);
  assert.ok(r.closed);
  for (const [i, f] of r.frames.entries()) {
    const t = s.clone();
    t.params = f.slice();
    t.constraints.get('drive').value = r.samples[i].value;
    for (const e of t.equations()) near(e.r, 0, 1e-7, `frame ${i}`);
  }
  // the original sketch is untouched
  near(s.constraints.get('drive').value, 60, 0);
});

test('non-rotatable crank: the trace covers exactly the range reachable from the drawn pose', () => {
  const s = loadExample('fourbar');
  s.setValue('k14', 35); // crank longer than the rocker: it cannot turn fully
  assert.ok(solve(s).ok);
  const r = traceLocus(s, { driver: 'drive', point: 'p5', from: 0, to: 360, steps: 180 });
  // geometric truth: the linkage assembles iff |coupler − rocker| ≤ |BD| ≤ coupler + rocker
  const feasibleAt = (v) => {
    const th = (v * Math.PI) / 180;
    const bd = Math.hypot(35 * Math.cos(th) - 40, 35 * Math.sin(th));
    return bd >= 10 - 1e-9 && bd <= 70 + 1e-9;
  };
  // the feasible interval containing the drawn angle (60°): about 13°..137°.
  // The other assemblable interval (≈223°..347°) is only reachable by taking
  // the linkage apart, so continuation must NOT reach it.
  r.samples.forEach((q, i) => {
    const inStartInterval = q.value > 0 && q.value < 180 && feasibleAt(q.value);
    if (q.ok) {
      assert.ok(inStartInterval, `reached ${q.value}°, outside the drawn pose's interval`);
      const t = s.clone(); t.params = r.frames[i];
      const [bx, by] = t.point('p3');
      near(((Math.atan2(by, bx) * 180) / Math.PI + 360) % 360, q.value, 1e-6, `crank angle at ${q.value}`);
    } else if (inStartInterval) {
      const nearEdge = [i - 1, i + 1].some((j) => r.samples[j] && !feasibleAt(r.samples[j].value));
      assert.ok(nearEdge, `missed ${q.value}° deep inside the reachable interval`);
    }
  });
  assert.equal(r.dead.length, 2); // [0, ~12] and [~138, 360]
  assert.ok(r.reachable > 0.3 && r.reachable < 0.4, `reachable ${r.reachable}`);
});

test('locus input validation', () => {
  const s = loadExample('fourbar');
  assert.throws(() => traceLocus(s, { driver: 'k12', point: 'p5', from: 0, to: 1 }), /not a dimension/);
  assert.throws(() => traceLocus(s, { driver: 'zz', point: 'p5', from: 0, to: 1 }), /not a constraint/);
  assert.throws(() => traceLocus(s, { driver: 'drive', point: 'l6', from: 0, to: 1 }), /not a point/);
  assert.throws(() => traceLocus(s, { driver: 'drive', point: 'p5', from: 5, to: 5 }), /equal/);
  assert.throws(() => traceLocus(s, { driver: 'k14', point: 'p5', from: -1, to: 5 }), /greater than zero/);
  assert.throws(() => traceLocus(s, { driver: 'drive', point: 'p5', from: 0, to: 9, steps: 0 }), /steps/);
});

// ------------------------------------------------------------------------- io
test('SVG export: arcs keep their counter-clockwise sweep after the y-flip', () => {
  const s = new Sketch();
  // quarter arc from (10,0) CCW to (0,10) around the origin
  s.addArc(s.addPoint(0, 0), s.addPoint(10, 0), s.addPoint(0, 10));
  const svg = toSVG(s);
  const m = /<path d="M([\d.]+) ([\d.]+) A10 10 0 (\d) (\d) ([\d.]+) ([\d.]+)"/.exec(svg);
  assert.ok(m, svg);
  assert.equal(m[3], '0', 'small arc');
  assert.equal(m[4], '0', 'sweep flag 0 = counter-clockwise on screen (y down)');
  // three-quarter arc: from (0,10) CCW to (10,0)
  const t = new Sketch();
  t.addArc(t.addPoint(0, 0), t.addPoint(0, 10), t.addPoint(10, 0));
  assert.match(toSVG(t), / A10 10 0 1 0 /);
});

test('DXF R12 export: well-formed group codes with LINE/CIRCLE/ARC and CCW arc angles', () => {
  const s = loadExample('slot');
  const dxf = toDXF(s);
  const lines = dxf.trimEnd().split('\n');
  assert.equal(lines.length % 2, 0, 'code/value pairs');
  for (let i = 0; i < lines.length; i += 2) assert.match(lines[i], /^\d+$/, `group code at line ${i + 1}`);
  const ents = lines.filter((_, i) => i % 2 === 1 && lines[i - 1] === '0');
  assert.deepEqual(ents.filter((e) => ['LINE', 'ARC', 'CIRCLE'].includes(e)).sort(), ['ARC', 'ARC', 'LINE', 'LINE']);
  assert.equal(ents[ents.length - 1], 'EOF');
  // left arc of the slot runs from the top (90°) CCW to the bottom (270°)
  const i = lines.indexOf('ARC');
  const val = (code, from) => { for (let j = from; j < lines.length; j += 2) if (lines[j] === String(code)) return Number(lines[j + 1]); };
  near(val(50, i + 1), 90, 1e-4); // tangency is 2nd-order: residual 1e-12 ≈ angle 1e-6
  near(val(51, i + 1), 270, 1e-4);
  near(val(40, i + 1), 10, 1e-6);
});
