/**
 * ENG-13: open databases as every earlier version saved them, with realistic records, and check the
 * current code reads all of it. The old schemas below are frozen copies: never edit them to match
 * `lib/db.ts`. When the version goes up, add the new version's schema here as the next frozen step.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Card, ReviewLogEntry } from '../lib/cards.ts';
import { dueCards, framesFor, getCard, newCards, reviewsSince } from '../lib/cards-db.ts';
import { closeMain, done, knowledgeFor, main, MAIN_DB, MAIN_VERSION, result } from '../lib/db.ts';
import { getNote, searchNotes, setNote } from '../lib/portability/notes-db.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1);

/** Version 1 (first release): knowledge records and their event history. */
function schemaV1(d: IDBDatabase) {
  d.createObjectStore('knowledge', { keyPath: ['lang', 'key'] });
  d.createObjectStore('events', { autoIncrement: true }).createIndex('item', ['lang', 'key']);
}

/** Version 2: flashcards, their video frames, and the review log. */
function schemaV2(d: IDBDatabase) {
  d.createObjectStore('cards', { keyPath: 'id' }).createIndex('queue', ['lang', 'status', 'due']);
  d.createObjectStore('media', { keyPath: 'id' }).createIndex('card', 'cardId');
  const reviews = d.createObjectStore('reviews', { autoIncrement: true });
  reviews.createIndex('card', 'cardId');
  reviews.createIndex('at', ['lang', 'at']);
}

const FROZEN: ((d: IDBDatabase) => void)[] = [schemaV1, schemaV2];

function openAt(version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MAIN_DB, version);
    req.onupgradeneeded = (event) => {
      for (let v = event.oldVersion; v < version; v++) FROZEN[v]!(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const knowledge = [
  { lang: 'de', key: 'gehen|verb', state: 'known', confirmed: true, exposures: 31, glances: 2, lookups: 1, lapses: 0, firstSeen: T0, lastSeen: T0 + 9 * DAY, updated: T0 + 9 * DAY },
  { lang: 'de', key: 'Morgen|noun', state: 'lookedUp', confirmed: false, exposures: 4, glances: 0, lookups: 2, lapses: 0, firstSeen: T0, lastSeen: T0 + DAY, updated: T0 + DAY },
  { lang: 'ja', key: '食べる|たべる', state: 'seen', confirmed: false, exposures: 1, glances: 0, lookups: 0, lapses: 0, firstSeen: T0, lastSeen: T0, updated: T0 },
  { lang: 'zh', key: '问题', state: 'ignored', confirmed: true, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: T0, lastSeen: T0, updated: T0 },
];
const events = [
  { lang: 'de', key: 'gehen|verb', type: 'exposure', at: T0 },
  { lang: 'de', key: 'Morgen|noun', type: 'lookup', at: T0 + DAY },
  { lang: 'de', key: 'gehen|verb', type: 'mark', state: 'known', at: T0 + 9 * DAY },
  { lang: 'ja', key: '食べる|たべる', type: 'exposure', at: T0 },
];

const source = { site: 'youtube' as const, id: 'abc123', title: 'Ein Video', url: 'https://www.youtube.com/watch?v=abc123&t=12', startMs: 12_000, endMs: 14_500 };
const cards: Card[] = [
  {
    id: 'w:de:Morgen|noun',
    lang: 'de',
    kind: 'word',
    itemKey: 'Morgen|noun',
    headword: 'Morgen',
    pos: 'noun',
    gloss: 'morning',
    entry: { senses: ['morning', 'tomorrow'], gender: 'm' },
    scenes: [{ id: 'w:de:Morgen|noun#a', sentence: 'Guten Morgen!', marks: [[6, 12]], source, hasFrame: true, at: T0 }],
    created: T0,
    status: 'review',
    due: T0 + 3 * DAY,
    memory: { stability: 3.2, difficulty: 5.1, stabilityFast: 0.4, lastReview: T0, due: T0 + 3 * DAY, reps: 1, lapses: 0 },
    introduced: T0,
  },
  {
    id: 's:de:1x2y3z',
    lang: 'de',
    kind: 'sentence',
    headword: 'Wir sehen uns morgen.',
    scenes: [{ id: 's:de:1x2y3z#b', sentence: 'Wir sehen uns morgen.', marks: [], source, hasFrame: false, at: T0 + DAY }],
    created: T0 + DAY,
    status: 'new',
    due: T0 + DAY,
  },
];
const media = [{ id: 'w:de:Morgen|noun#a', cardId: 'w:de:Morgen|noun', data: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==' }];
const reviews: ReviewLogEntry[] = [
  { cardId: 'w:de:Morgen|noun', lang: 'de', at: T0, rating: 'good', before: { status: 'new', due: T0 }, after: cards[0]!.memory! },
];

async function fill(db: IDBDatabase, version: number) {
  const stores = version >= 2 ? ['knowledge', 'events', 'cards', 'media', 'reviews'] : ['knowledge', 'events'];
  const tx = db.transaction(stores, 'readwrite');
  for (const r of knowledge) tx.objectStore('knowledge').put(r);
  for (const e of events) tx.objectStore('events').add(e);
  if (version >= 2) {
    for (const c of cards) tx.objectStore('cards').put(c);
    for (const m of media) tx.objectStore('media').put(m);
    for (const r of reviews) tx.objectStore('reviews').add(r);
  }
  await done(tx);
}

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => closeMain());

describe('database upgrades', () => {
  it('the frozen schemas cover every version before the current one', () => {
    expect(FROZEN.length).toBe(MAIN_VERSION - 1);
  });

  for (let version = 1; version < MAIN_VERSION; version++) {
    it(`keeps everything a version ${version} database holds`, async () => {
      const old = await openAt(version);
      await fill(old, version);
      old.close();

      const db = await main();
      expect(db.version).toBe(MAIN_VERSION);
      expect([...db.objectStoreNames].sort()).toEqual(['cards', 'events', 'knowledge', 'media', 'notes', 'reviews']);

      const de = await knowledgeFor('de', ['gehen|verb', 'Morgen|noun']);
      expect(de.get('gehen|verb')).toEqual(knowledge[0]);
      expect(de.get('Morgen|noun')).toEqual(knowledge[1]);
      expect((await knowledgeFor('zh', ['问题'])).get('问题')?.state).toBe('ignored');

      const log = await result(db.transaction('events').objectStore('events').getAll());
      expect(log).toEqual(events);
      const byItem = await result(db.transaction('events').objectStore('events').index('item').getAll(['de', 'gehen|verb']));
      expect(byItem).toHaveLength(2);

      if (version >= 2) {
        expect(await getCard('w:de:Morgen|noun')).toEqual(cards[0]);
        expect((await dueCards('de', T0 + 4 * DAY)).map((c) => c.id)).toEqual(['w:de:Morgen|noun']);
        expect((await newCards('de')).map((c) => c.id)).toEqual(['s:de:1x2y3z']);
        expect(await framesFor(cards[0]!)).toEqual({ 'w:de:Morgen|noun#a': media[0]!.data });
        expect(await reviewsSince('de', T0 - 1)).toEqual({ total: 1, introduced: 1 });
      }

      // The store added by this version works on an upgraded database.
      await setNote({ lang: 'de', key: 'gehen|verb', word: 'gehen', text: 'irregular: ging, gegangen', tags: ['verbs'] }, T0);
      expect((await getNote('de', 'gehen|verb'))?.text).toBe('irregular: ging, gegangen');
      expect((await searchNotes({ tag: 'verbs' })).map((n) => n.key)).toEqual(['gehen|verb']);
    });
  }

  it('creates the current schema on a fresh profile', async () => {
    const db = await main();
    expect(db.version).toBe(MAIN_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(['cards', 'events', 'knowledge', 'media', 'notes', 'reviews']);
  });

  it('lets a newer version open while this one is connected', async () => {
    await main();
    const newer = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(MAIN_DB, MAIN_VERSION + 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect(newer.version).toBe(MAIN_VERSION + 1);
    newer.close();
  });
});
