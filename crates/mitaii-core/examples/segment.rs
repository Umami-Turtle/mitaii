//! Prints the word segmentation of every line in a JSON array of strings, as
//! a JSON array of `[text, isWord]` lists. Used to compare the engine's word
//! boundaries with a browser's `Intl.Segmenter`.
//!
//!     cargo run --release -p mitaii-core --example segment -- lines.json > out.json

use mitaii_core::lang::generic::segment_words;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args()
        .nth(1)
        .ok_or("usage: segment <lines.json>")?;
    let lines: Vec<String> = serde_json::from_str(&std::fs::read_to_string(path)?)?;
    let out: Vec<Vec<(String, bool)>> = lines
        .iter()
        .map(|line| {
            segment_words(line)
                .into_iter()
                .map(|t| (t.text, t.is_word))
                .collect()
        })
        .collect();
    println!("{}", serde_json::to_string(&out)?);
    Ok(())
}
