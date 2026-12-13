// Headless-browser test of the web studio. Usage: node tests/ui.js URL [screenshot-dir]
const { chromium } = require('playwright');
(async () => {
  const [url, shots] = [process.argv[2], process.argv[3]];
  const browser = await chromium.launch();
  let failures = 0;
  const fail = m => { console.log('FAIL', m); failures++; };
  for (const [scheme, vp] of [['light', { width: 1400, height: 1000 }], ['dark', { width: 1400, height: 1000 }], ['light', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport: vp, colorScheme: scheme });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('example').options.length > 1);
    for (const ex of ['blinky', 'mcu']) {
      await page.selectOption('#example', { label: ex });
      await page.click('#go');
      await page.waitForFunction(() => /Routed|error|failed/i.test(document.getElementById('status').textContent), null, { timeout: 60000 });
      const status = (await page.textContent('#status')).trim();
      if (!/✓ Routed (\d+)\/\1 nets/.test(status) || !/DRC: clean/.test(status)) fail(`${scheme}/${vp.width} ${ex}: ${status}`);
    }
    const chartPts = await page.$$eval('#chart polyline', ps => ps.length);
    if (chartPts !== 2) fail('convergence chart missing');
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail(`horizontal scroll at ${vp.width}px`);
    if (vp.width > 800) {
      await page.mouse.move(vp.width * 0.65, vp.height * 0.33);
      await page.waitForTimeout(150);
    }
    if (shots) await page.screenshot({ path: `${shots}/studio-${scheme}-${vp.width}.png`, fullPage: true });
    if (errs.length) fail(`console errors: ${errs.join('; ')}`);
    console.log(`ok ${scheme} ${vp.width}px`);
    await page.close();
  }
  // Error path: a bad board shows the parser's message, not a crash.
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('example').options.length > 1);
  await page.fill('#src', 'board 10 10\npart U1 FOO at 1 1\n');
  await page.click('#go');
  await page.waitForFunction(() => /unknown footprint/.test(document.getElementById('status').textContent));
  console.log('ok parse error shown');
  // Gerber download.
  await page.selectOption('#example', { label: 'blinky' });
  const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('#go'); await page.waitForFunction(() => !document.getElementById('gerber').disabled); await page.click('#gerber'); })()]);
  if (!(await dl.suggestedFilename()).endsWith('.zip')) fail('gerber download');
  else console.log('ok gerber zip download');
  await browser.close();
  if (failures) { console.log(`${failures} UI failure(s)`); process.exit(1); }
  console.log('UI: all checks passed');
})();
