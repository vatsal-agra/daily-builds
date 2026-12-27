# Meniscus — plan

**Concept.** A lens-design laboratory. Describe a lens as a list of glass surfaces and
Meniscus traces light through it exactly, says what is wrong with the image and which surface
causes it, and moves the surfaces until the image is good. Or give it only a specification
("50 mm, f/4, 20° half field, three elements") and it invents a lens from flat glass.

**Why it is interesting.** Every photograph passed through the answer to a nasty optimisation
problem. The physics is one line (Snell's law), yet the landscape has dozens of local minima
that carry inventors' names: Cooke triplet, Tessar, double Gauss. Can a program with no
example lenses in it find the 1893 Cooke triplet again? And unlike most optimisation toys it
can be checked: third-order theory, exact rays and wave optics must all agree.

## Architecture
A dependency-free Rust engine. The same code builds a native command line and a WebAssembly
module inside a one-file offline studio.

| module | job |
|---|---|
| `num` | a scalar trait with plain and dual numbers, so every trace can return exact derivatives |
| `glass` | dispersion formulas and a glass catalogue |
| `lens` | prescription text format, parsing with line-numbered faults, writing |
| `trace` | paraxial and exact ray tracing: conics, even aspheres, tilts, stop aiming |
| `analyse` | Seidel sums, ray fans, spots, wavefront, MTF, distortion, field curvature |
| `optimise` | damped least squares with exact derivatives, glass swapping |
| `invent` | specification → lens, by global search from flat plates |
| `tolerance` | Monte Carlo of manufacturing errors |
| `imaging` | what a picture looks like through the lens |

## Features
1. **required — Ray engine.** Text prescriptions; spheres, conics, aspheres; real glass
   dispersion; focal length, pupils, stop aiming, vignetting; clear faults (missed surface,
   total internal reflection, negative edge thickness).
2. **required — Aberration analysis.** Seidel and chromatic contributions of every surface,
   spots, ray fans, wavefront error, diffraction MTF, distortion, field curvature.
3. **required — Optimiser.** Damped least squares on exact derivatives. Focal length held,
   glass and air kept thick enough to make, chosen glasses swapped from the catalogue.
4. **required — Inventor.** From a specification alone to a finished lens with 1 to 4
   elements, several distinct solutions ranked, no stored starting designs.
5. stretch — **Studio.** Browser page: editable layout, live plots, optimise and invent.
6. stretch — **Picture through the lens.** Blur, distortion, colour fringes and vignetting
   computed from traced rays, applied to an image.
7. stretch — **Tolerancing.** Radius, thickness, index, tilt and decentre errors; yield and
   the worst offenders.

## Checks planned
Exact rays against two outside programs (Optiland, RayOptics); derivatives against finite
differences; Seidel sums against real rays at tiny aperture and field; MTF of a perfect lens against
the closed form; the paraboloid and other exactly stigmatic systems; optimiser and inventor
results re-traced by an outside program.
