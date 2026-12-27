// Drives the built page in a real browser. Needs Playwright: node test/studio.mjs [folder for screenshots]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const page0 = 'file://' + new URL('../dist/meniscus.html', import.meta.url).pathname, shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let bad = 0, count = 0;
const ok = (c, what) => { count++; if (!c) bad++; console.log((c ? 'ok    ' : 'FAIL  ') + what); };
const b = await chromium.launch();
const open = async (o = {}) => {
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, ...o });
  p.on('pageerror', e => ok(false, 'page error: ' + e.message));
  p.on('request', r => /^https?:/.test(r.url()) && ok(false, 'the page went online: ' + r.url()));
  await p.goto(page0); await p.waitForSelector('#mtf svg');
  p.fact = async k => parseFloat((await p.locator('#facts div', { hasText: k }).locator('dd').innerText()).replace('−', '-').replace('f/', ''));
  p.quiet = () => p.waitForFunction(() => !running && last && last.text === lens);
  p.shot = async n => shots && p.screenshot({ path: `${shots}/${n}.png` });
  return p;
};
const parts = {
  async editing() {
    const p = await open();
    ok(await p.fact('Focal length') === 50 && await p.fact('Average blur') === 12.2, 'the first lens shows its focal length and blur');
    const cli = execSync('target/release/meniscus analyse designs/cooke.lens', { cwd: new URL('..', import.meta.url).pathname }).toString();
    ok(cli.includes('Overall rms spot 12.20'), 'and the command line says the same');
    await p.shot('image');
    await p.fill('[data-i="0"][data-k="r"] >> nth=0', '25'); await p.keyboard.press('Tab'); await p.quiet();
    ok(Math.abs(await p.fact('Focal length') - 50) > 1, 'typing a radius changes the lens');
    await p.click('#undo'); await p.quiet();
    ok(await p.fact('Focal length') === 50, 'undo brings it back');
    const h = await p.locator('.hit').nth(0).boundingBox(), f = await p.evaluate(() => { const q = document.querySelector('.hit'), m = q.getScreenCTM(), a = q.getPointAtLength(12); return [a.x * m.a + m.e, a.y * m.d + m.f]; });
    await p.mouse.move(...f); await p.mouse.down(); await p.mouse.move(f[0] + 4, f[1], { steps: 4 }); await p.quiet(); await p.mouse.up(); await p.quiet();
    ok(h && await p.evaluate(() => parseFloat(rows()[0].r)) < 21, 'dragging the front surface inwards bends it more');
    await p.click('#undo'); await p.quiet();
    ok(await p.evaluate(() => parseFloat(rows()[0].r)) === 22.01359, 'one undo reverts the whole drag');
    await p.fill('[data-i="2"][data-k="glass"] >> nth=0', 'F99'); await p.keyboard.press('Tab');
    await p.waitForSelector('#error:not([hidden])');
    ok((await p.innerText('#error')).includes('unknown glass'), 'a wrong glass is explained');
    await p.click('#undo'); await p.quiet();
    ok(await p.locator('#error').isHidden(), 'and the message goes away');
    await p.click('#opt'); ok((await p.innerText('#result')).includes('Nothing is marked'), 'optimising with nothing marked says so');
    const opt = async () => { await p.quiet(); await p.click('#opt'); await p.waitForFunction(() => /→/.test(document.querySelector('#result').textContent)); await p.quiet(); };
    await p.click('button.free[data-i="1"][data-k="r"]'); await opt();
    ok((await p.innerText('#result')).includes('several marked'), 'one marked radius cannot move with the focal length held, and it says so');
    await p.click('button.free[data-i="4"][data-k="r"]'); await p.click('button.free[data-i="5"][data-k="t"]'); await opt();
    ok(await p.fact('Average blur') < 12.2 && await p.evaluate(() => rows()[0].r) === '22.01359', 'three marked values are optimised, the rest stay');
    await p.click('#optall'); await p.waitForFunction(() => /Glass:/.test(document.querySelector('#result').textContent)); await p.quiet();
    ok(await p.fact('Average blur') < 11 && Math.abs(await p.fact('Focal length') - 50) < 0.011, 'optimising everything does better at the same focal length');
    await p.selectOption('#design', 'Double Gauss'); await p.quiet(); const was = await p.fact('Average blur');
    await p.click('#refocus'); await p.quiet(); ok(await p.fact('Average blur') < was, 'refocus sharpens the double Gauss');
    await p.click('summary'); await p.fill('#text', 'aperture 5\nstop inf 3 N-BK7\ns inf 10'); await p.click('#apply');
    await p.waitForSelector('#error:not([hidden])'); ok((await p.innerText('#error')).includes('no focal length'), 'a flat plate is refused with a reason');
    await p.fill('#text', ''); await p.click('#apply'); await p.waitForFunction(() => /No surfaces/.test(document.querySelector('#error').textContent)); ok(true, 'an empty file is explained');
    for (const d of await p.locator('#design option:not([hidden])').allInnerTexts()) {
      await p.selectOption('#design', d); await p.quiet(); await p.click('[data-tab=blame]'); await p.click('[data-tab=image]');
      ok(await p.locator('#error').isHidden() && !(await p.locator('main').innerText()).match(/NaN|undefined|Infinity/), `"${d}" opens cleanly`);
    }
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save')]); ok(dl.suggestedFilename().endsWith('.lens'), 'the lens can be saved');
    await p.close();
  },
  async panels() {
    const p = await open();
    await p.click('[data-tab=blame]'); ok(await p.locator('#seidel tr').count() === 8 && await p.locator('#fans svg.plot').count() === 3, 'aberration table and ray plots'); await p.shot('aberrations');
    await p.hover('#fans svg.plot >> nth=2'); ok(await p.locator('#tip').isVisible(), 'plots answer the pointer');
    await p.click('[data-tab=picture]'); const t = Date.now();
    const done = () => p.waitForFunction(() => !document.querySelector('#canvas').classList.contains('busy') && !/Tracing/.test(document.querySelector('#picnote').textContent), null, { timeout: 60000 });
    const grab = () => p.evaluate(() => { const d = canvas.getContext('2d').getImageData(0, 0, 720, 480).data; let s = 0, e = 0; for (let i = 0; i < d.length - 4; i += 4) { s += d[i]; e += Math.abs(d[i + 1] - d[i + 5]); } return [s / 345600, e / 345600]; });
    await done(); console.log(`      picture took ${Date.now() - t} ms`);
    const whole = await grab(); ok(whole[0] > 100, 'the test card appears through the lens');
    await p.selectOption('#where', '0.8'); await done(); const near = await grab(); await p.shot('picture');
    await p.check('#plain'); await done(); const plain = await grab();
    ok(near[1] < whole[1] && whole[1] < plain[1], 'detail falls from original to whole picture to a close look');
    await p.uncheck('#plain');
    writeFileSync('/tmp/not-a-picture.png', 'no'); await p.setInputFiles('#file', '/tmp/not-a-picture.png');
    await p.waitForFunction(() => /could not be read/.test(document.querySelector('#picnote').textContent)); ok(true, 'a file that is not a picture is refused');
    await p.click('[data-tab=shop]'); await p.waitForSelector('#histogram path'); const lens9 = () => p.innerText('#histogram .note');
    const a = await lens9(); await p.selectOption('#grade', 'commercial'); await p.waitForFunction(x => document.querySelector('#histogram .note').innerText !== x, a);
    const n = s => parseFloat(s.match(/than ([\d.]+)/)[1]); ok(n(await lens9()) > n(a), 'a rougher workshop makes worse lenses'); await p.shot('workshop');
    await p.selectOption('#design', 'Hyperbolic singlet'); await p.quiet(); await p.click('[data-tab=picture]'); await done(); ok((await p.innerText('#picnote')).includes('No picture'), 'an axis-only lens explains why it has no picture');
    await p.close();
  },
  async inventing() {
    const p = await open(); await p.click('[data-tab=invent]');
    await p.fill('[name=f]', '0.3'); await p.click('#go'); await p.waitForFunction(() => /between 1 and 64/.test(document.querySelector('#found').textContent)); ok(true, 'an impossible f-number is refused');
    await p.fill('[name=f]', '5'); await p.fill('[name=starts]', '5000'); await p.click('#go'); await p.waitForFunction(() => parseFloat(document.querySelector('#progress i').style.width) > 0); await p.click('#stop');
    ok(await p.locator('#go').isEnabled(), 'a search can be stopped');
    await p.fill('[name=starts]', '500'); const t = Date.now(); await p.click('#go'); await p.waitForSelector('#found button', { timeout: 90000 }); console.log(`      search took ${Date.now() - t} ms`); await p.quiet();
    ok((await p.innerText('#found li >> nth=0')).includes('Cooke triplet'), 'the search finds a Cooke triplet');
    ok(await p.fact('Average blur') < 8 && await p.fact('Focal length') === 50, 'and loads it'); await p.shot('invent');
    await p.click('#found button >> nth=1'); await p.quiet(); ok(await p.locator('#found button >> nth=1').getAttribute('aria-pressed') === 'true', 'other results can be opened');
    await p.close();
  },
  async small() {
    const p = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
    for (const t of ['image', 'blame', 'picture', 'shop']) { await p.click(`[data-tab=${t}]`); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on a phone: ${t}`); }
    if (shots) { await p.click('[data-tab=image]'); await p.screenshot({ path: `${shots}/phone.png`, fullPage: true }); }
    await p.close();
    const d = await open({ colorScheme: 'dark' }); await d.click('[data-tab=blame]'); await d.shot('dark'); await d.close();
  },
};
await Promise.all(Object.values(parts).map(f => f().catch(e => ok(false, e.message.split('\n').slice(0, 3).join(' ')))));
await b.close();
console.log(bad ? `${bad} of ${count} checks failed` : `all ${count} studio checks passed`);
process.exit(bad ? 1 : 0);
