import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { permissions: { contains: async () => true }, storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } }, runtime: { getURL: (p: string) => p } } }));

// the manga page loads every English string (lib/i18n/index.ts) before it reads a page
await import('../../i18n/index.ts');
const { createMangaOcr, mangaOcr, setMangaOcrForTests } = await import('./index.ts');
const { MangaNotInstalledError } = await import('./protocol.ts');
const { mangaModelSize, MANGA_MODELS, MANGA_OCR } = await import('./catalog.ts');
import type { MangaPageText } from '../../manga/types.ts';
import type { MangaWorkerReply, MangaWorkerRequest, WorkerPort } from './protocol.ts';

/** A worker that answers each read with `answer`. */
function worker(answer: (request: Extract<MangaWorkerRequest, { type: 'read' }>) => MangaWorkerReply) {
  const sent: MangaWorkerRequest[] = [];
  const spawn = vi.fn((): WorkerPort => {
    const listeners: ((e: MessageEvent<MangaWorkerReply>) => void)[] = [];
    return {
      postMessage(message: MangaWorkerRequest) {
        sent.push(message);
        if (message.type === 'read') void Promise.resolve().then(() => listeners.forEach((l) => l({ data: answer(message) } as MessageEvent<MangaWorkerReply>)));
      },
      addEventListener(type: string, listener: never) {
        if (type === 'message') listeners.push(listener);
      },
      terminate() {},
    } as WorkerPort;
  });
  return { spawn, sent };
}

const text: MangaPageText = { width: 10, height: 10, blocks: [], source: 'ocr', engine: 'ppocr-v6-small+manga-1' };

describe('mangaOcr', () => {
  it('knows the languages it reads, what is left to download and the licence', async () => {
    const ocr = createMangaOcr({ state: async () => ({ ready: false, missing: 1234 }), spawn: worker(() => ({ id: 0, page: text, ms: 1 })).spawn });
    expect(await ocr.status('ko')).toBeUndefined();
    const status = await ocr.status('de');
    expect(status).toEqual({ ready: false, downloadBytes: 1234, licence: 'PaddleOCR PP-OCRv6 by PaddlePaddle, Apache-2.0 licence' });
    // W59: Japanese also says manga-ocr's
    expect((await ocr.status('ja'))!.better).toEqual({
      id: MANGA_OCR.files.id,
      ready: false,
      size: mangaModelSize(MANGA_OCR),
      downloadBytes: 1234,
      licence: 'manga-ocr by Maciej Budyś (kha-white), Apache-2.0 licence, made with the Manga109-s, CC-100 datasets',
    });
    const ready = createMangaOcr({ state: async () => ({ ready: true, missing: 0 }) });
    expect(await ready.status('de')).toMatchObject({ ready: true, downloadBytes: 0 });
    const unknown = createMangaOcr({ state: async () => ({ ready: false, missing: 0 }) });
    expect((await unknown.status('zh-Hant'))!.downloadBytes).toBe(mangaModelSize(MANGA_MODELS[0]!));
  });

  it('downloads through the installer with progress and the cancel signal', async () => {
    const install = vi.fn(async (_set: unknown, options: { onProgress?: (d: number, t: number) => void }) => options.onProgress?.(5, 5));
    const ocr = createMangaOcr({ install });
    const onProgress = vi.fn();
    const signal = new AbortController().signal;
    await ocr.prepare('ja', onProgress, signal);
    expect(install).toHaveBeenCalledWith(MANGA_MODELS[0], { onProgress, signal });
    expect(onProgress).toHaveBeenCalledWith(5, 5);
    await expect(ocr.prepare('ko')).rejects.toThrow('Pages in this language cannot be read from pictures yet.');
  });

  it('reads a page in the worker, with the language, the model set and side text asked for', async () => {
    const w = worker((r) => ({ id: r.id, page: text, ms: 3 }));
    const ocr = createMangaOcr({ spawn: w.spawn });
    const blob = new Blob(['page']);
    await expect(ocr.readPage(blob, { lang: 'ja', sideText: true, leftToRight: true })).resolves.toEqual(text);
    expect(w.sent[0]).toMatchObject({ type: 'read', modelId: 'ppocr-v6-small', lang: 'ja', sideText: true, leftToRight: true, image: blob });
  });

  it('says plainly when the models are missing or the worker stopped', async () => {
    const missing = createMangaOcr({ spawn: worker((r) => ({ id: r.id, error: new MangaNotInstalledError('x').message, name: 'NotInstalled' })).spawn });
    await expect(missing.readPage(new Blob([]), { lang: 'ja' })).rejects.toThrow('The page reader is not downloaded yet.');
    const cancelled = createMangaOcr({ spawn: worker((r) => ({ id: r.id, error: 'cancelled', name: 'AbortError' })).spawn });
    await expect(cancelled.readPage(new Blob([]), { lang: 'ja' })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(createMangaOcr().readPage(new Blob([]), { lang: 'ko' })).rejects.toThrow('cannot be read from pictures');
  });

  it('can be replaced in tests', () => {
    const fake = { status: async () => undefined, prepare: async () => {}, readPage: async () => text, prepareBetter: async () => {}, removeBetter: async () => {} };
    setMangaOcrForTests(fake);
    expect(mangaOcr()).toBe(fake);
    setMangaOcrForTests(undefined);
    expect(mangaOcr()).not.toBe(fake);
  });

  // ---------------------------------------------------------------- W59 (MANGA-18)

  it('downloads and removes manga-ocr for Japanese only', async () => {
    const install = vi.fn(async () => {});
    const remove = vi.fn(async () => {});
    const ocr = createMangaOcr({ install, remove, spawn: worker((r) => ({ id: r.id, page: text, ms: 1 })).spawn });
    const signal = new AbortController().signal;
    await ocr.prepareBetter('ja-JP', undefined, signal);
    expect(install).toHaveBeenCalledWith(MANGA_OCR, { onProgress: undefined, signal });
    await ocr.removeBetter('ja');
    expect(remove).toHaveBeenCalledWith(MANGA_OCR);
    await expect(ocr.prepareBetter('zh')).rejects.toThrow('cannot be read from pictures');
  });

  it('reads Japanese with manga-ocr once it is downloaded, but not scanned books nor other languages', async () => {
    const w = worker((r) => ({ id: r.id, page: text, ms: 1 }));
    const ocr = createMangaOcr({ spawn: w.spawn, state: async () => ({ ready: true, missing: 0 }) });
    await ocr.readPage(new Blob([]), { lang: 'ja' });
    await ocr.readPage(new Blob([]), { lang: 'ja', document: true });
    await ocr.readPage(new Blob([]), { lang: 'ja', better: false });
    await ocr.readPage(new Blob([]), { lang: 'de' });
    const reads = w.sent.filter((m) => m.type === 'read');
    expect(reads.map((m) => (m as { mocrId?: string }).mocrId)).toEqual([MANGA_OCR.files.id, undefined, undefined, undefined]);
    expect(reads[1]).toMatchObject({ document: true });
    const notYet = createMangaOcr({ spawn: w.spawn, state: async (set) => ({ ready: set.files.id !== MANGA_OCR.files.id, missing: 0 }) });
    await notYet.readPage(new Blob([]), { lang: 'ja' });
    expect((w.sent.at(-1) as { mocrId?: string }).mocrId).toBeUndefined();
  });
});
