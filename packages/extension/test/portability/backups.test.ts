import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Card, ReviewLogEntry } from '../../lib/cards.ts';
import { closeMain, done, main, MAIN_VERSION, result } from '../../lib/db.ts';
import { readApkg } from '../../lib/portability/apkg-read.ts';
import { backupIfDue, backupSnapshot, closeBackups, DAY_MS, deleteBackup, listBackups, prune, restoreBackup, restoreFromSnapshot, takeBackup, BACKUP_DB } from '../../lib/portability/backups.ts';
import { parseCsv } from '../../lib/portability/csv.ts';
import { buildExport, readBackupFile } from '../../lib/portability/export.ts';
import { setNote } from '../../lib/portability/notes-db.ts';
import { asSnapshot, dumpMain, restoreMain, SnapshotError } from '../../lib/portability/snapshot.ts';

const T0 = Date.UTC(2026, 11, 1, 10);
const source = { site: 'youtube' as const, id: 'v', title: 'Ein Video', url: 'https://www.youtube.com/watch?v=v', startMs: 0, endMs: 1000 };
const card: Card = {
  id: 'w:de:Haus|noun',
  lang: 'de',
  kind: 'word',
  itemKey: 'Haus|noun',
  headword: 'Haus',
  gloss: 'house',
  scenes: [{ id: 'w:de:Haus|noun#1', sentence: 'Das Haus ist alt.', marks: [[4, 8]], source, hasFrame: true, at: T0 }],
  created: T0,
  status: 'review',
  due: T0 + 3 * DAY_MS,
  memory: { stability: 3, difficulty: 5, stabilityFast: 1, lastReview: T0, due: T0 + 3 * DAY_MS, reps: 1, lapses: 0 },
};
const review: ReviewLogEntry = { cardId: card.id, lang: 'de', at: T0, rating: 'good', before: { status: 'new', due: T0 }, after: card.memory! };
const frame = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

async function seed() {
  const db = await main();
  const tx = db.transaction(['knowledge', 'events', 'cards', 'media', 'reviews'], 'readwrite');
  tx.objectStore('knowledge').put({ lang: 'de', key: 'Haus|noun', state: 'learning', confirmed: false, exposures: 3, glances: 0, lookups: 1, lapses: 0, firstSeen: T0, lastSeen: T0, updated: T0 });
  tx.objectStore('events').add({ lang: 'de', key: 'Haus|noun', type: 'lookup', at: T0 });
  tx.objectStore('events').add({ lang: 'de', key: 'Haus|noun', type: 'card', at: T0, mature: false });
  tx.objectStore('cards').put(card);
  tx.objectStore('media').put({ id: card.scenes[0]!.id, cardId: card.id, data: frame });
  tx.objectStore('reviews').add(review);
  await done(tx);
  await setNote({ lang: 'de', key: 'Haus|noun', word: 'Haus', text: 'das Haus, die Häuser', tags: ['A1'] }, T0);
}

async function change() {
  const db = await main();
  const tx = db.transaction(['cards', 'events', 'media'], 'readwrite');
  tx.objectStore('cards').delete(card.id);
  tx.objectStore('media').clear();
  tx.objectStore('events').add({ lang: 'de', key: 'Haus|noun', type: 'mark', state: 'known', at: T0 + DAY_MS });
  await done(tx);
}

async function backupMediaCount(): Promise<number> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(BACKUP_DB);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const n = await result(db.transaction('media').objectStore('media').count());
  db.close();
  return n;
}

beforeEach(() => {
  closeMain();
  closeBackups();
  globalThis.indexedDB = new IDBFactory();
});

describe('snapshots', () => {
  it('copy every store, keys included, and restore them exactly', async () => {
    await seed();
    const before = await dumpMain();
    expect(before.dbVersion).toBe(MAIN_VERSION);
    expect(before.stores.events!.keys).toEqual([1, 2]);
    await change();
    await restoreMain(before);
    expect(await dumpMain({}, before.created)).toEqual(before);
    // New events still come after the restored ones (clearing a store does not reset its key counter).
    const db = await main();
    expect(await result(db.transaction('events', 'readwrite').objectStore('events').add({ lang: 'de', key: 'x', type: 'lookup', at: 1 }))).toBeGreaterThan(2);
  });

  it('refuse files that are not backups, or from a newer mitaii, and change nothing then', async () => {
    await seed();
    expect(() => asSnapshot({ hello: 1 })).toThrow(SnapshotError);
    expect(() => asSnapshot({ format: 'mitaii-backup', version: 1, dbVersion: MAIN_VERSION + 1, created: 0, stores: {} })).toThrow(/newer version/);
    const broken = { format: 'mitaii-backup', version: 1, dbVersion: 3, created: 0, stores: { cards: { rows: [{ noId: true }] } } } as never;
    await expect(restoreMain(broken)).rejects.toThrow(/could not be restored/);
    expect((await dumpMain()).stores.cards!.rows).toHaveLength(1);
  });
});

describe('local backups', () => {
  it('restore a backup, keeping a copy of what was there before', async () => {
    await seed();
    const original = await dumpMain();
    const backup = await takeBackup('manual', T0);
    expect(backup.counts).toMatchObject({ cards: 1, media: 1, events: 2, notes: 1 });
    await change();
    const changed = await dumpMain();
    const { safety } = await restoreBackup(backup.id, T0 + DAY_MS);
    expect(await dumpMain({}, original.created)).toEqual(original);
    expect(safety.reason).toBe('before-restore');
    // The restore itself can be undone.
    await restoreBackup(safety.id, T0 + 2 * DAY_MS);
    expect(await dumpMain({}, changed.created)).toEqual(changed);
  });

  it('back up once a day, skip unchanged days, and keep only the newest daily backups', async () => {
    await seed();
    const settings = { auto: true, keep: 2 };
    expect(await backupIfDue(settings, T0)).toBeDefined();
    expect(await backupIfDue(settings, T0 + 3600_000)).toBeUndefined();
    // Next day, nothing changed: no new backup, but the check is remembered.
    await backupIfDue(settings, T0 + DAY_MS);
    expect(await listBackups()).toHaveLength(1);
    expect(await backupIfDue(settings, T0 + DAY_MS + 3600_000)).toBeUndefined();
    for (let d = 2; d <= 4; d++) {
      await setNote({ lang: 'de', key: `w${d}`, text: `day ${d}` }, T0 + d * DAY_MS);
      await backupIfDue(settings, T0 + d * DAY_MS);
    }
    const kept = await listBackups();
    expect(kept.map((b) => b.created)).toEqual([T0 + 4 * DAY_MS, T0 + 3 * DAY_MS]);
    expect(await backupIfDue({ auto: false, keep: 2 }, T0 + 9 * DAY_MS)).toBeUndefined();
  });

  it('store each picture once, however many backups use it, and drop it with the last of them', async () => {
    await seed();
    const a = await takeBackup('manual', T0);
    await setNote({ lang: 'de', key: 'x', text: 'changed' }, T0 + 1);
    const b = await takeBackup('manual', T0 + 1);
    expect(await backupMediaCount()).toBe(1);
    expect((await backupSnapshot(b.id)).stores.media!.rows).toHaveLength(1);
    await deleteBackup(a.id);
    expect(await backupMediaCount()).toBe(1);
    await change();
    await takeBackup('manual', T0 + 2);
    await deleteBackup(b.id);
    await prune();
    expect(await backupMediaCount()).toBe(0);
  });
});

describe('exporting everything', () => {
  it('writes open files, and restores from the zip', async () => {
    await seed();
    const snapshot = await dumpMain({ media: true }, T0 + 5 * DAY_MS);
    const out = await buildExport(snapshot);
    expect(out.fileName).toBe('mitaii-export-2026-12-06.zip');
    const files = unzipSync(out.bytes);
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'anki/de.apkg', 'cards.csv', 'history.csv', 'media/index.json', 'media/w_de_Haus_noun_1.jpg', 'mitaii-backup.json', 'notes.csv', 'reviews.csv', 'saved-lines.csv', 'words.csv']);
    const csv = (name: string) => parseCsv(new TextDecoder().decode(files[name]));
    expect(csv('words.csv')[1]).toEqual(['de', 'Haus|noun', 'learning', 'false', '3', '0', '1', '0', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', 'das Haus, die Häuser', 'A1']);
    expect(csv('history.csv').map((r) => r[4])).toEqual(['event', 'lookup', 'card']);
    expect(csv('cards.csv')[1]!.slice(0, 7)).toEqual(['w:de:Haus|noun', 'de', 'word', 'Haus', '', 'house', 'review']);
    expect(new TextDecoder().decode(files['README.txt']!)).toMatch(/do not share, publish or upload them/);
    expect((await readApkg(files['anki/de.apkg']!)).notes).toHaveLength(1);

    await change();
    const back = readBackupFile(out.bytes);
    await restoreFromSnapshot(back, T0 + 6 * DAY_MS);
    expect(await dumpMain({ media: true }, snapshot.created)).toEqual(snapshot);
  });

  it('reads a backup saved as plain JSON', async () => {
    await seed();
    const snapshot = await dumpMain({ media: true }, T0);
    expect(readBackupFile(new TextEncoder().encode(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(() => readBackupFile(new TextEncoder().encode('{"x":1}'))).toThrow(/not a mitaii backup/);
  });
});
