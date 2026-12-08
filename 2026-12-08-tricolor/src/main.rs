use std::process::exit;
use tricolor::harness::*;
use tricolor::prog;
use tricolor::registry::*;
use tricolor::workloads::*;

const USAGE: &str = "tricolor — a garbage-collector laboratory

USAGE
  tricolor gen <workload> [-n N] [--seed S]       print a workload as a mutator script
  tricolor run <script.gc | -w workload> [opts]   run a program on collector(s), diff against the oracle
  tricolor fuzz [opts]                            differential fuzzing of the collectors
  tricolor bench [workloads..] [opts]             timed benchmark; --html FILE writes a report
  tricolor demo                                   directed bug demos: broken collectors get caught
  tricolor fuzz --inject                          mutation-test the fuzzer against deliberately broken collectors
  tricolor list                                   list collectors and workloads

RUN OPTIONS
  --gc NAME|all     ms | semi | mc | gen | inc-dijkstra | inc-yuasa | inc-none | all   (default all)
  --heap WORDS      heap budget in words (default: sized from the oracle's live-set peak)
  -n N              workload size parameter (default 200)    --seed S   (graph workload)
  --verify K        verify heap structure & invariants every K ops (0 = off)
  --compare K       compare against the oracle every K ops   (default ~ops/50)
  --max-ops N       abort runaway programs after N ops (default 400000000)
  --stress          collect before every allocation
  --quota Q         incremental collector: objects scanned per mutator op (default 4)
  --trigger P       incremental collector: start a cycle at P% occupancy (default 40)

FUZZ OPTIONS
  --seeds N (200)  --start S (0)  --len L (800)  --gc NAME|all  --stress  --quota Q  --inject

BENCH OPTIONS
  -n N  --heap WORDS  --gc LIST  --quota Q  --html FILE  --samples K (heap-map columns, default 40)
";

struct Args {
    pos: Vec<String>,
    flags: Vec<(String, Option<String>)>,
}
impl Args {
    fn parse(v: &[String]) -> Result<Args, String> {
        let mut a = Args { pos: vec![], flags: vec![] };
        let valued = ["--gc", "--heap", "-n", "--seed", "--verify", "--compare", "--quota", "--trigger", "--max-ops", "--seeds", "--start", "--len", "-w", "--html", "--out", "--samples"];
        let mut i = 0;
        while i < v.len() {
            let s = &v[i];
            if s.starts_with('-') && s.len() > 1 {
                if valued.contains(&s.as_str()) {
                    let val = v.get(i + 1).ok_or_else(|| format!("{} needs a value", s))?;
                    a.flags.push((s.clone(), Some(val.clone())));
                    i += 2;
                    continue;
                }
                if s == "--stress" || s == "--inject" {
                    a.flags.push((s.clone(), None));
                } else {
                    return Err(format!("unknown option `{}`", s));
                }
            } else {
                a.pos.push(s.clone());
            }
            i += 1;
        }
        Ok(a)
    }
    fn get(&self, k: &str) -> Option<&str> {
        self.flags.iter().rev().find(|(f, _)| f == k).and_then(|(_, v)| v.as_deref())
    }
    fn has(&self, k: &str) -> bool {
        self.flags.iter().any(|(f, _)| f == k)
    }
    fn num<T: std::str::FromStr>(&self, k: &str, d: T) -> Result<T, String> {
        match self.get(k) {
            None => Ok(d),
            Some(s) => s.parse().map_err(|_| format!("{} expects a number, got `{}`", k, s)),
        }
    }
}

fn die(msg: &str) -> ! {
    eprintln!("error: {}", msg);
    exit(2)
}

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.is_empty() || argv[0] == "-h" || argv[0] == "--help" || argv[0] == "help" {
        print!("{}", USAGE);
        return;
    }
    let args = match Args::parse(&argv[1..]) {
        Ok(a) => a,
        Err(e) => die(&e),
    };
    let r = match argv[0].as_str() {
        "list" => {
            println!("collectors: {}", ALL_NAMES.join(" "));
            println!("workloads:  {}", WORKLOADS.join(" "));
            Ok(())
        }
        "gen" => cmd_gen(&args),
        "run" => cmd_run(&args),
        "fuzz" => cmd_fuzz(&args),
        "bench" => cmd_bench(&args),
        "demo" => cmd_demo(),
        other => Err(format!("unknown command `{}` (try `tricolor help`)", other)),
    };
    if let Err(e) = r {
        die(&e);
    }
}

fn load_program(args: &Args) -> Result<(String, Vec<prog::Op>), String> {
    let n: u64 = args.num("-n", 200)?;
    let seed: u64 = args.num("--seed", 1)?;
    if let Some(w) = args.get("-w") {
        return Ok((w.to_string(), workload(w, n, seed)?));
    }
    let path = args.pos.first().ok_or("run needs a script path or -w <workload>")?;
    let src = std::fs::read_to_string(path).map_err(|e| format!("cannot read {}: {}", path, e))?;
    Ok((path.clone(), prog::parse(&src).map_err(|e| format!("{}: {}", path, e))?))
}

fn cmd_gen(args: &Args) -> Result<(), String> {
    let name = args.pos.first().ok_or("gen needs a workload name")?;
    let n: u64 = args.num("-n", 200)?;
    let seed: u64 = args.num("--seed", 1)?;
    print!("{}", prog::print(&workload(name, n, seed)?));
    Ok(())
}

fn names(args: &Args) -> Result<Vec<String>, String> {
    match args.get("--gc").unwrap_or("all") {
        "all" => Ok(COLLECTORS.iter().map(|s| s.to_string()).collect()),
        s => {
            let v: Vec<String> = s.split(',').map(|x| x.to_string()).collect();
            for n in &v {
                if !ALL_NAMES.contains(&n.as_str()) {
                    return Err(format!("unknown collector `{}` (choose from: {})", n, ALL_NAMES.join(", ")));
                }
            }
            Ok(v)
        }
    }
}

fn cmd_run(args: &Args) -> Result<(), String> {
    let (label, p) = load_program(args)?;
    let max_ops: u64 = args.num("--max-ops", 400_000_000)?;
    let heap: usize = match args.get("--heap") {
        Some(_) => args.num("--heap", 0)?,
        None => suggest_heap(&p, max_ops),
    };
    // default: ~50 oracle comparisons per run (an exact snapshot per op would be quadratic)
    let compare_default = {
        (count_ops(&p) / 50).max(1000)
    };
    let opts = DiffOpts {
        verify_every: args.num("--verify", 0)?,
        compare_every: args.num("--compare", compare_default)?,
        stress: args.has("--stress"),
        quota: args.num("--quota", 0)?,
        trigger: args.num("--trigger", 0)?,
        max_ops,
    };
    println!("program: {}   heap: {} words   oracle peak live: {} words", label, heap, oracle_peak(&p, max_ops));
    println!(
        "{:<13} {:>9} {:>8} {:>7} {:>8} {:>8} {:>10}  {}",
        "collector", "ops", "live obj", "cycles", "pauses", "max work", "digest", "result"
    );
    let mut failed = false;
    let mut digests = std::collections::BTreeSet::new();
    for n in names(args)? {
        let o = differential(&p, &n, heap, &opts)?;
        digests.insert(o.digest);
        println!(
            "{:<13} {:>9} {:>8} {:>7} {:>8} {:>8} {:>10x}  {}",
            o.collector,
            o.ops,
            o.live_objects,
            o.stats.cycles,
            o.stats.n_pauses,
            o.stats.max_pause_work(),
            o.digest & 0xffff_ffff,
            match &o.error {
                None => "ok".to_string(),
                Some(e) => {
                    failed = true;
                    format!("FAIL: {}", e)
                }
            }
        );
    }
    if failed {
        return Err("one or more collectors failed".into());
    }
    if digests.len() == 1 {
        println!("all collectors agree with the oracle (digest identical)");
    }
    Ok(())
}

fn cmd_fuzz(args: &Args) -> Result<(), String> {
    if args.has("--inject") {
        return cmd_inject(args);
    }
    let seeds: u64 = args.num("--seeds", 200)?;
    let start: u64 = args.num("--start", 0)?;
    let len: usize = args.num("--len", 800)?;
    let stress = args.has("--stress");
    let quota: usize = args.num("--quota", 0)?;
    let trigger: usize = args.num("--trigger", 0)?;
    let ns = names(args)?;
    let mut fails = 0;
    for seed in start..start + seeds {
        let p = random_program(seed, len, 8);
        let heap = suggest_heap(&p, 400_000_000);
        for n in &ns {
            let o = differential(&p, n, heap, &DiffOpts { verify_every: 1, compare_every: 1, stress, quota, trigger, ..Default::default() })?;
            if let Some(e) = o.error {
                fails += 1;
                println!("seed {:>5} {:<13} FAIL: {}", seed, n, e);
            }
        }
    }
    println!("fuzzed {} programs x {} collectors: {} failure(s)", seeds, ns.len(), fails);
    if fails > 0 {
        Err(format!("{} failures", fails))
    } else {
        Ok(())
    }
}

fn cmd_inject(args: &Args) -> Result<(), String> {
    let seeds: u64 = args.num("--seeds", 300)?;
    let len: usize = args.num("--len", 2000)?;
    println!("mutation test: {} programs x {} ops per broken collector (quota 1, trigger 1%, verify+compare every op)", seeds, len);
    let mut missed = vec![];
    for name in BUGGY {
        let (mut caught, mut first) = (0u64, None);
        for seed in 0..seeds {
            let p = random_program(seed, len, 8);
            let heap = suggest_heap(&p, 400_000_000);
            let o = differential(&p, name, heap, &DiffOpts { verify_every: 1, compare_every: 1, quota: 1, trigger: 1, ..Default::default() })?;
            if let Some(e) = o.error {
                caught += 1;
                first.get_or_insert((seed, e));
            }
        }
        match first {
            Some((seed, e)) => println!("  {:<13} caught {:>3}/{}  first at seed {}: {}", name, caught, seeds, seed, e),
            None => {
                println!("  {:<13} NOT CAUGHT in {} programs", name, seeds);
                missed.push(*name);
            }
        }
    }
    if missed.is_empty() {
        println!("all injected bugs detected");
        Ok(())
    } else {
        Err(format!("fuzzer missed: {}", missed.join(", ")))
    }
}

fn cmd_demo() -> Result<(), String> {
    struct Demo {
        title: &'static str,
        src: &'static str,
        heap: usize,
        quota: usize,
        trigger: usize,
        good: &'static [&'static str],
        bad: &'static str,
    }
    let demos = [
        Demo {
            title: "HIDE THE POINTER — a black object is handed the only pointer to a white object while the unscanned holder is erased",
            src: include_str!("../examples/hide-the-pointer.gc"),
            heap: 4000,
            quota: 1,
            trigger: 1,
            good: &["inc-dijkstra", "inc-yuasa"],
            bad: "inc-none",
        },
        Demo {
            title: "OLD POINTS TO YOUNG — an old object becomes the sole owner of a nursery object",
            src: include_str!("../examples/young-hidden.gc"),
            heap: 4000,
            quota: 0,
            trigger: 0,
            good: &["gen"],
            bad: "gen-noremset",
        },
        Demo {
            title: "STALE MARK BITS — a sweep that forgets to unmark survivors leaks everything on the next cycle",
            src: "new r0 2\ngc\ngc\n",
            heap: 1000,
            quota: 0,
            trigger: 0,
            good: &["ms"],
            bad: "ms-keepmarks",
        },
    ];
    for d in demos {
        println!("\n== {}", d.title);
        let p = prog::parse(d.src)?;
        for n in d.good.iter().chain(std::iter::once(&d.bad)) {
            let o = differential(&p, n, d.heap, &DiffOpts { verify_every: 1, compare_every: 1, quota: d.quota, trigger: d.trigger, ..Default::default() })?;
            let broken = n == &d.bad;
            match (&o.error, broken) {
                (None, false) => println!("  {:<13} ok — every op verified, final state == oracle", n),
                (Some(e), true) => println!("  {:<13} CAUGHT: {}", n, e),
                (Some(e), false) => return Err(format!("{} should be correct but failed: {}", n, e)),
                (None, true) => return Err(format!("{} is broken but was not caught", n)),
            }
        }
    }
    println!("\nall broken collectors caught, all correct collectors clean");
    Ok(())
}

fn cmd_bench(args: &Args) -> Result<(), String> {
    use tricolor::report::*;
    let wls: Vec<String> = if args.pos.is_empty() { WORKLOADS.iter().map(|s| s.to_string()).collect() } else { args.pos.clone() };
    let n: u64 = args.num("-n", 2000)?;
    let seed: u64 = args.num("--seed", 1)?;
    let quota: usize = args.num("--quota", 0)?;
    let samples: usize = args.num("--samples", 40)?;
    let ns = names(args)?;
    let mut groups = vec![];
    for w in &wls {
        let p = workload(w, n, seed)?;
        let heap = match args.get("--heap") {
            Some(_) => args.num("--heap", 0)?,
            None => suggest_heap(&p, 400_000_000),
        };
        println!("\n== {}  (n={}, heap {} words, {} ops)", w, n, heap, count_ops(&p));
        let rows = bench(w, &p, heap, &ns, quota, samples)?;
        print!("{}", text_table(&rows));
        groups.push((w.clone(), rows));
    }
    if let Some(path) = args.get("--html") {
        let h = html("Tricolor — collector benchmark", &groups);
        std::fs::write(path, h).map_err(|e| format!("cannot write {}: {}", path, e))?;
        println!("\nwrote {}", path);
    }
    if groups.iter().any(|(_, r)| r.iter().any(|x| x.error.is_some())) {
        return Err("some collector failed or diverged from the oracle".into());
    }
    Ok(())
}
