/**
 * W58: AI help's own data in backups (snapshot extras, part `ai`): the spend meter (AI-15), the counts of
 * changed meanings (AI-10) and the learner's follow-up conversations (AI-06). Saved answers are not
 * included: they can be asked for again. A backup without this part leaves the data alone.
 */
import { dumpAccuracy, restoreAccuracy } from './accuracy.ts';
import { cacheAll, cachePut } from './cache.ts';
import { dumpSpend, restoreSpend } from './spend.ts';
import type { ChatTurn } from './types.ts';

export const AI_PART = 'ai';

export async function dumpAi(): Promise<{ spend: unknown; accuracy: unknown; threads: [string, { turns: ChatTurn[] }][] }> {
  return { spend: await dumpSpend(), accuracy: await dumpAccuracy(), threads: await cacheAll('threads').catch(() => []) };
}

const isTurn = (t: unknown): t is ChatTurn => Boolean(t) && typeof (t as ChatTurn).q === 'string' && typeof (t as ChatTurn).a === 'string' && Number.isFinite((t as ChatTurn).at);

export async function restoreAi(data: unknown): Promise<number> {
  if (!data || typeof data !== 'object') return 0;
  const d = data as { spend?: unknown; accuracy?: unknown; threads?: unknown };
  let count = 0;
  if (d.spend !== undefined) count += await restoreSpend(d.spend);
  if (d.accuracy !== undefined) count += await restoreAccuracy(d.accuracy);
  if (Array.isArray(d.threads)) {
    const rows = d.threads.flatMap((row): [string, { turns: ChatTurn[] }][] => {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !Array.isArray(row[1]?.turns)) return [];
      const turns = (row[1].turns as unknown[]).filter(isTurn);
      return turns.length ? [[row[0], { turns }]] : [];
    });
    if (rows.length) await cachePut('threads', rows);
    count += rows.length;
  }
  return count;
}
