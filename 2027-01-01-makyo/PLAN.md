# Makyo — plan

**Concept.** Give it a picture. It designs a clear block, or a polished mirror, whose
surface looks almost flat, yet throws that picture onto a wall when light hits it.
It writes files to machine or print the block, then reads those files back and traces
light through them to see whether the picture is really there.

*Makyo* (魔鏡, "magic mirror") is the Japanese name for bronze mirrors that do this.

**Why it is interesting.** The bright web on the floor of a swimming pool is light
bent by accident. Doing it on purpose means deciding where every ray must go so that
the crowding makes a picture, with no light blocked. That is the optimal transport
problem: move a heap of sand into another shape with the least work. The ledger has
lenses that make sharp images, path tracers and sundials, but nothing that designs a
surface from the light it should throw.

**Stack.** Plain JavaScript modules, no dependencies, Node 18+. One engine shared by a
command line and a single-file offline browser studio.

## Architecture

| module | job |
|---|---|
| `picture.js`, `font.js`, `png.js` | pictures in and out: PNG, built-in drawings, text |
| `grid.js` | sparse solver (conjugate gradients with multigrid) on a grid of nodes |
| `transport.js` | optimal transport: which bit of surface lights which bit of wall |
| `optics.js` | exact bending and reflection, Sun and lamp, tilted light and walls |
| `design.js` | turns the map into a surface, simulates it, corrects it |
| `make.js` | STL, height map, G-code |
| `prove.js` | reads the exported file only, traces photons through it |

## Features

Required
1. **Picture to surface** for a clear block: PNG, text or built-in drawing; real
   refraction, not the thin-lens shortcut.
2. **Real lights**: the Sun (half a degree wide) or a lamp of given size and distance;
   slanted light; picture on a wall or the floor. Says how fine a detail the light can
   show, and sharpens the design against its blur.
3. **Workshop files**: closed STL, 16-bit height map, ball-nose G-code with a step
   small enough for optics, and the time it takes.
4. **Proof by light**: reads the STL or G-code, rebuilds the surface, including the
   ridges the cutter leaves, and traces random photons to the wall.

Stretch
5. **Magic mirror**: the same for a polished reflecting plate.
6. **Studio**: the lit wall in 3-D; move the wall, tilt the block, change the light and
   watch the picture form and fall apart; drop in a photo or draw; downloads.

## Outcome

All six features shipped. Two things changed on the way: the map is worked out from the
picture to the piece, not the other way round, because sharp edges broke the first version;
and the correction step moves light along the wall instead of rescaling the picture,
because rescaling ran away under slanted light.
