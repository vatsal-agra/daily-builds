#!/usr/bin/env bash
# End-to-end verification: unit/integration tests (with the race detector), CLI smoke tests and a live server check.
set -u
cd "$(dirname "$0")"
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
check() { local name=$1; shift; if "$@" >/tmp/rollout_verify.out 2>&1; then ok "$name"; else bad "$name"; sed 's/^/       /' /tmp/rollout_verify.out | tail -15; fi; }
has() { local name=$1 pat=$2; shift 2; if "$@" 2>&1 | grep -Eq "$pat"; then ok "$name"; else bad "$name (missing /$pat/)"; fi; }

echo "== build & vet"
check "go vet" go vet ./...
check "gofmt clean" test -z "$(gofmt -l .)"
BIN=$(mktemp -d)/rollout
check "go build" go build -o "$BIN" .

echo "== tests (race detector)"
check "go test -race ./..." go test -race -count=1 ./...

echo "== feature 1: engines"
has "tictactoe perft(9)=255168" "perft\(9\) = 255168" "$BIN" perft -game tictactoe -depth 9
has "connect4 perft(6)=117649"  "perft\(6\) = 117649"  "$BIN" perft -game connect4 -depth 6
has "othello perft(6)=8200"      "perft\(6\) = 8200"     "$BIN" perft -game othello -depth 6

echo "== feature 2/3: UCT + solver via CLI"
has "solver proves a forced Connect4 win" 'proven="win"' "$BIN" analyze -game connect4 -agent uct:500 -moves 3,0,3,0,3,1
has "engine blocks a threat"              'best move: col 4' "$BIN" analyze -game connect4 -agent uct:20000+smart -moves 3,0,3,0,3
has "terminal position is an error"       'no legal moves' "$BIN" analyze -game tictactoe -agent uct:10 -moves 0,3,1,4,2
has "illegal history rejected"            'illegal' "$BIN" analyze -game connect4 -moves 0,0,0,0,0,0,0
has "bad agent spec rejected"             'unknown agent' "$BIN" analyze -game connect4 -agent wat:1

echo "== feature 4: arena"
has "arena ranks uct above random" '^1 +uct' "$BIN" arena -game connect4 -games 6 random uct:400
has "arena rejects odd games"       'even number' "$BIN" arena -game connect4 -games 5 random uct:10
has "arena writes JSON"             'standings' bash -c "$BIN arena -game tictactoe -games 4 -json /tmp/rollout_arena.json random uct:50 >/dev/null 2>&1; cat /tmp/rollout_arena.json"

echo "== stretch: CLI play, alpha-beta, parallel, RAVE"
has "terminal play vs engine to completion" 'winner:|draw' bash -c "printf '1\n2\n3\n4\n5\n6\n7\n1\n2\n3\n4\n5\n6\n7\n1\n2\n3\n4\n5\n6\n7\n' | $BIN play -game connect4 -agent random"
has "play rejects bad side"        'human must be' "$BIN" play -game connect4 -human 5
has "alpha-beta agent analyses"    'best move' "$BIN" analyze -game connect4 -agent ab:5
has "root-parallel agent analyses" 'iterations=' "$BIN" analyze -game hex7 -agent uct:4000+w4
has "RAVE agent analyses"          'iterations=' "$BIN" analyze -game hex7 -agent rave:4000

echo "== stretch: live web server"
PORT=$((20000 + RANDOM % 20000))
"$BIN" serve -addr 127.0.0.1:$PORT >/tmp/rollout_serve.log 2>&1 &
SRV=$!
for _ in $(seq 1 50); do curl -fs "http://127.0.0.1:$PORT/api/games" >/dev/null 2>&1 && break; sleep 0.1; done
has "GET / serves the UI"      '<canvas id="board"' curl -fs "http://127.0.0.1:$PORT/"
has "/api/games lists hex9"    'hex9' curl -fs "http://127.0.0.1:$PORT/api/games"
has "/api/ai plays a move"     '"analysis"' curl -fs -X POST -d '{"game":"hex7","moves":[24],"agent":"uct:300"}' "http://127.0.0.1:$PORT/api/ai"
has "/api/ai rejects illegal"  'illegal' curl -s -X POST -d '{"game":"hex7","moves":[24,24],"agent":"uct:300"}' "http://127.0.0.1:$PORT/api/ai"
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null

echo
echo "passed=$pass failed=$fail"
[ $fail -eq 0 ]
