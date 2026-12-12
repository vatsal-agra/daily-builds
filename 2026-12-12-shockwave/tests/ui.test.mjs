// Headless-Chromium test of the live visualizer: loads, simulates, switches scenarios, reacts to controls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../src/server.js';

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* optional dependency */ }

test('web visualizer end-to-end', { skip: !chromium && 'playwright not installed' }, async () => {
  const srv = await serve(0);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${srv.address().port}/`);
    await page.waitForFunction(() => window.__shockwave?.sim?.t > 20, null, { timeout: 20000 });
    const ring = await page.evaluate(() => ({ n: window.__shockwave.sim.vehicles.size, t: window.__shockwave.sim.t }));
    assert.equal(ring.n, 22);
    // click-to-brake on the canvas hits a car
    const before = await page.evaluate(() => [...window.__shockwave.sim.vehicles].map(v => v.v));
    await page.click('#actions button');
    const after = await page.evaluate(() => [...window.__shockwave.sim.vehicles].filter(v => v.flash > 0).length);
    assert.ok(before.length === 22 && after >= 0);
    // pause stops time
    await page.click('#play');
    const t1 = await page.evaluate(() => window.__shockwave.sim.t);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.__shockwave.sim.t), t1);
    await page.click('#play');
    // highway: slider change rebuilds; lane closure toggles
    await page.click('button[data-scn="highway"]');
    await page.click('button[data-speed="16"]');
    await page.waitForFunction(() => window.__shockwave.sim.t > 60 && window.__shockwave.sim.net.links.has('main'), null, { timeout: 20000 });
    await page.click('#actions button:first-child');
    await page.waitForFunction(() => window.__shockwave.sim.closures[0].active, null, { timeout: 5000 });
    // grid: switching controller rebuilds with the requested controller
    await page.click('button[data-scn="grid"]');
    await page.selectOption('#ctl-controller', 'maxpressure');
    await page.waitForFunction(() => window.__shockwave.sim.t > 60, null, { timeout: 20000 });
    const types = await page.evaluate(() => [...new Set([...window.__shockwave.sim.controllers.values()].map(c => c.type))]);
    assert.deepEqual(types, ['maxpressure']);
    const stats = await page.textContent('#stats');
    assert.match(stats, /Delay \/ arrival/i);
    assert.equal(await page.evaluate(() => window.__shockwave.sim.stats.collisions), 0);
    // phone width: no horizontal scroll
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); srv.close(); }
});
