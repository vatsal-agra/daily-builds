// Glottis public API.
//
//   import { speak } from './src/index.js';
//   const { samples, sampleRate } = speak('Hello, world!', { voice: 'female' });

import { normalize } from './normalize.js';
import { G2P, spell, addSibilantSuffix } from './g2p.js';
import { FUNCTION_WORDS, WEAK_FORMS } from './lexicon.js';
import { parseArpabet, isVowel, toArpabet, PAUSE } from './phonemes.js';
import { durations, intonation } from './prosody.js';
import { makeFrames } from './tracks.js';
import { synthesize, normalize as normalizeLevel, FRAME_MS, rng } from './klatt.js';
import { getVoice } from './voices.js';

export { normalize } from './normalize.js';
export { G2P } from './g2p.js';
export { VOICES, getVoice } from './voices.js';
export { encodeWav, decodeWav } from './wav.js';
export { toArpabet } from './phonemes.js';
export { sing, parseSong } from './sing.js';

const defaultG2P = new G2P();
const MAX_CHARS = 20000;
const MAX_AUDIO_MS = 30 * 60 * 1000;

/**
 * Text → linguistic analysis: phrases with words, phones and sources.
 */
export function analyze(text, opts = {}) {
  const g2p = opts.g2p || defaultG2P;
  if (String(text ?? '').length > MAX_CHARS) throw new Error(`text too long (${String(text).length} chars; limit ${MAX_CHARS})`);
  const { phrases } = normalize(text);
  for (const ph of phrases) {
    ph.words.forEach((w, i) => {
      if (w.phones) { w.source = w.source || 'literal'; return; }
      if (w.spell) {
        w.phones = spell(w.text);
        if (w.plural) w.phones = addSibilantSuffix(w.phones);
        w.source = 'spelled';
        return;
      }
      // a function word stranded at the end of a phrase keeps its full form ("looking AT")
      const stranded = i === ph.words.length - 1 && ph.words.length > 1;
      const func = FUNCTION_WORDS.has(w.text) && !w.emph && !stranded;
      w.noAccent = FUNCTION_WORDS.has(w.text) && !w.emph; // full form when stranded, but still unaccented
      w.func = func;
      if (func && WEAK_FORMS[w.text] && opts.weakForms !== false) {
        w.phones = WEAK_FORMS[w.text].split(' ').map(parseArpabet);
        w.source = 'weak';
        return;
      }
      const r = g2p.pronounce(w.text);
      w.phones = r.phones;
      w.source = r.source;
    });
    // "the" before a vowel *sound* → DH IY ("the apple", "the hour", but "the U.S.", "the one")
    ph.words.forEach((w, i) => {
      const nx = ph.words[i + 1];
      if (w.text === 'the' && w.source === 'weak' && nx && nx.phones && nx.phones.length && isVowel(nx.phones[0].ph)) {
        w.phones = [{ ph: 'DH', stress: -1 }, { ph: 'IY', stress: 0 }];
      }
    });
  }
  return { phrases };
}

/**
 * Synthesise speech.
 * opts: {voice, rate (0.5–3), pitch (multiplier), sampleRate, seed, g2p, f0, range}
 * Returns {samples: Float32Array, sampleRate, phrases, segs, f0, frames, durationMs}
 */
export function speak(text, opts = {}) {
  const voice = { ...getVoice(opts.voice || 'male') };
  const rate = clampNum(opts.rate ?? 1, 0.3, 4, 'rate');
  const pitch = clampNum(opts.pitch ?? 1, 0.25, 4, 'pitch');
  const sampleRate = opts.sampleRate ?? 16000;
  if (![8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000].includes(sampleRate)) throw new Error(`unsupported sample rate ${sampleRate}`);
  const { phrases } = analyze(text, opts);
  return renderPhrases(phrases, { ...opts, voice, rate, pitch, sampleRate });
}

/** Render pre-analysed phrases (also used by markup and singing). */
export function renderPhrases(phrases, opts) {
  const { voice, rate, pitch } = opts;
  const nonEmpty = phrases.filter((p) => p.words.some((w) => w.phones && w.phones.length));
  const { segs, words } = durations(nonEmpty, { rate });
  checkLength(segs);
  const f0 = opts.f0Points || intonation(segs, nonEmpty, { f0: (opts.f0 ?? voice.f0) * pitch, range: opts.range ?? voice.range, monotone: voice.monotone });
  return { ...renderSegments(segs, f0, opts), phrases: nonEmpty, words };
}

function checkLength(segs) {
  const totalMs = segs.reduce((a, s) => a + s.dur, 0);
  if (totalMs > MAX_AUDIO_MS) throw new Error(`output would be ${(totalMs / 60000).toFixed(0)} minutes of audio; the limit is ${MAX_AUDIO_MS / 60000} minutes (split the text)`);
  return totalMs;
}

/**
 * Lowest level: timed segments [{ph, dur, stress}] + F0 points [[ms, Hz]] → audio.
 * opts: {voice (object), sampleRate, seed, noiseFloor}
 */
export function renderSegments(segs, f0, opts) {
  const { voice, sampleRate } = opts;
  const totalMs = checkLength(segs);
  const { frames } = makeFrames(segs, f0, voice, FRAME_MS);
  const samples = synthesize(frames, {
    sampleRate, seed: opts.seed ?? 1, jitter: voice.jitter, shimmer: voice.shimmer, source: voice.source,
    fixed: voice.fixed,
  });
  normalizeLevel(samples, 0.89);
  addNoiseFloor(samples, opts.noiseFloor ?? -66, (opts.seed ?? 1) + 7919);
  normalizeLevel(samples, 0.89); // exact peak after the floor is added
  return { samples, sampleRate, segs, f0, frames, durationMs: samples.length * 1000 / sampleRate, speechMs: totalMs };
}

/**
 * Add a faint Gaussian noise floor ("room tone", default −78 dBFS RMS ≈ 4 LSB at 16 bit).
 * Pure digital silence never occurs in real recordings and it breaks the noise-floor
 * estimators of speech front-ends (voice-activity detection, ASR noise removal).
 * Pass noiseFloor: -Infinity to disable.
 */
function addNoiseFloor(samples, db, seed) {
  if (!Number.isFinite(db)) return;
  const amp = Math.pow(10, db / 20);
  const r = rng(seed);
  for (let i = 0; i < samples.length; i++) samples[i] += amp * (r() + r() + r() + r() - 2) * 1.732;
}

function clampNum(x, lo, hi, name) {
  const n = Number(x);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  if (n < lo || n > hi) throw new Error(`${name} must be between ${lo} and ${hi} (got ${n})`);
  return n;
}

/** Human-readable phoneme transcription of text. */
export function transcribe(text, opts = {}) {
  const { phrases } = analyze(text, opts);
  return phrases.map((p) => ({
    boundary: p.boundary, type: p.type,
    words: p.words.map((w) => ({ text: w.text, arpabet: toArpabet(w.phones || []), source: w.source })),
  }));
}

export { isVowel, PAUSE };
