//! The reference "collector": never frees anything. Used as ground truth for differential testing.
use crate::gc::*;
use crate::value::*;

pub struct NoGc {
    objs: Vec<Vec<Value>>,
    regs: Vec<Value>,
    stats: Stats,
}

impl NoGc {
    pub fn new() -> NoGc {
        NoGc { objs: vec![], regs: vec![NULL; NREGS], stats: Stats::default() }
    }
    /// Exact live size in heap words (header + payload, min 2 words per object), via BFS.
    pub fn live_words(&self) -> usize {
        let mut seen = vec![false; self.objs.len()];
        let mut st = vec![];
        let mut words = 0;
        for r in &self.regs {
            if r.is_ref() && !seen[r.idx() - 1] {
                seen[r.idx() - 1] = true;
                st.push(r.idx() - 1);
            }
        }
        while let Some(o) = st.pop() {
            words += obj_words(self.objs[o].len());
            for v in &self.objs[o] {
                if v.is_ref() && !seen[v.idx() - 1] {
                    seen[v.idx() - 1] = true;
                    st.push(v.idx() - 1);
                }
            }
        }
        words
    }
}

impl Default for NoGc {
    fn default() -> Self {
        Self::new()
    }
}

impl Collector for NoGc {
    fn name(&self) -> String {
        "oracle".into()
    }
    fn alloc(&mut self, nf: usize) -> Result<Value, Oom> {
        self.stats.allocs += 1;
        self.stats.alloc_words += obj_words(nf) as u64;
        self.objs.push(vec![NULL; nf]);
        Ok(Value::r#ref(self.objs.len()))
    }
    fn nfields(&self, o: Value) -> usize {
        self.objs[o.idx() - 1].len()
    }
    fn read(&self, o: Value, i: usize) -> Value {
        self.objs[o.idx() - 1][i]
    }
    fn write(&mut self, o: Value, i: usize, v: Value) {
        self.objs[o.idx() - 1][i] = v;
    }
    fn reg(&self, r: usize) -> Value {
        self.regs[r]
    }
    fn set_reg(&mut self, r: usize, v: Value) {
        self.regs[r] = v;
    }
    fn collect(&mut self) {}
    fn stats(&self) -> &Stats {
        &self.stats
    }
    fn verify(&self) -> Result<(), String> {
        Ok(())
    }
    fn used_words(&self) -> usize {
        self.live_words()
    }
    fn capacity_words(&self) -> usize {
        usize::MAX
    }
    fn heap_map(&self, n: usize) -> Vec<u8> {
        vec![0; n]
    }
}
