/** W74: a card without a line (a word and its meaning from Anki) is asked by its word instead of stopping the review. */
import { expect, it } from 'vitest';
import type { Card } from '../lib/cards.ts';
import { chooseQuestion } from '../lib/review/kinds.ts';
import { sceneToShow } from '../lib/review/leech.ts';

const card = { id: 'w:de:haus', lang: 'de', kind: 'word', headword: 'Haus', gloss: 'house', scenes: [], created: 1, due: 1, status: 'new' } as unknown as Card;

it.each([undefined, 2, 10, 60])('is asked at any strength (%s days)', (stability) => {
  const asked = { ...card, ...(stability && { memory: { stability, reps: 3, lapses: 0 } }) } as Card;
  for (const options of [undefined, { listening: true, audioCloze: true, production: true, dictation: true, typed: true } as never]) expect(chooseQuestion(asked, options).scene.sentence).toBe('Haus');
  expect(sceneToShow(asked).sentence).toBe('Haus');
});
