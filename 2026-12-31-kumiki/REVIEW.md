# Adversarial review

I read the code as someone who wanted it to be wrong, compared both searches with slow
separate versions, and fed the command line rubbish.

## What held up

- **Burr counts.** Enumerating every solid six-piece burr from saw-cut pieces gives 314
  assemblies, 25 usable pieces and 221 different sets. All three are the published figures.
  There are 837 distinct sticks, 59 of them sawable.
- **Fewest moves.** `test/brute.js` tries every group of pieces, one unit step at a time.
  It agreed on 4,629 burr designs of level 2 to 8 and on 599,807 random blocks (nearly all
  of those level 1).
- **Fits.** 727 random small puzzles agree with a plain placement search, and the Soma cube
  gives its known 480.

## Found and fixed

| # | problem | fix |
|---|---|---|
| 1 | After a restart the inventor kept editing the old design, so its count of empty cells drifted and it could spin without testing anything (231 million "changes", 44 thousand designs). | reads the design afresh each turn |
| 2 | Carving never succeeded at first: with two pieces left, "A slides right" and "B slides left" counted as two free moves. | a move and its mirror image are one |
| 3 | Shapes of 12 cells or more failed nearly always. Pieces grew like lace and cut crumbs off the rest, and growth stopped after 60 cells. | crumbs join the piece, compact growth is preferred, growth scales with size. 24-cell balls into 16 pieces now take under 2 s |
| 4 | Carving had no time limit; impossible requests ran for minutes. | 15 s, then a clear message |
| 5 | `solve` could run for ever on a hard puzzle. | `--effort`, and "at least n ways" when it stops early |
| 6 | When the search stopped early with nothing found, it said "No fit", which was not proven. | says there may be one |
| 7 | A one-piece puzzle printed "Level undefined". | says there is nothing to take apart |
| 8 | Instructions said to push five pieces one way instead of one piece the other way. | the smaller group moves |
| 9 | `piece T ###` swallowed the cells into the name, and the piece silently lost a row. | an error that says where cells go |
| 10 | Extra arguments were ignored; `piece x` complained about "NaN". | both are explained |
| 11 | The inventor accepted thick three-stick burrs, for which it never found one design. | refused, with the reason; solving them still works |
| 12 | "though the pieces seem to fit in 1 way" when there was only one. | said only when there are false fits |

## Second round, after the studio and the workshop files

| # | problem | fix |
|---|---|---|
| 13 | STL pieces were not shrunk on the faces of their lowest row, so printed pieces would have jammed. Found by measuring the volume of the exported file. | the marker for "ignore this neighbour" no longer looks like a real position |
| 14 | Saw patterns were a mirror image of the piece. | rows run the right way; a test follows the paper with an imaginary saw and compares the result |
| 15 | Reset crashed after a few moves. | fixed; covered by the browser test |
| 16 | A key had to be dragged its full length to come out. | once its way is open, it leaves by itself |
| 17 | Choosing one piece only dimmed the others, so an inner piece stayed hidden. | the others disappear |
| 18 | An STL model in loose parts was cut down to its largest part without a word. | says how much was left out |

## Limits that stay

- Pieces only slide along the three axes. Real burrs sometimes open by twisting; Kumiki will
  call those impossible.
- The first removal takes the fewest moves possible. After that, each group is again opened
  in the fewest moves, but another choice of first removal might make the total shorter.
- Very small shapes cannot always be locked (a 4-cell cube into 8 pieces, for one).
- Nobody has printed or sawn one of these yet. The files are checked by computer only.
- In the studio a piece that is out goes back in by stepping back, not by dragging.
- Cutler's larger count, 119,979 solid burrs from all pieces, was not reproduced: it needs a
  different enumeration.
