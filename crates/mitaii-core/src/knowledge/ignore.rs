//! Words that should not count in comprehension figures (KNOW-18): names,
//! numbers, interjections and junk, recognised automatically, plus anything
//! the learner chose to ignore.
//!
//! Classification is a guess from the analysed line, so it is never stored as
//! a state: the learner's own mark on the word always wins.

use super::{Cause, Comprehension, KnowledgeRecord, KnowledgeState};
use crate::lang::Token;
use crate::text::{is_capitalized, is_letter};
use serde::{Deserialize, Serialize};
use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoIgnore {
    /// A person, place or brand.
    Name,
    /// Digits, or a number written in Chinese characters.
    Number,
    /// An exclamation, filler or sound: "ähm", "hahaha", "Ahhh", えっと.
    Interjection,
    /// Something that is not really a word.
    Junk,
}

/// Parts of speech (as the analysers and packs name them) that are never
/// vocabulary to learn.
fn class_of_pos(pos: &str) -> Option<AutoIgnore> {
    Some(match pos {
        "name" | "propn" | "proper noun" => AutoIgnore::Name,
        "num" | "number" | "numeral" => AutoIgnore::Number,
        "intj" | "interjection" | "filler" => AutoIgnore::Interjection,
        "punct" | "symbol" | "sym" => AutoIgnore::Junk,
        _ => return None,
    })
}

/// Characters that write numbers in Chinese and Japanese.
const CJK_NUMERALS: &str = "〇零一二三四五六七八九十百千万萬亿億兆两兩廿卅";
/// Words made only of those characters that mean something else.
const CJK_NOT_NUMBERS: &[&str] = &["万一", "一一", "千万", "万万", "十分"];

fn is_number(text: &str) -> bool {
    if text.chars().any(char::is_numeric) {
        return true;
    }
    text.chars().all(|c| CJK_NUMERALS.contains(c)) && !CJK_NOT_NUMBERS.contains(&text)
}

/// "Ahhh", "hmmm", "Zzz", "nooo", "あああ": a letter three or more times in a row.
/// "haha", "hehehe": a syllable of h and a vowel, repeated.
fn is_sound(text: &str) -> bool {
    let lower: Vec<char> = text.to_lowercase().chars().collect();
    if lower
        .windows(3)
        .any(|w| w[0] == w[1] && w[1] == w[2] && is_letter(w[0]))
    {
        return true;
    }
    lower.len() >= 4
        && lower.len().is_multiple_of(2)
        && lower[0] == 'h'
        && "aeiou".contains(lower[1])
        && lower.chunks(2).all(|pair| pair == &lower[..2])
}

/// More symbols than letters: "x_x", "a//b".
fn is_junk(text: &str) -> bool {
    let letters = text.chars().filter(|c| is_letter(*c)).count();
    let other = text
        .chars()
        .filter(|c| !is_letter(*c) && !matches!(c, '\'' | '’' | '-' | '.' | '·' | '・'))
        .filter(|c| c.general_category_group() != GeneralCategoryGroup::Mark)
        .count();
    other > letters
}

fn ends_sentence(text: &str) -> bool {
    text.chars()
        .any(|c| matches!(c, '.' | '!' | '?' | '…' | ':' | '。' | '！' | '？'))
}

/// Which words of an analysed line to leave out of comprehension figures, one
/// entry per token (always `None` for spaces and punctuation).
///
/// Names are recognised from the dictionary's part of speech, and in
/// languages with capital letters from a capitalised word the dictionary does
/// not know that does not start a sentence. Whole lines in capitals are not
/// guessed at.
pub fn classify_line(tokens: &[Token]) -> Vec<Option<AutoIgnore>> {
    let words = tokens.iter().filter(|t| t.is_word);
    let (mut upper, mut lower) = (0, 0);
    for c in words.flat_map(|t| t.text.chars()) {
        upper += usize::from(c.is_uppercase());
        lower += usize::from(c.is_lowercase());
    }
    let shouting = lower == 0 && upper >= 3;

    let mut sentence_start = true;
    tokens
        .iter()
        .map(|t| {
            if !t.is_word {
                if ends_sentence(&t.text) {
                    sentence_start = true;
                }
                return None;
            }
            let at_start = std::mem::replace(&mut sentence_start, false);
            if let Some(class) = t.pos.as_deref().and_then(class_of_pos) {
                return Some(class);
            }
            if is_number(&t.text) {
                return Some(AutoIgnore::Number);
            }
            if is_sound(&t.text) {
                return Some(AutoIgnore::Interjection);
            }
            if is_junk(&t.text) {
                return Some(AutoIgnore::Junk);
            }
            let unknown = t.entry_ids.as_ref().is_none_or(Vec::is_empty)
                && t.parts.is_none()
                && t.part_of.is_none();
            let acronym = t.text.chars().filter(|c| is_letter(*c)).count() >= 2
                && t.text.chars().all(|c| !c.is_lowercase())
                && t.text.chars().any(char::is_uppercase);
            if unknown && !shouting && (acronym || (!at_start && is_capitalized(&t.text))) {
                return Some(AutoIgnore::Name);
            }
            None
        })
        .collect()
}

/// What comprehension needs to know about an item the learner has a record of.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct ItemView {
    pub state: KnowledgeState,
    /// True when the current state is the learner's own mark, which overrides
    /// the automatic classes.
    pub marked: bool,
}

impl From<&KnowledgeRecord> for ItemView {
    fn from(r: &KnowledgeRecord) -> Self {
        ItemView {
            state: r.state,
            marked: r.change.is_some_and(|c| c.cause == Cause::Mark),
        }
    }
}

/// Share of the words in analysed lines that the learner knows, counting each
/// occurrence. Left out: spaces and punctuation, separated verb prefixes
/// (counted with their verb), words the learner ignores, and names, numbers,
/// interjections and junk unless the learner marked them. `item` gives the
/// learner's record of an item key, if any.
pub fn comprehension_of_lines(
    lines: &[Vec<Token>],
    item: &dyn Fn(&str) -> Option<ItemView>,
) -> Comprehension {
    let (mut known, mut total, mut excluded) = (0, 0, 0);
    for line in lines {
        for (t, class) in line.iter().zip(classify_line(line)) {
            let (true, None, Some(key)) = (t.is_word, t.part_of, t.item_key.as_deref()) else {
                continue;
            };
            let view = item(key);
            let marked = view.is_some_and(|v| v.marked);
            let state = view.map(|v| v.state);
            if state == Some(KnowledgeState::Ignored) || (class.is_some() && !marked) {
                excluded += 1;
                continue;
            }
            total += 1;
            known += u32::from(state == Some(KnowledgeState::Known));
        }
    }
    Comprehension::new(known, total, excluded)
}

#[cfg(test)]
mod tests {
    use super::super::{KnowledgeEvent, Mark, Rules, replay};
    use super::*;
    use crate::lang::generic::segment_words;
    use std::collections::HashMap;

    /// Splits a line into tokens and gives every word an item key and a
    /// dictionary entry, except the words listed as unknown.
    fn line(text: &str, unknown: &[&str]) -> Vec<Token> {
        let mut tokens = segment_words(text);
        for t in tokens.iter_mut().filter(|t| t.is_word) {
            t.item_key = Some(t.text.to_lowercase());
            if !unknown.contains(&t.text.as_str()) {
                t.entry_ids = Some(vec![1]);
            }
        }
        tokens
    }

    fn classes(tokens: &[Token]) -> Vec<(String, AutoIgnore)> {
        tokens
            .iter()
            .zip(classify_line(tokens))
            .filter_map(|(t, c)| c.map(|c| (t.text.clone(), c)))
            .collect()
    }

    fn named(pairs: &[(&str, AutoIgnore)]) -> Vec<(String, AutoIgnore)> {
        pairs.iter().map(|(t, c)| (t.to_string(), *c)).collect()
    }

    #[test]
    fn finds_names_from_capitals_the_dictionary_does_not_know() {
        use AutoIgnore::Name;
        let tokens = line(
            "Gestern hat Kowalski mit der BBC gesprochen.",
            &["Gestern", "Kowalski", "BBC"],
        );
        // "Gestern" starts the sentence, so its capital says nothing.
        assert_eq!(
            classes(&tokens),
            named(&[("Kowalski", Name), ("BBC", Name)])
        );
        let next = line("Ja. Kowalski kommt.", &["Kowalski"]);
        assert_eq!(classes(&next), vec![]);
        // A line in capitals is not guessed at.
        assert_eq!(
            classes(&line("WO IST KOWALSKI", &["KOWALSKI", "WO", "IST"])),
            vec![]
        );
    }

    #[test]
    fn uses_the_part_of_speech_when_the_analyser_gives_one() {
        let mut tokens = line("Oh, Berlin ist schön", &[]);
        tokens[0].pos = Some("intj".into());
        tokens[3].pos = Some("name".into());
        assert_eq!(
            classes(&tokens),
            named(&[
                ("Oh", AutoIgnore::Interjection),
                ("Berlin", AutoIgnore::Name)
            ])
        );
    }

    #[test]
    fn finds_numbers_sounds_and_junk() {
        use AutoIgnore::*;
        let tokens = line("Ahhh hahaha, 3D und mp3 hmm", &[]);
        assert_eq!(
            classes(&tokens),
            named(&[
                ("Ahhh", Interjection),
                ("hahaha", Interjection),
                ("3D", Number),
                ("mp3", Number)
            ])
        );
        assert!(is_number("三百") && is_number("１２") && !is_number("万一") && !is_number("人"));
        assert!(is_junk("_x_") && !is_junk("l'homme") && !is_junk("ナイト"));
        assert!(!is_sound("Mama") && !is_sound("Haus") && is_sound("hehe"));
    }

    #[test]
    fn counts_comprehension_without_ignored_words_names_or_numbers() {
        let lines = vec![
            line("Kowalski kauft 3 Äpfel und Birnen", &["Kowalski"]),
            line("Hmmm, die Birnen sind gut.", &[]),
        ];
        let rules = Rules::default();
        let mark =
            |state| replay("de", "k", &[KnowledgeEvent::Mark { at: 1, state }], &rules).unwrap();
        let records: HashMap<&str, KnowledgeRecord> = [
            ("kauft", mark(Mark::Known)),
            ("und", mark(Mark::Known)),
            ("die", mark(Mark::Known)),
            ("sind", mark(Mark::Ignored)),
            ("gut", mark(Mark::Known)),
        ]
        .into_iter()
        .collect();
        let item = |key: &str| records.get(key).map(ItemView::from);
        // Words: Kowalski kauft 3 Äpfel und Birnen / Hmmm die Birnen sind gut
        // "Kowalski" is the first word, so it is not taken for a name; "3" is
        // not a word token at all. Left out: Hmmm, sind.
        let c = comprehension_of_lines(&lines, &item);
        assert_eq!((c.known, c.total, c.excluded), (4, 8, 2));

        // Marking a word overrides its automatic class.
        let lines = vec![line("Wir sehen Kowalski", &["Kowalski"])];
        let without = comprehension_of_lines(&lines, &|_| None);
        assert_eq!((without.total, without.excluded), (2, 1));
        let marked = mark(Mark::Known);
        let with = comprehension_of_lines(&lines, &|key| {
            (key == "kowalski").then(|| ItemView::from(&marked))
        });
        assert_eq!((with.known, with.total, with.excluded), (1, 3, 0));
    }

    #[test]
    fn counts_a_separated_prefix_with_its_verb() {
        let mut tokens = line("Ich rufe dich an", &[]);
        tokens.last_mut().unwrap().part_of = Some(2);
        let c = comprehension_of_lines(&[tokens], &|_| None);
        assert_eq!((c.total, c.excluded), (3, 0));
    }
}
