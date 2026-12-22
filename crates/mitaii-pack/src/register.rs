//! Who says a word, and where (W61: LANG-14, LANG-39): the labels CC-CEDICT
//! writes before or behind a meaning, as tags on that meaning. The extension shows
//! them as chips in the learner's language (`lib/dictionaries/usage-tags.ts`).

use mitaii_core::dict::{Entry, InfoValue};

/// A CC-CEDICT label and its tag. `coll.`, `literary` and most others are
/// spelled as Wiktionary spells them, `hon`, `hum`, `pol` as JMdict does, so
/// versions of the extension from before these tags know them too.
const LABELS: &[(&str, &str)] = &[
    ("literary", "literary"),
    ("classical", "literary"),
    ("poetic", "poetic"),
    ("coll.", "colloquial"),
    ("colloquial", "colloquial"),
    ("slang", "slang"),
    ("Internet slang", "internet-slang"),
    ("Internet", "internet-slang"),
    ("internet slang", "internet-slang"),
    ("Tw", "taiwan"),
    ("Taiwan", "taiwan"),
    ("PRC", "mainland"),
    ("HK", "hong-kong"),
    ("Hong Kong", "hong-kong"),
    ("Cantonese", "cantonese"),
    ("dialect", "dialectal"),
    ("regional", "dialectal"),
    ("Beijing dialect", "beijing"),
    ("northeastern dialect", "northeastern"),
    ("old", "dated"),
    ("dated", "dated"),
    ("archaic", "archaic"),
    ("arch.", "archaic"),
    ("historical", "historical"),
    ("formal", "formal"),
    ("polite", "pol"),
    ("courteous", "pol"),
    ("honorific", "hon"),
    ("humble", "hum"),
    ("derog.", "derogatory"),
    ("derogatory", "derogatory"),
    ("pejorative", "derogatory"),
    ("vulgar", "vulgar"),
    ("jocular", "jocular"),
    ("humorous", "jocular"),
    ("euphemism", "euphemistic"),
    ("fig.", "figurative"),
];

fn tag(label: &str) -> Option<&'static str> {
    LABELS.iter().find(|(l, _)| *l == label).map(|(_, t)| *t)
}

/// The tags of "(Tw, HK)" or "(coll.)", or nothing when any part of it says
/// something else ("(Tw, loanword from Japanese)" stays as it is written).
fn tags_of(label: &str) -> Option<Vec<&'static str>> {
    label
        .split([',', ';'])
        .map(|part| tag(part.trim()))
        .collect::<Option<Vec<_>>>()
        .filter(|t| !t.is_empty())
}

/// "Taiwan pr. [jia3 qi2]" as "jia3 qi2".
fn taiwan_reading(gloss: &str) -> Option<String> {
    let inner = gloss.strip_prefix("Taiwan pr. [")?.strip_suffix(']')?;
    (!inner.is_empty() && !inner.contains('[')).then(|| {
        // Some are written without the space: "xia4hai2".
        let mut out = String::new();
        let mut last = ' ';
        for c in inner.chars() {
            if last.is_ascii_digit() && c.is_alphabetic() {
                out.push(' ');
            }
            out.push(c);
            last = c;
        }
        out
    })
}

/// Moves the labels before each meaning into its tags, and a note on how the
/// word is read in Taiwan into the fact `twReading`.
pub fn label_chinese(entry: &mut Entry) {
    let mut taiwan: Vec<String> = Vec::new();
    for sense in &mut entry.senses {
        sense.glosses.retain(|g| match taiwan_reading(g) {
            Some(reading) => {
                if !taiwan.contains(&reading) {
                    taiwan.push(reading);
                }
                false
            }
            None => true,
        });
        let Some(first) = sense.glosses.first_mut() else {
            continue;
        };
        let mut tags: Vec<String> = Vec::new();
        while let Some((label, rest)) = first.strip_prefix('(').and_then(|r| r.split_once(')')) {
            let Some(found) = tags_of(label) else { break };
            // A label alone is the whole meaning: leave it readable.
            if rest.trim().is_empty() {
                break;
            }
            for t in found {
                if !tags.iter().any(|x| x == t) {
                    tags.push(t.to_owned());
                }
            }
            *first = rest.trim_start().to_owned();
        }
        // "to kill (slang)": behind a meaning of one phrase; behind several
        // it may belong to the last alone.
        if sense.glosses.len() == 1
            && !sense.glosses[0].contains(';')
            && let Some((rest, label)) = sense.glosses[0]
                .strip_suffix(')')
                .and_then(|r| r.rsplit_once(" ("))
            && let Some(found) = tags_of(label)
        {
            let rest = rest.trim_end().to_owned();
            for t in found {
                if !tags.iter().any(|x| x == t) {
                    tags.push(t.to_owned());
                }
            }
            sense.glosses[0] = rest;
        }
        if !tags.is_empty() {
            sense.tags.get_or_insert_with(Vec::new).extend(tags);
        }
    }
    entry.senses.retain(|s| !s.glosses.is_empty());
    // How the word is said only in Taiwan is no difference when it is the word's own reading.
    taiwan.retain(|r| Some(r) != entry.reading.as_ref());
    if let Some(reading) = taiwan.into_iter().next() {
        entry
            .info
            .get_or_insert_with(Default::default)
            .0
            .push(("twReading".into(), InfoValue::One(reading)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mitaii_core::dict::Sense;

    fn entry(glosses: &[&str]) -> Entry {
        Entry {
            headword: "词".into(),
            reading: Some("ci2".into()),
            senses: glosses
                .iter()
                .map(|g| Sense {
                    glosses: vec![(*g).to_owned()],
                    tags: None,
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn labels_become_tags_of_their_meaning() {
        let mut e = entry(&[
            "(coll.) (Tw) great",
            "(Tw, HK) taxi",
            "(bound form) word",
            "(Tw, loanword) sushi",
            "(slang)",
        ]);
        label_chinese(&mut e);
        let seen: Vec<_> = e
            .senses
            .iter()
            .map(|s| (s.glosses[0].as_str(), s.tags.clone().unwrap_or_default().join(" ")))
            .collect();
        assert_eq!(
            seen,
            [
                ("great", "colloquial taiwan".to_owned()),
                ("taxi", "taiwan hong-kong".to_owned()),
                ("(bound form) word", String::new()),
                ("(Tw, loanword) sushi", String::new()),
                ("(slang)", String::new()),
            ]
        );
    }

    #[test]
    fn a_label_behind_one_phrase_is_taken_too() {
        let mut e = entry(&["to kill (slang)", "taxi; cab (Tw)", "coffee (loanword)", "(old) shop (Tw)"]);
        label_chinese(&mut e);
        let seen: Vec<_> = e.senses.iter().map(|s| format!("{} [{}]", s.glosses[0], s.tags.clone().unwrap_or_default().join(" "))).collect();
        assert_eq!(seen, ["to kill [slang]", "taxi; cab (Tw) []", "coffee (loanword) []", "shop [dated taiwan]"]);
    }

    #[test]
    fn how_taiwan_reads_a_word_is_a_fact() {
        let mut e = entry(&["chin", "Taiwan pr. [xia4hai2]"]);
        label_chinese(&mut e);
        assert_eq!(e.senses.len(), 1);
        assert_eq!(
            e.info.unwrap().get("twReading"),
            Some(&InfoValue::One("xia4 hai2".into()))
        );
        let mut same = entry(&["word", "Taiwan pr. [ci2]"]);
        label_chinese(&mut same);
        assert!(same.info.is_none());
    }
}
