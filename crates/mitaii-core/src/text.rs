//! Small text helpers shared by the parsers and analysers.
//!
//! The app's views are written in JavaScript, where string offsets count
//! UTF-16 code units, so every offset this crate hands out does too.

use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};

/// Length of `s` in UTF-16 code units, as JavaScript's `String.length` reports it.
pub fn utf16_len(s: &str) -> u32 {
    s.chars().map(|c| c.len_utf16() as u32).sum()
}

/// True for a letter of any script (Unicode general category L).
pub fn is_letter(c: char) -> bool {
    c.general_category_group() == GeneralCategoryGroup::Letter
}

pub fn has_letter(s: &str) -> bool {
    s.chars().any(is_letter)
}

/// White space as web subtitle formats mean it: Unicode white space plus the
/// byte-order mark, minus the "next line" control.
pub fn is_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

pub fn trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

pub fn has_space(s: &str) -> bool {
    s.chars().any(is_space)
}

/// Upper-cases the first character: "haus" → "Haus".
pub fn capitalize(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

pub fn is_capitalized(s: &str) -> bool {
    s.chars()
        .next()
        .is_some_and(|c| !c.to_lowercase().eq(std::iter::once(c)))
}

/// The nearest position at or after `at` where `line` can be cut: inside the
/// line and not in the middle of a character. Tokenisers return pieces that
/// are normally found in the line as they are; when one is not (it was
/// normalised, or text was skipped), offsets computed from its length can land
/// anywhere, and slicing there would panic.
pub fn cut_point(line: &str, at: usize) -> usize {
    let mut at = at.min(line.len());
    while !line.is_char_boundary(at) {
        at += 1;
    }
    at
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_utf16_units() {
        assert_eq!(utf16_len("aä本"), 3);
        assert_eq!(utf16_len("𠮷"), 2);
    }

    #[test]
    fn knows_letters_from_other_symbols() {
        assert!(is_letter('ä') && is_letter('本') && is_letter('々') && is_letter('ー'));
        assert!(!is_letter('〇') && !is_letter('1') && !is_letter('。') && !is_letter('♪'));
    }

    #[test]
    fn capitalises() {
        assert_eq!(capitalize("über"), "Über");
        assert_eq!(capitalize("ßen"), "SSen");
        assert!(
            is_capitalized("Über")
                && !is_capitalized("über")
                && !is_capitalized("1a")
                && !is_capitalized("")
        );
    }

    #[test]
    fn cut_points_never_split_a_character() {
        let line = "aう。"; // 1 + 3 + 3 bytes
        assert_eq!(cut_point(line, 0), 0);
        assert_eq!(cut_point(line, 2), 4);
        assert_eq!(cut_point(line, 4), 4);
        assert_eq!(cut_point(line, 99), 7);
    }
}
