/** SRS-34 (W73), background side: makes the card for writing a character (writing.ts). */
import { pinyinMarks } from '@mitaii/engine/view';
import type { Card, Scene } from '../cards.ts';
import { cardsOf, getCard, putCards } from '../cards-db.ts';
import { characterInfo } from '../lang-details/handler.ts';
import { hanOf, readingAndMeaning } from '../lang-details/characters.ts';
import { cardsChanged } from './changes.ts';
import { marksOf, WRITING_LANGS, writingCardId, writingScenes } from './writing.ts';

/** Whether there is a card for the character; with `make`, there is one afterwards. */
export async function writingCard(lang: string, text: string, make = false, now = Date.now()): Promise<{ id?: string; created?: boolean }> {
  const [char] = hanOf(text);
  if (!char || !WRITING_LANGS.includes(lang)) throw new Error('only Chinese characters and kanji can be written');
  const id = writingCardId(lang, char);
  if (await getCard(id)) return { id };
  if (!make) return {};
  const info = await characterInfo(lang, char);
  if (!info.strokes) throw new Error('no strokes are known for this character');
  const { reading, meaning } = readingAndMeaning(info);
  let scenes: Scene[] = writingScenes(await cardsOf(lang), char);
  if (!scenes.length) {
    // No line of the learner's own: a word written with it, one they know when there is one.
    const known = info.knownWords.find((w) => w.word !== char);
    const other = info.otherWords[0];
    const word = known?.word ?? other?.word ?? char;
    scenes = [{ id: `${id}#word`, sentence: word, marks: marksOf(word, char), ...(!known && other?.gloss && { translation: other.gloss }), source: { site: 'web', id: `starter:writing:${lang}`, title: char, url: '', startMs: 0, endMs: 0 }, hasFrame: false, at: now }];
  }
  const card: Card = { id, lang, kind: 'writing', headword: char, ...(reading && { reading: lang === 'zh' ? pinyinMarks(reading) : reading }), ...(meaning && { gloss: meaning }), scenes, created: now, status: 'new', due: now };
  await putCards([card]);
  cardsChanged(lang);
  return { id, created: true };
}
