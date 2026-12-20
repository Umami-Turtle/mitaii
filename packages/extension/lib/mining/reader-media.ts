/**
 * MINE-16 (W51): cards mined in the reader get what a video gives for free. Background only.
 *
 * - Sound: the sentence spoken by the installed voice of the card's language (lib/tts), when one is
 *   installed; nothing otherwise (no download is started). The voice's name and credit go with the sound.
 * - Picture: a book's cover, found among the book's pictures (a file named "cover", as EPUB books
 *   usually have); a text without one gets none.
 * Both can be turned off in Settings → Cards and Anki. A card mined again in another sentence gets its
 * own sound for that sentence.
 */
import type { Card } from '../cards.ts';
import type { AudioClip } from '../capture/clip.ts';
import { encodeClip, type Encoded } from '../capture/encode.ts';
import { saveSceneAudio, type SceneMedia } from '../capture/store.ts';
import { done, main, result } from '../db.ts';
import { frameFields, hasStoredFrame } from '../frames.ts';
import { loadMiningSettings, type MiningSettings } from './settings.ts';

/** Longer sentences are not spoken (a voice takes a while, and the card is about one sentence). */
export const MAX_SPOKEN_CHARS = 300;

export interface Speech {
  /** Mono 16-bit samples, base64. */
  audio: string;
  sampleRate: number;
  voice: string;
  credit?: string;
}

export interface ReaderMediaDeps {
  speak: (lang: string, text: string) => Promise<Speech | null>;
  encode: (samples: Float32Array, sampleRate: number) => Promise<Encoded>;
  /** The book's pictures by path. */
  files: (docId: string) => Promise<Map<string, Blob>>;
  settings: () => Promise<MiningSettings>;
}

const defaults = (): ReaderMediaDeps => ({
  speak: async (lang, text) => (await import('../tts/handler.ts')).speakBuiltIn(lang, text, undefined),
  encode: encodeClip,
  files: async (docId) => (await import('../reader/store.ts')).getFiles(docId),
  settings: () => loadMiningSettings(),
});

/** 16-bit little-endian samples, base64, as floats. */
export function pcm16(base64: string): Float32Array {
  const binary = atob(base64);
  const out = new Float32Array(binary.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const v = binary.charCodeAt(2 * i) | (binary.charCodeAt(2 * i + 1) << 8);
    out[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768;
  }
  return out;
}

/** The book's cover among its pictures: a picture named "cover", else none. */
export function coverOf(files: Map<string, Blob>): Blob | undefined {
  const pictures = [...files.entries()].filter(([, blob]) => /^image\//.test(blob.type) && blob.type !== 'image/svg+xml');
  return pictures.find(([path]) => /(^|[/_-])cover[^/]*$/i.test(path))?.[1];
}

export async function spokenClip(speech: Speech, encode: ReaderMediaDeps['encode']): Promise<AudioClip> {
  const samples = pcm16(speech.audio);
  const durationMs = Math.round((samples.length / speech.sampleRate) * 1000);
  const encoded = await encode(samples, speech.sampleRate);
  return {
    data: encoded.data,
    mime: encoded.mime,
    durationMs,
    clipStartMs: 0,
    clipEndMs: durationMs,
    lineStartMs: 0,
    lineEndMs: durationMs,
    speech: true,
    gainDb: 0,
    loudness: 0,
    playbackRate: 1,
    origin: 'voice',
    voice: speech.voice,
    ...(speech.credit && { credit: speech.credit }),
  };
}

async function saveCover(cardId: string, sceneId: string, cover: Blob): Promise<boolean> {
  const fields = await frameFields(cover);
  if (!fields) return false;
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const card = await result(tx.objectStore('cards').get(cardId) as IDBRequest<Card | undefined>);
  const scene = card?.scenes.find((s) => s.id === sceneId);
  const media = tx.objectStore('media');
  const row = (await result(media.get(sceneId) as IDBRequest<SceneMedia | undefined>)) ?? { id: sceneId, cardId };
  if (!card || !scene || hasStoredFrame(row)) {
    await done(tx);
    return false;
  }
  const next: SceneMedia = { ...row, ...fields, frameSource: 'cover' };
  media.put(next);
  tx.objectStore('cards').put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, hasFrame: true } : s)) });
  await done(tx);
  return true;
}

/** Give a card just mined in the reader its sound and picture. Never throws. */
export async function addReaderMedia(card: Card, sceneId: string, deps: ReaderMediaDeps = defaults()): Promise<{ audio: boolean; cover: boolean }> {
  const out = { audio: false, cover: false };
  const scene = card.scenes.find((s) => s.id === sceneId);
  if (!scene || scene.source.site !== 'reader') return out;
  const settings = await deps.settings().catch(() => undefined);
  if (!settings) return out;
  if (settings.readerVoice && !scene.hasAudio && scene.sentence.trim() && scene.sentence.length <= MAX_SPOKEN_CHARS) {
    try {
      const speech = await deps.speak(card.lang, scene.sentence.trim());
      if (speech) out.audio = await saveSceneAudio(card.id, sceneId, await spokenClip(speech, deps.encode));
    } catch {
      // No sound then; the card stays as it is.
    }
  }
  if (settings.readerCover && !scene.hasFrame && scene.source.id) {
    try {
      const cover = coverOf(await deps.files(scene.source.id));
      if (cover) out.cover = await saveCover(card.id, sceneId, cover);
    } catch {
      // No picture then.
    }
  }
  return out;
}
