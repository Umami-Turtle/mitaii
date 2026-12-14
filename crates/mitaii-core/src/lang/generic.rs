//! Analysis for any language: Unicode word breaking plus exact and
//! lower-case dictionary matches. Scripts written without spaces (Thai, Lao,
//! Khmer, Burmese, and Japanese or Chinese without their tokenisers) are
//! split by longest dictionary match instead. Languages with their own
//! analyser replace this.

use super::lookup::unspaced_script;
use super::{Token, apply_entries, item_key};
use crate::dict::{Found, Lookup};
use crate::text::has_letter;
use unicode_segmentation::UnicodeSegmentation;

/// The longest word looked for in a script without spaces, in grapheme
/// clusters.
const MAX_UNSPACED_WORD: usize = 12;

/// Splits a line into word and non-word tokens at Unicode word boundaries
/// (UAX #29).
pub fn segment_words(line: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let mut start = 0;
    for segment in line.split_word_bounds() {
        let token = Token::new(segment, start, has_letter(segment));
        start = token.end;
        tokens.push(token);
    }
    tokens
}

fn is_unspaced_word(t: &Token) -> bool {
    t.is_word && t.text.chars().next().is_some_and(unspaced_script)
}

/// Rejoins the pieces UAX #29 cuts scripts without spaces into (it breaks
/// Thai and Han between every character) and splits each run by longest
/// dictionary match, by grapheme cluster so no vowel sign leaves its letter.
/// A run in which the dictionary knows nothing keeps the Unicode breaks.
fn split_unspaced(tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    let mut run: Vec<Token> = Vec::new();
    let flush = |run: &mut Vec<Token>, out: &mut Vec<Token>| {
        if run.len() <= 1 && run.first().is_none_or(|t| t.text.chars().count() <= 1) {
            out.append(run);
            return;
        }
        let text: String = run.iter().map(|t| t.text.as_str()).collect();
        let graphemes: Vec<&str> = text.graphemes(true).collect();
        let mut pieces: Vec<String> = Vec::new();
        let mut known_any = false;
        let mut i = 0;
        while i < graphemes.len() {
            let mut len = (graphemes.len() - i).min(MAX_UNSPACED_WORD);
            while len > 1 && !found.has(&graphemes[i..i + len].concat()) {
                len -= 1;
            }
            let piece = graphemes[i..i + len].concat();
            known_any |= found.has(&piece);
            pieces.push(piece);
            i += len;
        }
        if !known_any {
            out.append(run);
            return;
        }
        let mut start = run[0].start;
        for piece in pieces {
            let token = Token::new(&piece, start, true);
            start = token.end;
            out.push(token);
        }
        run.clear();
    };
    for t in tokens {
        if is_unspaced_word(&t) {
            run.push(t);
        } else {
            flush(&mut run, &mut out);
            out.push(t);
        }
    }
    flush(&mut run, &mut out);
    out
}

pub(crate) fn analyze_found(lines: &[&str], found: &Found) -> Vec<Vec<Token>> {
    lines
        .iter()
        .map(|line| {
            let mut tokens = split_unspaced(segment_words(line), found);
            for t in tokens.iter_mut().filter(|t| t.is_word) {
                let lower = t.text.to_lowercase();
                let mut entries = found.get(&t.text).to_vec();
                if entries.is_empty() {
                    entries = found.get(&lower).to_vec();
                }
                super::support::sort_by_frequency(&mut entries);
                apply_entries(t, &entries);
                let key = item_key(t.lemma.as_deref().unwrap_or(&lower), t.pos.as_deref());
                t.item_key = Some(key);
            }
            tokens
        })
        .collect()
}

pub fn analyze(lines: &[&str], dict: &dyn Lookup) -> Vec<Vec<Token>> {
    analyze_found(lines, &Found::new(dict))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Entry, MemoryDictionary, Sense};

    #[test]
    fn breaks_words_and_keeps_utf16_offsets() {
        let line = "Hé, ça va 😀 bien?";
        let tokens = segment_words(line);
        let words: Vec<_> = tokens
            .iter()
            .filter(|t| t.is_word)
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(words, ["Hé", "ça", "va", "bien"]);
        let utf16: Vec<u16> = line.encode_utf16().collect();
        for t in &tokens {
            assert_eq!(
                String::from_utf16(&utf16[t.start as usize..t.end as usize]).unwrap(),
                t.text
            );
        }
    }

    #[test]
    fn matches_exact_then_lower_case() {
        let dict = MemoryDictionary::new([Entry {
            id: 1,
            headword: "chat".into(),
            pos: vec!["noun".into()],
            senses: vec![Sense {
                glosses: vec!["cat".into()],
                tags: None,
            }],
            keys: vec!["chat".into(), "chats".into()],
            ..Default::default()
        }]);
        let tokens = &analyze(&["Chats noirs"], &dict)[0];
        assert_eq!(tokens[0].lemma.as_deref(), Some("chat"));
        assert_eq!(tokens[0].item_key.as_deref(), Some("chat|noun"));
        assert_eq!(tokens[2].item_key.as_deref(), Some("noirs"));
    }

    #[test]
    fn splits_scripts_without_spaces_by_dictionary_match() {
        let dict = MemoryDictionary::new([
            crate::test_support::entry(1, "ภาษา", "noun", "language"),
            crate::test_support::entry(2, "ไทย", "noun", "Thai"),
        ]);
        let line = "ภาษาไทย ok";
        let tokens = &analyze(&[line], &dict)[0];
        let texts: Vec<_> = tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(texts, ["ภาษา", "ไทย", " ", "ok"]);
        assert_eq!(tokens[1].gloss.as_deref(), Some("Thai"));
        let utf16: Vec<u16> = line.encode_utf16().collect();
        for t in tokens {
            assert_eq!(
                String::from_utf16(&utf16[t.start as usize..t.end as usize]).unwrap(),
                t.text
            );
        }
        // With nothing known, the Unicode breaks stay.
        let empty = MemoryDictionary::default();
        let plain = &analyze(&["本日"], &empty)[0];
        assert_eq!(
            plain.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(),
            ["本", "日"]
        );
    }
}
