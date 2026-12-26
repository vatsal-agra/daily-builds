# Cascade — plan

**Concept.** A juggling laboratory. Siteswap is the notation jugglers use: a row of
numbers saying how many beats later each ball is thrown again. It is an exact
combinatorial object (a permutation in disguise) *and* a set of instructions for a
physical body. Cascade treats it as both: it proves things about the numbers, then
works out whether a person with two hands could do it without balls hitting each other,
and it can watch a juggler and write down the numbers.

**Why it is interesting.** Three directions meet on one small notation:
combinatorics (states, prime patterns, counting theorems), mechanics (parabolas, hand
motion, collisions) and an inverse problem (anonymous moving dots → notation). Each
direction can check the others, so little has to be taken on trust.

## Architecture
One dependency-free JavaScript engine used by a Node CLI and a one-file offline studio.

| module | job |
|---|---|
| `notation.js` | parse → events → throws, validity with reasons, repairs, orbits, states |
| `states.js` | state graph, enumeration, counting, transitions, longest prime patterns |
| `routine.js` | several patterns glued into one valid looping siteswap |
| `physics.js` | timing, ballistic flights, hand paths, clearances, catch tolerance |
| `tune.js` | moves the hands until nothing collides |
| `read.js` | unlabelled dots over time → siteswap |
| `gif.js`, `draw.js` | GIF writer and reader, rasteriser, ladder diagrams |

## Features
1. **required — Notation engine.** Vanilla, multiplex, synchronous and passing patterns;
   exact reason when a pattern is impossible, and nearest patterns that work; ball
   orbits, states, split into prime loops.
2. **required — Explorer.** List every pattern by balls/height/period with filters;
   shortest transitions between patterns; longest prime pattern with proof;
   counts checked against the closed-form theorem.
3. **required — Body model.** Real gravity, continuous hand paths, every pair of balls
   checked for collision, angular error allowed for each throw, and a tuner that
   moves the hands until the pattern is clean.
4. **required — Transcriber.** From a list of `t,x,y` dots with no labels, noise, missing
   points and unknown scale, recover the siteswap.
5. stretch — **Studio.** Animated stage, live ladder diagram on which two throws can be
   swapped, state graph, tuner, explorer, routine builder.
6. stretch — **Moving pictures.** Write an animated GIF, and read a siteswap back out of
   one from the pixels.
7. stretch — **Routines.** Chain patterns into one valid looping sequence.

## Checks planned
Enumeration vs theorem vs matrix trace; collision distances vs dense sampling;
longest prime patterns vs brute force and vs the b ↔ h−b duality; transcriber on
hundreds of random patterns with noise; GIFs decoded by an outside program.
