# Belfry: plan

## Concept
A change-ringing laboratory. English bell ringers don't play tunes: they ring *permutations*. Every row
strikes each bell once, bells may move at most one place between rows, and a "true" touch never repeats a
row. An extent on 7 bells is all 5,040 permutations, in three hours, from memory. The subject has been
practical group theory since the 1660s, a century before group theory existed.

Belfry reads the notation ringers use, works out what a method *is*, proves whether a composition is true,
composes new ones, proves some impossible, and rings them out loud, with you on one of the ropes.

## Why it's interesting
- The proofs are finite and exact: a composition is true or it isn't.
- There is hard ground truth: the Central Council's library (22,000+ named methods with class, lead head
  code and symmetry), and published counts such as "the standard 147" treble-dodging minor methods.
- It has a real theorem in it. Thompson (1886) showed that Grandsire Triples has no extent with plain and
  bobbed leads only. Rankin later generalised it. The parity argument can be checked by a program.
- Nothing in LEDGER.md touches ringing, combinatorial composition or bell synthesis.

## Architecture
Plain JavaScript ES modules, no runtime dependencies. One core shared by a Node CLI and a single-file web app.

| module | job |
|---|---|
| `src/row.js` | permutations, parity, ranking, bell symbols |
| `src/notation.js` | place notation: parse, validate, expand symmetry, print |
| `src/method.js` | lead head, hunts, class, symmetry, lead head code, plain-course truth |
| `src/calls.js`, `src/touch.js` | standard calls, composition language, row-by-row prover |
| `src/compose.js` | lead graph, falseness lists, search with multi-part symmetry |
| `src/theorem.js` | Q-set parity: proofs that an extent cannot exist |
| `src/finder.js` | enumerate every method meeting a set of rules |
| `src/music.js`, `src/bells.js`, `src/striking.js`, `src/line.js` | music, synthesis/WAV, striking analysis, blue-line SVG |
| `bin/belfry.js`, `web/` | CLI and browser app |

## Features
**Required**
1. **Method analyser**: any place notation or library name → class, lead head and code, symmetry, hunts,
   course length, truth. Audited against every method in the Central Council library.
2. **Composition prover**: calls (`p b s`), calling positions (`W H sM`), repeats, spliced methods. Exact
   verdict naming each repeated row and where it recurs.
3. **Composer**: search for true touches by length, calls, fixed bells and part structure. An exhausted
   search is reported as a proof that nothing exists; an interrupted one never is.
4. **Bells and blue lines**: synthesised tower bells with correct partials, open handstroke leads, WAV
   export; blue-line diagrams as SVG.

**Stretch**
5. **Ring a bell**: browser trainer. Take a rope, the band rings the rest, your striking is measured.
6. **Impossibility prover**: Q-set parity, reproducing Thompson's 1886 result.
7. **Method finder**: enumerate all methods under given rules; must reproduce the published 147 and 178.
8. **Music**: roll-ups, queens, tittums, and composer ranking by music.
