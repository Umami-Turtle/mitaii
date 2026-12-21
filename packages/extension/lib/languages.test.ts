/**
 * The language runtime's own logic, with the engine replaced by a stand-in: where pack files come
 * from (bundled, then downloaded) and how meanings in the learner's language are laid over entries.
 */
import 'fake-indexeddb/auto';
import type { Entry, PackManifest, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './packs/fake-browser.ts';

// One browser for the whole file: languages.ts listens to its storage from the moment it is imported.
const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
/** Every list of the learner's words handed to a stand-in language (LANG-50). */
const userWordCalls = vi.hoisted(() => [] as string[][]);
fake.current = makePackBrowser();
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

/** A stand-in pack is JSON: its manifest and entries. */
interface FakePack {
  manifest: Partial<PackManifest>;
  entries: Entry[];
}
const encode = (p: FakePack) => new TextEncoder().encode(JSON.stringify(p));

vi.mock('@mitaii/engine', () => {
  const resets = new Set<() => void>();
  return {
    MANIFEST_FILE: 'dictionary.json',
    PACK_FILE: 'dictionary.pack',
    initEngine: async () => {},
    onEngineReset: (l: () => void) => resets.add(l),
    splitWords: (lines: string[]) => lines.map((l) => [{ text: l, start: 0, end: l.length, isWord: true }]),
    splitWordsIn: (_lang: string, lines: string[]) => lines.map((l) => [{ text: l, start: 0, end: l.length, isWord: true }]), // W56
    shortGloss: (e: Entry) => e.senses[0]!.glosses.join('; '),
    loadLanguage: (bytes: Uint8Array) => {
      const pack = JSON.parse(new TextDecoder().decode(bytes)) as FakePack;
      const byId = new Map(pack.entries.map((e) => [e.id, e]));
      return {
        manifest: pack.manifest,
        entries: (ids: number[]) => ids.flatMap((id) => (byId.has(id) ? [structuredClone(byId.get(id)!)] : [])),
        setUserWords: (words: string[]) => userWordCalls.push(words),
        // The dragged stretch becomes one word, entry 1 or 2 like the others.
        resplit: (line: string, start: number, end: number): Token[] => {
          const text = line.slice(start, end);
          const id = text.startsWith('H') ? 1 : 2;
          return [{ text, start, end, isWord: true, entryIds: [id], gloss: byId.get(id)?.senses[0]?.glosses.join('; ') }];
        },
        // Every word is entry 1 or 2, by its first letter.
        analyze: (lines: string[]) =>
          lines.map((l) =>
            l.split(' ').map((w): Token => {
              const id = w.startsWith('H') ? 1 : 2;
              return { text: w, start: 0, end: w.length, isWord: true, entryIds: [id], gloss: byId.get(id)?.senses[0]?.glosses.join('; ') };
            }),
          ),
      };
    },
  };
});

const { analyzeLines, entriesById, forgetLanguage, forgetUserWord, packInfo, packStatus, resplitLine } = await import('./languages.ts');
const { setGlossTranslator, GLOSS_SETTINGS_KEY } = await import('./gloss-language.ts');
const { commitPack, writeStoredFile, closePackStore, PACKS_DB } = await import('./packs/store.ts');
const { forgetReleaseIndex } = await import('./packs/download.ts');

const entry = (id: number, headword: string, glosses: string[]): Entry => ({ id, headword, pos: ['noun'], senses: glosses.map((g) => ({ glosses: [g] })), keys: [] });
const manifest: PackManifest = {
  lang: 'de',
  version: '1',
  glossLang: 'en',
  entryCount: 2,
  entries: 'dictionary.pack',
  sources: [],
  glosses: [
    { lang: 'de', file: 'glosses-de.pack', entryCount: 1, sources: [] },
    { lang: 'fr', file: 'glosses-fr.pack', entryCount: 2, sources: [] },
  ],
};
const files: Record<string, Uint8Array> = {
  'dictionary.json': new TextEncoder().encode(JSON.stringify(manifest)),
  'dictionary.pack': encode({ manifest, entries: [entry(1, 'Haus', ['house']), entry(2, 'Tür', ['door'])] }),
  // Gloss files are lined up with the pack's ids; entry 2 has meanings in neither.
  'glosses-de.pack': encode({ manifest: { ...manifest, glossLang: 'de' }, entries: [entry(1, '', ['Gebäude']), { ...entry(2, '', []), senses: [] }] }),
  'glosses-fr.pack': encode({ manifest: { ...manifest, glossLang: 'fr' }, entries: [entry(1, '', ['maison']), { ...entry(2, '', []), senses: [] }] }),
};

let bundled = true;
beforeEach(async () => {
  fake.current.store.clear();
  await choose('en');
  bundled = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      const path = url.replace('chrome-extension://test/packs/de/', '');
      if (bundled && url.startsWith('chrome-extension://test/packs/de/') && files[path]) return new Response(files[path] as Uint8Array<ArrayBuffer>);
      return new Response('', { status: 404 });
    }),
  );
  forgetLanguage('de');
  forgetReleaseIndex();
  setGlossTranslator(undefined);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  closePackStore();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(PACKS_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

async function choose(lang: string, monolingual = false) {
  await fake.current.browser.storage.local.set({ [GLOSS_SETTINGS_KEY]: { lang, monolingual } });
}

describe('meanings in the learner’s language', () => {
  it('leaves English entries alone for an English speaker', async () => {
    await choose('en');
    expect(await entriesById('de', [1, 2])).toEqual([entry(1, 'Haus', ['house']), entry(2, 'Tür', ['door'])]);
  });

  it('lays the learner’s language over the entries and labels the English fallback', async () => {
    await choose('fr');
    const [haus, tuer] = await entriesById('de', [1, 2]);
    expect(haus).toMatchObject({ headword: 'Haus', senses: [{ glosses: ['maison'] }], glossLang: 'fr' });
    expect(tuer).toMatchObject({ headword: 'Tür', senses: [{ glosses: ['door'] }], glossLang: 'en' });
  });

  it('marks every entry as English when the pack has nothing in the learner’s language', async () => {
    await choose('it');
    expect((await entriesById('de', [1, 2])).map((e) => e.glossLang)).toEqual(['en', 'en']);
  });

  it('shows monolingual definitions first when asked, then the learner’s language', async () => {
    await choose('fr', true);
    const [haus, tuer] = await entriesById('de', [1, 2]);
    expect(haus).toMatchObject({ senses: [{ glosses: ['Gebäude'] }], glossLang: 'de' });
    expect(tuer).toMatchObject({ senses: [{ glosses: ['door'] }], glossLang: 'en' });
  });

  it('hands English fallbacks to a registered translator', async () => {
    await choose('fr');
    const translate = vi.fn(async (entries: Entry[], lang: string) => entries.map((e) => ({ ...e, senses: [{ glosses: ['porte'], tags: ['ai'] }], glossLang: lang })));
    setGlossTranslator(translate);
    const [, tuer] = await entriesById('de', [1, 2]);
    expect(translate).toHaveBeenCalledWith([expect.objectContaining({ id: 2 })], 'fr', 'de');
    expect(tuer).toMatchObject({ senses: [{ glosses: ['porte'], tags: ['ai'] }], glossLang: 'fr' });
  });

  it('gives subtitle words their short meaning in the learner’s language', async () => {
    await choose('fr');
    const [line] = await analyzeLines('de', ['Haus Tür']);
    expect(line!.map((t) => t.gloss)).toEqual(['maison', 'door']);
  });

  it('follows a change of language', async () => {
    await choose('en');
    expect((await entriesById('de', [1]))[0]!.senses[0]!.glosses).toEqual(['house']);
    await choose('fr');
    expect((await entriesById('de', [1]))[0]!.senses[0]!.glosses).toEqual(['maison']);
  });
});

describe('where packs come from', () => {
  it('uses the bundled pack', async () => {
    expect(await packStatus('de')).toMatchObject({ state: 'ready', pack: { source: 'bundled', version: '1', glossLangs: ['de', 'fr'] } });
  });

  it('splits words without a dictionary when there is no pack', async () => {
    bundled = false;
    expect(await analyzeLines('de', ['Haus Tür'])).toEqual([[{ text: 'Haus Tür', start: 0, end: 8, isWord: true }]]);
    expect(await entriesById('de', [1])).toEqual([]);
    expect((await packInfo('de')).source).toBe('none');
  });

  it('uses a downloaded pack when none is bundled', async () => {
    bundled = false;
    for (const [path, bytes] of Object.entries(files)) await writeStoredFile('de', '1', path, 'x', bytes);
    await commitPack({ lang: 'de', version: '1', files: ['dictionary.json', 'dictionary.pack'], glossLangs: ['fr'], installedAt: 1, checkedAt: Date.now() });
    await choose('fr');
    expect((await entriesById('de', [1]))[0]).toMatchObject({ senses: [{ glosses: ['maison'] }], glossLang: 'fr' });
    expect(await packInfo('de')).toMatchObject({ source: 'installed', version: '1', glossLangs: ['fr'] });
  });
});

describe('the learner’s own words (LANG-50)', () => {
  it('hands the stored words to the language whenever it loads', async () => {
    userWordCalls.length = 0;
    await fake.current.browser.storage.local.set({ 'userWords:de': ['HausTür'] });
    forgetLanguage('de');
    await analyzeLines('de', ['Haus']);
    expect(userWordCalls).toEqual([['HausTür']]);
  });

  it('makes a dragged stretch one word, keeps it, and takes it back', async () => {
    userWordCalls.length = 0;
    await choose('fr');
    const result = await resplitLine('de', 'Hausboot fährt', 0, 4);
    expect(result).toMatchObject({ word: 'Haus', tokens: [{ text: 'Haus', start: 0, end: 4, gloss: 'maison' }] });
    expect(fake.current.store.get('userWords:de')).toEqual(['Haus']);
    expect(userWordCalls.at(-1)).toEqual(['Haus']);
    await forgetUserWord('de', 'Haus');
    expect(fake.current.store.get('userWords:de')).toEqual([]);
    expect(userWordCalls.at(-1)).toEqual([]);
  });
});
