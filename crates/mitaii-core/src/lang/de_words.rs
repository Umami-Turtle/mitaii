//! German words written another way than the dictionary writes them (W60):
//!
//! - spoken short forms of subtitles (LANG-39): *'ne*, *is*, *nix*, *haste*,
//!   *aufm*, *gibt's*, *so'n*;
//! - other spellings (LANG-26): the spelling before the 1996 reform (*daß*,
//!   *Schiffahrt*, *rauh*), Swiss *ss* for *ß* (*Strasse*, *gross*), and *ae*,
//!   *oe*, *ue* for the umlauts (*Maedchen*, *fuer*).
//!
//! Each is keyed to the ordinary word, so it is one item however it is
//! written, and the token says what the ordinary writing is ([`Written`]).
//! A spelling the dictionary knows always wins: Swiss *Masse* stays *Masse*,
//! never *Maße*.
//!
//! And verb-noun phrases with a meaning of their own (DICT-22): *eine
//! Entscheidung treffen*, *in Frage kommen*, from the list in
//! `data/german-phrases.txt`.

use super::Written;
use crate::dict::Found;
use crate::text::{capitalize, is_capitalized};
use std::sync::OnceLock;

/// What a short form stands for. The first word is the one looked up.
const SPOKEN: &[(&str, &str)] = &[
    ("is", "ist"),
    ("iss", "ist"),
    ("isses", "ist es"),
    ("isse", "ist sie"),
    ("is'n", "ist denn"),
    ("ist'n", "ist denn"),
    ("war'n", "war ein"),
    ("sin", "sind"),
    ("simmer", "sind wir"),
    ("hamse", "haben sie"),
    ("hamwa", "haben wir"),
    ("hammer", "haben wir"),
    ("ham", "haben"),
    ("ham'n", "haben"),
    ("nix", "nichts"),
    ("nüscht", "nichts"),
    ("nich", "nicht"),
    ("net", "nicht"),
    ("ned", "nicht"),
    ("jetz", "jetzt"),
    ("jez", "jetzt"),
    ("nochma", "noch mal"),
    ("ma", "mal"),
    ("wat", "was"),
    ("dat", "das"),
    ("det", "das"),
    ("ick", "ich"),
    ("icke", "ich"),
    ("un", "und"),
    ("oda", "oder"),
    ("aba", "aber"),
    ("nen", "einen"),
    ("nem", "einem"),
    ("ner", "einer"),
    ("'n", "ein"),
    ("'ne", "eine"),
    ("'nen", "einen"),
    ("'nem", "einem"),
    ("'ner", "einer"),
    ("'nes", "eines"),
    ("'s", "es"),
    ("'nem", "einem"),
    ("'rum", "herum"),
    ("'raus", "heraus"),
    ("'rein", "herein"),
    ("'runter", "herunter"),
    ("'rüber", "herüber"),
    ("'ran", "heran"),
    ("'rauf", "herauf"),
    ("'nauf", "hinauf"),
    ("'nein", "hinein"),
    ("'naus", "hinaus"),
    ("'türlich", "natürlich"),
    ("'tschuldigung", "Entschuldigung"),
    ("tschuldigung", "Entschuldigung"),
    ("tschuldige", "entschuldige"),
    ("aufm", "auf dem"),
    ("auf'm", "auf dem"),
    ("aufn", "auf den"),
    ("auf'n", "auf den"),
    ("aufer", "auf der"),
    ("ausm", "aus dem"),
    ("aus'm", "aus dem"),
    ("mitm", "mit dem"),
    ("mit'm", "mit dem"),
    ("mitn", "mit den"),
    ("nachm", "nach dem"),
    ("nach'm", "nach dem"),
    ("fürn", "für ein"),
    ("für'n", "für ein"),
    ("fürne", "für eine"),
    ("durchn", "durch den"),
    ("inner", "in der"),
    ("in'n", "in den"),
    ("anner", "an der"),
    ("vonner", "von der"),
    ("vorm", "vor dem"),
    ("vor'm", "vor dem"),
    ("überm", "über dem"),
    ("unterm", "unter dem"),
    ("hinterm", "hinter dem"),
    ("wegem", "wegen dem"),
    ("beim'n", "bei dem"),
    ("son", "so ein"),
    ("so'n", "so ein"),
    ("sone", "so eine"),
    ("so'ne", "so eine"),
    ("sonen", "so einen"),
    ("so'nen", "so einen"),
    ("sonem", "so einem"),
    ("so'nem", "so einem"),
    ("wasn", "was denn"),
    ("was'n", "was denn"),
    ("wer'n", "wer denn"),
    ("wo'n", "wo denn"),
    ("wie'n", "wie ein"),
    ("haste", "hast du"),
    ("biste", "bist du"),
    ("weißte", "weißt du"),
    ("weisste", "weißt du"),
    ("wennste", "wenn du"),
    ("obste", "ob du"),
    ("dasste", "dass du"),
    ("wieste", "wie du"),
    ("wattn", "was denn"),
    ("nochn", "noch ein"),
    ("noch'n", "noch ein"),
    ("noch'ne", "noch eine"),
    ("grad", "gerade"),
    ("bissl", "bisschen"),
    ("bisserl", "bisschen"),
    ("bissel", "bisschen"),
];

/// Short forms that are ordinary words too: taken as short only when the
/// dictionary has nothing under them.
const SPOKEN_IF_UNKNOWN: &[&str] = &["hammer", "ham", "det", "inner", "son", "sone", "ma", "grad", "un", "net", "vorm", "überm", "unterm", "hinterm"];

/// Words the 1996 reform changed otherwise than by *ß* or a third consonant.
/// From the English Wiktionary ("Formerly standard spelling of …"). A stem
/// covers its inflected forms and compounds: *rauher*, *Tips*.
const OLD_STEMS: &[(&str, &str)] = &[
    ("rauh", "rau"),
    ("känguruh", "känguru"),
    ("greuel", "gräuel"),
    ("greulich", "gräulich"),
    ("stengel", "stängel"),
    ("gemse", "gämse"),
    ("bendel", "bändel"),
    ("quentchen", "quäntchen"),
    ("behend", "behänd"),
    ("belemmert", "belämmert"),
    ("schneuz", "schnäuz"),
    ("numerier", "nummerier"),
    ("plazier", "platzier"),
    ("deplaziert", "deplatziert"),
    ("einbleu", "einbläu"),
    ("karamelisier", "karamellisier"),
    ("tolpatsch", "tollpatsch"),
    ("überschwenglich", "überschwänglich"),
    ("telephon", "telefon"),
    ("photograph", "fotograf"),
    ("photograf", "fotograf"),
    ("geheimtip", "geheimtipp"),
    ("stopschild", "stoppschild"),
    ("gespieen", "gespien"),
    ("geschrieen", "geschrien"),
    ("thun", "tun"),
    ("thür", "tür"),
    ("thier", "tier"),
    ("theil", "teil"),
];
/// The same for whole words, too short to be safe as stems.
const OLD_WORDS: &[(&str, &str)] = &[("tip", "tipp"), ("tips", "tipps"), ("stop", "stopp"), ("as", "ass"), ("fön", "föhn"), ("potential", "potenzial")];

const SHORT: &str = "short";
const OLD: &str = "old";
const SWISS: &str = "swiss";
const UMLAUT: &str = "umlaut";

fn written(kind: &str, word: impl Into<String>) -> Written {
    Written {
        kind: kind.into(),
        word: word.into(),
    }
}

/// Lower case, with the typographic apostrophes made plain.
fn plain(word: &str) -> String {
    word.to_lowercase().replace(['’', '‘', '`', '´'], "'")
}

/// True when `text` after an apostrophe is a short form with it: 'ne, 'n, 's.
pub(super) fn starts_with_apostrophe(text: &str) -> bool {
    let key = format!("'{}", text.to_lowercase());
    SPOKEN.iter().any(|(s, _)| *s == key)
}

/// A verb form exactly as the dictionary lists it.
fn is_verb(word: &str, found: &Found) -> bool {
    found.get(word).iter().any(|e| e.first_pos() == "verb")
}

/// The spoken short form `word` is, with the words it stands for; the first
/// is the one to look up.
pub(super) fn spoken(word: &str, sentence_initial: bool, found: &Found) -> Option<(String, Written)> {
    let lower = plain(word);
    // A capital inside a sentence is a noun or a name: "Peter's", "Haste".
    if is_capitalized(word) && !sentence_initial {
        return None;
    }
    let answer = |full: &str| {
        let full = if is_capitalized(word) && !full.starts_with(char::is_uppercase) { capitalize(full) } else { full.to_owned() };
        let first = full.split(' ').next().unwrap_or(&full).to_owned();
        Some((first, written(SHORT, full)))
    };
    if let Some((_, full)) = SPOKEN.iter().find(|(s, _)| *s == lower) {
        // Inside a sentence a capital makes it a noun: "der Hammer".
        let unknown_only = SPOKEN_IF_UNKNOWN.contains(&lower.as_str());
        if !unknown_only || (!found.has(word) && !found.has(&lower)) {
            return answer(full);
        }
        return None;
    }
    // "gibt's", "wenn's", "auf's": the word and "es" (or "das").
    if let Some(stem) = lower.strip_suffix("'s") {
        if stem.is_empty() {
            return None;
        }
        let entries = found.get(stem);
        let first = entries.iter().map(|e| e.first_pos()).collect::<Vec<_>>();
        if first.contains(&"verb") {
            return answer(&format!("{stem} es"));
        }
        if first.contains(&"prep") {
            return answer(&format!("{stem} das"));
        }
        if first.iter().any(|p| matches!(*p, "conj" | "pron" | "adv" | "particle")) {
            return answer(&format!("{stem} es"));
        }
        // "wär's", "hätt's", "könnt's": the verb is shortened too.
        if stem.chars().count() >= 3 && is_verb(&format!("{stem}e"), found) {
            return answer(&format!("{stem}e es"));
        }
        return None;
    }
    if is_capitalized(word) && found.has(word) || found.get(&lower).iter().any(|e| e.first_pos() != "prep") {
        return None;
    }
    // "willste", "kommste", "machste": second person with the pronoun.
    if let Some(stem) = lower.strip_suffix('e').filter(|s| s.ends_with("st") && s.chars().count() >= 4)
        && is_verb(stem, found)
    {
        return answer(&format!("{stem} du"));
    }
    // "gehts", "wars", "wärs": the apostrophe is left out.
    if let Some(stem) = lower.strip_suffix('s').filter(|s| s.chars().count() >= 3)
        && is_verb(stem, found)
    {
        return answer(&format!("{stem} es"));
    }
    // "hätt", "werd", "würd", "mein'": the last -e is dropped.
    let stem = lower.trim_end_matches('\'');
    if stem.chars().count() >= 3 {
        let full = format!("{stem}e");
        if found.get(&full).iter().any(|e| matches!(e.first_pos(), "verb" | "adv" | "det")) {
            return answer(&full);
        }
        // "sehn", "gehn", "hörn": -e- before the last n is dropped.
        if let Some(short) = stem.strip_suffix('n') {
            let full = format!("{short}en");
            if is_verb(&full, found) {
                return answer(&full);
            }
        }
    }
    None
}

fn is_vowel(c: char) -> bool {
    "aeiouäöüy".contains(c)
}

/// Every way the word may be spelled in today's German, best guess first,
/// with the kind of spelling it is written in.
pub fn spellings(word: &str) -> Vec<(String, &'static str)> {
    let mut out: Vec<(String, &'static str)> = Vec::new();
    let mut add = |w: String, kind: &'static str| {
        if w != word && !out.iter().any(|(seen, _)| *seen == w) {
            out.push((w, kind));
        }
    };
    let recase = |lower: String| if is_capitalized(word) { capitalize(&lower) } else { lower };
    let lower = word.to_lowercase();
    if let Some((_, new)) = OLD_WORDS.iter().find(|(old, _)| *old == lower) {
        add(recase((*new).into()), OLD);
    }
    if let Some((old, new)) = OLD_STEMS.iter().find(|(old, _)| lower.contains(old)) {
        add(recase(lower.replacen(old, new, 1)), OLD);
    }
    if lower.contains('ß') {
        add(word.replace('ß', "ss"), OLD);
    }
    let chars: Vec<char> = word.chars().collect();
    // Schiffahrt, Bettuch: three equal consonants were written as two before a vowel.
    for i in 1..chars.len().saturating_sub(1) {
        let c = chars[i];
        if chars[i - 1].to_lowercase().eq(c.to_lowercase()) && c.is_alphabetic() && !is_vowel(c) && is_vowel(chars[i + 1]) && i >= 2 && chars.len() >= 7 {
            let mut w: String = chars[..=i].iter().collect();
            w.push(c);
            w.extend(&chars[i + 1..]);
            add(w, OLD);
        }
    }
    // Strasse, gross; both places at once is rare enough to leave.
    let sharp = |text: &str| -> Vec<String> { text.match_indices("ss").map(|(at, _)| format!("{}ß{}", &text[..at], &text[at + 2..])).collect() };
    for w in sharp(word) {
        add(w, SWISS);
    }
    // Maedchen, fuer, schoen: not after a vowel or q ("neue", "Quelle").
    let mut umlauts = String::new();
    let mut i = 0;
    let mut any = false;
    while i < chars.len() {
        let c = chars[i];
        let next_e = chars.get(i + 1).is_some_and(|n| *n == 'e' || (*n == 'E' && c.is_uppercase()));
        let before = i.checked_sub(1).map(|b| chars[b].to_lowercase().next().unwrap_or(' '));
        let umlaut = match c {
            'a' => 'ä',
            'o' => 'ö',
            'u' => 'ü',
            'A' => 'Ä',
            'O' => 'Ö',
            'U' => 'Ü',
            _ => ' ',
        };
        if umlaut != ' ' && next_e && !before.is_some_and(|b| "aeouq".contains(b)) {
            umlauts.push(umlaut);
            any = true;
            i += 2;
        } else {
            umlauts.push(c);
            i += 1;
        }
    }
    if any {
        for w in sharp(&umlauts) {
            add(w, UMLAUT);
        }
        add(umlauts, UMLAUT);
    }
    out
}

/// Today's spelling of a word the dictionary does not list as written.
pub(super) fn respelled(word: &str, found: &Found) -> Option<(String, Written)> {
    let mut lower_too = Vec::new();
    for (w, kind) in spellings(word) {
        if found.has(&w) {
            return Some((w.clone(), written(kind, w)));
        }
        if is_capitalized(&w) {
            lower_too.push((w.to_lowercase(), w, kind));
        }
    }
    lower_too.into_iter().find(|(l, _, _)| found.has(l)).map(|(_, w, kind)| (w.clone(), written(kind, w)))
}

/// Swiss *Strasse* is in the dictionary as the rare plural of *Strass*. When
/// the word is listed only as a form of a far rarer word than the one *ß*
/// gives, it is that word. *Masse* and *Busse* are common words of their own
/// and stay.
pub(super) fn swiss(word: &str, found: &Found) -> Option<(String, Written)> {
    if !word.contains("ss") {
        return None;
    }
    let rank = |w: &str| {
        let lower = w.to_lowercase();
        let best = |k: &str| found.get(k).iter().filter_map(|e| e.freq).min();
        best(w).into_iter().chain(best(&lower)).min()
    };
    if found.get(word).iter().any(|e| e.headword == word) {
        return None;
    }
    let own = rank(word)?;
    let (w, _) = spellings(word).into_iter().filter(|(_, kind)| *kind == SWISS).find(|(w, _)| rank(w).is_some_and(|r| r.saturating_mul(10) < own))?;
    Some((w.clone(), written(SWISS, w)))
}

// ------------------------------------------------------- verb-noun phrases

/// One phrase of `data/german-phrases.txt`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VerbNoun {
    pub phrase: &'static str,
    pub noun: &'static str,
    pub verb: &'static str,
    /// The preposition before the noun, contracted where it is ("zur"); empty when there is none.
    pub prep: &'static str,
    /// The same said with one plain verb ("entscheiden").
    pub plain: &'static str,
    pub english: &'static str,
}

pub fn verb_nouns() -> &'static [VerbNoun] {
    static LIST: OnceLock<Vec<VerbNoun>> = OnceLock::new();
    LIST.get_or_init(|| {
        include_str!("data/german-phrases.txt")
            .lines()
            .filter(|l| !l.starts_with('#') && !l.trim().is_empty())
            .filter_map(|l| {
                let mut f = l.split('|');
                Some(VerbNoun {
                    phrase: f.next()?,
                    noun: f.next()?,
                    verb: f.next()?,
                    prep: f.next()?,
                    plain: f.next()?,
                    english: f.next()?,
                })
            })
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Entry, MemoryDictionary};
    use crate::test_support::entry;

    fn dict() -> MemoryDictionary {
        let e = |id: u32, headword: &str, pos: &str, freq: u32, keys: &[&str]| Entry {
            keys: keys.iter().map(|k| k.to_string()).collect(),
            freq: Some(freq),
            ..entry(id, headword, pos, headword)
        };
        MemoryDictionary::new([
            e(1, "dass", "conj", 20, &["dass"]),
            e(2, "müssen", "verb", 60, &["müssen", "muss"]),
            e(3, "Schifffahrt", "noun", 20_000, &["Schifffahrt"]),
            e(4, "rau", "adj", 9_000, &["rau", "raue", "rauer"]),
            e(5, "Straße", "noun", 400, &["Straße", "Straßen"]),
            e(6, "Strass", "noun", 70_000, &["Strass", "Strasse"]),
            e(7, "Masse", "noun", 2_500, &["Masse", "Massen"]),
            e(8, "Maß", "noun", 1_800, &["Maß", "Maße"]),
            e(9, "Mädchen", "noun", 500, &["Mädchen"]),
            e(10, "für", "prep", 15, &["für"]),
            e(11, "wollen", "verb", 50, &["wollen", "willst"]),
            e(12, "geben", "verb", 60, &["geben", "gibt"]),
            e(13, "auf", "prep", 12, &["auf"]),
            e(14, "Hammer", "noun", 5_000, &["Hammer"]),
            e(15, "gehen", "verb", 40, &["gehen", "geht"]),
            e(16, "haben", "verb", 10, &["haben", "hätte"]),
            e(17, "neu", "adj", 80, &["neu", "neue"]),
            e(18, "Gruß", "noun", 4_000, &["Gruß", "Grüße"]),
        ])
    }

    #[test]
    fn older_swiss_and_umlautless_spellings_find_the_word_of_today() {
        let d = dict();
        let found = Found::new(&d);
        let get = |w: &str| respelled(w, &found).map(|(w, how)| (w, how.kind));
        let some = |w: &str, k: &str| Some((w.to_owned(), k.to_owned()));
        assert_eq!(get("daß"), some("dass", "old"));
        assert_eq!(get("Daß"), some("Dass", "old"));
        assert_eq!(get("muß"), some("muss", "old"));
        assert_eq!(get("Schiffahrt"), some("Schifffahrt", "old"));
        assert_eq!(get("rauher"), some("rauer", "old"));
        assert_eq!(get("Strassen"), some("Straßen", "swiss"));
        assert_eq!(get("Maedchen"), some("Mädchen", "umlaut"));
        assert_eq!(get("fuer"), some("für", "umlaut"));
        assert_eq!(get("Gruesse"), some("Grüße", "umlaut"));
        assert_eq!(get("neuer"), None);
        assert_eq!(get("Quatsch"), None);
    }

    #[test]
    fn a_word_of_its_own_is_never_respelled() {
        let d = dict();
        let found = Found::new(&d);
        assert_eq!(swiss("Masse", &found), None);
        assert_eq!(swiss("Massen", &found), None);
        assert_eq!(swiss("Strasse", &found).map(|(w, _)| w).as_deref(), Some("Straße"));
    }

    #[test]
    fn spoken_short_forms_are_said_in_full() {
        let d = dict();
        let found = Found::new(&d);
        let get = |w: &str| spoken(w, true, &found).map(|(first, how)| (first, how.word));
        let some = |a: &str, b: &str| Some((a.to_owned(), b.to_owned()));
        assert_eq!(get("'ne"), some("eine", "eine"));
        assert_eq!(get("’ne"), some("eine", "eine"));
        assert_eq!(get("is"), some("ist", "ist"));
        assert_eq!(get("Is"), some("Ist", "Ist"));
        assert_eq!(get("nix"), some("nichts", "nichts"));
        assert_eq!(get("aufm"), some("auf", "auf dem"));
        assert_eq!(get("gibt's"), some("gibt", "gibt es"));
        assert_eq!(get("auf's"), some("auf", "auf das"));
        assert_eq!(get("hätt's"), some("hätte", "hätte es"));
        assert_eq!(get("ist'n"), some("ist", "ist denn"));
        assert_eq!(get("gehts"), some("geht", "geht es"));
        assert_eq!(get("Willste"), some("Willst", "Willst du"));
        assert_eq!(get("hätt"), some("hätte", "hätte"));
        assert_eq!(get("so'n"), some("so", "so ein"));
        assert_eq!(get("Hammer"), None);
        assert_eq!(get("neue"), None);
        // A name's genitive is no short form.
        assert_eq!(get("Peter's"), None);
        // Nor is a capitalised word inside a sentence.
        assert_eq!(spoken("Gibt's", false, &found), None);
    }

    #[test]
    fn the_phrase_list_reads() {
        let list = verb_nouns();
        assert!(list.len() > 150, "{}", list.len());
        let p = list.iter().find(|p| p.noun == "Entscheidung").unwrap();
        assert_eq!((p.verb, p.prep, p.plain, p.english), ("treffen", "", "entscheiden", "to make a decision"));
        for p in list {
            assert!(is_capitalized(p.noun) && !p.english.is_empty() && p.english.starts_with("to "), "{p:?}");
        }
    }
}
