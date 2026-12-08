//! Cheney semispace copying collector (breadth-first, forwarding pointers).
use crate::gc::*;
use crate::value::*;
use crate::verify::*;

pub struct Semispace {
    pub w: Vec<u64>,
    pub regs: Vec<Value>,
    semi: usize,
    lo: usize,   // start of the active semispace
    bump: usize, // next free word in active semispace
    pub stats: Stats,
    pub stress: bool,
}

impl Semispace {
    /// `words` is the total budget; each semispace gets half.
    pub fn new(words: usize) -> Semispace {
        let semi = (words / 2).max(4);
        Semispace {
            w: vec![0u64; 1 + 2 * semi],
            regs: vec![NULL; NREGS],
            semi,
            lo: 1,
            bump: 1,
            stats: Stats::default(),
            stress: false,
        }
    }
    fn hi(&self) -> usize {
        self.lo + self.semi
    }
    fn other_lo(&self) -> usize {
        if self.lo == 1 {
            1 + self.semi
        } else {
            1
        }
    }
}

/// Copy `v` (if a ref in from-space) to `free`, leaving a forwarding header. Returns new value.
#[inline]
pub fn forward_to(w: &mut [u64], v: Value, free: &mut usize) -> Value {
    if !v.is_ref() {
        return v;
    }
    let idx = v.idx();
    let h = w[idx];
    if h_is_fwd(h) {
        return Value::r#ref(h_fwd_target(h));
    }
    let sz = obj_words(h_nf(h));
    let dst = *free;
    w.copy_within(idx..idx + sz, dst);
    w[dst] = h_set_color(w[dst], WHITE);
    w[idx] = mk_fwd(dst);
    *free += sz;
    Value::r#ref(dst)
}

impl Collector for Semispace {
    fn name(&self) -> String {
        "semi".into()
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        let need = obj_words(nf);
        if self.stress {
            self.collect();
        }
        if self.bump + need > self.hi() {
            self.collect();
            if self.bump + need > self.hi() {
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
        let to_lo = self.other_lo();
        let mut free = to_lo;
        for i in 0..self.regs.len() {
            let v = self.regs[i];
            self.regs[i] = forward_to(&mut self.w, v, &mut free);
        }
        let mut scan = to_lo;
        while scan < free {
            let nf = h_nf(self.w[scan]);
            for i in 0..nf {
                let v = Value(self.w[scan + 1 + i]);
                let nv = forward_to(&mut self.w, v, &mut free);
                self.w[scan + 1 + i] = nv.0;
            }
            scan += obj_words(nf);
        }
        let work = (free - to_lo) as u64;
        // scrub the old space so stale objects can never be confused for live ones
        let (olo, ohi) = (self.lo, self.hi());
        for x in &mut self.w[olo..ohi] {
            *x = 0;
        }
        self.lo = to_lo;
        self.bump = free;
        self.stats.cycles += 1;
        self.stats.record(Pause { kind: "full", work, ns: t.ns(), at_alloc: self.stats.allocs });
    }
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        let r = Region { name: "semispace", lo: self.lo, hi: self.bump, free: None };
        verify_regions(&self.w, &self.regs, &[r], false, &|_, _| false).map(|_| ())
    }
    fn used_words(&self) -> usize {
        self.bump - self.lo
    }
    fn capacity_words(&self) -> usize {
        self.semi
    }
    fn heap_map(&self, n: usize) -> Vec<u8> {
        occupancy_map(&self.w, &[(self.lo, self.bump)], self.lo, self.hi(), n)
    }
}
