// @vitest-environment jsdom
/**
 * PDF files in the reader (READ-04, wave 10, W52): lines and paragraphs put back together from text
 * runs, page numbers left out, chapters from the outline or every ten pages, and whole small PDFs
 * generated here read with pdf.js (its Node build): text, title, outline, a scan with no text and a
 * damaged file.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const { bundledCMaps, fromPdf, linesOf, paragraphsOf, pdfTitle, sectionsOf, PAGES_PER_CHAPTER } = await import('../lib/reader/pdf.ts');
const { ReaderImportError } = await import('../lib/reader/import.ts');

/** pdf.js for Node, with its worker run in this thread. */
const nodePdfjs = async () => {
  // @ts-expect-error -- pdf.js ships no types for its worker module.
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as typeof import('pdfjs-dist');
};

const pdfString = (text: string) =>
  `(${[...text]
    .map((c) => {
      const code = c.charCodeAt(0);
      if (c === '(' || c === ')' || c === '\\') return `\\${c}`;
      return code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : c;
    })
    .join('')})`;

/**
 * A small PDF: each page a list of paragraphs, each a list of lines (Helvetica, WinAnsi), lines 14
 * points apart, paragraphs 30; optionally a title and an outline of page numbers.
 */
function makePdf(pages: string[][][], options: { title?: string; outline?: { title: string; page: number }[]; pageNumbers?: boolean } = {}): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) && objects.length;
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const pageIds: number[] = [];
  pages.forEach((paragraphs, index) => {
    let content = 'BT /F1 12 Tf 72 720 Td 14 TL\n';
    paragraphs.forEach((lines, p) => {
      if (p > 0) content += '0 -30 Td\n';
      lines.forEach((line, l) => {
        if (l > 0) content += 'T*\n';
        content += `${pdfString(line)} Tj\n`;
      });
    });
    content += 'ET\n';
    if (options.pageNumbers) content += `BT /F1 10 Tf 300 40 Td ${pdfString(String(index + 1))} Tj ET\n`;
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`));
  });
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let outlines = '';
  if (options.outline?.length) {
    const root = add('');
    const ids = options.outline.map(() => add(''));
    options.outline.forEach((entry, i) => {
      objects[ids[i]! - 1] = `<< /Title ${pdfString(entry.title)} /Parent ${root} 0 R /Dest [${pageIds[entry.page]} 0 R /XYZ 0 792 0]${i > 0 ? ` /Prev ${ids[i - 1]} 0 R` : ''}${i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : ''} >>`;
    });
    objects[root - 1] = `<< /Type /Outlines /First ${ids[0]} 0 R /Last ${ids.at(-1)} 0 R /Count ${ids.length} >>`;
    outlines = ` /Outlines ${root} 0 R`;
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R${outlines} >>`;
  const info = options.title ? add(`<< /Title ${pdfString(options.title)} >>`) : 0;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${info ? ` /Info ${info} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

const item = (str: string, y: number, hasEOL = true, x = 72) => ({ str, transform: [12, 0, 0, 12, x, y], height: 12, hasEOL });

describe('PDF text into paragraphs', () => {
  it('ends lines where pdf.js says and paragraphs at wider gaps', () => {
    const lines = linesOf([item('Der Hund ', 720, false), item('läuft', 720), item('schnell.', 706), item('Ein neuer', 676), item('Absatz.', 662)]);
    expect(lines.map((l) => l.text)).toEqual(['Der Hund läuft', 'schnell.', 'Ein neuer', 'Absatz.']);
    expect(paragraphsOf(lines)).toEqual(['Der Hund läuft schnell.', 'Ein neuer Absatz.']);
  });

  it('leaves out a page number alone on the first or last line, not numbers in the text', () => {
    const lines = linesOf([item('12', 760), item('Es war 1989.', 720), item('Dann kam 1990.', 706), item('— 13 —', 40)]);
    expect(paragraphsOf(lines)).toEqual(['Es war 1989. Dann kam 1990.']);
  });

  it('joins Japanese lines without a space', () => {
    const lines = linesOf([item('吾輩は猫で', 720), item('ある。', 706)]);
    expect(paragraphsOf(lines)).toEqual(['吾輩は猫である。']);
  });

  it('starts a new paragraph when the text jumps up (a new column)', () => {
    const lines = linesOf([item('Left column end.', 100), item('Right column start.', 720, true, 320)]);
    expect(paragraphsOf(lines)).toHaveLength(2);
  });
});

describe('PDF chapters and title', () => {
  it('follows the outline, with a cover before it as its own chapter', () => {
    expect(sectionsOf(12, [{ title: 'Eins', page: 2 }, { title: 'Zwei', page: 7 }])).toEqual([
      { title: '', first: 0, last: 1 },
      { title: 'Eins', first: 2, last: 6 },
      { title: 'Zwei', first: 7, last: 11 },
    ]);
  });

  it('makes chapters of ten pages without an outline (or with one entry)', () => {
    const sections = sectionsOf(25, [{ title: 'Only', page: 0 }]);
    expect(sections.map((s) => [s.first, s.last])).toEqual([
      [0, PAGES_PER_CHAPTER - 1],
      [10, 19],
      [20, 24],
    ]);
  });

  it('keeps a real title and drops a converter leftover', () => {
    expect(pdfTitle({ Title: 'Die Verwandlung' })).toBe('Die Verwandlung');
    expect(pdfTitle({ Title: 'Microsoft Word - kafka.docx' }, 'kafka_verwandlung.pdf')).toBe('kafka verwandlung');
    expect(pdfTitle(undefined, 'buch.pdf')).toBe('buch');
  });

  it('comes with the character maps for Japanese, Chinese and Korean', () => {
    const names = bundledCMaps();
    expect(names).toContain('UniJIS-UCS2-H');
    expect(names).toContain('Adobe-GB1-UCS2');
    expect(names.length).toBeGreaterThan(100);
  });
});

describe('opening a PDF (pdf.js)', () => {
  it('reads the text layer of a generated PDF, with its title, outline and page anchors', async () => {
    const bytes = makePdf(
      [
        [['Als Gregor Samsa eines Morgens aus unruhigen', 'Träumen erwachte, fand er sich in seinem Bett.'], ['Er lag auf seinem panzerartig harten Rücken.']],
        [['Was ist mit mir geschehen? dachte er.', 'Es war kein Traum.']],
        [['Zweites Kapitel. Erst in der Abenddämmerung erwachte Gregor.']],
      ],
      { title: 'Die Verwandlung', outline: [{ title: 'Erstes Kapitel', page: 0 }, { title: 'Zweites Kapitel', page: 2 }], pageNumbers: true },
    );
    const opened = await fromPdf(bytes, 'de', 'kafka.pdf', nodePdfjs);
    expect(opened.doc.kind).toBe('pdf');
    expect(opened.doc.title).toBe('Die Verwandlung');
    expect(opened.doc.lang).toBe('de');
    expect(opened.doc.chapters.map((c) => [c.title, c.pages])).toEqual([
      ['Erstes Kapitel', [1, 2]],
      ['Zweites Kapitel', [3, 3]],
    ]);
    expect(opened.doc.toc.map((e) => [e.title, e.chapter, e.anchor])).toEqual([
      ['Erstes Kapitel', 0, 'page-1'],
      ['Zweites Kapitel', 1, 'page-3'],
    ]);
    const first = new DOMParser().parseFromString(opened.chapters[0]!, 'text/html');
    const paragraphs = [...first.querySelectorAll('p')].map((p) => p.textContent);
    expect(paragraphs).toEqual([
      'Als Gregor Samsa eines Morgens aus unruhigen Träumen erwachte, fand er sich in seinem Bett.',
      'Er lag auf seinem panzerartig harten Rücken.',
      'Was ist mit mir geschehen? dachte er. Es war kein Traum.',
    ]);
    // Page numbers are not text; every page's first paragraph is its anchor.
    expect(opened.chapters.join('')).not.toMatch(/>\s*[123]\s*</);
    expect(first.querySelector('[data-anchor="page-2"]')?.textContent).toMatch(/^Was ist/);
    expect(opened.doc.chars).toBeGreaterThan(100);
  });

  it('says a scan has no text layer', async () => {
    const bytes = makePdf([[], [], []]);
    await expect(fromPdf(bytes, 'de', 'scan.pdf', nodePdfjs)).rejects.toMatchObject({ reason: 'noTextLayer' });
  });

  it('says a broken file is damaged, and a huge one too big, before reading it', async () => {
    await expect(fromPdf(new TextEncoder().encode('%PDF-1.4 not really'), 'de', 'x.pdf', nodePdfjs)).rejects.toBeInstanceOf(ReaderImportError);
    const huge = { length: 400 * 1024 * 1024 } as Uint8Array;
    await expect(fromPdf(huge, 'de', 'x.pdf', async () => { throw new Error('not loaded'); })).rejects.toMatchObject({ reason: 'tooBig' });
  });
});
