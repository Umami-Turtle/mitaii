//! Zhuyin (bopomofo), the phonetic script taught in Taiwan, from pinyin:
//! numbered as CC-CEDICT writes it ("zhong1 guo2") or with tone marks as the
//! tokens carry it ("zhōng guó") → "ㄓㄨㄥ ㄍㄨㄛˊ".
//!
//! `@mitaii/engine/view` has a copy in TypeScript for the overlay; the test
//! suite checks that the two agree.

use crate::text::is_space;

const INITIALS: &[(&str, &str)] = &[
    ("zh", "ㄓ"),
    ("ch", "ㄔ"),
    ("sh", "ㄕ"),
    ("b", "ㄅ"),
    ("p", "ㄆ"),
    ("m", "ㄇ"),
    ("f", "ㄈ"),
    ("d", "ㄉ"),
    ("t", "ㄊ"),
    ("n", "ㄋ"),
    ("l", "ㄌ"),
    ("g", "ㄍ"),
    ("k", "ㄎ"),
    ("h", "ㄏ"),
    ("j", "ㄐ"),
    ("q", "ㄑ"),
    ("x", "ㄒ"),
    ("r", "ㄖ"),
    ("z", "ㄗ"),
    ("c", "ㄘ"),
    ("s", "ㄙ"),
];

/// Finals after an initial, in pinyin spelling (ü written "v").
const FINALS: &[(&str, &str)] = &[
    ("a", "ㄚ"),
    ("o", "ㄛ"),
    ("e", "ㄜ"),
    ("ai", "ㄞ"),
    ("ei", "ㄟ"),
    ("ao", "ㄠ"),
    ("ou", "ㄡ"),
    ("an", "ㄢ"),
    ("en", "ㄣ"),
    ("ang", "ㄤ"),
    ("eng", "ㄥ"),
    ("ong", "ㄨㄥ"),
    ("er", "ㄦ"),
    ("i", "ㄧ"),
    ("ia", "ㄧㄚ"),
    ("io", "ㄧㄛ"),
    ("ie", "ㄧㄝ"),
    ("iao", "ㄧㄠ"),
    ("iu", "ㄧㄡ"),
    ("ian", "ㄧㄢ"),
    ("in", "ㄧㄣ"),
    ("iang", "ㄧㄤ"),
    ("ing", "ㄧㄥ"),
    ("iong", "ㄩㄥ"),
    ("u", "ㄨ"),
    ("ua", "ㄨㄚ"),
    ("uo", "ㄨㄛ"),
    ("uai", "ㄨㄞ"),
    ("ui", "ㄨㄟ"),
    ("uan", "ㄨㄢ"),
    ("un", "ㄨㄣ"),
    ("uang", "ㄨㄤ"),
    ("v", "ㄩ"),
    ("ve", "ㄩㄝ"),
    ("van", "ㄩㄢ"),
    ("vn", "ㄩㄣ"),
];

/// Syllables without an initial, spelled with y and w.
const STANDALONE: &[(&str, &str)] = &[
    ("a", "ㄚ"),
    ("o", "ㄛ"),
    ("e", "ㄜ"),
    ("ai", "ㄞ"),
    ("ei", "ㄟ"),
    ("ao", "ㄠ"),
    ("ou", "ㄡ"),
    ("an", "ㄢ"),
    ("en", "ㄣ"),
    ("ang", "ㄤ"),
    ("eng", "ㄥ"),
    ("er", "ㄦ"),
    ("yi", "ㄧ"),
    ("ya", "ㄧㄚ"),
    ("yo", "ㄧㄛ"),
    ("ye", "ㄧㄝ"),
    ("yai", "ㄧㄞ"),
    ("yao", "ㄧㄠ"),
    ("you", "ㄧㄡ"),
    ("yan", "ㄧㄢ"),
    ("yin", "ㄧㄣ"),
    ("yang", "ㄧㄤ"),
    ("ying", "ㄧㄥ"),
    ("yong", "ㄩㄥ"),
    ("yu", "ㄩ"),
    ("yue", "ㄩㄝ"),
    ("yuan", "ㄩㄢ"),
    ("yun", "ㄩㄣ"),
    ("wu", "ㄨ"),
    ("wa", "ㄨㄚ"),
    ("wo", "ㄨㄛ"),
    ("wai", "ㄨㄞ"),
    ("wei", "ㄨㄟ"),
    ("wan", "ㄨㄢ"),
    ("wen", "ㄨㄣ"),
    ("wang", "ㄨㄤ"),
    ("weng", "ㄨㄥ"),
];

fn table(t: &[(&str, &'static str)], key: &str) -> Option<&'static str> {
    t.iter().find(|(k, _)| *k == key).map(|(_, v)| *v)
}

/// The tone number of a numbered syllable, and its letters.
fn split_tone(syllable: &str) -> Option<(&str, u32)> {
    let tone = syllable.chars().next_back()?.to_digit(10)?;
    (1..=5)
        .contains(&tone)
        .then(|| (&syllable[..syllable.len() - 1], tone))
}

/// A vowel with a tone mark: the plain vowel and the tone.
fn unmark(c: char) -> Option<(char, u32)> {
    const MARKED: [(char, [char; 4]); 6] = [
        ('a', ['ā', 'á', 'ǎ', 'à']),
        ('e', ['ē', 'é', 'ě', 'è']),
        ('i', ['ī', 'í', 'ǐ', 'ì']),
        ('o', ['ō', 'ó', 'ǒ', 'ò']),
        ('u', ['ū', 'ú', 'ǔ', 'ù']),
        ('ü', ['ǖ', 'ǘ', 'ǚ', 'ǜ']),
    ];
    let lower = c.to_lowercase().next()?;
    MARKED.iter().find_map(|(plain, row)| {
        row.iter()
            .position(|m| *m == lower)
            .map(|i| (*plain, i as u32 + 1))
    })
}

/// The letters and tone of a syllable written either way. A syllable with no
/// number and no mark has the neutral tone.
fn letters_and_tone(syllable: &str) -> (String, u32) {
    if let Some((letters, tone)) = split_tone(syllable) {
        return (letters.to_owned(), tone);
    }
    let mut tone = 5;
    let letters = syllable
        .chars()
        .map(|c| match unmark(c) {
            Some((plain, t)) => {
                tone = t;
                plain
            }
            None => c,
        })
        .collect();
    (letters, tone)
}

fn syllable_zhuyin(syllable: &str) -> Option<String> {
    let (letters, tone) = letters_and_tone(syllable);
    let letters = letters.to_lowercase().replace("u:", "v").replace('ü', "v");
    if letters.is_empty() || !letters.chars().all(|c| c.is_ascii_lowercase()) {
        return None;
    }
    let body = if letters == "r" {
        "ㄦ".to_owned() // erhua: CC-CEDICT's "r5"
    } else if let Some(b) = table(STANDALONE, &letters) {
        b.to_owned()
    } else {
        let (initial, symbol) = INITIALS
            .iter()
            .find(|(i, _)| letters.starts_with(i))
            .copied()?;
        let mut rest = letters[initial.len()..].to_owned();
        if matches!(initial, "j" | "q" | "x") && rest.starts_with('u') {
            rest.replace_range(0..1, "v"); // ju is jü
        }
        let final_ = if rest == "i" && matches!(initial, "zh" | "ch" | "sh" | "r" | "z" | "c" | "s")
        {
            "" // zhi, ci: the vowel is not written
        } else {
            table(FINALS, &rest)?
        };
        format!("{symbol}{final_}")
    };
    Some(match tone {
        2 => format!("{body}ˊ"),
        3 => format!("{body}ˇ"),
        4 => format!("{body}ˋ"),
        5 if letters != "r" => format!("˙{body}"),
        _ => body,
    })
}

/// Converts pinyin, numbered or with tone marks, to zhuyin, syllable by
/// syllable. Syllables it cannot read (Latin letters in names, "xx5") are
/// kept as they are.
pub fn pinyin_to_zhuyin(numbered: &str) -> String {
    numbered
        .split(is_space)
        .filter(|s| !s.is_empty())
        .map(|s| syllable_zhuyin(s).unwrap_or_else(|| s.to_owned()))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The tone of each syllable, numbered or marked (1 to 4, 5 for the neutral
/// tone, 0 for what is not pinyin), for colouring pinyin by tone.
pub fn pinyin_tones(pinyin: &str) -> Vec<u8> {
    pinyin
        .split(is_space)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if syllable_zhuyin(s).is_none() {
                return 0;
            }
            letters_and_tone(s).1 as u8
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_numbered_pinyin_to_zhuyin() {
        assert_eq!(pinyin_to_zhuyin("zhong1 guo2"), "ㄓㄨㄥ ㄍㄨㄛˊ");
        assert_eq!(pinyin_to_zhuyin("ni3 hao3"), "ㄋㄧˇ ㄏㄠˇ");
        assert_eq!(pinyin_to_zhuyin("xie4 xie5"), "ㄒㄧㄝˋ ˙ㄒㄧㄝ");
        assert_eq!(pinyin_to_zhuyin("lu:4 nu:3"), "ㄌㄩˋ ㄋㄩˇ");
        assert_eq!(pinyin_to_zhuyin("ju2 qu4 xue2"), "ㄐㄩˊ ㄑㄩˋ ㄒㄩㄝˊ");
        assert_eq!(
            pinyin_to_zhuyin("zhi1 chi1 shi4 ri4 zi4 ci2 si1"),
            "ㄓ ㄔ ㄕˋ ㄖˋ ㄗˋ ㄘˊ ㄙ"
        );
        assert_eq!(
            pinyin_to_zhuyin("yi1 wu3 yu2 er4 ai4"),
            "ㄧ ㄨˇ ㄩˊ ㄦˋ ㄞˋ"
        );
        assert_eq!(
            pinyin_to_zhuyin("yuan2 yong3 wei4 you3"),
            "ㄩㄢˊ ㄩㄥˇ ㄨㄟˋ ㄧㄡˇ"
        );
        assert_eq!(
            pinyin_to_zhuyin("xiong2 dui4 liu2 gun3"),
            "ㄒㄩㄥˊ ㄉㄨㄟˋ ㄌㄧㄡˊ ㄍㄨㄣˇ"
        );
        assert_eq!(pinyin_to_zhuyin("yi1 dian3 r5"), "ㄧ ㄉㄧㄢˇ ㄦ");
        assert_eq!(pinyin_to_zhuyin("Bei3 jing1"), "ㄅㄟˇ ㄐㄧㄥ");
        assert_eq!(pinyin_to_zhuyin("A1 Q5 xx5"), "ㄚ Q5 xx5");
    }

    #[test]
    fn reads_tone_marks_as_well() {
        assert_eq!(pinyin_to_zhuyin("zhōng guó"), "ㄓㄨㄥ ㄍㄨㄛˊ");
        assert_eq!(pinyin_to_zhuyin("xiè xie"), "ㄒㄧㄝˋ ˙ㄒㄧㄝ");
        assert_eq!(pinyin_to_zhuyin("lǜ nǚ Běi"), "ㄌㄩˋ ㄋㄩˇ ㄅㄟˇ");
        // What the analyser shows is what converts.
        let numbered = "yi1 dian3 r5 gou3 de5 liu2 xue2 Zhong1 guo2";
        assert_eq!(
            pinyin_to_zhuyin(&super::super::zh::pinyin_marks(numbered)),
            pinyin_to_zhuyin(numbered)
        );
    }

    #[test]
    fn reads_tones() {
        assert_eq!(pinyin_tones("shang4 ban1 de5 xx"), [4, 1, 5, 0]);
        assert_eq!(pinyin_tones("shàng bān de Q"), [4, 1, 5, 0]);
    }
}
