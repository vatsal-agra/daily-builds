# Umbra

A sundial workshop: designs a sundial for your exact spot and surface, with
full-size files to print or cut. **Status: core works from the command line**
(dials, light clock, garden dial, wall finder, proof). Studio: open `umbra.html`. Tests: `./demo.sh`.

    node cli.js dial --place London --facing 200 --tilt 90 --out out/wall
    node cli.js light --place Tokyo --out out/light
    node cli.js prove out/wall
    node cli.js help
