//! Word families (KNOW-20): knowing *entscheiden* makes *Entscheidung* more
//! likely understood.
//!
//! The language packs carry no derivation data yet, so a family link is one of:
//!
//! - **part**: a part of a compound the analyser split (LANG-22), given by the
//!   caller from the token's parts;
//! - **lemma**: the same lemma as another part of speech (German *Laufen*,
//!   noun, and *laufen*, verb);
//! - **derived**: a regular derivation (German *-ung*, *-heit*, *-keit*,
//!   *-er*, *-in*, *-schaft*, *-lich*, *-bar*, *un-*; Japanese *する* verbs,
//!   *-さ* nouns, *-的*), between two items keyed from dictionary entries.
//!   The rules are **Assumed** and only ever point at the other item's key:
//!   the hint shows only when the learner has a record of that item, which
//!   exists only for words the dictionary has.
//!
//! A relative raises the estimate ([`family_estimate`]) but never above
//! [`FAMILY_CAP`], so a word is never taken as known for its family: it is a
//! hint in the word panel ("you know entscheiden"), nothing more.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Link {
    Part,
    Lemma,
    Derived,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Relative {
    /// The relative's item key.
    pub key: String,
    /// Its dictionary form, to name it.
    pub lemma: String,
    pub link: Link,
}

/// A relative's estimate counts this much towards the word's (**Assumed**).
pub const FAMILY_SHARE: f64 = 0.6;
/// The family never lifts an estimate above this.
pub const FAMILY_CAP: f64 = 0.6;

/// The estimate of a word whose relatives have the given estimates.
pub fn family_estimate(own: f64, relatives: &[f64]) -> f64 {
    let best = relatives.iter().copied().fold(0.0, f64::max);
    let lifted = (best * FAMILY_SHARE).min(FAMILY_CAP);
    let p = own.max(lifted);
    (p * 100.0).round() / 100.0
}

fn split(key: &str) -> (&str, Option<&str>) {
    match key.split_once('|') {
        Some((lemma, d)) => (lemma, Some(d)),
        None => (key, None),
    }
}

fn lower_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) => c.to_lowercase().chain(chars).collect(),
        None => String::new(),
    }
}

fn upper_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// The items a word's family hint may name, by rule (not compound parts, which
/// the caller adds from the token). Base words first.
pub fn relatives(lang: &str, key: &str) -> Vec<Relative> {
    let primary = lang.split(['-', '_']).next().unwrap_or(lang);
    let (lemma, d) = split(key);
    let mut out: Vec<Relative> = Vec::new();
    let mut add = |lemma: String, pos: &str, link: Link| {
        let key = format!("{lemma}|{pos}");
        if lemma.chars().count() >= 2 && !out.iter().any(|r| r.key == key) {
            out.push(Relative { key, lemma, link });
        }
    };
    match (primary, d) {
        ("de", Some(pos)) => {
            let low = lower_first(lemma);
            let strip = |suffix: &str| lemma.strip_suffix(suffix).filter(|s| s.chars().count() >= 2);
            if pos == "noun" {
                if let Some(stem) = strip("ung") {
                    add(format!("{}en", lower_first(stem)), "verb", Link::Derived);
                    add(format!("{}n", lower_first(stem)), "verb", Link::Derived);
                }
                for suffix in ["heit", "keit"] {
                    if let Some(stem) = strip(suffix) {
                        add(lower_first(stem), "adj", Link::Derived);
                    }
                }
                if let Some(stem) = strip("erin") {
                    add(format!("{stem}er"), "noun", Link::Derived);
                } else if let Some(stem) = strip("in") {
                    add(stem.to_owned(), "noun", Link::Derived);
                }
                if let Some(stem) = strip("er") {
                    add(format!("{}en", lower_first(stem)), "verb", Link::Derived);
                    add(format!("{}n", lower_first(stem)), "verb", Link::Derived);
                }
                if let Some(stem) = strip("schaft") {
                    add(stem.to_owned(), "noun", Link::Derived);
                }
                // A verb used as a noun: das Laufen.
                if low.ends_with('n') {
                    add(low.clone(), "verb", Link::Lemma);
                }
            }
            if pos == "adj" {
                if let Some(stem) = strip("lich") {
                    add(upper_first(stem), "noun", Link::Derived);
                }
                if let Some(stem) = strip("bar") {
                    add(format!("{stem}en"), "verb", Link::Derived);
                    add(format!("{stem}n"), "verb", Link::Derived);
                }
                if let Some(rest) = lemma.strip_prefix("un").filter(|s| s.chars().count() >= 3) {
                    add(rest.to_owned(), "adj", Link::Derived);
                }
            }
            if pos == "verb" {
                add(upper_first(lemma), "noun", Link::Lemma);
            }
        }
        ("ja", Some(reading)) => {
            let pair = |suffix: &str, rsuffix: &str| {
                Some((lemma.strip_suffix(suffix)?, reading.strip_suffix(rsuffix)?))
            };
            if let Some((l, r)) = pair("する", "する").filter(|(l, _)| !l.is_empty()) {
                out.push(Relative { key: format!("{l}|{r}"), lemma: l.to_owned(), link: Link::Derived });
            }
            if let Some((l, r)) = pair("さ", "さ").filter(|(l, _)| !l.is_empty()) {
                out.push(Relative { key: format!("{l}い|{r}い"), lemma: format!("{l}い"), link: Link::Derived });
            }
            if let Some((l, r)) = pair("的", "てき").filter(|(l, _)| l.chars().count() >= 2) {
                out.push(Relative { key: format!("{l}|{r}"), lemma: l.to_owned(), link: Link::Derived });
            }
        }
        _ => {}
    }
    out.retain(|r| r.key != key);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(lang: &str, key: &str) -> Vec<String> {
        relatives(lang, key).into_iter().map(|r| r.key).collect()
    }

    #[test]
    fn links_german_derivations_to_their_base_words() {
        assert!(keys("de", "Entscheidung|noun").contains(&"entscheiden|verb".to_owned()));
        assert!(keys("de", "Wanderung|noun").contains(&"wandern|verb".to_owned()));
        assert_eq!(keys("de", "Freiheit|noun"), ["frei|adj"]);
        assert!(keys("de", "Möglichkeit|noun").contains(&"möglich|adj".to_owned()));
        assert!(keys("de", "Lehrer|noun").contains(&"lehren|verb".to_owned()));
        assert!(keys("de", "Lehrerin|noun").contains(&"Lehrer|noun".to_owned()));
        assert!(keys("de", "Freundschaft|noun").contains(&"Freund|noun".to_owned()));
        assert_eq!(keys("de", "freundlich|adj"), ["Freund|noun"]);
        assert!(keys("de", "trinkbar|adj").contains(&"trinken|verb".to_owned()));
        assert!(keys("de", "unmöglich|adj").contains(&"möglich|adj".to_owned()));
        assert!(keys("de", "Laufen|noun").contains(&"laufen|verb".to_owned()));
        assert_eq!(relatives("de", "Laufen|noun").last().unwrap().link, Link::Lemma);
        // Nothing for a word without a rule, or another language.
        assert!(keys("de", "Haus|noun").is_empty());
        assert!(keys("zh", "学习").is_empty());
    }

    #[test]
    fn links_japanese_suru_verbs_and_sa_nouns() {
        assert_eq!(keys("ja", "勉強する|べんきょうする"), ["勉強|べんきょう"]);
        assert_eq!(keys("ja", "高さ|たかさ"), ["高い|たかい"]);
        assert_eq!(keys("ja", "経済的|けいざいてき"), ["経済|けいざい"]);
    }

    #[test]
    fn a_family_lifts_an_estimate_but_never_to_known() {
        assert_eq!(family_estimate(0.1, &[0.95]), 0.57);
        assert_eq!(family_estimate(0.1, &[]), 0.1);
        assert_eq!(family_estimate(0.8, &[0.95]), 0.8);
        assert!(family_estimate(0.0, &[1.0]) <= FAMILY_CAP);
    }
}
