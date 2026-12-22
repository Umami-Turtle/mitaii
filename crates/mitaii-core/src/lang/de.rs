//! German: inflected forms, verbs with separated prefixes, and compounds.

use super::generic::segment_words;
use super::support::Features;
use super::{LanguageSupport, Token, TokenPart, WordMatch, Written, apply_entries, de_aux, de_context, de_words, item_key, noun_gender};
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
        // W60: spoken short forms and other spellings find the ordinary word.
        let (mut entries, _) = read(text, sentence_initial, false, false, found);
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

    fn entry_item_key_in(&self, entry: &Entry, found: &Found) -> String {
        de_context::entry_key(entry, found)
    }

    /// W60 (DICT-22): verb-noun phrases, once every word is settled.
    fn finish_line(&self, tokens: &mut [Token], _: &Found) {
        for t in tokens.iter_mut() {
            t.partner = None;
        }
        de_context::unmark_question_tag(tokens);
        de_context::mark_phrases(tokens);
    }
}

/// The entries for a word as written, best first: the spoken short form it is
/// (*is*, *haste*, *aufm*), the word itself, or the word another spelling
/// stands for (*daß*, *Strasse*, *fuer*), with how it is ordinarily written.
/// `article_place`: a noun phrase follows, so a bare "ne" or "n" is "eine",
/// "ein".
fn read(text: &str, sentence_initial: bool, clause_ends: bool, article_place: bool, found: &Found) -> (Vec<Rc<Entry>>, Option<Written>) {
    let bare = match text {
        "ne" if article_place => Some("eine"),
        "n" if article_place => Some("ein"),
        _ => None,
    };
    let short = match bare {
        Some(word) => Some((word.to_owned(), Written { kind: "short".into(), word: word.into() })),
        None => de_words::spoken(text, sentence_initial, found),
    };
    if let Some((word, how)) = short {
        let entries = rank(&word, sentence_initial, clause_ends, found);
        if !entries.is_empty() {
            return (entries, Some(how));
        }
    }
    if let Some((word, how)) = de_words::swiss(text, found) {
        return (rank(&word, sentence_initial, clause_ends, found), Some(how));
    }
    let entries = rank(text, sentence_initial, clause_ends, found);
    if entries.is_empty()
        && let Some((word, how)) = de_words::respelled(text, found)
    {
        return (rank(&word, sentence_initial, clause_ends, found), Some(how));
    }
    (entries, None)
}

/// Joins an apostrophe to the short form after it: *'ne*, *'n*, *'s*.
fn join_apostrophes(tokens: Vec<Token>) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    for t in tokens {
        let joins = t.is_word
            && de_words::starts_with_apostrophe(&t.text)
            && out.last().is_some_and(|q| !q.is_word && matches!(q.text.as_str(), "'" | "’" | "‘" | "`" | "´"))
            && (out.len() < 2 || out[out.len() - 2].text.ends_with(char::is_whitespace));
        if joins && let Some(quote) = out.pop() {
            out.push(Token::new(&format!("{}{}", quote.text, t.text), quote.start, true));
        } else {
            out.push(t);
        }
    }
    out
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
    // W60
    "überein",
    "auseinander",
    "hervor",
    "heran",
    "heim",
    "herbei",
    "herüber",
    "hinüber",
    "hindurch",
    "hinterher",
    "hinzu",
    "hinweg",
    "umher",
    "umhin",
    "voran",
    "vorwärts",
    "weh",
    "leid",
    "wahr",
    "preis",
    "bereit",
    "kaputt",
    "still",
    "tot",
    "drauf",
    "drüber",
    "dran",
    "drum",
    "inne",
    "rückwärts",
    "schwarz",
    "quer",
    "bloß",
    "bekannt",
    "aufrecht",
    "fern",
    "stehen",
    "sitzen",
    "liegen",
    "hoch",
    "nahe",
    "vorweg",
    "zugute",
    "zugrunde",
    "zustande",
];

/// Spoken prefixes and the written ones they shorten: "Quatsch nicht rum" is
/// *herumquatschen* where the dictionary has no *rumquatschen*.
const LONG_PREFIXES: &[(&str, &[&str])] = &[
    ("rum", &["herum"]),
    ("raus", &["heraus", "hinaus"]),
    ("rein", &["herein", "hinein"]),
    ("rauf", &["herauf", "hinauf"]),
    ("runter", &["herunter", "hinunter"]),
    ("rüber", &["herüber", "hinüber"]),
    ("ran", &["heran"]),
    ("dran", &["daran"]),
    ("drauf", &["darauf"]),
];

/// Words that start a new clause without a comma.
const CLAUSE_START: &[&str] = &["und", "oder", "aber", "sondern", "denn", "weil", "wenn", "dass", "bevor", "ehe", "als", "sobald", "nachdem", "während", "damit", "obwohl", "bis"];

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
    // Of two verbs the one the form is built from regularly: "führe" is *führen*, not "would drive".
    let regular = |e: &Entry| {
        e.first_pos() == "verb"
            && e.headword.strip_suffix("en").or_else(|| e.headword.strip_suffix('n')).is_some_and(|stem| lower.strip_prefix(stem).is_some_and(|end| matches!(end, "e" | "st" | "est" | "t" | "et" | "en" | "n" | "te" | "ten")))
    };
    scored.sort_by_key(|(_, score)| std::cmp::Reverse(*score));
    if let Some((first, best)) = scored.first().cloned()
        && first.first_pos() == "verb"
        && !regular(&first)
        // "rastet" is *rasten* although *rasen* ("ihr rastet") is more frequent.
        && let Some(at) = scored.iter().position(|(e, score)| *score >= best - i32::from(lower.ends_with("tet")) && regular(e))
    {
        scored[..=at].rotate_right(1);
    }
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

/// A prefix at the end of its clause and the verb earlier in the clause it
/// belongs to, with the dictionary's entries for the two together.
struct Separated {
    verb: usize,
    prefix: usize,
    entries: Vec<Rc<Entry>>,
}

/// The verb entry of prefix and verb together, the separable one of two
/// written alike (*umfahren*).
fn joined_verb(prefix: &str, verb: &str, found: &Found) -> Vec<Rc<Entry>> {
    let longer = LONG_PREFIXES.iter().find(|(short, _)| *short == prefix).map_or(&[][..], |(_, long)| *long);
    for p in std::iter::once(&prefix).chain(longer) {
        let combined = format!("{p}{verb}");
        let mut entries: Vec<Rc<Entry>> = found.get(&combined).iter().filter(|e| e.first_pos() == "verb" && e.headword == combined).cloned().collect();
        if entries.iter().any(|e| de_context::fact(e, "prefix").is_some()) {
            entries.retain(|e| de_context::fact(e, "prefix").is_some());
        }
        if !entries.is_empty() {
            return entries;
        }
    }
    Vec::new()
}

/// Finds verbs whose prefix stands apart: at the end of the clause ("Ich rufe
/// dich an"), or before the next clause where no comma marks it ("Setz dich
/// hin und hör zu"). The verb is the nearest one before the prefix that makes
/// a word with it; a word that is mostly something else ("gleich" is a form of
/// *gleichen* too) only when there is no other.
fn find_separated(tokens: &[Token], ranked: &[Vec<Rc<Entry>>], found: &Found) -> Vec<Separated> {
    let mut out: Vec<Separated> = Vec::new();
    let mut clauses: Vec<Vec<usize>> = vec![Vec::new()];
    for (i, t) in tokens.iter().enumerate() {
        if t.is_word {
            clauses.last_mut().expect("never empty").push(i);
        } else if has_any(&t.text, CLAUSE_BREAK) {
            clauses.push(Vec::new());
        }
    }
    let lower = |i: usize| tokens[i].text.to_lowercase();
    let is_prefix = |i: usize| SEPARABLE_PREFIXES.contains(&lower(i).as_str());
    for words in clauses {
        let mut from = 0;
        for (n, &at) in words.iter().enumerate() {
            if n <= from && n == 0 || n < from || !is_prefix(at) {
                continue;
            }
            let ends = match words.get(n + 1) {
                None => true,
                Some(&next) => {
                    CLAUSE_START.contains(&lower(next).as_str())
                        // "hin und her", "ab und zu" are phrases.
                        && !(words.get(n + 2).is_some_and(|k| is_prefix(*k)) && words.len() == n + 3)
                }
            };
            // The second half of "hin und her".
            let paired = n >= 2 && words.get(n - 1).is_some_and(|k| lower(*k) == "und") && is_prefix(words[n - 2]);
            if !ends || paired {
                continue;
            }
            let prefix = lower(at);
            let before = &words[from..n];
            let as_verb = |v: usize| ranked[v].iter().find(|e| e.first_pos() == "verb");
            let mostly_verb = |v: usize| ranked[v].first().is_some_and(|e| e.first_pos() == "verb");
            let hit = [true, false].into_iter().find_map(|sure| {
                before.iter().rev().copied().filter(|v| mostly_verb(*v) == sure).find_map(|v| {
                    let verb = as_verb(v)?;
                    // With *sein* the two are written apart ("Ich bin dabei") and mean what they say.
                    if verb.headword == "sein" {
                        return None;
                    }
                    let entries = joined_verb(&prefix, &verb.headword, found);
                    (!entries.is_empty()).then_some((v, entries))
                })
            });
            if let Some((verb, entries)) = hit {
                out.push(Separated { verb, prefix: at, entries });
                from = n + 1;
            }
        }
    }
    out
}

/// Gives a token its entries and the item they are.
fn give(t: &mut Token, entries: &[Rc<Entry>], found: &Found) {
    apply_entries(t, entries);
    if let Some(best) = entries.first() {
        t.item_key = Some(de_context::entry_key(best, found));
    }
}

/// A colon or an opening quotation mark: a sentence may start after it, so a
/// capital says nothing there ("Sie sagte: „Ich bleibe.“").
fn opens_speech(tokens: &[Token], i: usize) -> bool {
    let text = &tokens[i].text;
    let after_space = i == 0 || tokens[i - 1].text.ends_with(char::is_whitespace) || text.starts_with(char::is_whitespace);
    has_any(text, ":„»") || after_space && text.trim_start().starts_with('"')
}

fn analyze_line(line: &str, found: &Found) -> Vec<Token> {
    let mut tokens = join_apostrophes(segment_words(line));

    // Pass 1: every surface form, plus its lower-case spelling.
    // W57 (LANG-27): each word's ranked entries, for the context rules.
    let mut ranked_all: Vec<Vec<Rc<Entry>>> = vec![Vec::new(); tokens.len()];
    let mut starts = vec![false; tokens.len()];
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
    // A noun, or an adjective and a noun, comes next: where an article stands.
    let article_place: Vec<bool> = (0..tokens.len())
        .map(|i| tokens[i + 1..].iter().take_while(|t| t.is_word || t.text.trim().is_empty()).filter(|t| t.is_word).take(3).any(|t| is_capitalized(&t.text)))
        .collect();
    for i in 0..tokens.len() {
        if !tokens[i].is_word {
            if has_any(&tokens[i].text, SENTENCE_END) || opens_speech(&tokens, i) {
                sentence_initial = true;
            }
            continue;
        }
        let (entries, written) = read(&tokens[i].text, sentence_initial, clause_ends[i], article_place[i], found);
        tokens[i].written = written;
        apply_entries(&mut tokens[i], &entries);
        ranked_all[i] = entries;
        starts[i] = sentence_initial;
        sentence_initial = false;
    }
    // W57 (LANG-27, LANG-61): article or pronoun, possessive or verb, adjective or adverb, by the neighbours.
    super::tagger::german(&mut tokens, &mut ranked_all);
    // W60: small words, participles and sentence starts.
    de_context::refine(&tokens, &mut ranked_all, &starts);

    // Pass 2: separable verbs and compounds. Which words are still unknown is
    // settled before either changes anything.
    let unknown: Vec<usize> = (0..tokens.len())
        .filter(|i| {
            tokens[*i].is_word
                && ranked_all[*i].is_empty()
                && tokens[*i].text.chars().count() >= MIN_COMPOUND
        })
        .collect();

    let separated = find_separated(&tokens, &ranked_all, found);
    for p in &separated {
        ranked_all[p.verb] = p.entries.clone();
        tokens[p.verb].parts = Some(vec![TokenPart {
            text: tokens[p.prefix].text.clone(),
            label: Some("separable prefix".into()),
            ..Default::default()
        }]);
        ranked_all[p.prefix] = p.entries.clone();
        tokens[p.prefix].part_of = Some(p.verb as u32);
    }
    // W60 (KNOW-15): which of the words written alike.
    de_context::settle_homographs(&mut tokens, &mut ranked_all, found);
    for (t, entries) in tokens.iter_mut().zip(&ranked_all) {
        give(t, entries, found);
    }
    // W60 (DICT-28): "to have", or the helper of another verb.
    de_aux::choose_meanings(&mut tokens, &ranked_all);

    for i in unknown {
        let split = |text: &str| split_compound(&text.chars().collect::<Vec<_>>(), found, 0);
        let mut parts = split(&tokens[i].text);
        if parts.is_none() {
            // W60 (LANG-26): "Strassenbahnhaltestelle", "Mißverständnisse".
            for (word, kind) in de_words::spellings(&tokens[i].text) {
                parts = split(&word);
                if parts.is_some() {
                    tokens[i].written = Some(Written { kind: kind.into(), word });
                    break;
                }
            }
        }
        let Some(parts) = parts else {
            continue;
        };
        let t = &mut tokens[i];
        t.lemma = Some(t.written.as_ref().map_or_else(|| t.text.clone(), |w| w.word.clone()));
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
                    item_key: Some(de_context::entry_key(e, found)),
                    entry_ids: Some(vec![e.id]),
                    ..Default::default()
                })
                .collect(),
        );
    }

    for t in tokens.iter_mut().filter(|t| t.is_word && t.item_key.is_none()) {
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
    fn of_two_verbs_the_regular_form_wins() {
        let verb = |id, headword: &str, keys: &[&str]| Entry { keys: keys.iter().map(|k| k.to_string()).collect(), freq: Some(200), ..entry(id, headword, "verb", "x") };
        let dict = MemoryDictionary::new([verb(1, "fahren", &["fahren", "fuhr", "führe"]), verb(2, "führen", &["führen", "führe"])]);
        let lemma = |line: &str| analyze(&[line], &dict).remove(0).into_iter().find_map(|t| t.lemma);
        assert_eq!(lemma("führe").as_deref(), Some("führen"));
        assert_eq!(lemma("fuhr").as_deref(), Some("fahren"));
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
