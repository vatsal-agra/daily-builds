// Core end-to-end checks for the four required features.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/normalize.js';
import { G2P } from '../src/g2p.js';
import { speak, transcribe } from '../src/index.js';
import { makeFrames } from '../src/tracks.js';
import { synthesize } from '../src/klatt.js';
import { formants, pitchTrack, spectralCentroid } from '../src/analysis.js';
import { PHONEMES } from '../src/phonemes.js';

const words = (t) => normalize(t).phrases.flatMap((p) => p.words.map((w) => w.text)).join(' ');

test('R1 normaliser: numbers, money, dates, abbreviations, sentence types', () => {
  assert.equal(words('I have 3 cats.'), 'i have three cats');
  assert.equal(words('It costs $3.50.'), 'it costs three dollars and fifty cents');
  assert.equal(words('Born in 1984'), 'born in nineteen eighty four');
  assert.equal(words('the 21st time'), 'the twenty first time');
  assert.equal(words('Dr. Who'), 'doctor who');
  assert.equal(words('at 3:05 pm'), 'at three oh five p m');
  assert.equal(words('1,234,567'), 'one million two hundred thirty four thousand five hundred sixty seven');
  const q = normalize('Are you coming? Where are you?').phrases;
  assert.equal(q[0].type, 'yesno');
  assert.equal(q[1].type, 'wh');
});

test('R2 G2P: lexicon, morphology and letter-to-sound rules all produce pronunciations', () => {
  const g = new G2P();
  assert.equal(g.pronounce('people').source, 'lexicon');
  assert.equal(g.pronounce('thanked').source, 'morph');
  const r = g.pronounce('blorptastic');
  assert.equal(r.source, 'rules');
  assert.ok(r.phones.length >= 8);
  assert.equal(r.phones.filter((p) => p.stress === 1).length, 1, 'exactly one primary stress');
  const t = transcribe('speech')[0].words[0].arpabet;
  assert.equal(t, 'S P IY1 CH');
});

test('R3 prosody: phrase-final lengthening and question rise', () => {
  const a = speak('cat dog.');
  const cat = a.segs.find((s) => s.ph === 'AE'), dog = a.segs.find((s) => s.ph === 'AA');
  assert.ok(dog.dur > cat.dur * 1.2, `final vowel ${dog.dur} vs non-final ${cat.dur}`);
  const st = speak('You are going home.'), qu = speak('You are going home?');
  const endHz = (r) => r.f0[r.f0.length - 1][1];
  assert.ok(endHz(qu) > endHz(st) * 1.4, `question ends ${endHz(qu)} Hz vs statement ${endHz(st)} Hz`);
});

test('R4 synthesiser: sustained vowels hit their formant targets (LPC re-analysis)', () => {
  for (const ph of ['IY', 'AA', 'UW', 'AE']) {
    const { frames } = makeFrames([{ ph, dur: 400, stress: 1 }], [[0, 100]], { tl: 0, oq: 0.5 });
    const x = synthesize(frames, { sampleRate: 16000, jitter: 0, shimmer: 0 });
    const fm = formants(x.subarray(2400, 2400 + 512), 16000);
    const target = PHONEMES[ph].f;
    for (let i = 0; i < 2; i++) {
      const near = fm.reduce((b, f) => (Math.abs(f.freq - target[i]) < Math.abs(b - target[i]) ? f.freq : b), Infinity);
      assert.ok(Math.abs(near - target[i]) / target[i] < 0.12, `${ph} F${i + 1}: measured ${near.toFixed(0)} vs ${target[i]}`);
    }
  }
});

test('R4 synthesiser: pitch follows the F0 contour, fricatives have the right spectra', () => {
  const { frames } = makeFrames([{ ph: 'AA', dur: 500, stress: 1 }], [[0, 100], [500, 200]]);
  const x = synthesize(frames, { sampleRate: 16000, jitter: 0, shimmer: 0 });
  const tr = pitchTrack(x, 16000).filter((p) => p.f0 > 0);
  const at = (ms) => tr.reduce((b, p) => (Math.abs(p.t - ms) < Math.abs(b.t - ms) ? p : b)).f0;
  assert.ok(Math.abs(at(125) - 125) < 10, `F0 @125ms ${at(125)}`);
  assert.ok(Math.abs(at(375) - 175) < 12, `F0 @375ms ${at(375)}`);
  const cen = (ph) => {
    const { frames: fr } = makeFrames([{ ph, dur: 300, stress: -1 }], [[0, 100]]);
    return spectralCentroid(synthesize(fr, { sampleRate: 16000 }).subarray(1600, 3200), 16000);
  };
  assert.ok(cen('S') > cen('SH') + 800, `S ${cen('S')} vs SH ${cen('SH')}`);
});

test('end-to-end: speak() returns finite, normalised, deterministic audio', () => {
  const a = speak('Hello world, this is Glottis.');
  const b = speak('Hello world, this is Glottis.');
  assert.ok(a.samples.length > 16000);
  let peak = 0;
  for (let i = 0; i < a.samples.length; i++) { assert.ok(Number.isFinite(a.samples[i])); peak = Math.max(peak, Math.abs(a.samples[i])); assert.equal(a.samples[i], b.samples[i]); }
  assert.ok(peak > 0.5 && peak <= 1);
});
