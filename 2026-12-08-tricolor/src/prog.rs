//! The mutator machine: ops, script parser/printer, interpreter, canonical snapshot + digest.
use crate::gc::*;
use crate::value::*;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Op {
    New { d: usize, n: usize },
    Int { d: usize, k: i64 },
    Null { d: usize },
    Mov { d: usize, s: usize },
    /// o[i] = s   (index taken modulo the object's field count; no-op if o is not an object)
    Set { o: usize, i: usize, s: usize },
    SetInt { o: usize, i: usize, k: i64 },
    /// d = o[i]  (null if o is not an object)
    Get { d: usize, o: usize, i: usize },
    Gc,
    Repeat(u64, Vec<Op>),
}

// ---------------------------------------------------------------------------------- parsing
pub fn parse(src: &str) -> Result<Vec<Op>, String> {
    let mut stack: Vec<(u64, Vec<Op>, usize)> = vec![];
    let mut cur: Vec<Op> = vec![];
    for (ln, raw) in src.lines().enumerate() {
        let ln = ln + 1;
        let line = raw.split('#').next().unwrap().trim();
        if line.is_empty() {
            continue;
        }
        let e = |m: &str| format!("line {}: {}", ln, m);
        let toks: Vec<&str> = line.split_whitespace().collect();
        match toks[0] {
            "repeat" => {
                if toks.len() != 3 || toks[2] != "{" {
                    return Err(e("expected `repeat N {`"));
                }
                let n: u64 = toks[1].parse().map_err(|_| e("bad repeat count"))?;
                stack.push((n, std::mem::take(&mut cur), ln));
            }
            "}" => {
                if toks.len() != 1 {
                    return Err(e("stray tokens after `}`"));
                }
                let (n, outer, _) = stack.pop().ok_or_else(|| e("unmatched `}`"))?;
                let body = std::mem::replace(&mut cur, outer);
                cur.push(Op::Repeat(n, body));
            }
            "new" => {
                need(&toks, 3, &e)?;
                let n: usize = toks[2].parse().map_err(|_| e("bad field count"))?;
                if n > 1 << 20 {
                    return Err(e("object too large (max 1048576 fields)"));
                }
                cur.push(Op::New { d: reg(toks[1], &e)?, n });
            }
            "int" => {
                need(&toks, 3, &e)?;
                cur.push(Op::Int { d: reg(toks[1], &e)?, k: int(toks[2], &e)? });
            }
            "null" => {
                need(&toks, 2, &e)?;
                cur.push(Op::Null { d: reg(toks[1], &e)? });
            }
            "mov" => {
                need(&toks, 3, &e)?;
                cur.push(Op::Mov { d: reg(toks[1], &e)?, s: reg(toks[2], &e)? });
            }
            "set" => {
                need(&toks, 3, &e)?;
                let (o, i) = slot(toks[1], &e)?;
                cur.push(Op::Set { o, i, s: reg(toks[2], &e)? });
            }
            "seti" => {
                need(&toks, 3, &e)?;
                let (o, i) = slot(toks[1], &e)?;
                cur.push(Op::SetInt { o, i, k: int(toks[2], &e)? });
            }
            "get" => {
                need(&toks, 3, &e)?;
                let (o, i) = slot(toks[2], &e)?;
                cur.push(Op::Get { d: reg(toks[1], &e)?, o, i });
            }
            "gc" => {
                need(&toks, 1, &e)?;
                cur.push(Op::Gc);
            }
            other => return Err(e(&format!("unknown op `{}`", other))),
        }
    }
    if let Some((_, _, ln)) = stack.last() {
        return Err(format!("line {}: `repeat` block is never closed", ln));
    }
    Ok(cur)
}

pub const INT_MIN: i64 = -(1 << 62);
pub const INT_MAX: i64 = (1 << 62) - 1;
fn int(t: &str, e: &dyn Fn(&str) -> String) -> Result<i64, String> {
    let k: i64 = t.parse().map_err(|_| e(&format!("bad integer `{}`", t)))?;
    if !(INT_MIN..=INT_MAX).contains(&k) {
        return Err(e(&format!("integer {} outside the 63-bit tagged range [{}, {}]", k, INT_MIN, INT_MAX)));
    }
    Ok(k)
}
fn need(t: &[&str], n: usize, e: &dyn Fn(&str) -> String) -> Result<(), String> {
    if t.len() != n {
        Err(e(&format!("`{}` takes {} operand(s), got {}", t[0], n - 1, t.len() - 1)))
    } else {
        Ok(())
    }
}
fn reg(t: &str, e: &dyn Fn(&str) -> String) -> Result<usize, String> {
    let n = t.strip_prefix('r').and_then(|x| x.parse::<usize>().ok());
    match n {
        Some(n) if n < NREGS => Ok(n),
        _ => Err(e(&format!("bad register `{}` (r0..r{})", t, NREGS - 1))),
    }
}
fn slot(t: &str, e: &dyn Fn(&str) -> String) -> Result<(usize, usize), String> {
    let (r, rest) = t.split_once('[').ok_or_else(|| e(&format!("expected rN[i], got `{}`", t)))?;
    let idx = rest.strip_suffix(']').ok_or_else(|| e("missing `]`"))?;
    Ok((reg(r, e)?, idx.parse().map_err(|_| e("bad field index"))?))
}

pub fn print(ops: &[Op]) -> String {
    let mut s = String::new();
    fn go(ops: &[Op], ind: usize, s: &mut String) {
        let pad = "  ".repeat(ind);
        for op in ops {
            match op {
                Op::New { d, n } => s.push_str(&format!("{}new r{} {}\n", pad, d, n)),
                Op::Int { d, k } => s.push_str(&format!("{}int r{} {}\n", pad, d, k)),
                Op::Null { d } => s.push_str(&format!("{}null r{}\n", pad, d)),
                Op::Mov { d, s: sr } => s.push_str(&format!("{}mov r{} r{}\n", pad, d, sr)),
                Op::Set { o, i, s: sr } => s.push_str(&format!("{}set r{}[{}] r{}\n", pad, o, i, sr)),
                Op::SetInt { o, i, k } => s.push_str(&format!("{}seti r{}[{}] {}\n", pad, o, i, k)),
                Op::Get { d, o, i } => s.push_str(&format!("{}get r{} r{}[{}]\n", pad, d, o, i)),
                Op::Gc => s.push_str(&format!("{}gc\n", pad)),
                Op::Repeat(n, b) => {
                    s.push_str(&format!("{}repeat {} {{\n", pad, n));
                    go(b, ind + 1, s);
                    s.push_str(&format!("{}}}\n", pad));
                }
            }
        }
    }
    go(ops, 0, &mut s);
    s
}

// ------------------------------------------------------------------------------ interpreter
#[derive(Debug)]
pub enum RunError {
    Oom { at_op: u64 },
    Verify { at_op: u64, msg: String },
    Mismatch { at_op: u64, msg: String },
    Budget { limit: u64 },
}
impl std::fmt::Display for RunError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RunError::Oom { at_op } => write!(f, "out of memory at op {}", at_op),
            RunError::Verify { at_op, msg } => write!(f, "heap verification failed at op {}: {}", at_op, msg),
            RunError::Budget { limit } => write!(f, "op budget of {} exceeded (runaway loop? raise --max-ops)", limit),
            RunError::Mismatch { at_op, msg } => write!(f, "state diverged from oracle at op {}: {}", at_op, msg),
        }
    }
}

#[derive(Default)]
pub struct RunOpts {
    /// run `Collector::verify` every N ops (0 = never)
    pub verify_every: u64,
    /// compare canonical snapshot with an oracle every N ops (0 = never); needs `oracle`
    pub compare_every: u64,
}

pub struct Machine<'a> {
    pub c: &'a mut dyn Collector,
    pub oracle: Option<&'a mut dyn Collector>,
    pub opts: RunOpts,
    pub ops: u64,
    pub skipped: u64,
    pub iters: u64,
    pub max_ops: u64,
    /// record a `heap_map(sample_buckets)` every N ops (0 = off)
    pub sample_every: u64,
    pub sample_buckets: usize,
    pub samples: Vec<Vec<u8>>,
}

impl<'a> Machine<'a> {
    pub fn new(c: &'a mut dyn Collector) -> Machine<'a> {
        Machine { c, oracle: None, opts: RunOpts::default(), ops: 0, skipped: 0, iters: 0, max_ops: u64::MAX, sample_every: 0, sample_buckets: 64, samples: vec![] }
    }
    pub fn run(&mut self, prog: &[Op]) -> Result<(), RunError> {
        for op in prog {
            self.exec(op)?;
        }
        Ok(())
    }
    fn exec(&mut self, op: &Op) -> Result<(), RunError> {
        if let Op::Repeat(n, body) = op {
            for _ in 0..*n {
                self.iters += 1;
                if self.ops + self.iters > self.max_ops {
                    return Err(RunError::Budget { limit: self.max_ops });
                }
                for b in body {
                    self.exec(b)?;
                }
            }
            return Ok(());
        }
        self.ops += 1;
        if self.ops + self.iters > self.max_ops {
            return Err(RunError::Budget { limit: self.max_ops });
        }
        let at = self.ops;
        if let Some(o) = self.oracle.as_deref_mut() {
            if apply(o, op).is_err() {
                unreachable!("oracle never runs out of memory");
            }
        }
        let skipped = apply(self.c, op).map_err(|_| RunError::Oom { at_op: at })?;
        self.skipped += skipped as u64;
        self.c.step();
        if self.sample_every > 0 && at % self.sample_every == 0 {
            self.samples.push(self.c.heap_map(self.sample_buckets));
        }
        if self.opts.verify_every > 0 && at % self.opts.verify_every == 0 {
            self.c.verify().map_err(|msg| RunError::Verify { at_op: at, msg })?;
        }
        if self.opts.compare_every > 0 && at % self.opts.compare_every == 0 {
            self.compare(at)?;
        }
        Ok(())
    }
    pub fn compare(&mut self, at: u64) -> Result<(), RunError> {
        if let Some(o) = self.oracle.as_deref() {
            let a = snapshot(&*self.c);
            let b = snapshot(o);
            if a != b {
                return Err(RunError::Mismatch { at_op: at, msg: a.diff(&b) });
            }
        }
        Ok(())
    }
}

/// Apply one non-loop op. Returns Ok(true) if the op was a semantic no-op (bad operand type).
pub fn apply(c: &mut dyn Collector, op: &Op) -> Result<bool, Oom> {
    match *op {
        Op::New { d, n } => {
            let v = c.alloc(n)?;
            c.set_reg(d, v);
        }
        Op::Int { d, k } => c.set_reg(d, Value::int(k)),
        Op::Null { d } => c.set_reg(d, NULL),
        Op::Mov { d, s } => {
            let v = c.reg(s);
            c.set_reg(d, v)
        }
        Op::Set { o, i, s } => {
            let ov = c.reg(o);
            if !ov.is_ref() {
                return Ok(true);
            }
            let nf = c.nfields(ov);
            if nf == 0 {
                return Ok(true);
            }
            let v = c.reg(s);
            c.write(ov, i % nf, v);
        }
        Op::SetInt { o, i, k } => {
            let ov = c.reg(o);
            if !ov.is_ref() {
                return Ok(true);
            }
            let nf = c.nfields(ov);
            if nf == 0 {
                return Ok(true);
            }
            c.write(ov, i % nf, Value::int(k));
        }
        Op::Get { d, o, i } => {
            let ov = c.reg(o);
            let mut skipped = false;
            let v = if ov.is_ref() && c.nfields(ov) > 0 {
                let nf = c.nfields(ov);
                c.read(ov, i % nf)
            } else {
                skipped = true;
                NULL
            };
            c.set_reg(d, v);
            return Ok(skipped);
        }
        Op::Gc => c.collect(),
        Op::Repeat(..) => unreachable!(),
    }
    Ok(false)
}

// ---------------------------------------------------------------------------------- snapshot
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SV {
    Null,
    Int(i64),
    Ref(usize),
}

/// Address-independent canonical form of everything reachable from the registers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub regs: Vec<SV>,
    pub objs: Vec<Vec<SV>>,
}

pub fn snapshot(c: &dyn Collector) -> Snapshot {
    let mut ids: HashMap<usize, usize> = HashMap::new();
    let mut order: Vec<Value> = vec![];
    let canon = |v: Value, ids: &mut HashMap<usize, usize>, order: &mut Vec<Value>| -> SV {
        if v.is_null() {
            SV::Null
        } else if v.is_int() {
            SV::Int(v.as_int())
        } else {
            let n = ids.len();
            let id = *ids.entry(v.idx()).or_insert_with(|| {
                order.push(v);
                n
            });
            SV::Ref(id)
        }
    };
    let regs: Vec<SV> = (0..NREGS).map(|r| canon(c.reg(r), &mut ids, &mut order)).collect();
    let mut objs = vec![];
    let mut i = 0;
    while i < order.len() {
        let o = order[i];
        let nf = c.nfields(o);
        let fs: Vec<SV> = (0..nf).map(|k| canon(c.read(o, k), &mut ids, &mut order)).collect();
        objs.push(fs);
        i += 1;
    }
    Snapshot { regs, objs }
}

impl Snapshot {
    pub fn digest(&self) -> u64 {
        let mut h: u64 = 0xcbf29ce484222325;
        let mut feed = |x: u64| {
            for b in x.to_le_bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
        };
        let sv = |v: &SV| match v {
            SV::Null => 0u64,
            SV::Int(i) => (*i as u64).wrapping_mul(4).wrapping_add(1),
            SV::Ref(r) => (*r as u64).wrapping_mul(4).wrapping_add(2),
        };
        for r in &self.regs {
            feed(sv(r));
        }
        for o in &self.objs {
            feed(o.len() as u64 | 1 << 62);
            for f in o {
                feed(sv(f));
            }
        }
        h
    }
    pub fn live_objects(&self) -> usize {
        self.objs.len()
    }
    pub fn live_words(&self) -> usize {
        self.objs.iter().map(|o| obj_words(o.len())).sum()
    }
    pub fn diff(&self, other: &Snapshot) -> String {
        for (i, (a, b)) in self.regs.iter().zip(&other.regs).enumerate() {
            if a != b {
                return format!("register r{}: collector has {:?}, oracle has {:?}", i, a, b);
            }
        }
        if self.objs.len() != other.objs.len() {
            return format!(
                "reachable object count: collector has {}, oracle has {} (objects were lost or resurrected)",
                self.objs.len(),
                other.objs.len()
            );
        }
        for (i, (a, b)) in self.objs.iter().zip(&other.objs).enumerate() {
            if a != b {
                return format!("object #{}: collector has {:?}, oracle has {:?}", i, a, b);
            }
        }
        "identical".into()
    }
}
