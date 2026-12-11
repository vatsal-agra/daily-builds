import random
from agora.profile import Ballot, Profile, ranking_from_scores


def rand_profile(rng: random.Random, n: int, nb: int, mode: str) -> Profile:
    C = [chr(65 + i) for i in range(n)]
    bs = []
    for _ in range(nb):
        perm = list(range(n))
        rng.shuffle(perm)
        w = rng.randint(1, 9)
        if mode == "strict":
            bs.append(Ballot(tuple(frozenset([c]) for c in perm), w))
        elif mode == "messy":
            perm = perm[:rng.randint(1, n)]
            groups = []
            for c in perm:
                if groups and rng.random() < 0.25:
                    groups[-1].add(c)
                else:
                    groups.append({c})
            bs.append(Ballot(tuple(frozenset(g) for g in groups), w))
        else:
            sc = tuple(rng.randint(0, 5) for _ in range(n))
            bs.append(Ballot(ranking_from_scores(sc), w, sc))
    return Profile(C, bs, "score" if mode == "score" else "ranked", 5)
