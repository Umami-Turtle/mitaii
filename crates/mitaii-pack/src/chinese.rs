//! Chinese, from CC-CEDICT.

use crate::glosses::{file_date, push_sense};
use crate::sources::{Paths, Result, fetch, gunzip, today, tokenizer};
use crate::{Built, Glosses, frequency, licenses};
use mitaii_core::dict::{Entry, InfoValue, PackManifest, Sense};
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

/// A CC-CEDICT reference ("個|个[ge4]", "本[ben3]") as the Simplified word
/// and its numbered pinyin: "个[ge4]".
fn simplified_reference(reference: &str) -> Option<String> {
    let (word, rest) = reference.trim().split_once('[')?;
    let pinyin = rest.strip_suffix(']')?;
    let simplified = word.rsplit('|').next()?;
    (!simplified.is_empty() && !pinyin.is_empty()).then(|| format!("{simplified}[{pinyin}]"))
}

/// Glosses that say less about the everyday word: surnames, variants,
/// abbreviations, and old, literary, regional or dialect senses (DICT-28).
const MINOR_SENSES: &[&str] = &[
    "surname ",
    "variant of ",
    "old variant of ",
    "erhua variant of ",
    "archaic variant of ",
    "abbr. for ",
    "used in ",
    "(archaic)",
    "(old)",
    "(literary)",
    "(dialect)",
    "(Tw)",
    "(Cantonese)",
    "(classical)",
];

/// Measure words, idioms and the order of meanings, for a CC-CEDICT entry
/// (LANG-56, DICT-28):
///
/// - measure words ("CL:個|个[ge4],本[ben3]" as a meaning of its own, or "(CL:部[bu4])"
///   at the end of one) move to the fact `measure`, as Simplified with pinyin
///   (`["个[ge4]", "本[ben3]"]`), and out of the meanings;
/// - "(idiom)" and "(proverb)" become the part of speech `idiom` or `proverb`
///   and leave the meaning text;
/// - meanings about surnames, variants and old or regional uses come after
///   the others.
pub fn refine(entry: &mut Entry) {
    let mut measures: Vec<String> = Vec::new();
    let mut pos: Vec<&str> = Vec::new();
    for sense in &mut entry.senses {
        for gloss in &mut sense.glosses {
            let list = if let Some(list) = gloss.strip_prefix("CL:") {
                let list = list.to_owned();
                gloss.clear();
                Some(list)
            } else if let Some(at) = gloss.find("(CL:") {
                let end = gloss[at..].find(')').map_or(gloss.len(), |e| at + e + 1);
                let list = gloss[at + 4..end].trim_end_matches(')').to_owned();
                gloss.replace_range(at..end, "");
                *gloss = gloss.trim().trim_end_matches(';').trim_end().to_owned();
                Some(list)
            } else {
                None
            };
            for reference in list.iter().flat_map(|l| l.split(',')) {
                if let Some(m) = simplified_reference(reference)
                    && !measures.contains(&m)
                {
                    measures.push(m);
                }
            }
            for (marker, name) in [("(idiom)", "idiom"), ("(proverb)", "proverb")] {
                if gloss.contains(marker) {
                    let words = gloss.replace(marker, " ");
                    let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
                    *gloss = words
                        .replace(" ;", ";")
                        .replace(" ,", ",")
                        .trim_end_matches([';', ','])
                        .trim()
                        .to_owned();
                    if !pos.contains(&name) {
                        pos.push(name);
                    }
                }
            }
        }
        sense.glosses.retain(|g| !g.is_empty());
    }
    entry.senses.retain(|s| !s.glosses.is_empty());
    for p in pos {
        if !entry.pos.iter().any(|x| x == p) {
            entry.pos.push(p.to_owned());
        }
    }
    if !measures.is_empty() {
        add_measures(entry, measures);
    }
    let minor = |s: &Sense| {
        s.glosses
            .first()
            .is_some_and(|g| MINOR_SENSES.iter().any(|m| g.starts_with(m)))
    };
    entry.senses.sort_by_key(minor);
}

/// The most measure words a noun keeps.
const MAX_MEASURES: usize = 4;

fn add_measures(entry: &mut Entry, more: Vec<String>) {
    let info = entry.info.get_or_insert_with(Default::default);
    let mut list = match info.get("measure") {
        Some(InfoValue::Many(l)) => l.clone(),
        Some(InfoValue::One(m)) => vec![m.clone()],
        None => Vec::new(),
    };
    let word = |m: &str| m.split('[').next().unwrap_or("").to_owned();
    for m in more {
        if list.len() < MAX_MEASURES && !list.iter().any(|x| word(x) == word(&m)) {
            list.push(m);
        }
    }
    info.0.retain(|(k, _)| k != "measure");
    info.0.push(("measure".into(), InfoValue::Many(list)));
}

/// The Mandarin measure words Wiktionary gives in a noun's meaning: "film;
/// movie (Classifier: 部 m c; 片 m; 齣／出 c mn)" gives 部 and 片 (the letters
/// after each are the varieties that use it; m is Mandarin). A character
/// written Traditional／Simplified gives its Simplified form.
fn wiktionary_classifiers(gloss: &str) -> Vec<String> {
    let Some(at) = gloss.find("(Classifier:") else {
        return Vec::new();
    };
    let inner = &gloss[at + "(Classifier:".len()..];
    let inner = &inner[..inner.find(')').unwrap_or(inner.len())];
    inner
        .split(';')
        .filter_map(|item| {
            let mut words = item.split_whitespace();
            let chars = words.next()?;
            words
                .any(|v| v == "m")
                .then(|| chars.rsplit('／').next().unwrap_or(chars).to_owned())
        })
        .filter(|c| !c.is_empty())
        .collect()
}

#[derive(serde::Deserialize)]
struct ClassifiedWord {
    #[serde(default)]
    word: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    forms: Vec<ClassifiedForm>,
    #[serde(default)]
    senses: Vec<ClassifiedSense>,
}

#[derive(serde::Deserialize)]
struct ClassifiedForm {
    #[serde(default)]
    form: String,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(serde::Deserialize)]
struct ClassifiedSense {
    #[serde(default)]
    glosses: Vec<String>,
}

/// Adds the measure words the English Wiktionary gives for Chinese nouns to
/// the entries written the same way, after CC-CEDICT's own. Returns how many
/// entries gained one.
fn add_wiktionary_measures(paths: &Paths, entries: &mut [Entry]) -> Result<usize> {
    let path = fetch(
        paths,
        crate::audio::CHINESE_WIKTIONARY_FILE,
        crate::audio::CHINESE_WIKTIONARY,
    )?;
    let mut by_word: HashMap<String, Vec<String>> = HashMap::new();
    for line in std::io::BufRead::lines(std::io::BufReader::new(gunzip(&path)?)) {
        let line = line?;
        if !line.contains("(Classifier:") {
            continue;
        }
        let w: ClassifiedWord =
            serde_json::from_str(&line).map_err(|e| format!("kaikki (Chinese): {e}"))?;
        if w.pos != "noun" {
            continue;
        }
        let mut found: Vec<String> = Vec::new();
        for gloss in w.senses.iter().flat_map(|s| &s.glosses) {
            for c in wiktionary_classifiers(gloss) {
                if !found.contains(&c) {
                    found.push(c);
                }
            }
        }
        if found.is_empty() {
            continue;
        }
        let simplified = w
            .forms
            .iter()
            .filter(|f| f.tags.iter().any(|t| t == "Simplified-Chinese"))
            .map(|f| f.form.clone());
        for word in std::iter::once(w.word.clone()).chain(simplified) {
            let list = by_word.entry(word).or_default();
            for c in &found {
                if !list.contains(c) {
                    list.push(c.clone());
                }
            }
        }
    }
    // A measure word's pinyin: the reading of its entry that is described as
    // a classifier, else its first entry's.
    let mut pinyin: HashMap<&str, &str> = HashMap::new();
    for e in entries.iter() {
        let Some(reading) = e.reading.as_deref() else {
            continue;
        };
        if reading.starts_with(|c: char| c.is_ascii_uppercase()) {
            continue;
        }
        let classifier = e
            .senses
            .iter()
            .flat_map(|s| &s.glosses)
            .any(|g| g.contains("classifier"));
        if classifier || !pinyin.contains_key(e.headword.as_str()) {
            if classifier || e.headword.chars().count() == 1 {
                pinyin.insert(e.headword.as_str(), reading);
            }
        }
    }
    let pinyin: HashMap<String, String> = pinyin
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect();
    let mut gained = 0;
    for e in entries.iter_mut() {
        let capitalised = e
            .reading
            .as_deref()
            .is_some_and(|r| r.starts_with(|c: char| c.is_ascii_uppercase()));
        if capitalised {
            continue;
        }
        let traditional = e.forms.as_ref().and_then(|f| f.first()).cloned();
        let Some(found) = by_word
            .get(&e.headword)
            .or_else(|| traditional.as_ref().and_then(|t| by_word.get(t)))
        else {
            continue;
        };
        let more: Vec<String> = found
            .iter()
            .filter_map(|c| pinyin.get(c).map(|p| format!("{c}[{p}]")))
            .collect();
        if more.is_empty() {
            continue;
        }
        let before = e.info.as_ref().and_then(|i| i.get("measure")).is_some();
        add_measures(e, more);
        gained += usize::from(!before);
    }
    Ok(gained)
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
        l == "u.E."
            || (l.len() <= 9
                && l.chars().next().is_some_and(char::is_uppercase)
                && !l.contains(' '))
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
            let traditional = e
                .forms
                .as_ref()
                .and_then(|f| f.first())
                .unwrap_or(&e.headword);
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
        let traditional = e
            .forms
            .as_ref()
            .and_then(|f| f.first())
            .unwrap_or(&e.headword);
        let pinyin = pinyin_key(e.reading.as_deref().unwrap_or(""));
        if let Some(hit) =
            self.exact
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

/// CC-CEDICT's text, downloaded if needed.
pub(crate) fn cedict(paths: &Paths) -> Result<String> {
    let path = paths.raw.join("cedict.txt");
    if path.exists() {
        Ok(std::fs::read_to_string(&path)?)
    } else {
        let gz = fetch(
            paths,
            "cedict.txt.gz",
            "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz",
        )?;
        let mut text = String::new();
        gunzip(&gz)?.read_to_string(&mut text)?;
        std::fs::write(&path, &text)?;
        Ok(text)
    }
}

/// W61 (LANG-59): only the tables of readings by context, for measuring them.
pub fn readings_only(paths: &Paths) -> Result<Vec<Entry>> {
    let entries: Vec<Entry> = cedict(paths)?.split('\n').filter_map(parse_line).collect();
    crate::polyphones::entries(paths, &entries)
}

pub fn build(paths: &Paths) -> Result<Built> {
    let text = cedict(paths)?;
    let mut version = String::new();
    let mut entries = Vec::new();
    for line in text.split('\n') {
        if let Some(date) = line.strip_prefix("#! date=") {
            version = date.chars().take(10).collect();
        }
        entries.extend(parse_line(line));
    }
    drop(text);
    for e in &mut entries {
        refine(e);
        crate::register::label_chinese(e);
    }
    let with_measure = |entries: &[Entry]| {
        entries
            .iter()
            .filter(|e| e.info.as_ref().is_some_and(|i| i.get("measure").is_some()))
            .count()
    };
    let from_cedict = with_measure(&entries);
    let from_wiktionary = add_wiktionary_measures(paths, &mut entries)?;
    println!(
        "  {} entries with measure words ({from_cedict} from CC-CEDICT, {from_wiktionary} more from Wiktionary), {} idioms and proverbs",
        with_measure(&entries),
        entries
            .iter()
            .filter(|e| e.pos.iter().any(|p| p == "idiom" || p == "proverb"))
            .count()
    );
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

    let cfdict_path = fetch(
        paths,
        "cfdict.u8",
        "https://chine.in/assets/cfdict/cfdict.u8",
    )?;
    let cfdict = std::fs::read_to_string(&cfdict_path)?;
    let mut french = Glosses::new(
        "fr",
        vec![licenses::cfdict(
            header_date(&cfdict, "Version :").or_else(|| file_date(&cfdict_path)),
        )],
        entries.len(),
    );
    align(&cfdict, &matcher, &mut french, |g| g);

    // W61 (LANG-59): the tables of readings by context, after the words so the
    // gloss files stay lined up with them.
    let tables = crate::polyphones::entries(paths, &entries)?;
    entries.extend(tables);

    let manifest = PackManifest {
        lang: "zh".into(),
        version: version.clone(),
        gloss_lang: "en".into(),
        tokenizer: Some(tokenizer(paths, "zh", "jieba")?),
        sources: vec![
            licenses::cc_cedict(Some(version)),
            licenses::chinese_wiktionary_audio(crate::glosses::file_date(
                &paths.raw.join(crate::audio::CHINESE_WIKTIONARY_FILE),
            )),
            licenses::cpp(), licenses::tatoeba_pinyin(),
            licenses::jieba(),
            frequency::source(),
        ],
        ..Default::default()
    };
    Ok(Built {
        manifest,
        entries,
        glosses: vec![german, french],
        grammar: Default::default(),
        extra: Vec::new(), // W60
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
    fn measure_words_move_out_of_the_meanings() {
        use mitaii_core::dict::InfoValue;
        let mut e =
            parse_line("書 书 [shu1] /book/letter/CL:本[ben3],冊|册[ce4],部[bu4]/to write/")
                .unwrap();
        super::refine(&mut e);
        let glosses: Vec<&str> = e.senses.iter().map(|s| s.glosses[0].as_str()).collect();
        assert_eq!(glosses, ["book", "letter", "to write"]);
        assert_eq!(
            e.info.as_ref().unwrap().get("measure"),
            Some(&InfoValue::Many(vec![
                "本[ben3]".into(),
                "册[ce4]".into(),
                "部[bu4]".into()
            ]))
        );
        let mut e = parse_line("電影 电影 [dian4 ying3] /movie; film (CL:部[bu4])/").unwrap();
        super::refine(&mut e);
        assert_eq!(e.senses[0].glosses, ["movie; film"]);
        assert_eq!(
            e.info.as_ref().unwrap().get("measure"),
            Some(&InfoValue::Many(vec!["部[bu4]".into()]))
        );
    }

    #[test]
    fn idioms_get_a_part_of_speech_and_minor_meanings_go_last() {
        let mut e = parse_line("一丘之貉 一丘之貉 [yi1 qiu1 zhi1 he2] /jackals of the same tribe (idiom); fig. They are all just as bad as each other./").unwrap();
        super::refine(&mut e);
        assert_eq!(e.pos, ["idiom"]);
        assert_eq!(
            e.senses[0].glosses,
            ["jackals of the same tribe; fig. They are all just as bad as each other."]
        );
        let mut e =
            parse_line("一丁不識 一丁不识 [yi1 ding1 bu4 shi2] /(idiom) illiterate/").unwrap();
        super::refine(&mut e);
        assert_eq!(e.senses[0].glosses, ["illiterate"]);
        let mut e =
            parse_line("周 周 [zhou1] /surname Zhou/week/weekly/variant of 週|周[zhou1]/").unwrap();
        super::refine(&mut e);
        let glosses: Vec<&str> = e.senses.iter().map(|s| s.glosses[0].as_str()).collect();
        assert_eq!(
            glosses,
            ["week", "weekly", "surname Zhou", "variant of 週|周[zhou1]"]
        );
    }

    #[test]
    fn wiktionary_classifiers_keep_the_mandarin_ones() {
        assert_eq!(
            super::wiktionary_classifiers(
                "film; motion picture; movie (Classifier: 部 m c; 片 m; 齣／出 c mn; 套 c)"
            ),
            ["部", "片"]
        );
        assert_eq!(
            super::wiktionary_classifiers("(electric) light; lamp (Classifier: 盞／盏 m)"),
            ["盏"]
        );
        assert!(super::wiktionary_classifiers("no classifier").is_empty());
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
        assert_eq!(
            super::clean_handedict("lernen; studieren (V)"),
            "lernen; studieren"
        );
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
            header_date(
                "# HanDeDict\n# Datenstand: 2026-12-14T02:30:01Z\n",
                "Datenstand:"
            )
            .as_deref(),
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
