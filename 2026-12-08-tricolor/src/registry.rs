//! Collector construction by name.
use crate::gc::Collector;
use crate::generational::Generational;
use crate::incremental::{Barrier, Incremental};
use crate::markcompact::MarkCompact;
use crate::marksweep::MarkSweep;
use crate::semispace::Semispace;

pub const MAX_HEAP_WORDS: usize = 1 << 28;
pub const COLLECTORS: &[&str] = &["ms", "semi", "mc", "gen", "inc-dijkstra", "inc-yuasa"];
/// Every name `build` accepts (includes the deliberately broken one).
pub const ALL_NAMES: &[&str] =
    &["ms", "semi", "mc", "gen", "inc-dijkstra", "inc-yuasa", "inc-none", "gen-noremset", "ms-keepmarks"];
/// Collectors with a deliberately injected bug (mutation-testing targets for the fuzzer).
pub const BUGGY: &[&str] = &["inc-none", "gen-noremset", "ms-keepmarks"];

#[derive(Clone, Copy, Debug, Default)]
pub struct BuildOpts {
    pub stress: bool,
    /// incremental quota (objects per step); 0 = default
    pub quota: usize,
    /// incremental collector: start a cycle at this % heap occupancy (0 = default 40; 1 = near-continuous)
    pub trigger: usize,
}

/// Build a collector with a total heap budget of `words` words.
pub fn build(name: &str, words: usize, o: BuildOpts) -> Result<Box<dyn Collector>, String> {
    if words < 64 {
        return Err(format!("heap of {} words is too small (minimum 64)", words));
    }
    if words > MAX_HEAP_WORDS {
        return Err(format!("heap of {} words exceeds the {}-word (2 GiB) limit", words, MAX_HEAP_WORDS));
    }
    Ok(match name {
        "ms" => {
            let mut c = MarkSweep::new(words);
            c.stress = o.stress;
            Box::new(c)
        }
        "ms-keepmarks" => {
            let mut c = MarkSweep::new(words);
            c.stress = o.stress;
            c.fault_keep_marks = true;
            Box::new(c)
        }
        "gen-noremset" => {
            let mut c = Generational::new(words, words / 4);
            c.stress = o.stress;
            c.fault_skip_remset = true;
            Box::new(c)
        }
        "mc" => {
            let mut c = MarkCompact::new(words);
            c.stress = o.stress;
            Box::new(c)
        }
        "semi" => {
            let mut c = Semispace::new(words);
            c.stress = o.stress;
            Box::new(c)
        }
        "gen" => {
            let mut c = Generational::new(words, words / 4);
            c.stress = o.stress;
            Box::new(c)
        }
        "inc-dijkstra" | "inc-yuasa" | "inc-none" => {
            let b = match name {
                "inc-dijkstra" => Barrier::Dijkstra,
                "inc-yuasa" => Barrier::Yuasa,
                _ => Barrier::None,
            };
            let mut c = Incremental::new(words, b);
            c.stress = o.stress;
            if o.quota > 0 {
                c.quota = o.quota;
            }
            if o.trigger > 0 {
                c.trigger_pct = o.trigger;
            }
            Box::new(c)
        }
        _ => {
            return Err(format!("unknown collector `{}` (choose from: {})", name, ALL_NAMES.join(", ")));
        }
    })
}
