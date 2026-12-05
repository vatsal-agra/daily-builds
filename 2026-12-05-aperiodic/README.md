# Aperiodic
*(work in progress — Phase 4 done: stretch features (ribbons, diffraction, periodicity probe, HTML viewer) and polish added; see PLAN.md)*

Exact aperiodic-tiling lab in Go (stdlib only).

Working now: `aperiodic gen | check | iso | ribbons | period`
- Penrose P3 by Robinson-triangle substitution in exact Z[ζ5] arithmetic
- de Bruijn multigrid duals for any n (5 = Penrose, 4 = Ammann–Beenker)
- rigorous validator + vertex-star census (7 Penrose / 6 Ammann–Beenker types)
- exact local-isomorphism check between the two constructions
