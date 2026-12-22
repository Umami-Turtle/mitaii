//! W75 (LANG-71): Korean forms that belong to several words, chosen by the
//! words around them: 음악을 들어 is 듣다 (to hear), 손을 들어 is 들다 (to
//! raise); 두 개 counts, 개 두 마리 is dogs.
//!
//! The words that decide were picked by hand after looking at the training
//! sentences of the Universal Dependencies treebanks Korean-GSD and Kaist;
//! the shares in docs/architecture.md are from their test sentences.

use super::context::{Candidate, Gap};

/// Two verbs with forms in common, and the nouns either goes with. Nothing near: the order the entries had.
struct Pair {
    one: &'static str,
    with_one: &'static [&'static str],
    other: &'static str,
    with_other: &'static [&'static str],
}

const PAIRS: &[Pair] = &[
    Pair {
        one: "듣다",
        with_one: &[
            "음악", "노래", "소리", "말", "말씀", "이야기", "얘기", "소식", "소문", "수업", "강의", "강연", "연설", "라디오", "뉴스", "목소리", "설명", "대답", "답", "충고", "조언", "의견", "질문", "비밀", "귀", "곡",
            "음성", "녹음", "방송", "팟캐스트", "앨범", "잔소리", "칭찬", "욕", "거짓말", "농담", "연주", "피아노", "이름", "보고", "증언", "강좌", "과목", "빗소리", "천둥소리", "발소리", "가만히", "잘", "못", "똑똑히", "이유", "사정", "영어",
        ],
        other: "들다",
        with_other: &[
            "손", "가방", "짐", "예", "마음", "맘", "잠", "나이", "돈", "철", "병", "감기", "정", "생각", "느낌", "기분", "우산", "칼", "총", "꽃", "컵", "잔", "고개", "머리", "펜", "힘", "햇빛", "물", "속", "안", "집", "실례",
            "편", "역성", "시중", "의심", "보험", "적금", "시간", "비용", "한눈", "단풍", "버릇", "길",
        ],
    },
    Pair {
        one: "걷다",
        with_one: &["길", "거리", "공원", "해변", "산길", "복도", "발", "다리", "걸음", "천천히", "빨리", "오래", "혼자", "같이", "함께", "나란히", "꾸준히", "계속", "매일", "숲", "눈길", "까지", "맨발", "강변"],
        other: "걸다",
        with_other: &["전화", "말", "시동", "목숨", "내기", "그림", "옷", "벽", "문", "희망", "기대", "승부", "목걸이", "마법", "최면", "시비", "싸움", "소송", "조건", "제동", "브레이크", "간판", "깃발", "돈", "코트", "외투", "모자", "목", "램프"],
    },
    Pair {
        one: "물다",
        with_one: &["개", "모기", "뱀", "벌레", "고양이", "담배", "벌", "상어", "쥐", "악어", "늑대", "미끼", "젖", "벌금", "세금", "입", "이빨", "강아지", "거미", "진드기", "꼬리"],
        other: "묻다",
        with_other: &["길", "이름", "질문", "이유", "책임", "의견", "의미", "까닭", "안부", "경찰", "선생님", "나이", "주소", "방향", "값", "결과", "다시", "왜", "누구", "무엇", "뭐"],
    },
];

fn head(c: &Candidate) -> &str {
    c.entry.as_ref().map_or("", |e| e.headword.as_str())
}

/// Whether the word counts: 두, 몇, 여러, 3, 수백.
fn counts(key: &str, c: Option<&Candidate>) -> bool {
    key.ends_with(|c: char| c.is_ascii_digit())
        || c.is_some_and(|c| c.tag() == "num")
        || matches!(key, "몇" | "여러" | "한" | "두" | "세" | "네" | "석" | "넉" | "서너" | "두세" | "한두" | "대여섯" | "스무" | "수십" | "수백" | "수천" | "수만" | "몇십" | "몇백" | "반")
        || ["백", "천", "만", "억", "십", "열", "섯", "곱", "덟", "홉"].iter().any(|n| key.ends_with(n)) && c.is_none_or(|c| matches!(c.tag(), "num" | "det" | "noun"))
}

/// Puts the candidate first that the words around it speak for.
pub(crate) fn settle(words: &mut [(String, Vec<Candidate>, Gap)]) {
    for i in 0..words.len() {
        let Some(best) = words[i].1.first() else { continue };
        let near = |back: usize| {
            // Up to two words before, within the sentence.
            (back <= i && (0..back).all(|b| words[i - b].2 != Gap::Sentence)).then(|| &words[i - back])
        };
        let word = head(best).to_owned();
        let mut want: Option<&str> = None;
        let mut want_tag = "";
        if let Some(pair) = PAIRS.iter().find(|p| p.one == word || p.other == word) {
            for back in 1..=2 {
                let Some((key, candidates, _)) = near(back) else { break };
                let noun = candidates.first().map_or("", |c| head(c));
                let has = |list: &[&str]| list.contains(&noun) || list.contains(&key.as_str());
                // "He said that…", "from him": something heard.
                let said = back == 1 && pair.one == "듣다" && (candidates.first().is_some_and(|c| c.form.iter().any(|f| f.ends_with("quote"))) || key.ends_with("에게서") || key.ends_with("한테서"));
                want = match (said || has(pair.with_one), has(pair.with_other)) {
                    (true, false) => Some(pair.one),
                    (false, true) => Some(pair.other),
                    _ => None,
                };
                if want.is_some() {
                    break;
                }
            }
            // 걸어 가다, 물어 보다: the verb after it tells as much.
            if want.is_none() {
                let next = words.get(i + 1).filter(|w| w.2 == Gap::None).and_then(|w| w.1.first()).map_or("", |c| head(c));
                want = match (pair.one, next) {
                    ("걷다", "가다" | "오다" | "다니다" | "나가다") => Some("걷다"),
                    ("물다", "보다") => Some("묻다"),
                    _ => None,
                };
            }
        } else if best.tag() == "counter" || best.tag() == "noun" {
            // A counter stands behind a number; without one the word is the noun written like it.
            let counted = near(1).is_some_and(|(key, c, _)| counts(key, c.first()));
            want_tag = match (best.tag(), counted) {
                ("counter", false) => "noun",
                ("noun", true) => "counter",
                _ => "",
            };
        }
        let list = &mut words[i].1;
        let at = match want {
            Some(want) if want != word => list.iter().position(|c| head(c) == want && c.tag() == "verb"),
            // The same letters read as the other kind of word: 개 and 개, not 분 and 부.
            None if !want_tag.is_empty() && WRITTEN_ALIKE.contains(&word.as_str()) => list.iter().position(|c| c.tag() == want_tag && head(c) == word),
            _ => None,
        };
        if let Some(at) = at {
            list[..=at].rotate_right(1);
        }
    }
}

/// Counters that are also everyday nouns with another meaning.
const WRITTEN_ALIKE: &[&str] = &["개", "살", "장", "대", "배", "말", "병", "잔", "채", "손", "자", "통", "판", "벌"];

#[cfg(test)]
mod tests {
    use crate::dict::MemoryDictionary;
    use crate::lang::generic::analyze_in;
    use crate::test_support::entry;

    #[test]
    fn the_line_decides_between_words_written_alike() {
        let mut list = vec![entry(1, "들다", "verb", "to raise"), entry(2, "듣다", "verb", "to hear"), entry(3, "걸다", "verb", "to hang"), entry(4, "걷다", "verb", "to walk"), entry(5, "개", "counter", "item"), entry(6, "개", "noun", "dog")];
        for (i, w) in ["음악", "손", "길", "전화", "사과"].iter().enumerate() {
            list.push(entry(10 + i as u32, w, "noun", "x"));
        }
        list.push(entry(20, "두", "num", "two"));
        for (i, e) in list.iter_mut().enumerate() {
            e.freq = Some(100 + i as u32);
        }
        let dict = MemoryDictionary::new(list);
        let read = |line: &str, at: usize| {
            let t = &analyze_in("ko", &[line], &dict)[0];
            let w = t.iter().filter(|t| t.is_word).nth(at).unwrap();
            (w.lemma.clone().unwrap_or(w.text.clone()), w.pos.clone().unwrap_or_default())
        };
        assert_eq!(read("음악을 들어.", 1).0, "듣다");
        assert_eq!(read("손을 들어.", 1).0, "들다");
        assert_eq!(read("길을 걸어.", 1).0, "걷다");
        assert_eq!(read("전화를 걸어.", 1).0, "걸다");
        assert_eq!(read("사과 두 개", 2).1, "counter");
        assert_eq!(read("개는 두", 0).1, "noun");
        // The sentence before does not count.
        assert_eq!(read("음악. 들어.", 1).0, "들다");
    }
}
