//! Generational collector: a bump-allocated copying nursery in front of a mark-sweep old space.
//!
//! * Allocation goes to the nursery (objects larger than the nursery are *pretenured* into old space).
//! * A **write barrier** records old objects that acquire a pointer into the nursery (remembered set).
//! * A **minor GC** evacuates every live nursery object into old space (promotion on first survival),
//!   using roots + the remembered set; promoted objects are laid out contiguously in one carved-out
//!   free block and scanned Cheney-style.
//! * A **major GC** mark-sweeps the old space.
use crate::gc::*;
use crate::semispace::forward_to;
use crate::space::FreeSpace;
use crate::value::*;
use crate::verify::*;

pub struct Generational {
    pub w: Vec<u64>,
    pub regs: Vec<Value>,
    nursery_hi: usize, // exclusive; old space starts here
    nb: usize,         // nursery bump pointer
    pub old: FreeSpace,
    remset: Vec<usize>,
    pub stats: Stats,
    pub stress: bool,
    /// fault injection: forget to record old->young pointers
    pub fault_skip_remset: bool,
    stack: Vec<usize>,
}

impl Generational {
    /// `words` total budget; `nursery` words of it are the nursery.
    pub fn new(words: usize, nursery: usize) -> Generational {
        let nursery = nursery.clamp(8, words.saturating_sub(16).max(8));
        let old_words = words.saturating_sub(nursery).max(8);
        let mut w = vec![0u64; 1 + nursery + old_words];
        let old = FreeSpace::new(&mut w, 1 + nursery, 1 + nursery + old_words);
        Generational {
            w,
            regs: vec![NULL; NREGS],
            nursery_hi: 1 + nursery,
            nb: 1,
            old,
            remset: vec![],
            stats: Stats::default(),
            stress: false,
            fault_skip_remset: false,
            stack: vec![],
        }
    }
    fn nursery_words(&self) -> usize {
        self.nursery_hi - 1
    }
    fn old_alloc(&mut self, nf: usize) -> Option<Value> {
        let need = obj_words(nf);
        let (addr, taken) = self.old.alloc(&mut self.w, need)?;
        init_object(&mut self.w, addr, nf, taken, WHITE);
        Some(Value::r#ref(addr))
    }

    /// Mark everything reachable (nursery + old), purge dead remset entries, sweep the old space.
    /// Leaves live nursery objects BLACK; returns (work, live nursery words).
    fn mark_sweep_old(&mut self) -> (u64, usize) {
        let mut work = mark_from(&mut self.w, &self.regs, &mut self.stack);
        // dead old objects must leave the remembered set before they are freed
        let mut keep = Vec::with_capacity(self.remset.len());
        for &o in &self.remset {
            if h_color(self.w[o]) == BLACK {
                keep.push(o);
            }
        }
        self.remset = keep;
        // live nursery words
        let mut live_n = 0;
        let mut p = 1;
        while p < self.nb {
            let sz = obj_words(h_nf(self.w[p]));
            if h_color(self.w[p]) == BLACK {
                live_n += sz;
            }
            p += sz;
        }
        // sweep old
        let mut p = self.old.lo;
        while p < self.old.hi {
            let h = self.w[p];
            let sz = block_words(h);
            work += 1;
            if h_is_free(h) {
                p += sz;
            } else if h_color(h) == BLACK {
                self.w[p] = h_set_color(h, WHITE);
                p += sz;
            } else {
                p = self.old.free(&mut self.w, p, sz);
            }
        }
        (work, live_n)
    }
    fn clear_nursery_colors(&mut self) {
        let mut p = 1;
        while p < self.nb {
            let sz = obj_words(h_nf(self.w[p]));
            self.w[p] = h_set_color(self.w[p], WHITE);
            p += sz;
        }
    }

    fn minor(&mut self) -> Result<(), Oom> {
        let used = self.nb - 1;
        if used == 0 {
            return Ok(());
        }
        let t = Timer::start();
        let mut work = 0u64;
        // A single contiguous free block must be able to receive every survivor.
        if self.old.largest() < used {
            let (w1, live_n) = self.mark_sweep_old();
            work += w1;
            self.clear_nursery_colors();
            if self.old.largest() < live_n {
                self.stats.record(Pause { kind: "major", work, ns: t.ns(), at_alloc: self.stats.allocs });
                return Err(Oom);
            }
        }
        let (base, total) = self.old.take_largest().ok_or(Oom)?;
        let mut free = base;
        let mut last = base;
        let old_lo = self.old.lo;
        // roots
        for i in 0..self.regs.len() {
            let v = self.regs[i];
            if v.is_ref() && v.idx() < old_lo {
                let before = free;
                self.regs[i] = forward_to(&mut self.w, v, &mut free);
                if free != before {
                    last = before;
                }
            }
        }
        // remembered set
        let rs = std::mem::take(&mut self.remset);
        for &o in &rs {
            self.w[o] &= !REMEMBERED;
            let nf = h_nf(self.w[o]);
            for k in 0..nf {
                let v = Value(self.w[o + 1 + k]);
                if v.is_ref() && v.idx() < old_lo {
                    let before = free;
                    let nv = forward_to(&mut self.w, v, &mut free);
                    if free != before {
                        last = before;
                    }
                    self.w[o + 1 + k] = nv.0;
                }
            }
            work += nf as u64 + 1;
        }
        // Cheney scan of promoted objects
        let mut scan = base;
        while scan < free {
            let nf = h_nf(self.w[scan]);
            for k in 0..nf {
                let v = Value(self.w[scan + 1 + k]);
                if v.is_ref() && v.idx() < old_lo {
                    let before = free;
                    let nv = forward_to(&mut self.w, v, &mut free);
                    if free != before {
                        last = before;
                    }
                    self.w[scan + 1 + k] = nv.0;
                }
            }
            scan += obj_words(nf);
        }
        work += (free - base) as u64;
        let left = total - (free - base);
        if left >= 2 {
            self.old.free(&mut self.w, free, left);
        } else if left == 1 {
            // single stray word: absorb it into the last promoted object as padding
            self.w[last] |= PAD;
            for x in &mut self.w[free..free + 1] {
                *x = 0;
            }
        }
        // empty the nursery
        let nb = self.nb;
        for x in &mut self.w[1..nb] {
            *x = 0;
        }
        self.nb = 1;
        self.stats.cycles += 1;
        self.stats.record(Pause { kind: "minor", work, ns: t.ns(), at_alloc: self.stats.allocs });
        Ok(())
    }

    fn major(&mut self) {
        let t = Timer::start();
        let (work, _) = self.mark_sweep_old();
        if self.nb > 1 {
            self.clear_nursery_colors();
        }
        self.stats.cycles += 1;
        self.stats.record(Pause { kind: "major", work, ns: t.ns(), at_alloc: self.stats.allocs });
    }

    fn pretenure(&mut self, nf: usize) -> Result<Value, Oom> {
        if let Some(v) = self.old_alloc(nf) {
            return Ok(v);
        }
        self.collect();
        self.old_alloc(nf).ok_or(Oom)
    }
}

impl Collector for Generational {
    fn name(&self) -> String {
        if self.fault_skip_remset { "gen-noremset".into() } else { "gen".into() }
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        let need = obj_words(nf);
        if self.stress {
            self.collect();
        }
        self.stats.allocs += 1;
        self.stats.alloc_words += need as u64;
        let v = if need * 2 > self.nursery_words() {
            self.pretenure(nf)?
        } else {
            if self.nb + need > self.nursery_hi {
                self.minor()?;
                if self.old.largest() < self.nursery_words() {
                    self.major();
                }
            }
            let a = self.nb;
            self.nb += need;
            init_object(&mut self.w, a, nf, need, WHITE);
            Value::r#ref(a)
        };
        let u = self.used_words();
        self.stats.peak_used = self.stats.peak_used.max(u);
        Ok(v)
    }
    fn nfields(&self, o: Value) -> usize {
        h_nf(self.w[o.idx()])
    }
    fn read(&self, o: Value, i: usize) -> Value {
        Value(self.w[o.idx() + 1 + i])
    }
    fn write(&mut self, o: Value, i: usize, v: Value) {
        self.stats.barrier_calls += 1;
        self.w[o.idx() + 1 + i] = v.0;
        if o.idx() >= self.nursery_hi && v.is_ref() && v.idx() < self.nursery_hi {
            let h = self.w[o.idx()];
            if h & REMEMBERED == 0 && !self.fault_skip_remset {
                self.w[o.idx()] = h | REMEMBERED;
                self.remset.push(o.idx());
                self.stats.barrier_hits += 1;
            }
        }
    }
    fn reg(&self, r: usize) -> Value {
        self.regs[r]
    }
    fn set_reg(&mut self, r: usize, v: Value) {
        self.regs[r] = v;
    }
    fn collect(&mut self) {
        let _ = self.minor();
        self.major();
    }
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        let n = Region { name: "nursery", lo: 1, hi: self.nb, free: None };
        let o = Region { name: "old", lo: self.old.lo, hi: self.old.hi, free: Some(&self.old) };
        let remset: std::collections::HashSet<usize> = self.remset.iter().copied().collect();
        let (_, starts) = verify_regions(&self.w, &self.regs, &[n, o], false, &|_, _| false)?;
        // remembered-set invariant: every old->nursery pointer's source is remembered
        let mut p = self.old.lo;
        while p < self.old.hi {
            let h = self.w[p];
            let sz = block_words(h);
            if !h_is_free(h) {
                let rem = h & REMEMBERED != 0;
                let mut has = false;
                for k in 0..h_nf(h) {
                    let v = Value(self.w[p + 1 + k]);
                    if v.is_ref() && v.idx() < self.nursery_hi {
                        has = true;
                    }
                }
                if has && !rem {
                    return Err(format!("old object {} points into nursery but is not remembered", p));
                }
                if rem && !remset.contains(&p) {
                    return Err(format!("old object {} flagged REMEMBERED but absent from remset", p));
                }
            }
            p += sz;
        }
        for &e in &self.remset {
            if !starts.contains(&e) || e < self.old.lo {
                return Err(format!("remset entry {} is not a live old object", e));
            }
        }
        Ok(())
    }
    fn used_words(&self) -> usize {
        (self.nb - 1) + (self.old.capacity() - self.old.free_words())
    }
    fn capacity_words(&self) -> usize {
        self.nursery_words() + self.old.capacity()
    }
    fn heap_map(&self, n: usize) -> Vec<u8> {
        occupancy_map(&self.w, &[(1, self.nb), (self.old.lo, self.old.hi)], 1, self.old.hi, n)
    }
}
