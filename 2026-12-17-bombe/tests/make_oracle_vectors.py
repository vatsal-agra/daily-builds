"""Generate tests/testdata/pyenigma_vectors.json with the independent
py-enigma implementation (pip install py-enigma). The Go test suite replays
these vectors, so the oracle is py-enigma, not this project's engine."""
import json
import random

from enigma.machine import EnigmaMachine

rng = random.Random(1939)
army = ["I", "II", "III", "IV", "V"]
naval = army + ["VI", "VII", "VIII"]
out = []
for i in range(300):
    m4 = i % 3 == 2
    rot = rng.sample(naval if (m4 or i % 3 == 1) else army, 3)
    rings = [rng.randrange(26) for _ in range(3)]
    disp = "".join(chr(65 + rng.randrange(26)) for _ in range(3))
    refl = rng.choice(["B", "C"])
    greek = None
    if m4:
        greek = rng.choice(["Beta", "Gamma"])
        rot = [greek] + rot
        rings = [rng.randrange(26)] + rings
        disp = chr(65 + rng.randrange(26)) + disp
        refl = rng.choice(["B-Thin", "C-Thin"])
    letters = rng.sample([chr(65 + j) for j in range(26)], 20)
    npairs = rng.randrange(11)
    plug = " ".join(letters[2 * j] + letters[2 * j + 1] for j in range(npairs))
    m = EnigmaMachine.from_key_sheet(rotors=" ".join(rot), reflector=refl,
                                     ring_settings=rings, plugboard_settings=plug or None)
    m.set_display(disp)
    plain = "".join(chr(65 + rng.randrange(26)) for _ in range(rng.randrange(1, 400)))
    out.append({"reflector": refl.upper(), "rotors": "-".join(r.upper() for r in rot),
                "rings": rings, "display": disp, "plug": plug, "plain": plain,
                "cipher": m.process_text(plain)})
json.dump(out, open("tests/testdata/pyenigma_vectors.json", "w"))
print(len(out), "vectors")
