"""Classic rain/sprinkler/wet-grass Bayes net as a program. Observe: grass is wet.
Exact answers: P(rain | wet) = 0.3577, P(sprinkler | wet) = 0.6467."""
from posterior import Bernoulli

DATA = {"wet": 1}


def model(m, wet):
    rain = m.sample("rain", Bernoulli(0.2))
    sprinkler = m.sample("sprinkler", Bernoulli(0.01 if rain else 0.4))
    p_wet = {(0, 0): 0.0, (0, 1): 0.9, (1, 0): 0.8, (1, 1): 0.99}[(rain, sprinkler)]
    m.observe("wet", Bernoulli(p_wet), wet)
