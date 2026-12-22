//! W62 (LANG-68): what a pack knows about the grammar of its words: which
//! form of its word a written form is, facts such as a noun's gender or a
//! verb's partner, and which reading of a homograph running text uses.
//!
//! It is a part of the pack file of its own, written after the last of the
//! five sections that `pack.rs` describes; its length is in the header field
//! that was reserved before (`u32` at offset 28). An engine that does not
//! know it (0.2.1 and older) reads the same file as if it were not there,
//! and an engine that does reads an older pack as one with no grammar.
//!
//! ```text
//! u32 version (1) · u32 number of parts · u32 × parts: their lengths · the parts
//! 0 strings      u32 count · u32 × (count + 1) offsets · UTF-8
//! 1 paradigms    u32 count · u32 × (count + 1) offsets · records
//!                record: strip · rules · (form string, code string)…
//! 2 entries      u32 count · u32 × (blocks of 16 + 1) offsets · records
//!                record: paradigm + 1 (0: none) · facts · (key string, value string)…
//! 3 use          an fst: written form → offset into part 4
//! 4 use lists    n · (entry id, share of 255)…
//! 5 order        u8 n · n × tag name string (varint) · n × n u8 costs
//! ```
//!
//! **Paradigms.** Words that inflect alike share one paradigm: a list of
//! rules, each a form and what it is ("pst.sbj.1s|pst.sbj.3s"). A form is
//! written with stand-ins: [`STEM`] is the headword without its last `strip`
//! characters, [`SLOT`]` + n` is the headword's letter number `n` (Arabic,
//! where the vowels sit between a word's letters), and [`STRESS`]` + n` puts
//! a stress mark on the letter `n` places before the end of the stem.

use crate::lang::normalize;
use crate::pack::write_varint;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;

pub const VERSION: u32 = 1;
/// Stands for the headword without its last `strip` characters.
pub const STEM: char = '\u{E000}';
/// `SLOT + n`: letter number `n` of the headword (from 0).
pub const SLOT: u32 = 0xE001;
pub const SLOTS: u32 = 0x40;
/// `STRESS + n`: the stem with a stress mark after its letter `n` places
/// before the end (1 is the last letter).
pub const STRESS: u32 = 0xE100;
/// Entries behind each offset of the entry table.
const ENTRY_BLOCK: usize = 16;
const PARTS: usize = 6;

// ------------------------------------------------------------------ writing

/// One form of a paradigm: how it is made, and what it is.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Rule {
    pub form: String,
    /// Codes such as "prs.1s", several joined by "|".
    pub codes: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Default)]
pub struct Paradigm {
    pub strip: u32,
    pub rules: Vec<Rule>,
}

/// What is written about one entry.
#[derive(Debug, Clone, Default)]
pub struct EntryGrammar {
    pub paradigm: Option<Paradigm>,
    pub facts: Vec<(String, String)>,
}

impl EntryGrammar {
    pub fn is_empty(&self) -> bool {
        self.facts.is_empty() && self.paradigm.is_none()
    }

    pub fn fact(&mut self, key: &str, value: impl Into<String>) {
        let value = value.into();
        if !value.is_empty() && !self.facts.iter().any(|(k, _)| k == key) {
            self.facts.push((key.to_owned(), value));
        }
    }
}

/// How likely one part of speech is right after another, against how common
/// it is on its own: 128 is no difference, less is likelier, in tenths of a
/// nat. Tag 0 is the start of a sentence.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Order {
    pub tags: Vec<String>,
    /// `costs[a * tags.len() + b]`: b after a.
    pub costs: Vec<u8>,
}

/// Everything the grammar part of a pack holds, before it is written.
#[derive(Debug, Clone, Default)]
pub struct GrammarData {
    /// One per entry, in entry order.
    pub entries: Vec<EntryGrammar>,
    /// Written form → (entry number from 0, share of its uses in text, of 255).
    pub usage: Vec<(String, Vec<(u32, u8)>)>,
    pub order: Order,
}

fn offsets_part(records: &[Vec<u8>], count: usize) -> Vec<u8> {
    let mut out = (count as u32).to_le_bytes().to_vec();
    let mut at = 0u32;
    for r in records {
        out.extend(at.to_le_bytes());
        at += r.len() as u32;
    }
    out.extend(at.to_le_bytes());
    records.iter().for_each(|r| out.extend_from_slice(r));
    out
}

impl GrammarData {
    pub fn is_empty(&self) -> bool {
        self.usage.is_empty() && self.entries.iter().all(EntryGrammar::is_empty)
    }

    /// Number of different paradigms, for the build log.
    pub fn paradigm_count(&self) -> usize {
        self.entries
            .iter()
            .filter_map(|e| e.paradigm.as_ref())
            .collect::<std::collections::HashSet<_>>()
            .len()
    }

    /// The bytes written after the pack's last section.
    pub fn encode(&self) -> Vec<u8> {
        if self.is_empty() {
            return Vec::new();
        }
        let mut strings: Vec<Vec<u8>> = Vec::new();
        let mut numbers: HashMap<String, u64> = HashMap::new();
        let mut intern = |s: &str| -> u64 {
            if let Some(n) = numbers.get(s) {
                return *n;
            }
            let n = strings.len() as u64;
            strings.push(s.as_bytes().to_vec());
            numbers.insert(s.to_owned(), n);
            n
        };
        let mut paradigms: Vec<Vec<u8>> = Vec::new();
        let mut paradigm_numbers: HashMap<&Paradigm, u64> = HashMap::new();
        let mut entries: Vec<Vec<u8>> = Vec::new();
        for chunk in self.entries.chunks(ENTRY_BLOCK) {
            let mut block = Vec::new();
            for e in chunk {
                let number = match &e.paradigm {
                    None => 0,
                    Some(p) => match paradigm_numbers.get(p) {
                        Some(n) => *n,
                        None => {
                            let mut record = Vec::new();
                            write_varint(&mut record, u64::from(p.strip));
                            write_varint(&mut record, p.rules.len() as u64);
                            for r in &p.rules {
                                write_varint(&mut record, intern(&r.form));
                                write_varint(&mut record, intern(&r.codes));
                            }
                            paradigms.push(record);
                            let n = paradigms.len() as u64;
                            paradigm_numbers.insert(p, n);
                            n
                        }
                    },
                };
                write_varint(&mut block, number);
                write_varint(&mut block, e.facts.len() as u64);
                for (k, v) in &e.facts {
                    write_varint(&mut block, intern(k));
                    write_varint(&mut block, intern(v));
                }
            }
            entries.push(block);
        }
        let mut usage: Vec<&(String, Vec<(u32, u8)>)> = self.usage.iter().collect();
        usage.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
        usage.dedup_by(|a, b| a.0 == b.0);
        let mut lists = Vec::new();
        let mut map = fst::MapBuilder::memory();
        for (form, uses) in usage {
            map.insert(form, lists.len() as u64).expect("forms are sorted and distinct");
            write_varint(&mut lists, uses.len() as u64);
            for (entry, share) in uses {
                write_varint(&mut lists, u64::from(*entry) + 1);
                lists.push(*share);
            }
        }
        let mut order = Vec::new();
        order.push(self.order.tags.len() as u8);
        for t in &self.order.tags {
            write_varint(&mut order, intern(t));
        }
        order.extend_from_slice(&self.order.costs);
        let parts = [
            offsets_part(&strings, strings.len()),
            offsets_part(&paradigms, paradigms.len()),
            offsets_part(&entries, self.entries.len()),
            map.into_inner().expect("the map is built in memory"),
            lists,
            order,
        ];
        let mut out = VERSION.to_le_bytes().to_vec();
        out.extend((parts.len() as u32).to_le_bytes());
        parts.iter().for_each(|p| out.extend((p.len() as u32).to_le_bytes()));
        parts.iter().for_each(|p| out.extend_from_slice(p));
        out
    }
}

// ------------------------------------------------------------------ reading

/// A stretch of the pack's bytes.
#[derive(Clone)]
struct Part {
    data: Arc<Vec<u8>>,
    range: Range<usize>,
}

impl AsRef<[u8]> for Part {
    fn as_ref(&self) -> &[u8] {
        &self.data[self.range.clone()]
    }
}

fn u32_at(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize)
}

fn varint(bytes: &[u8], at: &mut usize) -> Option<usize> {
    let mut n = 0usize;
    for shift in (0..35).step_by(7) {
        let b = *bytes.get(*at)?;
        *at += 1;
        n |= usize::from(b & 0x7f) << shift;
        if b < 0x80 {
            return Some(n);
        }
    }
    None
}

/// What a written form is of its word.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reading {
    /// The form with its marks (Russian stress, Arabic vowels).
    pub marked: String,
    /// What it is, likeliest first: "pst.sbj.1s", "pst.sbj.3s".
    pub codes: Vec<String>,
}

/// The grammar part of an open pack. Nothing is unpacked up front.
pub struct Grammar {
    parts: Vec<Part>,
    strings: usize,
    paradigms: usize,
    entries: usize,
    usage: Option<fst::Map<Part>>,
    order: Order,
}

impl Grammar {
    /// Reads the grammar part at `range` of a pack's bytes; `None` when it is
    /// damaged or of a version this build does not know, so that the pack
    /// still works as one without grammar.
    pub fn open(data: Arc<Vec<u8>>, range: Range<usize>) -> Option<Self> {
        let bytes = data.get(range.clone())?;
        if u32_at(bytes, 0)? != VERSION as usize {
            return None;
        }
        let count = u32_at(bytes, 4)?;
        if !(PARTS..=64).contains(&count) {
            return None;
        }
        let mut at = range.start + 8 + count * 4;
        let mut parts = Vec::with_capacity(count);
        for i in 0..count {
            let len = u32_at(bytes, 8 + i * 4)?;
            let end = at.checked_add(len).filter(|e| *e <= range.end)?;
            parts.push(Part { data: data.clone(), range: at..end });
            at = end;
        }
        let count_of = |p: usize| u32_at(parts[p].as_ref(), 0);
        let (strings, paradigms, entries) = (count_of(0)?, count_of(1)?, count_of(2)?);
        let mut grammar = Self {
            // Its checksum first: the transducer trusts its own bytes.
            usage: fst::Map::new(parts[3].clone()).ok().filter(|m| m.as_fst().verify().is_ok()),
            parts,
            strings,
            paradigms,
            entries,
            order: Order::default(),
        };
        grammar.order = grammar.read_order().unwrap_or_default();
        Some(grammar)
    }

    fn read_order(&self) -> Option<Order> {
        let bytes = self.parts[5].as_ref();
        let n = usize::from(*bytes.first()?);
        let mut at = 1;
        let mut tags = Vec::with_capacity(n);
        for _ in 0..n {
            tags.push(self.string(varint(bytes, &mut at)?)?.to_owned());
        }
        Some(Order { tags, costs: bytes.get(at..at + n * n)?.to_vec() })
    }

    fn item(&self, part: usize, count: usize, n: usize) -> Option<&[u8]> {
        if n >= count {
            return None;
        }
        let bytes = self.parts[part].as_ref();
        let body = bytes.get(4 + (count + 1) * 4..)?;
        let (from, to) = (u32_at(bytes, 4 + n * 4)?, u32_at(bytes, 8 + n * 4)?);
        body.get(from..to)
    }

    fn string(&self, n: usize) -> Option<&str> {
        std::str::from_utf8(self.item(0, self.strings, n)?).ok()
    }

    /// The record of entry `id`: (paradigm + 1, facts).
    fn entry(&self, id: u32) -> Option<(usize, Vec<(&str, &str)>)> {
        let n = (id as usize).checked_sub(1).filter(|n| *n < self.entries)?;
        let blocks = self.entries.div_ceil(ENTRY_BLOCK);
        let bytes = self.item(2, blocks, n / ENTRY_BLOCK)?;
        let mut at = 0;
        for i in 0..=n % ENTRY_BLOCK {
            let paradigm = varint(bytes, &mut at)?;
            let facts = varint(bytes, &mut at)?;
            if i < n % ENTRY_BLOCK {
                for _ in 0..facts * 2 {
                    varint(bytes, &mut at)?;
                }
                continue;
            }
            let mut list = Vec::with_capacity(facts.min(16));
            for _ in 0..facts {
                let key = self.string(varint(bytes, &mut at)?)?;
                let value = self.string(varint(bytes, &mut at)?)?;
                list.push((key, value));
            }
            return Some((paradigm, list));
        }
        None
    }

    /// The facts the pack has about entry `id`: ("gender", "m")…
    pub fn facts(&self, id: u32) -> Vec<(&str, &str)> {
        self.entry(id).map(|(_, f)| f).unwrap_or_default()
    }

    pub fn fact(&self, id: u32, key: &str) -> Option<&str> {
        self.entry(id)?.1.into_iter().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    pub fn has_paradigm(&self, id: u32) -> bool {
        self.entry(id).is_some_and(|(p, _)| p > 0)
    }

    /// Every form of entry `id`, whose headword is `headword`: (with marks, codes).
    pub fn forms(&self, id: u32, headword: &str) -> Vec<(String, &str)> {
        let mut out = Vec::new();
        self.each_form(id, headword, |form, codes| out.push((form, codes)));
        out
    }

    fn each_form<'a>(&'a self, id: u32, headword: &str, mut f: impl FnMut(String, &'a str)) -> Option<()> {
        let (paradigm, _) = self.entry(id)?;
        let bytes = self.item(1, self.paradigms, paradigm.checked_sub(1)?)?;
        let mut at = 0;
        let strip = varint(bytes, &mut at)?;
        let letters: Vec<char> = headword.chars().collect();
        let stem = &letters[..letters.len().saturating_sub(strip)];
        for _ in 0..varint(bytes, &mut at)? {
            let form = self.string(varint(bytes, &mut at)?)?;
            let codes = self.string(varint(bytes, &mut at)?)?;
            f(expand(form, stem, &letters), codes);
        }
        Some(())
    }

    /// What `text` is of entry `id`: the readings of every form of the word
    /// that is written this way. Empty when the pack has no table for the
    /// word or the form is not in it.
    pub fn readings(&self, lang: &str, id: u32, headword: &str, text: &str) -> Vec<Reading> {
        let key = normalize::key(lang, text);
        let mut out: Vec<Reading> = Vec::new();
        self.each_form(id, headword, |form, codes| {
            // Most forms differ in length or their first letters; the key is only made for the rest.
            if !could_match(&form, &key) || normalize::key(lang, &form) != key {
                return;
            }
            let codes = codes.split('|').map(str::to_owned);
            match out.iter_mut().find(|r| r.marked == form) {
                Some(r) => r.codes.extend(codes),
                None => out.push(Reading { marked: form, codes: codes.collect() }),
            }
        });
        out
    }

    /// How running text uses a written form: (entry id, share from 0 to 1),
    /// the most used first.
    pub fn usage(&self, form: &str) -> Vec<(u32, f32)> {
        let Some(at) = self.usage.as_ref().and_then(|u| u.get(form)) else {
            return Vec::new();
        };
        let bytes = self.parts[4].as_ref();
        let mut at = at as usize;
        let Some(n) = varint(bytes, &mut at) else { return Vec::new() };
        let mut out = Vec::with_capacity(n.min(16));
        for _ in 0..n {
            let (Some(id), Some(share)) = (varint(bytes, &mut at), bytes.get(at)) else { break };
            at += 1;
            out.push((id as u32, f32::from(*share) / 255.0));
        }
        out
    }

    pub fn order(&self) -> &Order {
        &self.order
    }
}

impl Order {
    /// The number of a part of speech, when the table has it.
    pub fn tag(&self, pos: &str) -> Option<usize> {
        self.tags.iter().position(|t| t == pos)
    }

    /// The cost of `b` right after `a`, in nats; below 0 for a likely pair.
    pub fn cost(&self, a: usize, b: usize) -> f32 {
        self.costs.get(a * self.tags.len() + b).map_or(0.0, |c| (f32::from(*c) - 128.0) / 10.0)
    }
}

/// A quick test that cannot reject a form whose key is `key`: marks and
/// folded letters only ever shorten or replace, never add.
fn could_match(form: &str, key: &str) -> bool {
    if form.len() < key.len() {
        return false;
    }
    // Vowelled Arabic is long, so its length says little: count the letters.
    // So is Hebrew with its points.
    let letters = |s: &str| s.chars().filter(|c| !matches!(c, '\u{0640}' | '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{0591}'..='\u{05C7}')).count();
    !form.starts_with(|c| ('\u{0590}'..='\u{06FF}').contains(&c)) || letters(form) == letters(key)
}

/// A rule's form for one word. `stem` is the headword without its last
/// letters, `letters` all of it.
fn expand(template: &str, stem: &[char], letters: &[char]) -> String {
    let mut out = String::with_capacity(template.len() + stem.len() * 2);
    for c in template.chars() {
        let n = c as u32;
        if c == STEM {
            out.extend(stem);
        } else if (SLOT..SLOT + SLOTS).contains(&n) {
            out.extend(letters.get((n - SLOT) as usize));
        } else if (STRESS + 1..STRESS + 0x80).contains(&n) {
            let from_end = (n - STRESS) as usize;
            for (i, l) in stem.iter().enumerate() {
                out.push(*l);
                if stem.len() - i == from_end {
                    out.push('\u{0301}');
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(form: &str, codes: &str) -> Rule {
        Rule { form: form.into(), codes: codes.into() }
    }

    fn open(data: &GrammarData) -> Grammar {
        let bytes = data.encode();
        let len = bytes.len();
        Grammar::open(Arc::new(bytes), 0..len).unwrap()
    }

    #[test]
    fn words_that_inflect_alike_share_a_table() {
        let ar = Paradigm {
            strip: 2,
            rules: vec![rule("\u{E000}ar", "inf"), rule("\u{E000}o", "prs.1s"), rule("\u{E000}ase", "pst.sbj.1s|pst.sbj.3s")],
        };
        let entries = (0..40)
            .map(|i| EntryGrammar {
                paradigm: (i % 2 == 0).then(|| ar.clone()),
                facts: if i == 7 { vec![("gender".into(), "f".into())] } else { vec![] },
            })
            .collect();
        let data = GrammarData { entries, ..Default::default() };
        assert_eq!(data.paradigm_count(), 1);
        let g = open(&data);
        let r = g.readings("es", 39, "hablar", "Hablase");
        assert_eq!(r[0].marked, "hablase");
        assert_eq!(r[0].codes, ["pst.sbj.1s", "pst.sbj.3s"]);
        assert!(g.readings("es", 39, "hablar", "hablado").is_empty());
        assert!(g.readings("es", 38, "hablar", "hablase").is_empty());
        assert_eq!(g.fact(8, "gender"), Some("f"));
        assert_eq!(g.facts(9), []);
        assert_eq!(g.facts(0), []);
        assert_eq!(g.facts(41), []);
        assert_eq!(g.forms(1, "cantar").len(), 3);
    }

    #[test]
    fn stress_and_vowels_come_back_on_the_right_letters() {
        let stress = |n: u32| char::from_u32(STRESS + n).unwrap();
        let slot = |n: u32| char::from_u32(SLOT + n).unwrap();
        let data = GrammarData {
            entries: vec![
                EntryGrammar {
                    paradigm: Some(Paradigm {
                        strip: 1,
                        rules: vec![rule("\u{E000}а\u{301}", "nom.sg"), rule(&format!("{}ы", stress(4)), "nom.pl")],
                    }),
                    ..Default::default()
                },
                EntryGrammar {
                    paradigm: Some(Paradigm {
                        strip: 0,
                        rules: vec![rule(&format!("يَ{}ْ{}ُ{}ُ", slot(0), slot(1), slot(2)), "ipf.3sm")],
                    }),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let g = open(&data);
        assert_eq!(g.readings("ru", 1, "голова", "головы")[0].marked, "го\u{301}ловы");
        assert_eq!(g.readings("ru", 1, "голова", "голова")[0].marked, "голова\u{301}");
        assert_eq!(g.readings("ar", 2, "كتب", "يكتب")[0].marked, "يَكْتُبُ");
    }

    #[test]
    fn usage_and_order_survive() {
        let data = GrammarData {
            entries: vec![EntryGrammar::default(); 3],
            usage: vec![("de".into(), vec![(2, 250), (0, 5)]), ("a".into(), vec![(1, 255)])],
            order: Order { tags: vec!["".into(), "noun".into()], costs: vec![90, 12, 7, 31] },
        };
        let g = open(&data);
        assert_eq!(g.usage("de")[0].0, 3);
        assert!(g.usage("de")[0].1 > 0.9 && g.usage("nada").is_empty());
        assert_eq!(g.order().tag("noun"), Some(1));
        assert_eq!(g.order().cost(1, 0), (7.0 - 128.0) / 10.0);
    }

    #[test]
    fn a_damaged_part_is_no_grammar_and_never_a_panic() {
        let data = GrammarData {
            entries: vec![EntryGrammar { facts: vec![("gender".into(), "m".into())], ..Default::default() }],
            usage: vec![("x".into(), vec![(0, 1)])],
            ..Default::default()
        };
        let bytes = data.encode();
        for cut in 0..bytes.len() {
            if let Some(g) = Grammar::open(Arc::new(bytes[..cut].to_vec()), 0..cut) {
                let _ = (g.facts(1), g.usage("x"), g.readings("es", 1, "x", "x"));
            }
        }
        for i in 0..bytes.len() {
            let mut b = bytes.clone();
            b[i] ^= 0xff;
            let len = b.len();
            if let Some(g) = Grammar::open(Arc::new(b), 0..len) {
                let _ = (g.facts(1), g.usage("x"), g.readings("es", 1, "x", "x"));
            }
        }
        assert!(GrammarData::default().encode().is_empty());
    }
}
