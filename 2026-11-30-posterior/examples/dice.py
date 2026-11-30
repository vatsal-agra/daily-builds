"""Two dice, a noisy report of their sum (Normal(sum, 1.5) read 9.0). Discrete latents + continuous
likelihood: exact answer by enumeration (36 executions), a good MH target (soft constraint)."""
from posterior import Normal, UniformInt

DATA = {"reading": 9.0}


def model(m, reading):
    d1 = m.sample("d1", UniformInt(1, 6))
    d2 = m.sample("d2", UniformInt(1, 6))
    m.deterministic("sum", d1 + d2)
    m.observe("reading", Normal(d1 + d2, 1.5), reading)
