//! Lexer + recursive-descent parser with positioned diagnostics.
use crate::ast::*;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
enum Tok {
    Ident(String),
    Var(String),
    Int(i64),
    Str(String),
    LParen,
    RParen,
    Comma,
    Dot,
    Neck,  // :-
    Query, // ?-
    Cmp(CmpOp),
    Plus,
    Minus,
    Star,
    Slash,
    Bang,
    Eof,
}

#[derive(Clone, Debug)]
struct Token {
    tok: Tok,
    line: usize,
    col: usize,
}

fn lex(src: &str) -> Result<Vec<Token>, Diag> {
    let cs: Vec<char> = src.chars().collect();
    let (mut i, mut line, mut col) = (0usize, 1usize, 1usize);
    let mut out = Vec::new();
    macro_rules! adv {
        () => {{
            if cs[i] == '\n' {
                line += 1;
                col = 1;
            } else {
                col += 1;
            }
            i += 1;
        }};
    }
    while i < cs.len() {
        let c = cs[i];
        if c.is_whitespace() {
            adv!();
            continue;
        }
        if c == '%' {
            while i < cs.len() && cs[i] != '\n' {
                adv!();
            }
            continue;
        }
        let (sl, sc) = (line, col);
        let mut push = |t: Tok| out.push(Token { tok: t, line: sl, col: sc });
        if c.is_ascii_digit() {
            let mut n = String::new();
            while i < cs.len() && cs[i].is_ascii_digit() {
                n.push(cs[i]);
                adv!();
            }
            match n.parse::<i64>() {
                Ok(v) => push(Tok::Int(v)),
                Err(_) => return Err(Diag::new(sl, sc, format!("integer literal {} is too large", n))),
            }
        } else if c.is_ascii_alphabetic() || c == '_' {
            let mut s = String::new();
            while i < cs.len() && (cs[i].is_ascii_alphanumeric() || cs[i] == '_') {
                s.push(cs[i]);
                adv!();
            }
            if c.is_ascii_uppercase() || c == '_' {
                push(Tok::Var(s))
            } else {
                push(Tok::Ident(s))
            }
        } else if c == '"' {
            adv!();
            let mut s = String::new();
            loop {
                if i >= cs.len() {
                    return Err(Diag::new(sl, sc, "unterminated string literal"));
                }
                match cs[i] {
                    '"' => {
                        adv!();
                        break;
                    }
                    '\\' => {
                        adv!();
                        if i >= cs.len() {
                            return Err(Diag::new(sl, sc, "unterminated string literal"));
                        }
                        let e = match cs[i] {
                            'n' => '\n',
                            't' => '\t',
                            '"' => '"',
                            '\\' => '\\',
                            o => return Err(Diag::new(line, col, format!("unknown escape \\{}", o))),
                        };
                        s.push(e);
                        adv!();
                    }
                    ch => {
                        s.push(ch);
                        adv!();
                    }
                }
            }
            push(Tok::Str(s));
        } else {
            let two: String = cs[i..(i + 2).min(cs.len())].iter().collect();
            let (t, n) = match (two.as_str(), c) {
                (":-", _) => (Tok::Neck, 2),
                ("?-", _) => (Tok::Query, 2),
                ("!=", _) => (Tok::Cmp(CmpOp::Ne), 2),
                ("<=", _) => (Tok::Cmp(CmpOp::Le), 2),
                (">=", _) => (Tok::Cmp(CmpOp::Ge), 2),
                (_, '(') => (Tok::LParen, 1),
                (_, ')') => (Tok::RParen, 1),
                (_, ',') => (Tok::Comma, 1),
                (_, '.') => (Tok::Dot, 1),
                (_, '=') => (Tok::Cmp(CmpOp::Eq), 1),
                (_, '<') => (Tok::Cmp(CmpOp::Lt), 1),
                (_, '>') => (Tok::Cmp(CmpOp::Gt), 1),
                (_, '+') => (Tok::Plus, 1),
                (_, '-') => (Tok::Minus, 1),
                (_, '*') => (Tok::Star, 1),
                (_, '/') => (Tok::Slash, 1),
                (_, '!') => (Tok::Bang, 1),
                _ => return Err(Diag::new(sl, sc, format!("unexpected character '{}'", c))),
            };
            push(t);
            for _ in 0..n {
                adv!();
            }
        }
    }
    let (el, ec) = out.last().map_or((line, col), |t| (t.line, t.col));
    out.push(Token { tok: Tok::Eof, line: el, col: ec });
    Ok(out)
}

struct Parser<'a> {
    toks: Vec<Token>,
    pos: usize,
    prog: &'a mut Program,
    vars: HashMap<String, usize>,
    var_names: Vec<String>,
    depth: usize,
}

fn agg_kind(name: &str) -> Option<AggKind> {
    match name {
        "count" => Some(AggKind::Count),
        "sum" => Some(AggKind::Sum),
        "min" => Some(AggKind::Min),
        "max" => Some(AggKind::Max),
        _ => None,
    }
}

impl<'a> Parser<'a> {
    fn peek(&self) -> &Token {
        &self.toks[self.pos]
    }
    fn peek_at(&self, n: usize) -> &Tok {
        &self.toks[(self.pos + n).min(self.toks.len() - 1)].tok
    }
    fn next(&mut self) -> Token {
        let t = self.toks[self.pos].clone();
        if self.pos < self.toks.len() - 1 {
            self.pos += 1;
        }
        t
    }
    fn err<T>(&self, msg: impl Into<String>) -> Result<T, Diag> {
        let t = self.peek();
        Err(Diag::new(t.line, t.col, msg))
    }
    fn expect(&mut self, t: Tok, what: &str) -> Result<Token, Diag> {
        if self.peek().tok == t {
            Ok(self.next())
        } else {
            self.err(format!("expected {}, found {}", what, describe(&self.peek().tok)))
        }
    }
    fn var(&mut self, name: &str) -> usize {
        if name == "_" {
            self.var_names.push("_".into());
            return self.var_names.len() - 1;
        }
        if let Some(&i) = self.vars.get(name) {
            return i;
        }
        let i = self.var_names.len();
        self.var_names.push(name.to_string());
        self.vars.insert(name.to_string(), i);
        i
    }

    fn parse_expr(&mut self) -> Result<Expr, Diag> {
        let mut l = self.parse_mul()?;
        loop {
            let op = match self.peek().tok {
                Tok::Plus => Op::Add,
                Tok::Minus => Op::Sub,
                _ => return Ok(l),
            };
            self.next();
            let r = self.parse_mul()?;
            l = Expr::Bin(op, Box::new(l), Box::new(r));
        }
    }
    fn parse_mul(&mut self) -> Result<Expr, Diag> {
        let mut l = self.parse_unary()?;
        loop {
            let op = match &self.peek().tok {
                Tok::Star => Op::Mul,
                Tok::Slash => Op::Div,
                Tok::Ident(s) if s == "mod" => Op::Mod,
                _ => return Ok(l),
            };
            self.next();
            let r = self.parse_unary()?;
            l = Expr::Bin(op, Box::new(l), Box::new(r));
        }
    }
    fn parse_unary(&mut self) -> Result<Expr, Diag> {
        if self.peek().tok == Tok::Minus {
            self.next();
            if self.depth >= 200 {
                return self.err("expression nested too deeply (limit 200)");
            }
            self.depth += 1;
            let e = self.parse_unary();
            self.depth -= 1;
            let e = e?;
            return Ok(match e {
                Expr::Const(Val::Int(i)) => match i.checked_neg() {
                    Some(n) => Expr::Const(Val::Int(n)),
                    None => Expr::Neg(Box::new(Expr::Const(Val::Int(i)))),
                },
                e => Expr::Neg(Box::new(e)),
            });
        }
        self.parse_primary()
    }
    fn parse_primary(&mut self) -> Result<Expr, Diag> {
        let t = self.peek().clone();
        match t.tok {
            Tok::Int(i) => {
                self.next();
                Ok(Expr::Const(Val::Int(i)))
            }
            Tok::Str(s) => {
                self.next();
                Ok(Expr::Const(Val::Sym(self.prog.intern(&s))))
            }
            Tok::Var(v) => {
                self.next();
                Ok(Expr::Var(self.var(&v)))
            }
            Tok::Ident(s) => {
                if *self.peek_at(1) == Tok::LParen {
                    return self.err(format!(
                        "'{}(...)' cannot be used as a value here (nested terms are not supported)",
                        s
                    ));
                }
                self.next();
                Ok(Expr::Const(Val::Sym(self.prog.intern(&s))))
            }
            Tok::LParen => {
                self.next();
                if self.depth >= 200 {
                    return self.err("expression nested too deeply (limit 200)");
                }
                self.depth += 1;
                let e = self.parse_expr();
                self.depth -= 1;
                let e = e?;
                self.expect(Tok::RParen, "')'")?;
                Ok(e)
            }
            ref o => self.err(format!("expected a value, found {}", describe(o))),
        }
    }

    /// Parse `name(args)` or bare `name`; `head` allows expressions and aggregates.
    fn parse_atom(&mut self, head: bool) -> Result<(Atom, Option<Agg>), Diag> {
        let t = self.next();
        let name = match t.tok {
            Tok::Ident(s) => s,
            ref o => return Err(Diag::new(t.line, t.col, format!("expected a predicate name, found {}", describe(o)))),
        };
        let mut args = Vec::new();
        let mut agg = None;
        if self.peek().tok == Tok::LParen {
            self.next();
            if self.peek().tok != Tok::RParen {
                loop {
                    let at = self.peek().clone();
                    // aggregate?
                    if let (true, Tok::Ident(a), Tok::LParen) = (head, &at.tok, self.peek_at(1).clone()) {
                        if let Some(kind) = agg_kind(a) {
                            self.next();
                            self.next();
                            let vt = self.next();
                            let var = match vt.tok {
                                Tok::Var(ref v) => self.var(v),
                                ref o => {
                                    return Err(Diag::new(
                                        vt.line,
                                        vt.col,
                                        format!("aggregate argument must be a variable, found {}", describe(o)),
                                    ))
                                }
                            };
                            self.expect(Tok::RParen, "')'")?;
                            if agg.is_some() {
                                return Err(Diag::new(at.line, at.col, "at most one aggregate per rule head"));
                            }
                            agg = Some(Agg { pos: args.len(), kind, var });
                            args.push(Expr::Const(Val::Int(0)));
                            if self.peek().tok == Tok::Comma {
                                self.next();
                                continue;
                            }
                            break;
                        }
                    }
                    let e = self.parse_expr()?;
                    if !head && !e.is_simple() {
                        return Err(Diag::new(
                            at.line,
                            at.col,
                            "arithmetic is not allowed inside a body atom; bind it first with `V = expr`",
                        ));
                    }
                    args.push(e);
                    if self.peek().tok == Tok::Comma {
                        self.next();
                    } else {
                        break;
                    }
                }
            }
            self.expect(Tok::RParen, "')'")?;
        }
        let pred = self.prog.pred(&name, args.len());
        Ok((Atom { pred, args }, agg))
    }

    fn parse_lit(&mut self) -> Result<Lit, Diag> {
        match &self.peek().tok {
            Tok::Bang => {
                self.next();
                let (a, _) = self.parse_atom(false)?;
                return Ok(Lit::Neg(a));
            }
            Tok::Ident(s) if s == "not" && matches!(self.peek_at(1), Tok::Ident(_)) => {
                self.next();
                let (a, _) = self.parse_atom(false)?;
                return Ok(Lit::Neg(a));
            }
            _ => {}
        }
        // atom iff identifier not followed by a comparison/arith operator
        if let Tok::Ident(_) = self.peek().tok {
            let after = self.peek_at(1).clone();
            let is_expr = matches!(
                after,
                Tok::Cmp(_) | Tok::Plus | Tok::Minus | Tok::Star | Tok::Slash
            ) || matches!(&after, Tok::Ident(m) if m == "mod");
            if !is_expr {
                let (a, _) = self.parse_atom(false)?;
                return Ok(Lit::Pos(a));
            }
        }
        let l = self.parse_expr()?;
        let op = match self.peek().tok {
            Tok::Cmp(op) => op,
            _ => return self.err(format!("expected a comparison operator, found {}", describe(&self.peek().tok))),
        };
        self.next();
        let r = self.parse_expr()?;
        Ok(Lit::Cmp(op, l, r))
    }

    fn parse_clause(&mut self) -> Result<(), Diag> {
        self.vars.clear();
        self.var_names.clear();
        let start = self.peek().clone();
        if start.tok == Tok::Query {
            self.next();
            let (a, _) = self.parse_atom(false)?;
            self.expect(Tok::Dot, "'.'")?;
            let names = std::mem::take(&mut self.var_names);
            self.prog.queries.push((a, names));
            return Ok(());
        }
        let (head, agg) = self.parse_atom(true)?;
        let mut body = Vec::new();
        if self.peek().tok == Tok::Neck {
            self.next();
            loop {
                body.push(self.parse_lit()?);
                if self.peek().tok == Tok::Comma {
                    self.next();
                } else {
                    break;
                }
            }
        }
        self.expect(Tok::Dot, "'.' at end of clause")?;
        if body.is_empty() {
            // a fact
            if agg.is_some() {
                return Err(Diag::new(start.line, start.col, "a fact cannot contain an aggregate"));
            }
            let mut vals = Vec::new();
            for e in &head.args {
                match e {
                    Expr::Const(v) => vals.push(*v),
                    _ => {
                        return Err(Diag::new(
                            start.line,
                            start.col,
                            "facts must be ground constants (no variables or arithmetic); did you forget ':-'?",
                        ))
                    }
                }
            }
            self.prog.facts.push((head.pred, vals));
        } else {
            let names = std::mem::take(&mut self.var_names);
            self.prog.rules.push(Rule { head, agg, body, var_names: names, line: start.line });
        }
        Ok(())
    }
}

fn describe(t: &Tok) -> String {
    match t {
        Tok::Ident(s) => format!("'{}'", s),
        Tok::Var(s) => format!("variable {}", s),
        Tok::Int(i) => format!("number {}", i),
        Tok::Str(s) => format!("string \"{}\"", s),
        Tok::LParen => "'('".into(),
        Tok::RParen => "')'".into(),
        Tok::Comma => "','".into(),
        Tok::Dot => "'.'".into(),
        Tok::Neck => "':-'".into(),
        Tok::Query => "'?-'".into(),
        Tok::Cmp(op) => format!("'{}'", cmp_str(*op)),
        Tok::Plus => "'+'".into(),
        Tok::Minus => "'-'".into(),
        Tok::Star => "'*'".into(),
        Tok::Slash => "'/'".into(),
        Tok::Bang => "'!'".into(),
        Tok::Eof => "end of input".into(),
    }
}

/// Parse `src` into (a fresh) program.
pub fn parse(src: &str) -> Result<Program, Diag> {
    let mut prog = Program::default();
    parse_into(&mut prog, src)?;
    Ok(prog)
}

/// Parse and append to an existing program (used by the REPL).
pub fn parse_into(prog: &mut Program, src: &str) -> Result<(), Diag> {
    let toks = lex(src)?;
    let mut p = Parser { toks, pos: 0, prog, vars: HashMap::new(), var_names: Vec::new(), depth: 0 };
    while p.peek().tok != Tok::Eof {
        p.parse_clause()?;
    }
    Ok(())
}
