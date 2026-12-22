//! Who made each dataset the packs are built from, the terms it is shared
//! under, and the credit those terms ask for. These records are written into
//! every pack's manifest, and the extension's "About and licences" screen
//! shows them.
//!
//! Every dataset here may be redistributed; see `docs/data-licences.md` for
//! the audit, including what was left out and why.

use mitaii_core::dict::Source;

const CC_BY_SA_4: &str = "https://creativecommons.org/licenses/by-sa/4.0/";
const CC_BY_SA_3: &str = "https://creativecommons.org/licenses/by-sa/3.0/";

fn source(name: &str, license: &str, license_url: &str, url: &str, used_for: &str) -> Source {
    Source {
        name: name.into(),
        license: license.into(),
        license_url: Some(license_url.into()),
        url: url.into(),
        used_for: Some(used_for.into()),
        ..Default::default()
    }
}

fn with(mut source: Source, version: Option<String>, attribution: &str) -> Source {
    source.version = version;
    if !attribution.is_empty() {
        source.attribution = Some(attribution.into());
    }
    source
}

const WIKTEXTRACT: &str = "Extracted with wiktextract by kaikki.org. Tatu Ylonen: Wiktextract: \
Wiktionary as Machine-Readable Structured Data, Proceedings of the 13th Conference on Language \
Resources and Evaluation (LREC), pp. 1317–1325, Marseille, 2022.";

pub fn english_wiktionary(version: Option<String>) -> Source {
    with(
        source(
            "Wiktionary (English edition), extracted by kaikki.org",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://kaikki.org/dictionary/German/",
            "German words: English meanings, word forms, gender, pronunciation, and the names of Wikimedia Commons recordings of them",
        ),
        version,
        &format!("Wiktionary contributors, https://en.wiktionary.org/. {WIKTEXTRACT}"),
    )
}

pub fn german_wiktionary(version: Option<String>) -> Source {
    with(
        source(
            "Wiktionary (German edition), extracted by kaikki.org",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://kaikki.org/dewiktionary/Deutsch/",
            "German words: definitions in German, translations into other languages, and noun gender and plurals missing from the English edition",
        ),
        version,
        &format!("Wiktionary contributors, https://de.wiktionary.org/. {WIKTEXTRACT}"),
    )
}

/// The Chinese words of the English Wiktionary: only the names of their
/// Mandarin recordings on Wikimedia Commons are kept (DICT-09). Each
/// recording has its own licence, which the extension shows when it plays.
pub fn chinese_wiktionary_audio(version: Option<String>) -> Source {
    with(
        source(
            "Wiktionary (English edition), extracted by kaikki.org",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://kaikki.org/dictionary/Chinese/",
            "Chinese words: the names of Wikimedia Commons recordings of them (each recording's own licence is shown when it plays), and measure words for nouns",
        ),
        version,
        &format!("Wiktionary contributors, https://en.wiktionary.org/. {WIKTEXTRACT}"),
    )
}

pub const JMDICT_CREDIT: &str = "This publication has included material from the JMdict \
(EDICT, etc.) dictionary files in accordance with the licence provisions of the Electronic \
Dictionaries Research Group. See https://www.edrdg.org/ and \
https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project.";

pub fn jmdict(version: Option<String>, used_for: &str) -> Source {
    let mut s = with(
        source(
            "JMdict, by the Electronic Dictionary Research and Development Group (EDRDG), in the jmdict-simplified edition",
            "CC BY-SA 4.0 (EDRDG licence)",
            "https://www.edrdg.org/edrdg/licence.html",
            "https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project",
            used_for,
        ),
        version,
        JMDICT_CREDIT,
    );
    s.attribution = Some(format!(
        "{JMDICT_CREDIT} Converted to JSON by jmdict-simplified, https://github.com/scriptin/jmdict-simplified."
    ));
    s
}

/// The acknowledgement the EDRDG licence asks for (its sample for software
/// packages, https://www.edrdg.org/edrdg/sample.html), for KANJIDIC2.
pub const KANJIDIC_CREDIT: &str = "This package uses the KANJIDIC2 dictionary file. This file is \
the property of the Electronic Dictionary Research and Development Group, and is used in conformance \
with the Group's licence (https://www.edrdg.org/edrdg/licence.html). See \
https://www.edrdg.org/wiki/index.php/KANJIDIC_Project. French meanings by Alain Thierion; Spanish \
meanings compiled by Francisco Gutierrez and provided by Gabriel Sanroman; frequency ranks from an \
analysis of Mainichi Shimbun texts by Alexandre Girardi.";

pub fn kanjidic(version: Option<String>) -> Source {
    let mut s = with(
        source(
            "KANJIDIC2, by the Electronic Dictionary Research and Development Group (EDRDG), in the jmdict-simplified edition",
            "CC BY-SA 4.0 (EDRDG licence)",
            "https://www.edrdg.org/edrdg/licence.html",
            "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project",
            "Kanji: meanings (English, French, Spanish, Portuguese), on and kun readings, stroke count, school grade, JLPT level and frequency",
        ),
        version,
        KANJIDIC_CREDIT,
    );
    s.attribution = Some(format!(
        "{KANJIDIC_CREDIT} Converted to JSON by jmdict-simplified, https://github.com/scriptin/jmdict-simplified."
    ));
    s
}

/// JMnedict, the EDRDG's dictionary of Japanese names (LANG-38), under the
/// same licence and credit as JMdict.
pub fn jmnedict(version: Option<String>) -> Source {
    let mut s = with(
        source(
            "JMnedict, by the Electronic Dictionary Research and Development Group (EDRDG), in the jmdict-simplified edition",
            "CC BY-SA 4.0 (EDRDG licence)",
            "https://www.edrdg.org/edrdg/licence.html",
            "https://www.edrdg.org/enamdict/enamdict_doc.html",
            "Japanese names of people and places: recognising them in subtitles, their readings and romanised forms",
        ),
        version,
        JMNEDICT_CREDIT,
    );
    s.attribution = Some(format!(
        "{JMNEDICT_CREDIT} Converted to JSON by jmdict-simplified, https://github.com/scriptin/jmdict-simplified."
    ));
    s
}

/// The acknowledgement the EDRDG licence asks for, for JMnedict.
pub const JMNEDICT_CREDIT: &str = "This publication has included material from the JMnedict \
dictionary file in accordance with the licence provisions of the Electronic Dictionaries Research \
Group. See https://www.edrdg.org/ and https://www.edrdg.org/enamdict/enamdict_doc.html.";

pub fn cc_cedict(version: Option<String>) -> Source {
    with(
        source(
            "CC-CEDICT, published by MDBG",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://www.mdbg.net/chinese/dictionary?page=cc-cedict",
            "Chinese words: English meanings, pinyin and Traditional characters",
        ),
        version,
        "CC-CEDICT, a continuation of the CEDICT project started by Paul Denisowski, published by MDBG, https://www.mdbg.net/.",
    )
}

const PLECO: &str = "Copyright (c) 2015-17 Pleco Inc., https://cccanto.org/.";

/// W75 (LANG-57). Terms read 2026-12-22 on <https://cantonese.org/download.html> and in the file.
pub fn cc_canto() -> Source {
    with(
        source("CC-Canto, by Pleco", "CC BY-SA 3.0", CC_BY_SA_3, "https://cccanto.org/", "Cantonese words: Jyutping and English meanings"),
        Some("2017-02-02".into()),
        PLECO,
    )
}

/// W75 (LANG-57). Terms as for [`cc_canto`].
pub fn cedict_cantonese_readings() -> Source {
    with(
        source("Cantonese readings for CC-CEDICT, by Pleco", "CC BY-SA 3.0", CC_BY_SA_3, "https://cccanto.org/", "Jyutping of the words Cantonese shares with Mandarin"),
        Some("2015-09-23".into()),
        PLECO,
    )
}

/// W75 (LANG-57). Terms read 2026-12-22 in the project's README and LICENSE-CC-BY; its ODbL file (maps) is not used.
pub fn rime_cantonese(version: &str) -> Source {
    with(
        source(
            "rime-cantonese, by the Cantonese Computational Linguistics Infrastructure Development Workgroup",
            "CC BY 4.0",
            "https://creativecommons.org/licenses/by/4.0/",
            "https://github.com/rime/rime-cantonese",
            "How common Cantonese words are, and the usual reading of a character",
        ),
        Some(version.into()),
        "CanCLID, https://github.com/CanCLID.",
    )
}

pub fn handedict(version: Option<String>) -> Source {
    with(
        source(
            "HanDeDict, a community Chinese–German dictionary, published by Gábor L Ugray (Zydeo)",
            "CC BY-SA 3.0",
            CC_BY_SA_3,
            "https://handedict.zydeo.net/",
            "Chinese words: German meanings",
        ),
        version,
        "HanDeDict, originally created with the support of the Chinesisch-Deutsche Gesellschaft e.V. Hamburg, led by Dr. Michael Klaus Engel and Jan Hefti; maintained by its community at https://handedict.zydeo.net/.",
    )
}

pub fn cfdict(version: Option<String>) -> Source {
    with(
        source(
            "CFDICT, a free Chinese–French dictionary by Chine Informations",
            "CC BY-SA 3.0",
            CC_BY_SA_3,
            "https://chine.in/mandarin/dictionnaire/CFDICT/",
            "Chinese words: French meanings",
        ),
        version,
        "CFDICT by David Houstin and contributors, Chine Informations, https://chine.in.",
    )
}

pub fn ipadic() -> Source {
    with(
        source(
            "mecab-ipadic 2.7.0-20070801 (NAIST), as built by Lindera",
            "NAIST/ICOT licence (free redistribution with its notice)",
            "https://github.com/lindera/lindera/blob/main/lindera-ipadic/NOTICE.txt",
            "https://github.com/lindera/lindera",
            "Japanese: splitting sentences into words",
        ),
        Some(format!("Lindera {}", crate::sources::LINDERA)),
        "Copyright Nara Institute of Science and Technology (NAIST); a large portion of the entries originate from ICOT Free Software. Provided without any warranty; the full notice, including its NO WARRANTY section, is in tokenizer/NOTICE.txt in this pack.",
    )
}

pub fn jieba() -> Source {
    with(
        source(
            "mecab-jieba 0.1.3, as built by Lindera (from jieba, CC-CEDICT and UD Chinese GSD)",
            "MIT (jieba, mecab-jieba); CC BY-SA 4.0 (CC-CEDICT, UD Chinese GSD)",
            "https://github.com/lindera/lindera/blob/main/lindera-jieba/NOTICE.txt",
            "https://github.com/lindera/lindera",
            "Chinese: splitting sentences into words",
        ),
        Some(format!("Lindera {}", crate::sources::LINDERA)),
        "Copyright (c) 2026 Lindera; jieba copyright (c) 2013 Sun Junyi; word costs trained on UD Chinese GSD and GSDSimp. The full notices are in tokenizer/NOTICE.txt in this pack.",
    )
}

pub fn wordfreq() -> Source {
    with(
        source(
            "wordfreq, by Robyn Speer and contributors",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://github.com/rspeer/wordfreq",
            "How common each word is (frequency rank)",
        ),
        Some(crate::frequency::WORDFREQ.into()),
        "wordfreq data, https://github.com/rspeer/wordfreq (Robyn Speer, 2022). It contains data from \
Google Books Ngrams (http://books.google.com/ngrams), the Leeds Internet Corpus, Wikipedia, ParaCrawl, \
OPUS OpenSubtitles 2018 (http://opus.nlpl.eu/OpenSubtitles.php, originating from \
http://www.opensubtitles.org/), and the SUBTLEX word lists SUBTLEX-CH and SUBTLEX-DE by Marc Brysbaert \
et al. (Cai & Brysbaert 2010, PLoS ONE 5(6): e10729; Brysbaert et al. 2011, Experimental Psychology \
58: 412–424), which are freely available at http://crr.ugent.be/programs-data/subtitle-frequencies. \
mitaii keeps only each word's rank.",
    )
}

// ------------------------------------------------------------------- W57

/// Japanese pitch accents read from the English Wiktionary's pronunciation
/// sections (LANG-34, `pitch.rs`).
pub fn wiktionary_pitch(version: Option<String>) -> Source {
    with(
        source(
            "Wiktionary (English edition), Japanese pronunciation sections",
            "CC BY-SA 4.0",
            CC_BY_SA_4,
            "https://en.wiktionary.org/wiki/Category:Japanese_terms_by_their_pitch_accent_(T%C5%8Dky%C5%8D)",
            "Japanese words: pitch accent (Tōkyō)",
        ),
        version,
        "Wiktionary contributors, https://en.wiktionary.org/. Read from the pages' ja-pron templates through the MediaWiki API.",
    )
}

/// KanjiVG: stroke order and parts of kanji, in the Japanese pack's `strokes.json` (LANG-35).
pub fn kanjivg(version: Option<String>) -> Source {
    with(
        source(
            "KanjiVG, by Ulrich Apel and contributors",
            "CC BY-SA 3.0",
            CC_BY_SA_3,
            "https://kanjivg.tagaini.net/",
            "Kanji: stroke order and the parts each is built from",
        ),
        version,
        "KanjiVG, Copyright (C) 2009-2026 Ulrich Apel, https://kanjivg.tagaini.net/, under the Creative Commons Attribution-Share Alike 3.0 licence. Stroke paths rounded to one decimal.",
    )
}

/// Make Me a Hanzi: stroke order (Arphic Public License) and parts and hints
/// (LGPL 3.0 or later), in the Chinese pack's `strokes.json` (LANG-55).
pub fn makemeahanzi() -> Source {
    with(
        source(
            "Make Me a Hanzi, by Shaunak Kishore, from Arphic Technology's fonts, Unihan and CJKlib",
            "Arphic Public License (stroke order); LGPL 3.0 or later (parts, hints)",
            "http://ftp.gnu.org/non-gnu/chinese-fonts-truetype/LICENSE",
            "https://github.com/skishore/makemeahanzi",
            "Chinese characters: stroke order, the parts each is built from, and how it came to be",
        ),
        None,
        "Stroke data derived from Arphic PL KaitiM GB and Arphic PL UKai, (c) Arphic Technology Co., Ltd., under the Arphic Public License; decompositions and hints derived from Unihan and CJKlib under the GNU LGPL 3.0 or later. Make Me a Hanzi, https://github.com/skishore/makemeahanzi. Kept in its own file, strokes.json; only the stroke centre lines are used.",
    )
}

// ------------------------------------------------------------------- W61

/// CPP, the dataset behind g2pM: which reading a Chinese character has among
/// which neighbours (LANG-59, `polyphones.rs`).
pub fn cpp() -> Source {
    with(
        source(
            "CPP (Chinese Polyphones with Pinyin), published with g2pM by Kyubyong Park and Seanie Lee (Kakao Brain)",
            "Apache License 2.0; the sentences are from the Chinese Wikipedia (CC BY-SA)",
            "https://github.com/kakaobrain/g2pM/blob/master/LICENSE",
            "https://github.com/kakaobrain/g2pM",
            "Chinese: choosing the reading of a character with several from the words around it",
        ),
        None,
        "Learned from the CPP dataset, Copyright 2020 Kakao Brain, with sentences by the contributors of the Chinese Wikipedia, https://zh.wikipedia.org/, and from example sentences with pinyin by the contributors of the English Wiktionary, https://en.wiktionary.org/ (CC BY-SA 4.0, through https://kaikki.org/). Only how often characters stand together is kept, no sentence.",
    )
}

/// W61 (LANG-59): Mandarin sentences whose pinyin members checked.
pub fn tatoeba_pinyin() -> Source {
    with(
        source(
            "Tatoeba (Mandarin sentences with checked pinyin)",
            "CC BY 2.0 FR",
            "https://creativecommons.org/licenses/by/2.0/fr/",
            "https://tatoeba.org",
            "Chinese: choosing the reading of a character with several from the words around it",
        ),
        None,
        "Learned from Mandarin sentences and pinyin by the members of Tatoeba, https://tatoeba.org. Only how often characters and words stand together is kept, no sentence.",
    )
}

// ------------------------------------------------------------------- W60

/// Tatoeba's German sentences and their English translations: which meaning
/// of a word is usual and which words go together (`german_depth.rs`).
pub fn tatoeba_pairs(version: Option<String>) -> Source {
    with(
        source(
            "Tatoeba, German sentences with English translations",
            "CC BY 2.0 FR",
            "https://creativecommons.org/licenses/by/2.0/fr/",
            "https://tatoeba.org/",
            "German words: which meaning comes first, and which words are often used together",
        ),
        version,
        "Tatoeba contributors, https://tatoeba.org/. Counted from the weekly export; short word pairs and their counts are kept, no sentence.",
    )
}
