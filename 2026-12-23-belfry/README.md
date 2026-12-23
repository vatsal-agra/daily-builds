# Belfry
A change-ringing laboratory. Status: phase 4 (core reviewed, see [REVIEW.md](REVIEW.md); web app with trainer built: open `dist/belfry.html`). Tests next.

    node bin/belfry.js help
    node bin/belfry.js info "Cambridge Surprise Major"
    node bin/belfry.js prove "Cambridge Surprise Minor" "3(WHW)"
    node bin/belfry.js compose "Bristol Surprise Major" --length 5000-5200 --parts 5 --fix 78
    node bin/belfry.js ring "Plain Bob Doubles" -o bells.wav
