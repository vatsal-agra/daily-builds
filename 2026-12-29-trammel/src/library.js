// Classic linkages by their published proportions, as plain descriptions.
export const LIBRARY = {
  hoeken: `title Hoeken straight line
ground O 0 0
ground C 40 0
crank A on O 20
joint B on A 50 and C 50 left
point P on A B 100 0
trace P`,
  chebyshev: `title Chebyshev straight line
# crossed four-bar 4 : 5 : 2 : 5, rocked rather than turned
ground O 0 0
ground C 80 0
crank A on O 100
joint B on A 40 and C 100 right
point P on A B 20 0
trace P
sweep 37.5 77`,
  watt: `title Watt parallel motion
ground O 0 0
ground C 160 40
crank A on O 80
joint B on A 40 and C 80 left
point P on A B 20 0
trace P
sweep -25 25`,
  peaucellier: `title Peaucellier-Lipkin exact straight line
ground O 0 0
ground C 40 0
crank A on C 40
joint B on O 120 and A 50 left
joint D on O 120 and A 50 right
joint P on B 50 and D 50 left
trace P
sweep -55 55`,
  jansen: `title Jansen walking leg
ground O 0 0
ground F -38 -7.8
crank A on O 15
joint B on F 41.5 and A 50 left
joint E on F 40.1 and B 55.8 left
joint D on F 39.3 and A 61.9 right
joint G on E 39.4 and D 36.7 right
joint P on G 65.7 and D 49 right
trace P`,
};
