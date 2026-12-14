//! Provenance: proof trees for derived facts.
use crate::ast::*;
use crate::engine::*;
use std::collections::HashSet;

/// Explain every ground instance of `atom` (up to `limit`). Returns the rendered text.
pub fn explain_query(db: &Database, atom: &Atom, names: &[String], limit: usize) -> Result<String, String> {
    if !db.opts.provenance {
        return Err("provenance was disabled (--no-prov)".into());
    }
    let (vars, rows) = db.query(atom, names);
    if rows.is_empty() {
        return Err(format!(
            "{} is not derivable — try `whynot` to see which literal blocks each rule",
            db.prog.fmt_atom(atom, names)
        ));
    }
    let mut out = String::new();
    for (n, row) in rows.iter().enumerate() {
        if n >= limit {
            out.push_str(&format!("... {} more answers not shown (limit {})\n", rows.len() - limit, limit));
            break;
        }
        // instantiate the query atom
        let mut env = vec![Val::Int(0); names.len()];
        for (v, x) in vars.iter().zip(row) {
            if let Some(i) = names.iter().position(|nm| nm == v) {
                env[i] = *x;
            }
        }
        let t: Vec<Val> = atom
            .args
            .iter()
            .map(|e| match e {
                Expr::Const(c) => *c,
                Expr::Var(v) => {
                    // anonymous vars: recover from the matching tuple below
                    env[*v]
                }
                _ => Val::Int(0),
            })
            .collect();
        let id = find_matching(db, atom, &t, names).ok_or("internal error: answer vanished")?;
        let mut seen = HashSet::new();
        render(db, atom.pred, id, "", "", &mut seen, 0, &mut out);
        if n + 1 < rows.len().min(limit) {
            out.push('\n');
        }
    }
    Ok(out)
}

fn find_matching(db: &Database, atom: &Atom, t: &[Val], names: &[String]) -> Option<u32> {
    let rel = &db.rels[atom.pred];
    if let Some(i) = rel.find(t) {
        if !atom.args.iter().any(|e| matches!(e, Expr::Var(v) if names[*v] == "_")) {
            return Some(i);
        }
    }
    // anonymous variables: take the first tuple that matches the pattern
    'o: for (i, tu) in rel.tuples.iter().enumerate() {
        for (k, e) in atom.args.iter().enumerate() {
            match e {
                Expr::Const(c) if tu[k] != *c => continue 'o,
                Expr::Var(v) if names[*v] != "_" && tu[k] != t[k] => continue 'o,
                _ => {}
            }
        }
        return Some(i as u32);
    }
    None
}

#[allow(clippy::too_many_arguments)]
fn render(
    db: &Database,
    pred: PredId,
    id: u32,
    prefix: &str,
    child_prefix: &str,
    seen: &mut HashSet<(PredId, u32)>,
    depth: usize,
    out: &mut String,
) {
    let rel = &db.rels[pred];
    let tup = &rel.tuples[id as usize];
    let head = db.prog.fmt_tuple(pred, tup);
    let again = !seen.insert((pred, id));
    match &rel.origin[id as usize] {
        Origin::Fact => out.push_str(&format!("{}{}   [fact]\n", prefix, head)),
        Origin::Untracked => out.push_str(&format!("{}{}   [untracked]\n", prefix, head)),
        Origin::Agg { rule, n } => {
            let r = &db.prog.rules[*rule as usize];
            out.push_str(&format!(
                "{}{}   [rule {}, round {}, aggregate over {} binding{}]\n{}   via  {}\n",
                prefix,
                head,
                rule,
                rel.round[id as usize],
                n,
                if *n == 1 { "" } else { "s" },
                child_prefix,
                db.prog.fmt_rule(r)
            ));
        }
        Origin::Rule { rule, env } => {
            let r = &db.prog.rules[*rule as usize];
            if again {
                out.push_str(&format!("{}{}   [derived — proof shown above]\n", prefix, head));
                return;
            }
            out.push_str(&format!(
                "{}{}   [rule {}, round {}]\n{}{}via  {}\n",
                prefix,
                head,
                rule,
                rel.round[id as usize],
                child_prefix,
                "│  ",
                db.prog.fmt_rule(r)
            ));
            if depth > 2000 {
                out.push_str(&format!("{}└─ … (depth limit)\n", child_prefix));
                return;
            }
            let n = r.body.len();
            for (i, lit) in r.body.iter().enumerate() {
                let last = i + 1 == n;
                let (bp, cp) = if last { ("└─ ", "   ") } else { ("├─ ", "│  ") };
                let pre = format!("{}{}", child_prefix, bp);
                let cpre = format!("{}{}", child_prefix, cp);
                match lit {
                    Lit::Pos(a) => {
                        let t: Vec<Val> = a.args.iter().map(|e| eval_expr(e, env).unwrap()).collect();
                        match db.rels[a.pred].find(&t) {
                            Some(pid) => render(db, a.pred, pid, &pre, &cpre, seen, depth + 1, out),
                            None => out.push_str(&format!("{}{}   [MISSING — internal error]\n", pre, db.prog.fmt_tuple(a.pred, &t))),
                        }
                    }
                    Lit::Neg(a) => {
                        let t: Vec<Val> = a.args.iter().map(|e| eval_expr(e, env).unwrap()).collect();
                        out.push_str(&format!("{}not {}   [absent: no such fact is derivable]\n", pre, db.prog.fmt_tuple(a.pred, &t)));
                    }
                    Lit::Cmp(op, l, rr) => {
                        let (a, b) = (eval_expr(l, env).unwrap(), eval_expr(rr, env).unwrap());
                        out.push_str(&format!(
                            "{}{} {} {}   [holds: {} {} {}]\n",
                            pre,
                            db.prog.fmt_expr(l, &r.var_names),
                            cmp_str(*op),
                            db.prog.fmt_expr(rr, &r.var_names),
                            db.prog.fmt_val(a),
                            cmp_str(*op),
                            db.prog.fmt_val(b)
                        ));
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ why-not


struct Search<'a> {
    db: &'a Database,
    plan: &'a Plan,
    env: Vec<Val>,
    deepest: usize,
    sample: Vec<Val>,
    steps_taken: u64,
    solved: bool,
    // post-checks for head expressions that could not be inverted
    post: &'a [(usize, Val)],
    head: &'a Atom,
}

impl<'a> Search<'a> {
    fn go(&mut self, si: usize) {
        if self.solved || self.steps_taken > 2_000_000 {
            return;
        }
        self.steps_taken += 1;
        if si > self.deepest {
            self.deepest = si;
            self.sample = self.env.clone();
        }
        let plan = self.plan;
        if si == plan.steps.len() {
            for (k, want) in self.post {
                match eval_expr(&self.head.args[*k], &self.env) {
                    Ok(v) if v == *want => {}
                    _ => return,
                }
            }
            self.solved = true;
            return;
        }
        let db = self.db;
        match &plan.steps[si] {
            Step::Scan { pred, acts, .. } => {
                'next: for t in &db.rels[*pred].tuples {
                    for (i, a) in acts.iter().enumerate() {
                        match a {
                            ArgAct::Const(c) => {
                                if t[i] != *c {
                                    continue 'next;
                                }
                            }
                            ArgAct::Bound(v) => {
                                if self.env[*v] != t[i] {
                                    continue 'next;
                                }
                            }
                            ArgAct::New(v) => self.env[*v] = t[i],
                            ArgAct::Same(v) => {
                                if self.env[*v] != t[i] {
                                    continue 'next;
                                }
                            }
                        }
                    }
                    self.go(si + 1);
                    if self.solved {
                        return;
                    }
                }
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
                if !db.rels[*pred].contains(&t) {
                    self.go(si + 1);
                }
            }
            Step::Filter { op, l, r } => {
                if let (Ok(a), Ok(b)) = (eval_expr(l, &self.env), eval_expr(r, &self.env)) {
                    if cmp_holds(&db.prog.syms, *op, a, b) {
                        self.go(si + 1);
                    }
                }
            }
            Step::Assign { var, e } => {
                if let Ok(v) = eval_expr(e, &self.env) {
                    self.env[*var] = v;
                    self.go(si + 1);
                }
            }
        }
    }
}

/// Explain why the ground fact `atom` is *not* derivable: for every rule that could produce it, find
/// the literal at which every attempt to build a proof gets stuck.
pub fn whynot(db: &Database, atom: &Atom, names: &[String]) -> Result<String, String> {
    let mut target = Vec::new();
    for e in &atom.args {
        match e {
            Expr::Const(c) => target.push(*c),
            _ => return Err("whynot needs a ground fact (no variables), e.g. whynot path(d, a)".into()),
        }
    }
    let prog = &db.prog;
    let shown = prog.fmt_atom(atom, names);
    if db.rels[atom.pred].contains(&target) {
        return Err(format!("{} IS derivable — use `explain` to see its proof", shown));
    }
    let mut out = format!("{} is not derivable.\n", shown);
    let rules: Vec<usize> = (0..prog.rules.len()).filter(|&i| prog.rules[i].head.pred == atom.pred).collect();
    if rules.is_empty() {
        out.push_str(&format!(
            "  {} is a base relation (no rules define it) and the fact was not asserted.\n",
            prog.pred_name(atom.pred)
        ));
        let rel = &db.rels[atom.pred];
        if rel.is_empty() {
            out.push_str("  The relation is empty.\n");
        }
        return Ok(out);
    }
    for ri in rules {
        let r = &prog.rules[ri];
        out.push_str(&format!("  rule {} (line {}): {}\n", ri, r.line, prog.fmt_rule(r)));
        if r.agg.is_some() {
            out.push_str("      aggregate rule: the group/value was not produced by the aggregate\n");
            let ag = r.agg.unwrap();
            for (k, e) in r.head.args.iter().enumerate() {
                if k != ag.pos {
                    if let Expr::Const(c) = e {
                        if *c != target[k] {
                            out.push_str("      (head constant differs from the target)\n");
                        }
                    }
                }
            }
            out.push_str("      → the group key has no body solutions, or the aggregated value differs from the one asked about\n");
            continue;
        }
        // unify the head with the target
        let mut env: Vec<Option<Val>> = vec![None; r.nvars()];
        let mut post: Vec<(usize, Val)> = Vec::new();
        let mut why: Option<String> = None;
        for (k, e) in r.head.args.iter().enumerate() {
            match e {
                Expr::Const(c) => {
                    if *c != target[k] {
                        why = Some(format!(
                            "head argument {} is the constant {}, but the fact has {}",
                            k + 1,
                            prog.fmt_val(*c),
                            prog.fmt_val(target[k])
                        ));
                    }
                }
                Expr::Var(v) => match env[*v] {
                    Some(x) if x != target[k] => {
                        why = Some(format!(
                            "head repeats variable {} but the fact has {} and {} there",
                            r.var_names[*v],
                            prog.fmt_val(x),
                            prog.fmt_val(target[k])
                        ));
                    }
                    _ => env[*v] = Some(target[k]),
                },
                _ => post.push((k, target[k])),
            }
        }
        if let Some(w) = why {
            out.push_str(&format!("      ✗ head does not unify: {}\n", w));
            continue;
        }
        let bound0: Vec<bool> = env.iter().map(|e| e.is_some()).collect();
        let plan = match build_plan(prog, ri, None, &bound0) {
            Ok(p) => p,
            Err(e) => {
                out.push_str(&format!("      (cannot analyse: {})\n", e));
                continue;
            }
        };
        let init: Vec<Val> = env.iter().map(|e| e.unwrap_or(Val::Int(0))).collect();
        let mut s = Search {
            db,
            plan: &plan,
            env: init.clone(),
            deepest: 0,
            sample: init,
            steps_taken: 0,
            solved: false,
            post: &post,
            head: &r.head,
        };
        s.go(0);
        if s.solved {
            out.push_str("      (internal: a proof exists for this rule — evaluation and whynot disagree)\n");
            continue;
        }
        // describe the blocking step
        let names_r = &r.var_names;
        let k = s.deepest;
        let satisfied = k;
        out.push_str(&format!(
            "      {} of {} body steps can be satisfied; blocked at step {}:\n",
            satisfied,
            plan.steps.len(),
            k + 1
        ));
        let mut known: Vec<bool> = bound0.clone();
        for st in plan.steps.iter().take(k) {
            match st {
                Step::Scan { acts, .. } => {
                    for a in acts {
                        if let ArgAct::New(v) = a {
                            known[*v] = true;
                        }
                    }
                }
                Step::Assign { var, .. } => known[*var] = true,
                _ => {}
            }
        }
        let inst = |a: &ArgAct| -> String {
            match a {
                ArgAct::Const(c) => prog.fmt_val(*c),
                ArgAct::Bound(v) | ArgAct::Same(v) | ArgAct::New(v) => {
                    if known[*v] {
                        prog.fmt_val(s.sample[*v])
                    } else {
                        names_r[*v].clone()
                    }
                }
            }
        };
        if k == plan.steps.len() {
            out.push_str("      ✗ every body literal holds, but a computed head argument differs from the fact\n");
        } else {
            match &plan.steps[k] {
                Step::Scan { pred, acts, .. } => {
                    let a: Vec<String> = acts.iter().map(inst).collect();
                    out.push_str(&format!(
                        "      ✗ no fact matches {}({})   [{} has {} tuple{}]\n",
                        prog.preds[*pred].name,
                        a.join(", "),
                        prog.pred_name(*pred),
                        db.rels[*pred].len(),
                        if db.rels[*pred].len() == 1 { "" } else { "s" }
                    ));
                }
                Step::Neg { pred, acts } => {
                    let a: Vec<String> = acts.iter().map(inst).collect();
                    out.push_str(&format!(
                        "      ✗ `not {}({})` fails because that fact IS derivable\n",
                        prog.preds[*pred].name,
                        a.join(", ")
                    ));
                }
                Step::Filter { op, l, r: rr } => {
                    let lv = eval_expr(l, &s.sample).map(|v| prog.fmt_val(v)).unwrap_or("?".into());
                    let rv = eval_expr(rr, &s.sample).map(|v| prog.fmt_val(v)).unwrap_or("?".into());
                    out.push_str(&format!(
                        "      ✗ {} {} {} is false here ({} {} {})\n",
                        prog.fmt_expr(l, names_r),
                        cmp_str(*op),
                        prog.fmt_expr(rr, names_r),
                        lv,
                        cmp_str(*op),
                        rv
                    ));
                }
                Step::Assign { var, e } => {
                    out.push_str(&format!(
                        "      ✗ could not evaluate {} = {}\n",
                        names_r[*var],
                        prog.fmt_expr(e, names_r)
                    ));
                }
            }
        }
        // the bindings reached just before the block
        let binds: Vec<String> = (0..r.nvars())
            .filter(|v| known[*v] && names_r[*v] != "_")
            .map(|v| format!("{} = {}", names_r[v], prog.fmt_val(s.sample[v])))
            .collect();
        if !binds.is_empty() {
            out.push_str(&format!("        (deepest partial proof binds: {})\n", binds.join(", ")));
        }
    }
    Ok(out)
}
