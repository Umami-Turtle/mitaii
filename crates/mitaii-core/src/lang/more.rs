//! W75 (LANG-62): Italian, Portuguese, Polish, Ukrainian, Greek, Dutch,
//! Swedish, Persian, Urdu, Hindi, Indonesian and Vietnamese on top of what
//! `deep.rs` does for every language: which words are written together and
//! which are taken apart. Hebrew and Turkish have modules of their own
//! (`he.rs`, `tr.rs`).
//!
//! - **Italian**: elided words stand alone (l’amico, dell’acqua, c’è), pronouns
//!   come off verbs (dirlo, dammi) when the dictionary does not list the whole.
//! - **Persian, Urdu**: plural, "a", owner and comparison endings, joined or
//!   after a half-space (کتاب‌هایم: book, plural, my).
//! - **Indonesian**: -nya, -ku, -mu, -lah, -kah, di-, ku-.
//! - **Hindi, Urdu**: words in -ā bend with their noun (वाला, वाले, वाली).
//! - **Lao, Khmer, Burmese, Tibetan**: the line is split into the longest
//!   dictionary words, and small words go before nouns written alike.
//! - **Dutch, Swedish**: a compound the dictionary does not have is shown as
//!   the words it is made of (*zorgbehoefte*: care + need), like in German.
//! - **Vietnamese**: a word is one to four syllables written apart (học sinh);
//!   the line is split into dictionary words, the likeliest way. **Cantonese**
//!   (LANG-57) likewise, from characters.

use super::context::Candidate;
use super::deep::{Place, part, plain, read};
use super::{Token, normalize};
use crate::dict::{Entry, Found};
use std::rc::Rc;

pub(crate) fn covers(code: &str) -> bool {
    matches!(code, "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv" | "he" | "fa" | "ur" | "hi" | "tr" | "id" | "vi" | "yue") || unspaced(code)
}

/// Written without spaces, and too small a dictionary for more than finding the words.
fn unspaced(code: &str) -> bool {
    matches!(code, "lo" | "km" | "my" | "bo")
}

/// Languages whose capitals mark names.
pub(crate) fn capitals_mark_names(code: &str) -> bool {
    matches!(code, "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv" | "tr" | "id" | "vi")
}

pub(crate) fn split(code: &str, tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    match code {
        "it" => tokens.into_iter().flat_map(|t| elide(t, found)).collect(),
        "vi" => join_syllables(code, " ", SYLLABLES, tokens, found),
        "yue" => join_syllables(code, "", CHARACTERS, tokens, found),
        "el" => join_whatever(tokens),
        _ if unspaced(code) => super::generic::split_unspaced(code, tokens, found),
        _ => tokens,
    }
}

pub(crate) fn candidates(code: &str, text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out = match code {
        "it" => italian(text, place, found),
        "el" => greek(text, place, found),
        _ => plain(code, text, place, found),
    };
    // Urdu writes "in" and "I" alike; "in" is several times as common.
    if code == "ur" && !place.starts && normalize::key(code, text) == "میں" {
        out.iter_mut().filter(|c| c.tag() == "prep").for_each(|c| c.cost -= 1.5);
    }
    // "What! why! oh!" is seldom what a word of the line is.
    if out.len() > 1 {
        out.iter_mut().filter(|c| (c.tag() == "intj" || (code == "ur" && text == "ہے" && c.tag() == "particle")) && c.entry.as_ref().is_some_and(|e| e.freq.is_none_or(|f| f < 300))).for_each(|c| c.cost += 1.5);
    }
    // A word every line has is mostly the small word: और is "and" before it is "other".
    let small = |c: &Candidate| matches!(c.tag(), "conj" | "prep" | "pron" | "det" | "article" | "particle");
    if out.iter().any(|c| small(c) && c.entry.as_ref().is_some_and(|e| e.freq.is_some_and(|f| f < 400) || unspaced(code))) {
        out.iter_mut().filter(|c| matches!(c.tag(), "noun" | "adj" | "intj" | "verb" | "num")).for_each(|c| c.cost += 0.7);
    }
    if matches!(code, "hi" | "ur") {
        bend(code, text, found, &mut out);
    }
    let (before, behind) = attached(code);
    if !before.is_empty() || !behind.is_empty() {
        for c in cut(code, text, before, behind, found) {
            let known = out.iter().any(|o| o.entry.as_ref().map(|e| e.id) == c.entry.as_ref().map(|e| e.id));
            if !known {
                out.push(c);
            }
        }
    }
    out
}

// ---------------------------------------------------------------- Italian

/// What an elided word is in full.
const ELIDED: &[(&str, &str)] = &[
    ("dell'", "dello"), ("dall'", "dallo"), ("nell'", "nello"), ("sull'", "sullo"), ("all'", "allo"), ("coll'", "collo"), ("quell'", "quello"),
    ("quest'", "questo"), ("bell'", "bello"), ("sant'", "santo"), ("tutt'", "tutto"), ("mezz'", "mezzo"), ("nessun'", "nessuno"), ("ciascun'", "ciascuno"),
    ("qualcun'", "qualcuno"), ("quant'", "quanto"), ("quand'", "quando"), ("senz'", "senza"), ("anch'", "anche"), ("com'", "come"), ("dov'", "dove"),
    ("cos'", "cosa"), ("un'", "uno"), ("gl'", "gli"), ("l'", "lo"), ("d'", "di"), ("c'", "ci"), ("s'", "si"), ("m'", "mi"), ("t'", "ti"), ("v'", "vi"), ("n'", "ne"), ("ch'", "che"),
    ("dev'", "deve"), ("ev'", "ove"), ("grand'", "grande"), ("buon'", "buono"), ("pover'", "povero"),
];

fn elide(t: Token, found: &Found) -> Vec<Token> {
    let key = normalize::key("it", &t.text);
    let Some((elided, _)) = ELIDED.iter().find(|(e, _)| key.starts_with(e) && key.len() > e.len()) else { return vec![t] };
    // "d'accordo", "c'era" and "l'altro" are taken apart; a few are one word to everybody.
    if matches!(key.as_str(), "d'accordo" | "po'") || !t.is_word {
        return vec![t];
    }
    let at = t.text.char_indices().nth(elided.chars().count()).map_or(t.text.len(), |(i, _)| i);
    let head = Token::new(&t.text[..at], t.start, true);
    let rest = Token::new(&t.text[at..], head.end, true);
    let mut out = vec![head];
    out.extend(elide(rest, found));
    out
}

/// ό,τι "whatever" has a comma inside.
fn join_whatever(tokens: Vec<Token>) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    for t in tokens {
        if matches!(t.text.as_str(), "τι" | "ΤΙ")
            && let [.., o, comma] = out.as_slice()
            && matches!(o.text.as_str(), "ό" | "Ό" | "Ο")
            && comma.text == ","
        {
            let whole = Token::new(&format!("{},{}", o.text, t.text), o.start, true);
            out.truncate(out.len() - 2);
            out.push(whole);
        } else {
            out.push(t);
        }
    }
    out
}

/// Greek words that lose their last vowel before another.
const GREEK_ELIDED: &[(&str, &str)] = &[
    ("σ", "σε"), ("ν", "να"), ("τ", "το"), ("μ", "με"), ("θ", "θα"), ("γι", "για"), ("απ", "από"), ("κι", "και"), ("αφ", "από"), ("υπ", "υπό"), ("κατ", "κατά"), ("μετ", "μετά"), ("παρ", "παρά"), ("αλλ", "αλλά"), ("άσ", "άσε"), ("φέρ", "φέρε"), ("ό,τ", "ό,τι"),
];

fn greek(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let key = normalize::key("el", text);
    let short = key.trim_end_matches(['\'', '᾽']);
    let elided = short != key || key.chars().count() == 1;
    let Some((_, full)) = GREEK_ELIDED.iter().find(|(e, _)| elided && *e == short) else { return plain("el", text, place, found) };
    plain("el", full, Place { starts: true, ..place }, found)
}

/// Pronouns behind infinitives, gerunds, participles and commands.
const PRONOUNS: &[&str] = &["glielo", "gliela", "glieli", "gliele", "gliene", "melo", "mela", "meli", "mele", "mene", "telo", "tela", "teli", "tele", "tene", "celo", "cela", "celi", "cele", "cene", "velo", "vela", "veli", "vele", "vene", "selo", "sela", "seli", "sele", "sene", "gli", "mi", "ti", "si", "ci", "vi", "lo", "la", "li", "le", "ne"];

/// The forms of essere and avere that past participles stand behind.
const HELPING: &[&str] = &[
    "sono", "sei", "è", "siamo", "siete", "ero", "eri", "era", "eravamo", "eravate", "erano", "sarò", "sarai", "sarà", "saremo", "sarete", "saranno", "sarei", "saresti", "sarebbe", "saremmo", "sareste",
    "sarebbero", "sia", "siano", "fossi", "fosse", "fossimo", "foste", "fossero", "fu", "furono", "essere", "essersi", "essendo", "stato", "stata", "stati", "state", "ho", "hai", "ha", "abbiamo", "avete",
    "hanno", "avevo", "avevi", "aveva", "avevamo", "avevate", "avevano", "avrò", "avrai", "avrà", "avremo", "avrete", "avranno", "avrei", "avresti", "avrebbe", "avremmo", "avreste", "avrebbero", "abbia",
    "abbiano", "avessi", "avesse", "avessimo", "aveste", "avessero", "ebbe", "ebbero", "avere", "aver", "avendo", "viene", "vengono", "veniva", "venivano", "venne", "vennero",
];

/// Past participles agree ("sono andate"), and the tables list only the one in -o. Behind essere or avere the
/// participle is meant, whatever else is written alike ("siamo partiti": no parties, "sono andate": not "you go").
fn participle(key: &str, place: Place, found: &Found, out: &mut Vec<Candidate>) {
    let helped = HELPING.contains(&place.before);
    let (stem, code) = match key.char_indices().last() {
        Some((at, 'a')) => (&key[..at], "ptcp.pst.sg.f"),
        Some((at, 'i')) => (&key[..at], "ptcp.pst.pl.m"),
        Some((at, 'e')) => (&key[..at], "ptcp.pst.pl.f"),
        Some((_, 'o')) => (key, "ptcp.pst"),
        _ => return,
    };
    if stem.len() < 3 {
        return;
    }
    let base = if code == "ptcp.pst" { key.to_owned() } else { format!("{stem}o") };
    for e in found.get(&base).iter().filter(|e| e.first_pos() == "verb") {
        if !read("it", &base, e.clone(), found).form.iter().any(|f| f.starts_with("ptcp.pst")) {
            continue;
        }
        let form = vec![code.to_owned()];
        // "sono stata" is of essere far more often than of stare.
        let own = if e.headword == "essere" { 1.5 } else { 0.0 };
        match out.iter_mut().find(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
            Some(c) if helped => {
                c.form = form;
                c.cost -= 2.5 + own;
            }
            Some(_) => {}
            None => out.push(Candidate { form, cost: if helped { -2.5 - own } else { 0.5 }, ..Candidate::of(e.clone()) }),
        }
    }
}

fn italian(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let key = normalize::key("it", text);
    if let Some((_, full)) = ELIDED.iter().find(|(e, _)| *e == key) {
        let mut all = plain("it", full, Place { starts: true, ..place }, found);
        for c in plain("it", &key, Place { starts: true, ..place }, found) {
            if !all.iter().any(|x| x.entry.as_ref().map(|e| e.id) == c.entry.as_ref().map(|e| e.id)) {
                all.push(c);
            }
        }
        for c in &mut all {
            c.form.clear();
            if matches!(c.tag(), "verb" | "noun") && !matches!(*full, "deve" | "cosa") {
                c.cost += 3.0;
            }
        }
        return all;
    }
    let mut out = plain("it", text, place, found);
    participle(&key, place, found, &mut out);
    if !out.is_empty() {
        return out;
    }
    for pronouns in PRONOUNS {
        let Some(stem) = key.strip_suffix(pronouns).filter(|s| s.chars().count() > 1) else { continue };
        let mut bases = vec![stem.to_owned()];
        if stem.ends_with('r') {
            bases.extend([format!("{stem}e"), format!("{stem}re")]);
        }
        // dammi, dillo, fallo, stacci: the short commands double what follows.
        if let Some(short) = stem.strip_suffix(|c| pronouns.starts_with(c)).filter(|s| matches!(*s, "da" | "di" | "fa" | "sta" | "va")) {
            bases.push(short.to_owned());
        }
        for base in bases {
            for e in found.get(&base).iter().filter(|e| e.first_pos() == "verb") {
                let c = read("it", &base, e.clone(), found);
                if !c.form.is_empty() && !c.form.iter().any(|f| f.starts_with("inf") || f.starts_with("ger") || f.starts_with("imp.") || f.starts_with("ptcp")) {
                    continue;
                }
                let shown: String = text.chars().take(stem.chars().count()).collect();
                let parts = vec![part(&shown, None, c.form.first().map(String::as_str), Some(e)), part(pronouns, Some("attached"), None, super::deep::entry_as(found, pronouns, &["pron"]).as_ref())];
                out.push(Candidate { parts: Some(parts), ..c });
            }
        }
        if !out.is_empty() {
            break;
        }
    }
    out
}

// ------------------------------------------------------------ Hindi, Urdu

/// Endings of words in -ā and -nā that the pack's tables may not have: what
/// is written, what the dictionary form has there, whether it is a verb's.
const BEND_HI: &[(&str, &str, bool)] = &[("े", "ा", false), ("ी", "ा", false), ("ों", "ा", false), ("ों", "", false), ("ें", "", false), ("ियों", "ी", false), ("ियाँ", "ी", false), ("ियां", "ी", false)];
const BEND_UR: &[(&str, &str, bool)] = &[
    ("ے", "ا", false), ("ی", "ا", false), ("ے", "ہ", false), ("وں", "ا", false), ("وں", "ہ", false), ("وں", "", false), ("یں", "", false), ("یوں", "ی", false), ("یاں", "ی", false),
    ("تا", "نا", true), ("تی", "نا", true), ("تے", "نا", true), ("تیں", "نا", true), ("ا", "نا", true), ("یا", "نا", true), ("ی", "نا", true), ("ے", "نا", true), ("ئے", "نا", true), ("ئی", "نا", true),
    ("یں", "نا", true), ("ئیں", "نا", true), ("وں", "نا", true), ("ؤں", "نا", true), ("و", "نا", true), ("ؤ", "نا", true), ("نے", "نا", true), ("نی", "نا", true), ("", "نا", true),
];

fn bend(code: &str, text: &str, found: &Found, out: &mut Vec<Candidate>) {
    let key = normalize::key(code, text);
    let listed = !out.is_empty();
    for (written, full, verb) in if code == "ur" { BEND_UR } else { BEND_HI } {
        let Some(stem) = key.strip_suffix(&normalize::key(code, written)).filter(|s| s.chars().count() > 1) else { continue };
        // A bare verb stem is only a guess when nothing else is written so.
        if written.is_empty() && listed {
            continue;
        }
        for e in found.get(&format!("{stem}{full}")).iter() {
            let fits = if *verb { e.first_pos() == "verb" } else { matches!(e.first_pos(), "adj" | "noun" | "det" | "pron" | "particle" | "prep" | "num") };
            if e.first_pos() == "particle" && !matches!(*written, "ے" | "ی") && code == "ur" {
                continue;
            }
            let own = e.first_pos() == "pron" || normalize::key(code, &e.headword) == format!("{stem}{full}");
            if fits && own && !out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                let rare = (e.freq.unwrap_or(40_000) as f32 / 300.0).ln().max(0.0) * 0.5;
                // Urdu has no table of most verbs: کہا "said" is found here only.
                let cost = if listed && *verb && code == "ur" { rare - 0.5 } else if listed { 1.6 } else { 0.8 };
                out.push(Candidate { cost, ..Candidate::of(e.clone()) });
            }
        }
    }
}

// ---------------------------------------------------------- Dutch, Swedish

/// The shortest word taken for a compound, and the shortest part of one.
const MIN_COMPOUND: usize = 7;
const MIN_PART: usize = 3;

fn compound_part(key: &str, last: bool, found: &Found) -> Option<Rc<Entry>> {
    let all = found.get(key);
    let kinds: &[&str] = if last { &["noun", "adj", "verb"] } else { &["noun", "adj", "num", "prep", "adv", "verb"] };
    // Rare words make chance splits: every part must be one text uses.
    kinds.iter().find_map(|k| all.iter().find(|e| e.first_pos() == *k && e.freq.is_some_and(|f| f < 60_000) && (last || normalize::key("nl", &e.headword) == key)).cloned())
}

fn compound_parts(code: &str, word: &[char], found: &Found, depth: usize) -> Option<Vec<Rc<Entry>>> {
    let links: &[&str] = if code == "nl" { &["", "s", "en", "e", "n"] } else { &["", "s", "e", "u", "o"] };
    if word.len() < 2 * MIN_PART {
        return None;
    }
    // The longest last part first.
    for at in MIN_PART..=word.len() - MIN_PART {
        let left: String = word[..at].iter().collect();
        let right: String = word[at..].iter().collect();
        let Some(first) = links.iter().find_map(|l| compound_part(left.strip_suffix(l).filter(|s| s.chars().count() >= MIN_PART)?, false, found)).or_else(|| {
            // Swedish flicka → flick-, Dutch zorgen → zorg-.
            (code == "sv").then(|| compound_part(&format!("{left}a"), false, found)).flatten()
        }) else {
            continue;
        };
        if let Some(last) = compound_part(&right, true, found) {
            return Some(vec![first, last]);
        }
        if depth < 2
            && let Some(mut rest) = compound_parts(code, &word[at..], found, depth + 1)
        {
            rest.insert(0, first);
            return Some(rest);
        }
    }
    None
}

/// A compound the dictionary does not have, as the words it is made of.
pub(crate) fn compound(code: &str, t: &mut Token, found: &Found) {
    if !matches!(code, "nl" | "sv") || t.entry_ids.is_some() || super::deep::capitalized(&t.text) {
        return;
    }
    let key = normalize::key(code, &t.text);
    let letters: Vec<char> = key.chars().collect();
    if letters.len() < MIN_COMPOUND || !letters.iter().all(|c| c.is_alphabetic()) {
        return;
    }
    let Some(parts) = compound_parts(code, &letters, found, 0) else { return };
    t.lemma = Some(key.clone());
    t.pos = parts.last().map(|e| e.first_pos().to_owned());
    t.gloss = Some(parts.iter().map(|e| crate::dict::short_gloss(e, 30)).collect::<Vec<_>>().join(" + "));
    t.item_key = Some(super::item_key(&key, t.pos.as_deref()));
    t.parts = Some(parts.iter().map(|e| part(&e.headword, Some(&crate::dict::short_gloss(e, 40)), None, Some(e))).collect());
}

// ------------------------------------------------------ what is attached

/// Letters, code of what they say (see the extension's `lang-details/grammar.ts`), cost.
type Piece = (&'static str, &'static str, f32);

/// What may hang before and behind a word: (before, behind), longest first.
fn attached(code: &str) -> (&'static [Piece], &'static [Piece]) {
    match code {
        "fa" => (
            &[("نمی\u{200C}", "neg.prs", 0.4), ("می\u{200C}", "ongoing", 0.3), ("نمی", "neg.prs", 0.8), ("می", "ongoing", 0.8), ("ن", "neg", 1.0), ("ب", "sbj", 1.2)],
            &[
                ("\u{200C}هایشان", "pl+3p", 0.5), ("\u{200C}هایمان", "pl+1p", 0.5), ("\u{200C}هایتان", "pl+2p", 0.5), ("هایشان", "pl+3p", 0.6), ("هایمان", "pl+1p", 0.6), ("هایتان", "pl+2p", 0.6),
                ("\u{200C}هایم", "pl+1s", 0.5), ("\u{200C}هایت", "pl+2s", 0.5), ("\u{200C}هایش", "pl+3s", 0.5), ("هایم", "pl+1s", 0.6), ("هایت", "pl+2s", 0.6), ("هایش", "pl+3s", 0.6), ("\u{200C}هایی", "pl+a", 0.5), ("هایی", "pl+a", 0.6),
                ("\u{200C}های", "pl", 0.3), ("های", "pl", 0.4), ("\u{200C}ها", "pl", 0.3), ("ها", "pl", 0.4), ("\u{200C}ترین", "sup", 0.3), ("ترین", "sup", 0.5), ("\u{200C}تر", "cmp", 0.3), ("تر", "cmp", 0.6),
                ("\u{200C}شان", "3p", 0.6), ("شان", "3p", 0.8), ("\u{200C}مان", "1p", 0.6), ("مان", "1p", 0.9), ("\u{200C}تان", "2p", 0.6), ("تان", "2p", 0.9),
                ("\u{200C}ام", "1s", 0.6), ("\u{200C}ات", "2s", 0.6), ("\u{200C}اش", "3s", 0.6), ("ام", "1s", 1.2), ("اش", "3s", 1.2),
                ("\u{200C}اند", "have.3p", 0.2), ("\u{200C}ایم", "have.1p", 0.2), ("\u{200C}اید", "have.2p", 0.2),
                ("\u{200C}ای", "a", 0.5), ("یی", "a", 0.8), ("ای", "a", 1.0), ("ان", "pl", 1.2), ("ی", "a", 0.8), ("م", "1s", 1.4), ("ت", "2s", 1.6), ("ش", "3s", 1.2),
            ],
        ),
        "ur" => (&[], &[("وں", "pl", 0.8), ("یں", "pl", 0.8), ("یاں", "pl", 0.8)]),
        "id" => (
            &[("di", "pass", 0.7), ("ku", "by.1s", 1.0), ("kau", "by.2s", 1.0), ("se", "one", 1.4), ("ber", "ber", 1.5), ("ter", "ter", 1.5)],
            &[("nya", "3s", 0.5), ("ku", "1s", 0.8), ("mu", "2s", 0.8), ("lah", "stress", 0.6), ("kah", "q", 0.6), ("pun", "even", 0.7), ("kan", "kan", 1.3), ("i", "i", 1.8)],
        ),
        _ => (&[], &[]),
    }
}

/// Whether an entry can carry the piece.
fn carries(code: &str, piece: &str, entry: &Entry) -> bool {
    let pos = entry.first_pos();
    match (code, piece) {
        ("fa", "neg.prs" | "ongoing" | "neg" | "sbj") => pos == "verb",
        ("fa", piece) if piece.starts_with("have") => pos == "verb",
        ("fa", "1s" | "a") if pos == "verb" => true, // رفته‌ام "I have gone"
        ("fa", "cmp" | "sup") => matches!(pos, "adj" | "adv"),
        ("fa", _) => matches!(pos, "noun" | "adj" | "pron" | "prep" | "num" | "name"),
        ("ur", _) => pos == "noun",
        ("id", "pass" | "by.1s" | "by.2s" | "kan" | "i") => matches!(pos, "verb" | "noun" | "adj"),
        ("id", "one") => matches!(pos, "noun" | "counter" | "adj"),
        ("id", "1s" | "2s" | "3s") => !matches!(pos, "conj" | "name" | "particle" | "intj"),
        _ => !matches!(pos, "name" | "character" | "symbol"),
    }
}

/// Every way to take one piece off the front and one off the end that leaves a dictionary word.
fn cut(code: &str, text: &str, before: &[Piece], behind: &[Piece], found: &Found) -> Vec<Candidate> {
    let key = normalize::key(code, text);
    let mut out: Vec<Candidate> = Vec::new();
    let fronts = std::iter::once(None).chain(before.iter().filter(|p| key.starts_with(p.0)).map(Some));
    for front in fronts {
        let rest = &key[front.map_or(0, |p| p.0.len())..];
        let ends = std::iter::once(None).chain(behind.iter().filter(|p| rest.ends_with(p.0)).map(Some));
        for end in ends {
            if front.is_none() && end.is_none() {
                continue;
            }
            let stem = &rest[..rest.len() - end.map_or(0, |p| p.0.len())];
            if stem.chars().count() < 2 {
                continue;
            }
            for e in found.get(stem).iter() {
                if ![front, end].into_iter().flatten().all(|p| carries(code, p.1, e)) || out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                    continue;
                }
                // After ا and و a ی only links the next word: شورای شهر "council of the city".
                let link = code == "fa" && end.is_some_and(|p| p.0 == "ی") && stem.ends_with(['ا', 'و']);
                let codes = |p: &Piece| if link { "link" } else { p.1 }.split('+').map(|c| format!("{code}.{c}")).collect::<Vec<_>>().join("+");
                let mut parts = Vec::new();
                parts.extend(front.map(|p| part(p.0.trim_matches('\u{200C}'), Some("attached"), Some(&codes(p)), None)));
                parts.push(part(stem, None, None, Some(e)));
                parts.extend(end.map(|p| part(p.0.trim_matches('\u{200C}'), Some("attached"), Some(&codes(p)), None)));
                let rare = (e.freq.unwrap_or(40_000) as f32 / 1000.0).ln().max(0.0) * 0.4;
                let cost = 0.6 + rare + front.map_or(0.0, |p| p.2) + if link { 0.1 } else { end.map_or(0.0, |p| p.2) };
                out.push(Candidate { parts: Some(parts), cost, ..Candidate::of(e.clone()) });
            }
        }
    }
    out
}

// -------------------------------------------------- Vietnamese, Cantonese

/// The most syllables a word of the line is made of.
const SYLLABLES: usize = 4;
/// The most characters a Cantonese word is made of.
const CHARACTERS: usize = 8;

fn is_han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3FFFF}' | '々' | '〇')
}

/// The rank a longer word counts as at worst.
const LISTED: u32 = 6_000;

/// How likely a run of syllables is one word: from its rank, or a default for
/// words the ranks do not know. `None` when the dictionary has none.
fn word_cost(code: &str, text: &str, syllables: usize, found: &Found) -> Option<f32> {
    let key = normalize::key(code, text);
    let entries: Vec<Rc<Entry>> = found.get(&key).to_vec();
    let entries: Vec<&Rc<Entry>> = entries.iter().filter(|e| syllables == 1 || !matches!(e.first_pos(), "phrase")).collect();
    if entries.is_empty() {
        return None;
    }
    // A name of two words is only one when it is written as one.
    if code == "yue" {
        // Its ranks count words; one the ranks do not know is rare.
        return Some((entries.iter().filter_map(|e| e.freq).min().unwrap_or(150_000) as f32 + 20.0).ln());
    }
    if syllables > 1 && entries.iter().all(|e| e.first_pos() == "name") && !text.split(' ').all(super::deep::capitalized) {
        return None;
    }
    // The ranks count syllables, so they say little about longer words: being in the dictionary counts more.
    let rank = entries.iter().filter_map(|e| e.freq).min().unwrap_or(12_000);
    let rank = if syllables == 1 { rank } else { rank.min(LISTED) };
    Some((rank as f32 + 20.0).ln())
}

/// Joins the syllables of words: "học sinh" is one word, "student". Of all
/// the ways to read the run as dictionary words, the likeliest (the sum of the
/// logarithms of their ranks) wins.
fn join_syllables(code: &str, space: &str, longest: usize, tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // A run: words with exactly one space between them, or characters next to each other.
        let mut run = vec![i];
        let mut at = i;
        let joins = |t: &Token| t.is_word && (!space.is_empty() || t.text.chars().all(is_han));
        let step = if space.is_empty() { 1 } else { 2 };
        while joins(&tokens[at]) && at + step < tokens.len() && (step == 1 || tokens[at + 1].text == space) && joins(&tokens[at + step]) {
            at += step;
            run.push(at);
        }
        if run.len() == 1 {
            out.push(tokens[i].clone());
            i += 1;
            continue;
        }
        let n = run.len();
        let text = |from: usize, to: usize| tokens[run[from]..=run[to]].iter().map(|t| t.text.as_str()).collect::<String>();
        let mut best: Vec<(f32, usize)> = vec![(0.0, 0); n + 1];
        for end in 1..=n {
            best[end] = (1..=longest.min(end))
                .filter_map(|len| {
                    let from = end - len;
                    let cost = word_cost(code, &text(from, end - 1), len, found).or((len == 1).then_some(11.0))?;
                    Some((best[from].0 + cost, from))
                })
                .min_by(|a, b| a.0.total_cmp(&b.0))
                .unwrap_or((best[end - 1].0 + 11.0, end - 1));
        }
        let mut cuts = Vec::new();
        let mut end = n;
        while end > 0 {
            cuts.push((best[end].1, end - 1));
            end = best[end].1;
        }
        cuts.reverse();
        for (k, (from, to)) in cuts.iter().enumerate() {
            if k > 0 && !space.is_empty() {
                out.push(tokens[run[*from] - 1].clone());
            }
            out.push(Token::new(&text(*from, *to), tokens[run[*from]].start, true));
        }
        i = at + 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::dict::MemoryDictionary;
    use crate::lang::generic::analyze_in;
    use crate::test_support::entry;

    #[test]
    fn italian_elided_words_stand_alone() {
        let dict = MemoryDictionary::new([entry(1, "lo", "article", "the"), entry(2, "amico", "noun", "friend"), entry(3, "dello", "prep", "of the"), entry(4, "dire", "verb", "to say"), entry(5, "lo", "pron", "him, it")]);
        let t = &analyze_in("it", &["L’amico dell'amico vuole dirlo."], &dict)[0];
        let words: Vec<(&str, Option<&str>)> = t.iter().filter(|t| t.is_word).map(|t| (t.text.as_str(), t.lemma.as_deref())).collect();
        assert_eq!(words, [("L’", Some("lo")), ("amico", Some("amico")), ("dell'", Some("dello")), ("amico", Some("amico")), ("vuole", None), ("dirlo", Some("dire"))]);
        assert_eq!(t.iter().map(|t| t.text.as_str()).collect::<String>(), "L’amico dell'amico vuole dirlo.");
    }

    #[test]
    fn vietnamese_syllables_become_words() {
        let mut student = entry(1, "học sinh", "noun", "student");
        student.freq = Some(900);
        let mut study = entry(2, "học", "verb", "to study");
        study.freq = Some(300);
        let dict = MemoryDictionary::new([student, study, entry(3, "sinh", "verb", "to give birth"), entry(4, "tôi", "pron", "I")]);
        let t = &analyze_in("vi", &["Tôi là học sinh, tôi học."], &dict)[0];
        let words: Vec<&str> = t.iter().filter(|t| t.is_word).map(|t| t.text.as_str()).collect();
        assert_eq!(words, ["Tôi", "là", "học sinh", "tôi", "học"]);
        assert_eq!(t.iter().map(|t| t.text.as_str()).collect::<String>(), "Tôi là học sinh, tôi học.");
        assert_eq!(t[4].start, 7);
        assert_eq!(t[4].end, 15);
    }

    #[test]
    fn cantonese_characters_become_words() {
        let word = |id, w: &str, reading: &str, gloss: &str, rank| {
            let mut e = entry(id, w, "", gloss);
            e.pos.clear();
            e.reading = Some(reading.into());
            e.freq = Some(rank);
            e
        };
        let dict = MemoryDictionary::new([word(1, "你", "nei5", "you", 3), word(2, "喺度", "hai2 dou6", "be here", 100), word(3, "喺", "hai2", "at", 20), word(4, "度", "dou6", "place", 60), word(5, "搵", "wan2", "to look for", 90), word(6, "乜嘢", "mat1 je5", "what", 80)]);
        let t = &analyze_in("yue", &["你喺度搵乜嘢呀？"], &dict)[0];
        let words: Vec<(&str, Option<&str>)> = t.iter().filter(|t| t.is_word).map(|t| (t.text.as_str(), t.reading.as_deref())).collect();
        assert_eq!(words, [("你", Some("nei5")), ("喺度", Some("hai2 dou6")), ("搵", Some("wan2")), ("乜嘢", Some("mat1 je5")), ("呀", None)]);
        assert_eq!(t[1].start, 1);
        assert_eq!(t[1].end, 3);
    }

    #[test]
    fn persian_and_indonesian_endings_come_off() {
        let dict = MemoryDictionary::new([entry(1, "کتاب", "noun", "book"), entry(2, "بزرگ", "adj", "big")]);
        let t = &analyze_in("fa", &["کتاب\u{200C}هایم بزرگ\u{200C}تر"], &dict)[0];
        assert_eq!(t[0].lemma.as_deref(), Some("کتاب"));
        assert_eq!(t[0].parts.as_ref().unwrap()[1].form.as_deref(), Some("fa.pl+fa.1s"));
        assert_eq!(t[2].lemma.as_deref(), Some("بزرگ"));
        let dict = MemoryDictionary::new([entry(1, "buku", "noun", "book")]);
        let t = &analyze_in("id", &["Bukunya"], &dict)[0];
        assert_eq!(t[0].lemma.as_deref(), Some("buku"));
    }
}
