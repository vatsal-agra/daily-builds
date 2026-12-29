# Trammel

**Draw a curve. Get a machine that draws it, and the files to cut it out.**

![The studio: a six-bar linkage tracing a bean-shaped curve](docs/studio.png)

A linkage is a few rigid bars joined by pins. Turn one bar and a point on
another traces a curve: that is how walking toys, windscreen wipers and old
steam engines get their motion. Trammel works backwards. You draw the motion, it
finds the bars, stacks them so nothing collides, and writes a cut sheet.

## Run it

Open `trammel.html` in a browser. It is one file and works offline. Draw on the
mat, press **Find machines**, pick one, and open **Workshop** for the files.

From a terminal (Node 18 or later, nothing to install):

```sh
node cli.js draw bean --out out        # named shape, SVG path or points file
node cli.js build out/design-1.txt --out out/shop
node cli.js check jansen               # does it turn? where is it weak?
node cli.js cognates hoeken            # other four-bars, same curve
node cli.js walk jansen --pairs 3
node cli.js help
./demo.sh                              # every feature, then all tests
```

The studio test in `demo.sh` needs Playwright; nothing else does.

## Features

- **Motion engine.** Machines are short text files ([example](examples/bean/design-1.txt)).
  Exact positions and velocities, the crank angles where it jams, and the worst
  force angle at each joint (90° pushes squarely, near 0° binds).
- **Curve to linkage.** Closed loops or open strokes, four or six bars. Several
  different designs, each with its measured error. No answers are stored.
- **Workshop.** Gives each bar a layer so that no bar, bolt, nut, spacer or pen
  touches another during the turn. Writes SVG and DXF cut sheets, a parts list and
  assembly steps. If the machine is too cramped, finds the smallest size that works.
- **Cognates.** Every four-bar curve is drawn by three different four-bars. Shows
  the others and which can be motor driven.
- **Studio.** Draw, compare, drag pivots, edit the text, undo, peel back layers, export.
- **Walker.** Uses the curve as a footstep: distance, bob, foot drag, tipping.
- **Moving pictures.** Any machine as one [animated SVG](examples/bean/design-1.svg).

## How close does it get?

Best design at the normal setting, for a curve 100 mm across, with every joint
kept above a 25° force angle. Typical error is root mean square distance.

| curve | four-bar | six-bar |
|---|---|---|
| straight stroke | 0.01 mm | 0.01 mm |
| bean | 0.17 mm | 0.02 mm |
| ellipse | 0.15 mm | 0.02 mm |
| egg | 0.45 mm | 0.04 mm |
| figure eight | none found | 0.11 mm |
| half-moon step | 0.45 mm | 0.13 mm |
| triangle | 3.3 mm | 0.7 mm |
| square | 5.7 mm | 2.6 mm |
| heart | 3.7 mm | 2.9 mm (14 mm at the notch) |

Smooth shapes work very well. Sharp corners are hard for so few bars. Searches
took 5 to 15 seconds here.

## How it works

1. Trace tens of thousands of random linkages and compare each with your curve
   after the best shift, turn and resize.
2. Improve the best few by least squares, first on proportions, then on every
   real dimension.
3. Measure the result again with the exact engine and try to stack it.

Layers come from a search over which pairs ever touch. Collision checks look
closer wherever movement between two samples could hide a contact.

## What was checked

A separate test reads only the exported cut sheet and assembly text, lays the
parts on their pins, and paints them pixel by pixel through the turn looking for
overlaps. Layer counts match brute force on small machines. Hidden four-bars are
found again from their curves alone. The walker matches a rimless wheel, which has
a known answer. See [REVIEW.md](REVIEW.md) for the bugs this turned up.

## Limits

- Nobody has cut one yet. Everything here is geometry: no friction, weight or flex.
- The collision check is careful but is not a formal proof.
- Cut lines are nominal. Allow for your cutter's kerf, and test a hole first.
- One motor, pin joints only: no sliders, gears or cams.
- Workshop files cover one linkage, not a whole walker.
- Finding nothing better does not prove that nothing better exists.

## Why this today

Going from a linkage to its curve is schoolbook geometry, but going back has no
formula, and the answer is something you can hold. The ledger had nothing about
mechanisms, and the stacking puzzle turned out as interesting as the search.

## Where a human could take this next

- Cut `examples/bean/workshop` in 3 mm acrylic and compare the drawn curve.
- Add sliders and gears; geared five-bars would reach curves that these cannot.
- Search directly for walking legs, scoring stride and foot drag.
- Support shafts from both sides, which would allow drag links.
- Match timing as well as shape: slow stroke, quick return.
