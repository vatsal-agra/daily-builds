use inferno::analyze::analyze;
use inferno::ast::*;
use inferno::engine::*;
use inferno::parser;
use std::process::exit;

fn usage() -> ! {
    eprintln!(
        "inferno — a Datalog engine

USAGE:
  inferno run <file.dl> [options]         evaluate; print answers to the file's `?-` queries
  inferno query <file.dl> '<atom>'        evaluate, then answer one query, e.g. 'path(a, X)'
  inferno explain <file.dl> '<atom>'      print the proof tree(s) of a derived fact
  inferno whynot <file.dl> '<atom>'       explain why a ground fact is NOT derivable
  inferno magic <file.dl> '<atom>'        goal-directed (magic-sets) evaluation vs full bottom-up
  inferno bench [--size N]                naive vs semi-naive vs magic-sets benchmark
  inferno fuzz [--cases N] [--seed S]     differential fuzzing: naive = semi-naive = magic sets
  inferno repl [file.dl]                  interactive session
  inferno check <file.dl>                 parse + safety + stratification report only
  inferno plan <file.dl>                  show strata and the join plan of every rule

OPTIONS:
  --naive            use naive instead of semi-naive evaluation
  --no-prov          do not record provenance (less memory)
  --max-tuples N     abort when more than N tuples exist (default 1000000)
  --stats            print evaluation statistics
  --all              print every relation, not only query answers
  --show             (magic) print the rewritten program
  --size/--cases/--seed N   benchmark size / fuzz case count / first fuzz seed"
    );
    exit(2)
}

struct Cli {
    opts: Options,
    stats: bool,
    all: bool,
    show: bool,
    num: std::collections::HashMap<String, u64>,
    pos: Vec<String>,
}

fn parse_cli(args: &[String]) -> Cli {
    let mut c = Cli { opts: Options::default(), stats: false, all: false, show: false, num: Default::default(), pos: vec![] };
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--naive" => c.opts.mode = Mode::Naive,
            "--no-prov" => c.opts.provenance = false,
            "--stats" => c.stats = true,
            "--all" => c.all = true,
            "--show" => c.show = true,
            "--size" | "--cases" | "--seed" => {
                let k = args[i].trim_start_matches('-').to_string();
                i += 1;
                let v = args.get(i).and_then(|s| s.parse().ok()).unwrap_or_else(|| {
                    eprintln!("error: --{} needs a non-negative integer", k);
                    exit(2)
                });
                c.num.insert(k, v);
            }
            "--max-tuples" => {
                i += 1;
                c.opts.max_tuples = args.get(i).and_then(|s| s.parse().ok()).unwrap_or_else(|| {
                    eprintln!("error: --max-tuples needs a positive integer");
                    exit(2)
                });
            }
            s if s.starts_with("--") => {
                eprintln!("error: unknown option {}", s);
                usage()
            }
            _ => c.pos.push(args[i].clone()),
        }
        i += 1;
    }
    c
}

fn load(path: &str) -> (String, Program) {
    let src = std::fs::read_to_string(path).unwrap_or_else(|e| {
        eprintln!("error: cannot read {}: {}", path, e);
        exit(1)
    });
    match parser::parse(&src) {
        Ok(p) => (src, p),
        Err(d) => {
            eprintln!("{}", d.render(&src, path));
            exit(1)
        }
    }
}

fn build(path: &str, prog: Program, src: &str, opts: Options) -> Database {
    match Database::new(prog, opts) {
        Ok(d) => d,
        Err(d) => {
            eprintln!("{}", d.render(src, path));
            exit(1)
        }
    }
}

pub fn print_answers(db: &Database, atom: &Atom, names: &[String]) {
    let shown = db.prog.fmt_atom(atom, names);
    print_answers_as(db, atom, names, &shown)
}

pub fn print_answers_as(db: &Database, atom: &Atom, names: &[String], shown: &str) {
    let (vars, rows) = db.query(atom, names);
    if vars.is_empty() {
        println!("?- {}  →  {}", shown, if rows.is_empty() { "false" } else { "true" });
        return;
    }
    println!("?- {}  →  {} answer{}", shown, rows.len(), if rows.len() == 1 { "" } else { "s" });
    for r in &rows {
        let cells: Vec<String> =
            vars.iter().zip(r).map(|(n, v)| format!("{} = {}", n, db.prog.fmt_val(*v))).collect();
        println!("   {}", cells.join(", "));
    }
}

fn print_stats(db: &Database, secs: f64) {
    println!(
        "stats: {} strata, {} rounds, {} rule firings, {} derived tuples ({} total) in {:.1} ms",
        db.analysis.sccs.len(),
        db.stats.rounds,
        db.stats.firings,
        db.stats.derived,
        db.total_tuples(),
        secs * 1000.0
    );
}

fn print_all(db: &Database) {
    for (p, rel) in db.rels.iter().enumerate() {
        if rel.is_empty() {
            continue;
        }
        println!("{} ({} tuples)", db.prog.pred_name(p), rel.len());
        let mut ts: Vec<&Tuple> = rel.tuples.iter().collect();
        ts.sort_by(|a, b| {
            for (x, y) in a.iter().zip(b.iter()) {
                let o = cmp_vals(&db.prog.syms, *x, *y);
                if o != std::cmp::Ordering::Equal {
                    return o;
                }
            }
            std::cmp::Ordering::Equal
        });
        for t in ts {
            println!("   {}.", db.prog.fmt_tuple(p, t));
        }
    }
}


fn run_magic(path: &str, src: &str, prog: Program, a: &Atom, n: &[String], cli: &Cli) {
    let rw = match inferno::magic::rewrite(&prog, a, n) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("magic sets not applicable: {}", e);
            exit(1)
        }
    };
    if cli.show {
        println!("% rewritten program ({} adorned predicates)", rw.adorned_preds);
        for (p, t) in &rw.prog.facts {
            if rw.prog.preds[*p].name.starts_with("m#") {
                println!("{}.", rw.prog.fmt_tuple(*p, t));
            }
        }
        for r in &rw.prog.rules {
            println!("{}", rw.prog.fmt_rule(r));
        }
        println!();
    }
    let mut full = build(path, prog, src, cli.opts.clone());
    let t0 = std::time::Instant::now();
    if let Err(e) = full.run() {
        eprintln!("error: {}", e);
        exit(1)
    }
    let tf = t0.elapsed().as_secs_f64();
    let mut mdb = build(path, rw.prog.clone(), src, cli.opts.clone());
    let t1 = std::time::Instant::now();
    if let Err(e) = mdb.run() {
        eprintln!("error: {}", e);
        exit(1)
    }
    let tm = t1.elapsed().as_secs_f64();
    print_answers_as(&mdb, &rw.query.0, &rw.query.1, &full.prog.fmt_atom(a, n));
    let want = inferno::fuzz::answers(&full, a, n);
    let got = inferno::fuzz::answers(&mdb, &rw.query.0, &rw.query.1);
    println!(
        "verified: magic answers {} the full bottom-up answers",
        if want == got { "are identical to" } else { "DIFFER FROM (BUG)" }
    );
    println!(
        "work: full bottom-up derived {} tuples in {:.1} ms; magic sets derived {} tuples in {:.1} ms",
        full.stats.derived,
        tf * 1000.0,
        mdb.stats.derived,
        tm * 1000.0
    );
    if want != got {
        exit(3)
    }
}

fn run_text(text: &str, opts: Options) -> Result<Database, String> {
    let p = parser::parse(text).map_err(|d| d.render(text, "<input>"))?;
    let mut db = Database::new(p, opts).map_err(|d| d.render(text, "<input>"))?;
    db.run()?;
    Ok(db)
}

fn bench(size: u64) {
    use std::time::Instant;
    let n = if size == 0 { 300 } else { size } as usize;
    println!("{:<34} {:<12} {:>9} {:>10} {:>8}", "workload", "strategy", "ms", "derived", "rounds");
    println!("{}", "-".repeat(78));
    let row = |w: &str, strat: &str, src: &str, opts: Options, magic_q: Option<&str>| {
        let t = Instant::now();
        let (derived, rounds) = if let Some(q) = magic_q {
            let mut p = parser::parse(src).unwrap();
            parser::parse_into(&mut p, &format!("?- {}.", q)).unwrap();
            let (a, nm) = p.queries[p.queries.len() - 1].clone();
            let rw = inferno::magic::rewrite(&p, &a, &nm).unwrap();
            let mut db = Database::new(rw.prog, opts).unwrap();
            db.run().unwrap();
            (db.stats.derived, db.stats.rounds)
        } else {
            let db = run_text(src, opts).unwrap();
            (db.stats.derived, db.stats.rounds)
        };
        println!(
            "{:<34} {:<12} {:>9.1} {:>10} {:>8}",
            w,
            strat,
            t.elapsed().as_secs_f64() * 1000.0,
            derived,
            rounds
        );
    };
    let np = Options { provenance: false, ..Options::default() };
    let naive = Options { mode: Mode::Naive, ..np.clone() };
    // 1. transitive closure of a chain
    let m = n / 3;
    let mut chain = String::new();
    for i in 0..m {
        chain.push_str(&format!("e({},{}).\n", i, i + 1));
    }
    chain.push_str("tc(X,Y) :- e(X,Y).\ntc(X,Z) :- tc(X,Y), e(Y,Z).\n");
    let w = format!("transitive closure, chain({})", m);
    row(&w, "naive", &chain, naive.clone(), None);
    row(&w, "semi-naive", &chain, np.clone(), None);
    row(&w, "magic tc(0,X)", &chain, np.clone(), Some("tc(0, X)"));
    // 2. same generation on a binary tree
    let depth = 10usize;
    let nodes = (1usize << depth) - 1;
    let mut sg = String::new();
    for i in 2..=nodes {
        sg.push_str(&format!("par({},{}).\n", i, i / 2));
    }
    for i in 1..=nodes {
        sg.push_str(&format!("node({}).\n", i));
    }
    sg.push_str("sg(X,X) :- node(X).\nsg(X,Y) :- par(X,A), sg(A,B), par(Y,B).\n");
    let w = format!("same-generation, tree({} nodes)", nodes);
    row(&w, "semi-naive", &sg, np.clone(), None);
    row(&w, "magic sg(700,X)", &sg, np.clone(), Some("sg(700, X)"));
    // 3. reachability on a random graph, one source
    let mut rng = inferno::fuzz::Rng(42);
    let vn = n * 4;
    let mut g = String::new();
    for _ in 0..(vn * 4 / 5) {
        g.push_str(&format!("e({},{}).\n", rng.below(vn), rng.below(vn)));
    }
    g.push_str("reach(X,Y) :- e(X,Y).\nreach(X,Z) :- e(X,Y), reach(Y,Z).\n");
    let w = format!("all-pairs reach, random({} v)", vn);
    row(&w, "semi-naive", &g, np.clone(), None);
    row(&w, "magic reach(0,X)", &g, np.clone(), Some("reach(0, X)"));
}

fn repl(file: Option<String>, cli: &Cli) {
    use std::io::{BufRead, IsTerminal, Write};
    let tty = std::io::stdin().is_terminal();
    let mut text = String::new();
    if let Some(f) = &file {
        text = std::fs::read_to_string(f).unwrap_or_else(|e| {
            eprintln!("error: cannot read {}: {}", f, e);
            exit(1)
        });
    }
    println!("inferno repl — enter facts/rules ending in '.', queries `?- p(X).`, or :help");
    let stdin = std::io::stdin();
    let mut pending = String::new();
    loop {
        if tty {
            print!("{}", if pending.is_empty() { "?> " } else { " > " });
            std::io::stdout().flush().ok();
        }
        let mut line = String::new();
        if stdin.lock().read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let l = line.trim();
        if l.is_empty() && pending.is_empty() {
            continue;
        }
        if pending.is_empty() && l.starts_with(':') {
            let mut it = l[1..].splitn(2, char::is_whitespace);
            let c = it.next().unwrap_or("");
            let arg = it.next().unwrap_or("").trim();
            match c {
                "q" | "quit" | "exit" => break,
                "help" | "h" => println!(
                    ":rules  :facts [pred]  :plan  :explain <atom>  :whynot <atom>  :magic <atom>  :load <file>  :reset  :quit\n\
                     Anything else: a clause (`p(a).`, `q(X) :- p(X).`) is added; `?- atom.` is answered."
                ),
                "reset" => text.clear(),
                "load" => match std::fs::read_to_string(arg) {
                    Ok(t) => {
                        let cand = format!("{}\n{}", text, t);
                        match run_text(&cand, cli.opts.clone()) {
                            Ok(_) => {
                                text = cand;
                                println!("loaded {}", arg)
                            }
                            Err(e) => println!("{}", e),
                        }
                    }
                    Err(e) => println!("error: {}", e),
                },
                "rules" => match parser::parse(&text) {
                    Ok(p) => {
                        for r in &p.rules {
                            println!("{}", p.fmt_rule(r));
                        }
                    }
                    Err(d) => println!("{}", d.render(&text, "<session>")),
                },
                "facts" | "plan" | "explain" | "whynot" | "magic" => {
                    let qtext = if matches!(c, "explain" | "whynot" | "magic") {
                        format!("{}\n?- {}.", text, arg.trim_start_matches("?-").trim().trim_end_matches('.'))
                    } else {
                        text.clone()
                    };
                    match run_text(&qtext, cli.opts.clone()) {
                        Err(e) => println!("{}", e),
                        Ok(db) => match c {
                            "facts" => {
                                for (p, rel) in db.rels.iter().enumerate() {
                                    if rel.is_empty() || (!arg.is_empty() && db.prog.preds[p].name != arg) {
                                        continue;
                                    }
                                    let mut ts: Vec<String> = rel.tuples.iter().map(|t| db.prog.fmt_tuple(p, t)).collect();
                                    ts.sort();
                                    println!("{} ({}): {}", db.prog.pred_name(p), rel.len(), ts.join(". ") + ".");
                                }
                            }
                            "plan" => {
                                for (ri, r) in db.prog.rules.iter().enumerate() {
                                    println!("rule {}: {}", ri, db.prog.fmt_rule(r));
                                    if let Ok(p) = build_plan(&db.prog, ri, None, &vec![false; r.nvars()]) {
                                        for x in p.describe(&db.prog) {
                                            println!("     {}", x);
                                        }
                                    }
                                }
                            }
                            _ => {
                                let (a, n) = db.prog.queries.last().unwrap().clone();
                                let r = match c {
                                    "explain" => inferno::explain::explain_query(&db, &a, &n, 5),
                                    "whynot" => inferno::explain::whynot(&db, &a, &n),
                                    _ => match inferno::magic::rewrite(&db.prog, &a, &n) {
                                        Err(e) => Err(format!("magic sets not applicable: {}", e)),
                                        Ok(rw) => {
                                            let mut m = Database::new(rw.prog, cli.opts.clone()).unwrap();
                                            match m.run() {
                                                Err(e) => Err(e),
                                                Ok(()) => {
                                                    print_answers_as(&m, &rw.query.0, &rw.query.1, &db.prog.fmt_atom(&a, &n));
                                                    Ok(format!(
                                                        "(magic derived {} tuples; full evaluation derived {})\n",
                                                        m.stats.derived, db.stats.derived
                                                    ))
                                                }
                                            }
                                        }
                                    },
                                };
                                match r {
                                    Ok(t) => print!("{}", t),
                                    Err(e) => println!("{}", e),
                                }
                            }
                        },
                    }
                }
                other => println!("unknown command :{} (try :help)", other),
            }
            continue;
        }
        pending.push_str(l);
        pending.push('\n');
        if !l.ends_with('.') {
            continue;
        }
        let clause = std::mem::take(&mut pending);
        if let Err(d) = parser::parse(&clause) {
            println!("{}", d.render(&clause, "<input>"));
            continue;
        }
        if clause.trim_start().starts_with("?-") {
            let cand = format!("{}\n{}", text, clause);
            match run_text(&cand, cli.opts.clone()) {
                Err(e) => println!("{}", e),
                Ok(db) => {
                    for w in db.undefined_in_queries() {
                        println!("{}", w);
                    }
                    let (a, n) = db.prog.queries.last().unwrap().clone();
                    print_answers(&db, &a, &n);
                }
            }
        } else {
            let cand = format!("{}\n{}", text, clause);
            match run_text(&cand, cli.opts.clone()) {
                Err(e) => println!("{}", e),
                Ok(_) => text = cand,
            }
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        usage()
    }
    let cmd = args[0].as_str();
    let cli = parse_cli(&args[1..]);
    match cmd {
        "run" | "query" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let (src, mut prog) = load(&path);
            let mut extra = None;
            if cmd == "query" {
                let q = cli.pos.get(1).cloned().unwrap_or_else(|| usage());
                let before = prog.queries.len();
                let text = format!("?- {}.", q.trim().trim_start_matches("?-").trim().trim_end_matches('.'));
                if let Err(d) = parser::parse_into(&mut prog, &text) {
                    eprintln!("{}", d.render(&text, "<query>"));
                    exit(1)
                }
                extra = Some(before);
            }
            for w in inferno::analyze::warnings(&prog) {
                eprintln!("{}", w);
            }
            let mut db = build(&path, prog, &src, cli.opts.clone());
            let t = std::time::Instant::now();
            if let Err(e) = db.run() {
                eprintln!("error: {}", e);
                exit(1)
            }
            let secs = t.elapsed().as_secs_f64();
            for w in db.undefined_in_queries() {
                eprintln!("{}", w);
            }
            let qs = db.prog.queries.clone();
            for (i, (a, n)) in qs.iter().enumerate() {
                if extra.map_or(true, |b| i >= b) {
                    print_answers(&db, a, n);
                }
            }
            if cli.all || (qs.is_empty() && cmd == "run") {
                print_all(&db);
            }
            if cli.stats {
                print_stats(&db, secs);
            }
        }
        "explain" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let q = cli.pos.get(1).cloned().unwrap_or_else(|| usage());
            let (src, mut prog) = load(&path);
            let text = format!("?- {}.", q.trim().trim_start_matches("?-").trim().trim_end_matches('.'));
            let before = prog.queries.len();
            if let Err(d) = parser::parse_into(&mut prog, &text) {
                eprintln!("{}", d.render(&text, "<query>"));
                exit(1)
            }
            let mut db = build(&path, prog, &src, cli.opts.clone());
            if let Err(e) = db.run() {
                eprintln!("error: {}", e);
                exit(1)
            }
            let (a, n) = db.prog.queries[before].clone();
            match inferno::explain::explain_query(&db, &a, &n, 10) {
                Ok(t) => print!("{}", t),
                Err(e) => {
                    eprintln!("{}", e);
                    exit(1)
                }
            }
        }
        "whynot" | "magic" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let q = cli.pos.get(1).cloned().unwrap_or_else(|| usage());
            let (src, mut prog) = load(&path);
            let text = format!("?- {}.", q.trim().trim_start_matches("?-").trim().trim_end_matches('.'));
            let before = prog.queries.len();
            if let Err(d) = parser::parse_into(&mut prog, &text) {
                eprintln!("{}", d.render(&text, "<query>"));
                exit(1)
            }
            let (a, n) = prog.queries[before].clone();
            if cmd == "magic" {
                run_magic(&path, &src, prog, &a, &n, &cli);
            } else {
                let mut db = build(&path, prog, &src, cli.opts.clone());
                if let Err(e) = db.run() {
                    eprintln!("error: {}", e);
                    exit(1)
                }
                match inferno::explain::whynot(&db, &a, &n) {
                    Ok(t) => print!("{}", t),
                    Err(e) => {
                        eprintln!("{}", e);
                        exit(1)
                    }
                }
            }
        }
        "bench" => bench(cli.num.get("size").copied().unwrap_or(0)),
        "fuzz" => {
            let cases = cli.num.get("cases").copied().unwrap_or(500);
            let seed0 = cli.num.get("seed").copied().unwrap_or(1);
            let mut st = inferno::fuzz::FuzzStats::default();
            for sd in seed0..seed0 + cases {
                if let Err(e) = inferno::fuzz::check_case(sd, &mut st) {
                    eprintln!("FAIL {}", e);
                    exit(1)
                }
            }
            println!(
                "fuzz ok: {} programs ({} tuples total); naive = semi-naive = no-provenance on all; magic sets verified on {} queries ({} skipped: negation/aggregation/no bound arg)",
                st.cases, st.tuples, st.magic_checked, st.magic_skipped
            );
        }
        "repl" => repl(cli.pos.first().cloned(), &cli),
        "check" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let (src, prog) = load(&path);
            for w in inferno::analyze::warnings(&prog) {
                eprintln!("{}", w);
            }
            match analyze(&prog) {
                Ok(a) => {
                    for (i, c) in a.sccs.iter().enumerate() {
                        if !a.rules_by_scc[i].is_empty() {
                            let names: Vec<String> = c.iter().map(|p| prog.pred_name(*p)).collect();
                            println!("  stratum {}: {}", i, names.join(", "));
                        }
                    }
                    println!(
                        "ok: {} predicates, {} facts, {} rules, {} queries, {} strata",
                        prog.preds.len(),
                        prog.facts.len(),
                        prog.rules.len(),
                        prog.queries.len(),
                        a.sccs.len()
                    );
                }
                Err(d) => {
                    eprintln!("{}", d.render(&src, &path));
                    exit(1)
                }
            }
        }
        "plan" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let (src, prog) = load(&path);
            let db = build(&path, prog, &src, cli.opts.clone());
            for (s, comp) in db.analysis.sccs.iter().enumerate() {
                let rules = &db.analysis.rules_by_scc[s];
                if rules.is_empty() {
                    continue;
                }
                let names: Vec<String> = comp.iter().map(|p| db.prog.pred_name(*p)).collect();
                let rec = rules.iter().any(|&ri| {
                    db.prog.rules[ri]
                        .body
                        .iter()
                        .any(|l| matches!(l, Lit::Pos(a) if db.analysis.scc_of[a.pred] == s))
                });
                println!("stratum {}: {}{}", s, names.join(", "), if rec { "   (recursive)" } else { "" });
                for &ri in rules {
                    let r = &db.prog.rules[ri];
                    println!("  rule {}: {}", ri, db.prog.fmt_rule(r));
                    let none = vec![false; r.nvars()];
                    match build_plan(&db.prog, ri, None, &none) {
                        Ok(p) => {
                            for l in p.describe(&db.prog) {
                                println!("      {}", l);
                            }
                        }
                        Err(e) => println!("      error: {}", e),
                    }
                }
            }
        }
        _ => usage(),
    }
}
