# Adversarial review

The aim was to break Belfry using evidence that does not come from Belfry. Four attacks were used:

1. **Brute force against the composer.** A separate enumerator with string rows and no falseness tables
   listed every true touch of 182 Minimus and Doubles methods. The two sets of callings had to be identical.
2. **A sweep of the whole library.** Every one of 22,181 methods got its calls worked out, a called lead
   rung and a plain course rung.
3. **The finder checked backwards.** Every library method that satisfies a set of rules must be in the
   finder's list for those rules.
4. **Hostile command lines**: about 35 malformed or silly inputs.

## Round 1: core

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | `info` failed on 8 three-bell methods: the standard bob "14" needs a fourth bell. | bug | No standard calls on 3 bells. |
| 2 | On 188 methods the standard bob, and on 353 the standard single, was *the same as the plain lead*. The composer would then list "different" touches that were one touch. | wrong results | Calls that change nothing are dropped. |
| 3 | On one Minimus method the standard bob stopped the treble leading. | bug | Such calls are dropped. |
| 4 | `find --irregular` only tried lead ends 12 and 1n, yet said "The search was complete". | false claim | All lead ends with the treble leading are tried. Checked against the library in 7 configurations; nothing is missing. |
| 5 | The composer first defined "tenors together" as "the call does not move the tenors". For Bristol-type methods that forbids every call, and it "proved" that no 5-part peal of Bristol exists. | false claim | Fixed bells must stay in a relation they have in the plain course. It now finds 5-part 5120s of Bristol in under a second. |
| 6 | "None exists" ignored touches that come round in the middle of a lead. | overclaim | The composer's message and the theorem's bound now say "at a lead end". The impossibility proof itself is unaffected: such a touch cannot have n! rows. |
| 7 | The "too many leads" error suggested fixing two bells even on 12, which gives the same error again. | UX | It suggests 7890ET. |
| 8 | `--length 720-10` gave a vague message. | UX | It says which number is larger. |
| 9 | After reaching `--count`, nothing said there might be more touches. | UX | It says so. |
| 10 | "1 rows", "1 runs". | polish | Fixed. |
| 11 | `find` on Major spent its whole time limit in one corner of the search and returned nothing. | UX | `--sample` makes random dives, always reported as incomplete. |
| 12 | `<Kent>` inside a Minor touch was "ambiguous" although the stage was known. | UX | The stage is used when matching names. |

Checked and left alone: standard singles make 1,609 of the library's methods false within one lead. That is
a real property of those methods, and the prover reports it.

**About the audit.** The classifier matches the library on every field of all 22,181 methods except one
symmetry. Its rules were *tuned against that same library*, so this shows a faithful implementation of the
Council's conventions, not a prediction on unseen data. The exception, Te Deum Singles, is not Belfry's error:
its notation reads the same backwards, but the library does not list it as palindromic.

## Round 2: web app

| # | Finding | Severity | Fix |
|---|---|---|---|
| 13 | Typing "j" or a space in the method box while ringing rang your bell instead. | bug | Keys typed into text boxes are left alone. |
| 14 | Each frame rescanned every past blow of every bell, so long touches would slow down. | performance | Only the latest blow per bell is kept. |
| 15 | The white stripes of the ropes vanished in the light theme. | visual | Darker wool and a thin edge. |
| 16 | The striking plot drew its dots over the "early" and "late" labels. | visual | The plot starts after the labels. |
| 17 | An empty results box was drawn before any search. | visual | Hidden while empty. |
| 18 | The finder's Minor-only rules stayed ticked for a plainly hunting treble and hid nearly everything, Plain Bob included. | UX | They follow the choice of treble. |
| 19 | On 9 and 11 bells the composer's defaults always failed with "too many leads". | UX | Back bells are kept together by default from 8 bells up. |
