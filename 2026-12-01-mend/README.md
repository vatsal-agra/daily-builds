# Mend
Reed-Solomon erasure/error-correcting file toolkit in Go (stdlib only).

Status: Phase 4 done — stretch feature shipped: **column mode** (RS across shards per byte column) that finds
shards which pass their checksum but are silently wrong. Polish: overwrite protection, clean errors, flags anywhere.
Try: `go run ./cmd/mend demo`. See PLAN.md, REVIEW.md.
