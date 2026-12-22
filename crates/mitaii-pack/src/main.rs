//! Builds language packs from openly licensed sources.
//!
//!   mitaii-pack                      # all packs
//!   mitaii-pack de zh                # only these
//!   mitaii-pack release --base <url> # prepare built packs for publishing
//!
//! Raw sources are cached in `data/raw`; packs are written to the extension's
//! public folder so development builds can load them without a network. Both
//! places can be changed with `--raw <dir>` and `--out <dir>`. Downloading and
//! unpacking use the `curl` and `unzip` commands.
//!
//! `release` copies the built packs into `--dist <dir>` (default `dist/packs`)
//! under flat file names with an index, `packs.json`, that lists every file's
//! size and SHA-256 checksum. `--base <url>` is where the files will be
//! published (e.g. a GitHub release's download URL); see
//! `crates/mitaii-pack/README.md`.

use mitaii_pack::sources::Paths;
use mitaii_pack::write::PackOptions;
use mitaii_pack::{LANGUAGES, build, release};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

fn main() -> ExitCode {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut paths = Paths {
        raw: root.join("data/raw"),
        out: root.join("packages/extension/public/packs"),
    };
    let mut dist = root.join("dist/packs");
    let mut base = String::new();
    let mut releasing = false;
    let mut wanted = Vec::new();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--raw" | "--out" | "--dist" | "--base" => {
                let Some(value) = args.next() else {
                    eprintln!("{arg} needs a value");
                    return ExitCode::FAILURE;
                };
                match arg.as_str() {
                    "--raw" => paths.raw = value.into(),
                    "--out" => paths.out = value.into(),
                    "--dist" => dist = value.into(),
                    _ => base = value,
                }
            }
            "release" => releasing = true,
            // W57 (LANG-35, LANG-55): only write the stroke-order files into the built ja and zh packs.
            "strokes" => {
                for lang in ["ja", "zh"] {
                    let dir = paths.out.join(lang);
                    if !dir.exists() {
                        continue;
                    }
                    match mitaii_pack::strokes::write(lang, &paths, &dir, &mitaii_pack::strokes::packed_words(&dir)).and_then(|source| mitaii_pack::strokes::credit(&dir, source)) {
                        Ok(()) => println!("{lang}: {} written", mitaii_pack::strokes::FILE),
                        Err(error) => {
                            eprintln!("strokes {lang}: {error}");
                            return ExitCode::FAILURE;
                        }
                    }
                }
                return ExitCode::SUCCESS;
            }
            // W61 (LANG-59): only train and measure the tables of Chinese readings.
            "polyphones" => {
                return match mitaii_pack::chinese::readings_only(&paths) {
                    Ok(entries) => {
                        println!("{} tables, {:.0} KB", entries.len(), mitaii_pack::polyphones::size(&entries) as f64 / 1e3);
                        ExitCode::SUCCESS
                    }
                    Err(error) => {
                        eprintln!("polyphones: {error}");
                        ExitCode::FAILURE
                    }
                };
            }
            // W57 (LANG-34): only read the pitch accents from Wiktionary into the raw folder.
            "fetch-pitch" => {
                let target = paths.raw.join(mitaii_pack::pitch::FILE);
                return match mitaii_pack::pitch::crawl(&target) {
                    Ok(pages) => {
                        println!("{pages} pages with an accent, written to {}", target.display());
                        ExitCode::SUCCESS
                    }
                    Err(error) => {
                        eprintln!("fetch-pitch: {error}");
                        ExitCode::FAILURE
                    }
                };
            }
            "-h" | "--help" => {
                println!(
                    "usage: mitaii-pack [--raw <dir>] [--out <dir>] [{}]...\n       mitaii-pack release [--out <dir>] [--dist <dir>] [--base <url>] [lang]...\nfrom the English Wiktionary, when named: {}\nfrom CC-Canto and CC-CEDICT, when named: yue",
                    LANGUAGES.join("|"),
                    mitaii_pack::wiktionary::WIKI_LANGUAGES.iter().map(|l| l.code).collect::<Vec<_>>().join(" ")
                );
                return ExitCode::SUCCESS;
            }
            lang if LANGUAGES.contains(&lang) => wanted.push(arg),
            // W56 (LANG-03): packs from the English Wiktionary, built only when named.
            lang if mitaii_pack::wiktionary::find(lang).is_some() || lang == mitaii_pack::cantonese::CODE => wanted.push(arg),
            _ => {
                eprintln!(
                    "unknown language pack: {arg} (available: {})",
                    LANGUAGES.join(", ")
                );
                return ExitCode::FAILURE;
            }
        }
    }
    if wanted.is_empty() {
        wanted = LANGUAGES.iter().map(|l| l.to_string()).collect();
    }
    if releasing {
        return match release::prepare(&paths.out, &dist, &wanted, &base) {
            Ok(index) => {
                for pack in &index.languages {
                    println!(
                        "  {}: version {}, {} files, {:.1} MB without gloss files",
                        pack.lang,
                        pack.version,
                        pack.files.len(),
                        pack.size as f64 / 1e6
                    );
                }
                println!("release files written to {}", dist.display());
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("release: {error}");
                ExitCode::FAILURE
            }
        };
    }
    for lang in wanted {
        println!("building {lang}…");
        let started = Instant::now();
        match build(&lang, &paths, PackOptions::default()) {
            Ok(report) => {
                println!(
                    "  {lang}: {} entries, {:.1} MB, version {}, {:.0}% with a frequency rank, done in {:.1} s",
                    report.manifest.entry_count,
                    report.size as f64 / 1e6,
                    report.manifest.version,
                    report.freq_coverage * 100.0,
                    started.elapsed().as_secs_f64()
                );
                for (gloss_lang, count, size) in &report.glosses {
                    println!(
                        "    meanings in {gloss_lang}: {count} entries, {:.1} MB",
                        *size as f64 / 1e6
                    );
                }
            }
            Err(error) => {
                eprintln!("  {lang}: {error}");
                return ExitCode::FAILURE;
            }
        }
    }
    ExitCode::SUCCESS
}
