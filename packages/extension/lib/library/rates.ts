/**
 * LISTEN-07 (W64), background side: the speech rate of each title with timed lines, remembered while its
 * text stays the same, and a series' rate against the learner's other series.
 */
import type { SourceIndex } from './corpus.ts';
import { paceOf, titleRate, type Pace, type Rate } from './pace.ts';

const kept = new Map<string, Rate | undefined>();
const MAX_KEPT = 2000;

export function ratesOf(indexes: readonly SourceIndex[]): Map<string, Rate> {
  const out = new Map<string, Rate>();
  for (const index of indexes) {
    if (index.kind !== 'episode' && index.kind !== 'subtitles') continue;
    const key = `${index.id}|${index.fingerprint}`;
    if (!kept.has(key)) {
      if (kept.size >= MAX_KEPT) kept.clear();
      kept.set(key, titleRate(index.units, index.lang));
    }
    const rate = kept.get(key);
    if (rate) out.set(index.id, rate);
  }
  return out;
}

/** Whether a series (its sources) is spoken fast or slowly beside the learner's other titles. */
export function seriesPace(sources: readonly SourceIndex[], all: readonly SourceIndex[]): Pace | undefined {
  const own = [...ratesOf(sources).values()].map((r) => r.perMinute).sort((a, b) => a - b);
  if (!own.length) return undefined;
  const series = sources[0]!.series;
  return paceOf(own[own.length >> 1]!, [...ratesOf(all.filter((i) => i.series !== series)).values()].map((r) => r.perMinute));
}
