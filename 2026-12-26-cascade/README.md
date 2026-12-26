# Cascade

A juggling laboratory. Type a pattern in siteswap, the number notation jugglers use, and
Cascade tells you whether it is possible and why, works out how a body could do it without
the balls colliding, and animates it. It also works backwards: give it moving dots with no
labels, or a GIF, and it writes down the pattern.

![The studio reading 441 back from unlabelled dots](docs/studio.png)

In siteswap each number says how many beats later that ball is thrown again. `3` is the
ordinary three-ball cascade; `531` and `97531` are tricks. `432` looks just as good, but all
three balls would land in one hand at once.

## Run it

Open `dist/cascade.html` in a browser. It is one file and works offline.

For the command line you need Node 18 or later and nothing else:

```
node bin/cascade.js info 531
node bin/cascade.js help
npm test            # 38 checks; the browser ones need Playwright and are skipped without it
npm run demo        # a tour of every command
npm run build       # rebuild dist/cascade.html after changing src/ or web/
```

## Features

**Core**
- **Notation.** One-handed-at-a-time patterns (`531`), multiplex (`[43]23`), two-handed
  (`(4,2x)*`) and passing for up to six jugglers (`<3p3|3p3>`). Impossible patterns get the
  exact clash and the nearest patterns that work. Also ball orbits, states, and the split
  into prime loops.
- **Explorer.** Lists all patterns for a number of balls, period and height, with filters.
  Finds the shortest transition between two patterns, and the longest prime pattern in a
  state graph, with a proof when the search finishes.
- **Body model.** Balls fly under gravity and hands follow smooth paths that match each
  ball's speed at release. Every pair of balls is checked for collision, and each throw gets
  the angle by which it may miss. A tuner moves the hands until the pattern is clean.
- **Transcriber.** Takes `t,x,y` rows in any units, in any order, with noise and missing dots.
  It measures gravity from the film, finds the parabolas, the hands and the beat, and returns
  the pattern. It says "unsure" when the evidence is thin and refuses when there is none.

**Extra**
- **Studio.** Animation, a ladder diagram where clicking two throws swaps their landings, a
  live state graph, the tuner, the explorer and the transcriber.
- **GIFs.** Writes them, and reads a pattern back from the pixels.
- **Routines.** Joins several patterns into one loop, which is itself a valid siteswap.

![97531](docs/97531.gif)

## How far to trust it

- Validity agrees with the textbook modulo test on 20,000 random strings. Pattern counts agree
  three ways: search, walks on the state graph, and the formula (b+1)ⁿ − bⁿ.
- Longest prime patterns equal an unpruned search on every small graph tried.
- Collision distances were compared with 5,000 samples of the motion for 20 patterns.
- In the test suite the transcriber got 95 of 97 random patterns right from 60 frames a second
  with 3 mm of noise and 1% of dots missing. It refused the other two and got none wrong.

## Limits

- **The transcriber has never seen a real video**, only simulated films and Cascade's own
  GIFs. Real footage would need a ball tracker in front of it, and real jugglers are less
  regular than the simulated one.
- It needs the balls to stay visible in the hands, one juggler, and 25 frames a second or more
  (50 is better). Multiplex patterns with mixed heights, such as `[54]24`, are often refused.
- Some patterns look identical apart from tempo: `720` is a slow `3`. It gives the simpler one.
- The hand accelerations are for the model's smooth path, and are higher than a person would
  use on fast patterns. There is no air drag and no spin.
- If the tuner fails, that does not prove a pattern impossible.
- Transitions and routines cover one juggler throwing one hand at a time.

## Why this, today

Most notations describe something. Siteswap also computes: swap two landings and you have a new
trick nobody needed to test. I wanted to see one small string checked from three sides, as
combinatorics, as mechanics, and as something you could recover by watching.

## Where a human could take this next

- Put a real ball tracker in front of the transcriber and film a friend.
- Let the tuner change tempo and hand height as well, and minimise effort.
- Transitions for two-handed and passing patterns.
- Clubs and rings, which need spin and a different collision shape.
- Use the angle tolerances to rank tricks by difficulty, and check against real jugglers.

## Layout

`src/` is the engine, `bin/` the command line, `web/` the studio source, `dist/` the built
page. [PLAN.md](PLAN.md) is the original plan and [REVIEW.md](REVIEW.md) lists the 22 problems
found and fixed.
