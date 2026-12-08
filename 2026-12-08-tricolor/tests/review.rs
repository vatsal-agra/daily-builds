//! Regression tests for the findings in REVIEW.md.
use tricolor::harness::*;
use tricolor::prog::*;
use tricolor::registry::*;
use tricolor::workloads::*;

fn run(src: &str, name: &str, heap: usize, quota: usize, trigger: usize) -> Outcome {
    let p = parse(src).unwrap();
    differential(&p, name, heap, &DiffOpts { verify_every: 1, compare_every: 1, quota, trigger, ..Default::default() }).unwrap()
}

#[test]
fn f1_sweep_phase_garbage_is_not_a_false_positive() {
    let p = workload("lists", 40, 1).unwrap();
    let heap = suggest_heap(&p, u64::MAX);
    let o = differential(&p, "inc-dijkstra", heap, &DiffOpts { verify_every: 97, ..Default::default() }).unwrap();
    assert!(o.error.is_none(), "{:?}", o.error);
}

#[test]
fn f2_directed_hide_the_pointer_loses_object_without_barrier() {
    let src = std::fs::read_to_string("examples/hide-the-pointer.gc").unwrap();
    let bad = run(&src, "inc-none", 4000, 1, 1);
    let e = bad.error.expect("no-barrier collector must be caught");
    assert!(e.contains("tri-colour invariant"), "{}", e);
    for good in ["inc-dijkstra", "inc-yuasa"] {
        let o = run(&src, good, 4000, 1, 1);
        assert!(o.error.is_none(), "{}: {:?}", good, o.error);
    }
}

#[test]
fn f2b_fuzzer_with_idioms_finds_barrierless_collector() {
    let mut caught = 0;
    for seed in 0..300 {
        let p = random_program(seed, 3000, 8);
        let heap = suggest_heap(&p, u64::MAX);
        let o = differential(&p, "inc-none", heap, &DiffOpts { verify_every: 1, compare_every: 1, quota: 1, trigger: 1, ..Default::default() }).unwrap();
        if o.error.is_some() {
            caught += 1;
        }
    }
    assert!(caught >= 3, "fuzzer only caught the no-barrier collector {} times", caught);
}

#[test]
fn f2c_gen_without_remset_and_ms_without_unmark_are_caught() {
    let src = std::fs::read_to_string("examples/young-hidden.gc").unwrap();
    assert!(run(&src, "gen-noremset", 4000, 0, 0).error.unwrap().contains("not remembered"));
    assert!(run(&src, "gen", 4000, 0, 0).error.is_none());
    let o = run("new r0 2\ngc\ngc\n", "ms-keepmarks", 1000, 0, 0);
    assert!(o.error.unwrap().contains("colour"));
}

#[test]
fn f3_sizing_is_fast_and_sound() {
    let p = workload("lists", 5000, 1).unwrap();
    let t = std::time::Instant::now();
    let peak = oracle_peak(&p, u64::MAX);
    assert!(t.elapsed().as_secs() < 20);
    assert!(peak >= 5001 * 3, "peak {} below the exact live size of the long-lived list", peak);
}

#[test]
fn f6_integer_range_is_enforced() {
    assert!(parse("int r0 4611686018427387903").is_ok());
    assert!(parse("int r0 4611686018427387904").unwrap_err().contains("outside"));
    assert!(parse("seti r0[0] -4611686018427387905").is_err());
}

#[test]
fn f7_op_budget_stops_runaway_loops() {
    let p = parse("repeat 1000000000000 {\n}\n").unwrap();
    let o = differential(&p, "ms", 2048, &DiffOpts { max_ops: 10_000, ..Default::default() }).unwrap();
    assert!(o.error.unwrap().contains("op budget"));
    assert_eq!(oracle_peak(&p, 10_000), 0);
}

#[test]
fn f8_absurd_heap_is_an_error_not_a_panic() {
    let r = build("ms", 10_000_000_000, BuildOpts::default());
    assert!(r.err().unwrap().contains("limit"));
    assert!(build("ms", 10, BuildOpts::default()).is_err());
    assert!(build("nope", 1000, BuildOpts::default()).is_err());
}

#[test]
fn script_roundtrip_and_errors() {
    for w in WORKLOADS {
        let p = workload(w, 17, 3).unwrap();
        assert_eq!(parse(&print(&p)).unwrap(), p, "{}", w);
    }
    let cases = [
        ("bogus r0", "unknown op"),
        ("new r9 2", "bad register"),
        ("repeat 3 {\nnew r0 1\n", "never closed"),
        ("}\n", "unmatched"),
        ("set r0 r1", "rN[i]"),
        ("mov r0", "takes 2"),
        ("new r0 99999999", "too large"),
    ];
    for (src, want) in cases {
        let e = parse(src).unwrap_err();
        assert!(e.contains(want) && e.starts_with("line "), "{:?} -> {}", src, e);
    }
}

#[test]
fn stress_mode_fuzz_all_collectors() {
    for seed in 0..60 {
        let p = random_program(seed, 700, 8);
        let heap = suggest_heap(&p, u64::MAX);
        for n in COLLECTORS {
            let o = differential(&p, n, heap, &DiffOpts { verify_every: 1, compare_every: 1, stress: true, quota: 1, trigger: 1, ..Default::default() }).unwrap();
            assert!(o.error.is_none(), "{} seed {}: {:?}", n, seed, o.error);
        }
    }
}
