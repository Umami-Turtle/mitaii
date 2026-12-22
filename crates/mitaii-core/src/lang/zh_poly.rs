//! W61 (LANG-59): which reading a Chinese character has in this line, by
//! statistics instead of a rule for each character.
//!
//! The Chinese pack carries, for every character that openly licensed
//! sentences show with more than one reading, a small table: how much each
//! neighbouring character speaks for each reading (为 before 什么 is wèi, 为
//! after 成 is wéi). `mitaii-pack` learns the tables when the pack is built
//! (`polyphones.rs`), from the CPP dataset, Tatoeba's sentences and the
//! examples of the English Wiktionary; the engine only adds them up. The tables are entries
//! under [`KEY`] followed by the character, a key no text ever contains, so an
//! older engine never meets them, and with an older pack nothing is found here
//! and the rules in `tagger.rs` decide as before.

use crate::dict::{Entry, Found, Info, InfoValue};
use std::rc::Rc;

/// Prefix of a character's table in the pack: U+0001 never appears in text.
pub const KEY: &str = "\u{1}poly:";

/// A context character as the tables know it: digits alike, Latin letters
/// alike, punctuation and the ends of the line alike.
fn class(c: Option<&char>) -> char {
    match c {
        None => '。',
        Some(c) if c.is_numeric() && c.is_ascii() => '0',
        Some(c) if c.is_ascii_alphabetic() => 'A',
        Some(c) if !c.is_alphanumeric() => '。',
        Some(c) => *c,
    }
}

/// What kind of word stands beside the character, as coarsely as CC-CEDICT
/// lets one tell: `p` a pronoun, `m` a number, `v1`/`v2` a verb of one or of
/// more characters (a word explained as "to …"), `r` a doubled word (慢慢),
/// `n1`/`n2` anything else, `。` the end of the clause.
pub fn kind(word: &str, is_verb: bool) -> &'static str {
    let mut chars = word.chars();
    let Some(first) = chars.next().filter(|c| c.is_alphanumeric()) else {
        return "。";
    };
    let long = chars.next().is_some();
    if "我你您他她它咱谁誰".contains(first) || matches!(word, "自己" | "大家" | "人家") {
        "p"
    } else if word.chars().all(|c| "零〇一二两兩三四五六七八九十百千万萬几幾半".contains(c) || c.is_ascii_digit()) {
        "m"
    } else if is_verb {
        if long { "v2" } else { "v1" }
    } else if long && word.chars().rev().nth(0) == word.chars().rev().nth(1) {
        "r"
    } else if long {
        "n2"
    } else {
        "n1"
    }
}

/// Whether a word counts as a verb for [`kind`]: an entry of it, names aside,
/// that begins "to …".
pub fn is_verb<'a>(entries: impl IntoIterator<Item = &'a Entry>) -> bool {
    entries.into_iter().any(|e| {
        !e.reading.as_deref().unwrap_or("").starts_with(|c: char| c.is_ascii_uppercase())
            && e.senses.first().and_then(|s| s.glosses.first()).is_some_and(|g| g.starts_with("to "))
    })
}

/// What the words beside a character that is a word of its own say: which
/// they are, and of what [`kind`]. `words` are the two before it and the two
/// after it, each with whether it is a verb; None past the ends of the line.
pub fn beside(words: [Option<(&str, bool)>; 4]) -> Vec<String> {
    let word = |n: usize| words[n].map(|(w, _)| w).filter(|w| w.starts_with(char::is_alphanumeric)).unwrap_or("。");
    let of = |n: usize| words[n].map_or("。", |(w, verb)| kind(w, verb));
    vec![
        format!("6{}", of(1)),
        format!("7{}", of(2)),
        format!("8{}{}", of(1), of(2)),
        format!("9{}{}", of(0), of(1)),
        format!("a{}{}", of(2), of(3)),
        format!("b{}", word(1)),
        format!("c{}", word(2)),
    ]
}

/// What the line says around the character at `i`: the characters next to it
/// and the pairs around it, and for a character that is a word of its own
/// what the words [`beside`] it say.
pub fn features(line: &[char], i: usize, beside: &[String]) -> Vec<String> {
    let at = |d: isize| class(i.checked_add_signed(d).and_then(|j| line.get(j)));
    let (l1, l2, r1, r2) = (at(-1), at(-2), at(1), at(2));
    let mut out = vec![
        "0".to_owned(),
        format!("1{l1}"),
        format!("2{r1}"),
        format!("3{l2}{l1}"),
        format!("4{r1}{r2}"),
        format!("5{l1}{r1}"),
    ];
    out.extend_from_slice(beside);
    out
}

/// One character's table.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Table {
    /// Numbered pinyin ("wei4"), most frequent first.
    pub readings: Vec<String>,
    /// A feature and what it adds to each reading, in the readings' order.
    pub weights: Vec<(String, Vec<i32>)>,
}

impl Table {
    /// The pack entry that holds this table for `ch`.
    pub fn to_entry(&self, ch: char) -> Entry {
        let weights = self
            .weights
            .iter()
            .map(|(f, w)| {
                let w: Vec<String> = w.iter().map(i32::to_string).collect();
                format!("{f} {}", w.join(" "))
            })
            .collect();
        Entry {
            headword: ch.to_string(),
            pos: vec!["reading-table".into()],
            keys: vec![format!("{KEY}{ch}")],
            info: Some(Info(vec![
                ("readings".into(), InfoValue::Many(self.readings.clone())),
                ("weights".into(), InfoValue::Many(weights)),
            ])),
            ..Default::default()
        }
    }

    pub fn from_entry(entry: &Entry) -> Option<Table> {
        let info = entry.info.as_ref()?;
        let list = |key: &str| match info.get(key)? {
            InfoValue::Many(l) => Some(l.clone()),
            InfoValue::One(one) => Some(vec![one.clone()]),
        };
        let readings = list("readings")?;
        let weights = list("weights")?
            .iter()
            .filter_map(|line| {
                let mut parts = line.split(' ');
                let feature = parts.next()?.to_owned();
                let w: Vec<i32> = parts.filter_map(|n| n.parse().ok()).collect();
                (w.len() == readings.len()).then_some((feature, w))
            })
            .collect();
        Some(Table { readings, weights })
    }

    /// How much this place in the line speaks for each reading.
    pub fn scores(&self, line: &[char], i: usize, beside: &[String]) -> Vec<i32> {
        let mut out = vec![0; self.readings.len()];
        let here = features(line, i, beside);
        for (f, w) in &self.weights {
            if here.contains(f) {
                out.iter_mut().zip(w).for_each(|(o, w)| *o += w);
            }
        }
        out
    }
}

/// The table for `ch` (in its Simplified form), when the pack has one.
pub(crate) fn table(ch: char, found: &Found) -> Option<Table> {
    let entries: Rc<[Rc<Entry>]> = found.get(&format!("{KEY}{ch}"));
    entries.first().and_then(|e| Table::from_entry(e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;

    #[test]
    fn a_table_survives_the_pack_and_adds_up_its_neighbours() {
        let table_in = Table {
            readings: vec!["wei2".into(), "wei4".into()],
            weights: vec![
                ("0".into(), vec![5, 0]),
                ("2什".into(), vec![-10, 20]),
                ("1成".into(), vec![9, -9]),
            ],
        };
        let entry = Entry { id: 1, ..table_in.to_entry('为') };
        assert_eq!(Table::from_entry(&entry).as_ref(), Some(&table_in));
        let dict = MemoryDictionary::new([entry]);
        let found = Found::new(&dict);
        // Text never finds the table, only its own key does.
        assert!(!found.has("为"));
        let t = table('为', &found).unwrap();
        let line: Vec<char> = "你为什么".chars().collect();
        assert_eq!(t.scores(&line, 1, &[]), [-5, 20]);
        let line: Vec<char> = "成为".chars().collect();
        assert_eq!(t.scores(&line, 1, &[]), [14, -9]);
        assert!(table('乐', &found).is_none());
    }

    #[test]
    fn the_words_beside_it_count_by_kind() {
        let line: Vec<char> = "他跑得很快".chars().collect();
        let f = features(&line, 2, &beside([Some(("他", false)), Some(("跑", true)), Some(("很", false)), Some(("快", false))]));
        assert!(f.contains(&"1跑".to_owned()) && f.contains(&"4很快".to_owned()));
        assert!(f.contains(&"6v1".to_owned()) && f.contains(&"7n1".to_owned()) && f.contains(&"8v1n1".to_owned()));
        assert!(f.contains(&"9pv1".to_owned()) && f.contains(&"b跑".to_owned()) && f.contains(&"c很".to_owned()));
        assert_eq!(
            [kind("我们", false), kind("三十", false), kind("慢慢", false), kind("高兴", false), kind("，", false), kind("", false)],
            ["p", "m", "r", "n2", "。", "。"]
        );
    }
}
