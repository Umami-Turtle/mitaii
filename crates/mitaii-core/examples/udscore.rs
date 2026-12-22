//! Measures an analyser against a Universal Dependencies treebank (W75,
//! LANG-62): how many of the words people have labelled the engine finds in
//! the pack, gives the same dictionary form, and the same part of speech.
//!
//!     cargo run --release -p mitaii-core --example udscore -- it it_pud-ud-test.conllu [--packs dir] [--errors 40] [--max 1500]
//!
//! Names, numbers and signs are left out. Treebanks and Wiktionary do not
//! always agree on a word's dictionary form, so what is only a convention
//! counts as right: a contraction with an entry of its own ("del", labelled
//! "di" + "il"), a pronoun or article listed under itself ("ela", labelled
//! "ele"), Persian and Turkish verbs named by their stem. The rest still
//! differs in places (a participle is a verb in one and an adjective in the
//! other; Indonesian derivations are labelled with their root), so the share
//! is a floor, for comparing one version of a pack with the next. The files are only read here: treebanks
//! whose terms rule out commercial use are fine for measuring, never for the
//! packs (`mitaii-pack`, `usage.rs`).

use mitaii_core::engine::Language;
use mitaii_core::lang::{Token, normalize};
use mitaii_core::pack::DictionaryPack;
use std::collections::HashMap;
use std::path::PathBuf;

struct Gold {
    form: String,
    /// The word's lemma, or those of the pieces it is written from.
    lemmas: Vec<String>,
    tags: Vec<String>,
}

fn same_pos(tag: &str, pos: &str) -> bool {
    match tag {
        "NOUN" => matches!(pos, "noun" | "name" | "counter"),
        "VERB" | "AUX" => matches!(pos, "verb" | "adj" | "particle"),
        "ADJ" => matches!(pos, "adj" | "det" | "num" | "verb"),
        "ADV" => matches!(pos, "adv" | "particle" | "conj" | "pron"),
        "PRON" | "DET" => matches!(pos, "pron" | "det" | "article" | "adj" | "num" | "particle"),
        "ADP" => matches!(pos, "prep" | "particle" | "adv" | "conj"),
        "CCONJ" | "SCONJ" => matches!(pos, "conj" | "adv" | "particle" | "pron" | "prep"),
        "INTJ" => matches!(pos, "intj" | "particle" | "adv"),
        "PART" => matches!(pos, "particle" | "adv" | "conj" | "intj" | "prep"),
        _ => true,
    }
}

/// Whether a treebank's dictionary form names our entry.
fn same_lemma(lang: &str, gold: &str, ours: &str) -> bool {
    gold == ours
        || gold == "_"
        || match lang {
            "fa" => ours.strip_suffix('ن') == Some(gold) || (ours == "بودن" && gold == "است") || (ours == "باید" && gold == "بایست"),
            "tr" => ours.strip_suffix("mak").or(ours.strip_suffix("mek")).is_some_and(|stem| stem == gold || (ours == "imek" && gold == "i")),
            "nl" => (gold.contains('_') && gold.replace('_', "") == ours) || (gold == "het" && ours == "de"),
            "hi" => ours == "होना" && matches!(gold, "है" | "था"),
            // "들+었+다": the stem and its endings.
            "ko" => {
                let mut stem = String::new();
                gold.split('+').take(3).any(|p| {
                    stem.push_str(p);
                    ours == stem || ours.strip_suffix('다') == Some(stem.as_str())
                })
            }
            "ur" => ours == "ہونا" && matches!(gold, "ہے" | "تھا"),
            _ => false,
        }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [lang, path, rest @ ..] = args.as_slice() else {
        return Err("usage: udscore <lang> <file.conllu> [--packs dir] [--errors n] [--max sentences]".into());
    };
    let option = |name: &str| rest.iter().position(|a| a == name).and_then(|i| rest.get(i + 1));
    let packs = option("--packs").map_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/extension/public/packs"), PathBuf::from);
    let errors: usize = option("--errors").map_or(0, |n| n.parse().unwrap_or(40));
    let max: usize = option("--max").map_or(1500, |n| n.parse().unwrap_or(1500));
    let language = Language::new(DictionaryPack::from_bytes(std::fs::read(packs.join(lang).join("dictionary.pack"))?)?, None);
    let key = |s: &str| normalize::key(lang, s);

    let text = std::fs::read_to_string(path)?;
    let mut sentences: Vec<(String, Vec<Gold>)> = Vec::new();
    for block in text.split("\n\n").take(max) {
        let mut line = String::new();
        let mut words: Vec<Gold> = Vec::new();
        let mut inside = 0usize;
        for row in block.lines() {
            if let Some(t) = row.strip_prefix("# text =") {
                line = t.trim_start().to_owned();
            }
            let c: Vec<&str> = row.split('\t').collect();
            let [id, form, lemma, upos, ..] = c[..] else { continue };
            if let Some((_, to)) = id.split_once('-') {
                inside = to.parse().unwrap_or(0);
                words.push(Gold { form: form.into(), lemmas: Vec::new(), tags: Vec::new() });
            } else if let Ok(n) = id.parse::<usize>() {
                if n <= inside {
                    let whole = words.last_mut().expect("a piece follows its word");
                    whole.lemmas.push(key(lemma));
                    whole.tags.push(upos.into());
                } else {
                    words.push(Gold { form: form.into(), lemmas: vec![key(lemma)], tags: vec![upos.into()] });
                }
            }
        }
        if !line.is_empty() {
            sentences.push((line, words));
        }
    }
    let lines: Vec<&str> = sentences.iter().map(|(l, _)| l.as_str()).collect();
    let (mut all, mut found, mut lemma_right, mut pos_right, mut own_right) = (0u32, 0u32, 0u32, 0u32, 0u32);
    let mut wrong: HashMap<String, u32> = HashMap::new();
    for ((line, words), tokens) in sentences.iter().zip(language.analyze(&lines)) {
        let mut at = 0;
        for w in words {
            let Some(from) = line[at..].find(&w.form).map(|i| i + at) else { continue };
            at = from + w.form.len();
            if !w.form.chars().any(char::is_alphabetic) || w.tags.iter().all(|t| matches!(t.as_str(), "PROPN" | "PUNCT" | "SYM" | "X" | "NUM")) {
                continue;
            }
            all += 1;
            let start = line[..from].encode_utf16().count() as u32;
            let end = start + w.form.encode_utf16().count() as u32;
            let over: Vec<&Token> = tokens.iter().filter(|t| t.is_word && t.start < end && t.end > start).collect();
            let phrase = over.iter().find_map(|t| t.expression.as_ref()).filter(|e| e.start == start && e.end == end);
            let has = over.iter().any(|t| t.entry_ids.is_some());
            found += u32::from(has);
            let own_form = key(&w.form);
            // Listed under itself: a contraction, a pronoun or an article.
            let closed = w.lemmas.len() > 1 || w.tags.iter().all(|t| matches!(t.as_str(), "PRON" | "DET"));
            let is = |s: &str| {
                let ours = key(s);
                w.lemmas.iter().any(|l| same_lemma(lang, l, &ours)) || (closed && ours == own_form)
            };
            let lemma_ok = phrase.is_some_and(|e| is(&e.lemma))
                || over.iter().any(|t| {
                    let own = t.lemma.as_deref().unwrap_or(&t.text);
                    let whole = w.lemmas.len() > 1 || (t.start <= start && t.end >= end);
                    whole && (is(own) || t.parts.iter().flatten().any(|p| p.lemma.as_deref().is_some_and(is)))
                });
            let pos_ok = has && over.iter().any(|t| t.pos.as_deref().is_some_and(|p| w.tags.iter().any(|g| same_pos(g, p))));
            lemma_right += u32::from(lemma_ok);
            pos_right += u32::from(pos_ok && lemma_ok);
            // An entry of its own of the right kind, whatever the treebank derives it from.
            own_right += u32::from(pos_ok && (lemma_ok || over.iter().any(|t| t.start == start && t.end == end && t.lemma.as_deref().is_some_and(|l| key(l) == own_form))));
            if !(lemma_ok && pos_ok) {
                let ours: Vec<String> = over.iter().map(|t| format!("{}/{}", t.lemma.as_deref().unwrap_or("-"), t.pos.as_deref().unwrap_or("?"))).collect();
                *wrong.entry(format!("{}\t{}/{}\t{}", w.form.to_lowercase(), w.lemmas.join("+"), w.tags.join("+"), ours.join(" "))).or_default() += 1;
            }
        }
    }
    let share = |n: u32| f64::from(n) * 100.0 / f64::from(all.max(1));
    println!("{lang}: {all} words, in the dictionary {:.1} %, dictionary form {:.1} %, and part of speech {:.1} %, or an entry of its own {:.1} %", share(found), share(lemma_right), share(pos_right), share(own_right));
    let mut wrong: Vec<(String, u32)> = wrong.into_iter().collect();
    wrong.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (what, n) in wrong.iter().take(errors) {
        println!("  {n}\t{what}");
    }
    Ok(())
}
