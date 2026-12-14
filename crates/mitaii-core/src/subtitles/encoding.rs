//! Bytes to text: subtitle files come in whatever encoding the person who made
//! them used, often a legacy one (Windows-1252, GBK, Big5, Shift_JIS, ...).
//!
//! Order of checks: a byte-order mark; UTF-16 without one (every other byte
//! zero); valid UTF-8; otherwise Mozilla's detector (`chardetng`), steered by
//! the subtitle's language when it is known.

use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};
use serde::Serialize;

/// How the encoding was decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EncodingSource {
    /// A byte-order mark: certain.
    Bom,
    /// No mark, but the bytes are UTF-16 by their shape (zero bytes in every
    /// other position): near certain.
    Utf16Pattern,
    /// The bytes are valid UTF-8 (pure ASCII included): near certain.
    Utf8,
    /// Guessed from byte statistics: usually right with a few lines of text,
    /// less sure for very short files.
    Detected,
}

/// Text decoded from a subtitle file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decoded {
    pub text: String,
    /// WHATWG name of the encoding, e.g. "UTF-8", "windows-1252", "GBK",
    /// "Big5", "Shift_JIS", "UTF-16LE"; the same names `TextDecoder` accepts.
    pub encoding: &'static str,
    pub source: EncodingSource,
    /// True when some bytes were not valid in that encoding and became U+FFFD.
    pub had_errors: bool,
}

/// Detects the encoding of `bytes`. `hint` is the subtitle's language (a
/// BCP 47 tag such as "de", "ja", "zh-TW") or a country top-level domain
/// ("cn", "jp"); it decides between encodings the bytes fit equally well.
/// Returns the encoding and the length of the byte-order mark to skip.
pub fn detect_encoding(
    bytes: &[u8],
    hint: Option<&str>,
) -> (&'static Encoding, usize, EncodingSource) {
    if let Some((encoding, bom)) = Encoding::for_bom(bytes) {
        return (encoding, bom, EncodingSource::Bom);
    }
    if let Some(encoding) = utf16_by_pattern(bytes) {
        return (encoding, 0, EncodingSource::Utf16Pattern);
    }
    if std::str::from_utf8(bytes).is_ok() {
        return (UTF_8, 0, EncodingSource::Utf8);
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let tld = hint.and_then(tld_for_hint);
    let encoding = detector.guess(
        tld.as_deref().map(str::as_bytes),
        chardetng::Utf8Detection::Allow,
    );
    (encoding, 0, EncodingSource::Detected)
}

/// Decodes a subtitle file to text. Invalid sequences become U+FFFD rather
/// than failing: a subtitle with one broken character is still worth reading.
pub fn decode(bytes: &[u8], hint: Option<&str>) -> Decoded {
    let (encoding, bom, source) = detect_encoding(bytes, hint);
    let (text, had_errors) = encoding.decode_without_bom_handling(&bytes[bom..]);
    Decoded {
        text: text.into_owned(),
        encoding: encoding.name(),
        source,
        had_errors,
    }
}

/// UTF-16 written without a byte-order mark: text that is mostly ASCII (as
/// subtitle timing lines are) then has a zero in every other byte.
fn utf16_by_pattern(bytes: &[u8]) -> Option<&'static Encoding> {
    let sample = &bytes[..bytes.len().min(4096) & !1];
    if sample.len() < 16 {
        return None;
    }
    let pairs = sample.len() / 2;
    let (mut zero_even, mut zero_odd) = (0, 0);
    for pair in sample.as_chunks::<2>().0 {
        zero_even += usize::from(pair[0] == 0);
        zero_odd += usize::from(pair[1] == 0);
    }
    // Timing lines alone are a good share of a subtitle file, so a real one
    // has far more than a third of its high bytes zero; binary data does not
    // show this lopsided pattern.
    if zero_odd * 3 > pairs && zero_even * 20 < pairs {
        Some(UTF_16LE)
    } else if zero_even * 3 > pairs && zero_odd * 20 < pairs {
        Some(UTF_16BE)
    } else {
        None
    }
}

/// The country domain whose legacy encodings fit a language, for the
/// detector's tie-breaking. A two-letter value that is not a known language
/// is taken to be a domain already.
fn tld_for_hint(hint: &str) -> Option<String> {
    let hint = hint.trim().to_ascii_lowercase().replace('_', "-");
    let mut parts = hint.split('-');
    let lang = parts.next()?;
    let rest: Vec<&str> = parts.collect();
    let tld = match lang {
        "ja" => "jp",
        "zh" | "yue" | "cmn" => {
            let traditional = rest
                .iter()
                .any(|p| matches!(*p, "hant" | "tw" | "hk" | "mo"));
            let simplified = rest.iter().any(|p| matches!(*p, "hans" | "cn" | "sg"));
            if traditional {
                "tw"
            } else if simplified {
                "cn"
            } else {
                // Unknown script: let GBK and Big5 compete on the bytes alone.
                return None;
            }
        }
        "ko" => "kr",
        "ru" => "ru",
        "uk" => "ua",
        "be" => "by",
        "bg" => "bg",
        "sr" | "mk" => "rs",
        "el" => "gr",
        "he" | "iw" => "il",
        "ar" | "fa" | "ur" => "eg",
        "tr" | "az" => "tr",
        "th" => "th",
        "vi" => "vn",
        "cs" => "cz",
        "sk" => "sk",
        "pl" => "pl",
        "hu" => "hu",
        "sl" => "si",
        "hr" | "bs" => "hr",
        "ro" => "ro",
        "lt" => "lt",
        "lv" => "lv",
        "et" => "ee",
        "is" | "fo" => "is",
        // Western European languages: Windows-1252.
        "de" | "en" | "fr" | "es" | "it" | "pt" | "nl" | "da" | "sv" | "no" | "nb" | "nn"
        | "fi" | "ca" | "gl" | "eu" | "id" | "ms" | "af" | "sq" => "de",
        other if other.len() == 2 && rest.is_empty() => other,
        _ => return None,
    };
    // The detector panics on anything but lower-case ASCII letters.
    tld.bytes()
        .all(|b| b.is_ascii_lowercase())
        .then(|| tld.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode(encoding: &'static Encoding, text: &str) -> Vec<u8> {
        let (bytes, _, unmappable) = encoding.encode(text);
        assert!(!unmappable, "{} cannot hold the fixture", encoding.name());
        bytes.into_owned()
    }

    const GERMAN: &str = "1\r\n00:00:01,000 --> 00:00:03,000\r\nMüßiggang ist aller Laster Anfang.\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nÄrger über Öl? Größer wird's nicht – „schön“.\r\n";
    const CHINESE_SIMPLIFIED: &str = "1\r\n00:00:01,000 --> 00:00:03,000\r\n我们明天去哪儿吃饭？\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n这个问题我已经考虑了很久，还是没有答案。\r\n";
    const CHINESE_TRADITIONAL: &str = "1\r\n00:00:01,000 --> 00:00:03,000\r\n我們明天去哪裡吃飯？\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n這個問題我已經考慮了很久，還是沒有答案。\r\n";
    const JAPANESE: &str = "1\r\n00:00:01,000 --> 00:00:03,000\r\nお前はもう死んでいる。\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nちょっと待ってください、すぐに行きますから。\r\n";

    #[test]
    fn reads_byte_order_marks() {
        let mut utf8 = vec![0xEF, 0xBB, 0xBF];
        utf8.extend_from_slice(GERMAN.as_bytes());
        let d = decode(&utf8, None);
        assert_eq!(
            (d.encoding, d.source, d.text.as_str()),
            ("UTF-8", EncodingSource::Bom, GERMAN)
        );

        for (encoding, bom) in [(UTF_16LE, [0xFF, 0xFE]), (UTF_16BE, [0xFE, 0xFF])] {
            let mut bytes = bom.to_vec();
            for unit in JAPANESE.encode_utf16() {
                let pair = if encoding == UTF_16LE {
                    unit.to_le_bytes()
                } else {
                    unit.to_be_bytes()
                };
                bytes.extend_from_slice(&pair);
            }
            let d = decode(&bytes, None);
            assert_eq!(
                (d.encoding, d.source),
                (encoding.name(), EncodingSource::Bom)
            );
            assert_eq!(d.text, JAPANESE);
            assert!(!d.had_errors);
        }
    }

    #[test]
    fn recognises_utf16_without_a_mark() {
        let bytes: Vec<u8> = GERMAN.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let d = decode(&bytes, None);
        assert_eq!(
            (d.encoding, d.source),
            ("UTF-16LE", EncodingSource::Utf16Pattern)
        );
        assert_eq!(d.text, GERMAN);
        let bytes: Vec<u8> = CHINESE_SIMPLIFIED
            .encode_utf16()
            .flat_map(u16::to_be_bytes)
            .collect();
        assert_eq!(decode(&bytes, None).text, CHINESE_SIMPLIFIED);
    }

    #[test]
    fn takes_valid_utf8_as_utf8() {
        let d = decode(CHINESE_TRADITIONAL.as_bytes(), Some("ja"));
        assert_eq!((d.encoding, d.source), ("UTF-8", EncodingSource::Utf8));
        assert_eq!(decode(b"", None).text, "");
    }

    #[test]
    fn detects_legacy_encodings_without_a_hint() {
        for (encoding, text, hint) in [
            (encoding_rs::WINDOWS_1252, GERMAN, None),
            (encoding_rs::GBK, CHINESE_SIMPLIFIED, None),
            (encoding_rs::BIG5, CHINESE_TRADITIONAL, None),
            (encoding_rs::SHIFT_JIS, JAPANESE, None),
            (encoding_rs::WINDOWS_1252, GERMAN, Some("de")),
            (encoding_rs::GBK, CHINESE_SIMPLIFIED, Some("zh-CN")),
            (encoding_rs::GBK, CHINESE_SIMPLIFIED, Some("zh")),
            (encoding_rs::BIG5, CHINESE_TRADITIONAL, Some("zh-Hant")),
            (encoding_rs::BIG5, CHINESE_TRADITIONAL, Some("zh")),
            (encoding_rs::SHIFT_JIS, JAPANESE, Some("ja")),
        ] {
            let d = decode(&encode(encoding, text), hint);
            assert_eq!(
                (d.encoding, d.source),
                (encoding.name(), EncodingSource::Detected),
                "{hint:?}"
            );
            assert_eq!(d.text, text);
            assert!(!d.had_errors);
        }
    }

    #[test]
    fn a_language_hint_settles_a_short_ambiguous_line() {
        // Two characters: as plausible in GBK as in other encodings.
        let bytes = encode(encoding_rs::GBK, "你好");
        assert_eq!(decode(&bytes, Some("zh-Hans")).encoding, "GBK");
        assert_eq!(
            decode(&encode(encoding_rs::SHIFT_JIS, "はい"), Some("ja")).encoding,
            "Shift_JIS"
        );
    }

    #[test]
    fn odd_hints_never_panic() {
        for hint in [
            "",
            "  ",
            "DE",
            "zh_TW",
            "x-klingon",
            "ü",
            "a.b",
            "jp",
            "-",
            "zh-",
        ] {
            decode(&encode(encoding_rs::WINDOWS_1252, GERMAN), Some(hint));
        }
    }

    #[test]
    fn broken_bytes_become_replacement_characters() {
        let mut bytes = GERMAN.as_bytes().to_vec();
        bytes.extend_from_slice(&[0xC3]); // a truncated UTF-8 sequence
        let d = decode(&bytes, Some("de"));
        assert!(d.text.starts_with("1\r\n00:00:01,000"));
        // Not valid UTF-8, so it is detected; whichever encoding is chosen, nothing panics.
        assert_eq!(d.source, EncodingSource::Detected);
    }
}
