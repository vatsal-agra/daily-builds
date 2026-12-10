# Chorale — a four-part harmony engine (PLAN)

## Concept
Give Chorale a hymn-tune melody and it writes the alto, tenor and bass parts
underneath it the way a music-theory student is taught to: functional harmony
(tonic → predominant → dominant → tonic), proper cadences at the phrase ends,
and *strict* SATB voice leading — no parallel fifths or octaves, the leading
tone resolves, chordal sevenths fall by step, voices stay in range and do not
cross. Give it somebody else's four-part harmonization and it **grades** it:
Roman-numeral analysis of every beat plus a list of every voice-leading error,
with the exact beat and voices involved, drawn in red on an engraved score.

## Why it's interesting
Every music build in this repo so far (Coda, Cadence, Waveforge, Chime,
Landmark, Warble) is about *sound* — synthesis, codecs, fingerprints, modems.
None of them knows any music *theory*. Four-part harmonization is a classic
constraint-optimisation problem hiding inside a humanities subject: the search
space per beat is (chords × inversions × voicings), the hard constraints are
relational between consecutive beats (parallel motion), and the soft costs
encode centuries of style. It is also a nice "two independent programs check
each other" setup: the harmonizer's output is graded by the checker, which
is written as a separate pass over the realised notes.

## Architecture (pure Python 3 stdlib, no dependencies)
```
chorale/
  theory.py      pitches, spelled intervals, keys/modes, scales, Roman numerals → chord tones
  notation.py    text formats: melody file, SATB file, figured bass file (parser + validation)
  voicing.py     enumerate legal SATB voicings of a chord; transition predicates (parallels…)
  rules.py       the CHECKER: independent pass over realised SATB → list of Violations
  analyze.py     chord identification → Roman numerals for arbitrary SATB input
  harmonize.py   melody → progression lattice (functional grammar, cadences) × voicings,
                 joint beam search with hard constraints + soft costs; k-best; explain
  figured.py     figured-bass realization (stretch)
  counterpoint.py first-species counterpoint generator + Fux checker (stretch)
  score.py       SVG engraving: grand staff, key/time signatures, accidentals, ledger
                 lines, stems, fermatas, Roman numerals, violation markers
  export.py      Standard MIDI File writer, MusicXML writer
  server.py      stdlib HTTP server + JSON API for the web studio (stretch)
  web/index.html interactive studio: edit melody, harmonize, view score, play (WebAudio)
  cli.py         `chorale harmonize | check | analyze | figured | counterpoint | serve`
examples/        public-domain hymn tunes (Old Hundredth, Ode to Joy, …) typed in by hand
tests/           unittest suite
```

## Feature list
| # | Feature | Status |
|---|---------|--------|
| 1 | **Theory core + text formats** — spelled pitches (C#≠Db), intervals with quality (A4 vs d5), major/minor keys (harmonic minor for V/vii°), Roman numerals with inversions and sevenths (`V65`, `ii7`, `viio7`, `V/V`), melody & SATB file parser with meter/bar validation and good error messages | **required** |
| 2 | **Voice-leading checker + analysis** — 15+ rules (parallel/ hidden 5ths & 8ves, crossing, overlap, spacing, range, leading-tone doubling & resolution, seventh resolution, augmented 2nd, leaps, incomplete chords, non-chord tones…), Roman-numeral analysis of each beat | **required** |
| 3 | **Harmonizer** — melody → functional progression with cadences at fermatas, jointly optimised with voicing via beam search under hard voice-leading constraints; deterministic; `--explain` shows per-beat cost breakdown; output passes the checker with zero errors | **required** |
| 4 | **Engraving & export** — SVG grand-staff score (key sig, accidentals w/ measure memory, ledger lines, stems, ties-free rhythm, fermatas, analysis line, red violation markers), Standard MIDI file (4 tracks), MusicXML | **required** |
| 5 | Figured-bass realization — bass + figures → full SATB using the same voicer | stretch |
| 6 | First-species counterpoint — generate a counterpoint above/below a cantus firmus (backtracking search, Fux rules) and check one | stretch |
| 7 | Web studio — local server, edit/harmonize/grade in the browser, score view, WebAudio playback | stretch |
| 8 | Alternatives — k distinct harmonizations ranked by cost, secondary dominants (V/V, V/vi…) | stretch |

## Done criteria
- Every example melody harmonizes with **0 checker errors**.
- Checker catches each rule on hand-built negative examples.
- SVG output is valid XML; MIDI parses back; MusicXML is well-formed.
