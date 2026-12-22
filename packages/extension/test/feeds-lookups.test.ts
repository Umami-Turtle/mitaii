// @vitest-environment jsdom
/** W65: the feeds in the reader (READ-15), and the lookup history taken along (DICT-33). */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { getURL: (p: string) => p, onMessage: { addListener() {} } },
    permissions: { contains: async () => false, request: async () => false },
    storage: { local: { get: async (k: string) => (k in store ? { [k]: structuredClone(store[k]) } : {}), set: async (v: object) => void Object.assign(store, structuredClone(v)) }, onChanged: { addListener() {}, removeListener() {} } },
  },
}));

const F = await import('../lib/reader/feeds.ts');
const { FetchPageError } = await import('../lib/reader/fetch-page.ts');
const H = await import('../lib/dictionaries/history.ts');
const O = await import('../lib/dictionaries/history-out.ts');

const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">
<channel><title>Die Zeitung</title><link>https://news.example/</link><language>de-DE</language>
<item><title>Älter &amp; kurz</title><link>https://news.example/a</link><description>&lt;p&gt;Kurz.&lt;/p&gt;</description><pubDate>Mon, 21 Dec 2026 08:00:00 GMT</pubDate></item>
<item><media:title>nicht das</media:title><title><![CDATA[Neuer <b>Artikel</b>]]></title><link>/b</link><description>Vorspann</description>
<content:encoded><![CDATA[<p>Erster Absatz.</p><script>x()</script><p>Zweiter Absatz.</p>]]></content:encoded><pubDate>Tue, 22 Dec 2026 08:00:00 GMT</pubDate></item>
<item><title>Doppelt</title><link>https://news.example/a</link></item>
<item><title>Kein Netz</title><link>javascript:alert(1)</link></item>
<item><title>Nur guid</title><guid>https://news.example/c</guid></item>
</channel></rss>`;
const atom = `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="ja"><title>日記</title>
<entry><title type="html">&lt;i&gt;雨&lt;/i&gt;の日</title><link rel="self" href="https://b.example/x.atom"/><link href="https://b.example/1"/><updated>2026-12-20T10:00:00Z</updated>
<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>雨が降る。</p><p>傘を持つ。</p></div></content></entry></feed>`;
const rdf = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel rdf:about="https://c.example/"><title>新聞</title><dc:language>ja</dc:language></channel>
<item rdf:about="https://c.example/1"><title>記事</title><link>https://c.example/1</link><description>短い。</description><dc:date>2026-12-19T00:00:00+09:00</dc:date></item></rdf:RDF>`;

describe('reading a feed', () => {
  it('reads RSS: title, language, whole text, newest first, only web addresses, each once', () => {
    const feed = F.parseFeed(rss, 'https://news.example/rss')!;
    expect(feed).toMatchObject({ title: 'Die Zeitung', lang: 'de' });
    expect(feed.articles.map((a) => a.url)).toEqual(['https://news.example/b', 'https://news.example/a', 'https://news.example/c']);
    expect(feed.articles[0]).toMatchObject({ title: 'Neuer Artikel', text: 'Erster Absatz.\nZweiter Absatz.' });
    expect(feed.articles[1]!.title).toBe('Älter & kurz');
  });
  it('reads Atom and RSS 1.0', () => {
    expect(F.parseFeed(atom, 'https://b.example/x.atom')).toEqual({ title: '日記', lang: 'ja', articles: [{ url: 'https://b.example/1', title: '雨の日', text: '雨が降る。\n傘を持つ。', at: Date.parse('2026-12-20T10:00:00Z') }] });
    expect(F.parseFeed(rdf, 'https://c.example/rdf')).toMatchObject({ title: '新聞', lang: 'ja', articles: [{ title: '記事', text: '短い。' }] });
  });
  it('is no feed: a page, other XML, broken XML', () => {
    expect(F.parseFeed('<!doctype html><p>x', 'https://a.example/')).toBeUndefined();
    expect(F.parseFeed('<svg xmlns="http://www.w3.org/2000/svg"/>', 'https://a.example/')).toBeUndefined();
  });
});

const page = (html: string, url: string) => ({ kind: 'page' as const, html, url });

describe('adding a feed', () => {
  beforeEach(() => void delete store[F.FEEDS_KEY]);
  const site = '<head><link rel="alternate" type="application/rss+xml" href="//feeds.example/rss"></head>';

  it('finds the feed a page names', async () => {
    const feed = await F.findFeed('https://news.example/', 'de', async (u) => page(u.includes('feeds.') ? rss : site, u));
    expect(feed).toMatchObject({ url: 'https://feeds.example/rss', title: 'Die Zeitung', lang: 'de' });
  });
  it('says where the feed is when its site is not allowed yet, and when there is none', async () => {
    const refused = F.findFeed('https://news.example/', 'de', async (u) => {
      if (u.includes('feeds.')) throw new FetchPageError('access');
      return page(site, u);
    });
    await expect(refused).rejects.toMatchObject({ problem: 'access', next: 'https://feeds.example/rss' });
    await expect(F.findFeed('https://news.example/', 'de', async (u) => page('<p>x', u))).rejects.toMatchObject({ problem: 'none' });
  });
  it('keeps feeds once, brings them up to date, keeps old articles when a site is down, and backs up the list', async () => {
    const feed = await F.findFeed('https://news.example/rss', 'de', async (u) => page(rss, u));
    await F.addFeed(feed);
    expect(await F.addFeed(feed)).toHaveLength(1);
    const down = await F.refreshFeed(feed, async () => {
      throw new FetchPageError('unreachable');
    });
    expect(down).toMatchObject({ failed: true, checked: feed.checked });
    expect(down.articles).toHaveLength(3);
    const back = await F.refreshFeed(down, async (u) => page(rss, u));
    expect(back.failed).toBeUndefined();
    const saved = await F.dumpFeeds();
    expect(JSON.stringify(saved)).not.toContain('Absatz');
    await F.removeFeed(feed.url);
    expect(await F.dumpFeeds()).toBeUndefined();
    expect(await F.restoreFeeds(saved)).toBe(1);
    expect((await F.loadFeeds())[0]).toMatchObject({ url: feed.url, articles: [] });
    expect(await F.restoreFeeds([{ url: 'javascript:1' }, null, 'x'])).toBe(0);
  });
});

describe('what the learner knows of the articles', () => {
  const words = (n: number, word: string) => Array.from({ length: n }, () => word).join(' ');
  const token = (text: string, start: number) => ({ text, start, end: start + text.length, isWord: true, itemKey: `de:${text}` });
  const analyze = async (_: string, lines: string[]) => ({ lines: lines.map((l) => [...l.matchAll(/\S+/g)].map((m) => token(m[0], m.index))) }) as never;
  const feed = (articles: { url: string; title: string; text: string; at?: number }[]) => ({ url: 'https://f.example/', title: 'F', lang: 'de', added: 1, articles });

  it('measures title and preview, says nothing of short ones, and orders by the share known', async () => {
    const all = await F.measureArticles(
      [
        feed([
          { url: 'https://f.example/hard', title: 'neu', text: words(19, 'neu'), at: 9 },
          { url: 'https://f.example/half', title: 'alt', text: `${words(9, 'alt')}\n${words(10, 'neu')}`, at: 1 },
          { url: 'https://f.example/short', title: 'alt alt', text: '', at: 10 },
          { url: 'https://f.example/easy', title: 'alt', text: words(19, 'alt'), at: 2 },
        ]),
      ],
      { analyze, states: async () => ({ 'de:alt': 'known', 'de:neu': 'new' }) },
    );
    expect(all.map((a) => a.known)).toEqual([0, 0.5, undefined, 1]);
    const order = (by: 'known' | 'newest') => F.sortArticles(all, by).map((a) => a.article.url.split('/').pop());
    expect(order('known')).toEqual(['easy', 'half', 'hard', 'short']);
    expect(order('newest')).toEqual(['short', 'hard', 'easy', 'half']);
  });
});

describe('the lookup history taken along', () => {
  const look = (word: string, more: object = {}) => ({ lang: 'de', word, sentence: `Ich sehe ${word}, dort.`, at: 1000, title: 'Film', url: 'https://v.example/1', ...more });
  const hit = (headword: string, reading?: string, itemKey = `de:${headword}`) => ({ id: 7, itemKey, how: 'word', matched: headword, state: 'new', entry: { headword, reading, pos: ['noun'], senses: [{ glosses: ['a', 'b'] }] } }) as never;

  it('writes a table with every fact, quotes kept', () => {
    const csv = O.lookupsCsv([look('Haus', { text: 'Häuser', startMs: 61_400, sentence: 'Er sagte: "Häuser, viele".' })], ['W', 'F', 'R', 'S', 'T', 'A', 'M', 'L', 'D']);
    const rows = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    expect(rows[0]).toBe('W,F,R,S,T,A,M,L,D');
    expect(rows[1]).toBe('Haus,Häuser,,"Er sagte: ""Häuser, viele"".",Film,https://v.example/1,61,de,1970-01-01T00:00:01.000Z');
  });
  it('goes into backups and comes back, broken rows left out', async () => {
    await H.addLookup(look('Baum', { at: 5000 }));
    await H.addLookup(look('Haus', { at: 6000, startMs: 3000, site: 'youtube' }));
    const saved = (await O.dumpLookups())!;
    expect(saved.map((r) => r.word)).toEqual(['Haus', 'Baum']);
    expect(saved[0]).not.toHaveProperty('id');
    await H.clearLookups();
    expect(await O.dumpLookups()).toBeUndefined();
    expect(await O.restoreLookups([...saved, null, { word: 'x' }])).toBe(2);
    expect((await H.listLookups())[0]).toMatchObject({ word: 'Haus', at: 6000, startMs: 3000, site: 'youtube' });
  });
  it('makes one card per word, with the sentence, the moment and the right reading', async () => {
    const mined: { headword: string; gloss?: string; reading?: string; scene: { sentence: string; marks: number[][]; source: { site: string; startMs: number } } }[] = [];
    const result = await O.lookupsToCards([look('Haus', { at: 1 }), look('Haus', { at: 2, sentence: '' }), look('生物', { lang: 'ja', reading: 'なまもの', sentence: '生物を食べる', site: 'youtube', startMs: 5000 }), look('Unbekannt')], {
      search: async (_, word) => (word === '生物' ? [hit('生物', 'せいぶつ', 'a'), hit('生物', 'なまもの', 'b')] : word === 'Haus' ? [hit('Haus')] : Promise.reject(new Error('no pack'))),
      mine: async (card) => (mined.push(card as never), { outcome: card.headword === 'Haus' ? 'duplicate' : 'created', undo: card.headword }),
    });
    expect(result).toEqual({ made: 2, there: 1, undo: expect.arrayContaining(['生物', 'Unbekannt']) });
    expect(mined).toHaveLength(3);
    expect(mined.find((c) => c.headword === 'Haus')!.scene.sentence).toBe('Ich sehe Haus, dort.');
    expect(mined.find((c) => c.headword === '生物')).toMatchObject({ itemKey: 'b', reading: 'なまもの', gloss: 'a; b', scene: { marks: [[0, 2]], source: { site: 'youtube', startMs: 5000 } } });
    expect(mined.find((c) => c.headword === 'Unbekannt')!.gloss).toBeUndefined();
  });
});
