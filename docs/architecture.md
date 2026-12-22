# Architecture

How mitaii is put together, and what each decision rests on. Every decision is marked with how it was checked:

- **Tested**: we ran it ourselves and saw the result.
- **Documented**: confirmed from the tool's or vendor's own documentation.
- **Assumed**: taken from research and not yet checked by us. Verify before building on it.

Last reviewed: 2026-12-14.

## Shape

```
crates/mitaii-core   The engine, in Rust, with no I/O: tokenising, dictionaries, word analysis,
                     the knowledge model, review scheduling, subtitle parsing.
crates/mitaii-wasm   WebAssembly bindings for the engine.
crates/mitaii-pack   Command-line builder for language packs, from openly licensed dictionary data.
packages/engine      The built WebAssembly module plus a typed TypeScript wrapper.
packages/extension   Browser extension (Chromium and Firefox): the surface for streaming sites.
packages/e2e         End-to-end checks in real browsers: real YouTube, and a generated local video site.
packages/desktop     The desktop app (Tauri 2): the extension's pages in windows of their own, lookup from other programs.
```

The extension must work alone. The desktop app adds surfaces and heavy computation; it is not a prerequisite.

**Rule of thumb for new code:** logic goes in Rust (fast, safe, and shared by the extension and the desktop app); TypeScript is for the interface and for talking to the browser.

## Decisions

### 1. Streaming sites are handled by a browser extension, not an embedded browser

Embedding Netflix-class sites in our own window needs a DRM-enabled Electron fork whose signing step is unavailable on Linux, caps quality, and can be blocked by the service. An extension runs in the user's own browser, where playback already works.

- **Assumed** (from research, not re-tested): the Electron DRM limits. We have not tried it, and do not plan to.
- **Tested**: an MV3 extension can read YouTube's captions and draw over the player (see 4).

### 2. Extension framework: WXT

- **Tested**: WXT 0.21 builds our MV3 extension; a content script declared with `world: 'MAIN'` at `document_start` runs in the page before YouTube's player requests captions; the extension loads in Chromium 159.
- **Tested**: the same source builds for Firefox and runs in Firefox 162 on real YouTube for German, Japanese and Chinese: captions, the dictionary install, the WebAssembly tokeniser in the background event page, the overlay, hover-pause, the popup, pinning and marking a word known.
- **Tested**: Firefox must be built as Manifest V3. WXT builds Firefox as V2 unless told otherwise, and V2 has no page-world content scripts, which the caption hook needs; V3 has them from Firefox 128. The minimum is Firefox 142, for `data_collection_permissions` (140 on desktop, 142 on Android; addons-linter warns below that). `manifestVersion: 3` is set for every browser.
- **Tested**: Firefox needs an explicit extension id (`browser_specific_settings.gecko.id`). Firefox keys an extension's storage to it, so it must not change after a public release.
- **Documented, not tested**: since Firefox 127 the host permission in the manifest is granted at install; on older versions the user had to grant it by hand.

#### Testing in Firefox

- **Tested**: YouTube refuses a Firefox driven through the automation protocol (WebDriver BiDi, which sets `navigator.webdriver`): the player shows "Something went wrong" or serves empty captions. The same protocol also refuses to open `moz-extension://` pages.
- **Tested**: Firefox's developer-tools debugging port (`--start-debugger-server`, what Mozilla's `web-ext` uses) installs the extension as a temporary add-on, leaves `navigator.webdriver` false, evaluates scripts in pages and takes screenshots. The end-to-end test uses that.
- **Tested**: a Firefox window on a hidden Wayland workspace reports itself as not visible and never starts playback; running it under XWayland (`MOZ_ENABLE_WAYLAND=0`) avoids that.

### 3. Storage: IndexedDB in the extension, SQLite on desktop

The original plan was SQLite (WebAssembly, on the origin-private file system) everywhere. That needs synchronous file handles, which exist only in dedicated workers; an extension's background service is a service worker and cannot create one.

- **Documented**: the limitation, from Chromium contributors and the SQLite forum. The workaround (an offscreen document) is Chrome-only.
- **Tested**: IndexedDB holds the learner's data: knowledge records, the event log, cards, video frames and the review log (database version 2; each version only adds stores). It works the same in Chromium's service worker and Firefox's event page.
- **Tested, and replaced**: dictionaries were first copied into IndexedDB too (one database per language, a multi-entry index over lookup keys). Importing took 8 s for German and 25 s for Japanese, in a background service the browser may stop at any time. Dictionaries are now read straight from their pack file (see 7). The old databases are deleted when the extension updates; that clean-up has not been run against a profile that actually has them.
- **Assumed**: upgrading a database that holds version-1 data keeps everything. The upgrade only adds stores, but it has run on fresh profiles only.

Learner data is an append-only event log plus derived records, so the same operations can sit on SQLite later.

### 4. YouTube captions: reuse the player's own request

- **Tested** (real, non-headless Chromium):
  - Fetching a caption track's listed URL returns HTTP 200 with an empty body.
  - The player's own request carries a `pot` token; removing it empties the response.
  - That URL can be re-pointed at any other language of the same video (`lang`, `kind`), and at a machine translation (`tlang`), and returns full captions.
  - Adverts are separate videos: their caption requests carry a different video id and must be ignored.
  - Auto-generated tracks include a start time for every word.
- **Tested**: headless Chromium gets empty captions even through the player. End-to-end tests therefore need a full browser.

So the adapter hooks `XMLHttpRequest`/`fetch` in the page, remembers one caption URL per video id, asks the player to load a track if it has not yet, and derives every other request from that URL.

### 5. Media capture for flashcards

- **Tested**: drawing the YouTube video element to a canvas yields a real frame (not DRM-protected), in Chromium and Firefox. Mined cards keep it as a JPEG at most 640 px wide (about 50 KB).
- **Tested**: the frame travels from the page to the background as a data URL through extension messaging in both browsers.
- **Assumed**: storing frames as data URLs inside IndexedDB stays fast with thousands of cards. Blobs or the origin-private file system are the planned replacement.
- **Not built**: audio clips.
- **Assumed**: on DRM sites, tab-audio recording works and screenshots are often black with hardware acceleration on. This is the next spike (Netflix), and the largest open risk for sentence mining.

### 6. The engine is Rust, compiled to WebAssembly for the extension

The core was first written in TypeScript and then ported to Rust, on the principle of taking the fastest option that is also safe, and so that the desktop app can link the same code natively.

- **Tested**: the port behaves like the original. Over 600 real sentences per language, tokens, lemmas, readings, glosses, item keys and entry ids were identical; over 20,000 per language the only differences were a handful of German tokens containing a stray CJK mark or ending in a digit. The dictionaries the two builders produce are identical entry for entry.
- **Tested**: one module of 889 KB (285 KB gzipped) replaces the TypeScript core and the separate 2.25 MB tokeniser module. It loads in Chromium's extension service worker and Firefox's event page under the content-security policy `script-src 'self' 'wasm-unsafe-eval'`, and is shipped as a file of its own: bundled into the background script it would be inlined as text.
- **Tested**: speed, measured under Node 26, each line including its dictionary lookups and the JSON crossing in both directions:

| | German | Japanese | Chinese |
|---|---|---|---|
| Rust in WebAssembly | 24–26 µs per line | 38–42 µs | 23–24 µs |
| TypeScript + lindera-wasm, dictionary in memory | 32–42 µs | 59–67 µs | 30–33 µs |
| Rust, native | about 14 µs | 30–35 µs | 13–14 µs |
| Engine memory after loading the language | 11.5 MB | 75 MB | 65 MB |

- **Tested**: Japanese and Chinese are tokenised by the `lindera` crate (IPADIC and jieba dictionaries, loaded from bytes at run time) and give the same morphemes as `lindera-wasm` did. UniDic was measured earlier at 44 MB to download and 191 MB on disk, too heavy for a browser; it stays a desktop option.
- **Tested**: raw morphemes are not what a learner reads. We join them into words (verb plus its endings) and label each ending. Words are never joined across a space: some caption tracks (they read like machine translations) put spaces inside sentences, and joining across one crashed the first Rust build on real YouTube captions.
- **Tested**: Chinese segmenters make characteristic errors (想去 as one word, 研究生|命). We take the statistical segmentation and re-split anything the dictionary does not contain.
- **Tested**: German needs no tokeniser. Words are split at Unicode word boundaries (the `unicode-segmentation` crate); against the browser's `Intl.Segmenter` over 788,602 German sentences the boundaries differ in 3 lines, all containing embedded Chinese. Lemmas come from an index of inflected forms built from Wiktionary; separable verbs and compounds are resolved by rules over dictionary lookups.
- **Tested**: values cross the WebAssembly boundary as JSON strings. That is about half of the per-line time and still well inside the budget (a 40-line batch takes 1–2 ms). **Assumed**: a binary encoding would not be worth its complexity; it was not tried.
- **Built, not tested**: a panic inside the engine reaches the caller as an error carrying the panic's message (the one real crash was fixed before this was added, so nothing has triggered it since). **Not built**: resetting the module afterwards.
- **Measured, not adopted**: for languages written without spaces that have no tokeniser yet (Thai, Lao, Khmer, Burmese), ICU4X's dictionary segmenter is correct and fast (1.5 µs per line) but adds 3.2 MB with its data compiled in; its small LSTM segmenter (435 KB) is slow and splits wrongly. Until such a language is added, its text splits per character. **Assumed**: one language's segmenter data is small enough to ship in that language's pack.

### 7. Dictionary data and language packs

A pack is one binary dictionary file (`dictionary.pack`), a copy of its manifest (`dictionary.json`) and, for Japanese and Chinese, the tokeniser's files. `cargo run --release -p mitaii-pack` builds all three from the public downloads in about 6 s.

The dictionary file holds the manifest, a table of shared strings, a finite-state index (`fst`) from every written form to its entries, and the entries in blocks of eight, uncompressed. The engine uses the bytes as they are: nothing is installed, imported or copied.

| Language | Source | Licence | Entries | Pack on disk | Compressed (zstd / gzip) | Load |
|---|---|---|---|---|---|---|
| German | English Wiktionary via kaikki.org | CC BY-SA 4.0 | 89,220 | 10.2 MB | 3.8 / 4.8 MB | 3 ms |
| Japanese | JMdict via jmdict-simplified | CC BY-SA 4.0 | 219,426 | 25.8 MB | 10.1 / 12.9 MB | 14–19 ms |
| Chinese | CC-CEDICT | CC BY-SA 4.0 | 125,571 | 11.8 MB | 4.6 / 5.9 MB | 8–9 ms |

- **Tested**: lookups take 0.3–0.6 µs per written form on the index and 0.7–1.4 µs with the entry decoded (native); from JavaScript, a membership test is 0.4–0.5 µs and a lookup returning entries 4–6 µs.
- **Tested**: compressing the blocks was measured and rejected. LZ4, deflate and zstd made the file 20–40% smaller on disk but lookups 2 to 30 times slower, and the file larger once compressed again for download.
- **Tested**: the old format needed 5–25 s to install per language; this one needs none, which also removes the risk of the browser stopping the background service mid-install.
- **Cost**: gzipped, the Japanese pack is 18% larger than the old gzipped JSON (German 7% smaller, Chinese 7% larger), because the index compresses poorly.
- **Tested**: Wiktionary's pronoun tables list the entire paradigm under every pronoun, so closed-class words take their forms only from pages of their own.
- **Open**: German and Chinese have no redistributable frequency list yet, so ranking between readings is heuristic. Packs are bundled into development builds (148 MB, most of it the tokeniser dictionaries); hosting and on-demand download are not built. **Assumed**: holding a 26 MB pack plus a tokeniser in a background context is acceptable on low-memory machines.

### 8. Review scheduling: FSRS in the engine

- **Tested**: the `fsrs` crate (7.0, pure Rust, no tensor library) compiles to WebAssembly and schedules in both browsers' background contexts. It needs `getrandom`'s `wasm_js` feature to build for the browser.
- **Documented**: with no parameters given the crate uses FSRS-7, which works in fractional days. So there are no separate learning steps: a missed card's interval is simply short, with a floor of one minute.
- **Tested**: for a new card at 90% target retention the four answers give 1 min, 14 h, 4.8 days and 1.8 months.
- **Assumed**: default parameters suit a new learner until there is enough history to fit their own (the crate includes the optimiser).

### 9. Interface: React 19 and ui-sdk

- **Tested**: the extension's pages (popup, review) are React 19 with `@ui-sdk/react` 0.1.0-beta.25, built by WXT's React module, and run under the extension's content-security policy in Chromium and Firefox.
- **Tested**: the subtitle overlay stays framework-free inside a shadow root, so it adds nothing to the video page but its own few kilobytes and cannot be broken by the page's styles.
- **Assumed**: ui-sdk is in beta and its API may change before 1.0.
- **Not tested**: the popup as a real toolbar popup (it was exercised as a tab and in unit tests).

### 10. Licence: AGPL-3.0-or-later

Chosen so that code from asbplayer and Anki (AGPL-3.0) and Yomitan (GPL-3.0) may be reused. Dependencies are permissively licensed: MIT, Apache-2.0, BSD-3-Clause (`fsrs`), Unlicense/MIT (`fst`), Unicode-3.0 (Unicode data tables). **Assumed**: licence compatibility as commonly understood; not reviewed by a lawyer.

### 11. Desktop app: Tauri 2

**Tested** on Linux with WebKitGTK 2.54.4 (2026-12-22): the extension's own pages run in the system's web view, with a stand-in for
what a browser gives an extension. How it is put together is section 81, "The desktop app". **Assumed**: Windows and macOS, which
have only been written for, not run. Linking the engine natively is not needed yet: the pages use the same WebAssembly engine.

### 12. Any video site: a generic adapter, enabled per site

Like asbplayer, mitaii works on any page that plays an HTML5 `<video>`. Site adapters (YouTube now, Netflix later) remain for what only a site-specific script can reach.

- **Turned on is not the same as granted.** Installing asks for YouTube only. The sites the learner turns on (by the page in the address bar) are a list in `storage.local.sites`; host access is the browser's grant. They differ because players are often embedded from another host, and embed hosters redirect to a domain that changes on every load (aniworld.to → `voe.sx` → a random domain, seen live), so no list of hosts can cover them. "Turn on for this site" adds the site and requests `*://host/*` for the page and its iframes' hosts (shadow roots included, read once through `activeTab`); "All sites" turns on everywhere; when a site is on but no video turned up and a player-sized frame is out of reach, the popup offers that frame's host or "players from any site" (`*://*/*`). The background registers the two any-site scripts with `scripting.registerContentScripts` for the granted hosts and starts them in open tabs. **Documented**: `optional_host_permissions` exists in Firefox from 128 ([MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/optional_host_permissions)); `permissions.request` must be called straight from a click, before any `await` (MDN, user actions), and Firefox closes the popup when its prompt opens, so the background, not the popup, records the choice. **Tested**: registration and the scripts in Chromium 159 and Firefox 162, with the test build granting its local hosts upfront. **Not tested**: the prompt itself, which a test cannot click.
- **Every frame asks whether its tab's site is on.** With every host granted the scripts run in every frame of every page, so the extension-world script first asks the background (`siteActive`, decided from `sender.tab.url`) and stays idle if not. The page-world script must start at `document_start` to see early requests, before that answer: until told it keeps at most 40 subtitle-looking responses, and when told off it stops watching and polling. **Tested** live on aniworld.to with every host granted: the overlay attaches in the hoster's frame with only aniworld.to turned on, and nothing attaches with no site on.
- **Known players are asked for their tracks** (`lib/players.ts`, page world). A Vidstack player (miruro's `strm.cx`) mirrors its list as text tracks with neither cues nor files and makes a language's file only when that language is selected, so mitaii selects it through the player, reads the cues, and puts the learner's choice back; loads are one at a time, since showing one track hides the others. JW Player lists caption files in its playlist item. While mitaii's line shows, captions these players draw themselves are switched off and restored afterwards. A text track left empty falls back to its `<track>` file, fetched inside the page because `blob:` URLs only work there. A track picked automatically that turns out empty is set aside and the next best is tried. **Tested** live on miruro (German line with the English translation, the player's own captions off) and on a local stand-in in both browsers.
- **Two halves, like the YouTube adapter.** A page-world script (at `document_start`) wraps `fetch` and `XMLHttpRequest` to notice subtitle files (WebVTT, SRT, ASS, TTML), HLS playlists listing `TYPE=SUBTITLES` renditions, and DASH manifests with plain text tracks. It keeps file bodies as the page received them, so nothing is fetched again without the page's cookies; HLS segments are fetched from inside the page on request and moved onto the video's clock by their `X-TIMESTAMP-MAP`, taking the first segment as zero. **Tested** with hls.js 1.7 on a generated stream, both browsers. The extension-world script finds the video (all frames, open shadow roots), reads the video's own text tracks, and keeps a fixed box over the video, re-measured every frame and moved into the fullscreen element. **Tested** in a cross-origin iframe, and live in a frame held in a shadow root (miruro); fullscreen and a video itself in shadow DOM not tested. Seek-bar preview maps (VTT cues pointing at sprite images, as JW Player and Vidstack sites serve) are not taken for subtitles.
- **One session per video.** `lib/session.ts` holds every track known for the video (site, page, network, file, online), which one is the subtitles and which the translation line, and the timing offsets (remembered per title). Both adapters use it, and the subtitle manager window talks to it through `tabs.sendMessage` to the right frame. Sessions are listed in `storage.session` so the manager can watch them.
- **Firefox detail, found in testing:** a file dropped onto a page belongs to the page; calling its `arrayBuffer()` from a content script returns bytes the extension may not read ("Permission denied to access property constructor"). Reading it with a `FileReader` created by the content script works. **Tested.**
- **Limit:** when a site fullscreens the bare `<video>` element, the browser draws nothing over it, so the overlay cannot show (SUB-74). **Documented** (Fullscreen API top layer).

### 13. Online subtitle sources

Sources are plug-ins behind one interface (`lib/sources`), queried from the background. Which sources, their keys, limits and terms: [subtitle-sources.md](subtitle-sources.md).

- **Hosts are granted on the first search**, from the manager's Search button, so installing asks for none of them. Gestdown sends no CORS headers, so host access is required, not optional. **Tested.**
- **User-Agent.** OpenSubtitles rejects requests without a named agent. Chromium drops a `User-Agent` set on `fetch`, so a `declarativeNetRequest` session rule sets it for requests the extension itself makes to the source hosts (`tabIds: [-1]`); Firefox honours the header directly. **Documented** (MDN); the rule is installed in both browsers, but its effect is **not tested** without an OpenSubtitles key.
- **Keys:** OpenSubtitles wants one application key shipped in the app (FEATURES ACQ-26, not registered yet); SubDL and Jimaku keys are per learner and stay in extension storage. **Tested** live: Gestdown only (search, download, shown as subtitles, both browsers). OpenSubtitles, SubDL and Jimaku are tested against recorded response shapes.
- **Nothing is downloaded automatically.** When a video has no subtitles, the allowed sources are searched and the overlay only says how many files were found: free accounts get a handful of downloads a day.

### 14. Subtitle files: decoding, formats, archives and synchronisation

Files from subtitle sites or the learner's disk arrive in many formats and legacy encodings, often zipped, and rarely in sync with the stream. All of it is in the engine (`crates/mitaii-core/src/subtitles/`), exposed through `@mitaii/engine`: `readSubtitleFile`, `decodeSubtitleBytes`, `parseSubtitles`, `listArchive`/`extractArchive`, `shiftCues`/`retimeCues`, `alignToReference`/`alignToSpeech`/`applyAlignment`, `detectSpeech`/`createSpeechDetector`.

- **Decoding.** Byte-order mark, then UTF-16 recognised by its zero bytes, then UTF-8, otherwise Mozilla's detector `chardetng`, with the subtitle's language turned into the country domain it uses as a tie-breaker. **Tested** (hand-made fixtures): German Windows-1252, Chinese GBK and Big5 (with and without a language hint), Japanese Shift_JIS, UTF-16 with and without a mark; Node's `TextDecoder` accepts every reported name and decodes the same text. **Tested**: decoding in Rust (`encoding_rs`) costs 7.5 KB more than returning the name for JavaScript to decode, because the detector's own tables are the cost (about 260 KB), so text is decoded in Rust. **Assumed**: a file of only a line or two can be misdetected without a language hint.
- **Formats**, recognised by content (the file name decides only for an empty file): SRT, WebVTT, YouTube json3, ASS/SSA (fields by the `Format:` line; override blocks, drawings and `Comment:` lines removed; the style name kept for sign and song filtering), TTML/DFXP (tick rates, frames, nested time containers, `<br/>`, times on spans), SBV, SubViewer 2, MicroDVD (framerate from the file, the caller, or 23.976 and reported as assumed), MPL2. Every format is then sorted, emptied lines dropped and identical overlapping lines merged. SRT entries without the blank line between them now read correctly. **Tested** on hand-made fixtures, including Netflix-style DFXP, layered ASS, and 3,000 randomly damaged files of every format, archives included, which never panic. **Not tested**: a corpus of real downloaded files. **Not supported**, with a clear error: SAMI (`.smi`), and image-based VobSub and PGS.
- **Archives**: zip (stored and deflate entries, zip64, names in UTF-8 or a legacy code page, which is detected like subtitle text), gzip and tar.gz, read by our own reader over `miniz_oxide`. The `zip` crate was not used: it brings a dozen dependencies for formats we do not need. Entries are capped at 64 MB and checksummed. RAR, 7-Zip, bzip2 and xz are recognised and refused with a message. **Tested**: archives from Info-ZIP 3.0, GNU gzip and Node's zlib, plus hand-built ones (encrypted entries, a decompression bomb, a lying size field, every truncation).
- **Alignment**, against a track in any language, YouTube's auto-captions, or detected speech: a framerate ratio, then offsets that may change where the cut differs. Only timing is compared; sound descriptions such as "[music]" are ignored on both sides.
  - **Tested, and rejected: `alass-core`** (GPL-3.0-or-later, so compatible; it builds for wasm32 and aligns correctly). On 1,500 lines against 1,700 it took 3.9 s native and 12.6 s in WebAssembly; its fastest setting still took 1.2 s native per pass. It also keeps lines in order and never lets them overlap. A scene the file has and the reference lacks therefore cannot be skipped in one jump; alass absorbed it over the pauses before it, misplacing about 60 lines, and fixing that needed a second, reversed pass.
  - **Built instead: the same method, reformulated.** The reference becomes a speech-occupancy curve, so a line's fit at any offset costs two lookups. Dynamic programming picks one offset per line, and a change of offset in either direction costs a penalty on alass's scale. The search covers every offset within an hour in 0.5 s steps, and each segment is then refined to 10 ms. The framerate is the ratio of 23.976/24/25/29.97/30 that fits best with one offset. A run of fewer than max(10 lines, 2%) with an offset of its own is treated as lines the reference lacks (a recap, an extra scene) and goes with its neighbours. Confidence compares the fit with the same search against the reference played backwards.
  - **Tested** on synthetic film-like tracks, with the reference split into lines differently, as another language would be: a constant shift; a 25 fps file on a 23.976 fps stream; a 90 s scene missing from the stream; a 60 s recap missing; a 75 s scene the file lacks; speech spans with missed lines and false detections. Unrelated tracks score 0.01–0.03 confidence, true matches 0.92–0.94.
  - **Tested** speed, 1,500 lines against 1,705: 315 ms native and 426 ms in WebAssembly under Node 26 with framerate detection; 31 ms in WebAssembly for one offset only. **Not tested**: real subtitle pairs, and segments shorter than the merge threshold between two cuts (they would be merged away).
- **WebAssembly SIMD** is now enabled in the engine build (`+simd128`). **Tested**: alignment runs 2.2 times faster for 10 KB, and every engine test passes, including the language tests on real packs. **Tested** since in the extension, in Chromium 159 and Firefox 162 (next point). **Assumed**: every browser the extension supports has WebAssembly SIMD (Chromium since 91 and Firefox since 89, by their release notes, not checked here).
- **Speech detection**: `earshot` 2.0 (MIT/Apache-2.0), a small neural network (19 KB of weights) over 16 ms frames at 16 kHz. Input at any rate is resampled (averaged down, interpolated up) and can be fed in pieces as it plays; `reset(atMs)` after a seek. **Tested**: the network's memory starts out near "voice" (noise scores 0.95 and decays over about 20 frames), so the first 320 ms after a start or seek are not reported. **Tested**: a synthetic voice is found at 11.025–48 kHz; silence, white noise and steady tones from 100 Hz to 3 kHz are not; streaming gives the same spans as one call; 60 s of 48 kHz audio take 28 ms in WebAssembly. **Not tested**: real speech, music and film soundtracks, and capturing audio from a page's video. **Documented** by its authors, not checked by us: AUROC 0.93–0.94 on AISHELL-4 and VoxConverse.
- **Size**: the module grew from 892,882 to 1,477,214 bytes (288 to 589 KB gzipped). **Tested** by building with one group of bindings at a time (code and data, not counting function names): encoding detection about 260 KB, the parsers with `roxmltree` about 140 KB, speech detection 55 KB, archives about 40 KB beyond detection; SIMD 10 KB. The aligner and timing were not measured on their own. The function-name section is 190 KB of the module (`strip = "debuginfo"` keeps it); `strip = "symbols"` would remove it. Not done: a second module for file handling, loaded only when a file is added.
- **In the extension** (`lib/subtitle-files.ts`, in the background): every dropped, picked or downloaded file goes through `readSubtitleFile`; archives are listed and the file chosen there: the searched episode by name (S01E02, 1x02, an anime release's "- 02"), then SRT before other formats, then the largest; a gzip without a stored name takes the archive's name. The download's language is the encoding hint. HLS segments still go through `parseVttOrSrt` one by one. **Tested** end to end in Chromium 159 and Firefox 162: a Windows-1252 SRT and a zipped ASS file dropped on a video show the right line at the right time, so the SIMD module loads and runs in both. Season-pack choice and the CJK encodings are **tested** in unit tests. Alignment and speech detection are not used by the extension yet (FEATURES ACQ-22, ACQ-23).
- **Licences of the new dependencies**: `chardetng` Apache-2.0/MIT, `encoding_rs` (Apache-2.0/MIT) and BSD-3-Clause, `roxmltree` MIT/Apache-2.0, `earshot` MIT/Apache-2.0, `miniz_oxide` MIT/Zlib/Apache-2.0. **Assumed**, like section 10: compatible as commonly understood.

### 15. AI help: bring your own model, off by default

AI help (`packages/extension/lib/ai`) is an optional layer: with it off (the default) every `ai:*` message answers `{ state: 'off' }` without touching the network, and nothing else in mitaii depends on it. The background handles four messages for the overlay and word popup (`ai:senses`, `ai:explain`, `ai:translateGloss`, `ai:status`, typed in `lib/ai/types.ts`) and two for the settings page (`ai:test`, `ai:clearCache`).

- **Providers.** Anthropic's Messages API, any OpenAI-compatible chat-completions endpoint (OpenAI, llama.cpp, LM Studio, many hosted services) and Ollama, through one small `fetch` layer rather than three SDKs. Claude defaults: `claude-haiku-5-5` for per-word work, `claude-sonnet-5-5` for explanations. **Documented** (Claude API docs via Context7 and the bundled claude-api reference): JSON output with `output_config.format` (`json_schema`), `output_config.effort`, `anthropic-version: 2026-10-21`, server-side refusal fallbacks for Sonnet 5.5 (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), and `anthropic-dangerous-direct-browser-access: true` for calls from browser code. **Documented** (Ollama docs): `/api/chat` with `format` set to a JSON schema; Ollama only accepts browser extensions when started with `OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*`, and mitaii says so when it gets a 403. OpenAI-compatible servers get `response_format: json_schema`, falling back to `json_object` with the schema in the instructions when a server answers 400. **Assumed:** that the services accept these shapes from the extension; nothing has been sent to a real service yet.
- **Keys and permission.** The key is kept in `storage.local` under `ai` and sent only to the provider it was pasted for (the Claude address is fixed). The host permission for the provider's address (`https://api.anthropic.com/*`, `http://localhost/*` for Ollama) is requested from the settings page when AI help is turned on, inside the click as Firefox requires. Errors are fixed sentences from `lib/ai/strings.ts`; nothing a provider sends back, and never the key, goes into them or the console.
- **Spoiler rule.** Lines travel with their index in the track. `visibleLines` in `lib/ai/prompt.ts` is the only way subtitle text reaches a prompt: it keeps the line asked about, the lines between it and the other lines of the same batch, and up to 4 lines before, and drops everything after. A precompute batch (up to 4 lines) therefore sees at most its own last line.
- **Never trusted.** Every answer is requested as schema-constrained JSON and checked again (`readSenses`, `readExplanation`, `readGloss`): a pick must name a word that was asked about and a listed sense; anything else is dropped. The dictionary entry is always shown; the AI pick sits next to it, labelled.
- **Cost.** Words with a single sense in the learner's own language are not sent. Up to 4 lines and 40 words go in one request; 2 requests run at a time; the line on screen goes first and the oldest precompute work is dropped when more than 16 wait. A line already in flight is waited for, not asked again. A daily request limit (default 1000) and a running cost estimate for Claude models are shown in settings.
- **Cache.** Its own IndexedDB database, `mitaii-ai`: sense choices per (word, line text), translated glosses per (word, sense, original gloss), explanations per line text. Least recently used records go past 100 000 / 50 000 / 5 000. Words the model skipped are cached as "no pick", so a line never costs twice.

### 16. Review planning: daily time, forecast, backlog, one card per word

The memory model stays FSRS in the engine (section 8); what to show each day is planned in TypeScript (`packages/extension/lib/review/plan.ts`, pure functions that take the engine's "good" answer as a `step` function), wired up in `lib/reviews.ts`. New messages are `reviews:*` (`lib/review/handler.ts`, typed in `lib/review/messages.ts`); settings live under their own `storage.local` key, `reviewSettings` (`lib/review/settings.ts`), seeded once from the older `settings.retention` and `settings.newPerDay`.

- **Daily time instead of a card count.** Seconds per answer come from the last 30 days of the review log: the time the review page measured from showing a card to its answer (stored as `ms` on new log entries), or else the gap since the previous answer when under 3 minutes. The median for reviews and for first answers is blended with defaults (10 s and 25 s, weighted as 10 answers) so a short log does not swing it. **Assumed**: these defaults; they are replaced by the learner's own times within a few sessions.
- **New cards throttled by a forecast.** The next 14 days are simulated: every review card is answered "good" on the day it falls due (FSRS from the engine), giving reviews per day; one new card a day adds a known number of reviews per day (FSRS depends only on elapsed time, so one path, shifted, serves every day). Today's new cards are the fewest of: the daily maximum, what fits in the time left today, and what the average load of each of the next two weeks leaves room for if that many were added every day. "Learn more" adds on top for the day. **Tested** in unit tests with a stand-in scheduler; **Assumed**: that average weekly load (rather than the peak day) is the right measure.
- **Backlog.** Cards due today are always shown. Cards overdue from earlier days are shown as far as today's time allows, lowest recall chance first; the rest wait, and the page says "Catching up: about N days" from each coming day's spare time. "Review more" lets 20 more in.
- **New cards by value.** Order: `2·log2(1 + exposures + 2·lookups)` from the knowledge records, `1.5` per extra scene mined, `+2` for words the dictionary marks common, a frequency-rank bonus where a pack provides `rank` (none does yet), `−3` while inbox flags are open; ties go to the oldest card. **Assumed** weights.
- **One card per word, changing as it matures.** The question follows the card's FSRS stability (`cardStage` in `lib/cards.ts`): below 7 days the word is marked in its scene; from 7 days the word alone, for its meaning; from 21 days (when the word counts as known) the meaning and the scene with the word blanked, or for Japanese and Chinese words written differently from their reading, the reading. A lapse lowers stability and so the question with it. Nothing is ever added to the deck. **Assumed**: one memory state serves all question types; FSRS does not know the question got harder.
- **Inbox flags** (`lib/review/flags.ts`) are recomputed when a card is mined, edited or given another meaning, and for the whole language when the inbox opens (so older cards get them): a doubtful meaning (the line's translation shares words with another sense and not the one saved, or no meaning at all), a possible duplicate (another word card with the same headword and reading), timing outside 0.25–30 s, and `hasAudio === false` on a scene (nothing sets it until audio capture lands). Dismissed flags are remembered per card.
- **Meanings.** A card keeps up to 8 senses of its entry, the sense index it uses and whether the learner chose it. `reviews:setSense` (`setCardSense`) changes it from the review page or the inbox, and `MineRequest.sense` lets the overlay save a chosen meaning directly.

### 17. Knowledge: an evidence log, replayed

Each item's knowledge record is derived from its events (exposure, glance, lookup, mark, card, `undo`, `cardRemoved`) by one fold in `crates/mitaii-core/src/knowledge.rs`. `replay` rebuilds a record from the log alone; `applyEvent` is the same fold for one event, used on the hot path. `undo` and `cardRemoved` cancel earlier events, so they are only applied by replaying the item's log (`recordEvents` does this inside its transaction).

- **Tested**: replaying a log gives exactly the record built event by event (Rust, through WebAssembly, and on IndexedDB: wiping the records and running `lib/knowledge-rebuild.ts` gives them back field for field).
- Events replay in time order, ties in log order, so logs merged from two devices give one answer. Unknown event kinds are skipped, so an older engine can still rebuild from a newer log.
- A record carries `pKnown`, one estimated probability of knowing the item: a hand-weighted logistic model of the quiet-exposure streak, sessions, lookups, glances, confirmation, lapses and a learning card (**Assumed**: the weights are not fitted to data yet). States stay rule-based on top of it, so they keep matching KNOW-01's meanings.
- The record also says what caused its current state (`change`: cause, time, previous state). `explainState` turns that and the counts into a sentence; automatic changes (exposure, glance, lookup, assumed known) can be undone with an `undo` event naming the change's time. A mistaken glance or lookup stops counting; an exposure did happen, so undoing "seen" or "assumed known" takes back the conclusion and restarts the streak instead.
- `cardRemoved` drops the card's events when it never matured (taking back a mined card leaves the word as it was), and keeps what reviews showed when it did.
- One look per visit (KNOW-14, owner's decision 2026-12-15, W32): a glance followed within `visitMs` (one minute) by a lookup of the same item, with no other look, mark, card or undo between them (exposures may come between), is one look: the replay leaves the glance out and the lookup takes its place, so hovering a word and then clicking it counts once and one Undo takes the visit back. The log keeps both events, and old logs replay under the same rule, so a rebuild reinterprets earlier visits too. The rule lives in the replay (`cancelled`), so a lookup that may follow a recent glance cannot be applied to the record alone: `needsHistory(record, event, rules)` (`eventNeedsHistory` in TypeScript) says so, cautiously (any glance on record and any event of the item within the visit time), and `recordEvents` replays the item's log for it. `visitMs: 0` counts both, as before.
- `KnowledgeRules` holds the choices (KNOW-10's "assumed known", off by default; the session gap). The extension's rules are one constant (`lib/knowledge/rules.ts`); changing them and calling `rebuildKnowledge()` reinterprets the whole history.
- Records stored before this model lack the new fields; `recordEvents` rebuilds such a record from its log the first time it changes, and `rebuildKnowledge()` does all at once.
- Comprehension (KNOW-18) counts word occurrences in analysed lines and leaves out ignored words and, unless the learner marked them, words `classifyLine` takes for names, numbers, interjections or junk. The class is a guess from the line, never stored.

#### Engine crash recovery (PLAT-21)

A Rust panic or running out of memory traps the WebAssembly instance and can leave it unusable. The wrapper in `packages/engine` catches the trap, keeps the panic message, and starts a fresh instance of the already compiled module (`scripts/patch-bindings.mjs` adds the reset the wasm-bindgen glue lacks, after every build; wasm-bindgen is pinned, and the script fails loudly if the glue changes). Objects of the old instance are detached without calling into it, so their finalizers cannot free memory in the new one. Schedulers and speech detectors are remade on their next use; languages must be loaded again, and `onEngineReset` tells their owner (`lib/languages.ts` clears its cache).

- **Tested** in Node with a real panic (`crashForTesting`): later calls, schedulers made before the crash and reloaded languages work, repeatedly. Not yet tried in a browser.
- **Assumed**: synchronous instantiation of the 1.5 MB module is allowed in Chromium's service worker and Firefox's event page (Chromium limits it only on a page's main thread); if refused, the wrapper falls back to asynchronous instantiation and `engineReady()` waits for it.

### 18. Watching: keys, modes, panels, timing and adapters

The overlay stays framework-free in its shadow root (`lib/overlay.ts`, panels in `lib/overlay-panels.ts`). What changed in the P1 push:

- **Keys** (`lib/shortcuts.ts`): one table of actions with defaults, a scope each (only while lines are loaded, only while a word is open, or always) and the learner's remapping plus per-site switches, stored with the other watching settings. The listener is on the window in the capture phase, ahead of the page's own handlers, and ignores typing, including inside our own shadow root (the event's composed path is checked, since its target is retargeted to our host). **Tested** in both browsers (`sites.mjs` "keys").
- **Modes** (`lib/watching.ts`): watch and study are bundles of defaults (auto-pause, pause on hover, blurred translation, readings); a setting changed by hand is an override that wins in both. Stored under `watching`, applied live through `storage.onChanged`.
- **Timing**: subtitle time maps to video time as `cue × ratio + offset`. The ratio comes from two-point sync (two lines at least a minute apart) and from automatic alignment. **ACQ-03/04**: a file or download is aligned with a track that belongs to the video (`alignSubtitles` in the background runs `alignToReference` and `applyAlignment`); applied only at confidence ≥ 0.6 and when it moves something, with an Undo. **Assumed**: the 0.6 threshold comes from the engine's documentation of its score, not from real mismatched files.
- **Per title** (`timing` in storage, now a `TitleMemory`): offset, ratio, translation offset, the tracks chosen by hand (found again by label, language and origin) and the mode. **Per site** (`watching.sites`): where the line was dragged, and the selector of the site's own caption element to hide (SUB-63, `lib/hide-picker.ts`).
- **Panels**: transcript, cheat sheet, end-of-episode sweep (offered only after the video ends or in the credits after the last line), "explain this line" (AI-02), and the drawer that takes the pinned popup (beside the video when the overlay has its own box and the window has room).
- **AI in the overlay** (`lib/ai-lookahead.ts`): with AI help on, the line on screen is asked for urgently and the next six are prepared; requests carry only lines up to the one asked about. A mined word takes the AI's meaning when there is one; V gives the card just saved the next meaning (MINE-23).
- **Performance** (`lib/perf.ts`): popup, line and card timings are recorded and written to `data-mitaii-perf` on the page's root element, where `sites.mjs` checks them against the budget. **Tested**: popup about 2 ms, line 2–6 ms, card 90 ms (Chromium) and 129 ms (Firefox).
- **Adapters** (`lib/adapters/`): a `SiteAdapter` says how to find its video, which tracks it has and what is playing; `runAdapter` does the rest. YouTube is one file.
- **Firefox data consent** (LEGAL-08, `lib/sources/consent.ts`): `websiteContent` and `searchTerms` are declared optional. Searching subtitle sites asks for them together with the sources' hosts, and AI help asks for `websiteContent`; without consent nothing is searched. **Documented**: Firefox for desktop 140+ ([Extension Workshop](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)); browsers without the feature report no `data_collection` in `permissions.getAll()`, and we treat that as no consent being needed.

### 19. Capture: line audio from a rolling buffer, mid-line frames, protected sites

Everything is in `lib/capture/`; the overlay uses one object, `LineCapture`, per video session (`lineShown(range)` when a line appears, `captureLine(range)` when it is mined, `saveAudio(audio, cardId, sceneId)` once the card is saved).

- **No replay, no pause.** Recording by replaying the line is a visible action, so `LineCapture` listens all the time instead: the video's sound goes into a ring of the last 40 s *of playback* (nothing is buffered while paused, so a long look-up keeps the line), stamped with wall-clock time. A `Timeline` records which media time was playing at which wall time (re-anchored when the clocks drift by more than 40 ms; a pause, seek or stall ends a segment). A mined line's audio is cut from the ring once the line's end plus 0.7 s has played; a line paused in the middle is joined from its two halves. `captureLine(range, { replay: true })` seeks back and plays a line that was never heard, then returns to where the learner was. Wall time is `performance.timeOrigin + performance.now()`, the same in every extension context, so a content script's timeline can address an offscreen document's buffer.
- **Tapping the sound** (`audio-tap.ts`): `captureStream()` (Chromium) / `mozCaptureStream()` (Firefox) into an `AudioContext` that is not connected to the speakers, read by a `ScriptProcessorNode` (deprecated, but unlike an `AudioWorklet` it needs no module URL, which page CSPs can block in content scripts). Chosen over `createMediaElementSource`, which permanently reroutes the element's sound and silences the video whenever the context is suspended (before any click on the page); that remains as the `tap: 'element'` setting. **Documented**: Chromium refuses `captureStream` on cross-origin media without CORS ([W3C mediacapture-fromelement discussion](https://lists.w3.org/Archives/Public/public-media-capture/2018Feb/0011.html)); Firefox feeds such streams silence ([bug 1177793](https://bugzilla.mozilla.org/show_bug.cgi?id=1177793)) and silences the source element only when every consumer of the captured stream is muted ([bug 1563430](https://bugzilla.mozilla.org/show_bug.cgi?id=1563430)). **Assumed**, to check in both browsers: `blob:` (Media Source) players, which YouTube and the hls.js-style players on aniworld/miruro are, can be captured from a content script; Firefox keeps the video audible while our unmuted Web Audio consumer reads the captured stream; the `AudioContext` starts once the page has had a click or key press (the tap retries on the next one).
- **Placing the clip** (`clip.ts`): speech is found with the engine's `detectSpeech` (in the background; samples travel as 16 kHz 16-bit PCM in base64 because Chromium's messaging is JSON); the clip runs from the first to the last speech overlapping the line (allowed 0.4 s outside it) plus 150 ms before and 250 ms after, or the subtitle timing plus padding when no speech is found. One extra second is stored on both sides with the play range (`clipStartMs`/`clipEndMs`), so the review page can nudge it (`adjustSceneAudio`, `playClip`) without re-encoding. **Assumed**: no fixed delay between the tapped sound and `currentTime` (`latencyMs` is 0); speech detection and the padding absorb small offsets.
- **Loudness** (MINE-19): ITU-R BS.1770 integrated loudness (K-weighting at any sample rate, 400 ms blocks, absolute and relative gates), measured on the clip only, brought to -20 LUFS within ±20 dB and under -1 dBFS peaks. The gain is applied before encoding (exported cards play at the same level anywhere) and stored. **Tested** in unit tests: a full-scale 1 kHz sine reads -3.01 LUFS at 44.1 and 48 kHz.
- **Encoding** (`encode.ts`): WebCodecs `AudioEncoder` (Opus, 32 kbit/s, mono, 48 kHz) with our own Ogg muxer (RFC 7845 headers, pre-skip from the encoder's `OpusHead` when it gives one), faster than real time; else `MediaRecorder` on the samples played silently (real time; `audio/ogg;codecs=opus` in Firefox, `audio/webm;codecs=opus` in Chromium); else 16 kHz WAV. **Documented**: `AudioEncoder` with Opus from Chromium 94 and Firefox 130 on desktop, secure contexts only (MDN, caniuse), so plain-http pages use the recorder. **Tested** in unit tests: the Ogg pages (CRC, lacing, granule positions, end trimming) parse back. **Not tested**: playback of the result in either browser.
- **Storage** (`store.ts`): the clip is a field `audio` on the scene's existing `media` record (next to the frame in `data`), as a data URL, so removing a scene's media removes its sound and the database schema is unchanged; the scene gets `hasAudio: true`. A clip finished after mining was undone is dropped. About 12 KB per 3-second clip.
- **Frames** (MINE-05, `frames.ts`): while a line is on screen, a 32×18 greyscale thumbnail is compared ten times a second (mean difference over 0.12 is a cut); full copies are kept on canvases at 35/50/65 % of the line and 300 ms after any cut inside it; at mining, the copy nearest mid-line not within 250 ms of a cut is encoded. Seek-free; only the chosen copy is encoded. Copies for the last three lines are kept (about 1 MB each at 640×360). Our overlay is never in the picture because the canvas copies the video element only.
- **Protected sites** (MINE-06): black frames fall back to the video's `poster` or the page's `og:image`/`twitter:image`, fetched once per page by the background and redrawn as JPEG; the first time, the learner is told about the browser's hardware-acceleration setting. Tab sound in Chromium: the background calls `tabCapture.getMediaStreamId({ targetTabId })` and an offscreen document (`entrypoints/offscreen/`, reason `USER_MEDIA`) opens it with `getUserMedia({ chromeMediaSource: 'tab' })`, plays it back (capturing mutes the tab) and buffers it the same way; clips are built there from the page's timeline. **Documented** ([Chrome: audio recording and screen capture](https://developer.chrome.com/docs/extensions/mv3/screen_capture)): Chrome 116+, the tab must have been invoked (toolbar button, popup or keyboard command: the activeTab grant), and it needs the `tabCapture` and `offscreen` permissions. Firefox has no `tabCapture` and does not let pages or extensions capture EME-protected sound, so protected videos there get no audio and a note. **Not tested**: any DRM site.

### 20. Dictionaries: imported dictionaries, the word panel, audio and page lookup

Imported dictionaries (Yomitan format) live in their own IndexedDB database, `mitaii-dictionaries`, apart from the learner's data and from the language packs the engine reads directly (section 7). The settings page imports, the background service looks up; both are the extension's own origin and see the same database. Rows are stored in mitaii's own small shape: structured content is flattened to lines of text when importing, so a lookup reads short records and the popup needs no HTML renderer. Every row is keyed `[dictionary, n]`, so removing a dictionary of any size is one key-range delete per store.

- **Documented** (Yomitan's JSON schemas, `ext/data/schemas/dictionary-*-schema.json` in yomidevs/yomitan, read 2026-12-14): the term, term-meta (frequency, pitch, IPA), kanji, kanji-meta and tag bank layouts for formats 1 and 3, the frequency value shapes, structured content tags, and the "form of" definition `[base, [rules]]`.
- **Tested** (unit tests, fake IndexedDB in Node): a generated JMdict-sized dictionary (210,000 entries, 115 MB of JSON, 8 MB zipped) imports in 7.6 s, and the longest stretch without giving the event loop back is 95 ms (unzipping one bank with the engine's reader, then parsing it); rows are converted and written 500 at a time, each batch its own transaction. A real browser writes IndexedDB off the main thread, so the page should stay at least as responsive; **Assumed** until measured there.
- **Tested** (curl against the live API, 2026-12-14): Lingua Libre recordings are found with one Commons API call (`generator=search` on file titles `LL-Q… (<ISO 639-3>)-<speaker>-<word>.wav`, plus `imageinfo` with the uploader and `LicenseShortName`); German, Japanese and Chinese words return CC0 and CC BY-SA 4.0 files. The request is anonymous (`origin=*`) and carries only the word; it runs in the background after the learner turns recordings on and grants `commons.wikimedia.org`/`upload.wikimedia.org`. The panel credits speaker and licence with a link to the file page, as CC BY-SA asks. Without a recording, `speechSynthesis` reads the word and the panel says "Computer voice (…), not a recording".
- The word panel asks the imported dictionaries with every written form it knows (the form in the text, the analyser's dictionary form, the pack entry's headword and variants, the reading in hiragana); pronunciations (IPA, numbered pinyin) are not sent. Dictionaries are shown in the learner's order, each foldable, and the fold state is shared by every tab (`storage.local.dictionaries`).
- Page lookup (DICT-14) is a content script registered with the any-site scripts (`lib/sites.ts`), active only where the site is turned on. The caret APIs give the text under the pointer; it is accepted only if the pointer is on a character's box. The paragraph around it (across links and bold, without ruby readings) is analysed like a subtitle line, so a page shows the same word split, knowledge key and separable-verb links as subtitles; the engine's cursor lookup (`Language.lookupAt`) is the fallback where the analyser found no dictionary word. The page is never changed: the word is marked with the CSS Custom Highlight API, the popup lives in its own shadow root.

### 21. Your data: imports, exports, backups, notes

Everything is in `lib/portability/`; the settings page's "Your data" tab (`entrypoints/options/sections/Data.tsx`) runs imports, exports and restores itself, on the same IndexedDB the background uses (same extension origin), so a large deck never travels through messaging. Only word analysis goes to the background (`send({ type: 'analyze' })`), because it holds the language packs. The main database is at version 3: version 3 adds the `notes` store (key `[lang, key]`, indexes `tags` (multi-entry) and `updated`).

- **Libraries** (all MIT, so AGPL-compatible): [sql.js](https://github.com/sql-js/sql.js) 1.17 (SQLite in WebAssembly, loaded from the extension's own `sql-wasm-browser.wasm`) to read and write Anki collections, [fflate](https://github.com/101arrowz/fflate) for zip, [fzstd](https://github.com/101arrowz/fzstd) to decompress zstd.
- **Anki packages, reading** (ONB-04). **Documented** (Anki's `rslib/src/import_export/package/meta.rs` and `media.rs`): a `meta` file (protobuf) gives the version: 1 is `collection.anki2`, 2 is `collection.anki21`, 3 is `collection.anki21b`, zstd-compressed, with a protobuf media list and zstd-compressed media files; older packages have a JSON media list `{"0": "name"}`. Both the schema-11 (models and decks as JSON in `col`) and schema-18 (`notetypes`, `fields`, `decks` tables) collections are read. Schema 18 declares `COLLATE unicase`, which sql.js cannot register; the schema is rewritten to `NOCASE` with `PRAGMA writable_schema` and reopened. **Tested** on packages made by Anki 26.11 itself (both the latest format and "support older Anki versions").
- **Anki, mapping** (ONB-04): each note type gets a guessed role per field (word, reading, meaning, sentence, translation, picture, sound) from field names, and from content for pictures and sounds; cloze types become sentence cards; the learner corrects it with a preview of the first notes. The word is looked up with the language engine so the card and the knowledge key match what subtitles show; notes without a single dictionary word are listed and left out. **Scheduling**: the review log is replayed through our FSRS scheduler to get memory (stability, difficulty), but Anki's own due date is kept; reps and lapses are the larger of Anki's counts and the log's. Old-scheduler (v1) learning answers have three buttons (again/good/easy) and are mapped so. A card with an interval of 21 days or more makes its word known (mature card event); others are learning. Every Anki answer is kept as a review log entry. Pictures and sounds become the scene's media; a sound is stored as one clip covering the whole file.
- **Anki packages, writing** (ONB-07): we write the legacy version-2 layout (`collection.anki21` plus the same file as `collection.anki2`, JSON media list, `meta` saying 2) with the schema-11 tables copied from Anki's `schema11.sql`, two fixed note types ("mitaii word", "mitaii sentence") and decks `mitaii::<Language>`. It is the format every Anki since 2.1 imports. Card data carries `{"lrt": …}` (last review time) so Anki's check finds nothing to repair. **Tested**: re-imported by our own reader; the schema matches Anki's; imported into a throwaway collection by Anki 26.11's Python library, whose "Check Database" reports nothing to fix (the test is skipped where Anki is not installed).
- **Word lists** (ONB-05, `wordlists.ts`). Plain text and CSV/TSV (delimiter detected, RFC 4180 quoting) with an optional state column. **Documented** formats: jpdb's `reviews.json` (vocabulary decks with each card's reviews and grades; a word is known when its last grade was "known"/"never forget" or its passing streak has at least three answers spanning 21 days), Jiten's word export (`=== MASTERED/MATURE/YOUNG/BLACKLISTED ===` sections) and Jiten's JSON backup (card states 0–6), all from the open source of [Jiten](https://github.com/Sirush/Jiten), which imports jpdb. **Assumed** (no public specification found): Migaku's JSON word list (`status` 2 known, 1 learning, -1 ignored) and LingQ's CSV (`term`, `status` 1–4, or 0–3 with 3 known). Each word is turned into a knowledge key by the engine; known and ignored are recorded as `mark` events and learning as a `lookup`, tagged with the source (`import:jpdb`, …), so they can be explained and undone like any other event. Imports never lower what the learner already has.
- **Export** (ONB-07): one zip with `README.txt`, `mitaii-backup.json` (every store, restorable), `words.csv`, `history.csv` (the knowledge events), `cards.csv`, `reviews.csv`, `notes.csv`, one `.apkg` per language, and `media/` with each picture and sound as a file plus `media/index.json`. Separate buttons give one language's `.apkg` or `words.csv`. Nothing is limited or hidden.
- **Backups** (DATA-06): a separate database, `mitaii-backups`, holds snapshots of every store of the main database. Pictures and sounds are copied once and shared between snapshots (media records are never changed after they are written), and dropped when no snapshot uses them. A daily backup is taken when the last one is a day old (`startBackupSchedule()` checks hourly with `browser.alarms`); a daily backup of unchanged data only updates its time. The learner keeps 1–60 daily backups (7 by default; `storage.local.backups`); the last three backups taken before an import or a restore are kept, and backups the learner took by hand are kept until deleted. Restore asks first, takes a backup of the current data, then replaces every store in one transaction. A downloaded backup or an export zip can be restored too. A snapshot from a newer database version is refused with a message.
- **Notes and tags** (KNOW-23): `notes:get`, `notes:getMany`, `notes:set`, `notes:delete`, `notes:search`, `notes:tags` through the module handler; `lib/portability/notes.ts` wraps them for pages and content scripts. Tags are cleaned (lower case, no `#`, comma-separated); a note with no text and no tags is deleted. The "Your data" tab lists, searches, filters by tag, edits and deletes them; they are in backups and exports.
- **Media stays personal** (DATA-09): pictures and sounds captured from videos often belong to someone else, so they are for the learner's own use. Nothing in `lib/portability` makes a network request or sends media to the background (a unit test reads the code to keep it so); exports and backups go only to the learner's own disk or browser, and the export's `README.txt` and the settings page say they are not to be shared, published or uploaded. Any future sync or sharing feature must leave media out unless the learner made it.
- **Upgrades** (ENG-13): unit tests open frozen copies of the version-1 and version-2 schemas filled with realistic records, then open them with the current code and check that every record survives and the new stores exist; an open settings page lets go of the database when another context upgrades it (`onversionchange`).

### 22. Language data: frequency, the learner's own language, licences, downloaded packs

Built by `crates/mitaii-pack` (see its README for sources, sizes and publishing) and read by `lib/languages.ts`.

- **Frequency** (DICT-26): entries carry `freq`, a rank in wordfreq's large list (1 = most common), stored behind a flag bit in pack format 2; format 1 packs still read and an old engine refuses format 2 with a clear error. Coverage: German 76 % of entries, Chinese 71 %, Japanese 29 % (JMdict lists many rare words; 食べる is rank 1,098). wordfreq tokenises like the engine's languages do only roughly: it case-folds German (both *Morgen* and *morgen* get rank 324), splits Japanese inflections off (the stem 食べ outranks 食べる), and segments Chinese with jieba. `lib/frequency.ts` turns a rank into a band: very common ≤ 2,000, common ≤ 10,000, rare beyond. **Assumed**: those cut-offs; they follow common vocabulary-size milestones, not a study of our data.
- **Gloss languages** (LANG-04, DICT-12): meanings in other languages are files of their own next to the pack (`glosses-<lang>.pack`, the pack format with entry *n* holding the senses of main entry *n*), so a learner downloads one small file instead of every language. Sources: JMdict's German, French, Russian, Spanish, Dutch, Hungarian, Swedish and Slovenian editions (lined up by JMdict entry number); HanDeDict and CFDICT for Chinese (by characters and pinyin, then Simplified and pinyin, then a unique Simplified headword); the German Wiktionary for German, both its German definitions (monolingual) and its translation tables in 13 languages (by headword and part of speech). The language is a setting (`glossLanguage` in storage, `lib/gloss-language.ts`, default: the browser's language when a pack offers it). `languages.ts` loads the chosen file as a second engine `Language` and lays its senses over entries in `entriesById` and over the short meaning of subtitle tokens; entries left in English while another language was chosen are marked `glossLang: 'en'`, and an AI translator can be registered (`setGlossTranslator`) to fill them. Monolingual definitions win over the learner's language only when switched on. **Tested** in unit tests with a stand-in engine; not yet in a browser.
- **Noun facts** (LANG-23): of 53,176 German nouns, the English Wiktionary gives 99.6 % a gender, 98.5 % a plural or a "singular only" mark (`info.singularOnly`, from its `.sg` templates), 98.9 % a genitive; the German Wiktionary fills gaps to 99.7 %, 99.1 % and 99.2 %.
- **Licences** (DICT-04, LEGAL-02, LEGAL-03): every source is in `licenses.rs`, written into each manifest with its version, licence link, what it is used for and the credit its licence asks for; the About screen lists them per pack. The audit is `docs/data-licences.md` (**Documented** against each licence's text). The tokeniser dictionaries' `NOTICE.txt` now ships in the pack, as the IPADIC licence requires.
- **Downloaded packs** (PLAT-17): `mitaii-pack release` writes flat release files and `packs.json` (each file's size and SHA-256). The extension fetches the index from the latest GitHub release, downloads a pack the first time a language is used (dictionary and tokeniser, plus the learner's gloss file), checks every file's checksum, and stores the files in their own IndexedDB database (`mitaii-packs`, `lib/packs/store.ts`); a version's files are written first and the record pointing at them last, so an interrupted download is never used and resumes file by file. Installed packs check the index once a day and replace themselves with a newer version. Bundled packs, when the build has them, win over downloaded ones. **Tested** in unit tests (fake IndexedDB, stubbed `fetch`): download, checksum failure, resume, update, removal, gloss files, missing permission. IndexedDB over the Cache API: both exist in Chromium's extension service worker and Firefox's event page; IndexedDB stores the bytes without a synthetic response and is what the extension already uses. **Documented**: `unlimitedStorage` (already requested) lifts the quota for an extension's IndexedDB in both browsers. **Tested** with curl: neither `github.com` nor `release-assets.githubusercontent.com` sends CORS headers on release downloads, so the extension needs host access to them; they are requested as optional permissions from the About screen's Download button (`PACK_ORIGINS`), and a pack is downloaded on first use only once that access exists.

### 23. Language analysis: the pack interface, tiers, phrases, cursor lookup and re-splitting

- **Language-pack interface** (`crates/mitaii-core/src/lang/support.rs`): each analyser implements one trait (`LanguageSupport`: analyse lines, match an exact piece of text, key an entry, reading to show, which phrases count, cursor lookup with defaults) and is listed once in a registry. The engine picks the support from the pack's language and whether tokeniser files were given; a language with no analyser of its own gets the generic one. Adding a language with its own analyser is one module and one registry line; nothing in `engine.rs`, the WebAssembly bindings or the extension changes. **Tested** (unit tests of the registry).
- **Support tiers come from the engine** (`languageInfo(lang, hasPack, hasTokenizer)`, `Language.info()`): **Full** = a dedicated analyser with its pack (German; Japanese and Chinese with their tokeniser files), **Good** = a pack analysed generically (any other language, or Japanese/Chinese without tokeniser files), **Basic** = no pack. The answer also says the tokeniser (`lindera-ipadic`, `lindera-jieba`, `unicode-words`, `dictionary-match`), readings (kana, pinyin, IPA), lemmas, compounds, phrases and whether the language is written with spaces. The generic analyser splits scripts written without spaces (Thai, Lao, Khmer, Burmese, and Japanese or Chinese without tokenisers) by longest dictionary match over grapheme clusters, since Unicode word breaking cuts them between every character. **Tested.**
- **Multi-word expressions** (`lang/expressions.rs`): after analysis a second, longest-first pass over runs of up to 8 words looks each run up as written (spaces collapsed), with a sentence-initial capital lowered, and with its last word in dictionary form (気をつけて → 気をつける). Every word of a phrase carries it as `token.expression` `{ start, end, text, lemma, reading, entryIds, gloss, itemKey }`; the words keep their own analysis. Each language decides what counts: German takes any multi-word key (Wiktionary has about 860, e.g. "auf jeden Fall", "an sich", "es tut mir leid"; "zum Beispiel" and "zu Hause" are not in the current pack); Japanese takes JMdict expressions of three or more characters that do not end in a particle or consist of a word plus the copula (so not "それは", "そうだ"); Chinese takes joined words of three or more Han characters (chengyu and 不好意思, which the segmenter splits). **Tested** on the corpus (below).
- **Cursor lookup** (`Language.lookupAt(text, offset)` → `{ start, end, text, entries, lemma?, reasons? }` or undefined): Yomitan-style and independent of the line's segmentation, for the word popup and lookups on ordinary pages. Japanese and Chinese read up to 24 characters from the character under the cursor and take the longest that matches; Japanese deinflects each candidate with rules written for this project (`lang/deinflect.rs`: godan rows, ichidan, する/くる, い-adjectives, ます forms, te-form auxiliaries and their contractions, causative/passive/potential, する-nouns), keeping only entries of the conjugation class the rule needs, and reports the steps ("causative", "passive / potential", "past"). Spaced languages start at the word under the cursor: phrases first, then the word (German ranking, so inflected forms resolve), then the longest known piece of it from the cursor, so pointing inside "Krankenversicherungskarte" at "versicherung" finds *Versicherung*. Only a window of about 1 KB around the cursor is segmented. Measured in Node on the real packs (**Tested**): 0.015 to 0.085 ms per lookup, 0.17 ms in a 60,000-character text.
- **Compound parts as items**: each German compound part carries its own `itemKey` and `entryIds`, and `likelyUnderstandable(token, stateOf)` (in `@mitaii/engine/view`, mirrored in Rust and checked to agree) says a compound reads as understandable when every part is known or ignored and at least one is known.
- **Re-splitting by the learner**: `Language.resplit(line, start, end)` returns the line's tokens with that span made one word (tokens it cuts through are split at its edges and their pieces looked up again; links and phrases it breaks are dropped), and `Language.setUserWords(words)` keeps each listed span together wherever it occurs, which also splits a word the analyser joined (marking 马马 splits 马马虎虎). In spaced languages a listed word only applies at word edges. The list lives in the extension and must be set again after a language is reloaded.
- **Readings for Chinese**: `pinyinToZhuyin` and `pinyinTones` read numbered pinyin and the tone-marked pinyin the tokens carry; the TypeScript copies in `@mitaii/engine/view` agree with the engine on every reading in CC-CEDICT, in both forms (**Tested**).
- **Frequency** (`Entry.freq`, rank 1 = most common, from the packs once they carry it): German adds 2 for the top 1,000 and 1 for the top 10,000 to its ranking, Japanese 2/1 for the top 2,000/20,000, Chinese up to 3 by the logarithm of the rank (outweighing its old "more senses" proxy), and the generic analyser and phrases sort by it. The packs at hand did not carry it yet, so only unit tests exercise it.
- **Tokeniser corpus** (`crates/mitaii-core/tests/corpus/{de,ja,zh}.txt`, run by `cargo test`): 101 subtitle-style sentences with the expected words, dictionary forms, phrases, compound parts and cursor lookups, on the real packs (skipped without them). Known mistakes are kept in the corpus marked `>!`, so they are visible and flagged when they start passing. `MITAII_CORPUS_PRINT=1` prints the analysers' output in the corpus format.

### 24. The word popup: why a state, AI's pick and translation, placement, themes

`lib/word-popup.ts` stays framework-free (shadow root, the `h` helper). Wave 2 (W10) added, all optional so existing callers keep working:

- **Why this state** (KNOW-14): when pinned, the popup sends `knowledge:explain` on each redraw (the state may just have changed) and shows the reason under the headword. An **Undo** appears only when the engine gives `undoOf` *and* the change is older than this look (the glance or lookup the popup itself caused is not offered, or every new word would show Undo). Undo sends `knowledge:undo`, shows the new state and reason at once and calls `WordPopupOptions.onStateChange(itemKey, state)`. `popup.canUndo` and `popup.undo()` let a caller route a key; `WordView.undoKey` labels the button. The page lookup (`lib/dictionaries/page-lookup.ts`) is wired (Z). **The overlay is not wired yet** (lead/W9): pass `onStateChange: (key, state) => { this.states.set(key, state); this.restyle(key); this.fillPopup(); }` to `new WordPopup(...)`, pass `undoKey: displayKey(keys.get('undo'))` in `fillPopup`, and in the `undo` action (and its availability check) call `this.popup.undo()` first when `this.active?.pinned && this.popup.canUndo`, else `undoMine()`.
- **AI's pick for this line** (AI-01): `WordView.ai` = `{ entryId, sense, gloss }`, the lookahead's `SenseChoice`. The quick look adds one line "AI's pick for this line: …" with an AI badge; the pinned panel shows a labelled block above the dictionary ("Meaning N in the built-in dictionary below.") and marks that sense in the entry, which stays visible. No request on hover; nothing shown without a pick, so nothing while AI is off. **The overlay must pass it** in `fillPopup`: `ai: this.ai.choice(this.shown, active.token.partOf ?? (this.tokens[this.shown] ?? []).indexOf(active.token))` (the word's head index, as mining's `target.head`).
- **AI translation of meanings** (LANG-04): the pinned popup reads the learner's own language (`loadGlossSettings`) when an entry's `glossLang` differs from the language learned, and only for a real fallback (meanings neither in the learner's language nor monolingual) asks `ai:status`; with AI on and usable it offers "Translate with AI", which sends one `ai:translateGloss` per sense (at most 8) with `learnerLang` set to the gloss setting's language (the service would otherwise use `settings.nativeLang`, a different setting) and shows each answer under the English, labelled "AI translation". In the background, `lib/ai/gloss-translator.ts` is registered with `setGlossTranslator` by `lib/ai/handler.ts`: it lays *cached* translations over fallback senses wherever entries are read (`glosses` = translation, tag `AI translation`, the English in `aiSource`; `glossLang` becomes the learner's once every sense is translated). It never asks the provider, so the lookahead's entry reads cost nothing, and it does nothing while AI help is off.
- **Placement** (UX-07): `placePopup` in `lib/word-popup-placement.ts`, pure, rectangles in viewport coordinates in, `left` and `top` or `bottom` relative to the container out. The area is the container clipped to the window, minus 8 px. Side: above when the line (the `.stack`, else `.line`, else the anchor) is in the lower half of that area, below otherwise; the other side only if the popup does not fit and the other side is bigger; when it does not fit it gets `maxHeight` and scrolls; only with under 56 px on both sides may it cover the line. Horizontally it centres on the word and, when it overlaps the face area (`faceArea`: 30–70 % across, 8–55 % down the video), moves to whichever side of that area overlaps less, nearer side first. The page lookup passes `avoidFace: false`. In the overlay's drawer the popup is not placed (the drawer's CSS lays it out). **Assumed**: the face area is a heuristic for typical framing, not face detection.
- **Themes** (UX-02): `PANEL_THEMES` in `lib/overlay-appearance.ts` holds the popup's colours per theme; `panelThemeCss()` writes them as `--wp-*` variables on `.popup` (dark) and under `:host([data-theme='light']) .popup` / `.popup[data-theme='light']` (light); `WORD_POPUP_CSS` starts with that, and `word-popup.css` has no literal colours. The overlay already sets `data-theme` on its host from `WatchSettings.theme`; the page lookup does the same and follows storage changes. The backdrop is 94–96 % opaque with a 6 px backdrop blur. **Tested** (unit): every text colour against the backdrop, raised chips, AI and active-sense tints, composited over pure white and pure black, reaches WCAG AA 4.5:1 in both themes. The extension pages follow the system setting: ui-sdk's `web.css` defines its colours with `light-dark()` under `color-scheme: light dark` (**Documented**, `@ui-sdk/core/dist/web.css`), `ui/global.css` does the same for mitaii's accents, and each page's `index.html` declares `<meta name="color-scheme" content="light dark">` so the first paint is already dark. The pages do not follow the "Panel theme" setting, which is about panels over video.

### 25. The subtitle line's words: expressions, compounds, fading, re-splitting, the card key's lookahead

Wave 2 (W9). The overlay (`lib/overlay.ts`) stays framework-free; its rules live in pure helpers (`lib/overlay/words.ts`), its background messages in `lib/overlay/handler.ts` (`overlay:resplit`, `overlay:forgetWord`, `overlay:states`), and its settings under their own key (`overlayWords`, `lib/overlay/settings.ts`). Its class names (`expr`, `gap`, `compound`, `likely`, `cpart`, `faded`, `resplittable`, `resplit-sel`) do not collide with the word popup's, which shares the shadow root.

- **Expressions** (MINE-12): every word of a phrase carries the same `token.expression`; the words and the spaces between them get an inset-shadow line (so it never fights the state underline), light up together, and E saves the expression (its lemma, meaning, entry and item; each word marked) while Shift+E saves the word. A separated verb is always the verb. `mineTarget` decides; the popup's key hint names what E saves.
- **Meaning before saving** (MINE-23): N, while a word's full entry is open, steps through the senses of the entry the card would use, starting from the one the entry shows in use (`activeSense`, or AI's pick). The choice is put on the token as `sense`, which `activeSense` already honours, so the entry highlights it without a change to the popup; it goes into `MineRequest.sense` and is dropped when the popup closes.
- **Compounds** (LANG-22): `alignParts` lines the parts' dictionary forms up with the word's letters (a dropped -e, linking letters of up to three), and gives up rather than guess. An unknown compound loses its own underline and each part takes the underline of its own state; one of known parts (`likelyUnderstandable`) gets a faint dotted line. `analyze` reports only the words' states, so the overlay asks `overlay:states` once for part keys.
- **Fading** (KNOW-05): `countUnknown` counts as `linesComprehension` does (one count per word, a separated prefix with its verb, ignored and auto-ignored words left out unless marked); over `FADE_UNKNOWN_SHARE` (25 %) unknown, the line's underlines go thin and faint; hovering or the word cursor still shows a word's own. **Auto-ignored** words (KNOW-18) are plain text but still `.word`, so they are looked up on hover.
- **Re-splitting** (LANG-50): for languages without spaces only. `ResplitGesture` becomes a drag after 6 px, so clicks and hover are untouched; the click that ends a drag is swallowed. The character under the pointer comes from per-character `Range` boxes (readings skipped), falling back to the whole word under the pointer. `overlay:resplit` stores the text under `userWords:<lang>` (newest last, at most 5,000), applies `setUserWords`, and replies with `Language.resplit`'s tokens, their classes and states; lines elsewhere with that text are analysed again. `languages.ts` applies the stored list whenever a language loads (also after an engine restart). Undo (the note's button or Z) removes the word. The line is not text-selectable in these languages, since a drag means re-split. **Assumed**: per-character `Range.getBoundingClientRect` inside a shadow root works the same in Chromium and Firefox (it is standard DOM); not tried yet.
- **Chinese readings** (LANG-52): `readingText` writes the token's pinyin with tone marks or as zhuyin (`pinyinToZhuyin`), from the setting in General.
- **The card key's lookahead** (MINE-02, MINE-05): the track is analysed ahead already; `EntryLookahead` fetches the entries a card from the next 3 minutes could use (unknown words and expressions), which warms the background (meanings in the learner's language, cached AI translations) and gives N its senses at once; `FramePicker.prepare` chooses and encodes the line's picture in idle time (at 70 % of the line, when it ends, on pause) and `pick` hands it over while nothing changed since (another candidate, a new cut, or, paused inside the line, the video moving). **Tested** (jsdom, instant background): 4–6 ms from key to saved card on the page side; 0.05 ms for a prepared picture against 25 ms+ when encoding at the key press. The background's part (entry, database write) is not measured here.

### 26. Interface languages: a small typed catalogue of our own

The interface must be translatable in every surface (React pages, the framework-free overlay in content scripts, the background), in Chromium and Firefox, in a language the learner picks in settings rather than the browser's, with plurals and number formats, and without a large dependency.

- **Documented** (MDN, "Internationalization", *Localized string selection*): `browser.i18n.getMessage` picks the browser's own locale, then `default_locale`; there is no way to ask for another language. It cannot follow a setting, so it is used only for what the browser itself reads: the extension's name and description (`public/_locales/<lang>/messages.json`, `__MSG_extName__` and `__MSG_extDescription__` in the manifest, as WXT's i18n guide shows). MDN: `default_locale` must be present exactly when `_locales` is.
- **Decision**: `lib/i18n/`, about 250 lines with no dependency. English texts are the source, one file per area (`en/review.ts`, `en/data.ts`, …), with keys prefixed by area; each language mirrors them under `locales/<code>/`. `t(key, params)` takes its key and parameter names from the English text, so a missing key or `{placeholder}` fails `tsc` (**Tested**: `@ts-expect-error` lines in `lib/i18n/i18n.test.ts`). Plural texts give one form per `Intl.PluralRules` category and are chosen by `count`; numbers in parameters go through `Intl.NumberFormat`; `format.ts` adds dates, lists, language names (`Intl.DisplayNames`) and the review intervals. All of `Intl` is built into both browsers, which is why no library is needed. **Assumed**, not measured: i18next or FormatJS would each add more code than this module and still need the same typing work.
- **Missing translations** show in English with one console warning per key; a test lists every key a language lacks or adds, plural forms the language needs (`Intl.PluralRules(...).resolvedOptions().pluralCategories`), and placeholders or `<kbd>` markup that differ from English (**Tested**).
- **Loading**: English is bundled; other languages load with a dynamic `import()` when chosen. **Assumed**: in extension pages Vite makes each language its own chunk (to check in a build's `chunks/`). **Documented** (WXT, *ES modules*): the background and content scripts are single IIFE files, so there the dynamic import is bundled in and nothing is fetched.
- **The choice**: `storage.local.interfaceLanguage` ('' follows the browser: `i18n.getUILanguage()`, then `navigator.languages`, by primary subtag; else English). `ensureI18n()` reads it once and follows `storage.onChanged`, so every open page switches when the setting changes (**Tested** with a stubbed `browser`). Pages wait for it before their first draw, so they do not flash in English, and keep `<html lang>` on the interface language; content scripts must not touch the page's `lang`.
- **Formatted controls**: **Documented** (ui-sdk `number-input.md`, `slider.md`): number inputs and sliders format by the page's `lang` unless given `locale`; converted pages pass `locale` explicitly so a change applies at once.
- Text with keys in it uses markup in the catalogue (`Press <kbd>E</kbd> …`), drawn by `Rich`, so translators can move the key within the sentence.

### 27. Onboarding: the vocabulary check, seeding, the beginner path, comprehension per video

A welcome page (`entrypoints/onboarding`, React and ui-sdk) opens on first install (`runtime.onInstalled`, reason `install`) and from the toolbar popup. Logic is in `lib/onboarding/`; background messages are `onboarding:*` (`handler.ts`); its state is the `onboarding` storage key (`settings.ts`). The learner's own language is the existing gloss-language setting; finishing that step also sets `nativeLang`, the translation line's language.

- **Words by frequency.** The engine lists entries by id only, so the background loads a second, short-lived engine `Language` from the pack file alone (no tokeniser, no gloss layer, so nothing reaches an AI translator), scans every entry, keeps those ranked up to 10,000 and frees it: 0.3–0.5 s and a temporary second copy of the pack in WebAssembly memory (**Tested** in Node on the real German, Japanese and Chinese packs). Item keys mirror the engine's `entry_item_key`; on the real packs they match what the analyser gives the word written alone for 104/110 German, 111/114 Japanese and 168/174 Chinese sampled words (**Tested**). Engine call that would replace the scan: `Language.byRank(maxRank)` returning id, headword, reading, parts of speech, rank, the common flag and the item key.
- **Test words.** One per written form; no names (CC-CEDICT's are recognised by a capitalised pinyin reading), particles, affixes, numbers or abbreviations; Japanese only with JMdict's "common" mark, since many ranked JMdict entries are rare homographs sharing a common word's rank.
- **Pseudo-words** are generated at run time: German from common onsets, vowels, endings and suffixes; Japanese kana words of verb, adjective, noun and loanword shapes plus pairs of common kanji; Chinese pairs of common content characters. Each is dropped if the dictionary lists it, if a lookup from its start covers most of it, if it is a listed kanji or hanzi pair, or (German) if it contains a real word of four letters or more. **Tested**: none of the generated words is in the packs. **Assumed**: that a pair the dictionary does not list is not guessable from its characters.
- **Scoring.** Per frequency band, the correction for guessing p = (h − f)/(1 − f) (Meara & Buxton 1987; one of the four corrections compared by Huibregtse, Admiraal & Meara 2002, Language Testing 19; **Documented** via Stubbe & Stewart 2012, Shiken Research Bulletin 16(2), which also notes that Mochida & Harrington 2006 found little difference between them), made non-increasing across bands, gaps filled from neighbours; known words = Σ band width × p. More than a quarter of pseudo-words accepted marks the result unreliable and then nothing is seeded (**Assumed**: the quarter). With 10 pseudo-words the false-alarm rate is coarse: in simulations honest learners land within about 200 words of the truth, while learners who say yes to 30% of unknown words are still over-estimated by 500–1,200 words (**Tested**, seeded simulations), about half the uncorrected error.
- **Adaptive.** 50 items, one pseudo-word in every five; a sweep of two words per band, then a staircase on the first band the smoothed rates put below one half and its neighbours.
- **Coverage** ("roughly X% of a typical video") interpolates published English figures for word families in speech and television (Nation 2006; Webb & Rodgers 2009: about 3,000 families give 95%, 6,000–7,000 give 98%) in log rank. **Assumed**: our ranks are lemmas of other languages, so the figure is rough, and the page says so.
- **Seeding** (KNOW-24): words ranked up to where the smoothed share known falls below 80% (**Assumed**: the threshold) become `known`, `confirmed: false`, cause `assumedKnown`, written with one log entry each (`{type: 'assumeKnown', source: 'onboarding:vocab-check'}`) in one transaction; only words that are new or only seen. The engine already treats such a record as an assumption: a glance or lookup drops it, and KNOW-14's undo takes it back (replay skips the unknown event). A re-test with a lower level undoes earlier seeding above it. `knowledge:explain` says "Taken as known from your vocabulary check".
- **Engine change wanted:** a real `assumeKnown` event in `knowledge.rs` (moves new or seen, unconfirmed, cardless items to known, unconfirmed, cause `AssumedKnown`; explanation text as above). Until then a full `rebuildKnowledge`, or an undo or card removal on a seeded word, replays without the seeding.
- **Beginner path** (ONB-03): kana tables and a self-check; pinyin, the tones and a tone quiz; German sounds, each heard through `speechSynthesis` with a note that the voice is synthesised (and a note when the browser has no voice for the language). The starter deck (SRS-28) makes 50, 100 or 300 cards through `mine`, so they behave like mined words; their one scene is the word, from the source "Starter deck".
- **Comprehension per video** (DISC-01): the popup asks the frame's session for its track (`{type: 'track:lines'}`, answered in `lib/session.ts` with the lines and when the video's session started) and the background for `onboarding:videoComprehension`. Each track's tokens are kept (last four tracks, keyed by a hash of the lines), so later calls only read knowledge records. "Before" counts records changed after the session started in their earlier state (`change.from`): one step of history, enough for known or not (**Assumed**: a word changed twice in one session is rare).

### 28. Engine and data: names without capitals, cards in the knowledge rebuild, one learner store, CI

- **Japanese names** (KNOW-18): Lindera's IPADIC marks proper nouns in its second part-of-speech field (`名詞,固有名詞,{人名,地域,組織,一般}`); the analyser gives such words the part of speech `name`, so `classifyTokens` leaves them out of comprehension figures and the overlay draws them plain. Languages (日本語, 英語) are `名詞,一般` and stay vocabulary. **Tested** on the real pack (corpus, `~` lines): 田中, 東京, 山田, 太郎, ソニー, 鈴木, 京都, アメリカ are names.
- **Chinese names**: jieba's tags (read through Lindera) were tried and dropped: on the corpus lines it tags 北京 and 上海 `ns` but splits 王小明 into 王 `nr` + 小 + 明 and tags 丽 in 马丽 `nr`, and the analyser re-splits words the dictionary lacks anyway (**Tested**). CC-CEDICT capitalises the pinyin of proper nouns, so a word of two or more characters whose best entry reads with a capital is a name, except languages and dialects (gloss) and words ending in 人 (nationalities). Single characters never are: 王 is "king" far more often than the surname. **Tested** (corpus): 北京, 中国, 上海, 微软, 美国, 台湾 are names; 中文, 汉语, 英语 and 美国人 are not.
- **Corpus classes** (LANG-16): a `~` line in `tests/corpus/<lang>.txt` lists the words left out of comprehension figures with their class (`~ 田中:name 三:number`), and no others; `~` alone says none.
- **Cards in the rebuild** (DATA-02): live reviews already log a `card` event per answer (`lib/reviews.ts`), so for them the log is complete. Cards that arrive without those events (an Anki import writes cards and reviews, then one summary event per word; a restore of the cards alone) are now counted too: `rebuildKnowledge` reads the cards and the review log, the engine's `cardHistoryEvents` gives the events each word card stands for and the item's log lacks (one at creation, one per answer, mature once an answer other than "again" leaves stability at `MATURE_DAYS` or more; a logged card event at the same time is the same answer), the record is replayed with them, and they are appended to the log with `source: 'reviews'` (after the walk over the log, so the walk never meets them) so that later undo or card-removal replays see them. **Tested** (fake IndexedDB, real engine and FSRS): a word looked up, mined and answered to maturity through `mine` and `answer` rebuilds to the identical record, from the log alone and from the cards alone.
- **One learner store** (PLAT-08): `crates/mitaii-core/src/knowledge/store.rs` defines `LearnerStore` (read and write a record, read an item's log, append to it, list items, list word cards) with `record_events` and `rebuild` written once over it, matching `lib/db.ts` and `lib/knowledge-rebuild.ts`, and `MemoryStore` as the reference implementation. The desktop app implements the trait over SQLite (one transaction per call) and gets the same rules; the extension keeps IndexedDB, which cannot be driven synchronously from Rust, and calls the same engine functions through WebAssembly.
- **A glance at an assumed word** (KNOW-12 / KNOW-24, decided by the owner on 2026-12-14): hovering a word taken as known (from exposures or the vocabulary check) leaves it known and only counts the glance; opening the full entry drops the assumption. `Rules.glanceDropsAssumed` (default false; `glance_drops_assumed` in Rust) brings back the old rule where any glance drops it. **Tested** in Rust, engine and extension unit tests (`a_glance_keeps_an_assumption_and_a_lookup_drops_it`, `test/onboarding/seed.test.ts`).
- **CI** (`.github/workflows/ci.yml`): job `rust` builds the packs (`cargo run --release -p mitaii-pack`) and runs `cargo test --workspace` with `MITAII_CORPUS_REQUIRE=1`, which turns a missing pack into a failure instead of a skip; job `web` builds the WebAssembly engine (wasm-bindgen at the `Cargo.lock` version, installed once and cached with `~/.cargo/bin`), then runs the type checks and the engine and extension tests. The pack sources (`data/raw`, about 450 MB without unpacked copies) are cached under `pack-sources-v1-lindera-<LINDERA>-wordfreq-<WORDFREQ>-<YYYY-MM>-<hash of crates/mitaii-pack/src>`: the two pinned versions are read from the builder's source, since their downloads are saved under unversioned names; the month refreshes the sources fetched as "latest" (Wiktionary extracts, JMdict, CC-CEDICT, HanDeDict, CFDICT); a builder change restores the month's downloads. Action versions from their documentation (Context7, December 2026): `actions/checkout@v7`, `actions/cache@v6`, `Swatinem/rust-cache@v2`, `oven-sh/setup-bun@v2`, `dtolnay/rust-toolchain@stable`. **Tested** locally: actionlint 1.7.12 reports nothing; every step's command runs here; the packs build from cached sources in 25 s (1 min 23 s with compiling). Not yet run on GitHub.

### 29. Pages in the learner's language, support tiers, and a keyboard and screen-reader checklist

- **Pages translated** (UX-01): the toolbar popup (with the video estimate), the welcome page and its beginner path, and the Watching and Dictionaries settings with the settings page frame now draw every text through `t()`. They use one catalogue area per surface (`popup`, `onboarding`, `primer`, `watching`, `dictSettings`, `gloss`, `tier`), and each area has a German mirror that uses the informal "du". Language names come from `languageName()` (`Intl.DisplayNames`); the `LANGUAGES` constant stays as data. The popup and the welcome page wait for `ensureI18n()` before their first draw, as the settings page does. The review intervals (`formatInterval`, `formatUntil`) moved from `lib/cards.ts` to `lib/i18n/format.ts`. `lib/gloss-language.ts` is loaded by content scripts, so it does not import the catalogue. Its texts live in the `gloss` area, which only the settings control reads. The beginner path translates its explanations; the kana, pinyin and German letters stay as data. **Tested**: `test/i18n-pages.test.tsx` draws every page, section and beginner path in German and fails on any missing-key warning.
- **Support tiers** (LANG-02): the background answers `onboarding:tiers` with each language's tier now and, if no pack is installed, the tier it would reach with one. The tier comes from the engine's `languageInfo(lang, hasPack, hasTokenizer)`, the single source of truth. "Has a pack" means installed (bundled or downloaded) for now, or published or downloadable for the "with a pack" figure. **Assumed**: `hasTokenizer = hasPack`, because a pack carries the analyser's dictionary. The welcome page's language step, the popup's language choice and Settings → About each show one sentence per tier ("**Full support**: words are split by a dedicated analyser …", "… Full support once its dictionary is downloaded."). **Tested** on the real engine: German bundled is Full; Japanese is Basic without its pack and Full with it; an installed French pack is Good; Spanish is Basic and would be Good with a pack; Korean is Basic.
- **Keyboard and screen-reader checklist** (UX-03), checked on every extension page: the toolbar popup, the welcome page and beginner path, all six settings sections, the review page and the subtitles page. The overlay and word popup belong to section 24 and are not covered here.
  1. Every control is a ui-sdk part with a name: the ui-sdk agent snapshot lists no unnamed control. Selects and inputs without a visible label get `aria-label`.
  2. Tab order follows the page: no positive `tabindex`, and Tab moves forward through the controls in DOM order.
  3. Focus is visible: ui-sdk's `web.css` draws a `:focus-visible` outline on every part, link and `summary`, and no page stylesheet removes an outline (`outline: none` or `0`).
  4. Headings never skip a level.
  5. Focus is never lost:
     - A button that disables itself while it works keeps focus (`focusableWhenDisabled`, which uses `aria-disabled`) and stays drawn.
     - A welcome-page step change moves focus to the new step's title (`StepTitle`, an `h2` with `tabindex="-1"`).
     - On the review page, "Show answer" moves focus to "Good", and rating moves it to the next card's "Show answer".
     - Dialogs trap focus and return it when they close.
  6. Text in the language being learned carries `lang` (kana, pinyin, German sounds, romaji as `ja-Latn`, a language's own name), so a screen reader switches voice.
  7. Changing status (downloads, the tier sentence, results) is in a `role="status"` or `aria-live="polite"` region.
  8. Arrow keys move between the settings tabs, and the shortcut recorder keeps focus while it records.
  **Tested** (jsdom, `test/a11y-pages.test.tsx`): points 1–8 on every page listed above. Each check was also broken on purpose once (a positive tabindex, a missing `lang`, no title focus, no `focusableWhenDisabled`), and the test caught each one. Not verifiable in jsdom: contrast, the drawn focus ring, and how real screen readers announce the pages.

### 30. Interface text inside video pages: a lean catalogue for content scripts, reasons in the learner's language, the end card

- **Problem** (UX-01): the overlay, the word popup and the page lookup run in content scripts, which WXT builds as single IIFE files (section 26, **Documented**), so whatever they import ships inside every page with a video, and a dynamic `import()` of a language is bundled in rather than fetched. Importing `lib/i18n/index.ts` there would add every page's English and every language (the catalogue files are about 73 kB of English and 77 kB of German source).
- **Decision**: the engine moved to `lib/i18n/core.ts` (state, `t()`, plurals, `ensureI18n`), whose English is only the areas content scripts show (`en/content.ts`: common, overlay, word, dictionary, ai, capture, errors); `index.ts` is `core.ts` plus every English area and the bundled loaders, for pages and the background, so both modules share one state. A content script sets a loader that asks the background (`overlay:texts` in `lib/overlay/handler.ts`), which answers with the chosen language's keys for those areas only (`contentTexts`). **Tested** by bundling the three content scripts with `bun build --minify` as a stand-in for the WXT build: +26 kB minified (+7.5 kB gzip) each, no German string inside; and `test/content-i18n-graph.test.ts` walks the static imports from each `*.content.ts` and fails if one reaches `index.ts`. Also **Tested** in a WXT build that already contained this change: `generic.js` 181 kB (58 kB gzip), `youtube.js` 177 kB, `lookup.js` 73 kB, each holding the English content areas and no German text or page keys.
- **Redrawing**: the overlay listens to `onLocaleChange` and redraws its open panels, the word popup and the grip's tooltip; panels keep what they show (or a function giving a message) so a change applies at once. Messages already on the line and toasts stay until replaced. The session waits for the language before its first message ("loading subtitles…"). Content scripts never call `bindDocumentLanguage`: the page's `lang` belongs to the page.
- **Getter objects**: the modules' text objects (`POPUP_TEXT`, `PANEL_TEXT`, `AUDIO_TEXT`, `AI_TEXT`, `CAPTURE_TEXT`, `PACK_TEXT`, `IMPORT_ERRORS`, `STATE_LABEL`, `BAND_LABELS`, `PROVIDER_NAMES`, `ShortcutInfo.label`) keep their shape with getters that call `t()`, so callers and tests did not change and each read gives the current language. `AI_TRANSLATION_LABEL` stays English: it is stored as a tag on meanings AI translated (data); the label shown is `ai.translationLabel`.
- **Why a word is in its state** (KNOW-14): the engine writes the reason in English (`explain.rs`). `lib/overlay/explain-text.ts` rebuilds it from `Explanation.cause` and the record's counts (`overlay:record`) sentence for sentence. It uses the translation only when the same rebuild in English equals the engine's text word for word, and otherwise shows the engine's text as it came: a reworded engine, or the vocabulary check's own reason. **Tested** against the engine's own test sentences.
- **Ordinals and counts**: "the 412th most frequent word" uses an `{ordinal}` placeholder that each language writes its own way (`localOrdinal`: "412th", "412."); "twice" is a key of its own because English plural rules have no category for two.
- **The end card** (DISC-01): shown when the video ends, or when the learner pauses after the last line with under three minutes left (the sweep's rule), and only once at least 60% of the lines were on screen while playing. The 60% is **Assumed**: it is meant to tell watching apart from skipping to the end. The figures come from the toolbar popup's background count (`onboarding:videoComprehension`, since `VideoSession.startedAt`). They use the same rounding as `percentOf`, kept locally because `lib/onboarding/strings.ts` imports the full catalogue; a test keeps the two equal. The card sits in a corner beside the sweep and never pauses or stops anything.

### 31. Checking in real browsers: your data, dictionaries, card sound and the overlay's edge cases

Wave 3 added two end-to-end scripts (`packages/e2e/data.mjs`, `media.mjs`, about a minute per browser each) and a card-sound check to `run.mjs`; all run in Chromium 159 and Firefox 162 on Linux (**Tested**). How they reach what a learner does: files are put on the settings page's inputs through a `DataTransfer`; downloads are caught in the page and opened with `unzip` and SQLite; an engine crash is asked for with `e2e:crashEngine`, which only the test build answers (`lib/e2e/handler.ts`, gated on `WXT_E2E_HOSTS`); the toolbar popup is opened as `popup.html` in a background tab of the video's window, since it reads the active tab of its own window; storage and the database are read from a helper extension page in a background tab.

Card sound is checked against ground truth: the test video's picture tells its own time (brightness) and its sound is each line spoken by espeak-ng from the line's start. That found the one capture bug of this wave. **Tested**: Chromium copies the element's sound into `captureStream()` as its output device takes it, while `currentTime` follows what is heard one output latency later, so recordings were 245–265 ms early (with and without `--mute-audio`; the AudioContext reported 184–240 ms output latency plus 11 ms base latency) and a clip took in the start of the next line. Firefox's captured sound matches its clock (10 ms off, though it also reports 250 ms output latency). `soundLead` in `lib/capture/audio-tap.ts` now stamps Chromium's samples later by the tap context's `outputLatency + baseLatency`; the residual is 25–40 ms, and `media.mjs` fails above 150 ms. The estimate uses our own context's latency, not the element's (which no API reports), so on other devices the residual may differ.

### 32. Publishing language packs: a fixed index release, gzip, one command

Supersedes "the latest GitHub release" in section 22. **Index location:** each publish makes a dated release, `packs-<date>`, with the files, and replaces `packs.json` in one fixed release, `packs-index`; the extension reads `https://github.com/<repo>/releases/download/packs-index/packs.json` and the index's `base` names the dated release. A fixed tag rather than `releases/latest`, because "latest" is one per repository: the packs could not share a repository with the app's releases, and a pack release marked latest would hide an app release (and the other way round). Neither pack release is marked latest. The repository is a build setting, `WXT_PACK_REPO=<owner>/<name>` (environment or `packages/extension/.env`; read through `import.meta.env`, which Vite fills from `WXT_`-prefixed variables in the environment or `.env` files, **Documented**: WXT and Vite environment-variable docs), validated as `owner/name`, with a placeholder otherwise (`lib/packs/config.ts`).

**Compression:** pack files are published gzip-compressed (`-9`, no time in the header, so a build is reproducible) when that saves at least 5%, which is every real file: 201 MB of packs become 67.7 MB of downloads (German 10.4 → 5.1 MB, Japanese 73.5 → 23.6 MB, Chinese 63.5 → 21.5 MB; gloss files about a third). Gzip because `DecompressionStream` reads it in Chromium 80+ and Firefox 113+, in windows and workers alike; Brotli is in Firefox 147+ but not Chromium, zstd in neither without a flag (**Documented**: MDN browser compatibility data, December 2026). The extension pipes the response through `DecompressionStream('gzip')` into a buffer of the file's final size, so memory holds one file, not the file plus its compressed copy; progress counts downloaded (compressed) bytes; the SHA-256 and size checked are those of the decompressed file, as the pack holds it, so the stored bytes are verified, not the transport. A broken or cut-off gzip stream is reported as a damaged file, a dropped connection as offline, and a resumed download refetches only the files not yet stored. GitHub serves release files as uploaded, `application/octet-stream` with no `Content-Encoding` (**Tested** with curl), so the browser does not decompress them itself; a mirror that does send `Content-Encoding: gzip` gets the bytes decompressed by the browser first, so a compressed file that does not start with the gzip magic bytes is taken as it is and its checksum decides. **Index format 2** adds `encoding`, `downloadSize` and `downloadSha256` per file and `unpackedSize` per pack; a pack's `size` stays "bytes to download", so pages show the download size unchanged. Format 1 indexes (uncompressed) still install; an extension that reads only format 1 says "needs a newer version" rather than fetching files it cannot unpack, and so does this one for an unknown `encoding`.

**Publishing:** `bun run packs:publish -- --repo <owner/name>` (`scripts/publish-packs.ts`, Bun, no dependencies, the `gh` CLI) builds the packs, runs `mitaii-pack release` (compressed files, `packs.json`, `LICENSES.md`, `RELEASE_NOTES.md`), checks every file as the extension will (decompress, size, SHA-256), uploads the dated release as a draft, checks every upload's size, publishes it, and only then replaces the index, so a run that fails part-way leaves learners on the previous packs; `--dry-run` does all but the `gh` calls (**Tested** locally against the real packs: 52 files, 67.7 MB, all matching). `.github/workflows/packs.yml` runs the same command on the 2nd of each month and on demand, from the code repository (the builder and script live there and change together; the code repository may stay private while the packs repository must be public), with a fine-grained token for the packs repository (`PACKS_TOKEN`) and the repository named in the variable `PACKS_REPO`; it skips itself until that is set. Validated with actionlint 1.7.12 (without shellcheck). Licences: section "In published releases" of `docs/data-licences.md`.

### 33. Word recordings: names in the packs, one exact search, sources in the learner's order

Details and every source's terms: `docs/pronunciation-sources.md`. **Names in the packs:** the pack builder keeps the Wikimedia Commons file names Wiktionary uses for an entry (wiktextract's `sounds[].audio`) in the entry fact `audio`, up to four, the headword written `~` (`De-~2.ogg`), so no pack format change was needed and older readers ignore it (`crates/mitaii-pack/src/audio.rs`). German from the English Wiktionary extract (68,708 of 89,220 entries, `dictionary.pack` +1.0 MB to 11.4 MB, **Tested**: built and read back through the engine), Chinese from the kaikki.org Chinese extract, Mandarin only, matched to CC-CEDICT by the pinyin in the file name or the word's standard reading (3,486 entries, +67 KB). Japanese Wiktionary recordings are too few (135 words, named in romaji) to bundle. The extension turns a name into its `upload.wikimedia.org` address itself (MD5 of the name, `audio-commons.ts`, **Tested** against the API for four files), so a bundled recording plays with no API request; its credit (author, licence) is read with one API request when shown and remembered.

**Search:** for the rest, one Commons search with a regular expression over file titles that matches only files of exactly the word, Wiktionary's (`De-Hund.ogg`, `De-at-Hund.ogg`, `Zh nǐ hǎo.ogg`) and Lingua Libre's (with or without the German article, Japanese in kanji or kana) together, checked again in JavaScript (`audio.ts`; **Tested** live for *Stiefel*, *der*, *Hund*, 猫, 先生, 你好 in 0.3–1.6 s; a slow query can take 8–18 s, so there is an 8 s limit and a plain title search as fallback). Answers, also "nothing found", are remembered in IndexedDB (`mitaii-audio`, 30 days and 3 days). The API answers any origin (`origin=*`, **Tested** with curl), so the background needs no host permission; the learner's "Recordings of native speakers" switch (`storage.local.wordAudio.online`, default off, taken from the old `dictionaries.recordings`) is the consent, since the word is sent. The panel offers to turn it on with one click (`audio:enable`), instead of saying no recording exists.

**Sources and order** (`audio-sources.ts`, `audio-handler.ts`, message `audio:find`): Wiktionary, Lingua Libre, the learner's own URL sources (Yomitan's template and JSON list format), Tatoeba (example-sentence recordings with a licence, menu only) and the computer voice (`speak.ts`, W17), in an order the learner sets in Settings → Dictionaries. The play button plays the first that has the word; when Wiktionary comes first and the pack names a file, that plays at once while the search runs. A recording the page refuses (a site's `media-src` policy) is skipped for the next. What plays is always credited (speaker, licence, source, link to the file page); a menu lists the rest. Forvo is not offered: its API terms forbid having each end user bring their own key and forbid caching (**Documented**).

### 34. Built-in computer voices: neural speech in the extension, downloaded on demand

When a word has no recording and the device has no voice for its language (common on Linux, and on the test machines), the panel and the beginner primer use a voice built into mitaii (DICT-09, ONB-03).

**Voices.**
- German: Piper `thorsten-medium`.
- Chinese: Piper `chaowen-medium`.
- Japanese: Kokoro-82M `jf_alpha`.

Each runs through onnxruntime-web (wasm, one thread). The research, licences, sizes and timings are in `docs/offline-speech.md`.

**Downloads** (`lib/tts/catalog.ts`, `download.ts`, `store.ts`):
- Files are pinned by Hugging Face commit, size and sha256.
- A voice is fetched only when the learner clicks Download in Settings → Dictionaries → Computer voices. The size and licence are shown first, and the click asks for the `huggingface.co` / `*.hf.co` host permission.
- Files are streamed with progress and checked against their sha256. They are kept in IndexedDB (`mitaii-voices`) and only then committed as installed.
- A download that was cut off resumes from the files already stored. A second request for the same language joins the one already running.

**Text to sounds** (`lib/tts/phonemes.ts`):
- German goes through espeak-ng, bundled as a German-only subset of the GPL-3.0 emscripten build (`lib/tts/vendor/`, 1.5 MB, regenerated by `make-espeak.mjs`).
- Chinese and Japanese take their readings from the language pack: `analyzeLines` gives pinyin and kana. Those readings are turned into Piper pinyin ids or misaki phonemes by rules ported from Apache-2.0 code.
- A single word can come with the reading the panel already shows, so it needs no analysis.

**Where the model runs** (`lib/tts/host.ts`, `bridge.ts`): wherever there is a document that can run wasm.
- In Chromium that is the offscreen document. It already exists for tab sound, so it is created with both reasons (`WORKERS`, `USER_MEDIA`), and neither use closes it.
- In Firefox it is a hidden iframe of the same page inside the background page, called directly.

**Requests** (`lib/tts/handler.ts`): the background's `tts` module handles `tts:status`, `tts:install`, `tts:remove`, `tts:speak` and `tts:warm`.
- It returns 16-bit PCM as base64, because Chromium's messages are JSON. The requesting page plays it with Web Audio (`lib/tts/play.ts`); a page's `media-src` policy cannot block this.
- The model stays loaded for ten minutes after its last use. `warmVoice(lang)` loads it ahead of time.
- The last 40 results are cached.

**Order** (`lib/dictionaries/speak.ts`):
1. The device's voice, when one exists.
2. Otherwise the built-in voice.

"Prefer the built-in voice" (`storage.local.tts.preferBuiltIn`) swaps the two. The label always says which voice spoke: "Computer voice (built-in, Thorsten), not a recording", against "Computer voice (<system name>), not a recording".

### 35. Copy-protected video: Widevine in the test browsers, a DRM spy, a test stream

Copy-protected (DRM) video is checked end to end on a free test stream rather than on a commercial
site, so the check runs unattended in both browsers (MINE-06, SUB-61, ENG-04; sites tried and which
to test by hand: `docs/drm-sites.md`).

- **Widevine in throwaway profiles** (`packages/e2e/lib/widevine.mjs`): neither a fresh Chromium nor
  a fresh Firefox profile has the module. The launchers' `drm` option copies the one already on the
  machine (from the learner's Chromium or Firefox profile, or `WIDEVINE_DIR`) into the profile: for
  Chromium as a component-updated CDM with its `latest-component-updated-widevine-cdm` hint, for
  Firefox as `gmp-widevinecdm/<version>` plus its prefs and DRM turned on. **Tested**: both play
  Widevine at software level (`SW_SECURE_CRYPTO`/`SW_SECURE_DECODE`); hardware levels and PlayReady
  are refused on Linux.
- **The DRM spy** (`packages/e2e/drm-spy/`): a second unpacked extension, page world, every frame,
  before the page's scripts. It wraps `requestMediaKeySystemAccess`, `setMediaKeys` and the licence
  session, lists videos, text tracks and subtitle-like requests, and draws each video into a canvas.
  Frames report to the top frame, so Firefox (driven over its debugging port, top frame only) sees
  cross-origin frames too. `probe.mjs` prints its report for any site.
- **The test stream** (`packages/e2e/drm.mjs`, `lib/drm-site.mjs`): Google's public Widevine stream
  of *Sintel* (the Shaka demo's) with its free test licence server, played by a ~60-line DASH player
  on a local page that fetches and draws German WebVTT itself; the subtitles come from the other local
  host with `Access-Control-Allow-Origin: *`, as from a CDN.
- **Tested**: a canvas copy of protected video is pure black in both browsers, in the page and in an
  extension's world, with hardware acceleration on and off. Cards from protected video therefore
  always take the poster (`poster`, else `og:image`). Listed subtitle files are fetched from the page
  without cookies first (`fetchTrackText`), since CDNs' `*` answers refuse requests with cookies.

### 36. Local video files: a player page with the sites' overlay

A video file on the learner's computer plays in the extension's own page, `player.html` (`entrypoints/player/`, code in `lib/local-video/`), opened from the toolbar popup ("Open a video file"), the settings page's header, or a card's "Replay the moment".

- **An extension page, not a content script.** Content scripts do not run in extension pages, so the page starts the same `VideoSession` and `SubtitleOverlay` the site adapters use, directly (`LocalPlayer`). Two seams were added to `SessionOptions`, both optional: `onOpenManager` (the manager key focuses the page's own track panel instead of opening the manager window for a tab) and `onState` (the page draws its track lists from the session's state, as the manager does from `storage.session`). Nothing else in the overlay or session needed to change: `location.hostname` is the extension's id, so where the line was dragged is remembered for the player as for one more site. **Tested** in unit tests only.
- **Nothing is uploaded or copied.** The file plays from `URL.createObjectURL` and the object URL is revoked when another file replaces it. Frames and sound for cards come from the `<video>` element exactly as on sites (section 19); a `blob:` URL from the page's own origin is same-origin media, so the canvas is not tainted and `captureStream`/`mozCaptureStream` apply. **Assumed** until `packages/e2e/local-video.mjs` runs.
- **Subtitles by name.** Several files may be dropped or picked at once (`lib/local-video/names.ts`): videos play in name order; a subtitle file belongs to the video with the same name (`Show.S01E02.mkv` ↔ `Show.S01E02.de.srt`), else to the one with the same show and episode; a file that fits no video, or two equally, is offered by hand. The language comes from what follows the video's name (`.de`, `.ger`, `.German`, `.pt-BR`, `.zh-Hans`, release tags such as `forced`/`sdh` skipped), or, without that, only from the last two parts of the name, so title words are not read as languages; a name with no language is read for one. Files are read at once and offered best first (the same name, then plain before SDH before signs-only), the session picks by language as on sites, and once every file is read a role still empty is filled: a file in an unknown or third language rather than no subtitles, never the learner's own language as the subtitles. With no files, the session's online search runs with a title guessed from the file name (the part before the episode, year or first release tag).
- **Drops.** The page listens for drops on the window in the capture phase, registered before any session exists, so the session's own drop handler (which reads a dropped file as subtitles) never sees a video. Subtitle files dropped while a video plays go to it.
- **Embedded subtitle tracks** the browser exposes for the file (`video.textTracks`) are offered as tracks timed to the video. **Assumed**: neither Chromium nor Firefox exposes subtitle streams inside MP4 or MKV files as text tracks when playing a file from `src`; `local-video.mjs` prints what each browser lists. Reading them ourselves (Matroska/MP4 demuxing in the engine) is not built.
- **Formats.** The page plays whatever the browser plays and says so plainly when it cannot: `MediaError` 4 is "can't play this kind of file", 3 "damaged or unusual codec", 1/2 "could not be read"; after 1.5 s of playing, no picture (`videoWidth` 0, often HEVC) or no sound (Firefox `mozHasAudio` false, Chromium `webkitAudioDecodedByteCount` 0, often AC-3/E-AC-3/DTS) is said too, since cards from it lack that part. MP4 (H.264/AAC) and WebM play in both: **Documented** (MDN media formats). MKV: **Documented** for Firefox from 145 (H.264/HEVC/VP8/VP9/AV1 with AAC/Opus/Vorbis; FLAC, MP3 and PCM sound from 160) per Mozilla's release notes ([bug 1991752](https://bugzilla.mozilla.org/show_bug.cgi?id=1991752)); **Assumed** for Chromium, which demuxes Matroska through FFmpeg although `canPlayType('video/x-matroska')` answers no; `local-video.mjs` prints the result in both.
- **Full screen** holds the box with the video and the overlay (button or F), never the bare video, over which nothing can be drawn (section 12). Chromium's own full-screen button is hidden (`controlsList="nofullscreen"`); Firefox has no such switch, so a full screen of the bare video is turned into one of the box.
- **Cards from a file** have `source.site: 'local'`, the file's name as title and id (`local:<name>`), and no URL: nothing that could locate the file on disk is stored. "Replay the moment" cannot open a file by itself, so it opens `player.html?moment=<name>&t=<seconds>`; the page names the file, asks for it again, and jumps to the moment when that file is chosen (another file gets "Jump anyway"). Exports keep an empty address. Timing and the chosen tracks are remembered per file name (`local:<name>`).

### 37. Language data in the line and the packs: noun gender, KANJIDIC2, overlapping speakers

Wave 5 (W25): LANG-23, DICT-04 and MINE-10.

- **Noun gender comes with the token.** The engine sets `Token.gender` ("m", "f", "n") in `apply_entries` from the best entry's `gender` fact when that entry is a noun (`noun_gender`, `crates/mitaii-core/src/lang/mod.rs`), so every language whose pack carries gender facts gets it, not only German; a German compound the engine splits takes its last part's gender (die Haus|tür). Nothing extra is looked up while watching. **Tested** (Rust unit test; the real German pack in `test/dictionaries/kanjidic.test.ts`: *Hund* m, *Katzen* f, *Haus* n).
- **Plurals keep their noun's gender.** "die Katzen" is coloured feminine, "die Hunde" masculine: the colour teaches the noun's gender, which is what has to be memorised; the plural article is always *die* and needs no colour. The settings text says so.
- **Gender is text colour, state is the underline.** With "Colour nouns by gender" on (Settings → Watching, `WatchSettings.colours.gender`, off by default) a noun's text takes its gender's colour, while its state keeps the underline it always had, so plain text with no underline still means "known" (principle 5) and the two never share a channel. Every noun carries its class (`g-m`, `g-f`, `g-n`); the host's `data-gender` turns the colours on, so the setting applies live without redrawing the line. Under the pointer or the word cursor the word turns back to white, since the hover background would cost the colour its contrast; the popup then shows the article in colour.
- **Colours.** Sky blue `#7accff` (der), coral `#ffada4` (die), lime `#dbf364` (das) (`LINE_GENDER_COLOURS`). The line has its own dark box in both panel themes, so one set serves both. Each reaches WCAG AA (≥ 4.5) on that box at its default opacity over a white and a black picture, and the three stay at least ΔE 40 apart (CIE Lab) for normal vision and for simulated protanopia, deuteranopia and tritanopia (Machado et al. 2009, severity 1): picked by search instead of the usual blue/red/green, whose red and green many colour-blind viewers cannot tell apart. No second cue (shape or letter) was added: the colours were chosen to survive the common types instead, and the popup names the article. **Tested** (`test/word-popup-theme.test.ts`), not yet looked at on real video.
- **KANJIDIC2 lives in the Japanese pack**, one entry per kanji (12,633), after the words so the gloss files stay lined up with them (`crates/mitaii-pack/src/kanjidic.rs`). An entry is stored under the key `"\u0001kanji:" + character`, which no text contains, so analysis and cursor lookups never meet it (**Tested** on the real pack, `crates/mitaii-pack/tests/kanjidic_pack.rs`); `pos` is `["kanji"]`, the senses hold the English meanings, and `info` the on and kun readings, stroke count, school grade, the old (pre-2010, 1–4) JLPT level, the newspaper frequency rank and the French, Spanish and Portuguese meanings. SKIP codes are not used (their owner licenses them non-commercially). The source is the jmdict-simplified JSON edition, pinned to release `3.6.2+20261208010459` with its SHA-256; the build prints a note when a newer release is out, since the EDRDG licence asks for regular updates. Size: the ja `dictionary.pack` grows from 26.00 MB to 27.31 MB (+1.30 MB), gzip -9 from 13.17 MB to 13.71 MB (+0.54 MB).
- **The kanji breakdown prefers KANJIDIC.** `dict:chars` puts a character's KANJIDIC entry first (`lib/dictionaries/kanjidic.ts`, read with `entriesByKey` in `lib/languages.ts`), with its meanings in the learner's language where KANJIDIC has them (fr, es, pt; else English). The panel (`charactersBody`) shows on and kun readings (kun as かた-る), meanings and a line such as "14 strokes · school year 2 · old JLPT level 4 · no. 301 in newspapers"; without a KANJIDIC entry it falls back to an imported kanji dictionary, then to the pack's word entry for the character, as before. **Tested** (jsdom render test, real pack lookup).
- **Overlapping speakers are found where the subtitles show them** (`lib/review/flags.ts`, flag `speakers`, inbox text "Two people talking"): another spoken line overlapping the mined one by at least 200 ms, or in ASS/SSA a line given to another speaker (the `Name` field, now `Cue.speaker`) at the same time; and a line with two dialogue dashes ("- Hi. - Hello.", hyphen, en or em dash, full-width hyphen-minus) or a dash after a sentence end ("Kommst du?\n- Ja."). Signs, songs and notes (by ASS style name), sounds in brackets, ♪ lines, lines by the same named speaker and roll-up captions (a line repeated in the next cue) do not count; a single dash opening a line, or a dash inside a sentence, is punctuation. The overlay marks the mined scene `overlapping: true` from the cues around it; dashes are read from the saved sentence, so they also work for cards edited later. YouTube's own captions are clamped to never overlap by the parser, so there only the dashes count. **Tested** (unit tests and the overlay in jsdom).

### 38. Burned-in subtitles: Bilibili's own tracks first, then PaddleOCR on the picture

Wave 5 (W27): research and a prototype for SUB-43 and SUB-44, not wired into the overlay yet. Full write-up, measurements and the wiring list: `docs/burned-in-subtitles.md`.

- **Bilibili tracks before OCR.** Logged out, `/x/v2/dm/view?type=1&oid=<cid>&pid=<aid>` lists a video's subtitle tracks (`ai-zh` speech recognition, uploader tracks, machine translations), and their JSON (BCC: `body[{from, to, content}]`, seconds) is served with `Access-Control-Allow-Origin: *`. 35 of 50 popular videos had one; the three Chinese bangumi episodes checked had none (burned in) (**Tested**). The player's own `/x/player/wbi/v2` lists tracks only when logged in (**Tested** logged out).
- **Frames.** Normal videos and free episodes are DASH through Media Source with `is_drm: false` (**Tested**), so canvas reads should work as on YouTube (**Assumed**, to be checked in a browser). The player can also use Widevine (black frames, section 35) and ClearKey ("BiliSelf") (**Tested** in `core.*.js`). Logged out, only 360p/480p is served.
- **Engine: PaddleOCR PP-OCRv6, tiny detector + small recogniser** (1.8 + 21.2 MB, Apache-2.0, official ONNX exports on Hugging Face, pinned in `lib/ocr/catalog.ts`), on the ONNX Runtime Web the voices already use. One model pair reads simplified and traditional Chinese, Japanese and Latin-script languages. Measured on 74 burned-in lines in six styles: 0–0.6% character errors at 720p, ≤2.3% at 360p, about 200–300 ms per band on one thread; Tesseract.js: 51–98% errors on Chinese (**Tested**).
- **Pipeline** (`lib/ocr/`): band (bottom third, narrowed from what the recogniser reads in a dozen early frames: `band.ts`), a text mask of bright pixels next to much darker ones, compared with one-pixel tolerance around the last line read (`change.ts`), the recogniser only when the mask changed (`paddle.ts`), readings merged into cues with flicker dropped and short misreads bridged (`cues.ts`), all behind `BurnedInReader` (`reader.ts`): frames in, cues out. At 2 frames a second it found all 74 test cues, edges within about 0.2 s, at about 10 CPU-seconds per minute of video (**Tested**, Node).
- **Placement for the next wave** (**Assumed**): change detection in the content script, the recogniser in the offscreen document / Firefox background frame next to the voices, so only changed bands (about one a second) cross the messaging.
- **Wired in (wave 6, W31; details and numbers in `docs/burned-in-subtitles.md`, section 8).**
  - **Where it runs.** The content script (or player page) samples the subtitle part of the picture every 0.5 s of playback and runs the text mask there. Only changed bands go, as JPEG, through `ocr:read` to `lib/ocr/host.ts`, which runs in the voices' page (Chromium offscreen document, Firefox hidden background frame) with the voices' ONNX Runtime loader. That page is shared through `lib/tts/bridge.ts` (`callPageHost`, `addPageUser`), and neither the voices nor the reader close it while the other has something loaded. The models unload after 90 s idle, and the page then closes (**Tested** in both browsers).
  - **In the session.** "Read from the picture" is a live track (`VideoSession.addLiveSource`, origin `picture`). Its cues grow as lines are read; the line on screen shows at once and is held until a later sample closes it. It is never auto-picked over a real track. It starts in three ways: by itself through the session's "no subtitles" path when the learner allows it, from a site adapter through `offerPictureReading('no-track')` (W30, Bilibili), or by choice in the subtitle list. Cues, stretches read and the band found are kept per video in `mitaii-ocr`, so going back reads nothing again (**Tested**).
  - **Download.** It reuses the voices' checked download (`fetchChecked`) and the Hugging Face permission. Settings → Reading from the picture holds the switch, Remove, "start by itself", the top/bottom band choice and "forget what was read".
  - **Measured** in Chromium 159 on generated German and Chinese hard subs: 6/6 lines exact each, shown about 0.6 s after they appear, the browser at 53 % of one core while reading against 14 % without, no dropped frames. Firefox 162: 6/6 each, shown 0.25–1.03 s after they appear, 52 % against 32 % without, no dropped frames (**Tested**, `packages/e2e/ocr.mjs`). In Firefox the content script's canvas belongs to the page, and `putImageData` refuses the content script's own pixels, so `sampler.ts` copies them into the page with `cloneInto` first.

### 39. Checking wave 5 in real browsers: Undo, tiers, German, clips, AI stand-ins, the keyboard

Wave 5 (W26): KNOW-14, LANG-02, ONB-01, UX-01, MINE-04, SUB-40, AI-05 and UX-03, each run in Chromium 159 and Firefox 162 (`packages/e2e/p1.mjs`, `packs.mjs`, `run.mjs --auto`; how to run them in `packages/e2e/README.md`).

- **Real keys in Firefox.** Firefox's debugging port has no key input for pages, so `lib/keys.mjs` types in Firefox's parent process with `nsITextInputProcessor`, as Firefox's own browser tests do: the events are trusted, Tab moves the focus, and Enter on a focused button counts as the learner's input (a permission request accepts it). Chromium uses the DevTools protocol's key events. Just after the test selects another tab, Firefox delivers the key to the focused button but does not activate it; `press` waits 500 ms after a tab switch.
- **Undo over a video** (KNOW-14). The pinned panel over the local video page gives the reason (“Looked up 4 times.”), and both the Undo button and Z take one look back (“Looked up 3 times.”). Opening a word to undo is itself a look: hovering long enough to glance and then pinning recorded a glance and a lookup, so a visit added two looks while one Undo took one back. Fixed in the engine (W32, section 17: one look per visit); `p1.mjs` `undo` now expects two visits to read “Looked up twice.”
- **Tier sentences** (LANG-02, ONB-01). In the test build (packs bundled) the welcome page, the toolbar popup and Settings → About say Full for German, Japanese and Chinese. In the store build (`MITAII_STORE_BUILD=1`, no packs bundled) the welcome page says Basic with “Full support once its dictionary is downloaded”; the check asks for the dictionary, a real Enter on “Download the dictionary” downloads the published pack from the packs repository (5.2 MB for German, 5–10 s), the check starts by itself, and the page then says Full.
- **German everywhere** (UX-01). With the interface language set to German in Settings, the quick popup, the pinned panel, the cheat sheet, the transcript, the AI explanation panel, the toasts, the end card and the sweep on the local video page draw in German, and none of their visible text matches an English catalogue text that differs from the German one.
- **Adjusting a card's clip** (MINE-04). The review page's answer side has a group “Adjust the sound” (`entrypoints/review/ClipAdjust.tsx`): Start earlier, Start later, End earlier, End later, 200 ms per press within the extra second kept on both sides (`adjustRange`), saved with `adjustSceneAudio` and played again at once; a status line says the range (“Plays 0.2 s to 4.7 s of the 4.9 s recorded.”). In both browsers a clip moved from 550–4450 ms to 150–4650 ms is saved, plays from 0.15 s, and is still so after a reload.
- **Automatic YouTube captions** (SUB-40). `run.mjs --auto` uses a video whose German captions are only YouTube's automatic ones (the player lists `asr` only): the line, its automatic translation, a lookup, a card with its sound and the review all work. Automatic lines are short chunks without capitals or punctuation, so sentence-level features (the line explanation, a card's sentence) get fragments.
- **OpenAI-compatible services and Ollama against a stand-in** (AI-05). `lib/ai-stub.mjs` answers in the documented shapes (OpenAI's `/v1/models` and `/v1/chat/completions` with a bearer key; Ollama's `/api/tags`, `/api/show` and `/api/chat`) and records every request. In both browsers: a wrong key is reported, Test connection lists the models, the line's meaning comes from the configured word model with a JSON-schema answer (`response_format` strict for OpenAI, `format` for Ollama, no key sent to Ollama), and Explain this line uses the explanation model. Found and fixed: Chromium sends no `Origin` on the extension's GET, so a real Ollama that refuses extension origins passed Test connection and then refused every request; Test connection now also asks `POST /api/show` for the word model (no model is loaded) and a 403 there gives the OLLAMA_ORIGINS advice (`lib/ai/providers.ts`).
- **A real Tab-through** (UX-03). Tab is pressed through the toolbar popup, all six settings sections and the review page until the focus leaves the page: every control the page offers is reached once, in order, with a drawn ring (ui-sdk's outline, 3.3 px in Chromium and 4 px in Firefox; the password field draws it on its box through `:has(:focus-visible)`), and no control traps the focus. Removing a dictionary moves the focus to the next row's first control (else the one before, else the status line) and says “… was removed.”; removing a language pack in About moves it to the row's Download button and says so (“The German language pack was removed.”, or that the built-in one is used again).
- **Voices** (lib/tts). A failed download's error is forgotten once that voice installs or is removed, so Settings no longer shows the old failure next to a working voice; the Japanese accent list is neither fetched nor wired when non-commercial voices are not offered.

### 40. Computer voices kept side by side, and their settings as one list per language

Wave 5 (W28), after the owner's hand test (2026-12-15).

- **Every downloaded voice is kept** until the learner removes it. The voices database (`lib/tts/store.ts`, `mitaii-voices` version 2) stores each file once by its SHA-256 (`blobs`), one record per downloaded voice (`downloaded`) and the voice each language uses (`voices`). Downloading makes the new voice the language's voice; `tts:use {voiceId}` switches to another downloaded one without the network. Files are shared by content, so Supertonic 3 downloaded for Japanese is at once downloaded for German (its own "I accept" is still asked before Use). Removing one voice (`tts:remove {lang, voiceId}`) deletes only the files no other downloaded voice (nor a running download) uses; the language then falls back to another of its downloaded voices, recommended first. Version 1 databases (one voice per language) are upgraded in place on open, without a download. A voice is recorded only after its last checked file, so an interrupted download never counts, and the next one fetches only the missing files. **Tested** with unit tests (`store.test.ts`, fake IndexedDB); details in `docs/offline-speech.md`, "Storage (W28)".
- **Settings → Computer voices** (`lib/tts/VoicesSettings.tsx`, `VoiceChoice.tsx`, `voices.css`): a heading per language with what the play buttons use, then its voices as one list, the same row for a language with one voice. Each row: name, "Recommended", the state (Not downloaded, Downloading n %, Downloaded, In use: filled, with the row outlined), one line (what it is like, size, licence link), and its actions on the right (Download; Use; Test for the voice in use; Remove). Terms to accept sit under their voice with the restrictions collapsed; the full credit and its links sit under "About this voice" (ui-sdk Collapsible, kept in the page while closed). After Download, Use or Remove the focus goes to the row's first action, and a status line in the row says what happened. The total space the downloaded voices take is shown at the top. Strings: `lib/i18n/{en,locales/de}/voiceRows.ts`.
- **The toolbar popup's footer** used to push Settings out of the popup next to a long dictionary sentence. The popup was rebuilt in wave 12 (section 68); `packages/e2e/ui-shots.mjs` still fails when anything in it is wider than it.

### 41. The overlay on real sites: cross-site and dark frames, TTML by content, notes that add up

Wave 5 (W29). All of this was found by running the overlay end to end on real sites in Chromium 159
and Firefox 162: `packages/e2e/real-site.mjs` (Wikimedia Commons and ARD Mediathek) and `bilibili.mjs`.

- **A video from another site without CORS** (Commons plays from upload.wikimedia.org). Every canvas
  read of it throws, in the page and in the content script, so no frame can be encoded. Before, the
  card silently had no picture. Now `FramePicker` reports `unreadable` when frames could not be
  encoded and none was black, and `LineCapture` uses the poster, as it does for black frames. The
  learner is told once (`explainedCrossSiteFrames`): “This site does not let extensions copy pictures
  from its video…”, ending in either “uses the video’s poster instead” or “has no picture”. The sound
  is refused too. In Chromium `captureStream` throws; in Firefox the recording is silent. Each case
  already had its own note. **Tested**, both browsers.
- **Notes add up.** The sound note came about a second after the picture note and replaced it, so
  the learner never saw why the picture was the poster. When both come within 6 s, the overlay now
  shows them together for 9 s (`lib/overlay.ts`, mine). **Tested** (jsdom and both browsers).
- **Black is not always protection.** A black frame used to mean “the browser hides this protected
  video”, so mitaii took the poster and said the site protects its video. On Bilibili a black frame
  was just a black scene with burned-in text. Now only a video with media keys (`video.mediaKeys`,
  set by Encrypted Media Extensions) counts as protected. A black frame from any other video is kept
  as the card's picture, with no note. **Tested** (unit; both browsers on 罗小黑战记).
- **TTML recognised by its content.** ARD's player fetches EBU-TT-D as `text/xml` from an address
  without a file extension, and the sniffing (`entrypoints/generic-main.content.ts`) used to skip it.
  An XML answer is now inspected too, and taken as subtitles when its root is `tt` (with any prefix)
  in the TTML namespace (`looksLikeXml`, `looksLikeTtml` in `lib/page-tracks.ts`). The engine
  already parsed prefixed EBU-TT-D; a test now holds ARD's shape. **Tested**, both browsers.
- **A real pointer in Firefox for tests.** Firefox 162 removed `windowUtils.sendMouseEvent`. The
  window's `synthesizeMouseEvent`, called from the parent process, gives the page a trusted move and
  a real `:hover` (`packages/e2e/lib/mouse.mjs`).

### 42. Netflix: the manifest and the player, seeking through the player's API

Wave 6 (W33, SUB-41). Research and sources in `docs/drm-sites.md`, "Netflix"; each claim there is
marked **Documented** or **Assumed**. Nothing here has run on real Netflix (no account yet).

- **A site the learner turns on, not an install host.** Turning on netflix.com grants it like any site
  (`lib/sites.ts`); the any-site scripts then run there and hand over in their first lines: the page
  world installs `lib/adapters/netflix-page.ts`, the extension world runs `lib/adapters/netflix.ts`
  through `runAdapter` once the background says the site is on (and stops it when it is turned off).
- **Two sources of tracks.** The page-world half wraps `JSON.parse` to keep every manifest's
  `timedtexttracks` (WebVTT preferred, then IMSC 1.1, DFXP, simple TTML) and, once mitaii is on, wraps
  `JSON.stringify` to ask the manifest for those formats, for hidden languages and for the learner's
  language. It also reads the player's own list and the addresses in its state, so a change on either
  side leaves the other. A track without an address is selected in the player for a moment so it
  fetches one, then the previous track is put back. Tracks missing from the player's list are marked
  "hidden in Netflix's menu"; picture-only tracks are listed with an error, so they are never picked.
  Every wrapper catches its own failures: mitaii must never break Netflix's page. The pure reading
  (`lib/adapters/netflix-data.ts`) is unit-tested with synthetic shapes. If the page was opened before
  the extension world could say mitaii is on, the manifest went out unchanged; when the learner's
  language is then missing, the overlay asks for a reload.
- **Seeking through the site's player** (`lib/site-player.ts`). A site adapter may give `seek` and
  `poster`; `runAdapter` registers them for the video, and the overlay (line keys, replay, loops, slow
  replay, the rewind after a pause) and the line capture (replaying a line to record it) call
  `seekVideo` instead of setting `currentTime`, which on Netflix ends in error M7375. Netflix's `seek`
  sends the time to the page world, which calls the player's `seek(ms)`; a loop asking for the same
  place every frame is sent once until the video reports `seeked` (or 2 s pass). Other sites are
  unchanged: without a registered player `seekVideo` sets `currentTime`.
- **The rest.** The overlay sits in a stage over the video (it follows it into fullscreen), and
  Netflix's `.player-timedtext` is hidden while a track is loaded. Cards carry site `netflix`, the
  title with season and episode from `/metadata` (or the player API), `/watch/<id>` (the review page
  adds `?t=`), and the title's artwork as the picture (`posterUrl` asks the site first). The address
  is watched each second: the next episode starts a new run without a page load.
- **Subtitle parsing for Netflix's files** (engine): ruby readings are dropped (TTML `tts:ruby` text and
  WebVTT `<rt>`/`<rp>`), and TTML lines shown at the same time in different regions are joined.
- **Checked**: unit tests (`test/netflix.test.ts`, `test/site-player.test.ts`, the engine's TTML and
  WebVTT tests); `packages/e2e/netflix-fake.mjs` in the browsers against an imitation of Netflix's
  page and player API (see its results in the e2e README). **Ready, not run**: `packages/e2e/netflix.mjs`
  on the real site with the owner's logged-in profile.

### 43. One look per visit, OpenRouter, contrast and the accessibility tree, protected sound per browser

Wave 6 (W32: KNOW-14, AI-05, UX-03, MINE-06, and the Japanese accent list).

- **One look per visit** (engine, `crates/mitaii-core/src/knowledge.rs`). A glance followed by a
  lookup of the same word within `Rules.visit_ms` (60 s; `visitMs` in `lib/knowledge/rules.ts`), with
  no other look, mark, card or undo of that word between them, counts once, as the lookup: replay drops
  the glance (exposures do not break the visit). Both events stay in the log, so the rule is a reading
  of the log, not a rewrite of it: old logs are read the same way on their next replay, and one Undo
  takes back the visit's one look. A lookup that may absorb a glance needs the history, so
  `eventNeedsHistory(record, event)` (engine, WASM `eventNeedsHistory`) tells `recordEvents` to replay
  instead of stepping; the incremental and replayed records stay equal (Rust and TS tests).
- **OpenRouter** (`lib/ai/providers.ts`, `settings.ts`). A named provider next to Claude, any
  OpenAI-compatible service and Ollama: fixed address `https://openrouter.ai/api/v1`, the attribution
  headers (`HTTP-Referer`, `X-OpenRouter-Title`), Test connection checks the key with `GET /key` and
  reads `/models` (kept an hour) without spending tokens, lists the free models (price "0", those
  supporting `structured_outputs` first) and offers "Use a free model". Requests use a strict JSON
  schema with `provider.require_parameters` where the model lists `structured_outputs`, else
  `json_object`, else the prompt alone; a 400 or a 404 steps down one mode. A 429 is retried once after `Retry-After` (at most 20 s) and then reported
  as the free models' rate limit (20 a minute, 50 a day without credits). Usage records the cost
  OpenRouter reports (`usage.cost`), 0 for free models. `packages/e2e/ai.mjs --provider openrouter`
  reads the key only from the file named by `MITAII_OPENROUTER_KEY_FILE` and masks it in every printed
  line.
  - **Run against the real service (lead, 2026-12-15, Tested).** `ai.mjs --provider openrouter`
    passes in Chromium 159 and Firefox 162 (line meaning, explain, gloss translation, cost 0). What the
    first runs found, and what changed:
    - Single free models are often rate-limited upstream: 4 of 13 answered 429 at the same moment.
      "Use a free model" therefore takes the `openrouter/free` router (also the default), which picks
      a free model that is answering; the single free models are still listed.
    - The router gets the strict schema with `require_parameters` like any model that lists
      `structured_outputs` (it does): with `json_object` alone, 2 of 3 answers came back empty or not
      JSON (one after 142 s); with the schema, 3 of 3 were right.
    - The model list counted as free a music model whose tokens are free but whose requests cost
      $0.08, and a model that only returns tool calls. Free now also needs no price per request or
      image, text as the only output, and `max_tokens` among the parameters.
    - Free models take 5–15 s an answer, longer than a line is shown: the first line of a video gets
      its AI meaning only if it is paused on, while later lines are asked for ahead of time.
- **Contrast and the accessibility tree** (`packages/e2e/a11y.mjs`, axe-core 4.14, MPL-2.0, dev only).
  axe-core is injected through the debugging protocol (the pages' content security policy does not
  apply) into the toolbar popup, every settings section, the review, subtitles, welcome and player
  pages, and the overlay's line, word popup, word panel, cheat sheet and transcript, in light and dark
  (Chromium emulates `prefers-color-scheme`; Firefox runs once per theme with
  `layout.css.prefers-color-scheme.content-override`; the overlay's own panel theme is set too). It
  fails on any WCAG 2.2 A/AA violation and lists contrast axe-core could not decide (text over a
  picture or video). The tree comes from Chromium's `Accessibility.getFullAXTree` and Firefox's
  accessibility actor: controls without a name, headings, landmarks, live regions and the `lang` of
  learned-language text.
  **Tested** in Chromium 159 and Firefox 162, both themes: no contrast failure and no unnamed control.
  Fixed on the way: the word panel's sound menu button (16 px wide) and the voice licence link were
  under the 24 px target size, and the word panel's Undo had an `aria-label` that did not contain its
  visible text (now named by its text, with the longer wording as `title` and the key as
  `aria-keyshortcuts`). Text over the video (the line, popups and panels drawn over a picture) is left
  undecided by axe-core and listed for a look at the screenshots.
- **Copy-protected sound per browser** (`lib/capture/tab-audio.ts`, `line-capture.ts`, `store.ts`).
  A card saved without sound on a protected video keeps the reason (`Scene.audioMissing`:
  `protectedNeedsTab` in Chromium, `protectedFirefox` in Firefox) and gets the inbox's audio flag
  with the one action that helps. The overlay's note says the same. In Chromium recording must start
  from the toolbar button, a context-menu item or a keyboard shortcut (activeTab, **Documented**): a
  click in the page cannot start it. So the first time a protected video plays in a tab, the toolbar
  button shows ♪ with a tooltip, the popup says why and makes "Record this tab’s sound" the solid
  button; while recording the badge is ●. Firefox routes: `tabCapture` is missing (**Tested**,
  bug 1391223), `getDisplayMedia` gives no tab audio (**Documented**), `tabs.captureTab` takes
  pictures only (**Documented**); a recording of the speakers through a loopback device is
  **Assumed** to work but needs the learner to set one up, so it is not offered.
- **Japanese accent list** ships as its own file, `tts/ja-accent.txt` (a WXT module adds it to the
  public files when non-commercial voices are offered), fetched on first use by the background and
  kept; it is no longer inlined into `background.js`.

### 44. Bilibili: the site's own tracks, the overlay inside its player, picture reading as the fallback

SUB-43, W30. Files: `lib/adapters/bilibili.ts` (the site adapter), `bilibili-page.ts` (its page-world
half), `bilibili-bridge.ts` (the messages between them), `bilibili-tracks.ts` (track lists and BCC to
cues), `bilibili-urls.ts` (pages, ids, addresses). Tests: `test/bilibili.test.ts` and
`packages/e2e/bilibili.mjs`.

- **How it starts.** Bilibili is not an install host. Once the learner turns mitaii on for
  bilibili.com, the any-site scripts are registered there (section 22, `lib/sites.ts`). In the top
  frame of `www.bilibili.com` they hand over to the adapter: `generic-main.content.ts` installs the
  page-world half and `generic.content.ts` calls `startBilibili()`, which runs `runAdapter` once
  the background says the site is on. Frames from other hosts and Bilibili's own iframes keep the
  any-site adapter. Pages handled: `/video/BV…|av…`, also under a locale prefix such as `/en/`
  (**Tested**: an English browser is redirected there), `/bangumi/play/ep…|ss…`, `/festival/…`,
  `/list/…` and `/medialist/play/…`. Festival and list pages use the same player but were not opened.
- **What is playing.** Bilibili's player is `window.player`. Its `getManifest()` gives
  `{p, aid, cid, bvid, episodeId, seasonId}`, and this updates when the page moves to another part
  without loading a new page. The `<video>` element stays the same, and `__INITIAL_STATE__` keeps the
  first part's values (**Tested**, Chromium 159). The page-world half reads the manifest every second
  and fires `mitaii:bili:video` when aid, cid or episode change, and the adapter then starts again.
  Titles come from `/x/web-interface/view?aid=` (title and the parts' names) and from
  `/pgc/view/web/season?ep_id=` (the series' title and `show_title`, such as `第1话 喵`). If those
  answers fail, the page title is used with Bilibili's suffixes removed. Cards keep `site: 'bilibili'`,
  an id of `BV…`, `BV…:pN` or `epN`, and the plain address. "Replay the moment" adds `t=` in seconds
  (`?p=2&t=9` opened part 2 at its time, **Tested** in both browsers).
- **Tracks.** Logged out, the player's own `/x/player/wbi/v2` answer lists no tracks
  (`need_login_subtitle: true`). The page-world half therefore asks `/x/v2/dm/view?type=1&oid=<cid>&pid=<aid>`
  with the page's cookies, which lists them without login and without a signature (**Tested**). It
  also keeps the player's own `/x/player/wbi/v2` answers by wrapping `fetch` and `XMLHttpRequest`, so a
  logged-in learner's list (uploader tracks included) is used as the player received it, with nothing
  signed again. The two lists are merged. Nothing about the account is kept. Since wave 5 the player
  also asks `/x/v2/subtitle/web/view`, which answers in protobuf (40 bytes on a video with tracks, 2 on
  one without; **Tested**). It is not used. Track addresses are rewritten from `http://` or `//` to
  `https://`. Files are fetched from the page without cookies (the file server answers
  `Access-Control-Allow-Origin: *`). If a file fails, which can happen once its time-limited
  `auth_key` has run out (**Assumed**), the list is asked for again and the fresh address is tried
  once. BCC (`body: [{from, to, content}]`, seconds) becomes cues in a few lines of code, so the
  engine's parser is not involved.
- **Order and labels.** `ai-*` tracks are machine-made: `ai_type` 0 is speech recognition ("machine-made
  from the speech") and 1 is machine translation. Tracks without the prefix are the uploader's. The
  session picks the first track of the learner's language, so the adapter adds the learner's language
  first, with the uploader before speech recognition before machine translation. Every other track is
  listed too, so the translation line takes the learner's own language when Bilibili has one (often
  `ai-en`). Bilibili's own subtitle layer (`.bpx-player-subtitle-wrap`) is hidden once a track loads.
- **No track in the learner's language** (most bangumi; also videos with only `ai-en`). The adapter
  calls `VideoSession.offerPictureReading('no-track')` (W31, section on picture reading). The adapter
  checks that the method exists, and it resolves true once reading started or its offer was shown.
  Otherwise the adapter says plainly that the video has no subtitle track on Bilibili, that its
  subtitles are probably part of the picture, and that a file can be dropped on the video or searched
  for online with the manager key. **Tested** in both browsers on 灵笼 第一季 `ep277090` (Chromium) and
  新世界加载中 `ep1840773` (Firefox): W31's offer appeared.
- **The overlay in the player.** The overlay goes in a layer of its own inside `.bpx-player-video-area`:
  `position:absolute` with `z-index:80`. That is above the danmaku (`.bpx-player-render-dm-wrap`,
  `z-index:11`), Bilibili's subtitles (16), the top bar (70), the controls (75) and its toasts (76)
  (**Tested**: computed styles). The layer is `pointer-events:none`, and its bottom edge sits at the
  control bar's height, at most a quarter of the player, kept up to date by a `ResizeObserver`. The line
  therefore never sits under the control bar, whether it is showing or not. The video area is inside
  the element Bilibili makes fullscreen (`.bpx-player-container`) and grows with web-fullscreen, so the
  overlay goes along in both modes. In both modes the element at the middle of the line is the overlay,
  and the line ends above the control bar (**Tested**: Chromium with web-fullscreen and fullscreen;
  Firefox with web-fullscreen only; Firefox's fullscreen could not be entered from the test's remote
  protocol, so it is **Assumed** from the same layout).
- **Danmaku.** No mitaii setting hides them. Bilibili's own danmaku switch sits under the player and in
  its fullscreen control bar, and Bilibili remembers it. A second switch in mitaii would only disagree
  with it. Since the line sits above the danmaku layer, danmaku can no longer cover it. They can still
  pass behind the line or cover burned-in subtitles in the picture, which picture reading has to cope
  with (W31).

### 45. Subtitles that just work: choosing, ranking, remembering, cleaning, splitting (W34)

Wave 7 (P2) makes the right subtitles appear without the learner touching anything.

- **Choosing the track (ACQ-13): one tested function.** `lib/sources/track-choice.ts` `chooseTrack` takes
  the session's tracks and a language and returns a track with a reason. The order is the learner's
  choice for this title (always wins), then the language, then the kind: made by people, then closed
  captions (their sound notes go with the cleanup), then translated subtitles (machine translation),
  then speech recognition, and on-screen-text-only tracks last. Ties go to the site's own list over a
  page track over the network, then to the adapter's order. The kind comes from the adapter
  (`SourceInfo.kind`: YouTube `asr`, Netflix `cc`/`forced`, Bilibili speech recognition and machine
  translation, `<track kind="captions">`) or is read from the label in English, German, French, Chinese
  and Japanese. Tracks arrive one by one, so a better track that turns up later replaces an automatic
  pick; a choice by hand or from memory is never replaced. The manager shows the reason under each line
  ("Chosen because it is the best of 3 German tracks: subtitles made by people").
- **Ranking search results (ACQ-20).** `lib/sources/rank.ts` scores each result with its reasons: a
  machine translation (−40), the release group (+30), the kind of release (web, Blu-ray, TV, DVD: ±),
  the cut (extended, director's cut…), the file's length against the video's once it was downloaded for
  a preview, the frame rate, notes for the hard of hearing (−8, they can be hidden anyway), popularity
  (log of downloads, at most +24) and the source used for this title before. OpenSubtitles results now
  carry `fps`, `machine_translated`/`ai_translated` and `from_trusted` (**Documented** in its API
  reference; **Tested** only on recorded shapes). The ranking context travels in `SubtitleQuery.rank`
  and is not sent to the sources; cached searches are ranked again per call.
- **Remembered per title and episode (ACQ-21, SUB-68).** A file or download the learner chooses is kept
  with its lines in the background's own IndexedDB `mitaii-subtitles` (`lib/subtitle-memory/store.ts`;
  at most 300 files, the ones used longest ago go first), under `site|series|season|episode` from the
  page's title guess, or under the page itself for a film. The next visit loads it again by itself, as
  the learner's choice ("Subtitles as last time"), without a download. A downloaded file also records
  its source, language, release name and search for the title. Then the next episode's file is fetched
  in advance (`prefetch.ts`): only from that source, the same language, never a machine translation,
  the same release preferred, and only while the source's daily limit (OpenSubtitles 5, SubDL 50, from
  docs/subtitle-sources.md) leaves two downloads for the learner. mitaii counts its own downloads per
  source and day, and takes OpenSubtitles' own `remaining` when it says. The manager's
  "Remembered for this title" shows the files, the source and what happened to the advance fetch, with
  "Forget this title" and switches for remembering and fetching ahead (`storage.local`
  `subtitleMemory`). "Your data" exports it as `subtitles.json`, without the subtitle text. The
  existing per-title memory (`timing`: offsets, speed, mode, a site track chosen by hand) stays; a
  remembered file replaces a remembered site track for its line. The look can be kept per site
  (`subtitleSiteLook`, "Only on <site>" in the manager); adapters now call `session.applyAppearance`
  so a site's own look survives a change of the look for every site.
- **Cleanup (SUB-72): Rust, and only a view.** `mitaii-core` `subtitles::cleanup` removes notes in
  brackets (`[]`, `()`, `（）`, `［］`, `【】`, `〔〕`, also across lines), speaker names in capitals before a
  colon, and music symbols; a lone dialogue dash goes with the other speaker; cues with nothing spoken
  left are dropped, word times kept for the words that remain. The session keeps the track's own lines
  and shows a cleaned copy (`subs:cleanup`, cached per track and options), so turning an option off
  brings everything back. Defaults: everything off the subtitle line, nothing off the translation line
  (`storage.local` `subtitleCleanup`, switches in the manager). Tracks without a bracket, colon or note
  symbol skip the round trip.
- **Bilingual files (ACQ-29): split by script in Rust.** `subtitles::bilingual::split_bilingual`
  classes each line by script (Han and kana together, Han counted double so "我在NASA工作" is Chinese),
  and calls a file bilingual only when the second script has at least a quarter of the lines and 60% of
  them show together with the first (in the same cue, or a cue at the same time: two ASS styles). The
  parts are listed as "<file> · Chinese part" and "… · English part"; a file shown whole becomes the
  target-language part as the subtitles and the other part as the translation line. Chinese or Japanese
  is told by the share of kana; a Latin part's language is guessed from its text.
- **Copies of one track (SUB-76).** A track is merged with another listed track found by another route
  when their addresses are the same (fragment and cache-busting or signing parameters dropped), or once
  both are loaded, when their lines are the same (same language, count, times and first words: a
  translation sharing the timing is not merged). The better route keeps the entry and says
  "also found as: …"; a copy stands in when its track goes (the player's list replacing text tracks).

Verified: 9 Rust tests (cleanup and bilingual, real-shaped SDH, `ze` and two-style Japanese files), 3
engine tests through WebAssembly, 20 extension unit tests (choice, ranking on recorded OpenSubtitles
and Gestdown shapes, addresses and fingerprints, the store, quotas and the advance fetch), and
`packages/e2e/wave7-subs.mjs` in Chromium 159 and Firefox 162 on the local site with Gestdown live
(**Tested**): of an auto-generated, a closed-caption, a human German and an English track the human
one shows with its reason; closed captions chosen by hand show without "[Musik]" and "MARIA:", and
turning the option off brings the note back; a `<track>` file the page fetches again is one entry; a
Chinese-over-English file is split into Chinese subtitles and an English translation; a look kept for
the site applies and goes; a Gestdown download for "Dark S01E01" is remembered, episode 2's file is
fetched in advance from Gestdown and loads by itself on the episode 2 page, and episode 1 loads its
own file again.

### 46. Knowing words over time: exposure while watching, assumptions, forgetting, the sweep, progress (W35)

- **Rules in Rust, applied on replay.** A word met often without a lookup is taken as known with its
  own cause, `seenOften`. The vocabulary check keeps `assumedKnown`. Both are undoable, and the
  explanation says which one applies. The thresholds are the existing `KnowledgeRules`:
  8 quiet exposures across 3 or more sessions, with sessions 30 minutes apart. They come from the
  feature list and are **Assumed**, not measured. The extension now turns the rule on
  (`lib/knowledge/rules.ts`, `assumeKnown: true`), so `rebuildKnowledge` applies it to old logs too.
  A glance keeps the assumption (the owner's decision); a lookup drops it.
- **Forgetting (KNOW-22)** changes the estimate, never a state or the learner's marks.
  It lives in `knowledge/decay.rs` and is worked out at read time from the record and the current
  time; nothing is stored.
  - The curve is FSRS-4.5's power forgetting curve, `R(t) = (1 + 19/81 · t/S)^-0.5`
    (**Documented**, the FSRS-4.5 formula already used for review planning).
  - The stabilities are **Assumed**: 90 days for a word taken as known, times
    `1 + 0.5·min(sessions, 8)`, and 365 days once confirmed.
  - Only a word taken as known, not confirmed, and with no flashcard can be "fading", when R < 0.85.
    Marks and cards never fade: a card's own FSRS state covers it.
  - A fading word gets a faint dotted underline over the video. Its reason adds "You have not met it
    for about N months, so it may be fading." It is also offered in the sweep.
- **The sweep (KNOW-11)** is `knowledge/sweep.rs`, on the page `entrypoints/progress/`.
  - It lists words seen often (newest first), then fading ones (longest unseen first), 60 at a time
    (**Assumed** size).
  - It is offered weekly from the toolbar popup.
  - K, N and S answer. Each answer is an ordinary event, so it replays like any other: K is a
    `mark known`; N is an `undo` of the change that took the word as known.
- **Exposure while watching (KNOW-09).** `lib/knowledge/exposure.ts` counts a line only if all of
  these hold:
  - the video plays;
  - the tab is visible;
  - the document has focus, or the player is in a frame, whose focus the frame cannot see;
  - the player is on screen;
  - the line is neither masked nor hidden.

  Every word of a watched line is now counted, known ones too, except words the learner ignored.
  The quiet streak and the sessions need that.
- **Watch history (DISC-04, DISC-10).**
  - `lib/knowledge/watch.ts` keeps one summary per video session: time played, new words met,
    words now taken as known, cards saved, and the hard lines (lookups ×2 + replays, top 5).
  - The summary is saved to `storage.local` (`watchHistory`, 300 sessions, plus watched time per
    language and day). That happens every 30 s while it changes, on `pagehide` and when the video ends.
  - The end card lists the session and links to `progress.html#session-<id>`. It is never a modal
    and never pauses.
  - The progress page shows totals, a 12-week chart (words known now, by the week they became known,
    and time watched) and recent sessions.
- **Test-only hooks.** In builds with `WXT_E2E_HOSTS`, `knowledge:testClock` moves the background's
  knowledge clock and `knowledge:testEvents` logs events with past times. `wave7-know.mjs` uses them
  to stand in for days and months; the real code reads the moved clock.

### 47. Language details: verb forms, names and affixes, tones, measure words, tidy meanings (W37)

- **Facts ride in `Entry.info`, so the pack format is unchanged.** German verbs get `present3`,
  `past`, `participle`, `auxiliary` (one or both of haben/sein) and `conjugation`; Chinese nouns get
  `measure` (“本[ben3]”, at most four). Old packs simply lack them and the popup shows nothing new
  (`lib/lang-details/popup.ts`). The facts are listed in `DETAIL_FACTS` so the panel's generic fact
  list leaves them out.
- **A per-line hook after expressions.** `LanguageSupport::finish_line(tokens, found)` runs in
  `Engine::analyze` and `resplit` after `expressions::mark`. Chinese uses it for idiom expressions
  and tones; the other languages keep the empty default.
- **Japanese names (LANG-38).** JMnedict (jmdict-simplified, pinned to the KANJIDIC release) is
  appended to the Japanese pack after the words and KANJIDIC, under keys prefixed `\u{1}name:`
  that a word lookup never forms, so names never crowd out words. Only forms in the wordfreq list
  are kept, people before places, two entries per form: 61,109 names, +1.25 MB gzipped (a cap of
  three gave 72,549 and +1.36 MB). `lang/ja_words.rs` makes a name token from IPADIC's proper nouns,
  from words the dictionary lacks, from 2–4 adjacent name-like pieces whose joined text JMnedict
  knows and JMdict does not, and from a noun before a name suffix. A name token gets pos `name`,
  which the knowledge layer already treats as auto-ignored (plain, not counted, still looked up).
- **Affixes (LANG-43).** IPADIC's suffix nouns and prefixes join the noun next to them
  (`Affix::of`). If the dictionary has the whole word (お茶, 授業中), that entry wins; otherwise the
  token is looked up as its noun and carries the affix as a part with a short meaning. Pronouns and
  tokens that already have parts are left alone.
- **Tones (LANG-53)** live in `lang/tones.rs`. Each all-Han token whose reading has one syllable per
  character joins a phrase (punctuation and unaligned tokens break it). The rules are applied to the
  phrase: 一 (kept in ordinals, numbers and at the end), 不, reduplication (看一看) and third-tone
  sandhi (within a word; across words only after a one-syllable word). A neutral syllable after 一/不
  counts with its character's own tone: the tone most of its most frequent non-neutral entries
  share, leaving out entries that only point elsewhere (个's “used in 自个儿” gě comes first in
  CC-CEDICT; 个 → 4, so 一个 is yí ge). The result is `Token.tones`, plus `Token.spoken` only when something
  changed; `reading` and the entries stay as the dictionary has them. The overlay draws `tn1`–`tn4`
  spans, coloured only while the host has `data-tones='true'`, as gender colours are; hover, the
  linked word and the word cursor hand the colour back to the text colour. The colours
  (`LINE_TONE_COLOURS`) were found by search: AA on the line box over a white picture, and ΔE ≥ 20
  from each other and from white for normal vision, protanopia, deuteranopia and tritanopia. Four
  colours plus white cannot reach the gender colours' ΔE 40.
- **Measure words and chengyu (LANG-56).** `chinese::refine` moves CC-CEDICT “CL:” senses and
  “(CL:…)” tails into `measure`, turns “(idiom)”/“(proverb)” into a part of speech, and sorts
  surname/variant/abbreviation senses last. The Chinese Wiktionary's Mandarin classifiers add
  measure words to 1,148 more nouns, with pinyin from the classifier's own entry. A token with pos
  idiom becomes an expression of its own, so the line underlines it as one.
- **Tidy meanings (DICT-27)** happen when an entry is decoded (`dict::tidy_gloss` in
  `pack::decode_entry`), so packs published before this wave read “打伞 (dǎ sǎn)” too. Only brackets
  holding numbered pinyin after a Han word are touched.
- **First meaning (DICT-28)** is only reordered by the tags the source gives (archaic, literary,
  dialectal and the like go last, with a stable sort). Untagged historical orders (“Film”) stay.
- **Verified** by Rust unit tests, corpus cases, tests on the locally built packs
  (`crates/mitaii-pack/tests/language_details_pack.rs`), jsdom tests (`test/lang-details.test.ts`)
  and `packages/e2e/wave7-lang.mjs` in Chromium and Firefox.

### 48. Reviews at scale: frames as files, the card browser, leeches, siblings, the forecast, the icon's count (W36)

- **Frames as files (MINE-25).** A scene's frame used to be a JPEG data URL inside its `media`
  record. It is now a `Blob` (`frame`) with the SHA-256 of its bytes (`frameHash`). Both browsers
  keep a Blob as a file beside the database instead of as text inside it.
  - New frames are stored that way when a card is mined (`cards-db.ts`, `frameFields`).
  - Old records are moved by `lib/frames.ts`, `migrateFrames`: 25 records per transaction, paged
    by key. The records say what is left (a record with `data` is not moved yet), so an interrupted
    run resumes at the next start.
  - Old copies are freed only after checking. For each frame, the Blob is written next to the data
    URL, read back, hashed again and compared with both the hash written and the old copy's
    bytes. Only then is `data` removed, in a second transaction that checks the record did not
    change meanwhile. A frame that does not match keeps its data URL (`failed`).
  - At the end every frame present before is counted again. A frame that went missing while its
    scene still exists is listed in `lost`, and the run is not marked done.
  - No schema version: both forms live in the same store, and every reader takes either
    (`frameBlob`, `frameDataUrl`).
  - Snapshots, backups, "Download everything" and `.apkg` exports turn Blobs back into data URLs
    (`portableMediaRows`). Files made by this version still open in 0.1.0. A restore or an import
    marks the move as not done and starts it (`framesWritten`).
  - The background starts the move 5 s after start-up (`lib/review/upkeep.ts`) unless an earlier
    run finished. The state is in `storage.local.framesMigration`. `reviews:frames` reports it, and
    with `run` moves what is left and waits.
  - Audio clips are still data URLs. They are smaller (a few seconds of Opus) and not part of this
    item.
- **Snapshots of every past database version (DATA-10).** `test/fixtures/db-snapshots/v1–v3.json`
  hold one backup-format snapshot per past `MAIN_VERSION`, written by `make.mjs`, with real tiny
  PNG frames, audio, notes, reviews with their keys and cards with fields from later waves.
  `test/db-migrations.test.ts` takes each one two ways and checks that every record comes out equal:
  - built in that version's frozen schema, upgraded in place, frames moved;
  - restored into the current schema (the backup path).
  It then reads the cards through the normal APIs, exports the zip and each language's `.apkg`, and
  counts the pictures in them. A guard fails when `MAIN_VERSION` goes up without a new fixture.
- **The card browser (SRS-25)**, `cards.html`, is linked from the review page ("All cards").
  - The background sends one small row per card (`review/browse.ts`, `cardRow`): word, first line,
    video titles, state, tags, flags and a lower-cased search text. Search, filters and sort run in
    the page.
  - The list is a ui-sdk `Listbox` (`multiple`, `virtualFocus`, `items` with each item's `index`).
    Only the rows in view plus 8 above and below are drawn, so `aria-setsize` is the real count.
    Arrows, Space, Shift and Ctrl+A select; Delete asks first.
  - Bulk actions (`review/manage.ts`): suspend, bring back (a parked card too), put in the inbox
    (a `marked` flag), tag and untag, delete.
  - Delete first copies everything stored for the cards (card, media with its Blobs, review log
    with its keys) into a separate database (`mitaii-trash`, kept 7 days). It then deletes them and
    takes the knowledge back (`cardRemoved`). Undo puts the same records back under the same keys.
  - The trash is a database of its own so the learner's database and its upgrades are untouched.
- **Leeches (SRS-13)**, `review/leech.ts`. A card forgotten 6 times (and every 4 more) gets
  `leech` and an inbox flag. The review page offers the choices right after that answer, and the
  inbox offers them too:
  - another scene (pinned for its next showing; with only one scene, the next one mined is pinned);
  - a memory aid, shown with the answer;
  - park for 30 days (suspended with `parkedUntil`; the day's plan brings it back by itself);
  - carry on.
  The thresholds are **Assumed** (Anki uses 8 lapses with learning steps; FSRS without steps forgets
  sooner).
- **Sibling control (SRS-21)**, `review/siblings.ts`, when the day is planned:
  - cards whose lines are the same (spacing and case ignored) are never both shown on one day, and
    that includes cards answered earlier today;
  - for Japanese and Chinese words, a new word waits a day for one sharing a character with
    anything shown today, and a review waits for a new one. Two reviews sharing a common character
    are both shown, or common characters would hold back much of the day.
  A held card simply waits; the plan reports `siblingsHeld`.
- **Forecast and workload (SRS-23).** `Scheduler::simulate` (Rust, `srs.rs`) plays the next 30
  days:
  - each card is reviewed on its due day and remembered with the chance FSRS gives it then (a
    seeded random number);
  - a miss is Again followed by Good 10 minutes later;
  - new cards come at the chosen pace.
  The page turns answers into minutes with the learner's own answer times. The pace defaults to
  first answers over the last 14 days, and it shows the first and last week's average against the
  daily time. 5,000 cards over 30 days take well under 2 s through WASM (unit test bound). The
  stand-in scheduler in the unit tests uses `simulateGood` (every answer "good").
- **Due counts on the icon (SRS-31)**, `review/badge.ts`. After anything that changes what is due
  (`review/changes.ts`, debounced 1.5 s), every 30 minutes (alarm) and when the language changes,
  each language with cards is counted with the same plan as the review page. The counts go to
  `storage.local.dueCounts` (keyed by language, for a language picker). The learned language's
  due + new count goes on the icon ("999+" past 999, empty at 0).
- **The mining toast (MINE-24)** says how many cards were saved on this page and has a "Review"
  button that opens the review page (`openReviews`). It is framework-free, in `overlay.ts`.
- **In both browsers (Tested, `packages/e2e/wave7-review.mjs`, Chromium 159 and Firefox 162).**
  3,000 cards were seeded in 0.1.0's format, with 600 frames of 16 kB as data URLs.
  - The move took 2.5 s (Chromium) and 3.1 s (Firefox). All 600 frames came back as Blobs with the
    seeded bytes' SHA-256, and no data URL was left.
  - Planning the day and reading the first card took 54 → 52 ms (Chromium) and 54 → 49 ms
    (Firefox), before and after the move.
  - The review page showed its first card about 110–150 ms after it started loading. The cards
    page drew its first 18–20 rows of 3,002 in 140–510 ms.
  - Storage as the browser reports it: Chromium 28.2 → 28.0 MB (24.9 MB in an earlier run).
    Firefox went *up*, 23.8 → 33.4 MB: the freed data URL text is not given back at once (see the
    limits).
  - "Download everything" held 602 pictures in `de.apkg`, 600 of them byte for byte a seeded frame.
  - The browse, badge, siblings, leech and forecast steps also passed in both browsers.

### 49. Reading the picture in real time: every frame, raw pixels, the recogniser only (W38)

Wave 6 (section 38) looked at the subtitle band twice a second and sent a JPEG of each changed band
to the detector and the recogniser: lines showed 0.4–1.2 s late and short lines were missed. W38
rebuilt the live path in `lib/ocr/` so that a line shows about 0.2 s after it appears, with its true
start and end. Numbers and how they were measured: `docs/burned-in-subtitles.md` section 9.

- **Every frame.** `watchFrames` (`sampler.ts`) calls back with the media time of every frame the
  video presents (`requestVideoFrameCallback`, in Chromium and Firefox; animation frames where it
  is missing), at most 31 a second. A timer covers what neither delivers (a background tab) and a
  seek while paused. The callback is asked for again before the frame is handled, so one failing
  frame cannot stop the watching, and again when none came for half a second while the video plays
  (a player that swaps the stream on the same element, as YouTube after a mid-roll advert, can drop
  the callback asked for).
- **The mask on every frame.** The band is drawn 640 px wide and turned into a text mask (bright
  pixels with a much darker one within 2 px; `change.ts`). `ChangeTracker` (`segments.ts`) compares
  each mask with the text last settled on, **pixel by pixel**, around that text and always across
  the middle 40 % of the band (`focusOf`), where the next line comes: burned-in text does not move, and
  with a one-pixel tolerance dense Chinese strokes of two different lines matched by chance (on the
  benchmark fixture, two lines of similar length differed by 0.28 with tolerance, 0.70 without; one
  line's frames by at most 0.02 and 0.06). The first frame that departs dates the change: that media
  time is the new line's start and the old one's end. The new text is read once two frames in a row
  agree (fades and cross-fades are never read half-drawn), or 0.3 s after the change began on a
  busy picture. A departure that comes back is a flash, not a change. Paused, the one frame a seek
  shows counts as settled.
- **Only what holds still.** Each frame's mask is ANDed with the previous frame's (`maskAnd`):
  burned-in text stays, the edges of moving scenery mostly go. Text appearing on an empty band is
  dated to the earlier of the two frames, so its start stays exact to the frame.
- **Less work while nothing changes.** After 0.25 s without a change only every second frame is
  looked at (`idleStride`): a change is seen at most one frame later, for about half the work.
  Drawing a frame's band costs a fixed ~4–5 ms (the readback from the video decoder: the same for a
  640 px and a full-size band, and for WebCodecs `VideoFrame.copyTo`, **Tested** in both browsers),
  the mask and comparison 2–4 ms.
- **Lines from the mask, no detector.** `linesFromMask` (`layout.ts`) finds the text rows (split at
  empty rows, slivers merged, centred column clusters), then finds each line's top and bottom again
  from its own columns only (rows holding at least 12 % of its densest row) and its columns again
  within those rows. Without that second look, a talk show's scenery beside white subtitles without
  an outline made the boxes three times as tall as the text: on 142 frames of the owner's YouTube
  video 37 of 80 read exactly against 76 of 80 with it (offline, the same recogniser). Boxes of
  scenery are left out (`dropFaint`: under 15 % of the fullest box's mask pixels and under 5 % lit;
  a one-character line under a long one is small but dense and stays), a quarter of the recogniser's
  work on that video. When a box is taller than 0.12 of the band's width or fills more than 70 % of
  its height (`tooTall`: a drawn picture, white areas edged in black, fills the mask, as in an
  animated Bilibili episode; a band narrowed to the subtitles is at least 2.2 line heights), no box
  is sent and the detector finds the lines (on that episode's frames 89/100 read exactly this way
  against 35/100 from the boxes; on the YouTube video no subtitle frame has such a box). Only those
  lines are sent, as raw RGB
  (`packPixels`, base64) with their boxes, through `ocr:read` to the recogniser's page. There
  `OcrRuntime.read` crops and recognises each box (`recognizeBoxes` in `paddle.ts`). It falls back
  to the detector only when no box read confidently but one nearly did (two characters or more,
  score 0.45–0.5: a box that cuts the text); boxes that read as nothing or a stray letter are
  scenery. On the owner's video the detector found a line in none of the frames where the boxes read
  nothing, and each such try cost 280 ms while the next line waited (**Tested**, offline and in the
  benchmark). The round trip adds 2–3 ms to the recogniser's 120–180 ms (**Tested**): the message
  path is not worth a frame inside the page; the recogniser is the cost.
- **Scheduling.** `ReadQueue` (`schedule.ts`) reads one band at a time, newest first; a change that
  lasted under 0.25 s is dropped if it is still waiting, at most four wait, and the periodic recheck
  of a long line (every 2.5 s, which splits the line if the mask missed a change) goes last. A band
  read as nothing whose mask is not empty is read again every second (`recheckEmpty`): over a busy
  drawn picture a new line can be too small a part of the mask to count as a change; found this way,
  it starts when the check found it (to within a second). A mask
  read a moment ago (the same text coming back after a flash) is not read again.
- **Timing on screen.** `Timeline` (`timeline.ts`) keeps one segment per settled text. A segment
  still being read keeps the previous line up, so nothing flickers. A read line is shown at once with
  its true start; it ends at the next change, and an empty band ends it. Lines that are the same
  text across a gap under 0.35 s are joined.
- **Seeking, kept readings, reading ahead.** A jump back, or more than 3 s forward, ends the run: its
  cues are merged into what is kept and its stretch is marked read, so the reader rests there next
  time. W39's reading ahead hands in cues and the stretch they cover through `AheadTarget.addAhead`
  (`types.ts`); the live reader rests in covered stretches.
- **Measuring.** `ocr:trace` (`handler.ts`) keeps the last 400 reads with the page's timings (change,
  settle, sent, frames looked at and by what, drawing time) and the background's (path, recogniser,
  round trip). `packages/e2e/ocr-bench.mjs` plays a fixture, the owner's YouTube video or a Bilibili
  episode and scores every line against a reference found independently.
- **Not built, and why.** Threads in ONNX Runtime need the recogniser's page to be cross-origin
  isolated. Chromium has manifest keys for it (`cross_origin_embedder_policy`,
  `cross_origin_opener_policy`, since Chrome 93, **Documented**: developer.chrome.com/docs/extensions/reference/manifest/cross-origin-embedder-policy);
  Firefox's manifest has no such key (**Documented**: MDN's list of manifest.json keys), so Firefox
  would stay on one thread. Not tried in this wave. WebGPU was not tried (a larger ONNX Runtime build, and WebGPU
  is not on by default in Firefox on Linux, **Assumed**). Batching lines is not needed: a band is
  one or two lines, read as they change.

### 50. Reading the picture right: the text clean-up and the accuracy benchmark (W40)

What the recogniser reads from a band goes through `lib/ocr/text/` before it becomes a cue. Results
and the models compared are in `docs/burned-in-subtitles.md` section 10.

- **Where it runs.** `PictureReading.read` (`live.ts`) calls `cleanLines(lines, lang, { width })`
  when the picture source passes the subtitles' language (`PictureOptions.lang`; `picture-source.ts`
  does). It runs in the page, because only there are the band's width and the lines' places in it
  known: the recogniser's page sees only the part of the band it was sent. Without `lang` nothing
  changes.
- **What it does** (pure functions, no state):
  - `splitLines` groups the pieces into rows and reads them top to bottom, left to right.
  - It sets aside what is not the subtitle: off-centre banners and logos, scenery read without
    confidence, shapes, lone letters, and the other language's translation line (`looksEnglish` for
    Latin-script languages).
  - `normaliseLine` fixes character widths, drops characters outside the language's scripts and
    strokes at the edges, fixes lookalikes by the script around them, and normalises punctuation.
  - Simplified and traditional characters are left as read.
  - `voteText` combines several readings of one line, a confidence-weighted majority per character.
    It is not yet called by the live timeline (`timeline.ts`).
- **Recogniser input** (`paddle.ts`): a detected line is read with half its height of picture kept on
  each side (`PaddleOptions.padX`, default 0.5): the detector's boxes cut into the first and last
  characters.
- **The benchmark** (`packages/e2e/ocr-accuracy/`): checked line texts with source and time for 479
  frames (4 real videos, the synthetic set). It also has a capture script, a scorer that runs the
  reader's own code in Node, a voting measurement and the int8 quantisation script. Frames stay
  under `target/`.

### 51. Reading the picture ahead of playback: a hidden copy, the site's own pieces (W39)

Live reading (section 49) shows a line about 0.2 s after it appears. W39 reads ahead on a hidden
second copy of the video, so a line already read is shown the moment it appears. Measurements,
findings and what was not built: `docs/burned-in-subtitles.md` section 11.

- **Two halves.** The reading side (`lib/ocr/ahead/ahead.ts`) runs next to the live reader, in the
  content script or the player page: `PictureSource.startReading` starts it with the live reading as
  its `AheadTarget` (`types.ts`). The copy side (`engine.ts`) runs where the copy is: in the same
  world for a plain file, or in the page's world for an MSE site (`page.ts`, installed by the two
  MAIN-world content scripts at `document_start`; not on Netflix). They talk through `ToEngine`/
  `FromEngine` messages, across worlds as JSON in `CustomEvent`s (`bridge.ts`).
- **The copy.** A plain file: a second detached, muted `<video>` on the same address. An MSE site:
  `tee.ts` records the video `SourceBuffer`'s operations (appends, aborts, `timestampOffset`, append
  windows, `changeType`) and `replica.ts` replays them into a second `MediaSource`. Nothing is kept
  for encrypted streams, for audio, or (after 30 s) for tabs that do not read the picture; 96 MB at
  most while reading ahead, trimmed at segment boundaries.
- **Frames.** The copy plays at up to 8× (down to 1.5× as the page's timers allow) and frames are
  taken on a timer 0.2 s of video apart, each stamped with the copy's clock when drawn (measured
  frame by frame: exact in Firefox, at most 2 frames early in Chromium at 8×; a frame callback's
  time is 1–3 frames late in Firefox). Late timers (a background tab) set the
  rate down and the copy rewinds over the hole; after a start or a seek frames wait until a frame
  callback shows frames from there. At most 6 pictures wait for the recogniser.
- **Changes and cues.** `segmenter.ts` cuts the frames into one segment per line with W38's text mask
  (stricter thresholds for CJK, static pixels such as a channel logo removed); one picture per line
  goes through `ocr:read`; `collector.ts` turns the readings into final cues with W38's `CueTracker`
  and hands them, with the stretch they account for, to `LiveReading.addAhead`, which keeps them and
  rests there. `plan.ts` decides where the copy reads next: the first stretch not covered from the
  playhead, up to 300 s ahead, within what the copy can decode.
- **Settings and fallback.** Settings → Reading from the picture → "Read ahead of playback" (storage
  `ocrAhead`, `settings.ts`), and "Also on battery" where the Battery Status API exists. Anything that
  stops the copy only ends reading ahead: live reading reads what is not covered.
- **W41: as accurate as live reading** (docs/burned-in-subtitles.md section 11.7). Live reading keeps
  watching the band's mask where reading ahead has been (`live.ts` `fromAhead`, `aheadSpans`): a change
  is taken from reading ahead when a line read surely starts there and is on screen
  (`handover.ts` `aheadCueFor`), otherwise read; a line read live wins in a stretch read ahead, and a
  live line ends where the next line read ahead begins (`withLive`). Reading ahead cleans what it reads
  with W40's `cleanLines` and drops lines read less surely than 0.8; pictures a line again every second
  (read where that pays); keeps a one-frame line read at 0.95 or more; sends a line's rows as raw pixels
  with boxes from its mask, read without the detector (`engine.ts` `rowsOf`), or else a JPEG scaled up
  to 960 px with some room around the band (`picture.ts`); gives way to live reading's reads, leaves
  unread a picture too late to help, starts 4 s ahead and reads 120 s ahead. `AheadTarget.aheadState()`
  gained `busy` (`types.ts`). Measured with `ocr-bench.mjs --ahead on`: at least as good as live reading
  on YouTube, the fixture and Bilibili in Chromium, lines on time (median 8–14 ms on YouTube, −12 and 9 ms on the fixture); on Bilibili in
  Firefox 6–9 more lines found but one or two more wrong ones a run. On by default since then (the lead's call).

### 52. Dictionaries without a permission: the packs on GitHub Pages (W43)

**Why.** A store install downloaded no dictionary by itself. `fetchInBackground` (lib/languages.ts) returned early unless the learner had granted host access to `github.com` and its asset hosts, because GitHub release downloads send no CORS headers (**Tested**, `curl` with an `Origin` header: the 302 from `github.com` and the 200 from `release-assets.githubusercontent.com` carry no `Access-Control-Allow-Origin`). The access was only asked for from a Download button, so until the learner pressed one the dictionary never came, and the welcome page's starter deck failed with "no dictionary for this language yet".

**What.** The packs repository has GitHub Pages on, filled by its `Pages mirror` workflow from each published `packs-<date>` release (files under `<tag>/`, `packs.json` at the top with `base` pointing there). GitHub Pages answers with `Access-Control-Allow-Origin: *` and serves the `.gz` files as they are (`application/gzip`, no `Content-Encoding`; sizes and SHA-256 match the index: **Tested**). The extension reads `https://<owner>.github.io/<name>/packs.json` (`packIndexUrl`) and asks for no permission at all: `hasPackAccess`, `requestPackAccess`, `PACK_ORIGINS` and the `needs-permission` state are gone. The release hosts older versions asked for stay out of the site list (`OLD_PACK_ORIGINS`). Releases stay the source; the publish script is unchanged.

**The learner's side.** A missing dictionary downloads by itself the first time the language is used, as designed. The welcome page has a Downloads step after Languages ("Dictionary and voice"): the dictionary starts downloading at once and shows its progress; a voice is offered (the language's built-in voices, with their terms, from `VoicesSettings lang=…`), saying whether the device already has one. The vocabulary check and the starter deck offer the dictionary if it is still missing, instead of an error. The language dictionaries list (download, update, remove) moved from Settings → About to the top of Settings → Dictionaries (`LanguagePacks.tsx`); About keeps the sources and licences.

### 53. Watching tools: a missed line, bookmarks, speakers, listen-first, phrases, gentler pointing (W44)

**Why.** Wave 9's watching tools (SUB-08/16/17/18/20, UX-05) are small things a learner does many times an episode. Each had to fit the overlay as it is: framework-free in its shadow root, keys from the one shortcut list, nothing new in the database's schema.

**Lines (`lib/overlay/lines.ts`).** Pure helpers the overlay and the transcript share: `soundOnly` (a line with no letter or digit once bracketed notes and music signs are gone: “[Musik]”, “♪ ♪”), `speakerLabel` (a name in capitals is written as a word: “THOMAS” → “Thomas”), `stepLine` (A/D and the transcript skip sound-only lines), `missedTarget`, `listenView`, `snapToWords` and `phraseTarget`.

**Speakers (SUB-20).** The Rust parser keeps WebVTT voices (`<v Maria>`, `<v.loud Maria>`; several distinct voices joined with “, ”) in `Cue.speaker`, and the cleanup (SUB-72) now keeps the names it strips (“THOMAS:”) there too (`subtitles::cleanup::speaker_names`). The overlay shows the name small above the line (`.speaker`, outside `.line`, so the line's text and its offsets stay the words said); the transcript shows it before the line. A sound-only line is dimmed plain text: no words, never auto-paused, not counted as exposure, not in the end card's or the toolbar's comprehension, never mined (E says so).

**“Didn't catch that” (SUB-16, H, any time).** The line just heard is the one that ended last, unless the current one began over a second ago (`MISSED_HEARD_MS`); a second press within 2 s, while still inside that line, goes one more line back; with no line near, the video goes back 5 s. The line is shown even when lines are hidden (Q's mask) or held back by listen-first. Every word of the line gets a `listenMiss` knowledge event: a new Rust event kind that only counts (`KnowledgeRecord.listenMisses`) and moves no state, streak or estimate. It is the data for a listening-difficulty view later; using it in estimates is a decision for later (**Assumed** it should not change “known”).

**Bookmarks (SUB-18, B).** A bookmark is the line itself (text, translation, speaker, the same `SceneSource` a card's scene uses), kept in `storage.local` under `lineBookmarks:<lang>` (newest 2,000), written only by the background (`overlay:bookmark` toggles, `overlay:bookmarks`, `overlay:unbookmark`, queued so two quick presses never undo each other). No database version: bookmarks are few and small. The overlay finds a track's bookmarked lines by video, text and nearest start (1.5 s), marks them (`.line.bookmarked`, a ★ in the transcript, whose new “Bookmarked” toggle shows only them). The cards page has a “Bookmarked lines” tab (`entrypoints/cards/Bookmarks.tsx`): open the moment (the same address rules as the review page's scene), make a card from a word of the line (the line as the scene, no picture or sound: those need the video playing, so the note says to open the moment and press E there), or remove it.

**Listen-first (SUB-08, off by default).** `listenView` decides what is shown: the line being said is held back (a quiet “• • •”), the line heard last stays for up to 6 s, and a line shows once its end has passed. Q (“show the line”) shows the held line at once; H shows it too; auto-pause at a line's end shows it; sound-only lines show at once. The translation follows the line shown.

**Phrases (SUB-17).** Shift-drag across words of the line (the LANG-50 drag, which without Shift still re-splits Chinese and Japanese) widens to whole words (`snapToWords`), says “Let go to look up …” and on release looks the span up as one (`overlay:phrase`): an expression the analyser finds covering exactly those words, else a single word, else the dictionary's longest match for the whole text, else the bare phrase (key `text|phrase`). The panel opens pinned with the words linked, AI help (when on) explains the line with “make the first note about exactly those words” (`ExplainRequest.phrase`), and E saves one expression card with every word marked in the sentence.

**Pointing (UX-05).** The hover delay was already a setting (0–600 ms); new: “Open words by clicking only” (`WatchSettings.clickOnly`: resting does nothing, a click opens, keys unchanged) and an easier-to-read font (`LineStyle.font = 'easyRead'`). No font is downloaded or bundled: the stack is OpenDyslexic, Atkinson Hyperlegible (if installed), then Verdana, Tahoma, DejaVu Sans, Trebuchet MS, Noto Sans, with wider letter and word spacing on the line, translation, speaker and word panel (less letter spacing for Chinese and Japanese). The wide sans-serif and spacing follow the British Dyslexia Association's style guide as remembered (**Assumed**, not re-checked).

**Subtitles read from the picture: the word panel closing by itself (fixed).** Reported: on a Chinese OCR line, paused, the word panel closed by itself. Cause: the reader (`lib/ocr/live.ts`) sends its cues again whenever their signature changes — the line on screen closing (its end stops being “open”), a recheck, the next line read — also while paused, and `SubtitleOverlay.setCues` redrew the line each time, which closes the panel. `packages/e2e/ocr-pause.mjs` measured 6 copies in 10 s while paused in Chromium; without the fix the panel closed 1.75 s after it opened. Now `setCues` keeps the line on screen when the new copy has the same line at the same index (same text and speaker, start within 0.5 s, same analysis), and `setTranslation` refills only the translation while a panel is open.

**Tested.** Rust (`counts_a_listening_miss_without_moving_the_word`, `keeps_the_names_of_webvtt_voices`, `keeps_the_speaker_names_it_takes_off`), engine (`listenMiss`), jsdom (`test/w44-watch.test.ts`: 26 tests over the helpers, bookmarks, keys and settings, and the overlay; `test/w44-bookmarks.test.tsx`: the cards page's list), prompt (`phrase`); in browsers `packages/e2e/wave9-watch.mjs` and `ocr-pause.mjs` (results in `packages/e2e/README.md`).

### 54. Setting up: the settings search, settings per language, level presets, a pasted text, first tips (W47)

**Why.** Wave 9's setting-up features (UX-10, UX-11, ONB-08, ONB-09, ONB-11) help a learner start: find a setting without knowing its tab, keep different choices for two languages, tell mitaii what they know in seconds, and learn the five core keys while watching.

**The settings search (UX-10).** Each tab of the settings page registers its settings in a file next to it, `entrypoints/options/sections/<Tab>.search.ts`, with `defineSettings([...])`: an `id`, the i18n key of the label shown on the page (`label`), a one-line explanation (`hint`, usually the same key the page shows under the label), optional other words people use (`synonyms`, one i18n string, comma-separated) and, for a setting shown only when a switch is on, the label of that switch (`parent`). `Options.tsx` collects them in `SECTIONS`. `search/registry.ts` scores entries in the interface language (a label word starting with the query 4, the label 3, the other words 2, the explanation 1; every word of the query must match, at least two characters); `search/SettingsSearch.tsx` is a ui-sdk Command with groups per tab and a spoken count. Going to a hit opens its tab, then `search/jump.ts` finds the label on the page by its text (`[data-slot="field-label"]`, legends, headings, captions), scrolls to its row, marks it (`data-found`, 4 s) and focuses the control that holds the value, not the − and + beside it; a hidden setting goes to its `parent`. *To register a new setting:* add its entry to the tab's `.search.ts` with an explanation in `lib/i18n/en/setup.ts` and `lib/i18n/locales/de/setup.ts` (or reuse the hint key the page already has). `test/settings-setup.test.tsx` renders every tab and fails when a label on the page is not registered, or a key is missing in English or German.

**Settings per language (UX-11).** `lib/per-language.ts`. Three settings can differ per language (`PER_LANGUAGE`: `readings`, `blurTranslation`, `gender`), stored next to the others as `watching.languages[lang]` with only the values that differ; a missing value means the value for all languages, so older installs need no migration (`normalizeWatching` keeps the field). `watchingFor(w, lang)` folds one language's values into the usual `WatchSettings` (readings and the blur into `overrides`, gender into `colours`), and the overlay calls it first thing in `setWatching` with the language being learned, so nothing else in the overlay knows about languages. The page (`sections/PerLanguage.tsx`) shows “Settings for” (all languages or one), says whether that language has its own choices, offers only the settings that apply (`APPLIES_TO`: readings for Japanese and Chinese, gender for German) and resets a language. The Chinese reading and tone colours stay global: only Chinese has them.

**Seeding from a level or a text (ONB-11, ONB-08).** Both reuse the vocabulary check's seeding (section 27, `lib/onboarding/seed.ts`): `seedKeys(lang, pKnown by key, source, at)` writes `assumeKnown` events tagged with a source (`onboarding:vocab-check`, `onboarding:level-preset`, `onboarding:pasted-text`), skips words already known and now also words the learner marked themselves (`change.cause === 'mark'`). `undoSeeding(lang, at)` gives every word still assumed known from the seeding at `at` the same `undo` event as KNOW-14's undo, so the word goes back to what its own history says; words met, looked up or marked since are left alone. The explanation picks its text by the source (`SOURCE_TEXT`), and the word panel translates it through `lib/onboarding/reasons.ts` (one line in `overlay/explain-text.ts`). Levels (`lib/onboarding/levels.ts`) are vocabulary sizes per language, mapped onto the pack's frequency ranks: `levelSeedRank = 80%` of the size (`LEVEL_SHARE`), seeded with a probability of 0.8; choosing a lower level takes back the earlier level seeding above it (`levelTimes` in the onboarding state). No level word lists are used: JLPT has no official list since 2010, and the HSK and Goethe lists are not openly licensed. (Since wave 13 Japanese and Chinese do use lists: section 77.) A pasted text (`onboarding:pastePreview`, at most 20,000 characters) goes through `analyzeLines` and `classifyTokens`; names, numbers and parts of speech that are not vocabulary are left out, and the page shows the count and a sample before `onboarding:seedKeys`. The background messages are in `lib/onboarding/handler.ts`; the shared page parts (`lib/onboarding/KnownWords.tsx`) are on the welcome page's level step and in Settings → What you know (`sections/Level.tsx`).

**First tips (ONB-09).** `lib/coach/`. `state.ts` keeps `{done, shown, off}` in `storage.local` under `coach`. `plan.ts` is pure: it decides from the overlay's events which tip shows (`hover`, `save`, `lines`, `hide`, `keys`), one at a time: the save tip after the first lookup, the others once a line has been up 8 s and nothing was shown for 20 s; a tip is done once its key is used (`COMPLETES`), it was shown twice, or “Got it”. `index.ts` draws it framework-free in the overlay's shadow root, at the top of the video frame (never over the line), as a note with a polite live region, with the learner's own keys. The overlay calls it from one-line hooks: `coach.mount` after the frame is built, `coach.note('line')` when a line with words shows, `coach.note('lookup')` when a word panel opens, `coach.note(action)` for every key action, `coach.unmount` on destroy. “Show tips again” (Settings → Watching) resets the state; the overlay hears the change and starts over.

**Settings → Dictionaries.** The “Built-in dictionary” row was listed for a language with no dictionary installed; it is now listed only when `packStatus` says the pack is there.

**Tested.** Unit tests: `test/settings-setup.test.tsx` (registry in English and German, every label registered, ranking, the jump and its focus, per-language values and the page), `test/onboarding/known-words.test.ts` (levels, a lower level, Undo leaving other words alone, the paste preview, the reasons in German), `test/coach.test.ts` (the plan, the view, keys, reset). Browser: `packages/e2e/wave9-setup.mjs` in Chromium 159 and Firefox 162.

### 55. The dictionary page: search, lookup history, links out, usage tags, nested lookup (W45)

**Why.** Wave 9's dictionary features (DICT-16, DICT-17, DICT-18, DICT-20, DICT-21) let a learner look a word up without a video: by how it is written, said or meant; see what they looked up before and where; go to other dictionaries; notice slang or vulgar senses; and look up a word met inside a definition.

**Search in the engine (DICT-18).** `crates/mitaii-core/src/search.rs`, exposed as `Language.search(query, limit, meanings?)` and `prepareSearch(meanings?)` in `packages/engine`. Written forms, readings and prefixes are walks over the pack's FST index (`Pack::for_each_match` with an `fst::Automaton`), so a typed query reads only the keys it needs. A query is tried as typed and, per language, as hiragana and katakana (Japanese, including romaji turned into kana: `taberu` → たべる, `koohii` → コーヒー), capitalised and lower case (German, where the index already holds inflected forms: `ging` → gehen). `*` and `?` are a small glob automaton over UTF-8 (`Glob`), walked from the letters before the first wildcard. Chinese pinyin with or without tones or tone numbers (`ma3`, `mǎ`, `ma`) is matched against a sorted list of every entry's toneless pinyin, with tones checked after (`PinyinIndex`). Meanings are searched in a lower-cased copy of every gloss (`GlossCorpus`), from the learner's own gloss layer when the pack has one (a German learner of Japanese searches German meanings), otherwise English. Both indexes are built once per language on first use (`OnceCell`); `dict:prepare` builds them when the page opens. Ranking: an exact written form or reading first, then a whole gloss ("dog" in "dog, hound"), then words starting with the query, then a whole word inside a gloss, then a word start; within each, the headword's own sense first, then frequency (JMdict's common words first for Japanese), shorter matches, entry id. Kanji entries and names are pushed down.

**Measured.** Native release build (`cargo test --release -p mitaii-pack --test search_pack`): Japanese 293,168 entries, index built in 256 ms; queries 0–12 ms; a leading wildcard (`*犬`) about 110 ms. The same through WebAssembly in Node (`packages/engine/test/search.test.ts`): Japanese index 423 ms; 食べる 1.8 ms, たべる 0.1, taberu 13.3, koohii 6.7, 食べ* 0.4, dog 8.5, eat 14.4 ms; `*犬` 146 ms. In the extension, the time the page shows (`data-search-ms`, the background's pack search) on the Japanese pack, in `packages/e2e/wave9-dict.mjs`: Chromium 159, one run: 食べる 2, たべる 0.6, taberu 10.7, はし 5.8, 食べ* 1.9, dog 11.1, koohii 17.6 ms; the slowest search of a run was 10–22 ms over six runs in Chromium 159 and 11–30 ms over five in Firefox 162. All under the 100 ms asked for; a leading wildcard is the one kind of query that is not.

**Imported dictionaries in the search.** `lib/dictionaries/search.ts`: their headword and reading indexes in IndexedDB are read from the query (and from the kana the engine read romaji as), whole words first, at most 12 headwords a dictionary. A pattern is read from the letters before its first wildcard; one starting with a wildcard, and meanings, are not searched there.

**The page.** `entrypoints/dictionary/` (unlisted WXT page, React and ui-sdk): a language choice, then two tabs. Search: the box (`lang` set to the learned language), a list of words found (headword, reading, short meaning, how it was found, the learner's state), "Show more", the imported dictionaries' words, and the chosen word in the same word panel as while watching (`WordPopup` in a shadow root, docked like the overlay's drawer, `onDictionaryPage` so it offers no "Open in dictionary"), with "I know this word" (a `mark` event) and "Make a card" (`mine` with a scene whose source is `{site: 'web', id: 'dictionary:<lang>'}`, the sentence being the entry's first example holding the word, or none). `?lang=` and `?q=` open it on a word; `#history` on the second tab. Reached from the toolbar popup, the settings page's header, and the word panel's "Open in dictionary" (`dict:open`).

**Lookup history (DICT-16).** The knowledge events of a lookup hold no sentence, so the history is kept from now on in its own IndexedDB `mitaii-lookups` (`lib/dictionaries/history.ts`): word, written form, reading, knowledge key, the line or page sentence, title, address, site and moment. The overlay (`record(…, 'lookup')`) and page lookup (pinning a word; the sentence is cut from the paragraph by `history-text.ts`) send `dict:historyAdd`; the same word in the same line within 10 minutes updates the newest record instead of adding one; at most 5,000 are kept. The page reads the database directly (same extension origin), filters without case or accents and by language, deletes one, and clears a language or all after a question (`AlertDialog`). "Back to the moment" uses the same addresses as Review (`momentUrl`: YouTube `t=`, Netflix, Bilibili, the player page for local files).

**Links out (DICT-20).** `lib/dictionaries/links.ts`: a list in `storage.local` (`dictionaryLinks`), the built-in one until the learner changes it: Jisho and Weblio (ja), MDBG and 汉典 (zh), Duden, DWDS and German Wiktionary (de), English Wiktionary and a DuckDuckGo picture search for all. `{word}` and `{reading}` are filled in with `encodeURIComponent`; an address must be http(s) and hold `{word}`. Settings → Dictionaries → "Look up elsewhere" adds, edits, moves and removes them (`DictionaryLinks.tsx`). The links are plain `<a target="_blank" rel="noopener noreferrer">` whose click stops at the link, so the overlay never takes it for a click on the video.

**Usage tags (DICT-21).** `lib/dictionaries/usage-tags.ts` maps JMdict codes (`vulg`, `sl`, `arch`, `col`, `hon`…) and Wiktionary words (`vulgar`, `colloquial`, `Austria`…) to 24 kinds with translated names (`usage.*`). The full panel shows a sense's kinds as chips; the quick popup only vulgar, slang, derogatory, archaic and obsolete. Parts of speech and fields stay as they were.

**Nested lookup (DICT-17).** `lib/dictionaries/nested-lookup.ts`. When the panel is pinned, text marked with `nestedText` becomes word buttons: in a definition only words in the learned language's script (or every word of a definition written in the learned language itself), in an example every word. Hover (300 ms; or a click when "open words by click only" is on) shows a small dialog with the word's reading and meaning from `dict:lookupAt`; a click keeps it; Enter or Space moves the focus into it. Esc closes it and gives the focus back to the word: the overlay's and page lookup's Esc close it before the panel. It has no word buttons of its own: one level deep.

**Tested.** Unit tests: `crates/mitaii-pack/tests/search_pack.rs` (synthetic packs per language and the real packs with timings), `crates/mitaii-core/src/search.rs` (romaji, pinyin keys, globs), `packages/engine/test/search.test.ts`, `packages/extension/test/dictionaries/w45-dict.test.ts` (tags, links, history, imported search, nested lookup, the word panel), `test/dictionaries/links-settings.test.tsx`, `test/dictionary-page.test.tsx` (search, panel, card, mark known, history with filter, delete, clear, look up again, German). In browsers: `packages/e2e/wave9-dict.mjs`, Chromium 159 and Firefox 162 (search by word, form, reading, romaji, pattern and meaning in German and Japanese with timings; the panel with links and usage chips; a card; nested lookup with Esc and focus; a lookup on the local video kept and listed; a link out; axe-core on the page).

### 56. The reader: pasted text, files and EPUB books on their own page (W46)

**Why.** Wave 9's reader (READ-01/03/05/06/07/16/18) gives books and texts the same coloured words, popup, keys and mining as video. It is an unlisted extension page (`entrypoints/reader/`, React 19 + ui-sdk for its controls), reached from the toolbar popup ("Read a text or book"). The text itself is plain DOM under the page's control: React draws the chrome, `lib/reader/view.ts` (`ReaderView`) owns the text, its words and the word popup, so tens of thousands of words never pass through React. No context-menu item: the extension has no `contextMenus` permission and the brief did not allow adding one.

**Importing (`lib/reader/import.ts`).** Text files are decoded as UTF-8 (fatal), UTF-16 by BOM, otherwise the legacy encoding with the fewest replacement characters (Shift_JIS, GB18030, EUC-JP, Big5, Windows-1252). Markdown goes through a small converter (`markdown.ts`: headings, lists, quotes, code, emphasis, links, pictures; Aozora ruby `｜漢字《かんじ》` too), plain text becomes one paragraph per blank-line block (or per line when there are none), and HTML and EPUB chapters go through the sanitiser. The language is the stated one when it is a supported language, else a guess from the text, else the learner's learned language; the learner can change it on the page.

**Sanitising (`sanitize.ts`).** Markup is parsed into an inert document (scripts never run there) and rebuilt from an allow-list: block and inline text tags, ruby, tables, pictures; everything else is unwrapped or dropped (script, style, iframe, form, object, event handlers, `style`, classes). Links become plain text, `id`s become `data-anchor` (so TOC entries still land). Remote pictures are not loaded by default: each becomes "[alt]" and is counted, and a switch per book shows them. Book pictures are kept by path and served as `blob:` URLs of the stored files; SVG files are not stored at all. The browser check's EPUB carries a `<script>`, which does not run; event-handler attributes are dropped in the unit tests.

**EPUB (`epub.ts`).** `fflate` (already a dependency) unzips; `container.xml` → the package → spine (skipping `linear="no"`) and the EPUB 3 nav or the NCX for the table of contents; title, author, language and `page-progression-direction`. Limits: 400 MB unpacked, else "too big". Each chapter is stored sanitised; styles are stripped.

**Storage (`store.ts`).** Its own IndexedDB database `mitaii-reader` (so the knowledge database's versions are untouched): `docs` (one record per text or book, without content), `chapters` (`[doc, index]`), `files` (`[doc, path]`, pictures as Blobs) and `reading` (position, look, which blocks were read, marked pages). Removing a book deletes all four. Not in backups yet.

**Analysis and colouring (`view.ts`).** Leaf blocks get `data-b`; an IntersectionObserver with a 1,200 px margin queues blocks near the screen and sends them to the background's existing `analyze` request in batches of at most 4,000 characters and 40 blocks, two batches in flight. Words are wrapped as `span.w` with their item key and coloured with the subtitle line's state classes and the learner's own colours. Blocks use `content-visibility: auto`, so the browser lays out only what is near. A new background request `states` (`lib/protocol.ts`) returns the knowledge states of keys, used for ruby readings. Restoring a position holds the paragraph in place while the lazily drawn text above it grows: until nothing has moved for a second and no analysis is waiting (at most 8 s), and it lets go at once when the learner scrolls, types or clicks. The position is written 400 ms after scrolling stops, and at once when the page is hidden or left.

**Popup, keys and mining.** The same `WordPopup` as video (interactive, pinned on click, glances and lookups recorded as on video); K/I/U/E/Shift+E/Z/Esc as on video. E builds the same `MineRequest` as the overlay: the sentence around the word (`sentenceAround`, with German abbreviations kept whole), the whole paragraph as `Scene.context` (new optional field), and `SceneSource.site = 'reader'` with the page URL of that paragraph (`/reader.html?doc=…&ch=…&b=…`). A toast offers Undo.

**Ruby (READ-18).** A word inside a book's `<ruby>` is looked up with that reading (the entry whose reading matches wins; the item key becomes `headword|reading`). The setting "Hide readings over words you know" (default on, `storage.local` `reader`) hides `rt` over known words. Japanese and Chinese words the learner does not know yet, outside the book's own ruby, get a generated reading when the subtitle "readings" setting is on (marked `data-gen`, never taken as a book reading).

**Vertical (READ-05).** For Japanese and Chinese the learner can switch to `writing-mode: vertical-rl` (on by default when the book says right-to-left); the wheel scrolls sideways, and the popup is placed beside the column (`placeBeside` in `lib/word-popup-placement.ts`, new `beside` option of `WordPopup`) instead of above or below it. Scrolling only; a paged view is not built.

**Typography and position (READ-06/07).** Size, line height, width, theme (light, dark, sepia), serif or plain font, vertical, remote pictures, remembered per book in `reading.look`; ui-sdk's colour variables are declared again on the reading screen so its controls follow the reader's theme rather than the system's (the last look is the starting point for a new book). Position is the chapter, the block at the top and the share of the book read; characters and words read count blocks that have been on screen and scrolled past (or the end reached), each block once.

**Mark page as read (READ-16).** The button sends the existing `exposures` request for every word on screen that was not looked up on this page, once per page (the blocks are remembered in `reading.marked`; a second press says "already counted").

**Tested.** `test/reader.test.ts` (28: Markdown, Aozora ruby, sanitising, a generated EPUB's spine, TOC and pictures, encodings, sentences, ruby readings, progress, mark once), `test/reader-view.test.ts` (7: batching, colouring, ruby choice, mine request, mark as read, `placeBeside`), `test/reader-page.test.tsx` (4: names and headings, paste flow, look remembered, remove, wrong file, missing book). Browser: `packages/e2e/wave9-read.mjs` in Chromium 159 and Firefox 162 (paste German, look up and mine; position; the look remembered; a generated Japanese EPUB with ruby, vertical, popup beside the column, a script that must not run; remove; mark as read; 300 KB timing). The reader start page is in `a11y.mjs`.

**Measured (293 KB of Japanese, 839 paragraphs, a `.txt` file).** First coloured words 507–519 ms after choosing the file in Chromium 159 and 539–552 ms in Firefox 162 (opening and storing included); only the paragraphs near the screen are analysed (11–14 of 839); jumping to paragraph 419: coloured in 51–84 ms (Chromium), 118–180 ms (Firefox); the worst frame over 40 screens of scrolling 35–42 ms (Chromium), 36–85 ms (Firefox).

### 57. The reader, finished: the right-click menu, articles, PDFs, pages, the word cursor, marks, word lists, reading aloud, backups (W52)

**Why.** Wave 10 finishes the reader's part of the feature list (READ-02/04/05/07/08/09/11/19/20/21). Everything except the right-click menu lives on the reader page (section 56); nothing new runs on web pages.

**Right-click menu (READ-20, `lib/reader/context-menu.ts`).** The `contextMenus` permission (owner decision) adds "Read selection in mitaii" (selection context) and "Open this page in mitaii's reader" (page context, http, https and file pages). The items are made on install and on browser start (after `removeAll`, so they are never doubled) and renamed when the interface language changes. A click runs one function in that tab's frame with `scripting.executeScript`, under the access the click itself grants (`activeTab`): it copies the selection's ranges as HTML without scripts, or a clone of the page without scripts, styles, frames and media, at most 8 MB. Nothing else is injected, so a page where mitaii is off stays exactly as it was (**Tested**: the same HTML before and after). The copy goes to `storage.local` under `readerInbox:<id>` (removed when the reader takes it; anything older than a day is swept at browser start), and the reader opens next to the tab with `?inbox=<id>`, takes the item once and replaces its address with `?doc=`. Pages the browser keeps extensions out of fall back to the menu's own `selectionText` (without line breaks) or say plainly that the page cannot be read. Firefox's `menus` is the same API under `contextMenus`.

**Articles (READ-02, `lib/reader/article.ts`).** Mozilla's Readability (`@mozilla/readability` 0.6.0, Apache-2.0, a 34 KB chunk imported only when a page arrives) runs on the copied page, parsed in an inert document with a `<base>` for relative addresses. Navigation, `aria-hidden` parts and scripts are removed first: on a page with little text Readability otherwise kept the menu as the article. When it finds nothing, the page's main text without nav, header, footer, aside and forms is used. The title becomes an `<h1>` when the article has none, and lazy pictures (`data-src`, `srcset`) get their real address. The article is then stored like pasted HTML (`openSingle`, kind `article`, `source: {url, site, byline}`): the same sanitiser, remote pictures behind the per-text switch, and a link to the original page in the reading screen's header. Page lookup on the original page (DICT-14) is unchanged.

**PDF (READ-04, `lib/reader/pdf.ts`).** `pdfjs-dist` 6.5.438 (Apache-2.0), imported only when a PDF is chosen (444 KB, its worker 1.3 MB as a file of the extension). Its CMaps are bundled (about 1 MB) and handed over through pdf.js's `BinaryDataFactory`, so nothing is fetched from the network. Text runs become lines (pdf.js's `hasEOL`), lines become paragraphs: a gap over 1.75 line heights (1.9 in vertical text) or a jump back up starts a new one, and a page number alone on a page's first or last line is dropped. Chapters are the outline's top entries when there are two or more, else ten pages each ("Pages 1–10"). Each page's first paragraph gets an anchor, so the table of contents lands on pages. A file with fewer than 20 characters, or under 5 a page across 3 or more pages, is a scan: "no text in it" (text recognition for scans is not built). Locked and damaged files have their own messages. Up to 300 MB.

**Pages (READ-05, `view.ts`).** The text becomes CSS columns one screen wide (in vertical-rl text the columns run downwards), so the pages are the browser's own layout. A turn moves one column stride. Page Down/Up, Space, the arrow keys in the reading direction, the wheel (one turn per gesture, 320 ms apart) and two edge buttons turn; past a chapter's last page the next chapter opens. The place is kept exactly through every relayout: before a change, the first character on screen is found by a binary search over the first block's character boxes (`exactPlace`); afterwards the page holding that character is shown (`relayout`). Text size, spacing, width, font, vertical text, the paged switch and window resizes all come back to the same word. Positions are stored with that character offset (`Position.offset`), and a text opened again comes back to that character (`startPosition` keeps it and the chapter's share, within the same chapter). Leaving or hiding the page stores the place on screen at that moment, without waiting for the scrolling to settle.

**Word cursor (READ-19).** The video's word keys (`[` `]`, as remapped) move a cursor from word to word, and the line keys (A/D) to the first word of the previous or next sentence. It starts at the first word on screen, scrolls or turns the page to stay in view, and opens the word's quick popup, which scrolling does not close. E, K, I and the other word keys act on it as on a pointed word. The cursor word is also put in a polite live region, with `lang`, for screen readers.

**Marks (READ-07, `marks.ts`).** Bookmarks (B or the button; again on the same paragraph removes it), highlights in four colours, and notes on highlights are kept in the text's `reading` record (`marks`). They are drawn with the CSS Custom Highlight API, so the text's DOM is not changed and the marks survive the lazy word analysis. "Bookmarks and notes" lists them in reading order with Go there, Remove, a colour choice and the note. Selecting text shows a small toolbar; "Highlight with a note" opens the note field with focus. A note is saved 600 ms after typing stops, and on leaving the field. Reading time is counted in 15-second steps only while the page is visible and the learner did something in the last 2 minutes (or reading aloud runs). It is shown per text in the panel and for all texts on the start screen.

**What is in the text (READ-08/09, `analysis.ts`).** When a text is first opened, every paragraph is run through the page's own `analyze` request in the background, 1,200 characters at a time: it starts a second after opening, and before each request it waits until the words near the screen have been analysed, so a jump in the text waits for one small request at most. The word counts per chapter are kept in a new `analysis` store (database version 2) with the version of the counting rules. What the learner knows is applied only when shown, so the numbers follow learning without counting again:
- the share of running words known (KNOW-18's rule: ignored words, names and numbers left out), with labels at 98% and 95% (Hu & Nation 2000; Laufer & Ravenhorst-Kalovski 2010, `(evidence)`);
- the 30 unknown words that come up most in the whole text;
- up to 8 words worth learning before this chapter (unknown, twice in the chapter or three times in the text);
- each chapter's estimate.
"Make a card" makes the same card as E, from the first sentence the word was found in.

**Reading aloud (READ-11, `read-aloud.ts`).** It reads sentence by sentence (the reader's sentence rule), from the word cursor or else from the first character on screen, and a click on a word while reading goes on from there. The sentence and the word being said are drawn as highlights. A device voice reports where each word starts; mitaii's built-in voices (`tts:speak` got a `speed`) and voices that report nothing are timed by an estimate: the sound's length spread over the words by their letters, with pauses at punctuation. The next built-in sentence is made while the current one plays. Pause keeps the place, ⏮ and ⏭ skip a sentence, and the speed (0.5–1.5) is remembered. Reading aloud starts only when asked and stops at a chapter's end with a message.

**Backups and the export (READ-21, `backup.ts`).**
- The reader registers with W51's snapshot extras. Every backup has `docs` and `reading` (marks, notes, positions, looks, reading times).
- A book's contents (chapters and pictures) never change. Each book is copied once into the backups database's media store as `reader-book:<id>`, and every later backup refers to it. W51's media clean-up removes it once no backup refers to it.
- Restoring puts the texts back as they were. Texts added after the backup are removed, as with the other data. Contents come from the backup when the local copy is gone.
- A downloaded backup file carries books as data URLs, smallest first, up to 300 MB in all. A larger library leaves the rest out of that file; the export has them all.
- The export zip has `reader/index.json`, and each book as `reader/<id>/chapter-NNN.html` with `reader/<id>/files/…`. Reading a backup file from an export brings the books back.
- The analysis is not backed up: it is made again when a text is opened.

**Tested.** Unit tests:
- `test/reader-article.test.ts` (15): articles, the selection, the inbox and the menu;
- `reader-pdf.test.ts` (11): generated PDFs read with pdf.js's Node build;
- `reader-backup.test.ts` (7): the round trip and the size limit;
- `reader-view-w52.test.ts` (12): paged mapping, the exact place, the cursor and highlights, stored pictures, the place told on leaving, with a fake layout;
- `reader-tools.test.ts` (14): marks, analysis numbers and pacing, read-aloud timing.

Browsers: `packages/e2e/wave10-reader.mjs` in Chromium 159 and Firefox 162 (see its header). Reading aloud there uses a stand-in device voice in the page, because the hidden test browsers have none.

### 58. Manga and comics: a library of the learner's volumes, a text layer over the bubbles, word lists (W48)

A page of its own, `manga.html` (`entrypoints/manga/`, React and ui-sdk), reached from the toolbar popup and the reader's start screen. Everything stays in the browser, in a database of its own, `mitaii-manga` (`lib/manga/store.ts`): series, volumes, pages (one record per page with its picture as a Blob and its size), texts (one per page, the `MangaPageText` shape shared with W49's page reader, `lib/manga/types.ts`), reading state, background reading jobs, word lists, page preferences.

**Import** (`lib/manga/import.ts`). Files, a folder (the directory picker where the browser has one, else a multiple-file choice) or anything dropped on the page are planned first: each archive, EPUB, PDF or folder of pictures is a volume; loose pictures make one volume; `.mokuro` and `.html` files join the volume with the same name, or, alone, the library volume with that name. Pages are ordered naturally (`2` before `10`, folder by folder, `Intl.Collator` numeric) and junk is skipped (`__MACOSX`, dot files, `Thumbs.db`). Series, title and volume number are guessed from the names (`第3巻`, `Vol. 3`, `Band 3`, `#3`, a trailing number; brackets with groups and tags removed) and can be edited.
- CBZ/ZIP is read entry by entry (`lib/manga/zip.ts`): the central directory first (ZIP64 and UTF-8 names handled), then each page: stored entries are slices of the file (no copy), deflated ones inflated alone with fflate's `inflateSync`. fflate's worker mode is not used: the pages' CSP forbids `blob:` workers. A 300-page, 150 MB volume never sits in memory or in one transaction: each page is written on its own, with progress after each and Stop between pages; the volume record is written last, and pages of an import that did not finish are removed (`dropOrphans`).
- EPUB comics (`lib/manga/epub-comic.ts`): the pictures of the spine's documents in spine order (`<img>` and SVG `<image>`), else the manifest's pictures; the book's language and `page-progression-direction` are taken.
- PDF (`lib/manga/pdf.ts`): pdf.js (`pdfjs-dist`, Apache-2.0, already a dependency of the reader for READ-04) loaded only on this page. Each page is drawn to a JPEG at the size of its scan when the page is one picture (read from the operator list), else at 1600 px on the longer side, at most 2400.
- CBR, CB7 and CBT: read with libarchive compiled to WebAssembly, in a worker started only for such a file (since W65; docs/manga-ocr.md 10.4).
- Picture sizes are read from the file's header (PNG, GIF, BMP, WebP, JPEG; `lib/manga/image-size.ts`) without decoding the picture.
- Storage: the library lists the space its pictures use and the space left (`navigator.storage.estimate`), asks for persistent storage when importing, and says whether the browser granted it.

**Mokuro** (`lib/manga/mokuro.ts`, MANGA-14). Two formats, written from Mokuro's sources: the `.mokuro` file of Mokuro 0.2 (checked against 0.2.5's `mokuro/_version.py` and its manga page writer: top-level `version`, `title`, `volume`, `pages`; each page `img_width`, `img_height`, `img_path` relative to the volume's folder, `blocks` with `box` [x1, y1, x2, y2], `vertical`, `font_size`, `lines_coords` (four points per line) and `lines`), its `_ocr/<volume>/<page>.json` page cache, and the older HTML of Mokuro 0.1.x (`overlay_generator.py` of 0.1.7: `div.page` › `div.pageContainer` with unitless width and height and the picture as `background-image`, `div.textBox` with unitless left/top/width/height, `font-size`, `writing-mode: vertical-rl` when vertical, one `<p>` per line). The HTML has no line outlines: columns are made by dividing the box (right to left when vertical). Line outlines are used as bounding boxes, so the order of their four corners (not verified against Mokuro's output) does not matter. Pages are matched to pictures by path, then file name, then name without extension (pictures converted to WebP still match), then by position when the counts agree. Text from Mokuro is stored as `source: 'mokuro'`, `engine: 'mokuro <version>'`; Mokuro reads only Japanese, so its volumes are Japanese and right to left. Mokuro is GPL-3.0; only its file formats are read, none of its code is used.

**Reading** (`entrypoints/manga/Reading.tsx`, MANGA-07, MANGA-13). One page, two pages (a wide page alone; the cover alone, a switch) or the strip (webtoons); right to left (the default for Japanese) or left to right per volume; fit width, fit height or the page's own size. Neighbouring pages are loaded ahead (two each side) and pictures far away are let go. Left and right arrows follow the reading direction (in a right-to-left volume the left arrow is the next page); PageUp/PageDown, Home/End; the wheel turns once the page cannot scroll further (at most every 400 ms); a click on the left or right third turns. The place, the pages read and their characters are kept per volume; going forward past a page counts it read once.

**The text layer** (`lib/manga/view.ts`, MANGA-03 to -06, framework-free like the reader's text area). Over each page a layer holds one element per block (in % of the page) and in it one element per line (in % of the block), at the size that fills the line (`cqw` units, the page being a size container); vertical blocks use `writing-mode: vertical-rl`. The ink is transparent: the lettering is never covered, the text can still be selected and searched. "Show the text" draws it visibly (white boxes, the reading order numbered, corrected and doubtful blocks marked) to check what was read. Each page's blocks are analysed together when the page is shown, each block's lines joined first (MANGA-05: nothing between them in Japanese and Chinese, a space elsewhere, a word broken with a hyphen at a line end joined again); a block's `ruby` chooses the reading and the entry with that reading (MANGA-04, the reader's `rubyReading`/`entryForReading`). Furigana are not drawn over the art (the popup shows the reading). Pointing at a word opens the shared word popup (beside the column for vertical text); a click pins it; K/I/U mark, E saves a card, Z undoes, Esc closes.
- Unknown words, quietly: colour over drawn art competes with it and over a white bubble every word would be painted. So the words are not coloured; a bubble holding words not known yet gets a thin line at its top edge, and its words are underlined (by state, in the learner's colours) only while the pointer or the keyboard is in it.
- Reading order (MANGA-06, `lib/manga/order.ts`): blocks are grouped into rows (vertical overlap of at least half the shorter block), rows top to bottom, within a row right to left (by right edge) for right-to-left volumes, left to right otherwise. The video's line keys (A/D by default) go from bubble to bubble in that order and on to the next page; the word keys ([ and ]) go from word to word with the popup; the bubble with the keyboard has a visible focus ring and the real focus.

**Cards** (MINE-17). E saves the word with the block's joined text as the sentence and, as the picture, the page around the bubble: 1.5 bubbles of margin each side, at least a quarter of the page's shorter side, at most twice as long as wide, kept inside the page (`lib/manga/crop.ts`), scaled to at most 720 px, the bubble outlined in orange over a white halo (`lib/manga/picture.ts`). The scene's source is `site: 'manga'` with the address `manga.html?v=<volume>&p=<page>&b=<block>`, which opens the volume at the page with the bubble shown and focused. Duplicates follow the same rules as every card (MINE-11). The word list saves cards the same way, from the stored picture.

**Corrections** (MANGA-09, `lib/manga/correct.ts`). "Correct a bubble" edits the bubble with the keyboard's place (a click on it, or the bubble keys): one line per column; a line break splits a column, removing one joins two. The text as read is kept (`lines`), the correction is stored beside it (`corrected`; `blockLines()` prefers it), and the same text as read removes the correction. The page is redrawn and analysed again; cards from that bubble get the corrected sentence, the word still marked where it is found (`manga:fixCards` in the background, `lib/manga/handler.ts`); the toast's Undo puts both back. The word list follows because it is made from the stored text (below).

**Reading pages from their pictures** (`lib/manga/reading.ts`). Through `mangaOcr()` (W49's `lib/ocr/manga`): "Read this page", and "Read the whole volume" as a job stored per page (state, next page), paused with Pause or by closing the page and resumed on the next visit. Before the first download the size and licence from `status()` are shown and the download host's permission is asked from the click (as voices do). While the module says the language cannot be read yet, the page says so and points to Mokuro.

**Word lists** (MANGA-10, `lib/manga/wordlist.ts`, `volume-words.ts`). A volume's bubbles are analysed in batches of about 4,000 characters, exactly as the reading screen reads them (joined, furigana), and every word counted with the first bubble it is in. The list is stored with a fingerprint of the text and made again only when the text changed. The series' list merges its volumes. How hard a volume will be is the share of its running words already known (98 % easy, 95 % fine with the popup, 90 % hard, below very hard: Hu & Nation 2000; Schmitt, Jiang & Grabe 2011). "Worth learning" lists the unknown words met most often, in the next volume of the series when it has text, else in this one. Each word shows a bubble it occurs in, a link to it, and Save card.

**Progress and backups.** "Mark page as read" counts the words of the pages on screen that were not looked up as met, once per page (READ-16's rule). Backups and the export carry the library's text, reading places, corrections and word lists (`SNAPSHOT_EXTRAS` part `manga`), not the pictures: they are the learner's own files and would make backups huge. A volume restored without its pictures says so in the library; adding its files again fills the same volume, its text and place kept.

Tests: `test/manga.test.ts` (29): names and natural order, header sizes, zip entries, CBZ, EPUB comic and folder import, stopping, CBR refused, both Mokuro formats and matching, the old HTML alone (and broken), reading order, line joining, furigana readings, line boxes, corrections and undo, word lists and difficulty, the stored word list, cards from a corrected bubble, crop, spreads and progress, the backup round trip with missing pictures. Browsers: `packages/e2e/wave10-manga.mjs` in Chromium 159 and Firefox 162 (see its header); the 300-page, 123 MB CBZ imported in 2.5–3.5 s (Chromium) and 1.5 s (Firefox) with no frame over 24 ms, and opened at page 151 in under 0.5 s.

### 59. Reviews, wave 10: the learner's own curve, the review day, more kinds of question, typed answers, retiring, grammar patterns, the way back to a book (W50)

**The learner's own memory curve (SRS-02).** FSRS's own optimiser, `compute_parameters` of the `fsrs` 7 crate (no longer on burn; ndarray), is wrapped in `srs::optimise` (Rust): one history per card from its first answer (cards whose first answer is not in the log, such as Anki imports, are left out), the parameters in use evaluated with `evaluate_with_card_ids`, a fit only from `MIN_REVIEWS` = 400 reviews, and the fit kept only when its log loss is lower. The Anki manual says the optimiser works with any number of reviews since 24.06.3, lists "a low number of reviews (less than a few hundred)" as a reason FSRS may not fit well, and says once a month is enough (docs.ankiweb.net, FSRS FAQ and deck options); 400 and the monthly re-fit follow from that and are **Assumed**.

Size: inside the engine the optimiser added 408 KB to its 2.16 MB module (+19 %, +139 KB gzipped) for something that runs once a month, so it is its own module: `crates/mitaii-optimise` (wasm-bindgen, `optimiseParameters`, `minReviews`) → `packages/engine/pkg/optimise/` → `optimise.wasm` in the extension (566 KB), imported as `@mitaii/engine/optimise` only by a module worker (`lib/review/optimise.worker.ts`). The engine module went from 2,060,040 to 2,064,063 bytes (+4 KB, `reviewDay`). On wasm32 `available_parallelism` fails, so training runs on one thread; about 830 reviews of 90 cards fit in under a second in both browsers.

The page side (`lib/review/fit-page.ts`) reads the histories from the background (`reviews:fitInput`), fits in the worker, and hands the result back (`reviews:fitSave`). The background (`lib/review/fit.ts`) keeps it per language in `storage.local.srsParameters` (`lib/review/parameters.ts`: parameters, when, reviews and cards, log loss before and after, `active`, `declined`, `unseen`, `checked`) and, for a better fit, simulates 30 days with `Scheduler::simulate` under both curves at the learner's pace of new cards for the note ("N fewer reviews a day for the same recall"). Reviews are planned with the parameters while `active` (`scheduler(lang)` in `lib/reviews.ts`, cached by retention and parameters); the target retention stays the learner's setting. The review page asks on each visit with `quick` (the log is not read while a re-fit cannot be due) and fits by itself a month after the last fit; an automatic fit leaves a note on the review page until it is closed. "Back to the standard curve" sets `declined` (no monthly re-fit until the learner fits on demand) and keeps the fit, which Cards → Memory turns on again. A re-fit that finds nothing better keeps the curve and its comparison and only records `checked`.

**The review day (SRS-29).** `srs::day::review_day(now, offset, cutoff hour, last)` in Rust gives `{day, start, end, seen}`. The day number never goes back; a day keeps the moment it began; a new day begins at the turn-over in the current zone but never before the last moment the previous day was seen; it ends at the next turn-over where the learner is now. Flying west into an earlier date therefore stays on the same day (no day's new cards twice), flying east starts the next day after the last answers (none lost). A clock set back before the day began is not travel: the day starts afresh around the new time. `lib/review/day.ts` keeps the last day in `storage.local.reviewDay`, passes the computer's current offset and the learner's hour (Settings → Reviews, 4:00 by default), and falls back to a plain turn-over day if the engine fails to load. Due by local day: a card counts today when it is due now, or falls due before the day's end and was last answered before the day began (`dueToday`); cards answered today (a miss, a short step) wait for their own time.

**Kinds of question (SRS-05, 06, 07; rotation SRS-08).** `chooseQuestion` (`lib/review/kinds.ts`) starts from the card's stage (SRS-03) and adds listening once the card has held 14 days and has sound, the gap by ear and production (opt-in) once it has held 21 days (mature), word cards only; the kinds open to a card take turns with its repetitions, and each kind moves through the scenes it can use (`rotation`: oldest first within a source, the sources video, book and manga in turn). A leech's chosen scene still wins. Thresholds **Assumed**. Sound is the line's recording; a scene with no recording to make (book, manga, starter deck) is read by a downloaded neural voice when the language has one in use (`tts:speak`), and is otherwise not asked by ear. How the voice was judged: the downloaded voices (Piper, Kokoro, Supertonic) were chosen for their sound when they were added in wave 4; the device's own speech voices are not used, since they vary from good to robotic (eSpeak on Linux). Whether a given downloaded voice is good enough for learning sounds was not listened to again in this wave (**Assumed**). By-ear questions play with the question, once per showing; the others play the line with the answer.

**Typed answers (SRS-18).** `compareTyped` (`lib/review/typed.ts`) for questions whose answer is the word or its reading, per language in Settings → Reviews. Japanese: the word as written, or its reading in hiragana, katakana or romaji (`romajiToKana`: Hepburn and kunrei spellings, doubled consonants, n before vowels and n', macrons as long vowels). Chinese: characters, or pinyin with tone marks, tone numbers or no tones (`readPinyin`; ü as u: or v); right letters with wrong tones are "Nearly". Others: NFKC, case, ä/ae, ö/oe, ü/ue and ß/ss folded; a German noun's article may lead. Up to one letter in five may differ (Levenshtein) for "Nearly". The proposal is Good, Hard or Again; it is marked and focused, Space takes it, and any answer can be chosen. The difference is shown letter by letter (`ins`, `del`, with spoken labels).

**Retiring (SRS-22).** `retireSuggestions` (`lib/review/retire.ts`): word cards under review, remembered for 180 days, whose word's knowledge record shows at least 12 meetings in at least 3 sessions without a lookup since the card's last review, and not passed over in the last 90 days; at most 20, most mature first. All **Assumed**. The review page mentions them after a session; Cards → Memory lists them to retire one by one or all, or to keep reviewing. A retired card is suspended and marked `retired`, history kept; "Bring back" makes it due again.

**Grammar patterns (SRS-27).** A pattern is the engine's units inside the span the learner marks (`lib/review/patterns.ts`): words by dictionary form, conjugation pieces by what they do (`#te-form`), endings after the last word dropped. A line has the pattern when its units appear in order with at most two other words between them. `lib/review/pattern-cards.ts` makes one card per pattern and language (`p:<lang>:<units>`), sharing the scenes' media with the card they came from, scans the language's other scenes for up to 30 more, and adds newly mined lines that have it.

**Opening a scene where it came from (READ-22).** `sceneOpener` (`lib/review/opener.ts`) is the one place: video scenes go to the moment (YouTube `&t=`, Netflix `?t=`, Bilibili, local files through the player page, other sites through W53's moment page); scenes from mitaii's own pages (the reader `reader.html?doc=&ch=&b=`, manga `manga.html?…`) keep their page and query and are put on this install's address, since Firefox gives each install its own. The answer side shows a reader card's paragraph (`Scene.context`) with the line marked.

**Starter deck (SRS-28).** `lib/review/starter.ts` filters the pack's test words (frequency order) up to a level's size (ONB-11's bands) and makes cards through `addStarterDeck`. The packs carry no example sentences; that needs an openly licensed corpus (SRS-32).

Tests: Rust `srs::optimise` (6) and `srs::day` (10, one a 500-step walk across zones); `packages/engine/test/srs-w50.test.ts` (the day across a flight, the optimiser module); `test/w50-review-logic.test.ts` (31: typed answers in German, Japanese and Chinese, kinds by maturity, rotation, retiring, patterns on recorded token shapes, the opener, the re-fit rule, the optimiser input); `test/w50-review-day.test.ts` (9, the real engine with a controlled clock and zone); `packages/e2e/wave10-review.mjs` in Chromium 159 and Firefox 162.

### 60. Mining extras and Anki: the lines around, clips, saved moments, after watching (W51)

**Why.** A card from one line often lacks what made the line make sense (the line before, the speaker's tone), long lines bury the word, and a learner who saved lines with B or just looked words up while watching wants their cards without going back to the video. Learners who review in Anki want their cards there and want mitaii to know what Anki already teaches them. Card fields stay optional, so old cards and old backups read as before; no database version changes.

**The lines around (MINE-08, `lib/mining/around.ts`).** While mining, the overlay takes the track's line before and after (each only if it is within 8 s) as `scene.around` text, always. With "Sound of the lines around" on (off by default, `capture.aroundAudio`) `LineCapture` cuts one more clip from the same rolling buffer, from the start of the line before to the end of the line after (at most 25 s, centred on the line), normalised like the line's own clip and stored as `aroundAudio` on the scene's media row. The review page shows them behind a tap, with their sound (`lib/mining/SceneMore.tsx`).

**The clause (MINE-20, `lib/mining/trim.ts`).** Plain computation, no engine call: a line longer than 14 words (30 characters in Japanese and Chinese) is cut to the clause holding the word, at sentence and clause marks (Latin, `、，。！？；：` and quotes), and, given the line's engine tokens, before German conjunctions (`und`, `aber`, …), Chinese clause openers (`但是`, `所以`, …) and after Japanese conjunctive particles (`けど`, `から`, `ので`, `て`, …); cuts never fall inside a token, a clause shorter than 4 words takes in its neighbour, and a cut keeping over 85 % of the line is not made. The card keeps the whole line in `scene.sentence` and the clause as offsets (`scene.clause`); the review page shows the clause and "Whole line" behind a tap; the Anki "sentence" field gets the whole line.

**Clips (MINE-09, `lib/capture/video-clip.ts`).** WebM cannot be cut anywhere (a piece must begin at a key frame), so there is no rolling video buffer: while "Short video clip" is on (off by default), each line shown starts its own `MediaRecorder` on a small canvas the video is drawn to (480 px wide, 700 kbit/s) plus the sound mitaii already taps (so Firefox's element is never muted by a second capture); it stops 600 ms after the line, pauses with the video, is dropped on a seek, and at most two run at once. Mining takes the line's recording, so nothing is replayed. A clip over 12 s or 3 MB, or past the learner's space for clips (300 MB by default; new cards then keep a still), is not kept. What cannot be recorded says why (`clipMissing`: `protected`, `crossOrigin` for a tainted canvas, `unsupported`, `notHeard` when the line was not played from its start, `tooLarge`) and the card keeps its still. Settings shows the space used, with "Remove clips older than a month" and "Remove all clips". Clips are Blobs on the media row (`clip`, `clipMime`, `clipLineStartMs`), played on the review page from the line's start. The recording travels to the background as a data URL read with `FileReader`: in a Firefox content script the recorder's Blob belongs to the page, and `new Uint8Array(await blob.arrayBuffer())` is refused ("Permission denied to access property 'constructor'"), found by the browser check.

**Saved lines with their moment (SUB-78, `lib/capture/moments.ts`).** B still saves the line's text in `storage.local` (`lib/bookmarks.ts`, W44), now with its lines around; the background also stores the moment's picture (the frame picker's best still) and sound (cut from the rolling buffer like a card's) in the learner database's `media` store as `moment:<bookmark id>`, owner `moment:<lang>`, so backups carry it and the frames migration leaves it alone. "Make a card from a word of" on the cards page's saved-lines tab moves the moment to the new card's scene (`addMined` in `cards-db.ts`) and the moment row is deleted; removing the line deletes it too. Past the space for saved lines (100 MB by default) the oldest moments lose picture and sound first; the text stays.

**After watching (MINE-13, MINE-14, MINE-18, MINE-22).** With each watch summary (DISC-04, same id) the overlay saves the episode's lines (at most 4,000), lookups and title into their own database `mitaii-episodes` (the newest 60; not in backups: watching again rebuilds them). `entrypoints/episode/` (`episode.html#<id>`, React 19 + ui-sdk) is opened from the end card's "Words to learn from this video" and from each session on the progress page (`lib/mining/EpisodeLink.tsx`, shown only for kept episodes). `lib/mining/episode-view.ts` analyses the lines through the background's `analyze` in chunks of 300, takes frequency ranks from the pack's entries and exposure counts from the knowledge model (`mining:wordFacts`), and counts the series' other kept episodes (`mining:seriesLines`, at most 3,000 lines). `lib/mining/value.ts` scores every unknown word, 0–100 — the formula is our own guess, `(bet)`:

    value = 100 × common × recurs × learnable
    common    = clamp(1.15 − 0.2 × log10(rank), 0.1, 1)      (no rank: 0.1)
    recurs    = 1 − exp(−(here + 0.5 × series + 0.1 × min(watched, 30)) / 3)
    learnable = 0.7 met for the first time, 0.9 met or looked up before; +0.1 looked up this episode;
                × 0.85 for a long word (over 12 letters, 4 characters in Japanese and Chinese);
                × 0.9 when its best scene is mostly unknown words

The best scene is the line where the word appears with the fewest other unknown words and a length of 3–14 words, a line with a saved moment first, then one where it was looked up. Known, ignored and already-carded words are left out; a word met once, not elsewhere in the series and rare (no rank or past 20,000) is "fine to skip", folded away. The page lists the words (30, then "Show more"), each with its value and why, its scene with the word marked; every line behind "Show all lines"; ticked words and lines become cards in one go (`lib/mining/bulk.ts`, `mining:bulkMine`): each gets its scene from the episode's line (sentence, translation, the lines around, the moment on the video's clock) and its picture and sound from a stored moment when there is one (a saved line of that line, which moves to the card, or a card already made from that line, whose media is copied); otherwise it is text only with the inbox flag "Made from the transcript" and the moment one click away. Duplicates add a scene as with E. One Undo takes the whole batch back. MINE-22: "Cards for every word I look up" (off by default) runs the same for the episode's lookups when the video ends (`lib/mining/auto.ts`), a toast says how many, with Undo for 20 s (Z) that takes them all back; the page offers the same as a button at any time.

**Cards from the reader (MINE-16, `lib/mining/reader-media.ts`).** A card mined on the reader page (W46) is completed in the background after it is saved (`lib/mining/after-mine.ts`, on the `mine` request): its sentence (at most 300 characters) spoken by the built-in voice for the language (`lib/tts`, the learner's installed voice; none installed: no sound), encoded like other clips with origin `voice` and the voice's name and licence credit; and, when "Book cover as the picture" is on and the book has a cover image (not SVG), the cover as the scene's picture (`frameSource: 'cover'`). Never throws: a failure leaves the card as it was.

**Anki (MINE-21, ONB-06, `lib/anki-connect/`).** `client.ts` speaks AnkiConnect version 6 to `http://127.0.0.1:8765` from the background (extension origins are allowed by AnkiConnect's default `webCorsOriginList`); errors are sorted into closed (no answer), refused (403: AnkiConnect's origin list), apiKey, old (version below 6), permission (no host permission) and Anki's own message, each with its own plain sentence. The host permission `http://127.0.0.1/*` is optional and asked for in the click on "Connect to Anki" (Firefox match patterns take no port), never at install. Settings are per language: deck, note type and a field mapping guessed from field names in English, German, Japanese and Chinese (`mapping.ts`: "Sentence/Satz/例文", "Word/Wort/単語/词", …; a reading field only for Japanese, Chinese and Korean; without telling names the first field gets the sentence and the second the rest, as for "Basic"; picture and sound go in as `<img>` and `[sound:]`); the sentence has the word in bold. `send.ts` uploads picture and sound first (`storeMediaFile`, named by the scene, so a resend replaces), then `addNote` with `duplicateScope: deck`; a card sent keeps its note id (`card.anki`) and is never sent again, and a card Anki refuses as a duplicate is marked as already there. Sending is a button ("Send cards not in Anki yet") or automatic for each new card (`queueNewCard`, after `mine`). `read.ts` reads chosen decks (`findCards`, `cardsInfo`), takes the word from the chosen field (the first line with text, HTML and furigana brackets stripped, the bracket reading kept), runs it through the engine to the item keys subtitles use and applies `known` (interval 21 days or more) or `learning` (studied at least once) as knowledge events tagged `import:anki-connect`; new cards are skipped and nothing is lowered. Nothing is written to Anki unless the learner sends cards.

**Backups and the export.** `lib/portability/snapshot.ts` gains `extras`: named parts besides the database (`SNAPSHOT_EXTRAS`), dumped and restored when present, so an older backup leaves them untouched; saved lines are the first (`savedLines`), and the reader's books (W52) the second. Media rows go through `portableRows`, so clips and the lines-around sound travel as data in the JSON. The export writes a card's clip and lines-around sound as files next to the picture and sound (`-clip.<ext>`, `-around.<ext>`), lists them in `media/index.json`, and adds `saved-lines.csv` (line, translation, source and link, times, cards made, picture and sound files). The daily backup's fingerprint includes the extras, so a new saved line makes a new backup.

**Tested.** `test/w51-trim-around.test.ts` (10: clauses in German, Japanese and Chinese, short lines whole, the lines around and their sound's range), `test/w51-value.test.ts` (11: the formula's parts, fine to skip, best scene, the episode view's ranking), `test/w51-video-clip.test.ts` (8: a fake `MediaRecorder` and stream: one recording per line, pause, seek, size cap, protected and cross-site reasons), `test/w51-saved-lines.test.ts` (9: moment lifecycle, card from a saved line, clips' space, snapshot round trip with moments, old backup, fingerprint, export zip read back), `test/w51-bulk-reader.test.ts` (6: bulk with moved and copied media, duplicates and undo, reader voice and cover), `test/w51-anki.test.ts` (11: requests against a fake AnkiConnect, errors, mapping defaults per language, send with media and duplicates, reading words into knowledge with the real engine). Browser: `packages/e2e/wave10-mining.mjs` in Chromium 159 and Firefox 162 with a fake AnkiConnect server (a local HTTP server speaking its JSON API and checking the `Origin`), see packages/e2e/README.md.

### 61. Reading manga pages from their pictures: one detector, our own layout, furigana apart (W49)

The manga page (section 58) reads a page's text through `lib/ocr/manga/index.ts` (`mangaOcr()`:
`status`, `prepare`, `readPage`). The measured choice, the candidates and the numbers are in
docs/manga-ocr.md.

- **Models**: the subtitle reader's PaddleOCR set (PP-OCRv6 tiny detector and small recogniser,
  Apache-2.0, 23.1 MB, pinned on Hugging Face), stored once in `mitaii-ocr` for both readers.
  `catalog.ts` names it per language with its licence, `install.ts` downloads it from the manga page
  with progress, cancel and resume (a file already stored is not fetched again) through the voices'
  `fetchChecked`. A manga-specific recogniser (manga-ocr) reads Japanese bubbles far better when
  given their boxes but is 117 MB more; it is not used yet (owner decision).
- **Off the main thread**: `worker.ts` runs ONNX Runtime Web and the models in a Web Worker on the
  manga page (static imports only: Vite builds workers as one classic script); `protocol.ts` sends one
  page at a time, cancels by id when the caller's signal aborts, closes the worker after a minute
  without reads and fails pending reads plainly if it crashes. One thread unless the page is
  cross-origin isolated; no WebGPU.
- **Reading** (`reader.ts`): the detector on the whole page (longer side 1280–2048 px); `layout.ts`
  (geometry only) groups its regions into blocks, chooses each block's direction, finds columns and
  lines in glyph-sized ink (outlines and art left out) with a character size weighted by ink, grows
  them over a missed last `！`, drops characters under 7 px and lines over 32 characters, finds
  furigana in the strip beside each column, and orders blocks (rows; right to left unless the
  language is written left to right). Columns are read turned a quarter to the left; furigana runs
  are read alone (upright when turned gives no kana) and attached as `ruby` through the CTC steps'
  positions (`ctc.ts`, `ruby.ts`). Sound effects and side text get confidence 0.2 and are left out
  unless `sideText` is asked (MANGA-12). The result is a `MangaPageText` with `source: 'ocr'` and
  `engine: 'ppocr-v6-small+manga-1'`.
- **Test build hook**: with `WXT_E2E_HOSTS`, the manga page exposes `globalThis.mitaiiMangaOcr`
  for `packages/e2e/wave10-manga-ocr.mjs` and `manga-ocr-bench.mjs`.

**Tested.** Unit tests in `lib/ocr/manga/` (71: layout, turning and stacking, CTC positions and
furigana, side text, the page reader with fake sessions, catalog and download, the worker protocol
with a fake reader, `mangaOcr()` with a fake worker). Browsers: `packages/e2e/wave10-manga-ocr.mjs`
(a vertical Japanese page with furigana: 0.0 % CER, 9 of 11 readings, longest frame 18 ms) and
`manga-ocr-bench.mjs` (36 synthetic pages, the same accuracy as Node to the character) pass in
Chromium 159 and Firefox 162; numbers in docs/manga-ocr.md.

### 62. Fixing, exporting and tidying lines; the subtitle toolbox (W53)

**Why.** Wave 10 gives the learner tools for the lines themselves: fix a wrong line where it is, take the fixed track to another player, tidy files that break sentences, and a few watching aids (SUB-70/71/72/73, SUB-14/15/24/26/74/67, PLAT-24, ACQ-08). The overlay stays framework-free. The toolbox is a set of small modules under `lib/overlay/`, driven by one controller, `SubtitleTools` (`tools.ts`). The overlay builds it with a narrow host: the video, the line, the transcript, the timing, and its flash, note and undo toast.

**Fixing a line (SUB-70, `lib/subtitle-memory/fixes.ts`, `lib/overlay/line-editor.ts`).**
- ✎ on a transcript row, or Shift+L on the line showing, opens an editor inside the transcript: the text (with the learned language's `lang`), start and end (`m:ss.mmm`, with "Starts now" and "Ends now" from the playhead), Save, Split at the cursor, Join with the next line, Cancel. Esc closes it, Ctrl+Enter saves.
- The editor keeps its own keys: the overlay's key handler now skips anything inside `[data-own-keys]` (the cover bar uses it for the arrow keys).
- A fix is an operation (`edit`, `merge`, `split`) on a line found by its start time and text: exact to 1 ms, else within 20 ms with the same text without spaces. The operations are kept in `storage.local.subtitleFixes` per title key (`web:<host><path>`, a YouTube id…), for at most 400 titles, oldest dropped. They travel in backups as the snapshot's `subtitleFixes` part.
- They are laid over the cues at the start of `setCues`, before anything else sees them, so the line, lookups, cards, the transcript and lines read from the picture all use the fixed lines. An operation whose line is gone (another file was chosen) is counted as missing and kept.
- A split falls at the playhead when the video is paused inside the line, else in proportion to the characters before the cursor.
- Z undoes the last fix. The toolbox has its own undo stack; Z uses it while the last change was a tool's (after the word panel's own undo).

**Exporting (SUB-71).** `exportCues` writes SRT or WebVTT from the cues as shown (fixed, cleaned, tidied) in the video's time (`ms × ratio + offset`). Lines that end before 0 are dropped and starts are clipped at 0; WebVTT escapes `& < >` and keeps speakers as `<v>`. The file is named after the page title, the language and the format (`Folge 1 Der Anfang.de.srt`). The transcript has SRT and VTT buttons (a `data:` link clicked in the shadow root). The subtitle manager's Tools section asks the content script with `session:export` and saves a Blob, so its file is moved by the timing set there.

**Tidying (SUB-73, `crates/mitaii-core/src/subtitles/normalise.rs`, engine `normaliseCues`).** Three rules, each with its own switch in the manager, over the cleanup's view (section 45):
- join a cue with the next when the sentence clearly goes on: it ends with a comma or a pair of ellipses, or the next starts in lower case. Never only because a full stop is missing. A joined line is at most 10 s long, over a gap under 1.5 s;
- split a cue over 100 letters (40 characters for Japanese and Chinese) at a sentence or clause boundary, the time shared by characters;
- take out the spaces (ASCII and ideographic) some Japanese and Chinese files put between phrases; spaces between Latin words stay.

Tracks without sentence punctuation (speech recognition) are left alone, since no sentence end can be told there. Defaults: join and spaces on, split off. Measured with `examples/normalise_measure.rs` on ten Wikimedia Commons tracks (5 German, 2 Japanese, 3 Chinese): 246 lines. Joining changed 27 places in 6 tracks, each a sentence broken across lines (all read one by one). Splitting changed 17 lines in 3 tracks, at clause or sentence boundaries, but in lines that were readable as they were: so it is off by default. The space rule changed one Japanese line (an ideographic space between two sentences). One Chinese line keeps a doubled ellipsis (“…………”) that the file itself has across a line break. The session runs the cleanup and then the rules in one `subs:cleanup` call. The transcript's notes view (SUB-72) shows the file's own lines, with the sound notes and speaker names, through `noteSource` (a WeakMap from the shown cues to the track's).

**Cover bar (SUB-14, `cover-bar.ts`).** Shift+C. A semi-opaque blurred box (`backdrop-filter`) in the overlay's frame, always under mitaii's line in the stacking order. It is dragged by its body, resized by its corner, moved by the arrow keys when focused (Delete hides it). Its place (in percent of the video's box) and whether it is on are remembered per site and per title (`subtitleToolsMemory.cover`); the title's wins.

**Difficulty map (SUB-15, `difficulty.ts`).** Each line's share of unknown words, from the words the overlay coloured, makes a gradient strip over the video's length. Lines with 4 or more unknown words, or 2 or more making at least 25%, become spots (joined within 8 s, at most 12): buttons that jump to the line. The strip shows above the line while the video is paused or the pointer moved in the last 2.5 s, and at the top of the transcript.

**Skipping silences (SUB-24, `silences.ts`).** Gaps between spoken lines of at least the set length (default 4 s, 2–30) are jumped to 0.7 s before the next line, or played at 2.5× ("Play fast"). Music lines (♪, song styles) and sound-only lines count as gaps. By default only when a title is watched again (it counts as seen once half of it was played). G switches it for the video playing; Z within 8 s goes back and leaves that gap alone. Nothing is skipped in the 2 s after the learner's own seek, or while a line loops or plays slowly.

**Vertical lines (SUB-26, `vertical.ts`).** For Japanese and Chinese, Shift+V (or the manager's switch, kept per language in `subtitleTools.vertical`) draws the line in `writing-mode: vertical-rl` at the right of the picture, 3% in. It moves left when the drawer is open over the video or the cover bar is at the right edge. Underlines go on the left and readings stay ruby. A quick look opens beside the column (the panel's `beside` placement); a pinned panel goes to the side drawer as across, and the column moves left of it.

**mitaii's fullscreen (SUB-74, `fullscreen.ts`).** Shift+Enter fullscreens the player's box (the nearest ancestor about the video's size). For a bare `<video>` it puts a `div[data-mitaii=fullscreen]` around the video in the same task, so the request still has the key's user activation. The video's size is set inline with `!important`, and everything is put back, property by property, when fullscreen ends; the wrapper is removed. The overlay's own fullscreen handling (SUB-62) moves it in. When a site fullscreens the bare video itself, the key is mentioned once per site, after leaving.

**Copy-protected video (SUB-67, `drm.ts`).** `video.mediaKeys` is checked when the overlay attaches, 0 and 1.5 s after an `encrypted` event, when the video loads or plays, and 1, 3 and 8 s after attaching (a page can set its keys later with no event of the video's). Once per site a quiet note says what still works and what does not: pictures on cards come from the poster, and the sound only through "Record this tab's sound for cards" in Chromium, not at all in Firefox.

**Replay the moment anywhere (PLAT-24, `lib/adapters/moment.ts`, `entrypoints/moment/`).** Sites whose address takes a time get it in the link: Vimeo `#t=`, Dailymotion `?start=`, Twitch videos `?t=1h2m3s`, Niconico `?from=`, the Internet Archive `?start=`, media files `#t=`. Every other page goes through the extension's `moment.html?u=…&t=…`. It stores `{url, seconds, at}` in `storage.session` under `moment:<tabId>` and replaces itself with the page. When the any-site content script attaches to a video, it asks the background (`subs:momentTake`, which removes the entry) and seeks once the video has metadata: only within 2 minutes, on the same page, and not when already there. Used by the review page's Replay the moment, bookmarked lines and the dictionary history.

**Machine-made lines (ACQ-08, `machine.ts`).** Lines from speech recognition (`kind: 'asr'`) and from the picture carry a small tag before the line ("Auto", "Read"; the long form for screen readers) and a badge in the manager. The engine turns YouTube json3's `acAsrConf` (0–255) into a per-word `conf`. Where it is usable (10 or more words with one, at least 2 distinct values, fewer than 60% low) words under 0.5 are shaded. A card mined from a machine-made line gets `scene.machine`, and `scene.doubtful` when the line has a shaded word (W51 shows it on the card). On the real automatic German track looked at in wave 12 (1,403 words, **Tested**) YouTube gave every word the value 0, so nothing was shaded there: the shading depends on what YouTube chooses to send.

**Settings.** `subtitleTools` (`toolbox.ts`): silences, the map, vertical languages, shading, the notes view. They are set in the subtitle manager's Tools section (`entrypoints/subtitles/Toolbox.tsx`), with the number of fixes, Undo the last fix, Remove all fixes and Save the lines. Five keys joined the shortcut list (Shift+L, G, Shift+C, Shift+V, Shift+Enter), remappable like the others.

**Tested.**
- Rust: `subtitles::normalise` (15 tests) and json3's per-word confidence; engine: `packages/engine/test/normalise-w53.test.ts` (5).
- Unit tests: `test/w53-subtitle-tools.test.ts` (fixes, export with offsets, the editor's times, cover bar memory, difficulty and spots, gaps, vertical placement, fullscreen wrap and unwrap, protection, machine-made lines, Replay the moment, backups) and `test/w53-overlay-tools.test.ts` (the toolbox inside the overlay, in jsdom).
- Browsers: `packages/e2e/wave10-subs.mjs` in Chromium 159 and Firefox 162 (see its section in `packages/e2e/README.md`), with axe-core on the overlay with the editor and both maps open, and on the manager's Tools section. Line colouring stayed at a 95th percentile under 1 ms there (`lib/perf.ts`, budget 16 ms).

### 63. AI help, wave 11: follow-up questions, line translations, depth, accuracy, preparing a whole video, the spending limit (W58)

All of it goes through the existing background service (`lib/ai/service.ts`, messages `ai:*`), its queue, its daily request limit and its cache; nothing runs while AI help is off, except reading what the learner already has (their conversations, the spend meter, the accuracy counts).

**Follow-up questions (AI-06).** `ai:ask` sends the line, the four lines before it (the spoiler rule of `visibleLines` holds), what the question is about (the whole line, picked words, or a word with the AI's meaning), the explanation already shown (from the cache, at the depth in use) and the last six questions and answers. The answer is kept with the line in a new IndexedDB store `threads` (per language, learner language, line text and subject; at most 20 turns), which "Forget saved answers" leaves alone and backups carry. `lib/ai/chat-view.ts` draws it, framework-free: under the explanation panel (`ExplainPanel.setTail`) and under the AI's pick in the pinned word panel (`WordView.aiChat`). "Ask a question" puts the cursor in the box; Enter asks; Esc closes it and returns the focus; keys typed there never reach the page (stopped at the input; the overlay's own key handler already skips inputs). The explanation model answers, at most 120 words (60 for terse).

**Line translations by machine (AI-07).** `lib/ai/line-tools.ts` (`AiLineTools`) sits under the translation line. When the setting is on and the video has no translation track: (1) the browser's own translator if it has one (`lib/ai/browser-translator.ts`). **Documented** (developer.chrome.com, Translator API): Chromium 138+ on desktop exposes `Translator` in windows and their frames, not in workers; `availability()` answers per pair, and reports every pair as `downloadable` until a site created a translator for it; `create()` downloads a model and needs a user gesture. So the overlay offers the download as one button and translates nothing by AI meanwhile (the learner's free, local option comes first). **Documented** (Firefox source docs): Firefox has no `Translator`, and its local translations are not open to extensions (`browser.trial.ml` has no translation task), so there the AI service is used if the learner allowed it. (2) Otherwise `ai:translateLines` asks the word model for up to 6 lines (12 in a batch run), cached per title and line text (store `translations`). Lines are translated a few ahead. The translation line gets `data-machine` and a label drawn by CSS `::before` ("Machine translation" / "AI translation"), so copying it or saving it to a card takes the text only; it is blurred and revealed like any translation.

**Literal translations (AI-08).** Opt-in (`literal`: off, mark only, or always shown), AI service only. `ai:literal` sends the lines with the official translation of each and gets back a close translation, `departs` and a short note; `departs` is kept only where an official line was given, whatever the model says. A departing line gets a quiet ≠ button next to the translation; it opens a small panel (Esc closes it, focus back on ≠). With "always" the literal translation shows under every line, blurred and revealed with the translation line (its classes follow by a `MutationObserver`). In mark-only mode nothing is asked without a translation track.

**Depth (AI-09).** `lib/ai/depth.ts`: "match my level" counts the language's known words (the knowledge model, read at most every ten minutes) against bands from the level presets (German plain under 1 300, terse from 4 000; Japanese 1 500 / 6 000; Chinese 1 272 / 4 316; others 1 500 / 5 000; **Assumed** as rough as the presets). No known words recorded means the usual explanations. The learner can choose plain, usual or terse, and can have explanations and answers written in the language learned. Each depth is its own cache entry; the usual depth in the learner's language keeps the old key, so earlier saved explanations still count.

**Accuracy (AI-10).** A card made with the AI's meaning keeps it (`Card.aiPick`: entry, sense, service, model; `MineRequest.aiPick` from the overlay). `lib/ai/accuracy.ts` counts, in `storage.local` `aiAccuracy`, per language, service and model: cards made with an AI meaning, and cards whose meaning the learner changed, once per card, by way: the meaning key before saving (N) or after (V, `reviews:setSense` with `via: 'key'`), the meaning picker on the review page or inbox, or editing the card's meaning. Counts are running totals, so deleting cards does not rewrite them. Shown in Settings → AI help, saved as CSV, carried by backups; nothing leaves the computer.

**Preparing a whole video (AI-14).** `lib/ai/batch.ts` cuts the video into jobs of 16 lines (meanings from the dictionary through `AiLookahead.targetsFor`, plus line or literal translations when those are on) marked `batch`, which the background asks about 8 lines (80 words) or 12 translated lines per request instead of 4 or 6, so instructions and context are paid for less often. `ai:estimate` builds the same prompts without sending them, leaves out lines already cached, and estimates tokens (prompt text at about 3.5 characters a token, one per character for Japanese and Chinese, plus 300 for instructions and schema; answers from the number of words or lines), then money at the model's price. Jobs run one at a time after the line on screen; Stop sends nothing more and keeps what is done; a passing failure is tried once more. `lib/ai/batch-view.ts` puts it at the foot of the explanation panel ("Prepare the whole video…").

**Spending (AI-15).** Every request is counted per calendar month, service and model in `storage.local` `aiSpend` (13 months kept) with its tokens and cost: the cost the provider reported (OpenRouter), else tokens times the price from `lib/ai/pricing.ts`: the learner's own price for the model, free for Ollama, Anthropic's list (**Documented**, Anthropic's pricing table), or OpenRouter's model list. Unknown prices count tokens, not cost, and the meter says how many such requests there were. The monthly limit (default $10, 0 for none) warns from 80 % (in the chat's status line, the batch estimate and settings) and stops requests at 100 %, checked before a request is queued and again when it leaves the queue; one request already allowed may pass the limit by its own cost. `ai:limit` answers say which limit (`which: 'day' | 'month'`).

**Backups.** Snapshot part `ai` (`lib/ai/backup.ts`): the spend meter, the accuracy counts and the conversations; not the saved answers, which can be asked for again.

**Tested.** Unit tests: `lib/ai/w58-service.test.ts` (the real service and request code against a fake Anthropic API in `lib/ai/testing.ts`, which now answers by task and fails on demand), `lib/ai/w58-logic.test.ts` (prices and cost maths, the meter, depth bands, accuracy counts, the browser translator), `lib/ai/w58-views.test.ts` (chat, line tools, batch panel in jsdom), `test/w58-accuracy-cards.test.ts` (cards remember the pick; key, picker and edit counted once). Browsers: `packages/e2e/wave11-ai.mjs` (see `packages/e2e/README.md`). No real AI service was run for this wave's features: the lead runs `packages/e2e/ai.mjs` when a key is provided. On 2026-12-21 every step (chat, machine, literal, depth, batch, accuracy, cap, axe) passed in Chromium 159 and Firefox 162. Not run: the Chromium translator's model download and an on-device translation (its availability and the offer were checked for real; the translating is unit-tested with a fake `Translator`). Preparing a whole reader chapter or manga volume is not wired (AI-17). In the word panel the chat takes the panel's own theme variables (`--wp-*`), which can differ from the overlay's.

### 64. The library: everything watched and read, its words, search, time and goals (W55)

**One index of the learner's own corpus.** `lib/library/` joins what other modules keep, read through their own functions, and writes only its own data. The background indexes every source once into a `SourceIndex` (`corpus.ts`, database `mitaii-library`, store `index`): each word's count (by knowledge key, separated verb prefixes not counted twice), up to 40 places per word, the words the engine classes as names or numbers (left out of shares unless the learner marked them, KNOW-18), dictionary forms, and the text of each unit. Sources (`sources.ts`): the after-watching records (W51) one per video, subtitle files kept per episode and the next episode's file fetched ahead (W34), manga volumes in reading order (W48), and books (W46), whose paragraphs only a page can read out of their HTML: `library:index` lists them and the library page sends them (`books.ts`, numbered as the reader numbers them, so a found paragraph opens at `reader.html?doc=…&ch=…&b=…`). A source is indexed again when its fingerprint changes; an index whose source is gone is dropped. The index is not in backups: it is made again from the sources.

**The way back in (DISC-09).** The overlay now sends the video and the moment with each watch summary (`place.ts` `withPlace`, one additive line in `overlay.ts`; `history.ts` keeps it through `cleanSummary`). `catalog.ts` groups sessions by video and adds books (the reader's position and reading time) and manga volumes (page reached, pages read). Each entry carries progress, time, words met (for a video, the sessions' count; when they counted none, as a short session in Firefox may, the distinct words of the lines up to where it was left, as for books), words learned from it (met, looked up or carded there and known now), cards, and `open`: the video a second before where it was left (per site, through `moment.html` for other sites), the book at its remembered place, the volume at its page. Removing an entry only hides it (`storage.local` `libraryHidden`).

**Difficulty labels (DISC-02).** `difficulty.ts`: comfortable at 98 % of running words known, a stretch from 90 %, hard below (Hu & Nation 2000; Schmitt, Jiang & Grabe 2011; Webb & Rodgers 2009 for television), the same marks as the toolbar popup's advice and the reader's labels so a title is never named two ways. Under 20 running words there is no label. The chip says the share and how many more words reach the next band; it is on every library entry, in the word lists, in priming, on the progress page and next to the toolbar popup's estimate.

**Word lists, priming, search, the word panel.** `words.ts` `unknownWords` ranks the words not known by the running words each makes up (DISC-05); a series is its episodes (a watched episode wins over its subtitle file). Cards in one click go through W51's bulk mining for episode lines (a saved moment gives picture and sound) and `mine` for book and manga lines, with one Undo. Priming (DISC-03) ranks an episode's words with W51's value score (`suggestWords`) and shows eight, one at a time, each with its easiest line, and the share known before and after; Esc leaves at once. Search (DISC-08, `searchIndexes`) finds a word in every form (by knowledge key), a phrase as typed, or a pattern with `*` and `?`, folding case, accents and full-width forms. The word panel (W57's `word-popup.ts`, three additive lines) loads `library:wordUses` with the other pinned-panel data and draws "Appears 37 times in your library · 12 times in Dark" and up to three of the learner's own lines ("You heard this in episode 4 of Dark · 1:05"), the current series first, before the dictionaries (DICT-08, DICT-11).

**Time and goals (DISC-13, DISC-14, DISC-10).** Watching minutes stay where the overlay already keeps them (`watchHistory.days`), so nothing is counted twice; the reader (its own idle rule, READ-07) and the manga page (`useTime.ts`, the same rule) add reading time through `library:logTime` to `storage.local` `immersionLog`, one writer (the background) and one change at a time; manual entries (a podcast, a class) live there too. Goals (`immersionGoals`): minutes a day counted by the week (seven days' worth, so a missed day is made up on any other), a book or volume by a date (pages a day to reach it; a passed date offers a new one), new cards a week; "met in N of the last weeks", no streak to lose. The progress page shows them, the shows over time ("you now understand X % of this show" at the end of each of 12 weeks, each word's state then taken from its last change), hours listened and pages read. Backups: snapshot part `library` (`backup.ts`): the log, goals and removed entries.

**Listening drills (LISTEN-03).** Lines already heard with their sound kept: cards' scenes with sound and saved lines with their moment (W51). Dictation is compared word by word as forgivingly as typed answers (SRS-18: case, accents typed plainly, a slip in five letters; kana or romaji, characters or pinyin); fill the gap blanks the least known real word; the speed ladder plays 0.75×, 1×, 1.25× with the pitch kept and the text hidden until asked. Words caught give W54's `heard` event, words missed its `listenMiss` (`library:drillResult`); an engine without them records nothing and the drill still works.

**Tested.** Unit tests: `test/w55-library-logic.test.ts` (labels, time log, goals, word lists and shares over time, the index and its search, dictation) and `test/w55-library-wiring.test.ts` (the place a summary carries, the catalog with its ways back in, filters, the page's addresses, the word panel's lines, the backup part, drill events). Browser: `packages/e2e/wave11-library.mjs` in Chromium and Firefox; the library and progress pages in `a11y.mjs`.

### 65. Knowing words, wave 11: a compact log, listening apart, inference, families, expressions, due words (W54)

**Compacting the log (KNOW-26).** Every word of every watched line is an `exposure` event. The rules only need, per item, how many exposures fell in each viewing session and when something changed, so `knowledge/compact.rs` folds a run of an item's exposures (no other event of the item between them, all older than a cut-off) into one `exposures` summary `{at, last, count, sessions}`. An exposure that changed the state (new → seen, or taken as known) is never folded, so its time stays exact and an `undo` naming it still finds it; a run must be strictly apart in time from the events around it, because the summary is appended after everything else and replay sorts by time. A summary replays as its exposures through the same fold (one at the start of each session, spread evenly, the rest at `last`), so the records rebuilt from a compacted log equal those from the full log field for field: tested in Rust on a generated year (300 episodes of 350 lines, lookups, glances, undos, marks, cards and answers, card removals, listening and inferences) under both rule sets, and in vitest through IndexedDB (wipe the records, rebuild, compare every record). Measured on that year (debug build): 8,000 words, 653,953 log rows (39.4 MB as JSON) become 106,859 (8.3 MB) with the default rules and 92,567 (7.2 MB) without assumed knowledge, compacted in about 0.3 s and rebuilt in about 0.1 s. With other rules (another session gap or threshold) the counts stay exact but a change that would now fall inside a run is dated at the spread time. The extension runs it in the background (`lib/knowledge/compact.ts`: an alarm every 6 hours, a run when the last is a week old, exposures older than 30 days, 400 items per transaction, summaries added after each batch's walk so the cursor never meets them); the review log is never touched. Settings → Knowing words shows the last run and can start one.

**Reading and listening apart (KNOW-19).** Records count listening evidence in their own fields, absent while zero: `heard` (a line held back by listen-first and shown only once it was said, SUB-08; and each sentence the reader reads aloud to its end, through `ReadAloud`'s `onSpoken` and the view's `keysIn`), `listenMisses` (H, SUB-16, from wave 10) and `earPasses`/`earFails` (an answer to a question asked by ear: `answer()` asks `chooseQuestion` which question the card was showing, and `listen` or `audioCloze` records `earReview`). None of them moves the state or the reading estimate. `ear_estimate` (`knowledge/listening.rs`, a bet, **Assumed** weights) starts from the reading estimate one log-odds step lower (a word is usually read before it is caught in fast speech) and moves with the listening evidence: heard +0.3 each (up to 8), a miss −0.4 (up to 6; weak, the line may have been missed for another word), a review by ear +1.0 / −1.5 (up to 3). The word panel shows both ("You read it well; by ear, not yet.") and says the ear part is a guess while the word has no listening evidence of its own; without such evidence the ear level is at best "fairly well".

**Missed by ear and the title score (KNOW-27, LISTEN-02).** `knowledge:missedByEar` lists words with at least two misses (H once, a failed review by ear twice), ranked by the share of meetings missed, so words in every line do not fill the list. `knowledge:titleScores` gives a title's reading figure (the comprehension count of KNOW-18) next to its listening figure: each known word counts its `ear_estimate`, a word not known by reading counts as not caught. The progress page (W55) draws them; this wave provides the data.

**Sentence inference (KNOW-08, a bet).** A lookup from the overlay now carries its line's item keys (`line` on the `event` message). The background gives the line's plain words (taken as known, not confirmed; never new, ignored or the word looked up; at most 8, each at most once in 20 hours) an `inferred` event: it never moves a state and adds 0.25 log-odds per inference to the estimate, capped at four. Each inference is listed with every word's estimate before and after (`knowledgeInferences`, the last 200); Settings → Knowing words shows them and takes one or all back with a `withdraw` event, which the replay drops (unlike `undo`, it leaves the quiet streak alone, as no conclusion was drawn). On by default, switchable.

**Senses (KNOW-15).** Item keys already carry the part of speech (German) and the reading (Japanese), so meanings the dictionary keeps as different words of another part of speech or reading are already apart; ordinary meanings of one entry stay one item. For words that share a key but are separate entries (German homographs of one part of speech), `lib/knowledge/senses.ts` `splitItem` moves the history to new keys without losing any: a card goes with the entry it was made from, together with its card events when it is the item's only card; every other event goes to the main (first) item, notes too; records are replayed. The analyser does not key such homographs apart yet (that needs the dictionary's entry in the key, in `lang/`).

**Expressions as items (KNOW-16).** The analysis reports the states of expressions too (`background.ts` adds `expression.itemKey`), the overlay counts an expression on a watched line as an exposure of its own, and a lookup of a word inside one is also a lookup of the expression. `lib/knowledge/marks.ts` gives the words of the span `expr-start`, `expr-end` and `expr-<state>`, and `marks.css` draws a bracket (the thin line with short upturned ends) in that state's colour, none once the expression is known. Cards made from expressions (MINE-12) were already keyed by the expression's item and count as before. The reader and manga page draw the same bracket.

**Word families (KNOW-20).** `knowledge/family.rs` links an item to relatives only where a link exists: compound parts the analyser split (from the token), the same lemma in another part of speech (*Laufen*/*laufen*), and regular derivations (**Assumed** rules: German -ung, -heit, -keit, -er, -in, -schaft, -lich, -bar, un-; Japanese する verbs, -さ nouns, -的). A relative names an item only the learner has a record of, so a rule that over-generates shows nothing. The panel says "You know entscheiden." for a word not known itself; `familyEstimate` lifts the estimate to at most 60 % of the best relative's and never above 0.6, and nothing is recorded, so a word is never taken as known for its family.

**Due words in the wild (SRS-15/16/17).** The analysis reports which of its words have a card due on this review day (`due`); the overlay, reader and manga page draw a small dot. With "Review due words where you meet them" on (a bet, off by default), Y while a due word is in the line answers its card "good" and a lookup answers it "again": ordinary answers through `answer()` (so undo, leeches and the knowledge events work as for any answer) with `source: 'wild'` on the review-log entry. SRS-17 (a bet, off by default, the `exposureNudge` review setting W50 reserved): a word met without a lookup moves its card's due time 5 % of the interval later, at most a day, once a review day per card, at most 20 % of the interval before the next review, never for new cards, cards in their first steps or cards already due.

### 65. Manga, wave 11: manga-ocr, side text, reading on import, a volume's language, scanned PDFs (W59)

The manga page reader of section 61, with an optional second recogniser and the reading moved into
one queue. Numbers and choices: docs/manga-ocr.md section 9.

- **manga-ocr** (`lib/ocr/manga/mocr.ts`): `MangaOcrRecogniser` holds the ViT encoder and the BERT
  decoder sessions (onnx-community int8 export, no key-value cache), turns a crop into the model's
  224 × 224 grey input (PIL's bilinear weights, `mocrPixels`), decodes greedily with only the
  unfinished rows sent to the decoder at each step and a length cap per block (`mocrLimit`), and
  post-processes as manga-ocr does (`mocrPostProcess`). `splitIntoLines` aligns its text with our
  columns and moves the furigana with it; `useMocrText` keeps our reading when its text left out a
  line. `reader.ts` calls it for Japanese blocks (`readWithMocr`, `mocrCrop`: the block's columns on
  white); the page's `engine` says which reader read it (`lib/ocr/manga/engine.ts`).
- **Its files** (`catalog.ts` `MANGA_OCR`, roles `encoder`, `decoder`, `vocab` added to
  `OcrFileRole`) are stored in `mitaii-ocr` like the page reader's. `install.ts` fetches files over
  8 MiB in ranges (`fetch-parts.ts`), each part kept as a blob `part:<sha>:<i>` until the whole file
  is checked, so a download goes on after an interruption; `removeMangaModels` forgets the set and its
  parts. The worker loads it with the page reader (`load(modelId, mocrId)`, keyed by both) when
  `mangaOcr().readPage` finds it downloaded; `prepareBetter` and `removeBetter` belong to the library's
  "Reading pages from their pictures" (`entrypoints/manga/Models.tsx`).
- **Side text**: pages are always read with `sideText`, blocks marked `side`; `MangaView` leaves them
  out of the drawing and the reading order unless the reading screen's switch (`MangaPrefs.sideText`)
  is on, and word lists and progress never count them.
- **Furigana**: `lib/manga/kana.ts` matches a reading to the dictionary entry whose reading differs
  only by small kana, in the view and the word lists.
- **One reading queue** (`lib/manga/jobs.ts`, `volumeJobs`): volumes to read (on import, a language
  changed in Edit, "read again with manga-ocr") wait in order; one page at a time through
  `runVolumeJob`, which reads only the pages its mode wants (`missing`, `better`, `all`; corrected
  pages and Mokuro text are never read again). Pause and resume from the library; a running job is
  picked up when the page opens again (`resumeStored`). A volume's language is chosen at import
  (`ImportOptions.chosenLang`) and in Edit.
- **Scanned PDFs** (`lib/manga/scanned.ts`): the reader's `noTextLayer` refusal hands the file to
  `openScannedPdf`, which imports it as a book volume (`document: true`: lines up to 160 characters,
  no manga-ocr), starts its reading job and opens the manga page on it.
- **Test build hook**: with `WXT_E2E_HOSTS`, `globalThis.mitaiiMangaOcrHost(base)` sends the model
  downloads through a local server (`packages/e2e/wave11-manga.mjs`).

**Tested.** Unit tests: `lib/ocr/manga/mocr.test.ts`, `fetch-parts.test.ts`, additions to
`layout.test.ts`, `ruby.test.ts`, `protocol.test.ts`, `index.test.ts`; `test/manga-w59.test.ts`
(small kana, side text, the queue, import options, scans, Mokuro's corner order). Browsers:
`packages/e2e/wave11-manga.mjs` and the manga reading screen in `a11y.mjs`.

### 66. German, Japanese and Chinese in depth: governed cases, pitch accent, characters, readings in context, spaces between words (W57)

**Governed cases (LANG-24).** `mitaii-pack/src/german.rs` reads what a German verb or adjective
takes from the notes in the English Wiktionary's sense text as kaikki gives it ("to wait (for)
[with auf (+ accusative)]", "[with dative ‘someone’ and bei (+ dative) ‘with’]", reflexive tags;
items marked rare left out; a fixed-case preposition such as *zu* gets its case from a table) and adds codes to the sense's tags with
the prefix `gov:` (`gov:auf+acc`, `gov:dat`, `gov:refl`, `gov:refl-dat`). The codes ride in the pack
like any tag, so old engines ignore them. `lib/lang-details/facts.ts` (no DOM, usable in the
background) turns them into words in the learner's language; `depth.ts` draws a chip with the
preposition marked `lang="de"`: short in the quick popup for the meaning in use (`activeSense`), long
in the panel ("takes auf + accusative"), and per meaning in the entry. Cards keep them
(`CardEntry.governs`, from `cardDepth`) and the review page shows them on the answer (`CardDepth`).

**Part of speech and readings from context (LANG-27, LANG-61, LANG-37).**
`mitaii-core/src/lang/tagger.rs` is a small rule tagger run inside each language's analysis, after
the dictionary ranking and before item keys are final. German: an article/determiner reading
(*das*, *sein*) wins before a noun (a capitalised word, through up to two adjectives or numbers; not
*Sie*, *Ihnen*, *Ich*), the verb at the end of a clause, the pronoun otherwise; a bare
adjective-or-adverb is the adverb before a lower-case adjective and the adjective after a copula
when punctuation closes the clause (a caption cut mid-sentence is not closed). Japanese: rules for
the common homographs (何 なに/なん by the sound after it, 生 なま/せい, 一日, 人気, 市場, 最中, and
fixed readings for 大人, 今日, 明日, 上手, 下手) reorder the token's entries and change its reading and
item key (`lemma|reading`). Chinese: rules for 得, 地, 还, 长, 了, 着, 只, 种, 干, 行, 数 put the entry
with the reading meant first, keeping the item key (Chinese keys have no reading). A thread-local
switch (`without_tagger`) gives the analysis without it, for measuring.

Furigana decide first where the source has them: `Language::analyze_with_readings` (wasm
`analyzeWithReadings`, engine `Language.analyzeWithReadings`) takes reading hints in UTF-16 offsets
and makes each word under one take the entry whose reading starts with the hinted kana. The reader
already applies its ruby text in TypeScript (`withRubyReading`, READ-18); the engine call is there
for sources that carry ruby without a DOM (subtitles), not yet wired by any of them.

In the word panel a Japanese word written the same and read otherwise says "read なま here · also
read せい、しょう" (`readingChoice`). The sense key (MINE-23) steps through the meanings of the
entry in use and then on to the next entry that reads the word differently (`nextSenseStep`): the
token takes that entry, reading and item key (`withRubyReading`), and a card then saves that
reading.

Measured on hand-checked lines (`mitaii-core/tests/tagger/{de,ja,zh}.txt`, the first German lines
from the e2e video, the rest written for the ambiguous words; `cargo test --test tagger --
--nocapture`), with the packs of 2026-12-21. A word the tokeniser joined with its neighbour (生ビール,
还有) is checked inside the longer word where its reading can be told apart: the Chinese syllable at
its place, the start of a Japanese reading when the rest is kana.

| language | lines | words checked | tagger off | tagger on | analysis, off | analysis, on |
| --- | --- | --- | --- | --- | --- | --- |
| German | 25 | 29 | 17 (59 %) | 29 (100 %) | 0.04 ms a line | 0.02 ms a line |
| Japanese | 23 | 25 | 17 (68 %) | 23 (92 %) | 0.03 ms | 0.05 ms |
| Chinese | 21 | 24 | 14 (58 %) | 24 (100 %) | 0.02 ms | 0.02 ms |

(Release build without LTO, 20 runs; the times are the same within noise.) The lines were written
while the rules were, so the "on" column is not a held-out measure: it shows the rules do what they
say on real sentences, not how often they are right on unseen text. German "Das" before a noun is now
the article, which the pack keeps under *der*: the corpus says `Das{der}`, as it already said
`die{der}`. The two Japanese misses are 一日 inside 一日中 and 四月一日, which the tokeniser joins
into one word whose reading the tagger does not change. The tagger adds hundredths of a millisecond a
line to analysis, which happens ahead of the line; drawing the line (the 16 ms budget of
`lib/perf.ts`) is not touched.

**Pitch accent (LANG-34).** `mitaii-pack/src/pitch.rs`: the Japanese pack's `accent` fact (one or
several downstep positions, 0 = heiban) comes only from Wiktionary, in two layers.
`mitaii-pack fetch-pitch` reads `{{ja-pron|acc=}}` from the pages of the nakadaka and "complex"
accent categories (MediaWiki API, fifty pages a request, `maxlag`, a generic client name, backing
off; about 350 requests and 40 minutes, because Wikimedia throttles) into
`data/raw/wiktionary-ja-pitch.tsv`; the partial table is saved after every request with where to go
on, so a stopped crawl resumes. Under it, the Tōkyō pattern categories of the kaikki.org extract give
the number where the pattern fixes it: heiban → 0, atamadaka → 1, odaka → the number of morae,
nakadaka only for three-mora words (→ 2). kaikki.org splits a page into one entry per part of speech
and the category and the reading do not always land on the same one (箸: the category on the
character entry, はし on the noun), so both are gathered per page and etymology; its readings are
pronunciations (せー for せい), so both sides are compared by a sound key (`sound_key`: ー takes the
vowel before it, えい and おう are long vowels). A group with two readings or two patterns gets none.
Read on 2026-12-21 (17,555 pages): 32,927 of the pack's 219,426 Japanese entries have an accent
(15 %), and 3,074 of the 5,243 entries among the 5,000 most frequent words (59 %). The popup draws
the pack's accent with the existing pitch drawing (`pitchView`) when no imported dictionary gives
one; the panel names other accents as numbers; cards draw high and low morae with the downstep
(`CardDepth`, `accentMorae`).

**Characters (LANG-35, LANG-55, LANG-36).** `mitaii-pack/src/strokes.rs` writes `strokes.json` into
the pack folder: for Japanese from KanjiVG (stroke paths rounded to 0.1, the outermost named
groups as parts; variant drawings skipped), for Chinese from Make Me a Hanzi (stroke medians turned
into paths on its 1024 grid, parts from the decomposition, the etymology hint). The file is listed
in the release (`release.rs`) and credited in the manifest (`strokes::credit`). A new page,
`character.html?lang=ja&c=生` (`entrypoints/character`), shows the drawing played stroke by stroke
(SVG `pathLength` dash animation; Play/Pause, Next stroke, From the start; reduced motion draws
without animating), the parts (each opens its own page), KANJIDIC readings and meanings or the
pack's Chinese entry, the learner's known words with the character and common words not known yet
(by frequency; CC-CEDICT's capitalised names and titles, such as 大学 *Dà xué* "the Great Learning", left out).
It opens from the ↗ button on each line of the panel's character list (popup, reader, manga and the
dictionary page, which all use the same panel), through `depth:openCharacter`.

The known-character set is every Han character of words in state `known` (`knownCharacters`, from
the knowledge records; 60 s cache in the background). The panel says per character "you know it
from N words" or "new to you"; the progress page has one line with the count
(`KnownCharsLine`). `learnability(word, known)` (0–1, the share of a word's characters already
known) is exported for word lists and card value (`depth:learnability` from pages).

**Spaces between words (LANG-54).** `lib/lang-details/spacing.ts`: in Japanese and Chinese a thin
gap (a CSS margin, `--mt-word-gap`, on `.mt-spaced` lines; the text is unchanged) between adjacent
words of the subtitle line, a reader paragraph and a manga bubble (with the text layer shown).
"Fade as you learn" (the default) measures each line on its own: full gap (0.3 em) up to 60 % of
its counted words known, none from 90 %, linear between; "Always" and "Never". The setting is in the
`overlayWords` storage key with the other line settings (Settings → General, per language).

**UniDic (LANG-42)** stays a desktop option (decided 2026-12-21): its size (hundreds of MB) does not fit a browser
download, and the gain is in readings and word boundaries the tagger and the IPADIC rules partly
cover.

## Known limits of the current slice

- Reading ahead of playback (section 51, W41) shares the one recogniser with live reading, first come
  first served: on a slow or busy machine (a read through the detector took 450–500 ms in Firefox on
  the test machine) it could fall behind playback and make live reads late, which the rows path, the
  4 s head start and leaving late pictures unread now avoid on the benchmark; a priority for live reads
  in the host (`host.ts`) would remove the cause. On Bilibili in Firefox it still shows one or two more
  wrong lines a run than live reading alone (a drawn picture read as a line, a lookalike). The copy sometimes draws a stale frame (two pictures a second apart identical and
  without the line the page showed, ep32374 at 138 s), and white lines over a near-white picture are not
  read by either reader.
- Reading the picture right (section 50): Japanese ふぁ is read as ふあ at street-interview resolution (the small kana's size is lost); a print on clothes behind the line can merge with it into one box; a centred banner with no subtitle under it is read as a line. Voting across frames is wired into the live timeline for lines read three times or more (`timeline.ts`).
- Reading the picture (section 49): a page with the browser's own video controls (`<video controls>`) in a window that is out of sight is told of about one frame a second in Chromium, so lines show late there (**Tested** in the hidden test window; a visible window was not checked). A change is dated to the frame it was first seen; while nothing changes only every second frame is looked at, so the start can be one frame late. The recogniser runs on one thread. Over a busy drawn picture (animation) a line that is too small a part of the text mask is found by the once-a-second check of an empty band, so its start can be up to a second late, and those bands go through the detector (about 280 ms instead of 120–160 ms). The median delay on real videos is about 0.28 s rather than 0.2 s: the recogniser takes 150–165 ms a band there, and reads of scenery between lines keep it busy when the next line comes.
- Copy-protected video (section 35): frames always read as black, so card pictures come from the page's poster or `og:image`, or are missing; the black-frame note still suggests turning off hardware acceleration, which does not help for Widevine. Tab sound on a real DRM site, Netflix, and Joyn in Firefox were not tried. Rakuten TV refuses to play on Linux.
- Players that fetch subtitles only when the viewer turns them on (ARD Mediathek) give mitaii nothing until the learner does so once. Once on, ARD keeps drawing its own subtitles under mitaii's line, so the learner sees the line twice until they hide ARD's with the “hide this” picker (**Tested**, W29); there is no built-in list of such selectors.
- A cross-site video without CORS (section 41) gives cards the poster and no sound in both browsers; nothing short of the site sending CORS headers changes that.
- While two ASS speakers' lines overlap, the overlay shows only the later one (**Tested**, W29, `wave5.mjs`): the earlier speaker's line disappears when the second starts.
- Firefox once showed its own rendering of the page's German track under mitaii's line, after a reload in light theme (W29, one screenshot out of many): hiding the native track can lose a race on reload. Not reproduced.
- Bilibili (section 44): checked only logged out, from Germany, at 360p/480p, on normal videos, a multi-part video and free bangumi episodes; logged-in use (the player's own track list, uploader tracks, 720p/1080p) is unit-tested only. Festival and list pages, paid or region-locked episodes (`-10403` from Germany), Widevine titles, and Bilibili's HEVC `<bwp-video>` player (a custom element that may replace `<video>`; not seen in Chromium or Firefox here) were not tried. `dm/view` is undocumented and could move behind login; the player's own answer is the second way. iQIYI, Youku and WeTV have no adapter.
- Inside video pages (UX-01): messages already shown on the subtitle line and toasts stay in the old language until replaced when the interface language changes; track labels made by the site adapters (`Intl.DisplayNames(['en'])` in `entrypoints/generic.content.ts`) stay English; parser notes and the AI model's answers are not translated. Ordinals in the word panel follow English and German rules only; other languages show the bare rank. The end card is not shown when the learner leaves the video mid-credits (the overlay is gone), and "60% of lines seen" counts lines across track changes.
- Site adapter for YouTube only; other sites go through the generic adapter, tested on a generated local site in both browsers and live on two streaming sites (aniworld.to, miruro) in Chromium only, with every host granted, and end to end by script on Wikimedia Commons and ARD Mediathek in both browsers with only that site turned on (section 41). Only tried on Linux (Chromium 159 and Firefox 162).
- With "players from any site" granted, the page-world script starts in every frame of every page and watches requests until told the site is off, a fraction of a second later.
- In Firefox the extension loads as a temporary add-on until it is signed and published.
- Card sound comes from a rolling recording of the video (section 19); the frame is picked mid-line away from scene cuts (section 25), falling back to the frame showing when the line was never watched. Protected videos get sound only in Chromium, after "Record this tab’s sound" in the toolbar popup; not yet tried on a DRM site.
- Captions are parsed and analysed in the background, so every batch of lines is a message round trip. It is not perceptible, but it has not been measured against the 16 ms-per-line budget on a slow machine.
- Netflix and other DRM sites: nothing tested yet.
- Reading subtitles from the picture (section 38, W31) reads in real time only: a line shows about half a second to one second after it appears, and nothing is read ahead of playback. It reads one band, bottom or top, not both at once; a sign inside the band is read as part of the line. Tested on generated hard subs (one style) and on one line of a real Bilibili episode, not on a whole episode's accuracy; protected (Widevine) titles cannot be read at all.
- Netflix (section 42) has not run on the real site: the manifest and player shapes, the hidden-language request, `.player-timedtext`, the artwork fields and `?t=` come from other projects' code or are assumed. Seeks go through the player without asbplayer's "precise seeking" switch, so they may land at Netflix's nearest seek point. The card picture is the artwork only if the background may fetch its host (Netflix's image CDN is not granted when only netflix.com is turned on; untested). Picture-only tracks cannot be read (Netflix's frames are black to extensions). Netflix with ads has not been looked at.
- Local video files (section 36) are unit-tested only (jsdom); `packages/e2e/local-video.mjs` is written but has not run. Embedded subtitle streams in MKV/MP4 files are not read unless the browser lists them as text tracks. The subtitle manager window does not reach the player page (the page has its own track panel and online search); its timing is changed with the keys.
- Fullscreen in the Firefox test runs happens inside the browser window (`full-screen-api.ignore-widgets`): a window kept out of sight never gets the window manager's answer, so real OS-level fullscreen in Firefox has not been looked at. Chromium enters fullscreen only in the focused window, which a hidden test window gets only while the user is not working in another one: `media.mjs` then reports the step as not checked rather than passed.
- AI help has run against the real Anthropic API in both browsers (**Tested**, `packages/e2e/ai.mjs`: the line's meaning in the popup, explain, gloss translation; Haiku, 4 requests per run). OpenAI-compatible services and Ollama have run only against a local stand-in in the documented shapes (section 39, both browsers), never a real service: a real Ollama's answer to extension origins (403 unless OLLAMA_ORIGINS allows them) is taken from its documentation.
- OpenRouter (section 43) passed against the real service with a free model; which free models exist and which accept a JSON schema changes from day to day; the free models' 50 requests a day run out quickly with precompute on.
- Accessibility (section 43): `a11y.mjs` checks contrast and the tree a screen reader reads, not what a screen reader says or how it moves (no screen reader was run: NVDA, JAWS, VoiceOver and Orca were not tried). Contrast of the subtitle line over a real video picture changes with every frame and is not measured.
- Copy-protected sound (section 43): in Chromium recording starts from the toolbar popup or the `record-tab-sound` shortcut (Alt+Shift+A, `entrypoints/background.ts`, which asks for `tabCapture` first as the popup does). That the shortcut counts as invoking the extension is **Assumed**: a hidden browser cannot press it, so a person has to try it once. Firefox cannot record a protected video's sound at all.
- An urgent request for a line already queued for precompute waits for that queued job rather than jumping ahead of it.
- Review planning has only run in unit tests (with a stand-in for FSRS and an in-memory IndexedDB), not yet in a browser. The forecast calls the engine once per simulated review each time the queue or the popup's counts are read; with tens of thousands of cards this may need caching.
- Inbox flags for misaligned subtitle timing beyond the line's length are not detected; the audio flag waits for audio capture to set `hasAudio`. Overlapping speakers (section 37) are found only where the subtitles show them (overlapping lines, ASS speaker names, dialogue dashes), never from the sound; cards saved before wave 5 get the flag only once they are changed.
- Noun gender colours (section 37) have not been looked at on real video or in a browser; a noun whose dictionary gives two genders (der/das Joghurt) takes the first. Tokens cached from before the engine update carry no gender until the line is analysed again. Contrast is guaranteed at the line box's default opacity (72 %) or darker; a learner who makes the box more transparent over a bright picture loses it, as for white text.
- KANJIDIC (section 37): its translated meanings (French, Spanish, Portuguese) come from named contributors; whether the EDRDG licence's clause on separately copyrighted translations covers them is an open question for the owner (`docs/data-licences.md`). The breakdown in a real browser has not been looked at. KANJIDIC is used for Japanese only (Chinese characters keep the pack's word entries), only in the full panel's breakdown; there is no kanji search or kanji card yet.
- Knowledge: Japanese names come from IPADIC's proper nouns, so names it does not list (most given names written in kana, new or foreign names) are ordinary nouns; Chinese names are recognised only when CC-CEDICT lists the whole word (people's full names rarely are, and single-character surnames never count). Imported "learning" words are recorded as card events, so their explanation says a flashcard was made.
- The engine's crash recovery works in both browsers (**Tested**, `data.mjs`: a real panic in the background, then an analysis and a lookup); the first call after a crash fails (it is the one that crashed) and languages reload on next use.
- The "hide the site's subtitles" picker is unit-tested only, not yet tried on a real site. The switch between two videos in one frame works on the local site in both browsers (**Tested**, `sites.mjs`).
- Saving a card, key to saved, measured in both browsers on the local video page after a few lines have played (**Tested**, `packages/e2e/learner.mjs`): 8 ms in Chromium, 26 ms in Firefox (before the lookahead: 90 and 130 ms). A card saved straight after opening a page, before any line has played, still encodes its frame at the key press and took 215 ms in Chromium.
- Capture (section 19) works in both browsers on the local site and on YouTube (**Tested**, `media.mjs`, `run.mjs`, section 31): the clip decodes, holds the spoken line, is levelled, starts within 40 ms of the line after the Chromium correction, and the picture is from mid-line; the review page plays it. Not tried: adjusting a clip afterwards, a scene cut inside a line on real video, sound with a site's own Web Audio graph. A line seeked into and mined at once gets no sound: the overlay does not ask `captureLine` to replay it (MINE-26). Tab sound needs a learner action on the extension each time a tab is reloaded or navigates to another site (Chromium's activeTab rule), and shows Chromium's recording indicator while it runs.
- Clips recorded while the video plays faster than normal sound fast (they are cut from what was heard); the clip records the speed.
- Dictionaries (section 20) work in both browsers (**Tested**, `data.mjs`): a 50 MB, 170,000-entry import takes 9–16 s with the page never held up over 113 ms; stacking, order, folding, band and rank, the German grammar line, monolingual labels, a note from the popup, and Shift-lookup on a page with the Highlight API. Not tried: Commons recordings (a site's content rules may block outside audio; the voice is used then) and an actual synthesised voice (the test machine has none: the panel says so). A Yomitan bank over 64 MB unzipped cannot be read (the engine's zip reader limit); real dictionaries split banks at about 10,000 entries. Images in definitions are left out. The engine's cursor lookup is used only once `lib/languages.ts` exports it as `lookupAt(lang, text, offset)`.
- Your data (section 21) works in both browsers (**Tested**, `data.mjs`): sql.js under the content security policy, `OfflineAudioContext` measuring an Anki sound (1500 ms), the export zip and its `.apkg` (opened with SQLite, integrity ok), backup and restore, and the hourly alarm making a daily backup. The browser's own download step was replaced by catching the link in the page. Backups live in the same browser profile as the data, so removing the extension removes them; only a downloaded file survives that.
- Anki import: one card per note and per word (of a note's cards, such as front and reverse, the one furthest along gives the schedule and the others are dropped; a second note for the same word is left out); Anki sounds play from the start of the file to its end; Anki scenes have no video address, so the review page's "replay the moment" link has nothing to open. Migaku and LingQ list formats are assumed, not documented. Word-list "learning" words are recorded as a look-up, the closest event that does not claim a flashcard.
- Language packs are not yet published (section 32): until the owner creates the packs repository, runs `bun run packs:publish` and builds with `WXT_PACK_REPO`, the extension points at a placeholder repository. Downloads are gzip-compressed since then (Japanese 23.6 MB instead of 73.5 MB, Chinese 21.5 MB instead of 63.5 MB), but decompression while downloading is unit-tested only (Node's `DecompressionStream`), not yet in a browser. While `packs.json` is replaced on a publish (`gh release upload --clobber`), the index is missing for a moment and a check at that instant fails until the next one.
- Gloss files reach the token's short meaning and the entries, not the parts of a compound or the expression meanings the engine builds; those stay in English. JMdict's French edition covers only 15,000 entries, the German Wiktionary's translations 8,000–36,000 words per language.
- Language analysis (section 23): known mistakes in the corpus: a separable prefix that is not at the end of its clause ("Hör auf damit!"), "geht's" and "hab's" (listed in Wiktionary as contractions, so their verb is not seen), "Lass" at the start of a sentence read as the adjective, and jieba's 的话 and 把门 where 的 + 话 and 把 + 门 are meant. Japanese deinflection does not cover classical or dialect forms, and its imperative and stem rules can find a shorter word than meant when nothing longer matches. Chinese single characters the segmenter proposed are joined only where the dictionary knows the result, never after 不 or 没. German phrases are limited to the pack's multi-word keys; reflexive verbs ("sich freuen") are not in the data.
- The word popup's placement, themes, Undo, AI pick and AI translation (section 24) are unit-tested only (jsdom has no layout: placement is tested as a pure function). The overlay passes `ai`, `undoKey` and `onStateChange` (section 25). In both browsers (**Tested**, `learner.mjs`) the light theme draws dark text on a light backdrop and a seeded word's reason shows; placement on a normal page, in fullscreen and in a 320×180 iframe keeps the popup on screen and clear of the line (**Tested**, `media.mjs`); a video in an open shadow root gets subtitles (**Tested**). Contrast is checked for text on the popup's own surfaces, not for the subtitle line, which keeps its own box. An AI translation asked for while the learner's language setting differs from the one later chosen is cached per language and not reused.
- Re-splitting by drag (section 25): in both browsers (**Tested**, `learner.mjs`, synthetic pointer events over the real character boxes) dragging across 马马 in 马马虎虎 makes 马马 one word without pinning a popup, and the word is stored. A real mouse (pointer capture, the swallowed click) has not been tried. There is no list of the learner's words to review or remove later, only the Undo right after.
- Expression and compound styling (section 25): in both browsers (**Tested**, `learner.mjs`) “auf jeden Fall” is underlined as one, E/Shift+E save the expression or the word, N cycles the meaning, a name and a number are plain, compound parts get their own state and a hard line fades. Not yet looked at by eye on real video: the inset line under expressions and the per-part underlines may need tuning for size and contrast.
- Interface languages (section 26): in both browsers (**Tested**, `learner.mjs`) the settings page draws in German when the setting says so, with `<html lang="de">`; the build keeps German in its own chunk and both manifests use `__MSG_extName__` with `default_locale`. The extension list's localized name has not been looked at. Converted so far: the review and subtitles pages, and the Reviews, Your data, AI help and About settings sections; the overlay, word popup, toolbar popup, onboarding, the Watching and Dictionaries settings, and texts built in `lib/` modules (session messages, AI errors and provider names, capture and pack errors, `formatOffset`) are still English. Key names drawn by ui-sdk (`formatShortcut`) and the browser's shortcut description ("Open flashcard reviews") are not translated.
- Onboarding (section 27) is unit-tested only (jsdom, fake IndexedDB, the real packs in Node): in both browsers (**Tested**, `learner.mjs`) the welcome page opens on install, the check runs by keyboard to a result, and seeded words draw as known with the reason “Taken as known from your vocabulary check.” The starter deck shows up in reviews and the toolbar popup gives the local video's estimate (**Tested**, `data.mjs`). Speech synthesis voices (the test machine has none) have not been tried in a browser; the pack download from the page works in both (section 39). The engine replays `assumeKnown` events, so a full rebuild keeps the seeding (unit-tested). The settings page links to the check. Any hover over a seeded word drops the assumption (as for words assumed known from exposure), so a learner who hovers known words to check them unseeds them. The starter deck takes each word's first entry, so for a German word with several parts of speech its card may key a different item than the subtitles (`vorbei` adjective vs adverb).
- Pages and tiers (section 29) are unit-tested only (jsdom), and none of them has run in a browser. The toolbar popup, the welcome page and its beginner path, and the Watching and Dictionaries settings with the settings page frame are now translated, so the earlier list of English pages no longer includes them. The tier sentences, a real Tab-through and the drawn focus ring have been checked in both browsers (section 39). Not yet looked at in a browser: the German popup and welcome page, contrast, and how a screen reader reads the pages. The German sounds on the beginner path keep their English meanings ("cheese"), since they explain English sounds. Focus is still lost in one place: the welcome page's pack download inside the Check step has no title to take focus (removing a pack in About or a dictionary now moves the focus on and says so, section 39).
- Word recordings (section 33) are unit-tested (jsdom, fake IndexedDB, stubbed fetch) and the search was run against the live Commons and Tatoeba APIs from Bun, not yet in a browser: not checked that Chromium's and Firefox's background fetches work without the Commons host permission (CORS only), nor which video sites' content policies refuse `upload.wikimedia.org` audio. The quick popup over a video takes no clicks, so its play button appears only on the page lookup's interactive popup; there is no key for "play the word" yet. Japanese has no bundled recording names. A play clicked before the entry has loaded searches instead of using the pack's names.
- Word recordings in a browser (**Tested**, `packages/e2e/audio.mjs`, Chromium 159 and Firefox 162): the background's Commons and Tatoeba requests work with no host permission for those sites (CORS only). The panel's player is an `Audio` element made by the content script, and both browsers hold it to the page's content security policy: on a page with `media-src 'self'` every Commons recording is refused, the panel falls through to the next source (the learner's own, the computer voice) and then says the page does not let mitaii play sound from other sites. YouTube's policy limits scripts only, so recordings play there; other sites' policies have not been surveyed. Playing recordings from an extension page (the offscreen document in Chromium, the background page in Firefox) would avoid this. Once, Firefox let a file already played on another page of the site through such a policy (its media cache, not reproduced in later runs). A search the expression index finds slow waits up to 8 s before the plain one (你好 took 10 s once).
- Built-in computer voices (section 34) are unit-tested, and the real models were run in Node: each language's sentence is non-silent and of plausible length, and Whisper understood every test sentence. Nothing has been tried in a browser yet:
  - the offscreen document shared with tab sound;
  - the Firefox iframe host;
  - onnxruntime's wasm under the extension's content security policy;
  - Web Audio in content scripts;
  - IndexedDB holding 92 MB.
- Japanese is slow on one thread: a word takes about 3 s and a sentence 6 s on the test machine. The panel can warm the model when it opens, and results are cached.
- Firefox may unload the background page, and the warm model with it, after a while idle.
- Chinese and Japanese sentences need the language pack for readings. Polyphonic Chinese characters get CC-CEDICT's reading for the word rather than one chosen from context, and Japanese has no pitch accent. Digits are not read aloud in Chinese or Japanese.
- Only German espeak data is bundled. Another Piper language needs its data added in `make-espeak.mjs`.
- The voices come from Hugging Face at run time, not from a mitaii mirror.
- Built-in voices in a browser (**Tested**, `packages/e2e/voices.mjs`, W21, Chromium 159 and Firefox 162, no device voices): download, checksum, storage, Test, Remove, the word panel (also on a page with a strict CSP), the primer, Chinese and Japanese, the offscreen document shared with tab sound, and the voice coming back after Firefox's background script is terminated (forced over the debugging port, standing in for the idle unload). The sound a content script plays was read sample by sample only in Chromium; in Firefox the label and the background's samples were checked. Not checked: that a tab recording holds the voice's sound (the test browsers run muted), a real permission prompt (the test build is granted the hosts; Firefox refuses `permissions.request()` from a click sent over the debugging port), and an idle unload that happens on its own.
- A single Japanese word is slow even with Kokoro loaded: 天気 took 1.4–4.5 s (Firefox was faster than Chromium here). Warming on panel open saves the model load (about 4–5 s), not the synthesis.
- Storing a voice needs disk room in the profile: with a full disk Chromium's IndexedDB fails (“Failed to write blobs (IOError)”), which the settings now show as “your disk may be full”.
- The two Japanese voices with use terms in a browser (**Tested**, `voices.mjs` `terms`, `captain`, `supertonic`, W23, Chromium 159 and Firefox 162; figures in `docs/offline-speech.md`, “In a browser (W23)”). Limits found: Supertonic 3 chosen for German and for Japanese is downloaded and stored twice (797 MB; the files are keyed by voice id) and, when both are used within the 10-minute idle time, loaded twice (Firefox's extension process reached 2.5 GB). A loaded Supertonic takes about 590 MB (Chromium), Hi-Fi-CAPTAIN about 200 MB; the voice page is closed once no voice is loaded, but not while one is (10 minutes after its last use), nor within 5 s of a use (asked again then), nor in Chromium while a tab's sound is recorded. The accent list is inlined in `background.js` as a `data:` URL (0.4 MB of the 0.7 MB file), parsed at every background start. The word panel names the voice; its credit line (CC BY-NC-SA attribution) is shown only in Settings. A `tts:install` refused for unaccepted terms leaves its error in the language's download state, so the settings row shows it until the next download (only reachable by message: the button is disabled). Not checked: a real permission prompt, Firefox's memory beyond process sizes (about:memory is out of reach), and listening tests beyond loudness.
- Burned-in subtitles (section 38): the prototype is not wired in; canvas reads on bilibili.com, Widevine use on paid Bilibili titles, and timings in a real offscreen document are unchecked; reading ahead of playback needs a second decode of the stream (not built); subtitles at the top of the frame and several captions at once are not handled.
- Opening a word to undo a change is itself a look: the visit counts once (a glance then a pin within a minute is one lookup, section 17, W32), and an Undo of an earlier change leaves this visit's look standing.
- Automatic YouTube captions (section 39) come as short chunks without capitals or punctuation; the line explanation and a card's sentence get those fragments, not sentences.
- In Firefox, the hidden test browser was seen to drop the background helper tab during a pack download (`packages/e2e/lib/harness.mjs` now reopens it and says so); not seen in Chromium, and not looked into further.
- Computer voices (section 40): two downloads of voices that share files, started at the same time for two languages, each fetch the shared files (stored once); a version 1 voices database is upgraded by unit test only, not yet with a real installed voice in a browser; files of a download abandoned midway stay until the next removal of any voice.
- Subtitles that just work (section 45, W34): the memory is keyed by the page's own title guess and host, so a player in another site's frame (embed hosters whose domain changes on every load) remembers per frame host, and a site that names episodes differently on two pages splits one title in two. The next episode is the number plus one in the same season: the first episode of the next season is not fetched ahead. The transcript and cards use the cleaned lines too: a transcript that keeps the notes while the line hides them is not built. Which video was chosen on a page with several is not remembered across reloads. Keyed sources (OpenSubtitles, SubDL, Jimaku) were ranked only on recorded shapes; `sources.mjs` checks the ranking live with the owner's keys.
- Knowing words over time (section 46): every word of every watched line is now an exposure event, a few thousand per episode, so the `events` store grows several times faster than before; since wave 11 old exposures are folded into summaries in the background (section 65). In a cross-origin frame, focus cannot be seen, so a player in a frame counts while the tab is visible even if another window has focus. The forgetting stabilities, the 0.85 threshold, the 8/3 promotion thresholds and the sweep size are **Assumed** and not fitted to anyone's data. The weekly chart counts words known now by the week their latest change happened, so a word known, forgotten and known again moves to the later week. The reason after a quick look on a word seen often uses the engine's default threshold (8) to tell whether the quiet count restarted. The hidden test windows have no focus of their own (Firefox reports `document.hasFocus()` false), so `wave7-know.mjs` gives the video's tab the focus (Firefox through its parent process); that an everyday window in the foreground counts and a background window does not is taken from the standard, not watched. A word met in one session forgets more slowly than one never met (stability ×1.5), so the e2e moves the clock 400 days, not 200, to see a vocabulary-check word fade.
- Language details (section 47): tone sandhi is applied only to tokens that line up one syllable per character, and a third tone before a third tone across two longer words is left as written (the rule depends on phrasing the engine cannot see). 不是 resolves to CC-CEDICT's “bu4 shi5” entry, so its second syllable shows neutral. Japanese names are found in subtitle lines only, not in page lookups (Shift on a web page), and name-like pieces JMnedict lacks as a whole stay separate; given names written in kana are found only before a name suffix. “Film” still starts with “thin layer”: no openly licensed sense frequencies exist to reorder untagged senses. Pitch accent (LANG-34) is not built from Kanjium (no clear provenance); it came in section 66 from Wiktionary. The tone colours are ΔE 20 apart, not 40.
- Reviews at scale (section 48, W36):
  - Audio clips are still data URLs inside the database; only frames moved to files.
  - After the frame move, Firefox's reported storage went up (23.8 → 33.4 MB for 600 frames). The
    old text's pages stay in the database file until Firefox compacts it at its own idle time
    (**Assumed**, not observed). Chromium's figure barely moved, for the same reason (its LevelDB
    compacts lazily).
  - The page timings are measured from inside the page. In Firefox the measurement sometimes came
    after the content was already there, so those figures are upper bounds.
  - The icon shows the learned language only. The language picker in the toolbar popup does not
    yet show `dueCounts`.
  - Imports and restores do not say "cards changed", so the icon catches up at the next
    half-hourly count.
  - Leech thresholds (6, then every 4) and the park time (30 days) are **Assumed**.
  - Sibling control uses the line's text and, for Japanese and Chinese, Han characters only. It
    does not know words that share a reading or a stem.
  - Deleted cards stay in `mitaii-trash` for 7 days and are not in backups.
  - The forecast assumes every card is reviewed on its due day, ignoring the daily time budget, and
    it does not count reviews already done today.
- Reading ahead of playback (section 51, W39): only the video's tab in front was measured for timing; in a background tab or picture-in-picture the copy slows to what the page's timers allow (lines were still exact in a background tab in the hidden test window, picture-in-picture not checked). Lines can show up to about 0.17 s before they appear (a change is put halfway between two frames 0.2 s apart, and Chromium's drawn frame runs up to 2 frames ahead of its clock at 8×). On MSE sites it can only read as far as the site has buffered (YouTube kept 27–75 s). MSE in a worker and protected video are left to live reading. A page can see and fake the page-world bridge events (as with the Bilibili adapter's bridge): at worst it stops reading ahead or hands in wrong times for pictures the extension reads itself. The tee keeps up to 24 MB per video buffer for 30 s on every MSE page before the content script answers, 96 MB while reading ahead. Not checked: a whole real episode, seeking far on YouTube, an advert being read, several videos in one page.
- Watching tools (section 53, W44): a bookmark keeps no picture or sound (made into a card on the cards page, it has the line only); bookmarks are not in backups or the export yet. Listening misses are counted but nothing shows them yet. The easier-to-read font depends on what the system has installed. Shift-drag needs a mouse or pen with Shift (no touch way yet). A line read from the picture that changes its text while the panel is open still closes the panel (it is a different line then).
- The dictionary page (section 55, W45): (meaning search and leading wildcards in imported dictionaries: since W65, last sections.) Lookups made before version 0.2.2 are not in the history (their events hold no sentence). Firefox did not open the link-out tab from a scripted click in the test (a click with no user gesture); the address and the video's playing were checked, and Chromium opened the tab. The Esc order in the overlay and in page lookup (nested lookup first) is in the code but was run in a browser only on the dictionary page.
- The reader (section 56, W46): books and texts live in their own database `mitaii-reader` and are not in backups or the export yet. Cards from the reader keep the paragraph as `Scene.context`, but the review page does not show it yet, and a card's source address is the reader page of this browser profile (it opens nothing after a restore elsewhere). Vertical text scrolls only; there is no paged view. Furigana a book gives are used only for Japanese. HTML and Markdown files were read in unit tests; in the browsers only pasted text, a `.txt` file and EPUB books were opened. The 300 KB timing is from a hidden window on one machine.
- The reader, wave 10 (section 57, W52): since wave 10 the books are in backups and the export, and there is a paged view; the review page still does not show a card's paragraph (READ-22). The analysis of a whole text runs on the reader page while it is open (it goes on where it stopped the next time the text is opened), not in the background script. Readability can still pick the wrong part of an unusual page; the learner then gets the page's whole text. PDFs: scans are refused (no text recognition), multi-column pages come out in the order the file stores their text, and only generated horizontal PDFs were opened (no vertical Japanese PDF was tried). Reading aloud was checked in the browsers with a stand-in device voice, not a real one, and a built-in voice's word timing is an estimate. A downloaded backup file carries at most 300 MB of books (the export carries all). That Firefox keeps the right-click items when its event page is restarted is **Assumed** (they are made again at every browser start).
- Manga (section 58, W48): pictures are not in backups (“Save the library” writes them as files, docs/manga-ocr.md 10.5); the page is read from pictures only through W49's module (Japanese only); sound effects and side text are treated like bubbles when a source gives them; the strip view loads text for the pages near the screen only, so bubble keys there move through those pages.
- Reviews, wave 10 (section 59, W50): the optimiser's thresholds (400 reviews, monthly) and every threshold for listening (14 days), gaps by ear and production (21 days) and retiring (180 days, 12 meetings in 3 sessions) are **Assumed**. Typed answers are browser-checked in German only. The voice fallback for book and manga cards is not browser-checked (no voice in the test profile). Pattern cards depend on the engine's words: 他把门关了 reads 把门 as one word, so 把 is not found there. Retiring, pattern cards and the level starter deck are unit-tested but not yet browser-checked. Starter cards have no example sentences (SRS-32). The silent exposure nudge (SRS-17) is not built; its setting is reserved in `ReviewSettings` but not shown.
- Reading manga pages (section 61, W49): Japanese text comes out at 6.2 % character errors on the synthetic vertical pages; manga-ocr read the same bubbles at 0.1 % given their boxes but is 117 MB more and is not used (owner decision, docs/manga-ocr.md). About half of the furigana readings are found, small kana in them are often read as large ones. On real lettering (Pepper&Carrot) hand-drawn sound effects, signs and notes are mostly not found, and two bubbles side by side can be joined into one block. One thread only (extension pages are not cross-origin isolated); WebGPU not tried; the worker's memory was not measured.
- The subtitle toolbox (section 62, W53): a fix is found again by its line's start time and text, so it does not carry to another file of the same episode whose times differ by more than 20 ms (the manager counts it as missing). A split falls at the playhead only when the video is paused inside the line; otherwise the time is shared by characters. The difficulty map counts the words the overlay shows as unknown, so it is empty until the lines are analysed and changes as words are learned. Skipping silences goes by the subtitle lines: speech without subtitles is skipped as quiet. In mitaii's fullscreen of a bare video, a site's own controls drawn outside the video are left behind. The protected-video note was tried with ClearKey on a local page, not on a real Widevine site; the address time formats of Vimeo, Dailymotion, Twitch, Niconico and the Internet Archive were not tried on those sites; the machine-made tag and shading were not checked in a browser on a real automatic YouTube track.
- Manga, wave 11 (section 65, W59): manga-ocr reads one block at a time on one thread, about 1.2 s a bubble on top of the page reader; its decoder has no key-value cache (MANGA-21). Furigana right next to a bubble's outline: a third of the readings are still not right (docs/manga-ocr.md 10.1). A scanned PDF takes the learned language. Pictures are still not in backups (MANGA-17, MANGA-20).
- German, Japanese and Chinese in depth (section 66, W57): pitch accent covers 15 % of the Japanese
  pack and 59 % of the 5,000 most frequent words (what Wiktionary has; reading it again needs
  `mitaii-pack fetch-pitch`, about 40 minutes). The tagger is rules, measured on lines written with
  them (not a held-out set); it cannot split what the tokeniser joins (一日中, 四月一日) and covers
  only the homographs and polyphonic characters it names. Furigana decide a reading in the reader
  and, since W61 (section 71), in subtitles (LANG-64). Chinese stroke
  order is under the Arphic Public License (owner decision pending, docs/data-licences.md). Word
  spacing is measured per line, so two lines next to each other can have different gaps; its 60 % and
  90 % thresholds are Assumed. `learnability` is exported but not yet used by W51's value score or
  W55's lists.


### 67. More languages: packs from Wiktionary, normalisation, scripts without spaces, right to left, romanisation, switching (W56)

**Packs for any language (LANG-03).** `crates/mitaii-pack/src/wiktionary.rs` builds a pack in the
existing format from the English Wiktionary as kaikki.org extracts it, for any language kaikki.org
has; `WIKI_LANGUAGES` lists the ones built and checked (Spanish, French, Russian, Korean, Arabic,
Thai) and others ready to build with one command (Italian, Portuguese, Ukrainian, Polish, Hebrew,
Persian, Greek, Turkish, Vietnamese). `mitaii-pack es fr ru ko ar th` builds them; they are not in
the default build (`mitaii-pack` alone still builds German, Japanese and Chinese). The gzipped
kaikki.org file is read while it downloads, straight from `curl`, so nothing is written to disk
(a copy in `data/raw/kaikki-<lang>.jsonl.gz` is read instead when present). From each entry:

- senses (the last, most specific gloss of each, with usage tags), everyday senses first;
- the **inflection index**: every table form with a grammatical tag (case, number, person, tense,
  mood, definiteness, comparison) is a key of its word. Forms that are other words (diminutives,
  relational adjectives, the other aspect of a Russian verb, a feminine noun, hanja) are not.
  Pronouns and articles keep only forms with a page of their own, since their tables list a whole
  paradigm. Pages that only say "inflection of X" or "alternative/obsolete spelling of X" become keys
  of X; old and alternative spellings listed among the forms too;
- the written form with its marks (Russian stress, Arabic vowels) as another written form, the IPA
  as the reading, Wiktionary's romanisation (Arabic, Thai, Persian, Hebrew) as the `roman` fact,
  and the Commons recordings;
- a frequency rank from wordfreq: the large list for Spanish, French, Russian, Arabic; only the
  small list exists for Korean (fewer words ranked); none for Thai (W62: ranked by the
  Thai National Corpus since wave 12, section 73).

Every key is stored under the language's normalised form (`normalize::key`), which is what the
analyser looks text up under. The tier these packs give is **Good**: the engine's single source of
truth (`language_info`) says so for any generic-analyser language with a pack.

**Normalisation (LANG-15).** `crates/mitaii-core/src/lang/normalize.rs`, used by the pack builder
and by the generic analyser alike (exact text, then lower case, then this key). It folds case
(Turkish and Azerbaijani dotted and dotless i), width forms, ligatures and presentation forms
(NFKC on those characters only: on the whole text it would break Thai ำ apart), composes accents
typed separately and Korean letters typed one by one into syllables, drops Arabic short vowels,
shadda, tanween and tatweel, Hebrew points, Russian stress marks, folds Russian ё to е and the
hamza seats of alif, and gives Persian, Urdu and Arabic each their own yeh and kaf. It keeps what
changes a word: Latin, Greek and Vietnamese accents, Thai tone marks. Offsets never change: the key
is only used to look up.

**Attached particles.** The generic analyser knows a little about where a word's attached pieces
end: Korean particles, Arabic and Hebrew prefixes and pronoun endings (ة written ت before a
pronoun), Persian plural and indefinite endings, Spanish and Italian pronouns after a verb
("dámelo" → dar, with the accent the pronoun added taken off). A piece comes off only when what is
left is a word the dictionary has; the panel shows the word and what was attached.

**Scripts without spaces (LANG-08).** With a pack, a run of Thai, Lao, Khmer, Burmese or Tibetan is
split by the pack's words: of all the ways to cut the run into dictionary words and unknown
letters, the one with the fewest unknown letters, then the fewest words (maximal matching), never
cutting a grapheme cluster, never ending a word on a Thai or Lao vowel written before its
consonant, nor starting one on a sign that belongs to the syllable before; Tibetan cuts only at a
tsheg. Without a pack, the background splits with the browser's own `Intl.Segmenter`, since
Unicode's rules alone cut Thai between every letter. Measured on 20 hand-split Thai sentences
(scripts kept in `target/wave11/w56/thai-*`, not in the repository): the browser's segmenter (ICU 78,
Node 26) finds boundaries with precision 0.875 and recall 0.986 (F1 0.927, 9 of 20 sentences exactly
right) in 9.7 µs per line; the pack's words with precision 0.942 and recall 0.915 (F1 0.929, 10 of 20)
in 249 µs per line for the whole analysis (split, lookup, keys, romanisation; the split alone is not
timed apart). The segmenter cuts words the dictionary has whole (ภาษา|ไทย, พรุ่ง|นี้, น้อง|สาว); the
pack keeps phrases Wiktionary lists as one word (ไปเที่ยว, ทำอาหาร, รถติด), each of which then has
its own entry. Chosen: the pack's words when there is a pack (every
piece is then a word the dictionary explains, and compounds the dictionary lists stay whole), the
browser's segmenter when there is none.

**Right to left (LANG-07).** The overlay's line and the reader's text get `dir="rtl"` for Arabic,
Hebrew, Persian, Urdu, Pashto, Sindhi, Uyghur, Kurdish (Sorani), Yiddish and Dhivehi
(`lib/overlay/direction.ts`, mirroring `right_to_left` in `generic.rs`; a script subtag decides
first). The browser's bidirectional algorithm then places numbers and Latin words inside the line.
The word cursor keys follow the screen: `[` moves left and `]` right, so in a right-to-left line
`]` goes to the previous word in reading order (`cursorStep`). The popup is centred on the word,
which needs no change for either direction. Parts of an Arabic word are drawn without a gap, so
its letters stay joined.

**Romanisation (LANG-11).** `crates/mitaii-core/src/lang/romanize.rs` gives each word of a line in
a non-Latin script its romanisation (`Token.roman`). Scripts that spell their sounds are romanised
from the letters, each by its country's standard: BGN/PCGN for Russian and Belarusian, the 2010
national system for Ukrainian, the 2009 Streamlined System for Bulgarian, Serbian's own Latin
alphabet, Macedonia's 2008 system, ELOT 743 for Greek, the Revised Romanization of Korean (with
its main sound changes: 한국어 hangugeo, 신라 silla, 좋다 jota), Georgia's 2002 system. Russian
takes the stress from the dictionary's marked form when the word is its headword (Сло́во → Slóvo).
Scripts whose spelling does not say how a word sounds (Arabic and Hebrew without vowels, Thai, the
scripts of India) take Wiktionary's romanisation of the word, only for the word itself: an
inflected form sounds different, and nothing is better than something wrong. It is drawn like
furigana, over words not known yet while readings are on (`romanOver`), so it fades as the
learner learns; in the overlay and in the reader. Without a pack, romanisation from letters still
works (`splitWordsIn`).

**Several languages (LANG-12).** Knowledge, cards and stats were already per language. New:
`lib/language-switch.ts` keeps "your languages" (switched to before, or with cards due), most
recent first. The toolbar popup lists them in its header with what is due in each (section 68), and
`Alt+Shift+L` (`switch-language` command) moves to the next. The popup also looks at what is on
screen (the shown subtitle track's language, or its lines guessed, else the browser's
`tabs.detectLanguage` of the page) and, when it is another language mitaii offers and not the
learner's own, says "This looks like Spanish. Switch?"; "Not now" is remembered for that tab.
`language-guess.ts` now tells Thai, Lao, Khmer, Burmese, Tibetan, Greek, Georgian, Armenian,
Hebrew and Korean by script, Arabic from Persian and Urdu by their own letters, Ukrainian, Serbian,
Macedonian and Belarusian by theirs, Russian from Bulgarian by common words, and more
Latin-script languages by common words.

**Twenty more languages in the choice.** `LANGUAGES` (protocol.ts) lists 23; the welcome page and
the popup show each with its tier ("Spanish · Good support once downloaded"). Places that assumed
three languages degrade: level presets exist for the Wiktionary languages with a frequency list
(CEFR at German's rough sizes, TOPIK for Korean, both Assumed) and are hidden for the others;
per-language settings offer everything to a language they know nothing about.

**Packs built (2026-12-20, this machine, sources streamed, inside the build lock).** Entries, size of
the pack folder, share with a frequency rank, build time: Spanish 100 054, 8.2 MB, 63 %, 7.5 s;
French 80 875, 9.9 MB, 64 %, 8.4 s; Russian 54 311, 9.1 MB, 82 %, 11.1 s; Korean 33 459, 3.5 MB,
38 %, 3.1 s; Arabic 22 418, 4.2 MB, 89 %, 11.2 s; Thai 19 123, 2.6 MB, none, 0.4 s (build times
after the download, which took up to 40 s). Not published: `mitaii-pack release es fr ru ko ar th`
prepares them.

**Tested**: Rust tests for the kaikki parser on hand-written samples (senses, forms, the inflection
index, Arabic and Thai marks, wordfreq spelling), normalisation, segmentation of Thai, Lao, Khmer and
Tibetan, attached particles and romanisation (`cargo test -p mitaii-core -p mitaii-pack`); unit
tests for direction, the cursor step, romanisation shown or not, language detection, the offer, the
switch and the level presets (`test/w56-langs.test.ts`); `packages/e2e/wave11-langs.mjs` in Chromium
159 and Firefox 162 (Spanish lookups through the inflection index and attached pronouns, an Arabic line
right to left with a number and a Latin name, its lookup and the cursor keys, a Thai line split into
words, Russian romanisation that goes once the word is known, the switch offer, "Your languages" and
the tiers in the list; the same Arabic in the reader page, right to left with its cursor keys and
romanisation, its title in the right order). **Documented**: the romanisation standards
(docs/data-licences.md), the kaikki.org and wordfreq licences. **Assumed**: the CEFR and TOPIK level
sizes; Hebrew, Persian and Urdu behave like Arabic (same `dir`, no packs built to try them).

### 68. The toolbar popup: the page first, tiles by use, one search (UX-08, UX-14)

**Why.** Every wave added a full-width button to the popup, used or not. It had become a tall list in
which the thing the learner came for was rarely first. The popup now answers, in this order: what can
I do on this page, what is due, and where do I want to go.

- **Parts** (`entrypoints/popup/`): the header (language, settings), `PageCard` (the page in the tab),
  the two switches people change while watching, reviews (a button only when cards are due), at most
  one suggestion (`Notices.tsx`), the search (`Palette.tsx`) and the page tiles (`Places.tsx`).
- **One action per page.** `site.ts` looks at the tab's frames and decides what the card offers: turn
  mitaii on here, the subtitles of this video, or “Read this page”. Rare actions are in the card's
  “…” menu and in the search.
- **Order by use** (`lib/places.ts`). Each time a page is opened from the popup its score grows by
  one; scores halve every 14 days. Three tiles are in front, the rest behind More. The order is
  stable: a page comes to the front only with 1.3 times the score of the least used front tile (and
  not for a single opening), and takes exactly that tile's place; the others do not move. The scores are kept in `storage.local` (`popup:usage`), never sent, and the
  default order is used when storage fails. The half-life and the margin are **Assumed** values.
- **Search.** The popup searches pages and actions at once and asks the background for dictionary
  words (`dict:search`). Settings come from `entrypoints/options/search/sections.ts`, the index the
  settings page uses itself; it holds no components, so the popup does not load the settings page.
- **Links to a setting**: `options.html#<section>/<setting>` opens the tab and marks the row.

### 69. Watching, wave 12: signs, speakers, sync by listening, dubbed sound, getting ready, accounts, players (W63)

**Lines that are not the spoken line (SUB-23).** The engine gives a cue of a styled file a `role` (`sign`,
`song`) and a `place` (alignment, or the point `\pos` names, as shares of the picture), from the style's
alignment, its name and the override tags; karaoke times become `words`. `lib/overlay/aside.ts` splits
them off before anything else sees the lines, so they are never analysed as speech, counted or skipped to.
`SignsLayer` draws them inside the picture (not the video's box: bars at the sides are left out) and moves
one that would cover the line. A file of nothing but songs keeps them as its lines. `LineTimes` finds every
line playing at a moment; lines sharing 400 ms or more are shown together, the one that started last as
the main line and up to two others above or below it in the file's order. Pointing at a word of another
line makes that line the main one while it plays.

**Times inside a line (ACQ-09).** `lib/overlay/spoken.ts` maps the track's timed words onto the text. The
word being said is marked when asked for (off by default), always in a song that is the line. Card sound
and clips end with the last word, since an automatic caption stays up until the next one comes.

**Do these subtitles fit? (ACQ-22, ACQ-23)** Two ways, the first that applies:

1. *The site has a track of its own, in any language*: compared at once with `align` (section 62 and
   before), fixed only when convincing.
2. *It has none*: `lib/watch/sync.ts` listens while the video plays. It takes the sound of the last
   seconds from the buffer card sound comes from, the engine's small voice detector finds the speech, and
   `checkHeard` (`crates/mitaii-core/src/subtitles/heard.rs`) asks at which single offset, and at which of
   three frame-rate ratios, the lines fall on the speech and the gaps on the silence. The measure is the
   correlation of "a line is up" and "someone speaks" over the time heard; it acts only with 30 s of
   speech, 12 lines, a correlation of 0.5 and no other offset within 0.2 of it.

A fix is announced ("2.3 s late; fixed") with Undo, remembered with the file, and undoing it stops the
listening. After a first good answer only the last minutes are compared, so a file for another cut is
noticed at the cut and only the lines from there on move. A gap of up to 15 % in a stretch of sound (a busy
computer) counts as silence; a stretch with more missing is left out. Firefox reports the video's position
unevenly, which cuts the sound into bits of a tenth of a second at double speed; `lib/watch/unbroken.ts` joins
them again before the detector hears them. `session:state` says how much was heard. After about eight minutes without any fit it says
once that the file seems to be for something else. Nothing is recorded or sent, and playback is not touched.
Protected video, and cross-site video without CORS, cannot be heard.

*Measured on made-up tracks* (speech and lines with uneven gaps; 1,000 files for something else, 200 right
ones for each of four shifts, and the PAL ratio):

| Heard | Right files fixed | Off by more than 400 ms | Wrong files "fixed" |
|---|---|---|---|
| 1 min | 8 of 200 | 0 | 0 of 1,000 |
| 1.5 min | about 147 of 200 | 0 (worst 153 ms) | 2 of 1,000 |
| 2 min | 197 of 200 | 0 | 0 of 1,000 |
| 3 min and more | 200 of 200 | 0 | 0 of 1,000 |

After eight minutes 191 of 200 files for something else were called that, and none of 200 right ones. The
numbers are for made-up timing, not for films: music and noise under speech make the detector worse, which
delays an answer. In the browsers the check hears real (synthesised) speech.

**Dubbed sound (ACQ-14).** A dub is spoken at the times of the original, so listening cannot tell it from
the original; the names of the sound tracks can. `lib/watch/dubbed.ts` knows two cases, each noted once per
title: the video plays in another language although it has sound in the one being learned, and the sound is
a dub while the subtitles are a separate translation (closed captions and automatic captions are written
from the sound, so they are fine, and offered). Sound tracks are read from YouTube's player response and
from Video.js; other sites get no note.

**The map on the site's bar (SUB-82).** `lib/overlay/site-bar.ts` puts the strip of section 62 inside the
progress bar of YouTube, Video.js or Plyr: three pixels, no clicks, gone with the setting and in adverts.
It is drawn only when it says something (`telling`): at least a sixth of the lines have to be clearly easier
than the hardest, since to a beginner nearly every line is hard and the bar would only show where people talk. The strip
above the line stays, for the players whose bar is not known.

**Listen-first by kind (SUB-79).** Songs (by role, style name or ♪) and sounds show at once while speech is
held back; the translation is held with its line, or not ("hold the translation too"). A song shown at once
does not count as heard before it was read.

**Getting ready (DISC-03).** `lib/overlay/ready-offer.ts`: at the start of a video of four minutes or more
with five or more new words, in the first half minute, while it waits or until its first line. It never pauses and never takes the
keyboard. Accepting pauses the video (asked for), opens the priming of section 64 on this video's lines and
goes on at the return if it was playing. Declining for a series is kept per title.

**The video chosen (SUB-68).** `lib/adapters/video-memory.ts` keeps a description of the video chosen on a
page with several (file, id, poster, length, surrounding elements, heading, place) and takes the best match
on the next visit only when it clearly beats the second; otherwise the usual choice applies.

**A site that stopped (PLAT-12).** `lib/watch/site-health.ts` keeps, per site, whether its last twelve titles
came with subtitles (no titles, only a short hash to recognise a reload). After two misses in a row on a site
where at least four fifths had them, one note a day at most: "Probably our fault, not yours", with what to
try. A YouTube video without captions does not count; only listed ones that fail to load do.

**Players with their own lists (SUB-75).** `lib/players.ts` asks Video.js (which takes the page's `<track>`s
away) and ArtPlayer (one file at a time; the other languages are in the page's menu,
which gives names and no codes: `namedLanguage` knows a language's name in its own words, English and German).
Plyr leaves its captions
in the browser's own tracks, and hls.js and Shaka read theirs from a manifest mitaii reads as well, so they need
no adapter. Bitmovin is commercial and its instances cannot be found from a page: not built.

**The OpenSubtitles account (ACQ-25)** and what is left of the day: docs/subtitle-sources.md, "Policy".

### 70. Reviews, listening and progress, wave 12 (W64)

**Example sentences for starter cards (SRS-32).** `scripts/examples.ts` picks short Tatoeba sentences for the
common words of a pack, marks the word with the engine's own analysis, and writes `examples.json` (sentences
and English), `examples-<language>.json` (other meaning languages) and `examples.audio` (recordings that may be
passed on). The release step lists them as *extras* of a pack, so older versions of mitaii neither download nor
count them. `lib/packs/extras.ts` fetches them when a starter deck is made and keeps them with the pack; when
there are none, the cards hold the word alone as before. The author is on the card (`Scene.credit`). The files
name words by their item keys: **make them again whenever a pack is rebuilt.**

**Questions.** *Dictation* (SRS-33, opt-in) is a kind of question from the day the ear questions start; the
suggested answer follows the card's own word, and the line's other words count as caught or missed by ear once.
*Guess first* (DICT-13, opt-in) takes its wrong choices from words of the same part of speech and frequency
whose meanings share no word with the right one; it is offered in reviews and in Study mode, never in Watch mode.

**By ear (KNOW-27, LISTEN-02).** A title's by-ear share is the rule of the engine's `title_scores` on the
corpus index's counts (`lib/library/by-ear.ts`), always worded as an estimate. Words missed at least twice are
on the progress page; their lines are practised in the library's drills (`#drills=missed`), those with their own
sound first, then lines a computer voice reads.

**Measures of a title**, all from the corpus index, which now keeps the lines' times:

| What | Rule | Status |
|---|---|---|
| Speed (LISTEN-07, `pace.ts`) | median words (characters for ja, zh, th) a minute over 20 lines or more; fast or slow is 15 % off the learner's own other titles, three at least; a comfortable but fast title is labelled a stretch | thresholds **Assumed** |
| Ready (DISC-15, `nearness.ts`) | unknown words, most frequent in the title first, until 95 % of its running words are known | 95 % **Documented** (Webb & Rodgers 2009) |
| Understood now (DISC-11) | lines of a video watched again whose words are all known now and were not at the first watching | needs the two watchings in the log |
| Level (DISC-16, `level.ts`) | known words against the usual size of each CEFR, JLPT, HSK or TOPIK level | sizes mostly **Assumed**, said on the page |

There is no table of "normal" speeds: subtitle times include pauses, so every title would look slow.

**Listening.** *Condensed audio* (LISTEN-04, `lib/local-video/condense*.ts`): for a video file opened in the
player, the subtitle lines with a little room around them, neighbours joined and pauses of 0.4 s between; the
sound is read in the browser (up to 90 minutes and 1.5 GB), encoded as Ogg Opus where the browser can and WAV
otherwise, and saved with its lines as subtitles. Streaming sites are left out, as their sound cannot be read. *Picture off* (LISTEN-08) hides the picture and the line; the reveal key shows the line being said. *Say it after*
(LISTEN-05, `lib/library/recorder.ts`): the recording lives in the page's memory only and goes with the next
one; saving it is the only way to keep it.

**A sentence of one's own (OUT-01).** At the end of a session one closed line offers up to three words
remembered in it, shaky ones first. With AI help on, `ai:checkSentence` sends the word, its short meaning and the
sentence through the same limits as every request (`lib/ai/sentence.ts`); the answer is labelled AI. When it says
the word was used well, that counts as one plain meeting with the word (`exposure`), once per word and session.
It is not a review answer and never makes a word known by itself. Without AI help only the word's presence is
checked, and nothing is counted.

**Calm pages.** The review page's footer keeps Undo and Edit; the rest is under "More" with its keys unchanged,
and trimming the sound is behind "Adjust the sound". The library's filters, forms and per-title actions, and the
progress page's forms, are one step away.

### 71. Japanese and Chinese in depth, wave 12 (W61)

**Which reading (LANG-59).** `lang/zh_poly.rs` holds a small table for each of 317 characters with several
readings: log-linear weights for the characters and words beside it, learned when the pack is built
(`mitaii-pack/src/polyphones.rs`) from CPP's training part, Wiktionary's examples with pinyin and Tatoeba's checked
pinyin, always in the same order, so the same sources give the same pack. The table travels in the pack; an engine
without it, or an older pack, falls back to the rules of section 66. The hand-written rules come first only where
grammar decides (得, 地, 了, 着, 还, 长, 只 …). Measured on 167 marked characters written down **before** the work and
not changed since (`tests/tagger/zh-polyphones.txt`): 80 % with the old rules, 87 % with the tables.

**Written another way (LANG-41, LANG-39).** `lang/ja_normal.rs` finds the plain word behind half-width kana, old
kana and characters, repeat marks (々, ゝ), drawn-out speech (すっごーい), rough speech (うるせえ, やべえ) and stammering
(だ、だめ). The line's text and the token's offsets never change; the token carries `written { kind, word }`, its
item is the plain word's, and the popup says so. A spelling the dictionary lists itself wins. For Chinese the same
field says "said twice" (看看, 高高兴兴), "or not" (能不能) and "with 儿" (哪儿), each counted as the plain word:
**their item keys moved from the doubled form to the plain word.**

**Joined words.** `lang/zh_words.rs` joins verb and object that stand apart (洗了个澡 is 洗澡) as one expression;
`lang/ja_joins.rs` joins what the tokenizer cut (おにいちゃん, 二人, set phrases). Numbers with a counter are joined
only when the reading is not that of the pieces.

**Register and region (LANG-39, LANG-14).** The tag sits on the meaning it belongs to: JMdict's own marks and
dialects, and CC-CEDICT's bracketed labels ("(coll.)", "(Tw)", "(literary)"), which `register.rs` moves out of the
meaning's text; "Taiwan pr." becomes the fact `twReading`. `lib/lang-details/cjk.ts` draws the notes and holds the
plain verbs behind keigo (召し上がる: 食べる・飲む), which JMdict does not name. mitaii 0.2.1 shows an unknown tag as its
short code and ignores the fact, so new packs work there.

**Readings from the file (LANG-64).** `subtitles/ruby.rs`: ruby in WebVTT and TTML, furigana lines of ASS, and
`漢字(かんじ)`. The cue keeps the characters and a list `ruby` of base and reading, as text rather than places, because
lines are still cleaned, split and joined; `lib/lang-details/ruby.ts` finds them again in order and passes them to
`analyzeWithReadings`. In brackets only hiragana behind kanji counts, never a noise or a name. ASS furigana are used
when there are as many as groups of kanji in the line; otherwise they are dropped, not guessed. Cues the browser
parsed itself (a page's own `<track>`, a local video) go through `cueLine()` in the same TypeScript file.

**Look-alikes (DICT-23)** are computed from the stroke data when the pack is built (`lookalikes.rs`): strokes in
writing order running nearly the same way, at most one more or less. They are in the stroke files (`l`).

**Writing (SRS-19).** `lib/lang-details/writing.ts` compares a drawn line with the printed stroke: ends, direction,
bends and place, forgiving about size and position; its tolerances are **Assumed**. Two misses show the stroke.
`WritingPractice` calls `onDone({ strokes, misses, shown })`, all a review card would need. "Show this stroke" steps
through with the keyboard and says where each stroke starts and goes.

**Tones and pitch (LANG-58, LISTEN-06).** `lib/library/tone-words.ts` lists words with recordings of people on
Wikimedia Commons (Lingua Libre; CC0, CC BY, CC BY-SA). They are not bundled: they play from Commons, only when word
recordings are allowed online, with the speaker and licence shown. Otherwise an installed voice speaks and the page
says so. Words with devoiced vowels, several accents, or no accent of their own (particles) are left out. Patterns
the learner gets wrong come up more often; the counts are in `toneDrill` in the browser's storage.

**Spacing (LANG-54, LANG-40).** `followWordSpacing` keeps an open reader or manga page in step with the setting;
before, bubbles drawn before the setting was read kept gaps although "Never" was chosen. Japanese in kana alone (8
kana or more, no kanji) keeps the full gap on "Fade as you learn" however much is known.

### 72. Reading, pictures and dictionary search, wave 12 (W65)

Manga, scans, screenshots, CBR and "Save the library" are in docs/manga-ocr.md, section 10.

**Searching imported dictionaries (DICT-18, DICT-32).** An import now also writes one index record per dictionary
(`lib/dictionaries/word-index.ts`): the words of its meanings, sorted, with the rows they are in, and every
headword with its reading as one text. Meaning search and patterns that start with a wildcard read that record
instead of every row; a dictionary imported before gets its index at its first search. A made-up dictionary of
400,000 rows has an 18 MB index and answers a meaning in 1–67 ms. The language pack answers leading wildcards by
scanning its word list as one text instead of walking the automaton: on the Japanese pack, native, `*食べる`
358 → 7.9 ms, `*語` 284 → 5.7 ms, `*たべ*` 297 → 11.7 ms.

**AI help for a chapter or a volume (AI-17).** `lib/ai/text-senses.ts` cuts paragraphs and bubbles into sentences
and hands them to the same batch as a video's lines (estimate, spending limit, Stop, cache). While someone reads,
nothing is asked: a word takes its meaning from the answers kept on the device (`cachedOnly`) or shows the
dictionary alone.

**A translation beside the text (READ-14).** `lib/reader/parallel.ts` matches the learner's own copy of a
translation chapter by chapter, then paragraph by paragraph, by length (Gale & Church 1993) and by what stays the
same in both: numbers, names, headings, questions, quoted speech. 2,000 paragraphs take under 2 s. Or each
paragraph is translated by the AI service, after the same estimate. It stands blurred beside or under each
paragraph and shows when pointed at or with W. It is kept as files of the book, so backups carry it, and it is
marked `data-parallel`, which the word analysis and the paragraph numbering pass over.

**A Chinese book's own readings (READ-23).** `<ruby>` with pinyin or zhuyin is read character by character and
chooses the entry with that reading, as furigana does. The word's item stays its written form: 行 is one item
however it is read.

**Web addresses (READ-26, READ-17, READ-15).** Everything goes through `lib/reader/fetch-page.ts`: one page per
thing asked for, with the browser's permission for that one site asked in the click that needs it, never at
install. A link's right-click menu and the paste box open the article an address leads to. A chapter page of
Syosetu, Kakuyomu or Chinese Wikisource becomes a chapter of its novel (`lib/reader/novel.ts`); the next one is
fetched only by "Get the next chapter". Feeds (`lib/reader/feeds.ts`: RSS 2.0, RSS 1.0, Atom, or the feed a site's
page names) are fetched only when added or by "Look for new articles". Articles are ordered by the share of known
words in their title and preview, by the same count as a book's; under 12 words nothing is claimed, and the page
says that the share comes from the preview.

**Taking things along (READ-25, DICT-33).** Highlights and notes go out as Markdown or CSV, or as sentence cards:
one card per sentence, its highlights marked, its notes on the back. The lookup history goes out as CSV, into
backups, and into word cards for several chosen lookups at once: one card per word, with the sentence and moment
of its newest lookup. Every such group of cards has one Undo.

### 73. Spanish, French, Russian, Korean, Arabic and Thai in depth, wave 12 (W62)

**Where the knowledge lives.** The packs of the six languages have a sixth part after the five old sections: the
grammar (`crates/mitaii-core/src/grammar.rs`; written by `mitaii-pack/src/{forms,word_facts,usage}.rs`). It holds
inflection tables shared by all words that inflect alike, facts per word (gender, aspect and partner, root, hanja,
classifier, compound parts) and usage counts. Its length stands in a header field that was reserved before, so
engine 0.2.1 reads a new pack and passes over the grammar, and the new engine reads an old pack as one without.
Both were run on the hand-checked sentences: old packs with the new engine score higher than before (table below),
new packs with the old engine score the same or slightly higher (Korean 72.5 % for 70.6 %).

**Choosing a reading.** `lang/deep.rs` asks the language's module (`lang/{es,fr,ru,ko,ar,th}.rs`) for every way to
read each word, with a cost; `lang/context.rs` picks the cheapest path through the line (Viterbi) from the usage
shares and the table of parts of speech. Each reading carries what form it is as a code ("impf.sbj.1s",
"gen.sg", "past+formal"), never as text: the extension says it in the learner's language
(`packages/extension/lib/lang-details/grammar.ts`, strings in `lib/i18n/*/grammar.ts`).

- **Spanish, French:** pronouns split off verbs (dámelo, donne-le-moi), elided words on their own (l’ + école),
  phrases whose verb is inflected (je m’en vais: s’en aller).
- **Russian:** cases that look alike are all listed; stress and ё from the tables.
- **Korean:** endings and particles are undone by rule, irregular stems included. The item is the dictionary form.
- **Arabic:** و ف ب ل ك س ال أ before a word and pronouns after it are cut off when the rest is in the dictionary;
  vowels come from the tables, and the romanisation is made from the vowelled form.
- **Thai:** the cut with the most likely words (counts of the Thai National Corpus) wins. Syllables and tones come
  from Wiktionary's Paiboon spelling; for words without one a speller speaks only where its rules are certain.

**In the line.** `Token.marked` is the word with stress or vowels, shown while the word is not known
(`overlayWords.wordMarks`, on by default); `Token.tones` of Thai has one number per syllable and uses the four Chinese
tone colours: high as the first tone, rising as the second, low as the third, falling as the fourth. The marks are not in the
line's own text, so the pointer's place is counted without them (`plainOffset`).

**Meanings.** Wiktionary nests narrow meanings under general ones. The builder used to keep the narrow ones only, so
كتب began with "to draw (figures)"; for these six languages the general meaning is now a sense of its own in front, unless
it is a heading or a note (`general_meaning` in `wiktionary.rs`). A meaning too long for the quick popup loses what stands
in brackets before it is cut.

**Measured (Tested, 2026-12-22).** 100 Tatoeba sentences per language, checked by hand by W62; right means the right
word and part of speech, for Thai the right cuts. The key was written before the rules, but with the old engine's
output in view, and the errors were read while the rules were improved: this is not a held-out measure.

| | wave 11 | old pack, new engine | wave 12 | pack before | now |
|---|---|---|---|---|---|
| es | 86.6 % | 89.0 % | 97.2 % | 8.6 MB | 12.6 MB |
| fr | 77.6 % | 87.4 % | 97.9 % | 10.3 MB | 14.1 MB |
| ru | 89.9 % | 96.0 % | 98.6 % | 9.5 MB | 12.8 MB |
| ko | 70.6 % | 84.9 % | 92.7 % | 3.6 MB | 4.1 MB |
| ar | 80.5 % | 88.2 % | 94.3 % | 4.4 MB | 8.0 MB |
| th | 96.8 % | 96.8 % | 97.7 % | 2.7 MB | 3.4 MB |

The Arabic romanisation equals Wiktionary's for 39,376 of 40,000 table forms (98.4 %). The Thai speller speaks for
7,030 of 20,926 words and agrees for 6,786 (96.5 %).

**Load (Tested, 2026-12-22, busy machine).** From a stopped engine to the first line read: 37–186 ms in Firefox, 41–90 ms
in Chromium (Spanish 71/81, French 130/86, Russian 103/68, Korean 37/42, Arabic 186/90, Thai 62/41). The browser's
memory grew by 2–25 MB per dictionary; two of the twelve readings fell instead, because the browser freed other memory at
that moment, so take it as a rough size. In Node, old and new packs differ by 1–4 MB.

**Korean analyser.** lindera's ko-dic is Apache-2.0 but 19.9 MB zipped and 85.6 MB unpacked, against a 4.1 MB pack, so
own rules were chosen on size. Its accuracy was not measured.

**Regression set (ENG-12).** `crates/mitaii-core/tests/regression.rs` runs 300 Tatoeba sentences for each of the nine
languages through the packs and compares them with the analysis recorded last; more than 2 % changed words fail the
test. The hand-checked sentences are run too, and their score may not fall. A third test asks that
the words of Russian, Korean, Arabic and Thai keep their romanisation, marks and tones. Rebuilding a pack or changing a rule on
purpose: read the printed differences, then record again (the command is at the top of the file).

**No line may stop the engine.** Captions are cut anywhere, and a line that ended in a preposition ("Кто за?") once
crashed the Russian rules. 152,846 Tatoeba sentences of the six languages were run whole and in three cut-off
versions each (571,384 lines) without a crash. The regression test cuts every
third of its sentences at each word and runs the pieces, for all nine languages.

**Still missing.** Spoken Arabic dialects; which case a Russian form is where several look alike; Korean words with
several meanings (들어: 듣다 or 들다); names in Thai; stress and vowel marks in the reader.

### 74. German in depth, wave 12 (W60)

**Words written alike (KNOW-15).** The pack builder keeps two Wiktionary blocks apart when they are two words
for a learner: nouns with another gender or plural and no meaning in common, verbs with another past
(`german_words.rs`, `Signature::same_word`). The commoner one keeps the plain key, so nothing changes for most
words; the others carry what sets them apart: `See|noun|f`, `Bank|noun|f:Bänke`, `umfahren|verb|fuhr um`. Which
is the main one is counted from Tatoeba and written down for the common ones in
`data/german-homographs.tsv`, so that a key never changes hands between two builds.

`lang/de_context.rs` says which is meant in a line: the article, the adjective's ending, the preposition's case,
the number, the verb's form, and whether a prefix stands apart. What they cannot tell is said
(`homograph: 'unsure'` on the token), the panel shows it, and the sense key steps from one word's meanings to the other's.

*Moving what was saved.* When a new German pack is loaded, `lib/knowledge/homographs.ts` goes once through the
records whose key may have changed (`wordMoves` keeps which pack was done). A card goes to the word whose meanings
hold the card's, else to the word its sentence means when the line tells; `splitItem` moves the card, its events, notes and ear
reviews and replays both items. Meetings and lookups without a card stay with the main word: nothing says which
one was met.

**First meanings (DICT-28).** For each word, the words of each gloss are looked for in the English translations of
the Tatoeba sentences the word is in. A meaning moves to the front when it is found at least five times and three
times as often as the one before it. Where that cannot tell, `data/german-senses.tsv` names the meaning. On 100
common words checked by hand: 89 right before, 100 now (4 of these named in the list by hand).

*haben*, *sein* and *werden* are helpers in one line and verbs of their own in the next. `lang/de_aux.rs` looks for the
participle or infinitive that goes with them: after them, right before them at the end of a clause, or after an
inserted clause. The token's `gloss` becomes the meaning used (perfect, future, *would*, passive, or *to have*, *to be*,
*to become*), and the panel and new cards find the meaning by it. On 225 uses in 460 sentences not used for the
rules, 222 were right at the first run; two of the other three are fixed. A line that stops before the participle
reads as the full verb. Meanings in another language than English come from files with other lists of
meanings, so there the first one is still marked.

**Spellings (LANG-26, LANG-39).** `lang/de_words.rs` reads *daß*, *Schiffahrt*, *Strasse*, *fuer*, *nix*, *aufm*,
*gibt's*, *willste*. A word the dictionary has as written is never read as another spelling: *Masse* stays
*Masse*. The token carries the ordinary word and the kind of spelling (`written`), and is counted as that word.

**Used together (DICT-22).** Verb–noun, adjective–noun and noun–preposition pairs in the same clause, counted
with the engine's own analysis over Tatoeba's German sentences, five sentences at least,
ranked by how exclusive the pair is (logDice). Phrases with a verb that means little by itself (*eine Entscheidung treffen* =
*entscheiden*) come from a list of our own (`lang/data/german-phrases.txt`) and are marked in the line when both
parts are in the clause.

**English relatives and mix-ups (KNOW-21, DICT-23).** Cognates are pairs of a German word and its first English
meaning that are nearly alike after the regular sound changes; they count a little easier in the value of a line
(`lib/mining/value.ts`). False friends and most easily confused pairs are lists checked by hand
(`data/german-false-friends.tsv`, `german-confusables.tsv`).

**Two files.** Versions up to 0.2.1 print facts they do not know as they are, so the new ones are not in the pack:
they are in `depth.json` beside it, which `german:facts` reads. Older versions neither download nor miss it.

**Measured** on 203 subtitle-style lines read by hand (now in `tests/corpus/de.txt`): 92 % of the words right before, all now, but the rules were made with them; on 80 random sentences not seen before, about 95 % before and 98 % now.

### 75. AI help that writes at the learner's level and corrects their writing, wave 13 (W72)

`lib/ai/writing.ts` holds the messages, prompts and checks of the answers; `writing-service.ts` does the work in the
background through the same queue, daily limit, monthly limit and spend meter as every other request. All of it uses
the model chosen for explanations and is asked for by a press; nothing is prepared ahead.

**What is sent.** The recap (AI-13) and the tutor (AI-11) get only lines the learner has watched. A kept episode
holds every line of its subtitles, so it now also keeps the last line that was on screen (`EpisodeRecord.seenTo`);
an episode that ended counts as watched whole, and one kept before this counts up to the last word looked up. Long
episodes are cut to stretches of ten lines taken evenly from the whole (60,000 characters for a recap, 12,000 with
each message to the tutor). The easier version (AI-12) sends the passage alone, a correction (OUT-02, OUT-03) the
learner's text and the words offered with it. What goes where and about what it costs stands beside the button
(`ai:cost`), except for the easier version and corrections: at most 1,500 characters each.

**The learner's level** in a prompt is the number of known words, the level estimated from it (section 70) and, with
nothing recorded, how explanations are written. Answers are kept per level, so a text is written anew once the
learner has moved on.

**Stopping.** `ai:stop` aborts the request (`AbortSignal` down to `fetch`). The service has the input by then, so its
estimated tokens are counted in the spend meter.

**Kept.** Recaps and easier versions lie with the other saved answers (`texts`) and go with "forget saved answers".
Conversations and the learner's own writing (`writings`) do not, and are part of backups.

**The journal and the retelling** (`WritingBox.tsx`, `write.html`) keep the text as it is typed, with or without AI
help. The journal offers up to five words in learning (answered at least once, under 21 days between reviews or
due), drawn once for the day. A word used rightly counts as one more meeting, as OUT-01 does, once per text.

**A page read by AI (AI-16)** is offered only where the reader on this computer found nothing, was unsure (mean
confidence under 0.5), failed, or has no model for the language. The picture is made the size the model works at
before it is sent, so the places in the answer are pixels of the picture sent, and are scaled back to the page. The
text is kept with the page as engine `ai <model>`, labelled, and passed over by "read the missing pages"; Undo
brings back what was there.

**Not known.** No real model was asked: the prompts, the estimated answer lengths and how well a vision model
places the text are untested.

### 76. Nineteen more languages, smaller packs, and corrections, wave 13 (W75)

**Packs.** `mitaii-pack` builds any kaikki.org language; W75 gave eighteen of them the full treatment section 73
describes (`lang/more.rs`, `he.rs`, `tr.rs`; forms and facts in `mitaii-pack/src/{forms,word_facts}.rs`; counts from
treebanks in `usage.rs`) and wrote one builder for Cantonese (`cantonese.rs`).

Measured with `examples/udscore.rs` on the test part of Universal Dependencies r2.17 treebanks: the share of words
that are in the dictionary, that get the right dictionary form (a missing word counts when it is its own), and that lead
to an entry of the right part of speech too. Counts in the packs come
only from other, freely licensed treebanks or their training part. Not held out: Italian PUD and VALICO, Polish PUD,
Hindi PUD. *Tested.*

| | found | form | and part of speech | download |
| --- | --- | --- | --- | --- |
| Italian (ISDT) | 99.1 | 95.0 | 92.5 | 7.0 MB |
| Portuguese (Bosque / Porttinari) | 98.8 / 99.4 | 96.5 / 97.0 | 93.9 / 95.0 | 5.0 MB |
| Polish (PDB) | 97.6 | 94.3 | 93.5 | 6.7 MB |
| Ukrainian (IU) | 89.2 | 88.2 | 84.4 | 2.9 MB |
| Greek (GDT / GUD) | 93.8 / 96.0 | 90.2 / 91.1 | 88.2 / 88.5 | 2.6 MB |
| Dutch (Alpino) | 94.8 | 93.0 | 89.5 | 4.2 MB |
| Swedish (Talbanken / PUD) | 95.1 / 95.0 | 93.7 / 92.7 | 88.1 / 87.5 | 2.8 MB |
| Turkish (BOUN / IMST) | 97.2 / 97.8 | 88.5 / 91.7 | 81.6 / 82.1 | 1.6 MB |
| Hebrew (HTB / IAHLTwiki) | 90.3 / 90.5 | 84.7 / 83.0 | 73.9 / 73.0 | 1.6 MB |
| Persian (PerDT / Seraji) | 92.6 / 91.5 | 93.9 / 92.4 | 84.1 / 81.6 | 1.0 MB |
| Hindi (HDTB) | 96.6 | 94.6 | 87.6 | 1.4 MB |
| Indonesian (GSD) | 94.8 | 80.1 | 71.2 (85.8 with derived words' own entries) | 2.0 MB |
| Urdu (UDTB) | 83.9 | 86.9 | 67.0 | 0.8 MB |
| Vietnamese (VTB) | 99.6 | 92.4 | 82.5 | 1.6 MB |

News and encyclopaedia text; films were not measured. Lao, Khmer, Burmese and Tibetan (0.1–0.5 MB) have no labelled
sentences and no word frequencies: checked by eye on recorded sentences only. They and Urdu are called "Basic"
(`THIN_PACKS` in `support.rs`) although they have a dictionary. Cantonese (6.1 MB): 87.4 % of the words of
UD_Cantonese-HK are cut exactly, 98.5 % are in the dictionary (`examples/segscore.rs`).

- **Italian:** participles agree ("sono andate"), and Wiktionary's tables list only the one in -o. Behind essere or
  avere the participle is taken, whatever else is written alike.
- **Turkish** (`tr.rs`): endings are undone by rule with vowel harmony and consonant changes, each named in order.
- **Hebrew** (`he.rs`): ו ה ב כ ל מ ש are cut off when the rest is in the dictionary. The Latin letters are made
  from the vowel marks (94.7 % equal to Wiktionary's own). A word with ה attached has no marks yet.
- **Speech of today:** Persian, Hebrew and Tibetan pages of Wiktionary begin with classical, Biblical or reconstructed
  sounds. The pack takes the ones of today's Iran, Israel and Lhasa (`pronunciation` and `todays_roman` in
  `wiktionary.rs`), and none where only old ones are given.
- **Korean look-alikes** (`ko_sense.rs`, LANG-71): cue words chosen by hand from the training part of two treebanks.
  Hand-checked words right 92.7 → 93.0 %; on the treebanks' development and test parts no
  gain: 38 such words wrong before and after, some only by the treebank's own labels.

**Regression sentences** now cover 28 languages (`tests/regression/*.tsv`, Tatoeba; Cantonese too). Tibetan
has ten sentences only: Tatoeba has no more.

**Versions.** A pack's version is a hash of its contents. Until now that left out the tokeniser, the meanings in other
languages and the strokes, so a smaller tokeniser beside the same entries would have kept the same version and never
reached an installed copy. `beside()` in `mitaii-pack/src/lib.rs` counts them in.

**Smaller tokenisers (PLAT-22).** Lindera stores text fields per word that mitaii never reads. Leaving them out and
storing equal records once keeps the file format, so 0.2.1 reads the packs: Chinese 75.9 → 45.8 MB installed and 24.2
→ 16.3 MB to download, Japanese 114.3 → 106.3 MB with all meaning files, 27.3 → 26.2 MB.

**wasm-opt (PLAT-23)** on the engine of this wave: 3,128,380 bytes (1,137,137 gzipped); `-O3` 2,545,792 (1,088,903);
only stripping names 2,745,256 (1,093,766). No difference in speed. Not used: a download 4 % smaller does not pay for
crash reports without function names. `scripts/engine-files.ts` packs a built engine with checksums and a hash of the
Rust sources, and fetches it for people without Rust.

**Ready after a pause (PLAT-18).** Browsers stop the background about 30 seconds after the last message. The first
word then waited for the background to start and the pack to load: 65 (de), 142 (ja), 102 (zh) and 69 (it) ms in
Chromium, 135, 309, 195 and 135 ms in Firefox, medians of 7; with everything loaded 2–5 ms. `lib/packs/warm.ts` sends
one message when the learner moves the pointer, presses a key or plays, at most every 20 seconds; nothing keeps the
background alive while nobody is there, so its memory is given back.

**Updates wait (DICT-24).** Open pages hold entry numbers of the pack they were drawn with. A newer pack downloaded in
the background is therefore held (`held` in `lib/packs/store.ts`) and takes over at the next browser start, seen by an
empty `storage.session`. Reviews look up a card's word by its headword when its number no longer fits
(`entryForWord`).

**Corrections (DICT-25).** `lib/dictionaries/report.ts` turns a report into a filled-in GitHub issue (opened, never
sent) and a line for `crates/mitaii-pack/data/fixes/<lang>.tsv`, which the builder applies before numbering entries
and which it names once the source has caught up. The report holds the entry and what was typed, not the line watched.

**Learning through another language (LANG-13)** is one more field of the gloss settings, `through: { ja: 'de' }`,
which meanings and the second subtitle line read.

**Spoken Arabic (LANG-72), looked into only.** Distinct words in the English Wiktionary (kaikki.org, 2026-12): Moroccan
2,079, Hijazi 1,892, Egyptian 1,287, South Levantine 3,012, North Levantine 773, Gulf 701; a usable pack has tens of
thousands. wordfreq has no dialect lists; Tatoeba has 1,613 Egyptian and 160 Levantine sentences.
[Maknuune](https://arxiv.org/abs/2210.12985) (Palestinian, 36,000 entries, 17,000 lemmas) is the only large open list
found; the name of its licence could not be confirmed. MADAR's lexicon is for research only; no licence was found for
CALIMA and Curras. Needed: that licence from its authors, a pack of its own, rules for ما…ش, ب‑ and رح, test sentences.

**Not known.** The CI workflow has not run on GitHub. *Assumed:* that treebank counts are facts and no copy of the
sentences (as in section 73).

### 77. What next, measuring oneself, grammar, and new ways to review, wave 13 (W73)

**The learner's list (DISC-06).** `lib/library/plans.ts` keeps titles to watch or read later (`watchList` in
`storage.local`, at most 500, in backups). They come from “Watch or read later” in the right-click menu
(`later-menu.ts`: the link or the page, nothing is loaded) or are typed in on the library page. A plan that matches a library
entry by its page or its title is shown as that entry, not twice.

**What next (DISC-06).** `lib/library/next.ts` is pure: score = fit × (1 + taste). Fit comes from the share of running
words known (best at 95–98 %, as in `difficulty.ts`); taste from what is started, a series or author followed, the
learner's list and the kind of thing they spend time on, fading with a half-life of 30 days. One pick per series, an
episode never skipped. A title nothing is known about says so and comes last instead of getting a made-up number. The
page (`library/WhatNext.tsx`) gives the reason for each pick. *Assumed:* the weights.

**Words of a planned title (MINE-27, DISC-07).** Subtitles dropped on a plan, or Jiten's counts, become a source in the
corpus index marked as planned, never as watched. `planned.ts` counts a word at most ten times per title, so one name-like
word does not lead, and the value score (`mining/value.ts`) adds it to what the watched episodes give. `jiten.ts` asks
jiten.moe for one Japanese title after a click and a permission: a search, then up to 10 pages of 200 words. Every row
that uses it names Jiten and its licence; the endings the counts leave out are counted as not known (`rest`).

**Articles at the right level (DISC-17).** `topics.ts` chooses at most three articles from the feeds the learner already
follows: nine words in ten of title and first lines known, not older than three weeks, lifted by words typical of the
texts they chose. There is no feed of our own and nothing is sent anywhere.

**The monthly listening check (DISC-12).** `benchmark.ts` and `benchmark-service.ts`: ten lines the learner has heard,
played without text; two of four meanings are right, wrong ticks count against right ones, so guessing gives nothing.
The same lines every four weeks; new ones are offered from 95 % on and start a new curve. Answers never change what is known, and
single lines are not corrected afterwards, since that would teach the test. *Assumed:* ±15 points per check.

**The grammar lens (KNOW-17).** Off by default. `lib/knowledge/grammar/patterns.ts` holds the patterns (German, Japanese,
Chinese) as rules over the tokens a line already has; `store.ts` keeps what was met and what the learner calls known
(`grammarItems`), apart from words: a pattern never counts as a word. `lens.ts` gives the marks and the block in the word
panel; a view calls `followLens(draw)` once and is asked to redraw when the setting or a pattern changes. Marks also
show in the reader and manga; only videos count as meeting a pattern.

**Level lists (ONB-12).** `scripts/levels.ts` turns the downloaded lists into `public/levels/{ja,zh}.json`, keys of our
dictionary by level, read by `lib/onboarding/level-lists.ts` only when a level is chosen. Sources and licences:
`docs/data-licences.md`. Sizes checked:

| | sizes used | cited |
| --- | --- | --- |
| JLPT N5–N1 | 700 / 1,300 / 3,050 / 4,850 / 8,200 | words of the lists in our dictionary; the 2004 Test Content Specification had 728 / 1,409 / 5,035 / 8,009 for the four old levels |
| HSK 1–6, 7–9 | 500 … 11,092 | GF 0025-2021; 7–9 is one band there, so it is one here |
| CEFR | unchanged | Goethe-Institut: about 650 (A1) and 1,300 (A2); no openly licensed list, so frequency ranks stay |

**Card layouts (SRS-26).** `lib/review/layouts.ts`: meaning first, picture first, side by side, or short. A layout only
orders the parts of an answer (`review/CardAnswer.tsx`); the question and the scheduling do not change. The dialog shows
the real component as a preview. There is no editor on purpose.

**Writing as a card (SRS-34).** Card kind `writing` (id `c:<lang>:<character>`), without an item key, so reviewing it says
nothing about knowing the word. `review/WritingCard.tsx` uses the practice canvas of the character page without its
outline; `lib/review/writing.ts` suggests the answer from misses and strokes shown (*Assumed*), the learner decides. Anki
exports hold it as a plain card.

**Review by ear (SRS-20).** `lib/review/hands-free.ts` is the state machine (listen, think, answer, decide),
`hands-free-audio.ts` the sound, `media-keys.ts` the headset buttons through Media Session, which browsers give only to a
page that plays something: a ten-second, nearly silent loop. A card nobody answers stays due. Spoken answers are not
built: they need speech recognition.

**Tested.** `test/w73-*.test.ts(x)`; `packages/e2e/wave13-next.mjs` in Chromium 159 and Firefox 162. *Assumed:* headset
buttons with a real headset.

### 78. Sync, profiles, Anki both ways, and problem reports, wave 13 (W74)

**Merging (DATA-11).** `lib/sync/merge.ts` is pure and holds every rule: the later change wins per *part* of an item (a
card's schedule, meaning, notes, labels and each scene are parts of their own); deletions are tombstones; answers and
lookups are items of their own and only added; exposures belong to the device that saw them, and only it folds them;
counts keep a share per device. Merging is commutative, associative and idempotent (property tests), so order,
repetition and joined files do not matter. Tombstones are never pruned: a device away for a year must not bring back
what was deleted. A deletion is dated when its device next syncs, and a card always keeps a line: when merging would
leave none, the device that still has one passes it on (`mergeOne`).

**Places (DATA-04, DATA-03).** `remote.ts`: a folder (File System Access, Chromium only: Firefox has no API that keeps a
folder), WebDAV, and our own server, all as four calls (list, get, put, remove). A device writes only files with its
own name and never changes one, so nothing depends on locks or on a server that merges. Format: `docs/sync-format.md`.

**A round.** `engine.ts`: look at what changed here (hashes against the state in the database `mitaii-sync`; the
knowledge log by its row numbers), read others' files, write one's own, then files. Every step commits its data and
its progress in an order that a crash leaves repeatable. *What stops it:* a restored backup, or more than half of the
cards (or of the words) suddenly gone, is never told to other devices before the learner chose (`Hold`). The background
runs a round every ten minutes and after the browser starts (`handler.ts`); a backup is made before the first.

**Files (DATA-05).** Named by the SHA-256 of their bytes (a keyed hash in an encrypted place), so a picture is sent
once. A limit (1 GB unless changed) stops sending and never removes; files nothing refers to go after 30 days. A picture given
up for space here is not a deletion elsewhere.

**Encryption (DATA-08).** WebCrypto only: AES-256-GCM, random keys sealed with a key from the passphrase (PBKDF2-SHA-256,
600,000 rounds). The browser keeps the keys as `CryptoKey`s it does not give out; the passphrase is kept nowhere.

**The server (DATA-03).** `crates/mitaii-sync`: tiny_http and SQLite, files per user behind a token of which only a hash is
stored, `127.0.0.1` unless told otherwise, no request log, no CORS. It knows nothing of the merging, so an old server
serves a new mitaii. See `docs/sync-server.md`.

**Profiles (DATA-12).** A profile has its databases (`<name>@<id>`, `profileDb` in `lib/profiles/names.ts`) and its keys in
`storage.local` (`p:<id>:`). The build replaces `wxt/browser` with `lib/profiles/browser.ts`, whose `storage.local` and
`storage.onChanged` show only the active profile's keys, so no feature knows about profiles. The first profile has no
prefix: nothing moved. Switching restarts the extension, so nothing opened for one person is left when another begins.
**A new database that holds the learner's data must be opened under `await profileDb(name)`**; a test
(`test/w74-profiles.test.ts`) fails otherwise. Shared on purpose: dictionaries, voices, reading models, word recordings.
It separates people, it does not protect them from each other.

**Anki (MINE-29, ONB-13, ONB-10).** `lib/anki-connect/two-way.ts`, off by default, for cards mitaii sent: answers go both ways once
(Anki's by their review id; ours noted on the card before sending, so a lost reply is recognised), one answer per
sitting to Anki; fields are compared with how both sides last had them, and nothing is overwritten that changed on both.
Nothing is deleted in Anki. An alarm looks every half hour whether Anki answers; decks read once are read again every
six hours, without touching words the learner marked since. Only one of several synced browsers should have it on.

**Problem reports (ENG-09).** `lib/problems/`: off by default. Kept per error: its kind, the page, places in mitaii's own
files, the day and a count; never its message. The learner reads and copies the report in Settings → About.

*Tested:* `test/sync/*` (several devices, lost connections, crashes, real servers), `test/w74-*`, `cargo test -p mitaii-sync`,
`packages/e2e/wave13-sync.mjs`; WebDAV also against WsgiDAV 4. *Documented:* AnkiConnect's actions, MKCOL and PUT answers (RFC 4918).
*Assumed:* Nextcloud and other hosted WebDAV services behave as their listings in the tests do; a real Anki.

### 79. Comfort and reach, wave 13 (W70)

**Fingers (UX-06, SUB-80).** `lib/touch.ts` (`TouchGestures`) turns pointer events of type `touch` into tap, hold, drag and
lift for the overlay, reader, manga and page look-up; each view decides what a word is. Moves are heard on `window`,
because the word under the finger may be drawn anew, and on the touched element itself, because an element taken out of
the page is the only one that still gets its `touchmove`. `byFinger(event)` tells the mouse events a browser makes up after a
tap from real ones. `lib/touch-actions.ts` gives the buttons shown instead of key names. On ordinary pages the text stays
selectable (`keepMenu`).

**Where things go.** `lib/overlay/layout.ts` is geometry without a page: `dockAt` (panel beside the picture, in it, or as a
sheet in the top layer when the picture is small) and `placeNotes` (messages and first tips keep off the panel, the popup and
the line; in a picture too small for all, the tip waits).

**The word panel** is in the order word, meaning here, the rest; frequency, by-ear figures, links out and the report are in
`.panel-more`, whose state is `dictionaries.moreOpen`. They are in the page while closed, so their text is still found there.

**Text size and motion (UX-04).** Page styles are written in px; `lib/text-size.ts`, a Vite plugin, turns their font sizes into rem in
the build (and a page's own width in px, the popup's, so it grows along). Styles for other sites (`?inline`) are left alone, since rem is the site's there: the line and the panel have
settings instead. Narrow layouts use em media queries, so large text gets them too. `ui/global.css` and `overlay.css` stop
movement under `prefers-reduced-motion`.

**Per language (UX-13, UX-12).** `lib/per-language.ts` holds the values in `watching.languages`, `lib/line-font.ts` builds the font list. A page may
not load our font files, so the background sends the bytes and the page makes a `FontFace` (`lib/easy-font.ts`).

**Pace (SUB-19, SUB-09).** `lib/overlay/pace.ts`: letters a second, with a character counted as 2.6 (Han, Hangul) or 1.7
(kana) letters (*Assumed*, after reading-speed norms). `Pace` lets go as soon as someone else changes the speed.

**The small window (PLAT-14).** `lib/overlay/pip.ts` moves the video element and the overlay's host into a Document
Picture-in-Picture window and back; a box of the same size holds its place. Keys are sent on to the page. The overlay's clock
runs on the window it is in (`frameOf`), as the page behind may not be drawn. *Documented* (MDN): needs a key press or a click, one
per tab, not in frames.

**Access (PLAT-20).** `lib/access.ts` compares what mitaii may do with what it could do once; `action.setPopup` puts
`access.html` in the popup's place. "Leave it off" lasts until the access is given again.

**Tested.** `test/w70-*.test.ts`, `packages/e2e/wave13-comfort.mjs`, `packages/e2e/a11y.mjs` (`text`). No phone, no screen
reader and no real streaming site was used.


### 80. Sites and players: names as data, media servers, songs, couch mode, wave 13 (W71)

**Site profiles (PLAT-11, SUB-65).** What mitaii knows of a page is data: `lib/adapters/profiles/sites.json` names, per site
and per player library, the player, the video, the site's own captions, its controls, its bar, adverts, its keys, how its
address carries a time, and the paths its scripts ask. `types.ts` says what each means, `use.ts` answers questions from
it (`pageProfile().find('controls')`), `validate.ts` decides whether a file may be used at all. The build holds one;
`update.ts` looks once a day for a newer one at `https://umami-turtle.github.io/mitaii-packs/sites.json` and keeps it in
`siteProfiles`. *Only data:* nothing in it can run, open a site to mitaii (that is `lib/sites.ts`, in code), add an address
outside a site's own hosts, name a whole page, or hold anything that ends a CSS rule. An older version, a broken file or no answer
leaves everything as it was. The names a learner picks for a site come first, and can be sent as a filled-in GitHub issue.

*Publishing.* 1. Change `sites.json` and raise `version` (the date and a count). 2. `bun run sites:check -- --out` checks it with
the extension's own code against the published one and writes `dist/sites/sites.json`. 3. Commit that as `sites.json` in the packs
repository; its Pages workflow puts it beside `packs.json`. The workflow needs this once: `push: { branches: [main], paths: [sites.json] }`
as a trigger, `if: github.event_name != 'release' || …`, and after the packs a checkout and `cp repository/sites.json site/sites.json`.

**The line and the controls.** `overlay/controls.ts` looks where the controls a profile names begin while they are visible
(opacity and visibility of the element and all around it) and lifts the line above them; it comes down with them. The names must
be the visible parts: ArtPlayer's `.art-bottom` covers the picture and Shaka fades parts, not the whole. **The difficulty map** is
drawn once: on the site's bar where it can be, and then only there; its jump buttons are in the transcript (Shift+T).

**Media servers (SUB-48).** Jellyfin and Emby answer `/Items/<id>/PlaybackInfo` with every subtitle and sound track before the
video starts. `generic-main.content.ts` reads the answer as it passes (`adapters/media-server.ts`) and gives the text tracks
their addresses as WebVTT, the playing sound, and the item's name. The video's own text tracks are left alone meanwhile (Jellyfin
copies the shown one into them), and another item clears everything. Plex needs an account to be looked at: open.

**Songs (SUB-50).** On YouTube Music the adapter is YouTube's. Few songs have captions; without them the song (`navigator.mediaSession`,
else the player's bar) is looked up at LRCLIB, a source asked for songs and only for songs (`SubtitleQuery.song`). A new song is noticed by
the address, which YouTube Music changes without its navigation event.

**Titles (ACQ-27).** `guessFromRelease` reads file and release names. guessit-js reads more fields for 300 KB; on the names in the
test the two agree on title, season, episode and year, bar four where ours keeps more (both names of a Chinese release) or guessit takes
the release group for the title. `sources/identify.ts` asks Wikidata for the work's ids (`haswbstatement:P4983|P8729`, then the entities)
and gives them only when one work is left: same name in some language, right kind, year within one. AniList's id is the season's.
Wikimedia allows only few requests without a name, so `Api-User-Agent` is sent; a 429 is tried once more when it asks for at most 3 s.

**Archives (ACQ-28).** RAR and 7-Zip are unpacked in the background by the decoder of the manga page; a service worker can start neither a worker nor
a dynamic import, so its glue code is part of the background (about 80 KB) and the 1 MB of WebAssembly is fetched on first use
from `libarchive.wasm`, which the manga worker now shares.

**Sound in another language (ACQ-31).** Where the playing sound track is known (YouTube, Video.js, HLS, media servers) and is not in the learned
language, a card is saved without sound and says why. Where it is not known, nothing changes.

**A fix in another file (SUB-81).** `subtitle-memory/fixes.ts` finds a line first by its time, then by its words and the lines around it, and only when one place fits.
Words change, times stay the other file's.

**Couch mode (SUB-21).** `overlay/couch.ts`: `couchAction` maps four arrows and OK, `PadReader` turns the state of a controller with
the standard layout into presses. Nothing polls before a controller is there. Its first press turns the mode on; turned off by hand it stays off on that page.

**Looking at the live sites (ENG-03, ENG-14).** `test/` holds answers recorded from YouTube, Bilibili, Jellyfin, ARD, ZDF, WeTV and iQIYI, cut down to
what is read. Netflix's are made up after its documented shape until someone with an account records them (SUB-83).
`packages/e2e/live-sites.mjs` opens each site once as a visitor without an account and compares what it gives with what it gave before.
It is run by hand. *What a scheduled GitHub job would cost:* no money, since standard runners are free for a public repository (GitHub's billing page, 2026-12-22); about
ten minutes a run. But it would look from a data centre in the United States, where, as far as is known (Assumed, not tried), YouTube often asks for a sign-in and ZDF, ARD and Arte
show less, so much of what it reported would not be true for learners. A timer on a computer at home is the better place: `packages/e2e/slot.sh live-sites firefox --json <file>`; the exit code is the number of sites that changed.

**Broadcasters and Chinese sites (SUB-45, SUB-77).** `adapters/broadcasters.ts` reads what a site says about the programme on screen; `showProgramme` in
`generic-main.content.ts` then starts a session with that list, after which files the player loads are not listed again (they are pieces of it).
ZDF and WeTV: the answer the page itself gets. WeTV's comes through a script tag, so the page's callback is wrapped before the script arrives. ARD has its
answer in the page already, so it is asked for once more, once per programme, from inside the page. iQIYI's format is turned into WebVTT; only the language chosen in its menu is loaded.

**Adverts.** Arte plays one in the film's own `<video>`: known by its length (at most two minutes, with lines that go on three times as long). iQIYI lays one
over the film: the profile's `advert` names it. The overlay steps aside for both.

**Leaving a page.** A session ends on `pagehide` and starts again when the browser brings the page back; the background forgets a tab's frames when it goes to
another address (`session-registry.ts`). Before that the popup could list the last site's subtitles.

**What the live sites gave** (2026-12-22, from Austria, no account, both browsers unless said):

| Site | Result |
|---|---|
| YouTube, Bilibili | a line |
| YouTube Music | a line from the song's captions; without captions one from LRCLIB, after a click; adverts first |
| ARD, ZDF, Arte | a German line; some films only from 22:00 to 6:00 |
| WeTV | a line, 14 languages listed |
| iQIYI | a line in the language of its menu; most episodes need VIP |
| Wikimedia Commons | a line (Firefox) |
| Spotify | "Sign in to see lyrics": nothing to read |
| Youku | the first page only; no episode opened |

*Tested*: all of the above, Jellyfin 12.4, and Video.js, Plyr, ArtPlayer, Shaka and Vidstack themselves on local pages (`packages/e2e/wave13-sites.mjs`). *Documented*: Emby,
Subsource. *Assumed*: a real controller behaves like the stand-in the test uses; the sites look the same from Germany. *Not looked at, an account is needed*: Netflix, Plex, Spotify.

### 81. The desktop app: the extension's pages, a stand-in for the browser, and what only a program can do (W84)

Checked on Linux only, on a hidden display and with a stand-in for the desktop's portals. Nothing here has run on Windows, macOS or a real
Wayland desktop yet: what is said of those is **Assumed**.

**One set of pages (PLAT-04).** `scripts/build-web.ts` takes the extension's Firefox build, leaves out what only a browser needs, and adds
the app's start page, small windows and background page. The Firefox build, because it asks for less that only Chromium has (offscreen
documents, side panel). Before a page's first script, `web/browser/install.ts` puts a stand-in for `browser.*` there: messages between
windows with the answers Firefox gives (`messages.ts`), storage in an IndexedDB database of its own, tabs that are windows, alarms, permissions.
The background script runs in a hidden window, number 0. `lib/desktop.ts` in the extension says where a page is; a text that speaks of the
browser gets other words by having a `desktop.at.<key>` beside it. Everything else is the same code, so a feature of the extension is there
without more work. *Tested*: `test/app.mjs`.

**What a page may do.** Scripts only from the app. Requests to other sites do not leave from the page but from the program (`net.rs`), without
cookies. `guard.rs` lets every public address through and no private one: this computer and the home network open only for a host the learner
sets up themselves (Anki, a WebDAV drive, a local AI server). It checks the address a name leads to, the one that is then connected to, and
every redirect.

**Other sites (PLAT-06).** A site's page must never reach the program or the stand-in. Tauri's own windows could not promise that, so a site
gets a plain WebKitGTK view (`sites.rs`): a web context of its own, no `mitaii://`, no Tauri script, no `ipc`. The extension's site scripts run
in WebKit's separate script world, and the one message handler exists only there. The background treats what comes through as a browser treats
a content script's messages. *Tested*: `test/sites.mjs` serves a page that tries every way in and gets nowhere; real YouTube with subtitles,
lookup and a card. WebView2 has no such worlds, so on Windows links open in the browser; macOS has them (`WKContentWorld`) and is not built.
Copy-protected sites do not play here: WebKitGTK has no Widevine (Assumed). The well-known ones (`PROTECTED` in `address.rs`) open in the browser, where the extension takes over.

**Media.** WebKitGTK plays through GStreamer. Without its "good" plugins the page's process does not refuse a video but crashes, so `media.rs`
looks for them first, nothing plays without them, and the start page names the missing package. *Tested* (`test/formats.mjs`).

**Dropped files.** Since [bug 323277](https://bugs.webkit.org/show_bug.cgi?id=323277) WebKitGTK shows a page a dragged file as an address list and gives
it no files: a page could otherwise write such a list itself and read a local file back. `drops.rs` therefore asks GTK what was dragged, counts only a drag
that began outside mitaii, and answers a file field with it, so the page gets real files without copies and never names one. `web/browser/drops.ts` turns
that into the drop every page expects. *Tested* with a drag from another program (`test/drop.py`).

**From other programs (DICT-15, OCR-06, OCR-07).** Two keys, asked for through the desktop's GlobalShortcuts portal, or set by the learner to
run `mitaii --lookup` and `mitaii --read-screen`, which hand over to the running app. The first shows what the selected text means
(the primary selection; `wl-paste` on Wayland). The clipboard is followed only while that small window is open and the learner asked for it.
The second takes one picture through the Screenshot portal, shows it over the whole screen, reads the part under the pointer with the
manga page's reader (PP-OCRv6), and makes its words hoverable. The portal's file is deleted as soon as it is read, and the picture is kept only
in memory until its window closes. Reading takes about 1.6 s near the pointer and 3 s for 1280×900 (one thread: WebKitGTK gives a page no shared
memory, and with it switched on by hand the reader hung). *Tested* with a portal of the tests' own (`test/portal.py`); real portals ask
the learner first, and how each desktop does that was not tried.

**A region that is watched (OCR-01, OCR-03) is not built.** It needs a ScreenCast stream (PipeWire), and a window that lies over the game: a
Wayland program cannot place its own window, so that takes the layer-shell protocol, which GNOME (Assumed) does not have. Neither can be judged on a
hidden display.

**The app and the browser (PLAT-05, PLAT-07).** No second kind of merging: the app keeps a sync place (`docs/sync-format.md`) among its own data,
and both sides sync through it as any two devices do. The browser reaches it by native messaging: `lib/sync/app.ts` asks, `bridge.rs`
answers, with five messages (hello, list, get, put, remove) and files in pieces of 512 KB, since a browser takes messages of 1 MB at most.
The browser starts the program for the talk and it ends with it, so the app need not be running; each side works alone and catches up later.
A local WebSocket was left out: any page or program on the computer could knock at one, while the browser itself lets only this extension call
the program. The file that tells a browser about it is written when the learner chooses "mitaii in the browser" in the app and deleted when
they stop. While both are open, the app looks for new changes every 15 seconds. *Tested* in both directions by
`packages/e2e/wave14-bridge.mjs`. Not on Windows (registry), and in Chromium browsers only once the extension has its store id.

**Packages (ENG-08).** `scripts/package.ts` makes a `tar.zst` that runs from where it is unpacked, and a PKGBUILD for it. Not an AppImage: that would
carry WebKitGTK and GStreamer inside and (Assumed) still need the system's graphics drivers to match. Windows (NSIS) and macOS (DMG) are
built only by the GitHub workflow `desktop.yml`, by hand, unsigned. The tests' way in (`driver.rs`) is a build feature the packing script refuses.
