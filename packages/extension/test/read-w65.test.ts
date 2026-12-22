// @vitest-environment jsdom
/**
 * W65 (wave 12): books of page pictures in the reader (READ-24), the language of a scan, pictures read
 * inside a chapter, screenshots pasted on the manga page (OCR-08).
 */
import 'fake-indexeddb/auto';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const { fromEpub, onlyPictures, ReaderImportError } = await import('../lib/reader/import.ts');
const { describeScan, openScan, titleLanguage } = await import('../lib/manga/scanned.ts');
const { otherLanguage } = await import('../lib/manga/languages.ts');
const { addScreenshots, looksLikeScreenshot, moveScreenshot, picturesIn } = await import('../lib/manga/screenshot.ts');
const { paragraphsOf, picturesOf, readPictureChapter } = await import('../lib/reader/picture-chapter.ts');
const manga = await import('../lib/manga/store.ts');
const reader = await import('../lib/reader/store.ts');
const { importManga } = await import('../lib/manga/import.ts');
type MangaPageText = import('../lib/manga/types.ts').MangaPageText;

function png(width: number, height: number, tag = 0): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  b[39] = tag;
  return b;
}

/** An EPUB: each page a picture (`img` or SVG) or a paragraph. */
function epub(pages: ({ picture: number; svg?: boolean } | { text: string })[], head = '<dc:title>Das alte Haus</dc:title><dc:language>de</dc:language>'): Uint8Array {
  const files: Zippable = {
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
  };
  const items: string[] = [];
  pages.forEach((p, i) => {
    items.push(`<item id="p${i}" href="p${i}.xhtml" media-type="application/xhtml+xml"/>`);
    let body: string;
    if ('text' in p) body = `<p>${p.text}</p>`;
    else {
      items.push(`<item id="i${i}" href="i${i}.png" media-type="image/png"/>`);
      files[`OPS/i${i}.png`] = [png(600, 900, p.picture), { level: 0 }];
      body = p.svg ? `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="i${i}.png"/></svg>` : `<div><img src="i${i}.png" alt=""/></div>`;
    }
    files[`OPS/p${i}.xhtml`] = strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`);
  });
  files['OPS/book.opf'] = strToU8(`<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>${head}</metadata><manifest>${items.join('')}</manifest><spine>${pages.map((_, i) => `<itemref idref="p${i}"/>`).join('')}</spine></package>`);
  return zipSync(files);
}
const file = (bytes: Uint8Array, name: string) => new File([bytes as Uint8Array<ArrayBuffer>], name);
const text = (blocks: { lines: string[]; side?: boolean }[]): MangaPageText => ({ width: 100, height: 100, source: 'ocr', blocks: blocks.map((b) => ({ box: [0, 0, 1, 1], vertical: false, fontSize: 10, linesCoords: [], ...b })) });
const reasonOf = (make: () => unknown) => {
  try {
    make();
  } catch (error) {
    return error instanceof ReaderImportError ? error.reason : String(error);
  }
  return 'opened';
};

describe('a book of page pictures (READ-24)', () => {
  it('is told from a book with text and from one with a few pictures', () => {
    expect(reasonOf(() => fromEpub(epub([{ picture: 1 }, { picture: 2 }, { picture: 3 }]), 'ja'))).toBe('noTextLayer');
    expect(reasonOf(() => fromEpub(epub([{ picture: 1, svg: true }, { picture: 2, svg: true }]), 'ja'))).toBe('noTextLayer');
    expect(reasonOf(() => fromEpub(epub([{ picture: 1 }, { text: 'Am Rand des kleinen Dorfes stand seit vielen Jahren ein alter Leuchtturm.' }]), 'de'))).toBe('opened');
    expect(onlyPictures([{ html: '<img>', chars: 0 }, { html: '<img>', chars: 6 }, { html: '<p>', chars: 8 }])).toBe(false);
  });

  it('offers its own language, else its title’s, else the learned one; and knows a comic', async () => {
    expect(await describeScan(file(epub([{ picture: 1 }]), 'x.epub'), 'ja')).toEqual({ title: 'Das alte Haus', lang: 'de', comic: false });
    const japanese = '<dc:title>古い灯台のはなし</dc:title><meta name="book-type" content="comic"/>';
    expect(await describeScan(file(epub([{ picture: 1 }], japanese), 'x.epub'), 'de')).toEqual({ title: '古い灯台のはなし', lang: 'ja', comic: true });
    expect((await describeScan(new File(['%PDF'], 'Größe.pdf'), 'ja')).lang).toBe('de');
    expect((await describeScan(new File(['%PDF'], 'scan0012.pdf'), 'zh')).lang).toBe('zh');
    expect(titleLanguage('老灯塔', 'ja')).toBe('ja');
    expect(titleLanguage('老灯塔', 'de')).toBe('zh');
  });

  it('opens on the manga page in the language chosen, as pages of text or as a comic', async () => {
    const book = file(epub([{ picture: 1 }, { picture: 2 }]), 'haus.epub');
    const volume = await openScan(book, { lang: 'fr' });
    expect(volume).toMatchObject({ lang: 'fr', document: true, pages: 2 });
    expect(await manga.getJob(volume.id)).toMatchObject({ state: 'running', total: 2 });
    expect((await openScan(book, { lang: 'de', comic: true })).document).toBeUndefined();
  });

  it('notices text in another language than the volume’s', () => {
    const japanese = text([{ lines: ['ある夜、明かりがつかなかった。', '風が壁のまわりでうなっていた。'] }]);
    expect(otherLanguage({ lang: 'de' }, [japanese])).toBe('ja');
    expect(otherLanguage({ lang: 'ja' }, [japanese])).toBeUndefined();
    expect(otherLanguage({ lang: 'de' }, [text([{ lines: ['Ja!'] }])])).toBeUndefined();
    expect(otherLanguage({ lang: 'ja' }, [{ ...text([{ lines: ['Das ist nicht der richtige Text und das ist auch nicht die Sprache, die wir hier zu lesen haben.'] }]), source: 'mokuro' }])).toBeUndefined();
  });
});

describe('a picture inside a book', () => {
  it('is read into paragraphs under it, words cut at a line’s end joined', async () => {
    expect(paragraphsOf(text([{ lines: ['Der alte Leucht-', 'turm stand am Meer.'] }, { lines: ['PENG'], side: true }]), 'de')).toEqual(['Der alte Leuchtturm stand am Meer.']);
    expect(paragraphsOf(text([{ lines: ['村のはずれ', 'に灯台。'] }]), 'ja')).toEqual(['村のはずれに灯台。']);
    const story = { text: 'Am Rand des kleinen Dorfes stand seit vielen Jahren ein alter Leuchtturm, den niemand mehr kannte.' };
    const book = fromEpub(epub([story, { picture: 7 }, story]), 'de');
    await reader.saveDoc(book.doc, book.chapters, book.files);
    expect(picturesOf(book.chapters[1]!)).toEqual(['OPS/i1.png']);
    const read = vi.fn(async () => text([{ lines: ['Liebe <Anna>,'] }, { lines: ['komm bald.'] }]));
    const changed = await readPictureChapter(book.doc, 1, read);
    expect(read).toHaveBeenCalledWith(expect.anything(), 'de');
    expect(changed!.chapters[1]!.chars).toBeGreaterThan(15);
    expect(await reader.getChapter(book.doc.id, 1)).toMatch(/<img.*<p>Liebe &lt;Anna&gt;,<\/p><p>komm bald\.<\/p>$/);
    expect(await readPictureChapter(book.doc, 1, async () => text([]))).toBeUndefined();
  });
});

describe('screenshots (OCR-08)', () => {
  const picture = (n: number) => new Blob([png(800, 600, n) as Uint8Array<ArrayBuffer>], { type: 'image/png' });

  it('pasted on one day are pages of one volume, read as text', async () => {
    const day = new Date(2026, 11, 21, 20, 0).getTime();
    const first = await addScreenshots([picture(1)], { lang: 'de', series: 'Screenshots', now: day });
    expect(first).toMatchObject({ page: 0, volume: { document: true, pages: 1, title: '2026-12-21', lang: 'de' } });
    const second = await addScreenshots([picture(2), picture(3)], { lang: 'de', series: 'Screenshots', now: day + 60_000 });
    expect(second.volume.id).toBe(first.volume.id);
    expect(second).toMatchObject({ page: 1, volume: { pages: 3, bytes: 120 } });
    expect(await manga.getPage(first.volume.id, 2)).toMatchObject({ width: 800, height: 600, name: '003.png' });
    expect((await manga.loadMangaReading(first.volume.id)).page).toBe(1);
    expect((await addScreenshots([picture(4)], { lang: 'ja', series: 'Screenshots', now: day })).volume.id).not.toBe(first.volume.id);
    expect((await addScreenshots([picture(4)], { lang: 'de', series: 'Screenshots', now: day + 86_400_000 })).volume.id).not.toBe(first.volume.id);
  });

  it('one in another language moves to that language’s pictures of the day', async () => {
    const day = new Date(2027, 0, 5, 9, 0).getTime();
    const { volume } = await addScreenshots([picture(1), picture(2), picture(3)], { lang: 'de', series: 'Screenshots', now: day });
    for (const i of [0, 1, 2]) await manga.putText(volume.id, i, { source: 'ocr', width: 800, height: 600, blocks: [], lang: `t${i}` } as never);
    const moved = (await moveScreenshot((await manga.getVolume(volume.id))!, 1, 'zh'))!;
    expect(moved).toMatchObject({ page: 0, volume: { lang: 'zh', pages: 1, title: volume.title, screenshots: true } });
    expect(await manga.getVolume(volume.id)).toMatchObject({ lang: 'de', pages: 2, textPages: 2 });
    expect([...(await manga.textsOf(volume.id))].map(([i, t]) => [i, (t as unknown as { lang: string }).lang])).toEqual([[0, 't0'], [1, 't2']]);
    expect(await manga.getPage(volume.id, 2)).toBeUndefined();
    // the only one of its volume: the volume itself changes
    expect(await moveScreenshot(moved.volume, 0, 'ja')).toBeUndefined();
  });

  it('are found in a paste, and dropped ones known by their name', async () => {
    const image = new File([], 'a.png', { type: 'image/png' });
    expect(picturesIn({ files: [image, new File([], 'a.txt', { type: 'text/plain' })] as unknown as FileList })).toEqual([image]);
    expect(picturesIn(null)).toEqual([]);
    expect(['Screenshot_20261221.png', 'Bildschirmfoto vom 2026-12-21.png', 'スクリーンショット 1.png', 'page-01.png'].map(looksLikeScreenshot)).toEqual([true, true, true, false]);
    const shot = file(png(10, 10), 'Screenshot 1.png');
    expect((await importManga([{ file: shot, path: shot.name }], { lang: 'de' })).volumes[0]!.document).toBe(true);
    expect((await importManga([{ file: shot, path: 'page-01.png' }], { lang: 'de' })).volumes[0]!.document).toBeUndefined();
  });
});
