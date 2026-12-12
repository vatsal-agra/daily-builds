#!/bin/sh
# Runnable tour of every Shockwave feature. Usage: sh demo.sh
set -e
cd "$(dirname "$0")"
step() { printf '\n\033[1;33m━━ %s\033[0m\n' "$1"; }
step "1. Phantom jam on a ring (IDM, Sugiyama 2008)";            node cli.js ring --duration 400
step "2. Fundamental diagram vs analytic IDM curve";             node cli.js fd --densities 10,20,30,50,80,120
step "3. Wilson string stability vs simulation";                 node cli.js stability
step "4. Highway on-ramp: MOBIL merging + bottleneck";           node cli.js highway --duration 1200
step "5. Signalised grid (max-pressure)";                        node cli.js grid --controller maxpressure --duration 1200
step "6. Controller tournament with 95% CIs";                    node cli.js compare --seeds 3 --duration 1200
step "7. Lane closure + moving bottleneck";                      node cli.js incident
step "8. JSON scenario file";                                    node cli.js scenario examples/highway-incident.json
step "Web visualizer: run 'node cli.js serve' and open http://localhost:8080/"
