//! Builds mitaii's language packs from openly licensed dictionaries.

pub mod audio;
pub mod chinese;
pub mod frequency;
pub mod german;
pub mod german_depth; // W60 (DICT-22, DICT-23, DICT-28, KNOW-21)
pub mod german_words; // W60 (KNOW-15)
pub mod glosses;
pub mod japanese;
pub mod kanjidic;
pub mod licenses;
pub mod names;
pub mod pitch;
pub mod lookalikes; // W61 (DICT-23)
pub mod polyphones;
pub mod register; // W61 (LANG-14, LANG-39) // W61 (LANG-59)
pub mod strokes; // W57 (LANG-35, LANG-55)
pub mod release;
pub mod sources;
pub mod cantonese; // W75 (LANG-57)
pub mod fixes; // W75 (DICT-25)
pub mod forms; // W62 (LANG-68)
pub mod usage; // W62 (LANG-68)
pub mod word_facts; // W62 (LANG-68)
pub mod wiktionary; // W56 (LANG-03): any language from the English Wiktionary
pub mod write;

use mitaii_core::dict::{Entry, GlossFile, PackManifest, Sense, Source};
use sources::{Paths, Result};
use write::{PackOptions, build_pack};

/// The pack's file name inside its language folder, and the copy of its
/// manifest written next to it.
pub const PACK_FILE: &str = "dictionary.pack";
pub const MANIFEST_FILE: &str = "dictionary.json";

pub const LANGUAGES: [&str; 3] = ["de", "ja", "zh"];

/// The file that holds a pack's meanings in `gloss_lang`.
pub fn gloss_file_name(gloss_lang: &str) -> String {
    format!("glosses-{gloss_lang}.pack")
}

/// Meanings in another language for a pack's entries, lined up with them:
/// `senses[i]` belongs to entry `i` and is empty where the source has nothing.
pub struct Glosses {
    pub lang: String,
    pub sources: Vec<Source>,
    pub senses: Vec<Vec<Sense>>,
}

impl Glosses {
    pub fn new(lang: &str, sources: Vec<Source>, entry_count: usize) -> Self {
        Self {
            lang: lang.into(),
            sources,
            senses: vec![Vec::new(); entry_count],
        }
    }

    pub fn count(&self) -> usize {
        self.senses.iter().filter(|s| !s.is_empty()).count()
    }
}

/// A language's entries and everything that goes with them.
pub struct Built {
    pub manifest: PackManifest,
    pub entries: Vec<Entry>,
    pub glosses: Vec<Glosses>,
    /// W62: forms, facts and usage for the pack's grammar part; empty for
    /// languages with an analyser of their own.
    pub grammar: mitaii_core::grammar::GrammarData,
    /// W60: other files of the pack, by name.
    pub extra: Vec<(String, Vec<u8>)>,
}

/// Reads a language's sources into entries (downloading what is missing).
pub fn load(lang: &str, paths: &Paths) -> Result<Built> {
    match lang {
        "de" => german::build(paths),
        "ja" => japanese::build(paths),
        "zh" => chinese::build(paths),
        cantonese::CODE => cantonese::build(paths), // W75
        // W56 (LANG-03)
        other if wiktionary::find(other).is_some() => wiktionary::build(other, paths),
        _ => Err(format!("unknown language pack: {lang}").into()),
    }
}

/// What one build wrote, for the log.
pub struct Report {
    pub manifest: PackManifest,
    pub size: usize,
    /// Gloss language, entries with meanings in it, file size.
    pub glosses: Vec<(String, u32, usize)>,
    pub freq_coverage: f64,
}

/// A digest of the files that belong to a pack besides `dictionary.pack`: the tokeniser, the meanings in
/// other languages, the strokes and what a language adds. Empty when there are none (W75, PLAT-22).
fn beside<'a>(dir: &std::path::Path, manifest: &PackManifest, extra: impl Iterator<Item = &'a str>) -> Result<Vec<u8>> {
    let mut files: Vec<String> = manifest.glosses.iter().map(|g| g.file.clone()).collect();
    if let Some(t) = &manifest.tokenizer {
        files.extend(t.files.iter().map(|f| format!("{}/{f}", t.dir)));
    }
    files.push(strokes::FILE.to_owned());
    files.extend(extra.map(str::to_owned));
    files.sort();
    let mut hash = sha1_smol::Sha1::new();
    let mut any = false;
    for file in files {
        let path = dir.join(&file);
        if path.exists() {
            any = true;
            hash.update(file.as_bytes());
            hash.update(&std::fs::read(path)?);
        }
    }
    Ok(if any { hash.digest().bytes().to_vec() } else { Vec::new() })
}

/// Builds one language's pack into `<out>/<lang>/`, with a file of meanings
/// for each other gloss language the sources cover.
pub fn build(lang: &str, paths: &Paths, options: PackOptions) -> Result<Report> {
    let Built {
        mut manifest,
        mut entries,
        glosses,
        grammar,
        extra,
    } = load(lang, paths)?;
    // W75 (DICT-25): our own corrections, before anything is numbered or written.
    for line in fixes::apply(lang, &mut entries)? {
        println!("  data/fixes/{lang}.tsv: nothing left to correct for {line:?}; take the line out");
    }
    let dir = paths.out.join(lang);
    std::fs::create_dir_all(&dir)?;
    // Gloss files from an earlier build that this one no longer makes.
    for old in std::fs::read_dir(&dir)?.flatten() {
        let name = old.file_name().to_string_lossy().into_owned();
        if name.starts_with("glosses-") && name.ends_with(".pack") {
            std::fs::remove_file(old.path())?;
        }
    }

    let mut written = Vec::new();
    manifest.glosses.clear();
    for g in glosses {
        let count = g.count();
        if count == 0 {
            continue;
        }
        let file = gloss_file_name(&g.lang);
        let gloss_manifest = PackManifest {
            lang: lang.to_owned(),
            version: manifest.version.clone(),
            gloss_lang: g.lang.clone(),
            entries: file.clone(),
            sources: g.sources.clone(),
            ..Default::default()
        };
        let gloss_entries: Vec<Entry> = g
            .senses
            .into_iter()
            .enumerate()
            .map(|(i, senses)| Entry {
                id: i as u32 + 1,
                senses,
                ..Default::default()
            })
            .collect();
        let (bytes, _) = build_pack(gloss_manifest, &gloss_entries, options);
        std::fs::write(dir.join(&file), &bytes)?;
        written.push((g.lang.clone(), count as u32, bytes.len()));
        manifest.glosses.push(GlossFile {
            lang: g.lang,
            file,
            entry_count: count as u32,
            sources: g.sources,
        });
    }

    // W57 (LANG-35, LANG-55): stroke order beside the Japanese and Chinese packs, with its credit.
    if let Some(source) = strokes::write(lang, paths, &dir, &entries)? {
        manifest.sources.push(source);
    }

    for (name, bytes) in &extra {
        std::fs::write(dir.join(name), bytes)?;
    }

    manifest.entries = PACK_FILE.to_owned();
    let freq_coverage = frequency::coverage(&entries);
    let beside = beside(&dir, &manifest, extra.iter().map(|(name, _)| name.as_str()))?;
    let (bytes, manifest) = write::build_pack_with(manifest, &entries, &grammar, &beside, options);
    std::fs::write(dir.join(PACK_FILE), &bytes)?;
    std::fs::write(
        dir.join(MANIFEST_FILE),
        serde_json::to_string_pretty(&manifest)? + "\n",
    )?;
    Ok(Report {
        manifest,
        size: bytes.len(),
        glosses: written,
        freq_coverage,
    })
}
