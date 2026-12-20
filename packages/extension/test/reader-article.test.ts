// @vitest-environment jsdom
/**
 * Web pages in the reader (wave 10, W52): article mode on saved sample pages (READ-02: the text
 * without menus, adverts, comments and footer; headings, title, source link and pictures by choice),
 * selections (READ-20), the hand-over from the right-click menu to the reader tab (`inbox.ts`) and
 * the menu's click in the background (`context-menu.ts`).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, unknown>();
const scripting = { executeScript: vi.fn() };
const tabs = { create: vi.fn(async (o: unknown) => o), query: vi.fn(async () => []) };
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string | null) => (key === null ? Object.fromEntries(stored) : stored.has(key) ? { [key]: stored.get(key) } : {}),
        set: async (items: Record<string, unknown>) => void Object.entries(items).forEach(([k, v]) => stored.set(k, v)),
        remove: async (keys: string | string[]) => void [keys].flat().forEach((k) => stored.delete(k)),
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
    scripting,
    tabs,
  },
}));

const { fromArticle, fromSelection, siteOf } = await import('../lib/reader/article.ts');
const { putInbox, takeInbox, sweepInbox, INBOX_PREFIX } = await import('../lib/reader/inbox.ts');
const { readFromTab, MENU_PAGE, MENU_SELECTION } = await import('../lib/reader/context-menu.ts');

const fixture = (name: string) => readFileSync(resolve(__dirname, 'fixtures/reader', name), 'utf8');
const body = (html: string) => new DOMParser().parseFromString(html, 'text/html').body;

describe('article mode (READ-02)', () => {
  it('keeps the article of a news page and leaves out menus, adverts, related links, comments and footer', async () => {
    const opened = await fromArticle({ html: fixture('news-de.html'), url: 'https://www.taler-tageblatt.example/region/bahn?id=7' }, 'en');
    const { doc } = opened;
    expect(doc.kind).toBe('article');
    expect(doc.title).toBe('Neue Bahnlinie verbindet zwei Dörfer');
    expect(doc.lang).toBe('de');
    expect(doc.source).toMatchObject({ url: 'https://www.taler-tageblatt.example/region/bahn?id=7', site: 'Taler Tageblatt' });
    expect(doc.author ?? doc.source?.byline).toMatch(/Anna Berger/);
    const text = body(opened.chapters[0]!).textContent!;
    expect(text).toContain('Seit Montag fährt wieder ein Zug');
    expect(text).toContain('Die Region hofft');
    for (const gone of ['Anzeige', 'Politik', 'Impressum', 'Mehr zum Thema', 'Kommentare', 'Lärm', 'tracker']) expect(text).not.toContain(gone);
  });

  it('keeps the headings, the title at the top and the links as plain text', async () => {
    const opened = await fromArticle({ html: fixture('news-de.html'), url: 'https://taler-tageblatt.example/bahn' }, 'en');
    const root = body(opened.chapters[0]!);
    const headings = [...root.querySelectorAll('h1, h2, h3')].map((h) => h.textContent?.trim());
    expect(headings[0]).toBe('Neue Bahnlinie verbindet zwei Dörfer');
    expect(headings).toContain('Ein Zug pro Stunde');
    expect(root.querySelector('a')).toBeNull();
    expect(root.textContent).toContain('Seite mit dem Fahrplan');
  });

  it('takes the site’s name off the title after a dash, when the page’s heading is the headline', async () => {
    const paragraph = 'Die Stadt hat am Montag eine neue Brücke über den Fluss eröffnet, und viele Menschen kamen schon am Morgen. '.repeat(4);
    const html = `<html lang="de"><head><title>Neue Brücke über den Fluss – Stadtzeitung</title></head><body><nav>Startseite Politik</nav><article><h1>Neue Brücke über den Fluss</h1><p>${paragraph}</p><h2>Was die Menschen sagen</h2><p>${paragraph}</p></article></body></html>`;
    const opened = await fromArticle({ html, url: 'https://stadtzeitung.example/bruecke' }, 'en');
    expect(opened.doc.title).toBe('Neue Brücke über den Fluss');
    const headings = [...body(opened.chapters[0]!).querySelectorAll('h1, h2')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(['Neue Brücke über den Fluss', 'Was die Menschen sagen']);
    // A title that is not "heading + separator + more" is kept as it is.
    const other = await fromArticle({ html: html.replace('<h1>Neue Brücke über den Fluss</h1>', '<h1>Neue Brücke</h1>').replace('– Stadtzeitung', 'wird eröffnet'), url: 'https://stadtzeitung.example/b' }, 'en');
    expect(other.doc.title).toBe('Neue Brücke über den Fluss wird eröffnet');
  });

  it('keeps pictures, with the page’s address, to be shown only when the learner asks', async () => {
    const opened = await fromArticle({ html: fixture('news-de.html'), url: 'https://taler-tageblatt.example/region/bahn' }, 'en');
    expect(opened.doc.remoteImages).toBe(1);
    expect(opened.chapters[0]).toContain('https://taler-tageblatt.example/bilder/zug.jpg');
    // Not loaded until asked: no live `src` pointing at the web.
    expect(body(opened.chapters[0]!).querySelector('img[src^="https:"]')).toBeNull();
  });

  it('reads a Japanese blog post with its furigana and the page’s language', async () => {
    const opened = await fromArticle({ html: fixture('blog-ja.html'), url: 'https://yama.example/2025/fuji' }, 'de');
    expect(opened.doc.lang).toBe('ja');
    expect(opened.doc.source?.site).toBe('yama.example');
    const root = body(opened.chapters[0]!);
    expect(root.textContent).toContain('八合目の山小屋');
    expect(root.querySelector('ruby rt')?.textContent).toBe('ふじさん');
    expect(root.textContent).not.toContain('プロフィール');
    expect(root.textContent).not.toContain('Copyright');
  });

  it('reads a page with no article in it whole, without its navigation', async () => {
    const html = '<html><body><nav>Menü Start</nav><p>Kurz.</p><p>Noch ein Satz hier.</p><footer>Fuß</footer></body></html>';
    const opened = await fromArticle({ html, url: 'https://x.example/', title: 'Tab title' }, 'de', async () => ({ Readability: class { parse() { return null; } } }) as never);
    const text = body(opened.chapters[0]!).textContent!;
    expect(text).toContain('Noch ein Satz hier.');
    expect(text).not.toContain('Menü');
    expect(text).not.toContain('Fuß');
    expect(opened.doc.title).toBe('Tab title');
  });

  it('says an empty page is empty', async () => {
    await expect(fromArticle({ html: '<html><body><nav>Menü</nav></body></html>', url: 'https://x.example/' }, 'de')).rejects.toMatchObject({ reason: 'empty' });
  });

  it('names the site by its host without www', () => {
    expect(siteOf('https://www.example.org/a')).toBe('example.org');
    expect(siteOf('https://example.org/a', '  Example News ')).toBe('Example News');
  });
});

describe('selections (READ-20)', () => {
  it('keeps the selection’s paragraphs, furigana and source page', () => {
    const opened = fromSelection({ text: '東京へ行く。\n\n電車で。', html: '<p><ruby>東京<rt>とうきょう</rt></ruby>へ行く。</p><p>電車で。</p>' }, 'de', { url: 'https://www.nhk.example/news/1', lang: 'ja' });
    expect(opened.doc.kind).toBe('text');
    expect(opened.doc.lang).toBe('ja');
    expect(opened.doc.source).toEqual({ url: 'https://www.nhk.example/news/1', site: 'nhk.example' });
    const root = body(opened.chapters[0]!);
    expect(root.querySelectorAll('p')).toHaveLength(2);
    expect(root.querySelector('rt')?.textContent).toBe('とうきょう');
  });

  it('makes a paragraph of each line of plain selected text', () => {
    const opened = fromSelection({ text: 'Erste Zeile.\nZweite Zeile.' }, 'de', {});
    expect(body(opened.chapters[0]!).querySelectorAll('p')).toHaveLength(2);
    expect(opened.doc.source).toBeUndefined();
  });

  it('refuses an empty selection', () => {
    expect(() => fromSelection({ text: '  ', html: '<span> </span>' }, 'de', {})).toThrow();
  });
});

describe('the right-click menu and the reader inbox (READ-20)', () => {
  beforeEach(() => {
    stored.clear();
    scripting.executeScript.mockReset();
    tabs.create.mockClear();
  });

  it('hands an item over once, and sweeps old ones', async () => {
    await putInbox({ kind: 'selection', text: 'Hallo', at: Date.now() }, 'a');
    await putInbox({ kind: 'page', html: '<p>x</p>', at: Date.now() - 2 * 86_400_000 }, 'old');
    expect(await sweepInbox()).toBe(1);
    expect((await takeInbox('a'))?.text).toBe('Hallo');
    expect(await takeInbox('a')).toBeUndefined();
  });

  it('reads the selection from the tab and opens a reader tab next to it', async () => {
    scripting.executeScript.mockResolvedValue([{ result: { text: 'Guten Tag.', html: '<p>Guten Tag.</p>', url: 'https://x.example/', title: 'X', lang: 'de' } }]);
    const id = await readFromTab(MENU_SELECTION, { selectionText: 'Guten Tag.', frameId: 0 }, { id: 4, index: 2 } as never);
    expect(scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 4, frameIds: [0] }, args: [expect.any(Number)] }));
    expect(tabs.create).toHaveBeenCalledWith({ url: `chrome-extension://test/reader.html?inbox=${id}`, index: 3, openerTabId: 4 });
    expect(stored.get(`${INBOX_PREFIX}${id}`)).toMatchObject({ kind: 'selection', text: 'Guten Tag.', lang: 'de' });
  });

  it('falls back to the menu’s own selection text on a page extensions may not read, and says so for a page', async () => {
    scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    const one = await readFromTab(MENU_SELECTION, { selectionText: 'Bonjour', pageUrl: 'https://addons.example/' }, { id: 1, index: 0 } as never);
    expect(stored.get(`${INBOX_PREFIX}${one}`)).toMatchObject({ text: 'Bonjour', url: 'https://addons.example/' });
    expect((stored.get(`${INBOX_PREFIX}${one}`) as { problem?: string }).problem).toBeUndefined();
    const two = await readFromTab(MENU_PAGE, { pageUrl: 'https://addons.example/' }, { id: 1, index: 0 } as never);
    expect(stored.get(`${INBOX_PREFIX}${two}`)).toMatchObject({ kind: 'page', problem: 'blocked' });
  });

  it('ignores other menus’ items', async () => {
    expect(await readFromTab('someone-else', {}, undefined)).toBeUndefined();
    expect(tabs.create).not.toHaveBeenCalled();
  });
});
