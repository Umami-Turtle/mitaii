/**
 * PLAT-17 publishing: the index in the fixed `packs-index` release, format 2 indexes with
 * gzip-compressed files decompressed while downloading, and the checks on them.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const config = await import('./config.ts');
const { PACK_INDEX_URL, PACK_ORIGINS, DEFAULT_PACK_REPO, packIndexUrl, packRepo } = config;
const { forgetReleaseIndex, installPack, installProgress, releaseIndex, sha256Hex, transferSize, PACK_TEXT } = await import('./download.ts');
const { closePackStore, readStoredFile, storedPack, PACKS_DB } = await import('./store.ts');
import type { ReleaseFile, ReleaseIndex } from './types.ts';

const text = (s: string) => new TextEncoder().encode(s);
const BASE = 'https://github.com/o/r/releases/download/packs-2026-12-14/';

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A format 2 release of a German pack: the pack and tokeniser compressed, the manifest not. */
async function release(version = '2', format = 2) {
  const files: Record<string, Uint8Array> = {
    'dictionary.json': text(JSON.stringify({ lang: 'de', version })),
    'dictionary.pack': text(`entry ${version} `.repeat(2000)),
    'tokenizer/dict.trie': text('trie '.repeat(500)),
    'glosses-fr.pack': text('sens '.repeat(300)),
  };
  const assets = new Map<string, Uint8Array>();
  const list: ReleaseFile[] = [];
  for (const [path, bytes] of Object.entries(files)) {
    const plain = path === 'dictionary.json';
    const packed = plain ? bytes : await gzip(bytes);
    const asset = `de--${path.replace('/', '--')}${plain ? '' : '.gz'}`;
    assets.set(BASE + asset, packed);
    list.push({
      path,
      asset,
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      ...(path.startsWith('glosses-') ? { glossLang: 'fr' } : {}),
      ...(plain ? {} : { encoding: 'gzip' as const, downloadSize: packed.length, downloadSha256: await sha256Hex(packed) }),
    });
  }
  const core = list.filter((f) => !f.glossLang);
  const index: ReleaseIndex = {
    format,
    created: '2026-12-14',
    base: BASE,
    languages: [{ lang: 'de', version, size: core.reduce((n, f) => n + transferSize(f), 0), unpackedSize: core.reduce((n, f) => n + f.size, 0), files: list }],
  };
  return { index, assets, files };
}

type Release = Awaited<ReturnType<typeof release>>;
let requests: string[] = [];

function serve(r: Release, respond?: (url: string, body: Uint8Array) => Response | Uint8Array | undefined) {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      requests.push(url);
      if (url === PACK_INDEX_URL) return new Response(JSON.stringify(r.index));
      const body = r.assets.get(url);
      if (!body) return new Response('missing', { status: 404 });
      const out = respond?.(url, body) ?? body;
      return out instanceof Response ? out : new Response(out as Uint8Array<ArrayBuffer>);
    }),
  );
}

/** A response whose body arrives in small pieces, like a real download. */
function chunked(bytes: Uint8Array, size = 97): Response {
  let at = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (at >= bytes.length) return c.close();
        c.enqueue(bytes.slice(at, (at += size)));
      },
    }),
  );
}

beforeEach(() => {
  fake.current = makePackBrowser();
  for (const o of PACK_ORIGINS) fake.current.granted.add(o);
  forgetReleaseIndex();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  closePackStore();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(PACKS_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe('where the index is', () => {
  it('reads the index from the fixed packs-index release of the configured repository', () => {
    expect(packIndexUrl('someone/mitaii-packs')).toBe('https://github.com/someone/mitaii-packs/releases/download/packs-index/packs.json');
    expect(packRepo('someone/mitaii-packs')).toBe('someone/mitaii-packs');
    expect(packRepo(' someone/packs.v2 ')).toBe('someone/packs.v2');
  });

  it('falls back to the placeholder when the build setting is missing or not owner/name', () => {
    for (const bad of [undefined, '', 'mitaii-packs', 'https://github.com/a/b', 'a/b/c', 'a b/c']) expect(packRepo(bad)).toBe(DEFAULT_PACK_REPO);
    // Tests run without WXT_PACK_REPO.
    expect(PACK_INDEX_URL).toBe(packIndexUrl(DEFAULT_PACK_REPO));
    expect(PACK_INDEX_URL).not.toContain('/latest/');
  });

  it('fetches the index without the cache and remembers it', async () => {
    serve(await release());
    const index = await releaseIndex();
    expect(index.format).toBe(2);
    await releaseIndex();
    expect(requests).toEqual([PACK_INDEX_URL]);
  });

  it('asks for a newer mitaii when the index is of a later format or uses an unknown compression', async () => {
    serve(await release('2', 3));
    await expect(releaseIndex()).rejects.toThrow(PACK_TEXT.newer);
    forgetReleaseIndex();
    const r = await release();
    (r.index.languages[0]!.files[1] as { encoding: string }).encoding = 'br';
    serve(r);
    await expect(releaseIndex()).rejects.toThrow(PACK_TEXT.newer);
  });
});

describe('compressed pack files', () => {
  it('decompresses while downloading and stores the files as the pack holds them', async () => {
    const r = await release();
    serve(r, (_url, body) => chunked(body));
    await installPack('de', ['fr']);
    const stored = await storedPack('de');
    expect(stored).toMatchObject({ version: '2', files: ['dictionary.json', 'dictionary.pack', 'tokenizer/dict.trie'], glossLangs: ['fr'] });
    for (const path of Object.keys(r.files)) expect(await readStoredFile('de', '2', path)).toEqual(r.files[path]);
    expect(requests.filter((u) => u.startsWith(BASE)).map((u) => u.slice(BASE.length))).toEqual([
      'de--dictionary.json',
      'de--dictionary.pack.gz',
      'de--tokenizer--dict.trie.gz',
      'de--glosses-fr.pack.gz',
    ]);
  });

  it('counts progress in downloaded (compressed) bytes', async () => {
    const r = await release();
    const [manifest, pack, trie] = r.index.languages[0]!.files;
    expect(transferSize(pack!)).toBe(pack!.downloadSize);
    expect(transferSize(pack!)).toBeLessThan(pack!.size / 10);
    expect(transferSize(manifest!)).toBe(manifest!.size);
    // The tokeniser is missing: the download stops after the first two files.
    serve(r, (url) => (url.endsWith('dict.trie.gz') ? new Response('gone', { status: 404 }) : undefined));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.http(404));
    expect(installProgress('de')).toMatchObject({
      state: 'failed',
      received: manifest!.size + pack!.downloadSize!,
      total: manifest!.size + pack!.downloadSize! + trie!.downloadSize!,
    });
  });

  it('rejects a file whose content does not match the checksum after decompressing', async () => {
    const r = await release();
    const other = await gzip(text(`entry 3 `.repeat(2000)));
    serve(r, (url) => (url.endsWith('dictionary.pack.gz') ? other : undefined));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.badChecksum('dictionary.pack'));
    expect(await storedPack('de')).toBeUndefined();
    expect(await readStoredFile('de', '2', 'dictionary.pack')).toBeUndefined();
  });

  it('rejects a damaged or cut-off compressed file as damaged', async () => {
    const r = await release();
    serve(r, (url, body) => (url.endsWith('dictionary.pack.gz') ? body.map((b, i) => (i === 40 ? b ^ 0xff : b)) : undefined));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.badChecksum('dictionary.pack'));
    forgetReleaseIndex();
    serve(r, (url, body) => (url.endsWith('dictionary.pack.gz') ? chunked(body.subarray(0, body.length - 20)) : undefined));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.badChecksum('dictionary.pack'));
    expect(await storedPack('de')).toBeUndefined();
  });

  it('rejects a compressed file that unpacks to more than its size', async () => {
    const r = await release();
    const bigger = await gzip(text(`entry 2 `.repeat(2001)));
    serve(r, (url) => (url.endsWith('dictionary.pack.gz') ? bigger : undefined));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.badChecksum('dictionary.pack'));
  });

  it('takes a file the server already decompressed (Content-Encoding) as it is', async () => {
    const r = await release();
    serve(r, (url) => {
      const path = r.index.languages[0]!.files.find((f) => BASE + f.asset === url)!.path;
      return r.files[path];
    });
    await installPack('de');
    expect(await readStoredFile('de', '2', 'dictionary.pack')).toEqual(r.files['dictionary.pack']);
  });

  it('reports a connection that drops mid-file as offline, and resumes from that file', async () => {
    const r = await release();
    serve(r, (url, body) => {
      if (!url.endsWith('dict.trie.gz')) return undefined;
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            if (sent) return c.error(new TypeError('network error'));
            sent = true;
            c.enqueue(body.slice(0, 30));
          },
        }),
      );
    });
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.offline);
    serve(r);
    await installPack('de');
    expect(requests.filter((u) => u.startsWith(BASE)).map((u) => u.slice(BASE.length))).toEqual(['de--tokenizer--dict.trie.gz']);
    expect((await storedPack('de'))?.version).toBe('2');
  });

  it('still installs from a format 1 index (uncompressed files)', async () => {
    const r = await release('1', 1);
    for (const f of r.index.languages[0]!.files) {
      const path = f.path;
      r.assets.delete(BASE + f.asset);
      f.asset = f.asset.replace(/\.gz$/, '');
      delete f.encoding;
      delete f.downloadSize;
      delete f.downloadSha256;
      r.assets.set(BASE + f.asset, r.files[path]!);
    }
    serve(r);
    await installPack('de');
    expect(await readStoredFile('de', '1', 'tokenizer/dict.trie')).toEqual(r.files['tokenizer/dict.trie']);
  });
});
