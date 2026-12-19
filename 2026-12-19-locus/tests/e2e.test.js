// End-to-end walkthrough of the web sketcher in headless Chromium.
// Skipped automatically when Playwright is not installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../serve.js';

let playwright = null;
try { playwright = createRequire(import.meta.url)('playwright'); } catch { /* optional */ }
const skip = playwright ? false : 'playwright not installed';

let srv, browser, page, base;
const errors = [];
const dir = mkdtempSync(join(tmpdir(), 'locus-e2e-'));

before(async () => {
  if (skip) return;
  srv = await startServer(0);
  base = `http://127.0.0.1:${srv.address().port}/web/`;
  browser = await playwright.chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base);
  await page.waitForFunction(() => window.locus);
});
after(async () => { await browser?.close(); srv?.close(); });

// ---- helpers
const st = () => page.evaluate(() => ({
  dof: locus.analysis.dof, status: locus.analysis.status, ents: locus.sketch.entities.size,
  cons: locus.sketch.constraints.size, sel: locus.selection,
}));
const scr = (x, y) => page.evaluate(([x, y]) => locus.toScreen(x, y), [x, y]);
async function click(x, y, shift = false) {
  const [sx, sy] = await scr(x, y);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(sx, sy);
  if (shift) await page.keyboard.up('Shift');
}
const midOf = (id) => page.evaluate((id) => {
  const s = locus.sketch, e = s.entity(id);
  if (e.type === 'point') return s.point(id);
  if (e.type === 'line') { const a = s.point(e.a), b = s.point(e.b); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
  const c = s.point(e.c); return [c[0] + s.radius(id), c[1]];
}, id);
const clickId = async (id, shift) => { const [x, y] = await midOf(id); await click(x, y, shift); };
const newSketch = async () => {
  await page.evaluate(() => { if (locus.sketch.entities.size) document.querySelector('[data-act="new"]').click(); });
  await page.keyboard.press('Escape');
};
const toast = () => page.textContent('#toast');
const lineLen = (id) => page.evaluate((id) => { const s = locus.sketch, e = s.entity(id); const a = s.point(e.a), b = s.point(e.b); return Math.hypot(b[0] - a[0], b[1] - a[1]); }, id);
const lines = () => page.evaluate(() => [...locus.sketch.entities.values()].filter((e) => e.type === 'line').map((e) => e.id));
const lastCons = () => page.evaluate(() => [...locus.sketch.constraints.values()].pop());

test('empty state, then a rectangle has 4 DOF', { skip }, async () => {
  assert.ok(await page.isVisible('#empty'));
  await page.click('#canvas', { position: { x: 300, y: 300 } });
  await page.keyboard.press('r');
  await click(0, 0); await click(40, 20);
  const s = await st();
  assert.equal(s.ents, 8);
  assert.equal(s.cons, 4);
  assert.equal(s.dof, 4);
  assert.match(await page.textContent('#statusPill'), /4 DOF/);
  assert.ok(!(await page.isVisible('#empty')));
});

test('dimensions: smart D + inline edit, expressions, fix → fully constrained', { skip }, async () => {
  await page.keyboard.press('Escape');
  const [bottom, right, , left] = await lines();
  await clickId(bottom);
  await page.keyboard.press('d');
  await page.fill('#dimEdit', '50');
  await page.keyboard.press('Enter');
  assert.ok(Math.abs((await lineLen(bottom)) - 50) < 1e-6);
  const dim1 = (await lastCons()).id;
  await clickId(left);
  await page.keyboard.press('d');
  await page.fill('#dimEdit', `${dim1} * 0.5`);
  await page.keyboard.press('Enter');
  assert.ok(Math.abs((await lineLen(left)) - 25) < 1e-6);
  assert.equal((await lastCons()).expr, `${dim1} * 0.5`);
  // changing the driving dimension updates the dependent one
  await page.dblclick('#consList [data-cid="' + dim1 + '"]');
  await page.fill('#dimEdit', '80');
  await page.keyboard.press('Enter');
  assert.ok(Math.abs((await lineLen(left)) - 40) < 1e-6);
  void right;
  // fix the corner: zero DOF, everything green
  const p0 = await page.evaluate((l) => locus.sketch.entity(l).a, bottom);
  await clickId(p0);
  await page.keyboard.press('f');
  const s = await st();
  assert.equal(s.dof, 0);
  assert.match(await page.textContent('#statusPill'), /Fully constrained/);
  assert.equal(await page.locator('.ent.fully').count(), 4);
});

test('dragging a fully constrained point does not move it; conflicts are rejected and explained', { skip }, async () => {
  const before = await page.evaluate(() => locus.sketch.toJSON().entities.filter((e) => e.type === 'point').map((e) => [e.x, e.y]));
  const [x, y] = await midOf('p3');
  const [sx, sy] = await scr(x, y);
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx + 60, sy + 40, { steps: 6 }); await page.mouse.up();
  const afterDrag = await page.evaluate(() => locus.sketch.toJSON().entities.filter((e) => e.type === 'point').map((e) => [e.x, e.y]));
  afterDrag.forEach((p, i) => { assert.ok(Math.abs(p[0] - before[i][0]) < 1e-6 && Math.abs(p[1] - before[i][1]) < 1e-6); });
  const n = (await st()).cons;
  const [, right] = await lines();
  await clickId(right);
  await page.keyboard.press('d'); // redundant dimension: allowed, flagged
  await page.waitForTimeout(50);
  assert.match(await toast(), /Redundant/);
  await page.fill('#dimEdit', '13');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(50);
  assert.match(await toast(), /rejected — it conflicts with/);
  assert.ok(await page.evaluate(() => document.querySelector('#dimEdit').classList.contains('bad')));
  await page.keyboard.press('Escape');
  assert.equal((await st()).cons, n + 1);
  assert.match(await page.textContent('#diagList'), /implied by/);
  // remove the redundant one from the diagnostics card
  await page.click('#diagList [data-remove]');
  assert.equal((await st()).cons, n);
});

test('delete, undo and redo', { skip }, async () => {
  const n = (await st()).cons;
  await page.click('#consList li:first-child .del');
  assert.equal((await st()).cons, n - 1);
  assert.equal((await st()).dof, 1);
  await page.keyboard.press('Control+z');
  assert.equal((await st()).cons, n);
  assert.equal((await st()).dof, 0);
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await st()).cons, n - 1);
  await page.keyboard.press('Control+z');
  // deleting a point cascades to its lines and constraints
  await clickId('p1');
  await page.keyboard.press('Delete');
  const s = await st();
  assert.equal(s.ents, 5); // 3 points + 2 lines
  await page.keyboard.press('Control+z');
  assert.equal((await st()).ents, 8);
});

test('polyline with auto-horizontal, circle tangent, arc, point-on-line snapping', { skip }, async () => {
  await newSketch();
  await page.keyboard.press('l');
  await click(0, 0); await click(30, 0.4); await click(30, 25);
  await page.keyboard.press('Escape');
  let s = await st();
  assert.equal(s.ents, 5);
  const kinds = await page.evaluate(() => [...locus.sketch.constraints.values()].map((c) => c.kind));
  assert.deepEqual(kinds.sort(), ['horizontal', 'vertical']);
  await page.keyboard.press('Escape');
  // circle, then tangent to the horizontal segment
  await page.keyboard.press('c');
  await click(15, 12); await click(19, 12);
  await page.keyboard.press('Escape');
  const [l1] = await lines();
  const circ = await page.evaluate(() => [...locus.sketch.entities.values()].find((e) => e.type === 'circle').id);
  await clickId(l1); await clickId(circ, true);
  await page.keyboard.press('t');
  const gap = await page.evaluate(([l, c]) => {
    const s = locus.sketch, e = s.entity(l), cc = s.entity(c);
    const [ax, ay] = s.point(e.a), [bx, by] = s.point(e.b), [cx, cy] = s.point(cc.c);
    const d = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / Math.hypot(bx - ax, by - ay);
    return d - s.radius(c);
  }, [l1, circ]);
  assert.ok(Math.abs(gap) < 1e-8, `tangent gap ${gap}`);
  // arc: 3 clicks, 5 DOF on its own
  await page.keyboard.press('Escape');
  await page.keyboard.press('a');
  await click(-40, 0); await click(-30, 0); await click(-40, 10);
  s = await st();
  const arc = await page.evaluate(() => [...locus.sketch.entities.values()].find((e) => e.type === 'arc'));
  assert.ok(arc);
  // point tool on a line adds point-on-line
  await page.keyboard.press('p');
  const third = await page.evaluate((l) => { const s = locus.sketch, e = s.entity(l); const a = s.point(e.a), b = s.point(e.b); return [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3]; }, l1);
  await click(...third);
  assert.equal((await lastCons()).kind, 'pointOnLine');
  await page.keyboard.press('Escape');
  assert.ok((await st()).dof > 0);
});

test('box select and large selections stay fast', { skip }, async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const [x0, y0] = await scr(-60, 40), [x1, y1] = await scr(60, -30);
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 5 }); await page.mouse.up();
  const n = (await st()).sel.length;
  assert.ok(n >= 10, `box selected ${n}`);
  const t = Date.now();
  await page.keyboard.press('Control+a');
  await page.evaluate(() => locus.selection.length);
  assert.ok(Date.now() - t < 1500);
});

test('variables drive dimensions; bad expressions are refused', { skip }, async () => {
  await page.selectOption('#examples', 'bracket');
  await page.click('#varCard summary');
  await page.fill('#varList [data-varexpr="w"]', '120');
  await page.press('#varList [data-varexpr="w"]', 'Enter');
  assert.equal(await page.evaluate(() => locus.sketch.constraints.get('k14').value), 120);
  assert.equal(await page.evaluate(() => locus.analysis.dof), 0);
  await page.fill('#varName', 'h'); await page.fill('#varExpr', 'w/'); await page.press('#varExpr', 'Enter');
  assert.match(await toast(), /unexpected end|expected/);
  await page.fill('#varExpr', 'w/4'); await page.press('#varExpr', 'Enter');
  assert.match(await page.textContent('#varList'), /h.*= 30/s);
  await page.click('[data-vardel="pitch"]');
  assert.match(await toast(), /unknown name "pitch"/);
});

test('locus tracer: four-bar coupler curve, animation restores the pose', { skip }, async () => {
  await page.selectOption('#examples', 'fourbar');
  assert.ok(await page.evaluate(() => document.querySelector('#locusCard').open));
  await page.click('#locTrace');
  assert.match(await page.textContent('#locInfo'), /181\/181 positions reachable/);
  assert.match(await page.textContent('#locInfo'), /closed curve/);
  assert.equal(await page.locator('#traceLayer polyline').count(), 1);
  const pose = await page.evaluate(() => locus.sketch.params.slice());
  await page.click('#locPlay');
  await page.waitForTimeout(400);
  const moving = await page.evaluate(() => locus.sketch.params.slice());
  assert.notDeepEqual(moving, pose);
  await page.click('#locPlay');
  assert.deepEqual(await page.evaluate(() => locus.sketch.params.slice()), pose);
  assert.equal(await page.evaluate(() => locus.sketch.constraints.get('drive').value), 60);
  // invalid range
  await page.fill('#locTo', '0');
  await page.click('#locTrace');
  assert.match(await toast(), /equal/);
});

test('save / open round trip, SVG + DXF export, bad files rejected', { skip }, async () => {
  await page.selectOption('#examples', 'slot');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="save"]')]);
  const file = join(dir, 'saved.json');
  await dl.saveAs(file);
  const json = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(json.format, 'locus-sketch');
  await newSketch();
  await page.setInputFiles('#fileInput', file);
  await page.waitForFunction(() => locus.sketch.entities.size > 0);
  assert.equal(await page.evaluate(() => locus.sketch.entities.size), json.entities.length);
  assert.equal(await page.evaluate(() => locus.analysis.dof), 0);
  const [svg] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="svg"]')]);
  await svg.saveAs(join(dir, 'a.svg'));
  assert.match(readFileSync(join(dir, 'a.svg'), 'utf8'), /<path d="M[^"]+ A10 10 0 /);
  const [dxf] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="dxf"]')]);
  await dxf.saveAs(join(dir, 'a.dxf'));
  assert.match(readFileSync(join(dir, 'a.dxf'), 'utf8'), /\nARC\n[\s\S]*\nEOF\n$/);
  writeFileSync(join(dir, 'bad.json'), '{"entities":[{"id":"p<x>","type":"point","x":0,"y":0}]}');
  await page.setInputFiles('#fileInput', join(dir, 'bad.json'));
  await page.waitForTimeout(100);
  assert.match(await toast(), /Could not open bad.json: invalid id/);
  assert.equal(await page.evaluate(() => locus.sketch.entities.size), json.entities.length);
});

test('a conflicting file can be repaired', { skip }, async () => {
  const conf = {
    entities: [{ id: 'p1', type: 'point', x: 0, y: 0 }, { id: 'p2', type: 'point', x: 10, y: 0 }, { id: 'l3', type: 'line', a: 'p1', b: 'p2' }],
    constraints: [{ id: 'k4', kind: 'length', refs: ['l3'], value: 10 }, { id: 'k5', kind: 'length', refs: ['l3'], value: 20 }],
  };
  writeFileSync(join(dir, 'conf.json'), JSON.stringify(conf));
  await page.setInputFiles('#fileInput', join(dir, 'conf.json'));
  await page.waitForTimeout(100);
  assert.match(await page.textContent('#statusPill'), /Conflict/);
  await page.click('#consList [data-del="k5"]');
  assert.equal(await page.evaluate(() => locus.analysis.status), 'under-constrained');
});

test('help overlay and phone layout', { skip }, async () => {
  await page.click('#canvas', { position: { x: 500, y: 500 } });
  await page.keyboard.press('?');
  assert.ok(await page.isVisible('#help'));
  await page.keyboard.press('Escape');
  assert.ok(!(await page.isVisible('#help')));
  const phone = await browser.newPage({ ...playwright.devices['iPhone 13'] });
  await phone.goto(base);
  await phone.evaluate(() => locus.load('belt'));
  const [sw, w] = await phone.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.equal(sw, w, 'no horizontal scroll on a phone');
  await phone.close();
  assert.deepEqual(errors, []);
});
