/**
 * DISC-16 (W64): about which level a vocabulary of this size goes with: CEFR for most languages, JLPT for
 * Japanese, HSK for Chinese, TOPIK for Korean. Pure.
 *
 * It is a loose estimate and is shown as one. Exams test reading, listening, writing and speaking; only
 * the number of words known is looked at here, against the usual sizes in lib/onboarding/levels.ts (most
 * of them **Assumed**, see there). A level counts as reached at the same share of its size that choosing
 * it in the welcome steps takes as known, so choosing a level and doing nothing else gives that level back.
 */
import { LEVELS, levelSeedRank, type Level, type LevelScale } from '../onboarding/levels.ts';

export interface LevelEstimate {
  scale: LevelScale;
  /** The highest level whose size is reached; absent below the first. */
  level?: Level;
  /** The next one, with the words still missing (as counted here); absent at the top. */
  next?: Level & { missing: number };
  known: number;
}

export function estimateLevel(lang: string, known: number): LevelEstimate | undefined {
  const own = LEVELS[lang.toLowerCase().split(/[-_]/)[0]!];
  if (!own || known <= 0) return undefined;
  const at = own.levels.findLastIndex((l) => known >= levelSeedRank(l));
  const next = own.levels[at + 1];
  return {
    scale: own.scale,
    ...(at >= 0 && { level: own.levels[at]! }),
    ...(next && { next: { ...next, missing: levelSeedRank(next) - known } }),
    known,
  };
}
