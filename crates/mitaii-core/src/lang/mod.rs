//! Turning subtitle lines into words the learner can look up.

pub mod de;
pub mod deinflect;
pub mod expressions;
pub mod generic;
pub mod ja;
pub mod ja_words;
pub mod lookup;
pub mod normalize; // W56 (LANG-15)
pub mod resplit;
pub mod tagger; // W57 (LANG-27, LANG-37, LANG-61)
pub mod romanize; // W56 (LANG-11)
pub mod tones;
pub mod zh;
pub mod zhuyin;

mod support;

pub use support::{LanguageInfo, Tier, language_info};
pub(crate) use support::{LanguageSupport, WordMatch, support_for};

use crate::dict::{Entry, InfoValue, SHORT_GLOSS, short_gloss};
use crate::knowledge::KnowledgeState;
use serde::{Deserialize, Serialize};
use std::rc::Rc;

/// A piece of a subtitle line: a word, or the punctuation and spaces between
/// words.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub text: String,
    /// UTF-16 offsets into the line.
    pub start: u32,
    pub end: u32,
    pub is_word: bool,
    /// Dictionary form.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lemma: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pos: Option<String>,
    /// Matching dictionary entries, best guess first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry_ids: Option<Vec<u32>>,
    /// Short meaning for the quick popup.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gloss: Option<String>,
    /// Identity of the thing the learner knows or doesn't: see [`item_key`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_key: Option<String>,
    /// How the surface form breaks down: conjugation chain, compound parts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parts: Option<Vec<TokenPart>>,
    /// Index of the token this one belongs to (a separated verb prefix points
    /// at its verb).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part_of: Option<u32>,
    /// The multi-word expression this word is part of ("auf jeden Fall",
    /// "よろしくお願いします", "不好意思"). Every word of the expression carries
    /// the same value; the words keep their own analysis as well.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expression: Option<Expression>,
    /// Grammatical gender of a noun ("m", "f", "n", ...) from the pack's
    /// `gender` fact, so the line can colour nouns by gender (LANG-23). The
    /// noun's own gender, also in the plural; a compound takes its last
    /// part's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gender: Option<String>,
    /// Chinese: the tone of each character as it is said in this line, 1–4,
    /// or 5 for the neutral tone, after the tone-change rules (三声 sandhi,
    /// 不 and 一) (LANG-53). One per character; absent when the reading does
    /// not line up with the characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tones: Option<Vec<u8>>,
    /// Chinese: the reading with tone marks as said in this line, when a tone
    /// change makes it differ from `reading` (你好 "nǐ hǎo" is said "ní hǎo").
    /// The dictionary's reading stays in `reading`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spoken: Option<String>,
    /// W56 (LANG-11): the word in Latin letters, for languages in other
    /// scripts (Russian "privet", Korean "hangugeo", Thai "paa-sǎa"): by the
    /// script's standard scheme, or the dictionary's romanisation of the
    /// exact word. See `romanize.rs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roman: Option<String>,
}

/// A dictionary phrase found across several tokens of a line.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Expression {
    /// UTF-16 offsets into the line: from the first word's start to the last
    /// word's end.
    pub start: u32,
    pub end: u32,
    /// The expression as written in the line.
    pub text: String,
    /// Its dictionary form.
    pub lemma: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<String>,
    /// Matching dictionary entries, best guess first.
    pub entry_ids: Vec<u32>,
    pub gloss: String,
    /// The expression's own knowledge item, separate from its words'.
    pub item_key: String,
}

impl Token {
    pub fn new(text: &str, start: u32, is_word: bool) -> Self {
        Token {
            text: text.to_owned(),
            start,
            end: start + crate::text::utf16_len(text),
            is_word,
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenPart {
    pub text: String,
    /// What this piece contributes, such as "past" or "causative", or a
    /// compound part's meaning.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lemma: Option<String>,
    /// A compound part's own knowledge item, so each part can be coloured by
    /// what the learner knows of it. Absent for conjugation endings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_key: Option<String>,
    /// A compound part's dictionary entries, best guess first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry_ids: Option<Vec<u32>>,
}

/// A compound is likely understandable without a lookup when the learner
/// knows every one of its parts. Parts the learner ignores (too easy to
/// track) count as understood, but at least one part must be known.
/// `part_states` holds the state of each part's item, `None` for parts with
/// no record yet.
pub fn likely_understandable(part_states: &[Option<KnowledgeState>]) -> bool {
    use KnowledgeState::{Ignored, Known};
    part_states.contains(&Some(Known))
        && part_states
            .iter()
            .all(|s| matches!(s, Some(Known) | Some(Ignored)))
}

/// A unit of morphological analysis as Lindera produces it (IPADIC-style
/// fields).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Morpheme {
    pub surface: String,
    pub pos: String,
    pub pos2: String,
    pub conj_type: String,
    pub conj_form: String,
    pub base: String,
    pub reading: String,
}

/// Knowledge is tracked per (lemma, reading or part of speech), never per
/// surface form, so "ging" and "gehen" are one item while "Morgen" (noun) and
/// "morgen" (adverb) are two.
pub fn item_key(lemma: &str, discriminator: Option<&str>) -> String {
    match discriminator {
        Some(d) if !d.is_empty() => format!("{lemma}|{d}"),
        _ => lemma.to_owned(),
    }
}

/// Attaches the best-matching entries to a token. `ranked` must be best first.
pub(crate) fn apply_entries(token: &mut Token, ranked: &[Rc<Entry>]) {
    let Some(best) = ranked.first() else { return };
    token.entry_ids = Some(ranked.iter().map(|e| e.id).collect());
    token.lemma = Some(best.headword.clone());
    token.pos = best.pos.first().cloned();
    if let Some(reading) = best.reading.as_deref().filter(|r| !r.is_empty()) {
        token.reading = Some(reading.to_owned());
    }
    token.gloss = Some(short_gloss(best, SHORT_GLOSS));
    token.gender = noun_gender(best);
}

/// The gender a noun entry gives (its first, when it has several); None for
/// other parts of speech and for packs without gender facts.
pub(crate) fn noun_gender(entry: &Entry) -> Option<String> {
    if entry.first_pos() != "noun" {
        return None;
    }
    let gender = match entry.info.as_ref()?.get("gender")? {
        InfoValue::One(g) => g.as_str(),
        InfoValue::Many(all) => all.first()?.as_str(),
    };
    (!gender.is_empty()).then(|| gender.to_owned())
}
