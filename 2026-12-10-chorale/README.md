# Chorale — four-part harmony engine

**Status: Phase 3 (adversarial review) complete — 24 findings fixed, see [REVIEW.md](REVIEW.md).** See [PLAN.md](PLAN.md).

Chorale harmonizes a hymn melody in strict SATB style and grades four-part
harmonizations against the classical voice-leading rules. Pure Python 3, no
dependencies.

```bash
python3 -m chorale harmonize examples/old_hundredth.txt --svg out.svg --midi out.mid --xml out.musicxml --explain
python3 -m chorale check examples/student_exercise.txt --svg graded.svg
python3 -m chorale rules
```

Working now (required features 1–4):
- theory core with spelled pitches/intervals, keys, Roman numerals; melody/SATB text format
- voice-leading checker (30 rules) with Roman-numeral analysis
- harmonizer (functional progression × voicing beam search), `--explain`, `-k` alternatives
- SVG engraving with violation markers, MIDI and MusicXML export
