/**
 * Inbox flags (MINE-10): a mined card is valid at once; these rules only point at cards that
 * may need a look. Pure functions, so they run when a card is mined or changed and in tests.
 */
import type { Card, CardFlag, Scene } from '../cards.ts';

/** In the order the inbox shows them. */
export const FLAG_ORDER: CardFlag[] = ['sense', 'duplicate', 'timing', 'audio'];

/** A line shorter or longer than this is probably cut at the wrong moment. */
const MIN_LINE_MS = 250;
const MAX_LINE_MS = 30_000;

/** Words that say nothing about which meaning is meant. */
const STOP = new Set(
  'the a an to of in on at for by with from and or but not no be is are was were been being am do does did have has had it its this that these those he she they we you i me him her them us my your his our their one ones something someone sth sb so as into out up down over off than then there here very can will would could should may might must shall also just about'.split(' '),
);

/** The content words of a meaning or translation, lower-cased and roughly stemmed. */
export function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.add(stem(raw));
  }
  return out;
}

/** Enough stemming to match "calls", "called" and "calling" with "call". */
function stem(word: string): string {
  return word.replace(/(ing|ed|es|s)$/, '') || word;
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

/**
 * The sense of `senses` whose words appear most in the line's translation, or -1 when no
 * translation helps. Ties go to the earlier (higher-ranked) sense.
 */
export function bestSense(senses: string[], translations: string[]): number {
  const words = contentWords(translations.join(' '));
  if (!words.size) return -1;
  let best = -1;
  let bestScore = 0;
  senses.forEach((sense, i) => {
    const score = overlap(contentWords(sense), words);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** The sense a card uses: the one picked, or the one matching its gloss, or the first. */
export function senseIndex(card: Pick<Card, 'sense' | 'gloss' | 'entry'>): number {
  if (card.sense != null) return card.sense;
  const senses = card.entry?.senses ?? [];
  const i = card.gloss ? senses.findIndex((s) => s === card.gloss || s.startsWith(card.gloss!.replace(/…$/, ''))) : -1;
  return Math.max(0, i);
}

function doubtfulSense(card: Card): boolean {
  if (card.kind !== 'word' || card.senseConfirmed) return false;
  if (!card.gloss && !card.entry?.senses.length) return true;
  const senses = card.entry?.senses ?? [];
  if (senses.length < 2) return false;
  const best = bestSense(senses, card.scenes.map((s) => s.translation ?? ''));
  return best >= 0 && best !== senseIndex(card);
}

const norm = (s: string) => s.normalize('NFKC').trim().toLowerCase();

/** Another card of the same language that is the same word under a different key. */
function duplicates(card: Card, others: Pick<Card, 'id' | 'kind' | 'lang' | 'headword' | 'reading'>[]): boolean {
  if (card.kind !== 'word') return false;
  const head = norm(card.headword);
  return others.some((o) => o.id !== card.id && o.kind === 'word' && o.lang === card.lang && norm(o.headword) === head && (!o.reading || !card.reading || o.reading === card.reading));
}

function badTiming(scene: Scene): boolean {
  const length = scene.source.endMs - scene.source.startMs;
  return !(length >= MIN_LINE_MS && length <= MAX_LINE_MS);
}

/** Every flag that applies to the card now, less those the learner dismissed. */
export function computeFlags(card: Card, others: Pick<Card, 'id' | 'kind' | 'lang' | 'headword' | 'reading'>[] = []): CardFlag[] {
  const raised = new Set<CardFlag>();
  if (doubtfulSense(card)) raised.add('sense');
  if (duplicates(card, others)) raised.add('duplicate');
  if (card.scenes.some(badTiming)) raised.add('timing');
  if (card.scenes.some((s) => s.hasAudio === false)) raised.add('audio');
  const dismissed = new Set(card.dismissed ?? []);
  return FLAG_ORDER.filter((f) => raised.has(f) && !dismissed.has(f));
}

/** The card with its flags brought up to date; the same object when nothing changed. */
export function withFlags(card: Card, others?: Pick<Card, 'id' | 'kind' | 'lang' | 'headword' | 'reading'>[]): Card {
  const flags = computeFlags(card, others);
  const before = card.flags ?? [];
  if (flags.length === before.length && flags.every((f, i) => before[i] === f)) return card;
  const { flags: _old, ...rest } = card;
  return flags.length ? { ...rest, flags } : rest;
}
