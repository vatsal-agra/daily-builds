#!/bin/sh
# Run Podium from anywhere: ./podium.sh <command> ...
DIR="$(cd "$(dirname "$0")" && pwd)"
PYTHONPATH="$DIR${PYTHONPATH:+:$PYTHONPATH}" exec python3 -m podium "$@"
