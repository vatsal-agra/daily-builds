use inferno::analyze::{analyze, warnings};
use inferno::ast::*;
use inferno::engine::*;
use inferno::fuzz::{self, Rng};
use inferno::{explain, magic, parser};
use std::collections::{BTreeMap, BTreeSet};
use std::process::Command;

fn load(src: &str, opts: Options) -> Result<Database, String> {
    let p = parser::parse(src).map_err(|d| format!("{}", d))?;
    let mut db = Database::new(p, opts).map_err(|d| format!("{}", d))?;
    db.run()?;
    Ok(db)
}
fn run(src: &str) -> Database {
    load(src, Options::default()).unwrap_or_else(|e| panic!("{}\n{}", e, src))
}
fn tuples(db: &Database, name: &str, arity: usize) -> BTreeSet<String> {
    let p = db.prog.find_pred(name, arity).expect("pred");
    db.rels[p].tuples.iter().map(|t| db.prog.fmt_tuple(p, t)).collect()
}
fn q(db: &mut Database, text: &str) -> Vec<String> {
    let (a, n) = db.add_query(text).unwrap();
    fuzz::answers(db, &a, &n)
}
fn err_of(src: &str) -> String {
    load(src, Options::default()).err().expect("expected an error")
}

// ------------------------------------------------------------- feature 1: parser & safety

#[test]
fn parser_accepts_full_syntax() {
    let p = parser::parse(
        "% comment\n p(a, \"b c\", -3). q(X, Y) :- p(X, _, Z), not r(X), Y = Z * 2 + 1 mod 3, Y >= -5, X != \"b c\".\n r(zz). ?- q(A, B). flag. g :- flag.",
    )
    .unwrap();
    assert_eq!(p.facts.len(), 3);
    assert_eq!(p.rules.len(), 2);
    assert_eq!(p.queries.len(), 1);
    assert_eq!(p.preds.len(), 5); // p/3 q/2 r/1 flag/0 g/0
}

#[test]
fn parser_error_positions() {
    let cases = [
        ("p(a)\nq(b).", 2, 1, "expected '.'"),
        ("p(a).\nq(X) :- p(X),, r(X).", 2, 14, "expected"),
        ("p(\"abc).", 1, 3, "unterminated string"),
        ("p(a). $", 1, 7, "unexpected character"),
        ("p(X).", 1, 1, "ground"),
        ("p(1 + 2).", 1, 1, "ground"),
        ("p(f(a)).", 1, 3, "nested terms"),
        ("q(X) :- p(X + 1).", 1, 11, "arithmetic is not allowed"),
        ("p(99999999999999999999).", 1, 3, "too large"),
        ("count(X) :- p(X).", 1, 1, ""),
    ];
    for (src, line, col, frag) in cases {
        match parser::parse(src) {
            Err(d) => {
                assert!(d.msg.contains(frag), "{:?}: {}", src, d.msg);
                if !frag.is_empty() {
                    assert_eq!((d.line, d.col), (line, col), "{:?}: {}", src, d);
                }
            }
            Ok(_) => {
                // `count(X) :- p(X).` is a legal predicate named count
                assert!(src.starts_with("count"), "{:?} should fail", src);
            }
        }
    }
}

#[test]
fn diag_render_has_caret_under_error() {
    let src = "p(a).\nq(X) :- p(X) r(X).";
    let d = parser::parse(src).unwrap_err();
    let r = d.render(src, "t.dl");
    assert!(r.contains("t.dl:2:"), "{}", r);
    let lines: Vec<&str> = r.lines().collect();
    assert!(lines[2].contains("q(X) :- p(X) r(X)."));
    assert_eq!(lines[3].find('^').unwrap(), lines[2].find("r(X)").unwrap());
}

#[test]
fn safety_rejects_unbound_variables() {
    for (src, who) in [
        ("p(X, Y) :- q(X).", "Y"),
        ("p(X) :- q(X), not r(X, Z).", "Z"),
        ("p(X) :- X > 3.", "X"),
        ("p(X) :- not q(X).", "X"),
        ("p(X) :- X = Y + 1, Y = X - 1.", "X"),
        ("p(X) :- q(X), Z < 3.", "Z"),
        ("p(S) :- q(X), S = X + T.", "T"),
        ("p(X, count(Y)) :- q(X).", "Y"),
    ] {
        let e = err_of(&format!("q(1). {}", src));
        assert!(e.contains("unsafe") || e.contains("not bound"), "{}: {}", src, e);
        assert!(e.contains(who), "{}: {}", src, e);
    }
}

#[test]
fn safety_accepts_assignment_chains_and_any_literal_order() {
    let db = run("q(1). q(2). p(X, Z) :- Z = Y * 10, Y = X + 1, q(X), X < 2. a :- 1 < 2. b :- not c.");
    assert_eq!(tuples(&db, "p", 2), BTreeSet::from(["p(1, 20)".to_string()]));
    assert_eq!(tuples(&db, "a", 0).len(), 1);
    assert_eq!(tuples(&db, "b", 0).len(), 1);
}

#[test]
fn singleton_lint() {
    let p = parser::parse("q(1,2). p(X) :- q(X, Y). r(X) :- q(X, _). s(X) :- q(X, _Why).").unwrap();
    let w = warnings(&p);
    assert_eq!(w.len(), 1, "{:?}", w);
    assert!(w[0].contains("Y appears only once"));
}

// ------------------------------------------------------------- feature 3: stratification

#[test]
fn stratification_orders_and_rejects() {
    let p = parser::parse("e(1). a(X) :- e(X). b(X) :- e(X), not a(X). c(X) :- e(X), not b(X).").unwrap();
    let an = analyze(&p).unwrap();
    let pos = |n: &str| an.scc_of[p.find_pred(n, 1).unwrap()];
    assert!(pos("a") < pos("b") && pos("b") < pos("c"));

    let e = err_of("move(a,b). win(X) :- move(X,Y), not win(Y).");
    assert!(e.contains("not stratifiable") && e.contains("win/1"), "{}", e);
    let e = err_of("e(1). p(X) :- e(X), not q(X). q(X) :- e(X), not r(X). r(X) :- p(X).");
    assert!(e.contains("not stratifiable"), "{}", e);
    assert!(e.contains("p/1") && e.contains("q/1") && e.contains("r/1"), "{}", e);
    let e = err_of("e(1). t(X, count(Y)) :- e(X), t(Y, _).");
    assert!(e.contains("not stratifiable"), "{}", e);
    // negation through a lower stratum that itself is recursive is fine
    run("e(1,2). e(2,3). r(X,Y) :- e(X,Y). r(X,Z) :- r(X,Y), e(Y,Z). n(1). n(2). n(3). u(X,Y) :- n(X), n(Y), not r(X,Y).");
}

// ------------------------------------------------------------- feature 2: engine

fn random_graph(seed: u64, n: usize, m: usize) -> Vec<(usize, usize)> {
    let mut r = Rng(seed);
    (0..m).map(|_| (r.below(n), r.below(n))).collect()
}
fn closure(n: usize, edges: &[(usize, usize)]) -> BTreeSet<(usize, usize)> {
    let mut reach = vec![vec![false; n]; n];
    for &(a, b) in edges {
        reach[a][b] = true;
    }
    for k in 0..n {
        for i in 0..n {
            for j in 0..n {
                if reach[i][k] && reach[k][j] {
                    reach[i][j] = true;
                }
            }
        }
    }
    let mut s = BTreeSet::new();
    for i in 0..n {
        for j in 0..n {
            if reach[i][j] {
                s.insert((i, j));
            }
        }
    }
    s
}
fn graph_src(edges: &[(usize, usize)], rules: &str) -> String {
    let mut s: String = edges.iter().map(|(a, b)| format!("e({},{}).\n", a, b)).collect();
    s.push_str(rules);
    s
}
fn pairs(db: &Database, name: &str) -> BTreeSet<(usize, usize)> {
    let p = db.prog.find_pred(name, 2).unwrap();
    db.rels[p]
        .tuples
        .iter()
        .map(|t| match (t[0], t[1]) {
            (Val::Int(a), Val::Int(b)) => (a as usize, b as usize),
            _ => panic!(),
        })
        .collect()
}

#[test]
fn closure_matches_floyd_warshall_all_strategies() {
    let variants = [
        "t(X,Y) :- e(X,Y). t(X,Z) :- t(X,Y), e(Y,Z).",
        "t(X,Y) :- e(X,Y). t(X,Z) :- e(X,Y), t(Y,Z).",
        "t(X,Y) :- e(X,Y). t(X,Z) :- t(X,Y), t(Y,Z).", // non-linear: two delta variants
    ];
    for seed in 0..25u64 {
        let n = 4 + (seed as usize % 12);
        let edges = random_graph(seed, n, n * 2);
        let want = closure(n, &edges);
        for v in variants {
            let src = graph_src(&edges, v);
            for mode in [Mode::SemiNaive, Mode::Naive] {
                let db = load(&src, Options { mode, ..Options::default() }).unwrap();
                assert_eq!(pairs(&db, "t"), want, "seed {} {:?} {}", seed, mode, v);
            }
        }
    }
}

#[test]
fn chain_closure_has_exact_size() {
    let n = 60;
    let edges: Vec<(usize, usize)> = (0..n).map(|i| (i, i + 1)).collect();
    let db = run(&graph_src(&edges, "t(X,Y) :- e(X,Y). t(X,Z) :- t(X,Y), e(Y,Z)."));
    assert_eq!(pairs(&db, "t").len(), n * (n + 1) / 2);
    // semi-naive never derives a tuple twice on a chain: firings == derived
    assert_eq!(db.stats.firings, db.stats.derived);
}

#[test]
fn semi_naive_does_less_work_than_naive() {
    let edges: Vec<(usize, usize)> = (0..50).map(|i| (i, i + 1)).collect();
    let src = graph_src(&edges, "t(X,Y) :- e(X,Y). t(X,Z) :- t(X,Y), e(Y,Z).");
    let semi = run(&src);
    let naive = load(&src, Options { mode: Mode::Naive, ..Options::default() }).unwrap();
    assert_eq!(semi.stats.derived, naive.stats.derived);
    assert!(naive.stats.firings > semi.stats.firings * 10, "{} vs {}", naive.stats.firings, semi.stats.firings);
}

#[test]
fn arithmetic_comparison_and_ordering_semantics() {
    let mut db = run(
        "n(0). n(X) :- n(Y), X = Y + 1, X <= 12.\n\
         sq(X, S) :- n(X), S = X * X.\n\
         m(X, D, R) :- n(X), X >= 7, D = X / 3, R = X mod 3.\n\
         neg(X, Y) :- n(X), X < 3, Y = 0 - X * 2 + (-1).\n\
         ord(a, b). cmpsym(X) :- ord(X, Y), X < Y. cmpmix(1) :- 1 < a. big(2) :- 3 > 2, a != 1, a = a.",
    );
    assert_eq!(tuples(&db, "n", 1).len(), 13);
    assert!(tuples(&db, "sq", 2).contains("sq(12, 144)"));
    assert!(tuples(&db, "m", 3).contains("m(11, 3, 2)"));
    assert!(tuples(&db, "neg", 2).contains("neg(2, -5)"));
    assert_eq!(tuples(&db, "cmpsym", 1).len(), 1);
    assert_eq!(tuples(&db, "cmpmix", 1).len(), 1); // every integer sorts before every symbol
    assert_eq!(tuples(&db, "big", 1).len(), 1);
    assert_eq!(q(&mut db, "sq(X, 49)"), vec!["7"]);
}

#[test]
fn rem_euclid_for_negative_modulus_operands() {
    let db = run("v(-7). r(X) :- v(Y), X = Y mod 3. d(X) :- v(Y), X = Y / 2.");
    assert!(tuples(&db, "r", 1).contains("r(2)"));
    assert!(tuples(&db, "d", 1).contains("d(-3)")); // truncating division
}

#[test]
fn repeated_variable_and_constant_patterns() {
    let db = run(
        "e(1,1). e(1,2). e(2,2). e(2,3).\n\
         loop(X) :- e(X, X).\n\
         from1(Y) :- e(1, Y).\n\
         tri(X) :- e(X, Y), e(Y, Y), e(X, X).",
    );
    assert_eq!(tuples(&db, "loop", 1), BTreeSet::from(["loop(1)".into(), "loop(2)".into()]));
    assert_eq!(tuples(&db, "from1", 1).len(), 2);
    assert_eq!(tuples(&db, "tri", 1), BTreeSet::from(["tri(1)".into(), "tri(2)".into()]));
}

#[test]
fn facts_and_rules_may_share_a_predicate() {
    let db = run("p(1). p(2). q(5). p(X) :- q(X). r(X) :- p(X).");
    assert_eq!(tuples(&db, "r", 1).len(), 3);
}

#[test]
fn symbols_and_strings_unify() {
    let db = run("p(\"abc\"). q(X) :- p(X), X = abc. s(\"hello world\"). t(X) :- s(X).");
    assert_eq!(tuples(&db, "q", 1).len(), 1);
    assert!(tuples(&db, "t", 1).contains("t(\"hello world\")"));
}

#[test]
fn runaway_recursion_hits_limit_and_overflow_is_reported() {
    let e = load("n(0). n(X) :- n(Y), X = Y + 1.", Options { max_tuples: 5000, ..Options::default() }).err().unwrap();
    assert!(e.contains("derivation limit"), "{}", e);
    let e = err_of("p(9223372036854775807). q(X) :- p(Y), X = Y + 1.");
    assert!(e.contains("overflow") && e.contains("rule 0"), "{}", e);
    let e = err_of("p(0). q(X) :- p(Y), X = 5 / Y.");
    assert!(e.contains("division by zero") && e.contains("line 1"), "{}", e);
    let e = err_of("p(a). q(X) :- p(Y), X = Y + 1.");
    assert!(e.contains("type error"), "{}", e);
}

// ------------------------------------------------------------- negation

#[test]
fn negation_computes_complement_of_closure() {
    for seed in 0..15u64 {
        let n = 5 + seed as usize % 6;
        let edges = random_graph(100 + seed, n, n + 3);
        let mut src = graph_src(&edges, "t(X,Y) :- e(X,Y). t(X,Z) :- t(X,Y), e(Y,Z). u(X,Y) :- v(X), v(Y), not t(X,Y).");
        for i in 0..n {
            src.push_str(&format!("v({}).\n", i));
        }
        let db = run(&src);
        let c = closure(n, &edges);
        let want: BTreeSet<(usize, usize)> =
            (0..n).flat_map(|i| (0..n).map(move |j| (i, j))).filter(|p| !c.contains(p)).collect();
        assert_eq!(pairs(&db, "u"), want, "seed {}", seed);
    }
}

#[test]
fn negation_with_constants_and_zero_arity() {
    let db = run("a(1). b(X) :- a(X), not a(2). c(X) :- a(X), not a(1). d :- not a(7). e :- not d.");
    assert_eq!(tuples(&db, "b", 1).len(), 1);
    assert_eq!(tuples(&db, "c", 1).len(), 0);
    assert_eq!(tuples(&db, "d", 0).len(), 1);
    assert_eq!(tuples(&db, "e", 0).len(), 0);
}

// ------------------------------------------------------------- feature: aggregates

#[test]
fn aggregates_match_a_rust_oracle() {
    for seed in 0..12u64 {
        let mut r = Rng(seed + 7);
        let mut src = String::new();
        let mut rows: BTreeSet<(usize, usize, i64)> = BTreeSet::new();
        for _ in 0..40 {
            rows.insert((r.below(5), r.below(30), r.below(100) as i64 - 20));
        }
        for (g, id, v) in &rows {
            src.push_str(&format!("s(g{}, {}, {}).\n", g, id, v));
        }
        src.push_str("cnt(G, count(I)) :- s(G, I, _). sm(G, sum(V)) :- s(G, _, V). lo(G, min(V)) :- s(G, _, V). hi(G, max(V)) :- s(G, _, V).");
        let db = run(&src);
        let mut want: BTreeMap<usize, (i64, i64, i64, i64)> = BTreeMap::new();
        for (g, _, v) in &rows {
            let e = want.entry(*g).or_insert((0, 0, i64::MAX, i64::MIN));
            e.0 += 1;
            e.1 += v;
            e.2 = e.2.min(*v);
            e.3 = e.3.max(*v);
        }
        let exp = |f: &dyn Fn(&(i64, i64, i64, i64)) -> i64, name: &str| -> BTreeSet<String> {
            want.iter().map(|(g, t)| format!("{}(g{}, {})", name, g, f(t))).collect()
        };
        assert_eq!(tuples(&db, "cnt", 2), exp(&|t| t.0, "cnt"), "seed {}", seed);
        assert_eq!(tuples(&db, "sm", 2), exp(&|t| t.1, "sm"), "seed {}", seed);
        assert_eq!(tuples(&db, "lo", 2), exp(&|t| t.2, "lo"), "seed {}", seed);
        assert_eq!(tuples(&db, "hi", 2), exp(&|t| t.3, "hi"), "seed {}", seed);
    }
}

#[test]
fn aggregate_semantics_edge_cases() {
    // distinct bindings, wildcard rows counted separately; sum over duplicates in different columns
    let db = run("s(a, 1, 5). s(a, 2, 5). s(b, 3, 7). t(x, 1). t(x, 1). tot(G, sum(V)) :- s(G, _, V). n(G, count(V)) :- s(G, _, V).");
    assert!(tuples(&db, "tot", 2).contains("tot(a, 10)"));
    assert!(tuples(&db, "n", 2).contains("n(a, 2)"));
    // empty body => no group => no tuple
    let db = run("s(1). c(count(X)) :- s(X), X > 5. d(max(X)) :- s(X), X > 5.");
    assert!(tuples(&db, "c", 1).is_empty() && tuples(&db, "d", 1).is_empty());
    // min/max over symbols use text order
    let db = run("w(pear). w(apple). w(zebra). lo(min(X)) :- w(X). hi(max(X)) :- w(X).");
    assert!(tuples(&db, "lo", 1).contains("lo(apple)") && tuples(&db, "hi", 1).contains("hi(zebra)"));
    // aggregate feeds later strata (and negation)
    let db = run("s(a,1). s(a,2). s(b,1). c(G, count(X)) :- s(G, X). big(G) :- c(G, N), N >= 2. small(G) :- c(G, _), not big(G).");
    assert_eq!(tuples(&db, "big", 1).len(), 1);
    assert!(tuples(&db, "small", 1).contains("small(b)"));
    // sum over symbols is an error; sum overflow detected
    assert!(err_of("w(a). t(sum(X)) :- w(X).").contains("sum()"));
    assert!(err_of("w(9223372036854775807). w(1). t(sum(X)) :- w(X).").contains("overflow"));
}

// ------------------------------------------------------------- feature 4: provenance

fn validate_provenance(db: &Database) {
    for (p, rel) in db.rels.iter().enumerate() {
        for id in 0..rel.len() {
            match &rel.origin[id] {
                Origin::Fact => assert_eq!(rel.round[id], 0),
                Origin::Untracked => panic!("provenance expected"),
                Origin::Agg { rule, .. } => assert_eq!(db.prog.rules[*rule as usize].head.pred, p),
                Origin::Rule { rule, env } => {
                    let r = &db.prog.rules[*rule as usize];
                    assert_eq!(r.head.pred, p);
                    let head: Vec<Val> = r.head.args.iter().map(|e| eval_expr(e, env).unwrap()).collect();
                    assert_eq!(&head[..], &rel.tuples[id][..], "head does not match env");
                    for lit in &r.body {
                        match lit {
                            Lit::Pos(a) => {
                                let t: Vec<Val> = a.args.iter().map(|e| eval_expr(e, env).unwrap()).collect();
                                let pid = db.rels[a.pred].find(&t).expect("premise missing");
                                assert!(db.rels[a.pred].round[pid as usize] < rel.round[id], "premise not earlier");
                            }
                            Lit::Neg(a) => {
                                let t: Vec<Val> = a.args.iter().map(|e| eval_expr(e, env).unwrap()).collect();
                                assert!(!db.rels[a.pred].contains(&t), "negated fact present");
                            }
                            Lit::Cmp(op, l, rr) => {
                                let (x, y) = (eval_expr(l, env).unwrap(), eval_expr(rr, env).unwrap());
                                assert!(cmp_holds(&db.prog.syms, *op, x, y));
                            }
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn every_derived_fact_has_a_valid_acyclic_proof_on_random_programs() {
    for seed in 0..300u64 {
        let src = fuzz::gen_program(seed, seed % 3 != 0);
        validate_provenance(&run(&src));
    }
}

#[test]
fn explain_renders_proof_trees() {
    let mut db = run(
        "parent(a,b). parent(b,c). parent(c,d). anc(X,Y) :- parent(X,Y). anc(X,Z) :- parent(X,Y), anc(Y,Z). \
         ok(X) :- anc(a, X), not parent(a, X), X != c.",
    );
    let before = db.prog.queries.len();
    parser::parse_into(&mut db.prog, "?- anc(a, d). ?- ok(d). ?- anc(d, a). ?- anc(a, X).").unwrap();
    let get = |db: &Database, i: usize| {
        let (a, n) = db.prog.queries[before + i].clone();
        explain::explain_query(db, &a, &n, 10)
    };
    let t = get(&db, 0).unwrap();
    assert!(t.starts_with("anc(a, d)"));
    for s in ["parent(a, b)   [fact]", "parent(c, d)   [fact]", "anc(c, d)", "round 1", "rule 1"] {
        assert!(t.contains(s), "missing {:?} in\n{}", s, t);
    }
    let t = get(&db, 1).unwrap();
    assert!(t.contains("not parent(a, d)") && t.contains("d != c") || t.contains("X != c"), "{}", t);
    assert!(t.contains("[holds: d != c]"), "{}", t);
    assert!(get(&db, 2).unwrap_err().contains("not derivable"));
    let all = get(&db, 3).unwrap();
    assert_eq!(all.matches("[rule").filter(|_| true).count() >= 3, true);
    // provenance off => clear error
    let mut db = load("p(1). q(X) :- p(X).", Options { provenance: false, ..Options::default() }).unwrap();
    parser::parse_into(&mut db.prog, "?- q(1).").unwrap();
    let (a, n) = db.prog.queries[0].clone();
    assert!(explain::explain_query(&db, &a, &n, 1).unwrap_err().contains("no-prov"));
}

#[test]
fn explain_reuses_shared_subproofs() {
    // diamond: d is reachable from a through b and c; the shared sub-proof is printed once
    let mut db = run("e(a,b). e(a,c). e(b,d). e(c,d). e(d,z). r(X,Y) :- e(X,Y). r(X,Z) :- e(X,Y), r(Y,Z). two(X) :- r(a, X), r(d, X).");
    parser::parse_into(&mut db.prog, "?- two(z).").unwrap();
    let (a, n) = db.prog.queries[0].clone();
    let t = explain::explain_query(&db, &a, &n, 1).unwrap();
    assert!(t.contains("shown above") || t.matches("r(d, z)").count() <= 2, "{}", t);
}

// ------------------------------------------------------------- feature: whynot

#[test]
fn whynot_reports_blocking_literals() {
    let mut db = run(
        "parent(a,b). parent(b,c). deny(c). anc(X,Y) :- parent(X,Y). anc(X,Z) :- parent(X,Y), anc(Y,Z). \
         ok(X) :- anc(a, X), not deny(X). same(X) :- parent(X, Y), X != Y, Y = b.",
    );
    let before = db.prog.queries.len();
    parser::parse_into(
        &mut db.prog,
        "?- anc(c, a). ?- ok(c). ?- anc(a, c). ?- parent(z, z). ?- same(b). ?- ok(q). ?- anc(a, X).",
    )
    .unwrap();
    let w = |db: &Database, i: usize| {
        let (a, n) = db.prog.queries[before + i].clone();
        explain::whynot(db, &a, &n)
    };
    let t = w(&db, 0).unwrap();
    assert!(t.contains("no fact matches parent(c, a)") && t.contains("blocked at step"), "{}", t);
    let t = w(&db, 1).unwrap();
    assert!(t.contains("not deny(c)") && t.contains("IS derivable"), "{}", t);
    assert!(w(&db, 2).unwrap_err().contains("IS derivable"));
    let t = w(&db, 3).unwrap();
    assert!(t.contains("base relation"), "{}", t);
    let t = w(&db, 4).unwrap();
    assert!(t.contains("X != Y is false here (b != b)"), "{}", t);
    let t = w(&db, 5).unwrap();
    assert!(t.contains("anc(a, q)"), "{}", t);
    assert!(w(&db, 6).unwrap_err().contains("ground"));
}

#[test]
fn whynot_never_contradicts_evaluation() {
    // for every ground fact in a small universe: derivable <=> whynot says "IS derivable";
    // otherwise whynot must produce a per-rule explanation without the internal-disagreement marker
    let mut checked = 0;
    for seed in 0..60u64 {
        let src = fuzz::gen_program(seed + 5000, seed % 3 != 0);
        let db = run(&src);
        for p in 0..db.prog.preds.len() {
            let name = &db.prog.preds[p].name;
            if !name.starts_with('p') {
                continue;
            }
            let ar = db.prog.preds[p].arity;
            let universe: Vec<Vec<i64>> = if ar == 1 {
                (0..6).map(|a| vec![a]).collect()
            } else {
                (0..6).flat_map(|a| (0..6).map(move |b| vec![a, b])).collect()
            };
            for t in universe.iter().step_by(3) {
                let atom = Atom { pred: p, args: t.iter().map(|x| Expr::Const(Val::Int(*x))).collect() };
                let derivable = db.rels[p].contains(&t.iter().map(|x| Val::Int(*x)).collect::<Vec<_>>());
                let r = explain::whynot(&db, &atom, &[]);
                match (derivable, r) {
                    (true, Err(e)) => assert!(e.contains("IS derivable")),
                    (false, Ok(txt)) => {
                        assert!(!txt.contains("internal"), "seed {}: {}", seed, txt);
                        assert!(txt.contains("not derivable"));
                    }
                    (d, r) => panic!("seed {} derivable={} but whynot={:?}", seed, d, r),
                }
                checked += 1;
            }
        }
    }
    assert!(checked > 500, "{}", checked);
}

// ------------------------------------------------------------- feature: magic sets

#[test]
fn magic_sets_agree_with_bottom_up_on_random_programs() {
    let mut st = fuzz::FuzzStats::default();
    for seed in 1..=600u64 {
        fuzz::check_case(seed, &mut st).unwrap_or_else(|e| panic!("{}", e));
    }
    assert_eq!(st.cases, 600);
    assert!(st.magic_checked > 800, "{:?}", st);
}

#[test]
fn magic_sets_restrict_work_dramatically() {
    let mut src = String::new();
    let nodes = 511;
    for i in 2..=nodes {
        src.push_str(&format!("par({},{}).\n", i, i / 2));
    }
    for i in 1..=nodes {
        src.push_str(&format!("node({}).\n", i));
    }
    src.push_str("sg(X,X) :- node(X). sg(X,Y) :- par(X,A), sg(A,B), par(Y,B).\n?- sg(300, X).");
    let full = run(&src);
    let (a, n) = full.prog.queries[0].clone();
    let rw = magic::rewrite(&full.prog, &a, &n).unwrap();
    let mut m = Database::new(rw.prog, Options::default()).unwrap();
    m.run().unwrap();
    assert_eq!(fuzz::answers(&full, &a, &n), fuzz::answers(&m, &rw.query.0, &rw.query.1));
    assert!(m.stats.derived * 20 < full.stats.derived, "magic {} vs full {}", m.stats.derived, full.stats.derived);
}

#[test]
fn magic_sets_refuse_what_they_cannot_do() {
    let db = run("e(1,2). t(X,Y) :- e(X,Y). u(X) :- e(X,_), not t(X,X). c(count(X)) :- e(X,_). ?- t(X,Y). ?- u(1). ?- e(1,X). ?- c(X).");
    let get = |i: usize| db.prog.queries[i].clone();
    for (i, frag) in [(0, "no bound"), (1, "negation"), (2, "not defined by rules"), (3, "no bound")] {
        let (a, n) = get(i);
        let e = magic::rewrite(&db.prog, &a, &n).err().unwrap();
        assert!(e.contains(frag), "{}: {}", i, e);
    }
}

#[test]
fn magic_with_facts_on_idb_predicate_and_arithmetic() {
    let src = "dist(0, 0). dist(Y, N) :- dist(X, M), step(X, Y), N = M + 1, N < 8. step(0,1). step(1,2). step(2,3). step(5,6). ?- dist(3, N).";
    let full = run(src);
    let (a, n) = full.prog.queries[0].clone();
    let rw = magic::rewrite(&full.prog, &a, &n).unwrap();
    let mut m = Database::new(rw.prog, Options::default()).unwrap();
    m.run().unwrap();
    assert_eq!(fuzz::answers(&full, &a, &n), vec!["3"]);
    assert_eq!(fuzz::answers(&m, &rw.query.0, &rw.query.1), vec!["3"]);
}

// ------------------------------------------------------------- planner & queries

#[test]
fn planner_uses_indexes_and_puts_filters_early() {
    let p = parser::parse("e(1,2). r(X,Z) :- e(X,Y), e(Y,Z), X != Z, Z > 0.").unwrap();
    let plan = build_plan(&p, 0, None, &vec![false; p.rules[0].nvars()]).unwrap();
    let d = plan.describe(&p);
    assert!(d[0].starts_with("scan ") && d[0].contains("full scan"), "{:?}", d);
    assert!(d.iter().any(|l| l.contains("index on col 0")), "{:?}", d);
    let pos_filter = d.iter().position(|l| l.starts_with("filter X != Z")).unwrap();
    let pos_second_scan = d.iter().rposition(|l| l.starts_with("scan")).unwrap();
    assert!(pos_filter > pos_second_scan, "filter must wait for Z: {:?}", d);
    let dp = build_plan(&p, 0, Some(1), &vec![false; 3]).unwrap();
    assert!(dp.describe(&p)[0].starts_with("scan Δ"), "{:?}", dp.describe(&p));
}

#[test]
fn queries_dedupe_wildcards_and_handle_repeats() {
    let mut db = run("p(a,1). p(a,2). p(b,2). p(c,c). e(1,1). e(1,2).");
    assert_eq!(q(&mut db, "p(X, _)"), vec!["a", "b", "c"]);
    assert_eq!(q(&mut db, "p(X, X)"), vec!["c"]);
    assert_eq!(q(&mut db, "p(a, 2)"), vec![""]); // ground and true => one empty row
    assert!(q(&mut db, "p(a, 3)").is_empty());
    assert_eq!(q(&mut db, "e(X, X)"), vec!["1"]);
    assert_eq!(q(&mut db, "p(X, Y)").len(), 4);
}

#[test]
fn undefined_predicate_warning_suggests_arity() {
    let mut db = run("edge(a,b).");
    db.add_query("edge(a)").unwrap();
    db.add_query("egde(a, X)").unwrap();
    let w = db.undefined_in_queries();
    assert_eq!(w.len(), 2, "{:?}", w);
    assert!(w[0].contains("edge/1") && w[0].contains("did you mean edge/2"), "{:?}", w);
}

#[test]
fn deep_nesting_is_an_error_not_a_crash() {
    let deep = format!("p(X) :- q(X), X = {}1{}.", "(".repeat(100_000), ")".repeat(100_000));
    let d = parser::parse(&deep).unwrap_err();
    assert!(d.msg.contains("too deeply"));
    let r = d.render(&deep, "x");
    assert!(r.len() < 400, "diagnostic must window long lines ({} bytes)", r.len());
    let minus = format!("p(X) :- q(X), X = {}1.", "-".repeat(100_000));
    assert!(parser::parse(&minus).is_err());
}

// ------------------------------------------------------------- the binary

fn bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_inferno"))
}
fn ex(name: &str) -> String {
    format!("{}/examples/{}", env!("CARGO_MANIFEST_DIR"), name)
}
fn out(c: &mut Command) -> (String, String, i32) {
    let o = c.output().unwrap();
    (
        String::from_utf8_lossy(&o.stdout).into(),
        String::from_utf8_lossy(&o.stderr).into(),
        o.status.code().unwrap_or(-1),
    )
}

#[test]
fn cli_examples_produce_expected_answers() {
    let (o, e, c) = out(bin().args(["run", &ex("family.dl")]));
    assert_eq!(c, 0, "{}", e);
    assert!(o.contains("?- ancestor(alice, X)  →  7 answers") && o.contains("?- sibling(bob, carol)  →  true"), "{}", o);
    assert!(o.contains("X = frank") && o.contains("?- cousin(dave, X)  →  2 answers"));

    let (o, _, _) = out(bin().args(["run", &ex("sales.dl")]));
    for s in ["R = north, T = 115", "R = south, T = 145", "T = 282", "N = 3", "M = 50"] {
        assert!(o.contains(s), "{}\n{}", s, o);
    }
    let (o, _, _) = out(bin().args(["run", &ex("network.dl")]));
    assert!(o.contains("N = 3") && o.contains("H = island1") && o.contains("?- far(H)  →  2 answers"), "{}", o);
    let (o, _, _) = out(bin().args(["run", &ex("pointsto.dl")]));
    assert!(o.contains("?- pt(s, O)  →  2 answers") && o.contains("O = b") && o.contains("O = c"), "{}", o);
    let (o, _, _) = out(bin().args(["run", &ex("policy.dl")]));
    assert!(o.contains("allowed(alice, prod, deploy)  →  true") && o.contains("allowed(dave, repo, write)  →  false"), "{}", o);
}

#[test]
fn cli_examples_naive_equals_seminaive() {
    for f in ["family", "network", "policy", "sales", "pointsto", "samegen"] {
        let (a, _, _) = out(bin().args(["run", &ex(&format!("{}.dl", f)), "--all"]));
        let (b, _, _) = out(bin().args(["run", &ex(&format!("{}.dl", f)), "--all", "--naive"]));
        assert_eq!(a, b, "{}", f);
        assert!(a.len() > 100);
    }
}

#[test]
fn cli_errors_have_exit_codes_and_carets() {
    let (_, e, c) = out(bin().args(["run", &ex("bad_unsafe.dl")]));
    assert_eq!(c, 1);
    assert!(e.contains("unsafe variable Y") && e.contains("bad_unsafe.dl:1:1") && e.contains('^'), "{}", e);
    let (_, e, c) = out(bin().args(["run", &ex("bad_negcycle.dl")]));
    assert_eq!(c, 1);
    assert!(e.contains("not stratifiable") && e.contains("win/1"), "{}", e);
    let (_, e, c) = out(bin().args(["run", "/nonexistent/x.dl"]));
    assert_eq!(c, 1);
    assert!(e.contains("cannot read"));
    let (_, _, c) = out(bin().args(["frobnicate"]));
    assert_eq!(c, 2);
    let (_, e, c) = out(bin().args(["run", &ex("family.dl"), "--max-tuples"]));
    assert_eq!(c, 2);
    assert!(e.contains("--max-tuples"));
}

#[test]
fn cli_query_explain_whynot_magic_plan_check() {
    let (o, _, c) = out(bin().args(["query", &ex("family.dl"), "ancestor(X, hugo)"]));
    assert_eq!(c, 0);
    assert!(o.contains("3 answers") && o.contains("X = alice"), "{}", o);
    let (o, _, _) = out(bin().args(["explain", &ex("policy.dl"), "allowed(alice, prod, deploy)"]));
    assert!(o.contains("[fact]") && o.contains("not deny(alice, prod, deploy)"), "{}", o);
    let (_, e, c) = out(bin().args(["explain", &ex("policy.dl"), "allowed(bob, prod, deploy)"]));
    assert_eq!(c, 1);
    assert!(e.contains("not derivable"));
    let (o, _, _) = out(bin().args(["whynot", &ex("policy.dl"), "allowed(dave, repo, write)"]));
    assert!(o.contains("IS derivable") && o.contains("not deny"), "{}", o);
    let (o, _, c) = out(bin().args(["magic", &ex("samegen.dl"), "sg(l, X)", "--show"]));
    assert_eq!(c, 0);
    assert!(o.contains("m#sg#bf(l).") && o.contains("verified: magic answers are identical"), "{}", o);
    let (o, _, _) = out(bin().args(["plan", &ex("family.dl")]));
    assert!(o.contains("(recursive)") && o.contains("scan Δ") == false && o.contains("index on col 0"), "{}", o);
    let (o, _, c) = out(bin().args(["check", &ex("network.dl")]));
    assert_eq!(c, 0);
    assert!(o.contains("ok: 9 predicates"), "{}", o);
    let (o, _, _) = out(bin().args(["run", &ex("family.dl"), "--stats"]));
    assert!(o.contains("stats: ") && o.contains("rule firings"));
}

#[test]
fn cli_bench_and_fuzz_run() {
    let (o, e, c) = out(bin().args(["fuzz", "--cases", "60", "--seed", "9000"]));
    assert_eq!(c, 0, "{}{}", o, e);
    assert!(o.starts_with("fuzz ok: 60 programs"), "{}", o);
    let (o, e, c) = out(bin().args(["bench", "--size", "90"]));
    assert_eq!(c, 0, "{}", e);
    assert!(o.contains("semi-naive") && o.contains("magic sg(700,X)"), "{}", o);
}

#[test]
fn cli_repl_session() {
    use std::io::Write;
    use std::process::Stdio;
    let mut ch = bin().arg("repl").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let script = "edge(a,b). edge(b,c).\npath(X,Y) :- edge(X,Y).\npath(X,Z) :-\n  edge(X,Y), path(Y,Z).\n?- path(a, X).\n\
                  path(X) :- .\nbad(.\n:explain path(a,c)\n:whynot path(c,a)\n:magic path(a, X)\n:rules\n:facts edge\n:bogus\n:quit\n";
    ch.stdin.as_mut().unwrap().write_all(script.as_bytes()).unwrap();
    let o = ch.wait_with_output().unwrap();
    let s = String::from_utf8_lossy(&o.stdout);
    assert!(s.contains("X = b") && s.contains("X = c"), "{}", s);
    assert!(s.contains("<input>:1:") && s.contains("expected"), "{}", s); // bad clauses report against the clause itself
    assert!(s.contains("[fact]") && s.contains("is not derivable") && s.contains("magic derived"), "{}", s);
    assert!(s.contains("path(X, Z) :- edge(X, Y), path(Y, Z).") && s.contains("edge/2 (2)"), "{}", s);
    assert!(s.contains("unknown command :bogus"), "{}", s);
}
