# Isopleth
Compile a formula into a nomogram: a printable paper calculator read with a ruler.

Status: phase 3 done (adversarial review, see REVIEW.md). The formula front end, derivation engine, drawing engine and reader work from the command line:

    node bin/isopleth.js draw "1/f = 1/u + 1/v" u=10..100 v=10..100 f=5..50 -o lens.svg
    node bin/isopleth.js explain windchill
