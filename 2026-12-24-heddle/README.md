# Heddle

A weaving laboratory. A woven cloth is a grid of yes or no: is the warp on top here? A loom is a way of factoring
that grid into threading, tie-up and treadling. So three questions weavers usually settle by experience have exact
answers, and Heddle gives them, with reasons you can check:

- **Will it hold together,** or come off the loom as two cloths?
- **Can my loom weave it,** and how few shafts and treadles will do?
- **Can this picture be woven at all?** If yes, here is the draft. If no, here is the proof.

![A double cloth pulled apart into its two layers](docs/loom.png)

## Run it

**Studio:** open `dist/heddle.html` in a browser. It is one file and works offline.

**Command line:** needs Node 18 or later; nothing to install.

    node bin/heddle.js check doubleweave
    node bin/heddle.js fit "satin 8 3" --feet 2 --treadles 5
    node bin/heddle.js show houndstooth --tile 5x5 -o cloth.png -o draft.wif
    node bin/heddle.js colour picture.txt
    node bin/heddle.js picture photo.png --width 72 --colours 2 -o woven.png
    node bin/heddle.js help

`npm test` runs the tests (the studio test needs Playwright and is skipped without it), `npm run demo` tours every
feature, `npm run build` rebuilds the studio.

## Features

1. **Drafts and WIF.** Fifteen weaves from notation (`twill 3/1/1/3`, `satin 8 3`, `tartan B8 R2 B8`). Reads and writes
   WIF, the format weaving programs exchange, including files whose headers contradict their contents.
2. **Structure.** Repeat, floats on both faces, the name of the weave, and whether it holds together. If not, it lists
   the layers from top to bottom and which threads are in each.
3. **Loom fitting.** The fewest shafts and treadles for any cloth, for rising or sinking sheds. Pressing two treadles at
   once, an 8-shaft satin needs only 5 treadles instead of 8, and Heddle proves that 4 cannot do it.
4. **Colour-and-weave.** Give it a grid of colours. It finds warp colours, weft colours and an interlacement that show
   exactly that picture, with short floats and few shafts, or proves that none exists.
5. **Studio.** Edit any part of the draft, or the cloth itself, by mouse or keyboard. Pull layers apart, watch it being
   woven, paint pictures, and follow an impossibility proof step by step on the picture.
6. **Images.** Reduces a PNG to a few yarns, weaves the closest cloth it can find, and ties down long floats at the
   points of a satin, as damask does.
7. **Yarn plan.** Closest workable sett for the actual interlacement, ends, picks, heddles per shaft, yarn by colour.
8. **Census.** How many interlacements of a given size hold together (22,730 of the 65,536 on 4 x 4), every twill on
   n shafts, and which satins exist (none on six).

![Why three slanted stripes cannot be woven](docs/proof.png)

## How it works

- **Holding together.** Draw an arrow from each thread to every thread lying over it. A group of threads lifts off
  exactly when no arrow leaves it, so the cloth is one piece when the graph is strongly connected.
- **Pictures.** Each crossing shows its warp colour or its weft colour, so every cell says "this end is that colour, or
  this pick is". Choosing one thread's colour forces others. The consequences either clash or settle for good, so the
  search never has to backtrack, with any number of colours.
- **Treadles.** The search decides which treadles make each shed. A treadle is then whatever those sheds have in common,
  and each decision can only shrink it, which rules out most choices early.

## How far to trust it

- The verdicts on holding together, tie-ups and pictures were compared with brute force on hundreds to thousands of
  small random cases, with no disagreement. Impossibility proofs are re-checked by separate code every time.
- PyWeaving, an independent program, read our WIF files to the same cloth in all 26 cases tried. Two files made by
  Fiberworks open correctly here.
- See [REVIEW.md](REVIEW.md) for the 16 faults found on the way.

![A star woven as damask](docs/damask.png)

## Limits

- "Nearest" pictures are good, not proved best. The same goes for tie-ups with many different sheds; the output says
  "least possible" only when it has been proved.
- Images usually need as many shafts as they have columns, which means a jacquard or drawloom.
- Holding together is about interlacement only. A shuttle carrying the weft from one layer to the other joins them at the edge.
- The sett rule is Ashenhurst's, for spun yarn of one thickness. Weave a sample first.
- The studio edits up to 160 threads and 32 shafts; the command line takes 4,000 each way.

## Why this today

Weaving was binary long before computers were, and nothing in this collection touched cloth. The surprise was how well
its folk questions map onto known mathematics, and that "can this picture be woven?" has a fast, complete answer.

## Where a human could take this next

- Warp and weft of different thickness, supplementary wefts, and pile.
- Fewest treadles with walking order: left and right feet alternating.
- Pictures that need a third thread: which are weavable with two wefts per pick?
- Proven-best nearest pictures, by integer programming.
- Send lift plans straight to a computer-controlled dobby loom.
