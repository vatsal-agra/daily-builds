# Hostile review

Method: more than 250 random set-ups (block or mirror, Sun or lamp, slanted light, leaning
walls, odd sizes and materials), each designed, written to STL and lit with photons by
`prove.js`, which shares no code with the designer; 24 random cutters run through the
G-code reader and compared with the surface asked for at 2000 points each; broken,
blank and absurd pictures; every option given nonsense; files tampered with on purpose.

| # | Found | Fixed |
|---|---|---|
| 1 | With slanted light the top of the picture was missing. Light enters through the flat back, so a strip along the top of the carved face gets none, and the design did not know | The design uses only the part that is lit; the instructions say to cover the sides |
| 2 | The same strip made the solver give up in a third of slanted cases, and a later step quietly patched up the mess | The unlit strip is left out of the problem. No failures since in more than 200 set-ups |
| 3 | `prove` itself reported a shadow along the top of slanted mirrors that is not there: it only sent photons from straight above the piece | Photons also start beside the piece |
| 4 | Under a small lamp, the flat facets of the STL drew fringes in the dark areas | The grid is made finer when the light is small. Fainter now, not gone |
| 5 | A blank white picture gave a "0% match" and a folder of files | Refused, with the reason |
| 6 | A wall 20 mm away gave a 45 mm tall lump, a picture of nothing, and files | Refused when the surface would reach far towards the wall |
| 7 | The blank had to be 13.042 mm thick, which nobody sells | `--blank 15` designs for the sheet you have |
| 8 | Passes 0.028 mm apart take over 4 hours, with no hint that polishing makes most of that pointless | Says so, with the shorter time |
| 9 | Small balls could ask for G-code files of hundreds of megabytes | Refused, with what to change |
| 10 | Old proof pictures stayed in the folder when a new piece was written over it | Removed |
| 11 | A `setup.json` with a number missing was accepted by `prove` and read as nonsense | Refused, naming the number |
| 12 | `--out` pointing at a file gave a raw system error | Explained |
| 13 | The edge row of the simulated picture was half as bright as it should be | Fixed |

What held up: no cutter dug more than 0.002 mm into any surface, and `prove` rejects a
wall moved to twice the distance, a mirror-image picture and a cut-off STL.
