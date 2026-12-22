//! Prepares built packs for publishing as release files, which the extension
//! downloads on demand (see `packages/extension/lib/packs/`).
//!
//! A release is a flat set of files, as GitHub Releases needs: every pack file
//! is renamed `<lang>--<path with / as -->` and gzip-compressed (`.gz`) when
//! that makes it smaller. An index, `packs.json`, lists each language's
//! version and files with their size and SHA-256 checksum (of the file as the
//! pack holds it, before compression) and, for compressed files, the size of
//! the download. The extension fetches the index, then the files,
//! decompresses them while they arrive and checks every file against its
//! checksum before keeping it.
//!
//! Next to them go `LICENSES.md` (every dataset's licence, credit and notice;
//! published with each release) and `RELEASE_NOTES.md` (the release's
//! description). `scripts/publish-packs.ts` publishes the lot.
//!
//! Gzip, not Brotli or zstd: the extension decompresses with the browser's
//! `DecompressionStream`, which reads gzip in Chromium (80+) and Firefox
//! (113+); Brotli is missing from Chromium and zstd from both (MDN browser
//! compatibility data, December 2026).

use crate::sources::{Result, TOKENIZER_NOTICE, today};
use crate::{MANIFEST_FILE, PACK_FILE};
use mitaii_core::dict::{PackManifest, Source};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

pub const INDEX_FILE: &str = "packs.json";
/// Every dataset's licence, credit and notice; published with each release.
pub const LICENSES_FILE: &str = "LICENSES.md";
/// The release's description (not published as a file).
pub const NOTES_FILE: &str = "RELEASE_NOTES.md";
/// Bumped when the index's layout changes in a way older extensions cannot
/// read. Format 2 added compressed files (`encoding`, `downloadSize`):
/// extensions that read format 1 would fetch a compressed file and reject it
/// as damaged, so they are told to update instead.
pub const INDEX_FORMAT: u32 = 2;
/// The only compression the extension reads.
pub const GZIP: &str = "gzip";
/// Example sentences beside a pack (W64, SRS-32), written by `scripts/examples.ts`.
pub const EXAMPLES_FILE: &str = "examples.json";
/// A file is published compressed only when that saves at least this share
/// of its size; otherwise as it is.
const MIN_SAVING: f64 = 0.05;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseIndex {
    pub format: u32,
    pub created: String,
    /// Where the files are, ending in `/`. Files are fetched from
    /// `base + asset`; an empty base means "next to this index".
    pub base: String,
    pub languages: Vec<ReleasePack>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleasePack {
    pub lang: String,
    pub version: String,
    /// Bytes to download for the dictionary and tokeniser, without gloss
    /// files (compressed sizes where a file is compressed).
    pub size: u64,
    /// Bytes the dictionary and tokeniser take once installed (format 2).
    #[serde(default)]
    pub unpacked_size: u64,
    pub files: Vec<ReleaseFile>,
    /// Files beside the pack that are fetched only when a feature asks for them
    /// (W64, SRS-32: example sentences). Versions before them ignore the field.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extras: Vec<ReleaseFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseFile {
    /// Path inside the pack folder, as the manifest names it.
    pub path: String,
    /// File name in the release.
    pub asset: String,
    /// Size of the file as the pack holds it (after decompressing).
    pub size: u64,
    /// SHA-256 of the file as the pack holds it (after decompressing).
    pub sha256: String,
    /// For gloss files: the language their meanings are written in. Only the
    /// learner's own gloss language is downloaded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gloss_lang: Option<String>,
    /// How the asset is compressed (`gzip`); absent when it is stored as is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<String>,
    /// Size of the asset to download, when it is compressed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_size: Option<u64>,
    /// SHA-256 of the asset as downloaded, when it is compressed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_sha256: Option<String>,
}

impl ReleaseFile {
    /// Bytes to download for this file.
    pub fn transfer_size(&self) -> u64 {
        self.download_size.unwrap_or(self.size)
    }
}

pub fn asset_name(lang: &str, path: &str) -> String {
    format!("{lang}--{}", path.replace('/', "--"))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Gzip at the highest level, with no file name or time in the header, so the
/// same input always gives the same bytes.
pub fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::GzBuilder::new()
        .mtime(0)
        .write(Vec::new(), flate2::Compression::best());
    encoder.write_all(bytes).expect("writing to memory");
    encoder.finish().expect("writing to memory")
}

/// Compresses every input on all cores; the results are in the same order.
fn gzip_all(inputs: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let next = AtomicUsize::new(0);
    let results: Vec<Mutex<Vec<u8>>> = inputs.iter().map(|_| Mutex::default()).collect();
    let workers = std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .min(inputs.len().max(1));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(input) = inputs.get(i) else { break };
                    *results[i].lock().unwrap() = gzip(input);
                }
            });
        }
    });
    results
        .into_iter()
        .map(|m| m.into_inner().unwrap())
        .collect()
}

/// The files that make up the pack in `dir`, as its manifest lists them.
fn pack_files(dir: &Path, manifest: &PackManifest) -> Vec<(String, Option<String>)> {
    let mut files = vec![
        (MANIFEST_FILE.to_owned(), None),
        (PACK_FILE.to_owned(), None),
    ];
    if let Some(t) = &manifest.tokenizer {
        files.extend(t.files.iter().map(|f| (format!("{}/{f}", t.dir), None)));
        let notice = format!("{}/{TOKENIZER_NOTICE}", t.dir);
        if dir.join(&notice).exists() {
            files.push((notice, None));
        }
    }
    // W57 (LANG-35, LANG-55): stroke order, a core file of the Japanese and Chinese packs.
    if dir.join(crate::strokes::FILE).exists() {
        files.push((crate::strokes::FILE.to_owned(), None));
    }
    // W60: collocations and look-alike words, a core file of the German pack.
    if dir.join(crate::german_depth::FILE).exists() {
        files.push((crate::german_depth::FILE.to_owned(), None));
    }
    files.extend(
        manifest
            .glosses
            .iter()
            .map(|g| (g.file.clone(), Some(g.lang.clone()))),
    );
    files
}

/// The files beside the pack in `dir` (W64, SRS-32): example sentences, their translations and
/// recordings, written by `scripts/examples.ts`.
fn extra_files(dir: &Path) -> Vec<String> {
    let mut found: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| {
            n == EXAMPLES_FILE
                || n == "examples.audio"
                || (n.starts_with("examples-") && n.ends_with(".json"))
        })
        .collect();
    found.sort();
    found
}

/// A built pack, read for publishing.
struct Built {
    manifest: PackManifest,
    /// `tokenizer/NOTICE.txt`, when the pack has one.
    notice: Option<String>,
}

/// Removes what an earlier run left in `dist`: release files of any language,
/// the index, licences and notes. Other files are left alone.
fn clear_dist(dist: &Path) -> Result<()> {
    for entry in std::fs::read_dir(dist)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours =
            name.contains("--") || [INDEX_FILE, LICENSES_FILE, NOTES_FILE].contains(&name.as_str());
        if ours && entry.file_type()?.is_file() {
            std::fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

/// Copies the packs in `packs` (one folder per language) into `dist` under
/// their release names, compressed where that helps, and writes the index,
/// `LICENSES.md` and `RELEASE_NOTES.md`. Returns the index.
pub fn prepare(packs: &Path, dist: &Path, langs: &[String], base: &str) -> Result<ReleaseIndex> {
    std::fs::create_dir_all(dist)?;
    clear_dist(dist)?;
    let mut built = Vec::new();
    // (language, path, gloss language, bytes) of every file, in index order; the extras' places in it.
    let mut files: Vec<(usize, String, Option<String>, Vec<u8>)> = Vec::new();
    let mut extras: Vec<usize> = Vec::new();
    for lang in langs {
        let dir: PathBuf = packs.join(lang);
        let manifest: PackManifest = serde_json::from_slice(
            &std::fs::read(dir.join(MANIFEST_FILE))
                .map_err(|e| format!("{lang}: no built pack in {} ({e})", dir.display()))?,
        )?;
        for (path, gloss_lang) in pack_files(&dir, &manifest) {
            let bytes =
                std::fs::read(dir.join(&path)).map_err(|e| format!("{lang}/{path}: {e}"))?;
            files.push((built.len(), path, gloss_lang, bytes));
        }
        // W64 (SRS-32): example sentences, when they were made for this pack.
        for path in extra_files(&dir) {
            let bytes =
                std::fs::read(dir.join(&path)).map_err(|e| format!("{lang}/{path}: {e}"))?;
            extras.push(files.len());
            files.push((built.len(), path, None, bytes));
        }
        let notice = manifest
            .tokenizer
            .as_ref()
            .and_then(|t| std::fs::read_to_string(dir.join(&t.dir).join(TOKENIZER_NOTICE)).ok());
        built.push(Built { manifest, notice });
    }

    let raw: Vec<Vec<u8>> = files.iter_mut().map(|f| std::mem::take(&mut f.3)).collect();
    let packed = gzip_all(&raw);
    let mut languages: Vec<ReleasePack> = built
        .iter()
        .map(|b| ReleasePack {
            lang: b.manifest.lang.clone(),
            version: b.manifest.version.clone(),
            size: 0,
            unpacked_size: 0,
            files: Vec::new(),
            extras: Vec::new(),
        })
        .collect();
    for (i, (((pack, path, gloss_lang, _), raw), packed)) in
        files.into_iter().zip(&raw).zip(packed).enumerate()
    {
        let lang = &langs[pack];
        let worth_it = (packed.len() as f64) <= raw.len() as f64 * (1.0 - MIN_SAVING);
        let mut file = ReleaseFile {
            asset: asset_name(lang, &path),
            path,
            size: raw.len() as u64,
            sha256: sha256_hex(raw),
            gloss_lang,
            encoding: None,
            download_size: None,
            download_sha256: None,
        };
        if worth_it {
            file.asset.push_str(".gz");
            file.encoding = Some(GZIP.into());
            file.download_size = Some(packed.len() as u64);
            file.download_sha256 = Some(sha256_hex(&packed));
            std::fs::write(dist.join(&file.asset), &packed)?;
        } else {
            std::fs::write(dist.join(&file.asset), raw)?;
        }
        if extras.contains(&i) {
            languages[pack].extras.push(file);
        } else {
            languages[pack].files.push(file);
        }
    }
    for (pack, lang) in languages.iter_mut().zip(langs) {
        // The manifest names its own language; the folder's name wins.
        pack.lang = lang.clone();
        let core = pack.files.iter().filter(|f| f.gloss_lang.is_none());
        pack.size = core.clone().map(ReleaseFile::transfer_size).sum();
        pack.unpacked_size = core.map(|f| f.size).sum();
    }

    let index = ReleaseIndex {
        format: INDEX_FORMAT,
        created: today(),
        base: if base.is_empty() || base.ends_with('/') {
            base.to_owned()
        } else {
            format!("{base}/")
        },
        languages,
    };
    std::fs::write(
        dist.join(INDEX_FILE),
        serde_json::to_string_pretty(&index)? + "\n",
    )?;
    std::fs::write(dist.join(LICENSES_FILE), licenses_markdown(&index, &built))?;
    std::fs::write(dist.join(NOTES_FILE), release_notes(&index, &built))?;
    Ok(index)
}

// ------------------------------------------------------------------ licences

fn language_name(code: &str) -> &str {
    match code {
        "ar" => "Arabic",
        "cs" => "Czech",
        "el" => "Greek",
        "fa" => "Persian",
        "he" => "Hebrew",
        "th" => "Thai",
        "vi" => "Vietnamese",
        "de" => "German",
        "en" => "English",
        "es" => "Spanish",
        "fr" => "French",
        "hu" => "Hungarian",
        "it" => "Italian",
        "ja" => "Japanese",
        "ko" => "Korean",
        "nl" => "Dutch",
        "pl" => "Polish",
        "pt" => "Portuguese",
        "ru" => "Russian",
        "sl" => "Slovenian",
        "sv" => "Swedish",
        "tr" => "Turkish",
        "uk" => "Ukrainian",
        "zh" => "Chinese",
        other => other,
    }
}

fn megabytes(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1e6)
}

/// One source as a Markdown list item: name, version, licence (linked),
/// project page, what it is used for and its credit.
fn source_item(out: &mut String, s: &Source, indent: &str) {
    let version = s
        .version
        .as_deref()
        .map(|v| format!(" ({v})"))
        .unwrap_or_default();
    let license = match &s.license_url {
        Some(url) => format!("[{}]({url})", s.license),
        None => s.license.clone(),
    };
    let _ = writeln!(
        out,
        "{indent}- **{}**{version}: {license}. <{}>",
        s.name, s.url
    );
    if let Some(used) = &s.used_for {
        let _ = writeln!(out, "{indent}  Used for: {used}.");
    }
    if let Some(credit) = &s.attribution {
        let _ = writeln!(out, "{indent}  Credit: {credit}");
    }
}

/// The distinct licences of some sources, in order.
fn licences_of<'a>(sources: impl IntoIterator<Item = &'a Source>) -> String {
    let mut seen: Vec<&str> = Vec::new();
    for s in sources {
        if !seen.contains(&s.license.as_str()) {
            seen.push(&s.license);
        }
    }
    seen.join("; ")
}

/// Every gloss source of a pack once, with the gloss languages it supplies.
fn gloss_sources(manifest: &PackManifest) -> Vec<(&Source, Vec<&str>)> {
    let mut by_name: BTreeMap<&str, (&Source, Vec<&str>)> = BTreeMap::new();
    for g in &manifest.glosses {
        for s in &g.sources {
            by_name
                .entry(&s.name)
                .or_insert((s, Vec::new()))
                .1
                .push(&g.lang);
        }
    }
    by_name.into_values().collect()
}

fn sources_section(out: &mut String, manifest: &PackManifest) {
    for s in &manifest.sources {
        source_item(out, s, "");
    }
    let glosses = gloss_sources(manifest);
    if !glosses.is_empty() {
        out.push_str("\nMeanings in other languages (one gloss file per language):\n\n");
        for (s, langs) in glosses {
            let names: Vec<&str> = langs.iter().map(|l| language_name(l)).collect();
            let mut item = String::new();
            source_item(&mut item, s, "");
            let _ = write!(
                out,
                "{}",
                item.replacen("- **", &format!("- {}: **", names.join(", ")), 1)
            );
        }
    }
}

const SHARE_ALIKE: &str = "The dictionary files are adaptations of the data credited below \
(reformatted, selected and merged, with frequency ranks added). Data under a Creative Commons \
Attribution-ShareAlike (CC BY-SA) licence stays under it: `dictionary.pack` and \
`dictionary.json` are shared under CC BY-SA 4.0, and each gloss file under the licence of \
its own sources (CC BY-SA 3.0 for HanDeDict and CFDICT). The tokeniser files (`tokenizer/…`) \
are under the licences in the pack's `tokenizer/NOTICE.txt`, reproduced in full in `LICENSES.md`. \
The data is \
separate from mitaii's program code, which is AGPL-3.0-or-later.";

/// The licence of a pack file, for the table in LICENSES.md.
fn file_licence(file: &ReleaseFile, manifest: &PackManifest) -> String {
    if let Some(lang) = &file.gloss_lang {
        let sources = manifest
            .glosses
            .iter()
            .filter(|g| &g.lang == lang)
            .flat_map(|g| &g.sources);
        return licences_of(sources);
    }
    if file.path.contains('/') {
        return format!("see {TOKENIZER_NOTICE} below");
    }
    if manifest
        .sources
        .iter()
        .any(|s| s.license.contains("CC BY-SA 4.0"))
    {
        "CC BY-SA 4.0".into()
    } else {
        licences_of(&manifest.sources)
    }
}

/// `LICENSES.md`: what each file is shared under, every source's credit, and
/// the tokeniser notices in full.
pub fn licenses_markdown(index: &ReleaseIndex, built: &[impl AsBuilt]) -> String {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "# Licences and credits: mitaii language packs ({})\n",
        index.created
    );
    let _ = writeln!(out, "{SHARE_ALIKE}\n");
    out.push_str(
        "Every dataset below allows redistribution. The licence audit, with what was left out and \
why, is in mitaii's `docs/data-licences.md`.\n",
    );
    for (pack, b) in index.languages.iter().zip(built) {
        let manifest = b.manifest();
        let _ = writeln!(
            out,
            "\n## {} pack ({}), version {}\n",
            language_name(&pack.lang),
            pack.lang,
            pack.version
        );
        out.push_str("| File | Path in the pack | Licence |\n| --- | --- | --- |\n");
        for f in &pack.files {
            let _ = writeln!(
                out,
                "| `{}` | `{}` | {} |",
                f.asset,
                f.path,
                file_licence(f, manifest)
            );
        }
        for f in &pack.extras {
            let licence = if f.path.ends_with(".audio") {
                "CC BY 4.0, CC BY-SA 4.0 or CC0 1.0, per recording"
            } else {
                "CC BY 2.0 FR; some sentences CC0 1.0"
            };
            let _ = writeln!(out, "| `{}` | `{}` | {licence} |", f.asset, f.path);
        }
        out.push_str("\n### Sources\n\n");
        sources_section(&mut out, manifest);
        if !pack.extras.is_empty() {
            out.push_str(EXAMPLES_CREDIT);
        }
        if let Some(notice) = b.notice() {
            let fence = if notice.contains("~~~") {
                "````"
            } else {
                "~~~"
            };
            let _ = writeln!(
                out,
                "\n### tokenizer/{TOKENIZER_NOTICE}\n\n{fence}text\n{}\n{fence}",
                notice.trim_end()
            );
        }
    }
    out
}

/// W64 (SRS-32): the example sentences beside a pack.
const EXAMPLES_CREDIT: &str = "- **Tatoeba**: [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). <https://tatoeba.org>
  Used for: example sentences on starter cards, their translations and recordings (`examples*` files).
  Credit: every sentence and translation names its author and its number on Tatoeba in the file, and every \
recording its speaker and licence; the card shows them. Changes: a selection was made, spaces tidied, and \
recordings brought to one loudness and converted to Opus.
";

/// `RELEASE_NOTES.md`: the packs with their sizes, and every dataset's
/// licence and credit.
pub fn release_notes(index: &ReleaseIndex, built: &[impl AsBuilt]) -> String {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "Language packs for mitaii, built {}. The extension downloads a pack \
the first time a language is used, and checks for a newer one once a day.\n",
        index.created
    );
    out.push_str("| Pack | Version | Download | Installed | Meanings in other languages |\n| --- | --- | --- | --- | --- |\n");
    for pack in &index.languages {
        let glosses: Vec<&ReleaseFile> = pack
            .files
            .iter()
            .filter(|f| f.gloss_lang.is_some())
            .collect();
        let gloss_text = match (
            glosses.iter().map(|f| f.transfer_size()).min(),
            glosses.iter().map(|f| f.transfer_size()).max(),
        ) {
            (Some(lo), Some(hi)) => {
                let langs: Vec<&str> = glosses
                    .iter()
                    .filter_map(|f| f.gloss_lang.as_deref())
                    .collect();
                format!(
                    "{} ({}–{} each)",
                    langs.join(", "),
                    megabytes(lo),
                    megabytes(hi)
                )
            }
            _ => "none".into(),
        };
        let _ = writeln!(
            out,
            "| {} ({}) | `{}` | {} | {} | {} |",
            language_name(&pack.lang),
            pack.lang,
            pack.version,
            megabytes(pack.size),
            megabytes(pack.unpacked_size),
            gloss_text
        );
    }
    out.push_str(
        "\nFiles ending in `.gz` are gzip-compressed. `packs.json` lists every file with its size and \
SHA-256 checksum before compression (and the size and checksum of the download).\n\n## Licences and credits\n\n",
    );
    let _ = writeln!(
        out,
        "{SHARE_ALIKE} Every credit and notice is also in `{LICENSES_FILE}`, a file of this release."
    );
    for (pack, b) in index.languages.iter().zip(built) {
        let _ = writeln!(out, "\n### {} ({})\n", language_name(&pack.lang), pack.lang);
        sources_section(&mut out, b.manifest());
    }
    out
}

/// What the licence and notes writers need from a built pack (lets tests
/// pass plain manifests).
pub trait AsBuilt {
    fn manifest(&self) -> &PackManifest;
    fn notice(&self) -> Option<&str>;
}

impl AsBuilt for Built {
    fn manifest(&self) -> &PackManifest {
        &self.manifest
    }
    fn notice(&self) -> Option<&str> {
        self.notice.as_deref()
    }
}

impl AsBuilt for (PackManifest, Option<String>) {
    fn manifest(&self) -> &PackManifest {
        &self.0
    }
    fn notice(&self) -> Option<&str> {
        self.1.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::dict::{GlossFile, TokenizerSpec};
    use std::io::Read;

    fn gunzip(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(bytes)
            .read_to_end(&mut out)
            .unwrap();
        out
    }

    fn cc(name: &str, license: &str) -> Source {
        Source {
            name: name.into(),
            license: license.into(),
            url: format!("https://example.org/{name}"),
            license_url: Some("https://creativecommons.org/".into()),
            attribution: Some(format!("{name} contributors")),
            ..Default::default()
        }
    }

    #[test]
    fn checksums_are_sha256() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn gzip_is_reproducible_and_round_trips() {
        let data = b"the same words again and again ".repeat(100);
        assert_eq!(gzip(&data), gzip(&data));
        assert_eq!(gunzip(&gzip(&data)), data);
        let all = gzip_all(&[data.clone(), b"x".to_vec(), Vec::new()]);
        assert_eq!(all.len(), 3);
        assert_eq!(gunzip(&all[0]), data);
        assert_eq!(gunzip(&all[1]), b"x");
        assert_eq!(gunzip(&all[2]), b"");
    }

    #[test]
    fn a_release_lists_every_file_with_its_checksum() {
        let root = std::env::temp_dir().join(format!("mitaii-release-{}", std::process::id()));
        let packs = root.join("packs");
        let dir = packs.join("zh");
        std::fs::create_dir_all(dir.join("tokenizer")).unwrap();
        let manifest = PackManifest {
            lang: "zh".into(),
            version: "1+abc".into(),
            entries: PACK_FILE.into(),
            tokenizer: Some(TokenizerSpec {
                engine: "lindera".into(),
                dir: "tokenizer".into(),
                files: vec!["dict.trie".into()],
            }),
            sources: vec![cc("CC-CEDICT", "CC BY-SA 4.0"), cc("jieba", "MIT")],
            glosses: vec![GlossFile {
                lang: "de".into(),
                file: "glosses-de.pack".into(),
                entry_count: 1,
                sources: vec![cc("HanDeDict", "CC BY-SA 3.0")],
            }],
            ..Default::default()
        };
        let pack_bytes = b"pack entries ".repeat(1000);
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(PACK_FILE), &pack_bytes).unwrap();
        std::fs::write(dir.join("tokenizer/dict.trie"), b"trie").unwrap();
        std::fs::write(dir.join("tokenizer/NOTICE.txt"), b"NO WARRANTY notice").unwrap();
        std::fs::write(dir.join("glosses-de.pack"), b"glosses").unwrap();
        // W64 (SRS-32): example sentences beside the pack.
        std::fs::write(dir.join(EXAMPLES_FILE), b"{} ".repeat(500)).unwrap();
        std::fs::write(dir.join("examples-de.json"), b"{}").unwrap();

        let dist = root.join("dist");
        std::fs::create_dir_all(&dist).unwrap();
        std::fs::write(dist.join("zh--old-file.pack"), b"stale").unwrap();
        std::fs::write(dist.join("keep.txt"), b"not ours").unwrap();

        let index = prepare(&packs, &dist, &["zh".into()], "https://example.org/r").unwrap();
        assert_eq!(index.format, INDEX_FORMAT);
        assert_eq!(index.base, "https://example.org/r/");
        let pack = &index.languages[0];
        assert_eq!(pack.version, "1+abc");
        let assets: Vec<&str> = pack.files.iter().map(|f| f.asset.as_str()).collect();
        // The manifest and the repetitive pack shrink; four- to seven-byte files do not.
        assert_eq!(
            assets,
            [
                "zh--dictionary.json.gz",
                "zh--dictionary.pack.gz",
                "zh--tokenizer--dict.trie",
                "zh--tokenizer--NOTICE.txt",
                "zh--glosses-de.pack"
            ]
        );
        let trie = &pack.files[2];
        assert_eq!(
            (trie.path.as_str(), trie.size, trie.encoding.as_deref()),
            ("tokenizer/dict.trie", 4, None)
        );
        assert_eq!(trie.sha256, sha256_hex(b"trie"));
        assert_eq!(
            std::fs::read(dist.join("zh--tokenizer--dict.trie")).unwrap(),
            b"trie"
        );

        // A compressed file: size and checksum are the pack's own bytes, the download is smaller.
        let packed = &pack.files[1];
        assert_eq!(packed.encoding.as_deref(), Some(GZIP));
        assert_eq!(packed.size, pack_bytes.len() as u64);
        assert_eq!(packed.sha256, sha256_hex(&pack_bytes));
        let on_disk = std::fs::read(dist.join(&packed.asset)).unwrap();
        assert_eq!(packed.download_size, Some(on_disk.len() as u64));
        assert_eq!(
            packed.download_sha256.as_deref(),
            Some(sha256_hex(&on_disk).as_str())
        );
        assert!(on_disk.len() < pack_bytes.len() / 10);
        assert_eq!(gunzip(&on_disk), pack_bytes);

        assert_eq!(pack.files[4].gloss_lang.as_deref(), Some("de"));
        assert_eq!(
            pack.size,
            pack.files[..4]
                .iter()
                .map(|f| f.transfer_size())
                .sum::<u64>()
        );
        assert_eq!(
            pack.unpacked_size,
            pack.files[..4].iter().map(|f| f.size).sum::<u64>()
        );
        assert!(pack.size < pack.unpacked_size);

        // The examples are listed apart, so older versions neither download nor count them.
        let extras: Vec<&str> = pack.extras.iter().map(|f| f.asset.as_str()).collect();
        assert_eq!(extras, ["zh--examples-de.json", "zh--examples.json.gz"]);
        assert!(dist.join("zh--examples.json.gz").exists());

        let written: ReleaseIndex =
            serde_json::from_slice(&std::fs::read(dist.join(INDEX_FILE)).unwrap()).unwrap();
        assert_eq!(written, index);
        // Leftovers of an earlier run are gone; other files stay.
        assert!(!dist.join("zh--old-file.pack").exists());
        assert!(dist.join("keep.txt").exists());

        let licences = std::fs::read_to_string(dist.join(LICENSES_FILE)).unwrap();
        assert!(
            licences.contains("| `zh--dictionary.pack.gz` | `dictionary.pack` | CC BY-SA 4.0 |")
        );
        assert!(licences.contains("| `zh--glosses-de.pack` | `glosses-de.pack` | CC BY-SA 3.0 |"));
        assert!(licences.contains(
            "| `zh--tokenizer--dict.trie` | `tokenizer/dict.trie` | see NOTICE.txt below |"
        ));
        assert!(licences.contains("NO WARRANTY notice"));
        assert!(licences.contains("Credit: HanDeDict contributors"));
        assert!(licences.contains("**jieba**: [MIT]"));
        assert!(licences.contains("| `zh--examples.json.gz` | `examples.json` | CC BY 2.0 FR;"));
        assert!(licences.contains("**Tatoeba**: [CC BY 2.0 FR]"));
        let notes = std::fs::read_to_string(dist.join(NOTES_FILE)).unwrap();
        assert!(notes.contains("| Chinese (zh) | `1+abc` |"));
        assert!(notes.contains("German: **HanDeDict**"));
        assert!(notes.contains("Credit: CC-CEDICT contributors"));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn format_1_indexes_still_read() {
        let json = r#"{"format":1,"created":"2026-12-14","base":"","languages":[{"lang":"de","version":"1","size":4,
            "files":[{"path":"dictionary.pack","asset":"de--dictionary.pack","size":4,"sha256":"x"}]}]}"#;
        let index: ReleaseIndex = serde_json::from_str(json).unwrap();
        let file = &index.languages[0].files[0];
        assert_eq!((file.encoding.as_deref(), file.transfer_size()), (None, 4));
        assert_eq!(index.languages[0].unpacked_size, 0);
    }
}
