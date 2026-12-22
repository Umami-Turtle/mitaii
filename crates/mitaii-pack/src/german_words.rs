//! Which German dictionary blocks are one word and which are two (W60).
//!
//! - KNOW-15: *die Bank* (*Bänke*) and *die Bank* (*Banken*), *der See* and
//!   *die See*, *umfahren* (*umfuhr*) and *umfahren* (*fuhr um*) are words of
//!   their own. Wiktionary lists them in separate blocks, and so many blocks
//!   that are not: the same noun with two genders (*der/das Joghurt*), a
//!   feminine form, an archaic namesake. [`Signature::same_word`] says which.
//! - Words Wiktionary only describes by another word: *Lehrer* is "agent noun
//!   of lehren: one who teaches …", *damit* "pronominal adverb of mit".
//!   [`described`] turns such a gloss into a meaning.
//! - Region and register labels (LANG-14).

use mitaii_core::dict::Sense;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

/// `word, part of speech, mark of the main word` for homographs whose first
/// block in Wiktionary is not the everyday word. Checked by hand.
const MAIN: &str = include_str!("../data/german-homographs.tsv");
/// `word, part of speech, start of the gloss that leads`. Checked by hand.
const FIRST_SENSES: &str = include_str!("../data/german-senses.tsv");

type Pairs = HashMap<(&'static str, &'static str), &'static str>;

fn table(text: &'static str) -> Pairs {
    text.lines()
        .filter(|l| !l.starts_with('#'))
        .filter_map(|l| {
            let mut f = l.split('\t');
            Some(((f.next()?, f.next()?), f.next()?.trim()))
        })
        .collect()
}

/// The mark ([`Signature::mark`]) of the word that keeps the plain key.
pub fn main_mark(word: &str, pos: &str) -> Option<&'static str> {
    static T: OnceLock<Pairs> = OnceLock::new();
    T.get_or_init(|| table(MAIN)).get(&(word, pos)).copied()
}

/// How the gloss that should come first begins, where evidence alone cannot tell.
pub fn first_sense(word: &str, pos: &str) -> Option<&'static str> {
    static T: OnceLock<Pairs> = OnceLock::new();
    T.get_or_init(|| table(FIRST_SENSES)).get(&(word, pos)).copied()
}

/// What tells words written alike apart.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Signature {
    /// "m", "f", "n"; several when the word has several.
    pub genders: Vec<char>,
    pub plurals: Vec<String>,
    /// A verb's past ("umfuhr", "fuhr um").
    pub past: Vec<String>,
    /// The meaningful words of each gloss.
    meanings: Vec<(HashSet<String>, HashSet<String>)>,
    /// Every sense is old, rare or regional.
    later: bool,
    /// "female equivalent of …", "nominalization of …".
    derived: bool,
}

const EMPTY_WORDS: &[&str] = &["the", "and", "something", "someone", "kind", "with", "for", "who", "that", "from", "used", "especially", "one"];

/// The words of a gloss, and those of the notes in its brackets.
fn meaning_words(gloss: &str) -> (HashSet<String>, HashSet<String>) {
    let mut depth = 0;
    let (mut plain, mut note) = (String::new(), String::new());
    for c in gloss.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        let (into, other) = if depth > 0 { (&mut note, &mut plain) } else { (&mut plain, &mut note) };
        into.push(if c == ')' { ' ' } else { c });
        if matches!(c, '(' | ')') {
            other.push(' ');
        }
    }
    let words = |text: &str| {
        text.to_lowercase()
            .split(|c: char| !c.is_ascii_alphabetic())
            .filter(|w| w.len() >= 3 && !EMPTY_WORDS.contains(w))
            .map(str::to_owned)
            .collect()
    };
    (words(&plain), words(&note))
}

impl Signature {
    pub fn new(genders: Vec<char>, plurals: Vec<String>, past: Vec<String>, senses: &[Sense], later: bool) -> Self {
        let first = senses.first().and_then(|s| s.glosses.first()).map_or("", String::as_str);
        Self {
            genders,
            plurals,
            past,
            meanings: senses.iter().filter_map(|s| s.glosses.first()).map(|g| meaning_words(g)).collect(),
            later,
            derived: first.starts_with("female ") || first.ends_with("(female)") || first.starts_with("nominali"),
        }
    }

    /// Whether a second block under the same spelling is the same word.
    pub fn same_word(&self, other: &Self, verb: bool) -> bool {
        let shares = |a: &[String], b: &[String]| a.iter().any(|x| b.contains(x));
        if verb {
            // An old or rare use with other forms ("schrieb unter", to sign) is no word to learn apart.
            return self.past.is_empty() || other.past.is_empty() || shares(&self.past, &other.past) || self.later || other.later || self.alike(other, 0.8);
        }
        if self.derived || other.derived {
            // "die Weise": the way and a wise woman; "der Alte" is written "Alter" only here.
            return true;
        }
        let genders_differ = !self.genders.is_empty() && !other.genders.is_empty() && !self.genders.iter().any(|g| other.genders.contains(g));
        if genders_differ {
            return self.alike(other, 0.5);
        }
        self.plurals.is_empty() || other.plurals.is_empty() || shares(&self.plurals, &other.plurals) || self.later || other.later || self.alike(other, 0.5)
    }

    /// A gloss of one is nearly a gloss of the other. One word with notes that
    /// say different things is no likeness: "bank (financial institution)" and
    /// "bank (collection of material in a body of water)".
    fn alike(&self, other: &Self, share: f64) -> bool {
        self.meanings.iter().any(|(a, a_note)| {
            other.meanings.iter().any(|(b, b_note)| {
                let both = a.intersection(b).count() as f64;
                let told_apart = a.len() == 1 && b.len() == 1 && !a_note.is_empty() && !b_note.is_empty() && a_note.is_disjoint(b_note);
                both > 0.0 && !told_apart && both / a.union(b).count() as f64 >= share
            })
        })
    }

    /// Takes in a block that is the same word.
    pub fn merge(&mut self, other: Self) {
        let extend = |a: &mut Vec<String>, b: Vec<String>| {
            for x in b {
                if !a.contains(&x) {
                    a.push(x);
                }
            }
        };
        if self.genders.is_empty() {
            self.genders = other.genders;
        }
        extend(&mut self.plurals, other.plurals);
        extend(&mut self.past, other.past);
        self.meanings.extend(other.meanings);
        self.later &= other.later;
    }

    /// "f:Banken", "umfuhr": as the registry of main words writes it.
    pub fn mark(&self) -> String {
        match self.past.first() {
            Some(past) => past.clone(),
            None => format!("{}:{}", self.genders.first().map(char::to_string).unwrap_or_default(), self.plurals.first().map_or("", String::as_str)),
        }
    }
}

/// The genders in a noun's headword template: "m", "n:m[uncommon],s,s", "f.sg".
pub fn genders(template: &str) -> Vec<char> {
    let head: &str = template.split([',', '.', '<', '(']).next().unwrap_or("");
    let mut out = Vec::new();
    for part in head.split(':') {
        let mut chars = part.chars();
        if let (Some(g @ ('m' | 'f' | 'n')), None | Some('[')) = (chars.next(), chars.next()) {
            out.push(g);
        }
    }
    out
}

// ------------------------------------------------- described by another word

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Agent,
    Female,
    Male,
    Diminutive,
    /// Gerunds, verbal nouns, causatives, collectives: a meaning only when Wiktionary adds one.
    Other,
}

const DESCRIBED: &[(&str, Kind)] = &[
    ("agent noun of ", Kind::Agent),
    ("female equivalent of ", Kind::Female),
    ("feminine of ", Kind::Female),
    ("female form of ", Kind::Female),
    ("male equivalent of ", Kind::Male),
    ("diminutive of ", Kind::Diminutive),
    ("gerund of ", Kind::Other),
    ("verbal noun of ", Kind::Other),
    ("causative of ", Kind::Other),
    ("collective of ", Kind::Other),
    ("nominalized feminine of ", Kind::Other),
    ("pronominal adverb of ", Kind::Other),
];

/// A gloss that describes a word by another, taken apart.
#[derive(Debug, Clone, PartialEq)]
pub struct Described {
    pub kind: Kind,
    /// The meaning Wiktionary adds: "teacher" in "female equivalent of Lehrer (“teacher”)".
    pub meaning: Option<String>,
}

/// Reads "agent noun of lehren: one who teaches, teacher", "gerund of husten: the act of coughing".
pub fn described(gloss: &str, target: &str) -> Option<Described> {
    let mut lower = gloss.to_owned();
    if let Some(first) = lower.get_mut(..1) {
        first.make_ascii_lowercase();
    }
    let (start, kind) = DESCRIBED.iter().find(|(p, _)| lower.starts_with(p))?;
    let rest = lower[start.len()..].trim_start();
    let rest = rest.strip_prefix(target).unwrap_or_else(|| rest.find([' ', ':', ';', ',']).map_or("", |i| &rest[i..])).trim();
    // “…” right after the word is what the other word means.
    let (quoted, rest) = match rest.strip_prefix("(“").and_then(|r| r.split_once("”)")) {
        Some((q, r)) => (Some(q.trim().to_owned()), r.trim()),
        None => (None, rest),
    };
    let own = rest.trim_start_matches([':', ';', ',', '.', ' ']).trim_end_matches('.').trim();
    let meaning = if own.chars().filter(|c| c.is_alphabetic()).count() >= 3 {
        Some(own.to_owned())
    } else {
        quoted.map(|q| from_target(*kind, &q)).filter(|_| *kind != Kind::Other)
    };
    Some(Described { kind: *kind, meaning })
}

/// How the made-up meaning of an agent noun starts.
pub const AGENT: &str = "person or thing that does this: ";

/// The meaning of a word made from another, from the other's gloss.
pub fn from_target(kind: Kind, gloss: &str) -> String {
    // The first word of the gloss: "teacher" of "teacher, instructor (at school)".
    let head = gloss.split(['(', ';', '[', ',']).next().unwrap_or(gloss).trim();
    match kind {
        Kind::Female => format!("{head} (female)"),
        Kind::Male => format!("{head} (male)"),
        Kind::Diminutive => format!("little {head}"),
        Kind::Agent => format!("{AGENT}{gloss}"),
        Kind::Other => gloss.to_owned(),
    }
}

/// Meanings Wiktionary leaves to the reader.
pub const PLAIN_WORDS: &[(&str, &str, &str)] = &[
    ("damit", "pronominal adverb of mit", "with it, with that, with them"),
    ("dabei", "pronominal adverb of bei", "there, present; with it, with one; at the same time"),
];

// ------------------------------------------------------------- region labels

/// Labels of a region, with the word in the gloss's own note that shows the
/// label belongs to the meaning and not to a second gender or plural.
pub const REGION_TAGS: &[(&str, &str)] = &[
    ("Austria", "Austria"),
    ("Austrian", "Austria"),
    ("Switzerland", "Switzerland"),
    ("Swiss", "Swi"),
    ("Liechtenstein", "Liechtenstein"),
    ("Bavaria", "Bavaria"),
    ("Southern-Germany", "outhern"),
    ("Northern-Germany", "orthern"),
    ("Western-Germany", "estern"),
    ("Eastern-Germany", "astern"),
    ("Central-Germany", "entral"),
    ("East-Germany", "East"),
    ("Upper-German", "Upper"),
    ("Rhineland", "Rhin"),
    ("Westphalia", "Westphalia"),
    ("Berlin", "Berlin"),
    ("Ruhrgebiet", "Ruhr"),
    ("Luxembourg", "Luxembourg"),
    ("Namibia", "Namibia"),
    ("regional", "regional"),
    ("dialectal", "dialect"),
];

/// Whether a region label belongs to this meaning.
pub fn region_label_holds(tag: &str, raw_gloss: &str) -> bool {
    REGION_TAGS.iter().find(|(t, _)| *t == tag).is_none_or(|(_, word)| raw_gloss.contains(word))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sense(g: &str) -> Sense {
        Sense { glosses: vec![g.into()], tags: None }
    }

    fn noun(g: &str, plural: &str, gloss: &str) -> Signature {
        let plurals = if plural.is_empty() { vec![] } else { vec![plural.into()] };
        Signature::new(g.chars().collect(), plurals, vec![], &[sense(gloss)], false)
    }

    #[test]
    fn tells_two_words_from_two_blocks() {
        assert!(!noun("f", "Bänke", "bench").same_word(&noun("f", "Banken", "bank (financial institution)"), false));
        // The same English word for two things, told apart in the brackets.
        assert!(!noun("f", "Bänke", "bank (collection of material in a body of water)").same_word(&noun("f", "Banken", "bank (financial institution)"), false));
        assert!(!noun("m", "Seen", "lake").same_word(&noun("f", "Seen", "sea, ocean"), false));
        // One word with two genders.
        assert!(noun("m", "Teile", "part, piece (of a whole)").same_word(&noun("n", "Teile", "part, piece (a physical object)"), false));
        assert!(noun("mn", "Joghurts", "yogurt").same_word(&noun("n", "Joghurts", "curd"), false));
        // A second block with the same forms adds meanings.
        assert!(noun("m", "Köpfe", "head").same_word(&noun("m", "Köpfe", "mind"), false));
        // A feminine form never takes the noun's place.
        assert!(noun("f", "Weisen", "way, manner").same_word(&noun("", "Weise", "wise man (female)"), false));
        // An archaic namesake with the same gender stays a meaning of the word.
        let mut old = noun("n", "Gesichte", "vision");
        old.later = true;
        assert!(noun("n", "Gesichter", "face").same_word(&old, false));
        assert!(!noun("n", "Tore", "gate").same_word(&Signature { later: true, ..noun("m", "Toren", "fool") }, false));
        let verb = |past: &str, gloss: &str| Signature::new(vec![], vec![], vec![past.into()], &[sense(gloss)], false);
        assert!(!verb("umfuhr", "to bypass, avoid").same_word(&verb("fuhr um", "to knock over"), true));
        assert_eq!(noun("f", "Banken", "bank").mark(), "f:Banken");
        assert_eq!(verb("fuhr um", "x").mark(), "fuhr um");
    }

    #[test]
    fn reads_genders_from_templates() {
        assert_eq!(genders("n:m[uncommon],s,s"), ['n', 'm']);
        assert_eq!(genders("f.sg"), ['f']);
        assert_eq!(genders("m,(e)s,^e"), ['m']);
        assert_eq!(genders("((<m,s:es>,<m.weak>))"), Vec::<char>::new());
        assert_eq!(genders("de"), Vec::<char>::new());
        assert_eq!(genders("+"), Vec::<char>::new());
    }

    #[test]
    fn words_described_by_another_get_a_meaning() {
        let read = |g: &str, t: &str| described(g, t).unwrap().meaning;
        assert_eq!(read("agent noun of lehren: one who teaches, teacher", "lehren").as_deref(), Some("one who teaches, teacher"));
        assert_eq!(read("agent noun of fahren; driver (person)", "fahren").as_deref(), Some("driver (person)"));
        assert_eq!(read("female equivalent of Lehrer (“teacher”)", "Lehrer").as_deref(), Some("teacher (female)"));
        assert_eq!(read("female equivalent of Fahrer", "Fahrer"), None);
        assert_eq!(read("gerund of husten: the act of coughing", "husten").as_deref(), Some("the act of coughing"));
        assert_eq!(read("gerund of haken", "haken"), None);
        assert_eq!(described("genitive singular of Berg", "Berg"), None);
        assert_eq!(from_target(Kind::Female, "driver (person)"), "driver (female)");
        assert_eq!(from_target(Kind::Diminutive, "house, building"), "little house");
    }

    #[test]
    fn region_labels_belong_to_the_meaning() {
        assert!(region_label_holds("Austria", "(Austria, Southern Germany) cream"));
        assert!(!region_label_holds("Austrian", "salary"));
        assert!(region_label_holds("colloquial", "salary"));
    }
}
