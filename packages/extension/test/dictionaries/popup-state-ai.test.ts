// @vitest-environment jsdom
/** The word popup's wave-2 parts: state reason and Undo (KNOW-14), AI's pick (AI-01), AI translation (LANG-04), theme (UX-02). */
import type { Entry, Explanation, KnowledgeState, Token } from '@mitaii/engine/view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { messages, resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
vi.mock('../../lib/protocol.ts', async () => ({
  send: (request: { type: string }) => (async () => (await import('./helpers.ts')).messages.route(request))(),
}));

const { WordPopup, POPUP_TEXT, WORD_POPUP_CSS } = await import('../../lib/word-popup.ts');

const bank: Entry = {
  id: 10,
  headword: 'Bank',
  pos: ['noun'],
  keys: [],
  glossLang: 'en',
  senses: [{ glosses: ['bench'] }, { glosses: ['bank', 'financial institution'], tags: ['finance'] }],
  info: { gender: 'f' },
};
const bankToken: Token = { text: 'Bank', start: 0, end: 4, isWord: true, lemma: 'Bank', pos: 'noun', entryIds: [10], gloss: 'bench', itemKey: 'Bank|noun' };

const asked: { type: string; [k: string]: unknown }[] = [];
let explanation: Explanation;
let undone: { record: { state: KnowledgeState }; explanation: Explanation } | Error;
let aiStatus: { enabled: boolean; problem?: string };
let translateAnswer: (m: { sense: number; gloss: string }) => unknown;

const longAgo = Date.now() - 3_600_000;

beforeEach(() => {
  resetBrowser();
  asked.length = 0;
  explanation = { state: 'known', confirmed: false, cause: 'assumedKnown', at: longAgo, text: 'Seen 9 times in 3 sessions, never looked up.', undoOf: longAgo, pKnown: 0.8 };
  undone = { record: { state: 'seen' }, explanation: { state: 'seen', confirmed: false, cause: 'undo', at: Date.now(), text: 'You took back the last automatic change.', pKnown: 0.3 } };
  aiStatus = { enabled: true };
  translateAnswer = (m) => ({ state: 'ok', gloss: m.sense === 0 ? 'banc' : 'banque', cached: false });
  messages.route = async (m) => {
    asked.push(m);
    if (m.type === 'entries') return [bank].filter((e) => (m.ids as number[]).includes(e.id));
    if (m.type === 'dict:lookup') return [];
    if (m.type === 'notes:get') return null;
    if (m.type === 'knowledge:explain') return explanation;
    if (m.type === 'knowledge:undo') {
      if (undone instanceof Error) throw undone;
      return undone;
    }
    if (m.type === 'ai:status') return { ...aiStatus, provider: 'anthropic', precompute: true, usage: {}, queued: 0, cache: {} };
    if (m.type === 'ai:translateGloss') return translateAnswer(m as never);
    throw new Error(`unexpected ${m.type}`);
  };
});

function popupFor(options: ConstructorParameters<typeof WordPopup>[2] = {}) {
  const bounds = document.createElement('div');
  document.body.append(bounds);
  const popup = new WordPopup('de', bounds, options);
  bounds.append(popup.el);
  const anchor = document.createElement('span');
  bounds.append(anchor);
  return { popup, anchor, el: popup.el };
}
const text = (el: Element | null) => el?.textContent ?? '';
/** Waits until the element is there. */
const found = <T extends Element>(root: Element, selector: string) =>
  vi.waitFor(() => {
    const el = root.querySelector<T>(selector);
    if (!el) throw new Error(`no ${selector}`);
    return el;
  });
const types = () => asked.map((m) => m.type);

describe('why the word is in its state (KNOW-14)', () => {
  it('shows the reason for an automatic change with an Undo that takes it back', async () => {
    const onStateChange = vi.fn();
    const { popup, anchor, el } = popupFor({ onStateChange });
    popup.show({ token: bankToken, pinned: true, state: 'known', undoKey: 'Z' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.wp-reason')).toBeTruthy());
    expect(asked.find((m) => m.type === 'knowledge:explain')).toMatchObject({ lang: 'de', key: 'Bank|noun' });
    expect(text(el.querySelector('.wp-reason-text'))).toBe('Seen 9 times in 3 sessions, never looked up.');
    const undo = el.querySelector<HTMLButtonElement>('.wp-undo')!;
    expect(text(undo)).toBe('UndoZ');
    expect(undo.getAttribute('aria-label')).toBeNull();
    expect(undo.title).toBe(POPUP_TEXT.undoLabel);
    expect(popup.canUndo).toBe(true);
    undo.click();
    await vi.waitFor(() => expect(onStateChange).toHaveBeenCalledWith('Bank|noun', 'seen'));
    expect(asked.find((m) => m.type === 'knowledge:undo')).toMatchObject({ lang: 'de', key: 'Bank|noun', of: longAgo });
    // The popup shows the new state and reason at once, with nothing more to undo.
    expect(text(el.querySelector('.chip'))).toBe('seen before');
    expect(text(el.querySelector('.wp-reason-text'))).toBe('You took back the last automatic change.');
    expect(el.querySelector('.wp-undo')).toBeNull();
    expect(popup.canUndo).toBe(false);
  });

  it('keeps what is true after an Undo in sight; the same line on another day waits under "More" (W70)', async () => {
    const plain = { state: 'lookedUp', confirmed: false, cause: 'lookup', at: longAgo, text: 'Looked up once.', pKnown: 0.1 } as Explanation;
    undone = { record: { state: 'lookedUp' }, explanation: plain };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'known' }, anchor);
    await vi.waitFor(() => expect(popup.canUndo).toBe(true));
    await popup.undo();
    expect(text(el.querySelector('.wp-reason-text'))).toBe('Looked up once.');
    expect(el.querySelector('.panel-more .wp-reason')).toBeNull();
    explanation = plain;
    const other = popupFor();
    other.popup.show({ token: { ...bankToken }, pinned: true, state: 'lookedUp' }, other.anchor);
    await vi.waitFor(() => expect(other.el.querySelector('.panel-more .wp-reason')).toBeTruthy());
  });

  it('says near the top when this look took back "known" (W70)', async () => {
    explanation = { state: 'lookedUp', confirmed: false, cause: 'lookup', at: Date.now() + 5, text: 'It was taken as known, but you looked it up.', pKnown: 0.1 };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'known' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.wp-reason')).toBeTruthy());
    expect(el.querySelector('.panel-more .wp-reason')).toBeNull();
  });

  it('undoes from a key press through undo(), and says nothing when there is nothing to undo', async () => {
    const { popup, anchor } = popupFor();
    expect(await popup.undo()).toBe(false);
    popup.show({ token: bankToken, pinned: true, state: 'known' }, anchor);
    await vi.waitFor(() => expect(popup.canUndo).toBe(true));
    expect(await popup.undo()).toBe(true);
    expect(types().filter((t) => t === 'knowledge:undo')).toHaveLength(1);
  });

  it('offers no Undo for a state the learner set', async () => {
    explanation = { state: 'known', confirmed: true, cause: 'mark', at: longAgo, text: 'You marked it known.', pKnown: 0.95 };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'known' }, anchor);
    await vi.waitFor(() => expect(text(el.querySelector('.wp-reason-text'))).toBe('You marked it known.'));
    expect(el.querySelector('.wp-undo')).toBeNull();
    expect(popup.canUndo).toBe(false);
  });

  it('offers no Undo for the lookup this very popup caused', async () => {
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: false, state: 'new' }, anchor);
    const now = Date.now() + 5;
    explanation = { state: 'lookedUp', confirmed: false, cause: 'lookup', at: now, text: 'Looked up once.', undoOf: now, pKnown: 0.1 };
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(text(el.querySelector('.wp-reason-text'))).toBe('Looked up once.'));
    expect(el.querySelector('.wp-undo')).toBeNull();
  });

  it('shows no reason for a word never met, and asks nothing in the quick look', async () => {
    explanation = { state: 'new', confirmed: false, text: 'You have not met this word yet.', pKnown: 0 };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: false, state: 'new' }, anchor);
    await vi.waitFor(() => expect(types()).toContain('entries'));
    expect(types()).not.toContain('knowledge:explain');
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(types()).toContain('knowledge:explain'));
    expect(el.querySelector('.wp-reason')).toBeNull();
  });

  it('says so when the undo fails', async () => {
    undone = new Error('database closed');
    const onStateChange = vi.fn();
    const { popup, anchor, el } = popupFor({ onStateChange });
    popup.show({ token: bankToken, pinned: true, state: 'known' }, anchor);
    await vi.waitFor(() => expect(popup.canUndo).toBe(true));
    await popup.undo();
    expect(text(el.querySelector('.wp-reason .wp-error'))).toBe(POPUP_TEXT.undoFailed);
    expect(onStateChange).not.toHaveBeenCalled();
    expect(text(el.querySelector('.chip'))).toBe('known');
  });
});

describe('AI’s pick for this line (AI-01)', () => {
  const ai = { entryId: 10, sense: 1, gloss: 'the bank (money)' };

  it('shows nothing about AI without a pick (AI off or not answered yet)', async () => {
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: false, state: 'new' }, anchor);
    expect(el.querySelector('.wp-ai-pick')).toBeNull();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.entry')).toBeTruthy());
    expect(el.querySelector('.wp-ai-block')).toBeNull();
    expect(el.querySelector('.wp-ai-sense')).toBeNull();
    expect(text(el)).not.toContain('AI');
  });

  it('labels the pick as AI in the quick look, under the dictionary meaning', () => {
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: false, state: 'new', ai }, anchor);
    expect(text(el.querySelector('.gloss'))).toBe('bench');
    const pick = el.querySelector('.wp-ai-pick')!;
    expect(text(pick.querySelector('.wp-ai-badge'))).toBe('AI');
    expect(text(pick)).toBe('AIAI’s pick for this line: the bank (money)');
    // No request is made for it: the lookahead already has it.
    expect(types().filter((t) => t.startsWith('ai:'))).toEqual([]);
  });

  it('shows the pick beside the full dictionary entry and marks the sense it chose', async () => {
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new', ai }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.entry')).toBeTruthy());
    const block = el.querySelector('.wp-ai-block')!;
    expect(text(block.querySelector('.wp-ai-head'))).toBe('AIAI’s pick for this line');
    expect(text(block.querySelector('.wp-ai-gloss'))).toBe('the bank (money)');
    expect(text(block.querySelector('.wp-ai-where'))).toBe('Meaning 2 in the built-in dictionary below.');
    const senses = [...el.querySelectorAll('.entry li')];
    expect(senses).toHaveLength(2);
    expect(senses[1]!.classList.contains('wp-ai-sense')).toBe(true);
    expect(text(senses[1]!.querySelector('.wp-ai-badge'))).toBe('AI');
    expect(senses[0]!.classList.contains('wp-ai-sense')).toBe(false);
  });
});

describe('AI translation of English fallback meanings (LANG-04)', () => {
  it('offers it when the learner’s language has no meaning and AI is on, and labels the answer', async () => {
    storage.set('glossLanguage', { lang: 'fr', monolingual: false });
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    const button = await found<HTMLButtonElement>(el, '.wp-translate-button');
    expect(text(button)).toBe('AITranslate with AI');
    expect(button.getAttribute('aria-label')).toBe('Translate these meanings into French with AI');
    button.click();
    await vi.waitFor(() => expect(el.querySelectorAll('.wp-ai-translation')).toHaveLength(2));
    const requests = asked.filter((m) => m.type === 'ai:translateGloss');
    expect(requests).toEqual([
      { type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense: 0, gloss: 'bench', glossLang: 'en', learnerLang: 'fr' },
      { type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense: 1, gloss: 'bank; financial institution', glossLang: 'en', learnerLang: 'fr' },
    ]);
    const lines = [...el.querySelectorAll('.wp-ai-translation')];
    expect(text(lines[0]!)).toBe('AI translationbanc');
    expect(text(lines[1]!)).toBe('AI translationbanque');
    // The English stays: the translation is shown under it.
    expect(text(el.querySelector('.entry li'))).toContain('bench');
    expect(el.querySelector('.wp-translate-button')).toBeNull();
  });

  it('is not offered while AI help is off or not set up', async () => {
    storage.set('glossLanguage', { lang: 'fr', monolingual: false });
    aiStatus = { enabled: true, problem: 'Paste your API key first.' };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(types()).toContain('ai:status'));
    await new Promise((r) => setTimeout(r, 0));
    expect(el.querySelector('.wp-translate-button')).toBeNull();
  });

  it('is not offered, and AI is not asked about, when the learner reads English', async () => {
    storage.set('glossLanguage', { lang: 'en', monolingual: false });
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(types()).toContain('dict:lookup'));
    await new Promise((r) => setTimeout(r, 0));
    expect(types()).not.toContain('ai:status');
    expect(el.querySelector('.wp-translate-button')).toBeNull();
  });

  it('says why when the translation could not be made', async () => {
    storage.set('glossLanguage', { lang: 'fr', monolingual: false });
    translateAnswer = () => ({ state: 'limit' });
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    const button = await found<HTMLButtonElement>(el, '.wp-translate-button');
    button.click();
    await vi.waitFor(() => expect(text(el.querySelector('.wp-translate .wp-error'))).toBe(POPUP_TEXT.aiLimit));
  });

  it('labels meanings that arrive already translated from the cache, with the English kept', async () => {
    storage.set('glossLanguage', { lang: 'fr', monolingual: false });
    const translated: Entry = { ...bank, glossLang: 'fr', senses: [{ glosses: ['banc'], tags: ['AI translation'], aiSource: 'bench' } as Entry['senses'][0], bank.senses[1]!] };
    messages.route = async (m) => {
      asked.push(m);
      if (m.type === 'entries') return [{ ...translated, glossLang: 'en' }];
      if (m.type === 'ai:status') return { enabled: true };
      if (m.type === 'dict:lookup') return [];
      throw new Error(`unexpected ${m.type}`);
    };
    const { popup, anchor, el } = popupFor();
    popup.show({ token: bankToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.entry li .wp-ai-translation')).toBeTruthy());
    const first = el.querySelector('.entry li')!;
    expect(first.firstChild!.textContent).toBe('banc');
    expect(text(first.querySelector('.wp-ai-translation'))).toBe('AI translationEnglish: bench');
    // The marker tag is not repeated as a plain tag.
    expect(first.querySelector(':scope > small')).toBeNull();
    // Only the untranslated meaning is sent when asked again.
    const button = await found<HTMLButtonElement>(el, '.wp-translate-button');
    messages.route = async (m) => {
      asked.push(m);
      return { state: 'ok', gloss: 'banque', cached: false };
    };
    button.click();
    await vi.waitFor(() => expect(asked.filter((m) => m.type === 'ai:translateGloss')).toHaveLength(1));
    expect(asked.find((m) => m.type === 'ai:translateGloss')).toMatchObject({ sense: 1 });
  });
});

describe('theme (UX-02)', () => {
  it('follows the theme set on the popup or its host', () => {
    const { popup, el } = popupFor();
    popup.setTheme('light');
    expect(el.dataset.theme).toBe('light');
    expect(WORD_POPUP_CSS).toContain(":host([data-theme='light']) .popup");
    expect(WORD_POPUP_CSS).toContain('--wp-bg:');
  });
});
