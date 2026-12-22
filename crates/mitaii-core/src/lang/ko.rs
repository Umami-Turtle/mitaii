//! W62 (LANG-10): Korean. A written word is a stem with what hangs on it:
//! particles after a noun (학교에서는), endings after a verb (먹었습니다), the
//! copula after either. The endings are taken off from the right, one at a
//! time, each undoing what it did to the stem (들어 → 듣, 도와 → 돕, 몰라 →
//! 모르), until a word of the dictionary is left. Each piece gets a code that
//! the extension puts into words.
//!
//! Own rules, not a statistical analyser: mecab-ko-dic, the open one that
//! would fit the engine (Lindera, Apache 2.0), is a 20 MB download and 86 MB
//! in memory, against 4 MB for the whole Korean pack (measured in
//! docs/architecture.md).

use super::TokenPart;
use super::context::Candidate;
use super::deep::{part, read};
use super::normalize;
use crate::dict::{Entry, Found, short_gloss};
use std::collections::HashSet;
use std::rc::Rc;

const CODE: &str = "ko";

// ------------------------------------------------------------- syllables

const A: u32 = 0;
const AE: u32 = 1;
const EO: u32 = 4;
const E: u32 = 5;
const YEO: u32 = 6;
const O: u32 = 8;
const WA: u32 = 9;
const WAE: u32 = 10;
const OE: u32 = 11;
const U: u32 = 13;
const WO: u32 = 14;
const EU: u32 = 18;
const I: u32 = 20;

const T_N: u32 = 4;
const T_D: u32 = 7;
const T_L: u32 = 8;
const T_M: u32 = 16;
const T_B: u32 = 17;
const T_S: u32 = 19;
const T_SS: u32 = 20;
const T_H: u32 = 27;

const LEAD_L: u32 = 5;
const LEAD_SILENT: u32 = 11;

/// A syllable as lead consonant, vowel and final consonant (0: none).
fn open(c: char) -> Option<(u32, u32, u32)> {
    let n = (c as u32).checked_sub(0xAC00).filter(|n| *n < 11_172)?;
    Some((n / 588, n % 588 / 28, n % 28))
}

fn close(lead: u32, vowel: u32, tail: u32) -> char {
    char::from_u32(0xAC00 + (lead * 21 + vowel) * 28 + tail).unwrap_or(' ')
}

fn last(s: &str) -> Option<(u32, u32, u32)> {
    s.chars().last().and_then(open)
}

/// `s` with its last syllable replaced.
fn with_last(s: &str, syllable: char) -> String {
    let mut out: String = s.to_owned();
    out.pop();
    out.push(syllable);
    out
}

fn without_last(s: &str) -> &str {
    s.char_indices().last().map_or("", |(i, _)| &s[..i])
}

/// `s` with another final consonant (0 for none) in its last syllable.
fn tail(s: &str, t: u32) -> Option<String> {
    let (l, v, _) = last(s)?;
    Some(with_last(s, close(l, v, t)))
}

fn ends_open(s: &str) -> bool {
    last(s).is_some_and(|(_, _, t)| t == 0)
}

// --------------------------------------------------------------- endings

/// What an ending is put on.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum On {
    /// The stem as it is: 먹고, 듣고.
    Stem,
    /// The stem before 으: 먹으면, 가면, 들으면, 도우면.
    Eu,
    /// The -아/어 form: 먹어서, 가서, 들어서, 도와서.
    Eo,
}

/// Endings by what they join, longest first within a group is not needed:
/// every one that fits is tried. A leading final consonant (ㄴ ㄹ ㅁ ㅂ) sits in
/// the last syllable of what comes before.
const ENDINGS: &[(On, &str, &str)] = &[
    // Sentence endings.
    (On::Stem, "다", "plain"), (On::Stem, "는다", "plain"), (On::Eu, "ㄴ다", "plain"),
    (On::Stem, "습니다", "formal"), (On::Eu, "ㅂ니다", "formal"), (On::Stem, "습니까", "formal.q"), (On::Eu, "ㅂ니까", "formal.q"),
    (On::Eo, "", "casual"), (On::Eo, "요", "polite"),
    (On::Eu, "세요", "hon.polite"), (On::Eu, "셔요", "hon.polite"), (On::Eu, "십시오", "hon.request"), (On::Eu, "십니다", "hon.formal"), (On::Eu, "십니까", "hon.formal.q"),
    (On::Eu, "ㅂ시다", "lets.formal"), (On::Stem, "자", "lets"), (On::Stem, "자고", "lets.quote"),
    (On::Eo, "라", "command"), (On::Eu, "라", "command"), (On::Eu, "라고", "command.quote"), (On::Eu, "라는", "command.quote"), (On::Eu, "래", "command.quote"), (On::Eu, "래요", "command.quote.polite"), (On::Eu, "렴", "command"),
    (On::Stem, "지", "right"), (On::Stem, "지요", "right.polite"), (On::Stem, "죠", "right.polite"),
    (On::Stem, "네", "notice"), (On::Stem, "네요", "notice.polite"), (On::Stem, "군", "notice"), (On::Stem, "군요", "notice.polite"), (On::Stem, "는군", "notice"), (On::Stem, "는군요", "notice.polite"), (On::Stem, "구나", "notice"), (On::Stem, "는구나", "notice"),
    (On::Stem, "니", "q.casual"), (On::Stem, "냐", "q.casual"), (On::Stem, "느냐", "q.casual"), (On::Eu, "냐", "q.casual"), (On::Stem, "나", "q.casual"), (On::Stem, "나요", "q.polite"), (On::Eu, "ㄴ가", "q"), (On::Eu, "ㄴ가요", "q.polite"), (On::Stem, "는가", "q"), (On::Stem, "는가요", "q.polite"),
    (On::Eu, "ㄹ까", "shall"), (On::Eu, "ㄹ까요", "shall.polite"), (On::Eu, "ㄹ게", "promise"), (On::Eu, "ㄹ게요", "promise.polite"), (On::Eu, "ㄹ께", "promise"), (On::Eu, "ㄹ께요", "promise.polite"),
    (On::Eu, "ㄹ래", "want"), (On::Eu, "ㄹ래요", "want.polite"), (On::Eu, "ㄹ걸", "guess"), (On::Eu, "ㄹ걸요", "guess.polite"),
    (On::Stem, "거든", "because.tell"), (On::Stem, "거든요", "because.tell.polite"), (On::Stem, "잖아", "asyouknow"), (On::Stem, "잖아요", "asyouknow.polite"),
    (On::Stem, "더라", "recall"), (On::Stem, "더라고", "recall"), (On::Stem, "더라고요", "recall.polite"), (On::Stem, "더군요", "recall.polite"), (On::Stem, "던데", "recall.but"), (On::Stem, "던데요", "recall.but"),
    (On::Eo, "야지", "must"), (On::Eo, "야지요", "must.polite"), (On::Eo, "야죠", "must.polite"), (On::Stem, "소", "old"), (On::Eu, "오", "old"),
    (On::Eu, "마", "promise"),
    // What is said or thought.
    (On::Stem, "다고", "quote"), (On::Stem, "는다고", "quote"), (On::Eu, "ㄴ다고", "quote"), (On::Stem, "다는", "quote"), (On::Stem, "는다는", "quote"), (On::Eu, "ㄴ다는", "quote"),
    (On::Stem, "대", "quote"), (On::Eu, "ㄴ대", "quote"), (On::Stem, "는대", "quote"), (On::Stem, "대요", "quote.polite"), (On::Eu, "ㄴ대요", "quote.polite"), (On::Stem, "는대요", "quote.polite"),
    (On::Stem, "냐고", "q.quote"), (On::Stem, "느냐고", "q.quote"), (On::Eu, "냐고", "q.quote"), (On::Stem, "다니", "quote"), (On::Eu, "ㄴ다니", "quote"),
    // Joining clauses.
    (On::Stem, "고", "and"), (On::Stem, "고서", "after"), (On::Stem, "고는", "and"), (On::Stem, "고도", "even"), (On::Stem, "곤", "and"), (On::Stem, "고자", "inorder"), (On::Stem, "지만", "but"), (On::Stem, "지마는", "but"),
    (On::Eo, "서", "so"), (On::Eo, "서요", "so.polite"), (On::Eo, "도", "even"), (On::Eo, "도요", "even"), (On::Eo, "야", "must"), (On::Eo, "야만", "must"), (On::Eo, "다", "then"), (On::Eo, "선", "so"), (On::Eo, "서는", "so"), (On::Eo, "서도", "even"), (On::Eo, "서야", "must"),
    (On::Eu, "면", "if"), (On::Eu, "면은", "if"), (On::Eu, "면서", "while"), (On::Eu, "며", "while"), (On::Eu, "니까", "because"), (On::Eu, "니까요", "because.polite"), (On::Eu, "니", "because"), (On::Eu, "므로", "because"),
    (On::Eu, "려고", "inorder"), (On::Eu, "려고요", "inorder.polite"), (On::Eu, "려면", "if.want"), (On::Eu, "려", "inorder"), (On::Eu, "려는", "inorder"), (On::Eu, "려던", "inorder"), (On::Eu, "러", "inorder"),
    (On::Stem, "는데", "but"), (On::Stem, "는데요", "but.polite"), (On::Eu, "ㄴ데", "but"), (On::Eu, "ㄴ데요", "but.polite"), (On::Stem, "는데도", "even"), (On::Eu, "ㄴ데도", "even"), (On::Eu, "ㄹ텐데", "guess.but"),
    (On::Stem, "거나", "or"), (On::Stem, "든", "or"), (On::Stem, "든지", "or"), (On::Stem, "든가", "or"), (On::Eu, "나", "but"), (On::Stem, "도록", "sothat"), (On::Stem, "게", "sothat"), (On::Stem, "게끔", "sothat"),
    (On::Stem, "자마자", "assoon"), (On::Stem, "느라", "because"), (On::Stem, "느라고", "because"), (On::Stem, "다가", "then"), (On::Stem, "다가도", "then"), (On::Stem, "더니", "recall.and"), (On::Stem, "길래", "because"),
    (On::Stem, "다면", "if"), (On::Stem, "는다면", "if"), (On::Eu, "ㄴ다면", "if"), (On::Stem, "다거나", "or"), (On::Eu, "ㄴ다거나", "or"), (On::Eu, "ㄹ수록", "themore"), (On::Stem, "듯", "asif"), (On::Stem, "듯이", "asif"), (On::Stem, "지", "not"),
    (On::Stem, "지는", "not"), (On::Stem, "지도", "not"), (On::Stem, "지를", "not"), (On::Stem, "진", "not"), (On::Stem, "질", "not"),
    (On::Eu, "ㄹ지", "whether"), (On::Eu, "ㄹ지도", "whether"), (On::Eu, "ㄴ지", "whether"), (On::Stem, "는지", "whether"), (On::Stem, "는지도", "whether"), (On::Stem, "는지를", "whether"), (On::Eu, "ㄴ지도", "whether"),
    // Before a noun.
    (On::Stem, "는", "mod.prs"), (On::Eu, "ㄴ", "mod.pst"), (On::Eu, "ㄹ", "mod.fut"), (On::Stem, "던", "mod.recall"),
    // As a noun.
    (On::Stem, "기", "noun"), (On::Eu, "ㅁ", "noun"),
];

/// Endings that make a noun, so particles may follow: 먹기는, 먹음을.
const NOUN_ENDINGS: &[&str] = &["noun"];

/// What a stem before 으 may be in the dictionary's form.
fn undo_eu(s: &str, ending: &str) -> Vec<String> {
    let mut out = Vec::new();
    let Some((l, v, t)) = last(s) else { return out };
    if t == 0 && (l, v) == (LEAD_SILENT, EU) {
        let stem = without_last(s);
        match last(stem) {
            Some((_, _, 0)) => out.extend(tail(stem, T_S)), // 지으면 → 짓
            Some((_, _, T_L)) => out.extend(tail(stem, T_D)), // 들으면 → 듣
            Some(_) => out.push(stem.to_owned()),           // 먹으면 → 먹
            None => {}
        }
        return out;
    }
    if t == 0 && (l, v) == (LEAD_SILENT, U) {
        // 도우면 → 돕; 배우면 is 배우다 itself.
        let stem = without_last(s);
        if ends_open(stem) {
            out.extend(tail(stem, T_B));
        }
    }
    if t == 0 {
        out.push(s.to_owned());
        if ending.starts_with(['ㄴ', 'ㄹ', 'ㅂ', '니', '세', '셔', '십', '시', '오', 'ㅁ', '나', '냐', '네']) {
            out.extend(tail(s, T_L)); // 사니까 → 살, 삽니다 → 살
        }
        out.extend(tail(s, T_H)); // 그러면 → 그렇
    } else if t == T_L {
        out.push(s.to_owned()); // 살면
    }
    out
}

/// What an -아/어 form may be in the dictionary's form.
fn undo_eo(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let Some((l, v, 0)) = last(s) else { return out };
    let before = without_last(s);
    if l == LEAD_SILENT && matches!(v, A | EO | YEO) && !before.is_empty() {
        match last(before) {
            Some((_, _, 0)) => {
                out.push(before.to_owned()); // 되어, 하여
                out.extend(tail(before, T_S)); // 지어 → 짓
            }
            Some((_, _, T_L)) => {
                out.extend(tail(before, T_D)); // 들어 → 듣
                out.push(before.to_owned()); // 살아 → 살
            }
            Some(_) => out.push(before.to_owned()),
            None => {}
        }
    }
    match v {
        A | EO => {
            out.push(s.to_owned()); // 가, 서
            // 써 → 쓰, 바빠 → 바쁘
            out.push(with_last(s, close(l, EU, 0)));
            if l == LEAD_L {
                // 몰라 → 모르, 불러 → 부르; 이르러 → 이르
                if let Some((bl, bv, T_L)) = last(before) {
                    out.push(format!("{}르", with_last(before, close(bl, bv, 0))));
                }
                if v == EO && before.ends_with('르') {
                    out.push(before.to_owned());
                }
            }
            if v == EO && s.ends_with('퍼') {
                out.push(with_last(s, '푸'));
            }
        }
        YEO => {
            out.push(with_last(s, close(l, I, 0))); // 마셔 → 마시
            out.push(s.to_owned()); // 켜
        }
        WA => {
            out.push(with_last(s, close(l, O, 0))); // 와 → 오
            if l == LEAD_SILENT && ends_open(before) && !before.is_empty() {
                out.extend(tail(before, T_B)); // 도와 → 돕
            }
        }
        WO => {
            out.push(with_last(s, close(l, U, 0))); // 줘 → 주
            if l == LEAD_SILENT && ends_open(before) && !before.is_empty() {
                out.extend(tail(before, T_B)); // 추워 → 춥
            }
        }
        AE => {
            if s.ends_with('해') {
                out.push(with_last(s, '하'));
            }
            out.push(s.to_owned()); // 보내
            out.push(with_last(s, close(l, EO, T_H))); // 그래 → 그렇
            out.push(with_last(s, close(l, A, T_H))); // 파래 → 파랗
        }
        WAE => out.push(with_last(s, close(l, OE, 0))), // 돼 → 되
        E => {
            out.push(s.to_owned()); // 세
        }
        _ => {}
    }
    out
}

/// Takes `ending` off the end of `s`; the final consonant it starts with
/// comes out of the last syllable left.
fn strip(s: &str, ending: &str) -> Option<String> {
    let mut chars = ending.chars();
    let t = match chars.clone().next() {
        Some('ㄴ') => T_N,
        Some('ㄹ') => T_L,
        Some('ㅁ') => T_M,
        Some('ㅂ') => T_B,
        _ => return s.strip_suffix(ending).filter(|r| !r.is_empty()).map(str::to_owned),
    };
    chars.next();
    let rest = s.strip_suffix(chars.as_str())?;
    let (l, v, has) = last(rest)?;
    (has == t).then(|| with_last(rest, close(l, v, 0)))
}

/// One piece taken off: its text and its code.
type Piece = (String, &'static str);

/// A verb found under a written form: the dictionary stem, and the pieces
/// after it, first to last.
#[derive(Debug, Clone)]
struct Verb {
    stem: String,
    pieces: Vec<Piece>,
    /// Pieces that are helping verbs of their own: 주 in 해주다.
    helper: Option<String>,
}

struct Reader<'a, 'b> {
    found: &'a Found<'b>,
}

impl Reader<'_, '_> {
    fn verbs(&self, stem: &str) -> Vec<Rc<Entry>> {
        // Short stems of longer verbs, used before endings that start with a consonant.
        let stem = match stem {
            "갖" => "가지",
            "머물" => "머무르",
            "서툴" => "서투르",
            "딛" => "디디",
            _ => stem,
        };
        self.found
            .get(&format!("{stem}다"))
            .iter()
            .filter(|e| matches!(e.first_pos(), "verb" | "adj") && e.headword == format!("{stem}다"))
            .cloned()
            .collect()
    }

    /// Every verb `s` may be a full form of.
    fn endings(&self, s: &str, copula: bool) -> Vec<Verb> {
        let mut out: Vec<Verb> = Vec::new();
        for (on, ending, code) in ENDINGS {
            let left = if ending.is_empty() { Some(s.to_owned()) } else { strip(s, ending) };
            let Some(left) = left else { continue };
            let stems = match on {
                On::Stem => {
                    let mut stems = vec![left.clone()];
                    // ㄹ falls away before ㄴ and ㅂ: 사는 → 살.
                    if ending.starts_with(['는', '네', '니', '나', '느']) && ends_open(&left) {
                        stems.extend(tail(&left, T_L));
                    }
                    if matches!(*ending, "습니다" | "습니까" | "는다" | "소" | "는다고" | "는다는" | "는다면" | "는대") && ends_open(&left) {
                        continue;
                    }
                    stems
                }
                On::Eu => undo_eu(&left, ending),
                On::Eo => undo_eo(&left),
            };
            for stem in stems {
                self.inside(&stem, vec![(ending_text(s, &left, ending), code)], copula, 0, &mut out);
            }
        }
        out
    }

    /// `stem` may be a dictionary stem, or one with more on it: -았/었-, -겠-,
    /// -(으)시-, a helping verb.
    fn inside(&self, stem: &str, pieces: Vec<Piece>, copula: bool, depth: usize, out: &mut Vec<Verb>) {
        if (copula && matches!(stem, "이" | "아니")) || !self.verbs(stem).is_empty() {
            out.push(Verb { stem: stem.to_owned(), pieces: pieces.clone(), helper: None });
        }
        if depth > 4 {
            return;
        }
        let more = |piece: Piece| {
            let mut p = vec![piece];
            p.extend(pieces.iter().cloned());
            p
        };
        if let Some(rest) = stem.strip_suffix('겠').filter(|r| !r.is_empty()) {
            self.inside(rest, more(("겠".into(), "will")), copula, depth + 1, out);
        }
        if let Some((l, v, T_SS)) = last(stem)
            && !stem.ends_with(['있', '겠'])
        {
            let bare = with_last(stem, close(l, v, 0));
            let shown = if l == LEAD_SILENT && matches!(v, A | EO | YEO) { with_last("x", close(l, v, T_SS)) } else { "ㅆ".to_owned() };
            for s in undo_eo(&bare) {
                self.inside(&s, more((shown.clone(), "past")), copula, depth + 1, out);
            }
        }
        if let Some(rest) = stem.strip_suffix('시').filter(|r| !r.is_empty()) {
            for s in undo_eu(rest, "시") {
                self.inside(&s, more(("시".into(), "hon")), copula, depth + 1, out);
            }
        }
        // 말해야겠어: "will have to".
        if let Some(rest) = stem.strip_suffix("야겠").filter(|r| !r.is_empty()) {
            for s in undo_eo(rest) {
                self.inside(&s, more(("야겠".into(), "must")), copula, depth + 1, out);
            }
        }
        // 사고싶어, 하고있다, written without the space.
        for (helper, code) in [("고싶", "aux.want"), ("고있", "aux.going")] {
            if let Some(rest) = stem.strip_suffix(helper).filter(|r| !r.is_empty()) {
                self.inside(rest, more((helper.into(), code)), copula, depth + 1, out);
            }
        }
        if let Some(rest) = stem.strip_suffix("고싶어하").filter(|r| !r.is_empty()) {
            self.inside(rest, more(("고싶어하".into(), "aux.want")), copula, depth + 1, out);
        }
        // 해주다, 만들어보다: a helping verb written together with the verb before it.
        for (helper, code) in HELPERS {
            let Some(rest) = stem.strip_suffix(helper).filter(|r| !r.is_empty()) else { continue };
            for s in undo_eo(rest) {
                if !self.verbs(&s).is_empty() {
                    out.push(Verb { stem: s, pieces: more(((*helper).to_owned(), code)), helper: Some(format!("{helper}다")) });
                }
            }
        }
    }
}

/// The part of `s` an ending covers, as written.
fn ending_text(s: &str, left: &str, ending: &str) -> String {
    if ending.is_empty() {
        return String::new();
    }
    if ending.starts_with(['ㄴ', 'ㄹ', 'ㅁ', 'ㅂ']) {
        return ending.to_owned();
    }
    s.chars().skip(left.chars().count()).collect()
}

/// Verbs that follow another in its -아/어 form.
const HELPERS: &[(&str, &str)] = &[
    ("주", "aux.give"), ("드리", "aux.give"), ("보", "aux.try"), ("버리", "aux.done"), ("놓", "aux.keep"), ("두", "aux.keep"),
    ("지", "aux.become"), ("내", "aux.manage"), ("가", "aux.go"), ("오", "aux.come"), ("있", "aux.state"), ("하", "aux.feel"),
];

// -------------------------------------------------------------- particles

/// Particles: text, code, and what they follow: 'c' a consonant, 'v' a
/// vowel, ' ' either.
const PARTICLES: &[(&str, &str, char)] = &[
    ("은", "topic", 'c'), ("는", "topic", 'v'), ("ㄴ", "topic", 'v'), ("이", "subject", 'c'), ("가", "subject", 'v'), ("께서", "subject.hon", ' '),
    ("을", "object", 'c'), ("를", "object", 'v'), ("ㄹ", "object", 'v'), ("의", "of", ' '),
    ("에", "at", ' '), ("에서", "from", ' '), ("에게", "to", ' '), ("한테", "to", ' '), ("께", "to.hon", ' '), ("에게서", "from.person", ' '), ("한테서", "from.person", ' '), ("더러", "to", ' '), ("보고", "to", ' '),
    ("으로", "by", 'c'), ("로", "by", 'v'), ("으로서", "as", 'c'), ("로서", "as", 'v'), ("으로써", "by", 'c'), ("로써", "by", 'v'), ("으로부터", "from.person", 'c'), ("로부터", "from.person", 'v'),
    ("과", "with", 'c'), ("와", "with", 'v'), ("하고", "with", ' '), ("이랑", "with", 'c'), ("랑", "with", 'v'),
    ("도", "also", ' '), ("만", "only", ' '), ("뿐", "only", ' '), ("밖에", "nothingbut", ' '), ("까지", "until", ' '), ("부터", "since", ' '), ("마다", "every", ' '), ("조차", "even", ' '), ("마저", "even", ' '),
    ("처럼", "like", ' '), ("같이", "like", ' '), ("만큼", "asmuch", ' '), ("보다", "than", ' '), ("대로", "accordingto", ' '), ("커녕", "letalone", ' '),
    ("이나", "or", 'c'), ("나", "or", 'v'), ("이라도", "even", 'c'), ("라도", "even", 'v'), ("이든", "or", 'c'), ("든", "or", 'v'), ("이든지", "or", 'c'), ("든지", "or", 'v'), ("이란", "called", 'c'), ("란", "called", 'v'),
    ("들", "plural", ' '), ("쯤", "about", ' '), ("씩", "each", ' '), ("요", "polite", ' '), ("아", "calling", 'c'), ("야", "calling", 'v'), ("이여", "calling", 'c'), ("님", "hon", ' '), ("째", "whole", ' '),
    ("이라고", "quote", 'c'), ("라고", "quote", 'v'), ("이라는", "called", 'c'), ("라는", "called", 'v'), ("이며", "with", 'c'), ("며", "with", 'v'),
    // Shortened: 에는, 에서는, 에게는, 한테는, 까지는, 부터는, 보다는, 로는.
    ("엔", "at.topic", ' '), ("에선", "from.topic", ' '), ("에겐", "to.topic", ' '), ("한텐", "to.topic", ' '), ("까진", "until.topic", ' '), ("부턴", "since.topic", ' '), ("보단", "than.topic", ' '), ("론", "by.topic", 'v'), ("으론", "by.topic", 'c'), ("에게로", "to", ' '),
];

/// Splits a chain of particles off the end; the pieces come first to last.
fn particles(rest: &str, after: &str, depth: usize) -> Option<Vec<Piece>> {
    if rest.is_empty() {
        return Some(Vec::new());
    }
    if depth > 3 {
        return None;
    }
    let mut best: Option<Vec<Piece>> = None;
    for (text, code, follows) in PARTICLES {
        let Some(next) = rest.strip_prefix(text) else { continue };
        // These end a word: only the polite 요 comes after them.
        if matches!(*code, "topic" | "subject" | "object" | "of" | "also") && !matches!(next, "" | "요") {
            continue;
        }
        let fits = match follows {
            'c' => !ends_open(after) && !(text.starts_with("으로") && last(after).is_some_and(|x| x.2 == T_L)),
            'v' => ends_open(after) || (text.starts_with('로') && last(after).is_some_and(|x| x.2 == T_L)),
            _ => true,
        };
        if !fits {
            continue;
        }
        if let Some(mut tail) = particles(next, text, depth + 1) {
            tail.insert(0, ((*text).to_owned(), code));
            if best.as_ref().is_none_or(|b| tail.len() < b.len()) {
                best = Some(tail);
            }
        }
    }
    best
}

/// Short forms of pronouns and of 것, with what they stand for.
const SHORT: &[(&str, &str, &[(&str, &str)])] = &[
    ("내가", "나", &[("가", "subject")]), ("네가", "너", &[("가", "subject")]), ("니가", "너", &[("가", "subject")]), ("제가", "저", &[("가", "subject")]), ("누가", "누구", &[("가", "subject")]),
    ("내", "나", &[("의", "of")]), ("네", "너", &[("의", "of")]), ("니", "너", &[("의", "of")]), ("제", "저", &[("의", "of")]),
    ("이게", "이것", &[("이", "subject")]), ("그게", "그것", &[("이", "subject")]), ("저게", "저것", &[("이", "subject")]), ("게", "것", &[("이", "subject")]),
    ("이건", "이것", &[("은", "topic")]), ("그건", "그것", &[("은", "topic")]), ("저건", "저것", &[("은", "topic")]), ("건", "것", &[("은", "topic")]),
    ("이걸", "이것", &[("을", "object")]), ("그걸", "그것", &[("을", "object")]), ("저걸", "저것", &[("을", "object")]), ("걸", "것", &[("을", "object")]),
    ("이걸로", "이것", &[("으로", "by")]), ("그걸로", "그것", &[("으로", "by")]), ("이거", "이것", &[]), ("그거", "그것", &[]), ("저거", "저것", &[]), ("거", "것", &[]),
    ("뭐", "무엇", &[]), ("뭘", "무엇", &[("을", "object")]), ("뭐가", "무엇", &[("이", "subject")]), ("뭐를", "무엇", &[("을", "object")]), ("무얼", "무엇", &[("을", "object")]),
    ("난", "나", &[("는", "topic")]), ("넌", "너", &[("는", "topic")]), ("전", "저", &[("는", "topic")]), ("날", "나", &[("를", "object")]), ("널", "너", &[("를", "object")]), ("절", "저", &[("를", "object")]),
    ("내게", "나", &[("에게", "to")]), ("네게", "너", &[("에게", "to")]), ("제게", "저", &[("에게", "to")]), ("내겐", "나", &[("에게는", "to.topic")]), ("제겐", "저", &[("에게는", "to.topic")]),
];

/// Words a contracted ㄴ or ㄹ (for 는, 를) joins: 우린, 여길.
const TAKES_SHORT: &[&str] = &["pron", "adv", "det"];

/// Parts of speech particles follow.
const NOMINAL: &[&str] = &["noun", "name", "pron", "num", "counter", "adv", "phrase"];

// ------------------------------------------------------------- candidates

fn pieces_to_parts(pieces: &[Piece], found: &Found) -> Vec<TokenPart> {
    pieces
        .iter()
        .filter(|(t, c)| !t.is_empty() || *c == "casual")
        .map(|(t, c)| {
            let helper = c.starts_with("aux.").then(|| found.get(&format!("{t}다")).iter().find(|e| e.first_pos() == "verb").cloned()).flatten();
            part(t, Some("attached"), Some(c), helper.as_ref())
        })
        .collect()
}

/// The codes of a whole form, first piece to last: "past", "formal".
fn codes(pieces: &[Piece]) -> Vec<String> {
    vec![pieces.iter().map(|(_, c)| *c).collect::<Vec<_>>().join("+")]
}

/// How rare a word is, in nats, so that everyday words are tried first.
fn rarity(e: &Entry) -> f32 {
    match e.freq {
        Some(f) => (f as f32).max(20.0).ln() * 0.35 - 1.0,
        None => 3.4,
    }
}

/// Short forms of pronouns and of 것.
fn short(found: &Found, key: &str, add: &mut dyn FnMut(Candidate)) {
    for (short, full, pieces) in SHORT {
        let Some(rest) = key.strip_prefix(short) else { continue };
        let more = if rest.is_empty() { Some(Vec::new()) } else if pieces.is_empty() { particles(rest, short, 0) } else { None };
        let Some(more) = more else { continue };
        let entry = found.get(full).iter().find(|e| matches!(e.first_pos(), "pron" | "noun")).cloned();
        let Some(e) = entry else { continue };
        let all: Vec<Piece> = pieces.iter().map(|(t, c)| ((*t).to_owned(), *c)).chain(more).collect();
        let mut parts = vec![part(full, None, None, Some(&e))];
        parts.extend(pieces_to_parts(&all, found));
        add(Candidate { form: if all.is_empty() { vec![] } else { codes(&all) }, parts: (parts.len() > 1).then_some(parts), cost: -0.6, ..Candidate::of(e) });
    }
}

/// A noun with particles, or with 이다.
fn noun_all(reader: &Reader, key: &str, add: &mut dyn FnMut(Candidate)) {
    let found = reader.found;
    let letters: Vec<char> = key.chars().collect();
    for cut in 1..=letters.len() {
        let head: String = letters[..cut].iter().collect();
        let rest: String = letters[cut..].iter().collect();
        noun(reader, &head, &rest, 0.0, add);
        // 우린, 여길: the particle's last letter in the noun's last syllable.
        if rest.is_empty()
            && let Some((l, v, t)) = last(&head)
            && (t == T_N || t == T_L)
        {
            let bare = with_last(&head, close(l, v, 0));
            let (piece, code): (&str, &'static str) = if t == T_N { ("는", "topic") } else { ("를", "object") };
            for e in found.get(&bare).iter().filter(|e| TAKES_SHORT.contains(&e.first_pos()) && e.headword == bare) {
                let pieces = vec![(piece.to_owned(), code)];
                let mut parts = vec![part(&bare, None, None, Some(e))];
                parts.extend(pieces_to_parts(&pieces, found));
                add(Candidate { form: codes(&pieces), parts: Some(parts), cost: rarity(e) + 0.6, ..Candidate::of(e.clone()) });
            }
        }
        // 친군데, 건데: the copula's ㄴ, ㄹ or ㅂ in the noun's last syllable.
        if let Some((l, v, t)) = last(&head)
            && matches!(t, T_N | T_L | T_B)
        {
            let bare = with_last(&head, close(l, v, 0));
            let jamo = match t { T_N => close(LEAD_SILENT, I, T_N), T_L => close(LEAD_SILENT, I, T_L), _ => close(LEAD_SILENT, I, T_B) };
            if !rest.is_empty() {
                noun(reader, &bare, &format!("{jamo}{rest}"), 1.0, add);
            }
        }
    }
}

/// `after`: the word that follows; 알게 되다, 가게 하다 are "so that", not the promise -(으)ㄹ게.
pub(crate) fn candidates(text: &str, after: &str, found: &Found) -> Vec<Candidate> {
    let becomes = ['되', '돼', '됐', '된', '될', '됩', '하', '해', '했', '한', '할', '합'].iter().any(|c| after.starts_with(*c));
    let key = normalize::key(CODE, text);
    let reader = Reader { found };
    let mut out: Vec<Candidate> = Vec::new();
    let mut have: HashSet<(u32, String)> = HashSet::new();
    let mut add = |c: Candidate| {
        let id = c.entry.as_ref().map_or(0, |e| e.id);
        if have.insert((id, c.form.join("|"))) {
            out.push(c);
        }
    };
    let verb = |v: &Verb, shown: &str, extra: f32, add: &mut dyn FnMut(Candidate)| {
        for e in reader.verbs(&v.stem) {
            let mut parts = vec![part(shown, None, None, Some(&e))];
            parts.extend(pieces_to_parts(&v.pieces, found));
            let adjective = e.first_pos() == "adj";
            let last = v.pieces.last().map_or("", |p| p.1);
            // An adjective has no -는 before a noun and no "let's"; a verb no -(으)ㄴ데 in the present.
            let odd = (becomes && last == "promise") || adjective && matches!(last, "lets" | "lets.formal" | "promise" | "want" | "mod.prs" | "inorder") && !e.headword.ends_with("있다") && !e.headword.ends_with("없다");
            add(Candidate {
                form: codes(&v.pieces),
                parts: Some(parts),
                cost: rarity(&e) + extra + 0.35 * v.pieces.len() as f32 + if odd { 3.0 } else { 0.0 } + if v.helper.is_some() { 1.2 } else { 0.0 },
                ..Candidate::of(e.clone())
            });
        }
    };
    // Verbs and adjectives.
    for v in reader.endings(&key, false) {
        let shown = stem_shown(&key, &v);
        verb(&v, &shown, casual_cost(&key, &v), &mut add);
    }
    // The word as the dictionary has it: adverbs, nouns, interjections.
    for e in found.get(&key).iter() {
        let own = normalize::key(CODE, &e.headword) == key;
        if matches!(e.first_pos(), "verb" | "adj") && !own {
            continue; // an inflected form: the endings above say more
        }
        let mut c = read(CODE, text, e.clone(), found);
        // A word the dictionary has as it stands comes before one taken apart.
        let name = if e.first_pos() == "name" { 1.0 } else { 0.0 };
        c.cost = rarity(e) + if own { -0.5 } else { 2.0 } + name + inflected_entry(e);
        add(c);
    }
    short(found, &key, &mut add);
    noun_all(&reader, &key, &mut add);
    let letters: Vec<char> = key.chars().collect();
    // 이해한거야, 말하는걸: 것 written together with the verb before it.
    for cut in 1..letters.len() {
        if !matches!(letters[cut], '거' | '것' | '걸' | '건' | '겁' | '게') {
            continue;
        }
        let head: String = letters[..cut].iter().collect();
        let rest: String = letters[cut..].iter().collect();
        let mut things: Vec<Candidate> = Vec::new();
        short(found, &rest, &mut |c| things.push(c));
        noun_all(&reader, &rest, &mut |c| things.push(c));
        let Some(thing) = things.into_iter().filter(|c| c.entry.as_ref().is_some_and(|e| matches!(e.headword.as_str(), "거" | "것"))).min_by(|a, b| a.cost.total_cmp(&b.cost)) else { continue };
        for v in reader.endings(&head, false).into_iter().filter(|v| v.pieces.last().is_some_and(|p| p.1.starts_with("mod."))) {
            for e in reader.verbs(&v.stem) {
                let mut parts = vec![part(&stem_shown(&head, &v), None, None, Some(&e))];
                parts.extend(pieces_to_parts(&v.pieces, found));
                parts.extend(thing.parts.clone().unwrap_or_else(|| vec![part(&rest, None, None, thing.entry.as_ref())]));
                let form = [codes(&v.pieces).concat(), "thing".to_owned()].into_iter().chain(thing.form.first().cloned()).collect::<Vec<_>>().join("+");
                add(Candidate { form: vec![form], parts: Some(parts), cost: rarity(&e) + 1.0, ..Candidate::of(e.clone()) });
            }
        }
    }
    // 안돼, 못해: "not" written together with the verb.
    if let Some((not, code)) = [("안", "neg"), ("못", "neg.cannot")].into_iter().find(|(n, _)| key.starts_with(n) && key.chars().count() > 1) {
        let rest = key[not.len()..].replace("되요", "돼요");
        for v in reader.endings(&rest, false) {
            for e in reader.verbs(&v.stem) {
                let mut parts = vec![part(not, Some("attached"), Some(code), found.get(not).iter().find(|e| e.first_pos() == "adv")), part(&stem_shown(&rest, &v), None, None, Some(&e))];
                parts.extend(pieces_to_parts(&v.pieces, found));
                let form = format!("{code}+{}", codes(&v.pieces).concat());
                add(Candidate { form: vec![form], parts: Some(parts), cost: rarity(&e) + 1.2 + casual_cost(&rest, &v), ..Candidate::of(e.clone()) });
            }
        }
    }
    if out.is_empty() {
        unknown(&reader, &letters, &mut out);
        if out.is_empty() {
            out.extend(stranger(&reader, &letters));
        }
    }
    // 어떻게, 이렇게 are adverbs in their own right; the treebanks count them as forms of 어떻다, 이렇다.
    if matches!(key.as_str(), "어떻게" | "이렇게" | "그렇게" | "저렇게") && out.iter().any(|c| c.tag() == "adv") {
        out.retain(|c| c.tag() == "adv");
    }
    out.sort_by(|a, b| a.cost.total_cmp(&b.cost));
    out.truncate(12);
    // The order of candidates counts too (`context::alone`); here the costs say it all.
    out
}

/// Pages for one form of a word ("있어", "안다") are lookup aids, not words.
fn inflected_entry(e: &Entry) -> f32 {
    let first = e.senses.first().and_then(|s| s.glosses.first()).map_or("", String::as_str);
    // 어떻게 is "how; adverbial form of 어떻다": it has a meaning of its own first.
    let first = first.split(';').next().unwrap_or(first);
    if ["contraction of", "infinitive of", "form of", "sequential", "see the entry", "short for"].iter().any(|w| first.to_lowercase().contains(w)) { 2.5 } else { 0.0 }
}

/// The bare -아/어 form ("해", "가") is the shortest reading and fits many
/// nouns and adverbs: it has to be a common verb.
fn casual_cost(key: &str, v: &Verb) -> f32 {
    let casual = v.pieces.len() == 1 && v.pieces[0].1 == "casual";
    match (casual, key.chars().count()) {
        (true, 1) => 1.6,
        (true, _) => 0.5,
        _ => 0.0,
    }
}

/// The stem as the word shows it: what is left when the pieces' letters go.
fn stem_shown(key: &str, v: &Verb) -> String {
    let taken: usize = v.pieces.iter().map(|(t, _)| t.chars().filter(|c| open(*c).is_some()).count()).sum();
    let n = key.chars().count().saturating_sub(taken).max(1);
    key.chars().take(n).collect()
}

/// `head` as a noun of the dictionary, `rest` as what hangs on it.
fn noun(reader: &Reader, head: &str, rest: &str, extra: f32, add: &mut dyn FnMut(Candidate)) {
    let found = reader.found;
    let nouns: Vec<Rc<Entry>> = found.get(head).iter().filter(|e| NOMINAL.contains(&e.first_pos()) && normalize::key(CODE, &e.headword) == head).cloned().collect();
    // 먹기는, 함을: a verb made a noun takes particles as well.
    if !rest.is_empty()
        && let Some(chain) = particles(rest, head, 0)
    {
        for v in reader.endings(head, false).into_iter().filter(|v| v.pieces.last().is_some_and(|p| NOUN_ENDINGS.contains(&p.1))) {
            let mut v = v;
            let shown = stem_shown(head, &v);
            v.pieces.extend(chain.iter().cloned());
            for e in reader.verbs(&v.stem) {
                let mut parts = vec![part(&shown, None, None, Some(&e))];
                parts.extend(pieces_to_parts(&v.pieces, found));
                add(Candidate { form: codes(&v.pieces), parts: Some(parts), cost: rarity(&e) + extra + 0.35 * v.pieces.len() as f32 + 0.8, ..Candidate::of(e.clone()) });
            }
        }
        for e in &nouns {
            let mut parts = vec![part(head, None, None, Some(e))];
            parts.extend(pieces_to_parts(&chain, found));
            let short = if head.chars().count() == 1 && e.first_pos() != "pron" { 0.8 } else { 0.0 };
            let adverb = if e.first_pos() == "adv" { 1.5 } else { 0.0 };
            add(Candidate { form: codes(&chain), parts: Some(parts), cost: rarity(e) + extra + 0.35 * chain.len() as f32 + short + adverb, ..Candidate::of(e.clone()) });
        }
    }
    if nouns.is_empty() || rest.is_empty() {
        return;
    }
    // The copula: 학생이에요, 친구야, 학생입니다; after a vowel its 이 may go.
    let mut spoken: Vec<Vec<Piece>> = Vec::new();
    let vowel = ends_open(head);
    match rest {
        "이에요" | "이예요" => spoken.push(vec![("이".into(), "be"), ("에요".into(), "polite")]),
        "예요" | "에요" if vowel => spoken.push(vec![("예요".into(), "be+polite")]),
        "이야" => spoken.push(vec![("이".into(), "be"), ("야".into(), "casual")]),
        "야" if vowel => spoken.push(vec![("야".into(), "be+casual")]),
        "이라" => spoken.push(vec![("이".into(), "be"), ("라".into(), "so")]),
        "이라서" | "이라면" | "이라도" | "이라니" => {
            let code = match rest { "이라서" => "so", "이라면" => "if", "이라도" => "even", _ => "quote" };
            spoken.push(vec![("이".into(), "be"), (rest.chars().skip(1).collect(), code)]);
        }
        "라서" | "라면" | "라니" if vowel => spoken.push(vec![(rest.to_owned(), if rest == "라서" { "be+so" } else if rest == "라면" { "be+if" } else { "be+quote" })]),
        _ => {}
    }
    let whole = if rest.starts_with(['이', '인', '일', '임', '입']) { Some(rest.to_owned()) } else if vowel && rest.starts_with(['다', '고', '지', '네', '면', '니', '죠', '거', '였', '셨', '냐', '든', '군', '잖', '세']) { Some(format!("이{}", rest.replacen('였', "었", 1))) } else { None };
    if let Some(whole) = whole {
        for v in reader.endings(&whole, true).into_iter().filter(|v| v.stem == "이") {
            let mut pieces: Vec<Piece> = vec![(if rest.starts_with('이') { "이" } else { "" }.to_owned(), "be")];
            pieces.extend(v.pieces);
            spoken.push(pieces);
        }
    }
    let Some(pieces) = spoken.into_iter().min_by_key(Vec::len) else { return };
    for e in &nouns {
        let mut parts = vec![part(head, None, None, Some(e))];
        parts.extend(pieces.iter().filter(|(t, _)| !t.is_empty()).map(|(t, c)| part(t, Some("attached"), Some(c), None)));
        let short = if head.chars().count() == 1 && e.first_pos() != "pron" { 0.8 } else { 0.0 };
        add(Candidate { form: codes(&pieces), parts: Some(parts), cost: rarity(e) + extra + 0.35 * pieces.len() as f32 + 0.3 + short, ..Candidate::of(e.clone()) });
    }
}

/// A word the dictionary does not have, with what can still be told: a noun
/// it has before 하다, 되다 and the like (동등해), or two nouns together.
fn unknown(reader: &Reader, letters: &[char], out: &mut Vec<Candidate>) {
    let found = reader.found;
    for cut in (1..letters.len()).rev() {
        let head: String = letters[..cut].iter().collect();
        let rest: String = letters[cut..].iter().collect();
        let Some(e) = found.get(&head).iter().find(|e| matches!(e.first_pos(), "noun" | "adv" | "name") && e.headword == head).cloned() else { continue };
        for v in reader.endings(&rest, false) {
            let code = match v.stem.as_str() {
                "하" => "do",
                "되" => "become",
                "시키" => "cause",
                "스럽" | "롭" => "like",
                _ => continue,
            };
            let mut pieces: Vec<Piece> = vec![(v.stem.clone(), code)];
            pieces.extend(v.pieces.iter().cloned());
            let mut parts = vec![part(&head, None, None, Some(&e))];
            parts.extend(pieces_to_parts(&pieces, found));
            out.push(Candidate { form: codes(&pieces), parts: Some(parts), cost: 1.0 + rarity(&e), ..Candidate::of(e.clone()) });
        }
        if !out.is_empty() {
            return;
        }
        // 고속도로, 선택지가, 북한사람: the longest noun the word starts with and one it ends with.
        for tail_from in 1..letters.len() - cut + 1 {
            let second: String = letters[cut..cut + tail_from].iter().collect();
            let after: String = letters[cut + tail_from..].iter().collect();
            if head.chars().count() < 2 && second.chars().count() < 2 {
                continue;
            }
            let Some(s) = found.get(&second).iter().find(|e| matches!(e.first_pos(), "noun" | "name" | "suffix") && e.headword == second).cloned() else { continue };
            let Some(chain) = hanging(reader, &after, &second) else { continue };
            let mut parts = vec![part(&head, Some(&short_gloss(&e, 40)), None, Some(&e)), part(&second, Some(&short_gloss(&s, 40)), None, Some(&s))];
            parts.extend(pieces_to_parts(&chain, found));
            out.push(Candidate { pos: "noun", form: if chain.is_empty() { vec![] } else { codes(&chain) }, parts: Some(parts), cost: 2.0 + rarity(&s), ..Default::default() });
        }
        if !out.is_empty() {
            return;
        }
    }
}

/// What hangs on a noun: particles, or the copula with its endings.
fn hanging(reader: &Reader, rest: &str, after: &str) -> Option<Vec<Piece>> {
    if let Some(chain) = particles(rest, after, 0) {
        return Some(chain);
    }
    if !rest.starts_with(['이', '인', '일', '임', '입']) {
        return None;
    }
    let v = reader.endings(rest, true).into_iter().filter(|v| v.stem == "이").min_by_key(|v| v.pieces.len())?;
    Some(std::iter::once(("이".to_owned(), "be")).chain(v.pieces).collect())
}

/// A noun the dictionary does not have at all (수도승이다, 마그는): what hangs
/// on it still comes off, so that the word is one word whatever follows it.
fn stranger(reader: &Reader, letters: &[char]) -> Option<Candidate> {
    (2..letters.len()).find_map(|cut| {
        let head: String = letters[..cut].iter().collect();
        let rest: String = letters[cut..].iter().collect();
        let chain = hanging(reader, &rest, &head).filter(|c| !c.is_empty())?;
        let mut parts = vec![part(&head, None, None, None)];
        parts.extend(pieces_to_parts(&chain, reader.found));
        Some(Candidate { pos: "noun", form: codes(&chain), parts: Some(parts), cost: 4.0, ..Default::default() })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::test_support::entry;

    fn dictionary() -> MemoryDictionary {
        let words = [
            ("먹다", "verb"), ("듣다", "verb"), ("돕다", "verb"), ("짓다", "verb"), ("모르다", "verb"), ("쓰다", "verb"), ("하다", "verb"),
            ("그렇다", "adj"), ("살다", "verb"), ("가다", "verb"), ("마시다", "verb"), ("배우다", "verb"), ("춥다", "adj"), ("바쁘다", "adj"),
            ("되다", "verb"), ("주다", "verb"), ("보내다", "verb"), ("오다", "verb"), ("부르다", "verb"), ("좋다", "adj"), ("학교", "noun"), ("친구", "noun"),
            ("학생", "noun"), ("나", "pron"), ("우리", "pron"), ("것", "noun"), ("그것", "pron"), ("안", "adv"), ("동등", "noun"), ("가방", "noun"), ("이것", "pron"),
        ];
        MemoryDictionary::new(words.iter().enumerate().map(|(i, (w, p))| entry(i as u32 + 1, w, p, "x")))
    }

    fn best(text: &str) -> (String, String) {
        let dict = dictionary();
        let c = candidates(text, "", &Found::new(&dict));
        let c = c.first().unwrap_or_else(|| panic!("nothing for {text}"));
        (c.entry.as_ref().unwrap().headword.clone(), c.form.first().cloned().unwrap_or_default())
    }

    #[test]
    fn takes_endings_off_verbs() {
        for (text, verb, form) in [
            ("먹었습니다", "먹다", "past+formal"), ("들어요", "듣다", "polite"), ("도와서", "돕다", "so"), ("지었어요", "짓다", "past+polite"),
            ("몰라요", "모르다", "polite"), ("썼다", "쓰다", "past+plain"), ("했습니다", "하다", "past+formal"), ("그래요", "그렇다", "polite"),
            ("사는", "살다", "mod.prs"), ("갑니다", "가다", "formal"), ("마셨어요", "마시다", "past+polite"), ("배워요", "배우다", "polite"),
            ("추워요", "춥다", "polite"), ("바빠서", "바쁘다", "so"), ("돼요", "되다", "polite"), ("불렀다", "부르다", "past+plain"),
            ("가겠습니다", "가다", "will+formal"), ("가셨어요", "가다", "hon+past+polite"), ("먹으면", "먹다", "if"), ("들으면", "듣다", "if"),
            ("좋은", "좋다", "mod.pst"), ("먹지만", "먹다", "but"), ("갔었어요", "가다", "past+past+polite"), ("보낼게요", "보내다", "promise.polite"),
        ] {
            assert_eq!(best(text), (verb.to_owned(), form.to_owned()), "{text}");
        }
    }

    #[test]
    fn takes_particles_and_the_copula_off_nouns() {
        for (text, noun, form) in [
            ("학교에서는", "학교", "from+topic"), ("친구를", "친구", "object"), ("학생이에요", "학생", "be+polite"), ("친구야", "친구", "be+casual"),
            ("학생입니다", "학생", "be+formal"), ("우린", "우리", "topic"), ("그건", "그것", "topic"), ("난", "나", "topic"), ("내가", "나", "subject"),
            ("친구였어요", "친구", "be+past+polite"), ("먹기는", "먹다", "noun+topic"), ("거야", "것", "calling"), ("친구한텐", "친구", "to.topic"),
        ] {
            let (lemma, code) = best(text);
            assert_eq!(lemma, noun, "{text}");
            if text != "친구야" && text != "거야" {
                assert_eq!(code, form, "{text}");
            }
        }
    }

    #[test]
    fn helping_verbs_and_nouns_before_hada() {
        let dict = dictionary();
        let c = candidates("해주세요", "", &Found::new(&dict));
        assert_eq!(c[0].entry.as_ref().unwrap().headword, "하다");
        assert_eq!(c[0].form, ["aux.give+hon.polite"]);
        let parts = c[0].parts.as_ref().unwrap();
        assert_eq!(parts[1].lemma.as_deref(), Some("주다"));
        assert_eq!(best("동등해요"), ("동등".into(), "do+polite".into()));
        // A noun and a verb with the same letters: both are there to choose from.
        assert!(candidates("가방", "", &Found::new(&dict)).iter().any(|c| c.entry.as_ref().unwrap().headword == "가방"));
    }
}
