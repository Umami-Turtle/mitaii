/**
 * SRS-27, background side: making a grammar-pattern card from a span of a card's line, and adding
 * later lines with the same pattern to it (from the language's other cards when it is made, and from
 * each card mined after). See patterns.ts for how patterns are found.
 */
import type { Card, Scene } from '../cards.ts';
import { cardsOf, getCard, putCards } from '../cards-db.ts';
import { analyzeLines } from '../languages.ts';
import { cardsChanged } from './changes.ts';
import { findPattern, patternCardId, patternFrom } from './patterns.ts';

/** Scenes a pattern card keeps; the oldest found first. */
export const MAX_PATTERN_SCENES = 30;
/** Lines analysed at a time when looking for a new pattern in the cards already there. */
const BATCH = 200;

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

export interface PatternRequest {
  /** The card and scene whose line holds the pattern. */
  cardId: string;
  sceneId: string;
  /** The marked span, as UTF-16 offsets into the scene's sentence. */
  start: number;
  end: number;
  /** What the pattern means or does, in the learner's words (shown with the answer). */
  gloss?: string;
}

/** Scenes of other cards with the pattern, each marked where the pattern is. */
async function scenesWith(card: Card, lang: string, from: Card[]): Promise<Scene[]> {
  const have = new Set(card.scenes.map((s) => squash(s.sentence)));
  const candidates: Scene[] = [];
  const seen = new Set<string>(have);
  for (const other of from) {
    if (other.id === card.id || other.kind === 'pattern') continue;
    for (const scene of other.scenes) {
      const key = squash(scene.sentence);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(scene);
    }
  }
  const out: Scene[] = [];
  for (let i = 0; i < candidates.length && card.scenes.length + out.length < MAX_PATTERN_SCENES; i += BATCH) {
    const batch = candidates.slice(i, i + BATCH);
    const analysed = await analyzeLines(lang, batch.map((s) => s.sentence));
    batch.forEach((scene, j) => {
      const marks = findPattern(card.pattern!, analysed[j] ?? []);
      if (marks && card.scenes.length + out.length < MAX_PATTERN_SCENES) out.push({ ...scene, marks });
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

export async function makePatternCard(request: PatternRequest, now = Date.now()): Promise<{ card: Card; created: boolean }> {
  const source = await getCard(request.cardId);
  const scene = source?.scenes.find((s) => s.id === request.sceneId);
  if (!source || !scene) throw new Error('the card no longer exists');
  const [tokens = []] = await analyzeLines(source.lang, [scene.sentence]);
  const pattern = patternFrom(tokens, scene.sentence, request.start, request.end);
  if (!pattern) throw new Error('mark at least one word of the line');
  const id = patternCardId(source.lang, pattern);
  const marks = findPattern(pattern, tokens) ?? [[request.start, request.end]];
  const existing = await getCard(id);
  const gloss = request.gloss?.trim();
  let card: Card;
  if (existing) {
    card = existing.scenes.some((s) => squash(s.sentence) === squash(scene.sentence)) ? existing : { ...existing, scenes: [...existing.scenes, { ...scene, marks }] };
    if (gloss) card = { ...card, gloss };
  } else {
    card = { id, lang: source.lang, kind: 'pattern', headword: pattern.text, pattern, ...(gloss && { gloss }), scenes: [{ ...scene, marks }], created: now, status: 'new', due: now };
  }
  const more = await scenesWith(card, source.lang, await cardsOf(source.lang));
  if (more.length) card = { ...card, scenes: [...card.scenes, ...more] };
  await putCards([card]);
  cardsChanged(card.lang);
  return { card, created: !existing };
}

/** A line just mined: added to every pattern card of its language whose pattern it has. */
export async function addToPatterns(lang: string, scene: Scene): Promise<string[]> {
  const patterns = (await cardsOf(lang)).filter((c) => c.kind === 'pattern' && c.pattern && c.scenes.length < MAX_PATTERN_SCENES && !c.scenes.some((s) => squash(s.sentence) === squash(scene.sentence)));
  if (!patterns.length) return [];
  const [tokens = []] = await analyzeLines(lang, [scene.sentence]);
  const changed: Card[] = [];
  for (const card of patterns) {
    const marks = findPattern(card.pattern!, tokens);
    if (marks) changed.push({ ...card, scenes: [...card.scenes, { ...scene, marks }] });
  }
  if (changed.length) {
    await putCards(changed);
    cardsChanged(lang);
  }
  return changed.map((c) => c.id);
}
