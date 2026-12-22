//! Real sentences run through the real packs (ENG-12). Rules written against a
//! handful of examples break on sentences nobody thought of; these come from
//! Tatoeba (<https://tatoeba.org>, CC BY 2.0 FR; each line names its author and
//! sentence number) and were drawn by a hash of their number, not chosen.
//!
//! `tests/regression/<lang>.tsv`: 300 sentences for each of the first nine
//! languages and up to 100 for each of the others, with the analysis recorded when the file was last written:
//! `number <tab> author <tab> sentence <tab> analysis`. Nobody checked these
//! analyses: they show what a change to the engine or a pack changes. The
//! test prints every line that reads differently and fails when more than
//! [`DRIFT`] of the words do. After looking at the differences, record again:
//!
//! ```text
//! MITAII_REGRESS_RECORD=1 cargo test -p mitaii-core --test regression
//! ```
//!
//! `tests/regression/<lang>-hand.tsv`: 100 other sentences for the languages
//! with rules of their own since wave 12, every word checked by hand. In place
//! of the analysis stands what is right: `word{lemma|other lemma:pos,pos}`; for
//! Thai the words with spaces between them, `|` between two right cuts and `_`
//! inside a compound. The first line starts with `@` and gives what is right
//! for words that come up often. The share of words that are right must not
//! fall below the one recorded in the file's `# right:` line.
//!
//! As in `corpus.rs`, a missing pack skips the language unless
//! `MITAII_CORPUS_REQUIRE` names it (`1` for all), and `MITAII_PACKS` names another folder of packs.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;

use mitaii_core::engine::Language;
use mitaii_core::lang::Token;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};

const LANGUAGES: [&str; 28] = [
    "de", "ja", "zh", "es", "fr", "ru", "ko", "ar", "th", // 300 sentences each
    // W75 (LANG-62, LANG-57): 100 each.
    "it", "pt", "pl", "uk", "el", "nl", "sv", "tr", "he", "fa", "hi", "ur", "id", "vi", "lo", "km", "my", "bo", "yue",
];
const BY_HAND: [&str; 6] = ["es", "fr", "ru", "ko", "ar", "th"];
/// Share of words that may read differently before the test fails.
const DRIFT: f64 = 0.02;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn recording() -> bool {
    std::env::var_os("MITAII_REGRESS_RECORD").is_some()
}

fn open(lang: &str) -> Option<Language> {
    let packs = std::env::var_os("MITAII_PACKS").map_or_else(|| root().join("../../packages/extension/public/packs"), PathBuf::from);
    let dir = packs.join(lang);
    let pack = DictionaryPack::from_bytes(std::fs::read(dir.join("dictionary.pack")).ok()?).unwrap();
    let files: Option<Vec<Vec<u8>>> = TOKENIZER_FILES.iter().map(|name| std::fs::read(dir.join("tokenizer").join(name)).ok()).collect();
    if files.is_none() && matches!(lang, "ja" | "zh") {
        return None;
    }
    let tokenizer = files.map(|f| Tokenizer::new(TokenizerFiles::from_ordered(f).unwrap()).unwrap());
    Some(Language::new(pack, tokenizer))
}

/// The languages whose packs are here; panics on a missing one when they are required.
fn each(langs: &[&'static str], mut check: impl FnMut(&'static str, &Language)) {
    let required = std::env::var("MITAII_CORPUS_REQUIRE").unwrap_or_default();
    for &lang in langs {
        match open(lang) {
            Some(language) => check(lang, &language),
            None if required == "1" || required.split_whitespace().any(|l| l == lang) => panic!("no {lang} pack"),
            None => eprintln!("{lang}: no pack, skipped"),
        }
    }
}

/// One word as recorded: `text{lemma/pos/form}`, without the parts that say nothing new.
fn word(t: &Token) -> String {
    let lemma = t.lemma.as_deref().filter(|l| *l != t.text).unwrap_or("");
    let form = t.form.as_ref().and_then(|f| f.first()).map_or("", String::as_str);
    let inner = format!("{lemma}/{}/{form}", t.pos.as_deref().unwrap_or(""));
    format!("{}{{{}}}", t.text, inner.trim_end_matches('/'))
}

fn describe(tokens: &[Token]) -> String {
    tokens.iter().filter(|t| t.is_word).map(word).collect::<Vec<_>>().join(" ")
}

#[test]
fn real_sentences_read_as_recorded() {
    let mut failed = Vec::new();
    each(&LANGUAGES, |lang, language| {
        let path = root().join(format!("tests/regression/{lang}.tsv"));
        let text = std::fs::read_to_string(&path).unwrap();
        let rows: Vec<Vec<&str>> = text.lines().filter(|l| !l.starts_with('#')).map(|l| l.split('\t').collect()).collect();
        let lines: Vec<&str> = rows.iter().map(|r| r[2]).collect();
        let now: Vec<String> = language.analyze(&lines).iter().map(|t| describe(t)).collect();
        if recording() {
            let mut out: String = text.lines().filter(|l| l.starts_with('#')).map(|l| format!("{l}\n")).collect();
            for (row, now) in rows.iter().zip(&now) {
                out += &format!("{}\t{}\t{}\t{now}\n", row[0], row[1], row[2]);
            }
            std::fs::write(&path, out).unwrap();
            return;
        }
        let (mut words, mut changed) = (0, 0);
        for (row, now) in rows.iter().zip(&now) {
            let was = row.get(3).copied().unwrap_or("");
            let (a, b): (Vec<&str>, Vec<&str>) = (was.split(' ').collect(), now.split(' ').collect());
            words += a.len();
            if was != now {
                let gone: Vec<&&str> = a.iter().filter(|w| !b.contains(w)).collect();
                let new: Vec<&&str> = b.iter().filter(|w| !a.contains(w)).collect();
                changed += gone.len().max(new.len()).max(1);
                println!("{lang} {}: {}\n    was {gone:?}\n    now {new:?}", row[0], row[2]);
            }
        }
        let share = f64::from(changed as u32) / f64::from(words as u32);
        println!("{lang}: {changed} of {words} words read differently ({:.1} %)", share * 100.0);
        if share > DRIFT {
            failed.push(format!("{lang}: {changed} of {words}"));
        }
    });
    assert!(failed.is_empty(), "more words read differently than expected; look at them, then record again: {failed:?}");
}

/// The recorded analyses do not hold romanisation, marks and tones; when they get lost on the way, no word
/// reads differently. So the share of words that have them is measured here, for words of the dictionary.
#[test]
fn words_keep_their_romanisation_and_tones() {
    each(&["ru", "ko", "ar", "th"], |lang, language| {
        let text = std::fs::read_to_string(root().join(format!("tests/regression/{lang}.tsv"))).unwrap();
        let lines: Vec<&str> = text.lines().filter(|l| !l.starts_with('#')).filter_map(|l| l.split('\t').nth(2)).collect();
        let tokens: Vec<Token> = language.analyze(&lines).into_iter().flatten().filter(|t| t.is_word && t.pos.is_some()).collect();
        let share = |has: fn(&Token) -> bool| tokens.iter().filter(|t| has(t)).count() as f64 / tokens.len() as f64;
        let (roman, marked, tones) = (share(|t| t.roman.is_some()), share(|t| t.marked.is_some()), share(|t| t.tones.is_some()));
        println!("{lang}: romanised {:.1} %, marked {:.1} %, tones {:.1} %", roman * 100.0, marked * 100.0, tones * 100.0);
        // Packs before wave 12 have no marks, so only what every pack has is asked for there.
        assert!(roman > 0.9, "{lang}: only {:.1} % of the words are romanised", roman * 100.0);
        if language.pack().grammar().is_some() {
            assert!(lang == "ko" || lang == "th" || marked > 0.5, "{lang}: marks on {:.1} %", marked * 100.0);
            assert!(lang != "th" || tones > 0.85, "tones on {:.1} %", tones * 100.0);
        }
    });
}

/// Subtitles cut sentences anywhere: "Кто за?" once stopped the engine, because nothing followed the
/// preposition. Every line is run cut after and before each of its words, and alone with a sign at its end.
#[test]
fn no_cut_line_stops_the_engine() {
    each(&LANGUAGES, |lang, language| {
        let text = std::fs::read_to_string(root().join(format!("tests/regression/{lang}.tsv"))).unwrap();
        let mut lines: Vec<String> = vec![String::new(), " ".into(), "?".into(), "...".into(), "\u{301}".into(), "\u{200f}".into()];
        for line in text.lines().filter(|l| !l.starts_with('#')).step_by(3).filter_map(|l| l.split('\t').nth(2)) {
            let edges: Vec<usize> = if line.contains(' ') { line.match_indices(' ').map(|(i, _)| i).collect() } else { line.char_indices().map(|(i, _)| i).step_by(3).collect() };
            for at in edges {
                lines.push(line[..at].to_owned());
                lines.push(format!("{}?", &line[..at]));
                lines.push(line[at..].to_owned());
            }
        }
        let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
        for (line, tokens) in refs.iter().zip(language.analyze(&refs)) {
            assert_eq!(tokens.iter().map(|t| t.text.as_str()).collect::<String>(), *line, "{lang}: tokens must cover the line");
        }
        println!("{lang}: {} cut lines", refs.len());
    });
}

/// What is right for a word: its dictionary forms and parts of speech; empty when anything goes.
#[derive(Clone, Default)]
struct Right {
    lemmas: Vec<String>,
    pos: Vec<String>,
}

fn right(item: &str) -> (String, Right) {
    let Some((word, rest)) = item.split_once('{') else { return (item.to_owned(), Right::default()) };
    let (lemmas, pos) = rest.trim_end_matches('}').split_once(':').unwrap_or((rest.trim_end_matches('}'), ""));
    let list = |s: &str, by: char| s.split(by).filter(|x| !x.is_empty()).map(str::to_owned).collect();
    (word.to_owned(), Right { lemmas: list(lemmas, '|'), pos: list(pos, ',') })
}

/// Spelling differences that do not count: case, marks, ё, the shape of an apostrophe or alef.
fn plain(lang: &str, s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| !(lang == "ru" && *c == '\u{301}') && !(lang == "ar" && matches!(c, '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{640}')))
        .map(|c| match c {
            '’' => '\'',
            'ё' if lang == "ru" => 'е',
            'أ' | 'إ' | 'آ' | 'ٱ' if lang == "ar" => 'ا',
            c => c,
        })
        .collect()
}

fn utf16(s: &str) -> Vec<u16> {
    s.replace('’', "'").encode_utf16().collect()
}

fn find(hay: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    (from..=hay.len().checked_sub(needle.len())?).find(|&i| hay[i..].starts_with(needle))
}

/// Whether the words of a Thai line are cut as `item` says (`a_b|ab`).
fn cut_right(item: &str, line: &[u16], at: &mut usize, tokens: &[Token]) -> bool {
    let ways: Vec<Vec<&str>> = item.split('|').map(|w| w.split('_').collect()).collect();
    let whole = utf16(&ways[0].concat());
    let start = find(line, &whole, *at).unwrap_or_else(|| panic!("{item} is not in the line"));
    let end = start + whole.len();
    *at = end;
    let edges: BTreeSet<usize> = tokens.iter().flat_map(|t| [t.start as usize, t.end as usize]).collect();
    let inner: BTreeSet<usize> = edges.iter().copied().filter(|&e| start < e && e < end).collect();
    edges.contains(&start)
        && edges.contains(&end)
        && ways.iter().any(|way| {
            let mut cuts = BTreeSet::new();
            let mut p = start;
            for piece in &way[..way.len() - 1] {
                p += utf16(piece).len();
                cuts.insert(p);
            }
            cuts == inner
        })
}

fn word_right(lang: &str, item: &str, often: &HashMap<String, Right>, line: &[u16], at: &mut usize, tokens: &[Token]) -> bool {
    let (word, mut want) = right(item);
    if want.lemmas.is_empty() && want.pos.is_empty() {
        if let Some(r) = often.get(&word).or_else(|| often.get(&word.to_lowercase())) {
            want = r.clone();
        }
    }
    if want.lemmas.is_empty() {
        want.lemmas.push(word.clone());
    }
    let needle = utf16(&word);
    let start = find(line, &needle, *at).unwrap_or_else(|| panic!("{lang}: {word} is not in the line"));
    let end = start + needle.len();
    *at = end;
    let is = |lemma: &str| want.lemmas.iter().any(|l| plain(lang, l) == plain(lang, lemma));
    tokens.iter().filter(|t| t.is_word && (t.start as usize) < end && (t.end as usize) > start).any(|t| {
        let whole = t.start as usize <= start && t.end as usize >= end;
        let pos = want.pos.is_empty() || t.pos.as_ref().map_or(want.pos.iter().any(|p| p == "name"), |p| want.pos.contains(p));
        (whole && pos && is(t.lemma.as_deref().unwrap_or(&t.text))) || (word.contains('-') && t.expression.as_ref().is_some_and(|e| is(&e.lemma)))
    })
}

#[test]
fn hand_checked_words_stay_right() {
    let mut failed = Vec::new();
    each(&BY_HAND, |lang, language| {
        let path = root().join(format!("tests/regression/{lang}-hand.tsv"));
        let text = std::fs::read_to_string(&path).unwrap();
        let often: HashMap<String, Right> = text
            .lines()
            .find_map(|l| l.strip_prefix("@ "))
            .map(|l| l.split_whitespace().map(|s| right(&s.replacen('=', "", 1))).collect())
            .unwrap_or_default();
        let rows: Vec<Vec<&str>> = text.lines().filter(|l| !l.starts_with(['#', '@'])).map(|l| l.split('\t').collect()).collect();
        let lines: Vec<&str> = rows.iter().map(|r| r[2]).collect();
        let (mut good, mut all) = (0, 0);
        for (row, tokens) in rows.iter().zip(language.analyze(&lines)) {
            let line = utf16(row[2]);
            let mut at = 0;
            for item in row[3].split_whitespace() {
                all += 1;
                let ok = if lang == "th" { cut_right(item, &line, &mut at, &tokens) } else { word_right(lang, item, &often, &line, &mut at, &tokens) };
                if ok {
                    good += 1;
                } else {
                    println!("{lang} {}: {item} in {} — {}", row[0], row[2], describe(&tokens));
                }
            }
        }
        println!("{lang}: {good} of {all} words right ({:.1} %)", 100.0 * f64::from(good) / f64::from(all));
        let recorded: Option<i32> = text.lines().find_map(|l| l.strip_prefix("# right: ")).and_then(|l| l.split(' ').next()?.parse().ok());
        if recording() {
            let line = format!("# right: {good} of {all}\n");
            let rest: String = text.lines().filter(|l| !l.starts_with("# right: ")).map(|l| format!("{l}\n")).collect();
            std::fs::write(&path, line + &rest).unwrap();
        } else if recorded.is_some_and(|r| good < r) {
            failed.push(format!("{lang}: {good} right, {} before", recorded.unwrap()));
        }
    });
    assert!(failed.is_empty(), "{failed:?}");
}
