//! Subtitles: the cue type, YouTube's JSON captions, WebVTT and SubRip.
//!
//! Subtitle files from elsewhere (any format, any encoding, often packed in an
//! archive and out of sync with the video) are handled by the submodules:
//! [`encoding`] turns bytes into text, [`formats`] reads every supported format,
//! [`archive`] opens zip and gzip files, [`timing`] shifts and stretches cues,
//! [`align`] synchronises a track to a reference track or to speech, and [`vad`]
//! finds speech in audio.

pub mod align;
pub mod archive;
mod ass;
pub mod bilingual; // W34 (ACQ-29)
pub mod cleanup; // W34 (SUB-72)
pub mod normalise;
pub mod ruby; // W61 (LANG-64) // W53 (SUB-73)
pub mod encoding;
pub mod formats;
pub mod heard; // W63 (ACQ-23)
mod microdvd;
pub mod timing;
mod ttml;
pub mod vad;

use crate::text::{is_space, trim};
use serde::{Deserialize, Serialize};

/// One subtitle line with its timing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    /// Start time of each word when the source provides it (YouTube
    /// auto-captions do).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<CueWord>>,
    /// The style the line is drawn in, for formats that name one (ASS/SSA).
    /// Lets signs and songs be told apart from dialogue later.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// Who says the line, for formats that name one (the ASS/SSA `Name`
    /// field). Lets lines spoken over each other be found (MINE-10).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker: Option<String>,
    /// What the line is when it is not speech, for styled formats (ASS/SSA):
    /// a sign in the picture or a song. W63 (SUB-23).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<CueRole>,
    /// Where the file puts the line, when not at the bottom in the middle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<CuePlace>,
    /// Readings the file gives for characters of the line, in order: ruby, or
    /// kana in brackets behind them. W61 (LANG-64).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ruby: Option<Vec<ruby::Ruby>>,
}

/// A line that is drawn rather than spoken. W63 (SUB-23).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CueRole {
    /// Text in the picture: a shop's name, a letter, the episode's title.
    Sign,
    /// Sung: an opening, an ending, a song inside the episode.
    Song,
}

/// Where a line goes in the picture. W63 (SUB-23).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuePlace {
    /// Which corner, edge or middle of the text sits at the place, as on a
    /// number pad: 2 is the bottom in the middle, 8 the top in the middle.
    pub an: u8,
    /// The point itself, as shares of the picture's width and height; without
    /// one, the edge of the picture `an` names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f32>,
}

impl Cue {
    pub fn new(start_ms: i64, end_ms: i64, text: impl Into<String>) -> Cue {
        Cue {
            start_ms,
            end_ms,
            text: text.into(),
            words: None,
            style: None,
            speaker: None,
            role: None,
            place: None,
            ruby: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueWord {
    pub text: String,
    pub start_ms: i64,
    /// How sure speech recognition was of the word, 0–1, where the source
    /// says (YouTube's automatic captions do: `acAsrConf`). W53 (ACQ-08).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conf: Option<f32>,
}

#[derive(Deserialize)]
struct Json3 {
    #[serde(default)]
    events: Vec<Json3Event>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Json3Event {
    t_start_ms: Option<f64>,
    d_duration_ms: Option<f64>,
    a_append: Option<f64>,
    segs: Option<Vec<Json3Seg>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Json3Seg {
    utf8: Option<String>,
    t_offset_ms: Option<f64>,
    /// Speech recognition's confidence in the word, 0–255 (W53, ACQ-08).
    ac_asr_conf: Option<f64>,
}

/// Parses YouTube's `fmt=json3` caption format.
///
/// Auto-generated tracks use a rolling two-line display, so each event's
/// duration overlaps the next line. Every cue is clamped to end when the next
/// one starts.
pub fn parse_youtube_json3(body: &str) -> Result<Vec<Cue>, serde_json::Error> {
    let parsed: Json3 = serde_json::from_str(body)?;
    let mut cues = Vec::new();
    for ev in parsed.events {
        let (Some(segs), Some(start)) = (ev.segs, ev.t_start_ms) else {
            continue;
        };
        if segs.is_empty() || ev.a_append.is_some_and(|a| a != 0.0) {
            continue;
        }
        let text: String = segs
            .iter()
            .map(|s| s.utf8.as_deref().unwrap_or(""))
            .collect();
        if trim(&text).is_empty() {
            continue;
        }
        let start_ms = start as i64;
        let words = segs.iter().any(|s| s.t_offset_ms.is_some()).then(|| {
            segs.iter()
                .filter_map(|s| {
                    let word = trim(s.utf8.as_deref()?);
                    (!word.is_empty()).then(|| CueWord {
                        text: word.to_owned(),
                        start_ms: start_ms + s.t_offset_ms.unwrap_or(0.0) as i64,
                        conf: s.ac_asr_conf.map(|c| (c / 255.0).clamp(0.0, 1.0) as f32),
                    })
                })
                .collect()
        });
        cues.push(Cue {
            start_ms,
            end_ms: start_ms + ev.d_duration_ms.unwrap_or(0.0) as i64,
            text: clean_text(&text),
            words,
            style: None,
            speaker: None,
            role: None,
            place: None,
            ruby: None,
        });
        if let Some(cue) = cues.last_mut() {
            ruby::take_bracketed(cue); // W61 (LANG-64)
        }
    }
    Ok(clamp_overlaps(cues))
}

/// Finds the first `[h:]mm:ss.mmm` (or `,mmm`) time in `s`, in milliseconds.
pub(crate) fn parse_time(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let digits = |from: usize| b[from..].iter().take_while(|c| c.is_ascii_digit()).count();
    let number = |from: usize, len: usize| s[from..from + len].parse::<i64>().ok();
    // Anchor on each ":ss.f" and read the minutes (and hours) backwards from it.
    for colon in 0..b.len() {
        if b[colon] != b':' || digits(colon + 1) != 2 {
            continue;
        }
        let point = colon + 3;
        if point >= b.len() || (b[point] != b'.' && b[point] != b',') {
            continue;
        }
        let fraction = digits(point + 1).min(3);
        let minute_digits = b[..colon]
            .iter()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .count();
        if fraction == 0 || minute_digits == 0 {
            continue;
        }
        // Minutes are at most two digits; with hours in front they are exactly
        // as many as were written.
        let minute_len = minute_digits.min(2);
        let minute_start = colon - minute_len;
        let mut hours = 0;
        if minute_start > 0 && b[minute_start - 1] == b':' && minute_digits == minute_len {
            let hour_digits = b[..minute_start - 1]
                .iter()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .count();
            if hour_digits > 0 {
                // More than six digits of hours is not a subtitle time, and
                // would overflow.
                if hour_digits > 6 {
                    return None;
                }
                hours = number(minute_start - 1 - hour_digits, hour_digits)?;
            }
        }
        let minutes = number(minute_start, minute_len)?;
        let seconds = number(colon + 1, 2)?;
        let millis = number(point + 1, fraction)? * [0, 100, 10, 1][fraction];
        return Some(((hours * 60 + minutes) * 60 + seconds) * 1000 + millis);
    }
    None
}

/// The start and end of a `start --> end` timing line.
fn timing_line(line: &str) -> Option<(i64, i64)> {
    let (from, to) = line.split_once("-->")?;
    // Anything after a second arrow is ignored.
    let to = to.split("-->").next().unwrap_or("");
    Some((parse_time(from)?, parse_time(to)?))
}

/// Parses WebVTT or SubRip (SRT). The two differ only in details this parser
/// ignores.
///
/// A cue is a timing line and the text after it, up to a blank line (one with
/// only white space counts) or the next timing line, so files that leave out
/// the blank lines between entries still read correctly; the entry number
/// that then ends the previous text is dropped.
pub fn parse_vtt_or_srt(body: &str) -> Vec<Cue> {
    let body = body
        .strip_prefix('\u{feff}')
        .unwrap_or(body)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let mut cues = Vec::new();
    let mut current: Option<(i64, i64, Vec<&str>)> = None;
    let mut flush = |current: &mut Option<(i64, i64, Vec<&str>)>| {
        if let Some((start_ms, end_ms, lines)) = current.take() {
            let raw = lines.join("\n");
            // W61 (LANG-64): ruby readings are kept beside the line.
            let (text, readings) = ruby::take(&clean_text(&ruby::mark_vtt(&raw)));
            if !text.is_empty() {
                let mut cue = Cue::new(start_ms, end_ms, text);
                cue.ruby = readings;
                cue.speaker = vtt_voices(&raw);
                cues.push(cue);
            }
        }
    };
    for line in body.split('\n') {
        if let Some((start_ms, end_ms)) = line.contains("-->").then(|| timing_line(line)).flatten()
        {
            if let Some((_, _, lines)) = current.as_mut()
                && lines.last().is_some_and(|l| {
                    let l = trim(l);
                    !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit())
                })
            {
                lines.pop();
            }
            flush(&mut current);
            current = Some((start_ms, end_ms, Vec::new()));
        } else if trim(line).is_empty() {
            flush(&mut current);
        } else if let Some((_, _, lines)) = current.as_mut() {
            lines.push(line);
        }
    }
    flush(&mut current);
    cues.sort_by_key(|c| c.start_ms);
    cues
}

/// Who speaks in a WebVTT cue: the names of its voice tags (`<v Anna>`,
/// `<v.loud Ben>`), in order, each once, joined with ", " (SUB-20).
fn vtt_voices(raw: &str) -> Option<String> {
    let mut names: Vec<&str> = Vec::new();
    let mut rest = raw;
    while let Some(at) = rest.find("<v") {
        rest = &rest[at + 2..];
        if !rest.starts_with([' ', '.', '\t']) {
            continue;
        }
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..end];
        rest = &rest[end + 1..];
        // Classes come first and have no spaces: "<v.first.loud Esme>".
        let name = if tag.starts_with('.') {
            tag.split_once([' ', '\t']).map_or("", |(_, n)| n)
        } else {
            tag
        }
        .trim();
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    (!names.is_empty()).then(|| names.join(", "))
}

/// Strips markup (VTT/SRT tags, ASS override blocks) and tidies white space.
/// Ruby readings (`<rt>`, and the `<rp>` brackets around them) are dropped
/// with their text: the base text is the line.
pub fn clean_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    // Tags: "<...>" with at least one character inside; "{\...}" override blocks.
    while let Some(c) = rest.chars().next() {
        if c == '<'
            && let Some(skip) = ruby_annotation_len(rest)
        {
            rest = &rest[skip..];
            continue;
        }
        if c == '<' {
            if let Some(end) = rest[1..].find('>').filter(|end| *end > 0) {
                rest = &rest[end + 2..];
                continue;
            }
        } else if rest.starts_with("{\\")
            && let Some(end) = rest.find('}')
        {
            rest = &rest[end + 1..];
            continue;
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    let out = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");
    tidy_space(&out)
}

/// The length of a ruby reading at the start of `text` (`<rt>…</rt>` or
/// `<rp>…</rp>`, any case), up to and including its closing tag.
fn ruby_annotation_len(text: &str) -> Option<usize> {
    let lower = text.get(..4)?.to_ascii_lowercase();
    let name = ["rt", "rp"].into_iter().find(|n| {
        lower.starts_with(&format!("<{n}")) && matches!(lower.as_bytes()[3], b'>' | b' ' | b'.')
    })?;
    let close = format!("</{name}>");
    let end = text.to_ascii_lowercase().find(&close)?;
    Some(end + close.len())
}

/// Collapses runs of spaces and tabs, drops spaces around line breaks and
/// trims the ends.
pub(crate) fn tidy_space(out: &str) -> String {
    let mut tidy = String::with_capacity(out.len());
    for c in out.chars() {
        match c {
            ' ' | '\t' => {
                if !tidy.ends_with(' ') {
                    tidy.push(' ');
                }
            }
            '\n' => {
                if tidy.ends_with(' ') {
                    tidy.pop();
                }
                tidy.push('\n');
            }
            _ => tidy.push(c),
        }
    }
    let tidy = tidy.replace("\n ", "\n");
    trim(&tidy).to_owned()
}

fn clamp_overlaps(mut cues: Vec<Cue>) -> Vec<Cue> {
    cues.sort_by_key(|c| c.start_ms);
    for i in 0..cues.len().saturating_sub(1) {
        let next = cues[i + 1].start_ms;
        if cues[i].end_ms > next {
            cues[i].end_ms = next;
        }
    }
    cues.retain(|c| c.end_ms > c.start_ms);
    cues
}

/// Index of the cue showing at `time_ms`, if any. Cues must be sorted by
/// start time.
pub fn find_cue_index(cues: &[Cue], time_ms: i64) -> Option<usize> {
    let (mut lo, mut hi) = (0, cues.len());
    while lo < hi {
        let mid = (lo + hi) / 2;
        if time_ms < cues[mid].start_ms {
            hi = mid;
        } else if time_ms >= cues[mid].end_ms {
            lo = mid + 1;
        } else {
            return Some(mid);
        }
    }
    None
}

/// True for lines that describe sound instead of speech, such as "[Musik]"
/// or "♪".
pub fn is_non_speech(text: &str) -> bool {
    let t = trim(text);
    let mut chars = t.chars();
    let bracketed = matches!(chars.next(), Some('[' | '(' | '（' | '［' | '【'))
        && matches!(chars.next_back(), Some(']' | ')' | '）' | '］' | '】'))
        && !t.contains('\n');
    bracketed || (!t.is_empty() && t.chars().all(|c| c == '♪' || c == '♫' || is_space(c)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cue(start_ms: i64, end_ms: i64, text: &str) -> Cue {
        Cue::new(start_ms, end_ms, text)
    }

    #[test]
    fn reads_manual_youtube_captions() {
        let body = r#"{"events":[
            {"tStartMs":1000,"dDurationMs":2000,"segs":[{"utf8":"Hallo\nWelt"}]},
            {"tStartMs":4000,"dDurationMs":1500,"segs":[{"utf8":"  "}]},
            {"tStartMs":6000,"dDurationMs":1000,"segs":[{"utf8":"Tschüss"}]}]}"#;
        assert_eq!(
            parse_youtube_json3(body).unwrap(),
            vec![cue(1000, 3000, "Hallo\nWelt"), cue(6000, 7000, "Tschüss")]
        );
        assert_eq!(parse_youtube_json3("{}").unwrap(), vec![]);
        assert!(parse_youtube_json3("").is_err());
    }

    #[test]
    fn keeps_word_times_and_removes_the_overlap_of_rolling_auto_captions() {
        let body = r#"{"events":[
            {"tStartMs":0,"dDurationMs":20400,"id":1},
            {"tStartMs":300,"dDurationMs":5700,"segs":[{"utf8":"Zeit"},{"utf8":" für","tOffsetMs":300},{"utf8":" mehr.","tOffsetMs":700}]},
            {"tStartMs":3890,"dDurationMs":2110,"aAppend":1,"segs":[{"utf8":"\n"}]},
            {"tStartMs":3900,"dDurationMs":3700,"segs":[{"utf8":"für"},{"utf8":" noch","tOffsetMs":200}]}]}"#;
        let cues = parse_youtube_json3(body).unwrap();
        let summary: Vec<_> = cues
            .iter()
            .map(|c| (c.start_ms, c.end_ms, c.text.as_str()))
            .collect();
        assert_eq!(
            summary,
            vec![(300, 3900, "Zeit für mehr."), (3900, 7600, "für noch")]
        );
        let words: Vec<_> = cues[0]
            .words
            .as_ref()
            .unwrap()
            .iter()
            .map(|w| (w.text.as_str(), w.start_ms))
            .collect();
        assert_eq!(words, vec![("Zeit", 300), ("für", 600), ("mehr.", 1000)]);
        assert!(cues[0].words.as_ref().unwrap().iter().all(|w| w.conf.is_none()));
    }

    #[test]
    fn keeps_speech_recognitions_confidence_in_each_word() {
        // W53 (ACQ-08): YouTube's automatic captions say how sure they are of each word (0–255).
        let body = r#"{"events":[{"tStartMs":0,"dDurationMs":2000,"segs":[{"utf8":"wir","acAsrConf":255},{"utf8":" gehen","tOffsetMs":400,"acAsrConf":51}]}]}"#;
        let cues = parse_youtube_json3(body).unwrap();
        let confs: Vec<_> = cues[0].words.as_ref().unwrap().iter().map(|w| w.conf).collect();
        assert_eq!(confs, vec![Some(1.0), Some(0.2)]);
    }

    #[test]
    fn reads_webvtt_with_tags_and_cue_settings() {
        let vtt = "WEBVTT\n\nNOTE x\n\n1\n00:00:01.000 --> 00:00:02.500 line:90%\n<v Anna>Guten <i>Morgen</i>\n\n00:01:00.000 --> 00:01:01.000\nZwei &amp; drei";
        assert_eq!(
            parse_vtt_or_srt(vtt),
            vec![
                Cue {
                    speaker: Some("Anna".into()),
                    ..cue(1000, 2500, "Guten Morgen")
                },
                cue(60000, 61000, "Zwei & drei")
            ]
        );
    }

    #[test]
    fn keeps_the_names_of_webvtt_voices() {
        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Anna>Guten Morgen</v>\n\n00:00:03.000 --> 00:00:04.000\n<v.loud Dr. Ben Weiß>Hallo\n<v Anna>Hi\n\n00:00:05.000 --> 00:00:06.000\n<i>Niemand</i>\n";
        let cues = parse_vtt_or_srt(vtt);
        let speakers: Vec<_> = cues.iter().map(|c| c.speaker.as_deref()).collect();
        assert_eq!(speakers, vec![Some("Anna"), Some("Dr. Ben Weiß, Anna"), None]);
        assert_eq!(cues[1].text, "Hallo\nHi");
    }

    #[test]
    fn drops_ruby_readings_in_webvtt() {
        // Netflix's Japanese WebVTT carries readings as ruby (SUB-41).
        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を<RUBY>読<RT>よ</RT></RUBY>む\n\n00:00:03.000 --> 00:00:04.000\na <rt class=x>b</rt>c <rtc>d";
        let mut first = cue(1000, 2000, "漢字を読む");
        first.ruby = Some(vec![
            ruby::Ruby { base: "漢字".into(), reading: "かんじ".into() },
            ruby::Ruby { base: "読".into(), reading: "よ".into() },
        ]);
        assert_eq!(parse_vtt_or_srt(vtt), vec![first, cue(3000, 4000, "a c d")]);
    }

    #[test]
    fn reads_srt_with_comma_decimals_crlf_and_ass_overrides() {
        let srt = "1\r\n00:00:01,5 --> 00:00:02,000\r\n{\\an8}こんにちは\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n世界\r\n";
        assert_eq!(
            parse_vtt_or_srt(srt),
            vec![cue(1500, 2000, "こんにちは"), cue(3600000, 3601000, "世界")]
        );
    }

    #[test]
    fn reads_srt_without_blank_lines_between_entries() {
        let srt = "1\n00:00:01,000 --> 00:00:02,000\nEins\n2\n00:00:03,000 --> 00:00:04,000\nZwei\n42\n   \n3\n00:00:05,000 --> 00:00:06,000\n<i>Drei</i>\n\t\n";
        assert_eq!(
            parse_vtt_or_srt(srt),
            vec![
                cue(1000, 2000, "Eins"),
                cue(3000, 4000, "Zwei\n42"),
                cue(5000, 6000, "Drei")
            ]
        );
    }

    #[test]
    fn reads_times_with_and_without_hours() {
        assert_eq!(parse_time("01:02.5"), Some(62_500));
        assert_eq!(parse_time(" 1:01:02,050 "), Some(3_662_050));
        assert_eq!(parse_time("123:01:02.123"), Some(123 * 3_600_000 + 62_123));
        assert_eq!(parse_time("12.5"), None);
        assert_eq!(parse_time("1:2.5"), None);
    }

    #[test]
    fn finds_the_showing_cue_and_reports_gaps() {
        let cues = vec![cue(0, 10, "a"), cue(20, 30, "b")];
        let found: Vec<_> = [0, 9, 10, 15, 20, 29, 30]
            .iter()
            .map(|t| find_cue_index(&cues, *t))
            .collect();
        assert_eq!(
            found,
            vec![Some(0), Some(0), None, None, Some(1), Some(1), None]
        );
        assert_eq!(find_cue_index(&[], 5), None);
    }

    #[test]
    fn recognises_sound_descriptions() {
        for line in ["[Musik]", "(lacht)", "♪ ♪", "【音楽】"] {
            assert!(is_non_speech(line), "{line}");
        }
        assert!(!is_non_speech("Ich [lacht] gehe"));
        assert!(!is_non_speech(""));
    }
}
