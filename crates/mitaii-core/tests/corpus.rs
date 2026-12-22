//! The tokeniser corpus: real subtitle-style sentences per language with the
//! analysis they must get, run on the real language packs. Parser mistakes
//! are what learners notice first, so every fixed mistake belongs here.
//!
//! The files are `tests/corpus/<lang>.txt`:
//!
//! ```text
//! # A comment.
//! > Ich rufe dich morgen an.
//! Ich rufe{anrufen} dich morgen an{anrufen}
//! + auf jeden Fall
//! = Haustür: Haus Tür
//! ? Ich [rufe] dich morgen an. => rufen
//! ~ Kowalski:name
//! ```
//!
//! `>` starts a case with its line. The next line lists the line's words
//! (punctuation and spaces left out) separated by single spaces; `{…}` after
//! a word also checks its dictionary form. `+` lines list the multi-word
//! expressions the line must have, by dictionary form, and no others. `=`
//! lines check a compound's parts, which must each have a knowledge item. `?`
//! lines check a lookup at the cursor (the `[`): the text found, and the
//! headword of the best entry. A `~` line lists the words left out of
//! comprehension figures (KNOW-18) with their class (`name`, `number`,
//! `interjection`, `junk`), and no others; `~` alone says there are none.
//! Cases without a `~` line do not check classes. An `@` line gives the start
//! of a word's short meaning (`@ habe: to have`). A case written `>!` is a known mistake: it is
//! reported but does not fail, and is reported again once it passes.
//!
//! The packs are built by `mitaii-pack` and are not in the repository;
//! without them these tests pass without checking anything, unless
//! `MITAII_CORPUS_REQUIRE` names the language (CI: `de ja zh`; `1` for all), which makes a missing pack a
//! failure. Set
//! `MITAII_CORPUS_PRINT=1` to print what the analysers produce, in the
//! corpus format.

use std::path::{Path, PathBuf};

use mitaii_core::engine::Language;
use mitaii_core::knowledge::classify_line;
use mitaii_core::lang::Token;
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
    let pack = std::fs::read(dir.join("dictionary.pack")).ok()?;
    let pack = DictionaryPack::from_bytes(pack).unwrap();
    let tokenizer = if !matches!(lang, "ja" | "zh") {
        None
    } else {
        let files: Option<Vec<Vec<u8>>> = TOKENIZER_FILES
            .iter()
            .map(|name| std::fs::read(dir.join("tokenizer").join(name)).ok())
            .collect();
        Some(Tokenizer::new(TokenizerFiles::from_ordered(files?).unwrap()).unwrap())
    };
    Some(Language::new(pack, tokenizer))
}

#[derive(Debug, Default)]
struct Case {
    at: usize,
    line: String,
    known_mistake: bool,
    words: Option<String>,
    expressions: Vec<String>,
    compounds: Vec<String>,
    meanings: Vec<String>,
    lookups: Vec<String>,
    classes: Option<String>,
}

fn parse(path: &Path) -> Vec<Case> {
    let text = std::fs::read_to_string(path).unwrap();
    let mut cases: Vec<Case> = Vec::new();
    for (n, raw) in text.lines().enumerate() {
        let line = raw.trim_end();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix(">!") {
            cases.push(Case {
                at: n + 1,
                line: rest.trim().to_owned(),
                known_mistake: true,
                ..Default::default()
            });
        } else if let Some(rest) = line.strip_prefix('>') {
            cases.push(Case {
                at: n + 1,
                line: rest.trim().to_owned(),
                ..Default::default()
            });
        } else {
            let case = cases
                .last_mut()
                .unwrap_or_else(|| panic!("{}:{}: no case started", path.display(), n + 1));
            if let Some(rest) = line.strip_prefix('+') {
                case.expressions.push(rest.trim().to_owned());
            } else if let Some(rest) = line.strip_prefix('=') {
                case.compounds.push(rest.trim().to_owned());
            } else if let Some(rest) = line.strip_prefix('?') {
                case.lookups.push(rest.trim().to_owned());
            } else if let Some(rest) = line.strip_prefix('@') {
                case.meanings.push(rest.trim().to_owned());
            } else if let Some(rest) = line.strip_prefix('~') {
                case.classes = Some(rest.trim().to_owned());
            } else {
                assert!(
                    case.words.is_none(),
                    "{}:{}: two word lines",
                    path.display(),
                    n + 1
                );
                case.words = Some(line.to_owned());
            }
        }
    }
    cases
}

/// The words of an analysed line in the corpus format, each with its
/// dictionary form when that differs from the text.
fn describe(tokens: &[Token]) -> String {
    tokens
        .iter()
        .filter(|t| t.is_word)
        .map(|t| match t.lemma.as_deref() {
            Some(lemma) if lemma != t.text => format!("{}{{{lemma}}}", t.text),
            _ => t.text.clone(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The words left out of comprehension figures, as `word:class`.
fn classes(tokens: &[Token]) -> String {
    tokens
        .iter()
        .zip(classify_line(tokens))
        .filter_map(|(t, c)| c.map(|c| format!("{}:{}", t.text, format!("{c:?}").to_lowercase())))
        .collect::<Vec<_>>()
        .join(" ")
}

fn expressions(tokens: &[Token]) -> Vec<String> {
    let mut out: Vec<(u32, String)> = Vec::new();
    for e in tokens.iter().filter_map(|t| t.expression.as_ref()) {
        if !out.iter().any(|(start, _)| *start == e.start) {
            out.push((e.start, e.lemma.clone()));
        }
    }
    out.into_iter().map(|(_, l)| l).collect()
}

/// What is wrong with the words, or `None`.
fn check_words(expected: &str, tokens: &[Token]) -> Option<String> {
    let words: Vec<&Token> = tokens.iter().filter(|t| t.is_word).collect();
    let wanted: Vec<&str> = expected.split(' ').collect();
    let texts = |w: &[&Token]| w.iter().map(|t| t.text.clone()).collect::<Vec<_>>();
    let wanted_texts: Vec<String> = wanted
        .iter()
        .map(|w| w.split('{').next().unwrap().to_owned())
        .collect();
    if texts(&words) != wanted_texts {
        return Some(format!(
            "words differ:\n    want {expected}\n    got  {}",
            describe(tokens)
        ));
    }
    for (w, t) in wanted.iter().zip(&words) {
        if let Some(lemma) = w.split_once('{').map(|(_, l)| l.trim_end_matches('}'))
            && t.lemma.as_deref() != Some(lemma)
        {
            return Some(format!(
                "{} should be {lemma}, got {:?}\n    got  {}",
                t.text,
                t.lemma,
                describe(tokens)
            ));
        }
    }
    None
}

fn check_compound(spec: &str, tokens: &[Token]) -> Option<String> {
    let (word, parts) = spec
        .split_once(':')
        .expect("a compound needs `word: parts`");
    let Some(t) = tokens.iter().find(|t| t.text == word.trim()) else {
        return Some(format!("compound {spec}: no such word"));
    };
    let got: Vec<String> = t
        .parts
        .iter()
        .flatten()
        .filter(|p| p.item_key.is_some())
        .filter_map(|p| p.lemma.clone())
        .collect();
    let want: Vec<&str> = parts.split_whitespace().collect();
    (got != want).then(|| format!("compound {spec}: got parts {got:?}"))
}

/// W60: `word: start of its short meaning`; `word#2` is its second place in the line.
fn check_meaning(spec: &str, tokens: &[Token]) -> Option<String> {
    let (word, want) = spec.split_once(':').expect("a meaning needs `word: meaning`");
    let (word, nth) = word.split_once('#').map_or((word, 1), |(w, n)| (w, n.parse().unwrap()));
    let got = tokens.iter().filter(|t| t.text == word).nth(nth - 1).and_then(|t| t.gloss.as_deref());
    (!got.is_some_and(|g| g.starts_with(want.trim()))).then(|| format!("meaning {spec}: got {got:?}"))
}

fn check_lookup(language: &Language, spec: &str) -> Option<String> {
    let (text, want) = spec.split_once("=>").expect("a lookup needs `=> headword`");
    let (text, want) = (text.trim(), want.trim());
    let cursor = text.find('[').expect("a lookup needs a [");
    let close = text.find(']').expect("a lookup needs a ]");
    let span = &text[cursor + 1..close];
    let line = text.replace(['[', ']'], "");
    let offset = line[..cursor].encode_utf16().count() as u32;
    let got = language.lookup_at(&line, offset);
    let Some(got) = got else {
        return Some(format!("lookup {spec}: nothing found"));
    };
    let head = got.entries.first().map(|e| e.headword.as_str());
    (got.text != span || head != Some(want)).then(|| {
        format!(
            "lookup {spec}: got [{}] => {:?} ({:?}, {:?})",
            got.text, head, got.lemma, got.reasons
        )
    })
}

fn run(lang: &str) {
    let Some(language) = open(lang) else {
        let required = std::env::var("MITAII_CORPUS_REQUIRE").unwrap_or_default();
        assert!(
            !required.split_whitespace().any(|l| l == "1" || l == lang),
            "no {lang} pack: build the packs first (`bun run packs`)"
        );
        eprintln!("skipped: no {lang} pack");
        return;
    };
    let path = root().join("tests/corpus").join(format!("{lang}.txt"));
    let cases = parse(&path);
    let print = std::env::var_os("MITAII_CORPUS_PRINT").is_some();
    let mut failures = Vec::new();
    let mut known = Vec::new();
    let mut fixed = Vec::new();
    for case in &cases {
        let tokens = language.analyze(&[&case.line]).remove(0);
        if print {
            println!("> {}\n{}", case.line, describe(&tokens));
            for e in expressions(&tokens) {
                println!("+ {e}");
            }
            for t in tokens
                .iter()
                .filter(|t| t.parts.iter().flatten().any(|p| p.item_key.is_some()))
            {
                let parts: Vec<String> = t
                    .parts
                    .iter()
                    .flatten()
                    .filter_map(|p| p.lemma.clone())
                    .collect();
                println!("= {}: {}", t.text, parts.join(" "));
            }
            println!("~ {}", classes(&tokens));
        }
        let rebuilt: String = tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(
            rebuilt, case.line,
            "{lang}.txt:{}: tokens must cover the line",
            case.at
        );
        let mut problems = Vec::new();
        if let Some(words) = &case.words
            && let Some(p) = check_words(words, &tokens)
        {
            problems.push(p);
        }
        let got = expressions(&tokens);
        if got != case.expressions {
            problems.push(format!(
                "expressions: want {:?}, got {:?}",
                case.expressions, got
            ));
        }
        for spec in &case.compounds {
            problems.extend(check_compound(spec, &tokens));
        }
        for spec in &case.meanings {
            problems.extend(check_meaning(spec, &tokens));
        }
        for spec in &case.lookups {
            problems.extend(check_lookup(&language, spec));
        }
        if let Some(want) = &case.classes {
            let got = classes(&tokens);
            if &got != want {
                problems.push(format!("classes: want {want:?}, got {got:?}"));
            }
        }
        let report = format!(
            "{lang}.txt:{} {}\n  {}",
            case.at,
            case.line,
            problems.join("\n  ")
        );
        match (problems.is_empty(), case.known_mistake) {
            (false, false) => failures.push(report),
            (false, true) => known.push(report),
            (true, true) => fixed.push(format!("{lang}.txt:{} {}", case.at, case.line)),
            (true, false) => {}
        }
    }
    for k in &known {
        eprintln!("known mistake: {k}");
    }
    for f in &fixed {
        eprintln!("now right, remove the `!`: {f}");
    }
    eprintln!(
        "{lang}: {} cases, {} known mistakes, {} failures",
        cases.len(),
        known.len(),
        failures.len()
    );
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}

#[test]
fn german_corpus() {
    run("de");
}

#[test]
fn japanese_corpus() {
    run("ja");
}

#[test]
fn chinese_corpus() {
    run("zh");
}

// W62: the languages with rules of their own, on packs built from wave 12 on.

#[test]
fn spanish_corpus() {
    run("es");
}

#[test]
fn french_corpus() {
    run("fr");
}

#[test]
fn russian_corpus() {
    run("ru");
}

#[test]
fn korean_corpus() {
    run("ko");
}

#[test]
fn arabic_corpus() {
    run("ar");
}

#[test]
fn thai_corpus() {
    run("th");
}
