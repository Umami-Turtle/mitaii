//! Japanese: morphemes joined into the words a learner thinks in, with each
//! attached ending explained.

use super::ja_words::Affix;
use super::support::Features;
use super::{
    LanguageSupport, Morpheme, Token, TokenPart, WordMatch, apply_entries, deinflect, item_key,
};
use crate::dict::{Entry, Found, Lookup};
use crate::text::{cut_point, has_letter};
use crate::tokenizer::Tokenizer;
use std::rc::Rc;

/// Japanese support: see the module documentation.
pub(crate) struct Japanese;

impl LanguageSupport for Japanese {
    fn name(&self) -> &'static str {
        "ja"
    }

    fn features(&self) -> Features {
        Features {
            tokenizer: "lindera-ipadic",
            reading_kind: Some("kana"),
            has_lemmas: true,
            has_compounds: false,
            spaced: false,
        }
    }

    fn needs_tokenizer(&self) -> bool {
        true
    }

    fn analyze(
        &self,
        lines: &[&str],
        tokenizer: Option<&Tokenizer>,
        found: &Found,
    ) -> Vec<Vec<Token>> {
        let Some(tokenizer) = tokenizer else {
            return super::generic::analyze_found(lines, found);
        };
        lines
            .iter()
            .map(|line| {
                analyze_spelt(line, &|l| tokenizer.morphemes(l), found)
            })
            .collect()
    }

    /// Deinflects `text` and keeps the entries of the right conjugation
    /// class. Katakana is also tried as hiragana.
    fn match_word(&self, text: &str, _: bool, found: &Found) -> Option<WordMatch> {
        match_deinflected(text, found).or_else(|| super::ja_normal::spellings(text, found).iter().find_map(|s| match_deinflected(s, found)))
    }

    fn entry_item_key(&self, entry: &Entry) -> String {
        item_key(&entry.headword, entry.reading.as_deref())
    }

    /// Only the dictionary's expressions count (JMdict "exp"), of three
    /// characters or more ("には" is grammar). A run ending in a particle is a
    /// word and its particle ("それは"), and a word with the copula is that
    /// word ("そうだ" in 遅れそうだ).
    fn accepts_expression(&self, entry: &Entry, tokens: &[&Token]) -> bool {
        let chars: usize = tokens.iter().map(|t| t.text.chars().count()).sum();
        fn pos(t: &Token) -> &str {
            t.pos.as_deref().unwrap_or("")
        }
        let (Some(first), Some(last)) = (tokens.first().copied(), tokens.last().copied()) else {
            return false;
        };
        chars >= 3
            && entry.pos.iter().any(|p| p == "phrase")
            && pos(first) != "aux"
            && pos(last) != "particle"
            && !(tokens.len() == 2 && matches!(last.lemma.as_deref(), Some("だ" | "です")))
    }
}

/// A small preference for frequent words, when the pack ranks them.
fn frequency_bonus(e: &Entry) -> i32 {
    match e.freq {
        Some(rank) if rank <= 2_000 => 2,
        Some(rank) if rank <= 20_000 => 1,
        _ => 0,
    }
}

/// Entries for `text` as written or as an inflected form, best first: the
/// text as written before deinflected forms, shorter chains before longer,
/// then common and frequent entries.
pub(crate) fn match_deinflected(text: &str, found: &Found) -> Option<WordMatch> {
    let hiragana = to_hiragana(text);
    let mut forms = deinflect::candidates(text);
    if hiragana != text {
        forms.extend(deinflect::candidates(&hiragana));
    }
    let mut best: Option<(usize, Vec<String>, String)> = None;
    let mut scored: Vec<(usize, i32, Rc<Entry>)> = Vec::new();
    for (form, reasons) in forms {
        let hits = deinflect::matching(&found.get(&form.text), form.class);
        for e in hits {
            if scored.iter().any(|(_, _, seen)| seen.id == e.id) {
                continue;
            }
            let steps = reasons.len();
            if best.as_ref().is_none_or(|(s, _, _)| steps < *s) {
                best = Some((steps, reasons.clone(), form.text.clone()));
            }
            let score = frequency_bonus(&e) + if e.is_common() { 2 } else { 0 };
            scored.push((steps, score, e));
        }
    }
    let (_, reasons, lemma) = best?;
    scored.sort_by_key(|(steps, score, _)| (*steps, std::cmp::Reverse(*score)));
    Some(WordMatch {
        entries: scored.into_iter().map(|(_, _, e)| e).collect(),
        lemma: Some(lemma),
        reasons,
    })
}

fn pos_name(ipadic: &str) -> Option<&'static str> {
    Some(match ipadic {
        "名詞" => "noun",
        "動詞" => "verb",
        "形容詞" => "adj",
        "副詞" => "adv",
        "助詞" => "particle",
        "助動詞" => "aux",
        "連体詞" => "adnominal",
        "接続詞" => "conj",
        "感動詞" => "intj",
        "接頭詞" => "prefix",
        "記号" => "punct",
        "フィラー" => "filler",
        _ => return None,
    })
}

/// The part of speech a word is shown and classified with: IPADIC's proper
/// nouns (固有名詞: people, places, organisations and other names, as in
/// 田中, 東京, ソニー) are "name", so they stay out of comprehension figures
/// (KNOW-18); everything else as [`pos_name`] gives it.
fn token_pos(head: &Morpheme) -> Option<&'static str> {
    if head.pos == "名詞" && head.pos2 == "固有名詞" {
        Some("name")
    } else {
        pos_name(&head.pos)
    }
}

/// What each attached ending contributes, keyed by its dictionary form.
fn ending_label(form: &str) -> Option<&'static str> {
    Some(match form {
        "んかった" => "past (Kansai んかった)",
        "へん" | "ひん" => "negative (Kansai)",
        "なきゃ" | "なけりゃ" => "must (contracted なければ)",
        "なくちゃ" => "must (contracted なくては)",
        "じゃん" => "isn't it (contracted じゃない)",
        "やん" => "isn't it (Kansai)",
        "ちゃ" | "じゃ" => "te wa (contracted)",
        "ます" | "です" => "polite",
        "た" | "だ" => "past",
        "ない" | "ぬ" | "ん" | "ず" => "negative",
        "れる" => "passive",
        "られる" => "passive / potential",
        "せる" | "させる" => "causative",
        "たい" => "want to",
        "て" | "で" => "te-form",
        "ば" => "conditional",
        "う" | "よう" => "volitional",
        "てる" => "ongoing (contracted ている)",
        "でる" => "ongoing (contracted でいる)",
        "ちゃう" => "completely / regrettably (contracted てしまう)",
        "じゃう" => "completely / regrettably (contracted でしまう)",
        "とく" => "in advance (contracted ておく)",
        "どく" => "in advance (contracted でおく)",
        "らしい" => "seems",
        "まい" => "will not",
        "たり" => "and so on",
        "そう" => "looks like",
        "やすい" => "easy to",
        "にくい" => "hard to",
        "すぎる" => "too much",
        _ => return None,
    })
}

/// Contracted endings, which their dictionary form (ない) would explain only
/// in part.
fn spoken_label(surface: &str) -> Option<&'static str> {
    matches!(surface, "なきゃ" | "なけりゃ" | "なくちゃ" | "じゃん" | "やん" | "へん" | "ひん").then(|| ending_label(surface)).flatten()
}

/// Conjugation classes as IPADIC names them, with the JMdict tag prefix that
/// marks the same class: 一段 ↔ v1, 五段 ↔ v5 and so on.
const CONJUGATION_TAGS: &[(&str, &str)] = &[
    ("一段", "v1"),
    ("五段", "v5"),
    ("サ変", "vs"),
    ("カ変", "vk"),
    ("形容詞", "adj-i"),
];
const CONTRACTED: &[&str] = &["てる", "でる", "ちゃう", "じゃう", "とく", "どく"];
const LINKING_PARTICLES: &[&str] = &["て", "で", "ば", "ちゃ", "じゃ"];

pub(crate) fn to_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| {
            if ('ァ'..='ヶ').contains(&c) {
                char::from_u32(c as u32 - 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

pub(super) fn to_katakana(s: &str) -> String {
    s.chars()
        .map(|c| if ('ぁ'..='ゖ').contains(&c) { char::from_u32(c as u32 + 0x60).unwrap_or(c) } else { c })
        .collect()
}

fn is_kana_only(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| ('\u{3040}'..='\u{30ff}').contains(&c))
}

fn dictionary_form(m: &Morpheme) -> &str {
    if !m.base.is_empty() && m.base != "*" {
        &m.base
    } else {
        &m.surface
    }
}

/// Does `m` continue the inflected word whose head and latest piece are given?
fn attaches(head: &Morpheme, prev: &Morpheme, m: &Morpheme) -> bool {
    if !matches!(head.pos.as_str(), "動詞" | "形容詞" | "助動詞") {
        return false;
    }
    match (m.pos.as_str(), m.pos2.as_str()) {
        ("助動詞", _) => {
            // だ / です after a plain word is the copula, a word of its own;
            // inside a chain (ません + でし + た) it is part of the verb.
            if m.conj_type == "特殊・タ" {
                true // past だ, as in 住んだ
            } else if m.base == "だ" || m.base == "です" {
                prev.pos == "助動詞"
            } else {
                true
            }
        }
        ("動詞", "接尾") => head.pos == "動詞",
        ("動詞", "非自立") => CONTRACTED.contains(&m.base.as_str()),
        ("助詞", "接続助詞") => LINKING_PARTICLES.contains(&m.surface.as_str()),
        ("形容詞", "接尾" | "非自立") => head.pos == "動詞" && prev.pos != "助詞",
        _ => false,
    }
}

/// Joins morphemes into the units a learner thinks of as words:
/// 食べ+させ+られ+た → 食べさせられた.
pub fn group_morphemes(morphemes: Vec<Morpheme>) -> Vec<Vec<Morpheme>> {
    let mut words: Vec<Vec<Morpheme>> = Vec::new();
    for m in morphemes {
        match words.last_mut() {
            Some(word) if attaches(&word[0], &word[word.len() - 1], &m) => word.push(m),
            _ => words.push(vec![m]),
        }
    }
    words
}

/// Like [`group_morphemes`], but never joins morphemes that are apart in the
/// line. The tokeniser drops white space, and machine-translated captions put
/// spaces inside sentences ("見てみ ましょう"): what is written apart stays
/// apart, so every word is a run of text that really is in the line.
fn group_in_line(line: &str, morphemes: Vec<Morpheme>) -> Vec<Vec<Morpheme>> {
    let mut words: Vec<Vec<Morpheme>> = Vec::new();
    // Byte offset just past the previous morpheme.
    let mut cursor = 0;
    for m in morphemes {
        let start = line[cursor..].find(&m.surface).map(|at| cursor + at);
        let adjacent = start == Some(cursor);
        if let Some(start) = start {
            cursor = start + m.surface.len();
        }
        match words.last_mut() {
            Some(word) if adjacent && attaches(&word[0], &word[word.len() - 1], &m) => word.push(m),
            _ => words.push(vec![m]),
        }
    }
    words
}

fn rank(lemma: &str, head: &Morpheme, single: bool, entries: &[Rc<Entry>]) -> Vec<Rc<Entry>> {
    let pos = pos_name(&head.pos);
    let reading = to_hiragana(&head.reading);
    let score = |e: &Entry| {
        let mut s = 0;
        if e.is_common() {
            s += 2;
        }
        s += frequency_bonus(e);
        if pos.is_some_and(|p| e.pos.iter().any(|x| x == p)) {
            s += 3;
        }
        if e.headword == lemma {
            s += 2;
        }
        // The reading belongs to the surface form, so it only identifies
        // uninflected words.
        if single && head.surface == lemma && e.reading.as_deref() == Some(reading.as_str()) {
            s += 3;
        }
        if e.info
            .as_ref()
            .is_some_and(|i| i.get("usuallyKana").is_some())
            && is_kana_only(lemma)
        {
            s += 2;
        }
        // The conjugation class separates homophones like 居る and 要る.
        if let Some(first) = e.senses.first() {
            let tags = first.tags.as_deref().unwrap_or(&[]);
            for (class, tag) in CONJUGATION_TAGS {
                if head.conj_type.starts_with(class) && tags.iter().any(|t| t.starts_with(tag)) {
                    s += 2;
                }
            }
        }
        s
    };
    let mut ranked = entries.to_vec();
    ranked.sort_by_cached_key(|e| std::cmp::Reverse(score(e)));
    ranked
}

/// Lays the grouped words over the line, filling what the tokeniser skipped
/// (white space) with non-word tokens.
fn build_tokens(line: &str, words: &[Vec<Morpheme>]) -> Vec<(Token, Option<usize>)> {
    let mut out = Vec::new();
    // `cursor` is a byte offset, `cursor16` the same place in UTF-16 units.
    let (mut cursor, mut cursor16) = (0, 0);
    for (index, word) in words.iter().enumerate() {
        let text: String = word.iter().map(|m| m.surface.as_str()).collect();
        let start = line[cursor..].find(&text).map_or(cursor, |at| cursor + at);
        if start > cursor {
            let gap = Token::new(&line[cursor..start], cursor16, false);
            cursor16 = gap.end;
            out.push((gap, None));
        }
        let head = &word[0];
        let is_word = head.pos != "記号" && has_letter(&text);
        let mut token = Token::new(&text, cursor16, is_word);
        if is_word {
            token.lemma = Some(dictionary_form(head).to_owned());
            let reading = to_hiragana(&word.iter().map(|m| m.reading.as_str()).collect::<String>());
            if !reading.is_empty() && reading != text {
                token.reading = Some(reading);
            }
            if word.len() > 1 {
                let parts = word.iter().enumerate().map(|(i, m)| {
                    if i == 0 {
                        TokenPart {
                            text: m.surface.clone(),
                            lemma: Some(dictionary_form(m).to_owned()),
                            ..Default::default()
                        }
                    } else {
                        let label =
                            spoken_label(&m.surface).or_else(|| ending_label(dictionary_form(m))).or_else(|| ending_label(&m.surface));
                        TokenPart {
                            text: m.surface.clone(),
                            label: label.map(str::to_owned),
                            ..Default::default()
                        }
                    }
                });
                token.parts = Some(parts.collect());
            }
        }
        cursor16 = token.end;
        cursor = cut_point(line, start + text.len());
        out.push((token, Some(index)));
    }
    if cursor < line.len() {
        out.push((Token::new(&line[cursor..], cursor16, false), None));
    }
    out
}

/// Analyses one line in its ordinary spelling and puts its own text back
/// (LANG-41).
fn analyze_spelt(line: &str, morph: &dyn Fn(&str) -> Vec<Morpheme>, found: &Found) -> Vec<Token> {
    let plain = super::ja_normal::plain(line, found);
    let spelt = plain.as_ref().map(|p| p.text());
    let text = spelt.as_deref().unwrap_or(line);
    let mut tokens = analyze_line(text, morph(text), found);
    // W57 (LANG-37): homographs read by the words around them.
    super::tagger::japanese(&mut tokens, found);
    if let Some(plain) = &plain {
        super::ja_normal::restore(plain, line, &mut tokens, found);
    }
    tokens
}

/// Analyses one line from its morphemes.
fn analyze_line(line: &str, mut morphemes: Vec<Morpheme>, found: &Found) -> Vec<Token> {
    super::ja_joins::mend(&mut morphemes, found);
    let words = group_in_line(line, morphemes);
    let built = build_tokens(line, &words);
    // Whether each token is a suffix or prefix, for names and affixes (LANG-38, LANG-43).
    let kinds = built
        .iter()
        .map(|(_, index)| index.map_or(Affix::None, |i| Affix::of(&words[i][0])))
        .collect();
    let tokens = built
        .into_iter()
        .map(|(mut token, index)| {
            let (true, Some(index)) = (token.is_word, index) else {
                return token;
            };
            let word = &words[index];
            let head = &word[0];
            let lemma = token.lemma.clone().unwrap_or_default();
            let mut entries = found.get(&lemma);
            if entries.is_empty() {
                // ＤＶＤ and DVD, old characters kept apart by the dictionary.
                entries = super::ja_normal::spellings(&lemma, found).iter().map(|s| found.get(s)).find(|e| !e.is_empty()).unwrap_or(entries);
            }
            let ranked = rank(&lemma, head, word.len() == 1, &entries);
            let surface_reading = token.reading.take();
            apply_entries(&mut token, &ranked);
            // Keep the analyser's lemma and the reading of what is on screen.
            token.lemma = Some(lemma.clone());
            if let Some(pos) = token_pos(head) {
                token.pos = Some(pos.to_owned());
            }
            if surface_reading.is_some() {
                token.reading = surface_reading;
            } else if is_kana_only(&token.text) {
                // しちゃった is read as it is written, not as する.
                token.reading = Some(to_hiragana(&token.text));
            }
            token.item_key = Some(item_key(
                &lemma,
                ranked.first().and_then(|e| e.reading.as_deref()),
            ));
            token
        })
        .collect();
    super::ja_words::refine(tokens, kinds, found)
}

/// `morph` splits a line into morphemes (Lindera with IPADIC in the app).
pub fn analyze(
    lines: &[&str],
    morph: &dyn Fn(&str) -> Vec<Morpheme>,
    dict: &dyn Lookup,
) -> Vec<Vec<Token>> {
    let found = Found::new(dict);
    lines
        .iter()
        .map(|line| {
            analyze_spelt(line, morph, &found)
        })
        .collect()
}

/// Turns a Lindera token's IPADIC detail fields into a [`Morpheme`].
pub fn morpheme_from_ipadic<'a>(
    surface: &str,
    details: impl IntoIterator<Item = &'a str>,
) -> Morpheme {
    let mut fields: [&str; 8] = ["*"; 8];
    for (slot, detail) in fields.iter_mut().zip(details) {
        *slot = detail;
    }
    Morpheme {
        surface: surface.to_owned(),
        pos: fields[0].to_owned(),
        pos2: fields[1].to_owned(),
        conj_type: fields[4].to_owned(),
        conj_form: fields[5].to_owned(),
        base: fields[6].to_owned(),
        reading: if fields[7] == "*" {
            String::new()
        } else {
            fields[7].to_owned()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Info, InfoValue, MemoryDictionary};
    use crate::test_support::{entry, fixtures};

    fn morph(line: &str) -> Vec<Morpheme> {
        fixtures()["ja"][line]
            .as_array()
            .unwrap_or_else(|| panic!("no fixture for {line}"))
            .iter()
            .map(|fields| {
                let fields: Vec<&str> = fields
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|f| f.as_str().unwrap())
                    .collect();
                morpheme_from_ipadic(fields[0], fields[1..].iter().copied())
            })
            .collect()
    }

    fn dict() -> MemoryDictionary {
        let read =
            |id, headword: &str, pos: &str, gloss: &str, reading: &str, common: bool| Entry {
                reading: Some(reading.into()),
                common: common.then_some(true),
                ..entry(id, headword, pos, gloss)
            };
        MemoryDictionary::new([
            read(1, "食べる", "verb", "to eat", "たべる", true),
            Entry {
                forms: Some(vec!["御座る".into()]),
                ..read(2, "ござる", "verb", "to be (polite)", "ござる", false)
            },
            read(3, "住む", "verb", "to live", "すむ", true),
            Entry {
                forms: Some(vec!["居る".into()]),
                info: Some(Info(vec![(
                    "usuallyKana".into(),
                    InfoValue::One("true".into()),
                )])),
                ..read(4, "いる", "verb", "to be (animate)", "いる", true)
            },
            Entry {
                keys: vec!["要る".into(), "いる".into()],
                ..read(5, "要る", "verb", "to need", "いる", false)
            },
            read(6, "本", "noun", "book", "ほん", true),
            read(7, "本", "noun", "origin", "もと", false),
            read(8, "言う", "verb", "to say", "いう", true),
        ])
    }

    fn run(line: &str) -> Vec<Token> {
        analyze(&[line], &morph, &dict()).remove(0)
    }

    fn texts(line: &str) -> Vec<String> {
        run(line).into_iter().map(|t| t.text).collect()
    }

    #[test]
    fn keeps_a_whole_conjugation_chain_as_one_word() {
        let tokens = run("野菜を無理やり食べさせられた。");
        let verb = tokens
            .iter()
            .find(|t| t.lemma.as_deref() == Some("食べる"))
            .unwrap();
        assert_eq!(verb.text, "食べさせられた");
        let labels: Vec<_> = verb
            .parts
            .as_ref()
            .unwrap()
            .iter()
            .map(|p| p.label.as_deref())
            .collect();
        assert_eq!(
            labels,
            [
                None,
                Some("causative"),
                Some("passive / potential"),
                Some("past")
            ]
        );
        assert_eq!(verb.reading.as_deref(), Some("たべさせられた"));
        assert_eq!(verb.gloss.as_deref(), Some("to eat"));
        assert_eq!(verb.item_key.as_deref(), Some("食べる|たべる"));
    }

    #[test]
    fn does_not_split_polite_negatives_apart() {
        let tokens = run("申し訳ございませんでした。");
        assert_eq!(
            tokens.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(),
            ["申し訳", "ございませんでした", "。"]
        );
        assert_eq!(tokens[1].lemma.as_deref(), Some("ござる"));
        assert!(!tokens[2].is_word);
    }

    #[test]
    fn attaches_te_forms_and_contractions_but_keeps_helper_verbs_separate() {
        assert_eq!(
            texts("東京に住んでいる友達が来る。"),
            ["東京", "に", "住んで", "いる", "友達", "が", "来る", "。"]
        );
        assert_eq!(
            texts("行かなきゃいけないって言ってたじゃん。"),
            ["行かなきゃ", "いけない", "って", "言ってたじゃん", "。"]
        );
        assert_eq!(texts("全部食べちゃった。"), ["全部", "食べちゃった", "。"]);
    }

    #[test]
    fn keeps_the_copula_as_its_own_word_after_a_noun() {
        assert_eq!(texts("これは本だ。"), ["これ", "は", "本", "だ", "。"]);
        assert_eq!(
            texts("この本は読みやすいです。"),
            ["この", "本", "は", "読みやすい", "です", "。"]
        );
    }

    #[test]
    fn picks_the_entry_matching_reading_and_usual_spelling() {
        let hon = run("これは本だ。")
            .into_iter()
            .find(|t| t.text == "本")
            .unwrap();
        assert_eq!(hon.gloss.as_deref(), Some("book"));
        let iru = run("東京に住んでいる友達が来る。")
            .into_iter()
            .find(|t| t.text == "いる")
            .unwrap();
        assert_eq!(iru.gloss.as_deref(), Some("to be (animate)"));
    }

    #[test]
    fn keeps_offsets_that_reproduce_the_line() {
        let line = "東京に住んでいる友達が来る。";
        let utf16: Vec<u16> = line.encode_utf16().collect();
        for t in run(line) {
            assert_eq!(
                String::from_utf16(&utf16[t.start as usize..t.end as usize]).unwrap(),
                t.text
            );
        }
    }

    #[test]
    fn marks_proper_nouns_as_names() {
        let morph = |_: &str| {
            vec![
                morpheme_from_ipadic(
                    "田中",
                    [
                        "名詞",
                        "固有名詞",
                        "人名",
                        "姓",
                        "*",
                        "*",
                        "田中",
                        "タナカ",
                        "タナカ",
                    ],
                ),
                morpheme_from_ipadic(
                    "さん",
                    [
                        "名詞", "接尾", "人名", "*", "*", "*", "さん", "サン", "サン",
                    ],
                ),
                morpheme_from_ipadic(
                    "の",
                    ["助詞", "連体化", "*", "*", "*", "*", "の", "ノ", "ノ"],
                ),
                morpheme_from_ipadic(
                    "本",
                    ["名詞", "一般", "*", "*", "*", "*", "本", "ホン", "ホン"],
                ),
            ]
        };
        let tokens = analyze(&["田中さんの本"], &morph, &dict()).remove(0);
        let pos: Vec<_> = tokens.iter().map(|t| t.pos.as_deref()).collect();
        // さん joins its name (LANG-43).
        assert_eq!(pos, [Some("name"), Some("particle"), Some("noun")]);
        assert_eq!(tokens[0].text, "田中さん");
        let classes = crate::knowledge::ignore::classify_line(&tokens);
        assert_eq!(classes[0], Some(crate::knowledge::AutoIgnore::Name));
        assert_eq!(classes[2], None);
    }

    #[test]
    fn fills_gaps_the_tokeniser_skipped() {
        let morph = |_: &str| {
            vec![morpheme_from_ipadic(
                "本",
                ["名詞", "一般", "*", "*", "*", "*", "本", "ホン", "ホン"],
            )]
        };
        let tokens = analyze(&[" 本 😀"], &morph, &dict()).remove(0);
        let summary: Vec<_> = tokens
            .iter()
            .map(|t| (t.text.as_str(), t.start, t.end, t.is_word))
            .collect();
        assert_eq!(
            summary,
            [(" ", 0, 1, false), ("本", 1, 2, true), (" 😀", 2, 5, false)]
        );
    }
}
