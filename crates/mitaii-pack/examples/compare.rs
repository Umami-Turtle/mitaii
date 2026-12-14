//! Checks a pack against a list of entries as JSON lines (the format the
//! earlier TypeScript builder wrote): same entries, same keys.
//!
//!   cargo run --release -p mitaii-pack --example compare -- <dictionary.pack> <entries.jsonl.gz>

use mitaii_core::dict::Entry;
use mitaii_core::pack::DictionaryPack;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let pack = DictionaryPack::from_bytes(std::fs::read(&args[0]).unwrap()).unwrap();
    let reader = BufReader::new(flate2::read::GzDecoder::new(
        std::fs::File::open(&args[1]).unwrap(),
    ));
    let expected: Vec<Entry> = reader
        .lines()
        .map(|l| serde_json::from_str(&l.unwrap()).unwrap())
        .collect();

    let mut different = 0;
    for e in &expected {
        let got = pack.entry(e.id);
        if got.as_ref()
            != Some(&Entry {
                keys: vec![],
                ..e.clone()
            })
        {
            different += 1;
            if different <= 5 {
                println!(
                    "entry {} differs:\n  expected {}\n  got      {}",
                    e.id,
                    serde_json::to_string(e).unwrap(),
                    serde_json::to_string(&got).unwrap()
                );
            }
        }
    }
    let mut by_key: BTreeMap<&str, Vec<u32>> = BTreeMap::new();
    for e in &expected {
        for k in &e.keys {
            by_key.entry(k).or_default().push(e.id);
        }
    }
    let mut key_differences = 0;
    let mut keys_in_pack = 0;
    for (key, ids) in pack.keys() {
        keys_in_pack += 1;
        if by_key.get(key.as_str()) != Some(&ids) {
            key_differences += 1;
            if key_differences <= 5 {
                println!(
                    "key {key:?}: expected {:?}, got {ids:?}",
                    by_key.get(key.as_str())
                );
            }
        }
    }
    println!(
        "{}: {} entries expected, {} in pack, {different} differ; {} keys expected, {keys_in_pack} in pack, {key_differences} differ",
        pack.manifest().lang,
        expected.len(),
        pack.entry_count(),
        by_key.len()
    );
    if different + key_differences > 0
        || expected.len() != pack.entry_count() as usize
        || by_key.len() != keys_in_pack
    {
        std::process::exit(1);
    }
}
