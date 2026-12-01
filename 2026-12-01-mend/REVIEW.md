# Adversarial review (Phase 3)

Method: attacked the built binary by hand (empty file, 1-byte file with k=1, flipped header
bytes, renamed shards, all headers destroyed, mixed shard sets under one base, re-encoding over
an existing set, decode onto an existing file, flags after positionals) and re-read every
package looking for silent failure modes. Findings, all fixed below.

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| R1 | UX | `mend encode FILE -k 3` fails ("needs exactly one FILE"): Go's flag package stops at the first positional. | Flags may now appear anywhere (own interspersed parser). |
| R2 | **Data loss** | `encode` silently overwrote an existing shard set; re-encoding with smaller k/m also left stale high-index shards of the old set behind. | Refuses if shards for BASE exist unless `-f`; `-f` first removes the old set's files. |
| R3 | **Data loss** | `decode -o X` silently overwrote an existing X. | Refuses unless `-f`. |
| R4 | **Silent wrong answer** | `verify` only trusted per-shard CRCs. A shard with a valid CRC but inconsistent content (e.g. rewritten by a buggy tool) reported HEALTHY. | Healthy sets are audited: parity re-derived from data and whole-file SHA-256 checked; mismatch reports INCONSISTENT and exits 1. |
| R5 | Ambiguity | Two shard sets with equal vote counts under one base: the first was silently chosen. | Scan now errors out with an "ambiguous" message listing both groups. |
| R6 | Hardening | Header accepted `FileSize > K*ShardSize`, which later panics/trips an internal error. | Rejected as an implausible header; shard counted corrupt. |
| R7 | UX | Report lines had trailing whitespace; `repair` printed the pre-repair table without saying so. | Cleaned; labelled "before repair", plus a "repaired" summary and list of foreign shards that were overwritten. |
| R8 | UX | Foreign shards (from a different file) were overwritten by `repair` without comment. | Called out explicitly in repair output. |
| R9 | Limit | Whole file is held in memory. | Documented in README as a known limit (not streaming). |
| R11 | **Crash** | Found by the new container tests, not by hand: `Encode` with k=0 panicked (integer divide by zero) before any validation, so `mend encode -k 0` crashed. | Parameters validated at the top of `split`; regression test added. |
| R10 | Gap | Corruption that passes CRC32 (or silent corruption when CRC is absent) can't be *located*. | Addressed by stretch feature: column-RS mode corrects unlocated errors. |

Re-run after fixes: see Phase 3 verification at the end of this file.

## Re-run after fixes
- Every scenario above was replayed against the rebuilt binary: R1–R8, R11 behave as described
  (flags anywhere; encode/decode refuse to clobber; forged-checksum shard flagged INCONSISTENT with exit 1;
  ambiguous bases rejected; `-k 0` / `-k 300` give a clean error and exit 1).
- New `container` tests (round-trip at 8 sizes incl. 0 and 1 byte; 60 randomized trials of losing exactly m shards via
  delete / bit-flip / truncation / header damage then decode + repair + re-audit; over-capacity refusal leaves no partial
  output; forced re-encode removes stale shards; forged-CRC detection; foreign + ambiguous sets; header validation) all pass.
- R10 remains open until the Phase 4 column mode ships.
- Phase 5 verification: `./verify.sh` (27 checks: vet, race-enabled unit tests, black-box CLI run of every feature, demo, mutation check) — green.
