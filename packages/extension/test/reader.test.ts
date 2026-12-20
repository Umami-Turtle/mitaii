// @vitest-environment jsdom
/**
 * The reader (wave 9, W46): Markdown and plain text, the sanitiser, paragraphs and furigana, word
 * pieces and sentences, readings from furigana (READ-18), EPUB spine and table of contents on small
 * generated books (READ-01), typography (READ-06), progress and "mark as read" (READ-07, READ-16),
 * opening files (READ-03) and the store.
 */
import 'fake-indexeddb/auto';
import type { Entry, Token } from '@mitaii/engine/view';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const { aozoraRuby, joinLines, markdownToHtml, textToHtml } = await import('../lib/reader/markdown.ts');
const { resolvePath, sanitizeHtml } = await import('../lib/reader/sanitize.ts');
const { blockText, countChars, countWords, leafBlocks, rubySpans } = await import('../lib/reader/dom-text.ts');
const { entryForReading, exposureKeys, piecesOf, rubyReading, sentenceAround, withRubyReading } = await import('../lib/reader/words.ts');
const { EpubError, parseEpub } = await import('../lib/reader/epub.ts');
const { addRead, markOnce, progressOf, shareBefore, startPosition } = await import('../lib/reader/progress.ts');
const { DEFAULT_LOOK, THEME_COLOURS, normalizeLook, startingLook, lookVars } = await import('../lib/reader/look.ts');
const { decodeText, fromEpub, fromFile, fromHtml, fromMarkdown, fromText, ReaderImportError, kindOfName } = await import('../lib/reader/import.ts');
const store = await import('../lib/reader/store.ts');
const { emptyReadingState } = await import('../lib/reader/types.ts');

const html = (markup: string) => {
  const div = document.createElement('div');
  div.innerHTML = markup;
  return div;
};

// ------------------------------------------------------------------ a generated EPUB

const XHTML = (title: string, body: string, lang = 'ja') =>
  `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}"><head><title>${title}</title><link rel="stylesheet" href="../style.css"/><style>p{color:red}</style></head><body>${body}</body></html>`;

/** A small EPUB 3 book (with an EPUB 2 NCX too, unless `ncxOnly` leaves the nav document out). */
export function makeEpub({ ncxOnly = false, rtl = true } = {}): Uint8Array {
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">test</dc:identifier><dc:title>テストの本</dc:title><dc:creator>山田 太郎</dc:creator><dc:language>ja</dc:language><meta name="cover" content="cover-img"/></metadata>
  <manifest>
    ${ncxOnly ? '' : '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'}
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/>
    <item id="notes" href="text/notes.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png"/>
    <item id="evil" href="images/evil.svg" media-type="image/svg+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine toc="ncx"${rtl ? ' page-progression-direction="rtl"' : ''}><itemref idref="c1"/><itemref idref="notes" linear="no"/><itemref idref="c2"/></spine>
</package>`),
    'OEBPS/nav.xhtml': strToU8(XHTML('目次', '<nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一章</a><ol><li><a href="text/ch1.xhtml#s2">その二</a></li></ol></li><li><a href="text/ch%202.xhtml">第二章</a></li></ol></nav>')),
    'OEBPS/toc.ncx': strToU8('<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap><navPoint id="n1"><navLabel><text>一章（NCX）</text></navLabel><content src="text/ch1.xhtml"/><navPoint id="n2"><navLabel><text>二節（NCX）</text></navLabel><content src="text/ch1.xhtml#s2"/></navPoint></navPoint><navPoint id="n3"><navLabel><text>二章（NCX）</text></navLabel><content src="text/ch%202.xhtml"/></navPoint></navMap></ncx>'),
    'OEBPS/text/ch1.xhtml': strToU8(XHTML('一', '<h1>第一章</h1><p><ruby>生物<rt>なまもの</rt></ruby>を食べた。</p><p id="s2" onclick="alert(1)">今日は<ruby>雨<rp>(</rp><rt>あめ</rt><rp>)</rp></ruby>です。<script>alert(2)</script></p><p><img src="../images/cover.png" alt="表紙"/><img src="../images/evil.svg" alt="悪"/><img src="https://example.com/x.png" alt="外"/></p>')),
    'OEBPS/text/ch 2.xhtml': strToU8(XHTML('二', '<section><h2>第二章</h2><div>地の文<p>段落です。</p></div><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../images/cover.png"/></svg></section>')),
    'OEBPS/text/notes.xhtml': strToU8(XHTML('注', '<p>注です。</p>')),
    'OEBPS/images/cover.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    'OEBPS/images/evil.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(3)</script></svg>'),
    'OEBPS/style.css': strToU8('p { color: red }'),
  };
  return zipSync(files);
}

// ------------------------------------------------------------------ Markdown and plain text

describe('Markdown and plain text (READ-03)', () => {
  it('renders the usual Markdown', () => {
    const out = markdownToHtml('# Titel\n\nEin *kleiner* und **großer** Text mit `code <b>`.\nZweite Zeile.\n\n- eins\n- zwei\n\n1. erst\n2. dann\n\n> zitiert\n\n---\n\n```\nx < y\n```\n\n![Bild](https://example.com/a.png) [Link](https://example.com)');
    expect(out).toContain('<h1>Titel</h1>');
    expect(out).toContain('<p>Ein <em>kleiner</em> und <strong>großer</strong> Text mit <code>code &lt;b&gt;</code>. Zweite Zeile.</p>');
    expect(out).toContain('<ul><li>eins</li><li>zwei</li></ul>');
    expect(out).toContain('<ol><li>erst</li><li>dann</li></ol>');
    expect(out).toContain('<blockquote><p>zitiert</p></blockquote>');
    expect(out).toContain('<hr>');
    expect(out).toContain('<pre><code>x &lt; y</code></pre>');
    expect(out).toContain('<img alt="Bild" src="https://example.com/a.png">');
    expect(out).toContain('<a href="https://example.com">Link</a>');
  });

  it('keeps inline tags for the sanitiser, escapes stray brackets, and handles setext headings and hard breaks', () => {
    expect(markdownToHtml('<ruby>漢字<rt>かんじ</rt></ruby> & 1 < 2')).toBe('<p><ruby>漢字<rt>かんじ</rt></ruby> &amp; 1 &lt; 2</p>');
    expect(markdownToHtml('Titel\n=====\n\nUnter\n---')).toBe('<h1>Titel</h1>\n<h2>Unter</h2>');
    expect(markdownToHtml('eins  \nzwei')).toBe('<p>eins<br>\nzwei</p>');
    expect(markdownToHtml('snake_case_word')).toBe('<p>snake_case_word</p>');
  });

  it('joins wrapped lines with a space, but not between Japanese or Chinese characters', () => {
    expect(joinLines(['Ein langer', 'Satz.'])).toBe('Ein langer Satz.');
    expect(joinLines(['これは長い', '文です。'])).toBe('これは長い文です。');
    expect(markdownToHtml('これは長い\n文です。')).toBe('<p>これは長い文です。</p>');
  });

  it('reads Aozora and web-novel furigana marks as ruby', () => {
    expect(aozoraRuby('｜東京《とうきょう》へ行く')).toBe('<ruby>東京<rt>とうきょう</rt></ruby>へ行く');
    expect(aozoraRuby('私は生物《なまもの》を')).toBe('私は<ruby>生物<rt>なまもの</rt></ruby>を');
  });

  it('plain text: paragraphs by blank lines, else one per line; HTML in it is text', () => {
    expect(textToHtml('Erster Absatz\nmit zwei Zeilen.\n\nZweiter <b>Absatz</b>.')).toBe('<p>Erster Absatz mit zwei Zeilen.</p>\n<p>Zweiter &lt;b&gt;Absatz&lt;/b&gt;.</p>');
    expect(textToHtml('一行目。\n二行目。\n')).toBe('<p>一行目。</p>\n<p>二行目。</p>');
  });
});

// ------------------------------------------------------------------ sanitiser

describe('sanitiser', () => {
  it('keeps text and structure, drops scripts, styles, handlers, forms and frames', () => {
    const { html: out } = sanitizeHtml('<h1 onclick="x()">Titel</h1><p style="color:red" class="a">Text <a href="javascript:alert(1)">Link</a><script>alert(1)</script></p><iframe src="https://evil"></iframe><form><input value="x"></form><style>p{}</style><p onmouseover="x()">zwei<custom-el>drin</custom-el></p>');
    expect(out).toBe('<h1>Titel</h1><p>Text <span>Link</span></p><p>zwei<span>drin</span></p>'.replace('<span>drin</span>', 'drin'));
    expect(out).not.toMatch(/script|onclick|style|href|iframe|input/);
  });

  it('pictures from the web are counted, and kept only when asked; data pictures stay; ids become anchors', () => {
    const markup = '<p id="top" lang="de" style="text-align: center">x<img src="https://example.com/a.png" alt="A"><img src="data:image/png;base64,AAAA"><img src="data:text/html;base64,AAAA" alt="b"></p>';
    const off = sanitizeHtml(markup);
    expect(off.remoteImages).toBe(1);
    expect(off.html).toBe('<p lang="de" data-anchor="top" data-align="center">x<span data-missing-picture="">[A]</span><img alt="" data-inline="data:image/png;base64,AAAA"><span data-missing-picture="">[b]</span></p>');
    const on = sanitizeHtml(markup, { remoteImages: true });
    expect(on.html).toContain('<img alt="A" data-remote="https://example.com/a.png">');
    expect(on.html).not.toMatch(/ src=/);
  });

  it('resolves a book’s own pictures against the chapter’s path', () => {
    expect(resolvePath('OEBPS/text/ch1.xhtml', '../images/a%20b.png')).toBe('OEBPS/images/a b.png');
    expect(resolvePath('ch1.xhtml', './img.png#x')).toBe('img.png');
    const { html: out } = sanitizeHtml('<img src="../img/a.png" alt="a"><img src="../img/missing.png">', { base: 'OPS/text/c.xhtml', hasResource: (p) => p === 'OPS/img/a.png' });
    expect(out).toBe('<p><img alt="a" data-res="OPS/img/a.png"></p>');
  });

  it('wraps loose text next to blocks into paragraphs, so every word is in one', () => {
    const { html: out } = sanitizeHtml('<div>lose <b>Worte</b><p>Absatz</p>danach</div>');
    expect(out).toBe('<div><p>lose <b>Worte</b></p><p>Absatz</p><p>danach</p></div>');
  });
});

// ------------------------------------------------------------------ paragraphs, furigana

describe('paragraphs and their text', () => {
  it('finds the paragraphs in reading order', () => {
    const root = html('<h1>T</h1><div><p>a</p><ul><li>b</li><li><img src="x"></li></ul></div><p> </p><blockquote><p>c</p></blockquote>');
    expect(leafBlocks(root).map((b) => b.tagName + ':' + b.textContent)).toEqual(['H1:T', 'P:a', 'LI:b', 'LI:', 'P:c']);
  });

  it('reads the text without ruby readings, with a line break for <br>', () => {
    const p = html('<p><ruby>生物<rp>(</rp><rt>なまもの</rt><rp>)</rp></ruby>を<b>食</b>べた<br>次</p>').firstElementChild!;
    const bt = blockText(p);
    expect(bt.text).toBe('生物を食べた\n次');
    expect(bt.segments.map((s) => [s.node.data, s.start])).toEqual([['生物', 0], ['を', 2], ['食', 3], ['べた', 4], ['次', 7]]);
    expect(rubySpans(p, bt)).toEqual([{ start: 0, end: 2, reading: 'なまもの' }]);
  });

  it('counts characters and words', () => {
    expect(countChars('Ein Satz, kurz.')).toBe(13);
    expect(countWords('Ein Satz, kurz.', 'de')).toBe(3);
    expect(countWords("Er geht's an", 'de')).toBe(3);
    expect(countWords('今日は、雨です。', 'ja')).toBe(6);
  });
});

// ------------------------------------------------------------------ words

const tok = (text: string, start: number, over: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: true, ...over });

describe('words in the reader', () => {
  it('cuts a text node at word edges, a word over two nodes giving a piece in each', () => {
    const tokens = [tok('生物', 0), { ...tok('を', 2), isWord: false }, tok('食べた', 3)];
    expect(piecesOf(0, 2, tokens)).toEqual([{ start: 0, end: 2, token: 0 }]);
    expect(piecesOf(2, 1, tokens)).toEqual([{ start: 0, end: 1 }]);
    expect(piecesOf(3, 1, tokens)).toEqual([{ start: 0, end: 1, token: 2 }]);
    expect(piecesOf(4, 3, tokens)).toEqual([{ start: 0, end: 2, token: 2 }, { start: 2, end: 3 }]);
  });

  it('finds the sentence a word is in', () => {
    const de = 'Er kam z. B. spät. Dann sagte er: „Ich weiß es nicht.“ Sie lachte.';
    const at = de.indexOf('weiß');
    const [s, e] = sentenceAround(de, at, at + 4);
    expect(de.slice(s, e)).toBe('Dann sagte er: „Ich weiß es nicht.“');
    expect(de.slice(...sentenceAround(de, 3, 6))).toBe('Er kam z. B. spät.');
    const ja = '今日は雨です。明日は晴れるでしょう！そうですね';
    expect(ja.slice(...sentenceAround(ja, 8, 9))).toBe('明日は晴れるでしょう！');
    expect(ja.slice(...sentenceAround(ja, 20, 21))).toBe('そうですね');
    expect('Zeile eins\nZeile zwei'.slice(...sentenceAround('Zeile eins\nZeile zwei', 13, 16))).toBe('Zeile zwei');
  });

  it('READ-18: reads a word as its furigana say, and picks the entry with that reading', () => {
    const rubies = [{ start: 0, end: 2, reading: 'ナマモノ' }];
    expect(rubyReading(tok('生物', 0), rubies)).toBe('なまもの');
    expect(rubyReading(tok('食べた', 3), [{ start: 3, end: 4, reading: 'た' }])).toBe('たべた');
    // Kanji left without furigana: no reading from them.
    expect(rubyReading(tok('生物学', 0), rubies)).toBeUndefined();
    expect(rubyReading(tok('食べた', 3), [])).toBeUndefined();

    const entries: Entry[] = [
      { id: 1, headword: '生物', reading: 'せいぶつ', pos: ['noun'], senses: [{ glosses: ['living thing'] }], keys: [] },
      { id: 2, headword: '生物', reading: 'なまもの', pos: ['noun'], senses: [{ glosses: ['raw food', 'perishables'] }], keys: [] },
    ];
    const token = tok('生物', 0, { lemma: '生物', reading: 'せいぶつ', entryIds: [1, 2], itemKey: '生物|せいぶつ', gloss: 'living thing' });
    const picked = entryForReading(token, 'なまもの', entries);
    expect(picked?.id).toBe(2);
    expect(withRubyReading(token, 'なまもの', picked)).toMatchObject({ reading: 'なまもの', entryIds: [2, 1], itemKey: '生物|なまもの', gloss: 'raw food; perishables' });
    // The engine already chose it: only the reading is set.
    expect(withRubyReading(token, 'せいぶつ', entries[0])).toMatchObject({ reading: 'せいぶつ', itemKey: '生物|せいぶつ', entryIds: [1, 2] });
    // An inflected word: the dictionary form's reading starts like the furigana's.
    const verb = tok('開いた', 0, { lemma: '開く', entryIds: [3, 4] });
    const verbs: Entry[] = [
      { id: 3, headword: '開く', reading: 'ひらく', pos: ['verb'], senses: [{ glosses: ['to open (a book)'] }], keys: [] },
      { id: 4, headword: '開く', reading: 'あく', pos: ['verb'], senses: [{ glosses: ['to open (of a door)'] }], keys: [] },
    ];
    expect(entryForReading(verb, 'あいた', verbs)?.id).toBe(4);
    expect(entryForReading(verb, 'ひらいた', verbs)?.id).toBe(3);
  });

  it('READ-16: the words a finished page counts, each once, without looked-up, ignored and non-words', () => {
    const p1 = { tokens: [tok('Hund', 0, { itemKey: 'Hund' }), { ...tok(' ', 4), isWord: false }, tok('Berlin', 5, { itemKey: 'Berlin', pos: 'propn' }), tok('läuft', 12, { itemKey: 'laufen' })], classes: [null, null, 'name', null] };
    const p2 = { tokens: [tok('Hund', 0, { itemKey: 'Hund' }), tok('Katze', 5, { itemKey: 'Katze' }), tok('weg', 11, { itemKey: 'weg' }), tok('an', 15, { itemKey: 'anfangen', partOf: 3 }), tok('Anna', 18, { itemKey: 'Anna', pos: 'propn' })] };
    const states: Record<string, string> = { Katze: 'ignored', Anna: 'known' };
    expect(exposureKeys([p1, p2], (k) => states[k] as never, new Set(['laufen']))).toEqual(['Hund', 'weg', 'Anna']);
  });
});

// ------------------------------------------------------------------ EPUB

describe('EPUB (READ-01)', () => {
  it('reads the spine, the table of contents, the facts, and the book’s own pictures', () => {
    const book = parseEpub(makeEpub());
    expect(book.title).toBe('テストの本');
    expect(book.author).toBe('山田 太郎');
    expect(book.lang).toBe('ja');
    expect(book.direction).toBe('rtl');
    // linear="no" items are left out of the reading order.
    expect(book.chapters.map((c) => c.path)).toEqual(['OEBPS/text/ch1.xhtml', 'OEBPS/text/ch 2.xhtml']);
    expect(book.toc).toEqual([
      { title: '第一章', depth: 0, chapter: 0 },
      { title: 'その二', depth: 1, chapter: 0, anchor: 's2' },
      { title: '第二章', depth: 0, chapter: 1 },
    ]);
    expect(book.chapters.map((c) => c.title)).toEqual(['第一章', '第二章']);
    // Only raster pictures are kept: an SVG file could carry a script.
    expect(book.resources.map((r) => [r.path, r.type])).toEqual([['OEBPS/images/cover.png', 'image/png']]);
    expect(book.cover).toBe('OEBPS/images/cover.png');
    expect(book.remoteImages).toBe(1);
    const ch1 = book.chapters[0]!.html;
    expect(ch1).toContain('<ruby>生物<rt>なまもの</rt></ruby>');
    expect(ch1).toContain('<p data-anchor="s2">今日は<ruby>雨<rp>(</rp><rt>あめ</rt><rp>)</rp></ruby>です。</p>');
    expect(ch1).toContain('<img alt="表紙" data-res="OEBPS/images/cover.png">');
    expect(ch1).toContain('<img alt="外" data-remote="https://example.com/x.png">');
    expect(ch1).not.toMatch(/script|onclick|alert|style|evil\.svg/);
    // The cover picture inside an <svg> is kept; loose text in a <div> becomes a paragraph.
    expect(book.chapters[1]!.html).toBe('<section><h2>第二章</h2><div><p>地の文</p><p>段落です。</p></div><p><img alt="" data-res="OEBPS/images/cover.png"></p></section>');
    // Characters without ruby readings or spaces: 第一章 + 生物を食べた。 + 今日は雨です。
    expect(book.chapters[0]!.chars).toBe(3 + 7 + 7);
  });

  it('falls back to the EPUB 2 table of contents', () => {
    const book = parseEpub(makeEpub({ ncxOnly: true, rtl: false }));
    expect(book.direction).toBeUndefined();
    expect(book.toc).toEqual([
      { title: '一章（NCX）', depth: 0, chapter: 0 },
      { title: '二節（NCX）', depth: 1, chapter: 0, anchor: 's2' },
      { title: '二章（NCX）', depth: 0, chapter: 1 },
    ]);
  });

  it('says what is wrong with a file that is not a book', () => {
    expect(() => parseEpub(strToU8('not a zip'))).toThrow(EpubError);
    expect(() => parseEpub(zipSync({ 'a.txt': strToU8('x') }))).toThrow(expect.objectContaining({ reason: 'noPackage' }));
  });
});

// ------------------------------------------------------------------ opening

describe('opening texts and files (READ-03)', () => {
  it('pasted German text: paragraphs, its language guessed, a title from its first line', () => {
    const opened = fromText('Der Hund läuft schnell über die Straße und ist nicht müde.\n\nDie Katze sitzt auf dem Dach, und sie ist auch nicht müde, aber sie schläft.', 'ja');
    expect(opened.doc).toMatchObject({ kind: 'text', lang: 'de', title: 'Der Hund läuft schnell über die Straße und ist nicht müde.', chapters: [{ title: '' }] });
    expect(opened.chapters[0]).toBe('<p>Der Hund läuft schnell über die Straße und ist nicht müde.</p>\n<p>Die Katze sitzt auf dem Dach, und sie ist auch nicht müde, aber sie schläft.</p>');
    expect(() => fromText('  \n ', 'de')).toThrow(ReaderImportError);
  });

  it('text too short to guess is read in the language learned; HTML files say their own', () => {
    expect(fromText('Hallo!', 'de').doc.lang).toBe('de');
    const page = fromHtml('<html lang="ja"><head><title>頁</title><script>x()</script></head><body><p>短い。</p></body></html>', 'de');
    expect(page.doc).toMatchObject({ kind: 'html', lang: 'ja', title: '頁' });
    expect(page.chapters[0]).toBe('<p>短い。</p>');
    expect(fromMarkdown('# Kapitel\n\nText', 'de').doc.title).toBe('Kapitel');
  });

  it('reads Shift_JIS text files', async () => {
    // 「日本語」 in Shift_JIS.
    const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]);
    expect(decodeText(sjis)).toBe('日本語');
    expect(decodeText(new TextEncoder().encode('Grüße'))).toBe('Grüße');
    const file = new File([new TextEncoder().encode('# Titel\n\nEin Text.')], 'notiz.md', { type: 'text/markdown' });
    expect((await fromFile(file, 'de')).doc.kind).toBe('markdown');
    // W52: PDFs open since wave 10 (READ-04, test/reader-pdf.test.ts); Word files do not.
    await expect(fromFile(new File(['x'], 'a.docx'), 'de')).rejects.toMatchObject({ reason: 'unsupported' });
    expect(kindOfName('Buch.EPUB')).toBe('epub');
  });

  it('an EPUB becomes a book with its chapters and pictures', () => {
    const opened = fromEpub(makeEpub(), 'de', 'buch.epub');
    expect(opened.doc).toMatchObject({ kind: 'epub', title: 'テストの本', author: '山田 太郎', lang: 'ja', direction: 'rtl', chapters: [{ title: '第一章' }, { title: '第二章' }], remoteImages: 1 });
    expect(opened.chapters).toHaveLength(2);
    expect(opened.files.map((f) => [f.path, f.blob.type, f.blob.size])).toEqual([['OEBPS/images/cover.png', 'image/png', 7]]);
  });
});

// ------------------------------------------------------------------ typography, progress

describe('typography (READ-06) and progress (READ-07, READ-16)', () => {
  it('keeps the look within limits, vertical only for Japanese and Chinese', () => {
    expect(normalizeLook({ fontSize: 99, lineHeight: 0.5, width: 'x' as never, theme: 'neon' as never, vertical: true }, 'de')).toEqual({ ...DEFAULT_LOOK, fontSize: 36, lineHeight: 1.2, vertical: false });
    expect(normalizeLook({ vertical: true }, 'ja').vertical).toBe(true);
    expect(startingLook({ theme: 'sepia', remoteImages: true }, 'ja', 'rtl')).toMatchObject({ theme: 'sepia', vertical: true, remoteImages: false });
    expect(startingLook({ vertical: true }, 'zh', 'ltr').vertical).toBe(false);
  });

  it('text is readable on every theme (contrast 7:1 or more), and the words’ colours 4.5:1', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x! + 0.05) / (y! + 0.05);
    };
    for (const c of Object.values(THEME_COLOURS)) {
      expect(contrast(c.ink, c.bg)).toBeGreaterThanOrEqual(7);
      expect(contrast(c.soft, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.fresh, c.bg)).toBeGreaterThanOrEqual(3);
      expect(contrast(c.learning, c.bg)).toBeGreaterThanOrEqual(3);
    }
    // The learner's own colours win over the theme's; the stock ones (made for a dark picture) do not.
    expect(lookVars(DEFAULT_LOOK, { fresh: '#6cb6ff', learning: '#ffb454', monochrome: false })['--r-fresh']).toBe(THEME_COLOURS.light.fresh);
    expect(lookVars(DEFAULT_LOOK, { fresh: '#ff0000', learning: '#ffb454', monochrome: false })['--r-fresh']).toBe('#ff0000');
  });

  it('progress through the whole text, from chapters and the paragraph', () => {
    expect(progressOf([100, 300], 0, 0)).toBe(0);
    expect(progressOf([100, 300], 1, 0.5)).toBe(250 / 400);
    expect(progressOf([0, 0], 0, 1)).toBe(0);
    expect(shareBefore([10, 30, 60], 2)).toBe(0.4);
    expect(startPosition({ chapter: 9, block: 3.7 }, 2)).toEqual({ chapter: 1, block: 3 });
    expect(startPosition(undefined, 2)).toEqual({ chapter: 0, block: 0 });
    // The first character on screen and the share come back too, but only in their own chapter.
    expect(startPosition({ chapter: 1, block: 4, offset: 37, share: 0.6 }, 2)).toEqual({ chapter: 1, block: 4, offset: 37, share: 0.6 });
    expect(startPosition({ chapter: 3, block: 4, offset: 37, share: 0.6 }, 2)).toEqual({ chapter: 1, block: 4 });
  });

  it('paragraphs read and pages marked count once', () => {
    let s = emptyReadingState('d');
    const r1 = addRead(s, 0, [{ index: 0, chars: 10, words: 3 }, { index: 1, chars: 5, words: 1 }]);
    s = r1.state;
    expect([r1.chars, s.readChars, s.readWords]).toEqual([15, 15, 4]);
    const r2 = addRead(s, 0, [{ index: 1, chars: 5, words: 1 }, { index: 2, chars: 7, words: 2 }]);
    expect([r2.chars, r2.state.readChars, r2.state.read[0]]).toEqual([7, 22, [0, 1, 2]]);
    const m1 = markOnce(s, 3, [4, 5, 5], 12);
    expect(m1.fresh).toEqual([4, 5]);
    expect(m1.state.markedWords).toBe(12);
    const m2 = markOnce(m1.state, 3, [5, 6], 2);
    expect(m2.fresh).toEqual([6]);
    expect(markOnce(m2.state, 3, [4, 5, 6], 9)).toEqual({ fresh: [], state: m2.state });
  });
});

// ------------------------------------------------------------------ the store

describe('the store', () => {
  beforeEach(async () => {
    for (const d of await store.listDocs()) await store.removeDoc(d.id);
  });

  it('keeps texts with their chapters, pictures and reading state, and removes them whole', async () => {
    const book = fromEpub(makeEpub(), 'de');
    const text = fromText('Ein kurzer Text.', 'de');
    text.doc.opened = book.doc.opened + 1;
    await store.saveDoc(book.doc, book.chapters, book.files);
    await store.saveDoc(text.doc, text.chapters);
    expect((await store.listDocs()).map((d) => d.kind)).toEqual(['text', 'epub']);
    expect(await store.getChapter(book.doc.id, 1)).toBe(book.chapters[1]);
    const files = await store.getFiles(book.doc.id);
    expect([...files.keys()]).toEqual(['OEBPS/images/cover.png']);
    expect(await store.getFiles(text.doc.id)).toEqual(new Map());

    await Promise.all([
      store.updateReading(book.doc.id, (s) => ({ ...s, position: { chapter: 1, block: 4 } })),
      store.updateReading(book.doc.id, (s) => addRead(s, 1, [{ index: 0, chars: 9, words: 9 }]).state),
    ]);
    expect(await store.loadReading(book.doc.id)).toMatchObject({ position: { chapter: 1, block: 4 }, readChars: 9 });

    await store.removeDoc(book.doc.id);
    expect((await store.listDocs()).map((d) => d.id)).toEqual([text.doc.id]);
    expect(await store.getChapter(book.doc.id, 0)).toBeUndefined();
    expect(await store.getFiles(book.doc.id)).toEqual(new Map());
    expect(await store.loadReading(book.doc.id)).toEqual(emptyReadingState(book.doc.id));
  });
});
