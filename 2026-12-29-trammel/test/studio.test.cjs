// Drives the built studio in a real browser. Run: node test/studio.test.cjs
const { chromium } = require('playwright'), path = require('path'), fs = require('fs'), assert = require('assert/strict');
(async () => {
  const { parseMech } = await import('../src/mech.js'), { plan, cutSvg } = await import('../src/build.js');
  const url = 'file://' + path.resolve(__dirname, '../trammel.html'), b = await chromium.launch(), errors = []; let n = 0;
  const open = async (o) => { const p = await b.newPage(o); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); await p.goto(url); return p; };
  const check = async (name, f) => { try { await f(); n++; console.log('ok  ', name); } catch (e) { process.exitCode = 1; console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join('\n     ')); } };
  const p = await open({ viewport: { width: 1280, height: 800 } }), hint = () => p.textContent('#hint'), S = (f) => p.evaluate(f);
  const stroke = async (pts) => { await p.mouse.move(...pts[0]); await p.mouse.down(); for (const q of pts) await p.mouse.move(...q); await p.mouse.up(); };
  const loop = (from, to) => Array.from({ length: 70 }, (_, i) => { const t = from + (to - from) * i / 69; return [450 + 170 * Math.cos(t), 400 - 80 * Math.sin(t)]; });
  const down = async (sel) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); return fs.readFileSync(await d.path(), 'utf8'); };
  const find = async () => { await p.click('#find'); await p.waitForFunction(() => document.getElementById('progress').hidden, null, { timeout: 60000 }); };

  await check('starts with a moving machine', async () => { const a = await S('studio.turn'); await p.waitForTimeout(300); assert.notEqual(await S('studio.turn'), a); });
  await check('loops drawn with a gap or an overshoot count as closed', async () => { for (const [u, v] of [[0.15, 6.2], [0, 6.6]]) { await p.click('#clear'); await stroke(loop(u, v)); assert.equal(await S('studio.closed'), true); } });
  await check('an open stroke stays open; a dot is refused', async () => { await p.click('#clear'); await stroke(loop(0.2, 2.9)); assert.equal(await S('studio.closed'), false); await stroke([[300, 300], [304, 302]]); assert.match(await hint(), /too short/); });
  await check('drawn loop to machines in the background', async () => { await p.click('#clear'); await stroke(loop(0, 6.28)); await p.selectOption('#effort', 'quick'); await find(); const e = await S('studio.designs.map((d) => d.rms)'); assert.ok(e.length >= 3 && e[0] < 0.005, String(e)); });
  await check('every result can be chosen', async () => { const r = await p.$$('#results button'); assert.ok(r.length); for (let i = 0; i < r.length; i++) { await p.click(`#results button:nth-child(${i + 1})`); assert.equal(await S('studio.pick'), i); assert.equal(await S('studio.an.ok'), true); } });
  await check('search can be stopped', async () => { await p.selectOption('#effort', 'thorough'); await p.click('#find'); await p.waitForTimeout(200); await p.click('#stop'); assert.equal(await S('studio.worker'), null); assert.ok(await p.isVisible('#find')); });
  await check('bad numbers are explained', async () => { await p.fill('#minang', '99'); await p.click('#find'); assert.match(await hint(), /0 to 75/); await p.fill('#minang', '25'); await p.fill('#size', ''); await p.click('#find'); assert.match(await hint(), /10 to 2000/); await p.fill('#size', '100'); });
  await check('files: good, wrong and empty', async () => { await p.setInputFiles('#file', { name: 'c.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg><path id="q" d="M0 0A5 3 0 1 1 0 .1z"/></svg>') }); assert.match(await hint(), /100 mm/); for (const t of ['', '<svg/>', 'hello']) { await p.setInputFiles('#file', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from(t) }); assert.match(await hint(), /^x.txt: /); } });
  await check('cleared mat: every tab copes with having no machine', async () => { await p.click('#clear'); for (const k of ['machine', 'shop', 'walk', 'curve']) { await p.click(`#tab-${k}`); await p.waitForTimeout(40); } });
  await check('workshop file is exactly the engine\'s', async () => { await p.click('#tab-machine'); await p.selectOption('#classic', 'jansen'); const text = await p.inputValue('#text'); await p.click('#tab-shop'); assert.equal(await down('#svg'), cutSvg(plan(parseMech(text)))); assert.match(await down('#dxf'), /AC1009/); assert.match(await down('#md'), /Assembly/); });
  await check('workshop limits are explained', async () => { await p.fill('#thickness', '1'); await p.dispatchEvent('#thickness', 'change'); assert.match(await p.textContent('#shopstate'), /nut/); assert.ok(await p.isDisabled('#svg')); await p.fill('#thickness', '3'); await p.dispatchEvent('#thickness', 'change'); assert.match(await p.textContent('#shopstate'), /Stacks/); });
  await check('text: errors name the line, jams are reported, small ones enlarge', async () => {
    await p.click('#tab-machine'); await p.fill('#text', 'ground O 0 0\nbogus'); await p.click('#apply'); assert.match(await p.textContent('#texterr'), /line 2/);
    await p.fill('#text', 'ground O 0 0\nground C 100 0\ncrank A on O 50\njoint B on A 40 and C 60 left'); await p.click('#apply'); assert.match(await p.textContent('#mstate'), /Jams/); await p.click('#tab-shop'); assert.match(await p.textContent('#shopstate'), /jams/);
    await p.click('#tab-machine'); await p.fill('#text', 'ground O 0 0\nground C 8 0\ncrank A on O 4\njoint B on A 10 and C 10 left\npoint P on A B 20 0'); await p.click('#apply'); await p.click('#tab-shop'); assert.match(await p.textContent('#shopstate'), /cramped/); await p.click('#rescale'); assert.match(await p.textContent('#shopstate'), /Stacks/);
  });
  await check('dragging a pivot reshapes, undo restores', async () => {
    await p.click('#tab-machine'); await p.selectOption('#classic', 'hoeken'); await p.waitForTimeout(100); const before = await p.inputValue('#text');
    const at = await S('(() => { const s = studio, n = s.mech.nodes[1]; return [s.w / 2 + (n.x - s.view.x) * s.view.k, s.h / 2 - (n.y - s.view.y) * s.view.k]; })()');
    await p.mouse.move(...at); await p.mouse.down(); await p.mouse.move(at[0] + 15, at[1] + 20, { steps: 4 }); await p.mouse.up(); assert.notEqual(await p.inputValue('#text'), before); assert.match(await hint(), /turns/); await p.click('#undo'); assert.equal(await p.inputValue('#text'), before);
  });
  await check('cognate swaps the machine and keeps the curve', async () => { const box = () => S('JSON.stringify(Object.values(Trammel.bbox(studio.an.curves[0])).map((v) => Math.round(v * 10)))'), c = await box(); await p.click('#cognate'); assert.equal(await box(), c); assert.match(await p.textContent('#mname'), /cognate/); });
  await check('moving picture saves', async () => { assert.match(await down('#savepic'), /<animate /); });
  await check('walker: Jansen walks, one pair falls, a rocker is refused', async () => { await p.click('#tab-walk'); await p.click('#usejansen'); assert.match(await p.textContent('#gait'), /138\.\d mm/); await p.fill('#pairs', '1'); assert.match(await p.textContent('#gaitmsg'), /falls over/); await p.waitForTimeout(100); await p.click('#tab-machine'); await p.selectOption('#classic', 'watt'); await p.click('#tab-walk'); assert.match(await p.textContent('#gaitmsg'), /all the way round/); });
  await check('tabs work from the keyboard', async () => { await p.focus('#tab-curve'); await p.keyboard.press('ArrowRight'); assert.equal(await p.getAttribute('#tab-machine', 'aria-selected'), 'true'); });
  await check('narrow screens do not scroll sideways', async () => { const q = await open({ viewport: { width: 360, height: 740 } }); for (const k of ['machine', 'shop', 'walk', 'curve']) { await q.click(`#tab-${k}`); assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), k); } });
  await check('no errors in the console', async () => assert.deepEqual(errors, []));
  console.log(`${n} studio checks passed`); await b.close();
})();
