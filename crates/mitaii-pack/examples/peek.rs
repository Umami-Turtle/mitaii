//! Prints the entries a pack lists under some written forms, with their
//! meanings from every gloss file next to it.
//!
//!   cargo run -p mitaii-pack --example peek -- <pack folder> <word>...

use mitaii_core::dict::Lookup;
use mitaii_core::pack::DictionaryPack;
use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let dir = PathBuf::from(args.next().expect("usage: peek <pack folder> <word>..."));
    let read = |name: &str| DictionaryPack::from_bytes(std::fs::read(dir.join(name)).unwrap()).unwrap();
    let pack = read("dictionary.pack");
    let glosses: Vec<(String, DictionaryPack)> = pack
        .manifest()
        .glosses
        .iter()
        .map(|g| (g.lang.clone(), read(&g.file)))
        .collect();
    for word in args {
        for e in pack.lookup(&word) {
            println!(
                "{} [{}] {:?} freq={:?} info={}",
                e.headword,
                e.reading.as_deref().unwrap_or(""),
                e.pos,
                e.freq,
                serde_json::to_string(&e.info).unwrap()
            );
            let show = |senses: &[mitaii_core::dict::Sense]| {
                senses
                    .iter()
                    .take(3)
                    .map(|s| s.glosses.join(", "))
                    .collect::<Vec<_>>()
                    .join(" | ")
            };
            println!("    en: {}", show(&e.senses));
            for (lang, g) in &glosses {
                if let Some(ge) = g.entry(e.id).filter(|ge| !ge.senses.is_empty()) {
                    println!("    {lang}: {}", show(&ge.senses));
                }
            }
        }
    }
}
