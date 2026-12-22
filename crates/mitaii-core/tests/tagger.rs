//! W57 (LANG-27, LANG-37, LANG-61): the part-of-speech and reading tagger,
//! measured on hand-checked lines run through the real packs, with the tagger
//! off (what the tokeniser and the dictionary order alone give) and on.
//!
//! The files are `tests/tagger/<lang>.txt`: `> line` starts a case, the next
//! line lists `word:answer` pairs separated by spaces. `word` is a token's
//! text, `word@n` its n-th occurrence (from 0). The answer is the part of
//! speech of the entry chosen for German, the reading for Japanese
//! (hiragana) and Chinese (numbered pinyin). A word the tokeniser joined with
//! its neighbour is checked inside the longer word where its reading can be
//! told apart ([`inside`]); otherwise it counts as a miss.
//!
//! Prints a before/after table (`cargo test --test tagger -- --nocapture`)
//! and fails if the tagger makes any language worse. Without the packs it
//! checks nothing, as the corpus test does.

use std::path::PathBuf;

use mitaii_core::engine::Language;
use mitaii_core::lang::Token;
use mitaii_core::lang::tagger::without_tagger;
use mitaii_core::lang::zh::pinyin_marks;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// Where the packs are; `MITAII_PACKS` names another folder (W61), to test a
/// pack before it replaces the one in use.
fn packs() -> PathBuf {
    std::env::var_os("MITAII_PACKS").map_or_else(|| root().join("../../packages/extension/public/packs"), PathBuf::from)
}

fn open(lang: &str) -> Option<Language> {
    let dir = packs().join(lang);
    let pack = DictionaryPack::from_bytes(std::fs::read(dir.join("dictionary.pack")).ok()?).unwrap();
    let tokenizer = if lang == "de" {
        None
    } else {
        let files: Option<Vec<Vec<u8>>> = TOKENIZER_FILES.iter().map(|name| std::fs::read(dir.join("tokenizer").join(name)).ok()).collect();
        Some(Tokenizer::new(TokenizerFiles::from_ordered(files?).unwrap()).unwrap())
    };
    Some(Language::new(pack, tokenizer))
}

struct Case {
    line: String,
    targets: Vec<(String, usize, String)>,
}

fn cases(lang: &str) -> Vec<Case> {
    let text = std::fs::read_to_string(root().join("tests/tagger").join(format!("{lang}.txt"))).unwrap();
    let mut out: Vec<Case> = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        if let Some(rest) = line.strip_prefix('>') {
            out.push(Case { line: rest.trim().to_owned(), targets: Vec::new() });
            continue;
        }
        let case = out.last_mut().expect("a target line before any case");
        for pair in line.split_whitespace() {
            let (word, answer) = pair.split_once(':').expect("word:answer");
            let (word, n) = match word.split_once('@') {
                Some((w, n)) => (w, n.parse().unwrap()),
                None => (word, 0),
            };
            case.targets.push((word.to_owned(), n, answer.to_owned()));
        }
    }
    out
}

fn hiragana(s: &str) -> String {
    s.chars().map(|c| if ('ァ'..='ヶ').contains(&c) { char::from_u32(c as u32 - 0x60).unwrap() } else { c }).collect()
}

/// What the case checks, as the analysis gave it.
fn answer(lang: &str, token: &Token) -> String {
    match lang {
        "de" => token.pos.clone().or_else(|| token.item_key.as_deref().and_then(|k| k.rsplit_once('|')).map(|(_, p)| p.to_owned())).unwrap_or_default(),
        "ja" => hiragana(token.reading.as_deref().unwrap_or("")),
        // The line shows pinyin with tone marks; the files give numbers.
        _ => token.reading.as_deref().unwrap_or("").to_lowercase().replace(' ', ""),
    }
}

/// When the tokeniser joined the word with its neighbour (生ビール, 还有),
/// the reading the learner sees for that part of the longer word: in Chinese
/// the syllable at its place, in Japanese the start of the reading when the
/// word starts the token (生ビール: なま…). None when it cannot be told.
fn inside(lang: &str, tokens: &[Token], word: &str, n: usize) -> Option<String> {
    let t = tokens.iter().filter(|t| t.is_word && t.text.contains(word) && t.text != word).nth(n)?;
    let reading = t.reading.as_deref()?;
    match lang {
        "zh" => {
            let at = t.text.find(word).map(|b| t.text[..b].chars().count())?;
            let syllables: Vec<&str> = reading.split_whitespace().collect();
            (syllables.len() == t.text.chars().count() && word.chars().count() == 1).then(|| syllables[at].to_lowercase())
        }
        "ja" if t.text.starts_with(word) => {
            let reading = hiragana(reading);
            // The reading of the rest, when it is kana (ビール, じゅう…), is cut off the end.
            let rest = &t.text[word.len()..];
            let rest_kana = hiragana(rest);
            (rest.chars().all(|c| ('ぁ'..='ゖ').contains(&c) || ('ァ'..='ヺ').contains(&c) || c == 'ー') && reading.ends_with(&rest_kana))
                .then(|| reading[..reading.len() - rest_kana.len()].to_owned())
        }
        _ => None,
    }
}

/// (right, total, misses) for one run.
fn score(lang: &str, cases: &[Case], analysed: &[Vec<Token>]) -> (usize, usize, Vec<String>) {
    let (mut right, mut total, mut misses) = (0, 0, Vec::new());
    for (case, tokens) in cases.iter().zip(analysed) {
        for (word, n, want) in &case.targets {
            total += 1;
            let got = tokens.iter().filter(|t| t.is_word && &t.text == word).nth(*n).map(|t| answer(lang, t));
            let want = &if lang == "zh" { pinyin_marks(want).to_lowercase() } else { want.clone() };
            match got.or_else(|| inside(lang, tokens, word, *n)) {
                Some(got) if &got == want => right += 1,
                Some(got) => misses.push(format!("{}: {word} = {got}, not {want}", case.line)),
                None => misses.push(format!("{}: {word} is not a word of its own", case.line)),
            }
        }
    }
    (right, total, misses)
}

#[test]
fn the_tagger_makes_no_language_worse() {
    let mut rows = Vec::new();
    for lang in ["de", "ja", "zh"] {
        let Some(engine) = open(lang) else {
            eprintln!("skipped: no {lang} pack");
            continue;
        };
        let cases = cases(lang);
        let lines: Vec<&str> = cases.iter().map(|c| c.line.as_str()).collect();
        let before = without_tagger(|| engine.analyze(&lines));
        let after = engine.analyze(&lines);
        let (b, total, _) = score(lang, &cases, &before);
        let (a, _, misses) = score(lang, &cases, &after);
        // The time the tagger adds, measured on the same lines (it must stay inside the line budget, lib/perf.ts).
        let runs = 20;
        let t0 = std::time::Instant::now();
        for _ in 0..runs {
            without_tagger(|| engine.analyze(&lines));
        }
        let off = t0.elapsed().as_secs_f64() * 1000.0 / (runs * lines.len()) as f64;
        let t1 = std::time::Instant::now();
        for _ in 0..runs {
            engine.analyze(&lines);
        }
        let on = t1.elapsed().as_secs_f64() * 1000.0 / (runs * lines.len()) as f64;
        rows.push(format!("| {lang} | {} | {total} | {b} ({:.0} %) | {a} ({:.0} %) | {off:.3} ms | {on:.3} ms |", cases.len(), 100.0 * b as f64 / total as f64, 100.0 * a as f64 / total as f64));
        for m in &misses {
            eprintln!("{lang} miss: {m}");
        }
        assert!(a >= b, "{lang}: the tagger got {a} of {total} right, {b} without it");
    }
    if !rows.is_empty() {
        eprintln!("| language | lines | words checked | without tagger | with tagger | ms a line, off | ms a line, on |");
        eprintln!("|---|---|---|---|---|---|---|");
        for r in rows {
            eprintln!("{r}");
        }
    }
}

/// W61 (LANG-59): the held-out lines for Chinese characters with several
/// readings (`tests/tagger/zh-polyphones.txt`). `字@n` is the n-th 字 of the
/// line, whether it stands alone or inside a word, and the syllable shown for
/// it is compared, so nothing is lost to where the words are cut.
#[test]
fn chinese_characters_with_several_readings() {
    let Some(engine) = open("zh") else {
        eprintln!("skipped: no zh pack");
        return;
    };
    let cases = cases("zh-polyphones");
    let lines: Vec<&str> = cases.iter().map(|c| c.line.as_str()).collect();
    let syllable = |tokens: &[Token], line: &str, word: &str, n: usize| -> Option<String> {
        let at = line.char_indices().filter(|(i, _)| line[*i..].starts_with(word)).nth(n)?.0;
        let at16 = line[..at].encode_utf16().count() as u32;
        let t = tokens.iter().find(|t| t.start <= at16 && at16 < t.end)?;
        let syllables: Vec<&str> = t.reading.as_deref()?.split_whitespace().collect();
        (syllables.len() == t.text.chars().count()).then(|| syllables[(at16 - t.start) as usize].to_lowercase())
    };
    let measure = |analysed: &[Vec<Token>]| {
        let (mut right, mut total, mut misses) = (0, 0, Vec::new());
        for (case, tokens) in cases.iter().zip(analysed) {
            for (word, n, want) in &case.targets {
                total += 1;
                let want = pinyin_marks(want).to_lowercase();
                let got = syllable(tokens, &case.line, word, *n);
                if got.as_deref() == Some(want.as_str()) {
                    right += 1;
                } else {
                    misses.push(format!("{}: {word} = {}, not {want}", case.line, got.unwrap_or_default()));
                }
            }
        }
        (right, total, misses)
    };
    let (off, total, _) = measure(&without_tagger(|| engine.analyze(&lines)));
    let (on, _, misses) = measure(&engine.analyze(&lines));
    for m in &misses {
        eprintln!("zh polyphone miss: {m}");
    }
    let percent = |n: usize| 100.0 * n as f64 / total as f64;
    eprintln!("zh polyphones, held out: {total} characters, {off} right without context ({:.0} %), {on} with it ({:.0} %)", percent(off), percent(on));
    assert!(on >= off, "context made the readings worse: {on} against {off}");
}
