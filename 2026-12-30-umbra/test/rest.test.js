import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeGarden } from '../src/garden.js';
import { findWall, shadowOn } from '../src/wall.js';
import { makeDial, dialNotes } from '../src/dial.js';
import { toSVG, toPDF, tiling } from '../src/sheet.js';
import { proveGarden } from '../src/prove.js';
import { text, textWidth, overlap } from '../src/font.js';
import { PLACES } from '../src/places.js';
const at = (name, o = {}) => ({ ...PLACES.find((p) => p.name === name), year: 2027, ...o });

for (const n of ['London', 'Sydney', 'Tokyo', 'Tromso', 'Ushuaia']) test(`garden dial in ${n}: the shadow points to the hour`, () => {
  const g = makeGarden(at(n)), r = proveGarden(toSVG(g.plan), g.spec, g.scale); assert.ok(r.marks.read > 100); assert.ok(Math.abs(r.marks.worst.err) < 1.5, r.marks.worst.err);
  for (const h of g.hours) assert.ok(Math.abs(h.tape[0] ** 2 - (h.e + 2.5) ** 2 - h.n ** 2) < 1e-9);
});
test('garden dial is refused between the tropics', () => assert.throws(() => makeGarden(at('Singapore')), /tropics/));

test('wall finder recovers walls from shadows measured to the millimetre', () => {
  for (const [f, t] of [[215, 90], [143, 70], [180, 5], [100, 90], [200, 100]]) {
    const readings = [6, 8, 10, 12, 14, 16].map((h) => { const ms = Date.UTC(2027, 4, 4, h), p = shadowOn(ms, at('Rome'), f, t, 100); return p && Math.hypot(...p) < 900 ? { ms, x: Math.round(p[0]), y: Math.round(p[1]) } : null; }).filter(Boolean), r = findWall({ place: at('Rome'), pin: 100, readings });
    assert.ok(readings.length > 1); assert.ok(Math.abs(r.facing - f) * Math.sin(t * Math.PI / 180) < 0.5 && Math.abs(r.tilt - t) < 0.5, `${f}/${t}: ${r.facing}/${r.tilt}`); assert.deepEqual(r.warnings, []);
  }
});
test('wall finder warns about readings that disagree and refuses night', () => {
  const ms = Date.UTC(2027, 4, 4, 9), p = shadowOn(ms, at('Rome'), 180, 90, 100), q = shadowOn(ms + 7200000, at('Rome'), 180, 90, 100);
  const r = findWall({ place: at('Rome'), pin: 100, plumb: true, readings: [{ ms, x: p[0], y: p[1] }, { ms: ms + 3600000, x: q[0], y: q[1] }] }); assert.match(r.warnings.join(), /disagree/);
  assert.throws(() => findWall({ place: at('Rome'), pin: 100, readings: [{ ms: Date.UTC(2027, 4, 4, 0), x: 1, y: 1 }] }), /below the horizon/);
});

test('the PDF is well formed and full size', () => {
  const d = makeDial(at('London')), pdf = Buffer.from(toPDF(d.sheets, { notes: dialNotes(d) })).toString('latin1');
  const x = +/startxref\n(\d+)/.exec(pdf)[1], rows = pdf.slice(x).match(/\d{10} 00000 n/g); assert.ok(pdf.startsWith('xref', x));
  rows.forEach((r, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, +r.slice(0, 10)), `object ${i + 1}`));
  for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) assert.equal(pdf.slice(m.index + m[0].length + +m[1], m.index + m[0].length + +m[1] + 10), '\nendstream');
  const cut = /([\d.-]+) ([\d.-]+) m ([\d.-]+) ([\d.-]+) l ([\d.-]+) ([\d.-]+) l ([\d.-]+) ([\d.-]+) l h S/.exec(pdf).slice(1).map((v) => v * 25.4 / 72);
  assert.ok(Math.abs(cut[2] - cut[0] - 180) < 0.01 && Math.abs(cut[5] - cut[1] - 180) < 0.01);
});
test('tiles cover the whole sheet', () => {
  for (const [w, h] of [[180, 180], [300, 300], [1200, 800], [190, 269], [190.5, 100]]) for (const p of ['a4', 'letter', 'a3']) { const t = tiling({ w, h }, p); assert.ok(t.uw + (t.nx - 1) * (t.uw - 10) >= w - 1e-6 && t.uh + (t.ny - 1) * (t.uh - 10) >= h - 1e-6); if (t.nx > 1) assert.ok(t.uw + (t.nx - 2) * (t.uw - 10) < w); }
});
test('lettering', () => {
  assert.ok(textWidth('XII', 10) > textWidth('I', 10)); assert.equal(text('São', 0, 0, 5).length, text('SAO', 0, 0, 5).length);
  const sq = (x) => [[x, 0], [x + 1, 0], [x + 1, 1], [x, 1]]; assert.equal(overlap(sq(0), sq(0.5)), true); assert.equal(overlap(sq(0), sq(1.5)), false);
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'umbra-')), cli = new URL('../cli.js', import.meta.url).pathname, run = (...a) => { const r = spawnSync('node', [cli, ...a], { cwd: tmp, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
test('command line: design, prove, and catch damaged files', () => {
  for (const [k, ...a] of [['dial', '--facing', '200', '--tilt=90'], ['garden'], ['light', '--time', 'solar']]) { assert.equal(run(k, '--place', 'Rome', '--out', k, ...a).code, 0); const r = run('prove', k); assert.equal(r.code, 0, r.out); assert.match(r.out, /PASS/); }
  const f = path.join(tmp, 'dial/umbra.json'), j = JSON.parse(fs.readFileSync(f, 'utf8')); j.spec.lat += 4; fs.writeFileSync(f, JSON.stringify(j)); assert.match(run('prove', 'dial').out, /FAIL/);
  fs.rmSync(path.join(tmp, 'garden/garden.svg')); assert.match(run('prove', 'garden').out, /missing/);
});
test('command line: a redesign clears its own old files and never touches others', () => {
  run('light', '--place', 'Rome', '--out', 're'); assert.ok(fs.existsSync(path.join(tmp, 're/film-b3.svg'))); fs.writeFileSync(path.join(tmp, 're/mine.txt'), 'x');
  run('light', '--place', 'Rome', '--time', 'solar', '--out', 're'); assert.ok(!fs.existsSync(path.join(tmp, 're/film-b3.svg'))); assert.ok(fs.existsSync(path.join(tmp, 're/mine.txt')));
  fs.mkdirSync(path.join(tmp, 'full')); fs.writeFileSync(path.join(tmp, 'full/a'), ''); assert.match(run('dial', '--place', 'Rome', '--out', 'full').out, /already holds/);
});
test('command line: mistakes get one clear line', () => {
  for (const [a, re] of [[['frob'], /unknown command/], [['dial'], /say where/], [['dial', '--place', 'Atlantis'], /no place/], [['dial', '--place', 'Rome', '--gap', '3'], /no option/], [['dial', '--place', 'Rome', '--tilt', 'x'], /needs a number/], [['dial', '--lat', '5'], /go together/], [['dial', '--place', 'Rome', '--paper', 'a9'], /unknown paper/], [['prove', 'nowhere'], /no umbra.json/], [['sun', '--place', 'Rome', '--date', '2027-02-30'], /--date/], [['wall', 'none.txt', '--place', 'Rome', '--pin', '5'], /cannot find/]]) { const r = run(...a); assert.equal(r.code, 1); assert.match(r.out, re); assert.doesNotMatch(r.out, /\n\s+at /); }
  assert.match(run('sun', '--place', 'Delhi', '--date', '2027-03-01').out, /rise 6:4\d/); assert.match(run('help').out, /umbra dial/);
});
test('command line: wall readings', () => {
  const ms = [11, 13, 15].map((h) => Date.UTC(2027, 4, 4, h)); fs.writeFileSync(path.join(tmp, 'r.txt'), '# Rome, summer time\n' + ms.map((m) => { const p = shadowOn(m, at('Rome'), 200, 90, 100); return `2027-05-04 ${new Date(m).getUTCHours() + 2}:00 ${p.map((v) => v.toFixed(1)).join(' ')}`; }).join('\n'));
  assert.match(run('wall', 'r.txt', '--place', 'Rome', '--pin', '100').out, /faces 200\.0/);
});
test('the studio file is built from the current sources', () => {
  const root = new URL('..', import.meta.url).pathname, before = fs.readFileSync(root + 'umbra.html', 'utf8'); spawnSync('node', ['bundle.js'], { cwd: root }); assert.equal(fs.readFileSync(root + 'umbra.html', 'utf8'), before);
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
