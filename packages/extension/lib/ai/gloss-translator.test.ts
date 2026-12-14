import 'fake-indexeddb/auto';
import type { Entry } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeBrowser } from './testing.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makeFakeBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { cacheClear } = await import('./cache.ts');
const { aiHandler } = await import('./handler.ts');
const { applyCachedTranslations, cachedGlossTranslator, isAiTranslated, senseSource } = await import('./gloss-translator.ts');
const { DEFAULT_AI_SETTINGS, DEFAULT_PROVIDERS } = await import('./settings.ts');
const { anthropicReply, stubFetch } = await import('./testing.ts');
const { glossTranslator } = await import('../gloss-language.ts');

const bank: Entry = { id: 10, headword: 'Bank', pos: ['noun'], keys: [], glossLang: 'en', senses: [{ glosses: ['bench'] }, { glosses: ['bank', 'financial institution'], tags: ['finance'] }] };

function turnOn() {
  fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: true, providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'sk-ant-test' } } });
  fake.current.granted.add('https://api.anthropic.com/*');
}

const translate = (sense: number, gloss: string) => aiHandler({ type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense, gloss, glossLang: 'en', learnerLang: 'fr' }, {});

beforeEach(async () => {
  fake.current = makeFakeBrowser();
  await cacheClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('AI gloss translation through the gloss layer (LANG-04)', () => {
  it('is registered with the gloss layer by the AI module', () => {
    expect(glossTranslator()).toBe(cachedGlossTranslator);
  });

  it('lays translations the learner asked for over English meanings, without asking the provider', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ gloss: 'banc' }));
    await translate(0, 'bench');
    expect(calls).toHaveLength(1);
    const [out] = await cachedGlossTranslator([bank], 'fr', 'de');
    expect(calls).toHaveLength(1);
    expect(out!.senses[0]).toEqual({ glosses: ['banc'], tags: ['AI translation'], aiSource: 'bench' });
    expect(isAiTranslated(out!.senses[0]!)).toBe(true);
    // The second meaning was never asked for: still English, so the entry is still a fallback.
    expect(out!.senses[1]).toEqual(bank.senses[1]);
    expect(out!.glossLang).toBe('en');
  });

  it('marks the entry as in the learner’s language once every meaning is translated', async () => {
    turnOn();
    const answers = ['banc', 'banque'];
    stubFetch(() => anthropicReply({ gloss: answers.shift() }));
    await translate(0, 'bench');
    await translate(1, 'bank; financial institution');
    const [out] = await cachedGlossTranslator([bank], 'fr', 'de');
    expect(out!.glossLang).toBe('fr');
    expect(out!.senses.map((s) => s.glosses[0])).toEqual(['banc', 'banque']);
    expect(out!.senses[1]!.tags).toEqual(['finance', 'AI translation']);
    // Translating again starts from the original, not the translation.
    expect(senseSource(out!.senses[1]!)).toBe('bank; financial institution');
    const [again] = await cachedGlossTranslator(out ? [out] : [], 'fr', 'de');
    expect(again!.senses[1]!.tags).toEqual(['finance', 'AI translation']);
  });

  it('does nothing while AI help is off, even with translations cached', async () => {
    turnOn();
    stubFetch(() => anthropicReply({ gloss: 'banc' }));
    await translate(0, 'bench');
    fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: false });
    expect(await cachedGlossTranslator([bank], 'fr', 'de')).toEqual([bank]);
  });

  it('keeps translations per learner language', async () => {
    const seen: string[][] = [];
    const out = await applyCachedTranslations([bank], 'es', 'de', async (keys) => {
      seen.push(keys);
      return new Map();
    });
    expect(out).toEqual([bank]);
    expect(seen[0]).toHaveLength(2);
    expect(seen[0]!.every((k) => k.includes('es'))).toBe(true);
  });
});
