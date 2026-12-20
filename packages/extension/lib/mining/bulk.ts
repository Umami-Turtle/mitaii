/**
 * MINE-18 and MINE-22 (W51): many cards made in one go from an episode kept for the after-watching page.
 * Background only.
 *
 * Each card gets its scene from the episode's line (sentence, translation, the lines around, the moment
 * on the video's clock). The picture and sound come from a stored moment where there is one: a saved line
 * (B) of that line, which moves to the card, or a card already made from that line, whose media is copied.
 * Otherwise the card is text only, and the inbox says so ("No audio": made after watching), with the moment
 * one click away.
 */
import type { MineRequest } from '../cards.ts';
import { cardsOf } from '../cards-db.ts';
import { loadBookmarks, ofVideo } from '../bookmarks.ts';
import { done, main, result } from '../db.ts';
import type { MineResult, MineUndo } from '../protocol.ts';
import type { SceneMedia } from '../capture/store.ts';
import { markAudioMissing } from '../capture/store.ts';
import { hasStoredFrame } from '../frames.ts';
import { aroundOf } from './around.ts';
import type { BulkMade, EpisodeRecord } from './episode.ts';

/** What the page asks to make: a word card (with its marks in the line) or a sentence card. */
export interface BulkItem {
  kind: 'word' | 'sentence';
  /** Index of the line in the episode. */
  line: number;
  itemKey?: string;
  headword?: string;
  reading?: string;
  pos?: string;
  gloss?: string;
  entryId?: number;
  marks?: [number, number][];
}

export interface BulkResult {
  made: BulkMade[];
  /** Cards made with a picture or sound from a stored moment. */
  withMedia: number;
  /** Cards made from text only (flagged in the inbox). */
  textOnly: number;
  /** Already had a card with this line: nothing new. */
  duplicates: number;
  failed: number;
}

export interface BulkDeps {
  mine: (request: MineRequest) => Promise<MineResult>;
  unmine: (undo: MineUndo) => Promise<unknown>;
}

const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();
/** A card's scene from another moment counts as this line's within this much. */
const SAME_MOMENT_MS = 1500;

/** Scenes of existing cards with media, by line index of the episode, to copy from. */
async function scenesWithMedia(episode: EpisodeRecord, lines: Set<number>): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!lines.size) return out;
  const cards = await cardsOf(episode.lang).catch(() => []);
  for (const card of cards) {
    for (const scene of card.scenes) {
      if (!(scene.hasFrame || scene.hasAudio) || !ofVideo(scene, episode.source)) continue;
      for (const index of lines) {
        const line = episode.lines[index];
        if (!line || out.has(index)) continue;
        if (Math.abs(scene.source.startMs - line.startMs) < SAME_MOMENT_MS && flat(scene.sentence) === flat(line.text)) out.set(index, scene.id);
      }
    }
  }
  return out;
}

/** Copy a scene's picture and sound to another scene. True when there was something to copy. */
async function copySceneMedia(fromSceneId: string, cardId: string, sceneId: string): Promise<boolean> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const media = tx.objectStore('media');
  const from = await result(media.get(fromSceneId) as IDBRequest<SceneMedia | undefined>);
  const card = await result(tx.objectStore('cards').get(cardId) as IDBRequest<import('../cards.ts').Card | undefined>);
  if (!from || !card || !(hasStoredFrame(from) || from.audio)) {
    await done(tx);
    return false;
  }
  const { frame, frameHash, data, frameSource, audio } = from;
  const copy: SceneMedia = { id: sceneId, cardId, ...(frame && { frame, frameHash }), ...(data && { data }), ...(frameSource && { frameSource }), ...(audio && { audio }) };
  media.put(copy);
  tx.objectStore('cards').put({ ...card, scenes: card.scenes.map((s) => (s.id === sceneId ? { ...s, hasFrame: hasStoredFrame(copy), ...(audio && { hasAudio: true }) } : s)) });
  await done(tx);
  return true;
}

/** Make the cards, one after another (each is one database write, as a card mined while watching). */
export async function bulkMine(episode: EpisodeRecord, items: BulkItem[], deps: BulkDeps): Promise<BulkResult> {
  const out: BulkResult = { made: [], withMedia: 0, textOnly: 0, duplicates: 0, failed: 0 };
  const saved = (await loadBookmarks(episode.lang).catch(() => [])).filter((b) => ofVideo(b, episode.source));
  const copyFrom = await scenesWithMedia(episode, new Set(items.map((i) => i.line)));
  for (const item of items) {
    const line = episode.lines[item.line];
    if (!line) {
      out.failed++;
      continue;
    }
    const sentence = flat(line.text);
    const bookmark = saved.find((b) => b.text === sentence && Math.abs(b.source.startMs - line.startMs) < SAME_MOMENT_MS);
    const scene: MineRequest['scene'] = {
      sentence,
      marks: item.kind === 'word' ? (item.marks ?? []) : [],
      ...(line.translation && { translation: flat(line.translation) }),
      source: { ...episode.source, startMs: Math.round(line.startMs), endMs: Math.round(line.endMs) },
      around: aroundOf(episode.lines, item.line).lines,
    };
    const request: MineRequest =
      item.kind === 'word'
        ? { lang: episode.lang, kind: 'word', itemKey: item.itemKey, headword: item.headword ?? sentence, reading: item.reading, pos: item.pos, gloss: item.gloss, entryId: item.entryId, scene }
        : { lang: episode.lang, kind: 'sentence', headword: sentence, scene };
    if (bookmark) request.savedLine = { lang: episode.lang, id: bookmark.id };
    try {
      const mined = await deps.mine(request);
      if (mined.outcome === 'duplicate' || !mined.undo) {
        out.duplicates++;
        continue;
      }
      const { cardId, sceneId } = mined.undo;
      let scene = mined.card.scenes.find((s) => s.id === sceneId);
      const from = copyFrom.get(item.line);
      if (scene && !scene.hasFrame && !scene.hasAudio && from && (await copySceneMedia(from, cardId, sceneId))) scene = { ...scene, hasFrame: true };
      if (scene && (scene.hasFrame || scene.hasAudio)) out.withMedia++;
      else {
        out.textOnly++;
        await markAudioMissing(cardId, sceneId, 'textOnly').catch(() => false);
      }
      out.made.push({ ...mined.undo, itemKey: mined.card.itemKey, created: mined.outcome === 'created' });
    } catch {
      out.failed++;
    }
  }
  return out;
}

/** Take back cards made in one go, newest first. */
export async function undoBulk(made: BulkMade[], deps: Pick<BulkDeps, 'unmine'>): Promise<number> {
  let undone = 0;
  for (const m of [...made].reverse()) {
    try {
      await deps.unmine(m as MineUndo);
      undone++;
    } catch {
      // Already gone (deleted on the cards page): nothing to take back.
    }
  }
  return undone;
}
