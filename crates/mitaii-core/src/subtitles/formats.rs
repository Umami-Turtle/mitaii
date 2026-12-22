//! Every subtitle format we read, recognised by content (the file name is only
//! a hint), parsed into [`Cue`]s and tidied the same way.

use super::archive::{ArchiveKind, archive_kind};
use super::encoding::{EncodingSource, decode};
use super::{
    Cue, ass, clean_text, microdvd, parse_time, parse_vtt_or_srt, parse_youtube_json3, ttml,
};
use crate::text::trim;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SubtitleFormat {
    /// SubRip (`.srt`).
    Srt,
    /// WebVTT (`.vtt`).
    Vtt,
    /// YouTube's `fmt=json3` captions.
    Json3,
    /// Advanced SubStation Alpha (`.ass`).
    Ass,
    /// SubStation Alpha v4 (`.ssa`).
    Ssa,
    /// TTML, DFXP, IMSC, SMPTE-TT (`.ttml`, `.dfxp`, `.xml`).
    Ttml,
    /// YouTube's SubViewer variant (`.sbv`).
    Sbv,
    /// SubViewer 2 (`.sub`).
    SubViewer,
    /// MicroDVD (`.sub`): timed in frames.
    MicroDvd,
    /// MPL2 (`.txt`): timed in tenths of a second.
    Mpl2,
}

impl SubtitleFormat {
    /// The format a file name's extension suggests.
    fn from_filename(name: &str) -> Option<SubtitleFormat> {
        let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
        Some(match ext.as_str() {
            "srt" => SubtitleFormat::Srt,
            "vtt" | "webvtt" => SubtitleFormat::Vtt,
            "json" | "json3" => SubtitleFormat::Json3,
            "ass" => SubtitleFormat::Ass,
            "ssa" => SubtitleFormat::Ssa,
            "ttml" | "dfxp" | "xml" | "ttml2" | "imsc" => SubtitleFormat::Ttml,
            "sbv" => SubtitleFormat::Sbv,
            "sub" => SubtitleFormat::MicroDvd,
            "mpl" | "txt" => SubtitleFormat::Mpl2,
            _ => return None,
        })
    }
}

/// Framerate assumed for frame-timed files that do not state one: most films
/// and series are 24000/1001 frames per second.
pub const DEFAULT_FRAMERATE: f64 = 23.976;

#[derive(Debug, Clone, Default)]
pub struct ParseOptions<'a> {
    /// The file's name; its extension is used only when the content does not
    /// say what the format is.
    pub filename: Option<&'a str>,
    /// Frames per second for frame-timed formats (MicroDVD). Overrides the
    /// rate a file declares.
    pub framerate: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedSubtitles {
    pub format: SubtitleFormat,
    /// Sorted by start time; no empty lines, no exact duplicates.
    pub cues: Vec<Cue>,
    /// What was skipped, merged or assumed, in words, for showing to the user.
    pub notes: Vec<String>,
    /// The framerate frame-based times were converted with, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub framerate: Option<f64>,
    /// True when that framerate is a guess (the file did not state one and
    /// none was given): the timing may be stretched.
    pub framerate_assumed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    /// Not a subtitle format we know.
    Unrecognised,
    /// Binary data: an image-based subtitle (VobSub, PGS) or not a subtitle.
    Binary,
    /// The format was recognised but the file is broken.
    Invalid(String),
    /// An archive (zip, gzip, ...): list it and pick a file first.
    Archive,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ParseError::Unrecognised => f.write_str("not a subtitle format mitaii can read"),
            ParseError::Binary => f.write_str(
                "this is binary data, not text: image-based subtitles (VobSub .sub/.idx, Blu-ray .sup) need OCR, which is not supported",
            ),
            ParseError::Invalid(why) => write!(f, "the subtitle file is broken: {why}"),
            ParseError::Archive => f.write_str("this is an archive: list its files and open one of them"),
        }
    }
}

impl std::error::Error for ParseError {}

/// What a parser hands back before the common tidying.
pub(super) struct Raw {
    pub cues: Vec<Cue>,
    pub notes: Vec<String>,
    pub framerate: Option<f64>,
    pub framerate_assumed: bool,
}

impl Raw {
    pub fn cues(cues: Vec<Cue>) -> Raw {
        Raw {
            cues,
            notes: Vec::new(),
            framerate: None,
            framerate_assumed: false,
        }
    }
}

/// Reads subtitle text in any supported format.
pub fn parse_subtitles(text: &str, options: &ParseOptions) -> Result<ParsedSubtitles, ParseError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let format = detect_format(text, options.filename)?;
    let raw = parse_as(format, text, options)?;
    let mut notes = raw.notes;
    let cues = tidy(raw.cues, &mut notes);
    Ok(ParsedSubtitles {
        format,
        cues,
        notes,
        framerate: raw.framerate,
        framerate_assumed: raw.framerate_assumed,
    })
}

/// A subtitle file read from bytes: its text's encoding plus the parse.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleFile {
    #[serde(flatten)]
    pub parsed: ParsedSubtitles,
    /// WHATWG name of the encoding the text was in.
    pub encoding: &'static str,
    pub encoding_source: EncodingSource,
}

/// Decodes and parses a subtitle file. `lang` is the subtitle's language, if
/// known; it helps tell legacy encodings apart.
pub fn read_subtitle_file(
    bytes: &[u8],
    options: &ParseOptions,
    lang: Option<&str>,
) -> Result<SubtitleFile, ParseError> {
    if archive_kind(bytes).is_some_and(|k| k != ArchiveKind::Tar) {
        return Err(ParseError::Archive);
    }
    let decoded = decode(bytes, lang);
    if decoded.text.contains('\0') && !decoded.text.trim_start().starts_with('<') {
        return Err(ParseError::Binary);
    }
    Ok(SubtitleFile {
        parsed: parse_subtitles(&decoded.text, options)?,
        encoding: decoded.encoding,
        encoding_source: decoded.source,
    })
}

fn parse_as(format: SubtitleFormat, text: &str, options: &ParseOptions) -> Result<Raw, ParseError> {
    Ok(match format {
        SubtitleFormat::Srt | SubtitleFormat::Vtt => Raw::cues(parse_vtt_or_srt(text)),
        SubtitleFormat::Json3 => {
            Raw::cues(parse_youtube_json3(text).map_err(|e| ParseError::Invalid(e.to_string()))?)
        }
        SubtitleFormat::Ass | SubtitleFormat::Ssa => ass::parse(text),
        SubtitleFormat::Ttml => ttml::parse(text)?,
        SubtitleFormat::Sbv | SubtitleFormat::SubViewer => Raw::cues(parse_sbv(text)),
        SubtitleFormat::MicroDvd => microdvd::parse_microdvd(text, options.framerate),
        SubtitleFormat::Mpl2 => Raw::cues(microdvd::parse_mpl2(text)),
    })
}

/// Recognises the format from the text, falling back on the file name.
pub fn detect_format(text: &str, filename: Option<&str>) -> Result<SubtitleFormat, ParseError> {
    let head: String = text.chars().take(8192).collect();
    if head.chars().take(1024).any(|c| c == '\0') {
        return Err(ParseError::Binary);
    }
    let start = trim(&head);
    let lower_start: String = start.chars().take(2048).collect::<String>().to_lowercase();
    let hinted = filename.and_then(SubtitleFormat::from_filename);

    if start.starts_with('{') && start.contains("\"events\"") {
        return Ok(SubtitleFormat::Json3);
    }
    if start.starts_with("WEBVTT") {
        return Ok(SubtitleFormat::Vtt);
    }
    if start.starts_with('<') {
        if lower_start.contains("<tt") {
            return Ok(SubtitleFormat::Ttml);
        }
        if lower_start.contains("<sami") {
            return Err(ParseError::Unrecognised);
        }
    }
    let lines = || head.lines().map(trim).filter(|l| !l.is_empty());
    if lines().any(|l| {
        l.eq_ignore_ascii_case("[script info]")
            || l.eq_ignore_ascii_case("[events]")
            || l.starts_with("Dialogue:")
    }) {
        let ssa = lines().any(|l| {
            l.eq_ignore_ascii_case("[v4 styles]")
                || l.to_ascii_lowercase().replace(' ', "") == "scripttype:v4.00"
        });
        return Ok(if ssa {
            SubtitleFormat::Ssa
        } else {
            SubtitleFormat::Ass
        });
    }
    if let Some(first) = lines().next() {
        if microdvd::is_microdvd_line(first) {
            return Ok(SubtitleFormat::MicroDvd);
        }
        if microdvd::is_mpl2_line(first) {
            return Ok(SubtitleFormat::Mpl2);
        }
    }
    if lines().any(|l| l.eq_ignore_ascii_case("[information]")) {
        return Ok(SubtitleFormat::SubViewer);
    }
    if let Some(timing) = lines().find(|l| sbv_times(l).is_some()) {
        // YouTube writes milliseconds, SubViewer 2 hundredths.
        let fraction = timing
            .split(',')
            .next()
            .and_then(|t| t.rsplit_once('.'))
            .map_or(0, |(_, f)| f.len());
        return Ok(if fraction == 2 {
            SubtitleFormat::SubViewer
        } else {
            SubtitleFormat::Sbv
        });
    }
    if head.contains("-->") {
        return Ok(if hinted == Some(SubtitleFormat::Vtt) {
            SubtitleFormat::Vtt
        } else {
            SubtitleFormat::Srt
        });
    }
    // Nothing in the text decided it. A hint is only trusted for formats whose
    // parser would recognise its own content anyway, so an empty or unrelated
    // file is not reported as anything.
    match hinted {
        Some(f) if trim(text).is_empty() => Ok(f),
        _ => Err(ParseError::Unrecognised),
    }
}

/// `0:00:01.000,0:00:04.000` (SBV) or `00:00:01.00,00:00:04.00` (SubViewer).
fn sbv_times(line: &str) -> Option<(i64, i64)> {
    let (a, b) = line.split_once(',')?;
    let is_time = |s: &str| {
        let s = s.trim();
        !s.is_empty()
            && s.bytes()
                .all(|c| c.is_ascii_digit() || c == b':' || c == b'.')
            && s.matches(':').count() == 2
            && s.contains('.')
    };
    (is_time(a) && is_time(b)).then_some(())?;
    Some((parse_time(a)?, parse_time(b)?))
}

/// SBV and SubViewer 2: a `start,end` line, then the text up to a blank line.
fn parse_sbv(text: &str) -> Vec<Cue> {
    let mut cues = Vec::new();
    let mut current: Option<(i64, i64, Vec<&str>)> = None;
    let mut flush = |current: &mut Option<(i64, i64, Vec<&str>)>| {
        if let Some((start, end, lines)) = current.take() {
            let joined = lines.join("\n").replace("[br]", "\n").replace("[BR]", "\n");
            cues.push(Cue::new(start, end, clean_text(&joined)));
        }
    };
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if let Some((start, end)) = sbv_times(line) {
            flush(&mut current);
            current = Some((start, end, Vec::new()));
        } else if trim(line).is_empty() {
            flush(&mut current);
        } else if let Some((_, _, lines)) = current.as_mut() {
            lines.push(line);
        }
    }
    flush(&mut current);
    cues
}

/// The tidying every format gets: no empty or backwards lines, sorted by
/// start, and a line repeated over itself (ASS draws outlines and shadows that
/// way, TTML repeats lines per region) kept once.
fn tidy(cues: Vec<Cue>, notes: &mut Vec<String>) -> Vec<Cue> {
    let total = cues.len();
    let mut cues: Vec<Cue> = cues
        .into_iter()
        .filter(|c| !trim(&c.text).is_empty())
        .collect();
    let empty = total - cues.len();
    let before = cues.len();
    cues.retain(|c| c.end_ms > c.start_ms);
    let backwards = before - cues.len();
    cues.sort_by_key(|c| c.start_ms);
    // W61 (LANG-64): furigana drawn as lines of its own, and 漢字(かんじ), the reading in brackets.
    super::ruby::take_furigana(&mut cues);
    cues.iter_mut().for_each(super::ruby::take_bracketed);

    let mut kept: Vec<Cue> = Vec::with_capacity(cues.len());
    let mut merged = 0;
    'next: for cue in cues {
        // Duplicates start close together; looking back a few lines is enough.
        for other in kept.iter_mut().rev().take(16) {
            if other.text == cue.text && other.style == cue.style && cue.start_ms <= other.end_ms {
                other.end_ms = other.end_ms.max(cue.end_ms);
                merged += 1;
                continue 'next;
            }
        }
        kept.push(cue);
    }
    if empty > 0 {
        notes.push(format!("{empty} empty line(s) dropped"));
    }
    if backwards > 0 {
        notes.push(format!(
            "{backwards} line(s) ending before they start dropped"
        ));
    }
    if merged > 0 {
        notes.push(format!("{merged} duplicate line(s) merged"));
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitles::parse_time;

    fn parse(text: &str, filename: Option<&str>) -> ParsedSubtitles {
        parse_subtitles(
            text,
            &ParseOptions {
                filename,
                framerate: None,
            },
        )
        .unwrap()
    }

    fn summary(p: &ParsedSubtitles) -> Vec<(i64, i64, &str)> {
        p.cues
            .iter()
            .map(|c| (c.start_ms, c.end_ms, c.text.as_str()))
            .collect()
    }

    #[test]
    fn recognises_formats_by_content_not_name() {
        let srt = "1\n00:00:01,000 --> 00:00:02,000\nHallo\n";
        let p = parse(srt, Some("episode.vtt.txt"));
        assert_eq!(
            (p.format, summary(&p)),
            (SubtitleFormat::Srt, vec![(1000, 2000, "Hallo")])
        );
        assert_eq!(parse(srt, Some("x.vtt")).format, SubtitleFormat::Vtt);
        assert_eq!(
            parse("WEBVTT\n\n00:01.000 --> 00:02.000\nHi", Some("a.srt")).format,
            SubtitleFormat::Vtt
        );
        let json = r#"{"wireMagic":"pb3","events":[{"tStartMs":0,"dDurationMs":500,"segs":[{"utf8":"a"}]}]}"#;
        assert_eq!(parse(json, None).format, SubtitleFormat::Json3);
    }

    #[test]
    fn refuses_what_it_cannot_read() {
        let opts = ParseOptions::default();
        assert_eq!(
            parse_subtitles("just some prose", &opts),
            Err(ParseError::Unrecognised)
        );
        assert_eq!(
            parse_subtitles("\0\0\u{1}\u{ba}D\u{4}", &opts),
            Err(ParseError::Binary)
        );
        let sami = "<SAMI><BODY><SYNC Start=1000><P Class=KRCC>안녕</SAMI>";
        assert_eq!(parse_subtitles(sami, &opts), Err(ParseError::Unrecognised));
        assert!(matches!(
            parse_subtitles("{\"events\": 3}", &opts),
            Err(ParseError::Invalid(_))
        ));
        // An empty file with a known extension is an empty track, not an error.
        let empty = parse_subtitles(
            "\n",
            &ParseOptions {
                filename: Some("a.srt"),
                framerate: None,
            },
        )
        .unwrap();
        assert!(empty.cues.is_empty());
    }

    #[test]
    fn reads_sbv_and_subviewer() {
        let sbv = "0:00:01.000,0:00:03.500\nHello there\nsecond line\n\n0:00:04.000,0:00:05.000\n>> next\n";
        let p = parse(sbv, None);
        assert_eq!(p.format, SubtitleFormat::Sbv);
        assert_eq!(
            summary(&p),
            vec![
                (1000, 3500, "Hello there\nsecond line"),
                (4000, 5000, ">> next")
            ]
        );

        let sub = "[INFORMATION]\n[TITLE]Film\n[AUTHOR]\n[END INFORMATION]\n[SUBTITLE]\n[COLF]&HFFFFFF,[STYLE]bd,[SIZE]18,[FONT]Arial\n00:00:01.50,00:00:03.00\nErste Zeile[br]zweite Zeile\n\n00:01:00.00,00:01:02.25\nEnde\n";
        let p = parse(sub, Some("film.sub"));
        assert_eq!(p.format, SubtitleFormat::SubViewer);
        assert_eq!(
            summary(&p),
            vec![
                (1500, 3000, "Erste Zeile\nzweite Zeile"),
                (60000, 62250, "Ende")
            ]
        );
    }

    #[test]
    fn reads_files_from_bytes() {
        let srt = "1\r\n00:00:01,000 --> 00:00:02,000\r\nGrüße aus Köln\r\n";
        let bytes = encoding_rs::WINDOWS_1252.encode(srt).0.into_owned();
        let f = read_subtitle_file(&bytes, &ParseOptions::default(), Some("de")).unwrap();
        assert_eq!(
            (f.encoding, f.parsed.format),
            ("windows-1252", SubtitleFormat::Srt)
        );
        assert_eq!(f.parsed.cues[0].text, "Grüße aus Köln");

        let ass = "[Script Info]\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}你好\\N世界\r\n";
        let mut utf16 = vec![0xFF, 0xFE];
        utf16.extend(ass.encode_utf16().flat_map(u16::to_le_bytes));
        let f = read_subtitle_file(&utf16, &ParseOptions::default(), None).unwrap();
        assert_eq!(
            (f.encoding, f.parsed.format),
            ("UTF-16LE", SubtitleFormat::Ass)
        );
        assert_eq!(f.parsed.cues[0].text, "你好\n世界");

        assert_eq!(
            read_subtitle_file(b"PK\x03\x04rest", &ParseOptions::default(), None),
            Err(ParseError::Archive)
        );
        let vobsub = [
            0x00, 0x00, 0x01, 0xBA, 0x44, 0x00, 0x04, 0x00, 0x04, 0x01, 0x01, 0x89, 0xC3, 0xF8,
        ];
        assert_eq!(
            read_subtitle_file(&vobsub, &ParseOptions::default(), None),
            Err(ParseError::Binary)
        );
    }

    #[test]
    fn never_panics_on_damaged_files() {
        use crate::subtitles::align::{AlignOptions, align_to_reference, tests::Lcg};
        use crate::subtitles::archive::{extract_archive, list_archive};
        let samples: [&[u8]; 9] = [
            b"1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>Hallo</i>\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nWelt\r\n",
            b"WEBVTT\n\n00:01.000 --> 00:02.000 line:0\n<v A>Hi\n",
            b"[Script Info]\nWrapStyle: 2\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,{\\p1}m 0 0{\\p0}a\\Nb\\h{\\k20}c\n",
            b"<tt xmlns=\"http://www.w3.org/ns/ttml\" xmlns:ttp=\"http://www.w3.org/ns/ttml#parameter\" ttp:tickRate=\"10000000\" ttp:frameRate=\"24\"><body begin=\"1s\"><div><p begin=\"10000000t\" end=\"00:00:02:12.5\">a<br/>b<span begin=\"1f\">c</span></p></div></body></tt>",
            b"{1}{1}23.976\n{24}{48}{y:i}Hallo|Welt\n{50}{}x\n",
            b"[10][20]/a|b\n[30][]c\n",
            b"0:00:01.000,0:00:02.000\nHallo\n\n0:00:03.000,0:00:04.000\nWelt\n",
            b"{\"events\":[{\"tStartMs\":0,\"dDurationMs\":5,\"segs\":[{\"utf8\":\"a\",\"tOffsetMs\":1}]}]}",
            b"[INFORMATION]\n[END INFORMATION]\n00:00:01.00,00:00:02.00\na[br]b\n",
        ];
        let mut zip = Vec::new();
        {
            // A stored zip entry, built by hand: local header, data, directory, end record.
            let data = samples[0];
            let crc = crate::subtitles::archive::tests::crc32_for_tests(data);
            let mut common = vec![20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            common.extend_from_slice(&crc.to_le_bytes());
            common.extend_from_slice(&(data.len() as u32).to_le_bytes());
            common.extend_from_slice(&(data.len() as u32).to_le_bytes());
            common.extend_from_slice(&[5, 0, 0, 0]);
            zip.extend_from_slice(b"PK\x03\x04");
            zip.extend_from_slice(&common);
            zip.extend_from_slice(b"a.srt");
            zip.extend_from_slice(data);
            let dir = zip.len() as u32;
            zip.extend_from_slice(b"PK\x01\x02\x14\x00");
            zip.extend_from_slice(&common);
            zip.extend_from_slice(&[0; 10]);
            zip.extend_from_slice(&0u32.to_le_bytes());
            zip.extend_from_slice(b"a.srt");
            let dir_len = zip.len() as u32 - dir;
            zip.extend_from_slice(b"PK\x05\x06\0\0\0\0\x01\0\x01\0");
            zip.extend_from_slice(&dir_len.to_le_bytes());
            zip.extend_from_slice(&dir.to_le_bytes());
            zip.extend_from_slice(&[0, 0]);
        }
        assert_eq!(extract_archive(&zip, "a.srt").unwrap(), samples[0]);
        let mut rng = Lcg(42);
        let noise = b"0123456789:,.-->{}[]<>/\\|\n\r \0\xff\xfe\xc3PK";
        for round in 0..3000 {
            let mut bytes = if round % 10 == 0 {
                zip.clone()
            } else {
                samples[round % samples.len()].to_vec()
            };
            for _ in 0..1 + rng.next(6) {
                let at = rng.next(bytes.len() as u64 + 1) as usize;
                match rng.next(3) {
                    0 if at < bytes.len() => {
                        bytes[at] = noise[rng.next(noise.len() as u64) as usize]
                    }
                    1 => bytes.insert(at, noise[rng.next(noise.len() as u64) as usize]),
                    _ => bytes.truncate(at.max(1)),
                }
            }
            let options = ParseOptions {
                filename: Some(["a.srt", "a.sub", "a.ass", "a.xml", "a"][round % 5]),
                framerate: None,
            };
            if let Ok(file) =
                read_subtitle_file(&bytes, &options, Some(["de", "ja", "zh", "x"][round % 4]))
            {
                align_to_reference(
                    &file.parsed.cues,
                    &file.parsed.cues,
                    &AlignOptions::default(),
                );
            }
            let _ = parse_subtitles(&String::from_utf8_lossy(&bytes), &options);
            if let Ok(entries) = list_archive(&bytes) {
                for e in entries {
                    let _ = extract_archive(&bytes, &e.name);
                }
            }
        }
        // Absurd times.
        let absurd = vec![
            Cue::new(i64::MIN, i64::MAX, "a"),
            Cue::new(i64::MAX - 1, i64::MAX, "b"),
            Cue::new(0, 1, "c"),
        ];
        align_to_reference(&absurd, &absurd, &AlignOptions::default());
        assert_eq!(parse_time("99999999999999999999:00:00.000"), None);
    }

    #[test]
    fn tidies_every_format_alike() {
        let srt = "3\n00:00:05,000 --> 00:00:06,000\nlater\n\n1\n00:00:01,000 --> 00:00:03,000\nsame\n\n2\n00:00:02,500 --> 00:00:04,000\nsame\n\n4\n00:00:07,000 --> 00:00:07,000\nzero\n\n5\n00:00:09,000 --> 00:00:08,000\nbackwards\n\n6\n00:00:10,000 --> 00:00:11,000\n<i> </i>\n";
        let p = parse(srt, None);
        assert_eq!(
            summary(&p),
            vec![(1000, 4000, "same"), (5000, 6000, "later")]
        );
        assert_eq!(
            p.notes,
            vec![
                "2 line(s) ending before they start dropped",
                "1 duplicate line(s) merged"
            ]
        );
    }
}
