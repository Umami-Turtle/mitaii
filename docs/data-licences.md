# Bundled data: licences and attribution

The audit for DICT-04, LEGAL-02 and LEGAL-03 (December 2026). Every dataset mitaii ships or
downloads into a language pack is listed here with its terms, what we must do to meet them, and
how we do it. The credits themselves live in `crates/mitaii-pack/src/licenses.rs`, are written
into each pack's manifest (inside `dictionary.pack` and in `dictionary.json`), and are shown on
the extension's **About and licences** screen (`entrypoints/options/sections/About.tsx`).

Status words: **Documented** (read in the source's own licence text, linked), **Assumed** (our
reading, not confirmed by the rights holder).

## In the packs

| Dataset | Version used | Licence | Used for | Pack |
| --- | --- | --- | --- | --- |
| [Wiktionary, English edition](https://en.wiktionary.org/), extracted by [kaikki.org](https://kaikki.org/dictionary/German/) (wiktextract) | download date (2026-12-11) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (Wiktionary text is CC BY-SA and GFDL) | German entries, English meanings, forms, gender, IPA | de |
| [Wiktionary, German edition](https://de.wiktionary.org/), extracted by [kaikki.org](https://kaikki.org/dewiktionary/Deutsch/) | download date (2026-12-14) | CC BY-SA 4.0 | German definitions (monolingual), translations into 13 languages, missing noun gender/plural/genitive | de |
| [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project) (EDRDG), JSON by [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) | JMdict 2026-12-07 (jmdict-simplified 3.6.2) | [EDRDG licence](https://www.edrdg.org/edrdg/licence.html): CC BY-SA 4.0 plus conditions | Japanese entries; meanings in English, German, French, Russian, Spanish, Dutch, Hungarian, Swedish, Slovenian | ja |
| [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) (EDRDG), JSON by [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) | KANJIDIC2 2026-12-07 (jmdict-simplified 3.6.2, release `3.6.2+20261208010459`, pinned with its SHA-256) | [EDRDG licence](https://www.edrdg.org/edrdg/licence.html): CC BY-SA 4.0 plus conditions | Kanji: meanings in English, French, Spanish, Portuguese; on and kun readings; stroke count; school grade; old JLPT level; newspaper frequency rank (DICT-04) | ja |
| [JMnedict](https://www.edrdg.org/enamdict/enamdict_doc.html) (EDRDG), JSON by [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) | JMnedict of release `3.6.2+20261208010459` (the KANJIDIC pin, with its own SHA-256) | [EDRDG licence](https://www.edrdg.org/edrdg/licence.html): CC BY-SA 4.0 plus conditions | Japanese person and place names, only forms in wordfreq's list (61,109), so names are drawn plain and still looked up (LANG-38, W37) | ja |
| [mecab-ipadic](https://sourceforge.net/projects/mecab/) 2.7.0-20070801 (NAIST, ICOT), built by [Lindera](https://github.com/lindera/lindera) 7.4.2 | 2.7.0 | NAIST/ICOT licence (free redistribution, notice must accompany) | Splitting Japanese into words | ja |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (MDBG) | 2026-12-11 | CC BY-SA 4.0 | Chinese entries, English meanings, pinyin | zh |
| [HanDeDict](https://handedict.zydeo.net/) (Zydeo community) | 2026-12-14 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | German meanings for Chinese words | zh |
| [CFDICT](https://chine.in/mandarin/dictionnaire/CFDICT/) (Chine Informations) | 2024-12-14 (final) | CC BY-SA 3.0 | French meanings for Chinese words | zh |
| mecab-jieba 0.1.3, built by Lindera 7.4.2, from [jieba](https://github.com/fxsjy/jieba), CC-CEDICT and UD Chinese GSD | 0.1.3 | MIT (jieba, mecab-jieba); CC BY-SA 4.0 (CC-CEDICT, UD Chinese GSD/GSDSimp) | Splitting Chinese into words | zh |
| [wordfreq](https://github.com/rspeer/wordfreq) `large_de`, `large_ja`, `large_zh` | v3.2 (data of 3.0, 2021) | CC BY-SA 4.0, with source credits (below) | Frequency rank of each entry | all |
| [Wiktionary, English edition](https://en.wiktionary.org/), extracted by kaikki.org: the [Spanish](https://kaikki.org/dictionary/Spanish/), [French](https://kaikki.org/dictionary/French/), [Russian](https://kaikki.org/dictionary/Russian/), [Korean](https://kaikki.org/dictionary/Korean/), [Arabic](https://kaikki.org/dictionary/Arabic/) and [Thai](https://kaikki.org/dictionary/Thai/) words (W56, LANG-03; any other kaikki.org language builds the same way) | download date (the day the pack is built) | CC BY-SA 4.0 (Wiktionary text is CC BY-SA and GFDL) | Entries, English meanings, parts of speech, inflected forms (the index of forms), old and other spellings, IPA, Wiktionary's romanisation (Arabic, Thai), Commons recording names; since wave 12 also the inflection tables (what form each form is, stress and vowel marks), gender, aspect, root, hanja, classifiers and compound parts (W62) | es, fr, ru, ko, ar, th |
| [Universal Dependencies](https://universaldependencies.org/) r2.16 treebanks (W62): UD_Spanish-AnCora (CC BY 4.0), UD_Spanish-GSD, UD_French-GSD, -ParisStories, -Rhapsodie, UD_Russian-GSD, -Taiga, UD_Korean-Kaist, -GSD, -KSL, UD_Thai-TUD (all CC BY-SA 4.0), UD_Arabic-PUD (CC BY-SA 3.0) | r2.16 | see left | Counts: which word a written form usually is, which part of speech follows which. No sentence is in a pack | es, fr, ru, ko, ar, th |
| Thai National Corpus word counts, from [PyThaiNLP](https://github.com/PyThaiNLP/pythainlp) (W62) | the release pinned in `crates/mitaii-pack/src/wiktionary.rs` | CC0 1.0 | Frequency rank of Thai words | th |
| [wordfreq](https://github.com/rspeer/wordfreq) `large_es`, `large_fr`, `large_ru`, `large_ar`, `small_ko` (W56) | v3.2 | CC BY-SA 4.0, with source credits | Frequency rank (Korean: only the small list exists, so fewer words are ranked, and verbs take their rank from the Korean treebanks; Thai: wordfreq has no list, ranks come from the Thai National Corpus) | es, fr, ru, ar, ko |
| [Wiktionary, English edition](https://en.wiktionary.org/): `{{ja-pron\|acc=}}` of the pages in the nakadaka and complex Tōkyō accent categories (MediaWiki API, `mitaii-pack fetch-pitch`), and the pitch-accent categories (“Japanese terms with Heiban/Atamadaka/Odaka/Nakadaka pitch accent (Tōkyō)”) of the kaikki.org Japanese extract (W57, LANG-34) | pages read 2026-12-21; download date of `kaikki-ja.jsonl.gz` | CC BY-SA 4.0 | Pitch accent of Japanese words (`accent` fact): the page's number, else heiban 0, atamadaka 1, odaka = morae, nakadaka only where it fixes the number (three morae → 2) | ja |
| [KanjiVG](https://kanjivg.tagaini.net/) (Ulrich Apel and contributors) (W57, LANG-35/55) | release 20260714 (`kanjivg-20260714.xml.gz`) | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | Stroke order and parts of Japanese characters (`strokes.json`) | ja |
| [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (Shaunak Kishore) `graphics.txt` and `dictionary.txt` (W57, LANG-55) | master at the download date | `graphics.txt`: [Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/english/ARPHICPL.TXT) (strokes from Arphic's AR PL fonts); `dictionary.txt`: [LGPL 3.0 or later](https://www.gnu.org/licenses/lgpl-3.0.html) | Stroke order (medians), parts and etymology hints of Chinese characters (`strokes.json`) | zh |
| Wiktionary, English edition, extracted by [kaikki.org](https://kaikki.org/dictionary/): Italian, Portuguese, Polish, Ukrainian, Greek, Dutch, Swedish, Turkish, Hebrew, Persian, Hindi, Urdu, Indonesian, Vietnamese, Lao, Khmer, Burmese, Tibetan (W75, LANG-62) | 2026-12-22 | CC BY-SA 4.0 | As for Spanish above | it, pt, pl, uk, el, nl, sv, tr, he, fa, hi, ur, id, vi, lo, km, my, bo |
| Universal Dependencies r2.17 treebanks (W75; the list with authors and licences is in `crates/mitaii-pack/src/usage.rs`) | r2.17 | CC BY 4.0, CC BY-SA 3.0 or 4.0, each as its own README says | Counts only, as above | the same, where one exists |
| [CC-Canto](https://cantonese.org/download.html) and the Cantonese readings for CC-CEDICT (Pleco Software) (W75, LANG-57) | 2017-02-02; 2015-09-23 | CC BY-SA 3.0 | Cantonese words, English meanings, Jyutping | yue |
| [rime-cantonese](https://github.com/rime/rime-cantonese) (W75, LANG-57) | the commit pinned in `cantonese.rs` | CC BY 4.0 (its maps file, under the ODbL, is not used) | How common words are, readings of characters | yue |
| CC-CEDICT (MDBG) | the build's date | CC BY-SA 4.0 | Entries and meanings for words with a Cantonese reading | yue |

## What each licence asks, and how we meet it

- **CC BY-SA (3.0 and 4.0)** — Wiktionary, JMdict, CC-CEDICT, HanDeDict, CFDICT, wordfreq,
  UD Chinese GSD. *Documented.* Credit the authors, link the licence, say that the data was
  changed, and share adaptations under the same licence. Each source's credit, licence and link
  are in the pack manifest and on the About screen; the packs are adaptations (reformatted,
  selected, merged) and are themselves shared under CC BY-SA 4.0. CC BY-SA 3.0 material
  (HanDeDict, CFDICT) is kept in its own gloss files and may be adapted under "a later version
  of this licence" (3.0 §4(b)), so 4.0 is compatible. The data is separate from mitaii's
  AGPL-3.0 code: a pack is an aggregate the code reads, not part of the program.
- **EDRDG (JMdict)** — *Documented* ([licence](https://www.edrdg.org/edrdg/licence.html)): an
  app must acknowledge the use and source of the files on a separate screen reachable from a menu
  ("About", "Sources"), with links to the licence; and **must have a procedure for regular
  updating** from the latest versions ("failure to keep the versions up-to-date is a violation").
  We show the EDRDG's sample acknowledgement on the About screen; downloaded packs check the
  release index daily and update themselves, so meeting the update rule needs packs to be rebuilt
  and published regularly (monthly; see `crates/mitaii-pack/README.md`). Bundled builds update
  with each extension release.
- **EDRDG (KANJIDIC2)** — *Documented* ([licence](https://www.edrdg.org/edrdg/licence.html), section 2
  lists KANJIDIC2; [sample acknowledgements](https://www.edrdg.org/edrdg/sample.html);
  [KANJIDIC project page](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project)): the same terms as
  JMdict (CC BY-SA 4.0, acknowledgement on a separate About/Sources screen with links to the licence
  and the project page, regular updates). The credit in the manifest (`KANJIDIC_CREDIT` in `licenses.rs`) is
  adapted from the EDRDG's sample for software packages, in our words: "This package uses the
  KANJIDIC2 dictionary file. This file is the property of the Electronic Dictionary Research and
  Development Group, and is used in conformance with the Group's licence", with both links, and names the contributors the project page credits for the fields we
  use: French meanings by Alain Thierion; Spanish meanings compiled by Francisco Gutierrez and
  provided by Gabriel Sanroman; frequency ranks from Alexandre Girardi's analysis of the Mainichi
  Shimbun. No credit for the Portuguese meanings was found. Licence section 8 lists material other
  contributors keep the copyright of: of those we use none (no SKIP codes, which Jack Halpern shares
  under CC BY-NC-SA 4.0, a non-commercial licence; no Four Corner, Spahn/Hadamitzky, De Roo,
  Morohashi, pinyin or Korean data). The pinned release is updated by hand: the pack build prints a
  note when jmdict-simplified has a newer one, and the monthly rebuild should move the pin then
  (`RELEASE` and `SHA256` in `crates/mitaii-pack/src/kanjidic.rs`).
  **Open question for the owner:** licence section 6 says translations into other languages in the
  EDRDG files may be separately copyrighted and that distributors "should obtain approval from the
  holders" of those translations. The page ties this to JMdict's translations; it does not say
  whether it covers KANJIDIC's French, Spanish and Portuguese meanings. *Assumed:* they are shared
  on the same terms as the rest of KANJIDIC2, as the packs already assume for JMdict's other
  languages. If that is wrong, dropping `MEANING_LANGS` in `kanjidic.rs` removes them (English stays).
- **EDRDG (JMnedict)** — *Documented* ([JMnedict page](https://www.edrdg.org/enamdict/enamdict_doc.html):
  free use with acknowledgement under the Group's [licence](https://www.edrdg.org/edrdg/licence.html)):
  the same terms as JMdict and KANJIDIC2. The manifest carries the EDRDG's
  sample wording for publications (`JMNEDICT_CREDIT` in `licenses.rs`), linking the EDRDG and the
  JMnedict page; the About screen shows it from the manifest. Only English name translations are
  used. Its pin moves with KANJIDIC's (`RELEASE` in `kanjidic.rs`, `SHA256` in `names.rs`).
- **CFDICT** — *Documented* (its page and file header): the official site (https://chine.in) must
  be mentioned in the application and on its presentation pages. It is credited in the manifest
  and on the About screen; **the owner should also name it on the store listing and website**
  once the Chinese pack offers French.
- **wordfreq** — *Documented* (its README, "License"): data under CC BY-SA 4.0; credit Google
  Books Ngrams, the Leeds Internet Corpus, Wikipedia, ParaCrawl, OPUS OpenSubtitles 2018 /
  OpenSubtitles, and the SUBTLEX authors (Brysbaert et al.; SUBTLEX-CH and -DE are among the
  inputs for Chinese and German), keeping it clear that SUBTLEX is freely available data. All of
  these are named in the wordfreq credit. wordfreq asks that its data not be stripped of its
  credits (the reason it gives for not offering a CSV); our packs keep only ranks and carry the
  credit inside the pack file. *Assumed*: storing ranks with an embedded credit meets that wish.
  The raw SUBTLEX lists are **not** redistributable on their own and are not used directly; only
  wordfreq's merged list, which its author distributes with Marc Brysbaert's written permission.
- **mecab-ipadic (NAIST/ICOT)** — *Documented* (Lindera's `NOTICE.txt`): free redistribution
  provided the "NO WARRANTY" section always accompanies the data. The notice is copied into each
  pack's `tokenizer/NOTICE.txt` (also uploaded with the release) and summarised on the About
  screen.
- **MIT (jieba, mecab-jieba)** — the copyright and permission notice must be included: they are
  in `tokenizer/NOTICE.txt` of the Chinese pack.
- **kaikki.org / wiktextract** — asks (does not require) citing Ylonen (LREC 2022) and linking
  kaikki.org; both are in the Wiktionary credits.

## In published releases (PLAT-17)

Downloaded packs are published as GitHub releases (`bun run packs:publish`, see
`crates/mitaii-pack/README.md`). Every release carries the terms with the data, generated from the
same manifests the About screen reads, so they cannot drift apart:

- **`LICENSES.md`**, a file of every dated release: which licence each file is shared under,
  every source's licence (linked), version, use and credit, and each tokeniser's
  `tokenizer/NOTICE.txt` **in full** (the NAIST/ICOT "NO WARRANTY" section and the MIT notices
  must accompany the data; the notice files are also published as pack files).
- **The release notes**: the same credits and licences for every pack, and where the notices are.
- **What stays under what:** `dictionary.pack` and `dictionary.json` are adaptations of CC BY-SA
  data and are shared under **CC BY-SA 4.0**; each gloss file under its own sources' licence, so
  HanDeDict and CFDICT meanings stay **CC BY-SA 3.0**; tokeniser files under their notices
  (NAIST/ICOT; MIT plus CC BY-SA 4.0 for jieba's costs). The CC BY-SA "indicate changes" duty is
  met by saying the files are reformatted, selected and merged, with frequency ranks added.
- **Redistribution check (December 2026):** every dataset in the packs allows redistribution,
  including from a third-party host: CC BY-SA 3.0/4.0 (Wiktionary, CC-CEDICT, HanDeDict, CFDICT,
  wordfreq, UD Chinese GSD) on the attribution and share-alike terms above; the EDRDG licence
  (JMdict) is CC BY-SA 4.0 plus the acknowledgement and regular-update conditions; NAIST/ICOT
  (mecab-ipadic) allows free redistribution with the notice; MIT (jieba) with its notice.
  *Documented* in each licence text linked above. Compression (gzip) changes only the transport,
  not the data. Word recordings (DICT-09) are **not** in the packs: the German and Chinese packs
  keep only Wikimedia Commons file names, taken from Wiktionary (CC BY-SA 4.0), and each
  recording's own licence is shown when it plays.
- **JMdict's update rule:** the workflow `.github/workflows/packs.yml` rebuilds the packs from the
  newest sources and publishes them on the 2nd of every month (once the owner turns it on), and
  installed extensions check the index daily. *Assumed:* monthly is "regular" enough; EDRDG
  publishes JMdict daily but does not name a minimum interval.
- **CFDICT's site mention** (chine.in) is in the credit in both the release notes and
  `LICENSES.md`.

## Pitch accent, stroke order and the Arphic licence (W57)

- **Pitch accent (LANG-34).** Only openly licensed data, all from the English Wiktionary (CC BY-SA
  4.0): the accent numbers of `{{ja-pron|acc=}}` on the pages of the nakadaka and complex accent
  categories, read by `mitaii-pack fetch-pitch` into `data/raw/wiktionary-ja-pitch.tsv` (17,555 pages
  on 2026-12-21), and under them the accent categories of the kaikki.org extract the pack already
  credits, where the category fixes the number. Kanjium and NHK-derived lists stay out (see LANG-34).
  Wiktionary's editors cite published accent dictionaries for many numbers (`acc_ref`); a word's
  accent is a fact, and the compilation used is Wiktionary's own (**Assumed**: no database right is
  taken over). The pack's manifest names the source and the date read.
- **KanjiVG** is CC BY-SA 3.0, compatible with shipping inside a CC BY-SA pack; credited in the
  pack's manifest, `LICENSES.md` and on the character page under the drawing.
- **Make Me a Hanzi** (Chinese strokes): `graphics.txt` is under the Arphic Public License, because
  its strokes come from Arphic's fonts; `dictionary.txt` under the LGPL. The Arphic licence allows
  redistribution with its text but is not GPL-compatible, so the strokes are kept as data in their
  own file (`strokes.json` of the Chinese pack, downloaded with it), never compiled into the
  AGPL code, with the licence named in the file and on the page. **Owner decision:** ship it this
  way, or leave Chinese stroke order out of published packs. **Assumed:** a data file shipped
  beside AGPL code under its own licence is "mere aggregation".

## Romanisation schemes (W56, LANG-11)

The romanisation shown over words is computed by mitaii's own code from published standards; no
data is copied: BGN/PCGN (Russian 1947, Belarusian 1979), the Ukrainian national system (Cabinet of
Ministers resolution 55, 2010), the Bulgarian Streamlined System (transliteration law, 2009), the
Serbian Latin alphabet, the Macedonian official transliteration (2008), ELOT 743 / ISO 843 (Greek),
the Revised Romanization of Korean (2000), and the Georgian national system (2002). Tables of
letters are facts, not creative works (**Assumed**). Where the romanisation comes from the
dictionary (Arabic, Thai, Hebrew, Persian), it is Wiktionary's, under the pack's CC BY-SA 4.0.

## Example sentences beside the packs (W64, SRS-32)

[Tatoeba](https://tatoeba.org/) sentences and translations (weekly exports from downloads.tatoeba.org, read
2026-12-21), chosen for the common words of each language by `scripts/examples.ts` and published as
`examples.json` (sentences, English translations), `examples-<language>.json` (other translations) and
`examples.audio` (recordings) beside a pack.

- **Text:** [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/); sentences Tatoeba marks CC0 are
  marked so in the file. The author of the sentence and of the translation are kept with each and named on
  the card, with a link to the sentence's page. The text is unchanged apart from spaces; choosing it and marking the word is
  the change made. A sentence without an author is left out.
- **Recordings** have the licence each speaker chose, and only those that may be passed on are taken: CC0,
  CC BY and CC BY-SA. Recordings without a licence, and non-commercial ones, are left out. The speaker
  and the licence are named on the card.
- The files are kept apart from `dictionary.pack` (CC BY-SA 4.0) and listed on their own in the release's
  `LICENSES.md`.

## German word pairs and first meanings from Tatoeba (W60, DICT-22, DICT-28, KNOW-15)

[Tatoeba](https://tatoeba.org/)'s German sentences and their English translations (weekly exports), read when the
German pack is built (`crates/mitaii-pack/src/german_depth.rs`).

- **Licence:** [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). *Documented.* The credit is in the
  pack's manifest and on the About screen.
- **What is kept:** which meaning of a word comes first, which of two words written alike is the common one, and
  short pairs of words with their counts ("eine Entscheidung treffen", 170). No sentence is in the pack. That such
  counts are facts about the sentences and no copy of them is our reading (**Assumed**); the credit is given anyway.
- The lists checked by hand (`crates/mitaii-pack/data/german-*.tsv`, `mitaii-core/src/lang/data/german-phrases.txt`)
  are our own work, under the repository's licence.

## Spanish, French, Russian, Korean, Arabic and Thai in depth (W62)

- **Treebank counts.** *Documented:* each treebank's licence is in its own repository and in the pack's manifest.
  A pack keeps shares ("tuviera" is *tener* in all of its uses) and a table of which part of speech follows which.
  That such counts are facts about the texts is our reading (**Assumed**); the credit is given anyway, and the
  packs are CC BY-SA 4.0 as a whole. Treebanks that rule out commercial use (UD_Arabic-PADT, UD_Russian-SynTagRus)
  were left out, which is why Arabic counts come from the small PUD.
- **Test sentences in the repository.** `crates/mitaii-core/tests/regression/*.tsv` holds 3,300 sentences from
  [Tatoeba](https://tatoeba.org/) (weekly export read 2026-12-21, CC BY 2.0 FR). Each line has the sentence's number
  and author; what we add is the analysis beside it. They are test data and in no pack or build.

## Readings of Chinese characters, look-alikes, and recordings of tones (W61)

**Which reading a Chinese character has (LANG-59)** is learned when the Chinese pack is built
(`crates/mitaii-pack/src/polyphones.rs`) from three sources. Only how often characters and words stand together is
kept, as weights; no sentence is in the pack. That such weights are no copy of the sentences is our reading
(**Assumed**); all three are credited in the pack's manifest and on the About screen anyway.

- **CPP** (Chinese Polyphones with Pinyin), published with [g2pM](https://github.com/kakaobrain/g2pM) by Kakao Brain:
  [Apache License 2.0](https://github.com/kakaobrain/g2pM/blob/master/LICENSE); its sentences are from the Chinese
  Wikipedia (CC BY-SA). *Documented.*
- **The English Wiktionary's Chinese examples** with pinyin, through kaikki.org: CC BY-SA 4.0, already a source.
- **Tatoeba's Mandarin sentences with checked pinyin:**
  [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). *Documented.*

**Look-alike characters (DICT-23)** are worked out from the packs' own stroke data (KanjiVG for Japanese, Make Me a
Hanzi for Chinese) and stored in the same separate files, under the same licences.

**Recordings for the tone and pitch drills (LANG-58)** are by speakers of
[Lingua Libre](https://lingualibre.org/) on Wikimedia Commons. mitaii holds a list of words with the file names,
speakers and licences (CC0, CC BY 4.0 or CC BY-SA 4.0, read from each file's own page on 2026-12-22;
`packages/extension/lib/library/tone-words.ts`), not the sounds. They play from Commons when the learner allows
recordings online, with the speaker, the licence and a link to the file's page shown.

## Nineteen more languages (W75)

- **Terms.** *Documented:* each treebank's licence and authors were read in its own README on 2026-12-22, the Cantonese
  sources' terms on their download pages and in the files. The packs are CC BY-SA 4.0 as a whole; CC BY-SA 3.0 allows
  adaptations under a later version.
- **Only for measuring, in no pack:** treebanks that rule out commercial use: Italian ISDT, Polish PDB, Ukrainian IU,
  Greek GDT, Hebrew HTB, Turkish IMST, Hindi HDTB, Urdu UDTB. UD Cantonese-HK (CC BY-SA 4.0) was only measured with too.
- **words.hk** (the largest Cantonese dictionary) is left out: its licence does not allow passing it on this way.
- **The cue words** for Korean look-alikes (`ko_sense.rs`) and the lists in `more.rs`, `he.rs` and `tr.rs` were written
  by hand and are our own work.
- **Test sentences:** `crates/mitaii-core/tests/regression/*.tsv` now has 28 languages, from Tatoeba as before.

## Level word lists and title statistics (W73, ONB-12, DISC-07)

Shipped in the extension as `public/levels/{ja,zh}.json` (190 and 100 KB), made by `scripts/levels.ts`, with
`LICENSES.txt` beside them and credits in Settings → About. The lists as downloaded are not in the repository.

- **HSK 3.0:** [ivankra/hsk30](https://github.com/ivankra/hsk30), MIT (© 2023 Ivan Krasilnikov, © 2021 Shawky, © 2021
  Pleco Inc.): the vocabulary of the standard GF 0025-2021. *Documented:* the repository's `LICENSE`, 2026-12-22.
- **JLPT N5–N1:** the lists of [tanos.co.uk](http://www.tanos.co.uk/jlpt/) by Jonathan Waller. *Documented:* the site's page
  `/jlpt/sharing/` ("Everything on this site (that I'm not selling), is licenced under Creative Commons 'BY'"), read in the
  Internet Archive's copy of 22 January 2021, since the site itself did not answer. The version of the licence is not named;
  4.0 is linked (*Assumed*). Read from the cleaned CSV files of
  [Bluskyo/JLPT_Vocabulary](https://github.com/Bluskyo/JLPT_Vocabulary) (MIT). They are a teacher's reconstruction, not
  official: the Japan Foundation has published no lists since 2010, and the page does not call them official.
- **Jiten** ([jiten.moe](https://jiten.moe)): word counts of Japanese titles, CC BY-SA 4.0, credited where they are shown.
  *Documented* (its public repository, 2026-12-22): learning tools may use the API without a key; no bulk copying. Nothing of it
  is shipped; one title is asked for when the learner presses the button for it, and the counts stay on their device.
- **Not used:** the Goethe-Institut's word lists (all rights reserved), EFLLex and its relatives for other languages (CC
  BY-NC-SA: not possible in something shipped). German and all other languages keep frequency ranks.

## Fonts (W70, UX-12)

- **Atkinson Hyperlegible Next**, variable, Latin and extended Latin (`public/fonts`, 53 KB): SIL Open Font License 1.1,
  © 2020–2024 The Atkinson Hyperlegible Next Project Authors (Braille Institute); from the npm package
  `@fontsource-variable/atkinson-hyperlegible-next` 5.3.1, unchanged, with its licence text beside it. Credit in Settings → About.

## Removed or not used

Nothing that was bundled before this audit had to be removed: every earlier source (Wiktionary
via kaikki, JMdict, CC-CEDICT, Lindera's IPADIC and jieba dictionaries) is redistributable. The
manifests previously said "see NOTICE in the Lindera release" for the tokenisers without shipping
the notice; the notice now ships with them.

Not bundled, by decision (LEGAL-03; user import only, e.g. through Yomitan dictionaries):

- **SUBTLEX** lists (DE, CH, US…): academic-use downloads without a redistribution grant.
- **JPDB** frequency data and **BCCWJ** lists (NINJAL): no redistribution licence.
- **Leipzig Corpora Collection** word lists: considered for German frequency; their terms of use
  differ between corpora and were not clear enough to bundle; wordfreq covers the need.
