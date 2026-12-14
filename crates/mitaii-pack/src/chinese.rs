//! Chinese, from CC-CEDICT.

use crate::glosses::{file_date, push_sense};
use crate::sources::{Paths, Result, fetch, gunzip, today, tokenizer};
use crate::{Built, Glosses, frequency, licenses};
use mitaii_core::dict::{Entry, PackManifest, Sense};
use std::collections::HashMap;
use std::io::Read;

const MAX_SENSES: usize = 12;

/// One dictionary line: `Traditional Simplified [pin1 yin1] /gloss/gloss/`.
fn parse_line(line: &str) -> Option<Entry> {
    let (traditional, rest) = line.split_once(' ')?;
    let (simplified, rest) = rest.split_once(' ')?;
    let (pinyin, rest) = rest.strip_prefix('[')?.split_once(']')?;
    let glosses = rest.trim_end().strip_prefix(" /")?.strip_suffix('/')?;
    if traditional.is_empty() || simplified.is_empty() || line.starts_with('#') {
        return None;
    }
    let same = simplified == traditional;
    Some(Entry {
        headword: simplified.to_owned(),
        reading: Some(pinyin.to_owned()),
        forms: (!same).then(|| vec![traditional.to_owned()]),
        senses: glosses
            .split('/')
            .filter(|g| !g.is_empty())
            .take(MAX_SENSES)
            .map(|g| Sense {
                glosses: vec![g.to_owned()],
                tags: None,
            })
            .collect(),
        keys: if same {
            vec![simplified.to_owned()]
        } else {
            vec![simplified.to_owned(), traditional.to_owned()]
        },
        ..Default::default()
    })
}

/// Pinyin compared loosely: lower case, ü written as v, single spaces.
fn pinyin_key(pinyin: &str) -> String {
    pinyin
        .to_lowercase()
        .replace("u:", "v")
        .replace('ü', "v")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// A HanDeDict meaning without its examples ("…; Bsp.: 提问题 -- eine Frage
/// stellen") and labels.
fn clean_handedict(gloss: &str) -> &str {
    let meaning = match gloss.find("Bsp.:") {
        Some(at) => gloss[..at].trim_end().trim_end_matches(';').trim_end(),
        None => gloss,
    };
    strip_label(meaning)
}

/// HanDeDict ends many meanings with its own labels: "(S)" for noun, "(S, Chem)",
/// "(Eig, Geo)". The pack has its own parts of speech, so these go.
fn strip_label(gloss: &str) -> &str {
    let Some(start) = gloss.strip_suffix(')').and_then(|g| g.rfind(" (")) else {
        return gloss;
    };
    let inner = &gloss[start + 2..gloss.len() - 1];
    let is_label = |l: &str| {
        let l = l.trim();
        l == "u.E." || (l.len() <= 9 && l.chars().next().is_some_and(char::is_uppercase) && !l.contains(' '))
    };
    if inner.split(',').all(is_label) {
        gloss[..start].trim_end()
    } else {
        gloss
    }
}

/// Finds the CC-CEDICT entry a line of another CEDICT-format dictionary
/// describes: the same characters and pinyin, or failing that the same
/// Simplified characters and pinyin, or the only entry with those characters.
struct Matcher {
    exact: HashMap<(String, String, String), Vec<usize>>,
    simplified_pinyin: HashMap<(String, String), Vec<usize>>,
    simplified: HashMap<String, Vec<usize>>,
}

impl Matcher {
    fn new(entries: &[Entry]) -> Self {
        let mut m = Matcher {
            exact: HashMap::new(),
            simplified_pinyin: HashMap::new(),
            simplified: HashMap::new(),
        };
        for (i, e) in entries.iter().enumerate() {
            let traditional = e.forms.as_ref().and_then(|f| f.first()).unwrap_or(&e.headword);
            let pinyin = pinyin_key(e.reading.as_deref().unwrap_or(""));
            m.exact
                .entry((e.headword.clone(), traditional.clone(), pinyin.clone()))
                .or_default()
                .push(i);
            m.simplified_pinyin
                .entry((e.headword.clone(), pinyin))
                .or_default()
                .push(i);
            m.simplified.entry(e.headword.clone()).or_default().push(i);
        }
        m
    }

    fn find(&self, e: &Entry) -> &[usize] {
        let traditional = e.forms.as_ref().and_then(|f| f.first()).unwrap_or(&e.headword);
        let pinyin = pinyin_key(e.reading.as_deref().unwrap_or(""));
        if let Some(hit) = self
            .exact
            .get(&(e.headword.clone(), traditional.clone(), pinyin.clone()))
        {
            return hit;
        }
        if let Some(hit) = self.simplified_pinyin.get(&(e.headword.clone(), pinyin)) {
            return hit;
        }
        match self.simplified.get(&e.headword) {
            Some(hit) if hit.len() == 1 => hit,
            _ => &[],
        }
    }
}

/// Lines up a CEDICT-format dictionary in another language with the pack.
fn align(text: &str, matcher: &Matcher, glosses: &mut Glosses, clean: fn(&str) -> &str) {
    for line in text.split('\n') {
        let Some(other) = parse_line(line) else {
            continue;
        };
        for &i in matcher.find(&other) {
            for sense in &other.senses {
                push_sense(
                    &mut glosses.senses[i],
                    sense.glosses.iter().map(|g| clean(g).to_owned()).collect(),
                );
            }
        }
    }
}

/// The date in a header line such as `# Datenstand: 2026-12-14T02:30:01Z` or
/// `# - Version : 14/12/2024 02:30`, as YYYY-MM-DD.
fn header_date(text: &str, marker: &str) -> Option<String> {
    let date: String = text
        .lines()
        .take(40)
        .find_map(|l| l.split_once(marker))
        .map(|(_, rest)| rest.trim().chars().take(10).collect())?;
    match date.split('/').collect::<Vec<_>>()[..] {
        [d, m, y] => Some(format!("{y}-{m}-{d}")),
        _ => Some(date),
    }
}

pub fn build(paths: &Paths) -> Result<Built> {
    let path = paths.raw.join("cedict.txt");
    let text = if path.exists() {
        std::fs::read_to_string(&path)?
    } else {
        let gz = fetch(
            paths,
            "cedict.txt.gz",
            "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz",
        )?;
        let mut text = String::new();
        gunzip(&gz)?.read_to_string(&mut text)?;
        std::fs::write(&path, &text)?;
        text
    };
    let mut version = String::new();
    let mut entries = Vec::new();
    for line in text.split('\n') {
        if let Some(date) = line.strip_prefix("#! date=") {
            version = date.chars().take(10).collect();
        }
        entries.extend(parse_line(line));
    }
    drop(text);
    let version = if version.is_empty() { today() } else { version };
    frequency::rank_chinese(&mut entries, &frequency::ranks(paths, "zh")?);
    // Mandarin recordings Wiktionary uses, as Commons file names (DICT-09).
    let recorded = crate::audio::chinese(paths, &mut entries)?;
    println!("  {recorded} entries with a Wiktionary recording");

    let matcher = Matcher::new(&entries);
    let handedict_path = fetch(
        paths,
        "handedict.u8.gz",
        "https://handedict.zydeo.net/api/export/download",
    )?;
    let mut handedict = String::new();
    gunzip(&handedict_path)?.read_to_string(&mut handedict)?;
    let mut german = Glosses::new(
        "de",
        vec![licenses::handedict(
            header_date(&handedict, "Datenstand:").or_else(|| file_date(&handedict_path)),
        )],
        entries.len(),
    );
    align(&handedict, &matcher, &mut german, clean_handedict);
    drop(handedict);

    let cfdict_path = fetch(paths, "cfdict.u8", "https://chine.in/assets/cfdict/cfdict.u8")?;
    let cfdict = std::fs::read_to_string(&cfdict_path)?;
    let mut french = Glosses::new(
        "fr",
        vec![licenses::cfdict(
            header_date(&cfdict, "Version :").or_else(|| file_date(&cfdict_path)),
        )],
        entries.len(),
    );
    align(&cfdict, &matcher, &mut french, |g| g);

    let manifest = PackManifest {
        lang: "zh".into(),
        version: version.clone(),
        gloss_lang: "en".into(),
        tokenizer: Some(tokenizer(paths, "zh", "jieba")?),
        sources: vec![
            licenses::cc_cedict(Some(version)),
            licenses::chinese_wiktionary_audio(crate::glosses::file_date(&paths.raw.join(crate::audio::CHINESE_WIKTIONARY_FILE))),
            licenses::jieba(),
            frequency::source(),
        ],
        ..Default::default()
    };
    Ok(Built {
        manifest,
        entries,
        glosses: vec![german, french],
    })
}

#[cfg(test)]
mod tests {
    use super::parse_line;

    #[test]
    fn reads_a_dictionary_line() {
        let e = parse_line("問題 问题 [wen4 ti2] /question/problem/issue/topic/CL:個|个[ge4]/\r")
            .unwrap();
        assert_eq!(
            (
                e.headword.as_str(),
                e.reading.as_deref(),
                e.forms.as_deref()
            ),
            ("问题", Some("wen4 ti2"), Some(&["問題".to_owned()][..]))
        );
        assert_eq!(e.senses.len(), 5);
        assert_eq!(e.senses[4].glosses, ["CL:個|个[ge4]"]);
        assert_eq!(e.keys, ["问题", "問題"]);
        let same = parse_line("我 我 [wo3] /I/me/my/").unwrap();
        assert_eq!((same.forms, same.keys), (None, vec!["我".to_owned()]));
    }

    #[test]
    fn handedict_labels_are_removed_but_real_brackets_stay() {
        use super::strip_label;
        assert_eq!(strip_label("Gemeindehaus (S)"), "Gemeindehaus");
        assert_eq!(strip_label("Natrium (S, Chem)"), "Natrium");
        assert_eq!(strip_label("geradeaus (u.E.)"), "geradeaus");
        assert_eq!(strip_label("Chine (pays)"), "Chine (pays)");
        assert_eq!(strip_label("gehen (zu Fuß)"), "gehen (zu Fuß)");
        assert_eq!(strip_label("ohne Klammer"), "ohne Klammer");
        assert_eq!(
            super::clean_handedict("Frage (S); Bsp.: 提問題 提问题 -- eine Frage stellen"),
            "Frage"
        );
        assert_eq!(super::clean_handedict("lernen; studieren (V)"), "lernen; studieren");
        assert_eq!(super::clean_handedict("Bsp.: nur ein Beispiel"), "");
    }

    #[test]
    fn lines_of_another_dictionary_find_their_entry() {
        use super::{Matcher, align, parse_line};
        use crate::Glosses;
        let entries: Vec<_> = [
            "問題 问题 [wen4 ti2] /question/problem/",
            "行 行 [xing2] /to walk/OK/",
            "行 行 [hang2] /row/line/",
            "女 女 [nu:3] /female/",
        ]
        .iter()
        .map(|l| parse_line(l).unwrap())
        .collect();
        let matcher = Matcher::new(&entries);
        let mut g = Glosses::new("de", vec![], entries.len());
        let other = "# comment\n問題 问题 [Wen4 ti2] /Frage (S)/Problem (S)/\n行 行 [hang2] /Reihe (S)/\n女 女 [nü3] /weiblich (Adj)/\n不明 不明 [bu4 ming2] /unklar/";
        align(other, &matcher, &mut g, super::strip_label);
        let glosses = |i: usize| -> Vec<String> {
            g.senses[i].iter().flat_map(|s| s.glosses.clone()).collect()
        };
        assert_eq!(glosses(0), ["Frage", "Problem"]);
        assert!(g.senses[1].is_empty());
        assert_eq!(glosses(2), ["Reihe"]);
        assert_eq!(glosses(3), ["weiblich"]);
        assert_eq!(g.count(), 3);
    }

    #[test]
    fn reads_header_dates() {
        use super::header_date;
        assert_eq!(
            header_date("# HanDeDict\n# Datenstand: 2026-12-14T02:30:01Z\n", "Datenstand:").as_deref(),
            Some("2026-12-14")
        );
        assert_eq!(
            header_date("#\n# - Version : 14/12/2024 02:30 \n", "Version :").as_deref(),
            Some("2024-12-14")
        );
        assert_eq!(header_date("no header", "Version :"), None);
    }

    #[test]
    fn skips_comments_and_broken_lines() {
        assert!(parse_line("# CC-CEDICT").is_none());
        assert!(parse_line("#! date=2026-01-01T00:00:00Z").is_none());
        assert!(parse_line("").is_none());
        assert!(parse_line("我 我 [wo3] no glosses").is_none());
    }
}
