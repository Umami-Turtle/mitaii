//! W75 (LANG-57): Cantonese, a language pack of its own.
//!
//! - **CC-Canto** (Pleco, CC BY-SA 3.0): Cantonese words that written Chinese
//!   does not have (嘅, 唔該, 靚仔), with Jyutping and English.
//! - **CC-CEDICT** with Pleco's Cantonese readings for it (CC BY-SA 3.0): the
//!   words both share.
//! - **rime-cantonese** (CC BY 4.0): how often Cantonese text has a word, and
//!   which reading of a character is the usual one.
//!
//! Left out: words.hk (its definitions are not free to redistribute) and
//! Wiktionary, whose Cantonese pages are only characters without meanings.
//!
//! Words are listed as Hong Kong writes them, in Traditional characters;
//! Simplified text finds them too.

use crate::sources::{Paths, Result, fetch, unzip_to};
use crate::{Built, licenses};
use mitaii_core::dict::{Entry, PackManifest, Sense};
use std::collections::HashMap;

pub const CODE: &str = "yue";
const RIME: &str = "259f0e48bba840c3a2e0d117539e96937f3d89bc";
const MAX_SENSES: usize = 10;
/// Everyday words the counts leave out because they are regular (我 + 哋).
/// The rank is an estimate, from their pieces.
const REGULAR: [&str; 8] = ["我哋", "你哋", "佢哋", "呢度", "嗰度", "呢啲", "嗰啲", "人哋"];
const REGULAR_RANK: u32 = 100;

struct Line<'a> {
    traditional: &'a str,
    simplified: &'a str,
    pinyin: &'a str,
    jyutping: &'a str,
    glosses: Vec<&'a str>,
}

/// `Traditional Simplified [pin1 yin1] {jyut6 ping3} /gloss/gloss/`; the
/// readings for CC-CEDICT have no glosses.
fn parse(line: &str) -> Option<Line<'_>> {
    if line.starts_with('#') {
        return None;
    }
    let (traditional, rest) = line.trim_end().split_once(' ')?;
    let (simplified, rest) = rest.split_once(" [")?;
    let (pinyin, rest) = rest.split_once(']')?;
    let (jyutping, rest) = rest.trim_start().strip_prefix('{').and_then(|r| r.split_once('}')).unwrap_or(("", rest));
    let glosses = meanings(rest);
    (!traditional.is_empty()).then_some(Line { traditional, simplified, pinyin, jyutping, glosses })
}

/// The meanings between slashes; a slash inside brackets does not part them.
fn meanings(text: &str) -> Vec<&str> {
    let (mut out, mut from, mut open) = (Vec::new(), 0, 0i32);
    for (i, c) in text.char_indices().chain([(text.len(), '/')]) {
        match c {
            '(' => open += 1,
            ')' => open -= 1,
            '/' if open <= 0 || i == text.len() || !text[i..].contains(')') => {
                out.push(text[from..i].trim());
                (from, open) = (i + 1, 0);
            }
            _ => {}
        }
    }
    out.retain(|g| !g.is_empty() && !g.starts_with('#'));
    out
}

/// CC-Canto's "(noun)" before a meaning: the part of speech, and the meaning without it.
fn kind(gloss: &str) -> (Option<&'static str>, &str) {
    const KINDS: [(&str, &str); 9] = [("(noun)", "noun"), ("(verb)", "verb"), ("(adjective)", "adj"), ("(adj)", "adj"), ("(adverb)", "adv"), ("(pronoun)", "pron"), ("(conjunction)", "conj"), ("(interjection)", "intj"), ("(phrase)", "phrase")];
    KINDS.iter().find_map(|(mark, pos)| gloss.strip_prefix(mark).map(|rest| (Some(*pos), rest.trim()))).unwrap_or((None, gloss))
}

/// Only readings in full Jyutping: every syllable letters and a tone 1–6.
fn jyutping(text: &str) -> Option<String> {
    let text = text.trim().to_lowercase();
    let right = !text.is_empty() && text.split(' ').all(|s| s.len() > 1 && s.ends_with(|c: char| ('1'..='6').contains(&c)) && s[..s.len() - 1].bytes().all(|b| b.is_ascii_lowercase()));
    right.then_some(text)
}

/// What CC-CEDICT says about Mandarin only.
fn mandarin_only(gloss: &str) -> bool {
    gloss.starts_with("CL:") || gloss.starts_with("Taiwan pr.") || gloss.starts_with("also pr.") || gloss.contains("Beijing dialect") || gloss.starts_with("erhua variant")
}

/// The words of both dictionaries. `weights`: how usual a reading of a character is.
/// `known`: whether Cantonese text has the word at all; the rest of CC-CEDICT is left out.
pub fn read(canto: &str, cedict: &str, readings: &str, weights: &HashMap<(String, String), f32>, known: impl Fn(&str) -> bool) -> Vec<Entry> {
    let mut entries: Vec<Entry> = Vec::new();
    let mut at: HashMap<(String, String), usize> = HashMap::new();
    let mut add = |l: &Line, reading: String| {
        // Said of a word as a whole only when its first meaning says it; of a character it is one use of many.
        let kinds: Vec<&str> = if l.traditional.chars().count() > 1 && l.glosses.first().is_some_and(|g| kind(g).0.is_some()) { l.glosses.iter().filter_map(|g| kind(g).0).collect() } else { Vec::new() };
        let glosses: Vec<Sense> = l
            .glosses
            .iter()
            .map(|g| kind(g).1)
            .filter(|g| !g.is_empty() && !mandarin_only(g))
            .map(|g| Sense { glosses: vec![g.split(';').map(str::trim).filter(|p| !p.is_empty()).collect::<Vec<_>>().join("; ")], tags: None })
            .collect();
        if glosses.is_empty() {
            return;
        }
        let index = *at.entry((l.traditional.to_owned(), reading.clone())).or_insert_with(|| {
            let other = l.simplified != l.traditional;
            entries.push(Entry {
                headword: l.traditional.to_owned(),
                reading: Some(reading),
                forms: other.then(|| vec![l.simplified.to_owned()]),
                keys: if other { vec![l.traditional.to_owned(), l.simplified.to_owned()] } else { vec![l.traditional.to_owned()] },
                ..Default::default()
            });
            entries.len() - 1
        });
        let e = &mut entries[index];
        for k in kinds {
            if !e.pos.iter().any(|p| p == k) {
                e.pos.push(k.into());
            }
        }
        for s in glosses {
            if e.senses.len() < MAX_SENSES && !e.senses.iter().any(|o| o.glosses == s.glosses) {
                e.senses.push(s);
            }
        }
    };
    for l in canto.lines().filter_map(parse) {
        if let Some(r) = jyutping(l.jyutping) {
            add(&l, r);
        }
    }
    let mut said: HashMap<(&str, String), Vec<&str>> = HashMap::new();
    for l in readings.lines().filter_map(parse) {
        said.entry((l.traditional, l.pinyin.to_lowercase())).or_default().push(l.jyutping);
    }
    for l in cedict.lines().filter_map(parse).filter(|l| known(l.traditional)) {
        for r in said.get(&(l.traditional, l.pinyin.to_lowercase())).into_iter().flatten().filter_map(|r| jyutping(r)) {
            add(&l, r);
        }
    }
    // The usual reading of a character first (好: hou2 before hou3), names last.
    let weight = |e: &Entry| -> f32 {
        let name = e.senses[0].glosses[0].starts_with("surname ");
        weights.get(&(e.headword.clone(), e.reading.clone().unwrap_or_default())).copied().unwrap_or(if e.headword.chars().count() == 1 { 1.0 } else { 100.0 }) - if name { 60.0 } else { 0.0 }
    };
    let mut order: Vec<(f32, Entry)> = entries.into_iter().map(|e| (weight(&e), e)).collect();
    order.sort_by(|a, b| b.0.total_cmp(&a.0));
    order.into_iter().map(|(_, e)| e).collect()
}

/// rime-cantonese's characters: `好 <tab> hou2 <tab> 95%`; no share means the usual reading.
fn weights(chars: &str) -> HashMap<(String, String), f32> {
    let mut out = HashMap::new();
    for line in chars.lines().skip_while(|l| *l != "...").skip(1) {
        let mut cells = line.split('\t');
        let (Some(c), Some(j)) = (cells.next(), cells.next()) else { continue };
        let share = cells.next().and_then(|w| w.trim().trim_end_matches('%').parse().ok()).unwrap_or(100.0);
        out.insert((c.to_owned(), j.to_owned()), share);
    }
    out
}

pub fn build(paths: &Paths) -> Result<Built> {
    let unzipped = |name: &str, target: &str| -> Result<String> {
        let zip = fetch(paths, name, &format!("https://cantonese.org/{name}"))?;
        let text = paths.raw.join(target);
        if !text.exists() {
            unzip_to(&zip, &text)?;
        }
        Ok(std::fs::read_to_string(text)?)
    };
    let canto = unzipped("cccanto-170202.zip", "cccanto.txt")?;
    let readings = unzipped("cccedict-canto-readings-150923.zip", "cccedict-canto-readings.txt")?;
    let cedict = crate::chinese::cedict(paths)?;
    let version = cedict.lines().find_map(|l| l.strip_prefix("#! date=")).map(|d| d.chars().take(10).collect::<String>());
    let rime = |file: &str, name: &str| fetch(paths, name, &format!("https://raw.githubusercontent.com/rime/rime-cantonese/{RIME}/{file}"));
    let chars = std::fs::read_to_string(rime("jyut6ping3.chars.dict.yaml", "rime-jyut6ping3.chars.dict.yaml")?)?;
    let essay = std::fs::read_to_string(rime("essay-cantonese.txt", "rime-essay-cantonese.txt")?)?;

    let listed: std::collections::HashSet<&str> = essay.lines().filter_map(|l| l.split('\t').next()).collect();
    let mut entries = read(&canto, &cedict, &readings, &weights(&chars), |w| listed.contains(w));
    let mut counted: Vec<(&str, u64)> = essay.lines().filter_map(|l| l.split_once('\t')).filter_map(|(w, n)| Some((w, n.trim().parse().ok()?))).filter(|(_, n)| *n > 1).collect();
    counted.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    let ranks: HashMap<&str, u32> = counted.iter().enumerate().map(|(i, (w, _))| (*w, i as u32 + 1)).collect();
    for e in &mut entries {
        e.freq = if REGULAR.contains(&e.headword.as_str()) { Some(REGULAR_RANK) } else { ranks.get(e.headword.as_str()).copied() };
    }
    println!("  {} entries, {} of them from CC-Canto's own list", entries.len(), canto.lines().filter(|l| !l.starts_with('#')).count());
    let manifest = PackManifest {
        lang: CODE.into(),
        version: crate::sources::today(),
        gloss_lang: "en".into(),
        sources: vec![licenses::cc_canto(), licenses::cedict_cantonese_readings(), licenses::cc_cedict(version), licenses::rime_cantonese(&RIME[..12])],
        ..Default::default()
    };
    Ok(Built { manifest, entries, glosses: Vec::new(), grammar: Default::default(), extra: Vec::new() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_both_dictionaries_under_their_jyutping() {
        let canto = "# CC-Canto\n唔該 唔该 [wu2 gai1] {m4 goi1} /(verb) please;thank you/fee (tea/water)/\n好 好 [hao3] {hou2} /very/\n";
        let readings = "好 好 [hao3] {hou2}\n好 好 [hao4] {hou3}\n電話 电话 [dian4 hua4] {din6 waa2}\n北 北 [bei3] {bak1 }\n";
        let cedict = "好 好 [hao4] /to be fond of/\n好 好 [hao3] /good/CL:個|个[ge4]/\n電話 电话 [dian4 hua4] /telephone/\n兒 儿 [r5] /erhua variant/\n";
        let weights = weights("name: x\n...\n好\thou2\t95%\n好\thou3\t5%\n");
        let entries = read(canto, cedict, readings, &weights, |_| true);
        let list: Vec<(&str, &str, Vec<&str>)> = entries.iter().map(|e| (e.headword.as_str(), e.reading.as_deref().unwrap(), e.senses.iter().map(|s| s.glosses[0].as_str()).collect())).collect();
        assert!(list.contains(&("唔該", "m4 goi1", vec!["please; thank you", "fee (tea/water)"])));
        assert_eq!(entries.iter().find(|e| e.headword == "唔該").unwrap().pos, ["verb"]);
        assert!(list.contains(&("電話", "din6 waa2", vec!["telephone"])));
        let good: Vec<_> = list.iter().filter(|e| e.0 == "好").collect();
        assert_eq!(good[0].1, "hou2");
        assert_eq!(good[0].2, ["very", "good"]);
        assert_eq!(good[1].1, "hou3");
        assert!(entries.iter().find(|e| e.headword == "電話").unwrap().keys.contains(&"电话".to_owned()));
    }
}
