// W71 (SUB-48): what Jellyfin's own answer says about an episode. Recorded from Jellyfin 12.4 on 2026-12-22 (a made-up
// library on this machine; the key in the addresses replaced). Emby's documented answer has the same shape.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPlaybackInfo, itemPage, readItem, readPlayback, SERVER_SUBTITLE, shortLanguage } from '../lib/adapters/media-server.ts';

const ANSWER = readFileSync(new URL('./fixtures/jellyfin-playback.json', import.meta.url), 'utf8');
const ID = 'b8ab887b9b12a2c130d5f9992d7074f9';
const URL_ = `http://nas.local:8096/Items/${ID}/PlaybackInfo?UserId=u&StartTimeTicks=0`;
const read = (edit: (source: any) => void = () => {}, url = URL_) => {
  const answer = JSON.parse(ANSWER);
  edit(answer.MediaSources[0]);
  return readPlayback(url, JSON.stringify(answer))!;
};

describe('a home media server', () => {
  it('lists every subtitle with its address, language and a plain name', () => {
    const got = read();
    expect(got).toMatchObject({ id: ID, base: 'http://nas.local:8096' });
    expect(got.tracks.map((t) => [t.label, t.lang])).toEqual([['German', 'de'], ['English', 'en']]);
    expect(got.tracks[0]!.url).toMatch(/^http:\/\/nas\.local:8096\/Videos\/[^/]+\/[^/]+\/Subtitles\/0\/0\/Stream\.vtt\?ApiKey=KEY$/);
    expect(got.tracks.every((t) => SERVER_SUBTITLE.test(t.url))).toBe(true);
    expect(read(undefined, URL_.replace(':8096/', ':8096/emby/')).tracks[0]!.url).toMatch(/:8096\/emby\/Videos/);
  });

  it('leaves pictures of text out, and asks for a track the server would draw into the picture', () => {
    expect(read((s) => (s.MediaStreams[0].IsTextSubtitleStream = false)).tracks.map((t) => t.lang)).toEqual(['en']);
    const drawn = read((s) => delete s.MediaStreams[1].DeliveryUrl);
    expect(drawn.tracks[1]!.url).toBe(`http://nas.local:8096/Videos/${ID}/${ID}/Subtitles/1/0/Stream.vtt?api_key=KEY`);
    // Nothing to ask with.
    expect(read((s) => s.MediaStreams.forEach((m: any) => delete m.DeliveryUrl)).tracks).toEqual([]);
  });

  it('knows the sound playing', () => {
    expect(read().audio).toEqual([{ name: 'German - AAC - Mono - Default', lang: 'de', on: true }]);
    const two = (s: any) => s.MediaStreams.push({ Type: 'Audio', Index: 4, Language: 'jpn', Title: '日本語' });
    expect(read(two).audio.map((a) => [a.lang, a.on])).toEqual([['de', true], ['ja', false]]);
    expect(read(two, `${URL_}&AudioStreamIndex=4`).audio.map((a) => a.on)).toEqual([false, true]);
  });

  it('takes nothing else for such an answer', () => {
    expect(isPlaybackInfo(URL_)).toBe(true);
    expect(isPlaybackInfo(`http://nas.local/Items/${ID}`)).toBe(false);
    for (const text of ['', '<html>', '[]', '{"MediaSources":[]}', '{"MediaSources":[{}]}', 'null'] as const) {
      expect(() => readPlayback(URL_, text)).not.toThrow();
      expect(readPlayback(URL_, text)).toBeUndefined();
    }
  });

  it('names an episode and a film, and finds their page again', () => {
    expect(readItem({ Type: 'Episode', SeriesName: 'Der Fluss', Name: 'Anfang', ParentIndexNumber: 1, IndexNumber: 2 })).toEqual({ name: 'Der Fluss S01E02', guess: { title: 'Der Fluss', season: 1, episode: 2 } });
    expect(readItem({ Type: 'Movie', Name: 'Der Film', ProductionYear: 2020 })).toEqual({ name: 'Der Film', guess: { title: 'Der Film', year: 2020 } });
    expect(readItem({})).toEqual({});
    expect(itemPage('http://nas.local/web/#/video', 'x')).toBe('http://nas.local/web/#/details?id=x');
    expect(itemPage('http://nas.local/web/index.html#!/videoosd', 'x')).toBe('http://nas.local/web/index.html#!/item?id=x');
    expect(['deu', 'ger', 'en', 'chi', 'und', undefined, '!'].map(shortLanguage)).toEqual(['de', 'de', 'en', 'zh', undefined, undefined, undefined]);
  });
});
