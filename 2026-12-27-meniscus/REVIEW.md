# Adversarial review

The build was attacked in three ways: compared with programs that share no code with it,
compared with theory it does not use internally, and fed bad input. Everything listed is fixed.

## Wrong numbers
1. **Off-axis spots weighted the wrong rays.** Rays were spread evenly over the stop, but light
   enters evenly over the beam in front of the lens. Off-axis spot sizes were about 1% out.
   Each ray now carries the beam area it stands for; the result matches a dense beam traced by
   Optiland to 0.01 µm.
2. **MTF of blurred images was sampled too coarsely** and its magnitude was interpolated through
   zeros: 0.01 where the truth is 0.04. The sampling now follows the size of the blur and the
   complex function is interpolated.
3. **MTF was about 1% high near zero frequency**, because cells cut by the pupil's edge were
   counted by the square of their cover. Now within 0.003 of the closed form for a perfect lens.
4. **The Seidel distortion sum had a term too many** in its division-free form. Rederived, and
   tested against real rays at small aperture and field.

A false alarm worth recording: Optiland's FFT MTF differed by up to 0.14 at 20° off axis. Its two
methods also disagree with each other there. `test/outside.py` settles it by adding up spherical
wavelets directly from Optiland's own rays; that sum agrees with Meniscus to 0.01.

## Failures to finish or converge
5. **The optimiser could hang for ever.** Opening up a narrow beam could be cut back to where it
   started, endlessly. It now gives up when there is no real progress.
6. **A distant target made the optimiser refuse to move.** The focal-length constraint demanded
   the whole correction in one step, however cautious the step. Relay at magnification -1:
   stuck at 245 µm before, 7.5 µm after.

## Promises not kept
7. **Limits were wishes.** Length, back distance and glass thickness were penalties, and nothing
   checked the final lens. The inventor now drops designs that break them and `optimise` says so.
8. **Near objects could not be given a magnification.** Added `--mag`.
9. **Length limit too tight for near objects**, where the image is far away by nature.

## Misleading words
10. A triplet with its stop outside was called a Cooke triplet; names that depend on the stop's
    place now check it.
11. A single lens designed for the axis only was called a landscape lens. Its stop position was
    also searched, which gave five copies of one answer.
12. Two lenses of different width with a gap between them could be reported as touching beyond
    the edge of the smaller one.
13. `BK7` suggested K7 first; now N-BK7.
14. A stop at a focus gave a baffling message. It now says what is not supported.
15. The relay example claimed to be life size and was not.

## Second round, after the studio, pictures and tolerances
16. **Distortion was -0.4% on the axis**, where it must be zero: image heights were compared with
    the paraxial focus and not with the plane the image is really on.
17. The tolerance report's "as designed" figure used other field weights than the rest of the
    program (13.17 against 12.20 µm for the same lens).
18. Optimising one marked value did nothing and said nothing. With the focal length held it
    cannot move; it now says so.
19. Picture rendering gave no sign of being at work, and the test card's border smeared.
20. On a phone the charts' text was too small to read.
21. `test/outside.py` itself was wrong for very blurred lenses: its wavelet sum was too coarse
    (0.01 where a fine sum gives 0.20). It now notices and compares with rays alone.
