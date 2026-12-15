/**
 * MINE-25: frames move from data URLs inside records to files, once, resumably, and never get lost.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { FrameFields } from '../lib/frames.ts';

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

const { closeMain, done, main, result } = await import('../lib/db.ts');
const frames = await import('../lib/frames.ts');
const { addMined, framesFor } = await import('../lib/cards-db.ts');
const { dumpMain, restoreMain } = await import('../lib/portability/snapshot.ts');
const { deleteSceneAudio } = await import('../lib/capture/store.ts');

/** A small, real JPEG-like byte string per scene, so every frame differs. */
function jpeg(n: number): string {
  const bytes = new Uint8Array(300 + n);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  for (let i = 4; i < bytes.length; i++) bytes[i] = (i * 31 + n * 7) & 0xff;
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
}

function card(id: string, scenes: number): Card {
  return {
    id,
    lang: 'de',
    kind: 'word',
    headword: id,
    scenes: Array.from({ length: scenes }, (_, i) => ({ id: `${id}#${i}`, sentence: `${id} ${i}`, marks: [], source: { site: 'youtube' as const, id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 }, hasFrame: true, at: i })),
    created: 0,
    status: 'new',
    due: 0,
  };
}

/** Cards with frames stored the old way: data URLs in `data`. */
async function seedLegacy(count: number) {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const urls = new Map<string, string>();
  for (let c = 0; c < count; c++) {
    const k = card(`w:de:${c}`, 2);
    tx.objectStore('cards').put(k);
    for (const [i, s] of k.scenes.entries()) {
      const url = jpeg(c * 2 + i);
      urls.set(s.id, url);
      tx.objectStore('media').put({ id: s.id, cardId: k.id, data: url, ...(i === 0 && { audio: { data: 'data:audio/ogg;base64,AAAA', mime: 'audio/ogg' } }) });
    }
  }
  await done(tx);
  return urls;
}

async function rows() {
  const db = await main();
  return (await result(db.transaction('media').objectStore('media').getAll())) as (FrameFields & { audio?: unknown })[];
}

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  closeMain();
});

describe('frames as files', () => {
  it('mining stores the frame as a file with its hash, and the review page still gets a data URL', async () => {
    const url = jpeg(1);
    const saved = await addMined({ lang: 'de', kind: 'word', headword: 'Morgen', scene: { sentence: 'Guten Morgen', marks: [[6, 12]], source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 } }, frame: url }, undefined, 1000);
    const [row] = await rows();
    expect(row!.data).toBeUndefined();
    expect(row!.frame).toBeInstanceOf(Blob);
    expect(row!.frame!.type).toBe('image/jpeg');
    expect(row!.frameHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await framesFor(saved.card)).toEqual({ [saved.sceneId!]: url });
  });

  it('moves every old frame, checks each one, and frees the old copies', async () => {
    const urls = await seedLegacy(30);
    const report = await frames.migrateFrames();
    expect(report).toMatchObject({ before: 60, after: 60, moved: 60, failed: 0, unreadable: 0, lost: [] });
    expect(report.bytesAfter).toBeLessThan(report.textBefore);
    for (const row of await rows()) {
      expect(row.data).toBeUndefined();
      const bytes = await frames.blobBytes(row.frame!);
      expect(`data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`).toBe(urls.get(row.id));
      expect(row.frameHash).toBe(await frames.sha256(bytes));
      // The audio clip in the same record is untouched.
      if (row.id.endsWith('#0')) expect(row.audio).toEqual({ data: 'data:audio/ogg;base64,AAAA', mime: 'audio/ogg' });
    }
    expect(storage.get(frames.FRAMES_KEY)).toMatchObject({ done: true, report: { moved: 60 } });
    // Run once: at the next start nothing is read again.
    expect(await frames.migrateFramesIfNeeded()).toBeUndefined();
  });

  it('resumes after being interrupted, without losing or duplicating a frame', async () => {
    const urls = await seedLegacy(40);
    // The page closes in the middle: hashing fails after a while.
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let calls = 0;
    const spy = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args: Parameters<SubtleCrypto['digest']>) => {
      if (++calls > 100) throw new Error('interrupted');
      return digest(...args);
    });
    await expect(frames.migrateFrames()).rejects.toThrow('interrupted');
    spy.mockRestore();
    const midway = await rows();
    const moved = midway.filter((r) => !r.data).length;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(80);
    expect(midway.every((r) => r.data || r.frame)).toBe(true);
    expect(storage.get(frames.FRAMES_KEY)).toBeUndefined();

    const report = await frames.migrateFramesIfNeeded();
    expect(report).toMatchObject({ before: 80, after: 80, moved: 80 - moved, failed: 0, lost: [] });
    for (const row of await rows()) expect(await frames.frameDataUrl(row)).toBe(urls.get(row.id));
  });

  it('keeps the old copy of a frame whose file does not read back the same', async () => {
    const urls = await seedLegacy(3);
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async () => new Uint8Array([1, 2, 3]).buffer);
    const report = await frames.migrateFrames();
    expect(report).toMatchObject({ before: 6, after: 6, moved: 0, failed: 6 });
    vi.restoreAllMocks();
    for (const row of await rows()) {
      expect(row.frame).toBeUndefined();
      expect(row.data).toBe(urls.get(row.id));
    }
  });

  it('leaves a data URL it cannot read as it is', async () => {
    const db = await main();
    const tx = db.transaction(['cards', 'media'], 'readwrite');
    tx.objectStore('cards').put(card('w:de:x', 1));
    tx.objectStore('media').put({ id: 'w:de:x#0', cardId: 'w:de:x', data: 'not a data url' });
    await done(tx);
    expect(await frames.migrateFrames()).toMatchObject({ before: 1, after: 1, moved: 0, unreadable: 1 });
    expect((await rows())[0]!.data).toBe('not a data url');
  });

  it('snapshots hold data URLs, and a restored snapshot is moved into files again', async () => {
    const urls = await seedLegacy(5);
    await frames.migrateFrames();
    const snapshot = await dumpMain({ media: true }, 0);
    const media = snapshot.stores.media!.rows as FrameFields[];
    expect(media).toHaveLength(10);
    for (const row of media) {
      expect(row.data).toBe(urls.get(row.id));
      expect(row.frame).toBeUndefined();
      expect(row.frameHash).toBeUndefined();
    }
    // JSON keeps everything (a Blob would have become {}).
    const copy = JSON.parse(JSON.stringify(snapshot));
    expect(copy.stores.media.rows[0].data).toMatch(/^data:image\/jpeg;base64,/);

    await restoreMain(copy);
    // The restore starts the move by itself; wait for it.
    await frames.migrateFrames();
    for (const row of await rows()) {
      expect(row.data).toBeUndefined();
      expect(await frames.frameDataUrl(row)).toBe(urls.get(row.id));
    }
    expect(storage.get(frames.FRAMES_KEY)).toMatchObject({ done: true });
  });

  it('removing a scene audio keeps a frame stored as a file', async () => {
    const saved = await addMined({ lang: 'de', kind: 'word', headword: 'Tag', scene: { sentence: 'Guten Tag', marks: [], source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 } }, frame: jpeg(3) }, undefined, 5);
    const db = await main();
    const tx = db.transaction('media', 'readwrite');
    const row = await result(tx.objectStore('media').get(saved.sceneId!));
    tx.objectStore('media').put({ ...row, audio: { data: 'data:audio/ogg;base64,AAAA', mime: 'audio/ogg' } });
    await done(tx);
    await deleteSceneAudio(saved.card.id, saved.sceneId!);
    const [after] = await rows();
    expect(after!.audio).toBeUndefined();
    expect(after!.frame).toBeInstanceOf(Blob);
  });

  it('portable rows turn files into data URLs and leave other rows alone', async () => {
    const url = jpeg(9);
    const fields = await frames.frameFields(url);
    const out = await frames.portableMediaRows([{ id: 'a', cardId: 'c', ...fields }, { id: 'b', cardId: 'c', data: url }, { id: 'c', cardId: 'c' }]);
    expect(out).toEqual([{ id: 'a', cardId: 'c', data: url }, { id: 'b', cardId: 'c', data: url }, { id: 'c', cardId: 'c' }]);
    expect(frames.frameBlob({ id: 'b', data: url })?.size).toBe(fields!.frame!.size);
  });
});
