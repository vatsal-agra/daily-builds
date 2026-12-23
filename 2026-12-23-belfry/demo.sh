#!/usr/bin/env bash
# A tour of every feature, using the real program. Stops at the first failure.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
b() { printf '\n$ belfry %s\n' "$*"; node bin/belfry.js "$@"; }
b info "Cambridge Surprise Major"
b audit --stage 6
b prove "Cambridge Surprise Minor" "3(WHW)"
printf '\n(a false touch, exit status 1)'; b prove "Plain Bob Minor" "W" || [ $? -eq 1 ]
b prove "Plain Bob Minor" "<Kent> p <Cambridge> p <Plain Bob> p" || [ $? -eq 1 ]
b compose "Bristol Surprise Major" --length 5000-5200 --parts 5 --fix 78 --count 2
printf '\n(an exhausted search is a proof)'; b compose "Plain Bob Minor" --length 361-720 --calls b || [ $? -eq 1 ]
b theorem "Grandsire Triples"
b find --standard --count-only
b find --standard --singles --count-only
b line "Cambridge Surprise Minor" -o "$tmp/line.svg"
b ring "Plain Bob Doubles" -o "$tmp/bells.wav" --rows 20
node scripts/build.js
printf '\nAll features ran.\n'
