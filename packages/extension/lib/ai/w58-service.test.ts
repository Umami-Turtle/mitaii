/**
 * W58: follow-up questions (AI-06), line translations (AI-07), literal translations (AI-08), depth
 * (AI-09), the cost estimate (AI-14) and the monthly limit (AI-15), through the real background service
 * and request code against a fake Anthropic API.
 */
import 'fake-indexeddb/auto';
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
const { setKnownWordCounter } = await import('./service.ts');
const { DEFAULT_AI_SETTINGS, DEFAULT_PROVIDERS } = await import('./settings.ts');
const { askedLines, fakeAnthropic } = await import('./testing.ts');
const { AI_TEXT } = await import('./strings.ts');
const { buildJobs, BatchRun } = await import('./batch.ts');
import type { AiLine, AiRequest, AiResponses, BatchJob } from './types.ts';

const call = <R extends AiRequest>(request: R) => aiHandler(request as never, {}) as Promise<AiResponses[R['type']]>;

function turnOn(change: Record<string, unknown> = {}) {
  fake.current.store.set('ai', {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'sk-ant-test' } },
    ...change,
  });
  fake.current.granted.add('https://api.anthropic.com/*');
}

const lines: AiLine[] = [
  { index: 0, text: 'Wir treffen uns morgen.' },
  { index: 1, text: 'Ich sitze auf der Bank.' },
  { index: 2, text: 'Danach gehe ich zur Bank.' },
  { index: 3, text: 'Der Mörder ist der Gärtner.' },
];
const userText = (body: any): string => body.messages[0].content;

beforeEach(async () => {
  fake.current = makeFakeBrowser();
  fake.current.store.set('settings', { nativeLang: 'en' });
  setKnownWordCounter(undefined);
  await cacheClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('follow-up questions (AI-06)', () => {
  it('answers with the line, the explanation shown and the conversation so far, and keeps it with the line', async () => {
    turnOn();
    const api = fakeAnthropic({
      explain: () => ({ meaning: 'Then I go to the bank.', notes: [{ phrase: 'zur', note: 'zu + der' }] }),
      ask: (body) => ({ answer: userText(body).includes('Conversation so far') ? 'Because of the dative.' : 'It is short for “zu der”.' }),
    });
    await call({ type: 'ai:explain', lang: 'de', lines, line: 2 });
    const first = await call({ type: 'ai:ask', lang: 'de', lines, line: 2, question: 'Why zur?' });
    expect(first).toMatchObject({ state: 'ok', answer: 'It is short for “zu der”.' });
    const prompt = userText(api.calls[1]!.body);
    expect(prompt).toContain('Explanation already given');
    expect(prompt).toContain('zu + der');
    expect(prompt).not.toContain('Mörder'); // spoiler rule: nothing after the line
    expect(api.calls[1]!.body.model).toBe('claude-sonnet-5-5');

    const second = await call({ type: 'ai:ask', lang: 'de', lines, line: 2, question: 'And der?' });
    expect(second.state === 'ok' && second.turns.map((t) => t.q)).toEqual(['Why zur?', 'And der?']);
    expect(userText(api.calls[2]!.body)).toContain('Conversation so far');

    // Kept with the line: there again later, even with AI help off.
    turnOn({ enabled: false });
    const kept = await call({ type: 'ai:thread', lang: 'de', text: 'Danach gehe ich zur Bank.' });
    expect(kept.turns.map((t) => t.a)).toEqual(['It is short for “zu der”.', 'Because of the dative.']);
    // A word's conversation is its own.
    expect((await call({ type: 'ai:thread', lang: 'de', text: 'Danach gehe ich zur Bank.', about: { kind: 'word', word: 'Bank' } })).turns).toEqual([]);
  });

  it('refuses an empty question without a request, and counts the question in spend', async () => {
    turnOn();
    const api = fakeAnthropic({ ask: () => ({ answer: 'Yes.' }) });
    expect(await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: '   ' })).toMatchObject({ state: 'error' });
    expect(api.calls).toHaveLength(0);
    const answer = await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: 'Bench or bank?', about: { kind: 'word', word: 'Bank', gloss: 'bench' } });
    expect(answer.state === 'ok' && answer.spend?.thisMonth[0]).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5', requests: 1 });
    expect(userText(api.calls[0]!.body)).toContain('The question is about the word "Bank" (meaning here: "bench")');
  });
});

describe('lines translated by the AI service (AI-07)', () => {
  it('translates only the lines asked about, caches them per title, and is off unless allowed', async () => {
    turnOn();
    const api = fakeAnthropic({ translate: (body) => ({ lines: askedLines(body).map((line) => ({ line, text: `EN ${line}` })) }) });
    const request = { type: 'ai:translateLines' as const, lang: 'de', lines, targets: [1, 2], title: 'Folge 1' };
    expect(await call(request)).toEqual({ state: 'ok', lines: [{ line: 1, text: 'EN 1' }, { line: 2, text: 'EN 2' }] });
    expect(userText(api.calls[0]!.body)).not.toContain('Mörder');
    expect(userText(api.calls[0]!.body)).toContain('Line 0: "Wir treffen uns morgen." (context)');
    expect(await call(request)).toEqual({ state: 'ok', lines: [{ line: 1, text: 'EN 1', cached: true }, { line: 2, text: 'EN 2', cached: true }] });
    expect(api.calls).toHaveLength(1);
    // Another title: asked again (a line can mean something else there).
    await call({ ...request, title: 'Folge 2' });
    expect(api.calls).toHaveLength(2);

    turnOn({ lineTranslationAi: false });
    expect(await call({ ...request, title: 'Folge 3' })).toEqual({ state: 'off' });
  });
});

describe('literal translations (AI-08)', () => {
  it('is off by default, compares with the official line, and flags only where one was given', async () => {
    turnOn();
    const literal = { type: 'ai:literal' as const, lang: 'de', lines, targets: [{ line: 1, official: 'I am sitting on the bench.' }, { line: 2 }] };
    expect(await call(literal)).toEqual({ state: 'off' });

    turnOn({ literal: 'flags' });
    const api = fakeAnthropic({
      literal: (body) => ({ lines: askedLines(body).map((line) => ({ line, literal: `lit ${line}`, departs: true, note: 'changes the image' })) }),
    });
    const answer = await call(literal);
    expect(answer).toEqual({
      state: 'ok',
      lines: [
        { line: 1, literal: 'lit 1', departs: true, note: 'changes the image' },
        // No official line: nothing to depart from, whatever the model says.
        { line: 2, literal: 'lit 2', departs: false },
      ],
    });
    expect(userText(api.calls[0]!.body)).toContain('Official translation: "I am sitting on the bench."');
    await call(literal);
    expect(api.calls).toHaveLength(1);
  });
});

describe('explanation depth (AI-09)', () => {
  it('follows the known words, or the learner’s choice, and can explain in the language learned', async () => {
    turnOn();
    const api = fakeAnthropic({ explain: () => ({ meaning: 'x', notes: [] }) });
    setKnownWordCounter(async () => 200);
    expect(await call({ type: 'ai:explain', lang: 'de', lines, line: 1 })).toMatchObject({ depth: 'plain' });
    expect(api.calls[0]!.body.system).toContain('for a beginner');
    setKnownWordCounter(async () => 9000);
    expect(await call({ type: 'ai:explain', lang: 'de', lines, line: 1 })).toMatchObject({ depth: 'terse' });
    expect(api.calls[1]!.body.system).toContain('terse notes');

    turnOn({ depth: 'standard', explainInTarget: true });
    expect(await call({ type: 'ai:explain', lang: 'de', lines, line: 1 })).toMatchObject({ depth: 'standard' });
    expect(api.calls[2]!.body.system).toContain('Write in German');
    expect(api.calls).toHaveLength(3); // each depth is its own saved answer
  });
});

describe('the monthly spending limit (AI-15)', () => {
  it('counts the cost per model from the list price, warns near the limit and stops at it', async () => {
    // Sonnet: $2 in, $10 out per million; 1000 in + 200 out = $0.004 per request.
    turnOn({ monthlyCapUsd: 0.01 });
    const api = fakeAnthropic({ ask: () => ({ answer: 'ok' }) });
    const ask = (q: string) => call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: q });
    expect(await ask('one')).toMatchObject({ state: 'ok', spend: { level: 'ok' } });
    const second = await ask('two');
    expect(second).toMatchObject({ state: 'ok', spend: { level: 'near' } });
    expect(second.state === 'ok' && second.spend!.totalUsd).toBeCloseTo(0.008, 6);
    await ask('three'); // goes past the limit: the request was already allowed
    expect(await ask('four')).toEqual({ state: 'limit', which: 'month' });
    expect(api.calls).toHaveLength(3);
    const spend = await call({ type: 'ai:spend' });
    expect(spend).toMatchObject({ level: 'over', capUsd: 0.01, unpriced: 0 });
    expect(spend.thisMonth).toEqual([{ provider: 'anthropic', model: 'claude-sonnet-5-5', requests: 3, inputTokens: 3000, outputTokens: 600, costUsd: expect.closeTo(0.012, 6), unpriced: 0 }]);

    // Raising the limit lets requests through again; 0 means no limit.
    turnOn({ monthlyCapUsd: 0 });
    expect(await ask('five')).toMatchObject({ state: 'ok' });
  });

  it('counts tokens but no cost for a model whose price is unknown, and uses a price the learner entered', async () => {
    turnOn({ providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'k', explainModel: 'claude-new-model' } } });
    fakeAnthropic({ ask: () => ({ answer: 'ok' }) });
    await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: 'q' });
    expect(await call({ type: 'ai:spend' })).toMatchObject({ unpriced: 1, totalUsd: 0 });
    turnOn({ prices: { 'claude-new-model': { input: 1, output: 1 } }, providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'k', explainModel: 'claude-new-model' } } });
    await call({ type: 'ai:ask', lang: 'de', lines, line: 2, question: 'q' });
    expect((await call({ type: 'ai:spend' })).totalUsd).toBeCloseTo(0.0012, 8);
  });

  it('reports a rate limit as an error and still answers afterwards', async () => {
    turnOn();
    const api = fakeAnthropic({ ask: () => ({ answer: 'later' }) });
    api.failNext(429);
    expect(await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: 'q' })).toMatchObject({ state: 'error', error: AI_TEXT.rateLimited });
    expect(await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: 'q' })).toMatchObject({ state: 'ok', answer: 'later' });
  });
});

describe('preparing a whole video (AI-14)', () => {
  const texts = Array.from({ length: 50 }, (_, i) => `Zeile ${i} mit der Bank.`);
  const senses = async (indexes: number[]) =>
    indexes.map((line) => ({ line, words: [{ token: 4, text: 'Bank', lemma: 'Bank', candidates: [{ entryId: 10, sense: 0, gloss: 'bench' }, { entryId: 11, sense: 0, gloss: 'bank' }] }] }));

  it('cuts the work into jobs that never see later lines', async () => {
    const jobs = await buildJobs({ lang: 'de', texts, senses, translate: { title: 'T' } }, 20);
    expect(jobs.map((j) => j.type)).toEqual(['ai:senses', 'ai:translateLines', 'ai:senses', 'ai:translateLines', 'ai:senses', 'ai:translateLines']);
    const second = jobs[2] as Extract<BatchJob, { type: 'ai:senses' }>;
    expect(second.batch).toBe(true);
    expect(Math.max(...second.lines.map((l) => l.index))).toBe(39);
    expect(Math.min(...second.lines.map((l) => l.index))).toBe(16);
  });

  it('estimates requests, tokens and money before running, leaving out lines already answered', async () => {
    turnOn();
    const jobs = await buildJobs({ lang: 'de', texts, senses });
    const run = new BatchRun(jobs, { estimate: (r) => call(r), run: (job) => call(job) });
    const estimate = await run.estimate();
    expect(estimate.state).toBe('ok');
    if (estimate.state !== 'ok') return;
    const e = estimate.estimate;
    // 50 lines of one word, 8 lines per request in a batch run: 7 requests.
    expect(e).toMatchObject({ provider: 'anthropic', model: 'claude-haiku-5-5', lines: 50, cachedLines: 0, words: 50, requests: 7, priceSource: 'list', price: { input: 0.1, output: 0.5 } });
    expect(e.costUsd).toBeCloseTo((e.inputTokens * 0.1 + e.outputTokens * 0.5) / 1e6, 10);
    expect(e.inputTokens).toBeGreaterThan(7 * 300);

    const api = fakeAnthropic({ senses: (body) => ({ lines: askedLines(body).map((line) => ({ line, words: [{ token: 4, choice: 0, gloss: 'bench' }] })) }) });
    const progress: number[] = [];
    expect(await run.run((done) => progress.push(done))).toEqual({ outcome: 'done', lines: 50 });
    expect(progress).toEqual([0, 16, 32, 48, 50]);
    expect(api.calls).toHaveLength(7);
    // Everything is saved: a second estimate has nothing left to do, and lookups are instant.
    const again = await run.estimate();
    expect(again.state === 'ok' && again.estimate).toMatchObject({ requests: 0, cachedLines: 50 });
    const lookup = await call({ type: 'ai:senses', lang: 'de', lines: [{ index: 3, text: texts[3]! }], targets: (await senses([3])) });
    expect(lookup.state === 'ok' && lookup.lines[0]!.choices[0]!.cached).toBe(true);
    expect(api.calls).toHaveLength(7);
  });

  it('asks a line said again only once, and counts it once in the estimate', async () => {
    turnOn();
    // A refrain: the same two lines over and over (Ja. / Nein. in a real show).
    const said = Array.from({ length: 40 }, (_, i) => (i % 2 ? 'Nein, die Bank.' : 'Ja, die Bank.'));
    const jobs = await buildJobs({ lang: 'de', texts: said, senses, translate: { title: 'T' } });
    const run = new BatchRun(jobs, { estimate: (r) => call(r), run: (job) => call(job) });
    const estimate = await run.estimate();
    expect(estimate.state === 'ok' && estimate.estimate).toMatchObject({ lines: 4, cachedLines: 76, requests: 2 });
    const api = fakeAnthropic({
      senses: (body) => ({ lines: askedLines(body).map((line) => ({ line, words: [{ token: 4, choice: 0, gloss: 'bench' }] })) }),
      translate: (body) => ({ lines: askedLines(body).map((line) => ({ line, text: `EN ${line}` })) }),
    });
    expect(await run.run()).toEqual({ outcome: 'done', lines: 80 });
    expect(api.calls).toHaveLength(2);
    expect(api.calls.map((c) => askedLines(c.body))).toEqual([[0, 1], [0, 1]]);
    // Every line has its answer, the repeats too.
    const meanings = await call({ type: 'ai:senses', lang: 'de', lines: said.map((text, index) => ({ index, text })), targets: await senses([37]) });
    expect(meanings.state === 'ok' && meanings.lines[0]!.choices[0]).toMatchObject({ gloss: 'bench', cached: true });
    const translated = await call({ type: 'ai:translateLines', lang: 'de', lines: said.map((text, index) => ({ index, text })), targets: [36, 37], title: 'T' });
    expect(translated).toEqual({ state: 'ok', lines: [{ line: 36, text: 'EN 0', cached: true }, { line: 37, text: 'EN 1', cached: true }] });
    expect(api.calls).toHaveLength(2);
  });

  it('answers a line repeated within one request from the first time it is said', async () => {
    turnOn();
    const api = fakeAnthropic({ translate: (body) => ({ lines: askedLines(body).map((line) => ({ line, text: `EN ${line}` })) }) });
    const said = [{ index: 0, text: 'Ja.' }, { index: 1, text: 'Nein.' }, { index: 2, text: 'Ja.' }];
    expect(await call({ type: 'ai:translateLines', lang: 'de', lines: said, targets: [0, 1, 2], title: 'T' })).toEqual({ state: 'ok', lines: [{ line: 0, text: 'EN 0' }, { line: 1, text: 'EN 1' }, { line: 2, text: 'EN 0' }] });
    expect(askedLines(api.calls[0]!.body)).toEqual([0, 1]);
  });

  it('stops when asked, keeping what was done, and at the monthly limit', async () => {
    turnOn();
    const jobs = await buildJobs({ lang: 'de', texts, senses }, 10);
    const api = fakeAnthropic({ senses: (body) => ({ lines: askedLines(body).map((line) => ({ line, words: [{ token: 4, choice: 1, gloss: 'bank' }] })) }) });
    const run = new BatchRun(jobs, { estimate: (r) => call(r), run: (job) => call(job) });
    const result = await run.run((done) => done >= 20 && run.stop());
    expect(result).toEqual({ outcome: 'stopped', lines: 20 });
    expect(api.calls.length).toBeLessThan(6);

    // Haiku: 1000 in + 200 out = $0.0002 a request; a limit of $0.0003 stops after two.
    turnOn({ monthlyCapUsd: 0.0003 });
    const rest = new BatchRun(jobs.slice(2), { estimate: (r) => call(r), run: (job) => call(job) });
    const capped = await rest.run();
    expect(capped).toMatchObject({ outcome: 'failed', reason: { state: 'limit', which: 'month' } });
  });
});

describe('backups (snapshot extras, part “ai”)', () => {
  it('carry the spend meter, the accuracy counts and the conversations, and bring them back', async () => {
    const { dumpAi, restoreAi } = await import('./backup.ts');
    turnOn();
    fakeAnthropic({ ask: () => ({ answer: 'Yes.' }) });
    await call({ type: 'ai:ask', lang: 'de', lines, line: 1, question: 'Bench?' });
    const { noteCardWithPick } = await import('./accuracy.ts');
    await noteCardWithPick('de', { entryId: 1, sense: 0 });
    const saved = JSON.parse(JSON.stringify(await dumpAi()));
    const bench = saved.threads.filter(([, v]: [string, { turns: { q: string }[] }]) => v.turns.some((t) => t.q === 'Bench?'));
    expect(bench).toHaveLength(1);

    fake.current = makeFakeBrowser();
    fake.current.store.set('settings', { nativeLang: 'en' });
    const { cacheAll } = await import('./cache.ts');
    expect(await restoreAi({ ...saved, threads: [...bench, ['bad', { turns: [{ q: 1 }] }]] })).toBe(3);
    expect((await call({ type: 'ai:spend' })).thisMonth[0]).toMatchObject({ requests: 1 });
    expect((await call({ type: 'ai:accuracy' })).rows).toHaveLength(1);
    expect((await cacheAll('threads')).some(([, v]) => v.turns.some((t) => t.q === 'Bench?'))).toBe(true);
    expect((await cacheAll('threads')).map(([k]) => k)).not.toContain('bad');
    expect(await restoreAi(null)).toBe(0);
  });
});
