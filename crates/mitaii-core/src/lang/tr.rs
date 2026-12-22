//! W75 (LANG-10, LANG-62): Turkish. One word can say a whole sentence:
//! *evlerimizdekiler* is house + several + our + in + the ones that + several.
//! The endings are taken off by rule, one after the other in the order they
//! may stand in, with vowel harmony as the check, and the learner sees what
//! each does. The word is tracked under its stem.
//!
//! The dictionary's own tables find common forms too; when they and the rules
//! agree on the word, the rules add the pieces.

use super::context::Candidate;
use super::deep::{Place, part, plain};
use super::normalize;
use crate::dict::{Entry, Found};
use std::rc::Rc;

const CODE: &str = "tr";

/// Where in the word the analysis stands.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum At {
    /// A noun or adjective, nothing on it yet.
    Noun,
    Plural,
    /// "my house": cases follow.
    Owned,
    /// "his house": cases follow with an n.
    Third,
    /// Has its case.
    Case,
    /// "in the house", "of the house": -ki may follow.
    Place,
    /// The infinitive: takes few endings.
    Infinitive,
    Verb,
    /// "do not": the simple present is different.
    Negative,
    /// Tense said; persons -im, -sin, -iz.
    Tense,
    /// After "did" and "if"; persons -m, -n, -k.
    Did,
    End,
}
use At::*;

/// An ending: where it may stand, its letters, what it does, where that leads,
/// how unlikely it is. `A` is a/e, `I` is ı/i/u/ü, `D` d/t, `C` c/ç, `K` k/ğ;
/// a letter in brackets is only there after a vowel or a consonant.
type Ending = (&'static [At], &'static str, &'static str, At, f32);

const NOUNS: &[At] = &[Noun, Plural, Owned];
const ANY_NOUN: &[At] = &[Noun, Plural, Owned, Third, Case, Place];
const VERBS: &[At] = &[Verb, Negative];

const ENDINGS: &[Ending] = &[
    (&[Noun], "lAr", "pl", Plural, 0.1),
    (&[Noun, Plural], "(I)m", "my", Owned, 0.3),
    (&[Noun, Plural], "(I)n", "your", Owned, 0.6),
    (&[Noun, Plural], "(s)I", "his", Third, 0.2),
    (&[Noun, Plural], "(I)mIz", "our", Owned, 0.2),
    (&[Noun, Plural], "(I)nIz", "yourpl", Owned, 0.3),
    (&[Noun], "lArI", "their", Third, 0.6),
    (NOUNS, "(y)I", "acc", Case, 0.25),
    (NOUNS, "(n)In", "of", Place, 0.2),
    (NOUNS, "(y)A", "to", Case, 0.2),
    (NOUNS, "DA", "in", Place, 0.1),
    (NOUNS, "DAn", "from", Case, 0.1),
    (NOUNS, "(y)lA", "with", Case, 0.2),
    (NOUNS, "CA", "ly", Case, 0.6),
    (&[Third], "nI", "acc", Case, 0.1),
    (&[Third], "nIn", "of", Place, 0.1),
    (&[Third], "nA", "to", Case, 0.1),
    (&[Third], "nDA", "in", Place, 0.1),
    (&[Third], "nDAn", "from", Case, 0.1),
    (&[Third], "(y)lA", "with", Case, 0.2),
    (&[Third], "ncA", "ly", Case, 0.4),
    (&[Place], "ki", "ki", Third, 0.3),
    (&[Place], "kilAr", "ki+pl", Plural, 0.3),
    (&[Noun], "lI", "having", Noun, 0.5),
    (&[Noun], "sIz", "without", Noun, 0.4),
    (&[Noun], "lIK", "ness", Noun, 0.5),
    (&[Noun], "CI", "person", Noun, 0.8),
    (&[Noun], "CIK", "little", Noun, 0.8),
    (ANY_NOUN, "(y)Im", "am", End, 0.8),
    (ANY_NOUN, "sIn", "are", End, 0.6),
    (ANY_NOUN, "(y)Iz", "arewe", End, 0.8),
    (ANY_NOUN, "sInIz", "arepl", End, 0.5),
    (ANY_NOUN, "DIr", "is", End, 0.2),
    (ANY_NOUN, "(y)DI", "was", Did, 0.3),
    (ANY_NOUN, "(y)mIş", "heard", Tense, 0.4),
    (ANY_NOUN, "(y)sA", "if", Did, 0.4),
    (ANY_NOUN, "(y)ken", "while", End, 0.4),
    (&[Verb], "DIr", "make", Verb, 0.9),
    (&[Verb], "t", "make", Verb, 1.0),
    (&[Verb], "Il", "pass", Verb, 0.7),
    (&[Verb], "(I)n", "pass", Verb, 1.0),
    (&[Verb], "Iş", "eachother", Verb, 1.2),
    (&[Verb], "mA", "not", Negative, 0.1),
    (&[Verb], "mIyor", "not+now", Tense, 0.1),
    (&[Verb], "(y)Abil", "can", Verb, 0.1),
    (&[Verb], "(y)AmA", "cannot", Negative, 0.2),
    (&[Verb], "(y)AmIyor", "cannot+now", Tense, 0.2),
    (&[Verb], "Iyor", "now", Tense, 0.0),
    (&[Verb], "yor", "now", Tense, 0.0),
    (VERBS, "(y)AcAK", "will", Tense, 0.1),
    (&[Verb], "(A)r", "often", Tense, 0.2),
    (&[Verb], "(I)r", "often", Tense, 0.2),
    (&[Negative], "z", "often", Tense, 0.1),
    (&[Negative], "m", "often+i", End, 0.4),
    (&[Negative], "yIz", "often+we", End, 0.4),
    (VERBS, "mAktA", "doing", Tense, 0.1),
    (VERBS, "mAlI", "must", Tense, 0.1),
    (VERBS, "DI", "did", Did, 0.0),
    (VERBS, "mIş", "heard", Tense, 0.1),
    (VERBS, "sA", "if", Did, 0.2),
    (VERBS, "(y)AyIm", "letme", End, 0.1),
    (VERBS, "(y)AlIm", "lets", End, 0.1),
    (VERBS, "sIn", "lethim", End, 0.2),
    (VERBS, "sInlAr", "lethem", End, 0.2),
    (VERBS, "(y)In", "command", End, 0.6),
    (VERBS, "(y)InIz", "command", End, 0.4),
    (VERBS, "mAK", "inf", Infinitive, 0.0),
    (&[Infinitive], "tA", "in", Place, 0.4),
    (&[Infinitive], "tAn", "from", Case, 0.1),
    (&[Infinitive], "lA", "with", Case, 0.1),
    (&[Infinitive], "tIr", "is", End, 0.2),
    (VERBS, "mA", "ing", Noun, 0.4),
    (VERBS, "DIK", "that", Noun, 0.2),
    (VERBS, "(y)AcAK", "tobe", Noun, 0.6),
    (VERBS, "(y)An", "who", Noun, 0.1),
    (VERBS, "mIş", "done", Noun, 0.7),
    (VERBS, "(y)Iş", "way", Noun, 0.9),
    (VERBS, "(y)IcI", "doer", Noun, 0.7),
    (VERBS, "(y)Ip", "and", End, 0.1),
    (VERBS, "(y)ArAk", "by", End, 0.1),
    (VERBS, "(y)IncA", "when", End, 0.1),
    (VERBS, "mAdAn", "before", End, 0.1),
    (VERBS, "DIkçA", "themore", End, 0.1),
    (VERBS, "(y)AlI", "since", End, 0.6),
    (&[Tense], "(y)Im", "i", End, 0.0),
    (&[Tense], "sIn", "you", End, 0.0),
    (&[Tense], "(y)Iz", "we", End, 0.0),
    (&[Tense], "sInIz", "youpl", End, 0.0),
    (&[Tense], "lAr", "they", Tense, 0.0),
    (&[Tense], "DIr", "surely", End, 0.1),
    (&[Tense], "(y)DI", "was", Did, 0.0),
    (&[Tense], "(y)mIş", "heard", Tense, 0.2),
    (&[Tense], "(y)sA", "if", Did, 0.0),
    (&[Tense], "ken", "while", End, 0.0),
    (&[Tense], "CAsInA", "asif", End, 0.1),
    (&[Did], "m", "i", End, 0.0),
    (&[Did], "n", "you", End, 0.0),
    (&[Did], "k", "we", End, 0.0),
    (&[Did], "nIz", "youpl", End, 0.0),
    (&[Did], "lAr", "they", End, 0.0),
    (&[Did], "ysA", "if", Did, 0.2),
];

fn is_vowel(c: char) -> bool {
    "aeıioöuüâîû".contains(c)
}

/// The vowel a harmonising ending has after `last`: (for A, for I).
fn harmony(last: char) -> (char, char) {
    match last {
        'a' | 'ı' | 'â' => ('a', 'ı'),
        'o' | 'u' | 'û' => ('a', 'u'),
        'ö' | 'ü' => ('e', 'ü'),
        _ => ('e', 'i'),
    }
}

/// The ways `template` begins `rest`: how many letters it takes and how badly
/// it breaks harmony (loanwords do: *saatler*).
fn fits(template: &str, stem: &[char], rest: &[char]) -> Option<(usize, f32)> {
    let mut last_vowel = stem.iter().rev().copied().find(|c| is_vowel(*c)).unwrap_or('e');
    let mut before = *stem.last()?;
    let mut at = 0;
    let mut cost = 0.0;
    let t: Vec<char> = template.chars().collect();
    let mut i = 0;
    while i < t.len() {
        let c = t[i];
        if c == '(' {
            let buffer = t[i + 1];
            i += 3;
            // A vowel is only there after a consonant, a consonant after a vowel.
            let wanted = is_vowel(before) != matches!(buffer, 'I' | 'A');
            if !wanted {
                continue;
            }
            // "with" and "was" lose their y after a consonant only; the rest need theirs.
            let have = *rest.get(at)?;
            if !letter(buffer, have, last_vowel, &mut cost) {
                return None;
            }
            if is_vowel(have) {
                last_vowel = have;
            }
            before = have;
            at += 1;
            continue;
        }
        let have = *rest.get(at)?;
        if !letter(c, have, last_vowel, &mut cost) {
            return None;
        }
        if is_vowel(have) {
            last_vowel = have;
        }
        before = have;
        at += 1;
        i += 1;
    }
    Some((at, cost))
}

fn letter(want: char, have: char, last_vowel: char, cost: &mut f32) -> bool {
    let (a, i) = harmony(last_vowel);
    let (right, class) = match want {
        'A' => (a, "ae"),
        'I' => (i, "ıiuü"),
        'D' => return matches!(have, 'd' | 't'),
        'C' => return matches!(have, 'c' | 'ç'),
        'K' => return matches!(have, 'k' | 'ğ'),
        c => return c == have,
    };
    if have != right && class.contains(have) {
        *cost += 1.5;
    }
    class.contains(have)
}

#[derive(Clone)]
struct Way {
    /// Letters and code of each ending.
    pieces: Vec<(String, &'static str)>,
    cost: f32,
}

/// The cheapest way to read everything after the stem as endings.
fn peel(word: &[char], from: usize, at: At, depth: usize) -> Option<Way> {
    if from == word.len() {
        return Some(Way { pieces: Vec::new(), cost: 0.0 });
    }
    if depth > 8 || at == End {
        return None;
    }
    let mut best: Option<Way> = None;
    for (places, template, code, to, cost) in ENDINGS {
        if !places.contains(&at) {
            continue;
        }
        let Some((n, off)) = fits(template, &word[..from], &word[from..]) else { continue };
        // A soft ğ only stands before a vowel, a k before anything else.
        if template.ends_with('K') && word[from + n - 1] == 'ğ' && !word.get(from + n).is_some_and(|c| is_vowel(*c)) {
            continue;
        }
        let Some(rest) = peel(word, from + n, *to, depth + 1) else { continue };
        let total = cost + off + 0.15 + rest.cost;
        if best.as_ref().is_none_or(|b| total < b.cost) {
            let mut pieces = vec![(word[from..from + n].iter().collect(), *code)];
            pieces.extend(rest.pieces);
            best = Some(Way { pieces, cost: total });
        }
    }
    best
}

/// What a stem at the front of a word may be in the dictionary: its key, and
/// whether it is a verb.
fn stems(letters: &[char], rest: &[char]) -> Vec<(String, bool)> {
    let s: String = letters.iter().collect();
    let before_vowel = rest.first().is_some_and(|c| is_vowel(*c));
    let mut out = vec![(s.clone(), false)];
    let last = letters[letters.len() - 1];
    let but_last: String = letters[..letters.len() - 1].iter().collect();
    if before_vowel {
        // kitab-ı, ağac-ı, çocuğ-u, reng-i, kanad-ı
        if let Some(hard) = match last { 'b' => Some('p'), 'c' => Some('ç'), 'd' => Some('t'), 'ğ' | 'g' => Some('k'), _ => None } {
            out.push((format!("{but_last}{hard}"), false));
        }
        // burn-u: burun
        if letters.len() > 2 && !is_vowel(last) && !is_vowel(letters[letters.len() - 2]) {
            let vowel = harmony(letters.iter().rev().copied().find(|c| is_vowel(*c)).unwrap_or('e')).1;
            out.push((format!("{but_last}{vowel}{last}"), false));
        }
    }
    let mut verbs = vec![s.clone()];
    if last == 'd' && before_vowel {
        verbs.push(format!("{but_last}t")); // gid-er: gitmek
    }
    if rest.starts_with(&['ı', 'y', 'o', 'r']) || rest.starts_with(&['i', 'y', 'o', 'r']) || rest.starts_with(&['u', 'y', 'o', 'r']) || rest.starts_with(&['ü', 'y', 'o', 'r']) {
        verbs.extend([format!("{s}a"), format!("{s}e")]); // başl-ıyor: başlamak
    }
    match s.as_str() {
        "di" if rest.first() == Some(&'y') => verbs.push("de".into()),
        "yi" if rest.first() == Some(&'y') => verbs.push("ye".into()),
        _ => {}
    }
    for v in verbs {
        let end = if harmony(v.chars().rev().find(|c| is_vowel(*c)).unwrap_or('e')).0 == 'a' { "mak" } else { "mek" };
        out.push((format!("{v}{end}"), true));
    }
    out
}

fn rare(e: &Entry) -> f32 {
    (e.freq.unwrap_or(40_000) as f32 / 1000.0).ln().max(0.0) * 0.4
}

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out = plain(CODE, text, place, found);
    let key = normalize::key(CODE, text);
    // Names keep an apostrophe before their endings: Ankara'ya.
    let (word, cut) = match key.split_once('\'') {
        Some((a, b)) => (format!("{a}{b}").chars().collect::<Vec<char>>(), Some(a.chars().count())),
        None => (key.chars().collect(), None),
    };
    if word.len() < 2 || word.iter().any(|c| !c.is_alphabetic()) {
        return out;
    }
    let mut ways: Vec<(Rc<Entry>, usize, Way)> = Vec::new();
    for n in 1..=word.len() {
        if cut.is_some_and(|c| c != n) {
            continue;
        }
        for (stem, verb) in stems(&word[..n], &word[n..]) {
            let entries = found.get(&stem);
            if entries.is_empty() || (n == word.len() && !verb) {
                continue;
            }
            let Some(way) = peel(&word, n, if verb { Verb } else { Noun }, 0) else { continue };
            for e in entries.iter() {
                let pos = e.first_pos();
                // Only words listed under the stem itself, not forms that look like it.
                if normalize::key(CODE, &e.headword) != stem || (pos == "verb") != verb || matches!(pos, "suffix" | "prefix" | "character" | "phrase" | "conj" | "intj") {
                    continue;
                }
                if n == 1 && !matches!(pos, "pron" | "verb" | "det") {
                    continue;
                }
                let mut way = way.clone();
                if way.pieces.is_empty() {
                    way.cost += 1.2; // a bare verb is a command
                }
                match ways.iter_mut().find(|(x, _, _)| x.id == e.id) {
                    Some(w) if w.2.cost <= way.cost => {}
                    Some(w) => *w = (e.clone(), n, way),
                    None => ways.push((e.clone(), n, way)),
                }
            }
        }
    }
    let listed = !out.is_empty();
    for (e, n, way) in ways {
        let stem: String = text.chars().take(n).collect();
        let mut parts = vec![part(&stem, None, None, Some(&e))];
        for (letters, code) in &way.pieces {
            let codes: Vec<String> = code.split('+').map(|c| format!("tr.{c}")).collect();
            parts.push(part(letters, Some("attached"), Some(&codes.join("+")), None));
        }
        let form = if way.pieces.is_empty() { vec!["tr.command".to_owned()] } else { Vec::new() };
        let parts = (parts.len() > 1).then_some(parts);
        if let Some(c) = out.iter_mut().find(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
            if normalize::key(CODE, &e.headword) != key {
                c.parts = parts;
                c.form = form;
            }
            continue;
        }
        let name = e.first_pos() == "name" && !text.chars().next().is_some_and(char::is_uppercase);
        let cost = 0.4 + way.cost + rare(&e) + if listed { 1.0 } else { 0.0 } + if name { 4.0 } else { 0.0 };
        out.push(Candidate { parts, form, cost, ..Candidate::of(e) });
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::dict::MemoryDictionary;
    use crate::lang::generic::analyze_in;
    use crate::test_support::entry;

    fn codes(text: &str, dict: &MemoryDictionary) -> (Option<String>, String) {
        let t = &analyze_in("tr", &[text], dict)[0][0];
        let said = t.parts.iter().flatten().filter_map(|p| p.form.as_deref()).map(|c| c.replace("tr.", "")).collect::<Vec<_>>().join(" ");
        (t.lemma.clone(), said)
    }

    #[test]
    fn takes_endings_off_one_by_one() {
        let mut ankara = entry(9, "Ankara", "name", "Ankara");
        ankara.keys.push("ankara".into());
        let dict = MemoryDictionary::new([
            entry(1, "ev", "noun", "house"), entry(2, "gitmek", "verb", "to go"), entry(3, "kitap", "noun", "book"), entry(4, "başlamak", "verb", "to begin"), entry(5, "yapmak", "verb", "to do"),
            entry(6, "burun", "noun", "nose"), entry(7, "çocuk", "noun", "child"), entry(8, "saat", "noun", "hour"), ankara, entry(10, "demek", "verb", "to say"), entry(11, "gelmek", "verb", "to come"),
        ]);
        for (word, lemma, said) in [
            ("evlerimizde", "ev", "pl our in"), ("evdekiler", "ev", "in ki+pl"), ("evinden", "ev", "his from"), ("gidiyorum", "gitmek", "now i"), ("kitabımı", "kitap", "my acc"),
            ("başlıyor", "başlamak", "now"), ("yapamayacağım", "yapmak", "cannot will i"), ("burnu", "burun", "his"), ("çocuğun", "çocuk", "of"), ("saatler", "saat", "pl"),
            ("Ankara'ya", "Ankara", "to"), ("diyor", "demek", "now"), ("gelmiyor", "gelmek", "not+now"), ("geldiğimde", "gelmek", "that my in"), ("yaparsanız", "yapmak", "often if youpl"),
            ("yapıldı", "yapmak", "pass did"), ("gidince", "gitmek", "when"), ("yapmam", "yapmak", "not often+i"),
        ] {
            assert_eq!(codes(word, &dict), (Some(lemma.to_owned()), said.to_owned()), "{word}");
        }
    }
}
