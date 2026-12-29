# Trammel: plan

**Draw a curve. Get a machine that draws it.**

A linkage is a handful of rigid bars and pins. Turn one bar and some point on
another traces a curve. Going from linkage to curve is easy. Going the other
way (I want *this* motion, what bars do I need?) is a classic hard problem, and
the parts still have to be stacked so they never hit each other or a bolt.
Trammel does both halves and hands over files for a laser cutter.

## Why this is interesting
- The curve of a four-bar linkage is an algebraic curve of degree six. There is
  no formula from a drawing back to the bars, so it needs a search.
- Every four-bar curve is drawn by three different four-bars (Roberts, 1875).
  That gives free alternatives when the first one is awkward to build.
- Stacking the bars is a puzzle of its own: bolts pass through layers.
- Nothing in the ledger touches mechanisms. Locus (sketcher) solves static
  constraints; Kinesis evolved creatures. Neither goes from motion to machine.

## Architecture
Plain JavaScript modules, no dependencies. One engine, two front ends.

| file | job |
|---|---|
| `src/mech.js` | mechanism language, exact positions and velocities, analysis |
| `src/curve.js` | curve input (SVG path, points, named shapes), resampling, distances |
| `src/synth.js` | curve to linkage: random atlas, least-squares refinement |
| `src/cognate.js` | the other two four-bars for the same curve |
| `src/build.js` | collision tests, layer assignment, cut sheet, parts list |
| `src/walk.js` | legs in phase, ground contact, gait measures |
| `cli.js` | command line |
| `studio/` + `bundle.js` | single-file offline browser studio |

## Features
Required
1. **Motion engine**: text description of any crank-and-dyad linkage; exact
   positions and velocities, where it jams, worst transmission angle.
2. **Curve to linkage**: closed curves and open strokes, four-bar and six-bar,
   several distinct designs with measured error.
3. **Workshop**: assign bars to layers with bolts, heads and pen considered;
   cut sheet as SVG and DXF, parts list, assembly order, smallest workable size.
4. **Cognates**: the other linkages that trace the same curve, and which of
   them a motor can drive.

Stretch
5. **Studio**: draw, watch, compare, edit, export.
6. **Walker**: put a leg linkage on a body, measure stride, bob, slip, tipping.
