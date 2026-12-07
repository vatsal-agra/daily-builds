"""Command line interface:  python -m minkowski <command> ..."""
import argparse
import json
import random
import sys
import time
from fractions import Fraction

from . import __version__
from .lll import lll, certify
from .linalg import hnf, check_hnf, norm2
from .enum import svp, cvp, bkz, EnumLimit
from . import knapsack as ks
from . import coppersmith as cs
from .numtheory import random_prime
from .minpoly import find_minpoly, ExprError


class CliError(Exception):
    pass


def read_matrix(text):
    """Parse a matrix from JSON ([[1,2],[3,4]]) or whitespace/comma separated rows (';' or newline)."""
    text = text.strip()
    if not text:
        raise CliError("empty matrix")
    try:
        if text.startswith("["):
            M = json.loads(text)
        else:
            M = [[int(x) for x in row.replace(",", " ").split()]
                 for row in text.replace(";", "\n").splitlines() if row.strip()]
    except (ValueError, TypeError) as e:
        raise CliError("could not parse matrix: %s" % e)
    if not M or not all(isinstance(r, list) and r for r in M):
        raise CliError("matrix must have at least one non-empty row")
    if any(len(r) != len(M[0]) for r in M):
        raise CliError("rows have different lengths")
    if not all(isinstance(x, int) and not isinstance(x, bool) for r in M for x in r):
        raise CliError("matrix entries must be integers")
    if len(M) > len(M[0]):
        raise CliError("more rows (%d) than columns (%d): rows cannot be independent" % (len(M), len(M[0])))
    return M


def _matrix_arg(a):
    if a.file:
        try:
            with open(a.file) as fh:
                return read_matrix(fh.read())
        except OSError as e:
            raise CliError("cannot read %s: %s" % (a.file, e))
    if a.matrix:
        return read_matrix(a.matrix)
    raise CliError("give a matrix with --matrix '1 2;3 4' or --file")


def _show(M):
    return "\n".join("  [" + " ".join("%d" % x for x in r) + "]" for r in M)


def cmd_reduce(a):
    B = _matrix_arg(a)
    try:
        delta = Fraction(a.delta)
    except (ValueError, ZeroDivisionError):
        raise CliError("--delta must be a rational number such as 3/4 or 0.99")
    if not Fraction(1, 4) < delta <= 1:
        raise CliError("--delta must be in (1/4, 1]")
    t = time.time()
    try:
        R, U, st = lll(B, delta)
    except ValueError as e:
        raise CliError(str(e))
    if a.bkz:
        if a.bkz < 2:
            raise CliError("--bkz block size must be >= 2")
        R, bst = bkz(R, a.bkz, delta, max_nodes=a.max_nodes)
        U = None
        if bst["nodes_limited"]:
            print("note: enumeration hit --max-nodes in some blocks; result is reduced but not fully BKZ-stable",
                  file=sys.stderr)
    out = {"reduced": R, "swaps": st["swaps"], "seconds": round(time.time() - t, 4)}
    if U is not None:
        bad = certify(B, R, U, delta)
        out["certified"] = not bad
        out["violations"] = bad
        out["transform"] = U
    if a.json:
        print(json.dumps(out))
    else:
        print("reduced basis (%s):" % ("BKZ-%d" % a.bkz if a.bkz else "LLL delta=%s" % delta))
        print(_show(R))
        print("|b1|^2 = %d   swaps=%d   %.3fs" % (norm2(R[0]), st["swaps"], out["seconds"]))
        if U is not None:
            print("certificate: " + ("OK (U*B=R, det U=+-1, size-reduced, Lovasz)" if not bad else "FAILED: %s" % bad))
    return 0 if out.get("certified", True) else 1


def cmd_hnf(a):
    B = _matrix_arg(a)
    H, U = hnf(B)
    bad = check_hnf(B, H, U)
    rank = sum(1 for r in H if any(r))
    print("HNF (rank %d):\n%s" % (rank, _show(H)))
    print("certificate: " + ("OK (U*M=H, det U=+-1, echelon, reduced)" if not bad else "FAILED: %s" % bad))
    return 0 if not bad else 1


def cmd_svp(a):
    B = _matrix_arg(a)
    try:
        v, co, n2 = svp(B, max_nodes=a.max_nodes)
    except ValueError as e:
        raise CliError(str(e))
    except EnumLimit:
        raise CliError("enumeration exceeded --max-nodes=%d; raise it or use a smaller dimension" % a.max_nodes)
    print("shortest vector %s  |v|^2=%d  coefficients=%s" % (v, n2, co))
    return 0


def cmd_cvp(a):
    B = _matrix_arg(a)
    try:
        t = [int(x) for x in a.target.replace(",", " ").split()]
    except ValueError:
        raise CliError("target must be integers")
    if len(t) != len(B[0]):
        raise CliError("target has %d coordinates, lattice lives in %d dimensions" % (len(t), len(B[0])))
    try:
        v, co, d2 = cvp(B, t, max_nodes=a.max_nodes)
    except ValueError as e:
        raise CliError(str(e))
    except EnumLimit:
        raise CliError("enumeration exceeded --max-nodes=%d; raise it or use a smaller dimension" % a.max_nodes)
    print("closest vector %s  |t-v|^2=%d  coefficients=%s" % (v, d2, co))
    return 0


def cmd_knapsack(a):
    if a.numbers:
        try:
            nums = [int(x) for x in a.numbers.replace(",", " ").split()]
            s = int(a.target)
        except (ValueError, TypeError):
            raise CliError("--numbers and --target must be integers")
        if not nums or any(x <= 0 for x in nums):
            raise CliError("numbers must be positive integers")
        print("density = %.3f (lattice attack works reliably below 0.9408)" % ks.density(nums))
        bits = ks.solve_subset_sum(nums, s, a.bkz)
        if bits is None:
            print("no subset found by the lattice attack")
            return 1
        print("subset indices: %s" % [i for i, b in enumerate(bits) if b])
        return 0
    if not 1 <= a.n <= 200:
        raise CliError("-n must be between 1 and 200")
    rng = random.Random(a.seed)
    pub, priv = ks.mh_keygen(a.n, rng)
    msg = [rng.getrandbits(1) for _ in range(a.n)]
    s = ks.mh_encrypt(pub, msg)
    t = time.time()
    got = ks.mh_attack(pub, s, a.bkz)
    print("Merkle-Hellman n=%d density=%.3f  ciphertext=%d" % (a.n, ks.density(pub), s))
    print("plaintext  %s" % "".join(map(str, msg)))
    print("recovered  %s" % ("".join(map(str, got)) if got else "FAILED") + "  (%.2fs, private key never used)" % (time.time() - t))
    return 0 if got and ks.mh_decrypt(priv, s) == got else 1


def cmd_coppersmith(a):
    if a.bits < 64 or a.bits > 2048:
        raise CliError("--bits must be between 64 and 2048")
    rng = random.Random(a.seed)
    p = random_prime(a.bits // 2, rng)
    q = random_prime(a.bits // 2, rng)
    N = p * q
    t = time.time()
    if a.mode == "partial-factor":
        k = a.unknown or (a.bits // 2) * 2 // 5
        bound = N.bit_length() // 4
        if k < 1 or k > bound:
            raise CliError("--unknown must be 1..%d: Coppersmith recovers p only when fewer than N^(1/4) = 2^%d "
                           "values remain (half of p's bits known)" % (bound, bound))
        got = cs.recover_factor_from_high_bits(N, p >> k, k)
        print("N (%d bits) = p*q, top %d bits of p known, %d unknown" % (N.bit_length(), p.bit_length() - k, k))
        print("recovered p: %s" % ("YES, matches" if got == p else "no (%s)" % got))
        print("%.2fs" % (time.time() - t))
        return 0 if got == p else 1
    msg = rng.getrandbits(a.bits - 8)
    k = a.unknown or (a.bits // 9)
    e = a.e
    if not 1 <= e <= cs.MAX_DEGREE:
        raise CliError("-e must be between 1 and %d (lattice dimension grows with e)" % cs.MAX_DEGREE)
    bound = N.bit_length() // e
    if k < 1 or k > bound:
        raise CliError("--unknown must be 1..%d: the unknown part must stay below N^(1/e) = 2^%d" % (bound, bound))
    c = pow(msg, e, N)
    got = cs.recover_stereotyped(N, e, c, msg >> k, k)
    print("RSA e=%d, %d-bit N; message has %d unknown low bits (< N^(1/e)=2^%d)" % (e, N.bit_length(), k, N.bit_length() // e))
    print("recovered message: %s" % ("YES, matches" if got == [msg] else "no (%s)" % got))
    print("%.2fs" % (time.time() - t))
    return 0 if got == [msg] else 1


def cmd_minpoly(a):
    try:
        r = find_minpoly(a.expr, a.max_degree, a.digits)
    except ExprError as e:
        raise CliError("bad expression: %s" % e)
    except ValueError as e:
        raise CliError(str(e))
    if r is None:
        print("no integer polynomial of degree <= %d with small coefficients found at %d digits "
              "(transcendental, or higher degree / more digits needed)" % (a.max_degree, a.digits))
        return 1
    print("minimal polynomial (degree %d): %s = 0" % (r["degree"], r["poly"]))
    print("coefficients (low->high): %s" % r["coeffs"])
    print("verified at 2x precision: |P(alpha)| = %.2e  (numerical evidence, not a proof)" % r["residual"])
    return 0


def cmd_report(a):
    from .report import build_report
    path = build_report(a.out, seed=a.seed)
    print("wrote %s" % path)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="minkowski", description="Exact lattice reduction and cryptanalysis lab.")
    ap.add_argument("--version", action="version", version="minkowski " + __version__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def mat(p):
        p.add_argument("--matrix", "-m", help="rows separated by ';' (or JSON), e.g. '1 2;3 4'")
        p.add_argument("--file", "-f", help="file containing a matrix")

    p = sub.add_parser("reduce", help="LLL (optionally BKZ) reduce a basis, with certificate"); mat(p)
    p.add_argument("--delta", default="3/4"); p.add_argument("--bkz", type=int, default=0)
    p.add_argument("--max-nodes", type=int, default=2000000)
    p.add_argument("--json", action="store_true"); p.set_defaults(fn=cmd_reduce)
    p = sub.add_parser("hnf", help="Hermite normal form"); mat(p); p.set_defaults(fn=cmd_hnf)
    p = sub.add_parser("svp", help="exact shortest vector"); mat(p)
    p.add_argument("--max-nodes", type=int, default=2000000); p.set_defaults(fn=cmd_svp)
    p = sub.add_parser("cvp", help="exact closest vector"); mat(p)
    p.add_argument("--target", "-t", required=True)
    p.add_argument("--max-nodes", type=int, default=2000000); p.set_defaults(fn=cmd_cvp)
    p = sub.add_parser("knapsack", help="break Merkle-Hellman or solve a subset-sum")
    p.add_argument("-n", type=int, default=40); p.add_argument("--seed", type=int, default=1)
    p.add_argument("--numbers"); p.add_argument("--target"); p.add_argument("--bkz", type=int, default=0)
    p.set_defaults(fn=cmd_knapsack)
    p = sub.add_parser("coppersmith", help="small-root attacks on RSA")
    p.add_argument("mode", choices=["stereotyped", "partial-factor"])
    p.add_argument("--bits", type=int, default=512); p.add_argument("--unknown", type=int, default=0)
    p.add_argument("-e", type=int, default=3); p.add_argument("--seed", type=int, default=1)
    p.set_defaults(fn=cmd_coppersmith)
    p = sub.add_parser("minpoly", help="minimal polynomial of an algebraic expression")
    p.add_argument("expr"); p.add_argument("--max-degree", type=int, default=8)
    p.add_argument("--digits", type=int, default=60); p.set_defaults(fn=cmd_minpoly)
    p = sub.add_parser("report", help="write the self-contained HTML report")
    p.add_argument("--out", default="report.html"); p.add_argument("--seed", type=int, default=1)
    p.set_defaults(fn=cmd_report)

    args = ap.parse_args(argv)
    try:
        return args.fn(args)
    except CliError as e:
        print("error: %s" % e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
