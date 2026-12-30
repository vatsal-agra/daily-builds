# Umbra — plan

**Concept.** A sundial workshop. Say where you are and which way your wall, table
or window faces. Umbra designs a sundial for exactly that surface and writes
full-size files to print or cut. One kind has no pointer at all: two printed films
that make sunlight itself spell out the time in digits.

**Why it is interesting.** A sundial is a projection you compute backwards. A
printed one is right for a single latitude and a single wall, and a clock-accurate
one has to absorb the Earth's tilt, its uneven orbit, your place in the time zone
and summer time. The digital kind is a parallax barrier, the trick behind
glasses-free 3-D screens, with the Sun doing the moving. The ledger has star
catalogues, orbits and nomograms, but no sundial, and nothing made of shadow.

**Stack.** Plain JavaScript modules, no dependencies, Node 18+. One engine shared
by a command line and a single-file offline browser studio.

## Architecture

| module | job |
|---|---|
| `sun.js` | Sun's position, equation of time, refraction, rise and set, time zones |
| `sheet.js`, `font.js` | drawings in millimetres to SVG and tiled PDF; engraving font |
| `dial.js` | dial for any flat surface, with its gnomon |
| `lightclock.js` | the two-film digital sundial |
| `garden.js` | walk-on dial where a person is the pointer |
| `wall.js` | works out which way a surface faces from shadow measurements |
| `prove.js` | reads the exported files only, shines a simulated Sun on them, reads the time back |

## Features

Required
1. **Sun and time engine**: checked against published almanac examples.
2. **Dials for any flat surface**: horizontal, wall, leaning, polar. Solar, zone or
   true clock time; date lines; a gnomon with real thickness, tabs and slots;
   SVG and full-size tiled PDF.
3. **Light clock**: two films and an air gap; digits appear in sunlight. A set of
   films covers the year in clock time, summer time included.
4. **Proof by shadow**: rebuilds the object from the exported files and reads it
   through the year, reporting errors in minutes.

Stretch
5. **Wall finder**: a pin, a ruler and a watch give the direction and lean of a wall.
6. **Studio**: 3-D view with a movable Sun, live shadow, downloads.
7. **Garden dial**: stand on the date, your shadow points to the hour.
