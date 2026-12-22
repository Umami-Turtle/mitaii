// @vitest-environment jsdom
/**
 * The reader's text area (lib/reader/view.ts, W46) against a fake background: paragraphs analysed as
 * they come near, words coloured by state, the popup on hover and click, E saving a card with the
 * sentence and its paragraph (READ-03), furigana choosing the entry (READ-18) and hidden over known
 * words, "Mark page as read" counting each paragraph once without looked-up words (READ-16), and the
 * popup beside vertical text (READ-05).
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult, Request } from '../lib/protocol.ts';

const sent: Request[] = [];
const replies: Partial<Record<string, (r: Request) => unknown>> = {};
const fakeBrowser = {
  storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  runtime: {
    getURL: (p: string) => `chrome-extension://test${p}`,
    sendMessage: vi.fn(async (r: Request) => {
      sent.push(r);
      const reply = replies[r.type];
      return { ok: true, value: reply ? reply(r) : (r.type as string) === 'dict:lookup' ? [] : (r.type as string) === 'dict:chars' ? {} : null };
    }),
  },
  i18n: { getUILanguage: () => 'en-US' },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

// jsdom has no layout: each paragraph is 100 px tall, one under the other; the screen shows 0–300.
let scrollTop = 0;
const observed: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
class FakeObserver {
  els: Element[] = [];
  constructor(private cb: IntersectionObserverCallback) {
    observed.push(this as unknown as { cb: IntersectionObserverCallback; els: Element[] });
  }
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
  unobserve() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);
/** Tells every observer that the paragraphs between `from` and `to` px are on (or near) screen. */
function intersect() {
  for (const o of observed) o.cb(o.els.map((target) => ({ target, isIntersecting: rect(target).bottom > -1000 && rect(target).top < 1300 })) as unknown as IntersectionObserverEntry[], o as never);
}
function rect(el: Element): DOMRect {
  const b = (el as HTMLElement).closest?.('[data-b]') as HTMLElement | null;
  if (el.classList?.contains('reader-scroller')) return { top: 0, bottom: 300, left: 0, right: 800, width: 800, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  const i = Number(b?.dataset.b ?? 0);
  const top = i * 100 - scrollTop;
  return { top, bottom: top + 100, left: 0, right: 600, width: 600, height: 100, x: 0, y: top, toJSON() {} } as DOMRect;
}
Element.prototype.getBoundingClientRect = function () {
  return rect(this);
};
Element.prototype.scrollIntoView = function () {};
Range.prototype.getBoundingClientRect = function () {
  return rect(document.body);
};

const { ReaderView } = await import('../lib/reader/view.ts');
const { placeBeside } = await import('../lib/word-popup-placement.ts');

const tok = (text: string, start: number, over: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: /\p{L}/u.test(text), ...over });
/** A toy analyser: words split at spaces and punctuation, keyed by their lower-case text. */
function splitWords(line: string): Token[] {
  const out: Token[] = [];
  for (const m of line.matchAll(/\p{L}+|[^\p{L}]+/gu)) out.push(tok(m[0], m.index!, /\p{L}/u.test(m[0]) ? { itemKey: m[0].toLowerCase(), lemma: m[0].toLowerCase(), entryIds: [1], gloss: `gloss ${m[0]}` } : {}));
  return out;
}

const states: Record<string, KnowledgeState> = { der: 'known', katze: 'learning' };
let analyzeCalls: string[][] = [];
function analyze(_lang: string, lines: string[]): Promise<AnalyzeResult> {
  analyzeCalls.push(lines);
  const tokens = lines.map(splitWords);
  const keys = new Set(tokens.flat().map((t) => t.itemKey).filter(Boolean) as string[]);
  return Promise.resolve({ lines: tokens, states: Object.fromEntries([...keys].filter((k) => states[k]).map((k) => [k, states[k]!])) });
}

let toasts: string[] = [];
const views: { destroy(): void }[] = [];
function setUp(lang = 'de', analyser = analyze) {
  document.body.innerHTML = '<div class="reader-scroller"><div class="reader-content"></div></div>';
  const scroller = document.querySelector<HTMLElement>('.reader-scroller')!;
  const content = document.querySelector<HTMLElement>('.reader-content')!;
  // Some text below the screen: not scrolled to the end.
  Object.defineProperty(scroller, 'clientHeight', { value: 300 });
  Object.defineProperty(scroller, 'scrollHeight', { value: 5000 });
  const read: number[] = [];
  const view = new ReaderView({
    scroller,
    content,
    lang,
    docId: 'doc1',
    title: 'Ein Text',
    hoverDelayMs: 10,
    readings: true,
    chineseReading: 'pinyin',
    popupTheme: 'light',
    onToast: (t) => toasts.push(t.text),
    onPosition: () => {},
    onRead: (blocks) => read.push(...blocks.map((b) => b.index)),
    placeUrl: (c, b) => `chrome-extension://test/reader.html?doc=doc1&ch=${c}&b=${b}`,
    analyze: analyser,
  });
  views.push(view);
  return { view, scroller, content, read };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const words = (content: HTMLElement) => [...content.querySelectorAll<HTMLElement>('span.w')].map((w) => `${w.textContent}:${w.className.replace(/^w /, '')}`);

beforeEach(() => {
  sent.length = 0;
  analyzeCalls = [];
  toasts = [];
  observed.length = 0;
  scrollTop = 0;
  for (const k of Object.keys(replies)) delete replies[k];
  replies.event = (r) => ({ key: (r as { key: string }).key, state: 'lookedUp' });
  replies.exposures = (r) => Object.fromEntries((r as { keys: string[] }).keys.map((k) => [k, 'seen']));
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.querySelectorAll('[data-mitaii]').forEach((n) => n.remove());
});

describe('the reader’s text area', () => {
  it('analyses only paragraphs near the screen, then colours their words by state', async () => {
    const { view, content } = setUp();
    const paragraphs = Array.from({ length: 40 }, (_, i) => `<p>Der Hund ${i}. Die Katze schläft.</p>`).join('');
    view.show(paragraphs, 0);
    expect(content.querySelectorAll('p.rblock')).toHaveLength(40);
    intersect();
    await settle();
    // Near the screen: 0–1300 px around 0–300 → the first 13 paragraphs, not all 40.
    expect(analyzeCalls.flat()).toHaveLength(13);
    expect(words(content).slice(0, 5)).toEqual(['Der:known', 'Hund:new', 'Die:new', 'Katze:learning expr'.replace(' expr', ''), 'schläft:new']);
    // Unseen paragraphs keep their plain text.
    expect(content.querySelector('[data-b="30"]')!.innerHTML).toBe('Der Hund 30. Die Katze schläft.');
    view.destroy();
  });

  it('hover shows the popup, a click pins it and counts as a look-up, K marks the word', async () => {
    const { view, content } = setUp();
    view.show('<p>Der Hund schläft.</p>', 0);
    intersect();
    await settle();
    const hund = [...content.querySelectorAll<HTMLElement>('span.w')].find((w) => w.textContent === 'Hund')!;
    hund.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await settle();
    const popup = document.querySelector('[data-mitaii="reader-popup"]')!.shadowRoot!.querySelector('.popup')!;
    expect(popup.classList.contains('open')).toBe(true);
    expect(hund.classList.contains('on')).toBe(true);
    hund.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(popup.classList.contains('pinned')).toBe(true);
    expect(sent.filter((r) => r.type === 'event').map((r) => (r as { event: { type: string } }).event.type)).toContain('lookup');
    replies.event = () => ({ key: 'hund', state: 'known' });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    await settle();
    expect(sent.filter((r) => r.type === 'event').at(-1)).toMatchObject({ type: 'event', key: 'hund', event: { type: 'mark', state: 'known' } });
    expect(hund.className).toContain('known');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(popup.classList.contains('open')).toBe(false);
    view.destroy();
  });

  it('E saves a card with the sentence the word is in, the paragraph as context, and where it was read', async () => {
    replies.mine = (r) => ({ outcome: 'created', card: { id: 'w:de:katze', itemKey: 'katze', scenes: [{}] }, state: 'learning', undo: { cardId: 'w:de:katze', sceneId: 's1' } });
    const { view, content } = setUp();
    view.show('<p>Erst kam der Hund. Dann kam die Katze nach Hause. Alle schliefen.</p>', 2);
    intersect();
    await settle();
    const katze = [...content.querySelectorAll<HTMLElement>('span.w')].find((w) => w.textContent === 'Katze')!;
    katze.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    await settle();
    const mine = sent.find((r) => r.type === 'mine') as Extract<Request, { type: 'mine' }>;
    expect(mine.card).toMatchObject({
      lang: 'de',
      kind: 'word',
      itemKey: 'katze',
      headword: 'katze',
      entryId: 1,
      scene: {
        sentence: 'Dann kam die Katze nach Hause.',
        marks: [[13, 18]],
        context: 'Erst kam der Hund. Dann kam die Katze nach Hause. Alle schliefen.',
        source: { site: 'reader', id: 'doc1', title: 'Ein Text', url: 'chrome-extension://test/reader.html?doc=doc1&ch=2&b=0', startMs: 0, endMs: 0 },
      },
    });
    expect(toasts).toContain('Card saved: katze');
    view.destroy();
  });

  it('READ-16: marks what is on screen as met, without the words looked up, and each paragraph once', async () => {
    const { view, content } = setUp();
    view.show(Array.from({ length: 10 }, (_, i) => `<p>Wort${'abcdefghij'[i]} und Hund.</p>`).join(''), 0);
    intersect();
    await settle();
    // Look up "Hund" first: it is not counted as merely met.
    const hund = content.querySelector<HTMLElement>('[data-b="0"] span.w[data-k="hund"]')!;
    hund.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    view.close();
    const first = await view.markRead(new Set());
    // On screen: 0–300 px → paragraphs 0, 1, 2.
    expect(first.blocks).toEqual([0, 1, 2]);
    const exposures = sent.filter((r) => r.type === 'exposures') as Extract<Request, { type: 'exposures' }>[];
    expect(exposures).toHaveLength(1);
    expect(exposures[0]!.keys.sort()).toEqual(['und', 'worta', 'wortb', 'wortc']);
    expect(first.words).toBe(4);
    expect(await view.markRead(new Set(first.blocks))).toEqual({ blocks: [], words: 0 });
    // Scrolled on: the next screen counts its own paragraphs, analysing any not yet analysed.
    scrollTop = 250;
    const next = await view.markRead(new Set(first.blocks));
    expect(next.blocks).toEqual([3, 4, 5]);
    view.destroy();
  });

  it('READ-07: paragraphs seen and then scrolled past count as read', async () => {
    const { view, scroller, read } = setUp();
    view.show(Array.from({ length: 6 }, (_, i) => `<p>Satz ${i}.</p>`).join(''), 0);
    intersect(); // all six "seen" by the fake observer
    scrollTop = 250;
    scroller.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 200));
    expect(read).toEqual([0, 1]);
    view.destroy();
  });

  it('READ-18: furigana choose the dictionary entry, and are hidden over known words', async () => {
    replies.entries = () => [
      { id: 1, headword: '生物', reading: 'せいぶつ', pos: ['noun'], senses: [{ glosses: ['living thing'] }], keys: [] },
      { id: 2, headword: '生物', reading: 'なまもの', pos: ['noun'], senses: [{ glosses: ['raw food'] }], keys: [] },
    ];
    replies.states = () => ({ '生物|なまもの': 'known' });
    const ja = (_: string, lines: string[]): Promise<AnalyzeResult> =>
      Promise.resolve({
        lines: lines.map(() => [tok('生物', 0, { lemma: '生物', reading: 'せいぶつ', entryIds: [1, 2], itemKey: '生物|せいぶつ' }), tok('を', 2, { isWord: false }), tok('食べた', 3, { lemma: '食べる', reading: 'たべた', itemKey: '食べる|たべる', entryIds: [9] })]),
        states: {},
      });
    const { view, content } = setUp('ja', ja);
    view.show('<p><ruby>生物<rt>なまもの</rt></ruby>を食べた</p>', 0);
    intersect();
    await settle();
    expect(sent.find((r) => r.type === 'states')).toMatchObject({ keys: ['生物|なまもの'] });
    const word = content.querySelector<HTMLElement>('ruby span.w')!;
    expect(word.dataset.k).toBe('生物|なまもの');
    expect(word.className).toBe('w known');
    expect(content.querySelector('ruby')!.classList.contains('known')).toBe(true);
    // A reading of mitaii's own over the new word that has no furigana: 食べた, over its kanji word.
    expect(content.querySelector('ruby[data-gen] rt')?.textContent).toBe('たべた');
    view.destroy();
  });
});

describe('READ-05: the popup beside vertical text', () => {
  const viewport = { left: 0, top: 0, right: 1000, bottom: 800 };
  it('goes to the right of the column (already read), else to its left, level with the word', () => {
    const p = placeBeside({ bounds: viewport, viewport, anchor: { left: 500, right: 530, top: 300, bottom: 360 }, size: { width: 300, height: 200 } });
    expect(p).toMatchObject({ left: 538, top: 300 });
    const left = placeBeside({ bounds: viewport, viewport, anchor: { left: 900, right: 930, top: 700, bottom: 760 }, size: { width: 300, height: 200 } });
    expect(left.left).toBe(900 - 8 - 300);
    // Kept on screen: a word low on the page lifts the popup.
    expect(left.top).toBe(800 - 8 - 200);
  });
});

/** W70 (UX-06): one finger, down (and up again after `ms`). */
async function finger(target: Element, ms: number, x = 15, y = 10): Promise<void> {
  for (const type of ['pointerdown', 'pointerup']) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y });
    for (const [k, v] of Object.entries({ pointerType: 'touch', pointerId: 1, isPrimary: true })) Object.defineProperty(event, k, { value: v });
    target.dispatchEvent(event);
    if (type === 'pointerdown') await new Promise((r) => setTimeout(r, ms));
  }
  // The mouse events browsers make up after a tap.
  for (const type of ['mouseover', 'mousemove', 'mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, clientX: x, clientY: y }));
}

describe('the reader with a finger (UX-06)', () => {
  const popupOf = () => document.querySelector('[data-mitaii="reader-popup"]')!.shadowRoot!.querySelector<HTMLElement>('.popup')!;
  const buttons = () => [...popupOf().querySelectorAll('.panel-action')].map((b) => b.textContent);
  const types = () => sent.filter((r) => r.type === 'event').map((r) => (r as { event: { type: string } }).event.type);

  it('a tap is a glance, a second one puts it away, a long press is the full panel with buttons', async () => {
    const { view, content } = setUp();
    view.show('<p>Der Hund schläft.</p>', 0);
    intersect();
    await settle();
    const word = (text: string) => [...content.querySelectorAll<HTMLElement>('span.w')].find((w) => w.textContent === text)!;
    await finger(word('Hund'), 20);
    await settle();
    expect(popupOf().classList.contains('open')).toBe(true);
    expect(popupOf().classList.contains('pinned')).toBe(false); // the click after the tap does not pin it
    expect(popupOf().querySelector('.keys')!.textContent).toBe('tap here for more');
    await finger(word('Hund'), 20);
    expect(popupOf().classList.contains('open')).toBe(false);
    expect(types()).not.toContain('lookup');
    await finger(word('schläft'), 500);
    await settle();
    expect(popupOf().classList.contains('pinned')).toBe(true);
    expect(buttons()).toEqual(['Save card', 'Known', 'Ignore', 'Close']);
    expect(types()).toContain('lookup');
    replies.event = () => ({ key: 'schläft', state: 'known' });
    popupOf().querySelectorAll<HTMLElement>('.panel-action')[1]!.click();
    await vi.waitFor(() => expect(word('schläft').className).toContain('known'));
    expect(buttons()).toEqual(['Save card', 'Not known', 'Ignore', 'Close']);
    popupOf().querySelectorAll<HTMLElement>('.panel-action')[3]!.click();
    expect(popupOf().classList.contains('open')).toBe(false);
    view.destroy();
  });

  it('a tap beside the text puts the word away, and a mouse still works after it', async () => {
    const { view, content, scroller } = setUp();
    view.show('<p>Der Hund schläft.</p>', 0);
    intersect();
    await settle();
    const hund = [...content.querySelectorAll<HTMLElement>('span.w')].find((w) => w.textContent === 'Hund')!;
    await finger(hund, 500);
    expect(popupOf().classList.contains('pinned')).toBe(true);
    await finger(scroller, 20);
    expect(popupOf().classList.contains('open')).toBe(false);
    await new Promise((r) => setTimeout(r, 950)); // no longer a finger's own mouse events
    hund.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(popupOf().classList.contains('pinned')).toBe(true);
    expect(popupOf().querySelector('.panel-action')).toBeNull();
    view.destroy();
  });
});
