/** W58: prices and the cost maths (AI-14, AI-15), the spend meter, depth (AI-09), accuracy counts (AI-10), the browser's translator (AI-07). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeBrowser } from './testing.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makeFakeBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { costOf, estimateTokens, priceFor } = await import('./pricing.ts');
const { capReached, loadSpend, monthOf, previousMonth, recordSpend, summarize } = await import('./spend.ts');
const { depthForKnown, resolveDepth } = await import('./depth.ts');
const { accuracyCsv, loadAccuracy, markChange, noteCardWithPick, noteChange, pickForCard } = await import('./accuracy.ts');
const { apiLanguage, BrowserTranslator } = await import('./browser-translator.ts');

beforeEach(() => {
  fake.current = makeFakeBrowser();
});

describe('prices (AI-14, AI-15)', () => {
  it('takes the learner’s price first, Ollama as free, Anthropic’s list, then OpenRouter’s own list', () => {
    expect(priceFor('anthropic', 'claude-haiku-5-5')).toEqual({ input: 0.1, output: 0.5, source: 'list' });
    expect(priceFor('anthropic', 'claude-haiku-5-5', { 'claude-haiku-5-5': { input: 1, output: 2 } })).toEqual({ input: 1, output: 2, source: 'learner' });
    expect(priceFor('anthropic', 'claude-unknown')).toBeUndefined();
    expect(priceFor('ollama', 'llama3')).toEqual({ input: 0, output: 0, source: 'local' });
    expect(priceFor('openai', 'gpt-x')).toBeUndefined();
    expect(priceFor('openrouter', 'openrouter/free')).toMatchObject({ input: 0, output: 0 });
    expect(priceFor('openrouter', 'some/model:free')).toMatchObject({ input: 0, output: 0 });
    const listed = [{ id: 'a/b', prompt: '0.000003', completion: '0.000015' }, { id: 'router', prompt: '-1', completion: '-1' }];
    expect(priceFor('openrouter', 'a/b', {}, listed)).toEqual({ input: 3, output: 15, source: 'provider' });
    expect(priceFor('openrouter', 'router', {}, listed)).toBeUndefined();
    expect(priceFor('openrouter', 'missing', {}, listed)).toBeUndefined();
  });

  it('works out dollars from tokens per million', () => {
    expect(costOf({ input: 2, output: 10 }, 1000, 200)).toBeCloseTo(0.004, 10);
    expect(costOf({ input: 0.1, output: 0.5 }, 1_000_000, 1_000_000)).toBeCloseTo(0.6, 10);
    expect(costOf({ input: 1, output: 1 }, -5, 0)).toBe(0);
  });

  it('estimates tokens: about 3.5 letters each, one per character for Japanese and Chinese', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('Ich gehe nach Hause.')).toBe(6);
    expect(estimateTokens('明日は雨です')).toBe(Math.ceil(6 * 1.2));
  });
});

describe('the spend meter (AI-15)', () => {
  const dec = new Date(2026, 11, 20);
  it('counts per month, service and model, with this month and last', async () => {
    await recordSpend('anthropic', 'claude-haiku-5-5', 1000, 200, 0.0002, new Date(2026, 10, 3));
    await recordSpend('anthropic', 'claude-haiku-5-5', 1000, 200, 0.0002, dec);
    await recordSpend('anthropic', 'claude-sonnet-5-5', 1000, 200, 0.004, dec);
    await recordSpend('openai', 'gpt-x', 500, 100, undefined, dec);
    const s = await loadSpend(0, dec);
    expect(s.month).toBe('2026-12');
    expect(s.lastMonth).toBe('2026-11');
    expect(s.thisMonth.map((r) => r.model)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-x']);
    expect(s.totalUsd).toBeCloseTo(0.0042, 10);
    expect(s.lastTotalUsd).toBeCloseTo(0.0002, 10);
    expect(s.unpriced).toBe(1);
    expect(s.level).toBe('ok');
    expect(s.share).toBeUndefined();
  });

  it('warns from 80 % of the limit and stops at it; 0 is no limit', async () => {
    const store = { months: { '2026-12': { k: { provider: 'anthropic' as const, model: 'm', requests: 1, inputTokens: 0, outputTokens: 0, costUsd: 8, unpriced: 0 } } } };
    expect(summarize(store, 10, dec)).toMatchObject({ level: 'near', share: 0.8 });
    expect(summarize(store, 8, dec)).toMatchObject({ level: 'over' });
    expect(summarize(store, 20, dec)).toMatchObject({ level: 'ok' });
    expect(summarize(store, 0, dec)).toMatchObject({ level: 'ok', capUsd: 0 });
    await recordSpend('anthropic', 'm', 0, 0, 5, dec);
    expect(await capReached(5, dec)).toBe(true);
    expect(await capReached(6, dec)).toBe(false);
    expect(await capReached(0, dec)).toBe(false);
    // A new month starts from nothing.
    expect(await capReached(5, new Date(2027, 0, 1))).toBe(false);
  });

  it('names months and the one before', () => {
    expect(monthOf(new Date(2027, 0, 9))).toBe('2027-01');
    expect(previousMonth('2027-01')).toBe('2026-12');
    expect(previousMonth('2026-10')).toBe('2026-09');
  });
});

describe('explanation depth (AI-09)', () => {
  it('picks plain words for beginners and terse notes for advanced learners, per language', () => {
    expect(depthForKnown('de', 300)).toBe('plain');
    expect(depthForKnown('de', 2500)).toBe('standard');
    expect(depthForKnown('de', 6000)).toBe('terse');
    expect(depthForKnown('ja', 5000)).toBe('standard');
    expect(depthForKnown('ko', 400)).toBe('plain');
    expect(resolveDepth('auto', 'de', undefined)).toBe('standard');
    expect(resolveDepth('terse', 'de', 10)).toBe('terse');
    expect(resolveDepth('auto', 'zh', 5000)).toBe('terse');
  });
});

describe('how often the AI’s meaning is changed (AI-10)', () => {
  const ai = { entryId: 11, sense: 0, provider: 'anthropic' as const, model: 'claude-haiku-5-5' };
  it('keeps the AI’s pick on a card, changed when another meaning was saved', () => {
    expect(pickForCard(undefined, { entryId: 11, sense: 0 })).toBeUndefined();
    expect(pickForCard({ entryId: -1, sense: -1 }, { entryId: 11 })).toBeUndefined();
    expect(pickForCard(ai, { entryId: 11, sense: 0 })).toEqual(ai);
    expect(pickForCard(ai, { entryId: 11, sense: 2 })).toEqual({ ...ai, changed: 'key' });
    expect(pickForCard(ai, { entryId: 10, sense: 0 })).toEqual({ ...ai, changed: 'key' });
  });

  it('counts each card once, and a change once, per language and model; exports a CSV', async () => {
    await noteCardWithPick('de', ai, Date.UTC(2026, 11, 1));
    await noteCardWithPick('de', { ...ai, changed: 'key' });
    const card = { aiPick: ai };
    const picked = { ...card, ...markChange(card, 1, 'picker') };
    expect(picked.aiPick).toEqual({ ...ai, changed: 'picker' });
    await noteChange('de', card, picked);
    // Changing it again does not count twice; choosing the AI's meaning is no change.
    expect(markChange(picked, 2, 'picker')).toEqual({});
    expect(markChange(card, 0, 'picker')).toEqual({});
    expect(markChange({}, 1, 'edit')).toEqual({});
    await noteChange('de', picked, picked);
    await noteCardWithPick('ja', { entryId: 1, sense: 0 });
    const rows = await loadAccuracy();
    expect(rows).toEqual([
      { lang: 'de', provider: 'anthropic', model: 'claude-haiku-5-5', cards: 2, changed: 2, ways: { key: 1, picker: 1, edit: 0 }, since: Date.UTC(2026, 11, 1) },
      { lang: 'ja', provider: 'unknown', model: 'unknown', cards: 1, changed: 0, ways: { key: 0, picker: 0, edit: 0 }, since: expect.any(Number) },
    ]);
    const csv = accuracyCsv(rows).split('\n');
    expect(csv[0]).toBe('language,service,model,cards_with_ai_meaning,changed,changed_share,by_meaning_key,by_review_picker,by_editing,counting_since');
    expect(csv[1]).toBe('de,anthropic,claude-haiku-5-5,2,2,1.0000,1,1,0,2026-12-01');
  });
});

describe('the browser’s own translator (AI-07)', () => {
  it('maps language codes as the Translator API takes them', () => {
    expect(apiLanguage('de-DE')).toBe('de');
    expect(apiLanguage('zh-TW')).toBe('zh-Hant');
    expect(apiLanguage('zh')).toBe('zh');
    expect(apiLanguage('ja_JP')).toBe('ja');
  });

  it('says none without the API, and translates with it once a pair is available', async () => {
    expect(await new BrowserTranslator(undefined).state('de', 'en')).toBe('none');
    const translate = vi.fn(async (text: string) => `[${text}]`);
    const api = {
      availability: vi.fn(async ({ sourceLanguage }: { sourceLanguage: string }) => (sourceLanguage === 'de' ? 'available' : sourceLanguage === 'ja' ? 'downloadable' : 'unavailable')),
      create: vi.fn(async (o: { monitor?: (m: { addEventListener: (t: 'downloadprogress', l: (e: Event & { loaded?: number }) => void) => void }) => void }) => {
        o.monitor?.({ addEventListener: (_t, l) => l(Object.assign(new Event('downloadprogress'), { loaded: 1 })) });
        return { translate };
      }),
    };
    const browserTranslator = new BrowserTranslator(api);
    expect(await browserTranslator.state('de', 'en')).toBe('available');
    expect(await browserTranslator.state('ja', 'en')).toBe('downloadable');
    expect(await browserTranslator.state('xx', 'en')).toBe('unavailable');
    expect(await browserTranslator.state('en', 'en-GB')).toBe('unavailable');
    expect(await browserTranslator.translate('de', 'en', 'Hallo')).toBe('[Hallo]');
    expect(await browserTranslator.translate('de', 'en', 'Tschüss')).toBe('[Tschüss]');
    expect(api.create).toHaveBeenCalledTimes(1);
    // A pair that needs a download is not started without the learner's click.
    expect(await browserTranslator.translate('ja', 'en', 'こんにちは')).toBeUndefined();
    const progress: number[] = [];
    expect(await browserTranslator.translator('ja', 'en', (p) => progress.push(p))).toBeDefined();
    expect(progress).toEqual([1]);
    expect(await browserTranslator.state('ja', 'en')).toBe('available');
  });
});
