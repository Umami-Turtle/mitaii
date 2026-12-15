// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { guessLanguage, normalizeLanguage } from '../lib/language-guess.ts';
import { dashTextTracks, fileLabel, hlsSegments, looksLikeThumbnails, hlsSubtitleMedia, isSubtitlePlaylist, looksLikeSubtitles, looksLikeTtml, looksLikeXml, timestampMapSeconds } from '../lib/page-tracks.ts';
import { gestdown, jimaku, openSubtitles, subdl } from '../lib/sources/providers.ts';
import { fileNameFrom, type ProviderContext } from '../lib/sources/types.ts';
import { guessFromStructuredData, guessFromText } from '../lib/title-guess.ts';

describe('title guess', () => {
  it('pulls the series, season and episode out of a page title', () => {
    expect(guessFromText('Dark - Season 1 Episode 3 - Netflix')).toMatchObject({ title: 'Dark', season: 1, episode: 3 });
    expect(guessFromText('Watch Babylon Berlin S02E05 online free | SomeSite')).toMatchObject({ title: 'Babylon Berlin', season: 2, episode: 5 });
    expect(guessFromText('Tatort – Staffel 3, Folge 12 – ARD Mediathek')).toMatchObject({ title: 'Tatort', season: 3, episode: 12 });
    expect(guessFromText('葬送のフリーレン 第5話')).toMatchObject({ title: '葬送のフリーレン', episode: 5 });
  });

  it('keeps a film title and its year', () => {
    expect(guessFromText('Das Leben der Anderen (2006) - Stream')).toMatchObject({ title: 'Das Leben der Anderen', year: 2006 });
  });

  it('prefers the page’s structured data', () => {
    document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'TVEpisode', episodeNumber: 4, partOfSeason: { '@type': 'TVSeason', seasonNumber: 2 }, partOfSeries: { '@type': 'TVSeries', name: 'Dark' } })}</script>`;
    expect(guessFromStructuredData(document)).toEqual({ title: 'Dark', season: 2, episode: 4 });
  });
});

describe('language guess', () => {
  it('tells the first languages apart from their text', () => {
    expect(guessLanguage('Ich habe heute keine Zeit, aber wir sehen uns morgen. Das ist nicht so schlimm, du kannst auch mit dem Zug zu mir kommen, es ist nicht weit.')).toBe('de');
    expect(guessLanguage('今日は時間がないけど、明日また会いましょう。それは大丈夫です。電車で来てもいいですよ。')).toBe('ja');
    expect(guessLanguage('我今天没有时间，但是我们明天见。这不是什么大问题，你也可以坐火车来我这里。')).toBe('zh');
    expect(guessLanguage('I have no time today, but we will see you tomorrow. That is not so bad, you can come to me by train, it is not far.')).toBe('en');
    expect(guessLanguage('ok')).toBeUndefined();
  });

  it('normalises the codes sites use', () => {
    expect(normalizeLanguage('de-DE')).toBe('de');
    expect(normalizeLanguage('ger')).toBe('de');
    expect(normalizeLanguage('zh-Hans')).toBe('zh');
    expect(normalizeLanguage('Japanese')).toBe('ja');
    expect(normalizeLanguage('')).toBeUndefined();
  });
});

describe('page tracks', () => {
  it('recognises subtitle files by address or type', () => {
    expect(looksLikeSubtitles('https://cdn.example/subs/ep1_de.vtt?token=1')).toBe(true);
    expect(looksLikeSubtitles('https://cdn.example/get?id=3', 'text/vtt; charset=utf-8')).toBe(true);
    expect(looksLikeSubtitles('https://cdn.example/video.mp4')).toBe(false);
  });

  it('knows TTML served as plain XML from an address without an extension by its body (W29, ARD Mediathek)', () => {
    const ebu = '<?xml version="1.0" encoding="UTF-8"?>\n<!--Profile: EBU-TT-D-Basic-DE-->\n<tt:tt xmlns:tt="http://www.w3.org/ns/ttml" xml:lang="de-DE"><tt:body/></tt:tt>';
    expect(looksLikeSubtitles('https://api.ardmediathek.de/player-service/subtitle/ebutt/urn:ard:subtitle:bca3502cd1bfe43a', 'text/xml;charset=UTF-8')).toBe(false);
    expect(looksLikeXml('text/xml;charset=UTF-8')).toBe(true);
    expect(looksLikeXml('application/ttml+xml')).toBe(true);
    expect(looksLikeXml('application/json')).toBe(false);
    expect(looksLikeTtml(ebu)).toBe(true);
    expect(looksLikeTtml('<tt xmlns="http://www.w3.org/ns/ttml"><body/></tt>')).toBe(true);
    expect(looksLikeTtml('<?xml version="1.0"?><rss version="2.0"><channel/></rss>')).toBe(false);
    expect(looksLikeTtml('<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"/>')).toBe(false);
  });

  it('reads subtitle renditions from an HLS master playlist', () => {
    const master = '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Deutsch",LANGUAGE="de",URI="subs/de.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Forced",LANGUAGE="de",FORCED=YES,URI="subs/de-forced.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n';
    expect(hlsSubtitleMedia(master, 'https://cdn.example/show/master.m3u8')).toEqual([
      { url: 'https://cdn.example/show/subs/de.m3u8', lang: 'de', name: 'Deutsch', forced: false },
      { url: 'https://cdn.example/show/subs/de-forced.m3u8', lang: 'de', name: 'Forced', forced: true },
    ]);
  });

  it('tells a subtitle playlist from a video one', () => {
    const subs = '#EXTM3U\n#EXTINF:20,\nsub0.vtt\n#EXTINF:20,\nsub1.vtt\n#EXT-X-ENDLIST';
    expect(isSubtitlePlaylist(subs, 'https://x/a/subs.m3u8')).toBe(true);
    expect(hlsSegments(subs, 'https://x/a/subs.m3u8')).toEqual(['https://x/a/sub0.vtt', 'https://x/a/sub1.vtt']);
    expect(isSubtitlePlaylist('#EXTM3U\n#EXTINF:6,\nseg0.ts\n', 'https://x/v.m3u8')).toBe(false);
  });

  it('reads the clock mapping of a WebVTT segment', () => {
    expect(timestampMapSeconds('WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n')).toBe(10);
    expect(timestampMapSeconds('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:01.000,MPEGTS:180000\n')).toBe(1);
    expect(timestampMapSeconds('WEBVTT\n\n00:01.000 --> 00:02.000\nHallo')).toBeUndefined();
  });

  it('lists plain text tracks in a DASH manifest', () => {
    const mpd = `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period>
      <AdaptationSet contentType="text" mimeType="text/vtt" lang="de"><Representation id="1"><BaseURL>subs/de.vtt</BaseURL></Representation></AdaptationSet>
      <AdaptationSet contentType="text" mimeType="application/mp4" lang="en"><Representation id="2" codecs="wvtt"><SegmentTemplate media="$Number$.m4s"/></Representation></AdaptationSet>
    </Period></MPD>`;
    expect(dashTextTracks(mpd, 'https://cdn.example/m/manifest.mpd')).toEqual([{ url: 'https://cdn.example/m/subs/de.vtt', lang: 'de', label: undefined }]);
  });
});

/** A fetch that answers from a table of URL patterns, and records what it was asked. */
function fakeFetch(routes: [RegExp, (url: string, init?: RequestInit) => Response][]): ProviderContext['fetch'] & { calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes.find(([re]) => re.test(url));
    if (!route) return new Response('not found', { status: 404 });
    return route[1](url, init);
  }) as ProviderContext['fetch'] & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('subtitle sources', () => {
  it('Gestdown: finds the show, then the episode’s subtitles (shapes recorded from the live API)', async () => {
    const fetch = fakeFetch([
      [/shows\/search\/Dark$/, () => json({ shows: [{ id: 'x', name: 'Are You Afraid of the Dark (2019)', seasons: [1] }, { id: 'dark', name: 'Dark', seasons: [1, 2, 3] }] })],
      [/subtitles\/get\/dark\/1\/1\/de$/, () => json({ matchingSubtitles: [{ subtitleId: 'a', version: 'WEBRip.x264-STRiFE', completed: true, hearingImpaired: false, downloadUri: '/subtitles/download/a', language: 'German', downloadCount: 142 }, { subtitleId: 'b', version: 'WIP', completed: false, hearingImpaired: false, downloadUri: '/subtitles/download/b', language: 'German', downloadCount: 1 }] })],
      [/subtitles\/download\/a$/, () => new Response('1\n00:00:01,000 --> 00:00:02,000\nHallo\n', { headers: { 'content-disposition': "attachment; filename=Dark.S01E01.de.srt; filename*=UTF-8''Dark.S01E01.de.srt" } })],
    ]);
    const results = await gestdown.search({ title: 'Dark', season: 1, episode: 1, lang: 'de' }, { fetch });
    expect(results).toEqual([{ provider: 'gestdown', id: '/subtitles/download/a', name: 'WEBRip.x264-STRiFE', lang: 'de', title: 'Dark S01E01', hearingImpaired: false, downloads: 142, format: 'srt' }]);
    const file = await gestdown.download(results[0]!, { fetch });
    expect(file.name).toBe('Dark.S01E01.de.srt');
    expect(atob(file.base64)).toContain('Hallo');
    expect(gestdown.supports({ title: 'Some film', lang: 'de' })).toBe(false);
  });

  it('OpenSubtitles: sorted, lower-case query; key and agent on every request', async () => {
    const fetch = fakeFetch([
      [/\/subtitles\?/, () => json({ data: [{ id: '1', attributes: { language: 'de', release: 'Dark.S01E01.WEB', download_count: 900, hearing_impaired: false, files: [{ file_id: 77, file_name: 'x.srt' }], feature_details: { title: 'Secrets', movie_name: 'Dark', season_number: 1, episode_number: 1 } } }] })],
      [/\/download$/, () => json({ link: 'https://www.opensubtitles.com/download/abc/x.srt', file_name: 'x.srt' })],
      [/download\/abc/, () => new Response('WEBVTT\n')],
    ]);
    const [result] = await openSubtitles.search({ title: 'Dark', season: 1, episode: 1, lang: 'de' }, { fetch, key: 'K' });
    expect(fetch.calls[0]!.url).toBe('https://api.opensubtitles.com/api/v1/subtitles?episode_number=1&languages=de&query=dark&season_number=1');
    expect(fetch.calls[0]!.init?.headers).toMatchObject({ 'api-key': 'K', 'user-agent': 'mitaii v0.0.1' });
    expect(result).toMatchObject({ id: '77', name: 'Dark.S01E01.WEB', title: 'Dark S01E01', downloads: 900 });
    const file = await openSubtitles.download(result!, { fetch, key: 'K' });
    expect(JSON.parse(String(fetch.calls[1]!.init?.body))).toEqual({ file_id: 77 });
    expect(file.name).toBe('x.srt');
  });

  it('OpenSubtitles: asks for every Chinese variant', async () => {
    const fetch = fakeFetch([[/\/subtitles\?/, () => json({ data: [] })]]);
    await openSubtitles.search({ title: 'Frieren', lang: 'zh', year: 2023 }, { fetch, key: 'K' });
    expect(fetch.calls[0]!.url).toContain('languages=zh-cn%2Czh-tw%2Cze');
    expect(fetch.calls[0]!.url).toContain('year=2023');
  });

  it('SubDL: "not found" is an empty result, not an error', async () => {
    const fetch = fakeFetch([[/api\/v1\/subtitles/, () => json({ status: false, error: "Can't find movie or tv" })]]);
    expect(await subdl.search({ title: 'Nothing', lang: 'de' }, { fetch, key: 'K' })).toEqual([]);
    expect(fetch.calls[0]!.url).toContain('languages=DE');
  });

  it('Jimaku: only Japanese, and no picture-based files', async () => {
    const fetch = fakeFetch([
      [/entries\/search/, () => json([{ id: 5, name: 'Sousou no Frieren', english_name: 'Frieren: Beyond Journey’s End' }])],
      [/entries\/5\/files\?episode=3/, () => json([{ url: 'https://jimaku.cc/a.srt', name: 'Frieren 03.srt' }, { url: 'https://jimaku.cc/b.sup', name: 'Frieren 03.sup' }])],
    ]);
    expect(jimaku.supports({ title: 'Frieren', lang: 'de' })).toBe(false);
    const results = await jimaku.search({ title: 'Sousou no Frieren', season: 1, episode: 3, lang: 'ja' }, { fetch, key: 'K' });
    expect(results.map((r) => r.name)).toEqual(['Frieren 03.srt']);
    expect(fetch.calls[0]!.init?.headers).toMatchObject({ authorization: 'K' });
  });

  it('reads file names from download responses', () => {
    expect(fileNameFrom(new Response('', { headers: { 'content-disposition': 'attachment; filename="a b.srt"' } }), 'x')).toBe('a b.srt');
  });
});

describe('network files that are not subtitles, and their names', () => {
  it('recognises seek-bar preview maps', () => {
    expect(looksLikeThumbnails('WEBVTT\n\n00:00.000 --> 00:05.000\nsprite.jpg#xywh=0,0,160,90\n')).toBe(true);
    const plain = 'WEBVTT\n\n' + [1, 2, 3].map((i) => `00:0${i}.000 --> 00:0${i}.900\nthumbs/${i}.jpg\n`).join('\n');
    expect(looksLikeThumbnails(plain)).toBe(true);
    expect(looksLikeThumbnails('WEBVTT\n\n00:01.000 --> 00:02.000\nSchau dir das Foto an: urlaub.jpg\n')).toBe(false);
  });

  it('keeps meaningful file names and drops hashes', () => {
    expect(fileLabel('https://cdn.example/subs/Frieren.S01E01.de.vtt')).toBe('Frieren.S01E01.de.vtt');
    expect(fileLabel('https://cdn.example/42d1412efbd04969b842d0dcba1a1fe40a3ee6d1534f501.jpeg')).toBeUndefined();
    expect(fileLabel('https://cdn.example/0ac9caed-6260-4928-baf8-0856c00ce482')).toBeUndefined();
  });
});
