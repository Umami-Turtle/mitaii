//! Japanese words the tokeniser reads or cuts wrongly in spoken lines
//! (W61, from 153 subtitle lines checked by hand).
//!
//! [`mend`] corrects morphemes before they are joined into words: 行った read
//! as 行う, いい as 言い, かった after a Kansai ん, おにいちゃん cut to pieces.
//! [`join`] puts dictionary words back together the tokeniser cut into nouns
//! or into a verb and a verb: 洗濯|物, 看護|師, 二|人, 食べ|過ぎて, なん|で.

use super::ja_words::Affix;
use super::{Morpheme, Token, TokenPart, apply_entries, item_key};
use crate::dict::{Entry, Found};
use std::rc::Rc;

fn has(found: &Found, word: &str, pos: &[&str]) -> bool {
    found.get(word).iter().any(|e| e.pos.iter().any(|p| pos.contains(&p.as_str())))
}

/// Said when a clause opens with them, they are words of their own and not
/// the verb they come from.
const SET_WORDS: &[&str] = &["いらっしゃいませ", "しまった", "いってきます", "行ってきます", "いってらっしゃい", "行ってらっしゃい", "やったー", "やったあ"];

/// Family words, cut to pieces when written in kana.
const FAMILY: &[&str] = &[
    "おにいちゃん", "おねえちゃん", "おにいさん", "おねえさん", "おとうさん", "おかあさん", "おじいちゃん", "おばあちゃん", "おじいさん", "おばあさん", "おじちゃん", "おばちゃん",
    "にいちゃん", "ねえちゃん", "にいさん", "ねえさん",
];

/// Corrects the tokeniser's reading of single morphemes.
pub(super) fn mend(morphemes: &mut Vec<Morpheme>, found: &Found) {
    set_words(morphemes, found);
    no_way(morphemes, found);
    family(morphemes, found);
    let mut i = 0;
    while i < morphemes.len() {
        let surface = |j: Option<usize>| j.and_then(|j| morphemes.get(j)).map_or("", |m: &Morpheme| m.surface.as_str());
        let here = &morphemes[i];
        let (before, next) = (surface(i.checked_sub(1)), surface(Some(i + 1)));
        match (here.surface.as_str(), here.base.as_str()) {
            // どこ行った, 学校に行って: 行う needs its を.
            ("行っ", "行う") if !morphemes[..i].iter().rev().take(6).any(|m| m.surface == "を") => {
                let m = &mut morphemes[i];
                m.base = "行く".into();
                m.reading = "イッ".into();
            }
            // もういい: not いう before the end of the clause.
            ("いい", "いう" | "いく" | "いい") if here.pos == "動詞" && !matches!(next, "ます" | "たい" | "ながら" | "ませ" | "まし") => {
                let m = &mut morphemes[i];
                m.pos = "形容詞".into();
                m.pos2 = "自立".into();
                m.base = "いい".into();
                m.conj_type = "形容詞・イイ".into();
            }
            // 雨が降りそう: rain falls (降る), nobody gets off (降りる).
            ("降り", "降りる") if morphemes[..i].iter().any(|m| matches!(m.surface.as_str(), "雨" | "雪" | "大雨" | "大雪" | "にわか雨" | "霰" | "雹")) => {
                let m = &mut morphemes[i];
                m.base = "降る".into();
                m.reading = "フリ".into();
                m.conj_type = "五段・ラ行".into();
            }
            // 知らんかった: Kansai past negative, one word with its verb.
            ("かっ", "かる") if before == "ん" => {
                let m = &mut morphemes[i];
                m.pos = "助動詞".into();
                m.pos2 = "*".into();
                m.base = "んかった".into();
                m.conj_type = "形容詞・イ段".into();
            }
            // 今それどころじゃない: 今 alone is いま.
            ("今", _) if here.pos == "接頭詞" && !matches!(next, "回" | "度" | "年度" | "週" | "月" | "世紀" | "シーズン" | "大会" | "後" | "夜" | "晩" | "朝" | "学期") => {
                let m = &mut morphemes[i];
                m.pos = "名詞".into();
                m.pos2 = "副詞可能".into();
                m.base = "今".into();
                m.reading = "イマ".into();
            }
            _ => {}
        }
        i += 1;
    }
}

fn family(morphemes: &mut Vec<Morpheme>, found: &Found) {
    for i in 0..morphemes.len() {
        let mut text = String::new();
        for n in 1..=6.min(morphemes.len().saturating_sub(i)) {
            text.push_str(&morphemes[i + n - 1].surface);
            if n > 1 && FAMILY.contains(&text.as_str()) && found.has(&text) {
                let reading = super::ja::to_katakana(&text);
                morphemes.splice(i..i + n, [Morpheme { surface: text.clone(), pos: "名詞".into(), pos2: "一般".into(), base: text, reading, ..Default::default() }]);
                break;
            }
        }
    }
}

/// やだ, もうやだ, やだよ: "no way", not や and だ. After a noun it may be
/// 屋 and だ (そばやだ).
fn no_way(morphemes: &mut Vec<Morpheme>, found: &Found) {
    let at = (0..morphemes.len().saturating_sub(1)).find(|&i| {
        morphemes[i].surface == "や" && morphemes[i + 1].surface == "だ" && (i == 0 || matches!(morphemes[i - 1].pos.as_str(), "記号" | "副詞" | "感動詞" | "フィラー" | "接続詞"))
    });
    if let Some(i) = at.filter(|_| found.has("やだ")) {
        morphemes.splice(i..i + 2, [Morpheme { surface: "やだ".into(), pos: "感動詞".into(), pos2: "*".into(), base: "やだ".into(), reading: "ヤダ".into(), ..Default::default() }]);
    }
}

fn set_words(morphemes: &mut Vec<Morpheme>, found: &Found) {
    let mut i = 0;
    while i < morphemes.len() {
        let opens = i == 0 || morphemes[i - 1].pos == "記号";
        if opens {
            for n in (2..=5.min(morphemes.len() - i)).rev() {
                let text: String = morphemes[i..i + n].iter().map(|m| m.surface.as_str()).collect();
                let ends = morphemes.get(i + n).is_none_or(|m| m.pos == "記号");
                // やった！ is a cheer; やった。 may be "did it".
                let cheer = text == "やった" && morphemes.get(i + n).is_some_and(|m| m.surface.starts_with(['！', '!']));
                if ends && (cheer || SET_WORDS.contains(&text.as_str())) && found.has(&text) {
                    let reading: String = morphemes[i..i + n].iter().map(|m| m.reading.as_str()).collect();
                    morphemes.splice(
                        i..i + n,
                        [Morpheme { surface: text.clone(), pos: "感動詞".into(), pos2: "*".into(), base: text, reading, ..Default::default() }],
                    );
                    break;
                }
            }
        }
        i += 1;
    }
}

/// Adverbs and small words written as a noun and a particle.
const WITH_PARTICLE: &[&str] = &["なんで", "何で", "別に", "かどうか", "誰か", "何か", "どこか", "いつか", "だってば", "ってば", "本当に", "いつまで", "なんとか", "何とか", "どうか", "それとも"];

/// Readings the tokeniser gets wrong for a word standing by itself.
const USUAL_READING: &[(&str, &str)] = &[("何時", "なんじ"), ("角", "かど"), ("殿", "との"), ("日本", "にほん"), ("物", "もの"), ("辺", "へん"), ("何か", "なにか"), ("誰か", "だれか")];

fn is_noun(t: &Token) -> bool {
    t.is_word && t.parts.is_none() && t.pos.as_deref() == Some("noun")
}

/// The best of the entries for a joined word, those with `reading` first.
fn ranked(entries: &[Rc<Entry>], reading: &str) -> Vec<Rc<Entry>> {
    let mut out = entries.to_vec();
    out.sort_by_key(|e| (e.reading.as_deref() != Some(reading), !e.is_common(), e.freq.unwrap_or(u32::MAX)));
    out
}

fn reading_of(t: &Token) -> String {
    t.reading.clone().unwrap_or_else(|| super::ja::to_hiragana(&t.text))
}

fn whole(run: &[Token], lemma: String, entries: &[Rc<Entry>], pos: &str) -> Token {
    let text: String = run.iter().map(|t| t.text.as_str()).collect();
    let said: String = run.iter().map(reading_of).collect();
    let mut token = Token::new(&text, run[0].start, true);
    let ranked = ranked(entries, &said);
    apply_entries(&mut token, &ranked);
    token.item_key = Some(item_key(&lemma, ranked.first().and_then(|e| e.reading.as_deref())));
    // A word of nouns is read as the dictionary says (二人 ふたり); an
    // inflected one as its pieces are.
    if lemma != text {
        token.reading = Some(said);
    }
    token.lemma = Some(lemma);
    token.pos = Some(pos.into());
    token
}

/// Puts words the dictionary has whole back together.
pub(super) fn join(tokens: &mut Vec<Token>, kinds: &mut Vec<Affix>, found: &Found) {
    let mut i = 0;
    while i < tokens.len() {
        if let Some((n, token)) = joined_at(tokens, kinds, i, found) {
            tokens.splice(i..i + n, [token]);
            kinds.splice(i..i + n, [Affix::None]);
        }
        i += 1;
    }
    for t in tokens.iter_mut().filter(|t| t.is_word) {
        if let Some((_, reading)) = USUAL_READING.iter().find(|(w, r)| *w == t.text && t.reading.as_deref() != Some(r)) {
            let entries = found.get(&t.text);
            if entries.iter().any(|e| e.reading.as_deref() == Some(reading)) {
                let (lemma, pos) = (t.lemma.clone(), t.pos.clone());
                apply_entries(t, &ranked(&entries, reading));
                t.item_key = Some(item_key(&t.text, Some(reading)));
                t.lemma = lemma;
                t.pos = pos;
            }
            t.reading = Some((*reading).into());
        }
    }
}

fn joined_at(tokens: &[Token], kinds: &[Affix], i: usize, found: &Found) -> Option<(usize, Token)> {
    let touching = |n: usize| tokens[i..i + n].windows(2).all(|w| w[0].end == w[1].start && w[1].is_word);
    if !tokens[i].is_word {
        return None;
    }
    for n in (2..=4.min(tokens.len() - i)).rev() {
        if !touching(n) {
            continue;
        }
        let run = &tokens[i..i + n];
        let text: String = run.iter().map(|t| t.text.as_str()).collect();
        // 何でもない is 何 + で + も, not "why".
        let every = text == "何で" && tokens.get(i + n).is_some_and(|t| t.text == "も");
        if WITH_PARTICLE.contains(&text.as_str()) && found.has(&text) && !every {
            // だってば and いつまで end there; 何かが and 誰かに go on.
            return Some((n, whole(run, text.clone(), &found.get(&text), if text.ends_with('に') || text.ends_with('で') { "adv" } else { "particle_word" }).with_entry_pos(found)));
        }
        // 洗濯物, 会社員, 二人, 一日, ラーメン屋.
        let nouns = run.iter().all(is_noun) && kinds[i] != Affix::Prefix && kinds[i..i + n].iter().zip(run).skip(1).all(|(k, t)| *k != Affix::Suffix || !name_like(&t.text));
        // 二人 (ふたり) and 三日 (みっか) are words to learn; 三人 and 三回 are a number and what is counted.
        let counted = numeral(&run[0].text) && text != "一日" && {
            let said: String = run.iter().map(reading_of).collect();
            found.get(&text).iter().any(|e| e.reading.as_deref() == Some(said.as_str()))
        };
        if nouns && !counted && text.chars().count() <= 8 && has(found, &text, &["noun", "adv", "adj", "counter", "suffix"]) {
            let mut token = whole(run, text.clone(), &found.get(&text), "noun");
            if token.reading.is_none() {
                token.reading = Some(run.iter().map(reading_of).collect());
            }
            return Some((n, token));
        }
    }
    let (a, b) = (&tokens[i], tokens.get(i + 1).filter(|b| b.is_word && b.start == tokens[i].end)?);
    let lemma = format!("{}{}", a.text, b.lemma.as_deref()?);
    // 食べ過ぎて, 取り込んで: a verb's stem and a verb.
    let stem = a.pos.as_deref() == Some("verb") && a.parts.is_none() && a.lemma.as_deref() != Some(a.text.as_str()) && !a.text.ends_with(['て', 'で', 'た', 'だ']);
    // 気持ち悪い.
    let noun_adj = is_noun(a) && a.text.chars().count() >= 2 && b.pos.as_deref() == Some("adj");
    let pos = b.pos.as_deref()?;
    if (stem && pos == "verb" || noun_adj) && has(found, &lemma, &[pos]) {
        let mut token = whole(&[a.clone(), b.clone()], lemma, &found.get(&format!("{}{}", a.text, b.lemma.as_deref()?)), pos);
        token.parts = b.parts.clone().map(|mut parts| {
            if let Some(first) = parts.first_mut() {
                first.text = format!("{}{}", a.text, first.text);
                first.lemma = token.lemma.clone();
            }
            parts
        });
        return Some((2, token));
    }
    // 食べすぎた where the dictionary has no such word: "too much" on the verb.
    if stem && matches!(b.lemma.as_deref(), Some("過ぎる" | "すぎる")) {
        let mut token = Token::new(&format!("{}{}", a.text, b.text), a.start, true);
        token.lemma = a.lemma.clone();
        token.pos = a.pos.clone();
        token.entry_ids = a.entry_ids.clone();
        token.gloss = a.gloss.clone();
        token.item_key = a.item_key.clone();
        token.reading = Some(format!("{}{}", reading_of(a), reading_of(b)));
        let mut parts = vec![
            TokenPart { text: a.text.clone(), lemma: a.lemma.clone(), ..Default::default() },
            TokenPart { text: b.parts.as_ref().and_then(|p| p.first()).map_or(b.text.clone(), |p| p.text.clone()), label: Some("too much".into()), ..Default::default() },
        ];
        parts.extend(b.parts.iter().flat_map(|p| p.iter().skip(1).cloned()));
        token.parts = Some(parts);
        return Some((2, token));
    }
    None
}

fn numeral(text: &str) -> bool {
    text.chars().all(|c| "〇一二三四五六七八九十百千万億0123456789０１２３４５６７８９".contains(c))
}

/// Endings [`super::ja_words`] joins itself, with what they add.
fn name_like(text: &str) -> bool {
    matches!(text, "さん" | "様" | "さま" | "ちゃん" | "くん" | "君" | "殿" | "氏" | "たち" | "達" | "ら" | "的" | "化" | "性" | "中")
}

impl Token {
    /// The part of speech of its best entry, for words of mixed pieces.
    fn with_entry_pos(mut self, found: &Found) -> Self {
        let best = self.entry_ids.as_ref().and_then(|ids| ids.first().copied());
        self.pos = found.get(&self.text).iter().find(|e| Some(e.id) == best).and_then(|e| e.pos.first().cloned());
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::test_support::entry;

    fn m(surface: &str, pos: &str, base: &str, reading: &str) -> Morpheme {
        Morpheme { surface: surface.into(), pos: pos.into(), base: base.into(), reading: reading.into(), ..Default::default() }
    }

    fn mended(line: Vec<Morpheme>, dict: &MemoryDictionary) -> Vec<(String, String)> {
        let mut line = line;
        mend(&mut line, &Found::new(dict));
        line.into_iter().map(|m| (m.surface, m.base)).collect()
    }

    #[test]
    fn going_is_not_carrying_out() {
        let dict = MemoryDictionary::new([]);
        let itta = || m("行っ", "動詞", "行う", "オコナッ");
        assert_eq!(mended(vec![m("どこ", "名詞", "どこ", "ドコ"), itta()], &dict)[1].1, "行く");
        assert_eq!(mended(vec![m("式", "名詞", "式", "シキ"), m("を", "助詞", "を", "ヲ"), itta()], &dict)[2].1, "行う");
    }

    #[test]
    fn set_words_open_a_clause_and_family_words_stand_anywhere() {
        let dict = MemoryDictionary::new([entry(1, "しまった", "intj", "damn"), entry(2, "おにいちゃん", "noun", "brother")]);
        let shimatta = || [m("しまっ", "動詞", "しまる", "シマッ"), m("た", "助動詞", "た", "タ")];
        let stop = || m("、", "記号", "、", "、");
        assert_eq!(mended([shimatta().to_vec(), vec![stop()]].concat(), &dict).len(), 2);
        assert_eq!(mended([vec![m("店", "名詞", "店", "ミセ")], shimatta().to_vec()].concat(), &dict).len(), 3);
        let pieces = vec![m("お", "接頭詞", "お", "オ"), m("に", "助詞", "に", "ニ"), m("い", "動詞", "いる", "イ"), m("ちゃん", "名詞", "ちゃん", "チャン"), m("は", "助詞", "は", "ハ")];
        assert_eq!(mended(pieces, &dict)[0].0, "おにいちゃん");
    }

    #[test]
    fn cheers_and_refusals() {
        let dict = MemoryDictionary::new([entry(1, "やった", "intj", "hooray"), entry(2, "やだ", "intj", "no way")]);
        let yatta = |end: &str| vec![m("やっ", "動詞", "やる", "ヤッ"), m("た", "助動詞", "た", "タ"), m(end, "記号", end, end)];
        assert_eq!(mended(yatta("！"), &dict)[0].1, "やった");
        assert_eq!(mended(yatta("。"), &dict)[0].1, "やる");
        let yada = |before: Morpheme| vec![before, m("や", "助詞", "や", "ヤ"), m("だ", "助動詞", "だ", "ダ"), m("よ", "助詞", "よ", "ヨ")];
        assert_eq!(mended(yada(m("もう", "副詞", "もう", "モウ")), &dict)[1].1, "やだ");
        assert_eq!(mended(yada(m("そば", "名詞", "そば", "ソバ")), &dict).len(), 4);
    }

    fn noun(text: &str, start: u32, reading: &str) -> Token {
        let mut t = Token::new(text, start, true);
        t.pos = Some("noun".into());
        t.reading = Some(reading.into());
        t
    }

    fn with_reading(id: u32, word: &str, reading: &str) -> Entry {
        Entry { reading: Some(reading.into()), ..entry(id, word, "noun", "x") }
    }

    #[test]
    fn nouns_the_dictionary_has_whole_are_joined_but_counts_are_not() {
        let dict = MemoryDictionary::new([with_reading(1, "洗濯物", "せんたくもの"), with_reading(2, "二人", "ふたり"), with_reading(3, "三人", "さんにん")]);
        let joined = |a: Token, b: Token| {
            let mut tokens = vec![a, b];
            join(&mut tokens, &mut vec![Affix::None; 2], &Found::new(&dict));
            tokens.iter().map(|t| format!("{}[{}]", t.text, t.reading.as_deref().unwrap_or(""))).collect::<Vec<_>>()
        };
        assert_eq!(joined(noun("洗濯", 0, "せんたく"), noun("物", 2, "ぶつ")), ["洗濯物[せんたくもの]"]);
        assert_eq!(joined(noun("二", 0, "に"), noun("人", 1, "にん")), ["二人[ふたり]"]);
        assert_eq!(joined(noun("三", 0, "さん"), noun("人", 1, "にん")).len(), 2);
    }
}
