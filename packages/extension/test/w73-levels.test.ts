// @vitest-environment node
// ONB-12 (W73): the levels' own word lists, against the real packs, and choosing a level by them.
import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initEngine, loadLanguage } from '@mitaii/engine';

const storage = new Map<string, unknown>();
const file = (path: string) => readFileSync(new URL(`../public${path}`, import.meta.url));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async (k: string) => ({ [k]: storage.get(k) }), set: async (o: Record<string, unknown>) => void Object.entries(o).forEach(([k, v]) => storage.set(k, v)) }, onChanged: { addListener() {}, removeListener() {} } },
    runtime: { getURL: (p: string) => `ext:${p}` },
  },
}));
vi.stubGlobal('fetch', async (url: string) => new Response(new Uint8Array(file(url.slice(4)))));
const wasm = readFileSync(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => initEngine(wasm), packInfo: async () => ({ source: 'bundled' }), analyzeLines: async () => [] }));
vi.mock('../lib/onboarding/packs.ts', () => ({ packWords: async (lang: string) => ({ lang, version: '1', words: [], testWords: [], pseudo: [] }) }));

const { levelKeys, LISTED } = await import('../lib/onboarding/level-lists.ts');
const { LEVELS } = await import('../lib/onboarding/levels.ts');
const { seedLevel } = await import('../lib/onboarding/handler.ts');
const { estimateLevel } = await import('../lib/library/level.ts');
const { knowledgeFor } = await import('../lib/db.ts');

beforeAll(async () => initEngine(wasm));
beforeEach(() => storage.clear());

describe('the lists', () => {
  it.each(LISTED)('%s: every level has one, about as long as the level says, and choosing a level gives it back', async (lang) => {
    for (const level of LEVELS[lang]!.levels) {
      const keys = (await levelKeys(lang, level.name))!;
      expect(keys.size / level.words, level.name).toBeGreaterThan(0.95);
      expect(keys.size / level.words, level.name).toBeLessThan(1.15);
      expect(estimateLevel(lang, keys.size)?.level?.name).toBe(level.name);
    }
  });

  it('the JLPT sizes lie near the last official specification (2004: 728, 1,409, 5,035, 8,009)', () => {
    const size = (name: string) => LEVELS.ja!.levels.find((l) => l.name === name)!.words;
    for (const [name, official] of [['N5', 728], ['N4', 1409], ['N2', 5035], ['N1', 8009]] as const) expect(Math.abs(size(name) / official - 1), name).toBeLessThan(0.1);
  });

  it('other languages have none', async () => {
    expect(await levelKeys('de', 'A1')).toBeUndefined();
    expect(await levelKeys('ja', 'N9')).toBeUndefined();
  });

  it('the keys are the analyser’s: beginners’ sentences are all known at the first levels', async () => {
    const lines = {
      ja: { level: 'N5', easy: ['私は学生です。', '毎日勉強します。', '水を飲みました。', 'これはいい本ですね。', '分かりません。', 'わかりました。', 'テレビを見ます。'], hard: '憂鬱' },
      zh: { level: 'HSK 1', easy: ['我是学生。', '你不会说中文吗？', '我们去学校。', '这个很好。'], hard: '忧郁' },
    };
    for (const [lang, { level, easy, hard }] of Object.entries(lines)) {
      const dir = `/packs/${lang}/`;
      const tokenizer = lang === 'ja' ? Object.fromEntries(readdirSync(new URL(`../public${dir}tokenizer`, import.meta.url)).map((f) => [f, new Uint8Array(file(`${dir}tokenizer/${f}`))])) : undefined;
      const language = loadLanguage(new Uint8Array(file(`${dir}dictionary.pack`)), tokenizer);
      const keys = (await levelKeys(lang, level))!;
      const unknown = language.analyze(easy).flat().filter((t) => t.isWord && !keys.has(t.itemKey ?? '')).map((t) => t.itemKey);
      expect(unknown, lang).toEqual([]);
      expect(keys.has(language.analyze([hard])[0]![0]!.itemKey!)).toBe(false);
    }
  });
});

describe('choosing a level with a list', () => {
  it('takes exactly its words; a lower one gives the rest back', async () => {
    const n5 = (await levelKeys('ja', 'N5'))!;
    const n4 = (await levelKeys('ja', 'N4'))!;
    const only4 = [...n4].find((k) => !n5.has(k))!;
    expect((await seedLevel('ja', 'N4')).seeded).toBe(n4.size);
    expect((await knowledgeFor('ja', [only4])).get(only4)).toMatchObject({ state: 'known', confirmed: false });
    const low = await seedLevel('ja', 'N5');
    expect(low).toMatchObject({ seeded: 0, unseeded: n4.size - n5.size });
    expect((await knowledgeFor('ja', [only4])).get(only4)?.state).not.toBe('known');
  });
});
