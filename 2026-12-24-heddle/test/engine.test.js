import test from 'node:test';
import assert from 'node:assert/strict';
import { backOf, draftFromCloth, drawdown, gridText, makeDraft, parseGrid, tileDraft, toLiftplan, turnCloth } from '../src/draft.js';
import { decodeWif, readWif, writeWif } from '../src/wif.js';
import { LIBRARY, fromSpec, satinCounters } from '../src/library.js';
import { analyse, classify, floats, holdsByCounts, holdsTogether, layers, liftsOff } from '../src/structure.js';
import { fitCloth, press, skeleton } from '../src/fit.js';
import { checkProof, faceOf, mulberry, solveColours, weavePicture } from '../src/colour.js';
import { fullestSett, plan } from '../src/project.js';
import { countByTrial, heldByFormula, twillList } from '../src/census.js';
import { imageToPicture } from '../src/image.js';
import { draftSVG, renderCloth } from '../src/render.js';

const rand = mulberry(20261224), below = n => Math.floor(rand() * n);
const random = (m, n, p = 0.5) => Array.from({ length: m }, () => Uint8Array.from({ length: n }, () => (rand() < p ? 1 : 0)));
const range = n => Array.from({ length: n }, (_, i) => i);
const cloth = s => drawdown(fromSpec(s));

test('drafts: 2/2 twill by hand, rising and sinking', () => {
  const base = { shafts: 4, threading: [0, 1, 2, 3], tieup: [[0, 1], [1, 2], [2, 3], [0, 3]], treadling: [0, 1, 2, 3] };
  assert.equal(gridText(drawdown(makeDraft(base))), '##..\n.##.\n..##\n#..#');
  assert.equal(gridText(drawdown(makeDraft({ ...base, rising: false }))), '..##\n#..#\n##..\n.##.');
  assert.equal(gridText(drawdown(toLiftplan(makeDraft({ ...base, rising: false })))), '..##\n#..#\n##..\n.##.');
  assert.throws(() => makeDraft({ ...base, threading: [4] }), /Shaft 5 does not exist/);
});

test('library: every weave holds together except double weave, and is named as itself', () => {
  for (const l of LIBRARY) assert.equal(holdsTogether(cloth(l.usage.replace(/"/g, ''))), l.name !== 'doubleweave', l.name);
  const names = { plain: /^plain/, 'twill 2/1/1/2': /^2\/1\/1\/2 twill/, 'satin 8 3': /^8-end warp-faced satin, counter 3/, 'sateen 5 2': /^5-end weft-faced/,
    'basket 3': /^3\/3 basket/, 'point 2/2': /pointed/, 'herringbone 2/2 8': /herringbone/, 'twill 1/1': /^plain/ };
  for (const [s, re] of Object.entries(names)) assert.match(classify(cloth(s)).name, re);
  assert.deepEqual(satinCounters(6), []);
  assert.throws(() => fromSpec('satin 6'), /no regular satin/);
  assert.throws(() => fromSpec('twill 2'), /not a twill/);
});

test('turning a cloth four times, or over twice, restores it', () => {
  const D = random(5, 7);
  assert.equal(gridText(backOf(backOf(D))), gridText(D));
  assert.equal(gridText(turnCloth(turnCloth(D))), gridText(D));
  assert.equal(holdsTogether(turnCloth(D)), holdsTogether(D));
});

test('holds together: agrees with every subset of threads and with the counting condition', () => {
  let apart = 0;
  for (let i = 0; i < 900; i++) {
    const m = 1 + below(5), n = 1 + below(5), D = random(m, n, [0.5, 0.25, 0.75][i % 3]);
    let off = false;
    for (let x = 1; x < 2 ** (m + n) - 1 && !off; x++) off = liftsOff(D, { ends: range(n).filter(e => (x >> e) & 1), picks: range(m).filter(p => (x >> (n + p)) & 1) });
    assert.equal(holdsTogether(D), !off);
    assert.equal(holdsByCounts(D), !off);
    const ends = [], picks = [], ls = layers(D);
    if (off) apart++;
    for (const l of ls.slice(0, -1)) { ends.push(...l.ends); picks.push(...l.picks); assert.ok(liftsOff(D, { ends, picks })); }
  }
  assert.ok(apart > 100 && apart < 890);
});

test('layers of double weave are two plain cloths', () => {
  const a = analyse(cloth('doubleweave'));
  assert.deepEqual(a.layers.map(l => [l.ends, l.picks, l.weave.family]), [[[0, 2], [0, 2], 'plain'], [[1, 3], [1, 3], 'plain']]);
});

test('floats: repeat versus swatch', () => {
  const D = parseGrid('##..\n.##.\n..##\n#..#');
  assert.equal(floats(D).longest, 2);
  assert.equal(floats(parseGrid('#..#\n.##.')).weftBack.len, 2);
  assert.equal(floats(parseGrid('#..#\n.#..'), false).weftBack.len, 1);
  assert.equal(floats(parseGrid('##\n##')).longest, Infinity);
});

test('WIF: round trip, including empty lifts, sinking shed and punctuation', () => {
  for (let i = 0; i < 150; i++) {
    const sh = 1 + below(6), tr = 1 + below(6), n = 1 + below(12), m = 1 + below(12), sub = k => range(k).filter(() => rand() < 0.35);
    const d = makeDraft({ title: 'Été; 50% = half', notes: 'one\n\nthree', shafts: sh, threading: range(n).map(() => below(sh)), rising: i % 2 === 0,
      tieup: range(tr).map(() => sub(sh)), treadling: range(m).map(() => sub(tr)), liftplan: i % 3 ? null : range(m).map(() => sub(sh)),
      warpColors: ['#010203', '#fffefd'], weftColors: ['#a0b0c0'] });
    const e = readWif(decodeWif(new TextEncoder().encode(writeWif(d))));
    assert.equal(gridText(drawdown(e)), gridText(drawdown(d)));
    for (const k of ['title', 'notes', 'warpColors', 'weftColors']) assert.deepEqual(e[k], d[k]);
  }
});

test('WIF: quirks seen in files from commercial software', () => {
  // colour range 0-999, only some threads coloured, more treadles used than declared, comments, Latin-1
  const src = '[WIF]\r\nVersion=1.1\r\n[WEAVING]\r\nRising Shed=true\r\nTreadles=2\r\nShafts=2\r\n[TEXT]\r\nTitle=Caf\xe9\r\n; note\r\n[WARP]\r\nThreads=4\r\nColor=2\r\n[WEFT]\r\nThreads=3\r\nColor=1\r\n'
    + '[COLOR PALETTE]\r\nRange=0,999\r\n[COLOR TABLE]\r\n1=999,999,999\r\n2=0,0,999\r\n[WARP COLORS]\r\n1=1\r\n[THREADING]\r\n1=1\r\n2=2\r\n3=1\r\n4=2\r\n[TIEUP]\r\n1=1\r\n2=2\r\n3=1,2\r\n[TREADLING]\r\n1=1\r\n2=3\r\n3=2\r\n';
  const d = readWif(decodeWif(Uint8Array.from(src, c => c.charCodeAt(0))));
  assert.equal(d.title, 'Café');
  assert.equal(gridText(drawdown(d)), '#.#.\n####\n.#.#');
  assert.deepEqual(d.warpColors, ['#ffffff', '#0000ff', '#0000ff', '#0000ff']);
  assert.match(d.warnings.join(), /2 treadles but treadle 3/);
  assert.throws(() => readWif('hello'), /not a WIF/);
});

test('fitting: every set-up weaves its cloth, any feet and either shed', () => {
  for (let i = 0; i < 120; i++) {
    const D = random(1 + below(9), 1 + below(6));
    for (const feet of [1, 2, 3]) for (const rising of [true, false]) {
      const r = fitCloth(D, { feet, rising });
      assert.equal(gridText(drawdown(r.draft)), gridText(D));
      assert.ok(r.draft.treadling.every(t => t.length <= feet));
    }
  }
});

test('skeleton tie-ups are minimal: brute force over all sets of treadles', () => {
  for (let i = 0; i < 120; i++) {
    const sh = 3 + (i % 2), feet = 2 + (i % 3 === 0), full = 2 ** sh - 1;
    const want = [...new Set(range(2 + below(5)).map(() => 1 + below(full)))];
    const r = skeleton(want, feet);
    const exists = k => { const go = (from, t) => { if (t.length === k) return want.every(l => press(l, t, feet)); for (let x = from; x <= full; x++) if (go(x + 1, [...t, x])) return true; return false; }; return go(1, []); };
    assert.ok(r.proved && exists(r.treadles.length) && !exists(r.treadles.length - 1));
  }
  const satin = fitCloth(cloth('satin 8 3'), { feet: 2 });
  assert.deepEqual([satin.shafts, satin.treadles, satin.proved], [8, 5, true]);
  assert.equal(fitCloth(cloth('satin 8 3'), { feet: 2, treadles: 4 }).fits, false);
});

test('colour-and-weave: agrees with trying every colouring, and every proof checks', () => {
  let yes = 0, no = 0;
  for (let i = 0; i < 700; i++) {
    // small mixed cases, and 3-colour noise on 3 to 4 threads, which is often impossible
    const hard = i % 2 === 0, m = hard ? 3 + below(2) : 1 + below(4), n = hard ? 3 + below(2) : 1 + below(4), k = hard ? 3 : 2 + below(2);
    const P = i % 2 ? faceOf(random(m, n), range(n).map(() => below(k)), range(m).map(() => below(k))) : range(m).map(() => range(n).map(() => below(k)));
    let ok = false;
    for (let x = 0; x < k ** (m + n) && !ok; x++) { const c = range(m + n).map(j => Math.floor(x / k ** j) % k); ok = P.every((r, p) => r.every((v, e) => c[e] === v || c[n + p] === v)); }
    const s = solveColours(P, i % 3 ? null : rand);
    assert.equal(!s.proof, ok);
    if (ok) { yes++; assert.ok(P.every((r, p) => r.every((v, e) => s.warp[e] === v || s.weft[p] === v))); } else {
      no++; assert.ok(checkProof(P, s.proof));
      const bad = structuredClone(s.proof); bad.cases.pop(); assert.ok(!checkProof(P, bad)); // the checker is not a rubber stamp
    }
  }
  assert.ok(yes > 100 && no > 50);
});

test('houndstooth is recovered from its picture alone', () => {
  const d = fromSpec('houndstooth'), i = c => (c === d.warpColors[0] ? 0 : 1);
  const P = faceOf(drawdown(d), d.warpColors.map(i), d.weftColors.map(i));
  const r = weavePicture(P, { limit: 2 });
  assert.deepEqual([r.weavable, r.wrong, r.shafts, r.longest, r.joined], [true, 0, 4, 2, true]);
  assert.deepEqual(r.face, P);
});

test('pictures: tie-downs keep to the float limit and are counted honestly', () => {
  const P = range(30).map(p => range(30).map(e => ((p - 15) ** 2 + (e - 15) ** 2 < 100 ? 1 : 0)));
  const loose = weavePicture(P), tied = weavePicture(P, { bind: true, limit: 5 });
  assert.equal(loose.wrong, 0); assert.ok(loose.longest > 5);
  assert.ok(tied.longest <= 5 && tied.joined);
  let wrong = 0; P.forEach((r, p) => r.forEach((v, e) => { if (tied.face[p][e] !== v) wrong++; }));
  assert.equal(wrong, tied.wrong); assert.ok(tied.specks > 0 && wrong < 900 * 0.25);
});

test('images are reduced to a few yarns', () => {
  const w = 20, h = 10, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(i % w < 10 ? [200, 0, 0, 255] : [0, 0, 200, 255], i * 4);
  const { P, palette } = imageToPicture({ w, h, data }, { ends: 10, colours: 2 });
  assert.equal(P.length, 5); assert.equal(new Set(P.flat()).size, 2);
  assert.deepEqual(palette.slice().sort(), ['#0000c8', '#c80000']);
});

test('census: one by one equals the recurrence; twills match the known sequence', () => {
  for (const [a, b] of [[1, 1], [2, 2], [2, 5], [3, 3], [4, 3], [4, 4]]) assert.equal(BigInt(countByTrial(a, b)), heldByFormula(a, b));
  // OEIS A000011 counts necklaces up to reversal and colour swap; ours leave out shorter repeats and solid colour
  const own = n => (n === 1 ? 1 : twillList(n).length), all = n => range(n).map(i => i + 1).filter(d => n % d === 0).reduce((s, d) => s + own(d), 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(all), [1, 2, 2, 4, 4, 8, 9, 18, 23, 44]);
});

test('yarn plan: sett follows the weave, and the sums add up', () => {
  const y = 8000, plain = fullestSett(cloth('plain'), y), twill = fullestSett(cloth('twill 2/2'), y);
  assert.ok(Math.abs(twill / plain - 4 / 3) < 1e-9); // R/(R+I): 2/4 against 4/6
  assert.ok(Math.abs(fullestSett(cloth('doubleweave'), y) / plain - 2) < 1e-9);
  const r = plan(fromSpec('houndstooth'), { width: 40, length: 100, yarn: y, shrink: 0, takeup: 0, waste: 0, sett: 10 });
  assert.equal(r.ends, 400); assert.equal(r.picks, 1000);
  assert.ok(Math.abs(r.metres - (400 * 1 + 1000 * 0.4)) < 1e-6);
  assert.equal(r.heddles.reduce((a, b) => a + b), 400);
  assert.throws(() => plan(fromSpec('plain'), { width: 40, yarn: y }), /length is needed/);
});

test('rendering: sizes, and top threads show their own colour', () => {
  const im = renderCloth(parseGrid('#.\n.#'), ['#ff0000', '#ff0000'], ['#0000ff', '#0000ff'], { px: 11 });
  const at = (x, y) => [...im.data.slice((y * im.w + x) * 4, (y * im.w + x) * 4 + 3)];
  assert.deepEqual([im.w, im.h], [22, 22]);
  assert.ok(at(5, 5)[0] > 150 && at(5, 5)[2] === 0); assert.ok(at(16, 5)[2] > 150 && at(16, 5)[0] === 0);
  assert.match(draftSVG(tileDraft(draftFromCloth(parseGrid('#.\n.#'), { title: 'a<b' }), 2, 2)), /a&lt;b/);
});
