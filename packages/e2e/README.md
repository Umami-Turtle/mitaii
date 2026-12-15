# End-to-end checks

Flows in a real browser, plus a probe for real sites.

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

## `packs.mjs`: downloading a language pack

```sh
node packs.mjs chromium
```

Builds the store way (`MITAII_STORE_BUILD=1`, no packs bundled) with GitHub host access
(`WXT_E2E_PACKS=1`), reads the published index from `Umami-Turtle/mitaii-packs` (or the repository
in `WXT_PACK_REPO`), downloads, unpacks and verifies the German pack (5.1 MB, about 10 s in
Chromium and 30 s in Firefox), then looks words up with it. Needs the network.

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

- **terms**: Settings → Computer voices, Japanese row: a radio group “Voice for Japanese” with
  Hi-Fi-CAPTAIN (recommended, listed and picked first), Kokoro and Supertonic 3; the terms group of
  the picked voice (non-commercial for Hi-Fi-CAPTAIN; OpenRAIL-M's 12 restrictions for Supertonic),
  the licence link and the credit line. Download is disabled until “I accept these terms” is ticked
  (a click on it starts nothing), stays enabled after a reload (`ttsTerms` in storage) and is
  disabled again when unticked. `tts:install` refuses without acceptance (the default Japanese
  voice, each voice by id, Supertonic for German) and stores nothing. In Chromium the row's
  accessibility tree is checked too (names and roles of the radio group, radios, terms group,
  checkbox and button).
- **captain**: Hi-Fi-CAPTAIN (76.8 MB) downloaded from its row and hashed; the accent list is in the
  build (the background is bundled as one file, so it is inlined there as a `data:` URL) and is
  used: 橋 and 箸, both read はし, come out as different sounds (without the list both would be said
  flat and the second would be the first's cached sound). First word with the voice page unloaded,
  first sentence, repeat, Test, the memory the loaded voice takes, and the word panel on the
  Japanese video page (“Computer voice (built-in, Hi-Fi-CAPTAIN), not a recording”).
- **supertonic** (only when named in `--only`: about 800 MB): Supertonic 3 for Japanese from its
  row (the “replaces the Japanese voice you have now” note shown), `navigator.storage.estimate()`
  before and after, hashes, timings, memory with the voice loaded and with its page unloaded, the
  panel; then for German (downloaded and stored again under the German voice's id); Remove of both
  frees the storage, and the voice page closes once no voice is loaded, giving its memory back.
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

## `sources.mjs`: subtitle sources that need a key

```sh
node sources.mjs chromium
```

Searches and downloads live from OpenSubtitles, SubDL and Jimaku, each only if its key is in the
repository's `.env.local` (copy `.env.example`). Without keys it says so and exits.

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
