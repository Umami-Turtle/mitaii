//! German *haben*, *sein* and *werden*: helper of another verb, or a verb of
//! its own (DICT-28, W60)? "Ich habe keine Zeit" is *to have*, "Ich habe ihn
//! gesehen" the perfect. The dictionary has both as meanings of one word; the
//! token's short meaning becomes the one this line uses, and the panel marks
//! the meaning that matches it.

use std::rc::Rc;

use super::Token;
use super::de_context::{MODALS, has_fact, is_participle};
use super::tagger::{before_in_clause, next_in_clause};
use crate::dict::{Entry, SHORT_GLOSS, short_gloss};
use crate::text::is_capitalized;

/// What the verb does in the line.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Use {
    /// A verb of its own: to have, to be, to become.
    Full,
    Perfect,
    Future,
    /// "würde … kommen"
    Would,
    Passive,
}

/// Words that join two clauses or two parts of one.
const JOINING: &[&str] = &["und", "oder", "aber", "sondern", "denn"];
/// Words that open a clause of their own, also where the comma is missing.
const OPENING: &[&str] = &["dass", "daß", "ob", "weil", "wenn", "bevor", "nachdem", "obwohl", "damit"];
const SUBJECTS: &[&str] = &["ich", "du", "er", "wir", "man"];
/// Verbs that stand as infinitives where others have a participle: "hat kommen müssen".
const WITH_INFINITIVE: &[&str] = &["können", "müssen", "sollen", "wollen", "dürfen", "mögen", "lassen", "sehen", "hören", "helfen", "brauchen"];
const WUERDE: &[&str] = &["würde", "würdest", "würden", "würdet", "würd"];

struct Line<'a> {
    tokens: &'a [Token],
    ranked: &'a [Vec<Rc<Entry>>],
}

impl Line<'_> {
    fn text(&self, i: usize) -> String {
        self.tokens[i].text.to_lowercase()
    }

    /// The word before is *zu*: "zu gehen" belongs to no helper here.
    fn after_zu(&self, i: usize) -> bool {
        before_in_clause(self.tokens, i).first().is_some_and(|j| self.text(*j) == "zu")
    }

    /// The entry of a word read as a verb here.
    fn verb(&self, i: usize) -> Option<&Entry> {
        let best = self.ranked[i].first()?;
        let nominal = is_capitalized(&self.tokens[i].text) && !before_in_clause(self.tokens, i).is_empty();
        (best.first_pos() == "verb" && !nominal && self.tokens[i].part_of.is_none()).then_some(best)
    }

    fn participle(&self, i: usize) -> bool {
        let lower = self.text(i);
        self.verb(i).is_some_and(|e| {
            let irregular = super::de_context::fact(e, "participle").is_some();
            is_participle(e, &lower) || !irregular && e.headword != lower && lower.ends_with('t') && e.headword.starts_with(['b', 'e', 'v', 'z']) || matches!(lower.as_str(), "worden" | "geworden" | "gewesen" | "gehabt")
        })
    }

    fn infinitive(&self, i: usize) -> bool {
        self.verb(i).is_some_and(|e| e.headword == self.text(i)) && !self.after_zu(i)
    }

    /// A verb with a person; of a form that is also the infinitive only the
    /// modals count, but not after another infinitive ("kommen können").
    fn finite(&self, i: usize) -> bool {
        if self.infinitive(i) && before_in_clause(self.tokens, i).first().is_some_and(|j| self.infinitive(*j)) {
            return false;
        }
        MODALS.contains(&self.text(i).as_str()) || self.verb(i).is_some_and(|e| e.headword != self.text(i)) && !self.participle(i)
    }

    /// The words after `i` that belong to its clause.
    fn after(&self, i: usize) -> Vec<usize> {
        let mut out = Vec::new();
        let mut at = i;
        while let Some(j) = next_in_clause(self.tokens, at) {
            let word = self.text(j);
            if OPENING.contains(&word.as_str()) || JOINING.contains(&word.as_str()) && self.starts_clause(j) {
                break;
            }
            out.push(j);
            at = j;
        }
        out
    }

    /// Another clause follows the joining word at `i`: "und bin gegangen",
    /// "und er schläft"; but "Brot und Käse gekauft".
    fn starts_clause(&self, i: usize) -> bool {
        let Some(next) = next_in_clause(self.tokens, i) else { return true };
        if SUBJECTS.contains(&self.text(next).as_str()) || self.infinitive(next) && next_in_clause(self.tokens, next).is_some_and(|j| !JOINING.contains(&self.text(j).as_str())) {
            return true;
        }
        let mut at = Some(next);
        while let Some(j) = at {
            if self.finite(j) {
                return true;
            }
            at = next_in_clause(self.tokens, j);
        }
        false
    }

    /// The verbs right before `i`, nearest first: "gesehen worden | ist".
    fn chain(&self, i: usize) -> Vec<usize> {
        before_in_clause(self.tokens, i).into_iter().filter(|j| self.text(*j) != "zu").take_while(|j| self.verb(*j).is_some()).collect()
    }

    /// The last word of the clause going on after one put in between: "Ich
    /// habe den Mann, der dort steht, gesehen."
    fn resumed(&self, i: usize) -> Option<usize> {
        let mut between = false;
        let mut words: Vec<usize> = Vec::new();
        let start = self.after(i).last().copied().unwrap_or(i) + 1;
        for (j, t) in self.tokens.iter().enumerate().skip(start) {
            if t.is_word {
                words.push(j);
                continue;
            }
            if !t.text.contains([',', '.', '!', '?', ':', ';', '–', '—', '…']) {
                continue;
            }
            if let Some(last) = words.last().copied() {
                let finite = words.iter().any(|w| self.finite(*w));
                if between && !finite && !JOINING.contains(&self.text(words[0]).as_str()) && (self.participle(last) || self.infinitive(last)) {
                    return Some(last);
                }
                between |= finite;
                words.clear();
            }
            if !t.text.contains(',') {
                return None;
            }
        }
        None
    }

    /// The verbs `i` may be the helper of: after it up to the next verb with
    /// a person, right before it, or after an inserted clause.
    fn partners(&self, i: usize) -> Vec<usize> {
        let mut out: Vec<usize> = self.after(i).into_iter().take_while(|j| !self.finite(*j)).filter(|j| self.verb(*j).is_some()).collect();
        if out.is_empty() {
            out = self.chain(i);
            out.reverse();
        }
        if out.is_empty() {
            out.extend(self.resumed(i));
        }
        out
    }

    fn haben(&self, i: usize) -> Use {
        let mut verbs = self.partners(i);
        verbs.extend(self.chain(i));
        let infinitives = verbs.iter().filter(|j| self.infinitive(**j)).count();
        let modal = verbs.last().is_some_and(|j| WITH_INFINITIVE.contains(&self.text(*j).as_str()) && self.infinitive(*j));
        if verbs.iter().any(|j| self.participle(*j)) || modal && infinitives > 1 { Use::Perfect } else { Use::Full }
    }

    fn sein(&self, i: usize) -> Use {
        let mut verbs = self.partners(i);
        verbs.extend(self.chain(i));
        let perfect = |j: &usize| matches!(self.text(*j).as_str(), "worden" | "geworden" | "gewesen") || self.participle(*j) && self.verb(*j).is_some_and(|e| has_fact(e, "auxiliary", "sein"));
        if verbs.iter().any(perfect) { Use::Perfect } else { Use::Full }
    }

    fn werden(&self, i: usize) -> Use {
        let text = self.text(i);
        if text == "worden" {
            return Use::Passive;
        }
        if text == "geworden" {
            return Use::Full;
        }
        let before = before_in_clause(self.tokens, i);
        let passive = |j: usize| self.participle(j) && !(self.infinitive(j) && self.has_object(j));
        // "muss gemacht werden", "wird gemacht werden müssen": the infinitive itself.
        if text == "werden" && before.iter().any(|j| self.finite(*j)) {
            return if before.first().is_some_and(|j| self.participle(*j)) { Use::Passive } else { Use::Full };
        }
        let would = WUERDE.contains(&text.as_str());
        match self.partners(i).iter().rfind(|j| self.participle(**j) || self.infinitive(**j)) {
            Some(&last) if passive(last) => Use::Passive,
            Some(_) => if would { Use::Would } else { Use::Future },
            // "Das würde ich nicht."; but "Es würde langweilig."
            None if would && !self.after(i).iter().any(|j| self.ranked[*j].first().is_some_and(|e| matches!(e.first_pos(), "noun" | "adj"))) => Use::Would,
            None => Use::Full,
        }
    }

    /// For forms that are infinitive and participle in one: "Ich werde das
    /// vergessen" has someone and something, "Das wird oft vergessen" only one.
    fn has_object(&self, i: usize) -> bool {
        let mut words = before_in_clause(self.tokens, i);
        words.reverse();
        let mut count = 0;
        let mut governed = false;
        for j in words {
            let Some(best) = self.ranked[j].first() else { continue };
            match best.first_pos() {
                "prep" => governed = true,
                "noun" | "name" | "pron" => {
                    if matches!(self.text(j).as_str(), "ich" | "du" | "wir") {
                        return true;
                    }
                    let own = matches!(best.first_pos(), "noun" | "name") || next_in_clause(self.tokens, j).is_none_or(|k| !is_capitalized(&self.tokens[k].text));
                    if own {
                        count += i32::from(!governed);
                        governed = false;
                    }
                }
                _ => {}
            }
        }
        count > 1
    }
}

/// Gives each *haben*, *sein* and *werden* the short meaning it has here.
pub(super) fn choose_meanings(tokens: &mut [Token], ranked: &[Vec<Rc<Entry>>]) {
    let mut chosen: Vec<(usize, String)> = Vec::new();
    let line = Line { tokens, ranked };
    for (i, entries) in ranked.iter().enumerate() {
        let Some(best) = entries.first().filter(|e| e.first_pos() == "verb" && line.tokens[i].part_of.is_none()) else { continue };
        let used = match best.headword.as_str() {
            "haben" => line.haben(i),
            "sein" => line.sein(i),
            "werden" => line.werden(i),
            _ => continue,
        };
        let says = |words: &str| best.senses.iter().position(|s| s.glosses.iter().any(|g| g.contains(words)));
        let at = match used {
            Use::Full => best.senses.iter().position(|s| !s.glosses.iter().any(|g| g.contains("forms the"))),
            Use::Perfect => says("perfect"),
            Use::Future => says("future tense"),
            Use::Would => says("forms the subjunctive"),
            Use::Passive => says("passive"),
        };
        if let Some(at) = at {
            let short = short_gloss(&Entry { senses: vec![best.senses[at].clone()], ..Entry::default() }, SHORT_GLOSS);
            // "to have; to own (to possess, …": uncut, so that the panel finds the meaning by it.
            let short = if short.ends_with('…') { short.split(" (").next().unwrap_or_default().to_owned() } else { short };
            chosen.push((i, short));
        }
    }
    for (i, gloss) in chosen {
        tokens[i].gloss = Some(gloss);
    }
}

#[cfg(test)]
mod tests {
    use crate::dict::{Entry, Info, InfoValue, MemoryDictionary, Sense};
    use crate::lang::de::analyze;
    use crate::test_support::entry;

    #[test]
    fn helpers_and_verbs_of_their_own_have_their_own_meaning() {
        let verb = |id: u32, headword: &str, glosses: &[&str], keys: &[&str], facts: &[(&str, &str)]| Entry {
            keys: keys.iter().map(|k| k.to_string()).collect(),
            senses: glosses.iter().map(|g| Sense { glosses: vec![g.to_string()], tags: None }).collect(),
            info: Some(Info(facts.iter().map(|(k, v)| (k.to_string(), InfoValue::One(v.to_string()))).collect())),
            ..entry(id, headword, "verb", "")
        };
        let d = MemoryDictionary::new([
            verb(1, "haben", &["forms the perfect aspect", "to have"], &["haben", "habe", "hat"], &[("participle", "gehabt")]),
            verb(2, "sein", &["to be", "forms the present perfect"], &["sein", "ist"], &[("participle", "gewesen")]),
            verb(3, "werden", &["will, forms the future tense", "would; forms the subjunctive", "to be done; forms the passive voice", "to become"], &["werden", "wird", "würde", "worden"], &[("participle", "geworden")]),
            verb(4, "sehen", &["to see"], &["sehen", "gesehen"], &[("participle", "gesehen"), ("auxiliary", "haben")]),
            verb(5, "gehen", &["to go"], &["gehen", "gegangen"], &[("participle", "gegangen"), ("auxiliary", "sein")]),
            entry(6, "Zeit", "noun", "time"),
            entry(7, "er", "pron", "he"),
            entry(8, "alt", "adj", "old"),
            entry(9, "dass", "conj", "that"),
        ]);
        let gloss = |line: &str, word: &str| analyze(&[line], &d).remove(0).into_iter().find(|t| t.text == word).unwrap().gloss.unwrap();
        for (line, word, want) in [
            ("er hat Zeit.", "hat", "to have"),
            ("er hat er gesehen.", "hat", "forms the perfect aspect"),
            ("dass er gesehen hat.", "hat", "forms the perfect aspect"),
            ("er ist alt.", "ist", "to be"),
            ("er ist gegangen.", "ist", "forms the present perfect"),
            ("er wird alt.", "wird", "to become"),
            ("er wird gehen.", "wird", "will, forms the future tense"),
            ("dass er gehen würde.", "würde", "would; forms the subjunctive"),
            ("er wird gesehen.", "wird", "to be done; forms the passive voice"),
        ] {
            assert_eq!(gloss(line, word), want, "{line}");
        }
    }
}
