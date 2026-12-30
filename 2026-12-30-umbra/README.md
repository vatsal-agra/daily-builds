# Umbra

**Say where you are and which way your wall faces. Get a sundial made for that
spot, ready to print and cut.**

![A sundial on a south-west wall in London, with its shadow at ten past two](docs/dial.png)

It also makes a sundial with no pointer. Two printed films, a few millimetres apart,
let sunlight through so that it spells the time:

![The light clock showing 10:20](docs/light.png)

## Run it

Open `umbra.html` in a browser. It is one file and works offline. Pick a place, drag
the time and date, then **Download PDF**.

From a terminal (Node 18 or later, nothing to install):

```sh
node cli.js dial   --place London --facing 200 --tilt 90 --out out/wall
node cli.js light  --place Tokyo --out out/light --say "12:40=LUNCH"
node cli.js garden --place Paris --out out/garden
node cli.js prove  out/wall          # read the files back with a simulated Sun
node cli.js help
./demo.sh                            # every feature, then all tests
```

The studio test in `demo.sh` needs Playwright; nothing else does.

## Features

- **Sun and time.** The Sun's position, sunrise and sunset, and the gap between
  sundial and clock, for any place and time zone, summer time included.
- **Dials for any flat surface.** Table, wall, or anything leaning. Solar time, time
  corrected for your longitude, or true clock time by date. Comes with a gnomon (the
  part that casts the shadow) with tabs that fit slots in the plate.
- **Light clock.** One film with slits, one with tiny windows. A set of the second
  film covers the year in clock time. It can show words at set times.
- **Garden dial.** Marks to paint on the ground. You stand on the date and your
  shadow points to the hour.
- **Wall finder.** Works out which way a wall faces from a pin, a ruler and a watch.
- **Proof.** `prove` reads only the finished drawings, rebuilds the object, shines the
  Sun on it through a whole year and reads the time back.
- **Studio.** 3-D view with a live shadow, all of the above, and downloads.
- **Files.** Full-size PDF with instructions, split across pages if needed, and SVG
  for a laser cutter. See [examples](examples).

## How accurate is it?

Simulated, from the exported files:

| | reading on a mark | judging by eye between marks |
|---|---|---|
| dial with gnomon plate, 15-minute marks | within 1 minute | typically 6 to 8 seconds |
| clock-time dial, half a year, 15-minute marks | within 1 minute | typically 3 to 5 seconds, a few minutes at worst |
| clock-time dial, whole year, hour loops | within 1 minute | typically 30 seconds, over 10 minutes at worst |
| garden dial | within 1.5 minutes | typically under a minute |

The light clock in 20-minute steps shows the right time about 80% of the moments it
is in use. For about 16% a digit is changing and partly dark. For the rest it is one
step early or late, by a minute or so. It works 3 hours each side of solar noon, and a bar
of light under the digits goes dark when they cannot be trusted.

A real shadow is also blurred, because the Sun is not a point. That blur is about two
minutes wide, so expect to read a real dial to a minute or so at best.

## How it works

**Dials.** A sundial is a projection from one point: each hour is where the shadow of
a tip or an edge can fall over the year. Umbra computes that for the exact surface,
sizes the gnomon to fit, and allows for its thickness.

**Light clock.** The frame lies parallel to the Earth's axis, so a stripe of light from
a slit shifts sideways with the time of day and not with the season. Behind every slit
the second film has a column of windows, one group for each step. Glasses-free 3-D
screens use the same trick to send a different picture to each eye.

## What was checked

51 tests and 24 studio checks. The Sun is compared with two published worked examples,
the flat dial with the textbook formula, and about 900 random dials were read back from
their files. The tests also spoil things on purpose to make sure `prove` notices. See
[REVIEW.md](REVIEW.md) for the 18 problems found and fixed.

## Limits

- Nobody has built one yet. Everything here is simulated.
- The light clock needs care: slits are 0.08 mm wide, so it needs film printed at
  1200 dpi or better, very black ink, and an air gap that is right to about 0.1 mm.
- Its digits are thin bright stripes, only a few percent as bright as the Sun's own light.
- Flat surfaces only. Trees and houses are your problem.
- The garden dial does not work between the tropics.

## Why this today

A sundial looks like the simplest clock there is, yet a printed one from a shop is wrong
nearly everywhere it is hung. Getting it right brings in the Earth's tilt, its uneven
orbit and the politics of time zones. The digital kind seemed impossible until worked
out, which made it hard to resist. The ledger had nothing made of shadow.

## Where a human could take this next

- Print the light clock and photograph it. Start with one film: `--time solar --step 30`.
- Cut the London wall dial from 3 mm sheet and compare it with a watch.
- Turn the light clock into a thick 3-D print, which needs no lining up.
- Curved surfaces: a globe, a column, a cup.
- A dial on the ceiling, drawn by a small mirror on the window sill.
