//! Incremental, non-moving tri-colour mark-sweep, interleaved with the mutator.
//!
//! Colours: WHITE = not yet seen, GRAY = seen but children unscanned (on the gray stack),
//! BLACK = fully scanned. Objects are allocated BLACK while marking (and ahead of the sweeper).
//! Barriers: `Dijkstra` shades the *new* target of every heap store (maintains the strong invariant:
//! no black->white edge; needs a root rescan at the end of marking), `Yuasa` shades the *overwritten*
//! value (snapshot-at-the-beginning; maintains the weak invariant), `None` is deliberately unsound.
use crate::gc::*;
use crate::space::FreeSpace;
use crate::value::*;
use crate::verify::*;
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Barrier {
    Dijkstra,
    Yuasa,
    None,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Idle,
    Mark,
    Sweep,
}

pub struct Incremental {
    pub w: Vec<u64>,
    pub regs: Vec<Value>,
    pub space: FreeSpace,
    pub stats: Stats,
    pub barrier: Barrier,
    pub phase: Phase,
    gray: Vec<usize>,
    sweep_ptr: usize,
    /// objects scanned / blocks swept per `step()`
    pub quota: usize,
    /// start a cycle when used/capacity exceeds this percentage
    pub trigger_pct: usize,
    pub stress: bool,
    cycle_work: u64,
    cycle_ns: u64,
}

impl Incremental {
    pub fn new(words: usize, barrier: Barrier) -> Incremental {
        let mut w = vec![0u64; words + 1];
        let space = FreeSpace::new(&mut w, 1, words + 1);
        Incremental {
            w,
            regs: vec![NULL; NREGS],
            space,
            stats: Stats::default(),
            barrier,
            phase: Phase::Idle,
            gray: vec![],
            sweep_ptr: 0,
            quota: 4,
            trigger_pct: 40,
            stress: false,
            cycle_work: 0,
            cycle_ns: 0,
        }
    }

    #[inline]
    fn shade(&mut self, v: Value) {
        if v.is_ref() {
            let h = self.w[v.idx()];
            if h_color(h) == WHITE {
                self.w[v.idx()] = h_set_color(h, GRAY);
                self.gray.push(v.idx());
            }
        }
    }

    fn start_cycle(&mut self) {
        debug_assert!(self.phase == Phase::Idle);
        self.phase = Phase::Mark;
        for i in 0..self.regs.len() {
            let v = self.regs[i];
            self.shade(v);
        }
        self.cycle_work = 0;
        self.cycle_ns = 0;
    }

    /// Scan one gray object. Returns words of work.
    fn scan_one(&mut self) -> u64 {
        let o = match self.gray.pop() {
            Some(o) => o,
            None => return 0,
        };
        let nf = h_nf(self.w[o]);
        for k in 0..nf {
            let v = Value(self.w[o + 1 + k]);
            self.shade(v);
        }
        self.w[o] = h_set_color(self.w[o], BLACK);
        obj_words(nf) as u64
    }

    /// Marking has no gray objects left: finish (Dijkstra needs an atomic root rescan) and begin sweep.
    fn finish_mark(&mut self) -> u64 {
        let mut work = 0;
        if self.barrier == Barrier::Dijkstra {
            for i in 0..self.regs.len() {
                let v = self.regs[i];
                self.shade(v);
            }
            while !self.gray.is_empty() {
                work += self.scan_one();
            }
        }
        self.phase = Phase::Sweep;
        self.sweep_ptr = self.space.lo;
        work
    }

    fn sweep_some(&mut self, mut blocks: usize) -> u64 {
        let mut work = 0;
        while blocks > 0 && self.sweep_ptr < self.space.hi {
            let p = self.sweep_ptr;
            let h = self.w[p];
            let sz = block_words(h);
            if h_is_free(h) {
                self.sweep_ptr = p + sz;
            } else if h_color(h) == WHITE {
                self.sweep_ptr = self.space.free(&mut self.w, p, sz);
            } else {
                self.w[p] = h_set_color(h, WHITE);
                self.sweep_ptr = p + sz;
            }
            blocks -= 1;
            work += 1;
        }
        if self.sweep_ptr >= self.space.hi {
            self.phase = Phase::Idle;
            self.stats.cycles += 1;
        }
        work
    }

    /// One increment of collector work (a bounded pause).
    fn increment(&mut self, units: usize) {
        if self.phase == Phase::Idle {
            return;
        }
        let t = Timer::start();
        let mut work = 0;
        let kind;
        match self.phase {
            Phase::Mark => {
                kind = "inc-mark";
                for _ in 0..units {
                    if self.gray.is_empty() {
                        work += self.finish_mark();
                        break;
                    }
                    work += self.scan_one();
                }
                if self.phase == Phase::Mark && self.gray.is_empty() {
                    work += self.finish_mark();
                }
            }
            Phase::Sweep => {
                kind = "inc-sweep";
                work += self.sweep_some(units * 4);
            }
            Phase::Idle => unreachable!(),
        }
        let ns = t.ns();
        self.cycle_work += work;
        self.cycle_ns += ns;
        self.stats.record(Pause { kind, work, ns, at_alloc: self.stats.allocs });
    }

    /// Run the current cycle to completion (stop-the-world).
    fn finish_cycle(&mut self) {
        while self.phase != Phase::Idle {
            self.increment(1 << 20);
        }
    }

    fn alloc_color(&self, addr: usize) -> u64 {
        match self.phase {
            Phase::Idle => WHITE,
            Phase::Mark => BLACK,
            Phase::Sweep => {
                if addr >= self.sweep_ptr {
                    BLACK
                } else {
                    WHITE
                }
            }
        }
    }

    fn try_alloc(&mut self, nf: usize) -> Option<Value> {
        let need = obj_words(nf);
        let (addr, taken) = self.space.alloc(&mut self.w, need)?;
        let c = self.alloc_color(addr);
        init_object(&mut self.w, addr, nf, taken, c);
        Some(Value::r#ref(addr))
    }

    // ------------------------------------------------------------ invariant checking
    /// Check the tri-colour invariant appropriate to the barrier. Returns an error describing
    /// the first violating edge.
    pub fn check_invariant(&self) -> Result<(), String> {
        match self.phase {
            Phase::Idle => Ok(()),
            Phase::Mark => {
                // gray stack <-> GRAY colour bijection
                let on_stack: HashSet<usize> = self.gray.iter().copied().collect();
                if on_stack.len() != self.gray.len() {
                    return Err("gray stack contains duplicates".into());
                }
                let mut p = self.space.lo;
                let mut white_reach: HashSet<usize> = HashSet::new();
                let mut st: Vec<usize> = vec![];
                // white objects reachable from gray objects through white paths
                while p < self.space.hi {
                    let h = self.w[p];
                    if !h_is_free(h) && h_color(h) == GRAY {
                        if !on_stack.contains(&p) {
                            return Err(format!("object {} is GRAY but not on the gray stack", p));
                        }
                        for k in 0..h_nf(h) {
                            let v = Value(self.w[p + 1 + k]);
                            if v.is_ref() && h_color(self.w[v.idx()]) == WHITE && white_reach.insert(v.idx()) {
                                st.push(v.idx());
                            }
                        }
                    }
                    p += block_words(h);
                }
                for g in &on_stack {
                    if h_color(self.w[*g]) != GRAY {
                        return Err(format!("object {} is on the gray stack but not GRAY", g));
                    }
                }
                while let Some(o) = st.pop() {
                    for k in 0..h_nf(self.w[o]) {
                        let v = Value(self.w[o + 1 + k]);
                        if v.is_ref() && h_color(self.w[v.idx()]) == WHITE && white_reach.insert(v.idx()) {
                            st.push(v.idx());
                        }
                    }
                }
                // black -> white edges
                let mut p = self.space.lo;
                while p < self.space.hi {
                    let h = self.w[p];
                    if !h_is_free(h) && h_color(h) == BLACK {
                        for k in 0..h_nf(h) {
                            let v = Value(self.w[p + 1 + k]);
                            if v.is_ref() && h_color(self.w[v.idx()]) == WHITE {
                                if self.barrier == Barrier::Dijkstra {
                                    return Err(format!(
                                        "strong tri-colour invariant violated: BLACK {} -> WHITE {} (field {})",
                                        p,
                                        v.idx(),
                                        k
                                    ));
                                }
                                if !white_reach.contains(&v.idx()) {
                                    return Err(format!(
                                        "weak tri-colour invariant violated: BLACK {} -> WHITE {} (field {}) \
                                         not protected by any gray object",
                                        p,
                                        v.idx(),
                                        k
                                    ));
                                }
                            }
                        }
                    }
                    p += block_words(h);
                }
                if self.barrier != Barrier::Dijkstra {
                    for (i, r) in self.regs.iter().enumerate() {
                        if r.is_ref() && h_color(self.w[r.idx()]) == WHITE && !white_reach.contains(&r.idx()) {
                            return Err(format!("register r{} holds WHITE object {} unprotected by gray", i, r.idx()));
                        }
                    }
                }
                Ok(())
            }
            Phase::Sweep => {
                // nothing live may point at a still-white (about to be freed) object ahead of the sweeper
                let mut p = self.space.lo;
                while p < self.space.hi {
                    let h = self.w[p];
                    let sz = block_words(h);
                    if !h_is_free(h) && (h_color(h) == BLACK || p < self.sweep_ptr) {
                        for k in 0..h_nf(h) {
                            let v = Value(self.w[p + 1 + k]);
                            if v.is_ref() && v.idx() >= self.sweep_ptr && h_color(self.w[v.idx()]) == WHITE {
                                return Err(format!(
                                    "live object {} points at doomed WHITE object {} during sweep",
                                    p,
                                    v.idx()
                                ));
                            }
                        }
                    }
                    p += sz;
                }
                for (i, r) in self.regs.iter().enumerate() {
                    if r.is_ref() && r.idx() >= self.sweep_ptr && h_color(self.w[r.idx()]) == WHITE {
                        return Err(format!("register r{} holds doomed WHITE object {} during sweep", i, r.idx()));
                    }
                }
                Ok(())
            }
        }
    }
}

impl Collector for Incremental {
    fn name(&self) -> String {
        match self.barrier {
            Barrier::Dijkstra => "inc-dijkstra",
            Barrier::Yuasa => "inc-yuasa",
            Barrier::None => "inc-none",
        }
        .into()
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        if self.stress {
            self.collect();
        }
        self.stats.allocs += 1;
        self.stats.alloc_words += obj_words(nf) as u64;
        if self.phase == Phase::Idle && self.used_words() * 100 >= self.space.capacity() * self.trigger_pct {
            self.start_cycle();
        }
        let v = match self.try_alloc(nf) {
            Some(v) => v,
            None => {
                self.finish_cycle();
                match self.try_alloc(nf) {
                    Some(v) => v,
                    None => {
                        self.start_cycle();
                        self.finish_cycle();
                        self.try_alloc(nf).ok_or(Oom)?
                    }
                }
            }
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
        if self.phase == Phase::Mark {
            match self.barrier {
                Barrier::Dijkstra => {
                    if v.is_ref() && h_color(self.w[v.idx()]) == WHITE {
                        self.stats.barrier_hits += 1;
                    }
                    self.shade(v);
                }
                Barrier::Yuasa => {
                    let old = Value(self.w[o.idx() + 1 + i]);
                    if old.is_ref() && h_color(self.w[old.idx()]) == WHITE {
                        self.stats.barrier_hits += 1;
                    }
                    self.shade(old);
                }
                Barrier::None => {}
            }
        }
        self.w[o.idx() + 1 + i] = v.0;
    }
    fn reg(&self, r: usize) -> Value {
        self.regs[r]
    }
    fn set_reg(&mut self, r: usize, v: Value) {
        self.regs[r] = v;
    }
    fn step(&mut self) {
        if self.phase != Phase::Idle {
            self.increment(self.quota);
        }
    }
    fn collect(&mut self) {
        self.finish_cycle();
        self.start_cycle();
        self.finish_cycle();
    }
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        let r = Region { name: "heap", lo: self.space.lo, hi: self.space.hi, free: Some(&self.space) };
        let (phase, sp) = (self.phase, self.sweep_ptr);
        // unmarked objects ahead of the sweeper are garbage; their fields may legitimately dangle
        let skip = move |p: usize, h: u64| phase == Phase::Sweep && p >= sp && h_color(h) == WHITE;
        verify_regions(&self.w, &self.regs, &[r], phase != Phase::Idle, &skip)?;
        self.check_invariant()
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
