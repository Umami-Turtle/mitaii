// W63: dubbed sound told from the sound tracks' names (ACQ-14), and a site that stops giving subtitles (PLAT-12).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceInfo } from '../lib/protocol.ts';

const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async (k: string) => (store.has(k) ? { [k]: structuredClone(store.get(k)) } : {}), set: async (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => store.set(k, structuredClone(v))) } } },
}));
const { soundNote } = await import('../lib/watch/dubbed.ts');
const { noteTitle, record, SITE_HEALTH_KEY, stopped } = await import('../lib/watch/site-health.ts');

const sub = (id: string, over: Partial<SourceInfo> = {}): SourceInfo => ({ id, label: id, origin: 'site', lang: 'de', kind: 'subtitles', ...over });

describe('dubbed sound', () => {
  const shown = sub('de');
  it('offers the captions written from a German dub', () => {
    const cc = sub('de-cc', { kind: 'cc' });
    const audio = [{ name: 'English - Original', lang: 'en', on: false }, { name: 'Deutsch', lang: 'de', on: true }];
    expect(soundNote(audio, shown, [shown, cc], 'de')).toEqual({ kind: 'dubbed', better: cc });
    expect(soundNote(audio, shown, [shown], 'de')).toEqual({ kind: 'dubbed', better: undefined });
    // Those captions themselves, or speech recognition, follow the sound.
    expect(soundNote(audio, cc, [shown, cc], 'de')).toBeUndefined();
    expect(soundNote(audio, sub('a', { kind: 'auto' }), [shown], 'de')).toBeUndefined();
  });

  it('knows a dub by its own name too, in the languages sites use', () => {
    for (const name of ['Deutsch (Synchronfassung)', 'German dubbed', 'Allemand (doublage)', '日本語吹き替え', '国语配音']) expect(soundNote([{ name, lang: 'de', on: true }], shown, [], 'de')?.kind).toBe('dubbed');
    expect(soundNote([{ name: 'Deutsch', lang: 'de', on: true, dubbed: true }], shown, [], 'de')?.kind).toBe('dubbed');
  });

  it('says nothing about the original sound, or where nothing is known', () => {
    expect(soundNote([{ name: 'German original', lang: 'de', on: true }, { name: 'English', lang: 'en', on: false }], shown, [], 'de')).toBeUndefined();
    expect(soundNote([{ name: 'Deutsch', lang: 'de', on: true }, { name: 'English', lang: 'en', on: false }], shown, [], 'de')).toBeUndefined();
    expect(soundNote([{ name: 'Audio 1', on: true }, { name: 'Audio 2', on: false }], shown, [], 'de')).toBeUndefined();
    expect(soundNote([], shown, [], 'de')).toBeUndefined();
  });

  it('points at sound in the language learned while another plays; a foreign film with one sound track is as it is', () => {
    const audio = [{ name: 'English', lang: 'en-US', on: true }, { name: 'Deutsch', lang: 'de-DE', on: false }];
    expect(soundNote(audio, shown, [], 'de')).toEqual({ kind: 'otherSound', playing: 'en-US' });
    expect(soundNote(audio.slice(0, 1), shown, [], 'de')).toBeUndefined();
    // Subtitles in the learner's own language were chosen on purpose.
    expect(soundNote(audio, sub('en', { lang: 'en' }), [], 'de')).toBeUndefined();
  });
});

describe('a site that used to give subtitles', () => {
  beforeEach(() => store.clear());
  const HOST = 'video.example';
  const day = 24 * 3_600_000;
  const visit = async (came: string, from = 0) => {
    const told: boolean[] = [];
    for (const [i, c] of [...came].entries()) told.push(await noteTitle(HOST, `title ${from + i}`, c === '1', 1_800_000_000_000 + (from + i) * 1000));
    return told;
  };

  it('is told about at the second title in a row without, after enough with', async () => {
    expect(await visit('111100')).toEqual([false, false, false, false, false, true]);
  });

  it('not for one title without, a site that never had many, or a mixed one', async () => {
    expect((await visit('11110')).includes(true)).toBe(false);
    store.clear();
    expect((await visit('111000')).includes(true)).toBe(false);
    store.clear();
    expect((await visit('1010101000')).includes(true)).toBe(false);
  });

  it('counts a title once, however often it is loaded', () => {
    let h = record(undefined, 'a', true, 1);
    for (let i = 0; i < 5; i++) h = record(h, 'b', false, 2);
    expect(h.last).toEqual([1, 0]);
    // The same title worked after all.
    expect(record(h, 'b', true, 3).last).toEqual([1, 1]);
  });

  it('once a day at most, and again when it still is so the day after', async () => {
    expect((await visit('111100')).at(-1)).toBe(true);
    expect(await visit('0', 10)).toEqual([false]);
    expect(await noteTitle(HOST, 'later', false, 1_800_000_000_000 + 2 * day)).toBe(true);
  });

  it('is over once they come again', () => {
    const h = { last: [1, 1, 1, 1, 0, 0, 1, 0] as (0 | 1)[], at: 0 };
    expect(stopped(h)).toBe(false);
  });

  it('keeps no title or address of a video', async () => {
    await noteTitle(HOST, 'web:video.example/watch/secret-film', true);
    expect(JSON.stringify(store.get(SITE_HEALTH_KEY))).not.toContain('secret-film');
  });
});
