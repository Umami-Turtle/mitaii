/**
 * DATA-10: every past version of the learner's database, kept as data in
 * `test/fixtures/db-snapshots/v<N>.json`, is brought to today's version by both paths it can take:
 *
 * - upgraded in place: a database left by version N is opened by this version (schema upgrade, then
 *   the frames move of MINE-25);
 * - restored: a backup or export made by version N is restored into today's database.
 *
 * Either way every record must come through unchanged (frames only change how they are stored), the
 * reading code must find it, and an export must still carry the pictures. The schemas below are
 * frozen copies: never edit them to match `lib/db.ts`. When the version goes up, add the old
 * version's schema here and its snapshot to the fixtures (see make.mjs there).
 */
import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';

const storage = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
  },
}));

const { closeMain, done, knowledgeFor, main, MAIN_DB, MAIN_VERSION, result } = await import('../lib/db.ts');
const { dueCards, framesFor, getCard, newCards, reviewsSince, suspendedCards } = await import('../lib/cards-db.ts');
const { migrateFrames } = await import('../lib/frames.ts');
const { asSnapshot, dumpMain, restoreMain } = await import('../lib/portability/snapshot.ts');
const { buildExport } = await import('../lib/portability/export.ts');
const { getNote } = await import('../lib/portability/notes-db.ts');

const DIR = new URL('./fixtures/db-snapshots/', import.meta.url);
const FIXTURES = readdirSync(DIR)
  .filter((f) => /^v\d+\.json$/.test(f))
  .map((f) => asSnapshot(JSON.parse(readFileSync(new URL(f, DIR), 'utf8'))))
  .sort((a, b) => a.dbVersion - b.dbVersion);

/** The schema each version added, frozen. */
const SCHEMAS: Record<number, (d: IDBDatabase) => void> = {
  1: (d) => {
    d.createObjectStore('knowledge', { keyPath: ['lang', 'key'] });
    d.createObjectStore('events', { autoIncrement: true }).createIndex('item', ['lang', 'key']);
  },
  2: (d) => {
    d.createObjectStore('cards', { keyPath: 'id' }).createIndex('queue', ['lang', 'status', 'due']);
    d.createObjectStore('media', { keyPath: 'id' }).createIndex('card', 'cardId');
    const reviews = d.createObjectStore('reviews', { autoIncrement: true });
    reviews.createIndex('card', 'cardId');
    reviews.createIndex('at', ['lang', 'at']);
  },
  3: (d) => {
    const notes = d.createObjectStore('notes', { keyPath: ['lang', 'key'] });
    notes.createIndex('tags', 'tags', { multiEntry: true });
    notes.createIndex('updated', 'updated');
  },
};

/** Write a snapshot into a database at its own (old) version, as that version would have. */
async function leaveOldDatabase(snapshot: (typeof FIXTURES)[number]) {
  const version = snapshot.dbVersion;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(MAIN_DB, version);
    req.onupgradeneeded = (event) => {
      for (let v = event.oldVersion + 1; v <= version; v++) SCHEMAS[v]!(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const names = Object.keys(snapshot.stores);
  const tx = db.transaction(names, 'readwrite');
  for (const name of names) {
    const { rows, keys } = snapshot.stores[name]!;
    rows.forEach((row, i) => (keys ? tx.objectStore(name).put(row, keys[i]) : tx.objectStore(name).put(row)));
  }
  await done(tx);
  db.close();
}

/** Everything in the database, as a snapshot holds it, must equal the old snapshot. */
async function expectSameData(snapshot: (typeof FIXTURES)[number]) {
  const now = await dumpMain({ media: true }, snapshot.created);
  expect(now.dbVersion).toBe(MAIN_VERSION);
  for (const [name, stored] of Object.entries(now.stores)) {
    const old = snapshot.stores[name];
    if (!old) {
      // A store added after that version starts empty.
      expect(stored.rows, name).toEqual([]);
      continue;
    }
    expect(stored.rows.length, name).toBe(old.rows.length);
    const byKey = (s: typeof stored, i: number) => JSON.stringify(s.keys ? s.keys[i] : (s.rows[i] as { id?: string }).id ?? s.rows[i]);
    const sorted = (s: typeof stored) => s.rows.map((row, i) => [byKey(s, i), row] as const).sort((a, b) => a[0].localeCompare(b[0]));
    expect(sorted(stored), name).toEqual(sorted(old));
  }
}

/** The reading code finds what each version stored. */
async function expectReadable(snapshot: (typeof FIXTURES)[number]) {
  const v = snapshot.dbVersion;
  const de = await knowledgeFor('de', ['gehen|verb', 'Morgen|noun']);
  expect(de.get('gehen|verb')?.state).toBe('known');
  expect((await knowledgeFor('zh', ['问题'])).get('问题')?.state).toBe('ignored');
  if (v < 2) return;
  const cards = snapshot.stores.cards!.rows as Card[];
  const media = new Map((snapshot.stores.media!.rows as { id: string; data?: string }[]).map((m) => [m.id, m.data]));
  for (const card of cards) {
    expect(await getCard(card.id)).toEqual(card);
    const frames = await framesFor(card);
    for (const scene of card.scenes.filter((s) => s.hasFrame)) expect(frames[scene.id], scene.id).toBe(media.get(scene.id));
  }
  const far = Date.UTC(2027, 0, 1);
  expect((await dueCards('de', far)).map((c) => c.id)).toEqual(cards.filter((c) => c.lang === 'de' && c.status === 'review').sort((a, b) => a.due - b.due).map((c) => c.id));
  expect((await newCards('de')).length).toBe(cards.filter((c) => c.lang === 'de' && c.status === 'new').length);
  expect((await suspendedCards('ja')).map((c) => c.id)).toEqual(['w:ja:食べる|たべる']);
  expect((await reviewsSince('de', 0)).total).toBe(snapshot.stores.reviews!.rows.length);
  if (v >= 3) expect((await getNote('de', 'gehen|verb'))?.tags).toEqual(['verbs', 'A1']);
}

/** After the move no frame is a data URL any more, and the export still has every picture. */
async function expectFramesAsFiles(snapshot: (typeof FIXTURES)[number]) {
  if (!snapshot.stores.media) return;
  const db = await main();
  const rows = (await result(db.transaction('media').objectStore('media').getAll())) as { data?: string; frame?: Blob }[];
  expect(rows.length).toBe(snapshot.stores.media.rows.length);
  for (const row of rows) {
    expect(row.data).toBeUndefined();
    expect(row.frame).toBeInstanceOf(Blob);
  }
  const exported = unzipSync((await buildExport(await dumpMain({ media: true }, snapshot.created))).bytes);
  const pictures = Object.keys(exported).filter((f) => /^media\/.*\.png$/.test(f));
  expect(pictures.length).toBe(rows.length);
  // Each language's Anki package carries the pictures of its cards' first scenes.
  const cards = snapshot.stores.cards!.rows as Card[];
  for (const lang of new Set(cards.map((c) => c.lang))) {
    const apkg = unzipSync(exported[`anki/${lang}.apkg`]!);
    const names = Object.values(JSON.parse(new TextDecoder().decode(apkg.media!)) as Record<string, string>);
    const expected = cards.filter((c) => c.lang === lang && c.scenes[0]?.hasFrame).length;
    expect(names.filter((n) => n.endsWith('.png')).length, lang).toBe(expected);
  }
}

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
});
afterEach(() => closeMain());

describe('database migrations against old snapshots', () => {
  it('keeps a snapshot of every version before the current one', () => {
    const versions = FIXTURES.map((s) => s.dbVersion);
    for (let v = 1; v < MAIN_VERSION; v++) expect(versions, `test/fixtures/db-snapshots/v${v}.json`).toContain(v);
    for (const v of versions) expect(SCHEMAS[v], `frozen schema of version ${v}`).toBeTypeOf('function');
  });

  for (const snapshot of FIXTURES) {
    it(`upgrades a version ${snapshot.dbVersion} database in place`, async () => {
      await leaveOldDatabase(snapshot);
      const report = await migrateFrames();
      expect(report).toMatchObject({ before: snapshot.stores.media?.rows.length ?? 0, failed: 0, unreadable: 0, lost: [] });
      expect(report.after).toBe(report.before);
      await expectSameData(snapshot);
      await expectReadable(snapshot);
      await expectFramesAsFiles(snapshot);
    });

    it(`restores a version ${snapshot.dbVersion} backup into today's database`, async () => {
      await main();
      await restoreMain(structuredClone(snapshot));
      await migrateFrames();
      await expectSameData(snapshot);
      await expectReadable(snapshot);
      await expectFramesAsFiles(snapshot);
    });
  }

  it('upgrading twice changes nothing more', async () => {
    const latest = FIXTURES.at(-1)!;
    await leaveOldDatabase(latest);
    await migrateFrames();
    const first = await dumpMain({ media: true }, 0);
    closeMain();
    expect(await migrateFrames()).toMatchObject({ moved: 0, before: first.stores.media!.rows.length });
    expect(await dumpMain({ media: true }, 0)).toEqual(first);
  });
});
