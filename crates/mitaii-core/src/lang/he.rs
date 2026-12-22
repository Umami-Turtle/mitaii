//! W75 (LANG-62, LANG-63, LANG-09): Hebrew. "And", "the", "in", "to", "from"
//! and "that" are written onto the next word (ושבבית: and + that + in + house);
//! every way to take them off that leaves a dictionary word is tried, and
//! `context.rs` chooses. The pack's tables and Wiktionary's spelling with
//! points say how a word sounds: the points are shown over words not known yet,
//! and the romanisation is made from them.

use super::context::Candidate;
use super::deep::{Place, part, plain, read};
use super::normalize;
use crate::dict::{Entry, Found};
use std::rc::Rc;

const CODE: &str = "he";
const SHVA: char = '\u{05B0}';
const HIRIQ: char = '\u{05B4}';
const PATAH: char = '\u{05B7}';
const QAMATS: char = '\u{05B8}';
const SEGOL: char = '\u{05B6}';
const HOLAM: char = '\u{05B9}';
const QUBUTS: char = '\u{05BB}';
const DAGESH: char = '\u{05BC}';
const SHIN: char = '\u{05C1}';
const SIN: char = '\u{05C2}';

pub(crate) fn is_point(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05BD}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}')
}

/// What may stand before a word, in this order; each layer at most once.
const LAYERS: &[&[(&str, &str)]] = &[
    &[("ו", "and")],
    &[("לכש", "when"), ("כש", "when"), ("מש", "since"), ("ש", "that")],
    &[("ב", "in"), ("ל", "to"), ("כ", "like"), ("מ", "from")],
    &[("ה", "the")],
];

#[derive(Clone, Default)]
struct Cut {
    before: Vec<(&'static str, &'static str)>,
    stem: String,
}

fn cuts(key: &str) -> Vec<Cut> {
    let mut all = vec![Cut { stem: key.to_owned(), ..Default::default() }];
    for layer in LAYERS {
        for c in all.clone() {
            for (letters, code) in *layer {
                let Some(rest) = c.stem.strip_prefix(letters).filter(|r| r.chars().count() > 1) else { continue };
                // After "in", "to" and "like" the article has no letter of its own.
                if *code == "the" && c.before.last().is_some_and(|b| matches!(b.1, "in" | "to" | "like")) {
                    continue;
                }
                let mut next = c.clone();
                next.before.push((letters, code));
                next.stem = rest.to_owned();
                all.push(next);
            }
        }
    }
    all.remove(0);
    all
}

/// How rare the word is, as a cost: common words cost nothing.
fn rare(e: &Entry) -> f32 {
    (e.freq.unwrap_or(60_000) as f32 / 800.0).ln().max(0.0) * 0.35
}

fn allows(cut: &Cut, e: &Entry) -> Option<f32> {
    let pos = e.first_pos();
    if matches!(pos, "root" | "character" | "symbol" | "suffix" | "prefix") {
        return None;
    }
    let mut cost = 0.0;
    for (_, code) in &cut.before {
        cost += match *code {
            "the" if matches!(pos, "noun" | "adj" | "num") => 0.1,
            "the" if matches!(pos, "pron" | "det" | "name") => 0.8,
            "the" if pos == "verb" => 2.2, // המיועד: "who is meant"
            "the" => return None,
            "in" | "from" if matches!(pos, "verb") => 2.8,
            "like" if matches!(pos, "verb") => 3.0,
            "in" | "from" | "like" => if matches!(pos, "noun" | "name" | "num" | "pron" | "det" | "adj") { 0.3 } else { 1.0 },
            "to" => if matches!(pos, "noun" | "name" | "num" | "pron" | "det" | "verb") { 0.4 } else { 1.0 },
            "and" => 0.3,
            _ => 0.6,
        };
    }
    Some(cost)
}

/// Endings of nouns and adjectives the pack may not list: what is written,
/// what the dictionary form has there, what it says.
const ENDINGS: &[(&str, &[&str], &str)] = &[
    ("ויות", &["ות"], "pl"), ("יות", &["ית", "יה"], "pl"), ("ות", &["ה", "", "ת"], "pl"), ("ים", &["", "ה"], "pl"), ("יי", &["י"], "pl.con"), ("י", &["", "ה"], "pl.con"), ("ת", &["ה"], "sg.con"), ("ית", &["י"], "f"), ("ה", &[""], "f"),
    ("תו", &["ה"], "poss.3sm"), ("תה", &["ה"], "poss.3sf"), ("תי", &["ה"], "poss.1s"), ("תם", &["ה"], "poss.3pm"), ("תנו", &["ה"], "poss.1p"),
    ("ו", &[""], "poss.3sm"), ("ם", &[""], "poss.3pm"), ("נו", &[""], "poss.1p"), ("יו", &[""], "poss.3sm"), ("יהם", &[""], "poss.3pm"), ("יה", &[""], "poss.3sf"), ("ינו", &[""], "poss.1p"),
];

/// Final letters inside a word: ם → מ.
fn closed(s: &str) -> Option<String> {
    let (at, last) = s.char_indices().last()?;
    let open = match last { 'מ' => 'ם', 'נ' => 'ן', 'צ' => 'ץ', 'פ' => 'ף', 'כ' => 'ך', _ => return None };
    Some(format!("{}{open}", &s[..at]))
}

/// The noun or adjective a form is regularly made from.
fn regular(stem: &str, found: &Found) -> Vec<(Rc<Entry>, &'static str)> {
    let mut out: Vec<(Rc<Entry>, &'static str)> = Vec::new();
    for (ending, bases, code) in ENDINGS {
        let Some(cut) = stem.strip_suffix(ending).filter(|s| s.chars().count() > 1) else { continue };
        for base in *bases {
            let mut keys = vec![format!("{cut}{base}")];
            keys.extend(closed(cut).filter(|_| base.is_empty()));
            for e in keys.iter().flat_map(|k| found.get(k).to_vec()) {
                let right = match *code { "f" => e.first_pos() == "adj", "pl" => matches!(e.first_pos(), "noun" | "adj"), _ => e.first_pos() == "noun" };
                if right && keys.contains(&normalize::key(CODE, &e.headword)) && !out.iter().any(|(x, _)| x.id == e.id) {
                    out.push((e, code));
                }
            }
        }
    }
    out
}

/// Spellings without vowel points double י and ו; the dictionary may not.
fn thinner(key: &str) -> Option<String> {
    let thin = key.replace("יי", "י").replace("וו", "ו");
    (thin != key).then_some(thin)
}

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out = plain(CODE, text, place, found);
    for c in &mut out {
        c.cost += c.entry.as_deref().map_or(0.0, rare);
        if let Some(e) = &c.entry
            && normalize::key(CODE, &e.headword) != normalize::key(CODE, text)
        {
            c.cost += 0.4;
        }
    }
    let key = normalize::key(CODE, text);
    for cut in cuts(&key) {
        for e in found.get(&cut.stem).iter() {
            let Some(cost) = allows(&cut, e) else { continue };
            // The whole word as a form of the same entry says more.
            if out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                continue;
            }
            let mut c = read(CODE, &cut.stem, e.clone(), found);
            let mut parts: Vec<_> = cut.before.iter().map(|(l, code)| part(l, Some("attached"), Some(code), None)).collect();
            parts.push(part(&cut.stem, None, c.form.first().map(String::as_str), Some(e)));
            c.parts = Some(parts);
            c.cost += cost + rare(e) + 0.3 * cut.before.len() as f32;
            if normalize::key(CODE, &e.headword) != cut.stem {
                c.cost += 0.4;
            }
            c.marked = c.marked.map(|m| with_prefixes(&cut, &m));
            out.push(c);
        }
    }
    // Nothing listed: the regular forms of a noun, and the thinner spelling.
    if out.is_empty() {
        let mut all = cuts(&key);
        all.insert(0, Cut { stem: key.clone(), ..Default::default() });
        for cut in &all {
            let mut hits: Vec<(Rc<Entry>, &'static str)> = regular(&cut.stem, found);
            if let Some(thin) = thinner(&cut.stem) {
                hits.extend(found.get(&thin).iter().map(|e| (e.clone(), "")));
                hits.extend(regular(&thin, found));
            }
            for (e, code) in hits {
                let Some(cost) = allows(cut, &e) else { continue };
                if out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                    continue;
                }
                let form: Vec<String> = (!code.is_empty()).then(|| code.to_owned()).into_iter().collect();
                let parts = (!cut.before.is_empty()).then(|| {
                    let mut parts: Vec<_> = cut.before.iter().map(|(l, c)| part(l, Some("attached"), Some(c), None)).collect();
                    parts.push(part(&cut.stem, None, form.first().map(String::as_str), Some(&e)));
                    parts
                });
                let cost = 1.0 + cost + rare(&e) + 0.5 * cut.before.len() as f32 + if code.starts_with("poss") { 0.8 } else { 0.0 };
                out.push(Candidate { parts, form, cost, ..Candidate::of(e) });
            }
        }
    }
    for c in &mut out {
        if c.roman.is_none() {
            c.roman = c.marked.as_deref().filter(|m| fits(m, &key)).and_then(romanize);
        }
    }
    out
}

/// Whether the pointed spelling has the letters of the text.
fn fits(marked: &str, key: &str) -> bool {
    normalize::key(CODE, marked) == *key
}

/// The word with its points, and the attached words before it with theirs.
fn with_prefixes(cut: &Cut, marked: &str) -> String {
    let mut word = marked.to_owned();
    for (_, code) in cut.before.iter().rev() {
        let mut chars = word.chars();
        let first = chars.next().unwrap_or(' ');
        let points: String = chars.clone().take_while(|c| is_point(*c)).collect();
        let rest: String = chars.skip_while(|c| is_point(*c)).collect();
        let guttural = matches!(first, 'א' | 'ה' | 'ח' | 'ע' | 'ר');
        let hard = matches!(first, 'ב' | 'ג' | 'ד' | 'כ' | 'פ' | 'ת');
        let without: String = points.chars().filter(|c| *c != DAGESH).collect();
        let doubled = if guttural || points.contains(DAGESH) { points.clone() } else { format!("{DAGESH}{points}") };
        let opens_with_shva = points.contains(SHVA);
        let (prefix, points) = match *code {
            "the" => (if matches!(first, 'א' | 'ע' | 'ר') { format!("ה{QAMATS}") } else { format!("ה{PATAH}") }, doubled),
            "that" => (format!("ש{SHIN}{SEGOL}"), doubled),
            "when" => (format!("כ{DAGESH}{SHVA}ש{SHIN}{SEGOL}"), doubled),
            "since" => (format!("מ{HIRIQ}ש{SHIN}{SEGOL}"), doubled),
            "from" => (if guttural { "מ\u{05B5}".to_owned() } else { format!("מ{HIRIQ}") }, doubled),
            "and" if matches!(first, 'ב' | 'מ' | 'פ') || opens_with_shva => (format!("ו{DAGESH}"), if hard { without } else { points }),
            "and" => (format!("ו{SHVA}"), if hard { without } else { points }),
            other => {
                let letter = match other {
                    "in" => format!("ב{DAGESH}"),
                    "like" => format!("כ{DAGESH}"),
                    _ => "ל".to_owned(),
                };
                (format!("{letter}{}", if opens_with_shva { HIRIQ } else { SHVA }), if hard { without } else { points })
            }
        };
        word = format!("{prefix}{first}{points}{rest}");
    }
    word
}

struct Letter {
    c: char,
    points: Vec<char>,
}

impl Letter {
    fn has(&self, p: char) -> bool {
        self.points.contains(&p)
    }

    /// The vowel under or over it: `Some("")` for a shva.
    fn vowel(&self) -> Option<&'static str> {
        self.points.iter().find_map(|p| {
            Some(match *p {
                SHVA => "",
                '\u{05B1}' | SEGOL | '\u{05B5}' => "e",
                '\u{05B2}' | PATAH | QAMATS => "a",
                '\u{05B3}' | HOLAM | '\u{05BA}' | '\u{05C7}' => "o",
                HIRIQ => "i",
                QUBUTS => "u",
                _ => return None,
            })
        })
    }
}

fn consonant(l: &Letter, first: bool) -> &'static str {
    let hard = l.has(DAGESH);
    match l.c {
        'א' | 'ע' => if first { "" } else { "'" },
        'ב' => if hard { "b" } else { "v" },
        'ג' => "g",
        'ד' => "d",
        'ה' => "h",
        'ו' => "v",
        'ז' => "z",
        'ח' => "kh",
        'ט' | 'ת' => "t",
        'י' => "y",
        'כ' => if hard { "k" } else { "kh" },
        'ך' => "kh",
        'ל' => "l",
        'מ' | 'ם' => "m",
        'נ' | 'ן' => "n",
        'ס' => "s",
        'פ' => if hard { "p" } else { "f" },
        'ף' => "f",
        'צ' | 'ץ' => "ts",
        'ק' => "k",
        'ר' => "r",
        'ש' => if l.has(SIN) { "s" } else { "sh" },
        _ => "",
    }
}

/// How a word spelled with all its points sounds in today's Hebrew, without
/// the stress. `None` when a letter that needs a vowel has none.
pub(crate) fn romanize(marked: &str) -> Option<String> {
    let mut letters: Vec<Letter> = Vec::new();
    for c in marked.chars() {
        if is_point(c) {
            letters.last_mut()?.points.push(c);
        } else if ('\u{05D0}'..='\u{05EA}').contains(&c) {
            letters.push(Letter { c, points: Vec::new() });
        } else {
            return None;
        }
    }
    let n = letters.len();
    let mut out = String::new();
    let mut open = false; // the last sound was a vowel
    let mut i = 0;
    while i < n {
        let l = &letters[i];
        let last = i + 1 == n;
        let vowel = l.vowel();
        // The letter before has no vowel of its own, so a ו may be it: תְּאוֹם.
        let free = i == 0 || letters[i - 1].vowel().is_none();
        match l.c {
            // Vowel letters.
            'ו' if l.has(DAGESH) && vowel.is_none() && free => {
                out.push('u');
                open = true;
                i += 1;
                continue;
            }
            'ו' if vowel == Some("o") && free => {
                out.push('o');
                open = true;
                i += 1;
                continue;
            }
            'י' if vowel.is_none() && !l.has(DAGESH) && i > 0 && matches!(letters[i - 1].vowel(), Some("i" | "e")) => {
                if letters[i - 1].has('\u{05B5}') {
                    out.push('i'); // חֵיפָה: kheifa
                }
                i += 1;
                continue;
            }
            // בָּנָיו: the yod is silent.
            'י' if vowel.is_none() && letters.get(i + 1).is_some_and(|x| x.c == 'ו' && x.points.is_empty()) && i + 2 == n => {
                i += 1;
                continue;
            }
            'ה' if last && !l.has(DAGESH) && vowel.is_none() => break,
            'א' if vowel.is_none() => {
                i += 1;
                continue;
            }
            // ־ַח at the end is said "akh".
            'ח' | 'ע' | 'ה' if last && l.has(PATAH) && open => {
                out.push('a');
                out.push_str(match l.c { 'ח' => "kh", 'ה' => "h", _ => "" });
                break;
            }
            _ => {}
        }
        // וו for one sounded ו.
        if l.c == 'ו' && l.points.is_empty() && letters.get(i + 1).is_some_and(|x| x.c == 'ו') {
            i += 1;
            continue;
        }
        let sound = consonant(l, i == 0 || out.is_empty());
        let next_is_vowel_letter = letters.get(i + 1).is_some_and(|x| x.c == 'ו' && ((x.has(DAGESH) && x.vowel().is_none()) || x.vowel() == Some("o")));
        match vowel {
            Some("") => {
                out.push_str(sound.trim_start_matches('\''));
                // A shva is said "e" where the consonants could not be said together.
                let next = letters.get(i + 1).map(|x| x.c);
                let first = i == 0;
                let liquid = matches!(l.c, 'ל' | 'מ' | 'נ' | 'ר' | 'י' | 'ו');
                let stuck = first && (liquid || matches!(next, Some('א' | 'ה' | 'ע')));
                let second = !first && i > 1 && letters[i - 1].vowel() == Some("") && !last;
                let twice = !last && next == Some(l.c);
                if stuck || second || twice {
                    out.push('e');
                    open = true;
                } else {
                    open = false;
                }
            }
            Some(v) => {
                out.push_str(sound);
                out.push_str(v);
                open = true;
            }
            None => {
                if !last && !next_is_vowel_letter {
                    let mute = matches!(l.c, 'י') || letters.get(i + 1).is_some_and(|x| x.c == 'א');
                    if !mute {
                        return None;
                    }
                }
                out.push_str(if last { sound.trim_start_matches('\'') } else { sound });
                open = false;
            }
        }
        i += 1;
    }
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::lang::generic::analyze_in;
    use crate::test_support::entry;

    #[test]
    fn says_pointed_words() {
        for (word, said) in [
            ("כֶּלֶב", "kelev"), ("שָׁלוֹם", "shalom"), ("סֵפֶר", "sefer"), ("תּוֹדָה", "toda"), ("רוּחַ", "ruakh"), ("יְלָדִים", "yeladim"), ("שֶׁלִּי", "sheli"), ("כְּתִיבָה", "ktiva"),
            ("אִמָּא", "ima"), ("סִפְרִי", "sifri"), ("לִשְׁמוֹר", "lishmor"),
        ] {
            assert_eq!(romanize(word).as_deref(), Some(said), "{word}");
        }
        assert_eq!(romanize("שלום"), None);
    }

    /// Against Wiktionary's own romanisation: `MITAII_HE_ROMAN` names a file of `pointed <tab> romanised`.
    #[test]
    #[ignore = "needs a list made from kaikki.org's Hebrew file"]
    fn agrees_with_wiktionary() {
        let list = std::fs::read_to_string(std::env::var("MITAII_HE_ROMAN").unwrap()).unwrap();
        let plain = |s: &str| -> String {
            use icu_normalizer::DecomposingNormalizerBorrowed;
            DecomposingNormalizerBorrowed::new_nfd().normalize(&s.to_lowercase()).chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>().replace("ch", "kh")
        };
        let (mut all, mut said, mut right) = (0, 0, 0);
        for (pointed, roman) in list.lines().filter_map(|l| l.split_once('\t')) {
            all += 1;
            let Some(ours) = romanize(pointed) else { continue };
            said += 1;
            // The hurried e of a shva is written e, ' or not at all.
            if plain(&ours).replace('e', "") == plain(roman).replace('e', "") {
                right += 1;
            } else if said % 25 == 0 {
                println!("{pointed}\t{ours}\t{roman}");
            }
        }
        println!("{all} words, romanised {said}, the same as Wiktionary {right}");
    }

    #[test]
    fn attached_words_come_off() {
        let mut house = entry(1, "בית", "noun", "house");
        house.forms = Some(vec!["בַּיִת".into()]);
        house.freq = Some(100);
        let dict = MemoryDictionary::new([house]);
        let t = &analyze_in("he", &["ושבבית הבית"], &dict)[0];
        assert_eq!(t[0].lemma.as_deref(), Some("בית"));
        let codes: Vec<&str> = t[0].parts.as_ref().unwrap().iter().filter_map(|p| p.form.as_deref()).collect();
        assert_eq!(codes, ["and", "that", "in"]);
        assert_eq!(t[2].marked.as_deref(), Some("הַבַּיִת"));
        assert_eq!(t[2].roman.as_deref(), Some("habayit"));
        assert_eq!(t[0].text, "ושבבית");
    }
}
