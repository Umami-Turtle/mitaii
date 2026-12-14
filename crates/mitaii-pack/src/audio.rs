//! Recordings of words that Wiktionary uses, kept in the packs as Wikimedia
//! Commons file names (DICT-09).
//!
//! Wiktionary extracts (kaikki.org / wiktextract) list each word's sounds;
//! audio ones carry the Commons file name (`"audio": "De-Stiefel.ogg"`) and
//! links to it. A pack keeps only the file names, under the entry fact
//! `audio` (a list, standard pronunciations first), so no pack format change
//! is needed. The extension builds the `upload.wikimedia.org` address from the
//! name (the folder is the name's MD5) and plays it without searching. The
//! recordings themselves are not bundled: each has its own licence on its
//! Commons page, which the extension reads when it shows the credit.

use crate::sources::{Paths, Result, fetch, gunzip};
use mitaii_core::dict::{Entry, InfoValue};
use mitaii_core::lang::zh::pinyin_marks;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};

/// The entry fact that holds the file names.
pub const INFO_KEY: &str = "audio";
/// Recordings kept per entry at most.
pub const MAX_FILES: usize = 4;

/// One item of a wiktextract word's `sounds`.
#[derive(Deserialize, Default, Debug, Clone)]
pub struct Sound {
    #[serde(default)]
    pub ipa: Option<String>,
    #[serde(default)]
    pub audio: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub zh_pron: Option<String>,
}

const AUDIO_EXTENSIONS: [&str; 7] = ["ogg", "oga", "opus", "wav", "mp3", "flac", "webm"];

/// A file name as Commons stores it: underscores read as spaces, the first
/// letter upper case (`zh-shuǐ.ogg` is `Zh-shuǐ.ogg`). None for names that
/// are not audio files.
pub fn commons_name(name: &str) -> Option<String> {
    let name = name.trim().replace('_', " ");
    let name = name.strip_prefix("File:").unwrap_or(&name).trim();
    let (_, ext) = name.rsplit_once('.')?;
    if !AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
        || name.contains(['/', '|', '#', '[', ']', '{', '}'])
    {
        return None;
    }
    let mut chars = name.chars();
    let first = chars.next()?;
    Some(first.to_uppercase().chain(chars).collect())
}

/// The audio files among `sounds` that `keep` accepts, in their order but with
/// the ones `regional` marks after the others.
pub fn audio_files(
    sounds: &[Sound],
    keep: impl Fn(&Sound) -> bool,
    regional: impl Fn(&Sound) -> bool,
) -> Vec<String> {
    let mut standard = Vec::new();
    let mut other = Vec::new();
    for s in sounds.iter().filter(|s| keep(s)) {
        let Some(name) = s.audio.as_deref().and_then(commons_name) else {
            continue;
        };
        let list = if regional(s) {
            &mut other
        } else {
            &mut standard
        };
        if !list.contains(&name) {
            list.push(name);
        }
    }
    standard.extend(other);
    standard
}

/// The file names an entry keeps, as stored (see [`HEADWORD_MARK`]).
fn stored_files(entry: &Entry) -> Vec<String> {
    match entry.info.as_ref().and_then(|i| i.get(INFO_KEY)) {
        Some(InfoValue::Many(list)) => list.clone(),
        Some(InfoValue::One(one)) => vec![one.clone()],
        None => Vec::new(),
    }
}

/// The Commons file names of an entry's recordings.
pub fn entry_files(entry: &Entry) -> Vec<String> {
    stored_files(entry)
        .iter()
        .map(|f| expand_name(f, &entry.headword))
        .collect()
}

/// Stands for the headword in a stored file name: `De-~2.ogg` is
/// `De-Hund2.ogg` in the entry for *Hund*. Most names repeat the headword, and
/// writing it once keeps the German pack about 1 MB smaller.
pub const HEADWORD_MARK: char = '~';

/// A file name as the pack stores it: the headword written as `~`.
pub fn compact_name(name: &str, headword: &str) -> String {
    if headword.is_empty() || headword.contains(HEADWORD_MARK) {
        return name.to_owned();
    }
    name.replacen(headword, &HEADWORD_MARK.to_string(), 1)
}

/// The full file name back from its stored form.
pub fn expand_name(stored: &str, headword: &str) -> String {
    stored.replacen(HEADWORD_MARK, headword, 1)
}

/// Adds file names to an entry's `audio` fact, without repeats, up to
/// [`MAX_FILES`]. Names with a `~` of their own are left out, since the pack
/// writes the headword that way.
pub fn add_files(entry: &mut Entry, files: &[String]) {
    if files.is_empty() {
        return;
    }
    let mut list = stored_files(entry);
    for f in files {
        if list.len() >= MAX_FILES {
            break;
        }
        if f.contains(HEADWORD_MARK) {
            continue;
        }
        let stored = compact_name(f, &entry.headword);
        if !list.contains(&stored) {
            list.push(stored);
        }
    }
    if list.is_empty() {
        return;
    }
    let info = entry.info.get_or_insert_with(Default::default);
    match info.0.iter_mut().find(|(k, _)| k == INFO_KEY) {
        Some((_, value)) => *value = InfoValue::Many(list),
        None => info.0.push((INFO_KEY.to_owned(), InfoValue::Many(list))),
    }
}

// ---------------------------------------------------------------- German

/// German recordings: the standard ones (no region, or Germany) first, then
/// Austrian, Swiss and other regional ones.
pub fn german_files(sounds: &[Sound]) -> Vec<String> {
    audio_files(
        sounds,
        |_| true,
        |s| {
            s.tags
                .iter()
                .any(|t| !matches!(t.as_str(), "Germany" | "Berlin"))
        },
    )
}

// --------------------------------------------------------------- Chinese

/// The English Wiktionary's Chinese words, extracted by kaikki.org; only
/// their Mandarin recordings are used.
pub const CHINESE_WIKTIONARY: &str =
    "https://kaikki.org/dictionary/Chinese/kaikki.org-dictionary-Chinese.jsonl.gz";
pub const CHINESE_WIKTIONARY_FILE: &str = "kaikki-zh.jsonl.gz";

#[derive(Deserialize)]
struct ZhWord {
    #[serde(default)]
    word: String,
    #[serde(default)]
    sounds: Vec<Sound>,
}

/// Pinyin compared loosely: lower case, without spaces, apostrophes or
/// hyphens. Tone marks stay.
pub fn pinyin_loose(pinyin: &str) -> String {
    pinyin
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '\'' | '’' | '-' | '·'))
        .flat_map(char::to_lowercase)
        .collect()
}

/// The pinyin in a Wiktionary file name like `zh-xíng.ogg`, `Zh nǐ hǎo.ogg`
/// or `Zh-xiānsheng.ogg`; None for names in characters (Lingua Libre's
/// `LL-Q…-水.wav`).
pub fn file_pinyin(name: &str) -> Option<String> {
    let stem = name.rsplit_once('.')?.0;
    let lower = stem.to_lowercase();
    let rest = lower
        .strip_prefix("zh-")
        .or_else(|| lower.strip_prefix("zh "))?;
    let rest = rest.trim_end_matches(|c: char| c.is_ascii_digit());
    (!rest.is_empty()
        && rest
            .chars()
            .all(|c| c.is_alphabetic() && !is_han(c) || c == ' ' || c == '\''))
    .then(|| pinyin_loose(rest))
}

fn is_han(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x3FFFF)
}

/// The Mandarin recordings of one Wiktionary word, each with the pinyin it
/// is for when the file name or the word says.
pub fn mandarin_recordings(sounds: &[Sound]) -> Vec<(String, Vec<String>)> {
    let mandarin = |s: &Sound| s.tags.iter().any(|t| t == "Mandarin");
    // The word's standard Mandarin readings: "xíng (xing²)" → "xíng".
    let mut readings: Vec<String> = sounds
        .iter()
        .filter(|s| {
            mandarin(s)
                && s.tags.iter().any(|t| t == "Pinyin")
                && !s.tags.iter().any(|t| t == "phonetic")
        })
        .filter(|s| {
            s.tags
                .iter()
                .any(|t| t == "Standard" || t == "Standard-Chinese")
                || s.tags.len() == 2
        })
        .filter_map(|s| s.zh_pron.as_deref())
        .map(|p| pinyin_loose(p.split(" (").next().unwrap_or(p)))
        .filter(|p| !p.is_empty())
        .collect();
    readings.dedup();
    audio_files(sounds, mandarin, |s| {
        !s.tags.iter().any(|t| t == "Standard")
    })
    .into_iter()
    .map(|name| {
        let for_readings = file_pinyin(&name).map_or_else(|| readings.clone(), |p| vec![p]);
        (name, for_readings)
    })
    .collect()
}

/// Gives CC-CEDICT entries the Mandarin recordings Wiktionary lists for the
/// same characters, matched on the reading where one is known. Returns how
/// many entries got one.
pub fn attach_chinese(
    entries: &mut [Entry],
    words: impl Iterator<Item = (String, Vec<Sound>)>,
) -> usize {
    // Entries by every form they are written in.
    let mut by_form: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        by_form.entry(e.headword.clone()).or_default().push(i);
        for f in e.forms.iter().flatten() {
            by_form.entry(f.clone()).or_default().push(i);
        }
    }
    let loose_reading = |e: &Entry| {
        e.reading
            .as_deref()
            .map(|r| pinyin_loose(&pinyin_marks(r)))
            .unwrap_or_default()
    };
    let mut touched = std::collections::HashSet::new();
    for (word, sounds) in words {
        let Some(candidates) = by_form.get(&word) else {
            continue;
        };
        for (file, readings) in mandarin_recordings(&sounds) {
            let targets: Vec<usize> = if readings.is_empty() {
                // No reading known: only when the characters have one entry.
                if candidates.len() == 1 {
                    candidates.clone()
                } else {
                    Vec::new()
                }
            } else {
                candidates
                    .iter()
                    .copied()
                    .filter(|&i| readings.contains(&loose_reading(&entries[i])))
                    .collect()
            };
            for i in targets {
                add_files(&mut entries[i], std::slice::from_ref(&file));
                touched.insert(i);
            }
        }
    }
    touched.len()
}

/// Reads the Chinese Wiktionary extract (downloading it if needed) and
/// attaches its Mandarin recordings to `entries`.
pub fn chinese(paths: &Paths, entries: &mut [Entry]) -> Result<usize> {
    let path = fetch(paths, CHINESE_WIKTIONARY_FILE, CHINESE_WIKTIONARY)?;
    let mut words = Vec::new();
    for line in BufReader::new(gunzip(&path)?).lines() {
        let line = line?;
        // Most words have no recording; skip them before parsing.
        if !line.contains("\"audio\"") {
            continue;
        }
        let w: ZhWord =
            serde_json::from_str(&line).map_err(|e| format!("kaikki (Chinese): {e}"))?;
        words.push((w.word, w.sounds));
    }
    Ok(attach_chinese(entries, words.into_iter()))
}

/// How many entries keep at least one recording.
pub fn coverage(entries: &[Entry]) -> usize {
    entries
        .iter()
        .filter(|e| !stored_files(e).is_empty())
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sounds as wiktextract writes them (shortened from the 2026-10-30 kaikki.org extracts).
    fn sounds(json: &str) -> Vec<Sound> {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn file_names_are_written_as_commons_stores_them() {
        assert_eq!(commons_name("zh-shuǐ.ogg").as_deref(), Some("Zh-shuǐ.ogg"));
        assert_eq!(
            commons_name("File:De-Stiefel.ogg").as_deref(),
            Some("De-Stiefel.ogg")
        );
        assert_eq!(
            commons_name("LL-Q188_(deu)-Natschoba-der_Stiefel.wav").as_deref(),
            Some("LL-Q188 (deu)-Natschoba-der Stiefel.wav")
        );
        assert_eq!(commons_name("Stiefel.jpg"), None);
        assert_eq!(commons_name("no extension"), None);
    }

    #[test]
    fn german_recordings_keep_the_standard_ones_first() {
        let s = sounds(
            r#"[{"ipa": "/hʊnt/"}, {"audio": "De-at-Hund.ogg", "tags": ["Austria"], "ogg_url": "https://upload.wikimedia.org/wikipedia/commons/a/a7/De-at-Hund.ogg"},
                {"audio": "De-Hund.ogg"}, {"audio": "De-Hund2.ogg", "tags": ["Germany", "Berlin"]}, {"audio": "De-Hund.ogg"}]"#,
        );
        assert_eq!(
            german_files(&s),
            ["De-Hund.ogg", "De-Hund2.ogg", "De-at-Hund.ogg"]
        );
        let mut e = Entry {
            headword: "Hund".into(),
            ..Default::default()
        };
        add_files(&mut e, &german_files(&s));
        add_files(
            &mut e,
            &["De-Hund.ogg".into(), "a.ogg".into(), "b.ogg".into()],
        );
        assert_eq!(
            entry_files(&e),
            ["De-Hund.ogg", "De-Hund2.ogg", "De-at-Hund.ogg", "a.ogg"]
        );
    }

    #[test]
    fn names_store_the_headword_once() {
        assert_eq!(compact_name("De-at-Hund.ogg", "Hund"), "De-at-~.ogg");
        assert_eq!(expand_name("De-at-~.ogg", "Hund"), "De-at-Hund.ogg");
        assert_eq!(compact_name("De-hund.ogg", "Hund"), "De-hund.ogg");
        let mut e = Entry {
            headword: "Hund".into(),
            ..Default::default()
        };
        add_files(&mut e, &["De-Hund.ogg".into(), "a~b.ogg".into()]);
        assert_eq!(
            e.info.as_ref().unwrap().get(INFO_KEY),
            Some(&InfoValue::Many(vec!["De-~.ogg".into()]))
        );
        assert_eq!(entry_files(&e), ["De-Hund.ogg"]);
    }

    #[test]
    fn reads_pinyin_from_wiktionary_file_names() {
        assert_eq!(file_pinyin("Zh-xíng.ogg").as_deref(), Some("xíng"));
        assert_eq!(file_pinyin("Zh nǐ hǎo.ogg").as_deref(), Some("nǐhǎo"));
        assert_eq!(
            file_pinyin("Zh-xiānsheng2.ogg").as_deref(),
            Some("xiānsheng")
        );
        assert_eq!(file_pinyin("LL-Q9186-Justinrleung-水.wav"), None);
        assert_eq!(file_pinyin("Zh-yue-你好.opus"), None);
    }

    #[test]
    fn mandarin_recordings_find_the_cedict_entry_with_that_reading() {
        let entry = |head: &str, trad: Option<&str>, reading: &str| Entry {
            headword: head.into(),
            forms: trad.map(|t| vec![t.to_owned()]),
            reading: Some(reading.into()),
            ..Default::default()
        };
        let mut entries = vec![
            entry("行", None, "xing2"),
            entry("行", None, "hang2"),
            entry("学生", Some("學生"), "xue2 sheng5"),
            entry("你好", None, "ni3 hao3"),
            entry("水", None, "shui3"),
        ];
        let words = vec![
            (
                "行".to_owned(),
                sounds(
                    r#"[{"zh_pron": "xíng (xing²)", "tags": ["Mandarin", "Standard", "Pinyin"]}, {"audio": "zh-xíng.ogg", "tags": ["Mandarin", "Standard"]},
                         {"audio": "LL-Q9186-Justinrleung-行.wav", "tags": ["Cantonese", "Guangzhou", "Jyutping"]}]"#,
                ),
            ),
            (
                "學生".to_owned(),
                sounds(
                    r#"[{"zh_pron": "xuéshēng", "tags": ["Mandarin", "Standard", "Pinyin"]}, {"audio": "zh-xuésheng.ogg", "tags": ["Mandarin", "Standard"]}]"#,
                ),
            ),
            (
                "你好".to_owned(),
                sounds(
                    r#"[{"zh_pron": "nǐ hǎo", "tags": ["Mandarin", "Standard", "Pinyin"]}, {"audio": "Zh nǐ hǎo.ogg", "tags": ["Mandarin", "Standard"]},
                         {"audio": "zh-yue-你好.opus", "tags": ["Cantonese", "Jyutping"]}, {"audio": "Cdo hello.ogg", "tags": ["Min-Dong"]}]"#,
                ),
            ),
            (
                "水".to_owned(),
                sounds(
                    r#"[{"zh_pron": "shuǐ", "tags": ["Mandarin", "Standard", "Pinyin"]}, {"audio": "zh-shuǐ.ogg", "tags": ["Mandarin", "Standard"]},
                         {"audio": "LL-Q9192 (cmn)-Someone-水.wav", "tags": ["Mandarin"]}]"#,
                ),
            ),
        ];
        assert_eq!(attach_chinese(&mut entries, words.into_iter()), 4);
        assert_eq!(entry_files(&entries[0]), ["Zh-xíng.ogg"]);
        assert!(
            entry_files(&entries[1]).is_empty(),
            "hang2 is another reading"
        );
        assert_eq!(entry_files(&entries[2]), ["Zh-xuésheng.ogg"]);
        assert_eq!(entry_files(&entries[3]), ["Zh nǐ hǎo.ogg"]);
        assert_eq!(
            entry_files(&entries[4]),
            ["Zh-shuǐ.ogg", "LL-Q9192 (cmn)-Someone-水.wav"]
        );
    }
}
