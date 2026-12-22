//! Prints each line's tokens as one JSON array, for scripts that compare the
//! analysis with a hand-checked set or with another pack (W62).
//!
//!     cargo run --release -p mitaii-core --example tokens -- es lines.txt [--packs dir]
//!
//! Keys: `t` text, `s`/`e` UTF-16 offsets, `w` is a word, `l` dictionary
//! form, `p` part of speech, `x` the expression it belongs to, `g` meaning,
//! `f` what form it is, `m` the word with its marks, `parts` its pieces.

use mitaii_core::engine::Language;
use mitaii_core::pack::DictionaryPack;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [lang, path, rest @ ..] = args.as_slice() else {
        return Err("usage: tokens <lang> <lines.txt> [--packs dir]".into());
    };
    let packs = rest
        .iter()
        .position(|a| a == "--packs")
        .and_then(|i| rest.get(i + 1))
        .map_or_else(
            || PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs"),
            PathBuf::from,
        );
    let pack = DictionaryPack::from_bytes(std::fs::read(packs.join(lang).join("dictionary.pack"))?)?;
    let language = Language::new(pack, None);
    let text = std::fs::read_to_string(path)?;
    let lines: Vec<&str> = text.lines().collect();
    for tokens in language.analyze(&lines) {
        let line: Vec<_> = tokens
            .iter()
            .map(|t| {
                serde_json::json!({
                    "t": t.text, "s": t.start, "e": t.end, "w": t.is_word, "l": t.lemma, "p": t.pos,
                    "x": t.expression.as_ref().map(|e| &e.lemma), "g": t.gloss, "f": t.form, "m": t.marked,
                    "parts": t.parts.iter().flatten().map(|p| (p.text.clone(), p.form.clone().or(p.label.clone()))).collect::<Vec<_>>(),
                })
            })
            .collect();
        println!("{}", serde_json::to_string(&line)?);
    }
    Ok(())
}
