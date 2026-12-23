# Belfry

A change-ringing laboratory. English church bells are not rung to tunes: they ring permutations. Each *row*
strikes every bell once, a bell may move only one place between rows, and a *true* touch never repeats a row.
Belfry reads ringers' notation, works out what a method is, proves compositions, writes new ones, proves some
impossible, and rings them aloud with you on one of the ropes.

![Ringing the tenor to Plain Bob Major](docs/ring.png)

## Run it

**Web app:** open `dist/belfry.html` in a browser. It is one file and works offline.

**Command line:** needs Node 18 or later; nothing to install.

    node bin/belfry.js info "Cambridge Surprise Major"
    node bin/belfry.js prove "Cambridge Surprise Minor" "3(WHW)"      # the extent: all 720 rows
    node bin/belfry.js compose "Bristol Surprise Major" --length 5000-5200 --parts 5 --fix 78
    node bin/belfry.js theorem "Grandsire Triples"
    node bin/belfry.js find --standard
    node bin/belfry.js ring "Plain Bob Doubles" -o bells.wav
    node bin/belfry.js help

`npm test` runs the tests (the browser test needs Playwright and is skipped without it), `bash demo.sh` tours
every feature, `npm run build` rebuilds the web page.

## Features

1. **Method analyser.** Any place notation or library name gives class, lead head and code, symmetry, hunt
   bells, truth and false course heads. On 22,181 library methods it matches the Central Council's own columns
   on every field but one symmetry.
2. **Composition prover.** Plains, bobs, singles, calling positions, nested repeats, spliced methods and your
   own calls. A false touch is reported with each repeated row and both places it occurs.
3. **Composer.** Exact falseness lists, equal parts, bells kept together, ranking by music. Each result is rung
   again by the prover. If a search finishes with nothing, that is a proof; if it is cut short, it says so.
4. **Bells and blue lines.** Synthesised bells with hum, tierce and nominal, the open handstroke lead, WAV files,
   and SVG diagrams.
5. **Ring a bell.** Take a rope in the browser with the space bar or a tap. Every blow is timed, and it tells you
   whether you are late, early or uneven between strokes.
6. **Impossibility proofs.** Thompson showed in 1886 that Grandsire Triples has no extent using only plain and
   bobbed leads. Belfry derives the parity argument for any method and prints it step by step.
7. **Method finder.** Lists all symmetric methods obeying your rules. The standard rules for Minor give exactly
   the published 147 (178 with single changes), and all of them turn out to be named.
8. **Music.** Roll-ups, combination roll-ups, queens, kings, tittums, backrounds.

## How far to trust it

- The composer was compared with an independent brute-force enumeration on 182 small methods: identical results.
- The analyser's rules were tuned against the same library they are measured on. That shows they follow the
  Council's conventions, not that they predict unseen cases.
- The one mismatch, Te Deum Singles, is palindromic by its own notation but not listed so in the library.

## Limits

- The composer looks only for touches that come round at a lead end, and stops at 60,000 distinct leads, so on
  nine or more bells keep some together. A full 5,040 of Grandsire Triples was not found in short runs.
- "Not ruled out" from the theorem means exactly that; it is not a construction.
- Jump changes are not supported. The library snapshot is from November 2020 and stops at 16 bells here.
- The trainer uses the audio delay your browser reports; Bluetooth headphones may report it badly.

## Why this today

Ringers were working through group theory a century before it had a name, for exercise, in cold towers. The
subject is exact, has published answers to check against, contains a real theorem, and ends in something you can
hear. Nothing else in this repository touches it.

## Where a human could take this next

- Move the search to Rust or WebAssembly and look for real peals of Grandsire and Stedman Triples.
- Spliced composing: let the composer choose the method for each lead.
- Ring together over a network, one bell each.
- Learn a method in stages: one lead, then the course, then with bobs.
- Print falseness groups by their conventional letters.

Method data: see [data/NOTICE.md](data/NOTICE.md). Design notes: [PLAN.md](PLAN.md). Review: [REVIEW.md](REVIEW.md).
