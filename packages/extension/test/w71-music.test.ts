// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { getURL: (p: string) => p }, i18n: { getUILanguage: () => 'en' }, storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } }, permissions: { contains: async () => true, getAll: async () => ({}) } } }));

const { playingSong, songName } = await import('../lib/adapters/music.ts');
const { lrcLines, lrclib, lrcToSrt } = await import('../lib/sources/lrclib.ts');
const { searchSubtitles } = await import('../lib/sources/search.ts');

// A made-up song; the record's shape is LRCLIB's (recorded on 2026-12-22).
const LRC = '[ar:Die Probe]\n[00:03.45] Der Fluss ist tief und das Wasser ist kalt\n[00:07.08]\n[00:20.00][01:00.5] Wir gehen heute nicht nach Hause\n[00:24.00] <00:24.00> Und <00:24.50> morgen auch nicht mehr';
const song = (over: object) => ({ id: 1, name: 'Der Fluss', trackName: 'Der Fluss', artistName: 'Die Probe', albumName: 'Wasser', duration: 232, instrumental: false, plainLyrics: '', syncedLyrics: LRC, ...over });
const ROMAJI = '[00:01.00] Kawa wa fukai desu\n[00:05.00] Mizu ga tsumetai desu ne';

describe('lyrics (SUB-50)', () => {
  it('reads LRC: repeated lines, pauses, words’ own times, an offset', () => {
    expect(lrcLines(LRC).map((l) => [l.ms, l.text])).toEqual([
      [3450, 'Der Fluss ist tief und das Wasser ist kalt'],
      [7080, ''],
      [20000, 'Wir gehen heute nicht nach Hause'],
      [24000, 'Und morgen auch nicht mehr'],
      [60500, 'Wir gehen heute nicht nach Hause'],
    ]);
    expect(lrcLines('[offset:+500]\n[00:02.00]a')[0]!.ms).toBe(1500);
    expect(lrcToSrt(LRC).split('\n\n')[0]).toBe('1\n00:00:03,450 --> 00:00:07,080\nDer Fluss ist tief und das Wasser ist kalt');
    expect(lrcToSrt(LRC)).toContain('00:00:24,000 --> 00:00:34,000'); // not through the long solo
  });

  it('gives each text once, in the language asked for, for this recording’s length', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify([song({ id: 5, duration: 236 }), song({ id: 6, duration: 233 }), song({ id: 7, duration: 300 }), song({ id: 8, syncedLyrics: null }), song({ id: 9, syncedLyrics: ROMAJI })])));
    const q = { title: 'Der Fluss', song: { artist: 'Die Probe', seconds: 232 }, lang: 'de' };
    const found = await lrclib.search(q, { fetch: fetch as never });
    expect(found.map((r) => r.id)).toEqual(['6']);
    expect(found[0]).toMatchObject({ name: 'Der Fluss – Die Probe', title: 'Wasser' });
    expect(await lrclib.search({ ...q, lang: 'ja' }, { fetch: fetch as never })).toEqual([]);
  });

  it('asks only LRCLIB about a song, and never about a film', async () => {
    const fetch = vi.fn(async (_url: string) => new Response('[]'));
    vi.stubGlobal('fetch', fetch);
    await searchSubtitles({ title: 'Der Fluss', song: { artist: 'Die Probe' }, lang: 'de' });
    expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['lrclib.net']);
    fetch.mockClear();
    await searchSubtitles({ title: 'Dark', season: 1, episode: 1, lang: 'de' });
    expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).not.toContain('lrclib.net');
  });

  it('knows the song from the media keys’ data, else from YouTube Music’s bar', () => {
    expect(songName('99 Luftballons (Official Video) [HD]')).toBe('99 Luftballons');
    expect(songName('Heroes - 2017 Remaster')).toBe('Heroes');
    expect(songName('Der Fluss (Teil 2)')).toBe('Der Fluss (Teil 2)');
    expect(playingSong(null, document, { title: 'Der Fluss', artist: 'Die Probe' })).toEqual({ title: 'Der Fluss', song: { artist: 'Die Probe' } });
    document.body.innerHTML = '<ytmusic-player-bar><span class="title">Der Fluss</span><span class="byline">Die Probe • Wasser • 1983</span></ytmusic-player-bar>';
    expect(playingSong(null, document, null)).toEqual({ title: 'Der Fluss', song: { artist: 'Die Probe' } });
    document.body.innerHTML = '';
    expect(playingSong(null, document, null)).toBeUndefined();
  });
});
