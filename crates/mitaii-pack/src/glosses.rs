//! Shared helpers for meanings in other languages.

use mitaii_core::dict::Sense;

/// Most senses kept per entry in a gloss file, as in the main packs.
pub const MAX_SENSES: usize = 12;
/// Most words kept per sense when a sense is a list of translations.
pub const MAX_WORDS: usize = 6;

/// Adds a sense unless an identical one is already there or the entry is full.
pub fn push_sense(senses: &mut Vec<Sense>, glosses: Vec<String>) {
    let glosses: Vec<String> = glosses
        .into_iter()
        .map(|g| g.trim().to_owned())
        .filter(|g| !g.is_empty())
        .collect();
    if glosses.is_empty() || senses.len() >= MAX_SENSES || senses.iter().any(|s| s.glosses == glosses)
    {
        return;
    }
    senses.push(Sense {
        glosses,
        tags: None,
    });
}

/// The date a downloaded file was saved, as YYYY-MM-DD: the data's version
/// for sources that do not state one.
pub fn file_date(path: &std::path::Path) -> Option<String> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    let secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    Some(crate::sources::date_of(secs / 86_400))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn senses_are_trimmed_and_not_repeated() {
        let mut senses = Vec::new();
        push_sense(&mut senses, vec![" Haus ".into(), "".into()]);
        push_sense(&mut senses, vec!["Haus".into()]);
        push_sense(&mut senses, vec![" ".into()]);
        assert_eq!(senses.len(), 1);
        assert_eq!(senses[0].glosses, ["Haus"]);
        for i in 0..20 {
            push_sense(&mut senses, vec![format!("g{i}")]);
        }
        assert_eq!(senses.len(), MAX_SENSES);
    }
}
