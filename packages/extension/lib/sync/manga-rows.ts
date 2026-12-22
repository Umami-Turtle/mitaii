/**
 * The manga library's part of the sync (W74): series, volumes, the text read from their pages with its
 * corrections, places and word lists. Not the pictures: they are the learner's own files, as in backups;
 * a volume that came from another device asks for its files.
 *
 * A volume removed on another device is removed here too, unless its pictures are here. Those exist nowhere
 * else in the sync, so the volume stays, only for this browser (`keptVolumes`).
 */
import { mangaDb } from '../manga/store.ts';
import type { MangaReading, MangaSeries, MangaVolume, StoredPageText } from '../manga/library.ts';
import type { MangaWordList } from '../manga/wordlist.ts';
import type { Found, Parts } from './collections.ts';
import { keptVolumes, saveKept } from './state.ts';

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

const STORES = ['series', 'volumes', 'texts', 'reading', 'words'] as const;

export async function mangaRows(): Promise<Found[]> {
  const kept = new Set(await keptVolumes());
  const tx = (await mangaDb()).transaction([...STORES]);
  const all = <T>(name: (typeof STORES)[number]) => result(tx.objectStore(name).getAll() as IDBRequest<T[]>);
  const [series, volumes, texts, reading, words] = await Promise.all([all<MangaSeries>('series'), all<MangaVolume>('volumes'), all<StoredPageText>('texts'), all<MangaReading>('reading'), all<MangaWordList>('words')]);
  return [
    ...series.map((s) => ({ id: `s:${s.id}`, parts: { '': s }, since: { '': s.created } })),
    // `missing`, `opened` and the pictures' size are about this browser.
    ...volumes.filter((v) => !kept.has(v.id)).map(({ missing: _m, opened, bytes: _b, ...v }) => ({ id: `v:${v.id}`, parts: { '': v, opened }, when: { opened }, since: { '': v.created } })),
    ...texts.filter((t) => !kept.has(t.volume)).map((t) => ({ id: `t:${t.volume}:${t.index}`, parts: { '': t.text } })),
    ...reading.filter((r) => !kept.has(r.id)).map((r) => ({ id: `r:${r.id}`, parts: { '': r } })),
    ...words.filter((w) => !kept.has(w.volume)).map((w) => ({ id: `w:${w.volume}`, parts: { '': w }, when: { '': w.at } })),
  ];
}

const volumeOf = (id: string) => (id.startsWith('t:') ? id.slice(2, id.lastIndexOf(':')) : id.slice(2));

export async function writeMangaRows(changes: ReadonlyMap<string, Parts | undefined>): Promise<void> {
  const db = await mangaDb();
  const touched = new Set([...changes.keys()].filter((id) => !id.startsWith('s:')).map(volumeOf));
  const pictures = new Set<string>();
  for (const id of touched) if (await result(db.transaction('pages').objectStore('pages').count(IDBKeyRange.bound([id, -Infinity], [id, Infinity])))) pictures.add(id);
  const keep = [...touched].filter((id) => pictures.has(id) && changes.has(`v:${id}`) && !changes.get(`v:${id}`));
  const mine = new Set([...(await keptVolumes()), ...keep]);
  // Said before anything is written: from now on this volume is not looked at by the sync.
  if (keep.length) await saveKept([...mine]);
  const tx = db.transaction([...STORES], 'readwrite');
  for (const [id, parts] of changes) {
    const rest = id.slice(2);
    if (id.startsWith('s:')) {
      if (parts) tx.objectStore('series').put(parts['']);
      else if (!keep.length) tx.objectStore('series').delete(rest);
      continue;
    }
    const volume = volumeOf(id);
    if (mine.has(volume)) continue;
    if (id.startsWith('t:')) {
      const index = Number(id.slice(id.lastIndexOf(':') + 1));
      if (parts) tx.objectStore('texts').put({ volume, index, text: parts[''] });
      else tx.objectStore('texts').delete([volume, index]);
    } else if (id.startsWith('r:')) {
      if (parts) tx.objectStore('reading').put(parts['']);
      else tx.objectStore('reading').delete(rest);
    } else if (id.startsWith('w:')) {
      if (parts) tx.objectStore('words').put(parts['']);
      else tx.objectStore('words').delete(rest);
    } else if (id.startsWith('v:')) {
      const store = tx.objectStore('volumes');
      if (!parts) store.delete(rest);
      else {
        const req = store.get(rest) as IDBRequest<MangaVolume | undefined>;
        req.onsuccess = () => {
          const here = req.result;
          const next = { ...(parts[''] as MangaVolume), bytes: here?.bytes ?? 0, opened: Number(parts.opened) || here?.opened || 0 };
          store.put(pictures.has(rest) ? next : { ...next, missing: true });
        };
      }
    }
  }
  await done(tx);
}
