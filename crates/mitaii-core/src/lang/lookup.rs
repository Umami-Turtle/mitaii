//! Lookups at a cursor position, Yomitan style: the longest piece of text
//! starting at the cursor that the dictionary knows, inflected forms
//! included. It does not depend on how the analyser split the line, so a
//! lookup still works where the segmentation is wrong, and on any text (a
//! web page, not only subtitles).

use super::LanguageSupport;
use super::generic::segment_words;
use crate::dict::{Entry, Found};
use crate::text::{is_letter, is_space, utf16_len};
use serde::Serialize;
use unicode_script::{Script, UnicodeScript};

/// What a lookup at the cursor found.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupAt {
    /// UTF-16 offsets of the matched text in the text passed in.
    pub start: u32,
    pub end: u32,
    /// The matched text as written.
    pub text: String,
    /// Best first.
    pub entries: Vec<Entry>,
    /// The dictionary form looked up, when it differs from the text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lemma: Option<String>,
    /// What the inflection contributes, innermost first: "causative",
    /// "passive / potential", "past".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reasons: Vec<String>,
}

/// How far a lookup reads past the cursor in scripts without spaces, in
/// characters. JMdict's longest useful keys are well within this.
const MAX_UNSPACED: usize = 24;
/// The most words a phrase lookup spans.
pub(crate) const MAX_PHRASE_WORDS: usize = 8;
/// How much text around the cursor a word lookup reads, in bytes. A whole web
/// page's text may be passed in; only this window is segmented.
const WINDOW_BEFORE: usize = 256;
const WINDOW_AFTER: usize = 768;
/// At most this many entries come back.
const MAX_ENTRIES: usize = 32;

/// W56: a combining mark (vowel signs, tone marks, Arabic harakat).
pub(crate) fn is_mark(c: char) -> bool {
    use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};
    c.general_category_group() == GeneralCategoryGroup::Mark
}

/// Scripts written without spaces between words.
pub(crate) fn unspaced_script(c: char) -> bool {
    matches!(
        c.script(),
        Script::Han
            | Script::Hiragana
            | Script::Katakana
            | Script::Thai
            | Script::Lao
            | Script::Khmer
            | Script::Myanmar
            | Script::Tibetan
    )
}

/// Languages whose writing has no spaces between words, by primary subtag.
pub(crate) fn spaced_language(code: &str) -> bool {
    !matches!(
        code,
        "ja" | "zh" | "yue" | "wuu" | "th" | "lo" | "km" | "my" | "bo" | "dz"
    )
}

/// Byte index of the character at UTF-16 `offset`; an offset inside a
/// surrogate pair counts as that character. `None` past the end.
pub(crate) fn byte_at(text: &str, offset: u32) -> Option<usize> {
    let mut units = 0u32;
    for (at, c) in text.char_indices() {
        let next = units + c.len_utf16() as u32;
        if offset < next {
            return Some(at);
        }
        units = next;
    }
    None
}

pub(crate) fn unspaced_script_at(text: &str, offset: u32) -> bool {
    byte_at(text, offset)
        .and_then(|at| text[at..].chars().next())
        .is_some_and(unspaced_script)
}

fn found_to_owned(entries: &[std::rc::Rc<Entry>]) -> Vec<Entry> {
    entries
        .iter()
        .take(MAX_ENTRIES)
        .map(|e| (**e).clone())
        .collect()
}

/// Longest match from the cursor, character by character: for Japanese,
/// Chinese and other scripts written without spaces.
pub(crate) fn unspaced<S: LanguageSupport + ?Sized>(
    support: &S,
    text: &str,
    offset: u32,
    found: &Found,
) -> Option<LookupAt> {
    let at = byte_at(text, offset)?;
    // W56 (LANG-08): Thai, Lao and Khmer vowel and tone marks are part of
    // their letters, and a piece never ends inside a grapheme cluster.
    let run: Vec<(usize, char)> = text[at..]
        .char_indices()
        .take_while(|(_, c)| is_letter(*c) || is_mark(*c))
        .take(MAX_UNSPACED)
        .collect();
    if run.is_empty() || !is_letter(run[0].1) {
        return None;
    }
    let start16 = utf16_len(&text[..at]);
    let run_end = at + run[run.len() - 1].0 + run[run.len() - 1].1.len_utf8();
    let boundaries: std::collections::HashSet<usize> = {
        use unicode_segmentation::UnicodeSegmentation;
        text[at..run_end]
            .grapheme_indices(true)
            .map(|(i, _)| at + i)
            .chain(std::iter::once(run_end))
            .collect()
    };
    for len in (1..=run.len()).rev() {
        let end = run.get(len).map_or_else(
            || at + run[len - 1].0 + run[len - 1].1.len_utf8(),
            |(i, _)| at + i,
        );
        if !boundaries.contains(&end) {
            continue;
        }
        let piece = &text[at..end];
        if let Some(m) = support.match_word(piece, false, found) {
            return Some(LookupAt {
                start: start16,
                end: start16 + utf16_len(piece),
                text: piece.to_owned(),
                entries: found_to_owned(&m.entries),
                lemma: m.lemma.filter(|l| l != piece),
                reasons: m.reasons,
            });
        }
    }
    None
}

/// The text a phrase over `words` is looked up as: the words as written, with
/// each run of white space between them made one space. `None` when anything
/// but spaces and light punctuation lies between them.
pub(crate) fn phrase_key(from: usize, to: usize, tokens: &[super::Token]) -> Option<String> {
    let mut key = String::new();
    for t in &tokens[from..=to] {
        if t.is_word {
            key.push_str(&t.text);
        } else if t.text.chars().all(|c| is_space(c) || ",'’-".contains(c)) {
            let mut gap = String::new();
            for c in t.text.chars() {
                if is_space(c) {
                    if !gap.ends_with(' ') {
                        gap.push(' ');
                    }
                } else {
                    gap.push(c);
                }
            }
            key.push_str(&gap);
        } else {
            return None;
        }
    }
    Some(key)
}

/// Lower-cases the first character: a phrase at the start of a sentence.
pub(crate) fn decapitalize(s: &str) -> Option<String> {
    let mut chars = s.chars();
    let first = chars.next()?;
    let lower: String = first.to_lowercase().collect();
    (lower != first.to_string()).then(|| lower + chars.as_str())
}

/// Word by word, for languages written with spaces: a phrase starting at the
/// word under the cursor, else the word, else the longest known piece of it
/// (a compound's part).
pub(crate) fn spaced<S: LanguageSupport + ?Sized>(
    support: &S,
    text: &str,
    offset: u32,
    found: &Found,
) -> Option<LookupAt> {
    let mut at = byte_at(text, offset)?;
    // W56: on an Arabic or Hebrew vowel mark, the letter it sits on.
    while text[at..].chars().next().is_some_and(is_mark) && at > 0 {
        at = text[..at].char_indices().next_back().map_or(0, |(i, _)| i);
    }
    let offset = utf16_len(&text[..at]);
    if !text[at..].chars().next().is_some_and(is_letter) {
        return None;
    }
    // A window around the cursor, starting at a space so no word is cut.
    let mut from = crate::text::cut_point(text, at.saturating_sub(WINDOW_BEFORE));
    if from > 0 {
        while from > 0 && !text.is_char_boundary(from) {
            from -= 1;
        }
        if let Some(space) = text[from..at].rfind(is_space) {
            from += space;
        }
    }
    let to = crate::text::cut_point(text, at + WINDOW_AFTER);
    let window = &text[from..to];
    let base16 = utf16_len(&text[..from]);
    let cursor16 = offset - base16;
    let tokens = segment_words(window);
    let w = tokens
        .iter()
        .position(|t| t.is_word && t.start <= cursor16 && cursor16 < t.end)?;
    let sentence_initial = tokens[..w]
        .iter()
        .rev()
        .find(|t| t.is_word || !t.text.trim().is_empty())
        .is_none_or(|t| !t.is_word && t.text.chars().any(|c| ".!?…".contains(c)));
    let result =
        |start: u32, end: u32, entries: &[std::rc::Rc<Entry>], lemma: Option<String>, reasons| {
            let matched = String::from_utf16_lossy(
                &window.encode_utf16().collect::<Vec<u16>>()[start as usize..end as usize],
            );
            LookupAt {
                start: base16 + start,
                end: base16 + end,
                lemma: lemma.filter(|l| *l != matched),
                text: matched,
                entries: found_to_owned(entries),
                reasons,
            }
        };

    // Phrases first, longest first.
    let words: Vec<usize> = (w..tokens.len())
        .filter(|i| tokens[*i].is_word)
        .take(MAX_PHRASE_WORDS)
        .collect();
    for &last in words.iter().skip(1).rev() {
        let Some(key) = phrase_key(w, last, &tokens) else {
            continue;
        };
        for k in std::iter::once(key.clone()).chain(decapitalize(&key)) {
            let entries = found.get(&k);
            if !entries.is_empty() {
                return Some(result(
                    tokens[w].start,
                    tokens[last].end,
                    &entries,
                    Some(k),
                    Vec::new(),
                ));
            }
        }
    }

    let word = &tokens[w];
    if let Some(m) = support.match_word(&word.text, sentence_initial, found) {
        return Some(result(word.start, word.end, &m.entries, m.lemma, m.reasons));
    }

    // The longest known piece: from the cursor when it is inside the word
    // (pointing at "versicherung" in "Krankenversicherungskarte"), then from
    // the word's start.
    let chars: Vec<(u32, char)> = {
        let mut units = word.start;
        word.text
            .chars()
            .map(|c| {
                let here = units;
                units += c.len_utf16() as u32;
                (here, c)
            })
            .collect()
    };
    let inside = chars.iter().rposition(|(u, _)| *u <= cursor16).unwrap_or(0);
    // The whole word was tried already; from inside it, its whole rest counts.
    let starts: Vec<(usize, usize)> = if inside > 0 {
        vec![(inside, chars.len() - inside), (0, chars.len() - 1)]
    } else {
        vec![(0, chars.len() - 1)]
    };
    for (s, longest) in starts {
        for len in (2..=longest).rev() {
            let piece: String = chars[s..s + len].iter().map(|(_, c)| *c).collect();
            if let Some(m) = support.match_word(&piece, false, found) {
                let start = chars[s].0;
                let end = start + utf16_len(&piece);
                return Some(result(start, end, &m.entries, m.lemma, m.reasons));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_character_at_a_utf16_offset() {
        let text = "a𠮷b";
        assert_eq!(byte_at(text, 0), Some(0));
        assert_eq!(byte_at(text, 1), Some(1));
        assert_eq!(byte_at(text, 2), Some(1)); // inside the surrogate pair
        assert_eq!(byte_at(text, 3), Some(5));
        assert_eq!(byte_at(text, 4), None);
    }

    #[test]
    fn builds_phrase_keys_from_words_and_spaces() {
        let line = "Auf  jeden Fall, ja.";
        let tokens = segment_words(line);
        assert_eq!(phrase_key(0, 4, &tokens).as_deref(), Some("Auf jeden Fall"));
        assert_eq!(
            decapitalize("Auf jeden Fall").as_deref(),
            Some("auf jeden Fall")
        );
        assert_eq!(decapitalize("auf"), None);
        // A full stop ends a phrase.
        let tokens = segment_words("Fall. Ja");
        assert_eq!(phrase_key(0, 2, &tokens), None);
    }

    #[test]
    fn knows_which_scripts_have_no_spaces() {
        assert!(unspaced_script('本') && unspaced_script('ห') && unspaced_script('カ'));
        assert!(!unspaced_script('a') && !unspaced_script('я'));
        assert!(!spaced_language("th") && spaced_language("fr"));
    }
}
