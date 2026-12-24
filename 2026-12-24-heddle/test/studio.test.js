import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readWif, writeWif } from '../src/wif.js';
import { fromSpec } from '../src/library.js';
import { drawdown, gridText } from '../src/draft.js';
import { encodePng } from '../src/png.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const page = new URL('../dist/heddle.html', import.meta.url);

test('studio', { skip: !chromium && 'Playwright is not installed' }, async t => {
  execFileSync('node', [new URL('../scripts/build.js', import.meta.url).pathname]);
  assert.ok(existsSync(page));
  const dir = mkdtempSync(join(tmpdir(), 'heddle-'));
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(page.href);
  const text = s => p.textContent(s);
  const state = f => p.evaluate(f);
  const settled = () => p.waitForFunction(() => window.heddleStudio.result && !/Working/.test(document.getElementById('g-verdict').textContent), null, { timeout: 20000 });

  await t.test('opens on a double cloth and says it falls apart', async () => {
    assert.match(await text('#verdict'), /falls apart into 2 cloths/);
  });
  await t.test('set-ups from notation, and mistakes explained', async () => {
    await p.fill('#spec', 'satin 8 3'); await p.click('#spec-form button');
    assert.match(await text('#verdict'), /One cloth/);
    assert.match(await text('#facts'), /8-end warp-faced satin/);
    assert.match(await text('#fit-text'), /5 treadles, sometimes pressing 2 at once\. No loom can do it with fewer/);
    await p.fill('#spec', 'satin 6'); await p.click('#spec-form button');
    assert.match(await text('#message'), /no regular satin on 6/);
    await p.click('#use-fit');
    assert.equal(await state(() => window.heddleStudio.draft.tieup.length), 5);
    assert.match(await text('#facts'), /8-end warp-faced satin/);
  });
  await t.test('editing the draft by mouse and keyboard, and undo', async () => {
    await p.fill('#spec', 'plain'); await p.click('#spec-form button');
    const before = await state(() => JSON.stringify(window.heddleStudio.draft));
    const box = await p.locator('#draft').boundingBox();
    await p.mouse.click(box.x + 5, box.y + 5); // end 1 to the top shaft
    assert.equal(await state(() => window.heddleStudio.draft.threading[0][0]), 1);
    await p.click('#undo');
    assert.equal(await state(() => JSON.stringify(window.heddleStudio.draft)), before);
    await p.focus('#draft'); await p.keyboard.press('['); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Space');
    assert.notEqual(await state(() => JSON.stringify(window.heddleStudio.draft)), before);
    assert.match(await text('#facts'), /fancy/);
    await p.click('#undo');
  });
  await t.test('sizes are checked', async () => {
    await p.fill('#n-ends', '0'); await p.press('#n-ends', 'Enter');
    assert.match(await text('#message'), /1 to 160 ends/);
    assert.equal(await p.inputValue('#n-ends'), '24');
    await p.fill('#n-shafts', '1'); await p.press('#n-shafts', 'Enter');
    assert.match(await text('#verdict'), /Nothing interlaces|lie loose|falls apart/);
    await p.click('#undo');
  });
  await t.test('WIF in and out', async () => {
    const d = fromSpec('waffle 5'); writeFileSync(join(dir, 'w.wif'), writeWif(d));
    await p.setInputFiles('#open-wif', join(dir, 'w.wif'));
    await p.waitForFunction(() => /waffle/.test(window.heddleStudio.draft.title));
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save-wif')]);
    const back = readWif(readFileSync(await dl.path(), 'utf8'));
    assert.equal(gridText(drawdown(back)), gridText(drawdown(d)));
    writeFileSync(join(dir, 'x.wif'), 'nonsense');
    await p.setInputFiles('#open-wif', join(dir, 'x.wif'));
    await p.waitForFunction(() => /not a WIF/.test(document.getElementById('message').textContent));
  });
  await t.test('weaving runs and stops', async () => {
    await p.click('#play'); assert.equal(await text('#play'), 'Stop');
    await p.click('#play'); assert.equal(await text('#play'), 'Weave it');
  });
  await t.test('yarn plan reacts and reports bad input', async () => {
    await p.fill('#p-sett', '90'); assert.match(await text('#plan-out'), /closer than the threads can lie/);
    await p.fill('#p-width', '-3'); assert.match(await text('#plan-out'), /between 1 and 1000/);
    await p.fill('#p-width', '40'); await p.fill('#p-sett', '');
  });
  await t.test('pictures: yes, no with a followable proof, and on to the loom', async () => {
    await p.click('#tab-picture');
    await settled();
    assert.match(await text('#g-verdict'), /^Yes/);
    await p.click('[data-try=stripes]'); await settled();
    assert.match(await text('#g-verdict'), /No loom can weave this/);
    await p.click('#g-cases button'); assert.match(await text('#g-steps'), /cannot be both/);
    await p.click('[data-try=stars]'); await settled();
    await p.click('#g-send');
    assert.ok(await p.isVisible('#loom'));
    assert.match(await text('#verdict'), /One cloth/);
    await p.click('#undo');
    await p.click('#tab-picture');
  });
  await t.test('an image becomes a tied-down cloth', async () => {
    const w = 60, h = 60, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set((x - 30) ** 2 + (y - 30) ** 2 < 500 ? [160, 30, 30, 255] : [240, 235, 220, 255], (y * w + x) * 4);
    writeFileSync(join(dir, 'i.png'), encodePng({ w, h, data }));
    await p.setInputFiles('#g-image', join(dir, 'i.png'));
    await p.waitForFunction(() => window.heddleStudio.pic.length > 30); await settled();
    assert.ok(await state(() => window.heddleStudio.result.longest) <= 5);
  });
  await t.test('no sideways scrolling on a phone', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const k of ['#tab-loom', '#tab-picture']) { await p.click(k); assert.ok(await state(() => document.documentElement.scrollWidth <= innerWidth)); }
  });
  await b.close();
  assert.deepEqual(errors, []);
});
