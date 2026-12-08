//! Tricolor: a garbage-collector laboratory.
pub mod gc;
pub mod generational;
pub mod incremental;
pub mod markcompact;
pub mod marksweep;
pub mod oracle;
pub mod prog;
pub mod semispace;
pub mod space;
pub mod value;
pub mod verify;
pub mod registry;
pub mod workloads;
pub mod harness;
pub mod report;
