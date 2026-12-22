//! A pack for any language from the English Wiktionary, as extracted by
//! kaikki.org (LANG-03): headwords, senses with their usage tags, parts of
//! speech, the inflection tables turned into an index of forms → word,
//! pronunciation (IPA), romanisation, the names of Wikimedia Commons
//! recordings, and a frequency rank from wordfreq where wordfreq has a list
//! for the language.
//!
//! These packs make a language "Good" (LANG-02): the generic analyser splits
//! the lines and finds words through this index, the normalised keys
//! (`mitaii_core::lang::normalize`) and the attached particles it knows.
//!
//! The kaikki.org files are large (Spanish is 1.1 GB unpacked, 100 MB
//! gzipped). The builder reads the gzipped file as it downloads, straight from
//! `curl`, so nothing is written to disk; a copy already in `data/raw/`
//! (`kaikki-<lang>.jsonl.gz`) is read instead when there is one.
//!
//! What is kept from each Wiktionary entry:
//!
//! - **Senses**: the last (most specific) gloss of each sense, with usage
//!   tags (informal, archaic, regional…), everyday senses first. Senses that
//!   only say "inflection of X" or "alternative spelling of X" become keys of
//!   X instead.
//! - **Forms**: every form of the inflection tables that carries a
//!   grammatical tag (case, number, person, tense, mood, definiteness,
//!   comparison), filed under its normalised key. Words derived from the
//!   headword that Wiktionary lists among its forms (diminutives, relational
//!   adjectives, the other aspect of a Russian verb, a feminine noun) are
//!   words of their own and are not filed under it. Pronouns and articles
//!   keep only forms that have a page of their own, since their tables list
//!   a whole paradigm.
//! - **Old and other spellings** (`alternative`, `obsolete`, `archaic`
//!   forms, and pages that are "alternative form of" or "obsolete spelling
//!   of" a word) are keys of the word they spell.
//! - **The written form with its marks** (Wiktionary's `canonical` form:
//!   Russian with stress marks, Arabic with vowels) as another written form,
//!   and the **romanisation** Wiktionary gives (Arabic, Thai, Persian,
//!   Hebrew) as the entry fact `roman`, which the romanisation layer shows
//!   (LANG-11).

use crate::audio::{self, Sound};
use crate::frequency::{self, Ranks};
use crate::sources::{Paths, Result, today};
use crate::word_facts::{self, Gathered};
use crate::{Built, forms, german, usage};
use mitaii_core::grammar::{EntryGrammar, GrammarData};
use mitaii_core::dict::{Entry, PackManifest, Sense, Source};
use mitaii_core::lang::normalize;
use mitaii_core::text::has_space;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::process::{Command, Stdio};

/// Which wordfreq list a language has.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Frequency {
    /// The "large" list (words down to a frequency of 1 in 100 million).
    Large,
    /// Only the "small" list (down to 1 in a million): fewer ranked words.
    Small,
    /// wordfreq has no list for the language: entries have no rank.
    None,
}

/// A language that can be built from the English Wiktionary.
pub struct WikiLanguage {
    pub code: &'static str,
    /// The language's name on kaikki.org.
    pub name: &'static str,
    pub frequency: Frequency,
}

/// The languages `mitaii-pack` builds this way. Any language kaikki.org has
/// can be added with one line; these are the ones built and checked.
pub const WIKI_LANGUAGES: &[WikiLanguage] = &[
    WikiLanguage { code: "es", name: "Spanish", frequency: Frequency::Large },
    WikiLanguage { code: "fr", name: "French", frequency: Frequency::Large },
    WikiLanguage { code: "ru", name: "Russian", frequency: Frequency::Large },
    WikiLanguage { code: "ko", name: "Korean", frequency: Frequency::Small },
    WikiLanguage { code: "ar", name: "Arabic", frequency: Frequency::Large },
    WikiLanguage { code: "th", name: "Thai", frequency: Frequency::None },
    WikiLanguage { code: "it", name: "Italian", frequency: Frequency::Large },
    WikiLanguage { code: "pt", name: "Portuguese", frequency: Frequency::Large },
    WikiLanguage { code: "uk", name: "Ukrainian", frequency: Frequency::Large },
    WikiLanguage { code: "pl", name: "Polish", frequency: Frequency::Large },
    WikiLanguage { code: "he", name: "Hebrew", frequency: Frequency::Large },
    WikiLanguage { code: "fa", name: "Persian", frequency: Frequency::Small },
    WikiLanguage { code: "el", name: "Greek", frequency: Frequency::Small },
    WikiLanguage { code: "tr", name: "Turkish", frequency: Frequency::Small },
    WikiLanguage { code: "vi", name: "Vietnamese", frequency: Frequency::Small },
    // W75 (LANG-62)
    WikiLanguage { code: "nl", name: "Dutch", frequency: Frequency::Large },
    WikiLanguage { code: "sv", name: "Swedish", frequency: Frequency::Large },
    WikiLanguage { code: "hi", name: "Hindi", frequency: Frequency::Small },
    WikiLanguage { code: "id", name: "Indonesian", frequency: Frequency::Small },
    WikiLanguage { code: "ur", name: "Urdu", frequency: Frequency::Small },
    WikiLanguage { code: "lo", name: "Lao", frequency: Frequency::None },
    WikiLanguage { code: "km", name: "Khmer", frequency: Frequency::None },
    WikiLanguage { code: "my", name: "Burmese", frequency: Frequency::None },
    WikiLanguage { code: "bo", name: "Tibetan", frequency: Frequency::None },
];

/// W75 (LANG-62): the languages packs were first built for in wave 13. What
/// is different in how their pages are read applies to these only, so that the
/// packs of the six before them stay as they were checked.
pub fn wave13(code: &str) -> bool {
    find(code).is_some() && !matches!(code, "es" | "fr" | "ru" | "ko" | "ar" | "th")
}

pub fn find(code: &str) -> Option<&'static WikiLanguage> {
    WIKI_LANGUAGES.iter().find(|l| l.code == code)
}

pub fn kaikki_url(language: &WikiLanguage) -> String {
    format!(
        "https://kaikki.org/dictionary/{0}/kaikki.org-dictionary-{0}.jsonl.gz",
        language.name
    )
}

/// The cached copy `build` reads instead of downloading, when present.
pub fn raw_file(code: &str) -> String {
    format!("kaikki-{code}.jsonl.gz")
}

pub fn source(language: &WikiLanguage, version: Option<String>) -> Source {
    Source {
        name: "Wiktionary (English edition), extracted by kaikki.org".into(),
        license: "CC BY-SA 4.0".into(),
        license_url: Some("https://creativecommons.org/licenses/by-sa/4.0/".into()),
        url: format!("https://kaikki.org/dictionary/{}/", language.name),
        used_for: Some(format!(
            "{} words: English meanings, parts of speech, inflected forms, other spellings, pronunciation, romanisation, and the names of Wikimedia Commons recordings of them",
            language.name
        )),
        version,
        attribution: Some(
            "Wiktionary contributors, https://en.wiktionary.org/ (text also available under the GFDL). \
Extracted with wiktextract by kaikki.org. Tatu Ylonen: Wiktextract: Wiktionary as Machine-Readable \
Structured Data, Proceedings of the 13th Conference on Language Resources and Evaluation (LREC), \
pp. 1317–1325, Marseille, 2022."
                .into(),
        ),
        ..Default::default()
    }
}

// ------------------------------------------------------------------ input

#[derive(Deserialize)]
pub(crate) struct Word {
    #[serde(default)]
    pub(crate) word: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    pub(crate) senses: Vec<WordSense>,
    #[serde(default)]
    pub(crate) forms: Vec<Form>,
    #[serde(default)]
    pub(crate) sounds: Vec<WikiSound>,
    // W62: read by `word_facts`.
    #[serde(default)]
    pub(crate) head_templates: Vec<Template>,
    #[serde(default)]
    pub(crate) etymology_templates: Vec<Template>,
}

/// W62: a template of the page, as wiktextract records it.
#[derive(Deserialize, Default)]
pub(crate) struct Template {
    #[serde(default)]
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) args: HashMap<String, serde_json::Value>,
    #[serde(default)]
    pub(crate) expansion: String,
}

#[derive(Deserialize)]
pub(crate) struct Category {
    #[serde(default)]
    pub(crate) name: String,
}

#[derive(Deserialize)]
pub(crate) struct WordSense {
    glosses: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    form_of: Option<Vec<Target>>,
    alt_of: Option<Vec<Target>>,
    #[serde(default)]
    pub(crate) categories: Vec<Category>,
    #[serde(default)]
    pub(crate) info_templates: Vec<Template>,
}

#[derive(Deserialize)]
pub(crate) struct Target {
    word: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct Form {
    #[serde(default)]
    pub(crate) form: String,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
    #[serde(default)]
    pub(crate) roman: Option<String>,
}

/// A wiktextract sound: an IPA transcription, a recording, or a romanisation.
#[derive(Deserialize, Default)]
pub(crate) struct WikiSound {
    ipa: Option<String>,
    audio: Option<String>,
    roman: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    note: Option<String>,
    #[serde(default)]
    pub(crate) raw_tags: Vec<String>,
    pub(crate) other: Option<String>,
}

/// W75: the transcription a learner needs. Hebrew, Persian and Tibetan pages begin with the speech of centuries
/// ago; the one of today stands further down. One of old times alone is worse than none.
fn pronunciation(code: &str, sounds: &[WikiSound]) -> Option<String> {
    let (today, old): (&[&str], &[&str]) = match code {
        "he" => (&["Modern"], &["Biblical", "Tiberian", "Yemenite", "Ashkenazi"]),
        "fa" => (&["Iran", "Tehrani"], &["Classical"]),
        "bo" => (&["Lhasa"], &[]),
        _ => (&[], &[]),
    };
    let says = |s: &WikiSound, any: &str| s.tags.iter().any(|t| t.starts_with(any)) || s.note.as_deref().is_some_and(|n| n.contains(any));
    let spoken: Vec<(&WikiSound, &String)> = sounds.iter().filter_map(|s| Some((s, s.ipa.as_ref()?))).filter(|(_, ipa)| !ipa.is_empty()).collect();
    today
        .iter()
        .find_map(|t| spoken.iter().find(|(s, _)| says(s, t)))
        // A star marks a reconstruction.
        .or_else(|| spoken.iter().find(|(s, ipa)| !ipa.starts_with("/*") && !old.iter().any(|o| says(s, o))))
        .map(|(_, ipa)| (*ipa).clone())
}

/// W75: Persian pages give the classical romanisation, then today's of Iran: "xwāndan / xândan".
fn todays_roman<'a>(code: &str, forms: &'a [Form]) -> Option<&'a str> {
    let mut romans = forms.iter().filter(|f| f.tags.iter().any(|t| t == "romanization")).map(|f| f.form.as_str());
    if code != "fa" {
        return None;
    }
    romans.next()?;
    romans.find(|r| !r.contains(['ā', 'ē', 'ī', 'ō', 'ū']))
}

fn pos_name(wiktionary: &str) -> Option<&'static str> {
    Some(match wiktionary {
        "noun" => "noun",
        "verb" => "verb",
        "adj" => "adj",
        "adv" => "adv",
        "name" => "name",
        "pron" => "pron",
        "prep" | "postp" | "contraction" => "prep",
        "conj" => "conj",
        "det" => "det",
        "article" => "article",
        "num" => "num",
        "intj" => "intj",
        "particle" => "particle",
        "classifier" | "counter" => "counter",
        "phrase" | "proverb" | "prep_phrase" => "phrase",
        _ => return None,
    })
}

/// Usage tags worth showing on a sense.
const KEEP_TAGS: &[&str] = &[
    "transitive", "intransitive", "reflexive", "pronominal", "colloquial", "archaic", "dated",
    "formal", "informal", "polite", "honorific", "humble", "vulgar", "derogatory", "figuratively",
    "regional", "impersonal", "obsolete", "rare", "slang", "historical", "dialectal", "literary",
    "poetic", "perfective", "imperfective", "Latin-America", "Spain", "Mexico", "Argentina",
    "France", "Quebec", "Belgium", "Brazil", "Portugal", "Egypt", "Gulf-Arabic", "Levantine-Arabic",
    "Moroccan-Arabic", "Modern-Standard-Arabic", "Classical-Arabic", "North-Korea", "South-Korea",
];

/// Tags that make a table form an inflection of the headword.
const GRAMMATICAL: &[&str] = &[
    "nominative", "genitive", "dative", "accusative", "instrumental", "prepositional", "locative",
    "vocative", "ablative", "partitive", "essive", "oblique", "singular", "plural", "dual",
    "first-person", "second-person", "third-person", "present", "past", "future", "preterite",
    "imperfect", "perfect", "pluperfect", "aorist", "conditional", "subjunctive", "imperative",
    "indicative", "jussive", "infinitive", "participle", "gerund", "definite", "indefinite",
    "construct", "comparative", "superlative", "short-form", "possessive", "polite", "formal",
    "informal", "connective", "sequential", "declarative", "interrogative",
];

/// Tags of forms that are not inflections of the headword (or not forms at all).
const NOT_AN_INFLECTION: &[&str] = &[
    "table-tags", "inflection-template", "class", "romanization", "canonical", "classifier",
    "diminutive", "augmentative", "pejorative", "relational", "adjective", "noun", "verb",
    "adverb", "abbreviation", "noun-from-verb", "verbal-noun", "error-unrecognized-form",
    "transliteration", "hanja", "hangeul", "eumhun", "Hanja", "multiword-construction",
    "auxiliary", "collective", "agent", "feminine-equivalent",
];

/// Tags of forms that are other spellings of the same word.
const OTHER_SPELLING: &[&str] = &["alternative", "obsolete", "archaic", "dated", "nonstandard", "misspelling"];

/// Parts of speech whose tables list a whole paradigm (a pronoun's table
/// holds other pronouns): only forms with a page of their own count.
const CLOSED_CLASS: &[&str] = &["pron", "det", "article", "prep", "conj", "particle"];

const MAX_SENSES: usize = 8;

fn has_tag(tags: &[String], list: &[&str]) -> bool {
    tags.iter().any(|t| list.contains(&t.as_str()))
}

/// What a form of a Wiktionary entry is to the pack.
#[derive(Debug, PartialEq, Eq)]
enum FormKind {
    Inflection,
    OtherSpelling,
    Canonical,
    Romanization,
    Ignore,
}

fn form_kind(form: &Form) -> FormKind {
    let tags = &form.tags;
    if form.form.is_empty() || matches!(form.form.as_str(), "-" | "—" | "–") {
        return FormKind::Ignore;
    }
    if tags.iter().any(|t| t == "romanization") {
        return FormKind::Romanization;
    }
    if tags.iter().any(|t| t == "canonical") {
        return FormKind::Canonical;
    }
    if has_tag(tags, NOT_AN_INFLECTION) {
        return FormKind::Ignore;
    }
    if has_tag(tags, OTHER_SPELLING) && !has_tag(tags, GRAMMATICAL) {
        return FormKind::OtherSpelling;
    }
    if has_tag(tags, GRAMMATICAL) {
        return FormKind::Inflection;
    }
    FormKind::Ignore
}

/// W75: `form_kind`, for tables whose cells wiktextract could not name in full
/// (all endings of Polish and Swedish adjectives carry "error-unrecognized-form"):
/// a cell with a case, number or person is a form all the same.
fn form_kind_in(code: &str, form: &Form) -> FormKind {
    if wave13(code) && form.tags.iter().any(|t| t == "error-unrecognized-form") && !form.form.contains([' ', '+', ':', '(']) {
        let tags = form.tags.iter().filter(|t| *t != "error-unrecognized-form").cloned().collect();
        return form_kind(&Form { form: form.form.clone(), tags, roman: None });
    }
    form_kind(form)
}

// ------------------------------------------------------------------ build

/// Keys that find an entry: each written form's normalised key, which is
/// what the generic analyser looks text up under (`normalize::key`).
struct Keys<'a> {
    code: &'a str,
}

impl Keys<'_> {
    fn add(&self, entry: &mut Entry, form: &str) {
        if form.is_empty() || (has_space(form) && !has_space(&entry.headword)) {
            return;
        }
        // W75: a form that only stands before another word is written with a hyphen: שחקני־.
        let form = if self.code == "he" { form.trim_end_matches('\u{05BE}') } else { form };
        for key in [normalize::key(self.code, form)] {
            if !key.is_empty() && !entry.keys.iter().any(|k| *k == key) {
                entry.keys.push(key);
            }
        }
    }
}

/// What reading a language's kaikki.org file gave.
pub struct Parsed {
    pub entries: Vec<Entry>,
    /// Inflected forms in the index (keys beyond each entry's own headword).
    pub forms: usize,
    /// W62: tables and facts per entry, for the languages `word_facts` covers.
    pub grammar: Vec<EntryGrammar>,
}

/// W62: a page that is a form of another word: filed once every entry is read.
struct Pointer {
    form: String,
    lemma: String,
    pos: &'static str,
    /// The form with its marks and what it is, when the page says so.
    reading: Option<(String, String)>,
}

/// W75: forms of very common words that no page or table of the source names.
const MORE_FORMS: &[(&str, &str, &str, &[&str])] = &[
    (
        "fa",
        "بودن",
        "verb",
        &[
            "هستم", "هستی", "هست", "هستیم", "هستید", "هستند", "نیستم", "نیستی", "نیست", "نیستیم", "نیستید", "نیستند", "باشم", "باشی", "باشد", "باشیم", "باشید", "باشند", "باش", "نباشم", "نباشی", "نباشد",
            "نباشیم", "نباشید", "نباشند", "نباش", "بودم", "بودی", "بودیم", "بودید", "بودند", "نبودم", "نبودی", "نبود", "نبودیم", "نبودید", "نبودند", "بوده", "نبوده", "می\u{200C}باشد", "می\u{200C}باشند",
        ],
    ),
    ("ur", "وہ", "pron", &["انہوں", "انھوں", "انہیں", "انھیں", "اس", "ان", "اسے"]),
    ("ur", "یہ", "pron", &["انہوں", "انھوں", "انہیں", "انھیں", "اس", "ان", "اسے"]),
    ("fa", "مسئله", "noun", &["مسائل", "مسایل"]),
];

/// W75: common words the source only has as a form of another, or inside a
/// phrase: language, word, part of speech, meaning, romanisation.
const MORE_WORDS: &[(&str, &str, &str, &str, &str)] = &[
    ("hi", "लिए", "prep", "for, in order to (after के: के लिए)", "lie"),
    ("hi", "बारे", "prep", "about (in के बारे में)", "bāre"),
    ("hi", "चाहिए", "verb", "is wanted, is needed; should, ought to", "cāhie"),
    ("ur", "لیے", "prep", "for, in order to (after کے: کے لیے)", "liye"),
    ("ur", "لئے", "prep", "for, in order to (after کے: کے لئے)", "liye"),
    ("ur", "بارے", "prep", "about (in کے بارے میں)", "bāre"),
    ("ur", "چاہیے", "verb", "is wanted, is needed; should, ought to", "cāhiye"),
];

/// The meaning above a sense in Wiktionary's nested lists: كتب is "to write",
/// and under that "to draw (figures)". `None` when what stands there is a
/// heading, a note or a form ("senses related to motion:", "elative degree
/// of …") and no meaning.
fn general_meaning(glosses: &[String]) -> Option<&str> {
    let above = glosses.len().checked_sub(2).and_then(|i| glosses.get(i))?.trim().trim_end_matches(':').trim_end();
    let notes = [
        " degree of ", "participle of ", "verbal noun of ", "equivalent of ", "form of ", "ellipsis of ", "only used in ", "surname", "placename", "given name", "enses ", "following", "including",
        "held by", "used to", "used as", "used in", "used with", "reading:", "category ", "introduces ", "sound of",
    ];
    let fits = !above.is_empty() && above.len() <= 120 && !above.contains('\n') && !above.starts_with(['[', '(']) && !notes.iter().any(|n| above.contains(n));
    fits.then_some(above)
}

/// W62 (LANG-09): Arabic words Wiktionary only describes by the word they
/// come from: استلام "verbal noun of …", شمعة "singulative of …", منتبه "active
/// participle of …". A learner meets them as words of their own, with their own
/// plural and endings. Gives how the meaning is put, `{}` being that of the
/// other word.
fn derived(gloss: &str) -> Option<&'static str> {
    [
        ("verbal noun of", "noun of the verb “{}”"),
        ("instance noun of", "one time of doing “{}”"),
        ("singulative of", "one piece or one of: {}"),
        ("active participle of", "active participle of “{}”"),
        ("passive participle of", "passive participle of “{}”"),
        ("female equivalent of", "female equivalent of “{}”"),
        ("collective noun of", "many of: {}"),
    ]
    .into_iter()
    .find(|(begins, _)| gloss.starts_with(begins))
    .map(|(_, put)| put)
}

/// W75: words Wiktionary only describes by the word they come from, although
/// they are words of their own to a learner: Polish *dziewczynka* "diminutive of
/// dziewczyna; little girl", Turkish verbal nouns, short forms of names of two
/// words. Gives the meaning the page adds after a semicolon, when it does, and
/// how it is put when the meaning has to come from the other word.
fn word_of_its_own(gloss: &str) -> Option<(Option<String>, &'static str)> {
    let lower = gloss.to_lowercase();
    let put = [
        ("diminutive of", "little or dear: “{}”"),
        ("double diminutive of", "little or dear: “{}”"),
        ("endearing form of", "little or dear: “{}”"),
        ("endearing diminutive of", "little or dear: “{}”"),
        ("augmentative of", "big: “{}”"),
        ("pejorative of", "said with contempt: “{}”"),
        ("female equivalent of", "female equivalent of “{}”"),
        ("male equivalent of", "male equivalent of “{}”"),
        ("verbal noun of", "noun of the verb “{}”"),
        ("gerund of", "noun of the verb “{}”"),
        ("nominalization of", "noun made from “{}”"),
        ("abstract noun of", "noun made from “{}”"),
        ("agent noun of", "someone or something that does “{}”"),
        ("relational adjective of", "of or about “{}”"),
        ("causative of", "make someone do: “{}”"),
        ("passive of", "passive of “{}”"),
        ("reflexive of", "do to oneself: “{}”"),
        ("reciprocal of", "do to each other: “{}”"),
        ("frequentative of", "again and again: “{}”"),
        ("ellipsis of", "short for “{}”"),
        ("clipping of", "short for “{}”"),
        ("abbreviation of", "short for “{}”"),
        ("initialism of", "short for “{}”"),
        ("acronym of", "short for “{}”"),
    ]
    .into_iter()
    .find(|(begins, _)| lower.starts_with(begins))
    .map(|(_, put)| put)
    .or_else(|| {
        // Dutch daarvan: "pronominal adverb form of van + dat".
        let (_, with) = lower.strip_prefix("pronominal adverb form of ")?.split_once(" + ")?;
        Some(match with.trim() {
            "het" => "“{}” + it (er + …)",
            "dat" => "“{}” + that (daar + …)",
            "dit" => "“{}” + this (hier + …)",
            "wat" | "welk" | "welke" => "“{}” + what, which (waar + …)",
            _ => return None,
        })
    })?;
    let own = gloss.split_once("; ").or_else(|| gloss.split_once(": ")).map(|(_, m)| m.trim()).filter(|m| !m.is_empty() && !m.starts_with("alternative") && !m.contains(" of "));
    Some((own.map(str::to_owned), put))
}

/// W75: the word a page points at, when it names more than one or adds a
/// remark: "avere and (obsolete) havere", "ser (to be)".
fn first_target(target: &str) -> &str {
    [" and ", " or ", ", ", " (", ";", "/"].iter().fold(target, |t, at| t.split(at).next().unwrap_or(t)).trim()
}

/// Reads a kaikki.org JSON-lines file for the language `code` into entries.
pub fn read(code: &str, input: impl BufRead) -> Result<Parsed> {
    let keys = Keys { code };
    let mut entries: Vec<Entry> = Vec::new();
    // W62: words written alike that the page tells apart (за́мок, замо́к) are entries of their own.
    let mut by_id: HashMap<(String, &'static str), Vec<(String, usize)>> = HashMap::new();
    let mut pointers: Vec<Pointer> = Vec::new();
    let covered = word_facts::covers(code);
    let later = wave13(code); // W75
    let mut gathered: Vec<Gathered> = Vec::new();
    // Entries whose meaning is that of another word: entry, how it is put, the other word.
    let mut borrowed: Vec<(usize, &'static str, String, Option<String>)> = Vec::new();
    for line in input.lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let mut w: Word = serde_json::from_str(&line)
            .map_err(|e| format!("kaikki: {e} in {}", &line[..line.floor_char_boundary(120)]))?;
        // W75: Wiktionary splits crowded pages ("i/languages M to Z").
        if let Some((word, _)) = w.word.split_once("/languages ") {
            w.word = word.to_owned();
        }
        // W75: Hindi and Urdu वाला, والا "the one who" is a word of its own in the line.
        let Some(mut pos) = pos_name(&w.pos).or((matches!(code, "ur" | "hi") && w.pos == "suffix" && !w.word.starts_with('-')).then_some("particle")) else {
            continue;
        };
        // W62: phrases of any kind for the languages with rules of their own ("tener en cuenta", "tout de suite").
        let phrase = pos == "phrase" || (word_facts::covers(code) && !matches!(pos, "name" | "num"));
        if w.word.is_empty() || (has_space(&w.word) && !phrase) {
            continue;
        }
        let mut senses = Vec::new();
        let first_pointer = pointers.len();
        let mut from: Option<(&'static str, String)> = None;
        // W75: what a word that only names another one says when that one is not in the dictionary.
        let mut plain_gloss: Option<String> = None;
        for s in &w.senses {
            // W75: the names of letters ("e: the name of the Latin script letter E") are in the way of the words.
            if later && s.glosses.as_ref().and_then(|g| g.last()).is_some_and(|g| g.contains("letter") && g.to_lowercase().contains("name of the") && (w.word.chars().count() == 1 || g.contains("script letter"))) {
                continue;
            }
            let target = s
                .form_of
                .as_ref()
                .or(s.alt_of.as_ref())
                .and_then(|t| t.first())
                .and_then(|t| t.word.as_deref())
                .filter(|t| !t.is_empty());
            // "muy: apocopic form of mucho; very" is a word of its own to a learner.
            let own = (word_facts::covers(code) && pos == "adv")
                .then(|| s.glosses.as_ref()?.last()?.strip_prefix("apocopic form of ")?.split_once("; ").map(|(_, meaning)| meaning.to_owned()))
                .flatten();
            if let Some(target) = target
                && w.pos != "contraction"
                && own.is_none()
            {
                // W75: "ze: unstressed form of zij (“she”) (subject)".
                if code == "nl"
                    && let Some(gloss) = s.glosses.as_ref().and_then(|g| g.last())
                    && let Some((meaning, _)) = gloss.strip_prefix("unstressed form of ").and_then(|g| g.split_once('“')).and_then(|(_, g)| g.split_once('”'))
                {
                    senses.push(Sense { glosses: vec![format!("{meaning} ({})", gloss.split(" (").next().unwrap_or(gloss))], tags: None });
                    continue;
                }
                if later
                    && !matches!(pos, "article" | "det" | "pron" | "prep")
                    && let Some(gloss) = s.glosses.as_ref().and_then(|g| g.last())
                    && let Some((meaning, put)) = word_of_its_own(gloss)
                    && normalize::key(code, target) != normalize::key(code, &w.word)
                {
                    match meaning {
                        Some(m) => senses.push(Sense { glosses: vec![m], tags: None }),
                        None if from.is_none() => {
                            from = Some((put, first_target(target).to_owned()));
                            plain_gloss = Some(gloss.clone());
                        }
                        None => {}
                    }
                    continue;
                }
                let reading = s.tags.as_deref().filter(|_| forms::has_tables(code)).and_then(|t| {
                    let marked = w.forms.iter().find(|f| f.tags.iter().any(|t| t == "canonical")).map_or(&w.word, |f| &f.form);
                    Some((marked.clone(), forms::code_in(code, pos, t)?))
                });
                if code == "ar"
                    && from.is_none()
                    && let Some(put) = s.glosses.as_ref().and_then(|g| g.last()).and_then(|g| derived(g))
                {
                    from = Some((put, target.to_owned()));
                }
                pointers.push(Pointer { form: w.word.clone(), lemma: target.to_owned(), pos, reading });
                continue;
            }
            let Some(gloss) = own.as_ref().or(s.glosses.as_ref().and_then(|g| g.last())).filter(|g| !g.is_empty()) else {
                continue;
            };
            let tags: Vec<String> = s
                .tags
                .iter()
                .flatten()
                .filter(|t| KEEP_TAGS.contains(&t.as_str()))
                .cloned()
                .collect();
            // W62: the general meaning a narrower one stands under, unless it has a sense of its own.
            if covered
                && own.is_none()
                && let Some(general) = s.glosses.as_deref().and_then(general_meaning)
                && !w.senses.iter().any(|o| o.glosses.as_ref().and_then(|g| g.last()).is_some_and(|g| g == general))
                && !senses.iter().any(|o: &Sense| o.glosses[0] == general)
            {
                senses.push(Sense { glosses: vec![general.to_owned()], tags: None });
            }
            senses.push(Sense {
                glosses: vec![gloss.clone()],
                tags: (!tags.is_empty()).then_some(tags),
            });
        }
        let borrows = from.filter(|_| senses.is_empty());
        if let Some((put, _)) = &borrows {
            // W75: *dzieci* is "children" and a form of dziecko all the same.
            if !later {
                pointers.truncate(first_pointer);
            }
            if put.contains("participle") {
                pos = "adj";
            }
        } else if senses.is_empty() {
            continue;
        }
        let apart = if covered { word_facts::discriminator(code, pos, &w) } else { String::new() };
        let alike = by_id.entry((w.word.clone(), pos)).or_default();
        let index = match alike.iter().find(|(a, _)| *a == apart || apart.is_empty() || a.is_empty()) {
            Some((_, i)) => *i,
            None => {
                let mut e = Entry {
                    headword: w.word.clone(),
                    pos: vec![pos.to_owned()],
                    ..Default::default()
                };
                keys.add(&mut e, &w.word);
                entries.push(e);
                gathered.push(Gathered::default());
                alike.push((apart, entries.len() - 1));
                entries.len() - 1
            }
        };
        if covered {
            word_facts::gather(code, pos, &w, &mut gathered[index]);
        }
        if let Some((put, target)) = borrows
            && entries[index].senses.is_empty()
        {
            borrowed.push((index, put, target, plain_gloss));
        }
        let e = &mut entries[index];
        let room = MAX_SENSES.saturating_sub(e.senses.len());
        e.senses.extend(senses.into_iter().take(room));
        if e.reading.is_none() {
            e.reading = pronunciation(code, &w.sounds);
        }
        let sounds: Vec<Sound> = w
            .sounds
            .iter()
            .filter(|s| s.audio.is_some())
            .map(|s| Sound {
                audio: s.audio.clone(),
                tags: s.tags.clone(),
                ..Default::default()
            })
            .collect();
        audio::add_files(e, &audio::audio_files(&sounds, |_| true, |s| !s.tags.is_empty()));
        let mut info = e.info.take().unwrap_or_default();
        // W75: Hindi and Urdu pronouns have few forms, all theirs; Hebrew prepositions take the person (בי, בך).
        let closed = CLOSED_CLASS.contains(&pos) && !(matches!(code, "hi" | "ur") || (code == "he" && pos == "prep"));
        if let Some(roman) = todays_roman(code, &w.forms) {
            info.set_default("roman", roman);
        }
        for f in &w.forms {
            match form_kind_in(code, f) {
                FormKind::Romanization => info.set_default("roman", &f.form),
                FormKind::Canonical => {
                    if f.form != w.word && !has_space(&f.form) {
                        let forms = e.forms.get_or_insert_with(Vec::new);
                        if !forms.contains(&f.form) {
                            forms.push(f.form.clone());
                        }
                    }
                    keys.add(e, &f.form);
                }
                FormKind::OtherSpelling => keys.add(e, &f.form),
                FormKind::Inflection if !closed => {
                    // W62: "(по)сильне́е" is сильнее.
                    let bare = f.form.strip_prefix('(').and_then(|r| r.split_once(')')).map_or(f.form.as_str(), |(_, r)| r);
                    keys.add(e, bare);
                }
                _ => {}
            }
        }
        // Thai and others give their romanisation among the sounds.
        if info.get("roman").is_none()
            && let Some(roman) = w
                .sounds
                .iter()
                .find(|s| s.tags.iter().any(|t| t == "romanization"))
                .and_then(|s| s.roman.as_deref())
        {
            info.set_default("roman", roman);
        }
        if !info.is_empty() {
            e.info = Some(info);
        }
    }
    for e in &mut entries {
        german::everyday_senses_first(&mut e.senses);
    }
    for (_, word, pos, gloss, roman) in MORE_WORDS.iter().filter(|m| m.0 == code) {
        let mut e = Entry { headword: (*word).into(), pos: vec![(*pos).into()], senses: vec![Sense { glosses: vec![(*gloss).into()], tags: None }], ..Default::default() };
        keys.add(&mut e, word);
        let mut info = e.info.take().unwrap_or_default();
        info.set_default("roman", roman);
        e.info = Some(info);
        entries.push(e);
        gathered.push(Gathered::default());
    }
    for (_, word, pos, forms) in MORE_FORMS.iter().filter(|m| m.0 == code) {
        if let Some(e) = entries.iter_mut().find(|e| e.headword == *word && e.first_pos() == *pos) {
            forms.iter().for_each(|f| keys.add(e, f));
        }
    }
    // Pages that are an inflection or another spelling of a word point at it;
    // when the part of speech differs (a participle filed as an adjective),
    // any entry of the word will do.
    let mut by_word: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        by_word.entry(e.headword.clone()).or_default().push(i);
        // W62: Russian and Arabic pages name the word with its marks ("замо́кнуть").
        for marked in e.forms.iter().flatten().filter(|_| forms::has_tables(code) || later) {
            by_word.entry(marked.clone()).or_default().push(i);
        }
    }
    for (index, put, target, said) in borrowed {
        if !entries[index].senses.is_empty() {
            continue; // another page of the word says what it means
        }
        let own = |i: &&usize| **i != index && !entries[**i].senses.is_empty();
        let list = by_word.get(&target).or_else(|| by_word.get(&normalize::key(code, &target)));
        let verb = list.into_iter().flatten().filter(own).find(|i| entries[**i].first_pos() == if put.contains("verb") || put.contains("participle") { "verb" } else { "noun" });
        let Some(&i) = verb.or_else(|| list.into_iter().flatten().find(own)) else {
            // W75: "short for" a name the dictionary does not have.
            if let Some(gloss) = said {
                entries[index].senses.push(Sense { glosses: vec![gloss], tags: None });
            }
            continue;
        };
        let meaning = &entries[i].senses[0].glosses[0];
        let meaning = meaning.split(';').next().unwrap_or(meaning).trim();
        let gloss = put.replace("{}", meaning);
        entries[index].senses.push(Sense { glosses: vec![gloss], tags: None });
    }
    // Those whose other word is not in the dictionary have nothing to say.
    let empty: Vec<bool> = entries.iter().map(|e| e.senses.is_empty()).collect();
    for Pointer { form, lemma, pos, reading } in pointers {
        let mut targets: Vec<usize> = by_id.get(&(lemma.clone(), pos)).into_iter().flatten().map(|(_, i)| *i).collect();
        if targets.is_empty() {
            let list = by_word.get(&lemma).cloned().unwrap_or_default();
            targets = list.iter().copied().filter(|i| entries[*i].first_pos() == pos).collect();
            if targets.is_empty() {
                targets = list;
            }
        }
        if targets.is_empty() && later {
            let first = first_target(&lemma);
            targets = by_id.get(&(first.to_owned(), pos)).into_iter().flatten().map(|(_, i)| *i).collect();
            if targets.is_empty() {
                targets = by_word.get(first).cloned().unwrap_or_default();
            }
        }
        if targets.is_empty() && (forms::has_tables(code) || later) {
            targets = by_word.get(&normalize::key(code, &lemma)).cloned().unwrap_or_default();
        }
        for i in targets.into_iter().filter(|i| !empty[*i]) {
            keys.add(&mut entries[i], &form);
            if let Some((marked, c)) = &reading
                && entries[i].first_pos() == pos
                && !gathered[i].forms.iter().any(|(f, _)| forms::key(code, f) == forms::key(code, marked))
            {
                let marked = match code {
                    "ru" | "uk" => forms::tidy_stress(marked),
                    "it" => normalize::key(code, marked), // W75
                    _ => marked.clone(),
                };
                gathered[i].forms.push((marked, c.clone()));
            }
        }
    }
    let grammar = if covered {
        entries
            .iter()
            .zip(gathered)
            .zip(&empty)
            .filter(|(_, empty)| !**empty)
            .map(|((e, g), _)| EntryGrammar { paradigm: forms::paradigm(code, &e.headword, &g.forms), ..g.grammar })
            .collect()
    } else {
        Vec::new()
    };
    entries.retain(|e| !e.senses.is_empty());
    let forms = entries.iter().map(|e| e.keys.len().saturating_sub(1)).sum();
    Ok(Parsed { entries, forms, grammar })
}

/// The kaikki.org file as a stream: the copy in `data/raw/` when there is
/// one, else read while it downloads.
fn open(paths: &Paths, language: &WikiLanguage) -> Result<(Box<dyn Read>, Option<std::process::Child>, Option<String>)> {
    let cached = paths.raw.join(raw_file(language.code));
    if cached.exists() {
        let version = crate::glosses::file_date(&cached);
        return Ok((Box::new(std::fs::File::open(cached)?), None, version));
    }
    let url = kaikki_url(language);
    println!("  reading {url} as it downloads");
    let mut child = Command::new("curl")
        .args(["--fail", "--location", "--silent", "--show-error", &url])
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not run curl: {e}"))?;
    let stdout = child.stdout.take().ok_or("curl gave no output")?;
    Ok((Box::new(stdout), Some(child), Some(today())))
}

fn ranks(paths: &Paths, language: &WikiLanguage) -> Result<Option<Ranks>> {
    Ok(match language.frequency {
        Frequency::Large => Some(frequency::ranks(paths, language.code)?),
        Frequency::Small => {
            let path = crate::sources::fetch(
                paths,
                &format!("wordfreq-small_{}.msgpack.gz", language.code),
                &format!(
                    "https://raw.githubusercontent.com/rspeer/wordfreq/{}/wordfreq/data/small_{}.msgpack.gz",
                    frequency::WORDFREQ,
                    language.code
                ),
            )?;
            let mut bytes = Vec::new();
            crate::sources::gunzip(&path)?.read_to_end(&mut bytes)?;
            Some(frequency::parse(&bytes)?)
        }
        Frequency::None => None,
    })
}

/// Gives each entry the rank of its headword, as wordfreq writes words: in
/// lower case, and for Arabic-script and Hebrew words without their marks.
pub fn rank(code: &str, entries: &mut [Entry], ranks: &Ranks) {
    for e in entries {
        let lower = e.headword.to_lowercase();
        e.freq = ranks
            .get(&lower)
            .or_else(|| ranks.get(&normalize::key(code, &e.headword)))
            .copied();
    }
}

const PYTHAINLP: &str = "269d0f9e940b71e1f4cfb8913cdef622d3bd378c";

/// W62: Thai words by how often the Thai National Corpus has them.
fn thai_ranks(paths: &Paths) -> Result<Ranks> {
    let path = crate::sources::fetch(
        paths,
        "tnc_freq.txt",
        &format!("https://raw.githubusercontent.com/PyThaiNLP/pythainlp/{PYTHAINLP}/pythainlp/corpus/tnc_freq.txt"),
    )?;
    let text = std::fs::read_to_string(path)?;
    let words = text.lines().filter_map(|l| l.split('\t').next()).map(str::trim).filter(|w| !w.is_empty());
    Ok(words.enumerate().map(|(i, w)| (w.to_owned(), i as u32 + 1)).collect())
}

fn thai_ranks_source() -> Source {
    Source {
        name: "Thai National Corpus word counts, from PyThaiNLP".into(),
        license: "CC0 1.0".into(),
        license_url: Some("https://creativecommons.org/publicdomain/zero/1.0/".into()),
        url: "https://github.com/PyThaiNLP/pythainlp".into(),
        version: Some(PYTHAINLP[..12].into()),
        used_for: Some("Thai word frequency".into()),
        attribution: Some("The PyThaiNLP project".into()),
    }
}

/// W75: words the Hindi pages give an Urdu spelling for, as Urdu pages: the
/// two are one spoken language, and Wiktionary has described most of its words
/// only once. `own` are the Urdu pages; what they have stays theirs.
pub(crate) fn urdu_from_hindi(own: &str, hindi: impl BufRead) -> Result<Vec<String>> {
    let headword = |line: &str| -> Option<String> { serde_json::from_str::<serde_json::Value>(line).ok()?.get("word")?.as_str().map(|w| normalize::key("ur", w)) };
    let have: std::collections::HashSet<String> = own.lines().filter_map(headword).collect();
    let mut pages: Vec<(String, String, serde_json::Value)> = Vec::new();
    let mut spelled: HashMap<String, String> = HashMap::new();
    for line in hindi.lines() {
        let page: serde_json::Value = serde_json::from_str(&line?)?;
        let Some(urdu) = page["forms"].as_array().into_iter().flatten().find(|f| f["tags"].as_array().is_some_and(|t| t.len() == 1 && t[0] == "Urdu")).and_then(|f| f["form"].as_str()) else { continue };
        let Some(word) = page["word"].as_str() else { continue };
        spelled.entry(word.to_owned()).or_insert_with(|| normalize::key("ur", urdu));
        pages.push((word.to_owned(), urdu.to_owned(), page));
    }
    let mut out = Vec::new();
    for (_, urdu, page) in pages {
        let key = normalize::key("ur", &urdu);
        if have.contains(&key) || key.contains('،') {
            continue;
        }
        let mut senses = page["senses"].clone();
        for s in senses.as_array_mut().into_iter().flatten() {
            for of in ["form_of", "alt_of"] {
                let Some(word) = s.get_mut(of).and_then(|o| o.get_mut(0)).and_then(|o| o.get_mut("word")) else { continue };
                let target = word.as_str().unwrap_or_default().to_owned();
                *word = spelled.get(&target).cloned().unwrap_or_default().into();
            }
        }
        let roman = page["forms"].as_array().into_iter().flatten().find(|f| f["tags"][0] == "romanization").and_then(|f| f["form"].as_str());
        let mut forms = vec![serde_json::json!({"form": urdu, "tags": ["canonical"]})];
        forms.extend(roman.map(|r| serde_json::json!({"form": r, "tags": ["romanization"]})));
        out.push(serde_json::json!({"word": key, "pos": page["pos"], "senses": senses, "forms": forms, "sounds": page["sounds"].as_array().cloned().unwrap_or_default()}).to_string());
    }
    Ok(out)
}

pub fn build(code: &str, paths: &Paths) -> Result<Built> {
    let language = find(code).ok_or_else(|| format!("no Wiktionary language {code}"))?;
    let (stream, child, version) = open(paths, language)?;
    let mut input: Box<dyn BufRead> = Box::new(BufReader::with_capacity(1 << 20, flate2::read::MultiGzDecoder::new(BufReader::new(stream))));
    if code == "ur" {
        let mut own = String::new();
        input.read_to_string(&mut own)?;
        let hindi = find("hi").ok_or("no Hindi")?;
        let (stream, child, _) = open(paths, hindi)?;
        let more = urdu_from_hindi(&own, BufReader::new(flate2::read::MultiGzDecoder::new(BufReader::new(stream))))?;
        if let Some(mut child) = child
            && !child.wait()?.success()
        {
            return Err("downloading the Hindi pages failed".into());
        }
        println!("  {} words from the Urdu spellings on Hindi pages", more.len());
        own.push('\n');
        own.push_str(&more.join("\n"));
        input = Box::new(std::io::Cursor::new(own));
    }
    let Parsed { mut entries, forms, grammar } = read(code, input)?;
    if let Some(mut child) = child {
        let status = child.wait()?;
        if !status.success() {
            return Err(format!("downloading {} failed: {status}", kaikki_url(language)).into());
        }
    }
    if entries.is_empty() {
        return Err(format!("{}: no entries read", kaikki_url(language)).into());
    }
    println!("  {} entries, {forms} more written forms in the index", entries.len());
    let mut sources = vec![source(language, version)];
    if let Some(ranks) = ranks(paths, language)? {
        rank(code, &mut entries, &ranks);
        let mut wordfreq = frequency::source();
        if language.frequency == Frequency::Small {
            wordfreq.used_for = Some(format!(
                "{} word frequency (wordfreq's small list: only fairly common words are ranked)",
                language.name
            ));
        }
        sources.push(wordfreq);
    } else if code != "th" {
        println!("  wordfreq has no list for {}: entries have no frequency rank", language.name);
    }
    if code == "th" {
        // W62 (LANG-63): Thai words come from the Thai National Corpus counts instead.
        let ranks = thai_ranks(paths)?;
        rank(code, &mut entries, &ranks);
        sources.push(thai_ranks_source());
    }
    if code == "ko" {
        // W62 (LANG-10): see `usage::korean_ranks`.
        let ranks = usage::korean_ranks(&usage::files(code, paths)?)?;
        for e in &mut entries {
            let rank = |kind: char| ranks.get(&(e.headword.clone(), kind)).copied();
            match e.first_pos() {
                "verb" => e.freq = rank('v').or(rank('a')),
                "adj" => e.freq = rank('a').or(rank('v')),
                _ if e.headword.chars().count() == 1 => e.freq = rank('n'),
                _ => {}
            }
        }
    }
    // W62 (LANG-68): how text uses the words that are written alike.
    let mut grammar = GrammarData { entries: grammar, ..Default::default() };
    if !grammar.entries.is_empty() {
        let files = usage::files(code, paths)?;
        let marks: Vec<Option<String>> = entries.iter().map(|e| e.forms.as_ref().and_then(|f| f.first().cloned())).collect();
        (grammar.usage, grammar.order) = usage::count(code, &files, &entries, |i| marks[i].clone())?;
        sources.extend(usage::sources(code));
        println!(
            "  grammar: {} tables for {} words, {} with facts, {} written forms with counts from text",
            grammar.paradigm_count(),
            grammar.entries.iter().filter(|e| e.paradigm.is_some()).count(),
            grammar.entries.iter().filter(|e| !e.facts.is_empty()).count(),
            grammar.usage.len()
        );
    }
    let roman = entries
        .iter()
        .filter(|e| e.info.as_ref().is_some_and(|i| i.get("roman").is_some()))
        .count();
    if roman > 0 {
        println!("  {roman} entries with Wiktionary's romanisation");
    }
    let manifest = PackManifest {
        lang: code.into(),
        version: today(),
        gloss_lang: "en".into(),
        sources,
        ..Default::default()
    };
    Ok(Built {
        manifest,
        entries,
        glosses: Vec::new(),
        grammar,
        extra: Vec::new(), // W60
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::dict::{InfoValue, MemoryDictionary};
    use mitaii_core::lang::generic::analyze_in;

    /// A few entries as kaikki.org writes them, cut down by hand.
    const SAMPLE: &str = r#"{"word": "слово", "pos": "noun", "lang_code": "ru", "forms": [{"form": "сло́во", "tags": ["canonical", "inanimate", "neuter"]}, {"form": "slóvo", "tags": ["romanization"]}, {"form": "слове́сный", "tags": ["adjective", "relational"]}, {"form": "слове́чко", "tags": ["diminutive"]}, {"form": "no-table-tags", "tags": ["table-tags"]}, {"form": "ru-noun-table", "tags": ["inflection-template"]}, {"form": "hard-stem", "tags": ["class"]}, {"form": "слова́", "tags": ["nominative", "plural"]}, {"form": "сло́вом", "tags": ["instrumental", "singular"]}, {"form": "слова́ми", "tags": ["instrumental", "plural"]}], "sounds": [{"ipa": "[ˈsɫovə]"}, {"audio": "Ru-слово.ogg"}], "senses": [{"glosses": ["word, term"]}, {"glosses": ["promise"], "tags": ["archaic"]}]}
{"word": "словом", "pos": "noun", "lang_code": "ru", "senses": [{"glosses": ["instrumental singular of сло́во"], "tags": ["form-of"], "form_of": [{"word": "слово"}]}]}
{"word": "слово", "pos": "character", "senses": [{"glosses": ["not a word class we keep"]}]}
{"word": "escribir", "pos": "verb", "forms": [{"form": "escribo", "tags": ["first-person", "present", "singular"]}, {"form": "escrito", "tags": ["participle", "past"]}, {"form": "irregular", "tags": ["table-tags"]}, {"form": "es-conj", "tags": ["inflection-template"]}, {"form": "he escrito", "tags": ["first-person", "perfect", "singular"]}, {"form": "escribiendo", "tags": ["gerund"]}, {"form": "escribís", "tags": ["indicative", "informal", "present", "second-person", "singular", "vos-form"]}], "sounds": [{"ipa": "/eskɾiˈbiɾ/"}], "senses": [{"glosses": ["to write"], "tags": ["intransitive", "transitive"]}]}
{"word": "escrebir", "pos": "verb", "senses": [{"glosses": ["obsolete spelling of escribir"], "tags": ["alt-of", "obsolete"], "alt_of": [{"word": "escribir"}]}]}
{"word": "yo", "pos": "pron", "forms": [{"form": "me", "tags": ["accusative", "dative"]}, {"form": "mí", "tags": ["prepositional"]}], "senses": [{"glosses": ["I"]}]}
{"word": "كتاب", "pos": "noun", "forms": [{"form": "كِتَاب", "tags": ["canonical", "masculine"]}, {"form": "kitāb", "tags": ["romanization"]}, {"form": "كُتُب", "tags": ["plural"]}, {"form": "الْكِتَابُ", "tags": ["definite", "nominative", "singular"]}], "sounds": [{"ipa": "/ki.taːb/"}], "senses": [{"glosses": ["verbal noun of كَتَبَ (kataba) (form I)"], "tags": ["form-of", "noun-from-verb"], "form_of": [{"word": "كتب"}]}, {"glosses": ["book"]}]}
{"word": "ภาษา", "pos": "noun", "forms": [{"form": "paa-sǎa", "tags": ["romanization"]}, {"form": "ภาษา", "tags": ["classifier"]}, {"form": "ภาสา", "tags": ["alternative", "obsolete"]}], "sounds": [{"tags": ["romanization"], "raw_tags": ["Paiboon"], "roman": "paa-sǎa"}], "senses": [{"glosses": ["language (form of communication using words: spoken, gestured, or written)"]}, {"glosses": ["a minority that speaks a certain language"], "tags": ["archaic"]}]}
{"word": "학교", "pos": "noun", "forms": [{"form": "學校", "tags": ["hanja"]}], "senses": [{"glosses": ["school"]}]}
"#;

    /// W75.
    #[test]
    fn the_speech_of_today_comes_before_that_of_old_books() {
        let of = |code: &str, line: &str| {
            let w: Word = serde_json::from_str(line).unwrap();
            (pronunciation(code, &w.sounds), todays_roman(code, &w.forms).map(str::to_owned))
        };
        let some = |s: &str| Some(s.to_owned());
        assert_eq!(of("he", r#"{"word":"ספר","pos":"noun","sounds":[{"ipa":"/ˈsipr/","note":"reconstructed Biblical"},{"ipa":"/ˈse.fer/","note":"Sephardi"},{"ipa":"/ˈse.feʁ/","tags":["Modern-Israeli"]}]}"#).0, some("/ˈse.feʁ/"));
        assert_eq!(of("he", r#"{"word":"x","pos":"noun","sounds":[{"ipa":"/ˈsipr/","note":"reconstructed Biblical"}]}"#).0, None);
        assert_eq!(
            of("fa", r#"{"word":"خواندن","pos":"verb","forms":[{"form":"xwāndan","tags":["romanization"]},{"form":"xândan","tags":["romanization"]}],"sounds":[{"ipa":"/xʷaːn.ˈdan/","tags":["Classical-Persian"]},{"ipa":"[xɑːn̪.d̪än]","tags":["Dari","formal"]},{"ipa":"[xɒːn̪.d̪æn]","tags":["Iran","formal"]}]}"#),
            (some("[xɒːn̪.d̪æn]"), some("xândan"))
        );
        assert_eq!(of("fa", r#"{"word":"مرد","pos":"noun","forms":[{"form":"mard","tags":["romanization"]}]}"#), (None, None));
        assert_eq!(of("bo", r#"{"word":"བོད་པ","pos":"noun","sounds":[{"ipa":"/*bot.pa/"},{"ipa":"/pʰøː˩˨.pa˥˥/","tags":["Lhasa"]}]}"#).0, some("/pʰøː˩˨.pa˥˥/"));
        // Other languages keep the first.
        assert_eq!(of("pt", r#"{"word":"comprar","pos":"verb","sounds":[{"ipa":"/kõˈpɾa(ʁ)/","tags":["Brazil"]},{"ipa":"/kõˈpɾaɾ/","tags":["Portugal"]}]}"#).0, some("/kõˈpɾa(ʁ)/"));
    }

    #[test]
    fn keeps_the_general_meaning_above_a_narrower_one() {
        let sample = r#"{"word": "كتب", "pos": "verb", "senses": [{"glosses": ["to write, to inscribe:", "to draw (figures)"]}, {"glosses": ["to write, to inscribe:", "to cut (figures)"]}, {"glosses": ["to record"]}, {"glosses": ["to record", "to destine"]}, {"glosses": ["senses related to law:", "to decree"]}]}"#;
        let read = super::read("ar", sample.as_bytes()).unwrap();
        let glosses: Vec<&str> = by_head(&read.entries, "كتب", "verb").senses.iter().map(|s| s.glosses[0].as_str()).collect();
        assert_eq!(glosses, ["to write, to inscribe", "to draw (figures)", "to cut (figures)", "to record", "to destine", "to decree"]);
    }

    fn by_head<'a>(entries: &'a [Entry], head: &str, pos: &str) -> &'a Entry {
        entries
            .iter()
            .find(|e| e.headword == head && e.pos[0] == pos)
            .unwrap_or_else(|| panic!("no {head} {pos}"))
    }

    fn roman(e: &Entry) -> Option<&str> {
        match e.info.as_ref()?.get("roman")? {
            InfoValue::One(v) => Some(v),
            InfoValue::Many(v) => v.first().map(String::as_str),
        }
    }

    #[test]
    fn reads_senses_forms_and_pronunciation() {
        let read = read("ru", SAMPLE.as_bytes()).unwrap();
        let e = by_head(&read.entries, "слово", "noun");
        assert_eq!(e.senses.len(), 2);
        assert_eq!(e.senses[1].tags.as_deref(), Some(&["archaic".to_owned()][..]));
        assert_eq!(e.reading.as_deref(), Some("[ˈsɫovə]"));
        assert_eq!(e.forms.as_deref(), Some(&["сло́во".to_owned()][..]));
        assert_eq!(roman(e), Some("slóvo"));
        // Inflections, stress marks folded away; derived words are not forms.
        for k in ["слово", "слова", "словом", "словами"] {
            assert!(e.keys.iter().any(|x| x == k), "{k} in {:?}", e.keys);
        }
        assert!(!e.keys.iter().any(|k| k.starts_with("словес") || k.starts_with("словеч")));
        // "character" entries and form-of pages are not entries.
        assert_eq!(read.entries.iter().filter(|e| e.headword == "слово").count(), 1);
        assert!(!read.entries.iter().any(|e| e.headword == "словом"));
        // Recordings keep their Commons names.
        assert!(audio::entry_files(e).iter().any(|f| f.contains(".ogg")));
    }

    #[test]
    fn builds_the_inflection_index() {
        let read = read("es", SAMPLE.as_bytes()).unwrap();
        let e = by_head(&read.entries, "escribir", "verb");
        for k in ["escribir", "escribo", "escrito", "escribiendo", "escribís"] {
            assert!(e.keys.iter().any(|x| x == k), "{k}");
        }
        // Table labels and compound tenses are not keys.
        assert!(!e.keys.iter().any(|k| k == "irregular" || k == "es-conj" || k.contains(' ')));
        // The old spelling finds the word.
        assert!(e.keys.iter().any(|k| k == "escrebir"));
        // A pronoun keeps only its own form: its table is a paradigm.
        let yo = by_head(&read.entries, "yo", "pron");
        assert_eq!(yo.keys, ["yo"]);
        assert!(read.forms >= 8);
    }

    #[test]
    fn arabic_and_thai_keep_marks_romanisation_and_old_spellings() {
        let read = read("ar", SAMPLE.as_bytes()).unwrap();
        let kitab = by_head(&read.entries, "كتاب", "noun");
        assert_eq!(kitab.senses.len(), 1, "the verbal-noun line is a pointer, not a sense");
        assert_eq!(roman(kitab), Some("kitāb"));
        // Vowel marks folded: the plain plural and the definite form find it.
        assert!(kitab.keys.iter().any(|k| k == "كتب"));
        assert!(kitab.keys.iter().any(|k| k == "الكتاب"));
        let read = super::read("th", SAMPLE.as_bytes()).unwrap();
        let phasa = by_head(&read.entries, "ภาษา", "noun");
        assert_eq!(roman(phasa), Some("paa-sǎa"));
        assert!(phasa.keys.iter().any(|k| k == "ภาสา"));
        // The archaic sense comes after the everyday one.
        assert!(phasa.senses[0].tags.is_none());
        // Hanja are not Korean forms.
        let hakgyo = by_head(&read.entries, "학교", "noun");
        assert_eq!(hakgyo.keys, ["학교"]);
    }

    #[test]
    fn the_analyser_finds_words_through_the_index() {
        let read = read("ru", SAMPLE.as_bytes()).unwrap();
        let dict = MemoryDictionary::new(read.entries.into_iter().enumerate().map(|(i, mut e)| {
            e.id = i as u32 + 1;
            e
        }));
        let tokens = &analyze_in("ru", &["Сло́вом, слова́ми."], &dict)[0];
        assert_eq!(tokens[0].lemma.as_deref(), Some("слово"));
        assert_eq!(tokens[3].lemma.as_deref(), Some("слово"));
        assert_eq!(tokens[0].gloss.as_deref(), Some("word, term"));
        let read = super::read("es", SAMPLE.as_bytes()).unwrap();
        let dict = MemoryDictionary::new(read.entries.into_iter().enumerate().map(|(i, mut e)| {
            e.id = i as u32 + 1;
            e
        }));
        let tokens = &analyze_in("es", &["Escribo"], &dict)[0];
        assert_eq!(tokens[0].lemma.as_deref(), Some("escribir"));
    }

    #[test]
    fn ranks_follow_wordfreq_spelling() {
        let mut ranks = Ranks::new();
        ranks.insert("hola".into(), 7);
        ranks.insert("كتاب".into(), 3);
        let mut entries = vec![
            Entry { headword: "Hola".into(), ..Default::default() },
            Entry { headword: "كتاب".into(), ..Default::default() },
            Entry { headword: "nada".into(), ..Default::default() },
        ];
        rank("es", &mut entries, &ranks);
        assert_eq!(entries.iter().map(|e| e.freq).collect::<Vec<_>>(), [Some(7), Some(3), None]);
    }

    #[test]
    fn tells_forms_apart() {
        let f = |form: &str, tags: &[&str]| Form {
            form: form.into(),
            tags: tags.iter().map(|t| t.to_string()).collect(),
            roman: None,
        };
        assert_eq!(form_kind(&f("buena", &["feminine", "singular"])), FormKind::Inflection);
        assert_eq!(form_kind(&f("учительница", &["feminine"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("написать", &["perfective"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("ภาสา", &["alternative", "obsolete"])), FormKind::OtherSpelling);
        assert_eq!(form_kind(&f("-", &["plural"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("сло́во", &["canonical"])), FormKind::Canonical);
    }
}
