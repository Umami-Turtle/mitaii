# Copy-protected (DRM) streaming sites to test mitaii on

Research date: 2026-12-14/15. Items: MINE-06 (cards from protected video), SUB-61 (subtitles on any
site), ENG-04 (spike: subtitles, sound and pictures on protected sites), SUB-41's general case.
Every claim is marked:

- **Tested**: run here in the test browsers with `packages/e2e/probe.mjs` (or `drm.mjs`), output read.
- **Documented**: stated by the site or a reliable source (link given).
- **Assumed**: inference, not checked.

Test machine: Linux (CachyOS), Chromium 159 (Arch build), Firefox 162. Both test browsers got Google's
Widevine module 4.10.3112.0 copied from this machine into their throwaway profiles
(`packages/e2e/lib/widevine.mjs`); neither ships it. **The machine's public IP geolocated to Austria
(`ipinfo.io` said `AT`) during the tests**, not Germany, which matters for Joyn (redirected to joyn.at)
and ZDF (blocked). Only normal playback of free content was used: no account, no downloading,
nothing that gets around the copy protection. Consent banners were answered with the "no consent"
choice.

## Recommendation

**By hand, in your own browser (Firefox and Chromium, on Linux):**

1. **Joyn, free tier, no account** (`joyn.de`; from Austria `joyn.at`): German films and series with
   **German subtitles for the deaf ("Deutsch – Gehörlosenuntertitel")**, Widevine-protected. Tested
   title: **"Fack ju Göhte 2"** (`https://www.joyn.de/filme/fack-ju-goehte-2`, film starts after
   adverts). This is the closest free match to Netflix: DRM, German audio, German subtitles listed
   in the stream's manifest. Turn mitaii on for joyn.de, start the film, check that the subtitles
   appear in mitaii's overlay (they did here, after the fix described below), mine a line (the frame is black, so the card should
   get the film's picture from the page's `og:image`, with a one-time explanation), and in
   Chromium try "Record this tab's sound for cards" from the toolbar button first.
2. **Pluto TV on demand, no account** (`pluto.tv/de/on-demand`): Widevine-protected films that play
   in both browsers here. The film tried (*Boys, Girls & a Kiss*,
   `https://pluto.tv/gsa/movies/64d2381f334a8a001398b09a/`, German audio) had **no subtitles**, so it
   is good for checking the picture and sound of cards on a protected film, and for loading subtitles
   from a file (drop an `.srt` onto the video) or mitaii's online search.

Japanese with subtitles: no free, account-less DRM site with Japanese audio and subtitles was found.
ZDF's Mediathek offers the Japanese film **"Tokyo Godfathers"** (until 2026-12-20,
`https://www.zdf.de/video/animation/tokyo-godfathers-movie-100/tokyo-godfathers-100`) but it is
blocked outside Germany, so it was not tried; ZDF normally uses no DRM (Assumed), so it would test
subtitles, not copy protection. Crunchyroll needs a (free) account and was not tried.

**Automated:** `packages/e2e/drm.mjs` on Google's public Widevine test stream of *Sintel* (the stream
of the Shaka Player demo) with its German WebVTT subtitles, played by a tiny DASH player on a local
page. It runs in about a minute per browser and checks the licence, the overlay with the German line
from the player's subtitle request, the black frame, the poster on the card, and the sound note.
Passes in Chromium 159 and Firefox 162, with and without hardware acceleration (`E2E_NO_GPU=1`).

## What was tried

| Site | Free, no account? | DRM (key system) | Subtitles, format | Plays in our Chromium / Firefox | mitaii |
|---|---|---|---|---|---|
| **Joyn** free tier (joyn.at from here) | Yes (adverts; cookie banner) — Tested | **Yes, Widevine** (licence accepted) — Tested | German SDH subtitles listed in the DASH manifest — Tested | Chromium: yes — Tested. Firefox: not tried (its banner sits where scripts cannot click it, and the Firefox driver has no real clicks) | Overlay over the video inside a shadow root; frame black. Subtitles: listed but failed to download before the fix (below); **after it, the German SDH track loads (2030 lines) and the overlay shows its lines**, e.g. "Ja? – Herr Badebrecht vom Bildungsministerium." — Tested (Chromium) |
| **Pluto TV** on demand | Yes (adverts; cookie banner) — Tested | **Yes, Widevine** for films (DASH `…/stitch/dash/episode/…/main.mpd`); the small live-channel preview is unprotected HLS — Tested | Film tried: none (only an empty English placeholder from the preview channel) — Tested | Yes / Yes — Tested | Overlay attached; frame black in both — Tested |
| **Rakuten TV** free ("Kostenlos") | Documented yes ([Netzwelt](https://www.netzwelt.de/video-streaming/kostenlose-streamingdienste/index.html), [Mobiflip](https://www.mobiflip.de/?p=495679)) | Not reached | Not reached | **No: "Playback auf GNU/Linux … du kannst auf GNU/Linux keine Filme abspielen"** — Tested | — |
| **ARD Mediathek** | Yes — Tested | **No** (no key system asked for, frame readable) — Tested | WebVTT and EBU-TT files per programme (API `mediaCollection.subtitles`) — Tested with curl | Yes / Yes — Tested | Overlay attached; no subtitles found, because the player fetches them only once the viewer turns them on — Tested |
| **ZDF Mediathek** | Yes | Not reached (Assumed none) | Not reached | **Blocked here: "nur in Deutschland"** — Tested | — |
| **Arte** | Yes — Tested | **No** — Tested | WebVTT renditions in the HLS stream (German forced, French SDH) — Tested | Yes (Chromium) — Tested | Overlay attached; German track listed but failed to download before the fix; **after it, it loads (10 lines: a "forced" track only covers on-screen text) and is chosen** — Tested |
| **YouTube** free films with adverts | **Not offered in Germany**: the German film store (`/feed/storefront?gl=DE`, consent cookie set) has no free shelf — Tested with curl | (paid/rented films use Widevine — Documented in earlier ENG-04 notes, not re-tested) | — | — | — |
| **Tubi** | **Not available**: `tubitv.com` redirects to `gdpr.tubi.tv` — Tested with curl | — | — | — | — |
| **Bitmovin DRM demo** (`bitmovin.com/demos/drm`) | Yes, a test page | **Yes, Widevine** (licence accepted; FairPlay and PlayReady refused) — Tested | None | Yes / Yes — Tested | Overlay attached; frame black in both — Tested |
| **Shaka Player demo** (Sintel, Widevine) | Yes, a test page | Widevine — Tested | 10 WebVTT files in the manifest, German among them — Tested | The public demo page, opened with a manifest in its address, loaded without its licence server (error), so `drm.mjs` plays the same stream on a local page instead — Tested | see `drm.mjs` |
| **`drm.mjs`** local page, Sintel test stream | Yes | **Widevine** (`SW_SECURE_CRYPTO`) — Tested | German WebVTT, fetched by the player from another host with `Access-Control-Allow-Origin: *` — Tested | Yes / Yes — Tested | **Overlay shows the German line; card gets the poster; correct sound note** — Tested, both browsers |

What every protected video had in common (Tested, both browsers, hardware acceleration on and off):

- Only Widevine at software level (`SW_SECURE_CRYPTO`, `SW_SECURE_DECODE`) is granted on Linux;
  hardware levels and PlayReady are refused. Sites fall back to the software level and play.
- **A canvas copy of a protected frame is pure black** (every pixel 0), in the page and in an
  extension's isolated world, in Chromium and Firefox, **with hardware acceleration on and off**
  (Chromium `--disable-gpu`; Firefox `layers.acceleration.disabled`, software WebRender, no hardware
  decoding). So mitaii's card pictures from protected video always come from the poster.
- `video.mediaKeys` is set, so mitaii's `isProtected` check recognises the video.

## Problems found in mitaii, and what was done

1. **Subtitle files listed in a manifest could not be downloaded on real sites (SUB-61). Fixed.**
   The page-world loader (`entrypoints/generic-main.content.ts`) fetched them with the page's
   cookies (`credentials: 'include'`). Video CDNs answer `Access-Control-Allow-Origin: *`, which
   browsers refuse for requests carrying cookies, so every file failed with "Failed to fetch" (Joyn's
   German SDH track, Arte's German track; the Shaka demo's console shows the same refusal). Now the
   file is asked for the way players ask, without cookies, and only on failure again with them
   (`fetchTrackText` in `lib/page-tracks.ts`, unit-tested in `test/page-fetch.test.ts`; `drm.mjs`
   serves its subtitles that way from the other local host). Re-checked live: Joyn's German SDH track
   (2030 lines, shown in the overlay) and Arte's German track now load.
2. **In Chromium, protected videos said "Firefox cannot record the sound…" and the toolbar popup hid
   "Record this tab's sound for cards" (MINE-06). Fixed.** `tabCapture` is an optional permission,
   absent until the learner grants it from that very button, so the status said "unsupported". Now
   Chromium counts as able to record once offscreen documents exist (`lib/capture/tab-audio.ts`,
   test in `test/capture-tab.test.ts`); `drm.mjs` checks the note in both browsers.
3. **The black-frame explanation was misleading (fixed by the lead, 2026-12-15, with the wording below).** It says turning off hardware
   acceleration "often lets mitaii see the video"; for Widevine on Linux it never did (above).
   Suggested wording: "This site protects its video, so the browser shows extensions only black
   pictures. The card uses the title's poster instead." (`capture.blackFrame` in
   `lib/i18n/en/capture.ts` and the German file.)
4. **ARD (and other players) fetch subtitles only when the viewer turns them on** (not changed): mitaii
   then finds none until the learner switches the site's subtitles on once. A hint in the overlay
   ("turn on the site's subtitles") or reading ARD's API would help.
5. **Poster fallback on the real sites:** none of the protected videos had a `poster` attribute, but
   Pluto's film page and Joyn's film and player pages carry an `og:image` of the title (Tested with
   curl; Pluto's is WebP), which mitaii falls back to. The Bitmovin demo has neither, so a card there
   gets no picture. Mining on the real sites was not automated (it needs subtitles on screen).

6. **The recorded sound of a protected tab never reached a card (MINE-06). Fixed 2026-12-22 (W63).** The
   background passed the overlay's request to the recorder with the request's own message type on top, so the
   recorder did not take it for its own, and the card said "The recording was silent". With the fix, on the
   Widevine stream in Chromium 159 (`drm.mjs chromium --record`), a line mined while the film plays is saved
   with 4.8 s of its sound, not silent (**Tested**). So Chromium's tab recording does hear Widevine sound at the
   software level. The check starts the recording with a switch of the test build; the click on the toolbar
   button, and sites with an account, were not tried (MINE-30).

## How to repeat

```sh
cd packages/e2e
node drm.mjs chromium && node drm.mjs firefox             # the automated check
node drm.mjs chromium --record                             # a card's sound from the protected tab
node probe.mjs "https://pluto.tv/gsa/movies/64d2381f334a8a001398b09a/" --lang de --seconds 100 \
  --start "<script that clicks the consent banner's 'Essential Only' and the film's 'Watch Now'>"
node probe.mjs "https://www.joyn.at/play/filme/fack-ju-goehte-2" --lang de --seconds 120 \
  --tap-text "Schließen des Cookie-Banners ohne Einwilligung"
node probe.mjs "<url>" --browser firefox ...               # the same in Firefox
```

The probe prints, per frame, the DRM spy's report (key systems asked for and granted, licence,
whether the frame reads as black, subtitle requests) and mitaii's sources for the video.

## Netflix (SUB-41, W33)

Research date: 2026-12-15. No Netflix account was used: everything below is read from the sources
named, built against synthetic data, and checked in the browsers on an imitation of Netflix's player
(`packages/e2e/netflix-fake.mjs`). The real check, `packages/e2e/netflix.mjs`, waits for the owner's
account (see `packages/e2e/README.md`, "Netflix").

Sources read (for the approach; no code copied):

- **[NSD]** Tithen-Firion's "Netflix - subtitle downloader" userscript, v4.2.9, MIT, last changed
  2026-06-16 (`github.com/Tithen-Firion/UserScripts`, `Netflix_-_subtitle_downloader.user.js`).
- **[asb]** asbplayer at commit `9e56e38` (2026-12-14), `extension/src/entrypoints/netflix-page.ts`
  and its subtitle reader (`github.com/killergerbah/asbplayer`). Its LICENSE file at that commit is the
  AGPL-3.0 (not MIT as once assumed); either way compatible with mitaii.
- Language Reactor is closed source and was not looked at.

### How Netflix delivers subtitles

- **The manifest.** When a title starts, the player writes a manifest request with `JSON.stringify`
  (an object whose `url` contains `manifest` or `licensedManifest`, with `params.profiles`,
  `params.showAllSubDubTracks`, `params.preferredTextLocale`) and parses the reply with `JSON.parse`.
  The reply's `result` has `movieId` and `timedtexttracks` (older: `textTracks`). Each track has
  `language` (BCP 47), `rawTrackType` (`subtitles` / `closedcaptions`), `isForcedNarrative`,
  `isNoneTrack` (the "Off" entry), `trackVariant`, and `ttDownloadables` (older: `downloadables`) keyed
  by format: `webvtt-lssdh-ios8` (WebVTT), `dfxp-ls-sdh` (DFXP), `imsc1.1` (IMSC 1.1), `simplesdh`.
  Each holds its addresses as `downloadUrls: { cdnId: url }` or `urls: [{ url }]`. — **Documented** [NSD].
- **Text formats are offered only when asked for:** the userscript adds those four profiles to
  `params.profiles`. — **Documented** [NSD]. mitaii appends them (the userscript puts them first);
  that the order does not matter is **Assumed**.
- **Hidden languages.** `showAllSubDubTracks = true` asks for every language, including those the
  menu hides in the account's region; the userscript notes that Netflix has since "limited" this and
  that a language is listed when it is the `preferredTextLocale`. — **Documented** [NSD]. mitaii sets
  both, with the learner's language as the preferred one, only while mitaii is on for netflix.com.
  Whether the learner's own language (the translation line) is still listed when hidden is
  **Assumed** not; it usually is in the menu anyway.
- **Picture tracks.** `nflx-cmisc` downloadables are images of text, and the player marks such tracks
  `isImageBased`; text readers skip them. — **Documented** [asb]; that a track can have *only*
  pictures (some languages' subtitles) is **Assumed** from the brief and older reports. mitaii lists
  them as unreadable. Reading them from the picture (W31's OCR) is no way out on Netflix: the video's
  frames are black to extensions under Widevine (section above), so only the image files themselves
  could be read, which mitaii does not download.
- **The player's own list (newer route).** asbplayer no longer reads the manifest: it asks the player
  (`netflix.appContext.state.playerApp.getAPI().videoPlayer`, the last of
  `getAllPlayerSessionIds()`, `getVideoPlayerBySessionId(id)`) for `getTimedTextTrackList()`
  (`trackId`, `bcp47`, `displayName`, `rawTrackType` in capitals, `isNoneTrack`, `isForcedNarrative`,
  `isImageBased`), and finds download addresses in the player's state
  (`getState().videoPlayer.cadmiumPlayerRepository.playersById[sessionId]`) as objects
  `{ type: 'timedtext', trackId, urls: [{ url }] }`, IMSC 1.1. A track gets an address only once the
  player has loaded it, so asbplayer selects it with `setTimedTextTrack` for a moment and puts the old
  one back. — **Documented** [asb]. mitaii does both: the manifest first, the player's list to fill
  gaps (and to tell which manifest tracks the menu hides), selecting a track briefly when neither has
  an address.
- **The files.** Netflix's IMSC uses tick times (`ttp:tickRate="10000000"`, `begin="10000000t"`) and
  ruby for Japanese readings (`tts:ruby` on styles: container / base / text); lines shown in two places
  at once are separate `<p>`s in different regions. — **Documented** [asb] (its reader and tests).
  mitaii's TTML parser already read ticks; it now drops ruby readings (and `<rt>`/`<rp>` in WebVTT) and
  joins lines with equal times into one (`crates/mitaii-core/src/subtitles/ttml.rs`, unit-tested with
  synthetic IMSC). The addresses are on Netflix's CDN and are fetched from the page, as the player does.

### Seeking, title, episodes, picture quality

- **Seeking.** Setting `video.currentTime` on Netflix makes the player fail ("Whoops, something went
  wrong", error M7375) — reported by developers ([Stack Overflow, archived](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/61963921/seek-to-a-point-in-a-netflix-video))
  and extension makers ([Turn Off the Lights](https://www.turnoffthelights.com/support/browser-extension/how-to-solve-this-netflix-error-code-m7375-when-using-turn-off-the-lights/));
  Netflix's own help names extensions as a cause of M73xx errors
  ([M7353-5101](https://help.netflix.com/en/node/101923)). **Documented** (not reproduced here). The way
  round is the player's `seek(ms)`, called from the page's world (a content script cannot see the
  `netflix` global). — **Documented** [asb], same Stack Overflow thread. asbplayer also forces the
  player's "precise seeking" by wrapping `Function.prototype.apply`; mitaii does not (it would slow
  every function call on the page), so seeks may land at Netflix's nearest seek point (**Assumed**;
  `netflix.mjs` prints where each line key lands).
- **Title, season, episode.** Netflix's `/metadata?movieid=` reply: `video.type` (`show`, `movie`,
  `supplemental`), `video.title`, `video.currentEpisode`, `video.seasons[].seq` and
  `.episodes[].{id, seq, title}`. — **Documented** [NSD]. The player API has
  `getVideoMetadataByVideoId(id).getCurrentVideo()` with `getTitle()`, `isEpisodic()`,
  `getSeason()._season.seq`, `getEpisodeNumber()`, `getEpisodeTitle()`. — **Documented** [asb]. The
  artwork fields (`artwork`, `boxart`, `storyart` with `url`, `w`) mitaii takes the card picture from
  are **Assumed**; without them a card from Netflix has no picture.
- **Episode changes** happen without a page load: the address moves to `/watch/<new id>` (**Assumed**;
  common knowledge, asbplayer re-reads per title). mitaii watches the address and starts over.
- **"Replay the moment"**: `https://www.netflix.com/watch/<id>?t=<seconds>` (**Assumed**, from the
  brief and share links; not checked).
- **Netflix's own subtitles** are drawn in `.player-timedtext` (**Assumed**, long-standing class
  name); mitaii hides it while it shows a track. The fullscreen button's `data-uia` name used by the
  e2e script is **Assumed** too.
- **720p on Linux.** Netflix's help tables (German and Polish editions,
  [de](https://help.netflix.com/de/node/30081)) cap Chrome and Firefox on Linux at 720p (HD); the
  English page is less clear ([en](https://help.netflix.com/en/node/23742)). **Documented**, with that
  caveat. It does not matter to mitaii: subtitles are text and the frames are black to extensions at
  any resolution.

### What mitaii does on Netflix (W33)

Netflix is a site the learner turns on, like any other (no permission at install). On netflix.com the
any-site scripts hand over to the Netflix adapter (`lib/adapters/netflix*.ts`; architecture section 42).
Cards get the sound only through Chromium's tab recording ("Record this tab's sound for cards"), and
Firefox says it cannot record; the picture is the title's artwork when the metadata has one.
