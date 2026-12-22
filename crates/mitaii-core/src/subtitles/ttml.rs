//! TTML and its profiles: DFXP (Netflix and many broadcasters), IMSC, EBU-TT-D,
//! SMPTE-TT.
//!
//! Each timed `<p>` is a cue; a `<p>` without times whose `<span>`s carry them
//! gives one cue per span. Times are relative to the enclosing timed elements
//! (`<body>`, `<div>`). Time expressions: clock times (`00:00:01.5`), clock
//! times with frames (`00:00:01:12`), and offsets in hours, minutes, seconds,
//! milliseconds, frames or ticks (`1.5s`, `36f`, `15000000t`), using the
//! document's `ttp:frameRate`, `ttp:frameRateMultiplier`, `ttp:subFrameRate`
//! and `ttp:tickRate`.
//!
//! Ruby (IMSC 1.1, Netflix's Japanese subtitles): the readings, marked
//! `tts:ruby="text"` on the element or on a style it refers to, go beside
//! the line (`ruby.rs`, LANG-64); the base text is the line. Lines shown at
//! the same time in different places (separate `<p>`s with equal times) become
//! one line, in document order.

use std::collections::HashMap;

use super::formats::{ParseError, Raw};
use super::ruby::{CLOSE, MIDDLE, OPEN};
use super::{Cue, tidy_space};
use roxmltree::{Document, Node, ParsingOptions};

struct Rates {
    /// Effective frames per second (frame rate times its multiplier).
    frame: f64,
    sub_frame: f64,
    tick: f64,
}

pub(super) fn parse(text: &str) -> Result<Raw, ParseError> {
    let options = ParsingOptions {
        allow_dtd: true,
        nodes_limit: 2_000_000,
        ..ParsingOptions::default()
    };
    let doc = Document::parse_with_options(text, options)
        .map_err(|e| ParseError::Invalid(e.to_string()))?;
    let root = doc.root_element();
    if root.tag_name().name() != "tt" {
        return Err(ParseError::Invalid("no <tt> element".to_owned()));
    }
    let rates = rates(root);
    let ruby = ruby_styles(root);
    let mut out = Vec::new();
    let mut untimed = 0;
    // Walking from the root reaches <body> (and skips <head>), so the body's
    // own times count too.
    walk(root, 0.0, None, &rates, &ruby, &mut out, &mut untimed);
    // A cue with a start but no end lasts until the next one (or 4 s).
    out.sort_by(|a, b| a.0.total_cmp(&b.0));
    // Lines shown together in different regions: one line (the sort is stable).
    out.dedup_by(|later, kept| {
        let together = later.0 == kept.0 && later.1 == kept.1 && later.1.is_some();
        if together && later.2 != kept.2 {
            kept.2 = format!("{}\n{}", kept.2, later.2);
        }
        together
    });
    let cues = (0..out.len())
        .map(|i| {
            let (start, end, ref text) = out[i];
            let end = end.unwrap_or_else(|| out.get(i + 1).map_or(start + 4000.0, |next| next.0));
            let (text, readings) = super::ruby::take(text); // W61
            let mut cue = Cue::new(start.round() as i64, end.round() as i64, text);
            cue.ruby = readings;
            cue
        })
        .collect();
    let mut raw = Raw::cues(cues);
    if untimed > 0 {
        raw.notes
            .push(format!("{untimed} line(s) without times skipped"));
    }
    Ok(raw)
}

/// Ruby roles whose text is a reading or its brackets, not the line itself.
const RUBY_DROPPED: [&str; 3] = ["text", "textContainer", "delimiter"];

/// The ruby role each style gives, by the style's id.
fn ruby_styles<'a>(root: Node<'a, '_>) -> HashMap<&'a str, &'a str> {
    root.descendants()
        .filter(|n| n.tag_name().name() == "style")
        .filter_map(|n| Some((attr(n, "id")?, attr(n, "ruby")?)))
        .collect()
}

/// An element's part in ruby, by its own `tts:ruby` or a style it refers to.
fn ruby_role<'a>(node: Node<'a, '_>, ruby: &HashMap<&str, &'a str>) -> Option<&'a str> {
    attr(node, "ruby").or_else(|| attr(node, "style")?.split_whitespace().find_map(|id| ruby.get(id).copied()))
}

/// Whether an element is a ruby reading or its brackets.
fn is_ruby_reading<'a>(node: Node<'a, '_>, ruby: &HashMap<&str, &'a str>) -> bool {
    ruby_role(node, ruby).is_some_and(|r| RUBY_DROPPED.contains(&r))
}

fn attr<'a>(node: Node<'a, '_>, local: &str) -> Option<&'a str> {
    node.attributes()
        .find(|a| a.name() == local)
        .map(|a| a.value())
}

fn rates(tt: Node) -> Rates {
    let number = |name| {
        attr(tt, name)
            .and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|v| *v > 0.0)
    };
    let frame_rate = number("frameRate");
    let multiplier = attr(tt, "frameRateMultiplier")
        .and_then(|v| {
            let mut parts = v.split_whitespace().map(|p| p.parse::<f64>().ok());
            match (parts.next()??, parts.next()??) {
                (n, d) if n > 0.0 && d > 0.0 => Some(n / d),
                _ => None,
            }
        })
        .unwrap_or(1.0);
    let sub_frame = number("subFrameRate").unwrap_or(1.0);
    let frame = frame_rate.unwrap_or(30.0) * multiplier;
    // TTML: without a tick rate, ticks are sub-frames when a frame rate is
    // given, otherwise one per second.
    let tick = number("tickRate").unwrap_or(if frame_rate.is_some() {
        frame * sub_frame
    } else {
        1.0
    });
    Rates {
        frame,
        sub_frame,
        tick,
    }
}

/// Collects timed lines under `node`. `offset` is the begin time of the
/// enclosing timed element; `parent_end` its end.
fn walk<'a>(
    node: Node<'a, '_>,
    offset: f64,
    parent_end: Option<f64>,
    rates: &Rates,
    ruby: &HashMap<&str, &'a str>,
    out: &mut Vec<(f64, Option<f64>, String)>,
    untimed: &mut usize,
) {
    for child in node.children().filter(Node::is_element) {
        let name = child.tag_name().name();
        let begin = attr(child, "begin").and_then(|t| time(t, rates));
        let start = offset + begin.unwrap_or(0.0);
        let end = attr(child, "end")
            .and_then(|t| time(t, rates))
            .map(|e| offset + e)
            .or_else(|| {
                attr(child, "dur")
                    .and_then(|t| time(t, rates))
                    .map(|d| start + d)
            })
            .or(parent_end);
        match name {
            "div" | "body" => walk(child, start, end, rates, ruby, out, untimed),
            "p" => {
                let timed = begin.is_some() || end.is_some();
                let timed_spans: Vec<Node<'a, '_>> = child
                    .descendants()
                    .filter(|n| n.tag_name().name() == "span" && attr(*n, "begin").is_some())
                    .collect();
                if !timed && !timed_spans.is_empty() {
                    // Times sit on the spans: each is a line of its own.
                    for span in timed_spans {
                        let s = start
                            + attr(span, "begin")
                                .and_then(|t| time(t, rates))
                                .unwrap_or(0.0);
                        let e = attr(span, "end")
                            .and_then(|t| time(t, rates))
                            .map(|e| start + e)
                            .or_else(|| {
                                attr(span, "dur")
                                    .and_then(|t| time(t, rates))
                                    .map(|d| s + d)
                            });
                        out.push((s, e, text_of(span, ruby)));
                    }
                } else if timed {
                    out.push((start, end, text_of(child, ruby)));
                } else if !text_of(child, ruby).is_empty() {
                    *untimed += 1;
                }
            }
            _ => {}
        }
    }
}

/// The visible text of an element: XML white space collapsed, `<br/>` as a
/// line break.
fn text_of<'a>(node: Node<'a, '_>, ruby: &HashMap<&str, &'a str>) -> String {
    fn collect<'a>(node: Node<'a, '_>, ruby: &HashMap<&str, &'a str>, out: &mut String) {
        for child in node.children() {
            if child.is_text() {
                for c in child.text().unwrap_or("").chars() {
                    out.push(if matches!(c, '\n' | '\r' | '\t') {
                        ' '
                    } else {
                        c
                    });
                }
            } else if child.is_element() {
                match child.tag_name().name() {
                    "br" => out.push('\n'),
                    "metadata" => {}
                    // W61: each base with its reading, marked for `ruby.rs`.
                    _ if ruby_role(child, ruby) == Some("container") => {
                        let part = |role: &str| -> Vec<String> {
                            let mut parts = Vec::new();
                            for n in child.descendants().filter(|n| n.is_element() && ruby_role(*n, ruby) == Some(role)) {
                                let mut text = String::new();
                                collect(n, &HashMap::new(), &mut text);
                                parts.push(text);
                            }
                            parts
                        };
                        let (mut bases, mut readings) = (part("base"), part("text"));
                        if bases.is_empty() {
                            let mut text = String::new();
                            for n in child.children().filter(|n| !is_ruby_reading(*n, ruby)) {
                                if let Some(t) = n.text().filter(|_| n.is_text()) {
                                    text.push_str(t.trim());
                                } else {
                                    collect(n, ruby, &mut text);
                                }
                            }
                            bases.push(text);
                        }
                        if bases.len() != readings.len() {
                            (bases, readings) = (vec![bases.concat()], vec![readings.concat()]);
                        }
                        for (base, reading) in bases.iter().zip(&readings) {
                            out.extend([OPEN.to_string().as_str(), base, MIDDLE.to_string().as_str(), reading.trim(), CLOSE.to_string().as_str()]);
                        }
                    }
                    _ if is_ruby_reading(child, ruby) => {}
                    _ => collect(child, ruby, out),
                }
            }
        }
    }
    let mut out = String::new();
    collect(node, ruby, &mut out);
    tidy_space(&out)
}

/// A TTML time expression, in milliseconds.
fn time(expr: &str, rates: &Rates) -> Option<f64> {
    let expr = expr.trim();
    if expr.contains(':') {
        let parts: Vec<&str> = expr.split(':').collect();
        let number = |s: &str| s.parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 0.0);
        let (h, m, s) = (
            number(parts.first()?)?,
            number(parts.get(1)?)?,
            number(parts.get(2)?)?,
        );
        let frames = match parts.get(3) {
            None => 0.0,
            Some(f) => {
                let (whole, sub) = f.split_once('.').unwrap_or((f, "0"));
                number(whole)? + number(sub)? / rates.sub_frame
            }
        };
        if parts.len() > 4 {
            return None;
        }
        return Some(((h * 60.0 + m) * 60.0 + s + frames / rates.frame) * 1000.0);
    }
    let split = expr.find(|c: char| c.is_ascii_alphabetic())?;
    let value: f64 = expr[..split]
        .parse()
        .ok()
        .filter(|v: &f64| v.is_finite() && *v >= 0.0)?;
    let seconds = match &expr[split..] {
        "h" => value * 3600.0,
        "m" => value * 60.0,
        "s" => value,
        "ms" => value / 1000.0,
        "f" => value / rates.frame,
        "t" => value / rates.tick,
        _ => return None,
    };
    Some(seconds * 1000.0)
}

#[cfg(test)]
mod tests {
    use crate::subtitles::formats::{ParseError, ParseOptions, SubtitleFormat, parse_subtitles};

    fn summary(text: &str) -> Vec<(i64, i64, String)> {
        let p = parse_subtitles(text, &ParseOptions::default()).unwrap();
        assert_eq!(p.format, SubtitleFormat::Ttml);
        p.cues
            .into_iter()
            .map(|c| (c.start_ms, c.end_ms, c.text))
            .collect()
    }

    #[test]
    fn reads_netflix_style_dfxp_with_ticks_spans_and_breaks() {
        let dfxp = r#"<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter"
    xmlns:tts="http://www.w3.org/ns/ttml#styling" ttp:tickRate="10000000" xml:lang="de">
  <head><styling><style xml:id="s1" tts:fontStyle="italic"/></styling></head>
  <body><div>
    <p begin="10010000t" end="30030000t" region="bottom">
      <span style="s1">Wo warst</span> du?<br/>Ich  habe
      gewartet.
    </p>
    <p begin="40000000t" end="52000000t">Tom &amp; Jerry<br />&lt;3</p>
    <p begin="60000000t" end="70000000t"><metadata>note</metadata>   </p>
  </div></body>
</tt>"#;
        assert_eq!(
            summary(dfxp),
            vec![
                (1001, 3003, "Wo warst du?\nIch habe gewartet.".to_owned()),
                (4000, 5200, "Tom & Jerry\n<3".to_owned()),
            ]
        );
    }

    #[test]
    fn reads_clock_times_frames_offsets_and_nested_containers() {
        let ttml = r#"<tt xmlns="http://www.w3.org/2006/10/ttaf1" xmlns:ttp="http://www.w3.org/2006/10/ttaf1#parameter"
            ttp:frameRate="24" ttp:frameRateMultiplier="1000 1001">
          <body begin="00:00:10.000"><div begin="5s">
            <p begin="00:00:01:12" end="00:00:02:00">frames</p>
            <p begin="2.5s" dur="1500ms">offset and duration</p>
            <p begin="00:01:00.250">open ended</p>
            <p begin="0.1h" end="361s">hours</p>
            <p>untimed</p>
          </div></body></tt>"#;
        let frame: f64 = 1001.0 / 24.0;
        assert_eq!(
            summary(ttml),
            vec![
                (
                    (15_000.0 + 1000.0 + 12.0 * frame).round() as i64,
                    (15_000.0 + 2000.0) as i64,
                    "frames".to_owned()
                ),
                (17_500, 19_000, "offset and duration".to_owned()),
                (75_250, 375_000, "open ended".to_owned()),
                (375_000, 376_000, "hours".to_owned()),
            ]
        );
    }

    #[test]
    fn reads_times_that_sit_on_spans() {
        let ttml = r#"<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p>
            <span begin="00:00:01.000" end="00:00:02.000">eins</span>
            <span begin="00:00:03.000" end="00:00:04.000">zwei</span></p></div></body></tt>"#;
        assert_eq!(
            summary(ttml),
            vec![
                (1000, 2000, "eins".to_owned()),
                (3000, 4000, "zwei".to_owned())
            ]
        );
    }

    #[test]
    fn drops_ruby_readings_and_joins_lines_shown_together() {
        // Shaped like Netflix's IMSC 1.1 for Japanese (synthetic text): readings in ruby spans,
        // a side line in another region at the same time.
        let imsc = r#"<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter"
    xmlns:tts="http://www.w3.org/ns/ttml#styling" ttp:tickRate="10000000" xml:lang="ja">
  <head>
    <styling>
      <style xml:id="rc" tts:ruby="container"/>
      <style xml:id="rb" tts:ruby="base"/>
      <style xml:id="rt" tts:ruby="text" tts:fontSize="50%"/>
    </styling>
    <layout>
      <region xml:id="bottom" tts:origin="10% 80%" tts:extent="80% 15%"/>
      <region xml:id="right" tts:origin="85% 10%" tts:extent="10% 80%"/>
    </layout>
  </head>
  <body><div>
    <p begin="10000000t" end="30000000t" region="bottom"><span style="rc"><span style="rb">東京</span><span style="s1 rt">とうきょう</span></span>へ<span tts:ruby="container"><span tts:ruby="base">行</span><span tts:ruby="text">い</span></span>く</p>
    <p begin="10000000t" end="30000000t" region="right">（駅のアナウンス）</p>
    <p begin="40000000t" end="50000000t" region="bottom">同じ</p>
    <p begin="40000000t" end="50000000t" region="right">同じ</p>
  </div></body>
</tt>"#;
        assert_eq!(
            summary(imsc),
            vec![
                (1000, 3000, "東京へ行く\n（駅のアナウンス）".to_owned()),
                (4000, 5000, "同じ".to_owned()),
            ]
        );
        // W61 (LANG-64): the readings go beside the line.
        let first = parse_subtitles(imsc, &ParseOptions::default()).unwrap().cues.remove(0);
        let readings: Vec<(String, String)> = first.ruby.unwrap().into_iter().map(|r| (r.base, r.reading)).collect();
        assert_eq!(readings, [("東京".to_owned(), "とうきょう".to_owned()), ("行".to_owned(), "い".to_owned())]);
    }

    #[test]
    fn reports_broken_xml() {
        let err = parse_subtitles(
            "<tt><body><p begin='1s'>x</body></tt>",
            &ParseOptions::default(),
        );
        assert!(matches!(err, Err(ParseError::Invalid(_))));
    }
}
