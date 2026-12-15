//! KANJIDIC2 (EDRDG), through the jmdict-simplified JSON edition: one entry
//! per kanji in the Japanese pack, for the word panel's kanji breakdown
//! (DICT-04).
//!
//! A kanji's entry is found under its own key, [`KEY_PREFIX`] followed by the
//! character, which no text ever contains: looking up words never meets these
//! entries, and the extension asks for them by that key. Each entry has
//!
//! - `pos`: `["kanji"]`; `headword`: the character;
//! - `senses`: one sense with the English meanings (none when KANJIDIC has no
//!   English meaning);
//! - `info`: `on` and `kun` readings (kun with KANJIDIC's `.` before the
//!   okurigana), `strokes`, `grade` (1–6 school year, 8 other Jōyō, 9–10
//!   Jinmeiyō), `jlpt` (the old 1–4 levels from before 2010), `frequency`
//!   (rank among the 2,500 most used kanji in newspapers), and `meanings-fr`,
//!   `meanings-es`, `meanings-pt` where KANJIDIC has meanings in those
//!   languages.
//!
//! Only these fields are used. SKIP codes are left out on purpose: their
//! owner shares them under a non-commercial licence.

use crate::sources::{Paths, Result, fetch, unzip_to};
use mitaii_core::dict::{Entry, Info, InfoValue, Sense};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::BufReader;

/// The jmdict-simplified release the pack is built from. Pinned, with its
/// checksum, so a build is repeatable; the EDRDG licence asks for regular
/// updates, so the monthly pack rebuild should move this to the newest
/// release (the build says when there is one).
pub const RELEASE: &str = "3.6.2+20261208010459";
const SHA256: &str = "b93c9f3919602be03f027b441c8bbd3c5bd6a07af38b4756034257c4070a3654";

/// Prefix of a kanji entry's key: U+0001 never appears in subtitles or pages.
pub const KEY_PREFIX: &str = "\u{1}kanji:";

/// Languages besides English whose KANJIDIC meanings are kept, in `info`
/// as `meanings-<lang>`.
pub const MEANING_LANGS: [&str; 3] = ["fr", "es", "pt"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kanjidic {
    #[serde(default)]
    pub version: String,
    /// The date of the KANJIDIC2 file the edition was made from.
    #[serde(default)]
    pub dict_date: String,
    pub characters: Vec<Character>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Character {
    pub literal: String,
    #[serde(default)]
    pub misc: Misc,
    #[serde(default)]
    pub reading_meaning: Option<ReadingMeaning>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Misc {
    #[serde(default)]
    pub grade: Option<u32>,
    #[serde(default)]
    pub stroke_counts: Vec<u32>,
    #[serde(default)]
    pub frequency: Option<u32>,
    #[serde(default)]
    pub jlpt_level: Option<u32>,
}

#[derive(Deserialize, Default)]
pub struct ReadingMeaning {
    #[serde(default)]
    pub groups: Vec<Group>,
}

#[derive(Deserialize, Default)]
pub struct Group {
    #[serde(default)]
    pub readings: Vec<Reading>,
    #[serde(default)]
    pub meanings: Vec<Meaning>,
}

#[derive(Deserialize)]
pub struct Reading {
    #[serde(rename = "type")]
    pub kind: String,
    pub value: String,
}

#[derive(Deserialize)]
pub struct Meaning {
    pub lang: String,
    pub value: String,
}

/// "KANJIDIC2 2026-12-07 (jmdict-simplified 3.6.2)".
pub fn version(data: &Kanjidic) -> String {
    let edition = if data.version.is_empty() {
        RELEASE.split('+').next().unwrap_or(RELEASE)
    } else {
        &data.version
    };
    if data.dict_date.is_empty() {
        format!("KANJIDIC2 (jmdict-simplified {edition})")
    } else {
        format!("KANJIDIC2 {} (jmdict-simplified {edition})", data.dict_date)
    }
}

fn url() -> String {
    let tag = RELEASE.replace('+', "%2B");
    format!(
        "https://github.com/scriptin/jmdict-simplified/releases/download/{tag}/kanjidic2-all-{tag}.json.zip"
    )
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Reads KANJIDIC2, downloading the pinned release once and checking it.
pub fn load(paths: &Paths) -> Result<Kanjidic> {
    let json = paths.raw.join(format!("kanjidic2-{RELEASE}.json"));
    if !json.exists() {
        let zip = fetch(paths, &format!("kanjidic2-{RELEASE}.json.zip"), &url())?;
        let got = sha256_hex(&std::fs::read(&zip)?);
        if got != SHA256 {
            std::fs::remove_file(&zip)?;
            return Err(format!(
                "kanjidic2 {RELEASE}: checksum {got} does not match the pinned {SHA256}"
            )
            .into());
        }
        unzip_to(&zip, &json)?;
    }
    if let Some(newer) = newest_release().filter(|tag| tag != RELEASE) {
        println!("  note: KANJIDIC2 {newer} is out; the pack uses {RELEASE} (kanjidic::RELEASE)");
    }
    Ok(serde_json::from_reader(BufReader::new(
        std::fs::File::open(&json)?,
    ))?)
}

/// The newest jmdict-simplified release, when GitHub answers.
fn newest_release() -> Option<String> {
    let text = crate::sources::fetch_text(
        "https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest",
    )
    .ok()?;
    let release: serde_json::Value = serde_json::from_str(&text).ok()?;
    release["tag_name"].as_str().map(str::to_owned)
}

fn push_unique(list: &mut Vec<String>, value: &str) {
    let value = value.trim();
    if !value.is_empty() && !list.iter().any(|v| v == value) {
        list.push(value.to_owned());
    }
}

fn many(key: &str, values: Vec<String>) -> Option<(String, InfoValue)> {
    (!values.is_empty()).then(|| (key.to_owned(), InfoValue::Many(values)))
}

fn one(key: &str, value: Option<u32>) -> Option<(String, InfoValue)> {
    value.map(|v| (key.to_owned(), InfoValue::One(v.to_string())))
}

/// The pack entry of one kanji; None when KANJIDIC gives it neither a
/// reading nor a meaning.
pub fn entry(c: &Character) -> Option<Entry> {
    let (mut on, mut kun, mut english) = (Vec::new(), Vec::new(), Vec::new());
    let mut other: Vec<Vec<String>> = vec![Vec::new(); MEANING_LANGS.len()];
    for group in c.reading_meaning.iter().flat_map(|rm| &rm.groups) {
        for r in &group.readings {
            match r.kind.as_str() {
                "ja_on" => push_unique(&mut on, &r.value),
                "ja_kun" => push_unique(&mut kun, &r.value),
                _ => {}
            }
        }
        for m in &group.meanings {
            if m.lang == "en" {
                push_unique(&mut english, &m.value);
            } else if let Some(i) = MEANING_LANGS.iter().position(|l| *l == m.lang) {
                push_unique(&mut other[i], &m.value);
            }
        }
    }
    if on.is_empty() && kun.is_empty() && english.is_empty() && other.iter().all(Vec::is_empty) {
        return None;
    }
    let mut info: Vec<(String, InfoValue)> = [
        many("on", on),
        many("kun", kun),
        one("strokes", c.misc.stroke_counts.first().copied()),
        one("grade", c.misc.grade),
        one("jlpt", c.misc.jlpt_level),
        one("frequency", c.misc.frequency),
    ]
    .into_iter()
    .flatten()
    .collect();
    for (lang, meanings) in MEANING_LANGS.iter().zip(other) {
        info.extend(many(&format!("meanings-{lang}"), meanings));
    }
    Some(Entry {
        id: 0,
        headword: c.literal.clone(),
        pos: vec!["kanji".into()],
        senses: if english.is_empty() {
            Vec::new()
        } else {
            vec![Sense {
                glosses: english,
                tags: None,
            }]
        },
        keys: vec![format!("{KEY_PREFIX}{}", c.literal)],
        info: Some(Info(info)),
        ..Default::default()
    })
}

/// Every kanji's entry, in KANJIDIC's order.
pub fn entries(data: &Kanjidic) -> Vec<Entry> {
    data.characters.iter().filter_map(entry).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 語 as the jmdict-simplified edition has it (shortened: other
    /// readings, references and query codes are ignored).
    const SAMPLE: &str = r#"{"version":"3.6.2","languages":1,"dictDate":"2026-12-07","characters":[
      {"literal":"語","codepoints":[],"radicals":[],
       "misc":{"grade":2,"strokeCounts":[14],"variants":[],"frequency":301,"radicalNames":[],"jlptLevel":4},
       "dictionaryReferences":[],"queryCodes":[{"type":"skip","skipMisclassification":null,"value":"1-7-7"}],
       "readingMeaning":{"groups":[{"readings":[
          {"type":"pinyin","onType":null,"status":null,"value":"yu3"},
          {"type":"ja_on","onType":null,"status":null,"value":"ゴ"},
          {"type":"ja_kun","onType":null,"status":null,"value":"かた.る"},
          {"type":"ja_kun","onType":null,"status":null,"value":"かた.らう"}],
        "meanings":[{"lang":"en","value":"word"},{"lang":"en","value":"speech"},{"lang":"en","value":"language"},
          {"lang":"fr","value":"langage"},{"lang":"fr","value":"mot"},
          {"lang":"es","value":"palabra"},{"lang":"pt","value":"palavra"}]}],"nanori":[]}},
      {"literal":"𠀋","misc":{"grade":null,"strokeCounts":[4],"variants":[],"frequency":null,"radicalNames":[],"jlptLevel":null},
       "readingMeaning":null},
      {"literal":"丂","misc":{"strokeCounts":[2]},
       "readingMeaning":{"groups":[{"readings":[{"type":"ja_on","value":"コウ"}],"meanings":[]}],"nanori":[]}}
    ]}"#;

    fn info<'a>(e: &'a Entry, key: &str) -> Option<&'a InfoValue> {
        e.info.as_ref().unwrap().get(key)
    }

    #[test]
    fn reads_meanings_readings_and_facts() {
        let data: Kanjidic = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(
            version(&data),
            "KANJIDIC2 2026-12-07 (jmdict-simplified 3.6.2)"
        );
        let list = entries(&data);
        // The character with neither reading nor meaning is left out.
        assert_eq!(list.len(), 2);
        let go = &list[0];
        assert_eq!(go.headword, "語");
        assert_eq!(go.pos, ["kanji"]);
        assert_eq!(go.keys, ["\u{1}kanji:語"]);
        assert_eq!(go.senses[0].glosses, ["word", "speech", "language"]);
        let many = |v: &[&str]| Some(InfoValue::Many(v.iter().map(|s| s.to_string()).collect()));
        let one = |v: &str| Some(InfoValue::One(v.into()));
        assert_eq!(info(go, "on").cloned(), many(&["ゴ"]));
        assert_eq!(info(go, "kun").cloned(), many(&["かた.る", "かた.らう"]));
        assert_eq!(info(go, "strokes").cloned(), one("14"));
        assert_eq!(info(go, "grade").cloned(), one("2"));
        assert_eq!(info(go, "jlpt").cloned(), one("4"));
        assert_eq!(info(go, "frequency").cloned(), one("301"));
        assert_eq!(info(go, "meanings-fr").cloned(), many(&["langage", "mot"]));
        assert_eq!(info(go, "meanings-es").cloned(), many(&["palabra"]));
        assert_eq!(info(go, "meanings-pt").cloned(), many(&["palavra"]));
        // SKIP codes and other readings are not kept.
        let keys: Vec<_> = go
            .info
            .as_ref()
            .unwrap()
            .0
            .iter()
            .map(|(k, _)| k.as_str())
            .collect();
        assert_eq!(
            keys,
            [
                "on",
                "kun",
                "strokes",
                "grade",
                "jlpt",
                "frequency",
                "meanings-fr",
                "meanings-es",
                "meanings-pt"
            ]
        );
        // A kanji with only a reading has no senses and only the facts it has.
        let kou = &list[1];
        assert!(kou.senses.is_empty());
        assert_eq!(info(kou, "on").cloned(), many(&["コウ"]));
        assert_eq!(info(kou, "grade"), None);
    }

    #[test]
    fn kanji_are_found_by_their_key_and_never_as_words() {
        use crate::write::{PackOptions, build_pack};
        use mitaii_core::dict::PackManifest;
        use mitaii_core::engine::Language;
        use mitaii_core::pack::DictionaryPack;
        let data: Kanjidic = serde_json::from_str(SAMPLE).unwrap();
        let word = Entry {
            headword: "語".into(),
            pos: vec!["noun".into()],
            senses: vec![Sense {
                glosses: vec!["word; language".into()],
                tags: None,
            }],
            keys: vec!["語".into()],
            ..Default::default()
        };
        let all: Vec<Entry> = std::iter::once(word).chain(entries(&data)).collect();
        let manifest = PackManifest {
            lang: "xx".into(),
            version: "1".into(),
            gloss_lang: "en".into(),
            entries: "dictionary.pack".into(),
            ..Default::default()
        };
        let (bytes, _) = build_pack(manifest, &all, PackOptions::default());
        let language = Language::new(DictionaryPack::from_bytes(bytes).unwrap(), None);
        let pack = language.pack();
        // The character itself finds only the word…
        let word_ids = pack.ids("語");
        assert_eq!(language.entries(&word_ids)[0].pos, ["noun"]);
        // …its kanji key only the kanji.
        let kanji = language.entries(&pack.ids(&format!("{KEY_PREFIX}語")));
        assert_eq!(kanji.len(), 1);
        assert_eq!(kanji[0].pos, ["kanji"]);
        assert_eq!(kanji[0].senses[0].glosses, ["word", "speech", "language"]);
        // Analysing text never meets a kanji entry.
        let tokens = language.analyze(&["語 丂"]).remove(0);
        let found: Vec<u32> = tokens
            .iter()
            .flat_map(|t| t.entry_ids.clone().unwrap_or_default())
            .collect();
        assert!(language.entries(&found).iter().all(|e| e.pos != ["kanji"]));
        assert!(language.lookup_at("丂", 0).is_none());
    }

    #[test]
    fn downloads_the_pinned_release() {
        assert_eq!(
            url(),
            "https://github.com/scriptin/jmdict-simplified/releases/download/3.6.2%2B20261208010459/kanjidic2-all-3.6.2%2B20261208010459.json.zip"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
