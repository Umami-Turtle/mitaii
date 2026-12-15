/**
 * W35 on the real engine and an in-memory IndexedDB: words seen often become "assumed known"
 * (KNOW-10) through the same `recordEvents` the overlay's exposures use; the weekly sweep (KNOW-11)
 * lists them and records answers that replay; words taken as known fade after months (KNOW-22);
 * watch summaries and progress over time (DISC-04, DISC-10).
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, type KnowledgeEvent } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  lookupAt: async (_lang: string, text: string) => ({
    start: 0,
    end: text.length,
    text,
    // "Zeit": the preposition comes first, as in the German pack.
    entries:
      text === 'Zeit'
        ? [{ id: 2, headword: 'zeit', pos: ['adp'], keys: [], senses: [{ glosses: ['for the entire time of'] }] }, { id: 3, headword: 'Zeit', pos: ['noun'], keys: [], senses: [{ glosses: ['time'] }] }]
        : [{ id: 1, headword: text, pos: [], keys: [], senses: [{ glosses: [`to ${text}`, 'more'] }] }],
  }),
}));
const storage = new Map<string, unknown>();
const tabs: string[] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (storage.has(key) ? { [key]: structuredClone(storage.get(key)) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
    runtime: { getURL: (path: string) => `chrome-extension://test${path}` },
    tabs: { create: async ({ url }: { url: string }) => void tabs.push(url) },
  },
}));

const { closeMain, knowledgeFor, recordEvents, main, done } = await import('../lib/db.ts');
const { rebuildKnowledge } = await import('../lib/knowledge-rebuild.ts');
const { knowledgeHandler, explain } = await import('../lib/knowledge/handler.ts');
const { setClockOffset } = await import('../lib/knowledge/clock.ts');
const { answerSweep, fadingKeys, finishSweep, progressOf, sweepCount, sweepFor, weekStart } = await import('../lib/knowledge/progress.ts');
const { saveSummary, loadHistory, MAX_SESSIONS } = await import('../lib/knowledge/history.ts');

const DAY = 86_400_000;
const MIN = 60_000;
const call = (message: Record<string, unknown>) => knowledgeHandler(message as never, {} as never)!;

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
  tabs.length = 0;
  setClockOffset(0);
});
afterEach(() => {
  closeMain();
  setClockOffset(0);
});

/** Three lines with the word a day apart for three days, as the overlay records them, ending now. */
async function watchOften(key: string, end = Date.now()): Promise<void> {
  for (let day = 2; day >= 0; day--) {
    for (let line = 0; line < 3; line++) await recordEvents('de', [key], { type: 'exposure', at: end - day * DAY - (2 - line) * MIN });
  }
}

async function log(): Promise<unknown[]> {
  const db = await main();
  const tx = db.transaction('events');
  const req = tx.objectStore('events').getAll();
  await done(tx);
  return req.result;
}

describe('assumed known from watching (KNOW-10)', () => {
  it('glosses a sweep word with the entry its key names', async () => {
    await watchOften('Zeit|noun');
    const sweep = await sweepFor('de');
    expect(sweep.words.map((w) => [w.word, w.gloss])).toEqual([['Zeit', 'time']]);
  });

  it('takes a word seen often in three sessions as known, says why, and offers it in the sweep', async () => {
    await watchOften('gehen|verb');
    await watchOften('sehen|verb');
    const r = (await knowledgeFor('de', ['gehen|verb'])).get('gehen|verb')!;
    expect(r).toMatchObject({ state: 'known', confirmed: false, exposures: 9, sessions: 3, change: { cause: 'seenOften', from: 'seen' } });
    const why = await explain('de', 'gehen|verb');
    expect(why.text).toBe('Seen 9 times in 3 sessions, never looked up.');
    expect(why.undoOf).toBe(r.change!.at);

    const sweep = await sweepFor('de');
    // The most recently taken as known first.
    expect(sweep.words.map((w) => [w.word, w.reason, w.gloss])).toEqual([
      ['sehen', 'seenOften', 'to sehen; more'],
      ['gehen', 'seenOften', 'to gehen; more'],
    ]);
    expect(sweep).toMatchObject({ total: 2, due: true });
    expect(await sweepCount('de')).toMatchObject({ total: 2, due: true });
  });

  it('records the sweep’s answers as events that replay, and is not due again for a week', async () => {
    await watchOften('gehen|verb');
    await watchOften('sehen|verb');
    expect(await answerSweep('de', 'gehen|verb', true)).toMatchObject({ state: 'known', confirmed: true, change: { cause: 'mark' } });
    expect(await answerSweep('de', 'sehen|verb', false)).toMatchObject({ state: 'seen', streak: 0, change: { cause: 'undo', from: 'known' } });
    // An answer about a word that is no longer an assumption records nothing.
    expect(await answerSweep('de', 'gehen|verb', false)).toBeUndefined();
    expect((await explain('de', 'sehen|verb')).text).toBe('You said you do not know it yet.');
    await finishSweep();
    expect(await sweepCount('de')).toMatchObject({ total: 0, due: false });

    // Rebuilding from the log gives exactly what was recorded step by step.
    const before = await knowledgeFor('de', ['gehen|verb', 'sehen|verb']);
    expect(await rebuildKnowledge()).toMatchObject({ changed: 0 });
    expect(await knowledgeFor('de', ['gehen|verb', 'sehen|verb'])).toEqual(before);
    expect((await log()).filter((e) => (e as KnowledgeEvent).type !== 'exposure')).toEqual([
      expect.objectContaining({ key: 'gehen|verb', type: 'mark', state: 'known' }),
      expect.objectContaining({ key: 'sehen|verb', type: 'undo' }),
    ]);

    // The sweep is due again a week later, once there are words to check.
    await watchOften('laufen|verb');
    expect((await sweepCount('de')).due).toBe(false);
    setClockOffset(8 * DAY);
    expect((await sweepCount('de')).due).toBe(true);
  });

  it('answers through the background messages', async () => {
    await watchOften('gehen|verb');
    const sweep = (await call({ type: 'knowledge:sweep', lang: 'de' })) as { words: { key: string }[] };
    expect(sweep.words.map((w) => w.key)).toEqual(['gehen|verb']);
    expect(await call({ type: 'knowledge:sweepAnswer', lang: 'de', key: 'gehen|verb', known: true })).toMatchObject({ confirmed: true });
    expect(await call({ type: 'knowledge:sweepAnswer', lang: 'de', key: 'gehen|verb', known: true })).toBeNull();
    await call({ type: 'knowledge:sweepDone' });
    expect(storage.get('knowledgeSweep')).toMatchObject({ lastAt: expect.any(Number) });
    await call({ type: 'knowledge:openProgress', session: 'abc 1' });
    expect(tabs).toEqual(['chrome-extension://test/progress.html#session-abc%201']);
    // Test-only messages are refused outside the test build.
    await expect(call({ type: 'knowledge:testClock', offsetMs: 5 })).rejects.toThrow(/unknown message/);
  });
});

describe('forgetting (KNOW-22)', () => {
  it('fades a word taken as known after months unseen, says so, and never a marked word', async () => {
    const at = Date.now();
    await recordEvents('de', ['haus|noun'], { type: 'assumeKnown', at });
    await recordEvents('de', ['baum|noun'], { type: 'mark', at, state: 'known' });
    expect(await fadingKeys('de', ['haus|noun', 'baum|noun', 'none|x'])).toEqual([]);
    setClockOffset(200 * DAY);
    expect(await fadingKeys('de', ['haus|noun', 'baum|noun', 'none|x'])).toEqual(['haus|noun']);
    const why = await explain('de', 'haus|noun');
    expect(why).toMatchObject({ fading: true, idleDays: 200 });
    expect(why.text).toBe('Taken as known from your vocabulary check. Look it up and it stops counting as known. You have not met it for about 6 months, so it may be fading.');
    expect((await explain('de', 'baum|noun')).text).toBe('You marked it known.');
    // A fading word is offered in the sweep too.
    expect((await sweepFor('de')).words).toEqual([expect.objectContaining({ key: 'haus|noun', reason: 'fading', idleDays: 200 })]);
    expect(await call({ type: 'knowledge:fading', lang: 'de', keys: ['haus|noun'] })).toEqual(['haus|noun']);
    // Meeting it again makes it fresh.
    await recordEvents('de', ['haus|noun'], { type: 'exposure', at: at + 200 * DAY });
    expect(await fadingKeys('de', ['haus|noun'])).toEqual([]);
  });
});

describe('watching history and progress (DISC-04, DISC-10)', () => {
  const summary = (id: string, startedAt: number, watchedMs: number) => ({
    id,
    lang: 'de',
    title: `Folge ${id}`,
    host: 'example.com',
    startedAt,
    endedAt: startedAt + watchedMs,
    watchedMs,
    lines: 10,
    newWords: ['gehen|verb'],
    newCount: 1,
    nowKnown: [],
    mined: [],
    hardLines: [],
  });

  it('keeps summaries by id and adds only the new time to the day', async () => {
    const at = Date.now();
    await saveSummary(summary('a', at, 60_000));
    await saveSummary(summary('a', at, 90_000));
    await saveSummary(summary('b', at - DAY, 30_000));
    const history = await loadHistory();
    expect(history.sessions.map((s) => s.id)).toEqual(['a', 'b']);
    expect(Object.values(history.days.de!).reduce((a, b) => a + b)).toBe(120_000);
    await expect(call({ type: 'knowledge:watch', summary: { id: 'x' } })).rejects.toThrow(/not a watch summary/);
    await call({ type: 'knowledge:watch', summary: summary('c', at - 2 * DAY, 1000) });
    expect((await loadHistory()).sessions).toHaveLength(3);
    expect(MAX_SESSIONS).toBeGreaterThan(100);
  });

  it('gives words known and time watched by week, and the recent sessions', async () => {
    const at = Date.now();
    await watchOften('gehen|verb', at);
    await recordEvents('de', ['haus|noun'], { type: 'mark', at: at - 30 * DAY, state: 'known' });
    await recordEvents('de', ['baum|noun'], { type: 'lookup', at });
    await saveSummary(summary('a', at, 25 * MIN));
    const p = await progressOf('de');
    expect(p).toMatchObject({ known: 2, confirmed: 1, seenOften: 1, fading: 0, watchedMs: 25 * MIN, sweep: { total: 1, due: true } });
    expect(p.sessions.map((s) => s.id)).toEqual(['a']);
    expect(p.weeks).toHaveLength(12);
    expect(p.weeks.at(-1)).toMatchObject({ start: weekStart(at), known: 2, watchedMs: 25 * MIN });
    // Earlier weeks hold the words known by then: the one marked a month ago, then none.
    expect(p.weeks.some((w) => w.known === 1)).toBe(true);
    expect(p.weeks[0]!.known).toBe(0);
    expect(p.weeks.every((w, i) => i === 0 || w.known >= p.weeks[i - 1]!.known)).toBe(true);
    expect(new Date(weekStart(at)).getDay()).toBe(1);
  });
});
