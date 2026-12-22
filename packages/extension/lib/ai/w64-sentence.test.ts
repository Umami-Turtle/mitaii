/** W64 (OUT-01): a learner's own sentence corrected through the real service against a fake API. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeBrowser } from './testing.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makeFakeBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { aiHandler } = await import('./handler.ts');
const { DEFAULT_AI_SETTINGS, DEFAULT_PROVIDERS } = await import('./settings.ts');
const { fakeAnthropic } = await import('./testing.ts');
const { readSentenceCheck } = await import('./sentence.ts');
const { recordSpend } = await import('./spend.ts');
import type { CheckSentenceResponse } from './sentence.ts';

const check = (sentence: string) => aiHandler({ type: 'ai:checkSentence', lang: 'de', word: 'Milch', meaning: 'milk', sentence } as never, {}) as Promise<CheckSentenceResponse>;
const settings = (over: object = {}) => fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: true, providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'sk-ant-test' } }, ...over });
const WRONG = { correct: false, wordRight: true, corrected: 'Ich trinke die Milch.', note: 'Milch is feminine.' };

beforeEach(() => {
  fake.current = makeFakeBrowser();
  fake.current.store.set('settings', { nativeLang: 'en' });
  settings();
  fake.current.granted.add('https://api.anthropic.com/*');
});
afterEach(() => vi.unstubAllGlobals());

describe('a sentence of one’s own (OUT-01)', () => {
  it('sends the word, its meaning and the sentence, and returns the correction', async () => {
    const api = fakeAnthropic({ sentence: () => WRONG });
    expect(await check(' Ich trinke der Milch. ')).toEqual({ state: 'ok', ...WRONG });
    const sent = JSON.stringify(api.calls[0]!.body);
    for (const part of ['Milch', 'milk', 'Ich trinke der Milch.', 'German', 'in English']) expect(sent).toContain(part);
    expect(api.calls).toHaveLength(1);
  });

  it('asks nothing when AI help is off or the month’s limit is reached', async () => {
    const api = fakeAnthropic({ sentence: () => WRONG });
    settings({ enabled: false });
    expect(await check('Ich trinke Milch.')).toEqual({ state: 'off' });
    settings({ monthlyCapUsd: 1 });
    await recordSpend('anthropic', 'claude-haiku-5-5', 1000, 1000, 2);
    expect(await check('Ich trinke Milch.')).toEqual({ state: 'limit', which: 'month' });
    expect(api.calls).toHaveLength(0);
  });

  it('keeps the learner’s sentence when it was right, and refuses an answer without a verdict or a correction', () => {
    expect(readSentenceCheck({ correct: true, wordRight: true, corrected: 'Other.', note: '' }, 'Die Milch ist kalt.').corrected).toBe('Die Milch ist kalt.');
    expect(() => readSentenceCheck({ corrected: 'x' }, 'x')).toThrow();
    expect(() => readSentenceCheck({ correct: false, wordRight: false, corrected: ' ', note: '' }, 'x')).toThrow();
  });
});
