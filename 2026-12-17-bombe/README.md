# Bombe — Enigma cryptanalysis lab

> Status: **Phase 3 (adversarial review) complete** — 18 findings fixed, see [REVIEW.md](REVIEW.md). Plan: [PLAN.md](PLAN.md).

A from-scratch, historically exact Enigma simulator (Enigma I / M3 / M4) and
a simulation of the **Turing–Welchman Bombe** with Welchman's diagonal board
that recovers an Enigma key — wheel order, ring settings, start position and
plugboard — from nothing but a ciphertext and a guessed crib. Go, zero
third-party dependencies.

## Quick start

```bash
go build -o bombe ./cmd/bombe
./bombe demo --seed 3                     # random key → encrypt → break it
./bombe encrypt --rotors II-IV-V --rings BUL --pos BLA --plug "AV BS CG DL FU HZ IN KM OW RX" "attack at dawn"
./bombe drag  --crib WEATHERREPORTFORTHE CIPHERTEXT...
./bombe break --crib WEATHERREPORTFORTHE --at 0 CIPHERTEXT...
```

## Required features (done)

1. **Enigma simulator** — rotors I–VIII, Beta/Gamma, UKW-A/B/C and thin B/C,
   rings, plugboard, double-stepping. Replays 300 vectors produced by the
   independent `py-enigma` implementation; 4,000 more random vectors
   cross-checked with zero mismatches.
2. **Crib dragging + menus** — no-self-encipherment filter, letter graph,
   loop count (cycle rank), best window, Turing's false-stop estimate.
3. **Turing–Welchman Bombe** — 60 wheel orders × 17,576 core positions ×
   middle-wheel turnover hypotheses, diagonal board, multi-core.
4. **Checking machine** — stecker deduction, contradiction elimination,
   ring-setting recovery, walk-back to the message start, plugboard
   completion, verified decrypt.

Progress:
- [x] Phase 1 — plan
- [x] Phase 2 — core build
- [x] Phase 3 — adversarial review (REVIEW.md)
- [ ] Phase 4 — stretch + polish
- [ ] Phase 5 — verification
- [ ] Phase 6 — ship
