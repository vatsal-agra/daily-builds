// Drives the studio in a real browser. Needs Playwright; run: node test/studio.test.cjs
const { chromium } = require('playwright'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonewood-')), page0 = 'file://' + path.join(__dirname, '..', 'tonewood.html'); let n = 0, bad = 0; const ok = (c, what) => { n++; if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}`); };
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), E = [], open = async (o) => { const p = await b.newPage(o || { viewport: { width: 1440, height: 900 } }); p.on('pageerror', (e) => E.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') E.push(m.text()); }); await p.goto(page0); await p.waitForFunction(() => window.studio && studio.inst); return p; };
  const text = (p, s) => p.textContent(s), settle = (p) => p.waitForFunction(() => studio.settled, null, { timeout: 90000 });
  // four pages side by side, to keep this short
  const look = async () => {
    const p = await open(); ok(await p.evaluate(() => studio.settled && studio.inst.bars.length === 37 && studio.inst.bars.every((q) => q.ok)), 'opens at once with 37 bars in tune');
    const at = await p.evaluate(() => { const r = document.getElementById('top').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.66]; }); const s0 = await p.evaluate(() => studio.sel); await p.mouse.click(...at); ok(await p.evaluate(() => studio.sel) !== s0, 'clicking a bar chooses it');
    await p.keyboard.press('a'); ok(await text(p, '#barName') === 'C4', 'key A strikes C4'); await p.focus('#top'); await p.keyboard.press('ArrowRight'); ok(await text(p, '#barName') === 'C#4', 'arrow keys move along the bars');
    const f0 = await text(p, '#partials'), h = await p.evaluate(() => { const r = document.getElementById('side').getBoundingClientRect(), q = studio.handles()[0]; return [r.x + q.x, r.y + q.y]; }); await p.mouse.move(...h); await p.mouse.down(); await p.mouse.move(h[0], h[1] - 9, { steps: 4 }); await p.mouse.up();
    const f1 = await text(p, '#partials'); ok(f0 !== f1 && /−\d+ cents/.test(f1), 'thinning the middle lowers the note'); await p.click('#save'); ok(/put back in tune/.test(await text(p, '#state')), 'hand-carved bars are not exported by accident');
    await p.click('#saw'); ok(/changed by hand/.test(await text(p, '#advice')), 'nor sawn'); await p.click('#retune'); await p.waitForFunction(() => document.getElementById('retune').hidden, null, { timeout: 30000 }); ok(!/cents/.test(await text(p, '#partials')), 'put back in tune');
    await p.click('#tune'); await p.waitForFunction(() => document.getElementById('tune').textContent === 'Stop'); await p.click('#tune'); await p.waitForFunction(() => document.getElementById('tune').textContent === 'Play a tune'); ok(true, 'a tune plays and stops');
    const [d] = await Promise.all([p.waitForEvent('download'), p.click('#save')]), z = path.join(dir, 'a.zip'); await d.saveAs(z); const u = fs.readFileSync(z); ok(u.readUInt32LE(0) === 0x04034b50 && u.includes('templates.pdf') && u.includes('stl/Cs4.stl') && u.readUInt16LE(u.length - 12) === 43, 'ZIP holds all 43 files');
  };
  const practise = async () => {
    const p = await open(); await p.click('#saw'); let k = 0; for (; k < 15; k++) { await p.waitForFunction((q) => document.querySelectorAll('#advice .log').length === q + 1 || document.querySelector('#advice .bad'), k, { timeout: 30000 }); if (await p.locator('#advice .good').count()) break; if (!k) { ok(await p.evaluate(() => studio.advice.spots.length > 0), 'a fresh bar gets sanding advice'); ok(/^\D*\+/.test(await text(p, '#advice .log')), 'and is high'); } await p.click('#sand'); } ok(await p.locator('#advice .good').count() === 1, `practice bar in tune after ${k} sandings`);
  };
  const real = async () => {
    const R = '../src/', { tapRecording } = await import(R + 'sound.js'), { writeWav } = await import(R + 'tap.js'), { plankModes, dice } = await import(R + 'tune.js'), { material } = await import(R + 'materials.js'), d = dice(4), p = await open({ viewport: { width: 1000, height: 800 } });
    const rec = (f, name) => { const w = path.join(dir, name); fs.writeFileSync(w, writeWav(tapRecording(f.map((x, i) => ({ f: x, amp: 1 / (i + 1), ring: 50 / x })), { random: d.u }))); return w; }, t = await p.evaluate(() => studio.inst.bars[0].targets);
    await p.click('#tabReal'); await p.setInputFiles('#fileBar', rec(t.map((x) => x * 1.02), 'high.wav')); await p.waitForSelector('#advice li'); ok(/\+34 cents/.test(await text(p, '#partials')), 'a recording 34 cents high is read as such');
    await p.setInputFiles('#fileBar', rec(t, 'true.wav')); await p.waitForSelector('#advice .good'); ok(true, 'a true bar is called in tune'); fs.writeFileSync(path.join(dir, 'x.wav'), 'nonsense'); await p.setInputFiles('#fileBar', path.join(dir, 'x.wav')); await p.waitForSelector('#advice .bad'); ok(/not a recording/.test(await text(p, '#advice')), 'a broken file is refused');
    await p.click('#micBar'); await p.waitForSelector('#advice .bad, #advice li', { timeout: 15000 }); ok(await p.isEnabled('#micBar'), 'the microphone is heard and released');
    await p.selectOption('#to', '64'); await p.waitForTimeout(500); await settle(p); const L0 = await p.evaluate(() => studio.inst.bars[0].L), mat = material('rosewood', { E: 18e9, rho: 950 }), w = rec(plankModes({ L: 0.45, b: 0.06, h: 0.022 }, mat).bend, 'plank.wav');
    await p.click('#tabPlank'); await p.setInputFiles('#filePlank', w); await p.waitForSelector('#advice .bad'); ok(/fill in/i.test(await text(p, '#advice')), 'the plank needs its size'); for (const [i, v] of [['#pL', 450], ['#pB', 60], ['#pH', 22], ['#pM', Math.round(950 * 0.45 * 0.06 * 0.022 * 1000)]]) await p.fill(i, String(v));
    await p.setInputFiles('#filePlank', w); await p.waitForSelector('#advice .good', { timeout: 60000 }); ok(/18\.0 GPa/.test(await text(p, '#advice')) && await p.evaluate(() => studio.inst.bars[0].L) !== L0, 'the plank is measured and its bar redesigned');
  };
  const phone = async () => {
    const p = await open({ viewport: { width: 390, height: 844 } }); ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390), 'fits a phone'); await p.selectOption('#to', '55'); await p.selectOption('#from', '60'); await p.waitForTimeout(500); ok(/below/.test(await text(p, '#state')), 'a range that runs backwards is explained');
    await p.selectOption('#to', '64'); await p.selectOption('#material', 'aluminium'); await p.waitForTimeout(500); await settle(p); ok(await p.evaluate(() => studio.inst.settings.material === 'aluminium' && studio.inst.bars.every((q) => q.ok)), 'switches to aluminium, in tune'); await p.fill('#wide', '9999'); await p.waitForTimeout(500); ok(/width must be/.test(await text(p, '#state')) && await p.isDisabled('#save'), 'an absurd width is refused');
  };
  await Promise.all([look(), practise(), real(), phone()]); ok(!E.length, `no errors in the console ${E.join('; ')}`);
  await b.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(bad ? `${bad} of ${n} FAILED` : `${n} studio checks passed`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
