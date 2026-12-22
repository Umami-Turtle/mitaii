// @vitest-environment jsdom
/**
 * ENG-03: the YouTube adapter against what its page gave on 2026-12-22 (`fixtures/youtube-player.json`), both
 * halves: the page's, asking the player, and the extension's, filling a stand-in session. No network.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { onChanged: { addListener() {} }, local: { get: async () => ({}), set: async () => {} } }, runtime: { getURL: (p: string) => p, sendMessage: async () => ({ ok: true }) }, i18n: { getUILanguage: () => 'en' } } }));
const send = vi.fn(async (_request: unknown) => [{ startMs: 0, endMs: 1000, text: 'Hallo' }]);
vi.mock('../lib/protocol.ts', async (original) => ({ ...(await original<object>()), send }));
vi.mock('../lib/ocr/ahead/page.ts', () => ({ installAheadPage() {} }));
vi.stubGlobal('defineContentScript', (x: unknown) => x);

const recorded = JSON.parse(readFileSync('test/fixtures/youtube-player.json', 'utf8')) as { videoDetails: { videoId: string }; captions: object };
const ID = recorded.videoDetails.videoId;
const { youtube, pickTrack } = await import('../lib/adapters/youtube.ts');
const { PageProfile, forgetPageProfile } = await import('../lib/adapters/profiles/use.ts');
const { default: pageHalf } = (await import('../entrypoints/youtube-main.content.ts')) as unknown as { default: { main(): void } };

/** The player as its page has it: the methods the adapter calls, over the recorded answer. */
function player(classes = ''): HTMLElement {
  document.body.innerHTML = `<ytd-player><div id="movie_player" class="html5-video-player ${classes}"><div class="html5-video-container"><video></video></div><div class="ytp-caption-window-container"></div><div class="ytp-chrome-bottom"><div class="ytp-progress-bar"></div></div></div></ytd-player>`;
  const p = document.getElementById('movie_player')!;
  let on = false;
  return Object.assign(p, {
    getVideoData: () => ({ video_id: ID }),
    getPlayerResponse: () => recorded,
    isSubtitlesOn: () => on,
    loadModule() {},
    setOption() {},
    // Turning subtitles on is what makes the real player ask for them, with its token.
    toggleSubtitlesOn() {
      on = true;
      const x = new XMLHttpRequest();
      x.open('GET', `/api/timedtext?v=${ID}&caps=asr&lang=en&pot=TOKEN&name=x&fmt=json3`);
    },
  });
}

const asked: URL[] = [];
beforeEach(() => forgetPageProfile(new PageProfile(undefined, 'www.youtube.com')));
afterEach(() => { document.body.innerHTML = ''; asked.length = 0; vi.clearAllMocks(); });

window.fetch = vi.fn(async (url: URL) => {
  asked.push(new URL(String(url)));
  return new Response('{"wireMagic":"pb3","events":[]}');
}) as never;
pageHalf.main();

function session() {
  const sources: { label: string; lang?: string; kind?: string; load: () => Promise<{ cues: unknown[]; lang: string }> }[] = [];
  return { sources, messages: [] as string[], addSource(info: { label: string; lang?: string; kind?: string }, load: never) { sources.push({ ...info, load }); }, setMessage(this: { messages: string[] }, m: string) { this.messages.push(m); }, watchSound() {}, noSubtitlesFound: vi.fn() };
}
const context = (targetLang: string, nativeLang = 'en') => ({ settings: { targetLang, nativeLang } as never, stale: () => false });

describe('YouTube, recorded page', () => {
  it('finds the player and the video by the names in the profile', async () => {
    const p = player();
    expect(await youtube.findVideo(context('de'))).toEqual({ video: p.querySelector('video'), mount: p });
  });

  it('lists the tracks, a person’s before the automatic one, and loads one with the player’s token', async () => {
    player();
    const s = session();
    await youtube.addTracks(s as never, context('de'));
    expect(s.sources[0]).toMatchObject({ label: 'YouTube: German', lang: 'de', kind: 'subtitles' });
    expect(s.sources.find((x) => x.kind === 'auto')?.label).toBe('YouTube: German (auto-generated)');
    expect(s.sources.map((x) => x.kind)).not.toContain('translated'); // there is an English one
    expect(await s.sources[0]!.load()).toMatchObject({ lang: 'de', cues: [{ text: 'Hallo' }] });
    expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({ v: ID, caps: 'asr', lang: 'de', pot: 'TOKEN', fmt: 'json3' });
    expect(send).toHaveBeenCalledWith({ type: 'cues', body: '{"wireMagic":"pb3","events":[]}' });
  });

  it('offers YouTube’s machine translation when nobody wrote one, and says when there is no track', async () => {
    player();
    const s = session();
    await youtube.addTracks(s as never, context('de', 'uz'));
    const translated = s.sources.find((x) => x.kind === 'translated')!;
    expect(translated.lang).toBe('uz');
    await translated.load();
    expect(asked[0]!.searchParams.get('tlang')).toBe('uz');
    const none = session();
    await youtube.addTracks(none as never, context('ko'));
    expect(none.messages[0]).toMatch(/no Korean subtitles/);
  });

  it('prefers a person’s track to an automatic one in any order', () => {
    const tracks = [{ languageCode: 'de', kind: 'asr' }, { languageCode: 'de-DE' }];
    expect(pickTrack(tracks, 'de')).toBe(tracks[1]);
  });
});
