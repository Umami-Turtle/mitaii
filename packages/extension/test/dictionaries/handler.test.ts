import { readFile } from 'node:fs/promises';
import { initEngine, loadLanguage, type Language } from '@mitaii/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

/** The real German pack, read the way lib/languages.ts would (which fetches from the extension). */
let de: Language;
const engine = { lookupAt: true };
vi.mock('../../lib/languages.ts', () => ({
  analyzeLines: async (_lang: string, lines: string[]) => de.analyze(lines),
  entriesById: async (_lang: string, ids: number[]) => de.entries(ids),
  get lookupAt() {
    return engine.lookupAt ? async (_lang: string, text: string, offset: number) => de.lookupAt(text, offset) : undefined;
  },
}));
vi.mock('../../lib/db.ts', () => ({
  knowledgeFor: async (_lang: string, keys: string[]) => new Map(keys.filter((k) => k === 'anrufen|verb').map((k) => [k, { state: 'learning' }])),
}));

const { lookupAt, tokenFromLookup } = await import('../../lib/dictionaries/handler.ts');

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
  de = loadLanguage(new Uint8Array(await readFile(new URL('../../public/packs/de/dictionary.pack', import.meta.url))));
});

describe('lookup at a position in page text', () => {
  const sentence = 'Ich rufe dich morgen an.';

  it('finds the word with the same analysis as subtitles: a separated verb, both parts, and its state', async () => {
    const found = await lookupAt('de', sentence, sentence.indexOf('an.'));
    expect(found?.token.lemma).toBe('anrufen');
    expect(found?.ranges).toEqual([
      [4, 8],
      [21, 23],
    ]);
    expect(found?.state).toBe('learning');
    expect((await lookupAt('de', sentence, 15))?.token).toMatchObject({ lemma: 'morgen', itemKey: 'morgen|adv' });
    expect((await lookupAt('de', sentence, 15))?.state).toBe('new');
  });

  it('answers nothing between words, past the end, or for huge text', async () => {
    expect(await lookupAt('de', sentence, 3)).toBeNull();
    expect(await lookupAt('de', sentence, 99)).toBeNull();
    expect(await lookupAt('de', 'Hund '.repeat(1000), 0)).toBeNull();
  });

  it('falls back to the engine’s longest match where the analyser found no dictionary word', async () => {
    // A typo glued to a compound: the analyser has no entry for the whole, the cursor lookup finds "Hundehütten".
    const text = 'Die Hundehüttenzz stehen da.';
    engine.lookupAt = false;
    expect(await lookupAt('de', text, 5)).toBeNull();
    engine.lookupAt = true;
    const found = await lookupAt('de', text, 5);
    expect(found?.token).toMatchObject({ text: 'Hundehütten', lemma: 'Hundehütte', start: 4, end: 15 });
    expect(found?.ranges).toEqual([[4, 15]]);
    expect(found?.state).toBe('new');
  });

  it('turns a cursor lookup into a token for the popup, with the inflection as its breakdown', () => {
    const token = tokenFromLookup({
      start: 2,
      end: 9,
      text: '食べさせた',
      lemma: '食べる',
      reasons: ['causative', 'past'],
      entries: [{ id: 5, headword: '食べる', reading: 'たべる', pos: ['verb'], senses: [{ glosses: ['to eat', 'to consume'] }, { glosses: ['x'] }], keys: [] }],
    });
    expect(token).toEqual({
      text: '食べさせた',
      start: 2,
      end: 9,
      isWord: true,
      lemma: '食べる',
      reading: 'たべる',
      pos: 'verb',
      entryIds: [5],
      gloss: 'to eat; to consume',
      parts: [{ text: '食べる', label: 'causative · past' }],
    });
  });
});
