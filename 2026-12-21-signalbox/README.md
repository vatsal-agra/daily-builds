# Signalbox

A from-scratch railway interlocking: a layout language, automatic interlocking-table
generation, a running interlocking with trains, and an exhaustive safety verifier.

**Status:** Phase 4 (stretch + polish) is done. All three stretch features shipped: ARS with deadlock detection, the hand-table audit, and the web signal-box panel. Invalid input gives clean errors throughout.

```bash
python3 -m signalbox check  examples/ashby.sbx                 # parse + validate
python3 -m signalbox table  examples/kelby.sbx --reasons       # derived interlocking table
python3 -m signalbox run    examples/ashby.sbx examples/ashby_cross.scn
python3 -m signalbox run    examples/ashby.sbx examples/ashby_approach.scn --fault no_approach_lock
python3 -m signalbox verify examples/kelby.sbx --trains 2      # exhaustive safety proof
python3 -m signalbox verify examples/ashby.sbx --fault-matrix  # does the checker catch seeded faults?
python3 -m signalbox run    examples/ashby.sbx examples/ashby_ars.scn   # automatic route setting
python3 -m signalbox audit  examples/kelby.sbx examples/kelby_hand.csv  # prove a hand-table error
python3 -m signalbox serve  examples/kelby.sbx --scenario examples/kelby_bay.scn   # web panel
```

See [PLAN.md](PLAN.md) for the concept, architecture and feature list.
