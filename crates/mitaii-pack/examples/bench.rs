//! Measures the pack format's options on real data, to choose its defaults.
//!
//!   cargo run --release -p mitaii-pack --example bench -- <lang> <entries.jsonl.gz> <lines.json> [tokenizer dir]
//!
//! `entries.jsonl.gz` is one JSON entry per line; `lines.json` an array of
//! sentences to analyse.

use mitaii_core::dict::{Entry, Lookup, MemoryDictionary, PackManifest};
use mitaii_core::engine::Language;
use mitaii_core::pack::{Codec, DictionaryPack};
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use mitaii_pack::write::{PackOptions, build_pack};
use std::io::{BufRead, BufReader};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [lang, entries_path, lines_path, rest @ ..] = &args[..] else {
        panic!("usage: bench <lang> <entries.jsonl.gz> <lines.json> [tokenizer dir]")
    };
    let reader = BufReader::new(flate2::read::GzDecoder::new(
        std::fs::File::open(entries_path).unwrap(),
    ));
    let entries: Vec<Entry> = reader
        .lines()
        .map(|l| serde_json::from_str(&l.unwrap()).unwrap())
        .collect();
    let lines: Vec<String> = serde_json::from_slice(&std::fs::read(lines_path).unwrap()).unwrap();
    let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
    let tokenizer = |dir: &String| {
        let files = TOKENIZER_FILES
            .iter()
            .map(|f| std::fs::read(format!("{dir}/{f}")).unwrap())
            .collect();
        Tokenizer::new(TokenizerFiles::from_ordered(files).unwrap()).unwrap()
    };

    // A spread of real keys, in an order that defeats any cache.
    let mut keys: Vec<&str> = entries
        .iter()
        .flat_map(|e| e.keys.iter().map(String::as_str))
        .collect();
    keys.sort_unstable();
    keys.dedup();
    let step = (keys.len() / 100_000).max(1);
    let mut probe: Vec<&str> = keys.iter().step_by(step).copied().collect();
    let mut seed = 0x2545f4914f6cdd1du64;
    for i in (1..probe.len()).rev() {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        probe.swap(i, (seed % (i as u64 + 1)) as usize);
    }
    let raw_json: usize = entries
        .iter()
        .map(|e| serde_json::to_string(e).unwrap().len() + 1)
        .sum();
    println!(
        "{lang}: {} entries, {} keys, {:.1} MB as JSON lines, {} lines to analyse",
        entries.len(),
        keys.len(),
        raw_json as f64 / 1e6,
        lines.len()
    );

    let manifest = PackManifest {
        lang: lang.clone(),
        version: "bench".into(),
        gloss_lang: "en".into(),
        entries: "dictionary.pack".into(),
        ..Default::default()
    };

    // Upper bound for speed: everything decoded in a hash map.
    let t = Instant::now();
    let memory = MemoryDictionary::new(entries.iter().cloned());
    let built = t.elapsed();
    let t = Instant::now();
    let hits: usize = probe.iter().map(|k| memory.lookup(k).len()).sum();
    println!(
        "  hash map of decoded entries: build {:>6.0} ms, lookup {:>6.3} µs/key ({hits} hits)",
        built.as_secs_f64() * 1e3,
        t.elapsed().as_secs_f64() * 1e6 / probe.len() as f64
    );

    println!(
        "  {:<8} {:>5} {:>9} {:>8} {:>9} {:>10} {:>11} {:>12} {:>12}",
        "codec",
        "block",
        "file MB",
        "build s",
        "load ms",
        "ids µs/key",
        "full µs/key",
        "cold µs/line",
        "warm µs/line"
    );
    let variants: &[(Codec, u32, i32)] = &[
        (Codec::None, 1, 0),
        (Codec::None, 4, 0),
        (Codec::None, 8, 0),
        (Codec::None, 16, 0),
        (Codec::Lz4, 16, 0),
        (Codec::Lz4, 64, 0),
        (Codec::Deflate, 16, 10),
        (Codec::Deflate, 64, 10),
        (Codec::Zstd, 8, 19),
        (Codec::Zstd, 16, 19),
        (Codec::Zstd, 32, 19),
        (Codec::Zstd, 64, 19),
        (Codec::Zstd, 128, 19),
    ];
    for (codec, entries_per_block, level) in variants.iter().copied() {
        let t = Instant::now();
        let (bytes, _) = build_pack(
            manifest.clone(),
            &entries,
            PackOptions {
                codec,
                entries_per_block,
                level,
            },
        );
        let build = t.elapsed();
        let size = bytes.len();
        if let Ok(dir) = std::env::var("DUMP") {
            std::fs::write(
                format!("{dir}/{lang}-{}-{entries_per_block}.pack", codec.name()),
                &bytes,
            )
            .unwrap();
        }
        let copy = bytes.clone();
        let t = Instant::now();
        let pack = DictionaryPack::from_bytes(copy).unwrap();
        let load = t.elapsed();

        let t = Instant::now();
        let ids: usize = probe.iter().map(|k| pack.ids(k).len()).sum();
        let ids_time = t.elapsed();
        let t = Instant::now();
        let full: usize = probe.iter().map(|k| pack.lookup(k).len()).sum();
        let full_time = t.elapsed();
        assert_eq!((ids, full), (hits, hits));

        let language = Language::new(
            DictionaryPack::from_bytes(bytes).unwrap(),
            rest.first().map(tokenizer),
        );
        let t = Instant::now();
        let cold = language.analyze(&lines);
        let cold_time = t.elapsed();
        let t = Instant::now();
        for _ in 0..5 {
            assert_eq!(language.analyze(&lines).len(), cold.len());
        }
        let warm_time = t.elapsed() / 5;
        println!(
            "  {:<8} {:>5} {:>9.2} {:>8.1} {:>9.2} {:>10.3} {:>11.2} {:>12.1} {:>12.1}",
            codec.name(),
            entries_per_block,
            size as f64 / 1e6,
            build.as_secs_f64(),
            load.as_secs_f64() * 1e3,
            ids_time.as_secs_f64() * 1e6 / probe.len() as f64,
            full_time.as_secs_f64() * 1e6 / probe.len() as f64,
            cold_time.as_secs_f64() * 1e6 / lines.len() as f64,
            warm_time.as_secs_f64() * 1e6 / lines.len() as f64,
        );
    }
}
