# External subtitle sources (ACQ-01, ACQ-02)

Research date: 2026-12-14. Scope: sources the extension's background service can search and download
from when a video has no subtitles in the learner's language. Each fact is marked:

- **Verified**: checked live on 2026-12-14 (curl output, or a page read directly). How it was checked is given.
- **Documented**: stated in the source's own docs or by its staff; link given.
- **Unverified**: from secondary sources or inference only.

## Policy (LEGAL-05, ACQ-25; 2026-12-21)

What mitaii does with other people's subtitle services, and what it does not do. A new source has to
fit this before it is added.

1. **Nothing goes through us and nothing is stored centrally.** mitaii has no server for subtitles. The
   learner's browser talks to the source directly; a file that was chosen is kept only in that browser.
   Download links are never kept (OpenSubtitles and Assrt both let them expire).
2. **Only sources with a public API meant for programs.** No scraping and no way around captchas or logins.
3. **Nothing is searched before the learner allowed it** (the sources' host permissions, and Firefox's own
   data consent, `consent.ts`). After that mitaii searches when the learner opens the search, and by itself
   when a video has no subtitles in the language being learned; that automatic search downloads nothing. The
   next episode's file is fetched ahead only for a title whose subtitles came from a search. Requests stay
   under each source's published rate.
4. **Whose key.**

   | Source | Key | Counted for |
   |---|---|---|
   | OpenSubtitles | One application key shipped with mitaii, as they require. The learner may sign in with an account of their own | The internet address without an account, the account with one |
   | SubDL, Jimaku, Subsource | The learner's own free key | The learner |
   | Assrt | The learner's own token | The learner, and the internet address |
   | Gestdown, LRCLIB (song lyrics) | None | The internet address |

5. **What is kept, and where.** Keys (`sourceKeys`) and the OpenSubtitles session (`openSubtitlesAccount`:
   name, token, allowance) are in this browser's extension storage. The OpenSubtitles password is sent to
   them once and never kept. The token goes only to `*.opensubtitles.com`, and ends after about a day, when
   the learner signs in again. None of this is in a backup or the export, and there is no option to put it there.
6. **Limits are said plainly.** After a download, the search shows how many OpenSubtitles downloads are left
   that day and when new ones come (`remaining` and `reset_time_utc` in their answer). When they are used up,
   mitaii says so with the time and does not keep asking. It never switches address or key to get more.
7. **Credit.** Assrt asks for “字幕服务由 assrt.net 提供” with a link: shown under the results whenever one of them
   comes from Assrt. Every result names its source.
8. **If a source asks us to stop**, or its terms change, its provider is taken out of `providers.ts`; files
   already loaded stay the learner's.

**How this was checked.** *Tested* against recorded and made-up answers (`test/w63-sources.test.ts`,
`test/subtitle-sources.test.ts`) and in both browsers with a made-up account (`packages/e2e/wave12-watch.mjs`,
step `account`). *Documented*: login, `remaining`, `reset_time_utc`, status 406 when used up and 401 for an
ended session, from OpenSubtitles' OpenAPI description; search, detail, `filelist` and the credit from
assrt.net/api/doc. *Not tried*: a real OpenSubtitles login and a real Assrt token (no accounts for tests).
How many downloads a free account has is read from the login's answer, since their pages disagree (10 or 20).

## Comparison

| Source | API | Auth | Free limits | Formats served | de / ja / zh coverage | Alive 2026-12 | Verdict |
|---|---|---|---|---|---|---|---|
| OpenSubtitles.com REST | Yes, JSON | App key (shipped in the app) + optional user login | Anonymous 5 downloads/day per IP per key; logged-in free 20/day (one doc says 10); VIP 1000; search unlimited; 5 req/s per IP | SRT/VTT/etc. converted server-side, always UTF-8 | All three; `zh-cn`, `zh-tw`, `ze` (bilingual) | Yes | **Implement first** |
| OpenSubtitles.org XML-RPC | Yes, XML-RPC | Registered user agent (none issued since 2022) | VIP-gated | gz | — | Responds | Skip |
| SubDL | Yes, JSON (v1 + v2) | Per-user key (free account) | Free key: 2,000 searches + 50 downloads/day | ZIP, or single raw file | 90+ languages, anime; includes Subscene archive | Yes | **Implement first** (user key) |
| Subsource | Yes, JSON | Per-user key | Free key: 60/min, 1,800/h, 7,200/day | ZIP | Unverified | Yes | **Implemented** (user key, 2026-12-22) |
| LRCLIB | Yes, JSON | None | Per client, not published as a number | Timed lyrics (LRC) | Songs only, many languages | Yes | **Implemented** for songs (2026-12-22) |
| Jimaku | Yes, JSON (OpenAPI) | Per-user key (free account) | IP rate limit, 25 per window | SRT, ASS, ZIP, 7z, SUB/IDX, SUP | Japanese only (anime, some live action) | Yes | **Implement first** (user key) |
| Gestdown (Addic7ed proxy) | Yes, JSON | None | Unverified | Raw SRT | German TV verified; TV only | Yes | **Implement first** |
| Assrt 射手网(伪) | Yes, JSON | Per-user token | 20 req/min shared by token **and** IP | SRT/ASS/SSA/VobSub, often RAR/ZIP | Chinese (Simplified, Traditional, bilingual) incl. anime | Yes | **Implemented** (user token, 2026-12-21) |
| Kitsunekko | No (directory listing) | None | — | SRT, ASS, RAR, ZIP | Japanese anime | Yes | Skip (Jimaku covers it) |
| Addic7ed (direct) | No | Login for more | Unverified | SRT | German TV | Yes | Use through Gestdown |
| SubHD | No (internal JS endpoints) | — | — | Archives | Chinese | Yes | Skip |
| Zimuku / srtku | No | — | — | — | Chinese | Behind a captcha firewall | Skip |
| Podnapisi | Had one | — | — | — | — | **Down**: no DNS A record | Skip |
| Subscene | — | — | — | — | — | **Closed** | Skip (archive is in SubDL) |
| Subtitle Cat | No | — | — | — | Machine-translated | Yes | Skip |
| YIFY Subtitles | No | — | — | ZIP | Movies only | Yes | Skip |
| SubCentral.de | No (forum) | Forum login | — | Archives | German TV | Yes | Skip (link out at most) |

## Making requests from the extension (User-Agent)

- **Verified (MDN, [Forbidden request header](https://developer.mozilla.org/en-US/docs/Glossary/Forbidden_request_header)):** "The User-Agent header used to be forbidden, but no longer is. However, Chrome still silently drops the header from Fetch requests (Chromium bug 571722)." So Firefox's `fetch` can set `User-Agent`, but Chromium's cannot.
- **Documented ([MDN ModifyHeaderInfo](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/declarativeNetRequest/ModifyHeaderInfo)):** a `declarativeNetRequest` `modifyHeaders` rule can `set` request headers, and `User-Agent` is on the list of headers it may change. In Chromium, set the app's User-Agent with a session or dynamic rule limited to the API host and to requests the extension makes itself (`tabIds: [-1]`, or `initiatorDomains` set to the extension's ID). Unverified: tested in neither browser.
- Requirements per source:
  - OpenSubtitles **requires** a User-Agent. **Verified:** an empty User-Agent gets `403 {"error":"User agent required"}`. **Documented:** it must be `AppName vX.Y`, and generic or library-default agents "are liable to be blocked" ([staff reply, 2026-10](https://forum.opensubtitles.com/t/proper-flow-and-quotas-for-integration-into-free-app/8038)). **Unverified:** whether the browser's default User-Agent with a valid key is accepted. Use the DNR rule.
  - Jimaku asks for a descriptive User-Agent, or `X-Client-Id` "if User-Agent cannot be set (e.g. due to using fetch)". **Documented:** `https://jimaku.cc/api/openapi.json`.
  - Wikidata: browser clients send `Api-User-Agent` instead. **Documented:** [Wikimedia User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy).
  - SubDL, Subsource, Assrt and Gestdown document no User-Agent requirement. Unverified with a real key.
- CORS is not a problem with host permissions. **Verified:** OpenSubtitles sends `access-control-allow-origin: *` anyway.

## OpenSubtitles.com (REST API)

- **API.** Base URL `https://api.opensubtitles.com/api/v1`. The VIP server, `vip-api.opensubtitles.com`, is returned by `/login` as `base_url`. Endpoints: `/subtitles` searches by `query`, `imdb_id`, `tmdb_id`, `parent_imdb_id` / `parent_tmdb_id` + `season_number` + `episode_number`, `moviehash`, `languages`, `year`, `type`, `hearing_impaired`, `machine_translated` (default exclude), `ai_translated`, `trusted_sources`. `/download` is a POST with `file_id` (plus optional `sub_format`, `in_fps`/`out_fps`, `timeshift`) and returns `link`, `remaining`, `requests`, `reset_time_utc`. `/features` lists episodes. **Documented:** OpenAPI spec 1.0.1 ([mirror of the official spec](https://github.com/soenneker/soenneker.opensubtitles.openapiclient/blob/main/openapi.json); the official docs at [opensubtitles.stoplight.io](https://opensubtitles.stoplight.io/docs/opensubtitles-api) render only with JavaScript).
- **Auth.** **Verified:** without `Api-Key`, `/subtitles` and `/download` return `403 "You cannot consume this service"`, while `/infos/formats` and `/infos/languages` answer. **Documented (spec):** "The Api-Key header is always required. The Authorization header identifies the user whose quota is used." `/login` is limited to 1 request/s, 10/min and 30/h, and the token lasts 24 h ([staff reply](https://forum.opensubtitles.com/t/proper-flow-and-quotas-for-integration-into-free-app/8038)).
- **Shipping the key in an open-source app.** **Documented (staff, 2026-10-06):** "shipping your consumer key inside the app is the intended model: one key per application." **Unverified** (search-engine snippet of the Getting Started page, which I could not render): "if you build an application requiring users to create their own API key, we will ban its access." The key will be public in the AGPL source, and a leaked key that gets abused could be revoked. Expect that.
- **Consequence for FEATURES.md.** ACQ-01 and LEGAL-05 say "the user supplies their own account/key". For OpenSubtitles it must be **our app key, plus the user's own account login (optional)** for a higher quota.
- **Limits.**
  - **Verified:** response headers `ratelimit-limit: 5`, `x-ratelimit-limit-second: 5`.
  - **Documented** ([help: about the API](https://opensubtitles.tawk.help/article/about-the-api)): "Without an account: up to 5 subtitles per day. With a free account: up to 20." [Help: getting started](https://opensubtitles.tawk.help/article/getting-started) says "no limit on searching", anonymous 5 per 24 h per IP, and logged-in users "from 10 for regular users to 1000 for VIP". The two pages conflict on 10 or 20; read `user.allowed_downloads` from `/login`.
  - **Documented (staff):** anonymous downloads are counted per IP per key, and only if "allow anonymous downloads" is enabled in the key's settings (otherwise 401). Counters reset at midnight UTC. Re-requesting the same `file_id` within 3 h is free. A VIP user who logs in through a free key gets the VIP allowance.
- **Terms.** Searching sends params sorted alphabetically and in lowercase, without default values. **Verified:** unsorted params got a `301` to the canonical order. The download link lasts at most 3 h, so do not cache the link, but caching the file is fine. **Documented:** spec. The full terms page (`opensubtitles.com/en/terms`) returned 403 to scripted fetches. **Unverified:** attribution and caching terms.
- **Formats.** **Verified:** `/infos/formats` lists `srt, sub, mpl, webvtt, dfxp, txt`. **Documented:** "Subtitle file in temporary URL will be always in UTF-8 encoding."
- **Coverage.** **Verified:** `/infos/languages` has 105 languages, including `de`, `ja`, `zh-cn`, `zh-tw` and `ze` ("Chinese bilingual"). Per-title coverage was not testable without a key.
- **Alive.** **Verified.**
- **Moviehash (local files only, SUB-46).** The hash is the file size plus the 64-bit little-endian sum of the first and last 64 KiB, mod 2^64, as 16 hex digits; there is no hash for files under 128 KiB. **Verified:** [subliminal `hash_opensubtitles`](https://github.com/Diaoul/subliminal/blob/main/src/subliminal/refiners/hash.py). In the extension this is two `Blob.slice()` reads of a user-chosen file. Streams have no file, so the hash does not apply to them. Staff note that hash matches are rare, and advise sending the hash together with a query or ID and comparing the `release` field.

### Legacy opensubtitles.org XML-RPC

- **Verified:** `api.opensubtitles.org/xml-rpc` still answers `ServerInfo`. `LogIn` with an unregistered user agent returns `401 Unauthorized`.
- **Documented** (secondary sources: [FileBot forum](https://www.filebot.net/forums/viewtopic.php?p=61644), [VideoLAN forum](https://forum.videolan.org/viewtopic.php?p=545289)): registration of new user agents stopped in June 2022, and access became VIP-only.
- **Skip.** Our app can get neither a user agent nor access.

## SubDL

- **API.**
  - v1: `GET https://api.subdl.com/api/v1/subtitles` with `film_name`, `file_name`, `imdb_id`, `tmdb_id`, `sd_id`, `type`, `season_number`, `episode_number`, `year`, `languages`, `unpack=1` (lists the files inside archives).
  - v2: `/api/v2/movies/search`, `/api/v2/subtitles/search`, `/api/v2/files/search` (by filename, or a batch of 50), and `/api/v2/subtitles/{nId}/download?format=zip|file`.
  - JSON responses carry `X-RateLimit-*` headers.
  - **Documented:** [subdl.com/api-doc](https://subdl.com/api-doc) and [subdl.com/developers](https://subdl.com/developers).
- **Auth.** **Verified:** with no key or a bad key the API returns `403 {"error":"not_authorized"}`. **Documented:** "Get your free API key" from the account panel. The key goes in an `Authorization: Bearer` or `X-API-Key` header.
- **Can we ship a key?** **Documented** ([terms](https://subdl.com/terms), "APIs, automation, and scraping"): "A free API key must not be used as a shared key to power a commercial service for its users. Alternatively, your app may let each user bring their own API key … Use each key only for that user; do not pool keys." mitaii is not commercial, but a single shared free key would hit 2,000 searches a day at once. **Use the user's own key.**
- **Limits.** **Documented** (developers page, tier table): Free gets 2,000 searches and 50 downloads a day; Pro gets 30,000 and 2,000. v1 docs also mention an "anonymous limit of 300 downloads per day per IP" on `dl.subdl.com`.
- **Formats.** ZIP archives by default. `format=file` returns the first file unzipped, and `unpack_files[].url` gives single raw files. **Documented.** Encodings are not normalised. **Unverified.**
- **Coverage.** "6,000,000+ individual files across 90+ languages", "Full Subscene legacy archive", and "Anime-friendly". **Documented** (developers page). German, Japanese and Chinese counts are not testable without a key.
- **Alive.** **Verified:** the API answers and the docs are dated 2026.

## Subsource

- **API.** Base `https://api.subsource.net/api/v1`:
  - `GET /movies/search?searchType=text|imdb&q=&imdb=&year=&type=movie|series&season=`
  - `GET /subtitles?movieId=&language=&releaseInfo=&hearingImpaired=&page=&limit=&sort=`
  - `GET /subtitles/{id}/download`, "as a ZIP archive"
  - Language filters use names such as `english`, not ISO codes.
  - **Documented:** [subsource.net/api-docs](https://subsource.net/api-docs) (parameter tables read from the page's JS bundle).
- **Auth.** **Verified:** `401 {"error":"API key required"…}`. **Documented:** `X-API-Key`, created in the account dashboard: "Keep your API key secure and don't share it publicly." **Use the user's own key.**
- **Limits.** **Documented:** a free key allows 60 requests/min, 1,800/h and 7,200/day; Pro allows 300/min, 10,000/h and 100,000/day.
- **Terms.** The terms page renders only with JavaScript and was not read. **Unverified.**
- **Coverage.** **Unverified:** it is widely described as a Subscene successor.
- **Alive.** **Verified.**
- **In mitaii** (`lib/sources/subsource.ts`, W71, 2026-12-22). `movies/search` by IMDb id where it is known, else by
  title; each season is an entry of its own; then `subtitles` in one language. Languages have names (`german`; Chinese
  has six). Request and answer shapes are the ones in their documentation. *Tested* against those shapes only: no key.

## LRCLIB (song lyrics)

- **API.** `GET https://lrclib.net/api/search?track_name=&artist_name=` returns records with `syncedLyrics` (LRC), the
  song's `duration` and `instrumental`; `GET /api/get/{id}` one of them. **Documented:** lrclib.net/docs.
  **Verified** with one search and `access-control-allow-origin: *`.
- **Auth and limits.** No key; clients name themselves in `User-Agent`. Limits are per client and "not part of the
  contract"; `Retry-After` on 429.
- **In mitaii** (`lib/sources/lrclib.ts`): asked only about songs, and no other source is. Records of another length
  (more than 8 s) are another recording and are left out; the same text is listed once.

## Jimaku (Japanese)

- **API.**
  - `GET /api/entries/search?query=&anilist_id=&tmdb_id=tv:123|movie:123&anime=`
  - `GET /api/entries/{id}/files?episode=` (episode is a best-effort guess from the filename)
  - Entries are keyed by AniList or TMDB IDs.
  - **Documented:** OpenAPI at `https://jimaku.cc/api/openapi.json` (licence field: AGPL-v3).
- **Auth.** **Verified:** `401 {"error":"unauthorized","code":7}`. **Documented:** "in order to use this API, an account is required". The API key goes in the `Authorization` header and is created on the account page. Nothing is said about apps shipping a key. **Use the user's own key**, or ask the operator.
- **Limits.** **Verified:** headers `x-ratelimit-limit: 25` per IP. **Documented:** rate limits are per IP and return 429 with reset headers.
- **Formats.** **Verified** (public page `jimaku.cc/entry/1`): files such as `(idx+sub).7z`; the upload form accepts ".srt, .ass, .zip, .sub, .sup, .idx". So 7z, image-based SUB/IDX and SUP occur. Text-only tracks need filtering.
- **Coverage.** Japanese subtitles for anime and live action. **Verified:** site navigation.
- **Alive.** **Verified:** the API and site answer.

## Gestdown (Addic7ed proxy): German TV

- **API.**
  - `GET https://api.gestdown.info/shows/search/{name}` returns shows with `tmdbId` and `tvDbId`.
  - `GET /subtitles/get/{showId}/{season}/{episode}/{language}`
  - `GET /subtitles/download/{subtitleId}`
  - **Verified:** a search for "Dark" found the show (TMDB 70523). S01E01 in German listed 2 subtitles, and the download returned `content-type: text/srt` with filename `Dark.S01E01.WEBRip.x264-STRiFE.de.srt`.
- **Auth.** None. **Verified.** The proxy is open source ([Belphemur/AddictedProxy](https://github.com/Belphemur/AddictedProxy), GPL-3.0, last push 2026-12-13). **Verified:** GitHub API.
- **Limits and terms.** No rate-limit headers were seen. **Unverified.** Be gentle: cache searches, and identify the app with a User-Agent.
- **Coverage.** TV only, from Addic7ed. German is among Addic7ed's languages. **Verified:** homepage.

## Assrt 射手网(伪) (Chinese)

- **API.**
  - `https://api.assrt.net/v1/sub/search?q=` (at least 3 characters; `cnt` up to 15; `is_file=1` and `no_muxer=1` for release filenames)
  - `/v1/sub/detail?id=` returns `url` and `filelist[]`, with per-file on-the-fly download URLs.
  - `/v1/sub/similar`, `/v1/user/quota`
  - Mirror domain: `api.makedie.me`.
  - **Documented:** [assrt.net/api/doc](https://assrt.net/api/doc) (last modified 2020-04-27).
- **Auth.** **Verified:** `{"status":20001,"errmsg":"invalid token"}`. **Documented:** each registered user has a 32-character token, sent as `?token=` or `Authorization: Bearer`. **Use the user's own token.**
- **Limits.** **Documented:** 20 requests/min, shared by each token and each IP. More can be requested by email, and non-commercial uses are preferred.
- **Terms.** **Documented:** free for personal users, and commercial use needs contact. "使用ASSRT API完全免费，但请在合适的位置添加来源说明及本站链接", i.e. show "字幕服务由 assrt.net 提供" with a link. Do not store download URLs, because they are unique and expire. The homepage links CC BY-NC-SA 3.0. **Verified:** homepage HTML.
- **Formats.** `subtype` values seen in the docs are "Subrip(srt)", "SSA" and "VobSub", often packed as RAR. The language flags `langchs`, `langcht` and `langdou` (bilingual) are **Documented**. Expect GBK/GB18030, Big5 and UTF-16. **Unverified:** no file was downloaded without a token.
- **Coverage and alive.** **Verified:** the site claims 438,835 subtitles. A search for "frieren" returned uploads dated 2026-03-30 and 2026-02-24 (Simplified ASS), plus older Traditional and bilingual files.

## Sources to skip

- **Kitsunekko.**
  - **Verified:** alive; 103 Japanese directories were updated in 2026. It is a static `dirlist.php` listing of SRT, ASS, RAR and ZIP files. In a small sample, 4 of 4 Japanese SRTs were UTF-8, 2 of them with a BOM.
  - It has no API and no published terms (**Unverified**), and Jimaku serves the same need through an API.
- **Addic7ed (direct).** **Verified:** alive. There is no API, so it would mean scraping with login and captchas. Use Gestdown instead.
- **SubHD.** **Verified:** alive, with Simplified and Traditional uploads from 2026. There is no API. Downloads go through an internal `POST /api/sub/prepare-download` called by site JS (version 2026-07). That is scraping and can break at any time.
- **Zimuku / srtku.com.** **Verified:** both domains return a "网站防火墙 … 请输入验证码" (web firewall: enter the captcha) page.
- **Podnapisi.** **Verified:** `podnapisi.net` has no A record, and `www.podnapisi.net` is NXDOMAIN (Cloudflare DNS-over-HTTPS).
- **Subscene.** **Verified:** the page says "Subscene is closed". SubDL claims the archive.
- **Subtitle Cat.** **Verified:** about 18 M subtitles, labelled "translated from English". Machine-translated target-language text is wrong for learners (see ACQ-08).
- **YIFY Subtitles (`yifysubtitles.ch`).** **Verified:** alive. It covers movies only, has no API, and the official domain is unclear.
- **SubCentral.de.** **Verified:** an active German forum with posts in 2026. Downloads are forum attachments, and there is no API. At most, link out.
- **tv4user.de** is a domain for sale. `subtitles.de` redirects to an unrelated site. **Verified.**
- **Shooter.cn API.** **Verified:** it still answers 1 byte (`0xff`, "no result") to an empty request. It is a hash-only API for local files. **Unverified:** whether it still has data.
- **AnimeTosho** (subtitles extracted from releases). **Unverified:** the JSON feed timed out.

## Identifying the title being watched

1. **Page metadata first.** JSON-LD (`TVEpisode`, `Movie`), `og:title`, and site-specific player state usually give the series, season, episode and sometimes an IMDb ID. This is unverified per site and part of SUB-4x.
2. **Release-style names.** *Done in our own code* (`guessFromRelease`, W71): it agrees with guessit-js 5.5.1 on title, season,
   episode and year for the names in `test/w71-titles.test.ts`, bar four noted there, without its 300 KB. [guessit-js](https://github.com/opensubtitles/guessit-js) is a TypeScript port of guessit by OpenSubtitles (LGPL-3.0, last push 2026-12-09). Run it in-process. Its hosted demo is "for testing and evaluation only". **Documented:** GitHub.
3. **Wikidata** (no key; CC0). *Built* (`lib/sources/identify.ts`, W71): two requests, only when a source that can be searched
   by id is asked; the ids are used only when one work is left, and a search by id that finds nothing is made again by title.
   - **Verified:** `wbsearchentities` and SPARQL answer without a key.
   - The IDs live in P345 (IMDb), P4947 (TMDB movie), P4983 (TMDB TV), P8729 (AniList) and P4086 (MyAnimeList).
   - Ambiguous titles need a type filter. **Verified:** "Dark" in German search returned an item without these IDs.
   - **Documented:** query limits are 60 s of processing per 60 s per User-Agent+IP, with 5 parallel queries ([WDQS manual](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual#Query_limits)). Send `Api-User-Agent`.
4. **AniList** (anime). **Verified:** GraphQL works with no key and returns `idMal` and the native title. Headers showed `x-ratelimit-limit: 30` per minute. The docs pages returned 403 to scripted fetches, so the terms are **Unverified**. **Kitsu**: **Verified** working without a key. **Jikan**: **Unverified** (timed out).
5. **TMDB.**
   - **Verified:** a key is required (`status_code 7`).
   - **Documented** ([FAQ](https://developer.themoviedb.org/docs/faq), [terms](https://www.themoviedb.org/api-terms-of-use), [rate limiting](https://developer.themoviedb.org/docs/rate-limiting)):
     - free for non-commercial use, with attribution, the logo, and the "uses TMDB … but is not endorsed" notice;
     - about 40 requests/s;
     - caching for no more than 6 months;
     - no AI training.
   - The docs do not say whether a shared key may be shipped in public source. **Use the user's own key**, as an optional lookup.
6. **OMDb.** A key is required (**Verified**). Content is CC BY-NC 4.0 (**Documented:** [omdbapi.com](https://www.omdbapi.com/)). Skip.
7. **IMDb.** There is no free API. The datasets are for "personal and non-commercial use" (**Documented:** [IMDb datasets](https://developer.imdb.com/non-commercial-datasets/)). Skip.

## Files, archives and encodings

- **ZIP is everywhere** (SubDL, Subsource, Jimaku, Assrt). The browser's `DecompressionStream` does not read ZIP containers, so a small ZIP library is needed. **RAR and 7z** occur on Jimaku, Assrt and Kitsunekko and need a WASM decoder. RAR and 7z are read since W71 (`lib/subtitle-rar.ts`, the decoder the manga page has).
- **Image subtitles** (SUB/IDX, SUP, VobSub) appear on Jimaku and Assrt. Filter them out by extension and `subtype`.
- **Encoding detection** when the source does not normalise it (all except OpenSubtitles):
  1. Check for a BOM (UTF-8 or UTF-16).
  2. Try strict UTF-8.
  3. Otherwise try candidates by the subtitle's language: `gb18030` (covers GBK), `big5`, `shift_jis`, `euc-jp`, `windows-1252`. `TextDecoder` with `fatal: true` supports all of these labels.
  4. Pick the candidate with the fewest replacement or unlikely characters.

  Only Japanese samples were checked (all UTF-8). The Chinese legacy encodings are **Unverified** here, though they are widely reported.
- **Bilingual Chinese files** (双语, `langdou`, OpenSubtitles `ze`) put Chinese and English in one cue. Split them by script for SUB-07's dual-subtitle display.

## Recommendation

**Implement first, as plug-ins behind one `SubtitleSource` interface** (search by IDs or title + season/episode + language; download returns text):

1. **OpenSubtitles.com.** All languages, including German, Japanese and Chinese.
   - Ship **our own app key**, as OpenSubtitles requires; ask the user to sign in with their own free account for 20/day instead of 5/day.
   - Needs the DNR User-Agent rule in Chromium, and "allow anonymous downloads" enabled on the key.
   - Register the key under a project account. Update ACQ-01 and LEGAL-05 wording to match.
2. **Jimaku.** Japanese anime. The **user's own free key**. Looks up by the AniList ID from step 4 of title identification.
3. **SubDL.** Broadest catch-all, including the Subscene archive, Chinese and anime. The **user's own free key** (2,000 searches and 50 downloads a day each).
4. **Gestdown (Addic7ed).** German and other TV subtitles. **No key**, raw SRT, open-source proxy. Cache results and identify the app.

**Phase 2:** **Assrt** for Chinese (implemented 2026-12-21, see the policy below): the user's own token, 20 requests/min, and the required "字幕服务由 assrt.net 提供" credit. **Subsource**: the user's own key. Both need RAR support to be really useful (Assrt), or add little over SubDL (Subsource).

**Skip:** OpenSubtitles.org XML-RPC (VIP-gated, no new user agents), Podnapisi (offline), Subscene (closed), Zimuku (captcha wall), SubHD and Kitsunekko (no API; scraping), Subtitle Cat (machine translations), YIFY, SubCentral.de, Shooter.cn.

**Title identification:** page metadata → guessit-js → Wikidata (no key) for IMDb, TMDB and AniList IDs → AniList for anime. TMDB only if the user adds a key.

## Not verified

- Per-title coverage counts for German, Japanese and Chinese on any keyed API (no keys were used).
- Whether OpenSubtitles accepts a browser's default User-Agent. The exact Getting Started wording on banning user-supplied keys. The full OpenSubtitles terms (403 to scripts).
- Subsource, Jimaku, Gestdown and AniList terms of use. Gestdown rate limits.
- The DNR User-Agent rule tested in Chromium and Firefox.
- Real Chinese file encodings from Assrt and SubDL. Shift_JIS frequency in older Japanese files.
- AnimeTosho and Jikan (timed out).
