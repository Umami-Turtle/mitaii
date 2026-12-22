import { expect, it } from 'vitest';
import type { LibraryEntry } from '../../../extension/lib/library/catalog.ts';
import { toContinue } from './continue.ts';

const entry = (id: string, more: Partial<LibraryEntry>): LibraryEntry => ({ id, kind: 'book', lang: 'de', title: id, series: id, seriesTitle: id, timeMs: 0, wordsLearned: 0, cards: 0, lastAt: 0, open: '/x', progress: 0.5, ...more });

it('offers what was begun and not finished, the latest first', () => {
  const list = [entry('old', { lastAt: 1 }), entry('new', { lastAt: 9 }), entry('done', { lastAt: 8, progress: 1 }), entry('not begun', { progress: 0 }), entry('removed', { hidden: true }), entry('no way back', { open: undefined }), entry('next episode', { upcoming: true })];
  expect(toContinue(list).map((e) => e.id)).toEqual(['new', 'old']);
  expect(toContinue(list, 1)).toHaveLength(1);
});
