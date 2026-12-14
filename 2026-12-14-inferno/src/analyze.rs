//! Static analysis: range restriction / literal scheduling, dependency graph, stratification.
use crate::ast::*;
use std::collections::{HashMap, VecDeque};

fn expr_vars(e: &Expr) -> Vec<usize> {
    let mut v = Vec::new();
    e.vars(&mut v);
    v
}

pub fn lit_vars(l: &Lit) -> Vec<usize> {
    let mut v = Vec::new();
    match l {
        Lit::Pos(a) | Lit::Neg(a) => a.args.iter().for_each(|e| e.vars(&mut v)),
        Lit::Cmp(_, a, b) => {
            a.vars(&mut v);
            b.vars(&mut v)
        }
    }
    v
}

/// If `lit` is an equality that can bind a fresh variable given `bound`, return (var, value-expr).
pub fn as_assign<'a>(lit: &'a Lit, bound: &[bool]) -> Option<(usize, &'a Expr)> {
    if let Lit::Cmp(CmpOp::Eq, a, b) = lit {
        let all = |e: &Expr| expr_vars(e).iter().all(|v| bound[*v]);
        if let Expr::Var(v) = a {
            if !bound[*v] && all(b) {
                return Some((*v, b));
            }
        }
        if let Expr::Var(v) = b {
            if !bound[*v] && all(a) {
                return Some((*v, a));
            }
        }
    }
    None
}

fn schedulable(lit: &Lit, bound: &[bool]) -> bool {
    match lit {
        Lit::Pos(_) => true,
        Lit::Neg(_) => lit_vars(lit).iter().all(|v| bound[*v]),
        Lit::Cmp(..) => lit_vars(lit).iter().all(|v| bound[*v]) || as_assign(lit, bound).is_some(),
    }
}

fn bind_lit(lit: &Lit, bound: &mut [bool]) {
    match lit {
        Lit::Pos(a) => {
            for e in &a.args {
                if let Expr::Var(v) = e {
                    bound[*v] = true;
                }
            }
        }
        Lit::Neg(_) => {}
        Lit::Cmp(..) => {
            if let Some((v, _)) = as_assign(lit, bound) {
                bound[v] = true;
            }
        }
    }
}

fn score(lit: &Lit, bound: &[bool]) -> (usize, usize) {
    // (#bound args, -#free vars) — higher is better
    if let Lit::Pos(a) = lit {
        let b = a
            .args
            .iter()
            .filter(|e| match e {
                Expr::Const(_) => true,
                Expr::Var(v) => bound[*v],
                _ => false,
            })
            .count();
        (b, a.args.len() - b)
    } else {
        (0, 0)
    }
}

/// Greedy join ordering. `bound0` = variables bound before the body starts (e.g. from the head).
/// If `first` is Some(i), literal i is forced to be first. Returns the body order or a message
/// naming the first unschedulable literal.
pub fn order_body(rule: &Rule, bound0: &[bool], first: Option<usize>) -> Result<Vec<usize>, (usize, String)> {
    let mut bound = bound0.to_vec();
    let n = rule.body.len();
    let mut used = vec![false; n];
    let mut order = Vec::with_capacity(n);
    if let Some(f) = first {
        used[f] = true;
        order.push(f);
        bind_lit(&rule.body[f], &mut bound);
    }
    while order.len() < n {
        // cheap filters first
        let mut pick = None;
        for i in 0..n {
            if used[i] {
                continue;
            }
            if !matches!(rule.body[i], Lit::Pos(_)) && schedulable(&rule.body[i], &bound) {
                pick = Some(i);
                break;
            }
        }
        if pick.is_none() {
            let mut best: Option<((usize, usize), usize)> = None;
            for i in 0..n {
                if used[i] || !matches!(rule.body[i], Lit::Pos(_)) {
                    continue;
                }
                let s = score(&rule.body[i], &bound);
                let key = (s.0, usize::MAX - s.1);
                if best.map_or(true, |(bk, _)| key > bk) {
                    best = Some((key, i));
                }
            }
            pick = best.map(|(_, i)| i);
        }
        match pick {
            Some(i) => {
                used[i] = true;
                order.push(i);
                bind_lit(&rule.body[i], &mut bound);
            }
            None => {
                // report the first stuck literal and one of its unbound variables
                let i = (0..n).find(|i| !used[*i]).unwrap();
                let v = lit_vars(&rule.body[i]).into_iter().find(|v| !bound[*v]).unwrap_or(0);
                return Err((
                    i,
                    format!(
                        "unsafe variable {}: it appears in `{}` but is never bound by a positive atom",
                        rule.var_names[v],
                        "{lit}"
                    ),
                ));
            }
        }
    }
    Ok(order)
}

/// Safety check for one rule (range restriction).
pub fn check_rule(prog: &Program, rule: &Rule) -> Result<(), Diag> {
    let n = rule.nvars();
    let order = order_body(rule, &vec![false; n], None).map_err(|(i, m)| {
        Diag::new(rule.line, 1, m.replace("{lit}", &prog.fmt_lit(&rule.body[i], &rule.var_names)))
    })?;
    let mut bound = vec![false; n];
    for i in order {
        bind_lit(&rule.body[i], &mut bound);
    }
    for (pos, e) in rule.head.args.iter().enumerate() {
        if rule.agg.map_or(false, |a| a.pos == pos) {
            continue;
        }
        for v in expr_vars(e) {
            if !bound[v] {
                return Err(Diag::new(
                    rule.line,
                    1,
                    format!(
                        "unsafe variable {}: it appears in the head of `{}` but is not bound by the body",
                        rule.var_names[v],
                        prog.fmt_rule(rule)
                    ),
                ));
            }
        }
    }
    if let Some(a) = rule.agg {
        if !bound[a.var] {
            return Err(Diag::new(
                rule.line,
                1,
                format!("aggregate variable {} is not bound by the body", rule.var_names[a.var]),
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct Analysis {
    /// Strongly connected components of the predicate dependency graph, dependencies first.
    pub sccs: Vec<Vec<PredId>>,
    pub scc_of: Vec<usize>,
    /// Indices of rules whose head predicate lies in each SCC.
    pub rules_by_scc: Vec<Vec<usize>>,
}

pub fn analyze(prog: &Program) -> Result<Analysis, Diag> {
    for r in &prog.rules {
        check_rule(prog, r)?;
    }
    let np = prog.preds.len();
    // edges head -> (body pred, strict)
    let mut adj: Vec<Vec<(PredId, bool)>> = vec![Vec::new(); np];
    for r in &prog.rules {
        for l in &r.body {
            match l {
                Lit::Pos(a) => adj[r.head.pred].push((a.pred, r.agg.is_some())),
                Lit::Neg(a) => adj[r.head.pred].push((a.pred, true)),
                Lit::Cmp(..) => {}
            }
        }
    }
    // Tarjan
    struct T<'a> {
        adj: &'a [Vec<(PredId, bool)>],
        index: Vec<usize>,
        low: Vec<usize>,
        on: Vec<bool>,
        stack: Vec<usize>,
        next: usize,
        out: Vec<Vec<usize>>,
    }
    fn go(t: &mut T, v: usize) {
        t.index[v] = t.next;
        t.low[v] = t.next;
        t.next += 1;
        t.stack.push(v);
        t.on[v] = true;
        for k in 0..t.adj[v].len() {
            let w = t.adj[v][k].0;
            if t.index[w] == usize::MAX {
                go(t, w);
                t.low[v] = t.low[v].min(t.low[w]);
            } else if t.on[w] {
                t.low[v] = t.low[v].min(t.index[w]);
            }
        }
        if t.low[v] == t.index[v] {
            let mut comp = Vec::new();
            loop {
                let w = t.stack.pop().unwrap();
                t.on[w] = false;
                comp.push(w);
                if w == v {
                    break;
                }
            }
            comp.sort();
            t.out.push(comp);
        }
    }
    let mut t = T {
        adj: &adj,
        index: vec![usize::MAX; np],
        low: vec![0; np],
        on: vec![false; np],
        stack: vec![],
        next: 0,
        out: vec![],
    };
    for v in 0..np {
        if t.index[v] == usize::MAX {
            go(&mut t, v);
        }
    }
    let sccs = t.out;
    let mut scc_of = vec![0; np];
    for (i, c) in sccs.iter().enumerate() {
        for &p in c {
            scc_of[p] = i;
        }
    }
    // stratification: no strict edge inside an SCC
    for u in 0..np {
        for &(v, strict) in &adj[u] {
            if strict && scc_of[u] == scc_of[v] {
                return Err(cycle_error(prog, &adj, &scc_of, u, v));
            }
        }
    }
    let mut rules_by_scc = vec![Vec::new(); sccs.len()];
    for (i, r) in prog.rules.iter().enumerate() {
        rules_by_scc[scc_of[r.head.pred]].push(i);
    }
    Ok(Analysis { sccs, scc_of, rules_by_scc })
}

fn cycle_error(prog: &Program, adj: &[Vec<(PredId, bool)>], scc_of: &[usize], u: PredId, v: PredId) -> Diag {
    // u depends strictly on v and v reaches u: find a path v ~> u inside the SCC.
    let mut prev: HashMap<PredId, (PredId, bool)> = HashMap::new();
    let mut q = VecDeque::new();
    q.push_back(v);
    let mut seen = vec![v];
    while let Some(x) = q.pop_front() {
        if x == u {
            break;
        }
        for &(y, s) in &adj[x] {
            if scc_of[y] == scc_of[u] && !seen.contains(&y) {
                seen.push(y);
                prev.insert(y, (x, s));
                q.push_back(y);
            }
        }
    }
    let mut path = vec![u];
    let mut cur = u;
    while cur != v {
        match prev.get(&cur) {
            Some(&(p, _)) => {
                path.push(p);
                cur = p;
            }
            None => break,
        }
    }
    path.reverse(); // v ... u
    let mut s = format!("{} --not/aggregate--> ", prog.pred_name(u));
    s.push_str(&path.iter().map(|p| prog.pred_name(*p)).collect::<Vec<_>>().join(" --> "));
    // find a line for the diagnostic
    let line = prog.rules.iter().find(|r| r.head.pred == u).map_or(1, |r| r.line);
    Diag::new(
        line,
        1,
        format!("program is not stratifiable: a predicate depends on itself through negation or aggregation ({})", s),
    )
}

/// Non-fatal lints: singleton variables (usually typos).
pub fn warnings(prog: &Program) -> Vec<String> {
    let mut out = Vec::new();
    for r in &prog.rules {
        let mut count = vec![0usize; r.nvars()];
        for (k, e) in r.head.args.iter().enumerate() {
            if r.agg.map_or(false, |a| a.pos == k) {
                continue;
            }
            for v in expr_vars(e) {
                count[v] += 1;
            }
        }
        if let Some(a) = r.agg {
            count[a.var] += 1;
        }
        for l in &r.body {
            for v in lit_vars(l) {
                count[v] += 1;
            }
        }
        for (v, c) in count.iter().enumerate() {
            let n = &r.var_names[v];
            if *c == 1 && !n.starts_with('_') {
                out.push(format!(
                    "warning: line {}: variable {} appears only once in `{}` (write _{} or _ if intentional)",
                    r.line,
                    n,
                    prog.fmt_rule(r),
                    n
                ));
            }
        }
    }
    out
}
