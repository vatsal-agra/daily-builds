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
