// @vitest-environment node
import { readFileSync } from 'node:fs';
import { initEngine } from '@mitaii/engine';
import create from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { getURL: (p: string) => p }, i18n: { getUILanguage: () => 'en' }, storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } } } }));
// (vitest cannot fetch the decoder's file: it is handed over ready)
vi.mock('libarchive.js/src/webworker/wasm-gen/libarchive.js', async (original) => {
  const { default: real } = await original<{ default: typeof create }>();
  const wasmBinary = readFileSync('node_modules/libarchive.js/src/webworker/wasm-gen/libarchive.wasm');
  return { default: (options: object) => real({ ...options, wasmBinary } as never) };
});

const { languageNames, pickMovie, subsource } = await import('../lib/sources/subsource.ts');
const { readFile } = await import('../lib/subtitle-files.ts');

beforeAll(async () => {
  await initEngine(readFileSync(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

// The shapes of subsource.net/api-docs (2026-12-22); no account was used.
const movie = (over: object) => ({ movieId: 1, title: 'Dark', alternateTitle: null, type: 'tvseries', releaseYear: 2017, imdbId: 'tt5753856', season: 1, subtitleCount: 50, ...over });
const subtitle = (over: object) => ({ subtitleId: 12345, movieId: 1, language: 'german', releaseInfo: ['Dark.S01E03.WEB'], files: 1, hearingImpaired: false, foreignParts: false, framerate: '23.976', productionType: 'BluRay', downloads: 150, ...over });

function server(routes: Record<string, unknown>) {
  const asked: URL[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(url);
    asked.push(at);
    expect((init!.headers as Record<string, string>)['x-api-key']).toBe('key');
    const route = Object.entries(routes).find(([part]) => (at.pathname + at.search).includes(part));
    return route ? new Response(JSON.stringify({ success: true, data: route[1] })) : new Response('{"error":"Not found"}', { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  return { asked, ctx: { fetch, key: 'key' } };
}

describe('Subsource (ACQ-28)', () => {
  it('finds the season by IMDb id, then its subtitles in the language, without other episodes', async () => {
    const { asked, ctx } = server({
      'searchType=imdb': [movie({ movieId: 2, season: 2 }), movie({})],
      '/subtitles?': [subtitle({}), subtitle({ subtitleId: 2, releaseInfo: ['Dark.S01E04.WEB'] }), subtitle({ subtitleId: 3, releaseInfo: ['Dark.S01.Complete'] }), subtitle({ subtitleId: 4, foreignParts: true })],
    });
    const found = await subsource.search({ title: 'Dark', season: 1, episode: 3, lang: 'de', ids: { imdb: 'tt5753856' } }, ctx);
    expect(asked[0]!.search).toBe('?searchType=imdb&imdb=tt5753856&type=series&season=1');
    expect(asked[1]!.search).toBe('?movieId=1&language=german&limit=50&sort=popular');
    expect(found.map((r) => [r.id, r.name, r.fps])).toEqual([['12345', 'Dark.S01E03.WEB', 23.976], ['3', 'Dark.S01.Complete', 23.976]]);
  });

  it('goes by title when the id is not known there, and takes no other film', async () => {
    const { asked, ctx } = server({ 'searchType=text': [movie({ type: 'movie', title: 'Dune', releaseYear: 1984, season: null }), movie({ movieId: 9, type: 'movie', title: 'Dune', releaseYear: 2021, season: null })], '/subtitles?': [subtitle({ releaseInfo: null })] });
    const found = await subsource.search({ title: 'Dune', year: 2021, lang: 'de', ids: { imdb: 'tt1160419' } }, ctx);
    expect(asked.map((u) => u.searchParams.get('searchType') ?? u.searchParams.get('movieId'))).toEqual(['imdb', 'text', '9']);
    expect(found[0]).toMatchObject({ name: 'Dune', title: 'Dune (2021)' });
    expect(pickMovie([movie({ title: 'Dark Desire' })], { title: 'Dark', season: 1 })).toBeUndefined();
  });

  it('knows its names for languages', () => {
    expect(languageNames('de')).toEqual(['german']);
    expect(languageNames('zh')).toContain('chinese_bg_code');
    expect(languageNames('xx')).toEqual([]);
  });

  it('downloads the archive under its name', async () => {
    const fetch = (async () => new Response('PK', { headers: { 'content-disposition': 'attachment; filename="dark_de_12345-[SubSource].zip"' } })) as unknown as typeof globalThis.fetch;
    expect(await subsource.download({ provider: 'subsource', id: '12345', name: 'x', lang: 'de' }, { fetch, key: 'key' })).toEqual({ name: 'dark_de_12345-[SubSource].zip', base64: btoa('PK') });
  });
});

describe('RAR and 7-Zip archives of subtitles (ACQ-28)', () => {
  const base64 = (path: string) => readFileSync(new URL(path, import.meta.url)).toString('base64');

  it('reads the episode asked for out of a 7-Zip archive', async () => {
    const read = await readFile(base64('./fixtures/subs.7z'), 'subs.7z', { lang: 'de', season: 1, episode: 2 });
    expect(read.name).toBe('Dark/Dark.S01E02.de.srt');
    expect(read.cues[0]!.text).toContain('Folge 2');
    await expect(readFile(base64('./fixtures/subs.7z'), 'subs.7z', { episode: 9 })).rejects.toThrow(/episode 9/);
  });

  it('opens RAR files, and says when one is locked', async () => {
    // (the pictures of the manga tests: a text file, which holds no lines, and four pictures)
    const stored = await readFile(base64('./fixtures/cbr/rar5-stored.cbr'), 'a.rar').then((r) => r.name, (e: Error) => e.message);
    expect(stored).not.toMatch(/damaged|RAR/);
    await expect(readFile(base64('./fixtures/cbr/rar5-locked.cbr'), 'a.rar')).rejects.toThrow(/password/);
    await expect(readFile(base64('./fixtures/cbr/rar4-locked-names.cbr'), 'a.rar')).rejects.toThrow(/password/);
  });
});
