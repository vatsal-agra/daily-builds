# Meniscus

A lens-design laboratory. Describe a lens and Meniscus traces light through it, shows what is
wrong with the image and which surface causes it, and moves the glass until the image is good.
Or give it only a specification and it invents a lens.

Asked for 50 mm, f/5, a 20° half field and three elements, it starts from random glass and in two
seconds arrives at the Cooke triplet, the design H. Dennis Taylor patented in 1893. Nothing in the
program knows that lens. The best one blurs a point to 4.2 µm; the textbook triplet in `designs/`
manages 12.2 µm (the invented one uses denser modern glass, and
is measured over a slightly narrower range of colours).

![The studio with an invented triplet](docs/invent.png)

## Run it

Open `dist/meniscus.html` in a browser. It is one file and works offline.

For the command line you need Rust and nothing else:

```
cargo build --release
target/release/meniscus help
target/release/meniscus invent --efl 50 --f 5 --field 20 --elements 3
./demo.sh             # a tour of every command
cargo test --release  # 29 tests
```

To rebuild the page after a change: `rustup target add wasm32-unknown-unknown`, then
`node web/build.mjs`. `node test/studio.mjs` drives it in a real browser (needs Playwright).

## Features

**Core**
- **Ray engine.** Spheres, conics and aspheres; 137 real glasses and plastics; near and distant
  objects; rays aimed at the true stop; vignetting. Says what cannot be built, and why.
- **Analysis.** Seven aberrations for every surface, spots, ray errors, wavefront error,
  diffraction MTF, distortion, brightness and field curvature.
- **Optimiser.** Damped least squares on exact derivatives, carried through the ray trace by dual
  numbers. Focal length or magnification is held, glass stays thick enough to grind, and marked
  glasses are swapped for better ones.
- **Inventor.** Thousands of random starts, a cheap third-order pass, then real rays, then glass
  choice. Returns several distinct designs, for 1 to 6 elements (1 to 5 in the studio).

**Extra**
- **Studio.** Drag a surface and watch every plot follow.
- **Pictures.** A test card or your own photo as the lens would show it, whole or close up.
- **Workshop.** Simulates lenses made with real errors in radius, thickness, index, centring and
  tilt, and ranks which error hurts most.

![Aberrations by surface](docs/aberrations.png)

## Lens files

```
name Cooke triplet
aperture 10                 # width of the beam in mm, or f/5
field 0 14 20               # degrees; mm off centre if there is an `object` distance
waves 480 550* 650          # nm; * is the main one
#    radius     gap       glass
s    22.01359~  3.25896   N-SK16~
s    -435.76    6.00755
s    -22.21328  0.99997   F2
stop 20.29192   4.75041             # `stop` marks the surface that limits the beam
s    79.6836    2.95208   N-SK16
s    -18.39533  focus               # puts the image at the paraxial focus
```

`~` marks what the optimiser may change. A surface can also carry `k=` (conic), `a4=` to `a10=`
(asphere) and `semi=` (clear radius); glass can be made up as index/Abbe number, `1.62/60`. An
optional line such as `limits centre=1 edge=0.8 air=0.1 length=80 back=20` sets the smallest glass
and air thicknesses, the greatest length and the least room behind the lens.

## How far to trust it

- Rays match two unrelated programs, Optiland and RayOptics, to 0.000000000001 mm on every
  example lens.
- Spot sizes and MTF match figures worked out from Optiland's rays by adding up light waves
  directly: to 0.05 µm, and to about 0.01 in contrast.
- Third-order theory agrees with real rays at small apertures, field curvature with Coddington's
  equations, brightness with a count of the light, and derivatives with finite differences.
- Run `test/outside.py` to repeat the outside comparison (`pip install optiland rayoptics`).

## Limits

- Refracting, centred lenses only: no mirrors, zooms, gratings or coatings, and no lenses with the
  entrance pupil at infinity.
- The inventor finds good designs, not provably the best ones. Another seed often gives a slightly
  different answer, and with five or six elements the results are far from expert work.
- Its designs may use thick or costly glass. Price, weight and ghost reflections are ignored.
- The optimiser minimises blur and distortion, not MTF, and pays no attention to `semi`.
- Pictures leave out diffraction. The workshop grades are round numbers, not a maker's quote.
- Glass data is SCHOTT's 2017 list from refractiveindex.info; a few glasses are discontinued.

## Why this, today

Refraction is one line of physics, yet good lenses took centuries and still carry their inventors'
names. I wanted to know whether those shapes are accidents of history or simply where the problem
leads. For three elements the answer looks clear: every seed I tried led to the Cooke triplet.

## Where a human could take this next

- Mirrors and folded paths, which would open up telescopes.
- Several configurations at once, for zoom and close focus.
- Optimise for yield, so that the inventor prefers lenses that survive the workshop.
- Trace double reflections to find ghosts and flare.
- Give six elements a much longer search and see whether the double Gauss turns up too.

## Layout

`src/` is the engine, `web/` the studio source, `dist/` the built page, `designs/` example lenses,
`tests/` and `test/` the checks. [PLAN.md](PLAN.md) is the original plan and
[REVIEW.md](REVIEW.md) lists the 21 problems found and fixed.
