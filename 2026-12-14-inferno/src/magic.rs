//! Magic-sets rewriting: goal-directed evaluation of a query with bound arguments.
//!
//! For the query adornment (e.g. `path(a, X)` → `bf`) every reachable IDB predicate gets adorned
//! copies `p#bf` and a *magic* predicate `m#p#bf` holding the bindings that callers actually pass
//! down. Each rule is guarded by its magic atom, so bottom-up evaluation only derives facts that
//! are relevant to the query (the goal-directedness of top-down evaluation, the termination and
//! set-at-a-time speed of bottom-up).
use crate::analyze::order_body;
use crate::ast::*;
use std::collections::{HashMap, HashSet};

pub struct Rewritten {
    pub prog: Program,
    pub query: (Atom, Vec<String>),
    pub adorned_preds: usize,
}

fn adorn_of(atom: &Atom, bound: &[bool]) -> String {
    atom.args
        .iter()
        .map(|e| match e {
            Expr::Const(_) => 'b',
            Expr::Var(v) if bound[*v] => 'b',
            _ => 'f',
        })
        .collect()
}

pub fn rewrite(prog: &Program, q: &Atom, names: &[String]) -> Result<Rewritten, String> {
    let idb: HashSet<PredId> = prog.rules.iter().map(|r| r.head.pred).collect();
    if !idb.contains(&q.pred) {
        return Err(format!("{} is not defined by rules; nothing to rewrite", prog.pred_name(q.pred)));
    }
    let qad: String = adorn_of(q, &vec![false; names.len()]);
    if !qad.contains('b') {
        return Err("the query has no bound argument, so magic sets cannot restrict anything".into());
    }
    // reachable rules must be pure Horn (no negation / aggregation)
    let mut reach: HashSet<PredId> = HashSet::new();
    let mut stack = vec![q.pred];
    while let Some(p) = stack.pop() {
        if !reach.insert(p) {
            continue;
        }
        for r in prog.rules.iter().filter(|r| r.head.pred == p) {
            if r.agg.is_some() || r.body.iter().any(|l| matches!(l, Lit::Neg(_))) {
                return Err(format!(
                    "rules reachable from the query use negation or aggregation (in {}); magic sets are restricted to positive programs",
                    prog.pred_name(p)
                ));
            }
            for l in &r.body {
                if let Lit::Pos(a) = l {
                    stack.push(a.pred);
                }
            }
        }
    }

    let mut out = prog.clone();
    out.rules.clear();
    out.queries.clear();
    let facts_for: HashSet<PredId> = prog.facts.iter().map(|(p, _)| *p).collect();

    let mut done: HashMap<(PredId, String), (PredId, PredId)> = HashMap::new(); // -> (adorned, magic)
    let mut work: Vec<(PredId, String)> = Vec::new();
    let mut seen_rules: HashSet<String> = HashSet::new();

    macro_rules! get {
        ($p:expr, $ad:expr) => {{
            let key = ($p, $ad.clone());
            if let Some(v) = done.get(&key) {
                *v
            } else {
                let base = &prog.preds[$p];
                let nb = $ad.chars().filter(|c| *c == 'b').count();
                let a = out.pred(&format!("{}#{}", base.name, $ad), base.arity);
                let m = out.pred(&format!("m#{}#{}", base.name, $ad), nb);
                done.insert(key.clone(), (a, m));
                work.push(key);
                (a, m)
            }
        }};
    }

    let (qa, qm) = get!(q.pred, qad);
    // seed
    let seed: Vec<Val> = q
        .args
        .iter()
        .zip(qad.chars())
        .filter(|(_, c)| *c == 'b')
        .map(|(e, _)| match e {
            Expr::Const(v) => *v,
            _ => unreachable!(),
        })
        .collect();
    out.facts.push((qm, seed));

    let mut i = 0;
    while i < work.len() {
        let (p, ad) = work[i].clone();
        i += 1;
        let (ap, mp) = done[&(p, ad.clone())];
        // bridge for facts stored directly on an IDB predicate
        if facts_for.contains(&p) {
            let n = prog.preds[p].arity;
            let args: Vec<Expr> = (0..n).map(Expr::Var).collect();
            let guard_args: Vec<Expr> = ad.chars().enumerate().filter(|(_, c)| *c == 'b').map(|(k, _)| Expr::Var(k)).collect();
            out.rules.push(Rule {
                head: Atom { pred: ap, args: args.clone() },
                agg: None,
                body: vec![Lit::Pos(Atom { pred: mp, args: guard_args }), Lit::Pos(Atom { pred: p, args })],
                var_names: (0..n).map(|k| format!("A{}", k)).collect(),
                line: 0,
            });
        }
        for r in prog.rules.iter().filter(|r| r.head.pred == p) {
            let nv = r.nvars();
            // head-bound variables and the guard atom
            let mut bound = vec![false; nv];
            let mut guard_args = Vec::new();
            let mut fresh = r.var_names.clone();
            for (k, c) in ad.chars().enumerate() {
                if c != 'b' {
                    continue;
                }
                match &r.head.args[k] {
                    Expr::Var(v) => {
                        bound[*v] = true;
                        guard_args.push(Expr::Var(*v));
                    }
                    Expr::Const(c) => guard_args.push(Expr::Const(*c)),
                    _ => {
                        fresh.push("_".into());
                        guard_args.push(Expr::Var(fresh.len() - 1));
                    }
                }
            }
            let guard = Lit::Pos(Atom { pred: mp, args: guard_args });
            let order = order_body(r, &bound, None).map_err(|(_, m)| m)?;
            let mut prefix: Vec<Lit> = vec![guard.clone()];
            for &li in &order {
                let lit = &r.body[li];
                match lit {
                    Lit::Pos(a) if idb.contains(&a.pred) => {
                        let bad = adorn_of(a, &bound);
                        let (aq, mq) = get!(a.pred, bad);
                        let bargs: Vec<Expr> =
                            a.args.iter().zip(bad.chars()).filter(|(_, c)| *c == 'b').map(|(e, _)| e.clone()).collect();
                        let mrule = Rule {
                            head: Atom { pred: mq, args: bargs },
                            agg: None,
                            body: prefix.clone(),
                            var_names: fresh.clone(),
                            line: r.line,
                        };
                        let key = prog_key(&mrule);
                        if seen_rules.insert(key) {
                            out.rules.push(mrule);
                        }
                        prefix.push(Lit::Pos(Atom { pred: aq, args: a.args.clone() }));
                    }
                    other => prefix.push(other.clone()),
                }
                // update bound set exactly like the planner does
                match lit {
                    Lit::Pos(a) => {
                        for e in &a.args {
                            if let Expr::Var(v) = e {
                                bound[*v] = true;
                            }
                        }
                    }
                    Lit::Cmp(..) => {
                        if let Some((v, _)) = crate::analyze::as_assign(lit, &bound) {
                            bound[v] = true;
                        }
                    }
                    Lit::Neg(_) => {}
                }
            }
            let rule = Rule {
                head: Atom { pred: ap, args: r.head.args.clone() },
                agg: None,
                body: prefix,
                var_names: fresh,
                line: r.line,
            };
            let key = prog_key(&rule);
            if seen_rules.insert(key) {
                out.rules.push(rule);
            }
        }
    }
    let adorned_preds = done.len();
    let nq = Atom { pred: qa, args: q.args.clone() };
    Ok(Rewritten { prog: out, query: (nq, names.to_vec()), adorned_preds })
}

fn prog_key(r: &Rule) -> String {
    format!("{:?}|{:?}", r.head, r.body)
}
