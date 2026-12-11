"""Criteria auditor: search for concrete, re-verified counterexamples.

For a profile and a single-winner method the auditor checks the classic
fairness criteria.  Static criteria (Condorcet winner/loser, majority, mutual
majority, Smith) are decided directly.  Counterfactual criteria are *searched*:
the auditor edits the profile (raise the winner on some ballots, remove some
voters, delete a loser, clone a candidate, let a coalition vote strategically
...) and re-runs the count.  Every violation it reports carries the edited
profile in Agora text format, and before reporting it the auditor re-parses
that text and re-counts it to confirm the claimed outcome.

The searches are exhaustive over the moves they consider but those moves are
deliberately simple (one ballot type changed by k voters, one candidate cloned,
a coalition casting one common ballot), so "no counterexample" means "none of
this shape", which the report says.
"""
from __future__ import annotations

import itertools
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Callable

from .profile import Ballot, Profile, parse_text, ranking_from_scores
from .single import METHODS, MethodError, canonical

# Criteria each method is known to satisfy (complete strict ballots).  Used to
# label findings ("theory: satisfies") and, in the test-suite, as an oracle: a
# tie-free counterexample to a satisfied criterion would be an implementation bug.
THEORY: dict[str, set[str]] = {
    "condorcet": {"black", "copeland", "minimax", "schulze", "ranked-pairs", "kemeny", "nanson", "baldwin"},
    "condorcet-loser": {"two-round", "irv", "coombs", "borda", "nanson", "baldwin", "black", "copeland",
                        "schulze", "ranked-pairs", "kemeny"},
    "majority": {"plurality", "two-round", "irv", "coombs", "bucklin", "black", "copeland", "minimax",
                 "schulze", "ranked-pairs", "kemeny", "nanson", "baldwin"},
    "mutual-majority": {"irv", "bucklin", "copeland", "schulze", "ranked-pairs", "kemeny", "nanson", "baldwin"},
    "smith": {"copeland", "schulze", "ranked-pairs", "kemeny", "nanson", "baldwin"},
    "monotonicity": {"plurality", "antiplurality", "borda", "bucklin", "copeland", "minimax", "schulze",
                     "ranked-pairs", "kemeny", "black", "approval", "score", "majority-judgment"},
    "participation": {"plurality", "antiplurality", "borda", "approval", "score"},
    "clones": {"irv", "schulze", "ranked-pairs"},
    "later-no-harm": {"plurality", "two-round", "irv"},
    "iia": set(),
    "isda": {"schulze", "ranked-pairs", "copeland", "kemeny"},   # Borda-elimination: Smith-efficient but not ISDA
    "manipulation": set(),
}
# With genuine cardinal ballots (scores are not re-normalised) these also hold:
THEORY_SCORE_EXTRA = {"iia": {"approval", "score", "majority-judgment"},
                      "clones": {"approval", "score", "majority-judgment"}}

TITLES = {
    "condorcet": "Condorcet winner criterion",
    "condorcet-loser": "Condorcet loser criterion",
    "majority": "Majority criterion",
    "mutual-majority": "Mutual majority criterion",
    "smith": "Smith criterion",
    "monotonicity": "Monotonicity",
    "participation": "Participation (no-show paradox)",
    "later-no-harm": "Later-no-harm",
    "iia": "Independence of irrelevant alternatives (spoilers)",
    "isda": "Independence of Smith-dominated alternatives",
    "clones": "Independence of clones",
    "manipulation": "Coalition manipulation (strategic voting)",
}


def theory_satisfies(criterion: str, method: str, profile: Profile | None = None) -> bool:
    sat = THEORY.get(criterion, set())
    if profile is not None and profile.kind == "score":
        sat = sat | THEORY_SCORE_EXTRA.get(criterion, set())
    return method in sat


@dataclass
class Finding:
    criterion: str
    status: str                       # violated | satisfied | no-counterexample | not-applicable
    summary: str
    details: list[str] = field(default_factory=list)
    profile_text: str | None = None   # reproduces the violation
    new_winner: str | None = None
    relies_on_tiebreak: bool = False
    theory: bool | None = None        # does theory say the method satisfies this?
    evaluations: int = 0

    @property
    def title(self) -> str:
        return TITLES.get(self.criterion, self.criterion)

    def to_dict(self) -> dict:
        return {"criterion": self.criterion, "title": self.title, "status": self.status,
                "summary": self.summary, "details": self.details, "profile_text": self.profile_text,
                "new_winner": self.new_winner, "relies_on_tiebreak": self.relies_on_tiebreak,
                "theory_satisfies": self.theory, "evaluations": self.evaluations}


class BudgetExhausted(Exception):
    pass


# ------------------------------------------------------------ ballot edits

def _groups(b: Ballot) -> list[set[int]]:
    return [set(g) for g in b.ranking]


def _mk(groups) -> tuple[frozenset[int], ...]:
    return tuple(frozenset(g) for g in groups if g)


def raise_one(b: Ballot, c: int, n: int, max_score: int) -> Ballot | None:
    if b.scores is not None:
        if b.scores[c] >= max_score:
            return None
        sc = list(b.scores)
        sc[c] += 1
        return Ballot(ranking_from_scores(sc), b.weight, tuple(sc))
    gs = _groups(b)
    idx = next((i for i, g in enumerate(gs) if c in g), None)
    if idx is None:                                   # unlisted: list it after the listed ones
        if len(set().union(*gs) if gs else set()) == n - 1:
            return None          # c is alone at the bottom: listing it last changes nothing
        return Ballot(_mk(gs + [{c}]), b.weight)
    if len(gs[idx]) > 1:                              # break the tie in c's favour
        gs[idx].discard(c)
        return Ballot(_mk(gs[:idx] + [{c}] + gs[idx:]), b.weight)
    if idx == 0:
        return None
    gs[idx - 1], gs[idx] = gs[idx], gs[idx - 1]
    return Ballot(_mk(gs), b.weight)


def to_top(b: Ballot, c: int, n: int, max_score: int) -> Ballot | None:
    if b.scores is not None:
        if b.scores[c] >= max_score:
            return None
        sc = list(b.scores)
        sc[c] = max_score
        return Ballot(ranking_from_scores(sc), b.weight, tuple(sc))
    gs = _groups(b)
    if gs and gs[0] == {c}:
        return None
    gs = [g - {c} for g in gs]
    return Ballot(_mk([{c}] + gs), b.weight)


def lower_one(b: Ballot, c: int, n: int, max_score: int) -> Ballot | None:
    if b.scores is not None:
        if b.scores[c] <= 0:
            return None
        sc = list(b.scores)
        sc[c] -= 1
        return Ballot(ranking_from_scores(sc), b.weight, tuple(sc))
    gs = _groups(b)
    idx = next((i for i, g in enumerate(gs) if c in g), None)
    if idx is None:
        return None
    listed = set().union(*gs)
    if len(gs[idx]) > 1:
        gs[idx].discard(c)
        return Ballot(_mk(gs[:idx + 1] + [{c}] + gs[idx + 1:]), b.weight)
    if idx < len(gs) - 1:
        gs[idx], gs[idx + 1] = gs[idx + 1], gs[idx]
        return Ballot(_mk(gs), b.weight)
    if len(listed) < n:                               # last listed: drop it to the unlisted tier
        return Ballot(_mk(gs[:idx]), b.weight)
    return None


def _strict(b: Ballot, x: int, y: int, n: int) -> bool:
    return b.prefers(x, y, n)


def _ks(w) -> list:
    """Numbers of voters (of one ballot type) to try."""
    if isinstance(w, Fraction) and w.denominator != 1:
        return [w / 2, w]
    w = int(w)
    if w <= 40:
        return list(range(1, w + 1))
    return sorted(set(list(range(1, 21)) + [max(1, round(w * j / 20)) for j in range(1, 21)]))


# --------------------------------------------------------------- auditor

class Auditor:
    def __init__(self, profile: Profile, method: str, budget: int = 6000):
        self.p = profile.compressed()
        self.method_name = canonical(method)
        self.method: Callable = METHODS[self.method_name][0]
        self.budget = budget
        self.evals = 0
        self.check_start = 0          # evaluations at the start of the current criterion
        self.cache: dict = {}
        base = self.method(self.p)
        self.base = base
        self.W = base.winner
        self.base_tie = bool(base.tiebreaks)
        self.n = self.p.n
        self.C = self.p.candidates

    # evaluation with caching and a budget
    def run(self, prof: Profile):
        acc: dict = {}
        for b in prof.ballots:
            if b.weight:
                acc[b.key()] = acc.get(b.key(), 0) + b.weight
        key = (tuple(prof.candidates), frozenset(acc.items()))
        if key in self.cache:
            return self.cache[key]
        if self.evals - self.check_start >= self.budget:
            raise BudgetExhausted
        self.evals += 1
        r = self.method(prof)
        out = (r.winner, bool(r.tiebreaks))
        self.cache[key] = out
        return out

    def _with(self, replace: dict[int, list[tuple[Fraction, Ballot]]] | None = None,
              add: list[Ballot] | None = None) -> Profile:
        """Profile where type i loses the listed weights and gains the replacement ballots."""
        out = []
        for i, b in enumerate(self.p.ballots):
            if replace and i in replace:
                taken = sum((k for k, _ in replace[i]), 0)
                if b.weight - taken:
                    out.append(b.with_weight(b.weight - taken))
                for k, nb in replace[i]:
                    if nb is not None and k:
                        out.append(nb.with_weight(k))
            else:
                out.append(b)
        for nb in add or []:
            out.append(nb)
        return self.p.copy(out)

    def _verify(self, text: str, expect_winner: str) -> bool:
        prof = parse_text(text)
        r = self.method(prof)
        return prof.candidates[r.winner] == expect_winner

    def _finding(self, crit, prof: Profile, new_w: int, tie: bool, summary: str, details=None,
                 names=None) -> Finding:
        text = prof.to_text()
        names = names or prof.candidates
        if not self._verify(text, names[new_w]):
            raise AssertionError(f"internal error: counterexample for {crit} did not reproduce")
        return Finding(crit, "violated", summary, details or [], text, names[new_w],
                       tie or self.base_tie, theory_satisfies(crit, self.method_name, self.p),
                       self.evals)

    def _ok(self, crit, summary, searched=True) -> Finding:
        return Finding(crit, "no-counterexample" if searched else "satisfied", summary, [], None, None,
                       False, theory_satisfies(crit, self.method_name, self.p), self.evals)

    def _bt(self, b: Ballot) -> str:
        return self.p.ballot_text(b).split(": ", 1)[1]

    # ---------------------------------------------------------- static ones
    def check_condorcet(self) -> Finding:
        cw = self.p.condorcet_winner()
        if cw is None:
            return Finding("condorcet", "not-applicable", "no Condorcet winner in this profile",
                           theory=theory_satisfies("condorcet", self.method_name, self.p))
        if cw == self.W:
            return self._ok("condorcet", f"{self.C[cw]} is the Condorcet winner and wins", searched=False)
        d = self.p.pairwise()
        return Finding("condorcet", "violated",
                       f"{self.C[cw]} beats every rival head-to-head but {self.C[self.W]} wins",
                       [f"{self.C[cw]} vs {self.C[y]}: {d[cw][y]}-{d[y][cw]}" for y in range(self.n) if y != cw],
                       None, self.C[self.W], self.base_tie,
                       theory_satisfies("condorcet", self.method_name, self.p))

    def check_condorcet_loser(self) -> Finding:
        cl = self.p.condorcet_loser()
        if cl is None:
            return Finding("condorcet-loser", "not-applicable", "no Condorcet loser in this profile",
                           theory=theory_satisfies("condorcet-loser", self.method_name, self.p))
        if cl != self.W:
            return self._ok("condorcet-loser", f"Condorcet loser {self.C[cl]} does not win", searched=False)
        return Finding("condorcet-loser", "violated",
                       f"{self.C[cl]} loses every head-to-head contest yet wins", [], None, self.C[cl],
                       self.base_tie, theory_satisfies("condorcet-loser", self.method_name, self.p))

    def check_majority(self) -> Finding:
        W = Fraction(self.p.total_weight())
        tops = {c: Fraction(0) for c in range(self.n)}
        for b in self.p.ballots:
            if b.ranking and len(b.ranking[0]) == 1:
                tops[next(iter(b.ranking[0]))] += b.weight
        maj = [c for c in range(self.n) if tops[c] * 2 > W]
        if not maj:
            return Finding("majority", "not-applicable", "no candidate is the sole first choice of a majority",
                           theory=theory_satisfies("majority", self.method_name, self.p))
        m = maj[0]
        if m == self.W:
            return self._ok("majority", f"{self.C[m]} is the majority's first choice and wins", searched=False)
        return Finding("majority", "violated",
                       f"{self.C[m]} is the sole first choice of {tops[m]} of {W} voters but {self.C[self.W]} wins",
                       [], None, self.C[self.W], self.base_tie,
                       theory_satisfies("majority", self.method_name, self.p))

    def check_mutual_majority(self) -> Finding:
        W = Fraction(self.p.total_weight())
        weight: dict[frozenset, Fraction] = {}
        for b in self.p.ballots:
            if b.scores is not None:
                levels = sorted(set(b.scores), reverse=True)
                acc = set()
                for lv in levels[:-1]:
                    acc |= {c for c in range(self.n) if b.scores[c] == lv}
                    weight[frozenset(acc)] = weight.get(frozenset(acc), Fraction(0)) + b.weight
                continue
            acc = set()
            for g in b.ranking:
                acc |= g
                if len(acc) < self.n:
                    weight[frozenset(acc)] = weight.get(frozenset(acc), Fraction(0)) + b.weight
        sets = sorted((s for s, w in weight.items() if w * 2 > W), key=len)
        if not sets:
            return Finding("mutual-majority", "not-applicable",
                           "no group of candidates is ranked above all others by a majority",
                           theory=theory_satisfies("mutual-majority", self.method_name, self.p))
        S = sets[0]
        names = ", ".join(self.C[c] for c in sorted(S))
        if self.W in S:
            return self._ok("mutual-majority", f"a majority ranks {{{names}}} above everyone else; winner is in it",
                            searched=False)
        return Finding("mutual-majority", "violated",
                       f"a majority ({weight[S]} of {W}) ranks {{{names}}} above all others, but {self.C[self.W]} wins",
                       [], None, self.C[self.W], self.base_tie,
                       theory_satisfies("mutual-majority", self.method_name, self.p))

    def check_smith(self) -> Finding:
        S = self.p.smith_set()
        names = ", ".join(self.C[c] for c in S)
        if self.W in S:
            return self._ok("smith", f"winner is in the Smith set {{{names}}}", searched=False)
        return Finding("smith", "violated", f"winner {self.C[self.W]} is outside the Smith set {{{names}}}",
                       [], None, self.C[self.W], self.base_tie, theory_satisfies("smith", self.method_name, self.p))

    # -------------------------------------------------------- searched ones
    def _search(self, crit: str, gen, ok_summary: str) -> Finding:
        """gen yields (profile, describe(new_winner)->(summary, details)) or checks;
        we return the first tie-free violation, else the first tie-reliant one."""
        fallback = None
        start = self.evals
        try:
            for prof, judge in gen:
                w, tie = self.run(prof)
                verdict = judge(w)
                if verdict:
                    summary, details = verdict
                    if not tie and not self.base_tie:
                        return self._finding(crit, prof, w, tie, summary, details)
                    if fallback is None:
                        fallback = (prof, w, tie, summary, details)
        except BudgetExhausted:
            if fallback:
                return self._finding(crit, *fallback)
            f = self._ok(crit, ok_summary + " (search budget exhausted before completion)")
            f.evaluations = self.evals - start
            return f
        if fallback:
            return self._finding(crit, *fallback)
        f = self._ok(crit, ok_summary)
        f.evaluations = self.evals - start
        return f

    def check_monotonicity(self) -> Finding:
        W, n, C, mx = self.W, self.n, self.C, self.p.max_score

        def gen():
            for move, label in ((raise_one, "ranked the winner {w} one place higher"),
                                (to_top, "moved the winner {w} to the top")):
                for i, b in enumerate(self.p.ballots):
                    nb = move(b, W, n, mx)
                    if nb is None:
                        continue
                    for k in _ks(b.weight):
                        prof = self._with({i: [(k, nb)]})

                        def judge(w, k=k, b=b, nb=nb, label=label):
                            if w != W:
                                return (f"if {k} voter(s) who cast '{self._bt(b)}' {label.format(w=C[W])} "
                                        f"(casting '{self._bt(nb)}'), {C[W]} would lose to {C[w]}",
                                        ["raising the winner should never hurt them"])
                        yield prof, judge
            for L in range(n):
                if L == W:
                    continue
                for i, b in enumerate(self.p.ballots):
                    nb = lower_one(b, L, n, mx)
                    if nb is None:
                        continue
                    for k in _ks(b.weight):
                        prof = self._with({i: [(k, nb)]})

                        def judge(w, k=k, b=b, nb=nb, L=L):
                            if w == L:
                                return (f"if {k} voter(s) who cast '{self._bt(b)}' ranked loser {C[L]} lower "
                                        f"(casting '{self._bt(nb)}'), {C[L]} would win",
                                        ["lowering a candidate should never help them"])
                        yield prof, judge
        return self._search("monotonicity", gen(),
                            "raising the winner or lowering a loser on any one ballot type never reversed the result")

    def _extra_ballots(self) -> list[Ballot]:
        seen = {b.key() for b in self.p.ballots}
        out = [b.with_weight(1) for b in self.p.ballots]
        if self.p.kind == "ranked" and self.n <= 4:
            for perm in itertools.permutations(range(self.n)):
                b = Ballot(tuple(frozenset([c]) for c in perm), 1)
                if b.key() not in seen:
                    out.append(b)
        return out

    def check_participation(self) -> Finding:
        W, n, C = self.W, self.n, self.C
        total = self.p.total_weight()

        def gen():
            for i, b in enumerate(self.p.ballots):
                for k in _ks(b.weight):
                    prof = self._with({i: [(k, None)]})
                    if not prof.ballots:
                        continue

                    def judge(w, k=k, b=b):
                        if w != W and _strict(b, w, W, n):
                            return (f"if {k} voter(s) who cast '{self._bt(b)}' stayed home, {C[w]} would win "
                                    f"instead of {C[W]} — a result those voters prefer (no-show paradox)",
                                    ["voting sincerely made these voters worse off than abstaining"])
                    yield prof, judge
            cap = int(total) + 1 if isinstance(total, int) or Fraction(total).denominator == 1 else 1
            for b in self._extra_ballots():
                for k in _ks(cap):
                    prof = self._with(add=[b.with_weight(k)])

                    def judge(w, k=k, b=b):
                        if w != W and _strict(b, W, w, n):
                            return (f"adding {k} sincere ballot(s) '{self._bt(b)}' changes the winner from "
                                    f"{C[W]} to {C[w]}, whom those new voters like less",
                                    ["showing up and voting sincerely hurt the new voters"])
                    yield prof, judge
        return self._search("participation", gen(),
                            "no removal or addition of identical sincere ballots made those voters better off by abstaining")

    def check_later_no_harm(self) -> Finding:
        W, n, C = self.W, self.n, self.C

        def gen():
            for i, b in enumerate(self.p.ballots):
                if b.scores is not None or not b.ranking or len(b.ranking[0]) != 1 or len(b.ranking) < 2:
                    continue
                T = next(iter(b.ranking[0]))
                if T == W:
                    continue
                nb = Ballot((b.ranking[0],), b.weight)
                for k in _ks(b.weight):
                    prof = self._with({i: [(k, nb)]})

                    def judge(w, k=k, b=b, T=T):
                        if w == T:
                            return (f"if {k} voter(s) who cast '{self._bt(b)}' had listed only {C[T]}, "
                                    f"{C[T]} would win: their later preferences hurt their favourite",
                                    ["adding later preferences should not harm earlier ones"])
                    yield prof, judge
        if self.p.kind == "score":
            return Finding("later-no-harm", "not-applicable", "defined for ranked ballots only",
                           theory=theory_satisfies("later-no-harm", self.method_name, self.p))
        return self._search("later-no-harm", gen(),
                            "truncating any ballot type to its first choice never made that first choice win")

    def _relabel_winner(self, sub: Profile, w_sub: int) -> str:
        return sub.candidates[w_sub]

    def check_iia(self, smith_only: bool = False) -> Finding:
        crit = "isda" if smith_only else "iia"
        W, C = self.W, self.C
        smith = set(self.p.smith_set())
        if self.n < 3:
            return Finding(crit, "not-applicable", "needs at least 3 candidates",
                           theory=theory_satisfies(crit, self.method_name, self.p))
        losers = [L for L in range(self.n) if L != W and (not smith_only or L not in smith)]
        if smith_only and not losers:
            return Finding(crit, "not-applicable", "every candidate is in the Smith set",
                           theory=theory_satisfies(crit, self.method_name, self.p))
        fallback = None
        exhausted = False
        for L in losers:
            sub = self.p.without([L])
            try:
                w, tie = self.run(sub)
            except BudgetExhausted:
                exhausted = True
                break
            if sub.candidates[w] != C[W]:
                summary = (f"removing losing candidate {C[L]} changes the winner from {C[W]} to {sub.candidates[w]}"
                           + (f" ({C[L]} is outside the Smith set)" if smith_only else ""))
                f = (sub, w, tie, summary, [f"{C[L]} acts as a spoiler"])
                if not tie and not self.base_tie:
                    return self._finding(crit, *f)
                fallback = fallback or f
        if fallback:
            return self._finding(crit, *fallback)
        return self._ok(crit, "removing any single losing candidate" +
                        (" outside the Smith set" if smith_only else "") + " leaves the winner unchanged" +
                        (" (search budget exhausted before completion)" if exhausted else ""))

    def clone_profile(self, X: int, mode: str) -> Profile:
        n = self.n
        name = self.C[X] + "2"
        while name in self.C:
            name += "x"
        out = []
        for i, b in enumerate(self.p.ballots):
            if b.scores is not None:
                sc = tuple(b.scores) + (b.scores[X],)
                out.append(Ballot(ranking_from_scores(sc), b.weight, sc))
                continue
            gs = _groups(b)
            idx = next((j for j, g in enumerate(gs) if X in g), None)
            if idx is not None:
                below = mode == "below" or (mode == "alternate" and i % 2 == 0)
                if mode == "tied":
                    gs[idx] = gs[idx] | {n}
                elif len(gs[idx]) > 1:   # X tied with others: keep the clone pair adjacent within the tie
                    gs[idx] = gs[idx] | {n}
                elif below:
                    gs.insert(idx + 1, {n})
                else:
                    gs.insert(idx, {n})
            out.append(Ballot(_mk(gs), b.weight))
        prof = Profile(self.C + [name], out, self.p.kind, self.p.max_score, self.p.seats, self.p.title,
                       (self.p.tiebreak + [n]) if self.p.tiebreak else None)
        return prof

    def check_clones(self) -> Finding:
        W, C = self.W, self.C
        modes = ["tied"] if self.p.kind == "score" else ["below", "above", "alternate"]

        def gen():
            for X in range(self.n):
                for mode in modes:
                    prof = self.clone_profile(X, mode)
                    clone = self.n

                    def judge(w, X=X, mode=mode, prof=prof, clone=clone):
                        names = prof.candidates
                        if X == W and w not in (X, clone):
                            return (f"adding a clone of the winner {C[X]} ({names[clone]}, placed {mode} {C[X]} on "
                                    f"every ballot) splits the vote: {names[w]} wins instead",
                                    ["vote-splitting: a near-identical candidate should not change who wins"])
                        if X != W and w != W:
                            kind = "teaming (the clone set wins)" if w in (X, clone) else "crowding"
                            return (f"adding a clone of {C[X]} ({names[clone]}, placed {mode} {C[X]}) changes the winner "
                                    f"from {C[W]} to {names[w]} — {kind}", [])
                    yield prof, judge
        return self._search("clones", gen(), "cloning any single candidate never changed the outcome")

    def _strategies(self, Y: int) -> list[Ballot]:
        n, W, mx = self.n, self.W, self.p.max_score
        out = []
        if self.p.kind == "score":
            others = [c for c in range(n) if c not in (Y, W)]
            combos = itertools.product((0, mx), repeat=len(others)) if len(others) <= 6 else [
                tuple(0 for _ in others), tuple(mx for _ in others)]
            for combo in combos:
                sc = [0] * n
                sc[Y] = mx
                for c, v in zip(others, combo):
                    sc[c] = v
                out.append(Ballot(ranking_from_scores(sc), 1, tuple(sc)))
            return out
        out.append(Ballot((frozenset([Y]),), 1))   # bullet vote: the simplest strategy
        if n <= 6:
            perms = [pm for pm in itertools.permutations(range(n)) if pm.index(Y) < pm.index(W)]
            # simplest first: favourite on top and the winner buried last
            perms.sort(key=lambda pm: (pm[0] != Y, pm[-1] != W))
            for perm in perms:
                out.append(Ballot(tuple(frozenset([c]) for c in perm), 1))
        else:
            d = self.p.pairwise()
            others = sorted((c for c in range(n) if c not in (Y, W)),
                            key=lambda c: -sum(d[c][x] for x in range(n)))
            out.append(Ballot(tuple(frozenset([c]) for c in [Y] + others + [W]), 1))
            out.append(Ballot(tuple(frozenset([c]) for c in [Y] + others[::-1] + [W]), 1))
            for z in others:
                rest = [c for c in others if c != z]
                out.append(Ballot(tuple(frozenset([c]) for c in [z, Y] + rest + [W]), 1))
        return out

    def check_manipulation(self) -> Finding:
        W, n, C = self.W, self.n, self.C

        def gen():
            for Y in range(n):
                if Y == W:
                    continue
                coalition = [i for i, b in enumerate(self.p.ballots) if _strict(b, Y, W, n)]
                if not coalition:
                    continue
                size = sum((self.p.ballots[i].weight for i in coalition), 0)
                for strat in self._strategies(Y):
                    prof = self._with({i: [(self.p.ballots[i].weight, strat)] for i in coalition})

                    def judge(w, Y=Y, strat=strat, size=size):
                        if w == Y:
                            return (f"the {size} voter(s) who prefer {C[Y]} to {C[W]} can elect {C[Y]} by all voting "
                                    f"'{self._bt(strat)}' instead of sincerely",
                                    ["every member of the coalition strictly prefers the new winner"])
                    yield prof, judge
        return self._search("manipulation", gen(),
                            "no coalition of voters preferring some loser to the winner could elect them with a common ballot")

    # --------------------------------------------------------------- driver
    CHECKS = ["condorcet", "condorcet-loser", "majority", "mutual-majority", "smith", "monotonicity",
              "participation", "later-no-harm", "iia", "isda", "clones", "manipulation"]

    def check(self, crit: str) -> Finding:
        fn = {
            "condorcet": self.check_condorcet, "condorcet-loser": self.check_condorcet_loser,
            "majority": self.check_majority, "mutual-majority": self.check_mutual_majority,
            "smith": self.check_smith, "monotonicity": self.check_monotonicity,
            "participation": self.check_participation, "later-no-harm": self.check_later_no_harm,
            "iia": self.check_iia, "isda": lambda: self.check_iia(True),
            "clones": self.check_clones, "manipulation": self.check_manipulation,
        }.get(crit)
        if fn is None:
            raise MethodError(f"unknown criterion {crit!r}; choose from: {', '.join(self.CHECKS)}")
        before = self.evals
        self.check_start = self.evals
        f = fn()
        f.evaluations = self.evals - before
        return f

    def audit(self, criteria=None) -> list[Finding]:
        return [self.check(c) for c in (criteria or self.CHECKS)]


def audit(profile: Profile, method: str, criteria=None, budget: int = 6000) -> tuple[Auditor, list[Finding]]:
    a = Auditor(profile, method, budget)
    return a, a.audit(criteria)


def format_findings(a: Auditor, findings: list[Finding]) -> str:
    sym = {"violated": "FAIL", "satisfied": "ok", "no-counterexample": "ok?", "not-applicable": "n/a"}
    out = [f"Audit of {METHODS[a.method_name][1]} — winner {a.C[a.W]}"
           + ("  (winner decided by tie-break)" if a.base_tie else "")]
    for f in findings:
        th = "" if f.theory is None else ("  [theory: satisfies]" if f.theory else "  [theory: can fail]")
        mark = sym[f.status] + ("*" if f.status == "violated" and f.relies_on_tiebreak else "")
        out.append(f"  {mark:>5}  {f.title}{th}")
        out.append(f"        {f.summary}")
        for d in f.details:
            out.append(f"        - {d}")
        if f.relies_on_tiebreak:
            out.append("        (this counterexample depends on a tie-break)")
        if f.profile_text:
            out.append("        reproduce with:")
            out.extend("          " + line for line in f.profile_text.strip().splitlines())
    out.append(f"  {a.evals} counts evaluated.  ok = holds here; ok? = no counterexample of the searched "
               f"shapes; FAIL* = counterexample only through a tie-break")
    return "\n".join(out)
