// @vitest-environment jsdom
/**
 * SUB-41 Netflix: the adapter's data reading, its page-world hook and its extension-world half,
 * with synthetic manifests, player states and metadata shaped like the documented ones
 * (docs/drm-sites.md, "Netflix"). No real Netflix data: addresses are on `example.invalid`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adjustManifestRequest,
  displayTitle,
  downloadUrl,
  findTimedTextUrls,
  manifestOf,
  mergeTracks,
  momentUrl,
  orderTracks,
  rawPlayerTrack,
  titleFromMetadata,
  tracksFromManifest,
  tracksFromPlayer,
  watchId,
  type NetflixTrack,
} from '../lib/adapters/netflix-data.ts';
import { FROM_PAGE, SEEK, TO_PAGE, type NetflixReply, type NetflixRequest } from '../lib/adapters/netflix-bridge.ts';
import { installNetflixPage } from '../lib/adapters/netflix-page.ts';

const sent: { type: string; [k: string]: unknown }[] = [];
vi.mock('wxt/browser', () => ({ browser: { storage: { onChanged: { addListener() {} }, local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: async () => ({ ok: true }) } } }));
vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; text?: string }) => {
    sent.push(request);
    if (request.type === 'parseSubtitles') return { cues: [{ startMs: 1000, endMs: 2000, text: request.text!.slice(0, 20) }], format: 'vtt' };
    if (request.type === 'siteActive') return true;
    return null;
  }),
  loadSettings: async () => ({ enabled: true, targetLang: 'de', nativeLang: 'en' }),
}));
vi.mock('../lib/overlay/i18n.ts', () => ({
  ensureOverlayI18n: async () => {},
  languageNameOf: (code: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code,
}));
vi.mock('../lib/adapters/run.ts', () => ({ runAdapter: vi.fn(() => ({ stop() {}, restart: async () => {} })) }));

const { netflix, seekThroughPlayer, trackLabel, resetNetflixState } = await import('../lib/adapters/netflix.ts');
const { forgetPageProfile, PageProfile } = await import('../lib/adapters/profiles/use.ts');

// ---------------------------------------------------------------- synthetic shapes

const cdn = (name: string) => `https://cdn.example.invalid/tt/${name}?sig=x`;

/** A manifest reply with the newer `urls` lists. */
function manifest(movieId = 80000001) {
  return {
    result: {
      movieId,
      timedtexttracks: [
        { isNoneTrack: true, language: null, ttDownloadables: {} },
        { language: 'de', languageDescription: 'German', rawTrackType: 'subtitles', isForcedNarrative: false, ttDownloadables: { 'dfxp-ls-sdh': { urls: [{ url: cdn('de.dfxp'), cdn_id: 1 }] }, 'webvtt-lssdh-ios8': { urls: [{ url: cdn('de.vtt'), cdn_id: 1 }] } }, new_track_id: 'T:de:1' },
        { language: 'de', languageDescription: 'German [CC]', rawTrackType: 'closedcaptions', ttDownloadables: { 'imsc1.1': { urls: [{ url: cdn('de-cc.xml') }] } } },
        { language: 'de', languageDescription: 'German (Forced)', rawTrackType: 'subtitles', isForcedNarrative: true, ttDownloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: cdn('de-forced.vtt') }] } } },
        { language: 'en', languageDescription: 'English', rawTrackType: 'subtitles', ttDownloadables: { 'webvtt-lssdh-ios8': { downloadUrls: { '7': cdn('en.vtt') } } }, new_track_id: 'T:en:1' },
        { language: 'ja', languageDescription: 'Japanese', rawTrackType: 'subtitles', ttDownloadables: { 'nflx-cmisc': { urls: [{ url: cdn('ja.zip') }] } } },
        { language: 'zh-Hant', languageDescription: 'Chinese (Traditional)', rawTrackType: 'subtitles', ttDownloadables: {}, new_track_id: 'T:zh:1' },
      ],
    },
  };
}

/** The player's own list (its menu): German, English, Chinese; uppercase track types as the player gives them. */
const PLAYER_LIST = [
  { trackId: 'T:off', isNoneTrack: true, bcp47: null },
  { trackId: 'T:de:1', bcp47: 'de', displayName: 'Deutsch', rawTrackType: 'SUBTITLES' },
  { trackId: 'T:de:2', bcp47: 'de', displayName: 'Deutsch [CC]', rawTrackType: 'CLOSEDCAPTIONS' },
  { trackId: 'T:en:1', bcp47: 'en', displayName: 'English', rawTrackType: 'SUBTITLES' },
  { trackId: 'T:zh:1', bcp47: 'zh-Hant', displayName: '中文（繁體）', rawTrackType: 'SUBTITLES' },
];

describe('reading Netflix’s manifest and player (SUB-41)', () => {
  it('finds the manifest in a parsed reply, in either shape', () => {
    expect(manifestOf(manifest())).toMatchObject({ movieId: '80000001' });
    expect(manifestOf({ movieId: '5', textTracks: [] })).toEqual({ movieId: '5', tracks: [] });
    expect(manifestOf({ result: { movieId: 1 } })).toBeUndefined();
    expect(manifestOf([1, 2])).toBeUndefined();
    expect(manifestOf(null)).toBeUndefined();
  });

  it('reads download addresses from `urls` and `downloadUrls`', () => {
    expect(downloadUrl({ urls: [{ url: 'a' }] })).toBe('a');
    expect(downloadUrl({ urls: ['b'] })).toBe('b');
    expect(downloadUrl({ downloadUrls: { 3: 'c' } })).toBe('c');
    expect(downloadUrl({})).toBeUndefined();
  });

  it('lists every track with the best text format, pictures-only and not-yet-loaded ones included', () => {
    const tracks = tracksFromManifest(manifest().result.timedtexttracks);
    expect(tracks.map((t) => [t.key, t.format ?? (t.imageOnly ? 'pictures' : 'none')])).toEqual([
      ['de:subtitles', 'webvtt-lssdh-ios8'],
      ['de:cc', 'imsc1.1'],
      ['de:forced', 'webvtt-lssdh-ios8'],
      ['en:subtitles', 'webvtt-lssdh-ios8'],
      ['ja:subtitles', 'pictures'],
      ['zh-Hant:subtitles', 'none'],
    ]);
    expect(tracks[0]).toMatchObject({ url: cdn('de.vtt'), name: 'German', trackId: 'T:de:1' });
    expect(tracks[3]!.url).toBe(cdn('en.vtt'));
  });

  it('reads the player’s list and the addresses in its state, wherever they sit', () => {
    const state = { a: { b: [{ c: { type: 'timedtext', trackId: 'T:zh:1', urls: [{ url: cdn('zh.xml') }] } }] }, other: { type: 'timedtext', trackId: 'T:x', urls: [] } };
    (state as Record<string, unknown>).self = state; // cycles are fine
    const urls = findTimedTextUrls(state);
    expect([...urls]).toEqual([['T:zh:1', cdn('zh.xml')]]);
    const tracks = tracksFromPlayer(PLAYER_LIST, urls);
    expect(tracks.map((t) => t.key)).toEqual(['de:subtitles', 'de:cc', 'en:subtitles', 'zh-Hant:subtitles']);
    expect(tracks[3]).toMatchObject({ url: cdn('zh.xml'), format: 'imsc1.1', trackId: 'T:zh:1' });
  });

  it('stops walking a huge state at its limits', () => {
    let deep: Record<string, unknown> = { type: 'timedtext', trackId: 'deep', urls: [{ url: 'x' }] };
    for (let i = 0; i < 40; i++) deep = { next: deep };
    expect(findTimedTextUrls(deep).size).toBe(0);
    expect(findTimedTextUrls(deep, 50).get('deep')).toBe('x');
  });

  it('merges the two: player addresses fill gaps, and tracks missing from the menu are hidden ones', () => {
    const merged = mergeTracks(tracksFromManifest(manifest().result.timedtexttracks), tracksFromPlayer(PLAYER_LIST, new Map([['T:zh:1', cdn('zh.xml')]])));
    const byKey = Object.fromEntries(merged.map((t) => [t.key, t]));
    expect(byKey['zh-Hant:subtitles']).toMatchObject({ url: cdn('zh.xml'), trackId: 'T:zh:1' });
    expect(byKey['zh-Hant:subtitles']!.hidden).toBeUndefined();
    expect(byKey['ja:subtitles']).toMatchObject({ imageOnly: true, hidden: true });
    expect(byKey['de:cc']!.hidden).toBeUndefined();
    // Forced tracks are never in the menu, and are not called hidden.
    expect(byKey['de:forced']!.hidden).toBeUndefined();
    expect(byKey['de:subtitles']!.hidden).toBeUndefined();
    // Without a player list nothing is called hidden.
    expect(mergeTracks(tracksFromManifest(manifest().result.timedtexttracks), []).some((t) => t.hidden)).toBe(false);
    // Without a manifest the player's list is all there is.
    expect(mergeTracks([], tracksFromPlayer(PLAYER_LIST)).length).toBe(4);
  });

  it('finds the player’s own entry for a track, by id first', () => {
    expect(rawPlayerTrack(PLAYER_LIST, { key: 'x', trackId: 'T:en:1' })?.raw).toBe(PLAYER_LIST[3]);
    expect(rawPlayerTrack(PLAYER_LIST, { key: 'zh-Hant:subtitles' })).toEqual({ raw: PLAYER_LIST[4], trackId: 'T:zh:1' });
    expect(rawPlayerTrack(PLAYER_LIST, { key: 'fr:subtitles' })).toBeUndefined();
  });

  it('orders tracks: the learner’s language, plain before CC before forced, then their own, pictures last', () => {
    const ordered = orderTracks(tracksFromManifest(manifest().result.timedtexttracks), 'de', 'en').map((t) => t.key);
    expect(ordered).toEqual(['de:subtitles', 'de:cc', 'de:forced', 'en:subtitles', 'zh-Hant:subtitles', 'ja:subtitles']);
    expect(orderTracks(tracksFromManifest(manifest().result.timedtexttracks), 'zh', 'de')[0]!.key).toBe('zh-Hant:subtitles');
  });

  it('reads the title, season and episode from /metadata', () => {
    const show = {
      video: {
        type: 'show',
        title: 'Example Show',
        currentEpisode: 81000002,
        artwork: [{ url: 'https://img.example.invalid/small.jpg', w: 200 }, { url: 'https://img.example.invalid/big.jpg', w: 1280 }],
        seasons: [
          { seq: 1, episodes: [{ id: 81000001, seq: 1, title: 'Pilot' }] },
          { seq: 2, episodes: [{ id: 81000002, seq: 3, title: 'Third' }] },
        ],
      },
    };
    expect(titleFromMetadata(show)).toEqual({ id: '81000002', title: 'Example Show', season: 2, episode: 3, episodeTitle: 'Third', artwork: 'https://img.example.invalid/big.jpg' });
    expect(titleFromMetadata(show, '81000001')).toMatchObject({ season: 1, episode: 1, episodeTitle: 'Pilot' });
    expect(titleFromMetadata(show, '99')).toBeUndefined();
    expect(titleFromMetadata({ video: { type: 'movie', id: 7, title: 'A Film' } }, '7')).toEqual({ id: '7', title: 'A Film', artwork: undefined });
    expect(titleFromMetadata({ video: { type: 'movie', id: 7, title: 'A Film' } }, '8')).toBeUndefined();
    expect(titleFromMetadata({ nothing: true })).toBeUndefined();
    expect(displayTitle(titleFromMetadata(show))).toBe('Example Show – S2:E3 Third');
    expect(displayTitle({ id: '7', title: 'A Film' })).toBe('A Film');
    expect(displayTitle(undefined)).toBe('Netflix');
  });

  it('reads the title id from the address and builds the moment’s address', () => {
    expect(watchId('/watch/80000001')).toBe('80000001');
    expect(watchId('/watch/80000001/')).toBe('80000001');
    expect(watchId('/title/80000001')).toBeUndefined();
    expect(momentUrl('80000001')).toBe('https://www.netflix.com/watch/80000001');
    expect(momentUrl('80000001', 61.9)).toBe('https://www.netflix.com/watch/80000001?t=61');
  });

  it('changes only manifest requests: text formats, all languages, the learner’s one', () => {
    const request = { url: '/playapi/cadmium/licensedManifest/1', params: { profiles: ['playready-h264mpl30-dash', 'webvtt-lssdh-ios8'], showAllSubDubTracks: false, preferredTextLocale: 'en' }, other: 'x' };
    expect(adjustManifestRequest(request, 'ja')).toBe(true);
    expect(request.params.profiles).toEqual(['playready-h264mpl30-dash', 'webvtt-lssdh-ios8', 'imsc1.1', 'dfxp-ls-sdh', 'simplesdh']);
    expect(request.params).toMatchObject({ showAllSubDubTracks: true, preferredTextLocale: 'ja' });
    expect(adjustManifestRequest(request, 'ja')).toBe(false);
    expect(adjustManifestRequest({ url: '/metadata?movieid=1', params: { profiles: [] } }, 'ja')).toBe(false);
    expect(adjustManifestRequest('text', 'ja')).toBe(false);
  });
});

// ---------------------------------------------------------------- the page-world hook

interface FakePlayer {
  seek: ReturnType<typeof vi.fn>;
  getMovieId: () => number;
  getTimedTextTrackList: () => unknown[];
  getTimedTextTrack: () => unknown;
  setTimedTextTrack: ReturnType<typeof vi.fn>;
}

function fakePage() {
  const files: Record<string, string> = { [cdn('de.vtt')]: 'WEBVTT\n\n00:01.000 --> 00:02.000\nHallo', [cdn('zh.xml')]: '<tt>zh</tt>', [cdn('en.vtt')]: 'WEBVTT\n\nEN' };
  const fetches: string[] = [];
  const fetch = vi.fn(async (input: string) => {
    fetches.push(String(input));
    if (String(input).includes('/metadata?')) return new Response(JSON.stringify({ video: { type: 'movie', id: 80000001, title: 'A Film', boxart: [{ url: 'https://img.example.invalid/box.jpg', w: 300 }] } }));
    const body = files[String(input)];
    return body ? new Response(body) : new Response('', { status: 404 });
  });
  const state: Record<string, unknown> = { players: {} };
  let current: unknown = PLAYER_LIST[1];
  const player: FakePlayer = {
    seek: vi.fn(),
    getMovieId: () => 80000001,
    getTimedTextTrackList: () => PLAYER_LIST,
    getTimedTextTrack: () => current,
    setTimedTextTrack: vi.fn(async (track: { trackId: string }) => {
      current = track;
      // The player fetches an address for the track it switched to, a moment later.
      if (track.trackId === 'T:zh:1') setTimeout(() => (state.players = { s1: { deep: { type: 'timedtext', trackId: 'T:zh:1', urls: [{ url: cdn('zh.xml') }] } } }), 20);
    }),
  };
  class FakeXhr {
    open() {}
  }
  const win = {
    JSON: { parse: JSON.parse, stringify: JSON.stringify },
    fetch,
    XMLHttpRequest: FakeXhr,
    netflix: {
      appContext: {
        state: {
          playerApp: {
            getAPI: () => ({ videoPlayer: { getAllPlayerSessionIds: () => ['s0', 's1'], getVideoPlayerBySessionId: (id: string) => (id === 's1' ? player : undefined) } }),
            getState: () => ({ videoPlayer: { cadmiumPlayerRepository: { playersById: { s1: state } } } }),
          },
        },
      },
    },
  };
  return { win: win as unknown as Window & typeof globalThis, player, fetches, state };
}

let nextAsk = 1000;
function ask<T extends NetflixReply>(doc: Document, request: NetflixRequest): Promise<T> {
  const id = nextAsk++;
  return new Promise((resolve) => {
    const on = (event: Event) => {
      const data = JSON.parse((event as CustomEvent<string>).detail) as { id: number; reply: T };
      if (data.id !== id) return;
      doc.removeEventListener(FROM_PAGE, on);
      resolve(data.reply);
    };
    doc.addEventListener(FROM_PAGE, on);
    doc.dispatchEvent(new CustomEvent(TO_PAGE, { detail: JSON.stringify({ id, request }) }));
  });
}

describe('the page-world hook (SUB-41)', () => {
  it('captures the manifest as the player parses it, and answers with the merged tracks and title', async () => {
    const doc = document.implementation.createHTMLDocument();
    const { win, fetches } = fakePage();
    installNetflixPage(win, doc);
    await win.fetch('https://www.netflix.com/nq/website/memberapi/x/metadata?movieid=80000001');
    await new Promise((r) => setTimeout(r, 0));
    const parsed = win.JSON.parse(JSON.stringify(manifest()));
    expect(parsed.result.movieId).toBe(80000001); // the page still gets its value
    const reply = await ask<Extract<NetflixReply, { tracks: NetflixTrack[] }>>(doc, { cmd: 'tracks', id: '80000001' });
    expect(reply.ok).toBe(true);
    expect(reply.player).toBe(true);
    expect(reply.movieId).toBe('80000001');
    expect(reply.adjusted).toBe(false);
    expect(reply.tracks.map((t) => t.key)).toContain('de:forced');
    expect(reply.title).toMatchObject({ title: 'A Film', artwork: 'https://img.example.invalid/box.jpg' });
    expect(fetches.some((u) => u.includes('/metadata?'))).toBe(true);
  });

  it('changes the manifest request only once mitaii is on, and remembers that it did', async () => {
    const doc = document.implementation.createHTMLDocument();
    const { win } = fakePage();
    installNetflixPage(win, doc);
    const request = () => ({ url: '/playapi/cadmium/manifest/1', params: { profiles: ['h264'], showAllSubDubTracks: false } });
    expect(win.JSON.stringify(request())).toBe(JSON.stringify(request()));
    await ask(doc, { cmd: 'config', active: true, targetLang: 'ja' });
    const written = JSON.parse(win.JSON.stringify(request()));
    expect(written.params).toMatchObject({ showAllSubDubTracks: true, preferredTextLocale: 'ja' });
    expect(written.params.profiles).toContain('webvtt-lssdh-ios8');
    win.JSON.parse(JSON.stringify(manifest(80000002)));
    const reply = await ask<Extract<NetflixReply, { tracks: NetflixTrack[] }>>(doc, { cmd: 'tracks', id: '80000002' });
    expect(reply.adjusted).toBe(true);
    // Other JSON goes through untouched, and a throwing value never breaks the page's call.
    expect(win.JSON.stringify({ a: 1 })).toBe('{"a":1}');
    expect(win.JSON.parse('[1]')).toEqual([1]);
  });

  it('loads a track with an address, and makes the player fetch one for a track without', async () => {
    const doc = document.implementation.createHTMLDocument();
    const { win, player } = fakePage();
    installNetflixPage(win, doc);
    win.JSON.parse(JSON.stringify(manifest()));
    const de = await ask<Extract<NetflixReply, { body: string }>>(doc, { cmd: 'load', id: '80000001', key: 'de:subtitles' });
    expect(de).toEqual({ ok: true, body: 'WEBVTT\n\n00:01.000 --> 00:02.000\nHallo', name: 'netflix-de-subtitles.vtt' });
    const zh = await ask<Extract<NetflixReply, { body: string }>>(doc, { cmd: 'load', id: '80000001', key: 'zh-Hant:subtitles' });
    expect(zh).toEqual({ ok: true, body: '<tt>zh</tt>', name: 'netflix-zh-Hant-subtitles.ttml' });
    // Switched to the Chinese track for a moment, then back to the one shown before.
    expect(player.setTimedTextTrack.mock.calls.map((c) => (c[0] as { trackId: string }).trackId)).toEqual(['T:zh:1', 'T:de:1']);
    const ja = await ask(doc, { cmd: 'load', id: '80000001', key: 'ja:subtitles' });
    expect(ja).toEqual({ ok: false, error: 'this track is pictures, not text' });
  });

  it('never answers with another title’s manifest while the player plays one whose manifest has not come', async () => {
    const doc = document.implementation.createHTMLDocument();
    const { win } = fakePage();
    installNetflixPage(win, doc);
    // The player plays 80000001; only the previous episode's manifest is known so far.
    win.JSON.parse(JSON.stringify(manifest(79999999)));
    const early = await ask<Extract<NetflixReply, { tracks: NetflixTrack[] }>>(doc, { cmd: 'tracks', id: '80000001' });
    expect(early.movieId).toBeUndefined();
    expect(early.tracks.every((t) => !t.url)).toBe(true); // the player's list only, no addresses yet
    win.JSON.parse(JSON.stringify(manifest(80000001)));
    const later = await ask<Extract<NetflixReply, { tracks: NetflixTrack[] }>>(doc, { cmd: 'tracks', id: '80000001' });
    expect(later.movieId).toBe('80000001');
    expect(later.tracks.find((t) => t.key === 'de:subtitles')?.url).toBe(cdn('de.vtt'));
  });

  it('seeks through the player, never by moving the video', () => {
    const doc = document.implementation.createHTMLDocument();
    const { win, player } = fakePage();
    installNetflixPage(win, doc);
    doc.dispatchEvent(new CustomEvent(SEEK, { detail: '61234.6' }));
    doc.dispatchEvent(new CustomEvent(SEEK, { detail: 'nonsense' }));
    expect(player.seek.mock.calls).toEqual([[61235]]);
  });
});

// ---------------------------------------------------------------- the extension-world half

function fakeSession() {
  const sources: { info: { id?: string; label: string; lang?: string; error?: string }; load: () => Promise<unknown> }[] = [];
  return {
    sources,
    messages: [] as string[],
    noneFound: [] as string[],
    addSource(info: (typeof sources)[number]['info'], load: () => Promise<unknown>) {
      sources.push({ info, load });
      return info.id ?? '';
    },
    setMessage(text: string) {
      this.messages.push(text);
    },
    async noSubtitlesFound(name: string) {
      this.noneFound.push(name);
    },
  };
}

describe('the Netflix adapter (SUB-41)', () => {
  let win: ReturnType<typeof fakePage>;
  beforeEach(() => {
    forgetPageProfile(new PageProfile(undefined, 'www.netflix.com')); // W71 (PLAT-11)
    resetNetflixState();
    sent.length = 0;
    history.replaceState({}, '', '/watch/80000001');
  });
  afterEach(() => {
    document.head.innerHTML = '';
    forgetPageProfile();
  });

  it('handles watch pages only, and only once Netflix is turned on', () => {
    expect(netflix.handles(location)).toBe(false);
    expect(netflix.videoId()).toBe('80000001');
    expect(netflix.url()).toBe('https://www.netflix.com/watch/80000001');
    expect(netflix.title()).toBe('Netflix');
  });

  it('offers every track in order, the picture-only one as unreadable, and hides Netflix’s own subtitles once one loads', async () => {
    win = fakePage();
    installNetflixPage(win.win, document);
    win.win.JSON.parse(JSON.stringify(manifest()));
    await win.win.fetch('https://www.netflix.com/metadata?movieid=80000001');
    await new Promise((r) => setTimeout(r, 0));
    const session = fakeSession();
    await netflix.addTracks(session as never, { settings: { targetLang: 'de', nativeLang: 'en' } as never, stale: () => false });
    expect(session.sources.map((s) => s.info.label)).toEqual([
      'Netflix: German',
      'Netflix: German [CC]',
      'Netflix: German (Forced) (on-screen text only)',
      'Netflix: English',
      'Netflix: Chinese (Traditional)',
      'Netflix: Japanese, hidden in Netflix’s menu (pictures of text)',
    ]);
    expect(session.sources[5]!.info.error).toMatch(/pictures of text/);
    await expect(session.sources[5]!.load()).rejects.toThrow(/pictures of text/);
    expect(session.sources.every((s) => s.info.id?.startsWith('nf:'))).toBe(true);
    const parsed = (await session.sources[0]!.load()) as { lang: string; cues: unknown[] };
    expect(parsed.lang).toBe('de');
    expect(sent.find((m) => m.type === 'parseSubtitles')).toMatchObject({ name: 'netflix-de-subtitles.vtt' });
    expect(document.head.textContent).toContain('.player-timedtext');
    netflix.cleanup!();
    expect(document.head.textContent).not.toContain('.player-timedtext');
    expect(netflix.title()).toBe('A Film');
    expect(netflix.poster!()).toBe('https://img.example.invalid/box.jpg');
    expect(netflix.guess!()).toEqual({ title: 'A Film', season: undefined, episode: undefined });
    expect(session.messages).toEqual([]);
  });

  it('asks for a reload when the learner’s language is missing because the manifest came too early', async () => {
    win = fakePage();
    installNetflixPage(win.win, document);
    win.win.JSON.parse(JSON.stringify(manifest(80000001)));
    const session = fakeSession();
    await netflix.addTracks(session as never, { settings: { targetLang: 'ko', nativeLang: 'en' } as never, stale: () => false });
    expect(session.messages[0]).toMatch(/Reload the page/);
    expect(session.messages[0]).toMatch(/Korean/);
    expect(session.noneFound).toEqual([]);
  });

  it('names tracks plainly', () => {
    const base: NetflixTrack = { key: 'de:cc', lang: 'de', name: '', kind: 'cc' };
    expect(trackLabel(base)).toBe('Netflix: German (for the deaf)');
    expect(trackLabel({ ...base, name: 'Deutsch [CC]' })).toBe('Netflix: Deutsch [CC]');
    expect(trackLabel({ ...base, kind: 'subtitles', hidden: true })).toBe('Netflix: German, hidden in Netflix’s menu');
  });

  it('seeks through the player once per target until the video has moved', () => {
    const video = document.createElement('video');
    const seeks: string[] = [];
    const on = (e: Event) => seeks.push((e as CustomEvent<string>).detail);
    document.addEventListener(SEEK, on);
    expect(seekThroughPlayer(12.3456, video, 1000)).toBe(true);
    expect(seekThroughPlayer(12.35, video, 1016)).toBe(false); // the loop asking again next frame
    expect(seekThroughPlayer(30, video, 1032)).toBe(true); // somewhere else: a new seek
    video.dispatchEvent(new Event('seeked'));
    expect(seekThroughPlayer(30, video, 1048)).toBe(true); // arrived: the same place may be asked again
    expect(seekThroughPlayer(30, video, 1064)).toBe(false);
    expect(seekThroughPlayer(30, video, 4000)).toBe(true); // gave up waiting after 2 s
    document.removeEventListener(SEEK, on);
    expect(seeks).toEqual(['12346', '30000', '30000', '30000']);
  });
});
