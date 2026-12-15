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
  frameSource?: 'video' | 'poster';
  audio?: AudioClip;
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
