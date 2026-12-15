//! Japanese names from JMnedict (EDRDG), through the jmdict-simplified JSON
//! edition, for recognising people's and places' names in subtitles
//! (LANG-38).
//!
//! JMnedict lists about 740,000 names, most of them rare place names and
//! readings; all of them would add tens of megabytes to the pack. The pack
//! keeps the names of people (surnames, given names) and places whose
//! written form also appears in wordfreq's Japanese list (subtitles, the web,
//! Wikipedia and social media), which is the part of JMnedict a subtitle is
//! likely to contain; the build prints how many that is.
//!
//! A name's entry is found under [`NAME_KEY`] followed by the written form,
//! which no text contains, so word lookups never meet it; the analyser asks
//! for names on purpose (`mitaii_core::lang::ja_words`). Each entry has
//!
//! - `pos`: `["name"]`; `headword`: its first kept written form; `reading`:
//!   its first kana reading;
//! - `senses`: one per JMnedict translation, the romanised name ("Tanaka")
//!   with the kind of name as tags ("surname", "fem", "masc", "given",
//!   "place").

use crate::frequency::Ranks;
use crate::sources::{Paths, Result, fetch, unzip_to};
use mitaii_core::dict::{Entry, Sense};
pub use mitaii_core::lang::ja_words::NAME_KEY;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::BufReader;

/// The same jmdict-simplified release as JMdict's KANJIDIC2 (see
/// `kanjidic::RELEASE`), with the checksum of its JMnedict file.
pub const RELEASE: &str = crate::kanjidic::RELEASE;
const SHA256: &str = "d13502de1310b5ff7665f9f9172129ab6a726ca13764c3193732f31acea87a35";

/// The kinds of names kept: people and places.
const KINDS: &[&str] = &["surname", "given", "fem", "masc", "place"];

/// How many entries one written form keeps (田中 has several readings).
/// People's names are taken before places', so a form that is both keeps its
/// person readings first.
const PER_FORM: usize = 2;
/// The kinds that are people.
const PEOPLE: &[&str] = &["surname", "given", "fem", "masc"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Jmnedict {
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub dict_date: String,
    pub words: Vec<Name>,
}

#[derive(Deserialize)]
pub struct Name {
    #[serde(default)]
    pub kanji: Vec<Writing>,
    #[serde(default)]
    pub kana: Vec<Writing>,
    #[serde(default)]
    pub translation: Vec<Translation>,
}

#[derive(Deserialize)]
pub struct Writing {
    pub text: String,
}

#[derive(Deserialize)]
pub struct Translation {
    #[serde(default, rename = "type")]
    pub kinds: Vec<String>,
    #[serde(default)]
    pub translation: Vec<Text>,
}

#[derive(Deserialize)]
pub struct Text {
    #[serde(default)]
    pub lang: String,
    pub text: String,
}

/// "JMnedict 2026-12-07 (jmdict-simplified 3.6.2)".
pub fn version(data: &Jmnedict) -> String {
    let edition = if data.version.is_empty() {
        RELEASE.split('+').next().unwrap_or(RELEASE)
    } else {
        &data.version
    };
    if data.dict_date.is_empty() {
        format!("JMnedict (jmdict-simplified {edition})")
    } else {
        format!("JMnedict {} (jmdict-simplified {edition})", data.dict_date)
    }
}

fn url() -> String {
    let tag = RELEASE.replace('+', "%2B");
    format!(
        "https://github.com/scriptin/jmdict-simplified/releases/download/{tag}/jmnedict-all-{tag}.json.zip"
    )
}

/// Reads JMnedict, downloading the pinned release once and checking it.
pub fn load(paths: &Paths) -> Result<Jmnedict> {
    let json = paths.raw.join(format!("jmnedict-{RELEASE}.json"));
    if !json.exists() {
        let zip = fetch(paths, &format!("jmnedict-{RELEASE}.json.zip"), &url())?;
        let got: String = Sha256::digest(std::fs::read(&zip)?)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if got != SHA256 {
            std::fs::remove_file(&zip)?;
            return Err(format!(
                "jmnedict {RELEASE}: checksum {got} does not match the pinned {SHA256}"
            )
            .into());
        }
        unzip_to(&zip, &json)?;
    }
    Ok(serde_json::from_reader(BufReader::new(
        std::fs::File::open(&json)?,
    ))?)
}

/// The names worth keeping, as pack entries (ids are set by the pack
/// writer). `ranks` is wordfreq's Japanese list.
pub fn entries(data: &Jmnedict, ranks: &Ranks) -> Vec<Entry> {
    let mut per_form: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();
    let is_person = |name: &Name| {
        name.translation
            .iter()
            .any(|t| t.kinds.iter().any(|k| PEOPLE.contains(&k.as_str())))
    };
    let people = data.words.iter().filter(|n| is_person(n));
    let places = data.words.iter().filter(|n| !is_person(n));
    for name in people.chain(places) {
        let senses: Vec<Sense> = name
            .translation
            .iter()
            .filter_map(|t| {
                let kinds: Vec<String> = t
                    .kinds
                    .iter()
                    .filter(|k| KINDS.contains(&k.as_str()))
                    .cloned()
                    .collect();
                let glosses: Vec<String> = t
                    .translation
                    .iter()
                    .filter(|x| x.lang.is_empty() || x.lang == "eng")
                    .map(|x| x.text.clone())
                    .collect();
                (!kinds.is_empty() && !glosses.is_empty()).then_some(Sense {
                    glosses,
                    tags: Some(kinds),
                })
            })
            .collect();
        if senses.is_empty() {
            continue;
        }
        let forms: Vec<&str> = name
            .kanji
            .iter()
            .chain(&name.kana)
            .map(|w| w.text.as_str())
            .filter(|f| ranks.contains_key(*f))
            .filter(|f| per_form.get(*f).is_none_or(|n| *n < PER_FORM))
            .collect();
        let Some(headword) = forms.first() else {
            continue;
        };
        for f in &forms {
            *per_form.entry(f.to_string()).or_default() += 1;
        }
        let reading = name.kana.first().map(|k| k.text.clone());
        out.push(Entry {
            headword: headword.to_string(),
            reading: reading.filter(|r| r != headword),
            forms: (forms.len() > 1).then(|| forms[1..].iter().map(|f| f.to_string()).collect()),
            pos: vec!["name".into()],
            senses,
            keys: forms.iter().map(|f| format!("{NAME_KEY}{f}")).collect(),
            freq: forms.iter().filter_map(|f| ranks.get(*f).copied()).min(),
            ..Default::default()
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_people_and_places_that_appear_in_everyday_text() {
        // Shortened from jmnedict-all 3.6.2.
        let data: Jmnedict = serde_json::from_str(r#"{"version":"3.6.2","dictDate":"2026-12-07","words":[
            {"kanji":[{"text":"田中"}],"kana":[{"text":"たなか"}],"translation":[{"type":["surname"],"translation":[{"lang":"eng","text":"Tanaka"}]}]},
            {"kanji":[{"text":"田中"}],"kana":[{"text":"たなか"}],"translation":[{"type":["place"],"translation":[{"lang":"eng","text":"Tanaka"}]}]},
            {"kanji":[{"text":"中田"}],"kana":[{"text":"なかた"}],"translation":[{"type":["place"],"translation":[{"lang":"eng","text":"Nakata (place)"}]}]},
            {"kanji":[{"text":"中田"}],"kana":[{"text":"なかだ"}],"translation":[{"type":["place"],"translation":[{"lang":"eng","text":"Nakada (place)"}]}]},
            {"kanji":[{"text":"中田"}],"kana":[{"text":"なかた"}],"translation":[{"type":["surname"],"translation":[{"lang":"eng","text":"Nakata"}]}]},
            {"kanji":[],"kana":[{"text":"ジョン"}],"translation":[{"type":["masc"],"translation":[{"lang":"eng","text":"John"}]}]},
            {"kanji":[{"text":"株式会社見本"}],"kana":[{"text":"かぶしきがいしゃみほん"}],"translation":[{"type":["company"],"translation":[{"lang":"eng","text":"Sample Ltd."}]}]},
            {"kanji":[{"text":"珍名"}],"kana":[{"text":"ちんめい"}],"translation":[{"type":["surname"],"translation":[{"lang":"eng","text":"Chinmei"}]}]}
        ]}"#).unwrap();
        let ranks: Ranks = [
            ("田中", 5_000),
            ("ジョン", 9_000),
            ("株式会社見本", 1),
            ("中田", 7_000),
        ]
        .into_iter()
        .map(|(w, r)| (w.to_string(), r))
        .collect();
        let names = entries(&data, &ranks);
        let heads: Vec<&str> = names.iter().map(|e| e.headword.as_str()).collect();
        // People first, at most two per written form; companies are not
        // kept, nor names nobody writes.
        assert_eq!(heads, ["田中", "中田", "ジョン", "田中", "中田"]);
        assert_eq!(names[1].senses[0].glosses, ["Nakata"]);
        assert_eq!(names[4].senses[0].glosses, ["Nakata (place)"]);
        assert_eq!(names[0].keys, ["\u{1}name:田中"]);
        assert_eq!(names[0].reading.as_deref(), Some("たなか"));
        assert_eq!(names[0].senses[0].glosses, ["Tanaka"]);
        assert_eq!(
            names[0].senses[0].tags.as_deref(),
            Some(&["surname".to_string()][..])
        );
        assert_eq!(names[0].pos, ["name"]);
        assert_eq!(names[0].freq, Some(5_000));
        assert_eq!(names[2].reading, None);
        assert_eq!(
            names[3].senses[0].tags.as_deref(),
            Some(&["place".to_string()][..])
        );
        assert_eq!(
            version(&data),
            "JMnedict 2026-12-07 (jmdict-simplified 3.6.2)"
        );
    }
}
