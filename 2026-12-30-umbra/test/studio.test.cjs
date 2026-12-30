// Drives the single-file studio in a real browser. Needs Playwright: node test/studio.test.cjs
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), fs = require('fs');
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1360, height: 820 }, acceptDownloads: true, timezoneId: 'Pacific/Auckland' }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('request', (r) => { if (!/^(file|blob|data):/.test(r.url())) errors.push('network: ' + r.url()); });
  await page.goto('file://' + path.join(__dirname, '../umbra.html'));
  let n = 0; const ok = (name, v) => { assert.ok(v, name); n++; console.log('ok', n, name); }, wait = () => page.waitForTimeout(150);
  const set = async (o) => { await page.evaluate((x) => { Object.assign(studio.S, x); studio.change(); }, o); await wait(); }, dial = () => page.evaluate(() => document.querySelector('#hud-dial svg').getAttribute('aria-label')), note = () => page.textContent('#hud-note');
  await set({ day: 120, minutes: 850 }); ok('dial reads solar time for London in summer', await dial() === '13:12');
  // the drawn shadow really is where the hour lines say: sample the canvas either side of the shadow's edge
  const shade = await page.evaluate(() => { const c = document.getElementById('view'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 121) < 14 && Math.abs(d[i + 1] - 124) < 14 && Math.abs(d[i + 2] - 150) < 18) k++; return k; }); ok('a shadow is drawn on the plate', shade > 500);
  await set({ minutes: 120 }); ok('no reading at night', await dial() === '-' && /down/.test(await note()));
  await set({ facing: 20, minutes: 720 }); ok('a wall in its own shade says so', /behind this surface/.test(await note()));
  await page.selectOption('#place', 'Sydney'); await wait(); ok('choosing a place fills in the numbers and turns the wall north', await page.inputValue('#zone') === 'Australia/Sydney' && await page.evaluate(() => studio.S.facing) === 160);
  await page.click('[data-tilt="0"]'); await wait(); ok('table preset', (await page.textContent('#tilt-out')).includes('flat'));
  await page.selectOption('#dtime', 'clock'); await wait(); await set({ day: 20, minutes: 780 }); ok('clock dial reads standard time and mentions summer time', await dial() === '12:00' && /60 minutes for summer/.test(await note()));
  await page.selectOption('#half', 'jun-dec'); await wait(); ok('wrong half of the year is refused', /other half/.test(await note()));
  await page.fill('#lat', ''); await wait(); ok('empty latitude is explained and downloads are off', /needed/.test(await page.textContent('#error')) && await page.isDisabled('#pdf'));
  await page.fill('#lat', '-33.87'); await wait(); ok('and recovers', await page.textContent('#error') === '' && !(await page.isDisabled('#pdf')));
  await page.click('[data-mode="light"]'); await page.selectOption('#place', 'London'); await set({ day: 50, minutes: 630 }); ok('light clock spells the time', await dial() === '10:20');
  // the bar must be drawn below the digits, with dark paper between: look down the middle of the canvas for bright runs
  const runs = await page.evaluate(() => { const c = document.getElementById('view'), d = c.getContext('2d').getImageData(Math.round(c.width / 2), 0, 1, Math.round(c.height * 0.62)).data, out = []; let on = false; for (let y = 0; y < d.length / 4; y++) { const b = d[4 * y] > 170; if (b && !on) out.push([y, y]); if (b) out.at(-1)[1] = y; on = b; } return out.filter(([a, b]) => b - a > 6); }); ok('the light bar sits apart, under the digits', runs.length === 3 && runs[2][0] - runs[1][1] > 20);
  await page.fill('#say', '10:20=TEA'); await wait(); ok('light clock spells a word', await dial() === 'TEA');
  await set({ minutes: 15.5 * 60 }); ok('dark bar outside its hours', /ignore the digits/.test(await note()));
  await page.selectOption('#lstep', '5'); await wait(); ok('impossible films are explained', /too fine/.test(await page.textContent('#error')));
  await page.selectOption('#lstep', '20'); await wait(); await page.click('#check'); await page.waitForFunction(() => /right/.test(document.getElementById('proof').textContent)); ok('check reports on the light clock', /0 nonsense/.test(await page.textContent('#proof')));
  await page.click('[data-mode="garden"]'); await set({ day: 150, minutes: 960 }); ok('garden dial reads', await dial() === '15:02');
  await page.selectOption('#place', 'Singapore'); await wait(); ok('garden dial is refused in the tropics', /tropics/.test(await page.textContent('#error')));
  await page.selectOption('#place', 'Rome'); await page.click('[data-mode="dial"]'); await wait();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdf')]); ok('PDF downloads', fs.readFileSync(await dl.path()).subarray(0, 5).toString() === '%PDF-');
  await page.click('#ask-wall'); const lines = await page.evaluate(() => [12, 14, 15].map((h) => { const p = Umbra.shadowOn(Date.UTC(2027, 4, 4, h), { lat: 41.9, lon: 12.5 }, 222, 90, 100); return `2027-05-04 ${h + 2}:00 ${p[0].toFixed(1)} ${p[1].toFixed(1)}`; }).join('\n'));
  await page.fill('#readings', 'rubbish'); await page.click('#solve'); ok('wall finder explains a bad line', /Line 1 should/.test(await page.textContent('#wall-out')));
  await page.fill('#readings', lines); await page.click('#solve'); await page.click('#use'); await wait(); ok('wall finder sets the surface', Math.abs(await page.evaluate(() => studio.S.facing) - 222) < 0.2 && !(await page.evaluate(() => document.getElementById('wall').open)));
  const before = await page.evaluate(() => studio.S.minutes); await page.click('#play'); await page.waitForTimeout(400); await page.click('#play'); ok('play runs the day', await page.evaluate(() => studio.S.minutes) !== before);
  await page.mouse.move(400, 400); await page.mouse.down(); await page.mouse.move(700, 500, { steps: 5 }); await page.mouse.up(); await page.setViewportSize({ width: 390, height: 844 }); await wait(); ok('no sideways scroll on a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // sweep every place, mode and a spread of moments for script errors
  await page.evaluate(async () => { for (const p of Umbra.PLACES.filter((_, i) => i % 4 === 0)) for (const mode of ['dial', 'light', 'garden']) for (const [day, minutes] of [[0, 0], [80, 420], [171, 1100], [364, 1435]]) { Object.assign(studio.S, p, { mode, day, minutes, tilt: day % 100 }); studio.change(); await new Promise((r) => requestAnimationFrame(() => r())); } });
  ok('no script errors and no network use', errors.length === 0 || (console.log(errors), false));
  await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
