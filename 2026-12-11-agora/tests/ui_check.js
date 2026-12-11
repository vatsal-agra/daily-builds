// Headless-Chromium check of the web studio: every tab, light + dark + mobile, no JS errors.
// usage: node tests/ui_check.js http://127.0.0.1:PORT [screenshot-dir]
const { chromium } = require('playwright');
const base = process.argv[2], out = process.argv[3];
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const watch = (pg, tag) => { pg.on('pageerror', e => errs.push(`${tag}: ${e.message}`));
    pg.on('console', m => { if (m.type() === 'error' && !/400 \(Bad Request\)/.test(m.text())) errs.push(`${tag}: ${m.text()}`); }); };
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } }); watch(pg, 'desktop');
  await pg.goto(base);
  await pg.waitForFunction(() => document.querySelector('#ballots').value.length > 10);
  await pg.click('#go-count'); await pg.waitForSelector('#count-out table');
  if ((await pg.$$('#count-out tr.click')).length !== 19) errs.push('expected 19 method rows');
  if (out) await pg.screenshot({ path: `${out}/studio-count.png`, fullPage: true });
  await pg.click('nav button[data-tab="audit"]'); await pg.selectOption('#example', 'irv_monotonicity.txt');
  await pg.click('#go-audit'); await pg.waitForSelector('.finding');
  if ((await pg.$$('.b-fail')).length < 3) errs.push('audit should show failures');
  await pg.click('.finding details summary'); await pg.click('[data-load]'); const loaded = await pg.inputValue('#ballots');
  if (!loaded.includes('25: B > C > A')) errs.push('load-into-editor failed');
  if (out) await pg.screenshot({ path: `${out}/studio-audit.png`, fullPage: true });
  await pg.click('nav button[data-tab="pr"]'); await pg.selectOption('#example', 'committee.txt');
  await pg.click('#go-com'); await pg.waitForSelector('#com-out table');
  await pg.selectOption('#example', 'stv_dessert.txt'); await pg.click('#go-stv'); await pg.waitForSelector('#stv-out pre');
  await pg.click('#go-ap'); await pg.waitForSelector('#ap-out table');
  if (out) await pg.screenshot({ path: `${out}/studio-proportional.png`, fullPage: true });
  await pg.click('nav button[data-tab="spatial"]');
  await pg.waitForFunction(() => document.querySelector('#yeeimg').src.startsWith('data:'));
  const dot = (await pg.$$('.dot'))[1]; const bb = await dot.boundingBox();
  const before = await pg.getAttribute('#yeeimg', 'src');
  await pg.mouse.move(bb.x + 13, bb.y + 13); await pg.mouse.down(); await pg.mouse.move(bb.x + 70, bb.y + 60, { steps: 6 }); await pg.mouse.up();
  await pg.waitForFunction(s => document.querySelector('#yeeimg').src !== s, before, { timeout: 30000 });
  await pg.click('#go-sim'); await pg.waitForSelector('#sim-out table', { timeout: 60000 });
  if (out) await pg.screenshot({ path: `${out}/studio-spatial.png`, fullPage: true });
  await pg.click('nav button[data-tab="count"]'); await pg.fill('#ballots', 'candidates: A\nA > Q\n');
  await pg.click('#go-count'); await pg.waitForSelector('#err', { state: 'visible' });
  const dk = await b.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' }); watch(dk, 'dark');
  await dk.goto(base); await dk.waitForFunction(() => document.querySelector('#ballots').value.length > 10);
  const bg = await dk.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (bg !== 'rgb(19, 20, 24)') errs.push('dark theme not applied: ' + bg);
  const m = await b.newPage({ viewport: { width: 390, height: 844 } }); watch(m, 'mobile');
  await m.goto(base); await m.waitForFunction(() => document.querySelector('#ballots').value.length > 10);
  await m.click('#go-count'); await m.waitForSelector('#count-out table');
  const [sw, iw] = await m.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (sw > iw) errs.push(`mobile horizontal overflow ${sw} > ${iw}`);
  await b.close();
  if (errs.length) { console.log('UI FAIL\n' + errs.join('\n')); process.exit(1); }
  console.log('UI OK: 4 tabs, drag re-render, error path, dark theme, mobile width');
})().catch(e => { console.log('UI FAIL ' + e.message); process.exit(1); });
