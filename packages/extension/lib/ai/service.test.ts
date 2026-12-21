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
const { DEFAULT_AI_SETTINGS, DEFAULT_PROVIDERS } = await import('./settings.ts');
const { AI_TEXT } = await import('./strings.ts');
const { anthropicReply, json, stubFetch } = await import('./testing.ts');
import type { AiLine, AiRequest, AiResponses, SensesRequest, SenseWord } from './types.ts';

const KEY = 'sk-ant-test-key';
const call = <R extends AiRequest>(request: R) => aiHandler(request as never, {}) as Promise<AiResponses[R['type']]>;

function turnOn(change: Record<string, unknown> = {}) {
  fake.current.store.set('ai', {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: KEY } },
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
const bank = (token: number): SenseWord => ({
  token,
  text: 'Bank',
  lemma: 'Bank',
  candidates: [
    { entryId: 10, sense: 0, gloss: 'bench' },
    { entryId: 11, sense: 0, gloss: 'bank (money)' },
  ],
});
const sensesRequest = (line: number, extra: Partial<SensesRequest> = {}): SensesRequest => ({ type: 'ai:senses', lang: 'de', lines, targets: [{ line, words: [bank(4)] }], ...extra });

beforeEach(async () => {
  fake.current = makeFakeBrowser();
  fake.current.store.set('settings', { nativeLang: 'en' });
  await cacheClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('with AI turned off (the default)', () => {
  it('answers “off” for everything and never touches the network', async () => {
    const { fetchMock } = stubFetch(() => json({}));
    expect(await call(sensesRequest(1))).toEqual({ state: 'off' });
    expect(await call({ type: 'ai:explain', lang: 'de', lines, line: 1 })).toEqual({ state: 'off' });
    expect(await call({ type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense: 0, gloss: 'bench', learnerLang: 'fr' })).toEqual({ state: 'off' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores messages of other modules', () => {
    expect(aiHandler({ type: 'review:queue' }, {})).toBeUndefined();
  });
});

describe('turned on but not ready', () => {
  it('says the key is missing', async () => {
    turnOn({ providers: DEFAULT_PROVIDERS });
    expect(await call(sensesRequest(1))).toEqual({ state: 'unconfigured', reason: AI_TEXT.noKey });
  });

  it('says the site permission is missing', async () => {
    turnOn();
    fake.current.granted.clear();
    expect(await call(sensesRequest(1))).toEqual({ state: 'unconfigured', reason: AI_TEXT.noPermission });
  });
});

describe('meanings for this sentence (AI-01)', () => {
  it('asks once, labels nothing as cached the first time, and caches the pick', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ lines: [{ line: 2, words: [{ token: 4, choice: 1, gloss: 'bank' }] }] }));
    const first = await call(sensesRequest(2));
    expect(first).toEqual({ state: 'ok', lines: [{ line: 2, choices: [{ token: 4, entryId: 11, sense: 0, gloss: 'bank', provider: 'anthropic', model: 'claude-haiku-5-5' }] }] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.model).toBe('claude-haiku-5-5');

    // The same line again, here or in another video: from the cache, no request.
    const again = await call({ ...sensesRequest(2), lines: [{ index: 57, text: 'Danach gehe ich zur Bank.' }], targets: [{ line: 57, words: [bank(4)] }] });
    expect(again).toEqual({ state: 'ok', lines: [{ line: 57, choices: [{ token: 4, entryId: 11, sense: 0, gloss: 'bank', cached: true, provider: 'anthropic', model: 'claude-haiku-5-5' }] }] });
    expect(calls).toHaveLength(1);
    expect(fake.current.store.get('aiUsage')).toMatchObject({ requests: 1, inputTokens: 100, outputTokens: 20 });
  });

  it('sends nothing after the last line asked about, even when given the whole track (AI-03)', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ lines: [] }));
    await call(sensesRequest(2));
    expect(JSON.stringify(calls[0]!.body)).not.toContain('Gärtner');
    expect(JSON.stringify(calls[0]!.body)).toContain('Wir treffen uns morgen');
  });

  it('asks for several lines in one request and splits the answer', async () => {
    turnOn();
    const { calls } = stubFetch(() =>
      anthropicReply({
        lines: [
          { line: 1, words: [{ token: 4, choice: 0, gloss: 'bench' }] },
          { line: 2, words: [{ token: 4, choice: 1, gloss: 'bank' }] },
        ],
      }),
    );
    const answer = await call({ type: 'ai:senses', lang: 'de', lines, targets: [{ line: 1, words: [bank(4)] }, { line: 2, words: [bank(4)] }] });
    expect(calls).toHaveLength(1);
    expect(answer).toEqual({
      state: 'ok',
      lines: [
        { line: 1, choices: [{ token: 4, entryId: 10, sense: 0, gloss: 'bench', provider: 'anthropic', model: 'claude-haiku-5-5' }] },
        { line: 2, choices: [{ token: 4, entryId: 11, sense: 0, gloss: 'bank', provider: 'anthropic', model: 'claude-haiku-5-5' }] },
      ],
    });
  });

  it('does not ask about words with one sense in the learner’s own language', async () => {
    turnOn();
    const { fetchMock } = stubFetch(() => anthropicReply({ lines: [] }));
    const one: SenseWord = { token: 0, text: 'Ich', candidates: [{ entryId: 1, sense: 0, gloss: 'I' }] };
    expect(await call({ type: 'ai:senses', lang: 'de', lines, targets: [{ line: 2, words: [one] }] })).toEqual({ state: 'ok', lines: [{ line: 2, choices: [] }] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shares one request between two asks for the same line', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ lines: [{ line: 2, words: [{ token: 4, choice: 1, gloss: 'bank' }] }] }));
    const [a, b] = await Promise.all([call(sensesRequest(2)), call(sensesRequest(2, { urgent: true }))]);
    expect(calls).toHaveLength(1);
    expect(a).toEqual(b);
  });

  it('waits for a line a precompute is already asking about, instead of paying twice', async () => {
    turnOn();
    const { calls } = stubFetch(() =>
      anthropicReply({
        lines: [
          { line: 1, words: [{ token: 4, choice: 0, gloss: 'bench' }] },
          { line: 2, words: [{ token: 4, choice: 1, gloss: 'bank' }] },
        ],
      }),
    );
    const ahead = call({ type: 'ai:senses', lang: 'de', lines, targets: [{ line: 1, words: [bank(4)] }, { line: 2, words: [bank(4)] }] });
    await Promise.resolve();
    const onScreen = call(sensesRequest(2, { urgent: true }));
    const [, now] = await Promise.all([ahead, onScreen]);
    expect(calls).toHaveLength(1);
    expect(now).toEqual({ state: 'ok', lines: [{ line: 2, choices: [{ token: 4, entryId: 11, sense: 0, gloss: 'bank', provider: 'anthropic', model: 'claude-haiku-5-5' }] }] });
  });

  it('remembers a word the model left out, so the line never costs twice', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ lines: [] }));
    await call(sensesRequest(2));
    expect(await call(sensesRequest(2))).toEqual({ state: 'ok', lines: [{ line: 2, choices: [] }] });
    expect(calls).toHaveLength(1);
  });

  it('reports a provider failure without the key', async () => {
    turnOn();
    stubFetch(() => json({ type: 'error', error: { type: 'authentication_error', message: KEY } }, 401));
    const answer = await call(sensesRequest(2));
    expect(answer).toEqual({ state: 'error', error: AI_TEXT.authFailed });
    expect(JSON.stringify(answer)).not.toContain(KEY);
  });

  it('reports an answer that is not the expected JSON', async () => {
    turnOn();
    stubFetch(() => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Bank means bank.' }], usage: {} }));
    expect(await call(sensesRequest(2))).toEqual({ state: 'error', error: AI_TEXT.badAnswer });
  });

  it('stops at the daily limit', async () => {
    turnOn({ dailyLimit: 1 });
    const { calls } = stubFetch(() => anthropicReply({ lines: [] }));
    await call(sensesRequest(1));
    expect(await call(sensesRequest(2))).toEqual({ state: 'limit', which: 'day' });
    expect(calls).toHaveLength(1);
  });
});

describe('explain this line (AI-02)', () => {
  it('uses the explanation model, earlier lines only, and caches by line', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ meaning: 'Then I go to the bank.', notes: [{ phrase: 'zur', note: 'zu + der' }] }));
    const answer = await call({ type: 'ai:explain', lang: 'de', lines, line: 2, learnerLang: 'en' });
    expect(answer).toEqual({ state: 'ok', cached: false, depth: 'standard', explanation: { meaning: 'Then I go to the bank.', notes: [{ phrase: 'zur', note: 'zu + der' }] } });
    expect(calls[0]!.body.model).toBe('claude-sonnet-5-5');
    expect(calls[0]!.body.messages[0].content).toContain('Ich sitze auf der Bank.');
    expect(calls[0]!.body.messages[0].content).not.toContain('Gärtner');
    expect(await call({ type: 'ai:explain', lang: 'de', lines, line: 2, learnerLang: 'en' })).toMatchObject({ state: 'ok', cached: true });
    expect(calls).toHaveLength(1);
  });
});

describe('gloss translation (LANG-04)', () => {
  it('translates once per word and sense', async () => {
    turnOn();
    const { calls } = stubFetch(() => anthropicReply({ gloss: 'banc' }));
    const request = { type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense: 0, gloss: 'bench', learnerLang: 'fr' } as const;
    expect(await call(request)).toEqual({ state: 'ok', gloss: 'banc', cached: false });
    expect(await call(request)).toEqual({ state: 'ok', gloss: 'banc', cached: true });
    expect(calls).toHaveLength(1);
  });

  it('returns the gloss as it is when it is already in the learner’s language', async () => {
    turnOn();
    const { fetchMock } = stubFetch(() => json({}));
    expect(await call({ type: 'ai:translateGloss', lang: 'de', headword: 'Bank', entryId: 10, sense: 0, gloss: 'bench' })).toEqual({ state: 'ok', gloss: 'bench', cached: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('status and test', () => {
  it('reports usage, the queue and the cache', async () => {
    turnOn();
    stubFetch(() => anthropicReply({ lines: [{ line: 2, words: [{ token: 4, choice: 1, gloss: 'bank' }] }] }, { input_tokens: 1_000_000, output_tokens: 0 }));
    await call(sensesRequest(2));
    const status = await call({ type: 'ai:status' });
    expect(status).toMatchObject({ enabled: true, provider: 'anthropic', precompute: true, queued: 0, cache: { choices: 1, explanations: 0, glosses: 0 } });
    expect(status.problem).toBeUndefined();
    expect(status.usage.costUsd).toBeCloseTo(0.1);
  });

  it('tests the saved provider', async () => {
    turnOn();
    stubFetch(() => json({ id: 'x' }));
    expect(await call({ type: 'ai:test' })).toEqual({ ok: true, message: AI_TEXT.testOk });
  });
});
