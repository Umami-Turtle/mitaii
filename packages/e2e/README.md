# End-to-end checks

Flows in a real browser, plus a probe for real sites.

## `regress.mjs`: the whole regression, side by side

```sh
node packages/e2e/regress.mjs                         # every check in DEFAULT_SCRIPTS, both browsers, 3 lanes
node packages/e2e/regress.mjs --lanes 2 wave10-reader a11y
node packages/e2e/regress.mjs --browsers firefox --no-retry wave11-ai
```

Run from the repository root. It needs no build lock around it: its builds have a lock and a folder of their own.
- **One build per variant.** Each variant (the browser plus build settings such as
  `MITAII_STORE_BUILD`) is built once per run, not once per check (`lib/build.mjs`). The build is
  kept as a hard-linked copy in `target/e2e-builds/`, so checks running side by side share it, and
  a later build cannot change files a running browser has loaded.
- **Lanes.** Each lane has its own ports: browser debugging 9400+n (Chromium) and 6100+n (Firefox),
  local site 21000 + 1000 × n. A check that starts servers of its own puts them 100 to 999 above its site's port.
- **Order.** The longest checks start first (durations kept in `target/e2e-regress/durations.json`).
  The picture-reading checks never run two at a time. `wave10-mining`, which needs port 8765 for
  its fake AnkiConnect, runs alone at the end.
- **Failures.** A failed check runs once more on its own: if it passes then, it is reported as
  *flaky*, not as passed.

Logs, screenshots and `status.json` go to `target/e2e-regress/<time>/` (or `--out`). The exit code is
0 only when nothing failed.

A check run by hand behaves as before: it builds into `packages/extension/.output/` and uses ports
8765, 9333 and 6080. Run it under the build lock if anything else may build at the same time.

## `slot.sh`: one check, while others work in the same checkout

```sh
packages/e2e/slot.sh wave12-popup firefox --only search --shots target/tmp/shots
```

Two checks run side by side, each with its own ports and its own copy of the build; others wait their
turn, first come first served. `E2E_TIMEOUT` (seconds, default 1200) counts from when the check starts,
so do not put a `timeout` around the script. Test builds are written to `target/e2e-builds/.out` under
`target/.wxt.lock`, so they do not wait for cargo; if the engine changes meanwhile, the build is redone.

On Hyprland the hidden browsers float at a fixed 1280 × 900. Tiled, their pages would get smaller with
every other hidden browser, and checks that click by position would miss.

## `sites.mjs`: any video site

```sh
node sites.mjs chromium
node sites.mjs firefox --shots /tmp/shots
```

It generates a small video site with `ffmpeg` and serves it locally on port 8765: a plain video with
German and English `<track>` elements, an HLS stream (played by hls.js) whose German subtitles exist
only as a streaming rendition, the plain page inside a cross-origin iframe (127.0.0.1 embedding
localhost), a stand-in for a Vidstack player (its own track list, a language loaded only once
selected, captions it draws itself), and a bare video. It checks subtitles and the translation line,
lookup, timing keys (and that the offset survives a reload), mining, the subtitle manager, a live
online search (Gestdown, no key), the HLS, iframe and player cases, a Windows-1252 subtitle file
dropped onto the bare video, and a zip holding a styled ASS file.

The test build grants the local hosts and Gestdown upfront (`WXT_E2E_HOSTS=1`): a test cannot click
a permission prompt, so turning a site on from the popup is not covered.

## `learner.mjs`: onboarding and the learner's view of a line

```sh
node learner.mjs chromium
node learner.mjs firefox --shots /tmp/shots
```

On the same local site, with a fresh profile: the welcome page opens on install; the settings page
switches to German with the interface-language setting; the vocabulary check runs by keyboard
(answering yes to dictionary words and no to made-up ones) and seeds common words, which then draw
as known with the reason from the check; “Auf jeden Fall” is underlined and mined as one expression,
Shift+E mines the word alone, N picks another meaning; a name and a number are plain; a compound
shows its parts; a hard line fades; the light theme; the time to save a card; and, with Chinese as the
target in study mode, Zhuyin readings and dragging across 马马 in 马马虎虎 to make it one word.

Storage is set from an extension page in the same tab. Firefox will not let a web page send itself to
an extension page, so the Firefox driver opens extension pages through the tab's target actor
(`navigateTo`).

## `data.mjs`: your data, dictionaries, engine recovery, the beginner path

```sh
node data.mjs chromium
node data.mjs firefox --shots /tmp/shots --only data,dict,crash,beginner
```

About a minute per browser, with a fresh profile and the same test build as `sites.mjs`:

- **Your data**: an Anki package (the unit tests' `legacy.apkg`, its stand-in sound swapped for a
  real 1.5 s MP3 so the import measures it) and a known-word list are chosen on the settings
  page's file inputs (a `DataTransfer` set on the input, as a learner choosing a file would); a note
  is listed; "Download everything" is caught in the page (the download link's blob is read back),
  saved, and opened with `unzip` and Python's `sqlite3` (the `.apkg` inside included); a backup is
  taken, a card deleted and the backup restored through its confirmation; the daily backup alarm is
  registered and, fired early, makes a daily backup.
- **Dictionaries**: a small German Yomitan dictionary and a generated 50 MB one (170,000 entries)
  are imported while a timer in the page measures the longest hold-up; the small one is moved above
  the built-in one and the pinned panel on the video page stacks them in that order, folds one and
  keeps it folded; band, rank, gender, plural and genitive; the play button; a note written in the
  popup; monolingual definitions; Shift-pointing at a word on an ordinary page.
- **Engine crash**: the test build answers `e2e:crashEngine` (`lib/e2e/handler.ts`, nothing in a
  normal build), which panics inside the engine; the next analysis and a lookup on the page work.
- **Beginner path**: the starter deck is added and shows up in reviews; the toolbar popup's
  comprehension figure for the video, with `popup.html` opened in a background tab of the video's
  window (the popup reads the active tab of its own window).

Pages are driven from the driver's tab; storage and the database are read from a helper extension
page opened in a background tab (`options.html?e2e-helper`).

## `media.mjs`: card sound and pictures, the overlay's edge cases

```sh
node media.mjs chromium
node media.mjs firefox --only sound,shadow,fullscreen,small
```

About a minute per browser. It generates a video whose picture tells its own time (the top half's
brightness is 10 + 4·t, the bottom half a 4-second triangle wave) and whose sound is each German line
spoken by `espeak-ng`, starting exactly at the line's subtitle (without `espeak-ng`, a tone).

- **Sound**: a line is mined while it plays; the card's clip decodes (`decodeAudioData`), covers the
  whole spoken line, is not silent, is levelled, and the line's sound starts within 150 ms of where
  the clip says the line starts (the recording's clock against the video's).
- **Picture**: the card's JPEG is read back to the moment it was taken (mid-line is 6.75 s).
- **Review**: revealing the answer plays the line.
- **Overlay**: a video inside an open shadow root; fullscreen of the player's box (the overlay moves
  in, the popup stays on screen and clear of the line); a 320×180 iframe player.

`E2E_SPEAKERS=1` starts Chromium without `--mute-audio` and mutes the element instead, so the sound
goes through the real output device without being heard (how the recording's offset was checked).

Fullscreen without a click: Chromium takes the debugging port's evaluation as a user gesture. The
Firefox test profile allows requests without one, focuses the window through the extension first
(an unfocused document is refused), and sets `full-screen-api.ignore-widgets`, so the page goes
fullscreen inside its window: a window kept out of sight never gets an answer from the window manager.
Chromium goes fullscreen only in the focused window, and on Hyprland a window on the hidden
workspace gets focus only while nothing else holds it. When someone is working in another window,
the step prints `– fullscreen: NOT CHECKED in this run` instead of failing; run with `--visible` then.
The test page fits the video into the fullscreen box the way players do, and the step checks that the
line, too, stays on screen.

`run.mjs` (YouTube) also checks card sound: after the review, it plays on, mines a line heard from
its start and decodes that card's clip.

Not checked by these scripts: speech synthesis (this machine has no system voices, so both browsers
report none and the popup says so); a real DRM site (`drm.mjs` uses a test stream; see `docs/drm-sites.md`). Wikimedia Commons recordings have their own script,
`audio.mjs`. AI help and the pack download have
their own scripts below.

## `local-video.mjs`: a video file from the computer

```sh
node local-video.mjs chromium
node local-video.mjs firefox --only play,mine,moment,formats
```

The extension's player page (`player.html`, MINE-07) with files dropped on it, as a learner would:
the page fetches the generated fixtures from the local site and dispatches a `drop` with them.

- **Play**: an MP4 whose sound is each German line spoken by `espeak-ng` (a tone without it), with
  `local.de.srt` and `other.en.srt`: the German file is the subtitles, the line shows its words, and
  hovering a word opens its popup.
- **Mine**: `E` while line 2 plays; the card's source is `local.mp4` with no address, and it has a
  JPEG picture and a sound clip that decodes and is not silent.
- **Moment**: `player.html?moment=local.mp4&t=5` (what "Replay the moment" opens for a card from a
  file) asks for the file, then jumps to 5 s when it is dropped.
- **Formats**: prints whether an MKV (H.264 + AAC) plays and whether the browser lists an MKV's
  embedded SRT track in `video.textTracks` (findings, not failures); a file of random bytes must get
  a clear "can't play" message.

## `audio.mjs`: word recordings

```sh
node audio.mjs chromium
node audio.mjs firefox --only panel,search,menu,csp,youtube,settings,page
```

About two minutes per browser; needs the network (Wikimedia Commons, Tatoeba, YouTube). On the local
site, with a fresh profile and the usual test build, which holds no permission for Commons or Tatoeba
(the script checks that with `permissions.contains`):

- **panel**: recordings off, the pinned panel on *Stiefel*: the play button offers “This word has a
  recording on Wikimedia Commons. Recordings are off.” with **Turn on recordings**; one click plays the
  pack's `De-Stiefel.ogg`, credited “Recording by Jeuwre · CC BY-SA 4.0 · Wiktionary” with a link to the
  file page, and the file loads in the page (`loadedmetadata`, 1.73 s).
- **search**: `audio:find` from the background for *der*, *Hund* (Wiktionary's, the Austrian
  `De-at-Hund.ogg`, Lingua Libre's, Tatoeba sentences), 猫 and 先生 (Japanese), 你好 and 先生 (Mandarin,
  by pinyin); the second search comes from the cache.
- **menu**: ▾ opens with Enter and with a click, keeps the focus, lists the recordings with speaker
  and licence, a Tatoeba sentence and the computer voice; choosing Lingua Libre's plays it and marks
  it. Enter is a real key press in Chromium; Firefox's debugging port has no key input, so the key
  event is dispatched and must not be cancelled by the page, and a click stands for the activation.
- **csp**: a page whose policy allows only its own media (`media-src 'self'`), pinning *Hund*, none
  of whose files was played before: the page's own script is refused the Commons file, and so is
  mitaii's player, which runs in the page in both browsers. The panel falls through to the learner's
  own source on the site, and with that missing too says “This page does not let mitaii play sound
  from other sites…”. In one Firefox run the strict page's own script was given a file played
  earlier on another page of the site (De-Stiefel.ogg, from the panel step) despite the policy; in
  others it was refused. The script prints what it saw. YouTube's policy limits scripts, not media:
  the Commons file loads in a watch page.
- **settings**: Settings → Dictionaries → Word audio: the switch, moving a source up and down,
  turning one off, adding an own sound source; a list (JSON) source asks for its site's permission
  (the request is caught in the page and refused, since a test cannot click the prompt).
- **page**: Shift-pointing at *Stiefel* in an article: the quick popup's small play button plays
  the recording and the popup stays a quick popup.

## `ai.mjs`: AI help with a real key

```sh
MITAII_AI_KEY_FILE=/path/to/file-with-key node ai.mjs chromium
```

Runs the AI features against the real Anthropic API, kept cheap: Haiku for words and explanations,
a daily cap of 12 requests, one short line (4 requests, about $0.001 per run). Checks the meaning
picked for the line in the popup, "explain this line" and an AI translation of an English meaning.
The key is read from the file, written only into the test browser's storage and never printed.
Without the variable it exits at once.

OpenRouter (W32, AI-05) runs the same checks against a free model:

```sh
MITAII_OPENROUTER_KEY_FILE=/path/to/file-with-key node ai.mjs chromium --provider openrouter
```

Test connection checks the key and lists the free models; the first one (JSON schema support first)
is used for both models. Usage must be counted with cost 0. A free model's rate limit (429) is waited
out once (61 s) and then reported plainly. The key is masked in every printed line.

## `packs.mjs`: downloading a language pack

```sh
node packs.mjs chromium
node packs.mjs firefox --only welcome,lookup,remove
```

Builds the store way (`MITAII_STORE_BUILD=1`, no packs bundled) with GitHub host access
(`WXT_E2E_PACKS=1`), reads the published index from `Umami-Turtle/mitaii-packs` (or the repository
in `WXT_PACK_REPO`), downloads, unpacks and verifies the German pack (5.1 MB, about 10 s in
Chromium and 30 s in Firefox), then looks words up with it. Needs the network.

- **welcome** (ONB-01, LANG-02; W26): the first run of a store install. The welcome page says German
  and Japanese have Basic support, “Full support once its dictionary is downloaded”; Next, Start the
  check, and the check asks for the dictionary; **Download the dictionary** is pressed with a real
  Enter key (`lib/keys.mjs`, so in Firefox too the permission request counts as the learner's
  input), the page follows the download and the check starts by itself; German then reads Full.
  Without `welcome` the pack is installed by message (`packs:install`), as before.
- **lookup**: words looked up with the downloaded pack.
- **remove** (UX-03): Settings → About, Remove German by keyboard: the pack goes, its row offers
  Download again and that button has the focus, and the removal is said in a status line.

## `p1.mjs`: the last P1 items (W26)

```sh
node p1.mjs chromium --shots /tmp/shots
node p1.mjs firefox --only undo,tiers,german,clip,ai,focus
```

About three minutes per browser, on the local site with the usual test build and a fresh profile:

- **undo** (KNOW-14): an earlier lookup is an automatic change; pinning the word again shows its
  reason (“Looked up 4 times.”) and Undo with its key; the button and Z each take back one earlier
  look, and Z pressed again and again in one pinned view stops at this visit's own looks (“Looked up
  twice.”), which are never offered. Note: hovering long enough to glance and then pinning counts as
  two looks (a glance and a lookup).
- **tiers** (LANG-02): the support sentence on the welcome page's language step (German, Japanese,
  Chinese), under the toolbar popup's language choice (following a change of language), and per pack
  in Settings → About. All three are Full in this build (their packs are bundled); the store build's
  Basic is checked in `packs.mjs`.
- **german** (UX-01): the interface language set to German in Settings; the quick popup, the pinned
  panel, the cheat sheet (Shift+?), the transcript (Shift+T), the explanation panel (Shift+W, AI off),
  the toasts of a saved and a removed card, and, after the short video is watched at double speed and
  paused after its last line, the end card and the sweep. Each is checked against the catalogue: no
  English text that has a German translation is left on screen.
- **clip** (MINE-04): a line is mined while it plays; on the review page the answer shows **Adjust
  the sound** (Start earlier, Start later, End earlier, End later, 200 ms each); two presses of Start
  earlier and one of End later are saved to the card's clip in the database and the new range plays
  from its new start (the element's position when `play()` is called); after a reload the card plays
  the moved range.
- **ai** (AI-05): `lib/ai-stub.mjs` stands in for an OpenAI-compatible service (`/v1/models`,
  `/v1/chat/completions`, Bearer key) and for Ollama (`/api/tags`, `/api/show`, `/api/chat`), with the response
  shapes of their official references, and records every request. For each: Settings → AI help is
  filled in as a learner would (switch, service, address, key, models); Test connection reports a
  wrong key (OpenAI-compatible) or Ollama refusing the browser (403 without `OLLAMA_ORIGINS`, with
  the fix in the message), then “Connected. 2 models available.”; the meaning picked for the line
  shows in the popup, labelled as AI (the request: the word model, a strict JSON schema / `format`,
  `stream: false`, the key only to the OpenAI-compatible service); Explain this line shows the
  stand-in's explanation. No key, no real service, no cost.
- **focus** (UX-03): a real Tab-through with real key presses (`lib/keys.mjs`) of the toolbar popup,
  each settings section and the review page: every element that should take the focus is reached
  once, in page order, each with a visible focus ring (computed outline or box shadow), and Tab
  leaves the page (no trap). Screenshots with `--shots`. A dictionary is imported and removed by
  keyboard (Enter on its Remove button): the focus lands on the neighbouring row and the removal is
  said in a status line.

### Real key presses (`lib/keys.mjs`)

Chromium: the DevTools protocol's key input (puppeteer's `page.keyboard`). Firefox's debugging port
has no key input for pages, so the key is typed in Firefox's parent process with
`nsITextInputProcessor`, as Firefox's own browser tests do: the test profile allows chrome code over
the debugging port (`devtools.chrome.enabled`), and the event is trusted, so Tab moves the focus and a
button pressed with Enter counts as the learner's input (a permission request from it is allowed).
Just after the test selects another tab, Firefox delivers the key to the focused button without
activating it, so `press` waits 500 ms after any tab or focus switch.

If the helper extension tab (`options.html?e2e-helper`) is gone, `h.message` and the other helper
calls open it again and print a line saying so (seen once in Firefox during a pack download).

## `voices.mjs`: the built-in computer voices

```sh
TMPDIR=~/.cache/mitaii-tmp node voices.mjs chromium
node voices.mjs firefox --only start,settings,ort,panel,csp,primer,reload,remove
```

On a machine with no voices of its own (this one), with a test build that is granted the Hugging
Face hosts upfront (`WXT_E2E_VOICES=1`; in Chromium also `tabCapture`, so no prompt is needed):

- **start**: no device voices; the beginner primer and the word panel say where to download one
  (Settings → Dictionaries → Computer voices).
- **settings**: sizes and licences shown; Download from the button (63 MB, through Hugging Face's
  redirect to its CDN), the progress moves, the stored files are hashed again and match; Test speaks
  (the Web Audio buffer the page plays is checked for loudness).
- **ort**: `offscreen.html` opened as a tab runs ONNX Runtime's WebAssembly under the extension's
  content security policy.
- **panel**, **csp**: the pinned word panel on a local video page, and on one whose
  Content-Security-Policy allows only its own scripts and media, says “Computer voice (built-in,
  Thorsten), not a recording”; first word and repeat timed in the page. In Chromium the sound the
  content script plays is checked through its own world (DevTools protocol); Firefox's debugging port
  has no way into a content script, so there the background's samples are checked instead.
- **cjk**: the Chinese (63 MB) and Japanese (93 MB) voices: download, first sentence, repeat, a word
  with its reading, and the panels on Chinese and Japanese video pages (Kokoro warmed while the panel
  is open).
- **primer**: German examples, a pinyin tone and the tone drill make sound.
- **capture** (Chromium): the offscreen document is shared with tab-sound recording: the voice speaks
  while a tab is recorded (recording made the document), and recording starts in the document the
  voice made. Chromium's `--allowlisted-extension-id` switch stands in for the toolbar click that
  `tabCapture` otherwise needs.
- **reload**: the voice comes back after the page it runs in is gone (Chromium: the offscreen
  document closed; Firefox: the background script terminated over the debugging port, as when idle).
- **remove**: Remove forgets the record and the files.

The Japanese voices with use terms (W22, checked by W23):

- **terms**: Settings → Computer voices, Japanese block (W28: one row per voice, no radio group):
  Hi-Fi-CAPTAIN (recommended, listed first), Kokoro and Supertonic 3; each voice's terms group
  (non-commercial for Hi-Fi-CAPTAIN; OpenRAIL-M's 12 restrictions for Supertonic, collapsed), the
  licence link and the credit under “About this voice”. Download is disabled until “I accept these terms” is ticked
  (a click on it starts nothing), stays enabled after a reload (`ttsTerms` in storage) and is
  disabled again when unticked. `tts:install` refuses without acceptance (the default Japanese
  voice, each voice by id, Supertonic for German) and stores nothing. In Chromium the row's
  accessibility tree is checked too (names and roles of the voice rows, terms group, checkbox and
  buttons).
- **captain**: Hi-Fi-CAPTAIN (76.8 MB) downloaded from its row and hashed; the accent list is in the
  build (the background is bundled as one file, so it is inlined there as a `data:` URL) and is
  used: 橋 and 箸, both read はし, come out as different sounds (without the list both would be said
  flat and the second would be the first's cached sound). First word with the voice page unloaded,
  first sentence, repeat, Test, the memory the loaded voice takes, and the word panel on the
  Japanese video page (“Computer voice (built-in, Hi-Fi-CAPTAIN), not a recording”). Run with
  `cjk` (W28): Kokoro stays downloaded next to it, and **Use** switches to Kokoro and back with no
  download and the storage unchanged.
- **supertonic** (only when named in `--only`: about 400 MB): Supertonic 3 for Japanese from its
  row (the voice used before stays downloaded), `navigator.storage.estimate()` before and after,
  hashes, timings, memory with the voice loaded and with its page unloaded, the panel; then for
  German: already downloaded (W28: the files are stored once), **Use** after its own “I accept”,
  storage unchanged; removing the Japanese entry keeps the files German uses, removing both frees
  the storage, and the voice page closes once no voice is loaded, giving its memory back.
  Memory is the resident size of the browser's processes from `/proc` (Linux): Chromium runs the
  service worker, the offscreen document and the extension's pages in one process, so the voice's
  share is the difference between the voice loaded and its page closed, after a forced garbage
  collection.

```sh
TMPDIR=~/.cache/mitaii-tmp node voices.mjs chromium --only terms,captain
TMPDIR=~/.cache/mitaii-tmp node voices.mjs firefox --only captain,supertonic
```

About 300 MB of voices are downloaded into the fresh profile (1.1 GB with `supertonic`): where `/tmp`
is a small tmpfs, set `TMPDIR` to a folder on disk (a full disk shows as “could not be saved: your
disk may be full”). Firefox refuses `permissions.request()` from a click sent over the debugging
port, so there the download is started by message after the button's refusal is seen, and the page
is reloaded to show the result. Firefox's debugging port also turns a rejected evaluation into
`undefined` and drops an exception's message, so refusals are returned by the page as values.

## `store-shots.mjs`: the store screenshots

```sh
TMPDIR=~/.cache/mitaii-tmp node store-shots.mjs chromium [--out dir]
```

Makes the five store pictures (1280 × 800, no alpha) into `target/store-shots/framed/`, from real
captures in `target/store-shots/raw/`: videos made from CC0 photos (downloaded once into
`target/store-shots/photos/`), German and Japanese with subtitle tracks, Chinese burned into the
picture and read by the text reader (downloaded from Hugging Face), a card saved from each, then the
review page and the toolbar popup. See `docs/store-listing.md`.

## `ui-shots.mjs`: the popup and the voice settings, by eye (W28)

```sh
TMPDIR=~/.cache/mitaii-tmp node ui-shots.mjs firefox --shots /some/dir
TMPDIR=~/.cache/mitaii-tmp node ui-shots.mjs chromium --only popup
```

Builds a store-style extension (`MITAII_STORE_BUILD=1`, no packs bundled) and takes screenshots to
look at, named `ui-shots-<browser>-<what>.png` (default folder: `$TMPDIR/mitaii-ui-shots`):

- `popup`: the toolbar popup page in a background tab next to a web page (Chromium brings it forward
  to paint it), for German, Japanese and Chinese with English and German interface texts, cut to the
  popup's width and full height. The run fails when anything in the popup reaches past its 300 px or
  cuts its text. The welcome page of this build downloads the German dictionary by itself, so “not
  downloaded yet” shows with Japanese and Chinese.
- `voices`: Settings → Dictionaries → Computer voices, with downloaded voices seeded straight into
  the voices database (no real download): Thorsten in use and Supertonic downloaded for German
  (Supertonic's terms not yet accepted there), Supertonic in use for Japanese, Chinese not
  downloaded. Light and dark (forced on the page), English and German; two screenshots each.

## `drm.mjs`: copy-protected (DRM) video

```sh
node drm.mjs chromium
node drm.mjs firefox --shots /tmp/shots
E2E_NO_GPU=1 node drm.mjs chromium     # hardware acceleration off
```

About a minute per browser. A local page plays Google's public Widevine test stream of the open film
Sintel (the stream the Shaka Player demo uses, licences from Google's free test licence server) with a
tiny DASH player written for the test (`lib/drm-site.mjs`): it asks for Widevine, gets a licence,
feeds the encrypted segments to the video, and fetches and draws the German subtitle file itself, as
streaming sites do. The page has an orange poster. It checks that the licence arrives and the video
plays as protected; that the overlay shows the German line from the player's subtitle request (and
lists the manifest's other languages); what a canvas copy of the frame reads as (black in both
browsers, with or without hardware acceleration); and that a mined card gets the poster instead of the
black frame, with the one-time explanation, and the right note about sound (Chromium: use the toolbar
button to record the tab; Firefox: cannot record).
The `sound` step (W32, MINE-06) checks that the card keeps the reason it has no sound
(`protectedNeedsTab` or `protectedFirefox`) and raises the inbox's audio flag, that the background
knows the tab plays a protected video, and that in Chromium the toolbar button shows ♪ with its
tooltip (no badge in Firefox); `routes` prints which recording APIs this browser offers.

`node drm.mjs chromium --record` (W63, MINE-06) records the tab while the protected film plays, mines a line
and checks that the card's sound is not silent. It starts the recording with a switch of the test build
(`WXT_E2E_VOICES`, `--allowlisted-extension-id`), not with the click on the toolbar button a learner makes.
First it plays an unprotected tone and an audio file in the same tab: when the recorder does not hear those
either, the run says nothing about the film. Chromium's `--mute-audio` causes exactly that, so this run goes
without it and keeps the speakers quiet itself (the capture takes the tab's sound away, the recorder's
playback is cut).

Needs the network and Widevine. Neither a fresh Chromium nor a fresh Firefox profile has Widevine, so
the launchers' `drm` option (`lib/widevine.mjs`) copies the module already on this machine (left by
the learner's own Chromium or Firefox, or `WIDEVINE_DIR`) into the throwaway profile, and turns DRM on
in Firefox's preferences. Without a copy the script stops and says so. The manifest and subtitle files
are kept in `~/.cache/mitaii-e2e/sintel-widevine`; the video streams from Google each run.

The DRM spy (`drm-spy/`, a second unpacked extension loaded next to mitaii in both browsers) runs in
every frame's page world before the page's scripts and reports which key systems the page asked for
and got, licence requests, the videos and their text tracks, subtitle-like requests, whether a frame
reads back through a canvas, and mitaii's overlay. Every frame reports to the top frame
(`window.__e2eDrm`), so Firefox, driven over its debugging port, sees cross-origin frames too.

`docs/drm-sites.md` has the real sites tried and which to test by hand.

## `netflix.mjs` and `netflix-fake.mjs`: Netflix (SUB-41, W33)

`netflix-fake.mjs` needs nothing: a local server answers as `www.netflix.com` (the test browser uses it
as its proxy; Chromium gets a throwaway self-signed certificate and `--ignore-certificate-errors`,
Firefox turns its HSTS preload list off and stays on http) with a page that imitates what mitaii uses
of Netflix's player: the manifest written with `JSON.stringify` and parsed with `JSON.parse`, the
`/metadata` reply, the player API (`seek`, the track list, selecting a track to get its address) and
`.player-timedtext`. The video is the plain local test video, so this checks mitaii's wiring, not
Netflix.

```sh
node netflix-fake.mjs chromium
node netflix-fake.mjs firefox --shots /tmp/shots
```

Steps: `line` (target language shown, the learner's own as translation, Netflix's own subtitles hidden,
the hidden Korean track asked for and marked, the Japanese picture track unreadable, the title with
season and episode), `seek` (A/S/D move only through the player's `seek`, never `video.currentTime`),
`fullscreen` (the line moves into the fullscreen element), `mine` (a card with the title and the
`/watch/<id>` address) and `episode` (a changed address starts the next episode without a page load).
Last run 2026-12-15: all 5 passed in Chrome 159 and Firefox 162.

`netflix.mjs` runs on the real site, in a browser profile the owner logged in to by hand. mitaii and the
scripts never log in or touch the account.

**Preparing the profile, once per browser (the owner):**

```sh
export MITAII_NETFLIX_PROFILE_CHROMIUM=~/.local/share/mitaii-e2e/netflix-chromium   # outside the repository
export MITAII_NETFLIX_PROFILE_FIREFOX=~/.local/share/mitaii-e2e/netflix-firefox
node netflix.mjs chromium --prepare
node netflix.mjs firefox --prepare
```

Each opens the test browser visibly on Netflix's sign-in page, with Widevine copied in
(`lib/widevine.mjs`). Log in, choose the Netflix profile to use, play any title for a few seconds, then
press Enter in the terminal: the browser closes and the profile stays (cookies included, so keep the
folder private). The Firefox profile gets the test preferences in its `user.js` (muted, remote
debugging on): use it for these tests only.

**Running it (the lead):**

```sh
node netflix.mjs chromium --title 80000000 --lang de --shots /tmp/shots
node netflix.mjs firefox --title 80000000 --lang ja
```

`--title` (or `MITAII_NETFLIX_TITLE`) is the number in `netflix.com/watch/<id>`; choose a title with
subtitles in `--lang`, ideally ones Netflix's menu hides for the account's region. It builds the
extension with every host granted, turns mitaii on for netflix.com only, plays the title out of sight,
and checks the line (and that Netflix's own subtitles are hidden), every listed track (hidden ones and
picture-only ones counted; "NOT CHECKED" when none is hidden), a lookup, the line keys A/S/D seeking
through Netflix's player without an M7xxx error, the line in fullscreen, and a mined card (site,
title with season and episode, `/watch/<id>`, the artwork as its picture, the sound note for the
browser). A card's picture missing is reported as not checked, with the likely reason (the artwork's
host). Earlier runs' cards stay in the profile; the check looks at the new one. If Netflix asks "Who's
watching?", the first profile is chosen. Run it under the build lock like the other browser checks.

## `sources.mjs`: subtitle sources that need a key

```sh
node sources.mjs chromium
```

Searches and downloads live from OpenSubtitles, SubDL and Jimaku, each only if its key is in the
repository's `.env.local` (copy `.env.example`). Without keys it says so and exits.

## `ocr.mjs`: subtitles read from the picture (SUB-44, W31)

```sh
TMPDIR=~/.cache/mitaii-tmp node ocr.mjs chromium
node ocr.mjs firefox --only settings,german,lookup,mine,kept
node ocr.mjs firefox --only bilibili                # a real Bilibili episode: network, W30's adapter
node ocr.mjs firefox --only bilibili-auto           # an episode with no track: reading starts by itself (--episode epNNN; passed in both browsers 2026-12-15)
```

About four minutes per browser (the last 90 s wait for the reader to unload). It needs ffmpeg with libass
and Noto Sans CJK (`fc-match "Noto Sans CJK SC"`). The test build is granted the Hugging Face hosts
upfront (`WXT_E2E_VOICES=1`). Three 26 s videos are made with German, Chinese and Japanese lines
burned in (white, black outline, over a moving gradient with grain; `lib/ocr-fixtures.mjs`). Then:

- **baseline**: the German page plays 20 s before anything is downloaded, to measure the browser's CPU
  without reading.
- **settings**: Settings → Reading from the picture shows the size (23 MB), the licence and the delay.
  Its switch downloads the text reader from Hugging Face. The three stored files hash to their names.
  Where the click is refused as not coming from the learner, the download is started by message, as
  in `voices.mjs`.
- **german**: on a plain page with no track, reading starts by itself and says that lines appear a
  moment after they show. It checks each line read exactly, with its spaces (W42: a line shown with
  words run together, “Das Wetterist schön”, fails the step), how late it shows, the bands read, the
  recogniser's time, CPU against the baseline (from `/proc`, the browser's whole process tree), and
  dropped video frames. From the background's trace (`ocr:trace`): how many bands were read with and
  without the detector, and per new line how long it took to settle, to be read and to be shown.
- **lookup**, **mine**: a word of a read line opens its popup; E saves a card whose sentence is the
  read line.
- **kept**: seeking back reads no band again, and after a reload the line comes back from the store,
  again with no band read.
- **cross**: another site's video without CORS says “This video’s picture can’t be read…”.
- **chinese**, **japanese** (W42): Chinese, then Japanese as the target, the file opened in the player
  page with no subtitle file (spaces ignored). `--only settings,german-player` plays the German video
  there too, to compare the two pages.
- **memory**, **idle**: the processes' memory with the reader loaded; 90 s after the last read, the
  page it runs in is closed (Chromium's offscreen document, Firefox's hidden frame), as `ocr:status`
  (`hostOpen`) reports from the background.
- **bilibili** (opt-in, alone or after the rest): builds with mitaii on for every site
  (`WXT_E2E_ALL_SITES=1`, as `bilibili.mjs`), downloads the reader by message if needed, opens 罗小黑战记
  ep32374 (logged out), chooses its "Read from the picture" track through the session's messages
  (the episode also has an `ai-zh` track, which is otherwise preferred), and waits for a Chinese line
  read from the picture. 2026-12-15: “就叫…小黑吧” at 84 s in both browsers.
- **speed**, **pause**, **fullscreen** (W38): with nothing kept, the German lines are read again at 1.5×
  and then 2×; seeking while paused into a line not read yet shows it; the box holding the video goes
  fullscreen and lines go on showing (said as not checked when the hidden window cannot get focus,
  as in `media.mjs`).

The test pages have no `controls`: in the hidden test window, Chromium's own video controls hold the
page to about one frame a second, and the reader looks at every frame the video shows (W38).

### `ocr-frames.mjs`: the fixtures' frames as each browser draws them (W42)

```sh
TMPDIR=… node ocr-frames.mjs firefox --lang de,zh,ja     # PNGs in target/ocr-frames/firefox/
node ocr-accuracy/frames.ts target/ocr-frames/firefox --lang de [--path detector] [--opt softSpace=0]
```

Captures the bottom 40 % of each fixture line's frame, 640 and 960 wide, the way the reader draws it
(paused in the middle of the line, 0.2 s after it appears, and while playing), so the same frames can
be read offline in Node exactly as the live reader reads them (`frames.ts`: the text mask, the boxes
from it, the recogniser; the detector when unsure) and compared between browsers. This found the cause
of German words run together in Firefox (docs/burned-in-subtitles.md section 9).

## `ocr-bench.mjs`: how fast and how complete reading the picture is (W38)

```sh
TMPDIR=… node ocr-bench.mjs chromium                                   # the 38 s fixture
node ocr-bench.mjs firefox --video youtube --seconds 180               # the owner's test video
node ocr-bench.mjs chromium --video bilibili --episode ep32374 --seconds 180
node ocr-bench.mjs chromium --label before --no-build                  # name the result (e.g. from an older checkout)
```

The regression benchmark for SUB-44. Per line of a video: when it appeared, when mitaii showed it,
what it showed; then lines missed, lines shown exactly at once and in the end, character errors,
the delay (min, median, 90 %, max), flicker (a line shown, gone, and shown again), garbled lines, CPU
of the browser's process tree (`--baseline` first plays 30 s without reading), dropped video frames,
and from `ocr:trace` where the time goes (change → sent, settling, recogniser, round trip, frames
looked at and what handed them on). Results go to `target/ocr-bench/<browser>-<video>-<label>.json`.

- **fixture**: 27 Chinese lines made with ffmpeg and libass (38 s, 960×540, 30 fps, Noto Sans CJK 34
  px over a moving gradient with grain): fast back-to-back lines of 0.4–0.6 s, fades, a line growing
  word by word, two-line subtitles. The truth is the script.
- **youtube** (`p8_ZVtJtilQ`, the owner's test video) and **bilibili** (`--episode`, default ep32374):
  the truth comes from a separate reference pass with reading off: the page looks at every frame,
  dates each change of the text mask to the frame, snapshots the settled text and reads it (detector
  and recogniser) once. It is kept in `target/ocr-bench/ref-*.json` (`--fresh` makes it again).
  Lines are scored only as far as the reference got, and the line already on screen when the stretch
  starts is left out (it cannot be dated). For Chinese, reference rows without a Chinese character
  (the detector reading bits of a drawing as "TH" or "•1") are left out when it is used.
- `--ahead on` lets W39's reading ahead run too (off by default, so the live reader is measured);
  `--rate 1.5` plays faster; `BENCH_CHROMIUM_ARGS` adds Chromium switches.
- The video's tab is brought to the front first: closing the welcome tab can leave the helper tab
  in front, and a tab in the background is told of about one frame a second.
- Adverts: on `youtube` and `bilibili` the advert hosts are blocked (Chromium: `Network.setBlockedURLs`
  over CDP; Firefox: a proxy autoconfig that sends them nowhere), skip buttons are clicked and the
  reference pass leaves out frames while an advert shows. A mid-roll that still gets through ends the
  measured stretch early; the report then says how far it got.
- The reference pass also keeps a JPEG of every settled line under
  `target/ocr-bench/shots-<video>-<from>-<to>/` with an `index.json` (start, text, file), so layout and
  recogniser changes can be tried offline on the same pictures.

## `ocr-ahead.mjs`: reading the picture ahead of playback (W39)

```sh
TMPDIR=… node ocr-ahead.mjs chromium                       # setup, local, compare, player: about 4 minutes
node ocr-ahead.mjs firefox --only youtube,bilibili         # real sites, network, about 4 minutes
node ocr-ahead.mjs chromium --only lag --no-build          # which frame a hidden copy draws, at 1–8×
```

A 26 s fixture with 16 fast Chinese lines (ffmpeg, libass, Noto Sans CJK). **local**: on a plain page
the hidden copy must read the whole video while it is paused at the start; played from 0, every
line must show exactly within 0.3 s of appearing, with (almost) nothing read live. **compare**: the
same with reading ahead off (live reading alone, reported). **player**: the file dropped into the
player page, same checks. **youtube** and **bilibili** (only when asked): the owner's video and
罗小黑战记 ep32374; the copy must be made from the site's own stream pieces (path `page`) and read
lines; how far ahead, CPU, memory and dropped frames are reported. Advert hosts are blocked as in
`ocr-bench.mjs`; an advert YouTube serves itself (Firefox) is skipped by seeking it to its end.
`E2E_DEBUG=1` prints the copy's decisions and what it read (times and lengths only); `E2E_PROBE=1`
measures timer ticks and frame callbacks of a detached copy. The video's tab is brought to the front.

`ocr-ahead-probe.mjs --site youtube|bilibili` runs only the page-world half (tee, replica, engine) on
a real site through a throwaway helper extension, without the recogniser, and saves each line's
picture: for looking at the copy alone.

## `probe.mjs`: why does mitaii not work on this site?

```sh
node probe.mjs "<url>" --lang de --sites example.com --play-clicks 1 --seconds 30
```

Opens a real page in hidden Chromium with every host granted and prints, per frame: the videos
(shadow roots included), whether the overlay is there, iframes, subtitle traffic, console errors,
and each frame's session (tracks, choices, message). `--sites` turns on only those sites, as a
learner would (default: every site). `--play-clicks n` clicks the middle of the largest video;
`--start "<js>"` runs a script in every frame to start a player; `--eval "<js>"` reports a value
from every frame at the end; `--no-build` reuses the last build; `--shot file.png`.

`--browser firefox` runs the same in Firefox (top frame only for `--click`, `--start` and `--eval`;
no real clicks). `--tap x,y;x,y` clicks at viewport positions (read off a `--shot`) for buttons a
script cannot reach. `--start` runs in every frame at once, twice (`--start-repeat n`). Every probe
loads the DRM spy and puts Widevine into the profile (`--no-drm` to skip), and prints the spy's report:
key systems asked for and granted, licence, whether the frame reads as black.

Found the hard way: a hidden window needs focus emulation or some players never load; a browser
left over from an interrupted run keeps the debugging port, so the launcher now refuses to start
over it.

## `wave5.mjs`: gender colours, kanji, two people talking (W29)

```sh
node wave5.mjs chromium --shots /tmp/shots
node wave5.mjs firefox --only gender,kanji,speakers
```

About two minutes per browser, on the local site with the usual test build and a fresh profile. Under
`--shots` it writes the gender screenshots: dark and light theme over a white and a black picture.

- **gender** (LANG-23). The setting is off by default, in storage and on screen. It is turned on in
  Settings → General with the “Colour nouns by gender” switch, by a click as a learner would.
  - Nouns take the computed der/die/das colours on lines that hold all three genders, and the
    learning-state underline stays.
  - A real pointer over a noun turns it white, with and without its popup, and it takes its colour
    back after the pointer leaves. The word cursor (`]`) turns it white too.
  - The colours are the same in both themes, over a white and a black picture.
- **kanji** (DICT-04). The target language is Japanese, and 物語 is pinned.
  - The Characters section shows each kanji's on and kun readings, its meanings, and the facts line
    (“14 strokes · school year 2 …” for 語).
  - With French as the meanings language, the meanings are the French ones.
- **speakers** (MINE-10). An ASS file is dropped on a bare video, and three lines are mined:
  - one that overlaps another speaker's line;
  - one with dialogue dashes;
  - one plain line.

  The first two carry the speakers flag and show “Two people talking.” in the review page's Inbox.
  The plain line has no flag and is not in the Inbox.

### A real pointer (`lib/mouse.mjs`)

`moveMouse(b, urlPart, x, y)` moves the pointer so that the page's `:hover` follows it.
- **Chromium:** puppeteer's `page.mouse`.
- **Firefox:** the move is sent from the parent process with the browser window's
  `synthesizeMouseEvent('mousemove', x, y, {}, {})`, at the tab's position in the window. The page
  gets a trusted move. Firefox 162 no longer has `windowUtils.sendMouseEvent`, which older tests
  used. The helper falls back to it on older versions.

## `real-site.mjs`: the overlay on a real site without DRM (PLAT-10, W29)

```sh
node real-site.mjs chromium                       # Wikimedia Commons
node real-site.mjs firefox --site ard --shots /tmp/shots
```

About a minute per browser and site. The build grants every host (`WXT_E2E_ALL_SITES=1`), and mitaii
is turned on for that one site only. Each run checks the line from the site's own subtitles, a word
lookup, and a mined sentence card. The card's picture, sound, timing and toasts are read back from
the database.

- **commons:** a Wikimedia Commons file page with community-written German subtitles. The video
  comes from another origin without CORS, so no script may read its picture or sound.
  - The card gets the video's poster and no sound.
  - mitaii says why, once each. Chromium: “does not let mitaii record its sound”. Firefox: “The
    recording was silent”.
- **ard:** an ARD Mediathek programme.
  - The player fetches EBU-TT-D subtitles as `text/xml` from an address without an extension, and
    mitaii's TTML sniffing picks them up.
  - The card gets a real frame and the sound of the line.
  - ARD's own subtitles stay on under mitaii's line until they are hidden with the “hide this”
    picker.

## `bilibili.mjs`: Bilibili (W29 facts, W30 adapter)

```sh
node bilibili.mjs chromium --shots /tmp/shots
node bilibili.mjs firefox --only video,screen,parts,bangumi
```

About five minutes per browser, logged out, from Germany, with the network. The script turns mitaii on
for bilibili.com only and picks its videos live, so it keeps working as the lists change:

- **video:** the first video on Bilibili's popular list with a Chinese track. Its lines must show over
  the video, each checked against the track's own file. Hovering a word opens its popup. E saves a card
  whose source is `bilibili` with the video's id and plain address, with a picture from the video (not
  black) and the line's sound. The page's frames are also read through a canvas (W29's fact).
- **screen:** Bilibili's web-fullscreen and fullscreen. The overlay must stay inside the player, the
  element at the middle of the line must be the overlay (no danmaku or control on top of it), and the
  line must end above the control bar. In Firefox the player's own fullscreen button does nothing when
  clicked from script. The script then focuses the tab and calls `requestFullscreen()` on the player
  container, the element the button makes fullscreen in Chromium. Firefox has not granted that yet, so
  the step is reported as not checked there.
- **parts:** a popular multi-part video whose part 2 has a Chinese track. Clicking part 2 in the page's
  list must give a new overlay with part 2's lines. A card from part 2 must be for `BV…:p2` at
  `…/?p=2`, and that address with `&t=` must open part 2 at that second ("Replay the moment").
- **bangumi:** the first of 灵笼 第一季 `ep277090`, 新世界加载中 `ep1840773` or 片场日记2 `ep775776` that
  plays logged out and has no track. It must say so: either the adapter's plain message, or W31's offer
  to read the picture (SUB-44), which appears once that is built.

Notes:
- Bilibili may redirect to `/en/video/…` for an English browser. Some entries on the popular list are
  episodes that redirect to a bangumi page, so they are skipped.
- A bare `video.play()` issued before Bilibili's player has set itself up is paused again in Firefox,
  so the script waits 3 s and starts the video with `window.player.play()` (W29).
- Firefox's remote protocol has once timed out while the script asked for an episode's details. The
  next episode in the list is then used.
- After several runs in a row, Bilibili's video in Firefox stayed paused at about 1 s and the run failed
  with "the video did not play". Possibly a limit on logged-out viewing from one address; not
  investigated. The driver's tab is found by its host, because one popular video moved to an address
  without its id after loading.

## `run.mjs`: YouTube

One flow, run against real YouTube in a real browser: subtitles appear, a word
can be looked up and the video pauses, a word and a sentence are saved as
cards, and a review session schedules them.

```sh
bun run engine                       # once, and after changing Rust code
node run.mjs chromium                # German
node run.mjs firefox --lang ja       # Japanese in Firefox
node run.mjs chromium --lang zh --shots /tmp/shots
```

The script builds the extension itself. Options: `--video <id>`, `--seek <seconds>`,
`--word <n>` (which word of the line to look up), `--shots <dir>`, `--visible`.
`CHROMIUM` and `FIREFOX` choose the binaries.

`--auto` (SUB-40, W26) plays a video whose only captions in the language are YouTube's automatic
ones (default: a ten-minute German cooking video, `9hW62Hhc3WI`, seek 60 s); the script first checks
the player's own caption list has no human-made track in the language, then runs the same flow
(line, translation, lookup, mining, review, card sound). Automatic captions come in YouTube's short
chunks (“Löffel Pfefferkörnern und einem”), without capitals or punctuation in places.

```sh
node run.mjs chromium --auto
node run.mjs firefox --auto
```

Things that are not obvious, all found the hard way:

- **A full browser is required.** YouTube serves empty captions to headless ones.
- **Firefox is driven over its developer-tools debugging port**, as Mozilla's
  `web-ext` does. The automation protocol (WebDriver BiDi) marks the browser as
  automated, and YouTube then refuses to play.
- **The window is hidden on Hyprland** (a special workspace that is never
  shown); on other desktops it is visible. Hidden Firefox runs under XWayland,
  because a hidden Wayland window never starts playback.
- **Adverts can run for minutes** before the video; the script waits them out.
- This is not part of `bun run test`: it depends on a live site and takes a
  minute or more per run.

## `a11y.mjs`: contrast and the accessibility tree (UX-03, W32)

```sh
node a11y.mjs chromium [--shots DIR]
node a11y.mjs firefox            # runs itself twice: light, then dark
```

About 4 minutes per browser and theme pair. Injects axe-core (dev dependency, MPL-2.0) through the
debugging protocol into the toolbar popup, every settings section, the review, subtitles, welcome and
player pages, and on the local video page into the overlay's line, word popup, word panel (Enter),
cheat sheet (Shift+?) and transcript (Shift+T), in the light and dark page theme and the overlay's
light and dark panel theme. Fails on any WCAG 2.2 A/AA violation; contrast axe-core cannot decide
(text over a picture or video) is listed to look at in the screenshots. Then reads the tree a screen
reader gets (Chromium `Accessibility.getFullAXTree`, Firefox's accessibility actor): controls without
a name fail; headings, landmarks and live regions are printed, and learned-language text must carry
its `lang`. It does not run a screen reader.
Since wave 10 (W52) it also opens the reader's reading screen on a pasted German text, with its
three panels (Text settings, Bookmarks and notes, Words in this text) open, and checks it the same
way (German text must carry `lang="de"`).
Since wave 11 (W59) it also imports a one-page Japanese volume with its text as a `.mokuro` file
(the generated demo page) and checks the manga reading screen with its page settings open (Japanese
text must carry `lang="ja"`).


## `wave7-review.mjs`: reviews at scale (W36)

```sh
node wave7-review.mjs chromium
node wave7-review.mjs firefox --only start,toast,seed,migrate,export --cards 5000 --frames 1000
```

About two minutes per browser, with a fresh profile and the usual test build. Steps:

- The move of frames into files ran at start-up.
- E on two lines: the mining toast counts the cards saved while watching, and its Review button
  opens the review page.
- Seeding: 3,000 cards are written straight into the database in 0.1.0's format (600 frames of
  16 kB as data URLs). The plan's time, the review and cards pages' time to first content, and
  `navigator.storage.estimate()` are measured.
- The move: `reviews:frames` with `run`. Every seeded frame must come back as a Blob whose SHA-256
  is the seeded bytes', with no data URL left. Then the same measurements again.
- The cards page: only the rows in view are drawn; search, select, suspend; delete one card after
  its confirmation and undo it.
- The toolbar icon's count after a change equals today's plan.
- Sibling control on two cards from one line, a leech made by six "again" answers and parked, and
  the forecast's 30 bars.
- "Download everything": the `.apkg` holds a picture per frame, byte for byte a seeded one.

Each run prints a `MEASURE {…}` line with the before and after figures.

## `wave9-watch.mjs`: the watching tools (W44)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-watch.mjs chromium --shots target/wave9/w44
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-watch.mjs firefox --shots target/wave9/w44
```

About a minute per browser, on the local site's `w9.html`: a WebVTT file with a voice
(`<v Maria>`), a “[Musik]” line and a “THOMAS:” prefix. The cleanup's sound notes are turned off
first, so “[Musik]” stays. Steps (`--only` takes their names):

- `speaker` (SUB-20): “Maria:” and “Thomas:” above their lines; the line is the words alone.
- `sound` (SUB-20): “[Musik]” is dimmed with no words; D and A step over it.
- `missed` (SUB-16): H just after a line began goes back to the line before and shows it; a
  knowledge record gets `listenMisses`.
- `bookmark` (SUB-18): B bookmarks the playing line without pausing; the transcript's “Bookmarked”
  toggle shows that row only; `cards.html#saved` lists it with its moment, Make a card and Remove.
  axe-core runs on the overlay with the transcript and on the list.
- `listen-first` (SUB-08): the line being said is held back (“• • •”), shows once it has ended, and
  Q shows a held line at once.
- `hover` (UX-05): a real pointer (`lib/mouse.mjs`) resting on a word with a 600 ms delay: closed at
  250 ms, open after; with click-only on, resting opens nothing and a click opens the word.
- `easy-read` (UX-05): the line's font is the easier-to-read stack, with wider spacing.
- `phrase` (SUB-17): Shift-drag from “nach” to “Hause” says “Let go to look up …”, opens the phrase,
  and E saves one card for it.
- `a11y`: axe-core on the speaker line and on the sound line.

## `ocr-pause.mjs`: the word panel on a line read from the picture, paused (W44)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/ocr-pause.mjs chromium --shots target/wave9/w44
```

Downloads the text reader (23 MB, needs the network), opens the Chinese burned-in video in the
player page, clicks a word of the first line read (the panel pins and the video pauses), then watches
10 s. It counts how often the reader sent its cues again (each copy rebuilds the transcript list) and
fails if the panel closed. Before the fix in `setCues` the panel closed 1.75 s after it opened, at the
first copy; after it, it stays open through all of them (6 copies in 10 s in Chromium 159).

## `wave9-setup.mjs`: setting up (W47)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-setup.mjs chromium --shots target/wave9/w47
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-setup.mjs firefox --shots target/wave9/w47
```

About two minutes per browser, with a fresh profile and the usual test build. Settings open in a
tab of their own (`options.html?w47`, so the harness's helper tab is left alone). Steps (`--only`
takes their names):

- `search` (UX-10): “retention” typed in the search on the About tab lists “Target retention”; a real
  Enter opens Reviews and focuses the value, which is marked. “zzzzqq” says nothing matches.
- `coach` (ONB-09): on `plain.html`, no tip before the first hover; after it, “Press E to save this
  word …” at the top of the video, with “Got it” and “No more tips” and said once to a screen
  reader. “Got it” saves it as done; after a reload and another hover it does not come back. “Show
  tips again” in Settings starts the tips over.
- `perlang` (UX-11): “Settings for” Japanese and “Blur the translation” off, through the page;
  `watching.languages` holds it for Japanese only. The translation is blurred over the German video
  and clear over `lang-ja.html` (that page has no translation track, so the check reads the
  overlay's translation line, not a picture); a German value set while the German video plays shows
  at once.
- `level` (ONB-11): A1 in Settings → What you know takes about 560 German words as known (the count
  on the page equals the words in the database logged with `onboarding:level-preset`; the word
  panel's reason says “from the level you chose”); Undo takes every one back.
- `paste` (ONB-08): a pasted German text shows its words first (no name, no number, the sample
  marked `lang="de"`), and nothing changes until “Take them as known”, which seeds them with
  `onboarding:pasted-text`.

A page-side helper must not use `eval`: the extension page's CSP refuses it in Firefox, and there the
evaluation came back empty instead of failing. The ui-sdk selects are picked by a click on the trigger
and on the option, and the helper checks the select shows the pick before going on.

## `wave9-dict.mjs`: the dictionary page and the word panel's dictionary tools (W45)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-dict.mjs chromium --shots target/wave9/w45
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-dict.mjs firefox --shots target/wave9/w45
```

About two minutes per browser, on the bundled German and Japanese packs and the local site's
`w45.html` (a German WebVTT file written by the script). The welcome page is left open: after a
fresh build Chromium was seen to open it in the driver's own tab, and closing it then detached that
tab. Steps (`--only` takes their names):

- `search-de` (DICT-18): `dictionary.html?lang=de`: Hund first for “Hund”, gehen “as ‘ging’” for
  “ging”, Hund in the top three “by meaning” for “dog”, only words starting with Hun for “Hun*”.
- `search-ja` (DICT-18): 食べる by word, たべる, taberu, はし (橋, 箸 in the top five), 食べ*, dog (犬) and
  koohii (コーヒー). Each search's time in the background (`data-search-ms` on the page) is logged;
  the step fails if one takes 100 ms or more.
- `panel`: the word panel shows 食べる pinned, with its links out (Jisho's address checked) and no
  “Open in dictionary”; 犬 shows its “insulting” usage chip (JMdict `derog`, DICT-21); “Make a card” saves a card whose
  source is `dictionary:ja`.
- `nested` (DICT-17): with German explanations in German, a word of Hund's definition, clicked from
  the keyboard, opens a small lookup with the focus inside; Esc closes it and the focus is back on
  the word.
- `history` (DICT-16, DICT-20): on the local video, `]` `]` and Enter open “Hund”; the lookup is kept
  in `mitaii-lookups` with its line and moment. With the video playing, the panel's Duden link is
  clicked: the video still plays and (Chromium) a Duden tab opens. Firefox does not open a tab from a
  scripted click, so it says “link tab: NOT CHECKED” and checks the address only. The page's “Looked
  up” tab lists the lookup with its sentence and its link back.
- `a11y`: axe-core on the search with results and the word panel, and on the history.


## `wave9-read.mjs`: the reader (W46)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-read.mjs chromium --shots target/wave9/w46
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave9-read.mjs firefox
```

About three minutes per browser on a fresh test build, with the bundled German and Japanese packs.
The script makes its own files: a Japanese EPUB (zipped with `fflate`, with ruby, a right-to-left
spine, a style sheet and a `<script>` that must not run) and about 300 KB of Japanese
text. Files are handed to the page's file input as bytes, since a hidden browser has no file dialog.
After the welcome tab closes, Chromium sometimes detaches the driver's tab; the script then drives a
new tab, as `ocr-ahead.mjs` does. Steps (`--only` takes their names):

- `paste` (READ-03): three German paragraphs pasted on `reader.html`, every word coloured.
- `mine`: pointing at “Katze” shows its meaning, a click pins it, E saves a card whose sentence is
  the sentence around the word, whose context is the paragraph, and whose source is
  `reader.html?doc=…&ch=0&b=0`.
- `mark` (READ-16): “Mark page as read” records one exposure per word on screen that was not looked
  up (none for Katze); pressing it again says the page is already counted and records nothing.
- `position` (READ-07): 60 paragraphs, scrolled to paragraph 30 and opened again from its address:
  the same paragraph is at the top (±1) and the words read are shown.
- `look` (READ-06, with `position`): sepia, the plain font and a larger size from “Text settings”,
  the same after opening the text again.
- `epub` (READ-01, READ-05, READ-18): the book opens in vertical columns, its chapter is in the
  chapter list, 生物 under the book's ruby なまもの is looked up as 生物|なまもの, the popup sits
  beside the column, the furigana hide once the word is known, and the book's script did not run.
- `remove`: the book is gone from the list after confirming.
- `timing`: the 300 KB file: milliseconds from choosing it to the first coloured words, how many
  paragraphs were analysed (only those near the screen), a jump to the middle, and the worst frame
  over 40 screens of scrolling. Logged, not checked against a limit.

Screenshots with `--shots`: `paste`, `popup`, `mark`, `position`, `look`, `epub-vertical`,
`epub-known`, `long-japanese`.

## `wave10-manga.mjs`: manga and comics (W48)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-manga.mjs chromium --shots target/wave10/w48
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-manga.mjs firefox --shots target/wave10/w48
```

The script draws its own volume in the page: six 1000 × 1500 pages with panels and white bubbles
holding Japanese in vertical columns (a canvas with the system's Noto Sans CJK JP; the font must be
installed), packs them as a CBZ (entries shuffled, so the import has to sort them) and writes a
`.mokuro` file in Mokuro 0.2.5's format with the text of every bubble. Two pages are also written as
loose PNGs with an older Mokuro HTML page, and as a hand-written two-page PDF holding one JPEG each
(made with `ffmpeg`). Files are fetched from the local site and handed to the page's file input (or
dropped on the page) as a learner would; the site serves them under ASCII names, the files keep
their Japanese ones. Steps (`--only` takes their names; the import always runs):

- `import` (MANGA-01, MANGA-14): the CBZ and the `.mokuro` together become “テスト 1”: six pages in
  natural order at their size, text on every page from Mokuro 0.2.5, Japanese, right to left.
- `drop`: two pictures dropped on the page become the volume “drop”.
- `html` (with `drop`): the older Mokuro HTML alone adds text to both pages of “drop” (`mokuro 0.1`)
  and makes it Japanese.
- `pdf`: “Comic 2.pdf” becomes a two-page volume drawn at the scans' size (1000 × 1500 JPEGs).
- `views` (MANGA-07): one page; ← is the next page in a right-to-left volume, → goes back; the
  wheel and a click on the page's left part turn; two pages with page 2 right of page 3 and the
  cover alone; the strip with every page under the other; fit width; the volume opens again at the
  page it was left on.
- `hover` (MANGA-03 to -06): 天気 sits in a `vertical-rl` column with `lang="ja"` and transparent
  ink, its popup (“weather”) beside the column; D goes through the bubbles in reading order (right to
  left, top to bottom) with the focus on each, then on to the next page; a bubble given furigana
  (written into the database) reads 生物 as 生物|なまもの.
- `mine` (MINE-17): E saves a card whose sentence is the bubble's joined text, whose picture is the
  panel with the bubble outlined in orange (counted in the picture, which is saved next to the
  screenshots), and whose link opens the page with the bubble shown and focused.
- `correct` (MANGA-09): a bubble corrected in place; the correction is stored beside the text as
  read, the layer shows it, the card from that bubble follows; Undo puts both back.
- `mark`: “Mark page as read” records one exposure per word; again, nothing more.
- `words` (MANGA-10): the volume's word list with its numbers; Save card on a row makes a card with
  the picture of its bubble.
- `big`: a 300-page volume of about 150 MB (noise pictures made by `ffmpeg`, stored uncompressed
  with `zip`): stopping the import part way keeps no page; then the whole import, timed, with the
  longest frame while it ran; it opens at page 151; it is removed again to give the space back.
  Logged, not checked against a limit.

Screenshots with `--shots`: `drawn-page-2`, `library`, `single`, `spread`, `strip`, `popup`,
`bubble-keys`, `card-picture` (the card's picture itself), `card-link`, `correct`, `words`,
`pdf-page`, `big-library`.

## `wave10-review.mjs`: new kinds of review question, typed answers, the own memory curve (W50)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-review.mjs chromium --shots target/wave10/w50
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-review.mjs firefox
```

About three minutes per browser on a fresh test build. The script makes a 30-second video whose
sound is each German line, read by `espeak-ng` when it is installed (a tone otherwise; `ffmpeg` is
needed either way). The welcome tab stays open: Firefox has been seen to drop the helper tab, and the
welcome page is the extension page it is reopened from. Steps (`--only` takes their names):

- `mine`: E on “Wir gehen morgen zusammen ins Kino.” while it plays; the card gets its recording.
  It is then written as a two-week-stable word card for “Kino” in that line (its sound and picture
  kept), as weeks of reviews would make it.
- `listen` (SRS-05): the card is asked by ear: no text before the answer; “Play again” plays the
  card's own recording, decoded in the page and checked not to be silent (RMS over the first 1.5 s).
- `cloze` (SRS-06): at the next repetition, mature, it is a gap in the line; the blank hides “Kino”;
  A plays the recording, again not silent.
- `typed` (SRS-18): with typed answers on for German, the field has focus; “Kno” is “Nearly”: the
  difference is shown, Hard is proposed and focused, and Space answers Hard.
- `fit` (SRS-02): about 830 answers of a learner who forgets twice as fast as the standard curve
  expects (90 cards, written into the review log 40 days ago and earlier) and 300 cards under review.
  Opening the review page fits the curve by itself in a worker (the optimiser's own WebAssembly
  module); the stored fit predicts the answers better (log loss), and the note says how many
  reviews a day change. “Back to the standard curve” turns it off; on the cards page's Memory view
  the curve is “kept but not used”, “Use my curve” turns it on again, and “Fit to my reviews” runs
  on demand (finding nothing better on the same answers, which it says).
- `book` (READ-22): eight paragraphs pasted in the reader; “Bahnhof” in the seventh mined with E;
  as a due card its answer shows the paragraph with the line marked, and “Open the book here” opens
  `reader.html?doc=…&ch=0&b=6` on this install with that paragraph at the top. A script's click on
  the link opens a new tab in Chromium; Firefox opens none for it, so the script then follows the
  link's address in its own tab and says so.

Screenshots with `--shots`: `listen`, `cloze`, `typed`, `fit-note`, `memory`, `book-answer`,
`book-opened`.

## `wave10-mining.mjs`: the lines around, clips, saved moments, after watching, Anki (W51)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-mining.mjs chromium --shots target/wave10/w51
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-mining.mjs firefox
```

About five minutes per browser, the test build included. The script writes its own German track (ten lines, one every 4 s) and a page that plays
the site's `video.mp4` unmuted (the browser itself is muted), so sound and clips have something to
record. It runs a fake AnkiConnect, a small HTTP server on AnkiConnect's own port 127.0.0.1:8765 that
speaks its JSON API (version 6) and refuses any `Origin` that is not an extension's, as the add-on does
by default; the local site therefore moves to port 8764 (`setUp(…, { sitePort })`). Steps (`--only`
takes their names; `a11y` runs axe-core inside `episode` and `anki`):

- `mine` (MINE-08, MINE-09): with the lines' sound and clips switched on, “Garten” is clicked and saved
  with E while its line plays; the card keeps the line before and after as text and their sound, and a
  WebM clip (over 10 KB, starting at the line, longer than 3 s) that decodes on the review page at
  480 px at most.
- `saved` (SUB-78): B saves line 5 while it plays (the video does not pause); the saved line keeps its
  lines around and its picture and sound, which the cards page's “Bookmarked lines” tab shows; a card
  for “Buch” made from it there gets the picture and sound, and the saved line's own copy is gone.
- `episode` (MINE-13, MINE-14, MINE-18, MINE-22): “Berlin” is looked up, the video plays to its end at
  4×; the end card's “Words to learn from this video” opens `episode.html`: German words with `lang`,
  a value and why, the best scene with the word marked, and the note that a card was made for the word
  looked up (the switch is on). Three lines ticked under “Show all lines” become three cards in one go:
  “Made 3 cards (1 with picture or sound, 2 text only)” (line 5 takes the media of the card made from
  it), the text-only ones flagged; Undo takes all three back.
- `anki` (MINE-21, ONB-06): Settings → Cards and Anki connects (the test build already has the
  `127.0.0.1` permission, so the panel connects by itself; the browser's prompt behind “Connect to
  Anki” needs a person and is not part of the run), chooses deck “Mining” and note type
  “mitaii Deutsch” (its six fields mapped by name), sends: the Garten note has the word in bold in its
  sentence and `[sound:…]` with the file uploaded first; a second send sends nothing. Reading the deck
  “Deutsch::Wörter” by its field “Front” says “1 known, 1 learning” (Hund at 40 days known, Kaffee at
  4 days learning, Garten new and skipped); no write action reached the fake server, and every request
  came from the extension's origin.

Screenshots with `--shots`: `saved-line`, `endcard`, `episode-words`, `episode-made`, `anki-settings`,
`anki-read`; the facts of each step go to `wave10-mining-<browser>.json` next to them.

## `wave10-manga-ocr.mjs` and `manga-ocr-bench.mjs`: reading manga pages from their pictures (W49)

Both build the test extension with `WXT_E2E_VOICES` (Hugging Face granted up front, so the models
download without a prompt), open the manga page and call the page reader the test build exposes
there (`globalThis.mitaiiMangaOcr`); the real models are downloaded each run (about 23 MB).

`node wave10-manga-ocr.mjs <chromium|firefox> [--shots dir] [--only status,prepare,read,cancel] [--no-build]`

- `status`: the Japanese reader says 23.1 MB to download and its licence (PaddleOCR PP-OCRv6,
  PaddlePaddle, Apache-2.0); Korean is not offered.
- `prepare`: the download reports progress and ends ready.
- `read` (MANGA-02, MANGA-04): `manga-ocr/fixtures/demo-ja.png` (three bubbles of vertical Japanese
  with furigana, made by `manga-ocr/make-pages.py --demo`) is read in the page's worker: three blocks
  in reading order, CER at most 5 %, the furigana not in the text, 今日=きょう, 本当=ほんとう,
  明日=あした and 猫=ねこ among the readings (small kana may come out large: きよう counts), each
  column's corners inside its bubble, and no frame of the page longer than 200 ms while it reads.
  Screenshot `read`: the page with the columns outlined and the text and readings found.
- `cancel`: a read aborted 50 ms after it starts rejects with `AbortError`; the next read finds the
  three bubbles.

Passes in Chromium 159 and Firefox 162 (2026-12-20): CER 0.0 %, 9 of 11 readings, about 6.5 s a page
once the models are loaded, longest frame 18 ms. Firefox refuses `new Function` in an extension
page, so `manga-ocr/in-page.mjs` builds the code it runs there in Node and sends it as source.

`node manga-ocr-bench.mjs <chromium|firefox> [--set synth|pc] [--pages N] [--only ja-v,de-h] [--no-build]`
reads the benchmark pages (made first with `manga-ocr/make-pages.py` and `manga-ocr/pepper-carrot.py`
into `target/wave10/w49/bench/`; see the top of the script and docs/manga-ocr.md) and prints per
group the character error rate, blocks missed and invented, furigana right, side text kept apart, and
seconds per page with the models loaded; the results go to `target/wave10/w49/bench-<browser>-<set>.json`.

## `wave11-manga.mjs`: manga-ocr, side text, reading on import, scanned PDFs (W59)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave11-manga.mjs chromium --shots target/wave11/w59/shots
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave11-manga.mjs firefox --shots target/wave11/w59/shots
```

Needs local copies of the models (nothing is downloaded from Hugging Face): the page reader's in
`target/w27/models/` (as `ocr.mjs`) and manga-ocr's int8 export in `target/wave11/w59/models/manga-ocr/`
(`encoder_model_int8.onnx`, `decoder_model_int8.onnx`, `vocab.txt`, from the commits pinned in
`lib/ocr/manga/catalog.ts`), plus the synthetic bench pages `ja-v-00` and `de-h-01` in
`target/wave10/w49/bench/synth/` (`manga-ocr/make-pages.py`). The script serves the models itself on
port 8791 and points the test build's downloads there (`globalThis.mitaiiMangaOcrHost`).
`--only status,install,read,library,import,side,scan,remove`.

- `status` (MANGA-18): for Japanese, manga-ocr's size (116.6 MB), licence, author and training data.
- `install`: the page reader, then manga-ocr with the connection cut in the encoder's fourth 8 MiB
  part; the next download fetches neither the vocabulary nor the decoder again, asks for the encoder
  from byte 25 165 824 and counts the three stored parts; then ready.
- `read` (MANGA-18, MANGA-04): `manga-ocr/fixtures/demo-ja.png` with manga-ocr: three blocks without
  a character wrong, the furigana kept as readings; the synthetic page `ja-v-00` with and without it
  (CER on its bubbles, seconds a page). Screenshot `read`.
- `library`: both downloads listed as downloaded, manga-ocr with Remove.
- `import` (MANGA-16, MANGA-02): a two-page CBZ imported as Japanese (chosen in the list while German
  is learned) with "Read the pages as they are imported" on: every page gets text, by manga-ocr.
- `side` (MANGA-12): in that volume, sound effects are not drawn until "Sound effects and side notes"
  is on; then dashed with their title; off again, gone. Screenshot `side`.
- `scan` (READ-24): a PDF holding one scanned German page, chosen in the reader, opens in the manga
  reader as a book volume and is read there. Screenshot `scan`.
- `remove`: manga-ocr removed, the page reader kept.

Passes in Chromium 159 and Firefox 162 (2026-12-20): the download cut and resumed, ready in 3–6 s
from the local server; the demo page without an error (3.7–3.8 s a page alone, 7.0–7.7 s with
manga-ocr), `ja-v-00` without an error both ways (6 s alone, 17–18 s with manga-ocr); the imported
volume read page by page as it came in; 3 of 3 sound effects drawn by the switch; the scan read with
9 blocks. Once in Chromium, on a machine loaded with other runs, the manga tab vanished while the
imported volume was being read (no crash event was caught then; the script now prints the page's
crash, errors and the open tabs if it happens again); the reruns passed.

## `wave10-reader.mjs`: the reader, finished (W52)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-reader.mjs chromium --shots target/wave10/w52
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-reader.mjs firefox --shots target/wave10/w52
```

A fresh test build with the bundled German and Japanese packs. The script writes its own pages into the
local site's folder (`/reader-site/`: a page with three German paragraphs, a news article with a
menu, an advert, a picture and a footer) and makes its files itself: a German EPUB of three chapters
(zipped with `fflate`, with a picture), Japanese text, and two PDFs (text, and a "scan" of boxes
only). The right-click menu cannot be clicked from a test, so a test build answers
`readerMenu:items` and `readerMenu:click` (`lib/reader/context-menu.ts`), which run the same code as
a click on the item. The welcome page stays open (Firefox has been seen to drop the helper tab, as
in `wave10-review.mjs`), and tabs are brought to the front after each visit, as in `ocr-ahead.mjs`:
a background tab gets about one frame a second. Steps (`--only` takes their names):

- `menu` (READ-20): the two items and their contexts; "Read selection" on the local page opens the
  selected paragraph alone in a new reader tab, with the page as its source; the page's HTML is the
  same afterwards and has no mitaii element (page lookup is off there).
- `article` (READ-02): "Open this page" on the news page: its title without the site's name, its
  two headings, none of the menu, advert or footer; the picture loads only after "Show pictures from
  the web"; listed as a web article from 127.0.0.1.
- `cursor` (READ-19): `]` four times, `[` once (the live region says the word, with `lang`; the
  popup is open), D to the next sentence's first word, E saves a card of it.
- `marks` (READ-07): three selected words highlighted with a note (the note field has focus), B
  bookmarks the place; both stored with the text, drawn again after reopening, listed; "Go there"
  brings the highlight back on screen after scrolling to the end.
- `paged` (READ-05): 60 German paragraphs in pages: Page Down, the wheel and the "Next page" edge
  each turn one page; a larger text makes more pages with the same word on screen; back to
  scrolling, still on screen. Then Japanese in vertical pages: Page Down moves on.
- `analysis` (READ-08, READ-09): the EPUB's "Words in this text": the share known, words worth
  learning before the chapter, the recurring new words (Leuchtturm among them), each chapter's
  estimate; "Make a card for Leuchtturm" saves a card from the book's sentence.
- `aloud` (READ-11): a stand-in device voice is put into the page (hidden browsers have no voices;
  it reports word starts as a real voice does). Checked: the first sentence and its words lit, on to
  the next sentence, "Next sentence", "Pause" (nothing said for a second) and "Go on", a click on a
  word goes on from there, a faster speed is used, "Stop" takes the light away, and starting again
  from the word cursor begins at that word.
- `pdf` (READ-04): the text PDF opens with its title, lines joined, page numbers left out, chapter
  "Pages 1–3"; the scan says it has no text.
- `backup` (READ-21): `backup:now`, the EPUB removed from the list and the article's marks dropped,
  `backup:restore`: every text, chapter, picture, mark and note as before (compared field by field),
  the book opens again and the highlight is drawn. Then "Download everything": the zip has
  `reader/index.json` and the book's chapters.

Screenshots with `--shots`: `menu-selection`, `article`, `cursor`, `marks`, `paged`,
`paged-vertical`, `analysis`, `aloud`, `pdf`, `restored`.

## `wave10-subs.mjs`: the subtitle toolbox (W53)

```sh
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-subs.mjs chromium --shots target/wave10/w53/shots
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave10-subs.mjs firefox --shots target/wave10/w53/shots
```

About a minute per browser after the build, on pages it writes into the local site: `w10s.html` (German lines with
a typo in the first, a 9.5 s silence holding a “[Musik]” note, and three more lines), `w10join.html`
(a sentence broken across two lines), `w10ja.html` (Japanese), `w10bare.html` (a `<video>` straight
in the body) and `w10drm.html` (the same video with ClearKey media keys set, as a copy-protected site
does). Steps (`--only` takes their names):

- `fix` (SUB-70, SUB-71, SUB-72): ✎ on the transcript row opens the line editor (axe-core runs on
  the overlay with it open); the fixed text shows on the video, is kept in `subtitleFixes` for the
  page's title key and marks the row; the transcript's “With notes” view shows “[Musik]”; its SRT
  button's file (caught before the browser saves it) is the fixed track; Z undoes the fix, Shift+L
  and Ctrl+Enter fix the line showing again, and it is still fixed after a reload. Shift+S opens the
  subtitle manager: its Tools section says one line is fixed (axe-core on it), and with the lines
  moved 2 s there (`session:offset`) its “Save the lines: SRT” file starts at 00:00:03.
- `cover` (SUB-14): Shift+C shows the cover bar; the arrow keys move it until it is over mitaii's line,
  and the element on top where they meet is the line's; after a reload it is where it was; Shift+C
  hides it, and it stays hidden after a reload.
- `tidy` (SUB-73): the broken sentence shows as one line, from the first cue's start to the second's
  end.
- `map` (SUB-15): a new learner knows none of the words, so the paused video shows the difficulty
  strip with spots; the last spot jumps past the silence and the video stays paused.
- `silence` (SUB-24): on a first viewing nothing is skipped; G turns skipping on for the video, the
  silence is jumped to 0.7 s before the next line with a “… seconds without speech skipped” note,
  Z goes back, and the same silence is then left alone.
- `vertical` (SUB-26): the Japanese line opens a word across first; Shift+V sets it top to bottom at
  the right of the picture, a click opens a word with the panel beside the column, and Shift+V sets
  it back.
- `fullscreen` (SUB-74): a real Shift+Enter (`lib/keys.mjs`) on the bare video puts mitaii's wrapper
  in fullscreen with the video and the line inside, the line on screen; Shift+Enter again leaves it,
  and the video is back in the body with no wrapper left. Chromium in a hidden window needs the window
  manager to give it focus; when it does not, the step says NOT CHECKED (run with `--visible`).
- `drm` (SUB-67): the page's media keys bring the “Copy-protected video” note once; a reload does not
  bring it again.
- `moment` (PLAT-24): a card mined with E on the local page; on the review page, its answer has
  Replay the moment, a `moment.html?u=…&t=…` link; opened, it lands on the local page with the video
  at the line's time.
- `perf`: line colouring's 95th percentile (`lib/perf.ts`) under 16 ms.

Screenshots with `--shots`: `editor`, `manager-toolbox`, `cover`, `map`, `silence-skipped`, `vertical`,
`fullscreen`, `drm`, `review-replay`.

## `wave11-ai.mjs`: follow-up questions, line translations, preparing a whole video, the spending limit (W58)

```sh
cd mitaii   # the repository's root
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/wave11-ai.mjs <chromium|firefox> [--shots target/wave11/w58] [--only chat,machine,literal,depth,batch,accuracy,cap,a11y] [--no-build]
```

No key and no cost: the script starts its own stand-in for an OpenAI-compatible service on
`127.0.0.1:8768` (Chat Completions and Models shapes, answers by the JSON schema's name, 1 000 tokens
in and 200 out per request) and sets AI help to it, with prices entered for its two models, so the real
client code, queue, cache and spend meter run.

- `chat` (AI-06): Shift+W, “Ask a question”, two questions (the second sent with the conversation);
  Esc closes the chat with the focus back on its button; after reopening the page the line's
  conversation is still there.
- `machine` (AI-07): a video without a translation track. Chromium: the Translator API is checked for
  real in the page; when the overlay sees it, the one-click download offer must show and no line may
  go to the AI service; the AI path is then checked with a pair the browser reports `unavailable`
  (German to Latin), or reported as not checked. Firefox: lines come from the AI service. The line is
  labelled “AI translation”, has the learner's `lang` and is blurred.
- `literal` (AI-08): with an English track whose second line adds a dog, the ≠ marker shows on that
  line only; it opens the literal translation and the note; Esc closes it, focus back on ≠.
- `depth` (AI-09): with “plain” chosen, the explanation request asks for short everyday English words;
  with “terse” in the language learned, for terse German notes.
- `batch` (AI-14): a 60-line episode; “Prepare the whole video…” shows lines, requests, tokens, money
  and this month's spending before anything is sent; Start, progress, Stop (nothing sent after); a
  second estimate has fewer lines left; the rest runs to Done; the spend meter has the cost.
- `accuracy` (AI-10): a word pinned with the AI's pick (from an entry with more than one meaning) has “Ask a question” under it; E makes a
  card, counted for the service and model; V gives it another meaning, counted as changed by key.
- `cap` (AI-15): with this month's spending at the limit, Settings → AI help shows the meter at the
  limit; Explain this line and a question in the chat are refused with the limit's sentence and
  nothing is sent.
- `a11y`: axe-core on the overlay with the chat open and with the batch estimate, and on Settings.

## `wave11-library.mjs`: the library, word lists, search, priming, time, goals and drills (W55)

```sh
cd mitaii   # the repository's root
TMPDIR=$PWD/target/tmp flock target/.build.lock timeout 1500 node packages/e2e/wave11-library.mjs <chromium|firefox> --shots target/wave11/w55
```

Fixtures, made at run time: a German video page on the local site (ten lines, “Garten” and “Gärten” in
several), watched part of the way (a word saved with its sound on line 3, “Berlin” looked up on line 9,
left at about 36 s by leaving the page); 30 German paragraphs pasted into the reader and opened at
paragraph 21; a five-page Japanese volume (a CBZ of grey pictures and a hand-made `.mokuro`) opened at
page 3.

- `library` (DISC-09, DISC-02): the library lists the video (“Left at 0:36 of 1:00”, its card, a
  difficulty label with the share known) and the book; “Continue” opens the video a second before
  where it was left (through `moment.html`), the book at its paragraph; the book is removed and put
  back with Undo. With Japanese as the learned language the volume is listed at “Page 3 of 5” and
  “Continue” opens it at page 3.
- `words` (DISC-05): the video's word list, each word with its scene and “Play this moment”; one
  click makes a card, Undo takes it back.
- `prime` (DISC-03): `library.html#prime=<source>` shows the episode's words one at a time with a line
  each and the share known before and after; → moves on, Esc goes back to the library.
- `search` (DISC-08): “Garten” is found in the video and the book, “Gärten” marked as one of its
  forms; “Play this moment” opens the video at the line.
- `panel` (DICT-08, DICT-11): the word panel on the video says how often the word is in the library
  and in this series, and where the learner met it.
- `time` (DISC-13, DISC-14, DISC-10): on the progress page, 30 minutes of listening added by hand
  (kept in `immersionLog`), a goal of 20 minutes a day (“… of 140 minutes this week”), hours listened.
- `drill` (LISTEN-03): dictation of the saved card's line, typed in lower case without punctuation
  and with a slip; the words are marked caught, nearly or missed.
- `a11y`: axe-core on the library's four views and the progress page.

## `wave11-know.mjs`: knowing words: due dots, got it, inference, heard, expressions, compaction (W54)

```sh
cd mitaii   # the repository's root
TMPDIR=$PWD/target/tmp flock target/.build.lock timeout 1500 node packages/e2e/wave11-know.mjs <chromium|firefox> --shots target/wave11/w54
```

Fixtures: the local site's `plain.html` (German lines every 4 s) and `words.html` (“Auf jeden Fall bleibe
ich zu Hause.”); a card made for “Zeit” through the `mine` message and made due by writing its memory
in IndexedDB; words taken as known through the test-only `knowledge:testEvents`.

- `due` (SRS-15): only “Zeit” on the first line has the dot (`.due::after`).
- `gotit` (SRS-16): with the setting on, Y answers the card “good” with `source: 'wild'` in the review
  log, and the dot goes.
- `infer` (KNOW-08): pinning “leider” gives the line's words taken as known (“Ich”, “habe”) an
  `inferred` event (first in `knowledge:history`), a higher estimate and the same state; Settings →
  Knowing words lists the guess; “Take back” returns the estimate to what it was.
- `heard` (KNOW-19): with listen-first on, the second line, held back while said, is recorded as heard
  for “Kino”; its pinned panel says how it is read and caught by ear.
- `expr` (KNOW-16): “Auf jeden Fall” has the bracket marks (`expr-start`, `expr-end`, `expr-new`);
  pinning “jeden” and E: the expression item is looked up, saved, “learning”, and its bracket follows.
- `compact` (KNOW-26): `knowledge:compact` folds everything up to a minute ahead; the log has the rows it
  reports, a dry-run rebuild changes nothing, and the settings page says when it was tidied.
- `ear` (KNOW-27, LISTEN-02): a word missed twice by ear is listed; a title's reading and listening scores.

## `wave11-depth.mjs`: German, Japanese and Chinese in depth (W57)

```sh
cd mitaii   # the repository's root
TMPDIR=$PWD/target/tmp flock target/.build.lock timeout 1500 node packages/e2e/wave11-depth.mjs <chromium|firefox> --shots target/wave11/w57 [--only case,pitch,kanji,spacing,reading,known,hanzi]
```

Needs the de, ja and zh packs built with W57's data (`bun run packs -- de ja zh`): the German pack's
governed cases (`gov:` sense tags), the Japanese pack's `accent` facts and its `strokes.json`
(KanjiVG), the Chinese pack's `strokes.json` (Make Me a Hanzi). Fixtures: the local site's `depth-de.html` (“Ich warte auf den Bus.”, “Er hilft mir
gern.”) and `depth-ja.html` (“生の魚は苦手です。”, “生と死について考える。”, “箸を使って食べました。”).

- `case` (LANG-24): warten's pinned panel has a “auf + acc.” chip with the preposition marked
  `lang="de"`; helfen's has “+ dat.”.
- `spacing` (LANG-54): in a fresh profile (nothing known) the Japanese line has the `mt-spaced` class
  and a left margin before its words; with `wordSpacing: 'off'` it has neither.
- `pitch` (LANG-34): 箸's popup or panel draws the pack's pitch accent (`.pack-accent`).
- `reading` (LANG-37): 生 reads なま in 生の魚 and せい in 生と死 (the quick popup's reading).
- `kanji` (LANG-35, LANG-55): 生's pinned panel has a “Open the page for 生” button per character;
  it opens `character.html?lang=ja&c=生`, which draws 5 strokes with the KanjiVG credit and plays
  them from the start; axe (WCAG 2.2 AA) finds nothing on the page.
- `known` (LANG-36): K over 生 marks it known; the progress page's known-characters line then
  counts 1 and shows 生.
- `hanzi` (LANG-55): `character.html?lang=zh&c=学` draws 8 strokes with the Make Me a Hanzi credit,
  gives the reading xué, and its common words leave out CC-CEDICT's capitalised titles.

Screenshots are taken with the panel open (`case-warten`, `pitch-hashi`). Last run 2026-12-21: 9 of 9
in Chromium 159 and Firefox 162.

The character page is also in `a11y.mjs`'s page list.

## `wave11-langs.mjs`: more languages: Wiktionary packs, right to left, Thai, romanisation, switching (W56)

```sh
cargo run --release -p mitaii-pack -- es ar th ru   # the packs it needs, into packages/extension/public/packs
TMPDIR=$PWD/target/tmp flock target/.build.lock timeout 1800 node packages/e2e/wave11-langs.mjs <chromium|firefox> --shots target/wave11/w56 [--only spanish,arabic,thai,russian,reader,switch] [--no-build]
```

A video per language on the local site, with its subtitle track, and a Spanish page:

- **spanish** (LANG-03): "Escribo" is found through the Wiktionary pack's inflection index (escribir,
  "to write"), "Dámelo" through its attached pronouns (dar).
- **arabic** (LANG-07): the line has `dir="rtl"` and is laid out right to left (the first word right of
  the last), with "2024" and "Ahmed" inside it; الكتاب looks up كتاب, "book"; `[` starts the word
  cursor at the right end and moves left, `]` moves back.
- **thai** (LANG-08): ผมไม่เข้าใจภาษาไทย, written without spaces, is drawn as the pack's words and
  เข้าใจ looks up "to understand".
- **russian** (LANG-11): words not known yet carry their BGN/PCGN romanisation above them (книга,
  "kníga"); marked known, the word loses it. Привет, an interjection, is plain text (KNOW-18).
- **reader** (LANG-07, LANG-11): the same Arabic pasted into the reader is laid out right to left, the
  cursor keys follow the screen, and words not known yet carry their romanisation.
- **switch** (LANG-12): learning German on a Spanish page, the toolbar popup says "This looks like
  Spanish. Switch?" (the browser tells a page's language a moment after loading, so the popup is
  opened again until it does); switching makes Spanish the language learned, "Your languages" lists
  Spanish and German, one click switches back, and the language list shows each language's tier.

## `wave12-popup.mjs`: the toolbar popup (UX-08, UX-14)

```sh
packages/e2e/slot.sh wave12-popup <chromium|firefox> [--only states,places,search,read,a11y] [--shots <dir>]
```

The popup is opened in a background tab, so the web page beside it stays the active one it looks at.

- **states**: for a new learner on a video (the vocabulary check offered, no estimate, no Review
  button), later (words known, cards to review; English dark, German light), on an article with
  mitaii off, and on one of mitaii's own pages. Nothing sticks out or is cut, and it stays under 460 px
  with a video (the browsers' limit is 600).
- **places**: three pages in front and the rest behind More; opened twice, Manga comes to the front.
- **search**: `/` starts it; "Garten" is found in the dictionary and Enter opens it there; "hover pause"
  opens that setting; "learn span" offers Spanish; a switch is turned from the search.
- **read**: "Read this page" opens the article in the reader.
- **a11y**: axe (WCAG 2.2 AA) on the popup, with More open, and while searching.

## `wave12-watch.mjs`: watching: signs, speakers, sync, getting ready, sources, players (W63)

```sh
packages/e2e/slot.sh wave12-watch <chromium|firefox> [--only signs,speakers,saying,video,ready,track,sync,listen,players,stopped,account,a11y,perf] [--shots <dir>]
packages/e2e/slot.sh wave12-watch <chromium|firefox> --only youtube   # real YouTube, never part of the whole run
```

The check makes a five-minute "episode" with German lines read by `espeak-ng` at uneven times, so that
listening along has something to hear (needs `espeak-ng` and `ffmpeg`).

- **signs** (SUB-23): signs of an ASS file are where the file puts them (measured on the picture) and off
  the line; a song with karaoke timing lights up the syllable being sung; one setting leaves them out.
- **speakers** (SUB-23): two lines said at once are both there, and a word of either opens.
- **saying** (ACQ-09): the word being said is marked with the setting on, from YouTube's json3 word times.
- **video** (SUB-68): the video chosen on a page with two is chosen again after a reload, also with an
  advert put before them.
- **ready** (DISC-03): the offer at a long video's start, nothing paused, the priming, back to the video;
  "Don't offer for this series".
- **track** (ACQ-22): a file 2.3 s late lines up with the site's own track, with Undo.
- **sync** (ACQ-23): the same on a video with no track, by listening at double speed (about a minute).
- **listen** (SUB-79): songs at once, speech held; the translation held or not.
- **players** (SUB-75, SUB-82, ACQ-14): the published Video.js and ArtPlayer files, fetched once from the
  npm registry into `target/e2e-players/` and checked against their published hashes (not dependencies of
  the repository): every language of their lists, the map on Video.js's bar, the note about dubbed sound.
- **stopped** (PLAT-12): a site with a history of subtitles that gives none for the second title says so.
- **account** (ACQ-25): the form, a made-up signed-in account, what is left of the day. No real login.
- **youtube** (ACQ-08, ACQ-09, SUB-82, ACQ-14): an automatic German track is marked in the line, the list
  and the card; prints what the player says about its sound tracks.

## `wave12-german.mjs`: German in depth (W60)

```sh
packages/e2e/slot.sh wave12-german <chromium|firefox> [--only twins,moves,spelling,phrase,friends,first,german] [--shots <dir>]
```

Needs a wave 12 German pack (with `depth.json`) in `packages/extension/public/packs/de`.

- **twins** (KNOW-15): *der See* and *die See* are two items; "Die Bank ist neu" says it cannot tell, and the
  sense key goes on to the bench, which the card key then saves as its own word.
- **moves** (KNOW-15): a card and a history made with the old key; loading the dictionary again moves the card
  to its word, keeps every event, once.
- **spelling** (LANG-26, LANG-39): *daß*, *Strasse*, *aufm* say how they are ordinarily written; *Masse* does not.
- **phrase** (DICT-22), **friends** (KNOW-21, DICT-23), **first** (DICT-28, LANG-14), **german** (the notes in
  the German interface, light theme).

## `wave12-review.mjs`: reviews, listening and progress (W64)

```sh
packages/e2e/slot.sh wave12-review <chromium|firefox> [--only produce,rotate,...] [--shots <dir>]
```

Cards and history are written into a fresh profile's database, as weeks of use would have left them. The
microphone is the browser's own fake one. The `starter` step also checks example sentences when the files made
by `scripts/examples.ts` are in `packages/extension/public/packs/de`.

- **produce** (SRS-07), **rotate** (SRS-08), **retire** (SRS-22), **pattern** (SRS-27), **starter** (SRS-28, SRS-32),
  **dictate** (SRS-33), **guess** and **study** (DICT-13): each kind of question and what it leaves behind.
- **ear** (KNOW-27, LISTEN-02): words missed by ear on the progress page and their drill; shares by ear.
- **again** (DISC-11, DISC-15, DISC-16, LISTEN-07): a second watching, words until ready, speed, level.
- **shadow** (LISTEN-05): recorded after the line, both heard in turn, nothing stored.
- **listen** (LISTEN-04, LISTEN-08): picture off; the condensed file is decoded again and compared with its subtitles.
- **write** (OUT-01): a sentence at the end of a session, without AI help and with a stand-in service.

## `wave12-cjk.mjs`: Japanese and Chinese in depth (W61)

```sh
packages/e2e/slot.sh wave12-cjk <chromium|firefox> [--only alike,write,words,tones,ruby,spacing,kana,drill,german] [--shots <dir>]
```

Needs wave 12 packs of `ja` and `zh` in `packages/extension/public/packs`.

- **alike** (DICT-23): 末 beside 未 with reading and meaning. **write** (SRS-19): strokes drawn right, from the wrong
  end and badly, the hint after two misses, the rest from the keyboard; axe.
- **words** (LANG-39, LANG-41, LANG-14): the notes of 召し上がりました, すっごーい, めっちゃ, 垃圾, 哪儿, 看看.
- **tones** (LANG-59, DICT-22): 还 twice in one line with two readings; 洗了个澡 as one expression.
- **ruby** (LANG-64): 本気(まじ) shows まじ over the word and no bracket.
- **spacing** (LANG-54): gaps on the video, in the reader (across, vertical, in pages; copying gives the text as
  written) and in a manga bubble, which "Never" clears while the page is open. **kana** (LANG-40).
- **drill** (LANG-58, LISTEN-06): both drills by key; nothing is fetched from Wikimedia before it is allowed; axe.
- **german**: the German interface, light theme.

Pointer events made by a script cannot be captured, so the check draws with capturing switched off; whether the
strokes feel right to a hand is not something it can say.

## `wave12-read.mjs`: reading, pictures and dictionary search (W65)

```sh
packages/e2e/slot.sh wave12-read <chromium|firefox> [--only cbr,scan,shot,short,out,zhuyin,link,novel,parallel,ai,save,dict,pages,feeds,lookups] [--shots <dir>]
```

`scan` and `shot` need the page reader's models in `target/w27/models/` (as `ocr.mjs`; served locally by
`lib/models.mjs`) and the pictures `manga-ocr/make-texts.py` makes into `target/wave12/w65/bench/texts/`.

- **cbr** (MANGA-15, MANGA-01): RAR 4 and 5 volumes from `test/fixtures/cbr`, a locked and a broken one. With 100 MB
  archives in `target/wave12/w65/cbr/` also time, longest frame and memory (`lib/memory.mjs`); skipped without them.
- **scan** (READ-24): an EPUB of page pictures and a chapter that is only a picture. **shot** (OCR-08): pasted
  screenshots of a German and a Chinese chat.
- **short**: the reader 420 px high with every panel open. **pages**: the start pages at 1280 and 700 px.
- **out** (READ-25), **zhuyin** (READ-23), **parallel** (READ-14), **ai** (AI-17; the stand-in service of
  `lib/ai-stub.mjs`), **save** (MANGA-20), **dict** (DICT-06, DICT-18, DICT-32), **lookups** (DICT-33).
- **link** (READ-26) and **feeds** (READ-15) use pages of the local test site; **novel** (READ-17) answers the novel
  site's markup in the page. No other site is asked, so whether a real site still looks like that is not checked here.

A right-click menu cannot be opened from a test: `link` runs the click's code through a message of the test build.
`manga-ocr/score.mjs` prints the numbers of docs/manga-ocr.md section 10.
Every step passed in Chromium 159 and Firefox 162 on 22 December 2026.

## `wave12-langs.mjs`: Spanish, French, Russian, Korean, Arabic and Thai in depth (W62)

```sh
packages/e2e/slot.sh wave12-langs <chromium|firefox> [--only spanish,french,russian,korean,arabic,thai,start,german,load] [--shots <dir>]
```

Needs wave 12 packs of the six languages (`cargo run --release -p mitaii-pack -- es fr ru ko ar th`). A video per
language with two or three lines:

- **spanish**, **french** (LANG-68): tuviera and irait are named, Dámelo is taken apart, casa and école have articles.
- **russian** (LANG-69): stress over new words, gone once known or when the switch in Settings is off; case, partner verb.
- **korean** (LANG-10): 먹었습니다 taken apart; marking it known makes 먹어요 known.
- **arabic** (LANG-09, LANG-63): وكتابه taken apart, vowels, كتب leads to كتاب, a verb's root.
- **thai** (LANG-63): tone colours per syllable, compound parts, ครับ explained.
- **start**: vocabulary check, level presets and starter deck for each of the six, the note on the welcome page.
- **german**: German interface, light theme. **load**: time and memory of each dictionary in a fresh engine.

`wave11-langs.mjs` compares words without the stress and vowel marks these packs add.

## `wave13-ai.mjs`: AI help that writes and corrects (W72)

```sh
packages/e2e/slot.sh wave13-ai <chromium|firefox> [--only recap,tutor,retell,journal,easier,page,german] [--shots <dir>]
```

A stand-in for an OpenAI-compatible service answers on the site port + 100; it needs no key and says nothing about
how good a real model's texts are. axe-core runs on every page.

- **recap** (AI-13): a video left at its fourth line; only those four lines are sent; Stop cuts the request off; kept.
- **tutor** (AI-11): the words in learning, the lines watched and the conversation are sent; Start over, Undo.
- **retell** (OUT-03): corrected with notes, no subtitle sent.
- **journal** (OUT-02): `write.html`: kept over a reload, a word counted once, an entry removed and brought back, AI
  help off. **easier** (AI-12): a passage chosen in the reader, its easier version, Esc; not offered with AI help off.
- **page** (AI-16): a page read badly; nothing is sent before "Send the picture"; the size sent is the size told; the
  bubbles are in their places; Undo.
- **german**: the after-watching page and the journal in German, light theme.

Every step passed in Chromium 159 and Firefox 162 on 22 December 2026.

## `wave13-langs.mjs`: nineteen more languages, corrections and updates (W75)

```sh
E2E_PACKS=<folder with the packs> packages/e2e/slot.sh wave13-langs <chromium|firefox> [--only languages,turkish,hebrew,cantonese,reader,through,report,update,restart] [--shots <dir>]
```

Needs the packs of all nineteen languages and of German, Japanese and Chinese: in `packages/extension/public/packs`, or
the new ones in the folder `E2E_PACKS` names (looked in first). They are published on the check's own site as a release
would be (`lib/packs.mjs`), and the extension downloads them from there.

- **languages** (LANG-62): a line in each of 18 languages and Cantonese: words found, one form named, no raw text keys.
- **turkish** (LANG-10): Evlerimizden taken apart; one item for all forms. **hebrew** (LANG-09, LANG-63): vowel marks and
  Latin letters, gone once known. **cantonese** (LANG-57): Jyutping. **reader** (LANG-70): marks in a book.
- **through** (LANG-13): Japanese learned through German. **report** (DICT-25): the page, the issue's address, the text.
- **update** (DICT-24): a newer pack waits for the next browser start. **restart** (PLAT-18): the first word after the
  background was stopped.

Every step passed in Chromium 159 and Firefox 162 on 22 December 2026.

## `wave13-next.mjs`: what next, the listening check, grammar, and new ways to review (W73)

```sh
packages/e2e/slot.sh wave13-next <chromium|firefox> [--only next,feeds,jiten,bench,lens,levels,layout,writing,byear] [--shots <dir>]
```

Prepared data on a fresh profile; feeds and a stand-in for Jiten answer on the site port + 170. Nothing reaches jiten.moe.
axe-core runs on every view shown.

- **next** (DISC-06, MINE-27): the order and its reasons, a title with nothing known about it, the right-click entry, Undo.
- **feeds** (DISC-17): articles at the level, none too hard. **jiten** (DISC-07): two requests for one title, credited.
- **bench** (DISC-12): ten lines without text, a result, the same lines four weeks later. **lens** (KNOW-17): “Es gibt”
  marked, explained, counted, called known; nothing with the lens off.
- **levels** (ONB-12): N5 takes the words of its list. **layout** (SRS-26): four layouts with their preview.
- **writing** (SRS-34): 大 as a card, drawn with a pointer. **byear** (SRS-20): a card left alone stays due; Undo. The
  media keys are called through their handler, not pressed on a headset.

Every step passed in Chromium 159 and Firefox 162 on 22 December 2026.

## `wave13-sync.mjs`: sync, profiles, Anki both ways, problem reports (W74)

```sh
cargo build -p mitaii-sync     # for the step "server"; without it that step says it was not checked
packages/e2e/slot.sh wave13-sync <chromium|firefox> [--only webdav,profiles,hold,server,folder,anki,problems] [--shots <dir>]
```

Everything runs on this computer: a strict WebDAV server (`lib/webdav.mjs`, site port + 100), mitaii's own server (+ 101) and
a stand-in for AnkiConnect (+ 102). The second device is a second profile of the same browser.

- **webdav** (DATA-04, -05, -08): set up in the settings page, encrypted; no word, title or password in any file there;
  a backup first; rounds cut short after 0 to 3 requests, then finished.
- **profiles** (DATA-12, DATA-11): a new person starts empty, joins the same place (wrong passphrase refused), both
  change things, nothing is lost; deleting the person leaves no database and no key of theirs.
- **hold**: a restored backup stops the sync and asks. **server** (DATA-03). **folder**: Chromium, with the
  extension's private folder in place of the picker; Firefox says why it has none.
- **anki** (MINE-29, ONB-10): another port; an answer and a note taken from Anki, a meaning sent, nothing twice.
- **problems** (ENG-09): the report has the kind and place of errors and none of their text.

Chromium restarts an extension loaded for a test only in developer mode, so the script turns it on in the throwaway
profile. Passed 2026-12-22 in Chromium 159 and Firefox 162, every step in both.

## `wave13-comfort.mjs`: touch, layout, text, windows and access (W70)

```sh
packages/e2e/slot.sh wave13-comfort <chromium|firefox> [--only panel,touch,manga,language,pace,screens,pages,access] [--shots <dir>]
```

- **panel**: the word panel's order, "More" remembered, and messages that cover neither it nor each other, in four layouts.
- **touch**, **manga** (UX-06, SUB-80): real touches through the browser (`lib/phone.mjs`) on a video, a page, the reader and
  manga. Firefox sends none on a computer unless told to (`dom.w3c_touch_events.enabled`).
- **language** (UX-13, UX-12): a font, a size and a wait for German only; the bundled font drawn on a page that is not ours.
- **pace** (SUB-19, SUB-09): one fast line slower than its neighbours; a line known by ear hidden, Q shows it.
- **screens** (PLAT-14): a theatre mode; the small window on top with the line in it, keys and words working there, and the way back.
- **pages**: every page at 360 and 1280 px, English and German, light and dark (Chromium): nothing cut off (`lib/cramped.mjs`).
- **access** (PLAT-20): YouTube's access switched off and given back, and left off.

`a11y.mjs --only text` opens every page with the browser's text size at 32 px and "less motion" (UX-04).

## `wave13-sites.mjs`: sites and players (W71)

```sh
packages/e2e/slot.sh wave13-sites <chromium|firefox> [--only profiles,players,couch,fixes,archive,jellyfin] [--shots <dir>]
W13_PLAYERS=shaka,plyr packages/e2e/slot.sh wave13-sites firefox --only players     # some of the players
```

A part that fails does not stop the ones after it; the exit code and the last line say which failed.

- **profiles** (PLAT-11, SUB-65): a newer file of site profiles is used by the next page; older, broken, missing: no change.
- **players** (SUB-75): Video.js, Plyr, ArtPlayer, Shaka and Vidstack themselves, fetched from npm once into
  `target/e2e-players/` and checked by their published hashes.
- **couch** (SUB-21): real keys, and a stand-in for a controller: the browser's answer is replaced in mitaii's own world.
- **fixes** (SUB-81), **archive** (ACQ-28).
- **jellyfin** (SUB-48, ACQ-31): only when named. The real server (113 MB the first time, kept in `target/`), on the site port
  + 150, with a made-up account and episodes made by ffmpeg.

## `live-sites.mjs`: what the live sites give, and what broke (W71)

```sh
packages/e2e/slot.sh live-sites <chromium|firefox> [--only youtube,arte] [--json <file>] [--shots <dir>]
packages/e2e/slot.sh live-sites firefox --look <address> [--lang de]     # one page, without an expectation
```

Opens each site once, without an account, and compares with `SITES` in the script: a video or not, copy protection, the
names of the site profile that still find something, tracks, the line. Says "as before" or "changed: …"; the exit code
is the number of sites that changed. Run it by hand, now and then: it asks real sites. When a site moved, correct its names in
`sites.json` and publish that (docs/architecture.md, section 80).

## `wave14-bridge.mjs`: the desktop app and the browser together (W84)

```sh
packages/desktop/cargo.sh build --features driver && (cd packages/desktop && bun scripts/build-web.ts --packs)
packages/e2e/slot.sh wave14-bridge <chromium|firefox> [--shots <dir>]
```

The app on a hidden display and the extension in a real browser, both in a home folder of the test's own, talking through the
browser's native messaging (PLAT-05, PLAT-07): off, together, news both ways, the browser alone, a file larger than one message,
stopped. This build has the permission from the start: the browser's own prompt cannot be clicked by a script.
