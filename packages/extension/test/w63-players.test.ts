// @vitest-environment jsdom
// W63: players with subtitle lists of their own (SUB-75), the map on the site's bar (SUB-82), and which
// lines listen-first lets through (SUB-79). The libraries themselves run in packages/e2e/wave12-watch.mjs.
import type { Cue } from '@mitaii/engine/view';
import { afterEach, describe, expect, it } from 'vitest';
import { listenView } from '../lib/overlay/lines.ts';
import { gapLine } from '../lib/overlay/silences.ts';
import { findBar, SiteBar, telling } from '../lib/overlay/site-bar.ts';
import { forgetPageProfile, PageProfile } from '../lib/adapters/profiles/use.ts';
import { DEFAULT_TOOLBOX, normalizeToolbox } from '../lib/overlay/toolbox.ts';
import { namedLanguage, PLAYERS } from '../lib/players.ts';
import { soundNote } from '../lib/watch/dubbed.ts';

const player = (name: string) => PLAYERS.find((p) => p.name === name)!;
const page = window as unknown as Record<string, unknown>;

afterEach(() => {
  delete page.videojs;
  delete page.Artplayer;
  document.body.replaceChildren();
});

describe('Video.js', () => {
  const tracks = [
    { kind: 'subtitles', label: 'Deutsch', language: 'de', mode: 'showing', src: 'subs/de.vtt' },
    { kind: 'captions', label: 'English', language: 'en', mode: 'disabled', src: 'https://x.test/en.vtt' },
    { kind: 'subtitles', label: 'from the stream', language: 'fr', mode: 'disabled' },
    { kind: 'metadata', label: '', language: '', mode: 'hidden', src: 'thumbs.vtt' },
  ];
  const audio = [
    { kind: 'main', label: '日本語', language: 'ja', enabled: false },
    { kind: 'translation', label: 'Deutsch', language: 'de', enabled: true },
  ];

  it('lists the files of its own tracks, and nothing without the library', () => {
    expect(player('videojs').present()).toBe(false);
    page.videojs = { getAllPlayers: () => [{ textTracks: () => tracks }] };
    expect(player('videojs').present()).toBe(true);
    expect(player('videojs').tracks().map((t) => [t.url, t.lang, t.label])).toEqual([
      [new URL('subs/de.vtt', location.href).href, 'de', 'Deutsch'],
      ['https://x.test/en.vtt', 'en', 'English'],
    ]);
  });

  it('stops drawing its captions while mitaii shows the line, and draws the same ones again', () => {
    page.videojs = { getAllPlayers: () => [{ textTracks: () => tracks }] };
    player('videojs').setCaptionsHidden(true);
    expect(tracks.map((t) => t.mode)).toEqual(['hidden', 'disabled', 'disabled', 'hidden']);
    player('videojs').setCaptionsHidden(false);
    expect(tracks.map((t) => t.mode)).toEqual(['showing', 'disabled', 'disabled', 'hidden']);
  });

  it('says which sound plays and that it is a dub', () => {
    page.videojs = { getAllPlayers: () => [{ audioTracks: () => audio }, { audioTracks: () => audio.slice(0, 1) }] };
    const list = player('videojs').audio!();
    expect(list).toEqual([
      { name: '日本語', lang: 'ja', on: false },
      { name: 'Deutsch', lang: 'de', on: true, dubbed: true },
    ]);
    const shown = { id: 'a', role: 'subtitles', label: 'Deutsch', lang: 'de', origin: 'site' } as never;
    expect(soundNote(list, shown, [shown], 'de')?.kind).toBe('dubbed');
  });
});

describe('ArtPlayer', () => {
  it('lists the subtitle showing and the ones in the page’s menu, not the qualities', () => {
    const subtitle = { show: true };
    page.Artplayer = {
      instances: [
        {
          option: {
            subtitle: { url: 'de.srt', name: 'zwei Sprachen' },
            settings: [{ selector: [{ html: 'Display' }, { html: '<b>Deutsch</b>', url: 'de.srt' }, { html: '日本語', url: 'https://x.test/ja.ass?v=2' }] }, { selector: [{ html: '720P', url: 'video.mp4' }] }],
          },
          subtitle,
        },
      ],
    };
    expect(player('artplayer').tracks().map((t) => [t.url, t.lang, t.label])).toEqual([
      [new URL('de.srt', location.href).href, 'de', 'Deutsch'],
      ['https://x.test/ja.ass?v=2', 'ja', '日本語'],
    ]);
    // Its menu gives names, never codes: only a language's own name says one.
    expect(['English', 'Englisch', 'français', ' Español ', '中文', 'zwei Sprachen', 'English (SDH)', ''].map(namedLanguage)).toEqual(['en', 'en', 'fr', 'es', 'zh', undefined, undefined, undefined]);
    player('artplayer').setCaptionsHidden(true);
    expect(subtitle.show).toBe(false);
    player('artplayer').setCaptionsHidden(false);
    expect(subtitle.show).toBe(true);
  });
});

describe('the map on the site’s own bar', () => {
  const site = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector('video')!;
  };

  it('finds the bar of the video’s own player only', () => {
    forgetPageProfile(new PageProfile(undefined, 'www.youtube.com')); // W71 (PLAT-11): a site's bar is looked for on that site
    expect(findBar(site('<div id="movie_player"><div><video></video></div><div><div class="ytp-progress-bar"></div></div></div>'))?.className).toBe('ytp-progress-bar');
    expect(findBar(site('<main><video></video><div><video></video><div class="vjs-progress-holder"></div></div></main>'))).toBeUndefined();
    expect(findBar(site('<div><video controls></video></div>'))).toBeUndefined();
    forgetPageProfile();
  });

  it('is not drawn when every part is as hard as the next, or nothing is', () => {
    const lines = (count: number, unknown: (i: number) => number) => Array.from({ length: count }, (_, index) => ({ index, startMs: index * 10_000, endMs: index * 10_000 + 2000, words: 10, unknown: unknown(index) }));
    expect(telling([])).toBe(false);
    // A beginner: everything is hard, and the silence between the lines changes nothing.
    expect(telling(lines(60, () => 10))).toBe(false);
    expect(telling(lines(60, (i) => (i % 10 ? 10 : 8)))).toBe(false);
    // Nothing left to learn.
    expect(telling(lines(60, () => 0))).toBe(false);
    expect(telling(lines(60, (i) => (i % 4 ? 8 : 1)))).toBe(true);
    expect(telling(lines(60, (i) => (i % 9 ? 0 : 3)))).toBe(true);
  });

  it('draws, survives the site making its bar again, and goes', () => {
    const video = site('<div class="p"><video></video><div class="vjs-progress-holder" style="position:relative"></div></div>');
    const strip = new SiteBar(video);
    const image = 'linear-gradient(to right, red 0%, blue 100%)';
    const drawn = () => document.querySelectorAll<HTMLElement>('.vjs-progress-holder > [data-mitaii="difficulty"]');
    strip.draw(image);
    expect(drawn()).toHaveLength(1);
    expect(drawn()[0]!.style.pointerEvents).toBe('none');
    document.querySelector('.vjs-progress-holder')!.remove();
    document.querySelector('.p')!.insertAdjacentHTML('beforeend', '<div class="vjs-progress-holder" style="position:relative"></div>');
    strip.draw(image);
    expect(drawn()).toHaveLength(1);
    strip.draw('none');
    expect(drawn()).toHaveLength(0);
  });
});

describe('listen-first, per kind of line (SUB-79)', () => {
  const cues: Cue[] = [
    { startMs: 1000, endMs: 3000, text: 'Guten Tag.' },
    { startMs: 4000, endMs: 6000, text: 'Alle meine Entchen' },
  ];

  it('holds speech back and shows a song as it is sung, if asked', () => {
    const songs = (i: number) => gapLine(cues[i]!, i === 1 ? '♪ Alle meine Entchen ♪' : undefined);
    expect(listenView(cues, 2000, new Set(), undefined, songs)).toEqual({ show: -1, held: 0 });
    expect(listenView(cues, 5000, new Set(), undefined, songs)).toEqual({ show: 1, held: -1 });
    expect(listenView(cues, 5000, new Set())).toEqual({ show: 0, held: 1 });
  });

  it('knows a song by its role in a styled file', () => {
    expect(gapLine({ text: 'Ich laufe weiter', role: 'song' })).toBe(true);
    expect(gapLine({ text: 'Ich laufe weiter' })).toBe(false);
  });

  it('is on for songs and holds the translation, unless changed', () => {
    expect([DEFAULT_TOOLBOX.songsAtOnce, DEFAULT_TOOLBOX.holdTranslation]).toEqual([true, true]);
    expect(normalizeToolbox({ songsAtOnce: false, holdTranslation: false })).toMatchObject({ songsAtOnce: false, holdTranslation: false });
  });
});
