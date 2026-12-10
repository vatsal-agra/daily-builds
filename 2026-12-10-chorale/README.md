# Chorale — a four-part harmony engine

Give Chorale a hymn melody and it writes the **alto, tenor and bass** the way a
music-theory student is taught to: functional harmony, proper cadences at the
fermatas, and strict SATB voice leading — no parallel fifths or octaves, the
leading tone resolves, sevenths fall by step, voices stay in range and never
cross. Give it somebody else's four-part harmonization and it **grades** it:
Roman-numeral analysis of every chord plus every voice-leading error, with the
beat and the voices involved, circled in red on an engraved score.

It also realizes **figured bass**, writes and checks **first-species
counterpoint** (Fux), exports **MIDI** and **MusicXML**, and has a local **web
studio** with playback. Pure Python 3 standard library, no dependencies.

![Chorale studio](samples/studio.png)

## Run it

```bash
cd 2026-12-10-chorale

# harmonize a melody → SATB text on stdout, plus engraved score / MIDI / MusicXML
python3 -m chorale harmonize examples/old_hundredth.txt --svg out.svg --midi out.mid --xml out.musicxml
python3 -m chorale harmonize examples/ode_to_joy.txt --explain          # why each chord was chosen
python3 -m chorale harmonize examples/old_hundredth.txt -k 3 --chromatic  # 3 alternatives, secondary dominants

# grade a four-part harmonization (exit code 1 if it has errors)
python3 -m chorale check examples/student_exercise.txt --svg graded.svg

# figured bass and species counterpoint
python3 -m chorale figured examples/figured_bass.txt --svg fb.svg
python3 -m chorale counterpoint examples/cantus_dorian.txt [--below]    # add a CP: line to check yours

python3 -m chorale serve        # web studio → http://127.0.0.1:8765
python3 -m chorale rules        # every rule the checkers know
./verify.sh                     # tests + demo of every command (regenerates samples/)
```

Python 3.10+ (developed on 3.13). Nothing to install.

### Input format

```text
title: Old Hundredth
key: G major            # or 'D minor', 'bb' (lower case = minor)
meter: 4/4
tempo: 76
S: G4:h | G4 F#4 E4 D4 | G4:h A4 B4^ | ...     # :w :dh :h :dq :q(default)  ^ = fermata  | = bar line
```

An SATB file adds `A:`, `T:`, `B:` lines (one note per chord) and optionally
`R:` with your own Roman numerals (Chorale then also checks the numerals against
the notes). A figured bass is a `B:` line with figures in parentheses:
`C3 A2(6) G2(7,#) D3(#)`. A counterpoint exercise uses `CF:` (and `CP:` to be graded).
`#` after whitespace starts a comment (`F#4` is a note).

## Features

**Required (all shipped)**
1. **Theory core and text formats.** Everything is *spelled*: C# ≠ Db, an
   augmented second is not a minor third. Intervals with quality, major/minor
   keys (harmonic minor for V and vii°, melodic-minor IV/ii), Roman numerals
   with inversions, sevenths, half/fully diminished and applied chords
   (`V65/V`, `viio7/V`). Parser validates meter, bars, pickups, notes crossing
   bar lines, homorhythm, and reports problems with a line number.
2. **Voice-leading checker + analysis — 31 rules.** Range, crossing, spacing,
   missing root/third/seventh/fifth, doubled leading tone/seventh/third, 6/4
   usage (cadential, passing, pedal), parallel and contrary fifths/octaves,
   direct fifths/octaves in the outer voices, unequal fifths, overlap, leaps
   (> octave, sevenths, augmented, inner-voice leaps), leading-tone resolution
   (outer vs. inner voices), chordal-seventh resolution, cross relations,
   retrogression, harmony syncopated across the bar, weak final cadence; plus
   wrong-note / wrong-inversion checks against your own Roman numerals.
3. **Harmonizer.** Candidate chords per melody note (spelled membership) ×
   legal voicings, searched jointly by a beam search: hard constraints are the
   voice-leading rules, soft costs encode functional progression (a
   root-progression table, T→S→D→T), cadence formulas at every fermata (PAC,
   half, deceptive, plagal), cadential 6/4 placement, metric placement,
   doubling preferences, melodic smoothness and contrary outer voices.
   `--explain` prints the per-chord cost breakdown. Its output is graded by the
   *independent* checker (written separately, over spelled intervals): all
   examples score **0 errors, 0 warnings**, and a seeded fuzz of random
   melodies in 16 keys requires 0 errors.
4. **Engraving and export.** SVG grand staff drawn entirely from paths (clefs,
   accidentals, fermatas — no music font needed): key and time signatures,
   accidentals with measure-scoped memory, ledger lines, stem direction per
   voice, seconds and unisons between voices sharing a staff, dotted rhythms,
   justified systems, Roman numerals with stacked figures, red circles and
   dashed connectors on the offending notes keyed to a numbered report.
   Standard MIDI (type 1, a track per voice, fermatas held) and MusicXML 3.1
   (opens in MuseScore; tenor in octave-treble clef, analysis as harmony).

**Stretch (all four shipped)**
5. **Figured-bass realization** — continuo-style figures (`6`, `64`, `7`, `65`,
   `43`, `42`, `#`, `b`, `n`, `6#`, `7,#`) → chord → same beam search with the
   bass fixed and a soprano-shape cost so the free top voice sings.
6. **First-species counterpoint** — branch-and-bound generator above or below
   a cantus firmus and a checker for 15 Fux rules (consonance, perfect starts
   and ends, contrary-step cadence with leading tone, parallel/direct perfects,
   melodic intervals, leap recovery, parallel-imperfect runs, range, unique
   climax).
7. **Web studio** — four modes, engraved score, WebAudio organ playback with
   tempo control, alternative switching, report with score ring, cost
   breakdown, MIDI/MusicXML/SVG download, light/dark, works at phone width.
8. **Alternatives and chromaticism** — `-k N` distinct harmonizations (diversity
   penalties with escalating weight) and `--chromatic` secondary dominants.

## How it works (short)

```
melody ─► candidates: chords containing each spelled melody note (+ inversions)
       ─► voicings(chord, soprano fixed): all S/A/T/B within range, spacing, doubling rules (cached)
       ─► beam search over (chord, voicing) with Viterbi back-pointers:
            cost = harmony(prev chord → chord, metre, cadence) + voicing(doubling, spacing)
                 + transition(parallels/overlap/hidden ⇒ forbidden; motion, LT, seventh, cross relation)
       ─► SATB piece + Roman numerals ─► independent checker ─► score / MIDI / MusicXML
```

The figured-bass realizer reuses the same search with the bass fixed and a
single candidate per step. The two encodings of the rules (fast integer
predicates for the search, spelled `Interval` objects for the checker) are
deliberately separate so each audits the other; the adversarial review found
four real disagreements between them, all fixed ([REVIEW.md](REVIEW.md)).

## Samples

`samples/` is regenerated by `./verify.sh`: engraved scores, MIDI and MusicXML
for every example, the graded student exercise
(`student_exercise_graded.svg`), the figured-bass realization and both
counterpoints.

## Why this today

Every music build in this repo so far — Coda, Cadence, Waveforge, Chime,
Landmark, Warble — is about *sound*: synthesis, codecs, fingerprints, modems.
None of them knows any music *theory*. Four-part harmonization is a classic
constraint-optimisation problem hiding inside a humanities subject: the hard
constraints are relational between consecutive chords, the soft costs encode
three centuries of style, and there is a natural "two programs check each
other" structure (harmonizer vs. grader) that makes it testable rather than a
matter of taste.

## Where a human could take this next

- **Learn the costs from Bach.** The 371 chorales (music21 corpus) could fit
  the progression table and voice-motion weights by structured perceptron /
  max-margin on the same search — then measure "Bach-likeness" on held-out
  chorales.
- **Non-chord tones.** Passing and neighbour tones in eighth notes (the
  biggest thing that separates this from real Bach), with rules for their
  treatment, then suspensions (the figured-bass `4-3`, `7-6`, `9-8`).
- **More chromaticism.** Neapolitan, augmented sixths, modal mixture, and
  modulation to closely related keys mid-chorale (key as part of the search state).
- **Species 2–5** in the counterpoint module, and three-voice counterpoint.
- **A teaching product.** Assignment mode in the studio (fixed soprano, student
  fills ATB, live grading as they type), MIDI-keyboard input, and LMS export of
  scores.
- **Exact search.** Replace the beam with A* using an admissible bound so the
  "optimal under the cost model" claim becomes a proof.

## Layout

```
chorale/theory.py       pitches, intervals, keys, Roman numerals, chord identification
chorale/notation.py     text formats (melody / SATB / figured / cantus), validation, serialization
chorale/voicing.py      voicing enumeration + transition rules for the search
chorale/search.py       beam search shared by harmonizer and figured bass
chorale/harmonize.py    harmonic grammar, cadences, alternatives, melody validation
chorale/rules.py        the independent checker (31 rules)
chorale/figured.py      figured-bass realization
chorale/counterpoint.py first-species generator and checker
chorale/score.py        SVG engraving
chorale/export.py       MIDI and MusicXML
chorale/server.py       web studio backend;  chorale/web/index.html  frontend
tests/                  73 tests;  verify.sh  the full gate
```
