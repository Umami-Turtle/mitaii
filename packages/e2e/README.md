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

Not checked by these scripts: Wikimedia Commons recordings (the test build has no permission for
Commons and a test cannot click the prompt); speech synthesis (this machine has no system voices,
so both browsers report none and the popup says so); a DRM site. AI help and the pack download have
their own scripts below.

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
