/**
 * Writes an Anki import plan (anki-map.ts) into the learner's database: cards, their review
 * history, their pictures and sounds, and what the cards say about the learner's knowledge.
 * Cards mitaii already has are left as they are.
 */
import type { AudioClip } from '../capture/clip.ts';
import type { SceneMedia } from '../capture/store.ts';
import { done, main, result } from '../db.ts';
import { framesWritten } from '../frames.ts';
import type { AnkiCollection } from './apkg-read.ts';
import type { ImportPlan, PlannedCard } from './anki-map.ts';
import { dataUrl, mimeOf } from './anki-text.ts';
import { applyStates, type ApplyResult, type ImportState } from './words.ts';

export interface AnkiImportResult {
  added: number;
  /** Cards mitaii already had (same word or sentence), left unchanged. */
  existing: number;
  reviews: number;
  pictures: number;
  sounds: number;
  knowledge: ApplyResult;
}

export interface WriteOptions {
  lang: string;
  /** Length of a sound in milliseconds (the page decodes it); 0 when unknown. */
  soundLength?: (bytes: Uint8Array, mime: string) => Promise<number>;
  onProgress?: (done: number, total: number) => void;
  at?: number;
}

/** A sound from Anki as a card clip: the whole file is the clip. */
export function ankiClip(bytes: Uint8Array, mime: string, durationMs: number): AudioClip {
  return {
    data: dataUrl(bytes, mime),
    mime,
    durationMs,
    clipStartMs: 0,
    clipEndMs: durationMs,
    lineStartMs: 0,
    lineEndMs: durationMs,
    speech: false,
    gainDb: 0,
    loudness: 0,
    playbackRate: 1,
    origin: 'element',
  };
}

const BATCH = 100;

export async function writeImport(plan: ImportPlan, collection: Pick<AnkiCollection, 'readMedia'>, options: WriteOptions): Promise<AnkiImportResult> {
  const db = await main();
  const have = new Set((await result(db.transaction('cards').objectStore('cards').getAllKeys())) as string[]);
  const fresh = plan.cards.filter((p) => !have.has(p.card.id));
  const out: AnkiImportResult = { added: 0, existing: plan.cards.length - fresh.length, reviews: 0, pictures: 0, sounds: 0, knowledge: { changed: { known: 0, learning: 0, ignored: 0 }, unchanged: 0 } };

  for (let at = 0; at < fresh.length; at += BATCH) {
    const batch = fresh.slice(at, at + BATCH);
    const media = await mediaFor(batch, collection, options, out);
    const tx = db.transaction(['cards', 'reviews', 'media'], 'readwrite');
    for (const p of batch) {
      tx.objectStore('cards').put(p.card);
      for (const entry of p.log) tx.objectStore('reviews').add(entry);
      out.reviews += p.log.length;
    }
    for (const record of media) tx.objectStore('media').put(record);
    await done(tx);
    out.added += batch.length;
    options.onProgress?.(at + batch.length, fresh.length);
  }
  // Pictures are written as data URLs; they are moved into files afterwards (MINE-25).
  if (out.pictures) await framesWritten();

  // Knowledge for every planned word card, new or already there: a card in Anki is evidence either way.
  const states = new Map<string, ImportState>();
  for (const p of plan.cards) if (p.knowledge && p.card.itemKey) states.set(p.card.itemKey, p.knowledge);
  if (states.size) out.knowledge = await applyStates(options.lang, states, 'import:anki', options.at, true);
  return out;
}

async function mediaFor(batch: PlannedCard[], collection: Pick<AnkiCollection, 'readMedia'>, options: WriteOptions, out: AnkiImportResult): Promise<SceneMedia[]> {
  const wanted = batch.flatMap((p) => [p.media?.image, p.media?.sound]).filter((n): n is string => Boolean(n));
  if (!wanted.length) return [];
  const files = collection.readMedia(wanted);
  const records: SceneMedia[] = [];
  for (const p of batch) {
    if (!p.media) continue;
    const record: SceneMedia = { id: p.media.sceneId, cardId: p.card.id };
    const image = p.media.image && files.get(p.media.image);
    if (image) {
      record.data = dataUrl(image, mimeOf(p.media.image!));
      out.pictures++;
    }
    const sound = p.media.sound && files.get(p.media.sound);
    if (sound) {
      const mime = mimeOf(p.media.sound!);
      const length = await (options.soundLength?.(sound, mime) ?? Promise.resolve(0)).catch(() => 0);
      record.audio = ankiClip(sound, mime, Math.round(length));
      out.sounds++;
    }
    // A scene says it has a frame or a sound only when the file was really in the package.
    const scene = p.card.scenes.find((s) => s.id === p.media!.sceneId);
    if (scene) {
      scene.hasFrame = Boolean(record.data);
      if (record.audio) scene.hasAudio = true;
      else delete scene.hasAudio;
    }
    if (record.data || record.audio) records.push(record);
  }
  return records;
}
