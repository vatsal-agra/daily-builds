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
        let heap = suggest_heap(&prog, u64::MAX);
        check(&prog, heap, 97, 31);
    }
}

#[test]
fn small_fuzz_with_verification_every_op() {
    for seed in 0..40 {
        let prog = random_program(seed, 600, 8);
        let heap = suggest_heap(&prog, u64::MAX);
        check(&prog, heap, 1, 1);
    }
}

#[test]
fn tiny_heaps_oom_cleanly_never_corrupt() {
    let mut ooms = 0;
    for seed in 0..120u64 {
        let prog = random_program(1000 + seed, 500, 8);
        for name in COLLECTORS {
            let heap = 64 + (seed as usize * 37) % 700;
            let o = differential(&prog, name, heap, &DiffOpts { verify_every: 1, compare_every: 1, ..Default::default() }).unwrap();
            if let Some(e) = &o.error {
                assert!(e.starts_with("out of memory"), "{} heap {} seed {}: {}", name, heap, seed, e);
                ooms += 1;
            }
        }
    }
    assert!(ooms > 0, "expected some genuine OOMs in a tiny-heap sweep");
}
