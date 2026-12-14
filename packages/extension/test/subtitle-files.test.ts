import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { chooseEntry, namesEpisode, parseText, readBytes } from '../lib/subtitle-files.ts';

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

const fixture = async (name: string) => new Uint8Array(await readFile(new URL(name, import.meta.url)));

describe('episode names', () => {
  it('recognises the usual ways of naming an episode', () => {
    expect(namesEpisode('Dark.S01E02.German.srt', 1, 2)).toBe(true);
    expect(namesEpisode('dark 1x02.srt', 1, 2)).toBe(true);
    expect(namesEpisode('[Group] Frieren - 02 [1080p].ass', 1, 2)).toBe(true);
    expect(namesEpisode('Frieren 第02話.ass', undefined, 2)).toBe(true);
    expect(namesEpisode('Show Episode 2.srt', 1, 2)).toBe(true);
  });

  it('does not confuse neighbours, seasons or resolutions', () => {
    expect(namesEpisode('Dark.S01E12.German.srt', 1, 2)).toBe(false);
    expect(namesEpisode('Dark.S02E02.German.srt', 1, 2)).toBe(false);
    expect(namesEpisode('Dark.S01E20.German.srt', 1, 2)).toBe(false);
    expect(namesEpisode('[Group] Frieren - 12 [1080p].ass', 1, 2)).toBe(false);
  });

  it('prefers SRT among files for the same episode and skips macOS metadata', () => {
    const entries = [
      { name: 'Dark.S01E02.German.ass', size: 900, isSubtitle: true },
      { name: 'Dark.S01E02.German.srt', size: 100, isSubtitle: true },
      { name: 'Dark.S01E01.German.srt', size: 100, isSubtitle: true },
    ];
    expect(chooseEntry(entries, { season: 1, episode: 2 })?.name).toBe('Dark.S01E02.German.srt');
    expect(chooseEntry(entries, { season: 1, episode: 9 })).toBeUndefined();
  });
});

describe('reading files with the engine', () => {
  it('opens the right episode of a season pack and decodes Windows-1252', async () => {
    const parsed = readBytes(await fixture('./fixtures/season-pack.zip'), 'pack.zip', { lang: 'de', season: 1, episode: 2 });
    expect(parsed.name).toBe('Dark.S01E02.German.srt');
    expect(parsed.encoding).toBe('windows-1252');
    expect(parsed.cues[0]!.text).toBe('Folge 2: Die Tür ist größer.');
  });

  it('says so when a pack has no file for the episode', async () => {
    await expect(fixture('./fixtures/season-pack.zip').then((b) => readBytes(b, 'pack.zip', { season: 1, episode: 7 }))).rejects.toThrow(/episode 7/);
  });

  it('reads legacy CJK encodings and gzip archives from the engine fixtures', async () => {
    const big5 = readBytes(await fixture('../../engine/test/fixtures/subtitles/zh-big5.srt'), 'zh.srt', { lang: 'zh-TW' });
    expect(big5.encoding).toBe('Big5');
    expect(big5.lang).toBe('zh');
    const sjis = readBytes(await fixture('../../engine/test/fixtures/subtitles/ja-shift_jis.srt'), 'ja.srt', { lang: 'ja' });
    expect(sjis.encoding).toBe('Shift_JIS');
    const gz = readBytes(await fixture('../../engine/test/fixtures/subtitles/de.srt.gz'), 'de.srt.gz');
    expect(gz.name).toBe('de.srt');
    expect(gz.cues.length).toBeGreaterThan(0);
  });

  it('parses ASS text, dropping override tags', () => {
    const parsed = parseText('[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\i1}Hallo{\\i0}\\NWelt\n');
    expect(parsed.format).toBe('ass');
    expect(parsed.cues).toEqual([expect.objectContaining({ startMs: 2000, endMs: 3000, text: 'Hallo\nWelt' })]);
  });
});
