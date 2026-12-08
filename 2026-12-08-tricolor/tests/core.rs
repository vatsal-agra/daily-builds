use tricolor::harness::*;
use tricolor::prog::*;
use tricolor::registry::*;
use tricolor::workloads::*;

fn check(prog: &[Op], heap: usize, verify: u64, compare: u64) {
    for name in COLLECTORS {
        let o = differential(prog, name, heap, &DiffOpts { verify_every: verify, compare_every: compare, ..Default::default() })
            .unwrap();
        assert!(o.error.is_none(), "{}: {:?}", name, o.error);
    }
}

#[test]
fn workloads_all_collectors_match_oracle() {
    for w in WORKLOADS {
        let prog = workload(w, 40, 7).unwrap();
        let heap = suggest_heap(&prog);
        check(&prog, heap, 97, 31);
    }
}

#[test]
fn small_fuzz_with_verification_every_op() {
    for seed in 0..40 {
        let prog = random_program(seed, 600, 8);
        let heap = suggest_heap(&prog);
        check(&prog, heap, 1, 1);
    }
}
