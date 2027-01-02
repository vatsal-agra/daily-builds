# Tonewood

**Design a marimba, hear it before you build it, and tune it bar by bar.**

![The studio: a three-octave marimba, one bar from the side, and where to sand it](docs/studio.jpg)

Tap a plain plank and it sounds like a plank. Hollow it underneath in just the right way
and its overtones land two octaves, and three octaves and a third, above the note: it
sings. Tonewood works out that hollow for every bar, prints full-size templates, and then
helps at the bench. Record a tap, and it tells you where to sand and how much.

![Full-size paper templates for two bars](docs/template.png)

## Run it

Open `tonewood.html` in a browser. It is one file and works offline. Click the bars, drag
the round handles to carve one and hear it change, or press **Saw a bar** and tune it.

From a terminal (Node 18 or later, nothing to install):

```sh
node cli.js design C3-C6 --out my-marimba         # every bar, and the files to make it
node cli.js prove my-marimba                      # work out the notes from the STL files alone
node cli.js play my-marimba --tune ode --out ode.wav
node cli.js plank tap.wav --size 450x50x22 --mass 480     # what is this plank made of?
node cli.js design C4,E4,G4 --planks planks.csv --out trio   # each bar for its own plank
node cli.js tune my-marimba C4 tap.wav            # where to sand
node cli.js rehearse C4 --times 4                 # the whole job on simulated wood
node cli.js help
./demo.sh                                         # every feature, then all tests, 2 minutes
```

The studio test in `demo.sh` needs Playwright; nothing else does.

## Making a bar

1. Weigh and measure the plank, rest it on foam a fifth from each end, record three taps
   in the middle. `plank` gives its stiffness, and a line for `planks.csv`.
2. `design` with that file. Print `templates.pdf` at 100%.
3. Saw to the dashed line, which leaves wood on. Drill the cord holes.
4. Tap, `tune`, sand, and again until it says stop. About three rounds in simulation.

Do not skip step 1. In simulation, one bar in five cut from an unmeasured plank ended with
an overtone that could not be reached.

## Features

- **Bars in tune.** Up to three partials where you want them: marimba 1:4:10, xylophone
  1:3:6, vibraphone, major third, or your own. Seven woods, three metals.
- **Whole instruments.** Sharps row, graduated widths, smoothly shortening bars, cord holes
  at the points that stay still, cord posts, resonator tubes.
- **Tap test.** Finds the taps in a recording, the partials and how long they ring, and
  from a plain plank its stiffness.
- **Tuning bench.** Where to sand, in millimetres, only ever taking wood off. It knows that
  thinning the middle lowers a bar and thinning the ends raises it, and when to stop.
- **Workshop files.** PDF templates, an STL for each bar with its slanted cord holes,
  thickness table, cut list, frame plan.
- **Proof.** Reads the STL files back and solves each bar in three dimensions, grain
  included, on a finer mesh than the design used.
- **Listen.** Mallet hardness, strike point, tubes, tunes.
- **Studio.** All of it in the browser, with microphone.

## How it works

A quick model treats the bar as a beam of changing thickness. It solves a bar in
milliseconds and also says how each partial answers to sanding at each spot, so the
program can walk straight to the smoothest hollow with the right notes. A slow model, in three
dimensions, then measures how far the quick one is off, a semitone or more on short
thick wooden bars, and the hollow is reshaped until the slow model agrees.

The bench uses the same answers backwards: from the notes it hears to the wood that
should come off.

## What was checked

- 19 tests and 25 studio checks. Plain bars match the textbook.
- 40 random bars in woods and metals: notes worked out from the STL files were
  within 2.9 cents. A hundredth of a semitone is one cent; most people notice about five.
- 88 rehearsals with uneven wood and noisy recordings, most with an unsteady carver, 32 starting
  too thin: 86 fully in tune. In the other two the note was right, one overtone was not,
  and the bench said so.
- The review found 20 problems, all fixed. The worst: a bench that could sand a bar away
  to nothing, and a proof that shared the designer's blind spot. See [REVIEW.md](REVIEW.md).

## Limits

- Nobody has made one yet. Everything here is simulated, including the recordings.
- The design and the proof use the same kind of 3-D model on different meshes, so an
  error in the physics itself would show in neither.
- Knots, cracks and slanting grain are not modelled. The book values are averages; your
  plank will differ by 10 or 20%.
- Twisting notes are calculated but not tuned. `design` warns when one falls close to a
  tuned partial.
- Tube lengths are a start: fit a sliding plug.
- Weather changes wood. Let it settle indoors before the last round.

## Why this today

The ledger is full of things that make sound and things that bear loads. A marimba bar is
both: a beam that is designed for how it fails to keep still. I also liked that the
hard part is not the design but the wood, and that one tap gives most of the
answer.

## Where a human could take this next

- Make one bar. A C4 in maple takes an afternoon, and the recording would test all of this.
- Tune the twisting too, by tapering the width.
- Pitch the tubes from a recording, as the bars are.
- Bars in other outlines: a plate shaped like a fish that rings a chord.
- Milling paths for the hollow, leaving a set amount on for tuning.
