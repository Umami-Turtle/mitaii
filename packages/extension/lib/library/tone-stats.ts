/**
 * W61 (LANG-58): what the tone and pitch drills have counted, per language, in the browser's storage: apart
 * from `tone-drill.ts` so that backups do not carry the drills' word lists into the background.
 */
import { browser } from 'wxt/browser';

export const TONE_STATS_KEY = 'toneDrill';
/** Its part in a backup (`SNAPSHOT_EXTRAS`). */
export const TONE_STATS_PART = 'toneDrill';

type Stats = Record<string, Record<string, [right: number, wrong: number]>>;

const isCount = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);

/** Only what the drills can have written themselves. */
export function cleanToneStats(data: unknown): Stats {
  const out: Stats = {};
  for (const [lang, patterns] of Object.entries(data && typeof data === 'object' ? data : {})) {
    const kept = Object.entries(patterns && typeof patterns === 'object' ? patterns : {}).filter((e): e is [string, [number, number]] => isCount(e[1]));
    if (kept.length) out[lang] = Object.fromEntries(kept);
  }
  return out;
}

export async function dumpToneStats(): Promise<Stats> {
  return cleanToneStats((await browser.storage.local.get(TONE_STATS_KEY))[TONE_STATS_KEY]);
}

/** Replaces the counts with the backup's; returns how many patterns came back. */
export async function restoreToneStats(data: unknown): Promise<number> {
  const stats = cleanToneStats(data);
  await browser.storage.local.set({ [TONE_STATS_KEY]: stats });
  return Object.values(stats).reduce((n, s) => n + Object.keys(s).length, 0);
}
