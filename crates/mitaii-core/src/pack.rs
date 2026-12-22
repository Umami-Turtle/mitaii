//! The dictionary pack: one file per language that is ready to use as soon
//! as its bytes are in memory.
//!
//! Layout (all integers little-endian):
//!
//! ```text
//! magic "MITAIIPK" · u32 format · u32 manifest length · u32 codec
//! u32 entries per block · u32 entry count · u32 grammar length
//! u64 × 5 section lengths: strings, index, postings, block offsets, blocks
//! manifest (JSON) · the five sections in that order · grammar
//! ```
//!
//! * **strings**: short strings many entries share (parts of speech, tags),
//!   stored once and referred to by number.
//! * **index**: a finite-state transducer mapping every written form to
//!   either one entry id or the offset of a list of ids in **postings**.
//! * **blocks**: entries in id order, a fixed number per block, each block
//!   compressed on its own so a lookup only unpacks what it needs.
//!
//! Format 2 added the frequency rank to entries (behind a flag bit); format 1
//! packs, which never set that bit, read unchanged.
//!
//! W62 (LANG-68): the grammar part (`grammar.rs`) follows the sections. Its
//! length sits in what was a reserved field, always 0 before: older engines
//! ignore both, and older packs simply have none.

use crate::dict::{Entry, Info, InfoValue, Lookup, PackManifest, Sense};
use crate::grammar::Grammar;
use std::cell::RefCell;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

pub const MAGIC: &[u8; 8] = b"MITAIIPK";
pub const FORMAT: u32 = 2;
/// The oldest format this build still reads.
pub const OLDEST_FORMAT: u32 = 1;
pub const HEADER_LEN: usize = 72;
/// Index values at or above this are offsets into the postings section.
pub const POSTINGS_FLAG: u64 = 1 << 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codec {
    None = 0,
    Lz4 = 1,
    Deflate = 2,
    Zstd = 3,
}

impl Codec {
    pub fn from_u32(n: u32) -> Option<Self> {
        [Codec::None, Codec::Lz4, Codec::Deflate, Codec::Zstd]
            .into_iter()
            .find(|c| *c as u32 == n)
    }

    pub fn name(self) -> &'static str {
        match self {
            Codec::None => "none",
            Codec::Lz4 => "lz4",
            Codec::Deflate => "deflate",
            Codec::Zstd => "zstd",
        }
    }
}

#[derive(Debug)]
pub struct PackError(pub String);

impl std::fmt::Display for PackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "dictionary pack: {}", self.0)
    }
}

impl std::error::Error for PackError {}

fn bad(message: impl Into<String>) -> PackError {
    PackError(message.into())
}

// ------------------------------------------------------------ entry encoding

const HAS_READING: u8 = 1;
const HAS_FORMS: u8 = 2;
const COMMON: u8 = 4;
const HAS_INFO: u8 = 8;
const HAS_FREQ: u8 = 16;

pub fn write_varint(out: &mut Vec<u8>, mut n: u64) {
    while n >= 0x80 {
        out.push(n as u8 | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

fn write_str(out: &mut Vec<u8>, s: &str) {
    write_varint(out, s.len() as u64);
    out.extend_from_slice(s.as_bytes());
}

/// Appends `entry` in the pack's binary form. `intern` turns a shared string
/// into its number in the strings section. The id and the keys are not
/// stored: the id is the entry's position, and the index holds the keys.
pub fn encode_entry(out: &mut Vec<u8>, entry: &Entry, intern: &mut dyn FnMut(&str) -> u32) {
    let mut flags = 0;
    if entry.reading.is_some() {
        flags |= HAS_READING;
    }
    if entry.forms.is_some() {
        flags |= HAS_FORMS;
    }
    if entry.is_common() {
        flags |= COMMON;
    }
    if entry.info.is_some() {
        flags |= HAS_INFO;
    }
    if entry.freq.is_some() {
        flags |= HAS_FREQ;
    }
    out.push(flags);
    write_str(out, &entry.headword);
    if let Some(reading) = &entry.reading {
        write_str(out, reading);
    }
    if let Some(forms) = &entry.forms {
        write_varint(out, forms.len() as u64);
        forms.iter().for_each(|f| write_str(out, f));
    }
    write_varint(out, entry.pos.len() as u64);
    entry
        .pos
        .iter()
        .for_each(|p| write_varint(out, intern(p) as u64));
    write_varint(out, entry.senses.len() as u64);
    for sense in &entry.senses {
        write_varint(out, sense.glosses.len() as u64);
        sense.glosses.iter().for_each(|g| write_str(out, g));
        // A count of zero stands for "no tags"; an empty list is not kept apart.
        let tags = sense.tags.as_deref().unwrap_or(&[]);
        write_varint(out, tags.len() as u64);
        tags.iter()
            .for_each(|t| write_varint(out, intern(t) as u64));
    }
    if let Some(info) = &entry.info {
        write_varint(out, info.0.len() as u64);
        for (key, value) in &info.0 {
            write_varint(out, intern(key) as u64);
            match value {
                InfoValue::One(s) => {
                    out.push(0);
                    write_str(out, s);
                }
                InfoValue::Many(list) => {
                    out.push(1);
                    write_varint(out, list.len() as u64);
                    list.iter().for_each(|s| write_str(out, s));
                }
            }
        }
    }
    if let Some(freq) = entry.freq {
        write_varint(out, u64::from(freq));
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }

    fn byte(&mut self) -> Result<u8, PackError> {
        let b = *self
            .bytes
            .get(self.at)
            .ok_or_else(|| bad("unexpected end of data"))?;
        self.at += 1;
        Ok(b)
    }

    fn varint(&mut self) -> Result<u64, PackError> {
        let mut n = 0u64;
        for shift in (0..64).step_by(7) {
            let b = self.byte()?;
            n |= u64::from(b & 0x7f) << shift;
            if b < 0x80 {
                return Ok(n);
            }
        }
        Err(bad("number too long"))
    }

    fn len(&mut self) -> Result<usize, PackError> {
        let n = self.varint()? as usize;
        // No count or length can exceed the bytes that are left.
        if n > self.bytes.len() - self.at {
            Err(bad("length runs past the end of data"))
        } else {
            Ok(n)
        }
    }

    fn slice(&mut self) -> Result<&'a [u8], PackError> {
        let len = self.len()?;
        let s = &self.bytes[self.at..self.at + len];
        self.at += len;
        Ok(s)
    }

    fn string(&mut self) -> Result<String, PackError> {
        std::str::from_utf8(self.slice()?)
            .map(str::to_owned)
            .map_err(|_| bad("text is not UTF-8"))
    }

    fn strings(&mut self) -> Result<Vec<String>, PackError> {
        (0..self.len()?).map(|_| self.string()).collect()
    }
}

fn decode_entry(id: u32, bytes: &[u8], strings: &[String]) -> Result<Entry, PackError> {
    let mut r = Reader::new(bytes);
    let shared = |r: &mut Reader| -> Result<String, PackError> {
        let n = r.varint()? as usize;
        strings
            .get(n)
            .cloned()
            .ok_or_else(|| bad("unknown shared string"))
    };
    let flags = r.byte()?;
    let headword = r.string()?;
    let reading = if flags & HAS_READING != 0 {
        Some(r.string()?)
    } else {
        None
    };
    let forms = if flags & HAS_FORMS != 0 {
        Some(r.strings()?)
    } else {
        None
    };
    let pos = (0..r.len()?)
        .map(|_| shared(&mut r))
        .collect::<Result<_, _>>()?;
    let mut senses = Vec::new();
    for _ in 0..r.len()? {
        // CC-CEDICT's cross-references read as words with pinyin (DICT-27).
        let glosses = r
            .strings()?
            .into_iter()
            .map(|g| match crate::dict::tidy_gloss(&g) {
                std::borrow::Cow::Borrowed(_) => g,
                std::borrow::Cow::Owned(tidy) => tidy,
            })
            .collect();
        let tags: Vec<String> = (0..r.len()?)
            .map(|_| shared(&mut r))
            .collect::<Result<_, _>>()?;
        senses.push(Sense {
            glosses,
            tags: (!tags.is_empty()).then_some(tags),
        });
    }
    let info = if flags & HAS_INFO != 0 {
        let mut items = Vec::new();
        for _ in 0..r.len()? {
            let key = shared(&mut r)?;
            let value = if r.byte()? == 0 {
                InfoValue::One(r.string()?)
            } else {
                InfoValue::Many(r.strings()?)
            };
            items.push((key, value));
        }
        Some(Info(items))
    } else {
        None
    };
    let freq = if flags & HAS_FREQ != 0 {
        Some(u32::try_from(r.varint()?).map_err(|_| bad("frequency rank too large"))?)
    } else {
        None
    };
    Ok(Entry {
        id,
        headword,
        reading,
        forms,
        pos,
        senses,
        keys: Vec::new(),
        common: (flags & COMMON != 0).then_some(true),
        freq,
        info,
    })
}

// ------------------------------------------------------------------- reading

/// A stretch of the pack's bytes, shared with the pack itself.
#[derive(Clone)]
struct Section {
    data: Arc<Vec<u8>>,
    range: Range<usize>,
}

impl AsRef<[u8]> for Section {
    fn as_ref(&self) -> &[u8] {
        &self.data[self.range.clone()]
    }
}

/// How many unpacked blocks are kept around. Subtitles repeat their words, so
/// a small cache catches most lookups.
const CACHE_SLOTS: usize = 64;

pub struct DictionaryPack {
    data: Arc<Vec<u8>>,
    manifest: PackManifest,
    codec: Codec,
    entries_per_block: u32,
    entry_count: u32,
    strings: Vec<String>,
    index: fst::Map<Section>,
    postings: Range<usize>,
    block_offsets: Range<usize>,
    blocks: Range<usize>,
    /// W62: forms, facts and usage, when the pack has them.
    grammar: Option<Grammar>,
    cache: RefCell<Vec<Option<UnpackedBlock>>>,
}

/// A block's number and its unpacked bytes.
type UnpackedBlock = (u32, Rc<Vec<u8>>);

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
}

impl DictionaryPack {
    /// Takes ownership of a pack file's bytes. Nothing is unpacked up front.
    pub fn from_bytes(data: Vec<u8>) -> Result<Self, PackError> {
        if data.len() < HEADER_LEN || &data[..8] != MAGIC {
            return Err(bad("this is not a mitaii dictionary pack"));
        }
        let format = u32_at(&data, 8);
        if !(OLDEST_FORMAT..=FORMAT).contains(&format) {
            return Err(bad(format!(
                "format {format} is not supported (this build reads formats {OLDEST_FORMAT} to {FORMAT})"
            )));
        }
        let manifest_len = u32_at(&data, 12) as usize;
        let codec_number = u32_at(&data, 16);
        let codec = Codec::from_u32(codec_number)
            .ok_or_else(|| bad(format!("unknown compression {codec_number}")))?;
        if !codec_supported(codec) {
            return Err(bad(format!(
                "this build cannot read {} compression",
                codec.name()
            )));
        }
        let entries_per_block = u32_at(&data, 20);
        let entry_count = u32_at(&data, 24);
        let mut at = HEADER_LEN;
        let mut take = |len: usize| -> Result<Range<usize>, PackError> {
            let end = at
                .checked_add(len)
                .filter(|end| *end <= data.len())
                .ok_or_else(|| bad("file is shorter than its header says"))?;
            let range = at..end;
            at = end;
            Ok(range)
        };
        let manifest_range = take(manifest_len)?;
        let lengths: Vec<usize> = (0..5)
            .map(|i| u64::from_le_bytes(data[32 + i * 8..40 + i * 8].try_into().unwrap()) as usize)
            .collect();
        let [strings, index, postings, block_offsets, blocks] = [
            take(lengths[0])?,
            take(lengths[1])?,
            take(lengths[2])?,
            take(lengths[3])?,
            take(lengths[4])?,
        ];

        let grammar_len = u32_at(&data, 28) as usize;
        let grammar_range = if grammar_len == 0 { None } else { Some(take(grammar_len)?) };

        let manifest: PackManifest = serde_json::from_slice(&data[manifest_range])
            .map_err(|e| bad(format!("manifest: {e}")))?;
        let strings = Reader::new(&data[strings]).strings()?;
        let block_count = if entries_per_block == 0 {
            0
        } else {
            entry_count.div_ceil(entries_per_block) as usize
        };
        if entries_per_block == 0 || block_offsets.len() != (block_count + 1) * 4 {
            return Err(bad("block table does not match the entry count"));
        }
        let data = Arc::new(data);
        let index = fst::Map::new(Section {
            data: data.clone(),
            range: index,
        })
        .map_err(|e| bad(format!("index: {e}")))?;
        let grammar = grammar_range.and_then(|range| Grammar::open(data.clone(), range));
        Ok(Self {
            data,
            manifest,
            codec,
            entries_per_block,
            entry_count,
            strings,
            index,
            postings,
            block_offsets,
            blocks,
            grammar,
            cache: RefCell::new(vec![None; CACHE_SLOTS]),
        })
    }

    pub fn manifest(&self) -> &PackManifest {
        &self.manifest
    }

    pub fn codec(&self) -> Codec {
        self.codec
    }

    pub fn entry_count(&self) -> u32 {
        self.entry_count
    }

    pub fn key_count(&self) -> usize {
        self.index.len()
    }

    pub fn contains(&self, key: &str) -> bool {
        self.index.contains_key(key)
    }

    /// Ids of the entries listed under `key`, ascending.
    pub fn ids(&self, key: &str) -> Vec<u32> {
        match self.index.get(key) {
            None => Vec::new(),
            Some(value) if value < POSTINGS_FLAG => vec![value as u32],
            Some(value) => self
                .posting_list((value - POSTINGS_FLAG) as usize)
                .unwrap_or_default(),
        }
    }

    fn posting_list(&self, offset: usize) -> Result<Vec<u32>, PackError> {
        let mut r = Reader::new(
            self.data[self.postings.clone()]
                .get(offset..)
                .ok_or_else(|| bad("bad postings offset"))?,
        );
        let mut ids = Vec::new();
        let mut id = 0u32;
        for _ in 0..r.len()? {
            id = id.wrapping_add(r.varint()? as u32);
            ids.push(id);
        }
        Ok(ids)
    }

    /// The stored bytes of block `number`.
    fn packed_block(&self, number: u32) -> Result<&[u8], PackError> {
        let offsets = &self.data[self.block_offsets.clone()];
        let (from, to) = (
            u32_at(offsets, number as usize * 4) as usize,
            u32_at(offsets, number as usize * 4 + 4) as usize,
        );
        self.data[self.blocks.clone()]
            .get(from..to)
            .ok_or_else(|| bad("bad block offset"))
    }

    fn unpacked_block(&self, number: u32) -> Result<Rc<Vec<u8>>, PackError> {
        let slot = number as usize % CACHE_SLOTS;
        if let Some((cached, bytes)) = &self.cache.borrow()[slot]
            && *cached == number
        {
            return Ok(bytes.clone());
        }
        let bytes = Rc::new(decompress(self.codec, self.packed_block(number)?)?);
        self.cache.borrow_mut()[slot] = Some((number, bytes.clone()));
        Ok(bytes)
    }

    fn entry_in_block(&self, id: u32, block: &[u8]) -> Result<Entry, PackError> {
        let mut r = Reader::new(block);
        // Entries sit one after another, each behind its length.
        for _ in 0..(id - 1) % self.entries_per_block {
            r.slice()?;
        }
        decode_entry(id, r.slice()?, &self.strings)
    }

    /// The pack's grammar part, when it has one.
    pub fn grammar(&self) -> Option<&Grammar> {
        self.grammar.as_ref()
    }

    /// The entry with this id (ids start at 1), with the facts of the
    /// grammar part added to its own.
    pub fn entry(&self, id: u32) -> Option<Entry> {
        let mut entry = self.stored_entry(id)?;
        if let Some(grammar) = &self.grammar {
            let facts = grammar.facts(id);
            if !facts.is_empty() {
                let info = entry.info.get_or_insert_with(Info::default);
                facts.into_iter().for_each(|(k, v)| info.set_default(k, v));
            }
        }
        Some(entry)
    }

    fn stored_entry(&self, id: u32) -> Option<Entry> {
        if id == 0 || id > self.entry_count {
            return None;
        }
        let number = (id - 1) / self.entries_per_block;
        if self.codec == Codec::None {
            // Stored as is: read straight from the file's bytes.
            return self
                .entry_in_block(id, self.packed_block(number).ok()?)
                .ok();
        }
        self.entry_in_block(id, &self.unpacked_block(number).ok()?)
            .ok()
    }

    /// Every entry in id order, each block read once (DICT-18's search index
    /// is built from this). Entries that do not decode are skipped.
    pub fn for_each_entry(&self, mut f: impl FnMut(Entry)) {
        let blocks = self.entry_count.div_ceil(self.entries_per_block);
        for number in 0..blocks {
            let unpacked;
            let block: &[u8] = if self.codec == Codec::None {
                match self.packed_block(number) {
                    Ok(b) => b,
                    Err(_) => continue,
                }
            } else {
                match decompress(self.codec, match self.packed_block(number) {
                    Ok(b) => b,
                    Err(_) => continue,
                }) {
                    Ok(b) => {
                        unpacked = b;
                        &unpacked
                    }
                    Err(_) => continue,
                }
            };
            let first = number * self.entries_per_block + 1;
            let last = (first + self.entries_per_block - 1).min(self.entry_count);
            let mut r = Reader::new(block);
            for id in first..=last {
                let Ok(bytes) = r.slice() else { break };
                if let Ok(entry) = decode_entry(id, bytes, &self.strings) {
                    f(entry);
                }
            }
        }
    }

    /// The keys an automaton accepts (a prefix, a wildcard pattern), in byte
    /// order, with their ids; at most `limit` keys. Returns how many were read.
    pub fn for_each_match<A: fst::Automaton>(
        &self,
        automaton: A,
        limit: usize,
        mut f: impl FnMut(&[u8], &[u32]),
    ) -> usize {
        use fst::{IntoStreamer, Streamer};
        let mut stream = self.index.search(automaton).into_stream();
        let mut ids = Vec::new();
        let mut read = 0;
        while let Some((key, value)) = stream.next() {
            if read >= limit {
                break;
            }
            read += 1;
            ids.clear();
            if value < POSTINGS_FLAG {
                ids.push(value as u32);
            } else if let Ok(list) = self.posting_list((value - POSTINGS_FLAG) as usize) {
                ids.extend(list);
            }
            f(key, &ids);
        }
        read
    }

    /// Every key, in byte order (W65: the text the search looks through for `*…` patterns).
    pub fn for_each_key(&self, mut f: impl FnMut(&[u8])) {
        use fst::Streamer;
        let mut stream = self.index.stream();
        while let Some((key, _)) = stream.next() {
            f(key);
        }
    }

    /// Every key with its ids, in byte order. For tools and tests.
    pub fn keys(&self) -> impl Iterator<Item = (String, Vec<u32>)> + '_ {
        use fst::Streamer;
        let mut stream = self.index.stream();
        std::iter::from_fn(move || {
            let (key, value) = stream.next()?;
            let key = String::from_utf8_lossy(key).into_owned();
            let ids = if value < POSTINGS_FLAG {
                vec![value as u32]
            } else {
                self.posting_list((value - POSTINGS_FLAG) as usize)
                    .unwrap_or_default()
            };
            Some((key, ids))
        })
    }
}

impl Lookup for DictionaryPack {
    fn lookup(&self, key: &str) -> Vec<Rc<Entry>> {
        self.ids(key)
            .into_iter()
            .filter_map(|id| self.entry(id))
            .map(Rc::new)
            .collect()
    }

    fn grammar(&self) -> Option<&Grammar> {
        self.grammar.as_ref()
    }
}

pub fn codec_supported(codec: Codec) -> bool {
    match codec {
        Codec::None => true,
        Codec::Lz4 => cfg!(feature = "codec-lz4"),
        Codec::Deflate => cfg!(feature = "codec-deflate"),
        Codec::Zstd => cfg!(feature = "codec-zstd"),
    }
}

/// Unpacks one compressed block, which starts with its unpacked length.
#[allow(unused_variables, unused_mut)]
fn decompress(codec: Codec, packed: &[u8]) -> Result<Vec<u8>, PackError> {
    let mut r = Reader::new(packed);
    let len = r.varint()? as usize;
    let body = &packed[r.at..];
    // A block never unpacks to more than a few hundred times its size.
    if len > body.len().saturating_mul(1024).max(1 << 16) {
        return Err(bad("block claims an implausible size"));
    }
    match codec {
        #[cfg(feature = "codec-lz4")]
        Codec::Lz4 => {
            let mut out = vec![0; len];
            let written = lz4_flex::block::decompress_into(body, &mut out)
                .map_err(|e| bad(format!("lz4: {e}")))?;
            out.truncate(written);
            Ok(out)
        }
        #[cfg(feature = "codec-deflate")]
        Codec::Deflate => miniz_oxide::inflate::decompress_to_vec_with_limit(body, len)
            .map_err(|e| bad(format!("deflate: {e}"))),
        #[cfg(feature = "codec-zstd")]
        Codec::Zstd => {
            use std::io::Read;
            let mut out = Vec::with_capacity(len);
            let mut decoder = ruzstd::decoding::StreamingDecoder::new(body)
                .map_err(|e| bad(format!("zstd: {e}")))?;
            decoder
                .read_to_end(&mut out)
                .map_err(|e| bad(format!("zstd: {e}")))?;
            Ok(out)
        }
        _ => Err(bad(format!(
            "this build cannot read {} compression",
            codec.name()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_survives_encoding() {
        let entry = Entry {
            id: 42,
            headword: "Morgen".into(),
            reading: Some("ˈmɔʁɡn̩".into()),
            forms: Some(vec!["Morgens".into()]),
            pos: vec!["noun".into()],
            senses: vec![
                Sense {
                    glosses: vec!["morning".into(), "morn".into()],
                    tags: None,
                },
                Sense {
                    glosses: vec!["east".into()],
                    tags: Some(vec!["archaic".into(), "noun".into()]),
                },
            ],
            keys: vec![],
            common: Some(true),
            freq: Some(1234),
            info: Some(Info(vec![
                ("gender".into(), InfoValue::One("m".into())),
                ("alt".into(), InfoValue::Many(vec!["a".into(), "b".into()])),
            ])),
        };
        let mut strings: Vec<String> = Vec::new();
        let mut intern = |s: &str| match strings.iter().position(|x| x == s) {
            Some(i) => i as u32,
            None => {
                strings.push(s.to_owned());
                strings.len() as u32 - 1
            }
        };
        let mut bytes = Vec::new();
        encode_entry(&mut bytes, &entry, &mut intern);
        assert_eq!(strings, ["noun", "archaic", "gender", "alt"]);
        assert_eq!(decode_entry(42, &bytes, &strings).unwrap(), entry);
        // Truncated or corrupt data is an error, never a panic.
        for cut in 0..bytes.len() {
            assert!(
                decode_entry(42, &bytes[..cut], &strings).is_err(),
                "cut at {cut}"
            );
        }
        assert!(decode_entry(42, &bytes, &[]).is_err());
    }

    #[test]
    fn entries_without_a_rank_encode_as_format_1_did() {
        let entry = Entry {
            id: 1,
            headword: "ja".into(),
            pos: vec!["particle".into()],
            senses: vec![Sense {
                glosses: vec!["yes".into()],
                tags: None,
            }],
            ..Default::default()
        };
        let mut intern = |_: &str| 0;
        let mut bytes = Vec::new();
        encode_entry(&mut bytes, &entry, &mut intern);
        // flags, "ja", one part of speech (string 0), one sense with one gloss and no tags.
        assert_eq!(
            bytes,
            [0, 2, b'j', b'a', 1, 0, 1, 1, 3, b'y', b'e', b's', 0]
        );
        assert_eq!(
            decode_entry(1, &bytes, &["particle".into()]).unwrap(),
            entry
        );
    }

    #[test]
    fn rejects_files_that_are_not_packs() {
        assert!(DictionaryPack::from_bytes(vec![]).is_err());
        assert!(DictionaryPack::from_bytes(vec![0; 200]).is_err());
        let mut wrong_format = vec![0; 200];
        wrong_format[..8].copy_from_slice(MAGIC);
        wrong_format[8] = 99;
        assert!(
            DictionaryPack::from_bytes(wrong_format)
                .err()
                .unwrap()
                .to_string()
                .contains("format 99")
        );
    }
}
