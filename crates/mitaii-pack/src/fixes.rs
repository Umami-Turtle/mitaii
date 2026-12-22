//! W75 (DICT-25): our own corrections to the dictionaries, from learners'
//! reports, applied when a pack is built until the source has them. The files
//! are `data/fixes/<lang>.tsv`; the format is in `data/fixes/README.md`.
//!
//! A pack reaches learners as data (DICT-24), so a corrected entry needs no
//! new version of the app.

use crate::sources::Result;
use mitaii_core::dict::{Entry, Sense};
use std::path::Path;

/// Applies a language's corrections and returns the lines that found nothing to correct.
pub fn apply(lang: &str, entries: &mut [Entry]) -> Result<Vec<String>> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("data/fixes").join(format!("{lang}.tsv"));
    if !path.exists() {
        return Ok(Vec::new());
    }
    correct(&std::fs::read_to_string(path)?, entries)
}

fn correct(lines: &str, entries: &mut [Entry]) -> Result<Vec<String>> {
    let mut idle = Vec::new();
    for line in lines.lines().filter(|l| !l.trim().is_empty() && !l.starts_with('#')) {
        let cells: Vec<&str> = line.split('\t').map(str::trim).collect();
        let (headword, reading, what) = match cells[..] {
            [h, r, w, ..] if !h.is_empty() => (h, r, w),
            _ => return Err(format!("not a correction: {line}").into()),
        };
        let (now, should) = (cells.get(3).copied().unwrap_or(""), cells.get(4).copied().unwrap_or(""));
        let glosses = || should.split("; ").map(str::to_owned).collect::<Vec<_>>();
        let mut done = false;
        for e in entries.iter_mut().filter(|e| e.headword == headword && (reading.is_empty() || e.reading.as_deref() == Some(reading))) {
            done |= match what {
                "meaning" if now.is_empty() && !should.is_empty() => {
                    let new = !e.senses.iter().any(|s| s.glosses.join("; ") == should);
                    if new {
                        e.senses.push(Sense { glosses: glosses(), tags: None });
                    }
                    new
                }
                "meaning" => match e.senses.iter().position(|s| s.glosses.join("; ") == now) {
                    // The last meaning stays: an entry without one says nothing.
                    Some(_) if should.is_empty() && e.senses.len() == 1 => return Err(format!("takes out the only meaning (use remove): {line}").into()),
                    Some(at) if should.is_empty() => {
                        e.senses.remove(at);
                        true
                    }
                    Some(at) => {
                        e.senses[at].glosses = glosses();
                        true
                    }
                    None => false,
                },
                "reading" if !should.is_empty() && e.reading.as_deref().unwrap_or("") == now => {
                    e.reading = Some(should.to_owned());
                    true
                }
                "reading" => false,
                // The entry keeps its number (other parts of the pack count on it), but nothing finds it any more.
                "remove" => {
                    e.keys.clear();
                    e.freq = None;
                    true
                }
                _ => return Err(format!("unknown kind of correction {what:?}: {line}").into()),
            };
        }
        if !done {
            idle.push(line.to_owned());
        }
    }
    Ok(idle)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(headword: &str, reading: &str, senses: &[&str]) -> Entry {
        Entry {
            headword: headword.into(),
            reading: Some(reading.into()),
            keys: vec![headword.into()],
            freq: Some(1),
            senses: senses.iter().map(|s| Sense { glosses: s.split("; ").map(str::to_owned).collect(), tags: None }).collect(),
            ..Default::default()
        }
    }

    #[test]
    fn corrections_change_only_what_they_name() {
        let mut entries = vec![entry("行", "xing2", &["to walk; to go", "OK"]), entry("行", "hang2", &["row"]), entry("xyz", "", &["nothing"])];
        let lines = "# checked 2026-12\n行\txing2\tmeaning\tto walk; to go\tto go; to travel\n行\thang2\tmeaning\t\ttrade\n行\txing2\tmeaning\tOK\t\n行\thang2\treading\thang2\tháng\nxyz\t\tremove\t\t\n行\t\tmeaning\tgone upstream\tx\n";
        let idle = correct(lines, &mut entries).unwrap();
        let senses = |e: &Entry| e.senses.iter().map(|s| s.glosses.join("; ")).collect::<Vec<_>>();
        assert_eq!(senses(&entries[0]), ["to go; to travel"]);
        assert_eq!(senses(&entries[1]), ["row", "trade"]);
        assert_eq!(entries[1].reading.as_deref(), Some("háng"));
        assert!(entries[2].keys.is_empty());
        assert_eq!(idle, ["行\t\tmeaning\tgone upstream\tx"]);
        assert!(correct("行\t\tspelling\ta\tb", &mut entries).is_err());
        assert!(correct("行\txing2\tmeaning\tto go; to travel\t", &mut entries).is_err());
    }

    /// Every correction in the repository can be read.
    #[test]
    fn the_files_are_well_formed() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("data/fixes");
        for file in std::fs::read_dir(dir).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|e| e == "tsv")) {
            correct(&std::fs::read_to_string(file.path()).unwrap(), &mut []).unwrap();
        }
    }
}
