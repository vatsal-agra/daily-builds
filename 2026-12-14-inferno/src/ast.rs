//! Core data types: values, expressions, atoms, rules, programs.
use std::collections::HashMap;
use std::fmt;

pub type PredId = usize;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Val {
    Int(i64),
    Sym(u32),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Mod,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CmpOp {
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Expr {
    Var(usize),
    Const(Val),
    Neg(Box<Expr>),
    Bin(Op, Box<Expr>, Box<Expr>),
}

impl Expr {
    pub fn vars(&self, out: &mut Vec<usize>) {
        match self {
            Expr::Var(v) => out.push(*v),
            Expr::Const(_) => {}
            Expr::Neg(e) => e.vars(out),
            Expr::Bin(_, a, b) => {
                a.vars(out);
                b.vars(out)
            }
        }
    }
    pub fn is_simple(&self) -> bool {
        matches!(self, Expr::Var(_) | Expr::Const(_))
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Atom {
    pub pred: PredId,
    pub args: Vec<Expr>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Lit {
    Pos(Atom),
    Neg(Atom),
    Cmp(CmpOp, Expr, Expr),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AggKind {
    Count,
    Sum,
    Min,
    Max,
}

/// Aggregate in a head argument position: `args[pos]` is a placeholder.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Agg {
    pub pos: usize,
    pub kind: AggKind,
    pub var: usize,
}

#[derive(Clone, Debug)]
pub struct Rule {
    pub head: Atom,
    pub agg: Option<Agg>,
    pub body: Vec<Lit>,
    pub var_names: Vec<String>,
    pub line: usize,
}

impl Rule {
    pub fn nvars(&self) -> usize {
        self.var_names.len()
    }
}

#[derive(Clone, Debug)]
pub struct PredInfo {
    pub name: String,
    pub arity: usize,
}

#[derive(Clone, Debug, Default)]
pub struct Program {
    pub syms: Vec<String>,
    sym_ids: HashMap<String, u32>,
    pub preds: Vec<PredInfo>,
    pred_ids: HashMap<(String, usize), PredId>,
    pub rules: Vec<Rule>,
    pub facts: Vec<(PredId, Vec<Val>)>,
    /// Queries: atom with its own variable-name table.
    pub queries: Vec<(Atom, Vec<String>)>,
}

impl Program {
    pub fn intern(&mut self, s: &str) -> u32 {
        if let Some(&i) = self.sym_ids.get(s) {
            return i;
        }
        let i = self.syms.len() as u32;
        self.syms.push(s.to_string());
        self.sym_ids.insert(s.to_string(), i);
        i
    }
    pub fn pred(&mut self, name: &str, arity: usize) -> PredId {
        if let Some(&i) = self.pred_ids.get(&(name.to_string(), arity)) {
            return i;
        }
        let i = self.preds.len();
        self.preds.push(PredInfo { name: name.to_string(), arity });
        self.pred_ids.insert((name.to_string(), arity), i);
        i
    }
    pub fn find_pred(&self, name: &str, arity: usize) -> Option<PredId> {
        self.pred_ids.get(&(name.to_string(), arity)).copied()
    }
    pub fn sym(&self, id: u32) -> &str {
        &self.syms[id as usize]
    }
    pub fn pred_name(&self, p: PredId) -> String {
        format!("{}/{}", self.preds[p].name, self.preds[p].arity)
    }

    pub fn fmt_val(&self, v: Val) -> String {
        match v {
            Val::Int(i) => i.to_string(),
            Val::Sym(s) => {
                let t = self.sym(s);
                if is_bare_symbol(t) {
                    t.to_string()
                } else {
                    format!("\"{}\"", t.replace('\\', "\\\\").replace('"', "\\\""))
                }
            }
        }
    }
    pub fn fmt_tuple(&self, p: PredId, t: &[Val]) -> String {
        if t.is_empty() {
            return self.preds[p].name.clone();
        }
        let a: Vec<String> = t.iter().map(|v| self.fmt_val(*v)).collect();
        format!("{}({})", self.preds[p].name, a.join(", "))
    }
    pub fn fmt_expr(&self, e: &Expr, names: &[String]) -> String {
        match e {
            Expr::Var(v) => names[*v].clone(),
            Expr::Const(c) => self.fmt_val(*c),
            Expr::Neg(x) => format!("-{}", self.fmt_expr_p(x, names)),
            Expr::Bin(op, a, b) => {
                let o = match op {
                    Op::Add => "+",
                    Op::Sub => "-",
                    Op::Mul => "*",
                    Op::Div => "/",
                    Op::Mod => " mod ",
                };
                format!("{}{}{}", self.fmt_expr_p(a, names), o, self.fmt_expr_p(b, names))
            }
        }
    }
    fn fmt_expr_p(&self, e: &Expr, names: &[String]) -> String {
        match e {
            Expr::Bin(..) => format!("({})", self.fmt_expr(e, names)),
            _ => self.fmt_expr(e, names),
        }
    }
    pub fn fmt_atom(&self, a: &Atom, names: &[String]) -> String {
        if a.args.is_empty() {
            return self.preds[a.pred].name.clone();
        }
        let v: Vec<String> = a.args.iter().map(|e| self.fmt_expr(e, names)).collect();
        format!("{}({})", self.preds[a.pred].name, v.join(", "))
    }
    pub fn fmt_lit(&self, l: &Lit, names: &[String]) -> String {
        match l {
            Lit::Pos(a) => self.fmt_atom(a, names),
            Lit::Neg(a) => format!("not {}", self.fmt_atom(a, names)),
            Lit::Cmp(op, a, b) => format!(
                "{} {} {}",
                self.fmt_expr(a, names),
                cmp_str(*op),
                self.fmt_expr(b, names)
            ),
        }
    }
    pub fn fmt_rule(&self, r: &Rule) -> String {
        let names = &r.var_names;
        let head = if let Some(ag) = r.agg {
            let args: Vec<String> = r
                .head
                .args
                .iter()
                .enumerate()
                .map(|(i, e)| {
                    if i == ag.pos {
                        format!("{}({})", agg_str(ag.kind), names[ag.var])
                    } else {
                        self.fmt_expr(e, names)
                    }
                })
                .collect();
            format!("{}({})", self.preds[r.head.pred].name, args.join(", "))
        } else {
            self.fmt_atom(&r.head, names)
        };
        if r.body.is_empty() {
            return format!("{}.", head);
        }
        let b: Vec<String> = r.body.iter().map(|l| self.fmt_lit(l, names)).collect();
        format!("{} :- {}.", head, b.join(", "))
    }
}

pub fn is_bare_symbol(t: &str) -> bool {
    let mut c = t.chars();
    match c.next() {
        Some(f) if f.is_ascii_lowercase() => {}
        _ => return false,
    }
    if matches!(t, "not" | "mod") {
        return false;
    }
    c.all(|x| x.is_ascii_alphanumeric() || x == '_')
}

pub fn cmp_str(op: CmpOp) -> &'static str {
    match op {
        CmpOp::Eq => "=",
        CmpOp::Ne => "!=",
        CmpOp::Lt => "<",
        CmpOp::Le => "<=",
        CmpOp::Gt => ">",
        CmpOp::Ge => ">=",
    }
}

pub fn agg_str(k: AggKind) -> &'static str {
    match k {
        AggKind::Count => "count",
        AggKind::Sum => "sum",
        AggKind::Min => "min",
        AggKind::Max => "max",
    }
}

#[derive(Debug, Clone)]
pub struct Diag {
    pub line: usize,
    pub col: usize,
    pub msg: String,
}

impl Diag {
    pub fn new(line: usize, col: usize, msg: impl Into<String>) -> Diag {
        Diag { line, col, msg: msg.into() }
    }
    /// Render with source line and caret (long lines are windowed around the error).
    pub fn render(&self, src: &str, file: &str) -> String {
        let text: Vec<char> = src.lines().nth(self.line.saturating_sub(1)).unwrap_or("").chars().collect();
        let col0 = self.col.saturating_sub(1);
        let (start, end) = if text.len() > 100 {
            let s = col0.saturating_sub(40);
            (s, (s + 100).min(text.len()))
        } else {
            (0, text.len())
        };
        let mut shown: String = text[start.min(text.len())..end].iter().collect();
        let mut pad = col0.saturating_sub(start);
        if start > 0 {
            shown = format!("…{}", shown);
            pad += 1;
        }
        if end < text.len() {
            shown.push('…');
        }
        format!(
            "error: {}\n  --> {}:{}:{}\n   | {}\n   | {}^",
            self.msg,
            file,
            self.line,
            self.col,
            shown,
            " ".repeat(pad)
        )
    }
}

impl fmt::Display for Diag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}: {}", self.line, self.col, self.msg)
    }
}
