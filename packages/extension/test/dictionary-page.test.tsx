// @vitest-environment jsdom
/**
 * The dictionary page (W45): search with results, the word panel and its two buttons (DICT-18), the
 * lookup history with its filter, delete, clear with a question, and "Look up" (DICT-16), in English
 * and German.
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import type { Entry } from '@mitaii/engine/view';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DictionarySearch } from '../lib/dictionaries/search.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

const calls: { type: string; [k: string]: unknown }[] = [];
const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: async (k: string) => (store.has(k) ? { [k]: store.get(k) } : {}), set: async () => {}, remove: async () => {} },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: () => {} }, sendMessage: async () => ({ ok: true, value: null }) },
    tabs: { create: async () => {} },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));

const hashi: Entry = {
  id: 7,
  headword: '橋',
  reading: 'はし',
  pos: ['noun'],
  senses: [{ glosses: ['bridge'], examples: [{ text: '橋を渡る。', translation: 'to cross a bridge' }] } as Entry['senses'][number]],
  keys: [],
};
const hashi2: Entry = { id: 8, headword: '箸', reading: 'はし', pos: ['noun'], senses: [{ glosses: ['chopsticks'] }], keys: [] };
const found = (query: string): DictionarySearch => ({
  query,
  hits: [
    { id: 7, how: 'reading', matched: 'はし', exact: true, itemKey: '橋|はし', entry: hashi, state: 'new' },
    { id: 8, how: 'reading', matched: 'はし', exact: true, itemKey: '箸|はし', entry: hashi2, state: 'known' },
  ],
  total: 2,
  wildcard: false,
  imported: [],
  ms: 3.2,
});

function route(message: { type: string; [k: string]: unknown }): unknown {
  calls.push(message);
  switch (message.type) {
    case 'dict:prepare':
      return true;
    case 'dict:search':
      return found(String(message.query));
    case 'entries':
      return [hashi, hashi2].filter((e) => (message.ids as number[]).includes(e.id));
    case 'dict:lookup':
      return [];
    case 'dict:chars':
      return {};
    case 'event':
      return { state: 'known' };
    case 'mine':
      return { outcome: 'created', state: 'learning' };
    default:
      return null;
  }
}

vi.mock('../lib/modules/types.ts', () => ({ callModule: async (message: ModuleMessage) => route(message as { type: string }) }));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  loadSettings: async () => ({ targetLang: 'de' }),
  send: async (message: { type: string }) => route(message),
}));

const i18n = await import('../lib/i18n/index.ts');
const { DictionaryPage } = await import('../entrypoints/dictionary/Dictionary.tsx');
const { exampleScene, hitToken, howLabel } = await import('../entrypoints/dictionary/Search.tsx');
const { clock } = await import('../entrypoints/dictionary/History.tsx');
const { addLookup, cleanLookup, closeLookups, listLookups, LOOKUPS_DB } = await import('../lib/dictionaries/history.ts');
await i18n.ensureI18n();

beforeEach(async () => {
  calls.length = 0;
  closeLookups();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(LOOKUPS_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});
afterEach(() => history.replaceState(null, '', '/dictionary.html'));
afterAll(() => i18n.setLocale('en'));

describe('pieces of the search', () => {
  it('makes the word panel’s token from a hit, says how it was found, and takes a card sentence from the examples', () => {
    expect(hitToken({ id: 7, itemKey: '橋|はし', entry: hashi })).toMatchObject({ text: '橋', lemma: '橋', reading: 'はし', entryIds: [7], gloss: 'bridge', itemKey: '橋|はし', pos: 'noun' });
    expect(howLabel({ how: 'form', matched: 'Hunde' })).toBe('as “Hunde”');
    expect(howLabel({ how: 'romaji', matched: 'はし' })).toBe('by romaji');
    expect(howLabel({ how: 'pinyin', matched: 'nei5' }, 'yue')).toBe('by Jyutping');
    expect(howLabel({ how: 'word', matched: '橋' })).toBe('');
    expect(exampleScene(hashi)).toEqual({ sentence: '橋を渡る。', translation: 'to cross a bridge', marks: [[0, 1]] });
    expect(exampleScene(hashi2)).toEqual({ sentence: '', marks: [] });
    expect(clock(61_500)).toBe('1:01');
    expect(clock(3_725_000)).toBe('1:02:05');
  });
});

describe('the dictionary page', () => {
  it('searches what the address asks, lists words with their state, and opens the first in the word panel', async () => {
    history.replaceState(null, '', '/dictionary.html?lang=ja&q=hashi');
    const user = userEvent.setup();
    render(<DictionaryPage />);
    const list = await screen.findByRole('listbox', { name: 'Words found' });
    expect(calls.find((c) => c.type === 'dict:search')).toMatchObject({ lang: 'ja', query: 'hashi', limit: 50 });
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]!.textContent).toContain('bridge');
    expect(options[0]!.textContent).toContain('by reading');
    expect(options[1]!.textContent).toContain('known');
    expect(within(options[0]!).getByText('橋').getAttribute('lang')).toBe('ja');
    expect(screen.getByText('2 words found')).toBeTruthy();
    expect(document.documentElement.dataset.searchMs).toBe('3.2');
    // The first word is open in the word panel (a shadow root of its own).
    const panel = document.querySelector('.word-panel')!;
    await waitFor(() => expect(panel.shadowRoot?.querySelector('.popup.pinned')).toBeTruthy());
    expect(panel.getAttribute('data-word')).toBe('橋');
    expect(panel.shadowRoot!.querySelector('.open-dictionary')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Make a card' }));
    await waitFor(() => expect(calls.some((c) => c.type === 'mine')).toBe(true));
    const card = calls.find((c) => c.type === 'mine')!.card as { headword: string; itemKey: string; scene: { sentence: string; source: { site: string; id: string; title: string } } };
    expect(card).toMatchObject({ headword: '橋', itemKey: '橋|はし', scene: { sentence: '橋を渡る。', source: { site: 'web', id: 'dictionary:ja', title: 'Dictionary' } } });
    expect(await screen.findByText('Card made.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'I know this word' }));
    await waitFor(() => expect(calls.some((c) => c.type === 'event')).toBe(true));
    expect(calls.find((c) => c.type === 'event')).toMatchObject({ lang: 'ja', key: '橋|はし', event: { type: 'mark', state: 'known' } });

    // Choosing the other word shows it.
    await user.click(options[1]!);
    await waitFor(() => expect(panel.getAttribute('data-word')).toBe('箸'));
  });

  it('searches again as the learner types', async () => {
    history.replaceState(null, '', '/dictionary.html?lang=ja');
    const user = userEvent.setup();
    render(<DictionaryPage />);
    const box = await screen.findByRole('searchbox', { name: 'Search the dictionary' });
    expect(box.getAttribute('lang')).toBe('ja');
    expect(screen.getByText(/its reading in kana or romaji/)).toBeTruthy();
    await user.type(box, 'たべ*');
    await waitFor(() => expect(calls.filter((c) => c.type === 'dict:search').at(-1)).toMatchObject({ query: 'たべ*' }));
  });

  it('lists the words looked up, filters, deletes one, clears with a question and looks one up again', async () => {
    const now = Date.now();
    await addLookup(cleanLookup({ lang: 'de', word: 'Hund', text: 'Hunde', sentence: 'Die Hunde bellen.', title: 'Ein Film', url: 'https://www.youtube.com/watch?v=abc', site: 'youtube', startMs: 61_500 }, now - 2000)!);
    await addLookup(cleanLookup({ lang: 'de', word: 'Katze', sentence: 'Eine Katze schläft.', title: 'Nachrichten', url: 'https://news.test/a' }, now - 1000)!);
    await addLookup(cleanLookup({ lang: 'ja', word: '橋', sentence: '橋を渡る。', title: 'Page', url: 'https://example.jp/' }, now)!);
    history.replaceState(null, '', '/dictionary.html?lang=de#history');
    const user = userEvent.setup();
    render(<DictionaryPage />);
    const list = await screen.findByRole('list', { name: 'Words you looked up, newest first' });
    // German is chosen: its two lookups, newest first.
    let items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.lookup-word')!.textContent)).toEqual(['Katze', 'Hund']);
    const hund = items[1]!;
    expect(hund.querySelector('mark')!.textContent).toBe('Hunde');
    const moment = within(hund).getByRole('link', { name: 'Back to the moment · 1:01: Ein Film (new tab)' }) as HTMLAnchorElement;
    expect(moment.href).toBe('https://www.youtube.com/watch?v=abc&t=60s');
    expect(moment.target).toBe('_blank');
    expect(within(items[0]!).getByRole('link', { name: 'Open the page: Nachrichten (new tab)' })).toBeTruthy();

    await user.type(screen.getByRole('searchbox', { name: 'Search the words you looked up' }), 'bellen');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    await user.clear(screen.getByRole('searchbox', { name: 'Search the words you looked up' }));

    await user.click(screen.getByRole('button', { name: 'Delete the lookup of Katze' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText('Deleted the lookup of Katze.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear the list' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Clear the list?' });
    expect(within(dialog).getByText(/deletes the 1 German lookup/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect((await listLookups()).length).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Clear the list' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear' }));
    await waitFor(async () => expect((await listLookups()).map((r) => r.word)).toEqual(['橋']));

    // "Look up" goes to the search with the word and its language.
    await user.click(screen.getByRole('combobox', { name: 'Language of the list' }));
    await user.click(await screen.findByRole('option', { name: 'All languages' }));
    items = await within(await screen.findByRole('list', { name: 'Words you looked up, newest first' })).findAllByRole('listitem');
    await user.click(within(items[0]!).getByRole('button', { name: 'Look up 橋' }));
    await waitFor(() => expect(calls.filter((c) => c.type === 'dict:search').at(-1)).toMatchObject({ lang: 'ja', query: '橋' }));
    expect(screen.getByRole('tab', { name: 'Search' }).getAttribute('aria-selected')).toBe('true');
  });

  it('says it in German', async () => {
    await act(() => i18n.setLocale('de'));
    history.replaceState(null, '', '/dictionary.html?lang=ja&q=hashi');
    render(<DictionaryPage />);
    expect(await screen.findByRole('heading', { name: 'Wörterbuch' })).toBeTruthy();
    expect(await screen.findByRole('listbox', { name: 'Gefundene Wörter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Karte anlegen' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Nachgeschlagen' })).toBeTruthy();
    await act(() => i18n.setLocale('en'));
  });
});
