// Drives the real studio in a browser. Skipped when Playwright is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundle } from '../scripts/bundle.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const root = fileURLToPath(new URL('..', import.meta.url));

test('studio walkthrough', { skip: !chromium && 'playwright not installed' }, async (t) => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setContent(bundle(root));
  const text = (s) => page.textContent(s), pick = (k) => page.selectOption('#library', k);
  const drag = async (sel, a, b) => {
    const r = await page.locator(`${sel} svg`).boundingBox(), z = Math.min(r.width, r.height);
    const at = ([x, y]) => [r.x + (r.width - z) / 2 + x * z, r.y + (r.height - z) / 2 + y * z];
    await page.mouse.move(...at(a)); await page.mouse.down(); await page.mouse.move(...at(b), { steps: 3 }); await page.mouse.up();
  };

  assert.match(await text('#summary'), /3 different ways/);
  await page.click('#next');
  assert.match(await text('#which'), /2 of 3/);
  await page.locator('#peel').fill('5');
  assert.match(await text('#peelOut'), /5 of 24/);

  await pick('blank');
  await page.click('#handfold');
  await drag('#foldStage', [0.05, 0.05], [0.95, 0.95]);
  assert.match(await text('#which'), /As you folded it/);
  await drag('#foldStage', [0.5, 0.02], [0.5, 0.98]);
  assert.match(await text('#detail'), /4 panels/);
  await page.keyboard.press('Control+z');
  assert.match(await text('#detail'), /2 panels/);
  await page.keyboard.press('Control+Shift+z');
  assert.match(await text('#detail'), /4 panels/);

  await pick('blank');
  await page.click('[data-tool=draw]');
  await drag('#cpStage', [0.04, 0.04], [0.96, 0.96]);
  await drag('#cpStage', [0.5, 0.04], [0.5, 0.96]);
  assert.match(await text('#summary'), /Kawasaki/);
  await drag('#cpStage', [0.04, 0.5], [0.96, 0.5]);
  await drag('#cpStage', [0.04, 0.96], [0.96, 0.04]);
  assert.match(await text('#summary'), /336 different ways/); // 8 wedges x 42 closed meanders
  await page.click('[data-tool=erase]');
  await page.locator('.hit').first().click({ force: true });
  assert.match(await text('#summary'), /even number/);
  await page.click('#undo');
  assert.match(await text('#summary'), /Folds flat/);

  await pick('jammed');
  await page.click('#blame');
  assert.match(await text('#toast'), /cannot all fold as marked/);
  await page.click('#repair');
  assert.match(await text('#summary'), /Folds flat/);

  await page.setInputFiles('#file', { name: 'bad.fold', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await page.waitForFunction(() => /vertices_coords/.test(document.getElementById('toast').textContent));
  assert.match(await text('#summary'), /Folds flat/, 'a bad file leaves the current work alone');
  await page.setInputFiles('#file', { name: 'm.cp', mimeType: 'text/plain', buffer: Buffer.from('1 0 0 2 0\n1 2 0 2 1\n1 2 1 0 1\n1 0 1 0 0\n3 1 0 1 1\n') });
  await page.waitForFunction(() => /2 panels/.test(document.getElementById('detail').textContent));

  await pick('crane');
  for (const kind of ['fold', 'cp', 'pattern', 'model']) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.selectOption('#save', kind)]);
    assert.match(d.suggestedFilename(), /^crane\./);
    assert.ok(fs.statSync(await d.path()).size > 500);
  }
  await page.click('[data-view="3d"]');
  await page.waitForFunction(() => parseInt(document.getElementById('amountOut').textContent, 10) > 3);
  await page.locator('#amount').fill('100');
  assert.equal(await text('#play'), 'Play');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(errors, []);
});
