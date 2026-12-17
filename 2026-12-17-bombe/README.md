# Bombe — an Enigma cryptanalysis lab

> Status: **shipped** (all 6 phases). 4/4 required + 4/4 stretch features;
> `demo.sh` 15/15 and the full test suite green.
> Plan: [PLAN.md](PLAN.md) · Review: [REVIEW.md](REVIEW.md)

A from-scratch, historically exact **Enigma** simulator (Enigma I, M3 and the
four-rotor naval M4) together with the machinery Bletchley Park used to break
it: crib dragging, Turing's **menus**, a simulation of the
**Turing–Welchman Bombe** with Welchman's **diagonal board**, and the
**checking machine** step that turns a Bombe stop into a complete key — wheel
order, ring settings, start position and plugboard — and the plaintext. On
top of that sits a modern **ciphertext-only attack** that needs no crib at
all, and a **browser UI** for all of it.

Given only an intercept and a guessed crib, `bombe break` recovers the key
without being told anything about it:

```
$ bombe break --quiet --crib WEATHERREPORTFORTHE --at 0 ZYGOXPIEXEGXXSRBAIVIMZXQHHWJNUOBWLTNRQACLNXIFPKQ…
crib at 0: 19-letter menu, 5 loop(s), test letter E
  bombe: 20036640 hypotheses tested, 2 raw stops, 2 confirmed, 33.4s
  checking machine: 6 verified decrypt(s), best score -7.50

KEY RECOVERED (2 stops checked, 2 survived the crib on the checking machine, 33.4s)
  B II-V-III rings AAJ pos JNU plug AQ BW CE DR FT GZ HU IJ KO LP
  (left ring fixed at A: ring settings are recovered up to the equivalence the cipher cannot distinguish)
  crib at 0 verified, 24 plugboard letters deduced from the crib, rest by hill-climbing; trigram score -7.504 (readable English)

WEATH ERREP ORTFO RTHEN ORTHS EAWIN DFROM THESO UTHWE STFOR
CEFIV EVISI BILIT YGOOD SEAST ATEMO DERAT ENOTH INGFU RTHER
TOREP ORT
```

Twenty million wheel-position × wheel-motion hypotheses across all 60
wheel orders, **two** stops — both at the true position and true stecker E↔C, under two
middle-wheel-step timings the menu cannot tell apart. (The secret key was `II-V-III rings DRJ pos MEU` — `AAJ/JNU` is
the same key: the left ring cannot be told apart from the start position and
the middle ring only matters where a double step happens.)

Pure Go, standard library only.

## How to run it

```bash
cd 2026-12-17-bombe
go build -o bombe ./cmd/bombe

./bombe demo --seed 3          # random key → encipher → break it (all 60 wheel orders, ~40 s)
./bombe serve                  # browser UI on http://127.0.0.1:8941/
./demo.sh                      # exercises every feature (QUICK=1 ./demo.sh skips the 60-order runs)
go test ./...                  # ~3 minutes on 4 cores
```

CLI summary (`bombe help`, `bombe <command> -h` for every flag; flags may go
before or after the text):

| command | what it does |
|---|---|
| `encrypt [key flags] TEXT` | encipher/decipher. `--reflector B --rotors II-IV-V --rings BUL --pos BLA --plug "AV BS …"`; M4: `--reflector B-THIN --rotors BETA-II-IV-I --rings AAAA --pos AAAA` |
| `drag --crib WORDS CIPHER` | every crib position not ruled out by "no letter enciphers to itself", strongest menus first |
| `menu --crib WORDS --at N CIPHER` | the menu (letter graph) for one position: edges, components, loops, test letter, Turing's false-stop estimate |
| `run --crib … --at N CIPHER` | run the Bombe only and list the stops |
| `break --crib … [--at N] CIPHER` | full attack: menu → Bombe → checking machine → verified key and plaintext (without `--at` it drags the crib and tries the `--max-positions` strongest positions, default 8) |
| `solve CIPHER` | ciphertext-only attack (no crib) |
| `experiment` | the same menus with and without the diagonal board |
| `serve` | the browser UI |

Bombe flags: `--orders army|naval|I-II-III,IV-V-I`, `--reflectors B,C`,
`--greek BETA|GAMMA` (M4), `--no-turnover`, `--double-step`,
`--menu-len N` (2–26), `--quiet`. Text can also come from `--file` or `-` (stdin).

## Features

### Required

1. **Historically exact Enigma simulator** — wheels I–VIII (VI–VIII carry
   twice per revolution), Greek wheels Beta/Gamma, reflectors UKW-A/B/C and
   thin B/C, ring settings, plugboard, and the **double-stepping anomaly** of
   the middle wheel. Verified against the independent `py-enigma`
   implementation: 300 stored vectors replayed by `go test`, and 4,000 more
   random M3/M4 vectors (up to 700 letters, so they cross many turnovers and
   double steps) with **zero mismatches**. Also checks the published
   `AAAAA → BDZGO` vector, the `ADU → ADV → AEW → BFX` double step, and the
   historical fact that an M4 with Beta at A and thin B behaves exactly like
   an M3 with UKW-B.
2. **Crib dragging and menus** — crib positions are filtered by the Enigma's
   fatal flaw (no letter can encipher to itself); each alignment becomes a
   letter graph whose cycle rank counts the **loops**. Menus are ranked by
   the constraints that reach the test letter directly (a lone double edge
   no longer beats a ten-letter tree), with Turing's estimate of false stops.
3. **Turing–Welchman Bombe** — for every wheel order and all 17,576 core
   positions it energises one wire of the test register and propagates
   current through a 26×26 wire matrix: each menu edge is a scrambler
   (precomputed 17,576×26 table per wheel order), and the **diagonal board**
   enforces the plugboard's symmetry (wire *b* of cable *A* ⇔ wire *A* of
   cable *b*). A stop is any position where the test register does not fill.
   The motion of the middle wheel inside the menu is modelled exactly:
   hypotheses are derived from the fast wheel's real notches (one or two
   carries, plus an automatic second pass for double steps). Multi-core;
   ~6 µs per position-hypothesis.
4. **Checking machine → full key** — each stop's stecker hypothesis is
   propagated into a partial plugboard; ring settings consistent with the
   wheel-motion hypothesis are enumerated, the wheels are walked back to the
   message start (inverting the double step), the stecker deductions are
   extended over the whole crib (contradictions kill false stops), the
   remaining cables are completed by hill-climbing on English trigrams, and
   the key is **re-verified on a fresh simulated machine** that must
   reproduce the crib.

### Stretch (all shipped)

5. **Ciphertext-only attack** (`solve`) — in the spirit of Gillogly (1995)
   and Weierud & Sullivan (2005): every wheel order × start position is
   ranked by the index of coincidence of its decrypt, the right ring is
   searched, the plugboard is hill-climbed first on IoC then on trigrams,
   and a final refinement fixes the ring/turnover timing. **Measured: 7 of
   10 random keys recovered exactly** from 500 letters with 6 cables (~12 s
   each). The three failures had plugboards cabling the most frequent letters
   (E, T, S, N), which flattens the IoC signal — the known limit of this
   method; with 10 cables use the Bombe.
6. **Browser UI** (`serve`) — a playable Enigma (lampboard, keyboard in the
   real QWERTZ layout, stepping wheel windows, clickable plugboard, M4 mode,
   live tape); a Bombe console with crib dragging, a drawn menu graph with
   loop edges highlighted, live progress, cancellation, the recovered key
   with the crib highlighted in the plaintext, and "load this key into the
   Enigma"; and a ciphertext-only tab. Light and dark themes; works at phone
   width.
7. **M4 Bombe** (`--greek BETA|GAMMA`) — the Greek wheel never moves, so
   Greek wheel + thin reflector are searched as 26 "virtual reflectors";
   recovers full four-wheel keys.
8. **Diagonal-board experiment** (`experiment`) — identical menus run with
   and without Welchman's board. Typical output: **13–379× fewer stops**
   with it, and without it a one-loop menu stops at *every* position — which
   is why the pre-diagonal Bombe needed three or more loops.

### Measured, not claimed

| check | result |
|---|---|
| Enigma vs py-enigma | 4,300 vectors, 0 mismatches |
| Bombe soundness (true position always stops) | 25 Army + 30 naval random keys incl. windows with two middle-wheel steps: 55/55 |
| `break` end-to-end, key hidden among decoys | 6/6 random held-out passages, 22-letter cribs |
| 20-letter menu over 60 wheel orders | typically 1–2 raw stops in 21 M hypotheses |
| diagonal board | 61× fewer stops overall in the shipped experiment (13–379× per menu) |
| ciphertext-only, 500 letters, 6 cables | 7/10 exact |

Plaintext for the tests comes from a held-out Dickens passage that was never
used to build the n-gram tables (those come from three other public-domain
Gutenberg novels; `ngram/gen` rebuilds them).

## Layout

```
enigma/   wheels, reflectors, machine, stepping (+ inverse), scrambler tables
menu/     crib dragging, menus, loop analysis, ranking
bombe/    the Bombe (bombe.go), checking machine (check.go), end-to-end Break
attack/   ciphertext-only attack
ngram/    English bigram/trigram model (embedded) + generator
cmd/bombe CLI, HTTP API (serve.go), experiment
web/      the browser UI (embedded in the binary)
tests/    py-enigma oracle vectors + cross-check script, held-out text
```

## Why this, today

The repo has 149 from-scratch builds — SAT solvers, compilers, codecs,
modern cryptography — but no classical cryptanalysis, and nothing on the
most consequential codebreaking effort in history. The Bombe also turns out
to be a beautiful algorithm in disguise: it is **constraint propagation**
(arc consistency over a 676-node wire graph) that refutes 17,576 wheel
positions per wheel order, and the diagonal board is literally adding the
symmetry axiom of an involution. Building it faithfully surfaced real
subtleties that history books skip: the true stecker can hide behind a false
hypothesis that closes on a single wire, the double step has to be inverted
to walk back to the message start, and naval wheels VI–VIII put two
middle-wheel steps inside a single menu.

## Where a human could take this next

- **Speed**: propagation is a plain BFS over 676 nodes (~6 µs per position).
  Bit-sliced propagation or SIMD over 26-bit cable masks should give 10×; the
  60-order search is embarrassingly parallel and would run in a browser via
  WebAssembly workers.
- **German language model**: cribs like `WETTERVORHERSAGE` work for the
  Bombe itself, but the plugboard completion and confidence score use English
  statistics. Training German n-grams would make real wartime traffic
  (e.g. the published Operation Barbarossa messages) first-class.
- **Historical procedures**: message-key indicators (the pre-1940 doubled
  indicator that Rejewski exploited, Zygalski sheets), Banburismus for naval
  wheel-order elimination, and Kenngruppen.
- **Stronger ciphertext-only attack**: quadgram scoring and simulated
  annealing on the plugboard (as modern Enigma breakers do) should lift the
  7/10 rate and handle 10 cables.
- **Teaching**: the UI could animate current flowing through the menu at a
  single position — the clearest possible explanation of why loops and the
  diagonal board work.
