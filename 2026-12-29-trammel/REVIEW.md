# Adversarial review

Checks used here share as little as possible with the engine: finite
differences, the triangle rule, a rimless wheel with a known answer, a pixel
painter that reads only the exported cut sheet and assembly text, and trying
every layer assignment by brute force.

## Found and fixed
1. **Walker lost distance.** When weight passed from one pair of feet to the
   next, movement was measured from a foot that had left the ground. A four-spoke
   rimless wheel with 50 mm spokes covered 141 mm per turn; the right answer is
   283. The shared foot is now the pivot, and the wheel is exact.
2. **Circles and arches could not be built.** The search favoured drag links
   (crank longer than the fixed distance). Each shaft then lies inside the other
   bar's sweep, so each bar must be above the other: impossible. That family is
   now left out unless workshop checks are off.
3. **The pen vanished** when the traced point was also a joint, as in the
   Peaucellier linkage: no hole and no mention. The pen tube is now the bolt there,
   with matching holes and spacers.
4. **"Worst error" was too small on curves with corners.** Even samples step over
   a corner. Every original point is now measured as well.
5. **Typical error had a floor of about 0.3%** on pointed curves, from comparing
   two coarse polylines. It now measures against the full curves.
6. **Other bolt sizes kept M3 nut clearances**, so an M5 build would have hit
   itself. Head, bar width and the thinnest usable sheet follow the bolt.
7. **An 8 mm pen hole could break out** of a narrow bar, and holes were judged
   as if all were bolt sized. Both are checked.
8. **The force angle could be up to 1° under the limit asked for.** Now kept.
9. **Very small or large drawings failed**: solver steps were in absolute units.
   The search now works at one internal size.
10. **Units in a drawing are arbitrary**, but were read as millimetres, giving
    machines too small to bolt. `draw` now makes the curve 100 mm unless told.
11. **An open stroke did not say which part of the turn draws it.** Now printed.
12. **A pen on a fixed pivot** was accepted and drew a dot. Now refused.
13. **Pens landing on a joint** gave good curves that could not be drilled. The
    search now keeps bolts on one plate apart.

## Checked and found sound
- 33 machines (5 classic, 28 random) painted pixel by pixel: no overlaps. The
  painter does object when layers are swapped on purpose, so silence means something.
- Layer counts equal brute force on 40 small machines, buildable or not.
- Velocities, cognates, text round trips, 40,000 garbage inputs.

## Second pass, on the studio
14. **Hand-drawn loops counted as open** if the hand stopped short or ran past the
    start. The nearest points near both ends are now joined.
15. **The caption kept describing the previous machine** after choosing a classic.
16. **The cut sheet's colours leaked** into any page it was pasted into. Its
    style rules now apply to itself only.
