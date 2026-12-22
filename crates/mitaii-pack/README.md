# mitaii-pack

Builds mitaii's language packs from openly licensed data, and prepares them for publishing.

```sh
bun run packs                      # all packs: cargo run --release -p mitaii-pack
bun run packs -- de zh             # only these
cargo run --release -p mitaii-pack -- release --base <url>   # release files, see below
cargo run --release -p mitaii-pack --example peek -- packages/extension/public/packs/de Haus
```

Downloads are cached in `data/raw/` (about 800 MB, half of it unpacked JMdict JSON); packs are written to
`packages/extension/public/packs/<lang>/`, where development builds pick them up. `--raw <dir>`
and `--out <dir>` change both. Downloading and unpacking use `curl` and `unzip`.

## What a pack holds

| File | What it is |
| --- | --- |
| `dictionary.pack` | Entries (English meanings, readings, forms, parts of speech, noun gender and plural, **frequency rank**) and the index of written forms. Format: `crates/mitaii-core/src/pack.rs`. |
| `dictionary.json` | A copy of the manifest stored inside the pack: version, sources with their licences and credits, tokeniser files, gloss files. |
| `glosses-<lang>.pack` | Meanings in another language, one file per language. A pack in the same format whose entry *n* holds the senses of the main pack's entry *n* (empty when the source has none). The extension downloads only the learner's language. |
| `tokenizer/` | Japanese and Chinese only: Lindera's dictionary files and their licence notice, `NOTICE.txt`. |

Frequency ranks (`Entry.freq`, 1 = most common, serialized as `freq`) come from wordfreq's
"large" lists. German headwords are matched case-folded (wordfreq lists `strasse` for
*Straße*); Chinese by Simplified headword, then Traditional; Japanese by any written form, and by
its kana only for words usually written in kana. Pack format 2 added the rank; format 1 packs
still read.

## Sources

Every source is listed with its licence in `src/licenses.rs`, which writes the credits into each
manifest; the extension's About screen shows them. The licence audit is in
[docs/data-licences.md](../../docs/data-licences.md).

| Pack | Data | Downloaded from |
| --- | --- | --- |
| de | English Wiktionary (kaikki.org) | `kaikki.org/dictionary/German/kaikki.org-dictionary-German.jsonl.gz` |
| de | German Wiktionary (kaikki.org): German definitions, translations into 13 languages, missing noun gender/plural/genitive | `kaikki.org/dewiktionary/Deutsch/kaikki.org-dictionary-Deutsch.jsonl.gz` |
| ja | JMdict via jmdict-simplified, English plus the German, French, Russian, Spanish, Dutch, Hungarian, Swedish and Slovenian editions | the latest `scriptin/jmdict-simplified` GitHub release |
| ja | mecab-ipadic, built by Lindera | `lindera/lindera` release `v7.4.2` |
| zh | CC-CEDICT | `mdbg.net` export |
| zh | HanDeDict (German meanings) | `handedict.zydeo.net/api/export/download` |
| zh | CFDICT (French meanings) | `chine.in/assets/cfdict/cfdict.u8` (no longer updated since 2024-12-14) |
| zh | mecab-jieba, built by Lindera | `lindera/lindera` release `v7.4.2` |
| all | wordfreq `large_<lang>` lists | `rspeer/wordfreq` tag `v3.2` |
| es, fr, ru, ko, ar, th | English Wiktionary (kaikki.org), with its inflection tables | `kaikki.org/dictionary/<Language>/…` |
| es, fr, ru, ko, ar, th | Universal Dependencies treebanks r2.16, for counts only (W62; the list is in `src/usage.rs`) | `github.com/UniversalDependencies/UD_<Language>-<Name>` |
| th | Thai National Corpus word counts, from PyThaiNLP (CC0) | `PyThaiNLP/pythainlp` |
| it, pt, pl, uk, el, nl, sv, tr, he, fa, hi, ur, id, vi, lo, km, my, bo | English Wiktionary (kaikki.org); for all but the last four Universal Dependencies r2.17, for counts only (W75) | as above |
| yue | CC-Canto, Cantonese readings for CC-CEDICT, CC-CEDICT, rime-cantonese (W75) | `cantonese.org`, `mdbg.net`, `rime/rime-cantonese` |

Built only when named (`cargo run --release -p mitaii-pack -- it yue`). Our own corrections, one line each, are in
`data/fixes/<lang>.tsv` ([how](data/fixes/README.md)); the build says when a source has caught up with one.

## Reproducing a build

The output depends only on the files in `data/raw/`. Pinned: wordfreq (`v3.2`) and Lindera
(`7.4.2`, must match the engine's `lindera` crate). The dictionaries are fetched at their latest
version the first time and then kept: to rebuild exactly, keep `data/raw/`; to update, delete the
files you want fetched again. Each pack's version is the source's date or release plus a hash of
the contents, the files beside `dictionary.pack` included, so any change gives a new version and installed copies are
replaced.

JMdict's licence asks apps to update its data regularly; rebuild and publish the packs at least
monthly.

Sizes (December 2026 build):

| | before (format 1) | now |
| --- | --- | --- |
| de `dictionary.pack` | 10.2 MB | 10.4 MB |
| ja `dictionary.pack` | 25.8 MB | 26.0 MB |
| zh `dictionary.pack` | 11.8 MB | 12.1 MB |
| gloss files | — | de 18.3 MB (14 languages), ja 30.2 MB (8), zh 5.1 MB (2); 0.6–7.6 MB each |
| tokenisers | ja 47.5 MB, zh 51.4 MB | unchanged |
| everything in `public/packs` | 147 MB | 201 MB |

Installed, a learner has one pack and at most one or two gloss files: German 10.4 MB (+ 0.6–6.8 MB),
Japanese 73.5 MB (+ 1.4–7.6 MB), Chinese 63.5 MB (+ 2.3–2.8 MB). Published packs are
gzip-compressed, so the download is about a third of that:

| | installed | download (gzip -9) | gloss files, installed → download |
| --- | --- | --- | --- |
| de | 10.4 MB | 5.1 MB | 18.3 → 5.8 MB in all (14 files, 0.1–2.7 MB each) |
| ja | 73.5 MB | 23.6 MB | 30.2 → 9.8 MB in all (8 files, 0.2–3.3 MB each) |
| zh | 63.5 MB | 21.5 MB | 5.1 → 1.9 MB in all (2 files, 0.8–1.1 MB each) |
| everything | 201 MB | 67.7 MB (52 files) | |

Since wave 13 (W75) the tokenisers hold only what mitaii reads: Japanese is 26.2 MB to download without other meaning
files, Chinese 16.3 MB. The languages from Wiktionary (download): it 7.0, pl 6.7, pt 5.0, nl 4.2, uk 2.9, sv 2.8, el 2.6,
id 2.0, tr, he and vi 1.6, hi 1.4, fa 1.0, ur 0.8, km and my 0.5, lo and bo 0.1 MB; yue 6.1 MB.

## Publishing packs (PLAT-17)

The store build ships without packs; the extension downloads them from the packs repository's
GitHub Pages site, which the repository's `Pages mirror` workflow fills from each published
release (release files send no CORS headers, so an extension could only fetch them with host
access to github.com; GitHub Pages allows cross-origin downloads, so no permission is needed).
One command builds, checks and publishes them:

```sh
bun run packs:publish -- --repo <owner>/<name>              # build, check, publish
bun run packs:publish -- --repo <owner>/<name> --dry-run    # the same, printing the gh calls instead
```

Options: `--skip-build` uses the packs already in `packages/extension/public/packs`; `--date
YYYY-MM-DD` names the release (default: today, UTC); `de ja zh` publish only some languages (the
index then lists only those, so publish all three normally). Needs the GitHub CLI (`gh`) signed
in with write access to the repository, or `GH_TOKEN` set; cargo for the build; `curl` and
`unzip` for the sources.

### How a publish is laid out

- **`packs-<date>`**: a release with every pack file (`<lang>--<path>`, gzip-compressed as
  `.gz` where that helps), `LICENSES.md` and a copy of `packs.json`. Its description is
  `RELEASE_NOTES.md`: the packs, their sizes and every dataset's licence and credit. Each
  publish makes a new one; a second on the same day is `packs-<date>.2`.
- **`packs-index`**: a release that holds only `packs.json`, replaced on every publish. The index
  names the dated release that holds the files, and lists every file's size and SHA-256 before
  compression, plus the size of the download.
- **GitHub Pages** (`https://<owner>.github.io/<name>/`): where the extension looks
  (`packs.json` at the top). Publishing a dated release runs the packs repository's
  `.github/workflows/pages.yml`, which copies that release to `<tag>/` and writes `packs.json`
  with its `base` pointing there. Run that workflow by hand to mirror again what `packs-index`
  names. The run the release starts is refused (the `github-pages` environment deploys only from
  `main`), so the script also starts one by hand on `main` (`gh workflow run pages.yml`). Pages must be on with "GitHub Actions" as its source.

Neither is ever marked "latest", so the packs can share a repository with the app's own releases
without either taking the other's place. The script uploads the dated release as a draft, checks
every file arrived with the right size, publishes it, and only then replaces the index: a run
that fails part-way leaves learners on the previous packs. While `packs.json` is replaced
(`gh release upload --clobber` deletes, then uploads) the index is missing for a moment;
extensions that ask then simply try again later.

`mitaii-pack release --base <url> [--dist <dir>]` alone writes the release files to `dist/packs/`
(`packs.json`, `LICENSES.md`, `RELEASE_NOTES.md` and the pack files); the script runs it.

Index format 2 (compressed files) is read by this version of the extension; an extension that
only reads format 1 tells the learner to update instead of downloading files it cannot unpack.
Compression is gzip because it is what `DecompressionStream` reads in both Chromium (80+) and
Firefox (113+); Brotli is missing from Chromium and zstd from both (**Documented**: MDN browser
compatibility data, December 2026).

### Step by step, for the owner

1. **Create the packs repository** (once). Public, because the extension downloads from it
   without signing in; with a README, because a release needs a commit to tag. Suggested name:
   `mitaii-packs`.
   ```sh
   gh repo create <owner>/mitaii-packs --public --add-readme \
     --description "Language packs for mitaii: dictionaries built from openly licensed data"
   ```
   (It can also be the code repository itself once that is public; the tags `packs-*` keep
   apart from app releases.)
2. **Publish** (first time, and whenever you want fresh data):
   ```sh
   bun run packs:publish -- --repo <owner>/mitaii-packs --dry-run   # look first
   bun run packs:publish -- --repo <owner>/mitaii-packs
   ```
   It takes a few minutes to build (longer the first time, when the sources are downloaded:
   about 450 MB) and uploads about 68 MB. At the end it checks that the published index
   answers.
3. **Build the extension against it**: set `WXT_PACK_REPO=<owner>/mitaii-packs` when building,
   e.g. `WXT_PACK_REPO=<owner>/mitaii-packs MITAII_STORE_BUILD=1 bun run build`, or put the line
   `WXT_PACK_REPO=<owner>/mitaii-packs` in `packages/extension/.env` (it is not a secret). Without
   it the build points at a placeholder repository, `mitaii-app/mitaii-packs`, and downloads fail
   ("The download failed (error 404)"). The setting is read in
   `packages/extension/lib/packs/config.ts`.
4. **Every month**, publish again (JMdict's licence asks apps to keep its data up to date). To
   fetch the newest sources, delete `data/raw/` (or the files you want refreshed) first, then run
   step 2. Installed extensions check the index once a day and update themselves. Or let GitHub
   do it: the workflow `.github/workflows/packs.yml` (in the code repository) runs on the 2nd of
   every month and on demand ("Run workflow", with a dry-run option). To turn it on, in the code
   repository's settings add
   - the variable `PACKS_REPO` = `<owner>/mitaii-packs`, and
   - the secret `PACKS_TOKEN`: a fine-grained personal access token with access to only the
     packs repository and "Contents: read and write" (not needed when the packs live in the code
     repository itself). Fine-grained tokens expire; renew it before it does (at most a year).

   GitHub stops scheduled workflows in repositories with no activity for 60 days; re-enable it
   from the Actions tab if that happens.

Old releases can stay: an installed pack keeps the files it downloaded. To save space, delete
dated releases older than a few months (`gh release delete packs-<date> --repo … --cleanup-tag`),
never the one `packs-index` points at.
