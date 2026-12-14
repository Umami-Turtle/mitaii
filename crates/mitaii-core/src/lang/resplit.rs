//! Re-splitting by the learner. Segmentation is ambiguous (Chinese above
//! all), so the learner can drag across a span and say "this is one word".
//! The span becomes a token of its own, looked up as a whole; tokens it cuts
//! through are split at its edges and their pieces looked up again.
//!
//! The same mechanism keeps such choices: words the learner marked are kept
//! together wherever they occur, which also splits a word that the analyser
//! joined (marking 马马 splits 马马虎虎).

use super::{LanguageSupport, Token};
use crate::dict::Found;
use crate::text::{is_letter, utf16_len};

/// Byte range of the text between two UTF-16 offsets of `s`. Offsets inside
/// a character widen to take all of it.
fn range16(s: &str, start: u32, end: u32) -> (usize, usize) {
    let mut units = 0u32;
    let (mut from, mut to) = (s.len(), s.len());
    for (at, c) in s.char_indices() {
        let next = units + c.len_utf16() as u32;
        if from == s.len() && next > start {
            from = at;
        }
        if units >= end {
            to = at;
            break;
        }
        units = next;
    }
    (from.min(to), to)
}

fn slice16(s: &str, start: u32, end: u32) -> &str {
    let (from, to) = range16(s, start, end);
    &s[from..to]
}

/// The tokens of `line` with `start..end` (UTF-16 offsets) made one word.
/// Offsets inside a character widen to take all of it; an empty or
/// out-of-range span leaves the tokens as they are.
pub(crate) fn force_span<S: LanguageSupport + ?Sized>(
    support: &S,
    line: &str,
    tokens: Vec<Token>,
    start: u32,
    end: u32,
    found: &Found,
) -> Vec<Token> {
    let total = utf16_len(line);
    let end = end.min(total);
    if start >= end {
        return tokens;
    }
    let (from, to) = range16(line, start, end);
    let text = &line[from..to];
    if text.is_empty() {
        return tokens;
    }
    // Snap to the characters actually taken.
    let start = utf16_len(&line[..from]);
    let end = start + utf16_len(text);
    if tokens
        .iter()
        .any(|t| t.start == start && t.end == end && t.is_word)
    {
        return tokens;
    }

    let mut out: Vec<Token> = Vec::with_capacity(tokens.len() + 2);
    let mut new_index: Vec<Option<usize>> = Vec::with_capacity(tokens.len());
    let mut placed = false;
    let piece = |text: &str, at: u32, out: &mut Vec<Token>| {
        if !text.is_empty() {
            out.push(support.word_token(text, at, found));
        }
    };
    for t in &tokens {
        if t.end <= start || t.start >= end {
            if t.start >= end && !placed {
                out.push(support.word_token(text, start, found));
                placed = true;
            }
            new_index.push(Some(out.len()));
            out.push(t.clone());
            continue;
        }
        new_index.push(None);
        if t.start < start {
            piece(slice16(&t.text, 0, start - t.start), t.start, &mut out);
        }
        if !placed {
            out.push(support.word_token(text, start, found));
            placed = true;
        }
        if t.end > end {
            piece(
                slice16(&t.text, end - t.start, t.end - t.start),
                end,
                &mut out,
            );
        }
    }
    if !placed {
        out.push(support.word_token(text, start, found));
    }

    // Links into tokens that no longer exist go; the rest follow their token.
    // Expressions that the new word cuts through no longer hold.
    let cut = |e: &super::Expression| {
        e.start < end && start < e.end && !(start <= e.start && e.end <= end)
    };
    for t in &mut out {
        t.part_of = t
            .part_of
            .and_then(|i| new_index.get(i as usize).copied().flatten())
            .map(|i| i as u32);
        if t.expression.as_ref().is_some_and(cut) {
            t.expression = None;
        }
    }
    out
}

/// True when `start..end` of `line` begins and ends at word edges, for
/// languages written with spaces: a marked "an" must not cut "Mann".
fn at_word_edges(line: &str, from: usize, to: usize) -> bool {
    let before = line[..from].chars().next_back();
    let after = line[to..].chars().next();
    !before.is_some_and(is_letter) && !after.is_some_and(is_letter)
}

/// Keeps each of `words` together wherever it occurs in the line, longest
/// first; an occurrence that overlaps one already kept is left alone.
pub(crate) fn apply_user_words<S: LanguageSupport + ?Sized>(
    support: &S,
    line: &str,
    mut tokens: Vec<Token>,
    words: &[String],
    found: &Found,
) -> Vec<Token> {
    if words.is_empty() {
        return tokens;
    }
    let spaced = support.features().spaced;
    let mut kept: Vec<(u32, u32)> = Vec::new();
    for word in words.iter().filter(|w| !w.is_empty()) {
        for (at, _) in line.match_indices(word.as_str()) {
            let to = at + word.len();
            let unspaced_here = line[at..]
                .chars()
                .next()
                .is_some_and(super::lookup::unspaced_script);
            if spaced && !unspaced_here && !at_word_edges(line, at, to) {
                continue;
            }
            let start = utf16_len(&line[..at]);
            let end = start + utf16_len(word);
            if kept.iter().any(|(s, e)| start < *e && *s < end) {
                continue;
            }
            kept.push((start, end));
            tokens = force_span(support, line, tokens, start, end, found);
        }
    }
    tokens
}

/// Sorts the learner's words longest first, so a longer word wins over a
/// word inside it, and drops duplicates.
pub(crate) fn normalize_user_words(mut words: Vec<String>) -> Vec<String> {
    words.retain(|w| !crate::text::trim(w).is_empty());
    words.sort_by(|a, b| b.chars().count().cmp(&a.chars().count()).then(a.cmp(b)));
    words.dedup();
    words
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Entry, MemoryDictionary};
    use crate::lang::support::support_for;
    use crate::test_support::entry;

    fn zh_dict() -> MemoryDictionary {
        let read = |id, headword: &str, reading: &str, gloss: &str| Entry {
            reading: Some(reading.into()),
            ..entry(id, headword, "", gloss)
        };
        MemoryDictionary::new([
            read(1, "马马虎虎", "ma3 ma3 hu1 hu1", "careless"),
            read(2, "马", "ma3", "horse"),
            read(3, "虎", "hu3", "tiger"),
            read(4, "不好意思", "bu4 hao3 yi4 si5", "to feel embarrassed"),
            read(5, "不好", "bu4 hao3", "no good"),
            read(6, "意思", "yi4 si5", "meaning"),
        ])
    }

    fn texts(tokens: &[Token]) -> Vec<&str> {
        tokens.iter().map(|t| t.text.as_str()).collect()
    }

    #[test]
    fn joins_a_span_into_one_word_and_looks_it_up() {
        let dict = zh_dict();
        let found = Found::new(&dict);
        let zh = support_for("zh", true);
        let line = "真不好意思。";
        let tokens = vec![
            Token::new("真", 0, true),
            Token::new("不好", 1, true),
            Token::new("意思", 3, true),
            Token::new("。", 5, false),
        ];
        let out = force_span(zh, line, tokens, 1, 5, &found);
        assert_eq!(texts(&out), ["真", "不好意思", "。"]);
        assert_eq!(out[1].gloss.as_deref(), Some("to feel embarrassed"));
        assert_eq!(out[1].reading.as_deref(), Some("bù hǎo yì si"));
        assert_eq!((out[1].start, out[1].end), (1, 5));
    }

    #[test]
    fn splits_a_word_the_span_cuts_through() {
        let dict = zh_dict();
        let found = Found::new(&dict);
        let zh = support_for("zh", true);
        let tokens = vec![Token::new("马马虎虎", 0, true)];
        let out = force_span(zh, "马马虎虎", tokens, 1, 3, &found);
        assert_eq!(texts(&out), ["马", "马虎", "虎"]);
        assert_eq!(out[0].gloss.as_deref(), Some("horse"));
        assert_eq!(out[1].gloss, None);
        assert_eq!(out[2].start, 3);
    }

    #[test]
    fn keeps_links_pointing_at_the_right_token() {
        let dict = MemoryDictionary::default();
        let found = Found::new(&dict);
        let de = support_for("de", false);
        let line = "ab cd ef";
        let mut tokens = crate::lang::generic::segment_words(line);
        tokens[4].part_of = Some(0);
        tokens[0].part_of = Some(4);
        // Join "cd" with the space and "e": everything after shifts.
        let out = force_span(de, line, tokens, 3, 7, &found);
        assert_eq!(texts(&out), ["ab", " ", "cd e", "f"]);
        assert_eq!(out[0].part_of, None); // its partner was cut
    }

    #[test]
    fn keeps_the_learners_words_wherever_they_occur() {
        let dict = zh_dict();
        let found = Found::new(&dict);
        let zh = support_for("zh", true);
        let line = "马马虎虎，不好意思";
        let tokens = vec![
            Token::new("马马虎虎", 0, true),
            Token::new("，", 4, false),
            Token::new("不好", 5, true),
            Token::new("意思", 7, true),
        ];
        let words = normalize_user_words(vec![
            "不好意思".into(),
            "马马".into(),
            "马马".into(),
            " ".into(),
        ]);
        assert_eq!(words, ["不好意思", "马马"]);
        let out = apply_user_words(zh, line, tokens, &words, &found);
        assert_eq!(texts(&out), ["马马", "虎虎", "，", "不好意思"]);
    }

    #[test]
    fn marks_spaced_words_only_at_word_edges() {
        let dict = MemoryDictionary::default();
        let found = Found::new(&dict);
        let de = support_for("de", false);
        let line = "Mann an";
        let tokens = crate::lang::generic::segment_words(line);
        let out = apply_user_words(de, line, tokens.clone(), &["an".into()], &found);
        assert_eq!(texts(&out), texts(&tokens));
    }
}
