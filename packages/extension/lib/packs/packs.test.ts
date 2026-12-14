import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { PACK_INDEX_URL, PACK_ORIGINS } = await import('./config.ts');
const { forgetReleaseIndex, installGlosses, installPack, installProgress, requestPackAccess, sha256Hex, PACK_TEXT } = await import('./download.ts');
const { closePackStore, readStoredFile, removePack, storedPack, storedPacks, PACKS_DB } = await import('./store.ts');
import type { ReleaseIndex } from './types.ts';

const text = (s: string) => new TextEncoder().encode(s);
const BASE = 'https://github.com/o/r/releases/download/packs-1/';

/** A release with a German pack of three files and two gloss files. */
async function release(version = '2026-12-14+aaaa', contents: Record<string, string> = {}) {
  const files: Record<string, Uint8Array> = {
    'dictionary.json': text(JSON.stringify({ lang: 'de', version })),
    'dictionary.pack': text(`pack ${version} `.repeat(500)),
    'tokenizer/dict.trie': text('trie'),
    'glosses-fr.pack': text('fr glosses'),
    'glosses-de.pack': text('de definitions'),
    ...Object.fromEntries(Object.entries(contents).map(([k, v]) => [k, text(v)])),
  };
  const index: ReleaseIndex = {
    format: 1,
    created: '2026-12-14',
    base: BASE,
    languages: [
      {
        lang: 'de',
        version,
        size: 0,
        files: await Promise.all(
          Object.entries(files).map(async ([path, bytes]) => ({
            path,
            asset: `de--${path.replace('/', '--')}`,
            size: bytes.length,
            sha256: await sha256Hex(bytes),
            ...(path.startsWith('glosses-') ? { glossLang: path.slice(8, 10) } : {}),
          })),
        ),
      },
    ],
  };
  const assets = new Map(index.languages[0]!.files.map((f) => [BASE + f.asset, files[f.path]!]));
  return { index, assets, files };
}

let requests: string[] = [];

function serve(r: Awaited<ReturnType<typeof release>>, tamper?: (url: string, body: Uint8Array) => Uint8Array) {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      requests.push(url);
      if (url === PACK_INDEX_URL) return new Response(JSON.stringify(r.index));
      const body = r.assets.get(url);
      if (!body) return new Response('missing', { status: 404 });
      return new Response((tamper ? tamper(url, body) : body) as Uint8Array<ArrayBuffer>);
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

describe('installing a pack', () => {
  it('downloads, verifies and stores the files, with only the gloss files asked for', async () => {
    const r = await release();
    serve(r);
    await installPack('de', ['fr']);
    const stored = await storedPack('de');
    expect(stored).toMatchObject({ lang: 'de', version: '2026-12-14+aaaa', files: ['dictionary.json', 'dictionary.pack', 'tokenizer/dict.trie'], glossLangs: ['fr'] });
    expect(new TextDecoder().decode(await readStoredFile('de', stored!.version, 'tokenizer/dict.trie'))).toBe('trie');
    expect(await readStoredFile('de', stored!.version, 'glosses-fr.pack')).toEqual(r.files['glosses-fr.pack']);
    expect(await readStoredFile('de', stored!.version, 'glosses-de.pack')).toBeUndefined();
    expect(requests.some((u) => u.endsWith('de--glosses-de.pack'))).toBe(false);
    expect(installProgress('de').state).toBe('idle');
  });

  it('rejects a damaged file and keeps nothing in use', async () => {
    const r = await release();
    serve(r, (url, body) => (url.endsWith('dictionary.pack') ? body.map((b, i) => (i === 3 ? b ^ 1 : b)) : body));
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.badChecksum('dictionary.pack'));
    expect(await storedPack('de')).toBeUndefined();
    expect(installProgress('de')).toMatchObject({ state: 'failed', error: PACK_TEXT.badChecksum('dictionary.pack') });
  });

  it('resumes: files already stored for the version are not fetched again', async () => {
    const r = await release();
    serve(r, (url, body) => (url.endsWith('dict.trie') ? text('xxxx') : body));
    await expect(installPack('de')).rejects.toThrow();
    serve(r);
    await installPack('de');
    expect(requests.filter((u) => u.startsWith(BASE)).map((u) => u.slice(BASE.length))).toEqual(['de--tokenizer--dict.trie']);
    expect((await storedPack('de'))?.version).toBe('2026-12-14+aaaa');
  });

  it('replaces an older version and removes its files', async () => {
    serve(await release('1'));
    await installPack('de');
    serve(await release('2'));
    forgetReleaseIndex();
    await installPack('de');
    expect((await storedPack('de'))?.version).toBe('2');
    expect(await readStoredFile('de', '1', 'dictionary.pack')).toBeUndefined();
    expect(await readStoredFile('de', '2', 'dictionary.pack')).toBeDefined();
  });

  it('adds a gloss language to an installed pack', async () => {
    const r = await release();
    serve(r);
    await installPack('de');
    expect(await installGlosses('de', 'de')).toBe(true);
    expect((await storedPack('de'))?.glossLangs).toEqual(['de']);
    expect(await readStoredFile('de', '2026-12-14+aaaa', 'glosses-de.pack')).toEqual(r.files['glosses-de.pack']);
    expect(await installGlosses('de', 'xx')).toBe(false);
    expect(await installGlosses('ja', 'de')).toBe(false);
  });

  it('runs one download per language at a time', async () => {
    serve(await release());
    const [a, b] = [installPack('de'), installPack('de')];
    expect(a).toBe(b);
    await a;
    expect(requests.filter((u) => u.endsWith('dictionary.pack'))).toHaveLength(1);
  });

  it('asks for access to the release host instead of failing silently', async () => {
    fake.current.granted.clear();
    serve(await release());
    await expect(installPack('de')).rejects.toThrow(PACK_TEXT.noHost);
    expect(installProgress('de').state).toBe('needs-permission');
    expect(requests).toEqual([]);
    expect(await requestPackAccess()).toBe(true);
    await installPack('de');
    expect(await storedPack('de')).toBeDefined();
  });

  it('says so when the release has no pack for the language', async () => {
    serve(await release());
    await expect(installPack('fi')).rejects.toThrow(PACK_TEXT.notPublished('fi'));
  });

  it('removes a pack and its files', async () => {
    serve(await release());
    await installPack('de');
    await removePack('de');
    expect(await storedPacks()).toEqual([]);
    expect(await readStoredFile('de', '2026-12-14+aaaa', 'dictionary.pack')).toBeUndefined();
  });
});
