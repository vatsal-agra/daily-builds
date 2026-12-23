// Drives the built page in headless Chromium. Skipped if Playwright is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped below */ }
const root = new URL('..', import.meta.url).pathname;

test('web app walkthrough', { skip: !chromium && 'Playwright not installed' }, async (t) => {
  execFileSync(process.execPath, [`${root}scripts/build.js`]);
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1200, height: 850 } });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const url = `file://${root}dist/belfry.html`;
  await p.goto(url);
  const pick = async (name) => { await p.fill('#method', name); await p.keyboard.press('Enter'); };
  const text = (s) => p.textContent(s);

  await pick('grandsire triples'); await p.click('#ask-extent'); await p.waitForSelector('#extent ol');
  assert.match(await text('#extent'), /No\. Here is the proof/);
  await pick('bristol maximus'); await p.click('#ask-extent'); await p.waitForSelector('#extent .bad');
  assert.match(await text('#extent'), /too many to check/);
  await pick('no such method'); assert.match(await text('#method-msg'), /no method called/);
  await pick('<img src=x onerror=alert(1)>'); assert.equal(await p.locator('header img').count(), 0);

  await pick('cambridge surprise minor');
  await p.click('#tab-compose');
  const calls = async (c) => { await p.fill('#touch', c); await p.waitForTimeout(350); return text('#verdict'); };
  assert.match(await calls('3(WHW)'), /True: 720 rows/);
  assert.match(await calls('2(WHW) 3p'), /False: \d+ rows/);
  assert.match(await calls('b'), /Not round yet/); await p.click('#verdict button'); assert.match(await p.inputValue('#touch'), /^\d+\(b\)$/);
  assert.match(await calls('3('), /Cannot ring that/); assert.match(await calls(''), /Type some calls/);
  await p.click('#composer [type=submit]'); await p.waitForFunction(() => /^All/.test(document.getElementById('c-status').textContent));
  await p.click('#c-results button'); assert.match(await text('#verdict'), /True: 720/);

  await p.click('#tab-ring'); await p.selectOption('#r-bell', { value: '5' });
  await p.$eval('#r-speed', (e) => { e.value = 1; e.dispatchEvent(new Event('input')); });
  await p.click('#r-go');
  // A steady ringer: press the space bar at each moment the bell is due.
  await p.evaluate(() => new Promise((done) => {
    const { ring } = globalThis.belfry; let i = 0;
    const tick = () => {
      const e = ring.judge.expected[i];
      if (i >= 6) { done(); return; }
      if (ring.ctx.currentTime - (ring.ctx.outputLatency || 0) >= e.time) { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' })); i += 1; }
      setTimeout(tick, 2);
    };
    tick();
  }));
  const s = await p.evaluate(() => { const r = globalThis.belfry.ring; return r.judge.summary(r.ctx.currentTime); });
  assert.equal(s.hit, 6); assert.equal(s.extra, 0); assert.ok(s.score > 60, `score ${s.score}`);
  await p.click('#r-go'); assert.equal(await text('#r-go'), 'Look to!');

  await p.click('#tab-find'); await p.click('#finder [type=submit]'); await p.waitForSelector('#f-results table');
  assert.match(await text('#f-status'), /^147 methods, and that is every one/);
  await p.click('#f-results button'); assert.ok(await p.isVisible('#view-method'));

  // A shared link restores everything; a phone never scrolls sideways.
  const phone = await b.newPage({ viewport: { width: 360, height: 740 } }); phone.on('pageerror', (e) => errors.push(e.message));
  for (const v of ['method', 'compose', 'ring', 'find']) {
    await phone.goto('about:blank'); await phone.goto(`${url}#m=Plain+Bob+Major&t=3H&v=${v}`);
    assert.ok(await phone.isVisible(`#view-${v}`)); assert.equal(await phone.inputValue('#touch'), '3H');
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, v);
  }
  assert.deepEqual(errors, []);
});
