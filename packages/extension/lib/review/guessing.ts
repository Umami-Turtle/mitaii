/** DICT-13, background side: the choices for a word, with meanings from the pack in the learner's language. */
import { entriesById } from '../languages.ts';
import { packWords } from '../onboarding/packs.ts';
import { guessCandidates, guessRandom, makeGuess, type Guess } from './guess.ts';

export type GuessRequest = {
  lang: string;
  key?: string;
  headword: string;
  pos?: string;
  /** The right meaning, as the card or the word panel says it. */
  gloss: string;
};

export async function guessFor(word: GuessRequest, now = Date.now()): Promise<Guess | null> {
  if (!word.gloss.trim()) return null;
  const pack = await packWords(word.lang).catch(() => undefined);
  if (!pack?.words.length) return null;
  const random = guessRandom(word.key ?? word.headword, Math.floor(now / 86_400_000));
  const candidates = guessCandidates(word, pack.words, random);
  const entries = new Map((await entriesById(word.lang, candidates.map((c) => c.id)).catch(() => [])).map((e) => [e.id, e]));
  const wrong = candidates.flatMap((c) => entries.get(c.id)?.senses[0]?.glosses.join('; ') ?? []);
  return makeGuess(word.gloss, wrong, random) ?? null;
}
