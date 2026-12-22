//! Measures word splitting against a Universal Dependencies treebank (W75,
//! LANG-57): the share of the treebank's words the engine cuts out exactly,
//! and the share of the engine's words that are the treebank's.
//!
//!     cargo run --release -p mitaii-core --example segscore -- yue yue_hk-ud-test.conllu [--packs dir] [--errors 40]

use mitaii_core::engine::Language;
use mitaii_core::pack::DictionaryPack;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [lang, path, rest @ ..] = args.as_slice() else {
        return Err("usage: segscore <lang> <file.conllu> [--packs dir] [--errors n]".into());
    };
    let option = |name: &str| rest.iter().position(|a| a == name).and_then(|i| rest.get(i + 1));
    let packs = option("--packs").map_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs"), PathBuf::from);
    let errors: usize = option("--errors").map_or(0, |n| n.parse().unwrap_or(40));
    let language = Language::new(DictionaryPack::from_bytes(std::fs::read(packs.join(lang).join("dictionary.pack"))?)?, None);
    let (mut theirs, mut ours, mut same, mut known) = (0usize, 0usize, 0usize, 0usize);
    let mut wrong: HashMap<String, u32> = HashMap::new();
    for block in std::fs::read_to_string(path)?.split("\n\n") {
        let words: Vec<&str> = block.lines().filter(|l| !l.starts_with('#')).filter_map(|l| l.split('\t').nth(1)).collect();
        let line = words.concat();
        let mut at = 0u32;
        let mut gold: HashSet<(u32, u32)> = HashSet::new();
        for w in &words {
            let end = at + w.encode_utf16().count() as u32;
            if w.chars().any(char::is_alphabetic) {
                gold.insert((at, end));
            }
            at = end;
        }
        let tokens = language.analyze(&[&line]).remove(0);
        for t in tokens.iter().filter(|t| t.is_word && t.text.chars().any(char::is_alphabetic)) {
            ours += 1;
            known += usize::from(t.entry_ids.is_some());
            if gold.contains(&(t.start, t.end)) {
                same += 1;
            } else {
                *wrong.entry(t.text.clone()).or_default() += 1;
            }
        }
        theirs += gold.len();
    }
    let share = |a: usize, b: usize| a as f64 * 100.0 / b.max(1) as f64;
    println!("{lang}: {theirs} words, {:.1} % cut out exactly, {:.1} % of ours are theirs, {:.1} % of ours in the dictionary", share(same, theirs), share(same, ours), share(known, ours));
    let mut wrong: Vec<_> = wrong.into_iter().collect();
    wrong.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    println!("{}", wrong.iter().take(errors).map(|(w, n)| format!("{w} {n}")).collect::<Vec<_>>().join(", "));
    Ok(())
}
