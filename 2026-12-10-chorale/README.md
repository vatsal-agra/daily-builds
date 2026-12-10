# Chorale — four-part harmony engine

**Status: Phase 4 (stretch + polish) complete — all 4 stretch features shipped. Review: [REVIEW.md](REVIEW.md).** See [PLAN.md](PLAN.md).

Chorale harmonizes a hymn melody in strict SATB style and grades four-part
harmonizations against the classical voice-leading rules. Pure Python 3, no
dependencies.

```bash
python3 -m chorale harmonize examples/old_hundredth.txt --svg out.svg --midi out.mid --xml out.musicxml --explain
python3 -m chorale check examples/student_exercise.txt --svg graded.svg
python3 -m chorale figured examples/figured_bass.txt
python3 -m chorale counterpoint examples/cantus_dorian.txt [--below]
python3 -m chorale serve        # web studio on http://127.0.0.1:8765
python3 -m chorale rules
```

Working now (required features 1–4):
- theory core with spelled pitches/intervals, keys, Roman numerals; melody/SATB text format
- voice-leading checker (30 rules) with Roman-numeral analysis
- harmonizer (functional progression × voicing beam search), `--explain`, `-k` alternatives
- SVG engraving with violation markers, MIDI and MusicXML export

Stretch features (Phase 4):
- figured-bass realization (same beam search, bass fixed, singable free soprano)
- first-species counterpoint generator + Fux checker, above or below a cantus
- web studio: four modes, engraved score, WebAudio organ playback, MIDI/MusicXML/SVG download, light/dark, mobile
- k distinct alternatives (diversity-penalised re-search) and secondary dominants (`--chromatic`)
