# Picot

A crochet compiler. Describe a stuffed toy as a few solid shapes, or load a 3-D model, and Picot
writes the pattern: every round, every increase and decrease, where to sew each part and which
stitches the eyes go on. It also works backwards. Paste a written pattern and it checks that every
round adds up, suggests a fix for typos, and shows the shape the yarn would make.

![The studio with a crocheted bear](docs/studio.png)

## Run it

Open `studio.html` in a browser. It is one file and works offline.

The command line needs Node 18 or later and nothing else:

```
node bin/picot.js make examples/bear.toy             # shape to pattern
node bin/picot.js check examples/typo.txt            # find mistakes in a pattern
node bin/picot.js shape pattern.txt --obj out.obj    # pattern to shape
node bin/picot.js mesh model.obj --size 130          # 3-D model to pattern
./demo.sh                                            # every feature, then the tests
```

After changing the source, rebuild the studio with `node web/build.mjs`. `node test/studio.mjs`
checks it in a real browser (needs Playwright).

## Features

**Core**
- **Pattern checker.** Reads patterns the way people write them, in US or UK terms. Names the line
  that does not add up and offers one-number fixes that also suit the next round.
- **Yarn simulator.** Turns the text into a net of springs, stuffs it, and lets it settle.
- **Shape compiler.** Balls, bent tubes and turned profiles. Shaping goes where the surface curves;
  bends use taller stitches on the outside.
- **Whole toys.** Parts are left open where they join and come with sewing positions, eye positions
  and mirrored pairs.

**Extra**
- **Studio.** Every stitch drawn in 3-D, a slider for any number you click, a map of how far each
  stitch is from the shape you asked for, and a crochet-along mode that remembers your place.
- **Colour.** Stripes and patches, with the colour changes written into the rounds.
- **3-D models.** An OBJ is split where it forks, and each limb becomes a piece of its own.
- **Yarn estimate** for each colour.

![Checking a pattern](docs/check.png)

## Describing a toy

Sizes are in millimetres; x is sideways, negative y is the front, z is up.

```
toy Bear
gauge 5.1 x 4.6                 # width and height of one of your stitches
color brown #a8744a
color cream #f0e0c4

part body brown
  ball 32 28 38                 # radius in x, y, z
  patch cream ball 21 16 25 at 0 -24 -4
part arm brown pair on body     # `pair` mirrors it, `on` says what it is sewn to
  tube 24 -4 24 10 / 40 -10 10 10 / 44 -20 -10 11      # x y z radius, point by point
part hat cream on body
  lathe 0 60 / 14 50 / 20 34    # radius and height, top to bottom
eyes 6 on body at 10 -26 14
```

Also `at` and `turn` to place a part, `start top` to choose where the first round goes, and
`stripes brown 2 cream 1`.

## How it works

Each round is a curve at equal distance from the starting point, measured along the surface. The
length of the curve gives the number of stitches. Two neighbouring rounds are then matched stitch
to stitch, and wherever one stitch has to serve two, or two serve one, there is an increase or a
decrease. On a bent tube the rounds go straight across instead, and tall and short stitches are
mixed so that both sides of the bend reach the right length.

The result is written as text. Only that text goes to the simulator, so comparing its shape with
the original is a fair test. If the shape is off, the compiler aims the other way and tries again.

## How good is it?

- For the bear, every part typically lands within 1.2 mm of the shape asked for; stitches are 5 mm
  wide. The worst single stitch is 5.7 mm off.
- On about 235 random solids the median error was about 1 mm for tubes and turned shapes and 2 mm
  for lopsided balls. Every pattern added up.
- **Nobody has crocheted one yet.** All of this is measured in simulation, and the stiffness,
  stuffing and yarn-length figures are reasonable guesses, not measurements.
- Flat stuffed pieces puff up, and a whole animal model is rougher (3 to 5 mm on the body).
- Rounds only: no flat rows, chain spaces or slip stitches inside a round.

[REVIEW.md](REVIEW.md) lists the problems found along the way.

## Why this, today

A crochet pattern is a program whose output is a curved surface, written in an instruction set of
about three words. That makes a real compiler with a real type checker, and a finished toy as the
test of whether it worked.

## Where a human could take this next

- Crochet the bear, measure it, and set the simulator's stiffness from real swatches.
- Join limbs as you go instead of sewing them on.
- Short rows, for sharper bends and flat-bottomed feet.
- Draw a toy by dragging shapes in 3-D instead of typing numbers.
