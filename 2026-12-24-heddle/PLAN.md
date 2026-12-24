# Heddle: plan

## Concept
A weaving laboratory. A woven cloth is a binary matrix (which thread is on top at each crossing), a loom is a
factorisation of that matrix (threading x tie-up x treadling), and several questions weavers settle by experience
have exact answers. Heddle answers them:

- **Will it fall apart?** Some innocent-looking drafts come off the loom as two separate cloths, or as loose
  threads. A cloth holds together exactly when a directed graph on its threads is strongly connected.
- **Can my loom weave it?** Fewest shafts and treadles, and, if you may press two treadles at once, the smallest
  "skeleton" tie-up. That last one is a set-basis problem (NP-hard), solved exactly with a proof of minimality.
- **Can this coloured picture be woven at all?** Each cell must show either its warp or its weft colour, so the
  picture is a system of clauses `warp[j] = P  or  weft[i] = P`. For two colours that is 2-SAT; for any number of
  colours it is a "0/1/all" constraint problem and still polynomial. So the answer is yes with a draft, or no with a
  short proof.

## Why it is interesting
It is the oldest digital technology, no earlier entry in the ledger touches textiles, and the mathematics is real
and checkable: strong connectivity, a Landau-type score condition, set basis, 0/1/all constraints, graph colouring.

## Architecture
Plain JavaScript modules with no dependencies, one engine for the command line and the browser.

    src/draft.js      loom model: threading, tie-up, treadling or lift plan, both shed types -> drawdown
    src/wif.js        Weaving Information File reader and writer (the format weaving software exchanges)
    src/library.js    weave notation: "twill 2/2", "satin 8 3", "doubleweave", named colour-and-weave effects
    src/structure.js  repeat, floats, layers, holds-together verdict with certificate, classification
    src/fit.js        cloth -> loom: least shafts and treadles, exact skeleton tie-ups
    src/colour.js     picture -> cloth: solver, proof of impossibility, proof checker, nearest weavable picture
    src/project.js    sett, yarn and heddle calculator
    src/census.js     counts of weaves, by enumeration and by formula
    src/render.js     cloth raster and draft SVG;  src/png.js  PNG reader/writer for the command line
    bin/heddle.js     command line;  web/  the studio, built into one offline HTML file

## Features
Required
1. **Draft engine and WIF**: loom model, weave library, read and write real WIF files.
2. **Structure analyser**: repeat, floats on both faces, weave family, holds together or not, layers with a
   certificate that can be checked by eye.
3. **Loom fitting**: any cloth to a minimal loom set-up; skeleton tie-ups for two or more feet, proved minimal.
4. **Colour-and-weave solver**: any grid of colours to a weavable draft with a float limit, or a proof that
   none exists.

Stretch
5. **Studio**: browser loom with editable draft, shaded cloth, layers you can pull apart, picture painter.
6. **Nearest weavable picture**: PNG in, closest weavable cloth out.
7. **Project calculator**: sett from the actual interlacement, yarn per colour, heddles per shaft.
8. **Census**: how many weaves hold together, counted two independent ways.

## How it will be checked
Independent oracles: brute force over all thread subsets, the score condition, exhaustive small tie-up and colouring
searches, the published PyWeaving package, WIF files written by commercial software, and known integer sequences.
