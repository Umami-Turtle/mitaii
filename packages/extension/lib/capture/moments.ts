/**
 * SUB-78 (W51): the picture and sound of a saved line's moment (B). Background only.
 *
 * A saved line itself stays in `storage.local` (lib/bookmarks.ts); its moment goes into the learner
 * database's `media` store next to the cards' media, as `moment:<bookmark id>` with `cardId:
 * moment:<lang>`, so backups and restores carry it with no change to the database, and the frames
 * migration (MINE-25) leaves it alone (it belongs to no card). Kept until a card is made from the line
 * (then it moves to the card's scene, see cards-db.ts `addMined`) or the line is removed; the oldest
 * moments lose their media first past the size cap (the line's text is kept).
 */
import type { AudioClip } from './clip.ts';
import { loadBookmarks } from '../bookmarks.ts';
import { done, main, result } from '../db.ts';
import { frameDataUrl, frameFields, hasStoredFrame } from '../frames.ts';
import { loadCaptureSettings } from './settings.ts';
import type { SceneMedia } from './store.ts';

export const MOMENT_PREFIX = 'moment:';
export const momentId = (bookmarkId: string) => `${MOMENT_PREFIX}${bookmarkId}`;
const owner = (lang: string) => `${MOMENT_PREFIX}${lang}`;

const isBlob = (value: unknown): value is Blob => typeof value === 'object' && value !== null && typeof (value as Blob).size === 'number' && typeof (value as Blob).arrayBuffer === 'function';

/** Bytes a moment's media take (frame file or data URL, sound as base64). */
export function momentBytes(row: Partial<SceneMedia> | undefined): number {
  if (!row) return 0;
  let bytes = 0;
  if (isBlob(row.frame)) bytes += row.frame.size;
  else if (typeof row.data === 'string') bytes += Math.round(row.data.length * 0.75);
  if (row.audio?.data) bytes += Math.round(row.audio.data.length * 0.75);
  return bytes;
}

export interface MomentInfo {
  frame: boolean;
  audio: boolean;
  bytes: number;
}

async function bookmarkExists(lang: string, id: string): Promise<boolean> {
  return (await loadBookmarks(lang)).some((b) => b.id === id);
}

async function update(lang: string, id: string, change: (row: SceneMedia) => SceneMedia): Promise<boolean> {
  if (!(await bookmarkExists(lang, id))) return false; // B pressed twice: the line is no longer saved
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  const store = tx.objectStore('media');
  const row = (await result(store.get(momentId(id)) as IDBRequest<SceneMedia | undefined>)) ?? { id: momentId(id), cardId: owner(lang), at: Date.now() };
  store.put(change(row));
  await done(tx);
  return true;
}

/** The picture of a saved line's moment (a JPEG data URL), kept as a file. */
export async function saveMomentFrame(lang: string, id: string, frame: string, poster = false): Promise<boolean> {
  const fields = await frameFields(frame);
  const saved = await update(lang, id, (row) => ({ ...row, ...(fields ?? { data: frame }), ...(poster && { frameSource: 'poster' as const }) }));
  if (saved) await enforceMomentCap();
  return saved;
}

/** The sound of a saved line's moment. */
export async function saveMomentAudio(lang: string, id: string, clip: AudioClip): Promise<boolean> {
  const saved = await update(lang, id, (row) => ({ ...row, audio: clip }));
  if (saved) await enforceMomentCap();
  return saved;
}

/** What is stored for each saved line of a language, by bookmark id. */
export async function momentsOf(lang: string): Promise<Record<string, MomentInfo>> {
  const db = await main();
  const rows = (await result(db.transaction('media').objectStore('media').index('card').getAll(owner(lang)))) as SceneMedia[];
  const out: Record<string, MomentInfo> = {};
  for (const row of rows) out[row.id.slice(MOMENT_PREFIX.length)] = { frame: hasStoredFrame(row), audio: Boolean(row.audio), bytes: momentBytes(row) };
  return out;
}

/** A saved line's picture (data URL) and sound, for the cards page. */
export async function momentMedia(id: string): Promise<{ frame?: string; audio?: AudioClip }> {
  const db = await main();
  const row = await result(db.transaction('media').objectStore('media').get(momentId(id)) as IDBRequest<SceneMedia | undefined>);
  if (!row) return {};
  return { frame: await frameDataUrl(row), audio: row.audio };
}

export async function deleteMoment(id: string): Promise<void> {
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  tx.objectStore('media').delete(momentId(id));
  await done(tx);
}

async function allMoments(): Promise<SceneMedia[]> {
  const db = await main();
  return (await result(db.transaction('media').objectStore('media').index('card').getAll(IDBKeyRange.bound(MOMENT_PREFIX, `${MOMENT_PREFIX}￿`)))) as SceneMedia[];
}

/** Every saved line's media: how many and the space they take. */
export async function momentStorage(): Promise<{ count: number; bytes: number }> {
  const rows = await allMoments();
  return { count: rows.length, bytes: rows.reduce((sum, row) => sum + momentBytes(row), 0) };
}

/** Remove every saved line's picture and sound (the lines stay). */
export async function removeAllMoments(): Promise<{ count: number; bytes: number }> {
  const rows = await allMoments();
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  for (const row of rows) tx.objectStore('media').delete(row.id);
  await done(tx);
  return { count: rows.length, bytes: rows.reduce((sum, row) => sum + momentBytes(row), 0) };
}

/** Past the space allowed, the oldest moments lose their media (their lines are kept). Returns how many went. */
export async function enforceMomentCap(capBytes?: number): Promise<number> {
  const cap = capBytes ?? (await loadCaptureSettings().catch(() => ({ momentStorageMb: 100 }))).momentStorageMb * 1_000_000;
  const rows = (await allMoments()).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  let total = rows.reduce((sum, row) => sum + momentBytes(row), 0);
  const drop: string[] = [];
  for (const row of rows) {
    if (total <= cap) break;
    total -= momentBytes(row);
    drop.push(row.id);
  }
  if (!drop.length) return 0;
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  for (const id of drop) tx.objectStore('media').delete(id);
  await done(tx);
  return drop.length;
}
