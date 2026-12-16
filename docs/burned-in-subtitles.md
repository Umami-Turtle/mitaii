# Burned-in subtitles (hard subs): research and prototype

Wave 5, W27. FEATURES.md SUB-43 (Bilibili and other Chinese sites) and SUB-44 (reading burned-in
subtitles from the picture). Code: `packages/extension/lib/ocr/`. Wave 6 (W31) wired it into the
extension: section 8 says what was built and what it costs in the browsers.

Claims are marked **Tested** (run here, 2026-12-15, from Germany, logged out of Bilibili),
**Documented** (with source) or **Assumed**.

## Summary

- **Bilibili often has a real subtitle track, so read that before trying OCR.** 35 of the 50 videos on
  Bilibili's popular list had a track: 34 had Bilibili's automatic Chinese track (`ai-zh`) and one had
  an uploader track as well. A logged-out request to `/x/v2/dm/view` lists the tracks and links each
  track's JSON (**Tested**). The bangumi episodes we checked (Chinese series and films) had no track.
  Their subtitles are burned in, so OCR is the only source there.
- **OCR works well in the browser.** The recommended engine is PaddleOCR PP-OCRv6: the *tiny*
  detector (1.8 MB) with the *small* recogniser (21 MB), Apache-2.0, run with ONNX Runtime Web, which
  is already a dependency. On 74 burned-in test lines it read Chinese (simplified and traditional),
  Japanese and German with 0–0.6% character errors. A line takes about 200 ms on one thread
  (**Tested**). Tesseract.js reached 98% character errors on the same bands, and still 51% after
  binarising them (**Tested**).
- **Frames to cues works end to end.** At 2 frames a second, the prototype found every cue in all four
  test videos, with 0–2.3% character errors. Cue edges were off by about 0.2 s on average. The cost was
  9–11 CPU-seconds per minute of video (about 15–18% of one core), because the recogniser only runs
  when the text mask changes (**Tested**, Node, single thread, on a busy 8-thread laptop).

## 1. What Bilibili offers before any OCR

| Question | Answer | Status |
|---|---|---|
| Subtitle list without login | `GET https://api.bilibili.com/x/v2/dm/view?type=1&oid=<cid>&pid=<aid>` (JSON, no signature) returns `data.subtitle.subtitles[]` with `lan` (`ai-zh`, `ai-en`, `zh`…), `lan_doc`, `subtitle_url`, `ai_type`, `ai_status`. It needs a `buvid3` cookie, which any visit to bilibili.com sets. | **Tested** (50 popular videos) |
| How many videos have tracks | 35/50 popular videos. `ai-zh` on 34 (Bilibili's speech recognition), plus machine translations (`ai-en`, `ai-ja`, `ai-es`, `ai-ar`, `ai-pt`, `ai-th`, `ai-id`) on 8–10. One had an uploader track (`zh`), and one only `ai-ja`. The 15 without a track were mixed: music, MAD/AMV, games, but also a travel vlog, a two-hour talk show and food videos. | **Tested** |
| Bangumi (PGC: series, films) | 0 of the 3 checked episodes (凡人修仙传, 三国演义, 灵笼 第二季, all Chinese) had a track. Their subtitles are burned in. Many titles answer `-10403` "not available in your region" from Germany. W29 found one that has a track: 罗小黑战记 episode 1 (`ep32374`), whose `dm/view` lists `ai-zh` and `ai-en` on top of its burned-in Chinese subtitles. | **Tested** |
| The player's own request | `/x/player/wbi/v2?aid=&cid=` (WBI-signed) returns an empty `subtitle.subtitles` with `need_login_subtitle: true` when logged out, on exactly the 35 videos that have tracks. Logged in, it lists them: bpi-rs documents the field as "是否必须登陆才能查看字幕" (whether login is required to see subtitles). | **Tested** (logged out) / **Documented** ([bpi-rs player.rs](https://docs.rs/crate/bpi-rs/0.1.3/source/src/video/player.rs)) |
| Track file | `https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/…?auth_key=…`, which answers `Access-Control-Allow-Origin: *`. `dm/view` lists it as **`http://`**`aisubtitle.hdslb.com/…`: a fetch of that address from the https page fails ("Failed to fetch", mixed content), so an adapter must rewrite it to `https://`, which works from the page (W29, both browsers). JSON "BCC" format: `{font_size, font_color, background_alpha, background_color, Stroke, type: "AIsubtitle", lang, version, body: [{from, to, sid, location, content, music}]}`, times in seconds. | **Tested** |
| URL lifetime | `auth_key` begins with a timestamp. Fetch the file right after listing it. | **Assumed** |
| Danmaku | Drawn by the page over the video (a separate layer), not part of the video frames, so they do not disturb frame OCR. They are viewer comments, not subtitles, and not a subtitle source. When they are on, they can cover the burned-in line on screen. | **Assumed** (player architecture; the comments come as separate protobuf segments) |
| Other fields seen | `subtitle_position`, `video_detext`, `video_mouth_shape_change` (the player maps `video_detext` to `deText`, probably for AI-dubbed videos with the original text removed). | **Tested** (seen in the JSON and `core.*.js`) |

**Consequence for SUB-43:** a Bilibili adapter lists the tracks from `dm/view` and converts BCC to
cues (`{startMs: from*1000, endMs: to*1000, text: content}`, a few lines of code). It offers `ai-zh`
or the uploader track as the subtitle source. OCR is the fallback: for videos without a track, for
bangumi, and when the learner wants the burned-in text itself, which can differ from the speech
recognition. The other Chinese sites (iQIYI, Youku, WeTV) were not looked at.

## 2. Can the extension read Bilibili's frames?

- **Normal videos and free episodes play DASH through Media Source** (`blob:` URLs): `playurl`
  returns `type: "DASH"` and `is_drm: false` (**Tested**: 3 free episodes and the popular videos'
  player responses).
- **Their frames can be read, in both browsers** (**Tested**, W29, 2026-12-15, Chromium 159 and
  Firefox 162, logged out, from Germany, `packages/e2e/bilibili.mjs`). This was checked on a popular
  video (`BV1uPCvzzEGC`, 640×274) and on a free bangumi episode (罗小黑战记 `ep32374`, 640×360). Both
  play from `blob:` addresses, without media keys (`video.mediaKeys` is null).
  - `drawImage` of the `<video>` into a canvas, then `getImageData`, gives real pixels (mean
    brightness 64 and 133, not black, no `SecurityError`). This holds in the page and in mitaii's
    content-script world (Chromium, reached through the DevTools protocol).
  - mitaii itself read them while mining. A subtitle file dropped on the video (the `ai-zh` track
    converted to SRT) gave a line, and pressing E saved a card. In both browsers the card's picture
    came from the video (640×274, brightness 77). Its sound was recorded too (≈3.3 s, RMS ≈0.09).
- **Dark scenes are not protection.** 罗小黑战记 has burned-in text over pure black frames. The
  card for "就叫小黑吧" at 84 s got the black frame. Chromium first took the poster and said
  "This site protects its video", which was wrong. W29 fixed this in `lib/capture/frames.ts`: a black
  frame from a video without media keys is kept as the true picture, and only a video with media keys
  is treated as protected. After the fix, both browsers keep the dark frame (brightness 2) and show no
  note. OCR must treat a black frame on an unprotected video as "no text", not as a refusal.
- **The player supports DRM.** `core.41b213bc.js` has EME code with
  `drmTechType {None: 0, FairPlay: 1, Widevine: 2, BiliSelf: 3}`, where `BiliSelf` is chosen for
  `org.w3.clearkey`. It drops UHD/HDR qualities when `isDrm && drmTechType === Widevine` (**Tested**:
  read in the script). Widevine frames read as pure black (**Tested** in this project, section 35 of
  `docs/architecture.md`). For those titles OCR cannot work. Only Bilibili's own subtitle track, if
  any, can help. Which titles use Widevine (paid 大会员 bangumi, 4K/HDR, some films) could not be
  checked: logged out, paid episodes return only a preview (`is_preview: 1`) or a region lock. For
  ClearKey ("BiliSelf"), we assume the browser renders the video as normal decoded frames and canvas
  reads work (**Assumed**, to be checked).
- **Quality:** logged out, Bilibili serves only 360p and 480p (`qn` 16 and 32, **Tested**); logged
  in, 720p/1080p. OCR still reads 360p frames well (section 4).

## 3. Which OCR engine

| Engine | Code licence | Weights licence | Download | Notes |
|---|---|---|---|---|
| **PaddleOCR PP-OCRv6** tiny det + small rec (ONNX) | Apache-2.0 | Apache-2.0 (Hugging Face model cards, PaddleOCR repo) | 1.8 + 21.2 MB (+150 KB alphabet) | Recommended. Released 2026-06. Alphabet of 18,708 characters: simplified and traditional Chinese, kana, Latin with accents (ä ö ü ß é ñ å…). No Hangul. **Documented** ([PP-OCRv6_small_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx), [PP-OCRv6_tiny_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx)) |
| PaddleOCR PP-OCRv5 mobile det + rec | Apache-2.0 | Apache-2.0 | 4.8 + 16.5 MB | Close second: a little faster recogniser, slightly more errors (misreads ß as B) |
| PP-OCRv6 tiny rec | Apache-2.0 | Apache-2.0 | 4.5 MB | Very fast (34 ms a line), but its alphabet (6,904 characters) has **no kana** and misses many traditional characters: 77% errors on Japanese, 9% on traditional Chinese |
| PP-OCRv5 server rec | Apache-2.0 | Apache-2.0 | 84 MB | 4 s a line in WebAssembly: unusable |
| Tesseract.js 7 (`chi_sim`, `chi_tra`, `jpn`, `deu`, LSTM "best_int") | Apache-2.0 | Apache-2.0 | 2–3 MB per language | Needs dark text on a light page. 51–81% errors on CJK even after binarising: unusable for subtitles (**Tested**) |
| RapidOCR | Apache-2.0 | the same PaddleOCR models | — | A packaging of PaddleOCR models for ONNX Runtime. Nothing to gain over loading the official exports ourselves (**Documented**: [RapidOCR model mirror](https://huggingface.co/DjB314/RapidOCR)) |

Apache-2.0 code and weights can be combined with AGPL-3.0 (one-way compatible: Apache-2.0 → GPLv3/AGPLv3,
**Documented**: [FSF licence list](https://www.gnu.org/licenses/license-list.html#apache2)).
ONNX Runtime Web (MIT) is already used for the voices. **Hosting:** download from PaddlePaddle's own
Hugging Face repositories, pinned to a commit with SHA-256 checks
(`lib/ocr/catalog.ts`), like the voices. It is the same host permission
(`https://huggingface.co/*`, `https://*.hf.co/*`), so a learner who installed a voice is not asked again.

Not measured: vision-language models (far too large for an extension), and Korean, Cyrillic, Thai or
Arabic recognisers. PaddleOCR publishes `korean_`, `cyrillic_`, `arabic_`, `th_`… PP-OCRv5 mobile
recognisers in the same form, so adding a language is one catalog entry.

## 4. Measurements

**Test set** (`target/w27/`, not in git; scripts `make_testset.py`, `bench-frames.ts`,
`bench-track.ts`, `micro.ts`, `bench-tess*.mjs`): 74 known lines burned with libass (ffmpeg `ass`
filter) into *Tears of Steel* (Blender Foundation, CC BY 3.0) at 1280×720, x264 CRF 20. The Chinese
set has 38 lines: 30 single lines cycling six styles, 5 Chinese-over-English bilingual cues and 3
two-line Chinese cues. Traditional Chinese, German and Japanese have 12 lines each. Fonts are Noto
Sans CJK SC/TC/JP and Noto Sans. The six styles:

- white text with a 2.5 px black outline, 46 px
- yellow text with a black outline
- small: 28 px
- large: 64 px bold
- shadow only, no outline
- an opaque box behind the text

Backgrounds go from dark interiors to a sunny street and a grid of bright stage lights.

**Per frame** (one frame in the middle of each cue, default band = bottom third, 1280×238). CER is
character error rate after Unicode NFKC normalisation and removing spaces.

| Detector + recogniser | zh-Hans CER | zh-Hant CER | ja CER | de CER | Exact lines |
|---|---|---|---|---|---|
| **v6 tiny + v6 small** | **0%** | **0%** | 0.6% | **0%** | 73/74 |
| v5 mobile + v6 small | 0% | 0% | 0% | 0% | 74/74 |
| v6 small + v6 small | 0% | 0% | 0.6% | 0.8% | 72/74 |
| v5 mobile + v5 mobile | 0.4% | 0% | 0% | 1.0% (ß→B, Ü→U) | 69/74 |
| v6 tiny + v6 tiny | 0.4% | 9.4% | 77% (no kana) | 0.3% | 52/74 |
| Tesseract.js, raw band | 98% | 99% | 100% | 84% | 0/74 |
| Tesseract.js, binarised band (text mask) | 51% | 69% | 81% | 16% | 12/74 |
| v6 tiny + v6 small, frames scaled to **480p** | 0.2% | 0% | 1.2% | 0% | 71/74 |
| v6 tiny + v6 small, frames scaled to **360p** | 0.7% | 2.3% | 0.6% | 0.3% | 68/74 |

The remaining errors are one character in a line (什→件, a missing comma, `notyour`), a shadow-only
Japanese line at 480p, and the small style at 360p (text about 14 px high).

**Speed and size** (Node 26, onnxruntime-web 1.31.1 WebAssembly, 1 thread, Intel i7-1165G7, median of
12 runs on fixed input. The machine was shared with other agents, load average 3–7 on 8 threads, so
treat these as upper bounds):

| Model | File | Load | Input → time |
|---|---|---|---|
| v6 tiny det | 1.8 MB | 0.2 s | 960×96: **43 ms**, 960×192: 87 ms |
| v5 mobile det | 4.8 MB | <0.1 s | 960×96: 71 ms, 960×192: 140 ms |
| v6 small det | 9.9 MB | <0.1 s | 960×96: 112 ms, 960×192: 233 ms |
| v6 tiny rec | 4.5 MB | <0.1 s | 48×480: 34 ms |
| v5 mobile rec | 16.5 MB | 0.1 s | 48×480: 117 ms |
| **v6 small rec** | 21.2 MB | <0.1 s | 48×480: **159 ms** |
| v5 server rec | 84.5 MB | 0.3 s | 48×480: 3969 ms |

One recogniser run on a subtitle band (detect + read 1–2 lines) took a median of 200–300 ms with v6
tiny + v6 small in the per-frame runs. **Memory:** the Node process with both models loaded used about
270–320 MB RSS. Starting the WebAssembly runtime accounts for about 150 MB of that, which an offscreen
document that already runs the voices pays only once.

**Frames to cues** (`BurnedInReader` on the whole test videos, band found by reading 12 frames from the
first 40 s, v6 tiny + v6 small):

| Sampling | Cues found | Extra cues | CER | Mean start / end error | Recogniser runs | CPU per video minute |
|---|---|---|---|---|---|---|
| 4 frames/s | 74/74 | 2 (e.g. a one-letter read of stage lights) | 0.3–1.2% | 0.10 s / 0.08–0.15 s | 17–30% of frames | 8.7–17 s |
| **2 frames/s** | 74/74 | 1 | 0–2.3% | 0.21 s / 0.20 s | 32–42% of frames | **8.4–10.6 s** |

The change detector skips 58–83% of frames: no text pixels, or the same text as last time. The rest
are text changes, a forced re-read every 2 s, and noise on busy backgrounds. The stage-lights clip
went from 46% to 26% of frames read once the band was narrowed and comparison was limited to the area
around the last line.
Mask, cut-out and merging cost about 3 ms a frame. Band finding by reading 12 frames costs 2.5–4 s
once per video. The cheaper pixel-only `findBand` placed the band wrongly on one clip: the Japanese
one, with high-contrast scenery in the bottom third.

## 5. The design (as prototyped in `lib/ocr/`)

```
video frame ──► cut out band ──► text mask ──► same as last? ──yes──► repeat last reading
 (2–4 per s)   (band.ts)        (change.ts)        │no / empty
                                                   ▼
                                     PaddleOCR det → lines → rec (paddle.ts)
                                                   ▼
                     readings ──► CueTracker: merge, bridge, drop flicker (cues.ts) ──► cues
```

- **Band** (`band.ts`): start with the bottom third (`defaultBand`). Then call `bandFromLines` on what
  the recogniser reads in about 12 frames spread over the start: it keeps centred, confident lines,
  ignores off-centre signs, and leaves room above for a second line. `findBand` (pixels only) is a
  cheap first guess. Top-of-frame subtitles (some anime and translated signs) would need a second
  region; not built.
- **Change detection** (`change.ts`): the text mask holds pixels that are bright (≥170) and have a
  pixel at least 90 levels darker within 2 px. That is how burned-in subtitles are drawn (outline,
  shadow or box); most picture content is not drawn like that. Masks are compared with a one-pixel
  tolerance (about 0.2 ms at 480 px wide). The comparison is limited to the last read lines, widened
  by two line heights, or the middle third of the band when nothing was read. A mask with almost no
  text pixels means no subtitle and costs no recogniser run.
- **Recogniser** (`paddle.ts`): PaddleOCR's DB detector, with connected regions as upright boxes and
  PaddleOCR's unclip distance. Boxes on one line are joined. Each line is scaled to 48 px high and
  read by the CTC recogniser. The alphabet is parsed from the model's own `inference.yml`, so no
  extra file is needed. The input layout follows PaddleOCR: BGR channels, ImageNet normalisation for
  the detector, ±1 for the recogniser.
- **Cues** (`cues.ts`): each sample gives a reading. Consecutive readings at least 70% similar (edit
  distance) form one cue, and its text is the most frequent reading. Edges fall halfway between
  samples. A gap of 0.6 s or less between two readings of the same line is bridged, and anything
  inside the gap is dropped. Cues seen once are dropped unless the recogniser was at least 90% sure.
  `CueTracker` streams: a cue becomes final about 1.1 s after it ends. `toEngineCues` gives the
  engine's `Cue` shape.
- **Reader** (`reader.ts`): `BurnedInReader.push(frame)` returns that frame's reading. `finished()`
  returns cues that will not change, and `cues()` returns everything so far.

**Costs at 2 frames a second:** about 10 CPU-seconds per minute of video in WebAssembly on one thread,
roughly a sixth of one core. In practice the recogniser runs about once a second for about 250 ms. A
new line appears in the overlay about 0.25 s (half a sample interval) plus about 0.3 s (the
recogniser) after it appears on screen. The burned-in text is visible the whole time.

**Running ahead of playback:** the computing budget allows it, since reading is about 6× faster than
real time on one core. Frames are the problem: a content script sees only the frame being shown.
Reading ahead means decoding the stream a second time, either with a hidden muted `<video>` playing
Bilibili's single-file DASH video (`.m4s`) at high speed, or with WebCodecs and an MP4 demuxer in the
offscreen document. Both need the CDN (`upos-*.bilivideo.com`, which checks `Referer`) to allow the
request and answer with CORS headers so the canvas is not tainted (**Assumed**, not checked). The
first version should read in real time, and pre-reading should come later.

## 6. Risks

- **Widevine titles** cannot be read at all: their frames are black. Bilibili's own subtitle track is
  the only source there.
- **Styles not in the test set:** thin or no outline on bright backgrounds, gradient or animated karaoke
  text, vertical text, heavy stylised fonts in variety shows (综艺 captions all over the picture). The
  text mask is designed for the dialogue line, so expect misses on decorative captions.
- **Several captions at once** (dialogue plus a translated sign): the band and focus logic assume one
  centred block, and a sign inside the band is read as part of the line.
- **Danmaku covering the line** when the learner leaves them on: Bilibili's "keep danmaku off
  subtitles" setting helps (**Assumed**).
- **Real compression** at Bilibili's 360p bitrates is harsher than our CRF 20 test videos. The 360p
  numbers came from scaling our frames, not from re-encoding them.
- **Timings** come from Node on a shared machine, not from a browser. An offscreen document should be
  similar, since the WebAssembly is the same, but check before relying on these numbers.
- **The `dm/view` endpoint is undocumented.** Bilibili could put it behind login or a signature, as it
  did with the player API. Keep watching the player's own request, which a logged-in learner always
  has, as the second way to get tracks.

## 7. What the next wave needs to wire it in (done in wave 6, section 8)

1. **Where it runs.** Run the recogniser in the offscreen document (Chromium) or the background page's
   hidden frame (Firefox), next to the voices: same ONNX Runtime loading (`lib/tts/host.ts`
   `loadOrt`), single thread, models from IndexedDB. Run change detection in the content script (3 ms
   a frame, pure JS), so the recogniser host only receives bands that need reading, about one a
   second. Scale each band to 960 px wide before sending (≈400 KB RGBA, base64 over messaging in
   Chromium). Message types: `ocr:read` (band → lines) and `ocr:status` (model installed or
   downloading). Put them in a new `lib/ocr/handler.ts` registered in `lib/modules/index.ts`.
2. **Frames.** Add a content-script sampler: draw the band of the `<video>` into an `OffscreenCanvas`
   every 0.5 s while playing (`requestVideoFrameCallback` where available), and call `getImageData`
   on the band only. Detect a black protected frame (all pixels 0, section 35) and stop with a clear
   message.
3. **Session.** Add the reader's cues as a track source ("Read from the picture") in `VideoSession`.
   Cues are provisional until `finished()`. The overlay should show the provisional line too, so the
   learner is not kept waiting.
4. **Bilibili adapter (SUB-43)**, before OCR: list tracks with `dm/view`, convert BCC, prefer the
   uploader track over `ai-zh`. Offer OCR when no track exists, or when the learner asks for it.
5. **Download and permission.** Add a "Read subtitles from the picture (23 MB download)" switch.
   Reuse the voices' download, checksum and storage code with `OCR_MODELS`. It needs the Hugging Face
   host permission, which the voices already ask for.
6. **UI.** Show a small "reading the picture…" note in the subtitle line while the band is being
   found. Settings: an on/off switch, and a band override (top or bottom) for videos with
   subtitles at the top.
7. **Browser checks.** W29 checked canvas reads on bilibili.com in Firefox and Chromium, logged out,
   on a normal video and a free bangumi episode: the pixels are readable (section 2) (**Tested**).
   What the page does today, with mitaii turned on for bilibili.com (**Tested**, both browsers):
   - **No line.** The overlay attaches to the video but shows nothing: no line and no message,
     because there is no adapter yet.
   - **The page never asks for tracks itself.** Logged out, it does not request `/x/v2/dm/view`.
     - On the normal video, its one `/x/player/wbi/v2` answer lists no tracks, with
       `need_login_subtitle: true`. It fetches no subtitle file, so mitaii's network sniffing has
       nothing to catch.
     - On the bangumi page, the player URL it asks answers `-404` when asked again.
   - **mitaii must ask for the tracks itself.** Asked from the page, `dm/view` lists them: eight
     tracks (`ai-zh` and seven machine translations) on the normal video, `ai-zh` and `ai-en` on the
     episode. The `ai-zh` file loads once its address is rewritten to `https://` (section 1). So the
     adapter has to call `dm/view` itself.

   Still open: a 1080p logged-in video; CPU use in the offscreen document; a Widevine title if one
   can be found (expect black).

## 8. Built in wave 6 (W31)

All of section 7 except the Bilibili adapter itself (W30) is built. Claims below are **Tested** in
Chromium 159 and Firefox 162 with `packages/e2e/ocr.mjs` (2026-12-15) unless marked otherwise.

**Where each part runs.**

| Part | Runs in | Code |
|---|---|---|
| Sampler: draws the bottom 40 % of the picture (or the top 38 %) at ≤960 px wide every 0.5 s of playback | content script / player page | `sampler.ts`, `live.ts` |
| Text mask, change detection, cue merging, band finding | the same page | `reader.ts`, `change.ts`, `cues.ts`, `band.ts`, `track.ts` |
| A changed band (JPEG, about 40–80 KB) relayed by `ocr:read` | background | `handler.ts` |
| PaddleOCR on ONNX Runtime Web (the voices' `loadOrt`) | Chromium's offscreen document, Firefox's hidden background frame | `host.ts` |
| Models and what was read per video | IndexedDB `mitaii-ocr` (`blobs`, `models`, `videos`) | `store.ts` |

The recogniser's page is the voices' page (`lib/tts/bridge.ts` `callPageHost`). The models unload
after 90 s without a read. The page is then closed, unless a voice is loaded, and a loaded reader
likewise keeps the voices from closing it (`addPageUser`).

**Download.** Settings → Reading from the picture: one switch downloads the 23.1 MB with the voices'
fetch-and-checksum code (`fetchChecked`, generalised from `lib/tts/download.ts`), the same Hugging
Face permission, resuming from the files already stored. Further settings: Remove, "start by itself
when a video has no subtitles" (default on), where the subtitles are (find by itself / bottom / top),
"forget what was read". The page says that lines appear a moment after they show and that reading
costs some computer power.

**In the session.** When reading is on, the text reader is downloaded and the language has a reader
(Chinese, Japanese, German and the Latin-script languages of the catalog; others say "not available
yet"), every video's track list holds "Read from the picture" (origin `picture`). It is never picked
over a real track. It starts:
- by itself, when a site finds no track (the session's "no subtitles" path, generic pages and the
  player page). In that case it stops again after 60 s of playback with nothing found.
- from W30's Bilibili adapter through `VideoSession.offerPictureReading('no-track')`, which also tells
  a learner who has not set it up how to.
- when chosen in the subtitle list.

Its cues are ordinary cues: lookups, word states, the transcript and mining work as on any track,
and a card's sentence is the read line (**Tested**).

**Kept per video.** Cues, the stretches already read and the band found are saved under the
session's title key and language (the newest 300 videos are kept). Seeking back into a stretch read
before, or reloading, shows the lines without reading a band again (**Tested**: 0 bands read).

**Pictures that cannot be read.**
- A video from another site without CORS (tainted canvas): "This video’s picture can’t be read: it
  comes from another site that doesn’t allow it." (**Tested**)
- A video with media keys that keeps giving black frames: "This site protects its video…" (unit
  tests; no Widevine title was read in this wave).
- A black frame without media keys is a dark scene and holds no subtitle.

**Measured** (the 26 s test videos: 960×540, six German or six Chinese lines in Noto Sans CJK 36 px,
white with a black outline, over a moving gradient with grain; one hidden browser on the shared
8-thread laptop; CPU from `/proc` over the browser's whole process tree):

| | Chromium 159 | Firefox 162 |
|---|---|---|
| German lines read exactly | 6/6 | 6/6 (one read as “Erwohnt” for “Er wohnt”: the check ignores spaces) |
| Chinese lines read exactly (player page) | 6/6 | 6/6 |
| Line shown after it appears on screen | 0.43–1.2 s, median 0.58 s | German 0.68–1.03 s, median 0.81 s; Chinese 0.25–0.72 s |
| Bands read in 25 s / recogniser time per band | 13 / 286 ms | 13 / 278 ms |
| CPU while reading (without reading) | 53 % (14 %) of one core: extension process 24 %, the video page 16 % (6 %) | 52 % (32 %) of one core: content processes (video page and extension together) 37 % (16 %), main process 10 % (13 %) |
| Dropped video frames | 0 of 630 | 0 of 626 |
| Biggest process with the reader loaded | extension renderer 330–470 MB | largest content process 390 MB while reading German, 560 MB after Chinese; main process 590 MB |
| After 90 s without reading | offscreen document closed | hidden background frame closed (the content process's resident memory had not fallen yet when checked) |

Firefox needed one fix: a content script's canvas belongs to the page, and `putImageData` refused
pixels the content script owns ("Failed to extract Uint8ClampedArray from ImageData (security check
failed?)"). `sampler.ts` now copies them into the page with `cloneInto` before making the JPEG.
Firefox's processes are counted differently (its extension runs in a content process like the
pages), so only the totals compare across the two browsers.

The recogniser's own share is close to W27's estimate (about one band a second at 0.29 s, 15 % of
a core). The page's extra cost is mostly the overlay drawing words, which the baseline without a
line did not have. Playback did not stutter.

**A real Bilibili episode.** 罗小黑战记 ep32374, logged out from Germany, with W30's adapter: the
"Read from the picture" track chosen in the session read “就叫…小黑吧” at 84 s, the same line in
Chromium 159 and Firefox 162 (**Tested**, `ocr.mjs --only bilibili`). One line was checked, not a
whole episode's accuracy. On a bangumi episode without a track (灵笼 ep277090, 新世界加载中 ep1840773)
W30 saw the offer to read the picture appear.

**Still open.** Reading ahead of playback (section 5); a top band *and* a bottom band at once;
accuracy over a whole real episode; a Widevine title (expected: the "protects its video" message);
whether the Firefox content process gives its memory back soon after the reader unloads.

## 9. Real time (wave 8, W38)

Goal: each line shows about 0.2 s after it appears, with its true start and end, none missed (0.4 s
lines included), never half-faded or garbled, no flicker, no dropped frames. The design is in
`docs/architecture.md` section 49: the band's text mask on every frame the video presents, the change
dated to its frame, the line read once two frames agree, only the text rows found in the mask sent
as raw pixels to the recogniser (no detector), newest change first.

**The benchmark.** `packages/e2e/ocr-bench.mjs` (README section of `packages/e2e`). Per line: when it
appeared, when mitaii showed it, what it showed; lines missed, flicker, garbled lines, CPU of the
browser's whole process tree from `/proc`, dropped frames, and where the time goes (`ocr:trace`).
"Before" is commit 3870992 (wave 7) run with the same benchmark from a separate checkout; "after" is
this wave's W38 code with W39's reading ahead off (`--ahead off`, the default), so the live reader
is what is measured. One hidden browser at a time on the shared 8-thread laptop, which other agents
were also using: CPU figures vary by ±10 points from run to run.

**Fixture** (38 s, 960×540, 30 fps: 27 Chinese lines, many back to back, nine of 0.4–0.6 s, three
fading in and out, a line growing word by word, two two-line subtitles; the truth is the script):

| | Chromium 159 before | Chromium 159 after | Firefox 162 before | Firefox 162 after |
|---|---|---|---|---|
| Lines shown | 20/27 | **27/27** | 19/27 | **27/27** |
| Exact at once | 20 | 27 | 19 | 27 |
| Shown after it appears: min–max | 288–823 ms | 201–450 ms | 255–659 ms | 191–413 ms |
| Median / 90 % within | 587 / 743 ms | **237 / 406 ms** | 383 / 622 ms | **255 / 381 ms** |
| Flicker, garbled | 0, 0 | 0, 0 | 0, 0 | 0, 0 |
| Recogniser per band | 256 ms (detector + recogniser) | 121 ms (recogniser only) | 256 ms | 119 ms |
| CPU of one core | 46 % | 60 % | 69 % | 71 % |
| Dropped frames | 0/1116 | 0/1122 | 0/1118 | 0/1121 |

(The final runs, with every change below in. A run before the masks were ANDed with the previous
frame's had medians of 192 and 215 ms: keeping only what holds still settles one frame later, the
price of reading real pictures correctly.)

Missed before: the short lines (真的吗？ 0.4 s, 好啊！, 什么？ 0.45 s, 对。 0.4 s, 再见！ 0.4 s) and lines
following them, which a look every 0.5 s skips. Where the time goes after (Chromium, per new line):
change → settled 33–40 ms (one frame), sent to the recogniser at once, recogniser 120–150 ms, round
trip 2–3 ms more; the rest is the overlay drawing the line. Every one of the 30 bands was read
without the detector.

**The owner's test video** (YouTube `p8_ZVtJtilQ`, a Chinese talk show with fast speech, 720p,
white subtitles without an outline over a busy set; 0–121 s, 77 lines). The truth is the
benchmark's reference pass: every frame's text mask with reading off, each settled line photographed
and read once with the detector. Its first pass let a mid-roll advert through and recorded the
advert's lines on the advert's own clock; those were cut (the pass now stops where time goes back,
and leaves out frames while YouTube shows an advert). The line already on screen at 0 s cannot be
dated and is left out; rows without a Chinese character (a misread "000") are left out of a line.

| | Chromium 159 before | Chromium 159 after | Firefox 162 after |
|---|---|---|---|
| Lines shown | 45/76 | **76/76** | **76/76** |
| Exact at once | 28 | 74 | 75 |
| Character errors | 6.7 % | 0.7 % | 0.2 % |
| Median / 90 % within | 605 / 1,486 ms | **283 / 452 ms** | **285 / 457 ms** |
| Garbled, flicker | 21, 0 | 1, 0 | 1, 1 |
| Recogniser per band | 269 ms | 174 ms | 170 ms |
| CPU of one core | 64 % | 87 % | 73 % |
| Dropped frames | 0/3636 | 0/3650 | 0/3636 |

("Before" was run with the same benchmark from commit 3870992 and scored afterwards against the same
cleaned reference.) The one "garbled" line in both browsers is 怎么会 at 86.1 s, text that matches
no reference line: the reference pass did not photograph it. Where the time goes (Chromium, per new line): change → settled 64 ms (about two
frames), → sent 102 ms, recogniser 171 ms. On this video the recogniser, not the frame path, keeps
the median near 0.28 s rather than 0.2 s: the lines are long (10–13 characters), and about a third of
the bands read are scenery between lines that keep it busy when the next line comes. Firefox before
was not measured on this video.

**Bilibili** (`ep32374`, an animated episode, 852×480, 60–240 s, 59 lines; white subtitles with a
thin outline over drawings of white areas edged in black). The reference pass's own mask also missed
most changes here (48 lines found only by its once-a-second check), so start times are only exact to
a second for those, and "delay" means little.

| | Chromium 159 before | Chromium 159 after | Firefox 162 after |
|---|---|---|---|
| Lines shown | 36/59 | **37/59** | **42/59** |
| Exact at once | 26 | 31 | 33 |
| Character errors | 6.0 % | 3.2 % | 4.1 % |
| Median / 90 % within | 436 / 885 ms | 323 / 684 ms | 297 / 630 ms |
| Garbled, flicker | 5, 1 | 3, 3 | 3, 1 |
| CPU of one core | 42 % | 58 % | 63 % |
| Dropped frames | 0/4324 | 0/4327 | 0/4325 |

Not met here: 17–22 lines over busy drawn scenes are still missed. Two things were found and fixed
(below: boxes that fill the band go to the detector; a band read as empty is checked again every
second), from 16/59 before them; a line too small a part of a busy mask to count as a change still
waits for the next check, and lines of a second or less can fall between two checks.

**What it took** (each **Tested** with the benchmark):
- *Frames at frame rate.* `requestVideoFrameCallback` exists in both browsers and in content
  scripts (Chromium: 150 callbacks in 5 s at 30 fps, also from an isolated world; Firefox: 116 in 5
  s). Two traps of the test harness, not of the reader, first made it look as if frames arrived 1–4
  times a second: after the welcome tab closed, the helper tab was in front and the video's tab ran
  in the background; and a page with the browser's own controls (`<video controls>`) in the hidden
  window is told of one frame a second in Chromium. The benchmark and `ocr.mjs` now bring the video's
  tab to the front and their pages have no `controls`.
- *Pixel-by-pixel masks.* With a one-pixel tolerance, two Chinese lines of about the same length
  differed by only 0.28 (你再说一遍。 → 我说我饿了。), under the threshold: the change was never seen and
  the line was missed or the old one stayed up. Compared pixel by pixel, one line's frames differ by
  at most 0.06 and two lines by at least 0.70 (all 27 fixture lines, offline).
- *The detector skipped.* Recognising only the boxes found in the mask halves the recogniser's time
  (256 → 120–150 ms). When no box reads confidently, the host runs the detector after all.
- *Every second frame while still.* After 0.25 s without a change only every other frame is looked
  at: 691 of 1,119 frames looked at in the fixture, the same lines and timings.
- *Tight boxes on a real picture.* White subtitles without an outline over a lit set: the rows
  of the mask included scenery beside the text, the boxes were three times the text's height and
  were misread or dropped. Finding each line's rows again from its own columns took the box path from
  37/80 to 76/80 frames exact (offline, the same recogniser, the reference's photos). Boxes that are
  both small and sparse (scenery) are left out: a quarter of the recogniser's work, accuracy the
  same (132/142 frames exact either way).
- *Only what holds still.* Each frame's mask is ANDed with the previous one, so the edges of moving
  scenery do not count as text; text appearing on an empty band keeps the earlier frame as its start.
- *No detector for scenery.* When the boxes read as nothing or a stray letter, the detector used to
  look again: 41 of 149 bands, 280 ms each, and in none of the frames where this happened did the
  detector find a line (offline, all frames of the reference). It now looks only when a box nearly
  read (two characters or more just under the confidence needed). Recogniser per band 195 → 165 ms,
  median 321 → 299 ms, 90 % within 585 → 468 ms (Chromium).
- *The focus keeps the middle.* After a line, the mask is compared only around where the text was,
  so scenery elsewhere is no change. When all that settled between two lines was a stray digit at
  the side, the next line, in the middle, was outside the focus and never seen (差三年, 0.6 s). The
  middle 40 % of the band is now always compared.
- *The detector for drawings.* In an animated episode the drawing's white areas edged in black fill
  the text mask, and the "line" found in the mask is the whole band; read as a box it gives nothing.
  A box taller than 0.12 of the band's width, or filling 70 % of a band narrowed to the subtitles,
  now goes to the detector: 89/100 of the episode's photos read exactly against 35/100 (offline),
  and no subtitle frame of the YouTube video has such a box. A band read as nothing whose mask is not
  empty is read again every second. Bilibili 16/59 → 37/59 (Chromium) and 42/59 (Firefox).
- *Not worth it.* Drawing a frame's band costs a fixed 4–6 ms whatever its size (a 640 px band, the
  full-size band, or WebCodecs `VideoFrame.copyTo` of the band's rows, in both browsers): it is the
  readback from the video decoder. The message path costs 2–3 ms a band with raw pixels, so moving the
  recogniser into a frame inside the page would gain little.

### 9.1 German lines: the lost spaces and the time per line (W42)

**What was seen.** In Firefox 162, `ocr.mjs` read two of the six German fixture lines with words run
together ("Das Wetterist schön, aberkalt.", "Erwohnt seit zwei Jahren in Berlin."), every time; in
Chromium 159 all six were right. The check passed anyway, as it compared lines with all whitespace
removed, and cards and lookups got the merged words.

**The cause (Tested).** Not Firefox, the boxes or the text clean-up, but a near miss in the recogniser
that the grain of each frame decides. `packages/e2e/ocr-frames.mjs` captured the fixture's frames as
each browser draws them (paused mid-line, 0.2 s after a line appears, and while playing), and
`ocr-accuracy/frames.ts` read them in Node exactly as the live reader does (mask, boxes, recogniser):

- The boxes are the same in both browsers to a pixel (e.g. 374 × 28.8 at the same place), and the
  same height as the Chinese lines' boxes (the mask's rows include the capitals and most descenders).
- Frames from *both* browsers lose gaps: 12/18 Chromium frames and 15/18 Firefox frames were exact with
  spaces. Firefox lost "Wetter ist" and "aber kalt" in 3 of 3 frames; Chromium lost "trinkt jeden" in
  3 of 3 and "Er wohnt" in 2 of 3. The live run just met different frames in each browser. The
  detector path loses them too (31/36). Frames of the same video decoded by ffmpeg read right either
  way.
- The recogniser's output at a lost gap: the space class scored 0.33–0.45 while the blank won (greedy
  CTC drops the gap); inside words the space class stayed under 0.02. The fixture's font is Noto Sans
  CJK, whose Latin word spaces are narrow, at 36 px in a 960 px picture: the gap is small, and grain
  tips it either way.
- Not English either: `looksEnglish` takes none of the 119 German rows of the accuracy set and the
  test lines for English, run together or not, so German is never sent to the detector by
  `noneInLanguage` (unit-tested in `host.test.ts`).

**The fix.** `ctcDecode` keeps a space where the blanks won between two characters but the space class
reached 0.2 (`SOFT_SPACE`) in one of those steps, never next to Chinese, Japanese, Thai, Lao, Khmer or
Burmese characters or CJK punctuation (`paddle.ts`, option `softSpace`, 0 turns it off). Offline: all
72 German frame reads exact with spaces (both browsers, boxes and detector). On the accuracy set's 102
German lines, exact with spaces: 96 → 96 from the boxes, 98 → 99 with the detector; no line gained a
wrong space (thresholds tried: 0.02 to 0.3 from the boxes, 0.1 to 0.3 with the detector). On all of
its Chinese and Japanese lines one reading changed: a misread romaji row ("まsLIFAa" → "まs LIFAa"). Two of the captured line crops that lost their
gaps are kept as test data (`lib/ocr/testdata/`) for the real-model test, which fails without the fix.
`ocr.mjs` now compares German with its spaces, fails on a line shown with words run together, and has
a Japanese step.

**Time per line.** Every German band was read from the mask's boxes, without the detector (13 of 13
in both browsers). What remains is the width of the lines: the fixture's German lines are 374–470 px
wide against 232–406 px for the Chinese ones, so the recogniser, which scales each line to 48 px high,
reads an input about 1.7 times wider: about 300 ms against 140 ms per band (Node, one thread). The
413 ms per band the lead measured in Firefox came from the same reads on a busy machine: the same
code read 229 ms per band in the next run (**Tested**, `ocr.mjs`; the load is **Assumed**, other
agents' runs). One cost was ours: the mask's boxes hug the letters, so each line is enlarged a lot to
48 px. The boxes are now read with a tenth of their height added above and below (`boxPadY`, the
line keeps its box): every read 16–19 % faster on the fixtures (German 289 → 235 ms, Chinese 279 →
234, Japanese 387 → 314, all still exact), and on the accuracy set Chinese 2.89 → 2.52 % and Japanese
11.16 → 10.29 % character errors, German 1.21 → 1.24 % (one line of 102 lost the space after a comma),
offline, boxes path, interleaved on the same machine.

**Live, both browsers** (`ocr.mjs`, final code; other agents' tests ran at the same time, so absolute
times vary by a hundred milliseconds or more between runs):

| | Chromium 159 | Firefox 162 |
|---|---|---|
| German before (lead's run, spaces ignored) | 6/6, median 153 ms (*), 352 ms per band | 6/6, two run together; median 728 ms, 413 ms per band |
| German after (spaces compared) | **6/6**, median 519 ms (399–585), 230 ms per band | **6/6**, median 525 ms (408–557), 220 ms per band |
| Chinese after | 6/6, median 423 ms, 119 ms per band | 6/6, median 451 ms, 127 ms per band |
| Japanese after | 6/6, median 563 ms, 139 ms per band | 6/6, median 333 ms, 145 ms per band |
| German bands read without the detector | 13/13 | 13/13 |

(*) That run showed lines up to 169 ms *before* they appear, which only lines read earlier can do;
W42's first run with the spaces fixed (no taller boxes yet) showed German 563–799 ms late in
Chromium, on a busier machine.
Per new German line (medians, final runs): settled 120 ms after the change (three frames at 25 fps),
sent at once, read in 215–225 ms, shown 50–92 ms later. German now shows 70–100 ms after Chinese in
both browsers (Japanese: 333 ms in Firefox, 563 ms in Chromium), the difference being the
recogniser's time for its wider lines.

**Japanese** (6 lines of kana and kanji, the same fixture): 6/6 exact in both browsers, read from the
boxes, about as fast as Chinese; nothing of the German cause (no spaces to lose; no soft space is
added next to kana or kanji).

## 10. Reading accuracy (wave 8, W40)

Goal: what mitaii reads is right. That means the line's exact characters, sensible punctuation, no
stray characters from the background, and the same reading across the frames of one line. Claims
are **Tested** with the benchmark below, in Node 26 on one WebAssembly thread on the shared laptop,
2026-12-16. Times are upper bounds: other agents' browsers were running.

**The benchmark** (`packages/e2e/ocr-accuracy/`, README there). There are 469 subtitle lines whose
text was checked by eye against the frame, plus 10 frames with no subtitle, where anything read is
wrong. The frames themselves are not in git. `capture.mjs` captures them again from the sources and
times in a hidden Chromium, as the sampler cuts them: the bottom 40 % of the frame, at most 960 px
wide.

| Source | Language | Lines (no subtitle) | What makes it hard |
|---|---|---|---|
| The owner's talk-show clip (YouTube p8_ZVtJtilQ, 720p) | zh | 147 (5) | fast speech, a red hashtag banner above the line, a vertical logo at the side |
| 罗小黑战记 ep32374 (Bilibili, 360p logged out) | zh | 60 (4) | thin outline on pale scenes, small text, signs in the picture |
| Easy Japanese street interviews (YouTube qK--SAlGD0Q) | ja | 98 (1) | Japanese, romaji and English lines at once, a shirt print behind the text |
| Easy German street interviews (YouTube 6gr5wvJpxCU) | de | 90 | German over English, a katakana print and letters on shirts |
| W27's synthetic set (section 4, six styles over *Tears of Steel*) | zh-Hans, zh-Hant, ja, de | 74 | the styles; bilingual and two-line cues |

Four lines are marked unsure (诶 or 唉; a dash that may be ー). The drafts came from the reader
itself and were corrected by eye. A misreading that is the same in every frame could only be caught
that way, and 64 of the 395 real lines were corrected (15 talk show, 19 Bilibili, 22 Japanese,
8 German).

**Results** (v6 tiny detector + v6 small recogniser, as shipped, with the clean-up below; CER is
character errors over the true line's length after NFKC, without spaces):

| Language | Lines | CER | CER without punctuation | Exact lines | Text read where there is none | Time per line read |
|---|---|---|---|---|---|---|
| Chinese (simplified) | 245 | 0.89 % | 0.26 % | 237 (97 %) | 1 of 9 | 220 ms |
| Chinese (traditional) | 12 | 0 % | 0 % | 12 (100 %) | – | 263 ms |
| Japanese | 110 | 3.14 % | 3.18 % | 96 (87 %) | 0 of 1 | 234 ms |
| German | 102 | 0.06 % | 0 % | 100 (98 %) | – | 272 ms |
| **All** | 469 | **0.98 %** | 0.74 % | **445 (95 %)** | 1 of 10 | 238 ms |

By source: talk show 147/147 exact (0 %), Bilibili 52/60 (3.78 %; 1.27 % without punctuation),
Japanese street 84/98 (3.53 %), German street 89/90 (0.04 %), synthetic 73/74. Without the clean-up
the same reads score **53.8 %** CER and 46 % exact lines. Most of that is the English, romaji and
banner lines the reader joined in: talk show 9.9 %, Bilibili 8.8 %, German 76 %, Japanese 100 %.

What is still wrong:
- **Bilibili 360p:** a first or last character lost on pale backgrounds (刚才一定… read as 一定…,
  明天… as 天…), and `……` against `…`.
- **Japanese:** ふぁ read as ふあ, in seven lines of one word. The small kana's size is lost at
  this resolution, and ふあ is a real spelling too (ふあん), so no rule fixes it. There are also six
  frames where a big shirt print merges with the line.
- **German:** one line where ` - ` between two `...` was read as nothing.
- **Talk show:** the banner frame with no subtitle (上微博，参与#…话题讨论): a whole centred line, kept.

**Models compared** (same benchmark and clean-up; licences: all PaddlePaddle exports, Apache-2.0;
download includes the 1.8 MB detector unless the row changes it):

| Detector + recogniser | Download | All: CER | Exact lines | zh | ja | de | Time per line |
|---|---|---|---|---|---|---|---|
| **v6 tiny + v6 small (shipped)** | 23.1 MB | **0.98 %** | **445 (95 %)** | 0.89 % | 3.14 % | 0.06 % | 238 ms |
| v6 tiny + v6 small, int8 MatMul weights | 15.6 MB | 0.98 % | 444 (95 %) | 0.94 % | 3.07 % | 0.06 % | 231 ms |
| v6 tiny + v6 small, int8 everywhere | 7.4 MB | 2.01 % | 396 (84 %) | 2.18 % | 4.88 % | 0.65 % | 191 ms |
| v6 tiny + v6 medium | 78.5 MB | 1.23 % | 441 (94 %) | 0.99 % | 3.27 % | 0.47 % | 825 ms |
| v6 tiny + v5 mobile | 18.5 MB | 1.94 % | 402 (86 %) | 2.73 % | 3.27 % | 0.87 % | 192 ms |
| v6 tiny + v6 tiny | 6.3 MB | 18.4 % | 317 (68 %) | 2.18 % | 79 % (no kana) | 0.53 % | 102 ms |
| v6 tiny + Latin v5 mobile (German only) | 9.8 MB | | | | | 0.59 % (92 of 102) | 168 ms |
| v6 tiny + English v5 mobile (German only) | 9.6 MB | | | | | 1.00 % (86 of 102) | 163 ms |
| v5 mobile + v6 small | 26.1 MB | 3.92 % | 426 (91 %) | 4.22 % | 5.88 % | 2.67 % | 294 ms |
| v6 small + v6 small | 31.2 MB | 1.93 % | 442 (94 %) | 2.98 % | 2.20 % | 1.21 % | 338 ms |

The zh column is simplified Chinese (245 lines). Traditional (12 lines) is 0 % with v6 small and
medium, 0.8 % with v5 mobile, and 9.4 % with v6 tiny. The comparison runs used the clean-up as it
stood during the day. Its last changes moved the shipped set's result by one or two frames. The
padding (`padX` 0.5) was tuned for the v6 tiny detector's boxes, which is part of why the v5 detector
and the v6 small detector do worse here than in section 4. The small detector reads Japanese
better (2.20 %), and Chinese and German worse.
Medium reads Japanese small kana better: 101 of 110 lines exact against 96, and ふぁ right in 6 of
7 lines. But at about 0.9 s a line it is too slow for reading live. It could suit reading ahead
of playback (W39), where a second per line is affordable.

**Chosen.**
- **Chinese, Japanese and German: v6 small, as before.** It is the most accurate recogniser that can
  ship. Medium is 76.5 MB for no gain overall (1.23 %, and
  German worse), at 3.5 times the time. The v5 mobile recogniser is three times as wrong on
  Chinese.
  v6 tiny has no kana and reads traditional Chinese badly.
  For German the Latin (8 MB) and English (7.9 MB) v5 recognisers are 40 % faster but make ten
  and seventeen times the errors (0.59 % and 1.00 % against 0.06 %), so German keeps v6 small too.
  The catalog chooses by language (`ocrModelFor`), and one set is the best for all three measured
  languages.
- **int8 weights: a smaller download, prepared but not switched on.** Quantising only the MatMul
  layers keeps the accuracy (0.98 %, 444 of 469 exact) and cuts the recogniser from 21.2 to 13.7 MB
  (the whole download from 23.1 to 15.6 MB). It is not faster. Quantising the convolutions as well
  (5.5 MB) is about 20 % faster but doubles the errors (2.0 %), so it was not chosen. Hugging Face has
  no int8 export, so the file must come from the packs repository. It is ready in
  `target/w40/packs/ocr/ppocr-v6-small-rec-int8/` with a SHA-256 list, the Apache licence and a README
  naming the change. `packages/e2e/ocr-accuracy/quantise.py` makes it again byte for byte.
- **Input size: 48 px high, at least 320 px wide, as before.** The exported recogniser accepts only
  height 48 (other heights fail in ONNX Runtime). Letting short lines be narrower than 320 px saves
  10–17 % time per line but loses two Chinese lines (one a wave dash read as 一). 0.5 of the line's
  height of picture is kept on each side of a detected line before reading (`padX`, new in
  `paddle.ts`). That one setting took Bilibili from 7.6 % to 4.6 % CER: the detector's boxes cut
  into the first and last characters. A wider margin of 0.8 helped Bilibili more but hurt Japanese.
  A margin above and below, or upscaling small bands before detecting, did not help (11–14 % on
  Bilibili).

**The clean-up** (`lib/ocr/text/`, 26 unit tests). It runs on each band's lines in the page that
reads them (`live.ts`, when the language is known), where the band's width is known:
- *Reading order:* pieces are grouped into rows (by vertical overlap and centre) and read top to
  bottom, left to right. A piece separated by a gap of 2.5 line heights is set apart. Chinese and
  Japanese pieces join without a space.
- *What is not the subtitle:*
  - Subtitles are centred. Beside a centred line, a piece far off centre, or a smaller one that is
    not quite centred, is a banner or a logo; so is a short piece of up to 4 CJK characters far to the
    side.
  - Among confident pieces, an unsure one or one far taller than the rest is scenery, unless it holds
    the only line in the subtitle's language: the detector can merge the line with a print behind it.
  - A character or two stretched over a wide box, read without full confidence, is a shape.
  - A lone Latin letter beside a line is a sign.
- *The other language:* a translation line is set aside. For Chinese and Japanese that is a line
  without Han or kana; for German, a line whose small words are English (with words both languages
  share counted for neither).
- *Characters:*
  - Full-width letters and digits are made ordinary.
  - Characters outside the language's scripts are dropped.
  - Lone strokes at a line's edges are dropped (`|`, `丨`, `l`, `_`), and so are a dash stuck to the
    start of a Chinese or Japanese line and letters stuck after its final `。！？`.
  - Lookalikes are fixed by the script around them:
    - Chinese: katakana ロカエニタトハー → 口力工二夕卜八一.
    - Japanese: 一 → ー after katakana; エ/工 and カ/力 by their neighbours; フア → ファ.
    - German: `lch` → `Ich`, and `B` → `ß` between lowercase letters.
- *Punctuation:* full width after Chinese and Japanese (`,` → `，` or `、`, `...` → `…`, `~` and a
  final `-` → `～`), ordinary width in Latin-script lines, with no space before it.
- Simplified and traditional characters are left as read.

**Voting across frames** (`voteText`, `packages/e2e/ocr-accuracy/vote.ts`): every line that stayed
on screen for 3 or more frames 0.5 s apart was read in each frame and the readings were combined
(clean-up as of the morning's first rules). A
character majority around the reading closest to all others is weighted by confidence.

| Source | Lines on screen for 3+ frames | First frame | Average frame | Vote of the first 3 | Vote of all | Exact: first frame → vote |
|---|---|---|---|---|---|---|
| Talk show | 80 | 0.66 % | 0.38 % | 0 % | 0 % | 79 → 80 |
| Bilibili | 29 | 3.17 % | 2.96 % | 2.86 % | 2.86 % | 25 → 26 |
| German street | 80 | 0.15 % | 0.11 % | 0.04 % | 0 % | 78 → 80 |
| Japanese street | 74 | 0.78 % | 0.82 % | 0.78 % | 0.78 % | 66 → 66 |

Voting fixes most of what a single frame gets wrong, and three frames are nearly enough. It does not
help where every frame is read the same wrong way (Japanese ふあ). It is built and tested in
`lib/ocr/text/vote.ts`. Wiring it into the live timeline (re-reading a line on screen and voting) is
left to the real-time reader's owner, because it decides how often a line is read again.

**The live reader's boxes** (`bench.ts --path boxes`: line boxes from the text mask, as W38's real-time
reader does, the detector only when no box reads confidently). With the same clean-up:

| | Detector boxes | Mask boxes |
|---|---|---|
| All | 0.98 % (445 exact) | 4.01 % (414 exact) |
| Talk show | 0 % | 0.18 % |
| Bilibili | 3.78 % | 8.19 % |
| Japanese street | 3.53 % | 12.53 % |
| German street | 0.04 % | 1.24 % |
| Synthetic Chinese | 0 % | 6.27 % |

The mask's boxes are looser: 120–150 px high around 38 px characters, with pale scenery inside. On
the bilingual sources they sometimes merge the subtitle with what is behind it. The host (`host.ts`) falls back
to the detector only when no box reads confidently. Here one always does: the English or romaji line.

**Still open:**
- Voting in the live timeline.
- A detector fallback when the mask's boxes read nothing in the subtitle's language.
- The int8 recogniser, once published.
- Korean and other scripts: their own PaddleOCR recognisers, not measured.
- A few more sources per language, and transition frames (the first frame a line is on screen)
  measured on their own.

## 11. Reading ahead of playback (W39)

Live reading (sections 8 and 9; accuracy in section 10) can only show a line after it has
appeared: the picture must be drawn, compared and recognised first. W39 reads the picture ahead of playback instead, on a hidden
second copy of the video, so a line read once is shown the moment it appears. Claims are marked
**Tested** (in Chromium 159 and Firefox 162 unless one is named, hidden test window, a shared busy
machine), **Documented** or **Assumed**. Code: `packages/extension/lib/ocr/ahead/`; checks:
`packages/e2e/ocr-ahead.mjs` (the extension) and `packages/e2e/ocr-ahead-probe.mjs` (the page-world
half alone on a real site).

### 11.1 What is feasible

| Source | How the copy is made | Verdict |
|---|---|---|
| A plain video file (`<video src="….mp4">`, a local file in the player page) | A second, hidden, muted `<video>` on the same address in the content script's or player page's own world | Built. **Tested** in both browsers: every line of a fast Chinese test video read before it appeared and shown on time (11.3) |
| An MSE site (YouTube, Bilibili): the video comes in pieces through `SourceBuffer.appendBuffer` | A page-world hook records the pieces of the video buffer (the "tee") and replays them into a second `MediaSource` on a hidden video (the "replica") | Built. **Tested** on YouTube and Bilibili in Chromium and Firefox: the copy stays up to about 72 s ahead of playback (11.3) |
| Demuxing the pieces and decoding with WebCodecs (option b of the brief) | — | Not built: see 11.5 |
| Protected video (EME: `video.mediaKeys` set, or an encrypted init segment: `encv`/`pssh`/`tenc` in MP4, `ContentEncKeyID` in WebM) | Never touched | Refused by design; live reading's "protects its video" message is unchanged |
| MSE inside a worker (`MediaSource` from a dedicated worker, Chromium 108+, **Documented**: developer.chrome.com/blog/mse-in-workers) | The page-world hook cannot see a worker's buffers | Not feasible from a content script; falls back to live reading. Neither YouTube nor Bilibili used it when tested |

### 11.2 How it works

- **The page-world half** (`page.ts`, `tee.ts`, `replica.ts`) is installed at `document_start` by the
  two MAIN-world content scripts (`youtube-main.content.ts`; `generic-main.content.ts` everywhere
  except Netflix). `installTee` wraps `MediaSource.prototype.addSourceBuffer`,
  `SourceBuffer.prototype.appendBuffer`/`abort`/`changeType`, the `timestampOffset` and
  `appendWindowStart/End` setters and `MediaSource.duration`, and keeps, per **video** buffer only,
  the operations in order. It keeps nothing until the content script answers: an unanswered buffer
  keeps up to 24 MB for 30 s (enough to start from the beginning), then nothing; a tab where picture
  reading is wanted asks for 96 MB (`keep`), and the log is trimmed at segment boundaries (WebM
  `Cluster`, MP4 `moof`/`styp`/`sidx`/`emsg`/`prft`), always keeping the settings and the last init
  segment. An encrypted init segment marks the buffer and drops its log for good.
- **The replica** replays that log into its own `MediaSource` on a detached, muted `<video>` (the tee
  ignores it), one operation per `updateend`; after an `abort` it skips to the next segment start;
  on `QuotaExceededError` it frees what lies behind the playhead and tries again.
- **The copy for a plain file** is a second detached `<video>` on `currentSrc`, with the same
  `crossOrigin`. A `blob:` address on a web page goes to the page-world half; in an extension page
  (the player) a `blob:` is the extension's own and is copied directly.
- **The engine** (`engine.ts`) plays the copy faster than real time and takes frames: the rate
  starts at 8× and adapts (down to 1.5×) so frames stay 0.2 s of video apart; a timer paced to that
  takes the frames, each stamped with the copy's clock when drawn (11.4 shows why not the frame
  callback's time). After a start or a seek no frame is taken until a frame callback
  (`requestVideoFrameCallback`) shows frames from there (or 200 ms). A gap over
  three steps (timers came late) sets the rate down at once and rewinds over the hole. At most 6
  pictures wait for the recogniser (credit); the copy pauses until they are read.
- **Changes ahead** (`segmenter.ts`): the text mask of each frame (W38's `change.ts`), with pixels
  that never change over 50 frames removed (a channel logo in the band would make every frame "text"),
  is compared with the open segment's. One segment per line; the picture read is its second frame
  (the first may be mid-fade); W41: and again every second while the line stays (11.7). The ahead thresholds are stricter than live reading's: measured on fast
  Chinese lines at a 480 px mask, two different consecutive lines were 0.25–0.63 apart and one line's
  frames 0.00–0.01, and a four-character line covered 0.0016 of the band, so a change is 0.15 and
  "empty" is under 0.0006 (`AHEAD_CHANGE`).
- **The reading side** (`ahead.ts`, content script or player page) sends each picture through
  `ocr:read` (the same recogniser page as live reading; W41: as raw rows with their boxes where the
  mask allows, 11.7), turns the readings into cues with W38's
  `CueTracker` (one reading per frame time, so a line's edges are its frames') and hands final cues
  and the stretch they account for to the live reader through `AheadTarget.addAhead` (`types.ts`).
  The live reader shows them like its own and rests where they cover (W41: it keeps watching there
  and reads what reading ahead missed, 11.7). A stretch is final up to the
  start of a line still open, or the run's end minus a margin.
- **What to read next** (`plan.ts`): the first stretch not yet covered from the playhead (plus 1.5 s,
  0.1 s while paused; W41: 4 s) to 300 s ahead (W41: 120 s), within what the copy can decode (the replica's buffered ranges;
  the whole file for a plain copy). The copy keeps going while it is ahead of the playhead and less
  than 20 s past that stretch; otherwise it seeks there. It rests when the window is full, when
  nothing decodable is unread, and at the end.
- **Settings** → Reading from the picture → "Read ahead of playback" (on by default; off in wave 8,
  on again after W41, 11.7) and, where the
  Battery Status API exists (Chromium; Firefox removed it, **Documented**: MDN), "Also on battery"
  (on by default). Off, or on battery with that unticked, live reading works alone as before.
- **Falling back.** Anything that stops the copy (an unreadable or protected frame, a replica error,
  no answer from the page-world half within 1.5 s, a recogniser failure) only ends reading ahead or
  that run: live reading reads whatever is not covered. No setting or source change is needed.

### 11.3 Measurements

Fixture: 26 s of 960×540 video with 16 Chinese lines burned in, each on screen 1.0–1.6 s, some
back to back (`ocr-ahead.mjs`, made with ffmpeg and libass). "Shown" is when the overlay first showed
the exact line, minus when it appeared in the picture, sampled every 50 ms while playing.

| | Chromium 159 | Firefox 162 |
|---|---|---|
| Plain page: whole video read ahead | in 6.1 s, copy at 6.3×, 107 frames, 16 pictures, recogniser 242 ms each, 9 ms work a frame | in 6.1 s, copy at 8×, 103 frames, 16 pictures, 233 ms each, 8 ms a frame |
| Plain page: lines exact / shown after appearing | **16/16, −0.17 to 0.13 s, median −0.02 s** | **16/16, −0.10 to 0.15 s, median 0.08 s** |
| Plain page: bands read live while playing | 0 | 0 |
| Live reading alone (W38's reader, reading ahead off) | 14/16, 0.02 to 0.36 s, median 0.26 s, 17 bands read | 14/16, 0.07 to 0.35 s, median 0.29 s, 17 bands read |
| Player page (the file dropped in) | 16/16, −0.17 to 0.25 s, median −0.01 s, read in 16.0 s | 16/16, −0.11 to 0.24 s, median 0.03 s, read in 17.0 s |
| CPU while reading ahead (whole browser) | 127 % of one core for 6 s (extension process 90 %: the recogniser) | 106 % (tab 93 %) |
| CPU of live reading alone, while playing | 59 % | 58 % |
| Dropped frames of the video playing | 0 of 638 | 0 of 638 |

The live reader missed the same two lines in both browsers. Negative times mean the line showed
before it appeared, by at most 0.17 s: a line's start lies between two frames 0.2 s apart and is put
halfway.

Real sites, logged out from Germany, 90 s of playback with "Read from the picture" chosen (live
reading and reading ahead together):

| | Chromium 159 | Firefox 162 |
|---|---|---|
| YouTube, the owner's video (`p8_ZVtJtilQ`) | `av01.0.05M.08`; 153 s of video read ahead in 90 s, up to 74 s ahead of playback; 157 pictures → 99 lines; dropped 0 of 2714 frames; whole browser 109 % of one core (extension 62 %, page 30 %); page renderer 593 MB | `av01.0.04M.08`; 153 s read ahead in 90 s, up to 75 s ahead; 162 pictures → 99 lines; dropped 0 of 2712; 101 % of one core (tab 80 %); largest content process 528 MB |
| Bilibili 罗小黑战记 ep32374 | `av01.0.00M.10…`; 159 s read ahead in 90 s, up to 73 s ahead; 123 pictures → 24 lines (few lines in the opening); dropped 0 of 2165; 62 % of one core | `av01.0.00M.10…`; 152 s read ahead in 90 s, up to 73 s ahead; 124 pictures → 32 lines (few lines in the opening); dropped 0 of 2170; 66 % of one core |

On YouTube the probe (`ocr-ahead-probe.mjs`, the page-world half alone, Chromium) saw the replica
append every piece without an error or a skipped piece, the page's own video drop 0–1 of about 1,300
frames, and the page's renderer grow 30–60 MB. No line could be scored on the real sites: they have
no reference here (W38's `ocr-bench.mjs` scores live reading on them).

### 11.4 Findings on the way

- **A background tab starves the copy.** With the video's tab in front, a detached copy at 5× got 33
  frame callbacks a second and `setTimeout(…, 20)` fired 46–49 times a second (**Tested**, Chromium,
  plain page and player page). With the tab in the background (the test harness's welcome tab, closed,
  left the helper tab in front, as W38 also found), frame callbacks came about once a second (8–16 a
  second at 6–8× on a web page) and the timer 19 times a second idle, 7 while drawing; a fixed 8× copy
  left holes of 1.5–2.3 s of video and lost 13 of 16 lines. Since then the engine takes frames on a
  timer as well as on frame callbacks, sets its rate from the gaps it measures and rewinds over a
  hole: in the background tab it still read 16/16 lines (shown −0.28 to 0.30 s), which also covers a
  video in picture-in-picture with its tab hidden (**Assumed**: not checked in picture-in-picture).
- **Which frame is drawn, and when.** A 20 s video with each frame's number in its picture as two
  grey levels (`ocr-ahead.mjs --only lag`, 25 frames a second), played detached at 1–8×, drawn on a
  20 ms timer and inside every frame callback (**Tested**, tab in front):

  | Drawn frame minus … | 1× | 2× | 4× | 8× |
  |---|---|---|---|---|
  | the clock's frame, Chromium | 0 | 0 | +1.6 | +2.0 |
  | the clock's frame, Firefox | 0 | 0 | 0 | 0 |
  | the callback's frame, Chromium | 0 | 0 | 0 | 0 |
  | the callback's frame, Firefox | 0 | −1 | −1 | −3 |

  So no one source is exact in both browsers. The first build stamped timer frames with the clock
  minus a "trail" measured from frame callbacks, and also took frames in callbacks: in Firefox lines
  came about 0.15 s late (−3 frames at 8×), in Chromium the trail correction pushed them earlier.
  Every frame is now stamped with the clock when drawn: exact in Firefox, at most 2 frames (0.08 s)
  early in Chromium at 8×.
- **The clock runs before the frames after a start.** Right after `play()` from a seek, the first
  frames drawn showed a line 0.6 s before its time (**Tested**, Chromium); hence the settle gate.
- **A logo in the band** (the owner's YouTube video: 多数 第一人称 in the corner) makes every frame
  "text" and every line merge into one; removing static pixels and leaving out what is read inside
  the logo's box fixed it (**Tested**, Chromium probe).
- **YouTube keeps 27–73 s ahead** in its buffer while playing (**Tested**, Chromium, the owner's
  video), so on MSE sites reading ahead can never be further ahead than that: the copy follows the
  buffer (it reached 133 s at 60 s of playback).
- **Live reading's change threshold misses CJK line changes ahead of time**: with 0.35 (W38's live
  value), consecutive different Chinese lines at 0.25–0.32 apart looked the same (**Tested** offline
  on frames of the fast fixture). W38's pixel-exact comparison (section 9) is the live answer; ahead
  uses its own 0.15.

### 11.5 Option (b): demuxing and WebCodecs, not built

The brief's second option was to demux the teed pieces (mp4box.js for MP4, a WebM demuxer) and
decode with WebCodecs. Not built, because (a) does the same work with less:

- **Dependencies.** mp4box.js 2.6.0 is BSD-3-Clause (compatible), 2.5 MB unpacked (**Tested**,
  `npm view`). For WebM, jswebm (MIT) is unmaintained since 2022, and web-demuxer is FFmpeg in WASM
  with no licence field in its package (FFmpeg builds are LGPL or GPL), several MB (**Tested**, npm).
  YouTube served AV1 in MP4 to both browsers here, but serves VP9 in WebM to others (**Assumed**), so
  a WebCodecs path would need both demuxers. The tee's WebM handling (segment boundaries, encrypted
  init) is covered by unit tests only.
- **The same decode.** The replica uses the browser's own demuxer and decoder for every codec the page
  itself plays (AV1 on YouTube and Bilibili in both browsers, **Tested**), with the hardware decoder where the page's
  video has one. WebCodecs would decode the same frames at the same cost and still need drawing to a
  canvas for the mask; it would add a demuxer per container, codec-string handling and a frame
  scheduler.
- **What it would buy:** frames without a `<video>` element (no playback clock, no timer pacing, an
  exact timestamp on every frame). The rate adaptation, rewinding and settle gate above are the cost
  of not having that. If those prove fragile on more sites, (b) for MP4 only, with mp4box.js, is the
  next step (**Assumed**).

### 11.6 Cost and limits

- **CPU and battery.** Reading ahead does the same recognition as live reading, only earlier and in
  bursts: the recogniser runs back to back until the window (300 s, or the site's buffer) is read,
  then rests (W41: 120 s; it gives way to live reading's reads, and rests between its own 30 s or
  more ahead; measured cost in 11.7). Decoding and drawing the copy adds about 8–10 ms a frame at 5 frames a second of video.
  On a laptop on battery the burst costs about one core for a few seconds per minute of video
  (**Assumed** from the figures above; not measured on battery). "Also on battery" turns it off
  there, in Chromium only.
- **Timing** comes from the copy's clock, which Chromium's drawn frame runs ahead of by up to 2 frames
  at 8× (11.4): lines may show that much early there.
- The page can see and fake the bridge events (`mitaii-ahead-to-page`/`-from-page`) like any page
  script: it can send fake pictures' times (not text: pictures are read by the extension) or stop
  reading ahead. The same trust as the Bilibili adapter's bridge. The status mirrored into the page
  carries times and counts only, never text.
- Memory: up to 24 MB per video buffer for 30 s on every page with MSE before the content script
  answers, 96 MB while reading ahead (**Assumed** enough for 2–5 minutes of 1080p; measured: the
  renderer grew 30–60 MB on YouTube).
- Adverts: YouTube may play an advert in the same video element first; reading ahead starts again
  when the source changes. The real-site checks start reading after the advert (Firefox needed the
  advert skipped by seeking); reading ahead during an advert is not checked.
- Not checked: a long real episode end to end; seeking far on YouTube (the copy follows the new
  buffer, **Assumed** from the planner tests); several videos in one page; Safari.

### 11.7 As accurate as live reading (W41)

Wave 8 measured reading ahead with `ocr-bench.mjs --ahead on` against live reading alone and found
it on time but less right (56/76 YouTube lines exact at once against 74, 7 garbled; in Firefox no
YouTube line reached the overlay; on Bilibili 25/59 lines found against 37), so the lead turned it
off. W41 found these causes and changed the following (**Tested** with `ocr-bench.mjs` and unit tests
unless marked; code in `lib/ocr/ahead/`, the handover in `lib/ocr/live.ts`).

**Live reading is no longer blind where reading ahead has been** (`handover.ts`, `live.ts`). It keeps
looking at the band's text mask there (a millisecond or two a frame; reading costs hundreds). For each
change it sees, it uses the line read ahead when one starts within 0.35 s of it (`AHEAD_MATCH`), is
already on screen when the change settled (at most 0.15 s later, `AHEAD_LATE`) and was read surely
(0.8, `AHEAD_SURE`); otherwise it reads the band itself, without reusing an earlier reading of a
similar mask. A line read live in a stretch read ahead wins there (`withLive`): a different line read
ahead is cut back around it, a live line with the same text ends where reading ahead saw it end, and a
live line that is only the start of the line read ahead ("我是一" of 我是一个被诅咒的王子, read while
the line was still being drawn) is left out. A live line also ends at the latest where the next line
read ahead begins.

**What was wrong, and the change** (each seen in the benchmark runs or their logs):

- *Lines read live just before a stretch read ahead never showed.* A live line's end is held open
  while it is on screen; it overlapped the next line read ahead, and when two cues clash
  `mergeCues` keeps the surer one, which was the line read ahead. Fixed by `withLive` (above).
- *Short lines were dropped.* A line seen in one frame only needed a score of 1.01, i.e. never: "对"
  (0.26 s) and "你不要忘记" (0.33 s) on the owner's video were read right and dropped. Now 0.95
  (`AHEAD_SURE_ONE`). And a short line that reading ahead missed was taken for the next line read ahead
  ("才女", 18.83–19.2 s, matched to the line from 19.13 s): hence "already on screen" above.
- *Rows of a logo or a banner were kept* ("短视频创作者\n称", "第夏\n陈丹青老师"): W40's `cleanLines` is
  now applied to what is read ahead, with the picture's width (rows off to the side and rows in another
  language set aside), and lines read less surely than 0.8 are dropped (on Bilibili the lines over a
  near-white table were read as garbage at 0.59–0.79; lines read right scored 0.83 and up).
- *One picture stood for several lines.* Over a busy drawn picture the band's mask hardly changes from
  one line to the next: on Bilibili one picture covered 3 s and three lines. A line on screen is now
  pictured again every second (`AHEAD_RECHECK`, as live reading and the reference look again). Such a
  picture is read only where it pays: at least 10 s ahead of the playhead (`CONT_NEAR`), and while one
  of the last 12 read differently from the one before, otherwise one in three (`CONT_SEEN`,
  `CONT_EVERY`). Two pictures are one line only when they read at least 0.8 alike (`AHEAD_SAME`; at 0.7
  "它的舌头是蓝色的呢" and "猫的舌头是蓝色的么？" became one).
- *The detector missed or cut lines of small video.* Bilibili's ep32374 comes at 640 px: offline, the
  whole 640×144 frame read right, a 640×93 crop of the band did not, and the same crop scaled to 960 px
  read perfectly. Pictures for the detector are now scaled up to 960 px (`PICTURE_WIDTH`, with the
  page's canvas, `picture.ts`), and they reach 0.1 band heights above and 0.3 below the band
  (`BAND_ROOM`): some lines sat lower than the band learnt. The mask still looks at the band alone.
- *Live reading waited behind reading ahead, and reading ahead fell behind playback.* Both use the one
  recogniser, first come first served. On the busy machine of this wave (swap full, load 4–9) a picture
  through the detector took 450–500 ms in Firefox (W39 measured 233 ms): reading ahead, starting 1.5 s
  past the playhead, was less than a second ahead of playback for the first 15 s of the 38 s clip,
  and its reads made live reading's late. Now:
  - the copy sends a line as live reading does where it can: the rows the mask shows, as raw pixels
    with their boxes, read without the detector (`engine.ts rowsOf`; the JPEG and the detector only
    when the mask has no box that can be a line or a box touches the band's edge; the host also falls
    back to the detector when the boxes read as nothing or in another language). In Firefox a picture
    then took about 270 ms instead of 500 ms, and the 38 s clip was read to its end 15 s into
    playback instead of 25 s;
  - the copy starts 4 s past the playhead (was 1.5 s) when starting or overtaken: live reading has the
    lines in between;
  - a picture whose line would show before its read ended (the recent read time plus 0.2 s) is not
    read at all (`LATE_MARGIN`): that stretch stays live reading's;
  - reading ahead waits while live reading has a read under way (at most 3 s), and 30 s or more ahead
    of the playhead it rests twice as long as each read took (`AHEAD_EASY`);
  - it reads 120 s ahead (was 300 s): never caught up with, and less spent on video never watched.
- *A line read twice from two overlapping boxes* showed as two rows ("我忘了\n我忘了。"): the longer
  reading is kept (`withoutDoubles`).

**Firefox, no line on YouTube (wave 8).** Not reproduced with this code: YouTube in Firefox showed
76/76 lines with reading ahead on (below). The wave-8 log shows 138 bands read live and "covered 572"
frames skipped, which fits the first cause above (lines read live lost to the lines read ahead), but
that is **Assumed**. Seen instead this wave: in two Firefox runs, one with reading ahead off and one
with it on, the extension's background restarted during the pass and nothing more was read (the
benchmark notes "the background restarted"; the machine was out of memory, with kernel and earlyoom
kills of other processes in the journal at the time). Those runs were repeated and are not in the
table.

**Measured** with `ocr-bench.mjs` (W38's benchmark, unchanged), Chromium 159 and Firefox 162, hidden
test window, on a shared machine that was short of memory (swap full, load 4–9; the recogniser took
130–280 ms a band, against 120–160 ms in wave 8). The owner's YouTube video (`p8_ZVtJtilQ`, 0–121 s,
76 lines), Bilibili ep32374 (60–240 s, 59 lines, each case run twice), and the 38 s fixture (27 fast
Chinese lines). "Exact" is exact at once; delay is when the overlay first showed the line minus when it
appeared; CPU is the whole browser, in % of one core.

| Case | Live reading alone | With reading ahead (W41) | Wave 8, with reading ahead |
|---|---|---|---|
| YouTube, Chromium | 75/76 found, 75 exact, median 315 ms, garbled 1, CPU 89 %, dropped 38/3649 | **76/76, 76 exact, median 14 ms**, garbled 1, CPU 150 %, dropped 2/3647 (an earlier run of the same code without the last two small changes: 76/76, 76, −28 ms, CPU 111 %, 0 dropped) | 74/76, 56 exact, −51 ms, garbled 7 |
| YouTube, Firefox | 75/76, 74 exact, median 423 ms, garbled 1, CPU 100 %, 0 dropped | **76/76, 76 exact, median 8 ms**, garbled 1, CPU 102 %, 0 dropped (an earlier run without the last two small changes: 76/76, 76, 1 ms, CPU 123 %) | 0/76 shown |
| Bilibili, Chromium | 36/59, 30 exact, 323 ms, garbled 3, CPU 58 %; 34/59, 29 exact, 402 ms, garbled 3, CPU 74 % | **49/59, 43 exact, −198 ms**, garbled 4 (2 real lines, below), CPU 110 %; **50/59, 44 exact, −126 ms**, garbled 3 (2 real), CPU 127 % | 25/59, 24 exact, garbled 12 |
| Bilibili, Firefox | 39/59, 30 exact, 281 ms, garbled 1, CPU 62 %; 41/59, 30 exact, 300 ms, garbled 1, CPU 67 % | **48/59, 42 exact, −95 ms**, garbled 3, CPU 116 %; **47/59, 41 exact, −106 ms**, garbled 3 (1 real), CPU 119 % | 34/59, 30 exact, garbled 15 |
| Fixture, Chromium | 27/27, 327 ms, CPU 80 % | **27/27, median −12 ms**, CPU 88 %, 0 dropped | — |
| Fixture, Firefox | 27/27, 264 ms, CPU 86 % | **27/27, median 9 ms**, CPU 102 %, 0 dropped; one line shown, gone and shown again (alone: none) | — |

Dropped frames were 0–9 of about 4,330 on Bilibili either way. The medians on Bilibili are below zero
because most of its reference lines are dated only to the second ("coarse"); against the 17 lines
dated exactly, all 17 were found and exact with reading ahead, at a median of −64 and −57 ms in
Chromium and 18 and 14 ms in Firefox (alone: 16 found, 15 exact, 326 and 289 ms).

**Garbled lines, looked at one by one.** The benchmark counts every line shown that is not in its
reference. On Bilibili some are real lines the reference lacks: W40's lines checked by eye
(`packages/e2e/ocr-accuracy/lines/bili-ep32374.json`) have 是的 at 220.5 s and 恩 at 192.5 s, which
reading ahead showed right, and 诶？ at 102 s, which Firefox showed as 唉？ (a lookalike). The rest are
misreads, by both readers: the white lines over a near-white table at 155–165 s (和猫砂盆哦, 生间么,
是件么; also missed by live reading), a drawn picture read as a line (嗨 at 100.8 s, 印, 一0日, 一), and
the line 怎么会 on YouTube, which the reference has as part of another. Counting only misreads:
Chromium 2 and 1 with reading ahead against 3 and 3 alone; Firefox 3 and 2 (唉？ included) against 1
and 1. Reading ahead made the 嗨 at 100.8 s possible: reading ahead read nothing there and live
reading, which reads every change reading ahead has no line for, read the moving drawing; alone, it
had read that mask as nothing a moment before and did not read it again. Since then a mask read as
nothing is not read again in a stretch read ahead either (`live.ts`), but 嗨 still showed in one of
the two Firefox runs after that change.

**Verdict.** On YouTube, on Bilibili in Chromium and on the fixture, reading ahead meets the bar set
for it (at least as many lines found and exact at once as live reading alone, no more garbled lines,
median delay at most 0.1 s, the fixture 27/27). On Bilibili in Firefox it finds 6–9 more lines and gets
11–12 more exact at once, on time, but shows one or two more wrong lines a run (3 and 2 misreads
against 1 and 1). By the rule set for this wave the default would stay off; the lead turned it **on** (`settings.ts`)
with these numbers: 9 more lines found and 12 more exact a run outweigh one or two more misreads.

**End-to-end checks with the final code** (**Tested**, Chromium 159 and Firefox 162, 2026-12-16).
`ocr-ahead.mjs` passed every default step in both browsers. On the local test video, all 16 lines
were read ahead and shown on time. In the player page, all 16 were shown at −0.12 to 0.15 s in
Chromium and at −1.27 to 0.24 s in Firefox, with a median of 0.05 s; in Firefox one line was shown
1.27 s early. `--only youtube,bilibili` also passed in both browsers. YouTube was read 142–154 s
ahead in about 91 s of playback, up to 62–74 s ahead of the playhead, with 0 of 2,724 frames dropped
in Firefox. Bilibili was read 132–144 s ahead. In Chromium, opening a page sometimes failed with
"detached Frame"; the test now opens a fresh tab and tries again, and that retry was seen working.
`ocr.mjs` (live reading) passed in both browsers.

**Cost.** CPU with reading ahead was 1.0–1.7× live reading alone on YouTube (102–150 % against 89–100 %
of one core) and 1.5–1.9× on Bilibili (110–127 % against 58–74 %), measured over the benchmark's
stretch while reading ahead also read up to 120 s past it; on the fixture 1.1–1.2× (88–102 % against
80–86 %). A
read of a line's rows took 150–270 ms, against 450–500 ms through the detector before the rows path.

## Sources

- Bilibili endpoints: tested directly. Field meaning of `need_login_subtitle`: [bpi-rs player.rs](https://docs.rs/crate/bpi-rs/0.1.3/source/src/video/player.rs); endpoint collection: [SocialSisterYi/bilibili-API-collect](https://github.com/SocialSisterYi/bilibili-API-collect).
- PaddleOCR ONNX models and licences: [PP-OCRv6_small_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx), [PP-OCRv6_tiny_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx), [PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx), [PP-OCRv5_mobile_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx); PP-OCRv6 technical report linked from the model cards.
- Tesseract.js: [naptha/tesseract.js](https://github.com/naptha/tesseract.js) (API via Context7), package licence Apache-2.0.
- Test footage: *Tears of Steel* (Blender Foundation, CC BY 3.0), via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Tears_of_Steel_1080p.webm).
- Reading-accuracy benchmark (section 10): the owner's test clip (YouTube p8_ZVtJtilQ), 罗小黑战记 ep32374 (Bilibili), Easy Japanese (YouTube qK--SAlGD0Q) and Easy German (YouTube 6gr5wvJpxCU) street interviews; only times and checked texts are in git (`packages/e2e/ocr-accuracy/lines/`). PaddleOCR exports compared: [PP-OCRv6_medium_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_onnx), [PP-OCRv6_tiny_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx), [PP-OCRv6_small_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx), [latin_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx), [en_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx) (commits pinned in `models.json`); ONNX Runtime dynamic quantisation (API via Context7).
