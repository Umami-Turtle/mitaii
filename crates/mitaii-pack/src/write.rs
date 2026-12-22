//! Writes the dictionary pack format that `mitaii_core::pack` reads.

use mitaii_core::dict::{Entry, PackManifest};
use mitaii_core::grammar::GrammarData;
use mitaii_core::pack::{
    Codec, FORMAT, HEADER_LEN, MAGIC, POSTINGS_FLAG, encode_entry, write_varint,
};
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy)]
pub struct PackOptions {
    pub codec: Codec,
    /// Entries stored (and unpacked) together. Larger blocks compress better
    /// and make each lookup unpack more.
    pub entries_per_block: u32,
    /// Compression effort, in the codec's own scale.
    pub level: i32,
}

impl Default for PackOptions {
    fn default() -> Self {
        // Chosen by measurement (`examples/bench.rs`): stored as is, entries
        // are read fastest, and the file still compresses well in transit,
        // better than a pack compressed block by block does.
        Self {
            codec: Codec::None,
            entries_per_block: 8,
            level: 0,
        }
    }
}

fn compress(codec: Codec, level: i32, raw: &[u8]) -> Vec<u8> {
    if codec == Codec::None {
        return raw.to_vec();
    }
    let mut out = Vec::new();
    write_varint(&mut out, raw.len() as u64);
    match codec {
        Codec::None => unreachable!(),
        Codec::Lz4 => out.extend(lz4_flex::block::compress(raw)),
        Codec::Deflate => out.extend(miniz_oxide::deflate::compress_to_vec(
            raw,
            level.clamp(1, 10) as u8,
        )),
        Codec::Zstd => out.extend(
            zstd::bulk::compress(raw, level).expect("zstd compression cannot fail in memory"),
        ),
    }
    out
}

/// Builds a pack from `entries`, whose ids become 1, 2, 3… in order.
///
/// `manifest.version` is extended with a hash of the contents, so every
/// rebuild that changes anything is a new version and installed copies get
/// replaced. Returns the file's bytes and the final manifest.
pub fn build_pack(
    manifest: PackManifest,
    entries: &[Entry],
    options: PackOptions,
) -> (Vec<u8>, PackManifest) {
    build_pack_with(manifest, entries, &GrammarData::default(), &[], options)
}

/// [`build_pack`] with a grammar part after the sections (W62, LANG-68).
/// `beside` is a digest of the files that travel with the pack (W75, PLAT-22):
/// a new tokeniser beside the same entries is a new version too.
pub fn build_pack_with(
    mut manifest: PackManifest,
    entries: &[Entry],
    grammar: &GrammarData,
    beside: &[u8],
    options: PackOptions,
) -> (Vec<u8>, PackManifest) {
    assert!(grammar.entries.is_empty() || grammar.entries.len() == entries.len());
    let grammar = grammar.encode();
    let per_block = options.entries_per_block.max(1) as usize;

    // Entries, with the strings they share collected on the way.
    let mut shared: Vec<String> = Vec::new();
    let mut shared_index: HashMap<String, u32> = HashMap::new();
    let mut intern = |s: &str| match shared_index.get(s) {
        Some(n) => *n,
        None => {
            let n = shared.len() as u32;
            shared.push(s.to_owned());
            shared_index.insert(s.to_owned(), n);
            n
        }
    };
    let mut blocks = Vec::new();
    let mut block_offsets: Vec<u8> = Vec::new();
    let mut one = Vec::new();
    for chunk in entries.chunks(per_block) {
        block_offsets.extend((blocks.len() as u32).to_le_bytes());
        let mut raw = Vec::new();
        for entry in chunk {
            one.clear();
            encode_entry(&mut one, entry, &mut intern);
            write_varint(&mut raw, one.len() as u64);
            raw.extend_from_slice(&one);
        }
        blocks.extend(compress(options.codec, options.level, &raw));
    }
    block_offsets.extend((blocks.len() as u32).to_le_bytes());
    assert!(blocks.len() < u32::MAX as usize, "entry blocks exceed 4 GB");

    let mut strings = Vec::new();
    write_varint(&mut strings, shared.len() as u64);
    for s in &shared {
        write_varint(&mut strings, s.len() as u64);
        strings.extend_from_slice(s.as_bytes());
    }

    // The index: written form → entry ids, in byte order as the transducer needs.
    let mut by_key: BTreeMap<&str, Vec<u32>> = BTreeMap::new();
    for (i, entry) in entries.iter().enumerate() {
        for key in &entry.keys {
            let ids = by_key.entry(key).or_default();
            if ids.last() != Some(&(i as u32 + 1)) {
                ids.push(i as u32 + 1);
            }
        }
    }
    let mut postings = Vec::new();
    let mut index = fst::MapBuilder::memory();
    for (key, ids) in &by_key {
        let value = if let [id] = ids[..] {
            u64::from(id)
        } else {
            let offset = postings.len() as u64;
            write_varint(&mut postings, ids.len() as u64);
            let mut last = 0;
            for id in ids {
                write_varint(&mut postings, u64::from(id - last));
                last = *id;
            }
            POSTINGS_FLAG | offset
        };
        index
            .insert(key, value)
            .expect("keys are sorted and distinct");
    }
    let index = index.into_inner().expect("the index is built in memory");

    let sections = [strings, index, postings, block_offsets, blocks];
    let mut hash = sha1_smol::Sha1::new();
    sections.iter().for_each(|s| hash.update(s));
    hash.update(&grammar);
    hash.update(beside);
    manifest.version = format!("{}+{}", manifest.version, &hash.digest().to_string()[..8]);
    manifest.entry_count = entries.len() as u32;
    let manifest_json = serde_json::to_vec(&manifest).expect("a manifest is plain data");

    let mut out = Vec::with_capacity(
        HEADER_LEN + manifest_json.len() + sections.iter().map(Vec::len).sum::<usize>(),
    );
    out.extend_from_slice(MAGIC);
    for n in [
        FORMAT,
        manifest_json.len() as u32,
        options.codec as u32,
        per_block as u32,
        entries.len() as u32,
        grammar.len() as u32,
    ] {
        out.extend(n.to_le_bytes());
    }
    sections
        .iter()
        .for_each(|s| out.extend((s.len() as u64).to_le_bytes()));
    debug_assert_eq!(out.len(), HEADER_LEN);
    out.extend(manifest_json);
    sections.iter().for_each(|s| out.extend_from_slice(s));
    out.extend(grammar);
    (out, manifest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::dict::{Info, InfoValue, Lookup, Sense, Source};
    use mitaii_core::pack::DictionaryPack;

    fn manifest() -> PackManifest {
        PackManifest {
            lang: "de".into(),
            version: "2026-01-01".into(),
            gloss_lang: "en".into(),
            entry_count: 0,
            entries: "dictionary.pack".into(),
            tokenizer: None,
            sources: vec![Source {
                name: "test".into(),
                license: "CC0".into(),
                url: "https://example.org".into(),
                ..Default::default()
            }],
            ..Default::default()
        }
    }

    fn entries(n: u32) -> Vec<Entry> {
        (1..=n)
            .map(|i| Entry {
                id: i,
                headword: format!("wort{i}"),
                reading: (i % 3 == 0).then(|| format!("ˈvɔʁt{i}")),
                forms: (i % 5 == 0).then(|| vec![format!("Wort{i}")]),
                pos: vec![if i % 2 == 0 { "noun" } else { "verb" }.into()],
                senses: vec![Sense {
                    glosses: vec![format!("word number {i}"), "a word".into()],
                    tags: (i % 4 == 0).then(|| vec!["colloquial".into()]),
                }],
                // "wort" is shared by all, and every entry is also findable under its neighbour's plural.
                keys: vec![
                    format!("wort{i}"),
                    "wort".into(),
                    format!("wörter{}", i / 2),
                ],
                common: (i % 7 == 0).then_some(true),
                freq: (i % 3 == 1).then_some(i * 10),
                info: (i % 6 == 0)
                    .then(|| Info(vec![("gender".into(), InfoValue::One("n".into()))])),
            })
            .collect()
    }

    #[test]
    fn a_language_analyses_the_same_however_the_lines_arrive() {
        use mitaii_core::engine::Language;
        let language = || {
            let (bytes, _) = build_pack(
                PackManifest {
                    lang: "xx".into(),
                    ..manifest()
                },
                &entries(40_000),
                PackOptions::default(),
            );
            Language::new(DictionaryPack::from_bytes(bytes).unwrap(), None)
        };
        // More distinct words than a language keeps between analyses, so its memory is emptied on the way.
        let lines: Vec<String> = (0..2_000u32)
            .map(|i| {
                (0..12)
                    .map(|j| format!("wort{} ", (i * 12 + j) % 30_000 + 1))
                    .collect()
            })
            .collect();
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        let (together, apart) = (language(), language());
        assert_eq!(together.analyzer(), "generic");
        let all = together.analyze(&lines);
        let one_by_one: Vec<_> = lines
            .iter()
            .map(|line| apart.analyze(&[line]).remove(0))
            .collect();
        assert_eq!(all, one_by_one);
        assert_eq!(all[0][0].entry_ids, Some(vec![1]));
        assert_eq!(all[0][0].gloss.as_deref(), Some("word number 1; a word"));
        // A second pass, served from memory, is the same again.
        assert_eq!(together.analyze(&lines), all);
    }

    #[test]
    fn every_codec_gives_back_what_went_in() {
        let entries = entries(1000);
        for codec in [Codec::None, Codec::Lz4, Codec::Deflate, Codec::Zstd] {
            for entries_per_block in [1, 7, 64] {
                let (bytes, built) = build_pack(
                    manifest(),
                    &entries,
                    PackOptions {
                        codec,
                        entries_per_block,
                        level: 6,
                    },
                );
                let pack = DictionaryPack::from_bytes(bytes).unwrap();
                assert_eq!(pack.manifest(), &built);
                assert_eq!((pack.entry_count(), pack.codec()), (1000, codec));
                for e in &entries {
                    let stored = pack.entry(e.id).unwrap();
                    assert_eq!(
                        stored,
                        Entry {
                            keys: vec![],
                            ..e.clone()
                        },
                        "{codec:?}/{entries_per_block}"
                    );
                }
                assert_eq!(pack.entry(0), None);
                assert_eq!(pack.entry(1001), None);
                assert_eq!(pack.ids("wort17"), [17]);
                assert_eq!(pack.ids("wörter8"), [16, 17]);
                assert_eq!(pack.ids("wort").len(), 1000);
                assert_eq!(pack.ids("Wort17"), [] as [u32; 0]);
                assert_eq!(
                    pack.lookup("wörter8")
                        .iter()
                        .map(|e| e.headword.as_str())
                        .collect::<Vec<_>>(),
                    ["wort16", "wort17"]
                );
                assert_eq!(pack.key_count(), 1000 + 1 + 501);
            }
        }
    }

    #[test]
    fn a_gloss_file_loads_as_a_language_and_gives_senses_by_id() {
        use mitaii_core::engine::Language;
        // As `crate::build` writes one: no keys, no headwords, entry n = main entry n.
        let glosses: Vec<Entry> = (1..=20u32)
            .map(|i| Entry {
                id: i,
                senses: if i % 2 == 0 {
                    vec![Sense {
                        glosses: vec![format!("mot {i}")],
                        tags: None,
                    }]
                } else {
                    vec![]
                },
                ..Default::default()
            })
            .collect();
        let (bytes, _) = build_pack(
            PackManifest {
                lang: "ja".into(),
                gloss_lang: "fr".into(),
                entries: "glosses-fr.pack".into(),
                ..manifest()
            },
            &glosses,
            PackOptions::default(),
        );
        let language = Language::new(DictionaryPack::from_bytes(bytes).unwrap(), None);
        assert_eq!(language.manifest().gloss_lang, "fr");
        let found = language.entries(&[4, 5, 99]);
        let senses: Vec<usize> = found.iter().map(|e| e.senses.len()).collect();
        assert_eq!(found.iter().map(|e| e.id).collect::<Vec<_>>(), [4, 5]);
        assert_eq!(senses, [1, 0]);
        assert_eq!(found[0].senses[0].glosses, ["mot 4"]);
    }

    #[test]
    fn the_version_follows_the_contents() {
        let options = PackOptions::default();
        let (_, a) = build_pack(manifest(), &entries(10), options);
        let (_, again) = build_pack(manifest(), &entries(10), options);
        let (_, b) = build_pack(manifest(), &entries(11), options);
        assert!(a.version.starts_with("2026-01-01+") && a.version.len() == "2026-01-01+".len() + 8);
        assert_eq!(a.version, again.version);
        assert_ne!(a.version, b.version);
        assert_eq!(b.entry_count, 11);
        // W75 (PLAT-22): the same entries with another tokeniser beside them.
        let (_, c) = build_pack_with(manifest(), &entries(10), &GrammarData::default(), &[1], options);
        assert_ne!(a.version, c.version);
    }

    #[test]
    fn a_damaged_pack_fails_cleanly() {
        let (bytes, _) = build_pack(manifest(), &entries(200), PackOptions::default());
        for cut in [10, 71, 100, bytes.len() / 2, bytes.len() - 1] {
            assert!(
                DictionaryPack::from_bytes(bytes[..cut].to_vec()).is_err(),
                "cut at {cut}"
            );
        }
        // Corrupt entry data must not panic: a lookup simply finds nothing.
        let mut corrupt = bytes.clone();
        let len = corrupt.len();
        corrupt[len - 300..].iter_mut().for_each(|b| *b ^= 0x5a);
        let pack = DictionaryPack::from_bytes(corrupt).unwrap();
        for id in 1..=200 {
            let _ = pack.entry(id);
        }
    }
}
