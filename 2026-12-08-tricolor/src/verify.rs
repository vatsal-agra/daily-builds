//! Heap verifier: walks raw memory and checks structural invariants.
use crate::space::FreeSpace;
use crate::value::*;
use std::collections::HashSet;

pub struct Region<'a> {
    pub name: &'static str,
    pub lo: usize,
    /// end of the *walkable* part (bump pointer for bump regions, `hi` for free-list regions)
    pub hi: usize,
    pub free: Option<&'a FreeSpace>,
}

pub struct HeapInfo {
    pub objects: usize,
    pub live_words: usize,
}

/// Verify regions + registers. Returns object-start set via `starts` so callers can do extra checks.
pub fn verify_regions(
    w: &[u64],
    regs: &[Value],
    regions: &[Region],
    allow_color: bool,
    skip_fields: &dyn Fn(usize, u64) -> bool,
) -> Result<(HeapInfo, HashSet<usize>), String> {
    let mut starts = HashSet::new();
    let mut objects = 0;
    let mut live_words = 0;
    for r in regions {
        let mut p = r.lo;
        let mut prev_free = false;
        let mut free_seen = Vec::new();
        while p < r.hi {
            let h = w[p];
            if h_is_fwd(h) {
                return Err(format!("{}: leftover forwarding header at {}", r.name, p));
            }
            let sz = block_words(h);
            if sz < 2 {
                return Err(format!("{}: block at {} has size {} (<2)", r.name, p, sz));
            }
            if p + sz > r.hi {
                return Err(format!("{}: block at {} (size {}) overruns region end {}", r.name, p, sz, r.hi));
            }
            if h_is_free(h) {
                if r.free.is_none() {
                    return Err(format!("{}: FREE block in a bump region at {}", r.name, p));
                }
                if prev_free {
                    return Err(format!("{}: adjacent un-coalesced free blocks ending at {}", r.name, p));
                }
                free_seen.push((p, sz));
                prev_free = true;
            } else {
                prev_free = false;
                if !allow_color && h_color(h) != WHITE {
                    return Err(format!("{}: object at {} has colour {} outside a mark phase", r.name, p, h_color(h)));
                }
                starts.insert(p);
                objects += 1;
                live_words += sz;
            }
            p += sz;
        }
        if p != r.hi {
            return Err(format!("{}: heap walk ended at {} not {}", r.name, p, r.hi));
        }
        if let Some(fs) = r.free {
            let book: Vec<_> = fs.blocks().collect();
            if book != free_seen {
                return Err(format!(
                    "{}: free-space bookkeeping ({} blocks) disagrees with heap walk ({} blocks)",
                    r.name,
                    book.len(),
                    free_seen.len()
                ));
            }
        }
    }
    // every reference must point at an object start
    for r in regions {
        let mut p = r.lo;
        while p < r.hi {
            let h = w[p];
            let sz = block_words(h);
            if !h_is_free(h) && !skip_fields(p, h) {
                for i in 0..h_nf(h) {
                    let v = Value(w[p + 1 + i]);
                    if v.is_ref() && !starts.contains(&v.idx()) {
                        return Err(format!(
                            "{}: object {} field {} holds dangling reference to word {}",
                            r.name,
                            p,
                            i,
                            v.idx()
                        ));
                    }
                }
                // padding / unused min-payload word must be null
                if h_nf(h) == 0 && w[p + 1] != 0 {
                    return Err(format!("{}: empty object {} has nonzero payload", r.name, p));
                }
            }
            p += sz;
        }
    }
    for (i, v) in regs.iter().enumerate() {
        if v.is_ref() && !starts.contains(&v.idx()) {
            return Err(format!("register r{} holds dangling reference to word {}", i, v.idx()));
        }
    }
    Ok((HeapInfo { objects, live_words }, starts))
}
