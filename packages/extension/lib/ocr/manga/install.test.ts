import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { permissions: { contains: async () => true }, runtime: { getURL: (p: string) => p } } }));

const { OCR_MODELS, OCR_ORIGINS } = await import('../catalog.ts');
const { sha256Hex } = await import('../../tts/download.ts');
const store = await import('../store.ts');
const { MANGA_MODELS, MANGA_ORIGINS, mangaFiles, mangaModelFor, mangaModelSize } = await import('./catalog.ts');
const { installMangaModels, mangaModelState } = await import('./install.ts');

const SET = MANGA_MODELS[0]!;
const originals = SET.files.files.map((f) => ({ ...f }));
const bytesOf = (url: string) => new TextEncoder().encode(`model file at ${url}`);

function server(options: { fail?: (url: string) => boolean; damage?: (url: string) => boolean; slow?: boolean } = {}) {
  const seen: string[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    seen.push(String(url));
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (options.fail?.(String(url))) throw new TypeError('connection lost');
    const body = bytesOf(String(url));
    if (options.damage?.(String(url))) body[0] = 0;
    return new Response(body.slice());
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, seen };
}

async function wipe() {
  store.closeOcrStore();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(store.OCR_DB);
    req.onsuccess = req.onerror = () => r(undefined);
  });
}

describe('the manga reader’s catalog', () => {
  it('uses the subtitle reader’s PaddleOCR set, so its files are stored once', () => {
    expect(SET.files).toBe(OCR_MODELS.find((m) => m.id === 'ppocr-v6-small'));
    expect(MANGA_ORIGINS).toEqual(OCR_ORIGINS);
    expect(mangaFiles(SET).map((f) => f.role)).toEqual(['det', 'rec', 'recConfig']);
  });

  it('pins every file to a commit, with a checksum and a size, on Hugging Face', () => {
    for (const f of originals) {
      expect(f.url).toMatch(/^https:\/\/huggingface\.co\/PaddlePaddle\/[^/]+\/resolve\/[0-9a-f]{40}\//);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(0);
    }
    const total = originals.reduce((n, f) => n + f.size, 0);
    expect(total).toBeGreaterThan(20_000_000);
    expect(total).toBeLessThan(30_000_000);
  });

  it('names an open licence to show before the download', () => {
    expect(SET.licence).toMatchObject({ licence: 'Apache-2.0', by: 'PaddlePaddle' });
    expect(SET.licence.url).toMatch(/^https:\/\/huggingface\.co\//);
  });

  it('reads Japanese, Chinese (both scripts) and German, but not Korean', () => {
    for (const lang of ['ja', 'ja-JP', 'zh', 'zh-Hans', 'zh-Hant', 'zh-TW', 'de', 'de-AT', 'fr']) expect(mangaModelFor(lang)?.id).toBe('ppocr-v6-small');
    expect(mangaModelFor('ko')).toBeUndefined();
    expect(mangaModelFor('ar')).toBeUndefined();
  });
});

describe('downloading the manga reader', () => {
  beforeEach(async () => {
    await wipe();
    for (const f of SET.files.files) {
      const bytes = bytesOf(f.url);
      f.size = bytes.length;
      f.sha256 = await sha256Hex(bytes);
    }
  });
  afterEach(() => SET.files.files.forEach((f, i) => Object.assign(f, originals[i])));

  it('downloads, checks and stores every file, with progress, then reports it ready', async () => {
    expect(await mangaModelState(SET)).toEqual({ ready: false, missing: mangaModelSize(SET) });
    const { fetch, seen } = server();
    const progress: [number, number][] = [];
    await installMangaModels(SET, { fetch, hasAccess: async () => true, onProgress: (d, t) => progress.push([d, t]) });
    expect(seen).toEqual(SET.files.files.map((f) => f.url));
    expect(progress.at(-1)).toEqual([mangaModelSize(SET), mangaModelSize(SET)]);
    expect(progress.every(([d], i) => i === 0 || d >= progress[i - 1]![0])).toBe(true);
    expect(await mangaModelState(SET)).toEqual({ ready: true, missing: 0 });
    expect((await store.storedOcrModels()).map((m) => m.id)).toEqual(['ppocr-v6-small']);
    expect(await store.readOcrFile('ppocr-v6-small', 'det')).toEqual(bytesOf(SET.files.files[0]!.url));
  });

  it('resumes after a failed file without fetching the stored ones again', async () => {
    const recUrl = SET.files.files[1]!.url;
    const first = server({ fail: (u) => u === recUrl });
    await expect(installMangaModels(SET, { fetch: first.fetch, hasAccess: async () => true })).rejects.toThrow(/connection|download/i);
    const state = await mangaModelState(SET);
    expect(state.ready).toBe(false);
    expect(state.missing).toBe(SET.files.files[1]!.size + SET.files.files[2]!.size);
    const second = server();
    await installMangaModels(SET, { fetch: second.fetch, hasAccess: async () => true });
    expect(second.seen).toEqual([recUrl, SET.files.files[2]!.url]);
    expect((await mangaModelState(SET)).ready).toBe(true);
  });

  it('refuses a damaged file and keeps the set unusable', async () => {
    const { fetch } = server({ damage: (u) => u === SET.files.files[2]!.url });
    await expect(installMangaModels(SET, { fetch, hasAccess: async () => true })).rejects.toThrow(/damaged/);
    expect((await mangaModelState(SET)).ready).toBe(false);
  });

  it('asks for nothing when the host may not be reached', async () => {
    const { fetch, seen } = server();
    await expect(installMangaModels(SET, { fetch, hasAccess: async () => false })).rejects.toThrow(/permission/);
    expect(seen).toEqual([]);
  });

  it('stops when cancelled, and the next download goes on from there', async () => {
    const controller = new AbortController();
    const { fetch } = server();
    const onProgress = vi.fn((done: number) => {
      if (done >= SET.files.files[0]!.size) controller.abort();
    });
    await expect(installMangaModels(SET, { fetch, hasAccess: async () => true, signal: controller.signal, onProgress })).rejects.toMatchObject({ name: 'AbortError' });
    expect((await mangaModelState(SET)).ready).toBe(false);
    const again = server();
    await installMangaModels(SET, { fetch: again.fetch, hasAccess: async () => true });
    expect(again.seen).not.toContain(SET.files.files[0]!.url);
  });

  it('downloads nothing when the subtitle reader already did', async () => {
    await installMangaModels(SET, { fetch: server().fetch, hasAccess: async () => true });
    const { fetch, seen } = server();
    const onProgress = vi.fn();
    await installMangaModels(SET, { fetch, hasAccess: async () => false, onProgress });
    expect(seen).toEqual([]);
    expect(onProgress).toHaveBeenCalledWith(mangaModelSize(SET), mangaModelSize(SET));
  });
});
