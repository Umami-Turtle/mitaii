//! KANJIDIC2 in the built Japanese pack (DICT-04): every school kanji has
//! its entry under its kanji key, with readings, meanings and facts, and the
//! Japanese analyser never hands one out as a word.
//!
//! Runs on the pack `mitaii-pack` writes to the extension's public folder.
//! Skipped when it is not built, unless `MITAII_CORPUS_REQUIRE=1` (as in CI).

use mitaii_core::dict::{Entry, InfoValue};
use mitaii_core::engine::Language;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use mitaii_pack::kanjidic::KEY_PREFIX;
use std::path::PathBuf;

fn japanese() -> Option<Language> {
    let dir =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs/ja");
    let Ok(pack) = std::fs::read(dir.join("dictionary.pack")) else {
        assert!(
            std::env::var("MITAII_CORPUS_REQUIRE").is_err(),
            "the Japanese pack is not built"
        );
        eprintln!("skipped: the Japanese pack is not built");
        return None;
    };
    let files: Vec<Vec<u8>> = TOKENIZER_FILES
        .iter()
        .map(|name| std::fs::read(dir.join("tokenizer").join(name)).unwrap())
        .collect();
    let tokenizer = Tokenizer::new(TokenizerFiles::from_ordered(files).unwrap()).unwrap();
    Some(Language::new(
        DictionaryPack::from_bytes(pack).unwrap(),
        Some(tokenizer),
    ))
}

fn kanji(language: &Language, c: char) -> Option<Entry> {
    let ids = language.pack().ids(&format!("{KEY_PREFIX}{c}"));
    language
        .entries(&ids)
        .into_iter()
        .find(|e| e.pos == ["kanji"])
}

fn text(entry: &Entry, key: &str) -> Vec<String> {
    match entry.info.as_ref().and_then(|i| i.get(key)) {
        Some(InfoValue::One(v)) => vec![v.clone()],
        Some(InfoValue::Many(v)) => v.clone(),
        None => Vec::new(),
    }
}

#[test]
fn the_japanese_pack_carries_kanjidic() {
    let Some(ja) = japanese() else { return };
    if kanji(&ja, '語').is_none() {
        // A pack built before KANJIDIC was added.
        assert!(
            std::env::var("MITAII_CORPUS_REQUIRE").is_err(),
            "the Japanese pack has no KANJIDIC entries"
        );
        eprintln!("skipped: the Japanese pack was built without KANJIDIC");
        return;
    }
    let go = kanji(&ja, '語').unwrap();
    assert!(
        go.senses[0].glosses.iter().any(|g| g == "word"),
        "{:?}",
        go.senses
    );
    assert!(text(&go, "on").contains(&"ゴ".to_string()));
    assert!(text(&go, "kun").contains(&"かた.る".to_string()));
    assert_eq!(text(&go, "strokes"), ["14"]);
    assert_eq!(text(&go, "grade"), ["2"]);
    assert!(!text(&go, "meanings-fr").is_empty());

    // Every kanji of the first school year has an entry with a reading and an English meaning.
    let first_year = "一右雨円王音下火花貝学気九休玉金空月犬見五口校左三山子四糸字耳七車手十出女小上森人水正生青夕石赤千川先早草足村大男竹中虫町天田土二日入年白八百文木本名目立力林六";
    for c in first_year.chars() {
        let e = kanji(&ja, c).unwrap_or_else(|| panic!("no KANJIDIC entry for {c}"));
        assert_eq!(text(&e, "grade"), ["1"], "{c}");
        assert!(
            !e.senses.is_empty() && !(text(&e, "on").is_empty() && text(&e, "kun").is_empty()),
            "{c}"
        );
    }

    // Analysis and lookups at a cursor still find words only.
    for tokens in ja.analyze(&["日本語を話す", "一"]) {
        for t in tokens.iter().filter(|t| t.is_word) {
            let entries = ja.entries(t.entry_ids.as_deref().unwrap_or_default());
            assert!(entries.iter().all(|e| e.pos != ["kanji"]), "{}", t.text);
        }
    }
    let at = ja.lookup_at("語る", 0).unwrap();
    assert!(at.entries.iter().all(|e| e.pos != ["kanji"]));
}
