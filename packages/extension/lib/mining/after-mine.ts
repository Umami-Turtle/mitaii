/**
 * W51: what happens in the background after a card is mined (the `mine` message): a card from the reader
 * gets its spoken sentence and cover (MINE-16), then the card goes to Anki when the learner sends new
 * cards as they are saved (MINE-21). Never delays or fails the mining itself.
 */
import { queueNewCard } from '../anki-connect/handler.ts';
import type { MineResult } from '../protocol.ts';
import { addReaderMedia } from './reader-media.ts';

export function afterMined(result: MineResult): MineResult {
  if (result.outcome !== 'duplicate' && result.undo) {
    const { card } = result;
    const sceneId = result.undo.sceneId;
    void (async () => {
      if (card.scenes.find((s) => s.id === sceneId)?.source.site === 'reader') await addReaderMedia(card, sceneId).catch(() => undefined);
      await queueNewCard(card);
    })().catch(() => {});
  }
  return result;
}
