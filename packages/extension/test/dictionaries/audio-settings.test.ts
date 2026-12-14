import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

import 'fake-indexeddb/auto';
const { clearAudioMemory } = await import('../../lib/dictionaries/audio-cache.ts');
const { findRecording, pickClips } = await import('../../lib/dictionaries/audio.ts');
const { commonsFileUrl } = await import('../../lib/dictionaries/audio-commons.ts');
const { pickVoice } = await import('../../lib/dictionaries/speak.ts');
const { loadDictionarySettings, moveInOrder, orderFor, updateDictionarySettings } = await import('../../lib/dictionaries/settings.ts');
const { updateWordAudio } = await import('../../lib/dictionaries/audio-settings.ts');
const { dictionariesHandler } = await import('../../lib/dictionaries/handler.ts');

const page = (title: string, license = 'CC BY-SA 4.0') => ({
  title,
  imageinfo: [{ url: `https://upload.wikimedia.org/${encodeURIComponent(title)}?utm_source=x`, descriptionurl: `https://commons.wikimedia.org/wiki/${title}`, user: 'Speaker', extmetadata: { LicenseShortName: { value: license }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' } } }],
});

beforeEach(async () => {
  resetBrowser();
  await clearAudioMemory();
  indexedDB.deleteDatabase('mitaii-audio');
});

describe('Lingua Libre recordings', () => {
  // Titles as Commons returns them (checked against the live API on 2026-12-14).
  const results = [
    page('File:LL-Q188 (deu)-Sebastian Wallroth-Ein Hund ringt gerade auf der Straße mit dem Tode, ein Auto hat ihn angefahren.wav'),
    page('File:LL-Q188 (deu)-Natschoba-der Hund.wav'),
    page('File:LL-Q188 (deu)-Patrick Strasser-Mikhail (Past)-Hund.wav', 'CC0'),
    page('File:LL-Q188 (deu)-Ionenlaser-hund.wav'),
  ];

  it('picks recordings of exactly the word, case first, the speaker name may contain dashes', () => {
    const clips = pickClips('de', ['Hund'], results);
    expect(clips.map((c) => c.file)).toEqual(['LL-Q188 (deu)-Patrick Strasser-Mikhail (Past)-Hund.wav', 'LL-Q188 (deu)-Ionenlaser-hund.wav', 'LL-Q188 (deu)-Natschoba-der Hund.wav']);
    expect(clips[0]).toMatchObject({
      source: 'lingualibre',
      kind: 'word',
      url: commonsFileUrl('LL-Q188 (deu)-Patrick Strasser-Mikhail (Past)-Hund.wav'),
      author: 'Patrick Strasser-Mikhail (Past)',
      license: 'CC0',
    });
  });

  it('accepts a German noun recorded with its article, and nothing in another language', () => {
    expect(pickClips('de', ['Hund'], [results[0]!, results[1]!])[0]?.file).toBe('LL-Q188 (deu)-Natschoba-der Hund.wav');
    expect(pickClips('ja', ['Hund'], results)).toEqual([]);
    expect(pickClips('xx', ['Hund'], results)).toEqual([]);
    expect(pickClips('ja', ['猫'], [page('File:LL-Q5287 (jpn)-CKali-犬猫病院.wav'), page('File:LL-Q5287 (jpn)-葵心-猫.wav', 'CC0')])[0]?.file).toBe('LL-Q5287 (jpn)-葵心-猫.wav');
  });

  it('asks Commons once per word, anonymously, with only the word', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({ query: { pages: { 1: results[2] } } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await findRecording('de', 'Hund', fetchImpl as unknown as typeof fetch);
    await findRecording('de', 'Hund', fetchImpl as unknown as typeof fetch);
    expect(r?.license).toBe('CC0');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe('https://commons.wikimedia.org/w/api.php');
    expect(url.searchParams.get('origin')).toBe('*');
    expect(url.searchParams.get('gsrsearch')).toContain('Hund');
    expect(await findRecording('xx', 'Hund', fetchImpl as unknown as typeof fetch)).toBeNull();
  });

  it('is only used when the learner turned recordings on', async () => {
    const audio = (term: string) => dictionariesHandler({ type: 'dict:audio', lang: 'de', term }, {})!;
    expect(await audio('Hund')).toBeNull();
    await updateWordAudio(() => ({ online: false }));
    expect(await audio('Hund')).toBeNull();
  });

  it('chooses a local voice for the language', () => {
    const v = (name: string, lang: string, localService: boolean, isDefault = false) => ({ name, lang, localService, default: isDefault }) as SpeechSynthesisVoice;
    expect(pickVoice([v('Google Deutsch', 'de-DE', false), v('Anna', 'de_DE', true), v('Alex', 'en-US', true, true)], 'de')?.name).toBe('Anna');
    expect(pickVoice([v('Alex', 'en-US', true)], 'de')).toBeUndefined();
  });
});

describe('dictionary settings', () => {
  const info = (id: string, lang: string, importedAt: number, status: 'ready' | 'importing' = 'ready') =>
    ({ id, lang, importedAt, status, title: id, revision: '1', format: 3, counts: { terms: 1, termMeta: 0, kanji: 0, kanjiMeta: 0 }, has: { freq: false, pitch: false, ipa: false }, size: 1 }) as const;

  it('has sensible defaults and keeps changes', async () => {
    expect(await loadDictionarySettings()).toMatchObject({ order: ['pack'], recordings: false, pageLookup: true, modifier: 'Shift', alwaysOn: [] });
    await Promise.all([updateDictionarySettings(() => ({ modifier: 'Alt' })), updateDictionarySettings((s) => ({ alwaysOn: [...s.alwaysOn, 'example.com'] }))]);
    expect(storage.get('dictionaries')).toMatchObject({ modifier: 'Alt', alwaysOn: ['example.com'] });
  });

  it('orders a language’s dictionaries: placed ones as placed, new imports last', () => {
    const dicts = [info('b', 'ja', 2), info('a', 'ja', 1), info('c', 'de', 3), info('d', 'ja', 4, 'importing')];
    expect(orderFor('ja', [...dicts], { order: ['pack'] })).toEqual(['pack', 'a', 'b']);
    expect(orderFor('ja', [...dicts], { order: ['b', 'pack'] })).toEqual(['b', 'pack', 'a']);
    expect(orderFor('de', [...dicts], { order: ['b', 'pack'] })).toEqual(['pack', 'c']);
  });

  it('moves a dictionary up or down within its language, keeping others’ places', () => {
    expect(moveInOrder(['pack', 'c'], ['pack', 'a', 'b'], 'b', -1)).toEqual(['pack', 'b', 'a', 'c']);
    expect(moveInOrder(['pack'], ['pack', 'a'], 'pack', 1)).toEqual(['a', 'pack']);
    expect(moveInOrder(['pack'], ['pack', 'a'], 'pack', -1)).toEqual(['pack']);
  });
});
