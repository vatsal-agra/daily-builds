// Feature-by-feature verification (Phase 5). Every planned feature has at least one test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { speak, sing, parseSong, analyze, transcribe, encodeWav, decodeWav, G2P, VOICES } from '../src/index.js';
import { noteHz } from '../src/sing.js';
import { fft, lpc, formants, pitchTrack, spectrogram, renderSpectrogram } from '../src/analysis.js';
import { encodePng } from '../src/png.js';
import { LEXICON } from '../src/lexicon.js';
import { letterToSound, RULE_COUNT } from '../src/lts.js';
import { cardinal, ordinal, year, fraction } from '../src/numbers.js';
import { serve } from '../bin/glottis.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'bin', 'glottis.js');
const CMUDICT = '/usr/local/lib/python3.13/site-packages/pocketsphinx/model/en-us/cmudict-en-us.dict';
const hasDict = fs.existsSync(CMUDICT);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glottis-test-'));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: tmp });
const meanF0 = (x, sr = 16000) => { const v = pitchTrack(x, sr).filter((p) => p.f0 > 0).map((p) => p.f0); return v.reduce((a, b) => a + b, 0) / v.length; };
const vowelOf = (r, ph) => r.segs.find((s) => s.ph === ph);

// ---------------------------------------------------------------- numbers
test('numbers: cardinals, ordinals, years, fractions', () => {
  assert.equal(cardinal('0').join(' '), 'zero');
  assert.equal(cardinal('1000000').join(' '), 'one million');
  assert.equal(cardinal('101').join(' '), 'one hundred one');
  assert.equal(ordinal('12').join(' '), 'twelfth');
  assert.equal(ordinal('23').join(' '), 'twenty third');
  assert.equal(ordinal('40').join(' '), 'fortieth');
  assert.equal(year('1905').join(' '), 'nineteen oh five');
  assert.equal(year('2005').join(' '), 'two thousand five');
  assert.equal(year('1900').join(' '), 'nineteen hundred');
  assert.equal(fraction('1', '2').join(' '), 'one half');
  assert.equal(fraction('2', '3').join(' '), 'two thirds');
});

// ---------------------------------------------------------------- G2P
test('lexicon entries agree with CMUdict (catches typos)', { skip: !hasDict && 'CMUdict not installed' }, () => {
  const dict = new Map();
  for (const line of fs.readFileSync(CMUDICT, 'utf8').split('\n')) {
    const m = /^([a-z'.]+)(\(\d+\))?\s+(.+)$/.exec(line.trim());
    if (m) (dict.get(m[1]) || dict.set(m[1], []).get(m[1])).push(m[3]);
  }
  const strip = (p) => p.replace(/\d/g, '');
  const bad = [];
  for (const [w, pron] of LEXICON) {
    const refs = dict.get(w);
    if (!refs) continue;
    if (!refs.includes(strip(pron))) bad.push(`${w}: ${pron} vs ${refs.join(' | ')}`);
  }
  // a few deliberate choices differ from CMUdict's first variants (e.g. reduced vowels)
  assert.ok(bad.length <= 12, `lexicon mismatches:\n${bad.join('\n')}`);
});

test('letter-to-sound rules: ≥ 60 % word accuracy on 3 000 common words', { skip: !hasDict && 'CMUdict not installed' }, () => {
  const dict = new Map();
  for (const line of fs.readFileSync(CMUDICT, 'utf8').split('\n')) {
    const m = /^([a-z']+)(\(\d+\))?\s+(.+)$/.exec(line.trim());
    if (m) (dict.get(m[1]) || dict.set(m[1], []).get(m[1])).push(m[3]);
  }
  const words = fs.readFileSync(path.join(HERE, 'data', 'common-words.txt'), 'utf8').split('\n').filter((w) => dict.has(w));
  const norm = (p) => ({ AX: 'AH', IX: 'IH', AXR: 'ER' }[p] || p);
  let ok = 0;
  for (const w of words) if (dict.get(w).includes(letterToSound(w).map((x) => norm(x.ph)).join(' '))) ok++;
  const acc = ok / words.length;
  assert.ok(acc >= 0.6, `accuracy ${acc}`);
  assert.ok(RULE_COUNT > 300);
});

test('user lexicon (CMUdict format) overrides built-in pronunciations', () => {
  const g = new G2P(';;; comment\nGLOTTIS  G L OW1 T IH0 S\nTOMATO  T AH0 M AA1 T OW2\nTOMATO(2)  T AH0 M EY1 T OW2\n');
  assert.equal(g.pronounce('glottis').source, 'user');
  assert.equal(g.pronounce('tomato').phones.map((p) => p.ph).join(' '), 'T AX M AA T OW');
  const r = speak('tomato', { g2p: g });
  assert.ok(r.segs.some((s) => s.ph === 'AA'));
});

// ---------------------------------------------------------------- markup (S3)
test('markup: emphasis lengthens and raises the accented vowel', () => {
  const plain = speak('I want the red one.'), emph = speak('I want the *red* one.');
  assert.ok(vowelOf(emph, 'EH').dur > vowelOf(plain, 'EH').dur * 1.2);
  assert.equal(analyze('I want the *red* one.').phrases[0].words[3].emph, true);
});

test('markup: rate, pitch, pause, literal phonemes, reset', () => {
  const a = speak('one two three four'), b = speak('[[rate 2]] one two three four');
  assert.ok(b.speechMs < a.speechMs * 0.65);
  const hi = speak('[[pitch 1.5]] hello there friend');
  assert.ok(meanF0(hi.samples) > meanF0(speak('hello there friend').samples) * 1.35);
  const p = speak('one [[pause 800]] two');
  assert.ok(p.segs.some((s) => s.ph === '_' && s.dur >= 799));
  assert.deepEqual(transcribe('{K AE1 T}')[0].words[0].arpabet, 'K AE1 T');
  const reset = speak('[[rate 2]] one [[reset]] two');
  assert.ok(reset.segs.filter((s) => s.ph === 'UW')[0].dur > reset.segs.filter((s) => s.ph === 'AH')[0].dur);
  assert.throws(() => speak('[[rate 9]] x'), /rate/);
  assert.throws(() => speak('[[shout]] x'), /unknown markup/);
  assert.throws(() => speak('{QQ}'), /unknown phoneme/);
});

// ---------------------------------------------------------------- voices (S4)
test('voices: measured F0 and formants follow each preset', () => {
  const text = 'Ah, a father saw our mama.';
  const m = speak(text, { voice: 'male' }), f = speak(text, { voice: 'female' }), c = speak(text, { voice: 'child' }), g = speak(text, { voice: 'giant' });
  const fm = meanF0(m.samples), ff = meanF0(f.samples), fc = meanF0(c.samples), fg = meanF0(g.samples);
  assert.ok(fg < fm && fm < ff && ff < fc, `F0 order giant ${fg} < male ${fm} < female ${ff} < child ${fc}`);
  assert.ok(Math.abs(ff / fm - VOICES.female.f0 / VOICES.male.f0) < 0.25);
  // whisper: no periodicity
  const w = speak(text, { voice: 'whisper' });
  const voicedW = pitchTrack(w.samples, 16000).filter((p) => p.f0 > 0).length;
  const voicedM = pitchTrack(m.samples, 16000).filter((p) => p.f0 > 0).length;
  assert.ok(voicedW < voicedM * 0.2, `whisper voiced frames ${voicedW} vs ${voicedM}`);
  // robot: monotone
  const r = speak('Is this a question?', { voice: 'robot' });
  const rf = pitchTrack(r.samples, 16000).filter((p) => p.f0 > 0).map((p) => p.f0);
  assert.ok(Math.max(...rf) - Math.min(...rf) < 12, 'robot is monotone');
  assert.throws(() => speak('x', { voice: 'alien' }), /unknown voice/);
});

// ---------------------------------------------------------------- singing (S6)
test('singing: sung pitch tracks the notes', () => {
  const r = sing('bpm 60\nla:A3:1 la:E4:1 la:A4:1');
  const tr = pitchTrack(r.samples, 16000).filter((p) => p.f0 > 0);
  const at = (ms) => tr.reduce((b, p) => (Math.abs(p.t - ms) < Math.abs(b.t - ms) ? p : b)).f0;
  // syllables start at 150 ms, one second each
  for (const [ms, hz] of [[650, 220], [1650, 329.6], [2650, 440]]) assert.ok(Math.abs(at(ms) - hz) / hz < 0.04, `${at(ms)} vs ${hz}`);
  assert.ok(Math.abs(noteHz('C4') - 261.63) < 0.01);
  assert.ok(Math.abs(noteHz('Bb3') - 233.08) < 0.01);
});

test('singing: parser handles multi-syllable words, rests, literals and reports errors', () => {
  const s = parseSong('# c\nbpm 120\ntwinkle:C4,G4:1,2 rest:1 {L AA1}:A4:1');
  assert.equal(s.bpm, 120);
  assert.equal(s.items.length, 3);
  assert.equal(s.items[1].word, null);
  const r = sing(fs.readFileSync(path.join(HERE, '..', 'examples', 'twinkle.song'), 'utf8'));
  assert.ok(r.durationMs > 8000);
  assert.throws(() => parseSong('la:H4:1'), /bad note/);
  assert.throws(() => parseSong('la:C4'), /word:NOTE:BEATS/);
  assert.throws(() => parseSong('rest:1'), /no sung words/);
  assert.throws(() => parseSong('bpm 1000\nla:C4:1'), /tempo/);
});

// ---------------------------------------------------------------- analysis (S1)
test('analysis: FFT matches a direct DFT; LPC finds a known resonance; pitch of a pulse train', () => {
  const N = 64, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1);
  const x = Float64Array.from(re);
  fft(re, im);
  for (const k of [0, 5, 11, 31]) {
    let dr = 0, di = 0;
    for (let n = 0; n < N; n++) { dr += x[n] * Math.cos(2 * Math.PI * k * n / N); di -= x[n] * Math.sin(2 * Math.PI * k * n / N); }
    assert.ok(Math.abs(dr - re[k]) < 1e-9 && Math.abs(di - im[k]) < 1e-9);
  }
  // a pulse train through one resonator at 1000 Hz
  const fs2 = 16000, r = Math.exp(-Math.PI * 80 / fs2), b = 2 * r * Math.cos(2 * Math.PI * 1000 / fs2), c = -r * r;
  const y = new Float32Array(4000);
  let y1 = 0, y2 = 0;
  for (let i = 0; i < y.length; i++) { const v = (i % 160 === 0 ? 1 : 0) + b * y1 + c * y2; y2 = y1; y1 = v; y[i] = v; }
  const fm = formants(y.subarray(800, 1312), fs2, { order: 8 });
  assert.ok(fm.some((f) => Math.abs(f.freq - 1000) < 40), JSON.stringify(fm));
  assert.ok(Math.abs(meanF0(y) - 100) < 3);
  assert.throws(() => fft(new Float64Array(6), new Float64Array(6)), /power of two/);
  assert.equal(lpc(new Float64Array(100), 4).err, 0);
});

test('analysis: spectrogram + PNG encoder produce a valid image', () => {
  const r = speak('hello');
  const img = renderSpectrogram(spectrogram(r.samples, 16000), { height: 64 });
  const png = encodePng(img);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), img.width);
  assert.equal(png.readUInt32BE(20), 64);
});

// ---------------------------------------------------------------- WAV
test('WAV: encode/decode round trip and foreign formats', () => {
  const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.5);
  const { samples, sampleRate } = decodeWav(encodeWav(x, 22050));
  assert.equal(sampleRate, 22050);
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(samples[i] - x[i]) < 1e-4);
  // 8-bit stereo, hand-built
  const b = Buffer.alloc(44 + 4);
  b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(4, 40); b[44] = 255; b[45] = 255; b[46] = 0; b[47] = 0;
  const d = decodeWav(b);
  assert.equal(d.samples.length, 2);
  assert.ok(d.samples[0] > 0.9 && d.samples[1] < -0.9);
  assert.throws(() => decodeWav(Buffer.from('nope')), /not a WAV/);
});

// ---------------------------------------------------------------- CLI & server (S2)
test('CLI: say / phonemes / sing / analyze / spectrogram / voices', () => {
  let r = cli('say', 'Testing one two three.', '-o', 'a.wav', '--voice', 'female', '--rate', '1.2');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.statSync(path.join(tmp, 'a.wav')).size > 20000);
  r = cli('phonemes', 'Hello world', '--json');
  assert.equal(JSON.parse(r.stdout)[0].words[0].arpabet, 'HH AH0 L OW1');
  r = cli('sing', 'la:C4:1 la:E4:1', '-o', 's.wav');
  assert.equal(r.status, 0, r.stderr);
  r = cli('analyze', 'a.wav', '--json');
  const rep = JSON.parse(r.stdout);
  assert.ok(rep.f0.mean > 160 && rep.f0.mean < 260, `female mean F0 ${rep.f0.mean}`);
  r = cli('spectrogram', '--wav', 'a.wav', '-o', 'a.png');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(tmp, 'a.png')));
  r = cli('voices');
  assert.match(r.stdout, /whisper/);
  r = cli('frobnicate');
  assert.equal(r.status, 1);
  assert.match(cli('--help').stdout, /usage:/);
  const st = spawnSync(process.execPath, [CLI, 'say', '-o', 'b.wav'], { input: 'from standard input', encoding: 'utf8', cwd: tmp });
  assert.equal(st.status, 0, st.stderr);
});

test('playground server: serves web/ and src/, refuses everything else', async () => {
  const srv = serve(0, { quiet: true });
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const page = await fetch(base + '/web/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Glottis/);
    const js = await fetch(base + '/src/index.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(base + '/package.json')).status, 404);
    assert.equal((await fetch(base + '/src/%2e%2e/package.json')).status, 404);
    assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 302);
  } finally { srv.close(); }
});

test('robustness: empty, punctuation-only and emoji text produce no speech but no crash', () => {
  for (const t of ['', '   ', '...!?', '🙂🙂', '"" ()']) {
    const r = speak(t);
    assert.equal(r.words.length, 0);
    for (const x of r.samples) assert.ok(Number.isFinite(x));
  }
  assert.throws(() => speak('x'.repeat(20001)), /too long/);
  assert.throws(() => speak('hi', { rate: 'fast' }), /rate must be a number/);
  assert.throws(() => speak('hi', { sampleRate: 12345 }), /unsupported sample rate/);
});
