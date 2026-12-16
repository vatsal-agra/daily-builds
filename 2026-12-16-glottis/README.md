# Glottis — a from-scratch text-to-speech engine

Glottis turns English text into speech with no speech library, no recorded voice and no
neural network. It is a classic **rule-based formant synthesiser**, the lineage of
MITalk, KlattTalk and DECtalk (Stephen Hawking's voice), rebuilt in dependency-free
JavaScript. The same code runs in Node (CLI and tests) and in the browser (playground).

```
text ─► normalise ─► G2P ─────────────► prosody ──────────────► parameter tracks ─► Klatt synthesiser ─► WAV
        $3.50 →      lexicon + 360     Klatt 1979 durations,    5 ms frames,         cascade/parallel
        "three       NRL-style rules   hat-pattern F0, question  coarticulated        formant filter bank,
        dollars…"    + stress          rise, micro-prosody       formant transitions  glottal source + noise
```

Listen: [`samples/`](samples/) has male and female voices, a question, the markup demo and a
sung *Twinkle Twinkle*. [`samples/question.png`](samples/question.png) is a spectrogram
with the measured F0 track; the question rise is visible at the end.

## Run it

Node ≥ 18. There is nothing to install.

```sh
node bin/glottis.js say "Hello, world. Is this thing on?" -o hello.wav
node bin/glottis.js say -f story.txt -v female -r 1.1 -o story.wav     # or pipe text on stdin
node bin/glottis.js phonemes "Dr. Smith paid \$3.50 on Jan. 5th, 1984."
node bin/glottis.js sing -f examples/twinkle.song -o twinkle.wav --transpose 3
node bin/glottis.js spectrogram "Is it raining?" -o q.png        # or --wav file.wav
node bin/glottis.js analyze twinkle.wav                         # F0, level, LPC formants
node bin/glottis.js voices
node bin/glottis.js serve                                       # playground: http://localhost:8080/
npm test                                                        # 38 tests
./demo.sh --asr                                                 # every feature + intelligibility
```

API:

```js
import { speak, sing, transcribe, encodeWav } from './src/index.js';
const { samples, sampleRate } = speak('Hello *there*!', { voice: 'child', rate: 1.2 });
```

The intelligibility harness additionally needs `pip install pocketsphinx`. That package
bundles an offline English model and CMUdict. With CMUdict present, two extra tests
cross-check the lexicon and the letter-to-sound rules against it; without it they skip.

## Features

### Required
1. **Text normaliser.** It handles:
   - cardinals, ordinals and decimals
   - negatives, years and decades ("1990s")
   - money (`$`, `£`, `€`, cents, "$2 million"), percentages, times, `am`/`pm`
   - fractions, including `½` and `3/4`; dates (`12/25`, ISO `2026-12-16`)
   - phone-number digit groups, `²`
   - abbreviations, including context-sensitive "St." (Saint/Street)
   - initialisms vs pronounceable acronyms; plural initialisms ("TVs"); camelCase ("iPhone")
   - accented letters (café → cafe)
   - phrase breaks, and sentence type (statement, yes/no question, wh-question, exclamation)
2. **Grapheme-to-phoneme.** It has four parts:
   - a 456-word hand-written lexicon (function words, irregulars and number words), cross-checked against CMUdict by a test
   - suffix morphology
   - **360 NRL-style context-sensitive letter-to-sound rules**
   - syllabification and lexical stress assignment (suffix classes, prefix verbs, the Latin stress rule), plus vowel reduction

   Weak forms of function words follow context ("the apple" → DH IY; "looking *at*" keeps its full form). The rules alone get **66 % of 3 000 common words exactly right, with 9 % phone error** against CMUdict.
3. **Prosody.** Segment durations follow Klatt's (1979) eleven rules: phrase-final lengthening, polysyllabic and unstressed shortening, post-vocalic voicing, clusters and aspiration. The F0 contour has:
   - a declining baseline
   - H\* pitch accents on content words, with downstep
   - L-L% statement falls and H-H% yes/no-question rises
   - continuation rises at commas
   - consonantal micro-prosody
4. **Klatt cascade/parallel formant synthesiser.** It has:
   - a KLGLOTT88-style glottal source with spectral tilt, jitter, shimmer and flutter
   - aspiration and frication noise
   - a nasal pole/zero pair
   - 6 cascade and 5 parallel formants
   - stop closures, bursts and voice-onset time
   - dominance-ranked (Holmes) formant transitions with locus equations

   It accepts sample rates from 8 kHz to 48 kHz and renders about 200× faster than real time.

### Stretch (all shipped)
5. **Analysis toolkit.** Radix-2 FFT, spectrograms (PNG via a built-in encoder), LPC formant estimation (Levinson–Durbin plus Durand–Kerner root solving), and an autocorrelation pitch tracker with centre clipping, a zero-crossing voicing gate and octave correction. The tests use it to prove the synthesiser hits its formant and F0 targets.
6. **Browser playground** (`glottis serve`). Type, pick a voice, set rate and pitch, and hear the result. It draws a live spectrogram with the F0 overlay and word boundaries, a playhead and word highlighting, shows the phoneme for each word and where it came from, and offers a WAV download. Light and dark themes; works at phone width.
7. **Inline markup.** `*emphasis*`, `{HH AH0 L OW1}` literal ARPAbet, `[[rate 1.5]]`, `[[pitch 0.8]]`, `[[pause 400]]` and `[[reset]]`.
8. **Voices.** male, female, child, giant, whisper (unvoiced) and robot (monotone impulse source).
9. **Intelligibility harness** (`tools/asr_check.py`). An *independent* recogniser (CMU PocketSphinx, offline, used purely as a test oracle) transcribes Glottis output. Current results:

   | Test | Result |
   |---|---|
   | Sentence WER (20 sentences, 10 of them Harvard) | 46 % |
   | Digit-string WER | 24 % |
   | Closed-set isolated words | 55 % (chance is 1.7 %) |
10. **Singing.** A `word:NOTE:BEATS` song format with multi-syllable note lists, rests, tempo and transposition. Notes get a 30 ms glide and delayed vibrato. The measured sung pitch is within 4 % of each note.

## Verification

- **38 `node:test` tests.** Every feature is covered, plus one regression test per issue in [REVIEW.md](REVIEW.md), the CLI, the HTTP server and CMUdict cross-checks.
- **Mutation check.** I planted 9 bugs (resonator formula, question rise, ordinal table, magic-e rule, markup, note→Hz, whisper, WAV header, duration rule); the tests caught all 9.
- **`./demo.sh --asr`** exercises every feature end to end.

## Why this, today

The ledger has 180+ builds: compilers, codecs, SAT solvers, a perceptual audio codec,
music synthesisers, a harmony engine. **None of them ever talked.** Speech synthesis
combines messy linguistics (English spelling) with clean physics (a buzzing source
filtered by a tube's resonances), and it is fully measurable.

The most interesting moment came from the measurement. The first intelligibility runs
were terrible, and the cause wasn't the voice: perfectly digital silence breaks real
speech front-ends' noise estimation. A −66 dBFS noise floor took sentence WER from 72 %
to 46 %.

## Where a human could take this next

- **Nasals.** The one measured weakness: final nasals in isolated words are heard as stops
  (REVIEW.md lists five failed fixes). Try a gradual murmur offset or the Klatt-88 parallel
  nasal formant.
- **Better G2P.** Train a small joint-sequence model (or decision trees) on CMUdict to
  replace the hand rules (66 % → ~90 %), and keep the rules as a fallback for invented words.
- **Data-driven prosody.** Fit the Klatt duration factors and the accent heights to a
  labelled corpus instead of using the 1979 constants.
- **Klatt-88 voice source** (KLSYN88 parameters) for a more natural female voice, and a
  "voice designer" in the playground.
- **SSML input**, streaming synthesis (frame by frame) for low latency, and a WebAudio
  AudioWorklet so the playground speaks while it computes.
- **Other languages.** Spanish or Italian, whose spelling is far more regular, would need
  only a new rule file, lexicon and phoneme table.

## Layout

```
src/        normalize numbers lexicon lts g2p phonemes prosody tracks klatt voices
            sing analysis wav png index
bin/        glottis.js (CLI + static server)
web/        index.html (playground)
test/       core, review (regressions), features; data/ (word lists, test sentences)
tools/      asr_check.py (intelligibility), lts_eval.mjs, calibrate.mjs
examples/   twinkle.song
samples/    pre-rendered WAVs + spectrogram
```

[PLAN.md](PLAN.md) has the original design; [REVIEW.md](REVIEW.md) has the adversarial review (27 issues, all fixed).
