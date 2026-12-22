//! W62 (LANG-68): the inflection tables of a Wiktionary entry as codes, and
//! the tables many words share (`mitaii_core::grammar`).
//!
//! A table form's tags become one short code: "first-person indicative
//! preterite singular" is `pret.1s`, "genitive plural" is `gen.pl`. The
//! engine passes the codes on and the extension says them in the learner's
//! language, so nothing here is in English on screen. Atoms, in this order:
//!
//! - voice `pass`; kind `inf ger ptcp conv imp`; tense `prs pret impf pst ps
//!   fut cond`; mood `sbj jus`; `act` and `pass` of participles;
//! - person, number and gender as one atom: `1s 3p 2sm 3df`;
//! - case `nom gen dat acc ins prp loc par voc`, number `sg pl du`, gender
//!   `m f n`, animacy `an in`, state `con` (Arabic, before a genitive);
//! - `pau` (Arabic, said without the case ending); `short cmp sup`; `vos ud` (Spanish vos and usted), `rare`.

use mitaii_core::grammar::{Paradigm, Rule, SLOT, SLOTS, STEM, STRESS};
use mitaii_core::lang::normalize;

const ACUTE: char = '\u{0301}';

/// The languages whose tables become grammar.
pub fn has_tables(code: &str) -> bool {
    matches!(code, "es" | "fr" | "ru" | "ar")
        || matches!(code, "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv" | "he") // W75 (LANG-62)
}

/// W75: tags of the later languages' tables that say nothing more or that
/// belong to forms of several words.
const SKIP_LATER: &[&str] = &["romanization", "class", "table-tags", "inflection-template", "Biblical-Hebrew", "pausal", "abbreviation", "adjective", "derived", "noun", "verb", "positive-degree"];

/// W75 (LANG-62): the code of a table form in the languages of wave 13. The
/// atoms are those of [`code`], and:
///
/// - `def` `ind` (Swedish -en, -et: "the …"), `supn` (Swedish *har skrivit*);
/// - `dep` (Greek γράψω, said after να and θα), `pfi` (Greek γράψει after έχω);
/// - `imps` (Polish zrobiono: "one did"); `poss.1s` … (Hebrew דודי: "my …").
fn code_later(lang: &str, pos: &str, tags: &[String]) -> Option<String> {
    let has = |t: &str| tags.iter().any(|x| x == t);
    let kept: Vec<String> = tags.iter().filter(|t| *t != "error-unrecognized-form").cloned().collect();
    if tags.is_empty() || SKIP_LATER.iter().any(|s| has(s)) {
        return None;
    }
    if lang == "he" {
        if has("negative") || (has("definite") && !has("possessed-form")) {
            return None;
        }
        if has("possessed-form") {
            let person = if has("first-person") { "1" } else if has("second-person") { "2" } else if has("third-person") { "3" } else { return None };
            // "singular" and "plural" are the owner's; "you" and "they" have two forms.
            let number = if has("plural") { "p" } else { "s" };
            let gender = match (person, has("masculine"), has("feminine")) {
                ("2", ..) if number == "s" => "",
                ("1", ..) | (_, true, true) => "",
                (_, true, _) => "m",
                (_, _, true) => "f",
                _ => "",
            };
            return Some(format!("poss.{person}{number}{gender}"));
        }
    }
    let verb = pos == "verb";
    let mut extra: Vec<&str> = Vec::new();
    let mut kept = kept;
    let mut drop = |t: &str| kept.retain(|x| x != t);
    match lang {
        "pl" => {
            if verb && has("impersonal") {
                return has("past").then(|| "imps.pst".into());
            }
            for t in ["virile", "nonvirile", "animate", "inanimate", "person", "animal-not-person"] {
                drop(t);
            }
            // The adverbial participles robiąc, zrobiwszy.
            if has("adverbial") {
                return Some("conv".into());
            }
        }
        "uk" => {
            if verb && has("adverbial") {
                return Some("conv".into());
            }
            for t in ["perfective", "imperfective", "person", "animal-not-person"] {
                drop(t);
            }
        }
        "el" => {
            if has("infinitive-aorist") {
                return Some(if has("passive") { "pass.pfi" } else { "pfi" }.into());
            }
            if has("dependent") {
                extra.push("dep");
            }
            for t in ["active", "indicative", "perfective", "imperfective", "progressive", "continuative", "informal", "rare", "present"] {
                if t != "present" || has("dependent") {
                    drop(t);
                }
            }
            // One form serves both degrees: πιο and ο πιο.
            if has("comparative") {
                drop("superlative");
            }
        }
        "sv" => {
            if has("archaic") || has("dated") || has("obsolete") {
                return None;
            }
            if has("supine") {
                return Some(if has("passive") { "pass.supn" } else { "supn" }.into());
            }
            if has("definite") && !has("indefinite") && !verb {
                extra.push("def");
            }
            // Subject and object look alike; only the owner's -s is a form.
            for t in ["nominative", "active", "indicative", "common-gender", "definite", "indefinite", "masculine"] {
                drop(t);
            }
        }
        "nl" => {
            for t in ["archaic", "obsolete", "dated"] {
                if has(t) {
                    return None;
                }
            }
            for t in ["main-clause", "subordinate-clause", "majestic", "informal", "formal"] {
                drop(t);
            }
            if verb && has("plural") {
                for t in ["first-person", "second-person", "third-person"] {
                    drop(t);
                }
            }
        }
        _ => {}
    }
    let base = code(if lang == "he" { "he" } else { "" }, pos, &kept);
    let mut out: Vec<String> = Vec::new();
    // Standard order: "dep" and "def" stand where tense and state do.
    match base {
        Some(b) => {
            out.push(b);
            out.extend(extra.iter().map(|e| (*e).to_owned()));
        }
        None if !extra.is_empty() => out.extend(extra.iter().map(|e| (*e).to_owned())),
        None => return None,
    }
    Some(out.join("."))
}

/// W75: [`code`] for every language with tables.
pub fn code_in(lang: &str, pos: &str, tags: &[String]) -> Option<String> {
    if crate::wiktionary::wave13(lang) { code_later(lang, pos, tags) } else { code(lang, pos, tags) }
}

/// Tags of table cells that say nothing of the form a reader meets.
const SKIP: &[&str] = &[
    "table-tags", "inflection-template", "class", "romanization", "multiword-construction",
    "combined-form", "negative", "dated", "obsolete", "archaic", "alternative", "adverb",
    "noun-from-verb", "abstract-noun", "diminutive", "augmentative", "emphatic", "pejorative",
    "relational", "error-unknown-tag", "error-unrecognized-form", "misspelling", "nonstandard",
    "clipping", "collective", "auxiliary",
];

/// The code of a table form from its tags; `None` for forms that are no
/// inflection. `pos` is the pack's part of speech.
pub fn code(lang: &str, pos: &str, tags: &[String]) -> Option<String> {
    let has = |t: &str| tags.iter().any(|x| x == t);
    if tags.is_empty() || SKIP.iter().any(|s| has(s)) {
        return None;
    }
    let mut out: Vec<&str> = Vec::new();
    let verb = pos == "verb";
    let participle = has("participle") && !(lang == "ru" && has("adverbial"));
    if has("canonical") || (lang == "ar" && has("definite")) {
        return None;
    }
    if has("passive") && !participle {
        out.push("pass");
    }
    if has("infinitive") {
        out.push("inf");
    } else if has("adverbial") && has("participle") {
        out.push("conv");
    } else if participle {
        out.push("ptcp");
    } else if has("gerund") {
        out.push("ger");
    } else if has("imperative") {
        out.push("imp");
    }
    if has("conditional") {
        out.push("cond");
    } else if has("preterite") {
        out.push("pret");
    } else if has("imperfect") {
        out.push("impf");
    } else if has("historic") {
        out.push("ps");
    } else if has("past") {
        out.push("pst");
    } else if has("future") {
        out.push("fut");
    } else if has("present") || (lang == "ar" && has("non-past") && has("indicative")) {
        out.push("prs");
    }
    if has("subjunctive") {
        out.push("sbj");
    } else if has("jussive") {
        out.push("jus");
    }
    if participle {
        if has("active") {
            out.push("act");
        } else if has("passive") {
            out.push("pass");
        }
    }
    let person = if has("second-person-semantically") {
        // Spanish usted: the third person's form, said to "you".
        out.push(if has("plural") { "uds" } else { "ud" });
        ""
    } else if has("first-person") {
        "1"
    } else if has("second-person") {
        "2"
    } else if has("third-person") {
        "3"
    } else {
        ""
    };
    let gender = match (has("masculine"), has("feminine"), has("neuter")) {
        (true, false, false) => "m",
        (false, true, false) => "f",
        (false, false, true) => "n",
        (true, false, true) => "mn",
        _ => "",
    };
    let agreement;
    if verb && !person.is_empty() && !participle {
        let number = if has("dual") { "d" } else if has("plural") { "p" } else { "s" };
        // Arabic marks gender on its persons; the first person has none.
        let g = if matches!(lang, "ar" | "he") && person != "1" { gender } else { "" };
        agreement = format!("{person}{number}{g}");
        out.push(&agreement);
        if has("vos-form") {
            out.push("vos");
        }
    } else {
        for (tag, atom) in [
            ("nominative", "nom"), ("genitive", "gen"), ("dative", "dat"), ("accusative", "acc"),
            ("instrumental", "ins"), ("prepositional", "prp"), ("locative", "loc"),
            ("partitive", "par"), ("vocative", "voc"),
        ] {
            if has(tag) {
                out.push(atom);
            }
        }
        // "ud" and "uds" say how many already.
        if has("second-person-semantically") {
        } else if has("plural") {
            out.push("pl");
        } else if has("dual") {
            out.push("du");
        } else if has("singular") {
            out.push("sg");
        }
        // The Russian past plural is listed once for each gender.
        if !gender.is_empty() && !(lang == "ru" && has("plural")) {
            out.push(gender);
        }
        if has("animate") {
            out.push("an");
        } else if has("inanimate") {
            out.push("in");
        }
    }
    if lang == "ar" {
        if has("construct") {
            out.push("con");
        }
        if has("informal") {
            // As said without the case ending, which is how most people say it.
            out.push("pau");
        }
    }
    if has("short-form") {
        out.push("short");
    }
    if has("before-vowel") {
        out.push("vowel");
    }
    if has("comparative") {
        out.push("cmp");
    }
    if has("superlative") {
        out.push("sup");
    }
    (!out.is_empty()).then(|| out.join("."))
}

/// Which of a form's readings a learner should see first: the everyday ones.
/// Smaller is first.
pub fn code_order(code: &str) -> u32 {
    let has = |a: &str| code.split('.').any(|x| x == a);
    let mut n = 0;
    if has("pass") && !has("ptcp") {
        n += 400;
    }
    if has("sbj") || has("jus") {
        n += 60;
    }
    if has("imp") {
        n += 40;
    }
    if has("vos") {
        n += 200;
    }
    if has("fut") && has("sbj") {
        n += 300;
    }
    if has("ps") {
        n += 30;
    }
    if has("du") || code.split('.').any(|x| x.len() >= 2 && x.as_bytes()[1] == b'd' && x.as_bytes()[0].is_ascii_digit()) {
        n += 150;
    }
    let person = |p: &str| code.split('.').any(|x| x.starts_with(p));
    if person("2") {
        n += 3;
    } else if person("1") {
        n += 2;
    }
    for (i, case) in ["nom", "acc", "gen", "dat", "prp", "ins", "loc", "par", "voc"].iter().enumerate() {
        if has(case) {
            n += i as u32;
        }
    }
    if has("pl") {
        n += 10;
    }
    if has("pau") {
        n += 500;
    }
    n
}

fn is_cyrillic_vowel(c: char) -> bool {
    "аеиоуыэюяёАЕИОУЫЭЮЯЁіїєІЇЄ".contains(c)
}

/// A form without its stress marks, and the letter each mark was on.
fn unstress(form: &str) -> (Vec<char>, Vec<usize>) {
    let mut letters = Vec::new();
    let mut marks = Vec::new();
    for c in form.chars() {
        if matches!(c, ACUTE | '\u{0300}') && !letters.is_empty() {
            if c == ACUTE {
                marks.push(letters.len() - 1);
            }
        } else {
            letters.push(c);
        }
    }
    (letters, marks)
}

/// Marks a form of one syllable or with ё needs none of.
pub fn tidy_stress(form: &str) -> String {
    let (letters, marks) = unstress(form);
    let vowels = letters.iter().filter(|c| is_cyrillic_vowel(**c)).count();
    if vowels <= 1 || marks.iter().any(|i| matches!(letters[*i], 'ё' | 'Ё')) {
        return letters.into_iter().collect();
    }
    form.replace('\u{0300}', "")
}

/// The table of one word: its forms, each with a code, as rules other words
/// can share. `forms` keep their marks.
pub fn paradigm(lang: &str, headword: &str, forms: &[(String, String)]) -> Option<Paradigm> {
    if forms.is_empty() {
        return None;
    }
    // One rule per form; its codes together, the everyday ones first.
    let mut by_form: Vec<(&str, Vec<&str>)> = Vec::new();
    for (form, code) in forms {
        match by_form.iter_mut().find(|(f, _)| f == form) {
            Some((_, codes)) => {
                if !codes.contains(&code.as_str()) {
                    codes.push(code);
                }
            }
            None => by_form.push((form, vec![code])),
        }
    }
    let base: Vec<char> = headword.chars().collect();
    let mut rules: Vec<Rule>;
    let mut strip = 0;
    if matches!(lang, "ar" | "he") {
        let letters: Vec<char> = base.iter().copied().filter(|c| !is_arabic_mark(*c)).collect();
        if letters.len() != base.len() || letters.len() > SLOTS as usize {
            return None;
        }
        rules = by_form.iter().map(|(form, codes)| Rule { form: slots(&letters, form), codes: codes_text(codes) }).collect();
    } else {
        let plain: Vec<(Vec<char>, Vec<usize>)> = by_form.iter().map(|(f, _)| unstress(f)).collect();
        let shared = |f: &[char]| f.iter().zip(&base).take_while(|(a, b)| a == b).count();
        // The longest beginning nearly all forms share; the few that do not
        // (fue of ir, лучше of хороший) are written out.
        let mut lengths: Vec<usize> = plain.iter().map(|(f, _)| shared(f)).collect();
        lengths.push(base.len());
        lengths.sort_unstable();
        let least = lengths[0];
        let most = lengths[lengths.len() / 5];
        let stem = if least * 2 >= base.len() || least == most { least } else { most };
        strip = (base.len() - stem) as u32;
        rules = plain
            .iter()
            .zip(&by_form)
            .map(|((letters, marks), (form, codes))| {
                let form = if stem == 0 || shared(letters) < stem {
                    form.to_string()
                } else {
                    let mut out = String::new();
                    let inside: Vec<usize> = marks.iter().copied().filter(|m| *m < stem).collect();
                    match inside[..] {
                        [] => out.push(STEM),
                        [at] if stem - at < 0x80 => out.push(char::from_u32(STRESS + (stem - at) as u32).expect("a private-use character")),
                        _ => return Rule { form: form.to_string(), codes: codes_text(codes) },
                    }
                    for (i, c) in letters.iter().enumerate().skip(stem) {
                        out.push(*c);
                        if marks.contains(&i) {
                            out.push(ACUTE);
                        }
                    }
                    out
                };
                Rule { form, codes: codes_text(codes) }
            })
            .collect();
    }
    rules.sort();
    rules.dedup();
    Some(Paradigm { strip, rules })
}

fn codes_text(codes: &[&str]) -> String {
    let mut codes = codes.to_vec();
    codes.sort_by_key(|c| code_order(c));
    codes.join("|")
}

pub fn is_arabic_mark(c: char) -> bool {
    matches!(c, '\u{064B}'..='\u{0652}' | '\u{0670}' | '\u{0640}' | '\u{0653}'..='\u{0655}') || is_hebrew_point(c)
}

/// W75 (LANG-09): Hebrew vowel points, dagesh and the dots of shin and sin.
pub fn is_hebrew_point(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05BD}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}')
}

/// W75 (LANG-09): the points of `pointed` on the letters of `full`. Text
/// without points writes more letters than text with them (אשמור for אֶשְׁמֹר);
/// Wiktionary lists both, one after the other. A vowel whose letter the
/// pointed spelling leaves out moves onto that letter: אֶשְׁמוֹר. `None` when the
/// two are not the same word.
pub fn point_full_spelling(pointed: &str, full: &str) -> Option<String> {
    let mut letters: Vec<(char, Vec<char>)> = Vec::new();
    for c in pointed.chars() {
        if is_hebrew_point(c) {
            letters.last_mut()?.1.push(c);
        } else {
            letters.push((c, Vec::new()));
        }
    }
    let mut out = String::new();
    let mut at = 0;
    let mut held: Vec<char> = Vec::new();
    for c in full.chars() {
        if letters.get(at).is_some_and(|l| l.0 == c) {
            // The marks of a letter wait: an extra vowel letter after it takes its vowel.
            out.extend(held.drain(..));
            out.push(c);
            held.clone_from(&letters[at].1);
            at += 1;
            continue;
        }
        let mut take = |mark: char| held.iter().position(|m| *m == mark).map(|i| held.remove(i));
        match c {
            'ו' => {
                if let Some(holam) = take('\u{05B9}') {
                    out.extend(held.drain(..));
                    out.push(c);
                    out.push(holam);
                } else if take('\u{05BB}').is_some() {
                    out.extend(held.drain(..));
                    out.push(c);
                    out.push('\u{05BC}');
                } else if letters.get(at.checked_sub(1)?)?.0 == 'ו' {
                    // וו for a sounded ו.
                    out.push(c);
                } else {
                    return None;
                }
            }
            'י' => {
                out.extend(held.drain(..));
                out.push(c);
            }
            _ => return None,
        }
    }
    out.extend(held);
    (at == letters.len()).then_some(out)
}

/// An Arabic form with the letters it shares with the headword replaced by
/// their numbers, so words of the same pattern have the same rules.
fn slots(letters: &[char], form: &str) -> String {
    let chars: Vec<char> = form.chars().collect();
    let plain: Vec<(usize, char)> = chars.iter().copied().enumerate().filter(|(_, c)| !is_arabic_mark(*c)).collect();
    // The longest common subsequence, taken from the end so that endings
    // stay out of the root letters' way only when they must.
    let (n, m) = (letters.len(), plain.len());
    let mut best = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            best[i][j] = if letters[i] == plain[j].1 {
                best[i + 1][j + 1] + 1
            } else {
                best[i + 1][j].max(best[i][j + 1])
            };
        }
    }
    let mut slot = vec![None; chars.len()];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if letters[i] == plain[j].1 && best[i][j] == best[i + 1][j + 1] + 1 {
            slot[plain[j].0] = Some(i as u32);
            i += 1;
            j += 1;
        } else if best[i + 1][j] >= best[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    chars
        .iter()
        .zip(slot)
        .map(|(c, s)| match s {
            Some(n) => char::from_u32(SLOT + n).expect("a private-use character"),
            None => *c,
        })
        .collect()
}

/// Gender, animacy and aspect as the headword line writes them: the words
/// between the headword (and its romanisation) and the first bracket.
pub fn head_marks(expansion: &str) -> Vec<&str> {
    let first = expansion.lines().next().unwrap_or("");
    let rest = match first.split_once('•') {
        // "за́мок • (zámok) m inan (genitive …"
        Some((_, rest)) => {
            let rest = rest.trim_start();
            match rest.strip_prefix('(').and_then(|r| r.split_once(')')) {
                Some((_, after)) => after,
                None => rest,
            }
        }
        None => first,
    };
    let rest = rest.split('(').next().unwrap_or("");
    rest.split_whitespace()
        .map(|w| w.trim_matches(|c: char| c == ',' || c == '.'))
        .filter(|w| matches!(*w, "c" | "m" | "f" | "n" | "pl" | "an" | "anim" | "inan" | "impf" | "pf" | "I" | "II" | "III" | "IV" | "V" | "VI" | "VII" | "VIII" | "IX" | "X"))
        .collect()
}

/// The gender fact from the headword line's marks: "m", "f", "n", or "mf"
/// for nouns that take either.
pub fn gender(marks: &[&str]) -> Option<&'static str> {
    let has = |m: &str| marks.contains(&m);
    // W75: Swedish words with en, Dutch words with de.
    if has("c") {
        return Some(if has("n") { "cn" } else { "c" });
    }
    Some(match (has("m"), has("f"), has("n")) {
        (true, false, false) => "m",
        (false, true, false) => "f",
        (false, false, true) => "n",
        (true, true, _) => "mf",
        (true, false, true) => "mn",
        _ => return None,
    })
}

/// The key a form is found under.
pub fn key(lang: &str, form: &str) -> String {
    normalize::key(lang, form)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::grammar::{EntryGrammar, Grammar, GrammarData};
    use std::sync::Arc;

    fn tags(s: &str) -> Vec<String> {
        s.split(' ').map(str::to_owned).collect()
    }

    #[test]
    fn table_tags_become_codes() {
        let c = |lang, pos, t| code(lang, pos, &tags(t));
        assert_eq!(c("es", "verb", "first-person imperfect singular subjunctive").as_deref(), Some("impf.sbj.1s"));
        assert_eq!(c("es", "verb", "indicative preterite singular third-person").as_deref(), Some("pret.3s"));
        assert_eq!(c("es", "verb", "formal imperative second-person-semantically singular third-person").as_deref(), Some("imp.ud"));
        assert_eq!(c("es", "verb", "feminine participle past singular").as_deref(), Some("ptcp.pst.sg.f"));
        assert_eq!(c("es", "verb", "imperative negative second-person singular"), None);
        assert_eq!(c("fr", "verb", "first-person historic indicative past plural").as_deref(), Some("ps.1p"));
        assert_eq!(c("ru", "noun", "plural prepositional").as_deref(), Some("prp.pl"));
        assert_eq!(c("ru", "adj", "accusative animate masculine").as_deref(), Some("acc.m.an"));
        assert_eq!(c("ru", "verb", "adverbial participle past").as_deref(), Some("conv.pst"));
        assert_eq!(c("ru", "verb", "masculine past plural").as_deref(), Some("pst.pl"));
        assert_eq!(c("ru", "noun", "dated dative plural"), None);
        assert_eq!(c("ar", "verb", "active feminine imperfective indicative non-past second-person singular").as_deref(), Some("prs.2sf"));
        assert_eq!(c("ar", "verb", "active first-person indicative masculine past perfective singular").as_deref(), Some("pst.1s"));
        assert_eq!(c("ar", "noun", "construct genitive plural broken-form").as_deref(), Some("gen.pl.con"));
    }

    fn open(p: Paradigm) -> Grammar {
        let bytes = GrammarData {
            entries: vec![EntryGrammar { paradigm: Some(p), facts: vec![] }],
            ..Default::default()
        }
        .encode();
        let len = bytes.len();
        Grammar::open(Arc::new(bytes), 0..len).unwrap()
    }

    fn forms(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn alike_words_get_the_same_table_and_give_their_forms_back() {
        let a = paradigm("ru", "книга", &forms(&[("кни́га", "nom.sg"), ("кни́ги", "nom.pl"), ("кни́ги", "gen.sg")])).unwrap();
        let b = paradigm("ru", "нога", &forms(&[("нога́", "nom.sg"), ("но́ги", "nom.pl"), ("ноги́", "gen.sg")])).unwrap();
        assert_ne!(a, b);
        let c = paradigm("ru", "сестра", &forms(&[("сестра́", "nom.sg"), ("сёстры", "nom.pl")])).unwrap();
        assert_eq!(open(a).readings("ru", 1, "книга", "книги")[0].codes, ["gen.sg", "nom.pl"]);
        let r = open(b).readings("ru", 1, "нога", "ноги");
        assert_eq!(r.iter().map(|r| r.marked.as_str()).collect::<Vec<_>>(), ["ноги\u{301}", "но\u{301}ги"]);
        assert_eq!(open(c).readings("ru", 1, "сестра", "сестры")[0].marked, "сёстры");
    }

    #[test]
    fn arabic_patterns_are_shared_between_roots() {
        let k = paradigm("ar", "كتب", &forms(&[("كَتَبَ", "pst.3sm"), ("يَكْتُبُ", "prs.3sm"), ("كَتَبْتُ", "pst.1s")])).unwrap();
        let d = paradigm("ar", "درس", &forms(&[("دَرَسَ", "pst.3sm"), ("يَدْرُسُ", "prs.3sm"), ("دَرَسْتُ", "pst.1s")])).unwrap();
        assert_eq!(k, d);
        assert_eq!(open(k).readings("ar", 1, "درس", "درست")[0].marked, "دَرَسْتُ");
    }

    #[test]
    fn points_go_onto_the_full_spelling() {
        assert_eq!(point_full_spelling("אֶשְׁמֹר", "אשמור").as_deref(), Some("אֶשְׁמוֹר"));
        assert_eq!(point_full_spelling("כְּלָבַי", "כלביי").as_deref(), Some("כְּלָבַיי"));
        assert_eq!(point_full_spelling("שֻׁמַּר", "שומר").as_deref(), Some("שׁוּמַּר"));
        assert_eq!(point_full_spelling("סֵפֶר", "ספר").as_deref(), Some("סֵפֶר"));
        assert_eq!(point_full_spelling("סֵפֶר", "ספה"), None);
    }

    #[test]
    fn later_languages_have_their_own_codes() {
        let c = |lang: &str, pos: &str, tags: &str| code_in(lang, pos, &tags.split(' ').map(str::to_owned).collect::<Vec<_>>());
        assert_eq!(c("it", "verb", "first-person historic indicative past singular").as_deref(), Some("ps.1s"));
        assert_eq!(c("pt", "verb", "first-person indicative preterite singular").as_deref(), Some("pret.1s"));
        assert_eq!(c("pl", "noun", "locative plural").as_deref(), Some("loc.pl"));
        assert_eq!(c("pl", "verb", "impersonal past").as_deref(), Some("imps.pst"));
        assert_eq!(c("pl", "adj", "accusative error-unrecognized-form plural").as_deref(), Some("acc.pl"));
        assert_eq!(c("uk", "verb", "imperfective present singular third-person").as_deref(), Some("prs.3s"));
        assert_eq!(c("el", "verb", "active dependent first-person indicative perfective singular").as_deref(), Some("1s.dep"));
        assert_eq!(c("el", "verb", "active imperfective indicative past imperfect first-person singular").as_deref(), Some("impf.1s"));
        assert_eq!(c("sv", "noun", "definite nominative plural").as_deref(), Some("pl.def"));
        assert_eq!(c("sv", "verb", "active supine").as_deref(), Some("supn"));
        assert_eq!(c("sv", "verb", "active archaic indicative past plural"), None);
        assert_eq!(c("nl", "verb", "past plural").as_deref(), Some("pst.pl"));
        assert_eq!(c("he", "noun", "feminine first-person masculine possessed-form singular").as_deref(), Some("poss.1s"));
        assert_eq!(c("he", "verb", "feminine past singular third-person").as_deref(), Some("pst.3sf"));
    }

    #[test]
    fn reads_the_headword_line() {
        assert_eq!(head_marks("за́мок • (zámok) m inan (genitive за́мка)"), ["m", "inan"]);
        assert_eq!(head_marks("gato m (plural gatos, feminine gata)"), ["m"]);
        assert_eq!(gender(&head_marks("estudiante m or f by sense (plural estudiantes)")), Some("mf"));
        assert_eq!(head_marks("читать • (čitátʹ) impf (perfective прочита́ть)"), ["impf"]);
        assert_eq!(head_marks("كَتَبَ • (kataba) I (non-past يَكْتُبُ)"), ["I"]);
        assert_eq!(tidy_stress("до\u{301}м"), "дом");
        assert_eq!(tidy_stress("сё\u{301}стры"), "сёстры");
    }
}
