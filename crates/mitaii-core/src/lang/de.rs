//! German: inflected forms, verbs with separated prefixes, and compounds.

use super::generic::segment_words;
use super::support::Features;
use super::{LanguageSupport, Token, TokenPart, WordMatch, apply_entries, item_key, noun_gender};
use crate::dict::{Entry, Found, Lookup, short_gloss};
use crate::text::{capitalize, is_capitalized};
use crate::tokenizer::Tokenizer;
use std::rc::Rc;

/// German support: see the module documentation.
pub(crate) struct German;

impl LanguageSupport for German {
    fn name(&self) -> &'static str {
        "de"
    }

    fn features(&self) -> Features {
        Features {
            tokenizer: "unicode-words",
            reading_kind: Some("ipa"),
            has_lemmas: true,
            has_compounds: true,
            spaced: true,
        }
    }

    fn analyze(&self, lines: &[&str], _: Option<&Tokenizer>, found: &Found) -> Vec<Vec<Token>> {
        lines.iter().map(|line| analyze_line(line, found)).collect()
    }

    /// The pack lists inflected forms as keys, so ranking the surface form's
    /// entries is the deinflection. A lower-case piece of a compound
    /// ("versicherung") is tried as the noun it is.
    fn match_word(&self, text: &str, sentence_initial: bool, found: &Found) -> Option<WordMatch> {
        let mut entries = rank(text, sentence_initial, false, found);
        if entries.is_empty() && !is_capitalized(text) {
            entries = rank(&capitalize(text), false, false, found);
        }
        if entries.is_empty() {
            return None;
        }
        let lemma = Some(entries[0].headword.clone());
        Some(WordMatch {
            entries,
            lemma,
            reasons: Vec::new(),
        })
    }
}

/// A small preference for words that are frequent in everyday German: 2 for
/// the thousand most common, 1 for the next nine thousand.
fn frequency_bonus(e: &Entry) -> i32 {
    match e.freq {
        Some(rank) if rank <= 1_000 => 2,
        Some(rank) if rank <= 10_000 => 1,
        _ => 0,
    }
}

/// Prefixes that detach from their verb in main clauses ("Ich rufe dich an").
const SEPARABLE_PREFIXES: &[&str] = &[
    "ab",
    "an",
    "auf",
    "aus",
    "bei",
    "ein",
    "mit",
    "nach",
    "vor",
    "zu",
    "zurück",
    "weg",
    "her",
    "hin",
    "los",
    "fest",
    "weiter",
    "zusammen",
    "vorbei",
    "herum",
    "um",
    "durch",
    "über",
    "unter",
    "wieder",
    "teil",
    "statt",
    "heraus",
    "hinaus",
    "herein",
    "hinein",
    "herunter",
    "hinunter",
    "herauf",
    "hinauf",
    "zurecht",
    "fort",
    "entgegen",
    "gegenüber",
    "nieder",
    "heim",
    "frei",
    "hoch",
    "dabei",
    "davon",
    "dazu",
    "voraus",
    "rein",
    "raus",
    "rauf",
    "runter",
    "rüber",
    "ran",
    "rum",
    "kennen",
    "spazieren",
    "da",
    "dar",
    "empor",
    "vorüber",
    "zuvor",
];

/// Sounds inserted between the parts of a compound: Versicherung-s-karte,
/// Kranke-n-haus.
const LINKING: &[&str] = &["", "s", "es", "n", "en", "er", "e"];

const FUNCTION_POS: &[&str] = &["pron", "det", "article", "prep", "conj", "particle", "num"];
const CLAUSE_BREAK: &str = ",.;:!?…–—()«»„“”\"";
const SENTENCE_END: &str = ".!?…";

/// Words shorter than this are never taken for compounds.
const MIN_COMPOUND: usize = 7;
const MIN_PART: usize = 3;

fn has_any(text: &str, set: &str) -> bool {
    text.chars().any(|c| set.contains(c))
}

/// Orders entries for a surface form: the reading most likely meant comes
/// first.
///
/// `clause_ends` is true when punctuation closes the clause right after the
/// word. An uninflected word that is both an adjective and an adverb ("gar",
/// "eben", "ganz") is the adjective only there ("Das Fleisch ist gar."); with
/// more words after it, it is the adverb ("Ich weiß gar nicht mehr").
/// Attributive adjectives are inflected, so they never reach this choice.
fn rank(surface: &str, sentence_initial: bool, clause_ends: bool, found: &Found) -> Vec<Rc<Entry>> {
    let lower = surface.to_lowercase();
    let capitalized = is_capitalized(surface);
    let mut scored: Vec<(Rc<Entry>, i32)> = Vec::new();
    let mut add = |key: &str, base: i32, lowered: bool| {
        for e in found.get(key).iter() {
            let mut s = base;
            // A capital at the start of a sentence says nothing, so "Ich" may
            // equally be "ich".
            if e.headword == surface || (sentence_initial && e.headword == lower) {
                s += 3;
            }
            if FUNCTION_POS.contains(&e.first_pos()) && e.headword.to_lowercase() == lower {
                s += 2;
            }
            if e.is_common() {
                s += 1;
            }
            s += frequency_bonus(e);
            if !capitalized && e.headword == surface {
                match (e.first_pos(), clause_ends) {
                    ("adv", false) | ("adj", true) => s += 1,
                    _ => {}
                }
            }
            // German nouns are always capitalised, so a capital mid-sentence
            // points to a noun.
            let noun_like = matches!(e.first_pos(), "noun" | "name");
            if capitalized && !sentence_initial {
                s += if noun_like { 3 } else { -1 };
            }
            if !capitalized && noun_like {
                s -= 3;
            }
            // A noun keeps its capital, so one found only under the
            // lower-case spelling is listed there as something else: "die"
            // is in the pack as the article of "CIA".
            if lowered && noun_like {
                s -= 3;
            }
            match scored.iter_mut().find(|(seen, _)| seen.id == e.id) {
                Some(seen) => seen.1 = seen.1.max(s),
                None => scored.push((e.clone(), s)),
            }
        }
    };
    add(surface, 4, false);
    if lower != surface {
        add(&lower, if sentence_initial { 4 } else { 1 }, true);
    }
    scored.sort_by_key(|(_, score)| std::cmp::Reverse(*score));
    scored.into_iter().map(|(e, _)| e).collect()
}

fn pick_part(entries: &[Rc<Entry>]) -> Option<Rc<Entry>> {
    entries
        .iter()
        .find(|e| e.first_pos() == "noun")
        .or_else(|| entries.iter().find(|e| e.first_pos() == "adj"))
        .cloned()
}

/// Splits an unknown word into dictionary words:
/// Krankenversicherungskarte → Kranke + Versicherung + Karte.
fn split_compound(word: &[char], found: &Found, depth: u32) -> Option<Vec<Rc<Entry>>> {
    if depth > 3 || word.len() < 2 * MIN_PART {
        return None;
    }
    let text = |chars: &[char]| chars.iter().collect::<String>();
    let mut best: Option<Vec<Rc<Entry>>> = None;
    for i in (MIN_PART..=word.len() - MIN_PART).rev() {
        let left = &word[..i];
        let left_lower = text(left).to_lowercase();
        let mut head = None;
        for link in LINKING {
            let link_len = link.chars().count();
            if !left_lower.ends_with(link) || left.len() < link_len + MIN_PART {
                continue;
            }
            let stem = capitalize(&text(&left[..left.len() - link_len]));
            head = pick_part(&found.get(&stem));
            // "Kranken-" comes from "Kranke": try restoring a dropped -e as well.
            if head.is_none() && matches!(*link, "n" | "en") {
                head = pick_part(&found.get(&format!("{stem}e")));
            }
            if head.is_some() {
                break;
            }
        }
        let Some(head) = head else { continue };
        let right = &word[i..];
        let rest = match pick_part(&found.get(&capitalize(&text(right)))) {
            Some(tail) => vec![tail],
            None => match split_compound(right, found, depth + 1) {
                Some(rest) => rest,
                None => continue,
            },
        };
        if best.as_ref().is_none_or(|b| rest.len() + 1 < b.len()) {
            let mut candidate = vec![head];
            candidate.extend(rest);
            best = Some(candidate);
        }
    }
    best
}

/// A clause-final prefix and a verb earlier in the same clause it may belong to.
struct Separated {
    verb: usize,
    prefix: usize,
    combined: String,
}

fn find_separated(tokens: &[Token], verbs: &[Option<String>]) -> Vec<Separated> {
    let mut out = Vec::new();
    let mut clause_start = 0;
    for i in 0..=tokens.len() {
        if let Some(t) = tokens.get(i)
            && (t.is_word || !has_any(&t.text, CLAUSE_BREAK))
        {
            continue;
        }
        // The clause is tokens[clause_start..i]: take its last word.
        if let Some(last) = (clause_start..i).rev().find(|k| tokens[*k].is_word) {
            let prefix = tokens[last].text.to_lowercase();
            if last > clause_start && SEPARABLE_PREFIXES.contains(&prefix.as_str()) {
                for (v, headword) in verbs.iter().enumerate().take(last).skip(clause_start) {
                    if let Some(headword) = headword {
                        out.push(Separated {
                            verb: v,
                            prefix: last,
                            combined: format!("{prefix}{headword}"),
                        });
                    }
                }
            }
        }
        clause_start = i + 1;
    }
    out
}

fn analyze_line(line: &str, found: &Found) -> Vec<Token> {
    let mut tokens = segment_words(line);

    // Pass 1: every surface form, plus its lower-case spelling.
    let mut verbs: Vec<Option<String>> = vec![None; tokens.len()];
    // W57 (LANG-27): each word's ranked entries, for the context rules.
    let mut ranked_all: Vec<Vec<Rc<Entry>>> = vec![Vec::new(); tokens.len()];
    let mut sentence_initial = true;
    // Whether punctuation follows each token directly. A line that simply
    // stops does not count: captions break lines in the middle of sentences.
    let clause_ends: Vec<bool> = (0..tokens.len())
        .map(|i| {
            tokens[i + 1..]
                .iter()
                .find(|next| next.is_word || !next.text.trim().is_empty())
                .is_some_and(|next| !next.is_word)
        })
        .collect();
    for (i, t) in tokens.iter_mut().enumerate() {
        if !t.is_word {
            if has_any(&t.text, SENTENCE_END) {
                sentence_initial = true;
            }
            continue;
        }
        let mut entries = rank(&t.text, sentence_initial, clause_ends[i], found);
        // Spoken German drops "es" onto the word before: "hab's", "geht's".
        if entries.is_empty()
            && let Some(stem) = t
                .text
                .strip_suffix("'s")
                .or_else(|| t.text.strip_suffix("’s"))
        {
            entries = rank(stem, sentence_initial, clause_ends[i], found);
        }
        verbs[i] = entries
            .iter()
            .find(|e| e.first_pos() == "verb")
            .map(|e| e.headword.clone());
        apply_entries(t, &entries);
        ranked_all[i] = entries;
        sentence_initial = false;
    }
    // W57 (LANG-27, LANG-61): article or pronoun, possessive or verb, adjective or adverb, by the neighbours.
    for i in super::tagger::german(&mut tokens, &mut ranked_all) {
        verbs[i] = ranked_all[i]
            .iter()
            .find(|e| e.first_pos() == "verb")
            .map(|e| e.headword.clone());
    }

    // Pass 2: separable verbs and compounds. Which words are still unknown is
    // settled before either changes anything.
    let unknown: Vec<usize> = (0..tokens.len())
        .filter(|i| {
            tokens[*i].is_word
                && tokens[*i].entry_ids.is_none()
                && tokens[*i].text.chars().count() >= MIN_COMPOUND
        })
        .collect();

    for p in find_separated(&tokens, &verbs) {
        let combined: Vec<Rc<Entry>> = found
            .get(&p.combined)
            .iter()
            .filter(|e| e.first_pos() == "verb")
            .cloned()
            .collect();
        if combined.is_empty() || tokens[p.verb].part_of.is_some() || tokens[p.verb].parts.is_some()
        {
            continue;
        }
        let prefix_text = tokens[p.prefix].text.clone();
        apply_entries(&mut tokens[p.verb], &combined);
        tokens[p.verb].parts = Some(vec![TokenPart {
            text: prefix_text,
            label: Some("separable prefix".into()),
            ..Default::default()
        }]);
        apply_entries(&mut tokens[p.prefix], &combined);
        tokens[p.prefix].part_of = Some(p.verb as u32);
    }

    for i in unknown {
        let word: Vec<char> = tokens[i].text.chars().collect();
        let Some(parts) = split_compound(&word, found, 0) else {
            continue;
        };
        let t = &mut tokens[i];
        t.lemma = Some(t.text.clone());
        t.pos = Some("noun".into());
        // A compound takes the gender of its last part: die Haustür.
        t.gender = parts.last().and_then(|e| noun_gender(e));
        t.gloss = Some(
            parts
                .iter()
                .map(|e| short_gloss(e, 30))
                .collect::<Vec<_>>()
                .join(" + "),
        );
        t.parts = Some(
            parts
                .iter()
                .map(|e| TokenPart {
                    text: e.headword.clone(),
                    lemma: Some(e.headword.clone()),
                    label: Some(short_gloss(e, 40)),
                    // Each part is an item of its own, so a compound of
                    // known parts can read as "likely understandable".
                    item_key: Some(item_key(&e.headword, Some(e.first_pos()))),
                    entry_ids: Some(vec![e.id]),
                })
                .collect(),
        );
    }

    for t in tokens.iter_mut().filter(|t| t.is_word) {
        t.item_key = Some(item_key(
            t.lemma.as_deref().unwrap_or(&t.text),
            t.pos.as_deref(),
        ));
    }
    tokens
}

pub fn analyze(lines: &[&str], dict: &dyn Lookup) -> Vec<Vec<Token>> {
    German.analyze(lines, None, &Found::new(dict))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Info, InfoValue, MemoryDictionary};
    use crate::test_support::entry;

    fn dict() -> MemoryDictionary {
        let keyed = |headword: &str, pos: &str, gloss: &str, id: u32, keys: &[&str]| Entry {
            keys: keys.iter().map(|k| k.to_string()).collect(),
            ..entry(id, headword, pos, gloss)
        };
        MemoryDictionary::new([
            entry(1, "ich", "pron", "I"),
            entry(2, "Ich", "noun", "ego"),
            keyed("du", "pron", "you", 3, &["du", "dich", "dir"]),
            keyed(
                "rufen",
                "verb",
                "to call out, to shout",
                4,
                &["rufen", "rufe", "rufst", "ruft", "rief", "gerufen"],
            ),
            keyed(
                "anrufen",
                "verb",
                "to call by telephone",
                5,
                &["anrufen", "angerufen", "anzurufen"],
            ),
            entry(6, "an", "prep", "at, on"),
            entry(7, "morgen", "adv", "tomorrow"),
            Entry {
                info: Some(Info(vec![("gender".into(), InfoValue::One("m".into()))])),
                ..entry(8, "Morgen", "noun", "morning")
            },
            keyed(
                "der",
                "article",
                "the",
                9,
                &["der", "die", "das", "den", "dem"],
            ),
            keyed(
                "gehen",
                "verb",
                "to go",
                10,
                &["gehen", "gehe", "geht", "ging", "gegangen"],
            ),
            keyed("sein", "verb", "to be", 11, &["sein", "ist", "war", "bin"]),
            keyed(
                "schön",
                "adj",
                "beautiful",
                12,
                &["schön", "schöne", "schöner", "schönes"],
            ),
            keyed(
                "Kranke",
                "noun",
                "sick person",
                13,
                &["Kranke", "Kranken", "Kranker"],
            ),
            keyed(
                "Versicherung",
                "noun",
                "insurance",
                14,
                &["Versicherung", "Versicherungen"],
            ),
            keyed("Karte", "noun", "card", 15, &["Karte", "Karten"]),
            keyed("Haus", "noun", "house", 16, &["Haus", "Hauses", "Häuser"]),
            keyed("Tür", "noun", "door", 17, &["Tür", "Türen"]),
            keyed(
                "warten",
                "verb",
                "to wait",
                18,
                &["warten", "warte", "wartet"],
            ),
            entry(19, "auf", "prep", "on, onto"),
            keyed("hören", "verb", "to hear", 20, &["hören", "höre", "hört"]),
            entry(21, "aufhören", "verb", "to stop"),
        ])
    }

    fn run(line: &str) -> Vec<Token> {
        analyze(&[line], &dict()).remove(0)
    }

    fn words(tokens: &[Token]) -> Vec<&Token> {
        tokens.iter().filter(|t| t.is_word).collect()
    }

    fn lemmas(tokens: &[Token]) -> Vec<&str> {
        words(tokens)
            .iter()
            .map(|t| t.lemma.as_deref().unwrap_or(""))
            .collect()
    }

    #[test]
    fn resolves_inflected_forms_to_their_lemma() {
        let tokens = run("Ich ging.");
        let w = words(&tokens);
        assert_eq!(w[0].lemma.as_deref(), Some("ich"));
        assert_eq!(w[1].lemma.as_deref(), Some("gehen"));
        assert_eq!(w[1].item_key.as_deref(), Some("gehen|verb"));
        assert_eq!(w[1].gloss.as_deref(), Some("to go"));
    }

    #[test]
    fn reunites_a_separated_verb_with_its_prefix() {
        let tokens = run("Ich rufe dich morgen an.");
        assert_eq!(
            lemmas(&tokens),
            ["ich", "anrufen", "du", "morgen", "anrufen"]
        );
        let w = words(&tokens);
        assert_eq!(
            w[1].parts,
            Some(vec![TokenPart {
                text: "an".into(),
                label: Some("separable prefix".into()),
                ..Default::default()
            }])
        );
        assert!(std::ptr::eq(&tokens[w[4].part_of.unwrap() as usize], w[1]));
        assert_eq!(w[4].item_key.as_deref(), Some("anrufen|verb"));
    }

    #[test]
    fn only_joins_a_prefix_within_its_own_clause() {
        assert_eq!(
            lemmas(&run("Ich höre auf, ich warte.")),
            ["ich", "aufhören", "aufhören", "ich", "warten"]
        );
    }

    #[test]
    fn leaves_a_preposition_alone_when_no_such_verb_exists() {
        let tokens = run("Ich gehe an.");
        assert_eq!(lemmas(&tokens), ["ich", "gehen", "an"]);
        assert_eq!(words(&tokens)[2].part_of, None);
    }

    #[test]
    fn tells_noun_from_adverb_by_capitalisation() {
        let tokens = run("Der Morgen ist schön, bis morgen.");
        let w = words(&tokens);
        assert_eq!(
            [w[1].item_key.as_deref(), w[5].item_key.as_deref()],
            [Some("Morgen|noun"), Some("morgen|adv")]
        );
    }

    #[test]
    fn reads_words_with_a_dropped_es() {
        let tokens = run("Geht's dir? Hört’s auf.");
        assert_eq!(lemmas(&tokens), ["gehen", "du", "aufhören", "aufhören"]);
    }

    #[test]
    fn a_name_listed_under_a_lower_case_article_does_not_win() {
        let dict = MemoryDictionary::new([
            Entry {
                keys: vec!["CIA".into(), "die".into()],
                ..entry(1, "CIA", "name", "CIA")
            },
            Entry {
                keys: vec!["der".into(), "die".into()],
                ..entry(2, "der", "article", "the")
            },
        ]);
        let tokens = analyze(&["Die Tür"], &dict).remove(0);
        assert_eq!(tokens[0].lemma.as_deref(), Some("der"));
    }

    #[test]
    fn frequency_breaks_ties() {
        let dict = MemoryDictionary::new([
            entry(1, "Bank", "noun", "bench"),
            Entry {
                freq: Some(400),
                ..entry(2, "Bank", "noun", "bank (money)")
            },
        ]);
        let tokens = analyze(&["Die Bank"], &dict).remove(0);
        assert_eq!(tokens[2].gloss.as_deref(), Some("bank (money)"));
    }

    #[test]
    fn treats_a_capitalised_sentence_start_as_possibly_lower_case() {
        assert_eq!(lemmas(&run("Gehe ich?"))[0], "gehen");
    }

    #[test]
    fn gives_nouns_their_gender_also_in_the_plural_and_in_compounds() {
        let noun = |id: u32, headword: &str, gender: &str, keys: &[&str]| Entry {
            keys: keys.iter().map(|k| k.to_string()).collect(),
            info: Some(Info(vec![("gender".into(), InfoValue::One(gender.into()))])),
            ..entry(id, headword, "noun", headword)
        };
        let dict = MemoryDictionary::new([
            noun(1, "Hund", "m", &["Hund", "Hunde"]),
            noun(2, "Haus", "n", &["Haus"]),
            noun(3, "Tür", "f", &["Tür"]),
            entry(4, "laufen", "verb", "to run"),
            Entry {
                info: Some(Info(vec![(
                    "gender".into(),
                    InfoValue::Many(vec!["m".into(), "n".into()]),
                )])),
                ..entry(5, "Joghurt", "noun", "yoghurt")
            },
        ]);
        let tokens = analyze(&["Hunde laufen Haustür Joghurt"], &dict).remove(0);
        let genders: Vec<_> = words(&tokens).iter().map(|t| t.gender.as_deref()).collect();
        assert_eq!(genders, [Some("m"), None, Some("f"), Some("m")]);
    }

    #[test]
    fn splits_unknown_compounds_into_known_parts() {
        let tokens = run("Krankenversicherungskarte Haustür");
        let w = words(&tokens);
        let part_lemmas = |t: &Token| {
            t.parts
                .as_ref()
                .unwrap()
                .iter()
                .map(|p| p.lemma.clone().unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(part_lemmas(w[0]), ["Kranke", "Versicherung", "Karte"]);
        assert_eq!(
            w[0].gloss.as_deref(),
            Some("sick person + insurance + card")
        );
        assert_eq!(w[0].entry_ids, None);
        assert_eq!(part_lemmas(w[1]), ["Haus", "Tür"]);
        let keys: Vec<_> = w[1]
            .parts
            .as_ref()
            .unwrap()
            .iter()
            .map(|p| (p.item_key.clone().unwrap(), p.entry_ids.clone().unwrap()))
            .collect();
        assert_eq!(
            keys,
            [
                ("Haus|noun".to_owned(), vec![16]),
                ("Tür|noun".to_owned(), vec![17])
            ]
        );
    }

    #[test]
    fn keeps_offsets_that_reproduce_the_line() {
        let line = "Ich rufe dich morgen an.";
        let tokens = run(line);
        assert_eq!(
            tokens.iter().map(|t| t.text.as_str()).collect::<String>(),
            line
        );
        for t in &tokens {
            assert_eq!(&line[t.start as usize..t.end as usize], t.text);
        }
    }

    #[test]
    fn a_bare_adjective_or_adverb_is_read_by_what_follows() {
        let dict = MemoryDictionary::new([
            entry(1, "gar", "adj", "cooked"),
            entry(2, "gar", "adv", "at all"),
            entry(3, "nicht", "adv", "not"),
        ]);
        let pos = |line: &str| {
            let tokens = analyze(&[line], &dict).remove(0);
            tokens.into_iter().find(|t| t.text == "gar").unwrap().pos
        };
        assert_eq!(pos("Ich weiß gar nicht mehr").as_deref(), Some("adv"));
        assert_eq!(pos("Das Fleisch ist gar.").as_deref(), Some("adj"));
        // A caption line that stops mid-sentence is not the end of a clause.
        assert_eq!(pos("und das ist gar").as_deref(), Some("adv"));
    }
}
