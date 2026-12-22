import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load, writeFold, writeCp } from '../src/io.js';
import { buildPattern, eraseEdges, hasErrors } from '../src/pattern.js';
import { analyze } from '../src/analyze.js';
import { stateAt } from '../src/layers.js';
import { crane } from '../src/library.js';

const BIN = fileURLToPath(new URL('../bin/orizuru.js', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orizuru-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const run = (...a) => { const r = spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', cwd: dir }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const square = [[0, 0], [1, 0], [1, 1], [0, 1]].map((p, i, l) => ({ p, q: l[(i + 1) % 4], a: 'B' }));
const S = (p, q, a = 'U') => ({ p, q, a });

test('.fold and .cp round-trip', () => {
  const cp = buildPattern(crane());
  for (const [text, name] of [[writeFold(cp), 'a.fold'], [writeCp(cp), 'a.cp']]) {
    const back = load(text, name).cp;
    assert.equal(back.faces.length, 52);
    assert.equal(analyze(back).sol.count, 3n);
  }
});

test('exported faceOrders match the stacks', () => {
  const cp = buildPattern(crane()), a = analyze(cp), st = stateAt(cp, a.folded, a.sol);
  const frame = JSON.parse(writeFold(cp, { folded: a.folded, state: st })).file_frames[0];
  const m = new Map(frame.faceOrders.map(([f, g, s]) => [f + ',' + g, s]));
  for (const s of st.stacks) for (let i = 1; i < s.length; i++) assert.equal(m.get(s[i] + ',' + s[i - 1]), a.folded.flipped[s[i - 1]] ? -1 : 1);
});

test('rounded files still fold', () => {
  const r = (p) => p.map((x) => +x.toFixed(5));
  assert.ok(analyze(buildPattern(crane().map((s) => ({ a: s.a, p: r(s.p), q: r(s.q) })))).foldable);
});

test('drawing problems are repaired or explained', () => {
  const x = buildPattern([...square, S([0, 0], [1, 1]), S([0, 1], [1, 0])]);
  assert.equal(x.faces.length, 4, 'crossing split');
  assert.equal(buildPattern([...square, S([0.5, 0], [0.5, 1]), S([0.5, 0.2], [0.5, 0.7])]).faces.length, 2, 'overlap merged');
  assert.equal(buildPattern(square.map((s) => ({ ...s, a: 'M' }))).assign.join(''), 'BBBB', 'outline inferred');
  assert.equal(buildPattern([...square, S([0.5, -1], [0.5, 2])]).faces.length, 2, 'overshoot trimmed');
  assert.ok(hasErrors(buildPattern([...square, S([0.5, 0], [0.5, 0.5])])), 'loose end');
  const hole = [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]].map((p, i, l) => S(p, l[(i + 1) % 4], 'B'));
  assert.ok(hasErrors(buildPattern([...square, ...hole])), 'hole');
  assert.equal(buildPattern([...square, S([0, 0], [1, 1], 'M'), { ...S([0, 0], [1, 1], 'F'), over: true }]).assign.filter((a) => a === 'F').length, 1, 'repaint');
});

test('erasing a crease heals the lines it crossed', () => {
  const cp = buildPattern([...square, S([0.5, 0], [0.5, 1]), S([0, 0.5], [1, 0.5])]);
  const vertical = cp.E.map((_, e) => e).filter((e) => cp.assign[e] === 'U' && cp.V[cp.E[e][0]][0] === cp.V[cp.E[e][1]][0]);
  const next = buildPattern(eraseEdges(cp, vertical));
  assert.equal(next.faces.length, 2);
  assert.equal(next.assign.filter((a) => a === 'U').length, 1);
});

test('vertex failures name the theorem', () => {
  const c = [0.5, 0.5], rule = (...s) => analyze(buildPattern([...square, ...s])).local.failures[0]?.rule;
  assert.equal(rule(S(c, [0, 0]), S(c, [1, 0]), S(c, [1, 1])), 'degree');
  assert.equal(rule(S(c, [0, 0]), S(c, [1, 0]), S(c, [1, 1]), S(c, [0.3, 1])), 'kawasaki');
  assert.equal(rule(S(c, [0, 0], 'M'), S(c, [1, 0], 'M'), S(c, [1, 1], 'M'), S(c, [0, 1], 'M')), 'maekawa');
});

test('bad files give one-line errors, not stack traces', () => {
  const bad = {
    'a.fold': '{oops', 'b.fold': '[]', 'c.fold': '{"vertices_coords":[[0,0]],"edges_vertices":[[0,5]]}', 'd.fold': '{}',
    'e.fold': '{"vertices_coords":[[0,0],[1,null]],"edges_vertices":[[0,1]]}', 'f.cp': '1 0 0 1', 'g.cp': '9 0 0 1 1', 'h.cp': '', 'i.cp': '1 0 0 0 0', 'j.cp': '2 0 0 1 1',
    'k.fold': '{"vertices_coords":[[0,0],[1,0]],"edges_vertices":[[0,1]],"edges_assignment":["C"]}',
  };
  for (const [f, text] of Object.entries(bad)) {
    fs.writeFileSync(path.join(dir, f), text);
    const r = run('check', f);
    assert.equal(r.code, 2, f);
    assert.equal(r.err.trim().split('\n').length, 1, f + r.err);
  }
});

test('CLI: exit codes, solve, convert, views, usage errors', () => {
  assert.equal(run('check', '@crane').code, 0);
  assert.equal(run('check', '@jammed').code, 1);
  const j = JSON.parse(run('check', '@bird', '--json').out);
  assert.deepEqual([j.states, j.verified, j.panels], ['164', true, 12]);
  assert.equal(run('solve', '@bird', '-o', 'b.fold').code, 0);
  assert.equal(JSON.parse(run('check', 'b.fold', '--json').out).verdict, 'flat');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, 'b.fold'))).edges_assignment.includes('U'));
  assert.equal(run('gen', 'miura', '4', '3', '70', '-o', 'm.cp').code, 0);
  assert.equal(run('convert', 'm.cp', '-o', 'm.fold').code, 0);
  assert.match(run('check', 'm.fold').out, /1 way/);
  for (const v of ['front', 'back', 'xray', 'pattern']) assert.match(run('fold', '@crane', '--view', v).out, /^<svg/);
  assert.equal(run('explain', '@letter').code, 1);
  assert.equal(run('repair', '@letter', '-o', 'l.fold').code, 0);
  assert.equal(run('check', 'l.fold').code, 0);
  for (const a of [['nope'], ['check'], ['check', 'missing.fold'], ['fold', '@crane', '--state', '4'], ['fold', '@crane', '--peel', '99'], ['gen', 'miura', '4.5', '-o', 'x.cp'], ['gen', 'zzz', '-o', 'x.cp'], ['check', '@crane', '--bogus'], ['convert', 'm.cp', '-o', 'x.dxf'], ['toString']]) {
    const r = run(...a);
    assert.equal(r.code, 2, a.join(' '));
    assert.equal(r.err.trim().split('\n').length, 1, a.join(' ') + r.err);
  }
});
