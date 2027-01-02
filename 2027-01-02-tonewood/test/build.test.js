import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { designInstrument, makeBar, parseNotes, posts, refineBar, settings, thicknessAt, TUNINGS } from '../src/design.js'; import { barMesh, stl, templates } from '../src/make.js'; import { judge, notesOfStl, readStl } from '../src/prove.js'; import { material } from '../src/materials.js'; import { dice, rehearse } from '../src/tune.js';
const cli = fileURLToPath(new URL('../cli.js', import.meta.url)), run = (...a) => spawnSync('node', [cli, ...a], { encoding: 'utf8' });
test('random bars come out of their STL in tune', () => {
  const d = dice(77); for (const key of ['rosewood', 'maple', 'aluminium', 'brass']) { const wood = material(key).wood, s = settings({ material: key, tuning: Object.keys(TUNINGS)[Math.floor(d.u() * 4)], H: wood ? 0.018 + d.u() * 0.01 : 0.01 + d.u() * 0.005 }), m = material(key), b = refineBar(makeBar(50 + Math.floor(d.u() * 36), s, m, { b: 0.05, slopes: [0.3, -0.2] }), s, m); assert.ok(b.ok, `${key} ${b.name}`); const g = notesOfStl(stl(barMesh(b), 'x'), m), j = judge(b, g); assert.ok(j.ok && g.holes, `${key} ${b.name} ${j.off}`); }
});
test('the proof notices a bar that is wrong, open or inside out', () => {
  const s = settings(), m = material('rosewood'), b = refineBar(makeBar(67, s, m, { b: 0.05 }), s, m), k = { ...b, shape: { ...b.shape, knobs: b.shape.knobs.map((v) => v + 0.0002) } }; assert.ok(!judge(b, notesOfStl(stl(barMesh(k), ''), m)).ok, '0.2 mm too deep must be noticed');
  const t = barMesh(b); assert.throws(() => readStl(stl(t.slice(9), '')), /not closed/); const r = t.slice(); for (let i = 0; i < r.length; i += 9) for (let c = 0; c < 3; c++) [r[i + 3 + c], r[i + 6 + c]] = [r[i + 6 + c], r[i + 3 + c]]; assert.throws(() => readStl(stl(r, '')), /inside out/); assert.throws(() => readStl(new Uint8Array(90)), /STL/);
});
test('layout: no bars overlap, and cords meet every hole', () => {
  const I = designInstrument(parseNotes('F3-F5')), B = I.bars; for (const a of B) for (const b of B) if (a !== b) assert.ok(Math.abs(a.cx - b.cx) >= (a.b + b.b) / 2 + 0.006 || a.row !== b.row && (a.y0 + a.L <= b.y0 || b.y0 + b.L <= a.y0), `${a.name} ${b.name}`);
  const P = posts(B, I.settings); for (const b of B) for (const k of [0, 1]) { const near = P.filter((p) => p.row === b.row && p.cord === k).sort((p, q) => Math.abs(p.x - b.cx) - Math.abs(q.x - b.cx)).slice(0, 2); assert.ok(near.every((p) => Math.abs(p.y - b.y0 - b.holes[k].x - b.holes[k].slope * (p.x - b.cx)) < 0.006), b.name); }
  for (const p of P) for (const b of B) assert.ok(Math.abs(p.x - b.cx) > b.b / 2 || p.y < b.y0 || p.y > b.y0 + b.L, 'posts stand between bars');
});
test('printed templates carry the finished shape at full size', () => {
  const I = designInstrument([48, 72]), t = Buffer.from(templates(I, material('rosewood'))).toString('latin1'), b = I.bars[1], half = b.L / 2 * 1000, mm = 25.4 / 72; let hit = 0;
  for (const m of t.matchAll(/^((?:-?[\d.]+ -?[\d.]+ [ml] ?)+) S$/gm)) { const q = [...m[1].matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]/g)].map((v) => [v[1] * mm, v[2] * mm]); if (q.length < 60 || Math.abs(q.at(-1)[0] - q[0][0] - half) > 0.05) continue; const base = q.at(-1)[1] + b.H * 1000; if (q.every(([x, y]) => Math.abs(base - y - thicknessAt(b.shape, b.L, b.L / 2 + (x - q[0][0]) / 1000) * 1000) < 0.02)) hit++; } assert.equal(hit, 1);
});
test('rehearsal: unknown wood, unsteady hands, and a bar cut too thin', () => { for (const [n, seed, o] of [[60, 31, { clumsy: 1.8 }], [76, 32, {}], [55, 33, { leave: -0.0005 }]]) { const r = rehearse(n, {}, seed, o); assert.ok(r.ok, `${r.name}: ${r.final}`); } });
test('command line from design to proof, and its complaints', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonewood-')), out = path.join(dir, 'm'); try {
    assert.match(execFileSync('node', [cli, 'design', 'C5,D#5', '--out', out], { encoding: 'utf8' }), /8 files written/); assert.match(run('prove', out).stdout, /PASS: 2 bars/); assert.match(run('tune', out, 'C5', '--heard', '540,2150').stdout, /Take .* off underneath/); assert.match(run('play', out, '--tune', 'C4 D#4', '--out', path.join(dir, 'a.wav')).stdout, /moved by octaves/);
    fs.copyFileSync(path.join(out, 'stl/C5.stl'), path.join(out, 'stl/Ds5.stl')); const r = run('prove', out); assert.equal(r.status, 1); assert.match(r.stdout, /FAIL/);
    for (const [a, re] of [[['design'], /which notes/], [['design', 'H2'], /not a note/], [['design', 'C4', '--thick', 'x'], /number/], [['design', 'C4', '--widht', '4'], /no option/], [['tune', out, 'C4', 'x'], /not in this design/], [['tune', out, 'C5', 'nofile.wav'], /no such file/], [['prove', dir], /no design/], [['sing'], /unknown command/], [['plank', '--size', '1x2', '--mass', '3'], /three numbers/]]) { const q = run(...a); assert.equal(q.status, 1, a.join(' ')); assert.match(q.stderr, re); assert.doesNotMatch(q.stderr, /\n\s+at /); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('the built page is up to date with the sources', () => { const h = fs.readFileSync(new URL('../tonewood.html', import.meta.url), 'utf8'); for (const f of ['src/solid.js', 'src/tune.js', 'src/design.js', 'src/make.js']) for (const l of fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n')) if (l.length > 60 && !/^(import|export)/.test(l)) assert.ok(h.includes(l), `${f}: run npm run build`); });
