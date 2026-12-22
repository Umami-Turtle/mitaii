//! Analysis for any language: Unicode word breaking plus dictionary matches
//! (as written, in lower case, then under the language's normalised key,
//! LANG-15). Scripts written without spaces (Thai, Lao, Khmer, Burmese,
//! Tibetan, and Japanese or Chinese without their tokenisers) are split by
//! the pack's word list instead (LANG-08). Languages with their own analyser
//! replace this.
//!
//! What the generic analyser knows about particular languages is small and
//! written here: where a word's attached particles and clitics end (Korean
//! particles, Arabic and Hebrew prefixes and pronoun endings, Persian plural
//! endings, Romance pronouns after a verb), so a word the dictionary lists
//! only bare is still found; the romanisation shown over words in non-Latin
//! scripts (LANG-11, `romanize.rs`); and which scripts run right to left
//! (LANG-07).

use super::lookup::unspaced_script;
use super::support::WordMatch;
use super::{Token, TokenPart, apply_entries, item_key, normalize, romanize};
use crate::dict::{Entry, Found, InfoValue, Lookup};
use crate::text::has_letter;
use std::rc::Rc;
use unicode_segmentation::UnicodeSegmentation;

/// The longest word looked for in a script without spaces, in grapheme
/// clusters. Thai compounds of five or six syllables are common.
const MAX_UNSPACED_WORD: usize = 20;

/// Splits a line into word and non-word tokens at Unicode word boundaries
/// (UAX #29).
pub fn segment_words(line: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let mut start = 0;
    // W62: a narrow no-break space (French "pays\u{202F}?") counts as part of
    // the word before it in UAX #29; it is a space.
    let segments = line.split_word_bounds().flat_map(|s| s.split_inclusive('\u{202F}')).flat_map(|s| match s.strip_suffix('\u{202F}') {
        Some(word) if !word.is_empty() => [Some(word), Some("\u{202F}")],
        _ => [Some(s), None],
    });
    for segment in segments.flatten() {
        let token = Token::new(segment, start, has_letter(segment));
        start = token.end;
        tokens.push(token);
    }
    tokens
}

/// The primary subtag of a BCP 47 tag, in lower case.
pub(crate) fn primary(lang: &str) -> String {
    lang.split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Languages written right to left (LANG-07), by primary subtag.
pub fn right_to_left(lang: &str) -> bool {
    matches!(
        primary(lang).as_str(),
        "ar" | "arz" | "apc" | "ary" | "acm" | "fa" | "prs" | "ur" | "ps" | "sd" | "ug" | "ckb"
            | "ku-arab" | "he" | "yi" | "dv" | "syr" | "nqo" | "bal" | "glk" | "mzn" | "lrc"
    )
}

fn is_unspaced_word(t: &Token) -> bool {
    t.is_word && t.text.chars().next().is_some_and(unspaced_script)
}

/// The Tibetan syllable mark.
const TSHEG: char = '\u{0F0B}';
const TSHEG_STR: &str = "\u{0F0B}";

/// Tibetan writes a tsheg between syllables, not between words: inside a
/// Tibetan run it joins, so words of several syllables can be found.
fn joins_run(t: &Token, run: &[Token]) -> bool {
    !run.is_empty() && t.text == TSHEG_STR
}

/// Thai and Lao vowels written before their consonant: a word never ends on
/// one. Khmer's coeng and Burmese's virama join the next consonant.
pub(super) fn binds_next(grapheme: &str) -> bool {
    grapheme
        .chars()
        .last()
        .is_some_and(|c| matches!(c, '\u{0E40}'..='\u{0E44}' | '\u{0EC0}'..='\u{0EC4}' | '\u{17D2}' | '\u{1039}'))
}

/// Thai and Lao signs that belong to the syllable before them: a word never
/// starts on one.
pub(super) fn binds_previous(grapheme: &str) -> bool {
    grapheme
        .chars()
        .next()
        .is_some_and(|c| matches!(c, '\u{0E30}' | '\u{0E32}' | '\u{0E33}' | '\u{0E45}' | '\u{0EB0}' | '\u{0EB2}' | '\u{0EB3}'))
}

/// Whether a dictionary has `piece`, under its key as well.
fn known(code: &str, piece: &str, found: &Found) -> bool {
    found.has(piece) || (normalize::changes(code, piece) && found.has(&normalize::key(code, piece)))
}

/// Splits a run of a script without spaces into words (LANG-08): of all the
/// ways to cut it into dictionary words and unknown letters, the one with the
/// fewest unknown letters, then the fewest words ("maximal matching"), never
/// cutting a grapheme cluster or a Thai syllable apart. Unknown letters next
/// to each other become one piece. `None` when the dictionary knows none of
/// it.
pub(crate) fn split_run(code: &str, text: &str, found: &Found) -> Option<Vec<String>> {
    let graphemes: Vec<&str> = text.graphemes(true).collect();
    let n = graphemes.len();
    // Tibetan words are whole syllables: cut only beside a tsheg.
    let tibetan = text.contains(TSHEG);
    let can_cut = |i: usize| {
        i == 0
            || i == n
            || (!binds_next(graphemes[i - 1])
                && !binds_previous(graphemes[i])
                && (!tibetan || graphemes[i - 1] == TSHEG_STR || graphemes[i] == TSHEG_STR))
    };
    // best[i]: (unknown graphemes, words) for the first i graphemes, and where
    // the last piece starts and whether it is a word.
    let mut best: Vec<Option<((usize, usize), usize, bool)>> = vec![None; n + 1];
    best[0] = Some(((0, 0), 0, false));
    let mut any_known = false;
    for i in 0..n {
        let Some(((unknown, words), _, _)) = best[i] else {
            continue;
        };
        let mut consider = |to: usize, cost: (usize, usize), word: bool| {
            if best[to].is_none_or(|(c, _, _)| cost < c) {
                best[to] = Some((cost, i, word));
            }
        };
        // One unknown grapheme.
        consider(i + 1, (unknown + 1, words + 1), false);
        if !can_cut(i) {
            continue;
        }
        let longest = (n - i).min(MAX_UNSPACED_WORD);
        let mut piece = String::new();
        for len in 1..=longest {
            piece.push_str(graphemes[i + len - 1]);
            if can_cut(i + len) && known(code, &piece, found) {
                any_known = true;
                consider(i + len, (unknown, words + 1), true);
            }
        }
    }
    if !any_known {
        return None;
    }
    // Walk back, then join unknown graphemes that touch.
    let mut cuts: Vec<(usize, usize, bool)> = Vec::new();
    let mut at = n;
    while at > 0 {
        let (_, from, word) = best[at].expect("every position is reachable one grapheme at a time");
        cuts.push((from, at, word));
        at = from;
    }
    cuts.reverse();
    let mut pieces: Vec<(String, bool)> = Vec::new();
    for (from, to, word) in cuts {
        let text = graphemes[from..to].concat();
        match pieces.last_mut() {
            Some((last, false)) if !word && text != TSHEG_STR && !last.ends_with(TSHEG) => {
                last.push_str(&text)
            }
            _ => pieces.push((text, word)),
        }
    }
    Some(pieces.into_iter().map(|(p, _)| p).collect())
}

/// Rejoins the pieces UAX #29 cuts scripts without spaces into (it breaks
/// Thai and Han between every character) and splits each run with
/// [`split_run`]. A run in which the dictionary knows nothing keeps the
/// Unicode breaks.
pub(super) fn split_unspaced(code: &str, tokens: Vec<Token>, found: &Found) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(tokens.len());
    let mut run: Vec<Token> = Vec::new();
    let flush = |run: &mut Vec<Token>, out: &mut Vec<Token>| {
        // A trailing tsheg belongs after the run, not inside its last word.
        let trailing = if run.last().is_some_and(|t| !t.is_word) {
            run.pop()
        } else {
            None
        };
        if run.len() <= 1 && run.first().is_none_or(|t| t.text.chars().count() <= 1) {
            out.append(run);
            out.extend(trailing);
            return;
        }
        let text: String = run.iter().map(|t| t.text.as_str()).collect();
        let Some(pieces) = split_run(code, &text, found) else {
            out.append(run);
            out.extend(trailing);
            return;
        };
        let mut start = run[0].start;
        for piece in pieces {
            let token = Token::new(&piece, start, has_letter(&piece));
            start = token.end;
            out.push(token);
        }
        run.clear();
        out.extend(trailing);
    };
    for t in tokens {
        if is_unspaced_word(&t) || joins_run(&t, &run) {
            run.push(t);
        } else {
            flush(&mut run, &mut out);
            out.push(t);
        }
    }
    flush(&mut run, &mut out);
    out
}

// ---------------------------------------------------------------- matching

/// Puts the likeliest entry first: a common word before a name spelled the
/// same (Arabic الكتاب is "the book" before it is "the Quran"), then the more
/// frequent, then, where the frequency list cannot tell (Thai has none), the
/// entry whose headword is the word itself before one that only lists it as a
/// form.
pub(super) fn order_entries(code: &str, text: &str, entries: &mut [Rc<Entry>]) {
    let key = normalize::key(code, text);
    let has_word = entries.iter().any(|e| e.first_pos() != "name");
    entries.sort_by_cached_key(|e| {
        (
            has_word && e.first_pos() == "name",
            e.freq.unwrap_or(u32::MAX),
            normalize::key(code, &e.headword) != key,
            !e.is_common(),
        )
    });
}

/// Entries for exactly `text`: as written, in lower case, then under the
/// language's normalised key.
pub(super) fn entries_for(code: &str, text: &str, found: &Found) -> Vec<Rc<Entry>> {
    let mut entries = found.get(text).to_vec();
    if entries.is_empty() {
        let lower = text.to_lowercase();
        if lower != text {
            entries = found.get(&lower).to_vec();
        }
    }
    if entries.is_empty() && normalize::changes(code, text) {
        entries = found.get(&normalize::key(code, text)).to_vec();
    }
    entries
}

/// Particles and clitics written as part of a word, by language: (prefixes,
/// suffixes), longest first. Each comes off only when what is left is a word
/// the dictionary knows.
fn affixes(code: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match code {
        // Korean particles after nouns, and the polite 요.
        "ko" => (
            &[],
            &[
                "에서는", "에게서", "으로는", "으로도", "에서도", "까지는", "한테서", "이라고",
                "에서", "에게", "한테", "께서", "으로", "부터", "까지", "처럼", "보다", "하고",
                "이랑", "라고", "이나", "마다", "조차", "밖에", "만큼", "이야", "이에요", "예요",
                "은", "는", "이", "가", "을", "를", "의", "도", "만", "로", "와", "과", "에",
                "랑", "요", "야",
            ],
        ),
        // Arabic: conjunctions, prepositions and the article in front; pronouns behind.
        "ar" | "arz" | "apc" | "ary" | "acm" => (
            &[
                "وبال", "فبال", "وكال", "وللت", "وال", "فال", "بال", "كال", "لل", "وب", "ول",
                "وك", "فب", "فل", "وس", "ال", "و", "ف", "ب", "ل", "ك", "س",
            ],
            &[
                "كما", "هما", "كم", "كن", "هم", "هن", "نا", "ها", "ني", "ه", "ك", "ي",
            ],
        ),
        // Hebrew: "and", "the", prepositions and "that" in front.
        "he" => (
            &[
                "וכש", "ושה", "וכש", "שה", "וה", "וב", "ול", "ומ", "וש", "כש", "של", "מה", "בה",
                "ו", "ה", "ב", "כ", "ל", "מ", "ש",
            ],
            &[],
        ),
        // Persian: plural and indefinite endings, the verb prefix می.
        "fa" | "prs" => (
            &["نمی\u{200C}", "می\u{200C}", "نمی", "می"],
            &["\u{200C}های", "\u{200C}ها", "های", "ها", "\u{200C}ای", "ای", "ی"],
        ),
        // Romance pronouns after a verb: "dámelo", "dirlo", "donnez-moi" is split already.
        "es" => (
            &[],
            &[
                "selos", "selas", "melo", "mela", "telo", "tela", "selo", "sela", "noslo",
                "nosla", "los", "las", "les", "nos", "os", "me", "te", "se", "lo", "la", "le",
            ],
        ),
        // French elision: "j'écris", "l'école", "qu'il".
        "fr" => (
            &[
                "jusqu'", "lorsqu'", "puisqu'", "quoiqu'", "qu'", "j'", "l'", "d'", "n'", "s'",
                "t'", "m'", "c'",
            ],
            &[],
        ),
        "it" => (
            &[
                "dell'", "dall'", "nell'", "sull'", "all'", "coll'", "quest'", "quell'", "un'",
                "l'", "d'", "c'", "s'", "m'", "t'", "v'",
            ],
            &[
                "glielo", "gliela", "melo", "mela", "telo", "tela", "celo", "velo", "gli", "mi",
                "ti", "si", "ci", "vi", "lo", "la", "li", "le", "ne",
            ],
        ),
        "pt" => (&[], &[]),
        _ => (&[], &[]),
    }
}

/// A written accent Spanish adds to a verb when a pronoun is attached
/// ("dá-me-lo", "diciéndole"), taken away again.
fn drop_added_accent(stem: &str) -> String {
    stem.chars()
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

/// A word the dictionary lists only without its attached particles: the
/// entries of what is left, with what came off as reasons.
fn match_affixed(code: &str, text: &str, found: &Found) -> Option<(WordMatch, String, Vec<String>)> {
    let (prefixes, suffixes) = affixes(code);
    if prefixes.is_empty() && suffixes.is_empty() {
        return None;
    }
    let key = normalize::key(code, text);
    let min_left = if code == "ko" { 1 } else { 2 };
    let long_enough = |s: &str| s.chars().count() >= min_left;
    let try_stem = |stem: &str| -> Option<Vec<Rc<Entry>>> {
        if !long_enough(stem) {
            return None;
        }
        let mut entries = found.get(stem).to_vec();
        if entries.is_empty() && code == "es" {
            let plain = drop_added_accent(stem);
            if plain != stem {
                entries = found.get(&plain).to_vec();
            }
        }
        // Arabic: a feminine ending ة is written ت before a pronoun.
        if entries.is_empty()
            && matches!(code, "ar" | "arz" | "apc" | "ary" | "acm")
            && let Some(base) = stem.strip_suffix('ت')
        {
            entries = found.get(&format!("{base}ة")).to_vec();
        }
        (!entries.is_empty()).then_some(entries)
    };
    let mut candidates: Vec<(String, Vec<String>)> = Vec::new();
    let mut after_prefix: Vec<(&str, Option<&str>)> = vec![(key.as_str(), None)];
    for p in prefixes {
        if let Some(rest) = key.strip_prefix(p) {
            after_prefix.push((rest, Some(p)));
        }
    }
    for (rest, prefix) in &after_prefix {
        if prefix.is_some() {
            candidates.push((rest.to_string(), prefix.iter().map(|p| p.to_string()).collect()));
        }
        for s in suffixes {
            if let Some(stem) = rest.strip_suffix(s) {
                let mut reasons: Vec<String> = prefix.iter().map(|p| p.to_string()).collect();
                reasons.push(s.to_string());
                candidates.push((stem.to_owned(), reasons.clone()));
                // Two Spanish pronouns: "dá-me-lo".
                if code == "es" {
                    for s2 in suffixes.iter().filter(|s2| s2.len() <= 3) {
                        if let Some(stem2) = stem.strip_suffix(s2) {
                            let mut r = reasons.clone();
                            r.insert(r.len() - 1, s2.to_string());
                            candidates.push((stem2.to_owned(), r));
                        }
                    }
                }
            }
        }
    }
    for (stem, reasons) in candidates {
        if let Some(mut entries) = try_stem(&stem) {
            order_entries(code, &stem, &mut entries);
            let lemma = entries[0].headword.clone();
            return Some((
                WordMatch {
                    entries,
                    lemma: Some(lemma),
                    reasons: reasons.clone(),
                },
                stem,
                reasons,
            ));
        }
    }
    None
}

/// Entries for a word of the line in a language without an analyser of its
/// own; `None` when there are none.
pub(crate) fn match_word(code: &str, text: &str, found: &Found) -> Option<WordMatch> {
    let mut entries = entries_for(code, text, found);
    if entries.is_empty() {
        // Kana with no tokeniser (a Japanese pack without its files) still
        // deserves a dictionary form.
        if text.chars().any(|c| ('\u{3040}'..='\u{30ff}').contains(&c)) {
            return super::ja::match_deinflected(text, found);
        }
        return match_affixed(code, text, found).map(|(m, _, _)| m);
    }
    order_entries(code, text, &mut entries);
    Some(WordMatch {
        entries,
        ..Default::default()
    })
}

/// A string fact of an entry ("roman").
pub(super) fn info_text<'a>(entry: &'a Entry, key: &str) -> Option<&'a str> {
    match entry.info.as_ref()?.get(key)? {
        InfoValue::One(v) => Some(v.as_str()),
        InfoValue::Many(all) => all.first().map(String::as_str),
    }
}

/// Fills one word token of a line in `code`.
fn analyse_word(code: &str, t: &mut Token, found: &Found) {
    let key = normalize::key(code, &t.text);
    let mut entries = entries_for(code, &t.text, found);
    let mut affixed = None;
    if entries.is_empty() && !t.text.chars().any(|c| ('\u{3040}'..='\u{30ff}').contains(&c)) {
        if let Some((m, stem, reasons)) = match_affixed(code, &t.text, found) {
            entries = m.entries;
            affixed = Some((stem, reasons));
        }
    } else if entries.is_empty() {
        if let Some(m) = super::ja::match_deinflected(&t.text, found) {
            entries = m.entries;
        }
    }
    if affixed.is_none() {
        order_entries(code, &t.text, &mut entries);
    }
    apply_entries(t, &entries);
    let best = entries.first();
    t.item_key = Some(match best {
        Some(e) => item_key(&e.headword, e.pos.first().map(String::as_str)),
        None => item_key(&key, None),
    });
    if let (Some((stem, reasons)), Some(e)) = (affixed, best) {
        // "학교에서": the noun, then what is attached, so the panel can say so.
        let mut parts = vec![TokenPart {
            text: stem,
            lemma: Some(e.headword.clone()),
            item_key: t.item_key.clone(),
            entry_ids: Some(entries.iter().map(|e| e.id).collect()),
            ..Default::default()
        }];
        parts.extend(reasons.into_iter().map(|r| TokenPart {
            text: r,
            label: Some("attached".into()),
            ..Default::default()
        }));
        t.parts = Some(parts);
    }
    // The written form with its marks (Russian stress, from Wiktionary's
    // canonical form) when the pack lists one for the same word.
    let marked = best.map(|e| {
        let plain = normalize::key(code, &e.headword);
        e.forms
            .iter()
            .flatten()
            .find(|f| *f != &e.headword && normalize::key(code, f) == plain)
            .unwrap_or(&e.headword)
            .as_str()
    });
    t.roman = romanize::for_word(code, &t.text, marked, best.and_then(|e| info_text(e, "roman")));
}

/// Splits each line and attaches dictionary entries, for a language whose
/// primary subtag is `code` ("" when unknown).
pub(crate) fn analyze_found_in(code: &str, lines: &[&str], found: &Found) -> Vec<Vec<Token>> {
    if super::deep::covers(code) {
        return super::deep::analyze(code, lines, found); // W62
    }
    lines
        .iter()
        .map(|line| {
            let mut tokens = split_unspaced(code, segment_words(line), found);
            for t in tokens.iter_mut().filter(|t| t.is_word) {
                analyse_word(code, t, found);
            }
            tokens
        })
        .collect()
}

pub(crate) fn analyze_found(lines: &[&str], found: &Found) -> Vec<Vec<Token>> {
    analyze_found_in("", lines, found)
}

pub fn analyze(lines: &[&str], dict: &dyn Lookup) -> Vec<Vec<Token>> {
    analyze_found(lines, &Found::new(dict))
}

/// [`analyze`] for a known language: its normalisation, particles and
/// romanisation apply.
pub fn analyze_in(lang: &str, lines: &[&str], dict: &dyn Lookup) -> Vec<Vec<Token>> {
    analyze_found_in(&primary(lang), lines, &Found::new(dict))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Entry, Info, MemoryDictionary, Sense};
    use crate::test_support::entry;

    fn texts(tokens: &[Token]) -> Vec<&str> {
        tokens.iter().map(|t| t.text.as_str()).collect()
    }

    fn check_offsets(line: &str, tokens: &[Token]) {
        let utf16: Vec<u16> = line.encode_utf16().collect();
        for t in tokens {
            assert_eq!(
                String::from_utf16(&utf16[t.start as usize..t.end as usize]).unwrap(),
                t.text
            );
        }
    }

    #[test]
    fn breaks_words_and_keeps_utf16_offsets() {
        let line = "Hé, ça va 😀 bien?";
        let tokens = segment_words(line);
        let words: Vec<_> = tokens
            .iter()
            .filter(|t| t.is_word)
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(words, ["Hé", "ça", "va", "bien"]);
        check_offsets(line, &tokens);
    }

    #[test]
    fn matches_exact_then_lower_case() {
        let dict = MemoryDictionary::new([Entry {
            id: 1,
            headword: "chat".into(),
            pos: vec!["noun".into()],
            senses: vec![Sense {
                glosses: vec!["cat".into()],
                tags: None,
            }],
            keys: vec!["chat".into(), "chats".into()],
            ..Default::default()
        }]);
        let tokens = &analyze(&["Chats noirs"], &dict)[0];
        assert_eq!(tokens[0].lemma.as_deref(), Some("chat"));
        assert_eq!(tokens[0].item_key.as_deref(), Some("chat|noun"));
        assert_eq!(tokens[2].item_key.as_deref(), Some("noirs"));
    }

    #[test]
    fn splits_scripts_without_spaces_by_dictionary_match() {
        let dict = MemoryDictionary::new([
            entry(1, "ภาษา", "noun", "language"),
            entry(2, "ไทย", "noun", "Thai"),
        ]);
        let line = "ภาษาไทย ok";
        let tokens = &analyze(&[line], &dict)[0];
        assert_eq!(texts(tokens), ["ภาษา", "ไทย", " ", "ok"]);
        assert_eq!(tokens[1].gloss.as_deref(), Some("Thai"));
        check_offsets(line, tokens);
        // With nothing known, the Unicode breaks stay.
        let empty = MemoryDictionary::default();
        let plain = &analyze(&["本日"], &empty)[0];
        assert_eq!(texts(plain), ["本", "日"]);
    }

    #[test]
    fn maximal_matching_beats_the_longest_first_word() {
        // ตากลม: the longest word from the start is ตาก (to dry), which
        // strands ล and ม; ตา (eye) + กลม (round) uses every letter.
        let dict = MemoryDictionary::new([
            entry(1, "ตาก", "verb", "dry in the sun"),
            entry(2, "ตา", "noun", "eye"),
            entry(3, "กลม", "adj", "round"),
        ]);
        let tokens = &analyze_in("th", &["ตากลม"], &dict)[0];
        assert_eq!(texts(tokens), ["ตา", "กลม"]);
        // Grapheme clusters are never cut: มาก cannot be taken out of มากิน.
        let dict = MemoryDictionary::new([
            entry(1, "มา", "verb", "come"),
            entry(2, "มาก", "adv", "very"),
            entry(3, "กิน", "verb", "eat"),
            entry(4, "ข้าว", "noun", "rice"),
        ]);
        let tokens = &analyze_in("th", &["มากินข้าว"], &dict)[0];
        assert_eq!(texts(tokens), ["มา", "กิน", "ข้าว"]);
    }

    #[test]
    fn never_cuts_a_thai_syllable() {
        // เ is written before its consonant: no word ends on it, and unknown
        // letters stay together in one piece.
        let dict = MemoryDictionary::new([entry(1, "ไป", "verb", "go"), entry(2, "เขา", "pron", "he")]);
        let tokens = &analyze_in("th", &["เขาไปเชียงใหม่"], &dict)[0];
        assert_eq!(texts(tokens), ["เขา", "ไป", "เชียงใหม่"]);
        assert!(tokens.iter().all(|t| !t.text.ends_with('เ')));
        // Tone marks stay on their letters: ไม่ is one word.
        let dict = MemoryDictionary::new([entry(1, "ไม่", "particle", "not"), entry(2, "รู้", "verb", "know")]);
        let line = "ไม่รู้";
        let tokens = &analyze_in("th", &[line], &dict)[0];
        assert_eq!(texts(tokens), ["ไม่", "รู้"]);
        check_offsets(line, tokens);
    }

    #[test]
    fn lao_and_khmer_split_the_same_way() {
        let dict = MemoryDictionary::new([entry(1, "ສະບາຍ", "adj", "well"), entry(2, "ດີ", "adj", "good")]);
        assert_eq!(texts(&analyze_in("lo", &["ສະບາຍດີ"], &dict)[0]), ["ສະບາຍ", "ດີ"]);
        let dict = MemoryDictionary::new([entry(1, "ខ្ញុំ", "pron", "I"), entry(2, "ស្រលាញ់", "verb", "love")]);
        let tokens = &analyze_in("km", &["ខ្ញុំស្រលាញ់"], &dict)[0];
        assert_eq!(texts(tokens), ["ខ្ញុំ", "ស្រលាញ់"]);
    }

    #[test]
    fn tibetan_words_span_syllables() {
        let dict = MemoryDictionary::new([entry(1, "བཀྲ་ཤིས", "intj", "good luck")]);
        let line = "བཀྲ་ཤིས་བདེ";
        let tokens = &analyze_in("bo", &[line], &dict)[0];
        assert_eq!(texts(tokens), ["བཀྲ་ཤིས", "་", "བདེ"]);
        assert_eq!(tokens[0].gloss.as_deref(), Some("good luck"));
        assert!(!tokens[1].is_word);
        check_offsets(line, tokens);
    }

    #[test]
    fn looks_words_up_under_their_normalised_key() {
        // The pack lists the key of each form; the line has vowel marks,
        // a stretched letter or a stress mark.
        let mut kitab = entry(1, "كتاب", "noun", "book");
        kitab.info = Some(Info(vec![("roman".into(), InfoValue::One("kitāb".into()))]));
        let dict = MemoryDictionary::new([
            kitab,
            entry(2, "слово", "noun", "word"),
            entry(3, "елка", "noun", "fir tree"),
        ]);
        let tokens = &analyze_in("ar", &["كِتَـابٌ"], &dict)[0];
        assert_eq!(tokens[0].gloss.as_deref(), Some("book"));
        assert_eq!(tokens[0].roman.as_deref(), Some("kitāb"));
        let tokens = &analyze_in("ru", &["Сло\u{0301}во ёлка"], &dict)[0];
        assert_eq!(tokens[0].gloss.as_deref(), Some("word"));
        // The line's own stress mark is kept in the romanisation.
        assert_eq!(tokens[0].roman.as_deref(), Some("Slóvo"));
        assert_eq!(tokens[2].gloss.as_deref(), Some("fir tree"));
        // Unknown words are known by their key, so the same word with and
        // without marks is one item.
        let empty = MemoryDictionary::default();
        let a = &analyze_in("ar", &["مَدْرَسَة"], &empty)[0][0];
        let b = &analyze_in("ar", &["مدرسة"], &empty)[0][0];
        assert_eq!(a.item_key, b.item_key);
    }

    #[test]
    fn finds_words_behind_attached_particles() {
        let dict = MemoryDictionary::new([
            entry(1, "학교", "noun", "school"),
            entry(2, "كتاب", "noun", "book"),
            entry(3, "مدرسة", "noun", "school"),
            entry(4, "בית", "noun", "house"),
            Entry {
                keys: vec!["dar".into(), "da".into()],
                ..entry(5, "dar", "verb", "give")
            },
        ]);
        let t = &analyze_in("ko", &["학교에서"], &dict)[0][0];
        assert_eq!(t.lemma.as_deref(), Some("학교"));
        let parts = t.parts.as_ref().unwrap();
        assert_eq!((parts[0].text.as_str(), parts[1].text.as_str()), ("학교", "에서"));
        assert_eq!(t.roman.as_deref(), Some("hakgyoeseo"));
        let t = &analyze_in("ar", &["والكتاب"], &dict)[0][0];
        assert_eq!(t.lemma.as_deref(), Some("كتاب"));
        let t = &analyze_in("ar", &["مدرستها"], &dict)[0][0];
        assert_eq!(t.lemma.as_deref(), Some("مدرسة"));
        let t = &analyze_in("he", &["בבית"], &dict)[0][0];
        assert_eq!(t.lemma.as_deref(), Some("בית"));
        let t = &analyze_in("es", &["dámelo"], &dict)[0][0];
        assert_eq!(t.lemma.as_deref(), Some("dar"));
        // A word the dictionary has as it is is not taken apart.
        let t = &analyze_in("ko", &["학교"], &dict)[0][0];
        assert!(t.parts.is_none());
    }

    #[test]
    fn romanises_words_without_a_dictionary_entry_from_their_letters() {
        let empty = MemoryDictionary::default();
        let tokens = &analyze_in("ru", &["Привет, мир!"], &empty)[0];
        assert_eq!(tokens[0].roman.as_deref(), Some("Privet"));
        assert_eq!(tokens[3].roman.as_deref(), Some("mir"));
        let tokens = &analyze_in("ko", &["감사합니다"], &empty)[0];
        assert_eq!(tokens[0].roman.as_deref(), Some("gamsahamnida"));
        // Latin script needs none; nor does a Latin word in a Russian line.
        assert!(analyze_in("es", &["hola"], &empty)[0][0].roman.is_none());
        assert!(analyze_in("ru", &["OK"], &empty)[0][0].roman.is_none());
    }

    #[test]
    fn prefers_words_to_names_and_the_word_itself_when_frequency_cannot_tell() {
        let mut quran = entry(1, "الكتاب", "name", "the Quran");
        quran.freq = Some(50);
        let mut kitab = entry(2, "كتاب", "noun", "book");
        kitab.keys.push("الكتاب".into());
        kitab.freq = Some(400);
        let dict = MemoryDictionary::new([quran, kitab]);
        let t = &analyze_in("ar", &["الكتاب"], &dict)[0][0];
        assert_eq!(t.gloss.as_deref(), Some("book"));
        // Thai has no frequency list: ดี is "good" itself, not a word that lists it as a form.
        let mut sawatdi = entry(1, "สวัสดี", "noun", "goodness");
        sawatdi.keys.push("ดี".into());
        let dict = MemoryDictionary::new([sawatdi, entry(2, "ดี", "adj", "good")]);
        let t = &analyze_in("th", &["ดี"], &dict)[0][0];
        assert_eq!(t.gloss.as_deref(), Some("good"));
    }

    #[test]
    fn takes_off_french_and_italian_elision() {
        let dict = MemoryDictionary::new([
            entry(1, "école", "noun", "school"),
            entry(2, "amico", "noun", "friend"),
        ]);
        let line = &analyze_in("fr", &["Il va à l’école."], &dict)[0];
        let t = line.iter().find(|t| t.text.contains("école")).unwrap();
        // W62 (LANG-68): in French the article is a word of its own.
        assert_eq!((t.text.as_str(), t.gloss.as_deref()), ("école", Some("school")));
        assert!(line.iter().any(|t| t.text == "l’" && t.is_word));
        // W75 (LANG-62): and in Italian.
        let t = &analyze_in("it", &["dell'amico"], &dict)[0];
        assert_eq!((t[0].text.as_str(), t[1].gloss.as_deref()), ("dell'", Some("friend")));
    }

    #[test]
    fn knows_right_to_left_languages() {
        assert!(right_to_left("ar") && right_to_left("he-IL") && right_to_left("fa") && right_to_left("ur"));
        assert!(!right_to_left("ru") && !right_to_left("th") && !right_to_left(""));
    }
}
