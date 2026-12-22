/** W72: the recap, the easier version, the tutor, the journal and the retelling, and a page read from its picture. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EpisodeRecord } from '../mining/episode.ts';
import { makeFakeBrowser } from './testing.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makeFakeBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { aiHandler } = await import('./handler.ts');
const { DEFAULT_AI_SETTINGS, DEFAULT_PROVIDERS } = await import('./settings.ts');
const { anthropicReply, fakeAnthropic, stubFetch } = await import('./testing.ts');
const { setKnownWordCounter } = await import('./service.ts');
const { journalDay, setLearningWords, setPreparePicture } = await import('./writing-service.ts');
const { fitLines, readTutor, readWritingCheck, watchedLines } = await import('./writing.ts');
const { cacheAll, cacheClear } = await import('./cache.ts');
const { dumpAi, restoreAi } = await import('./backup.ts');
const { loadSpend } = await import('./spend.ts');
const { putEpisode } = await import('../mining/episodes-db.ts');
const { getText, putPage, putText, putVolume, getVolume, removeText } = await import('../manga/store.ts');
const { wantsPage } = await import('../manga/reading.ts');
const { readPageAnswer, readPoorly, sentSize } = await import('./read-page.ts');
const { anthropicRequest, ollamaRequest, openaiRequest } = await import('./providers.ts');
const { inLearning } = await import('./learning-words.ts');
import type { AiRequest, AiResponses } from './types.ts';
import type { Writing } from './writing.ts';

const call = <R extends AiRequest>(request: R) => aiHandler(request as never, {}) as Promise<AiResponses[R['type']]>;
const settings = (over: object = {}) => fake.current.store.set('ai', { ...DEFAULT_AI_SETTINGS, enabled: true, providers: { ...DEFAULT_PROVIDERS, anthropic: { ...DEFAULT_PROVIDERS.anthropic, apiKey: 'sk-ant-test' } }, ...over });

let n = 0;
/** An episode of ten lines ("Zeile 0." …), each test its own. */
const episode = async (over: Partial<EpisodeRecord> = {}): Promise<EpisodeRecord> => {
  const record: EpisodeRecord = {
    id: `ep-${n++}`,
    lang: 'de',
    source: { site: 'web', id: 'v', title: 'Die Reise', url: 'https://example.com/v' },
    startedAt: 1,
    savedAt: n,
    lines: Array.from({ length: 10 }, (_, i) => ({ text: `Zeile ${i}.`, startMs: i * 1000, endMs: i * 1000 + 900 })),
    lookups: [{ line: 2, key: 'Reise|noun' }, { line: 3, key: 'gehen|verb' }],
    seenTo: 5,
    ...over,
  };
  await putEpisode(record);
  return record;
};
const RECAP = { text: 'Anna geht  weg.\n\nSie kommt zurück.', words: [{ word: 'zurück', meaning: 'back' }, { word: '', meaning: 'x' }] };

beforeEach(() => {
  fake.current = makeFakeBrowser();
  fake.current.store.set('settings', { nativeLang: 'en' });
  settings();
  fake.current.granted.add('https://api.anthropic.com/*');
  setKnownWordCounter(async () => 1400);
  setLearningWords(async () => [{ key: 'Hund|noun', headword: 'Hund', gloss: 'dog' }, { key: 'Katze|noun', headword: 'Katze', gloss: 'cat' }]);
});
afterEach(() => vi.unstubAllGlobals());

describe('what of an episode is sent', () => {
  it('is what was watched: to the last line on screen, or all of it once it ended', async () => {
    const e = await episode();
    expect(watchedLines(e)).toHaveLength(6);
    expect(watchedLines({ ...e, ended: true })).toHaveLength(10);
    // Kept before the place was recorded: to the last word looked up, or nothing.
    expect(watchedLines({ ...e, seenTo: undefined })).toHaveLength(4);
    expect(watchedLines({ ...e, seenTo: undefined, lookups: [] })).toEqual([]);
    expect(watchedLines({ ...e, seenTo: -1 })).toEqual([]);
  });

  it('is cut to size in stretches from the whole, the first and the last among them', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${String(i).padStart(3, '0')}`);
    expect(fitLines(lines, 10_000)).toEqual(lines);
    const cut = fitLines(lines, 700);
    expect(cut.reduce((s, l) => s + l.length + 1, 0)).toBeLessThanOrEqual(700);
    expect(cut[0]).toBe('line 000');
    expect(cut.at(-1)).toBe('line 199');
    expect(cut).toContain('…');
    expect(fitLines(lines, 1).at(-1)).toBe('line 199');
  });
});

describe('the recap (AI-13)', () => {
  it('is written from the watched lines at the learner’s level, once', async () => {
    const api = fakeAnthropic({ recap: () => RECAP });
    const e = await episode();
    expect(await call({ type: 'ai:recap', episode: e.id, cachedOnly: true })).toEqual({ state: 'none' });
    const cost = await call({ type: 'ai:cost', of: { type: 'ai:recap', episode: e.id } });
    expect(cost).toMatchObject({ state: 'ok', estimate: { requests: 1, lines: 6, model: 'claude-sonnet-5-5' } });
    expect(cost.state === 'ok' && cost.estimate.costUsd! > 0).toBe(true);
    expect(api.calls).toHaveLength(0);
    const first = await call({ type: 'ai:recap', episode: e.id });
    expect(first).toEqual({ state: 'ok', cached: false, recap: { text: 'Anna geht weg.\n\nSie kommt zurück.', words: [{ word: 'zurück', meaning: 'back' }] } });
    const sent = JSON.stringify(api.calls[0]!.body);
    for (const part of ['Zeile 5.', 'Die Reise', 'about 1400 words of German, roughly level A2', 'gehen']) expect(sent).toContain(part);
    expect(sent).not.toContain('Zeile 6.');
    expect(await call({ type: 'ai:recap', episode: e.id })).toMatchObject({ state: 'ok', cached: true });
    expect(await call({ type: 'ai:cost', of: { type: 'ai:recap', episode: e.id } })).toMatchObject({ estimate: { requests: 0 } });
    expect(api.calls).toHaveLength(1);
  });

  it('asks nothing when AI help is off, the month’s limit is reached or nothing was watched', async () => {
    const api = fakeAnthropic({ recap: () => RECAP });
    const e = await episode({ seenTo: -1, lookups: [] });
    expect(await call({ type: 'ai:recap', episode: e.id })).toMatchObject({ state: 'error' });
    expect(await call({ type: 'ai:recap', episode: 'gone' })).toMatchObject({ state: 'error' });
    settings({ enabled: false });
    expect(await call({ type: 'ai:recap', episode: e.id })).toEqual({ state: 'off' });
    settings({ monthlyCapUsd: 0.0001 });
    const { recordSpend } = await import('./spend.ts');
    await recordSpend('anthropic', 'claude-haiku-5-5', 1, 1, 1);
    expect(await call({ type: 'ai:recap', episode: (await episode()).id })).toEqual({ state: 'limit', which: 'month' });
    expect(api.calls).toHaveLength(0);
  });

  it('can be stopped on its way; what was sent is counted', async () => {
    let started = () => {};
    const out = new Promise<void>((r) => (started = r));
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_, reject) => (started(), init.signal!.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError'))))));
    const e = await episode();
    const answer = call({ type: 'ai:recap', episode: e.id });
    await out;
    await call({ type: 'ai:stop', task: `recap:${e.id}` });
    expect(await answer).toEqual({ state: 'error', error: 'Stopped.' });
    const [row] = (await loadSpend(0)).thisMonth;
    expect(row).toMatchObject({ requests: 1, outputTokens: 0 });
    expect(row!.inputTokens).toBeGreaterThan(100);
  });
});

describe('an easier version (AI-12)', () => {
  it('sends only the passage and the level, and is kept', async () => {
    const api = fakeAnthropic({ easier: () => ({ text: 'Er ging nach Hause.', words: [] }) });
    const ask = () => call({ type: 'ai:easier', lang: 'de', text: 'Er begab sich heimwärts.' });
    expect(await ask()).toMatchObject({ state: 'ok', easier: { text: 'Er ging nach Hause.' }, cached: false });
    expect(await ask()).toMatchObject({ cached: true });
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.body.messages[0].content).toBe('Passage:\nEr begab sich heimwärts.');
    await expect(call({ type: 'ai:easier', lang: 'de', text: 'x'.repeat(1501) })).rejects.toThrow();
  });

  it('answers two passages asked at once each with its own', async () => {
    fakeAnthropic({ easier: (body) => ({ text: `E ${body.messages[0].content.slice(9)}`, words: [] }) });
    const [a, b] = await Promise.all(['Eins ist schwer.', 'Zwei ist schwer.'].map((text) => call({ type: 'ai:easier', lang: 'de', text })));
    expect([a, b].map((x) => x!.state === 'ok' && x!.easier.text)).toEqual(['E Eins ist schwer.', 'E Zwei ist schwer.']);
  });
});

describe('the tutor (AI-11)', () => {
  it('knows the watched lines, the words in learning and the conversation, which stays the learner’s', async () => {
    const api = fakeAnthropic({ tutor: (body) => ({ reply: 'Ja, der Hund! Warum?', correction: /mag der/.test(JSON.stringify(body.messages)) ? 'Ich mag den Hund.' : '' }) });
    const e = await episode();
    const first = await call({ type: 'ai:tutor', episode: e.id, message: 'Ich mag der Hund.' });
    expect(first).toMatchObject({ state: 'ok', turns: [{ q: 'Ich mag der Hund.', a: 'Ja, der Hund! Warum?', fix: 'Ich mag den Hund.' }] });
    const sent = JSON.stringify(api.calls[0]!.body);
    for (const part of ['Zeile 5.', 'Hund', 'Katze', 'gehen']) expect(sent).toContain(part);
    expect(sent).not.toContain('Zeile 6.');
    await call({ type: 'ai:tutor', episode: e.id, message: 'Und dann?' });
    expect(api.calls[1]!.body.messages[0].content).toContain('Conversation so far:\nLearner: "Ich mag der Hund."');
    await cacheClear();
    settings({ enabled: false });
    const { turns } = await call({ type: 'ai:tutorThread', episode: e.id });
    expect(turns).toHaveLength(2);
    // Start over, and Undo.
    await call({ type: 'ai:tutorThread', episode: e.id, turns: [] });
    expect((await call({ type: 'ai:tutorThread', episode: e.id })).turns).toEqual([]);
    await call({ type: 'ai:tutorThread', episode: e.id, turns });
    expect((await call({ type: 'ai:tutorThread', episode: e.id })).turns).toHaveLength(2);
  });

  it('shows no correction that changes nothing', () => {
    expect(readTutor({ reply: 'Gut.', correction: 'Ich gehe.' }, ' Ich gehe. ')).toEqual({ a: 'Gut.' });
    expect(() => readTutor({ reply: ' ' }, 'x')).toThrow();
  });
});

describe('the journal and the retelling (OUT-02, OUT-03)', () => {
  const CHECK = { correct: false, corrected: 'Der Hund ist müde. Die Katze auch.', notes: [{ wrote: 'Das Hund', better: 'Der Hund', why: 'Hund is masculine.' }], used: [1, 9] };

  it('offers the day’s words, keeps the text, corrects it and counts a word used well once', async () => {
    const api = fakeAnthropic({ writing: () => CHECK });
    const entry = (await call({ type: 'ai:writing', lang: 'de' }))!;
    expect(entry).toMatchObject({ kind: 'journal', text: '', day: await journalDay() });
    expect(entry.words.map((w) => w.headword).sort()).toEqual(['Hund', 'Katze']);
    expect(await call({ type: 'ai:writings', lang: 'de' })).toEqual([]);
    const text = 'Das Hund ist müde. Die Katze auch.';
    const first = await call({ type: 'ai:checkWriting', writing: { ...entry, text } });
    if (first.state !== 'ok') throw new Error(first.state);
    const right = entry.words[0]!.key;
    expect(first.count).toEqual([right]);
    expect(first.writing.check).toMatchObject({ text, correct: false, corrected: CHECK.corrected, notes: CHECK.notes, right: [right] });
    // Checked again, it counts nothing new.
    const again = await call({ type: 'ai:checkWriting', writing: { ...first.writing, text: `${text} Gut.` } });
    expect(again).toMatchObject({ state: 'ok', count: [] });
    // The words are the ones first offered, whatever is due by now.
    setLearningWords(async () => []);
    expect((await call({ type: 'ai:writing', lang: 'de' }))!.words).toHaveLength(2);
    expect(JSON.stringify(api.calls[0]!.body)).not.toContain('Zeile');
  });

  it('keeps the text when AI help is off, and forgets an emptied one', async () => {
    settings({ enabled: false });
    const api = fakeAnthropic({});
    const entry: Writing = { ...(await call({ type: 'ai:writing', lang: 'fr' }))!, text: 'Le chien dort.' };
    expect(await call({ type: 'ai:checkWriting', writing: entry })).toEqual({ state: 'off' });
    expect(await call({ type: 'ai:writings', lang: 'fr' })).toMatchObject([{ text: 'Le chien dort.' }]);
    await call({ type: 'ai:saveWriting', writing: { ...entry, text: ' ' } });
    expect(await call({ type: 'ai:writings', lang: 'fr' })).toEqual([]);
    expect(api.calls).toHaveLength(0);
  });

  it('offers the words looked up for a retelling, and sends no subtitles', async () => {
    const api = fakeAnthropic({ writing: () => ({ ...CHECK, used: [] }) });
    const e = await episode();
    const entry = (await call({ type: 'ai:writing', lang: 'de', episode: e.id }))!;
    expect(entry).toMatchObject({ kind: 'retell', title: 'Die Reise', words: [{ headword: 'gehen' }, { headword: 'Reise' }] });
    await call({ type: 'ai:checkWriting', writing: { ...entry, text: 'Das Hund ist müde.' } });
    expect(JSON.stringify(api.calls[0]!.body)).not.toContain('Zeile');
    expect(await call({ type: 'ai:writing', lang: 'de', episode: 'gone' })).toBeNull();
  });

  it('keeps the learner’s text when it was right, and refuses a verdict without a correction', () => {
    expect(readWritingCheck({ correct: true, corrected: 'Other.', notes: [{ why: 'x' }], used: [] }, 'Gut so.', [])).toEqual({ text: 'Gut so.', correct: true, corrected: 'Gut so.', notes: [], right: [] });
    expect(() => readWritingCheck({ correct: false, corrected: '', notes: [], used: [] }, 'x', [])).toThrow();
    expect(() => readWritingCheck({ corrected: 'x' }, 'x', [])).toThrow();
  });

  it('goes into backups and comes back', async () => {
    const kept = (await cacheAll('writings')).length;
    expect(kept).toBeGreaterThan(0);
    const saved = JSON.parse(JSON.stringify(await dumpAi())) as { writings: Writing[] };
    expect(saved.writings).toHaveLength(kept);
    const extra = { ...saved.writings[0]!, key: 'from-a-backup' };
    expect(await restoreAi({ writings: [extra, { key: 'broken' }] })).toBe(1);
    expect((await cacheAll('writings')).map(([k]) => k)).toContain('from-a-backup');
  });

  it('counts a word as in learning from its first answer until its memory is firm', () => {
    const day = 86_400_000;
    const card = (over: object, days = 5) => ({ kind: 'word' as const, itemKey: 'a', status: 'review' as const, due: days * day, memory: { lastReview: 0 } as never, ...over });
    expect(inLearning(card({}), 1)).toBe(true);
    expect(inLearning(card({}, 40), 1)).toBe(false);
    expect(inLearning(card({}, 40), 41 * day)).toBe(true);
    expect(inLearning(card({ status: 'suspended' }), 1)).toBe(false);
    expect(inLearning(card({ status: 'new', memory: undefined }), 1)).toBe(false);
  });
});

describe('a page read from its picture (AI-16)', () => {
  const IMAGE = { mediaType: 'image/jpeg' as const, data: 'QUJD', width: 500, height: 1000 };
  const PROMPT = { kind: 'page' as const, system: 's', user: 'u', schema: {}, schemaName: 'n', maxTokens: 1, image: IMAGE };

  it('is sent at the size the model works at', () => {
    // The examples of the documentation, standard tier.
    expect(sentSize('anthropic', 'claude-haiku-4-5', 1920, 1080)).toEqual({ width: 1456, height: 819 });
    expect(sentSize('anthropic', 'claude-haiku-4-5', 1075, 1520)).toEqual({ width: 924, height: 1307 });
    expect(sentSize('anthropic', 'claude-sonnet-5-5', 1075, 1520)).toEqual({ width: 1075, height: 1520 });
    const big = sentSize('anthropic', 'claude-sonnet-5-5', 3000, 4200);
    expect(Math.ceil(big.width / 28) * Math.ceil(big.height / 28)).toBeLessThanOrEqual(4784);
    expect(big.height).toBeLessThanOrEqual(2576);
  });

  it('goes out in each service’s own shape', () => {
    expect((anthropicRequest('claude-sonnet-5-5', PROMPT).body.messages as { content: unknown }[])[0]!.content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }, { type: 'text', text: 'u' }]);
    expect((openaiRequest('m', PROMPT).messages as { content: unknown }[])[1]!.content).toEqual([{ type: 'text', text: 'u' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }]);
    expect((ollamaRequest('m', PROMPT).messages as unknown[])[1]).toEqual({ role: 'user', content: 'u', images: ['QUJD'] });
  });

  it('gives blocks in the page’s own pixels, columns from the right, and drops what has no place', () => {
    const text = readPageAnswer({ blocks: [{ box: [100, 100, 200, 300], vertical: true, side: false, lines: ['右の', '左'] }, { box: [1, 2], vertical: false, side: false, lines: ['x'] }, { box: [0, 900, 600, 1100], vertical: false, side: true, lines: ['ドン'] }] }, IMAGE, { width: 1000, height: 2000 }, 'm', 7);
    expect(text).toMatchObject({ width: 1000, height: 2000, source: 'ocr', engine: 'ai m', at: 7 });
    expect(text.blocks.map((b) => b.box)).toEqual([[200, 200, 400, 600], [0, 1800, 1000, 2000]]);
    expect(text.blocks[0]!.linesCoords[0]![0]).toEqual([300, 200]);
    expect(text.blocks[0]!.linesCoords[1]![0]).toEqual([200, 200]);
    expect(text.blocks[1]!.side).toBe(true);
    expect(() => readPageAnswer({}, IMAGE, IMAGE, 'm')).toThrow();
  });

  it('is offered for pages read badly or found empty, not for good, corrected or AI-read ones', () => {
    const block = (over: object = {}) => ({ box: [0, 0, 9, 9] as [number, number, number, number], vertical: true, fontSize: 9, linesCoords: [], lines: ['あ'], ...over });
    const page = (blocks: object[], over: object = {}) => ({ width: 9, height: 9, source: 'ocr' as const, blocks, ...over }) as never;
    expect(readPoorly(page([]))).toBe(true);
    expect(readPoorly(page([block({ side: true, confidence: 0.9 })]))).toBe(true);
    expect(readPoorly(page([block({ confidence: 0.3 })]))).toBe(true);
    expect(readPoorly(page([block({ confidence: 0.9 })]))).toBe(false);
    expect(readPoorly(page([block({ confidence: 0.3, corrected: ['い'] })]))).toBe(false);
    expect(readPoorly(page([], { engine: 'ai m' }))).toBe(false);
    expect(readPoorly(page([], { source: 'mokuro' }))).toBe(false);
    // The reader on this computer does not write over it unless every page is read again.
    expect(wantsPage('better', page([block()], { engine: 'ai m' }))).toBe(false);
    expect(wantsPage('all', page([block()], { engine: 'ai m' }))).toBe(true);
  });

  it('is read once asked for, at a cost told before', async () => {
    const { calls } = stubFetch(() => anthropicReply({ blocks: [{ box: [10, 10, 100, 60], vertical: false, side: false, lines: ['Hallo'] }] }));
    setPreparePicture(async (_blob, size) => ({ ...IMAGE, ...size }));
    await putVolume({ id: 'v1', title: 'V', lang: 'de', pages: 1, textPages: 0 } as never);
    await putPage({ volume: 'v1', index: 0, name: '1.png', blob: new Blob(['x']), width: 800, height: 1200 });
    const request = { type: 'ai:readPage' as const, lang: 'de', volume: 'v1', page: 0 };
    const cost = await call({ type: 'ai:cost', of: request });
    if (cost.state !== 'ok') throw new Error(cost.state);
    // 29 × 43 squares of 28 pixels, and the words of the request.
    expect(cost.estimate.inputTokens).toBeGreaterThan(29 * 43);
    expect(cost.estimate.costUsd).toBeGreaterThan(0.01);
    expect(calls).toHaveLength(0);
    const answer = await call(request);
    if (answer.state !== 'ok') throw new Error(answer.state);
    expect(answer.text.blocks[0]).toMatchObject({ box: [10, 10, 100, 60], lines: ['Hallo'] });
    expect(calls).toHaveLength(1);
    // Kept by the page that asked; taken away again by Undo.
    await putText('v1', 0, answer.text);
    expect((await getVolume('v1'))!.textPages).toBe(1);
    await removeText('v1', 0);
    expect(await getText('v1', 0)).toBeUndefined();
    expect((await getVolume('v1'))!.textPages).toBe(0);
  });
});

describe('Claude’s answers', () => {
  it('an answer that breaks its schema is thrown away; the newest models get their fallback and price', async () => {
    const { json } = await import('./testing.ts');
    stubFetch(() => json({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text: JSON.stringify(RECAP) }], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect(await call({ type: 'ai:recap', episode: (await episode()).id })).toMatchObject({ state: 'error' });
    const { priceFor } = await import('./pricing.ts');
    for (const model of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
      expect(anthropicRequest(model, { kind: 'page', system: '', user: '', schema: {}, schemaName: '', maxTokens: 1 }).body.fallbacks).toBe('default');
      expect(priceFor('anthropic', model)).toBeDefined();
    }
  });
});
