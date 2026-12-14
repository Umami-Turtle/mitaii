//! Japanese deinflection: from a conjugated form back to the dictionary forms
//! it may come from, with what each step contributes.
//!
//! Lookups at the cursor do not have the tokeniser's view of the line, so
//! "食べさせられた" has to be traced back by rule: た → past of 食べさせられる,
//! られる → passive of 食べさせる, させる → causative of 食べる. Every
//! candidate carries the conjugation class it must have, and only dictionary
//! entries of that class count, so "書いた" never finds a verb "書いる".
//!
//! The rules are written from standard Japanese grammar for this project.

use crate::dict::Entry;
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::OnceLock;

/// Conjugation classes, as bit flags. A candidate's class says what its
/// dictionary entry must be; a rule's input classes say which forms it may
/// apply to.
pub type Class = u16;
/// Not deinflected: any entry may match.
pub const ANY: Class = 0;
pub const V1: Class = 1;
pub const V5: Class = 1 << 1;
pub const VK: Class = 1 << 2;
pub const VS: Class = 1 << 3;
pub const ADJ_I: Class = 1 << 4;
/// A te-form ("食べて"), which auxiliaries attach to.
pub const TE: Class = 1 << 5;
/// A polite ます form, which conjugates further.
pub const MASU: Class = 1 << 6;
/// A noun that takes する ("勉強" in "勉強する").
pub const VS_NOUN: Class = 1 << 7;

/// Classes that are dictionary forms (the rest only lead to one).
const DICTIONARY: Class = V1 | V5 | VK | VS | ADJ_I | VS_NOUN;
/// Chains longer than this are not Japanese.
const MAX_STEPS: usize = 7;

struct Rule {
    from: &'static str,
    to: &'static str,
    /// The classes the inflected form belongs to; `ANY` means it is a final
    /// form that only the text as written can be.
    input: Class,
    output: Class,
    reason: &'static str,
}

/// A form the text may be: its dictionary form (or an intermediate one) and
/// the steps that lead to it from the text, first applied last.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Deinflection {
    pub text: String,
    pub class: Class,
    pub reasons: Vec<&'static str>,
}

/// Godan verbs by final kana: the a, i, e and o rows, then the te- and
/// ta-forms.
const GODAN: &[(&str, &str, &str, &str, &str, &str, &str)] = &[
    ("う", "わ", "い", "え", "お", "って", "った"),
    ("く", "か", "き", "け", "こ", "いて", "いた"),
    ("ぐ", "が", "ぎ", "げ", "ご", "いで", "いだ"),
    ("す", "さ", "し", "せ", "そ", "して", "した"),
    ("つ", "た", "ち", "て", "と", "って", "った"),
    ("ぬ", "な", "に", "ね", "の", "んで", "んだ"),
    ("ぶ", "ば", "び", "べ", "ぼ", "んで", "んだ"),
    ("む", "ま", "み", "め", "も", "んで", "んだ"),
    ("る", "ら", "り", "れ", "ろ", "って", "った"),
];

/// Endings that attach to the negative (a-row) stem.
const AFTER_A: &[(&str, Class, &str)] = &[
    ("ない", ADJ_I, "negative"),
    ("ず", ANY, "negative"),
    ("ずに", ANY, "without"),
    ("ん", ANY, "negative"),
    ("なきゃ", ANY, "must"),
    ("なくちゃ", ANY, "must"),
    ("せる", V1, "causative"),
    ("れる", V1, "passive"),
];

/// Endings that attach to the continuative (i-row) stem.
const AFTER_I: &[(&str, Class, &str)] = &[
    ("ます", MASU, "polite"),
    ("たい", ADJ_I, "want to"),
    ("ながら", ANY, "while"),
    ("そう", ANY, "looks like"),
    ("すぎる", V1, "too much"),
    ("やすい", ADJ_I, "easy to"),
    ("にくい", ADJ_I, "hard to"),
    ("なさい", ANY, "command"),
    ("", ANY, "stem"),
];

/// Auxiliaries after a te-form, written for て; で-forms get the same.
const AFTER_TE: &[(&str, Class, &str)] = &[
    ("いる", V1, "ongoing"),
    ("る", V1, "ongoing (contracted ている)"),
    ("しまう", V5, "completely / regrettably"),
    ("おく", V5, "in advance"),
    ("ある", V5, "has been done"),
    ("みる", V1, "try"),
    ("くる", VK, "comes to"),
    ("いく", V5, "goes on"),
    ("くれる", V1, "for me"),
    ("もらう", V5, "have it done"),
    ("あげる", V1, "for someone"),
    ("ください", ANY, "please"),
    ("も", ANY, "even if"),
];

fn rules() -> &'static [Rule] {
    static RULES: OnceLock<Vec<Rule>> = OnceLock::new();
    RULES.get_or_init(build_rules)
}

fn build_rules() -> Vec<Rule> {
    let mut r = Vec::new();
    let mut add = |from: &'static str, to: &'static str, input, output, reason| {
        r.push(Rule {
            from,
            to,
            input,
            output,
            reason,
        })
    };
    // Rules need 'static strings; the combinations are built once and kept
    // for the life of the program.
    let s = |a: &str, b: &str| -> &'static str { Box::leak(format!("{a}{b}").into_boxed_str()) };

    // Stems of the ichidan and irregular verbs: negative, continuative,
    // conditional, volitional, te- and ta-forms, and the passive stem.
    struct Stems {
        dict: &'static str,
        neg: &'static str,
        cont: &'static str,
        cond: &'static str,
        vol: &'static str,
        te: &'static str,
        ta: &'static str,
        voice: &'static str,
        class: Class,
    }
    let irregular = [
        Stems {
            dict: "る",
            neg: "",
            cont: "",
            cond: "れ",
            vol: "よう",
            te: "て",
            ta: "た",
            voice: "ら",
            class: V1,
        },
        Stems {
            dict: "くる",
            neg: "こ",
            cont: "き",
            cond: "くれ",
            vol: "こよう",
            te: "きて",
            ta: "きた",
            voice: "こら",
            class: VK,
        },
        Stems {
            dict: "来る",
            neg: "来",
            cont: "来",
            cond: "来れ",
            vol: "来よう",
            te: "来て",
            ta: "来た",
            voice: "来ら",
            class: VK,
        },
        Stems {
            dict: "する",
            neg: "し",
            cont: "し",
            cond: "すれ",
            vol: "しよう",
            te: "して",
            ta: "した",
            voice: "さ",
            class: VS,
        },
    ];
    for st in &irregular {
        for (ending, input, reason) in AFTER_A {
            // Voice endings take their own stem: させる, される, られる.
            let (stem, ending) = match (*ending, st.class) {
                ("せる", VK) => (
                    if st.dict == "くる" {
                        "こさ"
                    } else {
                        "来さ"
                    },
                    "せる",
                ),
                ("せる", _) => ("さ", "せる"),
                ("れる", _) => (st.voice, "れる"),
                // する: せず, せん.
                ("ず" | "ずに" | "ん", VS) => ("せ", *ending),
                (e, _) => (st.neg, e),
            };
            let reason = if st.class == V1 && ending == "れる" {
                "passive / potential"
            } else {
                reason
            };
            add(s(stem, ending), st.dict, *input, st.class, reason);
        }
        for (ending, input, reason) in AFTER_I {
            if ending.is_empty() && st.class != V1 {
                continue; // a bare き or し is not a verb
            }
            add(s(st.cont, ending), st.dict, *input, st.class, reason);
        }
        add(s(st.cond, "ば"), st.dict, ANY, st.class, "conditional");
        add(st.vol, st.dict, ANY, st.class, "volitional");
        add(st.te, st.dict, TE, st.class, "te-form");
        add(st.ta, st.dict, ANY, st.class, "past");
        add(s(st.ta, "ら"), st.dict, ANY, st.class, "conditional");
        add(s(st.ta, "り"), st.dict, ANY, st.class, "and so on");
    }
    // Imperatives and potentials of the irregular and ichidan verbs.
    add("ろ", "る", ANY, V1, "imperative");
    add("よ", "る", ANY, V1, "imperative");
    add("れる", "る", V1, V1, "potential (colloquial)");
    add("こい", "くる", ANY, VK, "imperative");
    add("来い", "来る", ANY, VK, "imperative");
    add("しろ", "する", ANY, VS, "imperative");
    add("せよ", "する", ANY, VS, "imperative");

    for &(u, a, i, e, o, te, ta) in GODAN {
        for (ending, input, reason) in AFTER_A {
            add(s(a, ending), u, *input, V5, reason);
        }
        for (ending, input, reason) in AFTER_I {
            add(s(i, ending), u, *input, V5, reason);
        }
        add(s(e, "ば"), u, ANY, V5, "conditional");
        add(s(e, "る"), u, V1, V5, "potential");
        add(e, u, ANY, V5, "imperative");
        add(s(o, "う"), u, ANY, V5, "volitional");
        add(te, u, TE, V5, "te-form");
        add(ta, u, ANY, V5, "past");
        add(s(ta, "ら"), u, ANY, V5, "conditional");
        add(s(ta, "り"), u, ANY, V5, "and so on");
    }
    // 行く: 行って, 行った.
    add("って", "く", TE, V5, "te-form");
    add("った", "く", ANY, V5, "past");

    // Auxiliaries after te-forms, and their contractions.
    for (ending, input, reason) in AFTER_TE {
        add(s("て", ending), "て", *input, TE, reason);
        add(s("で", ending), "で", *input, TE, reason);
    }
    add(
        "ちゃう",
        "て",
        V5,
        TE,
        "completely / regrettably (contracted てしまう)",
    );
    add(
        "じゃう",
        "で",
        V5,
        TE,
        "completely / regrettably (contracted でしまう)",
    );
    add("とく", "て", V5, TE, "in advance (contracted ておく)");
    add("どく", "で", V5, TE, "in advance (contracted でおく)");
    add("ちゃ", "て", ANY, TE, "te wa");
    add("じゃ", "で", ANY, TE, "te wa");

    // Polite forms.
    add("ません", "ます", ANY, MASU, "negative");
    add("ました", "ます", ANY, MASU, "past");
    add("ませんでした", "ます", ANY, MASU, "negative past");
    add("ましょう", "ます", ANY, MASU, "volitional");
    add("まして", "ます", ANY, MASU, "te-form");

    // い-adjectives, and everything that conjugates like one (ない, たい).
    add("くない", "い", ADJ_I, ADJ_I, "negative");
    add("かった", "い", ANY, ADJ_I, "past");
    add("かったら", "い", ANY, ADJ_I, "conditional");
    add("くて", "い", ANY, ADJ_I, "te-form");
    add("く", "い", ANY, ADJ_I, "adverb");
    add("ければ", "い", ANY, ADJ_I, "conditional");
    add("かろう", "い", ANY, ADJ_I, "presumptive");
    add("さ", "い", ANY, ADJ_I, "noun");
    add("そう", "い", ANY, ADJ_I, "looks like");
    add("すぎる", "い", V1, ADJ_I, "too much");
    add("くなる", "い", V5, ADJ_I, "becomes");

    // Nouns used with する.
    add("する", "", VS, VS_NOUN, "do");
    add("できる", "", V1, VS_NOUN, "can do");
    r
}

/// Every form `text` may be inflected from, the text itself (class `ANY`)
/// first, then by number of steps.
pub fn deinflect(text: &str) -> Vec<Deinflection> {
    let mut out = vec![Deinflection {
        text: text.to_owned(),
        class: ANY,
        reasons: Vec::new(),
    }];
    let mut seen: HashSet<(String, Class)> = HashSet::new();
    seen.insert((text.to_owned(), ANY));
    let mut i = 0;
    while i < out.len() {
        let current = out[i].clone();
        i += 1;
        if current.reasons.len() >= MAX_STEPS {
            continue;
        }
        for rule in rules() {
            let applies = if current.class == ANY {
                true
            } else {
                rule.input & current.class != 0
            };
            if !applies || !current.text.ends_with(rule.from) {
                continue;
            }
            let stem = &current.text[..current.text.len() - rule.from.len()];
            if stem.is_empty() && rule.to.is_empty() {
                continue;
            }
            // A dictionary form needs something before its ending: "る" alone
            // is no verb.
            if stem.is_empty()
                && rule.output != TE
                && rule.output != MASU
                && rule.to.chars().count() < 2
            {
                continue;
            }
            let text = format!("{stem}{}", rule.to);
            if !seen.insert((text.clone(), rule.output)) {
                continue;
            }
            let mut reasons = vec![rule.reason];
            reasons.extend(current.reasons.iter().copied());
            out.push(Deinflection {
                text,
                class: rule.output,
                reasons,
            });
        }
    }
    out
}

/// The forms worth looking up: dictionary forms and the text as written.
pub fn candidates(text: &str) -> Vec<(Deinflection, Vec<String>)> {
    deinflect(text)
        .into_iter()
        .filter(|d| d.class == ANY || d.class & DICTIONARY != 0)
        .map(|d| {
            let reasons = d.reasons.iter().map(|r| (*r).to_owned()).collect();
            (d, reasons)
        })
        .collect()
}

/// True when `entry` is of conjugation class `class`, by its JMdict tags,
/// or by its part of speech when it has none.
pub fn has_class(entry: &Entry, class: Class) -> bool {
    if class == ANY {
        return true;
    }
    let tags: Vec<&str> = entry
        .senses
        .iter()
        .flat_map(|s| s.tags.iter().flatten())
        .map(String::as_str)
        .collect();
    let tagged = |prefix: &str| tags.iter().any(|t| t.starts_with(prefix));
    if tags.is_empty() {
        // Entries without conjugation tags (a pack from another source):
        // fall back to the part of speech.
        let pos = |p: &str| entry.pos.iter().any(|x| x == p);
        return match class {
            ADJ_I => pos("adj"),
            VS_NOUN => pos("noun"),
            _ => pos("verb"),
        };
    }
    (class & V1 != 0 && tagged("v1"))
        || (class & V5 != 0 && tagged("v5"))
        || (class & VK != 0 && tagged("vk"))
        || (class & VS != 0 && (tagged("vs-i") || tagged("vs-s") || tagged("vz")))
        || (class & ADJ_I != 0 && tagged("adj-i"))
        || (class & VS_NOUN != 0 && tagged("vs"))
}

/// The entries that are of `class`.
pub fn matching(entries: &[Rc<Entry>], class: Class) -> Vec<Rc<Entry>> {
    entries
        .iter()
        .filter(|e| has_class(e, class))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::Sense;

    /// The chain that leads from `text` to `base` of `class`, if any.
    fn chain(text: &str, base: &str, class: Class) -> Option<Vec<&'static str>> {
        deinflect(text)
            .into_iter()
            .find(|d| d.text == base && d.class == class)
            .map(|d| d.reasons)
    }

    #[test]
    fn traces_long_chains_back_to_the_dictionary_form() {
        assert_eq!(
            chain("食べさせられた", "食べる", V1),
            Some(vec!["causative", "passive / potential", "past"])
        );
        assert_eq!(
            chain("食べなかった", "食べる", V1),
            Some(vec!["negative", "past"])
        );
        assert_eq!(
            chain("食べたかった", "食べる", V1),
            Some(vec!["want to", "past"])
        );
        assert_eq!(
            chain("書かせられる", "書く", V5),
            Some(vec!["causative", "passive / potential"])
        );
        assert_eq!(chain("書かれた", "書く", V5), Some(vec!["passive", "past"]));
        assert_eq!(chain("飲んじゃった", "飲む", V5).map(|r| r.len()), Some(3));
        assert_eq!(
            chain("住んでいます", "住む", V5),
            Some(vec!["te-form", "ongoing", "polite"])
        );
        assert_eq!(
            chain("行かなければ", "行く", V5),
            Some(vec!["negative", "conditional"])
        );
    }

    #[test]
    fn handles_godan_rows_and_irregular_verbs() {
        assert_eq!(chain("書いて", "書く", V5), Some(vec!["te-form"]));
        assert_eq!(chain("泳いだ", "泳ぐ", V5), Some(vec!["past"]));
        assert_eq!(
            chain("話しました", "話す", V5),
            Some(vec!["polite", "past"])
        );
        assert_eq!(chain("待たない", "待つ", V5), Some(vec!["negative"]));
        assert_eq!(chain("死んだ", "死ぬ", V5), Some(vec!["past"]));
        assert_eq!(chain("遊ぼう", "遊ぶ", V5), Some(vec!["volitional"]));
        assert_eq!(chain("読めば", "読む", V5), Some(vec!["conditional"]));
        assert_eq!(chain("帰れる", "帰る", V5), Some(vec!["potential"]));
        assert_eq!(chain("言って", "言う", V5), Some(vec!["te-form"]));
        assert_eq!(chain("行った", "行く", V5), Some(vec!["past"]));
        assert_eq!(chain("こない", "くる", VK), Some(vec!["negative"]));
        assert_eq!(chain("来ます", "来る", VK), Some(vec!["polite"]));
        assert_eq!(chain("された", "する", VS), Some(vec!["passive", "past"]));
        assert_eq!(
            chain("勉強しています", "勉強", VS_NOUN).map(|r| r[0]),
            Some("do")
        );
    }

    #[test]
    fn handles_adjectives_and_contractions() {
        assert_eq!(
            chain("高くなかった", "高い", ADJ_I),
            Some(vec!["negative", "past"])
        );
        assert_eq!(
            chain("おいしそう", "おいしい", ADJ_I),
            Some(vec!["looks like"])
        );
        assert_eq!(chain("よかった", "よい", ADJ_I), Some(vec!["past"]));
        assert_eq!(
            chain("見てる", "見る", V1),
            Some(vec!["te-form", "ongoing (contracted ている)"])
        );
        assert_eq!(
            chain("食べちゃった", "食べる", V1),
            Some(vec![
                "te-form",
                "completely / regrettably (contracted てしまう)",
                "past"
            ])
        );
    }

    #[test]
    fn keeps_the_text_itself_first_and_needs_a_stem() {
        let all = deinflect("いる");
        assert_eq!((all[0].text.as_str(), all[0].class), ("いる", ANY));
        assert!(all.iter().all(|d| !d.text.is_empty()));
        assert!(!deinflect("た").iter().any(|d| d.text == "る"));
    }

    #[test]
    fn matches_entries_by_conjugation_class() {
        let tagged = |tags: &[&str], pos: &str| Entry {
            pos: vec![pos.into()],
            senses: vec![Sense {
                glosses: vec!["x".into()],
                tags: Some(tags.iter().map(|t| t.to_string()).collect()),
            }],
            ..Default::default()
        };
        assert!(has_class(&tagged(&["v1", "vt"], "verb"), V1));
        assert!(!has_class(&tagged(&["v1"], "verb"), V5));
        assert!(has_class(&tagged(&["v5k-s"], "verb"), V5));
        assert!(has_class(&tagged(&["adj-ix"], "adj"), ADJ_I));
        assert!(has_class(&tagged(&["n", "vs"], "noun"), VS_NOUN));
        assert!(!has_class(&tagged(&["n"], "noun"), VS_NOUN));
        assert!(has_class(&tagged(&["n"], "noun"), ANY));
        // Without tags the part of speech decides.
        assert!(has_class(&tagged(&[], "verb"), V5));
        assert!(!has_class(&tagged(&[], "noun"), V1));
    }
}
