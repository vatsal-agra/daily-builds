# Mend
Reed-Solomon erasure/error-correcting file toolkit in Go (stdlib only).

Status: Phase 3 done — adversarial review found 11 issues (REVIEW.md), all fixed, with regression tests.
Core: GF(256), RS(n,k) errata decoder, Cauchy shard erasure coding, shard container + CLI
(`encode/verify/repair/decode/damage/demo`). Try: `go run ./cmd/mend demo`. See PLAN.md.
