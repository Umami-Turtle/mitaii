// @vitest-environment jsdom
import type { Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserMock, messages, resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
vi.mock('../../lib/protocol.ts', async () => ({
  send: (request: { type: string }) => (async () => (await import('./helpers.ts')).messages.route(request))(),
}));

const { caretAt, isEditable, textAround } = await import('../../lib/dictionaries/page-text.ts');
const { PageLookup } = await import('../../lib/dictionaries/page-lookup.ts');
const { tokenAt } = await import('../../lib/dictionaries/handler.ts');

/** jsdom has no layout: every character is 10 px wide on one line at y 0–20. */
function fakeLayout(node: Text) {
  (document as unknown as { caretPositionFromPoint: (x: number, y: number) => unknown }).caretPositionFromPoint = (x: number) => ({ offsetNode: node, offset: Math.floor(x / 10) });
  Range.prototype.getClientRects = function (this: Range) {
    if (this.startContainer !== node) return [] as unknown as DOMRectList;
    return [{ left: this.startOffset * 10, right: this.endOffset * 10, top: 0, bottom: 20 }] as unknown as DOMRectList;
  };
  Range.prototype.getBoundingClientRect = function () {
    return { left: 0, right: 10, top: 0, bottom: 20, width: 10, height: 20, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
}

beforeEach(() => {
  resetBrowser();
  document.body.innerHTML = '';
});

describe('text under the pointer', () => {
  it('joins the text of a paragraph across links and bold, and maps offsets back to the page', () => {
    document.body.innerHTML = '<p id="p">Ich <a href="#">rufe</a> dich <b>morgen</b> an.</p>';
    const rufe = document.querySelector('a')!.firstChild as Text;
    const win = textAround({ node: rufe, offset: 1 });
    expect(win.text).toBe('Ich rufe dich morgen an.');
    expect(win.offset).toBe(5);
    expect(win.range(4, 8)!.toString()).toBe('rufe');
    expect(win.range(14, 20)!.toString()).toBe('morgen');
    expect(win.range(21, 23)!.toString()).toBe('an');
  });

  it('leaves ruby readings out, so furigana do not split Japanese words', () => {
    document.body.innerHTML = '<p><ruby>橋<rt>はし</rt></ruby>を渡る</p>';
    const wo = document.querySelector('p')!.lastChild as Text;
    const win = textAround({ node: wo, offset: 0 });
    expect(win.text).toBe('橋を渡る');
    expect(win.offset).toBe(1);
  });

  it('keeps a window around the pointer in a long text, starting at a sentence', () => {
    const long = `${'Erster Satz hier. '.repeat(60)}Das Ziel ist hier. ${'Noch mehr Text. '.repeat(60)}`;
    document.body.innerHTML = `<div>${long}</div>`;
    const node = document.querySelector('div')!.firstChild as Text;
    const at = long.indexOf('Ziel');
    const win = textAround({ node, offset: at }, 200);
    expect(win.text.length).toBeLessThanOrEqual(200);
    expect(win.text.slice(win.offset, win.offset + 4)).toBe('Ziel');
    expect(win.text.startsWith(' ') || /^[A-Z]/.test(win.text.trimStart())).toBe(true);
  });

  it('answers only over a character, not blank space or form fields', () => {
    document.body.innerHTML = '<p>Hund</p><input value="Katze">';
    const node = document.querySelector('p')!.firstChild as Text;
    fakeLayout(node);
    expect(caretAt(document, 15, 10)).toEqual({ node, offset: 1 });
    expect(caretAt(document, 15, 50)).toBeNull();
    expect(caretAt(document, 95, 10)).toBeNull();
    expect(isEditable(document.querySelector('input'))).toBe(true);
    expect(isEditable(node)).toBe(false);
  });

  it('finds the word at an offset and the other part of a separated verb', () => {
    const tokens: Token[] = [
      { text: 'Ich', start: 0, end: 3, isWord: true },
      { text: ' ', start: 3, end: 4, isWord: false },
      { text: 'rufe', start: 4, end: 8, isWord: true, lemma: 'anrufen' },
      { text: ' ', start: 8, end: 9, isWord: false },
      { text: 'an', start: 9, end: 11, isWord: true, lemma: 'anrufen', partOf: 2 },
    ];
    expect(tokenAt(tokens, 10)).toEqual({ token: tokens[4], ranges: [[4, 8], [9, 11]] });
    expect(tokenAt(tokens, 5)!.ranges).toEqual([[4, 8], [9, 11]]);
    expect(tokenAt(tokens, 3)).toBeNull();
  });
});

describe('page lookup', () => {
  let lookup: InstanceType<typeof PageLookup> | undefined;
  afterEach(() => {
    lookup?.destroy();
    lookup = undefined;
  });

  const token: Token = { text: 'Hund', start: 0, end: 4, isWord: true, lemma: 'Hund', entryIds: [1], gloss: 'dog', itemKey: 'Hund|noun' };
  const events: { type: string; event?: { type: string; state?: string } }[] = [];

  function setup(alwaysOn = false) {
    document.body.innerHTML = '<p>Hund</p>';
    const node = document.querySelector('p')!.firstChild as Text;
    fakeLayout(node);
    events.length = 0;
    messages.route = async (m) => {
      if (m.type === 'entries') return [{ id: 1, headword: 'Hund', pos: ['noun'], senses: [{ glosses: ['dog'] }], keys: [] }];
      if (m.type === 'event') {
        events.push(m as (typeof events)[number]);
        return { state: (m.event as { state?: string }).state ?? 'lookedUp' };
      }
      if (m.type === 'dict:lookup') return [];
      throw new Error(`unexpected ${m.type}`);
    };
    const lookupAt = vi.fn(async (_lang: string, text: string, offset: number) => (text === 'Hund' && offset < 4 ? { token, ranges: [[0, 4]] as [number, number][], state: 'new' as const } : null));
    lookup = new PageLookup({ lang: 'de', modifier: 'Shift', alwaysOn, lookupAt });
    const popup = () => document.querySelector('[data-mitaii="lookup"]')!.shadowRoot!.querySelector('.popup') as HTMLElement;
    return { node, lookupAt, popup };
  }

  const move = (x: number, shiftKey: boolean) => document.querySelector('p')!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: 10, shiftKey }));

  it('looks up the word under the pointer while Shift is held, and not without it', async () => {
    const { lookupAt, popup } = setup();
    move(15, false);
    await new Promise((r) => setTimeout(r, 80));
    expect(lookupAt).not.toHaveBeenCalled();
    move(15, true);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    expect(lookupAt).toHaveBeenCalledWith('de', 'Hund', 1);
    expect(popup().querySelector('.headword')!.textContent).toBe('Hund');
    expect(popup().classList.contains('interactive')).toBe(true);
    expect(popup().querySelector('.keys')!.textContent).toBe('click for more · K known · I ignore');
  });

  it('needs no key on an always-on site; pins on click, marks with K and closes with Esc', async () => {
    const { popup } = setup(true);
    move(15, false);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    popup().click();
    expect(popup().classList.contains('pinned')).toBe(true);
    await vi.waitFor(() => expect(events.map((e) => e.event!.type)).toContain('lookup'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    await vi.waitFor(() => expect(popup().querySelector('.chip')!.textContent).toBe('known'));
    expect(events.at(-1)).toMatchObject({ type: 'event', lang: 'de', key: 'Hund|noun', event: { type: 'mark', state: 'known' } });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(popup().classList.contains('open')).toBe(false);
    expect(lookup!.isOpen).toBe(false);
  });

  it('closes a quick popup shortly after the pointer leaves the word', async () => {
    const { popup } = setup();
    move(15, true);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    move(15, false);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(false), { timeout: 1000 });
  });

  it('follows the panel theme setting, also when it changes (UX-02)', async () => {
    storage.set('watching', { theme: 'light' });
    setup();
    const host = document.querySelector<HTMLElement>('[data-mitaii="lookup"]')!;
    await vi.waitFor(() => expect(host.dataset.theme).toBe('light'));
    await browserMock.storage.local.set({ watching: { theme: 'dark' } });
    expect(host.dataset.theme).toBe('dark');
  });

  it('undoes an automatic change with Z while pinned, and shows the new state (KNOW-14)', async () => {
    const { popup } = setup(true);
    const base = messages.route;
    const asked: { type: string; of?: number }[] = [];
    messages.route = async (m) => {
      asked.push(m);
      if (m.type === 'knowledge:explain') return { state: 'known', confirmed: false, cause: 'assumedKnown', at: 1000, undoOf: 1000, text: 'Seen 9 times in 3 sessions, never looked up.', pKnown: 0.8 };
      if (m.type === 'knowledge:undo') return { record: { state: 'seen' }, explanation: { state: 'seen', confirmed: false, cause: 'undo', at: Date.now(), text: 'You took back the last automatic change.', pKnown: 0.3 } };
      return base(m);
    };
    move(15, false);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    popup().click();
    await vi.waitFor(() => expect(popup().querySelector('.wp-undo')!.textContent).toBe('UndoZ'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    await vi.waitFor(() => expect(popup().querySelector('.chip')!.textContent).toBe('seen before'));
    expect(asked.find((m) => m.type === 'knowledge:undo')).toMatchObject({ type: 'knowledge:undo', lang: 'de', key: 'Hund|noun', of: 1000 });
    // Nothing more to undo: a second Z sends nothing.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    expect(asked.filter((m) => m.type === 'knowledge:undo')).toHaveLength(1);
  });

  it('removes itself completely', () => {
    setup();
    lookup!.destroy();
    lookup = undefined;
    expect(document.querySelector('[data-mitaii="lookup"]')).toBeNull();
  });

  // ---- W70 (UX-06)

  it('a tap glances at a word of a page in the learned language, and leaves other pages alone', async () => {
    const { popup, lookupAt } = setup();
    const p = document.querySelector('p')!;
    p.lang = 'en';
    await finger(p, 20);
    expect(lookupAt).not.toHaveBeenCalled();
    p.lang = 'de-AT';
    await finger(p, 20);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    expect(popup().classList.contains('pinned')).toBe(false);
    popup().click();
    expect(popup().classList.contains('pinned')).toBe(true);
    expect([...popup().querySelectorAll('.panel-action')].map((b) => b.textContent)).toEqual(['Known', 'Ignore', 'Close']);
    await finger(p, 20);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(false));
  });

  it('a long press opens the full panel on any page, but not on a link or a button', async () => {
    const { popup, lookupAt } = setup();
    const p = document.querySelector('p')!;
    p.lang = 'en';
    await finger(p, 500);
    await vi.waitFor(() => expect(popup().classList.contains('pinned')).toBe(true));
    popup().querySelectorAll<HTMLElement>('.panel-action')[2]!.click();
    expect(lookup!.isOpen).toBe(false);
    lookupAt.mockClear();
    const text = p.firstChild!;
    const a = document.createElement('a');
    a.href = '#';
    p.append(a);
    a.append(text);
    await finger(a, 500);
    expect(lookupAt).not.toHaveBeenCalled();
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
