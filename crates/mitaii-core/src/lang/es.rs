//! W62 (LANG-68): Spanish. Pronouns written onto a verb (dámelo, levantándose,
//! sentaos) come off with what each is; reflexive verbs the dictionary has as
//! words of their own (irse, quedarse) are marked over pronoun and verb; the
//! subject decides between forms written alike (yo era, él era).

use super::context::{Candidate, Gap};
use super::deep::{Place, entry_as, part, plain, set_expression};
use super::{Token, TokenPart, normalize};
use crate::dict::Found;

const CODE: &str = "es";

/// Pronouns that attach to infinitives, gerunds and commands.
const CLITICS: &[&str] = &["me", "te", "se", "nos", "os", "lo", "la", "los", "las", "le", "les"];

/// A written accent the longer word needed: "diciéndole" → "diciendo".
fn without_accent(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' => 'u',
            c => c,
        })
        .collect()
}

/// The forms pronouns attach to.
fn takes_clitics(code: &str) -> bool {
    code == "inf" || code == "ger" || code == "imp" || code.starts_with("imp.")
}

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out = plain(CODE, text, place, found);
    let key = normalize::key(CODE, text);
    if matches!(key.as_str(), "una" | "unos" | "unas") {
        // The dictionary lists the article under un only.
        if let Some(e) = entry_as(found, "un", &["article"])
            && !out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id))
        {
            out.insert(0, Candidate::of(e));
        }
    }
    let split = with_clitics(text, found);
    if split.is_empty() {
        went(&key, place, &mut out);
        return out;
    }
    // The index lists "dámelo" under dar without saying what it is: the
    // split says it, so the bare reading of the same verb goes. The tables also list
    // "dame" and "ayúdame" as plain commands.
    out.retain(|c| {
        !(c.form.iter().all(|f| takes_clitics(f))
            && c.entry.as_ref().is_some_and(|e| e.first_pos() == "verb" && split.iter().any(|s| s.entry.as_ref().is_some_and(|x| x.id == e.id))))
    });
    let known_form = out.iter().any(|c| !c.form.is_empty() && c.entry.as_ref().is_some_and(|e| e.first_pos() == "verb"));
    for mut c in split {
        // "cómetelas" is "come" + "te" + "las" before it is "comete" + "las".
        c.cost -= 0.4 * c.parts.as_ref().map_or(0, Vec::len) as f32;
        if known_form {
            c.cost += 1.5; // "viste" is of ver and vestir before it is "vis" + "te"
        }
        out.push(c);
    }
    went(&key, place, &mut out);
    out
}

/// *Ser* and *ir* share their past: "fui a casa", "se fue", "¿adónde fuiste?"
/// are of ir, "fue difícil" of ser.
fn went(key: &str, place: Place, out: &mut [Candidate]) {
    if key == "vete" {
        // "Go away", hardly ever "see yourself" or "veto it".
        for c in out.iter_mut().filter(|c| c.entry.as_ref().is_some_and(|e| !matches!(e.headword.as_str(), "ir" | "irse"))) {
            c.cost += 3.0;
        }
    }
    let past = ["fui", "fue", "fuer", "fués", "fuése"].iter().any(|p| key.starts_with(p));
    let goes = matches!(place.after, "a" | "al" | "hacia" | "hasta" | "para") || matches!(place.before, "me" | "te" | "se" | "nos" | "os" | "donde" | "dónde" | "adónde" | "adonde");
    if past && goes {
        for c in out.iter_mut().filter(|c| c.entry.as_ref().is_some_and(|e| e.headword == "ser")) {
            c.cost += 3.0;
        }
    }
}

/// Every way to take pronouns off the end that leaves a verb form they can
/// attach to.
fn with_clitics(text: &str, found: &Found) -> Vec<Candidate> {
    let key = normalize::key(CODE, text);
    let mut out: Vec<Candidate> = Vec::new();
    let mut open: Vec<(String, Vec<&str>)> = vec![(key.clone(), Vec::new())];
    while let Some((stem, taken)) = open.pop() {
        if !taken.is_empty() {
            for (base, ending) in bases(&stem, taken[0]) {
                for e in found.get(&base).iter().filter(|e| e.first_pos() == "verb") {
                    let Some(grammar) = found.grammar() else {
                        // An older pack: the index knows the form, not what it is.
                        let shown: String = text.chars().take(stem.chars().count()).collect();
                        let mut parts: Vec<TokenPart> = vec![part(&shown, None, None, Some(e))];
                        parts.extend(taken.iter().map(|c| part(c, Some("attached"), Some(&format!("pron.{c}")), entry_as(found, c, &["pron"]).as_ref())));
                        if !out.iter().any(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                            out.push(Candidate { parts: Some(parts), cost: 1.0, ..Candidate::of(e.clone()) });
                        }
                        continue;
                    };
                    let codes: Vec<String> = grammar
                        .readings(CODE, e.id, &e.headword, &base)
                        .into_iter()
                        .flat_map(|r| r.codes)
                        .filter(|c| takes_clitics(c) && ending.is_none_or(|w| c.starts_with(w)))
                        .collect();
                    let Some(first) = codes.first() else { continue };
                    // The tables also list "dame": in "dámelo" the way that takes off both pronouns says more.
                    let pieces = |c: &Candidate| c.parts.as_ref().map_or(0, Vec::len);
                    if let Some(i) = out.iter().position(|c| c.entry.as_ref().is_some_and(|x| x.id == e.id)) {
                        if pieces(&out[i]) > taken.len() {
                            continue;
                        }
                        out.remove(i);
                    }
                    let shown: String = text.chars().take(stem.chars().count()).collect();
                    let mut parts: Vec<TokenPart> = vec![part(&shown, None, Some(first), Some(e))];
                    parts.extend(taken.iter().map(|c| part(c, Some("attached"), Some(&format!("pron.{c}")), entry_as(found, c, &["pron"]).as_ref())));
                    out.push(Candidate { form: codes.clone(), parts: Some(parts), ..Candidate::of(e.clone()) });
                }
            }
        }
        if taken.len() < 2 {
            for c in CLITICS {
                if let Some(rest) = stem.strip_suffix(c)
                    && rest.chars().count() >= 2
                {
                    let mut taken = taken.clone();
                    taken.insert(0, c);
                    open.push((rest.to_owned(), taken));
                }
            }
        }
    }
    out
}

/// The verb forms `stem` may be: as it is, without the accent the pronouns
/// brought, with the -s of "vámonos" or the -d of "sentaos" back.
fn bases(stem: &str, next: &str) -> Vec<(String, Option<&'static str>)> {
    let bare = without_accent(stem);
    let mut out = vec![(stem.to_owned(), None)];
    if bare != stem {
        out.push((bare.clone(), None));
        // "estate", "dé" + "me": the accent may also move onto another letter.
    }
    if matches!(next, "nos" | "se") && bare.ends_with("mo") {
        out.push((format!("{bare}s"), Some("imp.1p")));
    }
    if next == "os" {
        out.push((format!("{bare}d"), Some("imp.2p")));
    }
    out
}

/// Puts first the reading the subject before the verb asks for: "yo era" is
/// the first person, "él era" the third.
pub(crate) fn settle(words: &mut [(String, Vec<Candidate>, Gap)]) {
    for i in 0..words.len() {
        let is_verb = words[i].1.first().is_some_and(|c| c.tag() == "verb" && c.form.len() > 1);
        if !is_verb {
            continue;
        }
        let mut want = None;
        for back in 1..=3usize.min(i) {
            if words[i + 1 - back].2 == Gap::Sentence {
                break;
            }
            want = match words[i - back].0.as_str() {
                "yo" | "je" | "j'" => Some("1s"),
                "tú" | "tu" | "vos" => Some("2s"),
                "él" | "ella" | "usted" | "il" | "elle" | "on" | "ça" | "c'" | "ce" => Some("3s"),
                "nosotros" | "nosotras" => Some("1p"),
                "ils" | "elles" | "ellos" | "ellas" | "ustedes" => Some("3p"),
                _ => None,
            };
            if want.is_some() {
                break;
            }
        }
        let form = &mut words[i].1[0].form;
        if let Some(want) = want {
            form.sort_by_key(|c| !c.split('.').any(|a| a == want));
        } else if i == 0 || words[i].2 == Gap::Sentence {
            // A verb that opens the sentence and can be a command often is one only
            // when nothing else fits; the statement stays first.
            form.sort_by_key(|c| c.starts_with("imp"));
        }
    }
}

/// Which persons a reflexive pronoun goes with.
fn agrees(pronoun: &str, form: &[String]) -> bool {
    let persons: &[&str] = match pronoun {
        "me" | "m'" => &["1s"],
        "te" | "t'" => &["2s"],
        "se" | "s'" => &["3s", "3p", "ud", "uds"],
        "nos" | "nous" => &["1p"],
        "os" | "vous" => &["2p"],
        _ => return false,
    };
    form.iter().any(|c| c.split('.').any(|a| persons.contains(&a) || a == "inf" || a == "ger"))
}

/// "me voy" is *irse*, "il s'en va" is *s'en aller*: the reflexive verb as an
/// expression over the pronoun and the verb, when the dictionary has it.
pub(crate) fn mark_reflexive(code: &str, tokens: &mut [Token], found: &Found) {
    let words: Vec<usize> = (0..tokens.len()).filter(|i| tokens[*i].is_word).collect();
    for (n, &i) in words.iter().enumerate() {
        if tokens[i].pos.as_deref() != Some("verb") {
            continue;
        }
        let Some(lemma) = tokens[i].lemma.clone().filter(|l| l != "être" && l != "avoir") else { continue };
        let form = tokens[i].form.clone().unwrap_or_default();
        if code == "es" {
            let attached = tokens[i].parts.as_ref().is_some_and(|p| p.iter().skip(1).any(|p| matches!(p.text.as_str(), "se" | "me" | "te" | "nos" | "os")));
            let pronoun = n.checked_sub(1).map(|m| words[m]).filter(|p| agrees(&normalize::key(code, &tokens[*p].text), &form));
            // Only attached "se" is certain to be reflexive on an infinitive or gerund: "verme" is "see me".
            let own = attached && tokens[i].parts.as_ref().is_some_and(|p| p.len() == 2 && p[1].text == "se");
            if pronoun.is_none() && !own {
                continue;
            }
            let Some(e) = found.get(&format!("{lemma}se")).iter().find(|e| e.first_pos() == "verb" && e.headword == format!("{lemma}se")).cloned() else { continue };
            let members: Vec<usize> = pronoun.filter(|_| !own).into_iter().chain([i]).collect();
            set_expression(tokens, &members, &e);
        } else {
            // se lever, s'appeler, s'en aller; "je me suis levé" keeps the pronoun before the auxiliary.
            let mut m = n;
            let mut en = None;
            let mut members = vec![i];
            let mut form = form;
            while m > 0 {
                m -= 1;
                let key = normalize::key(code, &tokens[words[m]].text);
                if key == "en" && en.is_none() {
                    en = Some(words[m]);
                    members.push(words[m]);
                } else if tokens[words[m]].lemma.as_deref() == Some("être") && form.iter().any(|f| f.starts_with("ptcp.pst")) {
                    form = tokens[words[m]].form.clone().unwrap_or_default();
                    members.push(words[m]);
                } else if agrees(&key, &form) {
                    members.push(words[m]);
                    let vowel = lemma.chars().next().is_some_and(|c| "aeiouyéèêâîôûh".contains(c));
                    let names = match (en.is_some(), vowel) {
                        (true, _) => vec![format!("s'en {lemma}"), format!("s'{lemma}"), format!("se {lemma}")],
                        (_, true) => vec![format!("s'{lemma}"), format!("se {lemma}")],
                        _ => vec![format!("se {lemma}")],
                    };
                    if let Some(e) = names.iter().find_map(|k| found.get(k).iter().find(|e| e.first_pos() == "verb" && e.headword.starts_with('s')).cloned()) {
                        set_expression(tokens, &members, &e);
                    }
                    break;
                } else {
                    break;
                }
            }
        }
    }
}

