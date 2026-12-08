//! Free-space manager: best-fit allocation over a contiguous word range, with immediate coalescing.
//! Block *bookkeeping* lives in Rust maps; every free block also carries a FREE header in the heap
//! words so the heap stays linearly walkable (the verifier cross-checks both views).
use crate::value::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub struct FreeSpace {
    pub lo: usize,
    pub hi: usize, // exclusive
    by_addr: BTreeMap<usize, usize>,
    by_size: BTreeSet<(usize, usize)>,
    free_words: usize,
}

impl FreeSpace {
    pub fn new(w: &mut [u64], lo: usize, hi: usize) -> FreeSpace {
        let mut s = FreeSpace { lo, hi, by_addr: BTreeMap::new(), by_size: BTreeSet::new(), free_words: 0 };
        if hi > lo {
            s.insert(w, lo, hi - lo);
        }
        s
    }
    fn insert(&mut self, w: &mut [u64], addr: usize, total: usize) {
        debug_assert!(total >= 2);
        w[addr] = FREE | (total as u64 - 1);
        if total > 1 {
            // scrub payload so stale pointers cannot be mistaken for live ones by a buggy collector
            for x in &mut w[addr + 1..addr + total] {
                *x = 0;
            }
        }
        self.by_addr.insert(addr, total);
        self.by_size.insert((total, addr));
        self.free_words += total;
    }
    fn remove(&mut self, addr: usize) -> usize {
        let total = self.by_addr.remove(&addr).expect("remove: not a free block");
        self.by_size.remove(&(total, addr));
        self.free_words -= total;
        total
    }
    /// Release `[addr, addr+total)` back to the pool, merging with free neighbours.
    /// Returns the end address of the (possibly merged) free block.
    pub fn free(&mut self, w: &mut [u64], addr: usize, total: usize) -> usize {
        let (mut a, mut t) = (addr, total);
        if let Some((&pa, &pt)) = self.by_addr.range(..addr).next_back() {
            if pa + pt == addr {
                self.remove(pa);
                a = pa;
                t += pt;
            }
        }
        if self.by_addr.contains_key(&(addr + total)) {
            t += self.remove(addr + total);
        }
        // Writing a fresh FREE header at the merged start also kills stale headers inside.
        self.insert(w, a, t);
        a + t
    }
    /// Best-fit allocate `need` words. Returns `(addr, words_actually_taken)`; taken may be need+1
    /// when the remainder would be too small to form a block (caller sets PAD).
    pub fn alloc(&mut self, w: &mut [u64], need: usize) -> Option<(usize, usize)> {
        let &(total, addr) = self.by_size.range((need, 0)..).next()?;
        self.remove(addr);
        let rem = total - need;
        if rem >= 2 {
            self.insert(w, addr + need, rem);
            Some((addr, need))
        } else {
            Some((addr, total))
        }
    }
    pub fn largest(&self) -> usize {
        self.by_size.iter().next_back().map(|x| x.0).unwrap_or(0)
    }
    pub fn free_words(&self) -> usize {
        self.free_words
    }
    pub fn blocks(&self) -> impl Iterator<Item = (usize, usize)> + '_ {
        self.by_addr.iter().map(|(a, t)| (*a, *t))
    }
    pub fn n_blocks(&self) -> usize {
        self.by_addr.len()
    }
    /// Take the largest free block out of the pool entirely (used as a promotion target).
    pub fn take_largest(&mut self) -> Option<(usize, usize)> {
        let &(t, a) = self.by_size.iter().next_back()?;
        self.remove(a);
        Some((a, t))
    }
    pub fn capacity(&self) -> usize {
        self.hi - self.lo
    }
    pub fn contains(&self, idx: usize) -> bool {
        idx >= self.lo && idx < self.hi
    }
}
