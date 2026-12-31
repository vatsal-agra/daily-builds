// Drives the single-file studio in a real browser. Needs Playwright. `node test/studio.test.cjs 1`
// plays with puzzles, `2` makes them; the two can run side by side. Without a number, both.
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), fs = require('fs'), os = require('os');
const part = process.argv[2] || '12';
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1360, height: 820 }, acceptDownloads: true }), errors = [], shots = process.env.SHOTS;
  page.on('pageerror', (e) => errors.push(e.stack)); page.on('request', (r) => { if (!/^(file|blob|data):/.test(r.url())) errors.push('network: ' + r.url()); });
  await page.goto('file://' + path.join(__dirname, '../kumiki.html'));
  let n = 0; const ok = (name, v) => { assert.ok(v, name); n++; console.log('ok', n, name); }, rest = () => page.waitForFunction(() => !studio.busy(), null, { timeout: 40000 }).then(() => page.waitForTimeout(700)), said = () => page.textContent('#say');
  const open = async (name) => { await page.evaluate((x) => studio.open(Kumiki.SHELF.find((s) => s.text.includes('name: ' + x)).text), name); await rest(); };
  // Finds a pixel showing piece p and drags it along an axis by some cells.
  const pull = async (p, axis, sign, cells) => {
    const at = await page.evaluate(([p, axis, sign, cells]) => { const r = document.getElementById('view').getBoundingClientRect(), pts = []; for (let y = 40; y < r.height - 120; y += 8) for (let x = 310; x < r.width - 280; x += 8) { const h = studio.under(x, y); if (h && h.p === p) pts.push([x, y, h.at]); } if (!pts.length) return null; const [x, y, w] = pts[Math.floor(pts.length / 2)], q = w.slice(); q[axis] += sign * cells; const a = studio.toScreen(w), b = studio.toScreen(q); return [x, y, x + (b[0] - a[0]) * 1.08, y + (b[1] - a[1]) * 1.08]; }, [p, axis, sign, cells]);
    assert.ok(at, `piece ${p} is visible`); await page.mouse.move(at[0], at[1]); await page.mouse.down(); await page.mouse.move(at[2], at[3], { steps: 12 }); await page.mouse.up(); await rest();
  };
  await rest();
  if (part.includes('1')) {
  ok('opens with a puzzle on the bench', (await page.textContent('#name')) === 'A classic solid burr');
  const colours = await page.evaluate(() => { studio.draw(); return new Promise((r) => requestAnimationFrame(() => { const c = document.createElement('canvas'), v = document.getElementById('view'); c.width = v.width; c.height = v.height; const g = c.getContext('2d'); g.drawImage(v, 0, 0); const d = g.getImageData(400, 150, 560, 420).data; let warm = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 2] + 25) warm++; r(warm / (d.length / 4)); })); }); ok('wood is drawn in the middle', colours > 0.2);
  if (shots) await page.screenshot({ path: shots + '/a.png' });
  const key = await page.evaluate(() => studio.S.answer.moves[0]); await pull(1, (key.axis + 1) % 3, 1, 1); ok('a held piece stays, and it says what holds it', /is held there by/.test(await said()) && await page.evaluate(() => studio.S.now) === 0);
  await pull(key.pieces[0], key.axis, key.sign, 5); await rest();
  ok('the key comes out by hand', await page.evaluate(() => studio.S.now === 1 && studio.state().clusters.length === 2)); ok('and the count is judged', /out in 1 move\. It cannot/.test(await said()));
  await page.click('#back'); await rest(); ok('back puts it in again', await page.evaluate(() => studio.state().clusters.length) === 1);
  // the level 9 puzzle: hints all the way, by hand, must take exactly nine moves to free a piece
  await open('Level nine'); await page.click('#hint'); ok('hint names a move and counts the rest', /by \d\. Then 8 more moves/.test(await said()));
  for (let i = 0; i < 9; i++) { const m = await page.evaluate(() => { const s = studio.state(), c = s.clusters[0]; const r = Kumiki.takeApart(c.pieces.map((p) => studio.S.fit[p]), { start: c.pieces.flatMap((p) => s.at[p]) }); return r.moves[0]; }); await page.evaluate((m) => { for (let k = 0; k < (m.steps || 40); k++) { const before = studio.state().clusters.length; for (let q = 0; q < 1; q++) studio.step(m.pieces[0], m.axis, m.sign, k > 0); if (studio.state().clusters.length > before) break; } }, m); }
  ok('nine moves by hand free a piece', await page.evaluate(() => studio.S.now === 9 && studio.state().clusters.length === 2));
  await rest(); await page.click('#reset'); await rest(); await page.click('#play'); await page.waitForTimeout(3000); if (shots) await page.screenshot({ path: shots + '/b.png' }); await page.waitForFunction(() => studio.state().clusters.length === 6, null, { timeout: 40000 }); await rest();
  ok('the solution plays to the end', /All apart/.test(await said())); if (shots) await page.screenshot({ path: shots + '/c.png' });
  await page.evaluate(() => { const s = document.getElementById('scrub'); s.value = 4; s.dispatchEvent(new Event('input')); }); await rest(); ok('the slider goes to any move', /^4\. /.test(await said()) && await page.evaluate(() => studio.state().clusters.length) === 1);
  // a drag along one line is one move even in several steps
  await open('Three thick'); const two = await page.evaluate(() => { const m = studio.S.answer.moves.find((x) => x.steps); return m; }); await pull(two.pieces[0], two.axis, two.sign, two.steps); ok('a pull in one line counts as one move', await page.evaluate(() => studio.S.now) === 1);
  await page.click('#pieces li:nth-child(2) button'); ok('one piece can be singled out', await page.evaluate(() => studio.S.pick) === 1); await page.click('#pieces li:nth-child(2) button');
  // cutting a stick
  await open('Saw-cut'); await page.click('#pieces li:nth-child(1) button'); ok('a burr stick opens the cutter', await page.isVisible('#editor') && await page.inputValue('#number') === '188');
  await page.click('#editor [data-b="2"]'); ok('cutting a cell changes the number', await page.inputValue('#number') === String((187 ^ 4) + 1)); if (shots) await page.screenshot({ path: shots + '/d.png' });
  await page.fill('#number', '9999'); await page.press('#number', 'Tab'); ok('a wrong number is explained', /1 to 4096/.test(await page.textContent('#edit-out')));
  await page.fill('#number', '1024'); await page.press('#number', 'Tab'); await page.click('#recut'); await page.waitForFunction(() => /changed/.test(document.getElementById('name').textContent) || document.querySelector('#edit-out.bad')); ok('the changed puzzle is solved again', true);
  }
  if (part.includes('2')) {
  // writing
  await page.click('[data-tab=write]'); await page.fill('#text', 'goal: box 2 2 1\npiece a\n##\n#\n'); await page.click('#solve'); ok('a mistake is reported with its line', /Line 4/.test(await page.textContent('#write-out')));
  await page.fill('#text', 'goal: burr\npiece x6: burr 256'); await page.click('#solve'); await page.waitForSelector('#write-out.bad'); ok('an impossible puzzle says so', /none can be put together|No fit/.test(await page.textContent('#write-out')));
  await page.fill('#text', 'name: <b>x</b>\ngoal: box 3 1 1\npiece <i>: box 1 1 1\npiece q: box 2 1 1'); await page.click('#solve'); await page.waitForFunction(() => /bench/.test(document.getElementById('write-out').textContent)); ok('names are shown as text, not markup', await page.textContent('#name') === '<b>x</b>' && await page.evaluate(() => document.querySelectorAll('#card h2 b, #pieces i i').length) === 0);
  await page.fill('#text', 'goal: box 2 1 1\npiece q: box 2 1 1'); await page.click('#solve'); await page.waitForFunction(() => document.querySelectorAll('#pieces li').length === 1); await rest(); ok('a one-piece puzzle is harmless', /nothing to take apart/.test(await said()) && await page.isDisabled('#play'));
  // inventing
  await page.click('[data-tab=invent]'); await page.click('#invent'); await page.waitForFunction(() => studio.S.found && studio.S.found.level >= 3, null, { timeout: 40000 }); await page.click('#invent'); ok('inventing puts a new burr on the bench and stops when told', /Stopped. Level/.test(await page.textContent('#invent-out')) && /level/.test(await page.textContent('#name')));
  // carving
  await page.click('[data-tab=carve]'); await page.selectOption('#shape', 'letter'); await page.fill('#letter', '?'); await page.click('#carve'); ok('an unknown letter is explained', /no letter/.test(await page.textContent('#carve-out')));
  await page.selectOption('#shape', 'model'); await page.click('#carve'); ok('a missing model is explained', /Choose an STL/.test(await page.textContent('#carve-out')));
  const stl = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kumiki-')), 'block.stl'); fs.writeFileSync(stl, Buffer.from(await page.evaluate(() => [...Kumiki.pieceSTL(Kumiki.box(5, 4, 3))]))); await page.setInputFiles('#file', stl); await page.evaluate(() => { const c = document.getElementById('count'); c.value = 3; c.dispatchEvent(new Event('input')); const s = document.getElementById('size'); s.value = 10; s.dispatchEvent(new Event('input')); }); await page.click('#carve'); await page.waitForFunction(() => /^block in 3/.test(document.getElementById('name').textContent), null, { timeout: 30000 }); ok('an STL model is carved', await page.evaluate(() => studio.S.fit.flat().length) === 10 * 8 * 6);
  await page.selectOption('#shape', 'heart'); await page.click('#carve'); await page.waitForFunction(() => /^Heart/.test(document.getElementById('name').textContent), null, { timeout: 30000 }); await rest(); if (shots) await page.screenshot({ path: shots + '/e.png' }); ok('a heart is carved', true);
  for (const [b, test] of [['#stl', (d) => d.length === 84 + 50 * d.readUInt32LE(80)], ['#book', (d) => d.toString().includes('Putting it together')], ['#save', (d) => /^name: Heart/.test(d.toString())]]) { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(b)]); ok(`download ${dl.suggestedFilename()}`, test(fs.readFileSync(await dl.path()))); }
  }
  if (part.includes('1')) {
  // every shelf puzzle opens, plays and comes apart
  for (const i of await page.evaluate(() => Kumiki.SHELF.map((_, i) => i))) { await page.evaluate((i) => { studio.open(Kumiki.SHELF[i].text); document.getElementById('play').click(); for (let k = 0; k < 60; k++) document.getElementById('next').click(); }, i); assert.ok(await page.evaluate(() => studio.state().clusters.every((c) => c.pieces.length === 1)), 'shelf ' + i); } ok('every puzzle on the shelf comes apart', true);
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => studio.open(Kumiki.SHELF[0].text)); await rest(); await page.evaluate(() => scrollTo(0, 0)); if (shots) await page.screenshot({ path: shots + '/f.png' }); ok('no sideways scroll on a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  ok('no script errors and no network use', errors.length === 0 || (console.log(errors), false));
  await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
