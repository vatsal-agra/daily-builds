import test from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { readFileSync } from 'node:fs'; import { join } from 'node:path';
const root = fileURLToPath(new URL('..', import.meta.url)); let pw = null; try { pw = createRequire(import.meta.url)('playwright'); } catch { /* optional */ }
test('studio in a real browser', { skip: !pw && 'playwright not installed' }, async () => {
  const before = readFileSync(join(root, 'studio.html'), 'utf8'); execFileSync('node', [join(root, 'web/build.js')]); assert.equal(readFileSync(join(root, 'studio.html'), 'utf8'), before, 'studio.html was stale; run npm run build');
  const b = await pw.chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errors = [], requests = []; p.on('pageerror', e => errors.push(e.message)); p.on('request', r => { if (/^http/.test(r.url())) requests.push(r.url()); });
  try {
    const idle = async () => { await p.waitForTimeout(550); await p.waitForFunction(() => current && !document.querySelector('#sheet').classList.contains('busy')); };
    const vals = () => p.$$eval('#read .v', a => Object.fromEntries(a.map(e => [e.textContent, { v: parseFloat(e.nextElementSibling.value), t: e.nextElementSibling.classList.contains('answer') }])));
    await p.goto(pathToFileURL(join(root, 'studio.html')).href); await idle(); let v = await vals(); assert.equal(v.f.v, 20); assert.ok(v.f.t);
    const drag = async (i, dx, dy) => { const q = await (await p.$(`#over [data-i="${i}"]`)).boundingBox(), x = q.x + q.width / 2, y = q.y + q.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 4 }); await p.mouse.up(); };
    const lens = v => Math.abs(1 / v.f.v - 1 / v.u.v - 1 / v.v.v) * v.f.v < 2e-3;
    await drag(0, 0, 120); v = await vals(); assert.notEqual(v.u.v, 30); assert.ok(v.f.t && lens(v), JSON.stringify(v));
    await drag(2, 0, 40); v = await vals(); assert.ok(!v.f.t && lens(v), 'dragging the answer hands the role on');
    await p.focus('#over [data-i="0"]'); const u0 = v.u.v; await p.keyboard.press('ArrowUp'); v = await vals(); assert.ok(v.u.v > u0 && lens(v));
    const n = await p.$$eval('#alt option', a => a.length); assert.ok(n > 2); await p.selectOption('#alt', '2'); await idle(); assert.ok(lens(await vals()));
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#svg-btn')]); assert.equal(dl.suggestedFilename(), 'thin-lens.svg'); assert.match(readFileSync(await dl.path(), 'utf8'), /class="example"/);
    await p.fill('#formula', 'z = a^2*'); await p.waitForFunction(() => document.querySelector('#error').textContent !== '');
    assert.match(await p.textContent('#error'), /end of the formula/);
    await p.fill('#formula', 'z = a^2*b'); await p.waitForFunction(() => document.querySelector('#error').textContent === '' && P.names.includes('z') && !document.querySelector('#sheet').classList.contains('busy'));
    const z = await p.$$eval('#read input', a => a.map(e => parseFloat(e.value))); assert.ok(Math.abs(z[0] ** 2 * z[1] / z[2] - 1) < 2e-3); assert.equal(await p.inputValue('#title'), '', 'example title is dropped');
    await p.setViewportSize({ width: 390, height: 800 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
    assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  } finally { await b.close(); }
});
