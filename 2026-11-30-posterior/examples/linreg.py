"""Bayesian linear regression  y = a + b*x + noise  on data simulated from a=1.5, b=-0.8, sigma=0.6."""
import random

_r = random.Random(2024)
XS = [i / 4 for i in range(-12, 13)]
YS = [round(1.5 - 0.8 * x + _r.gauss(0, 0.6), 4) for x in XS]
DATA = {"xs": XS, "ys": YS}


def model(m, xs, ys):
    from posterior import Normal, HalfNormal
    a = m.sample("a", Normal(0, 5))
    b = m.sample("b", Normal(0, 5))
    sigma = m.sample("sigma", HalfNormal(2))
    for i, (x, y) in enumerate(zip(xs, ys)):
        m.observe(f"y{i}", Normal(a + b * x, sigma), y)
