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
  inferno check <file.dl>                 parse + safety + stratification report only
  inferno plan <file.dl>                  show strata and the join plan of every rule

OPTIONS:
  --naive            use naive instead of semi-naive evaluation
  --no-prov          do not record provenance (less memory)
  --max-tuples N     abort when more than N tuples exist (default 1000000)
  --stats            print evaluation statistics
  --all              print every relation, not only query answers"
    );
    exit(2)
}

struct Cli {
    opts: Options,
    stats: bool,
    all: bool,
    pos: Vec<String>,
}

fn parse_cli(args: &[String]) -> Cli {
    let mut c = Cli { opts: Options::default(), stats: false, all: false, pos: vec![] };
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--naive" => c.opts.mode = Mode::Naive,
            "--no-prov" => c.opts.provenance = false,
            "--stats" => c.stats = true,
            "--all" => c.all = true,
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
    let (vars, rows) = db.query(atom, names);
    let shown = db.prog.fmt_atom(atom, names);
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
        "check" => {
            let path = cli.pos.first().cloned().unwrap_or_else(|| usage());
            let (src, prog) = load(&path);
            match analyze(&prog) {
                Ok(a) => {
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
