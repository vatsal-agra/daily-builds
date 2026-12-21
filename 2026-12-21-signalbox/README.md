# Signalbox

A from-scratch railway interlocking: a layout language, automatic interlocking-table
generation, a running interlocking with trains, and an exhaustive safety verifier.

**Status:** Phase 3 (adversarial review) is done. 19 findings, all fixed; see [REVIEW.md](REVIEW.md). ARS, the hand-table audit and the web panel are already in (Phase 4 polishes them).

```bash
python3 -m signalbox check  examples/ashby.sbx                 # parse + validate
python3 -m signalbox table  examples/kelby.sbx --reasons       # derived interlocking table
python3 -m signalbox run    examples/ashby.sbx examples/ashby_cross.scn
python3 -m signalbox run    examples/ashby.sbx examples/ashby_approach.scn --fault no_approach_lock
python3 -m signalbox verify examples/kelby.sbx --trains 2      # exhaustive safety proof
python3 -m signalbox verify examples/ashby.sbx --fault-matrix  # does the checker catch seeded faults?
```

See [PLAN.md](PLAN.md) for the concept, architecture and feature list.
