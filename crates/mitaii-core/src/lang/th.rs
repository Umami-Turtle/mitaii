//! W62 (LANG-63): Thai. Words are found with the frequency of each
//! word, not only by length; compounds show their parts; the particles that
//! close a sentence say what they do; every syllable has its tone, from the
//! dictionary's romanisation, or worked out from the letters where the
//! spelling leaves no choice.

use super::Token;
use super::context::Candidate;
use super::deep::{Place, part, plain};
use super::generic;
use crate::dict::{Entry, Found, InfoValue, short_gloss};
use unicode_segmentation::UnicodeSegmentation;

const CODE: &str = "th";

// ----------------------------------------------------------------- words

/// Longest word tried, in grapheme clusters.
const LONGEST: usize = 24;

/// Splits the line's Thai into words: of all the ways to cut it, the one
/// whose words are likeliest together. Without ranks in the pack it falls
/// back to the fewest words (`generic::split_unspaced`).
pub(crate) fn split(tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    let mut run: Vec<Token> = Vec::new();
    let thai = |t: &Token| t.is_word && t.text.chars().next().is_some_and(|c| matches!(c, '\u{0E01}'..='\u{0E4E}'));
    let flush = |run: &mut Vec<Token>, out: &mut Vec<Token>| {
        if run.is_empty() {
            return;
        }
        let text: String = run.iter().map(|t| t.text.as_str()).collect();
        match cut(&text, found) {
            Some(words) => {
                let mut start = run[0].start;
                for w in words {
                    let t = Token::new(&w, start, w.chars().any(char::is_alphabetic));
                    start = t.end;
                    out.push(t);
                }
                run.clear();
            }
            None => out.extend(generic::split_unspaced(CODE, std::mem::take(run), found)),
        }
    };
    for t in tokens {
        if thai(&t) {
            run.push(t);
        } else {
            flush(&mut run, &mut out);
            out.push(t);
        }
    }
    flush(&mut run, &mut out);
    out
}

/// How unlikely a word is, in nats, from its rank.
fn weight(e: &[std::rc::Rc<Entry>]) -> Option<f32> {
    let rank = e.iter().filter_map(|e| e.freq).min();
    // A whole sentence of the phrase book ("คุณชื่ออะไรคะ") is an expression of its words, not a word.
    let sentence = rank.is_none() && !e.is_empty() && e.iter().all(|e| matches!(e.first_pos(), "phrase" | "proverb"));
    (!e.is_empty()).then(|| rank.map_or(if sentence { 60.0 } else { 15.0 }, |r| (r as f32 + 1.0).ln() + 2.3))
}

fn cut(text: &str, found: &Found) -> Option<Vec<String>> {
    let g: Vec<&str> = text.graphemes(true).collect();
    let n = g.len();
    let can_cut = |i: usize| i == 0 || i == n || (!generic::binds_next(g[i - 1]) && !generic::binds_previous(g[i]) && !silent(g[i]));
    // best[i]: the cost of the first i clusters, where the last piece starts, whether it is a word.
    let mut best: Vec<Option<(f32, usize, bool)>> = vec![None; n + 1];
    best[0] = Some((0.0, 0, true));
    let mut ranked = false;
    for i in 0..n {
        let Some((cost, _, known)) = best[i] else { continue };
        let mut consider = |to: usize, c: f32, word: bool| {
            if best[to].is_none_or(|(b, _, _)| c < b) {
                best[to] = Some((c, i, word));
            }
        };
        // A letter of a word the dictionary lacks; starting one costs more than going on.
        consider(i + 1, cost + if known { 19.0 } else { 6.0 }, false);
        if !can_cut(i) {
            continue;
        }
        let mut piece = String::new();
        for len in 1..=(n - i).min(LONGEST) {
            piece.push_str(g[i + len - 1]);
            if !can_cut(i + len) {
                continue;
            }
            let entries = found.get(&piece);
            if let Some(w) = weight(&entries) {
                ranked |= entries.iter().any(|e| e.freq.is_some());
                // One letter is hardly ever a word; most such entries are names of letters.
                let letter = if len == 1 && piece.chars().count() == 1 && piece != "ณ" { 40.0 } else { 0.0 };
                consider(i + len, cost + w + letter, true);
            }
        }
    }
    if !ranked {
        return None;
    }
    let mut pieces: Vec<(usize, usize, bool)> = Vec::new();
    let mut at = n;
    while at > 0 {
        let (_, from, word) = best[at]?;
        pieces.push((from, at, word));
        at = from;
    }
    pieces.reverse();
    let mut out: Vec<(String, bool)> = Vec::new();
    for (from, to, word) in pieces {
        let text = g[from..to].concat();
        match out.last_mut() {
            Some((last, false)) if !word => last.push_str(&text),
            _ => out.push((text, word)),
        }
    }
    Some(out.into_iter().map(|(t, _)| t).collect())
}

/// A letter with the mark that silences it belongs to the word before.
fn silent(cluster: &str) -> bool {
    cluster.ends_with('\u{0E4C}')
}

// ------------------------------------------------------------- particles

/// Particles that close a sentence or a phrase, and what they do. The
/// extension has the words for the codes.
const PARTICLES: &[(&str, &str)] = &[
    ("ครับ", "polite.m"), ("คับ", "polite.m"), ("ครับผม", "polite.m"), ("ฮะ", "polite.m"), ("ค่ะ", "polite.f"), ("คะ", "polite.f.q"), ("ขา", "polite.f"),
    ("จ้ะ", "polite.close"), ("จ๊ะ", "polite.close"), ("จ้า", "polite.close"), ("นะ", "soften"), ("น่ะ", "stress"), ("นะคะ", "polite.f.soften"), ("นะครับ", "polite.m.soften"),
    ("สิ", "urge"), ("ซิ", "urge"), ("ซี", "urge"), ("ล่ะ", "about"), ("ละ", "now"), ("หรอก", "contradict"), ("ไหม", "q"), ("มั้ย", "q"), ("หรือ", "q.sure"), ("เหรอ", "q.sure"), ("หรอ", "q.sure"),
    ("เลย", "atall"), ("เถอะ", "lets"), ("เถิด", "lets"), ("หน่อย", "please"), ("ด้วย", "too"), ("ว่ะ", "rough"), ("วะ", "rough"), ("โว้ย", "rough"), ("แหละ", "exactly"), ("หว่า", "wonder"), ("เนอะ", "agree"), ("เนี่ย", "stress"),
    ("แล้ว", "already"), ("กำลัง", "going"), ("จะ", "will"), ("เคย", "ever"), ("ได้", "can"), ("อยู่", "still"),
];

pub(crate) fn candidates(text: &str, found: &Found) -> Vec<Candidate> {
    let mut out = plain(CODE, text, Place::default(), found);
    let particle = PARTICLES.iter().find(|(p, _)| *p == text).map(|(_, code)| *code);
    for c in &mut out {
        let Some(e) = c.entry.clone() else { continue };
        if let Some(code) = particle.filter(|_| matches!(e.first_pos(), "particle" | "adv" | "intj")) {
            c.form = vec![format!("part.{code}")];
        }
        if let Some(parts) = found.grammar().and_then(|g| g.fact(e.id, "parts")) {
            let parts: Vec<_> = parts
                .split('+')
                .map(|p| {
                    let entry = best(found, p);
                    part(p, entry.as_ref().map(|e| short_gloss(e, 40)).as_deref(), None, entry.as_ref())
                })
                .collect();
            if parts.len() > 1 {
                c.parts = Some(parts);
            }
        }
    }
    out
}

/// The commonest entry written as `text`; letters and syllables aside.
fn best(found: &Found, text: &str) -> Option<std::rc::Rc<Entry>> {
    let all = found.get(text);
    all.iter().filter(|e| !matches!(e.first_pos(), "character" | "symbol" | "name")).min_by_key(|e| (e.headword != text, e.freq.unwrap_or(u32::MAX))).cloned()
}

// ----------------------------------------------------------------- tones

/// Tone numbers, chosen so that the colours of the Chinese tones mean the
/// same here: 1 high, 2 rising, 3 low, 4 falling, 5 the middle tone, which
/// keeps the line's colour.
fn tone(syllable: &str) -> u8 {
    use unicode_normalization_marks::{ACUTE, CARON, CIRCUMFLEX, GRAVE};
    let has = |mark: char, letters: &str| syllable.chars().any(|c| c == mark || letters.contains(c));
    if has(ACUTE, "áéíóúÁ") {
        1
    } else if has(CARON, "ǎěǐǒǔ") {
        2
    } else if has(GRAVE, "àèìòù") {
        3
    } else if has(CIRCUMFLEX, "âêîôû") {
        4
    } else {
        5
    }
}

mod unicode_normalization_marks {
    pub const GRAVE: char = '\u{0300}';
    pub const ACUTE: char = '\u{0301}';
    pub const CIRCUMFLEX: char = '\u{0302}';
    pub const CARON: char = '\u{030C}';
}

/// The last touches to a chosen word: its romanisation where the dictionary
/// has none, the tone of each syllable, and where the syllables begin
/// (`marked`: "ส·วัส·ดี").
pub(crate) fn finish(t: &mut Token, entry: Option<&Entry>) {
    let mut cuts = entry.and_then(|e| match e.info.as_ref()?.get("syllables")? {
        InfoValue::One(s) => Some(s.clone()),
        InfoValue::Many(_) => None,
    });
    if t.roman.is_none()
        && let Some(syllables) = spell(&t.text)
    {
        t.roman = Some(syllables.iter().map(|(_, r)| r.as_str()).collect::<Vec<_>>().join("-"));
        cuts = Some(syllables.iter().map(|(s, _)| s.as_str()).collect::<Vec<_>>().join("·"));
    }
    let Some(roman) = &t.roman else { return };
    let tones: Vec<u8> = roman.split(['-', ' ']).filter(|s| !s.is_empty()).map(tone).collect();
    let cuts = cuts.or_else(|| (tones.len() == 1).then(|| t.text.clone()));
    if let Some(cuts) = cuts.filter(|c| c.split('·').count() == tones.len() && c.replace('·', "") == t.text) {
        t.tones = Some(tones);
        t.marked = (cuts != t.text).then_some(cuts);
    }
}

// -------------------------------------------------------------- spelling

/// Consonants: letter, sound at the start, sound at the end, class ('m'
/// middle, 'h' high, 'l' low).
const CONSONANTS: &[(char, &str, &str, char)] = &[
    ('ก', "g", "k", 'm'), ('ข', "k", "k", 'h'), ('ค', "k", "k", 'l'), ('ฆ', "k", "k", 'l'), ('ง', "ng", "ng", 'l'), ('จ', "j", "t", 'm'), ('ฉ', "ch", "", 'h'), ('ช', "ch", "t", 'l'), ('ซ', "s", "t", 'l'),
    ('ญ', "y", "n", 'l'), ('ฎ', "d", "t", 'm'), ('ฏ', "dt", "t", 'm'), ('ฐ', "t", "t", 'h'), ('ณ', "n", "n", 'l'), ('ด', "d", "t", 'm'), ('ต', "dt", "t", 'm'), ('ถ', "t", "t", 'h'), ('ท', "t", "t", 'l'), ('ธ', "t", "t", 'l'),
    ('น', "n", "n", 'l'), ('บ', "b", "p", 'm'), ('ป', "bp", "p", 'm'), ('ผ', "p", "", 'h'), ('ฝ', "f", "", 'h'), ('พ', "p", "p", 'l'), ('ฟ', "f", "p", 'l'), ('ภ', "p", "p", 'l'), ('ม', "m", "m", 'l'),
    ('ย', "y", "i", 'l'), ('ร', "r", "n", 'l'), ('ล', "l", "n", 'l'), ('ว', "w", "o", 'l'), ('ศ', "s", "t", 'h'), ('ษ', "s", "t", 'h'), ('ส', "s", "t", 'h'), ('ห', "h", "", 'h'), ('ฬ', "l", "n", 'l'), ('อ', "", "", 'm'), ('ฮ', "h", "", 'l'),
];

fn consonant(c: char) -> Option<(&'static str, &'static str, char)> {
    CONSONANTS.iter().find(|x| x.0 == c).map(|x| (x.1, x.2, x.3))
}

/// Vowel patterns: what stands before the consonant, above or below it, and
/// after it (`F` a final consonant), the sound (`F` where the final goes),
/// and whether it is long.
const VOWELS: &[(&str, &str, &str, &str, bool)] = &[
    ("", "", "ะ", "a", false), ("", "ั", "F", "aF", false), ("", "ั", "ว", "ua", true), ("", "", "า", "aa", true), ("", "", "าF", "aaF", true), ("", "", "ำ", "am", false),
    ("", "ิ", "", "i", false), ("", "ิ", "F", "iF", false), ("", "ี", "", "ii", true), ("", "ี", "F", "iiF", true), ("", "ึ", "", "ʉ", false), ("", "ึ", "F", "ʉF", false), ("", "ื", "อ", "ʉʉ", true), ("", "ื", "F", "ʉʉF", true),
    ("", "ุ", "", "u", false), ("", "ุ", "F", "uF", false), ("", "ู", "", "uu", true), ("", "ู", "F", "uuF", true),
    ("เ", "", "", "ee", true), ("เ", "", "F", "eeF", true), ("เ", "็", "F", "eF", false), ("เ", "", "ะ", "e", false),
    ("แ", "", "", "ɛɛ", true), ("แ", "", "F", "ɛɛF", true), ("แ", "็", "F", "ɛF", false), ("แ", "", "ะ", "ɛ", false),
    ("โ", "", "", "oo", true), ("โ", "", "F", "ooF", true), ("โ", "", "ะ", "o", false),
    ("ไ", "", "", "ai", false), ("ใ", "", "", "ai", false), ("เ", "", "า", "ao", false), ("เ", "", "าะ", "ɔ", false),
    ("เ", "ี", "ย", "iia", true), ("เ", "ี", "ยF", "iiaF", true), ("เ", "ื", "อ", "ʉʉa", true), ("เ", "ื", "อF", "ʉʉaF", true),
    ("เ", "", "อ", "əə", true), ("เ", "", "อF", "əəF", true), ("เ", "ิ", "F", "əəF", true), ("เ", "", "ย", "əəi", true), ("เ", "", "อะ", "ə", false),
    ("", "", "อ", "ɔɔ", true), ("", "", "อF", "ɔɔF", true), ("", "", "วF", "uuaF", true),
];

/// Letters that start a syllable together.
const CLUSTERS: &[&str] = &["กร", "กล", "กว", "ขร", "ขล", "ขว", "คร", "คล", "คว", "ปร", "ปล", "พร", "พล", "ผล", "ตร"];

/// The syllables of a word the dictionary lacks, with their sounds, when the
/// letters allow only one reading: every syllable has a written vowel, and
/// no other cut works. `None` whenever there is a doubt (an unwritten vowel,
/// a silent letter): wrong tones are worse than none.
pub(crate) fn spell(word: &str) -> Option<Vec<(String, String)>> {
    let letters: Vec<char> = word.chars().collect();
    if letters.is_empty() || letters.len() > 24 || !letters.iter().all(|c| matches!(c, '\u{0E01}'..='\u{0E4B}')) {
        return None;
    }
    // Letters of words from Pali, Sanskrit and English, whose syllables and
    // tones the letters do not tell.
    if letters.iter().any(|c| "ฆฌญฎฏฐฑฒณธภศษฬฤฟฮฃฅ".contains(*c)) {
        return None;
    }
    let mut all: Vec<Vec<(String, String)>> = Vec::new();
    cuts(&letters, 0, &mut Vec::new(), &mut all)?;
    // Longer ones are nearly all names and loans, said with tones of their own.
    (all.len() == 1 && all[0].len() <= 2).then(|| all.remove(0))
}

fn cuts(letters: &[char], at: usize, so_far: &mut Vec<(String, String)>, all: &mut Vec<Vec<(String, String)>>) -> Option<()> {
    if all.len() > 1 {
        return None;
    }
    if at == letters.len() {
        all.push(so_far.clone());
        return Some(());
    }
    for (len, sound) in syllables(&letters[at..])? {
        so_far.push((letters[at..at + len].iter().collect(), sound));
        cuts(letters, at + len, so_far, all)?;
        so_far.pop();
    }
    Some(())
}

fn is_tone(c: char) -> bool {
    matches!(c, '\u{0E48}'..='\u{0E4B}')
}

/// Every syllable `rest` can start with: its length in letters and its sound.
fn syllables(rest: &[char]) -> Option<Vec<(usize, String)>> {
    let mut out = Vec::new();
    let mut doubtful = false;
    for (before, on, after, sound, long) in VOWELS {
        let before: Vec<char> = before.chars().collect();
        if !rest.starts_with(&before) {
            continue;
        }
        let start = before.len();
        // The consonants at the start: one, a cluster, or a silent ห or อ before a low one.
        for count in 1..=2usize {
            let Some(first) = rest.get(start).and_then(|c| consonant(*c)) else { continue };
            let head: String = rest[start..].iter().take(count).collect();
            let (sounds, class) = match count {
                1 => (first.0.to_owned(), first.2),
                _ => {
                    let Some(second) = rest.get(start + 1).and_then(|c| consonant(*c)) else { continue };
                    if CLUSTERS.contains(&head.as_str()) {
                        (format!("{}{}", first.0, second.0), first.2)
                    } else if head.starts_with('ห') && "งญนมยรลว".contains(rest[start + 1]) {
                        (second.0.to_owned(), 'h')
                    } else {
                        continue;
                    }
                }
            };
            let mut at = start + count;
            let mut mark = None;
            // Vowel sign and tone mark, in either order.
            let mut signs = on.chars();
            if let Some(sign) = signs.next() {
                if rest.get(at) != Some(&sign) {
                    continue;
                }
                at += 1;
            }
            if let Some(c) = rest.get(at).filter(|c| is_tone(**c)) {
                mark = Some(*c);
                at += 1;
            }
            let mut last = "";
            let mut fits = true;
            for a in after.chars() {
                match (a, rest.get(at)) {
                    ('F', Some(c)) => match consonant(*c) {
                        Some((_, end, _)) if !end.is_empty() => {
                            last = end;
                            at += 1;
                        }
                        _ => fits = false,
                    },
                    (a, Some(c)) if a == *c => at += 1,
                    _ => fits = false,
                }
                if !fits {
                    break;
                }
            }
            // What follows must be able to start a syllable.
            if !fits || rest.get(at).is_some_and(|c| consonant(*c).is_none() && !matches!(c, '\u{0E40}'..='\u{0E44}')) {
                continue;
            }
            // ต้อง is short and น้อย long, both written alike: only the dictionary knows.
            let shortens = mark.is_some() && (matches!(*sound, "ɔɔF" | "ɛɛF" | "eeF" | "am" | "ai" | "ao" | "əəF" | "əə"));
            let glides = matches!(*sound, "ɔɔF" | "ɛɛF" | "uuaF") && matches!(last, "i" | "o");
            // Native words end on these letters only; others are learned or borrowed.
            let borrowed = !last.is_empty() && !"กบดงนมยว".contains(rest[at - 1]);
            if shortens || glides || borrowed {
                doubtful = true;
            }
            let dead = matches!(last, "k" | "t" | "p") || (last.is_empty() && !long && !matches!(*sound, "am" | "ai" | "ao"));
            let Some(tone) = tone_of(class, mark, dead, *long) else { continue };
            out.push((at, format!("{sounds}{}", accent(&vowel(sound, last), tone))));
        }
    }
    (!doubtful).then_some(out)
}

/// The vowel with its final consonant as Wiktionary's Paiboon scheme has it.
fn vowel(sound: &str, last: &str) -> String {
    match (sound, last) {
        ("iF", "o") => "iu".into(),
        ("əəF", "i") => "əəi".into(),
        ("iiaF", "o") => "iao".into(),
        ("ʉʉaF", "i") => "ʉai".into(),
        _ => sound.replace('F', last),
    }
}

/// 1 high, 2 rising, 3 low, 4 falling, 5 middle, by the spelling rules.
fn tone_of(class: char, mark: Option<char>, dead: bool, long: bool) -> Option<u8> {
    Some(match (class, mark) {
        ('m', None) => if dead { 3 } else { 5 },
        ('h', None) => if dead { 3 } else { 2 },
        ('l', None) => match (dead, long) {
            (false, _) => 5,
            (true, true) => 4,
            (true, false) => 1,
        },
        ('m' | 'h', Some('\u{0E48}')) => 3,
        ('l', Some('\u{0E48}')) => 4,
        ('m' | 'h', Some('\u{0E49}')) => 4,
        ('l', Some('\u{0E49}')) => 1,
        ('m', Some('\u{0E4A}')) => 1,
        ('m', Some('\u{0E4B}')) => 2,
        _ => return None,
    })
}

/// Puts the tone's mark on the first vowel letter.
fn accent(syllable: &str, tone: u8) -> String {
    let mark = match tone {
        1 => '\u{0301}',
        2 => '\u{030C}',
        3 => '\u{0300}',
        4 => '\u{0302}',
        _ => return syllable.to_owned(),
    };
    let mut out = String::new();
    let mut done = false;
    for c in syllable.chars() {
        out.push(c);
        if !done && "aeiouɛɔəʉ".contains(c) {
            out.push(mark);
            done = true;
        }
    }
    icu_normalizer::ComposingNormalizerBorrowed::new_nfc().normalize(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Info, MemoryDictionary};
    use crate::test_support::entry;

    fn ranked(id: u32, word: &str, pos: &str, rank: u32) -> Entry {
        Entry { freq: Some(rank), ..entry(id, word, pos, "x") }
    }

    #[test]
    fn cuts_where_the_words_are_likeliest() {
        // ตากลม: ตาก + ลม "dry in the wind" or ตา + กลม "round eyes".
        let dict = MemoryDictionary::new([ranked(1, "ตาก", "verb", 9000), ranked(2, "ลม", "noun", 900), ranked(3, "ตา", "noun", 300), ranked(4, "กลม", "adj", 2500)]);
        let words = |text: &str, dict: &MemoryDictionary| cut(text, &Found::new(dict)).unwrap();
        assert_eq!(words("ตากลม", &dict), ["ตา", "กลม"]);
        // Letters the dictionary does not know stay together, silenced ones too.
        let dict = MemoryDictionary::new([ranked(1, "เขา", "pron", 9), ranked(2, "ชื่อ", "noun", 90)]);
        assert_eq!(words("เขาชื่อจอห์น", &dict), ["เขา", "ชื่อ", "จอห์น"]);
        let plain = MemoryDictionary::new([entry(1, "เขา", "pron", "he")]);
        assert!(cut("เขา", &Found::new(&plain)).is_none());
    }

    #[test]
    fn spells_only_what_leaves_no_choice() {
        let roman = |w: &str| spell(w).map(|s| s.into_iter().map(|(_, r)| r).collect::<Vec<_>>().join("-"));
        for (word, sound) in [("ปลา", "bplaa"), ("เสือ", "sʉ̌ʉa"), ("เดิน", "dəən"), ("แข็ง", "kɛ̌ng"), ("เดียว", "diao")] {
            assert_eq!(roman(word).as_deref(), Some(sound), "{word}");
        }
        // Unwritten vowels and silent letters: no guess.
        for word in ["ขนม", "ถนน", "จอห์น", "สวัสดี", "ต้อง", "ใต้", "เอกสาร"] {
            assert_eq!(roman(word), None, "{word}");
        }
    }

    #[test]
    fn gives_each_syllable_its_tone() {
        let mut hello = entry(1, "สวัสดี", "intj", "hello");
        hello.info = Some(Info(vec![("roman".into(), InfoValue::One("sà-wàt-dii".into())), ("syllables".into(), InfoValue::One("ส·วัส·ดี".into()))]));
        let mut t = Token { roman: Some("sà-wàt-dii".into()), ..Token::new("สวัสดี", 0, true) };
        finish(&mut t, Some(&hello));
        assert_eq!(t.tones, Some(vec![3, 3, 5]));
        assert_eq!(t.marked.as_deref(), Some("ส·วัส·ดี"));
        // The same through the whole analysis, where the entry's romanisation once got lost.
        let dict = crate::dict::MemoryDictionary::new([hello]);
        let t = super::super::deep::analyze(CODE, &["สวัสดี"], &Found::new(&dict)).remove(0).remove(0);
        assert_eq!((t.roman.as_deref(), t.tones, t.marked.as_deref()), (Some("sà-wàt-dii"), Some(vec![3, 3, 5]), Some("ส·วัส·ดี")));
        // One syllable needs no cuts; a word that does not line up gets none.
        let mut t = Token { roman: Some("mâi".into()), ..Token::new("ไม่", 0, true) };
        finish(&mut t, None);
        assert_eq!((t.tones, t.marked), (Some(vec![4]), None));
        let mut t = Token { roman: Some("kà-nǒm".into()), ..Token::new("ขนม", 0, true) };
        finish(&mut t, None);
        assert_eq!(t.tones, None);
    }

    /// Against the dictionary's own romanisation: `TH_ROMAN=words.tsv cargo test -- --ignored thai_spelling`.
    #[test]
    #[ignore = "needs a word list"]
    fn thai_spelling_agrees_with_the_dictionary() {
        let text = std::fs::read_to_string(std::env::var("TH_ROMAN").unwrap()).unwrap();
        let (mut said, mut right, mut all) = (0, 0, 0);
        for line in text.lines() {
            let Some((word, roman)) = line.split_once('\t') else { continue };
            all += 1;
            if let Some(s) = spell(word) {
                said += 1;
                let mine = s.into_iter().map(|(_, r)| r).collect::<Vec<_>>().join("-");
                if mine == roman { right += 1 } else { println!("{word} {mine} {roman}") }
            }
        }
        println!("{right} of {said} right, {all} words");
    }
}
