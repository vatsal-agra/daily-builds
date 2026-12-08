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
  tricolor list                                   list collectors and workloads

RUN OPTIONS
  --gc NAME|all     ms | semi | gen | inc-dijkstra | inc-yuasa | inc-none | all   (default all)
  --heap WORDS      heap budget in words (default: sized from the oracle's live-set peak)
  -n N              workload size parameter (default 200)    --seed S   (graph workload)
  --verify K        verify heap structure & invariants every K ops (0 = off)
  --compare K       compare against the oracle every K ops   (default 1000)
  --stress          collect before every allocation
  --quota Q         incremental collector: objects scanned per mutator op (default 4)

FUZZ OPTIONS
  --seeds N (200)  --start S (0)  --len L (800)  --gc NAME|all  --stress  --quota Q
";

struct Args {
    pos: Vec<String>,
    flags: Vec<(String, Option<String>)>,
}
impl Args {
    fn parse(v: &[String]) -> Result<Args, String> {
        let mut a = Args { pos: vec![], flags: vec![] };
        let valued = ["--gc", "--heap", "-n", "--seed", "--verify", "--compare", "--quota", "--seeds", "--start", "--len", "-w", "--html", "--out"];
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
                if s == "--stress" || s == "--no-inject" {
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
    let heap: usize = match args.get("--heap") {
        Some(_) => args.num("--heap", 0)?,
        None => suggest_heap(&p),
    };
    let opts = DiffOpts {
        verify_every: args.num("--verify", 0)?,
        compare_every: args.num("--compare", 1000)?,
        stress: args.has("--stress"),
        quota: args.num("--quota", 0)?,
    };
    println!("program: {}   heap: {} words   oracle peak live: {} words", label, heap, oracle_peak(&p));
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
    let seeds: u64 = args.num("--seeds", 200)?;
    let start: u64 = args.num("--start", 0)?;
    let len: usize = args.num("--len", 800)?;
    let stress = args.has("--stress");
    let quota: usize = args.num("--quota", 0)?;
    let ns = names(args)?;
    let mut fails = 0;
    for seed in start..start + seeds {
        let p = random_program(seed, len, 8);
        let heap = suggest_heap(&p);
        for n in &ns {
            let o = differential(&p, n, heap, &DiffOpts { verify_every: 1, compare_every: 1, stress, quota })?;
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
