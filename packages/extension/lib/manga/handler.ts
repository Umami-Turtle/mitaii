/**
 * Background side of the manga reader (`manga:*` messages): a correction to a bubble's text fixes the
 * cards already made from that bubble (MANGA-09). A card mined from manga keeps its bubble's address
 * (`manga.html?v=<volume>&p=<page>&b=<block>`) as its scene's source; the scene's sentence becomes the
 * corrected text, and the word stays marked where it is still found in it.
 */
import { remark, type Card, type Scene } from '../cards.ts';
import { cardsOf, putCards } from '../cards-db.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { cardsChanged } from '../review/changes.ts';

export interface FixCardsMessage extends ModuleMessage {
  type: 'manga:fixCards';
  lang: string;
  volume: string;
  page: number;
  block: number;
  sentence: string;
}

/** Whether a scene was mined from this bubble. */
export function sceneFromBubble(scene: Pick<Scene, 'source'>, volume: string, page: number, block: number): boolean {
  if (scene.source.site !== 'manga' || scene.source.id !== volume) return false;
  try {
    const q = new URL(scene.source.url).searchParams;
    return q.get('v') === volume && Number(q.get('p')) === page && Number(q.get('b')) === block;
  } catch {
    return false;
  }
}

/** The cards with a scene from this bubble, with that scene's sentence replaced. */
export function fixedCards(cards: readonly Card[], volume: string, page: number, block: number, sentence: string): Card[] {
  const text = sentence.trim();
  if (!text) return [];
  const out: Card[] = [];
  for (const card of cards) {
    let changed = false;
    const scenes = card.scenes.map((s) => {
      if (!sceneFromBubble(s, volume, page, block) || s.sentence === text) return s;
      changed = true;
      return { ...s, sentence: text, marks: remark(s.sentence, s.marks, text) };
    });
    if (changed) out.push({ ...card, scenes });
  }
  return out;
}

export async function fixCards(m: FixCardsMessage): Promise<{ fixed: number }> {
  const changed = fixedCards(await cardsOf(m.lang), m.volume, m.page, m.block, m.sentence);
  await putCards(changed);
  if (changed.length) cardsChanged(m.lang);
  return { fixed: changed.length };
}

export const mangaHandler: ModuleHandler = (message) => {
  if (message.type === 'manga:fixCards') return fixCards(message as FixCardsMessage);
  return undefined;
};
