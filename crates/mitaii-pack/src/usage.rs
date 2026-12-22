//! W62 (LANG-68): how running text uses the words that are written alike.
//!
//! "a" is a Spanish preposition and the name of a letter, "fue" is of *ser*
//! and of *ir*, "est" is French for "is" and for "east". A dictionary cannot
//! say which is meant; sentences whose words people have labelled can. The
//! Universal Dependencies treebanks give two small tables, kept in the
//! pack's grammar part: for each ambiguous written form, how often it was
//! which entry, and for each part of speech, which one tends to follow it.
//! The engine weighs the two (`mitaii_core::lang::context`).
//!
//! Only counts go into the pack, never the sentences. Treebanks whose terms
//! rule out commercial use (Russian SynTagRus, Arabic PADT) are not used.

use crate::sources::{Paths, Result, fetch};
use mitaii_core::dict::{Entry, Source};
use mitaii_core::grammar::Order;
use mitaii_core::lang::normalize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;

struct Treebank {
    /// "Spanish-GSD".
    name: &'static str,
    file: &'static str,
    release: &'static str,
    license: &'static str,
    license_url: &'static str,
    credit: &'static str,
}

const BY_SA_4: (&str, &str) = ("CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/");
const BY_SA_3: (&str, &str) = ("CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0/");
const BY_4: (&str, &str) = ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/");

const fn bank(name: &'static str, file: &'static str, release: &'static str, license: (&'static str, &'static str), credit: &'static str) -> Treebank {
    Treebank { name, file, release, license: license.0, license_url: license.1, credit }
}

fn treebanks(code: &str) -> &'static [Treebank] {
    match code {
        "es" => const { &[
            bank("Spanish-AnCora", "es_ancora-ud-train.conllu", "r2.16", BY_4, "The AnCora corpus by M. A. Martí, M. Taulé, L. Màrquez and M. Bertran (Universitat de Barcelona), converted to Universal Dependencies by H. Martínez Alonso, D. Zeman and others"),
            bank("Spanish-GSD", "es_gsd-ud-train.conllu", "r2.16", BY_SA_4, "UD Spanish GSD: R. McDonald, J. Nivre and others (Google Universal Dependency Treebanks), M. Ballesteros, H. Martínez Alonso and others"),
        ] },
        "fr" => const { &[
            bank("French-GSD", "fr_gsd-ud-train.conllu", "r2.16", BY_SA_4, "UD French GSD: B. Guillaume, M.-C. de Marneffe, G. Perrier and others"),
            bank("French-ParisStories", "fr_parisstories-ud-train.conllu", "r2.16", BY_SA_4, "UD French ParisStories: S. Kahane, B. Caron, K. Gerdes, E. Strickland and others"),
            bank("French-Rhapsodie", "fr_rhapsodie-ud-train.conllu", "r2.16", BY_SA_4, "UD French Rhapsodie: the Rhapsodie project, K. Gerdes, S. Kahane and others"),
        ] },
        "ru" => const { &[
            bank("Russian-GSD", "ru_gsd-ud-train.conllu", "r2.16", BY_SA_4, "UD Russian GSD: R. McDonald, V. Nikolaev, O. Lyashevskaya and others"),
            bank("Russian-Taiga", "ru_taiga-ud-train-a.conllu", "r2.16", BY_SA_4, "UD Russian Taiga: O. Lyashevskaya, O. Rudina, N. Vlasova, A. Zhuravleva and others"),
        ] },
        "ko" => const { &[
            bank("Korean-Kaist", "ko_kaist-ud-train.conllu", "r2.16", BY_SA_4, "UD Korean Kaist: J. Chun, N.-R. Han, J. D. Hwang and J. D. Choi, from the KAIST Tree-Tagging Corpus"),
            bank("Korean-GSD", "ko_gsd-ud-train.conllu", "r2.16", BY_SA_4, "UD Korean GSD: J. Chun, N.-R. Han, J. D. Hwang and J. D. Choi, from the Google Universal Dependency Treebanks"),
            bank("Korean-KSL", "ko_ksl-ud-train.conllu", "r2.16", BY_SA_4, "UD Korean KSL: H. Sung, G.-H. Shin and others"),
        ] },
        "ar" => const { &[bank("Arabic-PUD", "ar_pud-ud-test.conllu", "r2.16", BY_SA_3, "UD Arabic PUD: the Parallel Universal Dependencies treebanks of the CoNLL 2017 shared task")] },
        "th" => const { &[bank("Thai-TUD", "th_tud-ud-train.conllu", "r2.17", BY_SA_4, "UD Thai TUD: P. Sriwirote, W. Q. Leong, C. Polpanumas, W. C. Tjhi and A. T. Rutherford")] },
        // W75 (LANG-62). Left out for their terms (no commercial use): Italian ISDT, VIT and ParTUT, Polish PDB and
        // LFG, Ukrainian IU, Greek GDT, Hebrew HTB, Turkish IMST, Hindi HDTB, Urdu UDTB, Portuguese CINTIL.
        "it" => const { &[
            bank("Italian-PUD", "it_pud-ud-test.conllu", "r2.17", BY_SA_3, "UD Italian PUD: the Parallel Universal Dependencies treebanks of the CoNLL 2017 shared task; H. Uszkoreit, V. Macketanz, M. Simi, M. Sanguinetti, D. Zeman and others"),
            bank("Italian-MarkIT", "it_markit-ud-train.conllu", "r2.17", BY_4, "UD Italian MarkIT: T. Paccosi, A. Palmero Aprosio and S. Tonelli"),
            bank("Italian-Valico", "it_valico-ud-test.conllu", "r2.17", BY_SA_4, "UD Italian Valico: E. Di Nuovo, M. Sanguinetti, C. Bosco and A. Mazzei"),
        ] },
        "pt" => const { &[
            bank("Portuguese-Bosque", "pt_bosque-ud-train.conllu", "r2.17", BY_SA_4, "UD Portuguese Bosque: A. Rademaker, C. Freitas, E. de Souza, E. Bick, V. de Paiva and others"),
            bank("Portuguese-Porttinari", "pt_porttinari-ud-train.conllu", "r2.17", BY_4, "UD Portuguese Porttinari: M. S. Duran, L. Lopes, M. das Graças Volpe Nunes and T. A. S. Pardo"),
        ] },
        "pl" => const { &[
            bank("Polish-PUD", "pl_pud-ud-test.conllu", "r2.17", BY_SA_4, "UD Polish PUD: A. Wróblewska"),
            bank("Polish-MPDT", "pl_mpdt-ud-train.conllu", "r2.17", BY_SA_4, "UD Polish MPDT: K. Tomaszek, A. Wróblewska and A. Wieczorek"),
        ] },
        "uk" => const { &[bank("Ukrainian-ParlaMint", "uk_parlamint-ud-train.conllu", "r2.17", BY_SA_4, "UD Ukrainian ParlaMint: M. Shvedova and A. Lukashevskyi")] },
        "el" => const { &[bank("Greek-GUD", "el_gud-ud-train.conllu", "r2.17", BY_SA_4, "UD Greek GUD: S. Markantonatou, S. Bompolas, V. Stamou and S. Vak")] },
        "tr" => const { &[bank("Turkish-BOUN", "tr_boun-ud-train.conllu", "r2.17", BY_SA_4, "UD Turkish BOUN: B. Marşan, F. Akkurt, U. Türk, F. Atmaca, Ş. B. Özateş, G. Berk, S. T. Bedir, A. Köksal, B. Öztürk Başaran, T. Güngör and A. Özgür")] },
        "he" => const { &[
            bank("Hebrew-IAHLTwiki", "he_iahltwiki-ud-train.conllu", "r2.17", BY_SA_4, "UD Hebrew IAHLTwiki: A. Zeldes, A. Algom, N. Ordan, Y. Ben Moshe and S. Wigderson"),
            bank("Hebrew-IAHLTknesset", "he_iahltknesset-ud-train.conllu", "r2.17", BY_SA_4, "UD Hebrew IAHLTknesset: A. Zeldes, A. Algom, N. Ordan, Y. Ben Moshe, N. Howell, S. Wigderson and others"),
        ] },
        "fa" => const { &[bank("Persian-PerDT", "fa_perdt-ud-train.conllu", "r2.17", BY_SA_4, "UD Persian PerDT: M. S. Rasooli, P. Safari, A. Moloodi and A. Nourian")] },
        "vi" => const { &[bank("Vietnamese-VTB", "vi_vtb-ud-train.conllu", "r2.17", BY_SA_4, "UD Vietnamese VTB: Nguyễn Thị Lương, Hà Mỹ Linh, Lê Hồng Phương and Nguyễn Thị Minh Huyền")] },
        "nl" => const { &[bank("Dutch-Alpino", "nl_alpino-ud-train.conllu", "r2.17", BY_SA_4, "UD Dutch Alpino: D. Zeman, Z. Žabokrtský, G. Bouma and G. van Noord, from the Alpino treebank")] },
        "sv" => const { &[bank("Swedish-Talbanken", "sv_talbanken-ud-train.conllu", "r2.17", BY_SA_4, "UD Swedish Talbanken: J. Nivre, A. Smith and V. Norrman")] },
        "hi" => const { &[bank("Hindi-PUD", "hi_pud-ud-test.conllu", "r2.17", BY_SA_3, "UD Hindi PUD: the Parallel Universal Dependencies treebanks of the CoNLL 2017 shared task; H. Uszkoreit, V. Macketanz, E. Banerjee, P. Nainwani, D. Zeman and others")] },
        "id" => const { &[
            bank("Indonesian-GSD", "id_gsd-ud-train.conllu", "r2.17", BY_SA_4, "UD Indonesian GSD: R. McDonald, J. Nivre, D. Zeman, S. D. Larasati and I. Alfina"),
            bank("Indonesian-CSUI", "id_csui-ud-train.conllu", "r2.17", BY_SA_4, "UD Indonesian CSUI: I. Alfina, J. N. Arwidarasti, M. Y. Hanifmuti, A. Dinakaramani, R. Manurung, F. Rashel and A. Luthfi"),
        ] },
        _ => &[],
    }
}

/// W75: the dictionary form of a treebank's lemma, where the treebank writes a
/// stem: Persian رفت for رفتن, Turkish *git* for *gitmek*.
pub fn dictionary_form(code: &str, lemma: &str, upos: &str) -> String {
    let verb = matches!(upos, "VERB" | "AUX");
    match code {
        "fa" if verb => match lemma {
            "است" => "بودن".into(),
            "بایست" => "باید".into(),
            _ if lemma.ends_with(['ت', 'د']) => format!("{lemma}ن"),
            _ => lemma.to_owned(),
        },
        "tr" if verb && !matches!(lemma, "değil" | "var" | "yok" | "mi" | "ait") => {
            let back = lemma.chars().rev().find(|c| "aıoueiöü".contains(*c)).is_some_and(|c| "aıou".contains(c));
            format!("{lemma}{}", if back { "mak" } else { "mek" })
        }
        "nl" if lemma == "het" && upos == "DET" => "de".into(),
        _ => lemma.to_owned(),
    }
}

/// The credits of the treebanks used for `code`, one source for each licence.
pub fn sources(code: &str) -> Vec<Source> {
    treebanks(code)
        .iter()
        .map(|t| Source {
            name: format!("Universal Dependencies: UD_{}", t.name),
            license: t.license.into(),
            license_url: Some(t.license_url.into()),
            url: format!("https://github.com/UniversalDependencies/UD_{}", t.name),
            version: Some(t.release.into()),
            used_for: Some("Counts of how text uses words that are written alike (which word, which part of speech follows which); no sentences are included".into()),
            attribution: Some(t.credit.into()),
        })
        .collect()
}

pub fn files(code: &str, paths: &Paths) -> Result<Vec<PathBuf>> {
    treebanks(code)
        .iter()
        .map(|t| {
            fetch(
                paths,
                t.file,
                &format!("https://raw.githubusercontent.com/UniversalDependencies/UD_{}/{}/{}", t.name, t.release, t.file),
            )
        })
        .collect()
}

/// The pack's parts of speech a treebank's tag may stand for, the likeliest first.
fn pos_for(upos: &str, article: bool) -> &'static [&'static str] {
    match upos {
        "NOUN" => &["noun", "name", "counter"],
        "PROPN" => &["name", "noun"],
        "VERB" => &["verb", "adj"],
        "AUX" => &["verb", "adj", "particle"],
        "ADJ" => &["adj", "verb", "det", "noun", "num"],
        "ADV" => &["adv", "particle", "conj", "pron", "adj", "prep", "noun"],
        "PRON" => &["pron", "det", "particle"],
        "DET" if article => &["article", "det", "pron", "prep"],
        "DET" => &["det", "pron", "adj", "article", "num"],
        "ADP" => &["prep", "particle", "conj", "adv", "verb"],
        "CCONJ" => &["conj", "adv", "particle"],
        "SCONJ" => &["conj", "particle", "adv", "pron", "prep"],
        "NUM" => &["num", "det", "noun"],
        "INTJ" => &["intj", "particle", "adv"],
        "PART" => &["particle", "adv", "conj", "intj"],
        "PUNCT" => &["punct"],
        _ => &[],
    }
}

/// The tags of the order table; the first stands for a sentence's start.
const TAGS: &[&str] = &[
    "", "noun", "name", "verb", "adj", "adv", "pron", "det", "article", "prep", "conj", "num", "intj", "particle",
    "counter", "phrase", "punct",
];

/// A verb's dictionary form from a Korean treebank's lemma: "합창+하+는" with
/// the tags "NNG+XSV+ETM" is 합창하다, "부리+지" is 부리다, "학교+에서" is 학교.
fn korean_lemma(lemma: &str, xpos: &str) -> Option<(String, bool)> {
    let pieces: Vec<&str> = lemma.split('+').collect();
    let tags: Vec<&str> = xpos.split('+').collect();
    if pieces.len() != tags.len() {
        return None;
    }
    let predicate = |t: &str| matches!(t, "VV" | "VA" | "VX" | "VCN" | "pvg" | "pvd" | "paa" | "pad" | "px");
    let makes_verb = |t: &str| matches!(t, "XSV" | "XSA" | "xsvn" | "xsvv" | "xsva" | "xsmn" | "xsms" | "xsm" | "xsv");
    if predicate(tags[0]) {
        return Some((format!("{}다", pieces[0]), true));
    }
    if tags.len() > 1 && makes_verb(tags[1]) {
        return Some((format!("{}{}다", pieces[0], pieces[1]), true));
    }
    Some((pieces[0].to_owned(), false))
}

/// Korean words by how often the treebanks use them. The Korean word list is
/// one of pieces: a verb's stem stands in it without 다, and 하, 가 and 이 are
/// mostly endings and particles, not the nouns written alike. So verbs,
/// adjectives and words of one syllable take their rank from here.
pub fn korean_ranks(files: &[PathBuf]) -> Result<HashMap<(String, char), u32>> {
    let mut counts: HashMap<(String, char), u32> = HashMap::new();
    for file in files {
        for line in BufReader::new(std::fs::File::open(file)?).lines() {
            let line = line?;
            let columns: Vec<&str> = line.split('\t').collect();
            let [_, _, lemma, _, xpos, ..] = columns[..] else { continue };
            let Some((word, predicate)) = korean_lemma(lemma, xpos) else { continue };
            let kind = match (predicate, xpos.split('+').next().unwrap_or("")) {
                (true, "VA" | "paa" | "pad") => 'a',
                (true, _) => 'v',
                _ => 'n',
            };
            *counts.entry((word, kind)).or_default() += 1;
        }
    }
    let mut list: Vec<((String, char), u32)> = counts.into_iter().filter(|(_, n)| *n > 1).collect();
    list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(list.into_iter().enumerate().map(|(i, (w, _))| (w, i as u32 + 1)).collect())
}

/// What the treebanks say about `entries`: the usage lists and the order table.
pub fn count(code: &str, files: &[PathBuf], entries: &[Entry], marks: impl Fn(usize) -> Option<String>) -> Result<(Vec<(String, Vec<(u32, u8)>)>, Order)> {
    let mut by_key: HashMap<&str, Vec<u32>> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        for k in &e.keys {
            by_key.entry(k.as_str()).or_default().push(i as u32);
        }
    }
    let mut uses: HashMap<String, HashMap<u32, u32>> = HashMap::new();
    let n = TAGS.len();
    let mut follows = vec![0u64; n * n];
    let tag = |t: &str| TAGS.iter().position(|x| *x == t);
    for file in files {
        let mut previous = 0usize;
        let mut inside = 0usize;
        for line in BufReader::new(std::fs::File::open(file)?).lines() {
            let line = line?;
            if line.is_empty() {
                previous = 0;
                inside = 0;
                continue;
            }
            if line.starts_with('#') {
                continue;
            }
            let columns: Vec<&str> = line.split('\t').collect();
            let [id, form, lemma, upos, xpos, feats, ..] = columns[..] else { continue };
            if let Some((_, to)) = id.split_once('-') {
                // "del" = "de" + "el": the parts are not words of the text.
                inside = to.parse().unwrap_or(0);
                continue;
            }
            let Ok(number) = id.parse::<usize>() else { continue };
            let key = normalize::key(code, form);
            let wanted = pos_for(upos, feats.contains("PronType=Art") || (code == "fr" && feats.contains("Definite=")));
            // Arabic مثل, كل and بعد are nouns in the dictionary, prepositions in the treebank.
            let wanted = if code == "ar" && upos == "ADP" { &["prep", "particle", "noun", "adv"][..] } else { wanted };
            let part = number <= inside;
            let mut found = None;
            if let Some(ids) = by_key.get(key.as_str())
                && !part
            {
                let (lemma, predicate) = match code {
                    "ko" => match korean_lemma(lemma, xpos) {
                        Some((l, p)) => (l, Some(p)),
                        None => (lemma.to_owned(), None),
                    },
                    _ => (dictionary_form(code, lemma, upos), None), // W75
                };
                let lemma_key = normalize::key(code, &lemma);
                let same = |i: u32| normalize::key(code, &entries[i as usize].headword) == lemma_key;
                let is = |i: u32, p: &str| entries[i as usize].first_pos() == p;
                let list: Vec<&'static str> = match predicate {
                    Some(true) => vec!["verb", "adj"],
                    _ => wanted.to_vec(),
                };
                found = list
                    .iter()
                    .find_map(|p| {
                        let mut all = ids.iter().copied().filter(|i| same(*i) && is(*i, p));
                        let first = all.clone().next();
                        // Words apart only by their marks: the treebank's lemma may have them.
                        all.find(|i| marks(*i as usize).is_some_and(|m| m == lemma)).or(first)
                    })
                    .or_else(|| if lemma == "_" || lemma.is_empty() || matches!(code, "es" | "fr") || (crate::wiktionary::wave13(code) && matches!(upos, "DET" | "PRON" | "ADP" | "CCONJ" | "SCONJ" | "PART" | "AUX" | "ADV")) { list.iter().find_map(|p| ids.iter().copied().find(|i| is(*i, p))) } else { None });
                if let Some(i) = found
                    && ids.len() > 1
                {
                    *uses.entry(key.clone()).or_default().entry(i).or_default() += 1;
                }
            }
            // Korean words with their particles are not in the index; the short
            // ones are the ones that can be read in several ways.
            if code == "ko"
                && found.is_none()
                && key.chars().count() <= 3
                && let Some((lemma, predicate)) = korean_lemma(lemma, xpos)
            {
                let list: &[&str] = if predicate { &["verb", "adj"] } else { wanted };
                let ids = by_key.get(lemma.as_str()).map_or(&[][..], Vec::as_slice);
                found = list.iter().find_map(|p| ids.iter().copied().find(|i| entries[*i as usize].headword == lemma && entries[*i as usize].first_pos() == *p));
                if let Some(i) = found {
                    *uses.entry(key.clone()).or_default().entry(i).or_default() += 1;
                }
            }
            let now = found
                .and_then(|i| tag(entries[i as usize].first_pos()))
                .or_else(|| wanted.first().and_then(|p| tag(p)));
            if let Some(now) = now {
                follows[previous * n + now] += 1;
                previous = now;
            }
        }
    }
    let mut usage: Vec<(String, Vec<(u32, u8)>)> = uses
        .into_iter()
        .filter(|(_, counts)| code != "ko" || counts.values().sum::<u32>() > 2)
        .map(|(form, counts)| {
            let total: u32 = counts.values().sum();
            // A form seen once or twice says little: its share is held back.
            let weight = |c: u32| f64::from(c) / (f64::from(total) + 1.0);
            let mut list: Vec<(u32, u32)> = counts.into_iter().collect();
            list.sort_by_key(|(i, c)| (std::cmp::Reverse(*c), *i));
            (form, list.into_iter().take(6).map(|(i, c)| (i, (weight(c) * 255.0).round().clamp(1.0, 255.0) as u8)).collect())
        })
        .collect();
    usage.sort();
    let order = if files.is_empty() { Order::default() } else { order(&follows) };
    Ok((usage, order))
}

/// The cost of one tag after another against the tag on its own: below 128
/// the pair is likelier than chance, above it rarer (in tenths of a nat).
fn order(follows: &[u64]) -> Order {
    let n = TAGS.len();
    let total: f64 = follows.iter().sum::<u64>() as f64 + 1.0;
    let mut costs = Vec::with_capacity(n * n);
    for a in 0..n {
        let after: f64 = follows[a * n..(a + 1) * n].iter().sum::<u64>() as f64;
        for b in 0..n {
            let alone: f64 = ((0..n).map(|x| follows[x * n + b]).sum::<u64>() as f64 + 1.0) / total;
            // Smoothed toward no preference with the weight of twenty words.
            let pair = (follows[a * n + b] as f64 + 20.0 * alone) / (after + 20.0);
            costs.push((128.0 - 10.0 * (pair / alone).ln()).round().clamp(0.0, 255.0) as u8);
        }
    }
    Order { tags: TAGS.iter().map(|t| t.to_string()).collect(), costs }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(headword: &str, pos: &str, keys: &[&str]) -> Entry {
        Entry { headword: headword.into(), pos: vec![pos.into()], keys: keys.iter().map(|k| k.to_string()).collect(), ..Default::default() }
    }

    #[test]
    fn counts_which_word_a_written_form_was() {
        let dir = std::env::temp_dir().join(format!("mitaii-usage-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("t.conllu");
        let row = |id: &str, form: &str, lemma: &str, pos: &str| format!("{id}\t{form}\t{lemma}\t{pos}\t_\t_\t0\t_\t_\t_\n");
        let sentence = [row("1", "Fue", "ir", "VERB"), row("2", "a", "a", "ADP"), row("3-4", "del", "_", "_"), row("3", "de", "de", "ADP"), row("4", "el", "el", "DET"), "\n".into()].concat();
        let other = [row("1", "fue", "ser", "AUX"), "\n".into()].concat();
        std::fs::write(&file, format!("# text\n{}{}", sentence.repeat(30), other.repeat(10))).unwrap();
        let entries = [entry("ser", "verb", &["ser", "fue"]), entry("ir", "verb", &["ir", "fue"]), entry("a", "noun", &["a"]), entry("a", "prep", &["a"]), entry("de", "prep", &["de"]), entry("de", "noun", &["de"])];
        let (usage, order) = count("es", std::slice::from_ref(&file), &entries, |_| None).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let fue = &usage.iter().find(|(f, _)| f == "fue").unwrap().1;
        assert_eq!(fue.iter().map(|(i, _)| *i).collect::<Vec<_>>(), [1, 0]);
        assert_eq!(usage.iter().find(|(f, _)| f == "a").unwrap().1[0].0, 3);
        // Parts of a contraction are not words of the text.
        assert!(!usage.iter().any(|(f, _)| f == "de"));
        let at = |t: &str| order.tag(t).unwrap();
        let cost = |a: usize, b: usize| order.costs[a * TAGS.len() + b];
        assert!(cost(at("verb"), at("prep")) < 128 && cost(at("verb"), at("noun")) >= 128);
    }

    #[test]
    fn reads_korean_treebank_lemmas() {
        assert_eq!(korean_lemma("합창+하+는", "NNG+XSV+ETM"), Some(("합창하다".into(), true)));
        assert_eq!(korean_lemma("부리+지", "pvg+ecx"), Some(("부리다".into(), true)));
        assert_eq!(korean_lemma("학교+에서", "NNG+JKB"), Some(("학교".into(), false)));
    }
}
