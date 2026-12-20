/**
 * Card audio in the learner's database. A scene's clip lives in the scene's `media` record (keyed
 * by scene id, next to its frame in `data`), so removing a scene's media removes its audio too.
 * The scene gets `hasAudio: true`. Used by the background (saving) and by extension pages
 * (reading, adjusting); content scripts go through the `capture:*` messages (handler.ts).
 */
import type { AudioMissing, Card } from '../cards.ts';
import { FLAG_ORDER } from '../review/flags.ts';
import { done, main, result } from '../db.ts';
import { adjustRange, type AudioClip } from './clip.ts';
import { hasStoredFrame } from '../frames.ts';

export interface SceneMedia {
  id: string;
  cardId: string;
  /** The frame, as a data URL: records written before MINE-25 (lib/frames.ts moves them into `frame`). */
  data?: string;
  /** The frame as a file, and the SHA-256 of its bytes (MINE-25, written by cards-db's addMined). */
  frame?: Blob;
  frameHash?: string;
  /** Where the frame came from: the video, or the title's poster when the video was black. */
  /** W51 (MINE-16): `cover`, a book's cover on a card mined in the reader. */
  frameSource?: 'video' | 'poster' | 'cover';
  audio?: AudioClip;
  /** W51 (MINE-08): the sound of the lines before and after, when the learner keeps it. */
  aroundAudio?: AudioClip;
  /** W51 (MINE-09): a few seconds of video with sound, as a file; `clipData` in snapshots and restores. */
  clip?: Blob;
  clipData?: string;
  clipMime?: string;
  clipBytes?: number;
  /** Where the line starts in the clip, and the clip's length, in milliseconds. */
  clipLineStartMs?: number;
  clipDurationMs?: number;
  /** W51 (SUB-78): when a saved line's moment was stored (the oldest go first past the size cap). */
  at?: number;
}

/**
 * Store a clip with its scene. False when the scene no longer exists (mining was undone while the
 * clip was being made); nothing is stored then.
 */
export async function saveSceneAudio(cardId: string, sceneId: string, clip: AudioClip): Promise<boolean> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const cards = tx.objectStore('cards');
  const media = tx.objectStore('media');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  const scene = card?.scenes.find((s) => s.id === sceneId);
  if (!card || !scene) {
    await done(tx);
    return false;
  }
  const record = (await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>)) ?? { id: sceneId, cardId };
  media.put({ ...record, audio: clip } satisfies SceneMedia);
  if (!scene.hasAudio) cards.put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? withoutMissing({ ...s, hasAudio: true }) : s)) });
  await done(tx);
  return true;
}

function withoutMissing<T extends { audioMissing?: AudioMissing }>(scene: T): T {
  const { audioMissing: _, ...rest } = scene;
  return rest as T;
}

export async function sceneAudio(sceneId: string): Promise<AudioClip | undefined> {
  const db = await main();
  const record = await result(db.transaction('media').objectStore('media').get(sceneId) as IDBRequest<SceneMedia | undefined>);
  return record?.audio;
}

/** Every stored clip of a card, by scene id. */
export async function audioFor(card: Card): Promise<Record<string, AudioClip>> {
  const db = await main();
  const store = db.transaction('media').objectStore('media');
  const out: Record<string, AudioClip> = {};
  await Promise.all(
    card.scenes
      .filter((s) => s.hasAudio)
      .map(async (s) => {
        const record = await result(store.get(s.id) as IDBRequest<SceneMedia | undefined>);
        if (record?.audio) out[s.id] = record.audio;
      }),
  );
  return out;
}

/** Move the part of the recording a card plays (MINE-04 "adjustable afterwards"). */
export async function adjustSceneAudio(sceneId: string, startMs: number, endMs: number): Promise<AudioClip | undefined> {
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  const media = tx.objectStore('media');
  const record = await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>);
  if (!record?.audio) {
    await done(tx);
    return undefined;
  }
  const audio = { ...record.audio, ...adjustRange(record.audio, startMs, endMs) };
  media.put({ ...record, audio });
  await done(tx);
  return audio;
}

/** Remove a scene's clip but keep its frame. */
export async function deleteSceneAudio(cardId: string, sceneId: string): Promise<void> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const media = tx.objectStore('media');
  const record = await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>);
  if (record?.audio) {
    const { audio: _, ...rest } = record;
    if (hasStoredFrame(rest)) media.put(rest);
    else media.delete(sceneId);
  }
  const cards = tx.objectStore('cards');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  if (card) cards.put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, hasAudio: false } : s)) });
  await done(tx);
}

/**
 * Note on a scene why its sound could not be recorded (MINE-06: a copy-protected video), so the
 * review inbox raises "No audio" and says why. False when the scene no longer exists, or already
 * has its sound.
 */
export async function markAudioMissing(cardId: string, sceneId: string, reason: AudioMissing): Promise<boolean> {
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const cards = tx.objectStore('cards');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  const scene = card?.scenes.find((s) => s.id === sceneId);
  if (!card || !scene || scene.hasAudio) {
    await done(tx);
    return false;
  }
  const raised = new Set([...(card.flags ?? []), ...(card.dismissed?.includes('audio') ? [] : (['audio'] as const))]);
  cards.put({
    ...card,
    scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, hasAudio: false, audioMissing: reason } : s)),
    ...(raised.size && { flags: FLAG_ORDER.filter((f) => raised.has(f)) }),
  });
  await done(tx);
  return true;
}

/** Mark a scene's stored frame as the title's poster (so the review page can say so). */
export async function markPosterFrame(sceneId: string): Promise<void> {
  const db = await main();
  const tx = db.transaction('media', 'readwrite');
  const media = tx.objectStore('media');
  const record = await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>);
  if (record) media.put({ ...record, frameSource: 'poster' });
  await done(tx);
}

// ---------------------------------------------------------------- W51: lines around (MINE-08), clips (MINE-09)

/** Store the sound of the lines around a scene. False when the scene no longer exists. */
export async function saveAroundAudio(cardId: string, sceneId: string, clip: AudioClip): Promise<boolean> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const cards = tx.objectStore('cards');
  const media = tx.objectStore('media');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  if (!card?.scenes.some((s) => s.id === sceneId)) {
    await done(tx);
    return false;
  }
  const record = (await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>)) ?? { id: sceneId, cardId };
  media.put({ ...record, aroundAudio: clip } satisfies SceneMedia);
  cards.put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, hasAroundAudio: true } : s)) });
  await done(tx);
  return true;
}

export const isBlob = (value: unknown): value is Blob => typeof value === 'object' && value !== null && typeof (value as Blob).size === 'number' && typeof (value as Blob).arrayBuffer === 'function';

/** Bytes a stored clip takes. */
export function clipBytesOf(row: Partial<SceneMedia> | undefined): number {
  if (!row) return 0;
  if (isBlob(row.clip)) return row.clip.size;
  if (typeof row.clipData === 'string') return Math.round(row.clipData.length * 0.75);
  return 0;
}

/** Every stored clip: how many, and the space they take. */
export async function clipStorage(): Promise<{ count: number; bytes: number }> {
  const db = await main();
  const out = { count: 0, bytes: 0 };
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction('media').objectStore('media').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      const bytes = clipBytesOf(cursor.value as SceneMedia);
      if (bytes) {
        out.count++;
        out.bytes += bytes;
      }
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
  return out;
}

/** A stored clip, as pages and exports read it. */
export interface StoredClip {
  data: string;
  mime: string;
  lineStartMs: number;
  durationMs: number;
}

/**
 * Store a scene's clip, within the space allowed (`capBytes` for all clips). The clip arrives as a data URL
 * and is kept as a file. Says why when it is not kept.
 */
export async function saveSceneClip(cardId: string, sceneId: string, clip: { data?: string; mime?: string; lineStartMs?: number; durationMs?: number }, capBytes: number): Promise<{ saved: boolean; missing?: 'tooLarge' | 'storageFull' | 'unsupported' }> {
  const parsed = clip.data ? decodeDataUrl(clip.data) : undefined;
  if (!parsed) return { saved: false, missing: 'unsupported' };
  const used = await clipStorage();
  if (used.bytes + parsed.bytes.length > capBytes) return { saved: false, missing: 'storageFull' };
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const cards = tx.objectStore('cards');
  const media = tx.objectStore('media');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  if (!card?.scenes.some((s) => s.id === sceneId)) {
    await done(tx);
    return { saved: false };
  }
  const record = (await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>)) ?? { id: sceneId, cardId };
  const mime = clip.mime || parsed.mime || 'video/webm';
  media.put({
    ...record,
    clip: new Blob([parsed.bytes as Uint8Array<ArrayBuffer>], { type: mime }),
    clipMime: mime,
    clipBytes: parsed.bytes.length,
    clipLineStartMs: Math.max(0, Math.round(clip.lineStartMs ?? 0)),
    clipDurationMs: Math.max(0, Math.round(clip.durationMs ?? 0)),
  } satisfies SceneMedia);
  cards.put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? withoutClipMissing({ ...s, hasClip: true }) : s)) });
  await done(tx);
  return { saved: true };
}

function withoutClipMissing<T extends { clipMissing?: unknown }>(scene: T): T {
  const { clipMissing: _, ...rest } = scene;
  return rest as T;
}

function decodeDataUrl(url: string): { bytes: Uint8Array; mime: string } | undefined {
  const match = /^data:([^;,]*)(;[^,]*)?,(.*)$/s.exec(url);
  if (!match) return undefined;
  try {
    const binary = atob(match[3]!);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime: match[1] || 'application/octet-stream' };
  } catch {
    return undefined;
  }
}

/** Note on a scene why it keeps a still instead of the clip asked for. */
export async function markClipMissing(cardId: string, sceneId: string, reason: NonNullable<Card['scenes'][number]['clipMissing']>): Promise<boolean> {
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const cards = tx.objectStore('cards');
  const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
  if (!card?.scenes.some((s) => s.id === sceneId && !s.hasClip)) {
    await done(tx);
    return false;
  }
  cards.put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, clipMissing: reason } : s)) });
  await done(tx);
  return true;
}

/** A scene's clip as a data URL, for a page or an export; undefined when it has none. */
export async function sceneClip(sceneId: string): Promise<StoredClip | undefined> {
  const db = await main();
  const row = await result(db.transaction('media').objectStore('media').get(sceneId) as IDBRequest<SceneMedia | undefined>);
  return storedClip(row);
}

export async function storedClip(row: SceneMedia | undefined): Promise<StoredClip | undefined> {
  if (!row) return undefined;
  let data: string | undefined;
  if (isBlob(row.clip)) {
    const bytes = new Uint8Array(await row.clip.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    data = `data:${row.clipMime || row.clip.type || 'video/webm'};base64,${btoa(binary)}`;
  } else if (typeof row.clipData === 'string') data = row.clipData;
  if (!data) return undefined;
  return { data, mime: row.clipMime || 'video/webm', lineStartMs: row.clipLineStartMs ?? 0, durationMs: row.clipDurationMs ?? 0 };
}

/** The sound of a scene's lines around, when stored. */
export async function sceneAroundAudio(sceneId: string): Promise<AudioClip | undefined> {
  const db = await main();
  const row = await result(db.transaction('media').objectStore('media').get(sceneId) as IDBRequest<SceneMedia | undefined>);
  return row?.aroundAudio;
}

/**
 * Remove stored clips (all, or those saved before `before`), keeping each scene's still. Returns how many
 * were removed and the space given back.
 */
export async function removeClips(before?: number): Promise<{ count: number; bytes: number }> {
  const db = await main();
  const out = { count: 0, bytes: 0 };
  const touched = new Map<string, Set<string>>();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const request = tx.objectStore('media').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      const row = cursor.value as SceneMedia;
      const bytes = clipBytesOf(row);
      // A scene's id ends with when it was saved (cards-db.ts: `${cardId}#${at.toString(36)}`).
      const savedAt = parseInt(row.id.slice(row.id.lastIndexOf('#') + 1), 36);
      if (bytes && (before === undefined || (Number.isFinite(savedAt) && savedAt < before))) {
        const { clip: _c, clipData: _d, clipMime: _m, clipBytes: _b, clipLineStartMs: _s, clipDurationMs: _l, ...rest } = row;
        if (hasStoredFrame(rest) || rest.audio || rest.aroundAudio) cursor.update(rest);
        else cursor.delete();
        out.count++;
        out.bytes += bytes;
        const ids = touched.get(row.cardId) ?? new Set<string>();
        ids.add(row.id);
        touched.set(row.cardId, ids);
      }
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
  const cards = tx.objectStore('cards');
  for (const [cardId, sceneIds] of touched) {
    const card = await result(cards.get(cardId) as IDBRequest<Card | undefined>);
    if (card) cards.put({ ...card, scenes: card.scenes.map((s) => (sceneIds.has(s.id) ? { ...s, hasClip: false } : s)) });
  }
  await done(tx);
  return out;
}
