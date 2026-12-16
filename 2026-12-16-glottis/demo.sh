#!/usr/bin/env bash
# Glottis end-to-end demo: exercises every feature and writes results to out/demo/.
# Usage: ./demo.sh [--asr]   (--asr also runs the PocketSphinx intelligibility harness)
set -euo pipefail
cd "$(dirname "$0")"
G="node bin/glottis.js"
OUT=out/demo
rm -rf "$OUT"; mkdir -p "$OUT"
step() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }

step "R1+R2: normalisation and pronunciation"
$G phonemes "Dr. Smith paid \$3.50 on Jan. 5th, 1984 — 50% more than the FBI's 2 TVs?"

step "R3+R4: speech in every voice"
for v in male female child giant whisper robot; do
  $G say "Hello! My name is Glottis. Is this the $v voice?" -v "$v" -o "$OUT/voice-$v.wav"
done

step "R3: statement vs question intonation (measured)"
$G say "You are going home." -o "$OUT/statement.wav" >/dev/null
$G say "You are going home?" -o "$OUT/question.wav" >/dev/null
$G analyze "$OUT/statement.wav" | grep F0
$G analyze "$OUT/question.wav" | grep F0

step "S3: inline markup"
$G say "I said *yes*, not no. [[rate 1.6]] This part is fast. [[reset]] [[pause 500]] [[pitch 1.4]] And this is high. {HH AH0 L OW1}" -o "$OUT/markup.wav"

step "S6: singing"
$G sing -f examples/twinkle.song -o "$OUT/twinkle.wav"
$G sing -f examples/twinkle.song --transpose 5 -v female -o "$OUT/twinkle-female.wav"
$G analyze "$OUT/twinkle.wav"

step "S1: analysis and spectrograms"
$G spectrogram "Is it raining in Seattle today?" -o "$OUT/question.png"
$G spectrogram --wav "$OUT/twinkle.wav" -o "$OUT/twinkle.png"

step "Sample rates 8 kHz … 48 kHz"
for sr in 8000 22050 48000; do $G say "Testing at $sr hertz." --sample-rate "$sr" -o "$OUT/sr-$sr.wav"; done

step "Error handling"
$G say "hi" --voice alien -o /dev/null 2>&1 || true
$G say "[[volume 11]] hi" -o /dev/null 2>&1 || true
$G sing "la:H9:1" 2>&1 || true

step "Test suite"
node --test test/*.test.js 2>&1 | grep -E '^# (tests|pass|fail)'

if [[ "${1:-}" == "--asr" ]]; then
  step "S5: intelligibility (PocketSphinx oracle)"
  python3 tools/asr_check.py --json "$OUT/asr.json" | tail -4
fi
printf '\nOutputs in %s:\n' "$OUT"; ls "$OUT"
