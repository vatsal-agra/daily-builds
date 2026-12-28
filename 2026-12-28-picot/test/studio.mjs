// Drives the built studio in a real browser. Needs Playwright; not part of `npm test`.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), shots = process.argv[2];
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = []; let n = 0, failed = 0;
const ok = (c, what) => { n++; if (!c) failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}`); };
const open = async o => { const p = await (await browser.newContext(o)).newPage(); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); await p.goto(pathToFileURL(path.join(root, 'studio.html')).href); return p; };
const status = p => p.textContent('#status'), ready = p => p.waitForFunction(() => /^\d+ stitches/.test(document.getElementById('status').textContent), null, { timeout: 40000 });
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(150); await p.screenshot({ path: path.join(shots, name + '.png') }); } };
const ink = p => p.evaluate(() => { const v = window.picot.view; v.render(); const g = v.gl, w = g.drawingBufferWidth, h = g.drawingBufferHeight, d = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, d); let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 250) c++; return c / (w * h); });

const p = await open({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: 'light' });
await ready(p); await shot(p, 'studio');
ok(await p.locator('.piece').count() === 9, 'bear: eight pieces and the assembly notes are listed');
ok(await ink(p) > 0.08, 'the toy is drawn');
await p.hover('.round >> nth=8'); ok(await p.evaluate(() => window.picot.view.hot?.from >= 1), 'hovering a round lights it up in the model');
const box = await p.locator('#view').boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
ok(/R\d+, stitch \d+/.test(await p.textContent('#tip')), 'pointing at a stitch names it');
await p.click('[data-m=shape]'); ok(await ink(p) > 0.05, 'the shape asked for is drawn'); await p.click('[data-m=off]'); await shot(p, 'off'); await p.click('[data-m=yarn]');
await p.click('.piece > button >> nth=1'); ok(await p.isVisible('#whole'), 'one piece can be shown alone'); await p.click('#whole');
// slider on a number
const before = await p.evaluate(() => window.picot.scene.text);
await p.evaluate(() => { const t = document.getElementById('toy'); t.focus(); t.selectionStart = t.selectionEnd = t.value.indexOf('ball 32') + 6; t.dispatchEvent(new Event('click')); });
await p.locator('#nudge input').fill('26'); await p.waitForFunction(b => window.picot.scene.text !== b, before); await ready(p);
ok(/ball 26 28 38/.test(await p.inputValue('#toy')), 'the slider edits the number and the pattern follows');
// follow along
await p.click('#start'); for (let i = 0; i < 9; i++) await p.click('#next'); await shot(p, 'along');
ok(/round 10 of/.test(await p.textContent('#where')), 'crochet along steps through rounds');
await p.reload(); await ready(p); await p.click('#start'); ok(/round 10 of/.test(await p.textContent('#where')), 'and remembers the place'); await p.click('#stop');
// errors do not wipe the work
await p.fill('#toy', 'part x'); await p.waitForFunction(() => document.getElementById('status').classList.contains('err')); ok(/line 1/i.test(await status(p)) && await p.locator('.piece').count() === 9, 'a mistake is explained and the last good toy stays');
// fast edits: only the last one counts
for (const n of ['Whale', 'Snail', 'Mushroom']) await p.click(`#gallery button:text-is("${n}")`);
await ready(p); ok(await p.textContent('#title') === 'Mushroom', 'quick switching settles on the last choice'); await shot(p, 'mushroom');
// a model with limbs
await p.setInputFiles('#file', path.join(root, 'examples', 'creature.obj')); await p.waitForFunction(() => document.getElementById('title').textContent === 'creature', null, { timeout: 30000 }); await ready(p); ok(await p.locator('.piece').count() >= 5, 'a forked model becomes several pieces'); await shot(p, 'creature');
// checking
await p.click('#tab-check'); await p.waitForSelector('.problem'); ok(/Line 11\./.test(await p.textContent('#problems')), 'the typo in the sample is found'); await shot(p, 'check');
await p.click('.problem button'); await p.waitForFunction(() => /Every round adds up/.test(document.getElementById('problems').textContent)); ok(/\) x 6 \(24\)/.test(await p.inputValue('#written')), 'one click fixes it');
ok(await p.evaluate(() => window.picot.scene.pieces.length === 2), 'and both pieces are drawn'); await shot(p, 'checked');
await p.fill('#written', ''); await p.waitForFunction(() => /no rounds found/.test(document.getElementById('problems').textContent)); ok(true, 'an empty pattern gets a hint');
const m = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: 'dark' });
await ready(m); ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: nothing spills sideways'); await shot(m, 'phone');
ok(!errors.length, 'no page errors ' + errors.join('; ')); await browser.close();
console.log(`${n - failed}/${n} studio checks passed`); process.exit(failed ? 1 : 0);
