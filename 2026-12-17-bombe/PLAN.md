# Bombe — PLAN

## Concept

A from-scratch **Enigma cryptanalysis laboratory**: a historically exact Enigma
simulator (Enigma I / M3 / M4) plus the machinery Bletchley Park used to break
it — crib dragging, Turing's *menus*, a simulation of the **Turing–Welchman
Bombe with Welchman's diagonal board**, and the *checking machine* step that
turns a Bombe "stop" into a full key (wheel order, ring settings, start
position, plugboard) and the plaintext. On top of that, a modern
ciphertext-only attack (index-of-coincidence + n-gram hill climbing, in the
spirit of Gillogly 1995 / Weierud & Sullivan 2005), and a browser UI where the
Enigma and the Bombe both run locally via WebAssembly.

Given only a ciphertext and a guessed crib ("WETTERVORHERSAGE", "KEINE
BESONDEREN EREIGNISSE", or an English one), the tool must recover the key
with **no knowledge of it** — that is the end-to-end contract tested.

## Why it's interesting

The repo has 148 from-scratch builds — SAT solvers, compilers, codecs, crypto
primitives (AES/RSA/ECC) — but no *classical cryptanalysis* and nothing on
the single most consequential codebreaking effort in history. The Bombe is a
beautiful algorithm in disguise: it is **constraint propagation over a
26×26 boolean "wire" matrix**, where each crib letter pair is an edge and the
diagonal board adds the plugboard's symmetry axiom (if A↔B then B↔A). A
rotor position "stops" exactly when the propagation fails to reach a
contradiction — i.e. it is a 1940s electromechanical *arc-consistency SAT
refuter*. Implementing it faithfully (and showing why the diagonal board
cuts false stops by orders of magnitude) is a genuinely new kind of build
for this repo.

## Architecture (Go 1.24, zero third-party deps)

```
enigma/     rotor/reflector catalogue (I–VIII, Beta/Gamma, UKW-A/B/C, thin B/C),
            machine (stepping incl. double-step anomaly, rings, plugboard),
            key parsing/formatting, M3 and M4
menu/       crib placement (self-encipherment exclusion), menu graph,
            loop (cycle-rank) analysis, best-window menu selection,
            Turing-style expected-false-stop estimate
bombe/      Bombe simulator: scrambler tables per offset, bitset propagation
            with/without diagonal board, stop classification, parallel scan of
            wheel orders × 17,576 core positions × middle-turnover hypotheses;
            checking machine: plugboard deduction, contradiction elimination,
            ring-setting recovery, full decryption + crib verification
ngram/      English bigram/trigram log-probability tables built from three
            public-domain Gutenberg novels (generator script included),
            embedded; IoC and scoring
attack/     ciphertext-only attack: rotor-order/position search by IoC,
            ring refinement, plugboard hill-climb by n-gram score
cmd/bombe/  CLI: encrypt, drag, menu, run, solve, serve, demo
wasm/       GOOS=js build exposing the engine to the browser
web/        static UI (embedded in the binary): Enigma with lampboard,
            stepping rotors, plugboard editor; Bombe console with menu graph,
            live progress (Web Worker), stops list, recovered key
```

## Features

| # | Feature | Kind |
|---|---------|------|
| 1 | **Historically exact Enigma simulator** — Enigma I/M3 (rotors I–VIII, UKW-A/B/C) and M4 (Beta/Gamma + thin reflectors), ring settings, plugboard, the double-stepping anomaly; cross-validated against the independent `py-enigma` implementation and published test vectors | **required** |
| 2 | **Crib dragging + menu builder** — slide a crib across the ciphertext rejecting positions where any letter would encrypt to itself; build the letter graph; count loops (cycle rank); pick the best menu window; estimate expected false stops | **required** |
| 3 | **Turing–Welchman Bombe** — full search of wheel orders × 17,576 core positions with diagonal board, multi-threaded, with middle-rotor-turnover hypotheses; correct stop classification | **required** |
| 4 | **Checking machine → full key recovery** — from each stop deduce plugboard steckers, discard contradictory stops, recover ring settings, decrypt the whole message and verify the crib; end-to-end ciphertext + crib → plaintext | **required** |
| 5 | **Ciphertext-only attack** — IoC rotor search + n-gram plugboard hill-climb, no crib needed | stretch |
| 6 | **Browser UI** (WASM) — playable Enigma with lampboard and stepping rotor windows, plugboard editor; Bombe console with menu graph, live progress, stops and recovered key | stretch |
| 7 | **M4 Bombe** — extend the Bombe to the naval four-rotor machine (Greek wheel + position search) | stretch |
| 8 | **Diagonal-board experiment** — measure false stops with vs. without Welchman's diagonal board on the same menus | stretch |

## Verification strategy

- Differential test vs `py-enigma` (thousands of random keys, M3 + M4).
- Published vectors (e.g. I-II-III AAA/AAA, AAAAA → BDZGO).
- End-to-end property tests: random key + plaintext + crib → Bombe must
  recover the plugboard and the plaintext, without being told the key.
- Bombe soundness: the true core position must always produce a stop
  (the Bombe never misses the right answer if the menu assumptions hold).
