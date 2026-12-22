//! Advanced SubStation Alpha (ASS) and SubStation Alpha v4 (SSA).
//!
//! Only `Dialogue:` lines in `[Events]` matter, read through the section's
//! `Format:` line (fields may come in any order). Override blocks `{...}` are
//! removed, `\N` is a line break, `\h` a space, and `\n` a line break only in
//! wrap style 2 (elsewhere a space, as renderers treat it). Vector drawings
//! (`{\p1}m 0 0 l ...`) are not text and are dropped.
//!
//! Lines that are not speech keep saying so (W63, SUB-23). A line is a song
//! when it carries karaoke timing (`\k`) or its style is named like one, and
//! a sign when its style is named like one or it is placed somewhere in the
//! picture where dialogue is not. Both keep their place, and a karaoke line
//! the time of each syllable. Effects made from a karaoke line (one event per
//! syllable and layer, effect `fx`) are dropped for the line they were made
//! from, which the maker leaves in the file as a comment.

use super::formats::Raw;
use super::{Cue, CuePlace, CueRole, CueWord, parse_time, tidy_space};
use crate::text::trim;
use std::collections::HashMap;

const DEFAULT_FORMAT: [&str; 10] = [
    "layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text",
];

/// The size positions are given in when the file does not say (libass's).
const DEFAULT_RES: (f32, f32) = (384.0, 288.0);

/// One event as read, before the file is looked at as a whole.
struct Event {
    cue: Cue,
    tags: Tags,
    /// Made by a karaoke template (effect `fx`).
    fx: bool,
    /// A karaoke line kept as a comment, which effects were made from.
    source: bool,
}

/// What a line's override blocks say about where it is.
#[derive(Default, Clone, Copy)]
struct Tags {
    an: Option<u8>,
    pos: Option<(f32, f32)>,
}

pub(super) fn parse(text: &str) -> Raw {
    let mut section = String::new();
    let mut format: Vec<String> = DEFAULT_FORMAT.iter().map(|s| (*s).to_owned()).collect();
    let mut style_format: Vec<String> = Vec::new();
    let mut alignments: HashMap<String, u8> = HashMap::new();
    let (mut res_x, mut res_y) = (None, None);
    let mut wrap_style_2 = false;
    let mut events: Vec<Event> = Vec::new();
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
                let size = || value.trim().parse::<f32>().ok().filter(|v| *v > 0.0);
                if key.eq_ignore_ascii_case("WrapStyle") {
                    wrap_style_2 = value.trim() == "2";
                } else if key.eq_ignore_ascii_case("PlayResX") {
                    res_x = size();
                } else if key.eq_ignore_ascii_case("PlayResY") {
                    res_y = size();
                }
            }
            "[v4+ styles]" | "[v4 styles]" => {
                if key.eq_ignore_ascii_case("Format") {
                    style_format = columns(value);
                } else if key.eq_ignore_ascii_case("Style") {
                    let fields: Vec<&str> = value.split(',').map(str::trim).collect();
                    let field = |name: &str| {
                        let i = style_format.iter().position(|f| f == name)?;
                        fields.get(i).copied()
                    };
                    if let (Some(name), Some(n)) = (
                        field("name"),
                        field("alignment").and_then(|a| a.parse::<u8>().ok()),
                    ) {
                        let an = if section == "[v4 styles]" { legacy(n) } else { n };
                        if (1..=9).contains(&an) {
                            alignments.insert(name.to_owned(), an);
                        }
                    }
                }
            }
            "[events]" => {
                if key.eq_ignore_ascii_case("Format") {
                    format = columns(value);
                    continue;
                }
                let comment = key == "Comment";
                if !comment && key != "Dialogue" {
                    continue;
                }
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
                let effect = field("effect").unwrap_or("");
                if comment {
                    comments += 1;
                    if !effect.eq_ignore_ascii_case("karaoke") {
                        continue;
                    }
                }
                let (Some(start), Some(end), Some(raw_text)) = (
                    field("start").and_then(parse_time),
                    field("end").and_then(parse_time),
                    raw_text,
                ) else {
                    if !comment {
                        broken += 1;
                    }
                    continue;
                };
                let Some(read) = dialogue_text(raw_text, wrap_style_2, start) else {
                    if !comment {
                        drawings += 1;
                    }
                    continue;
                };
                let mut cue = Cue::new(start, end, read.text);
                cue.style = field("style").filter(|s| !s.is_empty()).map(str::to_owned);
                cue.speaker = field("name").filter(|s| !s.is_empty()).map(str::to_owned);
                cue.words = read.syllables;
                events.push(Event {
                    cue,
                    tags: read.tags,
                    fx: effect.eq_ignore_ascii_case("fx"),
                    source: comment,
                });
            }
            _ => {}
        }
    }

    // Karaoke effects: one event per syllable and layer. The line they were
    // made from says the same readably; without it, whole lines are kept.
    let sources = events.iter().any(|e| e.source) && events.iter().any(|e| e.fx);
    let before = events.len();
    events.retain(|e| {
        if e.source {
            sources
        } else {
            !e.fx || (!sources && e.cue.text.chars().count() > 6)
        }
    });
    let effects = before - events.len();
    if sources {
        comments -= events.iter().filter(|e| e.source).count();
    }

    let res = match (res_x, res_y) {
        (Some(x), Some(y)) => (x, y),
        (Some(x), None) => (x, x * 0.75),
        (None, Some(y)) => (y / 0.75, y),
        (None, None) => DEFAULT_RES,
    };
    let main = main_style(&events);
    let cues = events
        .into_iter()
        .map(|e| classify(e, main.as_deref(), &alignments, res))
        .collect();

    let mut raw = Raw::cues(cues);
    if drawings > 0 {
        raw.notes
            .push(format!("{drawings} drawing(s) or empty line(s) skipped"));
    }
    if comments > 0 {
        raw.notes
            .push(format!("{comments} comment line(s) skipped"));
    }
    if effects > 0 {
        raw.notes
            .push(format!("{effects} karaoke effect line(s) skipped"));
    }
    if broken > 0 {
        raw.notes
            .push(format!("{broken} unreadable Dialogue line(s) skipped"));
    }
    raw
}

fn columns(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(|f| f.trim().to_ascii_lowercase())
        .collect()
}

/// SSA's alignment numbers (1–3 at the bottom, +4 at the top, +8 in the
/// middle) as number-pad ones.
fn legacy(n: u8) -> u8 {
    match n {
        1..=3 => n,
        5..=7 => n + 2,
        9..=11 => n - 5,
        _ => 0,
    }
}

/// The words a style's name is made of: "OP_Romaji2" gives op, romaji.
fn name_words(style: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut lower = false;
    for c in style.chars() {
        // "SignTop" is two words, "OPENING" one.
        if !c.is_alphabetic() || (c.is_uppercase() && lower) {
            words.push(String::new());
        }
        if c.is_alphabetic() {
            words
                .last_mut()
                .expect("never empty")
                .extend(c.to_lowercase());
        }
        lower = c.is_lowercase();
    }
    words.retain(|w| !w.is_empty());
    words
}

/// What a style's name says its lines are.
fn role_of_style(style: &str) -> Option<CueRole> {
    const SONG: [&str; 14] = [
        "op", "ed", "opening", "ending", "song", "songs", "lyrics", "lyric", "karaoke", "kara",
        "insert", "romaji", "lied", "歌詞",
    ];
    const SIGN: [&str; 16] = [
        "sign", "signs", "signes", "schild", "schilder", "typeset", "typesetting", "ts", "title",
        "titel", "eyecatch", "screen", "onscreen", "letter", "logo", "看板",
    ];
    let words = name_words(style);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    if has(&SONG) {
        Some(CueRole::Song)
    } else if has(&SIGN) {
        Some(CueRole::Sign)
    } else {
        None
    }
}

/// The style most lines are in, songs and signs by name left out: the
/// dialogue's.
fn main_style(events: &[Event]) -> Option<String> {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for e in events {
        let style = e.cue.style.as_deref().unwrap_or("");
        if e.cue.words.is_none() && role_of_style(style).is_none() {
            *counts.entry(style).or_default() += 1;
        }
    }
    counts
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(a.0)))
        .map(|(s, _)| s.to_owned())
}

/// Sets what a line is and where it goes.
fn classify(
    event: Event,
    main: Option<&str>,
    alignments: &HashMap<String, u8>,
    (width, height): (f32, f32),
) -> Cue {
    let Event { mut cue, tags, .. } = event;
    let style = cue.style.as_deref().unwrap_or("");
    let an = tags
        .an
        .or_else(|| alignments.get(style).copied())
        .unwrap_or(2);
    let point = tags
        .pos
        .map(|(x, y)| (x / width, y / height))
        .filter(|(x, y)| x.is_finite() && y.is_finite());
    let named = role_of_style(style);
    cue.role = if cue.words.is_some() || named == Some(CueRole::Song) {
        Some(CueRole::Song)
    } else if named == Some(CueRole::Sign) {
        Some(CueRole::Sign)
    } else if let Some((x, y)) = point {
        // Dialogue is sometimes placed by hand too: in its own style, in the
        // middle of the top or the bottom.
        let speech = main == Some(style)
            && (0.3..=0.7).contains(&x)
            && !(0.25..0.75).contains(&y);
        (!speech).then_some(CueRole::Sign)
    } else {
        None
    };
    cue.place = match point {
        Some((x, y)) => Some(CuePlace {
            an,
            x: Some((x.clamp(0.0, 1.0) * 1000.0).round() / 1000.0),
            y: Some((y.clamp(0.0, 1.0) * 1000.0).round() / 1000.0),
        }),
        None => (an != 2).then_some(CuePlace { an, x: None, y: None }),
    };
    cue
}

/// A Dialogue line's text field, read.
struct Text {
    text: String,
    tags: Tags,
    /// Each syllable of a karaoke line with the time it is sung.
    syllables: Option<Vec<CueWord>>,
}

/// The visible text of a Dialogue line, or None when nothing but drawings or
/// override blocks is left.
fn dialogue_text(raw: &str, wrap_style_2: bool, start_ms: i64) -> Option<Text> {
    let mut out = String::with_capacity(raw.len());
    let mut drawing = false;
    let mut tags = Tags::default();
    // Where each syllable starts in `out`, and when it is sung.
    let mut beats: Vec<(usize, i64)> = Vec::new();
    let mut clock = 0;
    let mut length = 0;
    let mut rest = raw;
    while let Some(c) = rest.chars().next() {
        if c == '{'
            && let Some(close) = rest.find('}')
        {
            let block = &rest[1..close];
            if let Some(mode) = drawing_mode(block) {
                drawing = mode;
            }
            read_tags(block, &mut tags);
            for centis in karaoke(block) {
                // The syllable's own time starts when the one before it ends.
                clock += length;
                length = centis * 10;
                beats.push((out.len(), start_ms + clock));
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
    if text.is_empty() {
        return None;
    }
    let syllables: Vec<CueWord> = beats
        .iter()
        .enumerate()
        .filter_map(|(i, &(at, start_ms))| {
            let end = beats.get(i + 1).map_or(out.len(), |b| b.0);
            let text = trim(&out[at..end]);
            (!text.is_empty()).then(|| CueWord {
                text: text.to_owned(),
                start_ms,
                conf: None,
            })
        })
        .collect();
    Some(Text {
        text,
        tags,
        // One beat for the whole line is an effect, not karaoke.
        syllables: (syllables.len() > 1).then_some(syllables),
    })
}

/// The lengths of `\k`, `\K`, `\kf` and `\ko` tags, in hundredths of a second.
fn karaoke(block: &str) -> impl Iterator<Item = i64> + '_ {
    block.split('\\').skip(1).filter_map(|tag| {
        let rest = tag.strip_prefix(['k', 'K'])?;
        let rest = rest.strip_prefix(['f', 'o']).unwrap_or(rest);
        trim(rest).parse::<f64>().ok().map(|v| v.clamp(0.0, 1e6) as i64)
    })
}

/// `\anN`, `\aN`, `\pos(x,y)` and `\move(x1,y1,…)`; the first of each wins, as
/// renderers have it.
fn read_tags(block: &str, tags: &mut Tags) {
    for tag in block.split('\\').skip(1) {
        let tag = trim(tag);
        if let Some(n) = tag.strip_prefix("an") {
            let an = n.parse::<u8>().ok().filter(|n| (1..=9).contains(n));
            tags.an = tags.an.or(an);
        } else if let Some(n) = tag.strip_prefix('a').and_then(|n| n.parse::<u8>().ok()) {
            tags.an = tags.an.or(Some(legacy(n)).filter(|n| *n > 0));
        } else if let Some(args) = tag
            .strip_prefix("pos(")
            .or_else(|| tag.strip_prefix("move("))
        {
            let mut numbers = args
                .trim_end_matches(')')
                .split(',')
                .map(|n| trim(n).parse::<f32>().ok());
            if let (Some(Some(x)), Some(Some(y))) = (numbers.next(), numbers.next()) {
                tags.pos = tags.pos.or(Some((x, y)));
            }
        }
    }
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
    use crate::subtitles::CueRole;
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

    /// (text, role, place as `an@x,y`)
    fn laid_out(ass: &str) -> Vec<(String, Option<CueRole>, String)> {
        parse_subtitles(ass, &ParseOptions::default())
            .unwrap()
            .cues
            .into_iter()
            .map(|c| {
                let place = c.place.map_or(String::new(), |p| match (p.x, p.y) {
                    (Some(x), Some(y)) => format!("{}@{x},{y}", p.an),
                    _ => p.an.to_string(),
                });
                (c.text, c.role, place)
            })
            .collect()
    }

    #[test]
    fn tells_signs_and_songs_from_speech_and_keeps_their_place() {
        let ass = "[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, Alignment, MarginL
Style: Dialog,Arial,60,2,10
Style: DialogTop,Arial,60,8,10
Style: SignTop,Arial,40,7,10
Style: OP_Kanji,Arial,40,8,10
Style: Hinweis,Arial,40,5,10

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Dialog,,0,0,0,,Guten Morgen.
Dialogue: 0,0:00:02.00,0:00:03.00,Dialog,,0,0,0,,{\\an8}Oben gesprochen.
Dialogue: 0,0:00:03.00,0:00:04.00,Dialog,,0,0,0,,{\\an8\\pos(960,60)}Von Hand nach oben.
Dialogue: 0,0:00:04.00,0:00:05.00,Dialog,,0,0,0,,{\\pos(300,540)}Ein Schild im Bild
Dialogue: 0,0:00:05.00,0:00:06.00,DialogTop,,0,0,0,,Auch gesprochen.
Dialogue: 0,0:00:06.00,0:00:07.00,SignTop,,0,0,0,,BÄCKEREI
Dialogue: 0,0:00:07.00,0:00:08.00,Hinweis,,0,0,0,,{\\an5\\move(480,270,900,270)}Zwei Jahre später
Dialogue: 0,0:00:08.00,0:00:09.00,OP_Kanji,,0,0,0,,君の名前
";
        use CueRole::{Sign, Song};
        let want: Vec<(String, Option<CueRole>, String)> = [
            ("Guten Morgen.", None, ""),
            ("Oben gesprochen.", None, "8"),
            ("Von Hand nach oben.", None, "8@0.5,0.056"),
            ("Ein Schild im Bild", Some(Sign), "2@0.156,0.5"),
            ("Auch gesprochen.", None, "8"),
            ("BÄCKEREI", Some(Sign), "7"),
            ("Zwei Jahre später", Some(Sign), "5@0.25,0.25"),
            ("君の名前", Some(Song), "8"),
        ]
        .into_iter()
        .map(|(t, r, p)| (t.to_owned(), r, p.to_owned()))
        .collect();
        assert_eq!(laid_out(ass), want);
    }

    #[test]
    fn times_the_syllables_of_a_karaoke_line() {
        let cues = parse_subtitles(ASS, &ParseOptions::default()).unwrap().cues;
        let song = cues.iter().find(|c| c.text == "Kimi no namae").unwrap();
        assert_eq!(song.role, Some(CueRole::Song));
        let sung: Vec<_> = song
            .words
            .as_ref()
            .unwrap()
            .iter()
            .map(|w| (w.text.as_str(), w.start_ms))
            .collect();
        assert_eq!(
            sung,
            vec![("Ki", 7000), ("mi", 7200), ("no na", 7500), ("mae", 7900)]
        );
        // Ordinary lines have no syllables.
        assert!(cues.iter().filter(|c| c.text != "Kimi no namae").all(|c| c.words.is_none()));
    }

    #[test]
    fn keeps_the_line_karaoke_effects_were_made_from() {
        let events = "[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
        let fx = "Dialogue: 0,0:00:01.00,0:00:01.50,ED,,0,0,0,fx,{\\pos(100,50)}Ki\nDialogue: 1,0:00:01.00,0:00:01.50,ED,,0,0,0,fx,{\\pos(100,50)\\blur4}Ki\nDialogue: 0,0:00:01.50,0:00:02.00,ED,,0,0,0,fx,{\\pos(140,50)}mi\n";
        let source = "Comment: 0,0:00:01.00,0:00:02.00,ED,,0,0,0,karaoke,{\\k50}Ki{\\k50}mi\n";
        let talk = "Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Hallo.\n";
        let p = parse_subtitles(&format!("{events}{source}{fx}{talk}"), &ParseOptions::default()).unwrap();
        let texts: Vec<_> = p.cues.iter().map(|c| (c.text.as_str(), c.role)).collect();
        assert_eq!(texts, vec![("Kimi", Some(CueRole::Song)), ("Hallo.", None)]);
        assert_eq!(p.notes, vec!["3 karaoke effect line(s) skipped"]);
        // Without the source line, single syllables only flicker: left out.
        let p = parse_subtitles(&format!("{events}{fx}{talk}"), &ParseOptions::default()).unwrap();
        assert_eq!(p.cues.len(), 1);
    }

    #[test]
    fn reads_ssa_alignment() {
        let ssa = "[Script Info]\nScriptType: v4.00\n\n[V4 Styles]\nFormat: Name, Fontname, Alignment\nStyle: Default,Arial,2\nStyle: Oben,Arial,6\n\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Oben,,0,0,0,,a\nDialogue: Marked=0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\a11}b\n";
        let places: Vec<_> = laid_out(ssa).into_iter().map(|c| c.2).collect();
        assert_eq!(places, vec!["8", "6"]);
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
