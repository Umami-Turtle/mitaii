//! W62 (LANG-68): French. Elided words are words of their own (l'école is
//! *la* + *école*, qu'il, j'ai), while aujourd'hui and quelqu'un stay whole;
//! the -t- of "va-t-il" is only a sound; a pronoun after a hyphen is a
//! pronoun, and the word before it a verb ("puis-je", "donne-la").

use super::Token;
use super::context::Candidate;
use super::deep::{Place, entry_as, plain};
use super::normalize;
use crate::dict::Found;

const CODE: &str = "fr";

/// What an elided word is in full.
const ELIDED: &[(&str, &str)] = &[
    ("jusqu'", "jusque"), ("lorsqu'", "lorsque"), ("puisqu'", "puisque"), ("quoiqu'", "quoique"),
    ("presqu'", "presque"), ("quelqu'", "quelque"), ("entr'", "entre"),
    ("qu'", "que"), ("j'", "je"), ("l'", "le"), ("d'", "de"), ("n'", "ne"), ("s'", "se"), ("t'", "te"), ("m'", "me"), ("c'", "ce"), ("ç'", "ça"),
];

/// Words that keep their apostrophe.
const WHOLE: &[&str] = &[
    "aujourd'hui", "quelqu'un", "quelqu'une", "presqu'île", "presqu'îles", "d'abord", "d'accord", "d'ailleurs",
    "prud'homme", "prud'hommes", "p'tit", "p'tite", "p'tits", "p'tites", "m'sieur", "o'clock",
];

/// Subject and object pronouns that follow a verb after a hyphen.
const AFTER_VERB: &[&str] = &[
    "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ce", "moi", "toi", "lui", "leur", "le", "la",
    "les", "en", "y", "t",
];

pub(crate) fn split(tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len() + 4);
    for t in tokens {
        if t.is_word && t.text.contains(['\'', '’', 'ʼ']) {
            elide(t, found, &mut out);
        } else {
            out.push(t);
        }
    }
    // "va-t-il", "a-t-on": the t is only there to be said.
    for i in 2..out.len().saturating_sub(2) {
        if matches!(out[i].text.as_str(), "t" | "T") && hyphen(&out[i - 1]) && hyphen(&out[i + 1]) {
            out[i].is_word = false;
        }
    }
    out
}

fn hyphen(t: &Token) -> bool {
    matches!(t.text.as_str(), "-" | "‑" | "‐")
}

fn elide(t: Token, found: &Found, out: &mut Vec<Token>) {
    let key = normalize::key(CODE, &t.text);
    let first = ELIDED.iter().find(|(e, _)| key.starts_with(e) && key.len() > e.len());
    let Some((elided, _)) = first else {
        out.push(t);
        return;
    };
    if WHOLE.contains(&key.as_str()) || (*elided == "quelqu'") {
        out.push(t);
        return;
    }
    let at = t.text.char_indices().nth(elided.chars().count()).map_or(t.text.len(), |(i, _)| i);
    let head = Token::new(&t.text[..at], t.start, true);
    let rest = Token::new(&t.text[at..], head.end, true);
    out.push(head);
    // "qu'est", "s'l'": more than one may be written together.
    if rest.text.contains(['\'', '’', 'ʼ']) {
        elide(rest, found, out);
    } else {
        out.push(rest);
    }
}

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let key = normalize::key(CODE, text);
    let mut out = match ELIDED.iter().find(|(e, _)| *e == key) {
        Some((e, full)) => {
            let mut all = plain(CODE, full, Place { starts: true, ..place }, found);
            if *e == "l'" {
                // la is le's other half; both are written l'.
                all.retain(|c| c.tag() == "article" || c.tag() == "pron");
            }
            if *e == "s'" {
                // "s'il": if.
                for mut c in plain(CODE, "si", Place { starts: true, ..place }, found) {
                    c.cost += 1.0;
                    all.push(c);
                }
            }
            for c in &mut all {
                c.form.clear();
                if !matches!(c.tag(), "article" | "pron" | "prep" | "conj" | "adv" | "particle" | "det") {
                    c.cost += 4.0;
                }
            }
            if all.is_empty() { plain(CODE, text, place, found) } else { all }
        }
        // "puis-je": the old form of "je peux", which no table lists.
        None if key == "puis" && place.joins && place.after == "je" => {
            let mut all = plain(CODE, text, place, found);
            if let Some(e) = entry_as(found, "pouvoir", &["verb"]) {
                all.insert(0, Candidate { form: vec!["prs.1s".into()], ..Candidate::of(e) });
            }
            all
        }
        None => plain(CODE, text, place, found),
    };
    if place.joined && AFTER_VERB.contains(&key.as_str()) {
        out.iter_mut().filter(|c| c.tag() != "pron").for_each(|c| c.cost += 3.0);
    }
    if place.joins && AFTER_VERB.contains(&place.after) {
        // "puis-je" is of pouvoir.
        out.iter_mut().filter(|c| c.tag() != "verb").for_each(|c| c.cost += 4.0);
        out.iter_mut().filter(|c| c.tag() == "verb" && c.form.iter().any(|f| !f.starts_with("inf") && !f.starts_with("ptcp"))).for_each(|c| c.cost -= 2.0);
    }
    out
}
