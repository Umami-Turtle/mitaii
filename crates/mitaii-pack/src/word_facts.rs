//! W62 (LANG-10, LANG-63, LANG-68, LANG-69): what a Wiktionary entry says about its word's
//! grammar beyond the meanings: gender, plural, aspect and partner verb,
//! root and verb form, hanja, classifier, parts of a compound. It goes into
//! the pack's grammar part (`mitaii_core::grammar`), which older engines do
//! not read: 0.2.1 would show a Spanish noun as "der casa".

use crate::forms;
use crate::wiktionary::Word;
use mitaii_core::grammar::EntryGrammar;

/// The languages this module knows.
pub fn covers(code: &str) -> bool {
    matches!(code, "es" | "fr" | "ru" | "ko" | "ar" | "th")
        || matches!(code, "it" | "pt" | "pl" | "uk" | "el" | "nl" | "sv" | "he" | "fa" | "ur" | "hi" | "tr" | "id" | "vi") // W75 (LANG-62)
}

/// What is gathered about one entry while the file is read.
#[derive(Default, Clone, Debug)]
pub struct Gathered {
    /// (form with its marks, code).
    pub forms: Vec<(String, String)>,
    pub grammar: EntryGrammar,
}

fn canonical(w: &Word) -> Option<&str> {
    w.forms
        .iter()
        .find(|f| f.tags.iter().any(|t| t == "canonical") && !f.form.contains(' '))
        .map(|f| f.form.as_str())
}

fn head_marks(w: &Word) -> Vec<&str> {
    w.head_templates.iter().map(|t| forms::head_marks(&t.expansion)).find(|m| !m.is_empty()).unwrap_or_default()
}

/// What keeps two words written alike apart: за́мок (castle) and замо́к
/// (lock), عَلِمَ (know) and عَلَّمَ (teach), el cura (priest) and la cura
/// (cure). Empty when the page says nothing that would.
pub(crate) fn discriminator(code: &str, pos: &str, w: &Word) -> String {
    match code {
        "ru" | "uk" => canonical(w).map(forms::tidy_stress).unwrap_or_default(),
        "it" | "pt" | "pl" | "el" | "nl" | "sv" if pos == "noun" => forms::gender(&head_marks(w)).unwrap_or_default().to_owned(), // W75
        "ar" | "he" => canonical(w).unwrap_or_default().to_owned(),
        "es" | "fr" if pos == "noun" => forms::gender(&head_marks(w)).unwrap_or_default().to_owned(),
        _ => String::new(),
    }
}

/// One-way and there-and-back verbs of motion.
const MOTION: &[(&str, &str)] = &[
    ("идти", "ходить"), ("ехать", "ездить"), ("бежать", "бегать"), ("лететь", "летать"),
    ("плыть", "плавать"), ("нести", "носить"), ("вести", "водить"), ("везти", "возить"),
    ("лезть", "лазить"), ("ползти", "ползать"), ("тащить", "таскать"), ("катить", "катать"),
    ("гнать", "гонять"), ("брести", "бродить"),
];

/// Adds what the page `w` says to what is known of its entry.
pub(crate) fn gather(code: &str, pos: &str, w: &Word, into: &mut Gathered) {
    let marks = head_marks(w);
    let noun = matches!(pos, "noun" | "name");
    if forms::has_tables(code) {
        tables(code, pos, w, into);
        if noun && let Some(g) = forms::gender(&marks) {
            into.grammar.fact("gender", g);
        }
    }
    match code {
        "es" | "fr" => {
            if pos == "noun" && let Some(p) = first_form(w, &["plural"]) && p != w.word {
                into.grammar.fact("plural", p);
            }
            if pos == "verb" {
                if code == "fr" && w.forms.iter().any(|f| f.form.starts_with("être +")) {
                    into.grammar.fact("aux", "être");
                }
                if let Some(p) = principal_parts(code, w) {
                    into.grammar.fact("principal", p);
                }
            }
            if code == "fr" && has_category(w, |c| c == "French terms with aspirated h") {
                into.grammar.fact("haspire", "1");
            }
        }
        "ru" => russian(pos, w, &marks, into),
        "ar" => arabic(pos, w, &marks, into),
        "ko" => korean(pos, w, into),
        "th" => thai(pos, w, into),
        _ => later(code, pos, w, &marks, into), // W75
    }
    if let Some(g) = governs(w) {
        into.grammar.fact("governs", g);
    }
}

/// W75 (LANG-62): facts for the languages of wave 13.
fn later(code: &str, pos: &str, w: &Word, marks: &[&str], into: &mut Gathered) {
    let known = |into: &Gathered, c: &str| into.forms.iter().find(|(_, x)| x == c).map(|(f, _)| f.clone());
    if pos == "noun" && matches!(code, "it" | "pt" | "nl" | "he" | "el") {
        let plural = match code {
            "el" => known(into, "nom.pl"),
            _ => w
                .forms
                .iter()
                .find(|f| f.tags.iter().any(|t| t == "plural") && f.tags.iter().all(|t| matches!(t.as_str(), "plural" | "indefinite")) && !f.form.contains(' ') && f.form != "-")
                .map(|f| f.form.clone()),
        };
        if let Some(p) = plural.filter(|p| *p != w.word) {
            into.grammar.fact("plural", p);
        }
    }
    if pos != "verb" {
        return;
    }
    let base = w.word.as_str();
    let parts: Vec<Option<String>> = match code {
        // Perfective partner and the forms that show the stem.
        "pl" | "uk" => {
            russian(pos, w, marks, into);
            return;
        }
        "it" => {
            let aux: Vec<&str> = w.forms.iter().filter(|f| f.tags == ["auxiliary"]).map(|f| if f.form.starts_with('è') { "essere" } else { "avere" }).collect();
            if aux.contains(&"essere") {
                into.grammar.fact("aux", if aux.contains(&"avere") { "avere, essere" } else { "essere" });
            }
            let stem = base.get(..base.len().saturating_sub(3)).unwrap_or("");
            let regular = match base.get(base.len().saturating_sub(3)..) {
                Some("are") => known(into, "ptcp.pst").is_some_and(|p| p == format!("{stem}ato")) && known(into, "prs.1s").is_some_and(|p| p == format!("{stem}o")),
                Some("ire") => known(into, "ptcp.pst").is_some_and(|p| p == format!("{stem}ito")) && known(into, "prs.1s").is_some_and(|p| p == format!("{stem}o")),
                _ => false,
            };
            if regular { Vec::new() } else { ["prs.1s", "ps.1s", "ptcp.pst"].iter().map(|c| known(into, c)).collect() }
        }
        "pt" => {
            let stem = base.get(..base.len().saturating_sub(2)).unwrap_or("");
            let (one, past) = if base.ends_with("ar") { ("o", "ei") } else { ("o", "i") };
            let regular = known(into, "prs.1s").is_some_and(|p| p == format!("{stem}{one}")) && known(into, "pret.1s").is_some_and(|p| p == format!("{stem}{past}"));
            if regular { Vec::new() } else { ["prs.1s", "pret.1s", "ptcp.pst"].iter().map(|c| known(into, c)).collect() }
        }
        "nl" => {
            let past = known(into, "pst.1s");
            let weak = past.as_deref().is_none_or(|p| p.ends_with("te") || p.ends_with("de"));
            if weak { Vec::new() } else { vec![past, known(into, "ptcp.pst")] }
        }
        "sv" => {
            let past = known(into, "pst");
            let weak = past.as_deref().is_none_or(|p| p.ends_with("ade"));
            if weak { Vec::new() } else { vec![known(into, "prs"), past, known(into, "supn")] }
        }
        "el" => vec![known(into, "pst.1s")],
        _ => Vec::new(),
    };
    let parts: Vec<String> = parts.into_iter().flatten().collect();
    if !parts.is_empty() {
        into.grammar.fact("principal", parts.join(", "));
    }
}

fn first_form<'a>(w: &'a Word, tags: &[&str]) -> Option<&'a str> {
    w.forms
        .iter()
        .find(|f| f.tags.len() == tags.len() && tags.iter().all(|t| f.tags.iter().any(|x| x == t)) && !f.form.contains(' ') && f.form != "-")
        .map(|f| f.form.as_str())
}

fn has_category(w: &Word, test: impl Fn(&str) -> bool) -> bool {
    w.senses.iter().flat_map(|s| &s.categories).any(|c| test(&c.name))
}

/// The inflection table's forms as codes, and the headword's own.
fn tables(code: &str, pos: &str, w: &Word, into: &mut Gathered) {
    let known = into.forms.len();
    let mut add = |form: &str, c: String| {
        let form = match code {
            "ru" | "uk" => forms::tidy_stress(form),
            // W75: the teaching accents of Italian tables ("pàrlo") are not written.
            "it" => mitaii_core::lang::normalize::key("it", form),
            "he" => form.trim_end_matches('־').to_owned(),
            _ => form.to_owned(),
        };
        if !into.forms.iter().any(|(f, x)| *f == form && *x == c) {
            into.forms.push((form, c));
        }
    };
    if !matches!(pos, "noun" | "name" | "verb" | "adj" | "num" | "pron" | "det" | "article") {
        return;
    }
    let mut feminine = false;
    let romance = matches!(code, "es" | "fr" | "it" | "pt");
    let mut full: Option<&str> = None;
    for f in &w.forms {
        // "(по)нове́е": the plain comparative, without the optional prefix.
        let form = match f.form.strip_prefix('(').and_then(|r| r.split_once(')')) {
            Some((_, rest)) => rest,
            None => f.form.as_str(),
        };
        if form.is_empty() || form.contains([' ', '(', '/', '-', '*']) || matches!(form, "—" | "–") {
            continue;
        }
        let noun = matches!(pos, "noun" | "name") && romance;
        if noun && f.tags != ["plural"] {
            continue;
        }
        let Some(mut c) = forms::code_in(code, pos, &f.tags) else {
            continue;
        };
        if code == "he" {
            // The spelling without points comes first, the one with points after it.
            if !form.chars().any(forms::is_hebrew_point) {
                full = Some(form);
                add(form, c);
                continue;
            }
            if let Some(pointed) = full.take().and_then(|text| forms::point_full_spelling(form, text)) {
                add(&pointed, c.clone());
            }
        }
        if romance && pos == "adj" && (c == "f" || c == "m") {
            feminine |= c == "f";
            c = format!("sg.{c}");
        }
        // Bare "genitive" and the like repeat the table; a table says the number too.
        if matches!(code, "ru" | "uk" | "pl" | "el") && matches!(pos, "noun" | "name") && !c.contains("sg") && !c.contains("pl") {
            continue;
        }
        add(form, c);
    }
    if romance && known == 0 {
        match pos {
            "noun" | "name" if !head_marks(w).contains(&"pl") => add(&w.word, "sg".into()),
            "adj" => add(&w.word, if feminine { "sg.m" } else { "sg" }.into()),
            _ => {}
        }
    }
}

/// The forms a learner has to know to make the rest, for verbs that are not
/// regular: Spanish tengo, tuve, tenido; French vais, irai, allé.
fn principal_parts(code: &str, w: &Word) -> Option<String> {
    let table: Vec<(String, &str)> = w
        .forms
        .iter()
        .filter(|f| !f.form.contains(' '))
        .filter_map(|f| Some((forms::code(code, "verb", &f.tags)?, f.form.as_str())))
        .collect();
    let get = |c: &str| table.iter().find(|(x, _)| x == c).map(|(_, f)| *f);
    let base = w.word.strip_suffix("se").filter(|b| b.ends_with('r')).unwrap_or(&w.word);
    let (wanted, regular): ([&str; 3], [String; 3]) = if code == "es" {
        let stem = base.get(..base.len().checked_sub(2)?)?;
        let regular = if base.ends_with("ar") { ["o", "é", "ado"] } else { ["o", "í", "ido"] };
        (["prs.1s", "pret.1s", "ptcp.pst"], regular.map(|r| format!("{stem}{r}")))
    } else {
        let stem = base.get(..base.len().checked_sub(2)?)?;
        let regular = if base.ends_with("er") {
            [format!("{stem}e"), format!("{base}ai"), format!("{stem}é")]
        } else if base.ends_with("ir") {
            [format!("{stem}is"), format!("{base}ai"), format!("{stem}i")]
        } else {
            Default::default()
        };
        (["prs.1s", "fut.1s", "ptcp.pst"], regular)
    };
    let parts: Vec<&str> = wanted.iter().filter_map(|c| get(c)).collect();
    if parts.len() < 3 || parts.iter().zip(&regular).all(|(a, b)| a == b) {
        return None;
    }
    Some(parts.join(", "))
}

fn russian(pos: &str, w: &Word, marks: &[&str], into: &mut Gathered) {
    match pos {
        "noun" | "name" => {
            if marks.iter().any(|m| matches!(*m, "an" | "anim")) {
                into.grammar.fact("animacy", "an");
            } else if marks.contains(&"inan") {
                into.grammar.fact("animacy", "in");
            }
        }
        "verb" => {
            let (impf, pf) = (marks.contains(&"impf"), marks.contains(&"pf"));
            let aspect = match (impf, pf) {
                (true, true) => "both",
                (true, false) => "impf",
                (false, true) => "pf",
                _ => "",
            };
            into.grammar.fact("aspect", aspect);
            let other = if pf { "imperfective" } else { "perfective" };
            let mut partners: Vec<String> = Vec::new();
            for f in &w.forms {
                if f.tags == [other] && !f.form.contains(' ') && f.form != "-" {
                    let form = forms::tidy_stress(&f.form);
                    if !partners.contains(&form) && partners.len() < 3 {
                        partners.push(form);
                    }
                }
            }
            if aspect != "both" {
                into.grammar.fact("partner", partners.join(", "));
            }
            let forms: Vec<&str> = ["prs.1s", "fut.1s", "prs.2s", "fut.2s"]
                .iter()
                .filter_map(|c| into.forms.iter().find(|(_, x)| x == c).map(|(f, _)| f.as_str()))
                .collect();
            let forms = forms.join(", ");
            into.grammar.fact("principal", forms);
            for (one, many) in MOTION {
                if w.word == *one {
                    into.grammar.fact("motion", format!("one:{many}"));
                } else if w.word == *many {
                    into.grammar.fact("motion", format!("many:{one}"));
                }
            }
        }
        _ => {}
    }
}

fn arabic(pos: &str, w: &Word, marks: &[&str], into: &mut Gathered) {
    for s in &w.senses {
        for c in &s.categories {
            if let Some(root) = c.name.strip_prefix("Arabic terms belonging to the root ") {
                into.grammar.fact("root", root);
            }
        }
    }
    if let Some(root) = w
        .etymology_templates
        .iter()
        .filter(|t| matches!(t.name.as_str(), "ar-root" | "ar-rootbox"))
        .find_map(|t| t.args.get("1").and_then(|v| v.as_str()))
        .filter(|r| r.split(' ').count() >= 3)
    {
        into.grammar.fact("root", root);
    }
    if pos == "verb" {
        if let Some(form) = marks.iter().find(|m| m.chars().all(|c| "IVX".contains(c))) {
            into.grammar.fact("verbform", *form);
        }
        if let Some(f) = w.forms.iter().find(|f| f.tags == ["non-past"]) {
            into.grammar.fact("nonpast", f.form.as_str());
        }
        if let Some(f) = w.forms.iter().find(|f| f.tags == ["noun-from-verb"]) {
            into.grammar.fact("masdar", f.form.as_str());
        }
    } else if let Some(f) = w.forms.iter().find(|f| f.tags == ["plural"] && !f.form.contains(' ')) {
        into.grammar.fact("plural", f.form.as_str());
        if let Some(roman) = &f.roman {
            into.grammar.fact("pluralRoman", roman.as_str());
        }
        let plain: String = f.form.chars().filter(|c| !forms::is_arabic_mark(*c)).collect();
        let sound = plain.ends_with("ات") || plain.ends_with("ون") || plain.ends_with("ين");
        into.grammar.fact("pluralKind", if sound { "sound" } else { "broken" });
    }
}

/// The final consonant of a Korean syllable (0 for none) and its vowel.
fn hangul(c: char) -> Option<(u32, u32, u32)> {
    let n = (c as u32).checked_sub(0xAC00).filter(|n| *n < 11172)?;
    Some((n / 588, n % 588 / 28, n % 28))
}

fn korean(pos: &str, w: &Word, into: &mut Gathered) {
    let mut hanja: Vec<&str> = Vec::new();
    for f in &w.forms {
        if f.tags.iter().any(|t| t.eq_ignore_ascii_case("hanja")) {
            for h in f.form.split(['/', ',']).map(str::trim) {
                if h.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c)) && !hanja.contains(&h) && hanja.len() < 3 {
                    hanja.push(h);
                }
            }
        }
    }
    into.grammar.fact("hanja", hanja.join(", "));
    if !matches!(pos, "verb" | "adj") {
        return;
    }
    // The kind of irregular verb, read off its "infinitive" (the -아/어 form)
    // in the headword line: 듣다 → 들어 (ㄷ), 돕다 → 도와 (ㅂ), 짓다 → 지어 (ㅅ).
    let Some(stem) = w.word.strip_suffix('다') else { return };
    let head = w.head_templates.iter().map(|t| t.expansion.as_str()).find(|e| e.contains("infinitive "));
    let Some(infinitive) = head.and_then(|e| e.split("infinitive ").nth(1)).map(|r| r.split([' ', ',', ')']).next().unwrap_or("")) else {
        return;
    };
    let Some(last) = stem.chars().last() else { return };
    let Some((lead, vowel, tail)) = hangul(last) else { return };
    let at = stem.chars().count() - 1;
    let Some((l2, v2, t2)) = infinitive.chars().nth(at).and_then(hangul) else { return };
    let next = infinitive.chars().nth(at + 1);
    let kind = match tail {
        7 if (l2, v2, t2) == (lead, vowel, 8) => "ㄷ",
        17 if t2 == 0 && l2 == lead => "ㅂ",
        19 if t2 == 0 && (l2, v2) == (lead, vowel) => "ㅅ",
        27 if t2 == 0 && l2 == lead && v2 != vowel => "ㅎ",
        0 if last == '르' && next == Some('러') => "러",
        0 if last == '르' => {
            // 모르다 → 몰라: the syllable before takes ㄹ.
            let before = infinitive.chars().nth(at.wrapping_sub(1)).and_then(hangul);
            if before.is_some_and(|(_, _, t)| t == 8) { "르" } else { "으" }
        }
        0 if vowel == 18 => "으",
        0 if last == '푸' && infinitive.ends_with('퍼') => "우",
        _ => "",
    };
    into.grammar.fact("irregular", kind);
}

fn thai(pos: &str, w: &Word, into: &mut Gathered) {
    if pos == "noun" {
        let mut classifiers: Vec<&str> = Vec::new();
        for f in &w.forms {
            if f.tags.iter().any(|t| t == "classifier") && !classifiers.contains(&f.form.as_str()) && classifiers.len() < 3 {
                classifiers.push(&f.form);
            }
        }
        into.grammar.fact("classifier", classifiers.join(", "));
    }
    // ทำงาน = ทำ + งาน, as the etymology gives it. A prefix is written with a hyphen (ความ-).
    for t in &w.etymology_templates {
        if !matches!(t.name.as_str(), "af" | "affix" | "compound" | "com" | "pre" | "prefix" | "suf" | "suffix" | "con" | "confix") {
            continue;
        }
        let parts: Vec<String> = (2..10)
            .map_while(|n| t.args.get(&n.to_string()).and_then(|v| v.as_str()))
            .map(|p| p.trim_matches('-').to_owned())
            .collect();
        if parts.len() > 1 && parts.concat() == w.word {
            into.grammar.fact("parts", parts.join("+"));
            break;
        }
    }
    // The respelling Wiktionary gives, a syllable at a time: "สะ-หฺวัด-ดี".
    if let Some(s) = w.sounds.iter().find(|s| s.raw_tags.iter().any(|t| t == "Phonemic")).and_then(|s| s.other.as_deref()) {
        let cuts = syllable_cuts(&w.word, s);
        into.grammar.fact("syllables", cuts.unwrap_or_default());
    }
}

/// Where a Thai word's written syllables begin, from its respelling: "สวัสดี"
/// said "สะ-หฺวัด-ดี" is ส·วัส·ดี. Only when each syllable's first consonant is
/// found in order; `None` when the spelling does not line up.
pub fn syllable_cuts(word: &str, respelling: &str) -> Option<String> {
    let syllables: Vec<&str> = respelling.split(['-', ' ']).filter(|s| !s.is_empty()).collect();
    let letters: Vec<char> = word.chars().collect();
    if syllables.len() < 2 {
        return None;
    }
    if syllables.concat() == word {
        return Some(syllables.join("·"));
    }
    let consonant = |c: char| ('ก'..='ฮ').contains(&c);
    let lead = |c: char| ('เ'..='ไ').contains(&c);
    // The consonant a syllable starts with; a silent ห that only sets the tone (หฺว) is passed over.
    let first = |s: &str| -> Option<char> {
        let c: Vec<char> = s.chars().filter(|c| !lead(*c)).collect();
        if c.first() == Some(&'ห') && c.get(1) == Some(&'\u{0E3A}') { c.get(2).copied() } else { c.first().copied() }
    };
    let mut starts = vec![0usize];
    let mut at = 0;
    for (n, s) in syllables.iter().enumerate() {
        if n == 0 {
            // Move past this syllable's own first consonant.
            at = letters.iter().position(|c| consonant(*c))? + 1;
            continue;
        }
        let want = first(s)?;
        let found = (at..letters.len()).find(|i| letters[*i] == want)?;
        let mut start = found;
        if start > 0 && lead(letters[start - 1]) {
            start -= 1;
        }
        if start <= *starts.last()? {
            return None;
        }
        starts.push(start);
        at = found + 1;
    }
    starts.push(letters.len());
    Some(starts.windows(2).map(|w| letters[w[0]..w[1]].iter().collect::<String>()).collect::<Vec<_>>().join("·"))
}

/// The cases and prepositions a word takes, from Wiktionary's object notes
/// ("[with на (na, + accusative) ‘someone’]"): "dat", "на+acc", at most four.
fn governs(w: &Word) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    for note in w.senses.iter().flat_map(|s| &s.info_templates).filter(|t| t.name == "+obj") {
        for item in governed(&note.expansion) {
            if !out.contains(&item) && out.len() < 4 {
                out.push(item);
            }
        }
    }
    (!out.is_empty()).then(|| out.join(", "))
}

fn case_code(word: &str) -> Option<&'static str> {
    Some(match word {
        "accusative" => "acc",
        "dative" => "dat",
        "genitive" => "gen",
        "instrumental" => "ins",
        "prepositional" => "prp",
        "infinitive" => "inf",
        "subjunctive" => "sbj",
        _ => return None,
    })
}

pub fn governed(note: &str) -> Vec<String> {
    let mut plain = String::new();
    let mut quoted = false;
    for c in note.trim_matches(['[', ']']).chars() {
        match c {
            '‘' => quoted = true,
            '’' => quoted = false,
            _ if !quoted => plain.push(c),
            _ => {}
        }
    }
    let mut out = Vec::new();
    let mut words = plain.trim_start_matches("with ").split([' ', ',', ')', '(']).filter(|w| !w.is_empty()).peekable();
    while let Some(word) = words.next() {
        if let Some(case) = case_code(word) {
            out.push(case.to_owned());
        } else if !matches!(word, "or" | "and" | "with" | "+" | "object" | "clause" | "+object") && !is_roman(word, note) {
            // A preposition; its case follows after "+".
            let mut item = word.to_owned();
            let mut ahead = words.clone();
            let mut skip = 0;
            while let Some(next) = ahead.next() {
                skip += 1;
                if next == "+" {
                    if let Some(case) = ahead.next().and_then(case_code) {
                        item = format!("{item}+{case}");
                        for _ in 0..=skip {
                            words.next();
                        }
                    }
                    break;
                }
                if !is_roman(next, note) {
                    break;
                }
            }
            out.push(item);
        }
    }
    out
}

/// A word in a note that only romanises the one before it: "(bi)".
fn is_roman(word: &str, note: &str) -> bool {
    note.contains(&format!("({word}")) && word.chars().all(|c| !c.is_alphabetic() || (c as u32) < 0x0370 || ('\u{1E00}'..='\u{1EFF}').contains(&c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_a_word_takes() {
        assert_eq!(governed("[with dative ‘whom’]"), ["dat"]);
        assert_eq!(governed("[with на (na, + accusative) ‘someone’]"), ["на+acc"]);
        assert_eq!(governed("[with dative ‘for someone’ and infinitive ‘to do something’]"), ["dat", "inf"]);
        assert_eq!(governed("[with عَلَى (ʕalā) ‘someone’]"), ["عَلَى"]);
        assert_eq!(governed("[with à ‘someone’]"), ["à"]);
    }

    #[test]
    fn cuts_thai_words_where_they_are_said() {
        assert_eq!(syllable_cuts("สวัสดี", "สะ-หฺวัด-ดี").as_deref(), Some("ส·วัส·ดี"));
        assert_eq!(syllable_cuts("ทำงาน", "ทำ-งาน").as_deref(), Some("ทำ·งาน"));
        assert_eq!(syllable_cuts("ตลาด", "ตะ-หฺลาด").as_deref(), Some("ต·ลาด"));
        assert_eq!(syllable_cuts("นักเรียน", "นัก-เรียน").as_deref(), Some("นัก·เรียน"));
        assert_eq!(syllable_cuts("ดี", "ดี"), None);
    }
}
