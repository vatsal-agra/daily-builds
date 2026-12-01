# Mend
Reed-Solomon erasure/error-correcting file toolkit in Go (stdlib only).

Status: Phase 2 done — GF(256) arithmetic, RS(n,k) errata decoder, Cauchy shard erasure coding,
and shard container + CLI (`encode/verify/repair/decode/damage/demo`) all work end-to-end.
Try: `go run ./cmd/mend demo`. See PLAN.md.
