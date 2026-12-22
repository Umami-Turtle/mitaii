//! Readings a subtitle file gives for its own words (W61, LANG-64): ruby in
//! WebVTT and TTML, the furigana lines of ASS, and the Japanese custom of
//! writing the reading in brackets behind the characters, `漢字(かんじ)`.
//!
//! The line keeps only the characters; the readings go beside it, each with
//! the characters it stands over. They are kept as text, not as places in the
//! line, because the line may still be cleaned up, split or joined before it
//! is analysed; whoever analyses it finds the characters again in order.
//!
//! While a file is read, a reading travels inside the text between Unicode's
//! own annotation marks (U+FFF9 base U+FFFA reading U+FFFB), which no
//! subtitle contains otherwise; [`take`] takes them out again.

use super::Cue;
use serde::{Deserialize, Serialize};
use unicode_script::{Script, UnicodeScript};

pub(super) const OPEN: char = '\u{FFF9}';
pub(super) const MIDDLE: char = '\u{FFFA}';
pub(super) const CLOSE: char = '\u{FFFB}';

/// The reading of some characters of a line, as the file gives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ruby {
    pub base: String,
    pub reading: String,
}

/// `text` without the marked readings, and the readings in order.
pub(super) fn take(text: &str) -> (String, Option<Vec<Ruby>>) {
    if !text.contains([OPEN, MIDDLE, CLOSE]) {
        return (text.to_owned(), None);
    }
    let mut out = String::with_capacity(text.len());
    let mut all = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find(OPEN) {
        out.push_str(&rest[..at]);
        rest = &rest[at + OPEN.len_utf8()..];
        // Several characters may each have a reading in one ruby element:
        // the base goes on after the first reading.
        let end = rest.find(CLOSE).unwrap_or(rest.len());
        let mut parts = rest[..end].splitn(2, MIDDLE);
        let base = parts.next().unwrap_or("");
        let reading: String = parts.next().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
        out.push_str(base);
        let base = base.trim();
        if !base.is_empty() && !reading.is_empty() {
            all.push(Ruby { base: base.to_owned(), reading });
        }
        rest = rest.get(end + CLOSE.len_utf8()..).unwrap_or("");
    }
    out.push_str(rest);
    let out = out.replace([MIDDLE, CLOSE], "");
    (out, (!all.is_empty()).then_some(all))
}

/// Marks the ruby elements of WebVTT: `<ruby>漢字<rt>かんじ</rt></ruby>`, also
/// several pairs in one element. Everything else is left as it is.
pub(super) fn mark_vtt(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    if !lower.contains("<rt") {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(open) = lower[at..].find("<ruby").map(|i| at + i) {
        let Some(inner) = lower[open..].find('>').map(|i| open + i + 1) else { break };
        let end = lower[inner..].find("</ruby>").map_or(text.len(), |i| inner + i);
        out.push_str(&text[at..open]);
        let mut from = inner;
        while let Some(rt) = lower[from..end].find("<rt").map(|i| from + i) {
            let Some(start) = lower[rt..end].find('>').map(|i| rt + i + 1) else { break };
            // `</rt>` may be left out before the next pair or the end.
            let stop = lower[start..end].find("</rt>").map_or(end, |i| start + i);
            out.push(OPEN);
            out.push_str(&text[from..rt]);
            out.push(MIDDLE);
            out.push_str(&text[start..stop]);
            out.push(CLOSE);
            from = (stop + "</rt>".len()).min(end);
        }
        out.push_str(&text[from..end]);
        at = (end + "</ruby>".len()).min(text.len());
    }
    out.push_str(&text[at..]);
    out
}

fn is_kanji(c: char) -> bool {
    c.script() == Script::Han || matches!(c, '々' | '〆' | 'ヶ')
}

/// Readings written in brackets behind the characters: `美咲（みさき）`,
/// `漢字(かんじ)`. Only hiragana counts: a noise (`（ガチャッ）`) or a name of a
/// speaker is something else.
pub(super) fn take_bracketed(cue: &mut Cue) {
    if !cue.text.contains(['(', '（']) {
        return;
    }
    let chars: Vec<char> = cue.text.chars().collect();
    let mut out = String::with_capacity(cue.text.len());
    let mut found = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if matches!(chars[i], '(' | '（')
            && let Some(len) = chars[i + 1..].iter().position(|c| matches!(c, ')' | '）'))
        {
            let reading: String = chars[i + 1..i + 1 + len].iter().collect();
            let kana = len > 0 && reading.chars().all(|c| ('ぁ'..='ゖ').contains(&c));
            let kanji = chars[..i].iter().rev().take_while(|c| is_kanji(**c)).count();
            // A character is read with at most five kana (承る うけたまわ).
            if kana && kanji > 0 && len <= kanji * 5 && reading.chars().any(|c| !matches!(c, 'ぁ' | 'っ' | 'ん')) {
                // 東京都知事田中（たなか）: more characters than kana can cover.
                let base = if kanji > len { len.div_ceil(2) } else { kanji };
                found.push(Ruby { base: chars[i - base..i].iter().collect(), reading });
                i += len + 2;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    if !found.is_empty() {
        cue.text = out;
        // The file's own ruby, if it has both, comes first.
        cue.ruby.get_or_insert_default().extend(found);
    }
}

/// The line a furigana style of ASS belongs to: Aegisub names it after the
/// style of the line (`Default-furigana`), programs that keep television
/// captions call it `Rubi`.
fn furigana_of(style: &str) -> Option<&str> {
    let lower = style.to_ascii_lowercase();
    if let Some(base) = lower.strip_suffix("-furigana") {
        return Some(&style[..base.len()]);
    }
    matches!(lower.as_str(), "rubi" | "ruby" | "furigana").then_some("")
}

/// ASS draws furigana as lines of their own, small kana placed above the
/// characters. They are no lines to read: each goes to the line it stands
/// over. Which characters it belongs to is only sure when there are as many
/// of them as groups of kanji in the line, from left to right; otherwise the
/// readings are left out rather than guessed. `cues` are sorted by start.
pub(super) fn take_furigana(cues: &mut Vec<Cue>) {
    let small = |c: &Cue| {
        let base = c.style.as_deref().and_then(furigana_of)?;
        let kana = !c.text.is_empty() && c.text.chars().all(|c| ('ぁ'..='ゖ').contains(&c) || ('ァ'..='ー').contains(&c) || c.is_whitespace());
        kana.then(|| base.to_owned())
    };
    if !cues.iter().any(|c| small(c).is_some()) {
        return;
    }
    let mut over: std::collections::BTreeMap<usize, Vec<usize>> = Default::default();
    for (i, cue) in cues.iter().enumerate() {
        let Some(style) = small(cue) else { continue };
        let shared = |c: &Cue| c.end_ms.min(cue.end_ms) - c.start_ms.max(cue.start_ms);
        let line = cues
            .iter()
            .enumerate()
            .skip(i.saturating_sub(40))
            .take(80)
            .filter(|(_, c)| small(c).is_none() && shared(c) > 0 && c.text.chars().any(is_kanji))
            .max_by_key(|(_, c)| (c.style.as_deref() == Some(style.as_str()), shared(c)));
        if let Some((line, _)) = line {
            over.entry(line).or_default().push(i);
        }
    }
    let mut gone = vec![false; cues.len()];
    for (line, mut above) in over {
        above.iter().for_each(|&i| gone[i] = true);
        if above.iter().all(|&i| cues[i].place.is_some_and(|p| p.x.is_some())) {
            above.sort_by(|&a, &b| {
                let x = |i: usize| cues[i].place.and_then(|p| p.x).unwrap_or_default();
                x(a).total_cmp(&x(b))
            });
        }
        let text = cues[line].text.clone();
        let groups: Vec<&str> = text.split(|c| !is_kanji(c)).filter(|g| !g.is_empty()).collect();
        if groups.len() == above.len() {
            let found: Vec<Ruby> = groups
                .iter()
                .zip(&above)
                .map(|(base, &i)| Ruby { base: (*base).to_owned(), reading: cues[i].text.chars().filter(|c| !c.is_whitespace()).collect() })
                .collect();
            cues[line].ruby.get_or_insert_default().extend(found);
        }
    }
    let mut i = 0;
    cues.retain(|_| {
        i += 1;
        !gone[i - 1]
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ruby(pairs: &[(&str, &str)]) -> Option<Vec<Ruby>> {
        Some(pairs.iter().map(|(b, r)| Ruby { base: (*b).into(), reading: (*r).into() }).collect())
    }

    #[test]
    fn reads_the_ruby_of_webvtt() {
        let marked = mark_vtt("<ruby>漢字<rt>かんじ</rt></ruby>を<RUBY>読<RT>よ</RT></RUBY>む");
        assert_eq!(take(&marked), ("漢字を読む".into(), ruby(&[("漢字", "かんじ"), ("読", "よ")])));
        // Several pairs in one element, the last without its closing tag.
        let marked = mark_vtt("<ruby>東<rt>とう</rt>京<rt>きょう</ruby>へ");
        assert_eq!(take(&marked), ("東京へ".into(), ruby(&[("東", "とう"), ("京", "きょう")])));
        assert_eq!(mark_vtt("<i>ruby</i>"), "<i>ruby</i>");
    }

    fn bracketed(text: &str) -> (String, Option<Vec<Ruby>>) {
        let mut cue = Cue::new(0, 1000, text);
        take_bracketed(&mut cue);
        (cue.text, cue.ruby)
    }

    #[test]
    fn reads_a_reading_in_brackets() {
        assert_eq!(bracketed("美咲（みさき）さんは漢字(かんじ)が得意"), ("美咲さんは漢字が得意".into(), ruby(&[("美咲", "みさき"), ("漢字", "かんじ")])));
        assert_eq!(bracketed("東京都知事田中（たなか）です").1, ruby(&[("田中", "たなか")]));
        for other in ["（ため息）はあ", "先生（男）", "扉（ガチャッ）", "はい（はい）", "（みさき）ねえ", "Sure (yes)", "漢字(かんじ"] {
            assert_eq!(bracketed(other), (other.into(), None), "{other}");
        }
    }

    #[test]
    fn puts_the_furigana_of_ass_over_its_line() {
        let line = |start: i64, style: &str, text: &str, x: Option<f32>| {
            let mut c = Cue::new(start, start + 2000, text);
            c.style = Some(style.into());
            c.place = x.map(|x| super::super::CuePlace { an: 5, x: Some(x), y: Some(0.8) });
            c
        };
        let mut cues = vec![
            line(0, "Main", "東京の空", None),
            // In the file out of order: the place decides.
            line(0, "Main-furigana", "そら", Some(0.6)),
            line(0, "Main-furigana", "とうきょう", Some(0.4)),
            line(3000, "Default", "彼は来た", None),
            line(3000, "Rubi", "かれ", Some(0.4)),
            // Kana in a style of that name without a line under it stays.
            line(9000, "Rubi", "はい", None),
            line(12000, "Default", "はい", None),
        ];
        take_furigana(&mut cues);
        let texts: Vec<&str> = cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(texts, ["東京の空", "彼は来た", "はい", "はい"]);
        assert_eq!(cues[0].ruby, ruby(&[("東京", "とうきょう"), ("空", "そら")]));
        // One reading for two groups of kanji: it could be either's.
        assert_eq!(cues[1].ruby, None);
    }
}
