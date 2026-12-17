"""Differential check: every vector produced by the Go engine must match the
independent py-enigma implementation (pip install py-enigma).

    BOMBE_VECTORS=/tmp/v.json go test ./enigma -run CrossCheck
    python3 tests/pyenigma_crosscheck.py /tmp/v.json
"""
import json
import sys

from enigma.machine import EnigmaMachine

THIN = {"B-THIN": "B-Thin", "C-THIN": "C-Thin"}
GREEK = {"BETA": "Beta", "GAMMA": "Gamma"}


def main(path):
    vecs = json.load(open(path))
    bad = 0
    for i, v in enumerate(vecs):
        rotors = " ".join(GREEK.get(r, r) for r in v["rotors"].split())
        m = EnigmaMachine.from_key_sheet(
            rotors=rotors,
            reflector=THIN.get(v["reflector"], v["reflector"]),
            ring_settings=v["rings"],
            plugboard_settings=v["plug"] or None,
        )
        m.set_display(v["display"])
        got = m.process_text(v["plain"])
        if got != v["cipher"]:
            bad += 1
            if bad <= 5:
                print("MISMATCH", i, v["rotors"], v["reflector"], v["rings"], v["display"])
    print(f"{len(vecs)} vectors, {bad} mismatches")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main(sys.argv[1])
