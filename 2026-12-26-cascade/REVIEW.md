# Adversarial review

Method: each engine was run against something that shares no code with it (a one-line modulo
test, an unpruned search, 6,000-point sampling of the motion, an outside GIF library), and the
command line was fed broken input. Everything below was found that way and fixed.

## Engine

| # | Finding | Fix |
|---|---|---|
| 1 | **Missed collisions.** The closest-approach search only refined dips between interior samples, so a near miss in the last 15 ms of an interval was skipped. `b97531` was reported 0.1 cm clear; it overlaps by 1.4 cm. | First and last cells are refined too. Engine and dense sampling now agree. |
| 2 | **Swap broke `*` patterns.** Both halves of `(4,2x)*` shared the same throw objects, so one swap edited two throws and changed the number of balls (6 of 176 swaps). | A true copy is edited. |
| 3 | Transcriber credited held balls to the wrong flights: flights were sorted after dots had been assigned to them by index. | Ownership is rebuilt after sorting. |
| 4 | Transcriber took a ball resting in a hand for tiny throws; over 0.1 s noise looks like a parabola. | Each flight must fall measurably, with a free fit compared to gravity, and must travel more than nine times the noise. |
| 5 | One missed 1 left a phantom ball that was "held" for the rest of the film. | Holds are now solved inside the voted repeating block, with the number of visible dots as a constraint. |
| 6 | Same film, two tempos: `61111` came back as a ten-pair two-handed pattern. | Typical dwell and simultaneous throws are used to choose the tempo. |
| 7 | Gravity from short windows was up to 10% wrong, which cut flights in half. | Re-measured from whole flights, twice. |
| 8 | Wrong answers looked as certain as right ones. | Every reading has a score; thin ones are labelled "unsure". |
| 9 | Short GIF loops were read once and gave nonsense (`3` as `722520`). | Loops are replayed and the best-supported reading wins; few repeats cost score. |
| 10 | One stray dot in three frames made the reader expect an extra ball. | The usual count of dots is used, not a high percentile. |
| 11 | Longest-prime pruning allowed a branch that could never close. | Pruned; results equal an unpruned search on 13 graphs. |

## Interface

| # | Finding | Fix |
|---|---|---|
| 12 | `gif 0` wrote a file with width `NaN`. | An empty-handed juggler is drawn. |
| 13 | "The 3 thrown on beat 1 and the 3 thrown on beat 1" for multiplex faults. | "Two throws of 3 on beat 1". |
| 14 | Passing faults did not say which juggler threw. | Named. |
| 15 | Nothing was printed when no near miss exists. | Said plainly. |
| 16 | "1 beats". | Plural fixed. |

## Accepted limits, stated in the README
- The transcriber has only seen simulated films and Cascade's own GIFs, never a real video.
- Hand accelerations are those of the model's smooth path, higher than a person would use.
- Failing to tune a pattern is not a proof that it cannot be done.
