//! The language-pack interface: what a language needs to provide, and the
//! registry the engine picks a language's support from.
//!
//! Adding a language with an analyser of its own means one new module that
//! implements [`LanguageSupport`] and one line in [`LANGUAGES`]; the engine,
//! the WebAssembly bindings and the extension do not change. Every other
//! language gets [`Generic`] support, which works for any script.

use super::{Token, apply_entries, generic, item_key, lookup};
use crate::dict::{Entry, Found};
use crate::tokenizer::Tokenizer;
use serde::Serialize;
use std::rc::Rc;

/// How well mitaii supports a language, shown honestly to the learner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Tier {
    /// A dedicated analyser (tokeniser, lemmatiser) and a curated dictionary.
    Full,
    /// Generic word splitting with a dictionary pack (Wiktionary data).
    Good,
    /// Splitting at spaces or by dictionary match, no dictionary pack:
    /// meanings come from AI glosses or external dictionaries.
    Basic,
}

/// What the engine can do for a language. The engine is the single source of
/// truth for this; the extension shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageInfo {
    pub lang: String,
    pub tier: Tier,
    /// The analyser in use: "de", "ja", "zh" or "generic".
    pub analyzer: &'static str,
    /// How lines are split into words: "lindera-ipadic", "lindera-jieba",
    /// "unicode-words" (UAX #29 word breaks), or "dictionary-match" (longest
    /// dictionary match, for scripts written without spaces).
    pub tokenizer: &'static str,
    /// True when the analyser needs tokeniser files from the pack.
    pub needs_tokenizer_files: bool,
    /// True when words get readings to show above them.
    pub has_readings: bool,
    /// "kana", "pinyin" or "ipa"; absent when there are none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reading_kind: Option<&'static str>,
    /// True when inflected forms are traced back to their dictionary form.
    pub has_lemmas: bool,
    /// True when unknown compounds are split into known parts.
    pub has_compounds: bool,
    /// True when multi-word expressions are found (needs a dictionary).
    pub has_expressions: bool,
    /// False for languages written without spaces between words.
    pub spaced: bool,
    /// W56 (LANG-07): "rtl" for languages written right to left, else "ltr".
    pub direction: &'static str,
    /// W56 (LANG-11): how words are romanised: a scheme's name ("BGN/PCGN",
    /// "Revised Romanization of Korean"), or "dictionary" when only the
    /// pack's own romanisation is shown; absent for the Latin script and for
    /// languages with readings of their own (kana, pinyin).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub romanization: Option<&'static str>,
}

/// Static facts about an analyser; [`language_info`] adds what depends on
/// the files at hand.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Features {
    pub tokenizer: &'static str,
    pub reading_kind: Option<&'static str>,
    pub has_lemmas: bool,
    pub has_compounds: bool,
    pub spaced: bool,
}

/// A dictionary match for an exact piece of text.
#[derive(Debug, Clone, Default)]
pub(crate) struct WordMatch {
    /// Best first.
    pub entries: Vec<Rc<Entry>>,
    /// The dictionary form that was found, when it differs from the text.
    pub lemma: Option<String>,
    /// What the inflection contributes, outermost last ("causative", "past").
    pub reasons: Vec<String>,
}

/// One language's analysis. Implementations are stateless; everything they
/// need arrives as arguments.
pub(crate) trait LanguageSupport: Sync {
    /// The analyser's name, which is also the language code it serves.
    fn name(&self) -> &'static str;

    fn features(&self) -> Features;

    /// True when the analyser cannot work without the pack's tokeniser; the
    /// language then falls back to generic support.
    fn needs_tokenizer(&self) -> bool {
        false
    }

    /// Splits each line into tokens and attaches dictionary entries.
    fn analyze(
        &self,
        lines: &[&str],
        tokenizer: Option<&Tokenizer>,
        found: &Found,
    ) -> Vec<Vec<Token>>;

    /// Entries for exactly `text`, inflected or not; `None` when there are
    /// none. `sentence_initial` says a capital may only mark the start of a
    /// sentence.
    fn match_word(&self, text: &str, sentence_initial: bool, found: &Found) -> Option<WordMatch>;

    /// The knowledge item of a word or expression found as `entry`, the
    /// same way the analyser keys its tokens.
    fn entry_item_key(&self, entry: &Entry) -> String {
        item_key(&entry.headword, entry.pos.first().map(String::as_str))
    }

    /// W60 (KNOW-15): `entry_item_key`, for languages whose key depends on
    /// the other entries written the same (German homographs).
    fn entry_item_key_in(&self, entry: &Entry, _found: &Found) -> String {
        self.entry_item_key(entry)
    }

    /// The reading to show for an entry.
    fn display_reading(&self, entry: &Entry) -> Option<String> {
        entry.reading.clone().filter(|r| !r.is_empty())
    }

    /// Whether an entry may count as a multi-word expression spanning the
    /// given tokens. Each language decides how careful to be.
    fn accepts_expression(&self, _entry: &Entry, _tokens: &[&Token]) -> bool {
        true
    }

    /// A last pass over a finished line, after the learner's words and the
    /// expressions are in place: what depends on the words around a word,
    /// such as Chinese tone changes (LANG-53).
    fn finish_line(&self, _tokens: &mut [Token], _found: &Found) {}

    /// Yomitan-style lookup at a cursor position (UTF-16 offset).
    fn lookup_at(&self, text: &str, offset: u32, found: &Found) -> Option<lookup::LookupAt> {
        if self.features().spaced {
            lookup::spaced(self, text, offset, found)
        } else {
            lookup::unspaced(self, text, offset, found)
        }
    }

    /// Fills a token for `text` analysed as one word, as when the learner
    /// marks a span as a word of its own.
    fn word_token(&self, text: &str, start: u32, found: &Found) -> Token {
        let mut token = Token::new(text, start, crate::text::has_letter(text));
        if !token.is_word {
            return token;
        }
        let m = self.match_word(text, false, found).unwrap_or_default();
        apply_entries(&mut token, &m.entries);
        if let Some(best) = m.entries.first() {
            token.reading = self.display_reading(best);
            token.item_key = Some(self.entry_item_key_in(best, found));
        } else {
            token.item_key = Some(item_key(text, None));
        }
        if let Some(lemma) = m.lemma {
            token.lemma.get_or_insert(lemma);
        }
        token
    }
}

/// Support for any language without an analyser of its own. W56: it knows
/// its language's primary subtag ("" when unknown), for the normalisation,
/// attached particles and romanisation in `generic.rs`.
pub(crate) struct Generic {
    pub code: &'static str,
}

impl LanguageSupport for Generic {
    /// W62: "qu'elle" and "s'est" have pages of their own but are no set phrases, and two words of a
    /// proverb are not the proverb.
    fn accepts_expression(&self, entry: &Entry, tokens: &[&Token]) -> bool {
        super::deep::accepts_expression(self.code, entry, tokens)
    }

    fn name(&self) -> &'static str {
        "generic"
    }

    fn features(&self) -> Features {
        Features {
            tokenizer: "unicode-words",
            reading_kind: super::romanize::source(self.code).map(|_| "roman"),
            // W56: packs built from Wiktionary file each inflected form from
            // its tables under its word.
            has_lemmas: true,
            has_compounds: false,
            spaced: true,
        }
    }

    fn analyze(&self, lines: &[&str], _: Option<&Tokenizer>, found: &Found) -> Vec<Vec<Token>> {
        generic::analyze_found_in(self.code, lines, found)
    }

    fn match_word(&self, text: &str, sentence_initial: bool, found: &Found) -> Option<WordMatch> {
        if super::deep::covers(self.code) {
            return super::deep::match_word(self.code, text, sentence_initial, found); // W62
        }
        generic::match_word(self.code, text, found)
    }

    /// W62 (LANG-68): phrases whose verb is inflected.
    fn finish_line(&self, tokens: &mut [Token], found: &Found) {
        super::deep::mark_verb_phrases(self.code, tokens, found);
    }

    fn lookup_at(&self, text: &str, offset: u32, found: &Found) -> Option<lookup::LookupAt> {
        // Scripts written without spaces need a dictionary match from the
        // cursor; the rest go word by word.
        if lookup::unspaced_script_at(text, offset) {
            lookup::unspaced(self, text, offset, found)
        } else {
            lookup::spaced(self, text, offset, found)
        }
    }
}

/// Most frequent first; entries without a rank keep their order after those
/// with one. A stable sort, so equal entries keep the dictionary's order.
pub(crate) fn sort_by_frequency(entries: &mut [Rc<Entry>]) {
    entries.sort_by_key(|e| (e.freq.unwrap_or(u32::MAX), !e.is_common()));
}

/// Every analyser the engine has. Add a language here.
static LANGUAGES: &[&(dyn LanguageSupport + Sync)] = &[
    &super::de::German,
    &super::ja::Japanese,
    &super::zh::Chinese,
];

static GENERIC: Generic = Generic { code: "" };

/// W56: languages the generic analyser has rules for (normalisation,
/// particles, romanisation); every other language uses [`GENERIC`].
static GENERICS: &[Generic] = &[
    Generic { code: "ar" }, Generic { code: "fa" }, Generic { code: "ur" }, Generic { code: "ps" },
    Generic { code: "ckb" }, Generic { code: "sd" }, Generic { code: "he" }, Generic { code: "yi" },
    Generic { code: "ru" }, Generic { code: "uk" }, Generic { code: "be" }, Generic { code: "bg" },
    Generic { code: "sr" }, Generic { code: "mk" }, Generic { code: "el" }, Generic { code: "ko" },
    Generic { code: "ka" }, Generic { code: "hy" }, Generic { code: "th" }, Generic { code: "lo" },
    Generic { code: "km" }, Generic { code: "my" }, Generic { code: "bo" }, Generic { code: "tr" },
    Generic { code: "az" }, Generic { code: "es" }, Generic { code: "it" }, Generic { code: "pt" },
    Generic { code: "fr" }, Generic { code: "hi" }, Generic { code: "bn" }, Generic { code: "ta" },
    Generic { code: "am" }, Generic { code: "ug" }, Generic { code: "dv" },
    Generic { code: "pl" }, Generic { code: "nl" }, Generic { code: "sv" }, Generic { code: "id" }, Generic { code: "vi" }, Generic { code: "yue" }, // W75
];

fn generic_for(code: &str) -> &'static Generic {
    GENERICS.iter().find(|g| g.code == code).unwrap_or(&GENERIC)
}

/// The primary subtag of a BCP 47 tag: "zh-Hant-TW" → "zh".
fn primary(lang: &str) -> String {
    lang.split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// The support the engine uses for `lang`, given whether the pack's
/// tokeniser files were supplied.
pub(crate) fn support_for(lang: &str, has_tokenizer: bool) -> &'static dyn LanguageSupport {
    let code = primary(lang);
    LANGUAGES
        .iter()
        .find(|s| s.name() == code && (has_tokenizer || !s.needs_tokenizer()))
        .map_or(generic_for(&code) as &dyn LanguageSupport, |s| *s)
}

/// W75 (LANG-62): languages whose packs explain too few words, or too many wrongly, to be called good: Urdu gets
/// one word in three wrong in news text; the others have a few thousand words and no frequencies.
const THIN_PACKS: [&str; 5] = ["ur", "lo", "km", "my", "bo"];

/// What the engine offers for `lang`. `has_pack`: a dictionary pack is
/// installed; `has_tokenizer`: its tokeniser files are too.
pub fn language_info(lang: &str, has_pack: bool, has_tokenizer: bool) -> LanguageInfo {
    let support = support_for(lang, has_tokenizer);
    let mut f = support.features();
    let dedicated = support.name() != "generic";
    if !dedicated && !lookup::spaced_language(&primary(lang)) {
        f.tokenizer = "dictionary-match";
        f.spaced = false;
    }
    let tier = match (has_pack, dedicated) {
        (true, true) => Tier::Full,
        (true, false) if THIN_PACKS.contains(&primary(lang).as_str()) => Tier::Basic,
        (true, false) => Tier::Good,
        (false, _) => Tier::Basic,
    };
    LanguageInfo {
        lang: lang.to_owned(),
        tier,
        analyzer: support.name(),
        tokenizer: f.tokenizer,
        needs_tokenizer_files: LANGUAGES
            .iter()
            .any(|s| s.name() == primary(lang) && s.needs_tokenizer()),
        // W56: romanisation from the letters needs no pack.
        has_readings: f.reading_kind.is_some()
            && (has_pack || matches!(super::romanize::source(lang), Some(super::romanize::Source::Letters(_)))),
        reading_kind: f.reading_kind,
        has_lemmas: has_pack && f.has_lemmas,
        has_compounds: has_pack && f.has_compounds,
        has_expressions: has_pack,
        spaced: f.spaced,
        direction: if generic::right_to_left(lang) { "rtl" } else { "ltr" },
        romanization: if dedicated { None } else { super::romanize::scheme(lang) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_dedicated_analyser_when_its_files_are_there() {
        assert_eq!(support_for("de", false).name(), "de");
        assert_eq!(support_for("de-AT", false).name(), "de");
        assert_eq!(support_for("ja", true).name(), "ja");
        assert_eq!(support_for("ja", false).name(), "generic");
        assert_eq!(support_for("zh-Hant", true).name(), "zh");
        assert_eq!(support_for("fr", true).name(), "generic");
    }

    #[test]
    fn reports_tiers_honestly() {
        let info = |lang, pack, tok| language_info(lang, pack, tok);
        assert_eq!(info("de", true, false).tier, Tier::Full);
        assert_eq!(info("ja", true, true).tier, Tier::Full);
        // Japanese without its tokeniser is analysed generically.
        assert_eq!(info("ja", true, false).tier, Tier::Good);
        assert_eq!(info("fr", true, false).tier, Tier::Good);
        assert_eq!(info("fr", false, false).tier, Tier::Basic);
        assert_eq!((info("tr", true, false).tier, info("lo", true, false).tier), (Tier::Good, Tier::Basic));
        let ja = info("ja", true, true);
        assert_eq!(
            (
                ja.tokenizer,
                ja.reading_kind,
                ja.spaced,
                ja.needs_tokenizer_files
            ),
            ("lindera-ipadic", Some("kana"), false, true)
        );
        let th = info("th", false, false);
        assert_eq!(
            (th.tokenizer, th.spaced, th.has_readings),
            ("dictionary-match", false, false)
        );
        let fr = info("fr", false, false);
        assert_eq!(
            (fr.tokenizer, fr.spaced, fr.has_expressions),
            ("unicode-words", true, false)
        );
        let json = serde_json::to_value(info("zh", true, true)).unwrap();
        assert_eq!(json["tier"], "full");
        assert_eq!(json["readingKind"], "pinyin");
        assert_eq!(json["needsTokenizerFiles"], true);
    }
}
