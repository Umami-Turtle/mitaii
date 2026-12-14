# Pronunciation sources (DICT-09)

Where mitaii's word audio comes from, what each source allows, and what was built. Every fact is marked
**Verified** (how), **Documented** (link) or **Unverified**. Research done on 2026-12-14 (W16).

## What plays

The play button in the word panel plays the first source, in the learner's order (Settings → Dictionaries →
Word audio), that has the word. A menu next to it lists every other recording (source, speaker, licence),
example-sentence recordings and the computer voice. The source and licence of what plays are always shown,
with a link to the file's page (CC BY and CC BY-SA require attribution). A computer voice is always
labelled as one.

Default order: Wiktionary → Lingua Libre → the learner's own sources → Tatoeba (sentences, menu only) →
computer voice.

Looking recordings up online is off until the learner turns it on (in Settings, or with one click on
"Turn on recordings" in the panel after pressing play), because the word is sent to the sites asked.

## Why the panel said "No recording" for *Stiefel* and *der*

- **Verified** (code reading, `lib/dictionaries/settings.ts` before this change): the `recordings` setting
  defaulted to off, and the background also required the Commons host permission. With either missing, the
  lookup returned nothing and the panel fell back to the computer voice; with no system voice either, it
  said "No recording, and no computer voice for this language on this device", which is wrong: it never
  looked. Now the panel says recordings are off (and that the pack lists one, when it does) and offers to
  turn them on.
- **Verified** (curl, the old query): the old search (`intitle:"LL" intitle:"(deu)" intitle:"Stiefel"`)
  finds only Lingua Libre files, so `De-Stiefel.ogg` (Wiktionary's) could never be found; for very common
  words (*der*) the exact file is only found when it happens to be among the first 30 results.

## Wikimedia Commons: Wiktionary's recordings

- **Verified** (reading the kaikki.org German, Chinese and Japanese extracts of 2026-10-30): wiktextract
  lists each word's `sounds`; audio ones have `audio` (the Commons file name) and `ogg_url`/`mp3_url`.
  German: 303,377 of 371,793 records have audio (most from the "Germany, Berlin" batch `De-<word>2.ogg`),
  Chinese: 8,937 of 328,919 (Mandarin, Cantonese and Min mixed; tags say which), Japanese: only 135 of
  200,030, named in romaji (`Ja-WaniKaniTofuguMale-inu.oga`), so not used.
- **Built**: the pack builder (`crates/mitaii-pack/src/audio.rs`) keeps up to four Commons file names per
  entry in the entry fact `audio` (no pack format change; `~` stands for the headword: `De-~2.ogg`).
  German: standard recordings first, Austrian/Swiss after; Chinese: Mandarin only, matched to the CC-CEDICT
  entry by the pinyin in the file name (`Zh-xíng.ogg` → 行 xing2, not hang2) or the word's standard reading.
  - German pack: 68,708 of 89,220 entries have a recording; `dictionary.pack` 10.42 MB → 11.43 MB (+1.01 MB,
    +9.7 %; +1.77 MB before the `~` shorthand). **Verified** (built and read back through the engine).
  - Chinese pack: 3,486 of 125,571 entries; 12.06 MB → 12.12 MB (+67 KB). Needs the kaikki.org Chinese
    extract (156 MB download, cached in `data/raw`).
  - Japanese: unchanged (see above).
- **Verified** (API `imageinfo.url` compared with the computed address for four files): a Commons file is at
  `upload.wikimedia.org/wikipedia/commons/<a>/<ab>/<name>`, `<ab>` the first two hex digits of the MD5 of the
  name with underscores. The extension computes it (`lib/dictionaries/audio-commons.ts`), so a bundled name
  plays with no request to the API.
- Licences: **Verified** (API `extmetadata`): each file states its own (seen: CC BY-SA 4.0, CC BY-SA 3.0,
  CC BY 2.0 fr, CC0). They are not stored; the credit is read lazily with one API request for the entry's
  files (`commonsCredits`), remembered for 30 days.
- Name variants: `De-Stiefel.ogg` and `De-stiefel.ogg` both exist (**Verified**); Commons capitalises the
  first letter (`zh-shuǐ.ogg` is stored as `Zh-shuǐ.ogg`, **Verified**); Mandarin names use tone-marked
  pinyin, with or without spaces (`Zh-xiānsheng.ogg`, `Zh nǐ hǎo.ogg`, **Verified**).

## Wikimedia Commons: Lingua Libre

- Names: `LL-Q<item> (<ISO 639-3>)-<speaker>-<word>.wav`, German nouns often with the article
  (`LL-Q188 (deu)-Natschoba-der Stiefel.wav`), Japanese in kanji or kana (`LL-Q5287 (jpn)-葵心-猫.wav`,
  `…-Fukujinzuke-ねこ.wav`), Mandarin as `(cmn)`. **Verified** (live search results).
- **Built**: one Commons search with a regular expression over file titles that matches only files of exactly
  this word, Wiktionary's and Lingua Libre's together:
  `intitle:/(LL-Q[0-9]+ \((deu)\)-.+-((der|die|das) )?|De(-[a-z][a-z])?[- ])(Stiefel)[0-9]?\.(wav|ogg|…)/i`.
  **Verified** (curl and the extension's own code run against the live API): *Stiefel*, *der*, *Hund*, 猫,
  先生 (ja), 你好, 先生 (zh) return exactly their files; 0.3–1.6 s typically, one cold query took 18 s and
  猫 (zh) 8 s. So the search has an 8 s limit and then falls back to a plain title search
  (`intitle:"<word>" intitle:"(<code>)"`), filtered the same way. Yomitan uses the same kind of search
  (**Documented**: `ext/js/media/audio-downloader.js` in yomidevs/yomitan, `_getInfoLinguaLibre`,
  `_getInfoWiktionary`).
- Answers (also "nothing found") are remembered in IndexedDB (`mitaii-audio`): found for 30 days, nothing
  for 3 days.
- **Verified** (curl with an `Origin` header): the API answers `Access-Control-Allow-Origin: *` for
  `origin=*` requests, so the background needs no host permission; **Documented**: without host permission an
  extension's requests follow CORS like a web page's
  (<https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/host_permissions>).
  **Unverified in a browser**: that Chromium's and Firefox's background fetches succeed without the
  permission (the lead should check, see the report).
- Playing: an `<audio>` element in the page loads `upload.wikimedia.org` files; no permission is needed for
  media, but a site's Content Security Policy (`media-src`) can refuse it. Then the next recording is tried,
  and the panel says the page does not allow it and points at the voice in the menu. **Unverified** which
  video sites refuse.

## Tatoeba (example sentences)

- **Documented**: <https://api.tatoeba.org/openapi.json> — `GET /v1/sentences?lang=deu&q=<word>&has_audio=yes&sort=words&include=audios`
  gives sentences with `audios[]` (`author`, `license`, `attribution_url`). **Verified** (curl): answers with
  `Access-Control-Allow-Origin: *`.
- **Verified** (curl): the `download_url` the API returns (`/v1/audio/<id>/file`) answers 404; the path in
  the OpenAPI document, `/v1/audios/<id>/file`, answers 200 `audio/mpeg`. mitaii builds that one.
- Licences per recording: **Verified** (API answers): CC BY 4.0, CC BY-NC 4.0, CC0, or empty.
  **Documented** (<https://en.wiki.tatoeba.org/articles/show/faq>, "For the audio data"): the audio corpus
  has a wide range of licences, each recording's must be checked, and reusers should name each member and the
  licence they chose. **Unverified**: what an empty licence means; mitaii treats it as not reusable and
  leaves those recordings out. **Built**: only recordings with a licence are offered, each shown with its
  author and licence. NC licences are allowed in mitaii (free, non-commercial) and are named on each item.
- **Built** as an optional source (on by default once recordings are on; sentences appear in the menu only,
  never as "the word").

## Forvo

- **Documented** (<https://api.forvo.com/documentation/general-information/>, read 2026-12-14): "Your
  application will only use one API key. You can't create different ones for getting more requests or even
  encourage end users to get their own API keys. This is forbidden." and "It is not allowed to cache audio
  pronunciations." Audio links expire after 2 hours; every play counts as a request.
- **Documented** (<https://api.forvo.com/plans-and-pricing/>): Non-Profit plan US$2/month, 500 requests/day,
  no commercial use, attribution "Pronunciations by Forvo"; commercial from US$28.95/month.
- **Decision**: not built. A learner-key source is forbidden by the terms, and a single project key would
  need the owner to pay and stay under 500 plays a day for all users. The learner can still point a custom
  URL source at a service they use themselves.

## Shtooka / SWAC

- **Unverified**: shtooka.net has been offline for years; its collections (CC BY) were largely uploaded to
  Wikimedia Commons, where Wiktionary uses them (for example `De-at-Hund.ogg` is credited "Alexandra
  Poelzlbauers, Vion Nicolas", licence CC BY 2.0 fr, **Verified** via the API, which matches the SWAC
  Austrian German collection). So these recordings already arrive through the Wiktionary source; no
  separate source was built.

## JapanesePod101

- Not used: its audio endpoint is unofficial and carries no licence (owner's instruction).

## The learner's own sources (Yomitan-style custom URL)

- **Documented** (yomidevs/yomitan `ext/data/schemas/custom-audio-list-schema.json` and
  `audio-downloader.js` `_getCustomUrl`): a URL template with `{term}`, `{reading}`, `{language}`; either
  the audio itself or JSON `{"type":"audioSourceList","audioSources":[{"name":"…","url":"…"}]}`.
- **Built**: the same template and list format (values URL-encoded); a list source asks for the site's host
  permission when added (needed to read the list across origins); sound sources need none. Covers local
  audio servers (for example Yomitan's local audio add-on) and services the learner already pays for.

## Not done / open

- Japanese bundled names (Wiktionary has too few, named in romaji).
- German Wiktionary's own recordings (the German edition extract) could fill entries the English edition
  lacks; not measured.
- A keyboard key for "play the word" in the overlay (the quick popup over a video takes no clicks).
