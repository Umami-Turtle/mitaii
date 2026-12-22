/** W65 (AI-17): a chapter or a volume prepared with AI help, through the real service against a fake API. */
import 'fake-indexeddb/auto';
import type { Token } from '@mitaii/engine/view';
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
const { askedLines, fakeAnthropic } = await import('./testing.ts');
const { BatchRun } = await import('./batch.ts');
const { PreparedSenses, textLines, aiPickOf } = await import('./text-senses.ts');
import type { AiRequest, AiResponses, SenseTarget } from './types.ts';

const call = (<R extends AiRequest>(request: R) => aiHandler(request as never, {}) as Promise<AiResponses[R['type']]>) as typeof import('./client.ts').callAi;

/** Words and what is between them, as the engine splits a paragraph. */
const words = (text: string): Token[] => [...text.matchAll(/\p{L}+|[^\p{L}]+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length, isWord: /\p{L}/u.test(m[0]), lemma: m[0].toLowerCase(), entryIds: [1] }));

/** Every “Bank” has two meanings; other words have one, so nothing to ask about them. */
const targets = async (indexes: number[], tokens: (Token[] | undefined)[]): Promise<SenseTarget[]> =>
  indexes.flatMap((line) => {
    const found = tokens[line]!.flatMap((t, token) => (t.text === 'Bank' ? [{ token, text: t.text, lemma: 'bank', candidates: [{ entryId: 7, sense: 0, gloss: 'bench', pos: ['noun'] }, { entryId: 7, sense: 1, gloss: 'bank', pos: ['noun'] }] }] : []));
    return found.length ? [{ line, words: found }] : [];
  });

const PARAGRAPHS = ['Er kam um 8 Uhr. Er saß auf der Bank. Dann ging er heim.', 'Die Bank war zu. „Keine Bank!“ rief er.'].map((text) => ({ text, tokens: words(text) }));

beforeEach(async () => {
  fake.current = makeFakeBrowser();
  fake.current.store.set('settings', { nativeLang: 'en' });
  fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: true, providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'sk-ant-test' } } });
  fake.current.granted.add('https://api.anthropic.com/*');
  await cacheClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('text prepared with AI help (AI-17)', () => {
  it('cuts a paragraph into sentences with the words of each', () => {
    const lines = textLines(PARAGRAPHS[0]!.text, PARAGRAPHS[0]!.tokens);
    expect(lines.map((l) => l.text)).toEqual(['Er kam um 8 Uhr.', 'Er saß auf der Bank.', 'Dann ging er heim.']);
    for (const l of lines) expect(l.tokens[0]).toBe(PARAGRAPHS[0]!.tokens[l.first]);
    expect(textLines('…', words('…'))).toEqual([]);
  });

  it('asks only when told to, keeps the answers, and shows them for the right word', async () => {
    const api = fakeAnthropic({
      senses: (body) => ({
        lines: askedLines(body).map((line) => {
          const content: string = (body as any).messages[0].content;
          const part = content.slice(content.indexOf(`Line ${line}: `)).split(/\nLine /)[0]!;
          const sat = part.includes('saß');
          return { line, words: [...part.matchAll(/Word token=(\d+)/g)].map((m) => ({ token: Number(m[1]), choice: sat ? 0 : 1, gloss: sat ? 'bench' : 'bank' })) };
        }),
      }),
    });
    const prepared = new PreparedSenses('de', { targets, call });
    const at = (p: number, nth = 0) => PARAGRAPHS[p]!.tokens.map((t, i) => (t.text === 'Bank' ? i : -1)).filter((i) => i >= 0)[nth]!;
    const pick = (p: number, nth = 0) => prepared.choice(PARAGRAPHS[p]!.text, PARAGRAPHS[p]!.tokens, at(p, nth));

    // looking a word up before anything is prepared sends nothing
    expect(await pick(0)).toBeUndefined();
    expect(api.calls).toHaveLength(0);

    const run = new BatchRun(await prepared.jobs(PARAGRAPHS), { estimate: call, run: (job) => call(job) as never });
    const estimate = await run.estimate();
    expect(estimate).toMatchObject({ state: 'ok', estimate: { requests: 1, lines: 3 } });
    expect(api.calls).toHaveLength(0);
    expect(await run.run()).toEqual({ outcome: 'done', lines: 3 });
    expect(api.calls).toHaveLength(1);

    prepared.forget();
    expect(await pick(0)).toMatchObject({ entryId: 7, sense: 0, gloss: 'bench', cached: true });
    expect(await pick(1)).toMatchObject({ sense: 1, gloss: 'bank' });
    expect(await pick(1, 1)).toMatchObject({ sense: 1 });
    expect(await prepared.choice(PARAGRAPHS[0]!.text, PARAGRAPHS[0]!.tokens, 0)).toBeUndefined();
    expect(api.calls).toHaveLength(1);
    // a second estimate has nothing left to ask
    expect(await new BatchRun(await prepared.jobs(PARAGRAPHS), { estimate: call, run: call as never }).estimate()).toMatchObject({ estimate: { requests: 0 } });
    expect(aiPickOf(await pick(0))).toMatchObject({ entryId: 7, sense: 0, aiPick: { entryId: 7, sense: 0, provider: 'anthropic' } });
    expect(aiPickOf(null)).toEqual({});
  });

  it('shows nothing while AI help is off', async () => {
    fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: false });
    const prepared = new PreparedSenses('de', { targets, call });
    expect(await prepared.choice(PARAGRAPHS[1]!.text, PARAGRAPHS[1]!.tokens, 2)).toBeUndefined();
  });
});
