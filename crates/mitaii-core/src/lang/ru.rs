//! W62 (LANG-69): Russian. The pack's tables give every form with its stress
//! and ё, its case, number and person; here are the forms the tables leave
//! out (the endings of participles, their short forms), and the case a
//! preposition or an agreeing adjective decides.

use super::context::{Candidate, Gap};
use super::deep::{Place, plain, read};
use super::normalize;
use crate::dict::Found;

const CODE: &str = "ru";

/// The cases each preposition takes.
const TAKES: &[(&str, &[&str])] = &[
    ("в", &["prp", "loc", "acc"]), ("во", &["prp", "loc", "acc"]), ("на", &["prp", "loc", "acc"]), ("о", &["prp", "acc"]),
    ("об", &["prp", "acc"]), ("обо", &["prp", "acc"]), ("при", &["prp"]), ("к", &["dat"]), ("ко", &["dat"]),
    ("по", &["dat", "prp", "acc"]), ("благодаря", &["dat"]), ("вопреки", &["dat"]), ("согласно", &["dat"]),
    ("с", &["ins", "gen", "acc"]), ("со", &["ins", "gen", "acc"]), ("за", &["ins", "acc"]), ("под", &["ins", "acc"]),
    ("над", &["ins"]), ("перед", &["ins"]), ("передо", &["ins"]), ("между", &["ins", "gen"]),
    ("через", &["acc"]), ("про", &["acc"]), ("сквозь", &["acc"]), ("спустя", &["acc"]),
    ("у", &["gen"]), ("из", &["gen"]), ("изо", &["gen"]), ("от", &["gen"]), ("ото", &["gen"]), ("до", &["gen"]), ("без", &["gen"]),
    ("для", &["gen"]), ("около", &["gen"]), ("после", &["gen"]), ("кроме", &["gen"]), ("вместо", &["gen"]), ("против", &["gen"]),
    ("среди", &["gen"]), ("ради", &["gen"]), ("вокруг", &["gen"]), ("возле", &["gen"]), ("мимо", &["gen"]), ("из-за", &["gen"]), ("из-под", &["gen"]),
];

/// Adjective endings, each with the codes of the form, longest first.
const ENDINGS: &[(&str, &str)] = &[
    ("ыми", "ins.pl"), ("ими", "ins.pl"), ("ого", "gen.mn|acc.m.an"), ("его", "gen.mn|acc.m.an"), ("ому", "dat.mn"), ("ему", "dat.mn"),
    ("ая", "nom.f"), ("яя", "nom.f"), ("ую", "acc.f"), ("юю", "acc.f"), ("ое", "nom.n|acc.n"), ("ее", "nom.n|acc.n"),
    ("ые", "nom.pl|acc.pl.in"), ("ие", "nom.pl|acc.pl.in"), ("ых", "gen.pl|prp.pl|acc.pl.an"), ("их", "gen.pl|prp.pl|acc.pl.an"),
    ("ым", "ins.mn|dat.pl"), ("им", "ins.mn|dat.pl"), ("ом", "prp.mn"), ("ем", "prp.mn"),
    ("ой", "gen.f|dat.f|ins.f|prp.f"), ("ей", "gen.f|dat.f|ins.f|prp.f"), ("ою", "ins.f"), ("ею", "ins.f"),
];

/// Short participles: сделан, сделана, открыто, закрыты.
const SHORT: &[(&str, &str, &str)] = &[
    ("на", "нный", "short.f"), ("но", "нный", "short.n"), ("ны", "нный", "short.pl"), ("н", "нный", "short.m"),
    ("та", "тый", "short.f"), ("то", "тый", "short.n"), ("ты", "тый", "short.pl"), ("т", "тый", "short.m"),
];

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out = plain(CODE, text, place, found);
    if out.is_empty() {
        out = participle(text, found);
    }
    out
}

/// A participle or superlative in a form the tables do not list: the ending
/// is changed back and the verb found under its first form.
fn participle(text: &str, found: &Found) -> Vec<Candidate> {
    let key = normalize::key(CODE, text);
    let (body, reflexive) = match key.strip_suffix("ся") {
        Some(b) if b.ends_with(['я', 'е', 'о', 'й', 'х', 'м', 'и', 'у', 'ю']) => (b, "ся"),
        _ => (key.as_str(), ""),
    };
    let mut out: Vec<Candidate> = Vec::new();
    let mut add = |base: String, ending: Option<(&str, &str)>, codes: &str| {
        for e in found.get(&base).iter() {
            let c = read(CODE, &base, e.clone(), found);
            let kind = c.form.iter().find(|f| f.starts_with("ptcp") || f.contains("sup") || f.starts_with("nom.m"));
            let (Some(kind), false) = (kind, out.iter().any(|x| x.entry.as_ref().is_some_and(|y| y.id == e.id))) else { continue };
            let kind = if kind.starts_with("nom.m") { "" } else { kind.as_str() };
            let form = codes.split('|').map(|c| if kind.is_empty() { c.to_owned() } else { format!("{kind}.{c}") }).collect();
            // The stress stays where the first form has it, when that is not the ending.
            let marked = c.marked.as_deref().zip(ending).and_then(|(m, (from, to))| {
                let m = m.strip_suffix("ся").unwrap_or(m);
                Some(format!("{}{to}{reflexive}", m.strip_suffix(from)?))
            });
            out.push(Candidate { form, marked, pos: "adj", ..Candidate::of(e.clone()) });
        }
    };
    for (ending, codes) in ENDINGS {
        let Some(stem) = body.strip_suffix(ending).filter(|s| s.chars().count() > 2) else { continue };
        for first in ["ый", "ий", "ой"] {
            add(format!("{stem}{first}{reflexive}"), Some((first, ending)), codes);
        }
    }
    if out.is_empty() {
        let mut add = |base: String, codes: &str| {
            for e in found.get(&base).iter().filter(|e| e.first_pos() == "verb") {
                out.push(Candidate { form: vec![format!("ptcp.pst.pass.{codes}")], pos: "verb", ..Candidate::of(e.clone()) });
            }
        };
        for (ending, first, code) in SHORT {
            if let Some(stem) = body.strip_suffix(ending).filter(|s| s.chars().count() > 2) {
                add(format!("{stem}{first}"), code);
            }
        }
    }
    out
}

fn case_of(code: &str) -> Option<&str> {
    code.split('.').find(|a| matches!(*a, "nom" | "gen" | "dat" | "acc" | "ins" | "prp" | "loc" | "par" | "voc"))
}

/// Number and gender of an adjective form against a noun's: they must not
/// contradict each other.
fn fits(adjective: &str, noun: &str, gender: &str, animacy: &str) -> bool {
    let has = |c: &str, a: &str| c.split('.').any(|x| x == a);
    let case = |c: &str| case_of(c).map(|k| if k == "loc" { "prp" } else { k }).map(str::to_owned);
    if case(adjective) != case(noun) {
        return false;
    }
    let plural = has(noun, "pl");
    if plural != has(adjective, "pl") {
        return false;
    }
    if (has(adjective, "an") && animacy == "in") || (has(adjective, "in") && animacy == "an") {
        return false;
    }
    plural || gender.is_empty() || adjective.split('.').any(|x| matches!(x, "m" | "f" | "n" | "mn") && x.contains(gender)) || !adjective.split('.').any(|x| matches!(x, "m" | "f" | "n" | "mn"))
}

/// Settles the case: after a preposition only the cases it takes, and an
/// adjective and its noun in the same one.
pub(crate) fn settle(words: &mut [(String, Vec<Candidate>, Gap)], found: &Found) {
    let cased = |c: &Candidate| c.form.iter().any(|f| case_of(f).is_some());
    let mut i = 0;
    while i < words.len() {
        let takes = words[i].1.first().filter(|c| c.tag() == "prep").and(TAKES.iter().find(|(p, _)| *p == words[i].0)).map(|(_, c)| *c);
        let mut from = if takes.is_some() { i + 1 } else { i };
        let start = from;
        // The phrase: adjectives and the like, then a noun.
        let mut to = None;
        while from < words.len() && from < start + 5 && (from == start || words[from].2 == Gap::None) {
            let Some(c) = words[from].1.first() else { break };
            if matches!(c.tag(), "noun" | "name") {
                to = Some(from);
                break;
            }
            if !cased(c) && !matches!(c.tag(), "det" | "num" | "pron") {
                break;
            }
            from += 1;
        }
        let end = to.unwrap_or(start);
        if let Some(cases) = takes {
            // A line may end with the preposition ("Кто за?"): then there is nothing after it.
            let stop = (end + 1).min(from + 1).min(words.len());
            for w in &mut words[start.min(stop)..stop] {
                let Some(c) = w.1.first_mut() else { continue };
                let kept: Vec<String> = c.form.iter().filter(|f| case_of(f).is_some_and(|x| cases.contains(&x))).cloned().collect();
                if !kept.is_empty() {
                    c.form = kept;
                }
            }
        }
        if let Some(noun) = to {
            let entry = words[noun].1[0].entry.clone();
            let fact = |k: &str| entry.as_ref().and_then(|e| found.grammar()?.fact(e.id, k).map(str::to_owned)).unwrap_or_default();
            let (gender, animacy) = (fact("gender"), fact("animacy"));
            for k in start..noun {
                let (left, right) = words.split_at_mut(noun);
                let (a, n) = (&mut left[k].1[0], &mut right[0].1[0]);
                if !cased(a) || !cased(n) {
                    continue;
                }
                let adjective: Vec<String> = a.form.iter().filter(|f| n.form.iter().any(|g| fits(f, g, &gender, &animacy))).cloned().collect();
                let noun_forms: Vec<String> = n.form.iter().filter(|g| a.form.iter().any(|f| fits(f, g, &gender, &animacy))).cloned().collect();
                if !adjective.is_empty() && !noun_forms.is_empty() {
                    a.form = adjective;
                    n.form = noun_forms;
                }
            }
            restress(&mut words[noun], found);
            i = noun + 1;
        } else {
            i = i.max(start) + usize::from(takes.is_none());
        }
    }
}

/// The stress of the reading left: но́ги are legs, ноги́ is "of the leg".
fn restress(word: &mut (String, Vec<Candidate>, Gap), found: &Found) {
    let key = word.0.clone();
    let Some(c) = word.1.first_mut() else { return };
    let (Some(e), Some(g)) = (c.entry.as_ref(), found.grammar()) else { return };
    let readings = g.readings(CODE, e.id, &e.headword, &key);
    if readings.len() > 1
        && let Some(r) = readings.iter().find(|r| c.form.first().is_some_and(|f| r.codes.contains(f)))
    {
        c.marked = Some(r.marked.clone());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use std::rc::Rc;
    use crate::test_support::entry;

    fn word(text: &str, pos: &'static str, form: &[&str]) -> (String, Vec<Candidate>, Gap) {
        let entry = Rc::new(entry(1, text, pos, "x"));
        let form = form.iter().map(|f| (*f).to_owned()).collect();
        (text.to_owned(), vec![Candidate { form, ..Candidate::of(entry) }], Gap::None)
    }

    #[test]
    fn a_line_may_end_with_a_preposition() {
        let dict = MemoryDictionary::new([]);
        let found = Found::new(&dict);
        // "Кто за?" and "за" alone once stopped the engine.
        for mut words in [vec![word("кто", "pron", &["nom"]), word("за", "prep", &[])], vec![word("за", "prep", &[])], vec![]] {
            let before = words.len();
            settle(&mut words, &found);
            assert_eq!(words.len(), before);
        }
        // With a noun after it only the cases it takes are left.
        let mut words = vec![word("в", "prep", &[]), word("доме", "noun", &["dat.sg", "prp.sg"])];
        settle(&mut words, &found);
        assert_eq!(words[1].1[0].form, ["prp.sg"]);
    }
}
