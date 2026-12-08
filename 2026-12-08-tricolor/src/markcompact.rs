//! Sliding mark-compact (Lisp-2 style, three passes after marking): compute forwarding addresses,
//! rewrite every pointer, slide objects down. Preserves allocation order and leaves zero
//! fragmentation, at the price of touching the whole heap several times per collection.
//!
//! The forwarding address lives in header bits 36..63 (heap is limited to 2^28 words).
use crate::gc::*;
use crate::value::*;
use crate::verify::*;

const CF_SHIFT: u64 = 36;

#[inline]
fn cfwd(h: u64) -> usize {
    (h >> CF_SHIFT) as usize
}
#[inline]
fn set_cfwd(h: u64, a: usize) -> u64 {
    (h & ((1 << CF_SHIFT) - 1)) | ((a as u64) << CF_SHIFT)
}

pub struct MarkCompact {
    pub w: Vec<u64>,
    pub regs: Vec<Value>,
    lo: usize,
    hi: usize,
    bump: usize,
    pub stats: Stats,
    pub stress: bool,
    stack: Vec<usize>,
}

impl MarkCompact {
    pub fn new(words: usize) -> MarkCompact {
        MarkCompact {
            w: vec![0u64; words + 1],
            regs: vec![NULL; NREGS],
            lo: 1,
            hi: words + 1,
            bump: 1,
            stats: Stats::default(),
            stress: false,
            stack: vec![],
        }
    }
}

impl Collector for MarkCompact {
    fn name(&self) -> String {
        "mc".into()
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        let need = obj_words(nf);
        if self.stress {
            self.collect();
        }
        if self.bump + need > self.hi {
            self.collect();
            if self.bump + need > self.hi {
                return Err(Oom);
            }
        }
        self.stats.allocs += 1;
        self.stats.alloc_words += need as u64;
        let a = self.bump;
        self.bump += need;
        init_object(&mut self.w, a, nf, need, WHITE);
        self.stats.peak_used = self.stats.peak_used.max(self.bump - self.lo);
        Ok(Value::r#ref(a))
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
        // pass 1: forwarding addresses
        let mut p = self.lo;
        let mut dst = self.lo;
        while p < self.bump {
            let h = self.w[p];
            let sz = obj_words(h_nf(h));
            if h_color(h) == BLACK {
                self.w[p] = set_cfwd(h, dst);
                dst += sz;
            }
            p += sz;
            work += 1;
        }
        // pass 2: rewrite pointers (registers + fields of live objects)
        for i in 0..self.regs.len() {
            let v = self.regs[i];
            if v.is_ref() {
                self.regs[i] = Value::r#ref(cfwd(self.w[v.idx()]));
            }
        }
        let mut p = self.lo;
        while p < self.bump {
            let h = self.w[p];
            let nf = h_nf(h);
            if h_color(h) == BLACK {
                for k in 0..nf {
                    let v = Value(self.w[p + 1 + k]);
                    if v.is_ref() {
                        self.w[p + 1 + k] = Value::r#ref(cfwd(self.w[v.idx()])).0;
                    }
                }
            }
            p += obj_words(nf);
            work += 1;
        }
        // pass 3: slide (address order guarantees no live data is overwritten)
        let mut p = self.lo;
        while p < self.bump {
            let h = self.w[p];
            let sz = obj_words(h_nf(h));
            if h_color(h) == BLACK {
                let to = cfwd(h);
                self.w.copy_within(p..p + sz, to);
                self.w[to] = h_set_color(self.w[to] & ((1 << CF_SHIFT) - 1), WHITE);
                work += sz as u64;
            }
            p += sz;
        }
        for x in &mut self.w[dst..self.bump] {
            *x = 0;
        }
        self.bump = dst;
        self.stats.cycles += 1;
        self.stats.record(Pause { kind: "compact", work, ns: t.ns(), at_alloc: self.stats.allocs });
    }
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        let r = Region { name: "mc", lo: self.lo, hi: self.bump, free: None };
        verify_regions(&self.w, &self.regs, &[r], false, &|_, _| false).map(|_| ())
    }
    fn used_words(&self) -> usize {
        self.bump - self.lo
    }
    fn capacity_words(&self) -> usize {
        self.hi - self.lo
    }
    fn heap_map(&self, n: usize) -> Vec<u8> {
        occupancy_map(&self.w, &[(self.lo, self.bump)], self.lo, self.hi, n)
    }
}
