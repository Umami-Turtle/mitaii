//! The tokeniser, run on the real Lindera dictionaries, must give what the
//! analysers' tests assume. The fixture was recorded from `lindera-wasm`, the
//! tokeniser the TypeScript implementation used.
//!
//! The dictionaries are fetched by `mitaii-pack` and are not in the
//! repository; without them these tests pass without checking anything.

use std::path::PathBuf;

use mitaii_core::lang::ja::morpheme_from_ipadic;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};

fn tokenizer(lang: &str) -> Option<Tokenizer> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/extension/public/packs")
        .join(lang)
        .join("tokenizer");
    let files: Option<Vec<Vec<u8>>> = TOKENIZER_FILES
        .iter()
        .map(|name| std::fs::read(dir.join(name)).ok())
        .collect();
    let Some(files) = files else {
        eprintln!("skipped: no {lang} tokeniser files in {}", dir.display());
        return None;
    };
    Some(Tokenizer::new(TokenizerFiles::from_ordered(files).unwrap()).unwrap())
}

fn fixtures() -> serde_json::Value {
    serde_json::from_str(include_str!("fixtures/morphemes.json")).unwrap()
}

#[test]
fn japanese_morphemes_match_the_recorded_ones() {
    let Some(tokenizer) = tokenizer("ja") else {
        return;
    };
    for (line, recorded) in fixtures()["ja"].as_object().unwrap() {
        let expected: Vec<_> = recorded
            .as_array()
            .unwrap()
            .iter()
            .map(|m| {
                let fields: Vec<&str> = m
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|f| f.as_str().unwrap())
                    .collect();
                morpheme_from_ipadic(fields[0], fields[1..].iter().copied())
            })
            .collect();
        assert_eq!(tokenizer.morphemes(line), expected, "{line}");
    }
}

#[test]
fn chinese_segments_match_the_recorded_ones() {
    let Some(tokenizer) = tokenizer("zh") else {
        return;
    };
    for (line, recorded) in fixtures()["zh"].as_object().unwrap() {
        let expected: Vec<&str> = recorded
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_str().unwrap())
            .collect();
        assert_eq!(tokenizer.segment(line), expected, "{line}");
    }
}

#[test]
fn rejects_files_that_are_not_a_dictionary() {
    assert!(TokenizerFiles::from_ordered(vec![vec![1, 2, 3]]).is_err());
    let junk =
        TokenizerFiles::from_ordered(TOKENIZER_FILES.iter().map(|_| vec![1, 2, 3]).collect())
            .unwrap();
    assert!(Tokenizer::new(junk).is_err());
}

/// Machine-translated captions put spaces inside sentences, and the tokeniser
/// drops them. These lines, from a real YouTube track, once made the analyser
/// join an ending to a verb across the space and then cut the line in the
/// middle of a character.
#[test]
fn japanese_words_are_not_joined_across_spaces() {
    let Some(tokenizer) = tokenizer("ja") else {
        return;
    };
    let dict = mitaii_core::dict::MemoryDictionary::default();
    for line in [
        "でも、 ちょっとだけコンピューターを見てみ ましょう 。 日付をもう一度言ってください、",
        "入国管理局に電話して滞在許可の延長をリクエストしてもらえ ますか ？一人は",
        "流行のレストランには間に合わ ないと思います。",
        "皆様からのコメントをお待ちしており ます",
    ] {
        let tokens =
            &mitaii_core::lang::ja::analyze(&[line], &|l| tokenizer.morphemes(l), &dict)[0];
        let rebuilt: String = tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(rebuilt, line, "the tokens must cover the line exactly");
        assert!(
            tokens.iter().all(|t| !t.is_word || !t.text.contains(' ')),
            "{line}: a word spans a space"
        );
        let utf16: Vec<u16> = line.encode_utf16().collect();
        for t in tokens {
            assert_eq!(
                String::from_utf16(&utf16[t.start as usize..t.end as usize]).unwrap(),
                t.text
            );
        }
    }
}
