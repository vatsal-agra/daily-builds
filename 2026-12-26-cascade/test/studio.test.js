import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { compile } from '../src/notation.js';
import { readClip, samePattern, film, traceText } from '../src/read.js';
import { buildMotion } from '../src/physics.js';

const here = path.dirname(fileURLToPath(import.meta.url)); let chromium = null;
for (const from of [import.meta.url, `${process.execPath.replace(/bin\/node$/, 'lib/node_modules/')}x.js`]) { try { ({ chromium } = createRequire(from)('playwright')); break; } catch { /* try next */ } }

test('studio in a real browser', { skip: chromium ? false : 'Playwright is not installed' }, async (t) => {
  execFileSync('node', [path.join(here, '../scripts/build.js')]);
  const url = pathToFileURL(path.join(here, '../dist/cascade.html')).href; const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 950 }, acceptDownloads: true }); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text())); page.on('request', (r) => { if (!/^(file|blob|data):/.test(r.url())) errors.push(`network: ${r.url()}`); });
  const text = (s) => page.textContent(s);
  try {
    await page.goto(url);
    await t.test('opens on 531 and moves', async () => { assert.match(await text('#verdict'), /3 balls/); const a = await page.evaluate(() => window.cascade.time); await page.waitForTimeout(200); assert.ok(await page.evaluate(() => window.cascade.time) > a); await page.click('#play'); assert.equal(await text('#play'), 'Play'); const b = await page.evaluate(() => window.cascade.time); await page.waitForTimeout(150); assert.equal(await page.evaluate(() => window.cascade.time), b); await page.click('#play'); });
    await t.test('bad pattern explains itself and offers fixes', async () => { await page.fill('#pattern', '432'); assert.match(await text('#verdict'), /all land.*These work.*Still showing 531/s); await page.click('#verdict .chip'); assert.equal(await page.inputValue('#pattern'), '333'); for (const q of ['', '(', '<', '0', 'zz', '[']) await page.fill('#pattern', q); await page.waitForTimeout(80); });
    await t.test('clicking two ladder lines swaps landings', async () => { await page.fill('#pattern', '333'); await page.focus('#ladder .throw[data-id="0"][data-copy="0"]'); await page.keyboard.press('Enter'); assert.match(await text('#hint'), /another throw/); await page.locator('#ladder .throw[data-id="1"]').first().dispatchEvent('click'); assert.equal(await page.inputValue('#pattern'), '423'); });
    await t.test('tuner cleans a collision; reset brings it back', async () => { await page.fill('#pattern', '(4x,4x)'); assert.match(await text('#clash'), /collides/); await page.click('#tune'); await page.waitForFunction(() => /Clean/.test(document.querySelector('#clash').textContent)); await page.click('#reset'); assert.match(await text('#clash'), /collides/); await page.fill('#pattern', '3'); await page.locator('#s-beat').fill('0.4'); assert.match(await text('#o-beat'), /0.400/); });
    await t.test('states, find and path', async () => { await page.fill('#pattern', '441'); await page.click('#t-states'); await page.waitForTimeout(60); assert.equal(await page.locator('#graph circle[fill="#c93a1c"]').count(), 3); await page.click('#t-find'); assert.equal(await page.locator('#results .chip').count(), 10); await page.fill('#f-balls', ''); assert.match(await text('#found'), /whole number/); await page.fill('#f-balls', '4'); assert.match(await text('#found'), /there are/); await page.fill('#f-to', '51'); await page.click('#pathForm button'); assert.match(await text('#way'), /join 51/); await page.click('#way .chip'); assert.match(await text('#verdict'), /3 balls/); });
    await t.test('routine', async () => { await page.click('#t-routine'); await page.click('#runRoutine'); const v = await page.inputValue('#pattern'); assert.equal(compile(v).balls, 3); await page.fill('#script', '3 x4\n4 x2'); await page.click('#runRoutine'); assert.match(await text('#routineOut'), /3 balls/); });
    await t.test('film and read; files', async () => {
      await page.fill('#pattern', '531'); await page.click('#t-read'); await page.click('#film'); assert.match(await text('#reading'), /That is the pattern/);
      const [d] = await Promise.all([page.waitForEvent('download'), page.click('#gif')]); const bytes = new Uint8Array(fs.readFileSync(await d.path())); assert.ok(samePattern(readClip(bytes).pattern, '531'));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cascade-')); fs.writeFileSync(path.join(tmp, 'a.gif'), bytes); fs.writeFileSync(path.join(tmp, 'b.csv'), traceText(film(buildMotion(compile('441')), { noise: 0.002 }))); fs.writeFileSync(path.join(tmp, 'c.csv'), 'hello');
      const strong = () => page.waitForFunction(() => !/Reading/.test(document.querySelector('#reading').textContent)); 
      await page.setInputFiles('#file', path.join(tmp, 'a.gif')); await strong(); assert.match(await text('#reading'), /^(531|315|153)/); await page.setInputFiles('#file', path.join(tmp, 'b.csv')); await strong(); assert.match(await text('#reading'), /^441/); await page.setInputFiles('#file', path.join(tmp, 'c.csv')); await strong(); assert.match(await text('#reading'), /Line 1/); fs.rmSync(tmp, { recursive: true });
    });
    await t.test('links, every sample, passing, and a phone', async () => {
      for (const b of await page.locator('#samples .chip').all()) { await b.click(); for (const tab of ['body', 'states']) await page.click(`#t-${tab}`); await page.waitForTimeout(30); }
      await page.goto(`${url}#${encodeURIComponent('<3p3|3p3>')}`); await page.reload(); assert.match(await text('#verdict'), /2 jugglers/); await page.goto(`${url}#432`); await page.reload(); assert.match(await text('#verdict'), /cannot be juggled/);
      await page.setViewportSize({ width: 375, height: 800 }); await page.reload(); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
