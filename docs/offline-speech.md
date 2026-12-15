# Speech without the system's voices

This is the research for DICT-09's computer-voice fallback, also used by ONB-03's beginner primer
(December 2026). The question was: which offline neural text-to-speech can run inside the
extension in Chromium and Firefox (MV3, wasm allowed through `wasm-unsafe-eval`), for German,
Japanese and Chinese, under licences that can be redistributed and that work with AGPL-3.0?

The code is in `packages/extension/lib/tts/`. The design is described in
`docs/architecture.md` ("Built-in computer voices").

Each fact carries one of these status words:

- **Verified**: we ran it or read the file ourselves (the command or test is named).
- **Documented**: stated by the source, with a link.
- **Unverified**: our reading or expectation, not yet checked.

## Decision

| | German | Chinese (Mandarin) | Japanese |
| --- | --- | --- | --- |
| Voice | Piper `de_DE-thorsten-medium` | Piper `zh_CN-chaowen-medium` | Kokoro-82M v1.0, voice `jf_alpha` |
| Shown as | Computer voice (built-in, Thorsten) | Computer voice (built-in, 超文 (Chaowen)) | Computer voice (built-in, Alpha (Kokoro)) |
| Voice licence | MIT repository; Thorsten dataset CC0 | MIT repository; dataset CC0 | Apache-2.0 (weights and voice packs) |
| Download | 63.2 MB model + 6 KB config | 63.2 MB model + 4 KB config | 92.4 MB model (q8) + 0.5 MB voice |
| Sample rate | 22,050 Hz | 22,050 Hz | 24,000 Hz |
| Text to phonemes | espeak-ng, bundled (GPL-3.0, 1.5 MB) | pinyin from the zh pack → Piper's pinyin ids (rules ported from Apache-2.0 code) | kana readings from the ja pack → misaki phonemes (table ported from Apache-2.0 code) |
| Speed (wasm, 1 thread, Node) | 2.3 s sentence in 1.5 s; one word in 0.6 s | 2.4 s sentence in 1.4 s | 2.4 s sentence in 6.1 s; one word in 3.0 s |
| Intelligible (Whisper round trip) | yes | yes | yes |

The runtime is [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) 1.31.1 (MIT),
using its wasm backend on one thread. It adds a 14.8 MB `.wasm` file to the extension
(**Verified**: file size in `node_modules`). Extension pages are not cross-origin isolated, so
threads (SharedArrayBuffer) are not available without COOP/COEP headers (**Unverified** for
extension pages; see "Follow-ups").

Japanese also offers two optional voices that are never bundled and are downloaded only after the
user ticks "I accept" under their terms: Piper `ja_JP-hi_fi_captain-medium` (non-commercial) and
Supertonic 3 (OpenRAIL-M). While `OFFER_NON_COMMERCIAL_VOICES` in `lib/tts/catalog.ts` is `true`,
hi_fi_captain is the recommended Japanese voice; set it to `false` (for example if mitaii is ever
sold) and the non-commercial voice disappears and Kokoro is the default again. See
"Optional Japanese voices" below. **This default is a proposal awaiting the owner's decision.**

Every component is compatible with AGPL-3.0. MIT, Apache-2.0 and CC0 can be combined with it. GPL-3.0
(espeak-ng) may be combined with AGPL-3.0 under section 13 of both licences (**Documented**:
[GPL-3.0 §13](https://www.gnu.org/licenses/gpl-3.0.html#section13)).

## The voices

### German: Piper `de_DE-thorsten-medium`

- **File and checksum.** [`rhasspy/piper-voices`](https://huggingface.co/rhasspy/piper-voices),
  pinned to commit `58a8b9408e89ae616f72cdef2df05ebce43aa58d`. The `.onnx` is 63,221,984 bytes
  (sha256 `fd270eb3…6e064f`) and the `.onnx.json` is 6,455 bytes. **Verified**: downloaded,
  hashed, and the sha256 compared with Hugging Face's `x-linked-etag` header.
- **Licence.** The repository is MIT. The
  [MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/blob/main/de/de_DE/thorsten/medium/MODEL_CARD)
  names the [Thorsten-Voice](https://github.com/thorstenMueller/Thorsten-Voice) dataset, released
  CC0. **Documented.**
- **Phonemes.** The config says `phoneme_type: espeak`, `espeak.voice: de`. **Verified.**
  - espeak-ng comes from
    [`@echogarden/espeak-ng-emscripten`](https://github.com/echogarden-project/espeak-ng-emscripten)
    0.3.5 (GPL-3.0, **Verified** in its `package.json`). Its 24 MB data file is cut to the
    German subset plus the shared tables: 728,308 bytes, next to an 805,796-byte loader.
  - Output is identical to the full package for our test sentences. **Verified** by
    `lib/tts/vendor/make-espeak.mjs` and a probe diff.
  - The IPA is turned into Piper ids following Piper 1.5's rules: NFD decomposition, the
    `^ _ (p _)* $` frame, and punctuation per clause. These were ported from
    [piper1-gpl](https://github.com/OHF-Voice/piper1-gpl) `phoneme_ids.py` /
    `phonemize_espeak.py`. **Verified**: the ids match the Python for the test sentences, and
    Whisper hears the right words.
- **Quality.** Natural, slightly fast male voice. Whisper-small transcribed "Guten Tag. Wie geht es
  dir?" and "Straßenbahn." exactly. **Verified.**
- **Speed.** Load takes 4.2 s. A 2.30 s sentence takes 1,462 ms and a 1.07 s word takes 568 ms.
  **Verified**: Node 24, onnxruntime-web wasm, one thread, on a busy machine. With four threads
  a sentence took 264 ms, but extensions cannot get threads without isolation.

### Chinese: Piper `zh_CN-chaowen-medium`

- **File and checksum.** Same repository and commit. The `.onnx` is 63,221,984 bytes (sha256
  `83a52686…7b824e`) and the `.onnx.json` is 4,360 bytes. **Verified.**
- **Licence.** The repository is MIT. The
  [MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/blob/main/zh/zh_CN/chaowen/medium/MODEL_CARD)
  gives the dataset as CC0. **Documented.**
- **Phonemes.** The config says `phoneme_type: pinyin`, a Piper 1.5 voice. **Verified.**
  - Upstream finds readings with g2pW (an ONNX model of about 600 MB,
    [Documented](https://huggingface.co/datasets/rhasspy/piper-checkpoints/resolve/main/zh/zh_CN/_resources/g2pw.tar.gz?download=true)).
    We take the readings from the zh language pack instead: CC-CEDICT pinyin through
    `analyzeLines`.
  - We turn them into ids with the rules of piper1-gpl's `phonemize_chinese.py`. Each syllable
    becomes initial (Ø when there is none) + final + tone, with a pad after each group end.
  - That file says "This code is Apache 2.0 licensed", while the repository as a whole is
    GPL-3.0 (**Verified**: file header, and the GitHub API licence field). Either licence is
    fine here.
  - Polyphonic characters therefore get CC-CEDICT's first reading for the segmented word, not
    g2pW's context choice. **Unverified** how often this is wrong.
- **Quality.** Clear female voice. Whisper-small transcribed "你好，我们去看电影吧。" exactly.
  **Verified.**
- **Speed.** A 2.40 s sentence takes 1,369 ms. **Verified** (same set-up).

### Japanese: Kokoro-82M v1.0, voice `jf_alpha`

- **Files and checksums.** [`onnx-community/Kokoro-82M-v1.0-ONNX`](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX),
  pinned to commit `1939ad2a8e416c0acfeecc08a694d14ef25f2231`. **Verified** (sha256 checked):
  - `onnx/model_quantized.onnx`: 92,361,116 bytes.
  - `voices/jf_alpha.bin`: 522,240 bytes.
- **Licence.** Apache-2.0, per [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M).
  **Documented.**
  - [VOICES.md](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) marks the other
    Japanese voices (`jf_gongitsune`, `jf_nezumi`, `jf_tebukuro`, `jm_kumo`) as trained on
    CC BY material that needs attribution. `jf_alpha` is not marked that way, so it was chosen.
    **Documented.**
- **Phonemes.** Kokoro uses misaki's Japanese alphabet. **Verified**: we ported misaki's kana
  table (`misaki/cutlet.py`, Apache-2.0, itself adapted from [cutlet](https://github.com/polm/cutlet),
  MIT) to `lib/tts/phonemes.ts`.
  - It covers digraphs, small kana, っ→ʔ, ー→ː and the assimilation of ん.
  - Readings come from the ja pack (MeCab-IPADIC tokens via `analyzeLines`).
  - Inflected words are read as the lemma's reading with its tail swapped for the surface tail.
  - The particles は/へ/を are read わ/え/お.
  - **Unverified** for pitch accent: misaki's full pipeline adds pitch marks, but our port does
    not.
- **Model inputs.** `input_ids` (with 0 at both ends), `style` (the voice row for the token
  count, 256 floats) and `speed`. The output is `waveform` at 24 kHz. **Verified.**
- **Quality.** Natural female voice. VOICES.md grades `jf_alpha` C+ (**Documented**).
  Whisper-small transcribed "今日は良い天気ですね。" and "食べる" exactly. **Verified.**
- **Speed.** Load takes 2.1 s. A 2.38 s sentence takes 6.1 s and a 1.13 s word takes 3.0 s
  (one thread). **Verified.** Four threads were about twice as fast.
  - The full-precision model (325 MB) and the uint8 model (177 MB) were both slower than q8.
    **Verified.**
  - This is the slowest voice. The panel warms it when it opens, and results are cached, but a
    first word still takes seconds.

## Optional Japanese voices

Added in W22 (December 2026). Both are listed in Settings → Computer voices under Japanese, with
their licence in plain words, a link to the full licence, a credit line, and an "I accept these
terms" box. The Download button stays disabled until it is ticked, and `installVoice` refuses the
download without a stored acceptance (`lib/tts/terms.ts`, storage key `ttsTerms`, one timestamp per
voice). Every downloaded voice is kept until the learner removes it (W28, see "Storage" below):
the settings show each language's voices as one list, and **Use** switches to another downloaded
voice at once.

### Measurements

Same set-up as above: Node 24, onnxruntime-web 1.31.1 wasm, one thread, run one after the other
with `MITAII_VOICE_DIR=… MITAII_VOICE_WAV_DIR=… bunx vitest run lib/tts/synthesis.real.test.ts`
(all 8 tests passed), then Whisper-small (q8, transformers.js) on the WAVs. **Verified.**

| Voice | Download | Load | "今日は良い天気ですね。" | "食べる" | Whisper heard |
| --- | --- | --- | --- | --- | --- |
| Kokoro `jf_alpha` (q8) | 92.9 MB | 1.4 s | 2.38 s of sound in 4.5 s | 1.13 s in 2.0 s | both exactly |
| Piper `hi_fi_captain` | 76.8 MB | 2.1 s | 1.88 s in 0.65 s | 0.93 s in 0.29 s | both exactly |
| Supertonic 3 F1, 8 steps (kana input) | 398.7 MB | 2.0 s | 1.99 s in 5.3 s | 1.35 s in 4.5 s ¹ | sentence exactly |
| Supertonic 3 F1, German | (same files) | 2.1 s | "Guten Tag! Wie geht es dir?" 2.57 s in 8.5 s | | exactly |
| Piper thorsten, German, for comparison | 63.2 MB | 2.6 s | "Guten Tag! Wie geht es dir?" 2.36 s in 1.1 s | | exactly |

¹ From the scratch probe below, not the test.

A larger scratch probe (not in the repository) spoke 14 items with each new voice: 今日は良い天気ですね。,
駅までどうやって行けばいいですか？, 明日は雨が降るかもしれません。, 私は毎朝コーヒーを飲みます。, 食べる, 東京, ありがとう,
雨が降る, 飴が好き, 橋の, 端の, 私は学校へ行きます, 先生, そうですか？ — and for Supertonic German: Guten Tag!
Wie geht es dir?, Straßenbahn, Ich möchte heute Abend ins Kino gehen., Entschuldigung, wo ist der
Bahnhof? **Verified** (the machine was busy, so the times are rough):

- **hi_fi_captain**: sentences took 1.2–1.8 s. Whisper heard all 14 (飴が好き came back as 雨が好き, a
  homophone Whisper cannot tell apart), with reference phonemes from pyopenjtalk, with ours, and
  even with no pitch marks at all.
- **Supertonic 3, 8 steps**: sentences 4.7–7.1 s, words 4.2–6.4 s. Given kanji, it misread
  東京, 端の and 毎朝 (heard as 今日, 昨日, 毎夜). Given the ja pack's kana readings, which is what
  mitaii sends, all 14 were heard right. 5 steps were faster (2.7–5.5 s) but dropped words.
  German at 8 steps: all 4 right, 6.4–11.4 s.
- **Supertonic int8** ([soniqo](https://huggingface.co/soniqo) export, 102 MB): 13–52 s per item
  in onnxruntime-web, and Whisper heard only "ん". Rejected.

### Piper `ja_JP-hi_fi_captain-medium`

- **Files and checksums.** `rhasspy/piper-voices`, same pinned commit as the other Piper voices.
  The `.onnx` is 76,753,841 bytes (sha256 `03353b7c…82258c`) and the `.onnx.json` 6,057 bytes
  (`e798dc33…e3cb`). **Verified**: hashed, compared with the Hugging Face LFS oid, and checked by
  the real test.
- **Licence.** CC BY-NC-SA 4.0: the Hi-Fi-CAPTAIN corpus is NICT's, licensed non-commercially.
  **Documented**: [MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/blob/main/ja/ja_JP/hi_fi_captain/medium/MODEL_CARD).
  Shown as "Free for non-commercial use only (CC BY-NC-SA 4.0)". Users download it themselves
  from Hugging Face; mitaii never ships it.
- **Attribution (owner decision 2026-12-15: "do whatever's necessary to comply").** CC BY-NC-SA 4.0
  §3(a)(1) asks whoever shares the material to name its creators, keep any copyright notice, name
  the licence with a link, link to the material, and say whether it was changed; "in any
  reasonable manner based on the medium". The voice was fine-tuned from a Piper voice trained on
  the Hi-Fi TTS dataset (CC BY 4.0, same clause), so that is credited too. **Documented**:
  [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode),
  [MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/blob/main/ja/ja_JP/hi_fi_captain/medium/MODEL_CARD),
  [OpenSLR 109](https://www.openslr.org/109/). The model card gives no copyright notice, so none
  is shown. (The NICT corpus page was down for maintenance on 2026-12-15 and could not be
  re-read.) mitaii shows:
  - in Settings, next to the voice: the full credit (`credit` in `lib/tts/catalog.ts`): the
    voice, NICT's corpus and its licence, the Hi-Fi TTS dataset and its authors and licence,
    "used unchanged", "as is, without warranties, for non-commercial use only", with links to the
    model card, the corpus page, both licences and the dataset (`creditLinks`);
  - in the word panel, every time it speaks: "Hi-Fi-CAPTAIN corpus, NICT · CC BY-NC-SA 4.0 ·
    non-commercial" after the voice's name (`panelCredit`), so the credit goes with the sound.
  **Tested**: unit tests and `voices.mjs` (`terms`, `captain`) in Chromium and Firefox.
  Non-commercial use holds while mitaii is free; `OFFER_NON_COMMERCIAL_VOICES` turns the voice off
  otherwise. ShareAlike only binds adaptations someone shares; mitaii shares neither the model nor
  a changed copy.
- **Config.** `phoneme_type: japanese`, two speakers (female is `sid` 0), 22,050 Hz, noise 0.5,
  length 1, noise_w 0.333. **Verified** in the `.onnx.json`.
- **Phonemes.** Piper ≥ 1.7 turns OpenJTalk's full-context labels into IPA plus prosody marks:
  `↑` rise, `↓` fall after the accent nucleus, `#` accent-phrase boundary, `,` pause, `.`/`?`
  end, framed `^ _ (p _)* $` like the other Piper voices. **Documented**: piper1-gpl
  `phonemize_japanese.py`. **Verified**: for the sentences in `openjtalk-phonemes.test.ts`, our
  strings equal those rules run on pyopenjtalk 0.4.1's labels; the runtime maps them through the
  config's `phoneme_id_map` (unit test with expected ids, real test with the real config).
  - We do not ship OpenJTalk. `lib/tts/openjtalk-phonemes.ts` builds the same string from the ja
    pack's tokens: kana → OpenJTalk phones → IPA (Piper's own table), one accent phrase per
    content word plus its following particles and auxiliaries, は/へ/を read わ/え/お.
  - **Pitch accent** comes from `lib/tts/vendor/ja-accent.txt` (271 KB, 10,392 words): the
    accent type of JMdict's common words, looked up in the OpenJTalk dictionary
    (open_jtalk_dic_utf_8-1.11: NAIST Japanese Dictionary, BSD-3-Clause, with UniDic data, BSD)
    through pyopenjtalk 0.4.1. The word list is from JMdict (CC BY-SA 4.0, EDRDG). Both notices
    are in the file's header; `make-ja-accent.py` rebuilds it. Polite endings (ます, ました,
    ません, ましょう…) get their own nucleus. Words not in the list are flat.
  - **Accuracy against pyopenjtalk** on 40 everyday sentences: the same sounds in 37/40. Where
    the phrasing agreed (21 sentences, 73 phrases), 66 phrases had the same accent with the
    list, 37 without it. Phrasing differs where OpenJTalk joins words into one phrase (遅れています
    is one phrase there, two here). **Verified**: scratch probe.
  - **Unverified**: how much the remaining accent errors matter to a listener; Whisper hears
    the words either way.
- **Quality.** Natural female voice. Whisper heard every test item; no person has rated it yet.
  **Unverified** beyond Whisper.

### Supertonic 3

- **Files and checksums.** [`Supertone/supertonic-3`](https://huggingface.co/Supertone/supertonic-3),
  pinned to commit `3cadd1ee6394adea1bd021217a0e650ede09a323` (also mirrored at
  `supertone-oss-archive/supertonic-3`). Four fp32 ONNX models (duration predictor 3.7 MB, text
  encoder 36.4 MB, vector estimator 256.5 MB, vocoder 101.4 MB), `tts.json`, `unicode_indexer.json`
  and the `F1` voice style: 398.7 MB in all. **Verified**: hashed and compared with the LFS oids.
- **Licence.** The model is OpenRAIL-M; the inference code
  ([supertone-inc/supertonic](https://github.com/supertone-inc/supertonic)) is MIT. **Documented.**
  OpenRAIL-M passes its use restrictions on to every user, so the settings list them in plain words
  (law, minors, false information, personal data, undisclosed machine speech, defamation,
  impersonation, legal advice, discrimination, exploiting vulnerable groups, medical advice,
  justice and policing) with a link to the full licence. Whether shipping a downloader for it
  fits the project's AGPL stance is the owner's call; nothing of it is bundled.
- **Languages.** 31, including Japanese and German, **not Chinese**. **Documented**: model card.
  The catalog offers it for `ja` and `de`; both entries use the same files.
- **How it runs** (`lib/tts/supertonic.ts`, ported from the MIT JavaScript example): text →
  NFKD + `unicode_indexer` ids wrapped in `<ja>…</ja>`; duration predictor; text encoder; a
  Gaussian latent refined by the vector estimator for 8 flow-matching steps; vocoder at 44.1 kHz.
  Text is cut into chunks (120 characters for Japanese, 300 otherwise) joined by 0.3 s of
  silence; default speed 1.05. **Verified**: real test and Whisper.
- **Japanese input is kana.** mitaii sends the ja pack's readings, not the kanji, because the model
  misreads kanji (see above). **Verified.**
- **Speed.** A Japanese sentence took 5.3 s, a little slower than Kokoro (4.5 s) and 8× slower
  than hi_fi_captain (0.65 s); a German one 8.5 s against Thorsten's 1.1 s. With a 400 MB
  download and four sessions held in memory, it is the heaviest option. **Unverified** in a
  browser: memory in Chromium's offscreen document and Firefox's background page, and IndexedDB
  quota for 400 MB. (Since checked in both browsers: see "In a browser (W23)" below.)

### The default

**Proposal: hi_fi_captain**, while non-commercial voices are offered. It is about 7× faster than
Kokoro for a sentence and word in the test above, as intelligible, and the only voice with
dictionary pitch accents. Its drawback is the licence: if mitaii is ever sold, set
`OFFER_NON_COMMERCIAL_VOICES = false` and Kokoro (Apache-2.0) becomes the default again
automatically. Supertonic 3 is offered but never the default: 4× the download, slowest, and
restricted use.

### In a browser (W23)

Chromium 159 and Firefox 162 on Linux, fresh profiles, one thread (extension pages are not
cross-origin isolated), with `packages/e2e/voices.mjs` (`terms`, `captain`, `supertonic`; several
runs, ranges given). **Tested.**

| Voice | Browser | Download | First word, cold ¹ | First sentence | Repeat |
| --- | --- | --- | --- | --- | --- |
| Hi-Fi-CAPTAIN (76.8 MB) | Chromium | 13–14 s | 1.5–1.8 s | 0.44–0.78 s | 10–17 ms |
| | Firefox | 15–16 s | 2.3–2.6 s | 0.68–0.77 s | 10–15 ms |
| Supertonic 3, Japanese (398.7 MB) | Chromium | 67–72 s | 4.3–5.0 s | 3.0–3.1 s | 17–18 ms |
| | Firefox | 67–78 s ² | 5.4–5.6 s | 3.3–3.6 s | 18–21 ms |
| Supertonic 3, German (same files again) | Chromium | 68–74 s | 4.5–4.8 s | 4.3–4.4 s | 17–19 ms |
| | Firefox | 66–74 s | 5.3–5.7 s | 4.2–4.4 s | 21–24 ms |
| Kokoro (92.9 MB), for comparison | Chromium | 17 s (W21: 23–51 s) | 3.7 s ³ (W21: 4.2–8.7 s) | | 12 ms |
| | Firefox | 19 s | 4.4 s ³ | | 18 ms |

¹ 天気 (Hund for German) with the voice page unloaded first (Chromium's offscreen document closed,
Firefox's background script stopped): ONNX Runtime, the model files from IndexedDB and the session
all load. The first sentence is then said by the loaded voice. ² One Firefox run took 147 s.
³ Kokoro's cold first sentence (W21's measure); a word with its kana took 1.2–1.3 s.

- **The word panel** on the Japanese video page says "Computer voice (built-in, Hi-Fi-CAPTAIN), not
  a recording" (Supertonic: "… Supertonic 3 (F1) …"); with the voice page unloaded just before the
  panel opened, the first play took 0.37–0.59 s in Chromium (the voice is warmed while the panel
  opens) and 1.9–2.1 s in Firefox (the stopped background starts again too), then 21–24 ms. The
  credit line is shown in Settings, not in the panel.
- **The accent list** is in the build in both browsers, inlined into `background.js` as a base64
  `data:` URL (0.4 MB of a 0.7 MB file: the background is bundled as one file, so Vite inlines
  `?url` assets there), and it is used: 橋 and 箸, both read はし, come out as different sounds.
  Since W32 (2026-12-15) it ships as a file of its own, `tts/ja-accent.txt` (added by
  `packages/extension/modules/ja-accent.ts` only when non-commercial voices are offered), and the
  background fetches it the first time the Japanese Piper voice speaks, instead of carrying 0.4 MB
  of base64 that was parsed on every background start. `voices.mjs --only captain` checks it is not
  inlined.
- **Storage.** Supertonic fits IndexedDB in both: `navigator.storage.estimate()` 399.1 MB (Chromium)
  and 397.7 MB (Firefox) used, of 28 GB and 10.7 GB quota in these profiles; the voice it replaced
  was dropped. Chosen for German too, the same files are downloaded and stored again under the
  German voice's id (797 MB). Remove frees it all (back to 1.0 MB and 0.2 MB). *That was the store
  of version 1; since W28 the files are stored once (next section).*

## Storage (W28)

Owner feedback (2026-12-15): downloading a 399 MB voice to try it, then switching back, must not
download anything again. Since W28 the voices database (`mitaii-voices`, `lib/tts/store.ts`) is at
version 2:

| Store | Key | What it holds |
| --- | --- | --- |
| `blobs` | SHA-256 of the file | the file's bytes, written only after its size and checksum matched the catalog |
| `downloaded` | voice id | a voice whose files are all stored: language, size, installed time, and its files (role, SHA-256, size) |
| `voices` | language | the voice the language speaks with (unchanged from version 1) |

- **Kept until removed.** Downloading a voice adds it to `downloaded` and makes it the language's
  voice; the voice used before stays downloaded. `tts:use {voiceId}` switches to a downloaded voice
  with no network and no permission prompt; `tts:install` for a downloaded voice does the same.
  **Verified**: `store.test.ts` ("keeps the first voice …": no fetch when switching back).
- **Shared files once.** Files are keyed by content, so Supertonic 3's Japanese and German entries
  (the same seven files) are stored once. When a download completes, every other catalog voice whose
  files are now all stored is marked downloaded too: downloading Supertonic for Japanese makes it
  available for German at once. That voice still needs its own "I accept" before **Use**
  (`tts:use` refuses without it). **Verified**: `store.test.ts`.
- **Removing one voice** (`tts:remove {lang, voiceId}`) deletes its record and every file that no
  other downloaded voice uses, nor a download running at that moment. When it was the language's
  voice, the language switches to another of its downloaded voices (the recommended one first), or
  to none. **Verified**: `store.test.ts`.
- **Space used**, shown in Settings, is the sum of the distinct files of the downloaded voices
  (`TtsStatus.storage`), computed from the records without reading any file.
- **Interrupted downloads.** A download is a sequence of files; each is checked before it is written,
  so a stored file is always complete. A voice is marked downloaded only after its last file, so an
  interrupted download never counts (no record, not counted in the space used). The next Download
  fetches only the files still missing; a file cut off midway is fetched again from its start.
  Files left by a download that is never resumed are deleted with the next removal of any voice.
  **Verified**: `store.test.ts` ("an interrupted download").
- **Carried over from version 1.** Opening the database upgrades it in place: each file becomes a
  blob, each language's voice a downloaded voice that stays in use, and voices whose files are all
  there (Supertonic for the other language) are added. Files of a version 1 download that never
  finished are kept, so it resumes. **Verified**: `store.test.ts` ("carrying over the store of
  version 1"), with a database written in the version 1 layout. **Unverified** in a real browser
  with a real version 1 install (the lead's browser run).
- Two downloads of voices that share files, started at the same moment for two languages, each
  fetch the shared files (the files are stored once). **Unverified**: not worth a lock for a rare
  case.
- **Memory.** Chromium runs the service worker, the offscreen document and the extension's pages
  in one process: with the voice loaded against the offscreen document closed (after a forced
  garbage collection), Supertonic takes about 590 MB and Hi-Fi-CAPTAIN about 200 MB. Firefox
  frees memory lazily, so there the growth while Supertonic loaded is the steadier figure: about
  620–770 MB (Hi-Fi-CAPTAIN 160–230 MB). With Supertonic loaded for both Japanese and German, the
  four models are held twice (Firefox's extension process 2.5 GB). The whole browser peaked at
  1.6–2.1 GB (Chromium) and 2.0–3.1 GB (Firefox) during a 399 MB download.
- **Giving the memory back** (fixed in W23). WebAssembly memory never shrinks, and nothing closed
  the voice page, so after Supertonic had spoken about 0.6 GB stayed held until the browser
  restarted, even after the 10-minute idle unload or Remove. Now the runtime says when its last
  voice is unloaded (`onEmpty`), and the background closes Chromium's offscreen document (unless it
  is recording a tab's sound, and not within 5 s of a use, checked again after) or removes Firefox's
  hidden frame (`lib/tts/bridge.ts` `closeHost`). After Remove: Chromium's extension process 1118 →
  136 MB; Firefox's browser 3.9 → 3.5 GB (the rest is freed later, at Firefox's own pace).

## Rejected or postponed

| Option | Why not (now) |
| --- | --- |
| Piper `zh_CN-huayan-*` | Licence "Unknown" in its MODEL_CARD ([HuaYan_TTS](https://github.com/PlayVoice/HuaYan_TTS) has none). **Documented.** |
| Piper `zh_CN-xiao_ya-medium` | Non-commercial dataset, and it needs g2pW. **Documented.** |
| Kokoro Chinese voices for zh | Kokoro's Chinese needs [misaki](https://github.com/hexgrad/misaki)'s Chinese G2P, a separate port (**Unverified** effort). Piper chaowen is smaller and faster. Could be revisited. |
| Supertonic 3 int8 (soniqo export) | 13–52 s per item in onnxruntime-web, and unintelligible ("ん"). **Verified.** The fp32 models are offered instead (see above). |
| Supertonic 3 for Chinese | Not one of its 31 languages. **Documented.** |
| Supertonic 3 other styles (F2–F5, M1–M5) | Only F1 is offered, to keep the choice simple; adding one is a catalog entry. |
| `sherpa-onnx` npm package | Node-only build (NODERAWFS throws in a browser). Since v2.0 it no longer bundles espeak-ng, so text must be phonemised first. **Verified** in the 2.0.4 tarball's source. A browser build of sherpa-onnx exists as a demo but is not published as a package. **Unverified.** |
| `phonemizer` npm (Xenova) | English espeak data only. **Verified.** |
| Rust (piper-rs, sherpa-rs, tract) | piper-rs and sherpa-rs bind the native onnxruntime or C++ and do not build for `wasm32-unknown-unknown`. tract is untested on VITS ops. espeak-ng is C. **Unverified**: our reading of the projects, not attempted this wave. |

## How it was checked

- **Unit tests** in `lib/tts/*.test.ts(x)`:
  - the phoneme rules;
  - download and cache with a fake IndexedDB and stubbed fetch (permission, progress, size and
    checksum failure, HTTP and offline errors, resume, joining a running download, remove);
  - the runtime, with a fake onnxruntime;
  - the `tts:*` messages;
  - the fallback order in `speak.ts`;
  - the settings section;
  - the primer;
  - the optional voices (`openjtalk-phonemes.test.ts`, `supertonic.test.ts`, `voices-w22.test.ts`,
    `VoiceChoice.test.tsx`): the phonemiser against pyopenjtalk's output, the Supertonic text
    rules and model loop, the catalog and the licence flag, terms acceptance (download refused
    without it), and the voice rows in the settings;
  - the storage of W28 (`store.test.ts`): kept voices, switching without the network, shared
    files, removal, space used, interrupted downloads and the version 1 migration.
- **Real synthesis** in `lib/tts/synthesis.real.test.ts`. It runs in Node with the real
  onnxruntime-web and the bundled espeak-ng.
  - Run it with `MITAII_VOICE_DIR=<dir with the downloaded files> bunx vitest run lib/tts/synthesis.real.test.ts`.
  - It checks each file's sha256 and synthesises a German, a Chinese and a Japanese sentence with
    each Japanese voice, and a German one with Supertonic 3.
  - It asserts 1–6 s (Supertonic: 1–8 s) of audio with RMS above 0.02.
  - Without the variable, or without a voice's files, it skips. All 8 tests passed.
- **Intelligibility.** WAVs from the same code were transcribed with Whisper-small
  (transformers.js) in a scratch probe. Every test sentence came back word for word. This probe
  is not part of the repository.
- **Not checked:** anything in a real browser. See the list in the W17 report: offscreen
  document, Firefox background page, CSP, Web Audio in content scripts, permission prompt,
  IndexedDB quota.

## Follow-ups

- **Mirror the voices** next to the language packs, for example as a GitHub release asset. That
  would remove the runtime dependence on Hugging Face and its CDN redirects to `*.hf.co`. It
  would also let us ship int8 Piper models: sherpa-onnx publishes an int8 thorsten of about
  21 MB compressed, **Documented** on its `tts-models` release.
- **Threads.** With COOP/COEP on extension pages, onnxruntime-web could use several threads, about
  2× for Kokoro in our probe. **Unverified** in browsers.
- **More languages.** Adding a Piper `espeak` voice needs only a catalog entry and that
  language's espeak data in `make-espeak.mjs`.
