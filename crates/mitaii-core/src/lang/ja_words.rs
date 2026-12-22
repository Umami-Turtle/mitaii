//! Japanese words the tokeniser leaves in pieces: people's and places' names
//! (LANG-38), and honorific and other suffixes and prefixes that belong with
//! their word (LANG-43).
//!
//! **Names.** The pack keeps a selection of JMnedict's names under keys of
//! their own, [`NAME_KEY`] followed by the written form, which no text ever
//! contains, so ordinary lookups never meet them (as with KANJIDIC). A word
//! becomes a name (part of speech "name", which leaves it out of the
//! comprehension figures and draws it as plain text, while hovering still
//! shows what it is) when
//!
//! - the tokeniser already calls it a proper noun (IPADIC's 固有名詞): it
//!   gets the name's meaning ("Tanaka, surname") when JMnedict has it;
//! - JMdict does not know it and JMnedict does (ジョン, most kana and
//!   foreign names);
//! - it is followed by a name suffix (さくらちゃん, 森さん): then it is a name
//!   even though JMdict knows the word;
//! - the tokeniser cut it into pieces that are single kanji, names or
//!   unknown words, JMnedict knows the whole and JMdict does not (翔太 cut
//!   into 翔 + 太).
//!
//! **Suffixes and prefixes.** A name suffix (さん, 様, ちゃん, 君, 殿, 氏), a
//! plural (たち, 達, ら) and a few word-forming suffixes (的, 化, 性, 中) join
//! the noun before them, and お/ご/御 join the noun after them, into one word
//! whose parts say what the affix adds. When the dictionary knows the whole
//! (お茶, 私たち, 経済的) the word is that entry; otherwise it is its noun, with
//! the noun's entries and knowledge item, so 田中さん is the name 田中 and
//! お弁当 the word 弁当.

use super::{Token, TokenPart, apply_entries, item_key};
use crate::dict::{Entry, Found};
use crate::text::utf16_len;
use std::rc::Rc;
use unicode_script::{Script, UnicodeScript};

/// Prefix of a name's key in the pack: U+0001 never appears in text.
pub const NAME_KEY: &str = "\u{1}name:";

/// Suffixes that join the noun before them, with what they add.
const SUFFIXES: &[(&str, &str, bool)] = &[
    // (suffix, label, marks a name)
    ("さん", "polite name suffix (Mr, Ms)", true),
    ("様", "very polite name suffix", true),
    ("さま", "very polite name suffix", true),
    ("ちゃん", "affectionate name suffix", true),
    ("くん", "name suffix (boys, juniors)", true),
    ("君", "name suffix (boys, juniors)", true),
    ("殿", "formal name suffix", true),
    ("氏", "formal name suffix (Mr, Ms)", true),
    ("たち", "plural (people)", false),
    ("達", "plural (people)", false),
    ("ら", "plural; and others", false),
    ("的", "-ic, -like", false),
    ("化", "-ization, becoming", false),
    ("性", "-ness, nature", false),
    ("中", "during, in the middle of", false),
];

/// Prefixes that join the noun after them.
const PREFIXES: &[(&str, &str)] = &[
    ("お", "polite prefix"),
    ("ご", "polite prefix"),
    ("御", "polite prefix"),
];

fn suffix(text: &str) -> Option<(&'static str, bool)> {
    SUFFIXES
        .iter()
        .find(|(s, _, _)| *s == text)
        .map(|(_, label, name)| (*label, *name))
}

fn prefix(text: &str) -> Option<&'static str> {
    PREFIXES.iter().find(|(p, _)| *p == text).map(|(_, l)| *l)
}

/// The names JMnedict has for `text`, as the pack keeps them.
pub(crate) fn names(text: &str, found: &Found) -> Rc<[Rc<Entry>]> {
    found.get(&format!("{NAME_KEY}{text}"))
}

fn is_noun(t: &Token) -> bool {
    t.is_word && matches!(t.pos.as_deref(), Some("noun" | "name") | None)
}

fn has_entries(t: &Token) -> bool {
    t.entry_ids.as_ref().is_some_and(|ids| !ids.is_empty())
}

fn written_in_kanji_or_katakana(text: &str) -> bool {
    !text.is_empty()
        && text.chars().all(|c| {
            c.script() == Script::Han || ('\u{30a1}'..='\u{30fa}').contains(&c) || c == 'ー'
        })
}

/// A piece the tokeniser may have cut out of a name it does not know.
fn name_piece(t: &Token) -> bool {
    is_noun(t)
        && written_in_kanji_or_katakana(&t.text)
        && (t.pos.as_deref() == Some("name")
            || !has_entries(t)
            || (t.text.chars().count() == 1 && t.text.chars().all(|c| c.script() == Script::Han)))
}

/// What the tokeniser said a word's first morpheme is, as far as affixes go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Affix {
    None,
    /// IPADIC 名詞・接尾: さん, たち, 的, 中, ...
    Suffix,
    /// IPADIC 接頭詞: お, ご, ...
    Prefix,
}

impl Affix {
    pub fn of(m: &super::Morpheme) -> Self {
        if m.pos == "名詞" && m.pos2 == "接尾" {
            Affix::Suffix
        } else if m.pos == "接頭詞" {
            Affix::Prefix
        } else {
            Affix::None
        }
    }
}

fn followed_by_name_suffix(tokens: &[Token], kinds: &[Affix], i: usize) -> bool {
    tokens.get(i + 1).is_some_and(|next| {
        next.start == tokens[i].end
            && kinds[i + 1] == Affix::Suffix
            && suffix(&next.text).is_some_and(|(_, name)| name)
    })
}

/// Makes `token` a name with these JMnedict entries, keeping any word
/// entries after them.
fn make_name(token: &mut Token, names: &[Rc<Entry>]) {
    let words = token.entry_ids.take().unwrap_or_default();
    let lemma = token.text.clone();
    if let Some(best) = names.first() {
        let reading = token.reading.take();
        apply_entries(token, names);
        token.reading = reading.or_else(|| best.reading.clone().filter(|r| *r != token.text));
        token.item_key = Some(item_key(&lemma, best.reading.as_deref()));
    }
    let mut ids: Vec<u32> = names.iter().map(|e| e.id).collect();
    for id in words {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    token.entry_ids = (!ids.is_empty()).then_some(ids);
    token.lemma = Some(lemma);
    token.pos = Some("name".into());
    token.gender = None;
}

/// Joins `tokens[from..to]` (adjacent words) into one token with the first
/// token's analysis; the caller fills in the rest.
fn joined(tokens: &[Token]) -> Token {
    let text: String = tokens.iter().map(|t| t.text.as_str()).collect();
    let reading: String = tokens
        .iter()
        .map(|t| {
            t.reading
                .clone()
                .unwrap_or_else(|| super::ja::to_hiragana(&t.text))
        })
        .collect();
    let mut token = Token::new(&text, tokens[0].start, true);
    if reading != text && !reading.is_empty() {
        token.reading = Some(reading);
    }
    token
}

/// Names: see the module documentation.
fn find_names(tokens: &mut Vec<Token>, kinds: &mut Vec<Affix>, found: &Found) {
    let mut i = 0;
    while i < tokens.len() {
        if !is_noun(&tokens[i]) {
            i += 1;
            continue;
        }
        // Pieces of a name the tokeniser does not know: the longest run
        // first, up to four pieces.
        let mut joined_name = None;
        for len in (2..=4).rev() {
            let Some(run) = tokens.get(i..i + len) else {
                continue;
            };
            let adjacent = run.windows(2).all(|w| w[0].end == w[1].start);
            let pieces = run.iter().zip(&kinds[i..i + len]);
            if !adjacent
                || !pieces
                    .into_iter()
                    .all(|(t, k)| *k == Affix::None && name_piece(t))
            {
                continue;
            }
            let text: String = run.iter().map(|t| t.text.as_str()).collect();
            if found.has(&text) {
                continue; // a word JMdict knows
            }
            let hits = names(&text, found);
            if !hits.is_empty() {
                joined_name = Some((len, hits));
                break;
            }
        }
        if let Some((len, hits)) = joined_name {
            let mut token = joined(&tokens[i..i + len]);
            token.end = tokens[i + len - 1].end;
            make_name(&mut token, &hits);
            tokens.splice(i..i + len, [token]);
            kinds.splice(i..i + len, [Affix::None]);
            i += 1;
            continue;
        }
        let t = &tokens[i];
        let named = t.pos.as_deref() == Some("name");
        if kinds[i] == Affix::None
            && (named || !has_entries(t) || followed_by_name_suffix(tokens, kinds, i))
        {
            let hits = names(&t.text, found);
            if !hits.is_empty() {
                make_name(&mut tokens[i], &hits);
            }
        }
        i += 1;
    }
}

/// The best of a joined form's entries: common and frequent first.
fn rank_joined(entries: &[Rc<Entry>]) -> Vec<Rc<Entry>> {
    let mut ranked = entries.to_vec();
    ranked.sort_by_key(|e| (!e.is_common(), e.freq.unwrap_or(u32::MAX)));
    ranked
}

/// One word made of an affix and its noun. `affix_first` says the affix is a
/// prefix.
fn with_affix(affix: &Token, label: &str, noun: &Token, affix_first: bool, found: &Found) -> Token {
    let pieces: [&Token; 2] = if affix_first {
        [affix, noun]
    } else {
        [noun, affix]
    };
    let mut token = joined(&[pieces[0].clone(), pieces[1].clone()]);
    token.end = pieces[1].end;
    debug_assert_eq!(token.end, token.start + utf16_len(&token.text));
    let affix_part = TokenPart {
        text: affix.text.clone(),
        label: Some(label.to_owned()),
        ..Default::default()
    };
    let noun_part = TokenPart {
        text: noun.text.clone(),
        lemma: noun.lemma.clone(),
        item_key: noun.item_key.clone(),
        entry_ids: noun.entry_ids.clone(),
        ..Default::default()
    };
    token.parts = Some(if affix_first {
        vec![affix_part, noun_part]
    } else {
        vec![noun_part, affix_part]
    });
    let whole = found.get(&token.text);
    if !whole.is_empty() && noun.pos.as_deref() != Some("name") {
        // The dictionary knows the whole: お茶, 私たち, 経済的.
        let ranked = rank_joined(&whole);
        let reading = token.reading.take();
        apply_entries(&mut token, &ranked);
        token.lemma = Some(token.text.clone());
        token.reading = reading;
        token.item_key = Some(item_key(
            &token.text,
            ranked.first().and_then(|e| e.reading.as_deref()),
        ));
        token.pos = Some("noun".into());
        return token;
    }
    // Otherwise the word is its noun.
    token.lemma = noun.lemma.clone();
    token.entry_ids = noun.entry_ids.clone();
    token.gloss = noun.gloss.clone();
    token.item_key = noun.item_key.clone();
    token.pos = noun.pos.clone();
    token
}

/// Suffixes and prefixes: see the module documentation.
fn join_affixes(tokens: &mut Vec<Token>, kinds: &mut Vec<Affix>, found: &Found) {
    let mut i = 0;
    while i + 1 < tokens.len() {
        let (a, b) = (&tokens[i], &tokens[i + 1]);
        let adjacent = a.end == b.start && a.is_word && b.is_word;
        let joined = if !adjacent {
            None
        } else if let (Some((label, _)), true) = (
            suffix(&b.text),
            kinds[i + 1] == Affix::Suffix
                && kinds[i] == Affix::None
                && is_noun(a)
                && a.parts.is_none(),
        ) {
            Some(with_affix(b, label, a, false, found))
        } else if let (Some(label), true) = (
            prefix(&a.text),
            kinds[i] == Affix::Prefix
                && kinds[i + 1] == Affix::None
                && is_noun(b)
                && b.parts.is_none(),
        ) {
            Some(with_affix(a, label, b, true, found))
        } else {
            None
        };
        match joined {
            Some(token) => {
                tokens.splice(i..i + 2, [token]);
                kinds.splice(i..i + 2, [Affix::None]);
            }
            None => i += 1,
        }
    }
}

/// Names first, so a name keeps its suffix; then the affixes. `kinds` says,
/// for each token, whether the tokeniser took it for an affix.
pub(crate) fn refine(mut tokens: Vec<Token>, mut kinds: Vec<Affix>, found: &Found) -> Vec<Token> {
    debug_assert_eq!(tokens.len(), kinds.len());
    super::ja_joins::join(&mut tokens, &mut kinds, found); // W61
    find_names(&mut tokens, &mut kinds, found);
    join_affixes(&mut tokens, &mut kinds, found);
    tokens
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Info, InfoValue, MemoryDictionary};
    use crate::lang::Morpheme;
    use crate::lang::ja::{analyze, morpheme_from_ipadic};
    use crate::test_support::entry;

    fn m(surface: &str, fields: [&str; 8]) -> Morpheme {
        morpheme_from_ipadic(surface, fields)
    }
    fn noun(surface: &str, reading: &str) -> Morpheme {
        m(
            surface,
            ["名詞", "一般", "*", "*", "*", "*", surface, reading],
        )
    }
    fn unknown(surface: &str) -> Morpheme {
        m(surface, ["名詞", "一般", "*", "*", "*", "*", "*", "*"])
    }
    fn proper(surface: &str, reading: &str) -> Morpheme {
        m(
            surface,
            ["名詞", "固有名詞", "人名", "姓", "*", "*", surface, reading],
        )
    }
    fn suffix_m(surface: &str, reading: &str) -> Morpheme {
        m(
            surface,
            ["名詞", "接尾", "人名", "*", "*", "*", surface, reading],
        )
    }
    fn prefix_m(surface: &str, reading: &str) -> Morpheme {
        m(
            surface,
            ["接頭詞", "名詞接続", "*", "*", "*", "*", surface, reading],
        )
    }
    fn particle(surface: &str) -> Morpheme {
        m(
            surface,
            ["助詞", "格助詞", "一般", "*", "*", "*", surface, "ガ"],
        )
    }

    fn name(id: u32, form: &str, reading: &str, gloss: &str, kind: &str) -> Entry {
        Entry {
            reading: Some(reading.into()),
            keys: vec![format!("{NAME_KEY}{form}")],
            senses: vec![crate::dict::Sense {
                glosses: vec![gloss.into()],
                tags: Some(vec![kind.into()]),
            }],
            ..entry(id, form, "name", gloss)
        }
    }

    fn word(id: u32, headword: &str, reading: &str, gloss: &str) -> Entry {
        Entry {
            reading: Some(reading.into()),
            common: Some(true),
            ..entry(id, headword, "noun", gloss)
        }
    }

    fn dict() -> MemoryDictionary {
        MemoryDictionary::new([
            word(1, "本", "ほん", "book"),
            word(2, "桜", "さくら", "cherry blossom"),
            Entry {
                keys: vec!["さくら".into(), "桜".into()],
                ..word(3, "さくら", "さくら", "cherry blossom")
            },
            word(4, "茶", "ちゃ", "tea"),
            word(5, "お茶", "おちゃ", "tea (polite)"),
            word(6, "弁当", "べんとう", "boxed lunch"),
            word(7, "太", "ふと", "thick"),
            word(8, "私", "わたし", "I"),
            Entry {
                keys: vec!["私たち".into(), "私達".into()],
                ..word(9, "私たち", "わたしたち", "we")
            },
            Entry {
                info: Some(Info(vec![("x".into(), InfoValue::One("y".into()))])),
                ..word(10, "経済", "けいざい", "economy")
            },
            name(100, "田中", "たなか", "Tanaka", "surname"),
            name(101, "ジョン", "じょん", "John", "masc"),
            name(102, "さくら", "さくら", "Sakura", "fem"),
            name(103, "翔太", "しょうた", "Shouta", "masc"),
        ])
    }

    fn run(morphemes: Vec<Morpheme>) -> Vec<Token> {
        let line: String = morphemes.iter().map(|m| m.surface.as_str()).collect();
        let morph = move |_: &str| morphemes.clone();
        analyze(&[line.as_str()], &morph, &dict()).remove(0)
    }

    fn summary(tokens: &[Token]) -> Vec<(&str, Option<&str>)> {
        tokens
            .iter()
            .map(|t| (t.text.as_str(), t.pos.as_deref()))
            .collect()
    }

    #[test]
    fn a_proper_noun_gets_its_name_and_keeps_its_suffix() {
        let tokens = run(vec![
            proper("田中", "タナカ"),
            suffix_m("さん", "サン"),
            particle("が"),
        ]);
        assert_eq!(
            summary(&tokens),
            [("田中さん", Some("name")), ("が", Some("particle"))]
        );
        let t = &tokens[0];
        assert_eq!(t.lemma.as_deref(), Some("田中"));
        assert_eq!(t.gloss.as_deref(), Some("Tanaka"));
        assert_eq!(t.entry_ids.as_deref(), Some(&[100][..]));
        assert_eq!(t.item_key.as_deref(), Some("田中|たなか"));
        assert_eq!(t.reading.as_deref(), Some("たなかさん"));
        let parts = t.parts.as_ref().unwrap();
        assert_eq!(parts[0].text, "田中");
        assert_eq!(
            parts[1].label.as_deref(),
            Some("polite name suffix (Mr, Ms)")
        );
        assert_eq!((t.start, t.end), (0, 4));
        assert_eq!(tokens[1].start, 4);
        let classes = crate::knowledge::ignore::classify_line(&tokens);
        assert_eq!(classes[0], Some(crate::knowledge::AutoIgnore::Name));
    }

    #[test]
    fn a_word_jmdict_does_not_know_is_a_name_when_jmnedict_has_it() {
        let tokens = run(vec![unknown("ジョン"), particle("が")]);
        assert_eq!(tokens[0].pos.as_deref(), Some("name"));
        assert_eq!(tokens[0].gloss.as_deref(), Some("John"));
    }

    #[test]
    fn a_word_before_a_name_suffix_is_a_name_even_when_it_is_a_word() {
        let tokens = run(vec![noun("さくら", "サクラ"), suffix_m("ちゃん", "チャン")]);
        assert_eq!(summary(&tokens), [("さくらちゃん", Some("name"))]);
        // The name first, the word after it.
        assert_eq!(tokens[0].entry_ids.as_deref(), Some(&[102, 3][..]));
        // Without the suffix it stays the word.
        let tokens = run(vec![noun("さくら", "サクラ"), particle("が")]);
        assert_eq!(tokens[0].pos.as_deref(), Some("noun"));
        assert_eq!(tokens[0].gloss.as_deref(), Some("cherry blossom"));
    }

    #[test]
    fn pieces_of_an_unknown_name_are_joined() {
        let tokens = run(vec![unknown("翔"), noun("太", "フト"), particle("が")]);
        assert_eq!(
            summary(&tokens),
            [("翔太", Some("name")), ("が", Some("particle"))]
        );
        assert_eq!(tokens[0].gloss.as_deref(), Some("Shouta"));
        assert_eq!((tokens[0].start, tokens[0].end), (0, 2));
        // Two words the dictionary knows are not glued into a name.
        let tokens = run(vec![noun("本", "ホン"), noun("茶", "チャ")]);
        assert_eq!(tokens.len(), 2);
    }

    #[test]
    fn a_polite_prefix_joins_its_noun() {
        // The dictionary knows お茶: the word is that entry.
        let tokens = run(vec![prefix_m("お", "オ"), noun("茶", "チャ")]);
        assert_eq!(summary(&tokens), [("お茶", Some("noun"))]);
        assert_eq!(tokens[0].gloss.as_deref(), Some("tea (polite)"));
        assert_eq!(tokens[0].item_key.as_deref(), Some("お茶|おちゃ"));
        assert_eq!(
            tokens[0].parts.as_ref().unwrap()[0].label.as_deref(),
            Some("polite prefix")
        );
        // It does not know お弁当: the word is 弁当.
        let tokens = run(vec![prefix_m("お", "オ"), noun("弁当", "ベントウ")]);
        assert_eq!(summary(&tokens), [("お弁当", Some("noun"))]);
        assert_eq!(tokens[0].gloss.as_deref(), Some("boxed lunch"));
        assert_eq!(tokens[0].item_key.as_deref(), Some("弁当|べんとう"));
        assert_eq!(tokens[0].reading.as_deref(), Some("おべんとう"));
    }

    #[test]
    fn plural_and_word_forming_suffixes_join_their_noun() {
        let tokens = run(vec![
            m(
                "私",
                ["名詞", "代名詞", "一般", "*", "*", "*", "私", "ワタシ"],
            ),
            m(
                "たち",
                ["名詞", "接尾", "一般", "*", "*", "*", "たち", "タチ"],
            ),
        ]);
        // The dictionary knows the whole.
        assert_eq!(summary(&tokens), [("私たち", Some("noun"))]);
        assert_eq!(tokens[0].gloss.as_deref(), Some("we"));
        // 君 after a word is "you", not a suffix, unless the tokeniser says so.
        let tokens = run(vec![
            m(
                "これ",
                ["名詞", "代名詞", "一般", "*", "*", "*", "これ", "コレ"],
            ),
            m(
                "君",
                ["名詞", "代名詞", "一般", "*", "*", "*", "君", "キミ"],
            ),
        ]);
        assert_eq!(tokens.len(), 2);
    }

    #[test]
    fn a_word_forming_suffix_without_an_entry_keeps_the_noun() {
        let tokens = run(vec![
            noun("経済", "ケイザイ"),
            m(
                "的",
                ["名詞", "接尾", "形容動詞語幹", "*", "*", "*", "的", "テキ"],
            ),
        ]);
        assert_eq!(summary(&tokens), [("経済的", Some("noun"))]);
        assert_eq!(tokens[0].item_key.as_deref(), Some("経済|けいざい"));
        assert_eq!(
            tokens[0].parts.as_ref().unwrap()[1].label.as_deref(),
            Some("-ic, -like")
        );
    }
}
