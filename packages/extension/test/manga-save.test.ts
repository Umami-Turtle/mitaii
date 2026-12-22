/** W65 (MANGA-20): the library saved as CBZ and .mokuro files, and read back with nothing lost. */
import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const store = await import('../lib/manga/store.ts');
const { importManga, planImport } = await import('../lib/manga/import.ts');
const { crc32, pageNames, planSave, safeName, saveAsDownloads, saveToFolder, savedVolume, storedZip, zipSize } = await import('../lib/manga/save.ts');
const { evenLines, parseMokuro } = await import('../lib/manga/mokuro.ts');
type MangaPageText = import('../lib/manga/types.ts').MangaPageText;

const png = (width: number, tag: number): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(40 + tag * 7);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, 1500);
  b[39] = tag;
  return b;
};

const TEXT: MangaPageText = {
  width: 1000,
  height: 1500,
  source: 'ocr',
  engine: 'ppocr-v6-small',
  at: 1_800_000_000_000,
  sideText: true,
  blocks: [
    { box: [100, 50, 180, 400], vertical: true, fontSize: 32, lines: ['強い男', 'だ'], linesCoords: evenLines([100, 50, 180, 400], 2, true), ruby: [{ line: 0, start: 0, end: 1, reading: 'つよ' }], corrected: ['強い女', 'だ'], confidence: 0.7 },
    { box: [500, 900, 700, 990], vertical: false, fontSize: 60, lines: ['ドン'], linesCoords: evenLines([500, 900, 700, 990], 1, false), side: true, confidence: 0.3 },
  ],
};

async function shelf() {
  const series = await store.seriesFor('Leuchtturm: Teil A/B');
  const other = await store.seriesFor('灯台');
  const volumes = [
    { id: 'mvolume1', series: series.id, title: '01', number: 1, lang: 'ja', direction: 'rtl' as const, source: 'epub' as const, pages: 3, bytes: 0, textPages: 0, created: 1_700_000_000_000, opened: 1_750_000_000_000, mokuro: 'vol1' },
    { id: 'mvolume2', series: other.id, title: '01', lang: 'zh-Hant', direction: 'ltr' as const, source: 'folder' as const, pages: 2, bytes: 0, textPages: 0, created: 1_700_000_100_000, opened: 1_750_000_100_000, document: true, screenshots: true },
  ];
  for (const v of volumes) await store.putVolume(v);
  // an EPUB's pages follow its spine, not their names
  for (const [i, name] of ['images/cover.png', 'images/b.png', 'images/a.png'].entries()) await store.putPage({ volume: 'mvolume1', index: i, name, blob: new Blob([png(1000 + i, i)], { type: 'image/png' }), width: 1000 + i, height: 1500 });
  for (const [i, name] of ['ch1/2.png', 'ch1/10.png'].entries()) await store.putPage({ volume: 'mvolume2', index: i, name, blob: new Blob([png(900 + i, 5 + i)], { type: 'image/png' }), width: 900 + i, height: 1500 });
  await store.putText('mvolume1', 0, TEXT);
  await store.putText('mvolume1', 2, { ...TEXT, blocks: [], sideText: undefined } as MangaPageText);
  await store.putText('mvolume2', 1, { ...TEXT, source: 'mokuro', engine: 'mokuro 0.2.1' });
  await store.updateMangaReading('mvolume1', (s) => ({ ...s, page: 2, view: 'spread', fit: 'width', coverAlone: false, read: [0, 1], readChars: 1234, marked: [0], markedWords: 9 }));
}

const dump = async () => {
  const series = new Map((await store.listSeries()).map((s) => [s.id, s.title]));
  const out = [];
  for (const v of (await store.listVolumes()).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const pages = [];
    for (let i = 0; i < v.pages; i++) {
      const p = (await store.getPage(v.id, i))!;
      pages.push({ width: p.width, height: p.height, bytes: [...new Uint8Array(await p.blob.arrayBuffer())].join() });
    }
    // (an absent field and an undefined one are the same)
    out.push(JSON.parse(JSON.stringify({ ...v, bytes: 0, series: series.get(v.series), pages, count: v.pages, texts: [...(await store.textsOf(v.id))], reading: await store.loadMangaReading(v.id) })));
  }
  return out;
};

const empty = async () => {
  store.closeMangaDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(store.MANGA_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
};
beforeEach(empty);

/** A folder of the File System Access API, in memory. */
function folder(files: Map<string, Blob>, path = ''): FileSystemDirectoryHandle {
  return {
    getDirectoryHandle: async (name: string) => folder(files, `${path}${name}/`),
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      const full = path + name;
      if (!options?.create && !files.has(full)) throw new DOMException('gone', 'NotFoundError');
      return {
        getFile: async () => files.get(full)!,
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return new WritableStream<Uint8Array<ArrayBuffer>>({ write: (c) => void chunks.push(c.slice()), close: () => void files.set(full, new Blob(chunks)) });
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('a zip of stored files', () => {
  it('is one any program opens, of the size said before', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const files = ['a.txt', 'ページ/ü.txt'].map((name, i) => ({ name, size: 5 + i, blob: async () => new Blob(['x'.repeat(5 + i)]) }));
    const zip = await storedZip(files, new Date(2026, 11, 22, 10, 30));
    expect(zip.size).toBe(zipSize(files));
    const read = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.fromEntries(Object.entries(read).map(([n, b]) => [n, new TextDecoder().decode(b)]))).toEqual({ 'a.txt': 'xxxxx', 'ページ/ü.txt': 'xxxxxx' });
    await expect(storedZip([{ name: 'a', size: 5e9, blob: async () => new Blob() }], new Date())).rejects.toThrow('tooBig');
  });

  it('gives files names every system takes, in reading order', () => {
    expect(safeName('Re: Zero / 1?')).toBe('Re_ Zero _ 1_');
    expect(safeName('con')).toBe('_con');
    expect(safeName('...')).toBe('_');
    expect(pageNames([{ name: 'a/1.jpg', type: 'image/jpeg' }, { name: 'a/10.jpg', type: 'image/jpeg' }])).toEqual(['a/1.jpg', 'a/10.jpg']);
    expect(pageNames([{ name: 'b.jpg', type: 'image/jpeg' }, { name: 'a.png', type: 'image/png' }])).toEqual(['0001.jpg', '0002.png']);
    expect(pageNames([{ name: '../../x.jpg', type: 'image/jpeg' }, { name: '../y.jpg', type: 'image/jpeg' }])).toEqual(['x.jpg', 'y.jpg']);
  });
});

describe('saving the library (MANGA-20)', () => {
  it('into a folder and back: pictures, text, corrections, readings, settings and progress', async () => {
    await shelf();
    const before = await dump();
    const files = new Map<string, Blob>();
    const pages: string[] = [];
    expect(await saveToFolder(folder(files), { onProgress: (p) => pages.push(`${p.volume}/${p.volumes} ${p.page}/${p.pages}`) })).toEqual({ saved: 2, same: 0, problems: [], cancelled: false });
    expect([...files.keys()].sort()).toEqual(['Leuchtturm_ Teil A_B/01.cbz', 'Leuchtturm_ Teil A_B/01.mokuro', '灯台/01.cbz', '灯台/01.mokuro']);
    expect(pages).toContain('1/2 3/3');
    // what Mokuro's own readers look for
    const plain = JSON.parse(await files.get('灯台/01.mokuro')!.text());
    expect(plain).toMatchObject({ title: '灯台', volume: '01', pages: [{ img_path: 'ch1/2.png', blocks: [] }, { img_width: 1000, img_path: 'ch1/10.png', blocks: [{ box: [100, 50, 180, 400], vertical: true, font_size: 32, lines: ['強い男', 'だ'] }, {}] }] });
    // saved again: only the text is written
    expect(await saveToFolder(folder(files))).toMatchObject({ saved: 0, same: 2 });

    await empty();
    const chosen = [...files].map(([path, file]) => ({ path: `Manga/${path}`, file }));
    const result = await importManga(chosen, { lang: 'de' });
    expect(result.problems).toEqual([]);
    expect(await dump()).toEqual(before);

    // imported once more into the full library: no copies, and what was changed since stays
    await store.updateText('mvolume1', 0, (t) => ({ ...t, blocks: t.blocks.map((b) => ({ ...b, corrected: ['neu'] })) }));
    await importManga(chosen, { lang: 'de' });
    expect(await store.listVolumes()).toHaveLength(2);
    expect((await store.getText('mvolume1', 0))!.blocks[0]!.corrected).toEqual(['neu']);
  });

  it('as downloads, each with its text inside, comes back the same', async () => {
    await shelf();
    const before = await dump();
    const files: { path: string; file: Blob }[] = [];
    await saveAsDownloads(await planSave(), async (file, path) => void files.push({ path, file }));
    expect(files.map((f) => f.path)).toEqual(['Leuchtturm_ Teil A_B - 01.cbz', '灯台 - 01.cbz']);
    await empty();
    await importManga(files, { lang: 'de' });
    expect(await dump()).toEqual(before);
  });

  it('stops when asked, and keeps what was saved', async () => {
    await shelf();
    const files = new Map<string, Blob>();
    const stop = new AbortController();
    const result = await saveToFolder(folder(files), { signal: stop.signal, onProgress: (p) => p.volume === 2 && stop.abort() });
    expect(result).toMatchObject({ saved: 1, cancelled: true });
    expect([...files.keys()]).toEqual(['Leuchtturm_ Teil A_B/01.cbz', 'Leuchtturm_ Teil A_B/01.mokuro']);
  });

  it('takes only sound values from a file', () => {
    expect(savedVolume({ format: 1, id: '../x', series: 'a', title: 'b', lang: 'ja' }, 3)).toBeUndefined();
    expect(savedVolume({ format: 1, id: 'mabcdef', series: 'a', title: 'b', lang: 'ja', direction: 'up', reading: { page: 99, read: [0, 7, 'x', 2, 2], view: 'odd', readChars: -4 } }, 3)).toMatchObject({ direction: 'ltr', reading: { page: 2, read: [0, 2], view: 'single', readChars: 0 } });
    const own = parseMokuro(JSON.stringify({ version: '0.2.1', pages: [{ img_width: 1, img_height: 1, img_path: 'a.jpg', blocks: [{ box: [0, 0, 9, 9], lines: ['猫'], ruby: [{ line: 0, start: 0, end: 5, reading: 'ねこ' }], confidence: 7, corrected: [] }] }] }));
    expect(own.pages[0]!.text.blocks[0]).not.toHaveProperty('ruby');
    expect(own.pages[0]!.text.blocks[0]).not.toHaveProperty('confidence');
    const two = ['A/01.cbz', 'B/01.cbz', 'B/01.mokuro', 'A/01.mokuro'].map((path) => ({ path, file: new Blob([path]) }));
    expect(planImport(two).plans.map((p) => [p.folder, p.mokuro?.path])).toEqual([['A', 'A/01.mokuro'], ['B', 'B/01.mokuro']]);
  });
});
