//! Chinese: a statistical segmentation checked against the dictionary, with
//! pinyin written the way learners read it.

use super::support::Features;
use super::{LanguageSupport, Token, WordMatch, apply_entries, item_key};
use crate::dict::{Entry, Found, Lookup};
use crate::text::{cut_point, has_letter, is_space};
use crate::tokenizer::Tokenizer;
use std::rc::Rc;
use unicode_script::{Script, UnicodeScript};

/// Chinese support: see the module documentation.
pub(crate) struct Chinese;

impl LanguageSupport for Chinese {
    fn name(&self) -> &'static str {
        "zh"
    }

    fn features(&self) -> Features {
        Features {
            tokenizer: "lindera-jieba",
            reading_kind: Some("pinyin"),
            has_lemmas: false,
            has_compounds: false,
            spaced: false,
        }
    }

    fn needs_tokenizer(&self) -> bool {
        true
    }

    fn analyze(
        &self,
        lines: &[&str],
        tokenizer: Option<&Tokenizer>,
        found: &Found,
    ) -> Vec<Vec<Token>> {
        let Some(tokenizer) = tokenizer else {
            return super::generic::analyze_found(lines, found);
        };
        lines
            .iter()
            .map(|line| {
                let mut tokens = analyze_line(line, tokenizer.segment(line), found);
                // W57 (LANG-61): characters with several readings read by the words around them.
                super::tagger::chinese(&mut tokens, found);
                tokens
            })
            .collect()
    }

    fn match_word(&self, text: &str, _: bool, found: &Found) -> Option<WordMatch> {
        if !has_han(text) {
            return None;
        }
        let entries = rank(&found.get(text));
        let lemma = entries.first()?.headword.clone();
        Some(WordMatch {
            entries,
            // The Simplified form, for Traditional text.
            lemma: Some(lemma),
            reasons: Vec::new(),
        })
    }

    fn entry_item_key(&self, entry: &Entry) -> String {
        item_key(&entry.headword, None)
    }

    fn display_reading(&self, entry: &Entry) -> Option<String> {
        entry
            .reading
            .as_deref()
            .filter(|r| !r.is_empty())
            .map(pinyin_marks)
    }

    /// Joined words of at least three characters (a chengyu, 不好意思). Two
    /// characters across a word boundary are too often a dictionary word by
    /// accident.
    fn accepts_expression(&self, _: &Entry, tokens: &[&Token]) -> bool {
        let text: String = tokens.iter().map(|t| t.text.as_str()).collect();
        text.chars().count() >= 3 && text.chars().all(|c| c.script() == Script::Han)
    }

    /// Idioms the segmenter kept as one word are expressions too (LANG-56),
    /// and the tones as said in the line (LANG-53).
    fn finish_line(&self, tokens: &mut [Token], found: &Found) {
        for t in tokens.iter_mut() {
            if t.expression.is_none() && matches!(t.pos.as_deref(), Some("idiom" | "proverb")) {
                t.expression = idiom_expression(t);
            }
        }
        super::tones::apply(tokens, &|c| own_tone(c, found));
    }
}

/// A chengyu or proverb written as one word, as an expression of its own,
/// so the line marks it and a card saves it as one (LANG-56).
fn idiom_expression(t: &Token) -> Option<super::Expression> {
    Some(super::Expression {
        start: t.start,
        end: t.end,
        text: t.text.clone(),
        lemma: t.lemma.clone().unwrap_or_else(|| t.text.clone()),
        reading: t.reading.clone(),
        entry_ids: t.entry_ids.clone()?,
        gloss: t.gloss.clone().unwrap_or_default(),
        item_key: t.item_key.clone()?,
    })
}

/// The tone a character has on its own, for syllables a word writes as neutral
/// (一个 "yi1 ge5": 个 is gè). Entries read in the neutral tone or as a surname
/// are left out, and so are entries that only point elsewhere ("used in 自个儿",
/// "variant of 个") unless nothing else is left. Of the most frequent entries,
/// the tone most of them share wins: entries of one character often share a
/// frequency, and 个's rare gě comes first in CC-CEDICT.
fn own_tone(c: char, found: &Found) -> Option<u8> {
    let entries = found.get(c.encode_utf8(&mut [0; 4]));
    let pointer = |e: &Entry| {
        e.senses.iter().all(|s| {
            s.glosses.iter().all(|g| {
                let g = g.trim_start_matches('(');
                g.starts_with("used in ") || g.contains("variant of ")
            })
        })
    };
    let mut readings: Vec<(bool, u32, u8)> = entries
        .iter()
        .filter_map(|e| {
            let reading = e.reading.as_deref()?;
            if reading.starts_with(|c: char| c.is_ascii_uppercase()) {
                return None; // a surname's reading
            }
            let (_, tone) = super::tones::syllable_tone(reading.trim())?;
            (tone != 5).then_some((pointer(e), e.freq.unwrap_or(u32::MAX), tone))
        })
        .collect();
    if readings.iter().any(|(pointer, ..)| !pointer) {
        readings.retain(|(pointer, ..)| !pointer);
    }
    let best = readings.iter().map(|(_, freq, _)| *freq).min()?;
    let mut counts = [0usize; 5];
    for (_, freq, tone) in &readings {
        if *freq == best {
            counts[*tone as usize] += 1;
        }
    }
    // The first tone with the highest count; ties keep the lower tone.
    (1..5)
        .max_by_key(|&t| (counts[t], std::cmp::Reverse(t)))
        .map(|t| t as u8)
}

/// The longest dictionary word the re-split looks for, in characters.
const MAX_WORD: usize = 6;

fn has_han(s: &str) -> bool {
    s.chars().any(|c| c.script() == Script::Han)
}

fn marked(vowel: char, tone: usize) -> Option<char> {
    let row = match vowel {
        'a' => ['ā', 'á', 'ǎ', 'à'],
        'e' => ['ē', 'é', 'ě', 'è'],
        'i' => ['ī', 'í', 'ǐ', 'ì'],
        'o' => ['ō', 'ó', 'ǒ', 'ò'],
        'u' => ['ū', 'ú', 'ǔ', 'ù'],
        'ü' => ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
        _ => return None,
    };
    row.get(tone.wrapping_sub(1)).copied()
}

fn mark_syllable(syllable: &str) -> Option<String> {
    let tone = syllable
        .chars()
        .next_back()?
        .to_digit(10)
        .filter(|t| (1..=5).contains(t))? as usize;
    let letters = &syllable[..syllable.len() - 1];
    if letters.is_empty()
        || !letters
            .chars()
            .all(|c| c.is_ascii_alphabetic() || c == 'ü' || c == ':')
    {
        return None;
    }
    let body: Vec<char> = letters
        .replace("u:", "ü")
        .replace('v', "ü")
        .chars()
        .collect();
    if tone == 5 {
        return Some(body.iter().collect());
    }
    let lower: Vec<char> = body
        .iter()
        .map(|c| c.to_lowercase().next().unwrap_or(*c))
        .collect();
    // The mark goes on a or e if present, on the o of "ou", otherwise on the
    // last vowel.
    let at = lower
        .iter()
        .position(|c| matches!(c, 'a' | 'e'))
        .or_else(|| lower.windows(2).position(|w| w == ['o', 'u']))
        .or_else(|| {
            lower
                .iter()
                .rposition(|c| matches!(c, 'i' | 'o' | 'u' | 'ü'))
        });
    // A syllable without a vowel ("m2", "ng4") has nowhere to carry a mark.
    let Some(at) = at else {
        return Some(body.iter().collect());
    };
    let mark = marked(lower[at], tone)?;
    let mut out: Vec<char> = body.clone();
    out[at] = if body[at] == lower[at] {
        mark
    } else {
        mark.to_uppercase().next().unwrap_or(mark)
    };
    Some(out.into_iter().collect())
}

/// Converts numbered pinyin ("shang4 ban1", "lu:4") to tone marks
/// ("shàng bān", "lǜ").
pub fn pinyin_marks(numbered: &str) -> String {
    // Syllables are separated by runs of white space.
    let mut syllables = vec![String::new()];
    let mut in_gap = false;
    for c in numbered.chars() {
        if is_space(c) {
            in_gap = true;
            continue;
        }
        if std::mem::take(&mut in_gap) {
            syllables.push(String::new());
        }
        syllables.last_mut().unwrap().push(c);
    }
    if in_gap {
        syllables.push(String::new());
    }
    syllables
        .iter()
        .map(|s| mark_syllable(s).unwrap_or_else(|| s.clone()))
        .collect::<Vec<_>>()
        .join(" ")
}

fn starts_with_word(text: &str, word: &str) -> bool {
    text.strip_prefix(word).is_some_and(|rest| {
        !rest
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

/// Surnames, variant spellings and rare readings should lose to the everyday
/// meaning.
pub(super) fn rank(entries: &[Rc<Entry>]) -> Vec<Rc<Entry>> {
    const MINOR: &[&str] = &[
        "surname",
        "variant of",
        "old variant of",
        "erhua variant of",
        "used in",
    ];
    const MARKED: &[&str] = &[
        "(loanword)",
        "(dialect)",
        "(archaic)",
        "(old)",
        "(literary)",
        "(Tw)",
        "(Cantonese)",
    ];
    let score = |e: &Entry| {
        let gloss = e
            .senses
            .first()
            .and_then(|s| s.glosses.first())
            .map_or("", String::as_str);
        let reading = e.reading.as_deref().unwrap_or("");
        let mut s = 0.0;
        if MINOR.iter().any(|m| starts_with_word(gloss, m)) {
            s -= 3.0;
        }
        if reading.starts_with(|c: char| c.is_ascii_uppercase()) {
            s -= 2.0;
        }
        if reading.ends_with('5') {
            s += 1.0; // neutral-tone readings are usually the common particle
        }
        if MARKED.iter().any(|m| gloss.starts_with(m)) {
            s -= 2.0;
        }
        if e.is_common() {
            s += 2.0;
        }
        // A frequency rank, when the pack has one, is the best sign of the
        // everyday word: up to 3 for the most common. Without one, a longer
        // entry is the best available sign.
        if let Some(rank) = e.freq {
            s += (6.0 - f64::from(rank.max(1)).log10()).max(0.0) * 0.5;
        }
        s + e.senses.len().min(6) as f64 * 0.4
    };
    let mut scored: Vec<(f64, &Rc<Entry>)> = entries.iter().map(|e| (score(e), e)).collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    scored.into_iter().map(|(_, e)| e.clone()).collect()
}

/// CC-CEDICT writes the pinyin of proper nouns with a capital (北京
/// "Bei3 jing1", 微软 "Wei1 ruan3"), so a word of two or more characters
/// whose best entry is read that way is a name (KNOW-18). Languages, dialects
/// and nationalities are capitalised too (中文 "Zhong1 wen2", 中国人) but are
/// vocabulary to learn, so they are not names. Single characters are never
/// taken for names: 王 is "king" far more often than the surname.
fn is_name(text: &str, best: &Entry) -> bool {
    // Not "people": 北京 is "capital of the People's Republic of China".
    const LANGUAGE: &[&str] = &["language", "dialect"];
    let capitalised = best
        .reading
        .as_deref()
        .is_some_and(|r| r.starts_with(|c: char| c.is_ascii_uppercase()));
    let gloss = best
        .senses
        .first()
        .and_then(|s| s.glosses.first())
        .map_or("", String::as_str)
        .to_lowercase();
    capitalised
        && text.chars().count() >= 2
        && !LANGUAGE.iter().any(|w| gloss.contains(w))
        && !text.ends_with('人')
}

/// Breaks a string the dictionary does not know into the longest pieces it
/// does know.
fn longest_match(text: &[char], known: impl Fn(&str) -> bool) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < text.len() {
        let mut len = (text.len() - i).min(MAX_WORD);
        while len > 1 && !known(&text[i..i + len].iter().collect::<String>()) {
            len -= 1;
        }
        out.push(text[i..i + len].iter().collect());
        i += len;
    }
    out
}

fn analyze_line(line: &str, proposed: Vec<String>, found: &Found) -> Vec<Token> {
    let mut tokens: Vec<Token> = Vec::new();
    // `cursor` is a byte offset, `cursor16` the same place in UTF-16 units.
    let (mut cursor, mut cursor16) = (0, 0);
    // Only segments with a Chinese character are looked up: a Latin word in
    // a Chinese line ("P" in "P波") is a word, but CC-CEDICT's entry for the
    // bare letter is not what it means there.
    let mut push = |text: &str, is_word: bool, in_dictionary: bool| {
        let start = line[cursor..].find(text).map_or(cursor, |at| cursor + at);
        if start > cursor {
            let gap = Token::new(&line[cursor..start], cursor16, false);
            cursor16 = gap.end;
            tokens.push(gap);
        }
        let mut token = Token::new(text, cursor16, is_word);
        if is_word {
            let ranked = if in_dictionary {
                rank(&found.get(text))
            } else {
                Vec::new()
            };
            apply_entries(&mut token, &ranked);
            if ranked.first().is_some_and(|e| is_name(text, e)) {
                token.pos = Some("name".into());
            }
            if let Some(reading) = ranked
                .first()
                .and_then(|e| e.reading.as_deref())
                .filter(|r| !r.is_empty())
            {
                token.reading = Some(pinyin_marks(reading));
            }
            token.item_key = Some(item_key(token.lemma.as_deref().unwrap_or(text), None));
        }
        cursor16 = token.end;
        cursor = cut_point(line, start + text.len());
        tokens.push(token);
    };
    // Words the dictionary knows as proposed, the rest re-split. The flag
    // marks single characters the segmenter proposed as such.
    let mut words: Vec<(String, bool)> = Vec::new();
    for s in proposed.iter().filter(|s| !s.is_empty()) {
        let chars: Vec<char> = s.chars().collect();
        if !has_han(s) || (chars.len() <= MAX_WORD && found.has(s)) {
            words.push((s.clone(), chars.len() == 1 && has_han(s)));
        } else {
            words.extend(
                longest_match(&chars, |x| found.has(x))
                    .into_iter()
                    .map(|w| (w, false)),
            );
        }
    }
    // The segmenter sometimes breaks a common word into single characters
    // (正 + 在, 中 + 文); runs of them are joined again where the dictionary
    // knows the result. Pieces of a re-split stay apart (想去 was split for a
    // reason), and so does a negation, which is a word of its own far more
    // often than CC-CEDICT's 不想 ("unexpectedly") suggests.
    let joinable = |x: &str| found.has(x) && !x.starts_with(['不', '没']);
    let mut pieces: Vec<String> = Vec::with_capacity(words.len());
    let mut i = 0;
    while i < words.len() {
        if !words[i].1 {
            pieces.push(words[i].0.clone());
            i += 1;
            continue;
        }
        let run_end = (i..words.len())
            .find(|k| !words[*k].1)
            .unwrap_or(words.len());
        let run: Vec<char> = words[i..run_end]
            .iter()
            .flat_map(|(w, _)| w.chars())
            .collect();
        pieces.extend(longest_match(&run, joinable));
        i = run_end;
    }
    // W61: cuts in the wrong place, doubled words, erhua.
    for w in super::zh_words::mend(pieces, found) {
        push(&w, has_han(&w) || has_letter(&w), has_han(&w));
    }
    if cursor < line.len() {
        tokens.push(Token::new(&line[cursor..], cursor16, false));
    }
    super::zh_words::link(&mut tokens, found);
    tokens
}

/// `segment` proposes a segmentation (Lindera with a jieba dictionary in the
/// app). Proposed words the dictionary does not contain are re-split by
/// longest match, which repairs the statistical segmenter's typical errors
/// (想去 → 想 + 去).
pub fn analyze(
    lines: &[&str],
    segment: &dyn Fn(&str) -> Vec<String>,
    dict: &dyn Lookup,
) -> Vec<Vec<Token>> {
    let found = Found::new(dict);
    lines
        .iter()
        .map(|line| {
            let mut tokens = analyze_line(line, segment(line), &found);
            // W57 (LANG-61): characters with several readings read by the words around them.
            super::tagger::chinese(&mut tokens, &found);
            tokens
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{MemoryDictionary, Sense};
    use crate::test_support::{entry, fixtures};

    fn dict() -> MemoryDictionary {
        let read = |id, headword: &str, pos: &str, gloss: &str, reading: &str| Entry {
            reading: Some(reading.into()),
            ..entry(id, headword, pos, gloss)
        };
        let both = |e: Entry, traditional: &str| Entry {
            forms: Some(vec![traditional.into()]),
            keys: vec![e.headword.clone(), traditional.into()],
            ..e
        };
        MemoryDictionary::new([
            read(1, "我", "pron", "I", "wo3"),
            read(2, "今天", "noun", "today", "jin1 tian1"),
            read(3, "不", "adv", "not", "bu4"),
            read(4, "想", "verb", "to want", "xiang3"),
            read(5, "去", "verb", "to go", "qu4"),
            read(6, "上班", "verb", "to go to work", "shang4 ban1"),
            read(7, "本", "measure", "measure word for books", "ben3"),
            both(read(8, "书", "noun", "book", "shu1"), "書"),
            read(9, "的", "particle", "of", "de5"),
            read(10, "的", "noun", "aim", "di4"),
            both(read(11, "问题", "noun", "question", "wen4 ti2"), "問題"),
        ])
    }

    #[test]
    fn a_character_has_the_tone_most_of_its_entries_give() {
        // CC-CEDICT's 个: a rare gě first, then gè twice, all at one frequency.
        let ge = |id, reading: &str, gloss: &str| Entry {
            reading: Some(reading.into()),
            freq: Some(37),
            ..entry(id, "个", "noun", gloss)
        };
        let dict = MemoryDictionary::new([
            ge(1, "ge3", "used in 自个儿 (zì gě r)"),
            ge(
                2,
                "ge4",
                "(classifier used before a noun that has no specific classifier)",
            ),
            ge(3, "ge4", "variant of 个 (gè)"),
            ge(4, "ge5", "neutral"),
        ]);
        let found = Found::new(&dict);
        assert_eq!(own_tone('个', &found), Some(4));
        // Only pointers left: they still count.
        let dict = MemoryDictionary::new([ge(1, "ge3", "used in 自个儿 (zì gě r)")]);
        assert_eq!(own_tone('个', &Found::new(&dict)), Some(3));
        let dict = MemoryDictionary::new([ge(1, "ge5", "neutral")]);
        assert_eq!(own_tone('个', &Found::new(&dict)), None);
    }

    fn segment(line: &str) -> Vec<String> {
        fixtures()["zh"][line]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_str().unwrap().to_owned())
            .collect()
    }

    fn run(line: &str) -> Vec<Token> {
        analyze(&[line], &segment, &dict()).remove(0)
    }

    #[test]
    fn leaves_latin_words_out_of_the_dictionary() {
        let dict = MemoryDictionary::new([
            entry(1, "P", "noun", "femme"),
            entry(2, "波", "noun", "wave"),
        ]);
        let tokens = analyze(&["P波"], &|_| vec!["P".into(), "波".into()], &dict).remove(0);
        assert!(tokens[0].is_word);
        assert_eq!(tokens[0].entry_ids, None);
        assert_eq!(tokens[0].item_key.as_deref(), Some("P"));
        assert_eq!(tokens[1].entry_ids, Some(vec![2]));
    }

    #[test]
    fn re_splits_segments_the_dictionary_does_not_know() {
        let tokens = run("我今天不想去上班。");
        assert_eq!(
            tokens.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(),
            ["我", "今天", "不", "想", "去", "上班", "。"]
        );
        assert_eq!(tokens[5].reading.as_deref(), Some("shàng bān"));
        assert!(!tokens[6].is_word);
    }

    #[test]
    fn maps_traditional_text_to_the_same_item_as_simplified() {
        let wenti = run("這個問題我們已經討論過很多次了。")
            .into_iter()
            .find(|t| t.text == "問題")
            .unwrap();
        assert_eq!(wenti.lemma.as_deref(), Some("问题"));
        assert_eq!(wenti.item_key.as_deref(), Some("问题"));
    }

    #[test]
    fn prefers_the_everyday_reading_of_a_character_with_several() {
        let sense = |g: &str| Sense {
            glosses: vec![g.into()],
            tags: None,
        };
        let dict = MemoryDictionary::new([
            Entry {
                reading: Some("da2".into()),
                pos: vec![],
                ..entry(1, "打", "", "(loanword) dozen")
            },
            Entry {
                reading: Some("da3".into()),
                pos: vec![],
                senses: vec![
                    sense("to hit"),
                    sense("to fight"),
                    sense("to make (a call)"),
                ],
                ..entry(2, "打", "", "to hit")
            },
        ]);
        let tokens = analyze(&["打"], &|_| vec!["打".to_owned()], &dict).remove(0);
        assert_eq!(
            (tokens[0].reading.as_deref(), tokens[0].gloss.as_deref()),
            (Some("dǎ"), Some("to hit"))
        );
        assert_eq!(tokens[0].pos, None);
    }

    #[test]
    fn joins_single_characters_the_segmenter_split_apart() {
        let dict = MemoryDictionary::new([
            entry(1, "正在", "adv", "in the process of"),
            entry(2, "打", "verb", "to hit"),
            entry(3, "正", "adj", "straight"),
            entry(4, "在", "prep", "at"),
        ]);
        let split = |_: &str| vec!["正".into(), "在".into(), "打".into(), "。".into()];
        let tokens = analyze(&["正在打。"], &split, &dict).remove(0);
        assert_eq!(
            tokens.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(),
            ["正在", "打", "。"]
        );
        assert!(!tokens[2].is_word);
    }

    #[test]
    fn a_frequency_rank_outweighs_entry_length() {
        let sense = |g: &str| Sense {
            glosses: vec![g.into()],
            tags: None,
        };
        let dict = MemoryDictionary::new([
            Entry {
                reading: Some("zhao2".into()),
                senses: vec![
                    sense("to touch"),
                    sense("to feel"),
                    sense("to burn"),
                    sense("to fall asleep"),
                ],
                ..entry(1, "着", "", "to touch")
            },
            Entry {
                reading: Some("zhe5".into()),
                freq: Some(20),
                ..entry(2, "着", "", "aspect particle")
            },
        ]);
        let tokens = analyze(&["着"], &|_| vec!["着".to_owned()], &dict).remove(0);
        assert_eq!(tokens[0].gloss.as_deref(), Some("aspect particle"));
    }

    #[test]
    fn takes_capitalised_multi_character_words_for_names() {
        let read = |id, headword: &str, gloss: &str, reading: &str| Entry {
            reading: Some(reading.into()),
            pos: vec![],
            ..entry(id, headword, "", gloss)
        };
        let dict = MemoryDictionary::new([
            read(
                1,
                "北京",
                "Beijing, capital of the People's Republic of China",
                "Bei3 jing1",
            ),
            read(2, "中文", "Chinese language", "Zhong1 wen2"),
            read(3, "王", "king", "wang2"),
            read(4, "王", "surname Wang", "Wang2"),
            read(5, "去", "to go", "qu4"),
            read(6, "中国人", "Chinese person", "Zhong1 guo2 ren2"),
        ]);
        let words = ["王", "去", "北京", "说", "中文", "中国人"];
        let tokens = analyze(
            &["王去北京说中文中国人"],
            &|_| words.map(String::from).to_vec(),
            &dict,
        )
        .remove(0);
        let names: Vec<&str> = tokens
            .iter()
            .filter(|t| t.pos.as_deref() == Some("name"))
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(names, ["北京"]);
        let classes = crate::knowledge::ignore::classify_line(&tokens);
        assert_eq!(classes[2], Some(crate::knowledge::AutoIgnore::Name));
    }

    #[test]
    fn writes_pinyin_with_tone_marks() {
        assert_eq!(pinyin_marks("shang4 ban1"), "shàng bān");
        assert_eq!(pinyin_marks("lu:4 se4"), "lǜ sè");
        assert_eq!(
            pinyin_marks("gou3 de5 liu2 xue2 Zhong1 guo2"),
            "gǒu de liú xué Zhōng guó"
        );
        assert_eq!(pinyin_marks("hui4 gui1 er2"), "huì guī ér");
        assert_eq!(pinyin_marks("A1 Q5 r5 xx5 m2 nu:3"), "Ā Q r xx m nǚ");
    }
}
