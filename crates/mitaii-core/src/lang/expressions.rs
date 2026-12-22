//! Multi-word expressions: a second, longest-match pass over runs of tokens
//! against the dictionary's phrases ("auf jeden Fall", "よろしくお願いします",
//! "不好意思"), so a phrase can be underlined and looked up as one unit.
//!
//! The words keep their own analysis; every word of a phrase also carries the
//! phrase as its [`Expression`].

use super::lookup::{MAX_PHRASE_WORDS, decapitalize, phrase_key, unspaced_script};
use super::support::sort_by_frequency;
use super::{Expression, LanguageSupport, Token};
use crate::dict::{Entry, Found, SHORT_GLOSS, short_gloss};
use std::rc::Rc;

/// The longest phrase looked for in scripts without spaces, in characters.
const MAX_UNSPACED_CHARS: usize = 16;

fn written_without_spaces(t: &Token) -> bool {
    t.text.chars().next().is_some_and(unspaced_script)
}

/// The keys a run of words may be listed under: as written, with a capital
/// that only starts the sentence lowered, and with the last word in its
/// dictionary form ("気をつけて" → "気をつける").
fn keys(tokens: &[Token], from: usize, to: usize, spaced: bool) -> Vec<String> {
    let key = if spaced {
        match phrase_key(from, to, tokens) {
            Some(key) => key,
            None => return Vec::new(),
        }
    } else {
        // Without spaces the words must touch.
        if tokens[from..=to].iter().any(|t| !t.is_word) {
            return Vec::new();
        }
        let key: String = tokens[from..=to].iter().map(|t| t.text.as_str()).collect();
        if key.chars().count() > MAX_UNSPACED_CHARS {
            return Vec::new();
        }
        key
    };
    let mut out = vec![key.clone()];
    let last = &tokens[to];
    if let Some(lemma) = last.lemma.as_deref().filter(|l| *l != last.text)
        && let Some(stem) = key.strip_suffix(last.text.as_str())
    {
        out.push(format!("{stem}{lemma}"));
    }
    if spaced {
        let lowered: Vec<String> = out.iter().filter_map(|k| decapitalize(k)).collect();
        out.extend(lowered);
    }
    out
}

fn expression<S: LanguageSupport + ?Sized>(
    support: &S,
    tokens: &[Token],
    from: usize,
    to: usize,
    entries: &[Rc<Entry>],
    found: &Found,
) -> Expression {
    let best = &entries[0];
    Expression {
        start: tokens[from].start,
        end: tokens[to].end,
        text: tokens[from..=to].iter().map(|t| t.text.as_str()).collect(),
        lemma: best.headword.clone(),
        reading: support.display_reading(best),
        entry_ids: entries.iter().map(|e| e.id).collect(),
        gloss: short_gloss(best, SHORT_GLOSS),
        item_key: support.entry_item_key_in(best, found),
    }
}

/// Finds the phrases in one analysed line, longest first and left to right,
/// and records them on their words.
pub(crate) fn mark<S: LanguageSupport + ?Sized>(support: &S, tokens: &mut [Token], found: &Found) {
    let words: Vec<usize> = (0..tokens.len()).filter(|i| tokens[*i].is_word).collect();
    let mut i = 0;
    while i < words.len() {
        let from = words[i];
        let spaced = support.features().spaced && !written_without_spaces(&tokens[from]);
        let longest = (words.len() - i).min(MAX_PHRASE_WORDS);
        let mut taken = 1;
        'span: for count in (2..=longest).rev() {
            let to = words[i + count - 1];
            for key in keys(tokens, from, to, spaced) {
                let span: Vec<&Token> = tokens[from..=to].iter().filter(|t| t.is_word).collect();
                let mut entries: Vec<Rc<Entry>> = found
                    .get(&key)
                    .iter()
                    .filter(|e| support.accepts_expression(e, &span))
                    .cloned()
                    .collect();
                if entries.is_empty() {
                    continue;
                }
                sort_by_frequency(&mut entries);
                let found_expression = expression(support, tokens, from, to, &entries, found);
                for t in tokens[from..=to].iter_mut().filter(|t| t.is_word) {
                    t.expression = Some(found_expression.clone());
                }
                taken = count;
                break 'span;
            }
        }
        i += taken;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::lang::support::support_for;
    use crate::test_support::entry;

    fn analyze(lang: &str, line: &str, dict: &MemoryDictionary) -> Vec<Token> {
        let found = Found::new(dict);
        let support = support_for(lang, false);
        let mut tokens = support.analyze(&[line], None, &found).remove(0);
        mark(support, &mut tokens, &found);
        tokens
    }

    #[test]
    fn finds_german_phrases_at_the_start_of_a_sentence_too() {
        let dict = MemoryDictionary::new([
            entry(1, "auf", "prep", "on"),
            entry(2, "jeden", "det", "every"),
            entry(3, "Fall", "noun", "case"),
            entry(4, "auf jeden Fall", "phrase", "definitely"),
            entry(5, "ja", "particle", "yes"),
        ]);
        let tokens = analyze("de", "Ja, auf jeden Fall.", &dict);
        let marked: Vec<&str> = tokens
            .iter()
            .filter(|t| t.expression.is_some())
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(marked, ["auf", "jeden", "Fall"]);
        let e = tokens[3].expression.as_ref().unwrap();
        assert_eq!((e.start, e.end, e.text.as_str()), (4, 18, "auf jeden Fall"));
        assert_eq!(
            (e.gloss.as_str(), e.item_key.as_str()),
            ("definitely", "auf jeden Fall|phrase")
        );
        assert_eq!(e.entry_ids, [4]);
        // The words keep their own meanings.
        assert_eq!(tokens[7].gloss.as_deref(), Some("case"));

        let tokens = analyze("de", "Auf jeden Fall!", &dict);
        assert_eq!(
            tokens[0].expression.as_ref().unwrap().lemma,
            "auf jeden Fall"
        );
    }

    #[test]
    fn does_not_join_words_across_a_full_stop() {
        let dict = MemoryDictionary::new([entry(1, "an sich", "phrase", "in itself")]);
        let tokens = analyze("de", "Fang an. Sich freuen", &dict);
        assert!(tokens.iter().all(|t| t.expression.is_none()));
        let tokens = analyze("fr", "c'est an sich", &dict);
        assert!(tokens.iter().any(|t| t.expression.is_some()));
    }
}
