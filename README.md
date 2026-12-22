<img src="assets/icon.svg" width="64" height="64" alt="">

# mitaii

Learn a language from the things you already watch and read. mitaii turns subtitles into something you can hover, look up and track, and turns the moments you care about into flashcards.

Status: early. On YouTube and on any site that plays an HTML5 video, in Chromium and Firefox, for German, Japanese and Chinese: onboarding with a vocabulary check, interactive subtitles, subtitles from files or online sources, one-key card saving with sound and a frame, and built-in reviews. Everything planned is in [FEATURES.md](FEATURES.md); how it is built and what has been verified is in [docs/architecture.md](docs/architecture.md).

## What works today

- **Any video site**, like asbplayer: turn mitaii on for a site from its toolbar button. It finds the video (iframes included) and the subtitles the page has: its own tracks, or files and streaming tracks the player downloads.
- **Subtitles from anywhere**: drop a subtitle file onto the video, or open the subtitle manager (`Shift+S`, or "Subtitles…" in the toolbar popup) to pick a track, load a file, or search online sources (Addic7ed through Gestdown with no key; OpenSubtitles, SubDL and Jimaku with a key you add there). The translation line can come from any of them too.
- **Subtitles that just work**: the best track is chosen by itself (and the manager says why), search results are ranked by how well they fit the video, the file you picked comes back for that episode and the next episode's is fetched ahead, files with two languages in one line are split into subtitles and translation, and notes like "[music]" or "MARIA:" are tidied away.
- **Timing and look**: `Shift+←/→` moves the subtitles by 0.1 s, `Shift+A` makes the current line start now, `Shift+D` the next one; the offset is remembered per video. Size, height and background are in the manager.
- **A welcome page** on install: pick your languages, take a one-minute vocabulary check (with made-up words to catch guessing), and words you already know start as known, so a first video is not a wall of underlines. Complete beginners get kana, pinyin and tones, or German sounds, and a starter deck.
- Hover any word in a subtitle: playback pauses and a popup shows the dictionary form, reading, meaning, how common it is and how the form breaks down. Click for the full entry: every meaning, examples, word audio, kanji/hanzi, German gender and plural, your notes, and dictionaries you imported (Yomitan format). Hold Shift to look words up on ordinary web pages too.
- Words are underlined by how well you know them (new, seen, looked up, learning, known), and that is remembered; the popup says why a word is in its state and lets you undo automatic changes. Expressions (*auf jeden Fall*) are underlined as one, compounds part by part, names and numbers stay plain, and lines full of unknown words fade.
- Words you meet often without looking them up become "assumed known", always with the reason and one key to undo; a weekly sweep confirms them in a minute, words you have not seen for months fade, and after each video a short summary and a progress page show what changed.
- German nouns can be coloured by gender (der/die/das) in the line; Japanese kanji show their readings, meanings, stroke count and level (KANJIDIC2). German verbs show their forms and auxiliary (*ging · ist gegangen*); Japanese names and honorifics (田中さん) are recognised and left plain; Chinese shows tones as they are said (一个 *yí ge*), optionally in colour, with measure words, and chengyu count as expressions.
- Chinese and Japanese: drag across characters to fix how a word was split; Chinese readings in pinyin or Zhuyin.
- A translation line, blurred until you hover it, and the share of a video's words you know in the toolbar popup.
- `E` saves the open word (or the expression it is in) as a flashcard in a few milliseconds, with its sentence, translation, a frame from the middle of the line, the line's sound and the exact moment it came from. `N` picks another meaning first, `Shift+E` saves the word alone. With no word open, `E` saves the whole sentence. `Z` takes it back.
- A review page schedules the cards with FSRS: the sentence with the word marked and its sound, then the meaning, the scene and a link back to the moment; an inbox for cards that look wrong. A card browser (search, filters, bulk actions with undo), a workload forecast, help with cards you keep forgetting, and the number due on the toolbar icon.
- **Optional AI help** with your own key (Claude, OpenRouter including its free models, OpenAI-compatible services, or a local Ollama model): the meaning meant in this line, and "explain this line". Always labelled, off by default.
- **Your data**: import Anki decks and known-word lists, export everything (including `.apkg`), daily local backups with one-click restore.
- **Hear every word**: recordings by native speakers from Wikimedia Commons (Wiktionary and Lingua Libre), credited with speaker and licence, plus example sentences from Tatoeba and your own sources. With no recording and no voice on the computer, a built-in computer voice (downloaded once, then offline) speaks German, Japanese and Chinese; downloaded voices stay, so switching between them is instant.
- **Dictionaries download when needed** from the [packs repository](https://github.com/Umami-Turtle/mitaii-packs) (German 5 MB, Japanese and Chinese about 22 MB each).
- **Your own video files**: "Open a video file" in the toolbar popup plays a file from your computer with the same overlay; subtitle files dropped with it are matched by name, and cards keep the file name so "Replay the moment" asks for it again.
- **Copy-protected sites** (Widevine) get the overlay and cards too; the card picture is the title's poster, because the browser shows extensions only black frames there. In Chrome and Edge the card's sound can be recorded from the tab (toolbar popup, or `Alt+Shift+A`); Firefox cannot record it, and the card says so.
- **Bilibili**: its own subtitle tracks (the uploader's, speech recognition and machine translations, each labelled), the overlay inside its player in every fullscreen mode, parts and episodes, and cards that open at the moment.
- **Subtitles that are part of the picture** (most Chinese video): mitaii can read them from the video with an on-device text reader (PaddleOCR, 23 MB, downloaded once when you turn it on) and turn them into a normal interactive line: every frame is checked, so a line shows about a quarter of a second after it appears, even in fast speech.
- **Netflix** (not yet tried on the real site): its subtitle tracks, including languages its menu hides, and seeking through its own player.
- The interface can be translated; German is the first translation.

Every feature above has been tried in Chromium and Firefox by the end-to-end checks in `packages/e2e`. Not yet tried: tab-sound recording on a real copy-protected site, Netflix, and the permission prompts a learner clicks (tests cannot click them). [docs/architecture.md](docs/architecture.md) lists the known limits.

| Where | Keys |
|---|---|
| On a video | `A` / `D` previous / next line · `S` replay line · `W` show translation · `E` save card · `Shift+R` open reviews · `Shift+S` subtitle manager |
| Timing | `Shift+←` / `Shift+→` subtitles 0.1 s earlier / later · `Shift+A` current line starts now · `Shift+D` next line starts now |
| With a word open | `K` known · `I` ignore · `U` unknown · `N` next meaning for the card · `Shift+E` save the word alone · `Esc` close |
| Reviewing | `Space` reveal · `1`–`4` again / hard / good / easy · `Z` undo · `R` replay the moment |

## Run it

Needs [Bun](https://bun.sh), a [Rust](https://rustup.rs) toolchain, `curl` and `unzip`.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked

bun install
bun run packs     # downloads open dictionary data and builds the language packs (about 250 MB of downloads)
bun run build     # builds the engine, then the extension for Chromium and Firefox
```

Without Rust: `bun install`, `bun run engine:fetch`, then `bunx wxt build` in `packages/extension`; the dictionaries are downloaded when needed. How to add a site or a language: [docs/contributing](docs/contributing/README.md).

**Chromium, Chrome, Edge:** open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick `packages/extension/.output/chrome-mv3`.

**Firefox** (128 or newer): open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on…" and pick `packages/extension/.output/firefox-mv3/manifest.json`. A temporary add-on is removed when Firefox closes; a permanent install needs the signed release, which does not exist yet.

Then choose the language you are learning from the extension's popup and open a YouTube video that has subtitles in it. On any other site, click the extension's button and choose "Turn on for this site". Many streaming sites embed their player from another site, sometimes one whose address changes on every visit; if the popup then says no video was found, choose "Allow players from any site". mitaii still only runs on the sites you turned on.

### Keys for subtitle sources

In the extension, each person pastes their own keys under Subtitles… → "Subtitle sources and keys"; they stay in that browser.

For development and tests, copy [`.env.example`](.env.example) to `.env.local` at the repository root (git-ignored) and fill in what you have:

- `OPENSUBTITLES_API_KEY`: mitaii's OpenSubtitles application key. It is built into the extension by `bun run build`, as a published build would ship it; a key a learner pastes replaces it.
- `SUBDL_API_KEY`, `JIMAKU_API_KEY`: personal keys, used only by `node packages/e2e/sources.mjs`, which searches and downloads from every source that has a key.

```sh
bun run test          # Rust tests, then the engine wrapper's and the extension's
bun run typecheck
bun run dev           # extension with live reload in Chromium
bun run dev:firefox   # the same in Firefox
bun run engine        # rebuild the WebAssembly engine after changing Rust code
```

End-to-end checks in a real browser are in [packages/e2e](packages/e2e/README.md): one against real YouTube, one against a local video site the script generates (needs `ffmpeg`).

```sh
cd packages/e2e
node run.mjs firefox --lang ja
node run.mjs chromium
node sites.mjs firefox
node sources.mjs firefox      # keyed subtitle sources, with keys from .env.local
node probe.mjs <url>          # what mitaii sees on any page, frame by frame
```

## Layout

| Path | What it is |
|---|---|
| `crates/mitaii-core` | The engine, in Rust: tokenising, dictionaries, word analysis, knowledge model, review scheduling |
| `crates/mitaii-wasm` | WebAssembly bindings for the engine |
| `crates/mitaii-pack` | Builds language packs from openly licensed sources |
| `packages/engine` | The built WebAssembly module with a typed TypeScript wrapper |
| `packages/extension` | The browser extension (React 19 + ui-sdk pages, framework-free subtitle overlay) |
| `packages/e2e` | End-to-end checks |

## Licence

AGPL-3.0-or-later. Dictionary data keeps its own licences (CC BY-SA 4.0 for JMdict, CC-CEDICT and Wiktionary); each pack's manifest lists its sources.
