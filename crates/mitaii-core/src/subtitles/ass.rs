//! Advanced SubStation Alpha (ASS) and SubStation Alpha v4 (SSA).
//!
//! Only `Dialogue:` lines in `[Events]` matter, read through the section's
//! `Format:` line (fields may come in any order). Override blocks `{...}` are
//! removed, `\N` is a line break, `\h` a space, and `\n` a line break only in
//! wrap style 2 (elsewhere a space, as renderers treat it). Vector drawings
//! (`{\p1}m 0 0 l ...`) are not text and are dropped.

use super::formats::Raw;
use super::{Cue, parse_time, tidy_space};
use crate::text::trim;

const DEFAULT_FORMAT: [&str; 10] = [
    "layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text",
];

pub(super) fn parse(text: &str) -> Raw {
    let mut section = String::new();
    let mut format: Vec<String> = DEFAULT_FORMAT.iter().map(|s| (*s).to_owned()).collect();
    let mut wrap_style_2 = false;
    let mut cues = Vec::new();
    let (mut drawings, mut comments, mut broken) = (0, 0, 0);

    for line in text.lines() {
        let line = trim(line);
        if line.starts_with('[') && line.ends_with(']') {
            section = line.to_ascii_lowercase();
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        match section.as_str() {
            "[script info]" => {
                if key.eq_ignore_ascii_case("WrapStyle") {
                    wrap_style_2 = value.trim() == "2";
                }
            }
            "[events]" => {
                if key.eq_ignore_ascii_case("Format") {
                    format = value
                        .split(',')
                        .map(|f| f.trim().to_ascii_lowercase())
                        .collect();
                } else if key == "Comment" {
                    comments += 1;
                } else if key == "Dialogue" {
                    let fields: Vec<&str> = value.splitn(format.len(), ',').collect();
                    let field = |name: &str| {
                        format
                            .iter()
                            .position(|f| f == name)
                            .and_then(|i| fields.get(i))
                            .map(|f| f.trim())
                    };
                    // The text is the last field and keeps its commas.
                    let raw_text = format
                        .iter()
                        .position(|f| f == "text")
                        .and_then(|i| fields.get(i))
                        .copied();
                    let (Some(start), Some(end), Some(raw_text)) = (
                        field("start").and_then(parse_time),
                        field("end").and_then(parse_time),
                        raw_text,
                    ) else {
                        broken += 1;
                        continue;
                    };
                    match dialogue_text(raw_text, wrap_style_2) {
                        Some(text) => {
                            let mut cue = Cue::new(start, end, text);
                            cue.style = field("style").filter(|s| !s.is_empty()).map(str::to_owned);
                            cue.speaker =
                                field("name").filter(|s| !s.is_empty()).map(str::to_owned);
                            cues.push(cue);
                        }
                        None => drawings += 1,
                    }
                }
            }
            _ => {}
        }
    }
    let mut raw = Raw::cues(cues);
    if drawings > 0 {
        raw.notes
            .push(format!("{drawings} drawing(s) or empty line(s) skipped"));
    }
    if comments > 0 {
        raw.notes
            .push(format!("{comments} comment line(s) skipped"));
    }
    if broken > 0 {
        raw.notes
            .push(format!("{broken} unreadable Dialogue line(s) skipped"));
    }
    raw
}

/// The visible text of a Dialogue line, or None when nothing but drawings or
/// override blocks is left.
fn dialogue_text(raw: &str, wrap_style_2: bool) -> Option<String> {
    let mut out = String::with_capacity(raw.len());
    let mut drawing = false;
    let mut rest = raw;
    while let Some(c) = rest.chars().next() {
        if c == '{'
            && let Some(close) = rest.find('}')
        {
            if let Some(mode) = drawing_mode(&rest[1..close]) {
                drawing = mode;
            }
            rest = &rest[close + 1..];
            continue;
        }
        if c == '\\' {
            let replacement = match rest[1..].chars().next() {
                Some('N') => Some('\n'),
                Some('n') => Some(if wrap_style_2 { '\n' } else { ' ' }),
                Some('h') => Some(' '),
                _ => None,
            };
            if let Some(r) = replacement {
                if !drawing {
                    out.push(r);
                }
                rest = &rest[2..];
                continue;
            }
        }
        if !drawing {
            out.push(c);
        }
        rest = &rest[c.len_utf8()..];
    }
    let text = tidy_space(&out);
    (!text.is_empty()).then_some(text)
}

/// The last `\pN` tag in an override block: Some(true) for drawing mode
/// (N > 0), Some(false) for `\p0`. `\pos` and `\pbo` are other tags.
fn drawing_mode(block: &str) -> Option<bool> {
    let mut mode = None;
    for tag in block.split('\\').skip(1) {
        if let Some(scale) = tag.strip_prefix('p') {
            let digits: String = scale.chars().take_while(char::is_ascii_digit).collect();
            if !digits.is_empty() && digits.len() == trim(scale).len() {
                mode = Some(digits.parse::<u32>().map_or(true, |n| n > 0));
            }
        }
    }
    mode
}

#[cfg(test)]
mod tests {
    use crate::subtitles::formats::{ParseOptions, SubtitleFormat, parse_subtitles};

    const ASS: &str = "\u{feff}[Script Info]
; Script generated by Aegisub
Title: Folge 1
ScriptType: v4.00+
WrapStyle: 0
PlayResX: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, Bold
Style: Default,Arial,60,&H00FFFFFF,0
Style: Sign,Arial,40,&H00FFFFFF,1
Style: OP Romaji,Arial,40,&H00FFFFFF,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,Translator's note: check this
Dialogue: 0,0:00:01.00,0:00:03.50,Default,Anna,0,0,0,,{\\i1}Guten Morgen,{\\i0} Herr Müller!\\NWie geht's?
Dialogue: 1,0:00:01.00,0:00:03.50,Default,Anna,0,0,0,,{\\i1}Guten Morgen,{\\i0} Herr Müller!\\NWie geht's?
Dialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\pos(960,100)\\fad(200,200)}BÄCKEREI
Dialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\p1\\pos(10,10)}m 0 0 l 100 0 100 100 0 100{\\p0}
Dialogue: 0,0:00:07.00,0:00:09.00,OP Romaji,,0,0,0,,{\\k20}Ki{\\k30}mi {\\kf40}no\\hna{\\k25}mae
Dialogue: 0,0:00:10.00,0:00:12.00,Default,,0,0,0,,soft\\nbreak {comment without backslash}here
Dialogue: 0,0:00:13.00,0:00:14.00,Default,,0,0,0,,{\\an8}{\\p2}m 0 0 b 1 1 2 2 3 3{\\p0}Text after drawing
Dialogue: broken line
";

    #[test]
    fn reads_dialogue_through_the_format_line() {
        let p = parse_subtitles(ASS, &ParseOptions::default()).unwrap();
        assert_eq!(p.format, SubtitleFormat::Ass);
        let got: Vec<_> = p
            .cues
            .iter()
            .map(|c| {
                (
                    c.start_ms,
                    c.end_ms,
                    c.text.as_str(),
                    c.style.as_deref().unwrap_or(""),
                )
            })
            .collect();
        assert_eq!(
            got,
            vec![
                (
                    1000,
                    3500,
                    "Guten Morgen, Herr Müller!\nWie geht's?",
                    "Default"
                ),
                (4000, 6000, "BÄCKEREI", "Sign"),
                (7000, 9000, "Kimi no namae", "OP Romaji"),
                (10000, 12000, "soft break here", "Default"),
                (13000, 14000, "Text after drawing", "Default"),
            ]
        );
        assert_eq!(
            p.notes,
            vec![
                "1 drawing(s) or empty line(s) skipped",
                "1 comment line(s) skipped",
                "1 unreadable Dialogue line(s) skipped",
                "1 duplicate line(s) merged",
            ]
        );
        // The Name field says who speaks; lines without one have no speaker.
        assert_eq!(p.cues[0].speaker.as_deref(), Some("Anna"));
        assert_eq!(p.cues[1].speaker, None);
    }

    #[test]
    fn follows_a_reordered_format_line_and_reads_ssa() {
        let ass = "[Script Info]\nScriptType: v4.00+\nWrapStyle: 2\n\n[Events]\nFormat: Style, End, Start, Layer, Text\nDialogue: Top,0:01:02.00,0:01:00.10,0,a\\nb, c\n";
        let p = parse_subtitles(ass, &ParseOptions::default()).unwrap();
        assert_eq!(p.cues[0].text, "a\nb, c");
        assert_eq!((p.cues[0].start_ms, p.cues[0].end_ms), (60_100, 62_000));
        assert_eq!(p.cues[0].style.as_deref(), Some("Top"));

        let ssa = "[Script Info]\nScriptType: v4.00\n\n[V4 Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:02.00,0:00:03.00,*Default,NTP,0000,0000,0000,!Effect,Hallo, Welt\n";
        let p = parse_subtitles(ssa, &ParseOptions::default()).unwrap();
        assert_eq!(p.format, SubtitleFormat::Ssa);
        assert_eq!(
            (p.cues[0].start_ms, p.cues[0].text.as_str()),
            (2000, "Hallo, Welt")
        );
        assert_eq!(p.cues[0].style.as_deref(), Some("*Default"));
    }
}
