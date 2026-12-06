// Headless-browser test of the web UI. Skipped (with a message) when Playwright is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from '../serve.js';

let chromium = null;
try { const require = createRequire(import.meta.url); ({ chromium } = require('playwright')); } catch { /* optional */ }
try { if (!chromium) { const require = createRequire('/usr/lib/node_modules/'); ({ chromium } = require('playwright')); } } catch { /* optional */ }
try { if (!chromium && process.env.NODE_PATH) { const require = createRequire(process.env.NODE_PATH + '/x.js'); ({ chromium } = require('playwright')); } } catch { /* optional */ }

test('web UI end-to-end', { skip: chromium ? false : 'playwright not available' }, async () => {
  const srv = createServer(); await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}/web/index.html`;
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.goto(base + '#snake'); await page.waitForSelector('#regs .reg');
    assert.equal(await page.inputValue('#prog'), 'snake');
    assert.match(await page.textContent('#status'), /loaded/);
    // run snake, steer, canvas pixels change
    await page.click('#screen'); await page.waitForTimeout(600);
    assert.equal(await page.textContent('#run'), '⏸ Pause');
    await page.keyboard.press('ArrowDown'); await page.waitForTimeout(600);
    const dir = await page.evaluate(() => { const m = window.__sixfive.machine; return m.mem[0x35]; });
    assert.equal(dir, 4, 'arrow key reached the program ($FF -> DIR=down)');
    const nonBlack = await page.evaluate(() => { const d = document.getElementById('screen').getContext('2d').getImageData(0, 0, 32, 32).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2]) n++; return n; });
    assert.ok(nonBlack > 100, 'border and snake rendered');
    await page.click('#run'); // pause
    // step & disassembly with breakpoint toggling
    await page.click('[data-tab=disasm]');
    const pcBefore = await page.evaluate(() => window.__sixfive.machine.cpu.pc);
    await page.click('#step');
    const pcAfter = await page.evaluate(() => window.__sixfive.machine.cpu.pc);
    assert.notEqual(pcBefore, pcAfter);
    assert.ok(await page.locator('.dline.pc').count() === 1);
    await page.locator('.dline').nth(3).click();
    assert.equal(await page.locator('.dline.bp').count(), 1);
    // breakpoint survives reset
    await page.click('#reset'); assert.equal(await page.evaluate(() => window.__sixfive.dbg.breakpoints.size), 1);
    // memory tab
    await page.click('[data-tab=memory]'); await page.click('[data-page=zp]');
    assert.match(await page.textContent('#mem'), /^0000 /);
    // assembly error display
    await page.click('[data-tab=source]');
    await page.fill('#src', 'LDA #1\nFOO\nSTA #3\nJMP nowhere');
    await page.click('#asm');
    const err = await page.textContent('#errors');
    assert.match(err, /line 2: unknown mnemonic/); assert.match(err, /line 3:/); assert.match(err, /line 4: undefined symbol/);
    assert.match(await page.textContent('#status'), /assembly failed/);
    assert.equal(await page.locator('#gutter .err').count(), 3);
    // empty source assembles to nothing and does not crash; Run on it reports cleanly
    await page.fill('#src', ''); await page.click('#asm');
    assert.match(await page.textContent('#asmmsg'), /0 bytes/);
    // good source runs; BRK stops
    await page.fill('#src', '.org $0600\nstart: LDA #7\n STA $0200\n BRK'); await page.click('#asm'); await page.click('#run'); await page.waitForTimeout(300);
    assert.match(await page.textContent('#status'), /BRK reached/);
    assert.equal(await page.evaluate(() => window.__sixfive.machine.mem[0x200]), 7);
    // speed pragma
    await page.selectOption('#prog', 'life'); await page.waitForTimeout(400);
    assert.equal(await page.inputValue('#speed'), '5');
    // life actually changes the display over time
    await page.click('#run'); await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => window.__sixfive.machine.mem.slice(0x200, 0x600).some((v) => v === 1)), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); srv.close(); }
});
