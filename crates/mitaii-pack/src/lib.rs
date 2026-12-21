//! Builds mitaii's language packs from openly licensed dictionaries.

pub mod audio;
pub mod chinese;
pub mod frequency;
pub mod german;
pub mod glosses;
pub mod japanese;
pub mod kanjidic;
pub mod licenses;
pub mod names;
pub mod pitch;
pub mod strokes; // W57 (LANG-35, LANG-55)
pub mod release;
pub mod sources;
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
}

/// Reads a language's sources into entries (downloading what is missing).
pub fn load(lang: &str, paths: &Paths) -> Result<Built> {
    match lang {
        "de" => german::build(paths),
        "ja" => japanese::build(paths),
        "zh" => chinese::build(paths),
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

/// Builds one language's pack into `<out>/<lang>/`, with a file of meanings
/// for each other gloss language the sources cover.
pub fn build(lang: &str, paths: &Paths, options: PackOptions) -> Result<Report> {
    let Built {
        mut manifest,
        entries,
        glosses,
    } = load(lang, paths)?;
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
    if let Some(source) = strokes::write(lang, paths, &dir)? {
        manifest.sources.push(source);
    }

    manifest.entries = PACK_FILE.to_owned();
    let freq_coverage = frequency::coverage(&entries);
    let (bytes, manifest) = build_pack(manifest, &entries, options);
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
