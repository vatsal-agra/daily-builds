# Mend — PLAN

## Concept
Mend is a Reed-Solomon toolkit written in Go from scratch (stdlib only): GF(2^8) arithmetic,
an RS(n,k) codec that corrects **errors** (unknown corrupted bytes, Berlekamp–Massey + Chien + Forney)
and **erasures** (known missing bytes), and a file tool that splits a file into `k` data + `m` parity
shards, survives loss/corruption of any `m` shards, and repairs them.

## Why interesting
Reed-Solomon underpins QR codes, CDs, RAID-6, Ceph, Backblaze vaults. Implementing the full
algebraic decoder (not just matrix erasure coding) shows both views of the same code.

## Architecture
- `gf/` — GF(256) tables (poly 0x11d), polynomial ops over the field.
- `rs/` — codec: systematic encoder (generator polynomial), syndromes, errata decoding
  (erasure locator + Berlekamp–Massey on modified syndromes, Chien search, Forney magnitudes).
- `shard/` — erasure coding of blocks across shards: Vandermonde/Cauchy matrix encode,
  Gauss-Jordan reconstruct over GF(256) from any k shards.
- `container/` — shard file format (header, per-shard CRC32, file hash), split/verify/repair/join.
- `cmd/mend` — CLI: `encode`, `verify`, `repair`, `decode`, `corrupt` (test damage tool), `demo`.

## Features
Required:
1. **GF(256) + polynomial arithmetic** — verified against field axioms.
2. **RS(n,k) errata decoder** — corrects up to t errors and e erasures with 2t+e ≤ n-k; detects failure.
3. **Shard erasure coding (Cauchy matrix)** — any k of k+m shards reconstruct data.
4. **Shard container + CLI** — split file into shards with CRCs, verify, repair missing/corrupt shards, rejoin with SHA-256 check.
Stretch:
5. **Bit-error / burst-error interleaving** — interleaver so a burst hits many codewords lightly; demo burst survival.
6. **Shard-level per-byte-column error correction** — use RS(n,k) across shards to correct silently corrupted shards without CRC (unknown location).
7. **HTML visual report** of damage/repair (stretch, if time).
