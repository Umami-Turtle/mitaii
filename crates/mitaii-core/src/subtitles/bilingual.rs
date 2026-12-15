//! Bilingual subtitle files (ACQ-29): Chinese or Japanese lines with an
//! English line under them in the same cue (common on Chinese sites and in
//! OpenSubtitles' `ze`), or two cues at the same time, one per language.
//!
//! [`split_bilingual`] tells such a file apart from a file in one language
//! that quotes a few words of another, and splits it by script into one
//! track per language.

use super::Cue;
use serde::Serialize;

/// The writing system of a line. Han and kana count as one: Japanese lines
/// mix them, and a Japanese line may be all kanji.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Script {
    Latin,
    Cyrillic,
    Greek,
    Cjk,
    Hangul,
    Arabic,
    Hebrew,
    Thai,
    Devanagari,
}

fn script_of(c: char) -> Option<Script> {
    let u = c as u32;
    Some(match u {
        _ if c.is_ascii_alphabetic() => Script::Latin,
        0x00C0..=0x024F | 0x1E00..=0x1EFF => Script::Latin,
        0x0370..=0x03FF => Script::Greek,
        0x0400..=0x052F => Script::Cyrillic,
        0x0590..=0x05FF => Script::Hebrew,
        0x0600..=0x06FF | 0x0750..=0x077F => Script::Arabic,
        0x0900..=0x097F => Script::Devanagari,
        0x0E00..=0x0E7F => Script::Thai,
        0x1100..=0x11FF | 0x3130..=0x318F | 0xAC00..=0xD7AF => Script::Hangul,
        0x3040..=0x30FF | 0x31F0..=0x31FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF
        | 0x20000..=0x2FA1F | 0x3100..=0x312F => Script::Cjk,
        _ => return None,
    })
}

fn is_kana(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x31F0..=0x31FF)
}

/// The script a line is written in, or `None` for a line with no letters.
/// A Han character stands for about a word, so it counts double against
/// Latin letters: "我在NASA工作" is Chinese, "Hello 小明" English.
pub fn line_script(line: &str) -> Option<Script> {
    let mut counts: Vec<(Script, usize)> = Vec::new();
    for c in line.chars() {
        let Some(script) = script_of(c) else { continue };
        let weight = if script == Script::Cjk { 2 } else { 1 };
        match counts.iter_mut().find(|(s, _)| *s == script) {
            Some((_, n)) => *n += weight,
            None => counts.push((script, weight)),
        }
    }
    // Ties go to the script that is not Latin: names in Latin letters are
    // common inside other scripts, rarely the other way round.
    counts
        .into_iter()
        .max_by_key(|(s, n)| (*n, *s != Script::Latin))
        .map(|(s, _)| s)
}

/// One language's share of a bilingual file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptPart {
    pub script: Script,
    /// The language when the script tells it (`zh`, `ja`, `ko`, `th`, `he`,
    /// `el`); otherwise the caller guesses it from the text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
    pub cues: Vec<Cue>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BilingualSplit {
    /// The two languages, the one with more lines first.
    pub parts: Vec<ScriptPart>,
    /// Share of the second language's lines shown together with a line of
    /// the first (same cue or overlapping time), 0–1.
    pub paired_share: f32,
}

/// Each line of a cue's text with its script; lines without letters (a
/// dash, "...") go with the line before them, or the one after.
fn lines_of(text: &str) -> Vec<(Option<Script>, &str)> {
    let mut lines: Vec<(Option<Script>, &str)> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| (line_script(l), l))
        .collect();
    for i in 0..lines.len() {
        if lines[i].0.is_none() {
            lines[i].0 = lines[..i]
                .iter()
                .rev()
                .find_map(|l| l.0)
                .or_else(|| lines[i + 1..].iter().find_map(|l| l.0));
        }
    }
    lines
}

fn lang_of(script: Script, cues: &[Cue]) -> Option<String> {
    let lang = match script {
        Script::Cjk => {
            let (mut kana, mut all) = (0usize, 0usize);
            for c in cues.iter().flat_map(|c| c.text.chars()) {
                if script_of(c) == Some(Script::Cjk) {
                    all += 1;
                    kana += usize::from(is_kana(c));
                }
            }
            // Japanese text is mostly kana; Chinese has none.
            if kana * 10 > all { "ja" } else { "zh" }
        }
        Script::Hangul => "ko",
        Script::Thai => "th",
        Script::Hebrew => "he",
        Script::Greek => "el",
        _ => return None,
    };
    Some(lang.to_owned())
}

/// The smaller language needs at least this share of the lines…
const MIN_SHARE: f32 = 0.25;
/// …and this share of its lines shown together with the other language.
const MIN_PAIRED: f32 = 0.6;

/// Splits a bilingual file by script, or `None` when the file is in one
/// language (a few quoted words, a song in English, signs).
pub fn split_bilingual(cues: &[Cue]) -> Option<BilingualSplit> {
    let lined: Vec<Vec<(Option<Script>, &str)>> = cues.iter().map(|c| lines_of(&c.text)).collect();
    let mut totals: Vec<(Script, usize)> = Vec::new();
    for (script, _) in lined.iter().flatten() {
        let Some(script) = *script else { continue };
        match totals.iter_mut().find(|(s, _)| *s == script) {
            Some((_, n)) => *n += 1,
            None => totals.push((script, 1)),
        }
    }
    totals.sort_by_key(|t| std::cmp::Reverse(t.1));
    let (first, second) = match totals.as_slice() {
        [a, b, ..] => (*a, *b),
        _ => return None,
    };
    let all: usize = totals.iter().map(|(_, n)| n).sum();
    if (second.1 as f32) < MIN_SHARE * all as f32 {
        return None;
    }
    let has = |i: usize, script: Script| lined[i].iter().any(|(s, _)| *s == Some(script));
    // Lines of the second language shown with one of the first: in the same
    // cue, or in a cue whose time overlaps.
    let mut paired = 0usize;
    for i in 0..cues.len() {
        if !has(i, second.0) {
            continue;
        }
        let lines = lined[i].iter().filter(|(s, _)| *s == Some(second.0)).count();
        let together = has(i, first.0)
            || cues.iter().enumerate().any(|(j, other)| {
                j != i
                    && other.start_ms < cues[i].end_ms
                    && cues[i].start_ms < other.end_ms
                    && has(j, first.0)
            });
        if together {
            paired += lines;
        }
    }
    let paired_share = paired as f32 / second.1 as f32;
    if paired_share < MIN_PAIRED {
        return None;
    }
    let part = |script: Script| {
        let cues: Vec<Cue> = cues
            .iter()
            .zip(&lined)
            .filter_map(|(cue, lines)| {
                let text: Vec<&str> = lines
                    .iter()
                    .filter(|(s, _)| *s == Some(script))
                    .map(|(_, l)| *l)
                    .collect();
                (!text.is_empty()).then(|| Cue {
                    text: text.join("\n"),
                    words: None,
                    ..cue.clone()
                })
            })
            .collect();
        ScriptPart {
            script,
            lang: lang_of(script, &cues),
            cues,
        }
    };
    Some(BilingualSplit {
        parts: vec![part(first.0), part(second.0)],
        paired_share,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cue(start: i64, end: i64, text: &str) -> Cue {
        Cue::new(start, end, text)
    }

    #[test]
    fn tells_scripts_apart_with_names_inside() {
        assert_eq!(line_script("我在NASA工作"), Some(Script::Cjk));
        assert_eq!(line_script("OK，我们走吧"), Some(Script::Cjk));
        assert_eq!(line_script("Hello 小明"), Some(Script::Latin));
        assert_eq!(line_script("ありがとう、ジョン"), Some(Script::Cjk));
        assert_eq!(line_script("Привет, Hans"), Some(Script::Cyrillic));
        assert_eq!(line_script("안녕하세요"), Some(Script::Hangul));
        assert_eq!(line_script("..."), None);
    }

    /// The shape of an OpenSubtitles `ze` file: Chinese above, English below.
    #[test]
    fn splits_chinese_with_english_under_it() {
        let cues = vec![
            cue(1000, 3000, "你好，你叫什么名字？\nHello, what's your name?"),
            cue(3500, 5000, "我叫李雷。\nI'm Li Lei."),
            cue(5200, 7000, "- 你去哪儿？\n- Where are you going?"),
            cue(7200, 9000, "去NASA上班。\nTo work at NASA."),
            cue(9500, 10000, "啊！"),
        ];
        let split = split_bilingual(&cues).expect("bilingual");
        assert_eq!(split.parts[0].script, Script::Cjk);
        assert_eq!(split.parts[0].lang.as_deref(), Some("zh"));
        assert_eq!(split.parts[1].script, Script::Latin);
        assert_eq!(split.parts[1].lang, None);
        let zh: Vec<_> = split.parts[0].cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(zh, ["你好，你叫什么名字？", "我叫李雷。", "- 你去哪儿？", "去NASA上班。", "啊！"]);
        let en: Vec<_> = split.parts[1].cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(en, ["Hello, what's your name?", "I'm Li Lei.", "- Where are you going?", "To work at NASA."]);
        assert_eq!(split.parts[1].cues[1].start_ms, 3500);
        assert!((split.paired_share - 1.0).abs() < f32::EPSILON);
    }

    /// Japanese and English as separate cues at the same times (two ASS styles).
    #[test]
    fn splits_japanese_and_english_given_as_separate_cues() {
        let cues = vec![
            cue(0, 2000, "おはようございます"),
            cue(0, 2000, "Good morning."),
            cue(2500, 4000, "今日は雨だね"),
            cue(2500, 4000, "It's raining today."),
            cue(4500, 6000, "傘を持ってきた？"),
            cue(4500, 6000, "Did you bring an umbrella?"),
        ];
        let split = split_bilingual(&cues).expect("bilingual");
        assert_eq!(split.parts[0].lang.as_deref(), Some("ja"));
        assert_eq!(split.parts[0].cues.len(), 3);
        assert_eq!(split.parts[1].cues.len(), 3);
        assert_eq!(split.parts[1].cues[2].text, "Did you bring an umbrella?");
    }

    #[test]
    fn leaves_files_in_one_language_alone() {
        // Chinese with a few English song lines and a sign.
        let mut cues: Vec<Cue> = (0..20).map(|i| cue(i * 1000, i * 1000 + 900, "我们走吧。")).collect();
        cues.push(cue(30000, 31000, "♪ Happy birthday to you ♪"));
        cues.push(cue(32000, 33000, "EXIT"));
        assert_eq!(split_bilingual(&cues), None);
        // English and Russian lines taking turns, never shown together.
        let turns: Vec<Cue> = (0..10)
            .map(|i| cue(i * 2000, i * 2000 + 1500, if i % 2 == 0 { "Hello there." } else { "Привет." }))
            .collect();
        assert_eq!(split_bilingual(&turns), None);
        assert_eq!(split_bilingual(&[]), None);
    }
}
