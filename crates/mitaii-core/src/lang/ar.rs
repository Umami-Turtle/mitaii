//! W62 (LANG-09, LANG-63): Arabic. One written word can be a whole phrase:
//! وسيكتبونها is و "and" + س "will" + يكتبون "they write" + ها "it". Every way
//! to take the attached words off is tried; what is left must be a word of
//! the dictionary in a form that allows it (a noun before a pronoun ending,
//! a present form after س). The pack's tables say which form of its word it
//! is and which vowels it has; vowel marks in the line decide between words.

use super::context::Candidate;
use super::deep::{Place, part};
use super::{TokenPart, normalize};
use crate::dict::{Entry, Found, InfoValue};
use std::rc::Rc;

const CODE: &str = "ar";
const FATHATAN: char = '\u{064B}';
const DAMMATAN: char = '\u{064C}';
const KASRATAN: char = '\u{064D}';
const FATHA: char = '\u{064E}';
const DAMMA: char = '\u{064F}';
const KASRA: char = '\u{0650}';
const SHADDA: char = '\u{0651}';
const SUKUN: char = '\u{0652}';
const DAGGER: char = '\u{0670}';

fn is_mark(c: char) -> bool {
    matches!(c, FATHATAN..=SUKUN | DAGGER)
}

/// Pronouns written behind a word: letters, code, with vowels, romanised.
const PRONOUNS: &[(&str, &str, &str, &str)] = &[
    ("ني", "1s", "نِي", "nī"), ("ي", "1s", "ي", "ī"), ("نا", "1p", "نَا", "nā"), ("ك", "2s", "ك", "k"), ("كما", "2d", "كُمَا", "kumā"), ("كم", "2pm", "كُم", "kum"), ("كن", "2pf", "كُنَّ", "kunna"),
    ("ه", "3sm", "ه", "h"), ("ها", "3sf", "هَا", "hā"), ("هما", "3d", "هُمَا", "humā"), ("هم", "3pm", "هُم", "hum"), ("هن", "3pf", "هُنَّ", "hunna"),
];

/// A word with what is attached to it taken off.
#[derive(Debug, Clone, Default)]
struct Cut {
    /// Before the word, first to last: letters and codes.
    before: Vec<(&'static str, &'static str)>,
    article: bool,
    /// The word, as a key, and as the line has it (with its marks).
    stem: String,
    raw: String,
    pronoun: Option<usize>,
    /// The alef of the ending "-an" came off (كئيبًا written كئيبا).
    an: bool,
}

impl Cut {
    fn has(&self, code: &str) -> bool {
        self.before.iter().any(|b| b.1 == code)
    }
}

/// `raw` split after `n` letters; marks go with the letter before them.
fn after(raw: &str, n: usize) -> (&str, &str) {
    let mut seen = 0;
    for (i, c) in raw.char_indices() {
        if !normalize::key(CODE, c.encode_utf8(&mut [0; 4])).is_empty() {
            if seen == n {
                return raw.split_at(i);
            }
            seen += 1;
        }
    }
    (raw, "")
}

/// Every way to take attached words off `text`.
fn cuts(text: &str) -> Vec<Cut> {
    let mut out: Vec<Cut> = Vec::new();
    let mut open = vec![Cut { stem: normalize::key(CODE, text), raw: text.to_owned(), ..Default::default() }];
    // In front, outermost first: أ "?", و ف, then س ب ل ك, then the article.
    for layer in [&[("ا", "q")][..], &[("و", "and"), ("ف", "so")], &[("س", "will"), ("ب", "in"), ("ل", "to"), ("ك", "like")]] {
        for c in open.clone() {
            for (letter, code) in layer {
                let Some(rest) = c.stem.strip_prefix(letter).filter(|r| !r.is_empty()) else { continue };
                // The question word is written أ, or ا by those who leave hamza out.
                if *code == "q" && c.raw.starts_with(['إ', 'آ']) {
                    continue;
                }
                let mut next = c.clone();
                next.before.push((letter, code));
                next.stem = rest.to_owned();
                next.raw = after(&c.raw, 1).1.to_owned();
                open.push(next);
            }
        }
    }
    for c in &open {
        out.push(c.clone());
        // The article; after ل its alef goes: للمنزل.
        let to = c.before.last().is_some_and(|b| b.1 == "to");
        let rest = if to { c.stem.strip_prefix('ل').map(|r| (r, 1)) } else { c.stem.strip_prefix("ال").map(|r| (r, 2)) };
        if let Some((rest, n)) = rest.filter(|(r, _)| r.chars().count() > 1)
            && !c.has("will")
        {
            out.push(Cut { article: true, stem: rest.to_owned(), raw: after(&c.raw, n).1.to_owned(), ..c.clone() });
        }
    }
    let ends: Vec<Cut> = out
        .iter()
        .filter(|c| !c.article && c.stem.chars().count() > 3)
        .filter_map(|c| {
            let stem = c.stem.strip_suffix('ا')?.to_owned();
            Some(Cut { raw: after(&c.raw, stem.chars().count()).0.to_owned(), stem, an: true, ..c.clone() })
        })
        .collect();
    // Pronouns behind.
    let mut with: Vec<Cut> = Vec::new();
    for c in out.iter().filter(|c| !c.article) {
        for (i, (letters, ..)) in PRONOUNS.iter().enumerate() {
            let Some(rest) = c.stem.strip_suffix(letters).filter(|r| !r.is_empty()) else { continue };
            let raw = after(&c.raw, rest.chars().count()).0.to_owned();
            let mut push = |stem: String| with.push(Cut { stem, raw: raw.clone(), pronoun: Some(i), ..c.clone() });
            push(rest.to_owned());
            let bare: String = without_last(rest).to_owned();
            match rest.chars().last() {
                Some('ت') => push(format!("{bare}ة")), // مدرستها
                Some('ا') => push(format!("{bare}ي")), // رآه, مستشفاه
                Some('ؤ' | 'ئ') => push(format!("{bare}ء")), // أبناؤه, أبنائه
                Some('و') if bare.ends_with('م') => push(bare), // وجدتموه
                Some('و') => push(format!("{rest}ا")), // كتبوه
                _ => {}
            }
        }
    }
    out.extend(with);
    out.extend(ends);
    out
}

fn without_last(s: &str) -> &str {
    s.char_indices().last().map_or("", |(i, _)| &s[..i])
}

/// Letters of a word, each with the marks on it.
fn letters(text: &str) -> Vec<(char, Vec<char>)> {
    let mut out: Vec<(char, Vec<char>)> = Vec::new();
    for c in text.chars() {
        if is_mark(c) {
            if let Some(l) = out.last_mut() {
                l.1.push(c);
            }
        } else if c != '\u{0640}' {
            out.push((c, Vec::new()));
        }
    }
    out
}

/// How badly what the line has fits a form with all its marks: vowels that
/// differ, and hamza written on another seat.
fn misfit(raw: &str, marked: &str) -> f32 {
    let (raw, form) = (letters(raw), letters(marked));
    let mut cost = 0.0;
    for (n, ((r, marks), (f, own))) in raw.iter().zip(&form).enumerate() {
        if r != f {
            cost += match (r, f) {
                ('ا', 'أ' | 'إ' | 'آ') => 0.3, // left out, as most people do
                ('إ' | 'أ', 'ا') => 1.0,       // put where none belongs
                ('أ' | 'إ' | 'آ', 'أ' | 'إ' | 'آ') => 2.5,
                ('ي', 'ى') => 0.8,
                ('ى', 'ي') => 0.3,
                _ => 0.0,
            };
        }
        // The last vowel is the case ending, which a form said without it lacks.
        let last = n + 1 == form.len();
        for m in marks {
            if own.contains(m) || (*m == SUKUN && !own.iter().any(|o| matches!(*o, FATHA | DAMMA | KASRA))) {
                cost -= 0.1;
            } else if !last || *m == SHADDA {
                cost += 3.0;
            }
        }
    }
    cost
}

/// What the words around ask of the form.
#[derive(Clone, Copy, PartialEq)]
enum Wants {
    Any,
    Jussive,
    Subjunctive,
    Genitive,
}

fn wants(place: &Place, cut: &Cut) -> Wants {
    if cut.before.iter().any(|b| matches!(b.1, "in" | "like")) {
        return Wants::Genitive;
    }
    match place.before {
        "لم" | "ولم" | "فلم" | "الم" => Wants::Jussive,
        "ان" | "لن" | "كي" | "لكي" | "حتي" | "الا" | "بان" | "ولن" => Wants::Subjunctive,
        "من" | "في" | "الي" | "علي" | "عن" | "مع" | "بين" | "عند" => Wants::Genitive,
        _ if cut.has("to") => Wants::Subjunctive,
        _ => Wants::Any,
    }
}

/// Numbers and the like, which stand right before the noun they count; written as keys are (`normalize::key`).
const COUNTS: [&str; 34] = [
    "ثلاثة", "اربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "ثلاث", "اربع", "خمس", "ست", "سبع", "ثماني", "تسع", "عشر", "عشرون", "عشرين",
    "ثلاثون", "ثلاثين", "اربعون", "اربعين", "خمسون", "خمسين", "ستون", "ستين", "مئة", "مائة", "الف", "بضع", "بضعة", "عدة", "كل", "بعض",
];

/// How far down a reading's code belongs; smaller is likelier.
fn order(code: &str, wants: Wants, cut: &Cut) -> f32 {
    let has = |a: &str| code.split('.').any(|x| x == a);
    let person = code.split('.').find(|x| x.len() > 1 && x.starts_with(['1', '2', '3']) && x.as_bytes()[1].is_ascii_lowercase());
    let mut n = 0.0;
    if has("pass") && !has("ptcp") {
        n += 3.0;
    }
    if has("ptcp") {
        n += 1.5;
    }
    if has("sbj") {
        n += if wants == Wants::Subjunctive { -0.5 } else { 1.5 };
    }
    if has("jus") {
        n += if wants == Wants::Jussive { -0.5 } else { 1.6 };
    }
    if has("imp") {
        n += 1.2;
    }
    if has("pst") && matches!(wants, Wants::Jussive | Wants::Subjunctive) {
        n += 1.5;
    }
    if cut.has("q") && has("pst") {
        n += 3.0; // أتعرف: "do you know"
    }
    if cut.has("will") && !has("prs") {
        n += 6.0;
    }
    if let Some(p) = person {
        n += match p {
            "3sm" => 0.0,
            "3sf" => 0.1,
            "1s" => 0.15,
            "2sm" => 0.3,
            "3pm" | "1p" => 0.2,
            "2sf" => 0.6,
            _ if p.as_bytes()[1] == b'd' => if cut.pronoun.is_some() { 3.0 } else { 1.5 },
            _ => 0.8,
        };
    }
    // Nouns: said without the case ending, unless the words around settle it.
    if has("nom") || has("acc") || has("gen") {
        n += if has("gen") && wants == Wants::Genitive { 0.3 } else { 0.4 };
    }
    if has("du") {
        n += 0.4;
    }
    if has("con") {
        n += if cut.pronoun.is_some() { -0.3 } else { 0.2 };
    } else if cut.pronoun.is_some() && person.is_none() {
        n += 0.3;
    }
    n
}

/// One reading of the stem as `entry`: with its marks, its codes, its cost.
struct Fit {
    marked: Option<String>,
    codes: Vec<String>,
    cost: f32,
}

fn fit(cut: &Cut, entry: &Entry, wants: Wants, found: &Found) -> Fit {
    let own = normalize::key(CODE, &entry.headword) == cut.stem;
    let canonical = entry.forms.iter().flatten().find(|f| normalize::key(CODE, f) == cut.stem).cloned();
    if let Some(g) = found.grammar().filter(|g| g.has_paradigm(entry.id)) {
        let mut all: Vec<(f32, String, String)> = Vec::new();
        for r in g.readings(CODE, entry.id, &entry.headword, &cut.stem) {
            for code in r.codes {
                all.push((order(&code, wants, cut) + misfit(&cut.raw, &r.marked), r.marked.clone(), code));
            }
        }
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((cost, marked, _)) = all.first().cloned() {
            // The others that fit about as well: "I wrote", "you wrote", "she wrote".
            let mut codes: Vec<String> = Vec::new();
            for (_, _, code) in all.iter().take_while(|x| x.0 < cost + 1.0) {
                if !codes.contains(code) {
                    codes.push(code.clone());
                }
            }
            return Fit { marked: Some(marked), codes, cost: cost.max(-1.0) + if own { 0.0 } else if entry.first_pos() == "verb" { 0.3 } else { 0.7 } };
        }
        // A verb found by its verbal noun or a participle: that noun is the word.
        let far = if entry.first_pos() == "verb" { 4.0 } else { 1.8 };
        return Fit { cost: canonical.as_deref().map_or(0.0, |m| misfit(&cut.raw, m)) + if own { 0.3 } else { far }, marked: canonical, codes: Vec::new() };
    }
    let cost = misfit(&cut.raw, canonical.as_deref().unwrap_or(&entry.headword)) + if own { 0.0 } else { 0.8 };
    Fit { marked: canonical, codes: Vec::new(), cost }
}

/// Whether an entry can carry what is attached, and at what cost.
fn allows(cut: &Cut, entry: &Entry) -> Option<f32> {
    let pos = entry.first_pos();
    let noun = matches!(pos, "noun" | "adj" | "num" | "phrase");
    let mut cost = 0.0;
    if matches!(pos, "character" | "symbol" | "suffix" | "prefix" | "root") {
        return None;
    }
    if cut.article {
        if !(noun || pos == "name") {
            return None;
        }
        cost += if pos == "name" { 1.5 } else { 0.1 };
    }
    if cut.has("will") && pos != "verb" {
        return None;
    }
    if (cut.has("in") || cut.has("like")) && !cut.article {
        if matches!(pos, "verb" | "intj" | "prep" | "adv") {
            return None;
        }
        cost += if noun { 0.2 } else { 0.5 };
    }
    if cut.has("q") {
        cost += 1.6;
    }
    if let Some(i) = cut.pronoun {
        let me = PRONOUNS[i].0;
        match pos {
            "verb" if me == "ي" => return None,
            "verb" | "prep" => {}
            // إن, أن, لأن, لكن, ليت, لعل, كأن; not يا or هل.
            "conj" | "particle" if matches!(cut.stem.as_str(), "ان" | "لان" | "لكن" | "ليت" | "لعل" | "كان" | "ايا") => {}
            "noun" if me != "ني" => {}
            "num" | "adj" | "det" | "adv" if me != "ني" => cost += 1.2,
            _ => return None,
        }
    }
    if cut.an {
        if !matches!(pos, "noun" | "adj" | "num") {
            return None;
        }
        cost += 0.8;
    }
    // The small words are what is meant far more often than nouns written alike.
    if matches!(pos, "prep" | "pron" | "conj" | "particle" | "det") {
        cost -= if cut.pronoun.is_some() { 1.0 } else { 0.5 };
    }
    if cut.pronoun.is_some_and(|i| PRONOUNS[i].0 == "ي") && noun {
        cost += 0.5;
    }
    // أشعر is "I feel" long before it is "he notified": verbs like أفعل get
    // their rank from the first person of the plain verb.
    if pos == "verb" && entry.headword.starts_with('أ') && normalize::key(CODE, &entry.headword) == cut.stem {
        cost += 1.4;
    }
    let attached = !cut.before.is_empty() || cut.article || cut.pronoun.is_some();
    let short = cut.stem.chars().count();
    if short == 1 {
        // Only ب, ل and ك stand with a pronoun: به, لك.
        if !(pos == "prep" && cut.pronoun.is_some()) {
            return attached.then_some(9.0).or(Some(0.0)).filter(|c| *c < 9.0);
        }
        cost -= 0.8;
    } else if short == 2 && attached && noun {
        cost += 1.0;
    }
    Some(cost)
}

fn rarity(e: &Entry) -> f32 {
    e.freq.map_or(3.2, |f| (f as f32).max(20.0).ln() * 0.35 - 1.0)
}

pub(crate) fn candidates(text: &str, place: Place, found: &Found) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let ways = cuts(text);
    let key = normalize::key(CODE, text);
    for cut in &ways {
        let wants = wants(&place, cut);
        for entry in found.get(&cut.stem).iter() {
            let Some(allowed) = allows(cut, entry) else { continue };
            let mut fit = fit(cut, entry, wants, found);
            if cut.an {
                fit.codes = vec!["acc.sg".into()];
                fit.marked = fit.marked.map(|m| format!("{}{FATHATAN}ا", m.trim_end_matches(is_mark)));
            }
            let pieces = cut.before.len() as f32 * 0.8 + if cut.article { 0.1 } else { 0.0 } + if cut.pronoun.is_some() { 0.5 } else { 0.0 };
            let name = if entry.first_pos() == "name" { 0.8 } else { 0.0 };
            out.push(build(cut, entry, fit, allowed + pieces + name + rarity(entry), found));
        }
    }
    // "To love" is أحبّ; the bare حبّ is hardly said as a verb, but أحبك reads as either.
    let is = |c: &Candidate, word: &str| c.entry.as_ref().is_some_and(|e| e.first_pos() == "verb" && normalize::key(CODE, &e.headword) == normalize::key(CODE, word));
    if out.iter().any(|c| is(c, "أحب")) {
        out.iter_mut().filter(|c| is(c, "حب")).for_each(|c| c.cost += 2.5);
    }
    // ثلاثة كتب: what is counted is a noun ("books"), not a verb ("he wrote").
    if COUNTS.contains(&place.before) {
        out.iter_mut().filter(|c| c.entry.as_ref().is_some_and(|e| e.first_pos() == "verb")).for_each(|c| c.cost += 3.0);
    }
    // الجزائر is the country when the other way to read it is "the islands".
    let plainly = out.iter().any(|c| c.parts.is_some() && c.entry.as_ref().is_some_and(|e| key.strip_prefix("ال") == Some(normalize::key(CODE, &e.headword).as_str())));
    for c in out.iter_mut().filter(|c| plainly && c.parts.is_none() && c.entry.as_ref().is_some_and(|e| e.first_pos() == "name")) {
        c.cost += 1.0;
    }
    if !plainly {
        for c in out.iter_mut().filter(|c| c.parts.is_none() && c.entry.as_ref().is_some_and(|e| e.first_pos() == "name" && e.headword.starts_with("ال"))) {
            c.cost -= 1.2;
        }
    }
    // A word that fits nothing well is likelier a name.
    // زيري and سيسيل are people, not "my flower pot" and "it will flow": single
    // letters around a rare word are more often letters of a name.
    let best = out.iter().min_by(|a, b| a.cost.total_cmp(&b.cost));
    let single = |c: &Candidate| c.parts.iter().flatten().filter(|p| p.label.is_some()).all(|p| p.text.chars().count() == 1);
    if key.chars().count() > 3 && best.is_some_and(|b| b.parts.is_some() && single(b) && b.entry.as_ref().is_some_and(|e| e.freq.is_none_or(|f| f > 12_000))) {
        out.push(Candidate { pos: "name", cost: 1.5, ..Default::default() });
    }
    // An entry read in two ways keeps the cheaper.
    out.sort_by(|a, b| a.cost.total_cmp(&b.cost));
    let mut seen: Vec<u32> = Vec::new();
    out.retain(|c| {
        let id = c.entry.as_ref().map_or(0, |e| e.id);
        let new = !seen.contains(&id);
        if new {
            seen.push(id);
        }
        new
    });
    // My "I have": لدي is written like لدى, with ي for "me".
    if text.ends_with('ي')
        && let Some(c) = out.iter_mut().find(|c| c.parts.is_none() && c.entry.as_ref().is_some_and(|e| e.first_pos() == "prep" && e.headword.ends_with('ى')))
    {
        let e = c.entry.clone();
        c.parts = Some(vec![part(without_last(text), None, None, e.as_ref()), part("ي", Some("attached"), Some("pron.1s"), None)]);
    }
    out.truncate(10);
    out
}

fn build(cut: &Cut, entry: &Rc<Entry>, fit: Fit, cost: f32, found: &Found) -> Candidate {
    let mut parts: Vec<TokenPart> = Vec::new();
    let mut marked = String::new();
    let mut roman = String::new();
    let little = |letter: &str| found.get(letter).iter().find(|e| matches!(e.first_pos(), "prep" | "conj" | "particle")).cloned();
    for (letter, code) in &cut.before {
        let shown = if *code == "q" { "أ" } else { letter };
        let vowel = match *code {
            "in" => KASRA,
            "to" if cut.pronoun.is_none() || entry.first_pos() != "prep" => KASRA,
            _ => FATHA,
        };
        parts.push(part(shown, Some("attached"), Some(code), little(letter).as_ref()));
        marked.push_str(shown);
        marked.push(vowel);
        roman.push_str(&romanize(&format!("{shown}{vowel}")));
        roman.push('-');
    }
    let stem = fit.marked.clone().unwrap_or_else(|| cut.stem_shown());
    let has_marks = fit.marked.is_some();
    if cut.article {
        parts.push(part("ال", Some("attached"), Some("the"), None));
        let after_to = cut.before.last().is_some_and(|b| b.1 == "to");
        let first = letters(&stem).first().map_or(' ', |l| l.0);
        let sun = "تثدذرزسشصضطظلن".contains(first);
        if !after_to {
            marked.push('ا');
        }
        marked.push('ل');
        if !sun {
            marked.push(SUKUN);
        }
        let mut it = stem.chars();
        marked.extend(it.next());
        if sun && !it.as_str().starts_with(SHADDA) {
            marked.push(SHADDA);
        }
        marked.push_str(it.as_str());
        let l = if sun { romanize(&first.to_string()) } else { "l".into() };
        roman.push_str(if cut.before.is_empty() { "a" } else { "" });
        roman.push_str(&l);
        roman.push('-');
    } else {
        marked.push_str(&stem);
    }
    let own = normalize::key(CODE, &entry.headword) == cut.stem;
    let dictionary = entry.info.as_ref().and_then(|i| match i.get("roman")? {
        InfoValue::One(r) => Some(r.clone()),
        InfoValue::Many(r) => r.first().cloned(),
    });
    // The dictionary's own, for the dictionary form; loans are said in ways their letters do not show.
    let canonical = entry.forms.iter().flatten().any(|f| *f == stem);
    let mut sound = match dictionary {
        Some(r) if own && (canonical || !has_marks) => Some(r),
        _ => has_marks.then(|| romanize(&stem)),
    };
    parts.push(part(&cut.stem_shown(), None, None, Some(entry)));
    if let Some(i) = cut.pronoun {
        let (letters, code, vowelled, latin) = PRONOUNS[i];
        // Before a pronoun ة is a t, and ى and the alef of ـوا change.
        if let Some(base) = marked.trim_end_matches(is_mark).strip_suffix('ة') {
            marked = format!("{base}ت");
            sound = sound.map(|s| if s.ends_with('t') { s } else { format!("{s}t") });
        } else if let Some(base) = marked.strip_suffix("وا") {
            marked = format!("{base}و");
        } else if marked.ends_with('ى') {
            marked.pop();
            marked.push(if entry.first_pos() == "prep" { 'ي' } else { 'ا' });
            if entry.first_pos() == "prep" {
                marked = marked.trim_end_matches('ي').to_owned() + "ي" + "\u{0652}";
                sound = sound.map(|s| format!("{}ay", s.trim_end_matches('ā')));
            }
        }
        marked.push_str(vowelled);
        sound = sound.map(|s| format!("{s}-{latin}"));
        let kind = match entry.first_pos() {
            "noun" | "num" | "adj" => "poss",
            "verb" => "obj",
            _ => "pron",
        };
        parts.push(part(letters, Some("attached"), Some(&format!("{kind}.{code}")), None));
    }
    Candidate {
        parts: (parts.len() > 1).then_some(parts),
        form: fit.codes,
        marked: has_marks.then_some(marked),
        roman: sound.map(|s| format!("{roman}{s}")),
        cost: cost + fit.cost,
        ..Candidate::of(entry.clone())
    }
}

impl Cut {
    /// The word without what is attached, as the line writes it.
    fn stem_shown(&self) -> String {
        self.raw.chars().filter(|c| !is_mark(*c) && *c != '\u{0640}').collect()
    }
}

// ---------------------------------------------------------- romanisation

fn latin(c: char) -> Option<&'static str> {
    Some(match c {
        'ء' | 'أ' | 'إ' | 'ؤ' | 'ئ' => "ʔ",
        'ب' => "b",
        'ت' => "t",
        'ث' => "ṯ",
        'ج' => "j",
        'ح' => "ḥ",
        'خ' => "ḵ",
        'د' => "d",
        'ذ' => "ḏ",
        'ر' => "r",
        'ز' => "z",
        'س' => "s",
        'ش' => "š",
        'ص' => "ṣ",
        'ض' => "ḍ",
        'ط' => "ṭ",
        'ظ' => "ẓ",
        'ع' => "ʕ",
        'غ' => "ḡ",
        'ف' => "f",
        'ق' => "q",
        'ك' => "k",
        'ل' => "l",
        'م' => "m",
        'ن' => "n",
        'ه' => "h",
        'و' => "w",
        'ي' => "y",
        _ => return None,
    })
}

/// A word with its vowel marks in Latin letters, in the scheme the
/// dictionary uses (Wiktionary's, close to DIN 31635).
pub(crate) fn romanize(marked: &str) -> String {
    let all = letters(marked);
    let mut out = String::new();
    for (i, (c, marks)) in all.iter().enumerate() {
        let has = |m: char| marks.contains(&m);
        let vowel = if has(FATHA) {
            "a"
        } else if has(DAMMA) {
            "u"
        } else if has(KASRA) {
            "i"
        } else if has(FATHATAN) {
            "an"
        } else if has(DAMMATAN) {
            "un"
        } else if has(KASRATAN) {
            "in"
        } else if has(DAGGER) {
            "ā"
        } else {
            ""
        };
        let last = i + 1 == all.len();
        let long = |out: &mut String, short: char, long: &str| {
            out.ends_with(short) && {
                out.pop();
                out.push_str(long);
                true
            }
        };
        match c {
            'آ' => {
                out.push_str("ʔā");
                continue;
            }
            'ا' | 'ى' | 'ٱ' if marks.iter().all(|m| *m == DAGGER || *m == FATHATAN) => {
                // Long after a; silent after "an" and at the end of ـُوا.
                if i == 0 {
                    continue;
                }
                if out.ends_with("an") && letters_before_tanwin(&all, i) {
                    continue;
                }
                if vowel == "an" {
                    out.truncate(out.trim_end_matches('a').len());
                    out.push_str("an");
                } else {
                    long(&mut out, 'a', "ā");
                }
                continue;
            }
            'ا' | 'ٱ' => {
                out.push_str(vowel);
                continue;
            }
            'ة' => {
                if !vowel.is_empty() {
                    out.push('t');
                    out.push_str(vowel);
                }
                continue;
            }
            'و' if vowel.is_empty() && !has(SHADDA) && !has(SUKUN) && long(&mut out, 'u', "ū") => continue,
            'ي' if vowel.is_empty() && !has(SHADDA) && !has(SUKUN) && long(&mut out, 'i', "ī") => continue,
            _ => {}
        }
        let Some(l) = latin(*c) else {
            out.push(*c);
            continue;
        };
        out.push_str(l);
        if has(SHADDA) {
            out.push_str(l);
        }
        out.push_str(vowel);
        let _ = last;
    }
    out
}

/// True when the letter before `i` carries "an" (كِتَابًا): the alef after it is
/// only written.
fn letters_before_tanwin(all: &[(char, Vec<char>)], i: usize) -> bool {
    all[i - 1].1.contains(&FATHATAN)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::test_support::entry;

    fn dictionary() -> MemoryDictionary {
        let words = [
            ("كتاب", "noun"), ("مدرسة", "noun"), ("ب", "prep"), ("ل", "prep"), ("و", "conj"), ("على", "prep"), ("لدى", "prep"), ("منزل", "noun"), ("عرف", "verb"), ("صديق", "noun"),
        ];
        MemoryDictionary::new(words.iter().enumerate().map(|(i, (w, p))| {
            let mut e = entry(i as u32 + 1, w, p, "x");
            e.keys = vec![normalize::key(CODE, w)];
            e.freq = Some(500);
            if *w == "عرف" {
                e.keys.push("يعرف".into());
            }
            e
        }))
    }

    fn best(text: &str) -> (String, Vec<String>) {
        let dict = dictionary();
        let all = candidates(text, Place::default(), &Found::new(&dict));
        let c = all.first().unwrap_or_else(|| panic!("nothing for {text}"));
        (c.entry.as_ref().unwrap().headword.clone(), c.parts.iter().flatten().filter_map(|p| p.form.clone()).collect())
    }

    #[test]
    fn takes_attached_words_off() {
        for (text, word, codes) in [
            ("والكتاب", "كتاب", &["and", "the"][..]), ("مدرستها", "مدرسة", &["poss.3sf"]), ("للمنزل", "منزل", &["to", "the"]), ("بكتابي", "كتاب", &["in", "poss.1s"]),
            ("وسيعرفه", "عرف", &["and", "will", "obj.3sm"]), ("به", "ب", &["pron.3sm"]), ("لك", "ل", &["pron.2s"]), ("عليك", "على", &["pron.2s"]), ("لدي", "لدى", &["pron.1s"]),
            ("أيعرف", "عرف", &["q"]), ("كتاب", "كتاب", &[]), ("ولصديقه", "صديق", &["and", "to", "poss.3sm"]),
        ] {
            let (lemma, parts) = best(text);
            assert_eq!((lemma.as_str(), parts), (word, codes.iter().map(|s| (*s).to_owned()).collect()), "{text}");
        }
        // ثلاثة كتب: three books, though كتب alone is as well "he wrote".
        let mut words = [entry(1, "كتاب", "noun", "book"), entry(2, "كتب", "verb", "to write")];
        words.iter_mut().for_each(|e| e.keys = vec!["كتب".into()]);
        (words[0].freq, words[1].freq) = (Some(900), Some(300));
        let dict = MemoryDictionary::new(words);
        let first = |before| candidates("كتب", Place { before, ..Place::default() }, &Found::new(&dict))[0].entry.as_ref().unwrap().id;
        assert_eq!((first(""), first("ثلاثة"), first("خمسة")), (2, 1, 1));
        assert!(COUNTS.iter().all(|n| normalize::key(CODE, n) == *n));
        // س needs a verb behind it.
        assert!(candidates("سكتاب", Place::default(), &Found::new(&dictionary())).is_empty());
    }

    #[test]
    fn marks_in_the_line_must_fit_the_form() {
        assert!(misfit("كِتاب", "كِتَاب") < 0.0);
        assert!(misfit("كُتاب", "كِتَاب") > 2.0);
        assert!(misfit("كتّاب", "كِتَاب") > 2.0);
        assert!(misfit("استاذ", "أُسْتَاذ") < 0.5);
    }

    #[test]
    fn romanises_from_the_vowel_marks() {
        for (word, sound) in [
            ("كِتَابًا", "kitāban"), ("يَكْتُبُونَ", "yaktubūna"), ("كَتَبُوا", "katabū"), ("مَدْرَسَة", "madrasa"), ("مَدْرَسَةٌ", "madrasatun"), ("رَأَى", "raʔā"),
            ("اِخْمِشِي", "iḵmišī"), ("نُقِّيتُ", "nuqqītu"), ("قَيْل", "qayl"), ("آخَر", "ʔāḵar"),
        ] {
            assert_eq!(romanize(word), sound, "{word}");
        }
    }

    /// Against the dictionary's tables: `AR_ROMAN=forms.tsv cargo test -- --ignored arabic_romanisation`.
    #[test]
    #[ignore = "needs a word list"]
    fn arabic_romanisation_agrees_with_the_dictionary() {
        let text = std::fs::read_to_string(std::env::var("AR_ROMAN").unwrap()).unwrap();
        let (mut all, mut right) = (0, 0);
        for line in text.lines() {
            let Some((word, roman)) = line.split_once('\t') else { continue };
            all += 1;
            let mine = romanize(word);
            if mine == roman { right += 1 } else if (all - right) % 40 == 0 { println!("{word} {mine} {roman}") }
        }
        println!("{right} of {all} right");
    }
}
