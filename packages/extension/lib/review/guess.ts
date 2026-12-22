/**
 * DICT-13 (W64): "Guess first": three or four meanings to choose from before the answer. Choosing
 * among meanings is the best-performing kind of gloss in the meta-analysis FEATURES.md cites for this
 * item; the right one is shown at once, so a wrong guess does not stay.
 *
 * The wrong choices are meanings of other dictionary words of the same part of speech and about the
 * same frequency, so neither grammar nor rarity gives the answer away; none shares a word with the
 * right meaning, so none is also right. Used in reviews and in Study mode, never in Watch mode.
 */
import { seededRandom } from '../onboarding/vocab-test.ts';

/** Meanings offered, the right one included; three when the dictionary gives no more that fit. */
export const GUESS_CHOICES = 4;
/** Fewer than this is no choice: the question is asked as before. */
export const MIN_CHOICES = 3;
/** Candidates whose meanings are looked up for the three wrong ones. */
export const CANDIDATES = 24;

export interface GuessWord {
  id: number;
  headword: string;
  pos: readonly string[];
  rank: number;
  key: string;
}

export interface Guess {
  options: string[];
  /** Index of the right one. */
  answer: number;
}

/** The first meaning of a gloss, short enough to read at a glance: "to go; to walk" → "to go". */
export function shortMeaning(gloss: string, max = 48): string {
  const plain = gloss.replace(/\s*[([（【][^)\]）】]*[)\]）】]/g, '').trim() || gloss.trim();
  let out = '';
  for (const part of plain.split(/\s*[;；]\s*|,\s+/)) {
    if (!part) continue;
    const next = out ? `${out}, ${part}` : part;
    if (out && ([...next].length > max || out.includes(', '))) break;
    out = next;
  }
  const chars = [...out];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : out;
}

const LITTLE = new Set(['a', 'an', 'the', 'to', 'of', 'be', 'or', 'and', 'in', 'on', 'for', 'sth', 'sb', 'etwas', 'jemand', 'jemanden', 'der', 'die', 'das', 'ein', 'eine', 'sein', 'sich', 'zu', 'und', 'oder']);

/** The words of a meaning that say what it is about, roughly stemmed (first five letters). */
export function gist(meaning: string): Set<string> {
  return new Set(
    (meaning.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !LITTLE.has(w)).map((w) => (/^[a-zäöüß]+$/.test(w) ? w.slice(0, 5) : w)),
  );
}

/** A letter's own entry ("D, d": the fourth letter; the note D): never a likely meaning of a word. */
const LETTER = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Arabic}]\p{M}*$/u;

const overlaps = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));

/** Words near `word` in frequency with its part of speech, in a random order that is the same for the same seed. */
export function guessCandidates(word: { key?: string; headword: string; pos?: string; rank?: number }, pool: readonly GuessWord[], random: () => number, count = CANDIDATES): GuessWord[] {
  const same = pool.filter((w) => w.key !== word.key && w.headword !== word.headword && !LETTER.test(w.headword) && (!word.pos || w.pos[0] === word.pos));
  const rank = Math.max(word.rank ?? pool.find((w) => w.key === word.key)?.rank ?? 3000, 150);
  // The nearest by ratio of rank: 200 is as far from 400 as 2000 from 4000.
  const near = same
    .map((w) => ({ w, d: Math.abs(Math.log2((w.rank + 50) / (rank + 50))) }))
    .sort((a, b) => a.d - b.d || a.w.rank - b.w.rank)
    .slice(0, count * 3)
    .map(({ w }) => w);
  for (let i = near.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [near[i], near[j]] = [near[j]!, near[i]!];
  }
  return near.slice(0, count);
}

/** The choices: the right meaning among wrong ones that share no word with it or each other. Undefined when too few fit. */
export function makeGuess(right: string, wrong: readonly string[], random: () => number, choices = GUESS_CHOICES): Guess | undefined {
  const answer = shortMeaning(right);
  if (!answer) return undefined;
  // The whole of the right meaning counts, not only the part shown.
  const all = gist(right);
  const taken: string[] = [];
  const gists: Set<string>[] = [];
  for (const meaning of wrong) {
    if (taken.length >= choices - 1) break;
    const text = shortMeaning(meaning);
    const words = gist(meaning);
    if (!text || LETTER.test(text) || !words.size || overlaps(words, all) || gists.some((g) => overlaps(words, g))) continue;
    // Lengths far apart give the answer away.
    if (Math.abs([...text].length - [...answer].length) > 30) continue;
    taken.push(text);
    gists.push(words);
  }
  if (taken.length < MIN_CHOICES - 1) return undefined;
  const at = Math.floor(random() * (taken.length + 1));
  return { options: [...taken.slice(0, at), answer, ...taken.slice(at)], answer: at };
}

/** A number for the random order: the same word on the same day is offered the same choices. */
export function guessSeed(key: string, day: number): number {
  let h = 2166136261;
  for (const c of `${key}|${day}`) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return h >>> 0;
}

export const guessRandom = (key: string, day: number) => seededRandom(guessSeed(key, day));
