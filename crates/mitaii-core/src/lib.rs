//! mitaii's language engine.
//!
//! Pure logic with no I/O: the browser extension runs it as WebAssembly and
//! the desktop app links it natively, so both behave identically.

pub mod dict;
pub mod engine;
pub mod grammar; // W62 (LANG-68)
pub mod knowledge;
pub mod lang;
pub mod pack;
pub mod search;
pub mod srs;
pub mod subtitles;
pub mod text;
pub mod tokenizer;

#[cfg(test)]
pub(crate) mod test_support {
    use crate::dict::{Entry, Sense};
    use std::sync::OnceLock;

    /// A dictionary entry for tests; its only key is the headword.
    pub fn entry(id: u32, headword: &str, pos: &str, gloss: &str) -> Entry {
        Entry {
            id,
            headword: headword.to_owned(),
            pos: vec![pos.to_owned()],
            senses: vec![Sense {
                glosses: vec![gloss.to_owned()],
                tags: None,
            }],
            keys: vec![headword.to_owned()],
            ..Default::default()
        }
    }

    /// Real tokeniser output for the test sentences, recorded from Lindera.
    pub fn fixtures() -> &'static serde_json::Value {
        static FIXTURES: OnceLock<serde_json::Value> = OnceLock::new();
        FIXTURES.get_or_init(|| {
            serde_json::from_str(include_str!("../tests/fixtures/morphemes.json")).unwrap()
        })
    }
}
