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

## Screenshots

Five 1280 × 800 PNGs without alpha (what the Chrome Web Store asks for; Edge and AMO take them too),
made by `packages/e2e/store-shots.mjs` into `target/store-shots/framed/`:

```sh
TMPDIR=… node packages/e2e/store-shots.mjs chromium
```

Each is a real capture of mitaii in Chromium inside a plain, flat frame with a headline (the owner's texts): German subtitles with a
word's popup, Japanese readings, Chinese burned into the picture and read from it, the review page,
and the toolbar popup next to what mitaii keeps private. The videos are made from CC0 photographs
on Wikimedia Commons (no one else's video, channel or name is shown):
[Bombardier Flexity Berlin next to the U-Bahn viaduct](https://commons.wikimedia.org/wiki/File:Bombardier_Flexity_Berlin_next_to_the_U-Bahn_viaduct.jpg),
[Exploring the city. (Unsplash)](https://commons.wikimedia.org/wiki/File:Exploring_the_city._(Unsplash).jpg)
and [Night in Shanghai 01](https://commons.wikimedia.org/wiki/File:Night_in_Shanghai_01.jpg).

The listing is in English only, so the same five go into both "Localised screenshots" and
"Global screenshots" in the Chrome Web Store.

## Category

Chrome and Edge: Education. AMO: Language Support (or "Other" if that category is not offered for the add-on type).

## Full description

mitaii turns the videos you already watch, and the books, articles and manga you read, into language lessons. Hover any word to see what it means; mitaii remembers which words you know and underlines the rest, so you can see at a glance how much you understand.

German, Japanese and Chinese go deepest. Spanish, French, Russian, Korean, Arabic and Thai have good support, and there are dictionaries for 19 more: Italian, Portuguese, Polish, Ukrainian, Turkish, Greek, Hebrew, Persian, Vietnamese, Dutch, Swedish, Hindi, Indonesian, Urdu, Lao, Khmer, Burmese, Tibetan and Cantonese.

Watch
• Interactive subtitles on YouTube, Bilibili and almost any video site you turn it on for, and on your own video files.
• Hover a word: the video pauses and you see its dictionary form, reading, meaning and how common it is. Click for every meaning, examples, word audio, kanji and hanzi details, German gender and plural.
• Find subtitles on subtitle sites, drop in your own files, fix the timing with a key.
• Reads subtitles that are part of the picture (most Chinese video), with an on-device text reader.
• A translation line, blurred until you want it.

Read
• A reader for EPUB books, PDFs, web articles, feeds and pasted text, with the same word lookups.
• A manga reader that recognises the text in speech bubbles on your own computer.

Remember
• Words are underlined by how well you know them, and that is remembered across everything you watch and read.
• Press E to save a word as a flashcard with its sentence, a picture and the sound from the video, then review it with a modern spaced-repetition scheduler (FSRS).
• A library that shows how much of each video, book and series you would understand, and what to try next.
• Import Anki decks and known-word lists, keep cards in step with Anki, and export everything.

Optional
• AI help with your own key: the meaning meant in this line, "explain this line", and corrections of your own writing.
• Sync between your browsers through your own WebDAV storage or server, encrypted if you like.

Private by design: no account, no mitaii server, no tracking. Your words, cards and settings stay in your browser unless you set up sync to a place you choose. Free and open source (AGPL-3.0): https://github.com/Umami-Turtle/mitaii

## Single purpose (Chrome Web Store)

mitaii helps people learn a language from what they already watch and read. It turns the text of videos, web articles, books and manga into interactive text: hover a word to see its meaning, see which words you already know, and save lines as flashcards to review later. Every feature serves that one purpose: subtitles and reading, dictionary lookups, tracking known words, and flashcard reviews, all for language learning.

## Permission justifications (Chrome Web Store "Privacy practices" tab)

One paragraph a field, ready to paste (each under the form's 1,000 characters).

**storage**
mitaii keeps everything the learner creates on their own device: their settings, which words they already know, their flashcards and review schedule, their books and reading places, and what they chose for each video (subtitle track, timing offset). Extension storage lets the toolbar popup, the scripts on video pages and the extension's own pages (reviews, reader, settings, progress) share this data. Nothing is sent to the developer.

**unlimitedStorage**
The extension keeps large files on the device: a dictionary and word lists for each language the learner studies (about 1 to 30 MB a language to download, more once unpacked), flashcards that include a picture of the video frame and a sound clip of the line, books and manga the learner adds, and computer voices and text recognisers the learner chooses to download (23 to 400 MB each). Together these go past the default storage quota. Without this permission the browser could clear a learner's dictionaries and flashcards when space runs low.

**scripting**
When the learner turns mitaii on for a video site from the toolbar button, the extension uses scripting.registerContentScripts and scripting.executeScript to add its subtitle overlay and word lookup to that site's pages. It only runs on YouTube and on sites the learner has turned on one at a time (the browser asks for each), and turning a site off removes the scripts again. Every injected script is a file inside the extension package; no remote code is loaded.

**activeTab**
When the learner clicks the toolbar button, the popup looks at the current tab: whether mitaii is on for that site, whether the page has a video, which subtitles it offers, and how much of the video the learner is likely to understand. From there the learner can turn mitaii on for the tab straight away. activeTab gives this access only to the tab the learner clicked on, and only after the click.

**contextMenus**
Adds up to four items to the right-click menu, each shown only where it applies: "Read selection in mitaii" (on selected text), "Open this page in mitaii's reader", "Read this link in mitaii" (on a link) and "Watch or read later with mitaii" (on a page, link or video). The first two read the selected text or the page's article from that tab only, using the access the click grants (activeTab and scripting.executeScript), and open it in mitaii's reader, where words can be looked up. The third opens the linked article in the reader, after the browser asks for access to that site. The fourth puts the title and address on the learner's own list, on their device. Nothing is read until the learner picks an item, and nothing is sent to the developer.

**declarativeNetRequestWithHostAccess**
When the learner searches for subtitles or song lyrics, mitaii asks the sites they chose (OpenSubtitles, SubDL, Jimaku, Assrt, Subsource, Addic7ed through Gestdown, and LRCLIB for lyrics). OpenSubtitles requires each request to name the application in its User-Agent header, which an extension cannot set with fetch. One session rule sets that header, and nothing else, on the extension's own requests (not tabs' requests) to those sites. It does not block, redirect or read any traffic.

**alarms**
Timers that have to keep running while Chrome stops the background service worker: a daily backup of the learner's data, kept on their device; a refresh every 30 minutes of the toolbar badge that shows how many flashcards are due; tidying the word history every six hours so it stays small; and, only if the learner set them up, syncing with the place they chose and keeping cards in step with Anki on their computer.

**offscreen**
The background service worker cannot play or record sound or run the WebAssembly workers mitaii needs, so one hidden offscreen page does three things, all on the device: (1) runs the built-in computer voices that read words and lines aloud; (2) runs the text recogniser that reads subtitles that are part of the video picture, as on Bilibili; (3) when the learner asks, records the sound of a line they save as a flashcard on copy-protected video sites. It is created only when one of these is used and shows nothing to the user.

**tabCapture**
Optional: asked for only when the learner presses "Record this tab's sound" in the toolbar popup or uses its shortcut, never at install. On copy-protected video sites the extension cannot read the video's sound directly, so this records the tab's sound in order to keep a short clip of the line the learner saves as a flashcard. Only the last minute of sound is held, in memory; the saved clip is stored on the device only. Recording stops when the learner presses the button again.

**Host permission**
*://*.youtube.com/* is the only host permission granted at install, and the match for mitaii's content scripts. YouTube is mitaii's main site: the extension reads the video's subtitle tracks, shows them as words the learner can hover and look up, and lets them save lines as flashcards. Every other site is an optional host permission (*://*/*) that the browser asks the learner for one site at a time, never at install: when they turn mitaii on for another site from the toolbar button, open an article or feed in the reader, search a subtitle site, download a voice, set up sync with their own server, or connect their own AI service with their own key. The pattern is broad because learners choose the sites themselves.

**Remote code**: No. All code is in the package; dictionaries, voice and text recognition
models, and a list of page element names for video sites are downloaded as data files.

## Data usage (Chrome Web Store)

The developer receives nothing. Chrome's FAQ asks extensions to disclose how they handle user data
"even when data is processed or stored locally"
(https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), so tick:
- **Website content**: subtitles, the video picture and sound of pages mitaii is on, kept in
  flashcards on the device; subtitle lines go to the learner's own AI service only with AI help set
  up by the learner, and a video's title to subtitle sites when the learner searches. With sync set up
  by the learner, their cards go to the server they named.
- **Authentication information**: API keys, and the name and password or token of the learner's own sync
  server, stored in the browser and sent only to the service they belong to.
- **Web history**: each flashcard keeps the address and title of the video it came from, and the
  library lists what was watched and read; on the device, and in the learner's own sync if they set it up.

Leave the rest unticked (no accounts or personal details, nothing about health, payments, location
or messages; keyboard shortcuts are acted on, never logged). Confirm the three statements: not sold
to third parties; not used for purposes unrelated to the single purpose; not used for
creditworthiness or lending. Since the July 2026 policy update the data must also be strictly
necessary for the single purpose, which it is.

## AMO

- **Data collection** is declared in the manifest (`data_collection_permissions`: required "none",
  optional "websiteContent" and "searchTerms", asked for at the first subtitle search, and
  "browsingActivity" and "authenticationInfo", asked for when sync is set up).
- **Firefox for Android**: leave the box unticked at upload until mitaii has been tried on a real phone.
- **`nativeMessaging`** (optional, Firefox only for now): asked for when the learner chooses the mitaii app on
  their own computer as the place to sync with. Chrome's store build leaves it out until the desktop app
  knows the store's extension id.
- **Reviewer notes**: `target/release-<version>/AMO-reviewer-notes.txt` (build steps, the one difference
  from the source).
- **Licence**: GNU Affero General Public License v3.0 or later.
- **Privacy policy**: paste the text of [privacy.md](privacy.md).
