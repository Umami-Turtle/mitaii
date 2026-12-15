//! Mandarin tones as they are said in a line (LANG-53): the dictionary gives
//! each character its citation tone, and three rules change some of them in
//! speech.
//!
//! - **Third tone before a third tone** becomes second: 你好 nǐ hǎo is said
//!   ní hǎo, 展览馆 zhǎn lǎn guǎn zhán lán guǎn. Inside a word always; across
//!   words when the first word is a single syllable (很好, 我想), which is
//!   how the rule is usually taught. Longer runs across words have more than
//!   one natural reading and are left as the dictionary has them.
//! - **不 bù** is said bú before a fourth tone (不是 bú shì), and is neutral
//!   between two copies of a word (好不好).
//! - **一 yī** is said yí before a fourth tone (一个, 一下) and yì before the
//!   other tones (一起 yì qǐ); it keeps its own tone at the end of a phrase,
//!   when counting or in numbers (十一, 第一, 一九八四), and is neutral
//!   between two copies of a verb (看一看).
//!
//! Before a neutral tone, 不 and 一 follow the tone that syllable has on its
//! own (个 ge in 一个 is gè, so 一 is yí); `underlying` looks that up.
//!
//! Only what is shown changes: the token keeps the dictionary's reading in
//! `reading` and gets the tones as said in `tones`, and in `spoken` when
//! they differ. Phrases end at punctuation, spaces and anything whose reading
//! does not line up with its characters.

use super::Token;
use super::zh::pinyin_marks;
use unicode_script::{Script, UnicodeScript};

/// Splits one pinyin syllable, numbered ("hao3") or with tone marks ("hǎo"),
/// into its letters without the tone and its tone (5 for neutral).
pub fn syllable_tone(syllable: &str) -> Option<(String, u8)> {
    let mut letters = String::new();
    let mut tone = None;
    let mut chars = syllable.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(d) = c.to_digit(10) {
            // A digit only ends a numbered syllable.
            if chars.peek().is_some() || !(1..=5).contains(&d) || letters.is_empty() {
                return None;
            }
            tone = Some(d as u8);
            continue;
        }
        if let Some((base, t)) = unmark(c) {
            letters.push(base);
            tone = tone.or(Some(t));
            continue;
        }
        if c.is_ascii_alphabetic() || matches!(c, 'ü' | 'Ü' | ':') {
            letters.push(c);
        } else {
            return None;
        }
    }
    if letters.is_empty() {
        return None;
    }
    let letters = letters.replace("u:", "ü").replace("U:", "Ü");
    Some((letters, tone.unwrap_or(5)))
}

/// A vowel with a tone mark as the plain vowel and its tone.
fn unmark(c: char) -> Option<(char, u8)> {
    const ROWS: [(char, [char; 4]); 12] = [
        ('a', ['ā', 'á', 'ǎ', 'à']),
        ('e', ['ē', 'é', 'ě', 'è']),
        ('i', ['ī', 'í', 'ǐ', 'ì']),
        ('o', ['ō', 'ó', 'ǒ', 'ò']),
        ('u', ['ū', 'ú', 'ǔ', 'ù']),
        ('ü', ['ǖ', 'ǘ', 'ǚ', 'ǜ']),
        ('A', ['Ā', 'Á', 'Ǎ', 'À']),
        ('E', ['Ē', 'É', 'Ě', 'È']),
        ('I', ['Ī', 'Í', 'Ǐ', 'Ì']),
        ('O', ['Ō', 'Ó', 'Ǒ', 'Ò']),
        ('U', ['Ū', 'Ú', 'Ǔ', 'Ù']),
        ('Ü', ['Ǖ', 'Ǘ', 'Ǚ', 'Ǜ']),
    ];
    ROWS.iter().find_map(|(base, marked)| {
        marked
            .iter()
            .position(|m| *m == c)
            .map(|i| (*base, i as u8 + 1))
    })
}

/// The syllables of a reading, each with its tone; None when any part is not
/// a pinyin syllable.
pub fn reading_tones(reading: &str) -> Option<Vec<(String, u8)>> {
    reading.split_whitespace().map(syllable_tone).collect()
}

/// The citation tone each character of `token` has, with its syllable's
/// letters, when the reading lines up with the characters (one syllable per
/// Chinese character, nothing else in the word).
fn token_syllables(token: &Token) -> Option<Vec<(char, String, u8)>> {
    if !token.is_word {
        return None;
    }
    let chars: Vec<char> = token.text.chars().collect();
    if chars.is_empty() || !chars.iter().all(|c| c.script() == Script::Han) {
        return None;
    }
    let syllables = reading_tones(token.reading.as_deref()?)?;
    (syllables.len() == chars.len()).then(|| {
        chars
            .into_iter()
            .zip(syllables)
            .map(|(c, (letters, tone))| (c, letters, tone))
            .collect()
    })
}

/// Characters before 一 that make it part of a number or an ordinal.
const NUMBER_BEFORE: &str = "第〇零一二三四五六七八九十百千万萬亿億两兩";
/// Characters after 一 that make it a digit being read out (一九八四, 一一〇).
const DIGIT_AFTER: &str = "〇零一二三四五六七八九";

struct Syllable {
    token: usize,
    ch: char,
    letters: String,
    tone: u8,
}

/// The tones of one phrase as said. `token_len` gives how many syllables the
/// word of each syllable has.
fn phrase_tones(
    phrase: &[Syllable],
    token_len: &dyn Fn(usize) -> usize,
    underlying: &dyn Fn(char) -> Option<u8>,
) -> Vec<u8> {
    let cit: Vec<u8> = phrase.iter().map(|s| s.tone).collect();
    let mut out = cit.clone();
    let n = phrase.len();
    // The next syllable's own tone, looked up when it is neutral here.
    let next_tone = |j: usize| {
        if cit[j] == 5 {
            underlying(phrase[j].ch).unwrap_or(5)
        } else {
            cit[j]
        }
    };
    for i in 0..n {
        let ch = phrase[i].ch;
        let prev = i.checked_sub(1).map(|p| phrase[p].ch);
        let next = phrase.get(i + 1).map(|s| s.ch);
        let reduplicated = prev.is_some() && prev == next;
        if ch == '一' && cit[i] == 1 {
            let counting = prev.is_some_and(|p| NUMBER_BEFORE.contains(p))
                || next.is_some_and(|c| DIGIT_AFTER.contains(c));
            if next.is_none() || counting {
                continue;
            }
            out[i] = if reduplicated {
                5
            } else {
                match next_tone(i + 1) {
                    4 => 2,
                    1..=3 => 4,
                    _ => 1,
                }
            };
        } else if ch == '不' && cit[i] == 4 && next.is_some() {
            if reduplicated {
                out[i] = 5;
            } else if next_tone(i + 1) == 4 {
                out[i] = 2;
            }
        }
    }
    for i in 0..n.saturating_sub(1) {
        if cit[i] != 3 || cit[i + 1] != 3 || out[i] != 3 {
            continue;
        }
        let same_word = phrase[i].token == phrase[i + 1].token;
        if same_word || token_len(phrase[i].token) == 1 {
            out[i] = 2;
        }
    }
    out
}

/// Sets `tones` (and `spoken`, where a rule changed something) on the
/// Chinese words of an analysed line. `underlying` gives a character's own
/// tone, for syllables the dictionary writes as neutral.
pub fn apply(tokens: &mut [Token], underlying: &dyn Fn(char) -> Option<u8>) {
    let mut lens = vec![0usize; tokens.len()];
    let mut phrases: Vec<Vec<Syllable>> = vec![Vec::new()];
    for (index, token) in tokens.iter_mut().enumerate() {
        token.tones = None;
        token.spoken = None;
        match token_syllables(token) {
            Some(syllables) => {
                lens[index] = syllables.len();
                let phrase = phrases.last_mut().expect("there is always a phrase");
                phrase.extend(syllables.into_iter().map(|(ch, letters, tone)| Syllable {
                    token: index,
                    ch,
                    letters,
                    tone,
                }));
            }
            None => phrases.push(Vec::new()),
        }
    }
    for phrase in phrases.iter().filter(|p| !p.is_empty()) {
        let said = phrase_tones(phrase, &|t| lens[t], underlying);
        let mut start = 0;
        while start < phrase.len() {
            let token = phrase[start].token;
            let end = (start..phrase.len())
                .find(|&k| phrase[k].token != token)
                .unwrap_or(phrase.len());
            let tones = said[start..end].to_vec();
            if tones
                .iter()
                .zip(&phrase[start..end])
                .any(|(t, s)| *t != s.tone)
            {
                let numbered: Vec<String> = phrase[start..end]
                    .iter()
                    .zip(&tones)
                    .map(|(s, t)| format!("{}{t}", s.letters))
                    .collect();
                tokens[token].spoken = Some(pinyin_marks(&numbered.join(" ")));
            }
            tokens[token].tones = Some(tones);
            start = end;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(text: &str, reading: &str) -> Token {
        Token {
            reading: Some(pinyin_marks(reading)),
            ..Token::new(text, 0, true)
        }
    }

    fn gap(text: &str) -> Token {
        Token::new(text, 0, false)
    }

    /// 个 is gè on its own; nothing else is looked up in these tests.
    fn own_tone(c: char) -> Option<u8> {
        match c {
            '个' => Some(4),
            '么' => Some(5),
            _ => None,
        }
    }

    fn said(mut tokens: Vec<Token>) -> Vec<(Option<Vec<u8>>, Option<String>)> {
        apply(&mut tokens, &own_tone);
        tokens.into_iter().map(|t| (t.tones, t.spoken)).collect()
    }

    fn one(text: &str, reading: &str) -> (Vec<u8>, Option<String>) {
        let (tones, spoken) = said(vec![word(text, reading)]).remove(0);
        (tones.unwrap(), spoken)
    }

    #[test]
    fn reads_numbered_and_marked_syllables() {
        assert_eq!(syllable_tone("hao3"), Some(("hao".into(), 3)));
        assert_eq!(syllable_tone("hǎo"), Some(("hao".into(), 3)));
        assert_eq!(syllable_tone("lu:4"), Some(("lü".into(), 4)));
        assert_eq!(syllable_tone("lǜ"), Some(("lü".into(), 4)));
        assert_eq!(syllable_tone("de"), Some(("de".into(), 5)));
        assert_eq!(syllable_tone("Běi"), Some(("Bei".into(), 3)));
        assert_eq!(syllable_tone("3"), None);
        assert_eq!(syllable_tone(","), None);
        assert_eq!(syllable_tone("ha3o"), None);
    }

    #[test]
    fn third_tone_before_third_tone_becomes_second() {
        assert_eq!(one("你好", "ni3 hao3"), (vec![2, 3], Some("ní hǎo".into())));
        assert_eq!(
            one("展览馆", "zhan3 lan3 guan3"),
            (vec![2, 2, 3], Some("zhán lán guǎn".into()))
        );
        // A neutral tone after a third tone changes nothing.
        assert_eq!(one("姐姐", "jie3 jie5"), (vec![3, 5], None));
    }

    #[test]
    fn bu_before_a_fourth_tone_is_said_bu2() {
        assert_eq!(one("不是", "bu4 shi4"), (vec![2, 4], Some("bú shì".into())));
        assert_eq!(one("不好", "bu4 hao3"), (vec![4, 3], None));
        // Its own word, before the next word's fourth tone.
        let tokens = said(vec![word("不", "bu4"), word("对", "dui4")]);
        assert_eq!(tokens[0], (Some(vec![2]), Some("bú".into())));
        assert_eq!(tokens[1], (Some(vec![4]), None));
        // Between two copies of a word it is neutral.
        let tokens = said(vec![
            word("好", "hao3"),
            word("不", "bu4"),
            word("好", "hao3"),
        ]);
        assert_eq!(tokens[1], (Some(vec![5]), Some("bu".into())));
    }

    #[test]
    fn yi_changes_with_the_next_tone() {
        // CC-CEDICT writes 一个 "yi1 ge5": 个 is gè on its own.
        assert_eq!(one("一个", "yi1 ge5"), (vec![2, 5], Some("yí ge".into())));
        assert_eq!(one("一起", "yi1 qi3"), (vec![4, 3], Some("yì qǐ".into())));
        assert_eq!(one("一下", "yi1 xia4"), (vec![2, 4], Some("yí xià".into())));
        assert_eq!(
            one("一天", "yi1 tian1"),
            (vec![4, 1], Some("yì tiān".into()))
        );
    }

    #[test]
    fn yi_keeps_its_tone_in_numbers_and_at_the_end() {
        assert_eq!(one("第一", "di4 yi1"), (vec![4, 1], None));
        assert_eq!(one("十一", "shi2 yi1"), (vec![2, 1], None));
        assert_eq!(
            one("一九八四", "yi1 jiu3 ba1 si4"),
            (vec![1, 3, 1, 4], None)
        );
        assert_eq!(said(vec![word("一", "yi1")])[0], (Some(vec![1]), None));
        let tokens = said(vec![
            word("看", "kan4"),
            word("一", "yi1"),
            word("看", "kan4"),
        ]);
        assert_eq!(tokens[1], (Some(vec![5]), Some("yi".into())));
    }

    #[test]
    fn single_syllable_words_change_before_the_next_word() {
        let tokens = said(vec![
            word("我", "wo3"),
            word("很", "hen3"),
            word("好", "hao3"),
        ]);
        assert_eq!(tokens[0], (Some(vec![2]), Some("wó".into())));
        assert_eq!(tokens[1], (Some(vec![2]), Some("hén".into())));
        assert_eq!(tokens[2], (Some(vec![3]), None));
        // A longer word before a third tone is left as the dictionary has it.
        let tokens = said(vec![word("老虎", "lao3 hu3"), word("好", "hao3")]);
        assert_eq!(tokens[0], (Some(vec![2, 3]), Some("láo hǔ".into())));
        assert_eq!(tokens[1], (Some(vec![3]), None));
    }

    #[test]
    fn punctuation_ends_a_phrase() {
        let tokens = said(vec![word("你", "ni3"), gap("，"), word("好", "hao3")]);
        assert_eq!(tokens[0], (Some(vec![3]), None));
        assert_eq!(tokens[1], (None, None));
        assert_eq!(tokens[2], (Some(vec![3]), None));
    }

    #[test]
    fn words_whose_reading_does_not_line_up_get_no_tones() {
        let tokens = said(vec![word("P波", "P bo1"), word("好", "hao3")]);
        assert_eq!(tokens[0], (None, None));
        let tokens = said(vec![word("你好", "ni3")]);
        assert_eq!(tokens[0], (None, None));
    }

    #[test]
    fn running_twice_gives_the_same_answer() {
        let mut tokens = vec![word("你好", "ni3 hao3")];
        apply(&mut tokens, &own_tone);
        let first = tokens.clone();
        apply(&mut tokens, &own_tone);
        assert_eq!(tokens, first);
    }
}
