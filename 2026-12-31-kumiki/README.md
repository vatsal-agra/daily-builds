# Kumiki

**Puzzles made of wooden pieces that lock together, with no glue. Pull them apart,
invent new ones, and make them.**

![Six wooden sticks halfway through a nine-move solution](docs/studio.jpg)

Some of these look finished and solid, yet one stick will slide a little, which lets another
slide, and nine moves later a piece comes out. Kumiki finds such puzzles, solves them, and
writes the files to print or saw them.

## Run it

Open `kumiki.html` in a browser. It is one file and works offline. Drag a piece.

From a terminal (Node 18 or later, nothing to install):

```sh
node cli.js solve examples/level9.txt --moves     # every solution, step by step
node cli.js invent --saw --make out/new           # a new burr, with files to make it
node cli.js carve duck --pieces 6 --make out/duck # a locked duck
node cli.js carve model.stl --size 16             # or your own model
node cli.js help
./demo.sh                                         # every feature, then all tests
```

The studio test in `demo.sh` needs Playwright; nothing else does.

## Features

- **Fit.** Finds every way the pieces fill the shape. Puzzles are plain text: blocks of `#`
  and `.`, or the standard numbers for burr sticks (a burr is a puzzle of crossing sticks).
- **Take apart.** For each fit, the fewest slides that free a piece, then the rest. Or proof
  that it cannot be done: many arrangements fit on paper and are impossible in wood.
- **Invent.** Searches for burrs that take many moves and have one solution. Six sticks or
  three thick ones; if you like, only cuts a saw can make.
- **Carve.** Cuts a heart, a duck, a letter or an STL model into 3 to 16 pieces. Only one, the
  key, can move at first. Each piece then frees the next.
- **Studio.** Wood in 3-D that you pull with the mouse or a finger. A piece pushes what is in
  its way and tells you what holds it. Hints work from wherever you are stuck. You can also
  recut a stick, write a puzzle, invent, carve and download.
- **Workshop files.** STL for each piece, with play between them; full-size saw patterns for
  sticks; a booklet with a picture of every step.

![The same puzzle taken apart](docs/apart.jpg)

## How good is it?

| | result |
|---|---|
| six sticks, one solution | level 9 in 3 to 22 seconds with most seeds tried (10 is the most reported) |
| six sticks, saw cuts only, one solution | level 5 in about 3 seconds (5 is the most reported) |
| three thick sticks | level 7 in a few seconds |
| carving | usually well under a second, 16 pieces from a 24-cell ball in 2 seconds |

*Level* means the number of moves until the first piece is out.

## How it works

**Fit** is an exact cover search: always fill the spot with the fewest options left.

**Take apart** treats the puzzle as a maze. A place in the maze is where all the pieces sit; a
step slides a group. Groups are not guessed: push one piece, and it drags along whatever it
touches. Searching outwards from the start finds the shortest way out first, or runs out of
places, which proves there is none.

**Invent** starts from a random design that says which stick owns each cell in the middle. It
flips cells and keeps changes that make the puzzle longer to open. Then it solves the pieces
from scratch, because they often fit together another, easier way.

**Carve** peels off one piece at a time. Each must be able to leave in one direction only, and
must sit right behind the piece before it.

## What was checked

- Counting every solid six-stick burr that a saw can make gives 314, from 25 different
  pieces in 221 sets: the figures reported for Bill Cutler's work.
- The Soma cube has its 480 solutions, and the twelve pentominoes fill a 3 × 4 × 5 box
  in 7,880 ways, twice the usual 3,940 because mirror images are counted apart.
- Slow, separately written searches agree with the fast ones: 4,629 burr designs, some
  600,000 random blocks, 727 fit counts.
- A referee that shares no code with the solver replays every solution shown on the
  command line and in the studio's solver, cell by cell.
- STL files are read back: closed, facing outwards, right volume. Saw patterns are followed
  by an imaginary saw and give the right piece.

21 tests and 32 checks in a real browser. See [REVIEW.md](REVIEW.md) for the 18 faults found.

## Limits

- Pieces only slide. Some real burrs open with a twist; Kumiki calls those impossible.
- Nobody has made one of these yet. Try one piece first to see if 0.3 mm of play suits your
  printer (`--gap`).
- After the first piece is out, the rest comes apart in few moves, not always the fewest.
- Shapes with very few cells per piece may refuse to lock.

## Why this today

The last builds ended in paper, yarn, bars and sunlight. This one ends in something you can
hand to a friend and say nothing. It also has a fine trap in it: whether pieces *fit* and
whether you can *put them there* are different questions, and the second is the hard one.

## Where a human could take this next

- Print the level 9 and tell us if it slides.
- Allow twists, which would open a whole family of puzzles that this one calls impossible.
- Reproduce Cutler's larger count: 119,979 solid burrs from all sticks, not only sawn ones.
- Use strength in carving: avoid pieces held by a single cell.
- More frames: twelve or eighteen sticks, boards, boxes with a hidden lid.
