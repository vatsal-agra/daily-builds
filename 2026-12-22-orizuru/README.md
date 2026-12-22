# Orizuru

A computational-origami lab. Give it a crease pattern, the lines left when you
unfold a model, and it decides whether the paper folds flat, in how many ways,
and what the result looks like layer by layer. When it can't fold, it shows
which creases are to blame and can repair them.

![The crane folding in 3-D](docs/studio-3d.png)

## Run it

Open `dist/orizuru.html` in a browser. It is one self-contained file.

The command line needs Node 20 or later and has no dependencies:

    node bin/orizuru.js check @crane
    node bin/orizuru.js explain examples/jammed.fold
    node bin/orizuru.js solve @bird -o bird.fold
    node bin/orizuru.js fold @crane --view xray -o crane.svg
    node bin/orizuru.js serve
    npm test

`--help` lists every command. `@name` is a built-in pattern; otherwise pass a
`.fold` or `.cp` file. The browser test needs Playwright and is skipped without it.

## Features

- **Crease-pattern files.** Reads and writes FOLD and `.cp`. Splits crossings,
  merges overlaps, infers the paper edge, tolerates rounding, and explains what
  it cannot accept. Solved FOLD files include the layer order.
- **Vertex analysis.** Kawasaki, Maekawa and an exact single-vertex test, with
  each failure explained.
- **Layer solver.** Finds and counts every flat folding, and chooses mountain or
  valley for unmarked creases. A separate referee re-checks states for paper
  passing through paper.
- **Studio.** Draw, flip and erase creases with a live verdict. View the model
  from the front, back or as an x-ray, peel it layer by layer, and step through
  its foldings.
- **Fold by hand.** Drag a line across the model to fold every layer; the crease
  pattern is worked out for you.
- **3-D folding.** Watch the flat sheet become the model.
- **Blame and repair.** The smallest set of creases that contradict each other,
  and a fix that keeps as many marks as it can.
- **Pattern library.** Crane, bird base, Miura-ori, square twists, maps, and two
  sheets that pass every vertex theorem yet cannot fold.

## How it decides

Vertex theorems are easy to check and not enough. The hard part is ordering the
layers, which is NP-hard in general. There is one yes/no unknown per pair of
overlapping panels: is A above B? Where creases and layers meet on a line, "paper
does not cross" turns out to be plain XOR arithmetic:

- a layer *t* passing a crease that joins *a* and *b*: `at ⊕ bt = 0`
- two creases *ab* and *cd* on the same line and side: `ac ⊕ ad ⊕ bc ⊕ bd = 0`

The only other rule is that three stacked layers are not in a cycle. Most XORs
have two terms, so they collapse the problem before any search. The crane has
638 unknowns, and 5 are left. A mountain or valley mark simply fixes one unknown,
so unmarked creases need no special treatment.

## Why trust it

- It reproduces the published counts for folding maps, up to 300,608 for 4×4.
- Vertices with 2n equal wedges fold in 2n × (closed meanders of order n) ways.
- On hundreds of random sheets its count equals a brute-force count.
- Every sheet folded by hand, where the answer is known, is recognised.
- The 3-D physics, which knows nothing of the solver, settles into the same
  flat shape.

[REVIEW.md](REVIEW.md) lists the 15 problems found while attacking it.

## Limits

No holes, slits or cuts. The 3-D motion is an animation: paper may pass through
itself on the way, and only the final flat state is verified. Counting large
unmarked patterns takes exponential time; past the time limit the count reads
"at least".

## Why this today

The ledger had nothing about paper. Origami is the rare subject where a child
can check the output by hand, the theory is genuinely hard, and the answer can be
tested against decades-old published numbers. The crane is not a copied diagram:
`scripts/make-crane.js` starts from the bird base, creases the folded sheet for
neck, tail and head, and asks the solver for the symmetric folding.

## Where a human could take this next

- Design in reverse: from a stick figure to a crease pattern (tree method).
- Fold only some layers by hand, for reverse and petal folds in the studio.
- Generate step-by-step folding diagrams.
- Clause learning, to push counting past 5×5 maps.
- Paper thickness, for sheet metal and deployable structures.
