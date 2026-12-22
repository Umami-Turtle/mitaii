//! What Tatoeba's German sentences and their English translations say about
//! German words (W60), counted when the pack is built:
//!
//! - which meaning of a word is the usual one (DICT-28): the words of each
//!   gloss are looked for in the translations of the sentences the word is in;
//! - which words written alike is the common one (KNOW-15), as frequency ranks;
//! - which words go together (DICT-22): the verb for a noun (*einen Fehler
//!   machen*), its adjectives (*großer Fehler*), its preposition (*Angst vor*).
//!
//! The sentences are read by the engine itself, on the pack being built.
//!
//! Collocations, words like their English relatives, false friends
//! (KNOW-21) and words easily mixed up (DICT-23) are written to `depth.json`
//! beside the pack: older extensions print every fact in the pack they do not
//! know, and do not read this file.

use crate::frequency::fold_german;
use crate::german::is_later;
use crate::german_words as words;
use crate::sources::{Paths, Result, fetch};
use crate::write::{PackOptions, build_pack};
use mitaii_core::dict::{Entry, InfoValue, PackManifest};
use mitaii_core::engine::Language;
use mitaii_core::lang::Token;
use mitaii_core::pack::DictionaryPack;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::process::Command;

/// The file's name inside the German pack's folder.
pub const FILE: &str = "depth.json";
pub const GERMAN_SENTENCES: &str = "tatoeba-deu_sentences.tsv.bz2";
const EXPORTS: &str = "https://downloads.tatoeba.org/exports/per_language";
const CONFUSABLES: &str = include_str!("../data/german-confusables.tsv");
const FALSE_FRIENDS: &str = include_str!("../data/german-false-friends.tsv");

/// Threads that analyse sentences, each with its own copy of the pack.
const THREADS: usize = 4;
/// Translations read per sentence.
const MAX_TRANSLATIONS: usize = 3;

// ---------------------------------------------------------------- sentences

fn bunzip(path: &std::path::Path) -> Result<String> {
    let output = Command::new("bzip2").arg("-dc").arg(path).output()?;
    if !output.status.success() {
        return Err(format!("bzip2 {}: {}", path.display(), String::from_utf8_lossy(&output.stderr).trim()).into());
    }
    Ok(String::from_utf8(output.stdout)?)
}

/// German sentences, each once, with their English translations joined.
fn sentences(paths: &Paths) -> Result<Vec<(String, String)>> {
    let file = |name: &str, dir: &str, remote: &str| fetch(paths, name, &format!("{EXPORTS}/{dir}/{remote}")).and_then(|p| bunzip(&p));
    let german = file(GERMAN_SENTENCES, "deu", "deu_sentences.tsv.bz2")?;
    let english = file("tatoeba-eng_sentences.tsv.bz2", "eng", "eng_sentences.tsv.bz2")?;
    let links = file("tatoeba-deu-eng_links.tsv.bz2", "deu", "deu-eng_links.tsv.bz2")?;
    let read = |text: &'_ str| -> Vec<(u32, usize, usize)> {
        let mut out = Vec::new();
        let mut at = 0;
        for line in text.split_inclusive('\n') {
            let mut fields = line.trim_end_matches('\n').splitn(3, '\t');
            if let (Some(id), Some(_), Some(s)) = (fields.next().and_then(|i| i.parse().ok()), fields.next(), fields.next()) {
                let start = at + (line.trim_end_matches('\n').len() - s.len());
                out.push((id, start, start + s.len()));
            }
            at += line.len();
        }
        out
    };
    let english_at: HashMap<u32, (usize, usize)> = read(&english).into_iter().map(|(id, a, b)| (id, (a, b))).collect();
    let mut translations: HashMap<u32, Vec<(usize, usize)>> = HashMap::new();
    for line in links.lines() {
        let mut ids = line.split_whitespace().filter_map(|i| i.parse::<u32>().ok());
        if let (Some(de), Some(en)) = (ids.next(), ids.next())
            && let Some(at) = english_at.get(&en)
        {
            let list = translations.entry(de).or_default();
            if list.len() < MAX_TRANSLATIONS {
                list.push(*at);
            }
        }
    }
    let mut german_at = read(&german);
    german_at.sort_unstable();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for (id, a, b) in german_at {
        let text = &german[a..b];
        if let Some(t) = translations.get(&id)
            && !text.starts_with('#')
            && seen.insert(text)
        {
            out.push((text.to_owned(), t.iter().map(|(a, b)| &english[*a..*b]).collect::<Vec<_>>().join(" | ")));
        }
    }
    Ok(out)
}

// ------------------------------------------------------------ English words

/// Irregular forms, the plain form first.
const IRREGULAR: &str = "be is are was were been am being|have has had having|do does did done|go goes went gone|say said|get got gotten|make made|know knew known|think thought|take took taken|see saw seen|come came|give gave given|find found|tell told|feel felt|leave left|keep kept|begin began begun|show shown|hear heard|run ran|hold held|bring brought|write wrote written|sit sat|stand stood|lose lost|pay paid|meet met|speak spoke spoken|spend spent|grow grew grown|win won|teach taught|buy bought|send sent|build built|fall fell fallen|break broke broken|drive drove driven|wear wore worn|choose chose chosen|draw drew drawn|eat ate eaten|sleep slept|sell sold|catch caught|fight fought|throw threw thrown|fly flew flown|forget forgot forgotten|sing sang sung|drink drank drunk|swim swam swum|ring rang rung|ride rode ridden|rise rose risen|steal stole stolen|hide hid hidden|bite bit bitten|shoot shot|lie lay lain|shake shook shaken|wake woke woken|dig dug|hang hung|lead led|light lit|mean meant|seek sought|sink sank sunk|stick stuck|strike struck|swear swore sworn|tear tore torn|understand understood|become became|blow blew blown|deal dealt|dream dreamt|feed fed|freeze froze frozen|lend lent|shine shone|slide slid|bend bent|bind bound|bleed bled|weep wept|man men|woman women|child children|foot feet|tooth teeth|mouse mice|person people|life lives|wife wives|knife knives|leaf leaves|wolf wolves|half halves";

struct Stemmer {
    irregular: HashMap<&'static str, &'static str>,
}

impl Stemmer {
    fn new() -> Self {
        let mut irregular = HashMap::new();
        for group in IRREGULAR.split('|') {
            let mut forms = group.split(' ');
            let base = forms.next().unwrap_or("");
            irregular.extend(forms.map(|f| (f, base)));
        }
        Self { irregular }
    }

    /// A rough common form: enough for "movies" to meet "movie".
    fn stem(&self, w: &str) -> String {
        if let Some(base) = self.irregular.get(w) {
            return (*base).to_owned();
        }
        let n = w.len();
        if n > 4 && w.ends_with("ies") {
            return w[..n - 2].to_owned();
        }
        // "movie" and "movies", "family" and "families", "study" and "studied" end alike.
        if n > 4 && w.ends_with("ie") {
            return w[..n - 1].to_owned();
        }
        if n > 3 && w.ends_with('y') && !w[..n - 1].ends_with(['a', 'e', 'o', 'u']) {
            return format!("{}i", &w[..n - 1]);
        }
        for ending in ["ing", "ed"] {
            if n > ending.len() + 3 && w.ends_with(ending) {
                let mut r = &w[..n - ending.len()];
                let b = r.as_bytes();
                if b[b.len() - 1] == b[b.len() - 2] && !b"lsz".contains(&b[b.len() - 1]) {
                    r = &r[..r.len() - 1];
                }
                return if r.len() > 3 { r.trim_end_matches('e').to_owned() } else { r.to_owned() };
            }
        }
        if n > 4 && ["ches", "shes", "xes", "sses"].iter().any(|e| w.ends_with(e)) {
            return w[..n - 2].to_owned();
        }
        let w = if n > 3 && w.ends_with('s') && !["ss", "us", "is"].iter().any(|e| w.ends_with(e)) { &w[..n - 1] } else { w };
        if w.len() > 4 && w.ends_with('e') { w[..w.len() - 1].to_owned() } else { w.to_owned() }
    }

    fn words(&self, text: &str) -> Vec<String> {
        text.to_lowercase()
            .split(|c: char| !c.is_ascii_alphabetic() && c != '\'')
            .map(|w| w.trim_matches('\''))
            .filter(|w| !w.is_empty())
            .map(|w| self.stem(w))
            .collect()
    }
}

const STOP: &[&str] = &["a", "an", "the", "to", "of", "be", "something", "someth", "someone", "somebody", "oneself", "or", "and", "in", "on", "at", "for", "with", "by", "from", "it", "one", "s", "etc", "not", "us"];
const LEADING: &[&str] = &["to", "a", "an", "the", "be", "some", "very", "kind", "of"];

/// A gloss without what is in brackets.
fn without_notes(gloss: &str) -> String {
    let mut depth = 0i32;
    gloss
        .chars()
        .filter(|c| {
            let open = matches!(c, '(' | '[');
            let close = matches!(c, ')' | ']');
            depth += i32::from(open);
            let keep = depth == 0;
            depth = (depth - i32::from(close)).max(0);
            keep
        })
        .collect()
}

/// The words and short phrases a gloss offers: "to find; to discover" gives "find", "discover".
fn terms(stemmer: &Stemmer, gloss: &str) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = Vec::new();
    for part in without_notes(gloss).replace(" or ", ",").split([',', ';', '/', ':']) {
        let ws = stemmer.words(part);
        let mut ws = &ws[..];
        while ws.first().is_some_and(|w| LEADING.contains(&w.as_str())) {
            ws = &ws[1..];
        }
        while ws.last().is_some_and(|w| STOP.contains(&w.as_str())) {
            ws = &ws[..ws.len() - 1];
        }
        if (1..=3).contains(&ws.len()) && !ws.iter().all(|w| STOP.contains(&w.as_str())) && !out.iter().any(|t| t == ws) {
            out.push(ws.to_vec());
        }
    }
    out
}

// ------------------------------------------------------------ what is counted

/// A noun with a verb, an adjective or a preposition.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Together {
    noun: u32,
    /// 'v', 'a' or 'p'.
    kind: char,
    /// The other word's headword, and its entry (0 for a preposition).
    other: String,
    entry: u32,
    /// The preposition before the noun, for a verb.
    prep: String,
}

#[derive(Default)]
struct Counts {
    /// Sentences each entry is in.
    sentences: HashMap<u32, Vec<u32>>,
    /// The gloss terms found in each sentence's translations.
    hits: Vec<Vec<u32>>,
    together: HashMap<Together, HashMap<String, u32>>,
}

/// Verbs that say little about a noun beside them.
const LIGHT: &[&str] = &["sein", "werden", "können", "müssen", "sollen", "wollen", "dürfen", "mögen", "lassen", "haben"];
const ARTICLES: &[&str] = &["der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines", "kein", "keine", "keinen", "keinem", "keiner"];
const CONTRACTED: &[(&str, &str)] = &[("im", "in"), ("ins", "in"), ("am", "an"), ("ans", "an"), ("zum", "zu"), ("zur", "zu"), ("vom", "von"), ("beim", "bei"), ("aufs", "auf"), ("fürs", "für"), ("ums", "um")];

/// Preposition and article in one word, as it is said.
const JOINED: &[(&str, &str, &str)] = &[("in", "dem", "im"), ("in", "das", "ins"), ("an", "dem", "am"), ("an", "das", "ans"), ("zu", "dem", "zum"), ("zu", "der", "zur"), ("von", "dem", "vom"), ("bei", "dem", "beim")];
/// Adjectives that say how many or which, not what kind: they go with every noun.
const PLAIN_ADJECTIVES: &[&str] = &["all", "alle", "aller", "ander", "andere", "anderer", "anderes", "wenig", "weniger", "viel", "ganz", "genug", "genügend", "verschieden", "weit", "weiter", "weitere", "letzt", "letzte", "letzter", "nächst", "nächste", "nächster", "erst", "erste", "erster", "zweite", "zweiter", "dritte", "dritter", "eigen", "einzig", "bestimmt", "mehrere", "sämtlich", "sonstig", "solch", "beide", "gesamt", "halb"];
/// Verbs whose noun without a preposition is their subject: "Mir fehlt Geld".
const SUBJECT_VERBS: &[&str] = &["scheinen", "gefallen", "fehlen", "gehören", "passieren", "geschehen", "bestehen", "schmecken", "wehtun", "reichen", "genügen", "existieren", "stattfinden", "bleiben", "heißen"];

/// Rare verbs whose forms are nearly always another word: *einen*, *einige*.
const MISREAD_VERBS: &[&str] = &["einen", "einigen"];

/// "zu tanzen", "auszugehen": an infinitive with *zu*.
fn with_zu(verb: &Token, before: Option<&Token>) -> bool {
    before.is_some_and(|t| t.text == "zu") || verb.lemma.as_deref().is_some_and(|l| verb.text != l && verb.text.replacen("zu", "", 1) == l)
}

/// The definite article a determiner stands in for: *meinen Hund* counts with
/// *den Hund*. None for *kein*, *viel* and others, which say something of their own.
fn as_article(word: &str) -> Option<&'static str> {
    let ending = ["mein", "dein", "sein", "ihr", "unser", "euer", "eur", "dies", "jen"].iter().find_map(|s| word.strip_prefix(s))?;
    Some(match ending {
        "" | "es" => "das",
        "e" => "die",
        "en" => "den",
        "em" => "dem",
        "er" => "der",
        _ => return None,
    })
}

/// Counts what stands with each noun of a sentence.
fn count_together(tokens: &[Token], counts: &mut HashMap<Together, HashMap<String, u32>>) {
    let clause = |range: std::ops::Range<usize>, i: usize| {
        // The clause around token `i`.
        let breaks = |t: &Token| !t.is_word && t.text.contains([',', '.', ';', ':', '?', '!', '–', '"', '„', '“']);
        let from = (range.start..i).rev().find(|k| breaks(&tokens[*k])).map_or(range.start, |k| k + 1);
        let to = (i + 1..range.end).find(|k| breaks(&tokens[*k])).unwrap_or(range.end);
        (from..to).filter(|k| tokens[*k].is_word).collect::<Vec<usize>>()
    };
    let entry = |t: &Token| t.entry_ids.as_ref().and_then(|ids| ids.first().copied());
    let lower = |i: usize| tokens[i].text.to_lowercase();
    for (i, t) in tokens.iter().enumerate() {
        if t.pos.as_deref() != Some("noun") || t.homograph.as_deref() == Some("unsure") {
            continue;
        }
        let Some(noun) = entry(t) else { continue };
        let words = clause(0..tokens.len(), i);
        let at = words.iter().position(|k| *k == i).unwrap_or(0);
        // Back over adjectives to the article and the preposition.
        let mut from = at;
        while from > 0 && matches!(tokens[words[from - 1]].pos.as_deref(), Some("adj")) && !tokens[words[from - 1]].text.starts_with(char::is_uppercase) {
            from -= 1;
        }
        let adjectives = from..at;
        let mut article = None;
        let mut nominative = false;
        let mut genitive = false;
        let mut prep = String::new();
        if from > 0 {
            let w = lower(words[from - 1]);
            // "der Rest meines Lebens": it belongs to the noun before it.
            genitive = w.ends_with("es") && w != "dieses" && t.text.ends_with('s') && t.lemma.as_deref() != Some(t.text.as_str()) || w == "des";
            if let Some(a) = as_article(&w) {
                nominative = matches!(w.as_str(), "mein" | "dein" | "sein" | "ihr" | "unser" | "euer") || w.ends_with("er") && w != "euer";
                article = Some(a.to_owned());
                from -= 1;
            } else if w.starts_with("kein") {
                nominative = w == "kein";
                from -= 1;
            } else if ARTICLES.contains(&w.as_str()) {
                nominative = matches!(w.as_str(), "der" | "ein");
                article = Some(w);
                from -= 1;
            } else if matches!(tokens[words[from - 1]].pos.as_deref(), Some("det" | "pron" | "article")) {
                from -= 1;
            }
        }
        if from > 0 && tokens[words[from - 1]].pos.as_deref() == Some("prep") && tokens[words[from - 1]].part_of.is_none() {
            prep = lower(words[from - 1]);
            from -= 1;
        }
        let mut add = |kind: char, other: &str, entry: u32, prep: &str, written: String| {
            let key = Together { noun, kind, other: other.to_owned(), entry, prep: prep.to_owned() };
            *counts.entry(key).or_default().entry(written).or_default() += 1;
        };
        if adjectives.len() == 1 {
            let a = &tokens[words[adjectives.start]];
            if let (Some(lemma), Some(id)) = (&a.lemma, entry(a))
                && !PLAIN_ADJECTIVES.contains(&lemma.as_str())
                // "nächste Woche" is not a near one.
                && !a.text.starts_with("nächst")
            {
                add('a', lemma, id, "", String::new());
            }
        }
        if let Some(next) = words.get(at + 1)
            && tokens[*next].pos.as_deref() == Some("prep")
            && tokens[*next].part_of.is_none()
            && *next == i + 2
            && words.len() > at + 2
        {
            let p = lower(*next);
            let p = CONTRACTED.iter().find(|(c, _)| *c == p).map_or(p.clone(), |(_, full)| (*full).to_owned());
            add('p', &p, 0, "", String::new());
        }
        // The verb of the clause; a noun at its head without a preposition is likely its subject.
        let nominative = nominative && t.gender.as_deref() == Some("m");
        if prep.is_empty() && (from == 0 || nominative || genitive) {
            continue;
        }
        // Somebody else has to do it: "Ein Komma fehlt" has only the one noun.
        let doer = |k: &usize| *k != i && matches!(tokens[*k].pos.as_deref(), Some("pron" | "name" | "noun"));
        if prep.is_empty() && !words.iter().any(doer) {
            continue;
        }
        let verbs: Vec<usize> = words
            .iter()
            .copied()
            .filter(|k| *k != i && tokens[*k].pos.as_deref() == Some("verb") && tokens[*k].part_of.is_none())
            .filter(|k| !LIGHT.contains(&tokens[*k].lemma.as_deref().unwrap_or("")))
            .filter(|k| !MISREAD_VERBS.contains(&tokens[*k].lemma.as_deref().unwrap_or("")) && tokens[*k].text != "bestimmt")
            .collect();
        let light = || words.iter().copied().filter(|k| tokens[*k].pos.as_deref() == Some("verb")).collect::<Vec<_>>();
        let verb = match verbs[..] {
            [one] => one,
            // "Ich habe Hunger": nothing else in the clause.
            [] => match light()[..] {
                [one] if tokens[one].lemma.as_deref() == Some("haben") => one,
                _ => continue,
            },
            _ => continue,
        };
        if let (Some(lemma), Some(id)) = (&tokens[verb].lemma, entry(&tokens[verb])) {
            if prep.is_empty() && SUBJECT_VERBS.contains(&lemma.as_str()) {
                continue;
            }
            // "Er hat Lust zu tanzen": the noun goes with *hat*.
            let before = words.iter().position(|k| *k == verb).and_then(|n| n.checked_sub(1)).map(|n| words[n]);
            let next = words.get(at + 1).copied();
            let touches = next == Some(verb) || next.is_some_and(|n| tokens[n].text == "zu") && words.get(at + 2) == Some(&verb);
            if touches && with_zu(&tokens[verb], before.map(|k| &tokens[k])) && light().iter().any(|k| *k < i && tokens[*k].lemma.as_deref() == Some("haben")) {
                continue;
            }
            let mut said: Vec<String> = Vec::new();
            if let Some((full, _, joined)) = JOINED.iter().find(|(p, a, j)| *j == prep || *p == prep && article.as_deref() == Some(*a)) {
                said.push((*joined).to_owned());
                prep = (*full).to_owned();
                article = None;
            } else if !prep.is_empty() {
                said.push(prep.clone());
            }
            said.extend(article);
            said.push(t.text.clone());
            add('v', lemma, id, &prep, said.join(" "));
        }
    }
}

/// Reads all sentences with the pack as it stands.
fn count(entries: &[Entry], pairs: &[(String, String)], term_ids: &HashMap<Vec<String>, u32>) -> Counts {
    let manifest = PackManifest { lang: "de".into(), ..Default::default() };
    let (bytes, _) = build_pack(manifest, entries, PackOptions::default());
    // How long the phrases starting with a word can be.
    let mut longest: HashMap<&str, usize> = HashMap::new();
    for t in term_ids.keys() {
        let n = longest.entry(t[0].as_str()).or_default();
        *n = (*n).max(t.len());
    }
    let part = pairs.len().div_ceil(THREADS).max(1);
    let results: Vec<Counts> = std::thread::scope(|scope| {
        let workers: Vec<_> = pairs
            .chunks(part)
            .enumerate()
            .map(|(n, chunk)| {
                let (bytes, longest) = (&bytes, &longest);
                scope.spawn(move || {
                    let language = Language::new(DictionaryPack::from_bytes(bytes.clone()).expect("a pack just built"), None);
                    let stemmer = Stemmer::new();
                    let mut out = Counts::default();
                    for (k, group) in chunk.chunks(64).enumerate() {
                        let lines: Vec<&str> = group.iter().map(|(de, _)| de.as_str()).collect();
                        for (m, tokens) in language.analyze(&lines).iter().enumerate() {
                            let id = (n * part + k * 64 + m) as u32;
                            let mut here: Vec<u32> = tokens.iter().filter(|t| t.part_of.is_none()).filter_map(|t| t.entry_ids.as_ref()?.first().copied()).collect();
                            here.sort_unstable();
                            here.dedup();
                            for e in here {
                                out.sentences.entry(e).or_default().push(id);
                            }
                            count_together(tokens, &mut out.together);
                        }
                        for (_, en) in group {
                            let ws = stemmer.words(en);
                            let mut found = Vec::new();
                            for a in 0..ws.len() {
                                for len in 1..=longest.get(ws[a].as_str()).copied().unwrap_or(0).min(ws.len() - a) {
                                    if let Some(id) = term_ids.get(&ws[a..a + len]) {
                                        found.push(*id);
                                    }
                                }
                            }
                            found.sort_unstable();
                            found.dedup();
                            out.hits.push(found);
                        }
                    }
                    out
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().expect("a counting thread failed")).collect()
    });
    let mut all = Counts::default();
    for r in results {
        for (e, mut s) in r.sentences {
            all.sentences.entry(e).or_default().append(&mut s);
        }
        all.hits.extend(r.hits);
        for (k, v) in r.together {
            let into = all.together.entry(k).or_default();
            for (w, n) in v {
                *into.entry(w).or_default() += n;
            }
        }
    }
    all
}

// ------------------------------------------------------------ usual meanings

/// A meaning goes first only when it is this many times as frequent in the
/// translations as the one that is first now, in at least this many sentences
/// and this share of them. Chosen on 100 words checked by hand (89 right
/// before, 95 after) and checked on 60 others; see `docs/architecture.md`.
const TIMES: f64 = 3.0;
const LEAST: f64 = 5.0;
const SHARE: f64 = 0.05;
/// Sentences read per word at most.
const SAMPLE: usize = 2000;

/// How often each meaning is meant, above chance: `glosses` are the terms of
/// each, `n` the sentences the word is in.
fn sense_scores(glosses: &[Vec<u32>], sample: &[u32], hits: &[Vec<u32>], everywhere: &[u32]) -> Vec<f64> {
    let mut owners: HashMap<u32, f64> = HashMap::new();
    for t in glosses.iter().flatten() {
        *owners.entry(*t).or_default() += 1.0;
    }
    glosses
        .iter()
        .map(|ts| {
            // A word two meanings share tells half as much of each.
            let mut told: Vec<(f64, u32)> = ts.iter().map(|t| (1.0 / owners[t], *t)).collect();
            told.sort_by(|a, b| b.0.total_cmp(&a.0));
            let seen: f64 = sample.iter().filter_map(|s| told.iter().find(|(_, t)| hits[*s as usize].binary_search(t).is_ok()).map(|(w, _)| w)).sum();
            let chance: f64 = told.iter().map(|(w, t)| w * f64::from(everywhere[*t as usize]) / hits.len().max(1) as f64).sum();
            seen - chance * sample.len() as f64
        })
        .collect()
}

fn usual(scores: &[f64], sample: usize, allowed: impl Fn(usize) -> bool) -> usize {
    let best = (0..scores.len()).filter(|i| allowed(*i)).max_by(|a, b| scores[*a].total_cmp(&scores[*b]).then(b.cmp(a))).unwrap_or(0);
    if best > 0 && scores[best] >= LEAST && scores[best] >= TIMES * scores[0].max(0.0) && scores[best] >= SHARE * sample as f64 { best } else { 0 }
}

// ---------------------------------------------------------------- the file

#[derive(Serialize, Default)]
struct Depth {
    v: u32,
    /// Item key → words used with it: what is said, how often, and which kind ('v', 'a', 'p').
    together: BTreeMap<String, Vec<(String, u32, char)>>,
    /// Item key → the English word it is like, with the same meaning.
    cognates: BTreeMap<String, String>,
    /// Item key → the English word it only looks like, and that word in German.
    false_friends: BTreeMap<String, (String, String)>,
    /// Words easily mixed up: their item keys, the difference in English and German (empty when only alike in form).
    confused: Vec<(Vec<String>, String, String)>,
}

/// Fewest sentences for a pair of words to be shown.
const FLOOR: u32 = 5;

/// How closely two words belong together, 14 at most (logDice, Rychlý 2008).
fn log_dice(both: u32, a: u32, b: u32) -> f64 {
    14.0 + (2.0 * f64::from(both) / f64::from(a + b).max(1.0)).log2()
}

/// "groß" before a noun in the dictionary form: "großer Fehler".
fn with_ending(adjective: &str, gender: &str) -> String {
    let stem = match adjective {
        "hoch" => "hoh".to_owned(),
        a if a.ends_with("el") => format!("{}l", &a[..a.len() - 2]),
        a if a.ends_with("euer") || a.ends_with("auer") => format!("{}r", &a[..a.len() - 2]),
        a => a.trim_end_matches('e').to_owned(),
    };
    let ending = match gender {
        "m" => "er",
        "f" => "e",
        "n" => "es",
        _ => return adjective.to_owned(),
    };
    format!("{stem}{ending}")
}

fn info<'a>(e: &'a Entry, key: &str) -> Option<&'a str> {
    match e.info.as_ref()?.get(key)? {
        InfoValue::One(v) => Some(v),
        InfoValue::Many(v) => v.first().map(String::as_str),
    }
}

fn collocations(entries: &[Entry], keys: &[String], counts: &Counts) -> BTreeMap<String, Vec<(String, u32, char)>> {
    let of = |id: u32| &entries[id as usize - 1];
    let sum = |v: &HashMap<String, u32>| v.values().sum::<u32>();
    let mut noun_totals: HashMap<(u32, char), u32> = HashMap::new();
    let mut other_totals: HashMap<(char, &str), u32> = HashMap::new();
    for (k, v) in &counts.together {
        *noun_totals.entry((k.noun, k.kind)).or_default() += sum(v);
        *other_totals.entry((k.kind, &k.other)).or_default() += sum(v);
    }
    // (score, said, count, kind) for each word.
    let mut found: HashMap<u32, Vec<(f64, String, u32, char)>> = HashMap::new();
    for (k, v) in &counts.together {
        let n = sum(v);
        if n < FLOOR {
            continue;
        }
        let noun = of(k.noun);
        let score = log_dice(n, noun_totals[&(k.noun, k.kind)], other_totals[&(k.kind, k.other.as_str())]);
        let gender = info(noun, "gender").unwrap_or("");
        let said = match k.kind {
            'v' => {
                let written = v.iter().max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(a.0))).map_or("", |(w, _)| w.as_str());
                format!("{written} {}", k.other)
            }
            // No ending for a word that has only a plural.
            'a' => format!("{} {}", with_ending(&k.other, gender), noun.headword),
            _ => {
                // How often the noun is followed by this preposition at all.
                let all = counts.sentences.get(&k.noun).map_or(0, Vec::len) as u32;
                if n * 12 < all {
                    continue;
                }
                format!("{} {}", noun.headword, k.other)
            }
        };
        let least = match k.kind {
            'v' => 6.5,
            'a' => 7.0,
            _ => 4.0,
        };
        if score < least || k.kind == 'a' && gender.is_empty() {
            continue;
        }
        found.entry(k.noun).or_default().push((score, said.clone(), n, k.kind));
        // The noun belongs to the verb's panel as well.
        if k.kind == 'v' && k.entry > 0 {
            found.entry(k.entry).or_default().push((score, said, n, k.kind));
        }
    }
    let mut out = BTreeMap::new();
    for (id, mut list) in found {
        list.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        let mut kept: Vec<(String, u32, char)> = Vec::new();
        for (kind, most) in [('v', 4), ('a', 3), ('p', 2)] {
            for (_, said, n, _) in list.iter().filter(|x| x.3 == kind).take(most) {
                kept.push((said.clone(), *n, kind));
            }
        }
        out.insert(keys[id as usize - 1].clone(), kept);
    }
    out
}

/// A word's letters as English and German share them: *Schiff* and *ship*, *trinken* and *drink*.
fn common_letters(word: &str) -> String {
    let mut w = fold_german(word).replace('ä', "a").replace('ö', "o").replace('ü', "u");
    for (from, to) in [("sch", "s"), ("sh", "s"), ("ph", "f"), ("pf", "p"), ("ck", "k"), ("ch", "k"), ("th", "t"), ("tz", "t"), ("qu", "kw"), ("c", "k"), ("z", "t"), ("v", "f"), ("d", "t"), ("y", "i"), ("gh", "k")] {
        w = w.replace(from, to);
    }
    let mut out = String::new();
    for c in w.chars() {
        if !out.ends_with(c) {
            out.push(c);
        }
    }
    out
}

fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut before = row[0];
        row[0] = i;
        for j in 1..=b.len() {
            let here = (before + usize::from(a[i - 1] != b[j - 1])).min(row[j] + 1).min(row[j - 1] + 1);
            before = row[j];
            row[j] = here;
        }
    }
    row[b.len()]
}

/// The English word of the first meaning that the German one is clearly like.
fn cognate(e: &Entry) -> Option<String> {
    let pos = e.first_pos();
    if !matches!(pos, "noun" | "verb" | "adj" | "num") {
        return None;
    }
    let gloss = without_notes(e.senses.first()?.glosses.first()?);
    let mut word = e.headword.to_lowercase();
    if pos == "verb" {
        word = word.strip_suffix("ieren").or_else(|| word.strip_suffix("en")).or_else(|| word.strip_suffix('n')).unwrap_or(&word).to_owned();
    }
    if word.chars().count() < 3 {
        return None;
    }
    let german = common_letters(word.strip_suffix("isch").filter(|w| w.len() > 3).unwrap_or(&word));
    gloss.split([',', ';']).take(3).find_map(|part| {
        let term = part.trim();
        let term = term.strip_prefix("to ").or_else(|| term.strip_prefix("a ")).unwrap_or(term);
        if term.len() < 3 || !term.chars().all(|c| c.is_ascii_alphabetic()) {
            return None;
        }
        let plain = term.to_lowercase();
        let stem = ["ical", "ic", "ate", "ize", "ise", "e"].iter().find_map(|s| plain.strip_suffix(s)).filter(|s| s.len() > 2).unwrap_or(&plain);
        let close = |a: &str, b: &str| a.chars().next() == b.chars().next() && distance(a, b) * 4 <= a.chars().count().max(b.chars().count());
        let german_e = german.trim_end_matches('e');
        (close(&german, &common_letters(&plain)) || close(german_e, &common_letters(stem)) || close(&german, &common_letters(stem))).then(|| term.to_owned())
    })
}

/// Common words of one kind that differ by an umlaut, *ß* or a turned *ie*.
fn alike_in_form(entries: &[Entry], keys: &[String]) -> Vec<Vec<String>> {
    let mut by_shape: BTreeMap<(String, String), Vec<(u32, usize)>> = BTreeMap::new();
    for (i, e) in entries.iter().enumerate() {
        let (Some(freq), pos) = (e.freq, e.first_pos()) else { continue };
        if freq > 8000 || !matches!(pos, "noun" | "verb" | "adj") || e.headword.chars().count() < 4 || keys[i].matches('|').count() > 1 || e.senses.first().is_some_and(is_later) {
            continue;
        }
        let shape = fold_german(&e.headword).replace('ä', "a").replace('ö', "o").replace('ü', "u").replace("ei", "ie");
        by_shape.entry((pos.to_owned(), shape)).or_default().push((freq, i));
    }
    // One word in two spellings, or a word and its own plural, is not two words.
    let same = |a: &Entry, b: &Entry| fold_german(&a.headword) == fold_german(&b.headword) || info(a, "plural") == Some(&b.headword) || info(b, "plural") == Some(&a.headword);
    let distinct = |g: &Vec<(u32, usize)>| g.iter().all(|(_, a)| g.iter().all(|(_, b)| a == b || !same(&entries[*a], &entries[*b])));
    by_shape.into_values().filter(|g| (2..=3).contains(&g.len()) && distinct(g)).map(|g| g.into_iter().map(|(_, i)| keys[i].clone()).collect()).collect()
}

fn lines(text: &'static str) -> impl Iterator<Item = Vec<&'static str>> {
    text.lines().filter(|l| !l.starts_with('#') && !l.trim().is_empty()).map(|l| l.split('\t').collect())
}

fn write(entries: &[Entry], counts: &Counts) -> Result<Vec<u8>> {
    let manifest = PackManifest { lang: "de".into(), ..Default::default() };
    let (bytes, _) = build_pack(manifest, entries, PackOptions::default());
    let language = Language::new(DictionaryPack::from_bytes(bytes)?, None);
    let keys = language.item_keys(&(1..=entries.len() as u32).collect::<Vec<_>>());
    let known: HashSet<&str> = keys.iter().map(String::as_str).collect();
    let mut depth = Depth { v: 1, together: collocations(entries, &keys, counts), ..Default::default() };
    for l in lines(FALSE_FRIENDS) {
        let [word, pos, english, german] = l[..] else { return Err(format!("german-false-friends.tsv: {l:?}").into()) };
        let key = format!("{word}|{pos}");
        if known.contains(key.as_str()) {
            depth.false_friends.insert(key, (english.into(), german.into()));
        } else {
            println!("  german-false-friends.tsv: no {key}");
        }
    }
    for (e, key) in entries.iter().zip(&keys) {
        if e.freq.is_some_and(|f| f <= 30_000)
            && !depth.false_friends.contains_key(key)
            && let Some(english) = cognate(e)
        {
            depth.cognates.insert(key.clone(), english);
        }
    }
    let mut pairs: HashSet<Vec<String>> = HashSet::new();
    for l in lines(CONFUSABLES) {
        let [group, english, german] = l[..] else { return Err(format!("german-confusables.tsv: {l:?}").into()) };
        let group: Vec<String> = group.split(' ').map(str::to_owned).collect();
        if let Some(missing) = group.iter().find(|k| !known.contains(k.as_str())) {
            println!("  german-confusables.tsv: no {missing}");
            continue;
        }
        for a in &group {
            for b in &group {
                pairs.insert(vec![a.clone(), b.clone()]);
            }
        }
        depth.confused.push((group, english.into(), german.into()));
    }
    for group in alike_in_form(entries, &keys) {
        if !group[1..].iter().all(|b| pairs.contains(&vec![group[0].clone(), b.clone()])) {
            depth.confused.push((group, String::new(), String::new()));
        }
    }
    let json = serde_json::to_vec(&depth)?;
    println!(
        "  {FILE}: {} words with usual companions, {} like in English, {} false friends, {} groups easily mixed up, {:.0} KB",
        depth.together.len(),
        depth.cognates.len(),
        depth.false_friends.len(),
        depth.confused.len(),
        json.len() as f64 / 1e3
    );
    Ok(json)
}

/// Puts the usual meanings first, ranks words written alike, and returns `depth.json`.
pub fn study(paths: &Paths, entries: &mut [Entry]) -> Result<Vec<u8>> {
    let started = std::time::Instant::now();
    let pairs = sentences(paths)?;
    println!("  {} sentences with a translation ({:.0} s)", pairs.len(), started.elapsed().as_secs_f64());
    let stemmer = Stemmer::new();
    let mut term_ids: HashMap<Vec<String>, u32> = HashMap::new();
    // Each entry's terms, a list for each meaning.
    let glosses: Vec<Vec<Vec<u32>>> = entries
        .iter()
        .map(|e| {
            if !matches!(e.first_pos(), "noun" | "verb" | "adj" | "adv") {
                return Vec::new();
            }
            e.senses
                .iter()
                .map(|s| {
                    terms(&stemmer, s.glosses.first().map_or("", String::as_str))
                        .into_iter()
                        .map(|t| {
                            let next = term_ids.len() as u32;
                            *term_ids.entry(t).or_insert(next)
                        })
                        .collect()
                })
                .collect()
        })
        .collect();
    let counts = count(entries, &pairs, &term_ids);
    println!("  read ({:.0} s)", started.elapsed().as_secs_f64());
    let mut everywhere = vec![0u32; term_ids.len()];
    for t in counts.hits.iter().flatten() {
        everywhere[*t as usize] += 1;
    }

    // Words written alike are weighed together: the line does not always tell which is meant.
    let mut groups: BTreeMap<(String, String), Vec<usize>> = BTreeMap::new();
    for (i, e) in entries.iter().enumerate().filter(|(i, _)| !glosses[*i].is_empty()) {
        groups.entry((e.headword.clone(), e.first_pos().to_owned())).or_default().push(i);
    }
    let (mut moved, mut pinned) = (0, 0);
    for ((word, pos), group) in &groups {
        let mut sample: Vec<u32> = group.iter().flat_map(|i| counts.sentences.get(&(*i as u32 + 1)).into_iter().flatten().copied()).collect();
        sample.sort_unstable();
        sample.dedup();
        let step = (sample.len() / SAMPLE).max(1);
        let sample: Vec<u32> = sample.into_iter().step_by(step).collect();
        let all: Vec<Vec<u32>> = group.iter().flat_map(|i| glosses[*i].iter().cloned()).collect();
        let scores = sense_scores(&all, &sample, &counts.hits, &everywhere);
        let mut at = 0;
        let mut each: Vec<f64> = Vec::new();
        for i in group {
            let senses = &mut entries[*i].senses;
            let own = &scores[at..at + senses.len()];
            at += senses.len();
            each.push(own.iter().map(|s| s.max(0.0)).sum());
            let pin = words::first_sense(word, pos).and_then(|start| senses.iter().position(|s| s.glosses.first().is_some_and(|g| g.starts_with(start))));
            let best = match pin {
                Some(p) => {
                    pinned += 1;
                    p
                }
                None => {
                    let b = usual(own, sample.len(), |k| !is_later(&senses[k]));
                    moved += usize::from(b > 0);
                    b
                }
            };
            senses[..=best].rotate_right(1);
        }
        if group.len() < 2 {
            continue;
        }
        let total: f64 = each.iter().sum();
        let main = entries[group[0]].freq;
        let best = (0..each.len()).max_by(|a, b| each[*a].total_cmp(&each[*b])).unwrap_or(0);
        if best > 0 && each[best] >= LEAST && each[best] > 1.5 * each[0] && words::main_mark(word, pos).is_none() {
            println!(
                "  main word? {word}\t{pos}\t{:.0} {:?} / {:.0} {:?}",
                each[0],
                entries[group[0]].senses[0].glosses[0],
                each[best],
                (entries[group[best]].info.as_ref().map(|i| i.0.iter().filter(|(k, _)| matches!(k.as_str(), "gender" | "plural" | "past")).cloned().collect::<Vec<_>>()), &entries[group[best]].senses[0].glosses[0]),
            );
        }
        for (n, i) in group.iter().enumerate().skip(1) {
            // A rank for the rarer word: the spelling's own, by its share. None when it is hardly ever meant.
            let rare = entries[*i].senses.iter().all(is_later);
            let share = if total >= LEAST { each[n] / total } else { 0.25 };
            entries[*i].freq = main.filter(|_| !rare && share >= 0.03).map(|r| (f64::from(r) / share).min(400_000.0) as u32);
        }
    }
    println!("  {moved} words now start with the meaning their translations show, {pinned} by hand");
    let depth = write(entries, &counts)?;
    println!("  studied in {:.0} s", started.elapsed().as_secs_f64());
    Ok(depth)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::dict::{Info, Sense};

    #[test]
    fn reads_the_words_of_a_gloss() {
        let s = Stemmer::new();
        let t = |g: &str| terms(&s, g).iter().map(|t| t.join(" ")).collect::<Vec<_>>();
        assert_eq!(t("to find; to discover"), ["find", "discover"]);
        assert_eq!(t("film (a thin layer of some substance)"), ["film"]);
        assert_eq!(t("to be mistaken (about something), to err"), ["mistaken", "err"]);
        assert_eq!(t("something of the kind"), Vec::<String>::new());
        assert_eq!(s.stem("movies"), s.stem("movie"));
        assert_eq!(s.stem("stopped"), "stop");
        assert_eq!(s.stem("went"), "go");
    }

    #[test]
    fn a_meaning_leads_only_when_clearly_ahead() {
        // Word 0 in every tenth sentence, word 1 in all the others.
        let hits: Vec<Vec<u32>> = (0..100).map(|i| if i % 10 == 0 { vec![0] } else { vec![1] }).chain((0..900).map(|_| vec![])).collect();
        let sample: Vec<u32> = (0..100).collect();
        let scores = sense_scores(&[vec![0], vec![1]], &sample, &hits, &[10, 90]);
        assert!(scores[1] > 3.0 * scores[0]);
        assert_eq!(usual(&scores, 100, |_| true), 1);
        assert_eq!(usual(&scores, 100, |i| i != 1), 0);
        assert_eq!(usual(&[10.0, 20.0], 100, |_| true), 0);
        assert_eq!(usual(&[0.0, 3.0], 100, |_| true), 0);
    }

    fn entry(headword: &str, pos: &str, gloss: &str) -> Entry {
        Entry { headword: headword.into(), pos: vec![pos.into()], senses: vec![Sense { glosses: vec![gloss.into()], tags: None }], ..Default::default() }
    }

    #[test]
    fn finds_words_like_their_english_relatives() {
        for (word, pos, gloss, english) in [
            ("Haus", "noun", "house, building", Some("house")),
            ("Wasser", "noun", "water", Some("water")),
            ("trinken", "verb", "to drink", Some("drink")),
            ("Musik", "noun", "music", Some("music")),
            ("fotografieren", "verb", "to photograph", Some("photograph")),
            ("Hund", "noun", "dog, hound", Some("hound")),
            ("Baum", "noun", "tree", None),
            ("aktuell", "adj", "current", None),
            ("Tisch", "noun", "table", None),
        ] {
            assert_eq!(cognate(&entry(word, pos, gloss)).as_deref(), english, "{word}");
        }
    }

    #[test]
    fn counts_a_nouns_companions() {
        let noun = |w: &str, forms: &[&str], g: &str| Entry {
            keys: std::iter::once(w).chain(forms.iter().copied()).map(str::to_owned).collect(),
            info: Some(Info(vec![("gender".into(), InfoValue::One(g.into()))])),
            ..entry(w, "noun", "x")
        };
        let other = |w: &str, pos: &str, forms: &[&str]| Entry { keys: std::iter::once(w).chain(forms.iter().copied()).map(str::to_owned).collect(), ..entry(w, pos, "x") };
        let entries = vec![
            noun("Fehler", &[], "m"),
            other("machen", "verb", &["macht", "gemacht"]),
            other("haben", "verb", &["hat"]),
            other("groß", "adj", &["großen"]),
            other("ein", "article", &["einen"]),
            other("er", "pron", &[]),
            other("der", "article", &["dem"]),
            noun("Lust", &[], "f"),
            other("tanzen", "verb", &[]),
            other("zu", "particle", &[]),
            noun("Rest", &[], "m"),
            noun("Leben", &["Lebens"], "n"),
            other("mein", "det", &["meines"]),
        ];
        // The last two: *Lust* goes with *hat*, *Lebens* with the noun before it.
        let pairs: Vec<(String, String)> = ["Er macht einen Fehler.", "Er hat einen großen Fehler gemacht.", "Der Fehler macht x.", "Er hat Lust zu tanzen.", "Er tanzen er meines Lebens."].iter().map(|s| (s.to_string(), String::new())).collect();
        let counts = count(&entries, &pairs, &HashMap::new());
        let of = |kind: char| counts.together.iter().filter(|(k, _)| k.kind == kind).map(|(k, v)| (k.other.clone(), v.clone())).collect::<Vec<_>>();
        assert_eq!(of('v'), [("machen".to_owned(), HashMap::from([("einen Fehler".to_owned(), 2)]))]);
        assert_eq!(of('a').len(), 1);
        assert_eq!(with_ending("groß", "m"), "großer");
        assert_eq!(with_ending("hoch", "f"), "hohe");
        assert_eq!(with_ending("dunkel", "n"), "dunkles");
        assert_eq!(with_ending("teuer", "n"), "teures");
    }

    #[test]
    fn the_checked_lists_are_well_formed() {
        assert!(lines(FALSE_FRIENDS).all(|l| l.len() == 4 && l.iter().all(|f| !f.is_empty())));
        assert!(lines(CONFUSABLES).all(|l| l.len() == 3 && l[0].contains(' ') && l[0].split(' ').all(|k| k.contains('|'))));
    }
}
