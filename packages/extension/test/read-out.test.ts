// @vitest-environment jsdom
/** W65 (wave 12): highlights and notes out of the reader (READ-25), a book's own Chinese readings (READ-23), a link read without visiting it (READ-26). */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { addressIn, decodePage, fetchPage, FetchPageError, originPattern } from '../lib/reader/fetch-page.ts';
import { isNovelChapter, keepChapter, nextToFetch, novelPage } from '../lib/reader/novel.ts';
import { openAddress } from '../lib/reader/open-address.ts';
import { getChapter, getDoc, listDocs, putAnalysis, getAnalysis, saveDoc } from '../lib/reader/store.ts';
import type { Opened } from '../lib/reader/import.ts';
import { collectMarks, marksCsv, marksFileName, marksMarkdown, marksToCards, type MarkWords } from '../lib/reader/marks-export.ts';
import type { Entry, Token } from '@mitaii/engine/view';
import { blockText, rubySpans } from '../lib/reader/dom-text.ts';
import { entryForChineseReading, perCharacter, rubyReading, withChineseReading } from '../lib/reader/words.ts';
import type { ReaderMark } from '../lib/reader/types.ts';

const long = `Als er am nächsten Morgen aufwachte, war der Leuchtturm verschwunden, und dort, wo er seit vielen Jahren gestanden hatte, lag nur noch der *flache* Felsen im grauen Wasser.`;
const chapters = [`<h1>Der Turm</h1><p>${long} Niemand sprach davon.</p>`, `<p>Erster Absatz endet hier.</p><p>Der zweite Absatz.</p><p>Und der dritte beginnt.</p>`];
const mark = (m: Partial<ReaderMark>): ReaderMark => ({ id: String(Math.random()), kind: 'highlight', chapter: 0, block: 1, start: 0, end: 0, text: '…', created: Date.UTC(2026, 11, 20), ...m });
const at = long.indexOf('verschwunden');
const marks = [
  mark({ chapter: 1, block: 0, start: 7, endBlock: 2, end: 9, colour: 'blue', created: Date.UTC(2026, 11, 21) }),
  mark({ start: 0, end: long.length, colour: 'yellow', note: 'Schöner Satz\nmit "Anführung"' }),
  mark({ start: at, end: at + 'verschwunden'.length, colour: 'green', note: 'weg' }),
  mark({ kind: 'bookmark', start: long.length + 1, end: long.length + 1 }),
];
const words: MarkWords = { chapter: (i) => `Kapitel ${i + 1}`, bookmark: 'Lesezeichen', highlight: 'Markierung', colour: (m) => m.colour ?? '', note: 'Notiz', date: () => '20.12.2026', untitled: 'Ohne Titel', columns: ['Text', 'Notiz', 'Art', 'Farbe', 'Kapitel', 'Titel', 'Autor', 'Datum'] };
const doc = { id: 'd1', title: 'Der Turm', author: 'A. Mustermann', lang: 'de', chapters: [{ title: '', chars: 1 }, { title: '', chars: 1 }] };
const collected = () => collectMarks(marks, async (i) => chapters[i]);

vi.mock('wxt/browser', () => ({ browser: { permissions: { contains: async () => true, request: async () => true }, storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { getURL: (p: string) => p } } }));

describe('highlights and notes out of the reader (READ-25)', () => {
  it('gives every passage in full, in reading order', async () => {
    const all = await collected();
    expect(all.map((m) => m.passage)).toEqual([long, 'verschwunden', 'Niemand sprach davon.', 'Absatz endet hier.\n\nDer zweite Absatz.\n\nUnd der d']);
    expect(all[1]!.sentence).toBe(long);
    expect(all[1]!.sentence.slice(...all[1]!.inside!)).toBe('verschwunden');
    expect(all[0]!.inside).toBeUndefined();
  });

  it('writes Markdown with a heading per chapter and the notes', async () => {
    const md = marksMarkdown(doc, await collected(), words);
    expect(md).toContain('# Der Turm\n\nA. Mustermann\n\n## Kapitel 1\n\n> Als er');
    expect(md).toContain('\\*flache\\*');
    expect(md).toContain('**Notiz:** Schöner Satz  \nmit "Anführung"');
    expect(md).toContain('> Absatz endet hier.\n>\n> Der zweite Absatz.');
    expect(md.match(/^## /gm)).toHaveLength(2);
  });

  it('writes a table', async () => {
    const { parseCsv } = await import('../lib/portability/csv.ts');
    const rows = parseCsv(marksCsv(doc, await collected(), words)).filter((r) => r.length > 1);
    expect(rows).toHaveLength(5);
    expect(rows[1]).toEqual([long, 'Schöner Satz\nmit "Anführung"', 'Markierung', 'yellow', 'Kapitel 1', 'Der Turm', 'A. Mustermann', '2026-12-20']);
    expect(rows[3]![2]).toBe('Lesezeichen');
  });

  it('makes sentence cards with the note on the back, and no card twice', async () => {
    const seen = new Set<string>();
    const mine = vi.fn(async (card: { headword: string }) => {
      if (seen.has(card.headword)) return { outcome: 'duplicate', card: { id: card.headword } };
      seen.add(card.headword);
      return { outcome: 'created', card: { id: card.headword }, undo: card.headword };
    });
    const note = vi.fn(async () => {});
    const made = await marksToCards(doc, await collected(), (c, b) => `r?ch=${c}&b=${b}`, { mine, note });
    // the bookmark without a note is no card; two highlights in one sentence are one card
    expect(made).toMatchObject({ made: 2, there: 0 });
    expect(note).toHaveBeenCalledExactlyOnceWith(long, 'Schöner Satz\nmit "Anführung"\n\nweg');
    expect(mine.mock.calls[0]![0]).toMatchObject({ kind: 'sentence', scene: { marks: [[at, at + 12]], source: { url: 'r?ch=0&b=1' } } });
    expect(await marksToCards(doc, (await collected()).slice(0, 2), () => '', { mine, note })).toMatchObject({ made: 0, there: 1, undo: [] });
  });

  it('names the file after the text', () => {
    expect(marksFileName('Was? Wie: "so"/anders', 'md')).toBe('Was Wie so anders – mitaii.md');
    expect(marksFileName('…', 'csv')).toBe('… – mitaii.csv');
    expect(marksFileName('', 'csv')).toBe('mitaii – mitaii.csv');
  });
});

describe("a Chinese book's own readings (READ-23)", () => {
  const entry = (id: number, headword: string, reading: string, gloss: string) => ({ id, headword, reading, pos: ['noun'], senses: [{ glosses: [gloss] }] }) as unknown as Entry;
  const xing = entry(1, '行', 'xing2', 'to go');
  const hang = entry(2, '行', 'hang2', 'row');
  const name = entry(3, '行', 'Xing2', 'surname');
  const bu = entry(4, '不对', 'bu4 dui4', 'wrong');

  it('picks the entry the zhuyin or pinyin gives', () => {
    expect(entryForChineseReading('háng', [xing, hang])).toBe(hang);
    expect(entryForChineseReading('ㄏㄤˊ', [xing, hang])).toBe(hang);
    expect(entryForChineseReading('hang2', [xing, hang])).toBe(hang);
    expect(entryForChineseReading('ㄒㄧㄥˊ', [hang, name, xing])).toBe(name);
    // the tone as spoken, and a breve typed for the third tone
    expect(entryForChineseReading('búduì', [bu])).toBe(bu);
    expect(entryForChineseReading('hăo', [entry(5, '好', 'hao3', 'good'), entry(6, '好', 'hao4', 'to like')])?.id).toBe(5);
    // a tone neither has, and two that would fit: not decided
    expect(entryForChineseReading('hāo', [entry(5, '好', 'hao3', 'good'), entry(6, '好', 'hao4', 'to like')])).toBeUndefined();
  });

  it('reads readings given one by one and for several characters at once', () => {
    const p = document.createElement('p');
    p.innerHTML = '<ruby>银<rt>yín</rt>行<rt>háng</rt></ruby>在<ruby>中国人<rt>zhōng guó rén</rt></ruby><ruby><rb>東</rb><rb>京</rb><rt>とう</rt><rt>きょう</rt></ruby>';
    const text = blockText(p);
    expect(text.text).toBe('银行在中国人東京');
    const spans = rubySpans(p, text);
    expect(spans).toEqual([
      { start: 0, end: 1, reading: 'yín' },
      { start: 1, end: 2, reading: 'háng' },
      { start: 3, end: 6, reading: 'zhōng guó rén' },
      { start: 6, end: 8, reading: 'とうきょう' },
    ]);
    const each = perCharacter(spans, text.text);
    expect(rubyReading({ start: 3, end: 5, text: '中国' }, each)).toBe('zhōngguó');
    expect(rubyReading({ start: 0, end: 2, text: '银行' }, each)).toBe('yínháng');
  });

  it('gives the token that entry, its meaning and its reading', () => {
    const token = { text: '行', start: 0, end: 1, isWord: true, entryIds: [1, 2], reading: 'xíng', itemKey: '行', gloss: 'to go' } as unknown as Token;
    expect(withChineseReading(token, hang)).toMatchObject({ reading: 'háng', entryIds: [2, 1], gloss: 'row', itemKey: '行' });
    expect(withChineseReading(token, xing)).toBe(token);
  });
});

// The markup of the sites' own chapter pages (December 2026), with other words in it.
const syosetu = (n: number, next = true) => `<title>灯台の話 - 第${n}話</title><div class="c-announce"><a href="/n1234ab/">灯台の話</a>&nbsp;&nbsp;作者：<a href="https://mypage.syosetu.com/1/?ref=ncodeannounce">海野 花子</a><br><span>第１章</span></div>
<div class="c-pager c-pager--center"><a href="https://ncode.syosetu.com/n1234ab/" class="c-pager__item">目次</a>${next ? `<a href="/n1234ab/${n + 1}/" class="c-pager__item c-pager__item--next">次へ</a>` : ''}</div>
<article class="p-novel"><div class="p-novel__number js-siori">${n}/9</div><h1 class="p-novel__title p-novel__title--rensai">第${n}話 朝</h1><div class="p-novel__body"><div class="js-novel-text p-novel__text p-novel__text--preface"><p id="Lp1">前書きです。</p></div><div class="js-novel-text p-novel__text"><p id="L1">　古い<ruby>灯台<rp>(</rp><rt>とうだい</rt><rp>)</rp></ruby>が立っていた。</p><p id="L2"><br></p><p id="L3">「誰もいない」</p></div></div></article><footer>広告</footer>`;
const kakuyomu = `<link rel="next" href="https://kakuyomu.jp/works/77/episodes/102" /><div id="contentMain"><header id="contentMain-header"><p id="contentMain-header-workTitle">海辺の町</p><p id="contentMain-header-author">山田</p><p class="widget-episodeTitle">第1話　波</p></header><div class="widget-episodeBody js-episode-body"><p id="p1">　波の音がした。</p><p id="p2" class="blank"><br /></p><p id="p3">風も強い。</p></div></div><div id="episodeFooter">応援</div>`;
const wikisource = `<h1 id="firstHeading"><span>紅樓夢/第001回</span></h1><div id="mw-content-text"><div class="mw-content-ltr mw-parser-output" lang="zh"><style>.x{}</style><p><a href="/wiki/%E7%B4%85%E6%A8%93%E5%A4%A2">回目录</a>　<a href="/wiki/%E7%B4%85%E6%A8%93%E5%A4%A2/%E7%AC%AC002%E5%9B%9E">下一回</a></p><hr><div class="center"><b>第一回　海邊燈塔</b></div><p>海邊有一座老燈塔。</p><p><a href="/wiki/x">回目录</a>　<a href="/wiki/%E7%B4%85%E6%A8%93%E5%A4%A2/%E7%AC%AC002%E5%9B%9E">下一回</a></p><div class="licenseContainer">公有領域</div></div></div>`;
const at1 = 'https://ncode.syosetu.com/n1234ab/1/';
const keep = (o: Opened) => saveDoc(o.doc, o.chapters, o.files);
const answer = (body: string | Uint8Array, type = 'text/html; charset=utf-8', init: ResponseInit = {}) => new Response(body as BodyInit, { headers: { 'content-type': type }, ...init });

describe('web novels (READ-17)', () => {
  it('finds the chapter, its novel and the next chapter on the known sites', () => {
    const s = novelPage(syosetu(1), at1)!;
    expect(s).toMatchObject({ work: 'https://ncode.syosetu.com/n1234ab/', workTitle: '灯台の話', author: '海野 花子', title: '第1話 朝', next: 'https://ncode.syosetu.com/n1234ab/2/', lang: 'ja' });
    expect(s.html).toMatch(/前書きです。.*<hr>.*灯台/s);
    expect(s.html).not.toContain('広告');
    expect(novelPage(kakuyomu, 'https://kakuyomu.jp/works/77/episodes/101')).toMatchObject({ work: 'https://kakuyomu.jp/works/77', workTitle: '海辺の町', author: '山田', title: '第1話 波', next: 'https://kakuyomu.jp/works/77/episodes/102' });
    const w = novelPage(wikisource, `https://zh.wikisource.org/wiki/${encodeURI('紅樓夢/第001回')}`)!;
    expect(w).toMatchObject({ workTitle: '紅樓夢', title: '第一回 海邊燈塔', next: `https://zh.wikisource.org/wiki/${encodeURI('紅樓夢/第002回')}`, lang: 'zh' });
    expect(w.html).toContain('海邊有一座老燈塔。');
    expect(w.html).not.toMatch(/回目录|下一回|公有領域/);
    for (const other of ['https://kakuyomu.jp/works/77', 'https://syosetu.com/', 'https://zh.wikisource.org/wiki/Wikisource:%E9%A6%96%E9%A1%B5', 'https://example.org/n1234ab/1/', 'x']) expect(isNovelChapter(other)).toBe(false);
  });

  it('keeps one text per novel, each chapter once, and the place in it', async () => {
    const pages: Record<string, string> = { [at1]: syosetu(1), 'https://ncode.syosetu.com/n1234ab/2/': syosetu(2, false) };
    const fetcher = async (url: string) => ({ kind: 'page' as const, html: pages[url]!, url });
    const first = await openAddress(at1, 'ja', keep, fetcher);
    expect(first.chapter).toBe(0);
    await putAnalysis({ id: first.id, chapters: [{ counts: {} }], done: true } as never);
    const doc = (await getDoc(first.id))!;
    expect(doc).toMatchObject({ title: '灯台の話', author: '海野 花子', lang: 'ja', chapters: [{ title: '第1話 朝' }], source: { site: '小説家になろう' } });
    expect(await getChapter(first.id, 0)).toContain('<ruby>灯台<rp>(</rp><rt>とうだい</rt>');
    const second = await openAddress(nextToFetch(doc)!, 'ja', keep, fetcher);
    expect(second).toEqual({ id: first.id, chapter: 1 });
    // the first one opened again is not added again, and what comes next stays known
    expect(await openAddress(at1, 'ja', keep, fetcher)).toEqual({ id: first.id, chapter: 0 });
    const both = (await getDoc(first.id))!;
    expect(both.chapters.map((c) => c.title)).toEqual(['第1話 朝', '第2話 朝']);
    expect(both.novel!.next).toBeUndefined();
    expect(both.chars).toBe(both.chapters.reduce((n, c) => n + c.chars, 0));
    // words already counted stay, only the new chapter is left to do
    expect(await getAnalysis(first.id)).toMatchObject({ done: false, chapters: [{ counts: {} }, null] });
    // the newest chapter is out: its page is looked at again and leads to it
    pages['https://ncode.syosetu.com/n1234ab/2/'] = syosetu(2);
    expect(nextToFetch(both)).toBe('https://ncode.syosetu.com/n1234ab/2/');
    expect(await keepChapter(novelPage(syosetu(2), nextToFetch(both)!)!, 'ja', keep)).toMatchObject({ added: false });
    expect(nextToFetch((await getDoc(first.id))!)).toBe('https://ncode.syosetu.com/n1234ab/3/');
    expect((await listDocs()).filter((d) => d.novel)).toHaveLength(1);
  });
});

describe('a page read from its address (READ-26)', () => {
  it('knows an address from a text', () => {
    expect(addressIn(' https://example.org/a?b=1 ')).toBe('https://example.org/a?b=1');
    expect(addressIn('www.example.org/artikel')).toBe('https://www.example.org/artikel');
    for (const text of ['Hallo Welt', 'z.B.', 'https://example.org eine Seite', '', 'usw./etc']) expect(addressIn(text)).toBeUndefined();
    expect(originPattern('http://127.0.0.1:8080/x')).toBe('http://127.0.0.1/*');
  });

  it('decodes a page as it says, and reads articles, plain text and files', async () => {
    const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b]);
    expect(decodePage('text/html; charset=Shift_JIS', sjis)).toBe('日本');
    expect(decodePage('text/html', new Uint8Array([...new TextEncoder().encode('<meta charset="gb2312">'), 0xd6, 0xd0]))).toContain('中');
    const article = `<html lang="de"><head><title>Der Leuchtturm – Zeitung</title></head><body><nav>Menü</nav><article><h1>Der Leuchtturm</h1>${'<p>Am Rand des Dorfes stand ein alter Leuchtturm, der seit Jahren leer war.</p>'.repeat(6)}</article></body></html>`;
    const got = await openAddress('https://example.org/a', 'de', keep, (url) => fetchPage(url, (async () => answer(article)) as typeof fetch));
    expect(await getDoc(got.id)).toMatchObject({ kind: 'article', title: 'Der Leuchtturm', lang: 'de' });
    const plain = await openAddress('https://example.org/a.txt', 'de', keep, (url) => fetchPage(url, (async () => answer('Ein <b>Satz</b>.', 'text/plain')) as typeof fetch));
    expect(await getChapter(plain.id, 0)).toContain('&lt;b&gt;');
    expect(await fetchPage('https://example.org/buch.pdf', (async () => answer(new Uint8Array([1]), 'application/pdf')) as typeof fetch)).toMatchObject({ kind: 'file' });
  });

  it('says why a page cannot be read', async () => {
    const why = async (make: () => Response) => fetchPage('https://example.org/', (async () => make()) as typeof fetch).then(() => 'read', (e) => (e as FetchPageError).problem);
    expect(await why(() => answer('', undefined, { status: 404 }))).toBe('missing');
    expect(await why(() => answer('', undefined, { status: 403 }))).toBe('refused');
    expect(await why(() => answer('x', 'image/png'))).toBe('kind');
    expect(await why(() => { throw new TypeError('offline'); })).toBe('unreachable');
    expect(await fetchPage('ftp://x/').catch((e) => (e as FetchPageError).problem)).toBe('address');
  });
});
