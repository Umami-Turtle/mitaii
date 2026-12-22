//! Dictionary entries, in the format every language pack uses.

use crate::text::utf16_len;
use serde::de::{MapAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::HashMap;
use std::rc::Rc;

/// One dictionary entry.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: u32,
    pub headword: String,
    /// Kana for Japanese, numbered pinyin for Chinese, IPA where available
    /// otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<String>,
    /// Other written forms: kanji variants, Traditional characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forms: Option<Vec<String>>,
    /// Normalised parts of speech: noun, verb, adj, adv, particle, ...
    pub pos: Vec<String>,
    pub senses: Vec<Sense>,
    /// Every written form that should find this entry: the headword, spelling
    /// variants and inflected forms. Entries read from a pack leave this
    /// empty, since the pack's index holds the keys.
    #[serde(default)]
    pub keys: Vec<String>,
    /// True for words the source marks as common.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub common: Option<bool>,
    /// Frequency rank of the word in everyday text: 1 is the most common
    /// word. None when the frequency list does not have it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freq: Option<u32>,
    /// Language-specific facts: gender, plural, separable prefix, auxiliary, ...
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub info: Option<Info>,
}

impl Entry {
    pub fn is_common(&self) -> bool {
        self.common == Some(true)
    }

    pub fn first_pos(&self) -> &str {
        self.pos.first().map_or("", String::as_str)
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Sense {
    pub glosses: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum InfoValue {
    One(String),
    Many(Vec<String>),
}

/// Facts about an entry, in the order the pack builder recorded them.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Info(pub Vec<(String, InfoValue)>);

impl Info {
    pub fn get(&self, key: &str) -> Option<&InfoValue> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    /// Sets `key` unless it already has a value.
    pub fn set_default(&mut self, key: &str, value: &str) {
        if self.get(key).is_none() {
            self.0
                .push((key.to_owned(), InfoValue::One(value.to_owned())));
        }
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl Serialize for Info {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (k, v) in &self.0 {
            map.serialize_entry(k, v)?;
        }
        map.end()
    }
}

impl<'de> Deserialize<'de> for Info {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct InfoVisitor;
        impl<'de> Visitor<'de> for InfoVisitor {
            type Value = Info;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a map of facts")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut access: A) -> Result<Info, A::Error> {
                let mut items = Vec::with_capacity(access.size_hint().unwrap_or(0));
                while let Some(item) = access.next_entry()? {
                    items.push(item);
                }
                Ok(Info(items))
            }
        }
        deserializer.deserialize_map(InfoVisitor)
    }
}

/// A meaning short enough for the quick popup. `max_length` counts UTF-16
/// units, as the views that show it do.
pub fn short_gloss(entry: &Entry, max_length: usize) -> String {
    let mut out = String::new();
    let mut len = 0;
    if let Some(first) = entry.senses.first() {
        for gloss in &first.glosses {
            let gloss_len = utf16_len(gloss) as usize;
            let next_len = if out.is_empty() {
                gloss_len
            } else {
                len + 2 + gloss_len
            };
            if !out.is_empty() && next_len > max_length {
                break;
            }
            if !out.is_empty() {
                out.push_str("; ");
            }
            out.push_str(gloss);
            len = next_len;
        }
    }
    if len <= max_length {
        return out;
    }
    // W62: too long: what stands in brackets goes first ("to mark (symbols, shapes, …) on a surface, to write").
    if let Some(short) = without_brackets(&out) {
        if utf16_len(&short) as usize <= max_length {
            return short;
        }
        out = short;
    }
    // Cut to `max_length - 1` units and mark the cut.
    let mut cut = String::new();
    let mut units = 0;
    for c in out.chars() {
        if units + c.len_utf16() > max_length.saturating_sub(1) {
            break;
        }
        units += c.len_utf16();
        cut.push(c);
    }
    cut.push('…');
    cut
}

pub const SHORT_GLOSS: usize = 80;

/// `text` without its "(…)" parts; `None` when it has none or nothing else.
fn without_brackets(text: &str) -> Option<String> {
    let (mut out, mut depth) = (String::with_capacity(text.len()), 0u32);
    for c in text.chars() {
        match c {
            '(' => {
                depth += 1;
                if depth == 1 && out.ends_with(' ') {
                    out.pop();
                }
            }
            ')' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let out = out.trim();
    (depth == 0 && out.len() < text.len() && out.chars().any(char::is_alphanumeric)).then(|| out.to_owned())
}

/// Rewrites a source's own notation in a meaning into plain text (DICT-27).
///
/// CC-CEDICT refers to other words as `Traditional|Simplified[pin1 yin1]`
/// ("see 打傘|打伞[da3 san3]", "variant of 衚[hu2]", "CL:個|个[ge4]"); these
/// become the Simplified word with tone-marked pinyin: "see 打伞 (dǎ sǎn)", and
/// "CL:个 gè" inside a measure-word list. Anything else, including square
/// brackets that do not hold pinyin after a Chinese word, is left alone.
pub fn tidy_gloss(gloss: &str) -> std::borrow::Cow<'_, str> {
    use std::borrow::Cow;
    if !gloss.contains('[') {
        return Cow::Borrowed(gloss);
    }
    let mut out = String::with_capacity(gloss.len());
    let mut rest = gloss;
    let mut changed = false;
    while let Some(open) = rest.find('[') {
        let (before, after) = rest.split_at(open);
        let Some(close) = after.find(']') else { break };
        let pinyin = &after[1..close];
        let word_start = before
            .char_indices()
            .rev()
            .take_while(|(_, c)| is_reference_char(*c))
            .last()
            .map_or(before.len(), |(i, _)| i);
        let word = &before[word_start..];
        let han = word
            .chars()
            .any(|c| unicode_script::UnicodeScript::script(&c) == unicode_script::Script::Han);
        if !han || !is_numbered_pinyin(pinyin) {
            out.push_str(&rest[..open + 1]);
            rest = &rest[open + 1..];
            continue;
        }
        let simplified = word.rsplit('|').next().unwrap_or(word);
        let marks = crate::lang::zh::pinyin_marks(pinyin);
        out.push_str(&before[..word_start]);
        // Inside a measure-word list ("CL:个[ge4],本[ben3]") no brackets.
        let in_list = before[..word_start].ends_with([':', ',']);
        if in_list {
            out.push_str(&format!("{simplified} {marks}"));
        } else {
            out.push_str(&format!("{simplified} ({marks})"));
        }
        changed = true;
        rest = &after[close + 1..];
    }
    if !changed {
        return Cow::Borrowed(gloss);
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Characters a CC-CEDICT reference's word can have: Chinese characters,
/// letters and digits (T恤, 95后), the middle dot of names and the bar
/// between the Traditional and Simplified forms.
fn is_reference_char(c: char) -> bool {
    c == '|' || c == '·' || (c.is_alphanumeric() && !c.is_ascii_punctuation())
}

/// Space-separated syllables with tone numbers, as CC-CEDICT writes them
/// ("da3 san3", "Shu1 jing1", "T xu4"); at least one carries a tone number.
fn is_numbered_pinyin(text: &str) -> bool {
    let mut numbered = false;
    let ok = !text.is_empty()
        && text.split(' ').all(|s| {
            let letters = s.trim_end_matches(|c: char| c.is_ascii_digit());
            let digits = &s[letters.len()..];
            numbered |= !digits.is_empty();
            !letters.is_empty()
                && digits.len() <= 1
                && letters
                    .chars()
                    .all(|c| c.is_ascii_alphabetic() || c == ':' || c == 'ü')
        });
    ok && numbered
}

/// Where a pack's data came from, and the terms it is shared under.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub name: String,
    pub license: String,
    /// The project's page.
    pub url: String,
    /// The release or date of the data that was used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// The licence's text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license_url: Option<String>,
    /// What mitaii uses it for, in a few plain words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_for: Option<String>,
    /// Credit or notice the licence asks to be shown with the data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
}

/// Meanings in another language, kept in a file of their own next to the
/// pack so a learner only downloads the language they read.
///
/// The file is a dictionary pack whose entry `n` holds the meanings of the
/// main pack's entry `n` (and nothing else); an entry with no senses has no
/// meaning in this language, and the main pack's are shown instead.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossFile {
    /// The language the meanings are written in. The same as the pack's own
    /// language for definitions written in that language (monolingual).
    pub lang: String,
    /// File name, relative to the pack folder.
    pub file: String,
    /// How many of the pack's entries have meanings in this file.
    pub entry_count: u32,
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct TokenizerSpec {
    pub engine: String,
    pub dir: String,
    pub files: Vec<String>,
}

/// Pack metadata. It is stored inside the pack file and copied next to it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackManifest {
    pub lang: String,
    pub version: String,
    pub gloss_lang: String,
    pub entry_count: u32,
    /// File name of the dictionary, relative to the pack folder.
    pub entries: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokenizer: Option<TokenizerSpec>,
    pub sources: Vec<Source>,
    /// Meanings in other languages, each in a file of its own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub glosses: Vec<GlossFile>,
}

/// Finds the entries listed under a written form, in ascending id order.
pub trait Lookup {
    fn lookup(&self, key: &str) -> Vec<Rc<Entry>>;

    /// W62: what the pack knows about its words' grammar, when it does.
    fn grammar(&self) -> Option<&crate::grammar::Grammar> {
        None
    }
}

/// A dictionary held as plain entries in memory; used by tests and small
/// word lists.
#[derive(Default)]
pub struct MemoryDictionary {
    by_key: HashMap<String, Vec<Rc<Entry>>>,
}

impl MemoryDictionary {
    pub fn new(entries: impl IntoIterator<Item = Entry>) -> Self {
        let mut by_key: HashMap<String, Vec<Rc<Entry>>> = HashMap::new();
        for entry in entries {
            let entry = Rc::new(entry);
            for key in &entry.keys {
                let list = by_key.entry(key.clone()).or_default();
                if !list.iter().any(|e| e.id == entry.id) {
                    list.push(entry.clone());
                }
            }
        }
        Self { by_key }
    }
}

impl Lookup for MemoryDictionary {
    fn lookup(&self, key: &str) -> Vec<Rc<Entry>> {
        self.by_key.get(key).cloned().unwrap_or_default()
    }
}

/// Remembers lookups for the length of one analysis, so each written form is
/// fetched and decoded once however often it appears.
pub(crate) struct Found<'a> {
    dict: &'a dyn Lookup,
    seen: std::cell::RefCell<HashMap<String, Rc<[Rc<Entry>]>>>,
}

impl<'a> Found<'a> {
    pub fn new(dict: &'a dyn Lookup) -> Self {
        Self {
            dict,
            seen: Default::default(),
        }
    }

    pub fn get(&self, key: &str) -> Rc<[Rc<Entry>]> {
        if let Some(hit) = self.seen.borrow().get(key) {
            return hit.clone();
        }
        let entries: Rc<[Rc<Entry>]> = self.dict.lookup(key).into();
        self.seen
            .borrow_mut()
            .insert(key.to_owned(), entries.clone());
        entries
    }

    /// W62: the pack's grammar part.
    pub fn grammar(&self) -> Option<&'a crate::grammar::Grammar> {
        self.dict.grammar()
    }

    pub fn has(&self, key: &str) -> bool {
        !self.get(key).is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(glosses: &[&str]) -> Entry {
        Entry {
            id: 1,
            headword: "x".into(),
            pos: vec!["noun".into()],
            senses: vec![Sense {
                glosses: glosses.iter().map(|g| g.to_string()).collect(),
                tags: None,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn short_gloss_joins_what_fits() {
        assert_eq!(
            short_gloss(&entry(&["to go", "to walk", "to leave"]), 16),
            "to go; to walk"
        );
        assert_eq!(short_gloss(&entry(&["to go"]), 80), "to go");
        assert_eq!(short_gloss(&Entry::default(), 80), "");
    }

    #[test]
    fn cc_cedict_references_read_as_words_with_pinyin() {
        assert_eq!(tidy_gloss("see 打傘|打伞[da3 san3]"), "see 打伞 (dǎ sǎn)");
        assert_eq!(tidy_gloss("variant of 衚[hu2]"), "variant of 衚 (hú)");
        assert_eq!(
            tidy_gloss("abbr. for 書經|书经[Shu1 jing1]"),
            "abbr. for 书经 (Shū jīng)"
        );
        assert_eq!(tidy_gloss("variant of T恤[T xu4]"), "variant of T恤 (T xù)");
        assert_eq!(
            tidy_gloss("movie; film (CL:部[bu4])"),
            "movie; film (CL:部 bù)"
        );
        assert_eq!(
            tidy_gloss("CL:本[ben3],冊|册[ce4],部[bu4]"),
            "CL:本 běn,册 cè,部 bù"
        );
        assert_eq!(
            tidy_gloss("erhua variant of 一個勁|一个劲[yi1 ge4 jin4]"),
            "erhua variant of 一个劲 (yī gè jìn)"
        );
    }

    #[test]
    fn other_brackets_are_left_alone() {
        let usage = "to be all right [with dative ‘for someone’]";
        assert!(matches!(tidy_gloss(usage), std::borrow::Cow::Borrowed(_)));
        assert_eq!(tidy_gloss("x [1]"), "x [1]");
        assert_eq!(tidy_gloss("Haus [das]"), "Haus [das]");
        assert_eq!(tidy_gloss("unclosed 打[da3"), "unclosed 打[da3");
        assert_eq!(tidy_gloss("no pinyin 打[abc]"), "no pinyin 打[abc]");
    }

    #[test]
    fn short_gloss_cuts_one_long_gloss() {
        assert_eq!(short_gloss(&entry(&["abcdefghij"]), 6), "abcde…");
        // Brackets go before words do, and only when it is too long.
        let long = entry(&["to mark (letters (and the like)) on it, to write"]);
        assert_eq!(short_gloss(&long, 30), "to mark on it, to write");
        assert_eq!(short_gloss(&long, 80), "to mark (letters (and the like)) on it, to write");
        assert_eq!(short_gloss(&entry(&["(only brackets)"]), 6), "(only…");
    }

    #[test]
    fn entries_keep_the_json_shape_the_views_expect() {
        let json = r#"{"id":7,"headword":"Morgen","pos":["noun"],"senses":[{"glosses":["morning"]},{"glosses":["east"],"tags":["archaic"]}],"keys":["Morgen"],"info":{"gender":"m","plural":"Morgen","alt":["a","b"]}}"#;
        let entry: Entry = serde_json::from_str(json).unwrap();
        assert_eq!(
            entry.info.as_ref().unwrap().get("gender"),
            Some(&InfoValue::One("m".into()))
        );
        assert_eq!(serde_json::to_string(&entry).unwrap(), json);
    }

    #[test]
    fn the_frequency_rank_is_serialized_as_freq() {
        let entry = Entry {
            freq: Some(12),
            ..entry(&["morning"])
        };
        let json = serde_json::to_string(&entry).unwrap();
        assert!(json.ends_with(r#""keys":[],"freq":12}"#), "{json}");
        assert_eq!(serde_json::from_str::<Entry>(&json).unwrap(), entry);
    }

    #[test]
    fn old_manifests_still_read() {
        let json = r#"{"lang":"de","version":"1","glossLang":"en","entryCount":3,"entries":"dictionary.pack","sources":[{"name":"x","license":"CC0","url":"https://example.org"}]}"#;
        let manifest: PackManifest = serde_json::from_str(json).unwrap();
        assert!(manifest.glosses.is_empty());
        assert_eq!(manifest.sources[0].used_for, None);
        assert_eq!(serde_json::to_string(&manifest).unwrap(), json);
    }
}
