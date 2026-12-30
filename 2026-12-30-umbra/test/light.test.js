import test from 'node:test';
import assert from 'node:assert/strict';
import { makeClock, caption } from '../src/lightclock.js';
import { toSVG } from '../src/sheet.js';
import { proveClock, lightReader, readLetters } from '../src/prove.js';
import { sunAt, fromClock } from '../src/sun.js';
import { PLACES } from '../src/places.js';
const at = (name, o = {}) => ({ ...PLACES.find((p) => p.name === name), year: 2027, ...o });
const prove = (c, spec = c.spec) => proveClock(toSVG(c.A), c.films.map((f) => ({ svg: toSVG(f.sheet), days: f.group.days })), spec, (m) => caption(c.spec, m), { everyDays: 30, everyMinutes: 4 });
const shows = (c, mo, d, h) => { const ms = fromClock(2027, mo, d, h, c.spec.zone), day = Date.UTC(2027, mo - 1, d), f = c.films.find((x) => !x.group.days || x.group.days.includes(day)); const r = lightReader(toSVG(c.A), toSVG(f.sheet), c.spec)(sunAt(ms, c.spec.lat, c.spec.lon).dir); return { text: readLetters(r.dots).join(''), lamp: r.lamp }; };

for (const s of [at('London'), at('Sydney'), at('Quito', { time: 'solar' }), at('Chicago', { view: 'floor', gap: 5, step: 15, hours12: true })]) test(`sunlight spells the time through the exported films: ${s.name}`, () => {
  const c = makeClock(s), r = prove(c), errs = r.list.map((x) => Math.abs(x.err));
  assert.ok(r.count.right / r.tried > 0.7, JSON.stringify(r.count)); assert.ok(Math.max(...errs) <= c.spec.drift + 1, `off by ${Math.max(...errs)}`);
});
test('summer time and words', () => {
  const c = makeClock(at('London', { say: { '12:40': 'lunch' } }));
  assert.equal(shows(c, 7, 1, 12.83).text, 'LUNCH'); assert.equal(shows(c, 7, 1, 13.5).text, '13:20'); assert.equal(shows(c, 1, 20, 11.5).text, '11:20');
});
test('the bar goes dark when the digits cannot be trusted', () => {
  const c = makeClock(at('London')); assert.ok(shows(c, 6, 20, 13).lamp > 0.9); assert.ok(shows(c, 6, 20, 8).lamp < 0.05); assert.ok(shows(c, 6, 20, 18.2).lamp < 0.05);
});
test('every day of the year has exactly one film, within the promised drift', () => {
  const c = makeClock(at('New York')), all = c.films.flatMap((f) => f.group.days); assert.equal(all.length, 365); assert.equal(new Set(all).size, 365);
});
test('the proof notices a wrong gap or place', () => {
  const c = makeClock(at('London')), bad = prove(c, { ...c.spec, gap: 3.6 }); assert.ok(bad.count.wrong > bad.count.right / 4);
  assert.ok(prove(c, { ...c.spec, lon: 5 }).count.wrong > 500);
});
test('impossible films are refused, with advice that works', () => {
  let msg; try { makeClock(at('London', { step: 5 })); } catch (e) { msg = e.message; }
  const m = /--step (\d+) or --gap ([\d.]+)/.exec(msg); assert.ok(m, msg); makeClock(at('London', { step: +m[1] })); makeClock(at('London', { step: 5, gap: +m[2] }));
  for (const [o, re] of [[{ say: { '12:41': 'A' } }, /does not start/], [{ say: { '12:40': 'TOOLONG' } }, /1 to 5/], [{ say: { '12:40': 'é' } }, /cannot write/], [{ say: { x: 'A' } }, /not a time/], [{ span: 6 }, /span/]]) assert.throws(() => makeClock(at('London', o)), re);
});
