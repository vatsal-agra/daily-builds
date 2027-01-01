# Makyo

**Give it a picture. Get a clear block that looks almost plain, until the Sun shines
through it and the picture appears on the wall.**

![The studio: light through a clear block draws a cat on the wall](docs/studio.jpg)

Nothing is printed on the block and nothing blocks the light. The surface is gently
uneven, and bends the light so that it crowds together where the picture is bright. It
also makes mirrors that do the same. Those are old: *makyo* is the Japanese name for
bronze "magic mirrors".

![A moon: the picture, the surface, and two simulated results](docs/proof.png)

## Run it

Open `makyo.html` in a browser. It is one file and works offline. Pick a picture, type
words, draw, or drop in a photo. Drag **Wall** to watch the picture form and fall apart.
Then **Download all files**.

From a terminal (Node 18 or later, nothing to install):

```sh
node cli.js make cat --blank 15 --out out/cat        # a block from 15 mm sheet, for the Sun
node cli.js make "text:HAPPY|BIRTHDAY" --lamp 3 --out out/words   # for a phone's flash
node cli.js make photo.png --mirror --out out/photo
node cli.js make star --slant 45 --lean 90 --out out/floor        # window to floor
node cli.js prove out/cat                            # read the files back, send light through
node cli.js light                                    # how sharp can it be?
node cli.js help
./demo.sh                                            # every feature, then all tests
```

The studio test in `demo.sh` needs Playwright; nothing else does.

## Features

- **Picture to surface.** PNG, words, built-in drawings; in the studio also JPEG and
  freehand. Real refraction, in acrylic, glass or any clear material.
- **Real lights.** The Sun, or a lamp of any size and distance, square on or from above,
  onto a wall, the floor or anything between. The design is sharpened to make up for
  some of the blur each light causes.
- **Magic mirrors.** The same for a polished plate.
- **Workshop files.** A closed STL, a 16-bit height map, G-code for a ball-nose cutter
  with the cutting time, and a sheet on how to set it up. `--blank` fits the design to the
  sheet you have.
- **Proof.** `prove` reads only the STL and G-code, rebuilds the surface with the ridges
  the cutter leaves, and sends millions of random photons through it.
- **Studio.** 3-D room; move the wall, change the light, check with photons, download.

See [examples/star](examples/star) for a small finished set.

## How sharp can it be?

The Sun is half a degree wide, so every point of the picture becomes a small disc:

| wall at | finest detail, Sun | finest detail, 3 mm lamp at 1.5 m |
|---|---|---|
| 100 mm | 0.9 mm | 0.2 mm |
| 300 mm | 2.8 mm | 0.6 mm |
| 1000 mm | 9.3 mm | 2 mm |

A 100 mm piece with the wall at 300 mm has room for about 36 details across in
sunlight: fine for a cat, poor for a portrait. Use a phone's flash for photos.

## How it works

Think of the light on the block as an even layer of sand that must be moved into the
shape of the picture with the least total carrying. That is called optimal transport, and
its answer has a useful property: it can be made by one smooth surface. Makyo solves it
from the picture back to the block, which keeps sharp edges easy, in well under a second
for most pictures. It then finds the slope each spot needs, joins the slopes into a
surface, follows the light through it, and nudges the surface where the light missed.

## What was checked

25 tests and 24 studio checks. On more than 200 random set-ups, photons sent
through the STL never fell more than 5 points short of the design's own claim. On 24
random cutters nothing was cut more than 0.002 mm too deep. The tests also spoil things on
purpose: ripples of a hundredth of a millimetre are enough to be noticed. See
[REVIEW.md](REVIEW.md) for the 13 problems found and fixed.

## Limits

- Nobody has made one yet. Everything here is simulated.
- The surface must be clear and true. Ordinary 3-D prints have steps far larger than
  a hundredth of a millimetre, so they would need careful smoothing, and may still fail.
- Dark parts are never black: about 6% of full brightness by default. Much less is
  possible (`--dark 0.01`), at the cost of a deeper surface.
- It works at one distance, one angle and one kind of light. That is the charm of it.
- Cover the sides of the block, or stray light will come through them.
- Colour is ignored, and so is the slight rainbow that real acrylic adds.

## Why this today

It is New Year's Day, and a window that greets you only when the Sun comes round seemed
like a good thing to make. The bright web on the floor of a swimming pool is light bent
by accident; this does it on purpose. The ledger had lenses and sundials, but nothing that
works out a surface from the light it should throw.

## Where a human could take this next

- Mill the star from 10 mm acrylic, polish it, and photograph the wall.
- Two pictures from one block: one near, one far, or one for the morning and one for noon.
- Allow truly black areas by letting the surface have creases.
- Add the rainbow to the simulation, then use it.
- Work out a smoothing recipe for resin prints, with `prove` reading a scan of the result.
