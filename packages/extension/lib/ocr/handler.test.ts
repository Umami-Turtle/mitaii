import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from '../packs/fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { OCR_MODELS, OCR_ORIGINS } = await import('./catalog.ts');
const { sha256Hex } = await import('../tts/download.ts');
const { forgetOcrDownloads, installOcrModel, ocrProgress } = await import('./download.ts');
const store = await import('./store.ts');
const { createOcrHandler } = await import('./handler.ts');
const { updateOcrSettings } = await import('./settings.ts');
import type { OcrHostMessage } from './host.ts';

const SET = OCR_MODELS[0]!;
const bytesOf = (url: string) => new TextEncoder().encode(`model file at ${url}`);
const originals = SET.files.map((f) => ({ ...f }));

function server(fail?: (url: string) => boolean, damage?: (url: string) => boolean) {
  const seen: string[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    seen.push(String(url));
    if (fail?.(String(url))) throw new TypeError('connection lost');
    const body = bytesOf(String(url));
    if (damage?.(String(url))) body[0] = 0;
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

const host = vi.fn(async (message: OcrHostMessage) => (message.type === 'ocrHost:read' ? { lines: [{ text: '你好', score: 0.98, box: { x: 0, y: 0, width: 9, height: 9 } }], ms: 12 } : { ok: true as const }));
const handler = createOcrHandler(() => ({ callHost: host, closeHost: async () => true }));
const call = <T,>(message: Record<string, unknown>) => handler(message as never, {} as never) as Promise<T>;

beforeEach(async () => {
  fake.current = makePackBrowser();
  for (const o of OCR_ORIGINS) fake.current.granted.add(o);
  forgetOcrDownloads();
  host.mockClear();
  await wipe();
  for (const f of SET.files) {
    const bytes = bytesOf(f.url);
    f.size = bytes.length;
    f.sha256 = await sha256Hex(bytes);
  }
});
afterEach(() => SET.files.forEach((f, i) => Object.assign(f, originals[i])));

describe('downloading the text reader', () => {
  it('downloads, checks and stores every file, then says it is installed', async () => {
    const { fetch, seen } = server();
    expect(await call({ type: 'ocr:status', lang: 'zh' })).toMatchObject({ installed: false, langSupported: true });
    await installOcrModel(SET, { fetch });
    expect(seen).toHaveLength(3);
    expect(await call({ type: 'ocr:status', lang: 'zh' })).toMatchObject({ installed: true, progress: { state: 'idle' } });
    expect(new TextDecoder().decode(await store.readOcrFile(SET.id, 'recConfig'))).toBe(`model file at ${SET.files[2]!.url}`);
  });

  it('resumes after a cut-off download without fetching the files it already has', async () => {
    const first = server((url) => url.endsWith('.yml'));
    await expect(installOcrModel(SET, { fetch: first.fetch })).rejects.toThrow(/could not be downloaded/);
    expect(ocrProgress(SET.id)).toMatchObject({ state: 'error' });
    expect(await store.storedOcrModels()).toEqual([]);
    const second = server();
    await installOcrModel(SET, { fetch: second.fetch });
    expect(second.seen).toEqual([SET.files[2]!.url]);
  });

  it('refuses a damaged file and asks for the permission first', async () => {
    await expect(installOcrModel(SET, { fetch: server(undefined, (u) => u.endsWith('.yml')).fetch })).rejects.toThrow(/damaged \(inference\.yml\)/);
    fake.current.granted.clear();
    forgetOcrDownloads();
    await expect(installOcrModel(SET, { fetch: server().fetch })).rejects.toThrow(/permission/);
  });

  it('removes the files and unloads the reader', async () => {
    await installOcrModel(SET, { fetch: server().fetch });
    expect(await call({ type: 'ocr:remove' })).toBe(true);
    expect(await store.storedOcrModels()).toEqual([]);
    expect(await store.hasOcrBlob(SET.files[1]!.sha256)).toBe(false);
    expect(host).toHaveBeenCalledWith({ type: 'ocrHost:forget' });
  });
});

describe('whether a video page may read the picture', () => {
  it('says why not: language, not downloaded, switched off', async () => {
    expect(await call({ type: 'ocr:available', lang: 'ko' })).toMatchObject({ available: false, reason: 'language' });
    expect(await call({ type: 'ocr:available', lang: 'ja' })).toMatchObject({ available: false, reason: 'notInstalled', size: SET.files.reduce((s, f) => s + f.size, 0) });
    await installOcrModel(SET, { fetch: server().fetch });
    expect(await call({ type: 'ocr:available', lang: 'ja' })).toMatchObject({ available: false, reason: 'off' });
    await updateOcrSettings({ enabled: true, band: 'top' });
    expect(await call({ type: 'ocr:available', lang: 'de' })).toEqual({ available: true, auto: true, band: 'top', size: expect.any(Number) });
  });

  it('reads a band in the recogniser page, for the learner’s language', async () => {
    expect(await call({ type: 'ocr:read', lang: 'zh', image: 'data:image/jpeg;base64,AA' })).toMatchObject({ lines: [{ text: '你好' }] });
    expect(host).toHaveBeenCalledWith({ type: 'ocrHost:read', modelId: SET.id, image: 'data:image/jpeg;base64,AA' });
    await expect(call({ type: 'ocr:read', lang: 'ko', image: '' })).rejects.toThrow(/no text reader for this language/);
  });

  it('W38: passes raw pixels and line boxes on, and loads the reader on request', async () => {
    const pixels = { width: 2, height: 1, rgb: 'AAAAAAAA' };
    const lines = [{ x: 0, y: 0, width: 2, height: 1 }, { x: 'bad' }];
    await call({ type: 'ocr:read', lang: 'zh', pixels, lines });
    expect(host).toHaveBeenLastCalledWith({ type: 'ocrHost:read', modelId: SET.id, pixels, lines: [lines[0]], lang: 'zh' });
    host.mockResolvedValueOnce({ ok: true } as never);
    expect(await call({ type: 'ocr:warm', lang: 'zh' })).toBe(true);
    expect(host).toHaveBeenLastCalledWith({ type: 'ocrHost:warm', modelId: SET.id });
    expect(await call({ type: 'ocr:warm', lang: 'ko' })).toBe(false);
  });

  it('passes on that the reader is not downloaded', async () => {
    host.mockResolvedValueOnce({ error: 'not installed', notInstalled: true } as never);
    await expect(call({ type: 'ocr:read', lang: 'zh', image: '' })).rejects.toThrow(/not downloaded/);
  });
});

describe('what was read, per video', () => {
  const reading = (key: string) => ({ key, cues: [{ start: 1, end: 2, text: 'eins', score: 0.9 }], covered: [{ start: 0, end: 3 }] });

  it('saves, loads and forgets readings', async () => {
    expect(await call({ type: 'ocr:loadReading', key: 'web:a|de' })).toBeNull();
    await call({ type: 'ocr:saveReading', reading: reading('web:a|de') });
    expect(await call({ type: 'ocr:loadReading', key: 'web:a|de' })).toMatchObject(reading('web:a|de'));
    await call({ type: 'ocr:clearReadings' });
    expect(await call({ type: 'ocr:loadReading', key: 'web:a|de' })).toBeNull();
  });

  it('keeps only the most recent videos', async () => {
    for (let i = 0; i < 5; i++) await store.saveReading(reading(`v${i}`), 3, 1000 + i);
    const kept = await Promise.all([0, 1, 2, 3, 4].map(async (i) => Boolean(await store.loadReading(`v${i}`))));
    expect(kept).toEqual([false, false, true, true, true]);
  });
});
