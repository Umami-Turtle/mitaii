//! Japanese pitch accent (LANG-34) from the English Wiktionary.
//!
//! Wiktionary's Japanese entries give the Tōkyō accent in their
//! pronunciation section, `{{ja-pron|たべる|acc=2|acc_ref=DJR}}`: the number is
//! the mora after which the pitch falls (0: it never falls, heiban). The
//! kaikki.org extracts keep the page's accent category but drop that number,
//! so the pages' wikitext is read through the MediaWiki API instead: the
//! members of the nakadaka and complex categories ([`CATEGORIES`]), fifty
//! pages a request, about 350 requests (17,555 pages on 2026-12-21). The
//! result is cached in `data/raw` as a small table (`wiktionary-ja-pitch.tsv`:
//! page, reading, accents) and laid over the JMdict entries as an `accent`
//! fact.
//!
//! Where the table has no row for a word, the accent category kaikki.org
//! keeps for the entry gives the number when the pattern fixes it: heiban 0,
//! atamadaka 1, odaka the mora count, nakadaka 2 in a word of three morae
//! ([`read_kaikki_categories`]). Longer nakadaka words and words with several
//! readings or patterns get none from it.
//!
//! Licence: Wiktionary's text is CC BY-SA 4.0 (Documented). Editors cite
//! published accent dictionaries for each number (`acc_ref`); a word's accent
//! is a fact, and the compilation used here is Wiktionary's own (Assumed:
//! see docs/data-licences.md).

use crate::sources::{Paths, Result};
use mitaii_core::dict::{Entry, InfoValue};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::Command;

/// The cached table's file name in `data/raw`.
pub const FILE: &str = "wiktionary-ja-pitch.tsv";

const API: &str = "https://en.wiktionary.org/w/api.php";

/// The accent categories whose members are read (pages carry one per
/// accent pattern of their words). Heiban, atamadaka and odaka fix the
/// number by themselves, and kaikki.org keeps the category
/// ([`read_kaikki_categories`]); only nakadaka (the fall is somewhere inside
/// the word) and pages with several patterns need the number from the page.
/// Wikimedia throttles requests for page text, so reading only these is
/// about three times quicker.
pub const CATEGORIES: [&str; 2] = [
    "Japanese terms with Nakadaka pitch accent (Tōkyō)",
    "Japanese terms with complex pitch accent (Tōkyō)",
];

/// A generic client name, as Wikimedia's User-Agent policy asks for one.
const USER_AGENT: &str = "dictionary-pack-builder/0.1 (open-source language-learning tool; pitch accent extraction)";

/// One `{{ja-pron}}` of a page: the reading in hiragana and its accents.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pron {
    pub reading: String,
    pub accents: Vec<u8>,
}

/// Katakana to hiragana; everything else unchanged.
fn hiragana(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'ァ'..='ヶ' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            _ => c,
        })
        .collect()
}

fn is_kana(c: char) -> bool {
    matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヺ' | 'ー' | 'ゝ' | 'ゞ' | 'ヽ' | 'ヾ')
}

/// The reading as kana only: Wiktionary marks morpheme and word breaks
/// (`ご-はん`, `す%し`, `^きょう`, `とう.きょう`, spaces) inside it.
pub fn clean_reading(raw: &str) -> String {
    hiragana(&raw.chars().filter(|c| is_kana(*c)).collect::<String>())
}

/// The language section of a page: from `==Japanese==` to the next
/// level-two heading.
pub fn japanese_section(wikitext: &str) -> Option<&str> {
    let start = wikitext.find("==Japanese==")?;
    let body = &wikitext[start + "==Japanese==".len()..];
    let mut offset = 0;
    for line in body.split_inclusive('\n') {
        let t = line.trim_end();
        if offset > 0 && t.starts_with("==") && !t.starts_with("===") && t.ends_with("==") && !t.ends_with("===") {
            return Some(&body[..offset]);
        }
        offset += line.len();
    }
    Some(body)
}

/// Every `{{ja-pron|…}}` in a page's Japanese section, with its parameters
/// split at the top level.
fn templates(section: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut rest = section;
    while let Some(at) = rest.find("{{ja-pron") {
        let after = &rest[at + 2..];
        // The name must end there: "{{ja-pronunciation…}}" is something else.
        let name_end = after
            .find(|c: char| c == '|' || c == '}')
            .unwrap_or(after.len());
        let name = after[..name_end].trim();
        let mut depth = 1;
        let mut params = vec![String::new()];
        let mut chars = after.char_indices().peekable();
        let mut end = after.len();
        while let Some((i, c)) = chars.next() {
            let next = chars.peek().map(|(_, n)| *n);
            match (c, next) {
                ('{', Some('{')) | ('[', Some('[')) => {
                    depth += 1;
                    chars.next();
                    params.last_mut().unwrap().push_str(if c == '{' { "{{" } else { "[[" });
                }
                ('}', Some('}')) | (']', Some(']')) => {
                    depth -= 1;
                    chars.next();
                    if depth == 0 {
                        end = i + 2;
                        break;
                    }
                    params.last_mut().unwrap().push_str(if c == '}' { "}}" } else { "]]" });
                }
                ('|', _) if depth == 1 => params.push(String::new()),
                _ => params.last_mut().unwrap().push(c),
            }
        }
        if name == "ja-pron" {
            out.push(params.into_iter().skip(1).collect());
        }
        rest = &after[end.min(after.len())..];
    }
    out
}

/// The accents of one `{{ja-pron}}`'s parameters: `acc`, `acc2`… each a
/// number or a list ("0,2").
fn accents(params: &[String]) -> Vec<u8> {
    let mut out = Vec::new();
    for p in params {
        let Some((key, value)) = p.split_once('=') else {
            continue;
        };
        let key = key.trim();
        if !(key == "acc" || (key.starts_with("acc") && key[3..].chars().all(|c| c.is_ascii_digit()) && key.len() > 3)) {
            continue;
        }
        for n in value.split(|c: char| !c.is_ascii_digit()).filter(|n| !n.is_empty()) {
            if let Ok(n) = n.parse::<u8>()
                && n <= 20
                && !out.contains(&n)
            {
                out.push(n);
            }
        }
    }
    out
}

/// The pronunciations with an accent on a page.
pub fn parse_page(wikitext: &str) -> Vec<Pron> {
    let Some(section) = japanese_section(wikitext) else {
        return Vec::new();
    };
    let mut out: Vec<Pron> = Vec::new();
    for params in templates(section) {
        let reading = params
            .iter()
            .find(|p| !p.contains('='))
            .or_else(|| params.iter().find_map(|p| p.strip_prefix("1=").map(|_| p)))
            .map(|p| clean_reading(p.trim_start_matches("1=")))
            .unwrap_or_default();
        let acc = accents(&params);
        if reading.is_empty() || acc.is_empty() {
            continue;
        }
        match out.iter_mut().find(|p| p.reading == reading) {
            Some(p) => {
                for a in acc {
                    if !p.accents.contains(&a) {
                        p.accents.push(a);
                    }
                }
            }
            None => out.push(Pron { reading, accents: acc }),
        }
    }
    out
}

fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => {
                let _ = write!(out, "%{b:02X}");
            }
        }
    }
    out
}

fn get_json(url: &str) -> Result<serde_json::Value> {
    let mut last = String::new();
    for attempt in 0..10u64 {
        let output = Command::new("curl")
            .args(["--location", "--silent", "--show-error", "--compressed", "-A", USER_AGENT, url])
            .output()?;
        match serde_json::from_slice::<serde_json::Value>(&output.stdout) {
            // Wikimedia asks clients to back off while its servers lag.
            Ok(value) if value.pointer("/error/code").and_then(|c| c.as_str()) == Some("maxlag") => {
                last = "maxlag".into();
            }
            Ok(value) if output.status.success() && value.get("error").is_none() => return Ok(value),
            Ok(value) => last = value.get("error").map_or_else(|| "no data".into(), |e| e.to_string()),
            Err(_) => last = String::from_utf8_lossy(&output.stdout[..output.stdout.len().min(200)]).into_owned(),
        }
        // Too many requests, a busy server, a dropped connection: wait longer each time.
        std::thread::sleep(std::time::Duration::from_secs((5 * (attempt + 1)).min(120) * (attempt + 1)));
    }
    Err(format!("{url}: no answer after ten tries ({last})").into())
}

/// The line of the partial table that says where to go on: the category's
/// index and the API's continuation parameters.
const RESUME: &str = "# resume\t";

/// Reads every page of the accent categories and writes the table. Returns
/// the number of pages read. The table so far is kept in `<target>.part`
/// after every request, with where to go on, so a crawl that is stopped
/// (Wikimedia throttles; it takes about forty minutes) starts again where it
/// was.
pub fn crawl(target: &PathBuf) -> Result<usize> {
    let partial = target.with_extension("part");
    let mut seen: HashSet<String> = HashSet::new();
    let mut table = String::from("# Japanese pitch accents from the English Wiktionary ({{ja-pron}} acc=), CC BY-SA 4.0\n");
    let _ = writeln!(table, "# read {}", crate::sources::today());
    let mut first = 0;
    let mut cont: Vec<(String, String)> = Vec::new();
    if let Ok(text) = fs::read_to_string(&partial) {
        let (rows, state) = resume_state(&text);
        if let Some((category, next)) = state {
            for row in rows {
                if let Some(title) = row.split('\t').next() {
                    seen.insert(title.to_owned());
                }
                table.push_str(row);
                table.push('\n');
            }
            first = category;
            cont = next;
            println!("    going on from {} pages read before", seen.len());
        }
    }
    let mut requests = 0;
    for (index, category) in CATEGORIES.iter().enumerate().skip(first) {
        if index > first {
            cont.clear();
        }
        loop {
            let mut url = format!(
                "{API}?action=query&format=json&formatversion=2&maxlag=5&generator=categorymembers&gcmnamespace=0&gcmlimit=50&gcmtitle={}&prop=revisions&rvprop=content&rvslots=main",
                encode(&format!("Category:{category}"))
            );
            for (k, v) in &cont {
                let _ = write!(url, "&{}={}", encode(k), encode(v));
            }
            let page = get_json(&url)?;
            requests += 1;
            if requests % 25 == 0 {
                println!("    {requests} requests, {} pages", seen.len());
            }
            for p in page.pointer("/query/pages").and_then(|p| p.as_array()).into_iter().flatten() {
                let Some(title) = p.get("title").and_then(|t| t.as_str()) else {
                    continue;
                };
                let Some(text) = p.pointer("/revisions/0/slots/main/content").and_then(|c| c.as_str()) else {
                    continue;
                };
                if !seen.insert(title.to_owned()) {
                    continue;
                }
                for pron in parse_page(text) {
                    let accents: Vec<String> = pron.accents.iter().map(u8::to_string).collect();
                    let _ = writeln!(table, "{title}\t{}\t{}", pron.reading, accents.join(","));
                }
            }
            match page.get("continue").and_then(|c| c.as_object()) {
                Some(next) => {
                    cont = next
                        .iter()
                        .filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_owned())))
                        .collect();
                    let state: Vec<String> = cont.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect();
                    fs::write(&partial, format!("{table}{RESUME}{index}\t{}\n", state.join("&")))?;
                }
                None => {
                    fs::write(&partial, format!("{table}{RESUME}{}\t\n", index + 1))?;
                    break;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(800));
        }
    }
    fs::write(&partial, &table)?;
    fs::rename(&partial, target)?;
    Ok(seen.len())
}

fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(b);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A partial table's rows and where to go on (category index, continuation
/// parameters); no state when the file has no resume line.
pub fn resume_state(text: &str) -> (Vec<&str>, Option<(usize, Vec<(String, String)>)>) {
    let mut rows = Vec::new();
    let mut state = None;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix(RESUME) {
            let (index, params) = rest.split_once('\t').unwrap_or((rest, ""));
            let cont = params
                .split('&')
                .filter_map(|kv| kv.split_once('='))
                .map(|(k, v)| (decode(k), decode(v)))
                .collect();
            state = index.parse().ok().map(|i| (i, cont));
        } else if !line.starts_with('#') && !line.is_empty() {
            rows.push(line);
        }
    }
    (rows, state)
}

/// kaikki.org's extract of the English Wiktionary's Japanese entries.
pub const KAIKKI_FILE: &str = "kaikki-ja.jsonl.gz";
const KAIKKI_URL: &str = "https://kaikki.org/dictionary/Japanese/kaikki.org-dictionary-Japanese.jsonl.gz";

/// The accent a Tōkyō pattern category fixes for a reading of `morae` morae.
pub fn accent_of_pattern(category: &str, morae: usize) -> Option<u8> {
    let pattern = category.strip_prefix("Japanese terms with ")?.strip_suffix(" pitch accent (Tōkyō)")?;
    match pattern {
        "Heiban" => Some(0),
        "Atamadaka" => Some(1),
        "Odaka" => u8::try_from(morae).ok().filter(|n| *n >= 1),
        "Nakadaka" if morae == 3 => Some(2),
        _ => None,
    }
}

/// The vowel a kana ends in (あいうえお), for long vowels written with ー.
fn vowel(c: char) -> Option<char> {
    const ROWS: [(&str, char); 5] = [
        ("あかさたなはまやらわがざだばぱぁゃゎ", 'あ'),
        ("いきしちにひみりぎじぢびぴぃ", 'い'),
        ("うくすつぬふむゆるぐずづぶぷぅゅゔ", 'う'),
        ("えけせてねへめれげぜでべぺぇ", 'え'),
        ("おこそとのほもよろをごぞどぼぽぉょ", 'お'),
    ];
    ROWS.iter().find(|(row, _)| row.contains(c)).map(|(_, v)| *v)
}

/// A reading as it sounds: kaikki.org gives the pronunciation (せー,
/// きょーりょー) where the dictionary writes the spelling (せい,
/// きょうりょう). Both become the same key: ー takes the vowel before it, and
/// い after an e-sound and う after an o-sound are the long vowel.
pub fn sound_key(reading: &str) -> String {
    let mut out = String::with_capacity(reading.len());
    let mut last: Option<char> = None;
    for c in hiragana(reading).chars() {
        let v = last.and_then(vowel);
        let c = match (c, v) {
            ('ー', Some(v)) => v,
            ('い', Some('え')) => 'え',
            ('う', Some('お')) => 'お',
            _ => c,
        };
        out.push(c);
        last = Some(c);
    }
    out
}

/// Accents from the categories of kaikki.org's entries. kaikki.org splits a
/// page into one entry per part of speech, and the category and the reading
/// do not always land on the same one (箸: the category on the character
/// entry, はし on the noun), so they are gathered per page and etymology.
/// Only a group with one reading and one pattern counts, where the pattern
/// fixes the number. Readings are keyed by [`sound_key`].
pub fn read_kaikki_categories(reader: impl BufRead) -> Result<Table> {
    type Group = (Vec<String>, Vec<String>);
    let mut groups: HashMap<(String, i64), Group> = HashMap::new();
    for line in reader.lines() {
        let line = line?;
        let has_pattern = line.contains("pitch accent (T");
        if !has_pattern && !line.contains("\"other\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        let Some(word) = v.get("word").and_then(|w| w.as_str()) else { continue };
        let ety = v.get("etymology_number").and_then(serde_json::Value::as_i64).unwrap_or(0);
        let mut patterns: Vec<String> = Vec::new();
        for sense in v.get("senses").and_then(|s| s.as_array()).into_iter().flatten() {
            for c in sense.get("categories").and_then(|c| c.as_array()).into_iter().flatten() {
                if let Some(name) = c.get("name").and_then(|n| n.as_str())
                    && name.ends_with(" pitch accent (Tōkyō)")
                    && !patterns.iter().any(|p| p == name)
                {
                    patterns.push(name.to_owned());
                }
            }
        }
        let mut readings: Vec<String> = Vec::new();
        for s in v.get("sounds").and_then(|s| s.as_array()).into_iter().flatten() {
            if let Some(other) = s.get("other").and_then(|o| o.as_str())
                && !other.starts_with('[')
            {
                let r = sound_key(&clean_reading(other));
                if !r.is_empty() && !readings.contains(&r) {
                    readings.push(r);
                }
            }
        }
        if word.chars().all(is_kana) && readings.is_empty() {
            readings.push(sound_key(&clean_reading(word)));
        }
        if patterns.is_empty() && readings.is_empty() {
            continue;
        }
        let group = groups.entry((word.to_owned(), ety)).or_default();
        for p in patterns {
            if !group.0.contains(&p) {
                group.0.push(p);
            }
        }
        for r in readings {
            if !group.1.contains(&r) {
                group.1.push(r);
            }
        }
    }
    let mut table = Table::new();
    for ((word, _), (patterns, readings)) in groups {
        let ([pattern], [reading]) = (patterns.as_slice(), readings.as_slice()) else { continue };
        let Some(accent) = accent_of_pattern(pattern, mora_count(reading)) else { continue };
        let key = (word, reading.clone());
        // Two etymologies of one page read alike that disagree give none.
        match table.get(&key) {
            Some(seen) if seen != &vec![accent] => {
                table.insert(key, Vec::new());
            }
            _ => {
                table.insert(key, vec![accent]);
            }
        }
    }
    table.retain(|_, v| !v.is_empty());
    Ok(table)
}

/// Accents by (page title, reading in hiragana).
pub type Table = HashMap<(String, String), Vec<u8>>;

pub fn read_table(text: impl BufRead) -> Result<Table> {
    let mut table = Table::new();
    for line in text.lines() {
        let line = line?;
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        let mut cols = line.split('\t');
        let (Some(title), Some(reading), Some(acc)) = (cols.next(), cols.next(), cols.next()) else {
            continue;
        };
        let accents: Vec<u8> = acc.split(',').filter_map(|n| n.parse().ok()).collect();
        if !accents.is_empty() {
            table.insert((title.to_owned(), reading.to_owned()), accents);
        }
    }
    Ok(table)
}

/// The accents for the pack: the crawled table when `mitaii-pack
/// fetch-pitch` made one, then the kaikki.org categories for words it lacks.
pub fn load(paths: &Paths) -> Result<Table> {
    let mut table = Table::new();
    let path = paths.raw.join(FILE);
    if path.exists() {
        table = read_table(BufReader::new(fs::File::open(path)?))?;
    } else {
        println!("  no {FILE} (run `mitaii-pack fetch-pitch`): pitch accents from kaikki.org's categories only");
    }
    let kaikki = crate::sources::fetch(paths, KAIKKI_FILE, KAIKKI_URL)?;
    let reader = BufReader::new(flate2::read::GzDecoder::new(fs::File::open(kaikki)?));
    for (key, accents) in read_kaikki_categories(reader)? {
        table.entry(key).or_insert(accents);
    }
    Ok(table)
}

/// The date the table was read, from its header.
pub fn version(paths: &Paths) -> Option<String> {
    let crawled = fs::read_to_string(paths.raw.join(FILE))
        .ok()
        .and_then(|text| text.lines().find_map(|l| l.strip_prefix("# read ")).map(str::to_owned));
    let kaikki = fs::metadata(paths.raw.join(KAIKKI_FILE))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| crate::sources::date_of(d.as_secs() / 86_400));
    match (crawled, kaikki) {
        (Some(c), Some(k)) => Some(format!("pages read {c}; kaikki.org extract {k}")),
        (Some(c), None) => Some(format!("pages read {c}")),
        (None, Some(k)) => Some(format!("kaikki.org extract {k}")),
        (None, None) => None,
    }
}

/// Morae in a reading: small kana (ゃ, ゅ, ょ, ぁ…) join the one before.
pub fn mora_count(reading: &str) -> usize {
    reading
        .chars()
        .filter(|c| !matches!(c, 'ゃ' | 'ゅ' | 'ょ' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'ゎ' | 'ャ' | 'ュ' | 'ョ' | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ヮ'))
        .count()
}

/// Lays the accents over the entries as an `accent` fact ("2", or several:
/// ["0", "2"]). A word's own page decides (食べる, read たべる); a page
/// titled with the reading (たべる) only fills words written in kana, where
/// one kana page may hold several words. Accents beyond the reading's morae
/// are dropped. Returns how many entries got one.
pub fn apply(entries: &mut [Entry], table: &Table) -> usize {
    let mut count = 0;
    for e in entries.iter_mut() {
        if e.pos.first().is_some_and(|p| p == "kanji" || p == "name") {
            continue;
        }
        let Some(reading) = e.reading.as_deref().map(hiragana) else {
            continue;
        };
        let morae = mora_count(&reading);
        let mut found: Option<&Vec<u8>> = None;
        let written: Vec<&str> = std::iter::once(e.headword.as_str())
            .chain(e.forms.iter().flatten().map(String::as_str))
            .filter(|w| w.chars().any(|c| !is_kana(c)))
            .collect();
        let sound = sound_key(&reading);
        let get = |w: &str| table.get(&(w.to_owned(), reading.clone())).or_else(|| table.get(&(w.to_owned(), sound.clone())));
        for w in &written {
            if let Some(acc) = get(w) {
                found = Some(acc);
                break;
            }
        }
        if found.is_none() && written.is_empty() {
            found = get(&e.headword).or_else(|| get(&reading));
        }
        let Some(acc) = found else { continue };
        let acc: Vec<String> = acc
            .iter()
            .filter(|a| usize::from(**a) <= morae)
            .map(u8::to_string)
            .collect();
        if acc.is_empty() {
            continue;
        }
        let info = e.info.get_or_insert_with(Default::default);
        if info.get("accent").is_some() {
            continue;
        }
        let value = if acc.len() == 1 {
            InfoValue::One(acc[0].clone())
        } else {
            InfoValue::Many(acc)
        };
        info.0.push(("accent".into(), value));
        count += 1;
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_accent_of_each_reading_on_a_page() {
        let page = "==Chinese==\n{{zh-pron|m=shēng}}\n==Japanese==\n{{ja-kanjitab}}\n===Etymology 1===\n====Pronunciation====\n{{ja-pron|なま|acc=1|acc_ref=DJR}}\n===Etymology 2===\n{{ja-pron|せい|acc=1|acc_ref=DJR}}\n{{ja-pron|しょう}}\n{{ja-pronunciation-note}}\n==Korean==\n{{ja-pron|いみ|acc=9}}\n";
        assert_eq!(
            parse_page(page),
            vec![
                Pron { reading: "なま".into(), accents: vec![1] },
                Pron { reading: "せい".into(), accents: vec![1] },
            ]
        );
    }

    #[test]
    fn cleans_readings_and_reads_several_accents() {
        let page = "==Japanese==\n{{ja-pron|^きょう|acc=1}}\n{{ja-pron|ご-はん|acc=1}}\n{{ja-pron|1=テレビ|acc=1|acc2=0|a=Ja-terebi.oga}}\n{{ja-pron|とう.きょう|acc=0,2|acc_ref=NHK}}\n";
        let prons = parse_page(page);
        assert_eq!(prons[0], Pron { reading: "きょう".into(), accents: vec![1] });
        assert_eq!(prons[1].reading, "ごはん");
        assert_eq!(prons[2], Pron { reading: "てれび".into(), accents: vec![1, 0] });
        assert_eq!(prons[3].accents, vec![0, 2]);
    }

    #[test]
    fn a_pattern_category_gives_the_accent_only_when_it_fixes_it() {
        assert_eq!(accent_of_pattern("Japanese terms with Heiban pitch accent (Tōkyō)", 4), Some(0));
        assert_eq!(accent_of_pattern("Japanese terms with Atamadaka pitch accent (Tōkyō)", 2), Some(1));
        assert_eq!(accent_of_pattern("Japanese terms with Odaka pitch accent (Tōkyō)", 2), Some(2));
        assert_eq!(accent_of_pattern("Japanese terms with Nakadaka pitch accent (Tōkyō)", 3), Some(2));
        assert_eq!(accent_of_pattern("Japanese terms with Nakadaka pitch accent (Tōkyō)", 4), None);
        assert_eq!(accent_of_pattern("Japanese terms with complex pitch accent (Tōkyō)", 4), None);
        let lines = [
            r#"{"word":"食べる","senses":[{"categories":[{"name":"Japanese terms with Nakadaka pitch accent (Tōkyō)"}]}],"sounds":[{"ipa":"x"},{"other":"たべる"}]}"#,
            // kaikki.org puts 箸's category on the character entry and the reading on the noun.
            r#"{"word":"箸","pos":"character","senses":[{"categories":[{"name":"Japanese terms with Atamadaka pitch accent (Tōkyō)"}]}]}"#,
            r#"{"word":"箸","pos":"noun","senses":[{"glosses":["chopsticks"]}],"sounds":[{"other":"はし"},{"other":"[hàshí]"}]}"#,
            // The pronunciation (せー) rather than the spelling; the category on another part of speech.
            r#"{"word":"性","etymology_number":2,"pos":"noun","senses":[{"glosses":["nature"]}],"sounds":[{"other":"せー"}]}"#,
            r#"{"word":"性","etymology_number":2,"pos":"suffix","senses":[{"categories":[{"name":"Japanese terms with Atamadaka pitch accent (Tōkyō)"}]}],"sounds":[{"other":"せー"}]}"#,
            r#"{"word":"性","etymology_number":1,"pos":"noun","senses":[{"glosses":["sex"]}],"sounds":[{"other":"さが"}]}"#,
            r#"{"word":"橋","senses":[{"categories":[{"name":"Japanese terms with Odaka pitch accent (Tōkyō)"}]}],"sounds":[{"other":"はし"}]}"#,
            r#"{"word":"生","senses":[{"categories":[{"name":"Japanese terms with Atamadaka pitch accent (Tōkyō)"}]}],"sounds":[{"other":"なま"},{"other":"せい"}]}"#,
            r#"{"word":"考える","senses":[{"categories":[{"name":"Japanese terms with Nakadaka pitch accent (Tōkyō)"}]}],"sounds":[{"other":"かんがえる"}]}"#,
            r#"{"word":"テレビ","senses":[{"categories":[{"name":"Japanese terms with Atamadaka pitch accent (Tōkyō)"},{"name":"Japanese terms with Heiban pitch accent (Tōkyō)"}]}]}"#,
            r#"{"word":"すし","senses":[{"categories":[{"name":"Japanese terms with Odaka pitch accent (Tōkyō)"}]}]}"#,
        ]
        .join("\n");
        let table = read_kaikki_categories(lines.as_bytes()).unwrap();
        assert_eq!(table.get(&("食べる".into(), "たべる".into())), Some(&vec![2]));
        assert_eq!(table.get(&("箸".into(), "はし".into())), Some(&vec![1]));
        assert_eq!(table.get(&("橋".into(), "はし".into())), Some(&vec![2]));
        assert_eq!(table.get(&("すし".into(), "すし".into())), Some(&vec![2]));
        assert_eq!(table.get(&("性".into(), sound_key("せい"))), Some(&vec![1]));
        // Two readings, a long nakadaka word, two patterns, no pattern: none.
        assert_eq!(table.len(), 5);
    }

    #[test]
    fn a_stopped_crawl_goes_on_where_it_was() {
        let cont = vec![("gcmcontinue".to_string(), "page|E9A39F|123".to_string()), ("continue".to_string(), "gcmcontinue||".to_string())];
        let state: Vec<String> = cont.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect();
        let text = format!("# head\n食べる\tたべる\t2\n{RESUME}1\t{}\n", state.join("&"));
        let (rows, resume) = resume_state(&text);
        assert_eq!(rows, vec!["食べる\tたべる\t2"]);
        assert_eq!(resume, Some((1, cont)));
        assert_eq!(resume_state("# head\n").1, None);
    }

    #[test]
    fn spelling_and_pronunciation_share_a_sound_key() {
        assert_eq!(sound_key("せい"), sound_key("せー"));
        assert_eq!(sound_key("きょうりょう"), sound_key("きょーりょー"));
        assert_eq!(sound_key("おかあさん"), "おかあさん");
        assert_eq!(sound_key("テレビ"), "てれび");
        assert_ne!(sound_key("かい"), sound_key("かー"));
    }

    #[test]
    fn counts_morae_with_small_kana_joined() {
        assert_eq!(mora_count("きょう"), 2);
        assert_eq!(mora_count("がっこう"), 4);
        assert_eq!(mora_count("ちゃんと"), 3);
    }

    #[test]
    fn lays_accents_over_entries_by_written_form_and_reading() {
        let table = read_table(
            "# test\n食べる\tたべる\t2\n生\tなま\t1\n生\tせい\t1\nかき\tかき\t0\nあめ\tあめ\t1\n雨\tあめ\t1\nテレビ\tてれび\t1,0\n橋\tはし\t2\n".as_bytes(),
        )
        .unwrap();
        let entry = |headword: &str, reading: &str| Entry {
            headword: headword.into(),
            reading: Some(reading.into()),
            pos: vec!["noun".into()],
            ..Default::default()
        };
        let mut entries = vec![
            entry("食べる", "たべる"),
            entry("生", "なま"),
            entry("生", "き"),
            entry("柿", "かき"),
            entry("テレビ", "テレビ"),
            entry("橋", "はし"),
            Entry { pos: vec!["kanji".into()], ..entry("雨", "あめ") },
        ];
        assert_eq!(apply(&mut entries, &table), 4);
        let accent = |i: usize| entries[i].info.as_ref().and_then(|x| x.get("accent")).cloned();
        assert_eq!(accent(0), Some(InfoValue::One("2".into())));
        assert_eq!(accent(1), Some(InfoValue::One("1".into())));
        // No page for 生 read き; the kana page かき is not 柿's.
        assert_eq!(accent(2), None);
        assert_eq!(accent(3), None);
        assert_eq!(accent(4), Some(InfoValue::Many(vec!["1".into(), "0".into()])));
        // 橋 (odaka): the fall comes after its last mora, before a particle.
        assert_eq!(accent(5), Some(InfoValue::One("2".into())));
        assert_eq!(accent(6), None);
    }
}
