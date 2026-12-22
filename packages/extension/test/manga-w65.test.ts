// @vitest-environment node
/**
 * W65 (wave 12): CBR, CB7 and CBT volumes unpacked by libarchive (MANGA-15). The archives in
 * fixtures/cbr hold the same five small files (three PNG pages, a JPEG with a Japanese name, a text),
 * made with RAR 6.24, 7-Zip and bsdtar.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import create from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const store = await import('../lib/manga/store.ts');
const { importManga } = await import('../lib/manga/import.ts');
const { RarFile, peekRar, archiveKind } = await import('../lib/manga/unrar.ts');
const { openRar } = await import('../lib/manga/open-rar.ts');
type RarPort = import('../lib/manga/open-rar.ts').RarPort;
type RarReply = import('../lib/manga/open-rar.ts').RarReply;

// (vitest gives the package a file: address it cannot fetch: the module is handed over ready)
const wasmBinary = readFileSync('node_modules/libarchive.js/src/webworker/wasm-gen/libarchive.wasm');
const make = ((options: Record<string, unknown>) => create({ ...options, wasmBinary })) as typeof create;
const fixture = (name: string) => new File([readFileSync(`test/fixtures/cbr/${name}`)], name);
const md5 = (b: Uint8Array) => createHash('md5').update(b).digest('hex');

/** The real decoder behind the real client, without a Worker. */
const port = (): RarPort => {
  let listener: (event: { data?: RarReply }) => void = () => {};
  let rar: Awaited<ReturnType<typeof RarFile.open>> | undefined;
  return {
    addEventListener: (type, l) => void (type === 'message' && (listener = l)),
    terminate: () => rar?.close(),
    postMessage(request) {
      void (async () => {
        if (request.type === 'open') {
          rar = await RarFile.open(request.file, make);
          listener({ data: { id: request.id, entries: rar.entries } });
        } else listener({ data: { id: request.id, bytes: rar!.read(request.order) } });
      })().catch((e) => listener({ data: { id: request.id, problem: e.reason ?? 'broken', detail: e.detail ?? String(e) } }));
    },
  };
};
const options = { lang: 'ja', openRar: (file: Blob) => openRar(file, port) };

beforeEach(async () => {
  store.closeMangaDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(store.MANGA_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe('CBR, CB7 and CBT volumes (MANGA-15)', () => {
  it('unpacks RAR 4 and 5 (stored, compressed, solid), 7z and tar to the same files', async () => {
    const seen = new Set<string>();
    for (const name of ['rar4-stored.cbr', 'rar4-packed.cbr', 'rar5-stored.cbr', 'rar5-solid-small.cbr', 'packed.cb7', 'plain.cbt']) {
      const rar = await RarFile.open(fixture(name), make);
      const files = rar.entries.map((e) => `${e.name} ${md5(rar.read(e.order))}`).sort();
      expect(files, name).toHaveLength(5);
      expect(files.some((f) => f.startsWith('ch2/ページ1.jpg '))).toBe(true);
      // reading an earlier one again starts over and gives the same
      const first = rar.entries[0]!;
      expect(files).toContain(`${first.name} ${md5(rar.read(first.order))}`);
      rar.close();
      seen.add(files.join('\n'));
    }
    expect(seen.size).toBe(1);
  });

  it('knows locked and split archives from their headers', async () => {
    for (const name of ['rar4-locked.cbr', 'rar4-locked-names.cbr', 'rar5-locked.cbr', 'rar5-locked-names.cbr']) await expect(RarFile.open(fixture(name), make), name).rejects.toMatchObject({ reason: 'locked' });
    expect(await peekRar(fixture('rar5-stored.cbr'))).toBeUndefined();
    const volume = new Uint8Array(await fixture('rar4-stored.cbr').arrayBuffer());
    volume[10]! |= 1;
    expect(await peekRar(new Blob([volume]))).toBe('parts');
    expect(archiveKind(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe('zip');
  });

  it('imports the pages in natural order whatever order the archive has', async () => {
    const result = await importManga([{ file: fixture('rar5-solid-small.cbr'), path: 'Umi v02.cbr' }], options);
    expect(result.problems).toEqual([]);
    expect(result.volumes[0]).toMatchObject({ source: 'cbr', pages: 4, number: 2 });
    const pages = await Promise.all([0, 1, 2, 3].map((i) => store.getPage(result.volumes[0]!.id, i)));
    expect(pages.map((p) => [p!.name, p!.width])).toEqual([['ch1/1.png', 101], ['ch1/2.png', 102], ['ch1/10.png', 110], ['ch2/ページ1.jpg', 90]]);
  });

  it('goes by what the file is, not by its name', async () => {
    const png = new Uint8Array(await fixture('rar4-stored.cbr').arrayBuffer());
    const zip = new File([zipSync({ '1.png': strToU8('x'.repeat(40)) }) as Uint8Array<ArrayBuffer>], 'a.cbr');
    const asZip = await importManga([{ file: zip, path: 'renamed.cbr' }], { lang: 'ja', openRar: async () => Promise.reject(new Error('not asked')) });
    expect(asZip.volumes).toHaveLength(1);
    const asRar = await importManga([{ file: new File([png], 'b.cbz'), path: 'other.cbz' }], options);
    expect(asRar.volumes[0]?.pages).toBe(4);
  });

  it('says why a file cannot be opened, and goes on with the others', async () => {
    const cut = new File([(await fixture('rar4-stored.cbr').arrayBuffer()).slice(0, 700)], 'cut.cbr');
    const result = await importManga(
      [
        { file: fixture('rar5-locked.cbr'), path: 'locked.cbr' },
        { file: cut, path: 'cut.cbr' },
        { file: new File(['nothing like it'], 'odd.cbr'), path: 'odd.cbr' },
        { file: fixture('rar4-packed.cbr'), path: 'good.cbr' },
      ],
      options,
    );
    expect(result.problems.map((p) => [p.name, p.reason])).toEqual([['locked.cbr', 'cbrLocked'], ['cut.cbr', 'cbrBroken'], ['odd.cbr', 'cbrBroken']]);
    expect(result.volumes).toHaveLength(1);
    expect(await store.listVolumes()).toHaveLength(1);
  });
});
