# Bombe — adversarial review (Phase 3)

Two reviews were run against the Phase 2 build: my own hostile pass, and an
independent reviewer agent that read the code fresh, built the binary and
attacked the CLI with hostile inputs (its findings are marked **[ext]**).
Every finding below was fixed; each fix is covered by a regression test or a
re-run of the original reproduction (see "Re-run" at the end).

Bugs caught *during* Phase 2 (before this review) are listed at the bottom
for honesty — they are not counted as review findings.

## Findings

| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| 1 | **high** [ext] | **Bombe missed keys when the middle wheel stepped twice inside the menu window.** Naval wheels VI–VIII carry at both M and Z, so a 20-letter window holds two carries ~7/13 of the time; the motion model allowed only one. Repro: `encrypt --rotors I-II-VI --pos AAK …` → `break --orders I-II-VI` found 0 stops on both passes. | Motion hypotheses are now **derived from the fast wheel's real notches**: for each of the 26 ring phases, the exact set of key presses on which the middle wheel steps (bitmask), deduplicated. Menus are capped at 26 key presses (one fast-wheel revolution) and longer windows are rejected with an explanation. Tests: `TestBombeSoundNavalWheelsAndAllMotions` (30 random keys, 10 with two middle steps — all found), `TestBreakTwoCarriesNavalWheel` (the reviewer's repro, now recovers the exact plaintext). |
| 2 | **high** | **Double step inside the menu window was not modelled at all** — when the right wheel's carry lands the middle wheel on its own notch, middle *and left* step on the next key; the Bombe silently never stopped at the true position. | New double-step hypotheses (a step on press *s* followed by a middle+left step on *s+1*). `Break` runs them as an automatic **second pass** only if the first pass finds nothing (they are rare: ~1/26 of turnovers), so the common case pays nothing. Test: `TestBreakDoubleStepInsideMenu` asserts the first pass fails and the second recovers the exact plaintext. |
| 3 | **high** | **Checking machine rejected a true stop whose window began with a double step on its very first key press** — the Bombe folds such a step into its core offsets, but the checker only tried "middle one behind", not "middle *and* left one behind". | The checker now tries all three pre-window states for every hypothesis and validates each against the cores the Bombe actually used after every press. |
| 4 | **high** [ext] | **"KEY RECOVERED … (readable language)" printed for garbage.** On short messages the plugboard hill-climb over-fits until almost anything scores like English (`break --crib AAAA AAAAAAAORDERSIIIII` → `HIPREWHEENTHTAAAAH`, "readable"). The same threshold also ended crib dragging early, so a false "readable" hit could hide the true position. | Confidence now requires ≥ 40 letters *beyond the crib* **and** a trigram score above −9.6; shorter decrypts are labelled `UNVERIFIED … check by eye`. Drag early-exit uses the same rule. |
| 5 | med [ext] | **Flags after a positional argument were silently eaten as text** (Go's `flag` stops at the first non-flag): `encrypt HELLO --rotors II-IV-V` enciphered "HELLOROTORSIIIVV" under the default key. | Interleaved flag parsing for every command (`--` still ends flags). |
| 6 | med [ext] | `--menu-len` meant "whole crib" in `drag/menu/run` but 20 in `break`; unvalidated, so `drag --menu-len 0` showed 45-letter (unsound) windows. | One meaning everywhere: default 20, valid 2..26, validated with a clear error. |
| 7 | med [ext] | The soundness test skipped every trial where the left wheel moved, so the double-step code had no regression coverage. | `trueState` now derives the exact hypothesis (pre-state + motion mask + double step) from the real machine and **fails** if no hypothesis describes the real motion. |
| 8 | low-med [ext] | Data race: every Bombe worker called the CLI progress callback, which read/wrote an unguarded `time.Time`. | Mutex around the callback state. |
| 9 | low [ext] | `echo hi \| bombe encrypt - extra` silently ignored stdin; `--file` plus arguments silently dropped the arguments. | Both are now errors with an explanation. |
| 10 | low [ext] | `--rotors I-II-III-IV` said "a Greek wheel requires a thin reflector" — the real problem is that `I` is not a Greek wheel. | Greek wheel name validated first: "the first of four wheels must be a Greek wheel (BETA or GAMMA), not "I"". |
| 11 | low [ext] | `--greek beta --reflectors b` failed while `--reflectors B` was silently converted to B-THIN. | Case-insensitive; `C` maps to `C-THIN` too. |
| 12 | low [ext] | `break --at -5` silently switched to dragging; `run/menu --at -3` errored. | `--at` must be ≥ 0, or exactly −1 (drag), for every command. |
| 13 | low [ext] | The checker kept only 4 candidates per stop by a partial-plugboard score; plausible (not reproduced) that a true ring setting could be pruned when few steckers are known. | Raised to 8 per stop (and 256 per menu). Duplicate scores are only dropped when the partial decrypts are identical — i.e. the keys are cryptographically equivalent on this message. |
| 14 | low [ext] | Misleading output: Turing's estimate printed "per wheel order" though it is per wheel-motion hypothesis; a no-op comment claimed a 13-cable limit was enforced; "weaker alternatives" showed 60 identical leading letters, reading like different answers. | Label corrected; comment removed (26 letters cannot form more than 13 cables anyway); alternatives now show *how many letters differ and where*, with the differing stretch. |
| 15 | med | `demo` printed ✘ on failure but exited 0, so scripts could not detect it. | Non-zero exit. |
| 16 | med | Crib dragging ran all 8 candidate positions (~45 s each) even after the first gave a readable decrypt. | Stops at the first confident verified solution. |
| 17 | low | Bombe start-up computed a full 17,576×26 scrambler table per job just to validate wheel names. | Names validated directly. |
| 18 | low | No confidence signal at all on `KEY RECOVERED`. | Added (see #4). |

## Bugs found while building Phase 2 (fixed before this review)

- **Soundness:** when a *false* initial hypothesis closed with one lit wire, only that wire was tried as the stecker, skipping the true one — the Bombe could miss the right position. Now every unlit wire plus the input wire is tested (`TestNoDiagonalStillSound` caught it).
- Checker missed true stops where the middle wheel stepped on the window's first key press (now subsumed by #3).
- Weak menus flooded the checker (200k stops, 2 GB RSS, OOM-kill): candidate pool bounded, menus ranked by the strength of the test letter's own component (a lone double edge T–V no longer beats a ten-letter tree), and runs averaging > 1000 raw stops per 17,576-position block abort with "menu too weak".
- Test data started mid-word, so the language score legitimately preferred an English-looking but wrong middle-ring setting for the first 4 letters; test passages now start at word boundaries.

## Re-run

After the fixes, every reproduction above was re-run:

```
$ bombe encrypt HELLO --rotors II-IV-V          → MQTVF  (same as flags-first)
$ bombe encrypt --rotors I-II-III-IV HELLO      → error: the first of four wheels must be a Greek wheel …
$ echo hi | bombe encrypt - extra               → error: "-" (read stdin) cannot be combined …
$ bombe break --crib AAAA … AAAAAAAORDERSIIIII  → … (UNVERIFIED: under 40 letters beyond the crib …)
$ bombe drag --crib AB --menu-len 0 ABCD        → error: --menu-len must be 2..26 …
$ bombe break --crib AB --at -5 CDEF            → error: --at must be a message index …
```

and the full test suite passes, including the new regression tests
(`TestBombeSoundNavalWheelsAndAllMotions`, `TestBreakTwoCarriesNavalWheel`,
`TestBreakDoubleStepInsideMenu`, `TestNoDiagonalStillSound`).
