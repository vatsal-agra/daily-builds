# Hostile review

Method: about 900 random dials, 27 random light clocks, 36 garden dials and 100
simulated wall surveys, all over the world and at every angle, each read back from
its exported files by `prove.js`; bad input typed at every command; every PDF page
looked at.

| # | Found | Fixed |
|---|---|---|
| 1 | Dial read up to 5 minutes wrong for a while each day on walls not facing due south: when the Sun crosses the gnomon, the reading edge jumps by the gnomon's thickness, and only noon had a gap drawn for it | Both sides of the jump are now marked wherever it falls |
| 2 | Light clock showed "19:30" for a moment while 9:30 became 10:00. One letter lit before its neighbour went dark, because the Sun's own width was ignored | Windows now stop short by half a slit and half the Sun |
| 3 | Fine steps with a small gap made films whose digits never light at all, with only a mild note | Refused, with a step and a gap that would work |
| 4 | Garden dial 4 to 5 minutes off in June and December: straight lines between monthly date marks cut off the solstice | Marks on the 1st, 11th and 21st |
| 5 | Garden dial useless between the tropics (hours off in Mexico City in summer) though it was offered there | Refused below 24°, with the reason. Elsewhere, warns on dates when the Sun is too high |
| 6 | Small dial with thick sheet got tabs shorter than the sheet is thick, so tab and slot could be mixed up | Needs a base six sheets long; otherwise switches to a pin and says so |
| 7 | Dials for half the year were sized for the whole year, wasting most of the plate | Sized for the half they show |
| 8 | Numerals touched the frame, the outer line and hour loops; some hours had none | Placed in the border, slid or shrunk to fit |
| 9 | Default dial was 1 cm too wide for A4 and came out on two pages; so did the garden plan | Dial is 180 mm, plan picks a scale that fits |
| 10 | Surfaces the Sun barely reaches gave a normal-looking dial | States the hours of sunshine a year |
| 11 | `prove` mixed up two things: errors in the drawing, and errors from judging by eye between marks | Reported separately; only the first decides pass or fail |
| 12 | `prove` percentages for the light clock did not add up to 100 | Fixed |
| 13 | Instructions promised summer time where there is none | Fixed |
| 14 | Default year was the one about to end | From December on, the next year |

Found later, while building the studio and writing the tests:

| # | Found | Fixed |
|---|---|---|
| 15 | Asking for a tall gnomon pushed its foot off the plate, and the dial quietly became a pin | The whole foot is kept on the plate |
| 16 | `prove` accepted a pin in a plate made for a tabbed gnomon | Refused |
| 17 | Seasonal films lettered A to I were easily confused with film A | Numbered B1, B2 and so on |
| 18 | The studio drew the light bar touching the digits, so the colon looked like a comma | Drawn where the film has it, and tested |

The tests also break things on purpose: a wrong latitude, a dial turned 3°, a wrong
air gap and a wrong longitude must all be caught by `prove`, and are.
