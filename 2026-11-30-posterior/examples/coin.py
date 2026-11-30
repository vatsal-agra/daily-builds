"""Beta-Binomial: unknown coin bias with a closed-form posterior Beta(1+h, 1+t)."""
from posterior import Beta, Bernoulli

DATA = {"flips": [1, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1]}  # 15 heads, 5 tails


def model(m, flips):
    p = m.sample("p", Beta(1, 1))
    for i, f in enumerate(flips):
        m.observe(f"flip{i}", Bernoulli(p), f)
