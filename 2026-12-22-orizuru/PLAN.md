# Orizuru — plan

**Concept.** A computational-origami laboratory. Give it a crease pattern (the
line drawing you get by unfolding a model) and it decides whether the paper
folds flat, in how many distinct ways, and what the result looks like, layer by
layer. If the answer is "it doesn't", it says which creases are to blame.

**Why it's interesting.** Deciding flat-foldability is NP-hard (Bern & Hayes
1996), and the hard part is not geometry but *layer ordering*: every vertex can
be locally perfect while the whole sheet is still impossible because paper would
pass through itself. It is also a problem with superb independent ground truth:
counting foldings of an m×n map is a famous unsolved-in-closed-form sequence, so
a correct solver must reproduce the OEIS numbers. No earlier ledger entry
touches origami, paper or folding.

**Stack.** Plain ES-module JavaScript, zero dependencies. The same engine runs
in a Node CLI and in a browser studio.

## Architecture

    file (.fold / .cp) ─► io ─► planarize ─► CreasePattern (V, E, faces)
                                                │
                    local.js  ◄─────────────────┤  Kawasaki, Maekawa, exact crimp test
                                                ▼
                                fold.js   reflect faces through creases, closure check
                                                ▼
                                layers.js overlay of folded sheet ─► cells ─► constraints
                                                ▼
                                solver.js parity union-find + XOR/NAE search
                                                ▼
                      verify.js (independent)   render.js (SVG)   web studio

**Solver idea.** One boolean per overlapping face pair ("A above B").
Paper can't cross itself where creases meet other layers; written over GF(2):
- crease vs. passing layer: `AC ⊕ BC = 0`
- crease vs. crease on the same line and side: `AC ⊕ AD ⊕ BC ⊕ BD = 0`
  (interleaving is exactly the odd-parity case; the one bad even case is cyclic)
- three layers over a common point: not cyclic (`NAE`)

A mountain/valley mark is just a unit fact, so *unassigned* creases need no
separate algorithm: the same search invents the assignment.

## Features

Required
1. **Crease-pattern I/O and repair** — FOLD and .cp read/write, planarisation
   (crossings, T-junctions, duplicates), boundary inference, precise errors.
2. **Local analysis** — Kawasaki, Maekawa and an exact single-vertex test at
   every vertex, each failure explained.
3. **Global layer solver** — fold, find states, count them all, assign
   mountain/valley to unmarked creases; every state re-checked by an
   independent verifier.
4. **Rendering + browser studio** — crease pattern and true folded form (front,
   back, x-ray, peel by layer); draw, toggle and delete creases live.

Stretch
5. **Fold by hand** — fold through all layers along any line; crease pattern is
   derived. Also the generator of ground truth for tests.
6. **3-D folding simulation** — bar-and-hinge physics animating sheet → model.
7. **Blame and repair** — minimal set of contradictory creases, and a fix.
8. **Pattern library** — Miura, twists, maps, bird base, and a full crane.
