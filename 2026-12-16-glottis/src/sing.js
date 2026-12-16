// Singing mode: words pinned to notes and beats.
//
// Song format (whitespace-separated tokens, newlines are phrase breaths):
//     word:NOTE:BEATS          twin-kle:C4,C4:1,1   {T W IH1 NG K AH0 L}:C4,C4:1,1   rest:2  (or -:2)
// NOTE is scientific pitch (C4 = middle C, A4 = 440 Hz) with optional # or b.
// When a word has more syllables than notes the last note/beat repeats.
// "#" starts a comment; a line "bpm 100" or "tempo 100" sets the tempo.

import { G2P, parsePhonemeString } from './g2p.js';
import { PHONEMES, PAUSE, isVowel } from './phonemes.js';
import { syllabify } from './prosody.js';
import { getVoice } from './voices.js';
import { renderSegments } from './index.js';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A4" → 440, "C#5" → 554.37. Throws on bad input. */
export function noteHz(note) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(note).trim());
  if (!m) throw new Error(`bad note "${note}" (use e.g. C4, F#3, Bb4)`);
  const midi = 12 * (Number(m[3]) + 1) + PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  if (midi < 24 || midi > 96) throw new Error(`note "${note}" is outside C1–C7`);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Parse song text → {bpm, items:[{word|null, notes:[Hz], beats:[n], breath}]} */
export function parseSong(text, defaultBpm = 100) {
  let bpm = defaultBpm;
  const items = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((raw, ln) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const t = /^(bpm|tempo)\s+(\d+(\.\d+)?)$/i.exec(line);
    if (t) {
      bpm = Number(t[2]);
      if (bpm < 20 || bpm > 400) throw new Error(`line ${ln + 1}: tempo must be 20–400 bpm`);
      return;
    }
    // tokens: {literal}:..., or word:...; braces may contain spaces
    const toks = line.match(/\{[^}]*\}(?::[^\s]+)?|[^\s]+/g) || [];
    for (const tok of toks) {
      const parts = tok.startsWith('{') ? [tok.slice(0, tok.indexOf('}') + 1), ...tok.slice(tok.indexOf('}') + 2).split(':').filter((x) => x !== '')] : tok.split(':');
      const where = `line ${ln + 1}, "${tok}"`;
      if (/^(rest|-|_)$/i.test(parts[0])) {
        const beats = Number(parts[parts.length - 1]);
        if (parts.length < 2 || !(beats > 0)) throw new Error(`${where}: a rest needs a beat count, e.g. rest:1`);
        items.push({ word: null, notes: [], beats: [beats] });
        continue;
      }
      if (parts.length !== 3) throw new Error(`${where}: expected word:NOTE:BEATS`);
      const notes = parts[1].split(',').map((n) => { try { return noteHz(n); } catch (e) { throw new Error(`${where}: ${e.message}`); } });
      const beats = parts[2].split(',').map(Number);
      if (beats.some((b) => !(b > 0) || b > 64)) throw new Error(`${where}: beats must be positive numbers`);
      items.push({ word: parts[0], notes, beats });
    }
    if (items.length) items[items.length - 1].breath = true;
  });
  if (!items.some((i) => i.word)) throw new Error('song has no sung words');
  return { bpm, items };
}

/**
 * Sing a song. opts: {voice, bpm (default from file or 100), sampleRate, transpose (semitones), vibrato (0–1)}
 */
export function sing(text, opts = {}) {
  const { bpm, items } = parseSong(text, opts.bpm ?? 100);
  const voice = { ...getVoice(opts.voice || 'male') };
  const g2p = opts.g2p || new G2P();
  const beatMs = 60000 / (opts.bpm ?? bpm);
  const transpose = Math.pow(2, (opts.transpose ?? 0) / 12);
  const vib = opts.vibrato ?? 1;
  const segs = [{ ph: PAUSE, dur: 150, stress: -1 }];
  const f0 = [];
  let t = 150;
  for (const it of items) {
    if (!it.word) { segs.push({ ph: PAUSE, dur: it.beats[0] * beatMs, stress: -1 }); t += it.beats[0] * beatMs; continue; }
    const phones = it.word.startsWith('{')
      ? parsePhonemeString(it.word.slice(1, -1))
      : g2p.pronounce(it.word.replace(/[-]/g, '')).phones;
    if (!phones.length) continue;
    const syl = syllabify(phones);
    const nSyl = Math.max(...syl) + 1;
    for (let k = 0; k < nSyl; k++) {
      const hz = it.notes[Math.min(k, it.notes.length - 1)] * transpose;
      const span = it.beats[Math.min(k, it.beats.length - 1)] * beatMs;
      const sp = phones.filter((_, i) => syl[i] === k);
      // consonants keep near-inherent durations; the vowel absorbs the rest of the note
      const cons = sp.filter((p) => !isVowel(p.ph)).map((p) => Math.min(PHONEMES[p.ph].inh * 0.8, span * 0.25 / Math.max(1, sp.length - 1)));
      const consMs = cons.reduce((a, b) => a + b, 0);
      const vMs = Math.max(40, span - consMs);
      let ci = 0;
      const t0 = t;
      for (const p of sp) {
        const dur = isVowel(p.ph) ? vMs : cons[ci++];
        segs.push({ ph: p.ph, dur, stress: isVowel(p.ph) ? 1 : -1, wordIdx: 0, syl: k });
        t += dur;
      }
      // pitch: a 30 ms glide into the note, then vibrato (5.5 Hz, ±1.5 %) after 180 ms
      f0.push([t0, hz]);
      for (let tm = t0 + 30; tm < t; tm += 20) {
        const into = tm - t0;
        const depth = into > 180 ? Math.min(1, (into - 180) / 200) * 0.015 * vib : 0;
        f0.push([tm, hz * (1 + depth * Math.sin(2 * Math.PI * 5.5 * into / 1000))]);
      }
      f0.push([t - 1, hz]);
    }
    if (it.breath) { segs.push({ ph: PAUSE, dur: 60, stress: -1 }); t += 60; }
  }
  segs.push({ ph: PAUSE, dur: 250, stress: -1 });
  f0.sort((a, b) => a[0] - b[0]);
  if (!f0.length) throw new Error('song has no sung words');
  f0.unshift([0, f0[0][1]]);
  return renderSegments(segs, f0, { voice, sampleRate: opts.sampleRate ?? 16000, seed: opts.seed ?? 1 });
}
