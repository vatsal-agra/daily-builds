//! Inferno — a Datalog engine.
pub mod analyze;
pub mod ast;
pub mod engine;
pub mod explain;
pub mod fuzz;
pub mod magic;
pub mod parser;

pub use ast::{Program, Val};
pub use engine::{Database, Mode, Options};
