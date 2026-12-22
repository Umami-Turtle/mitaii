/** UX-10: the settings of Settings → Reviews, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const REVIEW_SETTINGS = defineSettings('review', [
  { id: 'review.dailyTime', label: 'settings.review.dailyTime', hint: 'settings.review.dailyTimeHint', synonyms: 'setup.syn.dailyTime' },
  { id: 'review.newPerDay', label: 'settings.review.newPerDay', hint: 'settings.review.newPerDayHint', synonyms: 'setup.syn.newPerDay' },
  { id: 'review.retention', label: 'settings.review.retention', hint: 'settings.review.retentionHint', synonyms: 'setup.syn.retention' },
  { id: 'review.simple', label: 'settings.review.simple', hint: 'setup.hint.reviewSimple', synonyms: 'setup.syn.reviewSimple' },
  { id: 'review.held', label: 'settings.review.held', hint: 'settings.review.heldNote', synonyms: 'setup.syn.held' },
  // W50 (SRS-29, 05, 06, 07, 18)
  { id: 'review.dayStartsAt', label: 'scheduling.settings.dayStartsAt', hint: 'scheduling.settings.dayStartsAtHint', synonyms: 'scheduling.syn.dayStartsAt' },
  { id: 'review.listening', label: 'scheduling.settings.listening', hint: 'scheduling.settings.listeningHint', synonyms: 'scheduling.syn.listening' },
  { id: 'review.audioCloze', label: 'scheduling.settings.audioCloze', hint: 'scheduling.settings.audioClozeHint', synonyms: 'scheduling.syn.listening' },
  { id: 'review.production', label: 'scheduling.settings.production', hint: 'scheduling.settings.productionHint' },
  { id: 'review.typed', label: 'scheduling.settings.typed', hint: 'scheduling.settings.typedHint', synonyms: 'scheduling.syn.typed' },
  // W64 (SRS-33, DICT-13)
  { id: 'review.dictation', label: 'practice.settings.dictation', hint: 'practice.settings.dictationHint', synonyms: 'practice.syn.dictation' },
  { id: 'review.guessFirst', label: 'practice.settings.guess', hint: 'practice.settings.guessHint', synonyms: 'practice.syn.guess' },
]);
