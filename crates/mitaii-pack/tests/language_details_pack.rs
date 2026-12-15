//! Wave 7's language details in the built packs (W37): German verbs'
//! principal parts and auxiliaries (LANG-25), Japanese names (LANG-38),
//! Chinese tones as said (LANG-53), measure words and idioms (LANG-56),
//! tidy CC-CEDICT references (DICT-27) and everyday meanings first (DICT-28).
//!
//! Runs on the packs `mitaii-pack` writes to the extension's public folder.
//! Skipped when they are not built, or were built before these facts were
//! added, unless `MITAII_CORPUS_REQUIRE=1` (as in CI).

use mitaii_core::dict::{Entry, InfoValue};
use mitaii_core::engine::Language;
use mitaii_core::lang::Token;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use std::path::PathBuf;

fn required() -> bool {
    std::env::var("MITAII_CORPUS_REQUIRE").is_ok()
}

fn language(lang: &str) -> Option<Language> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/extension/public/packs")
        .join(lang);
    let Ok(pack) = std::fs::read(dir.join("dictionary.pack")) else {
        assert!(!required(), "the {lang} pack is not built");
        eprintln!("skipped: the {lang} pack is not built");
        return None;
    };
    let tokenizer = (lang != "de").then(|| {
        let files: Vec<Vec<u8>> = TOKENIZER_FILES
            .iter()
            .map(|name| std::fs::read(dir.join("tokenizer").join(name)).unwrap())
            .collect();
        Tokenizer::new(TokenizerFiles::from_ordered(files).unwrap()).unwrap()
    });
    Some(Language::new(
        DictionaryPack::from_bytes(pack).unwrap(),
        tokenizer,
    ))
}

fn fact(entry: &Entry, key: &str) -> Vec<String> {
    match entry.info.as_ref().and_then(|i| i.get(key)) {
        Some(InfoValue::One(v)) => vec![v.clone()],
        Some(InfoValue::Many(v)) => v.clone(),
        None => Vec::new(),
    }
}

fn entries(language: &Language, key: &str) -> Vec<Entry> {
    language.entries(&language.pack().ids(key))
}

fn word<'a>(tokens: &'a [Token], text: &str) -> &'a Token {
    tokens.iter().find(|t| t.text == text).unwrap_or_else(|| {
        panic!(
            "no word {text} in {:?}",
            tokens.iter().map(|t| &t.text).collect::<Vec<_>>()
        )
    })
}

/// Skips the checks of a pack built before wave 7, unless they are required.
fn built_with(present: bool, what: &str) -> bool {
    if !present {
        assert!(!required(), "the pack has no {what}");
        eprintln!("skipped: the pack was built without {what}");
    }
    present
}

#[test]
fn german_verbs_carry_their_principal_parts() {
    let Some(de) = language("de") else { return };
    let verb = |w: &str| {
        entries(&de, w)
            .into_iter()
            .find(|e| e.headword == w && e.pos == ["verb"])
            .unwrap_or_else(|| panic!("no verb {w}"))
    };
    let gehen = verb("gehen");
    if !built_with(
        !fact(&gehen, "conjugation").is_empty(),
        "verb conjugation facts",
    ) {
        return;
    }
    assert_eq!(fact(&gehen, "present3"), ["geht"]);
    assert_eq!(fact(&gehen, "past"), ["ging"]);
    assert_eq!(fact(&gehen, "participle"), ["gegangen"]);
    assert_eq!(fact(&gehen, "auxiliary"), ["sein"]);
    assert_eq!(fact(&gehen, "conjugation"), ["strong"]);
    assert_eq!(fact(&verb("fahren"), "auxiliary"), ["haben", "sein"]);
    assert_eq!(fact(&verb("fahren"), "present3"), ["fährt"]);
    assert_eq!(fact(&verb("anrufen"), "past"), ["rief an"]);
    assert_eq!(fact(&verb("machen"), "conjugation"), ["weak"]);
    assert_eq!(fact(&verb("bringen"), "conjugation"), ["mixed"]);
}

#[test]
fn chinese_tones_change_as_said() {
    let Some(zh) = language("zh") else { return };
    let line = "你好，我不是一个人。我们一起去吧。";
    let tokens = zh.analyze(&[line]).remove(0);
    let tones = |text: &str| word(&tokens, text).tones.clone();
    if !built_with(tones("你好").is_some(), "tones (an engine before LANG-53)") {
        return;
    }
    assert_eq!(tones("你好"), Some(vec![2, 3]));
    assert_eq!(word(&tokens, "你好").spoken.as_deref(), Some("ní hǎo"));
    assert_eq!(word(&tokens, "你好").reading.as_deref(), Some("nǐ hǎo"));
    // 不是 may resolve to "bù shì" or CC-CEDICT's neutral "bù shi"; 是 is
    // shì on its own, so 不 is bú either way.
    assert_eq!(tones("不是").unwrap()[0], 2);
    assert!(
        word(&tokens, "不是")
            .spoken
            .as_deref()
            .unwrap()
            .starts_with("bú sh")
    );
    // CC-CEDICT reads 一个 "yi1 ge5": 个 is gè on its own, so 一 is yí.
    let yige = tokens.iter().find(|t| t.text.starts_with("一个")).unwrap();
    assert_eq!(yige.tones.as_ref().unwrap()[0], 2, "{yige:?}");
    assert_eq!(tones("一起"), Some(vec![4, 3]));
    assert_eq!(word(&tokens, "一起").spoken.as_deref(), Some("yì qǐ"));
    // 一个 as a word of its own, before a noun.
    let line = "我们一起买一个东西吧。";
    let tokens = zh.analyze(&[line]).remove(0);
    // CC-CEDICT lists 个's rare gě first; 一 still follows gè.
    assert_eq!(word(&tokens, "一个").spoken.as_deref(), Some("yí ge"));
}

#[test]
fn chinese_nouns_have_measure_words_and_idioms_are_expressions() {
    let Some(zh) = language("zh") else { return };
    let book = entries(&zh, "书")
        .into_iter()
        .find(|e| e.reading.as_deref() == Some("shu1"))
        .unwrap();
    if !built_with(!fact(&book, "measure").is_empty(), "measure words") {
        return;
    }
    assert_eq!(fact(&book, "measure")[0], "本[ben3]");
    assert!(book.senses.iter().all(|s| !s.glosses[0].starts_with("CL:")));
    let film = entries(&zh, "电影").remove(0);
    assert_eq!(fact(&film, "measure")[0], "部[bu4]");
    assert_eq!(film.senses[0].glosses, ["movie; film"]);
    // 一石二鸟 is one word to the segmenter; it is an idiom and an expression.
    let tokens = zh.analyze(&["这真是一石二鸟。"]).remove(0);
    let idiom = word(&tokens, "一石二鸟");
    assert_eq!(idiom.pos.as_deref(), Some("idiom"));
    assert_eq!(
        idiom.expression.as_ref().map(|e| e.text.as_str()),
        Some("一石二鸟")
    );
    // CC-CEDICT's references read as words with pinyin (DICT-27).
    let umbrella = entries(&zh, "打伞").remove(0);
    let gloss_with_bar = entries(&zh, "雨伞")
        .into_iter()
        .chain(entries(&zh, "伞"))
        .chain(std::iter::once(umbrella))
        .flat_map(|e| e.senses)
        .flat_map(|s| s.glosses)
        .find(|g| g.contains('|') && g.contains('['));
    assert_eq!(gloss_with_bar, None);
}

#[test]
fn japanese_names_are_found_and_left_out() {
    let Some(ja) = language("ja") else { return };
    if !built_with(
        !entries(&ja, &format!("{}田中", mitaii_pack::names::NAME_KEY)).is_empty(),
        "JMnedict names",
    ) {
        return;
    }
    let tokens = ja.analyze(&["ジョンさんと翔太くんが来た。"]).remove(0);
    let john = word(&tokens, "ジョンさん");
    assert_eq!(john.pos.as_deref(), Some("name"));
    assert!(john.gloss.as_deref().unwrap().contains("John"), "{john:?}");
    assert_eq!(word(&tokens, "翔太くん").pos.as_deref(), Some("name"));
    // Names never come up as words.
    assert!(entries(&ja, "田中").iter().all(|e| e.pos != ["name"]));
}
