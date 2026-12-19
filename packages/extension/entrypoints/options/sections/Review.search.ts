/** UX-10: the settings of Settings → Reviews, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const REVIEW_SETTINGS = defineSettings('review', [
  { id: 'review.dailyTime', label: 'settings.review.dailyTime', hint: 'settings.review.dailyTimeHint', synonyms: 'setup.syn.dailyTime' },
  { id: 'review.newPerDay', label: 'settings.review.newPerDay', hint: 'settings.review.newPerDayHint', synonyms: 'setup.syn.newPerDay' },
  { id: 'review.retention', label: 'settings.review.retention', hint: 'settings.review.retentionHint', synonyms: 'setup.syn.retention' },
  { id: 'review.simple', label: 'settings.review.simple', hint: 'setup.hint.reviewSimple', synonyms: 'setup.syn.reviewSimple' },
  { id: 'review.held', label: 'settings.review.held', hint: 'settings.review.heldNote', synonyms: 'setup.syn.held' },
]);
