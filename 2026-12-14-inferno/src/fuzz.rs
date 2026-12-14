//! Random-program generator and differential checker: naive ≡ semi-naive ≡ no-provenance ≡ magic sets.
use crate::ast::*;
use crate::engine::*;
use crate::{magic, parser};

pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> u64 {
        // splitmix64
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    pub fn chance(&mut self, pct: usize) -> bool {
        self.below(100) < pct
    }
}

const NIDB: usize = 4;

/// Generate a random, always-safe, always-stratified, always-terminating program.
pub fn gen_program(seed: u64, allow_neg: bool) -> String {
    let mut r = Rng(seed ^ 0xD1B5_4A32_D192_ED03);
    let mut s = String::new();
    // extensional facts
    for _ in 0..(6 + r.below(10)) {
        s.push_str(&format!("e0({}, {}).\n", r.below(5), r.below(5)));
    }
    for _ in 0..(3 + r.below(8)) {
        s.push_str(&format!("e1({}, {}).\n", r.below(5), r.below(5)));
    }
    for _ in 0..(2 + r.below(4)) {
        s.push_str(&format!("e2({}).\n", r.below(5)));
    }
    let arity: Vec<usize> = (0..NIDB).map(|_| 1 + r.below(2)).collect();
    let edb = [("e0", 2usize), ("e1", 2), ("e2", 1)];
    let term = |r: &mut Rng, vars: &[String], bias_var: bool| -> String {
        if bias_var || r.chance(75) {
            vars[r.below(vars.len())].clone()
        } else {
            r.below(5).to_string()
        }
    };
    for i in 0..NIDB {
        let nrules = 1 + r.below(3);
        for _ in 0..nrules {
            let pool: Vec<String> = (0..3).map(|k| format!("V{}", k)).collect();
            let mut body: Vec<String> = Vec::new();
            let mut posvars: Vec<String> = Vec::new();
            let npos = 1 + r.below(3);
            for _ in 0..npos {
                // choose predicate: EDB or IDB j (<= i; or any j when negation is off)
                let (name, ar) = if r.chance(45) {
                    let (n, a) = edb[r.below(3)];
                    (n.to_string(), a)
                } else {
                    let maxj = if allow_neg { i } else { NIDB - 1 };
                    let j = r.below(maxj + 1);
                    (format!("p{}", j), arity[j])
                };
                let args: Vec<String> = (0..ar).map(|_| term(&mut r, &pool, false)).collect();
                for a in &args {
                    if a.starts_with('V') && !posvars.contains(a) {
                        posvars.push(a.clone());
                    }
                }
                body.push(format!("{}({})", name, args.join(", ")));
            }
            if posvars.is_empty() {
                // make sure at least one variable is bound
                body.push("e2(V0)".into());
                posvars.push("V0".into());
            }
            let mut head_vars = posvars.clone();
            if allow_neg && i > 0 && r.chance(40) {
                let j = r.below(i);
                let args: Vec<String> = (0..arity[j]).map(|_| term(&mut r, &posvars, false)).collect();
                body.push(format!("not p{}({})", j, args.join(", ")));
            }
            if allow_neg && r.chance(15) {
                body.push(format!("not e2({})", term(&mut r, &posvars, true)));
            }
            if r.chance(35) && posvars.len() >= 2 {
                let a = &posvars[r.below(posvars.len())];
                let b = &posvars[r.below(posvars.len())];
                let op = ["!=", "<", "<=", ">"][r.below(4)];
                body.push(format!("{} {} {}", a, op, b));
            }
            if r.chance(25) {
                let a = posvars[r.below(posvars.len())].clone();
                body.push(format!("W = {} + 1", a));
                body.push("W < 6".into());
                head_vars.push("W".into());
            }
            let hargs: Vec<String> = (0..arity[i]).map(|_| term(&mut r, &head_vars, false)).collect();
            s.push_str(&format!("p{}({}) :- {}.\n", i, hargs.join(", "), body.join(", ")));
        }
    }
    for i in 0..NIDB {
        let args: Vec<String> = (0..arity[i])
            .map(|k| if k == 0 && r.chance(70) { r.below(5).to_string() } else { format!("X{}", k) })
            .collect();
        s.push_str(&format!("?- p{}({}).\n", i, args.join(", ")));
    }
    s
}

pub fn dump(db: &Database) -> Vec<String> {
    let mut v = Vec::new();
    for (p, rel) in db.rels.iter().enumerate() {
        for t in &rel.tuples {
            v.push(db.prog.fmt_tuple(p, t));
        }
    }
    v.sort();
    v
}

pub fn answers(db: &Database, a: &Atom, n: &[String]) -> Vec<String> {
    let (_, rows) = db.query(a, n);
    let mut v: Vec<String> = rows
        .iter()
        .map(|r| r.iter().map(|x| db.prog.fmt_val(*x)).collect::<Vec<_>>().join(","))
        .collect();
    v.sort();
    v
}

#[derive(Default, Debug)]
pub struct FuzzStats {
    pub cases: usize,
    pub magic_checked: usize,
    pub magic_skipped: usize,
    pub tuples: usize,
}

fn eval(src: &str, opts: Options) -> Result<Database, String> {
    let p = parser::parse(src).map_err(|d| format!("parse: {}", d))?;
    let mut db = Database::new(p, opts).map_err(|d| format!("analyze: {}", d))?;
    db.run()?;
    Ok(db)
}

/// Run one differential case; Err describes the first disagreement (with the program).
pub fn check_case(seed: u64, st: &mut FuzzStats) -> Result<(), String> {
    let allow_neg = seed % 3 != 0;
    let src = gen_program(seed, allow_neg);
    let fail = |m: String| Err(format!("seed {}: {}\n--- program ---\n{}", seed, m, src));
    let semi = match eval(&src, Options::default()) {
        Ok(d) => d,
        Err(e) => return fail(format!("semi-naive failed: {}", e)),
    };
    let naive = match eval(&src, Options { mode: Mode::Naive, ..Options::default() }) {
        Ok(d) => d,
        Err(e) => return fail(format!("naive failed: {}", e)),
    };
    let noprov = match eval(&src, Options { provenance: false, ..Options::default() }) {
        Ok(d) => d,
        Err(e) => return fail(format!("no-prov failed: {}", e)),
    };
    if dump(&semi) != dump(&naive) {
        return fail("naive and semi-naive computed different databases".into());
    }
    if dump(&semi) != dump(&noprov) {
        return fail("provenance on/off changed the database".into());
    }
    st.cases += 1;
    st.tuples += semi.total_tuples();
    for (a, n) in semi.prog.queries.clone() {
        let want = answers(&semi, &a, &n);
        match magic::rewrite(&semi.prog, &a, &n) {
            Err(_) => st.magic_skipped += 1,
            Ok(rw) => {
                let mut mdb = match Database::new(rw.prog.clone(), Options::default()) {
                    Ok(d) => d,
                    Err(e) => return fail(format!("magic program rejected: {} (query {})", e, semi.prog.fmt_atom(&a, &n))),
                };
                if let Err(e) = mdb.run() {
                    return fail(format!("magic evaluation failed: {}", e));
                }
                let got = answers(&mdb, &rw.query.0, &rw.query.1);
                if got != want {
                    return fail(format!(
                        "magic answers differ for {}: bottom-up {:?} vs magic {:?}",
                        semi.prog.fmt_atom(&a, &n),
                        want,
                        got
                    ));
                }
                st.magic_checked += 1;
            }
        }
    }
    Ok(())
}
