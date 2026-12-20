// @vitest-environment jsdom
/**
 * The reader's text area, wave 10 (W52): the word cursor (READ-19: `]` and `[` word by word, the line
 * keys sentence by sentence, the popup on the word, E saving it, B asking for a bookmark), pages
 * (READ-05: the page of a place, the place kept when the page size or the view changes, the edge
 * of the chapter), highlights' places from a selection (READ-07) and sentences for reading aloud
 * (READ-11). jsdom has no layout: a fake one puts each paragraph 100 px tall, in columns 800 px wide
 * when paged.
 */
import type { Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult, Request } from '../lib/protocol.ts';

const sent: Request[] = [];
const fakeBrowser = {
  storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  runtime: {
    getURL: (p: string) => `chrome-extension://test${p}`,
    sendMessage: vi.fn(async (r: Request) => {
      sent.push(r);
      if (r.type === 'mine') return { ok: true, value: { outcome: 'created', card: { scenes: [{}], itemKey: (r as { card: { itemKey: string } }).card.itemKey }, state: 'learning' } };
      if (r.type === 'exposures') return { ok: true, value: {} };
      return { ok: true, value: (r.type as string) === 'dict:lookup' ? [] : (r.type as string) === 'dict:chars' ? {} : null };
    }),
  },
  i18n: { getUILanguage: () => 'en-US' },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

class FakeObserver {
  constructor(private cb: IntersectionObserverCallback) {
    observers.push(this);
  }
  els: Element[] = [];
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
  unobserve() {}
  fire() {
    this.cb(this.els.map((target) => ({ target, isIntersecting: true })) as unknown as IntersectionObserverEntry[], this as never);
  }
}
const observers: FakeObserver[] = [];
vi.stubGlobal('IntersectionObserver', FakeObserver);

// The fake layout.
const geo = { width: 800, height: 300, scrollTop: 0, scrollLeft: 0 };
const paged = () => document.querySelector('.reader-scroller')?.classList.contains('paged') ?? false;
const perPage = () => Math.max(1, Math.floor(geo.height / 100));
const vertical = () => document.querySelector('.reader-scroller')?.classList.contains('vertical') ?? false;
function blockRect(i: number): DOMRect {
  // Vertical pages run down the scroller (pages one under the other), lines right to left in each.
  if (paged() && vertical()) {
    const page = Math.floor(i / 3);
    return new DOMRect(geo.width - 100 * ((i % 3) + 1), page * geo.height - geo.scrollTop, 100, geo.height - 40);
  }
  if (paged()) {
    const page = Math.floor(i / perPage());
    const top = (i % perPage()) * 100;
    const left = page * geo.width - geo.scrollLeft;
    return new DOMRect(left, top, geo.width - 40, 100);
  }
  return new DOMRect(0, i * 100 - geo.scrollTop, 600, 100);
}
function rectOf(node: Node | null): DOMRect {
  const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
  if (el?.classList?.contains('reader-scroller')) return new DOMRect(0, 0, geo.width, geo.height);
  const b = el?.closest?.('[data-b]') as HTMLElement | null;
  return b ? blockRect(Number(b.dataset.b)) : new DOMRect(0, 0, 0, 0);
}
Element.prototype.getBoundingClientRect = function () {
  return rectOf(this);
};
Element.prototype.getClientRects = function () {
  const r = rectOf(this);
  return Object.assign([r], { item: () => r }) as unknown as DOMRectList;
};
Element.prototype.scrollIntoView = function () {
  const b = (this as HTMLElement).closest?.('[data-b]') as HTMLElement | null;
  if (b && !paged()) geo.scrollTop = Number(b.dataset.b) * 100;
};
Range.prototype.getBoundingClientRect = function () {
  return rectOf(this.startContainer);
};
vi.stubGlobal('DOMRect', class {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
  toJSON() {}
});

const { ReaderView } = await import('../lib/reader/view.ts');

const tok = (text: string, start: number, over: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: /\p{L}/u.test(text), ...over });
function analyze(_lang: string, lines: string[]): Promise<AnalyzeResult> {
  const tokens = lines.map((line) => [...line.matchAll(/\p{L}+|[^\p{L}]+/gu)].map((m) => tok(m[0], m.index!, /\p{L}/u.test(m[0]) ? { itemKey: m[0].toLowerCase(), lemma: m[0].toLowerCase(), entryIds: [1], gloss: `gloss ${m[0]}` } : {})));
  return Promise.resolve({ lines: tokens, states: {} });
}

const views: { destroy(): void }[] = [];
function setUp(options: { paged?: boolean } = {}) {
  document.body.innerHTML = `<div class="reader-scroller${options.paged ? ' paged' : ''}"><div class="reader-content"></div></div>`;
  const scroller = document.querySelector<HTMLElement>('.reader-scroller')!;
  const content = document.querySelector<HTMLElement>('.reader-content')!;
  Object.defineProperty(scroller, 'clientHeight', { get: () => geo.height });
  Object.defineProperty(scroller, 'clientWidth', { get: () => geo.width });
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 10000 });
  Object.defineProperty(scroller, 'scrollWidth', { get: () => 100000 });
  Object.defineProperty(scroller, 'scrollTop', { get: () => geo.scrollTop, set: (v: number) => void (geo.scrollTop = v) });
  Object.defineProperty(scroller, 'scrollLeft', { get: () => geo.scrollLeft, set: (v: number) => void (geo.scrollLeft = v) });
  scroller.scrollBy = (o?: ScrollToOptions | number) => void (typeof o === 'object' && (geo.scrollTop += o.top ?? 0));
  const events = { cursor: [] as (string | undefined)[], edges: [] as number[], bookmarks: 0, pages: [] as [number, number][], positions: [] as number[] };
  const view = new ReaderView({
    scroller,
    content,
    lang: 'de',
    docId: 'doc1',
    title: 'Ein Text',
    hoverDelayMs: 10,
    readings: false,
    chineseReading: 'pinyin',
    popupTheme: 'light',
    onToast: () => {},
    onPosition: (block) => events.positions.push(block),
    onRead: () => {},
    placeUrl: (c, b) => `chrome-extension://test/reader.html?doc=doc1&ch=${c}&b=${b}`,
    analyze,
    onCursor: (w) => events.cursor.push(w?.text),
    onEdge: (d) => events.edges.push(d),
    onBookmarkKey: () => events.bookmarks++,
    onPage: (p, n) => events.pages.push([p, n]),
  });
  views.push(view);
  return { view, scroller, content, events };
}
const settle = () => new Promise((r) => setTimeout(r, 40));
const press = (key: string, init: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `<p>Absatz ${i} hat Wörter. Zweiter Satz hier.</p>`).join('');

beforeEach(() => {
  sent.length = 0;
  observers.length = 0;
  Object.assign(geo, { width: 800, height: 300, scrollTop: 0, scrollLeft: 0 });
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.querySelectorAll('[data-mitaii]').forEach((n) => n.remove());
});

describe('the word cursor (READ-19)', () => {
  it('starts on the first word on screen and goes word by word with ] and [', async () => {
    const { view, content, events } = setUp();
    view.show(paragraphs(5), 0);
    for (const o of observers) o.fire();
    await settle();
    press(']');
    await settle();
    expect(events.cursor.at(-1)).toBe('Absatz');
    expect(content.querySelector('.w.cursor')?.textContent).toBe('Absatz');
    press(']');
    await settle();
    expect(events.cursor.at(-1)).toBe('hat');
    press('[');
    await settle();
    expect(events.cursor.at(-1)).toBe('Absatz');
    expect(view.cursorPlace).toEqual({ block: 0, offset: 0 });
  });

  it('goes sentence by sentence with the line keys, into the next paragraph', async () => {
    const { view, events } = setUp();
    view.show(paragraphs(5), 0);
    for (const o of observers) o.fire();
    await settle();
    press(']');
    await settle();
    press('d');
    await settle();
    expect(events.cursor.at(-1)).toBe('Zweiter');
    press('d');
    await settle();
    expect(events.cursor.at(-1)).toBe('Absatz');
    expect(view.cursorPlace?.block).toBe(1);
    press('a');
    await settle();
    expect(events.cursor.at(-1)).toBe('Zweiter');
    expect(view.cursorPlace?.block).toBe(0);
  });

  it('opens the word’s popup, saves it with E, and asks for a bookmark with B', async () => {
    const { view, events } = setUp();
    view.show(paragraphs(3), 0);
    for (const o of observers) o.fire();
    await settle();
    press(']');
    await settle();
    expect(view.isOpen).toBe(true);
    press('e');
    await settle();
    const mine = sent.find((r) => r.type === 'mine') as { card: { headword: string; scene: { sentence: string } } } | undefined;
    expect(mine?.card.headword).toBe('absatz');
    expect(mine?.card.scene.sentence).toBe('Absatz 0 hat Wörter.');
    press('b');
    expect(events.bookmarks).toBe(1);
  });

  it('leaves the keys to a field being typed in', async () => {
    const { view, events } = setUp();
    view.show(paragraphs(2), 0);
    await settle();
    const field = document.createElement('textarea');
    document.body.append(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }));
    await settle();
    expect(events.cursor.filter(Boolean)).toEqual([]);
  });
});

describe('pages (READ-05)', () => {
  it('turns to the page a place is on, and counts the chapter’s pages', async () => {
    const { view } = setUp({ paged: true });
    view.show(paragraphs(10), 0);
    await settle();
    expect(view.pages).toBe(4);
    view.goToPlace({ block: 7, offset: 3 });
    expect(geo.scrollLeft).toBe(1600);
    expect(view.page).toBe(2);
    expect(view.exactPlace()).toEqual({ block: 7, offset: 3 });
  });

  it('keeps the same place when the page size changes and when paging is turned off', async () => {
    const { view, scroller, events } = setUp({ paged: true });
    view.show(paragraphs(12), 0, { block: 7, offset: 3 });
    await settle();
    expect(view.page).toBe(2);
    // Taller pages: five paragraphs each, so paragraph 7 is on the second page.
    geo.height = 500;
    view.relayout({ block: 7, offset: 3 });
    expect(view.page).toBe(1);
    expect(geo.scrollLeft).toBe(800);
    expect(events.pages.at(-1)).toEqual([1, 3]);
    // Smaller pages, the place still on the first page: the new count is told all the same.
    view.relayout({ block: 0, offset: 0 });
    expect(events.pages.at(-1)).toEqual([0, 3]);
    geo.height = 400;
    view.relayout({ block: 0, offset: 0 });
    expect(events.pages.at(-1)).toEqual([0, 3]);
    geo.height = 200;
    view.relayout({ block: 0, offset: 0 });
    expect(events.pages.at(-1)).toEqual([0, 6]);
    view.relayout({ block: 7, offset: 3 });
    // Scrolling again: paragraph 7 at the top.
    scroller.classList.remove('paged');
    view.relayout(view.exactPlace());
    expect(geo.scrollTop).toBe(700);
    expect(view.exactPlace()).toEqual({ block: 7, offset: 3 });
  });

  it('turns pages with keys and asks for the next chapter at the last page', async () => {
    const { view, events } = setUp({ paged: true });
    view.show(paragraphs(6), 0);
    await settle();
    press('PageDown');
    expect(view.page).toBe(1);
    press('ArrowRight');
    expect(view.page).toBe(1);
    expect(events.edges).toEqual([1]);
    press('ArrowLeft');
    expect(view.page).toBe(0);
    press('PageUp');
    expect(events.edges).toEqual([1, -1]);
  });

  it('pages right to left in vertical text: the left arrow is the next page', async () => {
    const { view, scroller } = setUp({ paged: true });
    scroller.classList.add('vertical');
    view.show(paragraphs(9), 0);
    await settle();
    expect(view.pages).toBe(3);
    press('ArrowLeft');
    expect(view.page).toBe(1);
    expect(geo.scrollTop).toBe(300);
    press('ArrowRight');
    expect(view.page).toBe(0);
  });
});

describe('places in the text (READ-07, READ-11)', () => {
  it('turns a selection into paragraph places for a highlight', async () => {
    const { view, content } = setUp();
    view.show(paragraphs(3), 0);
    for (const o of observers) o.fire();
    await settle();
    const p1 = content.querySelectorAll('p')[1]!;
    const range = document.createRange();
    const walker = document.createTreeWalker(p1, NodeFilter.SHOW_TEXT);
    const first = walker.nextNode()!;
    range.setStart(first, 0);
    range.setEnd(first, first.textContent!.length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const sel = view.selection();
    expect(sel).toMatchObject({ block: 1, start: 0, endBlock: 1 });
    expect(sel!.text).toBe(first.textContent);
  });

  it('finds sentences forwards and backwards across paragraphs', async () => {
    const { view } = setUp();
    view.show(paragraphs(2), 0);
    await settle();
    const s = view.sentenceAt({ block: 0, offset: 0 })!;
    expect(s.text).toBe('Absatz 0 hat Wörter.');
    const next = view.sentenceNext(s, 1)!;
    expect(next.text.trim()).toBe('Zweiter Satz hier.');
    const third = view.sentenceNext(next, 1)!;
    expect(third).toMatchObject({ block: 1, text: 'Absatz 1 hat Wörter.' });
    expect(view.sentenceNext(third, -1)?.text.trim()).toBe('Zweiter Satz hier.');
    expect(await view.wordsIn(s)).toEqual([
      [0, 6],
      [9, 12],
      [13, 19],
    ]);
  });
});

describe('stored pictures', () => {
  it('shows a stored text’s pictures: the book’s own, and pictures from the web only when asked', async () => {
    const { sanitizeHtml } = await import('../lib/reader/sanitize.ts');
    // As stored at import: cleaned once.
    const stored = sanitizeHtml('<p>Vorher.</p><p><img src="img/a.png" alt="Bild A"></p><p><img src="https://example.com/b.png" alt=""></p><p>Nachher.</p>', { remoteImages: true, base: 'OPS/c1.xhtml', hasResource: (p) => p === 'OPS/img/a.png' }).html;
    expect(stored).toContain('data-res="OPS/img/a.png"');
    const { view, content } = setUp();
    view.show(stored, 0, { files: new Map([['OPS/img/a.png', 'blob:test/a']]) });
    await settle();
    expect([...content.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:test/a']);
    // The picture from the web, not asked for, still holds its paragraph's place.
    expect(content.querySelectorAll('[data-missing-picture]')).toHaveLength(1);
    expect(view.blockCount).toBe(4);
    view.show(stored, 0, { files: new Map([['OPS/img/a.png', 'blob:test/a']]), remoteImages: true });
    await settle();
    expect([...content.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:test/a', 'https://example.com/b.png']);
    expect(view.blockCount).toBe(4);
  });
});

describe('the place kept', () => {
  it('tells the place at once when the page is left, not only once scrolling has stopped', async () => {
    const { view, scroller, events } = setUp();
    view.show(paragraphs(20), 0);
    for (const o of observers) o.fire();
    await settle();
    geo.scrollTop = 700;
    scroller.dispatchEvent(new Event('scroll'));
    // Left right away: the timer that waits for scrolling to stop has not run.
    view.flushPosition();
    expect(events.positions.at(-1)).toBe(7);
    const told = events.positions.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(events.positions).toHaveLength(told);
  });
});
