//! Japanese, from JMdict (through the jmdict-simplified JSON edition).

use crate::glosses::push_sense;
use crate::sources::{Paths, Result, fetch, fetch_text, tokenizer, unzip_to};
use crate::{Built, Glosses, frequency, licenses};
use mitaii_core::dict::{Entry, Info, InfoValue, PackManifest, Sense};
use serde::Deserialize;
use std::collections::HashMap;
use std::io::BufReader;

const MAX_SENSES: usize = 12;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Jmdict {
    version: String,
    /// The date of the JMdict release the edition was made from.
    #[serde(default)]
    dict_date: String,
    words: Vec<Word>,
}

#[derive(Deserialize)]
struct Word {
    /// JMdict's entry number, the same in every language's edition.
    id: String,
    kanji: Vec<Writing>,
    kana: Vec<Writing>,
    sense: Vec<WordSense>,
}

#[derive(Deserialize)]
struct Writing {
    text: String,
    common: bool,
    tags: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WordSense {
    part_of_speech: Vec<String>,
    misc: Vec<String>,
    field: Vec<String>,
    /// Where the meaning is said ("ksb", Kansai), W61 (LANG-14).
    #[serde(default)]
    dialect: Vec<String>,
    gloss: Vec<Gloss>,
}

#[derive(Deserialize)]
struct Gloss {
    text: String,
}

/// Maps a JMdict part-of-speech tag to the pack's coarse set.
fn pos_name(tag: &str) -> Option<&'static str> {
    Some(match tag {
        "vi" | "vt" => return None,
        "cop" => "aux",
        "pn" | "n" => "noun",
        "prt" => "particle",
        "conj" => "conj",
        "int" => "intj",
        "exp" => "phrase",
        "pref" => "prefix",
        "suf" => "suffix",
        "ctr" => "counter",
        "num" => "num",
        _ if tag.starts_with('v') => "verb",
        _ if tag.starts_with("adj") => "adj",
        _ if tag.starts_with("adv") => "adv",
        _ if tag.starts_with("aux") => "aux",
        _ if tag.starts_with("n-") => "noun",
        _ => return None,
    })
}

/// JMdict's other gloss languages: the jmdict-simplified file code and the
/// language's ISO 639-1 code.
pub const OTHER_GLOSSES: [(&str, &str); 8] = [
    ("ger", "de"),
    ("fre", "fr"),
    ("rus", "ru"),
    ("spa", "es"),
    ("dut", "nl"),
    ("hun", "hu"),
    ("swe", "sv"),
    ("slv", "sl"),
];

fn release_url(code: &str) -> Result<String> {
    let release: serde_json::Value = serde_json::from_str(&fetch_text(
        "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest",
    )?)?;
    let prefix = format!("jmdict-{code}-");
    let is_wanted = |name: &str| {
        name.strip_prefix(prefix.as_str()).is_some_and(|rest| {
            rest.starts_with(|c: char| c.is_ascii_digit()) && rest.ends_with(".json.zip")
        })
    };
    release["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|a| a["name"].as_str().is_some_and(is_wanted))
        .and_then(|a| a["browser_download_url"].as_str().map(str::to_owned))
        .ok_or_else(|| {
            format!("jmdict-{code} asset not found in the latest jmdict-simplified release").into()
        })
}

/// "JMdict 2026-12-08 (jmdict-simplified 3.6.2)".
fn jmdict_version(data: &Jmdict) -> String {
    if data.dict_date.is_empty() {
        format!("jmdict-simplified {}", data.version)
    } else {
        format!(
            "JMdict {} (jmdict-simplified {})",
            data.dict_date, data.version
        )
    }
}

/// Reads one language's edition of JMdict, downloading it if needed.
fn edition(paths: &Paths, code: &str) -> Result<Jmdict> {
    let path = paths.raw.join(format!("jmdict-{code}.json"));
    if !path.exists() {
        let name = format!("jmdict-{code}.zip");
        let zip = paths.raw.join(&name);
        let zip = if zip.exists() {
            zip
        } else {
            fetch(paths, &name, &release_url(code)?)?
        };
        unzip_to(&zip, &path)?;
    }
    Ok(serde_json::from_reader(BufReader::new(
        std::fs::File::open(&path)?,
    ))?)
}

pub fn build(paths: &Paths) -> Result<Built> {
    let data = edition(paths, "eng")?;

    let version = data.version.clone();
    let source_version = jmdict_version(&data);
    let mut entries = Vec::with_capacity(data.words.len());
    let mut position: HashMap<String, usize> = HashMap::new();
    for w in &data.words {
        // Search-only spellings find the entry but are not shown.
        let kanji: Vec<&str> = w
            .kanji
            .iter()
            .filter(|k| !k.tags.iter().any(|t| t == "sK"))
            .map(|k| k.text.as_str())
            .collect();
        let kana: Vec<&str> = w
            .kana
            .iter()
            .filter(|k| !k.tags.iter().any(|t| t == "sk"))
            .map(|k| k.text.as_str())
            .collect();
        let Some(reading) = kana
            .first()
            .copied()
            .or(w.kana.first().map(|k| k.text.as_str()))
        else {
            continue;
        };
        let usually_kana = w
            .sense
            .first()
            .is_some_and(|s| s.misc.iter().any(|m| m == "uk"));
        let headword = if usually_kana || kanji.is_empty() {
            reading
        } else {
            kanji[0]
        };
        let forms: Vec<String> = kanji
            .iter()
            .chain(&kana)
            .filter(|f| **f != headword && **f != reading)
            .map(|f| f.to_string())
            .collect();

        let mut pos: Vec<String> = Vec::new();
        let mut senses = Vec::new();
        for s in &w.sense {
            for name in s.part_of_speech.iter().filter_map(|p| pos_name(p)) {
                if !pos.iter().any(|p| p == name) {
                    pos.push(name.to_owned());
                }
            }
            if senses.len() >= MAX_SENSES {
                continue;
            }
            let tags: Vec<String> = s
                .part_of_speech
                .iter()
                .chain(&s.misc)
                .chain(&s.field)
                .chain(&s.dialect)
                // "fem" is a grammatical gender elsewhere and a kind of name here.
                .map(|t| if t == "fem" { "female-speech".to_owned() } else { t.clone() })
                .collect();
            senses.push(Sense {
                glosses: s.gloss.iter().map(|g| g.text.clone()).collect(),
                tags: (!tags.is_empty()).then_some(tags),
            });
        }

        position.insert(w.id.clone(), entries.len());
        let mut keys: Vec<String> = Vec::new();
        for writing in w.kanji.iter().chain(&w.kana) {
            if !keys.contains(&writing.text) {
                keys.push(writing.text.clone());
            }
        }
        entries.push(Entry {
            id: 0,
            headword: headword.to_owned(),
            reading: Some(reading.to_owned()),
            forms: (!forms.is_empty()).then_some(forms),
            pos,
            senses,
            keys,
            common: w
                .kanji
                .iter()
                .chain(&w.kana)
                .any(|k| k.common)
                .then_some(true),
            freq: None,
            info: usually_kana
                .then(|| Info(vec![("usuallyKana".into(), InfoValue::One("true".into()))])),
        });
    }

    drop(data);
    let ranks = frequency::ranks(paths, "ja")?;
    frequency::rank_japanese(&mut entries, &ranks);

    // W57 (LANG-34): the Tōkyō pitch accent from the English Wiktionary, as an `accent` fact.
    let accents = crate::pitch::load(paths)?;
    let with_accent = crate::pitch::apply(&mut entries, &accents);
    println!(
        "  pitch accent for {with_accent} of {} words ({:.0}%), from {} Wiktionary pages",
        entries.len(),
        with_accent as f64 * 100.0 / entries.len().max(1) as f64,
        accents.len()
    );
    let has_accent = |e: &Entry| e.info.as_ref().is_some_and(|i| i.get("accent").is_some());
    let common: Vec<&Entry> = entries.iter().filter(|e| e.freq.is_some_and(|f| f <= 5000)).collect();
    println!(
        "  pitch accent for {} of the {} entries among the 5,000 most frequent words ({:.0}%)",
        common.iter().filter(|e| has_accent(e)).count(),
        common.len(),
        common.iter().filter(|e| has_accent(e)).count() as f64 * 100.0 / common.len().max(1) as f64
    );
    drop(accents);
    let pitch_version = crate::pitch::version(paths);

    let mut glosses = Vec::new();
    for (code, lang) in OTHER_GLOSSES {
        let other = edition(paths, code)?;
        let mut g = Glosses::new(
            lang,
            vec![licenses::jmdict(
                Some(jmdict_version(&other)),
                "Japanese words: meanings in this language",
            )],
            entries.len(),
        );
        for w in &other.words {
            let Some(&i) = position.get(&w.id) else {
                continue;
            };
            for s in &w.sense {
                push_sense(
                    &mut g.senses[i],
                    s.gloss.iter().map(|g| g.text.clone()).collect(),
                );
            }
        }
        glosses.push(g);
    }

    // One entry per kanji, after the words so the gloss files stay lined up
    // with the words (DICT-04).
    let kanji = crate::kanjidic::load(paths)?;
    let kanjidic_version = crate::kanjidic::version(&kanji);
    let before = entries.len();
    entries.extend(crate::kanjidic::entries(&kanji));
    drop(kanji);
    println!("  {} kanji from KANJIDIC2", entries.len() - before);

    // Names of people and places, after the kanji (LANG-38).
    let names = crate::names::load(paths)?;
    let names_version = crate::names::version(&names);
    let before = entries.len();
    entries.extend(crate::names::entries(&names, &ranks));
    println!(
        "  {} names from JMnedict (of {})",
        entries.len() - before,
        names.words.len()
    );
    drop(names);
    drop(ranks);

    let manifest = PackManifest {
        lang: "ja".into(),
        version: version.clone(),
        gloss_lang: "en".into(),
        tokenizer: Some(tokenizer(paths, "ja", "ipadic")?),
        sources: vec![
            licenses::jmdict(
                Some(source_version),
                "Japanese words: English meanings, readings and parts of speech",
            ),
            licenses::kanjidic(Some(kanjidic_version)),
            licenses::jmnedict(Some(names_version)),
            licenses::wiktionary_pitch(pitch_version),
            licenses::ipadic(),
            frequency::source(),
        ],
        ..Default::default()
    };
    Ok(Built {
        manifest,
        entries,
        glosses,
        grammar: Default::default(),
        extra: Vec::new(), // W60
    })
}

#[cfg(test)]
mod tests {
    use super::pos_name;

    #[test]
    fn maps_jmdict_tags_to_coarse_parts_of_speech() {
        let cases = [
            ("v5r", Some("verb")),
            ("vs-i", Some("verb")),
            ("vi", None),
            ("vt", None),
            ("adj-i", Some("adj")),
            ("adv-to", Some("adv")),
            ("aux-v", Some("aux")),
            ("cop", Some("aux")),
            ("n", Some("noun")),
            ("n-suf", Some("noun")),
            ("pn", Some("noun")),
            ("num", Some("num")),
            ("prt", Some("particle")),
            ("exp", Some("phrase")),
            ("unc", None),
            ("ctr", Some("counter")),
        ];
        for (tag, expected) in cases {
            assert_eq!(pos_name(tag), expected, "{tag}");
        }
    }
}
