# Glottis — adversarial review (Phase 3)

Two passes:
1. **My own review**: listening by proxy. I can't hear the output, so I drove it through an
   independent recogniser (PocketSphinx), spectrograms and LPC re-analysis, and probed the
   front-end with awkward text.
2. **An independent hostile reviewer** (a separate agent given only the code and told to
   break it; it was not given my conclusions). It reported 14 defects, all reproduced.

Every issue below is **fixed**, and each has a regression test in
`test/review.test.js` (test names carry the issue numbers). Final run: 23/23 tests
green, so the listed issues no longer reproduce.

## Audio / DSP

| # | Finding | Fix |
|---|---|---|
| 1 | **Digital silence breaks real speech front-ends.** PocketSphinx returned *nothing* for "pat.", "cat." and 15 more of the 60 test words, because its noise estimator sees exact zeros in the leading/trailing silence. (Dither of ±2 LSB was not enough.) | Faint Gaussian noise floor (−66 dBFS, a quiet room) added to every utterance (`index.js addNoiseFloor`, option `noiseFloor: -Infinity` disables). Sentence WER went from 72 % to 46 %. |
| 10 | **8 kHz / 11 kHz output was mostly ringing** (reviewer #1). Scaled female/child F4/F5 landed above or next to Nyquist, and unity-DC-gain resonators there have +30–40 dB peak gain; at 8 kHz 70–99 % of the energy sat in 3–4 kHz. | All resonators are clamped to 0.45·fs. Cascade F4/F5 are bypassed above 0.4·fs (as R6 already was). At 8 kHz under 1 % of the energy is now above 3 kHz. |
| 11 | Male "breath" aspiration (AH 46) ran at full level through nasal murmurs and through the phrase-final voicing decay, adding hiss where real voices have almost none. | Breath tracks AV (`breath − (60 − AV)`) and is off during nasals. |
| 12 | /æ/ was recognised as /ɛ/ ("bat"→"bet" for 5 of 6 -at words). | AE target moved to F1 700 / F2 1700. A Klatt-vs-Peterson&Barney A/B on the harness picked Klatt's tables for the other vowels (49 % vs 51 % WER). |
| 25 | (reviewer #14) At 11025/22050/44100 Hz the 5 ms frame was rounded to an integer sample count, so audio length drifted from `durationMs` by about 0.2 %. The noise floor was added after peak normalisation, so the peak came out at 0.891. | Fractional frame boundaries (`round(k·fs·5ms)`); `durationMs` is now the true audio length; normalise again after adding the floor. |
| 26 | (reviewer #14) `speak('1'.repeat(19990))` took 18 s. Two loops were quadratic: the micro-prosody `interp` and the clause-final rule's `slice().reverse()`. Even linear, that input means 82 minutes of audio and over 300 MB of samples. | Binary-search interpolation, backwards scan bounded to the word, and a clear error above 30 minutes of output. |

## Text front-end

| # | Finding | Fix |
|---|---|---|
| 2 | Function words stranded at the end of a phrase kept weak forms ("looking **at**" → AH0 T, "who is it **for**" → ER0). | The last word of a phrase uses its full form, still unaccented. |
| 3 | "1990s" → "nineteen ninety **ess**". | Digit + `s` pluralises the last number word ("nineties"). |
| 4 | "TVs" → "tvs" through letter-to-sound rules. | Plural initialisms are spelled, plus a sibilant suffix: T IY V IY Z. |
| 5 | "iPhones" → IH F OW N Z. | camelCase split ("i phones"); Mc/Mac/Van/De names are protected (reviewer #12: "McDonald" → "em see donald"). |
| 6 | A lone letter ("x = **y** + 2") went through the rules and came out as the consonant Y. | Single letters other than the article "a" and the pronoun "I" are read by letter name. |
| 7 | "the" before a vowel *letter* became DH IY, so "the U.S." was wrong. | Decided from the next word's first *phoneme*. |
| 8 | The two-syllable prefix stress rule stressed "a-PPLE", "air-FLOW". | Needs a consonant after the prefix, and a final syllable that is not syllabic -le/-en. |
| 9 | The compound splitter read "nowhere" as now+here. | Added to the lexicon; the splitter still requires both parts ≥ 3 letters. |
| 13 | (reviewer #2) Accented letters were deleted: café → "caf", Zürich → "z rich". | NFKD fold plus ß/æ/œ/ø/ł/þ mappings before tokenising. |
| 14 | (reviewer #3) NFKC turned 3½ into "thirty one two" and 10² into "one hundred two". | Vulgar fractions and super-scripts are expanded *before* NFKC ("three and one half", "ten squared"). |
| 15 | (reviewer #4) Hyphens between numbers read as "minus": dates, page ranges, phone numbers. | ISO dates are read as dates. Hyphen chains are read in digit groups with short breaks. A minus sign is only taken at a word start (lookbehind). |
| 17 | (reviewer #5) "1,2,3" → "one hundred twenty three". | Thousands separators must group by 3. |
| 18 | (reviewer #6) "$0.00" was unspeakable, "-$5" dropped the sign, "$.50" and ".5" lost words and inserted a sentence break. | All handled: "zero dollars", "minus five dollars", "fifty cents", "point five". |
| 19 | (reviewer #7) Acronym detection was backwards for all-caps text: FBI → "F B IH", while IT IS OK was spelled out letter by letter. | "Shouting" now means all caps with several words. In shouting text, lexicon words and CVC words are read as words; elsewhere short caps are spelled. Long acronyms are spoken only when they start with a legal English onset. |
| 20 | (reviewer #8) "ok" → "ock". | Added to the lexicon (and "okay"). |
| 21 | (reviewer #9) "a.m." → schwa + "em" (the article "a"). | Dotted a.m./p.m. are spelled. |
| 22 | (reviewer #10) "Main St. He is nice." lost the sentence boundary. | Period after a non-title abbreviation ends the sentence when a capitalised word follows (titles like Dr./Mr. never do). |
| 23 | (reviewer #11) "12/25" → "twelve twenty-fifths", "9/11" → "nine elevenths". | Common denominators stay fractions; m/d with m ≤ 12, d ≤ 31 is read as a date. |

## CLI

| # | Finding | Fix |
|---|---|---|
| 24 | (reviewer #13) `--rate ""` reported "got 0". `--rate 0x2` was accepted as 2, `--seed abc` silently became 0, `-o ""` silently wrote `glottis.wav`, and `phonemes` on empty stdin exited 0. | Strict decimal/integer parsing with named errors; empty output name and empty text are errors. |
| 27 | `glottis phonemes … \| head -1` crashed with an EPIPE stack trace. | stdout EPIPE exits quietly with status 0. |

## Measured, not fixed: known limitation

**Final nasals in isolated words are heard as stops by PocketSphinx** ("pin"→"tip",
"sin"→"sip", 8 of 10 -in words). I tried five things and measured each on the closed-set
test:
- nasal AV +6/+10 dB
- a low-F1 murmur with the nasal zero removed
- no vowel nasalisation
- a shallower final F0 fall
- breath removed from nasals

None moved the score beyond noise (30–33/60). In sentences nasals are mostly recognised
("morning", "nine", "train station" come through). Rather than overfit to one
recogniser's acoustic model, I'm recording this as the main open item for a human to
investigate. The likely suspect is the murmur-to-silence offset, which real speech
releases more gradually.

Current intelligibility (`python3 tools/asr_check.py`):

| Test | Result |
|---|---|
| Sentence WER (20 sentences, 10 of them Harvard) | **45.9 %** |
| Digit-string WER (grammar-constrained) | **23.7 %** |
| Closed-set isolated words (60 words) | **55 %** (chance is 1.7 %) |

## Infeasible features
None. All four required features are implemented as planned.
