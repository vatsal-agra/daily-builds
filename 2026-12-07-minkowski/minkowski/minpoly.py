"""Integer-relation finder: recover the minimal polynomial of an algebraic number.

An expression such as ``sqrt(2)+sqrt(3)`` or ``2*cos(2*pi/7)`` is evaluated with
`decimal` at a chosen precision.  For each degree d the lattice with rows
(e_i | round(10^D * alpha^i)), i = 0..d, is LLL-reduced; a short vector whose last
coordinate is tiny encodes integer coefficients c_i with sum c_i alpha^i ~ 0.  A
candidate is accepted only if (a) its height is far below what a random lattice would
give, (b) it still vanishes to within the precision when re-evaluated at DOUBLE the
precision, and (c) it is irreducible-looking (primitive content, leading coeff > 0).
"""
import re
from decimal import Decimal, localcontext, getcontext
from fractions import Fraction
from math import gcd
from functools import reduce
from .lll import lll


class ExprError(ValueError):
    pass


def _pi(prec):
    # Machin: pi = 16 atan(1/5) - 4 atan(1/239)
    with localcontext() as ctx:
        ctx.prec = prec + 10

        def atan_inv(x):
            x = Decimal(x)
            term = 1 / x
            total, n, x2 = term, 1, x * x
            while True:
                term = term / x2
                n += 2
                add = term / n
                if add < Decimal(10) ** (-(prec + 8)):
                    break
                total += -add if (n // 2) % 2 else add
            return total
        v = 16 * atan_inv(5) - 4 * atan_inv(239)
    return +v


def _sincos(x, prec):
    with localcontext() as ctx:
        ctx.prec = prec + 15
        two_pi = 2 * _pi(prec + 15)
        x = x % two_pi
        # halve the argument to speed convergence, then double back
        k = 8
        y = x / (1 << k)
        s, c = y, Decimal(1)
        term_s, term_c = y, Decimal(1)
        n = 1
        eps = Decimal(10) ** (-(prec + 12))
        while abs(term_s) > eps or abs(term_c) > eps:
            term_c = -term_c * y * y / ((2 * n - 1) * (2 * n))
            term_s = -term_s * y * y / ((2 * n) * (2 * n + 1))
            c += term_c
            s += term_s
            n += 1
        for _ in range(k):
            s, c = 2 * s * c, c * c - s * s
    return +s, +c


class _Parser:
    TOK = re.compile(r"\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(\*\*|[-+*/^(),]))")

    def __init__(self, text, prec):
        self.prec = prec
        self.toks = []
        pos = 0
        text = text.strip()
        while pos < len(text):
            m = self.TOK.match(text, pos)
            if not m:
                raise ExprError("unexpected character %r at position %d" % (text[pos], pos))
            pos = m.end()
            if m.group(1) is not None:
                self.toks.append(("num", m.group(1)))
            elif m.group(2) is not None:
                self.toks.append(("id", m.group(2)))
            else:
                self.toks.append(("op", m.group(3)))
        self.i = 0

    def peek(self):
        return self.toks[self.i] if self.i < len(self.toks) else (None, None)

    def eat(self, val=None):
        tok = self.peek()
        if tok[0] is None or (val is not None and tok[1] != val):
            raise ExprError("expected %r but found %r" % (val, tok[1]))
        self.i += 1
        return tok

    def parse(self):
        v = self.expr()
        if self.i != len(self.toks):
            raise ExprError("unexpected %r" % (self.peek()[1],))
        return v

    def expr(self):
        v = self.term()
        while self.peek()[1] in ("+", "-"):
            op = self.eat()[1]
            r = self.term()
            v = v + r if op == "+" else v - r
        return v

    def term(self):
        v = self.unary()
        while self.peek()[1] in ("*", "/"):
            op = self.eat()[1]
            r = self.unary()
            if op == "/" and r == 0:
                raise ExprError("division by zero")
            v = v * r if op == "*" else v / r
        return v

    def unary(self):
        if self.peek()[1] == "-":
            self.eat()
            return -self.unary()
        if self.peek()[1] == "+":
            self.eat()
            return self.unary()
        return self.power()

    def power(self):
        base = self.atom()
        if self.peek()[1] in ("^", "**"):
            self.eat()
            ex = self.unary()           # right associative
            if base < 0 and ex != ex.to_integral_value():
                raise ExprError("negative base with fractional exponent")
            if base == 0 and ex <= 0:
                raise ExprError("0 to a non-positive power")
            if ex == ex.to_integral_value() and abs(ex) < 10 ** 6:
                return base ** int(ex)
            return (ex * base.ln()).exp()
        return base

    def args(self):
        self.eat("(")
        out = [self.expr()]
        while self.peek()[1] == ",":
            self.eat()
            out.append(self.expr())
        self.eat(")")
        return out

    def atom(self):
        kind, val = self.peek()
        if kind == "num":
            self.eat()
            return Decimal(val)
        if kind == "op" and val == "(":
            self.eat()
            v = self.expr()
            self.eat(")")
            return v
        if kind == "id":
            self.eat()
            consts = {"pi": lambda: _pi(self.prec + 5), "e": lambda: Decimal(1).exp(),
                      "phi": lambda: (1 + Decimal(5).sqrt()) / 2}
            if val in consts:
                return consts[val]()
            a = self.args()
            if val == "sqrt" and len(a) == 1:
                if a[0] < 0:
                    raise ExprError("sqrt of a negative number")
                return a[0].sqrt()
            if val == "cbrt" and len(a) == 1:
                return self._root(3, a[0])
            if val == "root" and len(a) == 2:
                n = a[0]
                if n != n.to_integral_value() or n < 1:
                    raise ExprError("root index must be a positive integer")
                return self._root(int(n), a[1])
            if val == "exp" and len(a) == 1:
                return a[0].exp()
            if val == "ln" and len(a) == 1:
                if a[0] <= 0:
                    raise ExprError("ln of a non-positive number")
                return a[0].ln()
            if val == "sin" and len(a) == 1:
                return _sincos(a[0], self.prec)[0]
            if val == "cos" and len(a) == 1:
                return _sincos(a[0], self.prec)[1]
            raise ExprError("unknown function %s/%d" % (val, len(a)))
        raise ExprError("unexpected end of expression" if kind is None else "unexpected %r" % val)

    @staticmethod
    def _root(n, x):
        if x == 0:
            return Decimal(0)
        if x < 0:
            if n % 2 == 0:
                raise ExprError("even root of a negative number")
            return -(((-x).ln() / n).exp())
        return (x.ln() / n).exp()


def evaluate(text, digits):
    with localcontext() as ctx:
        ctx.prec = digits + 20
        return +_Parser(text, digits + 20).parse()


def _poly_str(c):
    terms = []
    for i in range(len(c) - 1, -1, -1):
        a = c[i]
        if a == 0:
            continue
        mag = abs(a)
        body = "" if (mag == 1 and i > 0) else str(mag)
        if i >= 1:
            body += ("*" if body else "") + "x" + ("^%d" % i if i > 1 else "")
        terms.append(("-" if a < 0 else "+", body))
    if not terms:
        return "0"
    s = ("-" if terms[0][0] == "-" else "") + terms[0][1]
    for sg, body in terms[1:]:
        s += " %s %s" % (sg, body)
    return s


def find_minpoly(expr, max_degree=8, digits=60, min_degree=1):
    """Return dict(coeffs low->high, degree, poly, residual, digits) or None."""
    if digits < 20:
        raise ValueError("need at least 20 digits for a meaningful relation search")
    if max_degree < 1:
        raise ValueError("max_degree must be >= 1")
    alpha = evaluate(expr, digits)
    alpha_hi = evaluate(expr, 2 * digits)
    scale = 10 ** digits
    with localcontext() as ctx:
        ctx.prec = digits + 20
        pw = [Decimal(1)]
        for _ in range(max_degree):
            pw.append(pw[-1] * alpha)
    for d in range(max(1, min_degree), max_degree + 1):
        rows = []
        for i in range(d + 1):
            row = [1 if j == i else 0 for j in range(d + 1)]
            with localcontext() as ctx:       # default 28-digit context would silently round here
                ctx.prec = digits + 40
                row.append(int((pw[i] * scale).to_integral_value()))
            rows.append(row)
        R, _, _ = lll(rows, Fraction(99, 100), want_transform=False)
        # height a random relation would need: ~ 10^(digits/(d+1)); demand much smaller
        limit = 10 ** max(1, int(0.6 * digits / (d + 1)))
        for v in R:
            c = v[:d + 1]
            if all(x == 0 for x in c):
                continue
            if max(abs(x) for x in c) > limit:
                continue
            g = reduce(gcd, [abs(x) for x in c])
            c = [x // g for x in c]
            while c and c[-1] == 0:
                c.pop()
            if len(c) < 2:
                continue
            if c[-1] < 0:
                c = [-x for x in c]
            with localcontext() as ctx:
                ctx.prec = 2 * digits + 20
                res = Decimal(0)
                for co in reversed(c):          # Horner: no 0**0 pitfalls
                    res = res * alpha_hi + co
            if abs(res) < Decimal(10) ** (-(digits + digits // 2)):
                return {"expr": expr, "coeffs": c, "degree": len(c) - 1, "poly": _poly_str(c),
                        "residual": abs(res), "digits": digits}
    return None
