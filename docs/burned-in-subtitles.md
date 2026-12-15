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

## Sources

- Bilibili endpoints: tested directly. Field meaning of `need_login_subtitle`: [bpi-rs player.rs](https://docs.rs/crate/bpi-rs/0.1.3/source/src/video/player.rs); endpoint collection: [SocialSisterYi/bilibili-API-collect](https://github.com/SocialSisterYi/bilibili-API-collect).
- PaddleOCR ONNX models and licences: [PP-OCRv6_small_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx), [PP-OCRv6_tiny_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx), [PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx), [PP-OCRv5_mobile_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx); PP-OCRv6 technical report linked from the model cards.
- Tesseract.js: [naptha/tesseract.js](https://github.com/naptha/tesseract.js) (API via Context7), package licence Apache-2.0.
- Test footage: *Tears of Steel* (Blender Foundation, CC BY 3.0), via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Tears_of_Steel_1080p.webm).
