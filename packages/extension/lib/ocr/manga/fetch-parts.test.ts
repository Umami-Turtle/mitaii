/** W59 (MANGA-18): large model files fetched in parts, so a stopped download goes on where it stopped. */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { permissions: { contains: async () => true }, runtime: { getURL: (p: string) => p } } }));

const { sha256Hex } = await import('../../tts/download.ts');
const { fetchInParts, partCount, partKey, partKeys } = await import('./fetch-parts.ts');
import type { PartStore } from './fetch-parts.ts';

const TEXT = { http: (s: number) => `http ${s}`, offline: 'offline', checksum: (f: string) => `damaged ${f}` };

function memoryStore(): PartStore & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  return {
    map,
    has: async (k) => map.has(k),
    read: async (k) => map.get(k),
    write: async (k, d) => void map.set(k, d.slice()),
    remove: async (keys) => keys.forEach((k) => map.delete(k)),
  };
}

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251);

/** A server that answers ranges (206), or not (200), and can fail once at a given part. */
function server(body: Uint8Array, options: { ranges?: boolean; failAt?: number } = {}) {
  const asked: string[] = [];
  let failed = false;
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    asked.push(range ?? 'all');
    const m = range && /bytes=(\d+)-(\d+)/.exec(range);
    if (m && options.failAt !== undefined && !failed && Number(m[1]) >= options.failAt) {
      failed = true;
      throw new TypeError('connection lost');
    }
    if (!m || options.ranges === false) return new Response(body.slice(), { status: 200 });
    return new Response(body.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, asked };
}

describe('fetching a file in parts', () => {
  it('asks for each part by range and checks the whole file', async () => {
    const body = bytes(25);
    const file = { url: 'https://x/model.onnx', sha256: await sha256Hex(body), size: body.length };
    const store = memoryStore();
    const s = server(body);
    const seen: number[] = [];
    const out = await fetchInParts(file, s.fetch, store, (n) => seen.push(n), TEXT, 10);
    expect([...out]).toEqual([...body]);
    expect(s.asked).toEqual(['bytes=0-9', 'bytes=10-19', 'bytes=20-24']);
    expect(seen.reduce((a, b) => a + b, 0)).toBe(25);
    expect(partCount(25, 10)).toBe(3);
    expect(partKeys(file, 10)).toEqual([0, 1, 2].map((i) => partKey(file.sha256, i)));
  });

  it('goes on from the last part stored after an interruption', async () => {
    const body = bytes(25);
    const file = { url: 'https://x/model.onnx', sha256: await sha256Hex(body), size: body.length };
    const store = memoryStore();
    const s = server(body, { failAt: 20 });
    await expect(fetchInParts(file, s.fetch, store, () => {}, TEXT, 10)).rejects.toThrow('offline');
    expect([...store.map.keys()]).toEqual([partKey(file.sha256, 0), partKey(file.sha256, 1)]);
    s.asked.length = 0;
    const counted: number[] = [];
    const out = await fetchInParts(file, s.fetch, store, (n) => counted.push(n), TEXT, 10);
    expect([...out]).toEqual([...body]);
    // only the last part was fetched again; the stored ones still count towards the progress
    expect(s.asked).toEqual(['bytes=20-24']);
    expect(counted.reduce((a, b) => a + b, 0)).toBe(25);
  });

  it('takes the whole file from a server that ignores ranges, counting each byte once', async () => {
    const body = bytes(25);
    const file = { url: 'https://x/model.onnx', sha256: await sha256Hex(body), size: body.length };
    const store = memoryStore();
    await store.write(partKey(file.sha256, 0), body.slice(0, 10));
    const s = server(body, { ranges: false });
    const counted: number[] = [];
    const out = await fetchInParts(file, s.fetch, store, (n) => counted.push(n), TEXT, 10);
    expect([...out]).toEqual([...body]);
    expect(counted.reduce((a, b) => a + b, 0)).toBe(25);
  });

  it('throws a damaged file away, parts and all, so the next try starts clean', async () => {
    const body = bytes(25);
    const file = { url: 'https://x/model.onnx', sha256: 'f'.repeat(64), size: body.length };
    const store = memoryStore();
    await expect(fetchInParts(file, server(body).fetch, store, () => {}, TEXT, 10)).rejects.toThrow('damaged model.onnx');
    expect(store.map.size).toBe(0);
  });

  it('says so when the server refuses', async () => {
    const file = { url: 'https://x/model.onnx', sha256: 'f'.repeat(64), size: 25 };
    const refuse = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch;
    await expect(fetchInParts(file, refuse, memoryStore(), () => {}, TEXT, 10)).rejects.toThrow('http 404');
  });

  it('passes a cancel through as it is', async () => {
    const file = { url: 'https://x/model.onnx', sha256: 'f'.repeat(64), size: 25 };
    const abort = (async () => {
      throw new DOMException('stopped', 'AbortError');
    }) as unknown as typeof fetch;
    await expect(fetchInParts(file, abort, memoryStore(), () => {}, TEXT, 10)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the manga reader’s downloads use parts for large files (W59)', () => {
  it('resumes manga-ocr’s large file from the parts in the database, and removes it again', async () => {
    const store = await import('../store.ts');
    const { installMangaModels, mangaModelState, removeMangaModels } = await import('./install.ts');
    const { PART_BYTES } = await import('./fetch-parts.ts');
    const big = bytes(PART_BYTES + 1000);
    const small = new TextEncoder().encode('vocab');
    const set = {
      id: 'test-mocr',
      langs: ['ja'],
      files: {
        id: 'test-mocr',
        langs: ['ja'],
        licence: 'Apache-2.0',
        files: [
          { role: 'vocab' as const, url: 'https://x/vocab.txt', sha256: await sha256Hex(small), size: small.length },
          { role: 'encoder' as const, url: 'https://x/encoder.onnx', sha256: await sha256Hex(big), size: big.length },
        ],
      },
      licence: { models: 'm', licence: 'Apache-2.0', by: 'b', url: 'https://x' },
    };
    // the first part arrived before the browser was closed
    await store.writeOcrBlob(partKey(set.files.files[1]!.sha256, 0), big.slice(0, PART_BYTES));
    expect((await mangaModelState(set)).missing).toBe(small.length + 1000);
    const asked: string[] = [];
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get('Range');
      asked.push(`${String(url).split('/').at(-1)} ${range ?? 'all'}`);
      if (String(url).endsWith('vocab.txt')) return new Response(small.slice());
      const m = /bytes=(\d+)-(\d+)/.exec(range!)!;
      return new Response(big.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
    }) as unknown as typeof fetch;
    await installMangaModels(set, { fetch: fetchImpl, hasAccess: async () => true });
    expect(asked).toEqual(['vocab.txt all', `encoder.onnx bytes=${PART_BYTES}-${PART_BYTES + 999}`]);
    expect((await mangaModelState(set)).ready).toBe(true);
    expect([...(await store.readOcrFile('test-mocr', 'encoder'))!.slice(0, 4)]).toEqual([...big.slice(0, 4)]);
    // the parts are gone once the file is whole
    expect(await store.hasOcrBlob(partKey(set.files.files[1]!.sha256, 0))).toBe(false);
    await removeMangaModels(set);
    expect((await mangaModelState(set)).ready).toBe(false);
    expect(await store.hasOcrBlob(set.files.files[1]!.sha256)).toBe(false);
  });
});
