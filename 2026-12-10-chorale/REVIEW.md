# Chorale — adversarial review (Phase 3)

Method: I attacked the build as a hostile reviewer from four directions:
(1) a **fuzz harness** that generates hundreds of random melodies in 18 keys
(incl. 7-sharp/7-flat keys and minor keys with raised leading tones), harmonizes
them and grades every result with the independent checker; (2) hand-built
edge-case inputs for every parser branch and CLI path; (3) **disagreement
hunting** — reading the harmonizer's integer predicates (`voicing.py`) side by
side with the checker's spelled-interval rules (`rules.py`) looking for any
case where one accepts what the other rejects; (4) rendering every example to
PNG with headless Chromium and looking at it.

Every finding below was fixed; the "verified by" column says how the fix was
re-checked. The final fresh run-through is at the bottom.

| # | Severity | Finding | Fix | Verified by |
|---|----------|---------|-----|-------------|
| 1 | **bug** | A chordal seventh could "resolve" by a **diminished third** (Ab3→F#3 in `V43/III → V43/V`): the harmonizer only checked "down 1–2 semitones", so the fuzzer produced a real checker error. | Seventh must fall by exactly one *diatonic* step *and* 1–2 semitones. | fuzz 3×200 melodies: 0 errors; regression test |
| 2 | **bug** | Harmonizer treated a **diminished seventh leap** (9 semitones, e.g. B3→Ab4) as a harmless M6, but the checker flags it as `SEVENTH_LEAP`. | Melodic legality now judged by diatonic steps too: any 7th, anything > octave. | regression test |
| 3 | **bug** | Hidden-fifth/octave rule used "soprano moves > 2 semitones" as *leap*; a diminished third (2 semitones) is a leap for the checker. | Leap = more than one diatonic step, same as the checker. | code + fuzz |
| 4 | **bug** | The harmonizer rejected the **fixed melody's own** augmented/7th leaps as illegal transitions, so any melody with a tritone leap was "unharmonizable" (`Evening Hymn` draft hit this). | Melodic rules apply only to voices the search chooses; the checker still grades the given melody and the CLI/JSON report those findings separately as *"in the given melody"*. | `harmonize` on a tritone melody; JSON `melody_issues` |
| 5 | **bug** | `Chord.base` crashed (`NoneType.group`) for chromatic chords the analyzer names by letter (`Db`, `Caug`) → `chorale check` traceback on any Neapolitan/augmented chord. | `base` falls back to the name. | `check` with Db major and C+ chords; test |
| 6 | **bug** | **Chromatic inflection** (G→G# in one voice, an *augmented unison*) was an `AUGMENTED_LEAP` error in the checker and forbidden in the search — backwards: it is the *preferred* way to introduce a chromatic note. | A1 allowed in both; added the rule it should have been: **`CROSS_RELATION`** (alteration split between two voices) as a checker warning + search cost. | tests for both cases |
| 7 | **bug** | 34 of 42 fuzz failures were vague "no chord can be voiced legally at note N": the real causes were **out-of-range melody notes** and **leaps over an octave** (provably unharmonizable given the spacing + overlap rules). | `validate_melody()` up front with precise messages ("note 5 (B3) is outside the soprano range C4–A5; transpose the melody"). | fuzz: every failure is now one of these two messages |
| 8 | **bug** | Retrogression (`V → ii`) was reported **across a phrase break** (half cadence on V at a fermata, new phrase on ii) — not a retrogression. | Exempt when the first chord carries a fermata. | fuzz warnings dropped 14 → 5 |
| 9 | **bug** | Same for "harmony syncopated across the bar line": a phrase ending on I followed by a new phrase starting on I was flagged. | Exempt across fermatas (both checker and harmonizer cost). | examples: 0 warnings |
| 10 | **bug** | Melodies ending on a repeated tonic (Ode to Joy: `E D D`) were forced into a plagal or inverted-V ending because the final chord's predecessor had to be V/IV. | A re-struck final tonic is accepted when the chord before it is a root-position V (harmonizer *and* checker look through the repeated tonic). | Ode to Joy ends `V7 I I`, 0 warnings |
| 11 | **bug** | Notes that **cross a bar line** (no ties in Chorale) were silently accepted when the file had no `|` bars, producing overfull MusicXML measures. | Parser rejects them with the beat position and a hint. | test |
| 12 | **bug** | Unwritable output path (`--svg /nonexistent/x.svg`) → raw Python traceback. | `OSError` → one-line message, exit 2. | CLI test |
| 13 | **bug** | `#` comments ate sharps: `F#4` was read as `F` + comment. | `#` only starts a comment at line start or after whitespace. | test |
| 14 | **bug** | `parse_roman("V/vii")` happily built a dominant of a *diminished* chord. | Tonicizing a diminished triad is rejected. | test |
| 15 | **bug** | Subtonic `VII` in minor was classed as a dominant, producing bogus `RETROGRESSION` warnings for `VII → iv` and using the vii° row of the progression table (`VII → i` scored as good as `vii° → i`). | VII gets function "X"; numeral-specific progression overrides (`VII → III` good, `VII → i` weak). | Evening Hymn analysis |
| 16 | **bug** | `identify()` broke ties arbitrarily (`{C,E}` over C could be named vi6). | Tie-break prefers fewer missing tones, then triads, then root position. | test |
| 17 | **bug** | Score: an always-false accidental condition (`(v, i)` vs `(i, v)` key order). | Removed; accidental logic is pure measure memory. | render tests |
| 18 | ugly | Score: the bass **fermata collided with the Roman numerals**, and the soprano fermata collided with the subtitle. | More head room; analysis line moved below the lowest fermata. | PNG inspection |
| 19 | ugly | Score: unjustified last system drew staff lines to the right margin with the final bar line far from the music. | Staff stops after the music unless the system is ≥ 70 % full (then it is justified). | PNG inspection |
| 20 | ugly | Score: figures floated away from narrow numerals ("I &nbsp; 6"). | Per-glyph width estimates for I/V/i/v. | PNG inspection |
| 21 | ugly | Music: the harmonizer struck the **same voicing four times in a row** (Old Hundredth `I I I I`, Ode `I6 I6`). | "Static repeat" cost when no voice moves. | Old Hundredth now `I I I6 I` with motion |
| 22 | ugly | Music: odd chords chosen because they were in the search vocabulary (`I7` opening Ode to Joy, `vii/o42 → vii/o7` in major, `IV65`). | Harmonizer vocabulary limited to the chorale core; the rare sevenths stay in the *analysis* vocabulary (`rich=True`) so the checker can still name them. Inversion costs added. | example outputs |
| 23 | lazy | The secondary-dominant progression rule used string mangling (`rstrip("O7")`). | Replaced with a target-degree comparison. | fuzz with `--chromatic` |
| 24 | gap | `-k 0`, `--beam 0`, absurd `-k 1000` accepted. | Bounded (k 1–20, beam 1–5000) with argparse errors. | CLI test |

## Things examined and found correct (no change)
- The checker found *more* mistakes in the planted student exercise than I had
  planted (e.g. fifths between alto and bass at a 12th, octaves caused by the
  doubled leading tone resolving). Each was verified by hand — all genuine.
- `V43/V → V → I` with `G4 → C5` in the soprano produced a "weak" inverted
  ending. I traced it: the only root-position V voicing reachable makes
  **octaves by contrary motion** into the final I. The search was right; the
  melody is the problem, and the checker reports the weak ending as a warning.
- Performance: 160-note melody harmonized in ~1.1 s; `-k 5` in ~1 s.

## Fresh run-through after the fixes
- Fuzz, 3 seeds × 200 random melodies (one third with `--chromatic`):
  **0 checker errors** on every harmonization; every non-harmonized input is
  rejected with the range or >octave-leap message.
- All 4 example melodies: **0 errors, 0 warnings**.
- The planted student exercise: all 9 planted/derived errors still reported.
