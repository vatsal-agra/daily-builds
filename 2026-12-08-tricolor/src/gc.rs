//! The collector interface, statistics, and marking helpers shared by several collectors.
use crate::value::*;
use std::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Oom;
impl std::fmt::Display for Oom {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "out of memory")
    }
}

#[derive(Debug, Clone)]
pub struct Pause {
    pub kind: &'static str,
    /// words marked/copied/swept — a machine-independent measure of the work done in this pause
    pub work: u64,
    pub ns: u64,
    /// when it happened, in mutator allocation count (x-axis for timelines)
    pub at_alloc: u64,
}

#[derive(Debug, Clone, Default)]
pub struct Stats {
    pub allocs: u64,
    pub alloc_words: u64,
    /// first `PAUSE_CAP` pauses kept verbatim for timelines; aggregates below cover all of them
    pub pauses: Vec<Pause>,
    pub n_pauses: u64,
    pub agg_max_ns: u64,
    pub agg_max_work: u64,
    pub agg_tot_ns: u64,
    pub agg_tot_work: u64,
    /// log2 histogram of pause work (bucket b = work in [2^b, 2^(b+1)))
    pub work_hist: [u64; 32],
    pub barrier_calls: u64,
    pub barrier_hits: u64,
    pub peak_used: usize,
    pub cycles: u64,
}

pub const PAUSE_CAP: usize = 20_000;

impl Stats {
    pub fn record(&mut self, p: Pause) {
        self.n_pauses += 1;
        self.agg_max_ns = self.agg_max_ns.max(p.ns);
        self.agg_max_work = self.agg_max_work.max(p.work);
        self.agg_tot_ns += p.ns;
        self.agg_tot_work += p.work;
        let b = (64 - p.work.max(1).leading_zeros() as usize - 1).min(31);
        self.work_hist[b] += 1;
        if self.pauses.len() < PAUSE_CAP {
            self.pauses.push(p);
        }
    }
    pub fn max_pause_ns(&self) -> u64 {
        self.agg_max_ns
    }
    pub fn max_pause_work(&self) -> u64 {
        self.agg_max_work
    }
    pub fn total_pause_ns(&self) -> u64 {
        self.agg_tot_ns
    }
    pub fn total_work(&self) -> u64 {
        self.agg_tot_work
    }
}

pub const NREGS: usize = 8;

pub trait Collector {
    fn name(&self) -> String;
    /// Allocate an object with `nf` null fields. May run a collection.
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom>;
    fn nfields(&self, o: Value) -> usize;
    fn read(&self, o: Value, i: usize) -> Value;
    /// Heap store *with the collector's write barrier*.
    fn write(&mut self, o: Value, i: usize, v: Value);
    fn reg(&self, r: usize) -> Value;
    fn set_reg(&mut self, r: usize, v: Value);
    /// Force a complete collection.
    fn collect(&mut self);
    /// Called by the interpreter between every mutator op (incremental collectors use it).
    fn step(&mut self) {}
    fn stats(&self) -> &Stats;
    /// Structural verification of raw memory (and collector-specific invariants).
    fn verify(&self) -> Result<(), String>;
    fn used_words(&self) -> usize;
    fn capacity_words(&self) -> usize;
    /// Coarse occupancy map for visualisation: `n` buckets, each 0..=255 (fraction of words in use).
    fn heap_map(&self, n: usize) -> Vec<u8>;
}

/// Wall-clock timer for pauses.
pub struct Timer(Instant);
impl Timer {
    pub fn start() -> Timer {
        Timer(Instant::now())
    }
    pub fn ns(&self) -> u64 {
        self.0.elapsed().as_nanos() as u64
    }
}

/// Non-incremental tri-colour mark: everything reachable from `roots` is painted BLACK.
/// `stack` is reused scratch. Returns words marked.
pub fn mark_from(w: &mut [u64], roots: &[Value], stack: &mut Vec<usize>) -> u64 {
    stack.clear();
    let mut work = 0u64;
    for r in roots {
        if r.is_ref() {
            shade_push(w, r.idx(), stack);
        }
    }
    while let Some(o) = stack.pop() {
        let nf = h_nf(w[o]);
        work += obj_words(nf) as u64;
        for i in 0..nf {
            let v = Value(w[o + 1 + i]);
            if v.is_ref() {
                shade_push(w, v.idx(), stack);
            }
        }
    }
    work
}

#[inline]
fn shade_push(w: &mut [u64], idx: usize, stack: &mut Vec<usize>) {
    let h = w[idx];
    if h_color(h) == WHITE {
        w[idx] = h_set_color(h, BLACK);
        stack.push(idx);
    }
}

/// Initialise a freshly allocated block: header + null fields.
pub fn init_object(w: &mut [u64], addr: usize, nf: usize, taken: usize, color: u64) {
    let need = obj_words(nf);
    let mut h = mk_header(nf);
    if taken > need {
        h |= PAD;
    }
    w[addr] = h_set_color(h, color);
    for x in &mut w[addr + 1..addr + taken] {
        *x = 0;
    }
}

/// Occupancy buckets from a linear walk of `[lo,hi)`; free blocks count as empty.
pub fn occupancy_map(w: &[u64], regions: &[(usize, usize)], total_lo: usize, total_hi: usize, n: usize) -> Vec<u8> {
    let span = (total_hi - total_lo).max(1);
    let mut used = vec![0usize; n];
    let mut cap = vec![0usize; n];
    for i in total_lo..total_hi {
        let b = ((i - total_lo) * n / span).min(n - 1);
        cap[b] += 1;
    }
    for &(lo, hi) in regions {
        let mut p = lo;
        while p < hi {
            let h = w[p];
            let sz = block_words(h).max(1);
            if !h_is_free(h) {
                for i in p..(p + sz).min(hi) {
                    let b = ((i - total_lo) * n / span).min(n - 1);
                    used[b] += 1;
                }
            }
            p += sz;
        }
    }
    (0..n).map(|b| if cap[b] == 0 { 0 } else { (used[b] * 255 / cap[b]) as u8 }).collect()
}
