def brute(n, edges, maxcard):
    adj = {}
    for i, j, w in edges:
        adj[(min(i, j), max(i, j))] = w
    best = (-1, -1)
    def rec(v, used, card, wt):
        nonlocal best
        while v < n and v in used:
            v += 1
        if v >= n:
            key = (card, wt) if maxcard else (0, wt)
            if key > best:
                best = key
            return
        rec(v + 1, used, card, wt)
        for u in range(v + 1, n):
            if u not in used and (v, u) in adj:
                rec(v + 1, used | {v, u}, card + 1, wt + adj[(v, u)])
    rec(0, frozenset(), 0, 0)
    return best
