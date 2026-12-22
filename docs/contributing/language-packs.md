# Adding a language

A language pack is one binary dictionary with its index (and, for Japanese and Chinese, a tokeniser). Packs are built
by `crates/mitaii-pack` from openly licensed data and published apart from the extension, so a new or better
dictionary needs no new version of mitaii. What a pack holds: [crates/mitaii-pack](../../crates/mitaii-pack/README.md).

## Build one

Any language with a dictionary on [kaikki.org](https://kaikki.org/dictionary/) (the English Wiktionary as data) is one
line in `WIKI_LANGUAGES` (`crates/mitaii-pack/src/wiktionary.rs`): its code, its name there, and whether
[wordfreq](https://github.com/rspeer/wordfreq) has a large list, a small one or none. Add its name to
`crates/mitaii-pack/src/release.rs` too, then:

```sh
cargo run --release -p mitaii-pack -- fi                                  # downloads, then builds
cargo run --release -p mitaii-pack --example peek -- packages/extension/public/packs/fi talo
```

In the extension, add the language to `LANGUAGES` in `packages/extension/lib/protocol.ts` and, for right-to-left or
unspaced scripts, look for `he` or `th` in `lib/` to see where that matters.

A source other than Wiktionary gets a file of its own (`cantonese.rs` is the shortest).

## Licences

Only data that may be passed on and combined with AGPL code goes into a pack: public domain, CC0, CC BY, CC BY-SA, or
a permissive software licence. Nothing non-commercial and nothing whose terms are unclear. Read the licence at the source itself, add it
with its credit to `src/licenses.rs`, which puts it into every pack and the About page, and write down in
[data-licences.md](../data-licences.md) what you read and where.

Treebanks and corpora that only allow research may be used to measure a pack, never to build it.

## Check it

Words found is not enough: look at whether each word leads to the right entry.

```sh
# Against sentences people have labelled (universaldependencies.org), with the most frequent mistakes
cargo run --release -p mitaii-core --example udscore -- fi fi_tdt-ud-test.conllu --errors 40
# How the sentences in a file are read, one on each line
cargo run --release -p mitaii-core --example analyse -- fi lines.txt --gloss
```

What the language needs beyond the dictionary goes into the engine, `crates/mitaii-core/src/lang/`:

- which spellings are the same word: `normalize.rs`;
- Latin letters over the words: `romanize.rs`, by a published standard;
- words that are written together, or not separated at all: `more.rs`, or a file of its own (`tr.rs`, `he.rs`, `ko.rs`);
  a language gets the full treatment (forms, choosing between words written alike) once `more::covers`,
  `mitaii-pack`'s `word_facts.rs` and `lang/support.rs` name it;
- what an ending means: codes in the engine, words in `packages/extension/lib/i18n/en/grammar.ts`.

Then record a hundred real sentences, so that later changes to the engine show what they change:

```sh
MITAII_REGRESS_RECORD=1 cargo test -p mitaii-core --test regression
```

(`crates/mitaii-core/tests/regression.rs` explains the files. Sentences come from Tatoeba, with their authors' names.)

Last, say honestly what works. The support note a learner sees (`lib/onboarding/tiers.ts`, texts in
`lib/i18n/en/tiers.ts`) names what is missing, from what you measured.

## Try it before it is published

A development build uses the packs in `packages/extension/public/packs/`. To try the download as well, write release
files and serve them from any web server that allows cross-origin requests:

```sh
cargo run --release -p mitaii-pack -- release --base "" fi                # writes dist/packs/
cd packages/extension
MITAII_STORE_BUILD=1 WXT_PACK_INDEX=http://127.0.0.1:8080/packs.json bunx wxt build
```

Publishing itself is done by the maintainers (`bun run packs:publish`).

## Correcting an entry

Correct it at the source: Wiktionary, JMdict and CC-CEDICT all take corrections, and the next build of the pack brings
it to mitaii. Until then, a line in `crates/mitaii-pack/data/fixes/<lang>.tsv` does the same (format in the
[README](../../crates/mitaii-pack/data/fixes/README.md) there). "Report a mistake" in a word's panel writes that line
into the report, so usually it only has to be checked and copied. The build says when a line is no longer needed.
