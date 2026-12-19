/**
 * W47: level presets (ONB-11) and a pasted text (ONB-08) seed known words with their own reason,
 * never over the learner's own marks, and Undo takes exactly that seeding back. On an in-memory
 * IndexedDB with the real engine.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, splitWords } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RankedWord } from '../../lib/onboarding/wordlist.ts';

const wasm = readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
const storage = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, structuredClone(storage.get(k))])),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}` },
  },
}));
vi.mock('../../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  packInfo: async () => ({ source: 'bundled' }),
  // Every word is its own item key, by its lower-case text; "Anna" stands for a name.
  analyzeLines: async (_lang: string, lines: string[]) =>
    splitWords(lines).map((tokens) => tokens.map((t) => (t.isWord ? { ...t, itemKey: t.text.toLowerCase(), pos: t.text === 'Anna' ? 'name' : 'noun', entryIds: t.text === 'Anna' ? undefined : [1] } : t))),
}));
function words(n: number): RankedWord[] {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1, headword: `w${i + 1}`, pos: ['noun'], rank: i + 1, common: true, key: `w${i + 1}|noun` }));
}
vi.mock('../../lib/onboarding/packs.ts', () => ({
  packWords: async () => ({ lang: 'ja', version: '1', words: words(10000), testWords: [], pseudo: [] }),
}));

const { closeMain, knowledgeFor, recordEvents } = await import('../../lib/db.ts');
const { seedLevel, pastePreview, seedPasted, MAX_PASTE } = await import('../../lib/onboarding/handler.ts');
const { undoSeeding, withSeedExplanation, SOURCE_TEXT, LEVEL_SOURCE, PASTE_SOURCE, SEED_SOURCE } = await import('../../lib/onboarding/seed.ts');
const { findLevel, levelSeedRank, LEVELS, LEVEL_SHARE } = await import('../../lib/onboarding/levels.ts');
const { loadOnboarding } = await import('../../lib/onboarding/settings.ts');
const { seedReason } = await import('../../lib/onboarding/reasons.ts');
const { explanationText, reasonText } = await import('../../lib/overlay/explain-text.ts');
const { seedReasons } = await import('../../lib/i18n/en/seedReasons.ts');
const { seedReasons: deSeedReasons } = await import('../../lib/i18n/locales/de/seedReasons.ts');
const { explain } = await import('../../lib/knowledge/handler.ts');

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
});
afterEach(() => closeMain());

describe('levels', () => {
  it('has JLPT N5–N1, HSK 1–9 and A1–C2, each bigger than the last, capped at the check’s 10,000 words', () => {
    expect(LEVELS.ja!.levels.map((l) => l.name)).toEqual(['N5', 'N4', 'N3', 'N2', 'N1']);
    expect(LEVELS.zh!.levels.map((l) => l.name)).toEqual(['HSK 1', 'HSK 2', 'HSK 3', 'HSK 4', 'HSK 5', 'HSK 6', 'HSK 7', 'HSK 8', 'HSK 9']);
    expect(LEVELS.de!.levels.map((l) => l.name)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
    for (const { levels } of Object.values(LEVELS)) {
      const ranks = levels.map(levelSeedRank);
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
      expect(Math.max(...ranks)).toBeLessThanOrEqual(10000);
    }
    expect(levelSeedRank(findLevel('ja', 'N3')!)).toBe(Math.round(3750 * LEVEL_SHARE));
  });
});

describe('seeding from a level (ONB-11)', () => {
  it('takes the most common words up to the level as known, with its own reason, and never over a learner’s mark', async () => {
    await recordEvents('ja', ['w1|noun'], { type: 'mark', at: 1, state: 'ignored' });
    await recordEvents('ja', ['w2|noun'], { type: 'lookup', at: 1 });
    const outcome = await seedLevel('ja', 'N5');
    const rank = levelSeedRank(findLevel('ja', 'N5')!);
    expect(outcome.seeded).toBe(rank - 2);
    expect(outcome.kept).toBe(2);
    const records = await knowledgeFor('ja', ['w1|noun', 'w2|noun', 'w3|noun', `w${rank}|noun`, `w${rank + 1}|noun`]);
    expect(records.get('w1|noun')?.state).toBe('ignored');
    expect(records.get('w2|noun')?.state).not.toBe('known');
    expect(records.get('w3|noun')).toMatchObject({ state: 'known', confirmed: false, change: { cause: 'assumedKnown', at: outcome.at } });
    expect(records.get(`w${rank}|noun`)?.state).toBe('known');
    expect(records.has(`w${rank + 1}|noun`)).toBe(false);
    expect((await loadOnboarding()).levels.ja).toMatchObject({ name: 'N5', at: outcome.at, seeded: outcome.seeded });

    // The word popup says where it came from, in English and (via the catalogue) German.
    const explanation = (await explain('ja', 'w3|noun')) as { text: string; seedSource?: string };
    expect(explanation.text).toBe(SOURCE_TEXT[LEVEL_SOURCE]);
    expect(explanation.seedSource).toBe(LEVEL_SOURCE);
  });

  it('a lower level takes back what a higher one added; Undo takes a level back', async () => {
    const high = await seedLevel('ja', 'N4');
    const low = await seedLevel('ja', 'N5');
    expect(low.unseeded).toBe(levelSeedRank(findLevel('ja', 'N4')!) - levelSeedRank(findLevel('ja', 'N5')!));
    expect((await knowledgeFor('ja', [`w${levelSeedRank(findLevel('ja', 'N4')!)}|noun`])).get(`w${levelSeedRank(findLevel('ja', 'N4')!)}|noun`)?.state).not.toBe('known');
    expect(high.at).toBeLessThanOrEqual(low.at);
  });

  it('Undo of one seeding leaves the vocabulary check’s and the learner’s words alone', async () => {
    const { seedKnowledge } = await import('../../lib/onboarding/seed.ts');
    await seedKnowledge('ja', words(100), 10, () => 1, 1000, SEED_SOURCE);
    const level = await seedLevel('ja', 'N5');
    await recordEvents('ja', ['w500|noun'], { type: 'lookup', at: level.at + 1 });
    const undone = await undoSeeding('ja', level.at, level.at + 2);
    // Words 1–10 came from the check (kept by the level), word 500 was looked up since.
    expect(undone).toBe(level.seeded - 1);
    const records = await knowledgeFor('ja', ['w5|noun', 'w20|noun', 'w500|noun']);
    expect(records.get('w5|noun')?.state).toBe('known');
    expect(records.get('w20|noun')?.state).not.toBe('known');
    expect(records.get('w500|noun')?.state).not.toBe('known');
  });
});

describe('seeding from a pasted text (ONB-08)', () => {
  it('previews the different words without names and numbers', async () => {
    const preview = await pastePreview('de', 'Der Hund sieht den Hund.\nAnna hat 3 Katzen und 12 Hunde.');
    expect(preview.keys).toEqual(expect.arrayContaining(['hund', 'sieht', 'den', 'hat', 'katzen', 'und', 'hunde']));
    expect(preview.keys).not.toContain('anna');
    expect(preview.keys).not.toContain('3');
    expect(preview.count).toBe(preview.keys.length);
    expect(preview.sample.length).toBeLessThanOrEqual(12);
    expect(preview.cut).toBe(false);
    expect((await pastePreview('de', 'wort '.repeat(MAX_PASTE))).cut).toBe(true);
  });

  it('seeds the previewed words with their own reason, and Undo takes them back', async () => {
    await recordEvents('de', ['hund'], { type: 'mark', at: 1, state: 'new' });
    const outcome = await seedPasted('de', ['hund', 'katze', 'maus']);
    expect(outcome).toMatchObject({ seeded: 2, kept: 1 });
    expect((await knowledgeFor('de', ['katze'])).get('katze')).toMatchObject({ state: 'known', confirmed: false });
    const explanation = await withSeedExplanation('de', 'katze', (await knowledgeFor('de', ['katze'])).get('katze'), { cause: 'assumedKnown', text: 'x' } as never);
    expect(explanation.text).toBe(SOURCE_TEXT[PASTE_SOURCE]);
    expect(await undoSeeding('de', outcome.at)).toBe(2);
    expect((await knowledgeFor('de', ['katze'])).get('katze')?.state).not.toBe('known');
  });
});

describe('reasons', () => {
  it('keeps the background’s English reasons equal to the catalogue, so German can replace them', () => {
    expect(SOURCE_TEXT[LEVEL_SOURCE]).toBe(seedReasons['seed.why.level']);
    expect(SOURCE_TEXT[PASTE_SOURCE]).toBe(seedReasons['seed.why.pasted']);
    expect(deSeedReasons['seed.why.level']).toBeTruthy();
    expect(seedReason({ seedSource: LEVEL_SOURCE }, (k) => k)).toBe('seed.why.level');
    expect(seedReason({ seedSource: SEED_SOURCE }, (k) => k)).toBeUndefined();
    expect(seedReason({}, (k) => k)).toBeUndefined();
  });

  it('rebuilds the English reason exactly, so the popup can say it in German', () => {
    const record = { state: 'known', confirmed: false, change: { cause: 'assumedKnown', at: 1, from: 'new' }, exposures: 0, lookups: 0, glances: 0 } as never;
    const ex = { cause: 'assumedKnown', text: SOURCE_TEXT[LEVEL_SOURCE], seedSource: LEVEL_SOURCE } as never;
    const english = reasonText(ex, record, (key) => (seedReasons as Record<string, string>)[key] ?? key);
    expect(english).toBe(SOURCE_TEXT[LEVEL_SOURCE]);
    expect(explanationText(ex, record)).toBe(SOURCE_TEXT[LEVEL_SOURCE]);
  });
});
