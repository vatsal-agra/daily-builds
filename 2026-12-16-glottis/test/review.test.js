// Regression tests: one per issue in REVIEW.md. A green run = "zero listed issues".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalize } from '../src/normalize.js';
import { speak, transcribe } from '../src/index.js';
import { G2P } from '../src/g2p.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'glottis.js');
const W = (t) => normalize(t).phrases.flatMap((p) => p.words.map((w) => w.text)).join(' ');
const arp = (t) => transcribe(t).flatMap((p) => p.words.map((w) => w.arpabet));
const bandShare = (x, sr, lo, hi) => {
  // energy share in [lo,hi) Hz via Goertzel-free DFT on 512-sample blocks
  const N = 512; let inBand = 0, tot = 0;
  for (let o = 0; o + N <= x.length; o += N * 4) {
    for (let k = 1; k < N / 2; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < N; n++) { const a = 2 * Math.PI * k * n / N; re += x[o + n] * Math.cos(a); im -= x[o + n] * Math.sin(a); }
      const p = re * re + im * im, f = k * sr / N;
      tot += p; if (f >= lo && f < hi) inBand += p;
    }
  }
  return inBand / tot;
};

test('#1 digital silence: output carries a noise floor (recognisers need one)', () => {
  const r = speak('pat.');
  let silentRun = 0, maxRun = 0;
  for (const x of r.samples) { silentRun = x === 0 ? silentRun + 1 : 0; maxRun = Math.max(maxRun, silentRun); }
  assert.ok(maxRun < 50, `longest run of exact zeros: ${maxRun}`);
});

test('#2 stranded function words keep their strong form', () => {
  assert.deepEqual(arp('What are you looking at?').slice(-1), ['AE1 T']);
  assert.deepEqual(arp('Who is it for?').slice(-1), ['F AO1 R']);
});

test('#3-#6 decades, plural initialisms, camelCase, lone letters', () => {
  assert.equal(W('The 1990s'), 'the nineteen nineties');
  assert.deepEqual(arp('TVs').join(' '), 'T IY1 V IY1 Z');
  assert.equal(W('iPhones'), 'i phones');
  assert.equal(arp('y')[0], 'W AY1');
  assert.equal(W('McDonald'), 'mcdonald');
});

test('#7 "the" before a vowel sound, not a vowel letter', () => {
  const t = transcribe('the apple and the U.S.')[0].words;
  assert.equal(t[0].arpabet, 'DH IY0');
  assert.equal(t[3].arpabet, 'DH AH0');
});

test('#8 #9 stress prefix heuristic and compound splitter', () => {
  const g = new G2P();
  assert.equal(g.pronounce('apple').phones.find((p) => p.stress === 1).ph, 'AE');
  assert.equal(g.pronounce('nowhere').phones[1].ph, 'OW');
});

test('#10 low sample rates: no energy pile-up near Nyquist', () => {
  for (const voice of ['male', 'female', 'child']) {
    const r = speak('Ah, a father saw our mama.', { voice, sampleRate: 8000, noiseFloor: -Infinity });
    assert.ok(bandShare(r.samples, 8000, 3000, 4000) < 0.05, `${voice} @8k`);
    const r2 = speak('Ah, a father saw our mama.', { voice, sampleRate: 11025, noiseFloor: -Infinity });
    assert.ok(bandShare(r2.samples, 11025, 4000, 5513) < 0.05, `${voice} @11k`);
  }
});

test('#13-#16 accents, vulgar fractions, superscripts, hyphen chains', () => {
  assert.equal(W('café naïve Zürich straße'), 'cafe naive zurich strasse');
  assert.equal(W('3½ cups'), 'three and one half cups');
  assert.equal(W('10²'), 'ten squared');
  assert.equal(W('2026-12-16'), 'december sixteenth twenty twenty six');
  assert.ok(!W('pages 4-5-6 and 1-800-555-1212 and x-5').includes('minus'));
});

test('#17 comma lists of digits are not merged', () => {
  assert.equal(W('1,2,3'), 'one two three');
  assert.equal(W('1,234'), 'one thousand two hundred thirty four');
});

test('#18 money edge cases', () => {
  assert.equal(W('$0.00'), 'zero dollars');
  assert.equal(W('-$5'), 'minus five dollars');
  assert.equal(W('$.50'), 'fifty cents');
  assert.equal(W('.5'), 'point five');
});

test('#19 #20 acronyms in mixed and all-caps text; OK', () => {
  assert.equal(W('FBI CIA NASA'), 'f b i c i a nasa');
  assert.equal(W('IT IS OK'), 'it is ok');
  assert.equal(arp('ok')[0], 'OW2 K EY1');
});

test('#21 a.m. is spelled', () => {
  assert.deepEqual(arp('3 a.m.').slice(1), ['EY1', 'EH1 M']);
});

test('#22 sentence-final abbreviation keeps the sentence boundary', () => {
  const p = normalize('He lives on Main St. He is nice. Dr. Who came.').phrases;
  assert.equal(p.length, 3);
  assert.equal(p[0].boundary, 'period');
});

test('#23 slashed dates vs fractions', () => {
  assert.equal(W('12/25'), 'december twenty fifth');
  assert.equal(W('3/4'), 'three quarters');
});

test('#24 strict CLI validation', () => {
  for (const args of [['say', 'hi', '--rate', ''], ['say', 'hi', '--rate', '0x2'], ['say', 'hi', '--seed', 'abc'], ['say', 'hi', '-o', '']]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /glottis:/);
  }
  const e = spawnSync(process.execPath, [CLI, 'phonemes'], { input: '', encoding: 'utf8' });
  assert.equal(e.status, 1);
});

test('#25 audio length matches reported duration at fractional frame sizes; exact peak', () => {
  for (const sr of [11025, 22050, 44100]) {
    const r = speak('Hello there.', { sampleRate: sr });
    assert.ok(Math.abs(r.samples.length - r.durationMs * sr / 1000) < 1);
    let pk = 0; for (const x of r.samples) pk = Math.max(pk, Math.abs(x));
    assert.ok(Math.abs(pk - 0.89) < 1e-6);
  }
});

test('#26 huge inputs: fast or a clear error, never a multi-GB allocation', () => {
  assert.throws(() => speak('1'.repeat(19990)), /limit is 30 minutes/);
  const t = Date.now();
  speak('The cat sat. '.repeat(150));
  assert.ok(Date.now() - t < 5000);
});

test('#27 CLI survives a closed pipe (EPIPE)', () => {
  const out = execFileSync('bash', ['-c', `node ${CLI} phonemes "one two three four five six seven" | head -1; echo "rc=\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
  assert.match(out, /rc=0/);
});
