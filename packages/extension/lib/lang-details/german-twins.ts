/** W60 (KNOW-15): the sense key on German words written alike: which entries are words of their own, and turning the line's word into another of them. */
import type { Entry, Token } from '@mitaii/engine/view';
import { callModule } from '../modules/types.ts';

/** Entries looked at: words written alike come first in the line's list. */
const MAX = 8;

/**
 * The item key of each entry written like `current`, itself included; undefined when it is alone.
 * Only entries with the same headword and part of speech are twins: "See" and "sehen" are not.
 */
export async function twinKeys(lang: string, token: Token, current: number, load: (id: number) => Promise<Entry | undefined>, itemKeys = (ids: number[]) => callModule<string[]>({ type: 'german:itemKeys', lang, ids })): Promise<Map<number, string> | undefined> {
  const ids = (token.entryIds ?? []).slice(0, MAX);
  if (!token.homograph || !ids.includes(current)) return undefined;
  const entries = await Promise.all(ids.map((id) => load(id).catch(() => undefined)));
  const own = entries[ids.indexOf(current)];
  const twins = entries.filter((e): e is Entry => Boolean(e && own && e.headword === own.headword && e.pos[0] === own.pos[0]));
  if (twins.length < 2) return undefined;
  const keys = await itemKeys(twins.map((e) => e.id)).catch(() => [] as string[]);
  return keys.length === twins.length && new Set(keys).size > 1 ? new Map(twins.map((e, i) => [e.id, keys[i]!])) : undefined;
}

/** The line's word as the learner says it is: the other entry first, with its own item, gender and meaning. */
export function asTwin(token: Token, entry: Entry, itemKey: string): Partial<Token> {
  const gender = [entry.info?.gender].flat()[0];
  return {
    itemKey,
    lemma: entry.headword,
    entryIds: [entry.id, ...(token.entryIds ?? []).filter((id) => id !== entry.id)],
    gloss: entry.senses[0]?.glosses.slice(0, 3).join('; ') ?? token.gloss,
    gender,
    reading: entry.reading ?? token.reading,
    homograph: 'clear',
  };
}
