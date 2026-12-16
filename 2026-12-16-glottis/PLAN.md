# Glottis — PLAN

## Concept

Glottis is a **from-scratch text-to-speech engine**: English text goes in, a WAV
file of synthetic speech comes out, with nothing in between except code written
today. No espeak, no neural vocoder, no recorded samples, no dictionaries pulled
from the network at runtime. It is the classic *rule-based formant synthesis*
pipeline (the lineage of MITalk, Klatt's KlattTalk and DECtalk — the voice of
Stephen Hawking), rebuilt in modern JavaScript so the same code runs in Node
(CLI + tests) and in the browser (playground).

```
text ─► normalise ─► tokens ─► G2P ─► phonemes+stress ─► prosody ─► parameter tracks ─► Klatt synth ─► WAV
        numbers,     words,    lexicon   ARPAbet        durations   F1..F6, B1..B6,      cascade/
        dates,       phrase    + letter-                F0 contour  AV, AH, AF, A2..A6,  parallel
        currency     breaks    to-sound                             nasal pole/zero      formant filter
                               rules                                (5 ms frames)        bank
```

## Why it's interesting

The repo has 180+ builds — compilers, codecs, solvers, a perceptual audio codec,
synthesizers, a harmony engine — but **nothing has ever produced speech**. Speech
synthesis is a beautiful cross-section of linguistics and DSP: spelling-to-sound
is a messy rule system with exceptions, prosody is timing and melody, and the
synthesizer is a physical model (a buzzing source filtered by the resonances of
a tube). It is also *measurable*: I can check formants with my own LPC analyser,
pitch with an autocorrelation tracker, letter-to-sound accuracy against the CMU
Pronouncing Dictionary, and — the real test — whether an independent speech
recogniser (CMU PocketSphinx, used only as an offline test oracle) understands
what Glottis says.

## Architecture (JavaScript ES modules, Node ≥ 18, zero runtime dependencies)

| Module | Role |
|---|---|
| `src/normalize.js` | Text normaliser: numbers → words (cardinals, ordinals, decimals, negatives, years, currency, percentages, times), abbreviations, initialisms, punctuation → phrase-break strength, sentence type (statement / yes-no question / wh-question / exclamation) |
| `src/lexicon.js` | Hand-written pronunciation lexicon (ARPAbet with stress) for function words and irregular words |
| `src/lts.js` | NRL-style context-sensitive letter-to-sound rule engine + rule set, syllabifier, stress assignment, vowel reduction |
| `src/g2p.js` | Combines lexicon, suffix morphology (-s/-es/-ed/-ing/-ly/-er…), user lexicon, LTS |
| `src/phonemes.js` | Phoneme inventory: articulatory class, formant/bandwidth targets, source amplitudes, inherent/minimum durations, coarticulation ranks |
| `src/prosody.js` | Klatt (1979) segmental-duration rules; F0 contour (declination + hat-pattern pitch accents + boundary tones + micro-prosody) |
| `src/tracks.js` | Phoneme timeline → 5 ms parameter frames; Holmes-style dominance-ranked boundary values, stop closure/burst/aspiration sub-phases, diphthong glides, locus transitions |
| `src/klatt.js` | Klatt cascade/parallel formant synthesiser: KLGLOTT88-style glottal source, spectral tilt, jitter/shimmer, aspiration & frication noise, nasal pole/zero, 5 cascade + 6 parallel resonators, radiation |
| `src/wav.js` | 16-bit PCM WAV encode/decode |
| `src/analysis.js` | FFT, spectrogram, LPC (autocorrelation + Levinson–Durbin) formant estimator, autocorrelation pitch tracker, spectral centroid |
| `src/markup.js` | Inline markup: `{HH AH0 L OW1}` literal phonemes, `[[rate 1.2]]`, `[[pitch 1.1]]`, `[[pause 400]]`, `*emphasis*` |
| `src/voices.js` | Voice presets (formant scaling, F0, glottal open quotient, breathiness, tilt) |
| `src/index.js` | Public API `speak(text, opts) → {samples, sampleRate, phonemes, frames}` |
| `bin/glottis.js` | CLI: `say`, `phonemes`, `analyze`, `spectrogram`, `voices`, `serve` |
| `web/` | Browser playground served by `glottis serve` |
| `test/` | `node:test` suites |
| `tools/asr_check.py` | Intelligibility harness: decode Glottis output with PocketSphinx (offline) |

## Features

### Required
1. **Text front-end (R1)** — normaliser that turns arbitrary text (numbers,
   money, ordinals, years, times, percentages, abbreviations, initialisms,
   punctuation) into words + phrase structure + sentence type.
2. **Grapheme-to-phoneme (R2)** — lexicon + morphology + a full NRL-style
   letter-to-sound rule system with syllabification and lexical stress, so any
   English word (including made-up ones) gets a pronunciation.
3. **Prosody (R3)** — rule-based segment durations (Klatt 1979: phrase-final
   lengthening, stress, cluster shortening, post-vocalic voicing effects…) and an
   F0 contour (declination, pitch accents, statement fall, question rise,
   continuation rise).
4. **Klatt formant synthesiser (R4)** — a real cascade/parallel formant
   synthesiser driven by coarticulated parameter tracks, writing a WAV file.

### Stretch
5. **Analysis toolkit (S1)** — FFT spectrogram (PNG/SVG output), LPC formant
   tracker and pitch tracker; used to *prove* the synthesiser hits its targets.
6. **Browser playground (S2)** — type text, pick a voice, hear it, see the
   phoneme timeline, F0 curve and live spectrogram; download WAV.
7. **Inline markup + phoneme input (S3)** — `{literal ARPAbet}`, rate/pitch/
   pause controls, `*emphasis*`.
8. **Voice presets (S4)** — male, female, child, whisper, robot, giant.
9. **Intelligibility harness (S5)** — independent speech recogniser
   (PocketSphinx, offline) scores Glottis on a digit-string test and sentences.
10. **Singing mode (S6)** — `sing` a melody: syllables pinned to notes and beats.
