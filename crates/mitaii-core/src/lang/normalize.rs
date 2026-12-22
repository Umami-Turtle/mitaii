//! Normalisation per language (LANG-15): the key a written form is looked up
//! under, so that text written a little differently from the dictionary still
//! finds its word.
//!
//! The same function makes the keys when a pack is built (`mitaii-pack` adds
//! each form's key to the index when it differs from the form) and when a word
//! is looked up or a line is split (the generic analyser tries the text as
//! written, then in lower case, then this key). Offsets never change: the key
//! is only ever used to look up, the line keeps its own text.
//!
//! What is folded, and what is not:
//!
//! - **Case**, with the Turkic dotted and dotless i (`I` → `ı`, `İ` → `i` in
//!   Turkish and Azerbaijani). Greek final sigma comes from Rust's own rule.
//! - **Width forms and ligatures**: full-width Latin (`ＡＢＣ`), half-width
//!   katakana, Latin ligatures (`ﬁ`), Hebrew and Arabic presentation forms
//!   (`ﻻ` → `لا`), by their Unicode compatibility mapping (NFKC) applied to
//!   those characters only: NFKC on the whole text would also break Thai
//!   `ำ` and Lao `ຳ` apart.
//! - **Composition** (NFC): letters typed as a base and a combining accent
//!   (`e` + `◌́`) become the single letter the dictionary has; Korean letters
//!   typed one by one (`ㅎㅏㄴ`, or conjoining jamo) become syllables (`한`).
//! - **Marks a language writes only sometimes**: Arabic short vowels, shadda,
//!   tanween and the tatweel stretch (`كِتَـاب` → `كتاب`); Hebrew vowel points
//!   and cantillation; Russian, Ukrainian and Belarusian stress marks
//!   (`сло́во` → `слово`), and Russian `ё` written as `е`. Arabic-script `أ إ آ ٱ`
//!   are all `ا`, since hamza seats are often left out.
//! - **Letters shared between Arabic-script languages**: Persian, Urdu,
//!   Pashto and Kurdish (Sorani) use `ی` and `ک` where Arabic has `ي`, `ى` and
//!   `ك`; each language folds the others' letters to its own.
//! - **Punctuation inside words**: curly and modifier apostrophes become `'`
//!   ("aujourd’hui"), soft hyphens and zero-width spaces go.
//!
//! - **Italian stress accents inside a word** (W75): dictionaries and school
//!   books write *pàrlo*, *àncora*, ordinary text *parlo*, *ancora*. The accent
//!   on a last vowel is part of the spelling and stays (*città*, *è*, *più*).
//!
//! - **Hebrew** ש״ח and ש"ח; **Hindi** क़/क, ज़/ज, फ़/फ … and हूँ/हूं (W75).
//!
//! Not folded, because the difference matters: Latin, Greek and Vietnamese
//! accents (`sí` and `si`, `ποτέ` and `πότε`), Thai tone marks, German `ß`
//! (German has its own analyser). Old spellings are not rules here: the pack
//! builder files a form the source calls an old or alternative spelling under
//! the word it spells (`mitaii-pack`, `wiktionary.rs`).

use icu_normalizer::ComposingNormalizerBorrowed;
use std::borrow::Cow;

/// The primary subtag of a BCP 47 tag, in lower case: "pt-BR" → "pt".
fn primary(lang: &str) -> String {
    lang.split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Languages written in Arabic script that use the Persian letters `ی` and `ک`.
fn persian_letters(code: &str) -> bool {
    matches!(code, "fa" | "ur" | "ps" | "ckb" | "sd" | "bal" | "prs" | "glk" | "mzn" | "lrc")
}

/// Characters whose compatibility mapping is wanted: full- and half-width
/// forms, Latin, Armenian and Hebrew ligatures and presentation forms, Arabic
/// presentation forms.
fn compatibility_form(c: char) -> bool {
    matches!(c, '\u{FB00}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFF}' | '\u{FF00}'..='\u{FFEF}')
}

/// Arabic marks that are written only sometimes: short vowels, tanween,
/// shadda, sukun, the dagger alef and Quranic annotation signs, plus the
/// tatweel used to stretch words.
fn arabic_optional(c: char) -> bool {
    matches!(c,
        '\u{0610}'..='\u{061A}'
        | '\u{064B}'..='\u{065F}'
        | '\u{0670}'
        | '\u{06D6}'..='\u{06DC}'
        | '\u{06DF}'..='\u{06E8}'
        | '\u{06EA}'..='\u{06ED}'
        | '\u{0640}'
        | '\u{08D3}'..='\u{08E1}'
        | '\u{08E3}'..='\u{08FF}'
    )
}

/// Hebrew vowel points and cantillation; the maqaf, paseq, sof pasuq and
/// inverted nun are punctuation and stay.
fn hebrew_point(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05C7}') && !matches!(c, '\u{05BE}' | '\u{05C0}' | '\u{05C3}' | '\u{05C6}')
}

fn is_cyrillic(c: char) -> bool {
    matches!(c, '\u{0400}'..='\u{052F}' | '\u{1C80}'..='\u{1C8F}' | '\u{2DE0}'..='\u{2DFF}' | '\u{A640}'..='\u{A69F}')
}

/// Removed everywhere: they change nothing about the word.
fn invisible(c: char) -> bool {
    matches!(c, '\u{00AD}' | '\u{200B}' | '\u{2060}' | '\u{FEFF}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

// ---------------------------------------------------------------- Korean

/// Initial consonants, vowels and final consonants in Unicode's syllable order.
const CHOSEONG: &str = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNGSEONG: &str = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONGSEONG: &str = "ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";

fn position(list: &str, c: char) -> Option<u32> {
    list.chars().position(|x| x == c).map(|p| p as u32)
}

fn is_compat_jamo(c: char) -> bool {
    matches!(c, '\u{3131}'..='\u{3163}')
}

/// Korean letters typed one by one as compatibility jamo (`ㅎㅏㄴㄱㅡㄹ`)
/// become syllables (`한글`). A consonant and a vowel start a syllable; a
/// following consonant closes it unless a vowel comes after it (then it
/// starts the next one). Runs without vowels (`ㅋㅋㅋ`, `ㅇㅋ`) are left as
/// they are.
pub fn compose_jamo(text: &str) -> Cow<'_, str> {
    if !text.chars().any(is_compat_jamo) {
        return Cow::Borrowed(text);
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let (Some(cho), Some(jung)) = (
            position(CHOSEONG, c),
            chars.get(i + 1).and_then(|v| position(JUNGSEONG, *v)),
        ) else {
            out.push(c);
            i += 1;
            continue;
        };
        let mut jong = 0;
        let mut used = 2;
        if let Some(next) = chars.get(i + 2)
            && let Some(t) = position(JONGSEONG, *next)
            && !chars.get(i + 3).is_some_and(|v| position(JUNGSEONG, *v).is_some())
        {
            jong = t + 1;
            used = 3;
        }
        let syllable = 0xAC00 + (cho * 21 + jung) * 28 + jong;
        out.push(char::from_u32(syllable).unwrap_or(c));
        i += used;
    }
    Cow::Owned(out)
}

// --------------------------------------------------------------- Italian

/// Words of one syllable that are written with an accent.
const ITALIAN_SHORT: &[&str] = &[
    "è", "é", "sì", "là", "lì", "né", "sé", "tè", "ciò", "più", "può", "già", "giù", "dà", "dì", "ché", "piè", "fé", "scià", "blé", "bè", "c'è", "v'è", "n'è", "dov'è", "com'è", "cos'è", "cioè",
];

fn italian_accent(c: char) -> Option<char> {
    Some(match c {
        'à' | 'á' => 'a',
        'è' | 'é' => 'e',
        'ì' | 'í' | 'î' => 'i',
        'ò' | 'ó' => 'o',
        'ù' | 'ú' => 'u',
        _ => return None,
    })
}

/// `word` (in lower case) as ordinary Italian text writes it: only an accent
/// on the last vowel of a longer word, or of one of the few short words that
/// have one, stays.
fn italian(word: &str) -> String {
    if !word.chars().any(|c| italian_accent(c).is_some()) {
        return word.to_owned();
    }
    word.split_inclusive([' ', '-'])
        .map(|piece| {
            let bare = piece.trim_end_matches([' ', '-']);
            let letters: Vec<char> = bare.chars().collect();
            // Vowels that follow each other are counted as one syllable: "può", "già".
            let vowel = |c: char| "aeiou".contains(italian_accent(c).unwrap_or(c));
            let syllables = letters.iter().enumerate().filter(|(i, c)| vowel(**c) && (*i == 0 || !vowel(letters[i - 1]))).count();
            let keep_last = ITALIAN_SHORT.contains(&bare) || (syllables > 1 && !bare.contains('\''));
            let keep_last = keep_last || bare.rsplit_once('\'').is_some_and(|(_, last)| ITALIAN_SHORT.contains(&last) || last.chars().filter(|c| vowel(*c)).count() > 1);
            let mut out: String = letters
                .iter()
                .enumerate()
                .map(|(i, c)| match italian_accent(*c) {
                    Some(plain) if !(keep_last && i + 1 == letters.len()) => plain,
                    _ => *c,
                })
                .collect();
            out.push_str(&piece[bare.len()..]);
            out
        })
        .collect()
}

// ---------------------------------------------------------------- the key

fn lower(code: &str, text: &str) -> String {
    if matches!(code, "tr" | "az" | "crh" | "gag") && text.contains(['I', 'İ']) {
        return text
            .chars()
            .map(|c| match c {
                'I' => "ı".to_owned(),
                'İ' => "i".to_owned(),
                c => c.to_lowercase().collect(),
            })
            .collect();
    }
    text.to_lowercase()
}

/// The key `text` is looked up under in `lang` (a BCP 47 tag): see the module
/// notes. The key of a key is itself.
pub fn key(lang: &str, text: &str) -> String {
    let code = primary(lang);
    let text = compose_jamo(text);
    // Width forms, ligatures and presentation forms, character by character.
    let mut wide = String::with_capacity(text.len());
    let nfkc = ComposingNormalizerBorrowed::new_nfkc();
    let mut prev: Option<char> = None;
    for c in text.chars() {
        if invisible(c) {
            continue;
        }
        // Stress marks on Cyrillic letters go before composing, or `е` + `◌̀`
        // would become the separate letter `ѐ`.
        if matches!(c, '\u{0300}' | '\u{0301}') && prev.is_some_and(is_cyrillic) {
            continue;
        }
        if compatibility_form(c) {
            let mut buf = [0u8; 4];
            wide.push_str(&nfkc.normalize(c.encode_utf8(&mut buf)));
        } else {
            wide.push(c);
        }
        prev = Some(c);
    }
    let composed = ComposingNormalizerBorrowed::new_nfc().normalize(&wide);
    let lowered = lower(&code, &composed);
    let persian = persian_letters(&code);
    let mut out = String::with_capacity(lowered.len());
    for c in lowered.chars() {
        if arabic_optional(c) || hebrew_point(c) {
            continue;
        }
        // W75: the dot of क़ ख़ ग़ ज़ फ़ is often left out; ड़ and ढ़ are letters of their own.
        if c == '\u{093C}' && code == "hi" && out.ends_with(['क', 'ख', 'ग', 'ज', 'फ']) {
            continue;
        }
        let folded = match c {
            '\u{2019}' | '\u{2018}' | '\u{02BC}' | '\u{02BB}' | '\u{0060}' | '\u{00B4}' if !out.is_empty() => '\'',
            '\u{2010}' | '\u{2011}' => '-',
            '\u{0622}' | '\u{0623}' | '\u{0625}' | '\u{0671}' | '\u{0672}' | '\u{0673}' => '\u{0627}',
            '\u{064A}' | '\u{0649}' if persian => '\u{06CC}',
            '\u{0643}' if persian => '\u{06A9}',
            '\u{06CC}' | '\u{0649}' if !persian => '\u{064A}',
            '\u{06A9}' if !persian => '\u{0643}',
            'ё' if matches!(code.as_str(), "ru" | "be" | "rue") => 'е',
            // W75: ש״ח is typed ש"ח, ז׳קט ז'קט; Hindi nasal signs are used for each other.
            '\u{05F4}' => '"',
            '\u{05F3}' => '\'',
            '\u{0901}' if code == "hi" => '\u{0902}',
            c => c,
        };
        out.push(folded);
    }
    if code == "ur" && out.contains('ے') {
        // W75: ے only ends a word; some text has it inside for ی (مےں).
        let letters: Vec<char> = out.chars().collect();
        return letters.iter().enumerate().map(|(i, c)| if *c == 'ے' && letters.get(i + 1).is_some_and(|n| n.is_alphabetic()) { 'ی' } else { *c }).collect();
    }
    if code == "it" {
        return italian(&out);
    }
    out
}

/// True when `key` would change `text`, without building the key when the
/// text is plain lower-case ASCII (most words of most lines).
pub fn changes(lang: &str, text: &str) -> bool {
    if text.bytes().all(|b| b.is_ascii_lowercase() || b == b'-') {
        return false;
    }
    key(lang, text) != text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_case_with_the_turkic_i() {
        assert_eq!(key("es", "Hola"), "hola");
        assert_eq!(key("tr", "Iğdır"), "ığdır");
        assert_eq!(key("tr", "İstanbul"), "istanbul");
        assert_eq!(key("en", "Istanbul"), "istanbul");
        assert_eq!(key("el", "ΟΔΟΣ"), "οδος");
    }

    #[test]
    fn keeps_accents_that_change_the_word() {
        assert_eq!(key("es", "sí"), "sí");
        assert_eq!(key("fr", "Élève"), "élève");
        assert_eq!(key("vi", "Việt"), "việt");
        assert_eq!(key("el", "πότε"), "πότε");
        // Thai: tone marks and ำ stay as they are.
        assert_eq!(key("th", "ทำไม่"), "ทำไม่");
        assert!(!changes("th", "ทำ"));
    }

    #[test]
    fn italian_keeps_only_the_accents_text_has() {
        for (dictionary, text) in [
            ("pàrlo", "parlo"), ("parlàto", "parlato"), ("Àncora", "ancora"), ("hò", "ho"), ("stà", "sta"), ("città", "città"), ("perché", "perché"),
            ("è", "è"), ("più", "più"), ("può", "può"), ("parlerò", "parlerò"), ("c'è", "c'è"), ("dov'è", "dov'è"), ("fé", "fé"), ("àbbia", "abbia"), ("ragù", "ragù"),
        ] {
            assert_eq!(key("it", dictionary), text);
            assert_eq!(key("it", text), text);
        }
        assert_eq!(key("fr", "élève"), "élève");
    }

    #[test]
    fn hebrew_signs_and_hindi_dots() {
        assert_eq!(key("he", "ש״ח"), "ש\"ח");
        assert_eq!(key("hi", "ख़िलाफ़"), "खिलाफ");
        assert_eq!(key("hi", "लड़का"), key("hi", "लड\u{093C}का"));
        assert_ne!(key("hi", "लड़का"), "लडका");
        assert_eq!(key("hi", "हूँ"), "हूं");
        assert_eq!(key("ur", "مےں کے"), "میں کے");
    }

    #[test]
    fn composes_accents_typed_separately() {
        assert_eq!(key("es", "Nin\u{0303}o"), "niño");
        assert_eq!(key("fr", "e\u{0301}te\u{0301}"), "été");
        // Korean conjoining jamo and letters typed one by one.
        assert_eq!(key("ko", "\u{1112}\u{1161}\u{11AB}"), "한");
        assert_eq!(key("ko", "ㅎㅏㄴㄱㅡㄹ"), "한글");
        assert_eq!(key("ko", "ㄱㅏㅇㅏ"), "가아");
        assert_eq!(key("ko", "ㅋㅋㅋ"), "ㅋㅋㅋ");
        assert_eq!(compose_jamo("ㅇㅋ 좋아"), "ㅇㅋ 좋아");
    }

    #[test]
    fn folds_width_forms_and_ligatures() {
        assert_eq!(key("en", "ＡＢＣ"), "abc");
        assert_eq!(key("en", "ﬁne"), "fine");
        assert_eq!(key("ja", "ｶﾀｶﾅ"), "カタカナ");
        // Arabic presentation forms, the lam-alef ligature included.
        assert_eq!(key("ar", "\u{FEB3}\u{FEFC}\u{FEE1}"), "سلام");
        // Hebrew presentation form: shin with a dot is shin.
        assert_eq!(key("he", "\u{FB2A}לום"), "שלום");
    }

    #[test]
    fn drops_marks_written_only_sometimes() {
        assert_eq!(key("ar", "كِتَـابٌ"), "كتاب");
        assert_eq!(key("ar", "أَكَلَ"), "اكل");
        assert_eq!(key("he", "שָׁלוֹם"), "שלום");
        assert_eq!(key("ru", "сло\u{0301}во"), "слово");
        assert_eq!(key("ru", "Всё"), "все");
        assert_eq!(key("uk", "ї\u{0301}жа"), "їжа");
        // A grave on a Cyrillic letter is a stress mark too, not the letter ѐ.
        assert_eq!(key("ru", "что\u{0300}"), "что");
        // Ukrainian has no ё to fold; Bulgarian's ѝ (a word of its own) stays.
        assert_eq!(key("bg", "ѝ"), "ѝ");
    }

    #[test]
    fn arabic_script_languages_use_their_own_letters() {
        // Persian written with Arabic yeh and kaf finds Persian words.
        assert_eq!(key("fa", "كتاب"), "کتاب");
        assert_eq!(key("fa", "اي"), "ای");
        assert_eq!(key("ar", "کتاب"), "كتاب");
        assert_eq!(key("ar", "على"), "علي");
        // The zero-width non-joiner is part of Persian spelling.
        assert_eq!(key("fa", "می\u{200C}خواهم"), "می\u{200C}خواهم");
    }

    #[test]
    fn tidies_punctuation_inside_words() {
        assert_eq!(key("fr", "aujourd’hui"), "aujourd'hui");
        assert_eq!(key("uk", "п\u{02BC}ять"), "п'ять");
        assert_eq!(key("de", "Zucker\u{00AD}watte"), "zuckerwatte");
        assert_eq!(key("en", "e\u{2011}mail"), "e-mail");
    }

    #[test]
    fn keys_are_stable() {
        for (lang, text) in [
            ("ar", "كِتَـابٌ"),
            ("ru", "Ёлка"),
            ("ko", "ㅎㅏㄴ"),
            ("fa", "كي"),
            ("tr", "IŞIK"),
            ("en", "ﬁ"),
        ] {
            let once = key(lang, text);
            assert_eq!(key(lang, &once), once, "{lang} {text}");
        }
    }
}
