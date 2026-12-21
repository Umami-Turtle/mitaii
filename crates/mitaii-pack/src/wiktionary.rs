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
use crate::{Built, german};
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
];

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
struct Word {
    #[serde(default)]
    word: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    senses: Vec<WordSense>,
    #[serde(default)]
    forms: Vec<Form>,
    #[serde(default)]
    sounds: Vec<WikiSound>,
}

#[derive(Deserialize)]
struct WordSense {
    glosses: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    form_of: Option<Vec<Target>>,
    alt_of: Option<Vec<Target>>,
}

#[derive(Deserialize)]
struct Target {
    word: Option<String>,
}

#[derive(Deserialize)]
struct Form {
    #[serde(default)]
    form: String,
    #[serde(default)]
    tags: Vec<String>,
}

/// A wiktextract sound: an IPA transcription, a recording, or a romanisation.
#[derive(Deserialize, Default)]
struct WikiSound {
    ipa: Option<String>,
    audio: Option<String>,
    roman: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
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
}

/// Reads a kaikki.org JSON-lines file for the language `code` into entries.
pub fn read(code: &str, input: impl BufRead) -> Result<Parsed> {
    let keys = Keys { code };
    let mut entries: Vec<Entry> = Vec::new();
    let mut by_id: HashMap<(String, &'static str), usize> = HashMap::new();
    // (form, word it is a form of, part of speech): filed once every entry is read.
    let mut pointers: Vec<(String, String, &'static str)> = Vec::new();
    for line in input.lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let w: Word = serde_json::from_str(&line)
            .map_err(|e| format!("kaikki: {e} in {}", &line[..line.len().min(120)]))?;
        let Some(pos) = pos_name(&w.pos) else {
            continue;
        };
        if w.word.is_empty() || (has_space(&w.word) && pos != "phrase") {
            continue;
        }
        let mut senses = Vec::new();
        for s in &w.senses {
            let target = s
                .form_of
                .as_ref()
                .or(s.alt_of.as_ref())
                .and_then(|t| t.first())
                .and_then(|t| t.word.as_deref())
                .filter(|t| !t.is_empty());
            if let Some(target) = target
                && w.pos != "contraction"
            {
                pointers.push((w.word.clone(), target.to_owned(), pos));
                continue;
            }
            let Some(gloss) = s.glosses.as_ref().and_then(|g| g.last()).filter(|g| !g.is_empty()) else {
                continue;
            };
            let tags: Vec<String> = s
                .tags
                .iter()
                .flatten()
                .filter(|t| KEEP_TAGS.contains(&t.as_str()))
                .cloned()
                .collect();
            senses.push(Sense {
                glosses: vec![gloss.clone()],
                tags: (!tags.is_empty()).then_some(tags),
            });
        }
        if senses.is_empty() {
            continue;
        }
        let index = *by_id.entry((w.word.clone(), pos)).or_insert_with(|| {
            let mut e = Entry {
                headword: w.word.clone(),
                pos: vec![pos.to_owned()],
                ..Default::default()
            };
            keys.add(&mut e, &w.word);
            entries.push(e);
            entries.len() - 1
        });
        let e = &mut entries[index];
        let room = MAX_SENSES.saturating_sub(e.senses.len());
        e.senses.extend(senses.into_iter().take(room));
        if e.reading.is_none() {
            e.reading = w
                .sounds
                .iter()
                .filter_map(|s| s.ipa.as_deref())
                .find(|ipa| !ipa.is_empty())
                .map(str::to_owned);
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
        let closed = CLOSED_CLASS.contains(&pos);
        for f in &w.forms {
            match form_kind(f) {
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
                FormKind::Inflection if !closed => keys.add(e, &f.form),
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
    // Pages that are an inflection or another spelling of a word point at it;
    // when the part of speech differs (a participle filed as an adjective),
    // any entry of the word will do.
    let mut by_word: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        by_word.entry(e.headword.as_str()).or_default().push(i);
    }
    let mut add: Vec<(usize, String)> = Vec::new();
    for (form, lemma, pos) in pointers {
        if let Some(i) = by_id.get(&(lemma.clone(), pos)) {
            add.push((*i, form));
        } else if let Some(list) = by_word.get(lemma.as_str()) {
            add.extend(list.iter().map(|i| (*i, form.clone())));
        }
    }
    drop(by_word);
    for (i, form) in add {
        keys.add(&mut entries[i], &form);
    }
    let forms = entries.iter().map(|e| e.keys.len().saturating_sub(1)).sum();
    Ok(Parsed { entries, forms })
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

pub fn build(code: &str, paths: &Paths) -> Result<Built> {
    let language = find(code).ok_or_else(|| format!("no Wiktionary language {code}"))?;
    let (stream, child, version) = open(paths, language)?;
    let input = BufReader::with_capacity(1 << 20, flate2::read::MultiGzDecoder::new(BufReader::new(stream)));
    let Parsed { mut entries, forms } = read(code, input)?;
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
    } else {
        println!("  wordfreq has no list for {}: entries have no frequency rank", language.name);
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
        };
        assert_eq!(form_kind(&f("buena", &["feminine", "singular"])), FormKind::Inflection);
        assert_eq!(form_kind(&f("учительница", &["feminine"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("написать", &["perfective"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("ภาสา", &["alternative", "obsolete"])), FormKind::OtherSpelling);
        assert_eq!(form_kind(&f("-", &["plural"])), FormKind::Ignore);
        assert_eq!(form_kind(&f("сло́во", &["canonical"])), FormKind::Canonical);
    }
}
