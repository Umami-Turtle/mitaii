//! Word frequency ranks from wordfreq's word lists.
//!
//! wordfreq (Robyn Speer et al.) merges many corpora (Wikipedia, subtitles,
//! books, the web, social media) into one frequency per word, published as
//! data files under CC BY-SA 4.0. The packs keep only each entry's rank in
//! the list (1 = the most common word), with the credit wordfreq asks for in
//! the pack's manifest.
//!
//! A list file is MessagePack: an array whose first item is a header and whose
//! item `n` (from 1) holds the words whose frequency rounds to `-n + 1`
//! centibels, most frequent first. Words are case-folded (German "Straße" is
//! listed as "strasse"); Chinese is in Simplified characters.

use crate::licenses;
use crate::sources::{Paths, Result, fetch, gunzip};
use mitaii_core::dict::{Entry, Source};
use std::collections::HashMap;
use std::io::Read;

/// The wordfreq release the lists come from (its data was last rebuilt for 3.0).
pub const WORDFREQ: &str = "v3.2";

/// Word → rank, 1 = the most common. Entries that are not words (numbers,
/// which wordfreq lists as "00", "0000"…) are skipped and take no rank.
pub type Ranks = HashMap<String, u32>;

pub fn source() -> Source {
    licenses::wordfreq()
}

/// Downloads (once) and reads the large list for `lang`.
pub fn ranks(paths: &Paths, lang: &str) -> Result<Ranks> {
    let path = fetch(
        paths,
        &format!("wordfreq-large_{lang}.msgpack.gz"),
        &format!(
            "https://raw.githubusercontent.com/rspeer/wordfreq/{WORDFREQ}/wordfreq/data/large_{lang}.msgpack.gz"
        ),
    )?;
    let mut bytes = Vec::new();
    gunzip(&path)?.read_to_end(&mut bytes)?;
    parse(&bytes)
}

/// Reads a cB-format list into ranks.
pub fn parse(bytes: &[u8]) -> Result<Ranks> {
    let mut r = MsgPack { bytes, at: 0 };
    let buckets = r.array()?;
    if buckets == 0 {
        return Err("wordfreq list is empty".into());
    }
    r.skip()?; // the header
    let mut ranks = Ranks::new();
    let mut next = 1u32;
    for _ in 1..buckets {
        for _ in 0..r.array()? {
            let word = r.string()?;
            if word.chars().any(char::is_alphabetic) && !ranks.contains_key(word) {
                ranks.insert(word.to_owned(), next);
                next += 1;
            }
        }
    }
    Ok(ranks)
}

/// Just enough MessagePack for wordfreq's lists: arrays, maps, strings and
/// small integers.
struct MsgPack<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> MsgPack<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self
            .at
            .checked_add(n)
            .filter(|end| *end <= self.bytes.len())
            .ok_or("wordfreq list ends early")?;
        let out = &self.bytes[self.at..end];
        self.at = end;
        Ok(out)
    }

    fn uint(&mut self, n: usize) -> Result<usize> {
        Ok(self
            .take(n)?
            .iter()
            .fold(0usize, |acc, b| (acc << 8) | usize::from(*b)))
    }

    fn marker(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }

    fn array(&mut self) -> Result<usize> {
        match self.marker()? {
            m @ 0x90..=0x9f => Ok(usize::from(m & 0x0f)),
            0xdc => self.uint(2),
            0xdd => self.uint(4),
            m => Err(format!("wordfreq list: expected an array, found 0x{m:02x}").into()),
        }
    }

    fn string_len(&mut self, marker: u8) -> Result<Option<usize>> {
        Ok(Some(match marker {
            0xa0..=0xbf => usize::from(marker & 0x1f),
            0xd9 => self.uint(1)?,
            0xda => self.uint(2)?,
            0xdb => self.uint(4)?,
            _ => return Ok(None),
        }))
    }

    fn string(&mut self) -> Result<&'a str> {
        let marker = self.marker()?;
        let len = self
            .string_len(marker)?
            .ok_or_else(|| format!("wordfreq list: expected a string, found 0x{marker:02x}"))?;
        Ok(std::str::from_utf8(self.take(len)?)?)
    }

    /// Skips one value of any of the kinds a list's header uses.
    fn skip(&mut self) -> Result<()> {
        let marker = self.marker()?;
        if let Some(len) = self.string_len(marker)? {
            self.take(len)?;
            return Ok(());
        }
        let (items, per_item) = match marker {
            0x00..=0x7f | 0xc0 | 0xc2 | 0xc3 | 0xe0..=0xff => return Ok(()),
            0xcc => return self.take(1).map(drop),
            0xcd => return self.take(2).map(drop),
            0xce => return self.take(4).map(drop),
            0x80..=0x8f => (usize::from(marker & 0x0f), 2),
            0x90..=0x9f => (usize::from(marker & 0x0f), 1),
            0xde => (self.uint(2)?, 2),
            0xdc => (self.uint(2)?, 1),
            _ => return Err(format!("wordfreq list: unexpected 0x{marker:02x}").into()),
        };
        for _ in 0..items * per_item {
            self.skip()?;
        }
        Ok(())
    }
}

/// How wordfreq folds German case: lower case, and ß as ss.
pub fn fold_german(word: &str) -> String {
    word.to_lowercase().replace('ß', "ss")
}

fn best(ranks: &Ranks, keys: impl IntoIterator<Item = String>) -> Option<u32> {
    keys.into_iter().filter_map(|k| ranks.get(&k).copied()).min()
}

/// Gives each German entry the rank of its headword.
pub fn rank_german(entries: &mut [Entry], ranks: &Ranks) {
    for e in entries {
        e.freq = ranks.get(&fold_german(&e.headword)).copied();
    }
}

/// Gives each Chinese entry the best rank of its Simplified headword (the
/// list's script) and, failing that, its other forms.
pub fn rank_chinese(entries: &mut [Entry], ranks: &Ranks) {
    for e in entries {
        e.freq = ranks.get(&e.headword).copied().or_else(|| {
            best(ranks, e.forms.iter().flatten().cloned())
        });
    }
}

/// Gives each Japanese entry the best rank among its written forms. The kana
/// reading counts only for words usually written in kana: many words share a
/// reading, so a kana form alone says little about any one of them.
pub fn rank_japanese(entries: &mut [Entry], ranks: &Ranks) {
    for e in entries {
        let kana_word = e.reading.as_deref() == Some(e.headword.as_str());
        let mut keys = vec![e.headword.clone()];
        keys.extend(
            e.forms
                .iter()
                .flatten()
                .filter(|f| !is_kana(f) || kana_word)
                .cloned(),
        );
        e.freq = best(ranks, keys);
    }
}

fn is_kana(s: &str) -> bool {
    s.chars()
        .all(|c| matches!(c, '\u{3040}'..='\u{30ff}'))
}

/// Share of entries that received a rank, for the build log.
pub fn coverage(entries: &[Entry]) -> f64 {
    if entries.is_empty() {
        return 0.0;
    }
    entries.iter().filter(|e| e.freq.is_some()).count() as f64 / entries.len() as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A list as wordfreq writes it: header, then buckets of words.
    fn list(buckets: &[&[&str]]) -> Vec<u8> {
        let mut out = vec![0xdc];
        out.extend(((buckets.len() + 1) as u16).to_be_bytes());
        out.push(0x82);
        for s in ["format", "cB", "version"] {
            out.push(0xa0 | s.len() as u8);
            out.extend(s.as_bytes());
        }
        out.push(0x01);
        for bucket in buckets {
            out.push(0x90 | bucket.len() as u8);
            for word in *bucket {
                if word.len() < 32 {
                    out.push(0xa0 | word.len() as u8);
                } else {
                    out.push(0xd9);
                    out.push(word.len() as u8);
                }
                out.extend(word.as_bytes());
            }
        }
        out
    }

    #[test]
    fn ranks_follow_the_buckets_and_skip_numbers() {
        let long = "a".repeat(40);
        let ranks = parse(&list(&[&["die", "der"], &[], &["00", "und"], &[&long]])).unwrap();
        assert_eq!(ranks["die"], 1);
        assert_eq!(ranks["der"], 2);
        assert_eq!(ranks["und"], 3);
        assert_eq!(ranks[&long], 4);
        assert!(!ranks.contains_key("00"));
        assert!(parse(&list(&[&["die"]])[..10]).is_err());
    }

    #[test]
    fn entries_take_the_rank_of_their_written_form() {
        let ranks = parse(&list(&[&["strasse", "食べる", "问题"], &["わたし", "私"]])).unwrap();
        let mut de = vec![Entry {
            headword: "Straße".into(),
            ..Default::default()
        }];
        rank_german(&mut de, &ranks);
        assert_eq!(de[0].freq, Some(1));

        let mut zh = vec![Entry {
            headword: "問題".into(),
            forms: Some(vec!["问题".into()]),
            ..Default::default()
        }];
        rank_chinese(&mut zh, &ranks);
        assert_eq!(zh[0].freq, Some(3));

        let mut ja = vec![
            Entry {
                headword: "私".into(),
                reading: Some("わたし".into()),
                forms: Some(vec!["わたし".into()]),
                ..Default::default()
            },
            Entry {
                headword: "わたし".into(),
                reading: Some("わたし".into()),
                ..Default::default()
            },
            Entry {
                headword: "渡し".into(),
                reading: Some("わたし".into()),
                forms: Some(vec!["わたし".into()]),
                ..Default::default()
            },
        ];
        rank_japanese(&mut ja, &ranks);
        assert_eq!(ja[0].freq, Some(5));
        assert_eq!(ja[1].freq, Some(4));
        // A kanji word does not borrow the rank of its reading.
        assert_eq!(ja[2].freq, None);
        assert!((coverage(&ja) - 2.0 / 3.0).abs() < 1e-9);
    }
}
