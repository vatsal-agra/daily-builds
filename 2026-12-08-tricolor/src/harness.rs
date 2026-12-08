//! Differential-testing harness: run a program on a collector in lockstep with the oracle.
use crate::gc::*;
use crate::oracle::NoGc;
use crate::prog::*;
use crate::registry::{build, BuildOpts};

/// Visit every executed op (loops expanded).
pub fn for_each_op(prog: &[Op], f: &mut dyn FnMut(&Op)) {
    for op in prog {
        match op {
            Op::Repeat(n, b) => {
                for _ in 0..*n {
                    for_each_op(b, f);
                }
            }
            o => f(o),
        }
    }
}

/// Maximum live words (oracle-exact, sampled every 8 ops and at the end) over a run.
pub fn oracle_peak(prog: &[Op]) -> usize {
    let mut o = NoGc::new();
    let (mut n, mut peak) = (0u64, 0usize);
    for_each_op(prog, &mut |op| {
        let _ = apply(&mut o, op);
        n += 1;
        if n % 8 == 0 {
            peak = peak.max(o.live_words());
        }
    });
    peak.max(o.live_words())
}

/// Heap budget (words) that comfortably fits a program for every collector.
pub fn suggest_heap(prog: &[Op]) -> usize {
    (oracle_peak(prog) * 4 + 1024).max(2048)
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
}
impl Default for DiffOpts {
    fn default() -> Self {
        DiffOpts { verify_every: 0, compare_every: 0, stress: false, quota: 0 }
    }
}

/// Run `prog` on collector `name`; verification and oracle comparisons per `opts`.
/// The final snapshot is *always* compared with the oracle.
pub fn differential(prog: &[Op], name: &str, heap: usize, opts: &DiffOpts) -> Result<Outcome, String> {
    let mut c = build(name, heap, BuildOpts { stress: opts.stress, quota: opts.quota })?;
    let mut oracle = NoGc::new();
    let mut m = Machine::new(&mut *c);
    m.oracle = Some(&mut oracle);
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
