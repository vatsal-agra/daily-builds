//! Stop-the-world, non-moving mark-sweep over a best-fit free-space manager.
use crate::gc::*;
use crate::space::FreeSpace;
use crate::value::*;
use crate::verify::*;

pub struct MarkSweep {
    pub w: Vec<u64>,
    pub regs: Vec<Value>,
    pub space: FreeSpace,
    pub stats: Stats,
    pub stress: bool,
    /// fault injection: sweep forgets to reset survivors' mark bit
    pub fault_keep_marks: bool,
    stack: Vec<usize>,
}

impl MarkSweep {
    pub fn new(words: usize) -> MarkSweep {
        let mut w = vec![0u64; words + 1];
        let space = FreeSpace::new(&mut w, 1, words + 1);
        MarkSweep { w, regs: vec![NULL; NREGS], space, stats: Stats::default(), stress: false, fault_keep_marks: false, stack: vec![] }
    }
    fn sweep(&mut self) -> u64 {
        let mut p = self.space.lo;
        let hi = self.space.hi;
        let mut work = 0;
        while p < hi {
            let h = self.w[p];
            let sz = block_words(h);
            work += 1;
            if h_is_free(h) {
                p += sz;
            } else if h_color(h) == BLACK {
                if !self.fault_keep_marks {
                    self.w[p] = h_set_color(h, WHITE);
                }
                p += sz;
            } else {
                p = self.space.free(&mut self.w, p, sz);
            }
        }
        work
    }
    fn try_alloc(&mut self, nf: usize) -> Option<Value> {
        let need = obj_words(nf);
        let (addr, taken) = self.space.alloc(&mut self.w, need)?;
        init_object(&mut self.w, addr, nf, taken, WHITE);
        Some(Value::r#ref(addr))
    }
    fn note_peak(&mut self) {
        let u = self.used_words();
        if u > self.stats.peak_used {
            self.stats.peak_used = u;
        }
    }
}

impl Collector for MarkSweep {
    fn name(&self) -> String {
        if self.fault_keep_marks { "ms-keepmarks".into() } else { "ms".into() }
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        if self.stress {
            self.collect();
        }
        self.stats.allocs += 1;
        self.stats.alloc_words += obj_words(nf) as u64;
        let v = match self.try_alloc(nf) {
            Some(v) => v,
            None => {
                self.collect();
                self.try_alloc(nf).ok_or(Oom)?
            }
        };
        self.note_peak();
        Ok(v)
    }
    fn nfields(&self, o: Value) -> usize {
        h_nf(self.w[o.idx()])
    }
    fn read(&self, o: Value, i: usize) -> Value {
        Value(self.w[o.idx() + 1 + i])
    }
    fn write(&mut self, o: Value, i: usize, v: Value) {
        self.w[o.idx() + 1 + i] = v.0;
    }
    fn reg(&self, r: usize) -> Value {
        self.regs[r]
    }
    fn set_reg(&mut self, r: usize, v: Value) {
        self.regs[r] = v;
    }
    fn collect(&mut self) {
        let t = Timer::start();
        let mut work = mark_from(&mut self.w, &self.regs, &mut self.stack);
        work += self.sweep();
        self.stats.cycles += 1;
        self.stats.record(Pause { kind: "full", work, ns: t.ns(), at_alloc: self.stats.allocs });
    }
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        let r = Region { name: "heap", lo: self.space.lo, hi: self.space.hi, free: Some(&self.space) };
        verify_regions(&self.w, &self.regs, &[r], false, &|_, _| false).map(|_| ())
    }
    fn used_words(&self) -> usize {
        self.space.capacity() - self.space.free_words()
    }
    fn capacity_words(&self) -> usize {
        self.space.capacity()
    }
    fn heap_map(&self, n: usize) -> Vec<u8> {
        occupancy_map(&self.w, &[(self.space.lo, self.space.hi)], self.space.lo, self.space.hi, n)
    }
}
