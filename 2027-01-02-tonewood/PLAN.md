# Tonewood: plan

## Concept

Design and tune a marimba, xylophone or metallophone. Say which notes you want and what
wood you have. Tonewood works out the length of every bar and the hollow to carve under
it, writes full-size templates, and then helps at the bench: tap the bar, give it the
recording, and it says where to sand and how much.

## Why it is interesting

A plain plank rings with overtones at 2.76 and 5.4 times its note, which sounds like
a plank. A marimba bar is hollowed underneath so that they land on 4 and 10 times, two
octaves and a bit over three, and the sound turns sweet. The hollow that does this is an
inverse problem: which shape has *these* notes? Makers do it by ear, by feel, and by
ruining bars, because wood can be taken off but not put back.

The second half is just as good. No two planks are alike, so a design from a book is
always out of tune. But a tap tells you nearly everything about the plank in your hand.

The ledger has sound, harmony, bells to ring and stress analysis; nothing that makes
a musical instrument.

## Architecture

Plain JavaScript modules, no dependencies. One engine for a Node command line and a
single-file offline browser studio.

- `materials` woods and metals
- `beam`      fast model: a Timoshenko beam of varying thickness, its notes and how each
              note responds to sanding at each spot
- `solid`     slow model: three-dimensional finite elements, grain direction included
- `design`    notes wanted -> shape of the hollow; whole instruments
- `tap`       WAV in, frequencies and ring times out
- `tune`      plank calibration, sanding advice, rehearsal on simulated wood
- `sound`     hear a design, play a tune on it
- `make`      STL, full-size PDF templates, SVG, tables, frame and resonator plan
- `prove`     reads the STL back and works out its notes with the slow model

## Features

Required
1. **Bars in tune.** From note, wood and blank size to a smooth hollow that puts up to
   three partials where asked (marimba 1:4:10, xylophone 1:3:6, or your own).
   Whole instruments with sharps row, graduated widths, cord holes at the still points,
   resonator tubes.
2. **Tap test.** From a recording: the partials, their ring times, and from a plain plank
   the stiffness of that very piece of wood. Real signal processing on real WAV files.
3. **Tuning bench.** From a half-carved bar's recording: where to sand and how much, using
   removal only. Includes a rehearsal: simulated uneven wood, a clumsy carver, noisy
   recordings, and the advice followed until the bar is in tune or ruined.
4. **Workshop files and proof.** STL, tiled full-size PDF templates, thickness tables,
   frame plan. `prove` reads the STL back and solves it in three dimensions.

Stretch
5. **Listen.** Modal synthesis: play a tune on the designed instrument, with mallet
   hardness, strike point and resonators.
6. **Studio.** Play the instrument in the browser, drag the shape of a bar and hear it
   change, tap bench with microphone, downloads.

## Outcome

All six features shipped. What changed on the way: the design loop now checks itself against
the 3-D model, because the beam alone could be a semitone or more off on short wooden bars; the
bench keeps track of what it has already taken; and practising starts with the plank.
