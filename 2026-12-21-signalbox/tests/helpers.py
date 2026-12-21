from conftest import ex, fx  # noqa: F401
from signalbox.interlocking import Interlocking
from signalbox.layout import load_layout, parse_layout
from signalbox.sim import Simulator, load_scenario
from signalbox.tablegen import generate_table


def table(name):
    return generate_table(load_layout(ex(name)))


def table_from(text):
    return generate_table(parse_layout(text))


def run(layout_path, scenario_path, faults=(), dt=0.5, seconds=None, ars=False):
    t = generate_table(load_layout(layout_path))
    sim = Simulator(Interlocking(t, set(faults)), dt=dt)
    with open(scenario_path) as fh:
        n = load_scenario(sim, fh.read())
    if ars:
        from signalbox.ars import ARS
        sim.ars = ARS(t)
    sim.run(seconds or n or 300)
    return sim


def settle(ixl, sim_points=True):
    """Complete every pending point movement."""
    for p, tgt in list(ixl.moving.items()):
        if tgt is not None:
            ixl.point_arrived(p)
