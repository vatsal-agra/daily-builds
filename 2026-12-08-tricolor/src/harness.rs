//! Differential-testing harness: run a program on a collector in lockstep with the oracle.
use crate::gc::*;
use crate::value::obj_words;
use crate::oracle::NoGc;
use crate::prog::*;
use crate::registry::{build, BuildOpts};

/// Visit every executed op (loops expanded) until `f` returns false. `f(None)` is a loop-iteration
/// tick, so even an empty-bodied loop is visible to a budget.
pub fn for_each_op(prog: &[Op], f: &mut dyn FnMut(Option<&Op>) -> bool) -> bool {
    for op in prog {
        match op {
            Op::Repeat(n, b) => {
                for _ in 0..*n {
                    if !f(None) || !for_each_op(b, f) {
                        return false;
                    }
                }
            }
            o => {
                if !f(Some(o)) {
                    return false;
                }
            }
        }
    }
    true
}

/// Number of ops a program executes (saturating; loop iterations count as one op each too).
pub fn count_ops(prog: &[Op]) -> u64 {
    prog.iter()
        .map(|op| match op {
            Op::Repeat(n, b) => n.saturating_mul(count_ops(b).saturating_add(1)),
            _ => 1,
        })
        .fold(0u64, |a, b| a.saturating_add(b))
}

/// Upper bound on live words over a run. Live size is sampled adaptively (every max(8, live/64)
/// ops — an exact BFS per op would be quadratic) and padded by the most the live set can grow
/// between samples (one object of up to 2^20 fields per op is impossible to bound cheaply, so the
/// pad uses the largest `new` in the program).
pub fn oracle_peak(prog: &[Op], max_ops: u64) -> usize {
    let mut max_new = 2usize;
    for_each_static(prog, &mut |op| {
        if let Op::New { n, .. } = op {
            max_new = max_new.max(obj_words(*n));
        }
    });
    let mut o = NoGc::new();
    let (mut n, mut peak, mut next, mut interval) = (0u64, 0usize, 8u64, 8u64);
    for_each_op(prog, &mut |op| {
        n += 1;
        if n > max_ops {
            return false;
        }
        let op = match op {
            Some(op) => op,
            None => return true,
        };
        let _ = apply(&mut o, op);
        if n >= next {
            let live = o.live_words();
            peak = peak.max(live + interval as usize * max_new);
            interval = (live as u64 / 64).max(8);
            next = n + interval;
        }
        true
    });
    peak.max(o.live_words())
}

fn for_each_static(prog: &[Op], f: &mut dyn FnMut(&Op)) {
    for op in prog {
        match op {
            Op::Repeat(_, b) => for_each_static(b, f),
            o => f(o),
        }
    }
}

/// Heap budget (words) that comfortably fits a program for every collector.
pub fn suggest_heap(prog: &[Op], max_ops: u64) -> usize {
    (oracle_peak(prog, max_ops) * 4 + 1024).clamp(2048, crate::registry::MAX_HEAP_WORDS)
}

#[derive(Debug)]
pub struct Outcome {
    pub collector: String,
    pub ops: u64,
    pub skipped: u64,
    pub digest: u64,
    pub live_objects: usize,
    pub live_words: usize,
    pub error: Option<String>,
    pub stats: Stats,
}

pub struct DiffOpts {
    pub verify_every: u64,
    pub compare_every: u64,
    pub stress: bool,
    pub quota: usize,
    pub trigger: usize,
    pub max_ops: u64,
}
impl Default for DiffOpts {
    fn default() -> Self {
        DiffOpts { verify_every: 0, compare_every: 0, stress: false, quota: 0, trigger: 0, max_ops: 400_000_000 }
    }
}

/// Run `prog` on collector `name`; verification and oracle comparisons per `opts`.
/// The final snapshot is *always* compared with the oracle.
pub fn differential(prog: &[Op], name: &str, heap: usize, opts: &DiffOpts) -> Result<Outcome, String> {
    let mut c = build(name, heap, BuildOpts { stress: opts.stress, quota: opts.quota, trigger: opts.trigger })?;
    let mut oracle = NoGc::new();
    let mut m = Machine::new(&mut *c);
    m.oracle = Some(&mut oracle);
    m.max_ops = opts.max_ops;
    m.opts = RunOpts { verify_every: opts.verify_every, compare_every: opts.compare_every };
    let mut error = m.run(prog).err().map(|e| e.to_string());
    if error.is_none() {
        let at = m.ops;
        if let Err(e) = m.compare(at) {
            error = Some(e.to_string());
        }
    }
    let ops = m.ops;
    let skipped = m.skipped;
    if error.is_none() {
        if let Err(e) = m.c.verify() {
            error = Some(format!("final heap verification failed: {}", e));
        }
    }
    let snap = snapshot(&*c);
    Ok(Outcome {
        collector: c.name(),
        ops,
        skipped,
        digest: snap.digest(),
        live_objects: snap.live_objects(),
        live_words: snap.live_words(),
        error,
        stats: c.stats().clone(),
    })
}
