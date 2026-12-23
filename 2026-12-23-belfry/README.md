# Belfry
A change-ringing laboratory. Status: phase 5 (28 tests green; run `npm test` and `bash demo.sh`).

    node bin/belfry.js help
    node bin/belfry.js info "Cambridge Surprise Major"
    node bin/belfry.js prove "Cambridge Surprise Minor" "3(WHW)"
    node bin/belfry.js compose "Bristol Surprise Major" --length 5000-5200 --parts 5 --fix 78
    node bin/belfry.js ring "Plain Bob Doubles" -o bells.wav
