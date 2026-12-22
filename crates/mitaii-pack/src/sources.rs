//! Fetching and unpacking the raw dictionaries.

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

/// The Lindera release whose dictionaries the packs ship. It must match the
/// `lindera` crate the engine is built with.
pub const LINDERA: &str = "7.4.2";

/// The licence notice shipped next to each tokeniser dictionary.
pub const TOKENIZER_NOTICE: &str = "NOTICE.txt";

pub struct Paths {
    /// Downloaded sources are kept here between builds.
    pub raw: PathBuf,
    /// Packs are written here, one folder per language.
    pub out: PathBuf,
}

fn run(command: &mut Command) -> Result<()> {
    let status = command
        .status()
        .map_err(|e| format!("could not run {:?}: {e}", command.get_program()))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{:?} failed: {status}", command.get_program()).into())
    }
}

/// Returns the path of a raw file, downloading it first if it is not cached.
pub fn fetch(paths: &Paths, name: &str, url: &str) -> Result<PathBuf> {
    let path = paths.raw.join(name);
    if !path.exists() {
        println!("  downloading {url}");
        fs::create_dir_all(&paths.raw)?;
        let partial = paths.raw.join(format!("{name}.part"));
        run(Command::new("curl")
            .args([
                "--fail",
                "--location",
                "--silent",
                "--show-error",
                "--output",
            ])
            .arg(&partial)
            .arg(url))?;
        fs::rename(partial, &path)?;
    }
    Ok(path)
}

pub fn fetch_text(url: &str) -> Result<String> {
    let output = Command::new("curl")
        .args(["--fail", "--location", "--silent", "--show-error", url])
        .output()?;
    if !output.status.success() {
        return Err(format!("{url}: {}", String::from_utf8_lossy(&output.stderr).trim()).into());
    }
    Ok(String::from_utf8(output.stdout)?)
}

pub fn gunzip(path: &Path) -> io::Result<impl Read> {
    Ok(flate2::read::MultiGzDecoder::new(io::BufReader::new(
        fs::File::open(path)?,
    )))
}

/// The single file inside a zip archive.
pub fn unzip_to(zip: &Path, target: &Path) -> Result<()> {
    let output = Command::new("unzip").arg("-p").arg(zip).output()?;
    if !output.status.success() {
        return Err(format!(
            "unzip {}: {}",
            zip.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        )
        .into());
    }
    Ok(fs::write(target, output.stdout)?)
}

/// Unpacks a Lindera dictionary into the pack and describes it for the
/// manifest. Files already in place are left alone.
pub fn tokenizer(
    paths: &Paths,
    lang: &str,
    dictionary: &str,
) -> Result<mitaii_core::dict::TokenizerSpec> {
    let files = mitaii_core::tokenizer::TOKENIZER_FILES;
    let dir = paths.out.join(lang).join("tokenizer");
    // The dictionaries' licences ask for their notice to travel with them.
    let wanted: Vec<&str> = files.iter().copied().chain([TOKENIZER_NOTICE]).collect();
    if !wanted.iter().all(|f| dir.join(f).exists()) {
        let zip = fetch(
            paths,
            &format!("lindera-{dictionary}.zip"),
            &format!(
                "https://github.com/lindera/lindera/releases/download/v{LINDERA}/lindera-{dictionary}-{LINDERA}.zip"
            ),
        )?;
        fs::create_dir_all(&dir)?;
        run(Command::new("unzip")
            .args(["-o", "-j", "-q"])
            .arg(&zip)
            .args(wanted.iter().map(|f| format!("lindera-{dictionary}/{f}")))
            .arg("-d")
            .arg(&dir))?;
    }
    compact_words(&dir, lang)?;
    Ok(mitaii_core::dict::TokenizerSpec {
        engine: "lindera".into(),
        dir: "tokenizer".into(),
        files: files.iter().map(|f| f.to_string()).collect(),
    })
}

/// W75 (PLAT-22): leaves out of the tokeniser what mitaii never reads. Lindera
/// keeps a record of text fields per word (`dict.words`, found through
/// `dict.wordsidx`): of Japanese ones the analyser reads the parts of speech,
/// conjugation, base form and reading, of Chinese ones nothing. Equal records
/// are stored once. The files keep Lindera's format, so mitaii 0.2.1 reads
/// them too, and doing it twice changes nothing.
fn compact_words(dir: &Path, lang: &str) -> Result<()> {
    let (words, index) = (dir.join("dict.words"), dir.join("dict.wordsidx"));
    let (new_words, new_index) = compact(&fs::read(&words)?, &fs::read(&index)?, |record| match lang {
        // Fields 2 and 3 are finer parts of speech, 8 is the pronunciation.
        "ja" => record.split('\0').take(8).enumerate().map(|(i, f)| if i == 2 || i == 3 { "*" } else { f }).collect::<Vec<_>>().join("\0"),
        _ => "*".to_owned(),
    })
    .ok_or_else(|| format!("{}: not the records Lindera {LINDERA} writes", words.display()))?;
    fs::write(words, new_words)?;
    Ok(fs::write(index, new_index)?)
}

/// Rewrites the records (a little-endian length, then that many bytes) and
/// the offsets pointing at them.
fn compact(words: &[u8], index: &[u8], keep: impl Fn(&str) -> String) -> Option<(Vec<u8>, Vec<u8>)> {
    let number = |bytes: &[u8]| Some(u32::from_le_bytes(bytes.try_into().ok()?) as usize);
    let mut out = Vec::new();
    let mut offsets = Vec::with_capacity(index.len());
    let mut at: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    for slot in index.chunks(4) {
        let from = number(slot)?;
        let length = number(words.get(from..from + 4)?)?;
        let record = keep(std::str::from_utf8(words.get(from + 4..from + 4 + length)?).ok()?);
        let offset = *at.entry(record).or_insert_with_key(|record| {
            let offset = out.len() as u32;
            out.extend_from_slice(&(record.len() as u32).to_le_bytes());
            out.extend_from_slice(record.as_bytes());
            offset
        });
        offsets.extend_from_slice(&offset.to_le_bytes());
    }
    Some((out, offsets))
}

/// Today's date (UTC) as YYYY-MM-DD.
pub fn today() -> String {
    date_of(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs() / 86_400),
    )
}

/// The date `days` after 1970-01-01, as YYYY-MM-DD.
pub fn date_of(days: u64) -> String {
    let days = days as i64;
    // Civil date from a day count (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenizer_records_are_trimmed_and_stored_once() {
        let mut words = Vec::new();
        let mut index = Vec::new();
        for record in ["a\0x", "b\0y", "a\0z"] {
            index.extend_from_slice(&(words.len() as u32).to_le_bytes());
            words.extend_from_slice(&(record.len() as u32).to_le_bytes());
            words.extend_from_slice(record.as_bytes());
        }
        let first = |r: &str| r.split('\0').next().unwrap().to_owned();
        let (w, i) = compact(&words, &index, first).unwrap();
        assert_eq!(w, [1, 0, 0, 0, b'a', 1, 0, 0, 0, b'b']);
        assert_eq!(i, [0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(compact(&w, &i, first).unwrap(), (w.clone(), i.clone()));
        assert!(compact(&words[..5], &index, first).is_none());
    }
}
