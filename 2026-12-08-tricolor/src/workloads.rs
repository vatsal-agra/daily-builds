//! Workload generators (they emit ordinary mutator programs) and the random program generator.
use crate::prog::Op;

/// xorshift64* — deterministic, dependency-free.
pub struct Rng(pub u64);
impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) ^ 0xD1B54A32D192ED03 | 1)
    }
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }
    pub fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
    pub fn chance(&mut self, pct: u64) -> bool {
        self.below(100) < pct
    }
}

pub const WORKLOADS: &[&str] = &["lists", "trees", "ring", "graph"];

pub fn workload(name: &str, n: u64, seed: u64) -> Result<Vec<Op>, String> {
    match name {
        "lists" => Ok(lists(n)),
        "trees" => Ok(trees(n)),
        "ring" => Ok(ring(n)),
        "graph" => Ok(random_program(seed, (n * 40) as usize, 8)),
        _ => Err(format!("unknown workload `{}` (choose from: {})", name, WORKLOADS.join(", "))),
    }
}

/// A long-lived linked list (n nodes) with heavy short-lived churn that occasionally links young
/// objects into the old list (the write-barrier stress case for generational/incremental GC).
pub fn lists(n: u64) -> Vec<Op> {
    use Op::*;
    let mut p = vec![
        Null { d: 0 },
        Repeat(n, vec![New { d: 1, n: 2 }, SetInt { o: 1, i: 0, k: 1 }, Set { o: 1, i: 1, s: 0 }, Mov { d: 0, s: 1 }]),
    ];
    let churn = vec![
        New { d: 2, n: 3 },
        Set { o: 2, i: 0, s: 0 },
        SetInt { o: 2, i: 1, k: 7 },
        New { d: 3, n: 2 },
        Set { o: 2, i: 2, s: 3 },
        Null { d: 2 },
        Null { d: 3 },
    ];
    p.push(Repeat(n * 20, churn));
    // splice young nodes into the old list head repeatedly
    p.push(Repeat(
        n * 5,
        vec![
            New { d: 4, n: 2 },
            SetInt { o: 4, i: 0, k: 9 },
            Set { o: 0, i: 0, s: 4 }, // old head now points at a young node (barrier!)
            Get { d: 5, o: 0, i: 1 },
            Mov { d: 6, s: 5 },
            Null { d: 4 },
        ],
    ));
    p.push(Gc);
    p
}

fn build_tree(level: usize, depth: usize, out: &mut Vec<Op>) {
    let r = level + 2;
    out.push(Op::New { d: r, n: 2 });
    out.push(Op::SetInt { o: r, i: 0, k: depth as i64 });
    if depth > 0 {
        for side in 0..2 {
            build_tree(level + 1, depth - 1, out);
            out.push(Op::Set { o: r, i: side, s: r + 1 });
        }
    }
}

/// Binary-trees style: one long-lived depth-5 tree plus many short-lived depth-3 trees.
pub fn trees(n: u64) -> Vec<Op> {
    let mut p = vec![];
    build_tree(0, 5, &mut p);
    p.push(Op::Mov { d: 0, s: 2 });
    let mut short = vec![];
    build_tree(0, 3, &mut short);
    short.push(Op::Mov { d: 1, s: 2 });
    p.push(Op::Repeat(n, short));
    // graft a fresh young subtree into the long-lived tree a few times
    let mut graft = vec![];
    build_tree(0, 2, &mut graft);
    graft.push(Op::Get { d: 7, o: 0, i: 0 });
    graft.push(Op::Set { o: 7, i: 1, s: 2 });
    p.push(Op::Repeat(n / 4 + 1, graft));
    p.push(Op::Gc);
    p
}

/// A 64-slot array overwritten round-robin: each pass replaces every element, so the old array
/// keeps receiving young pointers and the displaced elements become garbage.
pub fn ring(n: u64) -> Vec<Op> {
    use Op::*;
    let mut pass = vec![];
    for k in 0..64 {
        pass.push(New { d: 1, n: 3 });
        pass.push(SetInt { o: 1, i: 0, k });
        pass.push(Set { o: 1, i: 1, s: 2 }); // chain to the previously created node
        pass.push(Set { o: 0, i: k as usize, s: 1 });
        pass.push(Mov { d: 2, s: 1 });
        if k % 16 == 15 {
            pass.push(Null { d: 2 }); // break chains so garbage stays bounded
        }
    }
    vec![New { d: 0, n: 64 }, Repeat((n / 4).max(1), pass), Gc]
}

/// Random mutator program over `nregs` registers. Every op is well-defined for every state.
pub fn random_program(seed: u64, len: usize, nregs: usize) -> Vec<Op> {
    let mut r = Rng::new(seed);
    let nregs = nregs.clamp(1, 8) as u64;
    let mut ops = Vec::with_capacity(len);
    let reg = |r: &mut Rng| r.below(nregs) as usize;
    while ops.len() < len {
        // Structured idioms make long chains and "hide the pointer" moves — the exact mutator
        // behaviour that breaks collectors with missing barriers.
        let idiom = r.below(100);
        if idiom < 6 {
            // cons: new node linked onto an existing structure
            let (a, b) = (reg(&mut r), reg(&mut r));
            ops.push(Op::New { d: a, n: 2 + r.below(3) as usize });
            ops.push(Op::Set { o: a, i: 0, s: b });
            ops.push(Op::Mov { d: b, s: a });
            continue;
        }
        if idiom < 12 {
            // move a pointer: load from o[i], store into o2[j], then erase the original
            let (x, o, o2, t) = (reg(&mut r), reg(&mut r), reg(&mut r), reg(&mut r));
            let (i, j) = (r.below(80) as usize, r.below(80) as usize);
            ops.push(Op::Get { d: x, o, i });
            ops.push(Op::Set { o: o2, i: j, s: x });
            ops.push(Op::Null { d: t });
            ops.push(Op::Set { o, i, s: t });
            continue;
        }
        let roll = r.below(100);
        let op = match roll {
            0..=24 => {
                let n = if r.chance(3) { 20 + r.below(60) } else { r.below(7) } as usize;
                Op::New { d: reg(&mut r), n }
            }
            25..=28 => Op::Int { d: reg(&mut r), k: r.below(2000) as i64 - 1000 },
            29..=33 => Op::Null { d: reg(&mut r) },
            34..=43 => Op::Mov { d: reg(&mut r), s: reg(&mut r) },
            44..=63 => Op::Set { o: reg(&mut r), i: r.below(80) as usize, s: reg(&mut r) },
            64..=72 => Op::SetInt { o: reg(&mut r), i: r.below(80) as usize, k: r.below(100000) as i64 },
            73..=98 => Op::Get { d: reg(&mut r), o: reg(&mut r), i: r.below(80) as usize },
            _ => Op::Gc,
        };
        ops.push(op);
    }
    ops
}
