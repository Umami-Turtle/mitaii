/**
 * MINE-22 (W51): "make cards for everything I looked up this episode". Background only. Off by default
 * (Settings → Cards and Anki); when on, it runs once when the video ends, and the overlay's note can take
 * every card back with one key. The episode page offers the same as a button at any time.
 */
import type { Token } from '@mitaii/engine/view';
import { mineTarget } from '../overlay/words.ts';
import type { BulkItem } from './bulk.ts';
import type { EpisodeRecord } from './episode.ts';

/**
 * One card per word looked up (at the first line it was looked up in): the expression when the expression
 * was looked up, else the word alone.
 */
export function lookupItems(episode: Pick<EpisodeRecord, 'lookups' | 'lines'>, tokensOf: (line: number) => Token[] | undefined): BulkItem[] {
  const seen = new Set<string>();
  const items: BulkItem[] = [];
  for (const { line, key } of episode.lookups) {
    if (seen.has(key)) continue;
    const tokens = tokensOf(line);
    if (!tokens) continue;
    let index = tokens.findIndex((t) => t.itemKey === key);
    let single = true;
    if (index < 0) {
      index = tokens.findIndex((t) => t.expression?.itemKey === key);
      single = false;
    }
    if (index < 0) continue;
    const target = mineTarget(tokens, index, single);
    if (!target?.itemKey) continue;
    seen.add(key);
    items.push({ kind: 'word', line, itemKey: target.itemKey, headword: target.headword, reading: target.reading, pos: target.pos, gloss: target.gloss, entryId: target.entryIds[0], marks: target.marks });
  }
  return items;
}
