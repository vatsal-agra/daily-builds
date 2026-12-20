// Headless-Chromium walkthrough of the Perigee UI. Usage: node tests/ui_test.js http://127.0.0.1:8642/
// Expects a server started with the default bundled catalog. Exits 1 on the first failed check.
const { chromium, devices } = require("playwright");
const URL = process.argv[2] || "http://127.0.0.1:8642/";
let n = 0;
function check(cond, msg) {
  if (!cond) { console.error("  UI FAIL:", msg); process.exit(1); }
  n++; console.log("  ok -", msg);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => typeof S !== "undefined" && S.catalog.length > 0 && S.positions.size > 0, null, { timeout: 15000 });

  // 1. boot state
  check((await page.$$("#satList li")).length === 18, "satellite list shows the 18 bundled objects");
  check(await page.isVisible("#banner"), "historical-catalog banner is shown");
  const t1 = await page.textContent("#clockTime"); await page.waitForTimeout(1300);
  check(t1 !== (await page.textContent("#clockTime")), "simulation clock is running");
  const painted = await page.evaluate(() => {
    const c = document.getElementById("map"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 997) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return seen.size;
  });
  check(painted > 20, `map canvas is painted (${painted} distinct sampled colours)`);

  // 2. selection + readout
  await page.evaluate(() => { S.playing = false; setSim(Date.UTC(2006, 5, 26, 9, 20)); });
  await page.click('#satList li[data-sat="28057"]');
  await page.waitForTimeout(800);
  check((await page.textContent("#roName")) === "CBERS 2", "clicking a list row selects the satellite");
  check(/Altitude/i.test(await page.textContent("#roGrid")), "readout shows live state");
  check(await page.evaluate(() => S.track && S.track.track.length > 50), "ground track loaded");

  // 3. passes, sky plot, Doppler
  await page.click('.tabs button[data-tab="passes"]');
  await page.fill("#passFreq", "437.5"); await page.locator("#passFreq").dispatchEvent("change");
  await page.waitForFunction(() => S.selPass && S.selPass.track[0].doppler_hz !== undefined, null, { timeout: 10000 });
  check((await page.$$("#passBody tr[data-i]")).length >= 3, "pass table lists passes");
  check(/peaks at el/.test(await page.textContent("#skyInfo")), "sky plot caption describes the pass");
  check(await page.isVisible("#doppler"), "Doppler chart appears when a downlink is set");
  await page.check("#visOnly");
  const visRows = await page.$$eval("#passBody .vis", (els) => els.map((e) => e.textContent));
  check(visRows.every((v) => v === "visible"), "visible-only filter");
  await page.uncheck("#visOnly");

  // 4. clock entry
  await page.fill("#timeInput", "2006-06-26 12:00:00"); await page.press("#timeInput", "Enter");
  check(await page.evaluate(() => S.simMs === Date.UTC(2006, 5, 26, 12)), "typing a UTC time sets the clock");
  await page.fill("#timeInput", "2006-02-30 12:00"); await page.press("#timeInput", "Enter");
  check((await page.getAttribute("#timeInput", "class")).includes("bad"), "invalid date is rejected");
  await page.keyboard.press("Escape");

  // 5. conjunction screening
  await page.click('.tabs button[data-tab="conj"]');
  await page.click("#conjBtn");
  await page.waitForFunction(() => S.conjFor === 28057, null, { timeout: 20000 });
  check((await page.$$("#conjBody tr[data-i]")).length > 0, "screening lists close approaches");
  await page.click('#conjBody tr[data-i="0"]');
  check(await page.evaluate(() => Math.abs(S.simMs / 1000 - S.conjSel.tca_unix) < 1), "clicking an approach jumps to its TCA");
  check(/radial/.test(await page.textContent("#conjDetail")), "RIC miss components shown");

  // 6. observer
  await page.click('.tabs button[data-tab="observer"]');
  await page.fill("#cityInput", "Tokyo"); await page.locator("#cityInput").dispatchEvent("change");
  check(await page.evaluate(() => Math.abs(S.observer.lat - 35.68) < 0.1), "picking a city moves the observer");
  await page.fill("#obsLat", "123"); await page.click("#obsApply");
  check(/latitude/.test(await page.textContent("#obsMsg")), "out-of-range latitude is reported");
  await page.fill("#obsLat", "51.5"); await page.fill("#obsLon", "-0.12"); await page.click("#obsApply");
  check(await page.evaluate(() => S.observer.lat === 51.5), "manual coordinates accepted");

  // 7. import
  await page.click('.tabs button[data-tab="import"]');
  await page.fill("#tleText", "this is not a TLE"); await page.click("#importBtn");
  await page.waitForFunction(() => document.getElementById("importMsg").textContent.length > 0);
  check(/problem|no element/.test(await page.textContent("#importMsg")), "garbage import reports a problem");
  await page.fill("#tleText", "ISS (ZARYA)\n1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927\n2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537");
  await page.click("#importBtn"); await page.waitForTimeout(800);
  check(/added|updated|skipped/.test(await page.textContent("#importMsg")), "valid TLE import succeeds");

  // 8. map interaction + theme
  const box = await page.locator("#map").boundingBox();
  await page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.96);   // Antarctica, clear of the legend
  check(await page.evaluate(() => S.observer.lat < -70), "clicking empty map moves the observer");
  await page.click("#themeBtn");
  const th = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.click("#themeBtn");
  check(th !== (await page.evaluate(() => document.documentElement.dataset.theme)), "theme toggles");

  // 9. phone layout
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const pp = await phone.newPage();
  pp.on("pageerror", (e) => errors.push("phone: " + e.message));
  await pp.goto(URL); await pp.waitForTimeout(2000);
  const [sw, cw, scrollY] = await pp.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, window.scrollY]);
  check(sw <= cw, `no horizontal scroll on a phone (${sw} <= ${cw})`);
  check(scrollY === 0, "phone page does not auto-scroll on load");

  check(errors.length === 0, `no JavaScript errors (${errors.join(" | ")})`);
  await browser.close();
  console.log(`  UI: ${n} checks passed`);
})().catch((e) => { console.error("  UI FAIL:", e.message); process.exit(1); });
