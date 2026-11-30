"""Rubin's eight schools (non-centered parameterization) — a classic hierarchical model."""
DATA = {
    "y": [28.0, 8.0, -3.0, 7.0, -1.0, 1.0, 18.0, 12.0],
    "sigma": [15.0, 10.0, 16.0, 11.0, 9.0, 11.0, 10.0, 18.0],
}


def model(m, y, sigma):
    from posterior import Normal, HalfCauchy
    mu = m.sample("mu", Normal(0, 5))
    tau = m.sample("tau", HalfCauchy(5))
    for j, (yj, sj) in enumerate(zip(y, sigma)):
        z = m.sample(f"z{j}", Normal(0, 1))
        theta = mu + tau * z
        m.deterministic(f"theta{j}", theta)
        m.observe(f"y{j}", Normal(theta, sj), yj)
