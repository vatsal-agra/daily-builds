//! Bottom-up evaluation: relations with hash indexes, join planner, naive and semi-naive
//! fixpoints, stratified negation, aggregates, provenance.
use crate::analyze::{analyze, as_assign, order_body, Analysis};
use crate::ast::*;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

pub type Tuple = Box<[Val]>;

#[derive(Clone, Debug)]
pub enum Origin {
    Fact,
    Rule { rule: u32, env: Box<[Val]> },
    Agg { rule: u32, n: u32 },
    Untracked,
}

#[derive(Default, Debug)]
struct Index {
    map: HashMap<Vec<Val>, Vec<u32>>,
    upto: usize,
}

#[derive(Debug)]
pub struct Relation {
    pub arity: usize,
    pub tuples: Vec<Tuple>,
    set: HashMap<Tuple, u32>,
    pub origin: Vec<Origin>,
    pub round: Vec<u32>,
    indexes: HashMap<u64, Index>,
}

impl Relation {
    fn new(arity: usize) -> Self {
        Relation { arity, tuples: vec![], set: HashMap::new(), origin: vec![], round: vec![], indexes: HashMap::new() }
    }
    pub fn len(&self) -> usize {
        self.tuples.len()
    }
    pub fn is_empty(&self) -> bool {
        self.tuples.is_empty()
    }
    pub fn find(&self, t: &[Val]) -> Option<u32> {
        self.set.get(t).copied()
    }
    pub fn contains(&self, t: &[Val]) -> bool {
        self.set.contains_key(t)
    }
    fn insert(&mut self, t: Tuple, o: Origin, round: u32) -> bool {
        if self.set.contains_key(&t) {
            return false;
        }
        self.set.insert(t.clone(), self.tuples.len() as u32);
        self.tuples.push(t);
        self.origin.push(o);
        self.round.push(round);
        true
    }
    fn ensure_index(&mut self, mask: u64) {
        self.indexes.entry(mask).or_default();
        self.sync_indexes();
    }
    fn sync_indexes(&mut self) {
        let n = self.tuples.len();
        for (mask, ix) in self.indexes.iter_mut() {
            while ix.upto < n {
                let t = &self.tuples[ix.upto];
                let key: Vec<Val> = (0..self.arity).filter(|i| mask >> i & 1 == 1).map(|i| t[i]).collect();
                ix.map.entry(key).or_default().push(ix.upto as u32);
                ix.upto += 1;
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Naive,
    SemiNaive,
}

#[derive(Clone, Debug)]
pub struct Options {
    pub mode: Mode,
    pub provenance: bool,
    pub max_tuples: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { mode: Mode::SemiNaive, provenance: true, max_tuples: 1_000_000 }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Stats {
    /// number of fixpoint rounds across all SCCs
    pub rounds: u32,
    /// successful body solutions (rule firings, including duplicates)
    pub firings: u64,
    /// distinct tuples derived by rules (excludes input facts)
    pub derived: u64,
}

// ---------------------------------------------------------------- plans

#[derive(Clone, Copy, Debug)]
pub enum ArgAct {
    Const(Val),
    Bound(usize),
    New(usize),
    Same(usize),
}

#[derive(Clone, Debug)]
pub enum Step {
    Scan { pred: PredId, acts: Vec<ArgAct>, mask: u64, delta: bool },
    Neg { pred: PredId, acts: Vec<ArgAct> },
    Filter { op: CmpOp, l: Expr, r: Expr },
    Assign { var: usize, e: Expr },
}

#[derive(Clone, Debug)]
pub struct Plan {
    pub rule: usize,
    pub steps: Vec<Step>,
    pub order: Vec<usize>,
}

pub fn build_plan(prog: &Program, rule_idx: usize, delta_lit: Option<usize>, bound0: &[bool]) -> Result<Plan, String> {
    let rule = &prog.rules[rule_idx];
    let order = order_body(rule, bound0, delta_lit).map_err(|(_, m)| m)?;
    let mut bound = bound0.to_vec();
    let mut steps = Vec::new();
    for &li in &order {
        let lit = &rule.body[li];
        match lit {
            Lit::Pos(a) => {
                let mut acts = Vec::new();
                let mut mask = 0u64;
                let mut seen_new: Vec<usize> = Vec::new();
                for (i, e) in a.args.iter().enumerate() {
                    match e {
                        Expr::Const(c) => {
                            acts.push(ArgAct::Const(*c));
                            mask |= 1 << i;
                        }
                        Expr::Var(v) => {
                            if bound[*v] {
                                acts.push(ArgAct::Bound(*v));
                                mask |= 1 << i;
                            } else if seen_new.contains(v) {
                                acts.push(ArgAct::Same(*v));
                            } else {
                                seen_new.push(*v);
                                acts.push(ArgAct::New(*v));
                            }
                        }
                        _ => return Err("non-simple term in body atom".into()),
                    }
                }
                for v in seen_new {
                    bound[v] = true;
                }
                steps.push(Step::Scan { pred: a.pred, acts, mask, delta: delta_lit == Some(li) });
            }
            Lit::Neg(a) => {
                let acts = a
                    .args
                    .iter()
                    .map(|e| match e {
                        Expr::Const(c) => ArgAct::Const(*c),
                        Expr::Var(v) => ArgAct::Bound(*v),
                        _ => unreachable!(),
                    })
                    .collect();
                steps.push(Step::Neg { pred: a.pred, acts });
            }
            Lit::Cmp(op, l, r) => {
                if let Some((v, e)) = as_assign(lit, &bound) {
                    steps.push(Step::Assign { var: v, e: e.clone() });
                    bound[v] = true;
                } else {
                    steps.push(Step::Filter { op: *op, l: l.clone(), r: r.clone() });
                }
            }
        }
    }
    Ok(Plan { rule: rule_idx, steps, order })
}

impl Plan {
    pub fn describe(&self, prog: &Program) -> Vec<String> {
        let rule = &prog.rules[self.rule];
        let n = &rule.var_names;
        let act = |a: &ArgAct| match a {
            ArgAct::Const(c) => prog.fmt_val(*c),
            ArgAct::Bound(v) => format!("{}", n[*v]),
            ArgAct::New(v) => format!("{}?", n[*v]),
            ArgAct::Same(v) => format!("={}", n[*v]),
        };
        self.steps
            .iter()
            .map(|s| match s {
                Step::Scan { pred, acts, mask, delta } => {
                    let a: Vec<String> = acts.iter().map(act).collect();
                    let how = if *mask == 0 {
                        "full scan".to_string()
                    } else {
                        let cols: Vec<String> =
                            (0..acts.len()).filter(|i| mask >> i & 1 == 1).map(|i| i.to_string()).collect();
                        format!("index on col {}", cols.join(","))
                    };
                    format!(
                        "{} {}({})  [{}]",
                        if *delta { "scan Δ" } else { "scan " },
                        prog.preds[*pred].name,
                        a.join(", "),
                        how
                    )
                }
                Step::Neg { pred, acts } => {
                    let a: Vec<String> = acts.iter().map(act).collect();
                    format!("check not {}({})", prog.preds[*pred].name, a.join(", "))
                }
                Step::Filter { op, l, r } => {
                    format!("filter {} {} {}", prog.fmt_expr(l, n), cmp_str(*op), prog.fmt_expr(r, n))
                }
                Step::Assign { var, e } => format!("assign {} = {}", n[*var], prog.fmt_expr(e, n)),
            })
            .collect()
    }
}

// ---------------------------------------------------------------- execution

pub fn cmp_vals(syms: &[String], a: Val, b: Val) -> Ordering {
    match (a, b) {
        (Val::Int(x), Val::Int(y)) => x.cmp(&y),
        (Val::Sym(x), Val::Sym(y)) => syms[x as usize].cmp(&syms[y as usize]),
        (Val::Int(_), Val::Sym(_)) => Ordering::Less,
        (Val::Sym(_), Val::Int(_)) => Ordering::Greater,
    }
}

pub fn eval_expr(e: &Expr, env: &[Val]) -> Result<Val, String> {
    match e {
        Expr::Var(v) => Ok(env[*v]),
        Expr::Const(c) => Ok(*c),
        Expr::Neg(x) => match eval_expr(x, env)? {
            Val::Int(i) => i.checked_neg().map(Val::Int).ok_or_else(|| "integer overflow".to_string()),
            _ => Err("type error: cannot negate a symbol".into()),
        },
        Expr::Bin(op, a, b) => {
            let (x, y) = match (eval_expr(a, env)?, eval_expr(b, env)?) {
                (Val::Int(x), Val::Int(y)) => (x, y),
                _ => return Err("type error: arithmetic on a non-integer value".into()),
            };
            let r = match op {
                Op::Add => x.checked_add(y),
                Op::Sub => x.checked_sub(y),
                Op::Mul => x.checked_mul(y),
                Op::Div => {
                    if y == 0 {
                        return Err("division by zero".into());
                    }
                    x.checked_div(y)
                }
                Op::Mod => {
                    if y == 0 {
                        return Err("modulo by zero".into());
                    }
                    x.checked_rem_euclid(y)
                }
            };
            r.map(Val::Int).ok_or_else(|| "integer overflow".to_string())
        }
    }
}

pub fn cmp_holds(syms: &[String], op: CmpOp, a: Val, b: Val) -> bool {
    match op {
        CmpOp::Eq => a == b,
        CmpOp::Ne => a != b,
        _ => {
            let o = cmp_vals(syms, a, b);
            match op {
                CmpOp::Lt => o == Ordering::Less,
                CmpOp::Le => o != Ordering::Greater,
                CmpOp::Gt => o == Ordering::Greater,
                _ => o != Ordering::Less,
            }
        }
    }
}

#[derive(Default)]
struct AggState {
    seen: HashSet<Vec<Val>>,
    sum: i128,
    min: Option<Val>,
    max: Option<Val>,
}

type Groups = HashMap<Vec<Val>, AggState>;
type Out = Vec<(PredId, Tuple, Origin)>;

struct Exec<'a> {
    rels: &'a [Relation],
    syms: &'a [String],
    plan: &'a Plan,
    rule: &'a Rule,
    deltas: &'a [(usize, usize)],
    env: Vec<Val>,
    prov: bool,
    out: &'a mut Out,
    groups: Option<&'a mut Groups>,
    firings: u64,
    budget: usize,
}

impl<'a> Exec<'a> {
    fn run(&mut self, si: usize) -> Result<(), String> {
        let plan = self.plan;
        let rels = self.rels;
        if si == plan.steps.len() {
            return self.emit();
        }
        match &plan.steps[si] {
            Step::Scan { pred, acts, mask, delta } => {
                let rel = &rels[*pred];
                if *mask == 0 {
                    let (lo, hi) = if *delta { self.deltas[*pred] } else { (0, rel.tuples.len()) };
                    for id in lo..hi {
                        self.try_tuple(si, *pred, acts, &rel.tuples[id], id as u32)?;
                    }
                } else {
                    let key: Vec<Val> = acts
                        .iter()
                        .filter_map(|a| match a {
                            ArgAct::Const(c) => Some(*c),
                            ArgAct::Bound(v) => Some(self.env[*v]),
                            _ => None,
                        })
                        .collect();
                    let ix = &rel.indexes[mask];
                    if let Some(ids) = ix.map.get(&key) {
                        let ids: &[u32] = if *delta {
                            let (lo, hi) = self.deltas[*pred];
                            let a = ids.partition_point(|&i| (i as usize) < lo);
                            let b = ids.partition_point(|&i| (i as usize) < hi);
                            &ids[a..b]
                        } else {
                            &ids[..]
                        };
                        for &id in ids {
                            self.try_tuple(si, *pred, acts, &rel.tuples[id as usize], id)?;
                        }
                    }
                }
                Ok(())
            }
            Step::Neg { pred, acts } => {
                let t: Vec<Val> = acts
                    .iter()
                    .map(|a| match a {
                        ArgAct::Const(c) => *c,
                        ArgAct::Bound(v) => self.env[*v],
                        _ => unreachable!(),
                    })
                    .collect();
                if !rels[*pred].contains(&t) {
                    self.run(si + 1)?;
                }
                Ok(())
            }
            Step::Filter { op, l, r } => {
                let (a, b) = (eval_expr(l, &self.env)?, eval_expr(r, &self.env)?);
                if cmp_holds(self.syms, *op, a, b) {
                    self.run(si + 1)?;
                }
                Ok(())
            }
            Step::Assign { var, e } => {
                self.env[*var] = eval_expr(e, &self.env)?;
                self.run(si + 1)
            }
        }
    }

    #[inline]
    fn try_tuple(&mut self, si: usize, _pred: PredId, acts: &[ArgAct], t: &[Val], _id: u32) -> Result<(), String> {
        for (i, a) in acts.iter().enumerate() {
            match a {
                ArgAct::New(v) => self.env[*v] = t[i],
                ArgAct::Same(v) => {
                    if self.env[*v] != t[i] {
                        return Ok(());
                    }
                }
                _ => {}
            }
        }
        self.run(si + 1)
    }

    fn emit(&mut self) -> Result<(), String> {
        self.firings += 1;
        let rule = self.rule;
        if let Some(ag) = rule.agg {
            let mut key = Vec::with_capacity(rule.head.args.len());
            for (i, e) in rule.head.args.iter().enumerate() {
                if i != ag.pos {
                    key.push(eval_expr(e, &self.env)?);
                }
            }
            let val = self.env[ag.var];
            let st = self.groups.as_mut().unwrap().entry(key).or_default();
            if st.seen.insert(self.env.clone()) {
                match ag.kind {
                    AggKind::Sum => match val {
                        Val::Int(i) => st.sum += i as i128,
                        _ => return Err("sum() over a non-integer value".into()),
                    },
                    AggKind::Min => {
                        if st.min.map_or(true, |m| cmp_vals(self.syms, val, m) == Ordering::Less) {
                            st.min = Some(val)
                        }
                    }
                    AggKind::Max => {
                        if st.max.map_or(true, |m| cmp_vals(self.syms, val, m) == Ordering::Greater) {
                            st.max = Some(val)
                        }
                    }
                    AggKind::Count => {}
                }
            }
            return Ok(());
        }
        let mut t = Vec::with_capacity(rule.head.args.len());
        for e in &rule.head.args {
            t.push(eval_expr(e, &self.env)?);
        }
        if self.rels[rule.head.pred].contains(&t) {
            return Ok(());
        }
        let o = if self.prov {
            Origin::Rule {
                rule: self.plan.rule as u32,
                env: self.env.clone().into_boxed_slice(),
            }
        } else {
            Origin::Untracked
        };
        self.out.push((rule.head.pred, t.into_boxed_slice(), o));
        if self.out.len() > self.budget {
            return Err(limit_msg());
        }
        Ok(())
    }
}

fn limit_msg() -> String {
    "derivation limit exceeded — the program probably does not terminate (arithmetic inside recursion?); raise it with --max-tuples".into()
}

// ---------------------------------------------------------------- database

pub struct Database {
    pub prog: Program,
    pub analysis: Analysis,
    pub rels: Vec<Relation>,
    pub opts: Options,
    pub stats: Stats,
    pub round: u32,
    total: usize,
}

impl Database {
    pub fn new(prog: Program, opts: Options) -> Result<Database, Diag> {
        let analysis = analyze(&prog)?;
        for (p, i) in prog.preds.iter().enumerate() {
            if i.arity > 60 {
                return Err(Diag::new(1, 1, format!("predicate {} has too many arguments (max 60)", prog.pred_name(p))));
            }
        }
        let rels = prog.preds.iter().map(|p| Relation::new(p.arity)).collect();
        let mut db = Database { prog, analysis, rels, opts, stats: Stats::default(), round: 0, total: 0 };
        let facts = std::mem::take(&mut db.prog.facts);
        for (p, t) in &facts {
            db.rels[*p].insert(t.clone().into_boxed_slice(), Origin::Fact, 0);
        }
        db.total = db.rels.iter().map(|r| r.len()).sum();
        db.prog.facts = facts;
        Ok(db)
    }

    /// Evaluate the whole program to fixpoint.
    pub fn run(&mut self) -> Result<(), String> {
        for s in 0..self.analysis.sccs.len() {
            self.eval_scc(s)?;
        }
        Ok(())
    }

    fn eval_scc(&mut self, s: usize) -> Result<(), String> {
        let preds = self.analysis.sccs[s].clone();
        let rules = self.analysis.rules_by_scc[s].clone();
        if rules.is_empty() {
            return Ok(());
        }
        let semi = self.opts.mode == Mode::SemiNaive;
        let mut base = Vec::new();
        let mut deltas_p: Vec<Plan> = Vec::new();
        for &ri in &rules {
            let rule = &self.prog.rules[ri];
            let none = vec![false; rule.nvars()];
            base.push(build_plan(&self.prog, ri, None, &none)?);
            if semi && rule.agg.is_none() {
                for (li, lit) in rule.body.iter().enumerate() {
                    if let Lit::Pos(a) = lit {
                        if self.analysis.scc_of[a.pred] == s {
                            deltas_p.push(build_plan(&self.prog, ri, Some(li), &none)?);
                        }
                    }
                }
            }
        }
        for p in base.iter().chain(deltas_p.iter()) {
            for st in &p.steps {
                if let Step::Scan { pred, mask, .. } = st {
                    if *mask != 0 {
                        self.rels[*pred].ensure_index(*mask);
                    }
                }
            }
        }
        let np = self.prog.preds.len();
        let mut deltas = vec![(0usize, 0usize); np];
        // base round
        self.round += 1;
        self.stats.rounds += 1;
        let starts: Vec<usize> = preds.iter().map(|&p| self.rels[p].len()).collect();
        let mut out = Vec::new();
        for p in &base {
            self.exec_plan(p, &deltas, &mut out)?;
        }
        let mut any = self.commit(out)?;
        for (i, &p) in preds.iter().enumerate() {
            deltas[p] = (starts[i], self.rels[p].len());
        }
        loop {
            if semi {
                if deltas_p.is_empty() {
                    break; // non-recursive SCC: the base round was the whole job
                }
                if !preds.iter().any(|&p| deltas[p].1 > deltas[p].0) {
                    break;
                }
            } else if !any {
                break;
            }
            // recursion needed only if some rule reads this SCC
            self.round += 1;
            self.stats.rounds += 1;
            let starts: Vec<usize> = preds.iter().map(|&p| self.rels[p].len()).collect();
            let mut out = Vec::new();
            if semi {
                for p in &deltas_p {
                    self.exec_plan(p, &deltas, &mut out)?;
                }
            } else {
                for p in &base {
                    self.exec_plan(p, &deltas, &mut out)?;
                }
            }
            any = self.commit(out)?;
            for (i, &p) in preds.iter().enumerate() {
                deltas[p] = (starts[i], self.rels[p].len());
            }
        }
        Ok(())
    }

    fn exec_plan(&mut self, plan: &Plan, deltas: &[(usize, usize)], out: &mut Out) -> Result<(), String> {
        let rule = &self.prog.rules[plan.rule];
        let mut groups: Groups = HashMap::new();
        let budget = self.opts.max_tuples.saturating_sub(self.total);
        let firings;
        {
            let mut ex = Exec {
                rels: &self.rels,
                syms: &self.prog.syms,
                plan,
                rule,
                deltas,
                env: vec![Val::Int(0); rule.nvars()],
                prov: self.opts.provenance,
                out,
                groups: if rule.agg.is_some() { Some(&mut groups) } else { None },
                firings: 0,
                budget,
            };
            ex.run(0).map_err(|e| {
                format!("{}\n  while evaluating rule {} (line {}): {}", e, plan.rule, rule.line, self.prog.fmt_rule(rule))
            })?;
            firings = ex.firings;
        }
        self.stats.firings += firings;
        if let Some(ag) = rule.agg {
            let mut keys: Vec<&Vec<Val>> = groups.keys().collect();
            keys.sort_by(|a, b| {
                for (x, y) in a.iter().zip(b.iter()) {
                    let o = cmp_vals(&self.prog.syms, *x, *y);
                    if o != Ordering::Equal {
                        return o;
                    }
                }
                Ordering::Equal
            });
            for k in keys {
                let st = &groups[k];
                let v = match ag.kind {
                    AggKind::Count => Val::Int(st.seen.len() as i64),
                    AggKind::Sum => Val::Int(i64::try_from(st.sum).map_err(|_| "integer overflow in sum()".to_string())?),
                    AggKind::Min => st.min.unwrap(),
                    AggKind::Max => st.max.unwrap(),
                };
                let mut t = Vec::with_capacity(k.len() + 1);
                let mut it = k.iter();
                for i in 0..rule.head.args.len() {
                    if i == ag.pos {
                        t.push(v);
                    } else {
                        t.push(*it.next().unwrap());
                    }
                }
                let o = if self.opts.provenance {
                    Origin::Agg { rule: plan.rule as u32, n: st.seen.len() as u32 }
                } else {
                    Origin::Untracked
                };
                out.push((rule.head.pred, t.into_boxed_slice(), o));
            }
        }
        Ok(())
    }

    fn commit(&mut self, out: Out) -> Result<bool, String> {
        let mut any = false;
        let mut touched: Vec<usize> = Vec::new();
        for (p, t, o) in out {
            if self.rels[p].insert(t, o, self.round) {
                any = true;
                self.total += 1;
                self.stats.derived += 1;
                if !touched.contains(&p) {
                    touched.push(p);
                }
                if self.total > self.opts.max_tuples {
                    return Err(limit_msg());
                }
            }
        }
        for p in touched {
            self.rels[p].sync_indexes();
        }
        Ok(any)
    }

    /// Answer a query atom (variables in `names`) against the computed relations.
    /// Returns rows of values for the query's variables, in first-occurrence order,
    /// together with the variable names.
    pub fn query(&self, atom: &Atom, names: &[String]) -> (Vec<String>, Vec<Vec<Val>>) {
        let mut vars: Vec<usize> = Vec::new();
        for e in &atom.args {
            if let Expr::Var(v) = e {
                if !vars.contains(v) && names[*v] != "_" {
                    vars.push(*v);
                }
            }
        }
        let rel = &self.rels[atom.pred];
        let mut rows: Vec<Vec<Val>> = Vec::new();
        'tuple: for t in &rel.tuples {
            let mut env: Vec<Option<Val>> = vec![None; names.len()];
            for (i, e) in atom.args.iter().enumerate() {
                match e {
                    Expr::Const(c) => {
                        if t[i] != *c {
                            continue 'tuple;
                        }
                    }
                    Expr::Var(v) => match env[*v] {
                        Some(x) if x != t[i] => continue 'tuple,
                        _ => env[*v] = Some(t[i]),
                    },
                    _ => {}
                }
            }
            rows.push(vars.iter().map(|v| env[*v].unwrap()).collect());
        }
        let syms = &self.prog.syms;
        rows.sort_by(|a, b| {
            for (x, y) in a.iter().zip(b.iter()) {
                let o = cmp_vals(syms, *x, *y);
                if o != Ordering::Equal {
                    return o;
                }
            }
            Ordering::Equal
        });
        rows.dedup();
        (vars.iter().map(|v| names[*v].clone()).collect(), rows)
    }

    /// Parse a query atom (e.g. `path(a, X)`) against this database, registering predicates it
    /// introduces so that it can be answered (as empty) without panicking.
    pub fn add_query(&mut self, text: &str) -> Result<(Atom, Vec<String>), Diag> {
        let t = format!("?- {}.", text.trim().trim_start_matches("?-").trim().trim_end_matches('.'));
        let before = self.prog.queries.len();
        if let Err(d) = crate::parser::parse_into(&mut self.prog, &t) {
            self.prog.queries.truncate(before);
            return Err(d);
        }
        while self.rels.len() < self.prog.preds.len() {
            let a = self.prog.preds[self.rels.len()].arity;
            self.rels.push(Relation::new(a));
        }
        Ok(self.prog.queries[before].clone())
    }

    /// Predicates mentioned by queries that have neither facts nor defining rules, with a hint.
    pub fn undefined_in_queries(&self) -> Vec<String> {
        let mut out = Vec::new();
        for (a, _) in &self.prog.queries {
            let p = a.pred;
            let defined = self.rels[p].len() > 0 || self.prog.rules.iter().any(|r| r.head.pred == p);
            if !defined {
                let name = &self.prog.preds[p].name;
                let others: Vec<String> = (0..self.prog.preds.len())
                    .filter(|&q| q != p && self.prog.preds[q].name == *name)
                    .map(|q| self.prog.pred_name(q))
                    .collect();
                let mut m = format!("warning: {} has no facts and no rules", self.prog.pred_name(p));
                if !others.is_empty() {
                    m.push_str(&format!(" (did you mean {}?)", others.join(" or ")));
                }
                if !out.contains(&m) {
                    out.push(m);
                }
            }
        }
        out
    }

    pub fn total_tuples(&self) -> usize {
        self.rels.iter().map(|r| r.len()).sum()
    }
}
