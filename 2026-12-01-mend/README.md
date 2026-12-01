# Mend

**Reed-Solomon erasure- and error-correcting file shards, written from scratch in Go (standard library only).**

Mend splits a file into `k` data shards plus `m` parity shards. Lose or damage *any* `m` of them — delete files,
flip bits, truncate, wreck headers — and `mend` still rebuilds the file byte-for-byte, checked against a stored SHA-256.
It is the same math behind QR codes, CDs, RAID-6 and Ceph, implemented twice: as a matrix erasure code (fast) and as a
full algebraic decoder (Berlekamp–Massey + Chien + Forney) that can even find shards that are wrong *without any checksum noticing*.

## Run it

```bash
cd 2026-12-01-mend
go run ./cmd/mend demo          # self-contained tour: encode, wreck, verify, repair, decode, silent corruption
./verify.sh                     # 27 checks: vet, race-enabled tests, black-box CLI run, demo, mutation check
go build -o mend ./cmd/mend

./mend encode -k 10 -m 4 -o shards photo.jpg      # -> shards/photo.jpg.000.mend … .013.mend
./mend verify shards/photo.jpg                    # exit 0 healthy, 1 degraded/inconsistent, 2 lost
./mend damage -delete 1,2 -flip 3 shards/photo.jpg   # (testing) break things on purpose
./mend repair shards/photo.jpg                    # rewrite missing/corrupt shards from survivors
./mend decode -o photo.recovered.jpg shards/photo.jpg
./mend encode -mode column -k 6 -m 4 file         # column mode, see below
```

Requires Go ≥ 1.21 (developed on 1.24). No dependencies.

## Features

Required
1. **GF(2^8) field + polynomial arithmetic** (`gf/`) — log/antilog tables over 0x11d; field axioms, a slow carry-less reference multiply and polynomial identities are all tested exhaustively.
2. **RS(n,k) errata decoder** (`rs/`) — systematic encoder, syndromes, erasure-seeded Berlekamp–Massey, Chien search, Forney magnitudes. Corrects `t` unknown errors plus `e` known erasures whenever `2t+e ≤ n−k`, and *rejects* anything beyond that instead of returning garbage. Matches the ISO 18004 QR-code known-answer vector.
3. **Cauchy-matrix shard erasure coding** (`shard/`) — systematic `k+m` coding over GF(256); any `k` shards rebuild the rest (all 35 survivor sets of a 4+3 code checked exhaustively; Gauss-Jordan inversion).
4. **Shard container + CLI** (`container/`, `cmd/mend`) — self-describing shard files (magic, k, m, index, sizes, file SHA-256, per-shard CRC32, header CRC), `encode / verify / repair / decode / damage / demo`, atomic writes, outputs only released after SHA-256 verifies.

Stretch (shipped)
5. **Column mode** — Reed-Solomon runs *across* the shards for every byte offset. CRC failures count as erasures (cost 1), and the decoder additionally pinpoints shards whose checksum passes but whose bytes are wrong (cost 2). `verify` flags them, `repair` fixes them, `decode` reads through them. Budget per byte column: `2·silent + lost ≤ m`.

Safety / polish: refuses to overwrite shard sets or outputs without `-f`; flags can go anywhere; ambiguous or foreign shards are detected and reported; healthy sets are deep-audited (parity re-derived, SHA-256 checked); clear exit codes; empty and 1-byte files, `k=1`, and `k+m=256` all work.

## Verification
29 Go tests (randomized round-trips against exactly-at-capacity damage, exhaustive subsets, over-capacity refusal, forged-CRC detection, CLI lifecycle) plus `verify.sh`, which also mutates the Forney formula and confirms the suite catches it.
Adversarial review log: `REVIEW.md` (11 findings, all fixed — including a divide-by-zero crash on `-k 0` found by the tests).

## Why I built this today
No earlier entry in this repo covers error-*correcting* codes, and Reed-Solomon is a rare case where a beautiful algebraic idea (a codeword is a polynomial; damage is detectable by evaluating it) directly saves real data. Building both the matrix view and the syndrome view of the same code, then making them cooperate in column mode, was the interesting part.

## Known limits
- Whole files are read into memory (no streaming); ~10 MB/s for column mode, much faster for Cauchy mode.
- `verify` in Cauchy mode can *detect* a CRC-valid-but-wrong shard but cannot say which one; use column mode for that.
- If every shard header is destroyed nothing can be recovered (parameters live in the headers).
- One shard set per BASE; a base holding two equally-sized sets is rejected as ambiguous.

## Where a human could take this next
- Streaming/chunked encoding with a stripe size, so multi-GB files and bounded memory work; parallelize columns across goroutines.
- Replace the byte-at-a-time GF multiply with table/SIMD (PSHUFB, GFNI) kernels like Intel ISA-L.
- Store a redundant copy of the header (or put it in parity) to survive total header loss.
- Interleaved RS(255,223) with burst-error spreading, or LDPC/Raptor codes for rateless streams.
- A FUSE mount or `tar`-style multi-file archives with per-file recovery; scrub daemon that periodically verifies and repairs.
