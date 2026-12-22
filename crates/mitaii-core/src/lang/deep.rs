//! W62 (LANG-10, LANG-63, LANG-68, LANG-69): Spanish, French, Russian, Korean, Arabic and
//! Thai in more depth than the generic analyser goes.
//!
//! One line at a time: split it into words (each language's own rules for
//! what is written together), gather the ways each word can be read, let
//! `context.rs` choose, then fill the tokens. What a language knows is in a
//! module of its own (`es.rs`, `fr.rs`, `ru.rs`, `ko.rs`, `ar.rs`, `th.rs`);
//! the tables come from the pack (`crate::grammar`). With an older pack that
//! has no tables the same code runs on the dictionary alone.

use super::context::{self, Candidate, Gap};
use super::generic::{self, entries_for, info_text, order_entries};
use super::support::WordMatch;
use super::{Expression, Token, TokenPart, ar, es, fr, ko, normalize, romanize, ru, th};
use super::{apply_entries, item_key};
use crate::dict::{Entry, Found, SHORT_GLOSS, short_gloss};
use std::rc::Rc;

/// The languages these modules cover.
pub(crate) fn covers(code: &str) -> bool {
    matches!(code, "es" | "fr" | "ru" | "ko" | "ar" | "th") || super::more::covers(code)
}

/// Where a word stands in its line.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Place<'a> {
    /// A capital here may only mark the start of a sentence.
    pub starts: bool,
    /// The whole line is in capitals.
    pub shouting: bool,
    /// Joined to the word before by a hyphen (French "dit-il").
    pub joined: bool,
    /// Joined to the word after by a hyphen.
    pub joins: bool,
    /// The words before and after it, in lower case; empty at the line's ends.
    pub before: &'a str,
    pub after: &'a str,
}

pub(crate) fn capitalized(text: &str) -> bool {
    text.chars().next().is_some_and(char::is_uppercase)
}

/// The dictionary's readings of `text` as it is written: one candidate per
/// entry, with what form of its word it is when the pack's tables say.
pub(crate) fn plain(code: &str, text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut entries = entries_for(code, text, found);
    // A capital finds names first; the ordinary word is wanted beside them.
    let lower = text.to_lowercase();
    if lower != text {
        for e in found.get(&lower).iter() {
            if !entries.iter().any(|x| x.id == e.id) {
                entries.push(e.clone());
            }
        }
    }
    order_entries(code, text, &mut entries);
    let mut out: Vec<Candidate> = entries.into_iter().map(|e| read(code, text, e, found)).collect();
    if matches!(code, "es" | "fr" | "ru") || super::more::capitals_mark_names(code) {
        weigh_capitals(code, text, place, &mut out);
    }
    out
}

/// One entry as a reading of `text`.
pub(crate) fn read(code: &str, text: &str, entry: Rc<Entry>, found: &Found) -> Candidate {
    let mut c = Candidate::of(entry.clone());
    if let Some(g) = found.grammar() {
        let readings = g.readings(code, entry.id, &entry.headword, text);
        if let Some(first) = readings.first() {
            // Forms that sound apart (но́ги, ноги́) are told apart later, by their codes.
            c.marked = Some(first.marked.clone());
            c.form = readings.iter().flat_map(|r| r.codes.iter().cloned()).collect();
        }
    }
    if c.marked.is_none() {
        c.marked = canonical(code, &entry, text);
    }
    c
}

/// The headword with its marks, when `text` is the headword.
fn canonical(code: &str, entry: &Entry, text: &str) -> Option<String> {
    let key = normalize::key(code, text);
    if normalize::key(code, &entry.headword) != key {
        return None;
    }
    entry.forms.iter().flatten().find(|f| normalize::key(code, f) == key).cloned()
}

/// Capitals in languages that keep them for names: "Sami" in the middle of a
/// sentence is a person, not the adjective, and "taro" is no "Taro".
fn weigh_capitals(code: &str, text: &str, place: Place, out: &mut Vec<Candidate>) {
    let later = super::more::covers(code);
    let lower = normalize::key(code, text);
    // W75: a word with an entry of its own is no unknown name ("Υπουργός").
    let mut listed = false;
    let capital = capitalized(text) && !place.shouting;
    let mut common = u32::MAX;
    let mut named = false;
    for c in out.iter_mut() {
        let Some(e) = &c.entry else { continue };
        let name = e.first_pos() == "name" || capitalized(&e.headword);
        if name && !capital && !place.shouting {
            c.cost += 5.0;
        } else if name && capital {
            named = true;
            c.cost += if place.starts { 1.0 } else { -1.5 };
        } else if capital && !place.starts {
            c.cost += 2.5;
            common = common.min(e.freq.unwrap_or(u32::MAX));
        }
        if e.first_pos() == "noun" && e.headword.chars().count() == 1 {
            c.cost += 3.0; // the name of a letter
        }
        if later {
            // W75: AD is no "ad", and Η is "the" at the start of a Greek line, not the number 8.
            let sign = e.headword.chars().all(char::is_uppercase);
            c.cost += if sign && e.headword != text { 4.0 } else if sign && e.headword.chars().count() == 1 { 3.0 } else { 0.0 };
            listed |= normalize::key(code, &e.headword) == lower;
        }
    }
    if capital && !listed && !place.starts && !named && !out.is_empty() && common > 15_000 && text.chars().count() > 1 {
        // A name the dictionary does not have.
        out.push(Candidate { pos: "name", cost: -2.0, ..Default::default() });
    }
}

fn candidates(code: &str, text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    match code {
        "es" => es::candidates(text, place, found),
        "fr" => fr::candidates(text, place, found),
        "ru" => ru::candidates(text, place, found),
        "ko" => ko::candidates(text, place.after, found),
        "ar" => ar::candidates(text, place, found),
        "he" => super::he::candidates(text, place, found), // W75
        "tr" => super::tr::candidates(text, place, found),
        _ if super::more::covers(code) => super::more::candidates(code, text, place, found),
        _ => th::candidates(text, found),
    }
}

fn split(code: &str, line: &str, found: &Found) -> Vec<Token> {
    let tokens = generic::segment_words(line);
    match code {
        "fr" => fr::split(tokens, found),
        "th" => th::split(tokens, found),
        _ => super::more::split(code, tokens, found), // W75
    }
}

/// Analyses one line.
fn line_tokens(code: &str, line: &str, found: &Found) -> Vec<Token> {
    let mut tokens = split(code, line, found);
    let letters: Vec<char> = line.chars().filter(|c| c.is_alphabetic()).collect();
    let shouting = letters.len() > 3 && letters.iter().filter(|c| c.is_uppercase()).count() * 5 > letters.len() * 4;
    let mut at: Vec<usize> = Vec::new();
    let mut words: Vec<(String, Vec<Candidate>, Gap)> = Vec::new();
    let mut between = String::from("\n");
    let lower: Vec<String> = tokens.iter().map(|t| if t.is_word { normalize::key(code, &t.text) } else { String::new() }).collect();
    for i in 0..tokens.len() {
        if !tokens[i].is_word {
            between.push_str(&tokens[i].text);
            continue;
        }
        let gap = context::gap(&between);
        let place = Place {
            starts: gap == Gap::Sentence || between.contains(['«', '"', '“', '„', '—', '–', ':', '(', '[', '¿', '¡']) || between.trim_start().starts_with("- "),
            shouting,
            joined: between == "-" || between == "‑",
            before: at.last().map_or("", |p: &usize| lower[*p].as_str()),
            after: (i + 1..tokens.len()).find(|j| tokens[*j].is_word).map_or("", |j| lower[j].as_str()),
            joins: tokens.get(i + 1).is_some_and(|t| matches!(t.text.as_str(), "-" | "‑")) && tokens.get(i + 2).is_some_and(|t| t.is_word),
        };
        words.push((normalize::key(code, &tokens[i].text), candidates(code, &tokens[i].text, place, found), gap));
        at.push(i);
        between.clear();
    }
    context::choose(&mut words, found.grammar());
    match code {
        "ru" => ru::settle(&mut words, found),
        "es" | "fr" => es::settle(&mut words),
        "ko" => super::ko_sense::settle(&mut words), // W75 (LANG-71)
        _ => {}
    }
    for (i, (_, candidates, _)) in at.into_iter().zip(words) {
        fill(code, &mut tokens[i], candidates);
        super::more::compound(code, &mut tokens[i], found); // W75
    }
    if code == "es" || code == "fr" {
        es::mark_reflexive(code, &mut tokens, found);
    }
    tokens
}

/// Writes the chosen reading, and the entries of the others after it, into
/// the token.
pub(crate) fn fill(code: &str, t: &mut Token, candidates: Vec<Candidate>) {
    let mut entries: Vec<Rc<Entry>> = Vec::new();
    for e in candidates.iter().filter_map(|c| c.entry.as_ref()) {
        if !entries.iter().any(|x| x.id == e.id) {
            entries.push(e.clone());
        }
    }
    let Some(best) = candidates.into_iter().next() else {
        t.item_key = Some(item_key(&normalize::key(code, &t.text), None));
        t.roman = romanize::for_word(code, &t.text, None, None);
        return;
    };
    match &best.entry {
        Some(e) => {
            apply_entries(t, &entries);
            t.item_key = Some(item_key(&e.headword, e.pos.first().map(String::as_str)));
        }
        // A name the dictionary does not have: the words written alike stay
        // out of it.
        None => {
            // A Korean noun it does not have, with particles taken off (수도승이다):
            // the noun alone is the word.
            let stem: Option<String> = best.parts.as_ref().filter(|_| code == "ko").map(|p| p.iter().take_while(|p| p.label.as_deref() != Some("attached")).map(|p| p.text.as_str()).collect());
            t.item_key = Some(item_key(&stem.clone().unwrap_or_else(|| normalize::key(code, &t.text)), None));
            t.lemma = stem.filter(|s| !s.is_empty() && *s != t.text);
        }
    }
    let headword_roman = best.entry.as_ref().and_then(|e| {
        let own = normalize::key(code, &e.headword) == normalize::key(code, &t.text);
        info_text(e, "roman").filter(|_| own || code == "th").map(str::to_owned)
    });
    t.roman = best.roman.or_else(|| match &best.marked {
        Some(m) if matches!(code, "ru" | "uk") => romanize::for_word(code, &like(&t.text, m), None, None),
        // Thai has no marked form to compare with: the entry's own romanisation is the word's.
        _ if code == "th" && headword_roman.is_some() => headword_roman,
        _ => romanize::for_word(code, &t.text, best.marked.as_deref(), headword_roman.as_deref()),
    });
    t.marked = best.marked.map(|m| like(&t.text, &m)).filter(|m| *m != t.text && worth_marking(code, m));
    t.form = (!best.form.is_empty()).then_some(best.form);
    t.parts = best.parts.filter(|p| !p.is_empty());
    if code == "th" {
        th::finish(t, best.entry.as_deref());
    }
}

/// Marks add something: a stress mark or ё in Russian, vowels in Arabic.
fn worth_marking(code: &str, marked: &str) -> bool {
    match code {
        "ru" | "uk" => marked.contains(['\u{0301}', 'ё', 'Ё']),
        "he" => marked.chars().any(super::he::is_point), // W75
        "ar" => marked.chars().any(|c| matches!(c, '\u{064B}'..='\u{0652}' | '\u{0670}')),
        _ => false,
    }
}

/// `marked` with the capitals of `text`.
fn like(text: &str, marked: &str) -> String {
    let mut letters = text.chars();
    if text.chars().filter(|c| c.is_alphabetic()).count() > 1 && text.chars().all(|c| !c.is_lowercase()) {
        return marked.to_uppercase();
    }
    if !letters.next().is_some_and(char::is_uppercase) {
        return marked.to_owned();
    }
    let mut out = marked.chars();
    out.next().map(|c| c.to_uppercase().chain(out).collect()).unwrap_or_default()
}

pub(crate) fn analyze(code: &str, lines: &[&str], found: &Found) -> Vec<Vec<Token>> {
    lines.iter().map(|line| line_tokens(code, line, found)).collect()
}

/// Entries for a word on its own, as a lookup at the cursor needs them.
pub(crate) fn match_word(code: &str, text: &str, sentence_initial: bool, found: &Found) -> Option<WordMatch> {
    let place = Place { starts: sentence_initial, ..Default::default() };
    let mut words = vec![(normalize::key(code, text), candidates(code, text, place, found), Gap::Sentence)];
    context::choose(&mut words, found.grammar());
    let list = words.pop()?.1;
    let mut entries: Vec<Rc<Entry>> = Vec::new();
    for e in list.iter().filter_map(|c| c.entry.as_ref()) {
        if !entries.iter().any(|x| x.id == e.id) {
            entries.push(e.clone());
        }
    }
    let best = entries.first()?;
    let lemma = (normalize::key(code, &best.headword) != normalize::key(code, text)).then(|| best.headword.clone());
    let reasons = list[0].parts.iter().flatten().skip(1).map(|p| p.text.clone()).collect();
    Some(WordMatch { entries, lemma, reasons })
}

/// A piece of a word with the entry it stands for.
pub(crate) fn part(text: &str, label: Option<&str>, form: Option<&str>, entry: Option<&Rc<Entry>>) -> TokenPart {
    TokenPart {
        text: text.to_owned(),
        label: label.map(str::to_owned),
        form: form.map(str::to_owned),
        lemma: entry.map(|e| e.headword.clone()),
        item_key: entry.map(|e| item_key(&e.headword, e.pos.first().map(String::as_str))),
        entry_ids: entry.map(|e| vec![e.id]),
    }
}

/// The first entry under `key` with one of the parts of speech.
pub(crate) fn entry_as(found: &Found, key: &str, pos: &[&str]) -> Option<Rc<Entry>> {
    let all = found.get(key);
    pos.iter().find_map(|p| all.iter().find(|e| e.first_pos() == *p).cloned())
}

/// Whether the dictionary's page for these words is a phrase worth marking.
pub(crate) fn accepts_expression(code: &str, entry: &Entry, tokens: &[&Token]) -> bool {
    if !matches!(code, "es" | "fr" | "ru" | "ar" | "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv" | "he") {
        return true;
    }
    let words = |s: &str| s.split([' ', '-', '\'', '’']).filter(|w| !w.is_empty()).count();
    let gloss = entry.senses.first().and_then(|s| s.glosses.first()).map_or("", String::as_str);
    // Only elided words, no space: "d'accord" means something of its own, "s'est" is "se + est".
    let glued = !entry.headword.contains([' ', '-'])
        && (entry.pos.iter().any(|p| p == "contraction") || gloss.contains(" + ") || gloss.contains("compound of ") || gloss.to_lowercase().contains("contraction of "));
    let said: usize = tokens.iter().filter(|t| t.is_word).map(|t| words(&t.text)).sum();
    !glued && words(&entry.headword) > 1 && words(&entry.headword) <= said + 1
}

/// Marks tokens `from..=to` as the expression `entry` stands for.
pub(crate) fn set_expression(tokens: &mut [Token], members: &[usize], entry: &Rc<Entry>) {
    let (Some(&from), Some(&to)) = (members.iter().min(), members.iter().max()) else { return };
    let expression = Expression {
        start: tokens[from].start,
        end: tokens[to].end,
        text: tokens[from..=to].iter().map(|t| t.text.as_str()).collect(),
        lemma: entry.headword.clone(),
        reading: None,
        entry_ids: vec![entry.id],
        gloss: short_gloss(entry, SHORT_GLOSS),
        item_key: item_key(&entry.headword, entry.pos.first().map(String::as_str)),
    };
    for m in members {
        tokens[*m].expression = Some(expression.clone());
    }
}

/// Verb phrases whose verb is not in its dictionary form: "tiene en cuenta"
/// is *tener en cuenta*, "il fait la vaisselle" is *faire la vaisselle*. The
/// shared pass (`expressions.rs`) only inflects a phrase's last word.
pub(crate) fn mark_verb_phrases(code: &str, tokens: &mut [Token], found: &Found) {
    if !matches!(code, "es" | "fr" | "ru" | "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv") {
        return;
    }
    let words: Vec<usize> = (0..tokens.len()).filter(|i| tokens[*i].is_word).collect();
    for (n, &i) in words.iter().enumerate() {
        if tokens[i].pos.as_deref() != Some("verb") || tokens[i].expression.is_some() {
            continue;
        }
        let Some(lemma) = tokens[i].lemma.clone() else { continue };
        let longest = (words.len() - n).min(6);
        for count in (2..=longest).rev() {
            let span = &words[n..n + count];
            // The words must follow each other with only spaces (or an elision) between.
            let between_ok = span.windows(2).all(|w| tokens[w[0] + 1..w[1]].iter().all(|t| t.text.trim().is_empty()));
            if !between_ok || span.iter().any(|k| tokens[*k].expression.is_some()) {
                continue;
            }
            let rest: String = tokens[span[0] + 1..=span[count - 1]].iter().map(|t| t.text.as_str()).collect();
            let key = normalize::key(code, &format!("{lemma}{rest}"));
            if let Some(e) = found.get(&key).iter().find(|e| e.first_pos() == "verb").cloned() {
                let members = span.to_vec();
                set_expression(tokens, &members, &e);
                break;
            }
        }
    }
}
