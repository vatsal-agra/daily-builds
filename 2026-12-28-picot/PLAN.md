# Picot: plan

**Concept.** A crochet compiler. Describe a stuffed toy as a few solid parts (or load a 3-D mesh)
and Picot writes the crochet pattern for it: every round, every increase and decrease, and where to
sew each part. It also reads patterns. Paste a written one and it checks the arithmetic, points at
the likely typo, and shows the shape the yarn would make.

**Why it is interesting.** A crochet pattern is a program that prints a curved surface. The only
instructions are "one stitch", "two in one" and "two together", and all the curvature comes from
where those fall. So there is a real compiler here (shape to stitches), a real type checker (each
round must use up exactly the stitches of the one before), and a real test: relax the finished text
as a net of springs and see whether the shape comes back.

**Not a repeat.** Heddle (24 Dec) was weaving: flat interlacement and draft algebra. This is curved
surfaces, geodesics and physics. No code or idea is shared.

## Architecture

    toy file --> solids --> triangle mesh --> geodesic distance --> level curves, one per round
                                                                       |
         written pattern <-- repeat finder <-- stitch matching <-- stitch counts
               |
          pattern reader/checker --> stitch net --> spring relaxation --> compare with the solid

- `src/pattern.js`  reader, checker, typo finder
- `src/fabric.js`   stitch net and relaxation; sees only what the text says
- `src/shapes.js`, `src/mesh.js`, `src/geodesic.js`  solids, OBJ, splitting, distances, level curves
- `src/compile.js`  counts, matching, text
- `src/toy.js`      toy files, parts, sewing, eyes, comparison
- `bin/picot.js`    command line; `web/` studio, built into one offline HTML file

Plain JavaScript modules, no dependencies. One engine for Node and the browser.

## Features

Required
1. **Pattern reader and checker**: ordinary written US (or UK) notation, stitch arithmetic checked
   per round, faults located, one-number typos found.
2. **Yarn simulator**: from the text alone to a stuffed 3-D shape.
3. **Shape compiler**: any ball, bent tube or turned profile to a pattern, including increases
   placed off-centre to make bends.
4. **Whole toys**: several parts, open edges where they meet, sewing positions in rounds and
   stitches, eye positions, mirrored pairs.

Stretch
5. **Studio**: a browser app with stitches drawn in 3-D, live pattern, and a round-by-round
   follow-along mode.
6. **Colour work**: stripes and patches, with colour changes written into the rounds.
7. **Mesh import**: an OBJ is split where it forks, and each limb becomes its own piece.
8. **Yarn estimate** per colour.
