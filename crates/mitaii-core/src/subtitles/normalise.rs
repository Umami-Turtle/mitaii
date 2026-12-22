//! Line normalisation (SUB-73): sentences broken across cues joined again,
//! over-long cues split at clause boundaries with proportional timing, and
//! Japanese and Chinese files that put spaces between phrases tidied.
//!
//! Like the cleanup ([`super::cleanup`]) it is a view: it returns new cues
//! and never changes the file's own, so turning a rule off brings the lines
//! back as they were. Every rule is switchable on its own, and each is
//! careful: a join needs a sure sign that the sentence goes on (a comma, a
//! lower-case start, a pair of ellipses), never only a missing full stop.
//!
//! Measured on real tracks (docs/architecture.md, "Fixing, exporting and
//! tidying lines"): the rules change only lines that were broken, and tracks
//! without punctuation (speech recognition) are left as they are, as no
//! sentence end can be told there.

use super::{Cue, tidy_space};
use serde::{Deserialize, Serialize};

/// Which rules to apply. All off leaves the cues as they are.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NormaliseOptions {
    /// Join a line broken mid-sentence with the cue after it.
    pub join_broken: bool,
    /// Split cues too long to read at a sentence or clause boundary.
    pub split_long: bool,
    /// Tidy spaces between Japanese or Chinese phrases.
    pub cjk_spaces: bool,
}

impl NormaliseOptions {
    pub fn any(&self) -> bool {
        self.join_broken || self.split_long || self.cjk_spaces
    }
}

/// What the rules did, for measuring them on real tracks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormaliseReport {
    /// Cues joined into the one before them.
    pub joined: usize,
    /// Cues split (each split makes one more cue).
    pub split: usize,
    /// Spaces between Japanese or Chinese characters changed or removed.
    pub spaces: usize,
    /// The track has (almost) no sentence punctuation, so no join was tried.
    pub unpunctuated: bool,
}

/// Longest joined or kept line, in characters without spaces.
const MAX_LATIN: usize = 100;
const MAX_CJK: usize = 40;
/// A joined cue lasts at most this long.
const MAX_JOINED_MS: i64 = 10_000;
/// Cues further apart than this are not one sentence.
const MAX_GAP_MS: i64 = 1_500;
/// Share of cues that must end in sentence punctuation for joins to be tried.
const PUNCTUATED_SHARE: f64 = 0.15;
/// Share of the spaces between CJK characters above which a file is spaced
/// word by word, and the spaces only get in the way.
const SPACED_OUT_SHARE: f64 = 0.35;

/// Han, kana and the CJK punctuation and symbols: characters of a Japanese or
/// Chinese text (Korean puts spaces between words, so Hangul is not here).
pub fn is_cjk(c: char) -> bool {
    matches!(c,
        '\u{3000}'..='\u{303F}' // CJK symbols and punctuation
        | '\u{3040}'..='\u{30FF}' // hiragana, katakana
        | '\u{31F0}'..='\u{31FF}'
        | '\u{3400}'..='\u{4DBF}'
        | '\u{4E00}'..='\u{9FFF}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{FF00}'..='\u{FF60}' // full-width forms
        | '\u{FF61}'..='\u{FF9F}' // half-width katakana
        | '\u{20000}'..='\u{2FA1F}')
}

/// A CJK letter (not punctuation or a space).
fn is_cjk_letter(c: char) -> bool {
    is_cjk(c) && c.is_alphanumeric()
}

/// Whether a text is mostly Japanese or Chinese.
fn cjk_text(text: &str) -> bool {
    let cjk = text.chars().filter(|&c| is_cjk_letter(c)).count();
    let latin = text.chars().filter(|&c| c.is_alphabetic() && !is_cjk(c)).count();
    cjk > 0 && cjk >= latin
}

/// Characters that count towards a line's length: everything but spaces.
fn length(text: &str) -> usize {
    text.chars().filter(|c| !c.is_whitespace()).count()
}

fn max_len(text: &str) -> usize {
    if cjk_text(text) { MAX_CJK } else { MAX_LATIN }
}

const SENTENCE_END: [char; 8] = ['.', '!', '?', '…', '。', '！', '？', '‼'];
const CLAUSE_END: [char; 10] = [',', ';', ':', '、', '，', '；', '：', '—', '–', '‥'];
/// Closing quotes and brackets that may follow a sentence's last mark.
const CLOSERS: [char; 10] = ['"', '\'', '»', '«', '“', '”', '’', ')', '」', '』'];

fn last_mark(text: &str) -> Option<char> {
    text.trim_end().chars().rev().find(|c| !CLOSERS.contains(c))
}

/// A line that only names a sound or has no letters: never joined or split.
fn no_speech(text: &str) -> bool {
    !text.chars().any(char::is_alphanumeric)
        || text.trim().starts_with(['[', '(', '（', '［', '【', '♪', '♫'])
}

/// Two speakers in one cue ("- Hi.\n- Hey."): the dashes say whose line is whose.
fn has_dialogue_dash(text: &str) -> bool {
    text.lines().any(|l| l.trim_start().starts_with(['-', '–', '—']))
}

fn ends_with_ellipsis(text: &str) -> bool {
    let t = text.trim_end();
    t.ends_with("...") || t.ends_with('…') || t.ends_with('‥')
}

fn starts_with_ellipsis(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with("...") || t.starts_with('…') || t.starts_with('‥')
}

fn strip_ellipsis_end(text: &str) -> &str {
    text.trim_end().trim_end_matches(['.', '…', '‥']).trim_end()
}

fn strip_ellipsis_start(text: &str) -> &str {
    text.trim_start().trim_start_matches(['.', '…', '‥']).trim_start()
}

/// Whether `next` carries on the sentence `prev` broke off, and how to join them.
fn continues(prev: &Cue, next: &Cue) -> Option<Join> {
    // Signs and songs are laid out by the file, not broken sentences (W63, SUB-23).
    if prev.speaker != next.speaker || prev.style != next.style || prev.role.is_some() || next.role.is_some() {
        return None;
    }
    let gap = next.start_ms - prev.end_ms;
    if !(-100..=MAX_GAP_MS).contains(&gap) || next.start_ms < prev.start_ms {
        return None;
    }
    if no_speech(&prev.text) || no_speech(&next.text) || has_dialogue_dash(&prev.text) || has_dialogue_dash(&next.text) {
        return None;
    }
    let cjk = cjk_text(&prev.text) || cjk_text(&next.text);
    // "I think..." + "...we should go": the writer marked it.
    if ends_with_ellipsis(&prev.text) && starts_with_ellipsis(&next.text) {
        return Some(Join { cjk, ellipses: true });
    }
    let last = last_mark(&prev.text)?;
    if cjk {
        // Japanese and Chinese lines often end without any mark, so only a
        // comma says for sure that the sentence goes on.
        return matches!(last, '、' | '，' | ',').then_some(Join { cjk, ellipses: false });
    }
    if SENTENCE_END.contains(&last) || matches!(last, ':' | ';' | '"' | '»' | '“' | '”') {
        return None;
    }
    let first = next.text.trim_start().chars().find(|c| c.is_alphanumeric())?;
    // A comma, or a lower-case start: the same sentence. A capital after no mark
    // may be a German noun or a new sentence; that is left alone.
    (last == ',' || first.is_lowercase()).then_some(Join { cjk, ellipses: false })
}

struct Join {
    cjk: bool,
    ellipses: bool,
}

fn joined_text(prev: &str, next: &str, join: &Join) -> String {
    let (a, b) = if join.ellipses { (strip_ellipsis_end(prev), strip_ellipsis_start(next)) } else { (prev.trim_end(), next.trim_start()) };
    if join.cjk {
        let a = a.replace('\n', "");
        let b = b.replace('\n', "");
        // A pause written on both sides ("看到……" "……那个") stays one pause.
        if join.ellipses {
            return format!("{a}……{b}");
        }
        // Japanese and Chinese join without a space; a Latin word on either side keeps one.
        let space = a.chars().last().is_some_and(|c| !is_cjk(c) && c.is_alphanumeric()) && b.chars().next().is_some_and(|c| !is_cjk(c) && c.is_alphanumeric());
        format!("{a}{}{b}", if space { " " } else { "" })
    } else {
        tidy_space(&format!("{} {}", a.replace('\n', " "), b.replace('\n', " ")))
    }
}

/// Whether most cues end a sentence somewhere: without that, nothing tells a
/// broken line from a whole one (speech recognition writes no marks at all).
fn punctuated(cues: &[Cue]) -> bool {
    let speech: Vec<&Cue> = cues.iter().filter(|c| !no_speech(&c.text)).collect();
    if speech.is_empty() {
        return false;
    }
    let marked = speech
        .iter()
        .filter(|c| c.text.chars().any(|ch| SENTENCE_END.contains(&ch) || matches!(ch, ',' | '、' | '，')))
        .count();
    marked as f64 / speech.len() as f64 >= PUNCTUATED_SHARE
}

fn join_broken(cues: Vec<Cue>, report: &mut NormaliseReport) -> Vec<Cue> {
    if !punctuated(&cues) {
        report.unpunctuated = true;
        return cues;
    }
    let mut out: Vec<Cue> = Vec::with_capacity(cues.len());
    for cue in cues {
        if let Some(prev) = out.last_mut() {
            if let Some(join) = continues(prev, &cue) {
                let text = joined_text(&prev.text, &cue.text, &join);
                let end = prev.end_ms.max(cue.end_ms);
                if length(&text) <= max_len(&text) && end - prev.start_ms <= MAX_JOINED_MS {
                    prev.text = text;
                    prev.end_ms = end;
                    if let Some(more) = &cue.ruby {
                        // W61 (LANG-64): the readings of both halves.
                        prev.ruby.get_or_insert_default().extend(more.iter().cloned());
                    }
                    if let (Some(a), Some(b)) = (prev.words.as_mut(), cue.words.as_ref()) {
                        a.extend(b.iter().cloned());
                    } else if prev.words.is_some() || cue.words.is_some() {
                        prev.words = None;
                    }
                    report.joined += 1;
                    continue;
                }
            }
        }
        out.push(cue);
    }
    out
}

/// Where a long text may be split: a byte offset and how good a place it is
/// (3 a sentence end, 2 a clause mark or a phrase space, 1 a line break,
/// 0 any space).
fn boundaries(text: &str) -> Vec<(usize, u8)> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = Vec::new();
    for (i, &(at, c)) in chars.iter().enumerate() {
        let next = chars.get(i + 1).map(|&(_, n)| n);
        let after = at + c.len_utf8();
        if after >= text.len() {
            break;
        }
        let strength = if SENTENCE_END.contains(&c) && next.is_some_and(|n| n.is_whitespace() || is_cjk(n) || CLOSERS.contains(&n)) {
            3
        } else if CLAUSE_END.contains(&c) && next.is_some_and(|n| n.is_whitespace() || is_cjk(n)) {
            2
        } else if c == '\u{3000}' || (c == ' ' && i > 0 && is_cjk_letter(chars[i - 1].1) && next.is_some_and(is_cjk_letter)) {
            2
        } else if c == '\n' {
            1
        } else if c == ' ' {
            0
        } else {
            continue;
        };
        // A closing quote after the mark belongs to the first part.
        let mut cut = after;
        if strength == 3 {
            for &(at2, c2) in &chars[i + 1..] {
                if CLOSERS.contains(&c2) {
                    cut = at2 + c2.len_utf8();
                } else {
                    break;
                }
            }
        }
        out.push((cut, strength));
    }
    out
}

/// The best place to split `text`: the strongest boundary, then the one nearest
/// the middle; each part must keep a fair share of the line.
fn split_point(text: &str) -> Option<usize> {
    let total = length(text);
    let mut best: Option<(usize, u8, usize)> = None;
    for (at, strength) in boundaries(text) {
        let left = length(&text[..at]);
        let right = total - left;
        let least = left.min(right) as f64 / total as f64;
        if least < if strength == 3 { 0.15 } else { 0.25 } {
            continue;
        }
        let off_middle = left.abs_diff(right);
        let better = match best {
            None => true,
            Some((_, s, d)) => strength > s || (strength == s && off_middle < d),
        };
        if better {
            best = Some((at, strength, off_middle));
        }
    }
    best.map(|(at, _, _)| at)
}

fn split_cue(cue: Cue, report: &mut NormaliseReport, out: &mut Vec<Cue>) {
    if cue.role.is_some() || no_speech(&cue.text) || has_dialogue_dash(&cue.text) || length(&cue.text) <= max_len(&cue.text) {
        out.push(cue);
        return;
    }
    let Some(at) = split_point(&cue.text) else {
        out.push(cue);
        return;
    };
    let (a, b) = cue.text.split_at(at);
    let (a, b) = (tidy_space(a), tidy_space(b));
    if a.is_empty() || b.is_empty() {
        out.push(cue);
        return;
    }
    // Time by the words' own times where the track has them, else by length.
    let words_before = a.split_whitespace().count();
    let by_words = cue.words.as_ref().and_then(|w| (w.len() > words_before && words_before > 0).then(|| w[words_before].start_ms));
    let share = length(&a) as f64 / (length(&a) + length(&b)) as f64;
    let mid = by_words
        .filter(|&t| t > cue.start_ms && t < cue.end_ms)
        .unwrap_or_else(|| cue.start_ms + ((cue.end_ms - cue.start_ms) as f64 * share).round() as i64);
    let (wa, wb) = match &cue.words {
        Some(w) => {
            let (x, y): (Vec<_>, Vec<_>) = w.iter().cloned().partition(|w| w.start_ms < mid);
            (Some(x).filter(|v| !v.is_empty()), Some(y).filter(|v| !v.is_empty()))
        }
        None => (None, None),
    };
    report.split += 1;
    let first = Cue { start_ms: cue.start_ms, end_ms: mid, text: a, words: wa, ..cue.clone() };
    let second = Cue { start_ms: mid, end_ms: cue.end_ms, text: b, words: wb, ..cue };
    split_cue(first, report, out);
    split_cue(second, report, out);
}

/// Counts the spaces between CJK letters in a track and the letter pairs with none.
fn cjk_space_counts(cues: &[Cue]) -> (usize, usize) {
    let (mut spaced, mut tight) = (0, 0);
    for cue in cues {
        let chars: Vec<char> = cue.text.chars().collect();
        let mut i = 0;
        while i + 1 < chars.len() {
            if is_cjk_letter(chars[i]) {
                let mut j = i + 1;
                while j < chars.len() && (chars[j] == ' ' || chars[j] == '\u{3000}' || chars[j] == '\t') {
                    j += 1;
                }
                if j < chars.len() && is_cjk_letter(chars[j]) {
                    if j > i + 1 { spaced += 1 } else { tight += 1 }
                }
                i = j.max(i + 1);
            } else {
                i += 1;
            }
        }
    }
    (spaced, tight)
}

/// Spaces between Japanese or Chinese phrases: a file spaced word by word loses
/// them (they only split what the analyser joins); a file with a space where a
/// comma would be keeps one wide space there (`　`), the width of a character,
/// which the clause split above treats as a boundary. A space after a CJK mark
/// (`、`, `。`) goes.
fn tidy_cjk_spaces(cues: Vec<Cue>, report: &mut NormaliseReport) -> Vec<Cue> {
    let (spaced, tight) = cjk_space_counts(&cues);
    if spaced == 0 {
        return cues;
    }
    let spaced_out = spaced as f64 / (spaced + tight) as f64 > SPACED_OUT_SHARE && spaced >= 6;
    cues.into_iter()
        .map(|mut cue| {
            let chars: Vec<char> = cue.text.chars().collect();
            let mut out = String::with_capacity(cue.text.len());
            let mut i = 0;
            let mut changed = 0;
            while i < chars.len() {
                let c = chars[i];
                if c == ' ' || c == '\t' || c == '\u{3000}' {
                    let mut j = i;
                    while j < chars.len() && (chars[j] == ' ' || chars[j] == '\t' || chars[j] == '\u{3000}') {
                        j += 1;
                    }
                    let before = out.chars().last();
                    let after = chars.get(j).copied();
                    let cjk_before = before.is_some_and(is_cjk);
                    let cjk_after = after.is_some_and(is_cjk_letter);
                    if cjk_before && cjk_after {
                        let mark_before = before.is_some_and(|b| !b.is_alphanumeric());
                        let run: String = chars[i..j].iter().collect();
                        let replacement = if mark_before || spaced_out { "" } else { "\u{3000}" };
                        if run != replacement {
                            changed += 1;
                        }
                        out.push_str(replacement);
                    } else {
                        out.extend(&chars[i..j]);
                    }
                    i = j;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            if changed > 0 {
                report.spaces += changed;
                cue.text = out;
            }
            cue
        })
        .collect()
}

/// The cues with the chosen rules applied, and what they did.
pub fn normalise_report(cues: &[Cue], options: &NormaliseOptions) -> (Vec<Cue>, NormaliseReport) {
    let mut report = NormaliseReport::default();
    let mut cues = cues.to_vec();
    if !options.any() {
        return (cues, report);
    }
    if options.cjk_spaces {
        cues = tidy_cjk_spaces(cues, &mut report);
    }
    if options.split_long {
        let mut out = Vec::with_capacity(cues.len());
        for cue in cues {
            split_cue(cue, &mut report, &mut out);
        }
        cues = out;
    }
    if options.join_broken {
        cues = join_broken(cues, &mut report);
    }
    (cues, report)
}

/// The cues with the chosen rules applied. The input is not changed.
pub fn normalise_cues(cues: &[Cue], options: &NormaliseOptions) -> Vec<Cue> {
    normalise_report(cues, options).0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitles::CueWord;

    const ALL: NormaliseOptions = NormaliseOptions { join_broken: true, split_long: true, cjk_spaces: true };
    const JOIN: NormaliseOptions = NormaliseOptions { join_broken: true, split_long: false, cjk_spaces: false };
    const SPLIT: NormaliseOptions = NormaliseOptions { join_broken: false, split_long: true, cjk_spaces: false };
    const SPACES: NormaliseOptions = NormaliseOptions { join_broken: false, split_long: false, cjk_spaces: true };

    fn cue(start: i64, end: i64, text: &str) -> Cue {
        Cue::new(start, end, text)
    }

    fn texts(cues: &[Cue]) -> Vec<&str> {
        cues.iter().map(|c| c.text.as_str()).collect()
    }

    #[test]
    fn nothing_on_changes_nothing() {
        let cues = vec![cue(0, 1000, "Fahndung nach Klimaspuren"), cue(1000, 2000, "im Eislabor.")];
        assert_eq!(normalise_cues(&cues, &NormaliseOptions::default()), cues);
    }

    #[test]
    fn joins_a_german_sentence_broken_across_cues() {
        // As in a real Terra X track on Wikimedia Commons.
        let cues = vec![
            cue(4510, 7985, "Fahndung nach Klimaspuren\naus der Tiefe der Erdgeschichte"),
            cue(8016, 10573, "im Eislabor des Alfred-Wegener-Instituts."),
            cue(11273, 15247, "Eisbohrkerne aus der Antarktis\nsind eine Art Klimaarchiv."),
            cue(15585, 19303, "Sie geben Auskunft über den Gehalt\nvon Treibhausgasen in der Atmosphäre"),
            cue(19324, 21386, "vor Abertausenden von Jahren."),
            cue(22000, 24000, "Wer ist da"),
            cue(24100, 26000, "Thomas?"),
        ];
        let (out, report) = normalise_report(&cues, &JOIN);
        assert_eq!(
            texts(&out),
            vec![
                "Fahndung nach Klimaspuren aus der Tiefe der Erdgeschichte im Eislabor des Alfred-Wegener-Instituts.",
                "Eisbohrkerne aus der Antarktis\nsind eine Art Klimaarchiv.",
                "Sie geben Auskunft über den Gehalt von Treibhausgasen in der Atmosphäre vor Abertausenden von Jahren.",
                "Wer ist da",
                "Thomas?",
            ]
        );
        assert_eq!((out[0].start_ms, out[0].end_ms), (4510, 10573));
        assert_eq!(report.joined, 2);
        // The input is untouched.
        assert_eq!(cues[1].text, "im Eislabor des Alfred-Wegener-Instituts.");
    }

    #[test]
    fn joins_after_a_comma_and_paired_ellipses() {
        let cues = vec![
            cue(0, 2000, "Wenn du willst,"),
            cue(2100, 4000, "Gehen wir morgen."),
            cue(5000, 7000, "I think..."),
            cue(7200, 9000, "...we should go."),
        ];
        assert_eq!(texts(&normalise_cues(&cues, &JOIN)), vec!["Wenn du willst, Gehen wir morgen.", "I think we should go."]);
    }

    #[test]
    fn never_joins_across_a_long_gap_speakers_dashes_or_notes() {
        let mut maria = cue(0, 1000, "und dann");
        maria.speaker = Some("Maria".into());
        let cues = vec![
            maria,
            cue(1100, 2000, "ging er,"),
            cue(4000, 5000, "nach Hause."),
            cue(5100, 6000, "- Ja,\n- Nein."),
            cue(6100, 7000, "und gut."),
            cue(7100, 8000, "[Musik]"),
            cue(8100, 9000, "dann."),
        ];
        assert_eq!(normalise_cues(&cues, &JOIN), cues);
    }

    #[test]
    fn leaves_tracks_without_punctuation_alone() {
        // Speech recognition: short chunks, no marks, all lower case.
        let cues: Vec<Cue> = (0..20).map(|i| cue(i * 1000, i * 1000 + 900, "und dann gehen wir nach")).collect();
        let (out, report) = normalise_report(&cues, &JOIN);
        assert_eq!(out, cues);
        assert!(report.unpunctuated);
    }

    #[test]
    fn joins_japanese_and_chinese_only_after_a_comma() {
        // As in a real Japanese track on Wikimedia Commons.
        let cues = vec![
            cue(14000, 18000, "このジャンルで有名なアーティストはたくさんいるが、"),
            cue(19000, 21000, "MJ(エムジェー)こと、マイケル・ジャクソン別格。"),
            cue(22000, 24000, "キングオブポップとして今なお、"),
            cue(25000, 27000, "永遠の輝きを放ち続けている。"),
            cue(28000, 29000, "今日は"),
            cue(29100, 30000, "いい天気ですね。"),
            cue(31000, 32000, "我们走吧，"),
            cue(32100, 33000, "你快点。"),
        ];
        assert_eq!(
            texts(&normalise_cues(&cues, &JOIN)),
            // The first two would make a line of 50 characters: too long to read at once.
            vec!["このジャンルで有名なアーティストはたくさんいるが、", "MJ(エムジェー)こと、マイケル・ジャクソン別格。", "キングオブポップとして今なお、永遠の輝きを放ち続けている。", "今日は", "いい天気ですね。", "我们走吧，你快点。"]
        );
    }

    #[test]
    fn a_pause_written_on_both_sides_stays_one_pause() {
        // As in a real Chinese track (Elephants Dream on Wikimedia Commons).
        let cues = vec![cue(18166, 20000, "站在右边我们可以看到……"), cue(20100, 22000, "……那个怪物的头"), cue(23000, 24000, "你好。")];
        assert_eq!(texts(&normalise_cues(&cues, &JOIN)), vec!["站在右边我们可以看到……那个怪物的头", "你好。"]);
    }

    #[test]
    fn keeps_joined_lines_short() {
        let long = "Das ist ein sehr langer Satz, der schon fast die ganze Breite des Bildes füllt und";
        let cues = vec![cue(0, 4000, long), cue(4100, 8000, "noch viel weiter geht, bis niemand ihn mehr lesen kann.")];
        assert_eq!(normalise_cues(&cues, &JOIN), cues);
    }

    #[test]
    fn splits_an_over_long_cue_at_a_sentence_end_with_proportional_timing() {
        let text = "Wir haben lange überlegt, ob wir heute noch fahren sollen. Am Ende sind wir doch zu Hause geblieben, weil es so stark geregnet hat.";
        let out = normalise_cues(&[cue(10_000, 20_000, text)], &SPLIT);
        assert_eq!(texts(&out), vec!["Wir haben lange überlegt, ob wir heute noch fahren sollen.", "Am Ende sind wir doch zu Hause geblieben, weil es so stark geregnet hat."]);
        // Times follow the length of each part.
        let share = length(&out[0].text) as f64 / (length(&out[0].text) + length(&out[1].text)) as f64;
        assert_eq!(out[0].end_ms, 10_000 + (10_000.0 * share).round() as i64);
        assert_eq!((out[0].start_ms, out[1].start_ms, out[1].end_ms), (10_000, out[0].end_ms, 20_000));
    }

    #[test]
    fn splits_at_a_clause_mark_and_uses_word_times() {
        let text = "我们今天在这里讨论这个非常复杂的问题已经很久了，但是大家还是没有找到一个让所有人都满意的答案";
        let out = normalise_cues(&[cue(0, 9000, text)], &SPLIT);
        assert_eq!(texts(&out), vec!["我们今天在这里讨论这个非常复杂的问题已经很久了，", "但是大家还是没有找到一个让所有人都满意的答案"]);
        let mut timed = cue(0, 10_000, "one two three four five six seven eight nine ten eleven twelve thirteen, fourteen fifteen sixteen seventeen eighteen nineteen twenty");
        timed.words = Some(timed.text.split(' ').enumerate().map(|(i, w)| CueWord { text: w.into(), start_ms: i as i64 * 500, conf: None }).collect());
        let out = normalise_cues(&[timed], &SPLIT);
        assert_eq!(out.len(), 2);
        assert_eq!(out[1].text, "fourteen fifteen sixteen seventeen eighteen nineteen twenty");
        // "fourteen" is the 14th word: it starts at 6.5 s.
        assert_eq!(out[1].start_ms, 6500);
        assert_eq!(out[1].words.as_ref().unwrap()[0].text, "fourteen");
    }

    #[test]
    fn leaves_short_lines_and_lines_without_a_boundary() {
        let cues = vec![cue(0, 1000, "Kurz."), cue(1000, 9000, &"a".repeat(150))];
        assert_eq!(normalise_cues(&cues, &SPLIT), cues);
    }

    #[test]
    fn tidies_spaces_between_phrases() {
        let cues = vec![
            cue(0, 1000, "今日は いい天気ですね　散歩しよう"),
            cue(1000, 2000, "そうだね。 行こう"),
            cue(2000, 3000, "Netflix で 見た"),
        ];
        let (out, report) = normalise_report(&cues, &SPACES);
        assert_eq!(texts(&out), vec!["今日は\u{3000}いい天気ですね\u{3000}散歩しよう", "そうだね。行こう", "Netflix で\u{3000}見た"]);
        assert_eq!(report.spaces, 3);
    }

    #[test]
    fn removes_word_by_word_spacing() {
        let cues = vec![cue(0, 1000, "我 是 一个 学生"), cue(1000, 2000, "你 叫 什么 名字"), cue(2000, 3000, "我们 走 吧")];
        assert_eq!(texts(&normalise_cues(&cues, &SPACES)), vec!["我是一个学生", "你叫什么名字", "我们走吧"]);
    }

    #[test]
    fn all_rules_together() {
        let cues = vec![
            cue(0, 2000, "これは とても"),
            cue(2100, 3000, "大事な話です、"),
            cue(3100, 5000, "よく聞いてください。"),
        ];
        let out = normalise_cues(&cues, &ALL);
        assert_eq!(texts(&out), vec!["これは\u{3000}とても", "大事な話です、よく聞いてください。"]);
        assert_eq!((out[1].start_ms, out[1].end_ms), (2100, 5000));
    }
}
