/** W74: every kind of the learner's data goes to another browser and comes back changed (collections.ts, media.ts, manga-rows.ts). */
import { beforeEach, expect, it } from 'vitest';
import { clock, crash, makeDevice, MemoryPlace, mine, T0, type Device } from './devices.ts';

const DAY = 86_400_000;
beforeEach(() => {
  clock.now = T0 + 2 * DAY;
  crash.disarm();
});
async function settle(place: MemoryPlace, ...devices: Device[]) {
  for (let n = 0; n < 3; n++) for (const d of devices) {
    clock.now += 60_000;
    expect((await d.sync(place)).hold).toBeUndefined();
  }
}

/** Copies a browser's databases and storage, as copying its profile folder does. */
async function copyProfile(from: Device, to: Device) {
  const open = (name: string) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await to.db.main();
  await to.state.loadMeta();
  for (const name of ['mitaii', 'mitaii-sync']) {
    const [a, b] = [await open(`${name}@${from.profile}`), await open(`${name}@${to.profile}`)];
    for (const store of a.objectStoreNames) {
      const os = a.transaction(store).objectStore(store);
      const [rows, keys] = await Promise.all([from.db.result(os.getAll()), from.db.result(os.getAllKeys())]);
      const tx = b.transaction(store, 'readwrite');
      const target = tx.objectStore(store);
      rows.forEach((row, i) => (target.keyPath === null ? target.put(row, keys[i]) : target.put(row)));
      await from.db.done(tx);
    }
    a.close();
    b.close();
  }
  for (const [k, v] of from.storage) to.storage.set(k, structuredClone(v));
}

const day = '2026-12-01';
/** Storage as the features write it. */
const stored = (tag: string, n: number) => ({
  immersionLog: { days: { de: { [day]: { read: n } } }, sources: { [`reader:${tag}`]: n }, manual: [{ id: `m${tag}`, lang: 'de', day, minutes: n, kind: 'class', added: T0 + n }] },
  watchHistory: { sessions: [{ id: `w${tag}`, lang: 'de', title: tag, startedAt: T0 + n, endedAt: T0 + n + 5 }], days: { de: { [day]: n * 100 } } },
  immersionGoals: [{ id: `g${tag}`, kind: 'minutes', lang: 'de', minutes: n, created: T0 + n }],
  watchList: [{ id: `p${tag}`, title: tag, lang: 'de', added: T0 + n, words: [tag], version: '1' }],
  libraryHidden: [`hidden-${tag}`],
  knowledgeInferences: [{ id: `i${tag}`, lang: 'de', at: T0 + n, word: tag, keys: [tag] }],
  readerFeeds: [{ url: `https://example.test/${tag}`, title: tag, lang: 'de', added: T0 + n, articles: [{ title: 'x' }] }],
  subtitleFixes: { [`film-${tag}`]: { ops: [{ tag }], updated: T0 + n } },
  aiSpend: { months: { '2026-12': { ['openai\u0000gpt']: { provider: 'openai', model: 'gpt', requests: n, inputTokens: n, outputTokens: n, costUsd: n * 0.1, unpriced: 0 } } } },
  aiAccuracy: { rows: { ['de\u0000openai\u0000gpt']: { lang: 'de', provider: 'openai', model: 'gpt', cards: n, changed: 1, since: T0, ways: { key: 1, picker: 0, edit: 0 } } } },
  toneDrill: { ja: { heiban: [n, 1] } },
  syncTestSetting: tag,
});

it('takes every kind of data across', async () => {
  const place = new MemoryPlace();
  const [a, b] = [await makeDevice('A'), await makeDevice('B')];
  await a.area.set(stored('eins', 3));
  await b.area.set(stored('zwei', 7));
  await settle(place, a, b);
  for (const d of [a, b]) {
    const s = Object.fromEntries(d.storage) as unknown as ReturnType<typeof stored>;
    expect(s.immersionLog.days.de[day]!.read).toBe(10);
    expect(s.immersionLog.sources).toEqual({ 'reader:eins': 3, 'reader:zwei': 7 });
    expect(s.immersionLog.manual.map((m) => m.id)).toEqual(['meins', 'mzwei']);
    expect(s.watchHistory.sessions.map((w) => w.id)).toEqual(['wzwei', 'weins']);
    expect(s.watchHistory.days.de[day]).toBe(1000);
    expect(s.immersionGoals.map((g) => g.id)).toEqual(['geins', 'gzwei']);
    expect(s.watchList.map((p) => p.id)).toEqual(['peins', 'pzwei']);
    expect([...s.libraryHidden].sort()).toEqual(['hidden-eins', 'hidden-zwei']);
    expect(s.knowledgeInferences).toHaveLength(2);
    expect(s.readerFeeds.map((f) => f.url).sort()).toEqual(['https://example.test/eins', 'https://example.test/zwei']);
    expect(Object.keys(s.subtitleFixes).sort()).toEqual(['film-eins', 'film-zwei']);
    const spend = Object.values(s.aiSpend.months['2026-12'])[0]!;
    expect(spend).toMatchObject({ provider: 'openai', model: 'gpt', requests: 10 });
    expect(spend.costUsd).toBeCloseTo(1, 9);
    expect(Object.values(s.aiAccuracy.rows)[0]).toMatchObject({ cards: 10, changed: 2, ways: { key: 2, picker: 0, edit: 0 } });
    expect(s.toneDrill.ja.heiban).toEqual([10, 2]);
    // Settings are each browser's own.
    expect(s.syncTestSetting).toBe(d === a ? 'eins' : 'zwei');
  }
  // The words of a title on the list stay where they were read.
  expect((a.storage.get('watchList') as { id: string; words?: unknown }[]).find((p) => p.id === 'peins')!.words).toEqual(['eins']);

  // A removal and a change.
  await b.area.set({ immersionGoals: (b.storage.get('immersionGoals') as { id: string }[]).filter((g) => g.id !== 'geins') });
  await a.area.set({ subtitleFixes: { ...(a.storage.get('subtitleFixes') as object), 'film-zwei': { ops: [], updated: clock.now } } });
  await settle(place, a, b);
  expect((a.storage.get('immersionGoals') as unknown[]).length).toBe(1);
  expect((b.storage.get('subtitleFixes') as Record<string, { ops: unknown[] }>)['film-zwei']!.ops).toEqual([]);
});

it('takes looked-up words, books with places and marks, and manga without its pictures across', async () => {
  const place = new MemoryPlace();
  const a = await makeDevice('A');
  const [lookupsA, mangaA] = [await import('../../lib/dictionaries/history.ts'), await import('../../lib/manga/store.ts')];
  const b = await makeDevice('B');
  const [lookupsB, mangaB] = [await import('../../lib/dictionaries/history.ts'), await import('../../lib/manga/store.ts')];
  await lookupsA.addLookup({ lang: 'de', word: 'Haus', sentence: 'Das Haus.', at: T0, title: '', url: '' } as never);
  await a.reader.saveDoc({ id: 'buch', kind: 'text', title: 'Buch', lang: 'de', created: T0, opened: T0, chapters: [{ title: '', chars: 4 }], toc: [], chars: 4 } as never, ['<p>Eins</p>']);
  const mark = (id: string, at: number) => ({ id, kind: 'bookmark', chapter: 0, block: 0, start: 0, end: 0, text: '', created: at }) as never;
  await a.reader.updateReading('buch', (s) => ({ ...s, marks: [mark('m1', T0)], position: { chapter: 0, block: 0, share: 0.5, offset: 0 } }) as never);
  await mangaA.putSeries({ id: 's1', title: 'Reihe', created: T0 });
  await mangaA.putVolume({ id: 'v1', series: 's1', title: 'Band 1', lang: 'ja', direction: 'rtl', source: 'files', pages: 1, bytes: 9, textPages: 1, created: T0, opened: T0 } as never);
  await mangaA.putPage({ volume: 'v1', index: 0, name: 'a', width: 1, height: 1, blob: new Blob(['x']) } as never, { blocks: [] } as never);
  await settle(place, a, b);
  expect(await lookupsB.listLookups()).toHaveLength(1);
  expect(await b.reader.getChapter('buch', 0)).toBe('<p>Eins</p>');
  expect(await mangaB.getVolume('v1')).toMatchObject({ title: 'Band 1', missing: true });
  expect(await mangaB.getText('v1', 0)).toEqual({ blocks: [] });

  // Both mark something; the other one reads on; a text's title is changed.
  await a.reader.updateReading('buch', (s) => ({ ...s, marks: [...s.marks!, mark('m2', clock.now)] }));
  await b.reader.updateReading('buch', (s) => ({ ...s, marks: [...s.marks!, mark('m3', clock.now)], position: { chapter: 0, block: 0, share: 0.9, offset: 0 } }) as never);
  await b.reader.updateDoc('buch', (x) => ({ ...x, title: 'Das Buch' }));
  await settle(place, a, b);
  const [ra, rb] = [await a.reader.loadReading('buch'), await b.reader.loadReading('buch')];
  const sorted = (r: typeof ra) => ({ ...r, marks: [...r.marks!].sort((x, y) => (x.id < y.id ? -1 : 1)) });
  expect(sorted(ra)).toEqual(sorted(rb));
  expect(ra.marks!.map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3']);
  expect(ra.position!.share).toBe(0.9);
  expect((await a.reader.getDoc('buch'))!.title).toBe('Das Buch');
  expect(await a.reader.getChapter('buch', 0)).toBe('<p>Eins</p>');

  // Removed on the browser without the pictures: the volume with pictures stays on the other.
  await mangaB.removeVolume('v1');
  await b.reader.removeDoc('buch');
  await lookupsB.clearLookups();
  await settle(place, b, a);
  expect(await mangaA.getVolume('v1')).toBeTruthy();
  expect(await mangaA.getPage('v1', 0)).toBeTruthy();
  expect(await a.reader.getDoc('buch')).toBeUndefined();
  expect(await lookupsA.listLookups()).toHaveLength(0);
  await settle(place, a, b);
  expect(await mangaB.getVolume('v1')).toBeUndefined();
});

it('a copied browser profile takes a name of its own, and neither loses anything', async () => {
  const place = new MemoryPlace();
  const [a, copy] = [await makeDevice('A'), await makeDevice('Copy')];
  await mine(a, 'haus', T0);
  await a.see('laufen', T0);
  await a.sync(place);
  await copyProfile(a, copy);
  await mine(a, 'baum', clock.now);
  await a.see('laufen', clock.now);
  await mine(copy, 'zeit', clock.now + 1);
  await copy.see('laufen', clock.now + 2);
  await copy.see('laufen', clock.now + 3);
  await settle(place, a, copy);
  for (const d of [a, copy]) {
    expect((await d.cards.cardsOf('de')).map((c) => c.headword).sort()).toEqual(['baum', 'haus', 'zeit']);
    expect(await d.seen('laufen')).toBe(4);
  }
  expect((await a.state.loadMeta())!.device).not.toBe((await copy.state.loadMeta())!.device);
});

it('a deleted card another browser answered since comes back with its picture', async () => {
  const place = new MemoryPlace();
  const [a, b] = [await makeDevice('A'), await makeDevice('B')];
  const { card } = await mine(a, 'haus', T0, 'a picture');
  await settle(place, a, b);
  await a.cards.deleteRecords(await a.cards.cardRecords([card.id]));
  await a.sync(place);
  clock.now += 1000;
  await b.cards.updateCard(card.id, (c) => ({ ...c, gloss: 'mine' }));
  await b.sync(place);
  await settle(place, a, b);
  // The change is later than the deletion, so the card is there, on both alike.
  const [x, y] = [await a.everything(), await b.everything()];
  expect(x).toEqual(y);
  expect(x.cards).toHaveLength(1);
});
