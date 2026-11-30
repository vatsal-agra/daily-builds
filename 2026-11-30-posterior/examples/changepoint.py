"""Change-point in event counts: a discrete switch year + two Poisson rates (needs MH, not HMC).
Counts are simulated from rate 4.0 before year 22 and 1.2 after."""
import random

_r = random.Random(7)


def _pois(lam):
    import math
    L, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= _r.random()
        if p <= L:
            return k
        k += 1


COUNTS = [_pois(4.0 if t < 22 else 1.2) for t in range(40)]
DATA = {"counts": COUNTS}


def model(m, counts):
    from posterior import Exponential, Poisson, UniformInt
    n = len(counts)
    tau = m.sample("switch", UniformInt(1, n - 1))
    early = m.sample("early", Exponential(0.25))
    late = m.sample("late", Exponential(0.25))
    for t, c in enumerate(counts):
        m.observe(f"c{t}", Poisson(early if t < tau else late), c)
