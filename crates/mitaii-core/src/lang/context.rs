//! W62 (LANG-68): choosing between words that are written alike.
//!
//! Each word of a line has candidates: dictionary entries, or ways to take
//! it apart. Two tables from the pack weigh them: how often text used this
//! form as this entry, and which part of speech tends to follow which
//! (`crate::grammar`). The cheapest path through the line wins (Viterbi).
//! Without the tables (an older pack) the dictionary's own order stands.

use super::TokenPart;
use crate::dict::Entry;
use crate::grammar::Grammar;
use std::rc::Rc;

/// One way to read a word of the line.
#[derive(Debug, Clone, Default)]
pub(crate) struct Candidate {
    /// The entry; `None` for a word the dictionary does not have (a name).
    pub entry: Option<Rc<Entry>>,
    /// Part of speech for the order table; the entry's when empty.
    pub pos: &'static str,
    /// What came off or was split, for the popup.
    pub parts: Option<Vec<TokenPart>>,
    /// What form of its word this is, likeliest first.
    pub form: Vec<String>,
    /// The form with its marks (stress, vowels).
    pub marked: Option<String>,
    /// Romanisation of the form, when the language module knows better.
    pub roman: Option<String>,
    /// Extra cost in nats: the language's own judgement.
    pub cost: f32,
}

impl Candidate {
    pub fn of(entry: Rc<Entry>) -> Self {
        Self { entry: Some(entry), ..Default::default() }
    }

    pub fn tag(&self) -> &str {
        match &self.entry {
            _ if !self.pos.is_empty() => self.pos,
            Some(e) => e.first_pos(),
            None => "",
        }
    }
}

/// What stands between two words that ends a sentence, and what only
/// separates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Gap {
    /// Nothing but space.
    None,
    Punctuation,
    /// A sentence ends here, or the line starts.
    Sentence,
}

pub(crate) fn gap(text: &str) -> Gap {
    if text.chars().any(|c| ".!?…。！？؟۔\n♪".contains(c)) {
        Gap::Sentence
    } else if text.chars().any(|c| ",;:—–\"«»“”„()[]،؛".contains(c)) {
        Gap::Punctuation
    } else {
        Gap::None
    }
}

/// How much an order of entries says on its own: each one down is this much
/// less likely.
const STEP: f32 = 0.55;

/// Costs of a word's candidates from the word alone.
pub(crate) fn alone(form: &str, candidates: &[Candidate], grammar: Option<&Grammar>) -> Vec<f32> {
    let mut prior: Vec<f32> = (0..candidates.len()).map(|i| STEP.powi(i as i32)).collect();
    let sum: f32 = prior.iter().sum();
    prior.iter_mut().for_each(|p| *p /= sum.max(f32::EPSILON));
    let uses = grammar.map(|g| g.usage(form)).unwrap_or_default();
    let seen: f32 = uses.iter().map(|(_, s)| s).sum();
    // Several candidates may read the form as the same entry; they share its uses.
    let share = |c: &Candidate| -> f32 {
        let Some(id) = c.entry.as_ref().map(|e| e.id) else { return 0.0 };
        let same = candidates.iter().filter(|x| x.entry.as_ref().is_some_and(|e| e.id == id)).count().max(1);
        uses.iter().find(|(i, _)| *i == id).map_or(0.0, |(_, s)| *s) / same as f32
    };
    candidates
        .iter()
        .zip(prior)
        .map(|(c, p)| -(share(c) + (1.0 - seen).max(0.02) * p).max(1e-6).ln() + c.cost)
        .collect()
}

/// Puts each word's likeliest candidate first, the rest in the order of
/// their own costs. `words`: each word's key, its candidates, and what stands
/// before it.
pub(crate) fn choose(words: &mut [(String, Vec<Candidate>, Gap)], grammar: Option<&Grammar>) {
    let order = grammar.map(Grammar::order).filter(|o| !o.tags.is_empty());
    let costs: Vec<Vec<f32>> = words.iter().map(|(form, c, _)| alone(form, c, grammar)).collect();
    // best[i][k]: the cheapest way to word i read as candidate k, and the candidate before it.
    let mut best: Vec<Vec<(f32, usize)>> = Vec::with_capacity(words.len());
    for (i, (_, candidates, gap)) in words.iter().enumerate() {
        let tag = |c: &Candidate| order.and_then(|o| o.tag(c.tag()));
        let punct = order.and_then(|o| o.tag("punct"));
        let step = |from: Option<usize>, to: Option<usize>| match (order, from, to) {
            (Some(o), Some(a), Some(b)) => o.cost(a, b).clamp(-3.0, 4.0),
            _ => 0.0,
        };
        let row = candidates
            .iter()
            .zip(&costs[i])
            .map(|(c, own)| {
                let to = tag(c);
                if i == 0 || *gap == Gap::Sentence || words[i - 1].1.is_empty() {
                    let before = if i == 0 { (0.0, 0) } else { cheapest(&best[i - 1]) };
                    let start = if i == 0 || *gap == Gap::Sentence { step(Some(0), to) } else { 0.0 };
                    return (before.0 + own + start, before.1);
                }
                let (cost, from) = words[i - 1]
                    .1
                    .iter()
                    .enumerate()
                    .map(|(k, b)| {
                        let link = match gap {
                            // Across a comma the word before says little.
                            Gap::Punctuation => step(tag(b), punct) + step(punct, to),
                            _ => step(tag(b), to),
                        };
                        (best[i - 1][k].0 + link, k)
                    })
                    .min_by(|a, b| a.0.total_cmp(&b.0))
                    .unwrap_or((0.0, 0));
                (cost + own, from)
            })
            .collect();
        best.push(row);
    }
    let Some(last) = best.last() else { return };
    let mut at = cheapest(last).1;
    for i in (0..words.len()).rev() {
        let from = best[i].get(at).map_or(0, |b| b.1);
        let candidates = std::mem::take(&mut words[i].1);
        let mut rest: Vec<(f32, usize, Candidate)> = candidates.into_iter().enumerate().map(|(k, c)| (costs[i][k], k, c)).collect();
        rest.sort_by(|a, b| (a.1 != at).cmp(&(b.1 != at)).then(a.0.total_cmp(&b.0)));
        words[i].1 = rest.into_iter().map(|(_, _, c)| c).collect();
        at = from;
    }
}

/// The cheapest of a row and its number.
fn cheapest(row: &[(f32, usize)]) -> (f32, usize) {
    row.iter().enumerate().map(|(k, (c, _))| (*c, k)).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((0.0, 0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grammar::{EntryGrammar, GrammarData, Order};
    use crate::test_support::entry;
    use std::sync::Arc;

    fn grammar() -> Grammar {
        // After a verb a preposition is likely and a noun is not; after a determiner the other way round.
        let tags = ["", "noun", "verb", "prep", "det"].map(String::from).to_vec();
        let mut costs = vec![128u8; 25];
        costs[2 * 5 + 3] = 108;
        costs[2 * 5 + 1] = 148;
        costs[4 * 5 + 1] = 98;
        costs[4 * 5 + 3] = 168;
        let data = GrammarData {
            entries: vec![EntryGrammar { facts: vec![("x".into(), "y".into())], ..Default::default() }; 4],
            usage: vec![("bajo".into(), vec![(0, 120), (1, 120)])],
            order: Order { tags, costs },
        };
        let bytes = data.encode();
        let len = bytes.len();
        Grammar::open(Arc::new(bytes), 0..len).unwrap()
    }

    fn word(text: &str, list: &[(u32, &str)]) -> (String, Vec<Candidate>, Gap) {
        let c = list.iter().map(|(id, pos)| Candidate::of(Rc::new(entry(*id, text, pos, "x")))).collect();
        (text.into(), c, Gap::None)
    }

    #[test]
    fn the_word_before_decides_between_homographs() {
        let g = grammar();
        let first = |words: &[(String, Vec<Candidate>, Gap)]| words[1].1[0].tag().to_owned();
        let mut words = vec![word("viene", &[(3, "verb")]), word("bajo", &[(1, "noun"), (2, "prep")])];
        choose(&mut words, Some(&g));
        assert_eq!(first(&words), "prep");
        let mut words = vec![word("el", &[(4, "det")]), word("bajo", &[(1, "noun"), (2, "prep")])];
        choose(&mut words, Some(&g));
        assert_eq!(first(&words), "noun");
        // Without the tables the order given stands, and a costly reading goes last.
        let mut words = vec![word("el", &[(4, "det")]), word("bajo", &[(1, "noun"), (2, "prep")])];
        words[1].1[0].cost = 6.0;
        choose(&mut words, None);
        assert_eq!(first(&words), "prep");
        choose(&mut [], Some(&g));
    }

    #[test]
    fn knows_what_ends_a_sentence() {
        assert_eq!(gap(" "), Gap::None);
        assert_eq!(gap(", "), Gap::Punctuation);
        assert_eq!(gap("… "), Gap::Sentence);
    }
}
