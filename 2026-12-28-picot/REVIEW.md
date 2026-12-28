# Adversarial review

I attacked the build with real-world pattern phrases, random solids, impossible shapes, bad files
and a mirror test. Each finding below was fixed and re-checked with the probe that found it.

## Shape compiler

1. **Bent tubes came out half as bent as asked.** A 180-degree arc relaxed to about 60 degrees; a
   helix was 9.1 mm off, barely better than its own mirror image. Cause: rounds at equal distance
   from the tip pile up into a slanted fold on the outside of a bend, and one stitch height cannot
   follow that. Fix: tubes can now also be worked straight across, with half doubles on the outside
   of the bend chosen by carrying each column's height error forward. Both methods are simulated
   and the better is kept. The helix is now 1.4 mm off, and 5.9 mm from its mirror image.
2. **Flattened and three-axis balls were 4 to 5 mm off** (median over 77 random ones). Trying all
   three starting axes showed the choice matters more than anything else (0.7 against 5.7 mm on one
   shape). Fix: rounds now run along a long ball and across a flat one. Median now about 2.1 mm.
3. **Small sideways slips added up.** Matching each round only to the one below hid a shear that
   grew up the piece. The matcher now carries each column's slip.
4. **One attempt was not enough.** The compiler now simulates its own text, pushes the target the
   opposite way from the error, and keeps the best attempt. A 120 mm egg went from 5.1 to 2.8 mm.
5. **Evenly spread shaping was used on shapes that are not round.** It is now used only if the
   simulated result is about as good as shaping placed where the surface curves.

## Mesh import

6. **Cutting a limb at the fork left a slanted stump that forked again**, up to 12 deep, and the
   program appeared to hang. Limbs are now cut square to their own length, just before they widen
   into the body, and the closed wound never counts as a new limb.
7. The first version of that fix cut only the tips off legs (15 stitches each), because girth grows
   round any rounded tip. The search now starts past the tip.

## Pattern reader

8. **18 of 49 common phrasings failed**: `(sc, inc)x6`, `sc in rest`, `repeat around` with no `*`,
   `six times`, `in BLO, sc around`, `work even`, `<12>`, and others. All now read, except
   "repeat round 5", which gets a clear message instead of a guess.
9. The `== Assembly ==` section changed the piece before it: "closed end" in a sewing line marked an
   open leg as closed. A heading now ends the piece.
10. An emoji in a round was reported as a broken character.

## Messages

11. Part names were doubled ("b: b does not touch a").
12. "between R27" read badly when a part touches a single round.

## Checked and found sound

- 235 random solids: every compiled text was read back to exactly the same stitches, with no
  arithmetic problems.
- Handedness: rounds run the way a right-handed crocheter works, shown by the helix test above.
- Zero stitches, unclosed brackets, 10^8 stitches, nested repeats, runaway round ranges, missing
  files, parts that do not touch, tubes that fold through themselves: all give a one-line reason.

## Known limits, not fixed

- Flat, stuffed pieces puff up. That is partly real (a pillow is not a brick) and partly that a few
  dozen increases cannot carry the whole shape. The report says how far off each part is.
- The yarn model is plausible, not measured against real swatches.

## Found later, while polishing and testing

13. "3 sc in next 3 sts" was written for three stitches in each of three, but reads as one in each.
    Now written "3 sc in each of next 3 sts". Found by the write-then-read test on random rounds.
14. Choosing where to start a sewn part took most of the compile time. The bear went from 8 s to
    about 2 s, and an edit now recompiles only the parts it affects.
15. Studio: sliders had fractional limits (6.4, 7.4...), a new toy opened scrolled halfway down, round
    labels wrapped, the "how far off" colours had no key, and a piece with a mistake vanished without
    a word.
