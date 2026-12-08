//! Collector construction by name.
use crate::gc::Collector;
use crate::generational::Generational;
use crate::incremental::{Barrier, Incremental};
use crate::marksweep::MarkSweep;
use crate::semispace::Semispace;

pub const COLLECTORS: &[&str] = &["ms", "semi", "gen", "inc-dijkstra", "inc-yuasa"];
/// Every name `build` accepts (includes the deliberately broken one).
pub const ALL_NAMES: &[&str] = &["ms", "semi", "gen", "inc-dijkstra", "inc-yuasa", "inc-none"];

#[derive(Clone, Copy, Debug, Default)]
pub struct BuildOpts {
    pub stress: bool,
    /// incremental quota (objects per step); 0 = default
    pub quota: usize,
}

/// Build a collector with a total heap budget of `words` words.
pub fn build(name: &str, words: usize, o: BuildOpts) -> Result<Box<dyn Collector>, String> {
    if words < 64 {
        return Err(format!("heap of {} words is too small (minimum 64)", words));
    }
    Ok(match name {
        "ms" => {
            let mut c = MarkSweep::new(words);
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
            Box::new(c)
        }
        _ => {
            return Err(format!("unknown collector `{}` (choose from: {})", name, ALL_NAMES.join(", ")));
        }
    })
}
