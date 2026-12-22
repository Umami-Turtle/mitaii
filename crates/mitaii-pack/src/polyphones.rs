//! W61 (LANG-59): learns, when the Chinese pack is built, which neighbours go
//! with which reading of a character (see `mitaii_core::lang::zh_poly`).
//!
//! Three openly licensed sources:
//!
//! - **CPP**, the "Chinese Polyphones with Pinyin" dataset published with g2pM
//!   (Kakao Brain, Apache License 2.0): 99,264 sentences from the Chinese
//!   Wikipedia (CC BY-SA), one character in each read by two native speakers.
//!   Its training part is used here; its development part only measures.
//! - **The English Wiktionary's Chinese examples** (CC BY-SA 4.0, through
//!   kaikki.org, already a source of this pack): short, mostly everyday
//!   sentences written out in pinyin. The pinyin is laid over the characters
//!   ([`align`]); an example that does not fit exactly is left out.
//!
//! - **Tatoeba's Mandarin sentences** (CC BY 2.0 FR) whose pinyin a member
//!   has checked, about 13,000 everyday ones.
//!
//! For each character a small log-linear model is trained by stochastic
//! gradient descent in a fixed order, so the same sources give the same pack.
//! One everyday sentence in ten is held back to measure, and the build
//! prints how often the most frequent reading and the model are right on those.

use crate::sources::{Paths, Result, fetch, gunzip};
use mitaii_core::dict::Entry;
use mitaii_core::lang::zh::pinyin_marks;
use mitaii_core::lang::zh_poly::{Table, beside, features, is_verb};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader};

const CPP: &str = "https://raw.githubusercontent.com/kakaobrain/g2pM/master/data";
const TATOEBA: &str = "https://downloads.tatoeba.org/exports/per_language/cmn";
/// The mark CPP puts on both sides of the character it reads.
const MARK: char = '\u{2581}';

/// A reading needs this many sentences before it can be chosen.
const MIN_READING: usize = 3;
/// Features seen less often than this say nothing reliable.
const MIN_FEATURE: usize = 2;
/// At most this many features are kept per character, the most telling ones.
const MAX_FEATURES: usize = 260;
/// Weights are stored as whole numbers of this fraction.
const SCALE: f64 = 16.0;
const EPOCHS: usize = 8;
/// How strongly weights are held close to nothing, and the step size: chosen
/// on held-back sentences.
const HOLD: f64 = 0.01;
const STEP: f64 = 0.15;
/// How far a rare reading's sentences are weighted up towards the commonest
/// one's: 0 not at all, 1 until all readings count the same.
const BALANCE: f64 = 0.3;

struct Sample {
    line: std::rc::Rc<Vec<char>>,
    at: usize,
    reading: String,
    /// What the words beside it say, when it is a word of its own.
    beside: Option<Vec<String>>,
    /// How much it counts: everyday sentences more than encyclopedia ones.
    weight: f64,
    held_back: bool,
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '〇' | '\u{20000}'..='\u{323AF}')
}

/// The readings CC-CEDICT gives each character, alone or inside words
/// ("de5", "ge5"), as numbered pinyin in lower case.
fn char_readings(entries: &[Entry]) -> HashMap<char, Vec<String>> {
    let mut out: HashMap<char, Vec<String>> = HashMap::new();
    for e in entries {
        let Some(reading) = e.reading.as_deref() else { continue };
        let syllables: Vec<String> = reading.split_whitespace().map(str::to_lowercase).collect();
        let forms = std::iter::once(&e.headword).chain(e.forms.iter().flatten());
        for form in forms {
            let chars: Vec<char> = form.chars().collect();
            if chars.len() != syllables.len() {
                continue;
            }
            for (c, s) in chars.iter().zip(&syllables) {
                if is_han(*c) {
                    let list = out.entry(*c).or_default();
                    if !list.contains(s) {
                        list.push(s.clone());
                    }
                }
            }
        }
    }
    out
}

/// Lays an example's pinyin ("Nǐ zìjǐ fàncuò") over its characters: the
/// reading of each Chinese character, or None when they do not line up.
fn align(text: &str, roman: &str, readings: &HashMap<char, Vec<String>>) -> Option<Vec<(usize, String)>> {
    let letters: Vec<char> = roman
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    let chars: Vec<char> = text.chars().collect();
    if chars.iter().any(|c| c.is_alphanumeric() && !is_han(*c)) {
        return None; // numbers and Latin words are read in too many ways
    }
    let han: Vec<usize> = (0..chars.len()).filter(|i| is_han(chars[*i])).collect();
    // Depth first over the readings, remembering dead ends.
    fn go(
        k: usize,
        p: usize,
        han: &[usize],
        chars: &[char],
        letters: &[char],
        readings: &HashMap<char, Vec<String>>,
        dead: &mut HashSet<(usize, usize)>,
        out: &mut Vec<(usize, String)>,
    ) -> bool {
        if k == han.len() {
            return p == letters.len();
        }
        if dead.contains(&(k, p)) {
            return false;
        }
        for r in readings.get(&chars[han[k]]).into_iter().flatten() {
            let said: Vec<char> = pinyin_marks(r).chars().collect();
            if letters[p..].starts_with(&said) {
                out.push((han[k], r.clone()));
                if go(k + 1, p + said.len(), han, chars, letters, readings, dead, out) {
                    return true;
                }
                out.pop();
            }
        }
        dead.insert((k, p));
        false
    }
    let mut out = Vec::new();
    (!han.is_empty() && go(0, 0, &han, &chars, &letters, readings, &mut HashSet::new(), &mut out)).then_some(out)
}

#[derive(serde::Deserialize)]
struct WordPage {
    #[serde(default)]
    senses: Vec<PageSense>,
}
#[derive(serde::Deserialize)]
struct PageSense {
    #[serde(default)]
    examples: Vec<Example>,
}
#[derive(serde::Deserialize)]
struct Example {
    #[serde(default)]
    text: String,
    #[serde(default)]
    roman: String,
    #[serde(default)]
    tags: Vec<String>,
    /// "example" (made up to show the word) or "quotation" (from a text).
    #[serde(default, rename = "type")]
    kind: String,
}

fn wiktionary_examples(paths: &Paths) -> Result<Vec<(String, String, bool)>> {
    let path = fetch(paths, crate::audio::CHINESE_WIKTIONARY_FILE, crate::audio::CHINESE_WIKTIONARY)?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for line in BufReader::new(gunzip(&path)?).lines() {
        let line = line?;
        if !line.contains("\"roman\"") || !line.contains("\"examples\"") {
            continue;
        }
        let page: WordPage = serde_json::from_str(&line).map_err(|e| format!("kaikki (Chinese examples): {e}"))?;
        for e in page.senses.into_iter().flat_map(|s| s.examples) {
            // Simplified only: the engine looks at Simplified neighbours too.
            let traditional = e.tags.iter().any(|t| t == "Traditional-Chinese");
            let other = e.tags.iter().any(|t| t == "Jyutping" || t == "Cantonese" || t == "Classical" || t == "Literary");
            if traditional || other || e.roman.is_empty() || !seen.insert(e.text.clone()) {
                continue;
            }
            let quoted = e.kind != "example";
            out.push((e.text, e.roman, quoted));
        }
    }
    Ok(out)
}

/// Modern everyday Chinese, as subtitles are: Wiktionary quotes the classics
/// too, where the same characters are read by other rules (高岸为谷).
/// Its made-up examples are modern unless they show an old word; a quotation
/// has to show that it is.
fn modern(text: &str, quoted: bool) -> bool {
    let count = |of: &str| text.chars().filter(|c| of.contains(*c)).count();
    let (now, then) = (count("的了是这那你们吗吧呢着很没个我他她"), count("之曰矣兮乎焉哉吾汝尔者於也其乃亦则"));
    now > 2 * then || (!quoted && then == 0)
}

/// What the words beside the character at `at` say when it stands alone,
/// taking the longest word the dictionary knows from the left; None inside a
/// word, where the word gives the reading.
fn alone(line: &[char], at: usize, words: &HashMap<&str, bool>) -> Option<Vec<String>> {
    let mut cut: Vec<(String, bool)> = Vec::new();
    let (mut i, mut mine) = (0, None);
    while i < line.len() && mine.is_none_or(|m| cut.len() < m + 3) {
        let mut len = (line.len() - i).min(4);
        while len > 1 && !words.contains_key(line[i..i + len].iter().collect::<String>().as_str()) {
            len -= 1;
        }
        if (i..i + len).contains(&at) {
            if len > 1 {
                return None;
            }
            mine = Some(cut.len());
        }
        let word: String = line[i..i + len].iter().collect();
        let verb = words.get(word.as_str()).copied().unwrap_or(false);
        cut.push((word, verb));
        i += len;
    }
    let m = mine?;
    let word = |j: Option<usize>| cut.get(j?).map(|(w, v)| (w.as_str(), *v));
    Some(beside([word(m.checked_sub(2)), word(m.checked_sub(1)), word(Some(m + 1)), word(Some(m + 2))]))
}

/// Tatoeba's sentences with pinyin a member has checked ("Wo3men5 zou3 ba5."),
/// in Simplified characters: the readings of all characters.
fn tatoeba(paths: &Paths) -> Result<Vec<(Vec<char>, Vec<(usize, String)>)>> {
    let read = |name: &str| -> Result<String> {
        let path = fetch(paths, &format!("tatoeba-{name}.tsv.bz2"), &format!("{TATOEBA}/{name}.tsv.bz2"))?;
        let out = std::process::Command::new("bzip2").arg("-dc").arg(path).output()?;
        if !out.status.success() {
            return Err(format!("bzip2: {}", String::from_utf8_lossy(&out.stderr).trim()).into());
        }
        Ok(String::from_utf8(out.stdout)?)
    };
    let (sentences, transcriptions) = (read("cmn_sentences")?, read("cmn_transcriptions")?);
    let mut text: HashMap<&str, &str> = sentences.lines().filter_map(|l| { let mut f = l.split('\t'); Some((f.next()?, f.nth(1)?)) }).collect();
    let mut pinyin: Vec<(&str, &str)> = Vec::new();
    for l in transcriptions.lines() {
        let f: Vec<&str> = l.split('\t').collect();
        match f[..] {
            [id, _, "Hans", _, simplified] => {
                text.insert(id, simplified);
            }
            [id, _, "Latn", member, roman] if !member.is_empty() => pinyin.push((id, roman)),
            _ => {}
        }
    }
    Ok(pinyin.into_iter().filter_map(|(id, roman)| numbered(text.get(id)?, roman)).collect())
}

/// The numbered syllables of `roman` on the characters of `text`, when there
/// is one for each.
fn numbered(text: &str, roman: &str) -> Option<(Vec<char>, Vec<(usize, String)>)> {
    let line: Vec<char> = text.chars().collect();
    if line.iter().any(|c| c.is_alphanumeric() && !is_han(*c)) {
        return None;
    }
    let mut syllables = vec![String::new()];
    for c in roman.to_lowercase().replace('v', "ü").replace("u:", "ü").replace('ü', "u:").chars() {
        let last = syllables.last_mut()?;
        if c.is_ascii_alphabetic() || c == ':' {
            last.push(c);
        } else if ('1'..='5').contains(&c) && !last.is_empty() {
            last.push(c);
            syllables.push(String::new());
        }
    }
    syllables.pop();
    let han: Vec<usize> = (0..line.len()).filter(|i| is_han(line[*i])).collect();
    (han.len() == syllables.len()).then(|| (line, han.into_iter().zip(syllables).collect()))
}

fn cpp(paths: &Paths, part: &str) -> Result<Vec<(Vec<char>, usize, String)>> {
    let sent = fetch(paths, &format!("cpp-{part}.sent"), &format!("{CPP}/{part}.sent"))?;
    let lb = fetch(paths, &format!("cpp-{part}.lb"), &format!("{CPP}/{part}.lb"))?;
    let (sent, lb) = (std::fs::read_to_string(sent)?, std::fs::read_to_string(lb)?);
    Ok(sent
        .lines()
        .zip(lb.lines())
        .filter_map(|(s, reading)| {
            let at = s.chars().position(|c| c == MARK)?;
            let line: Vec<char> = s.chars().filter(|c| *c != MARK).collect();
            Some((line, at, reading.trim().to_owned()))
        })
        .collect())
}

/// Trains one character's table.
fn train(samples: &[&Sample]) -> Option<Table> {
    let mut count: BTreeMap<&str, f64> = BTreeMap::new();
    let mut sentences: HashMap<&str, usize> = HashMap::new();
    for s in samples {
        *count.entry(&s.reading).or_default() += s.weight;
        *sentences.entry(&s.reading).or_default() += 1;
    }
    let mut readings: Vec<(&str, f64)> = count.into_iter().filter(|(r, _)| sentences[r] >= MIN_READING).collect();
    if readings.len() < 2 {
        return None;
    }
    readings.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
    let names: Vec<String> = readings.iter().map(|(r, _)| (*r).to_owned()).collect();
    // Features as numbers.
    let mut seen: HashMap<String, usize> = HashMap::new();
    let rows: Vec<(Vec<String>, usize, f64)> = samples
        .iter()
        .filter_map(|s| {
            let label = names.iter().position(|n| *n == s.reading)?;
            let rare = readings[0].1 / readings[label].1.max(1e-9);
            Some((features(&s.line, s.at, s.beside.as_deref().unwrap_or_default()), label, s.weight * rare.powf(BALANCE)))
        })
        .collect();
    for (f, ..) in &rows {
        for f in f {
            *seen.entry(f.clone()).or_default() += 1;
        }
    }
    let mut kept: Vec<&String> = seen.iter().filter(|(_, n)| **n >= MIN_FEATURE).map(|(f, _)| f).collect();
    kept.sort();
    let index: HashMap<&str, usize> = kept.iter().enumerate().map(|(i, f)| (f.as_str(), i)).collect();
    let rows: Vec<(Vec<usize>, usize, f64)> = rows
        .iter()
        .map(|(f, l, w)| (f.iter().filter_map(|f| index.get(f.as_str()).copied()).collect(), *l, *w))
        .collect();
    let k = names.len();
    let mut w = vec![0f64; kept.len() * k];
    let mut g2 = vec![1e-6f64; kept.len() * k];
    // A fixed shuffle: the same sources always give the same tables.
    let mut order: Vec<usize> = (0..rows.len()).collect();
    let mut state = 0x9E37_79B9_7F4A_7C15u64;
    for _ in 0..EPOCHS {
        for i in (1..order.len()).rev() {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            order.swap(i, (state % (i as u64 + 1)) as usize);
        }
        for &r in &order {
            let (f, label, weight) = &rows[r];
            let mut s: Vec<f64> = (0..k).map(|c| f.iter().map(|x| w[x * k + c]).sum()).collect();
            let top = s.iter().copied().fold(f64::MIN, f64::max);
            s.iter_mut().for_each(|x| *x = (*x - top).exp());
            let sum: f64 = s.iter().sum();
            for c in 0..k {
                let error = s[c] / sum - f64::from(u8::from(c == *label));
                for x in f {
                    let at = x * k + c;
                    // Rare features are held close to nothing.
                    let g = weight * error + HOLD * w[at];
                    g2[at] += g * g;
                    w[at] -= STEP * g / g2[at].sqrt();
                }
            }
        }
    }
    let mut weights: Vec<(String, Vec<i32>)> = kept
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let row = &w[i * k..(i + 1) * k];
            let low = row.iter().copied().fold(f64::MAX, f64::min);
            ((*f).clone(), row.iter().map(|x| ((x - low) * SCALE).round() as i32).collect::<Vec<i32>>())
        })
        .filter(|(f, w)| f == "0" || w.iter().any(|x| *x >= 4))
        .collect();
    weights.sort_by_key(|(f, w)| (f != "0", std::cmp::Reverse(w.iter().copied().max()), f.clone()));
    weights.truncate(MAX_FEATURES);
    Some(Table { readings: names, weights })
}

/// The tables of every character with more than one reading, as pack entries
/// to go after the words. The hand-checked test lines are left out.
pub fn entries(paths: &Paths, words: &[Entry]) -> Result<Vec<Entry>> {
    let readings = char_readings(words);
    let mut known: HashMap<&str, bool> = HashMap::new();
    for e in words {
        for key in &e.keys {
            *known.entry(key).or_default() |= is_verb([e]);
        }
    }
    // Characters that stand alone in more than one reading (surnames aside).
    let mut single: HashMap<char, HashSet<String>> = HashMap::new();
    for e in words {
        let mut chars = e.headword.chars();
        if let (Some(c), None, Some(r)) = (chars.next(), chars.next(), e.reading.as_deref())
            && !r.starts_with(|c: char| c.is_ascii_uppercase())
        {
            single.entry(c).or_default().insert(r.to_owned());
        }
    }
    let wanted: HashSet<char> = single
        .iter()
        .filter(|(c, r)| r.len() > 1 && !matches!(c, '一' | '不'))
        .map(|(c, _)| *c)
        .collect();
    let skip: HashSet<&str> = TEST_LINES.iter().flat_map(|t| t.lines()).filter_map(|l| l.strip_prefix('>')).map(str::trim).collect();

    let mut samples: BTreeMap<char, Vec<Sample>> = BTreeMap::new();
    let mut add = |line: &std::rc::Rc<Vec<char>>, at: usize, reading: String, weight: f64, held_back: bool| {
        let ch = line[at];
        if !wanted.contains(&ch) {
            return;
        }
        // A character alone is what the tables are asked about; inside a word it is weaker evidence.
        let beside = alone(line, at, &known);
        let weight = if beside.is_some() { weight } else { weight * 0.05 };
        samples.entry(ch).or_default().push(Sample { line: line.clone(), at, reading, beside, weight, held_back });
    };
    for (line, at, reading) in cpp(paths, "train")? {
        add(&std::rc::Rc::new(line), at, reading, 0.2, false);
    }
    let everyday = tatoeba(paths)?;
    println!("  readings by context: {} sentences of Tatoeba's with checked pinyin", everyday.len());
    for (n, (line, read)) in everyday.into_iter().enumerate() {
        if skip.contains(line.iter().collect::<String>().as_str()) {
            continue;
        }
        let line = std::rc::Rc::new(line);
        for (at, reading) in read {
            // Only readings the dictionary has: a typing slip is no reading.
            if readings.get(&line[at]).is_some_and(|r| r.contains(&reading)) {
                add(&line, at, reading, 1.0, n % 10 == 0);
            }
        }
    }
    let (mut fitted, mut left_out, mut skipped, mut classical) = (0, 0, 0, 0);
    for (n, (text, roman, quoted)) in wiktionary_examples(paths)?.into_iter().enumerate() {
        if skip.contains(text.as_str()) {
            skipped += 1;
            continue;
        }
        if !modern(&text, quoted) {
            classical += 1;
            continue;
        }
        let Some(read) = align(&text, &roman, &readings) else {
            left_out += 1;
            continue;
        };
        fitted += 1;
        let line = std::rc::Rc::new(text.chars().collect::<Vec<char>>());
        for (at, reading) in read {
            add(&line, at, reading, 1.0, n % 10 == 0);
        }
    }
    println!("  readings by context: {fitted} Wiktionary examples fit their pinyin ({left_out} do not, {classical} are classical, {skipped} are test lines)");

    // For trying other ways of training without reading the sources again.
    if let Some(path) = std::env::var_os("MITAII_POLY_DUMP") {
        let mut text = String::new();
        for s in samples.values().flatten() {
            text += &format!("{}\t{}\t{}\t{}\t{}\n", s.reading, s.weight, u8::from(s.held_back), s.at, s.line.iter().collect::<String>().replace(['\t', '\n'], " "));
        }
        std::fs::write(path, text)?;
        return Ok(Vec::new());
    }

    let mut out = Vec::new();
    let (mut asked, mut majority, mut model) = (0, 0, 0);
    let mut worst: Vec<(usize, char, usize, usize)> = Vec::new();
    for (ch, all) in &samples {
        let training: Vec<&Sample> = all.iter().filter(|s| !s.held_back).collect();
        let Some(table) = train(&training) else { continue };
        let (mut n, mut m, mut r) = (0, 0, 0);
        for s in all.iter().filter(|s| s.held_back && s.weight == 1.0) {
            n += 1;
            m += usize::from(table.readings[0] == s.reading);
            let scores = table.scores(&s.line, s.at, s.beside.as_deref().unwrap_or_default());
            let best = (0..scores.len()).max_by_key(|i| (scores[*i], std::cmp::Reverse(*i))).unwrap_or(0);
            r += usize::from(table.readings[best] == s.reading);
        }
        asked += n;
        majority += m;
        model += r;
        worst.push((n - r, *ch, n, m));
        // Measured without the held-back examples, shipped with them.
        let everything: Vec<&Sample> = all.iter().collect();
        out.push(train(&everything).unwrap_or(table).to_entry(*ch));
    }
    let percent = |n: usize| 100.0 * n as f64 / asked.max(1) as f64;
    println!(
        "  readings by context: {} characters; on {asked} held-back characters standing alone the most frequent reading is right {:.1} % of the time, the tables {:.1} %",
        out.len(),
        percent(majority),
        percent(model)
    );
    worst.sort_unstable_by(|a, b| b.cmp(a));
    let worst: Vec<String> = worst.iter().take(12).map(|(miss, c, n, _)| format!("{c} {miss}/{n}")).collect();
    println!("  most misses: {}", worst.join(", "));
    Ok(out)
}

/// The tables' size in the pack, roughly, in bytes.
pub fn size(entries: &[Entry]) -> usize {
    use mitaii_core::dict::InfoValue;
    entries
        .iter()
        .flat_map(|e| e.info.iter().flat_map(|i| &i.0))
        .map(|(_, v)| match v {
            InfoValue::One(s) => s.len(),
            InfoValue::Many(l) => l.iter().map(|s| s.len() + 1).sum(),
        })
        .sum()
}

/// The hand-checked lines the reading rules are measured on; never learned from.
const TEST_LINES: [&str; 2] = [
    include_str!("../../mitaii-core/tests/tagger/zh.txt"),
    include_str!("../../mitaii-core/tests/tagger/zh-polyphones.txt"),
];

#[cfg(test)]
mod tests {
    use super::*;

    fn word(id: u32, headword: &str, reading: &str) -> Entry {
        Entry { id, headword: headword.into(), reading: Some(reading.into()), keys: vec![headword.into()], ..Default::default() }
    }

    #[test]
    fn pinyin_is_laid_over_the_characters() {
        let words = [word(1, "你", "ni3"), word(2, "为", "wei2"), word(3, "为", "wei4"), word(4, "什么", "shen2 me5"), word(5, "西安", "Xi1 an1")];
        let r = char_readings(&words);
        let got = align("你为什么？", "Nǐ wèishénme?", &r).unwrap();
        let said: Vec<&str> = got.iter().map(|(_, r)| r.as_str()).collect();
        assert_eq!(said, ["ni3", "wei4", "shen2", "me5"]);
        assert!(align("你为什么？", "Nǐ zěnme?", &r).is_none());
        assert!(align("你3", "nǐ sān", &r).is_none());
        assert_eq!(align("西安", "Xī'ān", &r).map(|x| x.len()), Some(2));
    }

    #[test]
    fn a_table_learns_what_stands_next_to_each_reading() {
        let sample = |text: &str, reading: &str| Sample {
            line: std::rc::Rc::new(text.chars().collect()),
            at: text.chars().position(|c| c == '为').unwrap(),
            reading: reading.into(),
            weight: 1.0,
            beside: None,
            held_back: false,
        };
        let all: Vec<Sample> = (0..4)
            .flat_map(|_| [sample("你为什么来", "wei4"), sample("他为什么走", "wei4"), sample("成为老师", "wei2"), sample("成为朋友", "wei2")])
            .collect();
        let table = train(&all.iter().collect::<Vec<_>>()).unwrap();
        let read = |text: &str| {
            let line: Vec<char> = text.chars().collect();
            let s = table.scores(&line, line.iter().position(|c| *c == '为').unwrap(), &[]);
            table.readings[usize::from(s[1] > s[0])].clone()
        };
        assert_eq!(read("我为什么哭"), "wei4");
        assert_eq!(read("成为医生"), "wei2");
        // One reading only: nothing to choose.
        assert!(train(&all.iter().filter(|s| s.reading == "wei4").collect::<Vec<_>>()).is_none());
    }

    #[test]
    fn a_character_inside_a_word_is_not_alone() {
        let words: HashMap<&str, bool> = [("音乐", false), ("快乐", false), ("听", true)].into();
        let line: Vec<char> = "听音乐很乐".chars().collect();
        assert_eq!(alone(&line, 2, &words), None);
        let says = |at: usize, what: &str| alone(&line, at, &words).unwrap().contains(&what.to_owned());
        assert!(says(4, "8n1。") && says(4, "b很") && says(0, "8。n2") && says(0, "c音乐"));
    }

    #[test]
    fn numbered_pinyin_is_laid_over_the_characters() {
        let (line, read) = numbered("他走了。", "Ta1 zou3 le5.").unwrap();
        assert_eq!((line.len(), read[2].clone()), (4, (2, "le5".to_owned())));
        assert_eq!(numbered("绿", "lü4").unwrap().1[0].1, "lu:4");
        assert!(numbered("他走了。", "Ta1 zou3.").is_none());
    }
}
