import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDial, clip } from '../src/dial.js';
import { toSVG } from '../src/sheet.js';
import { proveDial, readSVG, assemble } from '../src/prove.js';
import { PLACES } from '../src/places.js';
const at = (name, o = {}) => ({ ...PLACES.find((p) => p.name === name), year: 2027, ...o });
const prove = (s, o) => { const d = makeDial(s); return { d, r: proveDial(toSVG(d.plate), toSVG(d.sheets[1]), d.spec, { everyDays: 19, everyMinutes: 37, ...o }) }; };

test('hour angles on a flat dial follow the textbook formula tan(angle) = sin(latitude) tan(hour angle)', () => {
  const svg = readSVG(toSVG(makeDial(at('London')).plate));
  for (const T of [7, 9, 10, 11, 13, 14, 15, 17]) {
    const l = svg.all('hour').find((p) => +p.data['data-t'] === T).lines[0], [a, b] = [l[0], l.at(-1)];
    const got = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI, H = 15 * (T - 12), want = Math.atan2(Math.sin(51.51 * Math.PI / 180) * Math.sin(H * Math.PI / 180), Math.cos(H * Math.PI / 180)) * 180 / Math.PI;
    assert.ok(Math.abs(got - want) < 0.01, `${T}: ${got} ${want}`);
  }
});
const cases = [at('London'), at('London', { facing: 215, tilt: 90 }), at('London', { facing: 270, tilt: 90 }), at('London', { facing: 0, tilt: 90 }), at('Rome', { time: 'zone', facing: 150, tilt: 60 }), at('Sydney'), at('Sydney', { time: 'zone', facing: 30, tilt: 90 }), at('Quito', { time: 'zone' }), at('Tokyo', { facing: 180, tilt: 35.68 }), at('Delhi', { gnomon: 'pin' }),
  at('New York', { time: 'clock' }), at('Paris', { time: 'clock', half: 'dec-jun', facing: 160, tilt: 90 }), at('Auckland', { time: 'clock', half: 'jun-dec', step: 5 }), at('Tromso', { time: 'clock', half: 'dec-jun' })];
for (const s of cases) test(`read back from the files: ${s.name} facing ${s.facing ?? '-'} tilt ${s.tilt ?? 0} ${s.time ?? 'solar'} ${s.half ?? ''}`, () => {
  const { r } = prove(s);
  assert.ok(r.marks.read > 50, `only ${r.marks.read} readings`); assert.ok(Math.abs(r.marks.worst.err) < 1, `worst ${r.marks.worst.err} min`);
  assert.ok(r.read / r.tried > 0.6, `${r.read} of ${r.tried} on the scale`);
});
test('40 random dials around the world', () => {
  let seed = 20261230; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let i = 0; i < 40; i++) {
    const s = { ...pick(PLACES), year: 2027, facing: rnd() * 360, tilt: pick([0, 90, rnd() * 110]), width: pick([120, 180, 400]), time: pick(['solar', 'zone', 'clock']), half: pick(['both', 'dec-jun', 'jun-dec']), thickness: pick([1, 3, 6]) }, { r, d } = prove(s, { everyDays: 41 });
    assert.doesNotMatch(toSVG(d.plate), /NaN|Infinity/); if (d.notes.some((n) => /only about/.test(n))) continue;
    assert.ok(r.marks.read > 5 && Math.abs(r.marks.worst.err) < 1.5, JSON.stringify(s) + r.marks.worst?.err);
  }
});
test('the proof notices a wrong dial', () => {
  const d = makeDial(at('London')), plate = toSVG(d.plate), g = toSVG(d.sheets[1]), worst = (r) => Math.abs(r.marks.worst.err);
  assert.ok(worst(proveDial(plate, g, { ...d.spec, lat: 48 })) > 3, 'wrong latitude');
  assert.ok(worst(proveDial(plate, g, { ...d.spec, facing: 183 })) > 5, 'badly turned');
  assert.throws(() => assemble(plate, toSVG(makeDial(at('London', { tall: 50 })).sheets[1])), /miss their slots/);
});
test('a pin replaces a gnomon plate that does not fit, and says so', () => {
  const d = makeDial(at('London', { width: 80, height: 80, thickness: 6 })); assert.equal(d.kind, 'pin'); assert.match(d.notes.join(), /does not fit/);
  assert.throws(() => makeDial(at('London', { width: 80, height: 80, thickness: 6, gnomon: 'plate' })), /no room/);
});
test('bad input is refused with a reason', () => {
  for (const [o, re] of [[{ lat: 91 }, /latitude/], [{ lon: NaN }, /longitude/], [{ zone: 'x' }, /time zone/], [{ step: 7 }, /step/], [{ time: 'moon' }, /time must/], [{ width: 5 }, /width/], [{ tilt: 180 }, /hardly ever/], [{ thickness: 0 }, /thickness/]]) assert.throws(() => makeDial(at('London', o)), re);
});
test('clipping keeps only what is inside', () => {
  assert.deepEqual(clip([[[-5, 0], [5, 0]]], [-1, -1, 1, 1]), [[[-1, 0], [1, 0]]]); assert.deepEqual(clip([[[-5, 3], [5, 3]]], [-1, -1, 1, 1]), []);
});
