/**
 * MINE-21 (W51): sending mitaii cards to Anki as notes. Background only.
 *
 * One note per card, from the card's newest scene: its fields by the learner's mapping, its picture and
 * sound uploaded first (`storeMediaFile`, named by the scene so a second send replaces rather than
 * duplicates them). Duplicates are avoided twice: a card that was sent keeps its note id (`card.anki`) and
 * is never sent again, and Anki itself refuses a note whose first field another note of the deck has
 * (`allowDuplicate: false`, `duplicateScope: deck`); such a card is marked as already there.
 */
import { audioFor } from '../capture/store.ts';
import type { Card } from '../cards.ts';
import { cardsOf, framesFor, updateCard } from '../cards-db.ts';
import { AnkiError, invoke, modelFieldNames, type AnkiClientOptions } from './client.ts';
import { firstFieldFilled, noteFields, type FieldMapping } from './mapping.ts';
import type { AnkiSendTarget } from './settings.ts';

export interface SendResult {
  sent: number;
  /** Already in Anki: sent before, or Anki found the same note. */
  duplicates: number;
  failed: number;
  /** The first failure's message, for the learner. */
  error?: string;
  errorKind?: AnkiError['kind'];
}

const dataPart = (url: string) => url.slice(url.indexOf(',') + 1);
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'video/webm': 'webm' };
const extOf = (mime: string, fallback: string) => EXT[mime.split(';')[0]!.trim()] ?? fallback;
/** A file name Anki keeps as it is: the scene's id without characters file systems refuse. */
const fileName = (sceneId: string, kind: string, ext: string) => `mitaii-${sceneId.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 80)}-${kind}.${ext}`;

/** Send cards that were not sent yet. `fieldNames` are the note type's fields, in order. */
export async function sendCards(cards: Card[], target: AnkiSendTarget, client: AnkiClientOptions = {}): Promise<SendResult> {
  const out: SendResult = { sent: 0, duplicates: 0, failed: 0 };
  const pending = cards.filter((c) => !c.anki && c.scenes.length);
  out.duplicates += cards.length - pending.length - cards.filter((c) => !c.scenes.length).length;
  if (!pending.length) return out;
  let fieldNames: string[];
  try {
    fieldNames = await modelFieldNames(target.model, client);
  } catch (error) {
    return fail(out, pending.length, error);
  }
  const mapping: FieldMapping = Object.fromEntries(fieldNames.map((f) => [f, target.fields[f] ?? 'none']));
  for (const card of pending) {
    const scene = card.scenes[card.scenes.length - 1]!;
    try {
      const media: { picture?: string; sound?: string } = {};
      const wants = new Set(Object.values(mapping));
      if ((wants.has('picture') || wants.has('answer')) && scene.hasFrame) {
        const frame = (await framesFor({ ...card, scenes: [scene] }))[scene.id];
        if (frame) media.picture = await invoke<string>('storeMediaFile', { filename: fileName(scene.id, 'picture', extOf(frame.slice(5, frame.indexOf(';')), 'jpg')), data: dataPart(frame), deleteExisting: true }, client);
      }
      if ((wants.has('sound') || wants.has('answer')) && scene.hasAudio) {
        const clip = (await audioFor({ ...card, scenes: [scene] }))[scene.id];
        if (clip) media.sound = await invoke<string>('storeMediaFile', { filename: fileName(scene.id, 'sound', extOf(clip.mime, 'ogg')), data: dataPart(clip.data), deleteExisting: true }, client);
      }
      const fields = noteFields(card, scene, mapping, media);
      if (!firstFieldFilled(fields, fieldNames)) throw new AnkiError('anki', 'the first field would be empty');
      const tags = ['mitaii', ...target.tags.split(/\s+/)].filter(Boolean);
      let noteId = 0;
      try {
        noteId = await invoke<number>('addNote', { note: { deckName: target.deck, modelName: target.model, fields, tags, options: { allowDuplicate: false, duplicateScope: 'deck' } } }, client);
        out.sent++;
      } catch (error) {
        if (!(error instanceof AnkiError && error.kind === 'anki' && /duplicate/i.test(error.message))) throw error;
        out.duplicates++;
      }
      await updateCard(card.id, (c) => ({ ...c, anki: { noteId: noteId || 0, sentAt: Date.now(), scene: scene.id } })).catch(() => undefined);
    } catch (error) {
      out.failed++;
      if (!out.error) {
        out.error = error instanceof Error ? error.message : String(error);
        out.errorKind = error instanceof AnkiError ? error.kind : undefined;
      }
      // Anki closed or refusing: the rest would fail the same way.
      if (error instanceof AnkiError && error.kind !== 'anki') {
        out.failed += pending.length - pending.indexOf(card) - 1;
        break;
      }
    }
  }
  return out;
}

function fail(out: SendResult, count: number, error: unknown): SendResult {
  return { ...out, failed: out.failed + count, error: error instanceof Error ? error.message : String(error), errorKind: error instanceof AnkiError ? error.kind : undefined };
}

/** Every card of a language not sent yet. */
export async function unsentCards(lang: string): Promise<Card[]> {
  return (await cardsOf(lang)).filter((c) => !c.anki && c.scenes.length);
}
