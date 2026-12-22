// @vitest-environment jsdom
/**
 * The manga reader (wave 10, W48): names and natural order, picture sizes, zips read entry by entry,
 * importing CBZ, EPUB comics, folders and loose pictures (MANGA-01), Mokuro's two formats (MANGA-14),
 * reading order (MANGA-06), joining lines (MANGA-05), furigana readings (MANGA-04), corrections and
 * undo (MANGA-09), word lists (MANGA-10), spreads and progress (MANGA-07), and the card's crop (MINE-17).
 */
import 'fake-indexeddb/auto';
import type { Entry, Token } from '@mitaii/engine/view';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const { guessName, naturalCompare, naturalSortPaths, cleanTitle } = await import('../lib/manga/names.ts');
const { headerSize, imageSize } = await import('../lib/manga/image-size.ts');
const { readZipDirectory, readZipEntry } = await import('../lib/manga/zip.ts');
const { parseMokuro, parseMokuroHtml, matchMokuroPages, evenLines } = await import('../lib/manga/mokuro.ts');
const { readingOrder } = await import('../lib/manga/order.ts');
const { joinLines, joinBlock, rubySpansOf, lineAt, lineRects, fitFontSize } = await import('../lib/manga/text.ts');
const { correctBlock, restoreBlock, linesOf, splitLine, joinWithNext } = await import('../lib/manga/correct.ts');
const { buildWordList, difficultyOf, mergeWordLists, textFingerprint, worthLearning } = await import('../lib/manga/wordlist.ts');
const { cropAround, cardSize } = await import('../lib/manga/crop.ts');
const { addReadPages, markPagesOnce, spreadsOf, spreadOf, pageChars, clampPage } = await import('../lib/manga/progress.ts');
const { RarError } = await import('../lib/manga/unrar.ts');
const { importManga, planImport, nameOf } = await import('../lib/manga/import.ts');
const store = await import('../lib/manga/store.ts');
const { emptyMangaReading } = await import('../lib/manga/library.ts');
const { rubyReading, entryForReading } = await import('../lib/reader/words.ts');
type MangaBlock = import('../lib/manga/types.ts').MangaBlock;
type MangaPageText = import('../lib/manga/types.ts').MangaPageText;

// ------------------------------------------------------------------ fixtures

/** A PNG header (signature and IHDR) of the given size: enough for the size reader. */
function png(width: number, height: number, tag = 0): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  b[39] = tag;
  return b;
}

/** A JPEG with an APP0 segment before its frame header. */
function jpeg(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0)];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, ...Array(9).fill(0)];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9, ...Array(10).fill(0)]);
}

const block = (box: [number, number, number, number], lines: string[], vertical = true, extra: Partial<MangaBlock> = {}): MangaBlock => ({ box, vertical, fontSize: 20, linesCoords: evenLines(box, lines.length, vertical), lines, ...extra });

const token = (text: string, start: number, extra: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: true, lemma: text, itemKey: text, ...extra });

beforeEach(async () => {
  store.closeMangaDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(store.MANGA_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

// ------------------------------------------------------------------ names

describe('names and natural order (MANGA-01)', () => {
  it('puts 2 before 10, folder by folder', () => {
    expect(['10.jpg', '2.jpg', '1.jpg', 'page 11.jpg'].sort(naturalCompare)).toEqual(['1.jpg', '2.jpg', '10.jpg', 'page 11.jpg']);
    expect(naturalSortPaths(['ch10/1.jpg', 'ch2/10.jpg', 'ch2/9.jpg', 'cover.jpg'], (p) => p)).toEqual(['cover.jpg', 'ch2/9.jpg', 'ch2/10.jpg', 'ch10/1.jpg']);
  });

  it('guesses the series title and the volume number', () => {
    expect(guessName('[Group] Yotsuba&! v03 (2004) [Digital].cbz')).toEqual({ title: 'Yotsuba&!', volume: 3 });
    expect(guessName('よつばと！ 第05巻.zip')).toEqual({ title: 'よつばと！', volume: 5 });
    expect(guessName('Yotsuba Vol. 12.cbz')).toEqual({ title: 'Yotsuba', volume: 12 });
    expect(guessName('Das Boot Band 2.pdf')).toEqual({ title: 'Das Boot', volume: 2 });
    expect(guessName('Yotsuba_07.cbz')).toEqual({ title: 'Yotsuba', volume: 7 });
    expect(guessName('03')).toEqual({ title: '', volume: 3 });
    expect(guessName('Akira (1988).cbz')).toEqual({ title: 'Akira' });
    expect(cleanTitle('[Scans] Some_Title (2020).cbz')).toBe('Some Title');
  });

  it('names a folder volume called by its number after the folder above', () => {
    expect(nameOf({ name: '03', parent: 'Yotsuba', kind: 'folder' })).toEqual({ series: 'Yotsuba', title: '03', number: 3 });
    expect(nameOf({ name: 'vol1', kind: 'folder' }, { title: 'よつばと', volume: 'vol1' })).toEqual({ series: 'よつばと', title: 'vol1', number: 1 });
  });
});

describe('picture sizes from headers', () => {
  it('reads PNG and JPEG sizes without decoding', async () => {
    expect(headerSize(png(800, 1200))).toEqual({ width: 800, height: 1200 });
    expect(headerSize(jpeg(1000, 1500))).toEqual({ width: 1000, height: 1500 });
    expect(await imageSize(new Blob([png(640, 960) as Uint8Array<ArrayBuffer>]))).toEqual({ width: 640, height: 960 });
  });
});

// ------------------------------------------------------------------ zips and importing

const cbz = (files: Zippable) => new File([zipSync(files) as Uint8Array<ArrayBuffer>], 'x.cbz');

describe('zips read one entry at a time', () => {
  it('lists entries and reads stored and deflated ones', async () => {
    const file = new Blob([zipSync({ 'a/1.png': [png(10, 20), { level: 0 }], 'a/2.png': [png(30, 40), { level: 9 }], 'note.txt': strToU8('hello') }) as Uint8Array<ArrayBuffer>]);
    const entries = await readZipDirectory(file);
    expect(entries.map((e) => e.name)).toEqual(['a/1.png', 'a/2.png', 'note.txt']);
    expect(headerSize(new Uint8Array(await (await readZipEntry(file, entries[0]!)).arrayBuffer()))).toEqual({ width: 10, height: 20 });
    expect(headerSize(new Uint8Array(await (await readZipEntry(file, entries[1]!)).arrayBuffer()))).toEqual({ width: 30, height: 40 });
    expect(await (await readZipEntry(file, entries[2]!)).text()).toBe('hello');
  });
});

const MOKURO = {
  version: '0.2.5',
  title: 'テスト',
  title_uuid: 'x',
  volume: 'vol1',
  volume_uuid: 'y',
  pages: [
    { version: '0.2.5', img_width: 1000, img_height: 1500, img_path: 'vol1/002.png', blocks: [{ box: [100, 100, 200, 400], vertical: true, font_size: 30, lines_coords: [[[160, 100], [200, 100], [200, 400], [160, 400]], [[100, 100], [140, 100], [140, 300], [100, 300]]], lines: ['今日は', 'いい天気'] }] },
    { version: '0.2.5', img_width: 1000, img_height: 1500, img_path: 'vol1/001.png', blocks: [] },
  ],
};

describe('importing (MANGA-01, MANGA-14)', () => {
  it('imports a CBZ in natural page order with sizes, and lists it', async () => {
    const file = cbz({ 'vol/10.png': png(100, 150, 10), 'vol/2.png': png(100, 150, 2), 'vol/1.png': png(120, 160, 1), '__MACOSX/._1.png': png(1, 1) });
    const progress: number[] = [];
    const result = await importManga([{ file, path: '[G] Testmanga v02.cbz' }], { lang: 'ja', onProgress: (p) => progress.push(p.page) });
    expect(result.problems).toEqual([]);
    const [volume] = result.volumes;
    expect(volume).toMatchObject({ title: 'Testmanga v02', number: 2, pages: 3, direction: 'rtl', source: 'cbz', lang: 'ja' });
    expect((await store.getSeries(volume!.series))?.title).toBe('Testmanga');
    const sizes = await store.pageSizes(volume!.id);
    expect(sizes.map((s) => s.name)).toEqual(['vol/1.png', 'vol/2.png', 'vol/10.png']);
    expect(sizes[0]).toMatchObject({ width: 120, height: 160 });
    const page = await store.getPage(volume!.id, 2);
    // (fake-indexeddb does not keep Blobs as Blobs: the stored record is checked by its name and size.)
    expect(page).toMatchObject({ name: 'vol/10.png', width: 100, height: 150 });
    expect(progress.at(-1)).toBe(3);
  });

  it('imports an EPUB comic in spine order, with its page direction', async () => {
    const xhtml = (img: string) => strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink"><body><svg><image xlink:href="${img}"/></svg></body></html>`);
    const file = new File([zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>'),
      'OEBPS/c.opf': strToU8('<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>漫画 第3巻</dc:title><dc:language>ja</dc:language></metadata><manifest><item id="p1" href="p/a.xhtml" media-type="application/xhtml+xml"/><item id="p2" href="p/b.xhtml" media-type="application/xhtml+xml"/><item id="i1" href="img/z.png" media-type="image/png"/><item id="i2" href="img/a.png" media-type="image/png"/></manifest><spine page-progression-direction="rtl"><itemref idref="p1"/><itemref idref="p2"/></spine></package>'),
      'OEBPS/p/a.xhtml': xhtml('../img/z.png'),
      'OEBPS/p/b.xhtml': xhtml('../img/a.png'),
      'OEBPS/img/z.png': png(500, 700, 7),
      'OEBPS/img/a.png': png(500, 700, 8),
    }) as Uint8Array<ArrayBuffer>], 'book.epub');
    const result = await importManga([{ file, path: 'book.epub' }], { lang: 'de' });
    const [volume] = result.volumes;
    expect(volume).toMatchObject({ pages: 2, direction: 'rtl', source: 'epub', number: 3 });
    expect((await store.pageSizes(volume!.id)).map((s) => s.name)).toEqual(['OEBPS/img/z.png', 'OEBPS/img/a.png']);
  });

  it('imports loose pictures and a folder in natural order, with Mokuro text matched by path', async () => {
    const pics = ['3.png', '20.png', '1.png'].map((name) => ({ file: new File([png(50, 80) as Uint8Array<ArrayBuffer>], name), path: name }));
    const loose = await importManga(pics, { lang: 'de' });
    expect((await store.pageSizes(loose.volumes[0]!.id)).map((s) => s.name)).toEqual(['1.png', '3.png', '20.png']);
    expect(loose.volumes[0]).toMatchObject({ source: 'images', direction: 'ltr' });

    const folder = [
      { file: new File([png(1000, 1500) as Uint8Array<ArrayBuffer>], '002.png'), path: 'Series/vol1/002.png' },
      { file: new File([png(1000, 1500) as Uint8Array<ArrayBuffer>], '001.png'), path: 'Series/vol1/001.png' },
      { file: new File([JSON.stringify(MOKURO)], 'vol1.mokuro'), path: 'Series/vol1.mokuro' },
    ];
    const plan = planImport(folder);
    expect(plan.plans).toHaveLength(1);
    expect(plan.plans[0]).toMatchObject({ kind: 'folder', name: 'vol1', parent: 'Series' });
    expect(plan.plans[0]!.mokuro?.path).toBe('Series/vol1.mokuro');
    const result = await importManga(folder, { lang: 'ja' });
    const v = result.volumes[0]!;
    expect(v).toMatchObject({ textPages: 2, mokuro: 'vol1', number: 1 });
    expect((await store.getSeries(v.series))?.title).toBe('テスト');
    const text = await store.getText(v.id, 1);
    expect(text?.source).toBe('mokuro');
    expect(text?.engine).toBe('mokuro 0.2.5');
    expect(text?.blocks[0]?.lines).toEqual(['今日は', 'いい天気']);
  });

  it('adds a .mokuro file chosen alone to the volume already in the library', async () => {
    const folder = ['001.png', '002.png'].map((n) => ({ file: new File([png(1000, 1500) as Uint8Array<ArrayBuffer>], n), path: `vol1/${n}` }));
    const first = await importManga(folder, { lang: 'ja' });
    expect(first.volumes[0]!.textPages).toBe(0);
    const later = await importManga([{ file: new File([JSON.stringify(MOKURO)], 'vol1.mokuro'), path: 'vol1.mokuro' }], { lang: 'ja' });
    expect(later.textAdded.map((v) => v.id)).toEqual([first.volumes[0]!.id]);
    expect(later.textAdded[0]!.textPages).toBe(2);
  });

  it('adds the older Mokuro HTML chosen alone; a volume without text becomes Japanese', async () => {
    const folder = ['001.png'].map((n) => ({ file: new File([png(1000, 1500) as Uint8Array<ArrayBuffer>], n), path: `vol2/${n}` }));
    const first = await importManga(folder, { lang: 'de' });
    expect(first.volumes[0]).toMatchObject({ lang: 'de', direction: 'ltr' });
    const html = `<html><head><title>vol2 | mokuro</title></head><body><div id="pagesContainer"><div id="page0" class="page"><div class="pageContainer" style="width:1000; height:1500; background-image:url(&quot;vol2/001.png&quot;)"><div class="textBox" style="left:100; top:200; width:80; height:300; font-size:24px; z-index:11; writing-mode:vertical-rl;"><p>こんにちは</p></div></div></div></div></body></html>`;
    const later = await importManga([{ file: new File([html], 'vol2.html'), path: 'vol2.html' }], { lang: 'de' });
    expect(later.textAdded[0]).toMatchObject({ id: first.volumes[0]!.id, lang: 'ja', direction: 'rtl', textPages: 1 });
    const broken = await importManga([{ file: new File(['<html><body>hi</body></html>'], 'page.html'), path: 'page.html' }], { lang: 'de' });
    expect(broken.problems.map((p) => p.reason)).toEqual(['mokuroBroken']);
  });

  it('says why a broken CBR is refused, and stops cleanly when cancelled', async () => {
    const result = await importManga([{ file: new File(['Rar!'], 'a.cbr'), path: 'a.cbr' }], { lang: 'ja', openRar: async () => { throw new RarError('broken'); } });
    expect(result.problems).toEqual([{ name: 'a.cbr', reason: 'cbrBroken' }]);
    const controller = new AbortController();
    const many = cbz(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`${i}.png`, png(10, 10)])));
    const stopped = await importManga([{ file: many, path: 'big.cbz' }], { lang: 'ja', signal: controller.signal, onProgress: (p) => p.page === 5 && controller.abort() });
    expect(stopped.cancelled).toBe(true);
    expect(await store.listVolumes()).toEqual([]);
    expect(await store.getPage('anything', 0)).toBeUndefined();
  });
});

// ------------------------------------------------------------------ Mokuro

describe("Mokuro's formats (MANGA-14)", () => {
  it('reads a .mokuro file', () => {
    const v = parseMokuro(JSON.stringify(MOKURO));
    expect(v).toMatchObject({ title: 'テスト', volume: 'vol1', version: '0.2.5' });
    expect(v.pages[0]!.path).toBe('vol1/002.png');
    const b = v.pages[0]!.text.blocks[0]!;
    expect(b).toMatchObject({ box: [100, 100, 200, 400], vertical: true, fontSize: 30, lines: ['今日は', 'いい天気'] });
    expect(b.linesCoords[1]).toEqual([[100, 100], [140, 100], [140, 300], [100, 300]]);
    // Matched by path inside the volume, whatever the order of the pages in the file.
    const matched = matchMokuroPages(['001.png', '002.png'], v.pages);
    expect(matched.get(1)?.blocks).toHaveLength(1);
    expect(matched.get(0)?.blocks).toHaveLength(0);
    // Pictures converted to another kind still match by name.
    expect(matchMokuroPages(['x/002.webp'], v.pages).get(0)?.blocks).toHaveLength(1);
  });

  it('reads the older Mokuro HTML page', () => {
    const html = `<html><head><title>vol1 | mokuro</title></head><body><div id="pagesContainer"><div id="page0" class="page"><div class="pageContainer" style="width:1000; height:1500; background-image:url(&quot;vol1/001%20a.jpg&quot;)"><div class="textBox" style="left:100; top:200; width:80; height:300; font-size:24px; z-index:11; writing-mode:vertical-rl;"><p>こんにちは</p><p>世界</p></div><div class="textBox" style="left:500; top:600; width:200; height:50; font-size:20px; z-index:10;"><p>HELLO</p></div></div></div></div></body></html>`;
    const v = parseMokuroHtml(html)!;
    expect(v.pages).toHaveLength(1);
    expect(v.pages[0]!.path).toBe('vol1/001 a.jpg');
    const [a, b] = v.pages[0]!.text.blocks;
    expect(v.pages[0]!.text).toMatchObject({ width: 1000, height: 1500, source: 'mokuro' });
    expect(a).toMatchObject({ box: [100, 200, 180, 500], vertical: true, fontSize: 24, lines: ['こんにちは', '世界'] });
    // Columns made by dividing the box: the first column is the rightmost.
    expect(a!.linesCoords[0]![1]![0]).toBe(180);
    expect(b).toMatchObject({ vertical: false, lines: ['HELLO'] });
    expect(parseMokuroHtml('<html><body><p>no</p></body></html>')).toBeUndefined();
  });
});

// ------------------------------------------------------------------ reading order, lines, furigana

describe('reading order (MANGA-06, MANGA-13)', () => {
  const grid = [block([600, 100, 700, 300], ['a']), block([100, 120, 200, 320], ['b']), block([620, 600, 700, 800], ['c']), block([90, 650, 180, 900], ['d'])];
  it('reads tiers top to bottom, right to left on Japanese pages', () => {
    // Shuffled input; top-right, top-left, bottom-right, bottom-left.
    expect(readingOrder([grid[3]!, grid[1]!, grid[2]!, grid[0]!], 'rtl')).toEqual([3, 1, 2, 0]);
    expect(readingOrder(grid, 'ltr')).toEqual([1, 0, 3, 2]);
  });
  it('keeps a tall bubble in the tier of the short ones beside it', () => {
    const tall = block([700, 100, 780, 700], ['tall']);
    const short1 = block([400, 120, 480, 250], ['s1']);
    const short2 = block([400, 400, 480, 520], ['s2']);
    expect(readingOrder([short1, short2, tall], 'rtl')).toEqual([2, 0, 1]);
  });
});

describe('joining lines (MANGA-05) and furigana (MANGA-04)', () => {
  it('joins Japanese columns without spaces and German lines with them', () => {
    const ja = joinLines(['今日は', ' いい天気 '], 'ja');
    expect(ja.text).toBe('今日はいい天気');
    expect(ja.parts).toEqual([{ line: 0, from: 0, to: 3, start: 0 }, { line: 1, from: 1, to: 5, start: 3 }]);
    expect(lineAt(ja, 4)).toEqual({ line: 1, at: 2 });
    expect(joinLines(['Das ist ein Wort-', 'ende und', 'mehr.'], 'de').text).toBe('Das ist ein Wortende und mehr.');
    expect(joinLines(['Ost-', 'West'], 'de').text).toBe('Ost- West');
    // The learner's correction is what is joined.
    expect(joinBlock({ lines: ['今日わ'], corrected: ['今日は', '晴れ'] }, 'ja').text).toBe('今日は晴れ');
  });

  it("uses a block's furigana to choose a word's reading", () => {
    const b = block([0, 0, 100, 100], ['市場で', '生物を買った'], true, { ruby: [{ line: 1, start: 0, end: 2, reading: 'なまもの' }] });
    const joined = joinBlock(b, 'ja');
    const spans = rubySpansOf(b, joined);
    expect(spans).toEqual([{ start: 3, end: 5, reading: 'なまもの' }]);
    const word = token('生物', 3, { reading: 'せいぶつ', entryIds: [1, 2] });
    expect(rubyReading(word, spans)).toBe('なまもの');
    const entries = [{ id: 1, headword: '生物', reading: 'せいぶつ', senses: [], pos: [] }, { id: 2, headword: '生物', reading: 'なまもの', senses: [], pos: [] }] as unknown as Entry[];
    expect(entryForReading(word, 'なまもの', entries)?.id).toBe(2);
    // A corrected line drops furigana that no longer fit it.
    expect(rubySpansOf({ ...b, corrected: ['市場で', '魚を買った'] }, joinBlock({ ...b, corrected: ['市場で', '魚を買った'] }, 'ja'))).toEqual([]);
  });

  it('lays lines out from their outlines, or evenly for a correction with more lines', () => {
    const b = block([100, 100, 200, 400], ['今日は', 'いい天気']);
    expect(lineRects(b)[0]).toEqual({ x1: 150, y1: 100, x2: 200, y2: 400 });
    expect(lineRects({ ...b, corrected: ['今', '日', 'は'] })).toHaveLength(3);
    expect(fitFontSize({ x1: 0, y1: 0, x2: 40, y2: 300 }, 10, true)).toBe(30);
  });
});

// ------------------------------------------------------------------ corrections

describe('correcting a block (MANGA-09)', () => {
  const page: MangaPageText = { width: 1000, height: 1500, blocks: [block([0, 0, 10, 10], ['今日わ', 'いい天気'])], source: 'ocr' };
  it('stores the correction apart from what was read, and undoes it', () => {
    expect(linesOf('今日は\n\n いい天気 \n')).toEqual(['今日は', 'いい天気']);
    const first = correctBlock(page, 0, ['今日は', 'いい天気']);
    expect(first.changed).toBe(true);
    expect(first.previous).toBeUndefined();
    expect(first.text.blocks[0]).toMatchObject({ lines: ['今日わ', 'いい天気'], corrected: ['今日は', 'いい天気'] });
    const second = correctBlock(first.text, 0, ['今日は']);
    expect(second.previous).toEqual(['今日は', 'いい天気']);
    expect(restoreBlock(second.text, 0, second.previous).blocks[0]!.corrected).toEqual(['今日は', 'いい天気']);
    expect(restoreBlock(second.text, 0, undefined).blocks[0]!.corrected).toBeUndefined();
    // Typing back what was read removes the correction; typing nothing changes nothing.
    expect(correctBlock(first.text, 0, ['今日わ', 'いい天気']).text.blocks[0]!.corrected).toBeUndefined();
    expect(correctBlock(page, 0, []).changed).toBe(false);
  });
  it('splits and joins columns', () => {
    expect(splitLine(['今日はいい天気'], 0, 3)).toEqual(['今日は', 'いい天気']);
    expect(joinWithNext(['今日は', 'いい天気', '！'], 0)).toEqual(['今日はいい天気', '！']);
  });
});

// ------------------------------------------------------------------ word lists

describe('word lists (MANGA-10)', () => {
  const bubbles = [
    { page: 0, block: 0, text: '猫が好き', tokens: [token('猫', 0), token('が', 1, { pos: 'particle' }), token('好き', 2)] },
    { page: 1, block: 2, text: '猫と犬', tokens: [token('猫', 0), token('と', 1, { pos: 'particle' }), token('犬', 2)] },
    { page: 2, block: 0, text: '田中と猫', tokens: [token('田中', 0, { pos: 'name' }), token('と', 2, { pos: 'particle' }), token('猫', 3)] },
  ];
  const list = buildWordList('v1', 'ja', 'f', bubbles, 3, 1);
  it('counts words with a bubble each occurs in, names left out', () => {
    expect(list.words.map((w) => [w.headword, w.count])).toEqual([['猫', 3], ['と', 2], ['が', 1], ['好き', 1], ['犬', 1]]);
    expect(list.words[0]!.first).toEqual({ page: 0, block: 0, sentence: '猫が好き', marks: [[0, 1]] });
    expect(list.tokens).toBe(8);
  });
  it('estimates the difficulty for this learner and ranks the words worth learning', () => {
    // Particles are left out of the words worth learning even when not known.
    const states: Record<string, string> = { が: 'known', 好き: 'known' };
    const stateOf = (k: string) => states[k] as never;
    const d = difficultyOf(list, stateOf);
    expect(d.unknownWords).toBe(3);
    expect(d.coverage).toBeCloseTo(2 / 8);
    expect(d.level).toBe('veryHard');
    expect(worthLearning(list, stateOf).map((w) => w.headword)).toEqual(['猫', '犬']);
    expect(difficultyOf(list, () => 'known').level).toBe('easy');
  });
  it('adds volumes up for the series, and notices a changed text', () => {
    const other = buildWordList('v2', 'ja', 'g', [{ page: 0, block: 0, text: '犬', tokens: [token('犬', 0)] }], 1, 2);
    const series = mergeWordLists([list, other])!;
    expect(series.words.find((w) => w.itemKey === '犬')?.count).toBe(2);
    expect(series.words.find((w) => w.itemKey === '犬')?.volume).toBe('v1');
    const texts = new Map([[0, { width: 1, height: 1, blocks: [block([0, 0, 1, 1], ['猫'])], source: 'ocr' as const }]]);
    const before = textFingerprint(texts, 'ja');
    texts.get(0)!.blocks[0]!.corrected = ['犬'];
    expect(textFingerprint(texts, 'ja')).not.toBe(before);
  });
});

// ------------------------------------------------------------------ the card's picture

describe("the card's crop (MINE-17)", () => {
  it('takes the panel around the bubble, inside the page', () => {
    const page = { width: 1000, height: 1500 };
    const c = cropAround({ x1: 600, y1: 100, x2: 700, y2: 400 }, page);
    // 1.5 bubbles of margin each way: 400 × 1200, kept no thinner than 1:2 (600 × 1200), moved inside the page.
    expect(c).toEqual({ x: 350, y: 0, width: 600, height: 1200 });
    const corner = cropAround({ x1: 950, y1: 1450, x2: 990, y2: 1490 }, page);
    expect(corner.x + corner.width).toBeLessThanOrEqual(1000);
    expect(corner.y + corner.height).toBeLessThanOrEqual(1500);
    expect(corner.width).toBeGreaterThanOrEqual(250);
    expect(cardSize({ x: 0, y: 0, width: 1440, height: 720 })).toEqual({ width: 720, height: 360, scale: 0.5 });
  });
});

// ------------------------------------------------------------------ spreads and progress

describe('spreads and progress (MANGA-07)', () => {
  const sizes = Array.from({ length: 6 }, () => ({ width: 100, height: 150 }));
  it('pairs facing pages, the cover alone or not, a wide page alone', () => {
    expect(spreadsOf(sizes, true)).toEqual([[0], [1, 2], [3, 4], [5]]);
    expect(spreadsOf(sizes, false)).toEqual([[0, 1], [2, 3], [4, 5]]);
    const wide = sizes.map((s, i) => (i === 2 ? { width: 300, height: 150 } : s));
    expect(spreadsOf(wide, true)).toEqual([[0], [1], [2], [3, 4], [5]]);
    expect(spreadOf(spreadsOf(sizes, true), 4)).toBe(2);
    expect(clampPage(99, 6)).toBe(5);
  });
  it('counts pages turned past once, with their characters, and marks pages once', () => {
    const text: MangaPageText = { width: 1, height: 1, blocks: [block([0, 0, 1, 1], ['今日は', 'いい 天気'])], source: 'ocr' };
    expect(pageChars(text)).toBe(7);
    let s = emptyMangaReading('v');
    s = addReadPages(s, [0, 1], (p) => (p === 1 ? 7 : 0)).state;
    expect(s).toMatchObject({ read: [0, 1], readChars: 7 });
    expect(addReadPages(s, [1], () => 7).chars).toBe(0);
    const marked = markPagesOnce(s, [1, 2], 12);
    expect(marked.fresh).toEqual([1, 2]);
    expect(markPagesOnce(marked.state, [2], 3).fresh).toEqual([]);
  });
});

// ------------------------------------------------------------------ a volume's word list, stored

describe('word list of a stored volume (MANGA-10, MANGA-04, MANGA-05)', () => {
  it('joins each bubble, reads furigana, keeps the list until the text changes', async () => {
    const { wordListOf, bubblesOf } = await import('../lib/manga/volume-words.ts');
    const v = { id: 'vol', lang: 'ja', pages: 2, direction: 'rtl' as const };
    // Page 0: two bubbles side by side (right one first), page 1: one bubble with furigana over 生物.
    await store.putText('vol', 0, { width: 1000, height: 1000, blocks: [block([100, 100, 200, 300], ['あの']), block([600, 100, 700, 300], ['今日', 'は'])], source: 'mokuro' });
    await store.putText('vol', 1, { width: 1000, height: 1000, blocks: [block([100, 100, 200, 300], ['生物だ'], true, { ruby: [{ line: 0, start: 0, end: 2, reading: 'なまもの' }] })], source: 'mokuro' });
    const texts = await store.textsOf('vol');
    expect(bubblesOf(texts, 'ja', 'rtl').map((b) => [b.page, b.block, b.text])).toEqual([
      [0, 1, '今日は'],
      [0, 0, 'あの'],
      [1, 0, '生物だ'],
    ]);
    const seen: string[][] = [];
    const analyze = async (_lang: string, lines: string[]) => {
      seen.push(lines);
      return {
        lines: lines.map((l) => (l === '今日は' ? [token('今日', 0, { reading: 'きょう' }), token('は', 2, { pos: 'particle' })] : l === '生物だ' ? [token('生物', 0, { reading: 'せいぶつ', itemKey: '生物|せいぶつ', entryIds: [1, 2] }), token('だ', 2)] : [token('あの', 0)])),
        states: {},
      } as unknown as import('../lib/protocol.ts').AnalyzeResult;
    };
    const entries = async () => [
      { id: 1, headword: '生物', reading: 'せいぶつ', pos: ['noun'], senses: [] },
      { id: 2, headword: '生物', reading: 'なまもの', pos: ['noun'], senses: [] },
    ] as unknown as Entry[];
    const list = await wordListOf(v, { analyze, entries });
    expect(seen).toHaveLength(1);
    expect(list.pages).toBe(2);
    const raw = list.words.find((w) => w.headword === '生物');
    expect(raw).toMatchObject({ reading: 'なまもの', entryId: 2, first: { page: 1, block: 0, sentence: '生物だ', marks: [[0, 2]] } });
    expect(list.words.find((w) => w.headword === '今日')?.first).toMatchObject({ page: 0, block: 1 });
    // Unchanged text: the stored list, no analysis.
    await wordListOf(v, { analyze, entries });
    expect(seen).toHaveLength(1);
    // A correction changes the fingerprint: made again.
    await store.updateText('vol', 0, (t) => correctBlock(t, 0, ['その']).text);
    await wordListOf(v, { analyze, entries });
    expect(seen).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ corrections reach the cards

describe('cards from a corrected bubble (MANGA-09)', () => {
  it('replaces the sentence of scenes from that bubble only, keeping the word marked', async () => {
    const { fixedCards, sceneFromBubble } = await import('../lib/manga/handler.ts');
    const scene = (id: string, url: string, sentence: string, marks: [number, number][]) => ({ id, sentence, marks, hasFrame: true, source: { site: 'manga' as const, id: 'vol', title: 'Vol', url, startMs: 0, endMs: 0 } });
    const here = 'chrome-extension://x/manga.html?v=vol&p=3&b=1';
    const card = { id: 'c1', lang: 'ja', kind: 'word', itemKey: '天気', headword: '天気', scenes: [scene('s1', here, 'いい天汽だ', [[2, 4]]), scene('s2', 'chrome-extension://x/manga.html?v=vol&p=3&b=2', '天気', [[0, 2]])], created: 0, status: 'new', due: 0 } as unknown as import('../lib/cards.ts').Card;
    expect(sceneFromBubble(card.scenes[0]!, 'vol', 3, 1)).toBe(true);
    expect(sceneFromBubble(card.scenes[1]!, 'vol', 3, 1)).toBe(false);
    const [fixed] = fixedCards([card], 'vol', 3, 1, 'いい天気だね');
    expect(fixed!.scenes[0]).toMatchObject({ sentence: 'いい天気だね' });
    expect(fixed!.scenes[1]).toBe(card.scenes[1]);
    expect(fixedCards([card], 'vol', 3, 1, 'いい天汽だ')).toEqual([]);
    expect(fixedCards([card], 'other', 3, 1, 'x')).toEqual([]);
  });
});

// ------------------------------------------------------------------ backups

describe('backups of the manga library', () => {
  it('carry text, places and word lists, not pictures; a volume restored without them asks for its files', async () => {
    const files = [
      { file: new File([png(100, 150, 1) as Uint8Array<ArrayBuffer>], '01.png', { type: 'image/png' }), path: 'Yotsuba 1/01.png' },
      { file: new File([png(100, 150, 2) as Uint8Array<ArrayBuffer>], '02.png', { type: 'image/png' }), path: 'Yotsuba 1/02.png' },
    ];
    const { volumes } = await importManga(files, { lang: 'ja' });
    const id = volumes[0]!.id;
    await store.putText(id, 1, { width: 100, height: 150, blocks: [block([10, 10, 30, 60], ['よし'])], source: 'ocr' });
    await store.updateMangaReading(id, (s) => ({ ...s, page: 1, read: [0] }));
    const backup = await store.dumpManga();
    expect(JSON.stringify(backup)).not.toContain('blob');
    expect(backup).toMatchObject({ format: 'mitaii-manga', volumes: [{ id }], texts: [{ volume: id, index: 1 }], reading: [{ id, page: 1 }] });

    // Another browser: nothing there.
    store.closeMangaDb();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(store.MANGA_DB);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
    expect(await store.restoreManga(backup)).toEqual({ volumes: 1, texts: 1 });
    expect(await store.getVolume(id)).toMatchObject({ missing: true });
    expect((await store.loadMangaReading(id)).page).toBe(1);
    // Adding the files again fills the same volume, text kept.
    const again = await importManga(files, { lang: 'ja' });
    expect(again.volumes[0]!.id).toBe(id);
    expect(await store.getVolume(id)).not.toHaveProperty('missing');
    expect((await store.getText(id, 1))?.blocks[0]?.lines).toEqual(['よし']);
    expect(await store.listVolumes()).toHaveLength(1);
  });
});
