# Store listing text (Chrome Web Store, Edge Add-ons, addons.mozilla.org)

Text to paste into the store forms, written to match what the extension does (LEGAL-06). The
privacy policy is [privacy.md](privacy.md); link it as
`https://github.com/Umami-Turtle/mitaii/blob/main/docs/privacy.md`.

## Name

mitaii

## Short description (Chrome: at most 132 characters; AMO summary: at most 250)

Learn languages from the videos you already watch: interactive subtitles, instant lookups, word tracking and flashcards.

## Icon

The mark is two subtitle lines with one word in the overlay's "not yet known" blue
([assets/icon.svg](../assets/icon.svg); [assets/icon-16.svg](../assets/icon-16.svg) is the same mark
drawn on the 16-pixel grid). `assets/render-icons.sh` writes the extension's icons
(`packages/extension/public/icon/`) and `assets/store-icon-128.png`, the Chrome Web Store and Edge
icon: the mark at 96 px inside 16 px of clear space. AMO takes the icon from the package.

## Category

Chrome and Edge: Education. AMO: Language Support (or "Other" if that category is not offered for the add-on type).

## Full description

mitaii turns the videos you already watch into language lessons. Hover any word in the subtitles
to see what it means; mitaii remembers which words you know and underlines the rest, so you can see
at a glance how much of a video you understand.

German, Japanese and Chinese work fully today, with more languages to come.

What it does:
• Interactive subtitles on YouTube, Bilibili and almost any video site you turn it on for, on your own video files too.
• Hover a word: the video pauses and you see its dictionary form, reading, meaning and how common it is. Click for every meaning, examples, word audio, kanji and hanzi details, German gender and plural.
• Words are underlined by how well you know them, and that is remembered as you watch.
• Press E to save a word as a flashcard with its sentence, a picture and the sound from the video, then review it with a modern spaced-repetition scheduler (FSRS).
• Find subtitles on subtitle sites, drop in your own files, fix the timing with a key.
• Reads subtitles that are part of the picture (most Chinese video), with an on-device text reader.
• A translation line, blurred until you want it.
• Optional AI help with your own key: the meaning meant in this line, and "explain this line".
• Import Anki decks and known-word lists; export everything, including Anki decks.

Private by design: no account, no mitaii server, no tracking. Your words, cards and settings stay in
your browser. Free and open source (AGPL-3.0): https://github.com/Umami-Turtle/mitaii

## Single purpose (Chrome Web Store)

mitaii helps people learn a language from videos: it shows interactive subtitles on video pages,
with dictionary lookups, tracking of known words and flashcards made from the videos.

## Permission justifications (Chrome Web Store "Privacy practices" tab)

- **storage**: keeps the learner's settings, word knowledge and flashcards in the browser.
- **unlimitedStorage**: dictionaries (5–25 MB a language), flashcard pictures and sounds, and
  downloaded voices exceed the default storage quota.
- **scripting**: adds the subtitle overlay to video sites the learner turns mitaii on for, after the
  browser has asked for permission for that site.
- **activeTab**: lets the toolbar button turn mitaii on for the current tab's site and check which
  video and subtitles the page has.
- **declarativeNetRequestWithHostAccess**: identifies mitaii by name to subtitle sites (OpenSubtitles
  requires a named application) when the learner searches them; it changes no other requests.
- **alarms**: runs the daily local backup of the learner's data.
- **offscreen**: runs the built-in computer voice, reads subtitles that are part of the video picture,
  and records the sound of a flashcard's line on copy-protected sites, in a hidden extension page.
- **tabCapture** (optional, asked for when the learner presses "Record this tab's sound"): records the
  sound of the line saved as a flashcard on copy-protected video sites, where the extension cannot
  read the video's sound directly.
- **Host permission youtube.com**: interactive subtitles on YouTube, mitaii's main site.
- **Optional host permissions (all sites)**: asked for one site at a time when the learner turns
  mitaii on for a site from the toolbar button (any video site, subtitle sites, an AI service), never
  at installation.
- **Remote code**: No. All code is in the package; dictionaries and voice models are downloaded as
  data files.

## Data usage (Chrome Web Store) — the lead's reading, check before submitting

The developer receives nothing. Chrome's form asks what the extension "collects", which it
defines as data transmitted off the device. Data sent off the device only when the learner turns
the feature on:
- **Website content**: subtitle lines go to the learner's own AI service, only with AI help set up
  by the learner; a video's title is sent to subtitle sites when the learner searches.
- **Authentication information**: API keys the learner enters are sent only to the service they belong to.

Tick those two, then confirm the three statements: not sold to third parties; not used for purposes
unrelated to the single purpose; not used for creditworthiness or lending.

## AMO

- **Data collection** is declared in the manifest (`data_collection_permissions`: required "none",
  optional "websiteContent" and "searchTerms", asked for at the first subtitle search).
- **Reviewer notes**: `target/release-0.1.0/AMO-reviewer-notes.txt` (build steps, the one difference
  from the source).
- **Licence**: GNU Affero General Public License v3.0 or later.
- **Privacy policy**: paste the text of [privacy.md](privacy.md).
