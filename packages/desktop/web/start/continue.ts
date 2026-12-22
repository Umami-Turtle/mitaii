import type { LibraryEntry } from '../../../extension/lib/library/catalog.ts';

/** What was begun and not finished, the latest first: the few worth offering on the start page. */
export function toContinue(entries: readonly LibraryEntry[], count = 4): LibraryEntry[] {
  return entries
    .filter((e) => e.open && !e.hidden && !e.upcoming && e.progress !== undefined && e.progress > 0 && e.progress < 0.98)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, count);
}
