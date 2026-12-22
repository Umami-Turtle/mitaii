//! Stroke order for the character page (LANG-35, LANG-55): one file beside
//! the Japanese and Chinese packs, `strokes.json`, read only when the learner
//! opens a character.
//!
//! - Japanese: [KanjiVG](https://kanjivg.tagaini.net/) (Ulrich Apel and
//!   contributors, CC BY-SA 3.0): each stroke's centre line as an SVG path on
//!   a 109 × 109 grid, in writing order, and the parts each kanji is built
//!   from (`kvg:element` of the outermost groups that name one).
//! - Chinese: [Make Me a Hanzi](https://github.com/skishore/makemeahanzi)
//!   (Shaunak Kishore): `graphics.txt` under the Arphic Public License (the
//!   stroke medians, drawn on a 1024 grid with the y axis pointing up from
//!   −124, turned here into SVG paths on a 1024 × 1024 grid that points
//!   down), and `dictionary.txt` under the LGPL 3.0 or later (the parts, from
//!   its decomposition, and the hint on how the character came to be). The
//!   file is kept apart from the pack's CC BY-SA data, with its own licences
//!   (docs/data-licences.md).
//!
//! The file:
//!
//! ```json
//! {"format":1,"source":"KanjiVG 20260714","license":"CC BY-SA 3.0","viewBox":"0 0 109 109",
//!  "chars":{"生":{"s":["M31.3,25.9c…"],"p":["丿","土"]}}}
//! ```
//!
//! `s`: the strokes in order; `p`: the parts; `h`: the hint (Chinese); `l`:
//! characters easily taken for it (`lookalikes.rs`, W61).

use crate::sources::{Paths, Result, fetch};
use flate2::read::GzDecoder;
use mitaii_core::dict::{Entry, Source};
use serde::Serialize;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;

/// The file's name in a pack folder.
pub const FILE: &str = "strokes.json";

/// The KanjiVG release (its date) the Japanese file is built from.
pub const KANJIVG_RELEASE: &str = "20260714";
const MAKEMEAHANZI_COMMIT: &str = "master";

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Char {
    /// Strokes in writing order, as SVG path data.
    pub s: Vec<String>,
    /// Parts the character is built from.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub p: Vec<String>,
    /// How the character came to be (Make Me a Hanzi's etymology hint).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h: Option<String>,
    /// Characters easily taken for this one, nearest first (DICT-23).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub l: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrokeFile {
    pub format: u32,
    pub source: String,
    pub license: String,
    pub view_box: String,
    pub chars: BTreeMap<String, Char>,
}

/// Path data with every number rounded to one decimal ("31.26" → "31.3"),
/// spaces trimmed: a third smaller and the same drawing.
pub fn compact_path(d: &str) -> String {
    let mut out = String::with_capacity(d.len());
    let mut number = String::new();
    let flush = |number: &mut String, out: &mut String| {
        if number.is_empty() {
            return;
        }
        match number.parse::<f64>() {
            Ok(n) => {
                let r = (n * 10.0).round() / 10.0;
                let text = if r == r.trunc() { format!("{}", r as i64) } else { format!("{r:.1}") };
                // A separator only where the next number would otherwise run on.
                if !text.starts_with('-') && out.chars().last().is_some_and(|c| c.is_ascii_digit() || c == '.') {
                    out.push(',');
                }
                out.push_str(&text);
            }
            Err(_) => out.push_str(number),
        }
        number.clear();
    };
    for c in d.chars() {
        match c {
            '0'..='9' | '.' => {
                // A second point starts a new number: "1.5.5" is 1.5 and .5.
                if c == '.' && number.contains('.') {
                    flush(&mut number, &mut out);
                }
                number.push(c);
            }
            '-' => {
                flush(&mut number, &mut out);
                number.push('-');
            }
            'e' => number.push(c),
            ' ' | ',' | '\t' | '\n' => flush(&mut number, &mut out),
            _ => {
                flush(&mut number, &mut out);
                out.push(c);
            }
        }
    }
    flush(&mut number, &mut out);
    out
}

fn attr<'a>(line: &'a str, name: &str) -> Option<&'a str> {
    // With the space before it, so `d="` is not found inside `id="`.
    let key = format!(" {name}=\"");
    let at = line.find(&key)? + key.len();
    let end = line[at..].find('"')?;
    Some(&line[at..at + end])
}

/// Reads KanjiVG's single-file release: every kanji (and kana) without a
/// variant suffix, its strokes and parts.
pub fn read_kanjivg(reader: impl BufRead) -> Result<BTreeMap<String, Char>> {
    let mut out = BTreeMap::new();
    let mut current: Option<(String, Char)> = None;
    // Depth of open groups inside the kanji; the parts are the outermost
    // named groups below the kanji's own group, looking through unnamed ones.
    let mut depth = 0usize;
    // For each open group: whether a part was already taken at or above it.
    let mut taken: Vec<bool> = Vec::new();
    for line in reader.lines() {
        let line = line?;
        let t = line.trim();
        if let Some(id) = t.strip_prefix("<kanji id=\"kvg:kanji_") {
            let id = id.trim_end_matches("\">");
            current = None;
            depth = 0;
            taken.clear();
            // "0751f"; variants ("0751f-Kaisho") are left out.
            if id.contains('-') {
                continue;
            }
            if let Some(c) = u32::from_str_radix(id, 16).ok().and_then(char::from_u32) {
                current = Some((c.to_string(), Char::default()));
            }
            continue;
        }
        let Some((ch, data)) = current.as_mut() else { continue };
        if t.starts_with("</kanji>") {
            if let Some((ch, data)) = current.take()
                && !data.s.is_empty()
            {
                out.insert(ch, data);
            }
            continue;
        }
        if t.starts_with("<g") {
            depth += 1;
            let parent_taken = taken.last().copied().unwrap_or(false);
            let mut here = parent_taken;
            if depth >= 2 && !parent_taken {
                if let Some(element) = attr(t, "kvg:element")
                    && element != ch.as_str()
                {
                    if !data.p.iter().any(|p| p == element) {
                        data.p.push(element.to_owned());
                    }
                    here = true;
                }
            }
            if t.ends_with("/>") {
                depth -= 1;
            } else {
                taken.push(here);
            }
        } else if t.starts_with("</g>") {
            depth = depth.saturating_sub(1);
            taken.pop();
        } else if t.starts_with("<path")
            && let Some(d) = attr(t, "d")
        {
            data.s.push(compact_path(d));
        }
    }
    Ok(out)
}

/// Ideographic description characters (⿰…⿻) and unknown parts (？) are not parts.
fn is_part(c: char) -> bool {
    !matches!(c, '\u{2FF0}'..='\u{2FFF}' | '？' | '?')
}

/// One line of Make Me a Hanzi's `dictionary.txt`: the character, its parts and hint.
pub fn read_hanzi_dictionary_line(line: &str) -> Option<(String, Vec<String>, Option<String>)> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let ch = v.get("character")?.as_str()?.to_owned();
    let mut parts: Vec<String> = Vec::new();
    for c in v.get("decomposition").and_then(|d| d.as_str()).unwrap_or("").chars() {
        let p = c.to_string();
        if is_part(c) && p != ch && !parts.contains(&p) {
            parts.push(p);
        }
    }
    let hint = v
        .pointer("/etymology/hint")
        .and_then(|h| h.as_str())
        .map(|h| h.trim().to_owned())
        .filter(|h| !h.is_empty());
    Some((ch, parts, hint))
}

/// One line of Make Me a Hanzi's `graphics.txt`: the character and its
/// strokes' medians as SVG paths on a 1024 grid pointing down.
pub fn read_hanzi_graphics_line(line: &str) -> Option<(String, Vec<String>)> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let ch = v.get("character")?.as_str()?.to_owned();
    let mut strokes = Vec::new();
    for median in v.get("medians")?.as_array()? {
        let mut d = String::new();
        for (i, point) in median.as_array()?.iter().enumerate() {
            let x = point.get(0)?.as_f64()?;
            let y = point.get(1)?.as_f64()?;
            // Make Me a Hanzi draws with y up, its baseline at 900.
            d.push_str(&format!("{}{},{}", if i == 0 { "M" } else { "L" }, x.round() as i64, (900.0 - y).round() as i64));
        }
        if !d.is_empty() {
            strokes.push(d);
        }
    }
    Some((ch, strokes))
}

fn kanjivg(paths: &Paths) -> Result<StrokeFile> {
    let name = format!("kanjivg-{KANJIVG_RELEASE}.xml.gz");
    let url = format!(
        "https://github.com/KanjiVG/kanjivg/releases/download/r{KANJIVG_RELEASE}/kanjivg-{KANJIVG_RELEASE}.xml.gz"
    );
    let file = fetch(paths, &name, &url)?;
    let reader = BufReader::new(GzDecoder::new(std::fs::File::open(file)?));
    Ok(StrokeFile {
        format: 1,
        source: format!("KanjiVG {KANJIVG_RELEASE}"),
        license: "CC BY-SA 3.0".into(),
        view_box: "0 0 109 109".into(),
        chars: read_kanjivg(reader)?,
    })
}

fn makemeahanzi(paths: &Paths) -> Result<StrokeFile> {
    let base = format!("https://raw.githubusercontent.com/skishore/makemeahanzi/{MAKEMEAHANZI_COMMIT}");
    let graphics = fetch(paths, "makemeahanzi-graphics.txt", &format!("{base}/graphics.txt"))?;
    let dictionary = fetch(paths, "makemeahanzi-dictionary.txt", &format!("{base}/dictionary.txt"))?;
    let mut chars: BTreeMap<String, Char> = BTreeMap::new();
    let mut text = String::new();
    std::fs::File::open(graphics)?.read_to_string(&mut text)?;
    for line in text.lines() {
        if let Some((ch, s)) = read_hanzi_graphics_line(line) {
            chars.insert(ch, Char { s, ..Default::default() });
        }
    }
    text.clear();
    std::fs::File::open(dictionary)?.read_to_string(&mut text)?;
    for line in text.lines() {
        if let Some((ch, p, h)) = read_hanzi_dictionary_line(line)
            && let Some(c) = chars.get_mut(&ch)
        {
            c.p = p;
            c.h = h;
        }
    }
    Ok(StrokeFile {
        format: 1,
        source: "Make Me a Hanzi".into(),
        license: "Arphic Public License (strokes), LGPL 3.0 or later (parts and hints)".into(),
        view_box: "0 0 1024 1024".into(),
        chars,
    })
}

/// Writes `strokes.json` into a Japanese or Chinese pack folder; returns the
/// credit for the pack's manifest, or None for other languages.
/// `words` says which characters are common enough to be compared (DICT-23).
pub fn write(lang: &str, paths: &Paths, dir: &Path, words: &[Entry]) -> Result<Option<Source>> {
    let (mut file, source) = match lang {
        "ja" => (kanjivg(paths)?, crate::licenses::kanjivg(Some(KANJIVG_RELEASE.into()))),
        "zh" => (makemeahanzi(paths)?, crate::licenses::makemeahanzi()),
        _ => return Ok(None),
    };
    let size = if lang == "ja" { 109.0 } else { 1024.0 };
    let mut common = common_characters(words);
    common.extend('ぁ'..='ヺ');
    crate::lookalikes::fill(&mut file.chars, size, &common);
    println!("  look-alikes: {} characters have some", file.chars.values().filter(|c| !c.l.is_empty()).count());
    let json = serde_json::to_string(&file)?;
    println!("  stroke order: {} characters, {:.1} MB", file.chars.len(), json.len() as f64 / 1e6);
    std::fs::write(dir.join(FILE), json + "\n")?;
    Ok(Some(source))
}

/// The words of an already built pack, for `mitaii-pack strokes`.
pub fn packed_words(dir: &Path) -> Vec<Entry> {
    std::fs::read(dir.join(crate::PACK_FILE))
        .ok()
        .and_then(|bytes| mitaii_core::pack::DictionaryPack::from_bytes(bytes).ok())
        .map(|pack| (0..=pack.entry_count()).filter_map(|id| pack.entry(id)).collect())
        .unwrap_or_default()
}

/// The characters of the words among the most frequent, in every spelling.
fn common_characters(words: &[Entry]) -> std::collections::HashSet<char> {
    const FREQUENT: u32 = 12_000;
    words
        .iter()
        .filter(|e| e.freq.is_some_and(|f| f <= FREQUENT))
        .flat_map(|e| e.headword.chars().chain(e.keys.iter().flat_map(|k| k.chars())))
        .collect()
}

/// Adds the stroke file's credit to an already built pack's manifest
/// (`dictionary.json`), for `mitaii-pack strokes`.
pub fn credit(dir: &Path, source: Option<Source>) -> Result<()> {
    let Some(source) = source else { return Ok(()) };
    let path = dir.join(crate::MANIFEST_FILE);
    let mut manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
    let Some(sources) = manifest.get_mut("sources").and_then(|s| s.as_array_mut()) else {
        return Ok(());
    };
    let source = serde_json::to_value(&source)?;
    if !sources.iter().any(|s| s.get("name") == source.get("name")) {
        sources.push(source);
        std::fs::write(&path, serde_json::to_string_pretty(&manifest)? + "\n")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_path_numbers_and_keeps_the_drawing() {
        assert_eq!(compact_path("M31.26,25.89c0.36,1.36,0.35,2.65-0.05,3.79"), "M31.3,25.9c0.4,1.4,0.4,2.7-0.1,3.8");
        assert_eq!(compact_path("M54.5,88 c -0.83,0 -1.5,0.67 -1.5,1.5"), "M54.5,88c-0.8,0-1.5,0.7-1.5,1.5");
        assert_eq!(compact_path("M52.31,12.63c1.28,1.28,2.01,3.12,2.01,5.23c0,4.01,0,65.14,0,69.77"), "M52.3,12.6c1.3,1.3,2,3.1,2,5.2c0,4,0,65.1,0,69.8");
        // ".5.5" is two numbers.
        assert_eq!(compact_path("M1.5.5L2,3"), "M1.5,0.5L2,3");
    }

    #[test]
    fn reads_kanjivg_strokes_and_outer_parts() {
        let xml = r#"<kanjivg xmlns:kvg='http://kanjivg.tagaini.net'>
<kanji id="kvg:kanji_07523">
<g id="kvg:07523" kvg:element="産">
	<g id="kvg:07523-g1" kvg:position="tare">
		<g id="kvg:07523-g2" kvg:element="立" kvg:radical="nelson">
			<g id="kvg:07523-g3" kvg:element="亠" kvg:position="top">
				<path id="kvg:07523-s1" kvg:type="㇑a" d="M53.75,9.25c1,1,1.5,2.25,1.5,4s0,5.38,0,7.75"/>
			</g>
		</g>
		<g id="kvg:07523-g5" kvg:element="厂" kvg:part="1">
			<path id="kvg:07523-s2" d="M30,30L40,40"/>
		</g>
	</g>
	<g id="kvg:07523-g6" kvg:element="生">
		<path id="kvg:07523-s3" d="M1,1L2,2"/>
	</g>
	<g id="kvg:07523-g7" kvg:element="厂" kvg:part="2">
		<path id="kvg:07523-s4" d="M3,3L4,4"/>
	</g>
</g>
</kanji>
<kanji id="kvg:kanji_07523-Kaisho">
<g id="kvg:07523-Kaisho" kvg:element="産">
	<path id="kvg:07523-Kaisho-s1" d="M9,9L9,9"/>
</g>
</kanji>
</kanjivg>"#;
        let chars = read_kanjivg(xml.as_bytes()).unwrap();
        assert_eq!(chars.len(), 1);
        let c = &chars["産"];
        assert_eq!(c.s.len(), 4);
        assert_eq!(c.s[0], "M53.8,9.3c1,1,1.5,2.3,1.5,4s0,5.4,0,7.8");
        assert_eq!(c.p, ["立", "厂", "生"]);
    }

    #[test]
    fn reads_make_me_a_hanzi_lines() {
        let (ch, parts, hint) = read_hanzi_dictionary_line(
            r#"{"character":"生","definition":"life","pinyin":["shēng"],"decomposition":"⿻一土","etymology":{"type":"ideographic","hint":" A shoot 屮 growing in the soil 土"},"radical":"生","matches":[]}"#,
        )
        .unwrap();
        assert_eq!(ch, "生");
        assert_eq!(parts, ["一", "土"]);
        assert_eq!(hint.as_deref(), Some("A shoot 屮 growing in the soil 土"));
        let (_, parts, hint) = read_hanzi_dictionary_line(r#"{"character":"乂","decomposition":"？","radical":"丿"}"#).unwrap();
        assert!(parts.is_empty() && hint.is_none());

        let (ch, strokes) = read_hanzi_graphics_line(
            r#"{"character":"们","strokes":["M 1 2 Z"],"medians":[[[290,807],[307,792]],[[209,505],[224,21]]]}"#,
        )
        .unwrap();
        assert_eq!(ch, "们");
        assert_eq!(strokes, ["M290,93L307,108", "M209,395L224,879"]);
    }
}
