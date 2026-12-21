//! Romanisation of words in non-Latin scripts (LANG-11): the line shown above
//! a word the learner does not know yet, like furigana and pinyin.
//!
//! Scripts that spell their sounds letter by letter are romanised here, from
//! the word as it is written in the line, each with the standard its country
//! uses (or the one most learners' books use):
//!
//! | Script, language | Scheme |
//! | --- | --- |
//! | Cyrillic, Russian and Belarusian | BGN/PCGN (1947 Russian, 1979 Belarusian) |
//! | Cyrillic, Ukrainian | Ukrainian national system (Cabinet of Ministers resolution 55, 2010) |
//! | Cyrillic, Bulgarian | Streamlined System (Bulgarian transliteration law, 2009) |
//! | Cyrillic, Serbian | Serbian Latin alphabet (Gaj) |
//! | Cyrillic, Macedonian | Macedonian official transliteration (2008) |
//! | Greek | ELOT 743 (ISO 843) transcription |
//! | Hangul, Korean | Revised Romanization of Korean (2000), with its main sound-change rules |
//! | Georgian | Georgian national system (2002) |
//!
//! Scripts whose spelling does not say how a word sounds (Arabic and Hebrew
//! without their optional vowels, Thai, Lao, Khmer, Burmese, the scripts of
//! India) take the romanisation the dictionary gives for the word (the pack's
//! `roman` fact, from Wiktionary), and only when the word in the line is the
//! word the dictionary spells, since an inflected form sounds different.

use super::normalize;
use icu_normalizer::ComposingNormalizerBorrowed;

/// Where a language's romanisation comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// Computed from the letters, by the named scheme.
    Letters(&'static str),
    /// The dictionary's romanisation of the word (Wiktionary's, per language).
    Dictionary,
}

fn primary(lang: &str) -> String {
    lang.split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// The romanisation a language has, if any. Languages written in the Latin
/// script have none.
pub fn source(lang: &str) -> Option<Source> {
    Some(match primary(lang).as_str() {
        "ru" => Source::Letters("BGN/PCGN"),
        "be" => Source::Letters("BGN/PCGN"),
        "uk" => Source::Letters("Ukrainian national system (2010)"),
        "bg" => Source::Letters("Streamlined System (2009)"),
        "sr" => Source::Letters("Serbian Latin alphabet"),
        "mk" => Source::Letters("Macedonian official (2008)"),
        "el" => Source::Letters("ELOT 743"),
        "ko" => Source::Letters("Revised Romanization of Korean"),
        "ka" => Source::Letters("Georgian national system (2002)"),
        "ar" | "fa" | "ur" | "ps" | "he" | "yi" | "th" | "lo" | "km" | "my" | "bo" | "hi"
        | "bn" | "pa" | "gu" | "mr" | "ne" | "ta" | "te" | "kn" | "ml" | "si" | "am"
        | "hy" | "ckb" | "sd" | "ug" | "dv" => Source::Dictionary,
        _ => return None,
    })
}

/// The scheme's name for the languages romanised from their letters;
/// "dictionary" for the others.
pub fn scheme(lang: &str) -> Option<&'static str> {
    source(lang).map(|s| match s {
        Source::Letters(name) => name,
        Source::Dictionary => "dictionary",
    })
}

/// True for words with letters the language's romanisation applies to (not
/// a Latin word or a number inside a Russian line).
fn needs_romanizing(text: &str) -> bool {
    text.chars()
        .any(|c| c.is_alphabetic() && !(c.is_ascii() || ('\u{00C0}'..='\u{024F}').contains(&c)))
}

/// The romanisation of `text` from its letters, for a language romanised that
/// way; `None` otherwise, or when the word has no letters to romanise.
pub fn from_letters(lang: &str, text: &str) -> Option<String> {
    if !needs_romanizing(text) {
        return None;
    }
    let code = primary(lang);
    let out = match code.as_str() {
        "ru" | "be" => cyrillic(text, Cyrillic::Bgn { belarusian: code == "be" }),
        "uk" => cyrillic(text, Cyrillic::Ukrainian),
        "bg" => cyrillic(text, Cyrillic::Bulgarian),
        "sr" => cyrillic(text, Cyrillic::Serbian),
        "mk" => cyrillic(text, Cyrillic::Macedonian),
        "el" => greek(text),
        "ko" => korean(text),
        "ka" => georgian(text),
        _ => return None,
    };
    let out = ComposingNormalizerBorrowed::new_nfc()
        .normalize(&out)
        .into_owned();
    (out != text && !out.is_empty()).then_some(out)
}

/// The romanisation to show over `surface`, a word of a line in `lang`.
/// `headword` and `dictionary_roman` are those of the dictionary entry the
/// word was found as, when there is one. Letters-based schemes romanise the
/// headword when it is the same word (so the stress marks a Russian
/// dictionary gives are kept), otherwise the word as written; the others use
/// the dictionary's romanisation for the exact word only.
pub fn for_word(
    lang: &str,
    surface: &str,
    headword: Option<&str>,
    dictionary_roman: Option<&str>,
) -> Option<String> {
    if !needs_romanizing(surface) {
        return None;
    }
    let same = headword
        .is_some_and(|h| normalize::key(lang, h) == normalize::key(lang, surface));
    match source(lang)? {
        Source::Letters(_) => {
            let word = match headword {
                Some(h) if same && h.chars().any(|c| matches!(c, '\u{0301}' | '\u{0300}')) => {
                    // The dictionary's stress marks, with the line's capitals.
                    if surface.chars().next().is_some_and(char::is_uppercase) {
                        crate::text::capitalize(h)
                    } else {
                        h.to_owned()
                    }
                }
                _ => surface.to_owned(),
            };
            from_letters(lang, &word)
        }
        Source::Dictionary => {
            let roman = dictionary_roman.filter(|r| !r.is_empty())?;
            same.then(|| roman.to_owned())
        }
    }
}

// ---------------------------------------------------------------- Cyrillic

#[derive(Clone, Copy, PartialEq)]
enum Cyrillic {
    Bgn { belarusian: bool },
    Ukrainian,
    Bulgarian,
    Serbian,
    Macedonian,
}

fn is_cyrillic_vowel(c: char) -> bool {
    "аеёиоуыэюяіїєѐѝ".contains(c)
}

/// Keeps the capitals of the source letter: "Ж" → "Zh", or "ZH" in a word
/// written all in capitals.
fn with_case(latin: &str, source: char, all_caps: bool) -> String {
    if !source.is_uppercase() || latin.is_empty() {
        return latin.to_owned();
    }
    if all_caps {
        return latin.to_uppercase();
    }
    crate::text::capitalize(latin)
}

fn cyrillic(text: &str, scheme: Cyrillic) -> String {
    let chars: Vec<char> = text.chars().collect();
    let letters = chars.iter().filter(|c| c.is_alphabetic()).count();
    let all_caps = letters > 1 && chars.iter().filter(|c| c.is_alphabetic()).all(|c| c.is_uppercase());
    let mut out = String::with_capacity(text.len() * 2);
    for (i, &c) in chars.iter().enumerate() {
        let lower = c.to_lowercase().next().unwrap_or(c);
        // Previous letter, skipping stress marks.
        let prev = chars[..i]
            .iter()
            .rev()
            .find(|p| !matches!(p, '\u{0301}' | '\u{0300}'))
            .map(|p| p.to_lowercase().next().unwrap_or(*p));
        let word_start = prev.is_none_or(|p| !p.is_alphabetic() && p != '\'' && p != 'ʼ');
        let after_vowel = prev.is_some_and(|p| is_cyrillic_vowel(p) || matches!(p, 'й' | 'ъ' | 'ь' | 'ў'));
        let next = chars.get(i + 1).map(|n| n.to_lowercase().next().unwrap_or(*n));
        let at_end = next.is_none_or(|n| !n.is_alphabetic());
        let latin: &str = match scheme {
            Cyrillic::Bgn { belarusian } => match lower {
                'а' => "a",
                'б' => "b",
                'в' => "v",
                'г' => {
                    if belarusian {
                        "h"
                    } else {
                        "g"
                    }
                }
                'д' => "d",
                'е' => {
                    if word_start || after_vowel {
                        "ye"
                    } else {
                        "e"
                    }
                }
                'ё' => {
                    if word_start || after_vowel {
                        "yë"
                    } else {
                        "ë"
                    }
                }
                'ж' => "zh",
                'з' => "z",
                'и' => "i",
                'і' => "i",
                'й' => "y",
                'к' => "k",
                'л' => "l",
                'м' => "m",
                'н' => "n",
                'о' => "o",
                'п' => "p",
                'р' => "r",
                'с' => "s",
                'т' => "t",
                'у' => "u",
                'ў' => "w",
                'ф' => "f",
                'х' => "kh",
                'ц' => "ts",
                'ч' => "ch",
                'ш' => "sh",
                'щ' => "shch",
                'ъ' => "\"",
                'ы' => "y",
                'ь' => "'",
                'э' => "e",
                'ю' => "yu",
                'я' => "ya",
                _ => "",
            },
            Cyrillic::Ukrainian => match lower {
                'а' => "a",
                'б' => "b",
                'в' => "v",
                'г' => {
                    if prev == Some('з') {
                        "gh"
                    } else {
                        "h"
                    }
                }
                'ґ' => "g",
                'д' => "d",
                'е' => "e",
                'є' => {
                    if word_start {
                        "ye"
                    } else {
                        "ie"
                    }
                }
                'ж' => "zh",
                'з' => "z",
                'и' => "y",
                'і' => "i",
                'ї' => {
                    if word_start {
                        "yi"
                    } else {
                        "i"
                    }
                }
                'й' => {
                    if word_start {
                        "y"
                    } else {
                        "i"
                    }
                }
                'к' => "k",
                'л' => "l",
                'м' => "m",
                'н' => "n",
                'о' => "o",
                'п' => "p",
                'р' => "r",
                'с' => "s",
                'т' => "t",
                'у' => "u",
                'ф' => "f",
                'х' => "kh",
                'ц' => "ts",
                'ч' => "ch",
                'ш' => "sh",
                'щ' => "shch",
                'ь' | '\'' | 'ʼ' | '’' => "",
                'ю' => {
                    if word_start {
                        "yu"
                    } else {
                        "iu"
                    }
                }
                'я' => {
                    if word_start {
                        "ya"
                    } else {
                        "ia"
                    }
                }
                _ => "",
            },
            Cyrillic::Bulgarian => match lower {
                'а' => "a",
                'б' => "b",
                'в' => "v",
                'г' => "g",
                'д' => "d",
                'е' => "e",
                'ж' => "zh",
                'з' => "z",
                'и' => "i",
                'й' => "y",
                'к' => "k",
                'л' => "l",
                'м' => "m",
                'н' => "n",
                'о' => "o",
                'п' => "p",
                'р' => "r",
                'с' => "s",
                'т' => "t",
                'у' => "u",
                'ф' => "f",
                'х' => "h",
                'ц' => "ts",
                'ч' => "ch",
                'ш' => "sh",
                'щ' => "sht",
                'ъ' => "a",
                'ь' => "y",
                'ю' => "yu",
                // "ия" at the end of a word is "ia" (България → Bulgaria).
                'я' => {
                    if at_end && prev == Some('и') {
                        "a"
                    } else {
                        "ya"
                    }
                }
                'ѝ' => "i",
                _ => "",
            },
            Cyrillic::Serbian => match lower {
                'а' => "a",
                'б' => "b",
                'в' => "v",
                'г' => "g",
                'д' => "d",
                'ђ' => "đ",
                'е' => "e",
                'ж' => "ž",
                'з' => "z",
                'и' => "i",
                'ј' => "j",
                'к' => "k",
                'л' => "l",
                'љ' => "lj",
                'м' => "m",
                'н' => "n",
                'њ' => "nj",
                'о' => "o",
                'п' => "p",
                'р' => "r",
                'с' => "s",
                'т' => "t",
                'ћ' => "ć",
                'у' => "u",
                'ф' => "f",
                'х' => "h",
                'ц' => "c",
                'ч' => "č",
                'џ' => "dž",
                'ш' => "š",
                _ => "",
            },
            Cyrillic::Macedonian => match lower {
                'а' => "a",
                'б' => "b",
                'в' => "v",
                'г' => "g",
                'д' => "d",
                'ѓ' => "gj",
                'е' => "e",
                'ж' => "zh",
                'з' => "z",
                'ѕ' => "dz",
                'и' => "i",
                'ј' => "j",
                'к' => "k",
                'л' => "l",
                'љ' => "lj",
                'м' => "m",
                'н' => "n",
                'њ' => "nj",
                'о' => "o",
                'п' => "p",
                'р' => "r",
                'с' => "s",
                'т' => "t",
                'ќ' => "kj",
                'у' => "u",
                'ф' => "f",
                'х' => "h",
                'ц' => "c",
                'ч' => "ch",
                'џ' => "dzh",
                'ш' => "sh",
                _ => "",
            },
        };
        if latin.is_empty() && !is_cyrillic_letter(lower) {
            // Stress marks, apostrophes, hyphens and anything else stay.
            if !(scheme == Cyrillic::Ukrainian && matches!(c, '\'' | 'ʼ' | '’')) {
                out.push(c);
            }
            continue;
        }
        out.push_str(&with_case(latin, c, all_caps));
    }
    out
}

fn is_cyrillic_letter(c: char) -> bool {
    ('\u{0400}'..='\u{04FF}').contains(&c) && c.is_alphabetic()
}

// ---------------------------------------------------------------- Greek

fn greek_base(c: char) -> (char, bool) {
    // The letter without its accent, and whether it had one.
    match c {
        'ά' => ('α', true),
        'έ' => ('ε', true),
        'ή' => ('η', true),
        'ί' => ('ι', true),
        'ό' => ('ο', true),
        'ύ' => ('υ', true),
        'ώ' => ('ω', true),
        'ΐ' => ('ϊ', true),
        'ΰ' => ('ϋ', true),
        c => (c, false),
    }
}

/// Adds an acute accent to the last vowel written (ELOT 743 keeps the accent).
fn accent_last_vowel(out: &mut String) {
    if let Some((at, c)) = out
        .char_indices()
        .rev()
        .find(|(_, c)| "aeiouyAEIOUY".contains(*c))
    {
        out.replace_range(at..at + c.len_utf8(), &format!("{c}\u{0301}"));
    }
}

fn greek(text: &str) -> String {
    let lowered: Vec<(char, bool, bool)> = text
        .chars()
        .map(|c| {
            let upper = c.is_uppercase();
            let l = c.to_lowercase().next().unwrap_or(c);
            let (base, accent) = greek_base(l);
            (base, accent, upper)
        })
        .collect();
    let voiceless = |c: Option<char>| c.is_none_or(|c| "θκξπστφχψς".contains(c) || !c.is_alphabetic());
    let mut out = String::new();
    let mut i = 0;
    while i < lowered.len() {
        let (c, accent, upper) = lowered[i];
        let next = lowered.get(i + 1).map(|x| x.0);
        let start = i == 0 || !lowered[i - 1].0.is_alphabetic();
        let mut used = 1;
        let mut acc = accent;
        let latin: String = match (c, next) {
            ('ο', Some('υ')) => {
                used = 2;
                acc |= lowered[i + 1].1;
                "ou".into()
            }
            ('α' | 'ε' | 'η', Some('υ')) => {
                used = 2;
                acc |= lowered[i + 1].1;
                let after = lowered.get(i + 2).map(|x| x.0);
                let v = match c {
                    'α' => "a",
                    'ε' => "e",
                    _ => "i",
                };
                format!("{v}{}", if voiceless(after) { "f" } else { "v" })
            }
            ('μ', Some('π')) => {
                used = 2;
                if start { "b".into() } else { "mp".into() }
            }
            ('ν', Some('τ')) => {
                used = 2;
                if start { "d".into() } else { "nt".into() }
            }
            ('γ', Some('γ')) => {
                used = 2;
                "ng".into()
            }
            ('γ', Some('κ')) => {
                used = 2;
                if start { "g".into() } else { "gk".into() }
            }
            ('γ', Some('ξ')) => {
                used = 2;
                "nx".into()
            }
            ('γ', Some('χ')) => {
                used = 2;
                "nch".into()
            }
            _ => match c {
                'α' => "a",
                'β' => "v",
                'γ' => "g",
                'δ' => "d",
                'ε' => "e",
                'ζ' => "z",
                'η' => "i",
                'θ' => "th",
                'ι' => "i",
                'ϊ' => "ï",
                'κ' => "k",
                'λ' => "l",
                'μ' => "m",
                'ν' => "n",
                'ξ' => "x",
                'ο' => "o",
                'π' => "p",
                'ρ' => "r",
                'σ' | 'ς' => "s",
                'τ' => "t",
                'υ' => "y",
                'ϋ' => "ÿ",
                'φ' => "f",
                'χ' => "ch",
                'ψ' => "ps",
                'ω' => "o",
                other => {
                    out.push(other);
                    i += 1;
                    continue;
                }
            }
            .into(),
        };
        let piece = if upper { crate::text::capitalize(&latin) } else { latin };
        out.push_str(&piece);
        if acc {
            accent_last_vowel(&mut out);
        }
        i += used;
    }
    out
}

// ---------------------------------------------------------------- Korean

const RR_INITIAL: [&str; 19] = [
    "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p",
    "h",
];
const RR_VOWEL: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
    "wi", "yu", "eu", "ui", "i",
];

/// Final consonants (index 1..=27): the sound at the end of a syllable, and
/// what moves to the next syllable when it starts with a vowel (liaison):
/// (stays, moves as an initial consonant index or none).
fn rr_final(jong: u32) -> (&'static str, Option<u32>) {
    // Initial indexes: ㄱ0 ㄲ1 ㄴ2 ㄷ3 ㄸ4 ㄹ5 ㅁ6 ㅂ7 ㅃ8 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18
    match jong {
        1 => ("k", Some(0)),
        2 => ("k", Some(1)),
        3 => ("k", Some(9)),
        4 => ("n", Some(2)),
        5 => ("n", Some(12)),
        6 => ("n", Some(18)),
        7 => ("t", Some(3)),
        8 => ("l", Some(5)),
        9 => ("k", Some(0)),
        10 => ("m", Some(6)),
        11 => ("l", Some(7)),
        12 => ("l", Some(9)),
        13 => ("l", Some(16)),
        14 => ("p", Some(17)),
        15 => ("l", Some(18)),
        16 => ("m", Some(6)),
        17 => ("p", Some(7)),
        18 => ("p", Some(9)),
        19 => ("t", Some(9)),
        20 => ("t", Some(10)),
        21 => ("ng", None),
        22 => ("t", Some(12)),
        23 => ("t", Some(14)),
        24 => ("k", Some(15)),
        25 => ("t", Some(16)),
        26 => ("p", Some(17)),
        27 => ("t", Some(18)),
        _ => ("", None),
    }
}

/// For compound finals, the part that stays when the second part moves on.
fn rr_compound_rest(jong: u32) -> &'static str {
    match jong {
        3 => "k",
        5 | 6 => "n",
        9..=15 => "l",
        18 => "p",
        _ => "",
    }
}

fn korean(text: &str) -> String {
    let mut out = String::new();
    // Syllables as (initial, vowel, final) indexes, with anything else kept.
    enum Piece {
        Syllable(u32, u32, u32),
        Other(char),
    }
    let pieces: Vec<Piece> = normalize::compose_jamo(text)
        .chars()
        .map(|c| {
            let code = c as u32;
            if (0xAC00..=0xD7A3).contains(&code) {
                let s = code - 0xAC00;
                Piece::Syllable(s / (21 * 28), (s % (21 * 28)) / 28, s % 28)
            } else {
                Piece::Other(c)
            }
        })
        .collect();
    // Work on a copy so sound changes can rewrite the next syllable's onset.
    let mut syl: Vec<(Option<u32>, u32, u32)> = Vec::new(); // (initial, vowel, final)
    let mut kinds: Vec<Option<char>> = Vec::new();
    for p in &pieces {
        match p {
            Piece::Syllable(l, v, t) => {
                syl.push((Some(*l), *v, *t));
                kinds.push(None);
            }
            Piece::Other(c) => {
                syl.push((None, 0, 0));
                kinds.push(Some(*c));
            }
        }
    }
    let mut finals: Vec<String> = vec![String::new(); syl.len()];
    let mut initials: Vec<String> = syl
        .iter()
        .map(|(l, _, _)| l.map_or(String::new(), |l| RR_INITIAL[l as usize].to_owned()))
        .collect();
    for i in 0..syl.len() {
        let (Some(_), _, jong) = syl[i] else { continue };
        let (sound, moves) = rr_final(jong);
        finals[i] = sound.to_owned();
        let Some((Some(next_l), _, _)) = syl.get(i + 1).copied() else {
            continue;
        };
        // Initial indexes: ㄴ2 ㄹ5 ㅁ6 ㅇ11 ㅎ18; ㄱ0 ㄷ3 ㅈ12 ㅂ7
        let k_class = matches!(jong, 1 | 2 | 3 | 9 | 24);
        let t_class = matches!(jong, 7 | 19 | 20 | 22 | 23 | 25 | 27);
        let p_class = matches!(jong, 14 | 17 | 18 | 26);
        if next_l == 11 && jong != 0 && jong != 21 {
            // Liaison: the final is said as the next syllable's first sound.
            // In ㄶ and ㅀ the ㅎ is silent and the other consonant moves.
            if matches!(jong, 6 | 15) {
                finals[i].clear();
                initials[i + 1] = if jong == 6 { "n" } else { "r" }.to_owned();
            } else if let Some(m) = moves {
                let rest = rr_compound_rest(jong);
                finals[i] = rest.to_owned();
                initials[i + 1] = if m == 18 {
                    String::new()
                } else if m == 5 {
                    "r".to_owned()
                } else {
                    RR_INITIAL[m as usize].to_owned()
                };
            }
            continue;
        }
        if jong == 27 && matches!(next_l, 0 | 3 | 12) {
            // ㅎ before ㄱ ㄷ ㅈ: one aspirated sound.
            finals[i].clear();
            initials[i + 1] = ["k", "t", "ch"][[0, 3, 12].iter().position(|x| *x == next_l).unwrap()].to_owned();
            continue;
        }
        if next_l == 18 && matches!(jong, 1 | 7 | 17 | 22) {
            // ㄱ ㄷ ㅂ ㅈ before ㅎ: k, t, p, ch.
            finals[i].clear();
            initials[i + 1] = match jong {
                1 => "k",
                7 => "t",
                17 => "p",
                _ => "ch",
            }
            .to_owned();
            continue;
        }
        if next_l == 5 {
            // ㄹ after a consonant.
            if matches!(jong, 4 | 8) {
                finals[i] = "l".to_owned();
                initials[i + 1] = "l".to_owned();
            } else if matches!(jong, 16 | 21) {
                initials[i + 1] = "n".to_owned();
            } else if k_class || p_class || t_class {
                initials[i + 1] = "n".to_owned();
                finals[i] = if k_class { "ng" } else if p_class { "m" } else { "n" }.to_owned();
            }
            continue;
        }
        if jong == 8 && next_l == 2 {
            // ㄹ + ㄴ: ll.
            initials[i + 1] = "l".to_owned();
            continue;
        }
        if matches!(next_l, 2 | 6) {
            // Nasalisation before ㄴ and ㅁ.
            if k_class {
                finals[i] = "ng".to_owned();
            } else if t_class {
                finals[i] = "n".to_owned();
            } else if p_class {
                finals[i] = "m".to_owned();
            }
        }
    }
    for (i, (l, v, _)) in syl.iter().enumerate() {
        if let Some(c) = kinds[i] {
            out.push(c);
            continue;
        }
        if l.is_none() {
            continue;
        }
        out.push_str(&initials[i]);
        out.push_str(RR_VOWEL[*v as usize]);
        out.push_str(&finals[i]);
    }
    out
}

// ---------------------------------------------------------------- Georgian

fn georgian(text: &str) -> String {
    text.chars()
        .map(|c| {
            match c {
                'ა' => "a",
                'ბ' => "b",
                'გ' => "g",
                'დ' => "d",
                'ე' => "e",
                'ვ' => "v",
                'ზ' => "z",
                'თ' => "t",
                'ი' => "i",
                'კ' => "k'",
                'ლ' => "l",
                'მ' => "m",
                'ნ' => "n",
                'ო' => "o",
                'პ' => "p'",
                'ჟ' => "zh",
                'რ' => "r",
                'ს' => "s",
                'ტ' => "t'",
                'უ' => "u",
                'ფ' => "p",
                'ქ' => "k",
                'ღ' => "gh",
                'ყ' => "q'",
                'შ' => "sh",
                'ჩ' => "ch",
                'ც' => "ts",
                'ძ' => "dz",
                'წ' => "ts'",
                'ჭ' => "ch'",
                'ხ' => "kh",
                'ჯ' => "j",
                'ჰ' => "h",
                other => return other.to_string(),
            }
            .to_owned()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn russian_by_bgn_pcgn() {
        assert_eq!(from_letters("ru", "Привет").as_deref(), Some("Privet"));
        assert_eq!(from_letters("ru", "щука").as_deref(), Some("shchuka"));
        assert_eq!(from_letters("ru", "ель").as_deref(), Some("yel'"));
        assert_eq!(from_letters("ru", "моё").as_deref(), Some("moyë"));
        assert_eq!(from_letters("ru", "объект").as_deref(), Some("ob\"yekt"));
        assert_eq!(from_letters("ru", "МОСКВА").as_deref(), Some("MOSKVA"));
        assert_eq!(from_letters("ru", "Жизнь").as_deref(), Some("Zhizn'"));
        // A stress mark from the dictionary lands on its vowel.
        assert_eq!(from_letters("ru", "сло\u{0301}во").as_deref(), Some("slóvo"));
        // Latin words and numbers inside a Russian line are left alone.
        assert_eq!(from_letters("ru", "OK"), None);
        assert_eq!(from_letters("ru", "2024"), None);
    }

    #[test]
    fn other_cyrillic_languages_by_their_own_standard() {
        assert_eq!(from_letters("uk", "Україна").as_deref(), Some("Ukraina"));
        assert_eq!(from_letters("uk", "Згорани").as_deref(), Some("Zghorany"));
        assert_eq!(from_letters("uk", "Юлія").as_deref(), Some("Yuliia"));
        assert_eq!(from_letters("uk", "п'ять").as_deref(), Some("piat"));
        // The law spells the country "Bulgaria" by exception; ъ is "a" elsewhere.
        assert_eq!(from_letters("bg", "България").as_deref(), Some("Balgaria"));
        assert_eq!(from_letters("bg", "събота").as_deref(), Some("sabota"));
        assert_eq!(from_letters("bg", "щастие").as_deref(), Some("shtastie"));
        assert_eq!(from_letters("sr", "Џеј љубав").as_deref(), Some("Džej ljubav"));
        assert_eq!(from_letters("mk", "Ѓорѓи").as_deref(), Some("Gjorgji"));
        assert_eq!(from_letters("be", "Гродна").as_deref(), Some("Hrodna"));
    }

    #[test]
    fn greek_by_elot_743() {
        assert_eq!(from_letters("el", "καλημέρα").as_deref(), Some("kaliméra"));
        assert_eq!(from_letters("el", "ευχαριστώ").as_deref(), Some("efcharistó"));
        assert_eq!(from_letters("el", "Αθήνα").as_deref(), Some("Athína"));
        assert_eq!(from_letters("el", "μπαμπάς").as_deref(), Some("bampás"));
        assert_eq!(from_letters("el", "αυγό").as_deref(), Some("avgó"));
        assert_eq!(from_letters("el", "άγγελος").as_deref(), Some("ángelos"));
        assert_eq!(from_letters("el", "ουρανός").as_deref(), Some("ouranós"));
    }

    #[test]
    fn korean_by_revised_romanization() {
        assert_eq!(from_letters("ko", "한국어").as_deref(), Some("hangugeo"));
        assert_eq!(from_letters("ko", "감사합니다").as_deref(), Some("gamsahamnida"));
        assert_eq!(from_letters("ko", "신라").as_deref(), Some("silla"));
        assert_eq!(from_letters("ko", "종로").as_deref(), Some("jongno"));
        assert_eq!(from_letters("ko", "좋다").as_deref(), Some("jota"));
        assert_eq!(from_letters("ko", "좋아").as_deref(), Some("joa"));
        assert_eq!(from_letters("ko", "없어").as_deref(), Some("eopseo"));
        assert_eq!(from_letters("ko", "싫어").as_deref(), Some("sireo"));
        assert_eq!(from_letters("ko", "학년").as_deref(), Some("hangnyeon"));
        assert_eq!(from_letters("ko", "축하").as_deref(), Some("chuka"));
        assert_eq!(from_letters("ko", "사랑해요").as_deref(), Some("saranghaeyo"));
        assert_eq!(from_letters("ko", "설날").as_deref(), Some("seollal"));
    }

    #[test]
    fn georgian_by_the_national_system() {
        assert_eq!(from_letters("ka", "საქართველო").as_deref(), Some("sakartvelo"));
        assert_eq!(from_letters("ka", "წყალი").as_deref(), Some("ts'q'ali"));
    }

    #[test]
    fn dictionary_romanisation_only_for_the_word_itself() {
        // Thai has no inflection: the dictionary's romanisation is the word's.
        assert_eq!(
            for_word("th", "ภาษา", Some("ภาษา"), Some("paa-sǎa")).as_deref(),
            Some("paa-sǎa")
        );
        // An Arabic word written with or without its vowels is the same word.
        assert_eq!(
            for_word("ar", "كتاب", Some("كِتَاب"), Some("kitāb")).as_deref(),
            Some("kitāb")
        );
        // An inflected form sounds different: nothing rather than the wrong thing.
        assert_eq!(for_word("ar", "كتابي", Some("كِتَاب"), Some("kitāb")), None);
        assert_eq!(for_word("th", "ภาษา", None, None), None);
        // Russian takes the dictionary's stress when the word is the headword.
        assert_eq!(
            for_word("ru", "Слово", Some("сло\u{0301}во"), None).as_deref(),
            Some("Slóvo")
        );
        assert_eq!(
            for_word("ru", "слова", Some("сло\u{0301}во"), None).as_deref(),
            Some("slova")
        );
        // Latin-script languages have none.
        assert_eq!(for_word("es", "hola", Some("hola"), None), None);
        assert_eq!(source("es"), None);
        assert_eq!(scheme("ko"), Some("Revised Romanization of Korean"));
        assert_eq!(scheme("th"), Some("dictionary"));
    }
}
