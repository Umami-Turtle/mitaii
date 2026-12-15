# Vendored espeak-ng (German only)

`espeak-ng.js` and `espeak-ng-data.bin` are generated from the npm package
[`@echogarden/espeak-ng-emscripten`](https://github.com/echogarden-project/espeak-ng-emscripten)
0.3.5. That package is an emscripten build of [espeak-ng](https://github.com/espeak-ng/espeak-ng),
licensed under GPL-3.0, which can be combined with mitaii's AGPL-3.0.

The package's 24 MB data file holds every language. `make-espeak.mjs` keeps only:

- the shared tables `phontab`, `phonindex`, `phondata` and `intonations`;
- the German dictionary and voice.

It also rewrites the loader's file list to match. To regenerate both files, run this from
`packages/extension` after `bun install`:

```sh
node lib/tts/vendor/make-espeak.mjs
```

To support another Piper `espeak` voice, add its language to `LANGUAGES` in the script.

The source code for these files is the upstream repositories linked above, at the version
pinned in `package.json` (a devDependency).

# Japanese pitch accents (`ja-accent.txt`)

The Piper Japanese voice (`ja_JP-hi_fi_captain-medium`) reads pitch-accent marks
(`lib/tts/openjtalk-phonemes.ts`). The ja language pack has no accent data, so `ja-accent.txt` lists
the accent type of JMdict's common words (about 10,400 accented words, 265 KB; a word that is not
listed is said flat, the commonest type). The background fetches it the first time that voice
speaks.

- **Accents:** the NAIST Japanese Dictionary as packaged for OpenJTalk
  (`open_jtalk_dic_utf_8-1.11`), read through [pyopenjtalk](https://github.com/r9y9/pyopenjtalk)
  0.4.1 (MIT). Copyright (c) 2009, Nara Institute of Science and Technology, Japan, and (c)
  2011-2017, The UniDic Consortium; both BSD-3-Clause. The licence asks for its notice and
  disclaimer with every copy: they are at the top of `ja-accent.txt`, copied from the dictionary's
  `COPYING` file.
- **Word list:** JMdict's common entries (`data/raw/jmdict-eng.json`, CC BY-SA 4.0, © the
  Electronic Dictionary Research and Development Group), as the language pack uses them.

To regenerate it, from the repository root:

```sh
uv venv --python 3.12 /tmp/ojt && VIRTUAL_ENV=/tmp/ojt uv pip install pyopenjtalk==0.4.1
/tmp/ojt/bin/python -I packages/extension/lib/tts/vendor/make-ja-accent.py data/raw/jmdict-eng.json packages/extension/lib/tts/vendor/ja-accent.txt
```
