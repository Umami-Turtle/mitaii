// @vitest-environment jsdom
/**
 * W45: usage tags (DICT-21), links out (DICT-20), the lookup history (DICT-16), the imported-dictionary
 * half of the search (DICT-18) and the nested lookup (DICT-17), with their place in the word panel.
 */
import 'fake-indexeddb/auto';
import type { Entry, Token } from '@mitaii/engine/view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TermRow } from '../../lib/dictionaries/types.ts';
import { browserMock, messages, resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
vi.mock('../../lib/protocol.ts', async () => ({
  send: (request: { type: string }) => (async () => (await import('./helpers.ts')).messages.route(request))(),
}));
(browserMock.storage.local as unknown as { remove: (key: string) => Promise<void> }).remove = async (key: string) => {
  storage.delete(key);
};

const { importantUsage, splitUsage, usageChips, usageKind } = await import('../../lib/dictionaries/usage-tags.ts');
const { DEFAULT_LINKS, fillLink, linkName, linksFor, loadLinks, moveLink, resetLinks, saveLinks, validLinkUrl } = await import('../../lib/dictionaries/links.ts');
const { addLookup, cleanLookup, clearLookups, closeLookups, deleteLookup, filterLookups, listLookups, momentUrl, wordRanges, LOOKUPS_DB } = await import('../../lib/dictionaries/history.ts');
const { sentenceAround } = await import('../../lib/dictionaries/history-text.ts');
const { groupRows, importedForms, patternRegExp } = await import('../../lib/dictionaries/search.ts');
const { lookupWorthy, markNested, nestedText, wordsOf, NestedLookup } = await import('../../lib/dictionaries/nested-lookup.ts');
const { linksLine } = await import('../../lib/dictionaries/panel-extras.ts');
const { WordPopup } = await import('../../lib/word-popup.ts');

beforeEach(() => {
  resetBrowser();
});

describe('usage tags (DICT-21)', () => {
  it('reads JMdict codes and Wiktionary words as one set of kinds, never the raw code', () => {
    expect(usageKind('vulg')).toBe('vulgar');
    expect(usageKind('Vulgar')).toBe('vulgar');
    expect(usageKind('net-sl')).toBe('internet'); // W61 (LANG-39): its own label
    expect(usageKind('Austria')).toBe('austria');
    expect(usageKind('n')).toBeUndefined();
    const { usage, other } = splitUsage(['n', 'arch', 'col', 'vulg', 'col', 'food']);
    // Each kind once, in a fixed order; parts of speech and fields stay as they were.
    expect(usage).toEqual(['vulgar', 'archaic', 'colloquial']);
    expect(other).toEqual(['n', 'food']);
  });

  it('keeps only what a learner must not miss for the quick popup', () => {
    expect(importantUsage(['col', 'hon', 'sl', 'obs'])).toEqual(['slang', 'obsolete']);
    expect(importantUsage(['formal', 'Austria'])).toEqual([]);
    expect(importantUsage(undefined)).toEqual([]);
  });

  it('draws translated chips, the important ones marked', () => {
    const chips = usageChips(['vulgar', 'colloquial'])!;
    expect([...chips.querySelectorAll('.usage-tag')].map((c) => c.textContent)).toEqual(['vulgar', 'casual']);
    expect(chips.querySelector('.usage-vulgar')!.classList.contains('important')).toBe(true);
    expect(chips.querySelector('.usage-colloquial')!.classList.contains('important')).toBe(false);
    expect(usageChips([])).toBeNull();
  });
});

describe('links out (DICT-20)', () => {
  it('fills {word} and {reading}, made safe for an address; the reading falls back to the word', () => {
    expect(fillLink('https://jisho.org/search/{word}', '食べる')).toBe('https://jisho.org/search/%E9%A3%9F%E3%81%B9%E3%82%8B');
    expect(fillLink('https://x.test/?q={word}&r={reading}', 'a b', 'c&d')).toBe('https://x.test/?q=a%20b&r=c%26d');
    expect(fillLink('https://x.test/{reading}', 'Hund')).toBe('https://x.test/Hund');
  });

  it('accepts only web addresses that hold {word}', () => {
    expect(validLinkUrl('https://www.dwds.de/wb/{word}')).toBe(true);
    expect(validLinkUrl('http://example.com/?q={word}&r={reading}')).toBe(true);
    expect(validLinkUrl('https://www.dwds.de/wb/')).toBe(false);
    expect(validLinkUrl('javascript:alert({word})')).toBe(false);
    expect(validLinkUrl('not an address {word}')).toBe(false);
  });

  it('lists a language’s own links and those for every language, in the learner’s order', () => {
    expect(linksFor(DEFAULT_LINKS, 'ja').map((l) => l.id)).toEqual(['jisho', 'weblio', 'wiktionary', 'images']);
    expect(linksFor(DEFAULT_LINKS, 'de').map((l) => l.id)).toEqual(['duden', 'dwds', 'dewiktionary', 'wiktionary', 'images']);
    expect(linksFor(DEFAULT_LINKS, 'zh').map((l) => l.id)).toEqual(['mdbg', 'zdic', 'wiktionary', 'images']);
    expect(linksFor(DEFAULT_LINKS, 'fr').map((l) => l.id)).toEqual(['wiktionary', 'images']);
    // The picture search has no name of its own: it is said in the interface language.
    expect(linkName(DEFAULT_LINKS.find((l) => l.id === 'images')!)).toBe('Pictures');
  });

  it('moves a link among those shown, keeping the others in place', () => {
    const links = [...DEFAULT_LINKS];
    expect(moveLink(links, 'weblio', -1).map((l) => l.id).slice(0, 2)).toEqual(['weblio', 'jisho']);
    expect(moveLink(links, 'jisho', -1)).toBe(links);
    const visible = linksFor(links, 'ja').map((l) => l.id);
    const moved = moveLink(links, 'wiktionary', -1, visible);
    expect(linksFor(moved, 'ja').map((l) => l.id)).toEqual(['jisho', 'wiktionary', 'weblio', 'images']);
    expect(moved.findIndex((l) => l.id === 'duden')).toBe(links.findIndex((l) => l.id === 'duden'));
  });

  it('saves the learner’s list and goes back to the usual one', async () => {
    expect((await loadLinks()).length).toBe(DEFAULT_LINKS.length);
    await saveLinks([{ id: 'x', name: 'Mine', url: 'https://x.test/{word}', lang: 'de' }]);
    expect((await loadLinks()).map((l) => l.id)).toEqual(['x']);
    await resetLinks();
    expect((await loadLinks()).length).toBe(DEFAULT_LINKS.length);
  });

  it('draws the links of a word in the panel, opening in a new tab without reaching the video', () => {
    const line = linksLine(DEFAULT_LINKS, 'ja', '橋', 'はし')!;
    const links = [...line.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['Jisho', 'Weblio', 'Wiktionary', 'Pictures']);
    expect(links[0]!.href).toBe('https://jisho.org/search/%E6%A9%8B');
    expect(links[0]!.target).toBe('_blank');
    expect(links[0]!.rel).toContain('noopener');
    expect(links[0]!.getAttribute('aria-label')).toContain('Jisho');
    let reached = false;
    const parent = document.createElement('div');
    parent.addEventListener('click', () => (reached = true));
    parent.append(line);
    links[0]!.addEventListener('click', (e) => e.preventDefault());
    links[0]!.click();
    expect(reached).toBe(false);
    expect(linksLine([], 'ja', '橋')).toBeNull();
  });
});

describe('lookup history (DICT-16)', () => {
  beforeEach(async () => {
    closeLookups();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(LOOKUPS_DB);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });

  const base = { lang: 'de', word: 'Hund', text: 'Hunde', sentence: 'Die Hunde bellen.', title: 'Ein Film', url: 'https://www.youtube.com/watch?v=abc#x', site: 'youtube', startMs: 61_500 };

  it('keeps only what it knows, with the address without its fragment', () => {
    const r = cleanLookup({ ...base, extra: 'no', site: 'evil' }, 5)!;
    expect(r).toEqual({ lang: 'de', word: 'Hund', text: 'Hunde', sentence: 'Die Hunde bellen.', at: 5, title: 'Ein Film', url: 'https://www.youtube.com/watch?v=abc', startMs: 61_500 });
    expect(cleanLookup({ lang: 'de' })).toBeUndefined();
    expect(cleanLookup('nope')).toBeUndefined();
  });

  it('lists newest first, counts a repeat once, deletes one and clears a language or all', async () => {
    await addLookup(cleanLookup(base, 1000)!);
    await addLookup(cleanLookup(base, 2000)!); // the same word and line again: one record
    await addLookup(cleanLookup({ ...base, word: 'Katze', text: '', sentence: 'Eine Katze.' }, 3000)!);
    await addLookup(cleanLookup({ lang: 'ja', word: '橋', sentence: '橋を渡る。', title: 'Page', url: 'https://example.jp/' }, 4000)!);
    let all = await listLookups();
    expect(all.map((r) => r.word)).toEqual(['橋', 'Katze', 'Hund']);
    expect(all[2]!.at).toBe(2000);
    await deleteLookup(all[1]!.id!);
    all = await listLookups();
    expect(all.map((r) => r.word)).toEqual(['橋', 'Hund']);
    expect(await clearLookups('de')).toBe(1);
    expect((await listLookups()).map((r) => r.word)).toEqual(['橋']);
    expect(await clearLookups()).toBe(1);
    expect(await listLookups()).toEqual([]);
  });

  it('filters by language and by text without case or accents', () => {
    const records = [
      { ...cleanLookup(base, 1)!, id: 1 },
      { ...cleanLookup({ ...base, word: 'Bär', text: '', sentence: 'Ein Bär.' }, 2)!, id: 2 },
      { ...cleanLookup({ lang: 'ja', word: '橋', sentence: '橋を渡る。', title: '', url: '' }, 3)!, id: 3 },
    ];
    expect(filterLookups(records, '', 'ja').map((r) => r.id)).toEqual([3]);
    expect(filterLookups(records, 'bar', '').map((r) => r.id)).toEqual([2]);
    expect(filterLookups(records, 'BELLEN', 'de').map((r) => r.id)).toEqual([1]);
    expect(filterLookups(records, '渡', '').map((r) => r.id)).toEqual([3]);
  });

  it('marks the word in its sentence, as written there (its first place)', () => {
    expect(wordRanges({ sentence: 'Die Hunde bellen, Hunde!', word: 'Hund', text: 'Hunde' })).toEqual([[4, 9]]);
    expect(wordRanges({ sentence: 'Ein Hund.', word: 'Hund', text: 'Hunde' })).toEqual([[4, 8]]);
    expect(wordRanges({ sentence: 'no match', word: 'Hund' })).toEqual([]);
  });

  it('goes back to the moment a second early, on each site', () => {
    const getURL = (p: string) => `ext://id${p}`;
    const bili = (url: string, s: number) => `${url}?t=${s}`;
    const local = (s: { title: string; startMs: number }) => `local:${s.title}@${s.startMs}`;
    const at = (over: object) => momentUrl({ ...cleanLookup(base, 1)!, ...over }, getURL, bili, local);
    expect(at({})).toBe('https://www.youtube.com/watch?v=abc&t=60s');
    expect(at({ site: 'netflix', url: 'https://www.netflix.com/watch/1?trackId=2' })).toBe('https://www.netflix.com/watch/1?t=60');
    expect(at({ site: 'bilibili', url: 'https://www.bilibili.com/video/BV1' })).toBe('https://www.bilibili.com/video/BV1?t=60');
    expect(at({ site: 'local', url: '' })).toBe('local:Ein Film@61500');
    expect(at({ site: undefined, startMs: undefined, url: 'https://news.test/a' })).toBe('https://news.test/a');
    expect(at({ site: undefined, url: '' })).toBeUndefined();
  });

  it('takes the sentence of a page paragraph around the word', () => {
    const text = 'Erster Satz. Der Hund bellt laut! Dritter Satz.';
    expect(sentenceAround(text, text.indexOf('Hund'))).toBe('Der Hund bellt laut!');
    expect(sentenceAround('一文目。犬が走る。三文目。', 5)).toBe('犬が走る。');
    const long = `${'a '.repeat(300)}Hund ${'b '.repeat(300)}`;
    const cut = sentenceAround(long, long.indexOf('Hund'), 40);
    expect(cut).toContain('Hund');
    expect(cut.startsWith('…') && cut.endsWith('…')).toBe(true);
  });
});

describe('imported dictionaries in the search (DICT-18)', () => {
  it('turns * and ? into a whole-text pattern, other characters taken as they are', () => {
    const re = patternRegExp('食べ*');
    expect(re.test('食べる')).toBe(true);
    expect(re.test('食べ')).toBe(true);
    expect(re.test('見食べる')).toBe(false);
    expect(patternRegExp('h?nd').test('Hund'.toLowerCase())).toBe(true);
    expect(patternRegExp('a.b').test('axb')).toBe(false);
    expect(patternRegExp('？ん').test('ほん')).toBe(true);
  });

  it('tries the forms an imported dictionary may have', () => {
    expect(importedForms('ja', 'タベル', ['たべる'])).toEqual(['タベル', 'たべる']);
    expect(importedForms('de', 'hund')).toEqual(['hund', 'Hund']);
  });

  it('groups rows by word, whole words first, then by the dictionary’s score', () => {
    const row = (i: number, term: string, reading: string, score: number, glosses: string[]): TermRow =>
      ({ dict: 'd', i, term, reading, termTags: [], tags: [], glosses, score, rules: [] }) as unknown as TermRow;
    const groups = groupRows([row(1, '橋渡し', 'はしわたし', 50, ['mediation']), row(2, '箸', 'はし', 5, ['chopsticks']), row(3, '橋', 'はし', 10, ['bridge']), row(4, '橋', 'はし', 10, ['pontoon'])], new Set(['はし']));
    expect(groups.map((g) => g.term)).toEqual(['橋', '箸', '橋渡し']);
    expect(groups[0]!.senses.map((s) => s.glosses[0])).toEqual(['bridge', 'pontoon']);
  });
});

describe('nested lookup (DICT-17)', () => {
  it('finds the words worth a lookup: the learned script in a gloss, every word in an example', () => {
    expect(lookupWorthy('橋', 'ja', 'script')).toBe(true);
    expect(lookupWorthy('bridge', 'ja', 'script')).toBe(false);
    expect(lookupWorthy('Brücke', 'de', 'script')).toBe(false);
    expect(lookupWorthy('Brücke', 'de', 'all')).toBe(true);
    expect(lookupWorthy('3', 'de', 'all')).toBe(false);
    const text = 'Der Hund, 3 Hunde.';
    expect(wordsOf(text, 'de').map(([a, b]) => text.slice(a, b))).toEqual(['Der', 'Hund', '3', 'Hunde']);
  });

  it('turns the words into named buttons, once', () => {
    const root = document.createElement('div');
    root.append(nestedText('see 橋 (bridge)', 'script'), nestedText('Der Hund bellt.', 'all'));
    markNested(root, 'ja');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.nested-word')];
    expect(buttons.map((b) => b.textContent)).toEqual(['橋', 'Der', 'Hund', 'bellt']);
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Look up 橋');
    expect(buttons[0]!.type).toBe('button');
    expect(root.firstElementChild!.textContent).toBe('see 橋 (bridge)');
    expect(root.firstElementChild!.getAttribute('lang')).toBe('ja');
    markNested(root, 'ja');
    expect(root.querySelectorAll('.nested-word').length).toBe(4);
  });

  it('opens one level deep on a click, closes with Esc and gives the focus back', async () => {
    const asked: { type: string; [k: string]: unknown }[] = [];
    messages.route = async (m) => {
      asked.push(m);
      if (m.type === 'dict:lookupAt') return { token: { text: 'Hund', start: 4, end: 8, isWord: true, lemma: 'Hund', gloss: 'dog', entryIds: [1] } satisfies Token };
      throw new Error(`unexpected ${m.type}`);
    };
    const parent = document.createElement('div');
    const root = document.createElement('div');
    parent.append(root);
    document.body.append(parent);
    root.append(nestedText('Der Hund bellt.', 'all'));
    markNested(root, 'de');
    const nested = new NestedLookup(root, { lang: () => 'de' });
    const word = root.querySelectorAll<HTMLButtonElement>('.nested-word')[1]!;
    word.focus();
    word.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await vi.waitFor(() => expect(nested.el.querySelector('.nested-gloss')?.textContent).toBe('dog'));
    expect(asked[0]).toMatchObject({ type: 'dict:lookupAt', lang: 'de', text: 'Der Hund bellt.', offset: 4 });
    expect(nested.el.getAttribute('role')).toBe('dialog');
    expect(nested.el.querySelector('b')!.getAttribute('lang')).toBe('de');
    expect(document.activeElement).toBe(nested.el);
    // No lookup inside the lookup: one level deep.
    expect(nested.el.querySelector('.nested-word')).toBeNull();
    nested.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(nested.isOpen).toBe(false);
    expect(nested.el.isConnected).toBe(false);
    expect(document.activeElement).toBe(word);
    expect(nested.close()).toBe(false);
    nested.destroy();
    parent.remove();
  });
});

describe('the word panel (DICT-17, 20, 21)', () => {
  const kuso: Entry = {
    id: 3,
    headword: '糞',
    reading: 'くそ',
    pos: ['noun'],
    senses: [
      { glosses: ['shit', 'see 大便'], tags: ['vulg', 'n'] },
      { glosses: ['damn'], tags: ['col', 'int'] },
    ],
    keys: [],
  };
  const token: Token = { text: '糞', start: 0, end: 1, isWord: true, lemma: '糞', reading: 'くそ', pos: 'noun', entryIds: [3], gloss: 'shit', itemKey: '糞|くそ' };

  function panel(onDictionaryPage = false) {
    messages.route = async (m) => {
      if (m.type === 'entries') return [kuso];
      if (m.type === 'dict:lookup') return [];
      if (m.type === 'dict:chars') return {};
      if (m.type === 'notes:get') return null;
      if (m.type === 'dict:audio') return null;
      return null;
    };
    const bounds = document.createElement('div');
    document.body.append(bounds);
    const popup = new WordPopup('ja', bounds, { onDictionaryPage });
    bounds.append(popup.el);
    return { popup, bounds, el: popup.el };
  }

  it('shows only the important usage in the quick look', async () => {
    const { popup, bounds, el } = panel();
    popup.show({ token, pinned: false, state: 'new' }, bounds);
    await vi.waitFor(() => expect(el.querySelector('.usage-tag')).toBeTruthy());
    expect([...el.querySelectorAll('.usage-tag')].map((c) => c.textContent)).toEqual(['vulgar']);
    popup.destroy();
  });

  it('shows usage chips per sense, the links out, "Open in dictionary" and lookup buttons in the full panel', async () => {
    const { popup, bounds, el } = panel();
    popup.show({ token, pinned: true, state: 'new' }, bounds);
    await vi.waitFor(() => expect(el.querySelector('.links-out') && el.querySelector('.entry li')).toBeTruthy());
    const senses = [...el.querySelectorAll('.entry li')];
    expect(senses[0]!.querySelector('.usage-tag')!.textContent).toBe('vulgar');
    expect(senses[1]!.querySelector('.usage-tag')!.textContent).toBe('casual');
    // Raw codes never show.
    expect(el.textContent).not.toMatch(/\bvulg\b|\bcol\b/);
    expect([...el.querySelectorAll('.link-out')].map((a) => a.textContent)).toEqual(['Jisho', 'Weblio', 'Wiktionary', 'Pictures']);
    expect((el.querySelector('.link-out') as HTMLAnchorElement).href).toContain('%E7%B3%9E');
    expect(el.querySelector('.open-dictionary')).toBeTruthy();
    // 大便 inside the English gloss can be looked up; the English words cannot.
    expect([...el.querySelectorAll('.nested-word')].map((b) => b.textContent)).toEqual(['大便']);
    popup.destroy();
  });

  it('offers no "Open in dictionary" on the dictionary page itself', async () => {
    const { popup, bounds, el } = panel(true);
    popup.show({ token, pinned: true, state: 'new' }, bounds);
    await vi.waitFor(() => expect(el.querySelector('.links-out')).toBeTruthy());
    expect(el.querySelector('.open-dictionary')).toBeNull();
    popup.destroy();
  });
});
