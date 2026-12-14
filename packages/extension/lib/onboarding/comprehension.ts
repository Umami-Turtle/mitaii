/**
 * Comprehension estimate per video (DISC-01): the share of words the learner knows in the current
 * subtitle track, now and as it was when the video's session started.
 *
 * The count is the knowledge module's (`linesComprehension`): names, numbers, interjections, junk
 * and ignored words are left out (KNOW-18). Analysing a track is the expensive part, so the tokens
 * of the last few tracks are kept, keyed by a hash of their lines; each later call only reads the
 * knowledge records, so the popup can ask whenever it opens and the figure follows lookups and marks.
 *
 * "Before": each word's record says what changed it last (`change.at`, `change.from`). A record
 * changed after the session started is counted in its earlier state. One step of history is
 * enough here, because only "known or not" matters, and a word that became known during the
 * session was not known before it (**Assumed**: a word changed twice in one session, known →
 * looked up → known again, would count as gained; rare).
 */
import { linesComprehension, type Comprehension, type KnowledgeRecord, type Token } from '@mitaii/engine';
import { knowledgeFor } from '../db.ts';
import { analyzeLines } from '../languages.ts';

export interface VideoComprehension {
  /** Now. */
  now: Comprehension;
  /** When the session started (`since`). */
  before: Comprehension;
}

/** FNV-1a over the lines, enough to tell tracks apart. */
export function trackHash(lang: string, lines: readonly string[]): string {
  let h = 0x811c9dc5;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 10;
    h = Math.imul(h, 0x01000193);
  };
  feed(lang);
  lines.forEach(feed);
  return `${lines.length}:${(h >>> 0).toString(36)}`;
}

/** The records as they were at `since`: a change made after it is counted as its earlier state. */
export function recordsAt(records: ReadonlyMap<string, KnowledgeRecord>, since: number): Map<string, KnowledgeRecord> {
  const out = new Map<string, KnowledgeRecord>();
  for (const [key, r] of records) {
    if (r.change && r.change.at >= since) out.set(key, { ...r, state: r.change.from, confirmed: false });
    else out.set(key, r);
  }
  return out;
}

const TRACKS_KEPT = 4;
const tracks = new Map<string, Promise<{ tokens: Token[][]; keys: string[] }>>();

function analysed(lang: string, lines: readonly string[]): Promise<{ tokens: Token[][]; keys: string[] }> {
  const id = trackHash(lang, lines);
  let found = tracks.get(id);
  if (found) {
    // Most recently used last.
    tracks.delete(id);
    tracks.set(id, found);
    return found;
  }
  found = analyzeLines(lang, [...lines]).then((tokens) => {
    const keys = new Set<string>();
    for (const t of tokens.flat()) if (t.isWord && t.itemKey) keys.add(t.itemKey);
    return { tokens, keys: [...keys] };
  });
  tracks.set(id, found);
  found.catch(() => tracks.get(id) === found && tracks.delete(id));
  while (tracks.size > TRACKS_KEPT) tracks.delete(tracks.keys().next().value!);
  return found;
}

export async function videoComprehension(lang: string, lines: readonly string[], since: number): Promise<VideoComprehension> {
  const { tokens, keys } = await analysed(lang, lines);
  const records = await knowledgeFor(lang, keys);
  return { now: linesComprehension(tokens, records), before: linesComprehension(tokens, recordsAt(records, since)) };
}
