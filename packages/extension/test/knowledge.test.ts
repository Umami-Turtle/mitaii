/**
 * The knowledge log in the extension (KNOW-02, DATA-02, KNOW-14, KNOW-18, KNOW-25): events recorded
 * through `recordEvents`, rebuilt by `rebuildKnowledge`, undone and explained through the
 * background handler. Runs the real engine on an in-memory IndexedDB.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, splitWords, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  // Every word gets a dictionary entry except capitalised ones, which stand in for unknown names.
  analyzeLines: async (_lang: string, lines: string[]) =>
    splitWords(lines).map((tokens) =>
      tokens.map((t) => (t.isWord ? { ...t, itemKey: t.text.toLowerCase(), entryIds: /^[A-Z]/.test(t.text) ? undefined : [1] } : t)),
    ),
}));

const { closeMain, done, knowledgeFor, main, recordEvents, restoreKnowledge } = await import('../lib/db.ts');
const { rebuildKnowledge, sameRecord } = await import('../lib/knowledge-rebuild.ts');
const { comprehensionOfLines, explain, knowledgeHandler, undo } = await import('../lib/knowledge/handler.ts');

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1);

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => closeMain());

async function all(store: 'knowledge' | 'events'): Promise<unknown[]> {
  const db = await main();
  const tx = db.transaction(store);
  const req = tx.objectStore(store).getAll();
  await done(tx);
  return req.result;
}

async function put(record: KnowledgeRecord): Promise<void> {
  const db = await main();
  const tx = db.transaction('knowledge', 'readwrite');
  tx.objectStore('knowledge').put(record);
  await done(tx);
}

/** Watching: the same words on screen in several sessions, a lookup, a mark and a mined card. */
async function history(): Promise<void> {
  for (let session = 0; session < 3; session++) {
    for (let line = 0; line < 4; line++) {
      await recordEvents('de', ['haus|noun', 'gehen|verb', 'und'], { type: 'exposure', at: T0 + session * DAY + line * 60_000 });
    }
  }
  await recordEvents('de', ['gehen|verb'], { type: 'glance', at: T0 + 3 * DAY });
  await recordEvents('de', ['und'], { type: 'mark', at: T0 + 3 * DAY + 1, state: 'known' });
  await recordEvents('de', ['haus|noun'], { type: 'card', at: T0 + 3 * DAY + 2, mature: false });
  await recordEvents('ja', ['食べる|たべる'], { type: 'lookup', at: T0 + 3 * DAY + 3 });
}

describe('rebuilding knowledge from the log', () => {
  it('reproduces every stored record from the events alone', async () => {
    await history();
    const before = (await all('knowledge')) as KnowledgeRecord[];
    expect(before).toHaveLength(4);
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ items: 4, events: 40, changed: 0 });

    // Wipe the derived records: the log alone brings them back exactly.
    const db = await main();
    const tx = db.transaction('knowledge', 'readwrite');
    tx.objectStore('knowledge').clear();
    await done(tx);
    expect(await rebuildKnowledge()).toMatchObject({ items: 4, changed: 4 });
    const after = (await all('knowledge')) as KnowledgeRecord[];
    expect(after).toEqual(before);
  });

  it('repairs a damaged record and can be limited to one language', async () => {
    await history();
    const [haus] = (await knowledgeFor('de', ['haus|noun'])).values();
    await put({ ...haus!, state: 'known', exposures: 999 });
    const [taberu] = (await knowledgeFor('ja', ['食べる|たべる'])).values();
    await put({ ...taberu!, lookups: 0 });

    const de = await rebuildKnowledge({ lang: 'de' });
    expect(de).toMatchObject({ items: 3, changed: 1, examples: ['de:haus|noun'] });
    expect((await knowledgeFor('de', ['haus|noun'])).get('haus|noun')).toEqual(haus);
    expect((await knowledgeFor('ja', ['食べる|たべる'])).get('食べる|たべる')!.lookups).toBe(0);
    expect(await rebuildKnowledge()).toMatchObject({ changed: 1, examples: ['ja:食べる|たべる'] });
  });

  it('can rebuild with other rules, such as assuming known after quiet exposures', async () => {
    await history();
    await rebuildKnowledge({ rules: { assumeKnown: true } });
    // "gehen" qualifies after 12 quiet exposures over 3 sessions; the glance after that leaves it
    // known (a glance never drops an assumption: the owner's decision). "haus" has a card.
    const records = await knowledgeFor('de', ['haus|noun', 'gehen|verb']);
    expect(records.get('gehen|verb')).toMatchObject({ state: 'known', confirmed: false, glances: 1 });
    expect(records.get('haus|noun')!.state).toBe('learning');
    await rebuildKnowledge();
  });

  it('upgrades a record stored before the evidence model the first time it changes', async () => {
    const events: (KnowledgeEvent & { lang: string; key: string })[] = [
      { lang: 'de', key: 'alt', type: 'exposure', at: T0 },
      { lang: 'de', key: 'alt', type: 'lookup', at: T0 + 1 },
    ];
    const db = await main();
    const tx = db.transaction(['knowledge', 'events'], 'readwrite');
    for (const e of events) tx.objectStore('events').add(e);
    tx.objectStore('knowledge').put({ lang: 'de', key: 'alt', state: 'lookedUp', confirmed: false, exposures: 1, glances: 0, lookups: 1, lapses: 0, firstSeen: T0, lastSeen: T0 + 1, updated: T0 + 1 });
    await done(tx);

    const [record] = await recordEvents('de', ['alt'], { type: 'exposure', at: T0 + 2 });
    expect(record).toMatchObject({ exposures: 2, lookups: 1, card: 'none', streak: 1, change: { cause: 'lookup' } });
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0 });
  });

  it('compares records field by field', () => {
    const a = { lang: 'de', key: 'x', state: 'new' } as KnowledgeRecord;
    expect(sameRecord(a, { key: 'x', state: 'new', lang: 'de' } as KnowledgeRecord)).toBe(true);
    expect(sameRecord(a, { ...a, state: 'seen' })).toBe(false);
    expect(sameRecord(a, undefined)).toBe(false);
  });
});

describe('taking back a mined card (KNOW-25)', () => {
  it('records a cardRemoved event and restores the word from its history', async () => {
    await recordEvents('de', ['bank'], { type: 'exposure', at: T0 });
    await recordEvents('de', ['bank'], { type: 'glance', at: T0 + 1 });
    const [before] = (await knowledgeFor('de', ['bank'])).values();
    await recordEvents('de', ['bank'], { type: 'card', at: T0 + 2, mature: false });
    const [removed] = await recordEvents('de', ['bank'], { type: 'cardRemoved', at: T0 + 3 });
    expect(removed).toEqual({ ...before, card: 'none', updated: T0 + 3 });
    const log = (await all('events')) as { type: string }[];
    expect(log.map((e) => e.type)).toEqual(['exposure', 'glance', 'card', 'cardRemoved']);
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0 });
  });

  it('takes a word mined on first sight back to new, and keeps the old entry point working', async () => {
    await recordEvents('de', ['neu'], { type: 'card', at: T0, mature: false });
    await restoreKnowledge('de', 'neu', null, T0 + 1);
    expect((await knowledgeFor('de', ['neu'])).get('neu')!.state).toBe('new');
  });

  it('understands cardRemoved entries written by earlier versions', async () => {
    // Earlier versions put the previous record back by hand and logged the removal.
    const db = await main();
    const tx = db.transaction('events', 'readwrite');
    for (const e of [{ type: 'exposure', at: T0 }, { type: 'card', at: T0 + 1, mature: false }, { type: 'cardRemoved', at: T0 + 2 }]) {
      tx.objectStore('events').add({ lang: 'de', key: 'früher', ...e });
    }
    await done(tx);
    await rebuildKnowledge();
    expect((await knowledgeFor('de', ['früher'])).get('früher')).toMatchObject({ state: 'seen', card: 'none' });
  });
});

describe('explaining and undoing (KNOW-14)', () => {
  it('explains an automatic change and takes it back through the log', async () => {
    await recordEvents('de', ['weg'], { type: 'exposure', at: T0 });
    await recordEvents('de', ['weg'], { type: 'lookup', at: T0 + 1 });
    const explained = await explain('de', 'weg');
    expect(explained).toMatchObject({ state: 'lookedUp', cause: 'lookup', undoOf: T0 + 1, text: 'Seen once, looked up once.' });

    const { record, explanation } = await undo('de', 'weg', explained.undoOf!);
    expect(record).toMatchObject({ state: 'seen', lookups: 0, undone: 1 });
    expect(explanation.text).toBe('Seen once, never looked up.');
    expect(((await all('events')) as { type: string }[]).at(-1)).toMatchObject({ type: 'undo', of: T0 + 1 });
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0 });
  });

  it('counts hovering a word and then clicking it as one look, which one Undo takes back', async () => {
    await recordEvents('de', ['weg'], { type: 'exposure', at: T0 });
    await recordEvents('de', ['weg'], { type: 'lookup', at: T0 + DAY });
    // A later visit: the quick popup is read (a glance), then the word is clicked open.
    await recordEvents('de', ['weg'], { type: 'glance', at: T0 + 2 * DAY });
    const [record] = await recordEvents('de', ['weg'], { type: 'lookup', at: T0 + 2 * DAY + 3_000 });
    expect(record).toMatchObject({ state: 'lookedUp', glances: 0, lookups: 2 });
    expect((await explain('de', 'weg')).text).toBe('Seen once, looked up twice.');
    // The log keeps both events; the rebuild agrees with what was recorded.
    expect(((await all('events')) as { type: string }[]).map((e) => e.type)).toEqual(['exposure', 'lookup', 'glance', 'lookup']);
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0 });
    // Undoing the visit's lookup leaves the word as it was before the visit.
    const { record: after } = await undo('de', 'weg', T0 + 2 * DAY + 3_000);
    expect(after).toMatchObject({ glances: 0, lookups: 1 });
  });

  it('answers through the module handler and rejects bad messages', async () => {
    expect(knowledgeHandler({ type: 'dict:lookup' }, {})).toBeUndefined();
    await expect(knowledgeHandler({ type: 'knowledge:explain', lang: 'de', key: 'nie' }, {})).resolves.toMatchObject({
      state: 'new',
      text: 'You have not met this word yet.',
    });
    await expect(knowledgeHandler({ type: 'knowledge:undo', lang: 'de', key: 'x' }, {})).rejects.toThrow(/"of"/);
    await expect(knowledgeHandler({ type: 'knowledge:comprehension', lang: 'de', lines: 'x' }, {})).rejects.toThrow(/lines/);
    await expect(knowledgeHandler({ type: 'knowledge:rebuild', dryRun: true }, {})).resolves.toMatchObject({ items: 0 });
  });
});

describe('comprehension (KNOW-18)', () => {
  it('leaves out names, numbers, sounds and ignored words', async () => {
    await recordEvents('de', ['wir', 'sehen'], { type: 'mark', at: T0, state: 'known' });
    await recordEvents('de', ['heute'], { type: 'mark', at: T0, state: 'ignored' });
    const c = await comprehensionOfLines('de', ['wir sehen heute Kowalski', 'hmmm, wir sehen 3D']);
    // Counted: wir sehen / wir sehen. Left out: heute (ignored), Kowalski (name), hmmm, 3D.
    expect(c).toEqual({ known: 4, total: 4, ratio: 1, excluded: 4 });
  });
});
