// End-to-end browser test of the studio. Usage: node tests/ui_e2e.js http://127.0.0.1:8080
// Needs Playwright (require('playwright')) with Chromium.
const { chromium, devices } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8080';
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };
const letters = p => p.evaluate(() => [...document.querySelectorAll('.cell')].map(c => c.classList.contains('blk') ? '#' : (c.querySelector('.l').textContent || '.')).join(''));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({viewport: {width: 1300, height: 900}, acceptDownloads: true});
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(base); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(500);
  ok(await p.locator('.cell').count() === 225, 'boots with the 15x15 sample pattern');

  // Editing: type, block with symmetry, undo.
  await p.locator('.cell').nth(15).click(); await p.keyboard.type('CAT');
  ok((await letters(p)).slice(15, 18) === 'CAT', 'typing fills cells across');
  await p.locator('.cell').nth(30).click({button: 'right'});
  const g1 = await letters(p);
  ok(g1[30] === '#' && g1[224 - 30] === '#', 'right-click adds a block and its symmetric partner');
  await p.keyboard.press('Control+z');
  ok((await letters(p))[30] !== '#', 'undo removes the block pair');

  // Candidates and placing a word.
  await p.locator('.cell').nth(5).click(); await p.waitForTimeout(700);
  ok(/fit the crossings/.test(await p.textContent('#cand-meta')), 'candidate panel reports matches and viability');
  const w = await p.locator('#cands li[data-w]').first().getAttribute('data-w');
  await p.locator('#cands li[data-w]').first().click(); await p.waitForTimeout(200);
  ok((await letters(p)).includes(w), `clicking a candidate places ${w}`);

  // Autofill.
  await p.click('#b-fill'); await p.waitForFunction(() => !document.querySelector('#b-fill').disabled, null, {timeout: 40000});
  const fst = await p.textContent('#status'); console.log('   status:', fst);
  ok(/^Filled in/.test(fst) && !(await letters(p)).includes('.'), 'autofill completes the grid');
  ok((await letters(p)).slice(15, 18) === 'CAT', 'autofill keeps the letters the user typed');

  // Rules and quality.
  await p.click('.tabs button[data-tab=check]'); await p.waitForTimeout(500);
  ok(/all clear/.test(await p.textContent('#issues')), 'rules panel: filled grid passes every rule');
  await p.click('.tabs button[data-tab=quality]'); await p.waitForTimeout(700);
  ok(/avg word score/.test(await p.textContent('#quality')), 'quality report renders');

  // Clues + export .puz + import.
  await p.click('.tabs button[data-tab=clues]');
  await p.locator('#clues-a input').first().fill('Opening clue');
  await p.click('#b-export');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-fmt=puz]')]);
  const path = '/tmp/gridwright-e2e.puz'; await dl.saveAs(path);
  ok(dl.suggestedFilename().endsWith('.puz'), 'export downloads a .puz');
  await p.click('#b-clear');
  await p.setInputFiles('#f-import', path); await p.waitForTimeout(600);
  ok(/Imported/.test(await p.textContent('#status')) && await p.locator('#clues-a input').first().inputValue() === 'Opening clue', 'import restores grid and clues');

  // Play mode.
  await p.click('#m-play'); await p.waitForTimeout(300);
  ok(!(await letters(p)).replace(/[#.]/g, ''), 'play mode hides the solution');
  await p.locator('.cell:not(.blk)').first().click(); await p.keyboard.type('Q');
  await p.click('[data-check=cell]');
  await p.click('[data-reveal=grid]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => document.querySelector('#dlg-done').open), 'revealing the grid finishes the puzzle');
  await p.keyboard.press('Escape'); await p.click('#m-build');

  // Generate.
  await p.selectOption('#size', '9'); await p.click('#b-gen');
  await p.waitForFunction(() => !document.querySelector('#b-gen').disabled, null, {timeout: 40000});
  ok(/Generated a 9×9/.test(await p.textContent('#status')) && await p.locator('.cell').count() === 81, 'generate makes a 9x9 pattern');
  await p.click('#b-undo'); await p.waitForTimeout(300);
  ok(await p.locator('.cell').count() === 225, 'undo across a size change restores the 15x15');
  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));

  // Phone.
  const m = await (await b.newContext({...devices['iPhone 13']})).newPage();
  await m.goto(base); await m.waitForTimeout(500);
  await m.locator('.cell').nth(16).tap(); await m.keyboard.type('HI');
  ok((await letters(m)).slice(16, 18) === 'HI' || (await letters(m))[16] === 'H', 'phone: tapping a cell opens typing');
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no horizontal scroll');

  await b.close();
  console.log(failures ? `\n${failures} UI check(s) failed` : '\nall UI checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
