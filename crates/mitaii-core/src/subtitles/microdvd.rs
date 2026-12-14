//! MicroDVD (`{start}{end}text`, timed in video frames) and MPL2
//! (`[start][end]text`, timed in tenths of a second).
//!
//! MicroDVD times only mean something with the video's framerate. A file may
//! state it in a first line `{1}{1}23.976`; otherwise the caller's rate is used,
//! or 23.976 is assumed and reported.

use super::formats::{DEFAULT_FRAMERATE, Raw};
use super::{Cue, tidy_space};
use crate::text::trim;

/// `{123}{456}` or `{123}{}` at the start of a line, and the rest.
fn microdvd_parts(line: &str) -> Option<(u64, Option<u64>, &str)> {
    let rest = line.strip_prefix('{')?;
    let (start, rest) = rest.split_once('}')?;
    let rest = rest.strip_prefix('{')?;
    let (end, text) = rest.split_once('}')?;
    let start = start.trim().parse().ok()?;
    let end = match end.trim() {
        "" => None,
        e => Some(e.parse().ok()?),
    };
    Some((start, end, text))
}

fn mpl2_parts(line: &str) -> Option<(u64, Option<u64>, &str)> {
    let rest = line.strip_prefix('[')?;
    let (start, rest) = rest.split_once(']')?;
    let rest = rest.strip_prefix('[')?;
    let (end, text) = rest.split_once(']')?;
    let start = start.trim().parse().ok()?;
    let end = match end.trim() {
        "" => None,
        e => Some(e.parse().ok()?),
    };
    Some((start, end, text))
}

pub(super) fn is_microdvd_line(line: &str) -> bool {
    microdvd_parts(line).is_some()
}

pub(super) fn is_mpl2_line(line: &str) -> bool {
    mpl2_parts(line).is_some()
}

/// Line text: `|` breaks lines, a leading `/` marks italics, `{y:i}`-style
/// codes set formatting.
fn line_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        if c == '{'
            && let Some(close) = rest.find('}')
            && rest[1..close].chars().nth(1) == Some(':')
        {
            rest = &rest[close + 1..];
            continue;
        }
        out.push(if c == '|' { '\n' } else { c });
        rest = &rest[c.len_utf8()..];
    }
    let lines: Vec<&str> = out
        .split('\n')
        .map(|l| trim(l).trim_start_matches('/'))
        .collect();
    tidy_space(&lines.join("\n"))
}

/// Fills in missing ends: until the next line, at most `longest` later.
fn close_open_ends(times: &mut [(f64, Option<f64>, String)], longest: f64) -> Vec<Cue> {
    times.sort_by(|a, b| a.0.total_cmp(&b.0));
    (0..times.len())
        .map(|i| {
            let (start, end, ref text) = times[i];
            let end = end.unwrap_or_else(|| {
                times
                    .get(i + 1)
                    .map_or(start + longest, |next| next.0.min(start + longest))
            });
            Cue::new(start.round() as i64, end.round() as i64, text.clone())
        })
        .collect()
}

pub(super) fn parse_microdvd(text: &str, framerate: Option<f64>) -> Raw {
    let mut lines: Vec<(u64, Option<u64>, &str)> = text
        .lines()
        .filter_map(|l| microdvd_parts(trim(l)))
        .collect();
    // A first line `{1}{1}23.976` (or `{0}{0}25`) states the framerate.
    let declared = lines.first().and_then(|(start, end, text)| {
        let fps = trim(text).parse::<f64>().ok()?;
        (*start <= 1 && end.is_none_or(|e| e <= 1) && (1.0..=200.0).contains(&fps)).then_some(fps)
    });
    if declared.is_some() {
        lines.remove(0);
    }
    let given = framerate.filter(|f| f.is_finite() && *f > 0.0);
    let fps = given.or(declared).unwrap_or(DEFAULT_FRAMERATE);
    let ms = |frame: u64| frame as f64 * 1000.0 / fps;
    let mut times: Vec<_> = lines
        .into_iter()
        .map(|(start, end, text)| (ms(start), end.map(ms), line_text(text)))
        .collect();
    let mut raw = Raw::cues(close_open_ends(&mut times, 5000.0));
    raw.framerate = Some(fps);
    raw.framerate_assumed = given.is_none() && declared.is_none();
    if raw.framerate_assumed {
        raw.notes.push(format!(
            "frame-timed file with no framerate: {DEFAULT_FRAMERATE} fps assumed"
        ));
    }
    raw
}

pub(super) fn parse_mpl2(text: &str) -> Vec<Cue> {
    let mut times: Vec<_> = text
        .lines()
        .filter_map(|l| mpl2_parts(trim(l)))
        .map(|(start, end, text)| {
            (
                start as f64 * 100.0,
                end.map(|e| e as f64 * 100.0),
                line_text(text),
            )
        })
        .collect();
    close_open_ends(&mut times, 5000.0)
}

#[cfg(test)]
mod tests {
    use crate::subtitles::formats::{ParseOptions, SubtitleFormat, parse_subtitles};

    fn parse(text: &str, framerate: Option<f64>) -> crate::subtitles::formats::ParsedSubtitles {
        parse_subtitles(
            text,
            &ParseOptions {
                filename: Some("film.sub"),
                framerate,
            },
        )
        .unwrap()
    }

    #[test]
    fn reads_microdvd_and_reports_an_assumed_framerate() {
        let sub = "{24}{72}{y:i}Hallo|/Welt\n{100}{}Kein Ende\n{120}{168}{c:$0000ff}Rot\n";
        let p = parse(sub, None);
        assert_eq!(p.format, SubtitleFormat::MicroDvd);
        assert_eq!((p.framerate, p.framerate_assumed), (Some(23.976), true));
        assert_eq!(
            p.notes,
            vec!["frame-timed file with no framerate: 23.976 fps assumed"]
        );
        let got: Vec<_> = p
            .cues
            .iter()
            .map(|c| (c.start_ms, c.end_ms, c.text.as_str()))
            .collect();
        let f = |frames: f64| (frames * 1000.0 / 23.976).round() as i64;
        assert_eq!(
            got,
            vec![
                (f(24.0), f(72.0), "Hallo\nWelt"),
                (f(100.0), f(120.0), "Kein Ende"),
                (f(120.0), f(168.0), "Rot")
            ]
        );
    }

    #[test]
    fn uses_the_declared_or_given_framerate() {
        let sub = "{1}{1}25.000\n{25}{50}Eins\n";
        let p = parse(sub, None);
        assert_eq!(
            (p.framerate, p.framerate_assumed, p.notes.len()),
            (Some(25.0), false, 0)
        );
        assert_eq!((p.cues[0].start_ms, p.cues[0].end_ms), (1000, 2000));
        let p = parse(sub, Some(50.0));
        assert_eq!(
            (p.cues[0].start_ms, p.cues[0].end_ms, p.framerate_assumed),
            (500, 1000, false)
        );
    }

    #[test]
    fn reads_mpl2() {
        let p = parse_subtitles(
            "[10][25]/Kursiv|normal\n[30][]offen\n",
            &ParseOptions::default(),
        )
        .unwrap();
        assert_eq!(p.format, SubtitleFormat::Mpl2);
        let got: Vec<_> = p
            .cues
            .iter()
            .map(|c| (c.start_ms, c.end_ms, c.text.as_str()))
            .collect();
        assert_eq!(
            got,
            vec![(1000, 2500, "Kursiv\nnormal"), (3000, 8000, "offen")]
        );
    }
}
