# Adversarial review

Method: fuzz every solver against brute force, read real WIF files made by commercial software, feed our WIF files
to somebody else's reader (PyWeaving), abuse the command line, then time the largest inputs.

## Found and fixed, phase 3

1. **Skeleton tie-up search gave up on an 8-shaft satin** and answered "8 treadles". The right answer is 5. The first
   search guessed treadles; it was replaced by one that guesses which treadles each lift presses. That settles this
   case in milliseconds and proves it, and it agrees with brute force on 400 random tie-ups.
2. **Our own WIF files could be unreadable.** A draft whose every pick lifts nothing was refused with "neither a
   treadling nor a lift plan". Listed picks now count even when empty. The same flaw dropped a last pick that lifts nothing.
3. **Header disagreeing with the body.** Two real Fiberworks files say 4 treadles and then use 6. Now read, with a note.
4. **Accented titles were garbled**: files were always read as Latin-1, though we write UTF-8. Both are now recognised.
5. **Twills were misnamed.** "2/1/1/2" was reported as "2/2/1/1", its mirror image, because the notation was read along
   the pick instead of down the end. Symmetrical twills hid it.
6. **Herringbone was called "broken twill".** It has its own name now.
7. **Pictures with large plain areas gave unusable cloth**: exact colours, but threads floating over 28 others. Added
   tie-downs, on by default for images. The first version scattered them at random and looked like noise; they now
   follow a satin, as in damask, which also needs fewer shafts (55 instead of 72 on the test image).
8. **The message blamed the picture for a long float even when the float was within the limit.**
9. **`plan` cheerfully priced yarn for a cloth that falls apart.** It now warns.
10. **An unsupported output name was only noticed after all the work was done.** Checked first now.
11. **Odd wording**: "never interlaces on the face", "a 8-shaft satin".

## Checked and found sound

- Holds-together verdict: 4,000 random cloths against all subsets of threads and against the counting condition;
  every layer boundary reported really does lift off.
- Colour solver: 3,000 small pictures against all colourings; every impossibility proof passes the separate checker.
- Fitted drafts reproduce their cloth, one or two feet, rising or sinking shed, 2,000 cases.
- PyWeaving reads our WIF files to the same cloth, 26 of 26. (It cannot read the two Fiberworks files; Heddle can.)
- A 4,000 x 4,000 draft is analysed in 14 s and a 400 x 400 picture is solved in about 2 s.
