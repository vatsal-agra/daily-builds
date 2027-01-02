# Adversarial review

Attacked with random designs pushed through export and proof, hostile recordings, wrong
command-line input, clumsy rehearsals and mesh refinement. Everything found was fixed, and
the same attacks were run again.

| # | Found | Fixed |
|---|---|---|
| 1 | **The proof could not see its own error.** The 3-D model had too few elements through the thickness. Short bars with deep hollows came out up to 17 cents wrong, and `prove` agreed, because it used the same mesh. | Four elements through the thickness for designing, six for proving. |
| 2 | The same along the bar: strongly curved hollows were 5 cents out. | Elements are packed where the hollow curves; the proof uses its own finer, even mesh. |
| 3 | STL facets 2 mm long flattened the hollow enough to shift short bars by about 3 cents. | 1 mm facets. |
| 4 | Asking for 1:2:5 quietly tuned the note and nothing else. | Says which bars got fewer overtones than asked. |
| 5 | High wooden bars did not settle, or jumped in length, because bar ends were forced onto a fitted curve. | The curve now pulls gently, and a failed start is retried from scratch. |
| 6 | Bars near the three-overtone limit had no solution and the design gave up. | Falls back to one overtone less, and says so. |
| 7 | A bar cut too low got advice that could not work: sand 2.5 mm off the ends and still be 100 cents flat. | Shorten the bar first, a little past the note, then sand down. |
| 8 | Metal bars: no tap found, because the note still rings when the next tap comes. | Tap finder works on sudden rises and copes with recordings that start on the tap. |
| 9 | Noisy recordings: taps missed at a level where the partials were still readable. | Lower threshold. |
| 10 | "In tune" was reported when only the lowest partial had been heard. | Says which partials are missing and how to hear them. |
| 11 | The recording of a different bar was accepted and produced wild advice. | Refused, with the reason. |
| 12 | Advice stopped just outside the tolerance, because very light sanding was rounded to none. | Light strokes are now a valid instruction. |
| 13 | Impossible plank numbers gave "out of any sensible range"; a missing planks file gave a raw system error. | Says what to check. |
| 14 | A cord hole too large for the bar was made smaller without a word. | Says so. |
| 15 | Centre thickness on the templates was printed over the centre line. | Moved. |
| 16 | **The bench said "in tune" with the third overtone 37 cents out.** A weak twisting peak sat next to the real one, and the nearer was believed. Found by a test. | Of two close peaks, the louder is taken: a tap in the middle hardly twists the bar. |
| 17 | After fix 1 the twisting notes came out 4% high. Found by a test. | Twisting gets its own solve, with more elements across the width. |
| 18 | The highest bars got longer again instead of shorter, because with one partial to tune the solver drifted to a plain plank. Seen in the studio. | Two partials up to 1700 Hz; above that, bars keep shortening with the square root of the pitch. |
| 19 | **The bench could sand a bar to nothing.** When an overtone began far too low it asked for 2.5 mm off the ends in every round, not knowing that the ends were already thin. About 1 bar in 12 was ruined when its plank had not been measured. Found by a studio test that failed only for some random planks. | Earlier sanding is remembered (or given with `--ends`), the ends may lose 22% at most, and the bench stops when the note is right and the rest cannot be helped. |
| 20 | Practice in the studio skipped the plank measurement, so it taught the wrong habit. | It now taps the plank first and cuts the bar to suit. |

## Second run

- 40 random designs with the finished version (woods and metals, all tunings, 6 to 30 mm thick): every one proved from
  its STL, worst partial 2.9 cents off.
- 56 rehearsals with a carver nearly twice as clumsy as normal: 54 fully in tune, 3
  sandings on average. In the other two the note was right, one overtone stayed 21 and 56
  cents low, and the bench said so and stopped.
- 32 rehearsals starting half a millimetre *too thin*: 32 rescued.
- 70 bars cut from planks nobody had measured: no bar ruined, every note right, but 14
  were left with an overtone out of reach. Measuring the plank is worth the trouble.
- Recordings with noise, hum, clipping, offset, low sample rate, a ringing neighbour: the
  first two partials within half a cent. In a simulated echoing room, the first stays within 1 cent,
  the second within about 11, the third within about 6.

## Known and left alone

- A harsh artificial echo can pull the third partial 50 cents. Real rooms were much
  kinder in simulation, but record close to the bar.
- The simulated carver works on simulated wood. Knots and cracks are not in it.
- The design and the proof share the same kind of 3-D model, on different meshes. The
  model itself was checked against the separate beam model on plain bars (1 to 15 cents,
  growing with pitch, as expected).
