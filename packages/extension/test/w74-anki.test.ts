/**
 * W74: Anki kept in step both ways (ONB-10), read by itself (ONB-13) and on another port (MINE-29), against a
 * fake AnkiConnect that keeps notes, cards and a review history as Anki does.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFile } from 'node:fs/promises';
import { createScheduler, initEngine } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[] | null) => Object.fromEntries((keys === null ? [...store.keys()] : [keys].flat()).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])),
        set: async (items: Record<string, unknown>) => Object.entries(items).forEach(([k, v]) => store.set(k, structuredClone(v))),
        remove: async (keys: string | string[]) => [keys].flat().forEach((k) => store.delete(k)),
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    permissions: { contains: async () => true },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}` },
  },
}));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined, analyzeLines: async (_: string, lines: string[]) => lines.map((l) => [{ surface: l, itemKey: `${l.toLowerCase()}|noun`, isWord: true, start: 0, end: l.length }]) }));

const { ankiHandler, ankiUpkeep, READ_AGAIN_MS } = await import('../lib/anki-connect/handler.ts');
const { loadAnkiSettings, parsePort, saveAnkiSettings } = await import('../lib/anki-connect/settings.ts');
const { sendCards } = await import('../lib/anki-connect/send.ts');
const { answerToGive, SETTLE_MS, syncAnki } = await import('../lib/anki-connect/two-way.ts');
const { addMined, cardRecords, getCard, saveAnswer, updateCard } = await import('../lib/cards-db.ts');
const { closeMain, knowledgeFor, recordEvents } = await import('../lib/db.ts');
type Card = import('../lib/cards.ts').Card;
type Entry = import('../lib/cards.ts').ReviewLogEntry;

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 8);
const TARGET = { deck: 'Mining', model: 'M', fields: { Word: 'word', Meaning: 'meaning', Notes: 'notes', Sentence: 'sentence' } as const, auto: false, tags: '', twoWay: true };

/** Anki with AnkiConnect: `now` is its clock. `lose` drops the reply of the next `answerCards` after doing it. */
function fakeAnki() {
  const a = {
    now: T0,
    notes: new Map<number, Record<string, string>>(),
    cards: new Map<number, { note: number; queue: number; reviews: { id: number; ease: number; time: number; type: number }[] }>(),
    calls: [] as string[],
    urls: new Set<string>(),
    lose: false,
    busy: false,
    fetch: undefined as unknown as typeof fetch,
    answer(card: number, ease: number, at?: number): void {
      a.cards.get(card)!.reviews.push({ id: at ?? a.now, ease, time: 4000, type: 1 });
    },
  };
  a.fetch = (async (url: string, init: RequestInit) => {
    a.urls.add(url);
    const { action, params: p } = JSON.parse(String(init.body));
    a.calls.push(action);
    const reply = (result: unknown, error: string | null = null) => new Response(JSON.stringify({ result, error }));
    switch (action) {
      case 'version':
        return reply(6);
      case 'modelFieldNames':
        return reply(Object.keys(TARGET.fields));
      case 'addNote': {
        const id = 5000 + a.notes.size;
        a.notes.set(id, { ...p.note.fields });
        a.cards.set(id + 100, { note: id, queue: 0, reviews: [] });
        a.cards.set(id + 200, { note: id, queue: 0, reviews: [] });
        return reply(id);
      }
      case 'notesInfo':
        return reply(p.notes.map((id: number) => (a.notes.has(id) ? { noteId: id, modelName: 'M', fields: Object.fromEntries(Object.entries(a.notes.get(id)!).map(([k, value], order) => [k, { value, order }])), cards: [...a.cards].filter(([, c]) => c.note === id).map(([c]) => c) } : {})));
      case 'getReviewsOfCards':
        return reply(Object.fromEntries(p.cards.map((c: string) => [c, a.cards.get(Number(c))?.reviews ?? []])));
      case 'findCards':
        return reply([...a.cards.keys()]);
      case 'cardsInfo':
        return reply(p.cards.map((c: number) => ({ cardId: c, queue: a.cards.get(c)!.queue, type: 2, interval: 30, fields: Object.fromEntries(Object.entries(a.notes.get(a.cards.get(c)!.note)!).map(([k, value], order) => [k, { value, order }])) })));
      case 'answerCards': {
        if (a.busy) return reply(null, 'the card is not showing its answer');
        for (const { cardId, ease } of p.answers) a.answer(cardId, ease);
        if (a.lose) {
          a.lose = false;
          throw new TypeError('connection lost');
        }
        return reply(p.answers.map(() => true));
      }
      case 'updateNoteFields':
        Object.assign(a.notes.get(p.note.id)!, p.note.fields);
        return reply(null);
      default:
        return reply(null, `unsupported action ${action}`);
    }
  }) as typeof fetch;
  return a;
}

let anki: ReturnType<typeof fakeAnki>;
const word = async (headword: string) => {
  const sentence = `Der ${headword} schläft.`;
  const made = await addMined({ lang: 'de', kind: 'word', itemKey: `${headword.toLowerCase()}|noun`, headword, gloss: 'dog', scene: { sentence, marks: [[4, 4 + headword.length]], source: { site: 'web', id: 'v', title: 'T', url: 'https://example.test/', startMs: 0, endMs: 1 } } }, undefined, T0 - 48 * HOUR);
  await sendCards([made.card], TARGET, { fetch: anki.fetch });
  await updateCard(made.card.id, (c) => ({ ...c, anki: { ...c.anki!, sentAt: T0 - 24 * HOUR } }));
  return made.card.id;
};
const run = (now = anki.now) => syncAnki('de', TARGET, { fetch: anki.fetch }, { scheduler: createScheduler(0.9, []), answered: async () => undefined }, () => now);
const log = async (id: string) => (await cardRecords([id])).reviews.map((r) => r.value).sort((a, b) => a.at - b.at);
const answerHere = async (id: string, rating: Entry['rating'], at: number) => {
  const card = (await getCard(id))!;
  await saveAnswer(card, rating, createScheduler(0.9, []).review(card.memory, rating, at), at);
};

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});
beforeEach(() => {
  closeMain();
  store.clear();
  globalThis.indexedDB = new IDBFactory();
  anki = fakeAnki();
});
afterEach(() => {
  closeMain();
  vi.unstubAllGlobals();
});

describe('answers both ways (ONB-10)', () => {
  it('takes an answer of Anki’s once, and it moves the card’s schedule here', async () => {
    const id = await word('Hund');
    anki.answer(5100, 3, T0 - 2 * HOUR);
    expect(await run()).toMatchObject({ in: 1, out: 0 });
    const card = (await getCard(id))!;
    expect(card.memory?.lastReview).toBe(T0 - 2 * HOUR);
    expect(card.due).toBeGreaterThan(T0);
    expect(card.status).toBe('review');
    expect(await run()).toMatchObject({ in: 0, out: 0 });
    expect(await log(id)).toMatchObject([{ at: T0 - 2 * HOUR, rating: 'good', from: 'anki', ms: 4000 }]);
  });

  it('gives an answer from here to Anki once, and does not take it back as Anki’s', async () => {
    const id = await word('Hund');
    await answerHere(id, 'hard', T0 - HOUR);
    expect(await run()).toMatchObject({ in: 0, out: 1 });
    anki.now += HOUR;
    expect(await run()).toMatchObject({ in: 0, out: 0 });
    expect(anki.cards.get(5100)!.reviews).toMatchObject([{ ease: 2 }]);
    // The note's second card asks the same another way, and is Anki's own.
    expect(anki.cards.get(5200)!.reviews).toEqual([]);
    expect(await log(id)).toHaveLength(1);
  });

  it('neither repeats nor takes back an answer whose reply was lost', async () => {
    const id = await word('Hund');
    await answerHere(id, 'good', T0 - HOUR);
    anki.lose = true;
    await expect(run()).rejects.toMatchObject({ kind: 'closed' });
    expect((await getCard(id))!.anki!.sending).toBeDefined();
    anki.now += HOUR;
    expect(await run()).toMatchObject({ in: 0, out: 0 });
    expect(anki.cards.get(5100)!.reviews).toHaveLength(1);
    expect(await log(id)).toHaveLength(1);
    expect((await getCard(id))!.anki!.sending).toBeUndefined();
  });

  it('sends again what Anki refused, once it does not', async () => {
    const id = await word('Hund');
    await answerHere(id, 'good', T0 - HOUR);
    anki.busy = true;
    expect(await run()).toMatchObject({ out: 0 });
    anki.busy = false;
    expect(await run()).toMatchObject({ out: 1 });
    expect(await run()).toMatchObject({ in: 0, out: 0 });
  });

  it('puts an earlier answer of Anki’s into the history without moving the schedule back', async () => {
    const id = await word('Hund');
    await answerHere(id, 'good', T0 - HOUR);
    const before = (await getCard(id))!;
    anki.answer(5100, 1, T0 - 5 * HOUR);
    expect(await run()).toMatchObject({ in: 1, out: 1 });
    const after = (await getCard(id))!;
    expect(after.memory).toEqual(before.memory);
    expect(after.due).toBe(before.due);
    expect((await log(id)).map((r) => r.rating)).toEqual(['again', 'good']);
  });

  it('leaves a suspended card suspended on both sides', async () => {
    const id = await word('Hund');
    await updateCard(id, (c) => ({ ...c, status: 'suspended' }));
    anki.answer(5100, 3, T0 - 2 * HOUR);
    await run();
    expect((await getCard(id))!.status).toBe('suspended');
    const other = await word('Kater');
    anki.cards.get(5101)!.queue = -1;
    await answerHere(other, 'good', T0 - HOUR);
    expect(await run()).toMatchObject({ out: 0 });
  });

  it('gives the first answer of the last sitting, not one just given, and none older than Anki’s own', () => {
    const at = (h: number, rating: Entry['rating'], from?: 'anki') => ({ at: T0 + h * HOUR, rating, from }) as Entry;
    const now = T0 + 100 * HOUR;
    expect(answerToGive([at(1, 'easy'), at(50, 'again'), at(50.2, 'good')], T0, now)).toEqual({ rating: 'again', upTo: T0 + 50.2 * HOUR });
    expect(answerToGive([at(50, 'good')], T0 + 50 * HOUR, now)).toBeUndefined();
    expect(answerToGive([at(50, 'good'), at(60, 'hard', 'anki')], T0, now)).toBeUndefined();
    expect(answerToGive([{ ...at(0, 'good'), at: now - SETTLE_MS + 1 }], T0, now)).toBeUndefined();
  });
});

describe('fields both ways (ONB-10)', () => {
  it('sends a change made here, takes one made in Anki, and overwrites neither when both changed', async () => {
    const id = await word('Hund');
    await run();
    await updateCard(id, (c) => ({ ...c, gloss: 'hound' }));
    expect(await run()).toMatchObject({ notes: 1, cards: 0 });
    expect(anki.notes.get(5000)!.Meaning).toBe('hound');
    anki.notes.get(5000)!.Notes = 'like <b>hound</b><br>second line';
    expect(await run()).toMatchObject({ notes: 0, cards: 1 });
    expect((await getCard(id))!.notes).toBe('like hound\nsecond line');
    // Bold and all stays in Anki.
    expect(await run()).toMatchObject({ notes: 0, cards: 0 });
    expect(anki.notes.get(5000)!.Notes).toBe('like <b>hound</b><br>second line');
    anki.notes.get(5000)!.Meaning = 'A';
    await updateCard(id, (c) => ({ ...c, gloss: 'B' }));
    expect(await run()).toMatchObject({ notes: 0, cards: 0 });
    expect([anki.notes.get(5000)!.Meaning, (await getCard(id))!.gloss]).toEqual(['A', 'B']);
  });

  it('never deletes in Anki, nor here when a note is gone there', async () => {
    const id = await word('Hund');
    anki.notes.delete(5000);
    expect(await run()).toMatchObject({ gone: 1, in: 0, out: 0 });
    expect(await getCard(id)).toBeDefined();
    expect(anki.calls.some((c) => /delete|remove|forget|suspend/i.test(c))).toBe(false);
  });
});

describe('by itself (ONB-13) and the port (MINE-29)', () => {
  const read = { decks: ['Mining'], field: 'Word' };
  it('reads decks again some hours after they were read, and leaves words the learner marked since', async () => {
    vi.stubGlobal('fetch', anki.fetch);
    anki.notes.set(5000, { Word: 'Hund' });
    anki.cards.set(5100, { note: 5000, queue: 2, reviews: [] });
    await saveAnkiSettings((s) => ({ ...s, read: { de: read } }));
    await ankiUpkeep();
    expect(anki.calls).toEqual([]); // never read yet: that is the learner's to begin
    await ankiHandler({ type: 'anki:read', lang: 'de' }, {} as never);
    expect((await knowledgeFor('de', ['hund|noun'])).get('hund|noun')?.state).toBe('known');
    await recordEvents('de', ['hund|noun'], { type: 'mark', at: Date.now() + 10, state: 'new' });
    anki.calls.length = 0;
    await ankiUpkeep();
    expect(anki.calls).toEqual([]); // just read
    const last = (await loadAnkiSettings()).read.de!.lastRead!;
    await ankiUpkeep(last + READ_AGAIN_MS);
    expect(anki.calls).toContain('cardsInfo');
    expect((await knowledgeFor('de', ['hund|noun'])).get('hund|noun')?.state ?? 'new').toBe('new');
    // Asked for, it counts again.
    await ankiHandler({ type: 'anki:read', lang: 'de' }, {} as never);
    expect((await knowledgeFor('de', ['hund|noun'])).get('hund|noun')?.state).toBe('known');
    await saveAnkiSettings((s) => ({ ...s, read: { de: { ...s.read.de!, auto: false } } }));
    anki.calls.length = 0;
    await ankiUpkeep(Date.now() + 10 * READ_AGAIN_MS);
    expect(anki.calls).toEqual([]);
  });

  it('asks the port the learner gave', async () => {
    vi.stubGlobal('fetch', anki.fetch);
    expect([parsePort(''), parsePort('8765'), parsePort(' 9000 '), parsePort('0'), parsePort('70000'), parsePort('80a')]).toEqual([undefined, undefined, 9000, null, null, null]);
    await saveAnkiSettings((s) => ({ ...s, port: 9000, send: { de: { ...TARGET, fields: { ...TARGET.fields } } } }));
    await ankiHandler({ type: 'anki:fields', model: 'M' }, {} as never);
    expect([...anki.urls]).toEqual(['http://127.0.0.1:9000']);
  });

  it('does nothing both ways until it is turned on', async () => {
    await saveAnkiSettings((s) => ({ ...s, send: { de: { ...TARGET, fields: { ...TARGET.fields }, twoWay: false } } }));
    await expect(ankiHandler({ type: 'anki:twoWay', lang: 'de' }, {} as never)).rejects.toThrow('not turned on');
  });
});
