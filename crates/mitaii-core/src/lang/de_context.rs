//! What the words around a German word say about it (W60).
//!
//! - Two words written alike (KNOW-15): *der See* and *die See*, *die Bank*
//!   (*Bänke*) and *die Bank* (*Banken*), *umfahren* (drive around) and
//!   *umfahren* (run over). The pack lists them as entries of their own; here
//!   the article, the adjective's ending, the preposition's case, the number
//!   and the verb's form choose between them. What they cannot tell is said
//!   on the token (`homograph: "unsure"`), never hidden.
//! - Small words read by their place in the clause: *da*, *so*, *wie*, *wo*,
//!   *denn*, *damit*, *seit*, *bis*, *noch*, *nur*, *mehr*.
//! - Participles: "hat gebrochen" is *brechen*, "ist gestiegen" *steigen*,
//!   while "ist verrückt" stays the adjective.
//! - A capital at the start of a sentence: "Hast du", "Halt den Mund",
//!   "Jetzt reicht's" are no nouns.

use super::tagger::{before_in_clause, enabled, next_in_clause, promote};
use super::{Partner, Token, de_words, item_key};
use crate::dict::{Entry, Found, InfoValue};
use crate::text::is_capitalized;
use std::rc::Rc;

type Ranked = Vec<Vec<Rc<Entry>>>;

pub(super) fn fact<'a>(e: &'a Entry, key: &str) -> Option<&'a str> {
    match e.info.as_ref()?.get(key)? {
        InfoValue::One(v) => Some(v),
        InfoValue::Many(v) => v.first().map(String::as_str),
    }
}

pub(super) fn has_fact(e: &Entry, key: &str, value: &str) -> bool {
    match e.info.as_ref().and_then(|i| i.get(key)) {
        Some(InfoValue::One(v)) => v == value,
        Some(InfoValue::Many(v)) => v.iter().any(|x| x == value),
        None => false,
    }
}

// --------------------------------------------------------------- homographs

/// The entries that are other words written the same with the same part of
/// speech, the entry itself among them, in the dictionary's order. The pack
/// lists the main word first (the one that keeps the plain key).
pub(super) fn homographs(e: &Entry, found: &Found) -> Vec<Rc<Entry>> {
    if !matches!(e.first_pos(), "noun" | "verb") {
        return Vec::new();
    }
    let mut all: Vec<Rc<Entry>> = found
        .get(&e.headword)
        .iter()
        .filter(|x| x.headword == e.headword && x.first_pos() == e.first_pos())
        .cloned()
        .collect();
    all.sort_by_key(|x| x.id);
    all
}

/// The knowledge item of an entry. A word with homographs of the same part of
/// speech has one item each: the main one keeps the plain key ("Bank|noun"),
/// so what the learner knew stays; the others add what tells them apart: the
/// gender ("See|noun|f"), the gender and plural when that is needed
/// ("Bank|noun|f:Bänke"), a verb's past ("umfahren|verb|fuhr um").
pub(super) fn entry_key(e: &Entry, found: &Found) -> String {
    let plain = item_key(&e.headword, Some(e.first_pos()));
    let all = homographs(e, found);
    if all.len() < 2 || all[0].id == e.id {
        return plain;
    }
    let mark = if e.first_pos() == "verb" {
        fact(e, "past").unwrap_or("").to_owned()
    } else {
        let gender = fact(e, "gender").unwrap_or("");
        let alone = all.iter().filter(|x| fact(x, "gender").unwrap_or("") == gender).count() == 1;
        if alone && !gender.is_empty() { gender.to_owned() } else { fact(e, "plural").map_or(String::new(), |p| format!("{gender}:{p}")) }
    };
    if mark.is_empty() { plain } else { format!("{plain}|{mark}") }
}

const N: u8 = 1;
const A: u8 = 2;
const D: u8 = 4;
const G: u8 = 8;

/// What an article or an adjective ending allows: (gender or 'p' for the plural, cases).
type Allowed = Vec<(char, u8)>;

fn ending(e: &str, definite: bool) -> Allowed {
    match e {
        "er" => vec![('m', N), ('f', D | G), ('p', G)],
        "e" => vec![('f', N | A), ('p', N | A)],
        "es" => {
            if definite {
                vec![('n', N | A), ('m', G), ('n', G)]
            } else {
                vec![('m', G), ('n', G)]
            }
        }
        "en" => vec![('m', A), ('p', D)],
        "em" => vec![('m', D), ('n', D)],
        _ => Vec::new(),
    }
}

/// What a determiner says about its noun; None when it is not one.
fn determiner(word: &str) -> Option<Allowed> {
    Some(match word {
        "der" => ending("er", true),
        "die" => ending("e", true),
        "das" => vec![('n', N | A)],
        "den" => ending("en", true),
        "dem" => ending("em", true),
        "des" => vec![('m', G), ('n', G)],
        "im" | "am" | "zum" | "vom" | "beim" => vec![('m', D), ('n', D)],
        "ins" | "ans" | "aufs" | "fürs" | "durchs" | "ums" => vec![('n', A)],
        "zur" => vec![('f', D)],
        _ => {
            for stem in ["ein", "kein", "mein", "dein", "sein", "ihr", "unser", "euer", "eur"] {
                if let Some(e) = word.strip_prefix(stem) {
                    return if e.is_empty() && stem != "eur" {
                        Some(vec![('m', N), ('n', N | A)])
                    } else {
                        Some(ending(e, false)).filter(|a| !a.is_empty())
                    };
                }
            }
            for stem in ["dies", "jed", "jen", "welch", "manch", "solch", "all", "beid"] {
                if let Some(e) = word.strip_prefix(stem) {
                    return Some(ending(e, true)).filter(|a| !a.is_empty());
                }
            }
            return None;
        }
    })
}

/// The cases a preposition takes.
fn governed_cases(word: &str) -> Option<u8> {
    Some(match word {
        "durch" | "für" | "gegen" | "ohne" | "um" | "bis" => A,
        "aus" | "bei" | "mit" | "nach" | "seit" | "von" | "zu" | "gegenüber" => D,
        "an" | "auf" | "in" | "über" | "unter" | "vor" | "hinter" | "neben" | "zwischen" => A | D,
        "wegen" | "trotz" | "während" | "statt" => G | D,
        _ => return None,
    })
}

/// How an entry's forms fit the written form: singular, plural.
fn number(e: &Entry, text: &str) -> (bool, bool) {
    let word = e.headword.as_str();
    let plural = fact(e, "plural");
    let pl = plural.is_some_and(|p| text == p || text.strip_suffix('n') == Some(p));
    let genitive = fact(e, "genitive");
    let sg = text == word || genitive == Some(text) || text.strip_suffix('s') == Some(word) || text.strip_suffix("es") == Some(word) || (!pl && text.strip_suffix('e') == Some(word)) || (!pl && matches!(text.strip_prefix(word), Some("n" | "en")));
    if !sg && !pl { (true, plural.is_none() && fact(e, "singularOnly").is_none()) } else { (sg, pl) }
}

/// What stands before the noun at `i`: what its article or ending allows, and
/// where the noun phrase starts.
fn phrase_before(tokens: &[Token], ranked: &Ranked, i: usize) -> (Option<Allowed>, usize) {
    let before = before_in_clause(tokens, i);
    let mut adjective: Option<String> = None;
    let mut start = i;
    let mut allowed: Option<Allowed> = None;
    for j in before.iter().take(4).copied() {
        let lower = tokens[j].written.as_ref().map_or_else(|| tokens[j].text.to_lowercase(), |w| w.word.to_lowercase());
        // A short form's last word is the article: "auf dem".
        let lower = lower.rsplit(' ').next().unwrap_or(&lower).to_owned();
        if let Some(d) = determiner(&lower) {
            start = j;
            // "ein großer See", "ein altes Tor": the adjective carries what "ein" leaves open.
            allowed = Some(match (&adjective, d.len() == 2 && d.contains(&('m', N)) && d.contains(&('n', N | A))) {
                (Some(adj), true) if adj.ends_with("er") => vec![('m', N)],
                (Some(adj), true) if adj.ends_with("es") => vec![('n', N | A)],
                _ => d,
            });
            break;
        }
        let adj_like = ranked[j].iter().any(|e| matches!(e.first_pos(), "adj" | "num")) || tokens[j].text.chars().all(|c| c.is_ascii_digit());
        if !adj_like || is_capitalized(&tokens[j].text) && j != *before.last().unwrap_or(&j) {
            break;
        }
        if adjective.is_none() {
            adjective = Some(lower);
        }
        start = j;
    }
    if allowed.is_none()
        && let Some(adj) = adjective
    {
        // Without an article the adjective shows the case itself: "auf hoher See".
        allowed = ["er", "es", "em", "en", "e"].iter().find(|e| adj.ends_with(*e)).map(|e| match *e {
            "es" => vec![('n', N | A)],
            "en" => vec![('m', A | G), ('n', G), ('p', D)],
            e => ending(e, true),
        });
    }
    // The preposition before it limits the cases.
    if let Some(a) = &mut allowed
        && let Some(p) = before_in_clause(tokens, start).first()
        && let Some(cases) = governed_cases(&tokens[*p].text.to_lowercase())
    {
        let limited: Allowed = a.iter().map(|(g, c)| (*g, c & cases)).filter(|(_, c)| *c != 0).collect();
        if !limited.is_empty() {
            *a = limited;
        }
    }
    (allowed, start)
}

/// Words near a homograph that settle what grammar cannot: the entry whose
/// plural is given is meant when one of them is in the line.
const CUES: &[(&str, &str, &[&str])] = &[
    ("Bank", "Bänke", &["sitzen", "setzen", "Park", "Garten", "hinsetzen", "Holz", "Spieler", "Trainer"]),
    ("Bank", "Banken", &["Geld", "Konto", "arbeiten", "Kredit", "überfallen", "Überfall", "überweisen", "Überweisung", "Euro", "Zins", "Kunde", "ausrauben", "abheben", "Filiale", "Zentrale", "anlegen"]),
    ("Mutter", "Muttern", &["Schraube", "Schraubenschlüssel", "festziehen", "Gewinde"]),
    ("Strauß", "Strauße", &["Vogel", "Ei", "Afrika", "Feder"]),
    ("Strauß", "Sträuße", &["Blume", "Rose", "schenken", "Vase"]),
];

/// The homographs that have the written form, best first.
fn forms_of(ranked: &[Rc<Entry>], all: &[Rc<Entry>]) -> Vec<Rc<Entry>> {
    ranked.iter().filter(|r| all.iter().any(|e| e.id == r.id)).cloned().collect()
}

/// Chooses between nouns written alike. True: the grammar tells.
fn choose_noun(tokens: &[Token], ranked: &mut Ranked, i: usize, all: &[Rc<Entry>]) -> bool {
    let text = tokens[i].written.as_ref().map_or(tokens[i].text.clone(), |w| w.word.clone());
    // Only the words that have this form: "Bänke" is a form of one Bank.
    let own = forms_of(&ranked[i], all);
    if own.len() == 1 {
        promote(&mut ranked[i], |e| e.id == own[0].id);
        return true;
    }
    let (allowed, start) = phrase_before(tokens, ranked, i);
    let mut fits = own.clone();
    if let Some(allowed) = &allowed {
        // "Die Leiter ist kaputt": the verb after a subject shows its number.
        let subject = before_in_clause(tokens, start).is_empty();
        let singular_verb = subject
            && next_in_clause(tokens, i).is_some_and(|j| {
                let v = tokens[j].text.to_lowercase();
                matches!(v.as_str(), "ist" | "war" | "hat" | "hatte" | "wird" | "wurde" | "kann" | "muss" | "soll" | "will" | "darf")
                    || ranked[j].first().is_some_and(|e| e.first_pos() == "verb" && (fact(e, "present3") == Some(&v) || fact(e, "past") == Some(&v)))
            });
        let plural_verb = subject
            && next_in_clause(tokens, i).is_some_and(|j| {
                matches!(tokens[j].text.as_str(), "sind" | "waren" | "haben" | "hatten" | "werden" | "wurden" | "können" | "müssen" | "sollen" | "wollen" | "dürfen")
            });
        fits.retain(|e| {
            let (sg, pl) = number(e, &text);
            let g = fact(e, "gender").and_then(|g| g.chars().next());
            allowed.iter().any(|(want, _)| match want {
                'p' => pl && !singular_verb,
                w => sg && !plural_verb && g.is_none_or(|g| g == *w || matches!(e.info.as_ref().and_then(|x| x.get("gender")), Some(InfoValue::Many(v)) if v.iter().any(|x| x.starts_with(*w)))),
            })
        });
    }
    if fits.len() == 1 {
        promote(&mut ranked[i], |e| e.id == fits[0].id);
        return true;
    }
    let pool = if fits.is_empty() { &own } else { &fits };
    // What stands in the line: "sich auf die Bank setzen".
    let near = |cue: &str| {
        tokens.iter().zip(ranked.iter()).any(|(t, r)| t.is_word && (t.text.starts_with(cue) || r.first().is_some_and(|e| e.headword == cue)))
    };
    for e in pool {
        let plural = fact(e, "plural").unwrap_or("");
        if CUES.iter().any(|(w, p, cues)| *w == e.headword && *p == plural && cues.iter().any(|c| near(c))) {
            let id = e.id;
            promote(&mut ranked[i], |e| e.id == id);
            return true;
        }
    }
    let sure = !has_rival(pool);
    let first = pool[0].id;
    promote(&mut ranked[i], |e| e.id == first);
    sure
}

/// How many times rarer a word may be and still be a likely reading.
const RIVAL: u32 = 15;

/// Whether another of these words could well be meant instead of the first.
/// The pack gives the rarer of two words written alike a frequency rank by its
/// share, and none when it is hardly ever meant (*der Tag*, a label).
fn has_rival(pool: &[Rc<Entry>]) -> bool {
    let Some((first, others)) = pool.split_first() else { return false };
    others.iter().any(|e| match (first.freq, e.freq) {
        (Some(a), Some(b)) => b <= a.saturating_mul(RIVAL),
        (Some(_), None) => false,
        _ => true,
    })
}

/// Chooses between verbs written alike. True: the form tells.
fn choose_verb(tokens: &[Token], ranked: &mut Ranked, i: usize, all: &[Rc<Entry>]) -> bool {
    let own = forms_of(&ranked[i], all);
    if own.len() == 1 {
        promote(&mut ranked[i], |e| e.id == own[0].id);
        return true;
    }
    let lower = tokens[i].text.to_lowercase();
    let mut fits = own.clone();
    let separable = |e: &Entry| fact(e, "prefix").is_some();
    if own.iter().any(|e| separable(e)) && own.iter().any(|e| !separable(e)) {
        let aux = auxiliaries(tokens, i);
        if fits.iter().any(|e| !separable(e) && fact(e, "participle") == Some(&lower)) && (aux.haben || aux.werden && lower.ends_with('t')) {
            // "Wir haben den Stau umfahren": the other's participle is "umgefahren".
            fits.retain(|e| !separable(e));
        } else if own.iter().any(|e| e.headword != lower) && !ends_clause(tokens, i) {
            // "Er umfährt den Stau": in a main clause the other would be apart.
            fits.retain(|e| !separable(e));
        } else if before_in_clause(tokens, i).first().is_some_and(|j| tokens[*j].text.eq_ignore_ascii_case("zu")) {
            // "zu umfahren": the other is written "umzufahren".
            fits.retain(|e| !separable(e));
        }
    }
    let pool = if fits.is_empty() { &own } else { &fits };
    let first = pool[0].id;
    let sure = !has_rival(pool);
    promote(&mut ranked[i], |e| e.id == first);
    sure
}

/// Nothing but the clause's end follows.
fn ends_clause(tokens: &[Token], i: usize) -> bool {
    next_in_clause(tokens, i).is_none()
}

/// "mit dem Rauchen": a verb used as a noun, where the noun that has the same
/// form (*Rauch*, plural) cannot stand after the article.
fn verb_as_noun(tokens: &[Token], ranked: &Ranked, i: usize) -> Option<u32> {
    let text = &tokens[i].text;
    // "aus meinem Herzen": the one neuter noun with a dative of its own.
    let best = ranked[i].first().filter(|e| e.first_pos() == "noun" && e.headword != *text && e.headword != "Herz")?;
    let lower = text.to_lowercase();
    let verb = ranked[i].iter().find(|e| e.first_pos() == "verb" && e.headword == lower)?;
    let allowed = phrase_before(tokens, ranked, i).0?;
    let (sg, pl) = number(best, text);
    let gender = fact(best, "gender").and_then(|g| g.chars().next())?;
    let fits = allowed.iter().any(|(want, _)| if *want == 'p' { pl } else { sg && *want == gender });
    (!fits && allowed.iter().any(|(want, _)| *want == 'n')).then_some(verb.id)
}

/// Settles which of several words written alike each token is. Returns the
/// tokens whose choice changed; `sure` is set for those that have homographs.
pub(super) fn settle_homographs(tokens: &mut [Token], ranked: &mut Ranked, found: &Found) -> Vec<usize> {
    let mut changed = Vec::new();
    for i in 0..tokens.len() {
        let Some(best) = ranked[i].first().cloned() else { continue };
        if !tokens[i].is_word || tokens[i].part_of.is_some() {
            continue;
        }
        if let Some(verb) = verb_as_noun(tokens, ranked, i) {
            promote(&mut ranked[i], |e| e.id == verb);
            changed.push(i);
            continue;
        }
        let all = homographs(&best, found);
        if all.len() < 2 {
            continue;
        }
        let sure = if best.first_pos() == "noun" { choose_noun(tokens, ranked, i, &all) } else { choose_verb(tokens, ranked, i, &all) };
        tokens[i].homograph = Some(if sure { "clear" } else { "unsure" }.into());
        if ranked[i][0].id != best.id {
            changed.push(i);
        }
    }
    changed
}

// --------------------------------------------------------------- auxiliaries

#[derive(Default, Debug)]
struct Auxiliaries {
    haben: bool,
    sein: bool,
    werden: bool,
}

const HABEN: &[&str] = &["habe", "hab", "hast", "hat", "haben", "habt", "hatte", "hattest", "hatten", "hattet", "hätte", "hättest", "hätten", "hättet", "hab's", "haste", "hat's", "ham"];
const SEIN: &[&str] = &["bin", "bist", "ist", "sind", "seid", "war", "warst", "waren", "wart", "wäre", "wärst", "wären", "sei", "seien", "is", "is'n", "biste", "ist's", "ist'n", "war's", "war'n", "wär", "wär's"];
const WERDEN: &[&str] = &["wird", "wurde", "wurden", "wurdest", "würde", "würden", "werden", "worden", "werde", "wirst"];

/// The auxiliary verbs in the clause of token `i`.
fn auxiliaries(tokens: &[Token], i: usize) -> Auxiliaries {
    let mut out = Auxiliaries::default();
    let mut around = before_in_clause(tokens, i);
    let mut j = i;
    while let Some(next) = next_in_clause(tokens, j) {
        around.push(next);
        j = next;
    }
    for k in around {
        let w = tokens[k].text.to_lowercase();
        out.haben |= HABEN.contains(&w.as_str());
        out.sein |= SEIN.contains(&w.as_str());
        out.werden |= WERDEN.contains(&w.as_str());
    }
    out
}

/// Participles that are nearly always adjectives after *sein* and *werden*.
const ADJECTIVES: &[&str] = &["verrückt", "bekannt", "beliebt", "berühmt", "betrunken", "geeignet", "gewohnt", "erwachsen", "verliebt", "verwandt", "begeistert", "interessiert", "verheiratet", "aufgeregt", "ausgezeichnet", "gelassen", "überzeugt", "erkältet", "besessen", "gespannt"];

pub(super) fn is_participle(e: &Entry, lower: &str) -> bool {
    e.first_pos() == "verb" && e.headword != *lower && (fact(e, "participle") == Some(lower) || (fact(e, "participle").is_none() && lower.contains("ge") && (lower.ends_with('t') || lower.ends_with("en"))))
        // "vergessen", "bekommen": the participle is written like the infinitive.
        || e.first_pos() == "verb" && e.headword == *lower && fact(e, "participle") == Some(lower)
}

// --------------------------------------------------------------- small words

fn pos_at(ranked: &Ranked, i: usize) -> &str {
    ranked[i].first().map_or("", |e| e.first_pos())
}

fn has(ranked: &Ranked, i: usize, pos: &str) -> bool {
    ranked[i].iter().any(|e| e.first_pos() == pos)
}

const NEGATIONS: &[&str] = &["nicht", "nichts", "nie", "niemals", "niemand", "nimmer", "nix", "kaum", "nich"];
const POSSESSIVES: &[&str] = &["mein", "meine", "dein", "deine", "sein", "seine", "ihr", "ihre", "unser", "unsere", "euer", "eure"];
/// Commands that are written like a noun and often stand alone.
const COMMANDS: &[&str] = &["schau", "warte", "lauf"];
pub(super) const MODALS: &[&str] = &["kann", "kannst", "können", "könnt", "könnte", "könntest", "könnten", "muss", "musst", "müssen", "müsst", "musste", "müsste", "darf", "darfst", "dürfen", "will", "willst", "wollen", "wollt", "wollte", "wollten", "soll", "sollst", "sollen", "sollte", "solltest", "sollten", "möchte", "möchtest", "möchten"];
const SUBJECTS: &[&str] = &["ich", "du", "er", "sie", "es", "wir", "ihr", "man", "sich", "mich", "dich", "mir", "dir", "uns", "ihn", "ihm", "das", "der", "die", "den", "dem", "nicht", "mal", "doch", "bitte", "ein", "eine", "einen", "jemand", "euch", "deine", "deinen", "dein", "meine", "meinen"];

/// The last word of the clause is a verb form: the clause has a conjunction
/// at its head ("da er krank ist").
fn verb_last(tokens: &[Token], ranked: &Ranked, i: usize) -> bool {
    let mut last = i;
    while let Some(j) = next_in_clause(tokens, last) {
        last = j;
    }
    last != i && has(ranked, last, "verb") && !is_capitalized(&tokens[last].text)
}

/// Reads small words, participles and sentence starts by their neighbours.
/// Returns the tokens whose best entry changed. `starts[i]`: token `i` starts
/// a sentence.
pub(super) fn refine(tokens: &[Token], ranked: &mut Ranked, starts: &[bool]) -> Vec<usize> {
    let mut changed = Vec::new();
    if !enabled() {
        return changed;
    }
    for i in 0..tokens.len() {
        if !tokens[i].is_word || ranked[i].len() < 2 {
            continue;
        }
        let lower = tokens[i].text.to_lowercase();
        let prev = before_in_clause(tokens, i);
        let first = prev.is_empty();
        let next = next_in_clause(tokens, i);
        let prefer = |ranked: &mut Ranked, pos: &str| promote(&mut ranked[i], |e| e.first_pos() == pos);
        let next_text = next.map(|j| tokens[j].text.to_lowercase()).unwrap_or_default();

        // A capital that only starts the sentence.
        if starts[i] && is_capitalized(&tokens[i].text) && matches!(pos_at(ranked, i), "noun" | "name") {
            let noun = ranked[i][0].clone();
            let next_is_verb = next.is_some_and(|j| pos_at(ranked, j) == "verb" && !is_capitalized(&tokens[j].text));
            let moved = if noun.first_pos() == "name" {
                // "Alle warten": the river Alle is meant far more rarely.
                promote(&mut ranked[i], |e| e.first_pos() != "name" && e.first_pos() != "noun")
            } else if ranked[i].iter().any(|e| e.first_pos() == "adv" && e.headword == lower && ranked[i].iter().all(|v| v.first_pos() != "verb" || v.freq.unwrap_or(u32::MAX) / 20 > e.freq.unwrap_or(u32::MAX))) {
                // "Heute Abend": not the noun *das Heute*, nor *heuen* (to make hay).
                promote(&mut ranked[i], |e| e.first_pos() == "adv" && e.headword == lower)
            } else if lower == "bitte" {
                // "Bitte!", "Bitte setzen Sie sich": please; but "Bitte um Ruhe".
                next_text != "um" && tokens.len() > i + 1 && promote(&mut ranked[i], |e| e.first_pos() == "adv")
            } else if COMMANDS.contains(&lower.as_str()) && next.is_none() && tokens.len() > i + 1 {
                // "Warte, ich komme.", "Lauf!"
                promote(&mut ranked[i], |e| e.first_pos() == "verb")
            } else if ranked[i].iter().any(|e| e.first_pos() == "verb") {
                // "Hast du", "Halt den Mund", "Quatsch nicht so"; but "Essen ist fertig".
                SUBJECTS.contains(&next_text.as_str()) && !next_is_verb && promote(&mut ranked[i], |e| e.first_pos() == "verb")
            } else {
                // "Jetzt", "Ach": the small word written the same.
                promote(&mut ranked[i], |e| e.headword == lower)
            };
            if moved {
                changed.push(i);
            }
            continue;
        }

        let before = |at: usize| prev.get(at).map(|j| tokens[*j].text.to_lowercase()).unwrap_or_default();
        let moved = match lower.as_str() {
            "wo" | "noch" | "nur" | "so" | "wann" | "nun" => prefer(ranked, "adv"),
            "weg" if first || tokens[i].text == lower => prefer(ranked, "adv"),
            // "Sie geht allein": the conjunction ("but") is bookish and stands at the head.
            "allein" => !first && prefer(ranked, "adv"),
            // "Ich habe Musik gehört": with a person in the dative it is *gehören*.
            "gehört" if auxiliaries(tokens, i).haben => {
                let whose = prev.iter().any(|j| matches!(tokens[*j].text.to_lowercase().as_str(), "mir" | "dir" | "ihm" | "ihnen" | "wem"));
                !whose && promote(&mut ranked[i], |e| e.first_pos() == "verb" && e.headword == "hören")
            }
            // "Du solltest dankbar sein für das": nothing of his follows.
            "sein" if tokens[i].text == lower && next.is_none_or(|j| j != i + 2 || matches!(pos_at(ranked, j), "prep" | "conj" | "pron" | "article")) => prefer(ranked, "verb"),
            // Alone it answers thanks: "Gerne!"
            "gerne" => (!first || next.is_some()) && prefer(ranked, "adv"),
            // The wool is all but never meant: "Wir wollen Rache."
            "gewesen" | "geworden" | "wollen" => prefer(ranked, "verb"),
            // "Ich danke dir", "Dafür danke ich dir."
            "danke" if before(0) == "ich" || next_text == "ich" => prefer(ranked, "verb"),
            // "Ist das mein Stift?"
            "das" if pos_at(ranked, i) == "article" && next.is_some_and(|j| pos_at(ranked, j) == "det" && POSSESSIVES.contains(&next_text.as_str())) => prefer(ranked, "pron"),
            "passiert" => promote(&mut ranked[i], |e| e.headword == "passieren"),
            // "sich das gefallen lassen", "Es hat mir gefallen"; but "Er ist gefallen".
            "gefallen" if !auxiliaries(tokens, i).sein => promote(&mut ranked[i], |e| e.first_pos() == "verb" && e.headword == "gefallen"),
            // The verbs *einen* and *einigen* are rare: "ein bisschen", "einige von uns".
            "ein" if pos_at(ranked, i) == "verb" => prefer(ranked, "article"),
            "einige" | "einiger" | "einiges" | "einigem" => prefer(ranked, "pron"),
            "einen" if pos_at(ranked, i) != "article" => {
                // "einen tollen Sinn"; but "Ich suche einen neuen."
                let mut noun = next.filter(|j| *j == i + 2);
                if let Some(j) = noun.filter(|j| !is_capitalized(&tokens[*j].text)) {
                    noun = next_in_clause(tokens, j).filter(|k| *k == j + 2);
                }
                noun.is_some_and(|j| is_capitalized(&tokens[j].text)) && prefer(ranked, "article")
            }
            // "Könnt ihr meine Katzen füttern?": no noun of hers follows.
            "ihr" if pos_at(ranked, i) == "det" => next.is_none_or(|j| matches!(pos_at(ranked, j), "det" | "article" | "pron" | "prep")) && prefer(ranked, "pron"),
            "wie" => {
                // Comparing ("so groß wie ich") or asking ("wie spät", "wie das geht").
                if first && !tokens[..i].iter().any(|t| t.is_word && t.text.eq_ignore_ascii_case("so")) { prefer(ranked, "adv") } else { prefer(ranked, "conj") }
            }
            "da" | "damit" => {
                if first && next.is_some_and(|j| pos_at(ranked, j) != "verb") && verb_last(tokens, ranked, i) && !(next_text == "drüben" || next_text == "oben" || next_text == "unten") {
                    prefer(ranked, "conj")
                } else {
                    prefer(ranked, "adv")
                }
            }
            "denn" => {
                if first && next.is_some_and(|j| pos_at(ranked, j) != "verb") {
                    prefer(ranked, "conj")
                } else if matches!(before(0).as_str(), "mehr" | "besser" | "eher") {
                    false
                } else {
                    prefer(ranked, "adv")
                }
            }
            "seit" | "bis" => {
                if first && next.is_some_and(|j| matches!(pos_at(ranked, j), "pron" | "article" | "det")) && verb_last(tokens, ranked, i) { prefer(ranked, "conj") } else { prefer(ranked, "prep") }
            }
            "mehr" => {
                let negated = prev.iter().any(|j| {
                    let w = tokens[*j].text.to_lowercase();
                    NEGATIONS.contains(&w.as_str()) || w.starts_with("kein")
                });
                if negated {
                    prefer(ranked, "adv")
                } else if next.is_some_and(|j| is_capitalized(&tokens[j].text)) {
                    prefer(ranked, "det")
                } else if pos_at(ranked, i) == "verb" {
                    prefer(ranked, "adv")
                } else {
                    false
                }
            }
            // "Lass mich": the adjective is all but dead.
            "lass" | "lasst" => prefer(ranked, "verb"),
            // "Alle warten auf dich", in a sentence too.
            "weiß" => {
                let aux = auxiliaries(tokens, i);
                let noun_next = next.is_some_and(|j| is_capitalized(&tokens[j].text));
                if !aux.sein && !aux.werden && !noun_next || first || matches!(before(0).as_str(), "ich" | "er" | "sie" | "wer" | "niemand" | "keiner" | "jeder" | "man" | "es" | "das") && !noun_next {
                    prefer(ranked, "verb")
                } else {
                    false
                }
            }
            "stimmt" => (!first || next.is_some()) && prefer(ranked, "verb"),
            "einfach" | "echt" => next.is_some() && !is_capitalized(&next_text) && !auxiliaries(tokens, i).sein && prefer(ranked, "adv"),
            "kalt" | "warm" | "heiß" | "müde" | "krank" | "alt" | "dunkel" | "hell" => prefer(ranked, "adj"),
            // "einen festen Freund": *festen* (to feast) is a verb too.
            _ if tokens[i].text == lower
                && pos_at(ranked, i) == "verb"
                && has(ranked, i, "adj")
                && next.is_some_and(|j| j == i + 2 && is_capitalized(&tokens[j].text))
                && prev.first().is_some_and(|j| *j + 2 == i && determiner(&before(0)).is_some()) =>
            {
                prefer(ranked, "adj")
            }
            // "Kannst du dich auf sie verlassen?"
            _ if tokens[i].text == lower
                && matches!(pos_at(ranked, i), "adj" | "adv")
                && lower.ends_with("en")
                && next.is_none()
                && ranked[i].iter().any(|e| e.first_pos() == "verb" && e.headword == lower)
                && prev.iter().any(|j| MODALS.contains(&tokens[*j].text.to_lowercase().as_str())) =>
            {
                prefer(ranked, "verb")
            }
            // "Das Paar lebte glücklich": *paaren* and *ein paar* are written small.
            _ if !starts[i]
                && is_capitalized(&tokens[i].text)
                && matches!(pos_at(ranked, i), "verb" | "det")
                && prev.first().is_some_and(|j| determiner(&tokens[*j].text.to_lowercase()).is_some() || pos_at(ranked, *j) == "adj") =>
            {
                let text = tokens[i].text.clone();
                promote(&mut ranked[i], |e| e.first_pos() == "noun" && e.headword == text)
            }
            _ if tokens[i].text == lower && has(ranked, i, "verb") && matches!(pos_at(ranked, i), "adj" | "adv" | "intj") => {
                let participle = ranked[i].iter().position(|e| is_participle(e, &lower));
                let aux = auxiliaries(tokens, i);
                let only_adjective = ADJECTIVES.contains(&lower.as_str());
                match participle {
                    Some(at) => {
                        let with_sein = has_fact(&ranked[i][at], "auxiliary", "sein");
                        if aux.haben || (aux.werden && !only_adjective) || (aux.sein && with_sein && !only_adjective) {
                            promote(&mut ranked[i], |e| is_participle(e, &lower))
                        } else {
                            // "Er behauptet, nichts zu wissen": the clause has no other verb.
                            let finite = ranked[i].iter().any(|e| e.first_pos() == "verb" && (fact(e, "present3") == Some(&lower) || lower.ends_with('t')));
                            let other = prev.iter().copied().chain(next).any(|j| pos_at(ranked, j) == "verb");
                            finite && !first && !aux.sein && !aux.werden && !other && prev.iter().any(|j| matches!(pos_at(ranked, *j), "pron" | "noun" | "name")) && prefer(ranked, "verb")
                        }
                    }
                    None => false,
                }
            }
            // "Griechisch ist schwer": the language, not the adjective.
            _ if first && is_capitalized(&tokens[i].text) && pos_at(ranked, i) == "adj" && next.is_some_and(|j| pos_at(ranked, j) == "verb") => {
                let text = tokens[i].text.clone();
                promote(&mut ranked[i], |e| e.first_pos() == "name" && e.headword == text)
            }
            _ if is_capitalized(&tokens[i].text) && pos_at(ranked, i) == "name" && has(ranked, i, "noun") => {
                // "meinen Namen", "das Essen": after an article it is the noun.
                let adjoining = prev.first().is_some_and(|j| determiner(&tokens[*j].text.to_lowercase()).is_some() || pos_at(ranked, *j) == "adj");
                adjoining && prefer(ranked, "noun")
            }
            _ => false,
        };
        if moved {
            changed.push(i);
        }
    }
    changed
}

// ------------------------------------------------------- verb-noun phrases

/// A preposition and its article in one word.
const CONTRACTED: &[&str] = &["im", "am", "zum", "zur", "vom", "beim", "ins", "ans", "aufs", "ums"];

/// "Schön hier, nicht wahr?" is a phrase; in "Das darf nicht wahr sein" the
/// words only stand side by side: something other than a sign follows.
pub(super) fn unmark_question_tag(tokens: &mut [Token]) {
    for i in 0..tokens.len() {
        let Some(e) = tokens[i].expression.as_ref().filter(|e| e.lemma == "nicht wahr") else { continue };
        let end = e.end;
        let next = tokens.iter().find(|t| t.start >= end && !t.text.trim().is_empty());
        if next.is_some_and(|t| t.is_word) {
            tokens[i].expression = None;
        }
    }
}

/// Marks a noun and its verb when they are in the clause together as one of
/// the phrases listed ("Er hat eine Entscheidung getroffen").
pub(super) fn mark_phrases(tokens: &mut [Token]) {
    for i in 0..tokens.len() {
        if !tokens[i].is_word || tokens[i].partner.is_some() || tokens[i].pos.as_deref() != Some("noun") {
            continue;
        }
        let Some(noun) = tokens[i].lemma.clone() else { continue };
        let mut list = de_words::verb_nouns().iter().filter(|p| p.noun == noun).peekable();
        if list.peek().is_none() {
            continue;
        }
        let before = before_in_clause(tokens, i);
        let mut around = before.clone();
        let mut j = i;
        while let Some(next) = next_in_clause(tokens, j) {
            around.push(next);
            j = next;
        }
        // The preposition stands right before the noun, or before its article.
        let prep = |p: &str| {
            before.iter().take(2).enumerate().any(|(n, j)| {
                let w = tokens[*j].text.to_lowercase();
                w == p && (n == 0 || determiner(&tokens[before[0]].text.to_lowercase()).is_some())
            })
        };
        // Before the article and the adjectives: "auf der letzten Entscheidung".
        let any_prep = before.iter().take(4).find(|j| {
            let w = tokens[**j].text.to_lowercase();
            tokens[**j].pos.as_deref() != Some("adj") && (determiner(&w).is_none() || CONTRACTED.contains(&w.as_str()))
        }).is_some_and(|j| {
            let w = tokens[*j].text.to_lowercase();
            governed_cases(&w).is_some() || CONTRACTED.contains(&w.as_str())
        });
        let hit = list.find_map(|p| {
            if if p.prep.is_empty() { any_prep } else { !prep(p.prep) } {
                return None;
            }
            // The plural says so in the list: "Fortschritte machen", "die Nerven verlieren".
            let verb = around.iter().copied().find(|j| tokens[*j].part_of.is_none() && tokens[*j].pos.as_deref() == Some("verb") && tokens[*j].lemma.as_deref() == Some(p.verb))?;
            Some((p, verb))
        });
        let Some((p, verb)) = hit else { continue };
        let partner = |token: usize| Partner {
            token: token as u32,
            phrase: p.phrase.into(),
            plain: p.plain.into(),
            gloss: p.english.into(),
        };
        tokens[i].partner = Some(partner(verb));
        tokens[verb].partner = Some(partner(i));
    }
}

#[cfg(test)]
mod tests {
    use super::super::de::analyze;
    use super::*;
    use crate::dict::{Info, MemoryDictionary};
    use crate::test_support::entry;

    fn word(id: u32, headword: &str, pos: &str, gloss: &str, freq: Option<u32>, keys: &[&str], info: &[(&str, &str)]) -> Entry {
        Entry {
            keys: std::iter::once(headword).chain(keys.iter().copied()).map(str::to_owned).collect(),
            freq,
            info: (!info.is_empty()).then(|| Info(info.iter().map(|(k, v)| ((*k).into(), InfoValue::One((*v).into()))).collect())),
            ..entry(id, headword, pos, gloss)
        }
    }

    fn dict() -> MemoryDictionary {
        let noun = |id, w, gloss, freq, g, plural, keys: &[&str]| word(id, w, "noun", gloss, Some(freq), keys, &[("gender", g), ("plural", plural)]);
        MemoryDictionary::new([
            noun(1, "Bank", "bank", 900, "f", "Banken", &["Banken"]),
            noun(90, "Bank", "bench", 2500, "f", "Bänke", &["Bänke", "Bänken"]),
            noun(2, "See", "lake", 1500, "m", "Seen", &["Sees", "Seen"]),
            noun(91, "See", "sea", 2000, "f", "Seen", &["Seen"]),
            noun(3, "Tor", "gate, goal", 1200, "n", "Tore", &["Tore", "Tores"]),
            word(92, "Tor", "noun", "fool", None, &["Toren"], &[("gender", "m"), ("plural", "Toren")]),
            word(4, "umfahren", "verb", "to drive around", Some(20_000), &["umfährt", "umfuhr"], &[("past", "umfuhr"), ("participle", "umfahren"), ("present3", "umfährt")]),
            word(93, "umfahren", "verb", "to run over", Some(20_000), &["umgefahren", "umzufahren"], &[("past", "fuhr um"), ("participle", "umgefahren"), ("prefix", "um")]),
            word(5, "fahren", "verb", "to drive", Some(200), &["fährt", "fuhr", "gefahren"], &[("past", "fuhr"), ("participle", "gefahren")]),
            word(6, "der", "article", "the", Some(1), &["die", "das", "den", "dem"], &[]),
            word(7, "ein", "article", "a", Some(5), &["eine", "einen", "einem"], &[]),
            word(8, "an", "prep", "at", Some(20), &["am"], &[]),
            word(9, "auf", "prep", "on", Some(21), &[], &[]),
            word(10, "haben", "verb", "to have", Some(10), &["hat", "habe", "hatte"], &[("past", "hatte")]),
            word(11, "sein", "verb", "to be", Some(4), &["ist", "sind", "war"], &[("past", "war")]),
            word(12, "er", "pron", "he", Some(15), &["ihn"], &[]),
            word(13, "wir", "pron", "we", Some(16), &["uns"], &[]),
            word(14, "ich", "pron", "I", Some(3), &[], &[]),
            word(15, "sitzen", "verb", "to sit", Some(800), &["sitzt", "saß"], &[("past", "saß"), ("present3", "sitzt")]),
            word(16, "groß", "adj", "big", Some(150), &["großer", "große"], &[]),
            word(17, "brechen", "verb", "to break", Some(2000), &["gebrochen"], &[("participle", "gebrochen"), ("auxiliary", "haben")]),
            word(18, "gebrochen", "adj", "broken", Some(4000), &[], &[]),
            word(19, "verrückt", "adj", "crazy", Some(900), &[], &[]),
            word(20, "verrücken", "verb", "to shift", Some(30_000), &["verrückt"], &[("participle", "verrückt"), ("present3", "verrückt"), ("auxiliary", "sein")]),
            noun(21, "Entscheidung", "decision", 1000, "f", "Entscheidungen", &["Entscheidungen"]),
            word(22, "treffen", "verb", "to meet", Some(300), &["trifft", "getroffen", "traf"], &[("participle", "getroffen"), ("past", "traf"), ("auxiliary", "haben")]),
            word(23, "da", "conj", "since", Some(40), &[], &[]),
            word(24, "da", "adv", "there", Some(41), &[], &[]),
            word(25, "stau", "noun", "traffic jam", Some(6000), &["Stau"], &[("gender", "m")]),
            word(26, "dass", "conj", "that", Some(12), &[], &[]),
            word(27, "Masse", "noun", "mass", Some(3000), &["Massen"], &[("gender", "f"), ("plural", "Massen")]),
            word(28, "Maß", "noun", "measure", Some(3500), &["Maße"], &[("gender", "n"), ("plural", "Maße")]),
            word(29, "Straße", "noun", "street", Some(500), &["Straßen"], &[("gender", "f"), ("plural", "Straßen")]),
        ])
    }

    fn token(line: &str, text: &str) -> Token {
        let tokens = analyze(&[line], &dict()).remove(0);
        tokens.into_iter().find(|t| t.text == text).unwrap_or_else(|| panic!("{text} in {line}"))
    }

    fn read(line: &str, text: &str) -> (String, String) {
        let t = token(line, text);
        (t.item_key.unwrap_or_default(), t.homograph.map(String::from).unwrap_or_default())
    }

    #[test]
    fn tells_nouns_written_alike_by_article_case_and_number() {
        let is = |line: &str, text: &str, key: &str| assert_eq!(read(line, text), (key.into(), "clear".into()), "{line}");
        is("Am See ist er.", "See", "See|noun");
        is("Wir sind an der See.", "See", "See|noun|f");
        is("Er ist auf dem See.", "See", "See|noun");
        is("Ein großer See ist das.", "See", "See|noun");
        is("Die See ist groß.", "See", "See|noun|f");
        // Only one of the two has the plural.
        is("Die Banken sind groß.", "Banken", "Bank|noun");
        is("Er sitzt auf den Bänken.", "Bänken", "Bank|noun|f:Bänke");
        // The verb tells where the article cannot.
        is("Er sitzt auf der Bank.", "Bank", "Bank|noun|f:Bänke");
        // The fool is hardly ever meant.
        is("Das Tor ist groß.", "Tor", "Tor|noun");
    }

    #[test]
    fn says_when_the_line_does_not_tell() {
        assert_eq!(read("Die Bank ist groß.", "Bank"), ("Bank|noun".into(), "unsure".into()));
        let t = token("Die Bank ist groß.", "Bank");
        assert_eq!(t.entry_ids, Some(vec![1, 90]), "both are offered");
        assert_eq!(token("Er ist groß.", "groß").homograph, None);
    }

    #[test]
    fn tells_the_separable_verb_from_the_other() {
        assert_eq!(read("Wir haben den Stau umfahren.", "umfahren").0, "umfahren|verb");
        assert_eq!(read("Er umfährt den Stau.", "umfährt").0, "umfahren|verb");
        assert_eq!(read("Er hat ihn umgefahren.", "umgefahren").0, "umfahren|verb|fuhr um");
        assert_eq!(read("Er fährt ihn um.", "fährt").0, "umfahren|verb|fuhr um");
    }

    #[test]
    fn a_word_has_one_item_however_it_is_reached() {
        let d = dict();
        let found = Found::new(&d);
        let all = found.get("See");
        let keys: Vec<String> = all.iter().map(|e| entry_key(e, &found)).collect();
        assert_eq!(keys, ["See|noun", "See|noun|f"]);
        // A gender shared by both is told apart by the plural.
        assert_eq!(found.get("Bänke").iter().map(|e| entry_key(e, &found)).collect::<Vec<_>>(), ["Bank|noun|f:Bänke"]);
    }

    #[test]
    fn reads_participles_and_small_words_by_the_clause() {
        assert_eq!(token("Er hat ihn gebrochen.", "gebrochen").lemma.as_deref(), Some("brechen"));
        assert_eq!(token("Er ist verrückt.", "verrückt").lemma.as_deref(), Some("verrückt"));
        assert_eq!(token("Er ist da.", "da").pos.as_deref(), Some("adv"));
        assert_eq!(token("Da er groß ist, sitzt er.", "Da").pos.as_deref(), Some("conj"));
    }

    #[test]
    fn marks_a_noun_and_its_verb_as_one_phrase() {
        let tokens = analyze(&["Er hat eine große Entscheidung getroffen."], &dict()).remove(0);
        let mut tokens = tokens;
        mark_phrases(&mut tokens);
        let at = |w: &str| tokens.iter().position(|t| t.text == w).unwrap();
        let (noun, verb) = (at("Entscheidung"), at("getroffen"));
        let p = tokens[noun].partner.as_ref().unwrap();
        assert_eq!((p.token as usize, &*p.phrase, &*p.plain), (verb, "eine Entscheidung treffen", "entscheiden"));
        assert_eq!(tokens[verb].partner.as_ref().unwrap().token as usize, noun);
        // Meeting somebody because of a decision is no such phrase.
        let mut other = analyze(&["Er trifft ihn auf der Entscheidung."], &dict()).remove(0);
        mark_phrases(&mut other);
        assert!(other.iter().all(|t| t.partner.is_none()));
    }

    #[test]
    fn a_verb_used_as_a_noun_is_not_another_nouns_plural() {
        let d = MemoryDictionary::new([
            word(1, "der", "article", "the", Some(1), &["dem", "den"], &[]),
            word(2, "mit", "prep", "with", Some(9), &[], &[]),
            word(3, "Rauch", "noun", "smoke", Some(5000), &["Rauchen", "Rauche"], &[("gender", "m"), ("plural", "Rauche")]),
            word(4, "rauchen", "verb", "to smoke", Some(3300), &["raucht"], &[]),
        ]);
        let lemma = |line: &str| analyze(&[line], &d).remove(0).into_iter().find(|t| t.text == "Rauchen").unwrap().lemma.unwrap();
        assert_eq!(lemma("Schluss mit dem Rauchen."), "rauchen");
        assert_eq!(lemma("Schluss mit den Rauchen."), "Rauch");
    }

    #[test]
    fn the_question_tag_stands_at_the_end() {
        let d = MemoryDictionary::new([entry(1, "nicht", "adv", "not"), entry(2, "wahr", "adj", "true"), entry(3, "nicht wahr", "phrase", "right?"), entry(4, "sein", "verb", "to be")]);
        let tagged = |line: &str| {
            let found = Found::new(&d);
            let support = crate::lang::support::support_for("de", false);
            let mut tokens = analyze(&[line], &d).remove(0);
            crate::lang::expressions::mark(support, &mut tokens, &found);
            unmark_question_tag(&mut tokens);
            tokens.iter().any(|t| t.expression.is_some())
        };
        assert!(tagged("Schön hier, nicht wahr?"));
        assert!(!tagged("Das darf nicht wahr sein."));
    }

    #[test]
    fn old_swiss_and_short_spellings_are_the_ordinary_word() {
        let t = token("Ich habe ihn, daß er ist.", "daß");
        assert_eq!((t.item_key.as_deref(), t.written.as_ref().map(|w| (w.kind.to_string(), w.word.to_string()))), (Some("dass|conj"), Some(("old".into(), "dass".into()))));
        let t = token("Die Strasse ist groß.", "Strasse");
        assert_eq!((t.item_key.as_deref(), t.written.map(|w| w.kind.to_string()).as_deref()), (Some("Straße|noun"), Some("swiss")));
        // Swiss "Masse" may be either word: the one the dictionary has under it stays.
        let t = token("Die Masse ist groß.", "Masse");
        assert_eq!((t.item_key.as_deref(), t.written.is_none()), (Some("Masse|noun"), true));
        let t = token("Er ist aufm See.", "aufm");
        assert_eq!((t.lemma.as_deref(), t.written.map(|w| w.word.to_string()).as_deref()), (Some("auf"), Some("auf dem")));
        // The short form's article still tells the word after it.
        assert_eq!(read("Er ist aufm See.", "See"), ("See|noun".into(), "clear".into()));
    }
}
