# Glottis — a from-scratch text-to-speech engine

> Status: **Phase 4 (stretch + polish) complete.** All six stretch features shipped:
> analysis toolkit, browser playground, inline markup, voice presets, ASR intelligibility
> harness, singing mode. Next: full verification suite (Phase 5).

Glottis turns English text into speech using a rule-based front-end
(normaliser, letter-to-sound rules, Klatt duration rules, intonation) and a Klatt
cascade/parallel formant synthesiser, all written from scratch in dependency-free
JavaScript (Node ≥ 18). See [PLAN.md](PLAN.md) for the design.

## Quick start

```sh
node bin/glottis.js say "Hello, world. Is this thing on?" -o hello.wav
node bin/glottis.js phonemes "Dr. Smith paid \$3.50 on Jan. 5th, 1984."
node bin/glottis.js sing -f examples/twinkle.song -o twinkle.wav
node bin/glottis.js spectrogram "Is it raining?" -o q.png
node bin/glottis.js serve            # playground at http://localhost:8080/
npm test
```

## Working so far (Phase 2)

| Feature | State |
|---|---|
| R1 text normaliser (numbers, money, ordinals, years, times, fractions, abbreviations, initialisms, sentence types) | ✅ |
| R2 G2P: 400-word lexicon + morphology + 330 NRL-style letter-to-sound rules + stress assignment | ✅ 66 % word / 9 % phone error vs CMUdict on 3 000 common words (rules alone) |
| R3 prosody: Klatt (1979) duration rules, hat-pattern F0 with downstep, question rise, continuation rise, micro-prosody | ✅ |
| R4 Klatt cascade/parallel synthesiser (6 cascade + 5 parallel formants, nasal pole/zero, KLGLOTT88-style source, aspiration, frication) | ✅ LPC re-analysis confirms formant targets |

Independent intelligibility check (PocketSphinx, offline, used only as a test oracle):
sentence WER 46 %, digit WER 24 %, closed-set isolated words 55 % (chance 1.7 %).
