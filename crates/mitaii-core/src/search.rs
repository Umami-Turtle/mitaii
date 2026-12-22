//! Dictionary search (DICT-18): find entries by written form, reading,
//! romanisation (romaji for Japanese, pinyin for Chinese), with `*` and `?`
//! wildcards, and by meaning (a reverse search over the glosses).
//!
//! The pack's index already maps every written form (headword, variants,
//! inflected forms, Japanese kana readings) to entries, so forms, prefixes and
//! wildcard patterns are walks over that transducer. What the pack has no
//! index for is built in memory the first time a language is searched, from
//! one pass over its entries:
//!
//! * [`WordIndex`]: each entry's rank (word frequency, common words, names
//!   last), a hash of its headword, and for Chinese the pinyin of every entry
//!   (with and without tones).
//! * [`GlossCorpus`]: every meaning in lower case, one string per pack, so a
//!   meaning search is a scan of that string. Built from the gloss file of the
//!   learner's language when there is one, else from the pack's own meanings.
//!
//! Results are ranked in tiers: a form or reading typed in full, then a
//! meaning that is the whole gloss ("dog"), then forms that start with what
//! was typed, then a meaning found as a whole word, then as the start of a
//! word. Inside a tier, the headword itself before other forms, the first
//! sense before later ones, then the commoner word.

use crate::dict::Entry;
use crate::pack::DictionaryPack;
use serde::Serialize;
use std::cell::OnceCell;
use std::collections::HashMap;

/// Results returned when the caller asks for no number.
pub const DEFAULT_LIMIT: usize = 50;
/// Results returned at most.
pub const MAX_LIMIT: usize = 500;
/// Index keys read per prefix or pattern: enough for a one-letter prefix of a
/// big pack to rank well, without reading the whole index.
const MAX_KEYS: usize = 60_000;
/// Meaning matches read at most (a very short word matches everywhere).
const MAX_MEANING_MATCHES: usize = 40_000;
/// Wildcard patterns longer than this (in bytes) are searched as plain text.
const MAX_PATTERN: usize = 62;

// ------------------------------------------------------------------- results

/// How an entry was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum How {
    /// Its headword.
    Word,
    /// Another written form: a variant, an inflected form.
    Form,
    /// Its reading (Japanese kana).
    Reading,
    /// Romaji turned into kana.
    Romaji,
    /// Pinyin, with or without tones.
    Pinyin,
    /// One of its meanings.
    Meaning,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub id: u32,
    pub how: How,
    /// The form, reading or pinyin that matched (for a meaning, the query).
    pub matched: String,
    /// What was typed matched in full, not as a prefix or a part.
    pub exact: bool,
    /// For a meaning: the sense it was found in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sense: Option<u32>,
    /// The knowledge item of the entry, keyed as the analyser keys words.
    pub item_key: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    /// Entries found in all (before the limit).
    pub total: usize,
    /// The query had `*` or `?`.
    pub wildcard: bool,
}

// --------------------------------------------------------------------- query

/// A query as typed, tidied: full-width ASCII made half-width, wildcards
/// made ASCII, spaces collapsed.
pub fn normalize_query(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut space = false;
    for c in raw.trim().chars() {
        let c = match c {
            '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
            '\u{3000}' => ' ',
            _ => c,
        };
        if c.is_whitespace() {
            space = true;
            continue;
        }
        if space && !out.is_empty() {
            out.push(' ');
        }
        space = false;
        out.push(c);
    }
    out
}

fn is_wild(c: char) -> bool {
    c == '*' || c == '?'
}

/// Written forms to look for, each with how it came from the query.
fn written_forms(lang: &str, query: &str) -> Vec<(String, How)> {
    let mut out: Vec<(String, How)> = Vec::new();
    let mut add = |s: String, how: How| {
        if !s.is_empty() && !out.iter().any(|(f, _)| *f == s) {
            out.push((s, how));
        }
    };
    add(query.to_owned(), How::Word);
    match lang {
        "ja" => {
            if query.chars().any(is_katakana) {
                add(to_hiragana(query), How::Reading);
            }
            if query.chars().any(is_hiragana) {
                add(to_katakana(query), How::Reading);
            }
            if let Some(kana) = romaji_pattern(query) {
                add(kana.hiragana, How::Romaji);
                add(kana.katakana, How::Romaji);
                add(kana.katakana_long, How::Romaji);
            }
        }
        "zh" => {}
        _ => {
            let lower = query.to_lowercase();
            if lang == "de" {
                add(capitalize(&lower), How::Word);
            }
            add(lower.clone(), How::Word);
            // W60 (LANG-26): "daß", "Strasse", "schoen" find today's spelling.
            if lang == "de" && !lower.chars().any(is_wild) {
                for (word, _) in crate::lang::de_words::spellings(&lower) {
                    add(capitalize(&word), How::Word);
                    add(word, How::Word);
                }
            }
        }
    }
    out
}

fn capitalize(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// The query looked for in the meanings: lower case, when it has letters
/// that are not the learned language's own script.
fn meaning_query(lang: &str, query: &str) -> Option<String> {
    if query.chars().any(is_wild) {
        return None;
    }
    let letters = query.chars().filter(|c| c.is_alphanumeric()).count();
    let own_script = |c: char| matches!(lang, "ja" | "zh" | "yue") && (is_kana(c) || is_han(c));
    if letters < 2 || query.chars().all(|c| !c.is_alphanumeric() || own_script(c)) {
        return None;
    }
    Some(query.to_lowercase())
}

// ------------------------------------------------------------------- scripts

fn is_hiragana(c: char) -> bool {
    ('\u{3041}'..='\u{3096}').contains(&c)
}

fn is_katakana(c: char) -> bool {
    ('\u{30a1}'..='\u{30f6}').contains(&c)
}

fn is_kana(c: char) -> bool {
    is_hiragana(c) || is_katakana(c) || c == 'ー'
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{2ffff}')
}

pub fn to_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| if is_katakana(c) { char::from_u32(c as u32 - 0x60).unwrap_or(c) } else { c })
        .collect()
}

pub fn to_katakana(s: &str) -> String {
    s.chars()
        .map(|c| if is_hiragana(c) { char::from_u32(c as u32 + 0x60).unwrap_or(c) } else { c })
        .collect()
}

// -------------------------------------------------------------------- romaji

/// Romaji syllables and their kana, longest first where it matters.
const ROMAJI: &[(&str, &str)] = &[
    ("kya", "きゃ"), ("kyu", "きゅ"), ("kyo", "きょ"), ("gya", "ぎゃ"), ("gyu", "ぎゅ"), ("gyo", "ぎょ"),
    ("sha", "しゃ"), ("shu", "しゅ"), ("sho", "しょ"), ("she", "しぇ"), ("shi", "し"),
    ("sya", "しゃ"), ("syu", "しゅ"), ("syo", "しょ"),
    ("cha", "ちゃ"), ("chu", "ちゅ"), ("cho", "ちょ"), ("che", "ちぇ"), ("chi", "ち"),
    ("tya", "ちゃ"), ("tyu", "ちゅ"), ("tyo", "ちょ"), ("cya", "ちゃ"), ("cyu", "ちゅ"), ("cyo", "ちょ"),
    ("tsa", "つぁ"), ("tsu", "つ"), ("thi", "てぃ"), ("dhi", "でぃ"), ("dzu", "づ"),
    ("nya", "にゃ"), ("nyu", "にゅ"), ("nyo", "にょ"), ("hya", "ひゃ"), ("hyu", "ひゅ"), ("hyo", "ひょ"),
    ("bya", "びゃ"), ("byu", "びゅ"), ("byo", "びょ"), ("pya", "ぴゃ"), ("pyu", "ぴゅ"), ("pyo", "ぴょ"),
    ("mya", "みゃ"), ("myu", "みゅ"), ("myo", "みょ"), ("rya", "りゃ"), ("ryu", "りゅ"), ("ryo", "りょ"),
    ("jya", "じゃ"), ("jyu", "じゅ"), ("jyo", "じょ"), ("zya", "じゃ"), ("zyu", "じゅ"), ("zyo", "じょ"),
    ("dya", "ぢゃ"), ("dyu", "ぢゅ"), ("dyo", "ぢょ"),
    ("ja", "じゃ"), ("ju", "じゅ"), ("jo", "じょ"), ("je", "じぇ"), ("ji", "じ"),
    ("fa", "ふぁ"), ("fi", "ふぃ"), ("fe", "ふぇ"), ("fo", "ふぉ"), ("fu", "ふ"),
    ("va", "ゔぁ"), ("vi", "ゔぃ"), ("vu", "ゔ"), ("ve", "ゔぇ"), ("vo", "ゔぉ"),
    ("wa", "わ"), ("wi", "うぃ"), ("we", "うぇ"), ("wo", "を"),
    ("ka", "か"), ("ki", "き"), ("ku", "く"), ("ke", "け"), ("ko", "こ"),
    ("ga", "が"), ("gi", "ぎ"), ("gu", "ぐ"), ("ge", "げ"), ("go", "ご"),
    ("sa", "さ"), ("si", "し"), ("su", "す"), ("se", "せ"), ("so", "そ"),
    ("za", "ざ"), ("zi", "じ"), ("zu", "ず"), ("ze", "ぜ"), ("zo", "ぞ"),
    ("ta", "た"), ("ti", "ち"), ("tu", "つ"), ("te", "て"), ("to", "と"),
    ("da", "だ"), ("di", "ぢ"), ("du", "づ"), ("de", "で"), ("do", "ど"),
    ("na", "な"), ("ni", "に"), ("nu", "ぬ"), ("ne", "ね"), ("no", "の"),
    ("ha", "は"), ("hi", "ひ"), ("hu", "ふ"), ("he", "へ"), ("ho", "ほ"),
    ("ba", "ば"), ("bi", "び"), ("bu", "ぶ"), ("be", "べ"), ("bo", "ぼ"),
    ("pa", "ぱ"), ("pi", "ぴ"), ("pu", "ぷ"), ("pe", "ぺ"), ("po", "ぽ"),
    ("ma", "ま"), ("mi", "み"), ("mu", "む"), ("me", "め"), ("mo", "も"),
    ("ya", "や"), ("yu", "ゆ"), ("yo", "よ"),
    ("ra", "ら"), ("ri", "り"), ("ru", "る"), ("re", "れ"), ("ro", "ろ"),
    ("la", "ら"), ("li", "り"), ("lu", "る"), ("le", "れ"), ("lo", "ろ"),
    ("a", "あ"), ("i", "い"), ("u", "う"), ("e", "え"), ("o", "お"),
];

fn vowel(c: u8) -> bool {
    matches!(c, b'a' | b'i' | b'u' | b'e' | b'o')
}

/// Romaji (Hepburn, Kunrei or the way people type it) as hiragana, one kana
/// unit at a time with the vowel it ends in. `None` when it is not romaji.
fn romaji_units(text: &str) -> Option<Vec<(String, Option<u8>)>> {
    // Long vowels written with a macron or circumflex.
    let mut s = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            'ā' | 'â' => s.push_str("aa"),
            'ī' | 'î' => s.push_str("ii"),
            'ū' | 'û' => s.push_str("uu"),
            'ē' | 'ê' => s.push_str("ee"),
            'ō' | 'ô' => s.push_str("ou"),
            c if c.is_ascii_alphabetic() => s.push(c.to_ascii_lowercase()),
            '-' | '\'' => s.push(c),
            _ => return None,
        }
    }
    let b = s.as_bytes();
    let mut out: Vec<(String, Option<u8>)> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let next = b.get(i + 1).copied();
        if c == b'-' {
            out.push(("ー".into(), None));
            i += 1;
            continue;
        }
        if c == b'\'' {
            i += 1;
            continue;
        }
        if c == b'n' && !next.is_some_and(|n| vowel(n) || n == b'y') {
            // "nn" before a consonant or at the end is one ん ("honn"); before
            // a vowel the second n starts the next syllable ("konnichi").
            let double = next == Some(b'n') && !b.get(i + 2).is_some_and(|&n| vowel(n) || n == b'y');
            out.push(("ん".into(), None));
            i += if double || next == Some(b'\'') { 2 } else { 1 };
            continue;
        }
        // A doubled consonant is a small っ ("kitte", "matcha").
        if !vowel(c) && c != b'n' && (next == Some(c) || (c == b't' && next == Some(b'c'))) {
            out.push(("っ".into(), None));
            i += 1;
            continue;
        }
        let rest = &s[i..];
        let (romaji, kana) = ROMAJI.iter().find(|(r, _)| rest.starts_with(r))?;
        out.push(((*kana).to_owned(), romaji.bytes().last()));
        i += romaji.len();
    }
    (!out.is_empty()).then_some(out)
}

pub struct Kana {
    pub hiragana: String,
    pub katakana: String,
    /// Katakana with a repeated vowel written as a long mark (コーヒー for
    /// "koohii").
    pub katakana_long: String,
}

/// Romaji as kana; `None` when the text is not romaji.
pub fn romaji_to_kana(text: &str) -> Option<Kana> {
    let units = romaji_units(text)?;
    let hiragana: String = units.iter().map(|(k, _)| k.as_str()).collect();
    let mut katakana_long = String::new();
    let mut last: Option<u8> = None;
    for (kana, v) in &units {
        let plain = ["あ", "い", "う", "え", "お"].iter().position(|p| p == kana);
        let repeats = match (plain, last) {
            (Some(p), Some(l)) => b"aiueo"[p] == l || (l == b'o' && p == 2),
            _ => false,
        };
        if repeats {
            katakana_long.push('ー');
        } else {
            katakana_long.push_str(&to_katakana(kana));
        }
        last = *v;
    }
    Some(Kana {
        katakana: to_katakana(&hiragana),
        hiragana,
        katakana_long,
    })
}

/// Romaji with wildcards: each stretch between `*` and `?` as kana.
fn romaji_pattern(text: &str) -> Option<Kana> {
    if !text.chars().any(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let mut out = Kana {
        hiragana: String::new(),
        katakana: String::new(),
        katakana_long: String::new(),
    };
    let mut piece = String::new();
    let flush = |piece: &mut String, out: &mut Kana| -> Option<()> {
        if !piece.is_empty() {
            let kana = romaji_to_kana(piece)?;
            out.hiragana.push_str(&kana.hiragana);
            out.katakana.push_str(&kana.katakana);
            out.katakana_long.push_str(&kana.katakana_long);
            piece.clear();
        }
        Some(())
    };
    for c in text.chars() {
        if is_wild(c) {
            flush(&mut piece, &mut out)?;
            for s in [&mut out.hiragana, &mut out.katakana, &mut out.katakana_long] {
                s.push(c);
            }
        } else if c != ' ' {
            piece.push(c);
        }
    }
    flush(&mut piece, &mut out)?;
    Some(out)
}

// -------------------------------------------------------------------- pinyin

/// Pinyin as letters without tones ("nihao", ü written v) and its tones in
/// order, 3 bits each (neutral tones left out). `None` when it is not pinyin.
pub fn pinyin_key(text: &str) -> Option<(String, u64)> {
    let mut letters = String::with_capacity(text.len());
    let mut tones = 0u64;
    let mut count = 0;
    let mut push_tone = |t: u64| {
        // 5 is Mandarin's neutral tone, so Jyutping's fifth goes unchecked too (W75, LANG-57).
        if matches!(t, 1..=4 | 6) && count < 21 {
            tones = tones * 8 + t;
            count += 1;
        }
    };
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let lower = c.to_lowercase().next().unwrap_or(c);
        let (base, tone) = match lower {
            'ā' => ('a', 1), 'á' => ('a', 2), 'ǎ' => ('a', 3), 'à' => ('a', 4),
            'ē' => ('e', 1), 'é' => ('e', 2), 'ě' => ('e', 3), 'è' => ('e', 4),
            'ī' => ('i', 1), 'í' => ('i', 2), 'ǐ' => ('i', 3), 'ì' => ('i', 4),
            'ō' => ('o', 1), 'ó' => ('o', 2), 'ǒ' => ('o', 3), 'ò' => ('o', 4),
            'ū' => ('u', 1), 'ú' => ('u', 2), 'ǔ' => ('u', 3), 'ù' => ('u', 4),
            'ǖ' => ('v', 1), 'ǘ' => ('v', 2), 'ǚ' => ('v', 3), 'ǜ' => ('v', 4),
            'ü' => ('v', 0),
            'u' if chars.peek() == Some(&':') => {
                chars.next();
                ('v', 0)
            }
            '0'..='6' => {
                push_tone(lower as u64 - '0' as u64);
                continue;
            }
            ' ' | '\'' | '’' | '-' | '·' | ',' => continue,
            c if c.is_ascii_lowercase() => (c, 0),
            _ => return None,
        };
        letters.push(base);
        if tone > 0 {
            push_tone(tone);
        }
    }
    (letters.chars().any(|c| matches!(c, 'a' | 'e' | 'i' | 'o' | 'u' | 'v'))).then_some((letters, tones))
}

/// A letter of pinyin without its tone mark (ü as v); `None` for anything else.
fn pinyin_letter(c: char) -> Option<char> {
    let lower = c.to_lowercase().next().unwrap_or(c);
    Some(match lower {
        'ā' | 'á' | 'ǎ' | 'à' => 'a',
        'ē' | 'é' | 'ě' | 'è' => 'e',
        'ī' | 'í' | 'ǐ' | 'ì' => 'i',
        'ō' | 'ó' | 'ǒ' | 'ò' => 'o',
        'ū' | 'ú' | 'ǔ' | 'ù' => 'u',
        'ǖ' | 'ǘ' | 'ǚ' | 'ǜ' | 'ü' => 'v',
        c if c.is_ascii_lowercase() => c,
        _ => return None,
    })
}

/// Pinyin of every entry, sorted, for Chinese.
struct PinyinIndex {
    text: String,
    /// (start in `text`, length, id), sorted by the letters.
    rows: Vec<(u32, u16, u32)>,
    /// Tones of each entry's reading by id - 1, as `pinyin_key` packs them.
    tones: Vec<u64>,
}

impl PinyinIndex {
    fn key(&self, row: &(u32, u16, u32)) -> &str {
        &self.text[row.0 as usize..row.0 as usize + row.1 as usize]
    }
}

// ------------------------------------------------------------- word index

/// What a search needs to know about every entry, built once per language.
pub struct WordIndex {
    /// Sort key per id - 1: frequency rank, then common words, names last.
    rank: Vec<u32>,
    /// Hash of the headword per id - 1.
    headword: Vec<u32>,
    pinyin: Option<PinyinIndex>,
    /// Built by the first pattern that starts with a wildcard.
    keys: OnceCell<KeyText>,
}

/// W65 (DICT-32): every index key, one per line. A pattern that starts with a wildcard has no place to
/// begin in the index, which then walks all of its keys byte by byte through the pattern; here only the
/// lines holding the pattern's longest piece of plain text are tested.
pub struct KeyText {
    text: String,
}

impl KeyText {
    pub fn build(pack: &DictionaryPack) -> Self {
        let mut text = String::new();
        pack.for_each_key(|key| {
            // Special keys (a kanji's entry) start with a control character.
            if key.first().is_some_and(|b| *b >= 0x20)
                && let Ok(key) = std::str::from_utf8(key)
            {
                text.push_str(key);
                text.push('\n');
            }
        });
        text.shrink_to_fit();
        Self { text }
    }

    pub fn size(&self) -> usize {
        self.text.len()
    }

    /// The keys a pattern matches whose longest literal is `literal`, in byte order, at most `limit`.
    pub fn for_each_match(&self, glob: &Glob, literal: &str, limit: usize, mut f: impl FnMut(&str)) {
        let bytes = self.text.as_bytes();
        let mut at = 0;
        let mut read = 0;
        while read < limit
            && let Some(hit) = self.text[at..].find(literal)
        {
            let hit = at + hit;
            let from = bytes[..hit].iter().rposition(|b| *b == b'\n').map_or(0, |n| n + 1);
            let to = bytes[hit..].iter().position(|b| *b == b'\n').map_or(bytes.len(), |n| hit + n);
            let key = &self.text[from..to];
            if glob.matches(key) {
                read += 1;
                f(key);
            }
            at = (to + 1).min(bytes.len());
        }
    }
}

/// Entries that are never search results: kanji entries (DICT-04) are the
/// character breakdown's.
fn hidden(entry: &Entry) -> bool {
    entry.pos.len() == 1 && entry.pos[0] == "kanji"
}

fn hash(s: &[u8]) -> u32 {
    // FNV-1a.
    let mut h: u32 = 0x811c_9dc5;
    for b in s {
        h ^= u32::from(*b);
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

fn rank_of(entry: &Entry, lang: &str) -> u32 {
    if hidden(entry) {
        return u32::MAX;
    }
    let freq = entry.freq.map_or(999_999, |f| f.min(999_999));
    let base = if lang == "ja" {
        // Japanese ranks are per written form, so a rare reading of a common
        // kanji (階 read はし) shares its rank: JMdict's own mark of common
        // words comes first.
        if entry.is_common() { freq } else { 1_000_000 + freq }
    } else {
        match entry.freq {
            Some(_) => freq,
            None if entry.is_common() => 1_000_000,
            None => 1_500_000,
        }
    };
    if entry.pos.iter().any(|p| p == "name") { base + 2_000_000 } else { base }
}

/// Whether an entry's tones (packed as `pinyin_key` does) start with `query`'s.
fn tones_start_with(entry: u64, query: u64) -> bool {
    let digits = |t: u64| (64 - t.leading_zeros()).div_ceil(3);
    let (n, m) = (digits(entry), digits(query));
    m <= n && entry >> (3 * (n - m)) == query
}

impl WordIndex {
    pub fn build(pack: &DictionaryPack, lang: &str) -> Self {
        let n = pack.entry_count() as usize;
        let mut rank = vec![u32::MAX; n];
        let mut headword = vec![0; n];
        let mut pinyin = matches!(lang, "zh" | "yue").then(|| PinyinIndex {
            text: String::new(),
            rows: Vec::with_capacity(n),
            tones: vec![0; n],
        });
        pack.for_each_entry(|e| {
            let at = e.id as usize - 1;
            if at >= n {
                return;
            }
            rank[at] = rank_of(&e, lang);
            headword[at] = hash(e.headword.as_bytes());
            if let (Some(p), Some(reading)) = (pinyin.as_mut(), e.reading.as_deref())
                && let Some((letters, tones)) = pinyin_key(reading)
                && letters.len() < u16::MAX as usize
            {
                p.rows.push((p.text.len() as u32, letters.len() as u16, e.id));
                p.text.push_str(&letters);
                p.tones[at] = tones;
            }
        });
        if let Some(p) = pinyin.as_mut() {
            let text = std::mem::take(&mut p.text);
            p.rows.sort_by(|a, b| {
                text[a.0 as usize..a.0 as usize + a.1 as usize].cmp(&text[b.0 as usize..b.0 as usize + b.1 as usize])
            });
            p.text = text;
        }
        Self { rank, headword, pinyin, keys: OnceCell::new() }
    }

    fn rank(&self, id: u32) -> u32 {
        self.rank.get(id as usize - 1).copied().unwrap_or(u32::MAX)
    }

    fn is_headword(&self, id: u32, key: &[u8]) -> bool {
        self.headword.get(id as usize - 1) == Some(&hash(key))
    }
}

// ------------------------------------------------------------- meanings

/// Separators in the gloss corpus: between entries, senses and glosses.
const ENTRY_SEP: char = '\u{1d}';
const SENSE_SEP: char = '\u{1e}';
const GLOSS_SEP: char = '\u{1f}';

/// Every meaning of a pack (or a gloss file) in lower case, in id order.
pub struct GlossCorpus {
    text: String,
    /// Byte offset of each entry's text, by id - 1, then the end.
    starts: Vec<u32>,
}

impl GlossCorpus {
    pub fn build(pack: &DictionaryPack) -> Self {
        let n = pack.entry_count() as usize;
        let mut text = String::new();
        let mut starts = Vec::with_capacity(n + 1);
        let mut next_id = 1;
        pack.for_each_entry(|e| {
            // Entries that did not decode keep an empty text.
            while next_id < e.id {
                starts.push(text.len() as u32);
                text.push(ENTRY_SEP);
                next_id += 1;
            }
            starts.push(text.len() as u32);
            text.push(ENTRY_SEP);
            next_id += 1;
            if hidden(&e) {
                return;
            }
            for sense in &e.senses {
                text.push(SENSE_SEP);
                for gloss in &sense.glosses {
                    text.push(GLOSS_SEP);
                    text.push_str(&gloss.to_lowercase());
                }
            }
        });
        while starts.len() < n {
            starts.push(text.len() as u32);
            text.push(ENTRY_SEP);
        }
        starts.push(text.len() as u32);
        Self { text, starts }
    }

    /// Bytes held, for the record.
    pub fn size(&self) -> usize {
        self.text.len() + self.starts.len() * 4
    }

    /// Each entry the query is found in, with its best tier and sense.
    fn find(&self, query: &str, mut f: impl FnMut(u32, u8, u32)) {
        if query.is_empty() {
            return;
        }
        let text = self.text.as_str();
        let mut matches = 0;
        let mut last: Option<(u32, u8)> = None;
        for (at, _) in text.match_indices(query) {
            matches += 1;
            if matches > MAX_MEANING_MATCHES {
                break;
            }
            let before = text[..at].chars().next_back();
            let after_at = at + query.len();
            let after = text[after_at..].chars().next();
            let word_start = before.is_none_or(|c| !c.is_alphanumeric());
            if !word_start {
                continue;
            }
            let word_end = after.is_none_or(|c| !c.is_alphanumeric());
            // A whole gloss, or one item of a list in a gloss ("dog, hound"); "to"
            // before a verb's meaning does not count ("to eat").
            let head = text[..at].strip_suffix("to ").unwrap_or(&text[..at]);
            let gloss_start = head.ends_with([SENSE_SEP, GLOSS_SEP]) || head.ends_with(", ") || head.ends_with("; ");
            let tail = &text[after_at..];
            let gloss_end = matches!(after, None | Some(ENTRY_SEP | SENSE_SEP | GLOSS_SEP)) || tail.starts_with(" (") || tail.starts_with(", ") || tail.starts_with("; ");
            let tier = if gloss_start && gloss_end {
                TIER_MEANING
            } else if word_end {
                TIER_MEANING_WORD
            } else {
                TIER_MEANING_START
            };
            let slot = self.starts.partition_point(|s| (*s as usize) <= at);
            if slot == 0 {
                continue;
            }
            let id = slot as u32;
            let start = self.starts[slot - 1] as usize;
            let sense = text[start..at].matches(SENSE_SEP).count().saturating_sub(1) as u32;
            // Matches of one entry come one after another: report its best.
            if let Some((last_id, last_tier)) = last
                && last_id == id
                && last_tier <= tier
            {
                continue;
            }
            last = Some((id, tier));
            f(id, tier, sense);
        }
    }
}

// ---------------------------------------------------------------- wildcards

/// A `*` and `?` pattern as an automaton over the index's bytes (UTF-8): `?`
/// is one character, `*` any run of them.
#[derive(Debug, Clone)]
pub struct Glob {
    tokens: Vec<GlobToken>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum GlobToken {
    Byte(u8),
    One,
    Any,
}

/// States of the pattern's NFA: bit `p` of `[k]` means "at token `p` once `k`
/// more continuation bytes of the current character have been read".
type GlobState = [u64; 4];

impl Glob {
    /// `None` when the pattern is too long for the automaton.
    pub fn new(pattern: &str) -> Option<Self> {
        let mut tokens = Vec::new();
        for c in pattern.chars() {
            match c {
                '*' => {
                    if tokens.last() != Some(&GlobToken::Any) {
                        tokens.push(GlobToken::Any);
                    }
                }
                '?' => tokens.push(GlobToken::One),
                c => {
                    let mut buf = [0; 4];
                    tokens.extend(c.encode_utf8(&mut buf).bytes().map(GlobToken::Byte));
                }
            }
        }
        (tokens.len() <= MAX_PATTERN).then_some(Self { tokens })
    }

    /// The literal text before the first wildcard.
    pub fn literal_prefix(&self) -> Vec<u8> {
        self.tokens
            .iter()
            .map_while(|t| if let GlobToken::Byte(b) = t { Some(*b) } else { None })
            .collect()
    }

    fn close(&self, mut state: GlobState) -> GlobState {
        // `*` also matches nothing: whoever stands before it stands after it too.
        for p in 0..self.tokens.len() {
            if state[0] & (1 << p) != 0 && self.tokens[p] == GlobToken::Any {
                state[0] |= 1 << (p + 1);
            }
        }
        state
    }

    /// Whether `text` matches the pattern as a whole.
    pub fn matches(&self, text: &str) -> bool {
        use fst::Automaton;
        let mut state = self.start();
        for b in text.bytes() {
            state = self.accept(&state, b);
            if !self.can_match(&state) {
                return false;
            }
        }
        self.is_match(&state)
    }
}

/// Continuation bytes after a UTF-8 lead byte.
fn continuation(lead: u8) -> usize {
    match lead {
        0xf0..=0xff => 3,
        0xe0..=0xef => 2,
        0xc0..=0xdf => 1,
        _ => 0,
    }
}

impl fst::Automaton for Glob {
    type State = GlobState;

    fn start(&self) -> GlobState {
        self.close([1, 0, 0, 0])
    }

    fn is_match(&self, state: &GlobState) -> bool {
        state[0] & (1 << self.tokens.len()) != 0
    }

    fn can_match(&self, state: &GlobState) -> bool {
        state.iter().any(|s| *s != 0)
    }

    fn accept(&self, state: &GlobState, byte: u8) -> GlobState {
        let mut next: GlobState = [0; 4];
        if (0x80..0xc0).contains(&byte) {
            // A continuation byte: characters part-way through move on.
            for k in 1..4 {
                next[k - 1] |= state[k];
            }
        }
        let k = continuation(byte);
        for p in 0..self.tokens.len() {
            if state[0] & (1 << p) == 0 {
                continue;
            }
            match self.tokens[p] {
                GlobToken::Byte(b) if b == byte => next[0] |= 1 << (p + 1),
                GlobToken::Byte(_) => {}
                // A continuation byte is never the start of a character.
                _ if (0x80..0xc0).contains(&byte) => {}
                GlobToken::One => next[k] |= 1 << (p + 1),
                GlobToken::Any => next[k] |= 1 << p,
            }
        }
        // States waiting for nothing more stand where they are, and after a `*`.
        let closed = self.close([next[0], 0, 0, 0]);
        next[0] = closed[0];
        next
    }
}

// ------------------------------------------------------------------- search

const TIER_EXACT: u8 = 0;
const TIER_MEANING: u8 = 1;
const TIER_PREFIX: u8 = 2;
const TIER_MEANING_WORD: u8 = 3;
const TIER_MEANING_START: u8 = 4;

#[derive(Debug, Clone)]
struct Candidate {
    tier: u8,
    /// 0 for the headword itself or the first sense, 1 otherwise.
    sub: u8,
    rank: u32,
    how: How,
    matched: String,
    sense: Option<u32>,
}

impl Candidate {
    fn order(&self, id: u32) -> (u8, u8, u32, usize, u32) {
        (self.tier, self.sub, self.rank, self.matched.len(), id)
    }
}

struct Collector<'a> {
    words: &'a WordIndex,
    found: HashMap<u32, Candidate>,
}

impl Collector<'_> {
    fn offer(&mut self, id: u32, candidate: Candidate) {
        if self.words.rank(id) == u32::MAX {
            return;
        }
        match self.found.get(&id) {
            Some(old) if old.order(id) <= candidate.order(id) => {}
            _ => {
                self.found.insert(id, candidate);
            }
        }
    }

    fn key_match(&mut self, key: &[u8], ids: &[u32], tier: u8, how: How) {
        // Special keys (a kanji's entry) start with a control character.
        if key.first().is_some_and(|b| *b < 0x20) {
            return;
        }
        let Ok(text) = std::str::from_utf8(key) else { return };
        for &id in ids {
            let candidate = Candidate {
                tier,
                sub: u8::from(!self.words.is_headword(id, key)),
                rank: self.words.rank(id),
                how,
                matched: text.to_owned(),
                sense: None,
            };
            self.offer(id, candidate);
        }
    }
}

/// Searches a pack. `meanings` is the corpus to search for meanings (the
/// learner's gloss file, or the pack's own), asked for only when the query
/// can be a meaning.
pub fn search<'c>(
    pack: &DictionaryPack,
    lang: &str,
    words: &WordIndex,
    meanings: impl FnOnce() -> Option<&'c GlossCorpus>,
    raw: &str,
    limit: usize,
) -> (Vec<(u32, How, String, bool, Option<u32>)>, usize, bool) {
    let query = normalize_query(raw);
    let wildcard = query.chars().any(is_wild);
    let mut c = Collector {
        words,
        found: HashMap::new(),
    };
    if query.is_empty() || query.chars().all(is_wild) {
        return (Vec::new(), 0, wildcard);
    }

    for (form, how) in written_forms(lang, &query) {
        if wildcard {
            let Some(glob) = Glob::new(&form) else { continue };
            // A pattern that starts with `*` is looked for in the text of all keys, by its longest piece of
            // plain text; one that starts with a letter or `?` leaves most of the index out by itself.
            let literal = form.split(is_wild).max_by_key(|l| l.len()).unwrap_or_default();
            let endless = form.chars().take_while(|c| is_wild(*c)).any(|c| c == '*');
            if endless && !literal.is_empty() {
                let keys = words.keys.get_or_init(|| KeyText::build(pack));
                keys.for_each_match(&glob, literal, MAX_KEYS, |key| c.key_match(key.as_bytes(), &pack.ids(key), TIER_EXACT, how));
            } else {
                pack.for_each_match(glob, MAX_KEYS, |key, ids| c.key_match(key, ids, TIER_EXACT, how));
            }
        } else {
            let prefix = fst::Automaton::starts_with(fst::automaton::Str::new(&form));
            pack.for_each_match(prefix, MAX_KEYS, |key, ids| {
                let tier = if key == form.as_bytes() { TIER_EXACT } else { TIER_PREFIX };
                c.key_match(key, ids, tier, how);
            });
        }
    }

    if let Some(pinyin) = &words.pinyin {
        pinyin_search(pinyin, &query, wildcard, &mut c);
    }

    if let Some(q) = meaning_query(lang, &query)
        && let Some(corpus) = meanings()
    {
        corpus.find(&q, |id, tier, sense| {
            let candidate = Candidate {
                tier,
                sub: u8::from(sense > 0),
                rank: words.rank(id),
                how: How::Meaning,
                matched: q.clone(),
                sense: Some(sense),
            };
            c.offer(id, candidate);
        });
    }

    let total = c.found.len();
    let mut found: Vec<(u32, Candidate)> = c.found.into_iter().collect();
    found.sort_by(|(a, x), (b, y)| x.order(*a).cmp(&y.order(*b)));
    found.truncate(limit.clamp(1, MAX_LIMIT));
    let hits = found
        .into_iter()
        .map(|(id, cand)| (id, cand.how, cand.matched, cand.tier == TIER_EXACT || cand.tier == TIER_MEANING, cand.sense))
        .collect();
    (hits, total, wildcard)
}

fn pinyin_search(index: &PinyinIndex, query: &str, wildcard: bool, c: &mut Collector) {
    let plain: String = query.chars().filter(|ch| !is_wild(*ch)).collect();
    let Some((letters, tones)) = pinyin_key(&plain) else { return };
    let tone_ok = |id: u32| tones == 0 || index.tones.get(id as usize - 1).is_some_and(|t| tones_start_with(*t, tones));
    let mut offer = |row: &(u32, u16, u32), tier: u8| {
        let id = row.2;
        if !tone_ok(id) {
            return;
        }
        let candidate = Candidate {
            tier,
            sub: 0,
            rank: c.words.rank(id),
            how: How::Pinyin,
            matched: index.key(row).to_owned(),
            sense: None,
        };
        c.offer(id, candidate);
    };
    if wildcard {
        // The pattern over the letters, tones aside.
        let mut pattern = String::new();
        for ch in query.chars() {
            if is_wild(ch) {
                pattern.push(ch);
            } else if let Some(letter) = pinyin_letter(ch) {
                pattern.push(letter);
            } else if !(ch.is_ascii_digit() || matches!(ch, ' ' | '\'' | '’' | '-' | ':')) {
                return;
            }
        }
        let Some(glob) = Glob::new(&pattern) else { return };
        let prefix = String::from_utf8(glob.literal_prefix()).unwrap_or_default();
        let from = index.rows.partition_point(|r| index.key(r) < prefix.as_str());
        for row in index.rows[from..].iter().take_while(|r| index.key(r).starts_with(prefix.as_str())).take(MAX_KEYS * 2) {
            if glob.matches(index.key(row)) {
                offer(row, TIER_EXACT);
            }
        }
        return;
    }
    let from = index.rows.partition_point(|r| index.key(r) < letters.as_str());
    for row in index.rows[from..].iter().take_while(|r| index.key(r).starts_with(letters.as_str())).take(MAX_KEYS) {
        let tier = if index.key(row) == letters { TIER_EXACT } else { TIER_PREFIX };
        offer(row, tier);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn romaji_becomes_kana() {
        let k = |s: &str| romaji_to_kana(s).map(|k| k.hiragana);
        assert_eq!(k("taberu").as_deref(), Some("たべる"));
        assert_eq!(k("konnichiha").as_deref(), Some("こんにちは"));
        assert_eq!(k("kitte").as_deref(), Some("きって"));
        assert_eq!(k("matcha").as_deref(), Some("まっちゃ"));
        assert_eq!(k("shinbun").as_deref(), Some("しんぶん"));
        assert_eq!(k("hon'ya").as_deref(), Some("ほんや"));
        assert_eq!(k("honn").as_deref(), Some("ほん"));
        assert_eq!(k("kyou").as_deref(), Some("きょう"));
        assert_eq!(k("tōkyō").as_deref(), Some("とうきょう"));
        assert_eq!(k("tsukue").as_deref(), Some("つくえ"));
        assert_eq!(k("dog!"), None);
        assert_eq!(k("xyz"), None);
        assert_eq!(romaji_to_kana("koohii").unwrap().katakana_long, "コーヒー");
        assert_eq!(romaji_to_kana("koohii").unwrap().katakana, "コオヒイ");
        assert_eq!(romaji_pattern("tabe*").unwrap().hiragana, "たべ*");
    }

    #[test]
    fn pinyin_keys_with_and_without_tones() {
        assert_eq!(pinyin_key("ni3 hao3"), pinyin_key("nǐhǎo"));
        assert_eq!(pinyin_key("ni3 hao3").unwrap().0, "nihao");
        assert_eq!(pinyin_key("nihao").unwrap().1, 0);
        assert_eq!(pinyin_key("Bei3 jing1").unwrap(), ("beijing".into(), 3 * 8 + 1));
        assert_eq!(pinyin_key("lu:4"), pinyin_key("lǜ"));
        assert_eq!(pinyin_key("lü").unwrap().0, "lv");
        // The neutral tone is left out, so "shen2me" finds "shen2 me5".
        assert_eq!(pinyin_key("shen2 me5"), pinyin_key("shen2me"));
        assert_eq!(pinyin_key("m4 goi1").unwrap(), ("mgoi".into(), 4 * 8 + 1)); // Jyutping
        assert_eq!(pinyin_key("sap6").unwrap().1, 6);
        assert_eq!(pinyin_key("你好"), None);
        assert_eq!(pinyin_key("123"), None);
    }

    #[test]
    fn globs_match_whole_text_by_character() {
        let g = |p: &str, t: &str| Glob::new(p).unwrap().matches(t);
        assert!(g("た*る", "たべる"));
        assert!(g("た*る", "たる"));
        assert!(!g("た*る", "たべた"));
        assert!(g("た?る", "たべる"));
        assert!(!g("た?る", "たる"));
        assert!(!g("た?る", "たべべる"));
        assert!(g("*hund", "Haushund"));
        assert!(g("h?nd", "hand"));
        assert!(g("h?nd", "händ"));
        assert!(!g("h?nd", "haand"));
        assert!(g("**", ""));
        assert_eq!(Glob::new("ab*c").unwrap().literal_prefix(), b"ab");
    }

    #[test]
    fn patterns_that_start_with_a_wildcard_scan_the_keys() {
        let keys = KeyText {
            text: "たべもの\nたべる\n食べ食べる\n食べる\n飲食べ\n".into(),
        };
        let find = |pattern: &str, literal: &str, limit: usize| {
            let mut out = Vec::new();
            keys.for_each_match(&Glob::new(pattern).unwrap(), literal, limit, |k| out.push(k.to_owned()));
            out
        };
        assert_eq!(find("*べる", "べる", 9), ["たべる", "食べ食べる", "食べる"]);
        assert_eq!(find("?べる", "べる", 9), ["たべる", "食べる"]);
        assert_eq!(find("*食べ", "食べ", 9), ["飲食べ"]);
        assert_eq!(find("*食べ*", "食べ", 2), ["食べ食べる", "食べる"]);
        assert!(find("*無い", "無い", 9).is_empty());
    }

    #[test]
    fn glob_walks_an_index() {
        use fst::{IntoStreamer, Streamer};
        let map = fst::Map::from_iter([("たべもの", 1), ("たべる", 2), ("たる", 3), ("のむ", 4)]).unwrap();
        let mut stream = map.search(Glob::new("た*る").unwrap()).into_stream();
        let mut keys = Vec::new();
        while let Some((k, _)) = stream.next() {
            keys.push(String::from_utf8(k.to_vec()).unwrap());
        }
        assert_eq!(keys, ["たべる", "たる"]);
    }

    #[test]
    fn forms_per_language() {
        let forms = |lang: &str, q: &str| written_forms(lang, q).into_iter().map(|(f, _)| f).collect::<Vec<_>>();
        assert_eq!(forms("de", "hund"), ["hund", "Hund"]);
        // W60 (LANG-26): older and Swiss spellings, and umlauts written out.
        assert_eq!(forms("de", "daß"), ["daß", "Daß", "Dass", "dass"]);
        assert!(forms("de", "strasse").contains(&"Straße".to_owned()));
        assert!(forms("de", "schoen").contains(&"schön".to_owned()));
        assert_eq!(forms("ja", "taberu"), ["taberu", "たべる", "タベル"]);
        assert_eq!(forms("ja", "コーヒー"), ["コーヒー", "こーひー"]);
        assert_eq!(forms("zh", "你好"), ["你好"]);
        assert_eq!(meaning_query("ja", "いぬ"), None);
        assert_eq!(meaning_query("ja", "Dog").as_deref(), Some("dog"));
        assert_eq!(meaning_query("de", "d*g"), None);
        assert_eq!(normalize_query("  ｄｏｇ　 house "), "dog house");
    }
}
