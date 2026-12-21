//! German, from the English Wiktionary as extracted by kaikki.org, with
//! definitions, translations and noun forms from the German Wiktionary.

use crate::glosses::{MAX_WORDS, file_date, push_sense};
use crate::sources::{Paths, Result, fetch, gunzip, today};
use crate::{Built, Glosses, frequency, licenses};
use mitaii_core::dict::{Entry, Info, InfoValue, PackManifest, Sense};
use mitaii_core::text::has_space;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader};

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
        "phrase" | "proverb" | "prep_phrase" => "phrase",
        _ => return None,
    })
}

/// Rows of an inflection table that are labels, not word forms.
const NOT_A_FORM: &[&str] = &["table-tags", "inflection-template", "class", "auxiliary"];
/// Pronoun and determiner tables list the whole paradigm ("er" includes "mir"
/// and "dich"), so for these only forms with a page of their own count.
const CLOSED_CLASS: &[&str] = &["pron", "det", "article", "prep", "conj", "particle"];
const KEEP_TAGS: &[&str] = &[
    "transitive",
    "intransitive",
    "reflexive",
    "colloquial",
    "archaic",
    "dated",
    "formal",
    "informal",
    "vulgar",
    "figuratively",
    "regional",
    "Austria",
    "Switzerland",
    "impersonal",
    "obsolete",
    "rare",
    "slang",
    "historical",
    "dialectal",
    "literary",
    "poetic",
];
/// Senses with one of these tags come after the everyday ones (DICT-28):
/// Wiktionary lists senses roughly in historical order, not by how common
/// they are, so an old or regional sense can come first.
const LATER_TAGS: &[&str] = &[
    "archaic",
    "obsolete",
    "dated",
    "rare",
    "historical",
    "dialectal",
    "regional",
    "Austria",
    "Switzerland",
    "literary",
    "poetic",
];

/// Moves senses marked old, rare, regional or literary after the others,
/// keeping the order within each group. Returns true when the first sense
/// changed.
pub fn everyday_senses_first(senses: &mut [Sense]) -> bool {
    let later = |s: &Sense| {
        s.tags
            .iter()
            .flatten()
            .any(|t| LATER_TAGS.contains(&t.as_str()))
    };
    let first_was_later = senses.first().is_some_and(later);
    senses.sort_by_key(later);
    first_was_later && senses.first().is_some_and(|s| !later(s))
}
const MAX_SENSES: usize = 8;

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
    sounds: Vec<Sound>,
    #[serde(default)]
    head_templates: Vec<HeadTemplate>,
}

#[derive(Deserialize)]
struct WordSense {
    glosses: Option<Vec<String>>,
    /// The gloss with its notes ("(intransitive) to wait (for) [with auf (+ accusative)]"), for
    /// the cases and prepositions a sense governs (LANG-24).
    raw_glosses: Option<Vec<String>>,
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

use crate::audio::{self, Sound};

#[derive(Deserialize)]
struct HeadTemplate {
    args: Option<HashMap<String, serde_json::Value>>,
}

fn is_german_lower(c: char) -> bool {
    c.is_ascii_lowercase() || "äöüß".contains(c)
}

/// The separable prefix in a verb's headword template: "an.rufen" → "an".
fn separable_prefix(template: &str) -> Option<&str> {
    let (prefix, rest) = template.split_once('.')?;
    (!prefix.is_empty()
        && prefix.chars().all(is_german_lower)
        && rest.chars().next().is_some_and(is_german_lower))
    .then_some(prefix)
}

/// A verb's principal parts and how it conjugates (LANG-25), from the forms
/// in its Wiktionary headword line:
///
/// - `present3`: third person singular present ("geht", "fährt", "ruft an");
/// - `past`: the past tense ("ging", "rief an"), with a separated prefix;
/// - `participle`: the past participle ("gegangen");
/// - `auxiliary`: "haben", "sein", or both (`["haben", "sein"]`, as for
///   *fahren*), in Wiktionary's order;
/// - `conjugation`: "strong", "weak", "mixed" (Wiktionary's "irregular
///   weak": *bringen, brachte*), "irregular" (*sein*, *werden*), or both
///   "strong" and "weak" when the verb has both sets of forms.
fn verb_facts(forms: &[Form], info: &mut Info) {
    let tagged = |wanted: &[&str]| {
        forms.iter().find(|f| {
            f.tags.len() == wanted.len() && wanted.iter().all(|w| f.tags.iter().any(|t| t == w))
        })
    };
    let usable = |f: &Form| !f.form.is_empty() && f.form != "-" && f.form != "—";
    for (key, wanted) in [
        ("present3", &["present", "singular", "third-person"][..]),
        ("past", &["past"][..]),
        ("participle", &["participle", "past"][..]),
    ] {
        if let Some(f) = tagged(wanted).filter(|f| usable(f)) {
            info.set_default(key, &f.form);
        }
    }
    let mut auxiliaries: Vec<String> = Vec::new();
    for f in forms
        .iter()
        .filter(|f| f.tags.len() == 1 && f.tags[0] == "auxiliary")
    {
        if matches!(f.form.as_str(), "haben" | "sein") && !auxiliaries.contains(&f.form) {
            auxiliaries.push(f.form.clone());
        }
    }
    if info.get("auxiliary").is_none() {
        match auxiliaries.len() {
            0 => {}
            1 => info.set_default("auxiliary", &auxiliaries[0]),
            _ => info
                .0
                .push(("auxiliary".into(), InfoValue::Many(auxiliaries))),
        }
    }
    let mut kinds: Vec<&str> = Vec::new();
    for f in forms
        .iter()
        .filter(|f| f.tags.iter().any(|t| t == "table-tags"))
    {
        let words: Vec<&str> = f.form.split_whitespace().collect();
        let kind = if words.contains(&"irregular") {
            if words.contains(&"weak") && !words.contains(&"strong") {
                "mixed"
            } else {
                "irregular"
            }
        } else {
            for w in words.iter().filter(|w| matches!(**w, "strong" | "weak")) {
                if !kinds.contains(w) {
                    kinds.push(w);
                }
            }
            continue;
        };
        if !kinds.contains(&kind) {
            kinds.push(kind);
        }
    }
    if info.get("conjugation").is_none() {
        match kinds.len() {
            0 => {}
            1 => info.set_default("conjugation", kinds[0]),
            _ => info.0.push((
                "conjugation".into(),
                InfoValue::Many(kinds.iter().map(|k| k.to_string()).collect()),
            )),
        }
    }
}

/// Prepositions that always take the same case.
const FIXED_CASE: &[(&str, &str)] = &[
    ("aus", "dat"),
    ("bei", "dat"),
    ("mit", "dat"),
    ("nach", "dat"),
    ("seit", "dat"),
    ("von", "dat"),
    ("zu", "dat"),
    ("gegenüber", "dat"),
    ("für", "acc"),
    ("um", "acc"),
    ("durch", "acc"),
    ("gegen", "acc"),
    ("ohne", "acc"),
    ("wegen", "gen"),
    ("statt", "gen"),
    ("trotz", "gen"),
];
/// Prepositions that take the accusative or the dative.
const TWO_WAY: &[&str] = &["an", "auf", "in", "über", "unter", "vor", "hinter", "neben", "zwischen"];

/// The tag a sense carries for each case or preposition it governs (LANG-24).
pub const GOVERNS_TAG: &str = "gov:";

fn case_code(word: &str) -> Option<&'static str> {
    match word.trim_matches(|c: char| !c.is_alphabetic()) {
        "accusative" => Some("acc"),
        "dative" => Some("dat"),
        "genitive" => Some("gen"),
        _ => None,
    }
}

/// What a sense governs, from Wiktionary's notes in its raw gloss
/// ("[with dative ‘someone’ and bei (+ dative) ‘with’]") and its tags
/// (reflexive, dative reflexive): `refl` or `refl-dat` for "sich", `acc`,
/// `dat` or `gen` for an object's case, `auf+acc` for a preposition and its
/// case, and the bare preposition (`auf`) when the note gives no case for
/// one that takes either. Items marked rare are left out.
pub fn governed(raw_gloss: &str, tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |item: String| {
        if !out.contains(&item) {
            out.push(item);
        }
    };
    if tags.iter().any(|t| t == "reflexive") {
        add(if tags.iter().any(|t| t == "dative") { "refl-dat" } else { "refl" }.into());
    }
    let mut rest = raw_gloss;
    while let Some(open) = rest.find('[') {
        let Some(close) = rest[open..].find(']').map(|c| open + c) else {
            break;
        };
        let note = &rest[open + 1..close];
        rest = &rest[close + 1..];
        if !note.contains("with ") {
            continue;
        }
        // What is in quotes is English: "‘to be interested in’".
        let mut plain = String::new();
        let mut quoted = false;
        for c in note.chars() {
            match c {
                '‘' => quoted = true,
                '’' => {
                    quoted = false;
                    plain.push(' ');
                }
                _ if !quoted => plain.push(c),
                _ => {}
            }
        }
        let plain = plain.replace("(+", " (+ ").replace("  ", " ");
        let words: Vec<&str> = plain.split_whitespace().collect();
        let mut i = 0;
        while i < words.len() {
            let w = words[i].trim_matches(|c: char| c == ',' || c == ';');
            let rare = i > 0 && (words[i - 1].contains("rare") || words[i - 1] == "rarely");
            // "auf (+ accusative)"
            if words.get(i + 1) == Some(&"(+")
                && let Some(case) = words.get(i + 2).and_then(|c| case_code(c))
            {
                if !rare && w.chars().all(char::is_lowercase) {
                    add(format!("{w}+{case}"));
                }
                i += 3;
                continue;
            }
            if let Some(case) = case_code(w) {
                if !rare {
                    add(case.into());
                }
                i += 1;
                continue;
            }
            // "with zu", "or von": a preposition named without its case.
            let after_link = i > 0 && matches!(words[i - 1], "with" | "or" | "and");
            let ends = words
                .get(i + 1)
                .is_none_or(|n| matches!(*n, "or" | "and" | "along") || words[i].ends_with(',') || words[i].ends_with(';'));
            if after_link && ends && !rare {
                if let Some((_, case)) = FIXED_CASE.iter().find(|(p, _)| *p == w) {
                    add(format!("{w}+{case}"));
                } else if TWO_WAY.contains(&w) {
                    add(w.to_owned());
                }
            }
            i += 1;
        }
    }
    out
}

fn add_key(entry: &mut Entry, key: &str) {
    if !entry.keys.iter().any(|k| k == key) {
        entry.keys.push(key.to_owned());
    }
}

pub fn entries(paths: &Paths) -> Result<Vec<Entry>> {
    let path = fetch(paths, "kaikki-de.jsonl.gz", ENGLISH_WIKTIONARY)?;
    let mut entries: Vec<Entry> = Vec::new();
    // Entries are one per (word, part of speech); `by_id` finds them again.
    let mut by_id: HashMap<(String, &'static str), usize> = HashMap::new();
    let mut form_of: Vec<(String, String, &'static str)> = Vec::new();

    for line in BufReader::new(gunzip(&path)?).lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let w: Word = serde_json::from_str(&line)
            .map_err(|e| format!("kaikki: {e} in {}", &line[..line.len().min(120)]))?;
        let Some(pos) = pos_name(&w.pos) else {
            continue;
        };
        if has_space(&w.word) && pos != "phrase" {
            continue;
        }

        let mut senses = Vec::new();
        for s in &w.senses {
            let target = match s
                .form_of
                .as_ref()
                .and_then(|f| f.first())
                .and_then(|t| t.word.as_deref())
            {
                Some(word) => Some(word),
                None => s
                    .alt_of
                    .as_ref()
                    .and_then(|a| a.first())
                    .and_then(|t| t.word.as_deref()),
            };
            // Contractions ("im" = "in dem") are described as alternative
            // forms but are words to explain.
            if let Some(target) = target.filter(|t| !t.is_empty())
                && w.pos != "contraction"
            {
                if s.form_of.is_some() {
                    form_of.push((w.word.clone(), target.to_owned(), pos));
                }
                continue;
            }
            let Some(gloss) = s
                .glosses
                .as_ref()
                .and_then(|g| g.last())
                .filter(|g| !g.is_empty())
            else {
                continue;
            };
            let tags: Vec<String> = s
                .tags
                .iter()
                .flatten()
                .filter(|t| KEEP_TAGS.contains(&t.as_str()))
                .cloned()
                .collect();
            let mut tags = tags;
            // LANG-24: the cases and prepositions verbs and adjectives govern, as `gov:` tags.
            if matches!(pos, "verb" | "adj") {
                let raw = s.raw_glosses.as_ref().and_then(|g| g.first()).map_or("", String::as_str);
                let all_tags = s.tags.as_deref().unwrap_or(&[]);
                tags.extend(governed(raw, all_tags).into_iter().map(|g| format!("{GOVERNS_TAG}{g}")));
            }
            senses.push(Sense {
                glosses: vec![gloss.clone()],
                tags: (!tags.is_empty()).then_some(tags),
            });
        }
        if senses.is_empty() {
            continue;
        }

        let index = *by_id.entry((w.word.clone(), pos)).or_insert_with(|| {
            entries.push(Entry {
                headword: w.word.clone(),
                pos: vec![pos.to_owned()],
                keys: vec![w.word.clone()],
                ..Default::default()
            });
            entries.len() - 1
        });
        let e = &mut entries[index];
        let room = MAX_SENSES - e.senses.len();
        e.senses.extend(senses.into_iter().take(room));
        if e.reading.is_none() {
            e.reading = w
                .sounds
                .iter()
                .filter_map(|s| s.ipa.as_deref())
                .find(|ipa| !ipa.is_empty())
                .map(str::to_owned);
        }

        // Recordings Wiktionary uses, as Commons file names (DICT-09).
        audio::add_files(e, &audio::german_files(&w.sounds));
        let mut info = e.info.take().unwrap_or_default();
        if pos == "verb" {
            verb_facts(&w.forms, &mut info);
        }
        if !CLOSED_CLASS.contains(&pos) {
            let mut seen: HashSet<&str> = e.keys.iter().map(String::as_str).collect();
            let mut added = Vec::new();
            for f in &w.forms {
                let only = |tag: &str| f.tags.len() == 1 && f.tags[0] == tag;
                if f.tags.iter().any(|t| NOT_A_FORM.contains(&t.as_str()))
                    || has_space(&f.form)
                    || f.form == "-"
                {
                    continue;
                }
                if seen.insert(&f.form) {
                    added.push(f.form.clone());
                }
                if pos == "noun" && only("plural") {
                    info.set_default("plural", &f.form);
                }
                if pos == "noun" && only("genitive") {
                    info.set_default("genitive", &f.form);
                }
            }
            drop(seen);
            e.keys.extend(added);
        }
        let template = w
            .head_templates
            .first()
            .and_then(|h| h.args.as_ref())
            .and_then(|a| a.get("1"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if pos == "noun" {
            let from_template = template
                .chars()
                .next()
                .filter(|c| "mfn".contains(*c))
                .map(String::from);
            let from_tags = || {
                let tag = w
                    .senses
                    .first()?
                    .tags
                    .as_ref()?
                    .iter()
                    .find(|t| matches!(t.as_str(), "masculine" | "feminine" | "neuter"))?;
                Some(tag[..1].to_owned())
            };
            if let Some(gender) = from_template.or_else(from_tags) {
                info.set_default("gender", &gender);
            }
            // "f.sg", "n,(s).sg": the noun has no plural.
            if template.split(['<', ',']).any(|part| part.ends_with(".sg"))
                && info.get("plural").is_none()
            {
                info.set_default("singularOnly", "true");
            }
        }
        if pos == "verb"
            && let Some(prefix) = separable_prefix(template)
        {
            info.set_default("prefix", prefix);
        }
        if !info.is_empty() {
            e.info = Some(info);
        }
    }

    let mut reordered = 0;
    for e in &mut entries {
        reordered += usize::from(everyday_senses_first(&mut e.senses));
    }
    println!("  {reordered} entries now start with an everyday sense");

    // Inflected forms that have their own Wiktionary page point back at
    // their lemma.
    for (form, lemma, pos) in form_of {
        if has_space(&form) {
            continue;
        }
        if let Some(index) = by_id.get(&(lemma, pos)) {
            add_key(&mut entries[*index], &form);
        }
    }
    Ok(entries)
}

const ENGLISH_WIKTIONARY: &str =
    "https://kaikki.org/dictionary/German/kaikki.org-dictionary-German.jsonl.gz";
const GERMAN_WIKTIONARY: &str =
    "https://kaikki.org/dewiktionary/Deutsch/kaikki.org-dictionary-Deutsch.jsonl.gz";

/// Languages the German Wiktionary's translation tables cover well enough
/// (at least about 11,000 words each) to offer as gloss languages.
pub const TRANSLATION_LANGS: [&str; 13] = [
    "fr", "es", "it", "ru", "pl", "pt", "nl", "sv", "cs", "uk", "tr", "hu", "sl",
];

pub fn build(paths: &Paths) -> Result<Built> {
    let mut entries = entries(paths)?;
    frequency::rank_german(&mut entries, &frequency::ranks(paths, "de")?);
    let english = paths.raw.join("kaikki-de.jsonl.gz");
    let german = fetch(paths, "kaikki-dewiktionary-de.jsonl.gz", GERMAN_WIKTIONARY)?;
    let german_source = licenses::german_wiktionary(file_date(&german));
    println!(
        "  {} entries with a Wiktionary recording",
        audio::coverage(&entries)
    );
    let (nouns, before) = noun_coverage(&entries);
    let (glosses, filled) = german_wiktionary(&german, &mut entries, german_source.clone())?;
    let (_, after) = noun_coverage(&entries);
    let percent = |v: [f64; 3]| v.map(|x| format!("{:.1}%", x * 100.0)).join(" / ");
    println!(
        "  {nouns} nouns with gender / plural or singular-only / genitive: {} from the English Wiktionary, {} with the German one",
        percent(before),
        percent(after)
    );
    let mut sources = vec![licenses::english_wiktionary(file_date(&english))];
    if filled > 0 {
        sources.push(german_source);
    }
    sources.push(frequency::source());
    let manifest = PackManifest {
        lang: "de".into(),
        version: today(),
        gloss_lang: "en".into(),
        sources,
        ..Default::default()
    };
    Ok(Built {
        manifest,
        entries,
        glosses,
    })
}

#[derive(Deserialize)]
struct DeWord {
    #[serde(default)]
    word: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    senses: Vec<DeSense>,
    #[serde(default)]
    forms: Vec<DeForm>,
    #[serde(default)]
    translations: Vec<Translation>,
}

#[derive(Deserialize)]
struct DeSense {
    #[serde(default)]
    glosses: Vec<String>,
    form_of: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct DeForm {
    #[serde(default)]
    form: String,
    #[serde(default)]
    tags: Vec<String>,
    article: Option<String>,
}

#[derive(Deserialize)]
struct Translation {
    #[serde(default)]
    lang_code: String,
    #[serde(default)]
    word: String,
    sense_index: Option<String>,
}

/// The first number in a sense reference such as "1", "2, 3" or "1–4".
fn first_index(sense_index: Option<&str>) -> u32 {
    sense_index
        .and_then(|s| {
            let digits: String = s
                .trim_start_matches(|c: char| !c.is_ascii_digit())
                .chars()
                .take_while(char::is_ascii_digit)
                .collect();
            digits.parse().ok()
        })
        .unwrap_or(0)
}

/// A noun's gender, plural and genitive from a German Wiktionary entry.
fn noun_facts(w: &DeWord) -> [(&'static str, Option<String>); 4] {
    let form = |a: &str, b: &str| {
        w.forms.iter().find(|f| {
            f.tags.len() == 2 && f.tags.iter().any(|t| t == a) && f.tags.iter().any(|t| t == b)
        })
    };
    let gender = w
        .tags
        .iter()
        .find_map(|t| match t.as_str() {
            "masculine" => Some("m"),
            "feminine" => Some("f"),
            "neuter" => Some("n"),
            _ => None,
        })
        .or_else(
            || match form("nominative", "singular")?.article.as_deref()? {
                "der" => Some("m"),
                "die" => Some("f"),
                "das" => Some("n"),
                _ => None,
            },
        )
        .map(str::to_owned);
    let usable = |f: Option<&DeForm>| {
        f.map(|f| f.form.clone())
            .filter(|f| !f.is_empty() && f != "—" && f != "-" && !has_space(f))
    };
    let plural = form("nominative", "plural");
    let singular_only = plural.is_some_and(|f| matches!(f.form.as_str(), "—" | "-" | "–"));
    [
        ("gender", gender),
        ("plural", usable(plural)),
        ("genitive", usable(form("genitive", "singular"))),
        ("singularOnly", singular_only.then(|| "true".to_owned())),
    ]
}

/// Reads the German Wiktionary: German definitions (monolingual glosses) and
/// translations become gloss files lined up with `entries`, and nouns missing
/// gender, plural or genitive get them filled in. Returns the gloss files and
/// how many entries gained a noun fact.
fn german_wiktionary(
    path: &std::path::Path,
    entries: &mut [Entry],
    source: mitaii_core::dict::Source,
) -> Result<(Vec<Glosses>, usize)> {
    let mut position: HashMap<(String, String), usize> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        position
            .entry((e.headword.clone(), e.first_pos().to_owned()))
            .or_insert(i);
    }
    let mut definitions = Glosses::new("de", vec![source.clone()], entries.len());
    let mut translations: Vec<Glosses> = TRANSLATION_LANGS
        .iter()
        .map(|l| Glosses::new(l, vec![source.clone()], entries.len()))
        .collect();
    let mut filled = 0;

    for line in BufReader::new(gunzip(path)?).lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let w: DeWord = serde_json::from_str(&line)
            .map_err(|e| format!("German Wiktionary: {e} in {}", &line[..line.len().min(120)]))?;
        let Some(pos) = pos_name(&w.pos) else {
            continue;
        };
        let Some(&i) = position.get(&(w.word.clone(), pos.to_owned())) else {
            continue;
        };
        for s in w.senses.iter().filter(|s| s.form_of.is_none()) {
            if let Some(gloss) = s.glosses.last() {
                push_sense(&mut definitions.senses[i], vec![gloss.clone()]);
            }
        }
        for (lang, g) in TRANSLATION_LANGS.iter().zip(&mut translations) {
            let mut by_sense: BTreeMap<u32, Vec<String>> = BTreeMap::new();
            for t in w
                .translations
                .iter()
                .filter(|t| t.lang_code == *lang && !t.word.is_empty())
            {
                let words = by_sense
                    .entry(first_index(t.sense_index.as_deref()))
                    .or_default();
                if words.len() < MAX_WORDS && !words.contains(&t.word) {
                    words.push(t.word.clone());
                }
            }
            for words in by_sense.into_values() {
                push_sense(&mut g.senses[i], words);
            }
        }
        if pos == "noun" {
            let e = &mut entries[i];
            let mut info = e.info.take().unwrap_or_default();
            let mut gained = false;
            for (key, value) in noun_facts(&w) {
                let known_plural = key == "singularOnly" && info.get("plural").is_some();
                if let Some(value) = value
                    && info.get(key).is_none()
                    && !known_plural
                {
                    info.set_default(key, &value);
                    gained = true;
                }
            }
            filled += usize::from(gained);
            e.info = (!info.is_empty()).then_some(info);
        }
    }
    let mut out = vec![definitions];
    out.extend(translations);
    Ok((out, filled))
}

/// Share of nouns with each of gender, plural (or a mark that there is none)
/// and genitive, for the build log and the docs.
pub fn noun_coverage(entries: &[Entry]) -> (usize, [f64; 3]) {
    let nouns: Vec<&Entry> = entries.iter().filter(|e| e.first_pos() == "noun").collect();
    let share = |keys: &[&str]| {
        nouns
            .iter()
            .filter(|e| {
                e.info
                    .as_ref()
                    .is_some_and(|i| keys.iter().any(|k| i.get(k).is_some()))
            })
            .count() as f64
            / nouns.len().max(1) as f64
    };
    (
        nouns.len(),
        [
            share(&["gender"]),
            share(&["plural", "singularOnly"]),
            share(&["genitive"]),
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_separable_prefix_from_a_headword_template() {
        assert_eq!(separable_prefix("an.rufen<acc>"), Some("an"));
        assert_eq!(separable_prefix("zurück.geben"), Some("zurück"));
        assert_eq!(separable_prefix("rufen"), None);
        assert_eq!(separable_prefix("An.rufen"), None);
        assert_eq!(separable_prefix(".rufen"), None);
        assert_eq!(separable_prefix("an."), None);
    }

    fn forms(json: &str) -> Vec<Form> {
        serde_json::from_str(json).unwrap()
    }

    fn fact(info: &Info, key: &str) -> Option<InfoValue> {
        info.get(key).cloned()
    }

    #[test]
    fn verbs_keep_their_principal_parts_and_auxiliaries() {
        // Shortened from the kaikki.org extract of 2026-12 (gehen, fahren, anrufen, bringen).
        let mut gehen = Info::default();
        verb_facts(
            &forms(
                r#"[{"form":"geht","tags":["present","singular","third-person"]},{"form":"ging","tags":["past"]},{"form":"gegangen","tags":["participle","past"]},{"form":"sein","tags":["auxiliary"]},{"form":"strong","tags":["table-tags"]},{"form":"7 strong","tags":["class"]},{"form":"sein","tags":["auxiliary"]},{"form":"gehend","tags":["participle","present"]}]"#,
            ),
            &mut gehen,
        );
        let one = |v: &str| Some(InfoValue::One(v.into()));
        assert_eq!(fact(&gehen, "present3"), one("geht"));
        assert_eq!(fact(&gehen, "past"), one("ging"));
        assert_eq!(fact(&gehen, "participle"), one("gegangen"));
        assert_eq!(fact(&gehen, "auxiliary"), one("sein"));
        assert_eq!(fact(&gehen, "conjugation"), one("strong"));

        let mut fahren = Info::default();
        verb_facts(
            &forms(
                r#"[{"form":"fährt","tags":["present","singular","third-person"]},{"form":"fuhr","tags":["past"]},{"form":"gefahren","tags":["participle","past"]},{"form":"führe","tags":["past","subjunctive"]},{"form":"haben","tags":["auxiliary"]},{"form":"sein","tags":["auxiliary"]},{"form":"strong","tags":["table-tags"]},{"form":"haben or sein","tags":["auxiliary"]}]"#,
            ),
            &mut fahren,
        );
        assert_eq!(
            fact(&fahren, "auxiliary"),
            Some(InfoValue::Many(vec!["haben".into(), "sein".into()]))
        );
        assert_eq!(fact(&fahren, "past"), one("fuhr"));

        let mut anrufen = Info::default();
        verb_facts(
            &forms(
                r#"[{"form":"ruft an","tags":["present","singular","third-person"]},{"form":"rief an","tags":["past"]},{"form":"angerufen","tags":["participle","past"]},{"form":"haben","tags":["auxiliary"]},{"form":"strong","tags":["table-tags"]}]"#,
            ),
            &mut anrufen,
        );
        assert_eq!(fact(&anrufen, "past"), one("rief an"));
        assert_eq!(fact(&anrufen, "present3"), one("ruft an"));

        let mut bringen = Info::default();
        verb_facts(
            &forms(
                r#"[{"form":"brachte","tags":["past"]},{"form":"irregular weak","tags":["table-tags"]}]"#,
            ),
            &mut bringen,
        );
        assert_eq!(fact(&bringen, "conjugation"), one("mixed"));

        let mut both = Info::default();
        verb_facts(
            &forms(r#"[{"form":"strong weak","tags":["table-tags"]}]"#),
            &mut both,
        );
        assert_eq!(
            fact(&both, "conjugation"),
            Some(InfoValue::Many(vec!["strong".into(), "weak".into()]))
        );
    }

    #[test]
    fn reads_the_cases_and_prepositions_a_sense_governs() {
        let tags = |t: &[&str]| t.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(governed("(intransitive) to wait (for) [with auf (+ accusative)]", &tags(&["intransitive"])), ["auf+acc"]);
        assert_eq!(governed("to help (someone); to assist; to aid [with dative ‘someone’ and bei (+ dative) ‘with’]", &[]), ["dat", "bei+dat"]);
        assert_eq!(governed("to belong to, be a part of [with zu ‘something’]", &[]), ["zu+dat"]);
        assert_eq!(governed("(reflexive) to look forward to [with auf (+ accusative)]", &tags(&["reflexive"])), ["refl", "auf+acc"]);
        assert_eq!(governed("(transitive, dative reflexive) to imagine", &tags(&["dative", "reflexive", "transitive"])), ["refl-dat"]);
        assert_eq!(
            governed("(intransitive or rarely transitive) to think [with an (+ accusative) ‘about something’ or (rare) accusative ‘something, e.g. a thought’]", &[]),
            ["an+acc"]
        );
        assert_eq!(governed("(reflexive, poetical) to take delight in [with genitive]", &tags(&["reflexive"])), ["refl", "gen"]);
        assert_eq!(governed("proud [with auf (+ accusative) ‘of someone/something’]", &[]), ["auf+acc"]);
        assert_eq!(governed("ought to be [with past participle]", &[]), Vec::<String>::new());
        assert_eq!(governed("to depend [with von (+ dative) ‘on something’]", &[]), ["von+dat"]);
        assert_eq!(
            governed("(transitive) to ask, to invite [with accusative ‘someone’, along with auf (+ accusative) ‘to something’ or zu ‘to something’]", &[]),
            ["acc", "auf+acc", "zu+dat"]
        );
    }

    #[test]
    fn old_rare_and_regional_senses_come_after_everyday_ones() {
        let sense = |g: &str, tags: &[&str]| Sense {
            glosses: vec![g.into()],
            tags: (!tags.is_empty()).then(|| tags.iter().map(|t| t.to_string()).collect()),
        };
        let mut senses = vec![
            sense("east", &["archaic"]),
            sense("morning", &[]),
            sense("tomorrow", &["colloquial"]),
            sense("dawn", &["poetic"]),
        ];
        assert!(everyday_senses_first(&mut senses));
        let order: Vec<&str> = senses.iter().map(|s| s.glosses[0].as_str()).collect();
        assert_eq!(order, ["morning", "tomorrow", "east", "dawn"]);
        assert!(!everyday_senses_first(&mut senses));
    }

    #[test]
    fn reads_sense_numbers() {
        assert_eq!(first_index(Some("1")), 1);
        assert_eq!(first_index(Some("2, 3")), 2);
        assert_eq!(first_index(Some("[1–4]")), 1);
        assert_eq!(first_index(Some("a")), 0);
        assert_eq!(first_index(None), 0);
    }

    #[test]
    fn german_wiktionary_fills_glosses_translations_and_noun_facts() {
        let lines = [
            r#"{"word":"Haus","pos":"noun","tags":["neuter"],"senses":[{"glosses":["Gebäude"]},{"glosses":["Familie"]}],"forms":[{"form":"Haus","tags":["nominative","singular"],"article":"das"},{"form":"Häuser","tags":["nominative","plural"],"article":"die"},{"form":"Hauses","tags":["genitive","singular"],"article":"des"}],"translations":[{"lang_code":"fr","word":"maison","sense_index":"1"},{"lang_code":"fr","word":"famille","sense_index":"2"},{"lang_code":"fr","word":"logis","sense_index":"1"},{"lang_code":"xx","word":"?","sense_index":"1"}]}"#,
            r#"{"word":"Haus","pos":"verb","senses":[{"glosses":["?"]}]}"#,
            r#"{"word":"Hauses","pos":"noun","tags":["form-of"],"senses":[{"glosses":["Genitiv von Haus"],"form_of":[{"word":"Haus"}]}]}"#,
            r#"{"word":"Tür","pos":"noun","senses":[{"glosses":["Öffnung"]}],"forms":[{"form":"Tür","tags":["nominative","singular"],"article":"die"},{"form":"Türen","tags":["nominative","plural"]}]}"#,
            r#"{"word":"Fenster","pos":"noun","senses":[{"glosses":["?"]}],"forms":[{"form":"—","tags":["nominative","plural"]}]}"#,
        ];
        let dir = std::env::temp_dir().join(format!("mitaii-dewikt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("de.jsonl.gz");
        {
            use std::io::Write;
            let mut gz = flate2::write::GzEncoder::new(
                std::fs::File::create(&path).unwrap(),
                flate2::Compression::fast(),
            );
            gz.write_all(lines.join("\n").as_bytes()).unwrap();
        }
        let noun = |w: &str, info: Option<mitaii_core::dict::Info>| Entry {
            headword: w.into(),
            pos: vec!["noun".into()],
            info,
            ..Default::default()
        };
        let mut entries = vec![
            noun(
                "Haus",
                Some(mitaii_core::dict::Info(vec![(
                    "gender".into(),
                    mitaii_core::dict::InfoValue::One("n".into()),
                )])),
            ),
            noun("Tür", None),
            noun("Fenster", None),
        ];
        let (glosses, filled) = german_wiktionary(&path, &mut entries, Default::default()).unwrap();
        std::fs::remove_dir_all(&dir).ok();
        let definitions = &glosses[0];
        assert_eq!(definitions.lang, "de");
        assert_eq!(definitions.senses[0].len(), 2);
        assert_eq!(definitions.senses[0][0].glosses, ["Gebäude"]);
        assert_eq!(definitions.count(), 3);
        let french = glosses.iter().find(|g| g.lang == "fr").unwrap();
        assert_eq!(french.senses[0][0].glosses, ["maison", "logis"]);
        assert_eq!(french.senses[0][1].glosses, ["famille"]);
        assert_eq!(french.count(), 1);
        assert_eq!(filled, 3);
        let info = |i: usize, k: &str| match entries[i].info.as_ref().and_then(|x| x.get(k)) {
            Some(mitaii_core::dict::InfoValue::One(v)) => Some(v.clone()),
            _ => None,
        };
        assert_eq!(info(0, "plural").as_deref(), Some("Häuser"));
        assert_eq!(info(0, "genitive").as_deref(), Some("Hauses"));
        assert_eq!(info(1, "gender").as_deref(), Some("f"));
        assert_eq!(info(1, "plural").as_deref(), Some("Türen"));
        assert_eq!(info(2, "gender"), None);
        assert_eq!(info(2, "singularOnly").as_deref(), Some("true"));
        let (nouns, [gender, plural, genitive]) = noun_coverage(&entries);
        assert_eq!(nouns, 3);
        assert!((gender - 2.0 / 3.0).abs() < 1e-9);
        assert!((plural - 1.0).abs() < 1e-9);
        assert!((genitive - 1.0 / 3.0).abs() < 1e-9);
    }
}
