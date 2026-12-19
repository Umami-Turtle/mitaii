//! Dictionary search (DICT-18) over packs: ranking per language, wildcards,
//! readings, romaji, pinyin and meanings. Small packs are built here; the
//! real packs (when built in the extension's public folder) are searched too,
//! with timings printed (`cargo test --release -p mitaii-pack --test
//! search_pack -- --nocapture`).

use mitaii_core::dict::{Entry, PackManifest, Sense};
use mitaii_core::engine::Language;
use mitaii_core::pack::DictionaryPack;
use mitaii_core::search::{How, SearchResult};
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use mitaii_pack::write::{PackOptions, build_pack};
use std::path::PathBuf;
use std::time::Instant;

fn entry(headword: &str, reading: Option<&str>, pos: &str, senses: &[&[&str]], keys: &[&str], freq: Option<u32>) -> Entry {
    Entry {
        headword: headword.into(),
        reading: reading.map(Into::into),
        pos: vec![pos.into()],
        senses: senses
            .iter()
            .map(|g| Sense {
                glosses: g.iter().map(|s| (*s).to_owned()).collect(),
                tags: None,
            })
            .collect(),
        keys: keys.iter().map(|k| (*k).to_owned()).collect(),
        freq,
        ..Default::default()
    }
}

fn pack(lang: &str, entries: &[Entry]) -> Language {
    let manifest = PackManifest {
        lang: lang.into(),
        version: "test".into(),
        gloss_lang: "en".into(),
        entry_count: entries.len() as u32,
        entries: "dictionary.pack".into(),
        ..Default::default()
    };
    let (bytes, _) = build_pack(manifest, entries, PackOptions::default());
    Language::new(DictionaryPack::from_bytes(bytes).unwrap(), None)
}

fn heads(language: &Language, result: &SearchResult) -> Vec<String> {
    result.hits.iter().map(|h| language.entries(&[h.id])[0].headword.clone()).collect()
}

fn japanese() -> Language {
    pack(
        "ja",
        &[
            entry("橋", Some("はし"), "noun", &[&["bridge"]], &["橋", "はし"], Some(900)),
            entry("箸", Some("はし"), "noun", &[&["chopsticks"]], &["箸", "はし"], Some(3000)),
            entry("端", Some("はし"), "noun", &[&["end", "edge"]], &["端", "はし"], Some(1500)),
            entry("走る", Some("はしる"), "verb", &[&["to run"]], &["走る", "はしる"], Some(400)),
            entry("食べる", Some("たべる"), "verb", &[&["to eat"]], &["食べる", "たべる"], Some(200)),
            entry("食べ物", Some("たべもの"), "noun", &[&["food"]], &["食べ物", "たべもの"], Some(800)),
            entry("犬", Some("いぬ"), "noun", &[&["dog (Canis familiaris)"], &["spy"]], &["犬", "いぬ"], Some(1000)),
            entry("狛犬", Some("こまいぬ"), "noun", &[&["guardian lion-dogs at a Shinto shrine"]], &["狛犬", "こまいぬ"], Some(30000)),
            entry("ホットドッグ", Some("ホットドッグ"), "noun", &[&["hot dog"]], &["ホットドッグ"], Some(20000)),
            entry("コーヒー", Some("コーヒー"), "noun", &[&["coffee"]], &["コーヒー"], Some(700)),
            entry("田中", Some("たなか"), "name", &[&["Tanaka"]], &["田中", "たなか"], None),
            entry("犬", None, "kanji", &[&["dog"]], &["\u{1}kanji:犬"], None),
        ],
    )
}

#[test]
fn japanese_by_word_reading_romaji_and_wildcard() {
    let ja = japanese();
    // A reading lists every word read that way, the commonest first.
    let r = ja.search("はし", 10, None);
    assert_eq!(heads(&ja, &r)[..4], ["橋", "端", "箸", "走る"]);
    assert!(r.hits[0].exact && r.hits[0].how == How::Reading);
    assert!(!r.hits[3].exact, "はしる only starts with はし");
    // Katakana finds hiragana readings and the other way round.
    assert_eq!(heads(&ja, &ja.search("ハシ", 10, None))[0], "橋");
    assert_eq!(heads(&ja, &ja.search("こーひー", 10, None)), ["コーヒー"]);
    // Romaji, as typed on any keyboard.
    let r = ja.search("taberu", 10, None);
    assert_eq!(heads(&ja, &r)[0], "食べる");
    assert_eq!(r.hits[0].how, How::Romaji);
    assert_eq!(heads(&ja, &ja.search("koohii", 10, None)), ["コーヒー"]);
    // Wildcards: `*` any run, `?` one character.
    assert_eq!(heads(&ja, &ja.search("食べ*", 10, None)), ["食べる", "食べ物"]);
    assert_eq!(heads(&ja, &ja.search("た?る", 10, None)), ["食べる"]);
    assert_eq!(heads(&ja, &ja.search("*いぬ", 10, None)), ["犬", "狛犬"]);
    assert!(ja.search("食べ*", 10, None).wildcard);
    // By headword, with the item key the analyser uses (without a tokeniser,
    // the generic one: the real pack's test checks the Japanese key).
    let r = ja.search("食べる", 10, None);
    assert_eq!((r.hits[0].how, r.hits[0].item_key.as_str()), (How::Word, "食べる|verb"));
}

#[test]
fn japanese_by_meaning_whole_gloss_first() {
    let ja = japanese();
    let r = ja.search("dog", 10, None);
    // "dog (Canis familiaris)" is the whole gloss; "hot dog" has it as a word;
    // "lion-dogs" only as the start of a word. The kanji entry is never listed.
    assert_eq!(heads(&ja, &r), ["犬", "ホットドッグ", "狛犬"]);
    assert_eq!((r.hits[0].how, r.hits[0].sense), (How::Meaning, Some(0)));
    assert!(r.hits[0].exact);
    // "to eat" is a whole gloss for "eat" too.
    assert_eq!(heads(&ja, &ja.search("eat", 10, None)), ["食べる"]);
    // Names come after words.
    assert_eq!(heads(&ja, &ja.search("tanaka", 10, None)), ["田中"]);
    // Kana is not looked for in English meanings.
    assert!(ja.search("いぬ", 10, None).hits.iter().all(|h| h.how != How::Meaning));
}

#[test]
fn meanings_come_from_the_learners_gloss_file() {
    let ja = japanese();
    let mut german: Vec<Entry> = (0..12).map(|_| entry("", None, "noun", &[], &[], None)).collect();
    german[6] = entry("犬", None, "noun", &[&["Hund"]], &[], None);
    german[4] = entry("食べる", None, "verb", &[&["essen", "speisen"]], &[], None);
    let de = pack("ja", &german);
    assert_eq!(heads(&ja, &ja.search("Hund", 10, Some(&de))), ["犬"]);
    assert_eq!(heads(&ja, &ja.search("essen", 10, Some(&de))), ["食べる"]);
    assert!(ja.search("dog", 10, Some(&de)).hits.is_empty());
}

#[test]
fn german_case_inflection_prefix_and_meaning() {
    let de = pack(
        "de",
        &[
            entry("Hund", None, "noun", &[&["dog"]], &["Hund", "Hunde", "Hundes"], Some(1200)),
            entry("Hundehütte", None, "noun", &[&["doghouse"]], &["Hundehütte"], Some(40000)),
            entry("Haus", None, "noun", &[&["house"]], &["Haus", "Häuser"], Some(300)),
            entry("hundert", None, "num", &[&["hundred"]], &["hundert"], Some(800)),
            entry("Hand", None, "noun", &[&["hand"]], &["Hand", "Hände"], Some(500)),
            entry("sterben", None, "verb", &[&["to die"]], &["sterben", "starb"], Some(900)),
            entry("die", None, "article", &[&["the"]], &["die"], Some(3)),
        ],
    );
    // Lower case finds the capitalised noun first, then words that start the same.
    assert_eq!(heads(&de, &de.search("hund", 10, None)), ["Hund", "hundert", "Hundehütte"]);
    // An inflected form finds its word, said to be a form.
    let r = de.search("Hunde", 10, None);
    assert_eq!(heads(&de, &r)[0], "Hund");
    assert_eq!((r.hits[0].how, r.hits[0].matched.as_str()), (How::Form, "Hunde"));
    assert_eq!(heads(&de, &de.search("h?nd", 10, None)), ["Hand", "Hund"]);
    // A German word and an English meaning can both match; the word comes first.
    assert_eq!(heads(&de, &de.search("die", 10, None)), ["die", "sterben"]);
    assert_eq!(heads(&de, &de.search("dog", 10, None)), ["Hund", "Hundehütte"]);
}

#[test]
fn chinese_by_pinyin_with_or_without_tones() {
    let zh = pack(
        "zh",
        &[
            entry("你好", Some("ni3 hao3"), "interj", &[&["hello"]], &["你好"], Some(500)),
            entry("妈", Some("ma1"), "noun", &[&["mum"]], &["妈"], Some(800)),
            entry("马", Some("ma3"), "noun", &[&["horse"]], &["马", "馬"], Some(900)),
            entry("吗", Some("ma5"), "particle", &[&["question particle"]], &["吗"], Some(50)),
            entry("马上", Some("ma3 shang4"), "adv", &[&["at once"]], &["马上"], Some(300)),
            entry("什么", Some("shen2 me5"), "pron", &[&["what"]], &["什么"], Some(40)),
            entry("绿", Some("lu:4"), "adj", &[&["green"]], &["绿"], Some(1000)),
        ],
    );
    assert_eq!(heads(&zh, &zh.search("nihao", 10, None)), ["你好"]);
    assert_eq!(heads(&zh, &zh.search("nǐ hǎo", 10, None)), ["你好"]);
    assert_eq!(heads(&zh, &zh.search("ni3hao3", 10, None)), ["你好"]);
    assert!(zh.search("ni2hao3", 10, None).hits.is_empty());
    // Without tones every tone matches, the commonest first; then longer words.
    assert_eq!(heads(&zh, &zh.search("ma", 10, None)), ["吗", "妈", "马", "马上"]);
    assert_eq!(heads(&zh, &zh.search("ma3", 10, None)), ["马", "马上"]);
    assert_eq!(heads(&zh, &zh.search("mǎ", 10, None))[0], "马");
    assert_eq!(heads(&zh, &zh.search("shen2me", 10, None)), ["什么"]);
    assert_eq!(heads(&zh, &zh.search("lü", 10, None)), ["绿"]);
    assert_eq!(heads(&zh, &zh.search("lv4", 10, None)), ["绿"]);
    assert_eq!(heads(&zh, &zh.search("ma*g", 10, None)), ["马上"]);
    assert_eq!(heads(&zh, &zh.search("馬", 10, None)), ["马"]);
    assert_eq!(heads(&zh, &zh.search("horse", 10, None)), ["马"]);
    assert_eq!(zh.search("nihao", 10, None).hits[0].how, How::Pinyin);
}

// ------------------------------------------------------------ real packs

fn real(lang: &str) -> Option<Language> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs").join(lang);
    let Ok(pack) = std::fs::read(dir.join("dictionary.pack")) else {
        eprintln!("skipped: the {lang} pack is not built");
        return None;
    };
    let tokenizer = (lang != "de").then(|| {
        let files: Vec<Vec<u8>> = TOKENIZER_FILES.iter().map(|name| std::fs::read(dir.join("tokenizer").join(name)).unwrap()).collect();
        Tokenizer::new(TokenizerFiles::from_ordered(files).unwrap()).unwrap()
    });
    Some(Language::new(DictionaryPack::from_bytes(pack).unwrap(), tokenizer))
}

fn timed(language: &Language, query: &str) -> (Vec<String>, f64) {
    let start = Instant::now();
    let r = language.search(query, 50, None);
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    let heads = heads(language, &r);
    eprintln!("  {query:>12}: {ms:6.1} ms, {} found, first {:?}", r.total, &heads[..heads.len().min(5)]);
    (heads, ms)
}

#[test]
fn real_packs_answer_quickly_and_well() {
    for lang in ["ja", "de", "zh"] {
        let Some(language) = real(lang) else { continue };
        let start = Instant::now();
        language.prepare_search(None);
        eprintln!("{lang}: {} entries, index built in {:.0} ms ({} KB of meanings)", language.pack().entry_count(), start.elapsed().as_secs_f64() * 1000.0, language.gloss_corpus().size() / 1024);
        let queries: &[&str] = match lang {
            "ja" => &["食べる", "たべる", "taberu", "はし", "た", "食*", "*犬", "た?る", "dog", "eat", "to eat", "a"],
            "de" => &["Hund", "hund", "Hunde", "ha", "h?nd", "*hund", "dog", "house", "die"],
            _ => &["你好", "nihao", "ni3hao3", "nǐ hǎo", "ma", "ma3", "shen2me", "ma*", "horse", "hello"],
        };
        for q in queries {
            let (heads, _) = timed(&language, q);
            match (lang, *q) {
                ("ja", "taberu" | "たべる" | "食べる") => {
                    assert_eq!(heads[0], "食べる");
                    assert_eq!(language.search(q, 5, None).hits[0].item_key, "食べる|たべる");
                }
                ("ja", "はし") => assert_eq!(heads[..3].iter().filter(|h| ["橋", "箸", "端"].contains(&h.as_str())).count(), 3),
                ("ja", "dog") => assert_eq!(heads[0], "犬"),
                ("de", "hund" | "Hund" | "Hunde") => assert_eq!(heads[0], "Hund"),
                ("de", "dog") => assert_eq!(heads[0], "Hund"),
                ("zh", "nihao" | "ni3hao3" | "nǐ hǎo" | "你好") => assert_eq!(heads[0], "你好"),
                ("zh", "horse") => assert_eq!(heads[0], "马"),
                _ => {}
            }
        }
    }
}
