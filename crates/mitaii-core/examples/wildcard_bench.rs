//! W65 (DICT-32): `*…` patterns on a real pack: the walk over the index against the text of its keys.
//!
//!   cargo run --release -p mitaii-core --example wildcard_bench -- <pack file> '*食べる' '*tisch' …
use mitaii_core::pack::DictionaryPack;
use mitaii_core::search::{Glob, KeyText};
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let bytes = std::fs::read(args.next().expect("a pack file")).unwrap();
    let pack = DictionaryPack::from_bytes(bytes).unwrap();
    let t = Instant::now();
    let keys = KeyText::build(&pack);
    println!("{} keys, {:.1} MB of text, built in {:.0} ms", pack.key_count(), keys.size() as f64 / 1e6, t.elapsed().as_secs_f64() * 1e3);
    for pattern in args {
        let glob = Glob::new(&pattern).unwrap();
        let mut walked = Vec::new();
        let t = Instant::now();
        pack.for_each_match(glob.clone(), 60_000, |key, _| {
            if key[0] >= 0x20 {
                walked.push(String::from_utf8_lossy(key).into_owned());
            }
        });
        let walk = t.elapsed().as_secs_f64() * 1e3;
        let literal = pattern.split(['*', '?']).max_by_key(|l| l.len()).unwrap();
        let mut scanned = Vec::new();
        let t = Instant::now();
        keys.for_each_match(&glob, literal, 60_000, |key| scanned.push(key.to_owned()));
        let scan = t.elapsed().as_secs_f64() * 1e3;
        assert_eq!(walked, scanned, "{pattern}");
        println!("{pattern}: {} keys, {walk:.1} ms walking, {scan:.1} ms scanning", scanned.len());
    }
}
