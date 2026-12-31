# Kumiki — plan

A workshop for **interlocking puzzles**: the wooden ones, held together with no glue,
that come apart only if you find the right sliding moves.

## Why this one

- The repo has solved paper, yarn, cloth, bars and sundials, but no mechanical puzzle.
- "Does it fit together?" and "can you get it apart?" are different questions. Most
  six-stick puzzles that fit on paper cannot be assembled with real, solid wood. The
  second question is a search through a maze whose walls are the pieces themselves.
- There are published counts to be judged against. Bill Cutler counted, by computer,
  the solid six-piece burrs: 314 from the 25 pieces a saw can cut, 119,979 from all.
- It ends in something you can hold: files for a 3-D printer or a saw.

## Features

Required
1. **Fit.** Read puzzles as text (blocks of cells, or the standard burr piece numbers) and
   find every way the pieces fill the shape, not counting the same one turned round.
2. **Take apart.** For each fit, the shortest sequence of slides that frees a piece, then
   the rest; or proof that there is none. A separate referee replays each move cell by cell.
3. **Invent.** Search for new burrs: as many moves as possible before the first piece
   comes out, one solution only, optionally only cuts a saw can make.
4. **Carve.** Turn any solid shape (built in, typed letters, text blocks, an STL model) into
   pieces that lock: only one can move at first, and each frees the next.

Stretch
5. **Studio.** One offline HTML file: wooden pieces in 3-D, pull them by hand, get a hint
   from wherever you are stuck, play the solution, edit pieces, invent and carve.
6. **Workshop files.** Watertight STL with clearance, saw sheets for sticks, and a printable
   booklet with pictures of each step.

## Architecture

Plain JavaScript modules, no dependencies, shared by a Node command line and the studio.

| module | job |
|---|---|
| `cells` | sets of unit cells, the 24 turns, connectivity, text blocks |
| `burr` | stick frames, piece numbers, saw test |
| `puzzle` | the text format, with errors by line |
| `fit` | exact cover with optional cells; symmetry removal |
| `apart` | breadth-first search over piece positions |
| `referee` | replays a solution; shares no code with `apart` |
| `invent` | annealing over who owns which cell |
| `shapes`, `carve` | solid shapes, STL reader; cutting into a chain of locks |
| `workshop` | STL, saw sheets, booklet |

## How it will be judged

- Burr counts equal to Cutler's.
- Fits equal to a brute-force solver on small random puzzles; shortest take-apart equal to
  a naive search that moves every subset of pieces.
- Every solution accepted by the referee. Exported STL files read back: closed, right volume,
  and pieces that do not touch.
