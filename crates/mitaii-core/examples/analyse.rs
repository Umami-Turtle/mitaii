//! Prints how the engine splits and reads subtitle lines, for checking an
//! analyser by eye (W61). Reads one line per line of a text file and prints,
//! for each, the words as `text{dictionary form}[reading]/pos`, the
//! expressions after `+`, and with `--gloss` each word's short meaning.
//!
//!     cargo run --release -p mitaii-core --example analyse -- ja lines.txt [--gloss] [--corpus] [--packs dir]
//!
//! `--corpus` prints the corpus format of `tests/corpus.rs` instead.

use mitaii_core::engine::Language;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use std::path::PathBuf;

fn open(dir: PathBuf) -> Result<Language, Box<dyn std::error::Error>> {
    let pack = DictionaryPack::from_bytes(std::fs::read(dir.join("dictionary.pack"))?)?;
    let files: Option<Vec<Vec<u8>>> = TOKENIZER_FILES
        .iter()
        .map(|name| std::fs::read(dir.join("tokenizer").join(name)).ok())
        .collect();
    let tokenizer = match files {
        Some(files) => Some(Tokenizer::new(TokenizerFiles::from_ordered(files)?)?),
        None => None,
    };
    Ok(Language::new(pack, tokenizer))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [lang, path, rest @ ..] = args.as_slice() else {
        return Err("usage: analyse <lang> <lines.txt> [--gloss] [--corpus] [--packs dir]".into());
    };
    let packs = rest
        .iter()
        .position(|a| a == "--packs")
        .and_then(|i| rest.get(i + 1))
        .map_or_else(
            || PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs"),
            PathBuf::from,
        );
    let (gloss, corpus) = (rest.iter().any(|a| a == "--gloss"), rest.iter().any(|a| a == "--corpus"));
    let language = open(packs.join(lang))?;
    let text = std::fs::read_to_string(path)?;
    // `--entries`: what the dictionary has under each line, taken as one word.
    if rest.iter().any(|a| a == "--entries") {
        for word in text.lines().filter(|l| !l.is_empty()) {
            for t in language.analyze(&[word]).iter().flatten() {
                for e in language.entries(t.entry_ids.as_deref().unwrap_or_default()) {
                    println!("{word}\t{}\t{}\t{:?}\t{:?}\t{:?}", e.headword, e.reading.as_deref().unwrap_or(""), e.freq, e.pos, e.senses.iter().map(|s| s.glosses.join("; ")).collect::<Vec<_>>());
                }
            }
        }
        return Ok(());
    }
    let lines: Vec<&str> = text.lines().filter(|l| !l.is_empty() && !l.starts_with('#')).collect();
    for (line, tokens) in lines.iter().zip(language.analyze(&lines)) {
        println!("> {line}");
        let words = tokens.iter().filter(|t| t.is_word).map(|t| {
            let mut out = t.text.clone();
            if let Some(lemma) = t.lemma.as_deref().filter(|l| *l != t.text) {
                out += &format!("{{{lemma}}}");
            }
            if !corpus {
                let said = t.spoken.as_deref().or(t.reading.as_deref()).unwrap_or("").replace(' ', "");
                out += &format!("[{said}]/{}", t.pos.as_deref().unwrap_or("?"));
            }
            out
        });
        println!("{}", words.collect::<Vec<_>>().join(if corpus { " " } else { "  " }));
        let mut seen = Vec::new();
        for e in tokens.iter().filter_map(|t| t.expression.as_ref()) {
            if !seen.contains(&e.start) {
                seen.push(e.start);
                println!("+ {}", e.lemma);
            }
        }
        if gloss {
            for t in tokens.iter().filter(|t| t.is_word) {
                println!("    {} = {}", t.text, t.gloss.as_deref().unwrap_or("-"));
            }
        }
        if corpus {
            println!();
        }
    }
    Ok(())
}
